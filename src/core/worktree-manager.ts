import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ChangeMetadata, MergedCommitRecord, WorktreeSliceRecord } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { SpecRuleError } from './errors.js';
import {
  isUnderDirPrefix,
  MAX_MERGED_COMMIT_FILES,
  MAX_MERGED_COMMITS,
  normalizeCommitSha,
  resolveGitProjectContext,
  toProjectRelPath
} from './git-commits.js';
import { CHANGE_META_FILE, getChangeDir, getChangesDir, toPosixPath } from './paths.js';
import { matchesSimpleGlob } from './review-planner.js';
import { readChangeMetadata } from './validator.js';

const SAFE_TOKEN_REGEX = /^[a-z0-9][a-z0-9_-]{0,48}$/i;

export interface TaskFileSlice {
  line: number;
  text: string;
  done: boolean;
  files: string[];
}

export interface WriteSetSliceConflict {
  lineA: number;
  lineB: number;
  fileA: string;
  fileB: string;
  reason: string;
}

export interface ChangeTouchConflict {
  otherChangeId: string;
  globA: string;
  globB: string;
}

export interface GitWorktreeEntry {
  worktreePath: string;
  head?: string;
  branch?: string;
  changeId?: string;
  slice?: string;
  touchGlobs?: string[];
  dirty?: boolean;
}

export interface CreateWorktreeResult {
  changeId: string;
  slice?: string;
  worktreePath: string;
  branch: string;
  baseSha?: string;
  touchGlobs: string[];
}

export interface WorktreeStatusResult {
  changeId: string;
  slice?: string;
  worktreePath: string | null;
  branch: string | null;
  exists: boolean;
  dirty: boolean;
  changedFiles: string[];
  touchGlobs: string[];
  outOfBoundsFiles: string[];
  sliceConflicts: WriteSetSliceConflict[];
  crossChangeConflicts: ChangeTouchConflict[];
  slices?: WorktreeStatusResult[];
}

export interface MergeWorktreeResult {
  changeId: string;
  slice?: string;
  branch: string;
  merged: boolean;
  cleaned: boolean;
}

export interface RemoveWorktreeResult {
  changeId: string;
  slice?: string;
  worktreePath: string | null;
  branch?: string | null;
  branchDeleted?: boolean;
  removed: boolean;
  removedSlices?: string[];
}

export interface ActiveWorktreeInspection {
  slice?: string;
  worktreePath: string | null;
  branch: string | null;
  dirExists: boolean;
  branchExists: boolean;
  dirty: boolean;
  dirtyCount: number;
  unmerged: boolean;
  headSha?: string;
  isCurrentCwd: boolean;
}

export function isSafeWorktreeToken(token: string): boolean {
  return typeof token === 'string' && SAFE_TOKEN_REGEX.test(token.trim());
}

export function isSafeBranchRef(branch: string): boolean {
  if (typeof branch !== 'string') return false;
  const b = branch.trim();
  if (!b || b.startsWith('-') || b.includes('..') || b.includes('//') || b.endsWith('/')) {
    return false;
  }
  return /^[a-z0-9._/-]+$/i.test(b);
}

export function normalizeGlob(raw: string): string {
  return toPosixPath(raw.trim()).replace(/^\.\//, '').replace(/^\/+/, '');
}

function staticPrefixOfGlob(glob: string): string {
  const wildcardIdx = glob.search(/[*?]/);
  return wildcardIdx === -1 ? glob : glob.slice(0, wildcardIdx);
}

/**
 * Conservatively determines whether two file paths or simple globs can match a common file.
 * Prevents two parallel worktrees or subagent slices from colliding on the same file.
 */
export function globsPotentiallyOverlap(rawA: string, rawB: string): boolean {
  const a = normalizeGlob(rawA);
  const b = normalizeGlob(rawB);
  if (!a || !b) return false;

  const cmpA = process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() : a;
  const cmpB = process.platform === 'win32' || process.platform === 'darwin' ? b.toLowerCase() : b;
  if (cmpA === cmpB) return true;

  const hasWildA = /[*?]/.test(cmpA);
  const hasWildB = /[*?]/.test(cmpB);

  if (!hasWildA && !hasWildB) {
    return cmpA === cmpB;
  }
  if (!hasWildA && hasWildB) {
    return matchesSimpleGlob(cmpA, cmpB);
  }
  if (hasWildA && !hasWildB) {
    return matchesSimpleGlob(cmpB, cmpA);
  }

  // Both contain wildcards: compare concrete samples + static prefixes
  const sampleA = cmpA.replace(/\*\*/g, 'a/b').replace(/\*/g, 'x').replace(/\?/g, 'x');
  const sampleB = cmpB.replace(/\*\*/g, 'a/b').replace(/\*/g, 'x').replace(/\?/g, 'x');
  if (matchesSimpleGlob(sampleA, cmpB) || matchesSimpleGlob(sampleB, cmpA)) {
    return true;
  }

  // Both contain wildcards without `**`: compare segment-by-segment (exact segment count)
  if (!cmpA.includes('**') && !cmpB.includes('**')) {
    const segsA = cmpA.split('/');
    const segsB = cmpB.split('/');
    if (segsA.length !== segsB.length) return false;
    for (let i = 0; i < segsA.length; i++) {
      const sa = segsA[i]!;
      const sb = segsB[i]!;
      const wA = /[*?]/.test(sa);
      const wB = /[*?]/.test(sb);
      if (!wA && !wB) {
        if (sa !== sb) return false;
      } else if (!wA && wB) {
        if (!matchesSimpleGlob(sa, sb)) return false;
      } else if (wA && !wB) {
        if (!matchesSimpleGlob(sb, sa)) return false;
      }
    }
    return true;
  }

  const prefA = staticPrefixOfGlob(cmpA);
  const prefB = staticPrefixOfGlob(cmpB);
  if (!prefA || !prefB) return true;
  return prefA.startsWith(prefB) || prefB.startsWith(prefA);
}

/**
 * Parses optional `[files: src/a.ts, src/b/**]` annotations on checkbox items in `tasks.md`.
 */
export function parseTaskFileSlices(tasksMarkdown: string): TaskFileSlice[] {
  const lines = tasksMarkdown.replace(/\r\n/g, '\n').split('\n');
  const slices: TaskFileSlice[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const cb = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (!cb) continue;
    const done = cb[1]!.toLowerCase() === 'x';
    const text = cb[2]!.trim();
    const filesMatch = text.match(/\[files\s*:\s*([^\]]+)\]/i);
    if (!filesMatch) continue;
    const files = filesMatch[1]!
      .split(/[,\s]+/)
      .map((s) => normalizeGlob(s))
      .filter(Boolean);
    if (files.length > 0) {
      slices.push({ line: i + 1, text, done, files });
    }
  }
  return slices;
}

export function findTaskSliceConflicts(slices: TaskFileSlice[]): WriteSetSliceConflict[] {
  const conflicts: WriteSetSliceConflict[] = [];
  for (let i = 0; i < slices.length; i++) {
    const a = slices[i]!;
    if (a.done) continue;
    for (let j = i + 1; j < slices.length; j++) {
      const b = slices[j]!;
      if (b.done) continue;
      for (const fa of a.files) {
        for (const fb of b.files) {
          if (globsPotentiallyOverlap(fa, fb)) {
            conflicts.push({
              lineA: a.line,
              lineB: b.line,
              fileA: fa,
              fileB: fb,
              reason: `tasks.md line ${a.line} ("${fa}") overlaps with line ${b.line} ("${fb}")`
            });
          }
        }
      }
    }
  }
  return conflicts;
}

function collectAllMetaTouchGlobs(meta: ChangeMetadata): string[] {
  const acc: string[] = [...(meta.touchGlobs ?? [])];
  if (meta.worktreeSlices) {
    for (const rec of Object.values(meta.worktreeSlices)) {
      if (rec.touchGlobs) acc.push(...rec.touchGlobs);
    }
  }
  return Array.from(new Set(acc.map(normalizeGlob).filter(Boolean)));
}

export function checkChangeTouchGlobsConflict(
  projectRoot: string,
  changeId: string,
  touchGlobs: string[]
): ChangeTouchConflict[] {
  const normalized = touchGlobs.map(normalizeGlob).filter(Boolean);
  if (normalized.length === 0) return [];

  const changesDir = getChangesDir(projectRoot);
  if (!fs.existsSync(changesDir)) return [];

  const conflicts: ChangeTouchConflict[] = [];
  for (const entry of fs.readdirSync(changesDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'archive' || entry.name === 'abandoned') continue;
    if (entry.name === changeId) continue;
    const otherMeta = readChangeMetadata(getChangeDir(projectRoot, entry.name), entry.name);
    const otherGlobs = collectAllMetaTouchGlobs(otherMeta);
    for (const ga of normalized) {
      for (const gb of otherGlobs) {
        if (globsPotentiallyOverlap(ga, gb)) {
          conflicts.push({
            otherChangeId: entry.name,
            globA: ga,
            globB: gb
          });
        }
      }
    }
  }
  return conflicts;
}

function checkSameChangeSliceTouchConflict(
  meta: ChangeMetadata,
  currentSlice: string,
  touchGlobs: string[]
): ChangeTouchConflict[] {
  const normalized = touchGlobs.map(normalizeGlob).filter(Boolean);
  if (normalized.length === 0 || !meta.worktreeSlices) return [];
  const conflicts: ChangeTouchConflict[] = [];
  for (const [otherSlice, rec] of Object.entries(meta.worktreeSlices)) {
    if (otherSlice === currentSlice) continue;
    const otherGlobs = (rec.touchGlobs ?? []).map(normalizeGlob).filter(Boolean);
    for (const ga of normalized) {
      for (const gb of otherGlobs) {
        if (globsPotentiallyOverlap(ga, gb)) {
          conflicts.push({
            otherChangeId: `${meta.id}#${otherSlice}`,
            globA: ga,
            globB: gb
          });
        }
      }
    }
  }
  return conflicts;
}

function resolveGitTopLevel(cwd: string): string {
  const res = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd,
    encoding: 'utf8'
  });
  if (res.status !== 0 || !res.stdout.trim()) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      'Git repository not detected. `specrule worktree` requires a Git repository with at least one commit.'
    );
  }
  return path.resolve(res.stdout.trim());
}

function resolveGitDir(cwd: string): string {
  const res = spawnSync('git', ['rev-parse', '--git-dir'], {
    cwd,
    encoding: 'utf8'
  });
  if (res.status !== 0 || !res.stdout.trim()) {
    throw new SpecRuleError('WORKTREE_ERROR', 'Failed to resolve Git metadata directory.');
  }
  return path.resolve(cwd, res.stdout.trim());
}

function getHeadSha(cwd: string): string | undefined {
  const res = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd,
    encoding: 'utf8'
  });
  if (res.status !== 0) return undefined;
  const sha = (res.stdout ?? '').trim();
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : undefined;
}

function localBranchExists(repoRoot: string, branch: string): boolean {
  if (!isSafeBranchRef(branch)) return false;
  const res = spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
    cwd: repoRoot,
    stdio: 'ignore'
  });
  return res.status === 0;
}

export function pruneDeadWorktreeSlices(
  repoRoot: string,
  slices?: Record<string, WorktreeSliceRecord>
): Record<string, WorktreeSliceRecord> | undefined {
  if (!slices) return undefined;
  const normalizedRepoRoot = path.resolve(repoRoot);
  const kept: Record<string, WorktreeSliceRecord> = {};
  for (const [key, rec] of Object.entries(slices)) {
    const trimmedWt = (rec.worktree ?? '').trim();
    const resolvedWt =
      trimmedWt && trimmedWt !== '.' && trimmedWt !== './'
        ? path.resolve(repoRoot, trimmedWt)
        : '';
    const dirExists = Boolean(
      resolvedWt && path.resolve(resolvedWt) !== normalizedRepoRoot && fs.existsSync(resolvedWt)
    );
    const branchExists = Boolean(rec.branch && localBranchExists(repoRoot, rec.branch));
    if (dirExists || branchExists) {
      kept[key] = rec;
    }
  }
  return Object.keys(kept).length > 0 ? kept : undefined;
}

function mergeMergedCommitLists(
  a?: readonly MergedCommitRecord[],
  b?: readonly MergedCommitRecord[],
  extra?: MergedCommitRecord
): MergedCommitRecord[] | undefined {
  const combined: MergedCommitRecord[] = [];
  const seen = new Set<string>();
  const add = (rec: MergedCommitRecord | undefined) => {
    if (!rec || !rec.baseSha || !rec.mergeSha) return;
    const baseSha = normalizeCommitSha(rec.baseSha);
    const mergeSha = normalizeCommitSha(rec.mergeSha);
    if (baseSha === mergeSha) return;
    const key = `${baseSha}:${mergeSha}`;
    if (seen.has(key)) return;
    seen.add(key);
    combined.push({ ...rec, baseSha, mergeSha });
  };
  for (const r of a ?? []) add(r);
  for (const r of b ?? []) add(r);
  if (extra) add(extra);
  const bounded =
    combined.length > MAX_MERGED_COMMITS ? combined.slice(-MAX_MERGED_COMMITS) : combined;
  return bounded.length > 0 ? bounded : undefined;
}

function collectMergeSnapshotFiles(repoRoot: string, baseSha: string, mergeSha: string): string[] {
  const res = spawnSync(
    'git',
    ['-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', '-z', `${baseSha}..${mergeSha}`],
    {
      cwd: repoRoot,
      encoding: 'utf8'
    }
  );
  if (res.status !== 0) return [];
  const files = (res.stdout ?? '')
    .split('\0')
    .filter(Boolean)
    .map((p) => toPosixPath(p))
    .filter((p) => !/(?:^|\/)specrule\//i.test(p));
  return Array.from(new Set(files)).sort().slice(0, MAX_MERGED_COMMIT_FILES);
}

function gitArgsWithLongPaths(args: string[]): string[] {
  return process.platform === 'win32' ? ['-c', 'core.longpaths=true', ...args] : args;
}

const WIN_LONGPATH_OR_LOCK_ERROR_RE =
  /Filename too long|ENAMETOOLONG|unable to unlink|Permission denied|EBUSY|EACCES|failed to delete/i;

function isSamePathOs(a: string, b: string): boolean {
  const ca = canonicalPathSafe(a);
  const cb = canonicalPathSafe(b);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? ca.toLowerCase() === cb.toLowerCase()
    : ca === cb;
}

function getExpectedWorktreeSiblingBase(repoRoot: string): string {
  return path.join(path.dirname(repoRoot), `${path.basename(repoRoot)}-worktrees`);
}

function isSymlinkPathSync(targetPath: string): boolean {
  try {
    return fs.lstatSync(targetPath).isSymbolicLink();
  } catch {
    return false;
  }
}

function listRegisteredGitWorktreePaths(repoRoot: string): string[] {
  const res = spawnSync(
    'git',
    gitArgsWithLongPaths(['-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain']),
    { cwd: repoRoot, encoding: 'utf8' }
  );
  if (res.status !== 0) return [];
  const paths: string[] = [];
  for (const line of (res.stdout ?? '').split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      const p = line.slice('worktree '.length).trim();
      if (p) paths.push(path.resolve(p));
    }
  }
  return paths;
}

/**
 * Removes a linked git worktree directory using per-invocation `-c core.longpaths=true` on Windows,
 * and falls back to Windows extended-length (`\\?\`) `fs.rmSync` + `git worktree prune` ONLY when:
 * 1) platform is `win32` and `git worktree remove` failed with a long-path/handle error,
 * 2) target is registered in fresh `git worktree list --porcelain` as a linked worktree (NEVER primary),
 * 3) target realpath is strictly inside `<repo>-worktrees` (case-insensitive on Windows, never equal to siblingBase),
 * 4) fresh TOCTOU `lstatSync` confirms target is a real directory and NOT a symlink/junction,
 * 5) target is clean (or `force: true`) and neither `projectRoot` nor `process.cwd()` is inside target.
 */
function removeWorktreeDirSafely(
  repoRoot: string,
  projectRoot: string,
  worktreePath: string,
  options: { force: boolean }
): { ok: boolean; error?: string } {
  const siblingBase = getExpectedWorktreeSiblingBase(repoRoot);
  if (isSymlinkPathSync(worktreePath)) {
    return {
      ok: false,
      error: `Refusing to remove symlink/junction worktree path "${worktreePath}".`
    };
  }
  const registered = listRegisteredGitWorktreePaths(repoRoot);
  const matchedRegistered = registered.find((wtPath) => isSamePathOs(wtPath, worktreePath));
  if (!matchedRegistered || isSamePathOs(matchedRegistered, repoRoot)) {
    return {
      ok: false,
      error: `Refusing to remove unregistered or primary worktree path "${worktreePath}".`
    };
  }

  const args = options.force
    ? ['worktree', 'remove', '--force', worktreePath]
    : ['worktree', 'remove', worktreePath];
  const rmRes = spawnSync('git', gitArgsWithLongPaths(args), {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  if (rmRes.status === 0) {
    return { ok: true };
  }
  const rawErr = (rmRes.stderr || rmRes.stdout || `exit ${rmRes.status}`).trim();

  if (process.platform === 'win32' && WIN_LONGPATH_OR_LOCK_ERROR_RE.test(rawErr)) {
    // Re-verify all 5 hard guards immediately before extended-path fs.rmSync (TOCTOU defense)
    try {
      const freshRegistered = listRegisteredGitWorktreePaths(repoRoot);
      const isLinked = freshRegistered.some(
        (wtPath) => isSamePathOs(wtPath, worktreePath) && !isSamePathOs(wtPath, repoRoot)
      );
      const inSiblingBase =
        isPathInsideDir(worktreePath, siblingBase) && !isSamePathOs(worktreePath, siblingBase);
      const lst = fs.lstatSync(worktreePath);
      const isRealDir = lst.isDirectory() && !lst.isSymbolicLink();
      const outsideCwd =
        !isPathInsideDir(projectRoot, worktreePath) && !isPathInsideDir(process.cwd(), worktreePath);
      const cleanOk = options.force || (() => {
        const st = getGitDirtyFilesStrict(worktreePath);
        return st.ok && st.files.length === 0;
      })();

      if (isLinked && inSiblingBase && isRealDir && outsideCwd && cleanOk) {
        const resolvedAbs = path.resolve(worktreePath);
        const extPath = resolvedAbs.startsWith('\\\\?\\') ? resolvedAbs : `\\\\?\\${resolvedAbs}`;
        fs.rmSync(extPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        spawnSync('git', gitArgsWithLongPaths(['worktree', 'prune']), {
          cwd: repoRoot,
          stdio: 'ignore'
        });
        if (!fs.existsSync(worktreePath)) {
          return { ok: true };
        }
      }
    } catch {
      // Fall through to returning original git error
    }
  }

  return { ok: false, error: rawErr };
}

function getGitDirtyFilesStrict(cwd: string): { ok: boolean; files: string[]; error?: string } {
  const res = spawnSync(
    'git',
    gitArgsWithLongPaths(['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z']),
    {
      cwd,
      encoding: 'utf8'
    }
  );
  if (res.status !== 0) {
    return {
      ok: false,
      files: [],
      error: (res.stderr || res.stdout || `exit ${res.status}`).trim()
    };
  }
  const tokens = (res.stdout ?? '').split('\0');
  const files: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const p1 = token.slice(3);
    if (p1) files.push(toPosixPath(p1));
    if (xy.includes('R') || xy.includes('C')) {
      const p2 = tokens[i + 1];
      if (p2) {
        files.push(toPosixPath(p2));
        i++;
      }
    }
  }
  return { ok: true, files: Array.from(new Set(files)).sort() };
}

function getBranchCommittedDiffFilesStrict(
  cwd: string,
  baseRef: string,
  headRef = 'HEAD'
): { ok: boolean; files: string[]; error?: string } {
  const res = spawnSync(
    'git',
    [
      '-c',
      'core.quotepath=false',
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      `${baseRef}...${headRef}`
    ],
    {
      cwd,
      encoding: 'utf8'
    }
  );
  if (res.status !== 0) {
    return {
      ok: false,
      files: [],
      error: (res.stderr || res.stdout || `exit ${res.status}`).trim()
    };
  }
  const files = (res.stdout ?? '')
    .split('\0')
    .filter(Boolean)
    .map((p) => toPosixPath(p));
  return { ok: true, files: Array.from(new Set(files)).sort() };
}

function getCurrentBranch(cwd: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    return 'HEAD';
  }
}

export function createChangeWorktree(
  projectRoot: string,
  changeId: string,
  options: {
    slice?: string;
    touchGlobs?: string[];
  } = {}
): CreateWorktreeResult {
  if (!isSafeWorktreeToken(changeId)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Invalid change ID "${changeId}" for worktree creation.`
    );
  }
  const slice = options.slice?.trim() || undefined;
  if (slice && !isSafeWorktreeToken(slice)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Invalid worktree slice name "${slice}". Use alphanumeric characters, hyphens, and underscores only (no path traversal).`
    );
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const repoRoot = resolveGitTopLevel(projectRoot);
  const meta = readChangeMetadata(changeDir, changeId);
  const requestedGlobs = Array.from(
    new Set((options.touchGlobs ?? []).map(normalizeGlob).filter(Boolean))
  );
  const effectiveTouchGlobs = slice
    ? requestedGlobs
    : Array.from(new Set([...(meta.touchGlobs ?? []).map(normalizeGlob), ...requestedGlobs].filter(Boolean)));

  const tasksPath = path.join(changeDir, 'tasks.md');
  if (fs.existsSync(tasksPath)) {
    const taskSliceConflicts = findTaskSliceConflicts(
      parseTaskFileSlices(fs.readFileSync(tasksPath, 'utf8'))
    );
    if (taskSliceConflicts.length > 0) {
      const detail = taskSliceConflicts.map((c) => c.reason).join('; ');
      throw new SpecRuleError(
        'WORKTREE_WRITE_SET_CONFLICT',
        `WORKTREE_WRITE_SET_CONFLICT: ${detail}`
      );
    }
  }

  const conflicts = [
    ...checkChangeTouchGlobsConflict(projectRoot, changeId, effectiveTouchGlobs),
    ...(slice ? checkSameChangeSliceTouchConflict(meta, slice, effectiveTouchGlobs) : [])
  ];
  if (conflicts.length > 0) {
    const detail = conflicts
      .map((c) => `"${c.globA}" overlaps active change "${c.otherChangeId}" ("${c.globB}")`)
      .join('; ');
    throw new SpecRuleError(
      'WORKTREE_WRITE_SET_CONFLICT',
      `WORKTREE_WRITE_SET_CONFLICT: ${detail}`
    );
  }

  const slug = slice ? `${changeId}-${slice}` : changeId;
  const branch = `specrule/${slug}`;
  const siblingBase = path.join(path.dirname(repoRoot), `${path.basename(repoRoot)}-worktrees`);
  const worktreePath = path.resolve(siblingBase, slug);

  // Verify sibling worktree path never escapes siblingBase
  const relFromBase = path.relative(siblingBase, worktreePath);
  if (relFromBase.startsWith('..') || path.isAbsolute(relFromBase)) {
    throw new SpecRuleError('WORKTREE_ERROR', `Refusing unsafe worktree path "${worktreePath}".`);
  }

  if (fs.existsSync(worktreePath)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Worktree directory already exists at "${worktreePath}". Remove it first or choose a different --slice.`
    );
  }

  const baseSha = getHeadSha(repoRoot);
  fs.mkdirSync(siblingBase, { recursive: true });
  const addRes = spawnSync(
    'git',
    gitArgsWithLongPaths(['worktree', 'add', '-b', branch, worktreePath]),
    {
      cwd: repoRoot,
      encoding: 'utf8'
    }
  );
  if (addRes.status !== 0) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `git worktree add failed: ${(addRes.stderr || addRes.stdout || '').trim()}`
    );
  }

  // On Windows, if the newly created linked worktree's paths actually trigger MAX_PATH (248/260)
  // under plain `git status` (note: Git for Windows falsely reports ` M <long-path>` with exit 0!)
  // and repo-local `core.longpaths` is unset, enable it repo-locally (NEVER mutating global ~/.gitconfig)
  // so subsequent user/agent `git status`/`git add`/`git commit` inside the worktree works reliably.
  if (process.platform === 'win32') {
    const localLongPaths = spawnSync('git', ['config', '--local', '--get', 'core.longpaths'], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    if (localLongPaths.status !== 0) {
      const probeStatus = spawnSync('git', ['status', '--porcelain', '-uall'], {
        cwd: worktreePath,
        encoding: 'utf8'
      });
      const probeOut = `${probeStatus.stdout ?? ''}\n${probeStatus.stderr ?? ''}`;
      const hasMaxPathRisk =
        probeStatus.status !== 0 ||
        Boolean((probeStatus.stdout ?? '').trim()) ||
        /Filename too long|ENAMETOOLONG/i.test(probeOut) ||
        (() => {
          const lsRes = spawnSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' });
          if (lsRes.status !== 0) return false;
          const baseLen = path.resolve(worktreePath).length + 1;
          return (lsRes.stdout ?? '').split('\0').some((rel) => rel && baseLen + rel.length >= 248);
        })();
      if (hasMaxPathRisk) {
        spawnSync('git', ['config', '--local', 'core.longpaths', 'true'], {
          cwd: repoRoot,
          stdio: 'ignore'
        });
      }
    }
  }

  // Persist a lightweight ownership pointer inside the linked worktree's private git admin dir
  // (auto-cleaned by `git worktree remove`, zero working-tree/git-status impact) for BOTH slice
  // and primary linked worktrees so detached-HEAD & prefix-collision ownership checks are exact.
  try {
    const linkedGitDir = resolveGitDir(worktreePath);
    writeFileAtomically(
      path.join(linkedGitDir, 'specrule-slice.json'),
      `${JSON.stringify({ changeId, ...(slice ? { slice } : {}), branch, primaryRepoRoot: repoRoot, worktree: worktreePath }, null, 2)}\n`
    );
  } catch {
    // Best-effort metadata pointer
  }

  if (slice) {
    const sliceRec: WorktreeSliceRecord = {
      worktree: worktreePath,
      branch,
      ...(baseSha ? { baseSha } : {}),
      ...(effectiveTouchGlobs.length > 0 ? { touchGlobs: effectiveTouchGlobs } : {})
    };
    meta.worktreeSlices = {
      ...(meta.worktreeSlices ?? {}),
      [slice]: sliceRec
    };
  } else {
    meta.worktree = worktreePath;
    meta.branch = branch;
    if (baseSha && !meta.baseSha) meta.baseSha = baseSha;
    if (effectiveTouchGlobs.length > 0) {
      meta.touchGlobs = effectiveTouchGlobs;
    }
  }
  const prunedSlices = pruneDeadWorktreeSlices(repoRoot, meta.worktreeSlices);
  if (prunedSlices) {
    meta.worktreeSlices = prunedSlices;
  } else {
    delete meta.worktreeSlices;
  }
  meta.updatedAt = new Date().toISOString();
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(meta, { indent: 2 })
  );

  return {
    changeId,
    ...(slice ? { slice } : {}),
    worktreePath,
    branch,
    ...(baseSha ? { baseSha } : {}),
    touchGlobs: effectiveTouchGlobs
  };
}

export function listChangeWorktrees(
  projectRoot: string,
  options: { slice?: string; skipDirtyCheck?: boolean } = {}
): GitWorktreeEntry[] {
  const filterSlice = options.slice?.trim() || undefined;
  if (filterSlice && !isSafeWorktreeToken(filterSlice)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Invalid worktree slice name "${filterSlice}".`
    );
  }

  const repoRoot = resolveGitTopLevel(projectRoot);
  const res = spawnSync('git', ['-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain'], {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  if (res.status !== 0) {
    throw new SpecRuleError('WORKTREE_ERROR', `git worktree list failed: ${res.stderr.trim()}`);
  }

  const byBranch = new Map<
    string,
    { changeId: string; slice?: string; touchGlobs?: string[] }
  >();
  const changesDir = getChangesDir(projectRoot);
  if (fs.existsSync(changesDir)) {
    for (const entry of fs.readdirSync(changesDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'archive' || entry.name === 'abandoned') continue;
      const meta = readChangeMetadata(getChangeDir(projectRoot, entry.name), entry.name);
      if (meta.branch) {
        byBranch.set(meta.branch, { changeId: entry.name, touchGlobs: meta.touchGlobs });
      }
      if (meta.worktreeSlices) {
        for (const [sliceName, rec] of Object.entries(meta.worktreeSlices)) {
          byBranch.set(rec.branch, {
            changeId: entry.name,
            slice: sliceName,
            touchGlobs: rec.touchGlobs ?? meta.touchGlobs
          });
        }
      }
    }
  }

  const results: GitWorktreeEntry[] = [];
  let cur: GitWorktreeEntry | null = null;
  for (const rawLine of (res.stdout ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      if (cur) {
        results.push(cur);
        cur = null;
      }
      continue;
    }
    if (line.startsWith('worktree ')) {
      cur = { worktreePath: path.resolve(line.slice('worktree '.length).trim()) };
    } else if (cur && line.startsWith('HEAD ')) {
      cur.head = line.slice('HEAD '.length).trim();
    } else if (cur && line.startsWith('branch ')) {
      const ref = line.slice('branch '.length).trim();
      const shortBranch = ref.replace(/^refs\/heads\//, '');
      cur.branch = shortBranch;
      const linked = byBranch.get(shortBranch);
      if (linked) {
        cur.changeId = linked.changeId;
        if (linked.slice) cur.slice = linked.slice;
        cur.touchGlobs = linked.touchGlobs;
      }
    }
  }
  if (cur) results.push(cur);

  const filtered = filterSlice ? results.filter((wt) => wt.slice === filterSlice) : results;
  if (!options.skipDirtyCheck) {
    for (const wt of filtered) {
      if (fs.existsSync(wt.worktreePath)) {
        const dirtyRes = getGitDirtyFilesStrict(wt.worktreePath);
        wt.dirty = dirtyRes.ok ? dirtyRes.files.length > 0 : true;
      }
    }
  }
  return filtered;
}

export function getChangeWorktreeStatus(
  projectRoot: string,
  changeId: string,
  options: { slice?: string } = {}
): WorktreeStatusResult {
  const slice = options.slice?.trim() || undefined;
  if (slice && !isSafeWorktreeToken(slice)) {
    throw new SpecRuleError('WORKTREE_ERROR', `Invalid worktree slice name "${slice}".`);
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }
  const meta = readChangeMetadata(changeDir, changeId);
  if (!slice && !meta.worktree && meta.worktreeSlices && Object.keys(meta.worktreeSlices).length > 0) {
    const sliceNames = Object.keys(meta.worktreeSlices).sort();
    const sliceStatuses = sliceNames.map((s) =>
      getChangeWorktreeStatus(projectRoot, changeId, { slice: s })
    );
    const aggChanged = Array.from(new Set(sliceStatuses.flatMap((s) => s.changedFiles))).sort();
    const aggTouch = Array.from(new Set(sliceStatuses.flatMap((s) => s.touchGlobs)));
    const aggOob = Array.from(new Set(sliceStatuses.flatMap((s) => s.outOfBoundsFiles))).sort();
    const tasksPath = path.join(changeDir, 'tasks.md');
    const sliceConflicts = fs.existsSync(tasksPath)
      ? findTaskSliceConflicts(parseTaskFileSlices(fs.readFileSync(tasksPath, 'utf8')))
      : [];
    const crossChangeConflicts = sliceStatuses.flatMap((s) => s.crossChangeConflicts);
    return {
      changeId,
      worktreePath: null,
      branch: null,
      exists: sliceStatuses.some((s) => s.exists),
      dirty: sliceStatuses.some((s) => s.dirty),
      changedFiles: aggChanged,
      touchGlobs: aggTouch,
      outOfBoundsFiles: aggOob,
      sliceConflicts,
      crossChangeConflicts,
      slices: sliceStatuses
    };
  }
  const sliceRec = slice ? meta.worktreeSlices?.[slice] : undefined;
  const worktreePath = slice ? (sliceRec?.worktree ?? null) : (meta.worktree ?? null);
  const branch = slice ? (sliceRec?.branch ?? null) : (meta.branch ?? null);
  const baseSha = slice ? sliceRec?.baseSha : meta.baseSha;
  const rawTouchGlobs = slice
    ? (sliceRec?.touchGlobs ?? meta.touchGlobs ?? [])
    : (meta.touchGlobs ?? []);
  const touchGlobs = rawTouchGlobs.map(normalizeGlob).filter(Boolean);
  const exists = Boolean(worktreePath && fs.existsSync(worktreePath));

  let dirty = false;
  let changedFiles: string[] = [];
  const mainBranch = getCurrentBranch(projectRoot);
  const diffBase =
    baseSha || (mainBranch && mainBranch !== 'HEAD' ? mainBranch : getHeadSha(projectRoot));

  if (exists && worktreePath) {
    const dirtyRes = getGitDirtyFilesStrict(worktreePath);
    if (!dirtyRes.ok) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Failed to inspect worktree git status for "${changeId}": ${dirtyRes.error}`
      );
    }
    dirty = dirtyRes.files.length > 0;

    let committedFiles: string[] = [];
    if (diffBase) {
      const diffRes = getBranchCommittedDiffFilesStrict(worktreePath, diffBase, 'HEAD');
      if (!diffRes.ok) {
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Failed to compute worktree diff against "${diffBase}" for "${changeId}": ${diffRes.error}`
        );
      }
      committedFiles = diffRes.files;
      if (branch && isSafeBranchRef(branch) && localBranchExists(worktreePath, branch)) {
        const branchDiff = getBranchCommittedDiffFilesStrict(worktreePath, diffBase, branch);
        if (!branchDiff.ok) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Failed to compute branch diff "${branch}" against "${diffBase}" for "${changeId}": ${branchDiff.error}`
          );
        }
        committedFiles = [...committedFiles, ...branchDiff.files];
      }
    }
    changedFiles = Array.from(new Set([...dirtyRes.files, ...committedFiles])).sort();
  } else if (branch && isSafeBranchRef(branch)) {
    const repoRoot = resolveGitTopLevel(projectRoot);
    if (localBranchExists(repoRoot, branch) && diffBase) {
      const diffRes = getBranchCommittedDiffFilesStrict(repoRoot, diffBase, branch);
      if (!diffRes.ok) {
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Failed to compute branch diff "${branch}" against "${diffBase}" for "${changeId}": ${diffRes.error}`
        );
      }
      changedFiles = diffRes.files;
    }
  }

  const gitCtx = resolveGitProjectContext(projectRoot);
  const ownChangePrefix = `specrule/changes/${changeId}/`.toLowerCase();
  const displayChangedFiles = Array.from(
    new Set(changedFiles.map((f) => toProjectRelPath(f, gitCtx.relPrefix) ?? f))
  ).sort();
  const outOfBoundsFiles =
    touchGlobs.length > 0
      ? Array.from(
          new Set(
            changedFiles
              .filter((f) => {
                const projectRel = toProjectRelPath(f, gitCtx.relPrefix);
                if (projectRel && projectRel.toLowerCase().startsWith(ownChangePrefix)) {
                  return false;
                }
                return !touchGlobs.some((glob) => {
                  const normGlob = normalizeGlob(glob);
                  if (!normGlob) return false;
                  if (projectRel !== null) {
                    return matchesSimpleGlob(projectRel, normGlob) || matchesSimpleGlob(f, normGlob);
                  }
                  // Sibling/outside-package path in Monorepo: never let leading wildcards (`**/...`, `*...`)
                  // from a subproject-scoped glob silently authorize edits outside projectRoot.
                  if (/^[*?]/.test(normGlob)) return false;
                  return matchesSimpleGlob(f, normGlob);
                });
              })
              .map((f) => toProjectRelPath(f, gitCtx.relPrefix) ?? f)
          )
        ).sort()
      : [];

  const tasksPath = path.join(changeDir, 'tasks.md');
  const sliceConflicts = fs.existsSync(tasksPath)
    ? findTaskSliceConflicts(parseTaskFileSlices(fs.readFileSync(tasksPath, 'utf8')))
    : [];
  const crossChangeConflicts = [
    ...checkChangeTouchGlobsConflict(projectRoot, changeId, touchGlobs),
    ...(slice ? checkSameChangeSliceTouchConflict(meta, slice, touchGlobs) : [])
  ];

  return {
    changeId,
    ...(slice ? { slice } : {}),
    worktreePath,
    branch,
    exists,
    dirty,
    changedFiles: displayChangedFiles,
    touchGlobs,
    outOfBoundsFiles,
    sliceConflicts,
    crossChangeConflicts
  };
}

export function mergeChangeWorktree(
  projectRoot: string,
  changeId: string,
  options: { slice?: string; clean?: boolean } = {}
): MergeWorktreeResult {
  const slice = options.slice?.trim() || undefined;
  const repoRoot = resolveGitTopLevel(projectRoot);
  const status = getChangeWorktreeStatus(projectRoot, changeId, { slice });
  if (!status.branch) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      slice
        ? `Change "${changeId}" slice "${slice}" has no recorded worktree branch to merge.`
        : `Change "${changeId}" has no recorded worktree branch to merge.`
    );
  }
  if (!isSafeBranchRef(status.branch)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Refusing unsafe worktree branch name "${status.branch}".`
    );
  }
  if (status.exists && status.dirty) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Worktree for "${changeId}" (${status.worktreePath}) has uncommitted changes. Commit or stash them before merging.`
    );
  }
  if (status.outOfBoundsFiles.length > 0) {
    throw new SpecRuleError(
      'WORKTREE_WRITE_SET_CONFLICT',
      `WORKTREE_WRITE_SET_CONFLICT: Worktree "${changeId}" modified file(s) outside declared touchGlobs: ${status.outOfBoundsFiles.join(', ')}`
    );
  }

  // Primary worktree safety pre-checks (never destroy an in-progress user merge or dirty state)
  const gitDir = resolveGitDir(repoRoot);
  const mergeHeadPath = path.join(gitDir, 'MERGE_HEAD');
  if (fs.existsSync(mergeHeadPath)) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      'Primary worktree already has an in-progress merge (MERGE_HEAD exists). Resolve or abort it before merging a SpecRule worktree.'
    );
  }
  if (getCurrentBranch(repoRoot) === 'HEAD') {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      'Primary worktree is in detached HEAD state. Check out a target branch before merging.'
    );
  }
  const primaryDirty = getGitDirtyFilesStrict(repoRoot);
  if (!primaryDirty.ok) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Failed to inspect primary worktree status: ${primaryDirty.error}`
    );
  }
  const gitCtx = resolveGitProjectContext(projectRoot);
  const specrulePrefix = gitCtx.relPrefix ? `${gitCtx.relPrefix}specrule/` : 'specrule/';
  const blockingPrimaryDirty = primaryDirty.files.filter(
    (f) => !isUnderDirPrefix(f, specrulePrefix)
  );
  if (blockingPrimaryDirty.length > 0) {
    const sampleFile = blockingPrimaryDirty[0]!;
    const quotedSample = /[\s"'`$]/.test(sampleFile)
      ? `"${sampleFile.replace(/"/g, '\\"')}"`
      : sampleFile;
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Primary worktree has uncommitted changes (${blockingPrimaryDirty.slice(0, 5).join(', ')}). Commit them or stash tracked files via \`git stash push -- ${quotedSample}\` before merging (avoid \`git stash -u\`, which also stashes specrule/ metadata).`
    );
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  const preMergeMeta = readChangeMetadata(changeDir, changeId);
  const preMergeSha = getHeadSha(repoRoot);

  const alreadyMergedIntoHead = isBranchMergedIntoHead(repoRoot, status.branch);
  if (!alreadyMergedIntoHead) {
    const mergeMsg = slice
      ? `Merge specrule change ${changeId} (slice ${slice})`
      : `Merge specrule change ${changeId}`;
    const mergeRes = spawnSync(
      'git',
      gitArgsWithLongPaths(['merge', '--no-ff', status.branch, '-m', mergeMsg]),
      {
        cwd: repoRoot,
        encoding: 'utf8'
      }
    );
    if (mergeRes.status !== 0) {
      // Only abort if THIS merge call created MERGE_HEAD
      if (fs.existsSync(mergeHeadPath)) {
        spawnSync('git', gitArgsWithLongPaths(['merge', '--abort']), {
          cwd: repoRoot,
          stdio: 'ignore'
        });
      }
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Merge conflict while merging "${status.branch}" into current branch (aborted cleanly to keep primary worktree safe): ${(mergeRes.stderr || mergeRes.stdout || '').trim()}`
      );
    }
  }

  const postMergeSha = getHeadSha(repoRoot);
  const now = new Date().toISOString();
  const snapshotFiles =
    preMergeSha && postMergeSha && preMergeSha !== postMergeSha
      ? collectMergeSnapshotFiles(repoRoot, preMergeSha, postMergeSha)
      : [];
  const newMergedCommit: MergedCommitRecord | undefined =
    preMergeSha && postMergeSha && preMergeSha !== postMergeSha
      ? {
          baseSha: normalizeCommitSha(preMergeSha),
          mergeSha: normalizeCommitSha(postMergeSha),
          branch: status.branch,
          ...(slice ? { slice } : {}),
          mergedAt: now,
          ...(snapshotFiles.length > 0 ? { files: snapshotFiles } : {})
        }
      : undefined;

  let cleaned = false;
  if (options.clean) {
    if (status.worktreePath && fs.existsSync(status.worktreePath)) {
      const rmOutcome = removeWorktreeDirSafely(repoRoot, projectRoot, status.worktreePath, {
        force: false
      });
      if (!rmOutcome.ok) {
        // Persist completed merge commit on top of authoritative preMergeMeta before throwing
        const errMeta: ChangeMetadata = {
          ...preMergeMeta,
          mergedCommits: mergeMergedCommitLists(preMergeMeta.mergedCommits, undefined, newMergedCommit),
          updatedAt: now
        };
        writeFileAtomically(
          path.join(changeDir, CHANGE_META_FILE),
          YAML.stringify(errMeta, { indent: 2 })
        );
        const retryCmd = `specrule worktree merge ${changeId}${slice ? ` --slice ${slice}` : ''} --clean`;
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Merged "${status.branch}", but failed to remove worktree "${status.worktreePath}": ${rmOutcome.error}. Re-run \`${retryCmd}\` or \`specrule worktree remove ${changeId}${slice ? ` --slice ${slice}` : ''}\` to finish cleanup.`
        );
      }
      cleaned = true;
    } else if (status.worktreePath && !fs.existsSync(status.worktreePath)) {
      spawnSync('git', gitArgsWithLongPaths(['worktree', 'prune']), {
        cwd: repoRoot,
        stdio: 'ignore'
      });
      cleaned = true;
    }
    if (localBranchExists(repoRoot, status.branch)) {
      spawnSync('git', ['branch', '-d', '--', status.branch], { cwd: repoRoot, stdio: 'ignore' });
    }
  }

  // Reconcile metadata using authoritative primary-branch `preMergeMeta` as base so an outdated or
  // missing `.specrule.yaml` inside the merged worktree branch can never clobber review/probe/verified state.
  let postMergeMeta: ChangeMetadata | null = null;
  try {
    if (fs.existsSync(path.join(changeDir, CHANGE_META_FILE))) {
      postMergeMeta = readChangeMetadata(changeDir, changeId);
    }
  } catch {
    postMergeMeta = null;
  }

  const reconciledMeta: ChangeMetadata = {
    ...preMergeMeta,
    mergedCommits: mergeMergedCommitLists(
      preMergeMeta.mergedCommits,
      postMergeMeta?.mergedCommits,
      newMergedCommit
    )
  };
  if (postMergeMeta?.redEvidence) {
    if (
      !reconciledMeta.redEvidence ||
      postMergeMeta.redEvidence.recordedAt > reconciledMeta.redEvidence.recordedAt
    ) {
      reconciledMeta.redEvidence = postMergeMeta.redEvidence;
    }
  }
  const mergedTouchGlobs = Array.from(
    new Set([...(preMergeMeta.touchGlobs ?? []), ...(postMergeMeta?.touchGlobs ?? [])])
  );
  if (mergedTouchGlobs.length > 0) {
    reconciledMeta.touchGlobs = mergedTouchGlobs;
  }

  const combinedSlices: Record<string, WorktreeSliceRecord> = {
    ...(postMergeMeta?.worktreeSlices ?? {}),
    ...(preMergeMeta.worktreeSlices ?? {})
  };
  if (options.clean && slice) {
    delete combinedSlices[slice];
  }
  const prunedSlices = pruneDeadWorktreeSlices(repoRoot, combinedSlices);
  if (prunedSlices) {
    reconciledMeta.worktreeSlices = prunedSlices;
  } else {
    delete reconciledMeta.worktreeSlices;
  }

  if (options.clean && !slice) {
    delete reconciledMeta.worktree;
    delete reconciledMeta.branch;
  }
  reconciledMeta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(reconciledMeta, { indent: 2 })
  );

  return {
    changeId,
    ...(slice ? { slice } : {}),
    branch: status.branch,
    merged: true,
    cleaned
  };
}

function canonicalPathSafe(p: string): string {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const t = canonicalPathSafe(targetPath);
  const b = canonicalPathSafe(baseDir);
  const cmpT = process.platform === 'win32' || process.platform === 'darwin' ? t.toLowerCase() : t;
  const cmpB = process.platform === 'win32' || process.platform === 'darwin' ? b.toLowerCase() : b;
  if (cmpT === cmpB) return true;
  return cmpB.endsWith(path.sep) ? cmpT.startsWith(cmpB) : cmpT.startsWith(cmpB + path.sep);
}

function resolveMetaWorktreePath(repoRoot: string, rawPath?: string | null): string | null {
  const trimmed = (rawPath ?? '').trim();
  if (!trimmed || trimmed === '.' || trimmed === './') return null;
  return path.resolve(repoRoot, trimmed);
}

function isCommitMergedIntoHead(repoRoot: string, refOrSha: string): boolean {
  const res = spawnSync('git', ['merge-base', '--is-ancestor', refOrSha, 'HEAD'], {
    cwd: repoRoot,
    stdio: 'ignore'
  });
  return res.status === 0;
}

function isBranchMergedIntoHead(repoRoot: string, branch: string): boolean {
  if (!isSafeBranchRef(branch) || !localBranchExists(repoRoot, branch)) return true;
  return isCommitMergedIntoHead(repoRoot, branch);
}

interface WorktreeAdminMarker {
  changeId?: string;
  slice?: string;
  branch?: string;
  primaryRepoRoot?: string;
  worktree?: string;
}

function readWorktreeAdminMarker(worktreePath: string): WorktreeAdminMarker | null {
  if (!worktreePath || !fs.existsSync(worktreePath)) return null;
  try {
    let gitDir: string | null = null;
    const dotGitPath = path.join(worktreePath, '.git');
    try {
      const st = fs.lstatSync(dotGitPath);
      if (st.isFile()) {
        const raw = fs.readFileSync(dotGitPath, 'utf8');
        const m = raw.match(/^gitdir:\s*(.+)$/m);
        if (m?.[1]) {
          gitDir = path.resolve(worktreePath, m[1].trim());
        }
      } else if (st.isDirectory()) {
        gitDir = dotGitPath;
      }
    } catch {
      // Fall back to git rev-parse
    }
    if (!gitDir) {
      gitDir = resolveGitDir(worktreePath);
    }
    const markerPath = path.join(gitDir, 'specrule-slice.json');
    if (!fs.existsSync(markerPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as WorktreeAdminMarker;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

interface ChangeOwnershipIndex {
  foreignChangeIds: Set<string>;
  foreignBranches: Set<string>;
}

function buildChangeOwnershipIndex(projectRoot: string, changeId: string): ChangeOwnershipIndex {
  const foreignChangeIds = new Set<string>();
  const foreignBranches = new Set<string>();
  const changesDir = getChangesDir(projectRoot);
  if (!fs.existsSync(changesDir)) {
    return { foreignChangeIds, foreignBranches };
  }

  for (const entry of fs.readdirSync(changesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'archive' || entry.name === 'abandoned') {
      const subDir = path.join(changesDir, entry.name);
      try {
        for (const sub of fs.readdirSync(subDir, { withFileTypes: true })) {
          if (!sub.isDirectory()) continue;
          const subAbs = path.join(subDir, sub.name);
          // Read true authoritative `id` from `.specrule.yaml` or `abandoned.json` first so
          // duplicate-archive suffixes like `archive/2026-12-21-chg-a-2` (with `id: chg-a`) NEVER
          // falsely register as a foreign change `chg-a-2` blocking `chg-a`'s own slice `"2"`!
          let resolvedId: string | null = null;
          const metaPath = path.join(subAbs, CHANGE_META_FILE);
          if (fs.existsSync(metaPath)) {
            try {
              const parsed = YAML.parse(fs.readFileSync(metaPath, 'utf8')) as { id?: unknown };
              if (typeof parsed?.id === 'string' && parsed.id.trim()) {
                resolvedId = parsed.id.trim();
              }
            } catch {
              // Fall back below
            }
          }
          if (!resolvedId) {
            const abPath = path.join(subAbs, 'abandoned.json');
            if (fs.existsSync(abPath)) {
              try {
                const parsed = JSON.parse(fs.readFileSync(abPath, 'utf8')) as { changeId?: unknown };
                if (typeof parsed?.changeId === 'string' && parsed.changeId.trim()) {
                  resolvedId = parsed.changeId.trim();
                }
              } catch {
                // Fall back below
              }
            }
          }
          if (resolvedId) {
            if (resolvedId !== changeId) foreignChangeIds.add(resolvedId);
          } else {
            const stripped = sub.name.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-\d+$/, '');
            if (stripped && stripped !== changeId) foreignChangeIds.add(stripped);
            const rawStripped = sub.name.replace(/^\d{4}-\d{2}-\d{2}-/, '');
            if (rawStripped && rawStripped !== changeId) foreignChangeIds.add(rawStripped);
          }
        }
      } catch {
        // Ignore unreadable subdir
      }
      continue;
    }
    if (entry.name === changeId) continue;
    foreignChangeIds.add(entry.name);
    try {
      const otherMeta = readChangeMetadata(getChangeDir(projectRoot, entry.name), entry.name);
      if (otherMeta.branch) foreignBranches.add(otherMeta.branch);
      if (otherMeta.worktreeSlices) {
        for (const rec of Object.values(otherMeta.worktreeSlices)) {
          if (rec.branch) foreignBranches.add(rec.branch);
        }
      }
    } catch {
      // Ignore unreadable foreign metadata
    }
  }
  return { foreignChangeIds, foreignBranches };
}

/**
 * Authoritatively determines whether a `specrule/<...>` branch/worktree belongs to `changeId`
 * (preventing prefix collisions where independent change `chg-a-2` matches `specrule/chg-a-`!).
 */
function isBranchOwnedByChange(
  branch: string,
  worktreePath: string | null,
  changeId: string,
  ownership: ChangeOwnershipIndex
): boolean {
  // 1. Authoritative private git-admin marker inside existing linked worktree
  if (worktreePath && fs.existsSync(worktreePath)) {
    const marker = readWorktreeAdminMarker(worktreePath);
    if (marker?.changeId) {
      return marker.changeId === changeId;
    }
  }
  // 2. Claimed explicitly by another active change's metadata
  if (ownership.foreignBranches.has(branch)) {
    return false;
  }
  const exactBranch = `specrule/${changeId}`;
  if (branch === exactBranch) {
    return true;
  }
  const slicePrefix = `specrule/${changeId}-`;
  if (!branch.startsWith(slicePrefix)) {
    return false;
  }
  // 3. Longest-prefix disambiguation against all known foreign active/archived/abandoned change IDs
  const rest = branch.slice('specrule/'.length);
  if (ownership.foreignChangeIds.has(rest)) {
    return false;
  }
  for (const otherId of ownership.foreignChangeIds) {
    if (otherId.length > changeId.length && (rest === otherId || rest.startsWith(`${otherId}-`))) {
      return false;
    }
  }
  return true;
}

function getBranchHeadSha(repoRoot: string, branch: string): string | undefined {
  if (!isSafeBranchRef(branch)) return undefined;
  const res = spawnSync('git', ['rev-parse', `refs/heads/${branch}`], {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  if (res.status !== 0) return undefined;
  const sha = (res.stdout ?? '').trim();
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : undefined;
}

function listLocalBranchesByPrefix(repoRoot: string, prefix: string): string[] {
  const res = spawnSync(
    'git',
    ['for-each-ref', '--format=%(refname:short)', `refs/heads/${prefix}*`],
    {
      cwd: repoRoot,
      encoding: 'utf8'
    }
  );
  if (res.status !== 0) return [];
  return (res.stdout ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function findWorktreeCheckingOutBranch(repoRoot: string, branch: string): string | null {
  const findLive = () => {
    const entries = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
    return entries.find((wt) => wt.branch === branch) ?? null;
  };
  let match = findLive();
  if (!match) return null;
  if (!fs.existsSync(match.worktreePath)) {
    // Prune stale manually-deleted worktree registration so branch cleanup never deadlocks!
    spawnSync('git', ['worktree', 'prune'], { cwd: repoRoot, stdio: 'ignore' });
    match = findLive();
    if (!match || !fs.existsSync(match.worktreePath)) return null;
  }
  return match.worktreePath;
}

/**
 * Checks whether `projectRoot` (or current process cwd) is inside a linked worktree
 * belonging to `changeId` (handling detached HEAD and preventing prefix collisions like `chg-a` vs `chg-a-2`).
 */
export function isCurrentProjectInsideChangeWorktree(
  projectRoot: string,
  changeId: string
): { branch: string; worktreePath: string } | null {
  const checkDir = (dir: string): { branch: string; worktreePath: string } | null => {
    const res = spawnSync(
      'git',
      ['rev-parse', '--is-inside-work-tree', '--git-dir', '--git-common-dir', '--show-toplevel', '--abbrev-ref', 'HEAD'],
      { cwd: dir, encoding: 'utf8' }
    );
    if (res.status !== 0) return null;
    const lines = (res.stdout ?? '').split(/\r?\n/).map((l) => l.trim());
    if (lines[0] !== 'true') return null;
    const gitDir = canonicalPathSafe(path.resolve(dir, lines[1] ?? ''));
    const commonDir = canonicalPathSafe(path.resolve(dir, lines[2] ?? ''));
    const toplevel = canonicalPathSafe(lines[3] ?? dir);
    const curBranch = lines[4] ?? '';
    const sameDir =
      process.platform === 'win32' || process.platform === 'darwin'
        ? gitDir.toLowerCase() === commonDir.toLowerCase()
        : gitDir === commonDir;
    if (sameDir) return null; // Primary repo worktree -> allowed

    // 1. Authoritative private admin marker inside linked worktree's gitdir (works on detached HEAD & defeats prefix collision!)
    const markerPath = path.join(gitDir, 'specrule-slice.json');
    if (fs.existsSync(markerPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as WorktreeAdminMarker;
        if (parsed.changeId) {
          if (parsed.changeId === changeId) {
            return { branch: parsed.branch || curBranch || `specrule/${changeId}`, worktreePath: toplevel };
          }
          return null; // Authoritatively belongs to a different change!
        }
      } catch {
        // Ignore malformed marker
      }
    }

    // 2. Fallback to branch name disambiguated against primary repo's known foreign change IDs
    const primaryRoot = path.dirname(commonDir);
    const ownership = buildChangeOwnershipIndex(primaryRoot, changeId);
    if (curBranch && isBranchOwnedByChange(curBranch, toplevel, changeId, ownership)) {
      return { branch: curBranch, worktreePath: toplevel };
    }
    return null;
  };

  return checkDir(projectRoot) ?? checkDir(process.cwd());
}

/**
 * Inspects ALL active worktrees & branches (main change worktree + every registered,
 * detached-HEAD, or git-listed slice worktree) strictly owned by `changeId`, reporting dirty
 * (incl. untracked), unmerged status (checking BOTH branch ref AND actual worktree HEAD for
 * detached-HEAD commits), accurate HEAD SHA, and self-cwd presence.
 */
export function inspectChangeActiveWorktrees(
  projectRoot: string,
  changeId: string
): ActiveWorktreeInspection[] {
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) return [];

  const repoRoot = gitCtx.repoRoot;
  const changeDir = getChangeDir(projectRoot, changeId);
  const meta = fs.existsSync(changeDir) ? readChangeMetadata(changeDir, changeId) : null;
  const ownership = buildChangeOwnershipIndex(projectRoot, changeId);
  const gitWorktrees = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
  const wtByBranch = new Map<string, GitWorktreeEntry>();
  for (const wt of gitWorktrees) {
    if (wt.branch) wtByBranch.set(wt.branch, wt);
  }

  const seenKeys = new Set<string>();
  const rawTargets: Array<{ slice?: string; worktreePath: string | null; branch: string | null }> = [];
  const addTarget = (slice: string | undefined, worktreePath: string | null, branch: string | null) => {
    const key = `${slice ?? ''}::${branch ?? ''}::${worktreePath ? canonicalPathSafe(worktreePath).toLowerCase() : ''}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    rawTargets.push({ slice, worktreePath, branch });
  };

  // 1. Metadata primary worktree / branch
  if (meta?.worktree || meta?.branch) {
    const br = meta.branch ?? null;
    const wtPath = meta.worktree ?? (br ? (wtByBranch.get(br)?.worktreePath ?? null) : null);
    const dirExists = Boolean(wtPath && fs.existsSync(wtPath));
    const branchExists = Boolean(br && localBranchExists(repoRoot, br));
    if (dirExists || branchExists) {
      addTarget(undefined, wtPath, br);
    }
  }

  // 2. Metadata pruned slices
  const prunedSlices = pruneDeadWorktreeSlices(repoRoot, meta?.worktreeSlices);
  if (prunedSlices) {
    for (const sliceName of Object.keys(prunedSlices).sort()) {
      const rec = prunedSlices[sliceName]!;
      const br = rec.branch || `specrule/${changeId}-${sliceName}`;
      const wtPath = rec.worktree || wtByBranch.get(br)?.worktreePath || null;
      addTarget(sliceName, wtPath, br);
    }
  }

  // 3. Any additional live git worktrees owned by `changeId` (incl. unregistered orphans & detached HEAD!)
  const exactBranch = `specrule/${changeId}`;
  const slicePrefix = `specrule/${changeId}-`;
  const hasMatchingTarget = (wtPath: string, br?: string) => {
    const wtCanon = canonicalPathSafe(wtPath).toLowerCase();
    return rawTargets.some(
      (t) =>
        (br && t.branch === br) ||
        (t.worktreePath && canonicalPathSafe(t.worktreePath).toLowerCase() === wtCanon)
    );
  };
  for (const wt of gitWorktrees) {
    if (wt.branch) {
      if (!isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)) continue;
      if (hasMatchingTarget(wt.worktreePath, wt.branch)) continue;
      if (wt.branch === exactBranch) {
        addTarget(undefined, wt.worktreePath, wt.branch);
      } else if (wt.branch.startsWith(slicePrefix)) {
        const derivedSlice = wt.branch.slice(slicePrefix.length);
        if (isSafeWorktreeToken(derivedSlice)) {
          addTarget(derivedSlice, wt.worktreePath, wt.branch);
        }
      }
    } else if (fs.existsSync(wt.worktreePath)) {
      // Detached HEAD worktree -> check private admin marker
      const marker = readWorktreeAdminMarker(wt.worktreePath);
      if (marker?.changeId === changeId && !hasMatchingTarget(wt.worktreePath, marker.branch)) {
        addTarget(marker.slice, wt.worktreePath, marker.branch ?? null);
      }
    }
  }

  // 4. Any orphaned local branches owned by `changeId` with no worktree dir and missing metadata
  const candidateOrphanBranches = [
    ...(localBranchExists(repoRoot, exactBranch) ? [exactBranch] : []),
    ...listLocalBranchesByPrefix(repoRoot, slicePrefix)
  ];
  for (const br of candidateOrphanBranches) {
    if (!isBranchOwnedByChange(br, null, changeId, ownership)) continue;
    if (rawTargets.some((t) => t.branch === br)) continue;
    if (br === exactBranch) {
      addTarget(undefined, null, br);
    } else if (br.startsWith(slicePrefix)) {
      const derivedSlice = br.slice(slicePrefix.length);
      if (isSafeWorktreeToken(derivedSlice)) {
        addTarget(derivedSlice, null, br);
      }
    }
  }

  const inspections: ActiveWorktreeInspection[] = [];
  for (const t of rawTargets) {
    const dirExists = Boolean(t.worktreePath && fs.existsSync(t.worktreePath));
    const branchExists = Boolean(t.branch && localBranchExists(repoRoot, t.branch));
    if (!dirExists && !branchExists) continue;

    let dirty = false;
    let dirtyCount = 0;
    if (dirExists && t.worktreePath) {
      const dirtyRes = getGitDirtyFilesStrict(t.worktreePath);
      dirty = !dirtyRes.ok || dirtyRes.files.length > 0;
      dirtyCount = dirtyRes.ok ? dirtyRes.files.length : 1;
    }

    const wtHeadSha = dirExists && t.worktreePath ? getHeadSha(t.worktreePath) : undefined;
    const branchHeadSha = branchExists && t.branch ? getBranchHeadSha(repoRoot, t.branch) : undefined;
    const branchUnmerged = branchExists && t.branch ? !isBranchMergedIntoHead(repoRoot, t.branch) : false;
    const wtHeadUnmerged = wtHeadSha ? !isCommitMergedIntoHead(repoRoot, wtHeadSha) : false;
    const unmerged = branchUnmerged || wtHeadUnmerged;
    // Prefer actual checked-out worktree HEAD SHA so detached-HEAD commits are accurately audited!
    const headSha = wtHeadSha ?? branchHeadSha;

    const isCurrentCwd = Boolean(
      dirExists &&
        t.worktreePath &&
        (isPathInsideDir(projectRoot, t.worktreePath) || isPathInsideDir(process.cwd(), t.worktreePath))
    );

    inspections.push({
      ...(t.slice ? { slice: t.slice } : {}),
      worktreePath: t.worktreePath,
      branch: t.branch,
      dirExists,
      branchExists,
      dirty,
      dirtyCount,
      unmerged,
      ...(headSha ? { headSha } : {}),
      isCurrentCwd
    });
  }
  return inspections;
}

export function removeChangeWorktree(
  projectRoot: string,
  changeId: string,
  options: { slice?: string; allSlices?: boolean; force?: boolean } = {}
): RemoveWorktreeResult {
  const slice = options.slice?.trim() || undefined;
  if (slice && !isSafeWorktreeToken(slice)) {
    throw new SpecRuleError('WORKTREE_ERROR', `Invalid worktree slice name "${slice}".`);
  }
  if (slice && options.allSlices) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      'Cannot combine --slice and --all-slices in `specrule worktree remove`.'
    );
  }

  const repoRoot = resolveGitTopLevel(projectRoot);
  const changeDir = getChangeDir(projectRoot, changeId);
  const hasActiveChange = fs.existsSync(changeDir);
  const ownership = buildChangeOwnershipIndex(projectRoot, changeId);

  if (options.allSlices) {
    const sliceNames = new Set<string>();
    const slicePrefix = `specrule/${changeId}-`;
    if (hasActiveChange) {
      const m = readChangeMetadata(changeDir, changeId);
      const pruned = pruneDeadWorktreeSlices(repoRoot, m.worktreeSlices);
      if (pruned) {
        for (const s of Object.keys(pruned)) sliceNames.add(s);
      }
    }
    const allWts = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
    for (const wt of allWts) {
      if (wt.branch?.startsWith(slicePrefix)) {
        if (!isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)) continue;
        const s = wt.branch.slice(slicePrefix.length);
        if (isSafeWorktreeToken(s)) sliceNames.add(s);
      } else if (!wt.branch && fs.existsSync(wt.worktreePath)) {
        const marker = readWorktreeAdminMarker(wt.worktreePath);
        if (marker?.changeId === changeId && marker.slice && isSafeWorktreeToken(marker.slice)) {
          sliceNames.add(marker.slice);
        }
      }
    }
    for (const br of listLocalBranchesByPrefix(repoRoot, slicePrefix)) {
      const wtForBr = allWts.find((w) => w.branch === br)?.worktreePath ?? null;
      if (!isBranchOwnedByChange(br, wtForBr, changeId, ownership)) continue;
      const s = br.slice(slicePrefix.length);
      if (isSafeWorktreeToken(s)) sliceNames.add(s);
    }

    const sortedSlices = Array.from(sliceNames).sort();
    if (sortedSlices.length === 0) {
      if (!hasActiveChange) {
        throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
      }
      return {
        changeId,
        worktreePath: null,
        branch: null,
        branchDeleted: false,
        removed: false,
        removedSlices: []
      };
    }

    // All-or-nothing pre-flight across ALL owned slices BEFORE deleting any worktree or branch!
    const activeMeta = hasActiveChange ? readChangeMetadata(changeDir, changeId) : null;
    for (const sl of sortedSlices) {
      const rec = activeMeta?.worktreeSlices?.[sl];
      const br = rec?.branch ?? `specrule/${changeId}-${sl}`;
      const wtPath =
        resolveMetaWorktreePath(repoRoot, rec?.worktree) ??
        allWts.find((w) => w.branch === br)?.worktreePath ??
        allWts.find((w) => {
          const mk = readWorktreeAdminMarker(w.worktreePath);
          return mk?.changeId === changeId && mk.slice === sl;
        })?.worktreePath ??
        null;
      if (wtPath && fs.existsSync(wtPath)) {
        if (isPathInsideDir(projectRoot, wtPath) || isPathInsideDir(process.cwd(), wtPath)) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Refusing to remove slice worktree "${sl}" (${wtPath}) because current working directory is inside it.`
          );
        }
        const dirtyRes = getGitDirtyFilesStrict(wtPath);
        if (!dirtyRes.ok && !options.force) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Failed to inspect slice "${sl}" worktree "${wtPath}" status: ${dirtyRes.error}. Pass --force to override.`
          );
        }
        if (dirtyRes.files.length > 0 && !options.force) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Refusing to remove dirty slice "${sl}" worktree "${wtPath}" (${dirtyRes.files.length} uncommitted file(s)). Commit changes or pass --force.`
          );
        }
        const wtHead = getHeadSha(wtPath);
        const isDetachedWt = getCurrentBranch(wtPath) === 'HEAD';
        if (
          !options.force &&
          wtHead &&
          (!hasActiveChange || isDetachedWt) &&
          !isCommitMergedIntoHead(repoRoot, wtHead)
        ) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Refusing to remove unmerged detached-HEAD slice "${sl}" worktree "${wtPath}" (${wtHead}) without --force.`
          );
        }
      }
      if (!hasActiveChange && !options.force && isSafeBranchRef(br) && localBranchExists(repoRoot, br)) {
        if (!isBranchMergedIntoHead(repoRoot, br)) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Refusing to remove unmerged slice worktree branch "${br}" after archive/abandon without --force. Merge it first or pass --force.`
          );
        }
      }
    }

    const removedSlices: string[] = [];
    let anyRemoved = false;
    let anyBranchDeleted = false;
    for (const sl of sortedSlices) {
      const r = removeChangeWorktree(projectRoot, changeId, { slice: sl, force: options.force });
      removedSlices.push(sl);
      if (r.removed) anyRemoved = true;
      if (r.branchDeleted) anyBranchDeleted = true;
    }
    return {
      changeId,
      worktreePath: null,
      branch: null,
      branchDeleted: anyBranchDeleted,
      removed: anyRemoved,
      removedSlices
    };
  }

  let meta: ChangeMetadata | null = null;
  let worktreePath: string | null = null;
  let branch: string | null = null;

  if (hasActiveChange) {
    meta = readChangeMetadata(changeDir, changeId);
    const sliceRec = slice ? meta.worktreeSlices?.[slice] : undefined;
    worktreePath = slice
      ? resolveMetaWorktreePath(repoRoot, sliceRec?.worktree)
      : resolveMetaWorktreePath(repoRoot, meta.worktree);
    branch = slice ? (sliceRec?.branch ?? null) : (meta.branch ?? null);

    // Fallback to live Git worktree/branch strictly owned by `changeId` when metadata missed an unregistered orphan!
    const expectedBranch = slice ? `specrule/${changeId}-${slice}` : `specrule/${changeId}`;
    if (!worktreePath || !branch) {
      const allWorktrees = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
      const matchedWt =
        allWorktrees.find(
          (wt) => wt.branch === expectedBranch && isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)
        ) ??
        allWorktrees.find((wt) => {
          const mk = readWorktreeAdminMarker(wt.worktreePath);
          return mk?.changeId === changeId && (slice ? mk.slice === slice : !mk.slice);
        });
      if (!worktreePath && matchedWt) {
        worktreePath = matchedWt.worktreePath;
      }
      if (!branch && isSafeBranchRef(expectedBranch) && isBranchOwnedByChange(expectedBranch, worktreePath, changeId, ownership)) {
        if (matchedWt?.branch === expectedBranch || localBranchExists(repoRoot, expectedBranch)) {
          branch = expectedBranch;
        }
      }
    }

    if (!slice && !worktreePath && !branch) {
      const activeSlices = pruneDeadWorktreeSlices(repoRoot, meta.worktreeSlices);
      const liveSliceSet = new Set<string>(activeSlices ? Object.keys(activeSlices) : []);
      const slicePrefix = `specrule/${changeId}-`;
      for (const wt of listChangeWorktrees(repoRoot, { skipDirtyCheck: true })) {
        if (wt.branch?.startsWith(slicePrefix) && isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)) {
          const s = wt.branch.slice(slicePrefix.length);
          if (isSafeWorktreeToken(s)) liveSliceSet.add(s);
        } else if (!wt.branch && fs.existsSync(wt.worktreePath)) {
          const mk = readWorktreeAdminMarker(wt.worktreePath);
          if (mk?.changeId === changeId && mk.slice && isSafeWorktreeToken(mk.slice)) {
            liveSliceSet.add(mk.slice);
          }
        }
      }
      const liveSliceNames = Array.from(liveSliceSet).sort();
      if (liveSliceNames.length > 0) {
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Active slice worktree(s) remain for "${changeId}": ${liveSliceNames.join(', ')}. Pass --slice <name> (e.g. \`specrule worktree remove ${changeId} --slice ${liveSliceNames[0]}\`) or --all-slices.`
        );
      }
    }
  } else {
    // Allow post-archive / post-abandon cleanup of orphaned worktrees strictly owned by `changeId`
    const expectedBranch = slice ? `specrule/${changeId}-${slice}` : `specrule/${changeId}`;
    if (!isSafeBranchRef(expectedBranch)) {
      throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
    }
    const allWorktrees = listChangeWorktrees(repoRoot, { skipDirtyCheck: true });
    const matchedWt =
      allWorktrees.find(
        (wt) => wt.branch === expectedBranch && isBranchOwnedByChange(wt.branch, wt.worktreePath, changeId, ownership)
      ) ??
      allWorktrees.find((wt) => {
        const mk = readWorktreeAdminMarker(wt.worktreePath);
        return mk?.changeId === changeId && (slice ? mk.slice === slice : !mk.slice);
      });
    const hasLocalBr =
      localBranchExists(repoRoot, expectedBranch) &&
      isBranchOwnedByChange(expectedBranch, matchedWt?.worktreePath ?? null, changeId, ownership);
    if (!matchedWt && !hasLocalBr) {
      if (!slice) {
        const slicePrefix = `specrule/${changeId}-`;
        const orphanSlices = Array.from(
          new Set([
            ...allWorktrees
              .filter(
                (w) =>
                  w.branch?.startsWith(slicePrefix) &&
                  isBranchOwnedByChange(w.branch, w.worktreePath, changeId, ownership)
              )
              .map((w) => w.branch!.slice(slicePrefix.length)),
            ...allWorktrees
              .filter((w) => !w.branch && fs.existsSync(w.worktreePath))
              .map((w) => {
                const mk = readWorktreeAdminMarker(w.worktreePath);
                return mk?.changeId === changeId && mk.slice ? mk.slice : '';
              })
              .filter(Boolean),
            ...listLocalBranchesByPrefix(repoRoot, slicePrefix)
              .filter((b) =>
                isBranchOwnedByChange(b, allWorktrees.find((w) => w.branch === b)?.worktreePath ?? null, changeId, ownership)
              )
              .map((b) => b.slice(slicePrefix.length))
          ])
        )
          .filter(isSafeWorktreeToken)
          .sort();
        if (orphanSlices.length > 0) {
          throw new SpecRuleError(
            'WORKTREE_ERROR',
            `Orphaned slice worktree(s) remain for "${changeId}": ${orphanSlices.join(', ')}. Pass --slice <name> or --all-slices.`
          );
        }
      }
      throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
    }
    worktreePath = matchedWt?.worktreePath ?? null;
    branch = hasLocalBr || matchedWt?.branch === expectedBranch ? expectedBranch : null;
  }

  if (worktreePath && fs.existsSync(worktreePath)) {
    if (isPathInsideDir(projectRoot, worktreePath) || isPathInsideDir(process.cwd(), worktreePath)) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to remove worktree "${worktreePath}" because current working directory is inside it.`
      );
    }
  }

  // Refuse to remove unmerged branches after archive/abandon without --force, AND ALWAYS refuse
  // to destroy unmerged detached-HEAD worktree commits without --force (even for active changes,
  // since deleting a detached-HEAD worktree permanently strands commits with no branch ref!).
  if (!options.force) {
    if (
      !hasActiveChange &&
      branch &&
      isSafeBranchRef(branch) &&
      localBranchExists(repoRoot, branch) &&
      !isBranchMergedIntoHead(repoRoot, branch)
    ) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to remove unmerged worktree branch "${branch}" after archive without --force. Merge it first or pass --force.`
      );
    }
    if (worktreePath && fs.existsSync(worktreePath)) {
      const wtHead = getHeadSha(worktreePath);
      const isDetachedWt = getCurrentBranch(worktreePath) === 'HEAD';
      if (wtHead && (!hasActiveChange || isDetachedWt) && !isCommitMergedIntoHead(repoRoot, wtHead)) {
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Refusing to remove unmerged detached-HEAD worktree "${worktreePath}" (${wtHead}) without --force.`
        );
      }
    }
  }

  let removed = false;
  if (worktreePath && fs.existsSync(worktreePath)) {
    const dirtyRes = getGitDirtyFilesStrict(worktreePath);
    if (!dirtyRes.ok && !options.force) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Failed to inspect worktree "${worktreePath}" status: ${dirtyRes.error}. Pass --force to override.`
      );
    }
    if (dirtyRes.files.length > 0 && !options.force) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to remove dirty worktree "${worktreePath}" (${dirtyRes.files.length} uncommitted file(s)). Commit changes or pass --force.`
      );
    }

    const rmOutcome = removeWorktreeDirSafely(repoRoot, projectRoot, worktreePath, {
      force: Boolean(options.force)
    });
    if (!rmOutcome.ok) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `git worktree remove failed: ${rmOutcome.error}`
      );
    }
    removed = true;
  } else if (worktreePath && !fs.existsSync(worktreePath)) {
    // Worktree dir was manually deleted -> prune stale prunable git worktree admin entry so branch deletion succeeds!
    spawnSync('git', gitArgsWithLongPaths(['worktree', 'prune']), {
      cwd: repoRoot,
      stdio: 'ignore'
    });
  }

  let branchDeleted = false;
  if (branch && isSafeBranchRef(branch) && localBranchExists(repoRoot, branch)) {
    const checkedOutElsewhere = findWorktreeCheckingOutBranch(repoRoot, branch);
    if (checkedOutElsewhere) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to delete branch "${branch}" because it is still checked out at "${checkedOutElsewhere}".`
      );
    }
    const delFlag = options.force ? '-D' : '-d';
    const brRes = spawnSync('git', ['branch', delFlag, '--', branch], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    branchDeleted = brRes.status === 0;
    if (!branchDeleted && !hasActiveChange && !options.force) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to remove unmerged branch "${branch}" without --force: ${(brRes.stderr || brRes.stdout || '').trim()}`
      );
    }
  }
  const branchStillExists = Boolean(
    branch && isSafeBranchRef(branch) && localBranchExists(repoRoot, branch)
  );

  if (hasActiveChange && meta) {
    if (slice) {
      if (meta.worktreeSlices && meta.worktreeSlices[slice]) {
        if (!branchStillExists) {
          delete meta.worktreeSlices[slice];
          if (Object.keys(meta.worktreeSlices).length === 0) {
            delete meta.worktreeSlices;
          }
        } else {
          // Branch kept (unmerged without --force): retain branch record while clearing worktree path
          meta.worktreeSlices[slice] = { ...meta.worktreeSlices[slice]!, worktree: '' };
        }
      }
    } else {
      delete meta.worktree;
      if (!branchStillExists) {
        delete meta.branch;
      }
    }
    const prunedSlices = pruneDeadWorktreeSlices(repoRoot, meta.worktreeSlices);
    if (prunedSlices) {
      meta.worktreeSlices = prunedSlices;
    } else {
      delete meta.worktreeSlices;
    }
    meta.updatedAt = new Date().toISOString();
    writeFileAtomically(
      path.join(changeDir, CHANGE_META_FILE),
      YAML.stringify(meta, { indent: 2 })
    );
  }

  return {
    changeId,
    ...(slice ? { slice } : {}),
    worktreePath,
    branch,
    branchDeleted,
    removed
  };
}
