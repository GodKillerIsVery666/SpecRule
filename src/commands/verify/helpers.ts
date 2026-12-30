import path from 'node:path';
import { ansi } from '../../core/ansi.js';
import { toPosixPath } from '../../core/paths.js';
import { isExternalVitestNodeModulesBlocked } from '../../core/red-receipt.js';
import { isBareSourceOrTestFileToken } from '../../core/red-receipt/base-unwrap.js';
import type { computeReviewPlan } from '../../core/review-planner.js';
import type {
  computeDiffToTestAudit,
  scanScenarioTraceability
} from '../../core/traceability.js';
import type { verifyChange } from '../../core/verifier.js';
import { t, type resolveLanguage } from '../../i18n/index.js';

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

export function buildAutoQuickNotes(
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

export const UNSAFE_FIX_SHELL_META_RE = /[;&|<>`$()\x00-\x1f\x7f-\x9f]/;

export function formatSafeRedFixCommand(
  changeId: string,
  redRawCmd: string,
  isCliRedOverride: boolean
): string {
  if (!isCliRedOverride) {
    return `specrule verify ${changeId} --red --trust`;
  }
  if (isBareSourceOrTestFileToken(redRawCmd)) {
    return `specrule verify ${changeId} --red --test "<targeted test command>" (or omit --test to run configured testCommand)`;
  }
  if (UNSAFE_FIX_SHELL_META_RE.test(redRawCmd)) {
    return `specrule verify ${changeId} --red --trust --test "<verified-test-command>"`;
  }
  const escaped = redRawCmd.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `specrule verify ${changeId} --red --trust --test "${escaped}"`;
}

export type RedUntrustedReason =
  | 'config_untrusted'
  | 'external_node_modules_symlink'
  | 'cli_override_untrusted';

export function diagnoseRedUntrustedReason(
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

export function printVerifyHeaderAndGates(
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
  } else if (!result.validation.valid && result.commands.length === 0) {
    console.log(
      ansi.yellow(
        '  ⊘ Gate B — Skipped because Gate A (Spec Validation) failed. Fix spec validation error(s) first.'
      )
    );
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
