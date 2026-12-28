import {
  canPrecedeRegexLiteralAt,
  detectCommentStyle,
  detectLexOptions,
  findPythonTripleQuoteEnd,
  findRegexLiteralEnd,
  findSameLineSingleQuoteEnd,
  JS_REGEX_PREFIX_KEYWORDS,
  MAX_TEMPLATE_RECURSION,
  skipBlockCommentEnd,
  skipBlockCommentEndChecked,
  tryMatchRustRawStringEnd,
  tryMatchRustRawStringEndChecked,
  tryMatchTripleDoubleQuoteEnd,
  tryMatchTripleDoubleQuoteEndChecked,
  type CommentLexStyle,
  type DetectedLexOptions,
  type LexOptions
} from './lexer-helpers.js';

export {
  detectCommentStyle,
  detectLexOptions,
  type CommentLexStyle,
  type DetectedLexOptions,
  type LexOptions
};

function findBacktickLiteralEnd(
  code: string,
  startIdx: number,
  options: LexOptions = {},
  depth = 0
): number {
  if (options.goRawBackticks) {
    const closePos = code.indexOf('`', startIdx + 1);
    return closePos === -1 ? code.length : closePos + 1;
  }
  let j = startIdx + 1;
  while (j < code.length) {
    const ch = code[j]!;
    if (ch === '\\' && j + 1 < code.length) {
      j += 2;
      continue;
    }
    if (ch === '$' && code[j + 1] === '{' && depth < MAX_TEMPLATE_RECURSION) {
      const exprEnd = findMatchingDelimiterEndInternal(code, j + 1, '{', '}', options, depth + 1);
      j = exprEnd === -1 ? code.length : exprEnd;
      continue;
    }
    if (ch === '`') {
      return j + 1;
    }
    j++;
  }
  return code.length;
}

interface StripState {
  unbalanced: boolean;
}

function stripCommentsPreservingLiteralsInternal(
  code: string,
  style: CommentLexStyle = 'c-family',
  options: LexOptions = {},
  depth = 0,
  state?: StripState
): string {
  const len = code.length;
  const nested = Boolean(options.nestedBlockComments);
  const isCSharp = Boolean(options.isCSharp);
  let out = '';

  for (let i = 0; i < len; i++) {
    const ch = code[i]!;
    const next = i + 1 < len ? code[i + 1]! : '';

    if (style === 'python') {
      if (ch === '#') {
        while (i < len && code[i] !== '\n') i++;
        if (i < len && code[i] === '\n') out += '\n';
        continue;
      }
      if ((ch === '"' || ch === "'") && code.slice(i, i + 3) === ch.repeat(3)) {
        const sliceEnd = findPythonTripleQuoteEnd(code, i, ch);
        if (state && (sliceEnd < i + 6 || code.slice(sliceEnd - 3, sliceEnd) !== ch.repeat(3))) {
          state.unbalanced = true;
        }
        out += code.slice(i, sliceEnd);
        i = sliceEnd - 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        let j = i + 1;
        let closed = false;
        while (j < len) {
          if (code[j] === '\\' && j + 1 < len) {
            j += 2;
            continue;
          }
          if (code[j] === quote) {
            j++;
            closed = true;
            break;
          }
          if (code[j] === '\n') break;
          j++;
        }
        if (state && !closed) state.unbalanced = true;
        out += code.slice(i, j);
        i = j - 1;
        continue;
      }
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < len && code[i] !== '\n') i++;
      if (i < len && code[i] === '\n') out += '\n';
      continue;
    }

    if (ch === '/' && next === '*') {
      const { end, closed } = skipBlockCommentEndChecked(code, i, nested);
      if (state && !closed) {
        state.unbalanced = true;
      }
      let sawNewline = false;
      for (let k = i + 2; k < end; k++) {
        if (code[k] === '\n') {
          out += '\n';
          sawNewline = true;
        }
      }
      if (!sawNewline && out.length > 0 && !/\s$/.test(out)) {
        out += ' ';
      }
      i = end - 1;
      continue;
    }

    if (ch === '*' && next === '/') {
      if (state) state.unbalanced = true;
      out += '*/';
      i++;
      continue;
    }

    if (ch === 'r' || ((ch === 'b' || ch === 'c') && next === 'r')) {
      const rawMatch = tryMatchRustRawStringEndChecked(code, i);
      if (rawMatch) {
        if (state && !rawMatch.closed) {
          state.unbalanced = true;
        }
        out += code.slice(i, rawMatch.end);
        i = rawMatch.end - 1;
        continue;
      }
    }

    if (ch === '"' && code[i + 1] === '"' && code[i + 2] === '"') {
      const tbMatch = tryMatchTripleDoubleQuoteEndChecked(code, i, isCSharp);
      if (tbMatch) {
        if (state && !tbMatch.closed) {
          state.unbalanced = true;
        }
        out += code.slice(i, tbMatch.end);
        i = tbMatch.end - 1;
        continue;
      }
    }

    if (ch === '"') {
      const isVerbatim = isCSharp && i > 0 && code[i - 1] === '@';
      let j = i + 1;
      let closed = false;
      while (j < len) {
        if (isVerbatim) {
          if (code[j] === '"' && code[j + 1] === '"') {
            j += 2;
            continue;
          }
          if (code[j] === '"') {
            j++;
            closed = true;
            break;
          }
          j++;
        } else {
          if (code[j] === '\\' && j + 1 < len) {
            j += 2;
            continue;
          }
          if (code[j] === '"') {
            j++;
            closed = true;
            break;
          }
          if (code[j] === '\n') break;
          j++;
        }
      }
      if (state && !closed) state.unbalanced = true;
      out += code.slice(i, j);
      i = j - 1;
      continue;
    }

    if (ch === '`') {
      if (options.goRawBackticks) {
        const end = findBacktickLiteralEnd(code, i, options, depth);
        if (state && (end < i + 2 || code[end - 1] !== '`')) state.unbalanced = true;
        out += code.slice(i, end);
        i = end - 1;
        continue;
      }
      let j = i + 1;
      let closedBacktick = false;
      out += '`';
      while (j < len) {
        const tc = code[j]!;
        if (tc === '\\' && j + 1 < len) {
          out += code.slice(j, j + 2);
          j += 2;
          continue;
        }
        if (tc === '$' && code[j + 1] === '{' && depth < MAX_TEMPLATE_RECURSION) {
          const exprEnd = findMatchingDelimiterEndInternal(code, j + 1, '{', '}', options, depth + 1);
          const closed = exprEnd > j + 1 && exprEnd <= len && code[exprEnd - 1] === '}';
          if (state && !closed) state.unbalanced = true;
          const innerEnd = closed ? exprEnd - 1 : exprEnd === -1 ? len : exprEnd;
          const innerStripped = stripCommentsPreservingLiteralsInternal(
            code.slice(j + 2, innerEnd),
            'c-family',
            options,
            depth + 1,
            state
          );
          out += '${' + innerStripped + (closed ? '}' : '');
          j = exprEnd === -1 ? len : exprEnd;
          continue;
        }
        out += tc;
        j++;
        if (tc === '`') {
          closedBacktick = true;
          break;
        }
      }
      if (state && !closedBacktick) state.unbalanced = true;
      i = j - 1;
      continue;
    }

    if (ch === "'") {
      const end = findSameLineSingleQuoteEnd(code, i);
      if (end !== -1) {
        out += code.slice(i, end + 1);
        i = end;
        continue;
      }
      if (state) {
        const isRustLifetime =
          Boolean(options.isRust) &&
          /^(?:[A-Za-z_][A-Za-z0-9_]*)\b/.test(code.slice(i + 1));
        if (!isRustLifetime) {
          state.unbalanced = true;
        }
      }
    }

    if (ch === '/' && canPrecedeRegexLiteralAt(out, out.length)) {
      const end = findRegexLiteralEnd(code, i);
      if (end !== -1) {
        out += code.slice(i, end + 1);
        i = end;
        continue;
      }
    }

    out += ch;
  }

  return out;
}

/**
 * Zero-dependency lexical comment stripper that preserves string, template, char,
 * triple-quoted, C# 11+ raw string, Rust raw string, Go raw backtick, and JS regex literals.
 */
export function stripCommentsPreservingLiterals(
  code: string,
  style: CommentLexStyle = 'c-family',
  options: LexOptions = {}
): string {
  return stripCommentsPreservingLiteralsInternal(code, style, options, 0);
}

/**
 * Like `stripCommentsPreservingLiterals`, but also reports `safe: false` when the input
 * (e.g. a truncated diff hunk) contains an unclosed block comment, stray block-close token,
 * or unclosed string/template literal so security scanners can fail closed on the raw text.
 */
export function stripCommentsPreservingLiteralsChecked(
  code: string,
  style: CommentLexStyle = 'c-family',
  options: LexOptions = {}
): { text: string; safe: boolean } {
  const state: StripState = { unbalanced: false };
  const text = stripCommentsPreservingLiteralsInternal(code, style, options, 0, state);
  return { text, safe: !state.unbalanced };
}

function findMatchingDelimiterEndInternal(
  code: string,
  openIdx: number,
  openChar: '{' | '(',
  closeChar: '}' | ')',
  options: LexOptions = {},
  templateDepth = 0
): number {
  const len = code.length;
  if (openIdx < 0 || openIdx >= len || code[openIdx] !== openChar) {
    return -1;
  }

  const nested = Boolean(options.nestedBlockComments);
  const isCSharp = Boolean(options.isCSharp);
  let depth = 0;
  let canRegex = true;

  for (let i = openIdx; i < len; i++) {
    const ch = code[i]!;
    const next = i + 1 < len ? code[i + 1]! : '';

    if (ch === '/' && next === '/') {
      while (i < len && code[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i = skipBlockCommentEnd(code, i, nested) - 1;
      continue;
    }
    if (ch === 'r' || ((ch === 'b' || ch === 'c') && next === 'r')) {
      const rawEnd = tryMatchRustRawStringEnd(code, i);
      if (rawEnd !== -1) {
        i = rawEnd - 1;
        canRegex = false;
        continue;
      }
    }
    if (ch === '"' && code[i + 1] === '"' && code[i + 2] === '"') {
      const tbEnd = tryMatchTripleDoubleQuoteEnd(code, i, isCSharp);
      if (tbEnd !== -1) {
        i = tbEnd - 1;
        canRegex = false;
        continue;
      }
    }
    if (ch === '"') {
      const isVerbatim = i > 0 && code[i - 1] === '@';
      i++;
      while (i < len) {
        if (isVerbatim) {
          if (code[i] === '"' && code[i + 1] === '"') {
            i += 2;
            continue;
          }
          if (code[i] === '"') break;
          i++;
        } else {
          if (code[i] === '\\' && i + 1 < len) {
            i += 2;
            continue;
          }
          if (code[i] === '"' || code[i] === '\n') break;
          i++;
        }
      }
      canRegex = false;
      continue;
    }
    if (ch === '`') {
      i = findBacktickLiteralEnd(code, i, options, templateDepth) - 1;
      canRegex = false;
      continue;
    }
    if (ch === "'") {
      const end = findSameLineSingleQuoteEnd(code, i);
      if (end !== -1) {
        i = end;
        canRegex = false;
        continue;
      }
    }
    if (ch === '/' && canRegex) {
      const end = findRegexLiteralEnd(code, i);
      if (end !== -1) {
        i = end;
        canRegex = false;
        continue;
      }
    }

    if (ch === openChar) {
      depth++;
      canRegex = true;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return i + 1;
      }
      canRegex = false;
    } else if (/[A-Za-z_$]/.test(ch)) {
      let endIdent = i + 1;
      while (endIdent < len && /[A-Za-z0-9_$]/.test(code[endIdent]!)) endIdent++;
      let beforeIdent = i - 1;
      while (beforeIdent >= openIdx && /\s/.test(code[beforeIdent]!)) beforeIdent--;
      const isMember = beforeIdent >= openIdx && code[beforeIdent] === '.';
      canRegex = !isMember && JS_REGEX_PREFIX_KEYWORDS.has(code.slice(i, endIdent));
      i = endIdent - 1;
    } else if (!/\s/.test(ch)) {
      if ((ch === '+' || ch === '-') && i > openIdx && code[i - 1] === ch) {
        canRegex = false;
      } else {
        canRegex = '([,{;:=!&|?+-*%^~<>'.includes(ch);
      }
    }
  }

  return len;
}

/**
 * Finds the exclusive end index of a balanced `{...}` or `(...)` block while skipping
 * string/template/raw-string/char/regex literals and line/block comments.
 */
export function findMatchingDelimiterEnd(
  code: string,
  openIdx: number,
  openChar: '{' | '(',
  closeChar: '}' | ')',
  options: LexOptions = {}
): number {
  return findMatchingDelimiterEndInternal(code, openIdx, openChar, closeChar, options, 0);
}

export function findMatchingBraceEnd(
  code: string,
  openBraceIdx: number,
  options: LexOptions = {}
): number {
  return findMatchingDelimiterEnd(code, openBraceIdx, '{', '}', options);
}

export function findMatchingParenEnd(
  code: string,
  openParenIdx: number,
  options: LexOptions = {}
): number {
  return findMatchingDelimiterEnd(code, openParenIdx, '(', ')', options);
}

const RUST_CHAR_LITERAL_RE =
  /^'(?:[^'\\\n]|\\(?:[nrt0'\\"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\}))'/;

/**
 * Strips comments AND replaces string/template/raw-string literal bodies with spaces
 * (preserving newlines 1:1 and never mis-lexing Rust `'a` lifetimes as single-quoted strings).
 */
export function stripCommentsAndStrings(
  code: string,
  style: CommentLexStyle = 'c-family',
  isRust = false,
  options: LexOptions = {}
): string {
  const src = code.replace(/\r\n/g, '\n');
  const len = src.length;
  const effectiveOpts: LexOptions = {
    ...options,
    nestedBlockComments: options.nestedBlockComments ?? isRust
  };
  const nested = Boolean(effectiveOpts.nestedBlockComments);
  const isCSharp = Boolean(effectiveOpts.isCSharp);
  let out = '';

  const appendBlank = (start: number, end: number) => {
    for (let k = start; k < end; k++) {
      out += src[k] === '\n' ? '\n' : ' ';
    }
  };

  for (let i = 0; i < len; i++) {
    const ch = src[i]!;
    const next = i + 1 < len ? src[i + 1]! : '';

    if (style === 'python') {
      if (ch === '#') {
        while (i < len && src[i] !== '\n') i++;
        if (i < len && src[i] === '\n') out += '\n';
        continue;
      }
      if ((ch === '"' || ch === "'") && src.slice(i, i + 3) === ch.repeat(3)) {
        const delim = ch.repeat(3);
        const end = findPythonTripleQuoteEnd(src, i, ch);
        const closed = end >= i + 6 && src.slice(end - 3, end) === delim;
        out += delim;
        appendBlank(i + 3, closed ? end - 3 : end);
        if (closed) out += delim;
        i = end - 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        out += ch;
        let j = i + 1;
        while (j < len && src[j] !== '\n') {
          if (src[j] === '\\' && j + 1 < len) {
            j += 2;
            continue;
          }
          if (src[j] === ch) break;
          j++;
        }
        appendBlank(i + 1, Math.min(j, len));
        if (j < len && src[j] === ch) {
          out += ch;
          i = j;
        } else {
          i = j - 1;
        }
        continue;
      }
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < len && src[i] !== '\n') i++;
      if (i < len && src[i] === '\n') out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = skipBlockCommentEnd(src, i, nested);
      appendBlank(i, end);
      i = end - 1;
      continue;
    }

    const rawEnd = tryMatchRustRawStringEnd(src, i);
    if (rawEnd !== -1) {
      out += '"';
      appendBlank(i + 1, Math.max(i + 1, rawEnd - 1));
      out += '"';
      i = rawEnd - 1;
      continue;
    }

    if (ch === '"' && src[i + 1] === '"' && src[i + 2] === '"') {
      const tbEnd = tryMatchTripleDoubleQuoteEnd(src, i, isCSharp);
      if (tbEnd !== -1) {
        out += '"';
        appendBlank(i + 1, Math.max(i + 1, tbEnd - 1));
        out += '"';
        i = tbEnd - 1;
        continue;
      }
    }

    if (ch === '`') {
      const end = findBacktickLiteralEnd(src, i, effectiveOpts, 0);
      const closed = end > i + 1 && src[end - 1] === '`';
      out += '`';
      appendBlank(i + 1, closed ? end - 1 : end);
      if (closed) out += '`';
      i = end - 1;
      continue;
    }

    if (ch === '"') {
      const isVerbatim = i > 0 && src[i - 1] === '@';
      out += '"';
      let j = i + 1;
      while (j < len) {
        if (isVerbatim) {
          if (src[j] === '"' && src[j + 1] === '"') {
            j += 2;
            continue;
          }
          if (src[j] === '"') break;
          j++;
        } else {
          if (src[j] === '\n') break;
          if (src[j] === '\\' && j + 1 < len) {
            j += 2;
            continue;
          }
          if (src[j] === '"') break;
          j++;
        }
      }
      appendBlank(i + 1, Math.min(j, len));
      if (j < len && src[j] === '"') {
        out += '"';
        i = j;
      } else {
        i = j - 1;
      }
      continue;
    }

    if (ch === "'") {
      if (isRust) {
        const cm = src.slice(i).match(RUST_CHAR_LITERAL_RE);
        if (cm) {
          out += "'";
          appendBlank(i + 1, i + cm[0].length - 1);
          out += "'";
          i += cm[0].length - 1;
          continue;
        }
        out += ch;
        continue;
      }
      const end = findSameLineSingleQuoteEnd(src, i);
      if (end !== -1) {
        out += "'";
        appendBlank(i + 1, end);
        out += "'";
        i = end;
        continue;
      }
    }

    if (!isRust && ch === '/' && canPrecedeRegexLiteralAt(out, out.length)) {
      const end = findRegexLiteralEnd(src, i);
      if (end !== -1) {
        out += src.slice(i, end + 1);
        i = end;
        continue;
      }
    }

    out += ch;
  }
  return out;
}
