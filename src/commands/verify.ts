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
  recordChangeReview,
  refreshReviewAfterImportantFix,
  upgradeChangeMode
} from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { isSpecRuleError } from '../core/errors.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from '../core/paths.js';
import { renderArchivedFlowBanner, renderFlowBanner } from '../core/protocol.js';
import {
  recordRedReceipt,
  verifyRedReceiptAtGreen
} from '../core/red-receipt.js';
import { computeReviewPlan, writeReviewBriefFile } from '../core/review-planner.js';
import {
  checkLivingContractIntegrity,
  findUncoveredSpecWarnings,
  renderTopInvariantsBanner
} from '../core/spec-index.js';
import {
  computeDiffToTestAudit,
  scanScenarioTraceability
} from '../core/traceability.js';
import {
  isVerificationTrusted,
  trustVerificationCommands
} from '../core/trust.js';
import { readChangeMetadata } from '../core/validator.js';
import { verifyChange } from '../core/verifier.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface VerifyCommandOptions {
  strict?: boolean;
  test?: string;
  lint?: string;
  build?: string;
  idleTimeout?: string;
  maxTimeout?: string;
  timeout?: string;
  trust?: boolean;
  write?: boolean;
  red?: boolean;
  allowNoRed?: string;
  close?: boolean;
  notes?: string;
  refreshReview?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

const GENERIC_NOTES_REGEX =
  /^(?:ok|okay|done|pass|passed|good|lgtm|tested|fixed|looks good|all pass|tests pass|完成|已完成|通过|测试通过|已检查|没问题|已修复)[.!]?$/i;

function isNotesTooGeneric(notes: string): boolean {
  const cleaned = notes.trim();
  if (cleaned.length < 15) return true;
  return GENERIC_NOTES_REGEX.test(cleaned);
}

export async function runVerifyCommand(
  changeId: string,
  options: VerifyCommandOptions
): Promise<void> {
  const projectRoot = options.cwd ?? process.cwd();
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const changeDir = getChangeDir(projectRoot, changeId);

  // 0. TDD RED receipt mode (`specrule verify <id> --red`)
  if (options.red) {
    try {
      const receipt = await recordRedReceipt(projectRoot, changeId, {
        testCommand: options.test
      });
      if (options.json) {
        console.log(JSON.stringify(receipt, null, 2));
        return;
      }
      console.log(
        ansi.green(
          `\n✔ Recorded TDD RED receipt (${receipt.quality.toUpperCase()}) — ${changeId}`
        )
      );
      console.log(`  Reason: ${receipt.classificationReason}`);
      console.log(
        `  Test files snapshotted (${receipt.testFiles.length}): ${receipt.testFiles.map((f) => `${f.relPath}(${f.blocks.length} cases)`).join(', ')}`
      );
      console.log(
        `  Prod FP at RED: ${receipt.prodFingerprintAtRed} | Next: implement production code WITHOUT deleting/weakening RED tests, then run \`specrule verify ${changeId}\`.\n`
      );
      return;
    } catch (err) {
      const code = isSpecRuleError(err) ? err.code : 'RED_RECEIPT_INVALID';
      const msg = err instanceof Error ? err.message : String(err);
      if (options.json) {
        console.log(JSON.stringify({ error: { code, message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
  }

  // Idempotency guard for `--close`: if already archived cleanly, exit 0 without error
  if (options.close && !fs.existsSync(changeDir)) {
    const existingArchive = findArchivedChangeDir(projectRoot, changeId);
    if (existingArchive) {
      const relArch = toPosixPath(path.relative(projectRoot, existingArchive));
      if (options.json) {
        console.log(
          JSON.stringify(
            { changeId, alreadyArchived: true, closed: true, archiveDir: relArch },
            null,
            2
          )
        );
      } else {
        console.log(ansi.green(`✔ Change "${changeId}" is already archived -> ${relArch}`));
        if (config.workflow.autoPromptFlow) {
          console.log(`\n${renderArchivedFlowBanner(changeId, 'quick', lang, relArch)}\n`);
        }
      }
      return;
    }
  }

  // Pre-flight validation for `--close`
  if (options.close) {
    if (options.refreshReview) {
      const msg = 'Cannot combine --close and --refresh-review in the same verify invocation.';
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'INVALID_OPTIONS', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
    if (!fs.existsSync(changeDir)) {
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
    if (meta.mode !== 'quick') {
      const msg = `Cannot use --close on full-mode change "${changeId}". Run \`specrule verify ${changeId}\`, review via \`.review-brief.md\`, then \`specrule archive ${changeId}\`.`;
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'CLOSE_QUICK_ONLY', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
    if (!options.notes?.trim()) {
      const msg = 'Quick closure (`verify --close`) requires non-empty --notes "<summary>" stating verified boundaries.';
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'REVIEW_STAGE1_REQUIRED', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
  }

  // Trust gate for repository-configured verification commands in interactive terminals
  const configCommands = [
    options.test ? '' : config.verification.testCommand ?? '',
    options.lint ? '' : config.verification.lintCommand ?? '',
    options.build ? '' : config.verification.buildCommand ?? ''
  ]
    .map((c) => c.trim())
    .filter(Boolean);

  if (configCommands.length > 0) {
    if (options.trust) {
      try {
        trustVerificationCommands(projectRoot, configCommands);
      } catch (err) {
        console.error(ansi.red(err instanceof Error ? err.message : String(err)));
        process.exitCode = 3;
        return;
      }
    } else if (!isVerificationTrusted(projectRoot, configCommands)) {
      if (process.stdin.isTTY && !options.json) {
        console.log(ansi.yellow(`\n! ${t(lang, 'verifyUntrustedTitle')}`));
        for (const cmd of configCommands) {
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
          trustVerificationCommands(projectRoot, configCommands);
        } catch (err) {
          console.error(ansi.red(err instanceof Error ? err.message : String(err)));
          process.exitCode = 3;
          return;
        } finally {
          rl.close();
        }
      } else {
        const fixCmd = `specrule verify ${changeId} --trust`;
        if (options.json) {
          console.log(
            JSON.stringify(
              {
                error: {
                  code: 'VERIFY_COMMANDS_UNTRUSTED',
                  message: t(lang, 'verifyUntrustedNonTty'),
                  commands: configCommands,
                  fix: fixCmd
                }
              },
              null,
              2
            )
          );
        } else {
          console.error(ansi.red(`✖ [VERIFY_COMMANDS_UNTRUSTED] ${t(lang, 'verifyUntrustedNonTty')}`));
          for (const cmd of configCommands) {
            console.error(`    $ ${cmd}`);
          }
          console.error(ansi.yellow(`  Fix: ${fixCmd}`));
        }
        process.exitCode = 3;
        return;
      }
    }
  }

  try {
    const parseNonNegativeMs = (raw?: string): number | undefined => {
      if (raw === undefined || raw === '') return undefined;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const parsedIdleTimeout = parseNonNegativeMs(options.idleTimeout);
    const parsedMaxTimeout = parseNonNegativeMs(options.maxTimeout);
    const parsedLegacyTimeout = parseNonNegativeMs(options.timeout);

    const result = await verifyChange(projectRoot, changeId, {
      strict: Boolean(options.strict),
      testCommand: options.test,
      lintCommand: options.lint,
      buildCommand: options.build,
      idleTimeoutMs: parsedIdleTimeout,
      maxTimeoutMs: parsedMaxTimeout,
      timeoutMs: parsedLegacyTimeout,
      onHeartbeat: options.json
        ? undefined
        : (msg) => {
            console.error(ansi.yellow(msg));
          },
      writeEvidence: options.write !== false
    });

    const resolveExitCode = (): number => {
      if (result.allPassed) return 0;
      if (result.commands.some((c) => c.hangReason === 'idle_timeout')) return 124;
      if (result.commands.some((c) => c.hangReason === 'max_timeout')) return 125;
      return 1;
    };

    if (!result.allPassed) {
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red(`\n✖ ${t(lang, 'verifyFailed')}\n`));
      }
      process.exitCode = resolveExitCode();
      return;
    }

    // Deterministic SDD + TDD Quality X-Ray signals
    const plan = computeReviewPlan(projectRoot, changeId);
    const diffAudit = computeDiffToTestAudit(projectRoot);
    const traceability = scanScenarioTraceability(projectRoot, changeId);
    const redCheck = verifyRedReceiptAtGreen(projectRoot, changeId);
    const contractIntegrity = checkLivingContractIntegrity(projectRoot, plan.productionFiles);
    const uncoveredSpecWarnings = findUncoveredSpecWarnings(
      projectRoot,
      changeId,
      plan.productionFiles
    );
    const invariantBannerLines = renderTopInvariantsBanner(
      projectRoot,
      plan.productionFiles,
      lang,
      8
    );

    // Record explicit `--allow-no-red` waiver into metadata + evidence.md if provided
    if (options.allowNoRed?.trim()) {
      const meta = readChangeMetadata(changeDir, changeId);
      meta.redEvidence = {
        quality: 'weak',
        recordedAt: new Date().toISOString(),
        prodFingerprintAtRed: 'WAIVED',
        testFiles: [],
        failedCount: 0,
        allowNoRedReason: options.allowNoRed.trim()
      };
      writeFileAtomically(
        path.join(changeDir, CHANGE_META_FILE),
        YAML.stringify(meta, { indent: 2 })
      );
    }

    // Hard Gate: Living-spec bound contract tests MUST NOT be deleted or shrunk
    if (!contractIntegrity.ok) {
      const detail = contractIntegrity.violations.map((v) => v.message).join(' | ');
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              error: { code: 'CONTRACT_TEST_SHRINK', message: detail, violations: contractIntegrity.violations }
            },
            null,
            2
          )
        );
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red('\n✖ [CONTRACT_TEST_SHRINK] Living-spec contract test protection failed:'));
        for (const v of contractIntegrity.violations) {
          console.error(ansi.red(`  - ${v.message}`));
        }
        console.error('');
      }
      process.exitCode = 1;
      return;
    }

    // Build high-signal extra lines embedded into `.review-brief.md`
    const briefExtraLines: string[] = [
      ...diffAudit.summaryLines,
      `TDD RED Receipt: ${redCheck.valid ? `VALID (${redCheck.quality})` : redCheck.present ? `INVALID (${redCheck.reason})` : 'not recorded'}`,
      ...(traceability.explicitIds.length > 0
        ? [
            `Scenario Traceability: ${traceability.explicitIds.length - traceability.unmappedIds.length - traceability.skippedIds.length}/${traceability.explicitIds.length} mapped${traceability.unmappedIds.length > 0 ? ` | UNMAPPED: ${traceability.unmappedIds.join(', ')}` : ''}${traceability.skippedIds.length > 0 ? ` | SKIPPED: ${traceability.skippedIds.join(', ')}` : ''}`
          ]
        : []),
      ...contractIntegrity.matchedInvariants.slice(0, 6).map((inv) => `Invariant: ${inv}`)
    ];

    // 1. `--close` single-command closure for `quick` + `light`
    if (options.close) {
      const mustEscalate =
        plan.riskFloor !== 'light' || plan.forbiddenQuickPathsHit.length > 0;

      if (mustEscalate) {
        const upgrade = upgradeChangeMode(projectRoot, changeId, 'full', { lang });
        const { briefPath } = writeReviewBriefFile(projectRoot, changeId, {
          extraContextLines: briefExtraLines
        });
        const relBrief = toPosixPath(path.relative(projectRoot, briefPath));

        if (options.json) {
          console.log(
            JSON.stringify(
              {
                ...result,
                escalated: true,
                code: 'QUICK_ESCALATION_REQUIRED',
                exitCode: 4,
                plan,
                upgrade,
                reviewBriefPath: relBrief,
                uncoveredSpecWarnings
              },
              null,
              2
            )
          );
        } else {
          printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
          console.error(
            ansi.red(
              `\n✖ [QUICK_ESCALATION_REQUIRED] ESCALATE: full — quick --close rejected because change "${changeId}" hit high-risk or forbidden paths.`
            )
          );
          for (const warn of plan.quickScopeWarnings) {
            console.error(ansi.yellow(`  ! ${warn}`));
          }
          console.error(
            ansi.yellow(
              `  Auto-upgraded .specrule.yaml -> mode: full (review tier: ${plan.computedTier.toUpperCase()}, brief written to ${relBrief}).`
            )
          );
          console.error(
            ansi.cyan(
              `  Next: Author delta spec in specrule/changes/${changeId}/specs/, complete ${plan.computedTier} review, then run \`specrule archive ${changeId}\`.\n`
            )
          );
        }
        process.exitCode = 4;
        return;
      }

      if (isNotesTooGeneric(options.notes ?? '')) {
        const msg =
          'Quick closure `--notes` is too generic (<15 chars or filler like "ok"/"done"). Explicitly state the boundaries/edge cases verified (e.g. "checked empty, CRLF, quotes, invalid delimiters").';
        if (options.json) {
          console.log(
            JSON.stringify(
              { ...result, error: { code: 'QUICK_BOUNDARY_CHECK_REQUIRED', message: msg } },
              null,
              2
            )
          );
        } else {
          printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
          console.error(ansi.red(`\n✖ [QUICK_BOUNDARY_CHECK_REQUIRED] ${msg}\n`));
        }
        process.exitCode = 1;
        return;
      }

      // One-time exit-2 boundary & traceability gate for quick --close (prevents CSV7-class silent skips!)
      const warnedMarker = path.join(changeDir, '.close-warned');
      const alreadyWarnedOnce = fs.existsSync(warnedMarker);
      const hasUnmappedQuickScenarios =
        traceability.explicitIds.length > 0 &&
        (traceability.unmappedIds.length > 0 || traceability.skippedIds.length > 0);
      const needsNegativeTests =
        (plan.behaviorDomains.includes('parsing-boundary') ||
          plan.behaviorDomains.includes('numeric') ||
          diffAudit.addedThrowOrGuardLines > 0) &&
        diffAudit.addedNegativeAssertions === 0;

      if (!alreadyWarnedOnce && (hasUnmappedQuickScenarios || needsNegativeTests)) {
        writeFileAtomically(warnedMarker, `${new Date().toISOString()}\n`);
        const reasons: string[] = [];
        if (hasUnmappedQuickScenarios) {
          reasons.push(
            `Unmapped micro-spec scenario(s): ${[...traceability.unmappedIds, ...traceability.skippedIds].join(', ')} (tag tests with [S1]/[S2] or @spec S1)`
          );
        }
        if (needsNegativeTests) {
          reasons.push(
            `Detected ${plan.behaviorDomains.join(', ') || 'error-guard'} changes with 0 negative/error test assertions`
          );
        }

        if (options.json) {
          console.log(
            JSON.stringify(
              {
                ...result,
                boundaryCheckRequired: true,
                code: 'QUICK_BOUNDARY_CHECK_REQUIRED',
                exitCode: 2,
                reasons,
                failureClassChecklist: plan.failureClassChecklist,
                diffAudit,
                traceability
              },
              null,
              2
            )
          );
        } else {
          printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
          console.error(
            ansi.yellow(
              `\n! [QUICK_BOUNDARY_CHECK_REQUIRED] One-time boundary & traceability check triggered (exit 2):`
            )
          );
          for (const r of reasons) {
            console.error(ansi.yellow(`  - ${r}`));
          }
          if (plan.failureClassChecklist.length > 0) {
            console.error(ansi.cyan('  Required Domain Failure Classes to verify & test:'));
            for (const item of plan.failureClassChecklist) {
              console.error(`    * ${item}`);
            }
          }
          console.error(
            ansi.cyan(
              `  Fix: Add 2–3 negative/boundary tests (tagged [S2] if using micro spec.md), then re-run \`specrule verify ${changeId} --close --notes "<verified boundaries>"\`.\n`
            )
          );
        }
        process.exitCode = 2;
        return;
      }

      // Clean quick + light -> record light Stage 2 review + archive --skip-specs in one step!
      const reviewRes = recordChangeReview(projectRoot, changeId, {
        noStage1: true,
        stage2: 'pass',
        tier: 'light',
        reviewer: 'host',
        notes: options.notes!.trim()
      });
      const archiveRes = archiveChange(projectRoot, changeId, { skipSpecs: true });
      const relArch = toPosixPath(path.relative(projectRoot, archiveRes.archiveDir));

      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              closed: true,
              review: reviewRes.review,
              archive: {
                archiveDir: relArch,
                skippedSpecs: archiveRes.skippedSpecs,
                warnings: archiveRes.warnings
              },
              diffAudit,
              traceability,
              redCheck,
              uncoveredSpecWarnings
            },
            null,
            2
          )
        );
        return;
      }

      printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
      for (const line of diffAudit.summaryLines) {
        console.log(`  ${ansi.dim(line)}`);
      }
      for (const w of uncoveredSpecWarnings) {
        console.warn(ansi.yellow(`  ! ${w}`));
      }
      for (const w of archiveRes.warnings) {
        console.warn(ansi.yellow(`  ! ${w}`));
      }
      console.log(
        ansi.green(
          `\n✔ Verified, light-reviewed, and archived quick change "${changeId}" -> ${relArch}`
        )
      );
      if (config.workflow.autoPromptFlow) {
        console.log(`\n${renderArchivedFlowBanner(changeId, 'quick', lang, relArch)}\n`);
      }
      return;
    }

    // 2. `--refresh-review` bounded post-review IMPORTANT fix re-bind
    if (options.refreshReview) {
      try {
        const refreshed = refreshReviewAfterImportantFix(
          projectRoot,
          changeId,
          result.fingerprint
        );
        if (options.json) {
          console.log(
            JSON.stringify(
              { ...result, refreshedReview: refreshed, uncoveredSpecWarnings },
              null,
              2
            )
          );
          return;
        }
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.log(
          ansi.green(
            `\n✔ ${t(lang, 'verifyPassed')} & post-review fix refreshed (${refreshed.changedProdFiles.length} prod file(s), ${refreshed.changedProdLines} line(s), refresh ${refreshed.refreshCount}/1)`
          )
        );
        console.log(`  ${ansi.cyan('Next')}: specrule archive ${changeId}`);
        if (config.workflow.autoPromptFlow) {
          const summary = getChangeSummary(projectRoot, changeId);
          console.log(`\n${renderFlowBanner(summary, lang)}\n`);
        }
        return;
      } catch (err) {
        const code = isSpecRuleError(err) ? err.code : 'REVIEW_REFRESH_DENIED';
        const message = err instanceof Error ? err.message : String(err);
        if (options.json) {
          console.log(JSON.stringify({ ...result, error: { code, message } }, null, 2));
        } else {
          printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
          console.error(ansi.red(`\n✖ ${message}\n`));
        }
        process.exitCode = 1;
        return;
      }
    }

    // 3. Standard passing `verify`: auto-write `.review-brief.md` + emit tier, X-Ray, invariants & inline banner
    let relBrief: string | null = null;
    try {
      const { briefPath } = writeReviewBriefFile(projectRoot, changeId, {
        extraContextLines: briefExtraLines
      });
      relBrief = toPosixPath(path.relative(projectRoot, briefPath));
    } catch {
      // Non-fatal brief write
    }

    if (options.json) {
      console.log(
        JSON.stringify(
          {
            ...result,
            ...(relBrief ? { reviewBriefPath: relBrief } : {}),
            diffAudit,
            traceability,
            redCheck,
            ...(uncoveredSpecWarnings.length > 0 ? { uncoveredSpecWarnings } : {})
          },
          null,
          2
        )
      );
      return;
    }

    printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
    console.log(ansi.green(`\n✔ ${t(lang, 'verifyPassed')}`));
    console.log(
      `  ${ansi.bold('Next Review Tier')}: ${ansi.magenta(plan.computedTier.toUpperCase())} (${plan.recommendedExecution}, budget <=${plan.outputBudgetLines} lines | ${plan.productionFiles.length} prod file(s), ${plan.changedProductionLines} line(s))`
    );
    if (relBrief) {
      console.log(`  ${ansi.bold('Review Brief')}: ${ansi.cyan(relBrief)} (pre-written; no --plan --brief needed)`);
    }
    // Diff-to-Test 3-line X-Ray
    for (const line of diffAudit.summaryLines) {
      console.log(`  ${ansi.dim(line)}`);
    }
    // TDD RED receipt & Scenario traceability signals
    if (redCheck.present) {
      const redColor = redCheck.valid ? ansi.green : ansi.yellow;
      console.log(`  ${redColor(`TDD RED Receipt: ${redCheck.reason}`)}`);
    } else if (plan.computedTier === 'strict' || plan.computedTier === 'standard') {
      console.log(
        ansi.yellow(
          `  ! TDD RED Receipt: not recorded yet (recommended: \`specrule verify ${changeId} --red --test "<targeted>"\` before coding).`
        )
      );
    }
    if (traceability.explicitIds.length > 0) {
      const mappedOk =
        traceability.explicitIds.length -
        traceability.unmappedIds.length -
        traceability.skippedIds.length;
      const traceColor =
        traceability.unmappedIds.length === 0 && traceability.skippedIds.length === 0
          ? ansi.green
          : ansi.yellow;
      console.log(
        `  ${traceColor(`Scenario Traceability: ${mappedOk}/${traceability.explicitIds.length} mapped`)}${traceability.unmappedIds.length > 0 ? ansi.yellow(` | UNMAPPED: ${traceability.unmappedIds.join(', ')}`) : ''}`
      );
    }
    if (plan.untrackedFiles.length > 0) {
      console.log(
        `  ${ansi.yellow('Untracked (MUST inspect)')}: ${plan.untrackedFiles.join(', ')}`
      );
    }
    for (const invLine of invariantBannerLines) {
      console.log(`  ${ansi.cyan(invLine)}`);
    }
    for (const warn of uncoveredSpecWarnings) {
      console.warn(ansi.yellow(`  ! ${warn}`));
    }
    for (const warn of plan.quickScopeWarnings) {
      console.warn(ansi.yellow(`  ! ${warn}`));
    }
    const reviewerFlag = plan.computedTier === 'strict' ? 'subagent' : 'host';
    const nextReviewCmd =
      plan.mode === 'quick' && plan.computedTier === 'light'
        ? `specrule verify ${changeId} --close --notes "<verified boundaries>"`
        : plan.computedTier === 'strict'
          ? `1) blind subagent writes .probes/__sr_probe_*.test.* & runs \`specrule probe ${changeId}\`  2) specrule review ${changeId} --stage1 pass --stage2 pass --tier strict --reviewer subagent --notes "<summary>"`
          : `specrule review ${changeId} --stage1 pass --stage2 pass --tier ${plan.computedTier} --reviewer ${reviewerFlag} --notes "<summary>"`;
    console.log(`  ${ansi.cyan('Next')}: ${nextReviewCmd}`);

    if (config.workflow.autoPromptFlow) {
      try {
        const summary = getChangeSummary(projectRoot, changeId);
        console.log(`\n${renderFlowBanner(summary, lang)}\n`);
      } catch {
        console.log('');
      }
    } else {
      console.log('');
    }
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}

function printVerifyHeaderAndGates(
  projectRoot: string,
  changeId: string,
  result: Awaited<ReturnType<typeof verifyChange>>,
  lang: ReturnType<typeof resolveLanguage>
): void {
  console.log(`\n${ansi.bold(ansi.cyan(t(lang, 'verifyTitle')))} — ${changeId}\n`);

  const valIcon = result.validation.valid ? ansi.green('✔') : ansi.red('✖');
  console.log(
    `  ${valIcon} ${ansi.bold('Gate A — Spec Validation')}: ${result.validation.valid ? 'PASS' : 'FAIL'}`
  );
  for (const issue of result.validation.issues) {
    const color = issue.severity === 'error' ? ansi.red : ansi.yellow;
    console.log(`    ${color(`[${issue.severity.toUpperCase()}] ${issue.code}`)}: ${issue.message}`);
  }

  if (result.noCommandsConfigured) {
    console.error(ansi.red(`  ✖ [NO_COMMANDS_CONFIGURED] ${t(lang, 'verifyNoCommands')}`));
  } else {
    for (const cmd of result.commands) {
      const icon = cmd.passed ? ansi.green('✔') : ansi.red('✖');
      const timeoutTag =
        cmd.hangReason === 'idle_timeout'
          ? ' [HUNG: IDLE_TIMEOUT]'
          : cmd.hangReason === 'max_timeout'
            ? ' [TIMEOUT: MAX_TIMEOUT]'
            : '';
      const extTag = cmd.cpuExtensions ? ` (+${cmd.cpuExtensions} CPU-active ext)` : '';
      console.log(
        `  ${icon} ${ansi.bold(`Gate B — ${cmd.label}`)} (${ansi.dim(cmd.command)}): exit ${cmd.exitCode}${timeoutTag}${extTag} in ${cmd.durationMs}ms`
      );
      if (cmd.diagnosticHint) {
        console.log(ansi.yellow(`    ! ${cmd.diagnosticHint}`));
      }
      if (!cmd.passed) {
        console.log(ansi.dim(cmd.outputTail.split('\n').map((l) => `    ${l}`).join('\n')));
      }
    }
  }

  if (result.evidencePath) {
    console.log(
      `\n  ${ansi.dim(`${t(lang, 'verifyEvidenceRecorded')}: ${toPosixPath(path.relative(projectRoot, result.evidencePath))}`)}`
    );
  }
}
