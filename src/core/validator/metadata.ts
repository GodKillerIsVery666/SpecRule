import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type {
  ChangeMetadata,
  ChangeReviewRecord,
  MergedCommitRecord,
  ProbeReceiptSummary,
  RedEvidenceSummary,
  WorktreeSliceRecord
} from '../../types.js';
import {
  isValidCommitSha,
  MAX_MERGED_COMMIT_FILES,
  MAX_MERGED_COMMITS,
  normalizeCommitSha
} from '../git-commits.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from '../paths.js';

export const DEFAULT_STALE_CHANGE_DAYS = 14;

/**
 * Returns how many full days have elapsed since an active change was last updated.
 * Reads `.specrule.yaml` (`updatedAt` -> `createdAt`) first, falling back to directory mtime.
 */
export function getChangeStaleDays(
  projectRoot: string,
  changeId: string,
  nowMs = Date.now()
): number {
  let changeDir: string;
  try {
    changeDir = getChangeDir(projectRoot, changeId);
  } catch {
    return 0;
  }
  if (!fs.existsSync(changeDir)) return 0;
  let refMs: number | null = null;
  const metaPath = path.join(changeDir, CHANGE_META_FILE);
  if (fs.existsSync(metaPath)) {
    try {
      const parsed = YAML.parse(fs.readFileSync(metaPath, 'utf8')) as
        | Record<string, unknown>
        | null
        | undefined;
      if (parsed && typeof parsed === 'object') {
        for (const key of ['updatedAt', 'createdAt'] as const) {
          const val = parsed[key];
          if (typeof val === 'string' && val.trim()) {
            const ms = Date.parse(val.trim());
            if (Number.isFinite(ms)) {
              refMs = ms;
              break;
            }
          }
        }
      }
    } catch {
      // Corrupt YAML -> fall back directly to directory mtime below
    }
  }
  if (refMs === null) {
    try {
      refMs = fs.statSync(changeDir).mtimeMs;
    } catch {
      return 0;
    }
  }
  return Math.max(0, Math.floor((nowMs - refMs) / 86_400_000));
}

export interface ValidateOptions {
  strict?: boolean;
  /** Skip checking existing evidence.md status (used internally while `specrule verify` is running). */
  ignoreEvidenceState?: boolean;
  /** Optional precomputed cross-change conflicts to avoid O(N^2) rescans across validateAll. */
  precomputedConflicts?: CrossChangeConflict[];
  /** Optional precomputed workspace code fingerprint to avoid repeated hashing across changes. */
  precomputedFingerprint?: string;
}

export interface CrossChangeConflict {
  capability: string;
  requirement: string;
  changeIds: string[];
}

export interface CrossChangeConflictIndex {
  all: CrossChangeConflict[];
  byChangeId: Map<string, CrossChangeConflict[]>;
}

export function listDeltaSpecCapabilities(changeDir: string): string[] {
  const specsDir = path.join(changeDir, 'specs');
  if (!fs.existsSync(specsDir)) return [];
  const entries = fs.readdirSync(specsDir, { withFileTypes: true });
  const capabilities: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const specFile = path.join(specsDir, entry.name, 'spec.md');
      if (fs.existsSync(specFile)) {
        capabilities.push(entry.name);
      }
    }
  }
  return capabilities.sort();
}

export function readChangeMetadata(changeDir: string, changeId: string): ChangeMetadata {
  const metaPath = path.join(changeDir, CHANGE_META_FILE);
  if (fs.existsSync(metaPath)) {
    try {
      const raw = fs.readFileSync(metaPath, 'utf8');
      const parsed = (YAML.parse(raw) ?? {}) as Partial<ChangeMetadata>;
      return {
        id: parsed.id ?? changeId,
        title: parsed.title ?? changeId,
        mode: parsed.mode === 'quick' ? 'quick' : 'full',
        phase: parsed.phase ?? 'propose',
        createdAt: parsed.createdAt ?? new Date().toISOString(),
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
        branch: typeof parsed.branch === 'string' ? parsed.branch : undefined,
        worktree: typeof parsed.worktree === 'string' ? parsed.worktree : undefined,
        baseSha: typeof parsed.baseSha === 'string' ? parsed.baseSha : undefined,
        baseTree: typeof parsed.baseTree === 'string' ? parsed.baseTree : undefined,
        worktreeSlices: normalizeWorktreeSlices(parsed.worktreeSlices),
        mergedCommits: normalizeMergedCommits(parsed.mergedCommits),
        touchGlobs: Array.isArray(parsed.touchGlobs)
          ? parsed.touchGlobs.filter((g): g is string => typeof g === 'string' && Boolean(g.trim()))
          : undefined,
        affects: Array.isArray(parsed.affects)
          ? parsed.affects.filter((p): p is string => typeof p === 'string')
          : undefined,
        verifiedAt: typeof parsed.verifiedAt === 'string' ? parsed.verifiedAt : undefined,
        verifiedFingerprint:
          typeof parsed.verifiedFingerprint === 'string' ? parsed.verifiedFingerprint : undefined,
        verifiedArtifactsFingerprint:
          typeof parsed.verifiedArtifactsFingerprint === 'string'
            ? parsed.verifiedArtifactsFingerprint
            : undefined,
        verifiedCommandsDigest:
          typeof parsed.verifiedCommandsDigest === 'string'
            ? parsed.verifiedCommandsDigest
            : undefined,
        verifiedTasksSnapshot:
          typeof parsed.verifiedTasksSnapshot === 'string' ? parsed.verifiedTasksSnapshot : undefined,
        escalatedFromQuick:
          typeof parsed.escalatedFromQuick === 'boolean'
            ? parsed.escalatedFromQuick
            : undefined,
        escalatedFromQuickAt:
          typeof parsed.escalatedFromQuickAt === 'string'
            ? parsed.escalatedFromQuickAt
            : undefined,
        syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : undefined,
        syncedCapabilities: Array.isArray(parsed.syncedCapabilities)
          ? parsed.syncedCapabilities.filter((c): c is string => typeof c === 'string')
          : undefined,
        redEvidence: normalizeRedEvidence(parsed.redEvidence),
        probe: normalizeProbeReceipt(parsed.probe),
        review: normalizeReviewRecord(parsed.review),
        forced: typeof parsed.forced === 'boolean' ? parsed.forced : undefined,
        forcedAt: typeof parsed.forcedAt === 'string' ? parsed.forcedAt : undefined
      };
    } catch {
      // Fall back to safe defaults if metadata YAML is corrupt
    }
  }
  return {
    id: changeId,
    title: changeId,
    mode: 'full',
    phase: 'propose',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function normalizeWorktreeSlices(
  raw: unknown
): Record<string, WorktreeSliceRecord> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const result: Record<string, WorktreeSliceRecord> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!key.trim() || !val || typeof val !== 'object' || Array.isArray(val)) continue;
    const rec = val as Record<string, unknown>;
    if (typeof rec.worktree !== 'string' || typeof rec.branch !== 'string') continue;
    const touchGlobs = Array.isArray(rec.touchGlobs)
      ? rec.touchGlobs.filter((g): g is string => typeof g === 'string' && Boolean(g.trim()))
      : undefined;
    result[key] = {
      worktree: rec.worktree,
      branch: rec.branch,
      ...(typeof rec.baseSha === 'string' && rec.baseSha.trim()
        ? { baseSha: rec.baseSha.trim() }
        : {}),
      ...(touchGlobs && touchGlobs.length > 0 ? { touchGlobs } : {})
    };
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function normalizeMergedCommits(raw: unknown): MergedCommitRecord[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const result: MergedCommitRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (!isValidCommitSha(rec.baseSha) || !isValidCommitSha(rec.mergeSha)) continue;
    const baseSha = normalizeCommitSha(rec.baseSha);
    const mergeSha = normalizeCommitSha(rec.mergeSha);
    if (baseSha === mergeSha) continue;
    const key = `${baseSha}:${mergeSha}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const files = Array.isArray(rec.files)
      ? Array.from(
          new Set(
            rec.files
              .filter((f): f is string => typeof f === 'string')
              .map((f) => toPosixPath(f.trim()).replace(/^\.\//, ''))
              .filter((f) => Boolean(f) && !/(?:^|\/)specrule\//i.test(f))
          )
        ).slice(0, MAX_MERGED_COMMIT_FILES)
      : undefined;
    result.push({
      baseSha,
      mergeSha,
      ...(typeof rec.branch === 'string' && rec.branch.trim() ? { branch: rec.branch.trim() } : {}),
      ...(typeof rec.slice === 'string' && rec.slice.trim() ? { slice: rec.slice.trim() } : {}),
      ...(typeof rec.mergedAt === 'string' && rec.mergedAt.trim()
        ? { mergedAt: rec.mergedAt.trim() }
        : {}),
      ...(files && files.length > 0 ? { files } : {})
    });
  }
  const bounded = result.length > MAX_MERGED_COMMITS ? result.slice(-MAX_MERGED_COMMITS) : result;
  return bounded.length > 0 ? bounded : undefined;
}

function normalizeRedEvidence(raw: unknown): RedEvidenceSummary | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const quality = r.quality === 'strong' || r.quality === 'weak' ? r.quality : undefined;
  if (!quality || typeof r.recordedAt !== 'string' || typeof r.prodFingerprintAtRed !== 'string') {
    return undefined;
  }
  return {
    quality,
    recordedAt: r.recordedAt,
    prodFingerprintAtRed: r.prodFingerprintAtRed,
    testFiles: Array.isArray(r.testFiles)
      ? r.testFiles.filter((f): f is string => typeof f === 'string')
      : [],
    failedCount: typeof r.failedCount === 'number' ? r.failedCount : 0,
    ...(typeof r.allowNoRedReason === 'string' ? { allowNoRedReason: r.allowNoRedReason } : {})
  };
}

function normalizeProbeReceipt(raw: unknown): ProbeReceiptSummary | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.probeHash !== 'string' ||
    typeof r.codeFingerprint !== 'string' ||
    typeof r.exitCode !== 'number'
  ) {
    return undefined;
  }
  return {
    probeHash: r.probeHash,
    codeFingerprint: r.codeFingerprint,
    ...(typeof r.specHash === 'string' ? { specHash: r.specHash } : {}),
    exitCode: r.exitCode,
    caseCount: typeof r.caseCount === 'number' ? r.caseCount : 0,
    assertionCount: typeof r.assertionCount === 'number' ? r.assertionCount : 0,
    durationMs: typeof r.durationMs === 'number' ? r.durationMs : 0,
    ...(typeof r.attempts === 'number' ? { attempts: r.attempts } : {}),
    ...(r.adjudication === 'fixed' || r.adjudication === 'spec-gap'
      ? { adjudication: r.adjudication }
      : {}),
    ...(typeof r.adjudicationNote === 'string'
      ? { adjudicationNote: r.adjudicationNote }
      : {}),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date().toISOString(),
    probeFiles: Array.isArray(r.probeFiles)
      ? r.probeFiles.filter((f): f is string => typeof f === 'string')
      : [],
    ...(typeof r.command === 'string' && r.command.trim() ? { command: r.command } : {}),
    ...(r.runnerKind === 'native' || r.runnerKind === 'configured' || r.runnerKind === 'custom'
      ? { runnerKind: r.runnerKind }
      : {})
  };
}

function normalizeReviewRecord(raw: unknown): ChangeReviewRecord | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const stage1 =
    r.stage1 === 'pass' || r.stage1 === 'fail' || r.stage1 === 'skipped'
      ? r.stage1
      : undefined;
  const stage2 = r.stage2 === 'pass' || r.stage2 === 'fail' ? r.stage2 : undefined;
  const tier =
    r.tier === 'light' || r.tier === 'standard' || r.tier === 'strict'
      ? r.tier
      : undefined;
  const computedTier =
    r.computedTier === 'light' ||
    r.computedTier === 'standard' ||
    r.computedTier === 'strict'
      ? r.computedTier
      : undefined;
  const reviewer =
    r.reviewer === 'subagent' || r.reviewer === 'host' || r.reviewer === 'self-fallback'
      ? r.reviewer
      : undefined;
  const degraded = typeof r.degraded === 'boolean' ? r.degraded : undefined;
  const overrideReason =
    typeof r.overrideReason === 'string' ? r.overrideReason : undefined;
  const fingerprint = typeof r.fingerprint === 'string' ? r.fingerprint : undefined;
  const artifactsFingerprint =
    typeof r.artifactsFingerprint === 'string' ? r.artifactsFingerprint : undefined;
  const refreshCount =
    typeof r.refreshCount === 'number' && Number.isFinite(r.refreshCount) && r.refreshCount >= 0
      ? Math.floor(r.refreshCount)
      : undefined;
  const postReviewFix =
    typeof r.postReviewFix === 'boolean' ? r.postReviewFix : undefined;
  const updatedAt = typeof r.updatedAt === 'string' ? r.updatedAt : undefined;
  const notes = typeof r.notes === 'string' ? r.notes : undefined;
  const deferred = Array.isArray(r.deferred)
    ? r.deferred
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    : undefined;
  const deferApproved =
    typeof r.deferApproved === 'boolean' ? r.deferApproved : undefined;
  if (!stage1 && !stage2 && !fingerprint && !notes) return undefined;
  return {
    ...(stage1 ? { stage1 } : {}),
    ...(stage2 ? { stage2 } : {}),
    ...(tier ? { tier } : {}),
    ...(computedTier ? { computedTier } : {}),
    ...(reviewer ? { reviewer } : {}),
    ...(degraded !== undefined ? { degraded } : {}),
    ...(overrideReason ? { overrideReason } : {}),
    ...(fingerprint ? { fingerprint } : {}),
    ...(artifactsFingerprint ? { artifactsFingerprint } : {}),
    ...(refreshCount !== undefined ? { refreshCount } : {}),
    ...(postReviewFix !== undefined ? { postReviewFix } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    ...(notes ? { notes } : {}),
    ...(deferred && deferred.length > 0 ? { deferred } : {}),
    ...(deferApproved !== undefined ? { deferApproved } : {})
  };
}
