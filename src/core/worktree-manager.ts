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

function getGitDirtyFilesStrict(cwd: string): { ok: boolean; files: string[]; error?: string } {
  const res = spawnSync(
    'git',
    ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z'],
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
  const addRes = spawnSync('git', ['worktree', 'add', '-b', branch, worktreePath], {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  if (addRes.status !== 0) {
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `git worktree add failed: ${(addRes.stderr || addRes.stdout || '').trim()}`
    );
  }

  if (slice) {
    // Persist a lightweight back-pointer inside the slice's private git admin dir (auto-cleaned by
    // `git worktree remove`, zero working-tree/git-status impact) so even `--separate-git-dir`
    // repos (whose external git dir has no back-pointer to primary working tree) can resolve primary metadata.
    try {
      const sliceGitDir = resolveGitDir(worktreePath);
      writeFileAtomically(
        path.join(sliceGitDir, 'specrule-slice.json'),
        `${JSON.stringify({ changeId, slice, branch, primaryRepoRoot: repoRoot, worktree: worktreePath }, null, 2)}\n`
      );
    } catch {
      // Best-effort metadata pointer
    }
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
  options: { slice?: string } = {}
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
  for (const wt of filtered) {
    if (fs.existsSync(wt.worktreePath)) {
      const dirtyRes = getGitDirtyFilesStrict(wt.worktreePath);
      wt.dirty = dirtyRes.ok ? dirtyRes.files.length > 0 : true;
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
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Primary worktree has uncommitted changes (${blockingPrimaryDirty.slice(0, 5).join(', ')}). Commit or stash them before merging.`
    );
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  const preMergeMeta = readChangeMetadata(changeDir, changeId);
  const preMergeSha = getHeadSha(repoRoot);

  const mergeMsg = slice
    ? `Merge specrule change ${changeId} (slice ${slice})`
    : `Merge specrule change ${changeId}`;
  const mergeRes = spawnSync('git', ['merge', '--no-ff', status.branch, '-m', mergeMsg], {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  if (mergeRes.status !== 0) {
    // Only abort if THIS merge call created MERGE_HEAD
    if (fs.existsSync(mergeHeadPath)) {
      spawnSync('git', ['merge', '--abort'], { cwd: repoRoot, stdio: 'ignore' });
    }
    throw new SpecRuleError(
      'WORKTREE_ERROR',
      `Merge conflict while merging "${status.branch}" into current branch (aborted cleanly to keep primary worktree safe): ${(mergeRes.stderr || mergeRes.stdout || '').trim()}`
    );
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
      const rmRes = spawnSync('git', ['worktree', 'remove', status.worktreePath], {
        cwd: repoRoot,
        encoding: 'utf8'
      });
      if (rmRes.status !== 0) {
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
        throw new SpecRuleError(
          'WORKTREE_ERROR',
          `Merged "${status.branch}", but failed to remove worktree "${status.worktreePath}": ${(rmRes.stderr || rmRes.stdout || '').trim()}`
        );
      }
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

export function removeChangeWorktree(
  projectRoot: string,
  changeId: string,
  options: { slice?: string; force?: boolean } = {}
): RemoveWorktreeResult {
  const slice = options.slice?.trim() || undefined;
  if (slice && !isSafeWorktreeToken(slice)) {
    throw new SpecRuleError('WORKTREE_ERROR', `Invalid worktree slice name "${slice}".`);
  }

  const repoRoot = resolveGitTopLevel(projectRoot);
  const changeDir = getChangeDir(projectRoot, changeId);
  const hasActiveChange = fs.existsSync(changeDir);
  let meta: ChangeMetadata | null = null;
  let worktreePath: string | null = null;
  let branch: string | null = null;

  if (hasActiveChange) {
    meta = readChangeMetadata(changeDir, changeId);
    const sliceRec = slice ? meta.worktreeSlices?.[slice] : undefined;
    worktreePath = slice ? (sliceRec?.worktree ?? null) : (meta.worktree ?? null);
    branch = slice ? (sliceRec?.branch ?? null) : (meta.branch ?? null);
  } else {
    // Allow post-archive / post-abandon cleanup of orphaned worktrees matching `specrule/<id>` or `specrule/<id>-<slice>`
    const expectedBranch = slice ? `specrule/${changeId}-${slice}` : `specrule/${changeId}`;
    if (!isSafeBranchRef(expectedBranch)) {
      throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
    }
    const allWorktrees = listChangeWorktrees(projectRoot);
    const matchedWt = allWorktrees.find((wt) => wt.branch === expectedBranch);
    const hasLocalBr = localBranchExists(repoRoot, expectedBranch);
    if (!matchedWt && !hasLocalBr) {
      throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
    }
    worktreePath = matchedWt?.worktreePath ?? null;
    branch = expectedBranch;
  }

  // For archived/abandoned changes, refuse to remove unmerged branches/worktrees without --force
  // BEFORE deleting the worktree directory so unmerged commits are never silently orphaned.
  if (!hasActiveChange && !options.force && branch && isSafeBranchRef(branch) && localBranchExists(repoRoot, branch)) {
    const mergedCheck = spawnSync('git', ['merge-base', '--is-ancestor', branch, 'HEAD'], {
      cwd: repoRoot,
      stdio: 'ignore'
    });
    if (mergedCheck.status !== 0) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `Refusing to remove unmerged worktree branch "${branch}" after archive without --force. Merge it first or pass --force.`
      );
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

    const args = options.force
      ? ['worktree', 'remove', '--force', worktreePath]
      : ['worktree', 'remove', worktreePath];
    const rmRes = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
    if (rmRes.status !== 0) {
      throw new SpecRuleError(
        'WORKTREE_ERROR',
        `git worktree remove failed: ${(rmRes.stderr || rmRes.stdout || '').trim()}`
      );
    }
    removed = true;
  }

  let branchDeleted = false;
  if (branch && isSafeBranchRef(branch) && localBranchExists(repoRoot, branch)) {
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
