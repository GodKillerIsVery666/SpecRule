import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../../types.js';
import {
  parseGitDiffNameStatusZ,
  parseGitStatusPorcelainZ,
  resolveGitProjectContext,
  resolveMergedCommitDirectGaps,
  resolveValidMergedCommits,
  resolveVerifiedBaselineDiffRange,
  toProjectRelPath
} from '../git-commits.js';
import { detectCommentStyle, stripCommentsAndStrings, stripCommentsPreservingLiterals } from '../lexer.js';
import { toPosixPath } from '../paths.js';
import { isProductionSourcePath, isTestSourcePath } from '../review-planner.js';
import {
  countNonRustHttpNegativeAssertions,
  countVerifiedHelperHttpNegativeAssertions
} from './http-neg-assert.js';
import {
  countRustExtraNegativeAssertions,
  extractLinesWithRustAssertionContext
} from './rust-neg-assert.js';
import { listAllTestFiles } from './scenario-scan.js';
import {
  countTestCases,
  detectCountLang,
  stripCommentsAndStringBodies
} from './test-counter.js';
import type { DiffToTestAudit } from './types.js';

const NEGATIVE_ASSERT_REGEX =
  /(?:\.toThrow(?:Error)?\b|\.rejects\b|assert\.throws\b|assert\.rejects\b|pytest\.raises\b|assertRaises\w*\b|#\[should_panic(?:\s*\([^)]*\))?\s*\]|expect\s*\([^)]*\)\.toBeNull\b|expect\s*\([^)]*\)\.toBe\(false\)|err\s*!=\s*nil|(?:EXPECT|ASSERT)_(?:ANY_)?THROW\b|REQUIRE_THROWS\b|Assert\.Throws\w*\b|Assertions\.assertThrows\w*\b|\bassertThrows\w*\b|\bexpectThrows\w*\b|\b(?:[A-Z][A-Za-z0-9_]*)?Error\b)/;

function extractExportedSymbols(code: string, strippedRustCode = ''): string[] {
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
  if (strippedRustCode.trim()) {
    for (const m of strippedRustCode.matchAll(
      /\bpub\b(?!\s*\()\s+(?:(?:const|async|unsafe)\s+)*(?:extern\s+(?:"[^"]*"\s+)?)?fn\s+((?:r#)?[A-Za-z_][A-Za-z0-9_]*)\b/g
    )) {
      syms.add(m[1]!);
    }
    for (const m of strippedRustCode.matchAll(
      /\bpub\b(?!\s*\()\s+(?:struct|enum|(?:unsafe\s+)?trait|type|static(?:\s+mut)?|const(?!\s+(?:unsafe\s+|extern\s+|fn\b)))\s+((?:r#)?[A-Za-z_][A-Za-z0-9_]*)\b/g
    )) {
      syms.add(m[1]!);
    }
  }
  return Array.from(syms).sort();
}

export interface DiffToTestAuditOptions {
  changeId?: string;
  baseSha?: string;
  baseTree?: string;
  mergedCommits?: readonly MergedCommitRecord[];
}

function parseCommittedRangeEnds(diffArgs: readonly string[]): { baseRef: string; endRef: string } {
  if (diffArgs.length === 1 && diffArgs[0]!.includes('..')) {
    const [left, right] = diffArgs[0]!.split('..');
    return { baseRef: left || 'HEAD', endRef: right || 'HEAD' };
  }
  return { baseRef: diffArgs[0] || 'HEAD', endRef: diffArgs[1] || 'HEAD' };
}

/**
 * Deterministic 3-line Diff-to-Test X-Ray:
 * 1. Exported symbols in changed prod files vs test references;
 * 2. Added throw/error guard lines vs negative test assertions;
 * 3. Test file additions, deletions, and shrunk test counts vs change baseline / HEAD.
 */
export function computeDiffToTestAudit(
  projectRoot: string,
  mergedCommitsOrOptions?: readonly MergedCommitRecord[] | DiffToTestAuditOptions
): DiffToTestAudit {
  const auditOpts: DiffToTestAuditOptions = Array.isArray(mergedCommitsOrOptions)
    ? { mergedCommits: mergedCommitsOrOptions }
    : ((mergedCommitsOrOptions as DiffToTestAuditOptions | undefined) ?? {});
  const mergedCommits = auditOpts.mergedCommits;
  const changedProdSet = new Set<string>();
  const changedTestSet = new Set<string>();
  const deletedTestSet = new Set<string>();
  const newlyAddedTestFiles = new Set<string>();
  const firstMergedBaseByTestFile = new Map<string, string>();
  const gitPathByTestFile = new Map<string, string>();
  const renameOriginByTestFile = new Map<string, { baseSha: string; origGitPath: string }>();
  const shrunkTestFiles: Array<{ file: string; before: number; after: number }> = [];

  let addedProdText = '';
  let addedProdStrippedText = '';
  let addedRustProdText = '';
  let addedTestText = '';
  const mergedAddedTestByFile = new Map<string, { text: string; fullCleanedText: string }>();
  const workingTreeAddedLinesByTestFile = new Map<string, Set<number>>();
  const untrackedTestFiles = new Set<string>();
  const workingTreeAddedProdLines = new Map<string, Set<number>>();
  const untrackedProdFiles = new Set<string>();
  const stripProdForThrows = (code: string, rel: string): string =>
    stripCommentsAndStrings(code, detectCommentStyle(rel), /\.rs$/i.test(rel));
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
    const committedRanges: Array<{ diffArgs: string[]; baseRef: string; endRef: string }> = [];
    let baselineRange: ReturnType<typeof resolveVerifiedBaselineDiffRange> = { diffArgs: null };
    if (auditOpts.changeId || auditOpts.baseSha || auditOpts.baseTree) {
      try {
        baselineRange = resolveVerifiedBaselineDiffRange(projectRoot, auditOpts.changeId, {
          baseSha: auditOpts.baseSha,
          baseTree: auditOpts.baseTree,
          hasMergedCommits: validMergedCommits.length > 0,
          gitCtx
        });
      } catch {
        baselineRange = { diffArgs: null };
      }
    }
    if (validMergedCommits.length > 0) {
      const gaps = resolveMergedCommitDirectGaps(projectRoot, baselineRange, validMergedCommits);
      if (gaps.preMergeDiffArgs) {
        committedRanges.push({
          diffArgs: gaps.preMergeDiffArgs,
          ...parseCommittedRangeEnds(gaps.preMergeDiffArgs)
        });
      }
      for (const mc of validMergedCommits) {
        committedRanges.push({
          diffArgs: [`${mc.baseSha}..${mc.mergeSha}`],
          baseRef: mc.baseSha,
          endRef: mc.mergeSha
        });
      }
      if (gaps.postMergeDiffArgs) {
        committedRanges.push({
          diffArgs: gaps.postMergeDiffArgs,
          ...parseCommittedRangeEnds(gaps.postMergeDiffArgs)
        });
      }
    } else if (baselineRange.diffArgs) {
      committedRanges.push({
        diffArgs: baselineRange.diffArgs,
        ...parseCommittedRangeEnds(baselineRange.diffArgs)
      });
    }

    // 1. Include baseline, pre-merge, merged worktree slices & post-merge ranges (excluding interleaved main commits)
    for (const range of committedRanges) {
      try {
        const nsRaw = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--name-status',
            '-M25%',
            '--no-ext-diff',
            '--no-textconv',
            '-z',
            ...range.diffArgs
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
                renameOriginByTestFile.set(rel, { baseSha: range.baseRef, origGitPath: entry.oldPath });
              }
            } else {
              if (!firstMergedBaseByTestFile.has(rel)) {
                firstMergedBaseByTestFile.set(rel, range.baseRef);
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
          ['-c', 'core.quotepath=false', 'diff', '-U0', '--no-ext-diff', '--no-textconv', ...range.diffArgs],
          { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 10 * 1024 * 1024 }
        );
        let currentFile: string | null = null;
        let currentGitPath: string | null = null;
        let inHeader = false;
        let newLineNo = 0;
        const mergedLinesInCommit = new Map<string, { gitPath: string; lines: Set<number> }>();
        const mergedProdLinesInCommit = new Map<string, { gitPath: string; lines: Set<number> }>();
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
              if (currentGitPath && newLineNo > 0) {
                let rec = mergedProdLinesInCommit.get(currentFile);
                if (!rec) {
                  rec = { gitPath: currentGitPath, lines: new Set<number>() };
                  mergedProdLinesInCommit.set(currentFile, rec);
                }
                rec.lines.add(newLineNo);
              }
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
            const fullAtMerge = execFileSync('git', ['show', `${range.endRef}:${rec.gitPath}`], {
              cwd: gitCtx.repoRoot,
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
              maxBuffer: 5 * 1024 * 1024
            });
            const fullCleaned = stripTestForNeg(fullAtMerge, rel);
            const cleanedLines = fullCleaned.split('\n');
            const extracted = extractLinesWithRustAssertionContext(cleanedLines, rec.lines, rel);
            const prev = mergedAddedTestByFile.get(rel);
            mergedAddedTestByFile.set(rel, {
              text: `${prev?.text ?? ''}${extracted}\n`,
              fullCleanedText: fullCleaned
            });
          } catch {
            // Ignore unreadable merged commit blob
          }
        }
        for (const [rel, rec] of mergedProdLinesInCommit.entries()) {
          try {
            const fullAtMerge = execFileSync('git', ['show', `${range.endRef}:${rec.gitPath}`], {
              cwd: gitCtx.repoRoot,
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
              maxBuffer: 5 * 1024 * 1024
            });
            const cleanedLines = stripProdForThrows(fullAtMerge, rel).split('\n');
            const isRustProd = /\.rs$/i.test(rel);
            for (const ln of Array.from(rec.lines).sort((a, b) => a - b)) {
              if (ln >= 1 && ln <= cleanedLines.length) {
                addedProdStrippedText += `${cleanedLines[ln - 1]}\n`;
                if (isRustProd) addedRustProdText += `${cleanedLines[ln - 1]}\n`;
              }
            }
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
        ? ['-c', 'core.quotepath=false', 'diff', '-U0', '--no-ext-diff', '--no-textconv', 'HEAD']
        : ['-c', 'core.quotepath=false', 'diff', '-U0', '--no-ext-diff', '--no-textconv'];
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
            if (newLineNo > 0) {
              let set = workingTreeAddedProdLines.get(currentFile);
              if (!set) {
                set = new Set<number>();
                workingTreeAddedProdLines.set(currentFile, set);
              }
              set.add(newLineNo);
            }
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
          untrackedProdFiles.add(rel);
          const strippedProd = stripProdForThrows(text, rel);
          addedProdStrippedText += `${strippedProd}\n`;
          if (/\.rs$/i.test(rel)) {
            addedRustProdText += `${strippedProd}\n`;
          }
        } else if (isTestSourcePath(rel)) {
          addedTestText += `${text}\n`;
          untrackedTestFiles.add(rel);
        }
      }
    } catch {}

    // Extract working-tree added prod lines from full-file comment/string-stripped snapshots
    for (const [rel, lineNums] of workingTreeAddedProdLines.entries()) {
      if (untrackedProdFiles.has(rel)) continue;
      try {
        const abs = path.join(projectRoot, ...rel.split('/'));
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          const cleanedLines = stripProdForThrows(fs.readFileSync(abs, 'utf8'), rel).split('\n');
          const isRustProd = /\.rs$/i.test(rel);
          for (const ln of Array.from(lineNums).sort((a, b) => a - b)) {
            if (ln >= 1 && ln <= cleanedLines.length) {
              addedProdStrippedText += `${cleanedLines[ln - 1]}\n`;
              if (isRustProd) addedRustProdText += `${cleanedLines[ln - 1]}\n`;
            }
          }
        }
      } catch {}
    }
  }

  const changedProdFiles = Array.from(changedProdSet);
  const changedTestFiles = Array.from(changedTestSet);
  const deletedTestFiles = Array.from(deletedTestSet);

  // Fallback for non-git or already-committed test text scanning
  const allTests = listAllTestFiles(projectRoot);
  let allTestCorpus = addedTestText;
  const allTestStrippedEntries: Array<{ rel: string; text: string; fullCleanedText: string }> = [];
  for (const rel of allTests) {
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const stat = fs.statSync(abs);
      if (stat.isFile() && stat.size <= 256 * 1024) {
        const raw = fs.readFileSync(abs, 'utf8');
        allTestCorpus += `\n${raw}`;
        const cleaned = stripTestForNeg(raw, rel);
        allTestStrippedEntries.push({ rel, text: cleaned, fullCleanedText: cleaned });
      }
    } catch {}
  }

  const exportedSymbols = extractExportedSymbols(addedProdText, addedRustProdText);
  const referencedExports = exportedSymbols.filter((sym) =>
    new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(allTestCorpus)
  );
  const unreferencedExports = exportedSymbols.filter((s) => !referencedExports.includes(s));

  const throwCorpus = addedProdStrippedText || stripCommentsAndStrings(addedProdText, 'c-family');
  const throwMatches = throwCorpus.match(
    /\b(?:throw\s+new\s+\w+|throw\s+\w+|raise\s+\w+|return\s+Err\(|errors\.New\()/g
  );
  const addedThrowOrGuardLines = throwMatches ? throwMatches.length : 0;

  // Build line-accurate comment & string-body stripped negative-assertion corpus from full files
  // so `git diff -U0` fragments inside multi-line `/* ... */` blocks never false-positive or swallow code.
  const addedTestStrippedEntries: Array<{ rel: string; text: string; fullCleanedText: string }> = [];
  for (const [rel, rec] of mergedAddedTestByFile.entries()) {
    addedTestStrippedEntries.push({ rel, text: rec.text, fullCleanedText: rec.fullCleanedText });
  }
  for (const rel of untrackedTestFiles) {
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const cleaned = stripTestForNeg(fs.readFileSync(abs, 'utf8'), rel);
        addedTestStrippedEntries.push({ rel, text: cleaned, fullCleanedText: cleaned });
      }
    } catch {}
  }
  for (const [rel, lineNums] of workingTreeAddedLinesByTestFile.entries()) {
    if (untrackedTestFiles.has(rel)) continue;
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const fullCleaned = stripTestForNeg(fs.readFileSync(abs, 'utf8'), rel);
        const extracted = extractLinesWithRustAssertionContext(fullCleaned.split('\n'), lineNums, rel);
        addedTestStrippedEntries.push({ rel, text: extracted, fullCleanedText: fullCleaned });
      }
    } catch {}
  }
  const negEntries = addedTestText.trim()
    ? addedTestStrippedEntries
    : !isGit
      ? allTestStrippedEntries
      : [];
  let addedNegativeAssertions = 0;
  for (const entry of negEntries) {
    const baseMatches = entry.text.match(new RegExp(NEGATIVE_ASSERT_REGEX.source, 'g'));
    if (baseMatches) addedNegativeAssertions += baseMatches.length;
    if (/\.rs$/i.test(entry.rel)) {
      addedNegativeAssertions += countRustExtraNegativeAssertions(entry.text);
    } else {
      addedNegativeAssertions += countNonRustHttpNegativeAssertions(entry.text, entry.rel);
    }
    addedNegativeAssertions += countVerifiedHelperHttpNegativeAssertions(
      entry.text,
      entry.fullCleanedText,
      entry.rel
    );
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

