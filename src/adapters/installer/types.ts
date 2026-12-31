import type { SpecRuleConfig, ToolAdapterDefinition } from '../../types.js';

export interface InstallAdaptersOptions {
  projectRoot: string;
  config: SpecRuleConfig;
  tools: ToolAdapterDefinition[];
  useSymlink?: boolean;
  gitignoreAdapters?: boolean;
  localOnly?: boolean;
  dryRun?: boolean;
  protectUserEdits?: boolean;
  onBeforeWriteProtocol?: () => void;
}

export interface InstallAdaptersResult {
  syncedSkillDirs: string[];
  writtenFiles: string[];
  updatedInstructionFiles: string[];
  prunedPaths: string[];
  warnings: string[];
  createdFiles?: string[];
  updatedFiles?: string[];
  unchangedFiles?: string[];
  skippedModifiedFiles?: string[];
}

export interface UninstallAdaptersResult {
  removedPaths: string[];
  cleanedInstructionFiles: string[];
  purgedSpecsDir: boolean;
}
