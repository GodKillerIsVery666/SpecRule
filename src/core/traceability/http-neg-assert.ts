const HTTP_4XX_5XX_NUMERIC_RE =
  /^[45]\d{2}(?:_?(?:u16|u32|u64|usize|i16|i32|i64|isize|u|U|l|L))?$/;

const HTTP_4XX_5XX_CONST_RE =
  /(?:^|[.:/])(?:HTTP_[45]\d{2}_[A-Z0-9_]+|Status(?:BadRequest|Unauthorized|PaymentRequired|Forbidden|NotFound|MethodNotAllowed|NotAcceptable|RequestTimeout|Conflict|Gone|LengthRequired|PreconditionFailed|RequestEntityTooLarge|PayloadTooLarge|RequestURITooLong|UnsupportedMediaType|UnprocessableEntity|TooManyRequests|RequestHeaderFieldsTooLarge|InternalServerError|NotImplemented|BadGateway|ServiceUnavailable|GatewayTimeout)|BAD_REQUEST|UNAUTHORIZED|PAYMENT_REQUIRED|FORBIDDEN|NOT_FOUND|METHOD_NOT_ALLOWED|NOT_ACCEPTABLE|REQUEST_TIMEOUT|CONFLICT|GONE|LENGTH_REQUIRED|PRECONDITION_FAILED|PAYLOAD_TOO_LARGE|REQUEST_ENTITY_TOO_LARGE|URI_TOO_LONG|UNSUPPORTED_MEDIA_TYPE|UNPROCESSABLE_ENTITY|TOO_MANY_REQUESTS|REQUEST_HEADER_FIELDS_TOO_LARGE|INTERNAL_SERVER_ERROR|NOT_IMPLEMENTED|BAD_GATEWAY|SERVICE_UNAVAILABLE|GATEWAY_TIMEOUT|BadRequest|Unauthorized|Forbidden|NotFound|MethodNotAllowed|Conflict|PayloadTooLarge|RequestEntityTooLarge|UnprocessableEntity|TooManyRequests|InternalServerError|BadGateway|ServiceUnavailable|GatewayTimeout)(?:\s*\.\s*(?:as_u16|value|valueOf|code)\s*\(\s*\)|\s*\.\s*value|\s+as\s+(?:u16|u32|usize|i32|i64|f64))?$/;

const HTTP_STATUS_CONTEXT_RE =
  /(?:\.\s*(?:status(?:_?code|Code|_line|Line)?|StatusCode|getStatus(?:Code)?|http_?status|httpStatus)\s*(?:\(\s*\))?|\b(?:status_code|statusCode|http_status|httpStatus|resp_status|response_status|status_line|actual_status|got_status|res_status|r_status)\b|\bstatus\s*\(\s*\))/i;

const LITERAL_ONLY_RE = /^(?:[-+]?\d[\d_]*(?:\.\d+)?(?:_?[ui]\d+|_?usize|_?isize|[uUlLfFdD])?|true|false|null|None|nil|undefined)$/i;

function findCloseParen(src: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findCloseBrace(src: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitBalancedArgs(src: string, openIdx: number, closeIdx: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = openIdx + 1;
  for (let i = openIdx + 1; i < closeIdx; i++) {
    const ch = src[i]!;
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      args.push(src.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = src.slice(start, closeIdx).trim();
  if (tail) args.push(tail);
  return args;
}

function unwrapParens(raw: string): string {
  let s = raw.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    if (findCloseParen(s, 0) !== s.length - 1) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function stripRustCastSuffix(raw: string): string {
  return unwrapParens(raw).replace(/\s+as\s+(?:u16|u32|u64|usize|i16|i32|i64|isize|f64|int|float)\s*$/i, '').trim();
}

export function isHttp4xx5xxValue(raw: string): boolean {
  const s = unwrapParens(raw);
  if (!s) return false;
  if (HTTP_4XX_5XX_NUMERIC_RE.test(s)) return true;
  const noCast = stripRustCastSuffix(s);
  if (HTTP_4XX_5XX_NUMERIC_RE.test(noCast)) return true;
  return HTTP_4XX_5XX_CONST_RE.test(s) || HTTP_4XX_5XX_CONST_RE.test(noCast);
}

export function isHttpStatusContextExpr(raw: string): boolean {
  const s = stripRustCastSuffix(raw);
  if (!s || LITERAL_ONLY_RE.test(s) || isHttp4xx5xxValue(s)) return false;
  if (/^\s*!|\b(?:not|and|or|if|else|match|switch)\b|\|\||&&|[?!+\-*/^%<>=;{}]|(?<=[^\s&])&/.test(s)) {
    return false;
  }
  return HTTP_STATUS_CONTEXT_RE.test(s);
}

export function isRustHttpNegativeComparison(
  lhs: string,
  op: '==' | '!=' | '>=' | '>',
  rhs: string
): boolean {
  if (op === '!=') return false;
  if (op === '==') {
    return (
      (isHttpStatusContextExpr(lhs) && isHttp4xx5xxValue(rhs)) ||
      (isHttpStatusContextExpr(rhs) && isHttp4xx5xxValue(lhs))
    );
  }
  if (op === '>=') {
    return isHttpStatusContextExpr(lhs) && isHttp4xx5xxValue(rhs);
  }
  // op === '>'
  const cleanRhs = stripRustCastSuffix(rhs);
  return (
    isHttpStatusContextExpr(lhs) &&
    (/^(?:399|[45]\d{2})(?:_?(?:u16|u32|usize|i32))?$/.test(cleanRhs) || isHttp4xx5xxValue(rhs))
  );
}

export function isRustHttpRangeContains(expr: string): boolean {
  const m = unwrapParens(expr).match(
    /^\(?\s*400\s*\.\.=?\s*(?:500|599|600)\s*\)?\s*\.\s*contains\s*\(\s*&?\s*([\s\S]+?)\s*\)$/
  );
  return Boolean(m && isHttpStatusContextExpr(m[1]!));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isExactParamExpr(raw: string, paramName: string): boolean {
  const s = stripRustCastSuffix(raw).replace(/^&\s*(?:mut\s+)?/, '').trim();
  return s === paramName;
}

function stripDeadFalseBranches(body: string): string {
  let out = body;
  const deadBraceRe = /\bif\s*\(?\s*false\s*\)?\s*\{/gi;
  let m: RegExpExecArray | null;
  while ((m = deadBraceRe.exec(out)) !== null) {
    const openBrace = m.index + m[0].length - 1;
    const closeBrace = findCloseBrace(out, openBrace);
    if (closeBrace === -1) break;
    out = out.slice(0, m.index) + out.slice(closeBrace + 1);
    deadBraceRe.lastIndex = m.index;
  }
  const lines = out.split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const pyDead = lines[i]!.match(/^([ \t]*)if\s+(?:\(\s*)?False(?:\s*\))?\s*:/);
    if (!pyDead) {
      kept.push(lines[i]!);
      continue;
    }
    const baseIndent = pyDead[1]!.length;
    while (i + 1 < lines.length) {
      const nxt = lines[i + 1]!;
      if (!nxt.trim()) { i++; continue; }
      const ind = (nxt.match(/^[ \t]*/) ?? [''])[0]!.length;
      if (ind <= baseIndent) break;
      i++;
    }
  }
  return kept.join('\n');
}

function isDistinctHelperStatusExpr(raw: string, paramName: string, body: string): boolean {
  if (!isHttpStatusContextExpr(raw) || isExactParamExpr(raw, paramName)) return false;
  const cleaned = stripRustCastSuffix(raw).replace(/^&\s*(?:mut\s+)?/, '').trim();
  if (!cleaned.includes('.')) return false;
  const recvMatch = cleaned.match(/^([A-Za-z_$][A-Za-z0-9_$]*)\s*\./);
  if (recvMatch) {
    const recv = recvMatch[1]!;
    if (recv === paramName) return false;
    const dummyInitRe = new RegExp(
      `(?:^|[;\\n])\\s*(?:let\\s+(?:mut\\s+)?|const\\s+|var\\s+)?${escapeRegExp(recv)}\\s*(?::[^=]+)?[:=]=?\\s*[^;\\n]*[({][^;\\n]*\\b${escapeRegExp(paramName)}\\b`,
      'm'
    );
    if (dummyInitRe.test(body)) return false;
  }
  return true;
}

/**
 * Checks whether a helper function's cleaned body contains a genuine status assertion
 * comparing a distinct member/method HTTP status expression against `paramName`.
 */
function helperBodyAssertsStatusParam(rawBody: string, paramName: string, isRust: boolean): boolean {
  const body = stripDeadFalseBranches(rawBody);
  if (!paramName || !new RegExp(`\\b${escapeRegExp(paramName)}\\b`).test(body)) return false;

  if (isRust) {
    const assertEqRe = /\b(?:debug_)?assert_eq!\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = assertEqRe.exec(body)) !== null) {
      const open = m.index + m[0].length - 1;
      const close = findCloseParen(body, open);
      if (close === -1) continue;
      const args = splitBalancedArgs(body, open, close);
      if (args.length < 2) continue;
      if (
        (isDistinctHelperStatusExpr(args[0]!, paramName, body) && isExactParamExpr(args[1]!, paramName)) ||
        (isDistinctHelperStatusExpr(args[1]!, paramName, body) && isExactParamExpr(args[0]!, paramName))
      ) {
        return true;
      }
    }
    const assertRe = /\b(?:debug_)?assert!\s*\(/g;
    while ((m = assertRe.exec(body)) !== null) {
      const open = m.index + m[0].length - 1;
      const close = findCloseParen(body, open);
      if (close === -1) continue;
      const args = splitBalancedArgs(body, open, close);
      const expr = unwrapParens(args[0] ?? '');
      if (/\|\||(?<!\|)\|(?!\|)|\^/.test(expr)) continue;
      const eqM = expr.match(/^([\s\S]+?)\s*==\s*([\s\S]+)$/);
      if (
        eqM &&
        ((isDistinctHelperStatusExpr(eqM[1]!, paramName, body) && isExactParamExpr(eqM[2]!, paramName)) ||
          (isDistinctHelperStatusExpr(eqM[2]!, paramName, body) && isExactParamExpr(eqM[1]!, paramName)))
      ) {
        return true;
      }
    }
    return false;
  }

  // JS/TS: expect(<ctx>).toBe(<param>) / toEqual / toStrictEqual (rejecting .not.)
  const expRe = /\bexpect\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = expRe.exec(body)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = findCloseParen(body, open);
    if (close === -1) continue;
    const inner = body.slice(open + 1, close);
    if (!isDistinctHelperStatusExpr(inner, paramName, body)) continue;
    const after = body.slice(close + 1);
    const matcher = after.match(/^\s*\.\s*(toBe|toEqual|toStrictEqual)\s*\(/);
    if (!matcher) continue;
    const mOpen = close + 1 + matcher[0].length - 1;
    const mClose = findCloseParen(body, mOpen);
    if (mClose === -1) continue;
    if (isExactParamExpr(body.slice(mOpen + 1, mClose), paramName)) return true;
  }

  // Multi-lang binary equality assertions: assert.strictEqual / assertEqual / Assert.Equal / require.Equal
  const eqCallRe =
    /\b(?:assert\.(?:strictEqual|equal|Equal)|require\.Equal|Assert\.(?:Equal|AreEqual)|Assertions\.assertEquals|assertEquals|assertEqual)\s*\(/g;
  while ((m = eqCallRe.exec(body)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = findCloseParen(body, open);
    if (close === -1) continue;
    const args = splitBalancedArgs(body, open, close);
    const offset = args.length >= 3 && /^[a-z_][a-z0-9_]*$/i.test(args[0]!) ? 1 : 0;
    const a = args[offset];
    const b = args[offset + 1];
    if (!a || !b) continue;
    if (
      (isDistinctHelperStatusExpr(a, paramName, body) && isExactParamExpr(b, paramName)) ||
      (isDistinctHelperStatusExpr(b, paramName, body) && isExactParamExpr(a, paramName))
    ) {
      return true;
    }
  }

  // Python `assert <ctx> == <param>` or Go `if <ctx> != <param>`
  const pyRe = /\bassert\s+([^\n,;=!]+?)\s*==\s*([^\n,;:#]+)/g;
  while ((m = pyRe.exec(body)) !== null) {
    if (
      (isDistinctHelperStatusExpr(m[1]!, paramName, body) && isExactParamExpr(m[2]!, paramName)) ||
      (isDistinctHelperStatusExpr(m[2]!, paramName, body) && isExactParamExpr(m[1]!, paramName))
    ) {
      return true;
    }
  }
  const goIfRe = /\bif\s+([^\n{;=!]+?)\s*!=\s*([^\n{;]+?)\s*\{/g;
  while ((m = goIfRe.exec(body)) !== null) {
    if (
      (isDistinctHelperStatusExpr(m[1]!, paramName, body) && isExactParamExpr(m[2]!, paramName)) ||
      (isDistinctHelperStatusExpr(m[2]!, paramName, body) && isExactParamExpr(m[1]!, paramName))
    ) {
      return true;
    }
  }
  return false;
}

function parseParamNames(rawParams: string, isGo: boolean): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rawParams.length; i++) {
    const ch = rawParams[i]!;
    if (ch === '(' || ch === '[' || ch === '<' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '>' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(rawParams.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = rawParams.slice(start).trim();
  if (tail) parts.push(tail);

  const names: string[] = [];
  for (const part of parts) {
    if (!part || /^&?(?:mut\s+)?self\b/.test(part)) continue;
    if (isGo) {
      const m = part.match(/^([A-Za-z_][A-Za-z0-9_]*)\b/);
      names.push(m?.[1] ?? '');
    } else {
      const cleaned = part
        .replace(/^(?:mut|ref|readonly|final)\s+/, '')
        .split(/[:=]/)[0]!
        .replace(/^\.\.\./, '')
        .replace(/\?$/, '')
        .trim();
      const m = cleaned.match(/([A-Za-z_$][A-Za-z0-9_$]*)$/);
      names.push(m?.[1] ?? '');
    }
  }
  return names;
}

const SKIP_HELPER_NAMES = new Set([
  'if', 'for', 'while', 'switch', 'match', 'catch', 'return', 'expect', 'assert', 'main'
]);

function extractVerifiedStatusHelpers(
  fullCleanedFile: string,
  relPath: string
): Map<string, Set<number>> {
  const verified = new Map<string, Set<number>>();
  const ext = relPath.toLowerCase();
  const isRust = ext.endsWith('.rs');
  const isPy = ext.endsWith('.py');
  const isGo = ext.endsWith('.go');

  const recordIfVerified = (name: string, paramsRaw: string, body: string) => {
    if (!name || SKIP_HELPER_NAMES.has(name) || /^test_/i.test(name)) return;
    const params = parseParamNames(paramsRaw, isGo);
    for (let idx = 0; idx < params.length; idx++) {
      const pName = params[idx];
      if (!pName) continue;
      if (helperBodyAssertsStatusParam(body, pName, isRust)) {
        let set = verified.get(name);
        if (!set) {
          set = new Set<number>();
          verified.set(name, set);
        }
        set.add(idx);
      }
    }
  };

  if (isPy) {
    const lines = fullCleanedFile.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i]!.match(/^([ \t]*)(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:->[^:]+)?:/);
      if (!m) continue;
      const baseIndent = m[1]!.length;
      const bodyLines: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j]!;
        if (!l.trim()) { bodyLines.push(l); continue; }
        const indent = (l.match(/^[ \t]*/) ?? [''])[0]!.length;
        if (indent <= baseIndent) break;
        bodyLines.push(l);
      }
      recordIfVerified(m[2]!, m[3]!, bodyLines.join('\n'));
    }
    return verified;
  }

  const fnDeclRe = isRust
    ? /\bfn\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>{]*>)?\s*\(/g
    : isGo
      ? /\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/g
      : /\b(?:function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>{]*>)?\s*\(|(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?\()/g;

  let m: RegExpExecArray | null;
  while ((m = fnDeclRe.exec(fullCleanedFile)) !== null) {
    const name = m[1] || m[2] || '';
    const openParen = m.index + m[0].length - 1;
    const closeParen = findCloseParen(fullCleanedFile, openParen);
    if (closeParen === -1) continue;
    const paramsRaw = fullCleanedFile.slice(openParen + 1, closeParen);
    // Find opening brace `{` within a bounded header window (return type / where clause)
    const afterSlice = fullCleanedFile.slice(closeParen + 1, closeParen + 240);
    const braceRel = afterSlice.indexOf('{');
    if (braceRel === -1) continue;
    const semiRel = afterSlice.indexOf(';');
    if (semiRel !== -1 && semiRel < braceRel) continue;
    const openBrace = closeParen + 1 + braceRel;
    const closeBrace = findCloseBrace(fullCleanedFile, openBrace);
    if (closeBrace === -1) continue;
    recordIfVerified(name, paramsRaw, fullCleanedFile.slice(openBrace + 1, closeBrace));
  }

  return verified;
}

/**
 * Counts direct spoof-resistant HTTP 4xx/5xx negative assertions for non-Rust languages
 * (JS/TS, Python, Go, Java, C#) on comment/string-stripped code.
 */
export function countNonRustHttpNegativeAssertions(
  cleanedText: string,
  relPath: string
): number {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('.rs')) return 0;
  let count = 0;

  // 1. JS/TS expect(<statusCtx>).toBe/toEqual/toStrictEqual(4xx/5xx) or supertest .expect(4xx/5xx)
  const isJsTs = /\.[cm]?[jt]sx?$/i.test(lower);
  const expectRe = /\bexpect\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = expectRe.exec(cleanedText)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = findCloseParen(cleanedText, open);
    if (close === -1) continue;
    const inner = cleanedText.slice(open + 1, close);
    const prevChar = m.index > 0 ? cleanedText[m.index - 1] : '';
    // Supertest chained `).expect(400)` — strictly JS/TS files only
    if (prevChar === '.') {
      if (isJsTs) {
        const args = splitBalancedArgs(cleanedText, open, close);
        if (args.length >= 1 && isHttp4xx5xxValue(args[0]!)) {
          count++;
        }
      }
      continue;
    }
    if (!isHttpStatusContextExpr(inner)) continue;
    const after = cleanedText.slice(close + 1);
    const matcher = after.match(
      /^\s*\.\s*(toBe|toEqual|toStrictEqual|toBeGreaterThanOrEqual|toBeGreaterThan)\s*\(/
    );
    if (!matcher) continue;
    const mOpen = close + 1 + matcher[0].length - 1;
    const mClose = findCloseParen(cleanedText, mOpen);
    if (mClose === -1) continue;
    const val = cleanedText.slice(mOpen + 1, mClose).trim();
    if (matcher[1] === 'toBeGreaterThan') {
      if (/^(?:399|[45]\d{2})$/.test(val)) count++;
    } else if (isHttp4xx5xxValue(val)) {
      count++;
    }
  }

  // 2. Multi-language equality assertions (Node assert, Go testify, JUnit/AssertJ, xUnit/NUnit, Python unittest)
  const eqCallRe =
    /\b(?:assert\.(?:strictEqual|equal|Equal)|require\.Equal|Assert\.(?:Equal|AreEqual)|Assertions\.assertEquals|assertEquals|assertEqual)\s*\(/g;
  while ((m = eqCallRe.exec(cleanedText)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = findCloseParen(cleanedText, open);
    if (close === -1) continue;
    const args = splitBalancedArgs(cleanedText, open, close);
    const offset = args.length >= 3 && /^[a-z_][a-z0-9_]*$/i.test(args[0]!) ? 1 : 0;
    const a = args[offset];
    const b = args[offset + 1];
    if (!a || !b) continue;
    if (
      (isHttpStatusContextExpr(a) && isHttp4xx5xxValue(b)) ||
      (isHttpStatusContextExpr(b) && isHttp4xx5xxValue(a))
    ) {
      count++;
    }
  }

  // 3. Java Spring MockMvc / AssertJ / C# FluentAssertions
  const fluentRe =
    /\bstatus\s*\(\s*\)\s*\.\s*(?:is(?:4xxClientError|5xxServerError|BadRequest|Unauthorized|Forbidden|NotFound|MethodNotAllowed|Conflict|UnprocessableEntity|TooManyRequests|InternalServerError)\s*\(\s*\)|is\s*\(\s*([45]\d{2})\s*\))/g;
  const fluentMatches = cleanedText.match(fluentRe);
  if (fluentMatches) count += fluentMatches.length;

  const assertThatRe = /\bassertThat\s*\(/g;
  while ((m = assertThatRe.exec(cleanedText)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = findCloseParen(cleanedText, open);
    if (close === -1) continue;
    if (!isHttpStatusContextExpr(cleanedText.slice(open + 1, close))) continue;
    const after = cleanedText.slice(close + 1);
    const eqM = after.match(/^\s*\.\s*isEqualTo\s*\(/);
    if (!eqM) continue;
    const mOpen = close + 1 + eqM[0].length - 1;
    const mClose = findCloseParen(cleanedText, mOpen);
    if (mClose !== -1 && isHttp4xx5xxValue(cleanedText.slice(mOpen + 1, mClose))) count++;
  }

  const shouldBeRe = /([A-Za-z0-9_.)]+)\s*\.\s*Should\s*\(\s*\)\s*\.\s*Be\s*\(/g;
  while ((m = shouldBeRe.exec(cleanedText)) !== null) {
    if (!isHttpStatusContextExpr(m[1]!)) continue;
    const open = m.index + m[0].length - 1;
    const close = findCloseParen(cleanedText, open);
    if (close !== -1 && isHttp4xx5xxValue(cleanedText.slice(open + 1, close))) count++;
  }

  // 4. Python `assert <ctx> == 4xx` / `>= 400` / `in (400, 404)`
  if (lower.endsWith('.py')) {
    const pyEqRe = /\bassert\s+([^\n,;=!]+?)\s*(==|>=)\s*([^\n,;:#]+)/g;
    while ((m = pyEqRe.exec(cleanedText)) !== null) {
      const lhs = m[1]!.trim();
      const op = m[2]!;
      const rhs = m[3]!.trim();
      if (op === '==' && ((isHttpStatusContextExpr(lhs) && isHttp4xx5xxValue(rhs)) || (isHttpStatusContextExpr(rhs) && isHttp4xx5xxValue(lhs)))) {
        count++;
      } else if (op === '>=' && isHttpStatusContextExpr(lhs) && isHttp4xx5xxValue(rhs)) {
        count++;
      }
    }
    const pyInRe = /\bassert\s+([^\n,;=!]+?)\s+in\s*[(\[{]\s*([^)\]}]+)[)\]}]/g;
    while ((m = pyInRe.exec(cleanedText)) !== null) {
      if (/\bnot\s*$/i.test(m[1]!) || !isHttpStatusContextExpr(m[1]!)) continue;
      const items = m[2]!.split(',').map((x) => x.trim()).filter(Boolean);
      if (items.length > 0 && items.every(isHttp4xx5xxValue)) count++;
    }
  }

  // 5. Go `if resp.StatusCode != 400 {` / `http.StatusBadRequest`
  if (lower.endsWith('.go')) {
    const goIfRe = /\bif\s+([^\n{;=!]+?)\s*!=\s*([^\n{;]+?)\s*\{/g;
    while ((m = goIfRe.exec(cleanedText)) !== null) {
      if (
        (isHttpStatusContextExpr(m[1]!) && isHttp4xx5xxValue(m[2]!)) ||
        (isHttpStatusContextExpr(m[2]!) && isHttp4xx5xxValue(m[1]!))
      ) {
        count++;
      }
    }
  }

  return count;
}

/**
 * Counts verified same-file 1-hop helper calls (`assert_error_json(&r, 400)`) ONLY when
 * `fullCleanedFile` defines that helper with a real status assertion on the checked parameter.
 */
export function countVerifiedHelperHttpNegativeAssertions(
  addedCleanedText: string,
  fullCleanedFile: string,
  relPath: string
): number {
  if (!addedCleanedText.trim() || !fullCleanedFile.trim()) return 0;
  const helpers = extractVerifiedStatusHelpers(fullCleanedFile, relPath);
  if (helpers.size === 0) return 0;

  let count = 0;
  const nameAlt = Array.from(helpers.keys()).map(escapeRegExp).join('|');
  const callRe = new RegExp(`\\b(${nameAlt})\\s*\\(`, 'g');
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(addedCleanedText)) !== null) {
    const name = m[1]!;
    // Skip method calls (`.name(`) and function declarations (`fn/function/def/func name(`)
    const before = addedCleanedText.slice(Math.max(0, m.index - 24), m.index);
    if (/\.\s*$/.test(before) || /\b(?:fn|function|def|func)\s+$/.test(before)) continue;
    const open = m.index + m[0].length - 1;
    const close = findCloseParen(addedCleanedText, open);
    if (close === -1) continue;
    const args = splitBalancedArgs(addedCleanedText, open, close);
    const paramIndices = helpers.get(name)!;
    for (const idx of paramIndices) {
      if (idx < args.length && isHttp4xx5xxValue(args[idx]!)) {
        count++;
        break;
      }
    }
  }
  return count;
}
