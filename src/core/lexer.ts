export type CommentLexStyle = 'c-family' | 'python';

export function detectCommentStyle(filePath: string): CommentLexStyle {
  return /\.(?:py|rb|sh|bash|zsh|yaml|yml)$/i.test(filePath) ? 'python' : 'c-family';
}

function canPrecedeRegexLiteral(prevNonWs: string): boolean {
  if (!prevNonWs) return true;
  return '([,{;:=!&|?+-*%^~<>'.includes(prevNonWs);
}

/**
 * Advances past a single-quoted string/char literal only when closed on the same line,
 * preserving JS/C/C++ `'...'` literals while never mis-lexing Rust lifetimes like `'a` / `'static`.
 */
function findSameLineSingleQuoteEnd(code: string, startIdx: number): number {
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

function findRegexLiteralEnd(code: string, slashIdx: number): number {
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

function tryMatchRustRawStringEnd(code: string, startIdx: number): number {
  const ch = code[startIdx];
  if (ch !== 'r' && !(ch === 'b' && code[startIdx + 1] === 'r')) return -1;
  const prev = startIdx > 0 ? code[startIdx - 1]! : '';
  if (/[A-Za-z0-9_$]/.test(prev)) return -1;
  const rStart = ch === 'b' ? startIdx + 2 : startIdx + 1;
  let hashes = 0;
  while (rStart + hashes < code.length && code[rStart + hashes] === '#') hashes++;
  if (code[rStart + hashes] !== '"') return -1;
  const closing = '"' + '#'.repeat(hashes);
  const closePos = code.indexOf(closing, rStart + hashes + 1);
  return closePos === -1 ? code.length : closePos + closing.length;
}

function tryMatchTripleDoubleQuoteEnd(code: string, startIdx: number): number {
  if (code.slice(startIdx, startIdx + 3) !== '"""') return -1;
  if (startIdx > 0 && code[startIdx - 1] === '@') return -1; // C# verbatim string `@""""`
  let j = startIdx + 3;
  while (j < code.length) {
    if (code[j] === '\\') {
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

/**
 * Zero-dependency lexical comment stripper that preserves string, template, char,
 * triple-quoted, Rust raw string, and JS regex literals (e.g. `'https://example.com'` stays intact).
 */
export function stripCommentsPreservingLiterals(
  code: string,
  style: CommentLexStyle = 'c-family'
): string {
  const len = code.length;
  let out = '';
  let prevNonWs = '';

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
        const delim = ch.repeat(3);
        const end = code.indexOf(delim, i + 3);
        const sliceEnd = end === -1 ? len : end + 3;
        out += code.slice(i, sliceEnd);
        i = sliceEnd - 1;
        prevNonWs = ch;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        let j = i + 1;
        while (j < len) {
          if (code[j] === '\\') {
            j += 2;
            continue;
          }
          if (code[j] === quote) {
            j++;
            break;
          }
          if (code[j] === '\n') break;
          j++;
        }
        out += code.slice(i, j);
        i = j - 1;
        prevNonWs = quote;
        continue;
      }
      out += ch;
      if (!/\s/.test(ch)) prevNonWs = ch;
      continue;
    }

    // C-family line comment `//`
    if (ch === '/' && next === '/') {
      while (i < len && code[i] !== '\n') i++;
      if (i < len && code[i] === '\n') out += '\n';
      continue;
    }

    // C-family block comment `/* ... */` (always separates adjacent tokens like `throw/*c*/new`)
    if (ch === '/' && next === '*') {
      i += 2;
      let sawNewline = false;
      while (i < len) {
        if (code[i] === '\n') {
          out += '\n';
          sawNewline = true;
        }
        if (code[i] === '*' && i + 1 < len && code[i + 1] === '/') {
          i++;
          break;
        }
        i++;
      }
      if (!sawNewline && out.length > 0 && !/\s$/.test(out)) {
        out += ' ';
      }
      continue;
    }

    // Rust raw string literal `r"..."`, `r#"..."#`, `br#"..."#`
    if (ch === 'r' || (ch === 'b' && next === 'r')) {
      const rawEnd = tryMatchRustRawStringEnd(code, i);
      if (rawEnd !== -1) {
        out += code.slice(i, rawEnd);
        i = rawEnd - 1;
        prevNonWs = '"';
        continue;
      }
    }

    // Java/Kotlin triple-quoted text block `"""..."""`
    if (ch === '"' && code.slice(i, i + 3) === '"""') {
      const tbEnd = tryMatchTripleDoubleQuoteEnd(code, i);
      if (tbEnd !== -1) {
        out += code.slice(i, tbEnd);
        i = tbEnd - 1;
        prevNonWs = '"';
        continue;
      }
    }

    // Double-quoted string literal (handles C# verbatim @"..." and standard escapes)
    if (ch === 'r' || (ch === 'b' && next === 'r')) {
      const rawEnd = tryMatchRustRawStringEnd(code, i);
      if (rawEnd !== -1) {
        i = rawEnd - 1;
        prevNonWs = '"';
        continue;
      }
    }
    if (ch === '"' && code.slice(i, i + 3) === '"""') {
      const tbEnd = tryMatchTripleDoubleQuoteEnd(code, i);
      if (tbEnd !== -1) {
        i = tbEnd - 1;
        prevNonWs = '"';
        continue;
      }
    }
    if (ch === '"') {
      const isVerbatim = i > 0 && code[i - 1] === '@';
      let j = i + 1;
      while (j < len) {
        if (isVerbatim) {
          if (code[j] === '"' && code[j + 1] === '"') {
            j += 2;
            continue;
          }
          if (code[j] === '"') {
            j++;
            break;
          }
          j++;
        } else {
          if (code[j] === '\\') {
            j += 2;
            continue;
          }
          if (code[j] === '"') {
            j++;
            break;
          }
          if (code[j] === '\n') break;
          j++;
        }
      }
      out += code.slice(i, j);
      i = j - 1;
      prevNonWs = '"';
      continue;
    }

    // Template / Go raw backtick string
    if (ch === '`') {
      let j = i + 1;
      while (j < len) {
        if (code[j] === '\\') {
          j += 2;
          continue;
        }
        if (code[j] === '`') {
          j++;
          break;
        }
        j++;
      }
      out += code.slice(i, j);
      i = j - 1;
      prevNonWs = '`';
      continue;
    }

    // Single-quoted string or char literal (Rust lifetime safe)
    if (ch === "'") {
      const end = findSameLineSingleQuoteEnd(code, i);
      if (end !== -1) {
        out += code.slice(i, end + 1);
        i = end;
        prevNonWs = "'";
        continue;
      }
    }

    // JS/TS regex literal `/pattern/flags`
    if (ch === '/' && canPrecedeRegexLiteral(prevNonWs)) {
      const end = findRegexLiteralEnd(code, i);
      if (end !== -1) {
        out += code.slice(i, end + 1);
        i = end;
        prevNonWs = '/';
        continue;
      }
    }

    out += ch;
    if (!/\s/.test(ch)) prevNonWs = ch;
  }

  return out;
}

/**
 * Finds the exclusive end index of a balanced `{...}` or `(...)` block while skipping
 * string/template/char/regex literals and line/block comments.
 */
export function findMatchingDelimiterEnd(
  code: string,
  openIdx: number,
  openChar: '{' | '(',
  closeChar: '}' | ')'
): number {
  const len = code.length;
  if (openIdx < 0 || openIdx >= len || code[openIdx] !== openChar) {
    return -1;
  }

  let depth = 0;
  let prevNonWs = '';

  for (let i = openIdx; i < len; i++) {
    const ch = code[i]!;
    const next = i + 1 < len ? code[i + 1]! : '';

    if (ch === '/' && next === '/') {
      while (i < len && code[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len) {
        if (code[i] === '*' && i + 1 < len && code[i + 1] === '/') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === 'r' || (ch === 'b' && next === 'r')) {
      const rawEnd = tryMatchRustRawStringEnd(code, i);
      if (rawEnd !== -1) {
        i = rawEnd - 1;
        prevNonWs = '"';
        continue;
      }
    }
    if (ch === '"' && code.slice(i, i + 3) === '"""') {
      const tbEnd = tryMatchTripleDoubleQuoteEnd(code, i);
      if (tbEnd !== -1) {
        i = tbEnd - 1;
        prevNonWs = '"';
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
          if (code[i] === '\\') {
            i += 2;
            continue;
          }
          if (code[i] === '"' || code[i] === '\n') break;
          i++;
        }
      }
      prevNonWs = '"';
      continue;
    }
    if (ch === '`') {
      i++;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '`') break;
        i++;
      }
      prevNonWs = '`';
      continue;
    }
    if (ch === "'") {
      const end = findSameLineSingleQuoteEnd(code, i);
      if (end !== -1) {
        i = end;
        prevNonWs = "'";
        continue;
      }
    }
    if (ch === '/' && canPrecedeRegexLiteral(prevNonWs)) {
      const end = findRegexLiteralEnd(code, i);
      if (end !== -1) {
        i = end;
        prevNonWs = '/';
        continue;
      }
    }

    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return i + 1;
      }
    }
    if (!/\s/.test(ch)) prevNonWs = ch;
  }

  return len;
}

export function findMatchingBraceEnd(code: string, openBraceIdx: number): number {
  return findMatchingDelimiterEnd(code, openBraceIdx, '{', '}');
}

export function findMatchingParenEnd(code: string, openParenIdx: number): number {
  return findMatchingDelimiterEnd(code, openParenIdx, '(', ')');
}

const RUST_CHAR_LITERAL_RE =
  /^'(?:[^'\\\n]|\\(?:[nrt0'\\"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\}))'/;

/**
 * Strips comments AND replaces string/template/raw-string literal bodies with spaces
 * (preserving newlines 1:1 and never mis-lexing Rust `'a` lifetimes as single-quoted strings).
 * Used by risk & declaration scanners so fake declarations or UI prose inside strings never trigger false positives.
 */
export function stripCommentsAndStrings(
  code: string,
  style: CommentLexStyle = 'c-family',
  isRust = false
): string {
  const src = code.replace(/\r\n/g, '\n');
  const len = src.length;
  let out = '';
  let prevNonWs = '';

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
        out += delim;
        let j = i + 3;
        while (j < len) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === ch && src[j + 1] === ch && src[j + 2] === ch) break;
          j++;
        }
        appendBlank(i + 3, Math.min(j, len));
        if (j < len) { out += delim; i = j + 2; } else { i = len - 1; }
        prevNonWs = ch;
        continue;
      }
      if (ch === '"' || ch === "'") {
        out += ch;
        let j = i + 1;
        while (j < len && src[j] !== '\n') {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === ch) break;
          j++;
        }
        appendBlank(i + 1, Math.min(j, len));
        if (j < len && src[j] === ch) { out += ch; i = j; } else { i = j - 1; }
        prevNonWs = ch;
        continue;
      }
      out += ch;
      if (!/\s/.test(ch)) prevNonWs = ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < len && src[i] !== '\n') i++;
      if (i < len && src[i] === '\n') out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      let j = i + 2;
      out += '  ';
      while (j < len) {
        if (src[j] === '*' && src[j + 1] === '/') { out += '  '; j += 2; break; }
        out += src[j] === '\n' ? '\n' : ' ';
        j++;
      }
      i = j - 1;
      continue;
    }

    // Rust raw strings r#"..."# / br#"..."#
    const rawEnd = tryMatchRustRawStringEnd(src, i);
    if (rawEnd !== -1) {
      out += '"';
      appendBlank(i + 1, rawEnd);
      out += '"';
      i = rawEnd;
      prevNonWs = '"';
      continue;
    }

    // Triple-quoted strings (Java/Kotlin text blocks)
    if (ch === '"' && src[i + 1] === '"' && src[i + 2] === '"') {
      out += '"""';
      let j = i + 3;
      while (j < len) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '"' && src[j + 1] === '"' && src[j + 2] === '"') break;
        j++;
      }
      appendBlank(i + 3, Math.min(j, len));
      if (j < len) { out += '"""'; i = j + 2; } else { i = len - 1; }
      prevNonWs = '"';
      continue;
    }

    // Backtick template / raw strings `...`
    if (ch === '`') {
      out += '`';
      let j = i + 1;
      while (j < len) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '`') break;
        j++;
      }
      appendBlank(i + 1, Math.min(j, len));
      if (j < len && src[j] === '`') { out += '`'; i = j; } else { i = len - 1; }
      prevNonWs = '`';
      continue;
    }

    // Double-quoted strings "..."
    if (ch === '"') {
      out += '"';
      let j = i + 1;
      while (j < len && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '"') break;
        j++;
      }
      appendBlank(i + 1, Math.min(j, len));
      if (j < len && src[j] === '"') { out += '"'; i = j; } else { i = j - 1; }
      prevNonWs = '"';
      continue;
    }

    // Single-quoted strings / Rust char literals
    if (ch === "'") {
      if (isRust) {
        const cm = src.slice(i).match(RUST_CHAR_LITERAL_RE);
        if (cm) {
          out += "'";
          appendBlank(i + 1, i + cm[0].length - 1);
          out += "'";
          i += cm[0].length - 1;
          prevNonWs = "'";
          continue;
        }
        // Rust lifetime `'a`, `'static` -> emit literally
        out += ch;
        prevNonWs = ch;
        continue;
      }
      const end = findSameLineSingleQuoteEnd(src, i);
      if (end !== -1) {
        out += "'";
        appendBlank(i + 1, end);
        out += "'";
        i = end;
        prevNonWs = "'";
        continue;
      }
    }

    // JS/TS regex literals
    if (!isRust && ch === '/' && canPrecedeRegexLiteral(prevNonWs)) {
      const end = findRegexLiteralEnd(src, i);
      if (end !== -1) {
        out += src.slice(i, end + 1);
        i = end;
        prevNonWs = '/';
        continue;
      }
    }

    out += ch;
    if (!/\s/.test(ch)) prevNonWs = ch;
  }
  return out;
}
