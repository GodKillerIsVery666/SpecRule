import { stripCommentsPreservingLiterals } from '../lexer.js';

export function normalizeBlockBody(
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
export function stripStringsForAssertionScan(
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

export function detectAssertionScanCommentStyle(content: string): 'c-family' | 'python' {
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

export function collectHeaderContext(text: string, matchStartIdx: number): string {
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

export function normalizePythonBlockLines(raw: string): string[] {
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
