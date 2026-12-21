import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../types.js';
import { SpecRuleError } from './errors.js';
import { getChangeDir, isValidChangeId, toPosixPath } from './paths.js';

const COMMIT_SHA_REGEX = /^[0-9a-f]{7,64}$/i;
const IS_CASE_INSENSITIVE_OS = process.platform === 'win32' || process.platform === 'darwin';
export const GIT_EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
export const MAX_MERGED_COMMITS = 50;
export const MAX_MERGED_COMMIT_FILES = 200;

export interface GitProjectContext {
  isGit: boolean;
  hasHead: boolean;
  /** Canonical absolute path to the Git working tree top-level (or resolved projectRoot if non-git). */
  repoRoot: string;
  /**
   * POSIX subdirectory prefix of `projectRoot` relative to `repoRoot`:
   * `''` at repository root, or `'packages/ledger/'` (always ends with `'/'` when non-empty).
   */
  relPrefix: string;
}

export interface GitDiffNameStatusEntry {
  status: string;
  /** Git repo-root-relative POSIX current/new path. */
  path: string;
  /** Git repo-root-relative POSIX original path (only present for R/C entries). */
  oldPath?: string;
}

export interface GitStatusEntry {
  xy: string;
  /** Git repo-root-relative POSIX current/new path. */
  path: string;
  /** Git repo-root-relative POSIX original path (only present for R/C entries). */
  oldPath?: string;
}

export function resolveGitProjectContext(projectRoot: string): GitProjectContext {
  const fallbackRoot = path.resolve(projectRoot);
  const res = spawnSync(
    'git',
    ['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--show-prefix'],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }
  );
  if (res.status !== 0 || !res.stdout) {
    return { isGit: false, hasHead: false, repoRoot: fallbackRoot, relPrefix: '' };
  }
  const lines = res.stdout.split(/\r?\n/);
  const inside = (lines[0] ?? '').trim() === 'true';
  const rawTop = (lines[1] ?? '').trim();
  const rawPrefix = (lines[2] ?? '').trim();
  if (!inside || !rawTop) {
    return { isGit: false, hasHead: false, repoRoot: fallbackRoot, relPrefix: '' };
  }

  let repoRoot = path.resolve(rawTop);
  try {
    repoRoot = fs.realpathSync.native(repoRoot);
  } catch {
    // Keep path.resolve(rawTop) if native realpath fails
  }

  const cleanedPrefix = toPosixPath(rawPrefix).replace(/^\/+/, '').replace(/\/+$/, '');
  const relPrefix = cleanedPrefix ? `${cleanedPrefix}/` : '';

  const headRes = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {
    cwd: projectRoot,
    stdio: 'ignore'
  });

  return {
    isGit: true,
    hasHead: headRes.status === 0,
    repoRoot,
    relPrefix
  };
}

export function isUnderDirPrefix(relPosixPath: string, dirPrefix: string): boolean {
  const clean = toPosixPath(relPosixPath).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const cleanPrefix = toPosixPath(dirPrefix).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!cleanPrefix) return true;
  const normPrefix = cleanPrefix.endsWith('/') ? cleanPrefix : `${cleanPrefix}/`;
  if (IS_CASE_INSENSITIVE_OS) {
    return clean.toLowerCase().startsWith(normPrefix.toLowerCase());
  }
  return clean.startsWith(normPrefix);
}

/**
 * Converts a Git-repo-root-relative path (`packages/ledger/src/a.ts`) into a
 * `projectRoot`-relative POSIX path (`src/a.ts`) when inside `relPrefix`.
 * Returns `null` when the path belongs to a sibling/outside package.
 *
 * IMPORTANT: Only pass paths emitted relative to Git repo root (`git diff`, `git status`).
 * NEVER pass `git ls-files` outputs (already cwd-relative) to avoid double-stripping.
 */
export function toProjectRelPath(gitRootRelPath: string, relPrefix: string): string | null {
  const clean = toPosixPath(gitRootRelPath).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!clean) return null;
  const cleanPrefix = toPosixPath(relPrefix).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!cleanPrefix) return clean;
  const normPrefix = cleanPrefix.endsWith('/') ? cleanPrefix : `${cleanPrefix}/`;
  const matches = IS_CASE_INSENSITIVE_OS
    ? clean.toLowerCase().startsWith(normPrefix.toLowerCase())
    : clean.startsWith(normPrefix);
  if (!matches) return null;
  const stripped = clean.slice(normPrefix.length);
  return stripped || null;
}

/**
 * Parses `git diff --name-status [-M...] -z` output.
 * Format: `STATUS\0PATH\0`, or for R/C: `Rxxx\0OLD_PATH\0NEW_PATH\0` (OLD precedes NEW).
 */
export function parseGitDiffNameStatusZ(raw: string): GitDiffNameStatusEntry[] {
  const tokens = raw.split('\0');
  const entries: GitDiffNameStatusEntry[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const status = tokens[i]!;
    if (!status) continue;
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldRaw = tokens[i + 1];
      const newRaw = tokens[i + 2];
      i += 2;
      if (newRaw) {
        entries.push({
          status,
          path: toPosixPath(newRaw),
          ...(oldRaw ? { oldPath: toPosixPath(oldRaw) } : {})
        });
      }
    } else {
      const fileRaw = tokens[i + 1];
      i += 1;
      if (fileRaw) {
        entries.push({ status, path: toPosixPath(fileRaw) });
      }
    }
  }
  return entries;
}

/**
 * Parses `git status --porcelain -uall -z` output.
 * Format: `XY PATH\0`, or for R/C: `XY NEW_PATH\0OLD_PATH\0` (NEW precedes OLD — opposite of `git diff -z`).
 */
export function parseGitStatusPorcelainZ(raw: string): GitStatusEntry[] {
  const tokens = raw.split('\0');
  const entries: GitStatusEntry[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const currentRaw = token.slice(3);
    if (xy.includes('R') || xy.includes('C')) {
      const origRaw = tokens[i + 1];
      i += 1;
      if (currentRaw) {
        entries.push({
          xy,
          path: toPosixPath(currentRaw),
          ...(origRaw ? { oldPath: toPosixPath(origRaw) } : {})
        });
      }
    } else if (currentRaw) {
      entries.push({
        xy,
        path: toPosixPath(currentRaw)
      });
    }
  }
  return entries;
}

export function isValidCommitSha(value: unknown): value is string {
  return typeof value === 'string' && COMMIT_SHA_REGEX.test(value.trim());
}

export function normalizeCommitSha(sha: string): string {
  return sha.trim().toLowerCase();
}

export type AncestorCheckStatus = 'ancestor' | 'not-ancestor' | 'missing-object';

function checkGitAncestor(cwd: string, ancestorSha: string, descendantRef: string): AncestorCheckStatus {
  const res = spawnSync('git', ['merge-base', '--is-ancestor', ancestorSha, descendantRef], {
    cwd,
    stdio: 'ignore'
  });
  if (res.status === 0) return 'ancestor';
  if (res.status === 1) return 'not-ancestor';
  return 'missing-object';
}

export interface ResolvedMergedCommitsResult {
  valid: MergedCommitRecord[];
  /** Snapshot files from records whose Git objects are missing (e.g., shallow clone fallback). */
  shallowFallbackFiles: string[];
  truncated: boolean;
}

/**
 * Validates `mergedCommits` against live Git ancestry (`baseSha -> mergeSha -> HEAD`) with an upper
 * bound (`MAX_MERGED_COMMITS`) to prevent DoS and ignore rolled-back merges (`git reset`).
 * Distinguishes rolled-back non-ancestors (exit 1 -> silently skipped) from missing objects in
 * shallow clones (exit 128 -> preserves merge-time `files` snapshot for fail-closed risk checks).
 */
export function inspectMergedCommits(
  cwd: string,
  mergedCommits?: readonly MergedCommitRecord[]
): ResolvedMergedCommitsResult {
  if (!mergedCommits || mergedCommits.length === 0) {
    return { valid: [], shallowFallbackFiles: [], truncated: false };
  }
  const truncated = mergedCommits.length > MAX_MERGED_COMMITS;
  const bounded = truncated ? mergedCommits.slice(-MAX_MERGED_COMMITS) : mergedCommits;
  const valid: MergedCommitRecord[] = [];
  const fallbackFilesSet = new Set<string>();
  const seen = new Set<string>();

  for (const rec of bounded) {
    if (!rec || !isValidCommitSha(rec.baseSha) || !isValidCommitSha(rec.mergeSha)) continue;
    const baseSha = normalizeCommitSha(rec.baseSha);
    const mergeSha = normalizeCommitSha(rec.mergeSha);
    if (baseSha === mergeSha) continue;
    const key = `${baseSha}:${mergeSha}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const baseToMerge = checkGitAncestor(cwd, baseSha, mergeSha);
    if (baseToMerge === 'not-ancestor') {
      continue;
    }
    if (baseToMerge === 'missing-object') {
      for (const f of rec.files ?? []) {
        if (typeof f === 'string' && f.trim() && !/(?:^|\/)specrule\//i.test(f.trim())) {
          fallbackFilesSet.add(f.trim());
        }
      }
      continue;
    }

    const mergeToHead = checkGitAncestor(cwd, mergeSha, 'HEAD');
    if (mergeToHead === 'not-ancestor') {
      // Rolled back via git reset / not reachable from current HEAD -> ignore cleanly
      continue;
    }
    if (mergeToHead === 'missing-object') {
      for (const f of rec.files ?? []) {
        if (typeof f === 'string' && f.trim() && !/(?:^|\/)specrule\//i.test(f.trim())) {
          fallbackFilesSet.add(f.trim());
        }
      }
      continue;
    }

    valid.push({
      ...rec,
      baseSha,
      mergeSha
    });
  }

  return {
    valid,
    shallowFallbackFiles: Array.from(fallbackFilesSet).sort(),
    truncated
  };
}

export function resolveValidMergedCommits(
  cwd: string,
  mergedCommits?: readonly MergedCommitRecord[]
): MergedCommitRecord[] {
  return inspectMergedCommits(cwd, mergedCommits).valid;
}

export function resolvePostMergeDirectDiffRange(
  projectRoot: string,
  validMergedCommits: readonly MergedCommitRecord[]
): string[] | null {
  if (validMergedCommits.length === 0) return null;
  const headSha = resolveGitRevSha(projectRoot, 'HEAD');
  if (!headSha) return null;
  // Find the latest merged commit along HEAD ancestry (a mergeSha that is NOT a proper ancestor of any other mergeSha)
  let latest: string | null = null;
  for (const mc of validMergedCommits) {
    const ms = normalizeCommitSha(mc.mergeSha);
    if (ms === headSha) return null; // HEAD is already at a recorded merge commit -> zero post-merge direct commits
    if (!latest) {
      latest = ms;
    } else if (checkGitAncestor(projectRoot, latest, ms) === 'ancestor') {
      latest = ms;
    }
  }
  if (!latest || latest === headSha) return null;
  if (checkGitAncestor(projectRoot, latest, headSha) === 'ancestor') {
    return [`${latest}..HEAD`];
  }
  return null;
}

export function getAnchorRefName(changeId: string): string {
  if (!isValidChangeId(changeId)) {
    throw new SpecRuleError('INVALID_CHANGE_ID', `Invalid change ID "${changeId}".`);
  }
  return `refs/specrule/anchors/${changeId}`;
}

function readGitObjectType(cwd: string, sha: string): string | null {
  const res = spawnSync('git', ['cat-file', '-t', sha], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
  return res.status === 0 ? (res.stdout ?? '').trim() : null;
}

function resolveGitRevSha(cwd: string, rev: string): string | null {
  const res = spawnSync('git', ['rev-parse', '--verify', '--quiet', rev], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
  if (res.status !== 0) return null;
  const sha = (res.stdout ?? '').trim();
  return isValidCommitSha(sha) ? normalizeCommitSha(sha) : null;
}

/**
 * Captures the change's initial Git baseline (`baseSha`, `baseTree`) and writes an immutable
 * local Git ref `refs/specrule/anchors/<changeId>` outside the working tree so subsequent
 * mid-change commits or `.specrule.yaml` edits cannot silently whitewash governance audits.
 */
export function captureChangeBaselineAnchor(
  projectRoot: string,
  changeId: string
): { baseSha?: string; baseTree?: string } {
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) return {};
  if (!gitCtx.hasHead) {
    if (isValidChangeId(changeId)) {
      // Materialize the canonical empty tree object in `.git/objects` so `update-ref` succeeds even on brand-new unborn repos
      spawnSync('git', ['mktree'], { cwd: projectRoot, input: '', encoding: 'utf8', stdio: ['pipe', 'ignore', 'ignore'] });
      const refName = getAnchorRefName(changeId);
      spawnSync('git', ['update-ref', refName, GIT_EMPTY_TREE_SHA], {
        cwd: projectRoot,
        stdio: 'ignore'
      });
    }
    return { baseSha: GIT_EMPTY_TREE_SHA, baseTree: GIT_EMPTY_TREE_SHA };
  }
  const headSha = resolveGitRevSha(projectRoot, 'HEAD');
  const treeSha = resolveGitRevSha(projectRoot, 'HEAD^{tree}');
  if (!headSha || !treeSha) return {};
  if (isValidChangeId(changeId)) {
    const refName = getAnchorRefName(changeId);
    spawnSync('git', ['update-ref', refName, headSha], {
      cwd: projectRoot,
      stdio: 'ignore'
    });
  }
  return { baseSha: headSha, baseTree: treeSha };
}

/**
 * Removes `refs/specrule/anchors/<changeId>` using optimistic CAS (`update-ref -d <ref> <oldSha>`)
 * when a change is archived or abandoned so concurrent operations cannot clobber refs.
 */
export function deleteChangeBaselineAnchor(projectRoot: string, changeId: string): void {
  if (!isValidChangeId(changeId)) return;
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) return;
  const refName = getAnchorRefName(changeId);
  const currentRefSha = resolveGitRevSha(projectRoot, refName);
  if (!currentRefSha) return;
  spawnSync('git', ['update-ref', '-d', refName, currentRefSha], {
    cwd: projectRoot,
    stdio: 'ignore'
  });
}

function readBaseShaAtRedFromReceipt(projectRoot: string, changeId: string): string | null {
  if (!isValidChangeId(changeId)) return null;
  try {
    const receiptPath = path.join(getChangeDir(projectRoot, changeId), '.red-receipt.json');
    if (!fs.existsSync(receiptPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as { baseShaAtRed?: unknown };
    if (typeof parsed?.baseShaAtRed === 'string' && parsed.baseShaAtRed.trim()) {
      return parsed.baseShaAtRed.trim();
    }
  } catch {
    // Corrupt receipt handled separately by red-receipt verification
  }
  return null;
}

export interface ResolvedBaselineDiffRange {
  /** Git diff revision args (e.g. `["<baseSha>..HEAD"]` or `["<baseTree>", "<headSha>"]`) or `null` when no committed delta exists. */
  diffArgs: string[] | null;
  anchorSha?: string;
  anchorTree?: string;
}

/**
 * Verifies change baseline anchor integrity and resolves the committed Git diff range since
 * `specrule new`. Fails closed (`BASELINE_TAMPERED`) if `.specrule.yaml` drifted from
 * `refs/specrule/anchors/<id>`, drifted from `.red-receipt.json`, or points to unreachable objects.
 * Supports `git commit --amend` / `rebase` safely via `baseTree..HEAD` fallback.
 */
export function resolveVerifiedBaselineDiffRange(
  projectRoot: string,
  changeId: string | undefined,
  meta: { baseSha?: string; baseTree?: string; hasMergedCommits?: boolean }
): ResolvedBaselineDiffRange {
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) {
    return { diffArgs: null };
  }

  const refSha =
    changeId && isValidChangeId(changeId)
      ? resolveGitRevSha(projectRoot, getAnchorRefName(changeId))
      : null;
  const baseShaAtRed = changeId ? readBaseShaAtRedFromReceipt(projectRoot, changeId) : null;

  const rawMetaBaseSha = typeof meta.baseSha === 'string' ? meta.baseSha.trim() : '';
  const rawMetaBaseTree = typeof meta.baseTree === 'string' ? meta.baseTree.trim() : '';

  if (rawMetaBaseSha && !isValidCommitSha(rawMetaBaseSha)) {
    throw new SpecRuleError(
      'BASELINE_TAMPERED',
      `BASELINE_TAMPERED: Invalid baseSha "${rawMetaBaseSha}" in .specrule.yaml.`
    );
  }
  if (rawMetaBaseTree && !isValidCommitSha(rawMetaBaseTree)) {
    throw new SpecRuleError(
      'BASELINE_TAMPERED',
      `BASELINE_TAMPERED: Invalid baseTree "${rawMetaBaseTree}" in .specrule.yaml.`
    );
  }

  const normMetaBaseSha = rawMetaBaseSha ? normalizeCommitSha(rawMetaBaseSha) : '';
  const normMetaBaseTree = rawMetaBaseTree ? normalizeCommitSha(rawMetaBaseTree) : '';

  if (refSha && !normMetaBaseSha) {
    const curHead = gitCtx.hasHead ? resolveGitRevSha(projectRoot, 'HEAD') : null;
    if (!(meta.hasMergedCommits && curHead && curHead === refSha)) {
      throw new SpecRuleError(
        'BASELINE_TAMPERED',
        `BASELINE_TAMPERED: baseSha was removed from .specrule.yaml while Git anchor ref (${refSha.slice(0, 12)}) still exists.`
      );
    }
  }
  if (refSha && normMetaBaseSha && refSha !== normMetaBaseSha) {
    throw new SpecRuleError(
      'BASELINE_TAMPERED',
      `BASELINE_TAMPERED: .specrule.yaml baseSha (${normMetaBaseSha.slice(0, 12)}) does not match Git anchor ref (${refSha.slice(0, 12)}).`
    );
  }
  if (baseShaAtRed) {
    if (!isValidCommitSha(baseShaAtRed)) {
      throw new SpecRuleError(
        'BASELINE_TAMPERED',
        `BASELINE_TAMPERED: Invalid baseShaAtRed "${baseShaAtRed}" in .red-receipt.json.`
      );
    }
    const normRedBase = normalizeCommitSha(baseShaAtRed);
    if (!normMetaBaseSha || normRedBase !== normMetaBaseSha) {
      throw new SpecRuleError(
        'BASELINE_TAMPERED',
        `BASELINE_TAMPERED: baseSha drifted since TDD RED receipt (${normRedBase.slice(0, 12)} -> ${normMetaBaseSha ? normMetaBaseSha.slice(0, 12) : 'missing'}).`
      );
    }
  }

  // Legacy/pre-v0.7.0 change with no baseline anchor recorded -> preserve backward compatibility
  if (!refSha && !normMetaBaseSha && !normMetaBaseTree) {
    return { diffArgs: null };
  }

  const anchorSha = refSha || normMetaBaseSha;
  if (!gitCtx.hasHead) {
    if (anchorSha === GIT_EMPTY_TREE_SHA || (!anchorSha && normMetaBaseTree === GIT_EMPTY_TREE_SHA)) {
      return { diffArgs: null, anchorSha: GIT_EMPTY_TREE_SHA };
    }
    throw new SpecRuleError(
      'BASELINE_TAMPERED',
      `BASELINE_TAMPERED: Repository has no HEAD commit but change anchors non-empty baseline "${anchorSha || normMetaBaseTree}".`
    );
  }

  const headSha = resolveGitRevSha(projectRoot, 'HEAD');
  if (!headSha) {
    throw new SpecRuleError('BASELINE_TAMPERED', 'BASELINE_TAMPERED: Failed to resolve HEAD commit.');
  }

  if (anchorSha === GIT_EMPTY_TREE_SHA) {
    return { diffArgs: [GIT_EMPTY_TREE_SHA, headSha], anchorSha, anchorTree: GIT_EMPTY_TREE_SHA };
  }

  if (!anchorSha) {
    // Only baseTree present
    if (normMetaBaseTree && readGitObjectType(projectRoot, normMetaBaseTree) === 'tree') {
      const headTree = resolveGitRevSha(projectRoot, 'HEAD^{tree}');
      return {
        diffArgs: headTree && headTree === normMetaBaseTree ? null : [normMetaBaseTree, headSha],
        anchorSha: normMetaBaseTree,
        anchorTree: normMetaBaseTree
      };
    }
    throw new SpecRuleError(
      'BASELINE_TAMPERED',
      `BASELINE_TAMPERED: Baseline baseTree "${normMetaBaseTree}" is unreachable.`
    );
  }

  if (anchorSha === headSha) {
    const headTree = resolveGitRevSha(projectRoot, 'HEAD^{tree}');
    if (normMetaBaseTree) {
      if (!headTree || headTree !== normMetaBaseTree) {
        throw new SpecRuleError(
          'BASELINE_TAMPERED',
          `BASELINE_TAMPERED: .specrule.yaml baseTree (${normMetaBaseTree.slice(0, 12)}) does not match anchor commit tree.`
        );
      }
    }
    return { diffArgs: null, anchorSha, ...(headTree ? { anchorTree: headTree } : {}) };
  }

  const ancestorStatus = checkGitAncestor(projectRoot, anchorSha, 'HEAD');
  if (ancestorStatus === 'ancestor') {
    const anchorTree = resolveGitRevSha(projectRoot, `${anchorSha}^{tree}`);
    if (normMetaBaseTree) {
      if (!anchorTree || anchorTree !== normMetaBaseTree) {
        throw new SpecRuleError(
          'BASELINE_TAMPERED',
          `BASELINE_TAMPERED: .specrule.yaml baseTree (${normMetaBaseTree.slice(0, 12)}) does not match baseSha tree.`
        );
      }
    }
    return { diffArgs: [`${anchorSha}..HEAD`], anchorSha, ...(anchorTree ? { anchorTree } : {}) };
  }

  if (ancestorStatus === 'not-ancestor') {
    // Amended or rebased commit: compare against exact anchored tree snapshot (`baseTree` or `anchorSha^{tree}`)
    const resolvedAnchorTree = resolveGitRevSha(projectRoot, `${anchorSha}^{tree}`);
    if (normMetaBaseTree && resolvedAnchorTree && normMetaBaseTree !== resolvedAnchorTree) {
      throw new SpecRuleError(
        'BASELINE_TAMPERED',
        `BASELINE_TAMPERED: .specrule.yaml baseTree (${normMetaBaseTree.slice(0, 12)}) does not match anchor commit tree.`
      );
    }
    const effectiveTree =
      resolvedAnchorTree ??
      (normMetaBaseTree && readGitObjectType(projectRoot, normMetaBaseTree) === 'tree'
        ? normMetaBaseTree
        : null);
    if (!effectiveTree) {
      throw new SpecRuleError(
        'BASELINE_TAMPERED',
        `BASELINE_TAMPERED: Baseline anchor "${anchorSha.slice(0, 12)}" is neither a HEAD ancestor nor has a reachable tree object.`
      );
    }
    const headTree = resolveGitRevSha(projectRoot, 'HEAD^{tree}');
    return {
      diffArgs: headTree && headTree === effectiveTree ? null : [effectiveTree, headSha],
      anchorSha,
      anchorTree: effectiveTree
    };
  }

  // `missing-object`: fabricated SHA or missing commit object -> always fail closed (never allow baseTree=HEAD^{tree} whitewash!)
  throw new SpecRuleError(
    'BASELINE_TAMPERED',
    `BASELINE_TAMPERED: Baseline anchor object "${anchorSha.slice(0, 12)}" is missing or unreachable in Git history.`
  );
}

export interface MergedCommitDirectGapRanges {
  /** Direct commits landed on primary branch BEFORE the earliest worktree slice branched (`anchorSha..earliestBaseSha`). */
  preMergeDiffArgs: string[] | null;
  /** Direct commits landed on primary branch AFTER the latest worktree slice merged (`latestMergeSha..HEAD`). */
  postMergeDiffArgs: string[] | null;
  /** Gap ranges strictly BETWEEN consecutive slices (`prevMergeSha..nextBaseSha`) for high-risk content inspection. */
  interleavedGapRanges: string[][];
}

export function resolveMergedCommitDirectGaps(
  projectRoot: string,
  baseline: ResolvedBaselineDiffRange,
  validMergedCommits: readonly MergedCommitRecord[]
): MergedCommitDirectGapRanges {
  if (validMergedCommits.length === 0) {
    return { preMergeDiffArgs: null, postMergeDiffArgs: null, interleavedGapRanges: [] };
  }
  const postMergeDiffArgs = resolvePostMergeDirectDiffRange(projectRoot, validMergedCommits);

  // Order merged commits topologically along ancestry (earliest -> latest)
  const ordered = [...validMergedCommits].sort((a, b) => {
    const ma = normalizeCommitSha(a.mergeSha);
    const mb = normalizeCommitSha(b.mergeSha);
    if (ma === mb) return 0;
    if (checkGitAncestor(projectRoot, ma, mb) === 'ancestor') return -1;
    if (checkGitAncestor(projectRoot, mb, ma) === 'ancestor') return 1;
    return 0;
  });

  let preMergeDiffArgs: string[] | null = null;
  const earliestBase = normalizeCommitSha(ordered[0]!.baseSha);
  const anchorSha = baseline.anchorSha;
  if (anchorSha && anchorSha !== earliestBase) {
    if (anchorSha === GIT_EMPTY_TREE_SHA) {
      preMergeDiffArgs = [GIT_EMPTY_TREE_SHA, earliestBase];
    } else if (checkGitAncestor(projectRoot, anchorSha, earliestBase) === 'ancestor') {
      preMergeDiffArgs = [`${anchorSha}..${earliestBase}`];
    } else if (baseline.anchorTree) {
      preMergeDiffArgs = [baseline.anchorTree, earliestBase];
    }
  }

  const interleavedGapRanges: string[][] = [];
  for (let i = 0; i + 1 < ordered.length; i++) {
    const prevMerge = normalizeCommitSha(ordered[i]!.mergeSha);
    const nextBase = normalizeCommitSha(ordered[i + 1]!.baseSha);
    if (prevMerge !== nextBase && checkGitAncestor(projectRoot, prevMerge, nextBase) === 'ancestor') {
      interleavedGapRanges.push([`${prevMerge}..${nextBase}`]);
    }
  }

  return { preMergeDiffArgs, postMergeDiffArgs, interleavedGapRanges };
}
