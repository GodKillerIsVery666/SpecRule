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
  blockKind?: 'js' | 'python' | 'c-family';
  normalizedLines?: string[];
}

export interface RedTestFileSnapshot {
  relPath: string;
  sha256: string;
  assertionCount: number;
  blocks: TestBlockSnapshot[];
  importStatements?: string[];
  importedIdentifiers?: string[];
  outsideSkeleton?: string;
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
  let rootReal = path.resolve(projectRoot);
  try {
    rootReal = fs.realpathSync.native(rootReal);
  } catch {
    // Keep resolved root
  }
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      let lst: fs.Stats;
      try {
        lst = fs.lstatSync(abs);
      } catch {
        continue;
      }
      // Never follow symlinks or Windows NTFS Junctions into external or cyclic trees
      if (entry.isSymbolicLink() || lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        try {
          const dirReal = fs.realpathSync.native(abs);
          if (!isContainedInRoot(dirReal, rootReal)) continue;
        } catch {
          continue;
        }
        walk(abs);
      } else if (lst.isFile()) {
        try {
          const fileReal = fs.realpathSync.native(abs);
          if (!isContainedInRoot(fileReal, rootReal)) continue;
        } catch {
          continue;
        }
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
      const stat = fs.lstatSync(abs);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 512 * 1024) continue;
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

function findSameLineSingleQuoteEndForStrip(code: string, startIdx: number): number {
  for (let i = startIdx + 1; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === '\n' || ch === '\r') return -1;
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === "'") return i;
  }
  return -1;
}

/**
 * Masks string literals (including Rust raw strings `r#"..."#`, Java/Python triple-quoted
 * text blocks `"""..."""`/`'''...'''`, and single/double/template strings) while preserving
 * line counts 1:1 (and exact byte/char offsets when `preserveLength=true`) so assertion
 * strings or fake `main()` signatures inside literals can NEVER interfere with scans.
 */
function stripStringsForAssertionScan(
  code: string,
  style: 'c-family' | 'python' = 'c-family',
  preserveLength = false
): string {
  const out: string[] = [];
  const pushMasked = (start: number, end: number, replacement: string) => {
    if (!preserveLength) {
      out.push(replacement);
      for (let k = start; k < end; k++) {
        if (code[k] === '\n') out.push('\n');
      }
      return;
    }
    for (let k = start; k < end; k++) {
      out.push(code[k] === '\n' ? '\n' : ' ');
    }
  };
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i]!;
    // Rust raw strings: r"...", r#"..."#, br#"..."#
    if (style === 'c-family' && (ch === 'r' || (ch === 'b' && code[i + 1] === 'r'))) {
      const prev = i > 0 ? code[i - 1]! : '';
      if (!/[A-Za-z0-9_$]/.test(prev)) {
        const rStart = ch === 'b' ? i + 2 : i + 1;
        let hashes = 0;
        while (rStart + hashes < n && code[rStart + hashes] === '#') hashes++;
        if (code[rStart + hashes] === '"') {
          const closing = '"' + '#'.repeat(hashes);
          const closePos = code.indexOf(closing, rStart + hashes + 1);
          const end = closePos === -1 ? n : closePos + closing.length;
          pushMasked(i, end, '""');
          i = end;
          continue;
        }
      }
    }
    // Java & Python triple-quoted text blocks (`"""..."""`, Python `'''...'''`)
    if (
      (ch === '"' && code.slice(i, i + 3) === '"""' && !(style === 'c-family' && i > 0 && code[i - 1] === '@')) ||
      (style === 'python' && ch === "'" && code.slice(i, i + 3) === "'''")
    ) {
      const delim = ch.repeat(3);
      let j = i + 3;
      while (j < n) {
        if (code[j] === '\\' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (code.slice(j, j + 3) === delim) {
          j += 3;
          break;
        }
        j++;
      }
      pushMasked(i, j, ch + ch);
      i = j;
      continue;
    }
    // Standard single / double / JS template strings
    if (ch === '"' || ch === "'" || (style === 'c-family' && ch === '`')) {
      // Single-quoted strings in c-family: strip all same-line JS/TS/C single-quoted strings
      // while safely preserving Rust lifetimes (`'a`, `'static`, `fn f<'a, 'b>(x: &'a str)`).
      if (style === 'c-family' && ch === "'") {
        const endQuote = findSameLineSingleQuoteEndForStrip(code, i);
        if (endQuote === -1) {
          out.push(ch);
          i++;
          continue;
        }
        const prevCh = i > 0 ? code[i - 1]! : '';
        const afterEnd = code[endQuote + 1] ?? '';
        const startsLikeLifetime = /[A-Za-z_]/.test(code[i + 1] ?? '') && /[&<,:+(\s\[]/.test(prevCh);
        if (startsLikeLifetime && /[A-Za-z_]/.test(afterEnd)) {
          // Two Rust lifetimes on one line (e.g. `'a, 'b`) -> leave untouched!
          out.push(ch);
          i++;
          continue;
        }
        pushMasked(i, endQuote + 1, "''");
        i = endQuote + 1;
        continue;
      }
      let j = i + 1;
      while (j < n) {
        if (code[j] === '\\' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (code[j] === ch) {
          j++;
          break;
        }
        if (code[j] === '\n' && ch !== '`') {
          break;
        }
        j++;
      }
      pushMasked(i, j, ch + ch);
      i = j;
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

export const SHARED_MULTI_LANG_ASSERT_PATTERN_SOURCE =
  '(?:(?:^|:)\\s*assert(?:\\s+|\\()|(?<!\\.\\s*)(?<![.\\w$])expect\\s*\\(|\\bself\\.assert\\w*\\s*\\(|(?<!\\.\\s*)(?<![.\\w$])assert(?:\\.\\w+)?\\s*\\(|(?<!\\.\\s*)(?<![.\\w$])(?:assertEquals|assertNotEquals|assertTrue|assertFalse|assertNull|assertNotNull|assertSame|assertNotSame|assertArrayEquals|assertIterableEquals|assertLinesMatch|assertThrows(?:[A-Z]\\w*)?|assertDoesNotThrow|assertAll|assertTimeout(?:Preemptively)?|assertThat)\\s*\\(|\\bthrow\\s+new\\s+(?:java\\.lang\\.)?AssertionError\\s*\\(|\\b(?:debug_)?assert(?:_eq|_ne)?!\\s*\\(|\\bt\\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\\s*\\(|\\b(?:require|assert)\\.\\w+\\s*\\(|\\bpytest\\.raises\\s*\\(|\\b(?:EXPECT|ASSERT|TEST_ASSERT|REQUIRE|CHECK)(?:_\\w+)?\\s*\\(|\\b(?:Assert|Assertions)\\.\\w+\\s*\\()';

const MULTI_LANG_ASSERT_LINE_RE = new RegExp(SHARED_MULTI_LANG_ASSERT_PATTERN_SOURCE);

const MULTI_LANG_ASSERT_COUNT_RE = new RegExp(SHARED_MULTI_LANG_ASSERT_PATTERN_SOURCE, 'gm');

/**
 * Extracts normalized assertion statement tokens from a test block body (comment/whitespace stripped)
 * so benign formatting or comment tweaks do NOT invalidate RED receipts while deleted or weakened
 * assertions are strictly caught. Also handles multiline plain-JDK `throw\n  new AssertionError(...)`.
 */
export function extractAssertionTokens(
  rawBlock: string,
  style: 'c-family' | 'python' = 'c-family'
): string[] {
  const commentStripped = stripCommentsPreservingLiterals(rawBlock.replace(/\r\n/g, '\n'), style);
  const stringMasked = stripStringsForAssertionScan(commentStripped, style);
  const rawLines = commentStripped.split('\n');
  const maskedLines = stringMasked.split('\n');

  const tokens: string[] = [];
  const matchedLineIndices = new Set<number>();
  for (let i = 0; i < rawLines.length; i++) {
    const line = (rawLines[i] ?? '').trim();
    const maskedLine = (maskedLines[i] ?? '').trim();
    if (!line || !maskedLine) continue;
    if (MULTI_LANG_ASSERT_LINE_RE.test(maskedLine)) {
      matchedLineIndices.add(i);
      tokens.push(line.replace(/\s+/g, ' ').replace(/;$/, '').trim());
    }
  }

  // Handle multiline plain-JDK `throw\n  new [java.lang.]AssertionError(` statements cleanly
  if (style === 'c-family') {
    const singleLineThrowRe = /\bthrow\s+new\s+(?:java\.lang\.)?AssertionError\s*\(/;
    const multilineThrowRe = /\bthrow\s+new\s+(?:java\.lang\.)?AssertionError\s*\(/gm;
    let m: RegExpExecArray | null;
    while ((m = multilineThrowRe.exec(stringMasked)) !== null) {
      if (!m[0].includes('\n')) continue;
      const startLine = stringMasked.slice(0, m.index).split('\n').length - 1;
      const endLine = stringMasked.slice(0, m.index + m[0].length).split('\n').length - 1;
      let alreadyMatchedAsThrow = false;
      for (let ln = startLine; ln <= endLine; ln++) {
        if (singleLineThrowRe.test(maskedLines[ln] ?? '')) {
          alreadyMatchedAsThrow = true;
          break;
        }
      }
      if (alreadyMatchedAsThrow) continue;
      const joined = rawLines
        .slice(startLine, endLine + 1)
        .map((l) => l.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .replace(/;$/, '')
        .trim();
      if (joined) {
        tokens.push(joined);
      }
    }
  }
  return tokens;
}

function stripTripleQuotedStringsOnly(code: string): string {
  const out: string[] = [];
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i]!;
    if ((ch === '"' || ch === "'") && code.slice(i, i + 3) === ch.repeat(3)) {
      const delim = ch.repeat(3);
      out.push(ch + ch);
      i += 3;
      while (i < n) {
        if (code[i] === '\\' && i + 1 < n) {
          if (code[i + 1] === '\n') out.push('\n');
          i += 2;
          continue;
        }
        if (code.slice(i, i + 3) === delim) {
          i += 3;
          break;
        }
        if (code[i] === '\n') out.push('\n');
        i++;
      }
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

function detectAssertionScanCommentStyle(content: string): 'c-family' | 'python' {
  // Strip triple-quoted strings FIRST (safe for both Python docstrings and Java `"""..."""` text blocks)
  // without running C-style `/*` block-comment stripping across Python `#` comments (prevents `# /*` from
  // swallowing a real Python test file!), while ignoring C-family `//` & `#` comment lines.
  const normalized = content.replace(/\r\n/g, '\n');
  const noTriple = stripTripleQuotedStringsOnly(normalized);
  const nonCommentLines = noTriple
    .split('\n')
    .filter((l) => !/^\s*(?:\/\/|#|\/\*|\*)/.test(l))
    .join('\n');

  if (
    /^\s*(?:(?:async\s+)?def\s+(?:test_|\w+\s*\(\s*self\b)|class\s+\w+\s*\([^)]*unittest\.TestCase|import\s+(?:pytest|unittest)\b|from\s+(?:pytest|unittest)\b)/m.test(
      nonCommentLines
    )
  ) {
    return 'python';
  }
  // Check `self.assert*(` strictly outside both C-family (`//`, `/*...*/`) and Python (`#`) comments
  const cAndPyCommentStripped = stripStringsForAssertionScan(
    stripCommentsPreservingLiterals(
      noTriple.replace(/^\s*#.*$/gm, ''),
      'c-family'
    ),
    'c-family'
  );
  return /\bself\.assert\w*\s*\(/.test(cAndPyCommentStripped) ? 'python' : 'c-family';
}

export function countAssertionsInTestContent(content: string): number {
  const style = detectAssertionScanCommentStyle(content);
  const stripped = stripStringsForAssertionScan(
    stripCommentsPreservingLiterals(content.replace(/\r\n/g, '\n'), style),
    style
  );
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

function normalizePythonBlockLines(raw: string): string[] {
  const stripped = stripCommentsPreservingLiterals(raw.replace(/\r\n/g, '\n'), 'python');
  const result: string[] = [];
  for (const line of stripped.split('\n')) {
    const rightTrimmed = line.replace(/\s+$/, '');
    if (!rightTrimmed.trim()) continue;
    const indent = rightTrimmed.match(/^(\s*)/)?.[1] ?? '';
    const body = rightTrimmed.slice(indent.length).replace(/\s+/g, ' ');
    result.push(`${indent}${body}`);
  }
  return result;
}

const IMPORT_LINE_RE =
  /^(?:import\s+.+|export\s+\{[^}]*\}\s+from\s+['"].+|from\s+[\w.]+\s+import\s+.+|(?:const|let|var)\s+[^=]+=\s*require\s*\(.+|use\s+[\w:]+.+|#include\s+[<"].+|using\s+[\w.]+;)/;

/**
 * Masks comments (//..., /*...*\/, #...) with spaces while preserving ALL string literals
 * and exact byte/char offsets (newlines preserved 1:1) so commented-out tests can NEVER be
 * extracted as live test blocks!
 */
function maskCommentsPreservingOffsets(
  text: string,
  style: 'c-family' | 'python'
): string {
  const out = new Array<string>(text.length);
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (style === 'python') {
      if ((ch === '"' || ch === "'") && text.slice(i, i + 3) === ch.repeat(3)) {
        const delim = ch.repeat(3);
        out[i] = ch; out[i + 1] = ch; out[i + 2] = ch;
        i += 3;
        while (i < n) {
          if (text[i] === '\\' && i + 1 < n) {
            out[i] = text[i]!; out[i + 1] = text[i + 1]!;
            i += 2;
            continue;
          }
          if (text.slice(i, i + 3) === delim) {
            out[i] = ch; out[i + 1] = ch; out[i + 2] = ch;
            i += 3;
            break;
          }
          out[i] = text[i]!;
          i++;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        out[i] = ch;
        i++;
        while (i < n) {
          out[i] = text[i]!;
          if (text[i] === '\\' && i + 1 < n) {
            out[i + 1] = text[i + 1]!;
            i += 2;
            continue;
          }
          if (text[i] === ch || text[i] === '\n') {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      if (ch === '#') {
        while (i < n && text[i] !== '\n') {
          out[i] = ' ';
          i++;
        }
        continue;
      }
      out[i] = ch;
      i++;
      continue;
    }

    // c-family
    if (ch === '"' || ch === "'" || ch === '`') {
      out[i] = ch;
      i++;
      while (i < n) {
        out[i] = text[i]!;
        if (text[i] === '\\' && i + 1 < n) {
          out[i + 1] = text[i + 1]!;
          i += 2;
          continue;
        }
        if (text[i] === ch) {
          i++;
          break;
        }
        if (ch !== '`' && text[i] === '\n') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && text[i] !== '\n') {
        out[i] = ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < n) {
        if (text[i] === '*' && text[i + 1] === '/') {
          out[i] = ' ';
          out[i + 1] = ' ';
          i += 2;
          break;
        }
        out[i] = text[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    out[i] = ch;
    i++;
  }
  return out.join('');
}

function detectTestFileCommentStyle(content: string): 'c-family' | 'python' {
  return /^\s*(?:def\s+test_|async\s+def\s+test_|import\s+pytest|import\s+unittest|from\s+[\w.]+\s+import\b)/m.test(
    content
  )
    ? 'python'
    : 'c-family';
}

function canPrecedeJsRegexLiteral(prevNonWs: string): boolean {
  if (!prevNonWs) return true;
  return '([,{;:=!&|?+-*%^~<>'.includes(prevNonWs);
}

function findJsRegexLiteralEnd(code: string, slashIdx: number): number {
  let inClass = false;
  for (let i = slashIdx + 1; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === '\n' || ch === '\r') return -1;
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === ']') {
      inClass = false;
      continue;
    }
    if (ch === '/' && !inClass) {
      let end = i;
      while (end + 1 < code.length && /[a-z]/i.test(code[end + 1]!)) end++;
      return end;
    }
  }
  return -1;
}

/**
 * Replaces JS/TS backtick template literal interiors (`...`) with empty backticks (preserving
 * line breaks), properly handling JS regex literals (e.g. `/`/`) and nested `${...}` template
 * expressions (including strings/regexes/nested templates inside `${...}`) so backtick state
 * can NEVER desync to expose fake `import` lines embedded inside template literals.
 */
function stripJsTemplateLiteralBodies(code: string): string {
  const out: string[] = [];
  const n = code.length;

  const consumeTemplate = (startIdx: number): number => {
    out.push('``');
    let j = startIdx + 1;
    while (j < n) {
      const c = code[j]!;
      if (c === '\\' && j + 1 < n) {
        if (code[j + 1] === '\n') out.push('\n');
        j += 2;
        continue;
      }
      if (c === '`') {
        return j + 1;
      }
      if (c === '$' && code[j + 1] === '{') {
        j += 2;
        let braceDepth = 1;
        let innerPrevNonWs = '{';
        while (j < n && braceDepth > 0) {
          const ic = code[j]!;
          if (ic === '"' || ic === "'") {
            let k = j + 1;
            while (k < n) {
              if (code[k] === '\\' && k + 1 < n) {
                k += 2;
                continue;
              }
              if (code[k] === ic || code[k] === '\n') {
                k++;
                break;
              }
              k++;
            }
            j = k;
            innerPrevNonWs = ic;
            continue;
          }
          if (ic === '`') {
            j = consumeTemplate(j);
            innerPrevNonWs = '`';
            continue;
          }
          if (ic === '/' && canPrecedeJsRegexLiteral(innerPrevNonWs)) {
            const reEnd = findJsRegexLiteralEnd(code, j);
            if (reEnd !== -1) {
              j = reEnd + 1;
              innerPrevNonWs = '/';
              continue;
            }
          }
          if (ic === '{') {
            braceDepth++;
            innerPrevNonWs = '{';
          } else if (ic === '}') {
            braceDepth--;
            innerPrevNonWs = '}';
          } else if (ic === '\n') {
            out.push('\n');
          } else if (!/\s/.test(ic)) {
            innerPrevNonWs = ic;
          }
          j++;
        }
        continue;
      }
      if (c === '\n') out.push('\n');
      j++;
    }
    return j;
  };

  let i = 0;
  let prevNonWs = '';
  while (i < n) {
    const ch = code[i]!;
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n) {
        if (code[j] === '\\' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (code[j] === ch || code[j] === '\n') {
          j++;
          break;
        }
        j++;
      }
      out.push(code.slice(i, j));
      i = j;
      prevNonWs = ch;
      continue;
    }
    if (ch === '/' && canPrecedeJsRegexLiteral(prevNonWs)) {
      const reEnd = findJsRegexLiteralEnd(code, i);
      if (reEnd !== -1) {
        out.push(code.slice(i, reEnd + 1));
        i = reEnd + 1;
        prevNonWs = '/';
        continue;
      }
    }
    if (ch === '`') {
      i = consumeTemplate(i);
      prevNonWs = '`';
      continue;
    }
    out.push(ch);
    if (!/\s/.test(ch)) prevNonWs = ch;
    i++;
  }
  return out.join('');
}

/**
 * Collapses multiline `import ... from '...'`, `export { ... } from '...'`, and Python
 * `from ... import (...)` statements into single normalized logical lines before import parsing.
 */
function collapseMultilineImports(stripped: string): string[] {
  const rawLines = stripped.split('\n');
  const logical: string[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    let cur = rawLines[i]!.trim();
    if (!cur) continue;
    // Multiline JS/TS `import ...` or `export { ... } from ...` spanning braces/newlines until `from`
    const isJsImportStart = /^import(?:\s|$)/.test(cur) && !/\bfrom\s+['"]/.test(cur) && !cur.endsWith(';');
    const isJsReexportStart = /^export\s*(?:type\s+)?\{/.test(cur) && !/\bfrom\s+['"]/.test(cur) && !cur.endsWith(';');
    if (isJsImportStart || isJsReexportStart) {
      let openBraces = (cur.match(/\{/g)?.length ?? 0) - (cur.match(/\}/g)?.length ?? 0);
      while (i + 1 < rawLines.length && (openBraces > 0 || !/\bfrom\s+['"]/.test(cur))) {
        const nextLine = rawLines[i + 1]!.trim();
        if (!nextLine) {
          i++;
          continue;
        }
        // Stop merging if next line clearly begins another unrelated statement
        const canContinue =
          openBraces > 0 ||
          nextLine.startsWith('{') ||
          nextLine.startsWith('}') ||
          nextLine.startsWith('*') ||
          nextLine.startsWith(',') ||
          /^from\b/.test(nextLine) ||
          /^type\b/.test(nextLine) ||
          (cur === 'import' && /^[A-Za-z_$]/.test(nextLine));
        if (!canContinue) {
          break;
        }
        cur = `${cur} ${nextLine}`;
        openBraces += (nextLine.match(/\{/g)?.length ?? 0) - (nextLine.match(/\}/g)?.length ?? 0);
        i++;
        if (openBraces <= 0 && /\bfrom\s+['"]/.test(cur)) break;
      }
    } else if (/^from\s+[\w.]+\s+import\s*\(/.test(cur) && !cur.includes(')')) {
      while (i + 1 < rawLines.length && !cur.includes(')')) {
        cur = `${cur} ${rawLines[i + 1]!.trim()}`;
        i++;
      }
    }
    logical.push(cur.replace(/\s+/g, ' '));
  }
  return logical;
}

function extractImportMetadata(content: string): {
  importStatements: string[];
  importedIdentifiers: string[];
} {
  const style = detectTestFileCommentStyle(content);
  const commentStripped = stripCommentsPreservingLiterals(content.replace(/\r\n/g, '\n'), style);
  const stripped = style === 'c-family' ? stripJsTemplateLiteralBodies(commentStripped) : commentStripped;
  const importStatements: string[] = [];
  const idSet = new Set<string>();

  for (const line of collapseMultilineImports(stripped)) {
    if (!line || !IMPORT_LINE_RE.test(line)) continue;
    importStatements.push(line.replace(/;$/, ''));

    // Extract imported local binding names across JS/TS/Python/CommonJS
    const esNamed = line.match(/^import\s+(?:type\s+)?\{([^}]+)\}\s+from\b/);
    if (esNamed) {
      for (const part of esNamed[1]!.split(',')) {
        const cleaned = part.trim().replace(/^type\s+/, '');
        const aliasMatch = cleaned.match(/\bas\s+([A-Za-z_$][\w$]*)$/);
        const name = aliasMatch ? aliasMatch[1] : cleaned.match(/^([A-Za-z_$][\w$]*)$/)?.[1];
        if (name) idSet.add(name);
      }
      continue;
    }
    const esDefaultAndNamed = line.match(
      /^import\s+([A-Za-z_$][\w$]*)\s*(?:,\s*\{([^}]+)\})?\s+from\b/
    );
    if (esDefaultAndNamed) {
      idSet.add(esDefaultAndNamed[1]!);
      if (esDefaultAndNamed[2]) {
        for (const part of esDefaultAndNamed[2].split(',')) {
          const cleaned = part.trim();
          const aliasMatch = cleaned.match(/\bas\s+([A-Za-z_$][\w$]*)$/);
          const name = aliasMatch ? aliasMatch[1] : cleaned.match(/^([A-Za-z_$][\w$]*)$/)?.[1];
          if (name) idSet.add(name);
        }
      }
      continue;
    }
    const esStar = line.match(/^import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\b/);
    if (esStar) {
      idSet.add(esStar[1]!);
      continue;
    }
    const cjsReq = line.match(/^(?:const|let|var)\s+(\{[^}]+\}|[A-Za-z_$][\w$]*)\s*=\s*require\s*\(/);
    if (cjsReq) {
      const lhs = cjsReq[1]!.trim();
      if (lhs.startsWith('{')) {
        for (const part of lhs.slice(1, -1).split(',')) {
          const cleaned = part.trim();
          const aliasMatch = cleaned.match(/:\s*([A-Za-z_$][\w$]*)$/);
          const name = aliasMatch ? aliasMatch[1] : cleaned.match(/^([A-Za-z_$][\w$]*)$/)?.[1];
          if (name) idSet.add(name);
        }
      } else {
        idSet.add(lhs);
      }
      continue;
    }
    const pyFrom = line.match(/^from\s+[\w.]+\s+import\s+(.+)$/);
    if (pyFrom) {
      for (const part of pyFrom[1]!.replace(/[()]/g, '').split(',')) {
        const cleaned = part.trim();
        const aliasMatch = cleaned.match(/\bas\s+([A-Za-z_]\w*)$/);
        const name = aliasMatch ? aliasMatch[1] : cleaned.match(/^([A-Za-z_]\w*)$/)?.[1];
        if (name && name !== '*') idSet.add(name);
      }
      continue;
    }
    // Rust `use crate::mod::{a, b as c};` or `use crate::mod::foo;`
    const rustUseGroup = line.match(/^use\s+[\w:]+::\{([^}]+)\}/);
    if (rustUseGroup) {
      for (const part of rustUseGroup[1]!.split(',')) {
        const cleaned = part.trim();
        const aliasMatch = cleaned.match(/\bas\s+([A-Za-z_]\w*)$/);
        const name = aliasMatch ? aliasMatch[1] : cleaned.match(/([A-Za-z_]\w*)$/)?.[1];
        if (name && name !== 'self' && name !== '*') idSet.add(name);
      }
      continue;
    }
    const rustUseSingle = line.match(/^use\s+[\w:]+::([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?$/);
    if (rustUseSingle) {
      const name = rustUseSingle[2] ?? rustUseSingle[1];
      if (name && name !== 'self') idSet.add(name);
    }
  }

  return {
    importStatements,
    importedIdentifiers: Array.from(idSet).sort()
  };
}

interface ExtractedBlockSpan {
  id: string;
  start: number;
  end: number;
  blockKind: 'js' | 'python' | 'c-family';
}

function locateLiveTestBlockSpans(content: string): ExtractedBlockSpan[] {
  const text = content.replace(/\r\n/g, '\n');
  const style = detectTestFileCommentStyle(text);
  const masked = maskCommentsPreservingOffsets(text, style);
  const spans: ExtractedBlockSpan[] = [];

  // 1. JS / TS `it('name', ...)` or `test('name', ...)` (comment-masked so /* test(...) */ is NEVER matched!)
  if (style === 'c-family') {
    const jsRe = /(?:^|[^\w.])(?:it|test)(?:\.only)?\s*\(\s*(['"`])((?:\\.|(?!\1).)+)\1/gm;
    let m: RegExpExecArray | null;
    while ((m = jsRe.exec(masked)) !== null) {
      const id = m[2]!.trim();
      const rawPrefix = m[0]!;
      const leadingNonWord = rawPrefix.startsWith('i') || rawPrefix.startsWith('t') ? 0 : 1;
      const startIdx = m.index + leadingNonWord;
      const callOpenParen = masked.indexOf('(', startIdx);
      if (callOpenParen === -1) continue;
      const callEndIdx = findMatchingParenEnd(masked, callOpenParen);
      if (callEndIdx === -1) continue;
      spans.push({ id, start: startIdx, end: callEndIdx, blockKind: 'js' });
    }
  }

  // 2. Python `def test_name(...):`
  if (spans.length === 0) {
    const lines = masked.split('\n');
    const lineOffsets: number[] = [];
    let off = 0;
    for (const l of lines) {
      lineOffsets.push(off);
      off += l.length + 1;
    }
    for (let i = 0; i < lines.length; i++) {
      const curLine = lines[i]!;
      const pyMatch = curLine.match(/^(\s*)(?:async\s+)?def\s+(test_[a-zA-Z0-9_]+)\s*\(/);
      if (pyMatch) {
        const baseIndent = pyMatch[1]!.length;
        const id = pyMatch[2]!;
        let endLine = i;
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j]!;
          if (nextLine.trim() === '') {
            continue;
          }
          const indent = nextLine.match(/^(\s*)/)?.[1]?.length ?? 0;
          if (indent <= baseIndent) break;
          endLine = j;
        }
        const startIdx = lineOffsets[i]!;
        const endIdx = lineOffsets[endLine]! + lines[endLine]!.length;
        spans.push({ id, start: startIdx, end: endIdx, blockKind: 'python' });
      }
    }
  }

  // 3. C-family braced tests (comment-masked!)
  if (spans.length === 0) {
    const cFamilyRe =
      /(?:func\s+(Test[a-zA-Z0-9_]+)\s*\(|#\[(?:[\w:]+::)?test(?:\([^)]*\))?\]\s*(?:async\s+)?fn\s+([a-zA-Z0-9_]+)\s*\(|\b(?:TEST|TEST_F|TEST_P|TYPED_TEST)\s*\(\s*([a-zA-Z0-9_]+\s*,\s*[a-zA-Z0-9_]+)\s*\)|\b(?:TEST_CASE|SCENARIO)\s*\(\s*"([^"]+)"|(?:(?:public|private|protected|internal|static|final|synchronized)\s+)*\bvoid\s+(test_[a-zA-Z0-9_]+)\s*\(|\bSTART_TEST\s*\(\s*([a-zA-Z0-9_]+)\s*\)|(?:\[(?:Fact|Theory|Test|TestMethod)(?:\([^)]*\))?\]|@Test(?:\([^)]*\))?)\s*(?:(?:\[[^\]]+\]|@\w+(?:\([^)]*\))?)\s*)*(?:(?:public|private|protected|internal|static|async|override|virtual|final|suspend)\s+)*(?:[\w<>[\],.?]+\s+)+([a-zA-Z0-9_]+)\s*\()/gm;
    let m: RegExpExecArray | null;
    while ((m = cFamilyRe.exec(masked)) !== null) {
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
      const openBrace = masked.indexOf('{', cFamilyRe.lastIndex);
      if (openBrace === -1) continue;
      const endIdx = findMatchingBraceEnd(masked, openBrace);
      if (endIdx === -1) continue;
      spans.push({ id, start: m.index, end: endIdx, blockKind: 'c-family' });
    }
  }

  return spans;
}

const RESERVED_TEST_HELPER_NAMES = new Set([
  'assert',
  'expect',
  'test',
  'it',
  'describe',
  'context',
  'suite',
  'before',
  'beforeEach',
  'beforeAll',
  'after',
  'afterEach',
  'afterAll',
  'setUp',
  'tearDown',
  'setUpClass',
  'tearDownClass',
  'init',
  'main'
]);

const DISALLOWED_HELPER_BODY_RE =
  /\b(?:eval|exec|Function|global|globals|locals|vars|nonlocal|globalThis|window|__proto__|prototype|setattr|delattr|builtins|__builtins__|__import__|__dict__|__setitem__|__setattr__|monkeypatch|unsafe|before|beforeEach|beforeAll|after|afterEach|afterAll|skip|only|todo)\b|\b(?:process\.exit|sys\.modules|sys\.exit|os\._exit|os\.Exit|os\.Args|flag\.Set|pytest\.exit|unittest\.mock|Object\.(?:assign|definePropert(?:y|ies)|setPrototypeOf)|Reflect\.|t\.Skip(?:Now|f)?|pytest\.skip|unittest\.skip)\b|(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\]|::[A-Za-z_]\w*)\s*=(?!=)|=\s*(?:assert|expect|test|it|describe)\b/;

const DISALLOWED_NEW_TEST_BLOCK_RE =
  /\b(?:eval|exec|Function|globals|locals|vars|globalThis|window|__proto__|prototype|setattr|delattr|builtins|__builtins__|__import__|__dict__|__setitem__|__setattr__|monkeypatch|unsafe|ProcessBuilder)\b|\b(?:process\s*\.\s*exit|sys\.modules|sys\.exit|os\._exit|os\.Exit|os\.Args|flag\.Set|pytest\.exit|unittest\.mock|System\s*\.\s*exit|Runtime\s*\.\s*getRuntime|Object\.(?:assign|definePropert(?:y|ies)|setPrototypeOf)|Reflect\.)\b|(?<![.\w$])exit\s*\(|\b(?:assert|expect|test|it|describe)\s*(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\])\s*=(?!=)|=\s*(?:assert|expect|test|it|describe)\b/;

function extractReferencedIdentifiersFromBlocks(
  blocks: readonly TestBlockSnapshot[],
  outsideSkeleton?: string
): Set<string> {
  const ids = new Set<string>();
  const identRe = /\b([A-Za-z_$][\w$]*)\b/g;
  for (const b of blocks) {
    let m: RegExpExecArray | null;
    while ((m = identRe.exec(b.normalizedBody)) !== null) {
      ids.add(m[1]!);
    }
  }
  if (outsideSkeleton) {
    const cleanedSkel = outsideSkeleton.replace(/<<SR_BLOCK:[^>]+>>/g, ' ');
    let m: RegExpExecArray | null;
    while ((m = identRe.exec(cleanedSkel)) !== null) {
      ids.add(m[1]!);
    }
  }
  return ids;
}

function isHelperBodySafe(body: string, protectedIds: Set<string>): boolean {
  if (body.includes('<<SR_BLOCK:')) return false;
  if (DISALLOWED_HELPER_BODY_RE.test(body)) return false;
  // Reject any reassignment of a protected/imported/RED-referenced identifier inside helper body
  const assignRe = /(?:^|[^\w.$])([A-Za-z_$][\w$]*)\s*=(?!=)/g;
  let m: RegExpExecArray | null;
  while ((m = assignRe.exec(body)) !== null) {
    if (protectedIds.has(m[1]!)) return false;
  }
  return true;
}

/**
 * Advances past optional return-type annotations (e.g., TS `: { id: number; ok: boolean }`,
 * Rust `-> Result<T, E> where ...`, Go `(int, error)`) after a helper's parameter `)` to locate
 * the true function body `{`.
 */
function findHelperBodyOpenBrace(text: string, afterCloseParenIdx: number): number {
  let i = afterCloseParenIdx;
  const n = text.length;
  let seenColonOrArrow = false;
  let angleDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  while (i < n) {
    const ch = text[i]!;
    if (ch === ';') return -1;
    if (ch === ':' && text[i + 1] !== ':') {
      seenColonOrArrow = true;
      i++;
      continue;
    }
    if (ch === '-' && text[i + 1] === '>') {
      seenColonOrArrow = true;
      i += 2;
      continue;
    }
    if (ch === '<') {
      angleDepth++;
      i++;
      continue;
    }
    if (ch === '>') {
      if (angleDepth > 0) angleDepth--;
      i++;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
      i++;
      continue;
    }
    if (ch === '[') {
      bracketDepth++;
      i++;
      continue;
    }
    if (ch === ']') {
      if (bracketDepth > 0) bracketDepth--;
      i++;
      continue;
    }
    if (ch === '{' && angleDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      if (seenColonOrArrow) {
        // Could be TS inline object return type `: { a: number; b: string } { ... }`
        const closeTypeBrace = findMatchingBraceEnd(text, i);
        if (closeTypeBrace !== -1) {
          let look = closeTypeBrace;
          while (look < n && /\s/.test(text[look]!)) look++;
          // If followed by `{` or `|` / `&` / `[` (union/array return type), this `{...}` was a type!
          if (
            text[look] === '{' ||
            text[look] === '|' ||
            text[look] === '&' ||
            text[look] === '['
          ) {
            i = closeTypeBrace;
            continue;
          }
        }
      }
      return i;
    }
    i++;
  }
  return -1;
}

/**
 * Strips strictly benign newly added top-level helper functions (`function`, Rust `fn`, Go `func`,
 * Python `def`) from `rebuilt` when comparing GREEN outside-block skeleton against RED, ONLY if
 * the helper does not shadow any protected/RED-referenced symbol, wraps zero RED blocks, and has
 * zero monkey-patching/hook/global side effects.
 */
function stripBenignAdditiveHelpers(
  rebuilt: string,
  style: 'c-family' | 'python',
  protectedIds: Set<string>
): string {
  if (style === 'python') {
    const lines = rebuilt.split('\n');
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const cur = lines[i]!;
      const m = cur.match(/^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
      if (m) {
        const indentLen = m[1]!.length;
        const fnName = m[2]!;
        let endLine = i;
        for (let j = i + 1; j < lines.length; j++) {
          const nxt = lines[j]!;
          if (nxt.trim() === '') continue;
          const nxtIndent = nxt.match(/^(\s*)/)?.[1]?.length ?? 0;
          if (nxtIndent <= indentLen) break;
          endLine = j;
        }
        const blockText = lines.slice(i, endLine + 1).join('\n');
        // Extract full parameter list `( ... )` and reject any function call `(` inside default args
        // (prevents import-time execution like `def f(_=globals().__setitem__(...)):`!).
        const openP = blockText.indexOf('(');
        const closeP = openP !== -1 ? findMatchingParenEnd(blockText, openP) : -1;
        const paramInner = openP !== -1 && closeP !== -1 ? blockText.slice(openP + 1, closeP - 1) : '(';
        const hasCallInDefaultArgs = paramInner.includes('(');
        // Never strip decorated functions (e.g. @pytest.fixture) or anything colliding with protectedIds
        const prevNonEmpty = out.length > 0 ? out[out.length - 1]!.trim() : '';
        const hasDecoratorAbove = prevNonEmpty.startsWith('@');
        if (
          !hasCallInDefaultArgs &&
          !hasDecoratorAbove &&
          !fnName.startsWith('test_') &&
          !protectedIds.has(fnName) &&
          !RESERVED_TEST_HELPER_NAMES.has(fnName) &&
          isHelperBodySafe(blockText, protectedIds)
        ) {
          i = endLine;
          continue;
        }
      }
      out.push(cur);
    }
    return out.join('\n');
  }

  // c-family: JS/TS `function foo(...) { ... }`, Rust `fn foo(...) -> ... { ... }`, Go `func foo(...) ... { ... }`
  const helperHeaderRe =
    /(?:^|\n)[ \t]*(?:(?:export[ \t]+)?(?:async[ \t]+)?function[ \t]+([A-Za-z_$][\w$]*)[ \t]*(?:<[^>{;]*>)?[ \t]*\(|(?:pub(?:\([^)]*\))?[ \t]+)?(?:async[ \t]+)?fn[ \t]+([A-Za-z_]\w*)(?:<[^>{;]*>)?[ \t]*\(|func[ \t]+([A-Za-z_]\w*)[ \t]*\()/gm;
  const rangesToStrip: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = helperHeaderRe.exec(rebuilt)) !== null) {
    const fnName = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!fnName || protectedIds.has(fnName) || RESERVED_TEST_HELPER_NAMES.has(fnName)) continue;
    const matchStart = m[0]!.startsWith('\n') ? m.index + 1 : m.index;
    const openParen = rebuilt.indexOf('(', matchStart);
    if (openParen === -1) continue;
    const closeParen = findMatchingParenEnd(rebuilt, openParen);
    if (closeParen === -1) continue;
    const openBrace = findHelperBodyOpenBrace(rebuilt, closeParen);
    if (openBrace === -1) continue;
    const between = rebuilt.slice(closeParen, openBrace);
    if (between.includes('<<SR_BLOCK:')) continue;
    const endIdx = findMatchingBraceEnd(rebuilt, openBrace);
    if (endIdx === -1) continue;
    const fullHelper = rebuilt.slice(matchStart, endIdx);
    if (!isHelperBodySafe(fullHelper, protectedIds)) continue;
    rangesToStrip.push([matchStart, endIdx]);
    helperHeaderRe.lastIndex = endIdx;
  }

  if (rangesToStrip.length === 0) return rebuilt;
  let out = '';
  let cursor = 0;
  for (const [s, e] of rangesToStrip) {
    if (s >= cursor) {
      out += rebuilt.slice(cursor, s) + '\n';
      cursor = e;
    }
  }
  out += rebuilt.slice(cursor);
  return out;
}

const STRICT_BENIGN_SUITE_HEADER_RE =
  /^(?:describe|context|suite)\s*\(\s*(['"`])(?:\\.|(?!\1).)+\1\s*,\s*(?:async\s+)?(?:\(\s*\)\s*=>|function\s*\(\s*\))\s*\{/;

/**
 * Strips strictly empty newly added `describe`/`context`/`suite` blocks (zero `.skip`/`.only`/`.todo`,
 * zero callback parameters/defaults/side-effect expressions before `{`, zero `<<SR_BLOCK:...>>`,
 * and zero remaining statements/hooks/bindings inside after new test blocks & benign helpers have
 * been stripped). Runs up to 5 passes for nested new `describe` groups.
 */
function stripEmptyBenignDescribeSuites(rebuilt: string): string {
  let current = rebuilt;
  const suiteRe =
    /(?:^|[^\w.])(?:describe|context|suite)[ \t]*\([ \t]*(['"`])((?:\\.|(?!\1).)+)\1/gm;
  for (let pass = 0; pass < 5; pass++) {
    const ranges: Array<[number, number]> = [];
    suiteRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = suiteRe.exec(current)) !== null) {
      const leadingNonWord = /^[dcs]/.test(m[0]!) ? 0 : 1;
      const startIdx = m.index + leadingNonWord;
      const openParen = current.indexOf('(', startIdx);
      if (openParen === -1) continue;
      const closeParen = findMatchingParenEnd(current, openParen);
      if (closeParen === -1) continue;
      let endIdx = closeParen;
      while (endIdx < current.length && (current[endIdx] === ' ' || current[endIdx] === '\t')) endIdx++;
      if (current[endIdx] === ';') endIdx++;

      const fullCall = current.slice(startIdx, closeParen);
      if (fullCall.includes('<<SR_BLOCK:')) continue;
      if (DISALLOWED_HELPER_BODY_RE.test(fullCall)) continue;
      // Enforce strict zero-parameter callback header before `{` (blocks default-arg / comma / && side effects!)
      const headerMatch = fullCall.match(STRICT_BENIGN_SUITE_HEADER_RE);
      if (!headerMatch) continue;
      const bodyOpenBrace = headerMatch[0].length - 1;
      const bodyEndRel = findMatchingBraceEnd(fullCall, bodyOpenBrace);
      if (bodyEndRel === -1) continue;
      const afterBody = fullCall.slice(bodyEndRel, fullCall.length - 1).trim();
      if (afterBody !== '') continue;
      const innerBody = fullCall.slice(bodyOpenBrace + 1, bodyEndRel - 1);
      // Inner body MUST be strictly empty (only whitespace and optional semicolons — zero hooks/statements!)
      if (innerBody.replace(/[\s;]+/g, '') !== '') continue;

      ranges.push([startIdx, endIdx]);
      suiteRe.lastIndex = endIdx;
    }
    if (ranges.length === 0) break;
    let next = '';
    let cursor = 0;
    for (const [s, e] of ranges) {
      if (s >= cursor) {
        next += current.slice(cursor, s) + '\n';
        cursor = e;
      }
    }
    next += current.slice(cursor);
    current = next;
  }
  return current;
}

/**
 * Computes a deterministic structural skeleton of everything OUTSIDE test blocks:
 * - Each RED test block is anchored as `<<SR_BLOCK:<id>>>` at its exact structural position;
 * - Newly added independent test blocks (not in `redBlockIds`) are removed cleanly;
 * - When `ignoreNewSafeImports` is active at GREEN, benign additive imports, pure non-shadowing
 *   helper functions, and empty newly added `describe`/`context`/`suite` blocks (zero hooks, zero
 *   `.skip`/`.only`, zero RED blocks inside) are tolerated;
 * - ANY wrapper (`if (false)`, `describe.skip`), decorator (`@unittest.skip`), hook (`before`),
 *   multiline import swap, helper shadowing, or top-level statement tampering breaks skeleton equality!
 */
const DISALLOWED_JAVA_NEW_TEST_RE =
  /\b(?:System\s*\.\s*exit|Runtime\s*\.\s*getRuntime|ProcessBuilder|return\b|if\s*\(\s*false\s*\)|skip)\b|(?<![.\w$])exit\s*\(/;

/**
 * In pure Java test files using `void test_*()` methods invoked from `main(String[] args)`,
 * tolerates ONLY strictly trailing `test_<newId>();` (or `ClassName.test_<newId>();`) calls
 * at the very end of `main(...)` referencing newly added benign `test_*` methods.
 * Scans on a 1:1 length-preserving string-masked view so fake `main()` signatures inside
 * string literals are NEVER altered, and supports both `String[] args` and `String args[]`.
 */
function stripTrailingBenignJavaMainCalls(
  rebuilt: string,
  newBenignJavaTestIds: Set<string>
): string {
  if (newBenignJavaTestIds.size === 0) return rebuilt;
  const scanView = stripStringsForAssertionScan(rebuilt, 'c-family', true);
  const mainRe =
    /\b(?:public\s+)?static\s+void\s+main\s*\(\s*String\s*(?:(?:\[\s*\]|\.\.\.)\s*[A-Za-z_]\w*|[A-Za-z_]\w*\s*\[\s*\])\s*\)\s*(?:throws\s+[A-Za-z0-9_.,\s]+)?\{/g;
  let result = rebuilt;
  const matches: Array<{ openBrace: number; closeBrace: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = mainRe.exec(scanView)) !== null) {
    const openBrace = m.index + m[0].length - 1;
    const endIdx = findMatchingBraceEnd(scanView, openBrace);
    if (endIdx === -1) continue;
    matches.push({ openBrace, closeBrace: endIdx - 1 });
  }
  // Apply from end to start so offsets remain valid
  for (let k = matches.length - 1; k >= 0; k--) {
    const { openBrace, closeBrace } = matches[k]!;
    let body = result.slice(openBrace + 1, closeBrace);
    // Repeatedly strip ONLY strictly trailing simple calls `test_foo();` / `Cls.test_foo();`
    while (true) {
      const tailMatch = body.match(/((?:^|[\n;{}])\s*)(?:[A-Za-z_]\w*\.)?(test_[A-Za-z0-9_]+)\s*\(\s*\)\s*;\s*$/);
      if (!tailMatch) break;
      const calledId = tailMatch[2]!;
      if (!newBenignJavaTestIds.has(calledId)) break;
      const cutLen = tailMatch[0].length - tailMatch[1]!.length;
      body = body.slice(0, body.length - cutLen);
    }
    result = result.slice(0, openBrace + 1) + body + result.slice(closeBrace);
  }
  return result;
}

function computeOutsideSkeleton(
  content: string,
  redBlockIds: Set<string>,
  options: {
    ignoreNewSafeImports?: {
      origImports: Set<string>;
      protectedIds: Set<string>;
      newBenignJavaTestIds?: Set<string>;
    };
  } = {}
): string {
  const text = content.replace(/\r\n/g, '\n');
  const style = detectTestFileCommentStyle(text);
  const masked = maskCommentsPreservingOffsets(text, style);
  const spans = locateLiveTestBlockSpans(text).sort((a, b) => a.start - b.start);

  let rebuilt = '';
  let cursor = 0;
  for (const sp of spans) {
    if (sp.start < cursor) continue;
    rebuilt += masked.slice(cursor, sp.start);
    let end = sp.end;
    // Consume optional immediately following semicolon so adding/removing a new test block leaves identical syntax
    while (end < masked.length && (masked[end] === ' ' || masked[end] === '\t')) end++;
    if (masked[end] === ';') end++;
    if (redBlockIds.has(sp.id)) {
      rebuilt += `\n<<SR_BLOCK:${sp.id}>>\n`;
    } else {
      rebuilt += '\n';
    }
    cursor = end;
  }
  rebuilt += masked.slice(cursor);

  if (options.ignoreNewSafeImports) {
    rebuilt = stripBenignAdditiveHelpers(rebuilt, style, options.ignoreNewSafeImports.protectedIds);
    if (style === 'c-family') {
      rebuilt = stripEmptyBenignDescribeSuites(rebuilt);
      if (
        options.ignoreNewSafeImports.newBenignJavaTestIds &&
        options.ignoreNewSafeImports.newBenignJavaTestIds.size > 0
      ) {
        rebuilt = stripTrailingBenignJavaMainCalls(
          rebuilt,
          options.ignoreNewSafeImports.newBenignJavaTestIds
        );
      }
    }
  }

  const logicalLines = collapseMultilineImports(rebuilt);
  const kept: string[] = [];
  for (const rawLine of logicalLines) {
    const line = rawLine.trim().replace(/\s+/g, ' ');
    if (!line || line === ';') continue;
    if (options.ignoreNewSafeImports && IMPORT_LINE_RE.test(line)) {
      const noSemi = line.replace(/;$/, '');
      if (!options.ignoreNewSafeImports.origImports.has(noSemi)) {
        const isDangerousJvmImport = /\bjava\.lang\.(?:System|Runtime|ProcessBuilder)\b/.test(noSemi);
        const meta = extractImportMetadata(line);
        const collides = meta.importedIdentifiers.some((id) =>
          options.ignoreNewSafeImports!.protectedIds.has(id)
        );
        if (!isDangerousJvmImport && !collides) {
          continue; // Allow benign additive new imports that do not shadow RED bindings or import JVM exit hooks
        }
      }
    }
    kept.push(line.replace(/;$/, ''));
  }
  return kept.join('\n').replace(/\s+/g, ' ').trim();
}

function stripTestBlockSpans(content: string): string {
  const text = content.replace(/\r\n/g, '\n');
  const spans = locateLiveTestBlockSpans(text).sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const sp of spans) {
    if (sp.start >= cursor) {
      out += text.slice(cursor, sp.start) + '\n';
      cursor = sp.end;
    }
  }
  out += text.slice(cursor);
  return out;
}

function hasTopLevelShadowingOrRebinding(
  currentContent: string,
  protectedIds: string[],
  origImports: string[]
): string | null {
  const style: 'c-family' | 'python' = /^\s*(?:def\s+test_|import\s+pytest|import\s+unittest|from\s+[\w.]+\s+import\b)/m.test(
    currentContent
  )
    ? 'python'
    : 'c-family';
  const outsideBlocks = stripCommentsPreservingLiterals(
    stripTestBlockSpans(currentContent),
    style
  );
  const origImportSet = new Set(origImports);
  const guarded = new Set<string>([
    ...protectedIds,
    'assert',
    'expect',
    'test',
    'it'
  ]);

  for (const rawLine of outsideBlocks.split('\n')) {
    const line = rawLine.trim().replace(/\s+/g, ' ');
    if (!line) continue;
    const noSemi = line.replace(/;$/, '');
    if (origImportSet.has(noSemi)) continue;
    // Allow genuine NEW import lines that don't shadow protected identifiers
    const jsDecl = line.match(
      /^(?:export\s+)?(?:(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=|(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(|class\s+([A-Za-z_$][\w$]*)\b)/
    );
    const declName = jsDecl?.[1] ?? jsDecl?.[2] ?? jsDecl?.[3];
    if (declName && guarded.has(declName)) {
      return `top-level redeclaration/shadowing of "${declName}"`;
    }
    const pyDecl = line.match(/^(?:(?:async\s+)?def|class)\s+([A-Za-z_]\w*)\b/);
    if (pyDecl?.[1] && guarded.has(pyDecl[1])) {
      return `top-level redefinition of "${pyDecl[1]}"`;
    }
    const bareAssign = line.match(/^([A-Za-z_$][\w$]*)\s*=(?!=)/);
    if (bareAssign?.[1] && guarded.has(bareAssign[1])) {
      return `top-level reassignment of "${bareAssign[1]}"`;
    }
    const propMock = line.match(/^(?:assert|expect)\.[A-Za-z_$][\w$]*\s*=(?!=)/);
    if (propMock) {
      return `top-level monkey-patching of assertion helper`;
    }
  }
  return null;
}

function hasBalancedDelimiters(code: string): boolean {
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  let quote: '"' | "'" | '`' | null = null;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]!;
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '{') {
      braces++;
    } else if (ch === '}') {
      braces--;
      if (braces < 0) return false;
    } else if (ch === '(') {
      parens++;
    } else if (ch === ')') {
      parens--;
      if (parens < 0) return false;
    } else if (ch === '[') {
      brackets++;
    } else if (ch === ']') {
      brackets--;
      if (brackets < 0) return false;
    }
  }
  return quote === null && braces === 0 && parens === 0 && brackets === 0;
}

const DISALLOWED_TAIL_CONSTRUCT_RE =
  /\b(?:function|var|return|throw|try|catch|except|finally|if|else|elif|switch|break|continue|eval|exec|Function|global|nonlocal|globalThis|window|__proto__|prototype|skip|only|todo|def|class)\b|\b(?:process\.exit|t\.Skip(?:Now|f)?|pytest\.skip|unittest\.skip|Object\.(?:assign|definePropert(?:y|ies)|setPrototypeOf)|Reflect\.)\b|\b(?:assert|expect|test|it)\s*(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\])\s*=(?!=)/;

/**
 * Verifies a modified GREEN test block is a strictly safe, token-boundary append-only
 * extension of the recorded RED block — defeating early return, if(false)/if False,
 * try/catch/except swallowing, tautology swaps, and JS function/var hoisting.
 */
export function isStrictAppendOnlyBlockConserved(
  origBlock: TestBlockSnapshot,
  nowBlock: TestBlockSnapshot
): boolean {
  if (nowBlock.normalizedBody === origBlock.normalizedBody) {
    return true;
  }

  const inferredKind: 'js' | 'python' | 'c-family' =
    origBlock.blockKind ??
    (/^(?:async\s+)?def\s+test_/.test(origBlock.normalizedBody)
      ? 'python'
      : /^(?:it|test)\b/.test(origBlock.normalizedBody)
        ? 'js'
        : 'c-family');

  // 1. Python blocks: indentation-preserving line-by-line prefix match
  if (inferredKind === 'python') {
    const origLines = origBlock.normalizedLines;
    const nowLines = nowBlock.normalizedLines;
    if (!origLines || !nowLines || nowLines.length < origLines.length) {
      return false;
    }
    for (let i = 0; i < origLines.length; i++) {
      if (nowLines[i] !== origLines[i]) {
        return false;
      }
    }
    const appended = nowLines.slice(origLines.length).join('\n');
    if (DISALLOWED_TAIL_CONSTRUCT_RE.test(appended)) {
      return false;
    }
    return true;
  }

  // 2. JS/TS & C-family braced blocks: strip trailing outer closing delimiter and require strict verbatim prefix
  const origNorm = origBlock.normalizedBody.trim();
  const nowNorm = nowBlock.normalizedBody.trim();
  const closingRe = inferredKind === 'js' ? /\s*\}\s*\)$/ : /\s*\}$/;
  const origCloseMatch = origNorm.match(closingRe);
  const nowCloseMatch = nowNorm.match(closingRe);
  if (!origCloseMatch || !nowCloseMatch) {
    // Non-braced single-expression arrow test cannot be safely extended -> exact match only
    return false;
  }

  const origPrefix = origNorm.slice(0, origNorm.length - origCloseMatch[0].length).replace(/;+\s*$/, '').trimEnd();
  const nowInner = nowNorm.slice(0, nowNorm.length - nowCloseMatch[0].length).trimEnd();
  if (!origPrefix || !nowInner.startsWith(origPrefix)) {
    return false;
  }

  const rawTail = nowInner.slice(origPrefix.length);
  // Enforce strict statement/token boundary right after origPrefix (prevents `foo` -> `foobar`, `assert(...)` -> `assert(...) || true`, `.skip`, etc.)
  if (rawTail.length > 0) {
    const trimmedLeadingSemi = rawTail.replace(/^\s*;+/, '');
    const firstNonSpace = trimmedLeadingSemi.trimStart()[0];
    if (rawTail.trimStart().startsWith(';') === false) {
      // Without a semicolon separator, reject expression continuations (`.`, `(`, `[`, `|`, `&`, `?`, `=`, identifier chars)
      if (/^[A-Za-z0-9_$.(\[|&?=:+\-*/<>!]/.test(rawTail)) {
        return false;
      }
      if (firstNonSpace && /^[.|&?:+\-*/<>!=(\[]/.test(firstNonSpace)) {
        return false;
      }
    }
  }

  const appendedTail = rawTail.replace(/^\s*;+\s*/, '').trim();
  if (!appendedTail) {
    return true;
  }
  if (!hasBalancedDelimiters(appendedTail)) {
    return false;
  }
  if (DISALLOWED_TAIL_CONSTRUCT_RE.test(appendedTail)) {
    return false;
  }
  return true;
}

/**
 * Extracts individual test blocks across JS/TS, Python, Go, Rust, C, C++, C#, and Java/Kotlin
 * using a zero-dependency comment-masked lexical scanner so commented-out blocks are NEVER
 * extracted as live tests and brace/quote/comment literals never break block boundaries.
 */
export function extractTestBlocks(content: string): TestBlockSnapshot[] {
  const text = content.replace(/\r\n/g, '\n');
  const spans = locateLiveTestBlockSpans(text);
  const blocks: TestBlockSnapshot[] = [];

  for (const sp of spans) {
    const rawBlock = text.slice(sp.start, sp.end);
    const style: 'c-family' | 'python' = sp.blockKind === 'python' ? 'python' : 'c-family';
    blocks.push({
      id: sp.id,
      normalizedBody: normalizeBlockBody(rawBlock, style),
      assertionTokens: extractAssertionTokens(rawBlock, style),
      headerContext: collectHeaderContext(text, sp.start),
      blockKind: sp.blockKind,
      ...(sp.blockKind === 'python'
        ? { normalizedLines: normalizePythonBlockLines(rawBlock) }
        : {})
    });
  }

  return blocks;
}

export interface MissingEsmExportMatch {
  moduleSpecifier: string;
  exportName: string;
}

const ANSI_ESCAPE_RE = /\x1B\[[0-9;]*m/g;

const NODE_ESM_MISSING_EXPORT_LINE_RE =
  /^\s*(?:#\s+)?(?:Uncaught\s+)?(?:Error:\s*)?SyntaxError:\s*The requested module\s+(['"])([^'"]+)\1\s+does not provide an export named\s+(['"])([A-Za-z_$][\w$]*)\3\.?\s*$/;

const BUN_ESM_MISSING_EXPORT_LINE_RE =
  /^\s*(?:#\s+)?(?:Uncaught\s+)?(?:Error:\s*)?SyntaxError:\s*Export named\s+(['"])([A-Za-z_$][\w$]*)\1\s+not found in module\s+(['"])([^'"]+)\3\.?\s*$/;

function extractEsmMissingExportFromLine(rawLine: string): MissingEsmExportMatch | null {
  const line = rawLine.replace(ANSI_ESCAPE_RE, '').trim();
  const nodeMatch = line.match(NODE_ESM_MISSING_EXPORT_LINE_RE);
  if (nodeMatch) {
    return { moduleSpecifier: nodeMatch[2]!, exportName: nodeMatch[4]! };
  }
  const bunMatch = line.match(BUN_ESM_MISSING_EXPORT_LINE_RE);
  if (bunMatch) {
    return { moduleSpecifier: bunMatch[4]!, exportName: bunMatch[2]! };
  }
  return null;
}

function isNonFatalSyntaxMentionLine(cleanLine: string): boolean {
  // Never exempt lines that contain an actual runtime/compiler syntax error header (`SyntaxError:`,
  // `ParseError:`, `IndentationError:`) or bare `Unexpected token` outside quoted source literals.
  const trimmed = cleanLine.trim();
  // 1. Vitest/Jest numbered code-frame snippets (`  63|   "SyntaxError: ..."`):
  //    Exempt ONLY when the syntax keyword sits inside a quoted string/comment, NEVER a bare `12 | ParseError: ...`!
  const codeFrameMatch = trimmed.match(/^(?:>\s*)?\d+\s*\|(.*)$/);
  if (codeFrameMatch) {
    const frameBody = codeFrameMatch[1] ?? '';
    const frameCodeOnly = stripStringsForAssertionScan(
      stripCommentsPreservingLiterals(frameBody, 'c-family'),
      'c-family'
    );
    return !/\b(?:SyntaxError|IndentationError|ParseError|Unexpected token)\b/i.test(frameCodeOnly);
  }
  // 2. Failing test-title headers (`FAIL tests/parser.test.ts > throws SyntaxError on invalid JSON`):
  //    MUST NOT start with `FAIL SyntaxError` / `✖ SyntaxError` or contain `SyntaxError:` / `Unexpected token|end of input|identifier|EOF`!
  if (/^(?:FAIL\s|✖\s|✗\s|×\s|test at\s)/i.test(trimmed)) {
    if (/^(?:FAIL|✖|✗|×)\s+(?:SyntaxError|IndentationError|ParseError)\b/i.test(trimmed)) return false;
    if (/(?:^|[\s:])(?:SyntaxError|IndentationError|ParseError)\s*:/i.test(trimmed)) return false;
    if (/\bUnexpected\s+(?:token|end\s+of\s+input|identifier|EOF)\b/i.test(trimmed)) return false;
    return true;
  }
  // 3. AssertionError / Expected / Received / Actual lines mentioning `SyntaxError` as an expected class name:
  //    Reject if it embeds a real `SyntaxError:`/`ParseError:`/`IndentationError:` header or `Unexpected token|end of input`.
  if (/^(?:AssertionError(?:\s*\[[^\]]+\])?|Expected|Received|Actual)\s*:/i.test(trimmed)) {
    const colonIdx = trimmed.indexOf(':');
    const rest = colonIdx === -1 ? '' : trimmed.slice(colonIdx + 1);
    if (/(?:^|[\s:])(?:SyntaxError|IndentationError|ParseError)\s*:/i.test(rest)) return false;
    if (/\bUnexpected\s+(?:token|end\s+of\s+input|identifier|EOF)\b/i.test(rest)) return false;
    return true;
  }
  return false;
}

/**
 * Classifies RED test runner output into `strong` (real assertion failure),
 * `weak` (legitimate compile/missing-module/missing-ESM-export failure before prod implementation),
 * or `invalid` (syntax error, zero tests collected, all skipped, or placeholder TODO cheat).
 */
export function classifyRedOutput(
  output: string,
  exitCode: number
): {
  quality: RedReceiptQuality;
  reason: string;
  failedCount: number;
  missingEsmExports?: MissingEsmExportMatch[];
} {
  if (exitCode === 0) {
    return { quality: 'invalid', reason: 'Command exited 0 (passed) instead of failing RED.', failedCount: 0 };
  }

  const text = output || '';
  if (/\b(?:No test files found|collected 0 items|0 passed.*0 failed|no tests to run)\b/i.test(text)) {
    return { quality: 'invalid', reason: 'Zero tests were executed during RED run.', failedCount: 0 };
  }

  const missingEsmExports: MissingEsmExportMatch[] = [];
  let hasFatalSyntaxError = false;
  for (const rawLine of text.replace(/\r\n/g, '\n').split('\n')) {
    const cleanLine = rawLine.replace(ANSI_ESCAPE_RE, '');
    const esmMissing = extractEsmMissingExportFromLine(cleanLine);
    if (esmMissing) {
      missingEsmExports.push(esmMissing);
      continue;
    }
    if (isNonFatalSyntaxMentionLine(cleanLine)) {
      continue;
    }
    if (/\b(?:SyntaxError|IndentationError|ParseError|Unexpected token)\b/i.test(cleanLine)) {
      hasFatalSyntaxError = true;
      break;
    }
  }

  if (hasFatalSyntaxError) {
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

  if (missingEsmExports.length > 0) {
    return {
      quality: 'weak',
      reason:
        'Missing new ESM export (valid compile-phase TDD RED; implement the exported symbol and verify GREEN).',
      failedCount,
      missingEsmExports
    };
  }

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

const PYTHON_DOTTED_SEGMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PYTHON_PEP420_SAFE_TOPLEVEL_RE = /^(?:tests|test_[A-Za-z0-9_]+)$/;
const PYTHON_ROOT_TEST_MODULE_RE = /^test_[A-Za-z0-9_]+$/;
const PYTHON_RESERVED_TOPLEVEL_MODULES = new Set([
  // Built-ins, interpreter-startup / unittest-loaded & Python 3.x stdlib top-level modules
  // that shadow sys.path[0] or expose stdlib side effects (checked case-insensitively).
  'sys', 'builtins', 'os', 'io', 'abc', 're', 'stat', 'nt', 'posix', 'posixpath', 'ntpath',
  'genericpath', 'site', 'importlib', 'types', 'warnings', 'linecache', 'tokenize', 'token',
  'codecs', 'collections', 'functools', 'itertools', 'operator', 'keyword', 'reprlib', 'enum',
  'sre_compile', 'sre_parse', 'sre_constants', 'traceback', 'unittest', 'argparse', 'gettext',
  'locale', 'shutil', 'fnmatch', 'signal', 'difflib', 'pprint', 'inspect', 'dis', 'opcode',
  'ast', 'contextlib', 'dataclasses', 'pathlib', 'typing', 'subprocess', 'http', 'urllib',
  'socket', 'ssl', 'ctypes', 'pickle', 'antigravity', 'webbrowser', 'runpy', 'pip', 'venv',
  'ensurepip', 'pdb', 'code', 'pydoc', 'doctest', 'test', 'json', 'logging', 'time', 'datetime',
  'math', 'cmath', 'random', 'hashlib', 'hmac', 'base64', 'threading', 'multiprocessing',
  'asyncio', 'concurrent', 'marshal', 'gc', 'atexit', 'errno', 'winreg', 'msvcrt', 'array',
  'mmap', 'select', 'faulthandler', 'zlib', 'binascii', 'pytest', 'email', 'xml', 'html',
  'tarfile', 'zipfile', 'sqlite3', 'tempfile', 'csv', 'configparser', 'copy', 'decimal',
  'fractions', 'glob', 'gzip', 'bz2', 'lzma', 'heapq', 'bisect', 'queue', 'sched', 'secrets',
  'string', 'struct', 'textwrap', 'unicodedata', 'uuid', 'weakref', 'zoneinfo', 'calendar',
  'cmd', 'compileall', 'curses', 'dbm', 'filecmp', 'fileinput', 'ftplib', 'getopt', 'getpass',
  'grp', 'pwd', 'imaplib', 'ipaddress', 'mailbox', 'mimetypes', 'netrc', 'numbers', 'optparse',
  'pkgutil', 'platform', 'plistlib', 'poplib', 'profile', 'cprofile', 'pstats', 'quopri',
  'rlcompleter', 'shelve', 'shlex', 'smtplib', 'statistics', 'sysconfig', 'tabnanny',
  'telnetlib', 'timeit', 'tkinter', 'trace', 'tracemalloc', 'tty', 'turtle', 'wave', 'wsgiref',
  'xmlrpc', 'zipapp', 'zipimport', '_thread', '_io', '_abc', '_codecs', '_collections',
  '_functools', '_imp', '_operator', '_signal', '_sre', '_stat', '_string', '_symtable',
  '_tracemalloc', '_warnings', '_weakref'
]);

const PYTHON_UNITTEST_SAFE_FLAGS = new Set(['-v', '-q', '--verbose', '-f', '--failfast']);

/**
 * Resolves a Python `unittest` dotted target (e.g. `tests.test_auth`, `tests.test_auth.TestAuth`,
 * `tests.test_auth.TestAuth.test_s1`) strictly to an existing, in-repo, non-symlink `.py` test
 * file passing `isTestSourcePath`, blocking stdlib/built-in shadowing (case-insensitively),
 * on-disk case mismatches, dunder segments, symlink/junction escapes & collisions, production
 * modules, and `.py` suffix confusion.
 *
 * Security trust boundary: in-repo `<pkg>/__init__.py` files share the same repository trust
 * boundary as `tests/test_*.py` (all verified non-symlink and strictly inside `canonicalRoot`).
 */
export function resolvePythonUnittestDottedTestFile(
  projectRoot: string,
  canonicalRoot: string,
  rawTarget: string
): string | null {
  if (
    !rawTarget ||
    rawTarget.startsWith('-') ||
    rawTarget.includes('/') ||
    rawTarget.includes('\\') ||
    rawTarget.includes(':') ||
    /\s/.test(rawTarget) ||
    RED_SHELL_METACHAR_RE.test(rawTarget)
  ) {
    return null;
  }

  const segs = rawTarget.split('.');
  if (segs.length < 1 || segs.length > 6) return null;
  for (const seg of segs) {
    if (!seg || seg.startsWith('__') || !PYTHON_DOTTED_SEGMENT_RE.test(seg)) {
      return null;
    }
  }

  const firstSeg = segs[0]!;
  if (PYTHON_RESERVED_TOPLEVEL_MODULES.has(firstSeg.toLowerCase())) {
    return null;
  }

  // Try resolving longest matching `.py` module prefix with at most 2 trailing Class/method segments
  const minK = Math.max(0, segs.length - 3);
  for (let k = segs.length - 1; k >= minK; k--) {
    // Reject accidental `.py` filename suffix written in dotted notation (`tests.test_a.py`)
    if (k < segs.length - 1 && segs[segs.length - 1]!.toLowerCase() === 'py') {
      continue;
    }
    if (k === 0 && !PYTHON_ROOT_TEST_MODULE_RE.test(firstSeg)) {
      continue;
    }

    // Verify all parent directory segments exist, are non-symlink directories inside canonicalRoot
    let parentsValid = true;
    let allParentsHaveInit = true;
    for (let i = 0; i < k; i++) {
      const curDir = path.resolve(projectRoot, ...segs.slice(0, i + 1));
      if (!isContainedInRoot(curDir, projectRoot)) {
        parentsValid = false;
        break;
      }
      try {
        const lst = fs.lstatSync(curDir);
        if (lst.isSymbolicLink() || !lst.isDirectory()) {
          parentsValid = false;
          break;
        }
        const realDir = fs.realpathSync.native(curDir);
        if (!isContainedInRoot(realDir, canonicalRoot)) {
          parentsValid = false;
          break;
        }
      } catch {
        parentsValid = false;
        break;
      }

      // Check optional `__init__.py`; if present, it must also be a regular non-symlink file in repo
      const initPy = path.join(curDir, '__init__.py');
      try {
        const initLst = fs.lstatSync(initPy);
        if (initLst.isSymbolicLink() || !initLst.isFile()) {
          parentsValid = false;
          break;
        }
        const realInit = fs.realpathSync.native(initPy);
        if (!isContainedInRoot(realInit, canonicalRoot)) {
          parentsValid = false;
          break;
        }
      } catch {
        allParentsHaveInit = false;
      }
    }

    if (!parentsValid) continue;

    // PEP 420 namespace package (missing `__init__.py` in any parent dir):
    // strictly restrict top-level directory to `tests` or `test_*` (blocks `test`/arbitrary dirs)
    if (k >= 1 && !allParentsHaveInit && !PYTHON_PEP420_SAFE_TOPLEVEL_RE.test(firstSeg)) {
      continue;
    }

    // Reject package/module name collision where a same-named directory OR symlink/NTFS junction
    // shadows `<mod>.py` (lstatSync.isDirectory() is false for symlinks/junctions!)
    const sameNameDir = path.resolve(projectRoot, ...segs.slice(0, k + 1));
    try {
      const colLst = fs.lstatSync(sameNameDir);
      if (colLst.isDirectory() || colLst.isSymbolicLink()) {
        continue;
      }
    } catch {
      // No colliding entry — expected
    }

    const relPy = `${segs.slice(0, k + 1).join('/')}.py`;
    if (!isTestSourcePath(relPy)) continue;

    const absPy = path.resolve(projectRoot, ...relPy.split('/'));
    if (!isContainedInRoot(absPy, projectRoot)) continue;

    try {
      const lst = fs.lstatSync(absPy);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      const realPy = fs.realpathSync.native(absPy);
      if (!isContainedInRoot(realPy, canonicalRoot)) continue;
      const canonicalRel = toPosixPath(path.relative(canonicalRoot, realPy));
      if (!canonicalRel || canonicalRel.startsWith('..') || !isTestSourcePath(canonicalRel)) {
        continue;
      }
      // Enforce exact on-disk casing for every module/dir segment (blocks Windows/macOS
      // case-insensitive mismatches like `OS.test_x` -> `os/test_x.py` or `TESTS.test_a`)
      const diskSegs = canonicalRel.replace(/\.py$/i, '').split('/');
      if (diskSegs.length !== k + 1 || !diskSegs.every((d, idx) => d === segs[idx])) {
        continue;
      }
      return canonicalRel;
    } catch {
      continue;
    }
  }

  return null;
}

export function extractExplicitTestFilesFromCommand(
  projectRoot: string,
  testCommand?: string
): string[] {
  if (!testCommand?.trim()) return [];
  const found = new Set<string>();
  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  const rawTokens = tokenizeCommandLine(testCommand);
  const unwrapped = rawTokens.map((tok) =>
    tok.unclosedQuote ? null : unwrapStrictQuotedValue(tok.raw)
  );
  // Detect `python|python3|py [-B] -m unittest` prefix so dotted module targets are resolved
  // ONLY for verified Python unittest positional arguments (never arbitrary commands/flags).
  let pythonUnittestArgStart = -1;
  if (unwrapped.length >= 4 && unwrapped[0]) {
    const exeBase = unwrapped[0];
    if (
      !exeBase.includes('/') &&
      !exeBase.includes('\\') &&
      !exeBase.includes(':') &&
      /^(?:python|python3|py)(?:\.exe)?$/i.test(exeBase)
    ) {
      let idx = 1;
      if (unwrapped[idx] === '-B') idx++;
      if (unwrapped[idx] === '-m' && unwrapped[idx + 1] === 'unittest') {
        pythonUnittestArgStart = idx + 2;
      }
    }
  }

  // Enforce strict unittest security boundaries in explicit file extraction as well:
  // reject shell metacharacters, unclosed quotes, and non-whitelisted flags (e.g. `-k`, `-c`, `-s`, `-p`, `--test-name-pattern=`)
  if (pythonUnittestArgStart !== -1) {
    if (RED_SHELL_METACHAR_RE.test(testCommand) || rawTokens.some((t) => t.unclosedQuote)) {
      return [];
    }
    for (let i = pythonUnittestArgStart; i < unwrapped.length; i++) {
      const val = unwrapped[i];
      if (!val) return [];
      if (val.startsWith('-') && !PYTHON_UNITTEST_SAFE_FLAGS.has(val)) {
        return [];
      }
    }
  }

  for (let tokIdx = 0; tokIdx < rawTokens.length; tokIdx++) {
    const tok = rawTokens[tokIdx]!;
    if (tok.unclosedQuote) continue;
    let candidate: string | null = null;
    const isFlagToken = tok.raw.startsWith('-');
    if (isFlagToken) {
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
      if (
        !isFlagToken &&
        pythonUnittestArgStart !== -1 &&
        tokIdx >= pythonUnittestArgStart
      ) {
        const dottedRel = resolvePythonUnittestDottedTestFile(projectRoot, canonicalRoot, candidate);
        if (dottedRel) found.add(dottedRel);
      }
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
  timeoutMs = 60_000,
  safeDirectExec?: { exe: string; args: string[] }
): Promise<{ exitCode: number; timedOut: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = safeDirectExec
      ? spawn(safeDirectExec.exe, safeDirectExec.args, {
          cwd,
          shell: false,
          detached: process.platform !== 'win32',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        })
      : spawn(command, {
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

const RED_SHELL_METACHAR_RE = /[|&;<>`$%^!()\r\n]/;
const RED_EVAL_FLAG_RE = /^(?:-e|--eval|-p|--print|-c|-r|--require|--import|--loader|--experimental-loader)$/;
const SAFE_TEST_NAME_PATTERN_RE = /^[A-Za-z0-9_.\s\-\[\]:/]+$/;

function resolveSystemExecutableOutsideRepo(
  bareName: string,
  projectRoot: string
): string | null {
  let rootReal = path.resolve(projectRoot);
  try {
    rootReal = fs.realpathSync.native(rootReal);
  } catch {
    // Keep resolved root
  }
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? ['.exe']
      : [''];
  for (const rawDir of dirs) {
    const dir = rawDir.replace(/^"+|"+$/g, '').trim();
    if (!dir || dir === '.') continue;
    let dirReal = path.resolve(dir);
    try {
      dirReal = fs.realpathSync.native(dirReal);
    } catch {
      continue;
    }
    // Never resolve executables from inside the repository (blocks CWD / node_modules/.bin hijack)
    if (isContainedInRoot(dirReal, rootReal)) continue;
    for (const ext of exts) {
      const candidate = path.join(dirReal, bareName.endsWith(ext) ? bareName : `${bareName}${ext}`);
      try {
        const st = fs.statSync(candidate);
        if (st.isFile()) return candidate;
      } catch {
        // Not in this PATH dir
      }
    }
  }
  return null;
}

/**
 * Strictly parses & authorizes single-file targeted `--red --test <cmd>` invocations WITHOUT
 * requiring `--trust` ONLY for built-in zero-config runners (`node --test <files>` and
 * `python[3] [-B] -m unittest <files>`), returning an explicit `{ exe, args }` tuple to run
 * with `shell: false` so cmd.exe `%VAR%` expansion, CWD hijacking, and untrusted repo configs
 * (`vitest.config.*`, `conftest.py`, `.\evil\pytest.cmd`) are 100% impossible.
 */
export function parseSafeTargetedRedCommand(
  projectRoot: string,
  command: string
): { exe: string; args: string[] } | null {
  const trimmed = command.trim();
  if (!trimmed || RED_SHELL_METACHAR_RE.test(trimmed)) return null;
  const rawTokens = tokenizeCommandLine(trimmed);
  if (rawTokens.length < 3 || rawTokens.some((t) => t.unclosedQuote)) return null;

  const tokens: string[] = [];
  for (const tok of rawTokens) {
    const val = unwrapStrictQuotedValue(tok.raw);
    if (!val) return null;
    tokens.push(val);
  }

  for (const tok of tokens.slice(1)) {
    const flagKey = tok.includes('=') ? tok.slice(0, tok.indexOf('=')) : tok;
    if (RED_EVAL_FLAG_RE.test(flagKey)) return null;
  }

  const rawExe = tokens[0]!;
  let resolvedExe: string | null = null;
  let runnerKind: 'node' | 'python-unittest' | null = null;
  let argStartIdx = -1;

  // Match exact process.execPath or bare `node` (never relative/arbitrary paths!)
  const hasPathSep = rawExe.includes('/') || rawExe.includes('\\') || rawExe.includes(':');
  const isCurrentNodeExe = (() => {
    try {
      const a = fs.realpathSync.native(path.resolve(rawExe));
      const b = fs.realpathSync.native(path.resolve(process.execPath));
      return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
    } catch {
      return false;
    }
  })();

  if (isCurrentNodeExe || (!hasPathSep && /^(?:node|node\.exe)$/i.test(rawExe))) {
    if (tokens[1] === '--test') {
      resolvedExe = process.execPath;
      runnerKind = 'node';
      argStartIdx = 2;
    }
  } else if (!hasPathSep && /^(?:python|python3|py)(?:\.exe)?$/i.test(rawExe)) {
    let idx = 1;
    if (tokens[idx] === '-B') idx++;
    if (tokens[idx] === '-m' && tokens[idx + 1] === 'unittest') {
      const bare = rawExe.toLowerCase().replace(/\.exe$/, '');
      resolvedExe = resolveSystemExecutableOutsideRepo(bare, projectRoot);
      runnerKind = 'python-unittest';
      argStartIdx = idx + 2;
    }
  }

  if (!resolvedExe || !runnerKind || argStartIdx === -1 || argStartIdx >= tokens.length) return null;

  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  let verifiedFileCount = 0;
  for (let i = argStartIdx; i < tokens.length; i++) {
    const arg = tokens[i]!;
    if (arg.startsWith('-')) {
      if (runnerKind === 'python-unittest') {
        if (
          arg === '-v' ||
          arg === '-q' ||
          arg === '--verbose' ||
          arg === '-f' ||
          arg === '--failfast'
        ) {
          continue;
        }
        return null;
      }
      if (arg.startsWith('--test-name-pattern=')) {
        const pat = arg.slice('--test-name-pattern='.length);
        if (!pat || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) return null;
        continue;
      }
      return null;
    }

    if (verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) {
      verifiedFileCount++;
      continue;
    }
    if (
      runnerKind === 'python-unittest' &&
      resolvePythonUnittestDottedTestFile(projectRoot, canonicalRoot, arg) !== null
    ) {
      verifiedFileCount++;
      continue;
    }
    return null;
  }

  if (verifiedFileCount === 0) return null;
  return { exe: resolvedExe, args: tokens.slice(1) };
}

const SAFE_RUST_OR_TEST_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_:-]{0,120}$/;

function verifyInRepoNonSymlinkTestFile(
  projectRoot: string,
  canonicalRoot: string,
  rawArg: string
): boolean {
  if (!rawArg || path.isAbsolute(rawArg) || /^[A-Za-z]:/.test(rawArg)) return false;
  const norm = path.posix.normalize(toPosixPath(rawArg).replace(/\\/g, '/')).replace(/^\.\//, '');
  if (!norm || norm === '.' || norm === '..' || norm.startsWith('../') || !isTestSourcePath(norm)) {
    return false;
  }
  const parts = norm.split('/');
  // Verify every parent directory segment is a real non-symlink directory inside canonicalRoot
  // (blocks in-repo symlink/junction `tests/ -> src/` pointing at non-test production files!)
  let curDir = path.resolve(projectRoot);
  for (let i = 0; i < parts.length - 1; i++) {
    curDir = path.join(curDir, parts[i]!);
    if (!isContainedInRoot(curDir, projectRoot)) return false;
    try {
      const dirLst = fs.lstatSync(curDir);
      if (dirLst.isSymbolicLink() || !dirLst.isDirectory()) return false;
      if (!isContainedInRoot(fs.realpathSync.native(curDir), canonicalRoot)) return false;
    } catch {
      return false;
    }
  }
  const abs = path.resolve(projectRoot, ...parts);
  if (!isContainedInRoot(abs, projectRoot)) return false;
  try {
    const lst = fs.lstatSync(abs);
    if (lst.isSymbolicLink() || !lst.isFile()) return false;
    const realAbs = fs.realpathSync.native(abs);
    if (!isContainedInRoot(realAbs, canonicalRoot)) return false;
    const canonicalRel = toPosixPath(path.relative(canonicalRoot, realAbs));
    return Boolean(canonicalRel && !canonicalRel.startsWith('..') && isTestSourcePath(canonicalRel));
  } catch {
    return false;
  }
}

function parseStrictArgvTokens(command: string): string[] | null {
  const trimmed = command.trim();
  if (!trimmed || RED_SHELL_METACHAR_RE.test(trimmed)) return null;
  const rawTokens = tokenizeCommandLine(trimmed);
  if (rawTokens.length === 0 || rawTokens.some((t) => t.unclosedQuote)) return null;
  const tokens: string[] = [];
  for (const tok of rawTokens) {
    const val = unwrapStrictQuotedValue(tok.raw);
    if (!val || RED_SHELL_METACHAR_RE.test(val)) return null;
    tokens.push(val);
  }
  return tokens;
}

/**
 * Authorizes a strict, shell-free single-file or single-target `--red --test <scopedCmd>`
 * specialization ONLY when `trustedConfigTestCmd` is ALREADY verified as trusted in the
 * machine trust store. Returns an explicit `{ exe, args }` tuple executed via `shell: false`
 * (resolving Vitest directly to `node <node_modules/vitest/vitest.mjs> run ...` so Windows
 * never spawns `npx.cmd` via a shell!).
 */
export function parseTrustedBaseRedSpecialization(
  projectRoot: string,
  scopedCmd: string,
  trustedConfigTestCmd: string
): { exe: string; args: string[] } | null {
  const scopedTokens = parseStrictArgvTokens(scopedCmd);
  const baseTokens = parseStrictArgvTokens(trustedConfigTestCmd);
  if (!scopedTokens || !baseTokens || scopedTokens.length <= baseTokens.length) {
    // Special case: `go test ./...` -> `go test ./pkg/foo` has equal length
    if (
      !scopedTokens ||
      !baseTokens ||
      !(baseTokens[0] === 'go' && baseTokens[1] === 'test' && scopedTokens.length >= 3)
    ) {
      return null;
    }
  }

  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  const baseHead = baseTokens.map((t) => t.toLowerCase());
  const scopedHead = scopedTokens.map((t) => t.toLowerCase());

  // Reject any path separator on executable token (prevents `.\evil\pytest` / arbitrary binary swaps)
  const rawExe = scopedTokens[0]!;
  if (rawExe.includes('/') || rawExe.includes('\\') || rawExe.includes(':')) {
    return null;
  }

  // 1. Vitest (`npx vitest run` or `vitest run`) -> run vitest.mjs directly via process.execPath (`shell: false`!)
  const isBaseNpxVitest =
    baseHead.length === 3 && baseHead[0] === 'npx' && baseHead[1] === 'vitest' && baseHead[2] === 'run';
  const isBaseVitest =
    baseHead.length === 2 && baseHead[0] === 'vitest' && baseHead[1] === 'run';
  if (
    (isBaseNpxVitest &&
      scopedHead[0] === 'npx' &&
      scopedHead[1] === 'vitest' &&
      scopedHead[2] === 'run') ||
    (isBaseVitest && scopedHead[0] === 'vitest' && scopedHead[1] === 'run')
  ) {
    const appended = scopedTokens.slice(baseTokens.length);
    if (appended.length === 0) return null;
    let fileCount = 0;
    for (let i = 0; i < appended.length; i++) {
      const arg = appended[i]!;
      if (arg === '-t' && i + 1 < appended.length) {
        if (!SAFE_TEST_NAME_PATTERN_RE.test(appended[i + 1]!)) return null;
        i++;
        continue;
      }
      if (arg.startsWith('--testNamePattern=')) {
        const pat = arg.slice('--testNamePattern='.length);
        if (!pat || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) return null;
        continue;
      }
      if (arg.startsWith('-')) return null; // Reject --config, --root, --setupFiles, etc.
      if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) return null;
      fileCount++;
    }
    if (fileCount === 0) return null;
    // Resolve `node_modules/vitest/vitest.mjs` from projectRoot, or (in a Git Monorepo) hoisted up to gitCtx.repoRoot.
    // Strictly requires realpath containment within `boundaryRoot` AND sibling `package.json` `name === "vitest"`,
    // blocking out-of-repo symlinks, `/repo-evil` sibling prefixes, and forged non-vitest packages.
    const gitCtx = resolveGitProjectContext(projectRoot);
    let boundaryRoot = canonicalRoot;
    if (gitCtx.isGit) {
      try {
        const canonicalRepoRoot = fs.realpathSync.native(path.resolve(gitCtx.repoRoot));
        if (isContainedInRoot(canonicalRoot, canonicalRepoRoot)) {
          boundaryRoot = canonicalRepoRoot;
        }
      } catch {
        // Keep canonicalRoot boundary on error
      }
    }

    const sameDirOs = (a: string, b: string): boolean =>
      process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

    let searchDir = canonicalRoot;
    for (let depth = 0; depth < 32; depth++) {
      if (!isContainedInRoot(searchDir, boundaryRoot)) break;

      // Fail closed if `node_modules` or `node_modules/vitest` at this level is a symlink/junction
      // pointing outside `boundaryRoot` or dangling (never skip past a malicious/dangling local symlink!)
      const nmDir = path.join(searchDir, 'node_modules');
      let nmLst: fs.Stats | null = null;
      try {
        nmLst = fs.lstatSync(nmDir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return null;
      }
      if (nmLst) {
        if (nmLst.isSymbolicLink()) {
          try {
            const nmReal = fs.realpathSync.native(nmDir);
            if (!isContainedInRoot(nmReal, boundaryRoot)) return null;
          } catch {
            return null; // Dangling symlink -> fail closed!
          }
        } else if (!nmLst.isDirectory()) {
          return null;
        }
      }

      if (nmLst) {
        const vitestDir = path.join(nmDir, 'vitest');
        let vdLst: fs.Stats | null = null;
        try {
          vdLst = fs.lstatSync(vitestDir);
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return null;
        }
        if (vdLst) {
          if (vdLst.isSymbolicLink()) {
            try {
              const vdReal = fs.realpathSync.native(vitestDir);
              if (!isContainedInRoot(vdReal, boundaryRoot)) return null;
            } catch {
              return null; // Dangling symlink -> fail closed!
            }
          } else if (!vdLst.isDirectory()) {
            return null;
          }
        }

        if (vdLst) {
          const vitestEntry = path.join(vitestDir, 'vitest.mjs');
          let entryLstatPresent = false;
          try {
            fs.lstatSync(vitestEntry);
            entryLstatPresent = true;
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return null;
          }
          if (entryLstatPresent) {
            try {
              const st = fs.statSync(vitestEntry);
              if (!st.isFile()) return null;
              const vitestReal = fs.realpathSync.native(vitestEntry);
              if (!isContainedInRoot(vitestReal, boundaryRoot)) return null;

              const pkgJsonPath = path.join(path.dirname(vitestReal), 'package.json');
              let pkgLstatPresent = false;
              try {
                fs.lstatSync(pkgJsonPath);
                pkgLstatPresent = true;
              } catch (err) {
                if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return null;
              }
              if (pkgLstatPresent) {
                const pkgSt = fs.statSync(pkgJsonPath);
                if (!pkgSt.isFile()) return null;
                const pkgReal = fs.realpathSync.native(pkgJsonPath);
                if (!isContainedInRoot(pkgReal, boundaryRoot)) return null;
                const pkg = JSON.parse(fs.readFileSync(pkgReal, 'utf8')) as { name?: unknown };
                if (pkg.name !== 'vitest') return null;
              } else if (depth > 0) {
                return null;
              }
              return { exe: process.execPath, args: [vitestReal, 'run', ...appended] };
            } catch {
              return null;
            }
          }
        }
      }

      if (sameDirOs(searchDir, boundaryRoot)) break;
      const parent = path.dirname(searchDir);
      if (parent === searchDir) break;
      searchDir = parent;
    }
    return null;
  }

  // 2. Cargo (`cargo test`) -> `cargo test --test <ident> [-- --exact <ident> | --nocapture]`
  if (
    baseHead.length >= 2 &&
    baseHead[0] === 'cargo' &&
    baseHead[1] === 'test' &&
    scopedHead.length > baseTokens.length &&
    baseTokens.every((tok, idx) => scopedTokens[idx] === tok)
  ) {
    const appended = scopedTokens.slice(baseTokens.length);
    let targetCount = 0;
    let seenDoubleDash = baseTokens.includes('--');
    for (let i = 0; i < appended.length; i++) {
      const arg = appended[i]!;
      if (arg === '--') {
        if (seenDoubleDash) return null;
        seenDoubleDash = true;
        continue;
      }
      if (!seenDoubleDash) {
        if (arg === '--test' && i + 1 < appended.length) {
          const targetName = appended[i + 1]!;
          if (!SAFE_RUST_OR_TEST_IDENT_RE.test(targetName)) return null;
          const rsSingle = path.join(projectRoot, 'tests', `${targetName}.rs`);
          const rsDir = path.join(projectRoot, 'tests', targetName, 'main.rs');
          const checkFileInRepo = (p: string): boolean => {
            try {
              const lst = fs.lstatSync(p);
              if (lst.isSymbolicLink() || !lst.isFile()) return false;
              return isContainedInRoot(fs.realpathSync.native(p), canonicalRoot);
            } catch {
              return false;
            }
          };
          if (!checkFileInRepo(rsSingle) && !checkFileInRepo(rsDir)) return null;
          targetCount++;
          i++;
          continue;
        }
        if (arg === '--lib' || arg === '--bins') {
          targetCount++;
          continue;
        }
        if (!arg.startsWith('-') && SAFE_RUST_OR_TEST_IDENT_RE.test(arg)) {
          targetCount++;
          continue;
        }
        return null; // Reject --manifest-path, --target-dir, --features, etc.
      } else {
        if (arg === '--exact' || arg === '--nocapture') continue;
        if (!arg.startsWith('-') && SAFE_RUST_OR_TEST_IDENT_RE.test(arg)) {
          if (baseTokens.includes('--')) targetCount++;
          continue;
        }
        return null;
      }
    }
    if (targetCount === 0) return null;
    const cargoExe = resolveSystemExecutableOutsideRepo('cargo', projectRoot);
    if (!cargoExe) return null;
    return { exe: cargoExe, args: scopedTokens.slice(1) };
  }

  // 3. Pytest (`pytest` or `python[3] [-B] -m pytest`) -> exact base prefix + verified in-repo test file(s)
  const isBasePytest =
    (baseHead.length === 1 && baseHead[0] === 'pytest') ||
    (/^(?:python|python3|py)(?:\.exe)?$/i.test(baseTokens[0]!) &&
      ((baseTokens[1] === '-m' && baseTokens[2] === 'pytest' && baseTokens.length === 3) ||
        (baseTokens[1] === '-B' &&
          baseTokens[2] === '-m' &&
          baseTokens[3] === 'pytest' &&
          baseTokens.length === 4)));
  if (
    isBasePytest &&
    scopedTokens.length > baseTokens.length &&
    baseTokens.every((tok, idx) => scopedTokens[idx] === tok)
  ) {
    const appended = scopedTokens.slice(baseTokens.length);
    let fileCount = 0;
    for (let i = 0; i < appended.length; i++) {
      const arg = appended[i]!;
      if (arg === '-v' || arg === '-q' || arg === '-x') continue;
      if (arg === '-k' && i + 1 < appended.length) {
        if (!SAFE_TEST_NAME_PATTERN_RE.test(appended[i + 1]!)) return null;
        i++;
        continue;
      }
      if (arg.startsWith('-')) return null; // Reject -c, -o, --rootdir, --confcutdir, etc.
      const filePart = arg.includes('::') ? arg.slice(0, arg.indexOf('::')) : arg;
      const nodePart = arg.includes('::') ? arg.slice(arg.indexOf('::') + 2) : '';
      if (nodePart && !/^[A-Za-z0-9_:.[\]-]+$/.test(nodePart)) return null;
      if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, filePart)) return null;
      fileCount++;
    }
    if (fileCount === 0) return null;
    const bare = rawExe.toLowerCase().replace(/\.exe$/, '');
    const exe = resolveSystemExecutableOutsideRepo(bare, projectRoot);
    if (!exe) return null;
    return { exe, args: scopedTokens.slice(1) };
  }

  // 4. Go (`go test ./...`) -> `go test . | ./... | ./<in-repo-pkg>[/...] [-v] [-run <safeIdent>]`
  if (
    baseHead.length >= 2 &&
    baseHead[0] === 'go' &&
    baseHead[1] === 'test' &&
    scopedHead[0] === 'go' &&
    scopedHead[1] === 'test'
  ) {
    const appended = scopedTokens.slice(2);
    let pkgCount = 0;
    for (let i = 0; i < appended.length; i++) {
      const arg = appended[i]!;
      if (arg === '-v') continue;
      if (arg === '-run' && i + 1 < appended.length) {
        if (!SAFE_TEST_NAME_PATTERN_RE.test(appended[i + 1]!)) return null;
        i++;
        continue;
      }
      if (arg.startsWith('-')) return null; // Reject -exec, -toolexec, -modfile, etc.
      if (arg === '.' || arg === './...') {
        pkgCount++;
        continue;
      }
      if (!arg.startsWith('./')) return null;
      // Strip valid trailing `/...` wildcard BEFORE checking for `..` traversal!
      const withoutWildcard = arg.endsWith('/...') ? arg.slice(0, -4) : arg;
      const dirPart = withoutWildcard.replace(/^\.\//, '');
      if (!dirPart || dirPart.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
        return null;
      }
      // Verify every segment under projectRoot is non-symlink & stays strictly inside canonicalRoot
      let curDir = path.resolve(projectRoot);
      for (const seg of dirPart.split('/')) {
        curDir = path.join(curDir, seg);
        try {
          const lst = fs.lstatSync(curDir);
          if (lst.isSymbolicLink() || !lst.isDirectory()) return null;
          if (!isContainedInRoot(fs.realpathSync.native(curDir), canonicalRoot)) return null;
        } catch {
          return null;
        }
      }
      pkgCount++;
    }
    if (pkgCount === 0) return null;
    const goExe = resolveSystemExecutableOutsideRepo('go', projectRoot);
    if (!goExe) return null;
    return { exe: goExe, args: scopedTokens.slice(1) };
  }

  return null;
}

export function isSafeTargetedRedTestCommand(projectRoot: string, command: string): boolean {
  return parseSafeTargetedRedCommand(projectRoot, command) !== null;
}

/**
 * Diagnostics helper ONLY (never authorizes execution): returns `true` strictly when
 * `scopedCmd` is a syntactically safe, shell-metacharacter-free, allowed-flag-only Vitest
 * specialization of already-trusted `trustedConfigTestCmd` whose ONLY reason for failing
 * `parseTrustedBaseRedSpecialization` is an external/dangling symlink/junction on
 * `node_modules`, `node_modules/vitest`, or the resolved vitest entry/bin target outside
 * the Git repository boundary (`boundaryRoot`).
 */
export function isExternalVitestNodeModulesBlocked(
  projectRoot: string,
  scopedCmd: string,
  trustedConfigTestCmd: string
): boolean {
  if (parseTrustedBaseRedSpecialization(projectRoot, scopedCmd, trustedConfigTestCmd) !== null) {
    return false;
  }
  const scopedTokens = parseStrictArgvTokens(scopedCmd);
  const baseTokens = parseStrictArgvTokens(trustedConfigTestCmd);
  if (!scopedTokens || !baseTokens || scopedTokens.length <= baseTokens.length) return false;
  const rawExe = scopedTokens[0]!;
  if (rawExe.includes('/') || rawExe.includes('\\') || rawExe.includes(':')) return false;

  const baseHead = baseTokens.map((t) => t.toLowerCase());
  const scopedHead = scopedTokens.map((t) => t.toLowerCase());
  const isBaseNpxVitest =
    baseHead.length === 3 && baseHead[0] === 'npx' && baseHead[1] === 'vitest' && baseHead[2] === 'run';
  const isBaseVitest =
    baseHead.length === 2 && baseHead[0] === 'vitest' && baseHead[1] === 'run';
  const matchesVitestBase =
    (isBaseNpxVitest && scopedHead[0] === 'npx' && scopedHead[1] === 'vitest' && scopedHead[2] === 'run') ||
    (isBaseVitest && scopedHead[0] === 'vitest' && scopedHead[1] === 'run');
  if (!matchesVitestBase) return false;

  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  const appended = scopedTokens.slice(baseTokens.length);
  if (appended.length === 0) return false;
  let fileCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    if (arg === '-t' && i + 1 < appended.length) {
      if (!SAFE_TEST_NAME_PATTERN_RE.test(appended[i + 1]!)) return false;
      i++;
      continue;
    }
    if (arg.startsWith('--testNamePattern=')) {
      const pat = arg.slice('--testNamePattern='.length);
      if (!pat || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) return false;
      continue;
    }
    if (arg.startsWith('-')) return false;
    if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) return false;
    fileCount++;
  }
  if (fileCount === 0) return false;

  const gitCtx = resolveGitProjectContext(projectRoot);
  let boundaryRoot = canonicalRoot;
  if (gitCtx.isGit) {
    try {
      const canonicalRepoRoot = fs.realpathSync.native(path.resolve(gitCtx.repoRoot));
      if (isContainedInRoot(canonicalRoot, canonicalRepoRoot)) {
        boundaryRoot = canonicalRepoRoot;
      }
    } catch {
      // Keep canonicalRoot boundary
    }
  }
  const sameDirOs = (a: string, b: string): boolean =>
    process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  const isOutsideOrDanglingSymlink = (p: string): boolean => {
    try {
      const lst = fs.lstatSync(p);
      if (lst.isSymbolicLink()) {
        try {
          return !isContainedInRoot(fs.realpathSync.native(p), boundaryRoot);
        } catch {
          return true;
        }
      }
      const real = fs.realpathSync.native(p);
      return !isContainedInRoot(real, boundaryRoot);
    } catch {
      return false;
    }
  };

  let searchDir = canonicalRoot;
  for (let depth = 0; depth < 32; depth++) {
    if (!isContainedInRoot(searchDir, boundaryRoot)) break;
    const nmDir = path.join(searchDir, 'node_modules');
    if (fs.existsSync(nmDir) || (() => { try { fs.lstatSync(nmDir); return true; } catch { return false; } })()) {
      if (isOutsideOrDanglingSymlink(nmDir)) return true;
      const vitestDir = path.join(nmDir, 'vitest');
      if (fs.existsSync(vitestDir) || (() => { try { fs.lstatSync(vitestDir); return true; } catch { return false; } })()) {
        if (isOutsideOrDanglingSymlink(vitestDir)) return true;
        const vitestEntry = path.join(vitestDir, 'vitest.mjs');
        if (isOutsideOrDanglingSymlink(vitestEntry)) return true;
        const pkgPath = path.join(vitestDir, 'package.json');
        if (fs.existsSync(pkgPath)) {
          try {
            const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
              bin?: string | Record<string, string>;
            };
            const binRel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.vitest;
            if (typeof binRel === 'string' && binRel.trim()) {
              const binAbs = path.resolve(vitestDir, binRel);
              if (isOutsideOrDanglingSymlink(binAbs)) return true;
              if (isOutsideOrDanglingSymlink(path.dirname(binAbs))) return true;
            }
          } catch {
            // Ignore malformed package.json
          }
        }
      }
    }
    if (sameDirOs(searchDir, boundaryRoot)) break;
    const parent = path.dirname(searchDir);
    if (parent === searchDir) break;
    searchDir = parent;
  }
  return false;
}

function stripFileUrlPrefixStrict(spec: string): { pathStr: string; hasQueryOrHash: boolean } | null {
  if (!/^file:\/\//i.test(spec)) {
    const hasQueryOrHash = spec.includes('?') || spec.includes('#');
    return { pathStr: spec, hasQueryOrHash };
  }
  try {
    const u = new URL(spec);
    const hasQueryOrHash = Boolean(u.search || u.hash);
    let p = decodeURIComponent(u.pathname);
    if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(p)) {
      p = p.slice(1);
    }
    return { pathStr: p, hasQueryOrHash };
  } catch {
    return null;
  }
}

interface EsmStaticImportBinding {
  testRelPath: string;
  specifier: string;
  exportName: string;
  resolvedAbsPath: string | null;
}

function extractBindingIdentifiersFromPattern(pattern: string): Set<string> {
  const names = new Set<string>();
  const trimmed = pattern.trim();
  if (!trimmed) return names;
  if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
    names.add(trimmed);
    return names;
  }
  // Recursively parse object `{ key: binding, shorthand }` and array `[a, ...rest]` patterns
  const inner =
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
      ? trimmed.slice(1, -1)
      : trimmed;
  const isObject = trimmed.startsWith('{') && trimmed.endsWith('}');
  // Split on top-level commas
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (c === '{' || c === '[' || c === '(') depth++;
    else if (c === '}' || c === ']' || c === ')') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(inner.slice(start));

  for (const rawPart of parts) {
    let part = rawPart.trim();
    if (!part) continue;
    if (part.startsWith('...')) part = part.slice(3).trim();
    // Strip top-level default initializer `= expr`
    let eqDepth = 0;
    let eqIdx = -1;
    for (let i = 0; i < part.length; i++) {
      const c = part[i]!;
      if (c === '{' || c === '[' || c === '(') eqDepth++;
      else if (c === '}' || c === ']' || c === ')') eqDepth--;
      else if (c === '=' && eqDepth === 0) {
        eqIdx = i;
        break;
      }
    }
    if (eqIdx !== -1) part = part.slice(0, eqIdx).trim();
    if (!part) continue;

    if (isObject) {
      // Find top-level `:` separating property key from bound pattern
      let colDepth = 0;
      let colIdx = -1;
      for (let i = 0; i < part.length; i++) {
        const c = part[i]!;
        if (c === '{' || c === '[' || c === '(') colDepth++;
        else if (c === '}' || c === ']' || c === ')') colDepth--;
        else if (c === ':' && colDepth === 0) {
          colIdx = i;
          break;
        }
      }
      const target = colIdx !== -1 ? part.slice(colIdx + 1).trim() : part;
      for (const id of extractBindingIdentifiersFromPattern(target)) names.add(id);
    } else {
      for (const id of extractBindingIdentifiersFromPattern(part)) names.add(id);
    }
  }
  return names;
}

function extractExportedVarDeclNames(codeOnly: string): Set<string> {
  const names = new Set<string>();
  const re = /\bexport\s+(?:declare\s+)?(?:const|let|var)\s+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(codeOnly)) !== null) {
    let i = m.index + m[0].length;
    const len = codeOnly.length;
    // Walk comma-separated declarators until statement terminates (`;` or unbracketed newline after complete initializer)
    while (i < len) {
      while (i < len && /\s/.test(codeOnly[i]!)) i++;
      if (i >= len || codeOnly[i] === ';') break;
      // Read binding pattern (identifier, `{ ... }`, or `[ ... ]`)
      const patStart = i;
      if (codeOnly[i] === '{' || codeOnly[i] === '[') {
        const openCh = codeOnly[i]!;
        const closeCh = openCh === '{' ? '}' : ']';
        let d = 0;
        while (i < len) {
          if (codeOnly[i] === openCh) d++;
          else if (codeOnly[i] === closeCh) {
            d--;
            if (d === 0) {
              i++;
              break;
            }
          }
          i++;
        }
      } else {
        while (i < len && /[A-Za-z0-9_$]/.test(codeOnly[i]!)) i++;
      }
      const pat = codeOnly.slice(patStart, i).trim();
      for (const id of extractBindingIdentifiersFromPattern(pat)) names.add(id);

      // Advance past optional `: Type` and `= initializer` until top-level `,` or `;`
      let depth = 0;
      let sawComma = false;
      while (i < len) {
        const c = codeOnly[i]!;
        if (c === '{' || c === '[' || c === '(') {
          depth++;
        } else if (c === '}' || c === ']' || c === ')') {
          if (depth > 0) depth--;
        } else if (depth === 0) {
          if (c === ';') {
            i++;
            break;
          }
          if (c === ',') {
            sawComma = true;
            i++;
            break;
          }
        }
        i++;
      }
      if (!sawComma) break;
    }
  }
  return names;
}

function moduleFileAlreadyProvidesExport(
  absFilePath: string,
  exportName: string,
  canonicalRoot: string,
  visited = new Set<string>(),
  depth = 0
): boolean {
  if (depth > 8) return false;
  const visitKey = normalizeRepoKey(canonicalRealPath(absFilePath));
  if (visited.has(visitKey)) return false;
  visited.add(visitKey);

  let raw: string;
  try {
    const lst = fs.lstatSync(absFilePath);
    if (lst.isSymbolicLink() || !lst.isFile()) return false;
    const real = fs.realpathSync.native(absFilePath);
    if (!isContainedInRoot(real, canonicalRoot)) return false;
    raw = fs.readFileSync(real, 'utf8');
  } catch {
    return false;
  }

  const commentStripped = stripCommentsPreservingLiterals(raw.replace(/\r\n/g, '\n'), 'c-family');
  const codeOnly = stripStringsForAssertionScan(commentStripped, 'c-family');
  if (exportName === 'default') {
    if (/\bexport\s+default\b/.test(codeOnly)) return true;
    if (/\bexport\s*\{[^}]*\bas\s+default\b/.test(codeOnly)) return true;
    return false;
  }
  const escaped = exportName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // 1. Direct declarations: `export [async] function foo`, `export class foo`, `export enum foo`
  if (
    new RegExp(
      `\\bexport\\s+(?:declare\\s+)?(?:(?:async\\s+)?function\\s*\\*?\\s+|(?:abstract\\s+)?class\\s+|enum\\s+)${escaped}\\b`
    ).test(codeOnly)
  ) {
    return true;
  }
  // 2. Variable declarations (single, multi-variable comma list, and arbitrarily nested object/array destructuring!)
  if (extractExportedVarDeclNames(codeOnly).has(exportName)) {
    return true;
  }
  // 3. Namespace re-export: `export * as ns from '...'`
  if (new RegExp(`\\bexport\\s+\\*\\s+as\\s+${escaped}\\s+from\\b`).test(codeOnly)) {
    return true;
  }
  // 4. Export list: `export { foo }`, `export { bar as foo }`, `export { foo } from '...'`
  const exportListRe = /\bexport\s*\{([^}]+)\}/g;
  let em: RegExpExecArray | null;
  while ((em = exportListRe.exec(codeOnly)) !== null) {
    for (const part of em[1]!.split(',')) {
      const cleaned = part.trim().replace(/^type\s+/, '');
      if (!cleaned) continue;
      const asMatch = cleaned.match(/\bas\s+([A-Za-z_$][\w$]*)$/);
      const exported = asMatch ? asMatch[1] : cleaned.match(/^([A-Za-z_$][\w$]*)$/)?.[1];
      if (exported === exportName) return true;
    }
  }
  // 5. Wildcard barrel re-export: `export * from './impl.mjs'` (follows relative in-repo targets safely)
  const noTemplates = stripJsTemplateLiteralBodies(commentStripped);
  const starReexportRe = /\bexport\s+\*\s+from\s+(['"])([^'"]+)\1/g;
  let sm: RegExpExecArray | null;
  while ((sm = starReexportRe.exec(noTemplates)) !== null) {
    const spec = sm[2]!;
    if (!spec.startsWith('./') && !spec.startsWith('../')) continue;
    const nextAbs = path.resolve(path.dirname(absFilePath), spec);
    if (moduleFileAlreadyProvidesExport(nextAbs, exportName, canonicalRoot, visited, depth + 1)) {
      return true;
    }
  }
  return false;
}

function collectEsmStaticImportBindings(
  projectRoot: string,
  testFiles: readonly RedTestFileSnapshot[]
): EsmStaticImportBinding[] {
  const bindings: EsmStaticImportBinding[] = [];
  for (const tf of testFiles) {
    const testDir = path.dirname(path.resolve(projectRoot, ...tf.relPath.split('/')));
    for (const stmt of tf.importStatements ?? []) {
      const fromMatch = stmt.match(/\bfrom\s+(['"])([^'"]+)\1\s*$/);
      if (!fromMatch) continue;
      const specifier = fromMatch[2]!;
      // Only relative in-repo module specifiers are valid targets for TDD missing-export RED
      // (blocks `node:path`, bare npm packages, and arbitrary non-relative spoofs).
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue;
      const resolvedAbsPath = canonicalRealPath(path.resolve(testDir, specifier));

      // 1. Named import or static re-export: `import { a, b as c } from '...'` / `export { a } from '...'`
      const esNamed = stmt.match(/^(?:import|export)\s+(?:type\s+)?\{([^}]+)\}\s+from\b/);
      if (esNamed) {
        if (/^(?:import|export)\s+type\s+\{/.test(stmt)) continue;
        for (const rawPart of esNamed[1]!.split(',')) {
          const cleaned = rawPart.trim();
          if (!cleaned || /^type\s+/.test(cleaned)) continue;
          const origMatch = cleaned.match(/^(?:(['"])([^'"]+)\1|([A-Za-z_$][\w$]*))(?:\s+as\s+[A-Za-z_$][\w$]*)?$/);
          const origName = origMatch?.[2] ?? origMatch?.[3];
          if (origName) {
            bindings.push({ testRelPath: tf.relPath, specifier, exportName: origName, resolvedAbsPath });
          }
        }
        continue;
      }

      // 2. Default + namespace: `import Def, * as ns from '...'`
      const esDefaultAndStar = stmt.match(
        /^import\s+(?!type\s+)([A-Za-z_$][\w$]*)\s*,\s*\*\s+as\s+[A-Za-z_$][\w$]*\s+from\b/
      );
      if (esDefaultAndStar) {
        bindings.push({ testRelPath: tf.relPath, specifier, exportName: 'default', resolvedAbsPath });
        continue;
      }

      // 3. Default [and optional named]: `import Def from '...'` / `import Def, { a as x } from '...'`
      const esDefaultAndNamed = stmt.match(
        /^import\s+(?!type\s+)([A-Za-z_$][\w$]*)\s*(?:,\s*\{([^}]+)\})?\s+from\b/
      );
      if (esDefaultAndNamed) {
        bindings.push({ testRelPath: tf.relPath, specifier, exportName: 'default', resolvedAbsPath });
        if (esDefaultAndNamed[2]) {
          for (const rawPart of esDefaultAndNamed[2].split(',')) {
            const cleaned = rawPart.trim();
            if (!cleaned || /^type\s+/.test(cleaned)) continue;
            const origMatch = cleaned.match(/^(?:(['"])([^'"]+)\1|([A-Za-z_$][\w$]*))(?:\s+as\s+[A-Za-z_$][\w$]*)?$/);
            const origName = origMatch?.[2] ?? origMatch?.[3];
            if (origName) {
              bindings.push({ testRelPath: tf.relPath, specifier, exportName: origName, resolvedAbsPath });
            }
          }
        }
      }
    }
  }
  return bindings;
}

function matchesAnyStaticEsmImportBinding(
  projectRoot: string,
  bindings: readonly EsmStaticImportBinding[],
  reported: MissingEsmExportMatch
): boolean {
  const canonicalRoot = canonicalRealPath(projectRoot);
  const repSpecRaw = reported.moduleSpecifier.trim();
  const parsedRep = stripFileUrlPrefixStrict(repSpecRaw);
  if (!parsedRep) return false;
  const repSpecPath = parsedRep.pathStr;
  const isRepAbs = path.isAbsolute(repSpecPath) || /^[A-Za-z]:[\\/]/.test(repSpecPath);
  const repAbsKey = isRepAbs ? normalizeRepoKey(canonicalRealPath(repSpecPath)) : null;

  for (const b of bindings) {
    if (b.exportName !== reported.exportName) continue;
    if (!b.resolvedAbsPath) continue;

    // Enforce URL query/hash parity (blocks `file:///.../slug.mjs?evil=1` when import has no `?evil=1`)
    const bindHasQueryOrHash = b.specifier.includes('?') || b.specifier.includes('#');
    if (parsedRep.hasQueryOrHash && !bindHasQueryOrHash) continue;

    // Enforce strict in-repo containment & non-symlink regular file on target module
    if (!isContainedInRoot(b.resolvedAbsPath, canonicalRoot)) continue;
    try {
      const st = fs.lstatSync(b.resolvedAbsPath);
      if (st.isSymbolicLink() || !st.isFile()) continue;
    } catch {
      continue;
    }

    // Specifier matching: exact string OR resolved canonical path match
    let specMatches = b.specifier === repSpecRaw;
    if (!specMatches) {
      const bindKey = normalizeRepoKey(b.resolvedAbsPath);
      if (repAbsKey && bindKey === repAbsKey) {
        specMatches = true;
      } else if (repSpecPath.startsWith('./') || repSpecPath.startsWith('../')) {
        const testDir = path.dirname(path.resolve(projectRoot, ...b.testRelPath.split('/')));
        const repFromTestKey = normalizeRepoKey(canonicalRealPath(path.resolve(testDir, repSpecPath)));
        if (bindKey === repFromTestKey) {
          specMatches = true;
        }
      }
    }
    if (!specMatches) continue;

    // Anti-spoof verification: if the on-disk target module ALREADY provides `exportName`,
    // Node/Bun could NOT have thrown a real missing-export SyntaxError (console spoof)!
    if (moduleFileAlreadyProvidesExport(b.resolvedAbsPath, reported.exportName, canonicalRoot)) {
      continue;
    }

    return true;
  }
  return false;
}

export function findRegisteredSliceWorktreeMatchForRed(
  projectRoot: string,
  changeId: string
): { slice: string; branch: string } | null {
  return findRegisteredSliceWorktreeMatch(projectRoot, changeId);
}

export async function recordRedReceipt(
  projectRoot: string,
  changeId: string,
  options: {
    testCommand?: string;
    timeoutMs?: number;
    safeDirectExec?: { exe: string; args: string[] };
  } = {}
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
    const importMeta = extractImportMetadata(content);
    const blocks = extractTestBlocks(content);
    const redBlockIds = new Set(blocks.map((b) => b.id));
    testFiles.push({
      relPath: rel,
      sha256: sha256(content),
      assertionCount: countAssertionsInTestContent(content),
      blocks,
      importStatements: importMeta.importStatements,
      importedIdentifiers: importMeta.importedIdentifiers,
      outsideSkeleton: computeOutsideSkeleton(content, redBlockIds)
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
  const run = await runRedCommand(cmd, projectRoot, options.timeoutMs ?? 60_000, options.safeDirectExec);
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

  // Cross-verify ESM missing-export SyntaxErrors against actual static import bindings
  // (restricted to explicitly targeted test file(s) when present in `cmd` to prevent cross-file
  // borrowing across unrelated dirty test files, checking original exported name, in-repo relative
  // specifier match, URL query parity, and verifying target module does NOT already export the symbol).
  if (classification.missingEsmExports && classification.missingEsmExports.length > 0) {
    const explicitCmdTests = extractExplicitTestFilesFromCommand(projectRoot, cmd);
    const scopedTestFiles =
      explicitCmdTests.length > 0
        ? testFiles.filter((tf) => explicitCmdTests.includes(tf.relPath))
        : testFiles;
    const validBindings = collectEsmStaticImportBindings(projectRoot, scopedTestFiles);
    for (const reported of classification.missingEsmExports) {
      if (!matchesAnyStaticEsmImportBinding(projectRoot, validBindings, reported)) {
        throw new SpecRuleError(
          'RED_RECEIPT_INVALID',
          `RED_RECEIPT_INVALID: Reported ESM missing export "${reported.exportName}" from "${reported.moduleSpecifier}" does not match any unexported in-repo static import binding in target test file(s).`
        );
      }
    }
  }

  const now = new Date().toISOString();
  const tail = run.output
    .trim()
    .split(/\r?\n/)
    .slice(-15)
    .join('\n');

  const meta = readChangeMetadata(changeDir, changeId);
  const receipt: RedReceipt = {
    version: 1,
    changeId,
    recordedAt: now,
    command: cmd,
    exitCode: run.exitCode,
    quality: classification.quality,
    classificationReason: classification.reason,
    prodFingerprintAtRed,
    ...(meta.baseSha ? { baseShaAtRed: meta.baseSha } : {}),
    failedCount: classification.failedCount,
    outputTail: tail || '(no output)',
    testFiles
  };

  writeFileAtomically(
    path.join(changeDir, RED_RECEIPT_FILE),
    `${JSON.stringify(receipt, null, 2)}\n`
  );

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

    // Additive edits & benign formatting/comment tweaks are allowed ONLY if:
    // 1. All RED import statements remain intact and outside-block skeleton is strictly conserved
    //    (blocks `if (false)`/`describe.skip` wrappers, `@unittest.skip` decorators, `before` hooks,
    //    multiline import swaps, destructuring shadowing, and top-level rebinding);
    // 2. Duplicate RED block IDs are rejected (no Map overwrite!) and every recorded RED test block
    //    is conserved verbatim or via strict token-boundary append-only extension.
    const currentBlocks = extractTestBlocks(currentContent);
    const currentById = new Map<string, TestBlockSnapshot[]>();
    for (const b of currentBlocks) {
      const list = currentById.get(b.id) ?? [];
      list.push(b);
      currentById.set(b.id, list);
    }
    const origById = new Map<string, TestBlockSnapshot[]>();
    for (const b of snap.blocks) {
      const list = origById.get(b.id) ?? [];
      list.push(b);
      origById.set(b.id, list);
    }
    const currentAssertions = countAssertionsInTestContent(currentContent);

    let fileTampered = false;
    if (currentAssertions < snap.assertionCount) {
      fileTampered = true;
      droppedBlocks.push(
        `${snap.relPath} (assertions dropped ${snap.assertionCount} -> ${currentAssertions})`
      );
    }

    const redBlockIds = new Set(snap.blocks.map((b) => b.id));
    const newBenignJavaTestIds = new Set<string>();
    for (const nowBlock of currentBlocks) {
      if (
        !redBlockIds.has(nowBlock.id) &&
        nowBlock.blockKind === 'c-family' &&
        /^test_[A-Za-z0-9_]+$/.test(nowBlock.id)
      ) {
        const blockCodeOnly = stripStringsForAssertionScan(nowBlock.normalizedBody, 'c-family');
        if (
          !DISALLOWED_NEW_TEST_BLOCK_RE.test(blockCodeOnly) &&
          !DISALLOWED_JAVA_NEW_TEST_RE.test(blockCodeOnly)
        ) {
          newBenignJavaTestIds.add(nowBlock.id);
        }
      }
    }
    const protectedIds = new Set<string>([
      ...(snap.importedIdentifiers ?? []),
      ...extractReferencedIdentifiersFromBlocks(snap.blocks, snap.outsideSkeleton),
      'assert',
      'expect',
      'test',
      'it'
    ]);
    if (snap.outsideSkeleton !== undefined) {
      const nowOutsideSkeleton = computeOutsideSkeleton(currentContent, redBlockIds, {
        ignoreNewSafeImports: {
          origImports: new Set(snap.importStatements ?? []),
          protectedIds,
          newBenignJavaTestIds
        }
      });
      if (nowOutsideSkeleton !== snap.outsideSkeleton) {
        fileTampered = true;
        droppedBlocks.push(
          `${snap.relPath} (outside-block structure, wrapper, decorator, or import altered)`
        );
      }
    }

    // Guard against newly added test blocks poisoning shared imported/assertion/static-field state
    const outerProtectedIds = new Set<string>([
      ...(snap.importedIdentifiers ?? []),
      ...extractReferencedIdentifiersFromBlocks([], snap.outsideSkeleton)
    ]);
    for (const nowBlock of currentBlocks) {
      if (redBlockIds.has(nowBlock.id)) continue;
      const blockStyle: 'c-family' | 'python' = nowBlock.blockKind === 'python' ? 'python' : 'c-family';
      const blockCodeOnly = stripStringsForAssertionScan(nowBlock.normalizedBody, blockStyle);
      if (DISALLOWED_NEW_TEST_BLOCK_RE.test(blockCodeOnly)) {
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (disallowed state/assertion mutation in added test)`);
        continue;
      }
      // Multi-hop property/subscript assignment (`OBJ.box.val = 1`, `NESTED[0][1] = 2`, `SHARED[0] //= 2`)
      const propAssignRe =
        /\b([A-Za-z_$][\w$]*)(?:\s*(?:\.[A-Za-z_$][\w$]*|\[[^\]]*\]))+\s*(?:(?:\*\*|\/\/|<<|>>|[+\-*/%&|^@])?=(?!=)|\+\+|--)/g;
      let pm: RegExpExecArray | null;
      let mutatedProtected = false;
      while ((pm = propAssignRe.exec(blockCodeOnly)) !== null) {
        if (protectedIds.has(pm[1]!)) {
          fileTampered = true;
          mutatedProtected = true;
          droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates protected symbol "${pm[1]}")`);
          break;
        }
      }
      if (mutatedProtected) continue;
      if (blockStyle === 'python') {
        // Use `normalizedLines` (preserving statement newlines!) and fold explicit `\` continuations.
        const pyCode = (
          nowBlock.normalizedLines
            ? stripStringsForAssertionScan(nowBlock.normalizedLines.join('\n'), 'python')
            : blockCodeOnly
        ).replace(/\\\r?\n/g, ' ');

        // 0. Block in-place mutable container methods (`SHARED.clear()`, `CONFIG.update(...)`, `OBJ.box.append(...)`)
        //    and `del SHARED[0]` / `del OBJ.attr` on any protected outer symbol
        const pyContainerMutRe =
          /\b([A-Za-z_][\w$]*)(?:\s*(?:\.[A-Za-z_][\w$]*|\[[^\]]*\]))*\s*\.\s*(?:append|extend|insert|pop|remove|clear|sort|reverse|update|setdefault|popitem|add|discard|difference_update|intersection_update|symmetric_difference_update)\s*\(/g;
        let cm: RegExpExecArray | null;
        while ((cm = pyContainerMutRe.exec(pyCode)) !== null) {
          if (protectedIds.has(cm[1]!)) {
            fileTampered = true;
            mutatedProtected = true;
            droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates protected container "${cm[1]}")`);
            break;
          }
        }
        if (mutatedProtected) continue;

        const pyDelPropRe = /\bdel\s+(?:[(*\s]*)([A-Za-z_][\w$]*)(?:\s*(?:\.[A-Za-z_][\w$]*|\[[^\]]*\]))+/g;
        let dm: RegExpExecArray | null;
        while ((dm = pyDelPropRe.exec(pyCode)) !== null) {
          if (protectedIds.has(dm[1]!)) {
            fileTampered = true;
            mutatedProtected = true;
            droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates protected symbol "${dm[1]}")`);
            break;
          }
        }
        if (mutatedProtected) continue;

        // In Python, bare assignments inside a `def` test block create strictly local bindings
        // UNLESS the symbol is explicitly declared `global` or `nonlocal` in that block.
        const declaredOuter = new Set<string>();
        for (const gm of pyCode.matchAll(
          /(?:^|[;:\n])[ \t]*(?:global|nonlocal)[ \t]+([A-Za-z_][\w]*(?:[ \t]*,[ \t]*[A-Za-z_][\w]*)*)/g
        )) {
          for (const sym of gm[1]!.split(',')) {
            const trimmed = sym.trim();
            if (trimmed && outerProtectedIds.has(trimmed)) declaredOuter.add(trimmed);
          }
        }
        if (declaredOuter.size > 0) {
          // 1. Walrus `sym := ...` at any nesting depth
          for (const wm of pyCode.matchAll(/\b([A-Za-z_][\w]*)\s*:=/g)) {
            if (declaredOuter.has(wm[1]!)) {
              fileTampered = true;
              mutatedProtected = true;
              droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates outer static/shared symbol "${wm[1]}")`);
              break;
            }
          }
          // Helper: extract bare target identifiers from a Python assignment/unpacking target expression
          // (handles `(SECRET, y)`, `[SECRET, y]`, `*SECRET, y`, ignoring dotted `.attr` and subscript `[idx]`).
          const findDeclaredTargetInLhs = (lhsExpr: string): string | null => {
            const cleaned = lhsExpr.replace(/\.[A-Za-z_][\w]*/g, ' ').replace(/\[[^\]]*\]/g, (m) => {
              // Keep list-unpacking `[a, b]` while dropping subscript `arr[i]`
              return /^\[/.test(m) ? m : ' ';
            });
            // Strip subscript `ident[...]` ONLY when preceded by an identifier (preserves `[SECRET, y]`)
            let noSubscripts = '';
            let i = 0;
            while (i < lhsExpr.length) {
              const ch = lhsExpr[i]!;
              if (ch === '[' && i > 0 && /[\w)\]]/.test(lhsExpr[i - 1]!)) {
                let d = 1;
                i++;
                while (i < lhsExpr.length && d > 0) {
                  if (lhsExpr[i] === '[') d++;
                  else if (lhsExpr[i] === ']') d--;
                  i++;
                }
                continue;
              }
              noSubscripts += ch;
              i++;
            }
            const bareOnly = noSubscripts.replace(/\.[A-Za-z_][\w]*/g, ' ');
            void cleaned;
            for (const tm of bareOnly.matchAll(/\b([A-Za-z_][\w]*)\b/g)) {
              if (declaredOuter.has(tm[1]!)) return tm[1]!;
            }
            return null;
          };

          // 2. Statement-level split at depth 0, PRESERVING full statement text (including `()`/`[]` for unpacking!)
          if (!mutatedProtected) {
            const checkPythonStmt = (stmt: string): string | null => {
              const s = stmt.trim();
              if (!s) return null;

              // Find ALL depth-0 assignment operators (`=`, `+=`, `//=`, `**=`, `<<=`, `>>=`, `@=`, etc., not `==`/`!=`/`<=`/`>=`/`:=`)
              // Handles chained assignments (`_ = SECRET = "x"`) AND tuple/list/starred unpacking (`(SECRET, _) = ...`, `[SECRET, y] = ...`, `*SECRET, y = ...`)
              let d = 0;
              let segStart = 0;
              for (let k = 0; k < s.length; k++) {
                const c = s[k]!;
                if (c === '(' || c === '[' || c === '{') { d++; continue; }
                if (c === ')' || c === ']' || c === '}') { if (d > 0) d--; continue; }
                if (d === 0 && c === '=') {
                  const prev = k > 0 ? s[k - 1]! : '';
                  const next = k + 1 < s.length ? s[k + 1]! : '';
                  if (next === '=' || prev === '!' || prev === '<' || prev === '>' || prev === ':') {
                    // Check `<<=` / `>>=` compound assignment where prev === '<' or '>' and s[k-2] === prev
                    const isShiftAssign =
                      (prev === '<' || prev === '>') && k >= 2 && s[k - 2] === prev && next !== '=';
                    if (!isShiftAssign) continue;
                  }
                  const lhs = s.slice(segStart, k).replace(/(?:\*\*|\/\/|<<|>>|[+\-*/%&|^@])\s*$/, '').trim();
                  const hit = findDeclaredTargetInLhs(lhs);
                  if (hit) return hit;
                  segStart = k + 1;
                }
              }

              const delM = s.match(/^del\s+(.+)$/);
              if (delM) {
                const hit = findDeclaredTargetInLhs(delM[1]!);
                if (hit) return hit;
              }
              const forM = s.match(/^(?:async\s+)?for\s+([\s\S]+?)\s+in\b/);
              if (forM) {
                const hit = findDeclaredTargetInLhs(forM[1]!);
                if (hit) return hit;
              }
              for (const asM of s.matchAll(/\bas\s+([A-Za-z_(*[][\w\s,*()[\]]*)/g)) {
                const hit = findDeclaredTargetInLhs(asM[1]!);
                if (hit) return hit;
              }
              return null;
            };

            let depth = 0;
            let stmtBuf = '';
            for (let ci = 0; ci <= pyCode.length; ci++) {
              const ch = ci < pyCode.length ? pyCode[ci]! : '\n';
              if (ch === '(' || ch === '[' || ch === '{') {
                depth++;
                stmtBuf += ch;
                continue;
              }
              if (ch === ')' || ch === ']' || ch === '}') {
                if (depth > 0) depth--;
                stmtBuf += ch;
                continue;
              }
              if (depth === 0) {
                const isColonSplit = ch === ':' && pyCode[ci + 1] !== '=';
                if (ch === '\n' || ch === ';' || isColonSplit) {
                  const hit = checkPythonStmt(stmtBuf);
                  if (hit) {
                    fileTampered = true;
                    mutatedProtected = true;
                    droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates outer static/shared symbol "${hit}")`);
                    break;
                  }
                  stmtBuf = '';
                  continue;
                }
              }
              stmtBuf += ch;
            }
          }
        }
        if (mutatedProtected) continue;
      } else {
        // Bare assignment / compound assignment / increment against outer-scope static/module fields
        const bareAssignRe =
          /(?:^|[;{}()\n]\s*)([A-Za-z_$][\w$]*)\s*(?:[+\-*/%&|^]?=(?!=)|\+\+|--)/g;
        let bm: RegExpExecArray | null;
        while ((bm = bareAssignRe.exec(blockCodeOnly)) !== null) {
          if (outerProtectedIds.has(bm[1]!)) {
            fileTampered = true;
            mutatedProtected = true;
            droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates outer static/shared symbol "${bm[1]}")`);
            break;
          }
        }
        if (mutatedProtected) continue;
        const prefixIncRe = /(?:\+\+|--)\s*([A-Za-z_$][\w$]*)/g;
        let im: RegExpExecArray | null;
        while ((im = prefixIncRe.exec(blockCodeOnly)) !== null) {
          if (outerProtectedIds.has(im[1]!)) {
            fileTampered = true;
            droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates outer static/shared symbol "${im[1]}")`);
            break;
          }
        }
      }
    }

    if (snap.importStatements && snap.importStatements.length > 0) {
      const currentImportMeta = extractImportMetadata(currentContent);
      const currentImportSet = new Set(currentImportMeta.importStatements);
      for (const imp of snap.importStatements) {
        if (!currentImportSet.has(imp)) {
          fileTampered = true;
          droppedBlocks.push(`${snap.relPath} (import modified/removed: ${imp.slice(0, 60)})`);
          break;
        }
      }
      const shadowViolation = hasTopLevelShadowingOrRebinding(
        currentContent,
        snap.importedIdentifiers ?? [],
        snap.importStatements
      );
      if (shadowViolation) {
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath} (${shadowViolation})`);
      }
    }

    for (const [blockId, origList] of origById.entries()) {
      const nowList = currentById.get(blockId) ?? [];
      if (nowList.length !== origList.length) {
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath}::${blockId} (block count ${origList.length} -> ${nowList.length})`);
        continue;
      }
      for (let idx = 0; idx < origList.length; idx++) {
        const origBlock = origList[idx]!;
        const nowBlock = nowList[idx]!;
        if (nowBlock.normalizedBody === origBlock.normalizedBody) {
          continue;
        }
        if (!isStrictAppendOnlyBlockConserved(origBlock, nowBlock)) {
          fileTampered = true;
          droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
          continue;
        }
        const origTokens = origBlock.assertionTokens ?? extractAssertionTokens(origBlock.normalizedBody);
        const nowTokens = nowBlock.assertionTokens ?? extractAssertionTokens(nowBlock.normalizedBody);
        if (origTokens.length > 0) {
          const nowPool = [...nowTokens];
          let missing = false;
          for (const tok of origTokens) {
            const pos = nowPool.indexOf(tok);
            if (pos === -1) {
              missing = true;
              break;
            }
            nowPool.splice(pos, 1);
          }
          if (missing) {
            fileTampered = true;
            droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
          }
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

export const verifyRedReceiptConservation = verifyRedReceiptAtGreen;
