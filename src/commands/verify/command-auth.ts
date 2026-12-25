import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { ansi } from '../../core/ansi.js';
import type { loadConfig } from '../../core/config.js';
import {
  isCommandSetTrusted,
  trustAdditionalVerificationCommands
} from '../../core/trust.js';
import { t, type resolveLanguage } from '../../i18n/index.js';
import { canPromptInteractive } from '../../core/interactive-tty.js';
import type { VerifyCommandOptions } from './helpers.js';

/**
 * Enforces Hard Override Lock and Unified Trust Gate for `specrule verify`.
 * Returns `true` when verification commands are authorized to execute; otherwise
 * prints diagnostics, sets `process.exitCode`, and returns `false`.
 */
export async function authorizeVerifyCommands(
  projectRoot: string,
  changeId: string,
  config: ReturnType<typeof loadConfig>,
  lang: ReturnType<typeof resolveLanguage>,
  options: VerifyCommandOptions
): Promise<boolean> {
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
    return false;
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
    // Never silently auto-trust config.yaml#probeCommand during non-dual-TTY `verify --trust`
    ...(canPromptInteractive({ json: options.json }) && config.verification.probeCommand?.trim()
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
        return false;
      }
    }
    // Ad-hoc CLI overrides (`cliOverrideCommands`) are authorized one-shot for this invocation ONLY (never persisted to trust store)
  } else if (
    allCommandsToExecute.length > 0 &&
    !isCommandSetTrusted(projectRoot, allCommandsToExecute)
  ) {
    if (canPromptInteractive({ json: options.json })) {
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
          return false;
        }
        if (configCommands.length > 0) {
          trustAdditionalVerificationCommands(projectRoot, configCommands);
        }
      } catch (err) {
        console.error(ansi.red(err instanceof Error ? err.message : String(err)));
        process.exitCode = 3;
        return false;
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
      return false;
    }
  }

  return true;
}
