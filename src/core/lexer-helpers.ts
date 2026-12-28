export type CommentLexStyle = 'c-family' | 'python';

export interface LexOptions {
  /** Enables Rust/Kotlin nested block comments. */
  nestedBlockComments?: boolean;
  /** Treats backtick strings as Go raw literals (no `\` escape, no JS `${...}` interpolation). */
  goRawBackticks?: boolean;
  /** Treats 3+ double-quote raw string literals as C# 11+ raw strings (no `\` escape). */
  isCSharp?: boolean;
}

export interface DetectedLexOptions extends LexOptions {
  style: CommentLexStyle;
  isRust: boolean;
}

export function detectCommentStyle(filePath: string): CommentLexStyle {
  return /\.(?:py|rb|sh|bash|zsh|yaml|yml)$/i.test(filePath) ? 'python' : 'c-family';
}

export function detectLexOptions(filePath: string): DetectedLexOptions {
  const isRust = /\.rs$/i.test(filePath);
  return {
    style: detectCommentStyle(filePath),
    isRust,
    nestedBlockComments: /\.(?:rs|kt|kts)$/i.test(filePath),
    goRawBackticks: /\.go$/i.test(filePath),
    isCSharp: /\.cs$/i.test(filePath)
  };
}

export const JS_REGEX_PREFIX_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
  'yield',
  'await',
  'else',
  'do',
  'export',
  'default'
]);

export const MAX_TEMPLATE_RECURSION = 32;

export function canPrecedeRegexLiteralAt(text: string, endExclusive: number): boolean {
  let k = endExclusive - 1;
  let sawNewline = false;
  while (k >= 0 && /\s/.test(text[k]!)) {
    if (text[k] === '\n') sawNewline = true;
    k--;
  }
  if (k < 0) return true;
  const ch = text[k]!;
  if (ch === '}' && sawNewline) return true;
  if ((ch === '+' || ch === '-') && k > 0 && text[k - 1] === ch) return false;
  if ('([,{;:=!&|?+-*%^~<>'.includes(ch)) return true;
  if (/[A-Za-z0-9_$]/.test(ch)) {
    let s = k;
    while (s > 0 && /[A-Za-z0-9_$]/.test(text[s - 1]!)) s--;
    let beforeIdent = s - 1;
    while (beforeIdent >= 0 && /\s/.test(text[beforeIdent]!)) beforeIdent--;
    if (beforeIdent >= 0 && text[beforeIdent] === '.') return false;
    return JS_REGEX_PREFIX_KEYWORDS.has(text.slice(s, k + 1));
  }
  return false;
}

/**
 * Advances past a single-quoted string/char literal only when closed on the same line,
 * preserving JS/C/C++ `'...'` literals while never mis-lexing Rust lifetimes like `'a` / `'static`.
 */
export function findSameLineSingleQuoteEnd(code: string, startIdx: number): number {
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

export function findRegexLiteralEnd(code: string, slashIdx: number): number {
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
      while (end + 1 < code.length && /[a-z]/i.test(code[end + 1]!)) {
        end++;
      }
      return end;
    }
  }
  return -1;
}

export function skipBlockCommentEnd(code: string, startIdx: number, nested: boolean): number {
  let depth = 1;
  let j = startIdx + 2;
  while (j < code.length) {
    if (nested && code[j] === '/' && code[j + 1] === '*') {
      depth++;
      j += 2;
      continue;
    }
    if (code[j] === '*' && code[j + 1] === '/') {
      depth--;
      j += 2;
      if (depth === 0) return j;
      continue;
    }
    j++;
  }
  return code.length;
}

export function tryMatchRustRawStringEnd(code: string, startIdx: number): number {
  const ch = code[startIdx];
  const isTwoCharPrefix = (ch === 'b' || ch === 'c') && code[startIdx + 1] === 'r';
  if (ch !== 'r' && !isTwoCharPrefix) return -1;
  const prev = startIdx > 0 ? code[startIdx - 1]! : '';
  if (/[A-Za-z0-9_$]/.test(prev)) return -1;
  const rStart = isTwoCharPrefix ? startIdx + 2 : startIdx + 1;
  let hashes = 0;
  while (rStart + hashes < code.length && code[rStart + hashes] === '#') hashes++;
  if (code[rStart + hashes] !== '"') return -1;
  const closing = '"' + '#'.repeat(hashes);
  const closePos = code.indexOf(closing, rStart + hashes + 1);
  return closePos === -1 ? code.length : closePos + closing.length;
}

/**
 * Matches Java/Kotlin `"""..."""` text blocks and C# 11+ raw string literals (`"""..."""`,
 * `""""...""""`, `"""""..."""""`, etc.) without swallowing C# verbatim `@""""` or C `""""`.
 */
export function tryMatchTripleDoubleQuoteEnd(
  code: string,
  startIdx: number,
  isCSharp = false
): number {
  if (code[startIdx] !== '"' || code[startIdx + 1] !== '"' || code[startIdx + 2] !== '"') {
    return -1;
  }
  if (startIdx > 0 && code[startIdx - 1] === '@') return -1;
  let quoteCount = 3;
  while (startIdx + quoteCount < code.length && code[startIdx + quoteCount] === '"') {
    quoteCount++;
  }
  const closing = '"'.repeat(quoteCount);
  if (quoteCount >= 4 || isCSharp) {
    const closePos = code.indexOf(closing, startIdx + quoteCount);
    if (closePos === -1) {
      return isCSharp ? code.length : -1;
    }
    let end = closePos + quoteCount;
    // C# 11+ raw strings may end with >N quotes (e.g. `""""hello"""""` -> content `hello"` + 4 closing quotes)
    while (end < code.length && code[end] === '"') end++;
    return end;
  }
  let j = startIdx + 3;
  while (j < code.length) {
    if (code[j] === '\\' && j + 1 < code.length) {
      j += 2;
      continue;
    }
    if (code.slice(j, j + 3) === '"""') {
      return j + 3;
    }
    j++;
  }
  return code.length;
}

export function findPythonTripleQuoteEnd(code: string, startIdx: number, quote: '"' | "'"): number {
  let j = startIdx + 3;
  while (j < code.length) {
    if (code[j] === '\\' && j + 1 < code.length) {
      j += 2;
      continue;
    }
    if (code[j] === quote && code[j + 1] === quote && code[j + 2] === quote) {
      return j + 3;
    }
    j++;
  }
  return code.length;
}
