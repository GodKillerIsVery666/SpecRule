import type { MergedCommitRecord, ResolvedLanguage } from '../../types.js';

export const SPEC_INDEX_FILE = 'spec-index.json';

export interface SpecDecisionEntry {
  changeId: string;
  summary: string;
  updatedAt: string;
}

export interface ContractTestBaseline {
  file: string;
  baselineTestCount: number;
  /** Counter schema version (`2` = extension-gated 8-language comment/skip-aware counter; omitted = legacy v1). */
  counterVersion?: number;
}

export interface SpecIndexEntry {
  capability: string;
  specPath: string;
  source?: string;
  readOnly?: boolean;
  paths: string[];
  dirPrefixes: string[];
  aliases: string[];
  invariants: string[];
  keywords: string[];
  guardrailScopes?: string[];
  contractTests?: ContractTestBaseline[];
  recentDecisions: SpecDecisionEntry[];
  updatedAt: string;
}

export interface SpecIndexFile {
  version: 1;
  updatedAt: string;
  capabilities: Record<string, SpecIndexEntry>;
}

export interface MatchedSpecContext {
  capability: string;
  specPath: string;
  source?: string;
  readOnly?: boolean;
  matchReason: string;
  invariants: string[];
  contractTests: ContractTestBaseline[];
  recentDecisions: SpecDecisionEntry[];
  indexedPaths: string[];
}

export interface ActiveChangeOverlap {
  changeId: string;
  capabilities: string[];
}

export interface SpecContextQueryResult {
  queryPaths: string[];
  autoDetectedFromGit: boolean;
  matchedSpecs: MatchedSpecContext[];
  activeOverlaps: ActiveChangeOverlap[];
  totalLivingSpecs: number;
  storeWarnings: string[];
  missingStores: string[];
  renderedLines: string[];
  renderedText: string;
}

export interface LivingContractViolation {
  capability: string;
  file: string;
  code: 'CONTRACT_TEST_SHRINK';
  message: string;
}

export interface AuditedContractMigration {
  capability: string;
  from: string;
  to: string;
  oldBaselineCount: number;
  newTestCount: number;
  hasRemovedRequirements: boolean;
}

export interface AuditedContractRetirement {
  capability: string;
  file: string;
  reason: string;
  oldBaselineCount: number;
}

export interface LivingContractIntegrityResult {
  ok: boolean;
  checkedContracts: number;
  violations: LivingContractViolation[];
  matchedInvariants: string[];
  appliedMigrations: AuditedContractMigration[];
  appliedRetirements: AuditedContractRetirement[];
}

export interface UpdateSpecIndexOptions {
  changeId: string;
  capabilities: string[];
  summary: string;
  explicitPaths?: string[];
  changeDir?: string;
  baseSha?: string;
  baseTree?: string;
  mergedCommits?: readonly MergedCommitRecord[];
}

export interface RawContractMigrationDirective {
  from: string;
  to: string;
}

export interface RawContractRetirementDirective {
  file: string;
  reason: string;
}
