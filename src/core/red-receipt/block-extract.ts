import { findMatchingBraceEnd, findMatchingParenEnd } from '../lexer.js';
import {
  collectHeaderContext,
  extractAssertionTokens,
  normalizeBlockBody,
  normalizePythonBlockLines,
  stripStringsForAssertionScan,
  type AssertionScanOptions
} from './assertion-scan.js';
import { detectTestFileCommentStyle, maskCommentsPreservingOffsets } from './import-lexer.js';
import type { ExtractedBlockSpan, TestBlockSnapshot } from './types.js';

const JS_LIVE_CHAIN_MODIFIERS = new Set(['only', 'concurrent', 'sequential', 'fails']);
const JS_REGEX_PREFIX_SET = new Set([
  '(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '^', '~', '+', '-', '*', '%', '>', '<'
]);
const JS_REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'case', 'throw', 'in', 'of', 'typeof', 'void', 'delete', 'new', 'yield', 'await', 'else', 'do', 'export', 'default'
]);

function skipJsWs(text: string, idx: number): number {
  let i = idx;
  while (i < text.length && /\s/.test(text[i]!)) i++;
  return i;
}

function findJsTemplateLiteralEnd(text: string, openTickIdx: number): number {
  let i = openTickIdx + 1;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '$' && text[i + 1] === '{') {
      const exprEnd = findMatchingBraceEnd(text, i + 1);
      if (exprEnd === -1) return -1;
      i = exprEnd;
      continue;
    }
    if (ch === '`') {
      return i + 1;
    }
    i++;
  }
  return -1;
}

function findJsGenericAngleEnd(text: string, openAngleIdx: number): number {
  let depth = 0;
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  for (let i = openAngleIdx; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '\n') {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === ch) break;
        j++;
      }
      i = j;
      continue;
    }
    if (ch === '`') {
      const end = findJsTemplateLiteralEnd(text, i);
      if (end === -1) return -1;
      i = end - 1;
      continue;
    }
    if (ch === '(') parens++;
    else if (ch === ')') parens = Math.max(0, parens - 1);
    else if (ch === '[') brackets++;
    else if (ch === ']') brackets = Math.max(0, brackets - 1);
    else if (ch === '{') braces++;
    else if (ch === '}') braces = Math.max(0, braces - 1);
    else if (ch === '<' && parens === 0 && brackets === 0 && braces === 0) {
      depth++;
    } else if (ch === '>' && parens === 0 && brackets === 0 && braces === 0) {
      if (i > openAngleIdx && text[i - 1] === '=') continue; // Ignore `=>` arrow types inside generics
      depth--;
      if (depth === 0) return i + 1;
    } else if (ch === ';' && parens === 0 && brackets === 0 && braces === 0) {
      return -1;
    }
  }
  return -1;
}

function parseJsStringOrTemplateArg(
  text: string,
  startIdx: number
): { value: string; endIdx: number } | null {
  const q = text[startIdx];
  if (q === "'" || q === '"') {
    let i = startIdx + 1;
    while (i < text.length && text[i] !== '\n') {
      if (text[i] === '\\') {
        i += 2;
        continue;
      }
      if (text[i] === q) {
        return { value: text.slice(startIdx + 1, i), endIdx: i + 1 };
      }
      i++;
    }
    return null;
  }
  if (q === '`') {
    const end = findJsTemplateLiteralEnd(text, startIdx);
    if (end === -1) return null;
    return { value: text.slice(startIdx + 1, end - 1), endIdx: end };
  }
  return null;
}

function canStartJsRegexAt(text: string, slashIdx: number): boolean {
  let k = slashIdx - 1;
  while (k >= 0 && /\s/.test(text[k]!)) k--;
  if (k < 0) return true;
  const ch = text[k]!;
  if ((ch === '+' || ch === '-') && k > 0 && text[k - 1] === ch) return false;
  if (JS_REGEX_PREFIX_SET.has(ch)) return true;
  if (/[A-Za-z0-9_$]/.test(ch)) {
    let s = k;
    while (s > 0 && /[A-Za-z0-9_$]/.test(text[s - 1]!)) s--;
    return JS_REGEX_PREFIX_KEYWORDS.has(text.slice(s, k + 1));
  }
  return false;
}

export function scanJsLiveTestBlockSpans(
  masked: string,
  options: { allowDynamicTitle?: boolean } = {}
): ExtractedBlockSpan[] {
  const spans: ExtractedBlockSpan[] = [];
  const len = masked.length;
  const allowDynamicTitle = Boolean(options.allowDynamicTitle);

  for (let i = 0; i < len; i++) {
    const ch = masked[i]!;

    // Skip string literals so fixture strings like `"it('fake', ...)"` never register as live test blocks
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < len && masked[j] !== '\n') {
        if (masked[j] === '\\') { j += 2; continue; }
        if (masked[j] === ch) break;
        j++;
      }
      i = j;
      continue;
    }
    if (ch === '`') {
      const end = findJsTemplateLiteralEnd(masked, i);
      i = end === -1 ? len : end - 1;
      continue;
    }
    if (ch === '/' && masked[i + 1] !== '/' && masked[i + 1] !== '*' && canStartJsRegexAt(masked, i)) {
      let j = i + 1;
      let inClass = false;
      let closed = -1;
      while (j < len && masked[j] !== '\n') {
        if (masked[j] === '\\') { j += 2; continue; }
        if (masked[j] === '[' && !inClass) { inClass = true; j++; continue; }
        if (masked[j] === ']' && inClass) { inClass = false; j++; continue; }
        if (masked[j] === '/' && !inClass) { closed = j; break; }
        j++;
      }
      if (closed !== -1) {
        i = closed;
        continue;
      }
    }

    if (!/[A-Za-z_$]/.test(ch)) continue;
    const prevIdx = i - 1;
    if (prevIdx >= 0 && /[\w$.]/.test(masked[prevIdx]!)) continue;

    let identEnd = i + 1;
    while (identEnd < len && /[\w$]/.test(masked[identEnd]!)) identEnd++;
    const ident = masked.slice(i, identEnd);
    if (ident !== 'it' && ident !== 'test') {
      i = identEnd - 1;
      continue;
    }

    // Reject member access across whitespace/newlines (e.g. `foo\n  .it(...)`)
    let prevNonWs = i - 1;
    while (prevNonWs >= 0 && /\s/.test(masked[prevNonWs]!)) prevNonWs--;
    if (prevNonWs >= 0 && masked[prevNonWs] === '.') {
      i = identEnd - 1;
      continue;
    }

    // Walk modifier chain: live modifiers (`only`, `concurrent`, `sequential`, `fails`) and optional `.each`/`.for`
    let pos = skipJsWs(masked, identEnd);
    let hasEachOrFor = false;
    let rejected = false;
    while (pos < len && masked[pos] === '.') {
      pos = skipJsWs(masked, pos + 1);
      const mStart = pos;
      while (pos < len && /[\w$]/.test(masked[pos]!)) pos++;
      const modName = masked.slice(mStart, pos);
      if (!modName) {
        rejected = true;
        break;
      }
      if (!hasEachOrFor && (modName === 'each' || modName === 'for')) {
        hasEachOrFor = true;
        pos = skipJsWs(masked, pos);
        break;
      }
      if (!hasEachOrFor && JS_LIVE_CHAIN_MODIFIERS.has(modName)) {
        pos = skipJsWs(masked, pos);
        continue;
      }
      // Reject `.skip`, `.skipIf`, `.todo`, `.extend`, unknown modifiers
      rejected = true;
      break;
    }
    if (rejected) {
      i = identEnd - 1;
      continue;
    }

    // Optional TS generic argument `<...>` before call or tagged template
    if (masked[pos] === '<') {
      const angleEnd = findJsGenericAngleEnd(masked, pos);
      if (angleEnd === -1) {
        i = identEnd - 1;
        continue;
      }
      pos = skipJsWs(masked, angleEnd);
    }

    if (hasEachOrFor) {
      if (masked[pos] === '(') {
        const tableEnd = findMatchingParenEnd(masked, pos);
        if (tableEnd === -1) {
          i = identEnd - 1;
          continue;
        }
        pos = skipJsWs(masked, tableEnd);
      } else if (masked[pos] === '`') {
        const tableEnd = findJsTemplateLiteralEnd(masked, pos);
        if (tableEnd === -1) {
          i = identEnd - 1;
          continue;
        }
        pos = skipJsWs(masked, tableEnd);
      } else {
        i = identEnd - 1;
        continue;
      }
    }

    if (masked[pos] !== '(') {
      i = identEnd - 1;
      continue;
    }
    const callOpenParen = pos;
    const titleStart = skipJsWs(masked, callOpenParen + 1);
    const titleLit = parseJsStringOrTemplateArg(masked, titleStart);
    let id = '';
    if (titleLit) {
      id = titleLit.value.trim();
      if (!id && !allowDynamicTitle) {
        i = identEnd - 1;
        continue;
      }
    } else if (allowDynamicTitle) {
      if (masked[titleStart] === ')' || titleStart >= len) {
        i = identEnd - 1;
        continue;
      }
      id = `<dynamic:${i}>`;
    } else {
      i = identEnd - 1;
      continue;
    }
    const callEndIdx = findMatchingParenEnd(masked, callOpenParen);
    if (callEndIdx === -1) {
      i = identEnd - 1;
      continue;
    }
    spans.push({ id, start: i, end: callEndIdx, blockKind: 'js' });
    i = callEndIdx - 1;
  }

  return spans;
}

export function locateLiveTestBlockSpans(content: string): ExtractedBlockSpan[] {
  const text = content.replace(/\r\n/g, '\n');
  const style = detectTestFileCommentStyle(text);
  const masked = maskCommentsPreservingOffsets(text, style);
  const spans: ExtractedBlockSpan[] = [];

  // 1. JS / TS live tests (`it`/`test`, `.only`/`.concurrent`/`.sequential`/`.fails`, `.each(...)`, `.each\`...\``, `.for(...)`)
  if (style === 'c-family') {
    spans.push(...scanJsLiveTestBlockSpans(masked));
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
      /(?:func\s+(Test[a-zA-Z0-9_]+)\s*\(|#\[(?:[\w:]+::)?test(?:\([^)]*\))?\]\s*(?:#\[should_panic(?:\([^)]*\))?\]\s*)*(?:async\s+)?fn\s+([a-zA-Z0-9_]+)\s*\(|\b(?:TEST|TEST_F|TEST_P|TYPED_TEST)\s*\(\s*([a-zA-Z0-9_]+\s*,\s*[a-zA-Z0-9_]+)\s*\)|\b(?:TEST_CASE|SCENARIO)\s*\(\s*"([^"]+)"|(?:(?:public|private|protected|internal|static|final|synchronized)\s+)*\bvoid\s+(test_[a-zA-Z0-9_]+)\s*\(|\bSTART_TEST\s*\(\s*([a-zA-Z0-9_]+)\s*\)|(?:\[(?:Fact|Theory|Test|TestMethod)(?:\([^)]*\))?\]|@Test(?:\([^)]*\))?)\s*(?:(?:\[[^\]]+\]|@\w+(?:\([^)]*\))?)\s*)*(?:(?:public|private|protected|internal|static|async|override|virtual|final|suspend)\s+)*(?:[\w<>[\],.?]+\s+)+([a-zA-Z0-9_]+)\s*\()/gm;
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

export function hasBalancedDelimiters(code: string): boolean {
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
export function extractTestBlocks(
  content: string,
  options: AssertionScanOptions = {}
): TestBlockSnapshot[] {
  const text = content.replace(/\r\n/g, '\n');
  const spans = locateLiveTestBlockSpans(text);
  const blocks: TestBlockSnapshot[] = [];

  for (const sp of spans) {
    const rawBlock = text.slice(sp.start, sp.end);
    const style: 'c-family' | 'python' = sp.blockKind === 'python' ? 'python' : 'c-family';
    blocks.push({
      id: sp.id,
      normalizedBody: normalizeBlockBody(rawBlock, style, options.filePath),
      assertionTokens: extractAssertionTokens(rawBlock, style, options),
      headerContext: collectHeaderContext(text, sp.start),
      blockKind: sp.blockKind,
      ...(sp.blockKind === 'python'
        ? { normalizedLines: normalizePythonBlockLines(rawBlock) }
        : {})
    });
  }

  return blocks;
}
