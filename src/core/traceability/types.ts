export interface ParsedScenarioTag {
  id: string | null;
  capability: string;
  requirement: string;
  name: string;
  isNegativeOrBoundary: boolean;
  file: string;
  line: number;
}

export interface ScenarioTraceMatch {
  scenarioId: string;
  file: string;
  line: number;
  declaration: string;
  skipped: boolean;
  /** True when matched inside the change's priority test file set (RED/merged/dirty/touchGlobs). */
  fromPriority?: boolean;
}

export interface TraceabilityReport {
  scenarios: ParsedScenarioTag[];
  explicitIds: string[];
  mapped: ScenarioTraceMatch[];
  unmappedIds: string[];
  skippedIds: string[];
  orphanTags: string[];
  hasNegativeScenario: boolean;
  /** Deduplicated test files matched strictly inside the change's priority set (never full-repo fallback). */
  priorityMappedFiles: string[];
}

export interface DiffToTestAudit {
  changedProdFiles: string[];
  changedTestFiles: string[];
  exportedSymbols: string[];
  referencedExports: string[];
  unreferencedExports: string[];
  addedThrowOrGuardLines: number;
  addedNegativeAssertions: number;
  addedTestCases: number;
  deletedTestFiles: string[];
  shrunkTestFiles: Array<{ file: string; before: number; after: number }>;
  summaryLines: string[];
}


export const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  'specrule'
]);

export const RUST_CHAR_LIT_RE = /^'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\}|.)|[^'\\\n])'/;
