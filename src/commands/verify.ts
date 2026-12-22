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
import { CHANGE_META_FILE, getChangeDir, toPosixPath, resolveCommandProjectRoot } from '../core/paths.js';
import { detectProjectProbeLang, probeFileHint } from '../core/probe-runner.js';
import { renderArchivedFlowBanner, renderFlowBanner } from '../core/protocol.js';
import {
  diagnoseTrustedBaseRedSpecialization,
  findRegisteredSliceWorktreeMatchForRed,
  isExternalVitestNodeModulesBlocked,
  parseSafeTargetedRedCommand,
  recordRedReceipt,
  verifyRedReceiptAtGreen,
  type RedSpecializationDiagnostic
} from '../core/red-receipt.js';
import { computeReviewPlan, writeReviewBriefFile } from '../core/review-planner.js';
import {
  checkForbidGuardrails,
  checkLivingContractIntegrity,
  findUncoveredSpecWarnings,
  renderTopInvariantsBanner
} from '../core/spec-index.js';
import {
  computeDiffToTestAudit,
  extractInvariantsFromMarkdown,
  scanScenarioTraceability
} from '../core/traceability.js';
import {
  isCommandSetTrusted,
  trustAdditionalVerificationCommands
} from '../core/trust.js';
import { readChangeMetadata } from '../core/validator.js';
import { formatEvidenceEntry, verifyChange } from '../core/verifier.js';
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

function buildAutoQuickNotes(
  plan: ReturnType<typeof computeReviewPlan>,
  traceability: ReturnType<typeof scanScenarioTraceability>,
  diffAudit: ReturnType<typeof computeDiffToTestAudit>
): string {
  const mapped = traceability.explicitIds.length
    ? `[${traceability.explicitIds.join('/')}] mapped`
    : 'tests verified';
  const files =
    plan.productionFiles.length > 0
      ? plan.productionFiles.slice(0, 3).join(', ')
      : 'workspace';
  return `Quick auto-summary: ${mapped}; ${plan.productionFiles.length} prod file(s) (${files}), +${diffAudit.addedTestCases} test(s), ${diffAudit.addedNegativeAssertions} negative assertion(s).`;
}

const UNSAFE_FIX_SHELL_META_RE = /[;&|<>`$()\x00-\x1f\x7f-\x9f]/;

function formatSafeRedFixCommand(changeId: string, redRawCmd: string, isCliRedOverride: boolean): string {
  if (!isCliRedOverride) {
    return `specrule verify ${changeId} --red --trust`;
  }
  if (UNSAFE_FIX_SHELL_META_RE.test(redRawCmd)) {
    return `specrule verify ${changeId} --red --trust --test "<verified-test-command>"`;
  }
  const escaped = redRawCmd.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `specrule verify ${changeId} --red --trust --test "${escaped}"`;
}

type RedUntrustedReason =
  | 'config_untrusted'
  | 'external_node_modules_symlink'
  | 'cli_override_untrusted';

function diagnoseRedUntrustedReason(
  projectRoot: string,
  redRawCmd: string,
  configTestCmd: string,
  isCliRedOverride: boolean,
  configTestTrusted: boolean
): RedUntrustedReason {
  if (!isCliRedOverride || !configTestTrusted) {
    return 'config_untrusted';
  }
  if (isExternalVitestNodeModulesBlocked(projectRoot, redRawCmd, configTestCmd)) {
    return 'external_node_modules_symlink';
  }
  return 'cli_override_untrusted';
}

export async function runVerifyCommand(
  changeId: string,
  options: VerifyCommandOptions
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

  // 0. TDD RED receipt mode (`specrule verify <id> --red`)
  if (options.red) {
    // Check registered slice-worktree guard BEFORE trust gate so slice errors stay explicit
    try {
      const sliceMatch = findRegisteredSliceWorktreeMatchForRed(projectRoot, changeId);
      if (sliceMatch) {
        const msg = `RED_RECEIPT_INVALID: Cannot record TDD RED inside registered slice worktree "${sliceMatch.slice}" (${sliceMatch.branch}). Record 1 TDD RED receipt on the primary worktree branch BEFORE creating slice worktrees, then implement GREEN strictly inside each slice worktree.`;
        if (options.json) {
          console.log(JSON.stringify({ error: { code: 'RED_RECEIPT_INVALID', message: msg } }, null, 2));
        } else {
          console.error(ansi.red(`✖ ${msg}`));
        }
        process.exitCode = 1;
        return;
      }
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

    // Unified trust gate for RED test command BEFORE spawning any child process
    if (options.test !== undefined && !options.test.trim()) {
      const msg = 'VERIFY_OVERRIDE_DENIED: --test cannot be empty or whitespace.';
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'VERIFY_OVERRIDE_DENIED', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
    const redRawCmd = (options.test ?? config.verification.testCommand ?? '').trim();
    const isCliRedOverride = Boolean(options.test?.trim());
    const configTestCmd = (config.verification.testCommand ?? '').trim();
    const configTestTrusted = Boolean(configTestCmd && isCommandSetTrusted(projectRoot, [configTestCmd]));
    let parsedSafeRed =
      isCliRedOverride && redRawCmd
        ? parseSafeTargetedRedCommand(projectRoot, redRawCmd)
        : null;
    let specializationDiag: RedSpecializationDiagnostic | null = null;
    if (!parsedSafeRed && isCliRedOverride && redRawCmd && configTestTrusted) {
      specializationDiag = diagnoseTrustedBaseRedSpecialization(projectRoot, redRawCmd, configTestCmd);
      if (specializationDiag.matched && specializationDiag.result) {
        parsedSafeRed = specializationDiag.result;
      }
    }
    if (redRawCmd) {
      const alreadyTrusted = isCommandSetTrusted(projectRoot, [redRawCmd]);
      const safeScopedRed = Boolean(parsedSafeRed);
      if (!alreadyTrusted && !safeScopedRed) {
        if (options.trust) {
          // Persist ONLY repository-configured commands to trust store; ad-hoc CLI overrides are one-shot
          if (!isCliRedOverride) {
            try {
              trustAdditionalVerificationCommands(projectRoot, [redRawCmd]);
            } catch (err) {
              console.error(ansi.red(err instanceof Error ? err.message : String(err)));
              process.exitCode = 3;
              return;
            }
          }
        } else if (process.stdin.isTTY && !options.json) {
          console.log(ansi.yellow(`\n! ${t(lang, 'verifyUntrustedTitle')}`));
          console.log(`    $ ${ansi.cyan(redRawCmd)}`);
          const rl = readline.createInterface({ input, output });
          try {
            const answer = (await rl.question(`\n${t(lang, 'verifyTrustPrompt')} [y/N]: `))
              .trim()
              .toLowerCase();
            if (answer !== 'y' && answer !== 'yes') {
              console.error(ansi.red(t(lang, 'verifyTrustDeclined')));
              process.exitCode = 3;
              return;
            }
            if (!isCliRedOverride) {
              trustAdditionalVerificationCommands(projectRoot, [redRawCmd]);
            }
          } catch (err) {
            console.error(ansi.red(err instanceof Error ? err.message : String(err)));
            process.exitCode = 3;
            return;
          } finally {
            rl.close();
          }
        } else {
          const reason = diagnoseRedUntrustedReason(
            projectRoot,
            redRawCmd,
            configTestCmd,
            isCliRedOverride,
            configTestTrusted
          );
          const fixCmd = formatSafeRedFixCommand(changeId, redRawCmd, isCliRedOverride);
          const detailMsg =
            reason === 'external_node_modules_symlink'
              ? lang === 'zh-CN'
                ? `配置命令已受信任，但检测到 node_modules / node_modules/vitest 为指向仓库外的 symlink/junction，安全守卫已拦截自动特化。请单次显式传 --trust 执行，或直接运行 \`specrule verify ${changeId} --red\` 使用配置命令。`
                : `Configured testCommand is trusted, but node_modules / node_modules/vitest is an external symlink/junction outside repository boundary so automatic --test specialization was blocked. Pass one-shot --trust or run \`specrule verify ${changeId} --red\`.`
              : reason === 'cli_override_untrusted'
                ? lang === 'zh-CN'
                  ? `配置命令已受信任，但本次 CLI \`--test\` 覆写命令不在免审自动特化白名单内。请单次显式传 --trust 执行（不会写入持久化信任库）。`
                  : `Configured testCommand is trusted, but this ad-hoc CLI --test override is outside the safe auto-specialization allowlist. Pass one-shot --trust (never persisted to trust store).`
                : t(lang, 'verifyUntrustedNonTty');
          const specializationDetail =
            specializationDiag && !specializationDiag.matched
              ? { driverId: specializationDiag.driverId, reasonCode: specializationDiag.reasonCode, reason: specializationDiag.reason }
              : undefined;
          if (options.json) {
            console.log(JSON.stringify({ error: { code: 'VERIFY_COMMANDS_UNTRUSTED', reason, message: detailMsg, commands: [redRawCmd], fix: fixCmd, ...(specializationDetail ? { specializationDetail } : {}) } }, null, 2));
          } else {
            console.error(ansi.red(`✖ [VERIFY_COMMANDS_UNTRUSTED] ${detailMsg}`));
            if (specializationDetail?.reason) {
              console.error(ansi.dim(`  Detail: ${specializationDetail.driverId ? `[${specializationDetail.driverId}] ` : ''}${specializationDetail.reason}`));
            }
            console.error(`    $ ${UNSAFE_FIX_SHELL_META_RE.test(redRawCmd) ? '<redacted: disallowed shell or control characters>' : redRawCmd}`);
            console.error(ansi.yellow(`  Fix: ${fixCmd}`));
          }
          process.exitCode = 3;
          return;
        }
      }
    }

    try {
      const receipt = await recordRedReceipt(projectRoot, changeId, {
        testCommand: options.test,
        safeDirectExec: parsedSafeRed ?? undefined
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
      const msg = `Cannot use --close on full-mode change "${changeId}". Run \`specrule finish ${changeId}\` (or \`verify\` -> \`review\` -> \`archive\`).`;
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'CLOSE_QUICK_ONLY', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
  }

  // Pre-flight validation for `--refresh-review` (zero-side-effect hard rejections)
  if (options.refreshReview) {
    if (options.allowNoRed !== undefined) {
      const msg =
        'REVIEW_REFRESH_DENIED: Cannot combine --refresh-review with --allow-no-red. Re-run full review instead.';
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'REVIEW_REFRESH_DENIED', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
    if (options.test !== undefined || options.lint !== undefined || options.build !== undefined) {
      const msg =
        'REVIEW_REFRESH_DENIED: Cannot combine --refresh-review with --test/--lint/--build command overrides. Re-run using the trusted repository verification commands.';
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'REVIEW_REFRESH_DENIED', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
    try {
      refreshReviewAfterImportantFix(projectRoot, changeId, '', { dryRun: true });
    } catch (err) {
      const code = isSpecRuleError(err) ? err.code : 'REVIEW_REFRESH_DENIED';
      const msg = err instanceof Error ? err.message : String(err);
      if (options.json) console.log(JSON.stringify({ error: { code, message: msg } }, null, 2));
      else console.error(ansi.red(`✖ ${msg}`));
      process.exitCode = 1;
      return;
    }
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
      console.log(JSON.stringify({ error: { code: 'VERIFY_OVERRIDE_DENIED', message: msg } }, null, 2));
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
  const cliOverrideCommands = [
    options.test?.trim() ?? '',
    options.lint?.trim() ?? '',
    options.build?.trim() ?? ''
  ].filter(Boolean);
  const allCommandsToExecute = [
    options.test?.trim() || config.verification.testCommand?.trim() || '',
    options.lint?.trim() || config.verification.lintCommand?.trim() || '',
    options.build?.trim() || config.verification.buildCommand?.trim() || ''
  ].filter(Boolean);
  const commandsToTrust = [
    ...configCommands,
    // Never silently auto-trust config.yaml#probeCommand during non-TTY `verify --trust`
    ...(process.stdin.isTTY && config.verification.probeCommand?.trim()
      ? [config.verification.probeCommand.trim()]
      : [])
  ];

  if (options.trust) {
    if (commandsToTrust.length > 0) {
      try {
        trustAdditionalVerificationCommands(projectRoot, commandsToTrust);
      } catch (err) {
        console.error(ansi.red(err instanceof Error ? err.message : String(err)));
        process.exitCode = 3;
        return;
      }
    }
    // Ad-hoc CLI overrides (`cliOverrideCommands`) are authorized one-shot for this invocation ONLY (never persisted to trust store)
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
      const fixCmd =
        cliOverrideCommands.length > 0
          ? `specrule verify ${changeId} --trust`
          : `specrule verify ${changeId} --trust`;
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
        console.error(ansi.red(`✖ [VERIFY_COMMANDS_UNTRUSTED] ${t(lang, 'verifyUntrustedNonTty')}`));
        for (const cmd of allCommandsToExecute) {
          console.error(`    $ ${cmd}`);
        }
        console.error(ansi.yellow(`  Fix: ${fixCmd}`));
      }
      process.exitCode = 3;
      return;
    }
  }

  // Pre-flight RED conservation gate: when a RED receipt exists and was tampered (and not waived),
  // hard-fail BEFORE running commands or writing `evidence.md` / `lastVerifiedFingerprint` (zero side effects).
  const preCleanAllowNoRed =
    options.allowNoRed !== undefined
      ? options.allowNoRed.replace(/[\x00-\x1f\x7f\u200b-\u200d\ufeff]/g, '').trim()
      : undefined;
  const preBlankWaiver = preCleanAllowNoRed !== undefined && !preCleanAllowNoRed;
  if (preBlankWaiver) {
    const msg =
      '`--allow-no-red` requires a non-empty audit reason (blank/whitespace reasons are rejected).';
    if (options.json) {
      console.log(
        JSON.stringify(
          { error: { code: 'RED_RECEIPT_REQUIRED', message: msg } },
          null,
          2
        )
      );
    } else {
      console.error(ansi.red(`\n✖ [RED_RECEIPT_REQUIRED] ${msg}\n`));
    }
    process.exitCode = 2;
    return;
  }
  const requireTddVerify = config.workflow.requireTdd !== false;
  let preRedTamperedOrInvalid = false;
  if (fs.existsSync(changeDir) && requireTddVerify && !options.refreshReview) {
    const preMeta = readChangeMetadata(changeDir, changeId);
    const existingPreWaiver = preMeta.redEvidence?.allowNoRedReason?.trim() || '';
    const hasPreWaiver = !preBlankWaiver && Boolean(preCleanAllowNoRed || existingPreWaiver);
    const preRedCheck = verifyRedReceiptAtGreen(projectRoot, changeId);
    if (preRedCheck.present && !preRedCheck.valid && !hasPreWaiver) {
      preRedTamperedOrInvalid = true;
      if (preRedCheck.tamperedFiles.length > 0) {
        const msg = `${preRedCheck.reason} Restore RED assertions or pass \`specrule verify ${changeId} --allow-no-red "<reason>"\` to waive explicitly.`;
        if (options.json) {
          console.log(
            JSON.stringify(
              {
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
          console.error(ansi.red(`\n✖ [RED_RECEIPT_INVALID] ${msg}\n`));
        }
        process.exitCode = 2;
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
      writeEvidence:
        options.refreshReview || preRedTamperedOrInvalid ? false : options.write !== false,
      writeMeta: !options.refreshReview && !preRedTamperedOrInvalid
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
    const invariantBannerLines = renderTopInvariantsBanner(
      projectRoot,
      plan.productionFiles,
      lang,
      8
    );

    // Reject empty/whitespace/invisible-only explicit `--allow-no-red` reason
    const cleanAllowNoRed =
      options.allowNoRed !== undefined
        ? options.allowNoRed.replace(/[\x00-\x1f\x7f\u200b-\u200d\ufeff]/g, '').trim()
        : undefined;
    if (cleanAllowNoRed !== undefined && !cleanAllowNoRed) {
      const msg = '`--allow-no-red` requires a non-empty audit reason (blank/whitespace reasons are rejected).';
      if (options.json) {
        console.log(
          JSON.stringify(
            { ...result, error: { code: 'RED_RECEIPT_REQUIRED', message: msg } },
            null,
            2
          )
        );
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red(`\n✖ [RED_RECEIPT_REQUIRED] ${msg}\n`));
      }
      process.exitCode = 2;
      return;
    }

    // Record explicit `--allow-no-red` waiver into metadata + evidence.md if provided
    if (cleanAllowNoRed) {
      const meta = readChangeMetadata(changeDir, changeId);
      const nowIso = new Date().toISOString();
      meta.updatedAt = nowIso;
      meta.redEvidence = {
        quality: 'weak',
        recordedAt: nowIso,
        prodFingerprintAtRed: 'WAIVED',
        testFiles: [],
        failedCount: 0,
        allowNoRedReason: cleanAllowNoRed
      };
      writeFileAtomically(
        path.join(changeDir, CHANGE_META_FILE),
        YAML.stringify(meta, { indent: 2 })
      );
    }

    // Hard Gate: Existing RED receipt MUST stay valid at GREEN (unless explicitly waived via --allow-no-red,
    // or running --refresh-review which delegates to refreshReviewAfterImportantFix for unified REVIEW_REFRESH_DENIED reporting)
    const activeWaiver =
      cleanAllowNoRed ||
      (options.allowNoRed === undefined &&
        Boolean(metaForAudit.redEvidence?.allowNoRedReason?.trim()));
    if (
      requireTddVerify &&
      !options.refreshReview &&
      redCheck.present &&
      !redCheck.valid &&
      !activeWaiver
    ) {
      const msg = `${redCheck.reason} Restore RED assertions or pass \`specrule verify ${changeId} --allow-no-red "<reason>"\` to waive explicitly.`;
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              error: {
                code: 'RED_RECEIPT_INVALID',
                message: msg,
                tamperedFiles: redCheck.tamperedFiles,
                droppedBlocks: redCheck.droppedBlocks
              }
            },
            null,
            2
          )
        );
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red(`\n✖ [RED_RECEIPT_INVALID] ${msg}\n`));
      }
      process.exitCode = 2;
      return;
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

    // Hard Gate: Read-only store & baseline living-spec `specrule-forbid` guardrails
    if (!guardrailCheck.ok) {
      const primaryCode = guardrailCheck.violations[0]?.code ?? 'GUARDRAIL_VIOLATION';
      const detail = guardrailCheck.violations.map((v) => v.message).join(' | ');
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              error: { code: primaryCode, message: detail, violations: guardrailCheck.violations }
            },
            null,
            2
          )
        );
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red(`\n✖ [${primaryCode}] Read-only guardrail check failed:`));
        for (const v of guardrailCheck.violations) {
          console.error(ansi.red(`  - ${v.message}`));
        }
        console.error('');
      }
      process.exitCode = 1;
      return;
    }

    const isQuickMode = plan.mode === 'quick';
    // Build high-signal extra lines embedded into `.review-brief.md`
    const briefExtraLines: string[] = [
      ...diffAudit.summaryLines,
      `TDD RED Receipt: ${isQuickMode && !redCheck.present ? 'skipped (quick mode)' : redCheck.valid ? `VALID (${redCheck.quality})` : redCheck.present ? `WARNING (${redCheck.reason})` : 'not recorded'}`,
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
        const upgrade = upgradeChangeMode(projectRoot, changeId, 'full', {
          lang,
          noTasks: true,
          escalatedFromQuick: true
        });
        const { briefPath } = writeReviewBriefFile(projectRoot, changeId, {
          extraContextLines: briefExtraLines
        });
        const relBrief = toPosixPath(path.relative(projectRoot, briefPath));
        const createdRelFiles = upgrade.createdFiles.map((f) =>
          toPosixPath(path.relative(projectRoot, f))
        );
        const sanitizedWarnings = plan.quickScopeWarnings.map((w) =>
          w.replace(/[;.]\s*consider upgrading via `specrule mode [^`]+`\./i, '.')
        );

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
                createdFiles: createdRelFiles,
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
          for (const warn of sanitizedWarnings) {
            console.error(ansi.yellow(`  ! ${warn}`));
          }
          console.error(
            ansi.yellow(
              `  Auto-upgraded .specrule.yaml -> mode: full (review tier: ${plan.computedTier.toUpperCase()}, brief written to ${relBrief}).`
            )
          );
          if (createdRelFiles.length > 0) {
            console.error(ansi.dim(`  Migrated/scaffolded: ${createdRelFiles.join(', ')}`));
          }
          console.error(
            ansi.cyan(
              `  Next (1 - Recommended): Review migrated delta spec, add a failing edge-case test and record \`specrule verify ${changeId} --red --test <test-file>\`, then run \`specrule finish ${changeId}\`.`
            )
          );
          console.error(
            ansi.cyan(
              `  Next (2 - Already implemented & green): Run \`specrule finish ${changeId} --allow-no-red "escalated from quick: <verified summary>"\` (strict blind probe & contract gates still apply).\n`
            )
          );
        }
        process.exitCode = 4;
        return;
      }

      // Optional --notes in quick mode: if omitted, auto-generate; if manually provided, check length >= 10 (no filler blacklist)
      const manualNotes = options.notes?.trim() ?? '';
      if (manualNotes.length > 0 && manualNotes.length < 10) {
        const msg =
          'Quick closure `--notes` must be at least 10 characters when provided (or omit `--notes` to auto-generate from [S1]/[S2] & diff).';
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

      // v0.5.1 zero-false-positive hard exit-2 gate for quick --close (2 deterministic rules ONLY, listing ALL gaps in 1 shot):
      // 1. Micro spec.md exists and has a non-placeholder Invariant;
      // 2. Every explicit [S1]/[S2] scenario in micro spec.md is mapped in tests (not unmapped/skipped).
      // Static negative-assertion heuristic is ADVISORY WARNING ONLY (never exit 2!).
      const microSpecPath = path.join(changeDir, 'spec.md');
      const reasons: string[] = [];
      if (!fs.existsSync(microSpecPath)) {
        reasons.push(
          `Missing quick micro spec.md at specrule/changes/${changeId}/spec.md (must define [S1], [S2], and ### Invariant:).`
        );
      } else {
        const microRaw = fs.readFileSync(microSpecPath, 'utf8');
        const invs = extractInvariantsFromMarkdown(microRaw);
        if (invs.length === 0) {
          reasons.push(
            `Quick micro spec.md has an empty or placeholder Invariant (replace the HTML comment on \`### Invariant:\` / \`### 不变量:\` with a concrete constraint).`
          );
        }
      }

      const missingIds = [...traceability.unmappedIds, ...traceability.skippedIds];
      if (traceability.explicitIds.length === 0) {
        reasons.push(
          `Quick micro spec.md must declare at least 1 explicit scenario ID (e.g. \`#### Scenario [S1]: ...\`) and map it in tests.`
        );
      } else if (missingIds.length > 0) {
        reasons.push(
          `Unmapped/skipped micro-spec scenario(s): ${missingIds.join(', ')} (tag tests with [S1]/[S2] or @spec S1).`
        );
      }

      const advisoryWarnings: string[] = [];
      const hasNegativeHeuristicGap =
        (plan.behaviorDomains.includes('parsing-boundary') ||
          plan.behaviorDomains.includes('numeric') ||
          diffAudit.addedThrowOrGuardLines > 0) &&
        diffAudit.addedNegativeAssertions === 0;
      if (hasNegativeHeuristicGap) {
        advisoryWarnings.push(
          `Advisory: detected ${plan.behaviorDomains.join(', ') || 'error-guard'} changes with 0 detected negative/error assertions (non-blocking warning).`
        );
      }

      if (reasons.length > 0) {
        if (options.json) {
          console.log(
            JSON.stringify(
              {
                ...result,
                boundaryCheckRequired: true,
                code: 'QUICK_BOUNDARY_CHECK_REQUIRED',
                exitCode: 2,
                reasons,
                advisoryWarnings,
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
              `\n! [QUICK_BOUNDARY_CHECK_REQUIRED] Fix ALL listed gap(s) in 1 pass (exit 2):`
            )
          );
          for (const r of reasons) {
            console.error(ansi.yellow(`  - ${r}`));
          }
          if (plan.failureClassChecklist.length > 0) {
            console.error(ansi.cyan('  Domain Failure-Class Reminder:'));
            for (const item of plan.failureClassChecklist) {
              console.error(`    * ${item}`);
            }
          }
          console.error(
            ansi.cyan(
              `  Fix: Update spec.md Invariant & tag tests with [S1]/[S2], then re-run \`specrule finish ${changeId}\` (or \`specrule verify ${changeId} --close\`).\n`
            )
          );
        }
        process.exitCode = 2;
        return;
      }

      const resolvedNotes =
        manualNotes || buildAutoQuickNotes(plan, traceability, diffAudit);

      // Clean quick + light -> record light Stage 2 review + archive --skip-specs in one step!
      const reviewRes = recordChangeReview(projectRoot, changeId, {
        noStage1: true,
        stage2: 'pass',
        tier: 'light',
        reviewer: 'host',
        notes: resolvedNotes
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
              redCheck: redCheck.present ? redCheck : { skipped: true },
              advisoryWarnings,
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
      for (const w of advisoryWarnings) {
        console.warn(ansi.yellow(`  ! ${w}`));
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
        const evidenceEntry =
          options.write !== false && result.commands.length > 0
            ? formatEvidenceEntry(
                result.timestamp,
                result.validation,
                result.commands,
                result.fingerprint,
                result.tasksSnapshot
              )
            : undefined;
        const refreshed = refreshReviewAfterImportantFix(
          projectRoot,
          changeId,
          result.fingerprint,
          {
            timestamp: result.timestamp,
            tasksSnapshot: result.tasksSnapshot,
            evidenceEntry
          }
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
    const probeHint = probeFileHint(detectProjectProbeLang(projectRoot));
    const nextReviewCmd =
      plan.mode === 'quick' && plan.computedTier === 'light'
        ? `specrule verify ${changeId} --close --notes "<verified boundaries>"`
        : plan.computedTier === 'strict'
          ? `1) blind subagent writes ${probeHint} & runs \`specrule probe ${changeId}\`  2) specrule review ${changeId} --stage1 pass --stage2 pass --tier strict --reviewer subagent --notes "<summary>"`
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
