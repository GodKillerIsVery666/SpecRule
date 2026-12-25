import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDoctorChecks } from '../../commands/doctor.js';
import { getChangeSummary, listActiveChangeIds } from '../change-manager.js';
import { configExists, loadConfig } from '../config.js';
import { isSpecRuleError } from '../errors.js';
import { buildHandoffSummary } from '../handoff.js';
import { resolveNearestSpecRuleRoot } from '../paths.js';
import { querySpecContext } from '../spec-index.js';
import { validateAll, validateChange } from '../validator.js';
import { resolveLanguage } from '../../i18n/index.js';
import {
  buildSanitizedChildEnv,
  isPathInsideOrEqual,
  isSamePathOs,
  sanitizeErrorText,
  sanitizeStructuredValue,
  type AuthorizedCwdResolution
} from './security.js';

const DEFAULT_CHILD_TIMEOUT_MS = 180_000;
const MAX_CHILD_BUFFER_BYTES = 8 * 1024 * 1024;
const MAX_WRITE_QUEUE_WAIT_MS = 185_000;
const MAX_PENDING_WRITES = 32;

export interface McpToolExecutionResult {
  isError: boolean;
  structuredContent: Record<string, unknown>;
  text: string;
}

interface PendingWriteJob {
  reqKey: string | null;
  run: () => Promise<McpToolExecutionResult>;
  resolve: (res: McpToolExecutionResult) => void;
  timer: ReturnType<typeof setTimeout>;
  settled: boolean;
}

function resolveCliBinPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', '..', 'bin', 'specrule.js');
}

function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      });
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        process.kill(pid, 'SIGTERM');
      }
    }
  } catch {
    // Already exited
  }
}

export function makeTypedRequestKey(id: unknown): string | null {
  if (typeof id === 'string') return `s:${id}`;
  if (typeof id === 'number') return `n:${id}`;
  return null;
}

function makeToolError(
  code: string,
  message: string,
  extra: Record<string, unknown> = {}
): McpToolExecutionResult {
  const cleanMsg = sanitizeErrorText(message);
  const cleanExtra = sanitizeStructuredValue(extra) as Record<string, unknown>;
  const structuredContent: Record<string, unknown> = {
    ok: false,
    code,
    message: cleanMsg,
    ...cleanExtra
  };
  return {
    isError: true,
    structuredContent,
    text: JSON.stringify(structuredContent, null, 2)
  };
}

function makeToolOk(payload: Record<string, unknown>): McpToolExecutionResult {
  return {
    isError: false,
    structuredContent: payload,
    text: JSON.stringify(payload, null, 2)
  };
}

function parseTrailingJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Scan candidate line-start `{` positions from the end if leading warning lines leaked to stdout
    let searchFrom = trimmed.length;
    while (searchFrom > 0) {
      const idx = trimmed.lastIndexOf('{', searchFrom - 1);
      if (idx === -1) break;
      if (idx === 0 || trimmed[idx - 1] === '\n' || trimmed[idx - 1] === '\r') {
        try {
          const sliced = JSON.parse(trimmed.slice(idx));
          if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
            return sliced as Record<string, unknown>;
          }
        } catch {}
      }
      searchFrom = idx;
    }
  }
  return null;
}

const SAFE_ERR_CODE_RE = /^[A-Z][A-Z0-9_]{1,64}$/;

function extractCliErrorCode(parsed: Record<string, unknown> | null, rawText: string): string {
  const errObj = parsed?.error;
  if (
    errObj &&
    typeof errObj === 'object' &&
    typeof (errObj as Record<string, unknown>).code === 'string' &&
    SAFE_ERR_CODE_RE.test(((errObj as Record<string, unknown>).code as string).trim())
  ) {
    return ((errObj as Record<string, unknown>).code as string).trim();
  }
  if (typeof parsed?.code === 'string' && SAFE_ERR_CODE_RE.test(parsed.code.trim())) {
    return parsed.code.trim();
  }
  if (parsed?.strictProbeRequired === true) return 'PROBE_EVIDENCE_REQUIRED';
  if (parsed?.escalated === true) return 'QUICK_ESCALATION_REQUIRED';
  if (parsed?.boundaryCheckRequired === true) return 'QUICK_BOUNDARY_CHECK_REQUIRED';

  for (const m of rawText.matchAll(/\b([A-Z][A-Z0-9_]{3,40})\b/g)) {
    const tok = m[1]!;
    if (
      tok.includes('_') &&
      /(?:REQUIRED|INVALID|DENIED|TAMPER|CONFLICT|VIOLATION|UNTRUSTED|TIMEOUT|NOT_FOUND|BLOCKED|ESCALAT|SHRINK|BLOAT)/.test(
        tok
      )
    ) {
      return tok;
    }
  }
  return 'E_CHILD_FAILED';
}

function extractCliErrorMessage(
  parsed: Record<string, unknown> | null,
  errCode: string,
  rawOut: string,
  rawErr: string,
  exitCode: number | null
): string {
  const errObj = parsed?.error;
  if (
    errObj &&
    typeof errObj === 'object' &&
    typeof (errObj as Record<string, unknown>).message === 'string' &&
    ((errObj as Record<string, unknown>).message as string).trim()
  ) {
    return ((errObj as Record<string, unknown>).message as string).trim();
  }
  if (Array.isArray(parsed?.reasons)) {
    const joined = parsed.reasons
      .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
      .join('; ');
    if (joined) return joined;
  }
  if (typeof parsed?.message === 'string' && parsed.message.trim()) {
    return parsed.message.trim();
  }
  if (typeof parsed?.next === 'string' && parsed.next.trim()) {
    return `${errCode}: ${parsed.next.trim()}`;
  }
  if (parsed) {
    return `${errCode}: SpecRule CLI gate stopped with exit code ${String(exitCode ?? 1)}.`;
  }
  return rawErr.trim() || rawOut.trim() || `SpecRule CLI exited with code ${String(exitCode)}`;
}

export class McpToolExecutor {
  private readonly cliBin: string;
  private readonly writeQueue: PendingWriteJob[] = [];
  private writeActive = false;
  private disposed = false;
  private readonly activeChildren = new Map<string, ChildProcess>();
  private readonly cancelledKeys = new Set<string>();

  constructor(_rootReal: string, cliBin = resolveCliBinPath()) {
    this.cliBin = cliBin;
  }

  cancelRequest(requestId: unknown): void {
    const key = makeTypedRequestKey(requestId);
    if (!key) return;

    // 1. Abort active spawned child immediately if running
    const child = this.activeChildren.get(key);
    if (child) {
      this.cancelledKeys.add(key);
      killProcessTree(child.pid);
      this.activeChildren.delete(key);
    }

    // 2. Evict queued-but-not-yet-spawned write job so it NEVER executes later
    for (let i = this.writeQueue.length - 1; i >= 0; i--) {
      const job = this.writeQueue[i]!;
      if (job.reqKey === key) {
        this.writeQueue.splice(i, 1);
        if (!job.settled) {
          job.settled = true;
          clearTimeout(job.timer);
          job.resolve(makeToolError('E_CANCELLED', 'SpecRule write request was cancelled before execution.'));
        }
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const [key, child] of this.activeChildren.entries()) {
      killProcessTree(child.pid);
      this.activeChildren.delete(key);
    }
    while (this.writeQueue.length > 0) {
      const job = this.writeQueue.shift()!;
      if (!job.settled) {
        job.settled = true;
        clearTimeout(job.timer);
        job.resolve(makeToolError('E_CANCELLED', 'MCP server shutting down.'));
      }
    }
  }

  /**
   * Verifies `candidateRoot` contains a real (non-symlink) `specrule/` dir and `specrule/config.yaml`
   * resolving strictly inside both `candidateRoot` and `anchorBaseReal` (fail-closed on symlinks/errors).
   */
  private inspectSpecRuleRootInsideAnchor(
    candidateRoot: string,
    anchorBaseReal: string
  ): { status: 'ok'; rootReal: string } | { status: 'missing' } | { status: 'unsafe' } {
    const srDir = path.join(candidateRoot, 'specrule');
    let srLst: fs.Stats;
    try {
      srLst = fs.lstatSync(srDir);
    } catch (err) {
      return (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? { status: 'missing' } : { status: 'unsafe' };
    }
    if (srLst.isSymbolicLink() || !srLst.isDirectory()) return { status: 'unsafe' };

    const cfgFile = path.join(srDir, 'config.yaml');
    let cfgLst: fs.Stats;
    try {
      cfgLst = fs.lstatSync(cfgFile);
    } catch (err) {
      return (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? { status: 'missing' } : { status: 'unsafe' };
    }
    if (cfgLst.isSymbolicLink() || !cfgLst.isFile()) return { status: 'unsafe' };

    try {
      const rootReal = fs.realpathSync.native(candidateRoot);
      const srReal = fs.realpathSync.native(srDir);
      const cfgReal = fs.realpathSync.native(cfgFile);
      if (
        !isPathInsideOrEqual(rootReal, anchorBaseReal) ||
        !isPathInsideOrEqual(srReal, rootReal) ||
        !isPathInsideOrEqual(cfgReal, srReal) ||
        !isPathInsideOrEqual(srReal, anchorBaseReal) ||
        !isPathInsideOrEqual(cfgReal, anchorBaseReal)
      ) {
        return { status: 'unsafe' };
      }
      return { status: 'ok', rootReal };
    } catch {
      return { status: 'unsafe' };
    }
  }

  /**
   * Discovers the nearest initialized SpecRule workspace strictly within `anchorBaseReal`
   * (supports both Git repositories/worktrees and non-Git workspaces initialized via `specrule init`,
   * while strictly preventing upward climbing above `--root` or following symlinked `specrule`/`config.yaml`).
   */
  private resolveInitializedProjectRoot(cwdRes: AuthorizedCwdResolution): string | null {
    const { root } = resolveNearestSpecRuleRoot(cwdRes.effectiveCwd);
    if (configExists(root)) {
      const primary = this.inspectSpecRuleRootInsideAnchor(root, cwdRes.anchorBaseReal);
      if (primary.status === 'ok') return primary.rootReal;
      if (primary.status === 'unsafe') return null;
    }

    // Non-Git workspace fallback: walk upward strictly up to `anchorBaseReal` (fail-closed on symlinks/non-ENOENT)
    let cur = cwdRes.effectiveCwd;
    for (let depth = 0; depth < 32; depth++) {
      if (!isPathInsideOrEqual(cur, cwdRes.anchorBaseReal)) break;
      const check = this.inspectSpecRuleRootInsideAnchor(cur, cwdRes.anchorBaseReal);
      if (check.status === 'ok') return check.rootReal;
      if (check.status === 'unsafe') return null;
      if (isSamePathOs(cur, cwdRes.anchorBaseReal)) break;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    return null;
  }

  executeReadOnly(
    toolName: string,
    args: Record<string, unknown>,
    cwdRes: AuthorizedCwdResolution
  ): McpToolExecutionResult {
    const projectRoot = this.resolveInitializedProjectRoot(cwdRes);
    if (!projectRoot) {
      return makeToolError(
        'E_NOT_INITIALIZED',
        'SpecRule is not initialized inside the anchored root. Run `specrule init` first.'
      );
    }

    try {
      const config = loadConfig(projectRoot);
      const lang = resolveLanguage(config.language);

      if (toolName === 'specrule_context') {
        const files = Array.isArray(args.files) ? (args.files as string[]) : [];
        const query = typeof args.query === 'string' && args.query.trim() ? [args.query.trim()] : [];
        const maxLines =
          typeof args.maxLines === 'number' && Number.isSafeInteger(args.maxLines)
            ? Math.max(20, Math.min(200, args.maxLines))
            : 80;
        const res = querySpecContext(projectRoot, [...files, ...query], { lang, maxLines });
        return makeToolOk({ ok: true, ...res });
      }

      if (toolName === 'specrule_status') {
        const changeId = typeof args.changeId === 'string' ? args.changeId.trim() : '';
        const targetIds = changeId ? [changeId] : listActiveChangeIds(projectRoot);
        const changes = targetIds.map((id) => ({
          summary: getChangeSummary(projectRoot, id),
          validation: validateChange(projectRoot, id)
        }));
        return makeToolOk({ ok: true, changes });
      }

      if (toolName === 'specrule_handoff') {
        const changeId =
          typeof args.changeId === 'string' ? args.changeId.trim() || undefined : undefined;
        const summary = buildHandoffSummary(projectRoot, changeId, lang);
        return makeToolOk({ ok: true, ...summary });
      }

      if (toolName === 'specrule_doctor') {
        const checks = runDoctorChecks(projectRoot);
        const healthy = !checks.some((c) => c.status === 'fail');
        return makeToolOk({ ok: true, healthy, checks });
      }

      if (toolName === 'specrule_validate') {
        const target = typeof args.target === 'string' ? args.target.trim() : '';
        const strict = Boolean(args.strict);
        const results = target
          ? [validateChange(projectRoot, target, { strict })]
          : validateAll(projectRoot, { strict });
        const valid = results.every((r) => r.valid);
        return makeToolOk({ ok: true, valid, results });
      }

      return makeToolError('E_UNKNOWN_TOOL', `Unsupported read-only tool "${toolName}".`);
    } catch (err) {
      const code = isSpecRuleError(err) ? err.code : 'E_TOOL_ERROR';
      const msg = err instanceof Error ? err.message : String(err);
      return makeToolError(code, msg);
    }
  }

  private buildCliArgsForWriteTool(
    toolName: string,
    args: Record<string, unknown>
  ): string[] | null {
    if (toolName === 'specrule_new') {
      const id = typeof args.id === 'string' ? args.id.trim() : '';
      if (!id) return null;
      const cliArgs = ['new', id, '--json'];
      if (args.mode === 'quick' || args.mode === 'full') cliArgs.push('--mode', args.mode);
      if (typeof args.capability === 'string' && args.capability.trim()) {
        cliArgs.push('--capability', args.capability.trim());
      }
      if (typeof args.title === 'string' && args.title.trim()) {
        cliArgs.push('--title', args.title.trim());
      }
      if (args.noTasks === true) cliArgs.push('--no-tasks');
      if (Array.isArray(args.touch)) {
        for (const glob of args.touch as string[]) {
          if (glob.trim()) cliArgs.push('--touch', glob.trim());
        }
      }
      return cliArgs;
    }

    if (toolName === 'specrule_verify') {
      const changeId = typeof args.changeId === 'string' ? args.changeId.trim() : '';
      if (!changeId) return null;
      const cliArgs = ['verify', changeId, '--json'];
      if (args.red === true) cliArgs.push('--red');
      if (args.close === true) cliArgs.push('--close');
      if (typeof args.notes === 'string' && args.notes.trim()) {
        cliArgs.push('--notes', args.notes.trim());
      }
      if (args.refreshReview === true) cliArgs.push('--refresh-review');
      if (args.strict === true) cliArgs.push('--strict');
      return cliArgs;
    }

    if (toolName === 'specrule_finish') {
      const changeId = typeof args.changeId === 'string' ? args.changeId.trim() : '';
      if (!changeId) return null;
      const cliArgs = ['finish', changeId, '--json'];
      if (typeof args.notes === 'string' && args.notes.trim()) {
        cliArgs.push('--notes', args.notes.trim());
      }
      if (args.strict === true) cliArgs.push('--strict');
      return cliArgs;
    }

    return null;
  }

  private pumpWriteQueue(): void {
    if (this.writeActive || this.disposed) return;
    while (this.writeQueue.length > 0) {
      const next = this.writeQueue.shift()!;
      if (next.settled) continue;
      clearTimeout(next.timer);
      if (next.reqKey && this.cancelledKeys.has(next.reqKey)) {
        this.cancelledKeys.delete(next.reqKey);
        next.settled = true;
        next.resolve(makeToolError('E_CANCELLED', 'SpecRule write request was cancelled.'));
        continue;
      }
      this.writeActive = true;
      void next
        .run()
        .then((res) => {
          if (!next.settled) {
            next.settled = true;
            next.resolve(res);
          }
        })
        .catch((err) => {
          if (!next.settled) {
            next.settled = true;
            next.resolve(makeToolError('E_CHILD_FAILED', err instanceof Error ? err.message : String(err)));
          }
        })
        .finally(() => {
          if (next.reqKey) this.cancelledKeys.delete(next.reqKey);
          this.writeActive = false;
          this.pumpWriteQueue();
        });
      return;
    }
  }

  async executeGovernedWrite(
    toolName: string,
    args: Record<string, unknown>,
    cwdRes: AuthorizedCwdResolution,
    requestId: string | number | null
  ): Promise<McpToolExecutionResult> {
    if (this.disposed) {
      return makeToolError('E_CANCELLED', 'MCP server is shutting down.');
    }
    const projectRoot = this.resolveInitializedProjectRoot(cwdRes);
    if (!projectRoot) {
      return makeToolError(
        'E_NOT_INITIALIZED',
        'SpecRule is not initialized inside the anchored root. Run `specrule init` first.'
      );
    }

    const cliArgs = this.buildCliArgsForWriteTool(toolName, args);
    if (!cliArgs) {
      return makeToolError('E_INVALID_ARGS', `Missing required parameter for "${toolName}".`);
    }

    const reqKey = makeTypedRequestKey(requestId);
    if (reqKey && this.cancelledKeys.has(reqKey)) {
      this.cancelledKeys.delete(reqKey);
      return makeToolError('E_CANCELLED', 'SpecRule write request was cancelled.');
    }
    if (this.writeQueue.length >= MAX_PENDING_WRITES) {
      return makeToolError('E_BUSY', 'Too many pending SpecRule write operations; retry shortly.');
    }

    return new Promise<McpToolExecutionResult>((resolve) => {
      const job: PendingWriteJob = {
        reqKey,
        run: () => this.runIsolatedCli(cliArgs, projectRoot, reqKey),
        resolve,
        settled: false,
        timer: setTimeout(() => {
          if (job.settled) return;
          job.settled = true;
          const idx = this.writeQueue.indexOf(job);
          if (idx !== -1) this.writeQueue.splice(idx, 1);
          resolve(
            makeToolError('E_BUSY', 'Timed out waiting for active SpecRule write operation to finish.')
          );
        }, MAX_WRITE_QUEUE_WAIT_MS)
      };
      job.timer.unref();
      this.writeQueue.push(job);
      this.pumpWriteQueue();
    });
  }

  private runIsolatedCli(
    cliArgs: string[],
    projectRoot: string,
    reqKey: string | null
  ): Promise<McpToolExecutionResult> {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [this.cliBin, ...cliArgs], {
        cwd: projectRoot,
        env: buildSanitizedChildEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true
      });
      if (reqKey) this.activeChildren.set(reqKey, child);

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child.pid);
      }, DEFAULT_CHILD_TIMEOUT_MS);
      timer.unref();

      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdoutBytes < MAX_CHILD_BUFFER_BYTES) {
          const take = chunk.subarray(0, MAX_CHILD_BUFFER_BYTES - stdoutBytes);
          stdoutChunks.push(take);
          stdoutBytes += take.length;
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrBytes < MAX_CHILD_BUFFER_BYTES) {
          const take = chunk.subarray(0, MAX_CHILD_BUFFER_BYTES - stderrBytes);
          stderrChunks.push(take);
          stderrBytes += take.length;
        }
      });

      const finalize = (code: number | null) => {
        clearTimeout(timer);
        if (reqKey) this.activeChildren.delete(reqKey);

        if (timedOut) {
          resolve(
            makeToolError('E_TIMEOUT', `SpecRule CLI timed out after ${DEFAULT_CHILD_TIMEOUT_MS}ms.`)
          );
          return;
        }
        if (reqKey && this.cancelledKeys.has(reqKey)) {
          this.cancelledKeys.delete(reqKey);
          resolve(makeToolError('E_CANCELLED', 'SpecRule CLI request was cancelled.'));
          return;
        }

        const rawOut = Buffer.concat(stdoutChunks).toString('utf8');
        const rawErr = Buffer.concat(stderrChunks).toString('utf8');
        const parsed = parseTrailingJsonObject(rawOut);

        if (code === 0) {
          if (!parsed) {
            resolve(
              makeToolError('E_CHILD_OUTPUT', 'SpecRule CLI succeeded but emitted non-JSON output.', {
                exitCode: 0
              })
            );
            return;
          }
          resolve(makeToolOk({ ok: true, ...parsed }));
          return;
        }

        const combined = `${rawOut}\n${rawErr}`.trim();
        const errCode = extractCliErrorCode(parsed, combined);
        const errMessage = extractCliErrorMessage(parsed, errCode, rawOut, rawErr, code);

        resolve(
          makeToolError(errCode, errMessage, {
            exitCode: code ?? 1,
            ...(parsed ? { details: parsed } : {})
          })
        );
      };

      child.on('error', (err) => {
        clearTimeout(timer);
        if (reqKey) this.activeChildren.delete(reqKey);
        resolve(makeToolError('E_CHILD_FAILED', err.message));
      });
      child.on('close', (code) => finalize(code));
    });
  }
}
