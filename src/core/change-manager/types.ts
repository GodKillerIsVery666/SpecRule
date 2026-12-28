import type {
  ChangeMetadata,
  ChangeReviewRecord,
  MergeDeltaStats,
  ResolvedLanguage,
  ReviewerKind,
  ReviewStage1Status,
  ReviewStageStatus,
  ReviewTier,
  WorkflowMode
} from '../../types.js';
import type { TestBlockSnapshot } from '../red-receipt.js';

export interface CreateChangeOptions {
  id: string;
  title?: string;
  mode?: WorkflowMode;
  capability?: string;
  noTasks?: boolean;
  touchGlobs?: string[];
  lang: ResolvedLanguage;
}

export interface CreateChangeResult {
  changeId: string;
  changeDir: string;
  createdFiles: string[];
}

export { DEFAULT_STALE_CHANGE_DAYS, getChangeStaleDays } from '../validator.js';

export interface AbandonCleanedWorktreeRecord {
  slice?: string;
  worktreePath: string | null;
  branch: string | null;
  headSha?: string;
  forced: boolean;
}

export interface AbandonChangeResult {
  changeId: string;
  abandonedDir: string;
  reason: string;
  abandonedAt: string;
  cleanedWorktrees?: AbandonCleanedWorktreeRecord[];
}

export interface LivingSpecSummary {
  capability: string;
  requirementCount: number;
  scenarioCount: number;
  filePath: string;
}

export interface RecordReviewOptions {
  stage1?: ReviewStageStatus;
  stage2?: ReviewStageStatus;
  noStage1?: boolean;
  tier?: ReviewTier;
  overrideTier?: string;
  reviewer?: ReviewerKind;
  allowDegraded?: boolean;
  notes?: string;
  defer?: string[];
  deferApproved?: boolean;
  adjudicateProbe?: 'fixed' | 'spec-gap';
  probeAdjudicationNote?: string;
}

export interface RecordReviewResult {
  changeId: string;
  review: ChangeReviewRecord;
  computedTier: ReviewTier;
  evidencePath: string;
  warnings: string[];
}

export interface ReviewedWorkspaceSnapshot {
  version: 2;
  counterVersion: 2;
  artifactsFingerprint: string;
  livingSpecsHash: string;
  configHash: string;
  storesHash: string;
  specIndexHash: string;
  redReceiptPresent: boolean;
  redReceiptSha256: string | null;
  allowNoRedReasonAtReview?: string;
  prodFiles: Record<string, string>;
  testFiles: Record<
    string,
    {
      testCount: number;
      assertionCount: number;
      lineCount: number;
      skipCount?: number;
      blocks?: TestBlockSnapshot[];
    }
  >;
  sensitiveFiles: Record<string, string>;
  oversizedFiles: Record<string, { sha256: string; size: number; kind: 'prod' | 'test' | 'sensitive' }>;
  symlinks?: Record<string, string>;
}

export interface RefreshReviewResult {
  changeId: string;
  changedProdFiles: string[];
  changedProdLines: number;
  refreshCount: number;
  fingerprint: string;
  artifactsFingerprint: string;
  evidencePath: string;
}

export interface UpgradeModeResult {
  changeId: string;
  previousMode: WorkflowMode;
  mode: WorkflowMode;
  createdFiles: string[];
}

export interface ArchiveChangeOptions {
  dryRun?: boolean;
  skipSpecs?: boolean;
  force?: boolean;
  /**
   * When true (CLI non-TTY invocations), strict-tier changes MUST have a genuine passing
   * probe receipt and cannot be closed via self-declared degraded/override/spec-gap metadata.
   */
  enforceNonTtyStrictSeal?: boolean;
}

export interface ArchiveChangeResult {
  changeId: string;
  archiveDir: string;
  mergedCapabilities: Array<{
    capability: string;
    stats: MergeDeltaStats;
    warnings: string[];
  }>;
  dryRun: boolean;
  skippedSpecs: boolean;
  warnings: string[];
  postArchiveValidation?: {
    valid: boolean;
    errors: string[];
  };
}

export interface SyncChangeSpecsOptions {
  dryRun?: boolean;
  force?: boolean;
}

export interface SyncChangeSpecsResult {
  changeId: string;
  mergedCapabilities: Array<{
    capability: string;
    stats: MergeDeltaStats;
    warnings: string[];
  }>;
  dryRun: boolean;
}

export interface MigrateOpenSpecResult {
  found: boolean;
  copiedSpecs: number;
  copiedChanges: number;
  copiedArchives: number;
  dryRun: boolean;
}
