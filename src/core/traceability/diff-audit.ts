import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../../types.js';
import {
  parseGitDiffNameStatusZ,
  parseGitStatusPorcelainZ,
  resolveGitProjectContext,
  resolveValidMergedCommits,
  toProjectRelPath
} from '../git-commits.js';
import { detectCommentStyle, stripCommentsAndStrings, stripCommentsPreservingLiterals } from '../lexer.js';
import { toPosixPath } from '../paths.js';
import { isProductionSourcePath, isTestSourcePath } from '../review-planner.js';
import { listAllTestFiles } from './scenario-scan.js';
import {
  countTestCases,
  detectCountLang,
  stripCommentsAndStringBodies
} from './test-counter.js';
import type { DiffToTestAudit } from './types.js';

const NEGATIVE_ASSERT_REGEX =
  /(?:\.toThrow(?:Error)?\b|\.rejects\b|assert\.throws\b|assert\.rejects\b|pytest\.raises\b|assertRaises\w*\b|#\[should_panic(?:\s*\([^)]*\))?\s*\]|expect\s*\([^)]*\)\.toBeNull\b|expect\s*\([^)]*\)\.toBe\(false\)|err\s*!=\s*nil|(?:EXPECT|ASSERT)_(?:ANY_)?THROW\b|REQUIRE_THROWS\b|Assert\.Throws\w*\b|Assertions\.assertThrows\w*\b|\bassertThrows\w*\b|\bexpectThrows\w*\b|\b(?:[A-Z][A-Za-z0-9_]*)?Error\b)/;

const RUST_CHAR_LIT_RE =
  /^'(?:[^'\\\n]|\\(?:[nrt0'\\"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\}))'/;

/**
 * Splits top-level comma-separated arguments inside balanced `( ... )` (on comment/string-stripped code),
 * returning each argument's `[startOffset, endOffset]` span relative to `src`.
 */
function splitBalancedMacroArgs(src: string, openIdx: number, closeIdx: number): Array<[number, number]> {
  const args: Array<[number, number]> = [];
  let depth = 0;
  let argStart = openIdx + 1;
  for (let j = openIdx + 1; j < closeIdx; j++) {
    const c = src[j]!;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      args.push([argStart, j]);
      argStart = j + 1;
    }
  }
  if (argStart <= closeIdx) {
    args.push([argStart, closeIdx]);
  }
  return args;
}

function findBalancedCloseParen(src: string, openIdx: number): number {
  let depth = 0;
  for (let j = openIdx; j < src.length; j++) {
    const c = src[j]!;
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

function unwrapOuterParens(raw: string): string {
  let s = raw.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    if (findBalancedCloseParen(s, 0) !== s.length - 1) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function splitTopLevelLogicalClauses(expr: string): string[] {
  const clauses: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]!;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && ((c === '&' && expr[i + 1] === '&') || (c === '|' && expr[i + 1] === '|'))) {
      clauses.push(expr.slice(start, i).trim());
      start = i + 2;
      i++;
    }
  }
  clauses.push(expr.slice(start).trim());
  return clauses.filter(Boolean);
}

/** Evaluates whether a single Rust boolean clause asserts an error/negative condition (not a negated positive check). */
function isRustNegativeBooleanClause(rawClause: string): boolean {
  let expr = unwrapOuterParens(rawClause);
  let negated = false;
  while (expr.startsWith('!')) {
    negated = !negated;
    expr = unwrapOuterParens(expr.slice(1));
  }
  if (!expr) return false;

  // Handle explicit boolean equality / inequality comparisons on either side:
  // e.g. `res.is_err() == true`, `false == res.is_err()`, `res.is_err() != true`, `res.is_ok() == false`
  const cmpMatch = expr.match(/^([\s\S]+?)\s*(==|!=)\s*([\s\S]+)$/);
  if (cmpMatch) {
    const lhs = unwrapOuterParens(cmpMatch[1]!);
    const op = cmpMatch[2]!;
    const rhs = unwrapOuterParens(cmpMatch[3]!);
    const evaluatePair = (valExpr: string, boolLit: string): boolean => {
      const targetBool = (boolLit === 'true') === (op === '==');
      const effectiveTarget = negated ? !targetBool : targetBool;
      if (isRustNegativeBooleanClause(valExpr)) return effectiveTarget;
      const inner = unwrapOuterParens(valExpr);
      if (/\.is_ok\s*\(\s*\)$/.test(inner) || /^matches!\s*\([\s\S]*\bOk\s*\(/.test(inner)) {
        return !effectiveTarget;
      }
      return false;
    };
    if (rhs === 'true' || rhs === 'false') return evaluatePair(lhs, rhs);
    if (lhs === 'true' || lhs === 'false') return evaluatePair(rhs, lhs);
  }

  if (negated) {
    return (
      /\.is_ok\s*\(\s*\)$/.test(expr) ||
      /^matches!\s*\([\s\S]*\bOk\s*\(/.test(expr)
    );
  }
  return (
    /\.is_err\s*\(\s*\)$/.test(expr) ||
    /^matches!\s*\([\s\S]*\bErr\s*\(/.test(expr)
  );
}

/**
 * Expands incremental line-level Rust diff selections (`lineNums`, 1-based) to include the
 * enclosing balanced `assert!(...)` / `assert_eq!(...)` / `assert_ne!(...)` / `debug_assert*!(...)` /
 * `#[should_panic(...)]` span ONLY when a changed line overlaps the assertion condition/comparison
 * arguments (not merely trailing format/failure message strings), using non-overlapping character
 * interval merge so adjacent untouched statements on boundary lines are never leaked.
 */
function extractLinesWithRustAssertionContext(
  cleanedLines: readonly string[],
  lineNums: ReadonlySet<number>,
  relPath: string
): string {
  const sortedLines = Array.from(lineNums)
    .filter((ln) => ln >= 1 && ln <= cleanedLines.length)
    .sort((a, b) => a - b);
  if (sortedLines.length === 0) return '';

  if (!/\.rs$/i.test(relPath)) {
    return sortedLines.map((ln) => cleanedLines[ln - 1] ?? '').join('\n');
  }

  const cleanedFull = cleanedLines.join('\n');
  const lineStarts: number[] = [];
  const lineEnds: number[] = [];
  let cursor = 0;
  for (let i = 0; i < cleanedLines.length; i++) {
    const len = cleanedLines[i]!.length;
    lineStarts.push(cursor);
    lineEnds.push(cursor + len);
    cursor += len + 1;
  }

  const intervals: Array<[number, number]> = sortedLines.map((ln) => [
    lineStarts[ln - 1]!,
    lineEnds[ln - 1]!
  ]);

  const overlapsChangedLine = (spanStart: number, spanEnd: number): boolean => {
    for (const ln of sortedLines) {
      const ls = lineStarts[ln - 1]!;
      const le = lineEnds[ln - 1]!;
      if (le >= spanStart && ls < spanEnd) return true;
    }
    return false;
  };

  // Expand balanced `assert!(...)`, `assert_eq!(...)`, `assert_ne!(...)` (+ `debug_*`) when condition args changed
  const assertRe = /\b(?:debug_)?assert(_eq|_ne)?!\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = assertRe.exec(cleanedFull)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    const closeIdx = findBalancedCloseParen(cleanedFull, openIdx);
    if (closeIdx === -1) continue;
    const args = splitBalancedMacroArgs(cleanedFull, openIdx, closeIdx);
    const isBinary = Boolean(m[1]);
    // Condition span stops at end of 1st arg for `assert!` or 2nd arg for `assert_eq!`/`assert_ne!`,
    // so editing only a trailing failure-message string never re-counts an already-existing assertion!
    const condArgIdx = isBinary ? Math.min(1, args.length - 1) : 0;
    const condEnd = args[condArgIdx]?.[1] ?? closeIdx;
    if (overlapsChangedLine(m.index, condEnd)) {
      intervals.push([m.index, closeIdx + 1]);
    }
  }

  // Expand balanced multi-line `#[should_panic(...)]` attributes overlapping changed lines
  const panicAttrRe = /#\s*\[\s*should_panic\b/g;
  while ((m = panicAttrRe.exec(cleanedFull)) !== null) {
    const openBracket = cleanedFull.indexOf('[', m.index);
    if (openBracket === -1) continue;
    let depth = 0;
    let closeBracket = -1;
    for (let j = openBracket; j < cleanedFull.length; j++) {
      const c = cleanedFull[j]!;
      if (c === '[') depth++;
      else if (c === ']') {
        depth--;
        if (depth === 0) {
          closeBracket = j;
          break;
        }
      }
    }
    if (closeBracket === -1) continue;
    if (overlapsChangedLine(m.index, closeBracket + 1)) {
      intervals.push([m.index, closeBracket + 1]);
    }
  }

  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }

  return merged.map(([s, e]) => cleanedFull.slice(s, e)).join('\n');
}

/**
 * Balanced-parenthesis Rust negative assertion counter operating on comment/string-stripped Rust code:
 * - Counts multi-line `assert!(... .is_err())`, `assert!(! ... .is_ok())`, `assert!(matches!(..., Err(...)))`,
 *   `assert_eq!(res.is_err(), true)` / `assert_eq!(res, Err(...))`, `assert_ne!(res.is_ok(), true)` / `assert_ne!(res, Ok(...))`
 * - Excludes negated positive assertions (`assert!(!r.is_err())`, `assert!(false == r.is_err())`,
 *   `assert!(ok && !r.is_err())`, `assert!(r.is_err() != true)`, `assert!(!!r.is_ok())`)
 *   and bare control-flow checks (`if r.is_err()`, `if matches!(r, Err(_))`)
 * - Counts `.unwrap_err()` and `.expect_err(...)`.
 */
function countRustExtraNegativeAssertions(cleanedRust: string): number {
  let count = 0;

  // 1. Direct `.unwrap_err(` / `.expect_err(` calls
  const unwrapMatches = cleanedRust.match(/\.(?:unwrap_err|expect_err)\s*\(/g);
  if (unwrapMatches) count += unwrapMatches.length;

  // 2. Balanced `assert!`, `assert_eq!`, `assert_ne!` (+ `debug_*`) macro calls
  const assertRe = /\b(?:debug_)?assert(_eq|_ne)?!\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = assertRe.exec(cleanedRust)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    const closeIdx = findBalancedCloseParen(cleanedRust, openIdx);
    if (closeIdx === -1) continue;
    const args = splitBalancedMacroArgs(cleanedRust, openIdx, closeIdx).map(([s, e]) =>
      cleanedRust.slice(s, e).trim()
    );
    const kind = m[1] ?? '';

    if (!kind) {
      const expr = args[0] ?? '';
      if (!expr) continue;
      const clauses = splitTopLevelLogicalClauses(expr);
      if (clauses.some((clause) => isRustNegativeBooleanClause(clause))) {
        count++;
      }
      continue;
    }

    if (args.length < 2) continue;
    const lhs = unwrapOuterParens(args[0]!);
    const rhs = unwrapOuterParens(args[1]!);
    const isErrPattern = (s: string) => /^Err\s*\(/.test(s);
    const isOkPattern = (s: string) => /^Ok\s*\(/.test(s);
    const isIsOk = (s: string) => /\.is_ok\s*\(\s*\)$/.test(s) && !s.startsWith('!');

    if (kind === '_eq') {
      const eqNeg =
        (isRustNegativeBooleanClause(lhs) && rhs === 'true') ||
        (isRustNegativeBooleanClause(rhs) && lhs === 'true') ||
        (isIsOk(lhs) && rhs === 'false') ||
        (isIsOk(rhs) && lhs === 'false') ||
        isErrPattern(lhs) ||
        isErrPattern(rhs);
      if (eqNeg) count++;
    } else if (kind === '_ne') {
      const neNeg =
        (isRustNegativeBooleanClause(lhs) && rhs === 'false') ||
        (isRustNegativeBooleanClause(rhs) && lhs === 'false') ||
        (isIsOk(lhs) && rhs === 'true') ||
        (isIsOk(rhs) && lhs === 'true') ||
        isOkPattern(lhs) ||
        isOkPattern(rhs);
      if (neNeg) count++;
    }
  }

  return count;
}

function extractExportedSymbols(code: string): string[] {
  const syms = new Set<string>();
  for (const m of code.matchAll(
    /\bexport\s+(?:async\s+)?(?:function|class|const|let)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g
  )) {
    syms.add(m[1]!);
  }
  // Python top-level `def name(` (non-private)
  for (const m of code.matchAll(/^def\s+([a-zA-Z][a-zA-Z0-9_]*)\s*\(/gm)) {
    syms.add(m[1]!);
  }
  return Array.from(syms).sort();
}

/**
 * Deterministic 3-line Diff-to-Test X-Ray:
 * 1. Exported symbols in changed prod files vs test references;
 * 2. Added throw/error guard lines vs negative test assertions;
 * 3. Test file additions, deletions, and shrunk test counts vs HEAD.
 */
export function computeDiffToTestAudit(
  projectRoot: string,
  mergedCommits?: readonly MergedCommitRecord[]
): DiffToTestAudit {
  const changedProdSet = new Set<string>();
  const changedTestSet = new Set<string>();
  const deletedTestSet = new Set<string>();
  const newlyAddedTestFiles = new Set<string>();
  const firstMergedBaseByTestFile = new Map<string, string>();
  const gitPathByTestFile = new Map<string, string>();
  const renameOriginByTestFile = new Map<string, { baseSha: string; origGitPath: string }>();
  const shrunkTestFiles: Array<{ file: string; before: number; after: number }> = [];

  let addedProdText = '';
  let addedTestText = '';
  const mergedAddedTestByFile = new Map<string, string>();
  const workingTreeAddedLinesByTestFile = new Map<string, Set<number>>();
  const untrackedTestFiles = new Set<string>();
  const stripTestForNeg = (code: string, rel: string): string => {
    const lang = detectCountLang(rel);
    if (lang === 'unknown') {
      return stripCommentsPreservingLiterals(code, detectCommentStyle(rel));
    }
    return stripCommentsAndStringBodies(code, lang);
  };
  let addedTestCases = 0;

  const gitCtx = resolveGitProjectContext(projectRoot);
  const isGit = gitCtx.isGit;
  const hasHead = gitCtx.hasHead;

  if (isGit) {
    const validMergedCommits = resolveValidMergedCommits(projectRoot, mergedCommits);

    // 1. Include exact merged worktree commit ranges first so post-merge baseline is preserved
    for (const mc of validMergedCommits) {
      try {
        const nsRaw = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--name-status',
            '-M25%',
            '-z',
            `${mc.baseSha}..${mc.mergeSha}`
          ],
          { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 5 * 1024 * 1024 }
        );
        for (const entry of parseGitDiffNameStatusZ(nsRaw)) {
          const rel = toProjectRelPath(entry.path, gitCtx.relPrefix);
          if (!rel) continue;
          const abs = path.join(projectRoot, ...rel.split('/'));
          const isRename = entry.status.startsWith('R') && Boolean(entry.oldPath);
          const oldRel = entry.oldPath ? toProjectRelPath(entry.oldPath, gitCtx.relPrefix) : null;
          if (isTestSourcePath(rel)) {
            gitPathByTestFile.set(rel, entry.path);
            if (isRename && entry.oldPath) {
              if (oldRel) {
                deletedTestSet.delete(oldRel);
                changedTestSet.delete(oldRel);
              }
              if (oldRel && newlyAddedTestFiles.has(oldRel)) {
                newlyAddedTestFiles.add(rel);
              } else if (oldRel && renameOriginByTestFile.has(oldRel)) {
                renameOriginByTestFile.set(rel, renameOriginByTestFile.get(oldRel)!);
              } else if (oldRel && firstMergedBaseByTestFile.has(oldRel)) {
                const prevBase = firstMergedBaseByTestFile.get(oldRel)!;
                firstMergedBaseByTestFile.set(rel, prevBase);
                renameOriginByTestFile.set(rel, { baseSha: prevBase, origGitPath: entry.oldPath });
              } else if (
                ((oldRel && isTestSourcePath(oldRel)) || isTestSourcePath(entry.oldPath)) &&
                !renameOriginByTestFile.has(rel)
              ) {
                renameOriginByTestFile.set(rel, { baseSha: mc.baseSha, origGitPath: entry.oldPath });
              }
            } else {
              if (!firstMergedBaseByTestFile.has(rel)) {
                firstMergedBaseByTestFile.set(rel, mc.baseSha);
                if (entry.status.startsWith('A')) {
                  newlyAddedTestFiles.add(rel);
                }
              }
            }
            if (entry.status.startsWith('D') || !fs.existsSync(abs)) {
              deletedTestSet.add(rel);
              changedTestSet.delete(rel);
            } else {
              changedTestSet.add(rel);
              deletedTestSet.delete(rel);
            }
          } else if (isProductionSourcePath(rel) && fs.existsSync(abs)) {
            changedProdSet.add(rel);
          }
        }
      } catch {
        // Ignore git diff error
      }

      try {
        const rawMergedDiff = execFileSync(
          'git',
          ['-c', 'core.quotepath=false', 'diff', '-U0', `${mc.baseSha}..${mc.mergeSha}`],
          { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 10 * 1024 * 1024 }
        );
        let currentFile: string | null = null;
        let currentGitPath: string | null = null;
        let inHeader = false;
        let newLineNo = 0;
        const mergedLinesInCommit = new Map<string, { gitPath: string; lines: Set<number> }>();
        for (const line of rawMergedDiff.split(/\r?\n/)) {
          if (line.startsWith('diff --git ')) {
            currentFile = null;
            currentGitPath = null;
            inHeader = true;
          } else if (inHeader && line.startsWith('+++ b/')) {
            const rawPosix = toPosixPath(line.slice(6).replace(/\t$/, '').trim());
            currentGitPath = rawPosix;
            currentFile = toProjectRelPath(rawPosix, gitCtx.relPrefix);
          } else if (inHeader && line.startsWith('+++ /dev/null')) {
            currentFile = null;
            currentGitPath = null;
          } else if (line.startsWith('@@ ')) {
            inHeader = false;
            const hm = line.match(/\+(\d+)(?:,\d+)?/);
            newLineNo = hm ? Number.parseInt(hm[1]!, 10) : 0;
          } else if (!inHeader && line.startsWith('+') && currentFile) {
            const content = line.slice(1);
            if (isProductionSourcePath(currentFile)) {
              addedProdText += `${content}\n`;
            } else if (isTestSourcePath(currentFile)) {
              addedTestText += `${content}\n`;
              if (currentGitPath && newLineNo > 0) {
                let rec = mergedLinesInCommit.get(currentFile);
                if (!rec) {
                  rec = { gitPath: currentGitPath, lines: new Set<number>() };
                  mergedLinesInCommit.set(currentFile, rec);
                }
                rec.lines.add(newLineNo);
              }
            }
            if (newLineNo > 0) newLineNo++;
          } else if (!inHeader && !line.startsWith('-') && !line.startsWith('\\') && newLineNo > 0) {
            newLineNo++;
          }
        }
        // Extract full-file comment/string-stripped lines at the merged commit snapshot
        for (const [rel, rec] of mergedLinesInCommit.entries()) {
          try {
            const fullAtMerge = execFileSync('git', ['show', `${mc.mergeSha}:${rec.gitPath}`], {
              cwd: gitCtx.repoRoot,
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
              maxBuffer: 5 * 1024 * 1024
            });
            const cleanedLines = stripTestForNeg(fullAtMerge, rel).split('\n');
            const extracted = extractLinesWithRustAssertionContext(cleanedLines, rec.lines, rel);
            mergedAddedTestByFile.set(rel, `${mergedAddedTestByFile.get(rel) ?? ''}${extracted}\n`);
          } catch {
            // Ignore unreadable merged commit blob
          }
        }
      } catch {
        // Ignore
      }
    }

    // 2. Include uncommitted working tree changes against HEAD using NUL-delimited `-z`
    try {
      const statusRaw = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z'],
        { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const entry of parseGitStatusPorcelainZ(statusRaw)) {
        const rel = toProjectRelPath(entry.path, gitCtx.relPrefix);
        if (!rel) continue;
        const abs = path.join(projectRoot, ...rel.split('/'));
        const oldRel = entry.oldPath ? toProjectRelPath(entry.oldPath, gitCtx.relPrefix) : null;
        if (isTestSourcePath(rel)) {
          gitPathByTestFile.set(rel, entry.path);
          if (entry.oldPath) {
            if (oldRel) {
              deletedTestSet.delete(oldRel);
              changedTestSet.delete(oldRel);
            }
            if (oldRel && newlyAddedTestFiles.has(oldRel)) {
              newlyAddedTestFiles.add(rel);
            } else if (oldRel && renameOriginByTestFile.has(oldRel)) {
              renameOriginByTestFile.set(rel, renameOriginByTestFile.get(oldRel)!);
            } else if (oldRel && firstMergedBaseByTestFile.has(oldRel)) {
              const prevBase = firstMergedBaseByTestFile.get(oldRel)!;
              firstMergedBaseByTestFile.set(rel, prevBase);
              renameOriginByTestFile.set(rel, { baseSha: prevBase, origGitPath: entry.oldPath });
            } else if (
              ((oldRel && isTestSourcePath(oldRel)) || isTestSourcePath(entry.oldPath)) &&
              hasHead &&
              !renameOriginByTestFile.has(rel)
            ) {
              renameOriginByTestFile.set(rel, { baseSha: 'HEAD', origGitPath: entry.oldPath });
            }
          }
          if (entry.xy.includes('D') || !fs.existsSync(abs)) {
            deletedTestSet.add(rel);
            changedTestSet.delete(rel);
          } else {
            changedTestSet.add(rel);
            deletedTestSet.delete(rel);
          }
        } else if (isProductionSourcePath(rel) && fs.existsSync(abs)) {
          changedProdSet.add(rel);
        }
      }
    } catch {
      // Ignore
    }

    // Check shrunk & added test counts against exact pre-change baseline (handling renames via origGitPath)
    for (const rel of changedTestSet) {
      if (newlyAddedTestFiles.has(rel)) {
        try {
          const curContent = fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8');
          addedTestCases += countTestCases(curContent, rel);
        } catch {}
        continue;
      }
      const renameOrigin = renameOriginByTestFile.get(rel);
      const baselineRef = renameOrigin?.baseSha ?? firstMergedBaseByTestFile.get(rel) ?? (hasHead ? 'HEAD' : null);
      const baselineGitPath =
        renameOrigin?.origGitPath ?? gitPathByTestFile.get(rel) ?? `${gitCtx.relPrefix}${rel}`;
      if (!baselineRef) continue;
      try {
        const baseContent = execFileSync('git', ['show', `${baselineRef}:${baselineGitPath}`], {
          cwd: gitCtx.repoRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        });
        const curContent = fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8');
        const before = countTestCases(baseContent, baselineGitPath);
        const after = countTestCases(curContent, rel);
        if (after < before) {
          shrunkTestFiles.push({ file: rel, before, after });
        } else {
          addedTestCases += Math.max(0, after - before);
        }
      } catch {
        // Newly added test file (or shallow boundary missing baselineGitPath) -> count safely without false shrink
        if (!renameOrigin) {
          try {
            const curContent = fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8');
            addedTestCases += countTestCases(curContent, rel);
          } catch {}
        }
      }
    }

    // Collect added lines from working-tree git diff
    try {
      const diffArgs = hasHead
        ? ['-c', 'core.quotepath=false', 'diff', '-U0', 'HEAD']
        : ['-c', 'core.quotepath=false', 'diff', '-U0'];
      const rawDiff = execFileSync('git', diffArgs, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      });
      let currentFile: string | null = null;
      let inHeader = false;
      let newLineNo = 0;
      for (const line of rawDiff.split(/\r?\n/)) {
        if (line.startsWith('diff --git ')) {
          currentFile = null;
          inHeader = true;
        } else if (inHeader && line.startsWith('+++ b/')) {
          const rawPosix = toPosixPath(line.slice(6).replace(/\t$/, '').trim());
          currentFile = toProjectRelPath(rawPosix, gitCtx.relPrefix);
        } else if (inHeader && line.startsWith('+++ /dev/null')) {
          currentFile = null;
        } else if (line.startsWith('@@ ')) {
          inHeader = false;
          const hm = line.match(/\+(\d+)(?:,\d+)?/);
          newLineNo = hm ? Number.parseInt(hm[1]!, 10) : 0;
        } else if (!inHeader && line.startsWith('+') && currentFile) {
          const content = line.slice(1);
          if (isProductionSourcePath(currentFile)) {
            addedProdText += `${content}\n`;
          } else if (isTestSourcePath(currentFile)) {
            addedTestText += `${content}\n`;
            if (newLineNo > 0) {
              let set = workingTreeAddedLinesByTestFile.get(currentFile);
              if (!set) {
                set = new Set<number>();
                workingTreeAddedLinesByTestFile.set(currentFile, set);
              }
              set.add(newLineNo);
            }
          }
          if (newLineNo > 0) newLineNo++;
        } else if (!inHeader && !line.startsWith('-') && !line.startsWith('\\') && newLineNo > 0) {
          newLineNo++;
        }
      }
    } catch {}

    // Include untracked files
    try {
      const untracked = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
        { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      )
        .split('\0')
        .filter(Boolean)
        .map(toPosixPath);
      for (const rel of untracked) {
        const abs = path.join(projectRoot, ...rel.split('/'));
        if (!fs.existsSync(abs)) continue;
        const stat = fs.statSync(abs);
        if (!stat.isFile() || stat.size > 256 * 1024) continue;
        const text = fs.readFileSync(abs, 'utf8');
        if (isProductionSourcePath(rel)) {
          addedProdText += `${text}\n`;
        } else if (isTestSourcePath(rel)) {
          addedTestText += `${text}\n`;
          untrackedTestFiles.add(rel);
        }
      }
    } catch {}
  }

  const changedProdFiles = Array.from(changedProdSet);
  const changedTestFiles = Array.from(changedTestSet);
  const deletedTestFiles = Array.from(deletedTestSet);

  // Fallback for non-git or already-committed test text scanning
  const allTests = listAllTestFiles(projectRoot);
  let allTestCorpus = addedTestText;
  const allTestStrippedEntries: Array<{ rel: string; text: string }> = [];
  for (const rel of allTests) {
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const stat = fs.statSync(abs);
      if (stat.isFile() && stat.size <= 256 * 1024) {
        const raw = fs.readFileSync(abs, 'utf8');
        allTestCorpus += `\n${raw}`;
        allTestStrippedEntries.push({ rel, text: stripTestForNeg(raw, rel) });
      }
    } catch {}
  }

  const exportedSymbols = extractExportedSymbols(addedProdText);
  const referencedExports = exportedSymbols.filter((sym) =>
    new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(allTestCorpus)
  );
  const unreferencedExports = exportedSymbols.filter((s) => !referencedExports.includes(s));

  const throwMatches = addedProdText.match(
    /\b(?:throw\s+new\s+\w+|throw\s+\w+|raise\s+\w+|return\s+Err\(|errors\.New\()/g
  );
  const addedThrowOrGuardLines = throwMatches ? throwMatches.length : 0;

  // Build line-accurate comment & string-body stripped negative-assertion corpus from full files
  // so `git diff -U0` fragments inside multi-line `/* ... */` blocks never false-positive or swallow code.
  const addedTestStrippedEntries: Array<{ rel: string; text: string }> = [];
  for (const [rel, chunk] of mergedAddedTestByFile.entries()) {
    addedTestStrippedEntries.push({ rel, text: chunk });
  }
  for (const rel of untrackedTestFiles) {
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        addedTestStrippedEntries.push({ rel, text: stripTestForNeg(fs.readFileSync(abs, 'utf8'), rel) });
      }
    } catch {}
  }
  for (const [rel, lineNums] of workingTreeAddedLinesByTestFile.entries()) {
    if (untrackedTestFiles.has(rel)) continue;
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const cleanedLines = stripTestForNeg(fs.readFileSync(abs, 'utf8'), rel).split('\n');
        const extracted = extractLinesWithRustAssertionContext(cleanedLines, lineNums, rel);
        addedTestStrippedEntries.push({ rel, text: extracted });
      }
    } catch {}
  }
  const negEntries = addedTestText.trim() ? addedTestStrippedEntries : allTestStrippedEntries;
  let addedNegativeAssertions = 0;
  for (const entry of negEntries) {
    const baseMatches = entry.text.match(new RegExp(NEGATIVE_ASSERT_REGEX.source, 'g'));
    if (baseMatches) addedNegativeAssertions += baseMatches.length;
    if (/\.rs$/i.test(entry.rel)) {
      addedNegativeAssertions += countRustExtraNegativeAssertions(entry.text);
    }
  }

  const summaryLines = [
    `Exports Coverage: ${referencedExports.length}/${exportedSymbols.length} changed export(s) referenced in tests${unreferencedExports.length > 0 ? ` (untested: ${unreferencedExports.slice(0, 5).join(', ')})` : ''}`,
    `Negative/Error Coverage: ${addedThrowOrGuardLines} added throw/error guard(s) vs ${addedNegativeAssertions} negative test assertion(s)`,
    `Test Suite Delta: +${addedTestCases} test case(s) across ${changedTestFiles.length} test file(s)${deletedTestFiles.length > 0 ? ` | DELETED: ${deletedTestFiles.join(', ')}` : ''}${shrunkTestFiles.length > 0 ? ` | SHRUNK: ${shrunkTestFiles.map((s) => `${s.file}(${s.before}->${s.after})`).join(', ')}` : ''}`
  ];

  return {
    changedProdFiles: changedProdFiles.sort(),
    changedTestFiles: changedTestFiles.sort(),
    exportedSymbols,
    referencedExports,
    unreferencedExports,
    addedThrowOrGuardLines,
    addedNegativeAssertions,
    addedTestCases,
    deletedTestFiles: deletedTestFiles.sort(),
    shrunkTestFiles,
    summaryLines
  };
}

