// Thin backward-compatible facade over modularized `src/core/traceability/*` submodules.
export type {
  DiffToTestAudit,
  ParsedScenarioTag,
  ScenarioTraceMatch,
  TraceabilityReport
} from './traceability/types.js';
export {
  collectChangeScenarios,
  extractInvariantsFromMarkdown,
  extractScenarioIdFromHeading,
  extractScenarioIdsFromMarkdown,
  isNegativeOrBoundaryScenario,
  normalizeInvariantKey
} from './traceability/spec-tags.js';
export {
  collectChangePriorityTestFiles,
  scanScenarioTraceability
} from './traceability/scenario-scan.js';
export {
  countTestCases,
  countTestCasesLegacyV1
} from './traceability/test-counter.js';
export { computeDiffToTestAudit } from './traceability/diff-audit.js';
