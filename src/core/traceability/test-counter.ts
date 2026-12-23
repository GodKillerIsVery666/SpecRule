import { scanJsLiveTestBlockSpans } from '../red-receipt/block-extract.js';
import { maskCommentsPreservingOffsets } from '../red-receipt/import-lexer.js';
import {
  detectCountLang,
  stripCommentsAndStringBodies,
  type CountLang
} from './code-strip.js';

export { detectCountLang, stripCommentsAndStringBodies, type CountLang };

export function countTestCasesLegacyV1(content: string): number {
  const m = content.match(
    /(?:^|[^\w.])(?:it|test)(?:\.(?:only|each))?\s*\(|\bdef\s+test_[a-zA-Z0-9_]+\s*\(|\bfunc\s+Test[a-zA-Z0-9_]+\s*\(|#\[test\]/gm
  );
  return m ? m.length : 0;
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
