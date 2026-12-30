import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ValidationResult } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import { computeArtifactsFingerprint, computeTasksSnapshot, computeWorkspaceFingerprint } from './fingerprint.js';
import { computeBlockCodeLineMask } from './markdown-fence.js';
import { CHANGE_META_FILE, getChangeDir } from './paths.js';
import { isProcessTreeCpuActive, terminateProcessTree } from './process-monitor.js';
import { computeCommandsDigest } from './trust.js';
import { readChangeMetadata, validateChange } from './validator.js';

export type CommandHangReason = 'idle_timeout' | 'max_timeout' | null;

export interface CommandVerificationEntry {
  label: string;
  command: string;
  exitCode: number;
  passed: boolean;
  timedOut: boolean;
  hangReason: CommandHangReason;
  cpuExtensions?: number;
  durationMs: number;
  outputTail: string;
  diagnosticHint?: string;
}

export interface VerifyChangeOptions {
  strict?: boolean;
  testCommand?: string;
  lintCommand?: string;
  buildCommand?: string;
  /** Idle silence hang-detection threshold in ms (default 300000 = 5m; 0 disables). */
  idleTimeoutMs?: number;
  /** Optional hard total wall-clock timeout ceiling in ms (default 0 = unlimited). */
  maxTimeoutMs?: number;
  /** @deprecated Legacy alias for maxTimeoutMs. */
  timeoutMs?: number;
  /** Max consecutive CPU-active silence extensions before flagging silent spin loop (default 3). */
  maxIdleExtensions?: number;
  /** CPU probe sample window in ms (default 400). */
  cpuProbeWindowMs?: number;
  /** Optional heartbeat callback emitted when a silent process is still actively burning CPU. */
  onHeartbeat?: (message: string) => void;
  writeEvidence?: boolean;
  /** When false, skip writing verifiedFingerprint/verifiedAt into `.specrule.yaml` (used by `--refresh-review` to ensure zero-side-effect denial). */
  writeMeta?: boolean;
  /**
   * When true (used by `specrule finish` when no CLI command overrides are passed), safely reuse
   * an immediately preceding passing `verify` run ONLY when workspace fingerprint, change artifacts
   * fingerprint, verification commands + `package.json#scripts` digest, live Gate A validation, and
   * the latest `evidence.md` Verification Run entry all match verbatim.
   */
  reuseFreshVerification?: boolean;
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
  reusedFreshVerification?: boolean;
}

const DEFAULT_IDLE_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_IDLE_EXTENSIONS = 3;
const MAX_RETAINED_BUFFER_CHARS = 128 * 1024;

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
  // Only bypass shell when executable resolves to a concrete regular file (never directories or Win .cmd/.bat)
  if (path.isAbsolute(exe) && !(process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(exe))) {
    try {
      if (fs.statSync(exe).isFile()) {
        return [exe, tokens.slice(1)];
      }
    } catch {
      // Missing or inaccessible -> fall back to shell
    }
  }
  return null;
}

interface RunCommandWatchdogOptions {
  idleTimeoutMs: number;
  maxTimeoutMs: number;
  maxIdleExtensions: number;
  cpuProbeWindowMs: number;
  onHeartbeat?: (message: string) => void;
}

async function runVerificationCommand(
  label: string,
  command: string,
  cwd: string,
  opts: RunCommandWatchdogOptions
): Promise<CommandVerificationEntry> {
  const started = Date.now();
  const direct = tryParseDirectCommand(command);
  const spawnOptions = {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true
  };

  let child: ReturnType<typeof spawn>;
  try {
    child = direct
      ? spawn(direct[0], direct[1], { ...spawnOptions, shell: false })
      : spawn(command, { ...spawnOptions, shell: true });
  } catch (err) {
    return {
      label,
      command,
      exitCode: 1,
      passed: false,
      timedOut: false,
      hangReason: null,
      durationMs: Date.now() - started,
      outputTail: err instanceof Error ? err.message : String(err)
    };
  }

  return new Promise<CommandVerificationEntry>((resolve) => {
    let buffer = '';
    let settled = false;
    let exited = false;
    let terminating = false;
    let probing = false;
    let hangReason: CommandHangReason = null;
    let diagnosticHint: string | undefined;
    let spawnError: Error | null = null;
    let consecutiveIdleExtensions = 0;
    let totalCpuExtensions = 0;
    let idleTimer: NodeJS.Timeout | null = null;
    let maxTimer: NodeJS.Timeout | null = null;
    let closeFailsafeTimer: NodeJS.Timeout | null = null;

    const clearAllTimers = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (maxTimer) {
        clearTimeout(maxTimer);
        maxTimer = null;
      }
      if (closeFailsafeTimer) {
        clearTimeout(closeFailsafeTimer);
        closeFailsafeTimer = null;
      }
    };

    const appendOutput = (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (!text) return;
      buffer += text;
      if (buffer.length > MAX_RETAINED_BUFFER_CHARS) {
        buffer = buffer.slice(buffer.length - MAX_RETAINED_BUFFER_CHARS);
      }
      if (!terminating && !exited) {
        consecutiveIdleExtensions = 0;
        scheduleIdleCheck();
      }
    };

    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      exited = true;
      clearAllTimers();

      const durationMs = Date.now() - started;
      const timedOut = hangReason !== null;
      const exitCode =
        hangReason === 'idle_timeout'
          ? 124
          : hangReason === 'max_timeout'
            ? 125
            : (code ?? (spawnError ? 1 : 0));

      const parts = [buffer.trim()].filter(Boolean);
      if (hangReason === 'idle_timeout') {
        parts.push(
          `[SpecRule] HUNG (IDLE_TIMEOUT): "${label}" produced no output for ${opts.idleTimeoutMs}ms.`
        );
      } else if (hangReason === 'max_timeout') {
        parts.push(
          `[SpecRule] MAX_TIMEOUT: "${label}" exceeded hard wall-clock ceiling of ${opts.maxTimeoutMs}ms.`
        );
      } else if (spawnError) {
        parts.push(spawnError.message);
      }

      const combined = parts.join('\n').trim();
      let tailLines = '(no output)';
      if (combined) {
        const allLines = combined.split(/\r?\n/);
        const keepCount = exitCode === 0 ? 15 : 40;
        const tailSlice = allLines.slice(-keepCount);
        if (exitCode !== 0 && allLines.length > keepCount) {
          const headEnd = allLines.length - keepCount;
          const failIdx = allLines
            .slice(0, headEnd)
            .findIndex((l) => /^\s*(?:not ok\b|FAIL\b|FAILED\b|✖)|(?:AssertionError|Error:|error:\s*')/.test(l));
          if (failIdx !== -1) {
            const excerpt = allLines.slice(failIdx, Math.min(headEnd, failIdx + 10));
            tailLines = [...excerpt, '...', ...tailSlice].join('\n');
          } else {
            tailLines = tailSlice.join('\n');
          }
        } else {
          tailLines = tailSlice.join('\n');
        }
      }

      resolve({
        label,
        command,
        exitCode,
        passed: !timedOut && !spawnError && exitCode === 0,
        timedOut,
        hangReason,
        ...(totalCpuExtensions > 0 ? { cpuExtensions: totalCpuExtensions } : {}),
        durationMs,
        outputTail: tailLines,
        ...(diagnosticHint ? { diagnosticHint } : {})
      });
    };

    const triggerTermination = async (reason: 'idle_timeout' | 'max_timeout', hint: string) => {
      if (terminating || exited || settled) return;
      terminating = true;
      hangReason = reason;
      diagnosticHint = hint;
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (maxTimer) {
        clearTimeout(maxTimer);
        maxTimer = null;
      }

      await terminateProcessTree(child.pid, 2000);

      // Failsafe if a detached grandchild keeps pipe handles open after tree kill
      if (!settled) {
        closeFailsafeTimer = setTimeout(() => {
          finish(reason === 'idle_timeout' ? 124 : 125);
        }, 1500);
        closeFailsafeTimer.unref?.();
      }
    };

    const scheduleIdleCheck = () => {
      if (opts.idleTimeoutMs <= 0 || terminating || exited || settled) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(async () => {
        if (probing || terminating || exited || settled) return;
        probing = true;
        try {
          const cpuActive = await isProcessTreeCpuActive(child.pid, opts.cpuProbeWindowMs);
          if (terminating || exited || settled) return;

          if (cpuActive === true && consecutiveIdleExtensions < opts.maxIdleExtensions) {
            consecutiveIdleExtensions++;
            totalCpuExtensions++;
            const silentSec = Math.round((opts.idleTimeoutMs * consecutiveIdleExtensions) / 1000);
            opts.onHeartbeat?.(
              `[SpecRule] "${label}" silent for ~${silentSec}s, but process tree is actively using CPU — extending wait (${consecutiveIdleExtensions}/${opts.maxIdleExtensions}).`
            );
            scheduleIdleCheck();
            return;
          }

          const hint =
            cpuActive === true
              ? `Process tree stayed CPU-active for ${consecutiveIdleExtensions + 1} silent windows with zero output (possible silent infinite spin loop or silent compiler). Switch to specrule-debug or pass --idle-timeout 0 if genuinely long & silent.`
              : `No stdout/stderr output for ${opts.idleTimeoutMs}ms and CPU activity is idle — likely blocked on stdin prompt, open server/DB handle, unresolved promise, or deadlock. Inspect last output above and diagnose via specrule-debug.`;

          await triggerTermination('idle_timeout', hint);
        } finally {
          probing = false;
        }
      }, opts.idleTimeoutMs);
      idleTimer.unref?.();
    };

    // Always drain stdout/stderr continuously to prevent pipe backpressure deadlocks
    child.stdout?.on('data', appendOutput);
    child.stderr?.on('data', appendOutput);

    child.on('error', (err) => {
      spawnError = err;
      finish(1);
    });

    child.on('close', (code) => {
      finish(code);
    });

    // Arm watchdogs
    scheduleIdleCheck();
    if (opts.maxTimeoutMs > 0) {
      maxTimer = setTimeout(() => {
        void triggerTermination(
          'max_timeout',
          `Command exceeded hard maxTimeoutMs ceiling (${opts.maxTimeoutMs}ms). Raise verification.maxTimeoutMs (or set 0 for unlimited) in specrule/config.yaml if this suite legitimately runs longer.`
        );
      }, opts.maxTimeoutMs);
      maxTimer.unref?.();
    }
  });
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
    const timeoutDetail =
      cmd.hangReason === 'idle_timeout'
        ? ', HUNG: IDLE_TIMEOUT'
        : cmd.hangReason === 'max_timeout'
          ? ', TIMEOUT: MAX_TIMEOUT'
          : '';
    lines.push(
      `- **${cmd.label}** (\`${cmd.command}\`): **${cmd.passed ? 'PASS' : 'FAIL'}** (exit ${cmd.exitCode}${timeoutDetail}, ${cmd.durationMs}ms)`
    );
    if (cmd.diagnosticHint) {
      lines.push(`  - Diagnostic: ${cmd.diagnosticHint}`);
    }
    const backtickRuns = cmd.outputTail.match(/`{3,}/g);
    const maxTicks = backtickRuns ? Math.max(...backtickRuns.map((s) => s.length)) : 2;
    const fence = '`'.repeat(Math.max(3, maxTicks + 1));
    lines.push(`${fence}text`);
    lines.push(cmd.outputTail);
    lines.push(fence);
  }

  return `${lines.join('\n')}\n`;
}

function hasMatchingPassingEvidenceRun(
  changeDir: string,
  fingerprint: string,
  plannedCommands: Array<{ label: string; command: string }>
): boolean {
  const evidencePath = path.join(changeDir, 'evidence.md');
  try {
    const lst = fs.lstatSync(evidencePath);
    if (lst.isSymbolicLink() || !lst.isFile()) return false;
  } catch {
    return false;
  }
  let raw: string;
  try {
    raw = fs.readFileSync(evidencePath, 'utf8');
  } catch {
    return false;
  }
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const codeMask = computeBlockCodeLineMask(lines);
  let lastRunStart = -1;
  const nonCodeLines: Array<{ idx: number; line: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (codeMask[i]) continue;
    const line = lines[i]!;
    nonCodeLines.push({ idx: i, line });
    if (/^###\s+Verification Run\s+[—-]\s+/.test(line)) {
      lastRunStart = i;
    }
  }
  if (lastRunStart === -1) return false;
  const runLines: string[] = [];
  for (const e of nonCodeLines) {
    if (e.idx < lastRunStart) continue;
    if (e.idx > lastRunStart && /^###\s+/.test(e.line)) break;
    runLines.push(e.line);
  }
  if (!runLines.some((l) => /^- Spec Validation: PASS\b/.test(l))) return false;
  if (!runLines.includes(`- Workspace Fingerprint: \`${fingerprint}\``)) return false;
  if (runLines.some((l) => /^- \*\*.+\*\*: \*\*FAIL\*\*/.test(l))) return false;
  for (const planned of plannedCommands) {
    const expectedPrefix = `- **${planned.label}** (\`${planned.command}\`): **PASS** (exit 0, `;
    if (
      !runLines.some(
        (l) => l.startsWith(expectedPrefix) && /^\d+ms\)$/.test(l.slice(expectedPrefix.length))
      )
    ) {
      return false;
    }
  }
  return true;
}

export async function verifyChange(
  projectRoot: string,
  changeId: string,
  options: VerifyChangeOptions = {}
): Promise<VerifyChangeResult> {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);

  // Resolve watchdogs:
  // - Legacy `timeoutMs` preserves its total-wall-clock semantics -> maps to `maxTimeoutMs`
  // - `idleTimeoutMs` defaults to 300_000ms (5 min), 0 disables
  const resolvedMaxTimeoutMs =
    options.maxTimeoutMs !== undefined
      ? Math.max(0, options.maxTimeoutMs)
      : options.timeoutMs !== undefined
        ? Math.max(0, options.timeoutMs)
        : config.verification.maxTimeoutMs !== undefined
          ? Math.max(0, config.verification.maxTimeoutMs)
          : config.verification.timeoutMs && config.verification.timeoutMs > 0
            ? config.verification.timeoutMs
            : 0;

  const resolvedIdleTimeoutMs =
    options.idleTimeoutMs !== undefined
      ? Math.max(0, options.idleTimeoutMs)
      : config.verification.idleTimeoutMs !== undefined
        ? Math.max(0, config.verification.idleTimeoutMs)
        : DEFAULT_IDLE_TIMEOUT_MS;

  const resolvedMaxIdleExtensions =
    options.maxIdleExtensions !== undefined
      ? Math.max(0, options.maxIdleExtensions)
      : DEFAULT_MAX_IDLE_EXTENSIONS;

  const resolvedCpuProbeWindowMs =
    options.cpuProbeWindowMs !== undefined
      ? Math.max(100, options.cpuProbeWindowMs)
      : 400;

  const validation = validateChange(projectRoot, changeId, {
    strict: Boolean(options.strict),
    ignoreEvidenceState: true
  });

  const plannedCommands: Array<{ label: string; command: string }> = [];
  const testCmd = options.testCommand?.trim() || config.verification.testCommand?.trim() || '';
  const lintCmd = options.lintCommand?.trim() || config.verification.lintCommand?.trim() || '';
  const buildCmd = options.buildCommand?.trim() || config.verification.buildCommand?.trim() || '';

  if (testCmd) plannedCommands.push({ label: 'Test', command: testCmd });
  if (lintCmd) plannedCommands.push({ label: 'Lint', command: lintCmd });
  if (buildCmd) plannedCommands.push({ label: 'Build', command: buildCmd });

  const noCommandsConfigured = plannedCommands.length === 0;
  const commandsDigest =
    plannedCommands.length > 0
      ? computeCommandsDigest(
          plannedCommands.map((p) => p.command),
          projectRoot
        )
      : '';
  const artifactsFingerprint = computeArtifactsFingerprint(projectRoot, changeId);

  // Safe fresh-verification reuse (opt-in only, e.g. `specrule finish` right after `verify` + `probe`):
  // Requires 100% match across workspace code/test/config fingerprint, change artifacts fingerprint,
  // command + package.json#scripts digest, live Gate A PASS, and authoritative `evidence.md` record.
  if (
    options.reuseFreshVerification &&
    !noCommandsConfigured &&
    validation.valid &&
    !options.testCommand &&
    !options.lintCommand &&
    !options.buildCommand
  ) {
    const existingMeta = readChangeMetadata(changeDir, changeId);
    if (
      existingMeta.verifiedFingerprint &&
      existingMeta.verifiedArtifactsFingerprint === artifactsFingerprint &&
      existingMeta.verifiedCommandsDigest === commandsDigest
    ) {
      const currentCodeFp = computeWorkspaceFingerprint(projectRoot, {
        extraInputs: config.verification.inputs
      });
      if (
        existingMeta.verifiedFingerprint === currentCodeFp &&
        hasMatchingPassingEvidenceRun(changeDir, currentCodeFp, plannedCommands)
      ) {
        const tasksPath = path.join(changeDir, 'tasks.md');
        const tasksSnapshot = fs.existsSync(tasksPath)
          ? computeTasksSnapshot(fs.readFileSync(tasksPath, 'utf8'))
          : null;
        if (options.writeMeta !== false && tasksSnapshot && existingMeta.verifiedTasksSnapshot !== tasksSnapshot) {
          existingMeta.verifiedTasksSnapshot = tasksSnapshot;
          writeFileAtomically(
            path.join(changeDir, CHANGE_META_FILE),
            YAML.stringify(existingMeta, { indent: 2 })
          );
        }
        return {
          changeId,
          timestamp: existingMeta.verifiedAt ?? new Date().toISOString(),
          fingerprint: currentCodeFp,
          tasksSnapshot,
          noCommandsConfigured: false,
          validation,
          commands: plannedCommands.map((planned) => ({
            label: planned.label,
            command: planned.command,
            exitCode: 0,
            passed: true,
            timedOut: false,
            hangReason: null,
            durationMs: 0,
            outputTail: 'Reused fresh verified run (workspace, artifacts, and commands unchanged).'
          })),
          allPassed: true,
          evidencePath: path.join(changeDir, 'evidence.md'),
          reusedFreshVerification: true
        };
      }
    }
  }

  const commands: CommandVerificationEntry[] = [];
  for (const planned of plannedCommands) {
    commands.push(
      await runVerificationCommand(planned.label, planned.command, projectRoot, {
        idleTimeoutMs: resolvedIdleTimeoutMs,
        maxTimeoutMs: resolvedMaxTimeoutMs,
        maxIdleExtensions: resolvedMaxIdleExtensions,
        cpuProbeWindowMs: resolvedCpuProbeWindowMs,
        onHeartbeat: options.onHeartbeat
      })
    );
  }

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
    const existingLines = existingEvidence.replace(/\r\n/g, '\n').split('\n');
    const existingCodeMask = computeBlockCodeLineMask(existingLines);
    const hasPriorRun = existingLines.some(
      (line, idx) => !existingCodeMask[idx] && /^###\s+Verification Run\b/.test(line)
    );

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
    if (options.writeMeta !== false) {
      const meta = readChangeMetadata(changeDir, changeId);
      const shouldUpdateMeta =
        commands.length > 0 || Boolean(meta.verifiedFingerprint) || Boolean(meta.verifiedAt);
      if (shouldUpdateMeta) {
        meta.updatedAt = timestamp;
        if (allPassed) {
          meta.verifiedAt = timestamp;
          meta.verifiedFingerprint = fingerprint;
          meta.verifiedArtifactsFingerprint = artifactsFingerprint;
          meta.verifiedCommandsDigest = commandsDigest;
          if (tasksSnapshot) meta.verifiedTasksSnapshot = tasksSnapshot;
        } else {
          delete meta.verifiedFingerprint;
          delete meta.verifiedAt;
          delete meta.verifiedArtifactsFingerprint;
          delete meta.verifiedCommandsDigest;
        }
        writeFileAtomically(
          path.join(changeDir, CHANGE_META_FILE),
          YAML.stringify(meta, { indent: 2 })
        );
      }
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
