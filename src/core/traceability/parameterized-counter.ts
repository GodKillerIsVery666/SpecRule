import {
  detectLexOptions,
  findMatchingBraceEnd,
  findMatchingParenEnd,
  stripCommentsPreservingLiterals
} from '../lexer.js';
import { detectCountLang, stripCommentsAndStringBodies } from './code-strip.js';
import { countTestCases } from './test-counter.js';

export interface ParameterizedAnalysis {
  effectiveCases: number;
  hasExplicitInlineTable: boolean;
}

/**
 * Counts top-level comma-separated elements inside a balanced list/array/brace body
 * on comment- & string-body-stripped text (so commas inside strings never inflate counts
 * and trailing commas never add a phantom element).
 */
export function countTopLevelCommaElements(inner: string): number {
  const trimmed = inner.trim();
  if (!trimmed) return 0;
  let count = 0;
  let hasTokenInSlot = false;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === '(') {
      paren++;
      hasTokenInSlot = true;
    } else if (ch === ')') {
      paren = Math.max(0, paren - 1);
      hasTokenInSlot = true;
    } else if (ch === '[') {
      bracket++;
      hasTokenInSlot = true;
    } else if (ch === ']') {
      bracket = Math.max(0, bracket - 1);
      hasTokenInSlot = true;
    } else if (ch === '{') {
      brace++;
      hasTokenInSlot = true;
    } else if (ch === '}') {
      brace = Math.max(0, brace - 1);
      hasTokenInSlot = true;
    } else if (ch === ',' && paren === 0 && bracket === 0 && brace === 0) {
      if (hasTokenInSlot) {
        count++;
        hasTokenInSlot = false;
      }
    } else if (!/\s/.test(ch)) {
      hasTokenInSlot = true;
    }
  }
  if (hasTokenInSlot) count++;
  return count;
}

function parseRustIntLiteral(raw: string): number | null {
  const m = raw.trim().match(/^(\d[\d_]*)(?:[ui](?:8|16|32|64|128|size))?$/);
  if (!m) return null;
  const val = Number.parseInt(m[1]!.replace(/_/g, ''), 10);
  return Number.isSafeInteger(val) ? val : null;
}

function findTopLevelSemicolon(inner: string): number {
  let d = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (c === '(' || c === '[' || c === '{') d++;
    else if (c === ')' || c === ']' || c === '}') d = Math.max(0, d - 1);
    else if (c === ';' && d === 0) return i;
  }
  return -1;
}

function countRustSequenceInner(inner: string): number {
  const semiIdx = findTopLevelSemicolon(inner);
  if (semiIdx !== -1) {
    // Repeat array/vec syntax `[val; N]` / `vec![val; N]`
    const repeatCount = parseRustIntLiteral(inner.slice(semiIdx + 1));
    if (repeatCount !== null) return Math.max(0, repeatCount);
  }
  return countTopLevelCommaElements(inner);
}

function evaluateRustInlineIteratorCount(iterExpr: string): number | null {
  let s = iterExpr.trim();
  // Unwrap balanced outer `(...)`, strip leading `&` / `&mut`, and strip chained `.iter()` / `.into_iter()` / `.copied()`
  let changed = true;
  while (changed && s) {
    changed = false;
    if (s.startsWith('(') && s.endsWith(')') && findMatchingParenEnd(s, 0) === s.length) {
      s = s.slice(1, -1).trim();
      changed = true;
      continue;
    }
    const refStrip = s.match(/^&\s*(?:mut\s+)?([\s\S]+)$/);
    if (refStrip?.[1]) {
      s = refStrip[1].trim();
      changed = true;
      continue;
    }
    const methodStrip = s.match(/^([\s\S]+?)\s*\.\s*(?:iter|into_iter|iter_mut|cloned|copied|rev)\s*\(\s*\)$/);
    if (methodStrip?.[1]) {
      s = methodStrip[1].trim();
      changed = true;
    }
  }
  if (!s) return null;
  if (/\.\s*take\s*\(\s*0(?:[ui](?:8|16|32|64|128|size))?\s*\)$/.test(s)) {
    return 0;
  }
  if (/^(?:::\s*)?(?:(?:std|core)::)?iter::empty(?:::<[\s\S]*?>)?\s*\(\s*\)$/.test(s)) {
    return 0;
  }
  const rangeMatch = s.match(
    /^(\d[\d_]*(?:[ui](?:8|16|32|64|128|size))?)\s*\.\.(=?)\s*(\d[\d_]*(?:[ui](?:8|16|32|64|128|size))?)$/
  );
  if (rangeMatch) {
    const start = parseRustIntLiteral(rangeMatch[1]!);
    const end = parseRustIntLiteral(rangeMatch[3]!);
    if (start !== null && end !== null) {
      return Math.max(0, rangeMatch[2] === '=' ? end - start + 1 : end - start);
    }
  }
  const vecMatch = s.match(/^vec!\s*([(\[{][\s\S]*[)\]}])$/);
  if (vecMatch?.[1]) {
    const body = vecMatch[1];
    const openCh = body[0]!;
    const endIdx =
      openCh === '['
        ? findMatchingBracketEnd(body, 0)
        : openCh === '('
          ? findMatchingParenEnd(body, 0)
          : findMatchingBraceEnd(body, 0);
    if (endIdx === body.length) {
      return countRustSequenceInner(body.slice(1, -1));
    }
  }
  if (s.startsWith('[') && s.endsWith(']') && findMatchingBracketEnd(s, 0) === s.length) {
    return countRustSequenceInner(s.slice(1, -1));
  }
  return null;
}

/**
 * Scans balanced Rust `for <pat> in <iter> { <body> }` loops whose own body (strictly inside `{...}`)
 * contains an `assert*!(` macro, handling `vec!{...}` and `[val; N]` without truncating on `{` or `;`.
 */
function scanRustForAssertLoops(cleaned: string): Array<{ iterExpr: string; inlineCount: number | null }> {
  const results: Array<{ iterExpr: string; inlineCount: number | null }> = [];
  // Scope to `#[...test...]` function bodies when present so non-test helper functions never inflate counts
  const searchRegions: string[] = [];
  const testFnRe = /#\[(?:[\w:]+::)?test(?:\([^)]*\))?\][\s\S]{0,160}?\bfn\s+[A-Za-z0-9_]+\s*\([^)]*\)(?:\s*->[^{]+)?\s*\{/gm;
  let tm: RegExpExecArray | null;
  while ((tm = testFnRe.exec(cleaned)) !== null) {
    const openB = tm.index + tm[0].length - 1;
    const closeB = findMatchingBraceEnd(cleaned, openB);
    if (closeB !== -1) {
      searchRegions.push(cleaned.slice(openB + 1, closeB - 1));
    }
  }
  if (searchRegions.length === 0) searchRegions.push(cleaned);

  for (const region of searchRegions) {
    const forRe = /\bfor\s+[\s\S]{1,80}?\bin\s+/gm;
    let m: RegExpExecArray | null;
    while ((m = forRe.exec(region)) !== null) {
      const iterStart = m.index + m[0].length;
      let i = iterStart;
      let paren = 0;
      let bracket = 0;
      let bodyOpenBrace = -1;
      while (i < region.length && i - iterStart < 320) {
        const c = region[i]!;
        if (c === '(') paren++;
        else if (c === ')') paren = Math.max(0, paren - 1);
        else if (c === '[') bracket++;
        else if (c === ']') bracket = Math.max(0, bracket - 1);
        else if (c === '{' && paren === 0 && bracket === 0) {
          // If preceded immediately by `vec!`, this `{` starts `vec!{...}` (part of iterator, NOT loop body!)
          const beforeBrace = region.slice(iterStart, i).trimEnd();
          if (/(?:^|[^\w])vec!$/.test(beforeBrace)) {
            const vecEnd = findMatchingBraceEnd(region, i);
            if (vecEnd === -1) break;
            i = vecEnd;
            continue;
          }
          bodyOpenBrace = i;
          break;
        } else if (c === ';' && paren === 0 && bracket === 0) {
          break;
        }
        i++;
      }
      if (bodyOpenBrace === -1) continue;
      const bodyCloseBrace = findMatchingBraceEnd(region, bodyOpenBrace);
      if (bodyCloseBrace === -1) continue;
      const body = region.slice(bodyOpenBrace + 1, bodyCloseBrace - 1);
      if (!/\b(?:debug_)?assert(?:_eq|_ne)?!\s*\(/.test(body)) continue;
      const iterExpr = region.slice(iterStart, bodyOpenBrace).trim();
      results.push({ iterExpr, inlineCount: evaluateRustInlineIteratorCount(iterExpr) });
    }
  }
  return results;
}

/**
 * Returns true if the test file contains a genuine parameterized / table-driven test
 * construct (outside comments & string literal bodies).
 */
export function hasParameterizedTestConstruct(content: string, filePath?: string): boolean {
  const lang = detectCountLang(filePath);
  const cleaned =
    lang === 'unknown'
      ? stripCommentsPreservingLiterals(content.replace(/\r\n/g, '\n'), 'c-family')
      : stripCommentsAndStringBodies(content, lang);

  if (lang === 'js' || lang === 'unknown') {
    if (
      /(?:^|[^\w.])(?:it|test)(?:\.(?:only|concurrent|sequential|fails))?\.(?:each|for)\s*(?:<[^>]+>)?\s*(?:\(|`)/m.test(
        cleaned
      )
    ) {
      return true;
    }
  }
  if (lang === 'python' || lang === 'unknown') {
    if (/@pytest\.mark\.parametrize\b|\bself\.subTest\s*\(/.test(cleaned)) {
      return true;
    }
  }
  if (lang === 'csharp' || lang === 'unknown') {
    if (/\[(?:Theory|TestCase|TestCaseSource|DataRow|DynamicData)\b/.test(cleaned)) {
      return true;
    }
  }
  if (lang === 'java' || lang === 'kotlin' || lang === 'unknown') {
    if (/@(?:ParameterizedTest|RepeatedTest|MethodSource|ValueSource|CsvSource)\b/.test(cleaned)) {
      return true;
    }
  }
  if (lang === 'cpp' || lang === 'unknown') {
    if (/\b(?:TEST_P|TYPED_TEST|INSTANTIATE_TEST_SUITE_P)\s*\(/.test(cleaned)) {
      return true;
    }
  }
  if (lang === 'go' || lang === 'unknown') {
    // Require genuine range-loop table-driven `for ... range ... { ... t.Run(...) }` (blocks dead `for i:=0; i<0` loops!)
    if (/\bfor\b[^;\n{]*\brange\b[\s\S]{0,220}\bt\.Run\s*\(/.test(cleaned)) {
      return true;
    }
  }
  if (lang === 'rust' || lang === 'unknown') {
    for (const loop of scanRustForAssertLoops(cleaned)) {
      if (loop.inlineCount !== null && loop.inlineCount <= 0) continue;
      return true;
    }
  }
  return false;
}

function findMatchingBracketEnd(text: string, openIdx: number): number {
  if (openIdx < 0 || text[openIdx] !== '[') return -1;
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '[') depth++;
    else if (text[i] === ']') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

export function analyzeParameterizedTestCases(
  content: string,
  filePath?: string
): ParameterizedAnalysis {
  const baseCount = countTestCases(content, filePath);
  if (baseCount === 0) return { effectiveCases: 0, hasExplicitInlineTable: false };

  const lang = detectCountLang(filePath);
  if (lang === 'unknown') return { effectiveCases: baseCount, hasExplicitInlineTable: false };

  const cleaned = stripCommentsAndStringBodies(content, lang);
  let delta = 0;
  let hasExplicitInlineTable = false;

  if (lang === 'js') {
    const lexOpts = filePath ? detectLexOptions(filePath) : {};
    const commentFree = stripCommentsPreservingLiterals(
      content.replace(/\r\n/g, '\n'),
      'c-family',
      lexOpts
    );
    const arrayRe =
      /(?:^|[^\w.])(?:it|test)(?:\.(?:only|concurrent|sequential|fails))?\.(?:each|for)\s*(?:<[^>]+>)?\s*\(/gm;
    let m: RegExpExecArray | null;
    while ((m = arrayRe.exec(cleaned)) !== null) {
      const openParen = m.index + m[0].length - 1;
      const closeParen = findMatchingParenEnd(cleaned, openParen);
      if (closeParen === -1) continue;
      const argInner = cleaned.slice(openParen + 1, closeParen - 1).trim();
      if (argInner.startsWith('[')) {
        const closeBr = findMatchingBracketEnd(argInner, 0);
        if (closeBr !== -1) {
          hasExplicitInlineTable = true;
          const rows = countTopLevelCommaElements(argInner.slice(1, closeBr - 1));
          delta += rows - 1;
        }
      }
    }
    const tmplRe =
      /(?:^|[^\w.])(?:it|test)(?:\.(?:only|concurrent|sequential|fails))?\.(?:each|for)\s*(?:<[^>]+>)?\s*`([\s\S]*?)`/gm;
    while ((m = tmplRe.exec(commentFree)) !== null) {
      hasExplicitInlineTable = true;
      const rawLines = m[1]!
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => Boolean(l) && !/^(?:\/\/|#|\/\*|\*|-+\s*(?:\||$))/.test(l));
      const header = rawLines[0] ?? '';
      const headerHasPipes = header.includes('|');
      const dataLines = rawLines.slice(1).filter((l) => !headerHasPipes || l.includes('|'));
      delta += dataLines.length - 1;
    }
    return { effectiveCases: Math.max(0, baseCount + delta), hasExplicitInlineTable };
  }

  if (lang === 'python') {
    const paramRe = /@pytest\.mark\.parametrize\s*\(/gm;
    let m: RegExpExecArray | null;
    while ((m = paramRe.exec(cleaned)) !== null) {
      const openParen = m.index + m[0].length - 1;
      const closeParen = findMatchingParenEnd(cleaned, openParen);
      if (closeParen === -1) continue;
      const inside = cleaned.slice(openParen + 1, closeParen - 1);
      let depth = 0;
      let commaIdx = -1;
      for (let i = 0; i < inside.length; i++) {
        const ch = inside[i]!;
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
        else if (ch === ',' && depth === 0) {
          commaIdx = i;
          break;
        }
      }
      if (commaIdx === -1) continue;
      const secondArg = inside
        .slice(commaIdx + 1)
        .trim()
        .replace(/^argvalues\s*=\s*/, '');
      if (secondArg.startsWith('[')) {
        const endBr = findMatchingBracketEnd(secondArg, 0);
        if (endBr !== -1) {
          hasExplicitInlineTable = true;
          const rows = countTopLevelCommaElements(secondArg.slice(1, endBr - 1));
          delta += rows - 1;
        }
      } else if (secondArg.startsWith('(')) {
        const endP = findMatchingParenEnd(secondArg, 0);
        if (endP !== -1) {
          hasExplicitInlineTable = true;
          const rows = countTopLevelCommaElements(secondArg.slice(1, endP - 1));
          delta += rows - 1;
        }
      }
    }
    return { effectiveCases: Math.max(0, baseCount + delta), hasExplicitInlineTable };
  }

  if (lang === 'csharp') {
    // Group contiguous attribute stacks per method so ordinary `[TestMethod]`/`[Fact]` never subtract from `[DataRow]`/`[InlineData]`
    const lines = cleaned.split('\n');
    let stackDataRows = 0;
    let stackHasMethodAttr = false;
    const flushStack = () => {
      if (stackDataRows > 0) {
        hasExplicitInlineTable = true;
        delta += stackDataRows - (stackHasMethodAttr ? 1 : 0);
      }
      stackDataRows = 0;
      stackHasMethodAttr = false;
    };
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('[')) {
        const dataMatches = trimmed.match(/\[(?:InlineData|TestCase|DataRow)\s*\(/g);
        if (dataMatches) stackDataRows += dataMatches.length;
        if (/\[(?:Theory|TestMethod|Test)\b/.test(trimmed)) stackHasMethodAttr = true;
      } else {
        flushStack();
      }
    }
    flushStack();
    return { effectiveCases: Math.max(0, baseCount + delta), hasExplicitInlineTable };
  }

  if (lang === 'java' || lang === 'kotlin') {
    const srcRe = /@(?:CsvSource|ValueSource)\s*\(/gm;
    let m: RegExpExecArray | null;
    while ((m = srcRe.exec(cleaned)) !== null) {
      const openParen = m.index + m[0].length - 1;
      const closeParen = findMatchingParenEnd(cleaned, openParen);
      if (closeParen === -1) continue;
      hasExplicitInlineTable = true;
      const inner = cleaned.slice(openParen + 1, closeParen - 1);
      const braceStart = inner.indexOf('{');
      if (braceStart !== -1) {
        const braceEnd = findMatchingBraceEnd(inner, braceStart);
        if (braceEnd !== -1) {
          const rows = countTopLevelCommaElements(inner.slice(braceStart + 1, braceEnd - 1));
          delta += rows - 1;
          continue;
        }
      }
      const rows = countTopLevelCommaElements(inner);
      delta += rows - 1;
    }
    return { effectiveCases: Math.max(0, baseCount + delta), hasExplicitInlineTable };
  }

  if (lang === 'go') {
    // Strictly scope table-slice counting INSIDE `func Test*(...) { ... }` blocks that also run `for ... range ... { t.Run(...) }`
    const funcRe = /\bfunc\s+Test[A-Za-z0-9_]+\s*\([^)]*\)\s*\{/gm;
    let fm: RegExpExecArray | null;
    while ((fm = funcRe.exec(cleaned)) !== null) {
      const openBrace = fm.index + fm[0].length - 1;
      const closeBrace = findMatchingBraceEnd(cleaned, openBrace);
      if (closeBrace === -1) continue;
      const body = cleaned.slice(openBrace + 1, closeBrace - 1);
      if (!/\bfor\b[^;\n{]*\brange\b[\s\S]*\bt\.Run\s*\(/.test(body)) continue;
      const tableRe = /\[\s*\]struct\s*\{[\s\S]*?\}\s*\{/gm;
      let tm: RegExpExecArray | null;
      while ((tm = tableRe.exec(body)) !== null) {
        const tOpen = tm.index + tm[0].length - 1;
        const tClose = findMatchingBraceEnd(body, tOpen);
        if (tClose === -1) continue;
        hasExplicitInlineTable = true;
        const rows = countTopLevelCommaElements(body.slice(tOpen + 1, tClose - 1));
        delta += rows - 1;
      }
    }
    return { effectiveCases: Math.max(0, baseCount + delta), hasExplicitInlineTable };
  }

  if (lang === 'rust') {
    for (const loop of scanRustForAssertLoops(cleaned)) {
      if (loop.inlineCount !== null) {
        hasExplicitInlineTable = true;
        delta += loop.inlineCount - 1;
      }
    }
    return { effectiveCases: Math.max(0, baseCount + delta), hasExplicitInlineTable };
  }

  return { effectiveCases: baseCount, hasExplicitInlineTable: false };
}

export function estimateEffectiveParameterizedCaseCount(
  content: string,
  filePath?: string
): number {
  return analyzeParameterizedTestCases(content, filePath).effectiveCases;
}
