import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import YAML from 'yaml';
import { ansi } from '../core/ansi.js';
import { writeFileAtomically } from '../core/atomic-fs.js';
import {
  archiveChange,
  findArchivedChangeDir,
  getChangeSummary,
  isBlockingDeferItem,
  recordChangeReview
} from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { computeArtifactsFingerprint } from '../core/fingerprint.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath, resolveCommandProjectRoot } from '../core/paths.js';
import type { ChangeReviewRecord, ReviewTier } from '../types.js';
import {
  computeChangeSpecHash,
  detectProjectProbeLang,
  probeFileHint,
  verifyProbeReceiptConsistency
} from '../core/probe-runner.js';
import { renderArchivedFlowBanner } from '../core/protocol.js';
import { verifyRedReceiptAtGreen } from '../core/red-receipt.js';
import {
  computeReviewPlan,
  isHostPytestAvailable,
  PYTHON_NO_PYTEST_PROBE_HINT,
  writeReviewBriefFile
} from '../core/review-planner.js';
import {
  checkForbidGuardrails,
  checkLivingContractIntegrity,
  findUncoveredSpecWarnings
} from '../core/spec-index.js';
import {
  computeDiffToTestAudit,
  scanScenarioTraceability
} from '../core/traceability.js';
import {
  isCommandSetTrusted,
  trustAdditionalVerificationCommands
} from '../core/trust.js';
import { readChangeMetadata } from '../core/validator.js';
import { verifyChange } from '../core/verifier.js';
import { resolveLanguage, t } from '../i18n/index.js';
import { runVerifyCommand } from './verify.js';

export interface FinishCommandOptions {
  notes?: string;
  strict?: boolean;
  test?: string;
  lint?: string;
  build?: string;
  trust?: boolean;
  allowNoRed?: string;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

/**
 * Single-command compound closure (`specrule finish <change-id>`):
 * - `quick` mode: delegates directly to `verify --close` (auto-notes, 2-rule exit-2, exit-4 escalation);
 * - `full` mode (`light` or `standard`): runs `verify` + checks traceability / living contracts / RED conservation;
 *   when 0 blocking findings & non-strict, records `host` Stage1+Stage2 PASS (`SECOND_PASS: skipped (0 findings)`)
 *   and archives in ONE shot!
 * - `strict` or any blocking gap: stops cleanly at the first failure point, writes `.review-brief.md`,
 *   and prints the exact next command without ever bypassing security review.
 */
const REVIEW_TIER_RANK: Record<ReviewTier, number> = {
  light: 0,
  standard: 1,
  strict: 2
};

function normalizeReviewNoteKey(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function mergeReviewNotesMonotonic(
  existingNotes: string | undefined,
  extraNotes: string | undefined
): string {
  const prev = (existingNotes ?? '').trim();
  const next = (extraNotes ?? '').trim();
  if (!next) return prev;
  if (!prev) return next;
  const prevParts = prev
    .split(/\s*\|\s*|\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const seen = new Set(prevParts.map(normalizeReviewNoteKey));
  const nextParts = next
    .split(/\s*\|\s*|\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const appended: string[] = [];
  for (const part of nextParts) {
    const key = normalizeReviewNoteKey(part);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    appended.push(part);
  }
  if (appended.length === 0) return prev;
  return `${prev} | ${appended.join(' | ')}`;
}

function canReuseValidReview(
  review: ChangeReviewRecord | undefined,
  currentCodeFp: string,
  currentArtifactsFp: string,
  requiredTier: ReviewTier,
  requireSubagent: boolean
): review is ChangeReviewRecord {
  if (!review) return false;
  if (review.stage1 !== 'pass' || review.stage2 !== 'pass') return false;
  if (review.fingerprint !== currentCodeFp) return false;
  if (review.artifactsFingerprint !== currentArtifactsFp) return false;
  const rank = review.tier ? REVIEW_TIER_RANK[review.tier] : undefined;
  const reqRank = REVIEW_TIER_RANK[requiredTier];
  if (rank === undefined || reqRank === undefined || rank < reqRank) return false;
  if (!review.reviewer || !review.notes?.trim()) return false;
  if (requireSubagent && review.reviewer !== 'subagent') return false;
  if (Array.isArray(review.deferred) && review.deferred.length > 0 && !review.deferApproved) {
    return false;
  }
  return true;
}

export async function runFinishCommand(
  changeId: string,
  options: FinishCommandOptions
): Promise<void> {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const changeDir = getChangeDir(projectRoot, changeId);

  // Idempotent exit 0 if already archived
  if (!fs.existsSync(changeDir)) {
    const existingArchive = findArchivedChangeDir(projectRoot, changeId);
    if (existingArchive) {
      const relArch = toPosixPath(path.relative(projectRoot, existingArchive));
      if (options.json) {
        console.log(
          JSON.stringify(
            { changeId, alreadyArchived: true, finished: true, archiveDir: relArch },
            null,
            2
          )
        );
      } else {
        console.log(ansi.green(`✔ Change "${changeId}" is already archived -> ${relArch}`));
      }
      return;
    }
    const msg = `Change "${changeId}" not found.`;
    if (options.json) {
      console.log(JSON.stringify({ error: { code: 'CHANGE_NOT_FOUND', message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
    return;
  }

  const meta = readChangeMetadata(changeDir, changeId);
  if (meta.mode === 'quick') {
    await runVerifyCommand(changeId, {
      strict: options.strict,
      test: options.test,
      lint: options.lint,
      build: options.build,
      trust: options.trust,
      close: true,
      notes: options.notes,
      json: options.json,
      lang: options.lang,
      cwd: projectRoot
    });
    return;
  }

  // Hard Override Lock (runs BEFORE Trust Gate): forbid empty/blank overrides or replacing configured repo commands via CLI
  const normCmd = (c?: string): string => (c ?? '').trim().replace(/\s+/g, ' ');
  const overrideViolations: string[] = [];
  if (options.test !== undefined) {
    if (!options.test.trim()) {
      overrideViolations.push(`--test cannot be empty or whitespace`);
    } else if (
      config.verification.testCommand?.trim() &&
      normCmd(options.test) !== normCmd(config.verification.testCommand)
    ) {
      overrideViolations.push(`--test cannot override configured verification.testCommand`);
    }
  }
  if (options.lint !== undefined) {
    if (!options.lint.trim()) {
      overrideViolations.push(`--lint cannot be empty or whitespace`);
    } else if (
      config.verification.lintCommand?.trim() &&
      normCmd(options.lint) !== normCmd(config.verification.lintCommand)
    ) {
      overrideViolations.push(`--lint cannot override configured verification.lintCommand`);
    }
  }
  if (options.build !== undefined) {
    if (!options.build.trim()) {
      overrideViolations.push(`--build cannot be empty or whitespace`);
    } else if (
      config.verification.buildCommand?.trim() &&
      normCmd(options.build) !== normCmd(config.verification.buildCommand)
    ) {
      overrideViolations.push(`--build cannot override configured verification.buildCommand`);
    }
  }
  if (overrideViolations.length > 0) {
    const msg = `VERIFY_OVERRIDE_DENIED: ${overrideViolations.join('; ')}. Update specrule/config.yaml if the project verification command changed.`;
    if (options.json) {
      console.log(
        JSON.stringify(
          { finished: false, error: { code: 'VERIFY_OVERRIDE_DENIED', message: msg } },
          null,
          2
        )
      );
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
    return;
  }

  // Unified Trust Gate for ALL verification commands about to execute (both configured and ad-hoc CLI overrides)
  const configCommands = [
    options.test ? '' : config.verification.testCommand ?? '',
    options.lint ? '' : config.verification.lintCommand ?? '',
    options.build ? '' : config.verification.buildCommand ?? ''
  ]
    .map((c) => c.trim())
    .filter(Boolean);
  const allCommandsToExecute = [
    options.test?.trim() || config.verification.testCommand?.trim() || '',
    options.lint?.trim() || config.verification.lintCommand?.trim() || '',
    options.build?.trim() || config.verification.buildCommand?.trim() || ''
  ].filter(Boolean);
  const commandsToTrust = [
    ...configCommands,
    // Never silently auto-trust config.yaml#probeCommand during non-TTY `finish --trust`
    ...(process.stdin.isTTY && config.verification.probeCommand?.trim()
      ? [config.verification.probeCommand.trim()]
      : [])
  ];

  if (options.trust) {
    if (commandsToTrust.length > 0) {
      try {
        trustAdditionalVerificationCommands(projectRoot, commandsToTrust);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (options.json) {
          console.log(
            JSON.stringify({ error: { code: 'TRUST_STORE_ERROR', message: errMsg } }, null, 2)
          );
        } else {
          console.error(ansi.red(`✖ ${errMsg}`));
        }
        process.exitCode = 3;
        return;
      }
    }
  } else if (
    allCommandsToExecute.length > 0 &&
    !isCommandSetTrusted(projectRoot, allCommandsToExecute)
  ) {
    if (process.stdin.isTTY && !options.json) {
      console.log(ansi.yellow(`\n! ${t(lang, 'verifyUntrustedTitle')}`));
      for (const cmd of allCommandsToExecute) {
        console.log(`    $ ${ansi.cyan(cmd)}`);
      }
      const rl = readline.createInterface({ input, output });
      try {
        const answer = (
          await rl.question(`\n${t(lang, 'verifyTrustPrompt')} [y/N]: `)
        )
          .trim()
          .toLowerCase();
        if (answer !== 'y' && answer !== 'yes') {
          console.error(ansi.red(t(lang, 'verifyTrustDeclined')));
          process.exitCode = 3;
          return;
        }
        if (configCommands.length > 0) {
          trustAdditionalVerificationCommands(projectRoot, configCommands);
        }
      } catch (err) {
        console.error(ansi.red(err instanceof Error ? err.message : String(err)));
        process.exitCode = 3;
        return;
      } finally {
        rl.close();
      }
    } else {
      const fixCmd = `specrule finish ${changeId} --trust`;
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              error: {
                code: 'VERIFY_COMMANDS_UNTRUSTED',
                message: t(lang, 'verifyUntrustedNonTty'),
                commands: allCommandsToExecute,
                fix: fixCmd
              }
            },
            null,
            2
          )
        );
      } else {
        console.error(
          ansi.red(`✖ [VERIFY_COMMANDS_UNTRUSTED] ${t(lang, 'verifyUntrustedNonTty')}`)
        );
        for (const cmd of allCommandsToExecute) {
          console.error(`    $ ${cmd}`);
        }
        console.error(ansi.yellow(`  Fix: ${fixCmd}`));
      }
      process.exitCode = 3;
      return;
    }
  }

  // Pre-check RED validity before `verifyChange` writes `evidence.md` / `lastVerifiedFingerprint`
  const preRequireTdd = config.workflow.requireTdd !== false;
  const preCleanWaiver =
    options.allowNoRed !== undefined
      ? options.allowNoRed.replace(/[\x00-\x1f\x7f\u200b-\u200d\ufeff]/g, '').trim()
      : undefined;
  const preBlankWaiver = preCleanWaiver !== undefined && preCleanWaiver.length === 0;
  const preExistingWaiver = meta.redEvidence?.allowNoRedReason?.trim() || '';
  const preHasWaiver = !preBlankWaiver && Boolean(preCleanWaiver || preExistingWaiver);
  const preRedCheck = preRequireTdd ? verifyRedReceiptAtGreen(projectRoot, changeId) : null;
  const suppressEvidenceWriteOnRedGap = Boolean(
    preRequireTdd && preRedCheck && (!preRedCheck.present || !preRedCheck.valid) && !preHasWaiver
  );
  if (
    preRequireTdd &&
    preRedCheck &&
    preRedCheck.present &&
    !preRedCheck.valid &&
    preRedCheck.tamperedFiles.length > 0 &&
    !preHasWaiver
  ) {
    const msg = `${preRedCheck.reason} Restore RED assertions or pass \`specrule finish ${changeId} --allow-no-red "<reason>"\` to waive explicitly.`;
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            finished: false,
            error: {
              code: 'RED_RECEIPT_INVALID',
              message: msg,
              tamperedFiles: preRedCheck.tamperedFiles,
              droppedBlocks: preRedCheck.droppedBlocks
            }
          },
          null,
          2
        )
      );
    } else {
      console.error(ansi.yellow(`\n✖ [RED_RECEIPT_INVALID] ${msg}\n`));
    }
    process.exitCode = 2;
    return;
  }

  try {
    const result = await verifyChange(projectRoot, changeId, {
      strict: Boolean(options.strict),
      testCommand: options.test,
      lintCommand: options.lint,
      buildCommand: options.build,
      onHeartbeat: options.json
        ? undefined
        : (msg) => {
            console.error(ansi.yellow(msg));
          },
      writeEvidence: !suppressEvidenceWriteOnRedGap,
      writeMeta: !suppressEvidenceWriteOnRedGap,
      reuseFreshVerification: !options.test && !options.lint && !options.build && !suppressEvidenceWriteOnRedGap
    });

    if (!result.allPassed) {
      const failExitCode = result.commands.some((c) => c.hangReason === 'idle_timeout')
        ? 124
        : result.commands.some((c) => c.hangReason === 'max_timeout')
          ? 125
          : 1;
      if (options.json) {
        console.log(JSON.stringify({ ...result, finished: false }, null, 2));
      } else {
        console.error(
          ansi.red(
            lang === 'zh-CN'
              ? `\n✖ 变更 "${changeId}" 验证未通过。请修复失败项后重新运行 \`specrule finish ${changeId}\`。`
              : `\n✖ Verification failed for "${changeId}". Fix failing checks and re-run \`specrule finish ${changeId}\`.`
          )
        );
        for (const issue of result.validation.issues.filter((i) => i.severity === 'error')) {
          console.error(ansi.red(`  - [ERROR] ${issue.code}: ${issue.message}`));
        }
        for (const c of result.commands.filter((x) => !x.passed)) {
          console.error(ansi.red(`  - ${c.label} (${c.command}): exit ${c.exitCode}`));
          console.error(ansi.dim(c.outputTail.split('\n').slice(-10).map((l) => `    ${l}`).join('\n')));
        }
      }
      process.exitCode = failExitCode;
      return;
    }

    const metaForAudit = readChangeMetadata(changeDir, changeId);
    const plan = computeReviewPlan(projectRoot, changeId);
    const diffAudit = computeDiffToTestAudit(projectRoot, metaForAudit.mergedCommits);
    const traceability = scanScenarioTraceability(projectRoot, changeId);
    const redCheck = verifyRedReceiptAtGreen(projectRoot, changeId);
    const contractIntegrity = checkLivingContractIntegrity(projectRoot, plan.productionFiles, {
      changeId
    });
    const guardrailCheck = checkForbidGuardrails(projectRoot, plan.productionFiles, {
      changeId,
      baseSha: metaForAudit.baseSha,
      baseTree: metaForAudit.baseTree,
      mergedCommits: metaForAudit.mergedCommits
    });
    const uncoveredSpecWarnings = findUncoveredSpecWarnings(
      projectRoot,
      changeId,
      plan.productionFiles
    );

    // Evaluate TDD RED requirement & waiver WITHOUT prematurely persisting `--allow-no-red`
    // before downstream gates (tasks / strict probe) succeed.
    const requireTdd = config.workflow.requireTdd !== false;
    const metaBeforeGate = readChangeMetadata(changeDir, changeId);
    const cleanWaiverInput =
      options.allowNoRed !== undefined
        ? options.allowNoRed.replace(/[\x00-\x1f\x7f\u200b-\u200d\ufeff]/g, '').trim()
        : undefined;
    const blankWaiverExplicit = cleanWaiverInput !== undefined && cleanWaiverInput.length === 0;
    const waiverRequested = cleanWaiverInput || '';
    const existingWaiver = metaBeforeGate.redEvidence?.allowNoRedReason?.trim() || '';
    const allowNoRedReason =
      requireTdd && !redCheck.valid && !blankWaiverExplicit
        ? waiverRequested || existingWaiver
        : '';

    const persistRedWaiverIfNeeded = (): void => {
      if (!requireTdd || redCheck.valid || !waiverRequested) return;
      const latest = readChangeMetadata(changeDir, changeId);
      const nowIso = new Date().toISOString();
      latest.updatedAt = nowIso;
      latest.redEvidence = {
        quality: latest.redEvidence?.quality ?? 'weak',
        recordedAt: latest.redEvidence?.recordedAt ?? nowIso,
        prodFingerprintAtRed: latest.redEvidence?.prodFingerprintAtRed ?? 'WAIVED',
        testFiles: latest.redEvidence?.testFiles ?? [],
        failedCount: latest.redEvidence?.failedCount ?? 0,
        allowNoRedReason: waiverRequested
      };
      writeFileAtomically(
        path.join(changeDir, CHANGE_META_FILE),
        YAML.stringify(latest, { indent: 2 })
      );
    };

    const briefExtraLines: string[] = [
      ...diffAudit.summaryLines,
      `TDD RED Receipt: ${!requireTdd ? 'disabled (requireTdd: false)' : redCheck.valid ? `VALID (${redCheck.quality})` : allowNoRedReason ? `WAIVED (${allowNoRedReason})` : redCheck.present ? `INVALID (${redCheck.reason})` : 'not recorded'}`,
      ...(traceability.explicitIds.length > 0
        ? [
            `Scenario Traceability: ${traceability.explicitIds.length - traceability.unmappedIds.length - traceability.skippedIds.length}/${traceability.explicitIds.length} mapped${traceability.unmappedIds.length > 0 ? ` | UNMAPPED: ${traceability.unmappedIds.join(', ')}` : ''}${traceability.skippedIds.length > 0 ? ` | SKIPPED: ${traceability.skippedIds.join(', ')}` : ''}`
          ]
        : []),
      ...contractIntegrity.matchedInvariants.slice(0, 6).map((inv) => `Invariant: ${inv}`)
    ];
    const { briefPath } = writeReviewBriefFile(projectRoot, changeId, {
      extraContextLines: briefExtraLines
    });
    const relBrief = toPosixPath(path.relative(projectRoot, briefPath));

    // Hard stop #1: Contract test shrink
    if (!contractIntegrity.ok) {
      const detail = contractIntegrity.violations.map((v) => v.message).join(' | ');
      if (options.json) {
        console.log(
          JSON.stringify(
            { ...result, finished: false, error: { code: 'CONTRACT_TEST_SHRINK', message: detail } },
            null,
            2
          )
        );
      } else {
        console.error(ansi.red(`\n✖ [CONTRACT_TEST_SHRINK] ${detail}\n`));
      }
      process.exitCode = 1;
      return;
    }

    // Hard stop #1b: Read-only store & baseline living-spec `specrule-forbid` guardrails
    if (!guardrailCheck.ok) {
      const primaryCode = guardrailCheck.violations[0]?.code ?? 'GUARDRAIL_VIOLATION';
      const detail = guardrailCheck.violations.map((v) => v.message).join(' | ');
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              finished: false,
              error: { code: primaryCode, message: detail, violations: guardrailCheck.violations }
            },
            null,
            2
          )
        );
      } else {
        console.error(ansi.red(`\n✖ [${primaryCode}] ${detail}\n`));
      }
      process.exitCode = 1;
      return;
    }

    // Hard stop #2: Unmapped explicit scenarios
    const missingIds = [...traceability.unmappedIds, ...traceability.skippedIds];
    if (traceability.explicitIds.length > 0 && missingIds.length > 0) {
      const msg = `Unmapped/skipped spec scenario(s): ${missingIds.join(', ')}. Tag tests with [Sn] or @spec Sn and re-run \`specrule finish ${changeId}\`.`;
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              finished: false,
              error: { code: 'SCENARIO_TRACE_INCOMPLETE', message: msg, missingIds },
              reviewBriefPath: relBrief
            },
            null,
            2
          )
        );
      } else {
        console.error(ansi.yellow(`\n✖ [SCENARIO_TRACE_INCOMPLETE] ${msg}\n`));
      }
      process.exitCode = 2;
      return;
    }

    // Hard stop #3: Full-mode TDD RED receipt & conservation gate (respected when requireTdd !== false)
    if (requireTdd && (!redCheck.present || !redCheck.valid) && !allowNoRedReason) {
      const code = !redCheck.present ? 'RED_RECEIPT_REQUIRED' : 'RED_RECEIPT_INVALID';
      const msg = blankWaiverExplicit
        ? '`--allow-no-red` requires a non-empty audit reason (blank/whitespace reasons are rejected).'
        : !redCheck.present
          ? metaBeforeGate.escalatedFromQuick
            ? `Escalated change "${changeId}" (quick -> full) has no TDD RED receipt. Recommended: add a failing boundary test and run \`specrule verify ${changeId} --red --test <test-file>\`; or if already implemented & green, pass \`specrule finish ${changeId} --allow-no-red "escalated from quick: <reason>"\` for permanent audit.`
            : `Full-mode change "${changeId}" has no TDD RED receipt. Run \`specrule verify ${changeId} --red --test <test-file>\` before implementing, or pass \`specrule finish ${changeId} --allow-no-red "<reason>"\` to waive explicitly.`
          : `${redCheck.reason} Restore RED assertions or pass \`specrule finish ${changeId} --allow-no-red "<reason>"\` to waive explicitly.`;
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              finished: false,
              error: {
                code,
                message: msg,
                tamperedFiles: redCheck.tamperedFiles,
                droppedBlocks: redCheck.droppedBlocks
              },
              reviewBriefPath: relBrief
            },
            null,
            2
          )
        );
      } else {
        console.error(ansi.yellow(`\n✖ [${code}] ${msg}\n`));
      }
      process.exitCode = 2;
      return;
    }

    // Pre-check incomplete tasks.md BEFORE writing any passing review record (avoids half-baked PASS + TASKS_INCOMPLETE)
    const preSummary = getChangeSummary(projectRoot, changeId);
    if (preSummary.tasks.pending > 0) {
      const msg = `TASKS_INCOMPLETE:${preSummary.tasks.completed}/${preSummary.tasks.total} — Check off remaining items in specrule/changes/${changeId}/tasks.md before running \`specrule finish ${changeId}\`.`;
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              finished: false,
              error: { code: 'TASKS_INCOMPLETE', message: msg }
            },
            null,
            2
          )
        );
      } else {
        console.error(ansi.red(`\n✖ [${msg}]\n`));
      }
      process.exitCode = 1;
      return;
    }

    const redWaiverSuffix = allowNoRedReason ? ` [RED waived: ${allowNoRedReason}]` : '';
    const redWaiverNoteTag = allowNoRedReason ? `[RED waived: ${allowNoRedReason}]` : '';
    const currentArtifactsFp = computeArtifactsFingerprint(projectRoot, changeId);

    // Block automated `finish` archival if the current review carries unapproved or blocking deferred items
    const preDeferMeta = readChangeMetadata(changeDir, changeId);
    const currentDeferred =
      preDeferMeta.review?.fingerprint === result.fingerprint &&
      preDeferMeta.review?.artifactsFingerprint === currentArtifactsFp &&
      Array.isArray(preDeferMeta.review?.deferred)
        ? preDeferMeta.review.deferred
        : [];
    if (currentDeferred.length > 0) {
      const blockingItem = currentDeferred.find((item) => isBlockingDeferItem(item));
      if (blockingItem) {
        const msg = `REVIEW_DEFER_BLOCKING: Cannot finish "${changeId}" while blocking deferred item remains: ${blockingItem}`;
        if (options.json) {
          console.log(
            JSON.stringify(
              { ...result, finished: false, error: { code: 'REVIEW_DEFER_BLOCKING', message: msg } },
              null,
              2
            )
          );
        } else {
          console.error(ansi.red(`\n✖ [${msg}]\n`));
        }
        process.exitCode = 1;
        return;
      }
      if (!preDeferMeta.review?.deferApproved) {
        const msg = `REVIEW_DEFER_APPROVAL_REQUIRED: "${changeId}" has ${currentDeferred.length} unapproved deferred review item(s) (${currentDeferred.join('; ')}). Confirm approval via \`specrule review ${changeId} --defer-approved\` or resolve them before running \`specrule finish ${changeId}\`.`;
        if (options.json) {
          console.log(
            JSON.stringify(
              {
                ...result,
                finished: false,
                error: { code: 'REVIEW_DEFER_APPROVAL_REQUIRED', message: msg }
              },
              null,
              2
            )
          );
        } else {
          console.error(ansi.red(`\n✖ [${msg}]\n`));
        }
        process.exitCode = 1;
        return;
      }
    }

    // Hard stop #4: STRICT tier NEVER auto-archives without blind subagent `specrule probe <id>` receipt
    if (plan.computedTier === 'strict') {
      const latestMeta = readChangeMetadata(changeDir, changeId);
      const currentSpecHash = computeChangeSpecHash(changeDir);
      const receiptSync = verifyProbeReceiptConsistency(
        projectRoot,
        changeDir,
        latestMeta.probe,
        config
      );
      const probeBaseOk =
        receiptSync.ok &&
        Boolean(latestMeta.probe) &&
        latestMeta.probe?.codeFingerprint === result.fingerprint &&
        latestMeta.probe.caseCount >= 2 &&
        latestMeta.probe.assertionCount >= 2;
      const probePassed =
        probeBaseOk &&
        latestMeta.probe?.exitCode === 0 &&
        (!latestMeta.probe.specHash || latestMeta.probe.specHash === currentSpecHash);
      const validSpecGapNote = Boolean(
        latestMeta.probe?.adjudicationNote &&
          /^UNSPECIFIED\s*[:：]\s*\S.{9,}/i.test(latestMeta.probe.adjudicationNote.trim())
      );
      const evidencePath = path.join(changeDir, 'evidence.md');
      const evidenceHasReviewBlock =
        fs.existsSync(evidencePath) &&
        fs.readFileSync(evidencePath, 'utf8').includes('<!-- SPECRULE:REVIEW:START -->');
      // Require BOTH a prior recorded review matching this fingerprint + evidence block AND a detailed UNSPECIFIED note
      // (preserves post-adjudication spec clarification while blocking hand-edited `.specrule.yaml` without review)
      const hasPriorAdjudicationReview =
        latestMeta.review?.stage1 === 'pass' &&
        latestMeta.review?.stage2 === 'pass' &&
        latestMeta.review?.fingerprint === result.fingerprint &&
        evidenceHasReviewBlock;
      const probeAdjudicatedSpecGap =
        probeBaseOk &&
        latestMeta.probe?.exitCode !== 0 &&
        latestMeta.probe?.adjudication === 'spec-gap' &&
        validSpecGapNote &&
        (Boolean(process.stdin.isTTY) || hasPriorAdjudicationReview);
      const probeReady = probePassed || probeAdjudicatedSpecGap;

      if (!probeReady) {
        const probeHint = probeFileHint(detectProjectProbeLang(projectRoot));
        const escapeShellDoubleQuoted = (raw: string): string =>
          raw
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')
            .replace(/`/g, '\\`')
            .replace(/\$/g, '\\$');
        const wrapMdCode = (cmdText: string): string =>
          cmdText.includes('`') ? `\`\` ${cmdText} \`\`` : `\`${cmdText}\``;
        const finishRerunCmd =
          waiverRequested && !redCheck.valid
            ? `specrule finish ${changeId} --allow-no-red "${escapeShellDoubleQuoted(waiverRequested)}"`
            : `specrule finish ${changeId}`;
        const finishRerunMd = wrapMdCode(finishRerunCmd);
        const nextCmd = `1) Dispatch 1 blind subagent on ${relBrief} to write 1 probe file (${probeHint}, <=4 cases, <=12 assertions, <=150 code lines) & run \`specrule probe ${changeId}\`  2) If PASS -> re-run ${finishRerunMd}; if FAIL -> fix prod bug & re-run probe + ${finishRerunMd} (or adjudicate spec-gap via \`specrule review ${changeId} --stage1 pass --stage2 pass --tier strict --reviewer subagent --adjudicate-probe spec-gap --probe-note "UNSPECIFIED: ..."\`).`;
        if (options.json) {
          console.log(
            JSON.stringify(
              {
                ...result,
                finished: false,
                strictProbeRequired: true,
                reviewBriefPath: relBrief,
                plan,
                next: nextCmd
              },
              null,
              2
            )
          );
        } else {
          console.log(ansi.green(`\n✔ Verification PASSED — ${changeId} (Tier: STRICT)`));
          console.log(`  Review Brief: ${ansi.cyan(relBrief)}`);
          for (const l of diffAudit.summaryLines) console.log(`  ${ansi.dim(l)}`);
          console.error(
            ansi.yellow(
              `\n! [PROBE_EVIDENCE_REQUIRED] STRICT changes cannot auto-archive without a blind adversarial probe receipt.`
            )
          );
          if (plan.productionFiles.some((f) => f.toLowerCase().endsWith('.py')) && !isHostPytestAvailable()) {
            console.error(ansi.yellow(`  ${PYTHON_NO_PYTEST_PROBE_HINT}`));
          }
          console.log(`  ${ansi.cyan('Next')}: ${nextCmd}\n`);
        }
        process.exitCode = 2;
        return;
      }

      // Probe passed (or explicitly adjudicated spec-gap) on current fingerprint -> complete strict review + archive cleanly!
      persistRedWaiverIfNeeded();
      const canReuseStrict = canReuseValidReview(
        latestMeta.review,
        result.fingerprint,
        currentArtifactsFp,
        'strict',
        true
      );
      let effectiveStrictReview: ChangeReviewRecord;
      const strictAppendParts = [options.notes?.trim(), redWaiverNoteTag].filter(Boolean).join(' | ');
      if (canReuseStrict && !strictAppendParts) {
        effectiveStrictReview = latestMeta.review!;
      } else {
        const defaultStrictNotes = `${probeAdjudicatedSpecGap ? `Verified STRICT change (probe spec-gap adjudicated: ${latestMeta.probe!.adjudicationNote})` : `Verified STRICT change (${plan.productionFiles.length} prod file(s), probe ${latestMeta.probe!.caseCount} cases / ${latestMeta.probe!.assertionCount} assertions PASS)`}.${redWaiverSuffix}`;
        const strictNotes = canReuseStrict
          ? mergeReviewNotesMonotonic(latestMeta.review!.notes, strictAppendParts)
          : options.notes?.trim()
            ? mergeReviewNotesMonotonic(options.notes.trim(), redWaiverNoteTag)
            : defaultStrictNotes;
        const rev = recordChangeReview(projectRoot, changeId, {
          stage1: 'pass',
          stage2: 'pass',
          tier: 'strict',
          reviewer: 'subagent',
          notes: strictNotes,
          ...(canReuseStrict && latestMeta.review?.overrideReason?.trim()
            ? { overrideTier: latestMeta.review.overrideReason.trim() }
            : {}),
          ...(canReuseStrict && latestMeta.review?.degraded ? { allowDegraded: true } : {}),
          ...(canReuseStrict && latestMeta.review?.deferred?.length
            ? {
                defer: latestMeta.review.deferred,
                deferApproved: latestMeta.review.deferApproved
              }
            : {}),
          ...(probeAdjudicatedSpecGap
            ? {
                adjudicateProbe: 'spec-gap' as const,
                probeAdjudicationNote: latestMeta.probe!.adjudicationNote
              }
            : {})
        });
        effectiveStrictReview = rev.review;
      }
      const arch = archiveChange(projectRoot, changeId);
      const relArch = toPosixPath(path.relative(projectRoot, arch.archiveDir));
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              finished: true,
              reviewReused: canReuseStrict,
              review: effectiveStrictReview,
              archiveDir: relArch
            },
            null,
            2
          )
        );
      } else {
        console.log(ansi.green(`\n✔ Verified, STRICT-reviewed (probe verified), and archived "${changeId}" -> ${relArch}`));
        if (config.workflow.autoPromptFlow) {
          console.log(`\n${renderArchivedFlowBanner(changeId, 'full', lang, relArch)}\n`);
        }
      }
      return;
    }

    // Light / Standard with 0 blocking findings -> preserve existing matching passing review, or auto-record host review + archive!
    persistRedWaiverIfNeeded();
    const latestMetaForLight = readChangeMetadata(changeDir, changeId);
    const canReuseLightOrStd = canReuseValidReview(
      latestMetaForLight.review,
      result.fingerprint,
      currentArtifactsFp,
      plan.computedTier,
      false
    );
    let effectiveReview: ChangeReviewRecord;
    let secondPassSkipped = false;
    const lightAppendParts = [options.notes?.trim(), redWaiverNoteTag].filter(Boolean).join(' | ');
    if (canReuseLightOrStd && !lightAppendParts) {
      effectiveReview = latestMetaForLight.review!;
    } else if (canReuseLightOrStd) {
      const mergedNotes = mergeReviewNotesMonotonic(
        latestMetaForLight.review!.notes,
        lightAppendParts
      );
      const rev = recordChangeReview(projectRoot, changeId, {
        stage1: 'pass',
        stage2: 'pass',
        tier: latestMetaForLight.review!.tier ?? plan.computedTier,
        reviewer: latestMetaForLight.review!.reviewer ?? 'host',
        notes: mergedNotes,
        ...(latestMetaForLight.review?.overrideReason?.trim()
          ? { overrideTier: latestMetaForLight.review.overrideReason.trim() }
          : {}),
        ...(latestMetaForLight.review?.degraded ? { allowDegraded: true } : {}),
        ...(latestMetaForLight.review?.deferred?.length
          ? {
              defer: latestMetaForLight.review.deferred,
              deferApproved: latestMetaForLight.review.deferApproved
            }
          : {})
      });
      effectiveReview = rev.review;
    } else {
      secondPassSkipped = true;
      const autoNotes =
        options.notes?.trim()
          ? mergeReviewNotesMonotonic(options.notes.trim(), redWaiverNoteTag)
          : `SECOND_PASS: skipped (0 findings); verified ${plan.productionFiles.length} prod file(s), ${traceability.explicitIds.length} scenario(s) mapped, ${diffAudit.addedTestCases} test(s) added.${redWaiverSuffix}`;
      const rev = recordChangeReview(projectRoot, changeId, {
        stage1: 'pass',
        stage2: 'pass',
        tier: plan.computedTier,
        reviewer: 'host',
        notes: autoNotes
      });
      effectiveReview = rev.review;
    }
    const arch = archiveChange(projectRoot, changeId);
    const relArch = toPosixPath(path.relative(projectRoot, arch.archiveDir));

    if (options.json) {
      console.log(
        JSON.stringify(
          {
            ...result,
            finished: true,
            secondPassSkipped,
            reviewReused: canReuseLightOrStd,
            review: effectiveReview,
            archiveDir: relArch,
            mergedCapabilities: arch.mergedCapabilities.map((m) => m.capability),
            warnings: [...uncoveredSpecWarnings, ...arch.warnings]
          },
          null,
          2
        )
      );
      return;
    }

    const reviewLabel = canReuseLightOrStd
      ? `${(effectiveReview.tier ?? plan.computedTier).toUpperCase()} | existing review preserved`
      : `${plan.computedTier.toUpperCase()} | SECOND_PASS: skipped (0 findings)`;
    console.log(
      ansi.green(
        `\n✔ Verified, reviewed (${reviewLabel}), and archived "${changeId}" -> ${relArch}`
      )
    );
    for (const l of diffAudit.summaryLines) console.log(`  ${ansi.dim(l)}`);
    if (redCheck.present && !redCheck.valid) {
      console.warn(ansi.yellow(`  ! TDD RED Warning: ${redCheck.reason}`));
    }
    for (const w of [...uncoveredSpecWarnings, ...arch.warnings]) {
      console.warn(ansi.yellow(`  ! ${w}`));
    }
    if (config.workflow.autoPromptFlow) {
      console.log(`\n${renderArchivedFlowBanner(changeId, 'full', lang, relArch)}\n`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.log(JSON.stringify({ error: { message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
  }
}
