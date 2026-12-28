import {
  detectLexOptions,
  findMatchingBraceEnd,
  findMatchingParenEnd,
  stripCommentsPreservingLiterals,
  type LexOptions
} from '../lexer.js';
import { canPrecedeRegexLiteralAt, findRegexLiteralEnd } from '../lexer-helpers.js';

export interface AssertionScanOptions {
  extraAssertionPatterns?: readonly string[];
  filePath?: string;
}

function resolveLexOpts(filePath?: string): LexOptions {
  return filePath ? detectLexOptions(filePath) : {};
}

export function normalizeBlockBody(
  raw: string,
  style: 'c-family' | 'python' = 'c-family',
  filePath?: string
): string {
  const stripped = stripCommentsPreservingLiterals(
    raw.replace(/\r\n/g, '\n'),
    style,
    resolveLexOpts(filePath)
  );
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
 * text blocks `"""..."""`/`'''...'''`, C# 11+ raw strings `""""...""""`, and single/double/template
 * strings) while preserving line counts 1:1 (and exact offsets when `preserveLength=true`).
 */
export function stripStringsForAssertionScan(
  code: string,
  style: 'c-family' | 'python' = 'c-family',
  preserveLength = false,
  options: LexOptions = {},
  templateDepth = 0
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
    // Java/Python triple-quoted text blocks & C# 11+ multi-quote raw strings (`"""..."""`, `""""...""""`)
    if (
      (ch === '"' &&
        code.slice(i, i + 3) === '"""' &&
        !(style === 'c-family' && i > 0 && code[i - 1] === '@')) ||
      (style === 'python' && ch === "'" && code.slice(i, i + 3) === "'''")
    ) {
      let qCount = 3;
      if (ch === '"' && style === 'c-family') {
        while (i + qCount < n && code[i + qCount] === '"') qCount++;
      }
      const delim = ch.repeat(qCount);
      if (style === 'c-family' && (qCount >= 4 || options.isCSharp)) {
        const closePos = code.indexOf(delim, i + qCount);
        if (closePos !== -1 || options.isCSharp) {
          let end = closePos === -1 ? n : closePos + qCount;
          if (closePos !== -1) {
            while (end < n && code[end] === '"') end++;
          }
          pushMasked(i, end, '""');
          i = end;
          continue;
        }
      }
      let j = i + 3;
      while (j < n) {
        if (code[j] === '\\' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (code.slice(j, j + 3) === ch.repeat(3)) {
          j += 3;
          break;
        }
        j++;
      }
      pushMasked(i, j, ch + ch);
      i = j;
      continue;
    }
    // JS/TS regex literals (`/pattern/flags`): skip so odd quotes/backticks inside `/['"`]/`
    // or `/``[^`]*`[^`]*``/` never open unclosed strings and swallow subsequent assertions.
    if (
      style === 'c-family' &&
      ch === '/' &&
      code[i + 1] !== '/' &&
      code[i + 1] !== '*' &&
      !options.isRust &&
      !options.goRawBackticks &&
      !options.isCSharp &&
      canPrecedeRegexLiteralAt(code, i)
    ) {
      const regexEnd = findRegexLiteralEnd(code, i);
      if (regexEnd !== -1) {
        pushMasked(i, regexEnd + 1, '/r/');
        i = regexEnd + 1;
        continue;
      }
    }
    // Standard single / double / template / Go raw backtick strings
    if (ch === '"' || ch === "'" || (style === 'c-family' && ch === '`')) {
      if (style === 'c-family' && ch === "'") {
        const endQuote = findSameLineSingleQuoteEndForStrip(code, i);
        if (endQuote === -1) {
          out.push(ch);
          i++;
          continue;
        }
        const prevCh = i > 0 ? code[i - 1]! : '';
        const afterEnd = code[endQuote + 1] ?? '';
        const startsLikeLifetime =
          /[A-Za-z_]/.test(code[i + 1] ?? '') && /[&<,:+(\s\[]/.test(prevCh);
        if (startsLikeLifetime && /[A-Za-z_]/.test(afterEnd)) {
          out.push(ch);
          i++;
          continue;
        }
        pushMasked(i, endQuote + 1, "''");
        i = endQuote + 1;
        continue;
      }
      if (ch === '`' && options.goRawBackticks) {
        const closePos = code.indexOf('`', i + 1);
        const end = closePos === -1 ? n : closePos + 1;
        pushMasked(i, end, '``');
        i = end;
        continue;
      }
      if (ch === '`') {
        let segStart = i;
        let j = i + 1;
        while (j < n) {
          if (code[j] === '\\' && j + 1 < n) {
            j += 2;
            continue;
          }
          if (code[j] === '$' && code[j + 1] === '{' && templateDepth < 16) {
            pushMasked(segStart, j, '``');
            const exprEnd = findMatchingBraceEnd(code, j + 1, options);
            const closed = exprEnd > j + 1 && exprEnd <= n && code[exprEnd - 1] === '}';
            const innerEnd = closed ? exprEnd - 1 : exprEnd === -1 ? n : exprEnd;
            out.push('${');
            out.push(
              stripStringsForAssertionScan(
                code.slice(j + 2, innerEnd),
                'c-family',
                preserveLength,
                options,
                templateDepth + 1
              )
            );
            if (closed) out.push('}');
            j = exprEnd === -1 ? n : exprEnd;
            segStart = j;
            continue;
          }
          if (code[j] === '`') {
            j++;
            break;
          }
          j++;
        }
        pushMasked(segStart, j, '``');
        i = j;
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
        if (code[j] === '\n') {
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
  '(?:(?:^|[:;{}])\\s*assert(?:\\s+(?![},;:=)\\]]|(?:from|as)\\b)|\\()|(?<!\\.\\s*)(?<![.\\w$])expect(?:\\.(?:assertions|hasAssertions|soft|poll|unreachable|extend))?\\s*\\(|\\bself\\.assert\\w*\\s*\\(|(?<!\\.\\s*)(?<![.\\w$])assert(?:\\.\\w+)?\\s*\\(|(?<!\\.\\s*)(?<![.\\w$])(?:assertEquals|assertNotEquals|assertTrue|assertFalse|assertNull|assertNotNull|assertSame|assertNotSame|assertArrayEquals|assertIterableEquals|assertLinesMatch|assertThrows(?:[A-Z]\\w*)?|assertDoesNotThrow|assertAll|assertTimeout(?:Preemptively)?|assertThat)\\s*\\(|(?<!\\.\\s*)(?<![.\\w$])verify\\s*\\((?:[^();]|(?:\\([^()]*\\)))+\\)\\s*\\.\\s*[A-Za-z_]\\w*\\s*\\(|(?<!\\.\\s*)(?<![.\\w$])verify(?:NoInteractions|NoMoreInteractions)\\s*\\(|\\bMockito\\.verify(?:NoInteractions|NoMoreInteractions)?\\s*\\(|\\.Should\\s*\\(\\s*\\)\\s*\\.\\w+|\\bthrow\\s+new\\s+(?:java\\.lang\\.)?AssertionError\\s*\\(|\\b(?:debug_)?assert(?:_eq|_ne)?!\\s*\\(|\\bt\\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\\s*\\(|\\b(?:require|assert)\\.\\w+\\s*\\(|\\bpytest\\.raises\\s*\\(|\\b(?:EXPECT|ASSERT|TEST_ASSERT|REQUIRE|CHECK)(?:_\\w+)?\\s*\\(|\\b(?:Assert|Assertions)\\.\\w+\\s*\\()';

const MULTI_LANG_ASSERT_COUNT_RE = new RegExp(SHARED_MULTI_LANG_ASSERT_PATTERN_SOURCE, 'gm');

const MAX_EXTRA_PATTERNS = 32;
const MAX_EXTRA_PATTERN_LEN = 200;

/**
 * Rejects obvious ReDoS patterns (nested quantifiers or overlapping quantified alternation)
 * and compiles safe user-supplied `verification.extraAssertionPatterns`.
 */
export function isSafeExtraAssertionPattern(pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > MAX_EXTRA_PATTERN_LEN) return false;
  if (/\\[1-9]/.test(trimmed)) return false;
  // Detect nested quantifiers `(a+)+`, quantified alternation `(a|aa)+`, and >5 unbounded quantifiers
  const groupStack: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [];
  let unboundedQuantifiers = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[') {
      while (i + 1 < trimmed.length) {
        i++;
        if (trimmed[i] === '\\') {
          i++;
          continue;
        }
        if (trimmed[i] === ']') break;
      }
      continue;
    }
    if (ch === '(') {
      groupStack.push({ hasQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === '|' && groupStack.length > 0) {
      groupStack[groupStack.length - 1]!.hasAlternation = true;
      continue;
    }
    if (ch === '+' || ch === '*' || (ch === '{' && /^\{\d*,?\d*\}/.test(trimmed.slice(i)))) {
      const isUnboundedBrace = ch === '{' && /^\{\d*,\s*\}/.test(trimmed.slice(i));
      if (ch === '+' || ch === '*' || isUnboundedBrace) {
        unboundedQuantifiers++;
        if (unboundedQuantifiers > 3) return false;
      }
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1]!.hasQuantifier = true;
      }
      const qEnd = ch === '{' ? trimmed.indexOf('}', i) : i;
      const nextCh = qEnd >= 0 ? trimmed[qEnd + 1] : '';
      if (nextCh === '+' || nextCh === '*' || nextCh === '{') return false;
      continue;
    }
    if (ch === ')') {
      const top = groupStack.pop();
      const hadRisk = Boolean(top?.hasQuantifier || top?.hasAlternation);
      const after = trimmed[i + 1] ?? '';
      const hasOuterQuantifier =
        after === '+' ||
        after === '*' ||
        (after === '{' && /^\{\d*,?\d*\}/.test(trimmed.slice(i + 1)));
      if (hadRisk && hasOuterQuantifier) {
        return false;
      }
      if (groupStack.length > 0) {
        if (top?.hasQuantifier) groupStack[groupStack.length - 1]!.hasQuantifier = true;
        if (top?.hasAlternation) groupStack[groupStack.length - 1]!.hasAlternation = true;
      }
    }
  }
  return true;
}

export function compileExtraAssertionRegexes(patterns?: readonly string[]): RegExp[] {
  if (!patterns || patterns.length === 0) return [];
  const compiled: RegExp[] = [];
  for (const raw of patterns.slice(0, MAX_EXTRA_PATTERNS)) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!isSafeExtraAssertionPattern(trimmed)) continue;
    try {
      const re = new RegExp(trimmed, 'gm');
      // Reject empty-string matching patterns that could spin or match every position
      if (re.test('')) continue;
      re.lastIndex = 0;
      compiled.push(re);
    } catch {
      // Silently ignore invalid user regex
    }
  }
  return compiled;
}

function consumeBalancedChain(code: string, startPos: number, lexOpts: LexOptions): number {
  let cursor = startPos;
  const len = code.length;
  while (cursor < len) {
    let nextWs = cursor;
    let crossedNewline = false;
    while (nextWs < len && /\s/.test(code[nextWs]!)) {
      if (code[nextWs] === '\n') crossedNewline = true;
      nextWs++;
    }
    // Chained property / method access (`.not.toBe(...)`, `.Should().Throw<E>()`, `?.foo()`)
    const dotMatch = code
      .slice(nextWs)
      .match(/^(?:\?\.|\.)\s*[A-Za-z_$][\w$]*(?:\s*<[^>;\n]+>)?/);
    if (dotMatch) {
      cursor = nextWs + dotMatch[0].length;
      let callWs = cursor;
      while (callWs < len && /\s/.test(code[callWs]!)) callWs++;
      if (code[callWs] === '(') {
        const pEnd = findMatchingParenEnd(code, callWs, lexOpts);
        if (pEnd !== -1) cursor = pEnd;
      }
      continue;
    }
    // Direct curried call on the same line (e.g. `expect.extend(...)`)
    if (!crossedNewline && code[nextWs] === '(') {
      const pEnd = findMatchingParenEnd(code, nextWs, lexOpts);
      if (pEnd !== -1) {
        cursor = pEnd;
        continue;
      }
    }
    break;
  }
  return cursor;
}

function findPythonStatementEnd(code: string, startIdx: number): number {
  const len = code.length;
  let depth = 0;
  let i = startIdx;
  while (i < len) {
    const ch = code[i]!;
    if (ch === '\\' && code[i + 1] === '\n') {
      i += 2;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === '\n' && depth === 0) return i;
    i++;
  }
  return len;
}

/**
 * Extracts normalized assertion statement tokens from a test block body (comment/whitespace
 * stripped, full balanced multiline parentheses & chained matchers preserved) so benign
 * formatting tweaks stay stable while deleted or weakened multiline assertions are caught.
 */
export function extractAssertionTokens(
  rawBlock: string,
  style: 'c-family' | 'python' = 'c-family',
  options: AssertionScanOptions = {}
): string[] {
  const lexOpts = resolveLexOpts(options.filePath);
  const commentStripped = stripCommentsPreservingLiterals(
    rawBlock.replace(/\r\n/g, '\n'),
    style,
    lexOpts
  );
  const stringMasked = stripStringsForAssertionScan(commentStripped, style, true, lexOpts);

  const regexes: RegExp[] = [
    new RegExp(SHARED_MULTI_LANG_ASSERT_PATTERN_SOURCE, 'gm'),
    ...compileExtraAssertionRegexes(options.extraAssertionPatterns)
  ];

  const hits: Array<{ start: number; end: number }> = [];
  for (const re of regexes) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(stringMasked)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      hits.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);

  const tokens: string[] = [];
  let coveredUntil = 0;

  for (const hit of hits) {
    if (hit.start < coveredUntil) continue;
    let stmtStart = hit.start;
    const matchSlice = stringMasked.slice(hit.start, hit.end);

    // Trim leading `:`, `;`, `{`, `}` / whitespace captured by `(?:^|[:;{}])\s*assert`
    while (stmtStart < hit.end && /[\s:;{}]/.test(commentStripped[stmtStart]!)) {
      stmtStart++;
    }
    // Include receiver identifier for FluentAssertions `.Should().X`
    if (commentStripped[stmtStart] === '.') {
      let back = stmtStart - 1;
      while (back >= 0 && /[A-Za-z0-9_$.()[\]]/.test(commentStripped[back]!)) back--;
      stmtStart = back + 1;
    }

    let stmtEnd = hit.end;
    if (style === 'python') {
      const openIdx = matchSlice.lastIndexOf('(');
      if (openIdx !== -1 && !/^\s*assert(?:\s+|$)/.test(commentStripped.slice(stmtStart, hit.end))) {
        const parenEnd = findMatchingParenEnd(commentStripped, hit.start + openIdx, lexOpts);
        stmtEnd = parenEnd !== -1 ? consumeBalancedChain(commentStripped, parenEnd, lexOpts) : hit.end;
      } else {
        stmtEnd = findPythonStatementEnd(stringMasked, stmtStart);
      }
    } else {
      const openIdx = matchSlice.lastIndexOf('(');
      if (openIdx !== -1 && commentStripped[hit.end - 1] === '(') {
        const parenEnd = findMatchingParenEnd(commentStripped, hit.end - 1, lexOpts);
        stmtEnd = parenEnd !== -1 ? consumeBalancedChain(commentStripped, parenEnd, lexOpts) : hit.end;
      } else {
        // e.g. `.Should().Be` followed by `(4)` or bare custom pattern
        let afterWs = hit.end;
        while (afterWs < commentStripped.length && /\s/.test(commentStripped[afterWs]!)) afterWs++;
        if (commentStripped[afterWs] === '(') {
          const parenEnd = findMatchingParenEnd(commentStripped, afterWs, lexOpts);
          stmtEnd = parenEnd !== -1 ? consumeBalancedChain(commentStripped, parenEnd, lexOpts) : hit.end;
        } else {
          stmtEnd = consumeBalancedChain(commentStripped, hit.end, lexOpts);
        }
      }
    }

    const token = commentStripped
      .slice(stmtStart, stmtEnd)
      .replace(/\s+/g, ' ')
      .replace(/;$/, '')
      .trim();
    if (token) {
      tokens.push(token);
      coveredUntil = Math.max(coveredUntil, stmtEnd);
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
  const cAndPyCommentStripped = stripStringsForAssertionScan(
    stripCommentsPreservingLiterals(
      noTriple.replace(/^\s*#.*$/gm, ''),
      'c-family'
    ),
    'c-family'
  );
  return /\bself\.assert\w*\s*\(/.test(cAndPyCommentStripped) ? 'python' : 'c-family';
}

export function countAssertionsInTestContent(
  content: string,
  options: AssertionScanOptions = {}
): number {
  const lexOpts = resolveLexOpts(options.filePath);
  const style = options.filePath
    ? detectLexOptions(options.filePath).style
    : detectAssertionScanCommentStyle(content);
  const stripped = stripStringsForAssertionScan(
    stripCommentsPreservingLiterals(content.replace(/\r\n/g, '\n'), style, lexOpts),
    style,
    false,
    lexOpts
  );
  const matches = stripped.match(MULTI_LANG_ASSERT_COUNT_RE);
  let total = matches ? matches.length : 0;
  const extraRegexes = compileExtraAssertionRegexes(options.extraAssertionPatterns);
  for (const re of extraRegexes) {
    re.lastIndex = 0;
    const extraMatches = stripped.match(re);
    if (extraMatches) total += extraMatches.length;
  }
  return total;
}

export function collectHeaderContext(text: string, matchStartIdx: number): string {
  const before = text.slice(0, matchStartIdx);
  const lines = before.split('\n');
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
