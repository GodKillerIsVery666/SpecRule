import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { SpecRuleError } from '../errors.js';
import { resolveGitProjectContext } from '../git-commits.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from '../paths.js';
import { normalizeRepoKey } from '../trust.js';
import { readChangeMetadata } from '../validator.js';
import { isContainedInRoot, stripWinLongPathPrefix } from './test-discovery.js';
import { MAX_BARE_SIBLING_WORKTREES, type GitWorktreeListEntry } from './types.js';

function unquoteGitCPath(raw: string): string {
  const trimmed = raw.trim();
  if (!(trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)) {
    return trimmed;
  }
  const inner = trimmed.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1]!;
      if (/[0-7]/.test(next) && i + 3 < inner.length && /^[0-7]{3}$/.test(inner.slice(i + 1, i + 4))) {
        bytes.push(parseInt(inner.slice(i + 1, i + 4), 8));
        i += 3;
        continue;
      }
      const escMap: Record<string, number> = {
        '"': 0x22,
        '\\': 0x5c,
        n: 0x0a,
        r: 0x0d,
        t: 0x09,
        b: 0x08,
        f: 0x0c,
        a: 0x07,
        v: 0x0b
      };
      if (escMap[next] !== undefined) {
        bytes.push(escMap[next]!);
        i += 1;
        continue;
      }
    }
    const cp = inner.codePointAt(i)!;
    const buf = Buffer.from(String.fromCodePoint(cp), 'utf8');
    for (const b of buf) bytes.push(b);
    if (cp > 0xffff) i += 1;
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Parses `git worktree list --porcelain -z` (NUL-terminated records separated by empty NUL tokens)
 * or legacy `git worktree list --porcelain` (line-delimited records separated by blank lines).
 */
export function parseGitWorktreeListPorcelain(
  raw: string,
  nulDelimited: boolean
): GitWorktreeListEntry[] {
  const tokens = nulDelimited ? raw.split('\0') : raw.replace(/\r\n/g, '\n').split('\n');
  const entries: GitWorktreeListEntry[] = [];
  let current: GitWorktreeListEntry | null = null;

  const flush = () => {
    if (current && current.worktree) {
      entries.push(current);
    }
    current = null;
  };

  for (const token of tokens) {
    if (!token) {
      flush();
      continue;
    }
    if (token.startsWith('worktree ')) {
      flush();
      const rawPath = token.slice('worktree '.length);
      current = {
        worktree: nulDelimited ? rawPath : unquoteGitCPath(rawPath),
        bare: false,
        prunable: false
      };
    } else if (current) {
      if (token === 'bare') {
        current.bare = true;
      } else if (token === 'prunable' || token.startsWith('prunable ')) {
        current.prunable = true;
      }
    }
  }
  flush();
  return entries;
}

export function canonicalRealPath(p: string): string {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function inspectPrimaryMetaForSliceMatch(
  candidateRoot: string,
  baseRepoRoot: string,
  changeId: string,
  curTopKey: string
): { slice: string; branch: string } | null {
  const primaryChangeDir = getChangeDir(candidateRoot, changeId);
  const primaryMetaPath = path.join(primaryChangeDir, CHANGE_META_FILE);

  let rawText: string;
  try {
    rawText = fs.readFileSync(primaryMetaPath, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return null;
    }
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: Primary worktree metadata "${primaryMetaPath}" is unreadable (${err instanceof Error ? err.message : String(err)}). Refusing fail-open TDD RED inside a linked worktree.`
    );
  }

  let parsed: unknown;
  try {
    parsed = YAML.parse(rawText);
  } catch (err) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: Primary worktree metadata "${primaryMetaPath}" is corrupt (${err instanceof Error ? err.message : String(err)}). Refusing fail-open TDD RED inside a linked worktree.`
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: Primary worktree metadata "${primaryMetaPath}" has invalid structure. Refusing fail-open TDD RED inside a linked worktree.`
    );
  }

  const slices = (parsed as Record<string, unknown>).worktreeSlices;
  if (!slices || typeof slices !== 'object' || Array.isArray(slices)) return null;
  for (const [sliceName, rawRec] of Object.entries(slices as Record<string, unknown>)) {
    if (!rawRec || typeof rawRec !== 'object' || Array.isArray(rawRec)) continue;
    const sliceRec = rawRec as Record<string, unknown>;
    if (typeof sliceRec.worktree !== 'string' || !sliceRec.worktree.trim()) continue;
    const sliceWorktreeAbs = path.resolve(baseRepoRoot, sliceRec.worktree);
    if (normalizeRepoKey(sliceWorktreeAbs) === curTopKey) {
      return {
        slice: sliceName,
        branch: typeof sliceRec.branch === 'string' ? sliceRec.branch : ''
      };
    }
  }
  return null;
}

export function findRegisteredSliceWorktreeMatch(
  projectRoot: string,
  changeId: string
): { slice: string; branch: string } | null {
  let out = '';
  try {
    out = execFileSync(
      'git',
      ['rev-parse', '--is-inside-work-tree', '--git-dir', '--git-common-dir', '--show-toplevel', '--show-prefix'],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }
    );
  } catch {
    // Non-git workspace -> do not false-block
    return null;
  }

  const lines = out.split(/\r?\n/);
  const inside = (lines[0] ?? '').trim() === 'true';
  const gitDirRaw = (lines[1] ?? '').trim();
  const commonDirRaw = (lines[2] ?? '').trim();
  const currentToplevel = (lines[3] ?? '').trim();
  const prefix = (lines[4] ?? '').trim().replace(/\/+$/, '');
  if (!inside || !gitDirRaw || !commonDirRaw || !currentToplevel) return null;

  const gitDirAbs = canonicalRealPath(path.resolve(projectRoot, gitDirRaw));
  const commonDirAbs = canonicalRealPath(path.resolve(projectRoot, commonDirRaw));
  // Across ALL Git layouts (standard, --separate-git-dir, submodule), primary working tree has
  // gitDir === gitCommonDir. Never block the primary worktree regardless of branch name!
  if (normalizeRepoKey(gitDirAbs) === normalizeRepoKey(commonDirAbs)) {
    return null;
  }

  // Query `git worktree list --porcelain -z` (Git 2.36+), falling back ONLY when old Git lacks `-z`
  let entries: GitWorktreeListEntry[] = [];
  const zRes = spawnSync('git', ['worktree', 'list', '--porcelain', '-z'], {
    cwd: projectRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  if (zRes.status === 0) {
    entries = parseGitWorktreeListPorcelain(zRes.stdout ?? '', true);
  } else {
    const errText = `${zRes.stderr ?? ''}\n${zRes.stdout ?? ''}`;
    const unsupportedZ = zRes.status === 129 || /unknown (?:switch|option)|usage:/i.test(errText);
    if (!unsupportedZ) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Failed to inspect git worktree topology (${errText.trim()}). Refusing fail-open TDD RED.`
      );
    }
    const legacyRes = spawnSync(
      'git',
      ['-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain'],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );
    if (legacyRes.status !== 0) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Failed to inspect legacy git worktree topology (${(legacyRes.stderr || '').trim()}). Refusing fail-open TDD RED.`
      );
    }
    entries = parseGitWorktreeListPorcelain(legacyRes.stdout ?? '', false);
  }

  if (entries.length === 0) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: Empty git worktree list in Git repository. Refusing fail-open TDD RED.'
    );
  }

  const curTopKey = normalizeRepoKey(canonicalRealPath(currentToplevel));
  const commonDirKey = normalizeRepoKey(commonDirAbs);
  const curEntryExists = entries.some(
    (e) => !e.bare && normalizeRepoKey(canonicalRealPath(e.worktree)) === curTopKey
  );
  if (!curEntryExists) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: Current worktree not found in git worktree list. Refusing fail-open TDD RED.'
    );
  }

  // Collect candidate repo roots to check for primary `.specrule.yaml` slice registration
  const repoRootsToInspect: string[] = [];
  const seenRootKeys = new Set<string>();
  const addInspectRoot = (dirPath: string) => {
    const canon = canonicalRealPath(dirPath);
    const key = normalizeRepoKey(canon);
    if (key === curTopKey || key === commonDirKey || seenRootKeys.has(key)) return;
    seenRootKeys.add(key);
    repoRootsToInspect.push(canon);
  };

  // 1. Check slice-private admin marker (`<sliceGitDir>/specrule-slice.json`, written on `worktree create --slice`)
  //    so `--separate-git-dir` repos (where Git's external gitdir has no back-pointer to primary working tree) resolve cleanly.
  const sliceMarkerPath = path.join(gitDirAbs, 'specrule-slice.json');
  if (fs.existsSync(sliceMarkerPath)) {
    let marker: unknown;
    try {
      marker = JSON.parse(fs.readFileSync(sliceMarkerPath, 'utf8'));
    } catch (err) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Slice worktree marker "${sliceMarkerPath}" is unreadable or corrupt (${err instanceof Error ? err.message : String(err)}). Refusing fail-open TDD RED.`
      );
    }
    if (
      !marker ||
      typeof marker !== 'object' ||
      Array.isArray(marker) ||
      typeof (marker as Record<string, unknown>).primaryRepoRoot !== 'string' ||
      !(marker as { primaryRepoRoot: string }).primaryRepoRoot.trim()
    ) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Slice worktree marker "${sliceMarkerPath}" has invalid structure (missing primaryRepoRoot). Refusing fail-open TDD RED.`
      );
    }
    addInspectRoot((marker as { primaryRepoRoot: string }).primaryRepoRoot.trim());
  }

  // 2. Inspect topology from `git worktree list --porcelain`
  const first = entries[0]!;
  if (!first.bare) {
    if (first.prunable) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Primary worktree "${first.worktree}" is marked prunable; cannot verify slice registration safely.`
      );
    }
    addInspectRoot(first.worktree);
  } else {
    // Bare repository with linked worktrees: inspect sibling non-bare worktrees (capped fail-closed)
    const siblings = entries
      .slice(1)
      .filter((e) => !e.bare && normalizeRepoKey(canonicalRealPath(e.worktree)) !== curTopKey);
    if (siblings.length > MAX_BARE_SIBLING_WORKTREES) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Bare repository has ${siblings.length} sibling worktrees (exceeds safety limit ${MAX_BARE_SIBLING_WORKTREES}); refusing fail-open TDD RED.`
      );
    }
    for (const sib of siblings) {
      addInspectRoot(sib.worktree);
    }
  }

  let foundMatch: { slice: string; branch: string } | null = null;
  for (const baseRepoRoot of repoRootsToInspect) {
    const candidateRoots = prefix
      ? [path.join(baseRepoRoot, ...prefix.split('/')), baseRepoRoot]
      : [baseRepoRoot];
    for (const cand of candidateRoots) {
      const m = inspectPrimaryMetaForSliceMatch(cand, baseRepoRoot, changeId, curTopKey);
      if (m && !foundMatch) foundMatch = m;
    }
  }
  return foundMatch;
}

export function findRegisteredSliceWorktreeMatchForRed(
  projectRoot: string,
  changeId: string
): { slice: string; branch: string } | null {
  return findRegisteredSliceWorktreeMatch(projectRoot, changeId);
}
