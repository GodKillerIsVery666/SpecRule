import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { MergedCommitRecord } from '../types.js';
import {
  parseGitDiffNameStatusZ,
  parseGitStatusPorcelainZ,
  resolveGitProjectContext,
  resolveValidMergedCommits,
  toProjectRelPath
} from './git-commits.js';
import { detectCommentStyle, stripCommentsPreservingLiterals } from './lexer.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from './paths.js';
import {
  computeFencedLineMask,
  stripHtmlCommentsOutsideCode
} from './markdown-fence.js';
import { isProductionSourcePath, isTestSourcePath } from './review-planner.js';
import { parseDeltaSpec } from './spec-parser.js';
import { listDeltaSpecCapabilities } from './validator.js';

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

const NEGATIVE_BOUNDARY_REGEX =
  /\b(?:error|invalid|reject|rejects|throw|throws|fail|fails|failure|empty|null|undefined|negative|overflow|underflow|unclosed|malformed|illegal|forbidden|unauthorized|conflict|duplicate|timeout|crash|race|concurrent|exceed|exceeds|missing|boundary|edge|zero|nan|infinity|idor|leak|redact|tamper|deny|denied|block|blocked|rollback|corrupt)\b|(?:非法|无效|错误|异常|拒绝|抛出|失败|空串|空值|负数|越界|边界|未闭合|并发|冲突|重复|越权|崩溃|脱敏|超额|回滚|伪造|拦截|阻断|畸形)/i;

const EXPLICIT_SCENARIO_ID_REGEX = /\[([A-Za-z][A-Za-z0-9_-]{0,15})(?::[a-z]+)?\]/;

const TEST_DECL_REGEX =
  /^\s*(?:(?:it|test|describe)(?:\.(?:only|each))?\s*\(|(?:async\s+)?def\s+test_[a-zA-Z0-9_]+\s*\(|func\s+Test[a-zA-Z0-9_]+\s*\(|t\.Run\s*\(|#\[(?:[\w:]+::)?test(?:\([^)]*\))?\]|(?:TEST|TEST_F|TEST_P|TYPED_TEST|TEST_CASE|SCENARIO|START_TEST)\s*\(|(?:@(?!Disabled\b|Ignore\b)[A-Za-z_][A-Za-z0-9_.]*(?:\([^)]*\))?\s+)*(?:(?:public|protected|static|final|synchronized|strictfp)\s+)*void\s+test_[a-zA-Z0-9_]+\s*\((?:\s*void\s*)?\)(?![^{]*;)|\[(?:Fact|Theory|Test|TestMethod)(?:\([^)]*\))?\]|@Test(?:\([^)]*\))?)/;

const SKIP_DECL_REGEX =
  /(?:\b(?:it|test|describe)\.skip\s*\(|\b(?:xit|xtest|xdescribe)\s*\(|@pytest\.mark\.skip|@unittest\.skip|\bt\.Skip\s*\(|#\[ignore\]|\bDISABLED_[a-zA-Z0-9_]+|\[(?:Fact|Theory)\s*\([^)]*Skip\s*=|\[Ignore\b|@Disabled\b|@Ignore\b)/;

const NEGATIVE_ASSERT_REGEX =
  /(?:\.toThrow(?:Error)?\b|\.rejects\b|assert\.throws\b|assert\.rejects\b|pytest\.raises\b|assertRaises\w*\b|#\[should_panic(?:\s*\([^)]*\))?\s*\]|expect\s*\([^)]*\)\.toBeNull\b|expect\s*\([^)]*\)\.toBe\(false\)|err\s*!=\s*nil|(?:EXPECT|ASSERT)_(?:ANY_)?THROW\b|REQUIRE_THROWS\b|Assert\.Throws\w*\b|Assertions\.assertThrows\w*\b|\bassertThrows\w*\b|\bexpectThrows\w*\b|\b(?:[A-Z][A-Za-z0-9_]*)?Error\b)/;

const RUST_CHAR_LIT_RE =
  /^'(?:[^'\\\n]|\\(?:[nrt0'\\"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\}))'/;

/**
 * Balanced-parenthesis Rust negative assertion counter operating on comment/string-stripped Rust code:
 * - Counts multi-line `assert!(... .is_err())`, `assert!(! ... .is_ok())`, `assert!(matches!(..., Err(...)))`
 * - Excludes negated positive assertions (`assert!(!r.is_err())`, `assert!(!matches!(r, Err(_)))`)
 *   and bare control-flow checks (`if r.is_err()`, `if matches!(r, Err(_))`)
 * - Counts `.unwrap_err()` and `.expect_err(...)`.
 */
function countRustExtraNegativeAssertions(cleanedRust: string): number {
  let count = 0;

  // 1. Direct `.unwrap_err(` / `.expect_err(` calls
  const unwrapMatches = cleanedRust.match(/\.(?:unwrap_err|expect_err)\s*\(/g);
  if (unwrapMatches) count += unwrapMatches.length;

  // 2. Balanced `assert!(...)` macro calls (handles rustfmt multiline splits cleanly)
  const assertRe = /\bassert!\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = assertRe.exec(cleanedRust)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    let depth = 0;
    let closeIdx = -1;
    for (let j = openIdx; j < cleanedRust.length; j++) {
      const c = cleanedRust[j]!;
      if (c === '(') depth++;
      else if (c === ')') {
        depth--;
        if (depth === 0) {
          closeIdx = j;
          break;
        }
      }
    }
    if (closeIdx === -1) continue;
    // Extract first macro argument (before top-level comma for optional failure message)
    let innerDepth = 0;
    let firstArgEnd = closeIdx;
    for (let j = openIdx + 1; j < closeIdx; j++) {
      const c = cleanedRust[j]!;
      if (c === '(' || c === '[' || c === '{') innerDepth++;
      else if (c === ')' || c === ']' || c === '}') innerDepth--;
      else if (c === ',' && innerDepth === 0) {
        firstArgEnd = j;
        break;
      }
    }
    const expr = cleanedRust.slice(openIdx + 1, firstArgEnd).trim();
    if (!expr) continue;

    if (expr.startsWith('!')) {
      // Negated assertion: `assert!(!r.is_ok())` is a true negative assertion,
      // while `assert!(!r.is_err())` and `assert!(!matches!(r, Err(_)))` are positive assertions!
      const body = expr.slice(1).trim();
      if (/\.is_ok\s*\(\s*\)\s*$/.test(body) || /^matches!\s*\([\s\S]*\bOk\s*\(/.test(body)) {
        count++;
      }
    } else {
      if (
        (/\.is_err\s*\(\s*\)/.test(expr) && !/==\s*false\b/.test(expr)) ||
        /\bmatches!\s*\([\s\S]*\bErr\s*\(/.test(expr)
      ) {
        count++;
      }
    }
  }

  return count;
}

const SKIP_DIRS = new Set([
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

export function extractScenarioIdFromHeading(name: string): string | null {
  const m = name.match(EXPLICIT_SCENARIO_ID_REGEX);
  return m ? m[1]!.toUpperCase() : null;
}

export function extractScenarioIdsFromMarkdown(markdown: string): string[] {
  const ids = new Set<string>();
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const { mask } = computeFencedLineMask(lines);
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const line = lines[i]!;
    if (!/^####\s+(?:Scenario\b|场景(?=\s|\[|:|：|$))/i.test(line)) continue;
    const id = extractScenarioIdFromHeading(line);
    if (id) ids.add(id);
  }
  return Array.from(ids);
}

export function isNegativeOrBoundaryScenario(name: string, body: string): boolean {
  if (/\[[A-Za-z][A-Za-z0-9_-]{0,15}:(?:edge|error|negative|security|boundary)\]/i.test(name)) {
    return true;
  }
  return NEGATIVE_BOUNDARY_REGEX.test(`${name}\n${body}`);
}

/**
 * Canonical NFKC + whitespace-collapsed key for order-preserving Invariant deduplication.
 */
export function normalizeInvariantKey(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Extracts explicit `### Invariant:` / `### 不变量:` lines from any SpecRule spec markdown
 * (ignoring HTML placeholder comments and deduplicating in order via NFKC normalization).
 */
export function extractInvariantsFromMarkdown(markdown: string): string[] {
  // Mask fenced code blocks & strip closed HTML comments strictly outside code spans
  const withoutComments = stripHtmlCommentsOutsideCode(markdown);
  const lines = withoutComments.replace(/\r\n/g, '\n').split('\n');
  const invariants: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^###\s+(?:Invariant|不变量)\s*[:：]?\s*(.*)$/i);
    if (!m) continue;
    const inlineTitle = m[1]!.trim();
    // Collect first non-empty body line if present
    let detail = '';
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j]!.trim();
      if (/^#{1,4}\s+/.test(next)) break;
      if (next) {
        detail = next.replace(/^[-*]\s+/, '');
        break;
      }
    }
    const combined =
      inlineTitle && detail && !detail.includes(inlineTitle)
        ? `${inlineTitle}: ${detail}`
        : inlineTitle || detail;
    if (combined) {
      const key = normalizeInvariantKey(combined);
      if (!seen.has(key)) {
        seen.add(key);
        invariants.push(combined);
      }
    }
  }
  return invariants;
}

/**
 * Parses scenarios across a change's delta specs (full mode) or micro `spec.md` (quick mode).
 */
export function collectChangeScenarios(
  projectRoot: string,
  changeId: string
): ParsedScenarioTag[] {
  const changeDir = getChangeDir(projectRoot, changeId);
  const scenarios: ParsedScenarioTag[] = [];

  // 1. Full-mode delta specs under specs/<cap>/spec.md
  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
    const rel = toPosixPath(path.relative(projectRoot, specPath));
    const parsed = parseDeltaSpec(fs.readFileSync(specPath, 'utf8'));
    for (const req of [...parsed.added, ...parsed.modified]) {
      for (const sc of req.scenarios) {
        scenarios.push({
          id: extractScenarioIdFromHeading(sc.name),
          capability: cap,
          requirement: req.name,
          name: sc.name,
          isNegativeOrBoundary: isNegativeOrBoundaryScenario(sc.name, sc.body),
          file: rel,
          line: sc.line
        });
      }
    }
  }

  // 2. Quick-mode micro spec.md directly in changeDir
  const microSpecPath = path.join(changeDir, 'spec.md');
  if (scenarios.length === 0 && fs.existsSync(microSpecPath)) {
    const rel = toPosixPath(path.relative(projectRoot, microSpecPath));
    const lines = fs.readFileSync(microSpecPath, 'utf8').replace(/\r\n/g, '\n').split('\n');
    const { mask } = computeFencedLineMask(lines);
    for (let i = 0; i < lines.length; i++) {
      if (mask[i]) continue;
      const m = lines[i]!.match(/^####\s+(?:Scenario\b|场景(?=\s|\[|:|：|$))\s*[:：]?\s*(.+)$/i);
      if (!m) continue;
      const name = m[1]!.trim();
      const bodyLines: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (!mask[j] && /^#{1,4}\s+/.test(lines[j]!)) break;
        bodyLines.push(lines[j]!);
      }
      const body = bodyLines.join('\n');
      scenarios.push({
        id: extractScenarioIdFromHeading(name),
        capability: changeId,
        requirement: 'Quick Micro-Spec',
        name,
        isNegativeOrBoundary: isNegativeOrBoundaryScenario(name, body),
        file: rel,
        line: i + 1
      });
    }
  }

  return scenarios;
}

function listAllTestFiles(projectRoot: string): string[] {
  const results: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const abs = path.join(dir, entry.name);
        const rel = toPosixPath(path.relative(projectRoot, abs));
        if (isTestSourcePath(rel)) results.push(rel);
      }
    }
  };
  walk(projectRoot);
  return results.sort();
}

function simpleGlobMatches(relPosixPath: string, rawGlob: string): boolean {
  const normGlob = toPosixPath(rawGlob.trim()).replace(/^\.\//, '');
  if (!normGlob) return false;
  let re = '^';
  for (let i = 0; i < normGlob.length; i++) {
    const ch = normGlob[i]!;
    if (ch === '*' && normGlob[i + 1] === '*') {
      if (normGlob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (ch === '*') {
      re += '[^/]*';
    } else if (ch === '?') {
      re += '[^/]';
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  re += '$';
  try {
    return new RegExp(re, process.platform === 'win32' ? 'i' : '').test(relPosixPath);
  } catch {
    return false;
  }
}

/**
 * Collects the deterministic priority set of test files belonging to `changeId`:
 * `.red-receipt.json` testFiles ∪ `.specrule.yaml` redEvidence.testFiles ∪ `mergedCommits` test files
 * ∪ current git dirty/untracked test files ∪ existing test files matching `.specrule.yaml#touchGlobs`.
 */
export function collectChangePriorityTestFiles(
  projectRoot: string,
  changeId: string,
  allTestFiles?: string[]
): string[] {
  const changeDir = getChangeDir(projectRoot, changeId);
  const found = new Set<string>();
  const addIfExistingTest = (rawRel: string) => {
    const clean = toPosixPath(rawRel.trim()).replace(/^\.\//, '');
    if (!clean || clean.startsWith('..') || path.isAbsolute(clean) || !isTestSourcePath(clean)) return;
    if (fs.existsSync(path.join(projectRoot, ...clean.split('/')))) {
      found.add(clean);
    }
  };

  // 1. `.red-receipt.json` testFiles
  const receiptPath = path.join(changeDir, '.red-receipt.json');
  if (fs.existsSync(receiptPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as {
        testFiles?: Array<{ relPath?: string }>;
      };
      for (const tf of parsed.testFiles ?? []) {
        if (typeof tf?.relPath === 'string') addIfExistingTest(tf.relPath);
      }
    } catch {
      // Ignore corrupt receipt
    }
  }

  // 2. `.specrule.yaml`: `redEvidence.testFiles`, `mergedCommits`, `touchGlobs`
  let mergedCommits: MergedCommitRecord[] = [];
  let touchGlobs: string[] = [];
  const metaPath = path.join(changeDir, CHANGE_META_FILE);
  if (fs.existsSync(metaPath)) {
    try {
      const meta = YAML.parse(fs.readFileSync(metaPath, 'utf8')) as {
        redEvidence?: { testFiles?: string[] };
        mergedCommits?: MergedCommitRecord[];
        touchGlobs?: string[];
      };
      for (const tf of meta?.redEvidence?.testFiles ?? []) {
        if (typeof tf === 'string') addIfExistingTest(tf);
      }
      if (Array.isArray(meta?.mergedCommits)) mergedCommits = meta.mergedCommits;
      if (Array.isArray(meta?.touchGlobs)) {
        touchGlobs = meta.touchGlobs.filter((g): g is string => typeof g === 'string' && g.trim().length > 0);
      }
    } catch {
      // Ignore malformed metadata
    }
  }

  const gitCtx = resolveGitProjectContext(projectRoot);
  if (gitCtx.isGit) {
    // 3. `mergedCommits` test files
    for (const mc of resolveValidMergedCommits(projectRoot, mergedCommits)) {
      try {
        const raw = execFileSync(
          'git',
          ['-c', 'core.quotepath=false', 'diff', '--name-status', '-M', '-z', `${mc.baseSha}..${mc.mergeSha}`],
          { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
        );
        for (const rec of parseGitDiffNameStatusZ(raw)) {
          if (rec.status.startsWith('D')) continue;
          const rel = toProjectRelPath(rec.path, gitCtx.relPrefix);
          if (rel) addIfExistingTest(rel);
        }
      } catch {
        // Skip unreachable range
      }
    }

    // 4. Current git dirty / untracked test files inside projectRoot
    try {
      const status = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z'],
        { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const entry of parseGitStatusPorcelainZ(status)) {
        if (entry.xy.includes('D')) continue;
        const rel = toProjectRelPath(entry.path, gitCtx.relPrefix);
        if (rel) addIfExistingTest(rel);
      }
    } catch {
      // Non-fatal
    }
  }

  // 5. Existing test files matching `.specrule.yaml#touchGlobs`
  if (touchGlobs.length > 0) {
    const candidates = allTestFiles ?? listAllTestFiles(projectRoot);
    for (const rel of candidates) {
      if (touchGlobs.some((g) => simpleGlobMatches(rel, g))) {
        addIfExistingTest(rel);
      }
    }
  }

  return Array.from(found).sort();
}

function leadingIndentWidth(line: string): number {
  let width = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += 4;
    else break;
  }
  return width;
}

/**
 * Extracts explicit `[Sn]` / `@spec Sn` tags strictly from a Python test function's
 * syntax-position docstring (the very first logical statement inside `def test_*` / `async def test_*`).
 * Excludes f-strings/bytes, body statements after the first statement, and adjacent functions.
 */
function extractPythonDocstringTags(
  lines: string[],
  declIdx: number,
  extractTags: (line: string) => string[]
): string[] {
  const declLine = lines[declIdx] ?? '';
  if (!/^\s*(?:async\s+)?def\s+test_[A-Za-z0-9_]+\s*\(/.test(declLine)) {
    return [];
  }
  const defIndent = leadingIndentWidth(declLine);

  // Locate the closing `:` of the `def` signature (handling multi-line parameter lists & return annotations)
  let sigEndIdx = -1;
  let colonCol = -1;
  let parenDepth = 0;
  const maxSigEnd = Math.min(lines.length - 1, declIdx + 20);
  for (let row = declIdx; row <= maxSigEnd; row++) {
    const text = lines[row]!;
    let inQuote: string | null = null;
    for (let col = 0; col < text.length; col++) {
      const ch = text[col]!;
      if (inQuote) {
        if (ch === '\\') {
          col++;
          continue;
        }
        if (ch === inQuote) inQuote = null;
        continue;
      }
      if (ch === '#') break;
      if (ch === '"' || ch === "'") {
        inQuote = ch;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        parenDepth++;
      } else if (ch === ')' || ch === ']' || ch === '}') {
        parenDepth = Math.max(0, parenDepth - 1);
      } else if (ch === ':' && parenDepth === 0) {
        sigEndIdx = row;
        colonCol = col;
        break;
      }
    }
    if (sigEndIdx !== -1) break;
  }
  if (sigEndIdx === -1) return [];

  const isStandaloneStatementTail = (tail: string): boolean => {
    const trimmedTail = tail.trim();
    return (
      trimmedTail === '' ||
      trimmedTail.startsWith('#') ||
      trimmedTail.startsWith(';')
    );
  };

  /**
   * Finds the first unescaped occurrence of triple quote `quote` (`"""` or `'''`) in `str`.
   * Counts preceding backslashes so `\"\"\"` (escaped) is skipped while `\\"""` (escaped backslash + close) closes.
   */
  const findUnescapedTripleQuote = (str: string, quote: string): number => {
    const qCh = quote[0]!;
    for (let idx = 0; idx <= str.length - 3; idx++) {
      if (str[idx] === qCh && str[idx + 1] === qCh && str[idx + 2] === qCh) {
        let backslashes = 0;
        let b = idx - 1;
        while (b >= 0 && str[b] === '\\') {
          backslashes++;
          b--;
        }
        if (backslashes % 2 === 0) {
          return idx;
        }
      }
    }
    return -1;
  };

  const parseStringLiteralFrom = (
    startRow: number,
    startText: string
  ): string[] => {
    const m = startText.match(/^(r|u|ru|ur)?("""|'''|"|')/i);
    if (!m) return [];
    const quote = m[2]!;
    const afterOpen = startText.slice(m[0].length);
    if (quote.length === 1) {
      // Single-line string literal (must be standalone expression statement, not `"x".upper()` or `"x" + y`)
      let escaped = false;
      for (let i = 0; i < afterOpen.length; i++) {
        const ch = afterOpen[i]!;
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          escaped = true;
          continue;
        }
        if (ch === quote) {
          const tail = afterOpen.slice(i + 1);
          if (!isStandaloneStatementTail(tail)) return [];
          return extractTags(afterOpen.slice(0, i));
        }
      }
      return [];
    }

    // Triple-quoted docstring (single-line or multi-line, hard cap 40 lines, backslash-escape aware)
    const closeIdxSameLine = findUnescapedTripleQuote(afterOpen, quote);
    if (closeIdxSameLine !== -1) {
      const tail = afterOpen.slice(closeIdxSameLine + 3);
      if (!isStandaloneStatementTail(tail)) return [];
      return extractTags(afterOpen.slice(0, closeIdxSameLine));
    }
    const collected: string[] = [afterOpen];
    const maxDocEnd = Math.min(lines.length - 1, startRow + 39);
    for (let r = startRow + 1; r <= maxDocEnd; r++) {
      const cur = lines[r]!;
      const closeIdx = findUnescapedTripleQuote(cur, quote);
      if (closeIdx !== -1) {
        const tail = cur.slice(closeIdx + 3);
        if (!isStandaloneStatementTail(tail)) return [];
        collected.push(cur.slice(0, closeIdx));
        return extractTags(collected.join('\n'));
      }
      collected.push(cur);
    }
    return [];
  };

  // Inline single-line body: `def test_x(): """[S1]"""`
  const inlineAfterColon = lines[sigEndIdx]!.slice(colonCol + 1).trim();
  if (inlineAfterColon && !inlineAfterColon.startsWith('#')) {
    return parseStringLiteralFrom(sigEndIdx, inlineAfterColon);
  }

  // Multi-line body: skip blank & `#` comment lines until the FIRST logical statement
  const maxBodyScan = Math.min(lines.length - 1, sigEndIdx + 40);
  for (let row = sigEndIdx + 1; row <= maxBodyScan; row++) {
    const raw = lines[row]!;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = leadingIndentWidth(raw);
    if (indent <= defIndent) return [];
    return parseStringLiteralFrom(row, trimmed);
  }
  return [];
}

/**
 * 2A Cross-language millisecond source scan for explicit `[S1]` / `@spec S1` scenario traceability.
 * Prioritizes change-scoped test files (RED receipt / mergedCommits / dirty git / touchGlobs) so
 * unrelated capabilities sharing `[S1]`/`[S2]` never hijack attribution or leak into `contractTests`.
 */
export function scanScenarioTraceability(
  projectRoot: string,
  changeId: string
): TraceabilityReport {
  const scenarios = collectChangeScenarios(projectRoot, changeId);
  const explicitIds = Array.from(
    new Set(scenarios.map((s) => s.id).filter((id): id is string => Boolean(id)))
  );
  const hasNegativeScenario = scenarios.some((s) => s.isNegativeOrBoundary);

  const allTestFiles = listAllTestFiles(projectRoot);
  const priorityFiles = collectChangePriorityTestFiles(projectRoot, changeId, allTestFiles);
  const prioritySet = new Set(priorityFiles);
  const fallbackFiles = allTestFiles.filter((f) => !prioritySet.has(f));

  const tagMap = new Map<string, ScenarioTraceMatch>();
  const priorityMatchedFilesSet = new Set<string>();
  const seenAnyTag = new Set<string>();

  const tagPatterns = [
    /\[([A-Za-z][A-Za-z0-9_-]{0,15})\]/g,
    /@spec\s+([A-Za-z][A-Za-z0-9_-]{0,15})\b/gi
  ];

  const extractTags = (line: string): string[] => {
    const found: string[] = [];
    for (const re of tagPatterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        const candidate = m[1]!.toUpperCase();
        // Match explicit scenario IDs like S1, S2, S-01, REQ-1 (ignore generic words like UTF-8)
        if (/^[A-Z]+-?\d+$/.test(candidate)) {
          found.push(candidate);
        }
      }
    }
    return found;
  };

  const scanFileList = (files: string[], fromPriority: boolean) => {
    for (const rel of files) {
      const abs = path.join(projectRoot, ...rel.split('/'));
      let lines: string[];
      try {
        lines = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').split('\n');
      } catch {
        continue;
      }

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const isSkip = SKIP_DECL_REGEX.test(line);
        const isDecl = TEST_DECL_REGEX.test(line) || isSkip;

        // Universal fallback: explicit `@spec <ID>` on ANY comment line inside a recognized test file
        // works across all languages (including Lua, Zig, Swift, Ruby, PHP, etc.) without false blocking.
        const isCommentLine = /^\s*(?:\/\/|#|\/\*|\*|--)/.test(line);
        if (!isDecl) {
          if (isCommentLine && /@spec\s+[A-Za-z][A-Za-z0-9_-]{0,15}\b/i.test(line)) {
            const fallbackRe = /@spec\s+([A-Za-z][A-Za-z0-9_-]{0,15})\b/gi;
            let fm: RegExpExecArray | null;
            while ((fm = fallbackRe.exec(line)) !== null) {
              const tag = fm[1]!.toUpperCase();
              if (!/^[A-Z]+-?\d+$/.test(tag)) continue;
              seenAnyTag.add(tag);
              const nextLine = lines[i + 1] ?? '';
              const nextSkipped = SKIP_DECL_REGEX.test(nextLine);
              if (fromPriority && !nextSkipped) priorityMatchedFilesSet.add(rel);
              const existing = tagMap.get(tag);
              const shouldReplace =
                !existing ||
                (existing.skipped && !nextSkipped) ||
                (!existing.fromPriority && fromPriority && !nextSkipped);
              if (shouldReplace) {
                tagMap.set(tag, {
                  scenarioId: tag,
                  file: rel,
                  line: i + 1,
                  declaration: line.trim().slice(0, 100),
                  skipped: nextSkipped,
                  fromPriority
                });
              }
            }
          }
          continue;
        }

        // Inspect preceding comment/decorator lines:
        // - For Python `.py`, walk contiguous decorator stacks including multi-line `@decorator(\n  ...\n)` calls
        // - For other languages, inspect up to 2 preceding comment/attribute lines
        const isPythonFile = rel.toLowerCase().endsWith('.py');
        const precedingTags: string[] = [];
        let prevSkipped = false;
        if (isPythonFile) {
          let parenBalance = 0; // positive while walking backward inside a multi-line decorator `(...)` / `[...]`
          const maxPyLookback = 24;
          for (let back = 1; back <= maxPyLookback && i - back >= 0; back++) {
            const rawPrev = lines[i - back]!;
            const prev = rawPrev.trim();
            if (!prev) {
              if (parenBalance > 0) continue;
              break;
            }
            // Strip trailing `#` comment outside quotes when tracking decorator bracket balance
            let codePart = prev;
            let qCh: string | null = null;
            for (let ci = 0; ci < prev.length; ci++) {
              const c = prev[ci]!;
              if (qCh) {
                if (c === '\\') { ci++; continue; }
                if (c === qCh) qCh = null;
              } else if (c === '"' || c === "'") {
                qCh = c;
              } else if (c === '#') {
                codePart = prev.slice(0, ci).trim();
                break;
              }
            }
            if (parenBalance > 0) {
              if (SKIP_DECL_REGEX.test(prev)) prevSkipped = true;
              if (prev.startsWith('@') || prev.startsWith('#')) {
                precedingTags.push(...extractTags(prev));
              }
              for (let ci = codePart.length - 1; ci >= 0; ci--) {
                const c = codePart[ci]!;
                if (c === ')' || c === ']' || c === '}') parenBalance++;
                else if (c === '(' || c === '[' || c === '{') parenBalance = Math.max(0, parenBalance - 1);
              }
              if (parenBalance === 0 && !prev.startsWith('@')) {
                break;
              }
              continue;
            }
            if (prev.startsWith('#') || prev.startsWith('@')) {
              if (SKIP_DECL_REGEX.test(prev)) prevSkipped = true;
              precedingTags.push(...extractTags(prev));
              continue;
            }
            // End of a multi-line decorator call, e.g. `)` or `],)`
            if (/[)\]]$/.test(codePart)) {
              let delta = 0;
              for (let ci = codePart.length - 1; ci >= 0; ci--) {
                const c = codePart[ci]!;
                if (c === ')' || c === ']' || c === '}') delta++;
                else if (c === '(' || c === '[' || c === '{') delta--;
              }
              if (delta > 0) {
                parenBalance = delta;
                if (SKIP_DECL_REGEX.test(prev)) prevSkipped = true;
                continue;
              }
            }
            break;
          }
        } else {
          for (let back = 1; back <= 2 && i - back >= 0; back++) {
            const prev = lines[i - back]!.trim();
            if (!prev) break;
            if (SKIP_DECL_REGEX.test(prev)) prevSkipped = true;
            if (/^(?:\/\/|#|\/\*|\*|--|\[|@)/.test(prev)) {
              precedingTags.push(...extractTags(prev));
            } else {
              break;
            }
          }
        }
        const effectiveSkip = isSkip || prevSkipped;
        const pythonDocTags = isPythonFile
          ? extractPythonDocstringTags(lines, i, extractTags)
          : [];
        const tags = [...extractTags(line), ...precedingTags, ...pythonDocTags];

        for (const tag of tags) {
          seenAnyTag.add(tag);
          if (fromPriority && !effectiveSkip) priorityMatchedFilesSet.add(rel);
          const existing = tagMap.get(tag);
          // Prefer priority-set non-skipped declarations over fallback or skipped declarations
          const shouldReplace =
            !existing ||
            (existing.skipped && !effectiveSkip) ||
            (!existing.fromPriority && fromPriority && !effectiveSkip);
          if (shouldReplace) {
            tagMap.set(tag, {
              scenarioId: tag,
              file: rel,
              line: i + 1,
              declaration: line.trim().slice(0, 100),
              skipped: effectiveSkip,
              fromPriority
            });
          }
        }
      }
    }
  };

  // Phase 1: Always scan ALL change-scoped priority test files first
  scanFileList(priorityFiles, true);
  // Phase 2: Fall back to remaining test files ONLY for unmapped scenarios (never writes fallback files to contractTests!)
  const hasUnresolvedPriority = explicitIds.some((id) => {
    const hit = tagMap.get(id);
    return !hit || hit.skipped;
  });
  if (hasUnresolvedPriority || explicitIds.length === 0) {
    scanFileList(fallbackFiles, false);
  }

  const explicitSet = new Set(explicitIds);
  const mapped: ScenarioTraceMatch[] = [];
  const unmappedIds: string[] = [];
  const skippedIds: string[] = [];

  for (const id of explicitIds) {
    const hit = tagMap.get(id);
    if (!hit) {
      unmappedIds.push(id);
    } else if (hit.skipped) {
      skippedIds.push(id);
      mapped.push(hit);
    } else {
      mapped.push(hit);
    }
  }

  const orphanTags = Array.from(seenAnyTag)
    .filter((tag) => explicitIds.length > 0 && !explicitSet.has(tag))
    .sort();

  const priorityMappedFiles = Array.from(
    new Set([
      ...mapped.filter((m) => !m.skipped && m.fromPriority).map((m) => m.file),
      ...Array.from(priorityMatchedFilesSet)
    ])
  ).sort();

  return {
    scenarios,
    explicitIds,
    mapped,
    unmappedIds,
    skippedIds,
    orphanTags,
    hasNegativeScenario,
    priorityMappedFiles
  };
}

/**
 * Frozen v1 legacy test-case counter snapshot (preserved strictly for seamless migration of
 * pre-v0.6.3 `spec-index.json` contract baselines lacking `counterVersion: 2`).
 */
export function countTestCasesLegacyV1(content: string): number {
  const m = content.match(
    /(?:^|[^\w.])(?:it|test)(?:\.(?:only|each))?\s*\(|\bdef\s+test_[a-zA-Z0-9_]+\s*\(|\bfunc\s+Test[a-zA-Z0-9_]+\s*\(|#\[test\]/gm
  );
  return m ? m.length : 0;
}

type CountLang = 'js' | 'python' | 'go' | 'rust' | 'cpp' | 'csharp' | 'java' | 'kotlin' | 'unknown';

function detectCountLang(filePath?: string): CountLang {
  if (!filePath) return 'unknown';
  const ext = path.extname(filePath).toLowerCase();
  if (['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx'].includes(ext)) return 'js';
  if (ext === '.py') return 'python';
  if (ext === '.go') return 'go';
  if (ext === '.rs') return 'rust';
  if (['.c', '.cc', '.cpp', '.cxx', '.h', '.hpp'].includes(ext)) return 'cpp';
  if (ext === '.cs') return 'csharp';
  if (ext === '.java') return 'java';
  if (ext === '.kt' || ext === '.kts') return 'kotlin';
  return 'unknown';
}

const JS_REGEX_PREFIX_CHARS = new Set([
  '(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '^', '~', '+', '-', '*', '%', '>', '<'
]);
const JS_REGEX_PREFIX_WORDS = new Set([
  'return', 'case', 'throw', 'in', 'of', 'typeof', 'void', 'delete', 'new', 'yield', 'await', 'else', 'do', 'export', 'default'
]);

function canStartJsRegex(out: string, prevRawChar: string): boolean {
  if (prevRawChar === '<') return false; // Protect JSX closing tags `</tag>`
  let k = out.length - 1;
  while (k >= 0 && /\s/.test(out[k]!)) k--;
  if (k < 0) return true;
  const ch = out[k]!;
  if ((ch === '+' || ch === '-') && k > 0 && out[k - 1] === ch) return false;
  if (JS_REGEX_PREFIX_CHARS.has(ch)) return true;
  if (/[A-Za-z0-9_$]/.test(ch)) {
    let start = k;
    while (start > 0 && /[A-Za-z0-9_$]/.test(out[start - 1]!)) start--;
    return JS_REGEX_PREFIX_WORDS.has(out.slice(start, k + 1));
  }
  return false;
}

/**
 * Strips comments AND blanks out string/regex literal interiors while preserving newlines and outer
 * delimiters, preventing fake test declarations inside comments or string fixtures from being
 * counted while remaining safe for Rust lifetimes (`'a`), `#[test]` attributes, Python escaped
 * triple-quoted docstrings, Java text blocks, Kotlin nested comments, C# `@"`/`@$"`/`$@"` verbatim
 * strings, Rust raw strings, and JS/TS regex literals.
 */
function stripCommentsAndStringBodies(code: string, lang: CountLang): string {
  const src = code.replace(/\r\n/g, '\n');
  const len = src.length;
  let out = '';

  const appendBlankPreservingNewlines = (start: number, end: number) => {
    for (let k = start; k < end; k++) {
      out += src[k] === '\n' ? '\n' : ' ';
    }
  };

  for (let i = 0; i < len; i++) {
    const ch = src[i]!;
    const next = i + 1 < len ? src[i + 1]! : '';

    if (lang === 'python') {
      if (ch === '#') {
        while (i < len && src[i] !== '\n') i++;
        if (i < len && src[i] === '\n') out += '\n';
        continue;
      }
      if ((ch === '"' || ch === "'") && src.slice(i, i + 3) === ch.repeat(3)) {
        const delim = ch.repeat(3);
        out += delim;
        let j = i + 3;
        let end = -1;
        while (j < len) {
          if (src[j] === '\\') {
            j += 2;
            continue;
          }
          if (src[j] === ch && src[j + 1] === ch && src[j + 2] === ch) {
            end = j;
            break;
          }
          j++;
        }
        appendBlankPreservingNewlines(i + 3, end === -1 ? len : end);
        if (end !== -1) out += delim;
        i = end === -1 ? len - 1 : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const q = ch;
        out += q;
        let j = i + 1;
        while (j < len && src[j] !== '\n') {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === q) break;
          j++;
        }
        appendBlankPreservingNewlines(i + 1, Math.min(j, len));
        if (j < len && src[j] === q) {
          out += q;
          i = j;
        } else {
          i = j - 1;
        }
        continue;
      }
      out += ch;
      continue;
    }

    // C-family line comment
    if (ch === '/' && next === '/') {
      while (i < len && src[i] !== '\n') i++;
      if (i < len && src[i] === '\n') out += '\n';
      continue;
    }
    // C-family block comment (supports nested /* /* */ */ for Rust & Kotlin; preserves spaces & newlines)
    if (ch === '/' && next === '*') {
      const supportsNested = lang === 'rust' || lang === 'kotlin';
      let depth = 1;
      let j = i + 2;
      out += '  ';
      while (j < len && depth > 0) {
        if (supportsNested && src[j] === '/' && src[j + 1] === '*') {
          depth++;
          out += '  ';
          j += 2;
        } else if (src[j] === '*' && src[j + 1] === '/') {
          depth--;
          out += '  ';
          j += 2;
        } else {
          out += src[j] === '\n' ? '\n' : ' ';
          j++;
        }
      }
      i = j - 1;
      continue;
    }

    // JS/TS regex literal `/.../` (prevents backticks/quotes inside regex from breaking lexer)
    if (lang === 'js' && ch === '/' && next !== '/' && next !== '*' && canStartJsRegex(out, i > 0 ? src[i - 1]! : '')) {
      let j = i + 1;
      let inClass = false;
      let closeIdx = -1;
      while (j < len && src[j] !== '\n') {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === '[' && !inClass) {
          inClass = true;
          j++;
          continue;
        }
        if (src[j] === ']' && inClass) {
          inClass = false;
          j++;
          continue;
        }
        if (src[j] === '/' && !inClass) {
          closeIdx = j;
          break;
        }
        j++;
      }
      if (closeIdx !== -1) {
        out += '/';
        appendBlankPreservingNewlines(i + 1, closeIdx);
        out += '/';
        i = closeIdx;
        continue;
      }
    }

    // Java text block (backslash-escaped) & Kotlin raw triple-quoted string (no backslash escape)
    if ((lang === 'java' || lang === 'kotlin') && ch === '"' && src.slice(i, i + 3) === '"""') {
      out += '"""';
      let end = -1;
      if (lang === 'java') {
        let j = i + 3;
        while (j < len) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === '"' && src[j + 1] === '"' && src[j + 2] === '"') {
            end = j;
            break;
          }
          j++;
        }
      } else {
        end = src.indexOf('"""', i + 3);
      }
      appendBlankPreservingNewlines(i + 3, end === -1 ? len : end);
      if (end !== -1) out += '"""';
      i = end === -1 ? len - 1 : end + 2;
      continue;
    }

    // C# verbatim & verbatim-interpolated strings (@"...", @$"...", $@"...")
    if (lang === 'csharp') {
      let verbStart = -1;
      if (ch === '@' && next === '"') {
        verbStart = i + 2;
      } else if (
        ((ch === '@' && next === '$') || (ch === '$' && next === '@')) &&
        src[i + 2] === '"'
      ) {
        verbStart = i + 3;
      }
      if (verbStart !== -1) {
        out += src.slice(i, verbStart);
        let j = verbStart;
        while (j < len) {
          if (src[j] === '"' && src[j + 1] === '"') { j += 2; continue; }
          if (src[j] === '"') break;
          j++;
        }
        appendBlankPreservingNewlines(verbStart, Math.min(j, len));
        if (j < len && src[j] === '"') { out += '"'; i = j; } else { i = len - 1; }
        continue;
      }
    }

    // Rust raw string r#"..."# / br#"..."#
    if (lang === 'rust' && (ch === 'r' || (ch === 'b' && next === 'r'))) {
      let k = ch === 'b' ? i + 2 : i + 1;
      let hashes = 0;
      while (k < len && src[k] === '#') { hashes++; k++; }
      if (k < len && src[k] === '"') {
        const close = `"${'#'.repeat(hashes)}`;
        const end = src.indexOf(close, k + 1);
        out += src.slice(i, k + 1);
        appendBlankPreservingNewlines(k + 1, end === -1 ? len : end);
        if (end !== -1) out += close;
        i = end === -1 ? len - 1 : end + close.length - 1;
        continue;
      }
    }

    // C++ raw string R"delim(...)delim"
    if (lang === 'cpp' && ch === 'R' && next === '"') {
      const openParen = src.indexOf('(', i + 2);
      if (openParen !== -1 && openParen - (i + 2) <= 16) {
        const delim = src.slice(i + 2, openParen);
        const close = `)${delim}"`;
        const end = src.indexOf(close, openParen + 1);
        out += src.slice(i, openParen + 1);
        appendBlankPreservingNewlines(openParen + 1, end === -1 ? len : end);
        if (end !== -1) out += close;
        i = end === -1 ? len - 1 : end + close.length - 1;
        continue;
      }
    }

    // JS/TS/Go template or backtick raw string `...`
    if ((lang === 'js' || lang === 'go') && ch === '`') {
      out += '`';
      let j = i + 1;
      while (j < len) {
        if (lang === 'js' && src[j] === '\\') { j += 2; continue; }
        if (src[j] === '`') break;
        j++;
      }
      appendBlankPreservingNewlines(i + 1, Math.min(j, len));
      if (j < len && src[j] === '`') { out += '`'; i = j; } else { i = len - 1; }
      continue;
    }

    // Standard double-quoted string "..."
    if (ch === '"') {
      out += '"';
      let j = i + 1;
      while (j < len && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '"') break;
        j++;
      }
      appendBlankPreservingNewlines(i + 1, Math.min(j, len));
      if (j < len && src[j] === '"') { out += '"'; i = j; } else { i = j - 1; }
      continue;
    }

    // Single-quoted string/char literal (for Rust, ONLY strip valid char literals so dual lifetimes `'a`..`'b` NEVER swallow code!)
    if (ch === "'") {
      if (lang === 'rust') {
        const cm = src.slice(i).match(RUST_CHAR_LIT_RE);
        if (cm) {
          out += "'";
          appendBlankPreservingNewlines(i + 1, i + cm[0].length - 1);
          out += "'";
          i += cm[0].length - 1;
          continue;
        }
        out += ch;
        continue;
      }
      let j = i + 1;
      let found = -1;
      while (j < len && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === "'") { found = j; break; }
        j++;
      }
      if (found !== -1) {
        out += "'";
        appendBlankPreservingNewlines(i + 1, found);
        out += "'";
        i = found;
        continue;
      }
    }

    out += ch;
  }
  return out;
}

function updateGroupingDepth(text: string, initialDepth: number): number {
  let depth = initialDepth;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
  }
  return Math.max(0, depth);
}

/**
 * Extension-gated 8-language test-case counter shared by Diff-to-Test auditing and
 * `spec-index.json` living-contract baseline tracking.
 * Strips comments & string literal bodies, excludes `describe(` wrappers and skipped/ignored
 * declarations (including contiguous multi-line decorator/attribute stacks), and counts
 * parameterized declarations (`it.each`/`test.each`/`[Theory]`/`@ParameterizedTest`) as 1.
 * Falls back conservatively to `countTestCasesLegacyV1` for unrecognized extensions.
 */
export function countTestCases(content: string, filePath?: string): number {
  const lang = detectCountLang(filePath);
  if (lang === 'unknown') {
    return countTestCasesLegacyV1(content);
  }

  const cleaned = stripCommentsAndStringBodies(content, lang);
  const lines = cleaned.split('\n');
  let count = 0;

  if (lang === 'js') {
    for (const line of lines) {
      if (
        /^\s*(?:it|test)\s*\.\s*(?:skip|skipIf|todo)\b|^\s*(?:xit|xtest|describe)\b/.test(line)
      ) {
        continue;
      }
      if (/^\s*(?:it|test)(?:\s*\.\s*(?:only|each|concurrent))*\s*\(/.test(line)) {
        count++;
      }
    }
    return count;
  }

  if (lang === 'python') {
    let skipInStack = false;
    let inDecorator = false;
    let parenDepth = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (inDecorator) {
        parenDepth = updateGroupingDepth(trimmed, parenDepth);
        if (parenDepth === 0) inDecorator = false;
        continue;
      }
      if (trimmed.startsWith('@')) {
        if (/^@(?:pytest\.mark\.skip(?:if)?|unittest\.skip(?:If|Unless)?)\b/i.test(trimmed)) {
          skipInStack = true;
        }
        parenDepth = updateGroupingDepth(trimmed, 0);
        if (parenDepth > 0) inDecorator = true;
        continue;
      }
      if (/^(?:async\s+)?def\s+test_[a-zA-Z0-9_]+\s*\(/.test(trimmed)) {
        if (!skipInStack) count++;
      }
      skipInStack = false;
    }
    return count;
  }

  if (lang === 'go') {
    for (const line of lines) {
      if (/^\s*func\s+Test[a-zA-Z0-9_]+\s*\(/.test(line)) {
        count++;
      } else if (/\bt\.Run\s*\(/.test(line)) {
        count++;
      }
    }
    return count;
  }

  if (lang === 'rust') {
    let hasTestAttr = false;
    let hasIgnoreAttr = false;
    let inAttr = false;
    let bracketDepth = 0;
    let attrBuf = '';
    const evalRustAttr = (attr: string) => {
      if (/^#\[(?:[\w:]+::)?test(?:\s*\([\s\S]*\))?\]$/.test(attr.trim())) hasTestAttr = true;
      if (/^#\[ignore(?:\s*=|\s*\(|\])/.test(attr.trim())) hasIgnoreAttr = true;
    };
    const flushRustAttrs = () => {
      if (hasTestAttr && !hasIgnoreAttr) count++;
      hasTestAttr = false;
      hasIgnoreAttr = false;
    };
    for (const line of lines) {
      let rest = line.trim();
      if (!rest) continue;
      while (rest) {
        if (inAttr) {
          let closePos = -1;
          for (let idx = 0; idx < rest.length; idx++) {
            const c = rest[idx]!;
            if (c === '[') bracketDepth++;
            else if (c === ']') {
              bracketDepth--;
              if (bracketDepth === 0) {
                closePos = idx;
                break;
              }
            }
          }
          if (closePos === -1) {
            attrBuf += '\n' + rest;
            rest = '';
          } else {
            attrBuf += '\n' + rest.slice(0, closePos + 1);
            evalRustAttr(attrBuf);
            attrBuf = '';
            inAttr = false;
            rest = rest.slice(closePos + 1).trim();
          }
          continue;
        }
        if (rest.startsWith('#[')) {
          let depth = 0;
          let closePos = -1;
          for (let idx = 1; idx < rest.length; idx++) {
            const c = rest[idx]!;
            if (c === '[') depth++;
            else if (c === ']') {
              depth--;
              if (depth === 0) {
                closePos = idx;
                break;
              }
            }
          }
          if (closePos === -1) {
            inAttr = true;
            bracketDepth = depth;
            attrBuf = rest;
            rest = '';
          } else {
            evalRustAttr(rest.slice(0, closePos + 1));
            rest = rest.slice(closePos + 1).trim();
          }
          continue;
        }
        flushRustAttrs();
        rest = '';
      }
    }
    flushRustAttrs();
    return count;
  }

  if (lang === 'cpp') {
    for (const line of lines) {
      const m = line.match(
        /^\s*(?:TEST|TEST_F|TEST_P|TYPED_TEST|TEST_CASE|SCENARIO|START_TEST)\s*\(([^)]*)/
      );
      if (m) {
        if (!/\bDISABLED_[A-Za-z0-9_]+/.test(m[1] ?? '')) count++;
        continue;
      }
      if (/^\s*void\s+test_[a-zA-Z0-9_]+\s*\(/.test(line)) {
        count++;
      }
    }
    return count;
  }

  if (lang === 'csharp') {
    let hasTestAttr = false;
    let hasSkipAttr = false;
    let inAttr = false;
    let bracketDepth = 0;
    let attrBuf = '';
    const evalCsAttr = (attr: string) => {
      if (/\[(?:Fact|Theory|Test|TestMethod)(?:\s*\([\s\S]*\))?\]/.test(attr)) {
        hasTestAttr = true;
        if (/\[(?:Fact|Theory)\s*\([\s\S]*\bSkip\s*=/.test(attr)) hasSkipAttr = true;
      }
      if (/\[Ignore\b/.test(attr)) hasSkipAttr = true;
    };
    const flushCsAttrs = () => {
      if (hasTestAttr && !hasSkipAttr) count++;
      hasTestAttr = false;
      hasSkipAttr = false;
    };
    for (const line of lines) {
      let rest = line.trim();
      if (!rest) continue;
      while (rest) {
        if (inAttr) {
          let closePos = -1;
          for (let idx = 0; idx < rest.length; idx++) {
            const c = rest[idx]!;
            if (c === '[') bracketDepth++;
            else if (c === ']') {
              bracketDepth--;
              if (bracketDepth === 0) {
                closePos = idx;
                break;
              }
            }
          }
          if (closePos === -1) {
            attrBuf += '\n' + rest;
            rest = '';
          } else {
            attrBuf += '\n' + rest.slice(0, closePos + 1);
            evalCsAttr(attrBuf);
            attrBuf = '';
            inAttr = false;
            rest = rest.slice(closePos + 1).trim();
          }
          continue;
        }
        if (rest.startsWith('[')) {
          let depth = 0;
          let closePos = -1;
          for (let idx = 0; idx < rest.length; idx++) {
            const c = rest[idx]!;
            if (c === '[') depth++;
            else if (c === ']') {
              depth--;
              if (depth === 0) {
                closePos = idx;
                break;
              }
            }
          }
          if (closePos === -1) {
            inAttr = true;
            bracketDepth = depth;
            attrBuf = rest;
            rest = '';
          } else {
            evalCsAttr(rest.slice(0, closePos + 1));
            rest = rest.slice(closePos + 1).trim();
          }
          continue;
        }
        flushCsAttrs();
        rest = '';
      }
    }
    flushCsAttrs();
    return count;
  }

  // Java / Kotlin (brace- & semicolon-aware scanner supporting multi-line annotations,
  // multi-line pure-Java `void test_*() {` signatures, Kotlin expression-body `@Test`,
  // same-line multiple methods, and strict exclusion of `;`-terminated interface/abstract declarations).
  const PLAIN_JAVA_TEST_HEADER_RE =
    /^(?:(?:public|protected|static|final|synchronized|strictfp)\s+)*void\s+test_[A-Za-z0-9_]+\s*\(\s*\)(?:\s+throws\s+[A-Za-z0-9_.$]+(?:\s*,\s*[A-Za-z0-9_.$]+)*)?$/;
  let hasTestAnno = false;
  let hasSkipAnno = false;
  let headerHasTestAnno = false;
  let headerHasSkipAnno = false;
  let headerBuf = '';
  const flushJavaAnnos = () => {
    if (hasTestAnno && !hasSkipAnno) count++;
    if (hasTestAnno) headerHasTestAnno = true;
    if (hasSkipAnno) headerHasSkipAnno = true;
    hasTestAnno = false;
    hasSkipAnno = false;
  };
  const resetHeader = () => {
    headerBuf = '';
    headerHasTestAnno = false;
    headerHasSkipAnno = false;
  };

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    if (/\s/.test(ch)) {
      if (headerBuf && !headerBuf.endsWith(' ')) headerBuf += ' ';
      continue;
    }
    if (ch === '@') {
      const m = cleaned.slice(i).match(/^@([A-Za-z_][A-Za-z0-9_.]*)/);
      if (m) {
        const annoName = m[1]!;
        if (/(?:^|\.)(?:Test|ParameterizedTest|RepeatedTest)$/.test(annoName)) {
          hasTestAnno = true;
        }
        if (/(?:^|\.)(?:Disabled|Ignore)$/.test(annoName)) {
          hasSkipAnno = true;
        }
        let j = i + m[0].length;
        while (j < cleaned.length && /\s/.test(cleaned[j]!)) j++;
        if (cleaned[j] === '(') {
          let depth = 0;
          while (j < cleaned.length) {
            const c = cleaned[j]!;
            if (c === '(' || c === '[' || c === '{') depth++;
            else if (c === ')' || c === ']' || c === '}') {
              depth--;
              if (depth === 0) {
                j++;
                break;
              }
            }
            j++;
          }
        }
        i = j - 1;
        continue;
      }
    }
    if (ch === '{') {
      flushJavaAnnos();
      const normalizedHeader = headerBuf.replace(/\s+/g, ' ').trim();
      if (
        !headerHasTestAnno &&
        !headerHasSkipAnno &&
        PLAIN_JAVA_TEST_HEADER_RE.test(normalizedHeader)
      ) {
        count++;
      }
      resetHeader();
      continue;
    }
    if (ch === ';' || ch === '}') {
      flushJavaAnnos();
      resetHeader();
      continue;
    }
    // Regular declaration token: flush any pending annotation stack onto current header
    if (hasTestAnno || hasSkipAnno) {
      flushJavaAnnos();
    }
    headerBuf += ch;
  }
  flushJavaAnnos();
  return count;
}

function extractExportedSymbols(code: string): string[] {
  const syms = new Set<string>();
  for (const m of code.matchAll(
    /\bexport\s+(?:async\s+)?(?:function|class|const|let)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g
  )) {
    syms.add(m[1]!);
  }
  // Python top-level `def name(` (non-private)
  for (const m of code.matchAll(/^def\s+([a-zA-Z][a-zA-Z0-9_]*)\s*\(/gm)) {
    syms.add(m[1]!);
  }
  return Array.from(syms).sort();
}

/**
 * Deterministic 3-line Diff-to-Test X-Ray:
 * 1. Exported symbols in changed prod files vs test references;
 * 2. Added throw/error guard lines vs negative test assertions;
 * 3. Test file additions, deletions, and shrunk test counts vs HEAD.
 */
export function computeDiffToTestAudit(
  projectRoot: string,
  mergedCommits?: readonly MergedCommitRecord[]
): DiffToTestAudit {
  const changedProdSet = new Set<string>();
  const changedTestSet = new Set<string>();
  const deletedTestSet = new Set<string>();
  const newlyAddedTestFiles = new Set<string>();
  const firstMergedBaseByTestFile = new Map<string, string>();
  const gitPathByTestFile = new Map<string, string>();
  const renameOriginByTestFile = new Map<string, { baseSha: string; origGitPath: string }>();
  const shrunkTestFiles: Array<{ file: string; before: number; after: number }> = [];

  let addedProdText = '';
  let addedTestText = '';
  const mergedAddedTestByFile = new Map<string, string>();
  const workingTreeAddedLinesByTestFile = new Map<string, Set<number>>();
  const untrackedTestFiles = new Set<string>();
  const stripTestForNeg = (code: string, rel: string): string => {
    const lang = detectCountLang(rel);
    if (lang === 'unknown') {
      return stripCommentsPreservingLiterals(code, detectCommentStyle(rel));
    }
    return stripCommentsAndStringBodies(code, lang);
  };
  let addedTestCases = 0;

  const gitCtx = resolveGitProjectContext(projectRoot);
  const isGit = gitCtx.isGit;
  const hasHead = gitCtx.hasHead;

  if (isGit) {
    const validMergedCommits = resolveValidMergedCommits(projectRoot, mergedCommits);

    // 1. Include exact merged worktree commit ranges first so post-merge baseline is preserved
    for (const mc of validMergedCommits) {
      try {
        const nsRaw = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--name-status',
            '-M25%',
            '-z',
            `${mc.baseSha}..${mc.mergeSha}`
          ],
          { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 5 * 1024 * 1024 }
        );
        for (const entry of parseGitDiffNameStatusZ(nsRaw)) {
          const rel = toProjectRelPath(entry.path, gitCtx.relPrefix);
          if (!rel) continue;
          const abs = path.join(projectRoot, ...rel.split('/'));
          const isRename = entry.status.startsWith('R') && Boolean(entry.oldPath);
          const oldRel = entry.oldPath ? toProjectRelPath(entry.oldPath, gitCtx.relPrefix) : null;
          if (isTestSourcePath(rel)) {
            gitPathByTestFile.set(rel, entry.path);
            if (isRename && entry.oldPath) {
              if (oldRel) {
                deletedTestSet.delete(oldRel);
                changedTestSet.delete(oldRel);
              }
              if (oldRel && newlyAddedTestFiles.has(oldRel)) {
                newlyAddedTestFiles.add(rel);
              } else if (oldRel && renameOriginByTestFile.has(oldRel)) {
                renameOriginByTestFile.set(rel, renameOriginByTestFile.get(oldRel)!);
              } else if (oldRel && firstMergedBaseByTestFile.has(oldRel)) {
                const prevBase = firstMergedBaseByTestFile.get(oldRel)!;
                firstMergedBaseByTestFile.set(rel, prevBase);
                renameOriginByTestFile.set(rel, { baseSha: prevBase, origGitPath: entry.oldPath });
              } else if (
                ((oldRel && isTestSourcePath(oldRel)) || isTestSourcePath(entry.oldPath)) &&
                !renameOriginByTestFile.has(rel)
              ) {
                renameOriginByTestFile.set(rel, { baseSha: mc.baseSha, origGitPath: entry.oldPath });
              }
            } else {
              if (!firstMergedBaseByTestFile.has(rel)) {
                firstMergedBaseByTestFile.set(rel, mc.baseSha);
                if (entry.status.startsWith('A')) {
                  newlyAddedTestFiles.add(rel);
                }
              }
            }
            if (entry.status.startsWith('D') || !fs.existsSync(abs)) {
              deletedTestSet.add(rel);
              changedTestSet.delete(rel);
            } else {
              changedTestSet.add(rel);
              deletedTestSet.delete(rel);
            }
          } else if (isProductionSourcePath(rel) && fs.existsSync(abs)) {
            changedProdSet.add(rel);
          }
        }
      } catch {
        // Ignore git diff error
      }

      try {
        const rawMergedDiff = execFileSync(
          'git',
          ['-c', 'core.quotepath=false', 'diff', '-U0', `${mc.baseSha}..${mc.mergeSha}`],
          { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 10 * 1024 * 1024 }
        );
        let currentFile: string | null = null;
        let currentGitPath: string | null = null;
        let inHeader = false;
        let newLineNo = 0;
        const mergedLinesInCommit = new Map<string, { gitPath: string; lines: Set<number> }>();
        for (const line of rawMergedDiff.split(/\r?\n/)) {
          if (line.startsWith('diff --git ')) {
            currentFile = null;
            currentGitPath = null;
            inHeader = true;
          } else if (inHeader && line.startsWith('+++ b/')) {
            const rawPosix = toPosixPath(line.slice(6).replace(/\t$/, '').trim());
            currentGitPath = rawPosix;
            currentFile = toProjectRelPath(rawPosix, gitCtx.relPrefix);
          } else if (inHeader && line.startsWith('+++ /dev/null')) {
            currentFile = null;
            currentGitPath = null;
          } else if (line.startsWith('@@ ')) {
            inHeader = false;
            const hm = line.match(/\+(\d+)(?:,\d+)?/);
            newLineNo = hm ? Number.parseInt(hm[1]!, 10) : 0;
          } else if (!inHeader && line.startsWith('+') && currentFile) {
            const content = line.slice(1);
            if (isProductionSourcePath(currentFile)) {
              addedProdText += `${content}\n`;
            } else if (isTestSourcePath(currentFile)) {
              addedTestText += `${content}\n`;
              if (currentGitPath && newLineNo > 0) {
                let rec = mergedLinesInCommit.get(currentFile);
                if (!rec) {
                  rec = { gitPath: currentGitPath, lines: new Set<number>() };
                  mergedLinesInCommit.set(currentFile, rec);
                }
                rec.lines.add(newLineNo);
              }
            }
            if (newLineNo > 0) newLineNo++;
          } else if (!inHeader && !line.startsWith('-') && !line.startsWith('\\') && newLineNo > 0) {
            newLineNo++;
          }
        }
        // Extract full-file comment/string-stripped lines at the merged commit snapshot
        for (const [rel, rec] of mergedLinesInCommit.entries()) {
          try {
            const fullAtMerge = execFileSync('git', ['show', `${mc.mergeSha}:${rec.gitPath}`], {
              cwd: gitCtx.repoRoot,
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
              maxBuffer: 5 * 1024 * 1024
            });
            const cleanedLines = stripTestForNeg(fullAtMerge, rel).split('\n');
            const extracted = Array.from(rec.lines)
              .sort((a, b) => a - b)
              .map((ln) => cleanedLines[ln - 1] ?? '')
              .join('\n');
            mergedAddedTestByFile.set(rel, `${mergedAddedTestByFile.get(rel) ?? ''}${extracted}\n`);
          } catch {
            // Ignore unreadable merged commit blob
          }
        }
      } catch {
        // Ignore
      }
    }

    // 2. Include uncommitted working tree changes against HEAD using NUL-delimited `-z`
    try {
      const statusRaw = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z'],
        { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const entry of parseGitStatusPorcelainZ(statusRaw)) {
        const rel = toProjectRelPath(entry.path, gitCtx.relPrefix);
        if (!rel) continue;
        const abs = path.join(projectRoot, ...rel.split('/'));
        const oldRel = entry.oldPath ? toProjectRelPath(entry.oldPath, gitCtx.relPrefix) : null;
        if (isTestSourcePath(rel)) {
          gitPathByTestFile.set(rel, entry.path);
          if (entry.oldPath) {
            if (oldRel) {
              deletedTestSet.delete(oldRel);
              changedTestSet.delete(oldRel);
            }
            if (oldRel && newlyAddedTestFiles.has(oldRel)) {
              newlyAddedTestFiles.add(rel);
            } else if (oldRel && renameOriginByTestFile.has(oldRel)) {
              renameOriginByTestFile.set(rel, renameOriginByTestFile.get(oldRel)!);
            } else if (oldRel && firstMergedBaseByTestFile.has(oldRel)) {
              const prevBase = firstMergedBaseByTestFile.get(oldRel)!;
              firstMergedBaseByTestFile.set(rel, prevBase);
              renameOriginByTestFile.set(rel, { baseSha: prevBase, origGitPath: entry.oldPath });
            } else if (
              ((oldRel && isTestSourcePath(oldRel)) || isTestSourcePath(entry.oldPath)) &&
              hasHead &&
              !renameOriginByTestFile.has(rel)
            ) {
              renameOriginByTestFile.set(rel, { baseSha: 'HEAD', origGitPath: entry.oldPath });
            }
          }
          if (entry.xy.includes('D') || !fs.existsSync(abs)) {
            deletedTestSet.add(rel);
            changedTestSet.delete(rel);
          } else {
            changedTestSet.add(rel);
            deletedTestSet.delete(rel);
          }
        } else if (isProductionSourcePath(rel) && fs.existsSync(abs)) {
          changedProdSet.add(rel);
        }
      }
    } catch {
      // Ignore
    }

    // Check shrunk & added test counts against exact pre-change baseline (handling renames via origGitPath)
    for (const rel of changedTestSet) {
      if (newlyAddedTestFiles.has(rel)) {
        try {
          const curContent = fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8');
          addedTestCases += countTestCases(curContent, rel);
        } catch {}
        continue;
      }
      const renameOrigin = renameOriginByTestFile.get(rel);
      const baselineRef = renameOrigin?.baseSha ?? firstMergedBaseByTestFile.get(rel) ?? (hasHead ? 'HEAD' : null);
      const baselineGitPath =
        renameOrigin?.origGitPath ?? gitPathByTestFile.get(rel) ?? `${gitCtx.relPrefix}${rel}`;
      if (!baselineRef) continue;
      try {
        const baseContent = execFileSync('git', ['show', `${baselineRef}:${baselineGitPath}`], {
          cwd: gitCtx.repoRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        });
        const curContent = fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8');
        const before = countTestCases(baseContent, baselineGitPath);
        const after = countTestCases(curContent, rel);
        if (after < before) {
          shrunkTestFiles.push({ file: rel, before, after });
        } else {
          addedTestCases += Math.max(0, after - before);
        }
      } catch {
        // Newly added test file (or shallow boundary missing baselineGitPath) -> count safely without false shrink
        if (!renameOrigin) {
          try {
            const curContent = fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8');
            addedTestCases += countTestCases(curContent, rel);
          } catch {}
        }
      }
    }

    // Collect added lines from working-tree git diff
    try {
      const diffArgs = hasHead
        ? ['-c', 'core.quotepath=false', 'diff', '-U0', 'HEAD']
        : ['-c', 'core.quotepath=false', 'diff', '-U0'];
      const rawDiff = execFileSync('git', diffArgs, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      });
      let currentFile: string | null = null;
      let inHeader = false;
      let newLineNo = 0;
      for (const line of rawDiff.split(/\r?\n/)) {
        if (line.startsWith('diff --git ')) {
          currentFile = null;
          inHeader = true;
        } else if (inHeader && line.startsWith('+++ b/')) {
          const rawPosix = toPosixPath(line.slice(6).replace(/\t$/, '').trim());
          currentFile = toProjectRelPath(rawPosix, gitCtx.relPrefix);
        } else if (inHeader && line.startsWith('+++ /dev/null')) {
          currentFile = null;
        } else if (line.startsWith('@@ ')) {
          inHeader = false;
          const hm = line.match(/\+(\d+)(?:,\d+)?/);
          newLineNo = hm ? Number.parseInt(hm[1]!, 10) : 0;
        } else if (!inHeader && line.startsWith('+') && currentFile) {
          const content = line.slice(1);
          if (isProductionSourcePath(currentFile)) {
            addedProdText += `${content}\n`;
          } else if (isTestSourcePath(currentFile)) {
            addedTestText += `${content}\n`;
            if (newLineNo > 0) {
              let set = workingTreeAddedLinesByTestFile.get(currentFile);
              if (!set) {
                set = new Set<number>();
                workingTreeAddedLinesByTestFile.set(currentFile, set);
              }
              set.add(newLineNo);
            }
          }
          if (newLineNo > 0) newLineNo++;
        } else if (!inHeader && !line.startsWith('-') && !line.startsWith('\\') && newLineNo > 0) {
          newLineNo++;
        }
      }
    } catch {}

    // Include untracked files
    try {
      const untracked = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
        { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      )
        .split('\0')
        .filter(Boolean)
        .map(toPosixPath);
      for (const rel of untracked) {
        const abs = path.join(projectRoot, ...rel.split('/'));
        if (!fs.existsSync(abs)) continue;
        const stat = fs.statSync(abs);
        if (!stat.isFile() || stat.size > 256 * 1024) continue;
        const text = fs.readFileSync(abs, 'utf8');
        if (isProductionSourcePath(rel)) {
          addedProdText += `${text}\n`;
        } else if (isTestSourcePath(rel)) {
          addedTestText += `${text}\n`;
          untrackedTestFiles.add(rel);
        }
      }
    } catch {}
  }

  const changedProdFiles = Array.from(changedProdSet);
  const changedTestFiles = Array.from(changedTestSet);
  const deletedTestFiles = Array.from(deletedTestSet);

  // Fallback for non-git or already-committed test text scanning
  const allTests = listAllTestFiles(projectRoot);
  let allTestCorpus = addedTestText;
  const allTestStrippedEntries: Array<{ rel: string; text: string }> = [];
  for (const rel of allTests) {
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const stat = fs.statSync(abs);
      if (stat.isFile() && stat.size <= 256 * 1024) {
        const raw = fs.readFileSync(abs, 'utf8');
        allTestCorpus += `\n${raw}`;
        allTestStrippedEntries.push({ rel, text: stripTestForNeg(raw, rel) });
      }
    } catch {}
  }

  const exportedSymbols = extractExportedSymbols(addedProdText);
  const referencedExports = exportedSymbols.filter((sym) =>
    new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(allTestCorpus)
  );
  const unreferencedExports = exportedSymbols.filter((s) => !referencedExports.includes(s));

  const throwMatches = addedProdText.match(
    /\b(?:throw\s+new\s+\w+|throw\s+\w+|raise\s+\w+|return\s+Err\(|errors\.New\()/g
  );
  const addedThrowOrGuardLines = throwMatches ? throwMatches.length : 0;

  // Build line-accurate comment & string-body stripped negative-assertion corpus from full files
  // so `git diff -U0` fragments inside multi-line `/* ... */` blocks never false-positive or swallow code.
  const addedTestStrippedEntries: Array<{ rel: string; text: string }> = [];
  for (const [rel, chunk] of mergedAddedTestByFile.entries()) {
    addedTestStrippedEntries.push({ rel, text: chunk });
  }
  for (const rel of untrackedTestFiles) {
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        addedTestStrippedEntries.push({ rel, text: stripTestForNeg(fs.readFileSync(abs, 'utf8'), rel) });
      }
    } catch {}
  }
  for (const [rel, lineNums] of workingTreeAddedLinesByTestFile.entries()) {
    if (untrackedTestFiles.has(rel)) continue;
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const cleanedLines = stripTestForNeg(fs.readFileSync(abs, 'utf8'), rel).split('\n');
        const extracted = Array.from(lineNums)
          .sort((a, b) => a - b)
          .map((ln) => cleanedLines[ln - 1] ?? '')
          .join('\n');
        addedTestStrippedEntries.push({ rel, text: extracted });
      }
    } catch {}
  }
  const negEntries = addedTestText.trim() ? addedTestStrippedEntries : allTestStrippedEntries;
  let addedNegativeAssertions = 0;
  for (const entry of negEntries) {
    const baseMatches = entry.text.match(new RegExp(NEGATIVE_ASSERT_REGEX.source, 'g'));
    if (baseMatches) addedNegativeAssertions += baseMatches.length;
    if (/\.rs$/i.test(entry.rel)) {
      addedNegativeAssertions += countRustExtraNegativeAssertions(entry.text);
    }
  }

  const summaryLines = [
    `Exports Coverage: ${referencedExports.length}/${exportedSymbols.length} changed export(s) referenced in tests${unreferencedExports.length > 0 ? ` (untested: ${unreferencedExports.slice(0, 5).join(', ')})` : ''}`,
    `Negative/Error Coverage: ${addedThrowOrGuardLines} added throw/error guard(s) vs ${addedNegativeAssertions} negative test assertion(s)`,
    `Test Suite Delta: +${addedTestCases} test case(s) across ${changedTestFiles.length} test file(s)${deletedTestFiles.length > 0 ? ` | DELETED: ${deletedTestFiles.join(', ')}` : ''}${shrunkTestFiles.length > 0 ? ` | SHRUNK: ${shrunkTestFiles.map((s) => `${s.file}(${s.before}->${s.after})`).join(', ')}` : ''}`
  ];

  return {
    changedProdFiles: changedProdFiles.sort(),
    changedTestFiles: changedTestFiles.sort(),
    exportedSymbols,
    referencedExports,
    unreferencedExports,
    addedThrowOrGuardLines,
    addedNegativeAssertions,
    addedTestCases,
    deletedTestFiles: deletedTestFiles.sort(),
    shrunkTestFiles,
    summaryLines
  };
}
