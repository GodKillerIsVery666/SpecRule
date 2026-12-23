import type { SpecRuleConfig, ToolAdapterDefinition } from '../../types.js';

export interface InstallAdaptersOptions {
  projectRoot: string;
  config: SpecRuleConfig;
  tools: ToolAdapterDefinition[];
  useSymlink?: boolean;
  gitignoreAdapters?: boolean;
  localOnly?: boolean;
}

export interface InstallAdaptersResult {
  syncedSkillDirs: string[];
  writtenFiles: string[];
  updatedInstructionFiles: string[];
  prunedPaths: string[];
  warnings: string[];
}

export interface UninstallAdaptersResult {
  removedPaths: string[];
  cleanedInstructionFiles: string[];
  purgedSpecsDir: boolean;
}
