import {
  isHttp4xx5xxValue,
  isHttpStatusContextExpr,
  isRustHttpNegativeComparison,
  isRustHttpRangeContains
} from './http-neg-assert.js';

/**
 * Splits top-level comma-separated arguments inside balanced `( ... )` (on comment/string-stripped code),
 * returning each argument's `[startOffset, endOffset]` span relative to `src`.
 */
function splitBalancedMacroArgs(src: string, openIdx: number, closeIdx: number): Array<[number, number]> {
  const args: Array<[number, number]> = [];
  let depth = 0;
  let argStart = openIdx + 1;
  for (let j = openIdx + 1; j < closeIdx; j++) {
    const c = src[j]!;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      args.push([argStart, j]);
      argStart = j + 1;
    }
  }
  if (argStart <= closeIdx) {
    args.push([argStart, closeIdx]);
  }
  return args;
}

function findBalancedCloseParen(src: string, openIdx: number): number {
  let depth = 0;
  for (let j = openIdx; j < src.length; j++) {
    const c = src[j]!;
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

function unwrapOuterParens(raw: string): string {
  let s = raw.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    if (findBalancedCloseParen(s, 0) !== s.length - 1) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function splitTopLevelBinaryOp(expr: string, op: '||' | '&&' | '|' | '&' | '^'): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  const ch = op[0]!;
  const isDouble = op.length === 2;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]!;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0 && c === ch) {
      if (isDouble) {
        if (expr[i + 1] === ch) {
          parts.push(expr.slice(start, i).trim());
          start = i + 2;
          i++;
        }
      } else {
        const prev = i > 0 ? expr[i - 1] : '';
        const next = i + 1 < expr.length ? expr[i + 1] : '';
        if (prev !== ch && next !== ch && next !== '=') {
          parts.push(expr.slice(start, i).trim());
          start = i + 1;
        }
      }
    }
  }
  parts.push(expr.slice(start).trim());
  return parts.filter(Boolean);
}

/**
 * Evaluates a top-level Rust `assert!(expr)` boolean expression respecting `||`, `|`, `^`, `&&`, `&`
 * precedence: disjunctions (`||` and non-short-circuiting bool `|`) require EVERY branch to assert
 * a negative condition; XOR (`^`) is never guaranteed negative; conjunctions (`&&`, `&`) require
 * AT LEAST ONE conjunct to assert a negative condition.
 */
function isRustNegativeAssertExpr(rawExpr: string): boolean {
  const expr = unwrapOuterParens(rawExpr);
  if (!expr) return false;
  // Exact Rust operator precedence from lowest to highest: `||` < `&&` < `|` < `^` < `&`
  const orParts = splitTopLevelBinaryOp(expr, '||');
  if (orParts.length > 1) {
    return orParts.every((branch) => isRustNegativeAssertExpr(branch));
  }
  const andParts = splitTopLevelBinaryOp(expr, '&&');
  if (andParts.length > 1) {
    return andParts.some((conj) => isRustNegativeAssertExpr(conj));
  }
  const bitOrParts = splitTopLevelBinaryOp(expr, '|');
  if (bitOrParts.length > 1) {
    return bitOrParts.every((branch) => isRustNegativeAssertExpr(branch));
  }
  const xorParts = splitTopLevelBinaryOp(expr, '^');
  if (xorParts.length > 1) {
    return false;
  }
  const bitAndParts = splitTopLevelBinaryOp(expr, '&');
  if (bitAndParts.length > 1) {
    return bitAndParts.some((conj) => isRustNegativeAssertExpr(conj));
  }
  return isRustNegativeBooleanClause(expr);
}

function isRustMatchesMacroTargeting(expr: string, kind: 'Err' | 'Ok'): boolean {
  const m = expr.match(/^matches!\s*\(/);
  if (!m) return false;
  const openIdx = m[0].length - 1;
  const closeIdx = findBalancedCloseParen(expr, openIdx);
  if (closeIdx !== expr.length - 1) return false;
  const args = splitBalancedMacroArgs(expr, openIdx, closeIdx);
  if (args.length < 2) return false;
  const patRaw = expr.slice(args[1]![0], args[1]![1]).trim().replace(/^\|\s*/, '');
  if (!patRaw) return false;
  const alternatives = splitTopLevelBinaryOp(patRaw, '|');
  if (alternatives.length === 0) return false;
  if (kind === 'Err') {
    // Every or-pattern alternative MUST match `Err(...)` (rejects `Err(_) | Ok(_)` and `Err(_) | _`)
    return alternatives.every((alt) => /^Err\s*\(/.test(alt.trim()));
  }
  // Negated `!matches!(res, pat)` is negative if at least one unconditional `Ok(...)` alternative exists
  return alternatives.some((alt) => /^Ok\s*\(/.test(alt.trim()) && !/\bif\b/.test(alt));
}

/** Evaluates whether a single Rust boolean clause asserts an error/negative condition (not a negated positive check). */
function isRustNegativeBooleanClause(rawClause: string): boolean {
  let expr = unwrapOuterParens(rawClause);
  let negated = false;
  while (expr.startsWith('!')) {
    negated = !negated;
    expr = unwrapOuterParens(expr.slice(1));
  }
  if (!expr) return false;

  const cmpMatch = expr.match(/^([\s\S]+?)\s*(==|!=|>=|>)\s*([\s\S]+)$/);
  if (cmpMatch) {
    const lhs = unwrapOuterParens(cmpMatch[1]!);
    const op = cmpMatch[2]! as '==' | '!=' | '>=' | '>';
    const rhs = unwrapOuterParens(cmpMatch[3]!);
    if (!negated && isRustHttpNegativeComparison(lhs, op, rhs)) {
      return true;
    }
    if (op === '==' || op === '!=') {
      const evaluatePair = (valExpr: string, boolLit: string): boolean => {
        const targetBool = (boolLit === 'true') === (op === '==');
        const effectiveTarget = negated ? !targetBool : targetBool;
        if (isRustNegativeBooleanClause(valExpr)) return effectiveTarget;
        const inner = unwrapOuterParens(valExpr);
        if (/\.is_ok\s*\(\s*\)$/.test(inner) || isRustMatchesMacroTargeting(inner, 'Ok')) {
          return !effectiveTarget;
        }
        return false;
      };
      if (rhs === 'true' || rhs === 'false') return evaluatePair(lhs, rhs);
      if (lhs === 'true' || lhs === 'false') return evaluatePair(rhs, lhs);
    }
  }

  // Reject unsplit compound bitwise/logical operators inside a single leaf clause
  if (
    splitTopLevelBinaryOp(expr, '||').length > 1 ||
    splitTopLevelBinaryOp(expr, '|').length > 1 ||
    splitTopLevelBinaryOp(expr, '^').length > 1 ||
    splitTopLevelBinaryOp(expr, '&&').length > 1 ||
    splitTopLevelBinaryOp(expr, '&').length > 1
  ) {
    return false;
  }

  if (negated) {
    return (
      /\.is_ok\s*\(\s*\)$/.test(expr) ||
      isRustMatchesMacroTargeting(expr, 'Ok')
    );
  }
  return (
    /\.is_err\s*\(\s*\)$/.test(expr) ||
    isRustMatchesMacroTargeting(expr, 'Err') ||
    isRustHttpRangeContains(expr)
  );
}

/**
 * Expands incremental line-level Rust diff selections (`lineNums`, 1-based) to include the
 * enclosing balanced `assert!(...)` / `assert_eq!(...)` / `assert_ne!(...)` / `debug_assert*!(...)` /
 * `#[should_panic(...)]` span ONLY when a changed line overlaps the assertion condition/comparison
 * arguments (not merely trailing format/failure message strings), using non-overlapping character
 * interval merge so adjacent untouched statements on boundary lines are never leaked.
 */
export function extractLinesWithRustAssertionContext(
  cleanedLines: readonly string[],
  lineNums: ReadonlySet<number>,
  relPath: string
): string {
  const sortedLines = Array.from(lineNums)
    .filter((ln) => ln >= 1 && ln <= cleanedLines.length)
    .sort((a, b) => a - b);
  if (sortedLines.length === 0) return '';

  if (!/\.rs$/i.test(relPath)) {
    return sortedLines.map((ln) => cleanedLines[ln - 1] ?? '').join('\n');
  }

  const cleanedFull = cleanedLines.join('\n');
  const lineStarts: number[] = [];
  const lineEnds: number[] = [];
  let cursor = 0;
  for (let i = 0; i < cleanedLines.length; i++) {
    const len = cleanedLines[i]!.length;
    lineStarts.push(cursor);
    lineEnds.push(cursor + len);
    cursor += len + 1;
  }

  const intervals: Array<[number, number]> = sortedLines.map((ln) => [
    lineStarts[ln - 1]!,
    lineEnds[ln - 1]!
  ]);

  const overlapsChangedLine = (spanStart: number, spanEnd: number): boolean => {
    for (const ln of sortedLines) {
      const ls = lineStarts[ln - 1]!;
      const le = lineEnds[ln - 1]!;
      if (le >= spanStart && ls < spanEnd) return true;
    }
    return false;
  };

  const assertRe = /\b(?:debug_)?assert(_eq|_ne)?!\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = assertRe.exec(cleanedFull)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    const closeIdx = findBalancedCloseParen(cleanedFull, openIdx);
    if (closeIdx === -1) continue;
    const args = splitBalancedMacroArgs(cleanedFull, openIdx, closeIdx);
    const isBinary = Boolean(m[1]);
    const condArgIdx = isBinary ? Math.min(1, args.length - 1) : 0;
    const condEnd = args[condArgIdx]?.[1] ?? closeIdx;
    if (overlapsChangedLine(m.index, condEnd)) {
      intervals.push([m.index, closeIdx + 1]);
    }
  }

  const panicAttrRe = /#\s*\[\s*should_panic\b/g;
  while ((m = panicAttrRe.exec(cleanedFull)) !== null) {
    const openBracket = cleanedFull.indexOf('[', m.index);
    if (openBracket === -1) continue;
    let depth = 0;
    let closeBracket = -1;
    for (let j = openBracket; j < cleanedFull.length; j++) {
      const c = cleanedFull[j]!;
      if (c === '[') depth++;
      else if (c === ']') {
        depth--;
        if (depth === 0) {
          closeBracket = j;
          break;
        }
      }
    }
    if (closeBracket === -1) continue;
    if (overlapsChangedLine(m.index, closeBracket + 1)) {
      intervals.push([m.index, closeBracket + 1]);
    }
  }

  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }

  return merged.map(([s, e]) => cleanedFull.slice(s, e)).join('\n');
}

/**
 * Balanced-parenthesis Rust negative assertion counter operating on comment/string-stripped Rust code.
 */
export function countRustExtraNegativeAssertions(cleanedRust: string): number {
  let count = 0;

  const unwrapMatches = cleanedRust.match(/\.(?:unwrap_err|expect_err)\s*\(/g);
  if (unwrapMatches) count += unwrapMatches.length;

  const assertRe = /\b(?:debug_)?assert(_eq|_ne)?!\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = assertRe.exec(cleanedRust)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    const closeIdx = findBalancedCloseParen(cleanedRust, openIdx);
    if (closeIdx === -1) continue;
    const args = splitBalancedMacroArgs(cleanedRust, openIdx, closeIdx).map(([s, e]) =>
      cleanedRust.slice(s, e).trim()
    );
    const kind = m[1] ?? '';

    if (!kind) {
      const expr = args[0] ?? '';
      if (expr && isRustNegativeAssertExpr(expr)) {
        count++;
      }
      continue;
    }

    if (args.length < 2) continue;
    const lhs = unwrapOuterParens(args[0]!);
    const rhs = unwrapOuterParens(args[1]!);
    const isErrPattern = (s: string) => /^Err\s*\(/.test(s);
    const isOkPattern = (s: string) => /^Ok\s*\(/.test(s);
    const isIsOk = (s: string) => /\.is_ok\s*\(\s*\)$/.test(s) && !s.startsWith('!');

    if (kind === '_eq') {
      const eqNeg =
        (isRustNegativeBooleanClause(lhs) && rhs === 'true') ||
        (isRustNegativeBooleanClause(rhs) && lhs === 'true') ||
        (isIsOk(lhs) && rhs === 'false') ||
        (isIsOk(rhs) && lhs === 'false') ||
        isErrPattern(lhs) !== isErrPattern(rhs) ||
        (isHttpStatusContextExpr(lhs) && isHttp4xx5xxValue(rhs)) ||
        (isHttpStatusContextExpr(rhs) && isHttp4xx5xxValue(lhs));
      if (eqNeg) count++;
    } else if (kind === '_ne') {
      const neNeg =
        (isRustNegativeBooleanClause(lhs) && rhs === 'false') ||
        (isRustNegativeBooleanClause(rhs) && lhs === 'false') ||
        (isIsOk(lhs) && rhs === 'true') ||
        (isIsOk(rhs) && lhs === 'true') ||
        isOkPattern(lhs) !== isOkPattern(rhs);
      if (neNeg) count++;
    }
  }

  return count;
}
