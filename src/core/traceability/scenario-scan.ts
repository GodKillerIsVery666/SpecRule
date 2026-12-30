import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { MergedCommitRecord } from '../../types.js';
import {
  parseGitDiffNameStatusZ,
  parseGitStatusPorcelainZ,
  resolveGitProjectContext,
  resolveValidMergedCommits,
  toProjectRelPath
} from '../git-commits.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from '../paths.js';
import { isTestSourcePath } from '../review-planner.js';
import { readChangeMetadata } from '../validator.js';
import { collectChangeScenarios } from './spec-tags.js';
import { SKIP_DIRS, type ScenarioTraceMatch, type TraceabilityReport } from './types.js';

export const TEST_DECL_REGEX =
  /^\s*(?:(?:it|test|describe)(?:\s*\.\s*(?:only|concurrent|sequential|fails))*(?:\s*\.\s*(?:each|for)\s*(?:<[\s\S]*>\s*)?)?(?:\(|`)|(?:async\s+)?def\s+test_[a-zA-Z0-9_]+\s*\(|func\s+Test[a-zA-Z0-9_]+\s*\(|t\.Run\s*\(|#\[(?:[\w:]+::)?test(?:\([^)]*\))?\]|(?:TEST|TEST_F|TEST_P|TYPED_TEST|TEST_CASE|SCENARIO|START_TEST)\s*\(|(?:@(?!Disabled\b|Ignore\b)[A-Za-z_][A-Za-z0-9_.]*(?:\([^)]*\))?\s+)*(?:(?:public|protected|static|final|synchronized|strictfp)\s+)*void\s+test_[a-zA-Z0-9_]+\s*\((?:\s*void\s*)?\)(?![^{]*;)|\[(?:Fact|Theory|Test|TestMethod)(?:\([^)]*\))?\]|@Test(?:\([^)]*\))?)/;

export const SKIP_DECL_REGEX =
  /(?:\b(?:it|test|describe)(?:\s*\.\s*(?:only|concurrent|sequential|fails))*\s*\.\s*(?:skip|skipIf|todo)\b|\b(?:xit|xtest|xdescribe)\s*\(|@pytest\.mark\.skip|@unittest\.skip|\bt\.Skip\s*\(|#\[\s*(?:ignore(?:\s*=|\s*\(|\s*\])|cfg_attr\s*\([^)]*\bignore\b[^)]*\))|\bDISABLED_[a-zA-Z0-9_]+|\[(?:Fact|Theory)\s*\([^)]*Skip\s*=|\[Ignore\b|@Disabled\b|@Ignore\b)/;


export function listAllTestFiles(projectRoot: string): string[] {
  const results: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const abs = path.join(dir, entry.name);
        const rel = toPosixPath(path.relative(projectRoot, abs));
        if (isTestSourcePath(rel)) results.push(rel);
      }
    }
  };
  walk(projectRoot);
  return results.sort();
}

export function simpleGlobMatches(relPosixPath: string, rawGlob: string): boolean {
  const normGlob = toPosixPath(rawGlob.trim()).replace(/^\.\//, '');
  if (!normGlob) return false;
  let re = '^';
  for (let i = 0; i < normGlob.length; i++) {
    const ch = normGlob[i]!;
    if (ch === '*' && normGlob[i + 1] === '*') {
      if (normGlob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (ch === '*') {
      re += '[^/]*';
    } else if (ch === '?') {
      re += '[^/]';
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  re += '$';
  try {
    return new RegExp(re, process.platform === 'win32' ? 'i' : '').test(relPosixPath);
  } catch {
    return false;
  }
}

/**
 * Collects the deterministic priority set of test files belonging to `changeId`:
 * `.red-receipt.json` testFiles ∪ `.specrule.yaml` redEvidence.testFiles ∪ `mergedCommits` test files
 * ∪ current git dirty/untracked test files ∪ existing test files matching `.specrule.yaml#touchGlobs`.
 */
export function collectChangePriorityTestFiles(
  projectRoot: string,
  changeId: string,
  allTestFiles?: string[]
): string[] {
  const changeDir = getChangeDir(projectRoot, changeId);
  const found = new Set<string>();
  const addIfExistingTest = (rawRel: string) => {
    const clean = toPosixPath(rawRel.trim()).replace(/^\.\//, '');
    if (!clean || clean.startsWith('..') || path.isAbsolute(clean) || !isTestSourcePath(clean)) return;
    if (fs.existsSync(path.join(projectRoot, ...clean.split('/')))) {
      found.add(clean);
    }
  };

  // 1. `.red-receipt.json` testFiles
  const receiptPath = path.join(changeDir, '.red-receipt.json');
  if (fs.existsSync(receiptPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as {
        testFiles?: Array<{ relPath?: string }>;
      };
      for (const tf of parsed.testFiles ?? []) {
        if (typeof tf?.relPath === 'string') addIfExistingTest(tf.relPath);
      }
    } catch {
      // Ignore corrupt receipt
    }
  }

  // 2. `.specrule.yaml`: `redEvidence.testFiles`, `mergedCommits`, `touchGlobs`
  let mergedCommits: MergedCommitRecord[] = [];
  let touchGlobs: string[] = [];
  const metaPath = path.join(changeDir, CHANGE_META_FILE);
  if (fs.existsSync(metaPath)) {
    try {
      const meta = YAML.parse(fs.readFileSync(metaPath, 'utf8')) as {
        redEvidence?: { testFiles?: string[] };
        mergedCommits?: MergedCommitRecord[];
        touchGlobs?: string[];
      };
      for (const tf of meta?.redEvidence?.testFiles ?? []) {
        if (typeof tf === 'string') addIfExistingTest(tf);
      }
      if (Array.isArray(meta?.mergedCommits)) mergedCommits = meta.mergedCommits;
      if (Array.isArray(meta?.touchGlobs)) {
        touchGlobs = meta.touchGlobs.filter((g): g is string => typeof g === 'string' && g.trim().length > 0);
      }
    } catch {
      // Ignore malformed metadata
    }
  }

  const gitCtx = resolveGitProjectContext(projectRoot);
  if (gitCtx.isGit) {
    // 3. `mergedCommits` test files
    for (const mc of resolveValidMergedCommits(projectRoot, mergedCommits)) {
      try {
        const raw = execFileSync(
          'git',
          ['-c', 'core.quotepath=false', 'diff', '--name-status', '-M', '-z', `${mc.baseSha}..${mc.mergeSha}`],
          { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
        );
        for (const rec of parseGitDiffNameStatusZ(raw)) {
          if (rec.status.startsWith('D')) continue;
          const rel = toProjectRelPath(rec.path, gitCtx.relPrefix);
          if (rel) addIfExistingTest(rel);
        }
      } catch {
        // Skip unreachable range
      }
    }

    // 4. Current git dirty / untracked test files inside projectRoot
    try {
      const status = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z'],
        { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const entry of parseGitStatusPorcelainZ(status)) {
        if (entry.xy.includes('D')) continue;
        const rel = toProjectRelPath(entry.path, gitCtx.relPrefix);
        if (rel) addIfExistingTest(rel);
      }
    } catch {
      // Non-fatal
    }
  }

  // 5. Existing test files matching `.specrule.yaml#touchGlobs`
  if (touchGlobs.length > 0) {
    const candidates = allTestFiles ?? listAllTestFiles(projectRoot);
    for (const rel of candidates) {
      if (touchGlobs.some((g) => simpleGlobMatches(rel, g))) {
        addIfExistingTest(rel);
      }
    }
  }

  return Array.from(found).sort();
}

function leadingIndentWidth(line: string): number {
  let width = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += 4;
    else break;
  }
  return width;
}

/**
 * Extracts explicit `[Sn]` / `@spec Sn` tags strictly from a Python test function's
 * syntax-position docstring (the very first logical statement inside `def test_*` / `async def test_*`).
 * Excludes f-strings/bytes, body statements after the first statement, and adjacent functions.
 */
function extractPythonDocstringTags(
  lines: string[],
  declIdx: number,
  extractTags: (line: string) => string[]
): string[] {
  const declLine = lines[declIdx] ?? '';
  if (!/^\s*(?:async\s+)?def\s+test_[A-Za-z0-9_]+\s*\(/.test(declLine)) {
    return [];
  }
  const defIndent = leadingIndentWidth(declLine);

  // Locate the closing `:` of the `def` signature (handling multi-line parameter lists & return annotations)
  let sigEndIdx = -1;
  let colonCol = -1;
  let parenDepth = 0;
  const maxSigEnd = Math.min(lines.length - 1, declIdx + 20);
  for (let row = declIdx; row <= maxSigEnd; row++) {
    const text = lines[row]!;
    let inQuote: string | null = null;
    for (let col = 0; col < text.length; col++) {
      const ch = text[col]!;
      if (inQuote) {
        if (ch === '\\') {
          col++;
          continue;
        }
        if (ch === inQuote) inQuote = null;
        continue;
      }
      if (ch === '#') break;
      if (ch === '"' || ch === "'") {
        inQuote = ch;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        parenDepth++;
      } else if (ch === ')' || ch === ']' || ch === '}') {
        parenDepth = Math.max(0, parenDepth - 1);
      } else if (ch === ':' && parenDepth === 0) {
        sigEndIdx = row;
        colonCol = col;
        break;
      }
    }
    if (sigEndIdx !== -1) break;
  }
  if (sigEndIdx === -1) return [];

  const isStandaloneStatementTail = (tail: string): boolean => {
    const trimmedTail = tail.trim();
    return (
      trimmedTail === '' ||
      trimmedTail.startsWith('#') ||
      trimmedTail.startsWith(';')
    );
  };

  /**
   * Finds the first unescaped occurrence of triple quote `quote` (`"""` or `'''`) in `str`.
   * Counts preceding backslashes so `\"\"\"` (escaped) is skipped while `\\"""` (escaped backslash + close) closes.
   */
  const findUnescapedTripleQuote = (str: string, quote: string): number => {
    const qCh = quote[0]!;
    for (let idx = 0; idx <= str.length - 3; idx++) {
      if (str[idx] === qCh && str[idx + 1] === qCh && str[idx + 2] === qCh) {
        let backslashes = 0;
        let b = idx - 1;
        while (b >= 0 && str[b] === '\\') {
          backslashes++;
          b--;
        }
        if (backslashes % 2 === 0) {
          return idx;
        }
      }
    }
    return -1;
  };

  const parseStringLiteralFrom = (
    startRow: number,
    startText: string
  ): string[] => {
    const m = startText.match(/^(r|u|ru|ur)?("""|'''|"|')/i);
    if (!m) return [];
    const quote = m[2]!;
    const afterOpen = startText.slice(m[0].length);
    if (quote.length === 1) {
      // Single-line string literal (must be standalone expression statement, not `"x".upper()` or `"x" + y`)
      let escaped = false;
      for (let i = 0; i < afterOpen.length; i++) {
        const ch = afterOpen[i]!;
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          escaped = true;
          continue;
        }
        if (ch === quote) {
          const tail = afterOpen.slice(i + 1);
          if (!isStandaloneStatementTail(tail)) return [];
          return extractTags(afterOpen.slice(0, i));
        }
      }
      return [];
    }

    // Triple-quoted docstring (single-line or multi-line, hard cap 40 lines, backslash-escape aware)
    const closeIdxSameLine = findUnescapedTripleQuote(afterOpen, quote);
    if (closeIdxSameLine !== -1) {
      const tail = afterOpen.slice(closeIdxSameLine + 3);
      if (!isStandaloneStatementTail(tail)) return [];
      return extractTags(afterOpen.slice(0, closeIdxSameLine));
    }
    const collected: string[] = [afterOpen];
    const maxDocEnd = Math.min(lines.length - 1, startRow + 39);
    for (let r = startRow + 1; r <= maxDocEnd; r++) {
      const cur = lines[r]!;
      const closeIdx = findUnescapedTripleQuote(cur, quote);
      if (closeIdx !== -1) {
        const tail = cur.slice(closeIdx + 3);
        if (!isStandaloneStatementTail(tail)) return [];
        collected.push(cur.slice(0, closeIdx));
        return extractTags(collected.join('\n'));
      }
      collected.push(cur);
    }
    return [];
  };

  // Inline single-line body: `def test_x(): """[S1]"""` (or trailing `# [S1]` comment on def line)
  const inlineAfterColon = lines[sigEndIdx]!.slice(colonCol + 1).trim();
  if (inlineAfterColon && !inlineAfterColon.startsWith('#')) {
    return parseStringLiteralFrom(sigEndIdx, inlineAfterColon);
  }

  // Multi-line body: collect leading indented `# [Sn]` / `@spec Sn` comments BEFORE the first
  // logical statement, plus syntax-position docstring if the first statement is a docstring.
  const leadingCommentTags: string[] = [];
  const maxBodyScan = Math.min(lines.length - 1, sigEndIdx + 40);
  for (let row = sigEndIdx + 1; row <= maxBodyScan; row++) {
    const raw = lines[row]!;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const indent = leadingIndentWidth(raw);
    if (indent <= defIndent) return leadingCommentTags;
    if (trimmed.startsWith('#')) {
      leadingCommentTags.push(...extractTags(trimmed));
      continue;
    }
    return [...leadingCommentTags, ...parseStringLiteralFrom(row, trimmed)];
  }
  return leadingCommentTags;
}

/**
 * 2A Cross-language millisecond source scan for explicit `[S1]` / `@spec S1` scenario traceability.
 * Prioritizes change-scoped test files (RED receipt / mergedCommits / dirty git / touchGlobs) so
 * unrelated capabilities sharing `[S1]`/`[S2]` never hijack attribution or leak into `contractTests`.
 */
export function scanScenarioTraceability(
  projectRoot: string,
  changeId: string
): TraceabilityReport {
  const scenarios = collectChangeScenarios(projectRoot, changeId);
  const explicitIds = Array.from(
    new Set(scenarios.map((s) => s.id).filter((id): id is string => Boolean(id)))
  );
  const hasNegativeScenario = scenarios.some((s) => s.isNegativeOrBoundary);

  const allTestFiles = listAllTestFiles(projectRoot);
  const priorityFiles = collectChangePriorityTestFiles(projectRoot, changeId, allTestFiles);
  const prioritySet = new Set(priorityFiles);
  const fallbackFiles = allTestFiles.filter((f) => !prioritySet.has(f));

  const tagMap = new Map<string, ScenarioTraceMatch>();
  const priorityMatchedFilesSet = new Set<string>();
  const seenAnyTag = new Set<string>();

  const tagPatterns = [
    /\[([A-Za-z][A-Za-z0-9_-]{0,15})\]/g,
    /@spec\s+([A-Za-z][A-Za-z0-9_-]{0,15})\b/gi
  ];

  const extractTags = (line: string): string[] => {
    const found: string[] = [];
    for (const re of tagPatterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        const candidate = m[1]!.toUpperCase();
        // Match explicit scenario IDs like S1, S2, S-01, REQ-1 (ignore generic words like UTF-8)
        if (/^[A-Z]+-?\d+$/.test(candidate)) {
          found.push(candidate);
        }
      }
    }
    return found;
  };

  const scanFileList = (files: string[], fromPriority: boolean) => {
    for (const rel of files) {
      const abs = path.join(projectRoot, ...rel.split('/'));
      let lines: string[];
      try {
        lines = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').split('\n');
      } catch {
        continue;
      }

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const isJsMultilineChain =
          /^\s*(?:it|test)\s*$/.test(line) &&
          i + 1 < lines.length &&
          /^\s*\.\s*(?:only|concurrent|sequential|fails|skip|skipIf|each|for)\b/.test(lines[i + 1]!);
        const isSkip =
          SKIP_DECL_REGEX.test(line) ||
          (isJsMultilineChain && SKIP_DECL_REGEX.test(`${line.trim()}${lines[i + 1]!.trim()}`));
        const isDecl = TEST_DECL_REGEX.test(line) || isSkip || isJsMultilineChain;

        // Universal fallback: explicit `@spec <ID>` on ANY comment line inside a recognized test file
        // works across all languages (including Lua, Zig, Swift, Ruby, PHP, etc.) without false blocking.
        // If a recognized test/skip declaration follows within contiguous comment/attribute lines, defer
        // attribution to that declaration so backward/forward skip scanning is never bypassed.
        const isCommentLine = /^\s*(?:\/\/|#|\/\*|\*|--)/.test(line);
        if (!isDecl) {
          if (isCommentLine && /@spec\s+[A-Za-z][A-Za-z0-9_-]{0,15}\b/i.test(line)) {
            const maxAhead = rel.toLowerCase().endsWith('.py') ? 24 : 12;
            let deferToFollowingDecl = false;
            let aheadSkipped = false;
            for (let fwd = 1; fwd <= maxAhead && i + fwd < lines.length; fwd++) {
              const nxt = lines[i + fwd]!;
              const nxtTrim = nxt.trim();
              if (!nxtTrim) break;
              const nxtJsChain =
                /^\s*(?:it|test)\s*$/.test(nxt) &&
                i + fwd + 1 < lines.length &&
                /^\s*\.\s*(?:only|concurrent|sequential|fails|skip|skipIf|each|for)\b/.test(
                  lines[i + fwd + 1]!
                );
              const nxtSkip =
                SKIP_DECL_REGEX.test(nxt) ||
                (nxtJsChain && SKIP_DECL_REGEX.test(`${nxtTrim}${lines[i + fwd + 1]!.trim()}`));
              if (nxtSkip) aheadSkipped = true;
              if (TEST_DECL_REGEX.test(nxt) || nxtSkip || nxtJsChain) {
                deferToFollowingDecl = true;
                break;
              }
              if (/^(?:\/\/|#|\/\*|\*|--|\[|@)/.test(nxtTrim)) continue;
              break;
            }
            if (deferToFollowingDecl) continue;

            const fallbackRe = /@spec\s+([A-Za-z][A-Za-z0-9_-]{0,15})\b/gi;
            let fm: RegExpExecArray | null;
            while ((fm = fallbackRe.exec(line)) !== null) {
              const tag = fm[1]!.toUpperCase();
              if (!/^[A-Z]+-?\d+$/.test(tag)) continue;
              seenAnyTag.add(tag);
              const nextSkipped = aheadSkipped;
              if (fromPriority && !nextSkipped) priorityMatchedFilesSet.add(rel);
              const existing = tagMap.get(tag);
              const shouldReplace =
                !existing ||
                (existing.skipped && !nextSkipped) ||
                (!existing.fromPriority && fromPriority && !nextSkipped);
              if (shouldReplace) {
                tagMap.set(tag, {
                  scenarioId: tag,
                  file: rel,
                  line: i + 1,
                  declaration: line.trim().slice(0, 100),
                  skipped: nextSkipped,
                  fromPriority
                });
              }
            }
          }
          continue;
        }

        // Inspect preceding comment/decorator lines:
        // - For Python `.py`, walk contiguous decorator stacks including multi-line `@decorator(\n  ...\n)` calls
        // - For other languages, inspect up to 2 preceding comment/attribute lines
        const isPythonFile = rel.toLowerCase().endsWith('.py');
        const precedingTags: string[] = [];
        let prevSkipped = false;
        if (isPythonFile) {
          let parenBalance = 0; // positive while walking backward inside a multi-line decorator `(...)` / `[...]`
          const maxPyLookback = 24;
          for (let back = 1; back <= maxPyLookback && i - back >= 0; back++) {
            const rawPrev = lines[i - back]!;
            const prev = rawPrev.trim();
            if (!prev) {
              if (parenBalance > 0) continue;
              break;
            }
            // Strip trailing `#` comment outside quotes when tracking decorator bracket balance
            let codePart = prev;
            let qCh: string | null = null;
            for (let ci = 0; ci < prev.length; ci++) {
              const c = prev[ci]!;
              if (qCh) {
                if (c === '\\') { ci++; continue; }
                if (c === qCh) qCh = null;
              } else if (c === '"' || c === "'") {
                qCh = c;
              } else if (c === '#') {
                codePart = prev.slice(0, ci).trim();
                break;
              }
            }
            if (parenBalance > 0) {
              if (SKIP_DECL_REGEX.test(prev)) prevSkipped = true;
              if (prev.startsWith('@') || prev.startsWith('#')) {
                precedingTags.push(...extractTags(prev));
              }
              for (let ci = codePart.length - 1; ci >= 0; ci--) {
                const c = codePart[ci]!;
                if (c === ')' || c === ']' || c === '}') parenBalance++;
                else if (c === '(' || c === '[' || c === '{') parenBalance = Math.max(0, parenBalance - 1);
              }
              if (parenBalance === 0 && !prev.startsWith('@')) {
                break;
              }
              continue;
            }
            if (prev.startsWith('#') || prev.startsWith('@')) {
              if (SKIP_DECL_REGEX.test(prev)) prevSkipped = true;
              precedingTags.push(...extractTags(prev));
              continue;
            }
            // End of a multi-line decorator call, e.g. `)` or `],)`
            if (/[)\]]$/.test(codePart)) {
              let delta = 0;
              for (let ci = codePart.length - 1; ci >= 0; ci--) {
                const c = codePart[ci]!;
                if (c === ')' || c === ']' || c === '}') delta++;
                else if (c === '(' || c === '[' || c === '{') delta--;
              }
              if (delta > 0) {
                parenBalance = delta;
                if (SKIP_DECL_REGEX.test(prev)) prevSkipped = true;
                continue;
              }
            }
            break;
          }
        } else {
          for (let back = 1; back <= 12 && i - back >= 0; back++) {
            const prev = lines[i - back]!.trim();
            if (!prev) break;
            if (SKIP_DECL_REGEX.test(prev)) prevSkipped = true;
            if (/^(?:\/\/|#|\/\*|\*|--|\[|@)/.test(prev)) {
              precedingTags.push(...extractTags(prev));
            } else {
              break;
            }
          }
          // Catch trailing skip attributes after #[test]/@Test/[Fact] (tracking multi-line []/() nesting)
          if (/^\s*(?:#\[\s*(?:[\w:]+::)?test\b|@\s*Test\b|\[\s*(?:Fact|Theory|Test|TestMethod)\b)/.test(line)) {
            const maxFwd = Math.min(lines.length - 1, i + 16);
            let attrDepth = 0;
            for (let fwd = i + 1; fwd <= maxFwd; fwd++) {
              const nxt = lines[fwd]!.trim();
              if (!nxt) { if (attrDepth > 0) continue; break; }
              if (SKIP_DECL_REGEX.test(nxt)) { prevSkipped = true; break; }
              if (attrDepth > 0 || /^(?:#\[|@|\[|\/\/|\/\*|\*)/.test(nxt)) {
                for (const ch of nxt) {
                  if (ch === '[' || ch === '(') attrDepth++;
                  else if (ch === ']' || ch === ')') attrDepth = Math.max(0, attrDepth - 1);
                }
                continue;
              }
              break;
            }
          }
        }
        const effectiveSkip = isSkip || prevSkipped;
        const pythonDocTags = isPythonFile
          ? extractPythonDocstringTags(lines, i, extractTags)
          : [];
        // Multi-line JS/TS parameterized test.each`...`('[S1] ...') / it\n.each([...])(\n  '[S1] ...') title lookahead
        const jsParamLookaheadTags: string[] = [];
        const isJsParamDecl =
          isJsMultilineChain ||
          /^\s*(?:it|test)(?:\s*\.\s*(?:only|concurrent|sequential|fails|skip|skipIf))*\s*\.\s*(?:each|for)\b/.test(line);
        if (isJsParamDecl) {
          const maxAhead = Math.min(lines.length - 1, i + 30);
          let sawTitleCallOpen = false;
          for (let fwd = i + 1; fwd <= maxAhead; fwd++) {
            const nxt = lines[fwd]!;
            if (/^\s*(?:it|test|describe)\b/.test(nxt)) break;
            if (sawTitleCallOpen) {
              if (/^\s*['"`]/.test(nxt)) {
                jsParamLookaheadTags.push(...extractTags(nxt));
                break;
              }
              if (nxt.trim()) break;
              continue;
            }
            if (/(?:`|\))\s*\(\s*['"`]/.test(nxt)) {
              jsParamLookaheadTags.push(...extractTags(nxt));
              break;
            }
            if (/(?:`|\))\s*\(\s*$/.test(nxt)) {
              sawTitleCallOpen = true;
            }
          }
        }
        const tags = [...extractTags(line), ...precedingTags, ...pythonDocTags, ...jsParamLookaheadTags];

        for (const tag of tags) {
          seenAnyTag.add(tag);
          if (fromPriority && !effectiveSkip) priorityMatchedFilesSet.add(rel);
          const existing = tagMap.get(tag);
          // Prefer priority-set non-skipped declarations over fallback or skipped declarations
          const shouldReplace =
            !existing ||
            (existing.skipped && !effectiveSkip) ||
            (!existing.fromPriority && fromPriority && !effectiveSkip);
          if (shouldReplace) {
            tagMap.set(tag, {
              scenarioId: tag,
              file: rel,
              line: i + 1,
              declaration: line.trim().slice(0, 100),
              skipped: effectiveSkip,
              fromPriority
            });
          }
        }
      }
    }
  };

  // Phase 1: Always scan ALL change-scoped priority test files first
  scanFileList(priorityFiles, true);
  // Phase 2: Fall back to remaining test files ONLY for unmapped scenarios (never writes fallback files to contractTests!)
  const hasUnresolvedPriority = explicitIds.some((id) => {
    const hit = tagMap.get(id);
    return !hit || hit.skipped;
  });
  if (hasUnresolvedPriority || explicitIds.length === 0) {
    scanFileList(fallbackFiles, false);
  }

  const explicitSet = new Set(explicitIds);
  const mapped: ScenarioTraceMatch[] = [];
  const unmappedIds: string[] = [];
  const skippedIds: string[] = [];

  for (const id of explicitIds) {
    const hit = tagMap.get(id);
    if (!hit) {
      unmappedIds.push(id);
    } else if (hit.skipped) {
      skippedIds.push(id);
      mapped.push(hit);
    } else {
      mapped.push(hit);
    }
  }

  const orphanTags = Array.from(seenAnyTag)
    .filter((tag) => explicitIds.length > 0 && !explicitSet.has(tag))
    .sort();

  const priorityMappedFiles = Array.from(
    new Set([
      ...mapped.filter((m) => !m.skipped && m.fromPriority).map((m) => m.file),
      ...Array.from(priorityMatchedFilesSet)
    ])
  ).sort();

  return {
    scenarios,
    explicitIds,
    mapped,
    unmappedIds,
    skippedIds,
    orphanTags,
    hasNegativeScenario,
    priorityMappedFiles
  };
}
