import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { RedEvidenceSummary, RedReceiptQuality } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import {
  parseGitStatusPorcelainZ,
  resolveGitProjectContext,
  toProjectRelPath
} from './git-commits.js';
import {
  detectCommentStyle,
  findMatchingBraceEnd,
  findMatchingParenEnd,
  stripCommentsPreservingLiterals
} from './lexer.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from './paths.js';
import { terminateProcessTree } from './process-monitor.js';
import { isProductionSourcePath, isTestSourcePath } from './review-planner.js';
import { normalizeRepoKey } from './trust.js';
import { readChangeMetadata } from './validator.js';

export const RED_RECEIPT_FILE = '.red-receipt.json';

export interface TestBlockSnapshot {
  id: string;
  normalizedBody: string;
  assertionTokens?: string[];
  headerContext?: string;
}

export interface RedTestFileSnapshot {
  relPath: string;
  sha256: string;
  assertionCount: number;
  blocks: TestBlockSnapshot[];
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

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

function normalizeCodeForProdHash(content: string, filePath = ''): string {
  // Lexically strip comments while preserving string/URL/regex literals so comment-only edits
  // cannot forge prod changes AND string URLs like `'https://example.com'` are never truncated.
  const style = filePath ? detectCommentStyle(filePath) : 'c-family';
  const stripped = stripCommentsPreservingLiterals(content.replace(/\r\n/g, '\n'), style);
  const lines = stripped
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.join('\n').replace(/\s+/g, ' ');
}

/**
 * Computes a normalized content fingerprint of production source files ONLY.
 * Missing or empty production tree hashes deterministically to `EMPTY_PROD_TREE` (valid pure-TDD RED start).
 */
export function computeProductionTokenFingerprint(projectRoot: string): string {
  const prodPaths: string[] = [];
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
        if (isProductionSourcePath(rel)) {
          prodPaths.push(rel);
        }
      }
    }
  };
  walk(projectRoot);
  if (prodPaths.length === 0) return 'EMPTY_PROD_TREE';

  const hash = crypto.createHash('sha256');
  for (const rel of prodPaths.sort()) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    try {
      const stat = fs.statSync(abs);
      if (stat.size > 512 * 1024) continue;
      const norm = normalizeCodeForProdHash(fs.readFileSync(abs, 'utf8'), rel);
      hash.update(`P:${rel}:${sha256(norm)}\0`);
    } catch {
      // Ignore unreadable
    }
  }
  return hash.digest('hex').slice(0, 16);
}

function normalizeBlockBody(
  raw: string,
  style: 'c-family' | 'python' = 'c-family'
): string {
  const stripped = stripCommentsPreservingLiterals(raw.replace(/\r\n/g, '\n'), style);
  return stripped.replace(/\s+/g, ' ').trim();
}

const MULTI_LANG_ASSERT_LINE_RE =
  /(?:(?:^|:)\s*assert(?:\s+|\()|\bexpect\s*\(|\bself\.assert\w*\s*\(|\bassert(?:\.\w+)?\s*\(|\b(?:debug_)?assert(?:_eq|_ne)?!\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\b(?:require|assert)\.\w+\s*\(|\bpytest\.raises\s*\(|\b(?:EXPECT|ASSERT|TEST_ASSERT|REQUIRE|CHECK)(?:_\w+)?\s*\(|\b(?:Assert|Assertions)\.\w+\s*\()/;

const MULTI_LANG_ASSERT_COUNT_RE =
  /(?:(?:^|:)\s*assert(?:\s+|\()|\bexpect\s*\(|\bself\.assert\w*\s*\(|\bassert(?:\.\w+)?\s*\(|\b(?:debug_)?assert(?:_eq|_ne)?!\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\b(?:require|assert)\.\w+\s*\(|\bpytest\.raises\s*\(|\b(?:EXPECT|ASSERT|TEST_ASSERT|REQUIRE|CHECK)(?:_\w+)?\s*\(|\b(?:Assert|Assertions)\.\w+\s*\()/gm;

/**
 * Extracts normalized assertion statement tokens from a test block body (comment/whitespace stripped)
 * so benign formatting or comment tweaks do NOT invalidate RED receipts while deleted or weakened
 * assertions are strictly caught.
 */
export function extractAssertionTokens(
  rawBlock: string,
  style: 'c-family' | 'python' = 'c-family'
): string[] {
  const cleaned = stripCommentsPreservingLiterals(rawBlock.replace(/\r\n/g, '\n'), style)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const tokens: string[] = [];
  for (const line of cleaned) {
    if (MULTI_LANG_ASSERT_LINE_RE.test(line)) {
      tokens.push(line.replace(/\s+/g, ' ').replace(/;$/, '').trim());
    }
  }
  return tokens;
}

export function countAssertionsInTestContent(content: string): number {
  const style: 'c-family' | 'python' = /^\s*(?:def\s+test_|import\s+pytest|import\s+unittest|from\s+pytest)/m.test(content)
    ? 'python'
    : 'c-family';
  const stripped = stripCommentsPreservingLiterals(content.replace(/\r\n/g, '\n'), style);
  const matches = stripped.match(MULTI_LANG_ASSERT_COUNT_RE);
  return matches ? matches.length : 0;
}

function collectHeaderContext(text: string, matchStartIdx: number): string {
  const before = text.slice(0, matchStartIdx);
  const lines = before.split('\n');
  // Take up to 2 non-empty preceding comment/attribute lines right above the declaration
  const ctx: string[] = [];
  const declLineEnd = text.indexOf('\n', matchStartIdx);
  const declLine = text.slice(matchStartIdx, declLineEnd === -1 ? text.length : declLineEnd).trim();
  for (let i = lines.length - 2; i >= Math.max(0, lines.length - 4); i--) {
    const trimmed = (lines[i] ?? '').trim();
    if (!trimmed) break;
    if (/^(?:\/\/|#|\/\*|\*|\[|@)/.test(trimmed)) {
      ctx.unshift(trimmed);
    } else {
      break;
    }
  }
  ctx.push(declLine);
  return ctx.join(' ');
}

/**
 * Extracts individual test blocks across JS/TS, Python, Go, Rust, C, C++, C#, and Java/Kotlin
 * using a zero-dependency lexical scanner so brace/quote/comment literals never break block boundaries.
 */
export function extractTestBlocks(content: string): TestBlockSnapshot[] {
  const text = content.replace(/\r\n/g, '\n');
  const blocks: TestBlockSnapshot[] = [];

  // 1. JS / TS `it('name', ...)` or `test('name', ...)` (handles both `{...}` and single-line `=> expr`)
  const jsRe = /(?:^|[^\w.])(?:it|test)(?:\.only)?\s*\(\s*(['"`])((?:\\.|(?!\1).)+)\1/gm;
  let m: RegExpExecArray | null;
  while ((m = jsRe.exec(text)) !== null) {
    const id = m[2]!.trim();
    const startIdx = m.index;
    const callOpenParen = text.indexOf('(', startIdx);
    if (callOpenParen === -1) continue;
    const callEndIdx = findMatchingParenEnd(text, callOpenParen);
    if (callEndIdx === -1) continue;
    const rawBlock = text.slice(startIdx, callEndIdx);
    blocks.push({
      id,
      normalizedBody: normalizeBlockBody(rawBlock, 'c-family'),
      assertionTokens: extractAssertionTokens(rawBlock, 'c-family'),
      headerContext: collectHeaderContext(text, startIdx)
    });
  }

  // 2. Python `def test_name(...):` (top-level pytest & indented unittest.TestCase methods)
  if (blocks.length === 0) {
    const lines = text.split('\n');
    let charOffset = 0;
    for (let i = 0; i < lines.length; i++) {
      const curLine = lines[i]!;
      const pyMatch = curLine.match(/^(\s*)(?:async\s+)?def\s+(test_[a-zA-Z0-9_]+)\s*\(/);
      if (pyMatch) {
        const baseIndent = pyMatch[1]!.length;
        const id = pyMatch[2]!;
        const bodyLines = [curLine];
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j]!;
          if (nextLine.trim() === '') {
            bodyLines.push(nextLine);
            continue;
          }
          const indent = nextLine.match(/^(\s*)/)?.[1]?.length ?? 0;
          if (indent <= baseIndent) break;
          bodyLines.push(nextLine);
        }
        const rawPy = bodyLines.join('\n');
        blocks.push({
          id,
          normalizedBody: normalizeBlockBody(rawPy, 'python'),
          assertionTokens: extractAssertionTokens(rawPy, 'python'),
          headerContext: collectHeaderContext(text, charOffset)
        });
      }
      charOffset += curLine.length + 1;
    }
  }

  // 3. C-family braced tests: Go, Rust (#[test]/#[tokio::test]), C++ (GoogleTest/Catch2), C (Unity), C# ([Fact]/[Theory]/[Test]/[TestMethod]), Java/Kotlin (@Test)
  if (blocks.length === 0) {
    const cFamilyRe =
      /(?:func\s+(Test[a-zA-Z0-9_]+)\s*\(|#\[(?:[\w:]+::)?test(?:\([^)]*\))?\]\s*(?:async\s+)?fn\s+([a-zA-Z0-9_]+)\s*\(|\b(?:TEST|TEST_F|TEST_P|TYPED_TEST)\s*\(\s*([a-zA-Z0-9_]+\s*,\s*[a-zA-Z0-9_]+)\s*\)|\b(?:TEST_CASE|SCENARIO)\s*\(\s*"([^"]+)"|\bvoid\s+(test_[a-zA-Z0-9_]+)\s*\(|\bSTART_TEST\s*\(\s*([a-zA-Z0-9_]+)\s*\)|(?:\[(?:Fact|Theory|Test|TestMethod)(?:\([^)]*\))?\]|@Test(?:\([^)]*\))?)\s*(?:(?:\[[^\]]+\]|@\w+(?:\([^)]*\))?)\s*)*(?:(?:public|private|protected|internal|static|async|override|virtual|final|suspend)\s+)*(?:[\w<>[\],.?]+\s+)+([a-zA-Z0-9_]+)\s*\()/gm;
    while ((m = cFamilyRe.exec(text)) !== null) {
      const id = (
        m[1] ??
        m[2] ??
        m[3]?.replace(/\s+/g, '') ??
        m[4] ??
        m[5] ??
        m[6] ??
        m[7] ??
        ''
      ).trim();
      if (!id) continue;
      const openBrace = text.indexOf('{', cFamilyRe.lastIndex);
      if (openBrace === -1) continue;
      const endIdx = findMatchingBraceEnd(text, openBrace);
      if (endIdx === -1) continue;
      const rawBlock = text.slice(m.index, endIdx);
      blocks.push({
        id,
        normalizedBody: normalizeBlockBody(rawBlock, 'c-family'),
        assertionTokens: extractAssertionTokens(rawBlock, 'c-family'),
        headerContext: collectHeaderContext(text, m.index)
      });
    }
  }

  return blocks;
}

/**
 * Classifies RED test runner output into `strong` (real assertion failure),
 * `weak` (legitimate compile/missing-module failure before prod file exists),
 * or `invalid` (syntax error, zero tests collected, all skipped, or placeholder TODO cheat).
 */
export function classifyRedOutput(
  output: string,
  exitCode: number
): { quality: RedReceiptQuality; reason: string; failedCount: number } {
  if (exitCode === 0) {
    return { quality: 'invalid', reason: 'Command exited 0 (passed) instead of failing RED.', failedCount: 0 };
  }

  const text = output || '';
  if (/\b(?:No test files found|collected 0 items|0 passed.*0 failed|no tests to run)\b/i.test(text)) {
    return { quality: 'invalid', reason: 'Zero tests were executed during RED run.', failedCount: 0 };
  }

  if (/\b(?:SyntaxError|IndentationError|ParseError|Unexpected token)\b/i.test(text)) {
    return {
      quality: 'invalid',
      reason: 'RED failed due to SyntaxError/ParseError rather than missing behavior.',
      failedCount: 0
    };
  }

  if (/\b(?:toThrow|Expected)[^\n]{0,80}(?:not implemented|TODO|NotImplementedError)/i.test(text)) {
    return {
      quality: 'invalid',
      reason: 'RED assertion expects a placeholder TODO / not implemented error.',
      failedCount: 0
    };
  }

  // Estimate failed test count from common test runners
  const failCountMatch =
    text.match(/(\d+)\s+failed\b/i) ??
    text.match(/FAILURES?\s*\((\d+)\)/i) ??
    text.match(/Tests?\s+(\d+)\s+failed/i);
  const failedCount = failCountMatch ? Math.max(1, Number(failCountMatch[1])) : 1;

  // Legitimate compile / missing newly-tested module RED (common in pure TDD for TS/Go/Rust/Python)
  if (
    /\b(?:Cannot find module|ERR_MODULE_NOT_FOUND|Failed to resolve import|TS2307|TS2305|ModuleNotFoundError|ImportError|undefined:|cannot find value|not found in this scope)\b/i.test(
      text
    )
  ) {
    return {
      quality: 'weak',
      reason: 'Missing new module or symbol (valid compile-phase TDD RED; re-run or verify assertion failure once stubbed).',
      failedCount
    };
  }

  // Strong behavioral assertion failure (JS/TS, Python, Go, Rust, C/C++, C#, Java)
  if (
    /\b(?:AssertionError|Assertion failed|Expected:|Received:|Actual:|expected .+ to (?:be|equal|throw|contain|match|have)|assert\s|FAIL\s|FAILED\b|Failed!|--- FAIL:|×\s|✗\s|not ok \d+)/i.test(
      text
    )
  ) {
    return {
      quality: 'strong',
      reason: 'Real behavioral assertion failure confirmed.',
      failedCount
    };
  }

  return {
    quality: 'weak',
    reason: 'Non-zero test exit without recognized assertion diff marker (recorded as weak RED).',
    failedCount
  };
}

const EXPLICIT_TEST_FLAG_KEYS = new Set(['--test', '--test-file', '--tests', '--file', '-t']);

function stripWinLongPathPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

function isContainedInRoot(absFile: string, resolvedRoot: string): boolean {
  const normFile = stripWinLongPathPrefix(path.resolve(absFile));
  const normRoot = stripWinLongPathPrefix(path.resolve(resolvedRoot));
  const cmpFile = process.platform === 'win32' ? normFile.toLowerCase() : normFile;
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot;
  return cmpFile === cmpRoot || cmpFile.startsWith(cmpRoot + path.sep);
}

function tokenizeCommandLine(command: string): Array<{ raw: string; unclosedQuote: boolean }> {
  const tokens: Array<{ raw: string; unclosedQuote: boolean }> = [];
  let i = 0;
  const len = command.length;
  while (i < len) {
    while (i < len && /\s/.test(command[i]!)) i++;
    if (i >= len) break;
    let raw = '';
    let quote: '"' | "'" | null = null;
    while (i < len) {
      const ch = command[i]!;
      if (quote) {
        if (ch === quote) quote = null;
        raw += ch;
        i++;
      } else if (/\s/.test(ch)) {
        break;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        raw += ch;
        i++;
      } else {
        raw += ch;
        i++;
      }
    }
    if (raw) tokens.push({ raw, unclosedQuote: quote !== null });
  }
  return tokens;
}

function unwrapStrictQuotedValue(val: string): string | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const q = trimmed[0]!;
    if (trimmed.length < 2 || !trimmed.endsWith(q)) return null;
    const inner = trimmed.slice(1, -1);
    // Reject trailing garbage or unescaped embedded matching quotes like `"junit"tests/foo.ts`
    if (inner.includes(q)) return null;
    return inner.trim() || null;
  }
  // Reject partially quoted garbage tokens like `foo"bar"`
  if (trimmed.includes('"') || trimmed.includes("'")) return null;
  return trimmed;
}

function extractExplicitTestFilesFromCommand(projectRoot: string, testCommand?: string): string[] {
  if (!testCommand?.trim()) return [];
  const found = new Set<string>();
  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  for (const tok of tokenizeCommandLine(testCommand)) {
    if (tok.unclosedQuote) continue;
    let candidate: string | null = null;
    if (tok.raw.startsWith('-')) {
      const eqIdx = tok.raw.indexOf('=');
      if (eqIdx === -1) continue;
      const key = tok.raw.slice(0, eqIdx);
      // Strict exact-key whitelist (rejects `--test-timeout=...`, `-Dtest=...`, `--reporter=...`, `-test=...`)
      if (!EXPLICIT_TEST_FLAG_KEYS.has(key)) continue;
      candidate = unwrapStrictQuotedValue(tok.raw.slice(eqIdx + 1));
    } else {
      candidate = unwrapStrictQuotedValue(tok.raw);
      if (candidate && candidate.startsWith('-')) continue;
    }

    if (!candidate) continue;
    if (path.isAbsolute(candidate) || /^[A-Za-z]:/.test(candidate)) continue;
    const slashNorm = toPosixPath(candidate).replace(/\\/g, '/');
    const rel = path.posix.normalize(slashNorm).replace(/^\.\//, '');
    if (
      !rel ||
      rel === '.' ||
      rel === '..' ||
      rel.startsWith('../') ||
      path.isAbsolute(rel) ||
      !isTestSourcePath(rel)
    ) {
      continue;
    }
    const abs = path.resolve(projectRoot, ...rel.split('/'));
    if (!isContainedInRoot(abs, projectRoot)) continue;
    try {
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
      const realAbs = fs.realpathSync.native(abs);
      if (!isContainedInRoot(realAbs, canonicalRoot)) continue;
      const canonicalRel = toPosixPath(path.relative(canonicalRoot, realAbs));
      if (!canonicalRel || canonicalRel.startsWith('..') || !isTestSourcePath(canonicalRel)) {
        continue;
      }
      found.add(canonicalRel);
    } catch {
      // Ignore inaccessible or escaping symlink token
    }
  }
  return Array.from(found).sort();
}

function listTargetTestFiles(projectRoot: string, testCommand?: string): string[] {
  // 1. Prefer dirty/untracked test files within projectRoot from git
  const gitTests = new Set<string>();
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (gitCtx.isGit) {
    try {
      const status = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z'],
        { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const entry of parseGitStatusPorcelainZ(status)) {
        if (entry.xy.includes('D')) continue;
        const rel = toProjectRelPath(entry.path, gitCtx.relPrefix);
        if (!rel) continue;
        if (isTestSourcePath(rel) && fs.existsSync(path.join(projectRoot, ...rel.split('/')))) {
          gitTests.add(rel);
        }
      }
    } catch {
      // Fall back below
    }
  }

  if (gitTests.size > 0) {
    return Array.from(gitTests).sort();
  }

  // 2. For already-committed RED tests, prefer explicit existing test files referenced in `--test`
  const explicitTests = extractExplicitTestFilesFromCommand(projectRoot, testCommand);
  if (explicitTests.length > 0) {
    return explicitTests;
  }

  // 3. Final fallback: scan all test files in projectRoot

  const allTests: string[] = [];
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
        if (isTestSourcePath(rel)) allTests.push(rel);
      }
    }
  };
  walk(projectRoot);
  return allTests.sort();
}

function runRedCommand(
  command: string,
  cwd: string,
  timeoutMs = 60_000
): Promise<{ exitCode: number; timedOut: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(async () => {
      if (settled) return;
      timedOut = true;
      await terminateProcessTree(child.pid, 1500);
      if (!settled) {
        settled = true;
        resolve({ exitCode: 124, timedOut: true, output });
      }
    }, timeoutMs);
    timer.unref?.();

    const onData = (chunk: Buffer | string) => {
      output += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (output.length > 128 * 1024) output = output.slice(-64 * 1024);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: 1, timedOut: false, output: `${output}\n${err.message}` });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, timedOut, output });
    });
  });
}

function resolveRedCommand(projectRoot: string, rawCmd: string): string {
  const trimmed = rawCmd.trim();
  if (!trimmed) return '';
  // Allow passing a bare test file path directly (e.g. `tests/foo.test.ts`)
  if (!/\s/.test(trimmed) && /\.(?:test|spec)\.[a-z0-9]+$|^test_.*\.py$|_test\.go$/i.test(trimmed)) {
    if (trimmed.endsWith('.py')) return `pytest "${trimmed}"`;
    if (trimmed.endsWith('.go')) return `go test "./${path.dirname(trimmed)}"`;
    const pkgPath = path.join(projectRoot, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
        if (/vitest/i.test(pkgRaw)) return `npx vitest run "${trimmed}"`;
        if (/jest/i.test(pkgRaw)) return `npx jest "${trimmed}"`;
      } catch {}
    }
    return `"${process.execPath}" --test "${trimmed}"`;
  }
  return trimmed;
}

export const MAX_BARE_SIBLING_WORKTREES = 32;

export interface GitWorktreeListEntry {
  worktree: string;
  bare: boolean;
  prunable: boolean;
}

function unquoteGitCPath(raw: string): string {
  const trimmed = raw.trim();
  if (!(trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)) {
    return trimmed;
  }
  const inner = trimmed.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1]!;
      if (/[0-7]/.test(next) && i + 3 < inner.length && /^[0-7]{3}$/.test(inner.slice(i + 1, i + 4))) {
        bytes.push(parseInt(inner.slice(i + 1, i + 4), 8));
        i += 3;
        continue;
      }
      const escMap: Record<string, number> = {
        '"': 0x22,
        '\\': 0x5c,
        n: 0x0a,
        r: 0x0d,
        t: 0x09,
        b: 0x08,
        f: 0x0c,
        a: 0x07,
        v: 0x0b
      };
      if (escMap[next] !== undefined) {
        bytes.push(escMap[next]!);
        i += 1;
        continue;
      }
    }
    const cp = inner.codePointAt(i)!;
    const buf = Buffer.from(String.fromCodePoint(cp), 'utf8');
    for (const b of buf) bytes.push(b);
    if (cp > 0xffff) i += 1;
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Parses `git worktree list --porcelain -z` (NUL-terminated records separated by empty NUL tokens)
 * or legacy `git worktree list --porcelain` (line-delimited records separated by blank lines).
 */
export function parseGitWorktreeListPorcelain(
  raw: string,
  nulDelimited: boolean
): GitWorktreeListEntry[] {
  const tokens = nulDelimited ? raw.split('\0') : raw.replace(/\r\n/g, '\n').split('\n');
  const entries: GitWorktreeListEntry[] = [];
  let current: GitWorktreeListEntry | null = null;

  const flush = () => {
    if (current && current.worktree) {
      entries.push(current);
    }
    current = null;
  };

  for (const token of tokens) {
    if (!token) {
      flush();
      continue;
    }
    if (token.startsWith('worktree ')) {
      flush();
      const rawPath = token.slice('worktree '.length);
      current = {
        worktree: nulDelimited ? rawPath : unquoteGitCPath(rawPath),
        bare: false,
        prunable: false
      };
    } else if (current) {
      if (token === 'bare') {
        current.bare = true;
      } else if (token === 'prunable' || token.startsWith('prunable ')) {
        current.prunable = true;
      }
    }
  }
  flush();
  return entries;
}

function canonicalRealPath(p: string): string {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function inspectPrimaryMetaForSliceMatch(
  candidateRoot: string,
  baseRepoRoot: string,
  changeId: string,
  curTopKey: string
): { slice: string; branch: string } | null {
  const primaryChangeDir = getChangeDir(candidateRoot, changeId);
  const primaryMetaPath = path.join(primaryChangeDir, CHANGE_META_FILE);

  let rawText: string;
  try {
    rawText = fs.readFileSync(primaryMetaPath, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return null;
    }
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: Primary worktree metadata "${primaryMetaPath}" is unreadable (${err instanceof Error ? err.message : String(err)}). Refusing fail-open TDD RED inside a linked worktree.`
    );
  }

  let parsed: unknown;
  try {
    parsed = YAML.parse(rawText);
  } catch (err) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: Primary worktree metadata "${primaryMetaPath}" is corrupt (${err instanceof Error ? err.message : String(err)}). Refusing fail-open TDD RED inside a linked worktree.`
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: Primary worktree metadata "${primaryMetaPath}" has invalid structure. Refusing fail-open TDD RED inside a linked worktree.`
    );
  }

  const slices = (parsed as Record<string, unknown>).worktreeSlices;
  if (!slices || typeof slices !== 'object' || Array.isArray(slices)) return null;
  for (const [sliceName, rawRec] of Object.entries(slices as Record<string, unknown>)) {
    if (!rawRec || typeof rawRec !== 'object' || Array.isArray(rawRec)) continue;
    const sliceRec = rawRec as Record<string, unknown>;
    if (typeof sliceRec.worktree !== 'string' || !sliceRec.worktree.trim()) continue;
    const sliceWorktreeAbs = path.resolve(baseRepoRoot, sliceRec.worktree);
    if (normalizeRepoKey(sliceWorktreeAbs) === curTopKey) {
      return {
        slice: sliceName,
        branch: typeof sliceRec.branch === 'string' ? sliceRec.branch : ''
      };
    }
  }
  return null;
}

function findRegisteredSliceWorktreeMatch(
  projectRoot: string,
  changeId: string
): { slice: string; branch: string } | null {
  let out = '';
  try {
    out = execFileSync(
      'git',
      ['rev-parse', '--is-inside-work-tree', '--git-dir', '--git-common-dir', '--show-toplevel', '--show-prefix'],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }
    );
  } catch {
    // Non-git workspace -> do not false-block
    return null;
  }

  const lines = out.split(/\r?\n/);
  const inside = (lines[0] ?? '').trim() === 'true';
  const gitDirRaw = (lines[1] ?? '').trim();
  const commonDirRaw = (lines[2] ?? '').trim();
  const currentToplevel = (lines[3] ?? '').trim();
  const prefix = (lines[4] ?? '').trim().replace(/\/+$/, '');
  if (!inside || !gitDirRaw || !commonDirRaw || !currentToplevel) return null;

  const gitDirAbs = canonicalRealPath(path.resolve(projectRoot, gitDirRaw));
  const commonDirAbs = canonicalRealPath(path.resolve(projectRoot, commonDirRaw));
  // Across ALL Git layouts (standard, --separate-git-dir, submodule), primary working tree has
  // gitDir === gitCommonDir. Never block the primary worktree regardless of branch name!
  if (normalizeRepoKey(gitDirAbs) === normalizeRepoKey(commonDirAbs)) {
    return null;
  }

  // Query `git worktree list --porcelain -z` (Git 2.36+), falling back ONLY when old Git lacks `-z`
  let entries: GitWorktreeListEntry[] = [];
  const zRes = spawnSync('git', ['worktree', 'list', '--porcelain', '-z'], {
    cwd: projectRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  if (zRes.status === 0) {
    entries = parseGitWorktreeListPorcelain(zRes.stdout ?? '', true);
  } else {
    const errText = `${zRes.stderr ?? ''}\n${zRes.stdout ?? ''}`;
    const unsupportedZ = zRes.status === 129 || /unknown (?:switch|option)|usage:/i.test(errText);
    if (!unsupportedZ) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Failed to inspect git worktree topology (${errText.trim()}). Refusing fail-open TDD RED.`
      );
    }
    const legacyRes = spawnSync(
      'git',
      ['-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain'],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );
    if (legacyRes.status !== 0) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Failed to inspect legacy git worktree topology (${(legacyRes.stderr || '').trim()}). Refusing fail-open TDD RED.`
      );
    }
    entries = parseGitWorktreeListPorcelain(legacyRes.stdout ?? '', false);
  }

  if (entries.length === 0) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: Empty git worktree list in Git repository. Refusing fail-open TDD RED.'
    );
  }

  const curTopKey = normalizeRepoKey(canonicalRealPath(currentToplevel));
  const commonDirKey = normalizeRepoKey(commonDirAbs);
  const curEntryExists = entries.some(
    (e) => !e.bare && normalizeRepoKey(canonicalRealPath(e.worktree)) === curTopKey
  );
  if (!curEntryExists) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: Current worktree not found in git worktree list. Refusing fail-open TDD RED.'
    );
  }

  // Collect candidate repo roots to check for primary `.specrule.yaml` slice registration
  const repoRootsToInspect: string[] = [];
  const seenRootKeys = new Set<string>();
  const addInspectRoot = (dirPath: string) => {
    const canon = canonicalRealPath(dirPath);
    const key = normalizeRepoKey(canon);
    if (key === curTopKey || key === commonDirKey || seenRootKeys.has(key)) return;
    seenRootKeys.add(key);
    repoRootsToInspect.push(canon);
  };

  // 1. Check slice-private admin marker (`<sliceGitDir>/specrule-slice.json`, written on `worktree create --slice`)
  //    so `--separate-git-dir` repos (where Git's external gitdir has no back-pointer to primary working tree) resolve cleanly.
  const sliceMarkerPath = path.join(gitDirAbs, 'specrule-slice.json');
  if (fs.existsSync(sliceMarkerPath)) {
    let marker: unknown;
    try {
      marker = JSON.parse(fs.readFileSync(sliceMarkerPath, 'utf8'));
    } catch (err) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Slice worktree marker "${sliceMarkerPath}" is unreadable or corrupt (${err instanceof Error ? err.message : String(err)}). Refusing fail-open TDD RED.`
      );
    }
    if (
      !marker ||
      typeof marker !== 'object' ||
      Array.isArray(marker) ||
      typeof (marker as Record<string, unknown>).primaryRepoRoot !== 'string' ||
      !(marker as { primaryRepoRoot: string }).primaryRepoRoot.trim()
    ) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Slice worktree marker "${sliceMarkerPath}" has invalid structure (missing primaryRepoRoot). Refusing fail-open TDD RED.`
      );
    }
    addInspectRoot((marker as { primaryRepoRoot: string }).primaryRepoRoot.trim());
  }

  // 2. Inspect topology from `git worktree list --porcelain`
  const first = entries[0]!;
  if (!first.bare) {
    if (first.prunable) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Primary worktree "${first.worktree}" is marked prunable; cannot verify slice registration safely.`
      );
    }
    addInspectRoot(first.worktree);
  } else {
    // Bare repository with linked worktrees: inspect sibling non-bare worktrees (capped fail-closed)
    const siblings = entries
      .slice(1)
      .filter((e) => !e.bare && normalizeRepoKey(canonicalRealPath(e.worktree)) !== curTopKey);
    if (siblings.length > MAX_BARE_SIBLING_WORKTREES) {
      throw new SpecRuleError(
        'RED_RECEIPT_INVALID',
        `RED_RECEIPT_INVALID: Bare repository has ${siblings.length} sibling worktrees (exceeds safety limit ${MAX_BARE_SIBLING_WORKTREES}); refusing fail-open TDD RED.`
      );
    }
    for (const sib of siblings) {
      addInspectRoot(sib.worktree);
    }
  }

  let foundMatch: { slice: string; branch: string } | null = null;
  for (const baseRepoRoot of repoRootsToInspect) {
    const candidateRoots = prefix
      ? [path.join(baseRepoRoot, ...prefix.split('/')), baseRepoRoot]
      : [baseRepoRoot];
    for (const cand of candidateRoots) {
      const m = inspectPrimaryMetaForSliceMatch(cand, baseRepoRoot, changeId, curTopKey);
      if (m && !foundMatch) foundMatch = m;
    }
  }
  return foundMatch;
}

export async function recordRedReceipt(
  projectRoot: string,
  changeId: string,
  options: { testCommand?: string; timeoutMs?: number } = {}
): Promise<RedReceipt> {
  // Block recording TDD RED inside a registered SpecRule slice worktree (including detached HEAD
  // and monorepo subdirectories), while never blocking the primary worktree or ordinary developer worktrees.
  const sliceMatch = findRegisteredSliceWorktreeMatch(projectRoot, changeId);
  if (sliceMatch) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: Cannot record TDD RED inside registered slice worktree "${sliceMatch.slice}" (${sliceMatch.branch}). Record 1 TDD RED receipt on the primary worktree branch BEFORE creating slice worktrees, then implement GREEN strictly inside each slice worktree.`
    );
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const cmd = resolveRedCommand(
    projectRoot,
    options.testCommand ?? config.verification.testCommand ?? ''
  );
  if (!cmd) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: No test command configured. Pass --test "<targeted test command>" or set verification.testCommand.'
    );
  }

  const testRelPaths = listTargetTestFiles(projectRoot, cmd);
  if (testRelPaths.length === 0) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: No test files found in workspace. Write failing test(s) BEFORE running `specrule verify --red`.'
    );
  }

  const testFiles: RedTestFileSnapshot[] = [];
  for (const rel of testRelPaths) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    const content = fs.readFileSync(abs, 'utf8');
    testFiles.push({
      relPath: rel,
      sha256: sha256(content),
      assertionCount: countAssertionsInTestContent(content),
      blocks: extractTestBlocks(content)
    });
  }

  const totalAssertions = testFiles.reduce((s, f) => s + f.assertionCount, 0);
  if (totalAssertions === 0) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: Target test file(s) contain 0 assertions. Add real behavioral assertions before recording RED.'
    );
  }

  const prodFingerprintAtRed = computeProductionTokenFingerprint(projectRoot);
  const run = await runRedCommand(cmd, projectRoot, options.timeoutMs ?? 60_000);
  if (run.timedOut) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: RED test command timed out after ${options.timeoutMs ?? 60_000}ms.`
    );
  }

  const classification = classifyRedOutput(run.output, run.exitCode);
  if (classification.quality === 'invalid') {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: ${classification.reason}`
    );
  }

  const now = new Date().toISOString();
  const tail = run.output
    .trim()
    .split(/\r?\n/)
    .slice(-15)
    .join('\n');

  const receipt: RedReceipt = {
    version: 1,
    changeId,
    recordedAt: now,
    command: cmd,
    exitCode: run.exitCode,
    quality: classification.quality,
    classificationReason: classification.reason,
    prodFingerprintAtRed,
    failedCount: classification.failedCount,
    outputTail: tail || '(no output)',
    testFiles
  };

  writeFileAtomically(
    path.join(changeDir, RED_RECEIPT_FILE),
    `${JSON.stringify(receipt, null, 2)}\n`
  );

  const meta = readChangeMetadata(changeDir, changeId);
  const summary: RedEvidenceSummary = {
    quality: receipt.quality,
    recordedAt: now,
    prodFingerprintAtRed,
    testFiles: testFiles.map((f) => f.relPath),
    failedCount: receipt.failedCount
  };
  meta.redEvidence = summary;
  meta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(meta, { indent: 2 })
  );

  return receipt;
}

export function loadRedReceipt(projectRoot: string, changeId: string): RedReceipt | null {
  const filePath = path.join(getChangeDir(projectRoot, changeId), RED_RECEIPT_FILE);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<RedReceipt>;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.testFiles)) {
      return parsed as RedReceipt;
    }
  } catch {
    // Corrupt receipt
  }
  return null;
}

/**
 * Mechanically verifies at GREEN time that:
 * 1. A valid RED receipt exists;
 * 2. Production code meaningfully changed (non-whitespace/non-comment tokens) since RED;
 * 3. Every test file from RED either matches its exact SHA-256 OR retains EVERY recorded
 *    test block verbatim (allowing additive tests while blocking deletion/skip/weakening).
 */
export function verifyRedReceiptAtGreen(
  projectRoot: string,
  changeId: string
): RedVerificationCheck {
  const receipt = loadRedReceipt(projectRoot, changeId);
  if (!receipt) {
    return {
      present: false,
      valid: false,
      quality: 'missing',
      prodChanged: false,
      tamperedFiles: [],
      droppedBlocks: [],
      reason: 'No TDD RED receipt recorded (`specrule verify <id> --red`).'
    };
  }

  const currentProdFp = computeProductionTokenFingerprint(projectRoot);
  const prodChanged = currentProdFp !== receipt.prodFingerprintAtRed;
  const tamperedFiles: string[] = [];
  const droppedBlocks: string[] = [];

  for (const snap of receipt.testFiles) {
    const abs = path.join(projectRoot, ...snap.relPath.split('/'));
    if (!fs.existsSync(abs)) {
      tamperedFiles.push(snap.relPath);
      droppedBlocks.push(`${snap.relPath} (deleted)`);
      continue;
    }

    const currentContent = fs.readFileSync(abs, 'utf8');
    const currentSha = sha256(currentContent);
    if (currentSha === snap.sha256) {
      continue; // Exact unmodified test file passed -> rock-solid conservation!
    }

    // Additive edits & benign formatting/comment tweaks are allowed ONLY if every RED assertion
    // token inside each recorded test block is conserved unweakened and unskipped.
    const currentBlocks = extractTestBlocks(currentContent);
    const currentById = new Map(currentBlocks.map((b) => [b.id, b]));
    const currentAssertions = countAssertionsInTestContent(currentContent);

    let fileTampered = false;
    if (currentAssertions < snap.assertionCount) {
      fileTampered = true;
      droppedBlocks.push(
        `${snap.relPath} (assertions dropped ${snap.assertionCount} -> ${currentAssertions})`
      );
    }

    for (const origBlock of snap.blocks) {
      const nowBlock = currentById.get(origBlock.id);
      if (!nowBlock) {
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
        continue;
      }
      if (nowBlock.normalizedBody === origBlock.normalizedBody) {
        continue;
      }
      const origTokens = origBlock.assertionTokens ?? extractAssertionTokens(origBlock.normalizedBody);
      const nowTokens = nowBlock.assertionTokens ?? extractAssertionTokens(nowBlock.normalizedBody);
      if (origTokens.length === 0) {
        // Fallback to normalized body when block had non-standard assertions
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
      } else {
        // Every RED assertion token must still exist in the GREEN block (superset check)
        const nowPool = [...nowTokens];
        let missing = false;
        for (const tok of origTokens) {
          const idx = nowPool.indexOf(tok);
          if (idx === -1) {
            missing = true;
            break;
          }
          nowPool.splice(idx, 1);
        }
        if (missing) {
          fileTampered = true;
          droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
        }
      }
    }

    if (fileTampered) {
      tamperedFiles.push(snap.relPath);
    }
  }

  if (!prodChanged) {
    return {
      present: true,
      valid: false,
      quality: receipt.quality,
      prodChanged: false,
      tamperedFiles,
      droppedBlocks,
      reason: 'Production source tokens did not change since RED receipt (cannot turn GREEN without implementing production code).',
      receipt
    };
  }

  if (tamperedFiles.length > 0) {
    return {
      present: true,
      valid: false,
      quality: receipt.quality,
      prodChanged: true,
      tamperedFiles,
      droppedBlocks,
      reason: `RED receipt invalidated — recorded test block(s) were modified, skipped, or deleted: ${droppedBlocks.slice(0, 4).join(', ')}. Re-record RED.`,
      receipt
    };
  }

  return {
    present: true,
    valid: true,
    quality: receipt.quality,
    prodChanged: true,
    tamperedFiles: [],
    droppedBlocks: [],
    reason: `TDD RED (${receipt.quality}) -> GREEN conservation verified across ${receipt.testFiles.length} test file(s).`,
    receipt
  };
}
