import { findMatchingBraceEnd, findMatchingParenEnd } from '../lexer.js';
import {
  collectHeaderContext,
  extractAssertionTokens,
  normalizeBlockBody,
  normalizePythonBlockLines,
  stripStringsForAssertionScan
} from './assertion-scan.js';
import { detectTestFileCommentStyle, maskCommentsPreservingOffsets } from './import-lexer.js';
import type { ExtractedBlockSpan, TestBlockSnapshot } from './types.js';

export function locateLiveTestBlockSpans(content: string): ExtractedBlockSpan[] {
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
