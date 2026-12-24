export interface SplitTargetPlan {
  capability: string;
  append?: boolean;
  requirements: string[];
  invariants: string[];
  guardrails?: string[];
  contractTests?: string[];
  paths?: string[];
}

export interface SpecSplitPlan {
  planVersion: 1;
  source: string;
  sourceDigest: string;
  maxLines?: number;
  maxInvariants?: number;
  targets: SplitTargetPlan[];
}

export interface SplitPlanReportTarget {
  capability: string;
  append: boolean;
  requirementCount: number;
  scenarioCount: number;
  invariantCount: number;
  guardrailCount: number;
  contractTestCount: number;
  pathCount: number;
  estimatedLines: number;
}

export interface SpecSplitResult {
  ok: boolean;
  dryRun: boolean;
  source: string;
  sourceDigest: string;
  targets: SplitPlanReportTarget[];
  writtenFiles: string[];
  warnings: string[];
}

export interface ParsedRequirementBlock {
  name: string;
  normKey: string;
  rawHeading: string;
  rawBlock: string;
  scenarioCount: number;
  guardrails: string[];
}

export interface ParsedInvariantBlock {
  rawBlock: string;
  normKey: string;
  firstLine: string;
}

export interface DissectedLivingSpec {
  preamble: string;
  requirementsHeading: string;
  requirements: ParsedRequirementBlock[];
  duplicateRequirementNames: string[];
  invariants: ParsedInvariantBlock[];
  guardrails: string[];
  trailingProse: string;
  totalScenarios: number;
  sourceDigest: string;
}
