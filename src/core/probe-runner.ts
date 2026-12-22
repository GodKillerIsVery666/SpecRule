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
import {
  findMatchingParenEnd,
  stripCommentsAndStrings,
  stripCommentsPreservingLiterals
} from './lexer.js';
import { CHANGE_META_FILE, getChangeDir, isValidChangeId, toPosixPath } from './paths.js';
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

function isNormalizedTestsPath(specifier: string): boolean {
  const cleaned = specifier.trim().replace(/\\/g, '/').split(/[?#]/)[0] ?? '';
  if (!cleaned) return false;
  const normalized = path.posix.normalize(cleaned);
  return /(?:^|\/)(?:tests|__tests__)(?:\/|$)/i.test(normalized);
}

function isPythonTestsModuleName(modName: string): boolean {
  const cleaned = modName.trim();
  if (!cleaned) return false;
  return /^(?:\.*(?:tests|__tests__))(?:\.|$)/i.test(cleaned);
}

/**
 * Produces comment-stripped source (`code`) alongside an exact 1:1 offset-aligned
 * string-masked projection (`masked`) where string/template/docstring interiors are
 * blanked with spaces/newlines. Matches run on `masked` can never be spoofed by
 * comments, docstrings, or string literals, while `readStringAt(quoteIdx)` recovers
 * the exact original string content from `code`.
 */
function buildOffsetAlignedCodeMask(
  raw: string,
  style: 'python' | 'c-family',
  isRust = false
): { code: string; masked: string } {
  let code = stripCommentsPreservingLiterals(raw.replace(/\r\n/g, '\n'), style);
  if (style === 'python') {
    // Fold explicit Python backslash line continuations outside comments (preserves 1:1 with masked)
    code = code.replace(/\\\n/g, '  ');
  }
  const masked = stripCommentsAndStrings(code, style, isRust);
  return { code, masked };
}

function extractStringLiteralsInSlice(code: string, masked: string, start: number, end: number): string[] {
  const results: string[] = [];
  const sub = masked.slice(start, end);
  for (const m of sub.matchAll(/("""|'''|"|'|`)([\s\S]*?)\1/g)) {
    const delim = m[1]!;
    const absStart = start + (m.index ?? 0) + delim.length;
    const absEnd = absStart + (m[2]?.length ?? 0);
    results.push(code.slice(absStart, absEnd));
  }
  return results;
}

function hasForbiddenTestsImport(raw: string, relPath = ''): boolean {
  const lower = relPath.toLowerCase();
  const isPy = lower.endsWith('.py');
  const isJsTs = !relPath || /\.[cm]?[jt]sx?$/i.test(lower);
  const isGo = lower.endsWith('.go');
  const isCpp = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/i.test(lower);
  const style: 'python' | 'c-family' = isPy ? 'python' : 'c-family';
  const { code, masked } = buildOffsetAlignedCodeMask(raw, style, lower.endsWith('.rs'));

  // 1. JS/TS static imports (`import ... from 'x'`, `export ... from 'x'`, side-effect `import 'x'`),
  //    `require('x')`, `require.resolve('x')`, dynamic `import('x')`, `vi.mock`/`jest.mock`
  if (isJsTs) {
    const jsSpecRe =
      /(?:\b(?:from|import)\s+(['"])([^'"]*)\1|\brequire(?:\.resolve)?\s*\(\s*(['"])([^'"]*)\3|\bimport\s*\(\s*(['"`])([^'"`]*)\5|\b(?:vi|jest)\.(?:do)?[Mm]ock\s*\(\s*(['"])([^'"]*)\7)/g;
    for (const m of masked.matchAll(jsSpecRe)) {
      const fullIdx = m.index ?? 0;
      const quoteChar = m[1] ?? m[3] ?? m[5] ?? m[7] ?? '';
      const innerLen = (m[2] ?? m[4] ?? m[6] ?? m[8] ?? '').length;
      const qPos = masked.indexOf(quoteChar, fullIdx);
      if (qPos !== -1) {
        const spec = code.slice(qPos + 1, qPos + 1 + innerLen);
        if (isNormalizedTestsPath(spec)) return true;
      }
    }
  }

  // 2. Python imports (`from tests... import`, `from . import tests`, `import tests...`,
  //    semicolon/compound statements `x=1; import tests`, `if True: from tests import ...`,
  //    `importlib.import_module`/`import_module`/`__import__`/`runpy`/`sys.path`/`open("tests/...")`)
  if (isPy || !relPath) {
    for (const m of masked.matchAll(
      /(?:^|[;:\n])[ \t]*from[ \t]+(\.+|\.*[A-Za-z_][A-Za-z0-9_.]*)[ \t]+import[ \t]+([^\n;]+)/gm
    )) {
      const mod = (m[1] ?? '').trim();
      if (isPythonTestsModuleName(mod)) return true;
      // Check `from . import tests` / `from .. import tests as t`
      if (/^\.+$/.test(mod)) {
        const importedList = (m[2] ?? '').replace(/[()]/g, '');
        for (const item of importedList.split(',')) {
          const sym = item.trim().split(/\s+as\s+/i)[0]?.trim() ?? '';
          if (isPythonTestsModuleName(sym)) return true;
        }
      }
    }
    for (const m of masked.matchAll(/(?:^|[;:\n])[ \t]*import[ \t]+([^\n;]+)/gm)) {
      const items = (m[1] ?? '').split(',');
      for (const item of items) {
        const mod = item.trim().split(/\s+as\s+/i)[0]?.trim() ?? '';
        if (isPythonTestsModuleName(mod)) return true;
      }
    }
    // Call-based dynamic imports / path manipulation / file opens targeting `tests`
    for (const m of masked.matchAll(
      /\b(?:importlib\.import_module|import_module|__import__|runpy\.run_module|runpy\.run_path|sys\.path\.(?:insert|append|extend)|open)\s*\(/g
    )) {
      const openParen = (m.index ?? 0) + m[0].length - 1;
      const closeParen = findMatchingParenEnd(masked, openParen);
      const end = closeParen !== -1 ? closeParen : Math.min(masked.length, openParen + 240);
      const lits = extractStringLiteralsInSlice(code, masked, openParen + 1, end);
      for (const lit of lits) {
        if (
          isPythonTestsModuleName(lit) ||
          isNormalizedTestsPath(lit) ||
          /^(?:tests|__tests__)$/i.test(lit.trim())
        ) {
          return true;
        }
      }
    }
    // `sys.path += ["tests"]` or `sys.path = ["tests"] + sys.path`
    for (const m of masked.matchAll(/\bsys\.path\s*(?:\+?=)\s*([^\n;]+)/g)) {
      const start = (m.index ?? 0) + m[0].length - (m[1]?.length ?? 0);
      const lits = extractStringLiteralsInSlice(code, masked, start, start + (m[1]?.length ?? 0));
      for (const lit of lits) {
        if (isNormalizedTestsPath(lit) || /^(?:tests|__tests__)$/i.test(lit.trim())) return true;
      }
    }
  }

  // 3. Go imports referencing `.../tests`
  if (isGo || !relPath) {
    for (const m of masked.matchAll(/^[ \t]*import[ \t]+(?:[A-Za-z_][A-Za-z0-9_]*[ \t]+)?"([^"]*)"/gm)) {
      const qPos = masked.indexOf('"', m.index ?? 0);
      if (qPos !== -1) {
        const pkg = code.slice(qPos + 1, qPos + 1 + (m[1]?.length ?? 0));
        if (isNormalizedTestsPath(pkg)) return true;
      }
    }
    for (const block of masked.matchAll(/\bimport\s*\(/g)) {
      const openParen = (block.index ?? 0) + block[0].length - 1;
      const closeParen = findMatchingParenEnd(masked, openParen);
      if (closeParen !== -1) {
        for (const pkg of extractStringLiteralsInSlice(code, masked, openParen + 1, closeParen)) {
          if (isNormalizedTestsPath(pkg)) return true;
        }
      }
    }
  }

  // 4. C / C++ local includes targeting `tests/`
  if (isCpp || !relPath) {
    for (const m of masked.matchAll(/^[ \t]*#[ \t]*include[ \t]*"([^"]*)"/gm)) {
      const qPos = masked.indexOf('"', m.index ?? 0);
      if (qPos !== -1) {
        const hdr = code.slice(qPos + 1, qPos + 1 + (m[1]?.length ?? 0));
        if (isNormalizedTestsPath(hdr)) return true;
      }
    }
  }

  return false;
}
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
  const dirLst = fs.lstatSync(probesDir);
  if (dirLst.isSymbolicLink() || !dirLst.isDirectory()) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Refusing non-directory or symlinked .probes path for "${changeId}".`
    );
  }
  const probesReal = fs.realpathSync(probesDir);
  const results: string[] = [];
  for (const entry of fs.readdirSync(probesDir, { withFileTypes: true })) {
    if (!PROBE_FILE_REGEX.test(entry.name)) continue;
    const abs = path.join(probesDir, entry.name);
    const lst = fs.lstatSync(abs);
    if (lst.isSymbolicLink()) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Refusing symlink probe file "${entry.name}" under .probes/.`
      );
    }
    if (!lst.isFile()) continue;
    const fileReal = fs.realpathSync(abs);
    const relFromProbes = path.relative(probesReal, fileReal);
    if (!relFromProbes || relFromProbes.startsWith('..') || path.isAbsolute(relFromProbes)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe file "${entry.name}" escapes .probes/ directory.`
      );
    }
    results.push(toPosixPath(path.relative(projectRoot, abs)));
  }
  return results.sort();
}

/**
 * Verifies that `.probes/receipt.json` exists as a regular file inside `changeDir`,
 * matches `meta.probe` across all integrity fields, that every recorded probe source file
 * still exists as a regular non-symlink file inside `.probes/` with matching `probeHash`,
 * and that configured `probeCommand` has not drifted since probe execution.
 */
export function verifyProbeReceiptConsistency(
  projectRoot: string,
  changeDir: string,
  metaProbe: ProbeReceiptSummary | undefined,
  config: SpecRuleConfig
): { ok: boolean; reason?: string } {
  if (!metaProbe) {
    return { ok: false, reason: 'Missing probe metadata in .specrule.yaml.' };
  }
  const probesDir = path.join(changeDir, PROBES_DIR_NAME);
  let probesDirLst: fs.Stats;
  try {
    probesDirLst = fs.lstatSync(probesDir);
  } catch {
    return { ok: false, reason: 'Missing .probes directory.' };
  }
  if (probesDirLst.isSymbolicLink() || !probesDirLst.isDirectory()) {
    return { ok: false, reason: '.probes must be a real directory (not a symlink).' };
  }
  const probesReal = fs.realpathSync(probesDir);

  const receiptPath = path.join(probesDir, PROBE_RECEIPT_FILE);
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(receiptPath);
  } catch {
    return {
      ok: false,
      reason: 'Missing .probes/receipt.json matching .specrule.yaml probe metadata.'
    };
  }
  if (lst.isSymbolicLink() || !lst.isFile()) {
    return { ok: false, reason: '.probes/receipt.json must be a regular file.' };
  }
  let disk: Partial<ProbeReceiptSummary>;
  try {
    disk = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as Partial<ProbeReceiptSummary>;
  } catch {
    return { ok: false, reason: '.probes/receipt.json is unreadable or corrupt JSON.' };
  }
  const sameFiles =
    Array.isArray(disk.probeFiles) &&
    disk.probeFiles.length > 0 &&
    disk.probeFiles.length === metaProbe.probeFiles.length &&
    disk.probeFiles.every((f, idx) => f === metaProbe.probeFiles[idx]);
  if (
    disk.probeHash !== metaProbe.probeHash ||
    disk.codeFingerprint !== metaProbe.codeFingerprint ||
    disk.exitCode !== metaProbe.exitCode ||
    disk.caseCount !== metaProbe.caseCount ||
    disk.assertionCount !== metaProbe.assertionCount ||
    (metaProbe.specHash ?? '') !== (disk.specHash ?? '') ||
    (metaProbe.command ?? '') !== (disk.command ?? '') ||
    (metaProbe.runnerKind ?? '') !== (disk.runnerKind ?? '') ||
    !sameFiles
  ) {
    return {
      ok: false,
      reason: '.probes/receipt.json does not match .specrule.yaml probe metadata.'
    };
  }

  // Re-verify on-disk probe source files exist inside .probes/ and match recorded probeHash
  const recomputed = crypto.createHash('sha256');
  for (const rel of metaProbe.probeFiles) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    let fileLst: fs.Stats;
    try {
      fileLst = fs.lstatSync(abs);
    } catch {
      return {
        ok: false,
        reason: `Recorded probe source file "${rel}" is missing on disk.`
      };
    }
    if (fileLst.isSymbolicLink() || !fileLst.isFile()) {
      return {
        ok: false,
        reason: `Recorded probe source file "${rel}" is not a regular file.`
      };
    }
    const fileReal = fs.realpathSync(abs);
    const relFromProbes = path.relative(probesReal, fileReal);
    if (!relFromProbes || relFromProbes.startsWith('..') || path.isAbsolute(relFromProbes)) {
      return {
        ok: false,
        reason: `Recorded probe source file "${rel}" escapes .probes/ directory.`
      };
    }
    const normalized = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
    recomputed.update(`PR:${rel}:${normalized}\0`);
  }
  const actualHash = recomputed.digest('hex').slice(0, 16);
  if (actualHash !== metaProbe.probeHash) {
    return {
      ok: false,
      reason: `On-disk probe source hash (${actualHash}) differs from receipt probeHash (${metaProbe.probeHash}).`
    };
  }

  if (metaProbe.runnerKind === 'configured') {
    const cfgCmd = config.verification.probeCommand?.trim() ?? '';
    if (!cfgCmd || metaProbe.command !== cfgCmd) {
      return {
        ok: false,
        reason: 'Configured verification.probeCommand changed after the last probe execution.'
      };
    }
  }
  return { ok: true };
}

function assertProbeStackMatchesRepo(projectRoot: string, probeRelPaths: string[]): void {
  const compiledExts = probeRelPaths
    .map((p) => path.extname(p).toLowerCase())
    .filter((ext) => /\.(?:c|cc|cpp|cxx|cs|java|kt|rs|go)$/.test(ext));
  if (compiledExts.length === 0) return;

  const SKIP_SCAN = new Set([
    '.git',
    'node_modules',
    'specrule',
    'dist',
    'build',
    'target',
    '.venv',
    'venv',
    '__pycache__'
  ]);

  let hasNativeProd = false;
  const matchedFamilies = new Set<string>();
  const familyOfExt = (ext: string): string => {
    if (ext === '.rs') return 'rust';
    if (ext === '.go') return 'go';
    if (ext === '.cs') return 'csharp';
    if (ext === '.java' || ext === '.kt') return 'jvm';
    return 'cpp';
  };

  const stack: Array<{ dir: string; depth: number }> = [{ dir: projectRoot, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    if (depth > 5) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_SCAN.has(entry.name) || entry.name.startsWith('.')) continue;
        stack.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        const rel = toPosixPath(path.relative(projectRoot, path.join(dir, entry.name)));
        if (
          /^(?:src|lib|app|packages)\//.test(rel) &&
          /\.(?:[cm]?[jt]sx?|py)$/.test(lower) &&
          !/(?:\.(?:test|spec)\.[a-z0-9]+$|^test_.*\.py$|_test\.py$)/.test(lower)
        ) {
          hasNativeProd = true;
        }
        if (lower === 'cargo.toml' || lower.endsWith('.rs')) matchedFamilies.add('rust');
        if (lower === 'go.mod' || lower.endsWith('.go')) matchedFamilies.add('go');
        if (/\.(?:cs|csproj|sln|fsproj)$/.test(lower)) matchedFamilies.add('csharp');
        if (
          lower === 'pom.xml' ||
          lower === 'build.gradle' ||
          lower === 'build.gradle.kts' ||
          lower.endsWith('.java') ||
          lower.endsWith('.kt')
        ) {
          matchedFamilies.add('jvm');
        }
        if (
          lower === 'cmakelists.txt' ||
          lower === 'makefile' ||
          /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/.test(lower)
        ) {
          matchedFamilies.add('cpp');
        }
      }
    }
  }

  if (!hasNativeProd) return;
  for (const rel of probeRelPaths) {
    const ext = path.extname(rel).toLowerCase();
    if (!/\.(?:c|cc|cpp|cxx|cs|java|kt|rs|go)$/.test(ext)) continue;
    const fam = familyOfExt(ext);
    if (!matchedFamilies.has(fam)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Polyglot probe mismatch — "${rel}" targets compiled stack "${fam}", but this repository contains JS/TS/Python production code with no matching "${fam}" sources or manifests. Write a native probe matching the repository stack.`
      );
    }
  }
}

function assertProbeCommandNotReusingOrdinaryTestCmd(
  config: SpecRuleConfig,
  command: string,
  probeRelPaths: string[],
  mountedCount: number
): void {
  if (mountedCount > 0) return;
  const trimmed = command.trim();
  const referencesProbe =
    trimmed.includes('.probes') || probeRelPaths.some((p) => trimmed.includes(path.basename(p)));
  if (referencesProbe) return;
  const ordinaryCmds = [
    config.verification.testCommand,
    config.verification.lintCommand,
    config.verification.buildCommand
  ]
    .map((c) => c?.trim())
    .filter((c): c is string => Boolean(c));
  if (ordinaryCmds.includes(trimmed)) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Refusing to reuse ordinary verification command ("${trimmed}") as a probe command when no probe file was mounted and the command does not target .probes/.`
    );
  }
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

function collectJavaProdTypeNames(projectRoot: string): string[] {
  const srcDir = path.join(projectRoot, 'src');
  if (!fs.existsSync(srcDir)) return [];
  const names = new Set<string>();
  const stack: Array<{ dir: string; depth: number }> = [{ dir: srcDir, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    if (depth > 5) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'test' && entry.name !== 'tests') {
          stack.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
      } else if (entry.isFile() && /\.(?:java|kt)$/i.test(entry.name)) {
        const stem = path.basename(entry.name, path.extname(entry.name));
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(stem)) names.add(stem);
        try {
          const text = stripCommentsPreservingLiterals(
            fs.readFileSync(path.join(dir, entry.name), 'utf8'),
            'c-family'
          );
          for (const tm of text.matchAll(/\b(?:class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
            if (tm[1]) names.add(tm[1]);
          }
        } catch {
          // Ignore unreadable Java source
        }
      }
    }
  }
  return Array.from(names);
}

const JS_NON_PROD_IMPORT_SPEC =
  /^(?:node:|vitest(?:\/|$)|jest(?:\/|$)|mocha(?:\/|$)|chai(?:\/|$)|ava(?:\/|$)|sinon(?:\/|$)|supertest(?:\/|$)|@testing-library\/)/i;

function probeReferencesProdCode(raw: string, projectRoot?: string, relPath?: string): boolean {
  const lower = (relPath ?? '').toLowerCase();
  const isPythonFile = lower.endsWith('.py');
  const isJsTsFile = !relPath || /\.[cm]?[jt]sx?$/i.test(lower);
  const isGoFile = !relPath || lower.endsWith('.go');
  const isRustFile = !relPath || lower.endsWith('.rs');
  const isCppFile = !relPath || /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/i.test(lower);
  const isCsharpFile = !relPath || lower.endsWith('.cs');
  const isJvmFile = !relPath || /\.(?:java|kt)$/i.test(lower);
  const style: 'python' | 'c-family' = isPythonFile ? 'python' : 'c-family';
  const { code, masked } = buildOffsetAlignedCodeMask(raw, style, lower.endsWith('.rs'));

  // JS / TS imports (static, multiline, side-effect `import './...'`, `require`, dynamic `import()`)
  if (isJsTsFile) {
    const jsProdRe =
      /(?:\b(?:from|import)\s+(['"])([^'"]*)\1|\brequire\s*\(\s*(['"])([^'"]*)\3|\bimport\s*\(\s*(['"`])([^'"`]*)\5)/g;
    for (const m of masked.matchAll(jsProdRe)) {
      const fullIdx = m.index ?? 0;
      const quoteChar = m[1] ?? m[3] ?? m[5] ?? '';
      const innerLen = (m[2] ?? m[4] ?? m[6] ?? '').length;
      const qPos = masked.indexOf(quoteChar, fullIdx);
      if (qPos === -1) continue;
      const spec = code.slice(qPos + 1, qPos + 1 + innerLen).trim();
      if (!spec || JS_NON_PROD_IMPORT_SPEC.test(spec)) continue;
      if (isNormalizedTestsPath(spec)) continue;
      const posixSpec = spec.replace(/\\/g, '/');
      const norm = path.posix.normalize(posixSpec);
      if (
        posixSpec.startsWith('./') ||
        posixSpec.startsWith('../') ||
        norm.startsWith('../') ||
        /(?:^|\/)(?:src|lib|dist|app)\//i.test(norm)
      ) {
        return true;
      }
    }
  }
  // Python imports (masked so docstrings/strings can never spoof imports!)
  if (isPythonFile || !relPath) {
    for (const m of masked.matchAll(
      /(?:^|[;:\n])[ \t]*from[ \t]+(\.+|\.*[a-zA-Z_][a-zA-Z0-9_.]*)[ \t]+import[ \t]+([^\n;]+)/gm
    )) {
      const rawMod = (m[1] ?? '').trim();
      if (/^\.+$/.test(rawMod)) {
        // Relative package import `from . import mod`
        const importedList = (m[2] ?? '').replace(/[()]/g, '');
        for (const item of importedList.split(',')) {
          const sym = item.trim().split(/\s+as\s+/i)[0]?.trim() ?? '';
          if (sym && !PY_STDLIB_OR_TEST.test(sym) && !isPythonTestsModuleName(sym)) return true;
        }
        continue;
      }
      const mod = rawMod.replace(/^\.+/, '');
      if (mod && !PY_STDLIB_OR_TEST.test(mod) && !isPythonTestsModuleName(mod)) return true;
    }
    for (const m of masked.matchAll(/(?:^|[;:\n])[ \t]*import[ \t]+([^\n;]+)/gm)) {
      for (const item of (m[1] ?? '').split(',')) {
        const mod = item.trim().split(/\s+as\s+/i)[0]?.trim() ?? '';
        if (mod && !PY_STDLIB_OR_TEST.test(mod) && !isPythonTestsModuleName(mod)) return true;
      }
    }
    for (const m of masked.matchAll(/\b(?:importlib\.import_module|import_module)\s*\(/g)) {
      const openParen = (m.index ?? 0) + m[0].length - 1;
      const closeParen = findMatchingParenEnd(masked, openParen);
      if (closeParen !== -1) {
        for (const lit of extractStringLiteralsInSlice(code, masked, openParen + 1, closeParen)) {
          const mod = lit.trim().replace(/^\.+/, '');
          if (mod && !PY_STDLIB_OR_TEST.test(mod) && !isPythonTestsModuleName(mod)) return true;
        }
      }
    }
  }
  // Go single-line or grouped imports referencing a module/package path (contains `/`, not `/tests`)
  if (isGoFile) {
    for (const m of masked.matchAll(/^[ \t]*import[ \t]+(?:[a-zA-Z_][a-zA-Z0-9_]*[ \t]+)?"([^"]*)"/gm)) {
      const qPos = masked.indexOf('"', m.index ?? 0);
      if (qPos !== -1) {
        const pkg = code.slice(qPos + 1, qPos + 1 + (m[1]?.length ?? 0));
        if (pkg.includes('/') && !isNormalizedTestsPath(pkg)) return true;
      }
    }
    for (const block of masked.matchAll(/\bimport\s*\(/g)) {
      const openParen = (block.index ?? 0) + block[0].length - 1;
      const closeParen = findMatchingParenEnd(masked, openParen);
      if (closeParen !== -1) {
        for (const pkg of extractStringLiteralsInSlice(code, masked, openParen + 1, closeParen)) {
          if (pkg.includes('/') && !isNormalizedTestsPath(pkg)) return true;
        }
      }
    }
  }
  // Rust (`use crate::...`, `use super::...`, integration test `use my_crate::...`, `extern crate ...`)
  if (isRustFile) {
    for (const m of masked.matchAll(
      /^[ \t]*(?:use[ \t]+([a-zA-Z_][a-zA-Z0-9_]*)::[a-zA-Z0-9_:{},* \t]+|extern[ \t]+crate[ \t]+([a-zA-Z_][a-zA-Z0-9_]*))/gm
    )) {
      const root = (m[1] ?? m[2] ?? '').trim();
      if (root && !RUST_NON_PROD_CRATES.test(root)) {
        return true;
      }
    }
  }
  // C / C++ local header includes (`#include "foo.h"` / `#include "src/..."`)
  if (isCppFile) {
    for (const m of masked.matchAll(/^[ \t]*#[ \t]*include[ \t]*"([^"]*)"/gm)) {
      const qPos = masked.indexOf('"', m.index ?? 0);
      if (qPos !== -1) {
        const hdr = code.slice(qPos + 1, qPos + 1 + (m[1]?.length ?? 0));
        if (hdr && !isNormalizedTestsPath(hdr) && !/(?:gtest|catch|unity)/i.test(hdr)) return true;
      }
    }
  }
  // C# `using AppNamespace;` (excluding System / Xunit / NUnit / Microsoft.VisualStudio)
  if (isCsharpFile) {
    for (const m of masked.matchAll(/^[ \t]*using[ \t]+(?:static[ \t]+)?([A-Za-z_][A-Za-z0-9_.]*)[ \t]*;/gm)) {
      const ns = m[1] ?? '';
      if (ns && !/^(?:System|Xunit|NUnit|Microsoft\.VisualStudio|FluentAssertions|Moq)(?:\.|$)/i.test(ns)) {
        return true;
      }
    }
  }
  // Java / Kotlin `import com.example.app...;` (STRICTLY scoped to .java/.kt so Python `import os.path` never matches!)
  if (isJvmFile) {
    for (const m of masked.matchAll(/^[ \t]*import[ \t]+(?:static[ \t]+)?([A-Za-z_][A-Za-z0-9_.*]*)[ \t]*;?/gm)) {
      const imp = m[1] ?? '';
      if (
        imp.includes('.') &&
        !/^(?:java|javax|jakarta|kotlin|org\.junit|org\.assertj|org\.mockito|org\.hamcrest)(?:\.|$)/i.test(imp)
      ) {
        return true;
      }
    }
    // Default-package or same-package Java/Kotlin probes referencing declared `src/` production types directly
    if (projectRoot && relPath && /\.(?:java|kt)$/i.test(relPath)) {
      const prodTypes = collectJavaProdTypeNames(projectRoot);
      if (prodTypes.length > 0) {
        const selfStem = path.basename(relPath, path.extname(relPath));
        for (const typeName of prodTypes) {
          if (typeName === selfStem) continue;
          const re = new RegExp(`\\b${typeName}\\b`);
          if (re.test(masked)) {
            return true;
          }
        }
      }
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
      return '.probes/SrProbeAdversarialTest.java';
    case 'cpp':
      return '.probes/__sr_probe_adversarial.cpp';
    default:
      return '.probes/__sr_probe_adversarial.test.ts';
  }
}

export function detectProjectProbeLang(projectRoot: string): ProbeHintLang {
  try {
    const cfg = loadConfig(projectRoot);
    const cmds = `${cfg.verification.testCommand ?? ''} ${cfg.verification.probeCommand ?? ''}`.toLowerCase();
    if (/\bcargo\b/.test(cmds)) return 'rust';
    if (/\bgo\s+test\b/.test(cmds)) return 'go';
    if (/\bdotnet\b/.test(cmds)) return 'csharp';
    if (/\b(?:mvn|gradle|gradlew|javac)\b|\bjava\s+(?:-|[a-z0-9_./\\])/.test(cmds)) return 'java';
    if (/\bctest\b/.test(cmds)) return 'cpp';
    if (/(?:^|[;&|]\s*|\s)(?:pytest|python3?|py)(?:\.exe)?(?:\s|$)|\bunittest\b/.test(cmds)) {
      return 'python';
    }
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
    const counts: Record<ProbeHintLang, number> = {
      java: 0,
      rust: 0,
      go: 0,
      csharp: 0,
      cpp: 0,
      python: 0,
      js: 0
    };
    try {
      const stack: Array<{ dir: string; depth: number }> = [{ dir: srcDir, depth: 0 }];
      while (stack.length > 0) {
        const { dir, depth } = stack.pop()!;
        if (depth > 5) continue;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            if (!entry.name.startsWith('.') && entry.name !== '__pycache__' && entry.name !== 'node_modules') {
              stack.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
            }
            continue;
          }
          if (!entry.isFile()) continue;
          const lower = entry.name.toLowerCase();
          if (/\.(?:java|kt)$/.test(lower)) counts.java++;
          else if (lower.endsWith('.rs')) counts.rust++;
          else if (lower.endsWith('.go')) counts.go++;
          else if (lower.endsWith('.cs')) counts.csharp++;
          else if (/\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/.test(lower)) counts.cpp++;
          else if (lower.endsWith('.py')) counts.python++;
          else if (/\.[cm]?[jt]sx?$/.test(lower)) counts.js++;
        }
      }
      const priorityOrder: ProbeHintLang[] = ['java', 'rust', 'go', 'csharp', 'cpp', 'python', 'js'];
      let bestLang: ProbeHintLang = 'js';
      let bestCount = 0;
      for (const lang of priorityOrder) {
        if (counts[lang] > bestCount) {
          bestCount = counts[lang];
          bestLang = lang;
        }
      }
      if (bestCount > 0) return bestLang;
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
    const foundNames = probeRelPaths.map((p) => path.posix.basename(p)).join(', ');
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Found ${probeRelPaths.length} probe files (${foundNames}; hard limit <= ${MAX_PROBE_FILES}). Delete extra files and consolidate into 1 focused ${expectedHint} file (2-${MAX_PROBE_CASES} cases, <= ${MAX_PROBE_ASSERTIONS} assertions, <= ${MAX_PROBE_LINES} lines).`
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

    if (hasForbiddenTestsImport(raw, rel)) {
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
        const rawBracketTokens = Array.from(
          new Set(
            Array.from(tagSource.matchAll(/\[([A-Za-z][A-Za-z0-9_-]*)\]/g)).map((m) =>
              m[1]!.toUpperCase()
            )
          )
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

    if (probeReferencesProdCode(raw, projectRoot, rel)) {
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
  runnerKind: 'native' | 'configured' | 'custom';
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
): { command: string; runnerKind: 'configured' | 'custom' } | null {
  const trimmedCustom = customCmd?.trim();
  if (trimmedCustom) {
    if (!isCommandSetTrusted(projectRoot, [trimmedCustom])) {
      throw new SpecRuleError(
        'VERIFY_COMMANDS_UNTRUSTED',
        `VERIFY_COMMANDS_UNTRUSTED: Probe command passed via --cmd is not trusted on this machine: "${trimmedCustom}". Configure verification.probeCommand in specrule/config.yaml and trust it in an interactive terminal (\`specrule probe ${changeId} --trust\`) — non-interactive sessions cannot self-trust ad-hoc --cmd commands.`
      );
    }
    return { command: trimmedCustom, runnerKind: 'custom' };
  }
  const cfgProbeCmd = config.verification.probeCommand?.trim();
  if (!cfgProbeCmd) {
    return null;
  }
  if (!isCommandSetTrusted(projectRoot, [cfgProbeCmd])) {
    throw new SpecRuleError(
      'VERIFY_COMMANDS_UNTRUSTED',
      `VERIFY_COMMANDS_UNTRUSTED: Configured verification.probeCommand in specrule/config.yaml is not trusted on this machine: "${cfgProbeCmd}". Trust it via \`specrule verify ${changeId} --trust\` / \`specrule probe ${changeId} --trust\`.`
    );
  }
  return { command: cfgProbeCmd, runnerKind: 'configured' };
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
  // Reject fake compiled/Go probes dropped into pure JS/TS/Python repos to evade native runners
  assertProbeStackMatchesRepo(projectRoot, probeRelPaths);

  // 1. Python probes (.py): native `python -B -m pytest` / stdlib `unittest` (CLI `--cmd` forbidden to prevent bypass)
  const pyProbes = probeRelPaths.filter((p) => p.toLowerCase().endsWith('.py'));
  if (pyProbes.length > 0) {
    if (customCmd?.trim()) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: CLI --cmd is forbidden for Python probes because SpecRule provides a deterministic native runner. Remove --cmd so SpecRule executes .probes/ directly (or configure a trusted verification.probeCommand in specrule/config.yaml).`
      );
    }
    const existingPyPath = process.env.PYTHONPATH;
    const pyEnv: NodeJS.ProcessEnv = {
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONPATH: existingPyPath ? `${projectRoot}${path.delimiter}${existingPyPath}` : projectRoot
    };
    const cfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config);
    if (cfgCmd) {
      assertProbeCommandNotReusingOrdinaryTestCmd(config, cfgCmd.command, pyProbes, 0);
      return {
        command: cfgCmd.command,
        runnerKind: cfgCmd.runnerKind,
        tempFiles: [],
        createdDirs: [],
        env: pyEnv
      };
    }
    const pythonBin = detectPythonBinary();
    const prefersUnittest = /\bunittest\b/i.test(config.verification.testCommand ?? '');
    const hasPytest =
      !prefersUnittest && isExecutableWorking(pythonBin, ['-m', 'pytest', '--version']);
    if (hasPytest) {
      const args = ['-B', '-m', 'pytest', '-p', 'no:cacheprovider', ...pyProbes];
      return {
        command: `${pythonBin} ${args.join(' ')}`,
        runnerKind: 'native',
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
      runnerKind: 'native',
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
      assertProbeCommandNotReusingOrdinaryTestCmd(
        config,
        explicitOrCfgCmd.command,
        rsProbes,
        tempFiles.length
      );
      return {
        command: explicitOrCfgCmd.command,
        runnerKind: explicitOrCfgCmd.runnerKind,
        tempFiles,
        createdDirs
      };
    }
    if (!mountedInRootTests || stems.length === 0) {
      cleanupMountedArtifacts(tempFiles, createdDirs);
      throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rsProbes[0]!));
    }
    const cargoArgs = ['test', ...stems.flatMap((s) => ['--test', s])];
    return {
      command: `cargo ${cargoArgs.join(' ')}`,
      runnerKind: 'native',
      argv: { bin: 'cargo', args: cargoArgs },
      tempFiles,
      createdDirs
    };
  }

  // 3. Go probes (.go): safe mounting into matching package directory
  const goProbes = probeRelPaths.filter((p) => p.toLowerCase().endsWith('.go'));
  if (goProbes.length > 0) {
    if (
      customCmd?.trim() &&
      isExecutableWorking('go', ['version']) &&
      goProbes.every((rel) =>
        Boolean(
          resolveGoProbeTargetDir(
            projectRoot,
            path.join(projectRoot, ...rel.split('/')),
            config.verification.probeTargetDir
          )
        )
      )
    ) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: CLI --cmd is forbidden for Go probes when the native \`go test\` runner can resolve the target package. Remove --cmd.`
      );
    }
    const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
    const hasExplicitMount =
      Boolean(config.verification.probeTargetDir?.trim()) ||
      goProbes.some((rel) =>
        extractProbeDirDirective(fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8'))
          .present
      );
    const cmdTargetsProbesDirectly =
      Boolean(explicitOrCfgCmd) &&
      (explicitOrCfgCmd!.command.includes('.probes') ||
        goProbes.some((p) => explicitOrCfgCmd!.command.includes(path.basename(p))));
    if (explicitOrCfgCmd && !hasExplicitMount && cmdTargetsProbesDirectly) {
      assertProbeCommandNotReusingOrdinaryTestCmd(config, explicitOrCfgCmd.command, goProbes, 0);
      return {
        command: explicitOrCfgCmd.command,
        runnerKind: explicitOrCfgCmd.runnerKind,
        tempFiles: [],
        createdDirs: []
      };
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
      return {
        command: explicitOrCfgCmd.command,
        runnerKind: explicitOrCfgCmd.runnerKind,
        tempFiles,
        createdDirs: []
      };
    }
    const goArgs = ['test', '-run', 'TestSRProbe', '-v', ...Array.from(pkgTargets)];
    return {
      command: `go ${goArgs.join(' ')}`,
      runnerKind: 'native',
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

    assertProbeCommandNotReusingOrdinaryTestCmd(
      config,
      explicitOrCfgCmd.command,
      compiledProbes,
      tempFiles.length
    );

    return {
      command: explicitOrCfgCmd.command,
      runnerKind: explicitOrCfgCmd.runnerKind,
      tempFiles,
      createdDirs
    };
  }

  // 5. JS / TS probes: CLI `--cmd` forbidden (must execute via native Vitest/Node runner or trusted config.yaml probeCommand)
  if (customCmd?.trim()) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: CLI --cmd is forbidden for JS/TS probes because SpecRule provides a deterministic native runner (Vitest / Node test runner). Remove --cmd so SpecRule executes .probes/ directly (or configure a trusted verification.probeCommand in specrule/config.yaml).`
    );
  }
  const cfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config);
  if (cfgCmd) {
    assertProbeCommandNotReusingOrdinaryTestCmd(config, cfgCmd.command, probeRelPaths, 0);
    return {
      command: cfgCmd.command,
      runnerKind: cfgCmd.runnerKind,
      tempFiles: [],
      createdDirs: []
    };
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
        try {
          const cfgLst = fs.lstatSync(tempConfigPath);
          if (cfgLst.isSymbolicLink() || !cfgLst.isFile()) {
            throw new SpecRuleError(
              'PROBE_INVALID',
              `PROBE_INVALID: Refusing symlink or non-file "${toPosixPath(path.relative(projectRoot, tempConfigPath))}" in .probes/.`
            );
          }
          fs.rmSync(tempConfigPath, { force: true });
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
        }
        const probeGlob = `specrule/changes/${changeId}/${PROBES_DIR_NAME}/**/*.{test,spec}.{ts,tsx,js,mjs,cjs}`;
        fs.writeFileSync(
          tempConfigPath,
          `export default { test: { testTimeout: 30000, include: [${JSON.stringify(probeGlob)}] } };\n`,
          { encoding: 'utf8', flag: 'wx' }
        );
        const relCfg = toPosixPath(path.relative(projectRoot, tempConfigPath));
        return {
          command: `npx vitest run --config "${relCfg}"`,
          runnerKind: 'native',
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
    runnerKind: 'native',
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
  const { command, runnerKind, argv, tempFiles, createdDirs, env, isUnittestFallback } = runnerPlan;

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
    probeFiles,
    command,
    runnerKind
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

function toSnakeIdentifier(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `p_${cleaned}` : cleaned;
}

function capStemLength(stem: string, maxLen: number): string {
  if (stem.length <= maxLen) return stem;
  const suffix = crypto.createHash('sha256').update(stem).digest('hex').slice(0, 8);
  return `${stem.slice(0, Math.max(8, maxLen - 9)).replace(/_+$/, '')}_${suffix}`;
}

function buildPromotedProbeFileName(rel: string, changeId: string): string {
  const origBase = path.basename(rel);
  if (/\.py$/i.test(origBase)) {
    const rest = origBase
      .replace(/^(?:__sr_probe_|test_sr_probe_)/i, '')
      .replace(/\.py$/i, '');
    const cid = toSnakeIdentifier(changeId, 'chg');
    const suf = toSnakeIdentifier(rest, 'case');
    return `${capStemLength(`test_probe_${cid}_${suf}`, 96)}.py`;
  }
  if (/\.rs$/i.test(origBase)) {
    const rest = origBase
      .replace(/^(?:__sr_probe_|sr_probe_)/i, '')
      .replace(/(?:_test)?\.rs$/i, '');
    const cid = toSnakeIdentifier(changeId, 'chg');
    const suf = toSnakeIdentifier(rest, 'case');
    return `${capStemLength(`probe_${cid}_${suf}`, 96)}.rs`;
  }
  if (/\.go$/i.test(origBase)) {
    const rest = origBase
      .replace(/^(?:__sr_probe_|sr_probe_)/i, '')
      .replace(/(?:_test)?\.go$/i, '');
    const cid = toSnakeIdentifier(changeId, 'chg');
    const suf = toSnakeIdentifier(rest, 'case');
    return `${capStemLength(`probe_${cid}_${suf}`, 90)}_test.go`;
  }
  return origBase.replace(/^__sr_probe_/i, `probe-${changeId}-`);
}

export function promoteChangeProbes(
  projectRoot: string,
  changeId: string
): PromoteProbesResult {
  if (!isValidChangeId(changeId)) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Invalid changeId "${changeId}" for --promote.`
    );
  }
  const probeFiles = listProbeFiles(projectRoot, changeId);
  if (probeFiles.length === 0) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `No probe files found under specrule/changes/${changeId}/${PROBES_DIR_NAME}/ to promote.`
    );
  }

  // Containment & symlink check on `tests/` directory (never follows symlinks/junctions outside repo)
  const { absDir: testsDir, createdDirs } = resolveContainedProbeTargetDir(projectRoot, 'tests', {
    allowCreate: true
  });

  const existingEntries = new Map<string, string>();
  try {
    for (const name of fs.readdirSync(testsDir)) {
      existingEntries.set(name.toLowerCase(), name);
    }
  } catch (err) {
    cleanupMountedArtifacts([], createdDirs);
    throw err;
  }

  // Pre-flight ALL targets BEFORE writing any file (all-or-nothing, zero partial clobber)
  const plan: Array<{
    from: string;
    toRel: string;
    absDst: string;
    rewritten: string;
    idempotentSkip: boolean;
  }> = [];
  const plannedLowerNames = new Set<string>();

  try {
    for (const rel of probeFiles) {
      const absSrc = path.join(projectRoot, ...rel.split('/'));
      const rawBase = buildPromotedProbeFileName(rel, changeId);
      const baseName = path.basename(rawBase);
      const stem = baseName.split('.')[0] ?? '';
      if (
        !baseName ||
        baseName !== rawBase ||
        /[\\/:*?"<>|\0]/.test(baseName) ||
        baseName.includes('..') ||
        WIN_RESERVED_DEVICE_RE.test(stem)
      ) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Refusing unsafe promoted probe filename "${rawBase}".`
        );
      }
      const lowerName = baseName.toLowerCase();
      if (plannedLowerNames.has(lowerName)) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Case-insensitive filename collision while promoting "${baseName}".`
        );
      }
      plannedLowerNames.add(lowerName);

      const absDst = path.join(testsDir, baseName);
      const toRel = toPosixPath(path.relative(projectRoot, absDst));
      const raw = fs.readFileSync(absSrc, 'utf8');
      // Adjust 4-level deep relative imports (`specrule/changes/<id>/.probes/`) -> 1-level `tests/`
      // Covers static `from`, side-effect `import '...'`, `require(...)`, `require.resolve(...)`,
      // dynamic `import(...)`, and `vi.mock(...)` / `jest.mock(...)`
      const rewritten = raw.replace(
        /((?:\b(?:from|import)\s+|(?:\brequire(?:\.resolve)?|\bimport|\b(?:vi|jest)\.(?:do)?[Mm]ock)\s*\(\s*)['"`])(?:\.\.\/){4}/g,
        '$1../'
      );

      // Check existing entry (exact or case-insensitive) via lstatSync (catches dangling symlinks too!)
      const collidingName = existingEntries.get(lowerName);
      let exactLst: fs.Stats | null = null;
      try {
        exactLst = fs.lstatSync(absDst);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      }

      if (collidingName && collidingName !== baseName) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Refusing to promote "${rel}" to "${toRel}" because case-conflicting entry "tests/${collidingName}" already exists.`
        );
      }

      let idempotentSkip = false;
      if (exactLst) {
        if (exactLst.isSymbolicLink() || !exactLst.isFile()) {
          throw new SpecRuleError(
            'PROBE_INVALID',
            `PROBE_INVALID: Refusing to overwrite existing symlink or non-file "${toRel}" during --promote.`
          );
        }
        const existingContent = fs.readFileSync(absDst, 'utf8');
        if (existingContent === rewritten) {
          idempotentSkip = true;
        } else {
          throw new SpecRuleError(
            'PROBE_INVALID',
            `PROBE_INVALID: Refusing to overwrite existing user test file "${toRel}" with different content during --promote. Rename or merge manually.`
          );
        }
      }

      plan.push({ from: rel, toRel, absDst, rewritten, idempotentSkip });
    }
  } catch (err) {
    cleanupMountedArtifacts([], createdDirs);
    throw err;
  }

  const createdFiles: string[] = [];
  const promotedFiles: Array<{ from: string; to: string }> = [];
  try {
    for (const item of plan) {
      if (!item.idempotentSkip) {
        fs.writeFileSync(item.absDst, item.rewritten, { encoding: 'utf8', flag: 'wx' });
        createdFiles.push(item.absDst);
      }
      promotedFiles.push({ from: item.from, to: item.toRel });
    }
  } catch (err) {
    cleanupMountedArtifacts(createdFiles, createdDirs);
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Target test file appeared concurrently during --promote; aborted without overwriting.`
      );
    }
    throw err;
  }

  return { changeId, promotedFiles };
}
