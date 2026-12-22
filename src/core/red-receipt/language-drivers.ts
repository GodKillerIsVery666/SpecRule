import type { CommentLexStyle } from '../lexer.js';

export type LanguageId =
  | 'js'
  | 'python'
  | 'go'
  | 'rust'
  | 'java'
  | 'csharp'
  | 'cpp'
  | 'kotlin';

export interface RedCommandSpecializationResult {
  exe: string;
  args: string[];
}

export interface RedCommandSpecializationContext {
  projectRoot: string;
  canonicalRoot: string;
  scopedTokens: string[];
  baseTokens: string[];
}

export interface LanguageDriver {
  readonly id: LanguageId;
  readonly displayName: string;
  readonly extensions: readonly string[];
  readonly commentStyle: CommentLexStyle;
  readonly defaultProbeFileHint: string;
  readonly testFilePatterns: readonly RegExp[];
  readonly redSpecializationRunners: readonly string[];
  /**
   * Optional table-driven hook for safe single-target RED command specialization.
   * Built-in drivers expose their supported runner names here and Phase 3 / v0.8.x
   * can attach language-specific specializers without bloating a single monolith file.
   */
  specializeRedCommand?: (
    ctx: RedCommandSpecializationContext
  ) => RedCommandSpecializationResult | null;
}

const DRIVERS: readonly LanguageDriver[] = [
  {
    id: 'js',
    displayName: 'JavaScript / TypeScript',
    extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
    commentStyle: 'c-family',
    defaultProbeFileHint: '.probes/__sr_probe_adversarial.test.ts',
    testFilePatterns: [/\.(?:test|spec)\.[cm]?[jt]sx?$/i],
    redSpecializationRunners: ['vitest', 'jest', 'node --test']
  },
  {
    id: 'python',
    displayName: 'Python',
    extensions: ['.py'],
    commentStyle: 'python',
    defaultProbeFileHint: '.probes/__sr_probe_adversarial.py (unittest.TestCase)',
    testFilePatterns: [/(?:^|\/)test_[^/]+\.py$/i, /_test\.py$/i],
    redSpecializationRunners: ['pytest', 'unittest']
  },
  {
    id: 'go',
    displayName: 'Go',
    extensions: ['.go'],
    commentStyle: 'c-family',
    defaultProbeFileHint: '.probes/sr_probe_adversarial_test.go',
    testFilePatterns: [/_test\.go$/i],
    redSpecializationRunners: ['go test']
  },
  {
    id: 'rust',
    displayName: 'Rust',
    extensions: ['.rs'],
    commentStyle: 'c-family',
    defaultProbeFileHint: '.probes/__sr_probe_adversarial.rs',
    testFilePatterns: [/(?:^|\/)tests\/[^/]+\.rs$/i, /_test\.rs$/i],
    redSpecializationRunners: ['cargo test']
  },
  {
    id: 'java',
    displayName: 'Java',
    extensions: ['.java'],
    commentStyle: 'c-family',
    defaultProbeFileHint: '.probes/SrProbeAdversarialTest.java',
    testFilePatterns: [/Tests?\.java$/i],
    redSpecializationRunners: ['mvn test', 'gradle test']
  },
  {
    id: 'kotlin',
    displayName: 'Kotlin',
    extensions: ['.kt', '.kts'],
    commentStyle: 'c-family',
    defaultProbeFileHint: '.probes/SrProbeAdversarialTest.kt',
    testFilePatterns: [/Tests?\.kt$/i],
    redSpecializationRunners: ['gradle test', 'mvn test']
  },
  {
    id: 'csharp',
    displayName: 'C# / .NET',
    extensions: ['.cs'],
    commentStyle: 'c-family',
    defaultProbeFileHint: '.probes/__sr_probe_adversarial.cs',
    testFilePatterns: [/Tests?\.cs$/i],
    redSpecializationRunners: ['dotnet test']
  },
  {
    id: 'cpp',
    displayName: 'C / C++',
    extensions: ['.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx'],
    commentStyle: 'c-family',
    defaultProbeFileHint: '.probes/__sr_probe_adversarial.cpp',
    testFilePatterns: [/(?:_test|Test)\.(?:c|cc|cpp|cxx)$/i],
    redSpecializationRunners: ['ctest']
  }
];

const BY_ID = new Map<LanguageId, LanguageDriver>(DRIVERS.map((d) => [d.id, d]));
const BY_EXT = new Map<string, LanguageDriver>();
for (const driver of DRIVERS) {
  for (const ext of driver.extensions) {
    BY_EXT.set(ext.toLowerCase(), driver);
  }
}

export const LANGUAGE_DRIVERS: ReadonlyMap<LanguageId, LanguageDriver> = BY_ID;

export function getAllLanguageDrivers(): readonly LanguageDriver[] {
  return DRIVERS;
}

export function getLanguageDriverById(id: LanguageId): LanguageDriver | undefined {
  return BY_ID.get(id);
}

export function getLanguageDriverByExt(extOrPath: string): LanguageDriver | undefined {
  const raw = extOrPath.trim().toLowerCase();
  if (!raw) return undefined;
  const hasSep = raw.includes('/') || raw.includes('\\');
  if (!hasSep && raw.startsWith('.') && BY_EXT.has(raw)) {
    return BY_EXT.get(raw);
  }
  const lastSep = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
  const base = lastSep >= 0 ? raw.slice(lastSep + 1) : raw;
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0) return undefined;
  return BY_EXT.get(base.slice(dotIdx));
}
