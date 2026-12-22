import {
  findMatchingBraceEnd,
  findMatchingParenEnd,
  stripCommentsPreservingLiterals
} from '../lexer.js';
import { stripStringsForAssertionScan } from './assertion-scan.js';
import { locateLiveTestBlockSpans } from './block-extract.js';
import {
  collapseMultilineImports,
  detectTestFileCommentStyle,
  extractImportMetadata,
  IMPORT_LINE_RE,
  maskCommentsPreservingOffsets
} from './import-lexer.js';
import type { TestBlockSnapshot } from './types.js';

const RESERVED_TEST_HELPER_NAMES = new Set([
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
  /\b(?:eval|exec|Function|global|globals|locals|vars|nonlocal|globalThis|window|__proto__|prototype|setattr|delattr|builtins|__builtins__|__import__|__dict__|__setitem__|__setattr__|monkeypatch|unsafe|before|beforeEach|beforeAll|after|afterEach|afterAll|skip|only|todo)\b|\b(?:process\.exit|sys\.modules|sys\.exit|os\._exit|os\.Exit|os\.Args|flag\.Set|pytest\.exit|unittest\.mock|Object\.(?:assign|definePropert(?:y|ies)|setPrototypeOf)|Reflect\.|t\.Skip(?:Now|f)?|pytest\.skip|unittest\.skip)\b|(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\]|::[A-Za-z_]\w*)\s*=(?!=)|=\s*(?:assert|expect|test|it|describe)\b/;

export const DISALLOWED_NEW_TEST_BLOCK_RE =
  /\b(?:eval|exec|Function|globals|locals|vars|globalThis|window|__proto__|prototype|setattr|delattr|builtins|__builtins__|__import__|__dict__|__setitem__|__setattr__|monkeypatch|unsafe|ProcessBuilder)\b|\b(?:process\s*\.\s*exit|sys\.modules|sys\.exit|os\._exit|os\.Exit|os\.Args|flag\.Set|pytest\.exit|unittest\.mock|System\s*\.\s*exit|Runtime\s*\.\s*getRuntime|Object\.(?:assign|definePropert(?:y|ies)|setPrototypeOf)|Reflect\.)\b|(?<![.\w$])exit\s*\(|\b(?:assert|expect|test|it|describe)\s*(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\])\s*=(?!=)|=\s*(?:assert|expect|test|it|describe)\b/;

export function extractReferencedIdentifiersFromBlocks(
  blocks: readonly TestBlockSnapshot[],
  outsideSkeleton?: string
): Set<string> {
  const ids = new Set<string>();
  const identRe = /\b([A-Za-z_$][\w$]*)\b/g;
  for (const b of blocks) {
    let m: RegExpExecArray | null;
    while ((m = identRe.exec(b.normalizedBody)) !== null) {
      ids.add(m[1]!);
    }
  }
  if (outsideSkeleton) {
    const cleanedSkel = outsideSkeleton.replace(/<<SR_BLOCK:[^>]+>>/g, ' ');
    let m: RegExpExecArray | null;
    while ((m = identRe.exec(cleanedSkel)) !== null) {
      ids.add(m[1]!);
    }
  }
  return ids;
}

function isHelperBodySafe(body: string, protectedIds: Set<string>): boolean {
  if (body.includes('<<SR_BLOCK:')) return false;
  if (DISALLOWED_HELPER_BODY_RE.test(body)) return false;
  // Reject any reassignment of a protected/imported/RED-referenced identifier inside helper body
  const assignRe = /(?:^|[^\w.$])([A-Za-z_$][\w$]*)\s*=(?!=)/g;
  let m: RegExpExecArray | null;
  while ((m = assignRe.exec(body)) !== null) {
    if (protectedIds.has(m[1]!)) return false;
  }
  return true;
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
        // Could be TS inline object return type `: { a: number; b: string } { ... }`
        const closeTypeBrace = findMatchingBraceEnd(text, i);
        if (closeTypeBrace !== -1) {
          let look = closeTypeBrace;
          while (look < n && /\s/.test(text[look]!)) look++;
          // If followed by `{` or `|` / `&` / `[` (union/array return type), this `{...}` was a type!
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

/**
 * Strips strictly benign newly added top-level helper functions (`function`, Rust `fn`, Go `func`,
 * Python `def`) from `rebuilt` when comparing GREEN outside-block skeleton against RED, ONLY if
 * the helper does not shadow any protected/RED-referenced symbol, wraps zero RED blocks, and has
 * zero monkey-patching/hook/global side effects.
 */
function stripBenignAdditiveHelpers(
  rebuilt: string,
  style: 'c-family' | 'python',
  protectedIds: Set<string>
): string {
  if (style === 'python') {
    const lines = rebuilt.split('\n');
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const cur = lines[i]!;
      const m = cur.match(/^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
      if (m) {
        const indentLen = m[1]!.length;
        const fnName = m[2]!;
        let endLine = i;
        for (let j = i + 1; j < lines.length; j++) {
          const nxt = lines[j]!;
          if (nxt.trim() === '') continue;
          const nxtIndent = nxt.match(/^(\s*)/)?.[1]?.length ?? 0;
          if (nxtIndent <= indentLen) break;
          endLine = j;
        }
        const blockText = lines.slice(i, endLine + 1).join('\n');
        // Extract full parameter list `( ... )` and reject any function call `(` inside default args
        // (prevents import-time execution like `def f(_=globals().__setitem__(...)):`!).
        const openP = blockText.indexOf('(');
        const closeP = openP !== -1 ? findMatchingParenEnd(blockText, openP) : -1;
        const paramInner = openP !== -1 && closeP !== -1 ? blockText.slice(openP + 1, closeP - 1) : '(';
        const hasCallInDefaultArgs = paramInner.includes('(');
        // Never strip decorated functions (e.g. @pytest.fixture) or anything colliding with protectedIds
        const prevNonEmpty = out.length > 0 ? out[out.length - 1]!.trim() : '';
        const hasDecoratorAbove = prevNonEmpty.startsWith('@');
        if (
          !hasCallInDefaultArgs &&
          !hasDecoratorAbove &&
          !fnName.startsWith('test_') &&
          !protectedIds.has(fnName) &&
          !RESERVED_TEST_HELPER_NAMES.has(fnName) &&
          isHelperBodySafe(blockText, protectedIds)
        ) {
          i = endLine;
          continue;
        }
      }
      out.push(cur);
    }
    return out.join('\n');
  }

  // c-family: JS/TS `function foo(...) { ... }`, Rust `fn foo(...) -> ... { ... }`, Go `func foo(...) ... { ... }`
  const helperHeaderRe =
    /(?:^|\n)[ \t]*(?:(?:export[ \t]+)?(?:async[ \t]+)?function[ \t]+([A-Za-z_$][\w$]*)[ \t]*(?:<[^>{;]*>)?[ \t]*\(|(?:pub(?:\([^)]*\))?[ \t]+)?(?:async[ \t]+)?fn[ \t]+([A-Za-z_]\w*)(?:<[^>{;]*>)?[ \t]*\(|func[ \t]+([A-Za-z_]\w*)[ \t]*\()/gm;
  const rangesToStrip: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = helperHeaderRe.exec(rebuilt)) !== null) {
    const fnName = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!fnName || protectedIds.has(fnName) || RESERVED_TEST_HELPER_NAMES.has(fnName)) continue;
    const matchStart = m[0]!.startsWith('\n') ? m.index + 1 : m.index;
    const openParen = rebuilt.indexOf('(', matchStart);
    if (openParen === -1) continue;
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

  if (rangesToStrip.length === 0) return rebuilt;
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

const STRICT_BENIGN_SUITE_HEADER_RE =
  /^(?:describe|context|suite)\s*\(\s*(['"`])(?:\\.|(?!\1).)+\1\s*,\s*(?:async\s+)?(?:\(\s*\)\s*=>|function\s*\(\s*\))\s*\{/;

/**
 * Strips strictly empty newly added `describe`/`context`/`suite` blocks (zero `.skip`/`.only`/`.todo`,
 * zero callback parameters/defaults/side-effect expressions before `{`, zero `<<SR_BLOCK:...>>`,
 * and zero remaining statements/hooks/bindings inside after new test blocks & benign helpers have
 * been stripped). Runs up to 5 passes for nested new `describe` groups.
 */
function stripEmptyBenignDescribeSuites(rebuilt: string): string {
  let current = rebuilt;
  const suiteRe =
    /(?:^|[^\w.])(?:describe|context|suite)[ \t]*\([ \t]*(['"`])((?:\\.|(?!\1).)+)\1/gm;
  for (let pass = 0; pass < 5; pass++) {
    const ranges: Array<[number, number]> = [];
    suiteRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = suiteRe.exec(current)) !== null) {
      const leadingNonWord = /^[dcs]/.test(m[0]!) ? 0 : 1;
      const startIdx = m.index + leadingNonWord;
      const openParen = current.indexOf('(', startIdx);
      if (openParen === -1) continue;
      const closeParen = findMatchingParenEnd(current, openParen);
      if (closeParen === -1) continue;
      let endIdx = closeParen;
      while (endIdx < current.length && (current[endIdx] === ' ' || current[endIdx] === '\t')) endIdx++;
      if (current[endIdx] === ';') endIdx++;

      const fullCall = current.slice(startIdx, closeParen);
      if (fullCall.includes('<<SR_BLOCK:')) continue;
      if (DISALLOWED_HELPER_BODY_RE.test(fullCall)) continue;
      // Enforce strict zero-parameter callback header before `{` (blocks default-arg / comma / && side effects!)
      const headerMatch = fullCall.match(STRICT_BENIGN_SUITE_HEADER_RE);
      if (!headerMatch) continue;
      const bodyOpenBrace = headerMatch[0].length - 1;
      const bodyEndRel = findMatchingBraceEnd(fullCall, bodyOpenBrace);
      if (bodyEndRel === -1) continue;
      const afterBody = fullCall.slice(bodyEndRel, fullCall.length - 1).trim();
      if (afterBody !== '') continue;
      const innerBody = fullCall.slice(bodyOpenBrace + 1, bodyEndRel - 1);
      // Inner body MUST be strictly empty (only whitespace and optional semicolons — zero hooks/statements!)
      if (innerBody.replace(/[\s;]+/g, '') !== '') continue;

      ranges.push([startIdx, endIdx]);
      suiteRe.lastIndex = endIdx;
    }
    if (ranges.length === 0) break;
    let next = '';
    let cursor = 0;
    for (const [s, e] of ranges) {
      if (s >= cursor) {
        next += current.slice(cursor, s) + '\n';
        cursor = e;
      }
    }
    next += current.slice(cursor);
    current = next;
  }
  return current;
}

/**
 * Computes a deterministic structural skeleton of everything OUTSIDE test blocks:
 * - Each RED test block is anchored as `<<SR_BLOCK:<id>>>` at its exact structural position;
 * - Newly added independent test blocks (not in `redBlockIds`) are removed cleanly;
 * - When `ignoreNewSafeImports` is active at GREEN, benign additive imports, pure non-shadowing
 *   helper functions, and empty newly added `describe`/`context`/`suite` blocks (zero hooks, zero
 *   `.skip`/`.only`, zero RED blocks inside) are tolerated;
 * - ANY wrapper (`if (false)`, `describe.skip`), decorator (`@unittest.skip`), hook (`before`),
 *   multiline import swap, helper shadowing, or top-level statement tampering breaks skeleton equality!
 */
export const DISALLOWED_JAVA_NEW_TEST_RE =
  /\b(?:System\s*\.\s*exit|Runtime\s*\.\s*getRuntime|ProcessBuilder|return\b|if\s*\(\s*false\s*\)|skip)\b|(?<![.\w$])exit\s*\(/;

/**
 * In pure Java test files using `void test_*()` methods invoked from `main(String[] args)`,
 * tolerates ONLY strictly trailing `test_<newId>();` (or `ClassName.test_<newId>();`) calls
 * at the very end of `main(...)` referencing newly added benign `test_*` methods.
 * Scans on a 1:1 length-preserving string-masked view so fake `main()` signatures inside
 * string literals are NEVER altered, and supports both `String[] args` and `String args[]`.
 */
function stripTrailingBenignJavaMainCalls(
  rebuilt: string,
  newBenignJavaTestIds: Set<string>
): string {
  if (newBenignJavaTestIds.size === 0) return rebuilt;
  const scanView = stripStringsForAssertionScan(rebuilt, 'c-family', true);
  const mainRe =
    /\b(?:public\s+)?static\s+void\s+main\s*\(\s*String\s*(?:(?:\[\s*\]|\.\.\.)\s*[A-Za-z_]\w*|[A-Za-z_]\w*\s*\[\s*\])\s*\)\s*(?:throws\s+[A-Za-z0-9_.,\s]+)?\{/g;
  let result = rebuilt;
  const matches: Array<{ openBrace: number; closeBrace: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = mainRe.exec(scanView)) !== null) {
    const openBrace = m.index + m[0].length - 1;
    const endIdx = findMatchingBraceEnd(scanView, openBrace);
    if (endIdx === -1) continue;
    matches.push({ openBrace, closeBrace: endIdx - 1 });
  }
  // Apply from end to start so offsets remain valid
  for (let k = matches.length - 1; k >= 0; k--) {
    const { openBrace, closeBrace } = matches[k]!;
    let body = result.slice(openBrace + 1, closeBrace);
    // Repeatedly strip ONLY strictly trailing simple calls `test_foo();` / `Cls.test_foo();`
    while (true) {
      const tailMatch = body.match(/((?:^|[\n;{}])\s*)(?:[A-Za-z_]\w*\.)?(test_[A-Za-z0-9_]+)\s*\(\s*\)\s*;\s*$/);
      if (!tailMatch) break;
      const calledId = tailMatch[2]!;
      if (!newBenignJavaTestIds.has(calledId)) break;
      const cutLen = tailMatch[0].length - tailMatch[1]!.length;
      body = body.slice(0, body.length - cutLen);
    }
    result = result.slice(0, openBrace + 1) + body + result.slice(closeBrace);
  }
  return result;
}

export function computeOutsideSkeleton(
  content: string,
  redBlockIds: Set<string>,
  options: {
    ignoreNewSafeImports?: {
      origImports: Set<string>;
      protectedIds: Set<string>;
      newBenignJavaTestIds?: Set<string>;
    };
  } = {}
): string {
  const text = content.replace(/\r\n/g, '\n');
  const style = detectTestFileCommentStyle(text);
  const masked = maskCommentsPreservingOffsets(text, style);
  const spans = locateLiveTestBlockSpans(text).sort((a, b) => a.start - b.start);

  let rebuilt = '';
  let cursor = 0;
  for (const sp of spans) {
    if (sp.start < cursor) continue;
    rebuilt += masked.slice(cursor, sp.start);
    let end = sp.end;
    // Consume optional immediately following semicolon so adding/removing a new test block leaves identical syntax
    while (end < masked.length && (masked[end] === ' ' || masked[end] === '\t')) end++;
    if (masked[end] === ';') end++;
    if (redBlockIds.has(sp.id)) {
      rebuilt += `\n<<SR_BLOCK:${sp.id}>>\n`;
    } else {
      rebuilt += '\n';
    }
    cursor = end;
  }
  rebuilt += masked.slice(cursor);

  if (options.ignoreNewSafeImports) {
    rebuilt = stripBenignAdditiveHelpers(rebuilt, style, options.ignoreNewSafeImports.protectedIds);
    if (style === 'c-family') {
      rebuilt = stripEmptyBenignDescribeSuites(rebuilt);
      if (
        options.ignoreNewSafeImports.newBenignJavaTestIds &&
        options.ignoreNewSafeImports.newBenignJavaTestIds.size > 0
      ) {
        rebuilt = stripTrailingBenignJavaMainCalls(
          rebuilt,
          options.ignoreNewSafeImports.newBenignJavaTestIds
        );
      }
    }
  }

  const logicalLines = collapseMultilineImports(rebuilt);
  const kept: string[] = [];
  for (const rawLine of logicalLines) {
    const line = rawLine.trim().replace(/\s+/g, ' ');
    if (!line || line === ';') continue;
    if (options.ignoreNewSafeImports && IMPORT_LINE_RE.test(line)) {
      const noSemi = line.replace(/;$/, '');
      if (!options.ignoreNewSafeImports.origImports.has(noSemi)) {
        const isDangerousJvmImport = /\bjava\.lang\.(?:System|Runtime|ProcessBuilder)\b/.test(noSemi);
        const meta = extractImportMetadata(line);
        const collides = meta.importedIdentifiers.some((id) =>
          options.ignoreNewSafeImports!.protectedIds.has(id)
        );
        if (!isDangerousJvmImport && !collides) {
          continue; // Allow benign additive new imports that do not shadow RED bindings or import JVM exit hooks
        }
      }
    }
    kept.push(line.replace(/;$/, ''));
  }
  return kept.join('\n').replace(/\s+/g, ' ').trim();
}

export function stripTestBlockSpans(content: string): string {
  const text = content.replace(/\r\n/g, '\n');
  const spans = locateLiveTestBlockSpans(text).sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const sp of spans) {
    if (sp.start >= cursor) {
      out += text.slice(cursor, sp.start) + '\n';
      cursor = sp.end;
    }
  }
  out += text.slice(cursor);
  return out;
}

export function hasTopLevelShadowingOrRebinding(
  currentContent: string,
  protectedIds: string[],
  origImports: string[]
): string | null {
  const style: 'c-family' | 'python' = /^\s*(?:def\s+test_|import\s+pytest|import\s+unittest|from\s+[\w.]+\s+import\b)/m.test(
    currentContent
  )
    ? 'python'
    : 'c-family';
  const outsideBlocks = stripCommentsPreservingLiterals(
    stripTestBlockSpans(currentContent),
    style
  );
  const origImportSet = new Set(origImports);
  const guarded = new Set<string>([
    ...protectedIds,
    'assert',
    'expect',
    'test',
    'it'
  ]);

  for (const rawLine of outsideBlocks.split('\n')) {
    const line = rawLine.trim().replace(/\s+/g, ' ');
    if (!line) continue;
    const noSemi = line.replace(/;$/, '');
    if (origImportSet.has(noSemi)) continue;
    // Allow genuine NEW import lines that don't shadow protected identifiers
    const jsDecl = line.match(
      /^(?:export\s+)?(?:(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=|(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(|class\s+([A-Za-z_$][\w$]*)\b)/
    );
    const declName = jsDecl?.[1] ?? jsDecl?.[2] ?? jsDecl?.[3];
    if (declName && guarded.has(declName)) {
      return `top-level redeclaration/shadowing of "${declName}"`;
    }
    const pyDecl = line.match(/^(?:(?:async\s+)?def|class)\s+([A-Za-z_]\w*)\b/);
    if (pyDecl?.[1] && guarded.has(pyDecl[1])) {
      return `top-level redefinition of "${pyDecl[1]}"`;
    }
    const bareAssign = line.match(/^([A-Za-z_$][\w$]*)\s*=(?!=)/);
    if (bareAssign?.[1] && guarded.has(bareAssign[1])) {
      return `top-level reassignment of "${bareAssign[1]}"`;
    }
    const propMock = line.match(/^(?:assert|expect)\.[A-Za-z_$][\w$]*\s*=(?!=)/);
    if (propMock) {
      return `top-level monkey-patching of assertion helper`;
    }
  }
  return null;
}
