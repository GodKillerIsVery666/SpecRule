import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ValidationResult } from '../types.js';
import { loadConfig } from './config.js';
import { getChangeDir } from './paths.js';
import { validateChange } from './validator.js';

export interface CommandVerificationEntry {
  label: string;
  command: string;
  exitCode: number;
  passed: boolean;
  durationMs: number;
  outputTail: string;
}

export interface VerifyChangeOptions {
  strict?: boolean;
  testCommand?: string;
  lintCommand?: string;
  buildCommand?: string;
  writeEvidence?: boolean;
}

export interface VerifyChangeResult {
  changeId: string;
  timestamp: string;
  validation: ValidationResult;
  commands: CommandVerificationEntry[];
  allPassed: boolean;
  evidencePath: string | null;
}

function runShellCommand(
  label: string,
  command: string,
  cwd: string
): CommandVerificationEntry {
  const started = Date.now();
  const proc = spawnSync(command, {
    cwd,
    shell: true,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024
  });
  const durationMs = Date.now() - started;
  const exitCode = proc.status ?? (proc.error ? 1 : 0);

  const combined = [proc.stdout ?? '', proc.stderr ?? '']
    .join('\n')
    .trim();
  const tailLines = combined
    ? combined.split(/\r?\n/).slice(-15).join('\n')
    : '(no output)';

  return {
    label,
    command,
    exitCode,
    passed: exitCode === 0,
    durationMs,
    outputTail: tailLines
  };
}

export function formatEvidenceEntry(
  timestamp: string,
  validation: ValidationResult,
  commands: CommandVerificationEntry[]
): string {
  const lines: string[] = [
    '',
    `### Verification Run — ${timestamp}`,
    `- Spec Validation: ${validation.valid ? 'PASS' : 'FAIL'} (${validation.issues.length} issue(s))`
  ];

  for (const cmd of commands) {
    lines.push(
      `- **${cmd.label}** (\`${cmd.command}\`): **${cmd.passed ? 'PASS' : 'FAIL'}** (exit ${cmd.exitCode}, ${cmd.durationMs}ms)`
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
    throw new Error(`Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const validation = validateChange(projectRoot, changeId, {
    strict: Boolean(options.strict)
  });

  const plannedCommands: Array<{ label: string; command: string }> = [];
  const testCmd = options.testCommand ?? config.verification.testCommand;
  const lintCmd = options.lintCommand ?? config.verification.lintCommand;
  const buildCmd = options.buildCommand ?? config.verification.buildCommand;

  if (testCmd?.trim()) plannedCommands.push({ label: 'Test', command: testCmd.trim() });
  if (lintCmd?.trim()) plannedCommands.push({ label: 'Lint', command: lintCmd.trim() });
  if (buildCmd?.trim()) plannedCommands.push({ label: 'Build', command: buildCmd.trim() });

  const commands = plannedCommands.map((c) =>
    runShellCommand(c.label, c.command, projectRoot)
  );

  const timestamp = new Date().toISOString();
  const allPassed =
    validation.valid && commands.every((c) => c.passed);

  let evidencePath: string | null = null;
  if (options.writeEvidence !== false && commands.length > 0) {
    evidencePath = path.join(changeDir, 'evidence.md');
    const entry = formatEvidenceEntry(timestamp, validation, commands);
    if (fs.existsSync(evidencePath)) {
      const existing = fs.readFileSync(evidencePath, 'utf8');
      fs.writeFileSync(evidencePath, `${existing.trimEnd()}\n${entry}`, 'utf8');
    } else {
      fs.writeFileSync(
        evidencePath,
        `# Verification Evidence: ${changeId}\n${entry}`,
        'utf8'
      );
    }
  }

  return {
    changeId,
    timestamp,
    validation,
    commands,
    allPassed,
    evidencePath
  };
}
