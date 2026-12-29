/**
 * Strict lexical validator & absorber for Python decorators attached to NEWLY ADDED GREEN
 * test blocks ONLY.
 *
 * Security model:
 * - NEVER applied to RED-recorded test blocks (any decorator edit on a RED block breaks
 *   `outsideSkeleton` equality).
 * - Only allows allowlisted non-skip decorators (`@patch`, `@mock.patch`, `@unittest.mock.patch`,
 *   `@pytest.mark.parametrize`, `@parameterized`).
 * - Tokenizes the decorator call arguments strictly as PURE LITERALS / CONSTANTS ONLY:
 *   - Forbids ALL function/method calls `ident(...)` inside decorator arguments (blocks
 *     import-time side effects like `new=put_item(cf().f_globals, ...)` or `SHARED.clear()`);
 *   - Forbids walrus `:=`, `lambda`, `f"..."` f-strings, string `+` concatenation, implicit
 *     adjacent string concatenation (`"o" "s.system"`), hex/unicode/octal escapes (`\x62`),
 *     and dunder identifiers (`__...__`);
 *   - Validates `@patch` target strings specifically against dangerous runtime/builtin roots
 *     (`builtins`, `sys`, `os`, `subprocess`, `importlib`, `inspect`, `operator`, `unittest`, etc.)
 *     WITHOUT false-positiving on legitimate keyword values like `return_value="open"` or comments.
 */

const ALLOWED_ADDITIVE_PY_DECORATOR_HEAD_RE =
  /^@((?:(?:unittest\.)?(?:mock\.)?patch(?:\.(?:object|dict|multiple))?)|pytest\.mark\.parametrize|parameterized(?:\.expand)?)\s*\(/;

const DANGEROUS_PATCH_ROOT_MODULES = new Set([
  'builtins', '__builtins__', 'sys', 'os', 'subprocess', 'importlib', 'inspect', 'operator',
  'ctypes', 'gc', 'shutil', 'socket', 'unittest', 'pytest', 'signal', 'atexit', 'runpy',
  'marshal', 'pickle', 'posix', 'nt', 'io', 'codecs', 'linecache', 'traceback', 'types'
]);

const DANGEROUS_PATCH_TARGET_SEGMENTS = new Set([
  'eval', 'exec', 'compile', '__import__', 'exit', '_exit', 'setattr', 'delattr',
  'getattr', 'globals', 'locals', 'vars', 'open', 'breakpoint', 'input', 'system', 'popen'
]);

const DISALLOWED_ARG_IDENTIFIERS = new Set([
  'lambda', 'eval', 'exec', 'compile', 'open', 'getattr', 'setattr', 'delattr', 'globals',
  'locals', 'vars', 'type', 'object', 'breakpoint', 'input', 'super', 'classmethod',
  'staticmethod', 'property', 'yield', 'await', 'import', 'from', 'as', 'if', 'else', 'for',
  'in', 'while', 'with', 'try', 'except', 'finally', 'raise', 'assert', 'del', 'global',
  'nonlocal', 'skip', 'skipIf', 'skipUnless', 'xfail', 'expectedFailure'
]);

type DecToken =
  | { kind: 'str'; value: string }
  | { kind: 'num'; value: string }
  | { kind: 'ident'; value: string }
  | { kind: 'punct'; value: string };

function tokenizePureLiteralPythonArgs(argsBody: string): DecToken[] | null {
  const tokens: DecToken[] = [];
  let i = 0;
  const len = argsBody.length;
  while (i < len) {
    const ch = argsBody[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '#') {
      while (i < len && argsBody[i] !== '\n') i++;
      continue;
    }
    // Disallow f-strings / raw+f combinations / arbitrary string prefixes other than plain `r`/`b`
    if (/[a-zA-Z]/.test(ch) && i + 1 < len && (argsBody[i + 1] === '"' || argsBody[i + 1] === "'")) {
      const pref = ch.toLowerCase();
      if (pref !== 'r' && pref !== 'b') return null;
      i++;
    } else if (
      /[a-zA-Z]/.test(ch) &&
      i + 2 < len &&
      /[a-zA-Z]/.test(argsBody[i + 1]!) &&
      (argsBody[i + 2] === '"' || argsBody[i + 2] === "'")
    ) {
      const pref = argsBody.slice(i, i + 2).toLowerCase();
      if (pref !== 'rb' && pref !== 'br') return null;
      i += 2;
    }

    if (argsBody[i] === '"' || argsBody[i] === "'") {
      const q = argsBody[i]!;
      const triple = argsBody.slice(i, i + 3) === q.repeat(3);
      const delim = triple ? q.repeat(3) : q;
      i += delim.length;
      let val = '';
      let closed = false;
      while (i < len) {
        if (argsBody[i] === '\\') {
          const next = argsBody[i + 1] ?? '';
          // Reject hex/unicode/named/octal escapes that can smuggle hidden module names (`\x62uiltins`)
          if (/[xuUN0-7]/.test(next)) return null;
          val += next;
          i += 2;
          continue;
        }
        if (argsBody.startsWith(delim, i)) {
          i += delim.length;
          closed = true;
          break;
        }
        val += argsBody[i]!;
        i++;
      }
      if (!closed) return null;
      // Reject implicit adjacent string literal concatenation (`"o" "s.system"`)
      if (tokens.length > 0 && tokens[tokens.length - 1]!.kind === 'str') return null;
      tokens.push({ kind: 'str', value: val });
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[0-9_.]/.test(argsBody[j]!)) j++;
      tokens.push({ kind: 'num', value: argsBody.slice(i, j) });
      i = j;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_]/.test(argsBody[j]!)) j++;
      const ident = argsBody.slice(i, j);
      if (ident.startsWith('__') || DISALLOWED_ARG_IDENTIFIERS.has(ident)) return null;
      tokens.push({ kind: 'ident', value: ident });
      i = j;
      continue;
    }

    // Disallow walrus `:=`, comparisons `==`/`!=`, string/math `+` concat, semicolons, etc.
    if (ch === ':' && argsBody[i + 1] === '=') return null;
    if (ch === '=' && argsBody[i + 1] === '=') return null;
    if (ch === ';' || ch === '+' || ch === '*' || ch === '/' || ch === '%' || ch === '|' || ch === '&' || ch === '^' || ch === '~' || ch === '<' || ch === '>' || ch === '!' || ch === '@' || ch === '\\') {
      return null;
    }
    if ('()[],:={}-.'.includes(ch)) {
      // Allow unary `-` ONLY before a number literal
      if (ch === '-' && !(i + 1 < len && /[0-9]/.test(argsBody[i + 1]!))) return null;
      tokens.push({ kind: 'punct', value: ch });
      i++;
      continue;
    }
    return null;
  }
  return tokens;
}

function isSafePatchTargetString(target: string): boolean {
  const trimmed = target.trim();
  if (!trimmed) return false;
  const segs = trimmed.split('.');
  if (segs.some((s) => !s || s.startsWith('__'))) return false;
  if (DANGEROUS_PATCH_ROOT_MODULES.has(segs[0]!.toLowerCase())) return false;
  if (segs.some((s) => DANGEROUS_PATCH_TARGET_SEGMENTS.has(s.toLowerCase()))) return false;
  return true;
}

function isSafeAdditivePythonDecoratorBlock(rawBlock: string): boolean {
  const trimmed = rawBlock.trim();
  const headMatch = trimmed.match(ALLOWED_ADDITIVE_PY_DECORATOR_HEAD_RE);
  if (!headMatch) return false;
  const decoratorName = headMatch[1]!;
  const openParenIdx = headMatch[0].length - 1;

  // Locate matching closing paren respecting Python strings & comments
  let depth = 0;
  let closeParenIdx = -1;
  for (let i = openParenIdx; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === '#') {
      while (i < trimmed.length && trimmed[i] !== '\n') i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const triple = trimmed.slice(i, i + 3) === ch.repeat(3);
      const delim = triple ? ch.repeat(3) : ch;
      i += delim.length;
      let closed = false;
      while (i < trimmed.length) {
        if (trimmed[i] === '\\') {
          i += 2;
          continue;
        }
        if (trimmed.startsWith(delim, i)) {
          i += delim.length - 1;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) return false;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) {
        closeParenIdx = i;
        break;
      }
    }
  }
  if (closeParenIdx === -1) return false;

  // Nothing except optional whitespace + `# comment` may trail after closing `)`
  const trailing = trimmed.slice(closeParenIdx + 1).replace(/#[^\n]*/g, '').trim();
  if (trailing !== '') return false;

  const argsBody = trimmed.slice(openParenIdx + 1, closeParenIdx);
  const tokens = tokenizePureLiteralPythonArgs(argsBody);
  if (!tokens) return false;

  // Verify delimiter balance and block ALL function/method calls `ident(...)` or `)...(` or `](`
  let p = 0;
  let b = 0;
  let c = 0;
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k]!;
    const prev = k > 0 ? tokens[k - 1]! : null;
    if (tok.kind === 'punct') {
      if (tok.value === '(') {
        // An `(` immediately after an identifier, `)`, `]`, or string is a call — FORBIDDEN!
        if (prev && (prev.kind === 'ident' || prev.kind === 'str' || (prev.kind === 'punct' && (prev.value === ')' || prev.value === ']')))) {
          return false;
        }
        p++;
      } else if (tok.value === ')') {
        p--;
        if (p < 0) return false;
      } else if (tok.value === '[') {
        // Subscript access `OBJ[...]` on an identifier is forbidden; only pure list literals allowed
        if (prev && (prev.kind === 'ident' || (prev.kind === 'punct' && (prev.value === ')' || prev.value === ']')))) {
          return false;
        }
        b++;
      } else if (tok.value === ']') {
        b--;
        if (b < 0) return false;
      } else if (tok.value === '{') {
        c++;
      } else if (tok.value === '}') {
        c--;
        if (c < 0) return false;
      }
    }
  }
  if (p !== 0 || b !== 0 || c !== 0) return false;

  // For `@patch` / `@mock.patch` / `@unittest.mock.patch` (and `.object`/`.dict`/`.multiple`),
  // inspect target string arguments (first positional arg and `target=` kwarg) specifically.
  const isPatchDecorator = /(?:^|\.)patch(?:\.(?:object|dict|multiple))?$/.test(decoratorName);
  if (isPatchDecorator) {
    const firstTok = tokens[0];
    if (firstTok?.kind === 'str' && !isSafePatchTargetString(firstTok.value)) {
      return false;
    }
    for (let k = 0; k + 2 < tokens.length; k++) {
      if (
        tokens[k]!.kind === 'ident' &&
        tokens[k]!.value === 'target' &&
        tokens[k + 1]!.kind === 'punct' &&
        tokens[k + 1]!.value === '=' &&
        tokens[k + 2]!.kind === 'str' &&
        !isSafePatchTargetString(tokens[k + 2]!.value)
      ) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Returns the adjusted start offset in `masked` for a NEWLY ADDED Python test block starting at
 * `defLineIdx`, absorbing contiguous same-indent allowlisted pure-literal decorators immediately
 * above it. If ANY attached decorator is unsafe or malformed, returns `lineOffsets[defLineIdx]`
 * unchanged (fail-closed) so `outsideSkeleton` rejects the edit.
 */
export function findSafePythonAdditiveDecoratorStart(
  maskedLines: readonly string[],
  rawLines: readonly string[],
  lineOffsets: readonly number[],
  defLineIdx: number
): number {
  const defLine = maskedLines[defLineIdx] ?? '';
  const defIndent = defLine.match(/^(\s*)/)?.[1] ?? '';
  const defaultStart = lineOffsets[defLineIdx] ?? 0;

  let cursor = defLineIdx - 1;
  const blocks: Array<{ startLine: number; endLine: number }> = [];

  while (cursor >= 0) {
    while (cursor >= 0 && (maskedLines[cursor] ?? '').trim() === '') {
      const rawTrim = (rawLines[cursor] ?? '').trim();
      if (rawTrim.startsWith('#')) {
        cursor--;
        continue;
      }
      break;
    }
    if (cursor < 0 || (maskedLines[cursor] ?? '').trim() === '') break;

    const endLine = cursor;
    let startLine = endLine;
    let foundAt = false;
    const minLine = Math.max(0, endLine - 120);
    for (let k = endLine; k >= minLine; k--) {
      const mLine = maskedLines[k] ?? '';
      if (mLine.trim() === '') continue;
      const indent = mLine.match(/^(\s*)/)?.[1] ?? '';
      if (indent.length < defIndent.length) break;
      const restAtIndent = mLine.slice(defIndent.length);
      if (indent === defIndent && restAtIndent.startsWith('@')) {
        startLine = k;
        foundAt = true;
        break;
      }
      // Allow closing brackets/parens/braces at exact `defIndent` (e.g. `])` in multiline `@parametrize`)
      if (indent === defIndent && !/^[)\]}]/.test(restAtIndent)) {
        break;
      }
    }

    if (!foundAt) break;
    blocks.push({ startLine, endLine });
    cursor = startLine - 1;
  }

  if (blocks.length === 0) return defaultStart;

  for (const blk of blocks) {
    const rawSlice = rawLines.slice(blk.startLine, blk.endLine + 1).join('\n');
    if (!isSafeAdditivePythonDecoratorBlock(rawSlice)) {
      return defaultStart;
    }
  }

  const earliest = blocks[blocks.length - 1]!.startLine;
  return lineOffsets[earliest] ?? defaultStart;
}
