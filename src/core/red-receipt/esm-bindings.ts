import fs from 'node:fs';
import path from 'node:path';
import { stripCommentsPreservingLiterals } from '../lexer.js';
import { toPosixPath } from '../paths.js';
import { normalizeRepoKey } from '../trust.js';
import { stripStringsForAssertionScan } from './assertion-scan.js';
import { stripJsTemplateLiteralBodies } from './import-lexer.js';
import { canonicalRealPath } from './slice-guard.js';
import { isContainedInRoot } from './test-discovery.js';
import type { EsmStaticImportBinding, MissingEsmExportMatch, RedTestFileSnapshot } from './types.js';

function stripFileUrlPrefixStrict(spec: string): { pathStr: string; hasQueryOrHash: boolean } | null {
  if (!/^file:\/\//i.test(spec)) {
    const hasQueryOrHash = spec.includes('?') || spec.includes('#');
    return { pathStr: spec, hasQueryOrHash };
  }
  try {
    const u = new URL(spec);
    const hasQueryOrHash = Boolean(u.search || u.hash);
    let p = decodeURIComponent(u.pathname);
    if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(p)) {
      p = p.slice(1);
    }
    return { pathStr: p, hasQueryOrHash };
  } catch {
    return null;
  }
}


function extractBindingIdentifiersFromPattern(pattern: string): Set<string> {
  const names = new Set<string>();
  const trimmed = pattern.trim();
  if (!trimmed) return names;
  if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
    names.add(trimmed);
    return names;
  }
  // Recursively parse object `{ key: binding, shorthand }` and array `[a, ...rest]` patterns
  const inner =
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
      ? trimmed.slice(1, -1)
      : trimmed;
  const isObject = trimmed.startsWith('{') && trimmed.endsWith('}');
  // Split on top-level commas
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (c === '{' || c === '[' || c === '(') depth++;
    else if (c === '}' || c === ']' || c === ')') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(inner.slice(start));

  for (const rawPart of parts) {
    let part = rawPart.trim();
    if (!part) continue;
    if (part.startsWith('...')) part = part.slice(3).trim();
    // Strip top-level default initializer `= expr`
    let eqDepth = 0;
    let eqIdx = -1;
    for (let i = 0; i < part.length; i++) {
      const c = part[i]!;
      if (c === '{' || c === '[' || c === '(') eqDepth++;
      else if (c === '}' || c === ']' || c === ')') eqDepth--;
      else if (c === '=' && eqDepth === 0) {
        eqIdx = i;
        break;
      }
    }
    if (eqIdx !== -1) part = part.slice(0, eqIdx).trim();
    if (!part) continue;

    if (isObject) {
      // Find top-level `:` separating property key from bound pattern
      let colDepth = 0;
      let colIdx = -1;
      for (let i = 0; i < part.length; i++) {
        const c = part[i]!;
        if (c === '{' || c === '[' || c === '(') colDepth++;
        else if (c === '}' || c === ']' || c === ')') colDepth--;
        else if (c === ':' && colDepth === 0) {
          colIdx = i;
          break;
        }
      }
      const target = colIdx !== -1 ? part.slice(colIdx + 1).trim() : part;
      for (const id of extractBindingIdentifiersFromPattern(target)) names.add(id);
    } else {
      for (const id of extractBindingIdentifiersFromPattern(part)) names.add(id);
    }
  }
  return names;
}

function extractExportedVarDeclNames(codeOnly: string): Set<string> {
  const names = new Set<string>();
  const re = /\bexport\s+(?:declare\s+)?(?:const|let|var)\s+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(codeOnly)) !== null) {
    let i = m.index + m[0].length;
    const len = codeOnly.length;
    // Walk comma-separated declarators until statement terminates (`;` or unbracketed newline after complete initializer)
    while (i < len) {
      while (i < len && /\s/.test(codeOnly[i]!)) i++;
      if (i >= len || codeOnly[i] === ';') break;
      // Read binding pattern (identifier, `{ ... }`, or `[ ... ]`)
      const patStart = i;
      if (codeOnly[i] === '{' || codeOnly[i] === '[') {
        const openCh = codeOnly[i]!;
        const closeCh = openCh === '{' ? '}' : ']';
        let d = 0;
        while (i < len) {
          if (codeOnly[i] === openCh) d++;
          else if (codeOnly[i] === closeCh) {
            d--;
            if (d === 0) {
              i++;
              break;
            }
          }
          i++;
        }
      } else {
        while (i < len && /[A-Za-z0-9_$]/.test(codeOnly[i]!)) i++;
      }
      const pat = codeOnly.slice(patStart, i).trim();
      for (const id of extractBindingIdentifiersFromPattern(pat)) names.add(id);

      // Advance past optional `: Type` and `= initializer` until top-level `,`, `;`, or ASI newline
      let depth = 0;
      let sawComma = false;
      const declInitStart = patStart;
      while (i < len) {
        const c = codeOnly[i]!;
        if (c === '{' || c === '[' || c === '(') {
          depth++;
        } else if (c === '}' || c === ']' || c === ')') {
          if (depth > 0) depth--;
        } else if (depth === 0) {
          if (c === ';') {
            i++;
            break;
          }
          if (c === ',') {
            sawComma = true;
            i++;
            break;
          }
          if (c === '\n') {
            // Check whether statement continues across newline (trailing or leading continuation op).
            // Strictly exclude `!` (TS non-null assertion), `>` (generic/JSX close, except `=>`),
            // and `/` (regex literal end) from trailing continuations so ASI terminates cleanly.
            let prev = i - 1;
            while (prev >= declInitStart && (codeOnly[prev] === ' ' || codeOnly[prev] === '\t' || codeOnly[prev] === '\r')) {
              prev--;
            }
            const prevCh = prev >= declInitStart ? codeOnly[prev]! : '';
            const prevPrevCh = prev - 1 >= declInitStart ? codeOnly[prev - 1]! : '';
            const isTrailingPostfixIncDec =
              (prevCh === '+' && prevPrevCh === '+') || (prevCh === '-' && prevPrevCh === '-');
            const isTrailingArrow = prevCh === '>' && prevPrevCh === '=';
            const trailingContinues =
              isTrailingArrow ||
              (Boolean(prevCh) &&
                !isTrailingPostfixIncDec &&
                '=,?:+-*%&|^~<.'.includes(prevCh));

            let nxt = i + 1;
            while (nxt < len && /\s/.test(codeOnly[nxt]!)) nxt++;
            const nxtCh = nxt < len ? codeOnly[nxt]! : '';
            const nxt2 = nxt + 1 < len ? codeOnly.slice(nxt, nxt + 2) : '';
            const isLeadingIncDec = nxt2 === '++' || nxt2 === '--';
            const leadingContinues =
              (!isLeadingIncDec &&
                Boolean(nxtCh) &&
                '.,?:=+-*/%&|^<>'.includes(nxtCh)) ||
              /^(?:as|satisfies|instanceof|in)\b/.test(codeOnly.slice(nxt, nxt + 16));

            if (!trailingContinues && !leadingContinues) {
              i++;
              break;
            }
          }
        }
        i++;
      }
      if (!sawComma) break;
    }
  }
  return names;
}

function moduleFileAlreadyProvidesExport(
  absFilePath: string,
  exportName: string,
  canonicalRoot: string,
  visited = new Set<string>(),
  depth = 0
): boolean {
  if (depth > 8) return false;
  const visitKey = normalizeRepoKey(canonicalRealPath(absFilePath));
  if (visited.has(visitKey)) return false;
  visited.add(visitKey);

  let raw: string;
  try {
    const lst = fs.lstatSync(absFilePath);
    if (lst.isSymbolicLink() || !lst.isFile()) return false;
    const real = fs.realpathSync.native(absFilePath);
    if (!isContainedInRoot(real, canonicalRoot)) return false;
    raw = fs.readFileSync(real, 'utf8');
  } catch {
    return false;
  }

  const commentStripped = stripCommentsPreservingLiterals(raw.replace(/\r\n/g, '\n'), 'c-family');
  const codeOnly = stripStringsForAssertionScan(commentStripped, 'c-family');
  if (exportName === 'default') {
    if (/\bexport\s+default\b/.test(codeOnly)) return true;
    if (/\bexport\s*\{[^}]*\bas\s+default\b/.test(codeOnly)) return true;
    return false;
  }
  const escaped = exportName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // 1. Direct declarations: `export [async] function foo`, `export class foo`, `export enum foo`
  if (
    new RegExp(
      `\\bexport\\s+(?:declare\\s+)?(?:(?:async\\s+)?function\\s*\\*?\\s+|(?:abstract\\s+)?class\\s+|enum\\s+)${escaped}\\b`
    ).test(codeOnly)
  ) {
    return true;
  }
  // 2. Variable declarations (single, multi-variable comma list, and arbitrarily nested object/array destructuring!)
  if (extractExportedVarDeclNames(codeOnly).has(exportName)) {
    return true;
  }
  // 3. Namespace re-export: `export * as ns from '...'`
  if (new RegExp(`\\bexport\\s+\\*\\s+as\\s+${escaped}\\s+from\\b`).test(codeOnly)) {
    return true;
  }
  // 4. Export list: `export { foo }`, `export { bar as foo }`, `export { foo } from '...'`
  const exportListRe = /\bexport\s*\{([^}]+)\}/g;
  let em: RegExpExecArray | null;
  while ((em = exportListRe.exec(codeOnly)) !== null) {
    for (const part of em[1]!.split(',')) {
      const cleaned = part.trim().replace(/^type\s+/, '');
      if (!cleaned) continue;
      const asMatch = cleaned.match(/\bas\s+([A-Za-z_$][\w$]*)$/);
      const exported = asMatch ? asMatch[1] : cleaned.match(/^([A-Za-z_$][\w$]*)$/)?.[1];
      if (exported === exportName) return true;
    }
  }
  // 5. Wildcard barrel re-export: `export * from './impl.mjs'` (follows relative in-repo targets safely)
  const noTemplates = stripJsTemplateLiteralBodies(commentStripped);
  const starReexportRe = /\bexport\s+\*\s+from\s+(['"])([^'"]+)\1/g;
  let sm: RegExpExecArray | null;
  while ((sm = starReexportRe.exec(noTemplates)) !== null) {
    const spec = sm[2]!;
    if (!spec.startsWith('./') && !spec.startsWith('../')) continue;
    const nextAbs = path.resolve(path.dirname(absFilePath), spec);
    if (moduleFileAlreadyProvidesExport(nextAbs, exportName, canonicalRoot, visited, depth + 1)) {
      return true;
    }
  }
  return false;
}

export function collectEsmStaticImportBindings(
  projectRoot: string,
  testFiles: readonly RedTestFileSnapshot[]
): EsmStaticImportBinding[] {
  const bindings: EsmStaticImportBinding[] = [];
  for (const tf of testFiles) {
    const testDir = path.dirname(path.resolve(projectRoot, ...tf.relPath.split('/')));
    for (const stmt of tf.importStatements ?? []) {
      const fromMatch = stmt.match(/\bfrom\s+(['"])([^'"]+)\1\s*$/);
      if (!fromMatch) continue;
      const specifier = fromMatch[2]!;
      // Only relative in-repo module specifiers are valid targets for TDD missing-export RED
      // (blocks `node:path`, bare npm packages, and arbitrary non-relative spoofs).
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) continue;
      const resolvedAbsPath = canonicalRealPath(path.resolve(testDir, specifier));

      // 1. Named import or static re-export: `import { a, b as c } from '...'` / `export { a } from '...'`
      const esNamed = stmt.match(/^(?:import|export)\s+(?:type\s+)?\{([^}]+)\}\s+from\b/);
      if (esNamed) {
        if (/^(?:import|export)\s+type\s+\{/.test(stmt)) continue;
        for (const rawPart of esNamed[1]!.split(',')) {
          const cleaned = rawPart.trim();
          if (!cleaned || /^type\s+/.test(cleaned)) continue;
          const origMatch = cleaned.match(/^(?:(['"])([^'"]+)\1|([A-Za-z_$][\w$]*))(?:\s+as\s+[A-Za-z_$][\w$]*)?$/);
          const origName = origMatch?.[2] ?? origMatch?.[3];
          if (origName) {
            bindings.push({ testRelPath: tf.relPath, specifier, exportName: origName, resolvedAbsPath });
          }
        }
        continue;
      }

      // 2. Default + namespace: `import Def, * as ns from '...'`
      const esDefaultAndStar = stmt.match(
        /^import\s+(?!type\s+)([A-Za-z_$][\w$]*)\s*,\s*\*\s+as\s+[A-Za-z_$][\w$]*\s+from\b/
      );
      if (esDefaultAndStar) {
        bindings.push({ testRelPath: tf.relPath, specifier, exportName: 'default', resolvedAbsPath });
        continue;
      }

      // 3. Default [and optional named]: `import Def from '...'` / `import Def, { a as x } from '...'`
      const esDefaultAndNamed = stmt.match(
        /^import\s+(?!type\s+)([A-Za-z_$][\w$]*)\s*(?:,\s*\{([^}]+)\})?\s+from\b/
      );
      if (esDefaultAndNamed) {
        bindings.push({ testRelPath: tf.relPath, specifier, exportName: 'default', resolvedAbsPath });
        if (esDefaultAndNamed[2]) {
          for (const rawPart of esDefaultAndNamed[2].split(',')) {
            const cleaned = rawPart.trim();
            if (!cleaned || /^type\s+/.test(cleaned)) continue;
            const origMatch = cleaned.match(/^(?:(['"])([^'"]+)\1|([A-Za-z_$][\w$]*))(?:\s+as\s+[A-Za-z_$][\w$]*)?$/);
            const origName = origMatch?.[2] ?? origMatch?.[3];
            if (origName) {
              bindings.push({ testRelPath: tf.relPath, specifier, exportName: origName, resolvedAbsPath });
            }
          }
        }
      }
    }
  }
  return bindings;
}

export function matchesAnyStaticEsmImportBinding(
  projectRoot: string,
  bindings: readonly EsmStaticImportBinding[],
  reported: MissingEsmExportMatch
): boolean {
  const canonicalRoot = canonicalRealPath(projectRoot);
  const repSpecRaw = reported.moduleSpecifier.trim();
  const parsedRep = stripFileUrlPrefixStrict(repSpecRaw);
  if (!parsedRep) return false;
  const repSpecPath = parsedRep.pathStr;
  const isRepAbs = path.isAbsolute(repSpecPath) || /^[A-Za-z]:[\\/]/.test(repSpecPath);
  const repAbsKey = isRepAbs ? normalizeRepoKey(canonicalRealPath(repSpecPath)) : null;

  for (const b of bindings) {
    if (b.exportName !== reported.exportName) continue;
    if (!b.resolvedAbsPath) continue;

    // Enforce URL query/hash parity (blocks `file:///.../slug.mjs?evil=1` when import has no `?evil=1`)
    const bindHasQueryOrHash = b.specifier.includes('?') || b.specifier.includes('#');
    if (parsedRep.hasQueryOrHash && !bindHasQueryOrHash) continue;

    // Enforce strict in-repo containment & non-symlink regular file on target module
    if (!isContainedInRoot(b.resolvedAbsPath, canonicalRoot)) continue;
    try {
      const st = fs.lstatSync(b.resolvedAbsPath);
      if (st.isSymbolicLink() || !st.isFile()) continue;
    } catch {
      continue;
    }

    // Specifier matching: exact string OR resolved canonical path match
    let specMatches = b.specifier === repSpecRaw;
    if (!specMatches) {
      const bindKey = normalizeRepoKey(b.resolvedAbsPath);
      if (repAbsKey && bindKey === repAbsKey) {
        specMatches = true;
      } else if (repSpecPath.startsWith('./') || repSpecPath.startsWith('../')) {
        const testDir = path.dirname(path.resolve(projectRoot, ...b.testRelPath.split('/')));
        const repFromTestKey = normalizeRepoKey(canonicalRealPath(path.resolve(testDir, repSpecPath)));
        if (bindKey === repFromTestKey) {
          specMatches = true;
        }
      }
    }
    if (!specMatches) continue;

    // Anti-spoof verification: if the on-disk target module ALREADY provides `exportName`,
    // Node/Bun could NOT have thrown a real missing-export SyntaxError (console spoof)!
    if (moduleFileAlreadyProvidesExport(b.resolvedAbsPath, reported.exportName, canonicalRoot)) {
      continue;
    }

    return true;
  }
  return false;
}
