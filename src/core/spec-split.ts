export { executeSpecSplit, loadSplitPlanFromFile, type ExecuteSpecSplitOptions } from './spec-split/executor.js';
export {
  computeNormalizedSpecDigest,
  countLivingSpecMetrics,
  dissectLivingSpec,
  extractGuardrailDirectives,
  normalizeFullInvariantBlockKey,
  normalizeGuardrailKey,
  renderSplitLivingSpec
} from './spec-split/parser.js';
export { generateSpecSplitPlan } from './spec-split/planner.js';
export type {
  DissectedLivingSpec,
  ParsedInvariantBlock,
  ParsedRequirementBlock,
  SpecSplitPlan,
  SpecSplitResult,
  SplitPlanReportTarget,
  SplitTargetPlan
} from './spec-split/types.js';
