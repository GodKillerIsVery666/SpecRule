import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getChangeDir, toPosixPath } from './paths.js';
import { isProductionSourcePath, isTestSourcePath } from './review-planner.js';
import { parseDeltaSpec } from './spec-parser.js';
import { listDeltaSpecCapabilities } from './validator.js';

export interface ParsedScenarioTag {
  id: string | null;
  capability: string;
  requirement: string;
  name: string;
  isNegativeOrBoundary: boolean;
  file: string;
  line: number;
}

export interface ScenarioTraceMatch {
  scenarioId: string;
  file: string;
  line: number;
  declaration: string;
  skipped: boolean;
}

export interface TraceabilityReport {
  scenarios: ParsedScenarioTag[];
  explicitIds: string[];
  mapped: ScenarioTraceMatch[];
  unmappedIds: string[];
  skippedIds: string[];
  orphanTags: string[];
  hasNegativeScenario: boolean;
}

export interface DiffToTestAudit {
  changedProdFiles: string[];
  changedTestFiles: string[];
  exportedSymbols: string[];
  referencedExports: string[];
  unreferencedExports: string[];
  addedThrowOrGuardLines: number;
  addedNegativeAssertions: number;
  addedTestCases: number;
  deletedTestFiles: string[];
  shrunkTestFiles: Array<{ file: string; before: number; after: number }>;
  summaryLines: string[];
}

const NEGATIVE_BOUNDARY_REGEX =
  /\b(?:error|invalid|reject|rejects|throw|throws|fail|fails|failure|empty|null|undefined|negative|overflow|underflow|unclosed|malformed|illegal|forbidden|unauthorized|conflict|duplicate|timeout|crash|race|concurrent|exceed|exceeds|missing|boundary|edge|zero|nan|infinity|idor|leak|redact|tamper|deny|denied|block|blocked|rollback|corrupt)\b|(?:非法|无效|错误|异常|拒绝|抛出|失败|空串|空值|负数|越界|边界|未闭合|并发|冲突|重复|越权|崩溃|脱敏|超额|回滚|伪造|拦截|阻断|畸形)/i;

const EXPLICIT_SCENARIO_ID_REGEX = /\[([A-Za-z][A-Za-z0-9_-]{0,15})(?::[a-z]+)?\]/;

const TEST_DECL_REGEX =
  /^\s*(?:(?:it|test|describe)(?:\.(?:only|each))?\s*\(|(?:async\s+)?def\s+test_[a-zA-Z0-9_]+\s*\(|func\s+Test[a-zA-Z0-9_]+\s*\(|t\.Run\s*\(|#\[(?:[\w:]+::)?test(?:\([^)]*\))?\]|(?:TEST|TEST_F|TEST_P|TYPED_TEST|TEST_CASE|SCENARIO|START_TEST)\s*\(|void\s+test_[a-zA-Z0-9_]+\s*\(|\[(?:Fact|Theory|Test|TestMethod)(?:\([^)]*\))?\]|@Test(?:\([^)]*\))?)/;

const SKIP_DECL_REGEX =
  /(?:\b(?:it|test|describe)\.skip\s*\(|\b(?:xit|xtest|xdescribe)\s*\(|@pytest\.mark\.skip|@unittest\.skip|\bt\.Skip\s*\(|#\[ignore\]|\bDISABLED_[a-zA-Z0-9_]+|\[(?:Fact|Theory)\s*\([^)]*Skip\s*=|\[Ignore\b|@Disabled\b|@Ignore\b)/;

const NEGATIVE_ASSERT_REGEX =
  /(?:\.toThrow\b|\.rejects\b|assert\.throws\b|assert\.rejects\b|pytest\.raises\b|assertRaises\b|#\[should_panic\]|expect\s*\([^)]*\)\.toBeNull\b|expect\s*\([^)]*\)\.toBe\(false\)|err\s*!=\s*nil|(?:EXPECT|ASSERT)_(?:ANY_)?THROW\b|REQUIRE_THROWS\b|Assert\.Throws\w*\b|Assertions\.assertThrows\b|RangeError|SyntaxError|TypeError|Error\b)/i;

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  'specrule'
]);

export function extractScenarioIdFromHeading(name: string): string | null {
  const m = name.match(EXPLICIT_SCENARIO_ID_REGEX);
  return m ? m[1]!.toUpperCase() : null;
}

export function extractScenarioIdsFromMarkdown(markdown: string): string[] {
  const ids = new Set<string>();
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    if (!/^####\s+(?:Scenario|场景)\b/i.test(line)) continue;
    const id = extractScenarioIdFromHeading(line);
    if (id) ids.add(id);
  }
  return Array.from(ids);
}

export function isNegativeOrBoundaryScenario(name: string, body: string): boolean {
  if (/\[[A-Za-z][A-Za-z0-9_-]{0,15}:(?:edge|error|negative|security|boundary)\]/i.test(name)) {
    return true;
  }
  return NEGATIVE_BOUNDARY_REGEX.test(`${name}\n${body}`);
}

/**
 * Extracts explicit `### Invariant:` / `### 不变量:` lines from any SpecRule spec markdown
 * (ignoring HTML placeholder comments).
 */
export function extractInvariantsFromMarkdown(markdown: string): string[] {
  const withoutComments = markdown.replace(/<!--[\s\S]*?-->/g, '');
  const lines = withoutComments.replace(/\r\n/g, '\n').split('\n');
  const invariants: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^###\s+(?:Invariant|不变量)\s*[:：]?\s*(.*)$/i);
    if (!m) continue;
    const inlineTitle = m[1]!.trim();
    // Collect first non-empty body line if present
    let detail = '';
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j]!.trim();
      if (/^#{1,4}\s+/.test(next)) break;
      if (next) {
        detail = next.replace(/^[-*]\s+/, '');
        break;
      }
    }
    const combined =
      inlineTitle && detail && !detail.includes(inlineTitle)
        ? `${inlineTitle}: ${detail}`
        : inlineTitle || detail;
    if (combined) invariants.push(combined);
  }
  return invariants;
}

/**
 * Parses scenarios across a change's delta specs (full mode) or micro `spec.md` (quick mode).
 */
export function collectChangeScenarios(
  projectRoot: string,
  changeId: string
): ParsedScenarioTag[] {
  const changeDir = getChangeDir(projectRoot, changeId);
  const scenarios: ParsedScenarioTag[] = [];

  // 1. Full-mode delta specs under specs/<cap>/spec.md
  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
    const rel = toPosixPath(path.relative(projectRoot, specPath));
    const parsed = parseDeltaSpec(fs.readFileSync(specPath, 'utf8'));
    for (const req of [...parsed.added, ...parsed.modified]) {
      for (const sc of req.scenarios) {
        scenarios.push({
          id: extractScenarioIdFromHeading(sc.name),
          capability: cap,
          requirement: req.name,
          name: sc.name,
          isNegativeOrBoundary: isNegativeOrBoundaryScenario(sc.name, sc.body),
          file: rel,
          line: sc.line
        });
      }
    }
  }

  // 2. Quick-mode micro spec.md directly in changeDir
  const microSpecPath = path.join(changeDir, 'spec.md');
  if (scenarios.length === 0 && fs.existsSync(microSpecPath)) {
    const rel = toPosixPath(path.relative(projectRoot, microSpecPath));
    const lines = fs.readFileSync(microSpecPath, 'utf8').replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i]!.match(/^####\s+(?:Scenario|场景)\s*[:：]?\s*(.+)$/i);
      if (!m) continue;
      const name = m[1]!.trim();
      const bodyLines: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (/^#{1,4}\s+/.test(lines[j]!)) break;
        bodyLines.push(lines[j]!);
      }
      const body = bodyLines.join('\n');
      scenarios.push({
        id: extractScenarioIdFromHeading(name),
        capability: changeId,
        requirement: 'Quick Micro-Spec',
        name,
        isNegativeOrBoundary: isNegativeOrBoundaryScenario(name, body),
        file: rel,
        line: i + 1
      });
    }
  }

  return scenarios;
}

function listAllTestFiles(projectRoot: string): string[] {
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

/**
 * 2A Cross-language millisecond source scan for explicit `[S1]` / `@spec S1` scenario traceability.
 * Strictly requires tags to appear on a test declaration line or the comment line immediately above it,
 * and rejects `.skip` / `xit` / `t.Skip` declarations.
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

  const testFiles = listAllTestFiles(projectRoot);
  const tagMap = new Map<string, ScenarioTraceMatch>();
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

  for (const rel of testFiles) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    let lines: string[];
    try {
      lines = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').split('\n');
    } catch {
      continue;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const isSkip = SKIP_DECL_REGEX.test(line);
      const isDecl = TEST_DECL_REGEX.test(line) || isSkip;

      // Universal fallback: explicit `@spec <ID>` on ANY comment line inside a recognized test file
      // works across all languages (including Lua, Zig, Swift, Ruby, PHP, etc.) without false blocking.
      const isCommentLine = /^\s*(?:\/\/|#|\/\*|\*|--)/.test(line);
      if (!isDecl) {
        if (isCommentLine && /@spec\s+[A-Za-z][A-Za-z0-9_-]{0,15}\b/i.test(line)) {
          const fallbackRe = /@spec\s+([A-Za-z][A-Za-z0-9_-]{0,15})\b/gi;
          let fm: RegExpExecArray | null;
          while ((fm = fallbackRe.exec(line)) !== null) {
            const tag = fm[1]!.toUpperCase();
            if (!/^[A-Z]+-?\d+$/.test(tag)) continue;
            seenAnyTag.add(tag);
            const nextLine = lines[i + 1] ?? '';
            const nextSkipped = SKIP_DECL_REGEX.test(nextLine);
            const existing = tagMap.get(tag);
            if (!existing || (existing.skipped && !nextSkipped)) {
              tagMap.set(tag, {
                scenarioId: tag,
                file: rel,
                line: i + 1,
                declaration: line.trim().slice(0, 100),
                skipped: nextSkipped
              });
            }
          }
        }
        continue;
      }

      // Inspect up to 2 preceding comment/attribute lines (covers C# `// [S1]\n[Fact]`, Java `@Test`, Rust `#[tokio::test]`)
      const precedingTags: string[] = [];
      let prevSkipped = false;
      for (let back = 1; back <= 2 && i - back >= 0; back++) {
        const prev = lines[i - back]!.trim();
        if (!prev) break;
        if (SKIP_DECL_REGEX.test(prev)) prevSkipped = true;
        if (/^(?:\/\/|#|\/\*|\*|--|\[|@)/.test(prev)) {
          precedingTags.push(...extractTags(prev));
        } else {
          break;
        }
      }
      const effectiveSkip = isSkip || prevSkipped;
      const tags = [...extractTags(line), ...precedingTags];

      for (const tag of tags) {
        seenAnyTag.add(tag);
        const existing = tagMap.get(tag);
        // Prefer an unskipped declaration over a skipped one
        if (!existing || (existing.skipped && !effectiveSkip)) {
          tagMap.set(tag, {
            scenarioId: tag,
            file: rel,
            line: i + 1,
            declaration: line.trim().slice(0, 100),
            skipped: effectiveSkip
          });
        }
      }
    }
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

  return {
    scenarios,
    explicitIds,
    mapped,
    unmappedIds,
    skippedIds,
    orphanTags,
    hasNegativeScenario
  };
}

function countTestCases(content: string): number {
  const m = content.match(
    /(?:^|[^\w.])(?:it|test)(?:\.(?:only|each))?\s*\(|\bdef\s+test_[a-zA-Z0-9_]+\s*\(|\bfunc\s+Test[a-zA-Z0-9_]+\s*\(|#\[test\]/gm
  );
  return m ? m.length : 0;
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
export function computeDiffToTestAudit(projectRoot: string): DiffToTestAudit {
  const changedProdFiles: string[] = [];
  const changedTestFiles: string[] = [];
  const deletedTestFiles: string[] = [];
  const shrunkTestFiles: Array<{ file: string; before: number; after: number }> = [];

  let addedProdText = '';
  let addedTestText = '';
  let addedTestCases = 0;

  let isGit = false;
  let hasHead = false;
  try {
    isGit =
      execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim() === 'true';
    if (isGit) {
      try {
        execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
          cwd: projectRoot,
          stdio: ['ignore', 'ignore', 'ignore']
        });
        hasHead = true;
      } catch {
        hasHead = false;
      }
    }
  } catch {
    isGit = false;
  }

  if (isGit) {
    try {
      const statusRaw = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'],
        { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const line of statusRaw.split(/\r?\n/)) {
        if (line.length < 4) continue;
        const xy = line.slice(0, 2);
        let rel = line.slice(3).trim();
        const arrow = rel.indexOf(' -> ');
        if (arrow !== -1) rel = rel.slice(arrow + 4).trim();
        rel = toPosixPath(rel);
        const abs = path.join(projectRoot, ...rel.split('/'));
        if (isTestSourcePath(rel)) {
          if (xy.includes('D') || !fs.existsSync(abs)) {
            deletedTestFiles.push(rel);
          } else {
            changedTestFiles.push(rel);
          }
        } else if (isProductionSourcePath(rel) && fs.existsSync(abs)) {
          changedProdFiles.push(rel);
        }
      }
    } catch {
      // Ignore
    }

    // Check shrunk test files vs HEAD
    if (hasHead) {
      for (const rel of changedTestFiles) {
        try {
          const headContent = execFileSync('git', ['show', `HEAD:${rel}`], {
            cwd: projectRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore']
          });
          const curContent = fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8');
          const before = countTestCases(headContent);
          const after = countTestCases(curContent);
          if (after < before) {
            shrunkTestFiles.push({ file: rel, before, after });
          } else {
            addedTestCases += Math.max(0, after - before);
          }
        } catch {
          // Newly added test file (not in HEAD)
          try {
            const curContent = fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8');
            addedTestCases += countTestCases(curContent);
          } catch {}
        }
      }
    }

    // Collect added lines from git diff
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
      for (const line of rawDiff.split(/\r?\n/)) {
        if (line.startsWith('+++ b/')) {
          currentFile = toPosixPath(line.slice(6).trim());
        } else if (line.startsWith('+') && !line.startsWith('+++') && currentFile) {
          const content = line.slice(1);
          if (isProductionSourcePath(currentFile)) addedProdText += `${content}\n`;
          else if (isTestSourcePath(currentFile)) addedTestText += `${content}\n`;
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
        if (isProductionSourcePath(rel)) addedProdText += `${text}\n`;
        else if (isTestSourcePath(rel)) addedTestText += `${text}\n`;
      }
    } catch {}
  }

  // Fallback for non-git or already-committed test text scanning
  const allTests = listAllTestFiles(projectRoot);
  let allTestCorpus = addedTestText;
  for (const rel of allTests) {
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const stat = fs.statSync(abs);
      if (stat.isFile() && stat.size <= 256 * 1024) {
        allTestCorpus += `\n${fs.readFileSync(abs, 'utf8')}`;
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

  const negSource = addedTestText.trim() ? addedTestText : allTestCorpus;
  const negMatches = negSource.match(new RegExp(NEGATIVE_ASSERT_REGEX.source, 'gi'));
  const addedNegativeAssertions = negMatches ? negMatches.length : 0;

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
