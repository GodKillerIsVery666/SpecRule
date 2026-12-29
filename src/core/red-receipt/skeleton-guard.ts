import {
  findMatchingBraceEnd,
  findMatchingParenEnd
} from '../lexer.js';
import { stripStringsForAssertionScan } from './assertion-scan.js';
import { locateLiveTestBlockSpans } from './block-extract.js';
import {
  DISALLOWED_HELPER_BODY_RE,
  stripBenignAdditiveHelpers
} from './helper-strip.js';
import {
  collapseMultilineImports,
  detectTestFileCommentStyle,
  extractImportMetadata,
  IMPORT_LINE_RE,
  maskCommentsPreservingOffsets
} from './import-lexer.js';
import { findSafePythonAdditiveDecoratorStart } from './python-decorators.js';
import type { TestBlockSnapshot, TopLevelShadowEntry } from './types.js';

export { DISALLOWED_HELPER_BODY_RE };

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

  let pyRawLines: string[] | null = null;
  let pyMaskedLines: string[] | null = null;
  let pyLineOffsets: number[] | null = null;
  if (style === 'python' && options.ignoreNewSafeImports) {
    pyRawLines = text.split('\n');
    pyMaskedLines = masked.split('\n');
    pyLineOffsets = [];
    let off = 0;
    for (const l of pyMaskedLines) {
      pyLineOffsets.push(off);
      off += l.length + 1;
    }
  }

  let rebuilt = '';
  let cursor = 0;
  for (const sp of spans) {
    if (sp.start < cursor) continue;
    let effectiveStart = sp.start;
    if (
      sp.blockKind === 'python' &&
      !redBlockIds.has(sp.id) &&
      pyRawLines &&
      pyMaskedLines &&
      pyLineOffsets
    ) {
      const defLineIdx = pyLineOffsets.indexOf(sp.start);
      if (defLineIdx > 0) {
        const decStart = findSafePythonAdditiveDecoratorStart(
          pyMaskedLines,
          pyRawLines,
          pyLineOffsets,
          defLineIdx
        );
        if (decStart >= cursor && decStart < sp.start) {
          effectiveStart = decStart;
        }
      }
    }
    rebuilt += masked.slice(cursor, effectiveStart);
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

  const logicalLines = collapseMultilineImports(rebuilt, style);
  const kept: string[] = [];
  for (const rawLine of logicalLines) {
    const line = rawLine.trim().replace(/\s+/g, ' ');
    if (!line || line === ';') continue;
    if (options.ignoreNewSafeImports && IMPORT_LINE_RE.test(line)) {
      const noSemi = line.replace(/;$/, '');
      const isSingleStatement =
        style === 'python'
          ? !stripStringsForAssertionScan(noSemi, 'python', true).includes(';')
          : splitTopLevelStatements(noSemi).length === 1;
      if (isSingleStatement && !options.ignoreNewSafeImports.origImports.has(noSemi)) {
        const isDangerousJvmImport = /\bjava\.lang\.(?:System|Runtime|ProcessBuilder)\b/.test(noSemi);
        const isDangerousPyImport =
          style === 'python' &&
          /^(?:from\s+(?:builtins|inspect|operator|ctypes|importlib|sys|gc|runpy|marshal)\b|import\s+(?:[^#\n]*,\s*)?(?:builtins|inspect|operator|ctypes|importlib|sys|gc|runpy|marshal)\b)/.test(
            noSemi
          );
        const meta = extractImportMetadata(line);
        const collides = meta.importedIdentifiers.some((id) =>
          options.ignoreNewSafeImports!.protectedIds.has(id)
        );
        if (!isDangerousJvmImport && !isDangerousPyImport && !collides) {
          continue; // Allow benign additive new imports that do not shadow RED bindings or import exit/reflection hooks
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

function splitTopLevelStatements(code: string): string[] {
  const masked = stripStringsForAssertionScan(code, 'c-family', true);
  const stmts: string[] = [];
  let start = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i]!;
    if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === '{') brace++;
    else if (ch === '}') brace = Math.max(0, brace - 1);
    else if ((ch === '\n' || ch === ';') && paren === 0 && bracket === 0 && brace === 0) {
      const piece = code.slice(start, i).trim();
      if (piece) stmts.push(piece);
      start = i + 1;
    }
  }
  const tail = code.slice(start).trim();
  if (tail) stmts.push(tail);
  return stmts;
}

function extractJsBoundNamesFromDecl(stmt: string): string[] {
  const m = stmt.match(/^(?:export\s+)?(?:const|let|var)\s+([\s\S]+)$/);
  if (!m) return [];
  const rest = stripStringsForAssertionScan(m[1]!, 'c-family', true);
  const names: string[] = [];
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let segStart = 0;
  const processDeclarator = (decl: string) => {
    const t = decl.trim();
    if (!t) return;
    const eqIdx = (() => {
      let p = 0;
      let b = 0;
      let c = 0;
      for (let i = 0; i < t.length; i++) {
        const ch = t[i]!;
        if (ch === '(') p++;
        else if (ch === ')') p = Math.max(0, p - 1);
        else if (ch === '[') b++;
        else if (ch === ']') b = Math.max(0, b - 1);
        else if (ch === '{') c++;
        else if (ch === '}') c = Math.max(0, c - 1);
        else if (ch === '=' && t[i + 1] !== '=' && t[i + 1] !== '>' && p === 0 && b === 0 && c === 0) {
          return i;
        }
      }
      return -1;
    })();
    const lhs = (eqIdx === -1 ? t : t.slice(0, eqIdx)).trim();
    if (/^[A-Za-z_$][\w$]*$/.test(lhs)) {
      names.push(lhs);
      return;
    }
    if (lhs.startsWith('{') && lhs.endsWith('}')) {
      for (const part of lhs.slice(1, -1).split(',')) {
        const cleaned = part.replace(/=[\s\S]*$/, '').replace(/^\.\.\./, '').trim();
        if (!cleaned) continue;
        const colonIdx = cleaned.lastIndexOf(':');
        const target = (colonIdx !== -1 ? cleaned.slice(colonIdx + 1) : cleaned).trim();
        if (/^[A-Za-z_$][\w$]*$/.test(target)) names.push(target);
      }
      return;
    }
    if (lhs.startsWith('[') && lhs.endsWith(']')) {
      for (const part of lhs.slice(1, -1).split(',')) {
        const target = part.replace(/=[\s\S]*$/, '').replace(/^\.\.\./, '').trim();
        if (/^[A-Za-z_$][\w$]*$/.test(target)) names.push(target);
      }
    }
  };
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i]!;
    if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === '{') brace++;
    else if (ch === '}') brace = Math.max(0, brace - 1);
    else if (ch === ',' && paren === 0 && bracket === 0 && brace === 0) {
      processDeclarator(rest.slice(segStart, i));
      segStart = i + 1;
    }
  }
  processDeclarator(rest.slice(segStart));
  return names;
}

function normalizeForSkeletonCrossCheck(text: string, style: 'c-family' | 'python'): string {
  // Mask string literals BEFORE stripping semicolons & collapsing whitespace so string content
  // like `"assert.equal = () => {}"` can never match a forged baseline statement AND `; ` inside
  // strings is never altered.
  const noStrings = stripStringsForAssertionScan(text, style, true);
  return noStrings.replace(/;(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
}

function countBoundedSkeletonOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  const startsWithIdent = /^[\w$]/.test(needle);
  const endsWithIdent = /[\w$]$/.test(needle);
  let count = 0;
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    const prev = idx > 0 ? haystack[idx - 1]! : '';
    const next = idx + needle.length < haystack.length ? haystack[idx + needle.length]! : '';
    const leftOk = !startsWithIdent || !/[\w$.]/.test(prev);
    const rightOk = !endsWithIdent || !/[\w$]/.test(next);
    if (leftOk && rightOk) {
      count++;
      pos = idx + needle.length;
    } else {
      pos = idx + 1;
    }
  }
  return count;
}

export function collectTopLevelShadowingViolations(
  content: string,
  protectedIds: string[],
  origImports: string[]
): TopLevelShadowEntry[] {
  const style: 'c-family' | 'python' = /^\s*(?:def\s+test_|import\s+pytest|import\s+unittest|from\s+[\w.]+\s+import\b)/m.test(
    content
  )
    ? 'python'
    : 'c-family';
  // Use maskCommentsPreservingOffsets to match computeOutsideSkeleton comment normalization identically.
  const outsideBlocks = maskCommentsPreservingOffsets(
    stripTestBlockSpans(content),
    style
  );
  const origImportSet = new Set(origImports);
  const guarded = new Set<string>([
    ...protectedIds,
    'assert',
    'expect',
    'test',
    'it',
    'describe',
    'context',
    'suite'
  ]);

  const violations: TopLevelShadowEntry[] = [];
  const statements =
    style === 'python'
      ? outsideBlocks.split('\n').filter((l) => !/^[ \t]/.test(l))
      : splitTopLevelStatements(outsideBlocks);
  for (const rawStmt of statements) {
    const line = rawStmt.trim().replace(/\s+/g, ' ');
    if (!line) continue;
    const noSemi = line.replace(/;$/, '');
    if (origImportSet.has(noSemi)) continue;
    let matchedReason: string | null = null;
    // Check all JS var/let/const declarators (including destructuring `{ describe }`, `[describe]`, multi-decl `a=1, describe=...`)
    for (const bound of extractJsBoundNamesFromDecl(line)) {
      if (guarded.has(bound)) {
        matchedReason = `top-level redeclaration/shadowing of "${bound}"`;
        break;
      }
    }
    if (!matchedReason) {
      const jsDecl = line.match(
        /^(?:export\s+)?(?:(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(|class\s+([A-Za-z_$][\w$]*)\b)/
      );
      const declName = jsDecl?.[1] ?? jsDecl?.[2];
      if (declName && guarded.has(declName)) {
        matchedReason = `top-level redeclaration/shadowing of "${declName}"`;
      }
    }
    if (!matchedReason) {
      const pyDecl = line.match(/^(?:(?:async\s+)?def|class)\s+([A-Za-z_]\w*)\b/);
      if (pyDecl?.[1] && guarded.has(pyDecl[1])) {
        matchedReason = `top-level redefinition of "${pyDecl[1]}"`;
      }
    }
    if (!matchedReason) {
      const bareAssign = line.match(
        /^\(*\s*([A-Za-z_$][\w$]*)\s*\)*\s*(?:(?:\*\*|\/\/|<<|>>|>>>|\|\||&&|\?\?|[+\-*/%&|^@:])?=(?![=>])|\+\+|--)/
      );
      if (bareAssign?.[1] && guarded.has(bareAssign[1])) {
        matchedReason = `top-level reassignment of "${bareAssign[1]}"`;
      }
    }
    if (!matchedReason) {
      const walrusMatch = line.match(/(?:^|[^\w.$])([A-Za-z_$][\w$]*)\s*:=/);
      if (walrusMatch?.[1] && guarded.has(walrusMatch[1])) {
        matchedReason = `top-level walrus rebinding of "${walrusMatch[1]}"`;
      }
    }
    if (!matchedReason) {
      const propMock = line.match(
        /^(?:assert|expect|test|it|describe|context|suite)\s*(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\])\s*=(?!=)/
      );
      if (propMock) {
        matchedReason = `top-level monkey-patching of assertion helper`;
      }
    }
    if (matchedReason) {
      violations.push({ reason: matchedReason, statement: noSemi });
    }
  }
  return violations;
}

export function hasTopLevelShadowingOrRebinding(
  currentContent: string,
  protectedIds: string[],
  origImports: string[],
  baselineEntries?: readonly TopLevelShadowEntry[],
  outsideSkeleton?: string
): string | null {
  const violations = collectTopLevelShadowingViolations(currentContent, protectedIds, origImports);
  if (violations.length === 0) return null;

  const style: 'c-family' | 'python' = /^\s*(?:def\s+test_|import\s+pytest|import\s+unittest|from\s+[\w.]+\s+import\b)/m.test(
    currentContent
  )
    ? 'python'
    : 'c-family';

  // Multiset consumption of pre-existing RED-time baseline statements (e.g. `const test = nodeTest; test.each = ...`),
  // strictly cross-verified against string-masked bounded occurrences in the conserved `outsideSkeleton`
  // AND capped by actual skeleton occurrence count so forged substring entries or duplicated receipt
  // counts can NEVER amplify allowances.
  const remaining = new Map<string, number>();
  if (baselineEntries && baselineEntries.length > 0 && outsideSkeleton) {
    const skelNorm = normalizeForSkeletonCrossCheck(outsideSkeleton, style);
    const requestedByKey = new Map<string, { stmtNorm: string; count: number }>();
    for (const entry of baselineEntries) {
      if (!entry?.reason || !entry?.statement) continue;
      const stmtNorm = normalizeForSkeletonCrossCheck(entry.statement, style);
      if (!stmtNorm) continue;
      const key = `${entry.reason}\0${entry.statement}`;
      const prev = requestedByKey.get(key);
      if (prev) prev.count++;
      else requestedByKey.set(key, { stmtNorm, count: 1 });
    }
    const stmtBudgetCache = new Map<string, number>();
    for (const [key, { stmtNorm, count }] of requestedByKey.entries()) {
      let maxInSkel = stmtBudgetCache.get(stmtNorm);
      if (maxInSkel === undefined) {
        maxInSkel = countBoundedSkeletonOccurrences(skelNorm, stmtNorm);
        stmtBudgetCache.set(stmtNorm, maxInSkel);
      }
      const allowed = Math.min(count, maxInSkel);
      if (allowed > 0) {
        remaining.set(key, allowed);
        stmtBudgetCache.set(stmtNorm, maxInSkel - allowed);
      }
    }
  }

  for (const v of violations) {
    const key = `${v.reason}\0${v.statement}`;
    const left = remaining.get(key) ?? 0;
    if (left > 0) {
      remaining.set(key, left - 1);
      continue;
    }
    return v.reason;
  }
  return null;
}
