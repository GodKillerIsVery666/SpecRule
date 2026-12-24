import fs from 'node:fs';
import path from 'node:path';
import { listActiveChangeIds } from '../change-manager/lifecycle.js';
import { SpecRuleError } from '../errors.js';
import { getChangeDir, toPosixPath } from '../paths.js';
import { assertSafeProjectPath } from '../safe-path.js';
import {
  contractPathCompareKey,
  normalizeContractDirectiveRel
} from '../spec-index/contract-directives.js';
import {
  countTestsInFile,
  extractDeclaredContractsFromSpec,
  getSpecIndexPath
} from '../spec-index/helpers.js';
import type { ContractTestBaseline, SpecIndexEntry, SpecIndexFile } from '../spec-index/types.js';
import type { SpecSplitPlan } from './types.js';

export const DEFAULT_MAX_LINES = 400;
export const DEFAULT_MAX_INVARIANTS = 20;
const VALID_CAP_RE = /^[a-z0-9][a-z0-9-]*$/;

export function assertValidCapabilityName(cap: string, label: string): void {
  if (!cap || !VALID_CAP_RE.test(cap) || cap === '_archive' || cap.startsWith('store:')) {
    throw new SpecRuleError(
      'INVALID_CAPABILITY_NAME',
      `Invalid ${label} capability name "${cap}" (must match ^[a-z0-9][a-z0-9-]*$ and avoid reserved names).`
    );
  }
}

export function validatePositiveIntBound(
  raw: unknown,
  fieldName: 'maxLines' | 'maxInvariants',
  minValue: number,
  defaultValue: number
): number {
  if (raw === undefined) return defaultValue;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < minValue) {
    throw new SpecRuleError(
      'INVALID_SPLIT_PLAN',
      `INVALID_SPLIT_PLAN: "${fieldName}" must be an integer >= ${minValue} (received ${JSON.stringify(raw)}).`
    );
  }
  return raw;
}

/**
 * Strictly parses `specrule/spec-index.json`, refusing corrupt/malformed JSON so a broken
 * index can NEVER silently wipe existing repository-wide capabilities or `contractTests`.
 */
export function loadSpecIndexStrict(projectRoot: string): SpecIndexFile {
  const indexPath = getSpecIndexPath(projectRoot);
  assertSafeProjectPath(projectRoot, indexPath);
  if (!fs.existsSync(indexPath)) {
    return { version: 1, updatedAt: '', capabilities: {} };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  } catch (err) {
    throw new SpecRuleError(
      'SPEC_INDEX_CORRUPT',
      `SPEC_INDEX_CORRUPT: Refusing to split while specrule/spec-index.json is corrupt (${err instanceof Error ? err.message : String(err)}). Repair via \`specrule doctor --fix\` first.`
    );
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    (parsed as Partial<SpecIndexFile>).version !== 1 ||
    !(parsed as Partial<SpecIndexFile>).capabilities ||
    typeof (parsed as Partial<SpecIndexFile>).capabilities !== 'object' ||
    Array.isArray((parsed as Partial<SpecIndexFile>).capabilities)
  ) {
    throw new SpecRuleError(
      'SPEC_INDEX_CORRUPT',
      'SPEC_INDEX_CORRUPT: specrule/spec-index.json has invalid schema. Repair via `specrule doctor --fix` first.'
    );
  }
  return {
    version: 1,
    updatedAt: typeof (parsed as Partial<SpecIndexFile>).updatedAt === 'string'
      ? ((parsed as Partial<SpecIndexFile>).updatedAt as string)
      : '',
    capabilities: (parsed as SpecIndexFile).capabilities
  };
}

const MAX_SPLIT_PLAN_BYTES = 5 * 1024 * 1024;
const DEFAULT_STDIN_TIMEOUT_MS = 30_000;
const INITIAL_EAGAIN_BACKOFF_MS = 5;
const MAX_EAGAIN_BACKOFF_MS = 50;

export interface ReadStdinBoundedOptions {
  timeoutMs?: number;
  nowMs?: () => number;
  sleepMs?: (ms: number) => void;
  readChunk?: (buffer: Buffer) => number;
}

function defaultSyncSleepMs(ms: number): void {
  if (ms <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // Fallback when SharedArrayBuffer is unavailable in restricted runtimes
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // bounded fallback wait
    }
  }
}

export function readStdinBounded(
  maxBytes: number,
  options: ReadStdinBoundedOptions = {}
): Buffer {
  const rawTimeout = options.timeoutMs;
  const timeoutMs =
    typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) && rawTimeout > 0
      ? rawTimeout
      : DEFAULT_STDIN_TIMEOUT_MS;
  const nowMs = options.nowMs ?? (() => Date.now());
  const sleepMs = options.sleepMs ?? defaultSyncSleepMs;
  const readChunk = options.readChunk ?? ((target: Buffer) => fs.readSync(0, target, 0, target.length, null));

  const chunks: Buffer[] = [];
  let total = 0;
  let backoffMs = INITIAL_EAGAIN_BACKOFF_MS;
  const deadline = nowMs() + timeoutMs;
  const buf = Buffer.allocUnsafe(64 * 1024);

  for (;;) {
    let bytesRead = 0;
    try {
      bytesRead = readChunk(buf);
      backoffMs = INITIAL_EAGAIN_BACKOFF_MS;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EAGAIN' || code === 'EINTR') {
        const remaining = deadline - nowMs();
        if (remaining <= 0) {
          throw new SpecRuleError(
            'INVALID_SPLIT_PLAN',
            `INVALID_SPLIT_PLAN: Reading split plan from stdin ("--plan -") timed out after ${timeoutMs}ms waiting on non-blocking input.`
          );
        }
        const wait = Math.min(backoffMs, remaining);
        sleepMs(wait);
        backoffMs = Math.min(backoffMs * 2, MAX_EAGAIN_BACKOFF_MS);
        continue;
      }
      if (code === 'EOF') break;
      throw err;
    }
    if (bytesRead <= 0) break;
    total += bytesRead;
    if (total > maxBytes) {
      throw new SpecRuleError(
        'INVALID_SPLIT_PLAN',
        `Split plan on stdin exceeds ${maxBytes} bytes.`
      );
    }
    chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
  }
  return Buffer.concat(chunks, total);
}

function decodeStrictUtf8StripBom(rawBytes: Buffer, sourceLabel: string): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  } catch (err) {
    throw new SpecRuleError(
      'INVALID_SPLIT_PLAN',
      `Invalid UTF-8 encoding in split plan "${sourceLabel}": ${err instanceof Error ? err.message : String(err)}`
    );
  }
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

export function loadSplitPlanFromFile(projectRoot: string, planFilePath: string): SpecSplitPlan {
  let rawJson: string;
  const isStdin = planFilePath.trim() === '-';
  if (isStdin) {
    let rawBytes: Buffer;
    try {
      rawBytes = readStdinBounded(MAX_SPLIT_PLAN_BYTES);
    } catch (err) {
      if (err instanceof SpecRuleError) throw err;
      throw new SpecRuleError(
        'INVALID_SPLIT_PLAN',
        `Failed to read split plan from stdin ("--plan -"): ${err instanceof Error ? err.message : String(err)}`
      );
    }
    rawJson = decodeStrictUtf8StripBom(rawBytes, '-');
    if (!rawJson.trim()) {
      throw new SpecRuleError(
        'INVALID_SPLIT_PLAN',
        'Empty split plan on stdin ("--plan -"). Pipe JSON from `specrule sync --split-plan <cap> --json` or pass an in-repo file path such as `--plan split-plan.json`.'
      );
    }
  } else {
    const absPlan = path.isAbsolute(planFilePath)
      ? path.resolve(planFilePath)
      : path.resolve(projectRoot, planFilePath);
    try {
      assertSafeProjectPath(projectRoot, absPlan);
    } catch (err) {
      const base = err instanceof Error ? err.message : String(err);
      throw new SpecRuleError(
        'ADAPTER_SYMLINK_ESCAPE',
        `${base} Split plan files MUST reside inside the repository root (e.g. \`--plan split-plan.json\`) or be piped via stdin (\`--plan -\`).`
      );
    }
    if (!fs.existsSync(absPlan) || !fs.statSync(absPlan).isFile()) {
      throw new SpecRuleError('PLAN_NOT_FOUND', `Split plan file not found: "${planFilePath}".`);
    }
    const stat = fs.statSync(absPlan);
    if (stat.size > MAX_SPLIT_PLAN_BYTES) {
      throw new SpecRuleError(
        'INVALID_SPLIT_PLAN',
        `Split plan file "${planFilePath}" exceeds ${MAX_SPLIT_PLAN_BYTES} bytes.`
      );
    }
    rawJson = decodeStrictUtf8StripBom(fs.readFileSync(absPlan), planFilePath);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new SpecRuleError(
      'INVALID_SPLIT_PLAN',
      `Invalid JSON in split plan "${planFilePath}": ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SpecRuleError('INVALID_SPLIT_PLAN', 'Split plan root must be a JSON object.');
  }
  const candidate = parsed as Partial<SpecSplitPlan>;
  if (candidate.planVersion !== 1 || typeof candidate.source !== 'string' || !Array.isArray(candidate.targets)) {
    throw new SpecRuleError(
      'INVALID_SPLIT_PLAN',
      'Split plan must contain planVersion: 1, string source, string sourceDigest, and targets[].'
    );
  }
  validatePositiveIntBound(candidate.maxLines, 'maxLines', 1, DEFAULT_MAX_LINES);
  validatePositiveIntBound(candidate.maxInvariants, 'maxInvariants', 1, DEFAULT_MAX_INVARIANTS);
  return candidate as SpecSplitPlan;
}

export function findActiveChangesTargetingCapabilities(
  projectRoot: string,
  capabilities: readonly string[]
): Array<{ changeId: string; capability: string }> {
  const capSet = new Set(capabilities);
  const conflicts: Array<{ changeId: string; capability: string }> = [];
  for (const changeId of listActiveChangeIds(projectRoot)) {
    const changeDir = getChangeDir(projectRoot, changeId);
    for (const cap of capSet) {
      const deltaSpec = path.join(changeDir, 'specs', cap, 'spec.md');
      if (fs.existsSync(deltaSpec)) {
        conflicts.push({ changeId, capability: cap });
      }
    }
  }
  return conflicts.sort((a, b) =>
    a.changeId === b.changeId
      ? a.capability.localeCompare(b.capability)
      : a.changeId.localeCompare(b.changeId)
  );
}

/**
 * Collects all bound contract test baselines for a living spec capability from BOTH
 * `spec-index.json` and in-spec `<!-- specrule-contracts: ... -->` declarations, enforcing
 * `assertSafeProjectPath` before reading any file on disk.
 */
export function collectCapabilityContractBaselines(
  projectRoot: string,
  existingEntry: SpecIndexEntry | undefined,
  markdown: string
): Map<string, ContractTestBaseline> {
  const map = new Map<string, ContractTestBaseline>();
  for (const c of existingEntry?.contractTests ?? []) {
    const clean = normalizeContractDirectiveRel(c.file);
    if (!clean) continue;
    const key = contractPathCompareKey(clean);
    const prev = map.get(key);
    if (!prev || c.baselineTestCount > prev.baselineTestCount) {
      map.set(key, {
        file: clean,
        baselineTestCount: prev ? Math.max(prev.baselineTestCount, c.baselineTestCount) : c.baselineTestCount,
        counterVersion: Math.max(prev?.counterVersion ?? 1, c.counterVersion ?? 1)
      });
    }
  }
  for (const rel of extractDeclaredContractsFromSpec(markdown)) {
    const cleanRel = normalizeContractDirectiveRel(rel);
    if (!cleanRel || cleanRel.startsWith('..') || path.isAbsolute(cleanRel)) continue;
    const key = contractPathCompareKey(cleanRel);
    if (map.has(key)) continue;
    const absTest = path.join(projectRoot, ...cleanRel.split('/'));
    assertSafeProjectPath(projectRoot, absTest);
    if (fs.existsSync(absTest)) {
      const cnt = countTestsInFile(absTest);
      if (cnt > 0) {
        map.set(key, { file: cleanRel, baselineTestCount: cnt, counterVersion: 2 });
      }
    }
  }
  return map;
}

export function normalizeSafeRepoRelPath(raw: string): string | null {
  const norm = path.posix.normalize(toPosixPath(raw.trim()).replace(/\\/g, '/')).replace(/^\.\//, '');
  if (!norm || norm === '.' || norm === '..' || norm.startsWith('../') || path.isAbsolute(norm)) {
    return null;
  }
  return norm;
}
