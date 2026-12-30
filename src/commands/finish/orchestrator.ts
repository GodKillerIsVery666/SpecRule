import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { ansi } from '../../core/ansi.js';
import { writeFileAtomically } from '../../core/atomic-fs.js';
import {
  findArchivedChangeDir,
  getChangeSummary,
  isBlockingDeferItem
} from '../../core/change-manager.js';
import { configExists, loadConfigSafe } from '../../core/config.js';
import { computeArtifactsFingerprint } from '../../core/fingerprint.js';
import {
  CHANGE_META_FILE,
  getChangeDir,
  resolveCommandProjectRoot,
  toPosixPath
} from '../../core/paths.js';
import { verifyRedReceiptAtGreen } from '../../core/red-receipt.js';
import { computeReviewPlan, writeReviewBriefFile } from '../../core/review-planner.js';
import {
  checkForbidGuardrails,
  checkLivingContractIntegrity,
  findUncoveredSpecWarnings
} from '../../core/spec-index.js';
import {
  computeDiffToTestAudit,
  scanScenarioTraceability
} from '../../core/traceability.js';
import { readChangeMetadata } from '../../core/validator.js';
import { verifyChange } from '../../core/verifier.js';
import { resolveLanguage, t } from '../../i18n/index.js';
import { runVerifyCommand } from '../verify.js';
import { authorizeFinishCommands, type FinishCommandOptions } from './helpers.js';
import {
  finalizeStandardTierFinish,
  finalizeStrictTierFinish,
  type FinishArchiveContext
} from './strict-and-archive.js';

/**
 * Single-command compound closure (`specrule finish <change-id>`):
 * - `quick` mode: delegates directly to `verify --close` (auto-notes, 2-rule exit-2, exit-4 escalation);
 * - `full` mode (`light` or `standard`): runs `verify` + checks traceability / living contracts / RED conservation;
 *   when 0 blocking findings & non-strict, records `host` Stage1+Stage2 PASS (`SECOND_PASS: skipped (0 findings)`)
 *   and archives in ONE shot!
 * - `strict` or any blocking gap: stops cleanly at the first failure point, writes `.review-brief.md`,
 *   and prints the exact next command without ever bypassing security review.
 */
export async function runFinishCommand(
  changeId: string,
  options: FinishCommandOptions
): Promise<void> {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const { config, parseError, configErrors } = loadConfigSafe(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  if (parseError || configErrors.length > 0) {
    const msg = `INVALID_CONFIG: ${parseError ?? configErrors.join('; ')}`;
    if (options.json) {
      console.log(JSON.stringify({ finished: false, error: { code: 'INVALID_CONFIG', message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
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

  if (!(await authorizeFinishCommands(projectRoot, changeId, config, lang, options))) {
    return;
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
    const diffAudit = computeDiffToTestAudit(projectRoot, {
      changeId,
      baseSha: metaForAudit.baseSha,
      baseTree: metaForAudit.baseTree,
      mergedCommits: metaForAudit.mergedCommits
    });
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
      const hasRustSrcChange = plan.productionFiles.some((f) => /(?:^|\/)src\/.*\.rs$/i.test(f));
      const rustTraceHint = hasRustSrcChange
        ? ' (Rust tip: inline `#[cfg(test)]` blocks inside `src/*.rs` are not scanned as test files — place `@spec [Sn]` integration tests under `tests/*.rs`.)'
        : '';
      const msg = `Unmapped/skipped spec scenario(s): ${missingIds.join(', ')}. Tag tests with [Sn] or @spec Sn and re-run \`specrule finish ${changeId}\`.${rustTraceHint}`;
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

    const archiveCtx: FinishArchiveContext = {
      projectRoot,
      changeId,
      changeDir,
      config,
      lang,
      options,
      result,
      plan,
      diffAudit,
      traceability,
      redCheck,
      uncoveredSpecWarnings,
      relBrief,
      waiverRequested,
      redWaiverSuffix,
      redWaiverNoteTag,
      currentArtifactsFp,
      persistRedWaiverIfNeeded
    };

    // Hard stop #4: STRICT tier NEVER auto-archives without blind subagent `specrule probe <id>` receipt
    if (plan.computedTier === 'strict') {
      finalizeStrictTierFinish(archiveCtx);
      return;
    }

    finalizeStandardTierFinish(archiveCtx);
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
