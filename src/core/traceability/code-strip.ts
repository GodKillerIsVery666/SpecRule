import path from 'node:path';
import { RUST_CHAR_LIT_RE } from './types.js';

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
  if (prevRawChar === '<') return false;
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
 * triple-quoted docstrings, Java text blocks, Kotlin nested comments, C# verbatim strings,
 * Rust/C++ raw strings, JS nested `${...}` templates, and JS/TS regex literals.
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

    if (ch === '/' && next === '/') {
      while (i < len && src[i] !== '\n') i++;
      if (i < len && src[i] === '\n') out += '\n';
      continue;
    }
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

    if (lang === 'js' && ch === '/' && next !== '/' && next !== '*' && canStartJsRegex(out, i > 0 ? src[i - 1]! : '')) {
      let j = i + 1;
      let inClass = false;
      let closeIdx = -1;
      while (j < len && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[' && !inClass) { inClass = true; j++; continue; }
        if (src[j] === ']' && inClass) { inClass = false; j++; continue; }
        if (src[j] === '/' && !inClass) { closeIdx = j; break; }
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

    if (lang === 'csharp') {
      if (ch === '"' && src[i + 1] === '"' && src[i + 2] === '"' && !(i > 0 && src[i - 1] === '@')) {
        let qCount = 3;
        while (i + qCount < len && src[i + qCount] === '"') qCount++;
        const close = '"'.repeat(qCount);
        const end = src.indexOf(close, i + qCount);
        let fullEnd = end === -1 ? len : end + qCount;
        if (end !== -1) {
          while (fullEnd < len && src[fullEnd] === '"') fullEnd++;
        }
        out += close;
        appendBlankPreservingNewlines(i + qCount, end === -1 ? len : fullEnd - qCount);
        if (end !== -1) out += close;
        i = fullEnd - 1;
        continue;
      }
      let verbStart = -1;
      if (ch === '@' && next === '"') {
        verbStart = i + 2;
      } else if (((ch === '@' && next === '$') || (ch === '$' && next === '@')) && src[i + 2] === '"') {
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
