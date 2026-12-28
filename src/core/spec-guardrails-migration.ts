import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { computeFencedLineMask } from './markdown-fence.js';
import { getLivingSpecsDir, getSpecRuleRoot, toPosixPath } from './paths.js';
import {
  extractGuardrailRulesFromMarkdown,
  type GuardrailKind,
  type ParsedGuardrailRule
} from './spec-guardrails-parser.js';
import { parseLivingSpec } from './spec-parser.js';

export interface LiveWorkingGuardrailsSnapshot {
  allValidRules: ParsedGuardrailRule[];
  rulesByCap: Map<string, ParsedGuardrailRule[]>;
}

/**
 * Canonicalizes regex flags (`im`, `mi` -> `im`) for deterministic baseline comparison.
 */
export function normalizeGuardrailFlags(flags: string): string {
  return Array.from(new Set(flags.split(''))).sort().join('');
}

/**
 * Normalizes a guardrail scope glob for conservative exact-set superset comparison.
 */
function normalizeScopeGlobForCompare(glob: string): string {
  const norm = toPosixPath(glob.trim()).replace(/^\.\//, '');
  return process.platform === 'win32' || process.platform === 'darwin'
    ? norm.toLowerCase()
    : norm;
}

/**
 * Deterministic rule key for baseline guardrail presence & deduplication.
 */
export function normalizeGuardrailRuleKey(
  rule: Pick<ParsedGuardrailRule, 'kind' | 'pattern' | 'flags' | 'scopes'>
): string {
  const normFlags = normalizeGuardrailFlags(rule.flags);
  const normScopes =
    rule.scopes.length > 0
      ? [...rule.scopes].map(normalizeScopeGlobForCompare).sort().join(',')
      : '*';
  return `${rule.kind}|/${rule.pattern}/${normFlags}|${normScopes}`;
}

function stripWinLongPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

function isNonSymlinkInsideRoot(
  absPath: string,
  expectedType: 'dir' | 'file',
  normRootCmp: string
): string | null {
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(absPath);
  } catch {
    return null;
  }
  if (lst.isSymbolicLink()) return null;
  if (expectedType === 'dir' && !lst.isDirectory()) return null;
  if (expectedType === 'file' && !lst.isFile()) return null;
  let realAbs: string;
  try {
    realAbs = stripWinLongPrefix(path.resolve(fs.realpathSync.native(absPath)));
  } catch {
    return null;
  }
  const cmpAbs =
    process.platform === 'win32' || process.platform === 'darwin' ? realAbs.toLowerCase() : realAbs;
  if (cmpAbs !== normRootCmp && !cmpAbs.startsWith(normRootCmp + path.sep)) return null;
  return realAbs;
}

function canonicalizeRootCmp(projectRoot: string): string | null {
  try {
    const canonicalRoot = stripWinLongPrefix(
      path.resolve(fs.realpathSync.native(path.resolve(projectRoot)))
    );
    return process.platform === 'win32' || process.platform === 'darwin'
      ? canonicalRoot.toLowerCase()
      : canonicalRoot;
  } catch {
    return null;
  }
}

/**
 * Safely reads `specrule/specs/<cap>/spec.md` verifying every path segment (`specrule/`,
 * `specrule/specs/`, `specrule/specs/<cap>/`, `spec.md`) is a non-symlink inside `projectRoot`
 * and rejects hidden capability directories (`.hidden`). Returns `null` on any boundary violation.
 */
export function readSafeLivingSpecMarkdown(
  projectRoot: string,
  capability: string
): string | null {
  if (!capability || capability.startsWith('.') || capability.includes('/') || capability.includes('\\')) {
    return null;
  }
  const normRootCmp = canonicalizeRootCmp(projectRoot);
  if (!normRootCmp) return null;

  const srRoot = getSpecRuleRoot(projectRoot);
  const livingDir = getLivingSpecsDir(projectRoot);
  const capDir = path.join(livingDir, capability);
  const specAbs = path.join(capDir, 'spec.md');

  if (!isNonSymlinkInsideRoot(srRoot, 'dir', normRootCmp)) return null;
  if (!isNonSymlinkInsideRoot(livingDir, 'dir', normRootCmp)) return null;
  if (!isNonSymlinkInsideRoot(capDir, 'dir', normRootCmp)) return null;
  const realSpec = isNonSymlinkInsideRoot(specAbs, 'file', normRootCmp);
  if (!realSpec) return null;

  try {
    return fs.readFileSync(realSpec, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Scans ONLY real, non-symlinked, in-repository living specs (`specrule/specs/<cap>/spec.md`)
 * that declare at least one `### Requirement:` with at least one `#### Scenario:` and no unclosed
 * fenced code blocks (rejecting hidden dirs, empty/scenario-less shell specs, `.stores/`, `changes/`,
 * and any symlink/junction along `specrule/` -> `specs/` -> `<cap>/spec.md`).
 */
export function collectLiveWorkingSpecGuardrails(
  projectRoot: string
): LiveWorkingGuardrailsSnapshot {
  const allValidRules: ParsedGuardrailRule[] = [];
  const rulesByCap = new Map<string, ParsedGuardrailRule[]>();
  const normRootCmp = canonicalizeRootCmp(projectRoot);
  if (!normRootCmp) {
    return { allValidRules, rulesByCap };
  }

  const srRoot = getSpecRuleRoot(projectRoot);
  const livingDir = getLivingSpecsDir(projectRoot);
  if (!isNonSymlinkInsideRoot(srRoot, 'dir', normRootCmp)) {
    return { allValidRules, rulesByCap };
  }
  if (!isNonSymlinkInsideRoot(livingDir, 'dir', normRootCmp)) {
    return { allValidRules, rulesByCap };
  }

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(livingDir, { withFileTypes: true });
  } catch {
    return { allValidRules, rulesByCap };
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
    const cap = entry.name;
    const md = readSafeLivingSpecMarkdown(projectRoot, cap);
    if (md === null) continue;

    // Reject specs with unclosed fenced code blocks or missing real scenarios (decoy shells)
    if (computeFencedLineMask(md.replace(/\r\n/g, '\n').split('\n')).hasUnclosedFence) continue;
    const parsedLiving = parseLivingSpec(md);
    const hasRealScenario = parsedLiving.requirements.some((req) => req.scenarios.length > 0);
    if (parsedLiving.requirements.length === 0 || !hasRealScenario) continue;

    const validRules = extractGuardrailRulesFromMarkdown(`spec:${cap}`, md).filter(
      (r) => r.regex !== null
    );
    if (validRules.length > 0) {
      rulesByCap.set(cap, validRules);
      allValidRules.push(...validRules);
    }
  }

  return { allValidRules, rulesByCap };
}

/**
 * Conservative, fail-closed monotonic scope superset check:
 * - For `forbid`: an unscoped candidate (global wildcard) covers any baseline scope; a scoped candidate NEVER covers global.
 * - For both `forbid` and `require` with explicit scopes: every baseline glob must appear verbatim
 *   (after Posix normalization) in candidate scopes (or candidate includes universal recursive glob for `forbid`).
 * Any ambiguous or narrowed glob returns `false` (fail-closed).
 */
export function isMonotonicScopeSuperset(
  candidateScopes: readonly string[],
  baselineScopes: readonly string[],
  kind: GuardrailKind
): boolean {
  if (baselineScopes.length === 0) {
    // Baseline was global (`*`) -> candidate must also be global (`*`) for BOTH forbid and require
    return candidateScopes.length === 0;
  }
  if (kind === 'forbid' && candidateScopes.length === 0) {
    // Unscoped global forbid is strictly broader than any scoped forbid
    return true;
  }
  const candSet = new Set(candidateScopes.map(normalizeScopeGlobForCompare));
  if (kind === 'forbid' && (candSet.has('**/*') || candSet.has('**'))) {
    return true;
  }
  return baselineScopes.every((b) => candSet.has(normalizeScopeGlobForCompare(b)));
}

/**
 * Checks whether a valid baseline guardrail rule was losslessly conserved/migrated into any
 * real working living spec (e.g. after `specrule sync --split` prior to `git commit`).
 */
export function hasConservedMigratedRule(
  baselineRule: ParsedGuardrailRule,
  allLiveRules: readonly ParsedGuardrailRule[]
): boolean {
  if (!baselineRule.regex) return false;
  const baseFlags = normalizeGuardrailFlags(baselineRule.flags);
  return allLiveRules.some(
    (cand) =>
      cand.regex !== null &&
      cand.kind === baselineRule.kind &&
      cand.pattern === baselineRule.pattern &&
      normalizeGuardrailFlags(cand.flags) === baseFlags &&
      isMonotonicScopeSuperset(cand.scopes, baselineRule.scopes, baselineRule.kind)
  );
}

/**
 * Reads all top-level living-spec blobs (`<livingRel>/<cap>/spec.md`) at Git revision `rev`
 * using ONE `git ls-tree -r -z` + ONE `git cat-file --batch` (parsing exact UTF-8 byte lengths),
 * transparently falling back to per-file `git show` if batch execution fails or overflows `maxBuffer`
 * so baseline tamper checks NEVER silently fail-open.
 */
export function readGitLivingSpecBlobsBatch(
  repoRoot: string,
  rev: string,
  livingRel: string
): Array<{ gitPath: string; content: string }> {
  const lsRes = spawnSync(
    'git',
    ['-c', 'core.quotepath=false', 'ls-tree', '-r', '-z', rev, '--', livingRel],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore']
    }
  );
  if (lsRes.error || lsRes.status !== 0) {
    throw new Error(`git ls-tree failed for ${rev}:${livingRel}`);
  }
  if (!lsRes.stdout) return [];

  const normPrefix = livingRel.replace(/\\/g, '/').replace(/\/+$/, '');
  const singleCapPrefix = `${normPrefix}/`;
  const targets: Array<{ sha: string; gitPath: string }> = [];
  for (const record of lsRes.stdout.split('\0')) {
    if (!record) continue;
    const tabIdx = record.indexOf('\t');
    if (tabIdx === -1) continue;
    const meta = record.slice(0, tabIdx);
    const gitPath = record.slice(tabIdx + 1);
    if (!gitPath.startsWith(singleCapPrefix) || !gitPath.endsWith('/spec.md')) continue;
    // Strictly single-level `<livingRel>/<cap>/spec.md` (ignore nested subdirs/fixtures)
    const inner = gitPath.slice(singleCapPrefix.length, -'/spec.md'.length);
    if (!inner || inner.includes('/')) continue;
    const parts = meta.split(/\s+/);
    // Only regular file blobs (skip symlinks `120000` & trees/submodules)
    if (parts.length < 3 || parts[1] !== 'blob' || parts[0] === '120000') continue;
    targets.push({ sha: parts[2]!, gitPath });
  }
  if (targets.length === 0) return [];

  const readSingleFallback = (gitPath: string): string | null => {
    const showRes = spawnSync('git', ['-c', 'core.quotepath=false', 'show', `${rev}:${gitPath}`], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore']
    });
    return !showRes.error && showRes.status === 0 && typeof showRes.stdout === 'string'
      ? showRes.stdout
      : null;
  };

  const fallbackAll = (): Array<{ gitPath: string; content: string }> => {
    const out: Array<{ gitPath: string; content: string }> = [];
    for (const target of targets) {
      const content = readSingleFallback(target.gitPath);
      if (content !== null) out.push({ gitPath: target.gitPath, content });
    }
    return out;
  };

  const batchInput = `${targets.map((t) => t.sha).join('\n')}\n`;
  const batchRes = spawnSync('git', ['cat-file', '--batch'], {
    cwd: repoRoot,
    input: batchInput,
    maxBuffer: 50 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore']
  });
  if (batchRes.error || batchRes.status !== 0 || !Buffer.isBuffer(batchRes.stdout)) {
    return fallbackAll();
  }

  const buf = batchRes.stdout;
  const out: Array<{ gitPath: string; content: string }> = [];
  let offset = 0;
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i]!;
    if (offset >= buf.length) return fallbackAll();
    const nlIdx = buf.indexOf(0x0a, offset);
    if (nlIdx === -1) return fallbackAll();
    const header = buf.subarray(offset, nlIdx).toString('utf8').replace(/\r$/, '');
    offset = nlIdx + 1;
    const hParts = header.split(' ');
    if (hParts[1] === 'missing' || hParts.length < 3) continue;
    const byteSize = Number(hParts[2]);
    if (!Number.isInteger(byteSize) || byteSize < 0 || offset + byteSize > buf.length) {
      return fallbackAll();
    }
    const content = buf.subarray(offset, offset + byteSize).toString('utf8');
    offset += byteSize;
    if (offset < buf.length && buf[offset] === 0x0a) offset++;
    out.push({ gitPath: target.gitPath, content });
  }
  return out;
}

export interface ActiveGuardrailSummary {
  kind: GuardrailKind;
  capability: string;
  source: string;
  pattern: string;
  flags: string;
  scopes: string[];
  reason: string;
}

const ANSI_AND_CTRL_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x9b[0-9;?]*[ -/]*[@-~]|[\x00-\x1f\x7f-\x9f]/g;

function sanitizeGuardrailDisplay(raw: string, maxLen: number, preserveSpaces = false): string {
  if (preserveSpaces) {
    const clean = raw
      .replace(/\t/g, '\\t')
      .replace(/\r?\n/g, ' ')
      .replace(ANSI_AND_CTRL_RE, ' ');
    if (clean.length <= maxLen) return clean;
    return `${clean.slice(0, Math.max(1, maxLen - 3))}...`;
  }
  const clean = raw
    .replace(ANSI_AND_CTRL_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 3))}...`;
}

export function formatActiveGuardrailsContextLines(
  rules: readonly ActiveGuardrailSummary[],
  isZh: boolean
): string[] {
  if (rules.length === 0) return [];
  const lines: string[] = [
    isZh
      ? `[生效机械护栏] 共 ${rules.length} 条（写代码前务必遵守）：`
      : `[Active Guardrails] ${rules.length} mechanical rule(s) enforced at verify/finish:`
  ];
  for (const g of rules.slice(0, 6)) {
    const cap = sanitizeGuardrailDisplay(g.capability, 48);
    const pat = sanitizeGuardrailDisplay(g.pattern, 80, true);
    const reason = sanitizeGuardrailDisplay(g.reason, 120);
    const scopeTag =
      g.scopes.length > 0
        ? ` in ${sanitizeGuardrailDisplay(g.scopes.slice(0, 2).join(', '), 80)}${g.scopes.length > 2 ? ` (+${g.scopes.length - 2})` : ''}`
        : '';
    lines.push(`  - [${g.kind.toUpperCase()}][${cap}] /${pat}/${g.flags}${scopeTag} — ${reason}`);
  }
  if (rules.length > 6) lines.push(`  - ... (+${rules.length - 6} more)`);
  return lines;
}

export function formatActiveGuardrailsBannerLine(
  rules: readonly ActiveGuardrailSummary[],
  isZh: boolean
): string | null {
  if (rules.length === 0) return null;
  const compact = rules
    .slice(0, 3)
    .map((g) => {
      const pat = sanitizeGuardrailDisplay(g.pattern, 60, true);
      const scopeSuffix =
        g.scopes.length > 0
          ? ` in ${sanitizeGuardrailDisplay(g.scopes[0]!, 48)}${g.scopes.length > 1 ? ` (+${g.scopes.length - 1})` : ''}`
          : '';
      return `${g.kind.toUpperCase()} /${pat}/${g.flags}${scopeSuffix}`;
    })
    .join(' | ');
  const more = rules.length > 3 ? ` (+${rules.length - 3})` : '';
  return isZh ? `  [生效机械护栏] ${compact}${more}` : `  [Active Guardrails] ${compact}${more}`;
}
