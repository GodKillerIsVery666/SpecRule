import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { ansi } from '../core/ansi.js';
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
import { getChangeDir, toPosixPath } from '../core/paths.js';
import { renderArchivedFlowBanner, renderFlowBanner } from '../core/protocol.js';
import { computeReviewPlan, writeReviewBriefFile } from '../core/review-planner.js';
import { findUncoveredSpecWarnings, querySpecContext } from '../core/spec-index.js';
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
  close?: boolean;
  notes?: string;
  refreshReview?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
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

  // Idempotency guard for `--close`: if already archived cleanly, exit 0 without error
  const changeDir = getChangeDir(projectRoot, changeId);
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
      const msg = 'Quick closure (`verify --close`) requires non-empty --notes "<summary>" for auditability.';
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
        // Non-TTY / AI agent / CI / --json MUST fail closed with distinct exit code 3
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

    // All verification gates passed! Compute review plan & living-spec radar warnings.
    const plan = computeReviewPlan(projectRoot, changeId);
    const uncoveredSpecWarnings = findUncoveredSpecWarnings(
      projectRoot,
      changeId,
      plan.productionFiles
    );
    const contextLines =
      plan.productionFiles.length > 0
        ? querySpecContext(projectRoot, plan.productionFiles, { lang, maxLines: 20 })
            .matchedSpecs.flatMap((m) => [
              `[${m.capability}] ${m.specPath} (${m.matchReason})`,
              ...m.invariants.slice(0, 3).map((inv) => `  * ${inv}`)
            ])
        : [];

    // 1. `--close` single-command closure for `quick` + `light` (with hard exit-4 escalation!)
    if (options.close) {
      const mustEscalate =
        plan.riskFloor !== 'light' || plan.forbiddenQuickPathsHit.length > 0;

      if (mustEscalate) {
        const upgrade = upgradeChangeMode(projectRoot, changeId, 'full', { lang });
        const { briefPath } = writeReviewBriefFile(projectRoot, changeId, {
          extraContextLines: contextLines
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
              uncoveredSpecWarnings
            },
            null,
            2
          )
        );
        return;
      }

      printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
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

    // 3. Standard passing `verify`: auto-write `.review-brief.md` + emit tier, warnings & inline banner
    let relBrief: string | null = null;
    try {
      const { briefPath } = writeReviewBriefFile(projectRoot, changeId, {
        extraContextLines: contextLines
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
    if (plan.untrackedFiles.length > 0) {
      console.log(
        `  ${ansi.yellow('Untracked (MUST inspect)')}: ${plan.untrackedFiles.join(', ')}`
      );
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
        ? `specrule verify ${changeId} --close --notes "<summary>"`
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
