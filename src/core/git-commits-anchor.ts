import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { writeFileAtomically } from './atomic-fs.js';
import { SpecRuleError } from './errors.js';
import {
  checkGitAncestor,
  GIT_EMPTY_TREE_SHA,
  type GitProjectContext,
  isValidCommitSha,
  normalizeCommitSha,
  resolveGitProjectContext,
  resolveGitRevSha
} from './git-commits-core.js';
import { CHANGE_META_FILE, getChangeDir, isValidChangeId } from './paths.js';
import { assertSafeProjectPath } from './safe-path.js';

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
      spawnSync('git', ['mktree'], {
        cwd: projectRoot,
        input: '',
        encoding: 'utf8',
        stdio: ['pipe', 'ignore', 'ignore']
      });
      const refName = getAnchorRefName(changeId);
      const upd = spawnSync('git', ['update-ref', refName, GIT_EMPTY_TREE_SHA], {
        cwd: projectRoot,
        stdio: 'ignore'
      });
      if (upd.status !== 0) {
        throw new SpecRuleError(
          'BASELINE_TAMPERED',
          `Failed to record local Git anchor ref "${refName}".`
        );
      }
    }
    return { baseSha: GIT_EMPTY_TREE_SHA, baseTree: GIT_EMPTY_TREE_SHA };
  }
  const headSha = gitCtx.headSha || resolveGitRevSha(projectRoot, 'HEAD');
  const treeSha = gitCtx.headTree || resolveGitRevSha(projectRoot, 'HEAD^{tree}');
  if (!headSha || !treeSha) return {};
  if (isValidChangeId(changeId)) {
    const refName = getAnchorRefName(changeId);
    const upd = spawnSync('git', ['update-ref', refName, headSha], {
      cwd: projectRoot,
      stdio: 'ignore'
    });
    if (upd.status !== 0) {
      throw new SpecRuleError(
        'BASELINE_TAMPERED',
        `Failed to record local Git anchor ref "${refName}".`
      );
    }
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

/**
 * Builds ordered cross-machine `merge-base` candidate refs prioritizing the repository's default
 * base branch (`origin/HEAD`, `origin/main`, `origin/master`, `main`, `master`) BEFORE `@{upstream}`
 * (and skipping `@{upstream}` when it merely tracks a same-named remote feature branch so earlier
 * commits on the feature branch are NEVER masked).
 */
function buildCrossMachineMergeBaseCandidates(projectRoot: string): string[] {
  const candidates: string[] = [];
  const addUnique = (ref: string) => {
    const clean = ref.trim();
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };

  const originHeadRes = spawnSync('git', ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], {
    cwd: projectRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
  if (originHeadRes.status === 0 && originHeadRes.stdout) {
    addUnique(originHeadRes.stdout.trim());
  }
  for (const defRef of ['origin/main', 'origin/master', 'main', 'master']) {
    addUnique(defRef);
  }

  const headBranchRes = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: projectRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
  const upstreamRes = spawnSync('git', ['rev-parse', '--abbrev-ref', '@{upstream}'], {
    cwd: projectRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
  if (upstreamRes.status === 0 && upstreamRes.stdout) {
    const upstream = upstreamRes.stdout.trim();
    const curBranch = headBranchRes.status === 0 ? (headBranchRes.stdout ?? '').trim() : '';
    const upstreamShort = upstream.includes('/') ? upstream.slice(upstream.indexOf('/') + 1) : upstream;
    if (!curBranch || curBranch === 'HEAD' || upstreamShort !== curBranch) {
      addUnique('@{upstream}');
    }
  }

  return candidates;
}

export interface ResolvedBaselineDiffRange {
  /** Git diff revision args (e.g. `["<baseSha>..HEAD"]` or `["<baseTree>", "<headSha>"]`) or `null` when no committed delta exists. */
  diffArgs: string[] | null;
  anchorSha?: string;
  anchorTree?: string;
  /** True when a cross-machine checkout lacked local `refs/specrule/anchors/<id>` and safely degraded. */
  degradedCrossMachine?: boolean;
  degradedReason?: string;
}

/**
 * Verifies change baseline anchor integrity and resolves the committed Git diff range since
 * `specrule new`. Fails closed (`BASELINE_TAMPERED`) if `.specrule.yaml` drifted from
 * `refs/specrule/anchors/<id>`, drifted from `.red-receipt.json`, or points to unreachable objects
 * without a safe cross-machine non-whitewashable fallback.
 */
export function resolveVerifiedBaselineDiffRange(
  projectRoot: string,
  changeId: string | undefined,
  meta: { baseSha?: string; baseTree?: string; hasMergedCommits?: boolean; gitCtx?: GitProjectContext }
): ResolvedBaselineDiffRange {
  const gitCtx = meta.gitCtx ?? resolveGitProjectContext(projectRoot);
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
    const curHead = gitCtx.hasHead ? (gitCtx.headSha || resolveGitRevSha(projectRoot, 'HEAD')) : null;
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

  const headSha = gitCtx.headSha || resolveGitRevSha(projectRoot, 'HEAD');
  if (!headSha) {
    throw new SpecRuleError('BASELINE_TAMPERED', 'BASELINE_TAMPERED: Failed to resolve HEAD commit.');
  }

  if (anchorSha === GIT_EMPTY_TREE_SHA) {
    return { diffArgs: [GIT_EMPTY_TREE_SHA, headSha], anchorSha, anchorTree: GIT_EMPTY_TREE_SHA };
  }

  if (!anchorSha) {
    // Only baseTree present without local anchor ref or baseSha: reject HEAD^{tree} whitewash!
    const headTree = gitCtx.headTree || resolveGitRevSha(projectRoot, 'HEAD^{tree}');
    if (headTree && normMetaBaseTree === headTree) {
      throw new SpecRuleError(
        'BASELINE_TAMPERED',
        `BASELINE_TAMPERED: baseTree matching current HEAD tree without baseSha/anchor ref is rejected to prevent diff whitewashing.`
      );
    }
    if (normMetaBaseTree && readGitObjectType(projectRoot, normMetaBaseTree) === 'tree') {
      return {
        diffArgs: [normMetaBaseTree, headSha],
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
    const headTree = gitCtx.headTree || resolveGitRevSha(projectRoot, 'HEAD^{tree}');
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
    const headTree = gitCtx.headTree || resolveGitRevSha(projectRoot, 'HEAD^{tree}');
    return {
      diffArgs: headTree && headTree === effectiveTree ? null : [effectiveTree, headSha],
      anchorSha,
      anchorTree: effectiveTree
    };
  }

  // `missing-object`: handle genuine cross-machine checkouts (NO local anchor ref) safely without
  // EVER allowing `baseTree === HEAD^{tree}` whitewashing or bypassing local anchor tamper detection!
  if (!refSha) {
    const headTree = gitCtx.headTree || resolveGitRevSha(projectRoot, 'HEAD^{tree}');
    if (normMetaBaseTree) {
      if (headTree && normMetaBaseTree === headTree) {
        throw new SpecRuleError(
          'BASELINE_TAMPERED',
          `BASELINE_TAMPERED: Unreachable baseSha "${anchorSha.slice(0, 12)}" paired with current HEAD tree is rejected to prevent diff whitewashing.`
        );
      }
      if (readGitObjectType(projectRoot, normMetaBaseTree) === 'tree') {
        return {
          diffArgs: [normMetaBaseTree, headSha],
          anchorSha,
          anchorTree: normMetaBaseTree,
          degradedCrossMachine: true,
          degradedReason: 'cross-machine unreachable baseSha degraded to reachable non-HEAD baseTree'
        };
      }
    }

    // Both baseSha and baseTree unreachable (or baseTree omitted): fall back ONLY to a strict
    // proper ancestor merge-base with the default/base branch.
    for (const candidateRef of buildCrossMachineMergeBaseCandidates(projectRoot)) {
      const mbRes = spawnSync('git', ['merge-base', candidateRef, 'HEAD'], {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      });
      if (mbRes.status === 0) {
        const mbSha = (mbRes.stdout ?? '').trim().toLowerCase();
        if (
          isValidCommitSha(mbSha) &&
          mbSha !== headSha &&
          checkGitAncestor(projectRoot, mbSha, headSha) === 'ancestor'
        ) {
          const mbTree = resolveGitRevSha(projectRoot, `${mbSha}^{tree}`);
          return {
            diffArgs: [`${mbSha}..HEAD`],
            anchorSha: mbSha,
            ...(mbTree ? { anchorTree: mbTree } : {}),
            degradedCrossMachine: true,
            degradedReason: `cross-machine unreachable baseline degraded to strict ancestor merge-base(${candidateRef}, HEAD)`
          };
        }
      }
    }
  }

  // Local anchor ref present or no safe non-whitewashable historical baseline -> always fail closed!
  throw new SpecRuleError(
    'BASELINE_TAMPERED',
    `BASELINE_TAMPERED: Baseline anchor object "${anchorSha.slice(0, 12)}" is missing or unreachable in Git history.`
  );
}

export const resolveChangeBaselineDiffRange = resolveVerifiedBaselineDiffRange;

export interface ReanchorBaselineResult {
  changeId: string;
  baseSha: string;
  baseTree?: string;
}

/**
 * Atomically re-anchors a change's local `refs/specrule/anchors/<id>` and `.specrule.yaml`
 * `baseSha` / `baseTree` to a verified Git commit ref (e.g. `origin/main` or `main`) for cross-machine
 * recovery. Validates & serializes `.specrule.yaml` BEFORE touching Git refs and rolls back the ref
 * if disk write fails.
 */
export function reanchorChangeBaseline(
  projectRoot: string,
  changeId: string,
  baseRef = 'HEAD'
): ReanchorBaselineResult {
  if (!isValidChangeId(changeId)) {
    throw new SpecRuleError('INVALID_CHANGE_ID', `Invalid change ID "${changeId}".`);
  }
  const cleanRef = baseRef.trim();
  if (!cleanRef || cleanRef.startsWith('-') || /\s/.test(cleanRef) || /[\x00-\x1f\x7f]/.test(cleanRef)) {
    throw new SpecRuleError('BASELINE_TAMPERED', `BASELINE_TAMPERED: Invalid baseRef for reanchor.`);
  }
  const changeDir = getChangeDir(projectRoot, changeId);
  const metaPath = path.join(changeDir, CHANGE_META_FILE);
  try {
    assertSafeProjectPath(projectRoot, metaPath);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new SpecRuleError(
      'BASELINE_TAMPERED',
      `BASELINE_TAMPERED: Refusing to reanchor through unsafe/symlinked path: ${detail}`
    );
  }
  if (!fs.existsSync(metaPath)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  let parsed: Record<string, unknown>;
  try {
    const rawParsed = YAML.parse(fs.readFileSync(metaPath, 'utf8'));
    if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
      throw new Error('Metadata root is not a YAML mapping');
    }
    parsed = { ...(rawParsed as Record<string, unknown>) };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new SpecRuleError(
      'BASELINE_TAMPERED',
      `BASELINE_TAMPERED: Cannot parse ${CHANGE_META_FILE} for "${changeId}" before reanchor: ${detail}`
    );
  }

  const resolvedSha = resolveGitRevSha(projectRoot, `${cleanRef}^{commit}`);
  if (!resolvedSha) {
    throw new SpecRuleError(
      'BASELINE_TAMPERED',
      `BASELINE_TAMPERED: Cannot resolve baseRef "${cleanRef}" to a valid Git commit.`
    );
  }
  const resolvedTree = resolveGitRevSha(projectRoot, `${resolvedSha}^{tree}`);

  parsed.baseSha = resolvedSha;
  if (resolvedTree) parsed.baseTree = resolvedTree;
  // Shifting baseline MUST invalidate stale verification, review, probe, and RED receipts from the prior baseline
  delete parsed.verifiedAt;
  delete parsed.verifiedFingerprint;
  delete parsed.verifiedArtifactsFingerprint;
  delete parsed.verifiedCommandsDigest;
  delete parsed.verifiedTasksSnapshot;
  delete parsed.review;
  delete parsed.probe;
  delete parsed.redEvidence;
  parsed.updatedAt = new Date().toISOString();
  const nextYaml = YAML.stringify(parsed, { indent: 2 });

  const refName = getAnchorRefName(changeId);
  const prevRefSha = resolveGitRevSha(projectRoot, refName);
  const upd = spawnSync('git', ['update-ref', refName, resolvedSha], {
    cwd: projectRoot,
    stdio: 'ignore'
  });
  if (upd.status !== 0) {
    throw new SpecRuleError('BASELINE_TAMPERED', `Failed to update local Git anchor ref "${refName}".`);
  }

  try {
    writeFileAtomically(metaPath, nextYaml);
  } catch (err) {
    // Roll back Git anchor ref so ref and metadata can never diverge on disk failure
    if (prevRefSha) {
      spawnSync('git', ['update-ref', refName, prevRefSha], { cwd: projectRoot, stdio: 'ignore' });
    } else {
      spawnSync('git', ['update-ref', '-d', refName, resolvedSha], { cwd: projectRoot, stdio: 'ignore' });
    }
    throw err;
  }

  // Remove stale post-review snapshot & RED receipt bound to the previous baseline (preventing BASELINE_TAMPERED deadlock)
  for (const staleFile of ['.reviewed-snapshot.json', '.red-receipt.json']) {
    const staleAbs = path.join(changeDir, staleFile);
    try {
      assertSafeProjectPath(projectRoot, staleAbs);
      const st = fs.lstatSync(staleAbs);
      if (!st.isSymbolicLink() && st.isFile()) {
        fs.rmSync(staleAbs, { force: true });
      }
    } catch {
      // Absent or unsafe symlink -> leave untouched
    }
  }

  return {
    changeId,
    baseSha: resolvedSha,
    ...(resolvedTree ? { baseTree: resolvedTree } : {})
  };
}
