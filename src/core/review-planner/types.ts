import type { BehaviorDomain, ReviewTier, WorkflowMode } from '../../types.js';
import type { resolveGitProjectContext, resolveVerifiedBaselineDiffRange } from '../git-commits.js';

export type ReviewExecutionMode =
  | 'self-structured'
  | 'in-session-second-pass'
  | 'single-blind-probe-subagent';

export interface ReviewRiskHit {
  file: string;
  level: 'standard' | 'strict';
  reason: string;
}

export interface ReviewBrief {
  changeId: string;
  plan: ReviewPlan;
  maxLines: number;
  totalLines: number;
  truncated: boolean;
  truncatedFiles: string[];
  lines: string[];
  text: string;
}

export interface ReviewPlan {
  changeId: string;
  mode: WorkflowMode;
  computedTier: ReviewTier;
  recommendedExecution: ReviewExecutionMode;
  outputBudgetLines: number;
  riskFloor: ReviewTier;
  sizeFloor: ReviewTier;
  tierReasons: string[];
  productionFiles: string[];
  untrackedProductionFiles: string[];
  changedProductionLines: number;
  scenarioCount: number;
  riskHits: ReviewRiskHit[];
  allChangedFiles: string[];
  untrackedFiles: string[];
  quickScopeWarnings: string[];
  forbiddenQuickPathsHit: string[];
  behaviorDomains: BehaviorDomain[];
  failureClassChecklist: string[];
  noTestRerunDirective: string;
}

const TIER_RANK: Record<ReviewTier, number> = {
  light: 0,
  standard: 1,
  strict: 2
};

export function compareReviewTier(a: ReviewTier, b: ReviewTier): number {
  return TIER_RANK[a] - TIER_RANK[b];
}

export function maxReviewTier(a: ReviewTier, b: ReviewTier): ReviewTier {
  return TIER_RANK[a] >= TIER_RANK[b] ? a : b;
}

export interface WorkspaceDiffSnapshot {
  trackedChangedLines: Map<string, number>;
  untrackedFiles: string[];
  untrackedAbsPathByRel: Map<string, string>;
  addedTextByFile: Map<string, string>;
  gitCtx?: ReturnType<typeof resolveGitProjectContext>;
  baseline?: ReturnType<typeof resolveVerifiedBaselineDiffRange>;
}
