import fs from 'node:fs';
import path from 'node:path';
import { findMatchingBraceEnd, findMatchingParenEnd } from '../lexer.js';

const SPAWN_EXPORT_NAMES = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync']);

export function collectDeclaredPackageBinRelPaths(projectRoot: string): string[] {
  const pkgPath = path.join(projectRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return [];
  let rootReal: string;
  try {
    rootReal = fs.realpathSync.native(projectRoot);
  } catch {
    return [];
  }
  let parsed: { bin?: string | Record<string, unknown> };
  try {
    parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { bin?: string | Record<string, unknown> };
  } catch {
    return [];
  }
  const rawEntries: string[] = [];
  if (typeof parsed.bin === 'string') {
    rawEntries.push(parsed.bin);
  } else if (parsed.bin && typeof parsed.bin === 'object' && !Array.isArray(parsed.bin)) {
    for (const val of Object.values(parsed.bin)) {
      if (typeof val === 'string') rawEntries.push(val);
    }
  }
  const verified: string[] = [];
  for (const rawEntry of rawEntries) {
    const norm = path.posix.normalize(rawEntry.trim().replace(/\\/g, '/')).replace(/^\.\//, '');
    if (!norm || norm.startsWith('..') || path.posix.isAbsolute(norm)) continue;
    const abs = path.resolve(projectRoot, ...norm.split('/'));
    try {
      const lst = fs.lstatSync(abs);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      const real = fs.realpathSync.native(abs);
      const relCheck = path.relative(rootReal, real);
      if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) continue;
      verified.push(norm);
    } catch {
      // Skip non-existent or unreadable bin target
    }
  }
  return verified;
}

function splitTopLevelCommas(slice: string): string[] {
  const parts: string[] = [];
  let p = 0;
  let b = 0;
  let c = 0;
  let start = 0;
  for (let i = 0; i < slice.length; i++) {
    const ch = slice[i]!;
    if (ch === '(') p++;
    else if (ch === ')') p = Math.max(0, p - 1);
    else if (ch === '[') b++;
    else if (ch === ']') b = Math.max(0, b - 1);
    else if (ch === '{') c++;
    else if (ch === '}') c = Math.max(0, c - 1);
    else if (ch === ',' && p === 0 && b === 0 && c === 0) {
      parts.push(slice.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(slice.slice(start));
  return parts;
}

function readExactStringLiteral(code: string, masked: string, start: number, end: number): string | null {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(masked[s]!)) s++;
  while (e > s && /\s/.test(masked[e - 1]!)) e--;
  if (e - s < 2) return null;
  const q = masked[s]!;
  if ((q !== "'" && q !== '"' && q !== '`') || masked[e - 1] !== q) return null;
  // Ensure there is no inner closing quote (reject `'a' + 'b'`)
  const innerMasked = masked.slice(s + 1, e - 1);
  if (innerMasked.includes(q)) return null;
  return code.slice(s + 1, e - 1);
}

interface ChildProcBindings {
  directSpawnIds: Set<string>;
  namespaceIds: Set<string>;
  pathNamespaceIds: Set<string>;
  pathJoinResolveIds: Set<string>;
}

function extractVerifiedNodeBindings(code: string, masked: string): ChildProcBindings {
  const directSpawnIds = new Set<string>();
  const namespaceIds = new Set<string>();
  const pathNamespaceIds = new Set<string>();
  const pathJoinResolveIds = new Set<string>();

  const registerClause = (clause: string, kind: 'cp' | 'path') => {
    const trimmed = clause.trim();
    // Named imports: `{ spawn, spawnSync as runSync }`
    const braceMatch = trimmed.match(/\{([\s\S]*?)\}/);
    if (braceMatch) {
      for (const rawItem of braceMatch[1]!.split(',')) {
        const cleaned = rawItem.trim().replace(/^type\s+/, '');
        if (!cleaned) continue;
        const m = cleaned.match(/^([A-Za-z_$][\w$]*)(?:\s+(?:as|:)\s+([A-Za-z_$][\w$]*))?$/);
        if (!m) continue;
        const orig = m[1]!;
        const local = m[2] ?? orig;
        if (kind === 'cp' && SPAWN_EXPORT_NAMES.has(orig)) directSpawnIds.add(local);
        if (kind === 'path' && (orig === 'resolve' || orig === 'join')) pathJoinResolveIds.add(local);
      }
    }
    // Namespace `* as cp` or default `cp`
    const nsMatch = trimmed.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
    if (nsMatch) {
      if (kind === 'cp') namespaceIds.add(nsMatch[1]!);
      else pathNamespaceIds.add(nsMatch[1]!);
    }
    const defMatch = trimmed.match(/^([A-Za-z_$][\w$]*)(?:\s*,|$)/);
    if (defMatch && defMatch[1] !== 'type') {
      if (kind === 'cp') namespaceIds.add(defMatch[1]!);
      else pathNamespaceIds.add(defMatch[1]!);
    }
  };

  // 1. Top-level ESM static `import ... from '...'`
  for (const m of masked.matchAll(/^[ \t]*import\s+([\s\S]*?)\s+from\s+(['"])([^'"]*)\2/gm)) {
    const fullIdx = m.index ?? 0;
    const quoteChar = m[2]!;
    const innerLen = m[3]!.length;
    const qPos = masked.indexOf(quoteChar, fullIdx + m[0].length - innerLen - 2);
    if (qPos === -1) continue;
    const spec = code.slice(qPos + 1, qPos + 1 + innerLen).trim();
    if (spec === 'node:child_process' || spec === 'child_process') registerClause(m[1]!, 'cp');
    if (spec === 'node:path' || spec === 'path') registerClause(m[1]!, 'path');
  }

  const cjsRequireDeclStarts = new Set<number>();

  // 2. Top-level CommonJS `const X = require('...')` (strictly disallowing local `function require` or `obj.require`)
  const hasShadowedRequire = /\b(?:function\s+require\b|(?:const|let|var)\s+require\b)/.test(masked);
  if (!hasShadowedRequire) {
    for (const m of masked.matchAll(
      /^[ \t]*(?:const|let|var)\s+([A-Za-z_$][\w$]*|\{[\s\S]*?\})\s*=\s*(?<![.\w$])require\s*\(\s*(['"])([^'"]*)\2\s*\)/gm
    )) {
      const fullIdx = m.index ?? 0;
      const quoteChar = m[2]!;
      const innerLen = m[3]!.length;
      const qPos = masked.indexOf(quoteChar, fullIdx + m[0].length - innerLen - 4);
      if (qPos === -1) continue;
      const spec = code.slice(qPos + 1, qPos + 1 + innerLen).trim();
      if (spec === 'node:child_process' || spec === 'child_process') {
        cjsRequireDeclStarts.add(fullIdx);
        registerClause(m[1]!, 'cp');
      }
      if (spec === 'node:path' || spec === 'path') {
        cjsRequireDeclStarts.add(fullIdx);
        registerClause(m[1]!, 'path');
      }
    }
  }

  // Reject any locally shadowed spawn/namespace binding (`function x`, `const/let/var x`, or parameter `(x)`)
  const isLocallyShadowedBinding = (id: string): boolean => {
    if (new RegExp(`\\bfunction\\s+${id}\\b`).test(masked)) return true;
    for (const dm of masked.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${id}\\b`, 'g'))) {
      const pos = dm.index ?? 0;
      const lineStart = masked.lastIndexOf('\n', pos) + 1;
      if (!cjsRequireDeclStarts.has(lineStart)) return true;
    }
    for (const pm of masked.matchAll(
      new RegExp(`\\(\\s*(?:[^()]*,\\s*)?${id}\\s*(?:[:,=)])`, 'g')
    )) {
      // Confirm this `(` is a parameter list (`(...) =>` or `function (...)`) rather than a call argument!
      const openIdx = pm.index ?? 0;
      const closeIdx = findMatchingParenEnd(masked, openIdx);
      if (closeIdx !== -1) {
        const after = masked.slice(closeIdx).trimStart();
        const before = masked.slice(Math.max(0, openIdx - 40), openIdx);
        if (/^(?::[^=>{;]+)?=>/.test(after) || /\bfunction\s*(?:[A-Za-z_$][\w$]*)?\s*$/.test(before)) {
          return true;
        }
      }
    }
    return false;
  };
  for (const id of Array.from(directSpawnIds)) {
    if (isLocallyShadowedBinding(id)) directSpawnIds.delete(id);
  }
  for (const ns of Array.from(namespaceIds)) {
    if (isLocallyShadowedBinding(ns)) namespaceIds.delete(ns);
  }

  return { directSpawnIds, namespaceIds, pathNamespaceIds, pathJoinResolveIds };
}

function expressionMatchesBinTarget(
  code: string,
  masked: string,
  start: number,
  end: number,
  binTargets: readonly string[],
  bindings: ChildProcBindings
): boolean {
  // 1. Exact string literal (`'bin/specrule.js'` or `'./bin/specrule.js'`) — rejects arbitrary prefix `/fake/bin/...`!
  const lit = readExactStringLiteral(code, masked, start, end);
  if (lit !== null) {
    const norm = lit.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (binTargets.includes(norm)) return true;
  }

  // 2. Verified `path.resolve(...)` / `path.join(...)` with contiguous literal suffix matching `binRel` segments
  //    (rejects intermediate non-literal variables like `path.join('bin', evil, 'specrule.js')`!)
  const subMasked = masked.slice(start, end);
  const pathCalls: Array<{ openRel: number }> = [];
  for (const ns of bindings.pathNamespaceIds) {
    const re = new RegExp(`(?<![.\\w$])${ns}\\.(?:resolve|join)\\s*\\(`, 'g');
    for (const m of subMasked.matchAll(re)) {
      pathCalls.push({ openRel: (m.index ?? 0) + m[0].length - 1 });
    }
  }
  for (const fn of bindings.pathJoinResolveIds) {
    const re = new RegExp(`(?<![.\\w$])${fn}\\s*\\(`, 'g');
    for (const m of subMasked.matchAll(re)) {
      pathCalls.push({ openRel: (m.index ?? 0) + m[0].length - 1 });
    }
  }
  for (const pc of pathCalls) {
    const absOpen = start + pc.openRel;
    const absClose = findMatchingParenEnd(masked, absOpen);
    if (absClose === -1 || absClose > end) continue;
    const rawArgs = splitTopLevelCommas(masked.slice(absOpen + 1, absClose - 1));
    let cursor = absOpen + 1;
    const argLiterals: Array<string | null> = [];
    for (const rawArg of rawArgs) {
      const argStart = cursor;
      const argEnd = cursor + rawArg.length;
      const exact = readExactStringLiteral(code, masked, argStart, argEnd);
      argLiterals.push(exact !== null ? exact.trim().replace(/\\/g, '/').replace(/^\.\//, '') : null);
      cursor = argEnd + 1;
    }
    for (const binRel of binTargets) {
      const segs = binRel.split('/').filter(Boolean);
      // Trailing arguments MUST match exact segments element-by-element (or single trailing literal equals `binRel`)
      if (argLiterals.length >= 1 && argLiterals[argLiterals.length - 1] === binRel) {
        return true;
      }
      if (segs.length >= 2 && argLiterals.length >= segs.length) {
        const tail = argLiterals.slice(argLiterals.length - segs.length);
        if (tail.every((val, idx) => val === segs[idx])) {
          return true;
        }
      }
    }
  }
  return false;
}

const TRIVIAL_NOOP_EXECUTABLES = new Set(['echo', 'true', 'false', 'printf', 'noop', ':']);

function collectDeadBranchRanges(masked: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const m of masked.matchAll(
    /\b(?:if|while)\s*\(\s*(?:false|0|null|undefined|!\s*true)\s*\)/g
  )) {
    let cur = (m.index ?? 0) + m[0].length;
    while (cur < masked.length && /\s/.test(masked[cur]!)) cur++;
    if (masked[cur] === '{') {
      const endBrace = findMatchingBraceEnd(masked, cur);
      if (endBrace !== -1) ranges.push([cur, endBrace]);
    } else {
      // Single-statement dead branch up to `;` or newline at balanced parens
      let p = 0;
      let b = 0;
      let end = cur;
      while (end < masked.length) {
        const ch = masked[end]!;
        if (ch === '(') p++;
        else if (ch === ')') p = Math.max(0, p - 1);
        else if (ch === '[') b++;
        else if (ch === ']') b = Math.max(0, b - 1);
        else if ((ch === ';' || ch === '\n') && p === 0 && b === 0) {
          end++;
          break;
        }
        end++;
      }
      ranges.push([cur, end]);
    }
  }
  return ranges;
}

function isInsideDeadConstantBranch(
  masked: string,
  callPos: number,
  deadRanges: ReadonlyArray<[number, number]>
): boolean {
  for (const [s, e] of deadRanges) {
    if (callPos >= s && callPos < e) return true;
  }
  const before = masked.slice(Math.max(0, callPos - 80), callPos);
  return /(?:^|[;{}()\n]\s*)(?:false|0|null|undefined|!\s*true)\s*&&\s*$/.test(before);
}

/**
 * Verifies a JS/TS probe genuinely spawns one of the repository's real `package.json#bin`
 * entrypoints via a verified `node:child_process` import (not comments, not dead branches,
 * not fake local `spawn`/`require`, and not unrelated string literals in test titles).
 */
export function probeSpawnsDeclaredCliBin(
  code: string,
  masked: string,
  projectRoot: string
): boolean {
  const binTargets = collectDeclaredPackageBinRelPaths(projectRoot);
  if (binTargets.length === 0) return false;

  const bindings = extractVerifiedNodeBindings(code, masked);
  if (bindings.directSpawnIds.size === 0 && bindings.namespaceIds.size === 0) {
    return false;
  }

  // Collect verified `const cliBin = <bin-target-expr>` variable bindings in the file
  const verifiedBinVars = new Set<string>();
  for (const dm of masked.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*/g)) {
    const varName = dm[1]!;
    const rhsStart = (dm.index ?? 0) + dm[0].length;
    let p = 0;
    let b = 0;
    let c = 0;
    let rhsEnd = rhsStart;
    while (rhsEnd < masked.length) {
      const ch = masked[rhsEnd]!;
      if (ch === '(') p++;
      else if (ch === ')') p = Math.max(0, p - 1);
      else if (ch === '[') b++;
      else if (ch === ']') b = Math.max(0, b - 1);
      else if (ch === '{') c++;
      else if (ch === '}') c = Math.max(0, c - 1);
      else if ((ch === ';' || ch === '\n') && p === 0 && b === 0 && c === 0) break;
      rhsEnd++;
    }
    if (expressionMatchesBinTarget(code, masked, rhsStart, rhsEnd, binTargets, bindings)) {
      verifiedBinVars.add(varName);
    }
  }

  // Inspect every real call to an imported spawn binding (excluding dead `if (false)` branches)
  const callOpenOffsets: Array<{ callStart: number; openParen: number }> = [];
  for (const id of bindings.directSpawnIds) {
    const re = new RegExp(`(?<![.\\w$])${id}\\s*\\(`, 'g');
    for (const m of masked.matchAll(re)) {
      callOpenOffsets.push({
        callStart: m.index ?? 0,
        openParen: (m.index ?? 0) + m[0].length - 1
      });
    }
  }
  for (const ns of bindings.namespaceIds) {
    const re = new RegExp(`(?<![.\\w$])${ns}\\.(?:spawn|spawnSync|execFile|execFileSync)\\s*\\(`, 'g');
    for (const m of masked.matchAll(re)) {
      callOpenOffsets.push({
        callStart: m.index ?? 0,
        openParen: (m.index ?? 0) + m[0].length - 1
      });
    }
  }

  const deadRanges = collectDeadBranchRanges(masked);
  for (const { callStart, openParen } of callOpenOffsets) {
    if (isInsideDeadConstantBranch(masked, callStart, deadRanges)) continue;
    const closeParen = findMatchingParenEnd(masked, openParen);
    if (closeParen === -1) continue;
    const argsStart = openParen + 1;
    const argsEnd = closeParen - 1;
    const argsMasked = masked.slice(argsStart, argsEnd);
    const firstArgSlice = splitTopLevelCommas(argsMasked)[0] ?? '';
    const firstLit = readExactStringLiteral(code, masked, argsStart, argsStart + firstArgSlice.length);
    if (firstLit !== null && TRIVIAL_NOOP_EXECUTABLES.has(firstLit.trim().toLowerCase())) {
      continue;
    }

    // 1. References a verified `cliBin` variable inside spawn arguments
    for (const varName of verifiedBinVars) {
      const refRe = new RegExp(`(?<![.\\w$])${varName}(?![\\w$])`);
      if (refRe.test(argsMasked)) return true;
    }

    // 2. Direct inline expression inside spawn arguments (or inside argv array `[..., expr, ...]`)
    if (expressionMatchesBinTarget(code, masked, argsStart, argsEnd, binTargets, bindings)) {
      return true;
    }
    for (const litM of argsMasked.matchAll(/(['"`])([^'"`]*)\1/g)) {
      const relS = litM.index ?? 0;
      const relE = relS + litM[0].length;
      if (expressionMatchesBinTarget(code, masked, argsStart + relS, argsStart + relE, binTargets, bindings)) {
        return true;
      }
    }
  }

  return false;
}
