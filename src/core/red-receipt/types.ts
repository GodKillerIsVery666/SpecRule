import type { RedReceiptQuality } from '../../types.js';

export const RED_RECEIPT_FILE = '.red-receipt.json';

export const RED_SHELL_METACHAR_RE = /[|&;<>`$%^!()\r\n]/;

export const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'obj',
  'target',
  '__pycache__',
  '.pytest_cache',
  'coverage',
  '.next',
  '.nuxt',
  'specrule'
]);

export interface TestBlockSnapshot {
  id: string;
  normalizedBody: string;
  assertionTokens?: string[];
  headerContext?: string;
  blockKind?: 'js' | 'python' | 'c-family';
  normalizedLines?: string[];
}

export interface TopLevelShadowEntry {
  reason: string;
  statement: string;
}

export interface RedTestFileSnapshot {
  relPath: string;
  sha256: string;
  assertionCount: number;
  blocks: TestBlockSnapshot[];
  importStatements?: string[];
  importedIdentifiers?: string[];
  outsideSkeleton?: string;
  baselineTopLevelShadowEntries?: TopLevelShadowEntry[];
}

export interface RedReceipt {
  version: 1;
  changeId: string;
  recordedAt: string;
  command: string;
  exitCode: number;
  quality: 'strong' | 'weak';
  classificationReason: string;
  prodFingerprintAtRed: string;
  baseShaAtRed?: string;
  failedCount: number;
  outputTail: string;
  testFiles: RedTestFileSnapshot[];
}

export interface RedVerificationCheck {
  present: boolean;
  valid: boolean;
  quality: RedReceiptQuality | 'missing';
  prodChanged: boolean;
  tamperedFiles: string[];
  droppedBlocks: string[];
  reason: string;
  receipt?: RedReceipt;
}

export interface ExtractedBlockSpan {
  id: string;
  start: number;
  end: number;
  blockKind: 'js' | 'python' | 'c-family';
}

export interface MissingEsmExportMatch {
  moduleSpecifier: string;
  exportName: string;
}

export const MAX_BARE_SIBLING_WORKTREES = 32;

export interface GitWorktreeListEntry {
  worktree: string;
  bare: boolean;
  prunable: boolean;
}

export interface EsmStaticImportBinding {
  testRelPath: string;
  specifier: string;
  exportName: string;
  resolvedAbsPath: string | null;
}
