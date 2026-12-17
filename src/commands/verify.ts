import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import { toPosixPath } from '../core/paths.js';
import { computeReviewPlan } from '../core/review-planner.js';
import {
  isVerificationTrusted,
  trustVerificationCommands
} from '../core/trust.js';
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

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      const code = resolveExitCode();
      if (code !== 0) process.exitCode = code;
      return;
    }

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

    if (result.allPassed) {
      console.log(ansi.green(`\n✔ ${t(lang, 'verifyPassed')}`));
      try {
        const plan = computeReviewPlan(projectRoot, changeId);
        console.log(
          `  ${ansi.bold('Next Review Tier')}: ${ansi.magenta(plan.computedTier.toUpperCase())} (${plan.recommendedExecution}, budget <=${plan.outputBudgetLines} lines | ${plan.productionFiles.length} prod file(s), ${plan.changedProductionLines} line(s))`
        );
        if (plan.untrackedFiles.length > 0) {
          console.log(
            `  ${ansi.yellow('Untracked (MUST inspect)')}: ${plan.untrackedFiles.join(', ')}`
          );
        }
        // Emit full verbatim risk/scope warnings so agents never miss QUICK_RISK_EXCEEDED
        for (const warn of plan.quickScopeWarnings) {
          console.warn(ansi.yellow(`  ! ${warn}`));
        }
        const nextReviewCmd =
          plan.mode === 'quick' && plan.computedTier === 'light'
            ? `specrule review ${changeId} --tier light --no-stage1 --stage2 pass --reviewer host --notes "<summary>"`
            : `specrule review ${changeId} --plan --brief`;
        console.log(`  ${ansi.cyan('Next')}: ${nextReviewCmd}\n`);
      } catch {
        console.log('');
      }
    } else {
      console.error(ansi.red(`\n✖ ${t(lang, 'verifyFailed')}\n`));
      process.exitCode = resolveExitCode();
    }
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
