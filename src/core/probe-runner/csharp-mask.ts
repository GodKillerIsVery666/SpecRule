/**
 * Stack-aware C# lexical masker that masks comments (`//`, `/* ... *\/`) and ALL C#
 * string/char literal forms — including regular `"..."`, verbatim `@"..."`,
 * interpolated `$"..."`, verbatim-interpolated `$@"..."` / `@$"..."`, and raw/interpolated
 * raw `$*"""+..."""+` strings with nested `{ ... }` expression holes — preserving newlines.
 * Honors ECMA-334 §6.5.5 / §6.5.10 raw `pp-message` directives (`#region`/`#endregion`/`#warning`/`#error`).
 */
export function maskCSharpCommentsAndStrings(raw: string): string {
  const src = raw.replace(/\r\n/g, '\n');
  const len = src.length;
  const out: string[] = [];

  const pushBlank = (start: number, end: number): void => {
    for (let k = start; k < end; k++) {
      out.push(src[k] === '\n' ? '\n' : ' ');
    }
  };

  const scanInterpolationHole = (startIdx: number, closeBraceCount: number): number => {
    let i = startIdx;
    let nestedBraces = 0;
    let nestedParens = 0;
    let nestedBrackets = 0;
    const closeDelim = '}'.repeat(closeBraceCount);

    while (i < len) {
      const ch = src[i]!;
      const next = i + 1 < len ? src[i + 1]! : '';

      if (
        ch === '}' &&
        nestedBraces === 0 &&
        nestedParens === 0 &&
        nestedBrackets === 0 &&
        src.slice(i, i + closeBraceCount) === closeDelim
      ) {
        pushBlank(i, i + closeBraceCount);
        return i + closeBraceCount;
      }

      const nextAfterLit = tryScanCommentOrLiteral(i);
      if (nextAfterLit !== -1) {
        i = nextAfterLit;
        continue;
      }

      if (ch === ':' && next === ':') {
        pushBlank(i, i + 2);
        i += 2;
        continue;
      }

      if (ch === ':' && nestedBraces === 0 && nestedParens === 0 && nestedBrackets === 0) {
        out.push(' ');
        i++;
        while (i < len) {
          if (src.slice(i, i + closeBraceCount) === closeDelim) {
            pushBlank(i, i + closeBraceCount);
            return i + closeBraceCount;
          }
          out.push(src[i] === '\n' ? '\n' : ' ');
          i++;
        }
        return i;
      }

      if (ch === '{') nestedBraces++;
      else if (ch === '}' && nestedBraces > 0) nestedBraces--;
      else if (ch === '(') nestedParens++;
      else if (ch === ')' && nestedParens > 0) nestedParens--;
      else if (ch === '[') nestedBrackets++;
      else if (ch === ']' && nestedBrackets > 0) nestedBrackets--;

      out.push(ch === '\n' ? '\n' : ' ');
      i++;
    }
    return i;
  };

  const scanRawString = (startIdx: number, dollarCount: number, quoteCount: number): number => {
    const closing = '"'.repeat(quoteCount);
    pushBlank(startIdx, startIdx + dollarCount + quoteCount);
    let i = startIdx + dollarCount + quoteCount;
    while (i < len) {
      if (src.slice(i, i + quoteCount) === closing) {
        pushBlank(i, i + quoteCount);
        return i + quoteCount;
      }
      if (dollarCount > 0 && src[i] === '{') {
        let braceRun = 0;
        while (i + braceRun < len && src[i + braceRun] === '{') braceRun++;
        if (braceRun >= dollarCount) {
          pushBlank(i, i + braceRun);
          i = scanInterpolationHole(i + braceRun, dollarCount);
          continue;
        }
        pushBlank(i, i + braceRun);
        i += braceRun;
        continue;
      }
      out.push(src[i] === '\n' ? '\n' : ' ');
      i++;
    }
    return i;
  };

  const scanQuotedString = (
    startIdx: number,
    prefixLen: number,
    verbatim: boolean,
    interpolated: boolean
  ): number => {
    pushBlank(startIdx, startIdx + prefixLen);
    let i = startIdx + prefixLen;
    while (i < len) {
      const ch = src[i]!;
      const next = i + 1 < len ? src[i + 1]! : '';

      if (interpolated && ch === '{') {
        if (next === '{') {
          pushBlank(i, i + 2);
          i += 2;
          continue;
        }
        out.push(' ');
        i = scanInterpolationHole(i + 1, 1);
        continue;
      }
      if (interpolated && ch === '}' && next === '}') {
        pushBlank(i, i + 2);
        i += 2;
        continue;
      }

      if (verbatim) {
        if (ch === '"') {
          if (next === '"') {
            pushBlank(i, i + 2);
            i += 2;
            continue;
          }
          out.push(' ');
          return i + 1;
        }
        out.push(ch === '\n' ? '\n' : ' ');
        i++;
        continue;
      }

      if (ch === '\\' && i + 1 < len) {
        pushBlank(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '"') {
        out.push(' ');
        return i + 1;
      }
      if (ch === '\n') {
        out.push('\n');
        return i + 1;
      }
      out.push(' ');
      i++;
    }
    return i;
  };

  const tryScanCommentOrLiteral = (i: number): number => {
    const ch = src[i]!;
    const next = i + 1 < len ? src[i + 1]! : '';
    const next2 = i + 2 < len ? src[i + 2]! : '';

    if (ch === '/' && next === '/') {
      let j = i + 2;
      while (j < len && src[j] !== '\n') j++;
      pushBlank(i, j);
      if (j < len && src[j] === '\n') {
        out.push('\n');
        j++;
      }
      return j;
    }

    if (ch === '/' && next === '*') {
      let j = i + 2;
      while (j < len) {
        if (src[j] === '*' && j + 1 < len && src[j + 1] === '/') {
          j += 2;
          break;
        }
        j++;
      }
      pushBlank(i, j);
      return j;
    }

    if (ch === '$' || ch === '"') {
      let d = 0;
      while (i + d < len && src[i + d] === '$') d++;
      let q = 0;
      while (i + d + q < len && src[i + d + q] === '"') q++;
      if (q >= 3) return scanRawString(i, d, q);
    }

    if (
      (ch === '$' && next === '@' && next2 === '"') ||
      (ch === '@' && next === '$' && next2 === '"')
    ) {
      return scanQuotedString(i, 3, true, true);
    }
    if (ch === '@' && next === '"') return scanQuotedString(i, 2, true, false);
    if (ch === '$' && next === '"') return scanQuotedString(i, 2, false, true);
    if (ch === '"') return scanQuotedString(i, 1, false, false);

    if (ch === "'") {
      let j = i + 1;
      while (j < len) {
        if (src[j] === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (src[j] === "'") {
          j++;
          break;
        }
        if (src[j] === '\n') break;
        j++;
      }
      pushBlank(i, j);
      return j;
    }

    return -1;
  };

  const splitTopLevelPpOp = (expr: string, op: '||' | '&&' | '==' | '!='): string[] => {
    const parts: string[] = [];
    let d = 0;
    let start = 0;
    for (let k = 0; k < expr.length; k++) {
      const c = expr[k]!;
      if (c === '(') d++;
      else if (c === ')') d = Math.max(0, d - 1);
      else if (d === 0 && expr.slice(k, k + 2) === op) {
        parts.push(expr.slice(start, k).trim());
        start = k + 2;
        k++;
      }
    }
    if (parts.length > 0) parts.push(expr.slice(start).trim());
    return parts;
  };

  // Kleene 3-valued static preprocessor evaluator (true | false | null=unknown symbol)
  const evalStaticPpCond = (rawExpr: string): boolean | null => {
    let s = rawExpr
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/.*$/, '')
      .trim();
    while (s.startsWith('(') && s.endsWith(')')) {
      let d = 0;
      let balanced = true;
      for (let k = 0; k < s.length - 1; k++) {
        if (s[k] === '(') d++;
        else if (s[k] === ')') {
          d--;
          if (d === 0) {
            balanced = false;
            break;
          }
        }
      }
      if (!balanced) break;
      s = s.slice(1, -1).trim();
    }
    if (!s) return null;

    const orParts = splitTopLevelPpOp(s, '||');
    if (orParts.length > 1) {
      let sawUnknown = false;
      for (const p of orParts) {
        const v = evalStaticPpCond(p);
        if (v === true) return true;
        if (v === null) sawUnknown = true;
      }
      return sawUnknown ? null : false;
    }

    const andParts = splitTopLevelPpOp(s, '&&');
    if (andParts.length > 1) {
      let sawUnknown = false;
      for (const p of andParts) {
        const v = evalStaticPpCond(p);
        if (v === false) return false;
        if (v === null) sawUnknown = true;
      }
      return sawUnknown ? null : true;
    }

    const eqParts = splitTopLevelPpOp(s, '==');
    if (eqParts.length === 2) {
      const l = evalStaticPpCond(eqParts[0]!);
      const r = evalStaticPpCond(eqParts[1]!);
      return l !== null && r !== null ? l === r : null;
    }
    const neParts = splitTopLevelPpOp(s, '!=');
    if (neParts.length === 2) {
      const l = evalStaticPpCond(neParts[0]!);
      const r = evalStaticPpCond(neParts[1]!);
      return l !== null && r !== null ? l !== r : null;
    }

    if (s.startsWith('!')) {
      const inner = evalStaticPpCond(s.slice(1));
      return inner === null ? null : !inner;
    }
    if (s === 'true') return true;
    if (s === 'false') return false;
    return null;
  };

  interface PpFrame {
    parentActive: boolean;
    active: boolean;
    anyBranchTaken: boolean;
  }
  const ppStack: PpFrame[] = [];
  const isBranchActive = (): boolean => ppStack.length === 0 || ppStack[ppStack.length - 1]!.active;

  let i = 0;
  let atLineStart = true;
  while (i < len) {
    if (atLineStart && src[i] === '#') {
      let lineEnd = src.indexOf('\n', i);
      if (lineEnd === -1) lineEnd = len;
      const ppSlice = src.slice(i, lineEnd);
      const ifMatch = ppSlice.match(/^#\s*if\b([\s\S]*)$/);
      const elifMatch = ppSlice.match(/^#\s*elif\b([\s\S]*)$/);
      const elseMatch = /^#\s*else\b/.test(ppSlice);
      const endifMatch = /^#\s*endif\b/.test(ppSlice);

      if (ifMatch || elifMatch || elseMatch || endifMatch) {
        let keepDirectiveLine = true;
        if (ifMatch) {
          const parentActive = isBranchActive();
          keepDirectiveLine = parentActive;
          if (!parentActive) {
            ppStack.push({ parentActive: false, active: false, anyBranchTaken: true });
          } else {
            const condVal = evalStaticPpCond(ifMatch[1] ?? '');
            if (condVal === false) {
              ppStack.push({ parentActive: true, active: false, anyBranchTaken: false });
            } else if (condVal === true) {
              ppStack.push({ parentActive: true, active: true, anyBranchTaken: true });
            } else {
              // Unknown compile symbol (e.g. #if DEBUG): keep both branches conservatively visible
              ppStack.push({ parentActive: true, active: true, anyBranchTaken: false });
            }
          }
        } else if (elifMatch && ppStack.length > 0) {
          const top = ppStack[ppStack.length - 1]!;
          keepDirectiveLine = top.parentActive;
          if (!top.parentActive || top.anyBranchTaken) {
            top.active = false;
          } else {
            const condVal = evalStaticPpCond(elifMatch[1] ?? '');
            if (condVal === false) {
              top.active = false;
            } else if (condVal === true) {
              top.active = true;
              top.anyBranchTaken = true;
            } else {
              top.active = true;
            }
          }
        } else if (elseMatch && ppStack.length > 0) {
          const top = ppStack[ppStack.length - 1]!;
          keepDirectiveLine = top.parentActive;
          top.active = top.parentActive && !top.anyBranchTaken;
          top.anyBranchTaken = true;
        } else if (endifMatch && ppStack.length > 0) {
          const popped = ppStack.pop()!;
          keepDirectiveLine = popped.parentActive;
        }
        // Preserve outer `#if`/`#elif`/`#else`/`#endif` directive lines so downstream C# namespace
        // scanners (`csharp-lexer.ts`) still track conditional `#if NET8_0 ... #else ... #endif` forks
        if (keepDirectiveLine) {
          out.push(ppSlice);
        } else {
          pushBlank(i, lineEnd);
        }
        i = lineEnd;
        if (i < len && src[i] === '\n') {
          out.push('\n');
          i++;
        }
        atLineStart = true;
        continue;
      }

      if (isBranchActive() && /^#\s*(?:region|endregion|warning|error)\b/.test(ppSlice)) {
        out.push(ppSlice);
        i = lineEnd;
        if (i < len && src[i] === '\n') {
          out.push('\n');
          i++;
        }
        atLineStart = true;
        continue;
      }
    }

    if (!isBranchActive()) {
      let lineEnd = src.indexOf('\n', i);
      if (lineEnd === -1) lineEnd = len;
      pushBlank(i, lineEnd);
      i = lineEnd;
      if (i < len && src[i] === '\n') {
        out.push('\n');
        i++;
      }
      atLineStart = true;
      continue;
    }

    const nextIdx = tryScanCommentOrLiteral(i);
    if (nextIdx !== -1) {
      atLineStart = nextIdx > 0 && src[nextIdx - 1] === '\n';
      i = nextIdx;
      continue;
    }
    const ch = src[i]!;
    out.push(ch);
    if (ch === '\n') atLineStart = true;
    else if (ch !== ' ' && ch !== '\t' && ch !== '\r') atLineStart = false;
    i++;
  }

  return out.join('');
}
