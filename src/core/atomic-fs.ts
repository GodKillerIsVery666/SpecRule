import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SpecRuleError } from './errors.js';

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const SLEEP_ARR = new Int32Array(new SharedArrayBuffer(4));

/**
 * Zero-CPU synchronous sleep helper for bounded cross-process lock & Windows rename retries.
 */
export function sleepSyncMs(ms: number): void {
  if (ms <= 0) return;
  try {
    Atomics.wait(SLEEP_ARR, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback only if Atomics.wait is disallowed on current thread
    }
  }
}

function isRetryableFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException)?.code;
  return typeof code === 'string' && RETRYABLE_FS_CODES.has(code);
}

/**
 * Atomically writes UTF-8 text via sibling temp file + rename to prevent torn reads
 * or half-written state files under concurrent subagent execution.
 * Includes bounded jitter backoff on Windows transient `EPERM`/`EBUSY`/`EACCES` rename
 * contention while failing immediately on deterministic errors (`EROFS`/`ENOENT`/`EISDIR`)
 * and never deleting the target file prior to rename.
 */
export function writeFileAtomically(
  targetPath: string,
  content: string,
  options?: { fsync?: boolean }
): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.specrule-tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const retryDelays = [10, 20, 35, 50, 75, 100, 120];
  try {
    if (options?.fsync) {
      const fd = fs.openSync(tmpPath, 'w');
      try {
        fs.writeSync(fd, content, 0, 'utf8');
        try {
          fs.fsyncSync(fd);
        } catch {
          // Best-effort fsync on filesystems that do not support sync
        }
      } finally {
        fs.closeSync(fd);
      }
    } else {
      fs.writeFileSync(tmpPath, content, 'utf8');
    }
    let attempt = 0;
    while (true) {
      try {
        fs.renameSync(tmpPath, targetPath);
        return;
      } catch (err) {
        if (!isRetryableFsError(err) || attempt >= retryDelays.length) {
          throw err;
        }
        const jitter = Math.floor(Math.random() * 15);
        sleepSyncMs((retryDelays[attempt] ?? 50) + jitter);
        attempt++;
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore temp cleanup failure
    }
    throw err;
  }
}

export interface FileLockOptions {
  /** Max time to wait for cross-process lock acquisition before throwing `TRUST_LOCK_TIMEOUT` (default 5000ms). */
  timeoutMs?: number;
  /** Minimum lock age before a definitely-dead PID (`ESRCH`) lock may be reclaimed (default 5000ms). */
  stalePidMinAgeMs?: number;
  /** Minimum lock age before an empty/corrupt JSON lock may be reclaimed (default min(2000ms, stalePidMinAgeMs)). */
  staleCorruptMinAgeMs?: number;
  /** Hard lock age after which even a live-PID lock is considered abandoned (default 30000ms). */
  staleHardAgeMs?: number;
}

interface LockPayload {
  pid: number;
  createdAt: number;
  token: string;
}

function isPidDefinitelyDead(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // EPERM means process exists (owned by another user/session) -> treat as ALIVE!
    return code === 'ESRCH';
  }
}

function readLockPayloadSafe(
  lockPath: string
): { valid: boolean; empty: boolean; payload: LockPayload | null; mtimeMs: number } | null {
  let stat: fs.Stats;
  let raw: string;
  try {
    stat = fs.statSync(lockPath);
    raw = fs.readFileSync(lockPath, 'utf8').trim();
  } catch {
    return null;
  }
  if (!raw) {
    return { valid: false, empty: true, payload: null, mtimeMs: stat.mtimeMs };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<LockPayload>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.pid === 'number' &&
      typeof parsed.createdAt === 'number' &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0
    ) {
      return {
        valid: true,
        empty: false,
        payload: { pid: parsed.pid, createdAt: parsed.createdAt, token: parsed.token },
        mtimeMs: stat.mtimeMs
      };
    }
  } catch {
    // Syntactically corrupt non-empty JSON (e.g. crashed mid-write `{`) -> report invalid+non-empty so staleCorruptMinAgeMs reclaims it
  }
  return { valid: false, empty: false, payload: null, mtimeMs: stat.mtimeMs };
}

/**
 * Atomically restores an accidentally captured foreign lock ONLY if `lockPath` does not already exist:
 * prefers hardlink (`linkSync`, zero 0-byte window, preserves exact inode & mtime, fails with `EEXIST`
 * if a newer live owner already holds `lockPath`), falling back to `wx` write with cleanup-on-failure
 * only on filesystems without hardlink support, and always removes `sourcePath`.
 */
function restoreLockIfAbsent(sourcePath: string, lockPath: string): void {
  try {
    fs.linkSync(sourcePath, lockPath);
    return;
  } catch (linkErr) {
    const linkCode = (linkErr as NodeJS.ErrnoException)?.code;
    if (linkCode === 'EEXIST') {
      // A live owner already created lockPath — NEVER clobber it!
      return;
    }
    // Filesystem may disallow hardlinks -> fallback to exclusive `wx` write with zero-orphan cleanup
    let fd: number | null = null;
    let createdFallback = false;
    try {
      const raw = fs.readFileSync(sourcePath);
      fd = fs.openSync(lockPath, 'wx');
      createdFallback = true;
      fs.writeSync(fd, raw);
      try {
        fs.fsyncSync(fd);
      } catch {}
    } catch {
      if (createdFallback) {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {}
          fd = null;
        }
        try {
          fs.rmSync(lockPath, { force: true });
        } catch {}
      }
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
    }
  } finally {
    try {
      if (fs.existsSync(sourcePath)) fs.rmSync(sourcePath, { force: true });
    } catch {}
  }
}

function tryReclaimStaleLock(
  lockPath: string,
  myToken: string,
  stalePidMinAgeMs: number,
  staleCorruptMinAgeMs: number,
  staleHardAgeMs: number
): void {
  const info = readLockPayloadSafe(lockPath);
  if (!info) return;
  const now = Date.now();
  const ageMs = Math.max(0, now - info.mtimeMs);

  // Protect 0-byte open()->write() pause windows with full `stalePidMinAgeMs` (default 5s), while
  // reclaiming non-empty syntactically corrupt JSON locks after `staleCorruptMinAgeMs` (default <=2.5s, >=500ms).
  const isStale =
    info.valid && info.payload
      ? ageMs >= staleHardAgeMs || (ageMs >= stalePidMinAgeMs && isPidDefinitelyDead(info.payload.pid))
      : info.empty
        ? ageMs >= stalePidMinAgeMs
        : ageMs >= staleCorruptMinAgeMs;
  if (!isStale) return;

  const expectedOldToken = info.payload?.token ?? null;
  const stalePath = `${lockPath}.stale.${myToken}`;
  try {
    fs.renameSync(lockPath, stalePath);
  } catch {
    return;
  }
  try {
    // Re-verify reclaimed file matches expected stale state before unlinking (prevents double-reclaim race)
    const reclaimedRaw = fs.readFileSync(stalePath, 'utf8').trim();
    if (reclaimedRaw) {
      try {
        const parsed = JSON.parse(reclaimedRaw) as Partial<LockPayload>;
        const isFreshForeign =
          typeof parsed?.token === 'string' &&
          parsed.token.length > 0 &&
          (expectedOldToken !== null
            ? parsed.token !== expectedOldToken
            : typeof parsed.createdAt === 'number' &&
              Date.now() - parsed.createdAt < staleHardAgeMs);
        if (isFreshForeign) {
          // Unexpectedly captured a fresh valid lock -> restore exclusively ONLY if absent and bail
          restoreLockIfAbsent(stalePath, lockPath);
          return;
        }
      } catch {
        // Corrupt stale content -> safe to unlink
      }
    }
    fs.rmSync(stalePath, { force: true });
  } catch {
    try {
      if (fs.existsSync(stalePath)) fs.rmSync(stalePath, { force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

function releaseOwnedLock(lockPath: string, myToken: string): void {
  const releasePath = `${lockPath}.rel.${myToken}`;
  for (let attempt = 0; attempt < 6; attempt++) {
    const info = readLockPayloadSafe(lockPath);
    if (!info) return; // Already gone
    // Strictly require lock to be validly owned by myToken; NEVER touch empty/invalid/foreign locks!
    if (!info.valid || !info.payload || info.payload.token !== myToken) {
      return;
    }
    try {
      // Atomic rename before verify+unlink prevents TOCTOU race with concurrent acquirers
      fs.renameSync(lockPath, releasePath);
      try {
        const raw = fs.readFileSync(releasePath, 'utf8').trim();
        let owned = false;
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as Partial<LockPayload>;
            owned = parsed?.token === myToken;
          } catch {
            owned = false;
          }
        }
        if (!owned) {
          // Captured an empty or foreign lock during race -> restore exclusively ONLY if absent and bail!
          restoreLockIfAbsent(releasePath, lockPath);
          return;
        }
      } catch {
        restoreLockIfAbsent(releasePath, lockPath);
        return;
      }
      fs.rmSync(releasePath, { force: true });
      return;
    } catch (err) {
      try {
        if (fs.existsSync(releasePath)) fs.rmSync(releasePath, { force: true });
      } catch {}
      if (!isRetryableFsError(err)) return;
      sleepSyncMs(10 + Math.floor(Math.random() * 15));
    }
  }
}

/**
 * Cross-process advisory lock using exclusive `openSync('wx')` + `{ pid, createdAt, token }`.
 * Performs atomic rename-and-verify stale-lock reclamation and fails closed with
 * `TRUST_LOCK_TIMEOUT` on timeout (never falls back to unlocked read-modify-write).
 */
export function withFileLock<T>(
  lockPath: string,
  fn: () => T,
  options: FileLockOptions = {}
): T {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const stalePidMinAgeMs = options.stalePidMinAgeMs ?? 5_000;
  const staleCorruptMinAgeMs = Math.max(
    500,
    options.staleCorruptMinAgeMs ?? Math.min(2_500, stalePidMinAgeMs)
  );
  const staleHardAgeMs = options.staleHardAgeMs ?? 30_000;

  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const token = crypto.randomBytes(12).toString('hex');
  const start = Date.now();

  while (true) {
    let fd: number | null = null;
    try {
      fd = fs.openSync(lockPath, 'wx');
      const payload: LockPayload = {
        pid: process.pid,
        createdAt: Date.now(),
        token
      };
      fs.writeSync(fd, `${JSON.stringify(payload)}\n`, 0, 'utf8');
      try {
        fs.fsyncSync(fd);
      } catch {
        // Best-effort fsync (some virtual FS skip fsync)
      }
      fs.closeSync(fd);
      fd = null;
      break;
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
        fd = null;
      }
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EEXIST') {
        tryReclaimStaleLock(lockPath, token, stalePidMinAgeMs, staleCorruptMinAgeMs, staleHardAgeMs);
      } else if (isRetryableFsError(err)) {
        // Distinguish transient Windows lock contention (lockPath exists) vs read-only dir (lockPath missing)
        if (!fs.existsSync(lockPath)) {
          throw err;
        }
      } else {
        // Deterministic error (EROFS, ENOENT, EISDIR, etc.) -> fail fast immediately
        throw err;
      }

      if (Date.now() - start >= timeoutMs) {
        throw new SpecRuleError(
          'TRUST_LOCK_TIMEOUT',
          `TRUST_LOCK_TIMEOUT: Could not acquire lock "${lockPath}" within ${timeoutMs}ms. Refusing unlocked write.`
        );
      }
      sleepSyncMs(12 + Math.floor(Math.random() * 25));
    }
  }

  // Execute callback strictly OUTSIDE lock-acquisition loop so callback errors (even EEXIST) propagate once!
  try {
    return fn();
  } finally {
    releaseOwnedLock(lockPath, token);
  }
}
