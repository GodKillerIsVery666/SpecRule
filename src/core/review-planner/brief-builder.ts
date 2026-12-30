import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import {
  resolveGitProjectContext,
  resolveMergedCommitDirectGaps,
  resolveValidMergedCommits,
  resolveVerifiedBaselineDiffRange,
  toProjectRelPath
} from '../git-commits.js';
import { getChangeDir, toPosixPath } from '../paths.js';
import { validateChangeContractDirectives } from '../spec-index/contract-directives.js';
import { parseDeltaSpec } from '../spec-parser.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from '../validator.js';
import { computeReviewPlanWithPaths } from './plan-engine.js';
import { isProductionSourcePath } from './risk-rules.js';
import type { ReviewBrief, WorkspaceDiffSnapshot } from './types.js';
import { countFileLines } from './workspace-diff.js';

interface ProductionFileDiff {
  file: string;
  lines: string[];
}

function collectGitDiffSummary(
  projectRoot: string,
  options: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
    gitCtx?: ReturnType<typeof resolveGitProjectContext>;
    baseline?: ReturnType<typeof resolveVerifiedBaselineDiffRange>;
    hasTrackedDiff?: boolean;
  } = {}
): {
  statLines: string[];
  prodDiffs: ProductionFileDiff[];
} {
  const statLines: string[] = [];
  const prodDiffs: ProductionFileDiff[] = [];

  const gitCtx = options.gitCtx ?? resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit || options.hasTrackedDiff === false) return { statLines, prodDiffs };
  const hasHead = gitCtx.hasHead;

  const hasMergedCommits = Boolean(options.mergedCommits && options.mergedCommits.length > 0);
  const baseline = options.baseline ?? resolveVerifiedBaselineDiffRange(projectRoot, options.changeId, {
    baseSha: options.baseSha, baseTree: options.baseTree, hasMergedCommits, gitCtx
  });
  const validMergedCommits = resolveValidMergedCommits(projectRoot, options.mergedCommits);
  const directGaps = resolveMergedCommitDirectGaps(projectRoot, baseline, validMergedCommits);
  const directBoundaryRanges: string[][] = [
    ...(directGaps.preMergeDiffArgs ? [directGaps.preMergeDiffArgs] : []),
    ...(directGaps.postMergeDiffArgs ? [directGaps.postMergeDiffArgs] : [])
  ];

  // Build zero-truncation Tracked Diff Stat strictly from `git diff --numstat --no-renames --no-ext-diff --no-textconv -z`
  // so ultra-deep Monorepo `specrule/` paths are ALWAYS filtered cleanly without ever excluding user `docs/spec.md`.
  // Note: `--no-renames` represents renames as delete + add entries for unambiguous literal path reporting.
  const MAX_RENDERED_STAT_FILES = 40;
  const pushNumstatZLines = (raw: string, prefixTag = '') => {
    const rows: Array<{ displayPath: string; added: number; deleted: number; binary: boolean }> = [];
    for (const record of raw.split('\0')) {
      if (!record) continue;
      const t1 = record.indexOf('\t');
      if (t1 === -1) continue;
      const t2 = record.indexOf('\t', t1 + 1);
      if (t2 === -1) continue;
      const addedStr = record.slice(0, t1);
      const deletedStr = record.slice(t1 + 1, t2);
      const filePart = record.slice(t2 + 1);
      if (!filePart) continue;
      const rawPosix = toPosixPath(filePart).replace(/\\/g, '/');
      if (/(?:^|\/)specrule\//i.test(rawPosix)) continue;
      const displayPath = toProjectRelPath(rawPosix, gitCtx.relPrefix) ?? rawPosix;
      const binary = addedStr === '-' && deletedStr === '-';
      rows.push({
        displayPath,
        added: binary ? 0 : Number(addedStr) || 0,
        deleted: binary ? 0 : Number(deletedStr) || 0,
        binary
      });
    }
    if (rows.length === 0) return;
    const tagPrefix = prefixTag ? `${prefixTag} ` : '';
    let totalAdded = 0;
    let totalDeleted = 0;
    for (const r of rows) {
      totalAdded += r.added;
      totalDeleted += r.deleted;
    }
    const visible = rows.slice(0, MAX_RENDERED_STAT_FILES);
    for (const r of visible) {
      const delta = r.binary ? 'Bin' : `+${r.added} -${r.deleted}`;
      statLines.push(`${tagPrefix}${r.displayPath} | ${delta}`);
    }
    if (rows.length > MAX_RENDERED_STAT_FILES) {
      statLines.push(`${tagPrefix}... (+${rows.length - MAX_RENDERED_STAT_FILES} more file(s))`);
    }
    statLines.push(
      `${tagPrefix}${rows.length} file(s) changed, +${totalAdded} -${totalDeleted}`
    );
  };

  try {
    const statArgs = hasHead
      ? ['-c', 'core.quotepath=false', 'diff', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', 'HEAD']
      : ['-c', 'core.quotepath=false', 'diff', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', '-z'];
    const rawStat = execFileSync('git', statArgs, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 5 * 1024 * 1024
    });
    pushNumstatZLines(rawStat);
    if (!hasHead) {
      const cachedStat = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '--cached', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', '-z'],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 5 * 1024 * 1024
        }
      );
      pushNumstatZLines(cachedStat, '[staged]');
    }
    if (validMergedCommits.length > 0) {
      for (const mc of validMergedCommits) {
        const mergedStat = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--numstat',
            '--no-renames',
            '--no-ext-diff',
            '--no-textconv',
            '-z',
            `${mc.baseSha}..${mc.mergeSha}`
          ],
          {
            cwd: projectRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 5 * 1024 * 1024
          }
        );
        const tag = mc.slice ? `[merged:${mc.slice}]` : '[merged]';
        pushNumstatZLines(mergedStat, tag);
      }
      for (const rng of directBoundaryRanges) {
        const postStat = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--numstat',
            '--no-renames',
            '--no-ext-diff',
            '--no-textconv',
            '-z',
            ...rng
          ],
          {
            cwd: projectRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 5 * 1024 * 1024
          }
        );
        pushNumstatZLines(postStat, '[committed]');
      }
    } else if (baseline.diffArgs) {
      const baseStat = execFileSync(
        'git',
        [
          '-c',
          'core.quotepath=false',
          'diff',
          '--numstat',
          '--no-renames',
          '--no-ext-diff',
          '--no-textconv',
          '-z',
          ...baseline.diffArgs
        ],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 5 * 1024 * 1024
        }
      );
      pushNumstatZLines(baseStat, '[committed]');
    }
  } catch {
    // Ignore git diff stat error
  }

  try {
    const diffArgSets: string[][] = hasHead
      ? [['-c', 'core.quotepath=false', 'diff', '-U3', 'HEAD']]
      : [
          ['-c', 'core.quotepath=false', 'diff', '-U3'],
          ['-c', 'core.quotepath=false', 'diff', '--cached', '-U3']
        ];
    if (validMergedCommits.length > 0) {
      for (const mc of validMergedCommits) {
        diffArgSets.push(['-c', 'core.quotepath=false', 'diff', '-U3', `${mc.baseSha}..${mc.mergeSha}`]);
      }
      for (const rng of directBoundaryRanges) {
        diffArgSets.push(['-c', 'core.quotepath=false', 'diff', '-U3', ...rng]);
      }
    } else if (baseline.diffArgs) {
      diffArgSets.push(['-c', 'core.quotepath=false', 'diff', '-U3', ...baseline.diffArgs]);
    }

    const diffMap = new Map<string, string[]>();

    for (const diffArgs of diffArgSets) {
      const rawDiff = execFileSync('git', diffArgs, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      });

      let currentFile: string | null = null;
      let capturing = false;
      let inHeader = false;

      for (const line of rawDiff.split(/\r?\n/)) {
        if (line.startsWith('diff --git ')) {
          currentFile = null;
          capturing = false;
          inHeader = true;
        } else if (inHeader && line.startsWith('+++ b/')) {
          const rawCandidate = toPosixPath(line.slice(6).replace(/\t$/, '').trim());
          const candidate = toProjectRelPath(rawCandidate, gitCtx.relPrefix) ?? rawCandidate;
          if (isProductionSourcePath(candidate)) {
            currentFile = candidate;
            capturing = true;
            if (!diffMap.has(currentFile)) {
              diffMap.set(currentFile, []);
            }
          } else {
            currentFile = null;
            capturing = false;
          }
        } else if (inHeader && line.startsWith('+++ /dev/null')) {
          currentFile = null;
          capturing = false;
        } else if (line.startsWith('@@ ')) {
          inHeader = false;
          if (capturing && currentFile) {
            diffMap.get(currentFile)!.push(line);
          }
        } else if (!inHeader && capturing && currentFile) {
          if (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) {
            diffMap.get(currentFile)!.push(line);
          }
        }
      }
    }

    for (const [file, lines] of diffMap.entries()) {
      if (lines.length > 0) {
        prodDiffs.push({ file, lines });
      }
    }
  } catch {
    // Ignore git diff error
  }

  return { statLines, prodDiffs };
}

function collectDeltaSpecOutline(changeDir: string): string[] {
  const outline: string[] = [];
  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
    if (!fs.existsSync(specPath)) continue;
    const parsed = parseDeltaSpec(fs.readFileSync(specPath, 'utf8'));
    outline.push(`  [${cap}]`);
    for (const req of parsed.added) {
      const scNames = req.scenarios.map((s) => s.name).join('; ');
      outline.push(`    + ADDED: ${req.name} (${req.scenarios.length} scenario(s)${scNames ? `: ${scNames}` : ''})`);
    }
    for (const req of parsed.modified) {
      const scNames = req.scenarios.map((s) => s.name).join('; ');
      outline.push(`    ~ MODIFIED: ${req.name} (${req.scenarios.length} scenario(s)${scNames ? `: ${scNames}` : ''})`);
    }
    for (const req of parsed.removed) {
      outline.push(`    - REMOVED: ${req.name}`);
    }
    for (const ren of parsed.renamed) {
      outline.push(`    > RENAMED: ${ren.from} -> ${ren.to}`);
    }
    for (const rmInv of parsed.removedInvariants ?? []) {
      outline.push(`    - REMOVED INVARIANT: ${rmInv.target} (reason: ${rmInv.reason})`);
    }
  }
  return outline;
}

export interface BuildReviewBriefOptions {
  extraContextLines?: string[];
  pythonHasPytestOverride?: boolean;
}

let cachedPytestAvailable: boolean | null = null;

export function isHostPytestAvailable(): boolean {
  if (cachedPytestAvailable !== null) return cachedPytestAvailable;
  const bins = process.platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python'];
  for (const bin of bins) {
    try {
      const res = spawnSync(bin, ['-m', 'pytest', '--version'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 4_000
      });
      if (!res.error && res.status === 0) {
        cachedPytestAvailable = true;
        return true;
      }
    } catch {
      // Try next python binary
    }
  }
  cachedPytestAvailable = false;
  return false;
}

export const PYTHON_NO_PYTEST_PROBE_HINT =
  'Python Probe Note: pytest not installed on host; write unittest.TestCase subclasses in .probes/__sr_probe_*.py (bare def test_* functions fail unittest discovery with exit 5).';

/**
 * Builds a bounded single-packet review brief (`<= maxLines`, default 250) combining the
 * deterministic review plan, delta spec outline, untracked files with line counts, tracked
 * diff stats, and inline `-U3` production diffs / short untracked production files (prioritizing
 * production code and explicitly listing any truncated files as MUST read directly).
 */
export function buildReviewBrief(
  projectRoot: string,
  changeId: string,
  maxLines = 250,
  extraContextOrOptions: string[] | BuildReviewBriefOptions = []
): ReviewBrief {
  const extraContextLines = Array.isArray(extraContextOrOptions)
    ? extraContextOrOptions
    : (extraContextOrOptions.extraContextLines ?? []);
  const pythonHasPytestOverride = Array.isArray(extraContextOrOptions)
    ? undefined
    : extraContextOrOptions.pythonHasPytestOverride;
  const limit = Math.max(20, maxLines);
  const { plan, untrackedAbsPathByRel, gitCtx, baseline, hasTrackedDiff } = computeReviewPlanWithPaths(projectRoot, changeId);
  const changeDir = getChangeDir(projectRoot, changeId);
  const meta = readChangeMetadata(changeDir, changeId);
  const { statLines, prodDiffs } = collectGitDiffSummary(projectRoot, {
    changeId, baseSha: meta.baseSha, baseTree: meta.baseTree, mergedCommits: meta.mergedCommits, gitCtx, baseline, hasTrackedDiff
  });
  const deltaOutline = collectDeltaSpecOutline(changeDir);
  const truncatedFilesSet = new Set<string>();

  const autoSignalLines: string[] = [...extraContextLines];
  if (meta.escalatedFromQuick) {
    autoSignalLines.push(
      `Escalated from quick -> full${meta.escalatedFromQuickAt ? ` (${meta.escalatedFromQuickAt})` : ''}`
    );
  }
  if (meta.redEvidence?.allowNoRedReason?.trim()) {
    const alreadyHasWaiverLine = autoSignalLines.some((l) => /WAIVED/i.test(l));
    if (!alreadyHasWaiverLine) {
      autoSignalLines.push(
        `TDD RED Receipt: WAIVED (${meta.redEvidence.allowNoRedReason.trim()})`
      );
    }
  }
  try {
    const audited = validateChangeContractDirectives(projectRoot, changeId);
    for (const m of audited.migrations) {
      autoSignalLines.push(
        `Contract Migration [${m.capability}]: ${m.from} -> ${m.to} (${m.oldBaselineCount} -> ${m.newTestCount} test(s)${m.hasRemovedRequirements ? ', REMOVED authorized' : ', MODIFIED count preserved'})`
      );
    }
    for (const r of audited.retirements) {
      autoSignalLines.push(
        `Contract Retirement [${r.capability}]: ${r.file} (was ${r.oldBaselineCount} test(s); reason: ${r.reason})`
      );
    }
  } catch {
    // Non-fatal in review brief
  }

  const hasPythonProd = plan.productionFiles.some((f) => f.toLowerCase().endsWith('.py'));
  if (hasPythonProd) {
    const hasPytest =
      pythonHasPytestOverride !== undefined ? pythonHasPytestOverride : isHostPytestAvailable();
    if (!hasPytest) {
      autoSignalLines.push(PYTHON_NO_PYTEST_PROBE_HINT);
    }
  }
  if (plan.computedTier !== 'light') {
    autoSignalLines.push(
      'Seams & TDD Anti-Patterns Check: Verify tests assert observable behavior across clean seams (flag over-mocking, private-detail coupling, tautologies, or oracle mirroring).'
    );
  }

  const rawLines: string[] = [
    `=== SpecRule Review Brief — ${changeId} ===`,
    `Tier: ${plan.computedTier.toUpperCase()} | Mode: ${plan.mode} | Execution: ${plan.recommendedExecution} | Output Budget: <=${plan.outputBudgetLines} lines`,
    `Floors: risk=${plan.riskFloor} | size=${plan.sizeFloor} (${plan.productionFiles.length} prod file(s), ${plan.changedProductionLines} line(s), ${plan.scenarioCount} scenario(s))`
  ];

  if (plan.tierReasons.length > 0) {
    rawLines.push('Tier Reasons:');
    for (const r of plan.tierReasons) {
      rawLines.push(`  - ${r}`);
    }
  }

  for (const w of plan.quickScopeWarnings) {
    rawLines.push(`! ${w}`);
  }

  if (plan.failureClassChecklist.length > 0) {
    rawLines.push(`Required Failure-Class Checks (${plan.behaviorDomains.join(', ')}):`);
    for (const fc of plan.failureClassChecklist.slice(0, 8)) {
      rawLines.push(`  - ${fc}`);
    }
  }

  if (autoSignalLines.length > 0) {
    rawLines.push('Quality & Living-Spec Signals:');
    for (const cl of autoSignalLines.slice(0, 22)) {
      rawLines.push(`  ${cl}`);
    }
  }

  if (deltaOutline.length > 0) {
    rawLines.push('Delta Spec Outline:');
    rawLines.push(...deltaOutline);
  }

  if (plan.untrackedFiles.length > 0) {
    rawLines.push('Untracked Files (NOT in git diff — MUST inspect directly):');
    for (const rel of plan.untrackedFiles) {
      const abs = untrackedAbsPathByRel.get(rel) ?? path.join(projectRoot, ...rel.split('/'));
      const lineCount = countFileLines(abs);
      const tag = isProductionSourcePath(rel) ? 'prod' : 'non-prod';
      rawLines.push(`  - ${rel} (${lineCount} lines, ${tag})`);
    }
  }

  if (statLines.length > 0) {
    rawLines.push('Tracked Diff Stat:');
    for (const s of statLines) {
      rawLines.push(`  ${s}`);
    }
  }

  // Reserve room for inline production diffs & short untracked production files within budget
  const reserveFooterLines = 4;
  const maxPerTrackedFile = 80;
  const maxPerUntrackedFile = 60;

  if (prodDiffs.length > 0) {
    rawLines.push('Production Diff (-U3 inline):');
    for (const entry of prodDiffs) {
      const remaining = limit - rawLines.length - reserveFooterLines;
      if (remaining < 4) {
        truncatedFilesSet.add(entry.file);
        rawLines.push(`  [${entry.file}] (omitted due to line budget — MUST read directly)`);
        continue;
      }
      rawLines.push(`  [${entry.file}]`);
      const allowed = Math.min(maxPerTrackedFile, Math.max(0, remaining - 2));
      if (entry.lines.length <= allowed) {
        for (const dl of entry.lines) {
          rawLines.push(`    ${dl}`);
        }
      } else {
        truncatedFilesSet.add(entry.file);
        for (const dl of entry.lines.slice(0, allowed)) {
          rawLines.push(`    ${dl}`);
        }
        rawLines.push(
          `    ... (${entry.lines.length - allowed} more diff lines truncated — MUST read ${entry.file} directly)`
        );
      }
    }
  }

  if (plan.untrackedProductionFiles.length > 0) {
    rawLines.push('Untracked Production Files (inline preview):');
    for (const rel of plan.untrackedProductionFiles) {
      const abs = untrackedAbsPathByRel.get(rel) ?? path.join(projectRoot, ...rel.split('/'));
      let contentLines: string[] = [];
      try {
        contentLines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
      } catch {
        truncatedFilesSet.add(rel);
        rawLines.push(`  [${rel}] (unreadable — MUST read directly)`);
        continue;
      }
      const remaining = limit - rawLines.length - reserveFooterLines;
      if (remaining < 4) {
        truncatedFilesSet.add(rel);
        rawLines.push(`  [${rel}] (${contentLines.length} lines omitted — MUST read directly)`);
        continue;
      }
      rawLines.push(`  [${rel}] (${contentLines.length} lines)`);
      const allowed = Math.min(maxPerUntrackedFile, Math.max(0, remaining - 2));
      if (contentLines.length <= allowed) {
        for (let i = 0; i < contentLines.length; i++) {
          rawLines.push(`    L${i + 1}: ${contentLines[i]}`);
        }
      } else {
        truncatedFilesSet.add(rel);
        for (let i = 0; i < allowed; i++) {
          rawLines.push(`    L${i + 1}: ${contentLines[i]}`);
        }
        rawLines.push(
          `    ... (${contentLines.length - allowed} more lines truncated — MUST read ${rel} directly)`
        );
      }
    }
  }

  const truncatedFiles = Array.from(truncatedFilesSet).sort();
  if (truncatedFiles.length > 0) {
    rawLines.push(
      `Truncated/Omitted Files (MUST read directly in 1 parallel batch): ${truncatedFiles.join(', ')}`
    );
  }
  rawLines.push(`Rule: ${plan.noTestRerunDirective}`);

  const totalLines = rawLines.length;
  const budgetOverflow = totalLines > limit;
  const boundedLines = budgetOverflow
    ? [
        ...rawLines.slice(0, limit - 1),
        `... [truncated: showing ${limit - 1}/${totalLines} lines; MUST read listed files directly]`
      ]
    : rawLines;

  return {
    changeId,
    plan,
    maxLines: limit,
    totalLines,
    truncated: budgetOverflow || truncatedFiles.length > 0,
    truncatedFiles,
    lines: boundedLines,
    text: boundedLines.join('\n')
  };
}

export const REVIEW_BRIEF_FILE = '.review-brief.md';

/**
 * Generates and atomically writes `specrule/changes/<changeId>/.review-brief.md`
 * (excluded from workspace codeFingerprint & artifactsFingerprint) so reviewers
 * and blind subagents can read it directly without burning an extra CLI round-trip.
 */
export function writeReviewBriefFile(
  projectRoot: string,
  changeId: string,
  options: { maxLines?: number; extraContextLines?: string[] } = {}
): { brief: ReviewBrief; briefPath: string } {
  const brief = buildReviewBrief(
    projectRoot,
    changeId,
    options.maxLines ?? 250,
    options.extraContextLines ?? []
  );
  const briefPath = path.join(getChangeDir(projectRoot, changeId), REVIEW_BRIEF_FILE);
  writeFileAtomically(briefPath, `${brief.text}\n`);
  return { brief, briefPath };
}
