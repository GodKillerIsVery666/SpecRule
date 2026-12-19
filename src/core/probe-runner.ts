import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ProbeReceiptSummary, SpecRuleConfig } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import { computeWorkspaceFingerprint } from './fingerprint.js';
import { stripCommentsPreservingLiterals } from './lexer.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from './paths.js';
import { terminateProcessTree } from './process-monitor.js';
import { countAssertionsInTestContent, extractTestBlocks } from './red-receipt.js';
import {
  extractInvariantsFromMarkdown,
  extractScenarioIdsFromMarkdown
} from './traceability.js';
import { isCommandSetTrusted } from './trust.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from './validator.js';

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

const PROBE_FILE_REGEX =
  /(?:^__sr_probe_[A-Za-z0-9._-]*\.(?:(?:test|spec)\.[a-z0-9]+|py|go|rs|c|cc|cpp|cxx|cs|java|kt)$|^test_sr_probe_[A-Za-z0-9._-]*\.py$|^sr_probe_[A-Za-z0-9._-]*_test\.(?:go|rs|c|cc|cpp|cxx)$|^SrProbe[A-Za-z0-9._-]*Tests?\.(?:cs|java|kt)$)/i;
const FORBIDDEN_TESTS_IMPORT_REGEX = /(?:from\s+['"][^'"]*(?:^|\/)tests\/|require\s*\(\s*['"][^'"]*(?:^|\/)tests\/)/i;
const TAUTOLOGY_ONLY_REGEX =
  /(?:expect\s*\(\s*(?:true|false|1|0|'[^']*'|"[^"]*")\s*\)\s*\.\s*toBe\s*\(\s*(?:true|false|1|0|'[^']*'|"[^"]*")\s*\)|^\s*assert\s+True\b|\bself\.assertTrue\s*\(\s*True\s*\)|\bself\.assertFalse\s*\(\s*False\s*\)|\b(?:debug_)?assert!\s*\(\s*true\s*\)|\b(?:Assert|Assertions)\.(?:True|assertTrue)\s*\(\s*true\s*\)|\b(?:Assert|Assertions)\.(?:False|assertFalse)\s*\(\s*false\s*\))/gm;
const FORBIDDEN_MOUNT_SEGMENTS = new Set([
  '.git',
  'node_modules',
  'specrule',
  '.agents',
  '.claude',
  '.cursor',
  '.github'
]);
const WIN_RESERVED_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const RUST_NON_PROD_CRATES =
  /^(?:std|core|alloc|proc_macro|test|tests|tokio|serde|serde_json|anyhow|thiserror|pretty_assertions|proptest|rstest|mockall|tempfile)$/i;

export function listProbeFiles(projectRoot: string, changeId: string): string[] {
  const probesDir = path.join(getChangeDir(projectRoot, changeId), PROBES_DIR_NAME);
  if (!fs.existsSync(probesDir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(probesDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (PROBE_FILE_REGEX.test(entry.name)) {
      results.push(toPosixPath(path.relative(projectRoot, path.join(probesDir, entry.name))));
    }
  }
  return results.sort();
}

function collectDeclaredSpecTokens(
  changeDir: string
): { specHash: string; scenarioIds: Set<string>; hasInvariants: boolean } {
  const hash = crypto.createHash('sha256');
  const scenarioIds = new Set<string>();
  let hasInvariants = false;

  const microPath = path.join(changeDir, 'spec.md');
  if (fs.existsSync(microPath)) {
    const raw = fs.readFileSync(microPath, 'utf8');
    hash.update(`M:${raw.replace(/\r\n/g, '\n')}\0`);
    for (const id of extractScenarioIdsFromMarkdown(raw)) scenarioIds.add(id.toUpperCase());
    if (extractInvariantsFromMarkdown(raw).length > 0) hasInvariants = true;
  }

  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const sp = path.join(changeDir, 'specs', cap, 'spec.md');
    if (!fs.existsSync(sp)) continue;
    const raw = fs.readFileSync(sp, 'utf8');
    hash.update(`D:${cap}:${raw.replace(/\r\n/g, '\n')}\0`);
    for (const id of extractScenarioIdsFromMarkdown(raw)) scenarioIds.add(id.toUpperCase());
    if (extractInvariantsFromMarkdown(raw).length > 0) hasInvariants = true;
  }

  return {
    specHash: hash.digest('hex').slice(0, 16),
    scenarioIds,
    hasInvariants
  };
}

export function computeChangeSpecHash(changeDir: string): string {
  return collectDeclaredSpecTokens(changeDir).specHash;
}

function countEffectiveCodeLines(normalized: string): number {
  let count = 0;
  let inBlockComment = false;
  for (const rawLine of normalized.split('\n')) {
    let line = rawLine.trim();
    if (!line) continue;
    if (inBlockComment) {
      const endIdx = line.indexOf('*/');
      if (endIdx === -1) continue;
      inBlockComment = false;
      line = line.slice(endIdx + 2).trim();
      if (!line) continue;
    }
    if (line.startsWith('/*')) {
      const endIdx = line.indexOf('*/', 2);
      if (endIdx === -1) {
        inBlockComment = true;
        continue;
      }
      line = line.slice(endIdx + 2).trim();
      if (!line) continue;
    }
    if (line.startsWith('//') || line.startsWith('#')) continue;
    count += 1;
  }
  return count;
}

const PY_STDLIB_OR_TEST =
  /^(?:pytest|unittest|os|sys|re|json|math|time|pathlib|typing|datetime|collections|itertools|functools|dataclasses|tempfile|subprocess|shutil|io|abc|enum|copy|random|hashlib|hmac|base64|uuid|decimal|fractions|asyncio|concurrent|threading|multiprocessing|logging|warnings|inspect|contextlib|tests?)(?:\.|$)/i;

function probeReferencesProdCode(raw: string): boolean {
  // JS / TS imports or require targeting prod directories
  if (
    /(?:from\s+['"][^'"]*(?:\/src\/|\/lib\/|\/dist\/|\/app\/)|import\s+[a-zA-Z0-9_.]+\s+from|require\s*\(\s*['"][^'"]*(?:\/src\/|\/lib\/|\/dist\/))/i.test(
      raw
    )
  ) {
    return true;
  }
  // Python imports (`from pkg.mod import x` or `import pkg.mod`), excluding stdlib/test frameworks
  for (const m of raw.matchAll(
    /^\s*(?:from\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s+import\b|import\s+([a-zA-Z_][a-zA-Z0-9_.]*))/gm
  )) {
    const mod = (m[1] ?? m[2] ?? '').trim();
    if (mod && !PY_STDLIB_OR_TEST.test(mod)) return true;
  }
  // Go single-line or grouped imports referencing a module/package path (contains `/`, not `/tests`)
  for (const m of raw.matchAll(/^\s*import\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\s+)?"([^"]+)"/gm)) {
    const pkg = m[1] ?? '';
    if (pkg.includes('/') && !/(?:^|\/)tests?(?:\/|$)/i.test(pkg)) return true;
  }
  for (const block of raw.matchAll(/\bimport\s*\(([\s\S]*?)\)/g)) {
    for (const m of (block[1] ?? '').matchAll(/"([^"]+)"/g)) {
      const pkg = m[1] ?? '';
      if (pkg.includes('/') && !/(?:^|\/)tests?(?:\/|$)/i.test(pkg)) return true;
    }
  }
  // Rust (`use crate::...`, `use super::...`, integration test `use my_crate::...`, `extern crate ...`)
  for (const m of raw.matchAll(
    /^[ \t]*(?:use[ \t]+([a-zA-Z_][a-zA-Z0-9_]*)::[a-zA-Z0-9_:{},* \t]+|extern[ \t]+crate[ \t]+([a-zA-Z_][a-zA-Z0-9_]*))/gm
  )) {
    const root = (m[1] ?? m[2] ?? '').trim();
    if (root && !RUST_NON_PROD_CRATES.test(root)) {
      return true;
    }
  }
  // C / C++ local header includes (`#include "foo.h"` / `#include "src/..."`)
  for (const m of raw.matchAll(/^\s*#\s*include\s*"([^"]+)"/gm)) {
    const hdr = m[1] ?? '';
    if (hdr && !/(?:^|\/)tests?(?:\/|$)|(?:gtest|catch|unity)/i.test(hdr)) return true;
  }
  // C# `using AppNamespace;` (excluding System / Xunit / NUnit / Microsoft.VisualStudio)
  for (const m of raw.matchAll(/^\s*using\s+(?:static\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*;/gm)) {
    const ns = m[1] ?? '';
    if (ns && !/^(?:System|Xunit|NUnit|Microsoft\.VisualStudio|FluentAssertions|Moq)(?:\.|$)/i.test(ns)) {
      return true;
    }
  }
  // Java / Kotlin `import com.example.app...;` (excluding java/javax/org.junit/org.assertj/org.mockito)
  for (const m of raw.matchAll(/^\s*import\s+(?:static\s+)?([A-Za-z_][A-Za-z0-9_.*]*)\s*;?/gm)) {
    const imp = m[1] ?? '';
    if (
      imp.includes('.') &&
      !/^(?:java|javax|jakarta|kotlin|org\.junit|org\.assertj|org\.mockito|org\.hamcrest)(?:\.|$)/i.test(imp)
    ) {
      return true;
    }
  }
  return false;
}

export type ProbeHintLang = 'python' | 'go' | 'rust' | 'csharp' | 'java' | 'cpp' | 'js';

export function probeFileHint(lang: ProbeHintLang): string {
  switch (lang) {
    case 'python':
      return '.probes/__sr_probe_adversarial.py (unittest.TestCase)';
    case 'go':
      return '.probes/sr_probe_adversarial_test.go';
    case 'rust':
      return '.probes/__sr_probe_adversarial.rs';
    case 'csharp':
      return '.probes/__sr_probe_adversarial.cs';
    case 'java':
      return '.probes/__sr_probe_adversarial.java';
    case 'cpp':
      return '.probes/__sr_probe_adversarial.cpp';
    default:
      return '.probes/__sr_probe_adversarial.test.ts';
  }
}

export function detectProjectProbeLang(projectRoot: string): ProbeHintLang {
  try {
    const cfg = loadConfig(projectRoot);
    const tc = (cfg.verification.testCommand ?? '').toLowerCase();
    if (/\b(?:pytest|unittest|python3?|py)\b/.test(tc)) return 'python';
    if (/\bcargo\b/.test(tc)) return 'rust';
    if (/\bgo\s+test\b/.test(tc)) return 'go';
    if (/\bdotnet\b/.test(tc)) return 'csharp';
    if (/\b(?:mvn|gradle|gradlew)\b/.test(tc)) return 'java';
    if (/\bctest\b/.test(tc)) return 'cpp';
  } catch {
    // Fallback to manifest probing
  }
  if (fs.existsSync(path.join(projectRoot, 'Cargo.toml'))) return 'rust';
  if (fs.existsSync(path.join(projectRoot, 'go.mod'))) return 'go';
  if (
    fs.existsSync(path.join(projectRoot, 'pyproject.toml')) ||
    fs.existsSync(path.join(projectRoot, 'setup.py')) ||
    fs.existsSync(path.join(projectRoot, 'requirements.txt'))
  ) {
    return 'python';
  }
  if (
    fs.existsSync(path.join(projectRoot, 'pom.xml')) ||
    fs.existsSync(path.join(projectRoot, 'build.gradle')) ||
    fs.existsSync(path.join(projectRoot, 'build.gradle.kts'))
  ) {
    return 'java';
  }
  if (fs.existsSync(path.join(projectRoot, 'CMakeLists.txt'))) return 'cpp';
  try {
    const rootEntries = fs.readdirSync(projectRoot);
    if (rootEntries.some((f) => /\.(?:sln|csproj|fsproj)$/i.test(f))) return 'csharp';
  } catch {
    // Ignore unreadable root
  }
  const srcDir = path.join(projectRoot, 'src');
  if (fs.existsSync(srcDir)) {
    try {
      const stack = [srcDir];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.endsWith('.py')) return 'python';
          if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== '__pycache__') {
            stack.push(path.join(cur, entry.name));
          }
        }
      }
    } catch {
      // Ignore unreadable src
    }
  }
  return 'js';
}

export function splitIdentifierWords(text: string): string[] {
  const tokens: string[] = [];
  for (const rawWord of text.split(/[^A-Za-z0-9]+/)) {
    if (!rawWord) continue;
    // Split CamelCase ONLY when uppercase starts a lowercase word (`TestInvariantAuth` -> `Test`, `Invariant`, `Auth`),
    // keeping trailing single uppercase suffixes like `InvariantX` intact so `InvariantX` never falsely matches `Invariant`.
    const parts = rawWord
      .replace(/([a-z])([A-Z]+\d+)/g, '$1 $2')
      .replace(/([a-z0-9])([A-Z][a-z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .split(' ');
    for (const p of parts) {
      if (p) tokens.push(p);
    }
  }
  return tokens;
}

const PY_UNITTEST_LOADER = [
  'import importlib.util, os, sys, traceback, unittest',
  'paths = sys.argv[1:]',
  'loader = unittest.TestLoader()',
  'suite = unittest.TestSuite()',
  'for idx, raw_path in enumerate(paths):',
  '    abs_path = os.path.abspath(raw_path)',
  '    mod_name = f"sr_probe_{idx}"',
  '    try:',
  '        spec = importlib.util.spec_from_file_location(mod_name, abs_path)',
  '        if spec is None or spec.loader is None:',
  '            raise ImportError(f"Cannot load probe module: {abs_path}")',
  '        mod = importlib.util.module_from_spec(spec)',
  '        sys.modules[mod_name] = mod',
  '        spec.loader.exec_module(mod)',
  '        suite.addTests(loader.loadTestsFromModule(mod))',
  '    except BaseException:',
  '        traceback.print_exc()',
  '        sys.exit(2)',
  'res = unittest.TextTestRunner(verbosity=2).run(suite)',
  'if res.testsRun == 0:',
  '    sys.stderr.write("PROBE_INVALID: unittest discovered 0 tests (use unittest.TestCase subclasses or install pytest).\\n")',
  '    sys.exit(5)',
  'sys.exit(0 if res.wasSuccessful() else 1)'
].join('\n');

function staticAuditProbeFiles(
  projectRoot: string,
  changeDir: string,
  probeRelPaths: string[]
): { probeHash: string; specHash: string; caseCount: number; assertionCount: number } {
  const expectedHint = probeFileHint(detectProjectProbeLang(projectRoot));
  if (probeRelPaths.length === 0) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: No probe files found under specrule/changes/<id>/.probes/ (expected ${expectedHint}).`
    );
  }

  if (probeRelPaths.length > MAX_PROBE_FILES) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Found ${probeRelPaths.length} probe files (hard limit <= ${MAX_PROBE_FILES}). Consolidate into 1 focused ${expectedHint} file (<= ${MAX_PROBE_CASES} cases, <= ${MAX_PROBE_ASSERTIONS} assertions, <= ${MAX_PROBE_LINES} lines).`
    );
  }

  const specInfo = collectDeclaredSpecTokens(changeDir);
  const hash = crypto.createHash('sha256');
  let totalCases = 0;
  let totalAssertions = 0;
  let totalLines = 0;
  let referencesProdCode = false;
  const untaggedCases: string[] = [];
  const unknownTags: string[] = [];

  for (const rel of probeRelPaths) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    const raw = fs.readFileSync(abs, 'utf8');
    const normalized = raw.replace(/\r\n/g, '\n');
    totalLines += countEffectiveCodeLines(normalized);
    hash.update(`PR:${rel}:${normalized}\0`);

    if (FORBIDDEN_TESTS_IMPORT_REGEX.test(raw)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe "${rel}" imports from tests/. Adversarial probes MUST test public production APIs independently without sharing implementer test helpers.`
      );
    }

    const blocks = extractTestBlocks(raw);
    const assertions = countAssertionsInTestContent(raw);
    totalCases += blocks.length;
    totalAssertions += assertions;

    // Validate probe case titles (plus adjacent comment context for Go/Rust/C/C++/C#/Java/Python)
    // cite declared [Sn] / Invariant tags when the change's spec defines explicit IDs
    if (specInfo.scenarioIds.size > 0) {
      for (const b of blocks) {
        const tagSource = `${b.id} ${b.headerContext ?? ''}`;
        const rawBracketTokens = Array.from(tagSource.matchAll(/\[([A-Za-z][A-Za-z0-9_-]*)\]/g)).map(
          (m) => m[1]!.toUpperCase()
        );
        const identWords = splitIdentifierWords(tagSource);
        const identWordsUpper = new Set(identWords.map((w) => w.toUpperCase()));
        const declaredTagHits = rawBracketTokens.filter(
          (tag) => /^I\d+$/.test(tag) || specInfo.scenarioIds.has(tag)
        );
        const hasDeclaredIdentScenario = Array.from(specInfo.scenarioIds).some((id) =>
          identWordsUpper.has(id)
        );
        const unknownScenarioLikeTags = rawBracketTokens.filter(
          (tag) =>
            !/^I\d+$/.test(tag) &&
            !specInfo.scenarioIds.has(tag) &&
            /^[A-Z]+\d+$/.test(tag)
        );
        const hasInvariantTag =
          identWordsUpper.has('INVARIANT') ||
          /不变量/.test(tagSource) ||
          rawBracketTokens.some((tag) => /^I\d+$/.test(tag));
        const hasUnspecifiedTag = identWordsUpper.has('UNSPECIFIED');
        for (const tag of unknownScenarioLikeTags) {
          unknownTags.push(`[${tag}] in "${b.id}"`);
        }
        if (
          declaredTagHits.length === 0 &&
          !hasDeclaredIdentScenario &&
          unknownScenarioLikeTags.length === 0 &&
          !hasInvariantTag &&
          !hasUnspecifiedTag
        ) {
          untaggedCases.push(b.id);
        }
      }
    }

    // Detect trivial tautology-only probes
    const tautologies = raw.match(TAUTOLOGY_ONLY_REGEX)?.length ?? 0;
    if (assertions > 0 && tautologies >= assertions) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe "${rel}" contains only trivial tautology assertions (e.g. expect(true).toBe(true)). Write real adversarial assertions against production code.`
      );
    }

    if (probeReferencesProdCode(raw)) {
      referencesProdCode = true;
    }
  }

  if (totalLines > MAX_PROBE_LINES) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Probe file has ${totalLines} non-blank/non-comment code lines (hard limit <= ${MAX_PROBE_LINES}). Keep probes razor-focused.`
    );
  }
  if (totalCases > MAX_PROBE_CASES) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Probe defines ${totalCases} test case(s) (hard limit <= ${MAX_PROBE_CASES}). Focus only on highest-risk failure classes.`
    );
  }
  if (totalAssertions > MAX_PROBE_ASSERTIONS) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Probe contains ${totalAssertions} assertion(s) (hard limit <= ${MAX_PROBE_ASSERTIONS}).`
    );
  }
  if (totalCases < 2) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Found only ${totalCases} probe test case(s) (minimum 2 required for adversarial probe evidence).`
    );
  }
  if (totalAssertions < 2) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Found only ${totalAssertions} assertion(s) across probe files (minimum 2 real assertions required).`
    );
  }
  if (!referencesProdCode) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: Probe files do not appear to import any production module (src/lib/dist/app). Probes must exercise real production APIs.'
    );
  }
  if (unknownTags.length > 0) {
    throw new SpecRuleError(
      'PROBE_TAG_UNSPECIFIED',
      `PROBE_TAG_UNSPECIFIED: Probe references scenario tag(s) not declared in current spec: ${unknownTags.join(', ')}. Do NOT invent requirements outside the spec.`
    );
  }
  if (untaggedCases.length > 0) {
    const validHint = Array.from(specInfo.scenarioIds).slice(0, 6).map((s) => `[${s}]`).join(', ');
    throw new SpecRuleError(
      'PROBE_TAG_UNSPECIFIED',
      `PROBE_TAG_UNSPECIFIED: Probe case(s) must cite a declared spec scenario (${validHint}) or "Invariant" in their title: ${untaggedCases.join('; ')}.`
    );
  }

  return {
    probeHash: hash.digest('hex').slice(0, 16),
    specHash: specInfo.specHash,
    caseCount: totalCases,
    assertionCount: totalAssertions
  };
}

interface ProbeRunnerPlan {
  command: string;
  argv?: { bin: string; args: string[] };
  tempFiles: string[];
  createdDirs: string[];
  env?: NodeJS.ProcessEnv;
  isUnittestFallback?: boolean;
}

function isExecutableWorking(bin: string, args: string[] = ['--version']): boolean {
  try {
    const res = spawnSync(bin, args, {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 5_000
    });
    return !res.error && res.status === 0;
  } catch {
    return false;
  }
}

function detectPythonBinary(): string {
  const candidates = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
  for (const bin of candidates) {
    if (isExecutableWorking(bin, ['--version'])) return bin;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

function hasRustPackageManifest(projectRoot: string): boolean {
  const cargoPath = path.join(projectRoot, 'Cargo.toml');
  if (!fs.existsSync(cargoPath)) return false;
  try {
    const raw = fs.readFileSync(cargoPath, 'utf8');
    return /^\s*\[package\]\s*(?:#.*)?$/m.test(raw);
  } catch {
    return false;
  }
}

/**
 * Scans ONLY the leading blank/comment header at the top of a probe file for
 * `// specrule-probe-dir: <rel-dir>` (or `# specrule-probe-dir: <rel-dir>`).
 * Stops at the first non-comment code line so strings/body text never trigger directives.
 */
function extractProbeDirDirective(raw: string): { present: boolean; value: string } {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let inBlockComment = false;
  for (const rawLine of lines) {
    let line = rawLine.trim();
    while (line) {
      if (inBlockComment) {
        const endIdx = line.indexOf('*/');
        if (endIdx === -1) {
          line = '';
          break;
        }
        inBlockComment = false;
        line = line.slice(endIdx + 2).trim();
        continue;
      }
      if (line.startsWith('/*')) {
        const endIdx = line.indexOf('*/', 2);
        if (endIdx === -1) {
          inBlockComment = true;
          line = '';
          break;
        }
        line = line.slice(endIdx + 2).trim();
        continue;
      }
      if (line.startsWith('//') || line.startsWith('#')) {
        const m = line.match(/^(?:\/\/|#)\s*specrule-probe-dir\s*:(.*)$/i);
        if (m) {
          return { present: true, value: (m[1] ?? '').trim() };
        }
        line = '';
        break;
      }
      // First non-comment code token reached -> stop scanning header
      return { present: false, value: '' };
    }
  }
  return { present: false, value: '' };
}

function stripStringLiteralsForScan(source: string): string {
  return source
    .replace(/"""[\s\S]*?"""/g, '""')
    .replace(/"(?:\\.|[^"\\\r\n])*"/g, '""')
    .replace(/'(?:\\.|[^'\\\r\n])*'/g, "''");
}

function extractJavaPackage(rawContent: string): string | null {
  const noComments = stripCommentsPreservingLiterals(rawContent, 'c-family');
  const noStrings = stripStringLiteralsForScan(noComments);
  const m = noStrings.match(/^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;/m);
  return m?.[1] ?? null;
}

function cleanupMountedArtifacts(tempFiles: string[], createdDirs: string[]): void {
  for (const tmpPath of tempFiles) {
    try {
      if (tmpPath && fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
    } catch {
      // Best-effort cleanup
    }
  }
  for (const dirPath of [...createdDirs].reverse()) {
    try {
      if (dirPath && fs.existsSync(dirPath) && fs.readdirSync(dirPath).length === 0) {
        fs.rmdirSync(dirPath);
      }
    } catch {
      // Best-effort cleanup (never delete non-empty dirs)
    }
  }
}

function resolveContainedProbeTargetDir(
  projectRoot: string,
  rawRelDir: string,
  options: { allowCreate?: boolean } = {}
): { absDir: string; createdDirs: string[] } {
  const trimmed = rawRelDir.trim();
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    /^[a-zA-Z]:/.test(trimmed)
  ) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Invalid probeTargetDir "${rawRelDir}". Must be a safe repository-relative directory.`
    );
  }

  const normalized = trimmed.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Invalid probeTargetDir "${rawRelDir}". Must target a subdirectory inside the repository.`
    );
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    const strippedWinSuffix = seg.replace(/[. ]+$/, '').toLowerCase();
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      /[. ]$/.test(seg) ||
      FORBIDDEN_MOUNT_SEGMENTS.has(seg.toLowerCase()) ||
      FORBIDDEN_MOUNT_SEGMENTS.has(strippedWinSuffix)
    ) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Refused unsafe probeTargetDir "${rawRelDir}" (path traversal or forbidden directory "${seg}").`
      );
    }
  }

  const rootReal = fs.realpathSync(projectRoot);
  let cur = projectRoot;
  const pendingCreate: string[] = [];

  for (const seg of segments) {
    cur = path.join(cur, seg);
    if (pendingCreate.length > 0) {
      pendingCreate.push(cur);
      continue;
    }
    let lst: fs.Stats | null = null;
    try {
      lst = fs.lstatSync(cur);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Cannot inspect probeTargetDir "${rawRelDir}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
    if (lst) {
      if (lst.isSymbolicLink()) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Refusing symlink segment in probeTargetDir "${rawRelDir}".`
        );
      }
      if (!lst.isDirectory()) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: probeTargetDir "${rawRelDir}" points to a non-directory path.`
        );
      }
    } else {
      if (!options.allowCreate) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: probeTargetDir "${rawRelDir}" does not exist inside the repository.`
        );
      }
      pendingCreate.push(cur);
    }
  }

  const createdDirs: string[] = [];
  try {
    for (const dirToMake of pendingCreate) {
      fs.mkdirSync(dirToMake);
      createdDirs.push(dirToMake);
    }
    const targetReal = fs.realpathSync(cur);
    const relFromRoot = path.relative(rootReal, targetReal);
    if (!relFromRoot || relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Resolved probeTargetDir "${rawRelDir}" escapes repository root.`
      );
    }
    return { absDir: cur, createdDirs };
  } catch (err) {
    cleanupMountedArtifacts([], createdDirs);
    throw err;
  }
}

function resolveTrustedProbeCommand(
  projectRoot: string,
  changeId: string,
  config: SpecRuleConfig,
  customCmd?: string
): string | null {
  if (customCmd?.trim()) {
    return customCmd.trim();
  }
  const cfgProbeCmd = config.verification.probeCommand?.trim();
  if (!cfgProbeCmd) {
    return null;
  }
  if (!isCommandSetTrusted(projectRoot, [cfgProbeCmd])) {
    throw new SpecRuleError(
      'VERIFY_COMMANDS_UNTRUSTED',
      `VERIFY_COMMANDS_UNTRUSTED: Configured verification.probeCommand in specrule/config.yaml is not trusted on this machine: "${cfgProbeCmd}". Pass \`specrule probe ${changeId} --cmd "..."\` explicitly or trust it via \`specrule verify ${changeId} --trust\` / \`specrule probe ${changeId} --trust\`.`
    );
  }
  return cfgProbeCmd;
}

function buildCompiledProbeRunnerHint(changeId: string, relPath: string): string {
  const ext = path.extname(relPath).toLowerCase();
  const cmdHint =
    ext === '.rs'
      ? 'cargo test sr_probe'
      : ext === '.cs'
        ? 'dotnet test --filter SrProbe'
        : ext === '.java' || ext === '.kt'
          ? 'mvn test -Dtest=SrProbe*'
          : 'ctest --test-dir build --output-on-failure';
  const dirExample =
    ext === '.cs'
      ? 'MyApp.Tests'
      : ext === '.java' || ext === '.kt'
        ? 'src/test/java'
        : ext === '.rs'
          ? 'tests'
          : 'tests';
  return (
    `PROBE_RUNNER_REQUIRED: Native runner required for "${relPath}" (never falls back to node --test).\n` +
    `  Option 1 (Run probe): configure \`verification.probeTargetDir: "${dirExample}"\` (or add \`// specrule-probe-dir: ${dirExample}\` in probe) and run \`specrule probe ${changeId} --cmd "${cmdHint}"\` (or set trusted \`verification.probeCommand\`).\n` +
    `  Option 2 (Explicit audit downgrade): \`specrule review ${changeId} --stage1 pass --stage2 pass --tier standard --override-tier "No local compiled probe runner" --reviewer host --notes "<summary>"\``
  );
}

function computeMountedFileName(ext: string, rawContent: string, randHex: string): string {
  switch (ext) {
    case '.rs':
      return `sr_probe_exec_${randHex}.rs`;
    case '.go':
      return `sr_probe_exec_${randHex}_test.go`;
    case '.cs':
      return `SrProbeExec_${randHex}.cs`;
    case '.java': {
      const noComments = stripCommentsPreservingLiterals(rawContent, 'c-family');
      const noStrings = stripStringLiteralsForScan(noComments);
      const pubMatch = noStrings.match(
        /^\s*public\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*(?:class|interface|enum|record)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/m
      );
      if (pubMatch?.[1]) {
        const cls = pubMatch[1];
        if (WIN_RESERVED_DEVICE_RE.test(cls)) {
          throw new SpecRuleError(
            'PROBE_INVALID',
            `PROBE_INVALID: Refusing Windows reserved device name "${cls}" as Java public probe class.`
          );
        }
        return `${cls}.java`;
      }
      return `SrProbeExec_${randHex}Test.java`;
    }
    case '.kt':
      return `SrProbeExec_${randHex}Test.kt`;
    default:
      return `sr_probe_exec_${randHex}_test${ext}`;
  }
}

function copyProbeExclusively(
  projectRoot: string,
  srcAbs: string,
  targetDir: string,
  fileName: string
): string {
  const tmpAbs = path.join(targetDir, fileName);
  try {
    fs.copyFileSync(srcAbs, tmpAbs, fs.constants.COPYFILE_EXCL);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EEXIST') {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Refusing to overwrite existing file "${toPosixPath(path.relative(projectRoot, tmpAbs))}" while mounting adversarial probe.`
      );
    }
    throw err;
  }
  return tmpAbs;
}

function resolveGoProbeTargetDir(
  projectRoot: string,
  probeAbsPath: string,
  configProbeTargetDir?: string
): string | null {
  const raw = fs.readFileSync(probeAbsPath, 'utf8');
  const directive = extractProbeDirDirective(raw);
  if (directive.present) {
    return resolveContainedProbeTargetDir(projectRoot, directive.value, { allowCreate: false }).absDir;
  }
  if (configProbeTargetDir?.trim()) {
    return resolveContainedProbeTargetDir(projectRoot, configProbeTargetDir.trim(), {
      allowCreate: false
    }).absDir;
  }
  const pkgMatch = raw.match(/^\s*package\s+([a-zA-Z0-9_]+)/m);
  const pkgName = pkgMatch?.[1]?.replace(/_test$/, '');
  if (!pkgName || !fs.existsSync(path.join(projectRoot, 'go.mod'))) {
    return null;
  }
  const candidates: string[] = [projectRoot];
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (['.git', 'node_modules', 'vendor', 'specrule', 'dist', 'build'].includes(entry.name)) continue;
        const sub = path.join(dir, entry.name);
        candidates.push(sub);
        walk(sub, depth + 1);
      }
    } catch {
      // Ignore unreadable directory
    }
  };
  walk(projectRoot, 0);
  for (const dir of candidates) {
    try {
      const goFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));
      for (const gf of goFiles) {
        const head = fs.readFileSync(path.join(dir, gf), 'utf8').slice(0, 512);
        const m = head.match(/^\s*package\s+([a-zA-Z0-9_]+)/m);
        if (m && m[1] === pkgName) return dir;
      }
    } catch {
      // Ignore unreadable dir
    }
  }
  return null;
}

function detectProbeRunnerCommand(
  projectRoot: string,
  changeId: string,
  probeRelPaths: string[],
  config: SpecRuleConfig,
  customCmd?: string
): ProbeRunnerPlan {
  // 1. Python probes (.py): `python -B -m pytest` if available & preferred, else zero-config stdlib `python -B -m unittest discover` (all argv + shell:false)
  const pyProbes = probeRelPaths.filter((p) => p.toLowerCase().endsWith('.py'));
  if (pyProbes.length > 0) {
    const existingPyPath = process.env.PYTHONPATH;
    const pyEnv: NodeJS.ProcessEnv = {
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONPATH: existingPyPath ? `${projectRoot}${path.delimiter}${existingPyPath}` : projectRoot
    };
    const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
    if (explicitOrCfgCmd) {
      return { command: explicitOrCfgCmd, tempFiles: [], createdDirs: [], env: pyEnv };
    }
    const pythonBin = detectPythonBinary();
    const prefersUnittest = /\bunittest\b/i.test(config.verification.testCommand ?? '');
    const hasPytest =
      !prefersUnittest && isExecutableWorking(pythonBin, ['-m', 'pytest', '--version']);
    if (hasPytest) {
      const args = ['-B', '-m', 'pytest', '-p', 'no:cacheprovider', ...pyProbes];
      return {
        command: `${pythonBin} ${args.join(' ')}`,
        argv: { bin: pythonBin, args },
        tempFiles: [],
        createdDirs: [],
        env: pyEnv
      };
    }
    const absPyProbes = pyProbes.map((p) => path.resolve(projectRoot, ...p.split('/')));
    const args = ['-B', '-c', PY_UNITTEST_LOADER, ...absPyProbes];
    return {
      command: `${pythonBin} -B -c "<specrule-unittest-loader>" ${pyProbes.join(' ')}`,
      argv: { bin: pythonBin, args },
      tempFiles: [],
      createdDirs: [],
      env: pyEnv,
      isUnittestFallback: true
    };
  }

  // 2. Rust probes (.rs): zero-config temp integration test mounting under `tests/sr_probe_exec_<rand>.rs` (only when root Cargo.toml has [package]; never edits Cargo.toml)
  const rsProbes = probeRelPaths.filter((p) => p.toLowerCase().endsWith('.rs'));
  if (rsProbes.length > 0) {
    const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
    const tempFiles: string[] = [];
    const createdDirs: string[] = [];
    const stems: string[] = [];
    let mountedInRootTests = true;
    try {
      for (const rel of rsProbes) {
        const abs = path.join(projectRoot, ...rel.split('/'));
        const raw = fs.readFileSync(abs, 'utf8');
        const directive = extractProbeDirDirective(raw);
        let targetDir: string | null = null;
        let isRootTests = false;
        if (directive.present) {
          const resolved = resolveContainedProbeTargetDir(projectRoot, directive.value, {
            allowCreate: false
          });
          targetDir = resolved.absDir;
          isRootTests = toPosixPath(path.relative(projectRoot, targetDir)) === 'tests';
        } else if (config.verification.probeTargetDir?.trim()) {
          const resolved = resolveContainedProbeTargetDir(
            projectRoot,
            config.verification.probeTargetDir.trim(),
            { allowCreate: false }
          );
          targetDir = resolved.absDir;
          isRootTests = toPosixPath(path.relative(projectRoot, targetDir)) === 'tests';
        } else if (hasRustPackageManifest(projectRoot)) {
          const resolved = resolveContainedProbeTargetDir(projectRoot, 'tests', {
            allowCreate: true
          });
          targetDir = resolved.absDir;
          createdDirs.push(...resolved.createdDirs);
          isRootTests = true;
        }

        if (!targetDir) {
          if (explicitOrCfgCmd) {
            mountedInRootTests = false;
            continue;
          }
          throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rel));
        }

        if (!isRootTests) {
          mountedInRootTests = false;
          if (!explicitOrCfgCmd) {
            throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rel));
          }
        }

        const randHex = crypto.randomBytes(3).toString('hex');
        const fileName = computeMountedFileName('.rs', raw, randHex);
        const tmpAbs = copyProbeExclusively(projectRoot, abs, targetDir, fileName);
        tempFiles.push(tmpAbs);
        stems.push(path.basename(fileName, '.rs'));
      }
    } catch (err) {
      cleanupMountedArtifacts(tempFiles, createdDirs);
      throw err;
    }

    if (explicitOrCfgCmd) {
      return { command: explicitOrCfgCmd, tempFiles, createdDirs };
    }
    if (!mountedInRootTests || stems.length === 0) {
      cleanupMountedArtifacts(tempFiles, createdDirs);
      throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rsProbes[0]!));
    }
    const cargoArgs = ['test', ...stems.flatMap((s) => ['--test', s])];
    return {
      command: `cargo ${cargoArgs.join(' ')}`,
      argv: { bin: 'cargo', args: cargoArgs },
      tempFiles,
      createdDirs
    };
  }

  // 3. Go probes (.go): safe mounting into matching package directory
  const goProbes = probeRelPaths.filter((p) => p.toLowerCase().endsWith('.go'));
  if (goProbes.length > 0) {
    const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
    const hasExplicitMount =
      Boolean(config.verification.probeTargetDir?.trim()) ||
      goProbes.some((rel) =>
        extractProbeDirDirective(fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8'))
          .present
      );
    if (explicitOrCfgCmd && !hasExplicitMount) {
      return { command: explicitOrCfgCmd, tempFiles: [], createdDirs: [] };
    }

    const tempFiles: string[] = [];
    const pkgTargets = new Set<string>();
    try {
      for (const rel of goProbes) {
        const abs = path.join(projectRoot, ...rel.split('/'));
        const targetDir = resolveGoProbeTargetDir(
          projectRoot,
          abs,
          config.verification.probeTargetDir
        );
        if (!targetDir) {
          throw new SpecRuleError(
            'PROBE_RUNNER_REQUIRED',
            `PROBE_RUNNER_REQUIRED: Cannot resolve target Go package directory for "${rel}". Add \`// specrule-probe-dir: <pkg-dir>\` at the top of the probe file (with go.mod present), pass \`specrule probe ${changeId} --cmd "go test ..."\`, or downgrade via \`specrule review ${changeId} --stage1 pass --stage2 pass --tier standard --override-tier "<reason>" --reviewer host --notes "<summary>"\`.`
          );
        }
        const randHex = crypto.randomBytes(3).toString('hex');
        const tmpName = computeMountedFileName('.go', '', randHex);
        const tmpAbs = copyProbeExclusively(projectRoot, abs, targetDir, tmpName);
        tempFiles.push(tmpAbs);
        const relPkg = toPosixPath(path.relative(projectRoot, targetDir));
        pkgTargets.add(relPkg ? `./${relPkg}` : '.');
      }
    } catch (err) {
      cleanupMountedArtifacts(tempFiles, []);
      throw err;
    }
    if (explicitOrCfgCmd) {
      return { command: explicitOrCfgCmd, tempFiles, createdDirs: [] };
    }
    const goArgs = ['test', '-run', 'TestSRProbe', '-v', ...Array.from(pkgTargets)];
    return {
      command: `go ${goArgs.join(' ')}`,
      argv: { bin: 'go', args: goArgs },
      tempFiles,
      createdDirs: []
    };
  }

  // 4. General compiled-language probes (C# / Java / Kotlin / C / C++)
  const compiledProbes = probeRelPaths.filter((p) => /\.(?:cs|c|cc|cpp|cxx|java|kt)$/i.test(p));
  if (compiledProbes.length > 0) {
    // Always validate explicit mount target directives/config FIRST (fail-closed on traversal/symlink/.git)
    const mountTargets: Array<{
      rel: string;
      abs: string;
      raw: string;
      ext: string;
      targetDir: string | null;
      relTargetDir: string | null;
    }> = [];
    for (const rel of compiledProbes) {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const raw = fs.readFileSync(abs, 'utf8');
      const ext = path.extname(rel).toLowerCase();
      const directive = extractProbeDirDirective(raw);
      let targetDir: string | null = null;
      let relTargetDir: string | null = null;
      if (directive.present) {
        targetDir = resolveContainedProbeTargetDir(projectRoot, directive.value, {
          allowCreate: false
        }).absDir;
        relTargetDir = toPosixPath(path.relative(projectRoot, targetDir));
      } else if (config.verification.probeTargetDir?.trim()) {
        targetDir = resolveContainedProbeTargetDir(
          projectRoot,
          config.verification.probeTargetDir.trim(),
          { allowCreate: false }
        ).absDir;
        relTargetDir = toPosixPath(path.relative(projectRoot, targetDir));
      }
      mountTargets.push({ rel, abs, raw, ext, targetDir, relTargetDir });
    }

    // Check trust gate / runner command BEFORE writing any temporary mounted file
    const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
    if (!explicitOrCfgCmd) {
      throw new SpecRuleError(
        'PROBE_RUNNER_REQUIRED',
        buildCompiledProbeRunnerHint(changeId, compiledProbes[0]!)
      );
    }

    const tempFiles: string[] = [];
    const createdDirs: string[] = [];
    try {
      for (const item of mountTargets) {
        if (!item.targetDir || !item.relTargetDir) continue;
        let mountDir = item.targetDir;
        if (item.ext === '.java') {
          const javaPkg = extractJavaPackage(item.raw);
          if (javaPkg) {
            const pkgSubdir = javaPkg.replace(/\./g, '/');
            const normTarget = item.relTargetDir.replace(/\/+$/, '');
            if (normTarget !== pkgSubdir && !normTarget.endsWith(`/${pkgSubdir}`)) {
              const nested = resolveContainedProbeTargetDir(
                projectRoot,
                `${normTarget}/${pkgSubdir}`,
                { allowCreate: true }
              );
              mountDir = nested.absDir;
              createdDirs.push(...nested.createdDirs);
            }
          }
        }
        const randHex = crypto.randomBytes(3).toString('hex');
        const fileName = computeMountedFileName(item.ext, item.raw, randHex);
        const tmpAbs = copyProbeExclusively(projectRoot, item.abs, mountDir, fileName);
        tempFiles.push(tmpAbs);
      }
    } catch (err) {
      cleanupMountedArtifacts(tempFiles, createdDirs);
      throw err;
    }

    return { command: explicitOrCfgCmd, tempFiles, createdDirs };
  }

  // 5. JS / TS probes: explicit --cmd or trusted probeCommand, else Vitest or Node built-in test runner
  const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
  if (explicitOrCfgCmd) {
    return { command: explicitOrCfgCmd, tempFiles: [], createdDirs: [] };
  }

  // Detect Vitest in package.json (write an ephemeral probe-only vitest config so user include=['tests/**'] never blocks .probes/)
  const pkgPath = path.join(projectRoot, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>;
        devDependencies?: Record<string, string>;
        dependencies?: Record<string, string>;
      };
      const usesVitest =
        Boolean(pkg.devDependencies?.vitest) ||
        Boolean(pkg.dependencies?.vitest) ||
        /vitest/i.test(pkg.scripts?.test ?? '');
      if (usesVitest) {
        const probesDir = path.join(getChangeDir(projectRoot, changeId), PROBES_DIR_NAME);
        const tempConfigPath = path.join(probesDir, '.vitest.probe.config.mjs');
        const probeGlob = `specrule/changes/${changeId}/${PROBES_DIR_NAME}/**/*.{test,spec}.{ts,tsx,js,mjs,cjs}`;
        fs.writeFileSync(
          tempConfigPath,
          `export default { test: { include: [${JSON.stringify(probeGlob)}] } };\n`,
          'utf8'
        );
        const relCfg = toPosixPath(path.relative(projectRoot, tempConfigPath));
        return {
          command: `npx vitest run --config "${relCfg}"`,
          tempFiles: [tempConfigPath],
          createdDirs: []
        };
      }
    } catch {}
  }

  // Fallback: Node built-in test runner (JS/TS only, argv + shell:false)
  const nodeArgs = ['--test', ...probeRelPaths];
  return {
    command: `"${process.execPath}" --test ${probeRelPaths.map((p) => `"${p}"`).join(' ')}`,
    argv: { bin: process.execPath, args: nodeArgs },
    tempFiles: [],
    createdDirs: []
  };
}

function execCommandWithTimeout(
  command: string,
  cwd: string,
  timeoutMs: number,
  extraEnv?: NodeJS.ProcessEnv,
  argv?: { bin: string; args: string[] }
): Promise<{ exitCode: number; timedOut: boolean; durationMs: number; output: string }> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const spawnOpts = {
      cwd,
      detached: process.platform !== 'win32',
      windowsHide: true,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
      stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe']
    };
    const child = argv
      ? spawn(argv.bin, argv.args, { ...spawnOpts, shell: false })
      : spawn(command, { ...spawnOpts, shell: true });
    let output = '';
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(async () => {
      if (settled) return;
      timedOut = true;
      await terminateProcessTree(child.pid, 1500);
      if (!settled) {
        settled = true;
        resolve({ exitCode: 124, timedOut: true, durationMs: Date.now() - t0, output });
      }
    }, timeoutMs);
    timer.unref?.();

    const onData = (c: Buffer | string) => {
      output += typeof c === 'string' ? c : c.toString('utf8');
      if (output.length > 128 * 1024) output = output.slice(-64 * 1024);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        timedOut: false,
        durationMs: Date.now() - t0,
        output: `${output}\n${err.message}`
      });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: code ?? 1,
        timedOut,
        durationMs: Date.now() - t0,
        output
      });
    });
  });
}

/**
 * CLI-owned adversarial probe runner (`specrule probe <change-id>`):
 * 1. Static anti-empty & isolation audit (forbids tests/ imports, requires >=2 cases & >=2 real assertions);
 * 2. Verifies production code fingerprint is identical before and after probe execution;
 * 3. Writes tamper-evident receipt to `.probes/receipt.json`, `.specrule.yaml`, and `evidence.md`.
 */
export async function runChangeProbes(
  projectRoot: string,
  changeId: string,
  options: RunProbesOptions = {}
): Promise<RunProbesResult> {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const probeFiles = listProbeFiles(projectRoot, changeId);
  const audit = staticAuditProbeFiles(projectRoot, changeDir, probeFiles);

  const fpBefore = computeWorkspaceFingerprint(projectRoot, {
    extraInputs: config.verification.inputs
  });

  const existingMeta = readChangeMetadata(changeDir, changeId);
  const prevAttempts =
    existingMeta.probe?.codeFingerprint === fpBefore ? (existingMeta.probe.attempts ?? 1) : 0;
  if (prevAttempts >= MAX_PROBE_ATTEMPTS) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Reached hard limit of ${MAX_PROBE_ATTEMPTS} probe attempt(s) on code fingerprint \`${fpBefore}\`. Do NOT loop rewriting probes — either fix production code (changing code fingerprint) or adjudicate the probe finding explicitly in \`specrule review\`.`
    );
  }

  const runnerPlan = detectProbeRunnerCommand(
    projectRoot,
    changeId,
    probeFiles,
    config,
    options.command
  );
  const { command, argv, tempFiles, createdDirs, env, isUnittestFallback } = runnerPlan;

  let runResult: { exitCode: number; timedOut: boolean; durationMs: number; output: string };
  try {
    runResult = await execCommandWithTimeout(
      command,
      projectRoot,
      options.timeoutMs ?? 60_000,
      env,
      argv
    );
  } finally {
    cleanupMountedArtifacts(tempFiles, createdDirs);
  }

  if (isUnittestFallback && runResult.exitCode === 0 && /^Ran 0 tests\b/m.test(runResult.output)) {
    runResult = {
      ...runResult,
      exitCode: 5,
      output: `${runResult.output}\nPROBE_INVALID: unittest discovered 0 tests (use unittest.TestCase subclasses or install pytest).`
    };
  }

  const fpAfter = computeWorkspaceFingerprint(projectRoot, {
    extraInputs: config.verification.inputs
  });
  if (fpAfter !== fpBefore) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Production workspace fingerprint changed during probe execution (${fpBefore} -> ${fpAfter}). Adversarial probes MUST NOT mutate production files.`
    );
  }

  const now = new Date().toISOString();
  const receipt: ProbeReceiptSummary = {
    probeHash: audit.probeHash,
    codeFingerprint: fpBefore,
    specHash: audit.specHash,
    exitCode: runResult.exitCode,
    caseCount: audit.caseCount,
    assertionCount: audit.assertionCount,
    durationMs: runResult.durationMs,
    attempts: prevAttempts + 1,
    updatedAt: now,
    probeFiles
  };

  const receiptPath = path.join(changeDir, PROBES_DIR_NAME, PROBE_RECEIPT_FILE);
  writeFileAtomically(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);

  const meta = readChangeMetadata(changeDir, changeId);
  meta.probe = receipt;
  meta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(meta, { indent: 2 })
  );

  const tail = runResult.output
    .trim()
    .split(/\r?\n/)
    .slice(-15)
    .join('\n');

  const evidencePath = path.join(changeDir, 'evidence.md');
  const block = [
    '',
    `### Adversarial Probe Receipt — ${now}`,
    `- Code Fingerprint: \`${fpBefore}\` (unchanged before/after probe)`,
    `- Probe Hash: \`${audit.probeHash}\` | Cases: ${audit.caseCount} | Assertions: ${audit.assertionCount} | Result: **${runResult.exitCode === 0 ? 'PASS' : 'FAIL'}** (exit ${runResult.exitCode}, ${runResult.durationMs}ms)`,
    `- Files: ${probeFiles.join(', ')}`,
    '```text',
    tail || '(no output)',
    '```'
  ].join('\n');

  if (fs.existsSync(evidencePath)) {
    const existing = fs.readFileSync(evidencePath, 'utf8');
    writeFileAtomically(evidencePath, `${existing.trimEnd()}\n${block}\n`);
  } else {
    writeFileAtomically(evidencePath, `# Verification Evidence: ${changeId}\n${block}\n`);
  }

  return {
    changeId,
    receipt,
    passed: runResult.exitCode === 0 && !runResult.timedOut,
    command,
    outputTail: tail || '(no output)',
    receiptPath,
    evidencePath
  };
}

/**
 * Promotes `.probes/__sr_probe_*.test.*` into permanent `tests/probe-<changeId>-*.test.*`
 * regression tests, rewriting `../../../../src/` relative imports cleanly to `../src/`.
 */
export const runProbes = runChangeProbes;

export function promoteChangeProbes(
  projectRoot: string,
  changeId: string
): PromoteProbesResult {
  const probeFiles = listProbeFiles(projectRoot, changeId);
  if (probeFiles.length === 0) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `No probe files found under specrule/changes/${changeId}/${PROBES_DIR_NAME}/ to promote.`
    );
  }

  const testsDir = path.join(projectRoot, 'tests');
  fs.mkdirSync(testsDir, { recursive: true });
  const promotedFiles: Array<{ from: string; to: string }> = [];

  for (const rel of probeFiles) {
    const absSrc = path.join(projectRoot, ...rel.split('/'));
    const baseName = path.basename(rel).replace(/^__sr_probe_/i, `probe-${changeId}-`);
    const absDst = path.join(testsDir, baseName);
    const raw = fs.readFileSync(absSrc, 'utf8');
    // Adjust 4-level deep relative imports (`specrule/changes/<id>/.probes/`) -> 1-level `tests/`
    const rewritten = raw.replace(
      /(from\s+['"]|require\s*\(\s*['"])(?:\.\.\/){4}/g,
      '$1../'
    );
    writeFileAtomically(absDst, rewritten);
    promotedFiles.push({
      from: rel,
      to: toPosixPath(path.relative(projectRoot, absDst))
    });
  }

  return { changeId, promotedFiles };
}
