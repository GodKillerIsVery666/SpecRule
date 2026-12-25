import { findMatchingBraceEnd } from '../lexer.js';

const RUST_ALLOW_LINT_TOKEN = String.raw`(?:dead_code|unused_variables|unused_imports|unused_mut|unused_assignments|non_snake_case|non_camel_case_types|clippy::[a-z0-9_]+)`;
const SAFE_RUST_HELPER_ATTR_RE = new RegExp(
  String.raw`^#\[allow\(\s*${RUST_ALLOW_LINT_TOKEN}(?:\s*,\s*${RUST_ALLOW_LINT_TOKEN})*\s*,?\s*\)\]$`
);
const UNSAFE_TYPE_ANNOTATION_RE =
  /[{}*]|(?<![=!<>])=(?![=>])|\b(?:unsafe|eval|Function|globalThis|window|process)\b|\bstd\s*::\s*(?:process|env|fs|ptr|mem)\b/;

/**
 * Advances past a JS/TS single-quoted, double-quoted, or template literal (including multiline
 * templates and balanced `${...}` expressions). Returns index immediately after closing quote,
 * or `-1` if unterminated so malformed literals can NEVER swallow subsequent top-level statements.
 */
export function advancePastJsStringLiteral(text: string, startIdx: number): number {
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

function advancePastRustCharOrStringLiteral(text: string, startIdx: number): number {
  const n = text.length;
  const ch = text[startIdx]!;
  if (ch === "'") {
    // Rust char literal: `'a'`, `'"'`, `'\n'`, `'\x7f'`, `'\u{1234}'` (never lifetime `'a`)
    if (startIdx + 2 < n && text[startIdx + 1] !== '\\' && text[startIdx + 2] === "'") {
      return startIdx + 3;
    }
    if (text[startIdx + 1] === '\\') {
      const close = text.indexOf("'", startIdx + 2);
      if (close !== -1 && close - startIdx <= 12) return close + 1;
    }
    return startIdx + 1;
  }
  if (ch === '"') {
    let i = startIdx + 1;
    while (i < n) {
      if (text[i] === '\\') {
        i += 2;
        continue;
      }
      if (text[i] === '"') return i + 1;
      i++;
    }
    return n;
  }
  if (ch === 'r' || ((ch === 'b' || ch === 'c') && text[startIdx + 1] === 'r')) {
    let hashes = 0;
    let j = ch === 'b' || ch === 'c' ? startIdx + 2 : startIdx + 1;
    while (j < n && text[j] === '#') {
      hashes++;
      j++;
    }
    if (j < n && text[j] === '"') {
      const closeSeq = `"${'#'.repeat(hashes)}`;
      const end = text.indexOf(closeSeq, j + 1);
      return end === -1 ? n : end + closeSeq.length;
    }
  }
  return startIdx + 1;
}

/**
 * Extracts the exact LHS expression immediately preceding an assignment operator at `lhsEnd`
 * by walking backward across identifiers, paths, field accesses, deref `*`, and balanced `(...)`/`[...]`,
 * stopping cleanly at statement/expression boundaries (`(`, `=`, `=>`, `&&`, `||`, `,`, keywords like `return`).
 */
function extractAssignLhsBackward(body: string, lhsEnd: number): string {
  let k = lhsEnd - 1;
  while (k >= 0 && (body[k] === ' ' || body[k] === '\t')) k--;
  const end = k + 1;
  let lastAtom: 'none' | 'ident' | 'close' | 'memberOp' | 'derefOp' = 'none';

  while (k >= 0) {
    const c = body[k]!;
    if (c === ')' || c === ']') {
      if (lastAtom === 'derefOp') break;
      const closeCh = c;
      const openCh = c === ')' ? '(' : '[';
      let depth = 1;
      let j = k - 1;
      while (j >= 0 && depth > 0) {
        if (body[j] === closeCh) depth++;
        else if (body[j] === openCh) depth--;
        j--;
      }
      if (depth !== 0) break;
      k = j;
      lastAtom = 'close';
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(c)) {
      if (lastAtom === 'ident' || lastAtom === 'derefOp') break;
      while (k >= 0 && /[A-Za-z0-9_$]/.test(body[k]!)) k--;
      lastAtom = 'ident';
      continue;
    }
    if (c === '*') {
      k--;
      lastAtom = 'derefOp';
      continue;
    }
    if (c === '.' || (c === ':' && body[k - 1] === ':')) {
      if (lastAtom === 'derefOp') break;
      if (c === ':') k -= 2;
      else k--;
      lastAtom = 'memberOp';
      continue;
    }
    if (c === ' ' || c === '\t') {
      let ws = k;
      while (ws >= 0 && (body[ws] === ' ' || body[ws] === '\t')) ws--;
      const leftCh = ws >= 0 ? body[ws]! : '';
      if (
        (lastAtom === 'derefOp' && leftCh === '*') ||
        (lastAtom !== 'derefOp' &&
          (lastAtom === 'memberOp' || leftCh === '*' || leftCh === '.' || (leftCh === ':' && body[ws - 1] === ':')))
      ) {
        k = ws;
        continue;
      }
      break;
    }
    break;
  }
  return body.slice(k + 1, end).trim();
}

/**
 * Linear-time O(n) check blocking ALL dereference-target writes — both statement-level and inside
 * sub-expressions (`*p = 0`, `(*p) = 0`, `return *p = 0`, `drop((*p) = 0)`, `let _ = (*p = 0)`,
 * `match 0 { _ => (*p) = 0 }`, `*STATE.lock().unwrap() = 0`, `_ = *p = 0`) without ReDoS risk.
 */
export function hasDerefAssignment(body: string): boolean {
  const n = body.length;
  let i = 0;
  while (i < n) {
    const ch = body[i]!;
    if (ch === '/' && body[i + 1] === '/') {
      while (i < n && body[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && body[i + 1] === '*') {
      const endComment = body.indexOf('*/', i + 2);
      i = endComment === -1 ? n : endComment + 2;
      continue;
    }
    if (ch === '"' || ch === '`' || (ch === "'" && (body[i + 2] === "'" || body[i + 1] === '\\'))) {
      const nxt = ch === '`' ? advancePastJsStringLiteral(body, i) : advancePastRustCharOrStringLiteral(body, i);
      i = nxt > i ? nxt : i + 1;
      continue;
    }
    if ((ch === 'r' || ((ch === 'b' || ch === 'c') && body[i + 1] === 'r')) && !/[A-Za-z0-9_$]/.test(body[i - 1] ?? '')) {
      const nxt = advancePastRustCharOrStringLiteral(body, i);
      if (nxt > i + 1) {
        i = nxt;
        continue;
      }
    }
    const isAssignEq =
      ch === '=' &&
      body[i + 1] !== '=' &&
      body[i + 1] !== '>' &&
      !/[!=<>]/.test(body[i - 1] ?? '');
    const isIncDec = (ch === '+' && body[i + 1] === '+') || (ch === '-' && body[i + 1] === '-');
    if (isAssignEq || isIncDec) {
      let lhsEnd = i;
      if (isAssignEq && /[+\-*/%&|^]/.test(body[lhsEnd - 1] ?? '')) {
        lhsEnd--;
        if ((body[lhsEnd] === '<' || body[lhsEnd] === '>' || body[lhsEnd] === '&' || body[lhsEnd] === '|') && body[lhsEnd - 1] === body[lhsEnd]) {
          lhsEnd--;
        }
      }
      let lhs = extractAssignLhsBackward(body, lhsEnd);
      // Peel balanced outer parentheses: `(*p)` -> `*p`, `((*STATE.lock().unwrap()))` -> `*STATE.lock().unwrap()`
      while (lhs.startsWith('(') && lhs.endsWith(')')) {
        let depth = 0;
        let wrapsAll = true;
        for (let k = 0; k < lhs.length; k++) {
          if (lhs[k] === '(') depth++;
          else if (lhs[k] === ')') {
            depth--;
            if (depth === 0 && k < lhs.length - 1) {
              wrapsAll = false;
              break;
            }
          }
        }
        if (!wrapsAll) break;
        lhs = lhs.slice(1, -1).trim();
      }
      if (lhs.startsWith('*')) return true;
      if (isIncDec) i += 2;
      else i++;
      continue;
    }
    i++;
  }
  return false;
}

/**
 * Masks ONLY the single-identifier LHS (`name [: SafeType] =`) of top-level default parameters inside
 * a verified function signature parameter list, preserving type text & default-value RHS for
 * `isHelperBodySafe` (blocks type-position code smuggling like `a: (protectedX = 1) = 0`).
 */
function maskSignatureDefaultParamLhs(paramInner: string): string {
  const segments: string[] = [];
  let segStart = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let angle = 0;
  const n = paramInner.length;
  for (let i = 0; i < n; i++) {
    const ch = paramInner[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      const nxt = advancePastJsStringLiteral(paramInner, i);
      if (nxt === -1) return paramInner;
      i = nxt - 1;
      continue;
    }
    if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === '{') brace++;
    else if (ch === '}' && brace > 0) brace--;
    else if (ch === '<') angle++;
    else if (ch === '>' && angle > 0) angle--;
    else if (ch === ',' && paren === 0 && bracket === 0 && brace === 0 && angle === 0) {
      segments.push(paramInner.slice(segStart, i));
      segStart = i + 1;
    }
  }
  segments.push(paramInner.slice(segStart));

  return segments
    .map((seg) => {
      let p = 0;
      let b = 0;
      let c = 0;
      let a = 0;
      let eqIdx = -1;
      for (let i = 0; i < seg.length; i++) {
        const ch = seg[i]!;
        if (ch === "'" || ch === '"' || ch === '`') {
          const nxt = advancePastJsStringLiteral(seg, i);
          if (nxt === -1) return seg;
          i = nxt - 1;
          continue;
        }
        if (ch === '(') p++;
        else if (ch === ')' && p > 0) p--;
        else if (ch === '[') b++;
        else if (ch === ']' && b > 0) b--;
        else if (ch === '{') c++;
        else if (ch === '}' && c > 0) c--;
        else if (ch === '<') a++;
        else if (ch === '>' && a > 0) a--;
        else if (
          ch === '=' &&
          p === 0 &&
          b === 0 &&
          c === 0 &&
          a === 0 &&
          seg[i + 1] !== '=' &&
          seg[i + 1] !== '>' &&
          !/[!<>+\-*/%&|^:]/.test(seg[i - 1] ?? '')
        ) {
          eqIdx = i;
          break;
        }
      }
      if (eqIdx === -1) return seg;
      const lhs = seg.slice(0, eqIdx);
      const rhs = seg.slice(eqIdx + 1);
      const lhsMatch = lhs.match(
        /^\s*(?:(?:public|private|protected|readonly|mut)\s+)*[A-Za-z_$][\w$]*\s*\??\s*(?::([\s\S]*))?$/
      );
      if (!lhsMatch) return seg;
      const typePart = lhsMatch[1] ?? '';
      if (typePart && UNSAFE_TYPE_ANNOTATION_RE.test(typePart)) return seg;
      // Preserve any type annotation text verbatim in sanitized view so `isHelperBodySafe` inspects it too
      return typePart ? ` /*t*/ ${typePart} ${rhs}` : ` ${rhs}`;
    })
    .join(',');
}

/**
 * Masks ONLY the declaration-site LHS (`const|let|var <id> [: SafeType] =` for JS/TS,
 * `let [mut] <id> [: SafeType] =` for Rust) at statement start inside a helper body.
 * Refuses masking when `: Type` contains executable/unsafe tokens (`{`, `=`, `*`, `unsafe`) and
 * preserves type annotation text + every RHS expression, closure, call argument, and reassignment.
 */
function maskDeclarationSiteLhsInBody(body: string, langKind: 'js' | 'rust'): string {
  const n = body.length;
  let out = '';
  let i = 0;
  let atStmtStart = true;
  const isWordChar = (ch: string | undefined): boolean => Boolean(ch && /[A-Za-z0-9_$]/.test(ch));

  while (i < n) {
    const ch = body[i]!;
    if (langKind === 'js' && (ch === "'" || ch === '"' || ch === '`')) {
      const nxt = advancePastJsStringLiteral(body, i);
      const end = nxt === -1 ? n : nxt;
      out += body.slice(i, end);
      i = end;
      atStmtStart = false;
      continue;
    }
    if (
      langKind === 'rust' &&
      (ch === '"' ||
        ch === "'" ||
        ((ch === 'r' || ((ch === 'b' || ch === 'c') && body[i + 1] === 'r')) && !isWordChar(body[i - 1])))
    ) {
      const nxt = advancePastRustCharOrStringLiteral(body, i);
      if (nxt > i) {
        out += body.slice(i, nxt);
        i = nxt;
        atStmtStart = false;
        continue;
      }
    }

    if (atStmtStart && (ch === ' ' || ch === '\t')) {
      out += ch;
      i++;
      continue;
    }
    if (ch === '\n' || ch === '\r' || ch === ';' || ch === '{' || ch === '}') {
      out += ch;
      i++;
      atStmtStart = true;
      continue;
    }

    if (atStmtStart) {
      const slice = body.slice(i);
      const declMatch =
        langKind === 'rust'
          ? slice.match(/^let(?:[ \t]+mut)?[ \t]+([A-Za-z_]\w*)/)
          : slice.match(/^(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)/);
      if (declMatch && !isWordChar(slice[declMatch[0].length])) {
        let j = i + declMatch[0].length;
        while (j < n && (body[j] === ' ' || body[j] === '\t')) j++;
        let typeSlice = '';
        if (j < n && body[j] === ':' && body[j + 1] !== ':') {
          const typeStart = j + 1;
          j = typeStart;
          let p = 0;
          let b = 0;
          let c = 0;
          let a = 0;
          while (j < n) {
            const tc = body[j]!;
            if (tc === '(') p++;
            else if (tc === ')' && p > 0) p--;
            else if (tc === '[') b++;
            else if (tc === ']' && b > 0) b--;
            else if (tc === '{') c++;
            else if (tc === '}' && c > 0) c--;
            else if (tc === '<') a++;
            else if (tc === '>' && a > 0) a--;
            else if (p === 0 && b === 0 && c === 0 && a === 0) {
              if (tc === '=' && body[j + 1] !== '=' && body[j + 1] !== '>') break;
              if (tc === ';' || tc === '\n' || tc === '{' || tc === '}') break;
            }
            j++;
          }
          typeSlice = body.slice(typeStart, j);
        }
        while (j < n && (body[j] === ' ' || body[j] === '\t')) j++;
        if (
          j < n &&
          body[j] === '=' &&
          body[j + 1] !== '=' &&
          body[j + 1] !== '>' &&
          (!typeSlice || !UNSAFE_TYPE_ANNOTATION_RE.test(typeSlice))
        ) {
          out += typeSlice ? ` ${typeSlice} ` : ' ';
          i = j + 1;
          atStmtStart = false;
          continue;
        }
      }
    }

    out += ch;
    i++;
    atStmtStart = false;
  }
  return out;
}

/**
 * Inspects attributes above a Rust helper `fn` (crossing comment-masked blank lines back to the
 * previous item boundary `;`, `{`, `}`, or `<<SR_BLOCK:...>>`). Fails closed (`allAttrsSafe=false`)
 * if ANY non-allowlist attribute, inner attribute `#![...]`, or multiline attribute `)]` precedes `fn`.
 */
export function inspectContiguousRustHelperAttributes(
  rebuilt: string,
  fnMatchStart: number
): { attrStart: number; allAttrsSafe: boolean } {
  let cursor = fnMatchStart;
  let attrStart = fnMatchStart;
  let allAttrsSafe = true;
  while (cursor > 0) {
    const prevNl = cursor - 1;
    if (rebuilt[prevNl] !== '\n') break;
    const lineStart = rebuilt.lastIndexOf('\n', prevNl - 1) + 1;
    const trimmed = rebuilt.slice(lineStart, prevNl).trim();
    if (!trimmed) {
      cursor = lineStart;
      continue;
    }
    if (
      trimmed.endsWith(';') ||
      trimmed.endsWith('}') ||
      trimmed.endsWith('{') ||
      trimmed.includes('<<SR_BLOCK:')
    ) {
      break;
    }
    if (SAFE_RUST_HELPER_ATTR_RE.test(trimmed)) {
      attrStart = lineStart;
      cursor = lineStart;
      continue;
    }
    // Any other preceding token (e.g. `#[test]`, `#[cfg(...)]`, multiline `)]`, `#![...]`) -> fail closed!
    allAttrsSafe = false;
    break;
  }
  return { attrStart, allAttrsSafe };
}

export function buildSanitizedHelperForSafetyCheck(
  rebuilt: string,
  matchStart: number,
  openParen: number,
  closeParen: number,
  bodyStart: number,
  endIdx: number,
  langKind: 'js' | 'rust' | 'go'
): string {
  const head = rebuilt.slice(matchStart, openParen + 1);
  const rawParams = rebuilt.slice(openParen + 1, closeParen - 1);
  const maskedParams = langKind === 'js' ? maskSignatureDefaultParamLhs(rawParams) : rawParams;
  const between = rebuilt.slice(closeParen - 1, bodyStart);
  const rawBody = rebuilt.slice(bodyStart, endIdx);
  const maskedBody =
    langKind === 'js' || langKind === 'rust'
      ? maskDeclarationSiteLhsInBody(rawBody, langKind)
      : rawBody;
  return `${head}${maskedParams}${between}${maskedBody}`;
}
