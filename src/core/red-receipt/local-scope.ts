import { findMatchingBraceEnd, findMatchingParenEnd } from '../lexer.js';
import { stripStringsForAssertionScan } from './assertion-scan.js';

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'else', 'do', 'in', 'of', 'typeof', 'void', 'delete', 'new', 'yield', 'await'
]);

function canStartRegexLiteral(code: string, slashIdx: number): boolean {
  let k = slashIdx - 1;
  while (k >= 0 && /\s/.test(code[k]!)) k--;
  if (k < 0) return true;
  const ch = code[k]!;
  if ('([,{};:=!&|?+-*%^~<>'.includes(ch)) return true;
  if (ch === ')') {
    // Check if this `)` closes an `if (...)` / `while (...)` / `for (...)` / `with (...)` condition
    let depth = 1;
    let p = k - 1;
    while (p >= 0 && depth > 0) {
      if (code[p] === ')') depth++;
      else if (code[p] === '(') depth--;
      p--;
    }
    if (depth === 0) {
      while (p >= 0 && /\s/.test(code[p]!)) p--;
      if (p >= 0 && /[A-Za-z0-9_$]/.test(code[p]!)) {
        let start = p;
        while (start > 0 && /[A-Za-z0-9_$]/.test(code[start - 1]!)) start--;
        const kw = code.slice(start, p + 1);
        if (kw === 'if' || kw === 'while' || kw === 'for' || kw === 'with') return true;
      }
    }
    return false;
  }
  if (/[A-Za-z0-9_$]/.test(ch)) {
    let start = k;
    while (start > 0 && /[A-Za-z0-9_$]/.test(code[start - 1]!)) start--;
    return REGEX_PRECEDING_KEYWORDS.has(code.slice(start, k + 1));
  }
  return false;
}

/**
 * Reserved keywords across JS/TS/Rust/Go/Java/C#/Python that must NEVER enter
 * `outerProtectedIds` when scanning `outsideSkeleton`.
 */
export const NON_SYMBOL_LANGUAGE_KEYWORDS: ReadonlySet<string> = new Set([
  'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'debugger', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends',
  'false', 'finally', 'for', 'from', 'function', 'get', 'if', 'implements',
  'import', 'in', 'instanceof', 'interface', 'let', 'new', 'null', 'of',
  'package', 'private', 'protected', 'public', 'readonly', 'return', 'set',
  'static', 'super', 'switch', 'throw', 'true', 'try', 'type', 'typeof',
  'undefined', 'var', 'void', 'while', 'with', 'yield',
  'fn', 'mut', 'pub', 'struct', 'impl', 'trait', 'match', 'mod', 'use', 'where',
  'def', 'elif', 'except', 'lambda', 'nonlocal', 'pass', 'raise', 'None', 'True', 'False',
  'func', 'defer', 'go', 'chan', 'range', 'select', 'map', 'val', 'final', 'override'
]);

export const AMBIENT_SHARED_STATE_IDS: readonly string[] = [
  'assert', 'expect', 'test', 'it', 'describe', 'context', 'suite',
  'process', 'console', 'global', 'globalThis', 'window', 'self', 'this', 'cls', 'document',
  'Math', 'Date', 'Object', 'Array', 'JSON', 'Buffer', 'Number', 'String',
  'Boolean', 'Symbol', 'Function', 'Promise', 'Map', 'Set', 'Error', 'RegExp',
  'URL', 'Reflect', 'Proxy', 'Intl', 'fetch', 'crypto', 'performance',
  'sys', 'os', 'builtins', 'System', 'Runtime', 'Environment', 'Thread', 'TimeZone', 'Locale'
];

/**
 * Masks JS/TS regex literals (`/pattern/flags`) 1:1 with spaces while preserving offsets,
 * newlines, and division operators. Expects strings to already be masked via
 * `stripStringsForAssertionScan(code, 'c-family')`.
 */
export function maskJsRegexLiterals(codeStringsMasked: string): string {
  const n = codeStringsMasked.length;
  let out = '';
  let i = 0;
  while (i < n) {
    const ch = codeStringsMasked[i]!;
    if (ch === '/' && codeStringsMasked[i + 1] !== '/' && codeStringsMasked[i + 1] !== '*') {
      if (canStartRegexLiteral(codeStringsMasked, i)) {
        let j = i + 1;
        let inClass = false;
        let closed = false;
        while (j < n) {
          const rc = codeStringsMasked[j]!;
          if (rc === '\\' && j + 1 < n) {
            j += 2;
            continue;
          }
          if (rc === '\n' || rc === '\r') break;
          if (rc === '[') {
            inClass = true;
          } else if (rc === ']') {
            inClass = false;
          } else if (rc === '/' && !inClass) {
            j++;
            while (j < n && /[a-z]/i.test(codeStringsMasked[j]!)) j++;
            closed = true;
            break;
          }
          j++;
        }
        if (closed) {
          // Replace entire regex literal + flags with spaces (keeping exact 1:1 offsets!)
          out += ' '.repeat(j - i);
          i = j;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

export function extractOuterProtectedIdentifiers(
  importedIdentifiers: readonly string[] | undefined,
  outsideSkeleton: string | undefined
): Set<string> {
  const ids = new Set<string>();
  for (const id of importedIdentifiers ?? []) {
    if (!NON_SYMBOL_LANGUAGE_KEYWORDS.has(id)) ids.add(id);
  }
  if (outsideSkeleton) {
    const cleaned = outsideSkeleton.replace(/<<SR_BLOCK:[^>]+>>/g, ' ');
    const codeOnly = maskJsRegexLiterals(stripStringsForAssertionScan(cleaned, 'c-family'));
    const identRe = /\b([A-Za-z_$][\w$]*)\b/g;
    let m: RegExpExecArray | null;
    while ((m = identRe.exec(codeOnly)) !== null) {
      const tok = m[1]!;
      if (!NON_SYMBOL_LANGUAGE_KEYWORDS.has(tok)) ids.add(tok);
    }
  }
  return ids;
}

export interface LocalScopeBindings {
  topLevelLocals: Set<string>;
  scopedRanges: Array<{ id: string; start: number; end: number }>;
}

function unwrapOuterBalancedParens(raw: string): string {
  let s = raw.trim();
  while (s.startsWith('(') && s.endsWith(')') && findMatchingParenEnd(s, 0) === s.length) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function stripTopLevelDefaultInitializer(expr: string): string {
  let d = 0;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]!;
    if (c === '[' || c === '{' || c === '(') d++;
    else if (c === ']' || c === '}' || c === ')') d = Math.max(0, d - 1);
    else if (c === '=' && d === 0 && expr[i + 1] !== '=' && expr[i + 1] !== '>') {
      return expr.slice(0, i).trim();
    }
  }
  return expr.trim();
}

function findTopLevelObjectColonBeforeAssign(part: string): number {
  let d = 0;
  for (let i = 0; i < part.length; i++) {
    const c = part[i]!;
    if (c === '[' || c === '{' || c === '(') d++;
    else if (c === ']' || c === '}' || c === ')') d = Math.max(0, d - 1);
    else if (d === 0) {
      if (c === '=' && part[i + 1] !== '=' && part[i + 1] !== '>') return -1;
      if (c === ':') return i;
    }
  }
  return -1;
}

function collectDeclaredNamesFromPattern(
  pattern: string,
  out: Set<string>,
  includeMemberRoots = false
): void {
  const unwrapped = stripTopLevelDefaultInitializer(unwrapOuterBalancedParens(pattern));
  const trimmed = unwrapOuterBalancedParens(unwrapped);
  if (!trimmed) return;
  if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
    if (!NON_SYMBOL_LANGUAGE_KEYWORDS.has(trimmed)) out.add(trimmed);
    return;
  }
  if (includeMemberRoots) {
    const memberRoot = trimmed.match(
      /^\(*\s*([A-Za-z_$][\w$]*)\s*\)*(?:\s*(?:\??\.[A-Za-z_$][\w$]*|\[\s*[^\s\]][^\]]*\]))+$/
    );
    if (memberRoot?.[1] && !NON_SYMBOL_LANGUAGE_KEYWORDS.has(memberRoot[1])) {
      out.add(memberRoot[1]);
      return;
    }
  }
  if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('{') && trimmed.endsWith('}'))) {
    const inner = trimmed.slice(1, -1);
    let depth = 0;
    let segStart = 0;
    const parts: string[] = [];
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i]!;
      if (ch === '[' || ch === '{' || ch === '(') depth++;
      else if (ch === ']' || ch === '}' || ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(inner.slice(segStart, i));
        segStart = i + 1;
      }
    }
    parts.push(inner.slice(segStart));
    for (const rawPart of parts) {
      let part = rawPart.trim().replace(/^\.\.\./, '').trim();
      if (!part) continue;
      if (trimmed.startsWith('{')) {
        const colonIdx = findTopLevelObjectColonBeforeAssign(part);
        if (colonIdx !== -1) part = part.slice(colonIdx + 1).trim();
      }
      part = stripTopLevelDefaultInitializer(part);
      if (!part) continue;
      collectDeclaredNamesFromPattern(part, out, includeMemberRoots);
    }
  }
}

function stripTopLevelTypeAnnotation(rawPat: string): string {
  let depth = 0;
  for (let i = 0; i < rawPat.length; i++) {
    const c = rawPat[i]!;
    if (c === '[' || c === '{' || c === '(') depth++;
    else if (c === ']' || c === '}' || c === ')') depth = Math.max(0, depth - 1);
    else if (c === ':' && depth === 0) {
      return rawPat.slice(0, i).trim();
    }
  }
  return rawPat.trim();
}

function findTestCallbackBodyOpenBrace(code: string): number {
  // Prefer callback arrow `=> {` or `function(...) {` so options objects like `it('a', { timeout: 1000 }, () => {` are skipped
  const arrowM = /=>\s*\{/.exec(code);
  const fnM = /\bfunction\s*(?:[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*(?::[^{;]+)?\{/.exec(code);
  if (arrowM && (!fnM || arrowM.index < fnM.index)) {
    return arrowM.index + arrowM[0].length - 1;
  }
  if (fnM) {
    return fnM.index + fnM[0].length - 1;
  }
  return code.indexOf('{');
}

/**
 * Collects strictly sound block-local bindings inside a newly added c-family/JS/TS test block.
 * Runs strictly on string-AND-regex-masked code so `/const shared = 1/` or `/}/` can NEVER spoof
 * scope depth or local declarations; rejects `as const` ASI false declarations and conservative-skips
 * braceless compound `for` bodies.
 */
function collectTestCallbackParamNames(code: string, openBrace: number, out: Set<string>): void {
  const header = code.slice(0, openBrace).trimEnd();
  // Match arrow `(...) =>` or single-ident `ctx =>` or `function [name](...)` right before `{`
  let paramList = '';
  const arrowHeader = header.endsWith('=>') ? header.slice(0, -2).trimEnd() : null;
  if (arrowHeader !== null) {
    // Strip optional TS return type `: Type` after closing `)`
    const lastCloseParen = arrowHeader.lastIndexOf(')');
    if (lastCloseParen !== -1) {
      let d = 0;
      let openP = -1;
      for (let i = lastCloseParen; i >= 0; i--) {
        if (arrowHeader[i] === ')') d++;
        else if (arrowHeader[i] === '(') {
          d--;
          if (d === 0) {
            openP = i;
            break;
          }
        }
      }
      if (openP !== -1) paramList = arrowHeader.slice(openP + 1, lastCloseParen);
    } else {
      const singleParam = arrowHeader.match(/\b([A-Za-z_$][\w$]*)$/);
      if (singleParam?.[1]) paramList = singleParam[1];
    }
  } else {
    const fnMatch = header.match(/\bfunction\s*(?:[A-Za-z_$][\w$]*)?\s*\(([^)]*)\)\s*(?::[^{;]+)?$/);
    if (fnMatch?.[1]) paramList = fnMatch[1];
  }
  if (!paramList.trim()) return;
  // Split top-level comma-separated parameters
  let depth = 0;
  let start = 0;
  const rawParams: string[] = [];
  for (let i = 0; i < paramList.length; i++) {
    const c = paramList[i]!;
    if (c === '(' || c === '[' || c === '{' || c === '<') depth++;
    else if (c === ')' || c === ']' || c === '}' || c === '>') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      rawParams.push(paramList.slice(start, i));
      start = i + 1;
    }
  }
  rawParams.push(paramList.slice(start));
  for (const rp of rawParams) {
    const cleaned = stripTopLevelTypeAnnotation(
      stripTopLevelDefaultInitializer(rp.trim().replace(/^\.\.\./, '').trim())
    );
    collectDeclaredNamesFromPattern(cleaned, out, false);
  }
}

export function collectJsBlockLocalBindings(blockCodeRegexMasked: string): LocalScopeBindings {
  const topLevelLocals = new Set<string>();
  const scopedRanges: Array<{ id: string; start: number; end: number }> = [];

  const openBrace = findTestCallbackBodyOpenBrace(blockCodeRegexMasked);
  if (openBrace === -1) return { topLevelLocals, scopedRanges };
  const closeBrace = findMatchingBraceEnd(blockCodeRegexMasked, openBrace);
  if (closeBrace === -1) return { topLevelLocals, scopedRanges };

  collectTestCallbackParamNames(blockCodeRegexMasked, openBrace, topLevelLocals);

  const bodyStart = openBrace + 1;
  const bodyEnd = closeBrace - 1;
  let depth = 0;
  let parenDepth = 0;
  let i = bodyStart;

  while (i < bodyEnd) {
    const ch = blockCodeRegexMasked[i]!;
    if (ch === '{') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      i++;
      continue;
    }

    const prevCh = i > bodyStart ? blockCodeRegexMasked[i - 1]! : ' ';
    const atWordBoundary = !/[A-Za-z0-9_$.]/.test(prevCh);

    // 1. Scoped `for (let|const <pattern> ...)` — strictly bounded to `{ ... }` or simple non-compound single stmt
    if (
      atWordBoundary &&
      blockCodeRegexMasked.startsWith('for', i) &&
      !/[A-Za-z0-9_$]/.test(blockCodeRegexMasked[i + 3] ?? '')
    ) {
      let j = i + 3;
      while (j < bodyEnd && /\s/.test(blockCodeRegexMasked[j]!)) j++;
      if (
        blockCodeRegexMasked.startsWith('await', j) &&
        !/[A-Za-z0-9_$]/.test(blockCodeRegexMasked[j + 5] ?? '')
      ) {
        j += 5;
        while (j < bodyEnd && /\s/.test(blockCodeRegexMasked[j]!)) j++;
      }
      if (blockCodeRegexMasked[j] === '(') {
        const hdrEnd = findMatchingParenEnd(blockCodeRegexMasked, j);
        if (hdrEnd !== -1 && hdrEnd <= bodyEnd) {
          const hdrInner = blockCodeRegexMasked.slice(j + 1, hdrEnd - 1).trim();
          const declM = hdrInner.match(/^(?:let|const)\s+([\s\S]+?)(?:\s*(?:;|=|\bin\b|\bof\b)|$)/);
          if (declM) {
            const loopIds = new Set<string>();
            collectDeclaredNamesFromPattern(stripTopLevelTypeAnnotation(declM[1]!), loopIds);
            if (loopIds.size > 0) {
              let bodyCur = hdrEnd;
              while (bodyCur < bodyEnd && /\s/.test(blockCodeRegexMasked[bodyCur]!)) bodyCur++;
              let loopEnd = -1;
              if (blockCodeRegexMasked[bodyCur] === '{') {
                const endB = findMatchingBraceEnd(blockCodeRegexMasked, bodyCur);
                if (endB !== -1) loopEnd = endB;
              } else {
                // Braceless `for`: ONLY allow simple single expression ending at `;` with ZERO `{`/`}` or compound keywords
                const restBody = blockCodeRegexMasked.slice(bodyCur, bodyEnd);
                if (!/^(?:if|else|for|while|do|switch|try|with)\b/.test(restBody)) {
                  let p = 0;
                  let b = 0;
                  let sawBrace = false;
                  let k = bodyCur;
                  while (k < bodyEnd) {
                    const c = blockCodeRegexMasked[k]!;
                    if (c === '{' || c === '}') {
                      sawBrace = true;
                      break;
                    }
                    if (c === '(') p++;
                    else if (c === ')') p = Math.max(0, p - 1);
                    else if (c === '[') b++;
                    else if (c === ']') b = Math.max(0, b - 1);
                    else if (c === ';' && p === 0 && b === 0) {
                      loopEnd = k + 1;
                      break;
                    }
                    k++;
                  }
                  if (sawBrace) loopEnd = -1;
                }
              }
              if (loopEnd > j) {
                for (const id of loopIds) {
                  scopedRanges.push({ id, start: j, end: loopEnd });
                }
              }
            }
          }
        }
      }
    }

    // 2. Test-body top-level `const|let|var <pattern>` (strictly depth === 0, parenDepth === 0, NOT after `as `)
    if (depth === 0 && parenDepth === 0 && atWordBoundary) {
      const slice = blockCodeRegexMasked.slice(i, bodyEnd);
      const declStart = slice.match(/^(const|let|var)\s+/);
      if (declStart) {
        const kw = declStart[1]!;
        const prefixBefore = blockCodeRegexMasked.slice(bodyStart, i);
        // Reject TypeScript `as const` followed by ASI newline flattened into space (`... as const shared;`)
        const precededByAs = kw === 'const' && /\bas\s+$/.test(prefixBefore);
        if (!precededByAs) {
          let j = i + declStart[0].length;
          let p = 0;
          let b = 0;
          let c = 0;
          const patStart = j;
          let termCh = '';
          while (j < bodyEnd) {
            const tc = blockCodeRegexMasked[j]!;
            if (tc === '(') p++;
            else if (tc === ')') p = Math.max(0, p - 1);
            else if (tc === '[') b++;
            else if (tc === ']') b = Math.max(0, b - 1);
            else if (tc === '{') c++;
            else if (tc === '}') c = Math.max(0, c - 1);
            else if (p === 0 && b === 0 && c === 0 && (tc === '=' || tc === ';' || tc === '\n')) {
              termCh = tc;
              break;
            }
            j++;
          }
          // `const` MUST have an initializer `=` (further kills any `as const <ident>;` ambiguity!)
          if (kw !== 'const' || termCh === '=') {
            const rawPat = stripTopLevelTypeAnnotation(blockCodeRegexMasked.slice(patStart, j));
            collectDeclaredNamesFromPattern(rawPat, topLevelLocals);
          }
          i = j;
          continue;
        }
      }
    }

    i++;
  }

  return { topLevelLocals, scopedRanges };
}

export function isLocallyShadowedAt(
  id: string,
  offset: number,
  bindings: LocalScopeBindings | null
): boolean {
  if (!bindings) return false;
  if (bindings.topLevelLocals.has(id)) return true;
  for (const r of bindings.scopedRanges) {
    if (r.id === id && offset >= r.start && offset < r.end) return true;
  }
  return false;
}

/**
 * Returns true ONLY when `symOffset` is a direct top-level parameter name (NOT inside a nested
 * default expression like `(a = (shared = 0)) =>` and NOT a call argument like `foo(shared = 0, () => 1)`)
 * of an immediately enclosing `(...) =>` arrow parameter list.
 */
function isDirectArrowParamDefault(code: string, symOffset: number): boolean {
  // Walk backward from `symOffset` to find the immediately enclosing `(` at paren depth 0
  let p = 0;
  let b = 0;
  let c = 0;
  let openParen = -1;
  for (let i = symOffset - 1; i >= 0; i--) {
    const ch = code[i]!;
    if (ch === ')') p++;
    else if (ch === '(') {
      if (p === 0) {
        openParen = i;
        break;
      }
      p--;
    } else if (ch === ']') b++;
    else if (ch === '[') {
      if (b === 0) return false;
      b--;
    } else if (ch === '}') c++;
    else if (ch === '{') {
      if (c === 0) return false;
      c--;
    }
  }
  if (openParen === -1) return false;
  const closeParen = findMatchingParenEnd(code, openParen);
  if (closeParen === -1 || symOffset >= closeParen) return false;
  // That exact `(...)` MUST be immediately followed by optional `: ReturnType` and `=>`
  const afterClose = code.slice(closeParen).trimStart();
  if (!/^(?::[^=>{;]+)?=>/.test(afterClose)) return false;
  // Inside that parameter list, the segment immediately preceding `symOffset` (since `(` or top-level `,`)
  // must contain ONLY whitespace/optional `...` (NOT `a = ` or any other expression!)
  let segStart = openParen + 1;
  let dp = 0;
  let db = 0;
  let dc = 0;
  for (let i = openParen + 1; i < symOffset; i++) {
    const ch = code[i]!;
    if (ch === '(') dp++;
    else if (ch === ')') dp = Math.max(0, dp - 1);
    else if (ch === '[') db++;
    else if (ch === ']') db = Math.max(0, db - 1);
    else if (ch === '{') dc++;
    else if (ch === '}') dc = Math.max(0, dc - 1);
    else if (ch === ',' && dp === 0 && db === 0 && dc === 0) {
      segStart = i + 1;
    }
  }
  const beforeSymInParam = code.slice(segStart, symOffset).trim();
  return beforeSymInParam === '';
}

/**
 * Detects ANY bare/compound/chained/expression-position/destructuring mutation of an outer
 * protected symbol inside a newly added JS/TS/c-family test block, strictly operating on
 * string-AND-regex-masked code while honoring verified `LocalScopeBindings`.
 */
export function findOuterBareMutationInJsBlock(
  blockCodeRegexMasked: string,
  outerProtectedIds: ReadonlySet<string>,
  localBindings: LocalScopeBindings
): string | null {
  // 1. Direct/chained/compound assignment & postfix inc/dec at ANY expression position
  const assignRe =
    /(?<![.\w$])([A-Za-z_$][\w$]*)\s*((?:\*\*|<<|>>>|>>|&&|\|\||\?\?|[+\-*/%&|^])?=(?![=>])|\+\+|--)/g;
  let m: RegExpExecArray | null;
  while ((m = assignRe.exec(blockCodeRegexMasked)) !== null) {
    const sym = m[1]!;
    const op = m[2]!;
    if (!outerProtectedIds.has(sym)) continue;
    const symOffset = m.index;
    if (isLocallyShadowedAt(sym, symOffset, localBindings)) continue;

    // Skip genuine nested declaration site (`let sym = 0`, `const sym = 0`, `var sym = 0`),
    // explicitly rejecting `as const\nsym = 0` ASI false declarations!
    if (op === '=') {
      const prefix = blockCodeRegexMasked.slice(0, symOffset);
      if (/(?:^|[^\w$.])(?:const|let|var)\s+$/.test(prefix) && !/\bas\s+const\s+$/.test(prefix)) {
        continue;
      }
      if (isDirectArrowParamDefault(blockCodeRegexMasked, symOffset)) {
        continue;
      }
    }
    return sym;
  }

  // 2. Prefix `++sym` / `--sym`
  const prefixIncRe = /(?:\+\+|--)\s*([A-Za-z_$][\w$]*)/g;
  while ((m = prefixIncRe.exec(blockCodeRegexMasked)) !== null) {
    const sym = m[1]!;
    const symOffset = m.index + m[0].lastIndexOf(sym);
    if (outerProtectedIds.has(sym) && !isLocallyShadowedAt(sym, symOffset, localBindings)) {
      return sym;
    }
  }

  // 3. Destructuring assignment targeting outer symbols (`[shared] = [0]`, `({ a: shared } = obj)`)
  const n = blockCodeRegexMasked.length;
  for (let i = 0; i < n; i++) {
    const ch = blockCodeRegexMasked[i]!;
    if (ch !== '[' && ch !== '{') continue;
    const closeCh = ch === '[' ? ']' : '}';
    let depth = 1;
    let j = i + 1;
    while (j < n && depth > 0) {
      if (blockCodeRegexMasked[j] === ch) depth++;
      else if (blockCodeRegexMasked[j] === closeCh) depth--;
      j++;
    }
    if (depth !== 0) continue;
    let k = j;
    while (k < n && /\s/.test(blockCodeRegexMasked[k]!)) k++;
    if (blockCodeRegexMasked[k] !== '=' || blockCodeRegexMasked[k + 1] === '=' || blockCodeRegexMasked[k + 1] === '>') {
      continue;
    }
    const beforePat = blockCodeRegexMasked.slice(0, i);
    // Skip declaration-site destructuring (`const [a] = ...`, `let { a } = ...`), rejecting `as const\n[shared] = [0]`
    if (/(?:^|[^\w$.])(?:const|let|var)\s+$/.test(beforePat) && !/\bas\s+const\s+$/.test(beforePat)) {
      continue;
    }
    const targets = new Set<string>();
    collectDeclaredNamesFromPattern(blockCodeRegexMasked.slice(i, j), targets, true);
    for (const sym of targets) {
      if (outerProtectedIds.has(sym) && !isLocallyShadowedAt(sym, i, localBindings)) {
        return sym;
      }
    }
  }

  return null;
}

/**
 * Detects JS/TS in-place container mutations (`SHARED.push/splice/clear/set/delete/add/...(...)`,
 * including parenthesized receivers `(SHARED).splice(...)` and optional chaining `SHARED?.clear()`)
 * and property/element deletions (`delete SHARED.prop` / `delete SHARED?.prop` / `delete SHARED[k]`)
 * on outer/shared symbols inside newly added c-family test blocks while honoring local lexical shadowing.
 */
export function findOuterContainerOrDeleteMutationInJsBlock(
  blockCodeRegexMasked: string,
  sharedStateProtectedIds: ReadonlySet<string>,
  localBindings: LocalScopeBindings
): string | null {
  const containerMutRe =
    /(?<![.\w$])([A-Za-z_$][\w$]*)(?:\s*\)*(?:\s*(?:\??\.[A-Za-z_$][\w$]*|\??\.\[\s*[^\s\]][^\]]*\]|\[\s*[^\s\]][^\]]*\])))*\s*\)*\s*\??\.\s*(?:push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|add|delete|clear)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = containerMutRe.exec(blockCodeRegexMasked)) !== null) {
    const sym = m[1]!;
    if (sharedStateProtectedIds.has(sym) && !isLocallyShadowedAt(sym, m.index, localBindings)) {
      return sym;
    }
  }

  const deletePropRe =
    /(?<![.\w$])(delete\s+\(*\s*)([A-Za-z_$][\w$]*)\s*\)*(?:\s*(?:\??\.[A-Za-z_$][\w$]*|\??\.\[\s*[^\s\]][^\]]*\]|\[\s*[^\s\]][^\]]*\]))+/g;
  while ((m = deletePropRe.exec(blockCodeRegexMasked)) !== null) {
    const sym = m[2]!;
    const symOffset = m.index + m[1]!.length;
    if (sharedStateProtectedIds.has(sym) && !isLocallyShadowedAt(sym, symOffset, localBindings)) {
      return sym;
    }
  }

  return null;
}
