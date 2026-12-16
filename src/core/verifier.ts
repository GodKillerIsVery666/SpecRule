import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ValidationResult } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import { computeTasksSnapshot, computeWorkspaceFingerprint } from './fingerprint.js';
import { CHANGE_META_FILE, getChangeDir } from './paths.js';
import { readChangeMetadata, validateChange } from './validator.js';

export interface CommandVerificationEntry {
  label: string;
  command: string;
  exitCode: number;
  passed: boolean;
  timedOut: boolean;
  durationMs: number;
  outputTail: string;
}

export interface VerifyChangeOptions {
  strict?: boolean;
  testCommand?: string;
  lintCommand?: string;
  buildCommand?: string;
  timeoutMs?: number;
  writeEvidence?: boolean;
}

export interface VerifyChangeResult {
  changeId: string;
  timestamp: string;
  fingerprint: string;
  tasksSnapshot: string | null;
  noCommandsConfigured: boolean;
  validation: ValidationResult;
  commands: CommandVerificationEntry[];
  allPassed: boolean;
  evidencePath: string | null;
}

function tryParseDirectCommand(command: string): [string, string[]] | null {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/[|&;<>`$*?\r\n]/.test(ch)) {
      // Unquoted shell metacharacter requires shell execution
      return null;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (quote) return null;
  if (current) tokens.push(current);
  if (tokens.length === 0) return null;
  const exe = tokens[0]!;
  // Only bypass shell when executable resolves to a concrete file on disk
  if (path.isAbsolute(exe) && fs.existsSync(exe)) {
    return [exe, tokens.slice(1)];
  }
  return null;
}

function runVerificationCommand(
  label: string,
  command: string,
  cwd: string,
  timeoutMs: number
): CommandVerificationEntry {
  const started = Date.now();
  const direct = tryParseDirectCommand(command);
  const proc = direct
    ? spawnSync(direct[0], direct[1], {
        cwd,
        shell: false,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024
      })
    : spawnSync(command, {
        cwd,
        shell: true,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024
      });
  const durationMs = Date.now() - started;
  const timedOut =
    Boolean(proc.error && (proc.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') ||
    proc.signal === 'SIGTERM';
  const exitCode = timedOut ? 124 : (proc.status ?? (proc.error ? 1 : 0));

  const parts = [proc.stdout ?? '', proc.stderr ?? ''].filter(Boolean);
  if (timedOut) {
    parts.push(`[SpecRule] Command timed out after ${timeoutMs}ms.`);
  } else if (proc.error) {
    parts.push(proc.error.message);
  }
  const combined = parts.join('\n').trim();
  const tailLines = combined
    ? combined.split(/\r?\n/).slice(-15).join('\n')
    : '(no output)';

  return {
    label,
    command,
    exitCode,
    passed: !timedOut && exitCode === 0,
    timedOut,
    durationMs,
    outputTail: tailLines
  };
}

export function formatEvidenceEntry(
  timestamp: string,
  validation: ValidationResult,
  commands: CommandVerificationEntry[],
  fingerprint: string | null = null,
  tasksSnapshot: string | null = null
): string {
  const lines: string[] = [
    '',
    '<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->',
    `### Verification Run — ${timestamp}`,
    `- Spec Validation: ${validation.valid ? 'PASS' : 'FAIL'} (${validation.issues.length} issue(s))`
  ];
  if (fingerprint) {
    lines.push(`- Workspace Fingerprint: \`${fingerprint}\``);
  }
  if (tasksSnapshot) {
    lines.push(`- Tasks Snapshot: \`${tasksSnapshot}\``);
  }

  for (const cmd of commands) {
    lines.push(
      `- **${cmd.label}** (\`${cmd.command}\`): **${cmd.passed ? 'PASS' : 'FAIL'}** (exit ${cmd.exitCode}${cmd.timedOut ? ', TIMEOUT' : ''}, ${cmd.durationMs}ms)`
    );
    lines.push('```text');
    lines.push(cmd.outputTail);
    lines.push('```');
  }

  return `${lines.join('\n')}\n`;
}

export function verifyChange(
  projectRoot: string,
  changeId: string,
  options: VerifyChangeOptions = {}
): VerifyChangeResult {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const timeoutMs = options.timeoutMs ?? config.verification.timeoutMs ?? 120000;
  const validation = validateChange(projectRoot, changeId, {
    strict: Boolean(options.strict),
    ignoreEvidenceState: true
  });

  const plannedCommands: Array<{ label: string; command: string }> = [];
  const testCmd = options.testCommand ?? config.verification.testCommand;
  const lintCmd = options.lintCommand ?? config.verification.lintCommand;
  const buildCmd = options.buildCommand ?? config.verification.buildCommand;

  if (testCmd?.trim()) plannedCommands.push({ label: 'Test', command: testCmd.trim() });
  if (lintCmd?.trim()) plannedCommands.push({ label: 'Lint', command: lintCmd.trim() });
  if (buildCmd?.trim()) plannedCommands.push({ label: 'Build', command: buildCmd.trim() });

  const noCommandsConfigured = plannedCommands.length === 0;
  const commands = plannedCommands.map((c) =>
    runVerificationCommand(c.label, c.command, projectRoot, timeoutMs)
  );

  const timestamp = new Date().toISOString();
  const fingerprint = computeWorkspaceFingerprint(projectRoot, {
    extraInputs: config.verification.inputs
  });
  const tasksPath = path.join(changeDir, 'tasks.md');
  const tasksSnapshot = fs.existsSync(tasksPath)
    ? computeTasksSnapshot(fs.readFileSync(tasksPath, 'utf8'))
    : null;

  // Zero commands configured MUST NOT report fake-green allPassed
  const allPassed =
    !noCommandsConfigured && validation.valid && commands.every((c) => c.passed);

  let evidencePath: string | null = null;
  if (options.writeEvidence !== false) {
    const candidateEvidencePath = path.join(changeDir, 'evidence.md');
    const existingEvidence = fs.existsSync(candidateEvidencePath)
      ? fs.readFileSync(candidateEvidencePath, 'utf8')
      : '';
    const hasPriorRun = /^###\s+Verification Run\b/m.test(existingEvidence);

    if (commands.length > 0) {
      evidencePath = candidateEvidencePath;
      const entry = formatEvidenceEntry(
        timestamp,
        validation,
        commands,
        fingerprint,
        tasksSnapshot
      );
      if (existingEvidence) {
        writeFileAtomically(evidencePath, `${existingEvidence.trimEnd()}\n${entry}`);
      } else {
        writeFileAtomically(
          evidencePath,
          `# Verification Evidence: ${changeId}\n${entry}`
        );
      }
    } else if (noCommandsConfigured && hasPriorRun) {
      // Never leave a prior PASS run looking fresh when commands are removed
      evidencePath = candidateEvidencePath;
      const failEntry = [
        '',
        '<!-- Machine-parsed section: keep headings and PASS/FAIL labels in English -->',
        `### Verification Run — ${timestamp}`,
        `- Spec Validation: ${validation.valid ? 'PASS' : 'FAIL'} (${validation.issues.length} issue(s))`,
        `- Workspace Fingerprint: \`${fingerprint}\``,
        '- **Verification Config** (`NO_COMMANDS_CONFIGURED`): **FAIL** (exit 1, 0ms)',
        '```text',
        'No verification commands configured in specrule/config.yaml.',
        '```',
        ''
      ].join('\n');
      writeFileAtomically(evidencePath, `${existingEvidence.trimEnd()}\n${failEntry}`);
    }

    // Atomically persist (or unconditionally clear!) authoritative verification fingerprint in .specrule.yaml
    const meta = readChangeMetadata(changeDir, changeId);
    const shouldUpdateMeta =
      commands.length > 0 || Boolean(meta.verifiedFingerprint) || Boolean(meta.verifiedAt);
    if (shouldUpdateMeta) {
      meta.updatedAt = timestamp;
      if (allPassed) {
        meta.verifiedAt = timestamp;
        meta.verifiedFingerprint = fingerprint;
        if (tasksSnapshot) meta.verifiedTasksSnapshot = tasksSnapshot;
      } else {
        delete meta.verifiedFingerprint;
        delete meta.verifiedAt;
      }
      writeFileAtomically(
        path.join(changeDir, CHANGE_META_FILE),
        YAML.stringify(meta, { indent: 2 })
      );
    }
  }

  return {
    changeId,
    timestamp,
    fingerprint,
    tasksSnapshot,
    noCommandsConfigured,
    validation,
    commands,
    allPassed,
    evidencePath
  };
}
