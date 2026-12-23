import path from 'node:path';
import { scanJsLiveTestBlockSpans } from '../red-receipt/block-extract.js';
import { maskCommentsPreservingOffsets } from '../red-receipt/import-lexer.js';
import { RUST_CHAR_LIT_RE } from './types.js';

export function countTestCasesLegacyV1(content: string): number {
  const m = content.match(
    /(?:^|[^\w.])(?:it|test)(?:\.(?:only|each))?\s*\(|\bdef\s+test_[a-zA-Z0-9_]+\s*\(|\bfunc\s+Test[a-zA-Z0-9_]+\s*\(|#\[test\]/gm
  );
  return m ? m.length : 0;
}

export type CountLang = 'js' | 'python' | 'go' | 'rust' | 'cpp' | 'csharp' | 'java' | 'kotlin' | 'unknown';

export function detectCountLang(filePath?: string): CountLang {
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
export function stripCommentsAndStringBodies(code: string, lang: CountLang): string {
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

    // JS/TS/Go template or backtick raw string `...` (JS supports nested `${...}` expressions)
    if ((lang === 'js' || lang === 'go') && ch === '`') {
      const consumeJsTemplateBody = (startIdx: number): number => {
        out += '`';
        let k = startIdx + 1;
        while (k < len) {
          const c = src[k]!;
          if (lang === 'js' && c === '\\' && k + 1 < len) {
            out += src[k + 1] === '\n' ? '\n' : '  ';
            k += 2;
            continue;
          }
          if (c === '`') {
            out += '`';
            return k;
          }
          if (lang === 'js' && c === '$' && src[k + 1] === '{') {
            out += '  ';
            k += 2;
            let braceDepth = 1;
            while (k < len && braceDepth > 0) {
              const ic = src[k]!;
              if (ic === '"' || ic === "'") {
                out += ' ';
                k++;
                while (k < len && src[k] !== '\n') {
                  if (src[k] === '\\' && k + 1 < len) { out += '  '; k += 2; continue; }
                  out += ' ';
                  if (src[k] === ic) { k++; break; }
                  k++;
                }
                continue;
              }
              if (ic === '`') {
                k = consumeJsTemplateBody(k) + 1;
                continue;
              }
              if (ic === '/' && src[k + 1] === '/') {
                while (k < len && src[k] !== '\n') { out += ' '; k++; }
                continue;
              }
              if (ic === '/' && src[k + 1] === '*') {
                out += '  ';
                k += 2;
                while (k < len) {
                  if (src[k] === '*' && src[k + 1] === '/') { out += '  '; k += 2; break; }
                  out += src[k] === '\n' ? '\n' : ' ';
                  k++;
                }
                continue;
              }
              if (ic === '{') braceDepth++;
              else if (ic === '}') braceDepth--;
              out += ic === '\n' ? '\n' : ' ';
              k++;
            }
            continue;
          }
          out += c === '\n' ? '\n' : ' ';
          k++;
        }
        return len - 1;
      };
      i = consumeJsTemplateBody(i);
      continue;
    }

    // Standard double-quoted string "..." (Rust natively allows multiline standard strings)
    if (ch === '"') {
      out += '"';
      let j = i + 1;
      while (j < len && (lang === 'rust' || src[j] !== '\n')) {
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
    const masked = maskCommentsPreservingOffsets(content.replace(/\r\n/g, '\n'), 'c-family');
    return scanJsLiveTestBlockSpans(masked, { allowDynamicTitle: true }).length;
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
