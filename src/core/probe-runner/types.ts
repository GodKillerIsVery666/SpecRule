import type { ProbeReceiptSummary } from '../../types.js';

export const PROBES_DIR_NAME = '.probes';
export const PROBE_RECEIPT_FILE = 'receipt.json';
export const MAX_PROBE_FILES = 1;
export const MAX_PROBE_CASES = 4;
export const MAX_PROBE_ASSERTIONS = 12;
export const MAX_PROBE_LINES = 150;
export const MAX_PROBE_ATTEMPTS = 2;

export interface RunProbesOptions {
  command?: string;
  timeoutMs?: number;
}

export interface RunProbesResult {
  changeId: string;
  receipt: ProbeReceiptSummary;
  passed: boolean;
  command: string;
  outputTail: string;
  receiptPath: string;
  evidencePath: string;
}

export interface PromoteProbesResult {
  changeId: string;
  promotedFiles: Array<{ from: string; to: string }>;
}

export const PROBE_FILE_REGEX =
  /(?:^__sr_probe_[A-Za-z0-9._-]*\.(?:(?:test|spec)\.[a-z0-9]+|py|go|rs|c|cc|cpp|cxx|cs|java|kt)$|^test_sr_probe_[A-Za-z0-9._-]*\.py$|^sr_probe_[A-Za-z0-9._-]*_test\.(?:go|rs|c|cc|cpp|cxx)$|^SrProbe[A-Za-z0-9._-]*Tests?\.(?:cs|java|kt)$)/i;

export const TAUTOLOGY_ONLY_REGEX =
  /(?:expect\s*\(\s*(?:true|false|1|0|'[^']*'|"[^"]*")\s*\)\s*\.\s*toBe\s*\(\s*(?:true|false|1|0|'[^']*'|"[^"]*")\s*\)|^\s*assert\s+True\b|\bself\.assertTrue\s*\(\s*True\s*\)|\bself\.assertFalse\s*\(\s*False\s*\)|\b(?:debug_)?assert!\s*\(\s*true\s*\)|\b(?:Assert|Assertions)\.(?:True|assertTrue)\s*\(\s*true\s*\)|\b(?:Assert|Assertions)\.(?:False|assertFalse)\s*\(\s*false\s*\))/gm;
export const FORBIDDEN_MOUNT_SEGMENTS = new Set([
  '.git',
  'node_modules',
  'specrule',
  '.agents',
  '.claude',
  '.cursor',
  '.github'
]);
export const WIN_RESERVED_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
export const RUST_NON_PROD_CRATES =
  /^(?:std|core|alloc|proc_macro|test|tests|tokio|serde|serde_json|anyhow|thiserror|pretty_assertions|proptest|rstest|mockall|tempfile)$/i;

export type ProbeHintLang = 'python' | 'go' | 'rust' | 'csharp' | 'java' | 'kotlin' | 'cpp' | 'js';


export interface ProbeRunnerPlan {
  command: string;
  runnerKind: 'native' | 'configured' | 'custom';
  argv?: { bin: string; args: string[] };
  tempFiles: string[];
  createdDirs: string[];
  env?: NodeJS.ProcessEnv;
  isUnittestFallback?: boolean;
  isDotnetNative?: boolean;
  isMavenNative?: boolean;
  isGradleNative?: boolean;
  isGradleStdoutGuard?: boolean;
  gradleExpectedFqns?: string[];
  rustExpectedStems?: string[];
}
