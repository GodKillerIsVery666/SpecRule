export {
  compareReviewTier,
  maxReviewTier,
  type ReviewBrief,
  type ReviewExecutionMode,
  type ReviewPlan,
  type ReviewRiskHit
} from './review-planner/types.js';
export {
  detectBehaviorDomains,
  hasStrictRiskSignal,
  isProductionSourcePath,
  isTestSourcePath,
  matchesSimpleGlob
} from './review-planner/risk-rules.js';
export { computeReviewPlan } from './review-planner/plan-engine.js';
export {
  buildReviewBrief,
  isHostPytestAvailable,
  PYTHON_NO_PYTEST_PROBE_HINT,
  REVIEW_BRIEF_FILE,
  writeReviewBriefFile,
  type BuildReviewBriefOptions
} from './review-planner/brief-builder.js';
