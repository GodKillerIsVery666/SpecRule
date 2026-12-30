export type LanguageCode = 'en' | 'zh-CN' | 'auto';
export type ResolvedLanguage = 'en' | 'zh-CN';
export type WorkflowMode = 'full' | 'quick';
export type ChangePhase =
  | 'explore'
  | 'propose'
  | 'execute'
  | 'verify'
  | 'review'
  | 'archive';

export type GuardMode = 'off' | 'warn' | 'block';
export type EvidenceStatus = 'valid' | 'failed' | 'stale' | 'missing' | 'unverified';
export type ReviewStageStatus = 'pass' | 'fail';
export type ReviewStage1Status = ReviewStageStatus | 'skipped';
export type ReviewTier = 'light' | 'standard' | 'strict';
export type ReviewerKind = 'subagent' | 'host' | 'self-fallback';
export type BehaviorDomain = 'parsing-boundary' | 'numeric' | 'auth' | 'concurrency';
export type RedReceiptQuality = 'strong' | 'weak' | 'invalid';

export type StoresMissingPolicy = 'warn' | 'error';

export interface SpecStoreConfig {
  name: string;
  /** Read-only local or monorepo relative/absolute path containing specs/ (or subdir) */
  path?: string;
  /** Read-only Git repository URL (reuses host Git credentials; never writes back) */
  git?: string;
  /** Optional Git branch / tag / commit ref */
  ref?: string;
  /** Optional subdirectory inside the store containing capability spec folders (default: specs or root) */
  subdir?: string;
}

export interface ExtraArtifactRule {
  file: string;
  requiredIn: 'full' | 'quick' | 'all';
  description?: string;
}

export interface WorkflowRulesConfig {
  requireTdd: boolean;
  requireWorktree: boolean;
  requireTwoStageReview: boolean;
  requireVerificationEvidence: boolean;
  guardMode: GuardMode;
  guardDestructiveGit?: boolean;
  autoPromptFlow: boolean;
  gitignoreAdapters?: boolean;
  localOnly?: boolean;
  staleDays?: number;
  storesOnMissing?: StoresMissingPolicy;
  riskGlobs?: string[];
  quickForbiddenPaths?: string[];
  extraArtifacts: ExtraArtifactRule[];
}

export interface VerificationConfig {
  testCommand?: string;
  lintCommand?: string;
  buildCommand?: string;
  /** Optional repo-contained directory for mounting compiled-language adversarial probes (C#/Java/Kotlin/C++/Rust). */
  probeTargetDir?: string;
  /** Optional custom command for executing adversarial probes (protected by local trust gate). */
  probeCommand?: string;
  /** Optional custom regex patterns recognized as test assertions (ReDoS-guarded). */
  extraAssertionPatterns?: string[];
  /** Idle silence hang-detection threshold in ms (default 300000 = 5m; 0 disables). */
  idleTimeoutMs?: number;
  /** Optional hard wall-clock ceiling in ms (default 0 = unlimited). */
  maxTimeoutMs?: number;
  /** @deprecated Legacy total-timeout alias mapped to maxTimeoutMs when maxTimeoutMs is unset. */
  timeoutMs?: number;
  inputs?: string[];
}

export interface SpecRuleConfig {
  version: number;
  language: LanguageCode;
  defaultMode: WorkflowMode;
  tools: string[];
  workflow: WorkflowRulesConfig;
  verification: VerificationConfig;
  stores?: SpecStoreConfig[];
}

export interface ChangeReviewRecord {
  stage1?: ReviewStage1Status;
  stage2?: ReviewStageStatus;
  tier?: ReviewTier;
  computedTier?: ReviewTier;
  reviewer?: ReviewerKind;
  degraded?: boolean;
  overrideReason?: string;
  deferred?: string[];
  deferApproved?: boolean;
  fingerprint?: string;
  artifactsFingerprint?: string;
  refreshCount?: number;
  postReviewFix?: boolean;
  updatedAt?: string;
  notes?: string;
}

export interface RedEvidenceSummary {
  quality: 'strong' | 'weak';
  recordedAt: string;
  prodFingerprintAtRed: string;
  testFiles: string[];
  failedCount: number;
  allowNoRedReason?: string;
}

export interface ProbeReceiptSummary {
  probeHash: string;
  codeFingerprint: string;
  specHash?: string;
  exitCode: number;
  caseCount: number;
  assertionCount: number;
  durationMs: number;
  attempts?: number;
  adjudication?: 'fixed' | 'spec-gap';
  adjudicationNote?: string;
  updatedAt: string;
  probeFiles: string[];
  command?: string;
  runnerKind?: 'native' | 'configured' | 'custom';
}

export interface WorktreeSliceRecord {
  worktree: string;
  branch: string;
  baseSha?: string;
  touchGlobs?: string[];
}

export interface MergedCommitRecord {
  baseSha: string;
  mergeSha: string;
  branch?: string;
  slice?: string;
  mergedAt?: string;
  files?: string[];
}

export interface ChangeMetadata {
  id: string;
  title: string;
  mode: WorkflowMode;
  phase: ChangePhase;
  createdAt: string;
  updatedAt: string;
  branch?: string;
  worktree?: string;
  baseSha?: string;
  baseTree?: string;
  worktreeSlices?: Record<string, WorktreeSliceRecord>;
  mergedCommits?: MergedCommitRecord[];
  touchGlobs?: string[];
  affects?: string[];
  verifiedAt?: string;
  verifiedFingerprint?: string;
  verifiedArtifactsFingerprint?: string;
  verifiedCommandsDigest?: string;
  verifiedTasksSnapshot?: string;
  escalatedFromQuick?: boolean;
  escalatedFromQuickAt?: string;
  syncedAt?: string;
  syncedCapabilities?: string[];
  redEvidence?: RedEvidenceSummary;
  probe?: ProbeReceiptSummary;
  review?: ChangeReviewRecord;
  forced?: boolean;
  forcedAt?: string;
}

export interface SpecScenario {
  name: string;
  body: string;
  line: number;
}

export interface SpecRequirement {
  name: string;
  rawHeading: string;
  body: string;
  scenarios: SpecScenario[];
  line: number;
}

export interface ParsedLivingSpec {
  preamble: string;
  requirementsHeading: string;
  requirements: SpecRequirement[];
  invariants?: string[];
  trailing: string;
}

export type DeltaSectionType =
  | 'ADDED'
  | 'MODIFIED'
  | 'REMOVED'
  | 'RENAMED'
  | 'INVARIANTS'
  | 'REMOVED_INVARIANTS';

export interface DeltaRename {
  from: string;
  to: string;
  line: number;
}

export interface DeltaRenameError {
  line: number;
  message: string;
}

export interface DeltaRemovedInvariant {
  target: string;
  reason: string;
  line: number;
}

export interface ParsedDeltaSpec {
  added: SpecRequirement[];
  modified: SpecRequirement[];
  removed: SpecRequirement[];
  renamed: DeltaRename[];
  invariants?: string[];
  removedInvariants?: DeltaRemovedInvariant[];
  removedInvariantErrors?: DeltaRenameError[];
  renameErrors?: DeltaRenameError[];
  unknownSections: string[];
}

export interface MergeDeltaStats {
  added: number;
  modified: number;
  removed: number;
  renamed: number;
  unchanged?: number;
  invariantsRemoved?: number;
}

export interface MergeDeltaResult {
  mergedMarkdown: string;
  stats: MergeDeltaStats;
  warnings: string[];
  errors: string[];
}

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  severity: ValidationSeverity;
  code: string;
  file?: string;
  line?: number;
  message: string;
}

export interface ValidationResult {
  target: string;
  valid: boolean;
  issues: ValidationIssue[];
}

export interface TaskItem {
  text: string;
  done: boolean;
  line: number;
}

export interface TaskSummary {
  total: number;
  completed: number;
  pending: number;
  items: TaskItem[];
}

export interface ArtifactPresence {
  proposal: boolean;
  design: boolean;
  tasks: boolean;
  evidence: boolean;
  deltaSpecs: string[];
}

export interface ChangeSummary {
  id: string;
  title: string;
  mode: WorkflowMode;
  phase: ChangePhase;
  createdAt: string;
  updatedAt: string;
  artifacts: ArtifactPresence;
  tasks: TaskSummary;
  evidenceStatus: EvidenceStatus;
  hasVerificationEvidence: boolean;
  reviewPassed: boolean;
  reviewDegraded?: boolean;
  recommendedNext: string;
}

export type ToolTier = 'flagship' | 'mainstream' | 'china' | 'universal';
export type ToolMaturity = 'verified' | 'community';
export type ToolEnforcementTier = 'L0-soft-rules' | 'L2-native-hooks';

export interface ToolAdapterDefinition {
  id: string;
  name: string;
  nameZh: string;
  tier: ToolTier;
  maturity: ToolMaturity;
  description: string;
  descriptionZh: string;
  /** Primary directory checked to auto-detect whether the repo already uses this tool */
  detectPaths: string[];
  /** Relative skill directory where specrule-* skills are synced (null means universal .agents/skills only) */
  skillsDir: string | null;
  /** Optional slash command directory */
  commandsDir?: string;
  /** Command file naming pattern */
  commandStyle?: 'claude-nested' | 'prefixed-md' | 'copilot-prompt';
  /** Optional dedicated rule file created for this tool */
  ruleFile?: {
    path: string;
    format: 'markdown' | 'cursor-mdc';
  };
  /** Optional shared instruction file updated with a managed block */
  instructionFile?: {
    path: string;
    maxBytesHint?: number;
  };
  /** Whether to install native hooks or plugin manifest */
  pluginStyle?: 'claude' | 'antigravity';
}

export interface SkillReferenceFile {
  /** POSIX path relative to the skill directory, e.g. "references/implementer-prompt.md" */
  relPath: string;
  content: string;
}

export interface SkillDocument {
  id: string;
  name: string;
  description: string;
  content: string;
  sourcePath: string;
  references: SkillReferenceFile[];
}
