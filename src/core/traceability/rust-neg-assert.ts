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

function splitTopLevelLogicalClauses(expr: string): string[] {
  const clauses: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]!;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && ((c === '&' && expr[i + 1] === '&') || (c === '|' && expr[i + 1] === '|'))) {
      clauses.push(expr.slice(start, i).trim());
      start = i + 2;
      i++;
    }
  }
  clauses.push(expr.slice(start).trim());
  return clauses.filter(Boolean);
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

  const cmpMatch = expr.match(/^([\s\S]+?)\s*(==|!=)\s*([\s\S]+)$/);
  if (cmpMatch) {
    const lhs = unwrapOuterParens(cmpMatch[1]!);
    const op = cmpMatch[2]!;
    const rhs = unwrapOuterParens(cmpMatch[3]!);
    const evaluatePair = (valExpr: string, boolLit: string): boolean => {
      const targetBool = (boolLit === 'true') === (op === '==');
      const effectiveTarget = negated ? !targetBool : targetBool;
      if (isRustNegativeBooleanClause(valExpr)) return effectiveTarget;
      const inner = unwrapOuterParens(valExpr);
      if (/\.is_ok\s*\(\s*\)$/.test(inner) || /^matches!\s*\([\s\S]*\bOk\s*\(/.test(inner)) {
        return !effectiveTarget;
      }
      return false;
    };
    if (rhs === 'true' || rhs === 'false') return evaluatePair(lhs, rhs);
    if (lhs === 'true' || lhs === 'false') return evaluatePair(rhs, lhs);
  }

  if (negated) {
    return (
      /\.is_ok\s*\(\s*\)$/.test(expr) ||
      /^matches!\s*\([\s\S]*\bOk\s*\(/.test(expr)
    );
  }
  return (
    /\.is_err\s*\(\s*\)$/.test(expr) ||
    /^matches!\s*\([\s\S]*\bErr\s*\(/.test(expr)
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
      if (!expr) continue;
      const clauses = splitTopLevelLogicalClauses(expr);
      if (clauses.some((clause) => isRustNegativeBooleanClause(clause))) {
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
        isErrPattern(lhs) ||
        isErrPattern(rhs);
      if (eqNeg) count++;
    } else if (kind === '_ne') {
      const neNeg =
        (isRustNegativeBooleanClause(lhs) && rhs === 'false') ||
        (isRustNegativeBooleanClause(rhs) && lhs === 'false') ||
        (isIsOk(lhs) && rhs === 'true') ||
        (isIsOk(rhs) && lhs === 'true') ||
        isOkPattern(lhs) ||
        isOkPattern(rhs);
      if (neNeg) count++;
    }
  }

  return count;
}
