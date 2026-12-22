import { findMatchingBraceEnd, findMatchingParenEnd } from '../lexer.js';

export const RESERVED_TEST_HELPER_NAMES = new Set([
  'assert',
  'expect',
  'test',
  'it',
  'describe',
  'context',
  'suite',
  'before',
  'beforeEach',
  'beforeAll',
  'after',
  'afterEach',
  'afterAll',
  'setUp',
  'tearDown',
  'setUpClass',
  'tearDownClass',
  'init',
  'main'
]);

export const DISALLOWED_HELPER_BODY_RE =
  /\b(?:eval|exec|Function|global|globals|locals|vars|nonlocal|globalThis|window|__proto__|prototype|setattr|delattr|builtins|__builtins__|__import__|__dict__|__setitem__|__setattr__|monkeypatch|unsafe|before|beforeEach|beforeAll|after|afterEach|afterAll|skip|only|todo)\b|\b(?:process\.exit|sys\.modules|sys\.exit|os\._exit|os\.Exit|os\.Args|flag\.Set|pytest\.exit|unittest\.mock|Object\.(?:assign|definePropert(?:y|ies)|setPrototypeOf)|Reflect\.|t\.Skip(?:Now|f)?|pytest\.skip|unittest\.skip)\b|(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\]|::[A-Za-z_]\w*)\s*(?:(?:\*\*|\/\/|<<|>>|>>>|\|\||&&|\?\?|[+\-*/%&|^@])?=(?!=)|\+\+|--)|(?:^|[^\w.$])delete\s+[A-Za-z_$][\w$]*|=\s*(?:assert|expect|test|it|describe)\b/;

/**
 * Strictly allowlisted pure Python helper decorators with literal-only arguments
 * (blocks arbitrary expressions, calls, indexing, walrus `:=`, `@pytest.fixture`, `@unittest.skip`, `@patch`, etc.).
 */
const PY_DEC_LITERAL = String.raw`(?:None|True|False|-?\d+(?:\.\d+)?|'[^'\\\n]*'|"[^"\\\n]*")`;
const PY_DEC_ARG = String.raw`(?:[A-Za-z_]\w*\s*=\s*)?${PY_DEC_LITERAL}`;
const SAFE_PYTHON_HELPER_DECORATOR_RE = new RegExp(
  String.raw`^@(?:staticmethod|classmethod|property|(?:functools\.)?(?:lru_cache|cache)|(?:typing\.)?overload|(?:dataclasses\.)?dataclass)(?:\(\s*(?:${PY_DEC_ARG}(?:\s*,\s*${PY_DEC_ARG})*\s*,?\s*)?\))?$`
);
const PYTHON_DATACLASS_DECORATOR_RE = /^@(?:dataclasses\.)?dataclass(?:\(|$)/;
const DISALLOWED_PY_DUNDER_RE =
  /\bdef\s+__(?:new|init_subclass|setattr|delattr|getattribute|del|prepare|post_init)__\b/;

export function isHelperBodySafe(body: string, protectedIds: Set<string>): boolean {
  if (body.includes('<<SR_BLOCK:')) return false;
  if (DISALLOWED_HELPER_BODY_RE.test(body)) return false;

  // 1. Direct, compound, walrus (`:=`), and postfix `++`/`--` writes to protected identifiers
  const writeRe =
    /(?:^|[^\w.$])([A-Za-z_$][\w$]*)\s*(?:(?:\*\*|\/\/|<<|>>|>>>|\|\||&&|\?\?|[+\-*/%&|^@:])?=(?![=>])|\+\+|--)/g;
  let m: RegExpExecArray | null;
  while ((m = writeRe.exec(body)) !== null) {
    if (protectedIds.has(m[1]!)) return false;
  }

  // 2. Prefix `++ident` / `--ident` writes to protected identifiers
  const prefixIncRe = /(?:\+\+|--)\s*([A-Za-z_$][\w$]*)\b/g;
  while ((m = prefixIncRe.exec(body)) !== null) {
    if (protectedIds.has(m[1]!)) return false;
  }

  // 3. Destructuring assignments `({ a: target } = ...)` / `[target] = ...`
  const destructAssignRe = /([\[{][^\]}\n;]*[\]}])\s*=(?![=>])/g;
  while ((m = destructAssignRe.exec(body)) !== null) {
    const lhs = m[1]!;
    const idRe = /\b([A-Za-z_$][\w$]*)\b/g;
    let im: RegExpExecArray | null;
    while ((im = idRe.exec(lhs)) !== null) {
      if (protectedIds.has(im[1]!)) return false;
    }
  }

  return true;
}

/**
 * Advances past a JS/TS single-quoted, double-quoted, or template literal (including multiline
 * templates and balanced `${...}` expressions). Returns index immediately after closing quote,
 * or `-1` if unterminated so malformed literals can NEVER swallow subsequent top-level statements.
 */
function advancePastJsStringLiteral(text: string, startIdx: number): number {
  const quote = text[startIdx]!;
  const n = text.length;
  let i = startIdx + 1;
  if (quote === "'" || quote === '"') {
    while (i < n) {
      const ch = text[i]!;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) return i + 1;
      if (ch === '\n' || ch === '\r') return -1;
      i++;
    }
    return -1;
  }
  if (quote === '`') {
    while (i < n) {
      const ch = text[i]!;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') return i + 1;
      if (ch === '$' && text[i + 1] === '{') {
        const exprEnd = findMatchingBraceEnd(text, i + 1);
        if (exprEnd === -1) return -1;
        i = exprEnd;
        continue;
      }
      i++;
    }
    return -1;
  }
  return startIdx + 1;
}

/**
 * After a JS/TS arrow helper parameter `)`, accepts ONLY:
 * - immediate whitespace + `=>`, OR
 * - whitespace + `:` + valid TypeScript return-type annotation + `=>`.
 * Rejects ternary (`?`), logical (`&&`/`||`), comma, or other top-level expression operators
 * between `)` and `=>` so IIFEs like `const h = (evil()) ? () => 1 : () => 2` are NEVER stripped.
 */
function findArrowTokenAfterParams(text: string, afterCloseParenIdx: number): number {
  let i = afterCloseParenIdx;
  const n = text.length;
  while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n')) i++;
  if (i >= n) return -1;
  if (text[i] === '=' && text[i + 1] === '>') return i;
  if (text[i] !== ':') return -1;
  i++;

  let angleDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  while (i < n) {
    const ch = text[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      const nextIdx = advancePastJsStringLiteral(text, i);
      if (nextIdx === -1) return -1;
      i = nextIdx;
      continue;
    }
    const atTop = angleDepth === 0 && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0;
    if (atTop) {
      if (ch === '=' && text[i + 1] === '>') return i;
      if (
        ch === ';' ||
        ch === '\n' ||
        ch === ',' ||
        ch === '?' ||
        (ch === '&' && text[i + 1] === '&') ||
        (ch === '|' && text[i + 1] === '|')
      ) {
        return -1;
      }
    }
    if (ch === '<') angleDepth++;
    else if (ch === '>' && angleDepth > 0) angleDepth--;
    else if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === '{') braceDepth++;
    else if (ch === '}' && braceDepth > 0) braceDepth--;
    i++;
  }
  return -1;
}

/**
 * Finds the end of a single concise JS/TS arrow helper expression (`const fn = (...) => expr;`).
 * Lexically skips strings & multiline template literals so `;` / `(` / `\n` inside literals behave
 * accurately, and rejects top-level comma `,` multi-declarations (`const a = () => 1, b = evil()`).
 */
function findConciseArrowExprEnd(text: string, bodyStart: number): number {
  let i = bodyStart;
  const n = text.length;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  while (i < n) {
    const ch = text[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      const nextIdx = advancePastJsStringLiteral(text, i);
      if (nextIdx === -1) return -1;
      i = nextIdx;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === '{') braceDepth++;
    else if (ch === '}' && braceDepth > 0) braceDepth--;
    else if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      if (ch === ',') return -1; // Reject multi-declarator `const a = () => 1, b = sideEffect()`
      if (ch === ';') return i + 1;
      if (ch === '\n') return i;
    }
    i++;
  }
  if (parenDepth !== 0 || bracketDepth !== 0 || braceDepth !== 0) return -1;
  return n;
}

/**
 * Advances past optional return-type annotations (e.g., TS `: { id: number; ok: boolean }`,
 * Rust `-> Result<T, E> where ...`, Go `(int, error)`) after a helper's parameter `)` to locate
 * the true function body `{`.
 */
function findHelperBodyOpenBrace(text: string, afterCloseParenIdx: number): number {
  let i = afterCloseParenIdx;
  const n = text.length;
  let seenColonOrArrow = false;
  let angleDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  while (i < n) {
    const ch = text[i]!;
    if (ch === ';') return -1;
    if (ch === ':' && text[i + 1] !== ':') {
      seenColonOrArrow = true;
      i++;
      continue;
    }
    if (ch === '-' && text[i + 1] === '>') {
      seenColonOrArrow = true;
      i += 2;
      continue;
    }
    if (ch === '<') {
      angleDepth++;
      i++;
      continue;
    }
    if (ch === '>') {
      if (angleDepth > 0) angleDepth--;
      i++;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
      i++;
      continue;
    }
    if (ch === '[') {
      bracketDepth++;
      i++;
      continue;
    }
    if (ch === ']') {
      if (bracketDepth > 0) bracketDepth--;
      i++;
      continue;
    }
    if (ch === '{' && angleDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      if (seenColonOrArrow) {
        const closeTypeBrace = findMatchingBraceEnd(text, i);
        if (closeTypeBrace !== -1) {
          let look = closeTypeBrace;
          while (look < n && /\s/.test(text[look]!)) look++;
          if (
            text[look] === '{' ||
            text[look] === '|' ||
            text[look] === '&' ||
            text[look] === '['
          ) {
            i = closeTypeBrace;
            continue;
          }
        }
      }
      return i;
    }
    i++;
  }
  return -1;
}

function collectPythonBlockEnd(lines: readonly string[], startLine: number, indentLen: number): number {
  let endLine = startLine;
  for (let j = startLine + 1; j < lines.length; j++) {
    const nxt = lines[j]!;
    if (nxt.trim() === '') continue;
    const nxtIndent = nxt.match(/^(\s*)/)?.[1]?.length ?? 0;
    if (nxtIndent <= indentLen) break;
    endLine = j;
  }
  return endLine;
}

function inspectContiguousPythonDecorators(
  out: readonly string[],
  indentLen: number
): { decStartInOut: number; allDecoratorsSafe: boolean; hasDataclassDecorator: boolean } {
  let decStartInOut = out.length;
  let allDecoratorsSafe = true;
  let hasDataclassDecorator = false;
  while (decStartInOut > 0) {
    const prevLine = out[decStartInOut - 1]!;
    const prevTrimmed = prevLine.trim();
    if (prevTrimmed === '') break;
    const prevIndent = prevLine.match(/^(\s*)/)?.[1]?.length ?? 0;
    if (!prevTrimmed.startsWith('@') || prevIndent !== indentLen) break;
    if (!SAFE_PYTHON_HELPER_DECORATOR_RE.test(prevTrimmed)) {
      allDecoratorsSafe = false;
    } else if (PYTHON_DATACLASS_DECORATOR_RE.test(prevTrimmed)) {
      hasDataclassDecorator = true;
    }
    decStartInOut--;
  }
  return { decStartInOut, allDecoratorsSafe, hasDataclassDecorator };
}

function isSafePythonDefBlock(blockText: string, protectedIds: Set<string>): boolean {
  const openP = blockText.indexOf('(');
  const closeP = openP !== -1 ? findMatchingParenEnd(blockText, openP) : -1;
  const paramInner = openP !== -1 && closeP !== -1 ? blockText.slice(openP + 1, closeP - 1) : '(';
  if (paramInner.includes('(') || paramInner.includes(':=') || /\blambda\b/.test(paramInner)) {
    return false;
  }
  return isHelperBodySafe(blockText, protectedIds);
}

/**
 * Validates a pure `@dataclass` / `@dataclasses.dataclass` helper class body:
 * allows ONLY typed fields (with literal/non-call defaults), `pass`/`...`, docstrings,
 * and safe non-test/non-dunder helper methods — rejects any class-body executable statements.
 */
function isSafePythonDataclassBody(
  bodyLines: readonly string[],
  protectedIds: Set<string>
): boolean {
  const joined = bodyLines.join('\n');
  if (DISALLOWED_PY_DUNDER_RE.test(joined)) return false;
  if (!isHelperBodySafe(joined, protectedIds)) return false;

  let baseIndent: number | null = null;
  for (let i = 0; i < bodyLines.length; i++) {
    const raw = bodyLines[i]!;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const ind = raw.match(/^(\s*)/)?.[1]?.length ?? 0;
    if (baseIndent === null) baseIndent = ind;
    if (ind < baseIndent) return false;
    if (ind > baseIndent) continue;

    if (trimmed === 'pass' || trimmed === '...') continue;
    if (/^(?:"""[\s\S]*"""|'''[\s\S]*'''|"[^"\n]*"|'[^'\n]*')$/.test(trimmed)) continue;
    // Multi-line triple-quoted class docstring
    if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
      const delim = trimmed.slice(0, 3);
      let closed = false;
      for (let k = i + 1; k < bodyLines.length; k++) {
        if (bodyLines[k]!.includes(delim)) {
          i = k;
          closed = true;
          break;
        }
      }
      if (closed) continue;
      return false;
    }
    if (trimmed.startsWith('@')) {
      if (!SAFE_PYTHON_HELPER_DECORATOR_RE.test(trimmed)) return false;
      continue;
    }
    const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
    if (defMatch) {
      const mName = defMatch[1]!;
      if (mName.startsWith('test_') || RESERVED_TEST_HELPER_NAMES.has(mName)) return false;
      const mEnd = collectPythonBlockEnd(bodyLines, i, ind);
      const mBlock = bodyLines.slice(i, mEnd + 1).join('\n');
      if (!isSafePythonDefBlock(mBlock, protectedIds)) return false;
      i = mEnd;
      continue;
    }
    // Pure dataclass typed field: `name: Type` or `name: Type = <literal/simple non-call default>`
    const fieldMatch = trimmed.match(/^([A-Za-z_]\w*)\s*:\s*([^=\n]+?)(?:\s*=\s*(.+))?$/);
    if (fieldMatch) {
      const fieldName = fieldMatch[1]!;
      const defaultExpr = fieldMatch[3] ?? '';
      if (protectedIds.has(fieldName)) return false;
      if (defaultExpr && (defaultExpr.includes('(') || defaultExpr.includes(':=') || /\blambda\b/.test(defaultExpr))) {
        return false;
      }
      continue;
    }
    return false;
  }
  return baseIndent !== null;
}

/**
 * Strips strictly benign newly added top-level helper functions (`function`, JS/TS `const fn = (...) => ...`,
 * Rust `fn`, Go `func`, Python `def`, and pure `@dataclass` helper classes) from `rebuilt` when comparing
 * GREEN outside-block skeleton against RED, ONLY if the helper does not shadow any protected/RED-referenced
 * symbol, wraps zero RED blocks, and has zero import-time/hook/global side effects.
 */
export function stripBenignAdditiveHelpers(
  rebuilt: string,
  style: 'c-family' | 'python',
  protectedIds: Set<string>
): string {
  if (style === 'python') {
    const lines = rebuilt.split('\n');
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const cur = lines[i]!;
      const defM = cur.match(/^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
      if (defM) {
        const indentLen = defM[1]!.length;
        const fnName = defM[2]!;
        const endLine = collectPythonBlockEnd(lines, i, indentLen);
        const blockText = lines.slice(i, endLine + 1).join('\n');
        const { decStartInOut, allDecoratorsSafe } = inspectContiguousPythonDecorators(out, indentLen);
        if (
          allDecoratorsSafe &&
          !fnName.startsWith('test_') &&
          !protectedIds.has(fnName) &&
          !RESERVED_TEST_HELPER_NAMES.has(fnName) &&
          isSafePythonDefBlock(blockText, protectedIds)
        ) {
          out.length = decStartInOut;
          i = endLine;
          continue;
        }
      }
      // Pure `@dataclass` / `@dataclasses.dataclass` helper class (no metaclass/call bases, pure fields/methods)
      const clsM = cur.match(/^(\s*)class\s+([A-Za-z_]\w*)(?:\s*\(\s*[A-Za-z_][\w.,\s]*\))?\s*:\s*$/);
      if (clsM) {
        const indentLen = clsM[1]!.length;
        const clsName = clsM[2]!;
        const endLine = collectPythonBlockEnd(lines, i, indentLen);
        const { decStartInOut, allDecoratorsSafe, hasDataclassDecorator } =
          inspectContiguousPythonDecorators(out, indentLen);
        if (
          hasDataclassDecorator &&
          allDecoratorsSafe &&
          !clsName.startsWith('Test') &&
          !clsName.endsWith('Test') &&
          !protectedIds.has(clsName) &&
          !RESERVED_TEST_HELPER_NAMES.has(clsName) &&
          isSafePythonDataclassBody(lines.slice(i + 1, endLine + 1), protectedIds)
        ) {
          out.length = decStartInOut;
          i = endLine;
          continue;
        }
      }
      out.push(cur);
    }
    return out.join('\n');
  }

  // c-family: JS/TS `function`, Rust `fn`, Go `func`
  const helperHeaderRe =
    /(?:^|\n)[ \t]*(?:(?:export[ \t]+)?(?:async[ \t]+)?function[ \t]+([A-Za-z_$][\w$]*)[ \t]*(?:<[^>{;]*>)?[ \t]*\(|(?:pub(?:\([^)]*\))?[ \t]+)?(?:async[ \t]+)?fn[ \t]+([A-Za-z_]\w*)(?:<[^>{;]*>)?[ \t]*\(|func[ \t]+([A-Za-z_]\w*)[ \t]*\()/gm;
  const rangesToStrip: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = helperHeaderRe.exec(rebuilt)) !== null) {
    const fnName = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!fnName || protectedIds.has(fnName) || RESERVED_TEST_HELPER_NAMES.has(fnName)) continue;
    const matchStart = m[0]!.startsWith('\n') ? m.index + 1 : m.index;
    const openParen = m.index + m[0]!.length - 1;
    const closeParen = findMatchingParenEnd(rebuilt, openParen);
    if (closeParen === -1) continue;
    const openBrace = findHelperBodyOpenBrace(rebuilt, closeParen);
    if (openBrace === -1) continue;
    const between = rebuilt.slice(closeParen, openBrace);
    if (between.includes('<<SR_BLOCK:')) continue;
    const endIdx = findMatchingBraceEnd(rebuilt, openBrace);
    if (endIdx === -1) continue;
    const fullHelper = rebuilt.slice(matchStart, endIdx);
    if (!isHelperBodySafe(fullHelper, protectedIds)) continue;
    rangesToStrip.push([matchStart, endIdx]);
    helperHeaderRe.lastIndex = endIdx;
  }

  // Strictly benign top-level JS/TS arrow-function helpers:
  // `const helper = (...) => { ... };` and `const helper = (...) => expr;`
  const arrowHelperRe =
    /(?:^|\n)[ \t]*(?:export[ \t]+)?const[ \t]+([A-Za-z_$][\w$]*)(?:[ \t]*:[ \t]*[^=\n;]+)?[ \t]*=[ \t]*(?:async[ \t]+)?(?:<[^>{;]*>[ \t]*)?\(/gm;
  let am: RegExpExecArray | null;
  while ((am = arrowHelperRe.exec(rebuilt)) !== null) {
    const fnName = (am[1] ?? '').trim();
    if (!fnName || protectedIds.has(fnName) || RESERVED_TEST_HELPER_NAMES.has(fnName)) continue;
    const matchStart = am[0]!.startsWith('\n') ? am.index + 1 : am.index;
    const openParen = am.index + am[0]!.length - 1;
    const closeParen = findMatchingParenEnd(rebuilt, openParen);
    if (closeParen === -1) continue;
    const arrowIdx = findArrowTokenAfterParams(rebuilt, closeParen);
    if (arrowIdx === -1) continue;
    const between = rebuilt.slice(closeParen, arrowIdx);
    if (between.includes('<<SR_BLOCK:')) continue;
    let bodyStart = arrowIdx + 2;
    while (bodyStart < rebuilt.length && /\s/.test(rebuilt[bodyStart]!)) bodyStart++;
    if (bodyStart >= rebuilt.length) continue;
    let endIdx = -1;
    if (rebuilt[bodyStart] === '{') {
      endIdx = findMatchingBraceEnd(rebuilt, bodyStart);
      if (endIdx === -1) continue;
      let trail = endIdx;
      while (trail < rebuilt.length && (rebuilt[trail] === ' ' || rebuilt[trail] === '\t')) trail++;
      const nextCh = rebuilt[trail];
      // Reject comma multi-declarator (`const h = () => {}, _ = evil()`) or immediate invocation/chaining
      if (nextCh === ',' || nextCh === '(' || nextCh === '.' || nextCh === '[') continue;
      if (nextCh === ';') endIdx = trail + 1;
      else if (nextCh !== undefined && nextCh !== '\n' && nextCh !== '\r') continue;
    } else {
      endIdx = findConciseArrowExprEnd(rebuilt, bodyStart);
    }
    if (endIdx <= matchStart) continue;
    const fullHelper = rebuilt.slice(matchStart, endIdx);
    if (!isHelperBodySafe(fullHelper, protectedIds)) continue;
    rangesToStrip.push([matchStart, endIdx]);
    arrowHelperRe.lastIndex = endIdx;
  }

  if (rangesToStrip.length === 0) return rebuilt;
  rangesToStrip.sort((a, b) => a[0] - b[0]);
  let out = '';
  let cursor = 0;
  for (const [s, e] of rangesToStrip) {
    if (s >= cursor) {
      out += rebuilt.slice(cursor, s) + '\n';
      cursor = e;
    }
  }
  out += rebuilt.slice(cursor);
  return out;
}
