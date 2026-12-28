import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../../types.js';
import { SpecRuleError } from '../errors.js';
import {
  inspectMergedCommits,
  resolveGitProjectContext,
  resolveMergedCommitDirectGaps,
  resolveValidMergedCommits,
  resolveVerifiedBaselineDiffRange,
  toProjectRelPath
} from '../git-commits.js';
import { getChangeDir, toPosixPath } from '../paths.js';
import { readChangeMetadata } from '../validator.js';
import {
  hasLinearSqlRisk,
  isProductionSourcePath,
  STRICT_CONTENT_REGEX,
  STRICT_NATIVE_CONTENT_REGEX,
  stripCommentsForRiskScan
} from './risk-rules.js';
import type { WorkspaceDiffSnapshot } from './types.js';

export function countFileLines(absPath: string): number {
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size === 0) return 0;
    if (stat.size > 2 * 1024 * 1024) return 500; // cap very large generated files
    const text = fs.readFileSync(absPath, 'utf8');
    return text.split(/\r?\n/).length;
  } catch {
    return 0;
  }
}

export function parseAddedLinesFromUnifiedDiff(
  raw: string,
  target: Map<string, string>,
  relPrefix = ''
): void {
  let currentFile: string | null = null;
  let inHeader = false;
  let bucket: string[] = [];
  const flush = () => {
    if (currentFile && bucket.length > 0) {
      const prev = target.get(currentFile);
      target.set(currentFile, prev ? `${prev}\n${bucket.join('\n')}` : bucket.join('\n'));
    }
    bucket = [];
  };

  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      flush();
      currentFile = null;
      inHeader = true;
    } else if (inHeader && line.startsWith('+++ b/')) {
      flush();
      const rawPosix = toPosixPath(line.slice(6).replace(/\t$/, '').trim());
      currentFile = toProjectRelPath(rawPosix, relPrefix) ?? rawPosix;
    } else if (inHeader && line.startsWith('+++ /dev/null')) {
      flush();
      currentFile = null;
    } else if (line.startsWith('@@ ')) {
      inHeader = false;
    } else if (!inHeader && currentFile && line.startsWith('+')) {
      bucket.push(line.slice(1));
    }
  }
  flush();
}

export function readAddedDiffLinesByFile(
  projectRoot: string,
  hasHead: boolean,
  validMergedCommits: readonly MergedCommitRecord[],
  relPrefix = '',
  baselineDiffArgs: string[] | null = null,
  extraDirectDiffRanges: string[][] = []
): Map<string, string> {
  const addedByFile = new Map<string, string>();
  const argSets: string[][] = hasHead
    ? [['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '-U0', 'HEAD']]
    : [
        ['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '-U0'],
        ['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '--cached', '-U0']
      ];
  if (validMergedCommits.length > 0) {
    for (const mc of validMergedCommits) {
      argSets.push(['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '-U0', `${mc.baseSha}..${mc.mergeSha}`]);
    }
    for (const rng of extraDirectDiffRanges) {
      argSets.push(['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '-U0', ...rng]);
    }
  } else if (baselineDiffArgs) {
    argSets.push(['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '-U0', ...baselineDiffArgs]);
  }
  for (const args of argSets) {
    try {
      const raw = execFileSync('git', args, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      });
      parseAddedLinesFromUnifiedDiff(raw, addedByFile, relPrefix);
    } catch {
      // Non-git or empty diff
    }
  }
  return addedByFile;
}

export function parseNumstatZIntoMap(
  raw: string,
  trackedChangedLines: Map<string, number>,
  relPrefix = ''
): void {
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
    const added = addedStr === '-' ? 0 : Number(addedStr) || 0;
    const deleted = deletedStr === '-' ? 0 : Number(deletedStr) || 0;
    const rawPosix = toPosixPath(filePart);
    const relPosix = toProjectRelPath(rawPosix, relPrefix) ?? rawPosix;
    trackedChangedLines.set(relPosix, (trackedChangedLines.get(relPosix) ?? 0) + added + deleted);
  }
}

export function inspectWorkspaceChanges(
  projectRoot: string,
  options: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
  } = {}
): WorkspaceDiffSnapshot {
  const trackedChangedLines = new Map<string, number>();
  const untrackedFiles: string[] = [];
  const untrackedAbsPathByRel = new Map<string, string>();

  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) {
    return {
      trackedChangedLines,
      untrackedFiles,
      untrackedAbsPathByRel,
      addedTextByFile: new Map()
    };
  }
  const hasHead = gitCtx.hasHead;

  const hasMergedCommits = Boolean(options.mergedCommits && options.mergedCommits.length > 0);
  const baseline = resolveVerifiedBaselineDiffRange(projectRoot, options.changeId, {
    baseSha: options.baseSha,
    baseTree: options.baseTree,
    hasMergedCommits,
    gitCtx
  });
  const mergedInfo = inspectMergedCommits(projectRoot, options.mergedCommits);
  const validMergedCommits = mergedInfo.valid;
  const directGaps = resolveMergedCommitDirectGaps(projectRoot, baseline, validMergedCommits);
  const directBoundaryRanges: string[][] = [
    ...(directGaps.preMergeDiffArgs ? [directGaps.preMergeDiffArgs] : []),
    ...(directGaps.postMergeDiffArgs ? [directGaps.postMergeDiffArgs] : [])
  ];

  // 1. Tracked modifications (unstaged + staged against HEAD, or unstaged if unborn HEAD)
  //    plus exact recorded worktree merge commit pairs (`baseSha..mergeSha`).
  //    Always pass `--no-renames -z` so renamed & non-ASCII paths emit exact literal paths.
  try {
    const numstatArgs = hasHead
      ? ['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '--numstat', '--no-renames', '-z', 'HEAD']
      : ['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '--numstat', '--no-renames', '-z'];
    const numstatRaw = execFileSync('git', numstatArgs, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 10 * 1024 * 1024
    });
    parseNumstatZIntoMap(numstatRaw, trackedChangedLines, gitCtx.relPrefix);

    // If unborn HEAD, also include staged files via --cached
    if (!hasHead) {
      const cachedRaw = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '--cached', '--numstat', '--no-renames', '-z'],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 10 * 1024 * 1024
        }
      );
      parseNumstatZIntoMap(cachedRaw, trackedChangedLines, gitCtx.relPrefix);
    }
  } catch {
    // Ignore git diff failure
  }

  if (validMergedCommits.length > 0) {
    for (const mc of validMergedCommits) {
      try {
        const mergedNumstat = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--ignore-cr-at-eol',
            '--numstat',
            '--no-renames',
            '-z',
            `${mc.baseSha}..${mc.mergeSha}`
          ],
          {
            cwd: projectRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 10 * 1024 * 1024
          }
        );
        parseNumstatZIntoMap(mergedNumstat, trackedChangedLines, gitCtx.relPrefix);
      } catch {
        // Isolated per-commit catch so one failed diff never drops subsequent merged commits
      }
    }
    for (const rng of directBoundaryRanges) {
      try {
        const directNumstat = execFileSync(
          'git',
          [
            '-c',
            'core.quotepath=false',
            'diff',
            '--ignore-cr-at-eol',
            '--numstat',
            '--no-renames',
            '-z',
            ...rng
          ],
          {
            cwd: projectRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 10 * 1024 * 1024
          }
        );
        parseNumstatZIntoMap(directNumstat, trackedChangedLines, gitCtx.relPrefix);
      } catch {
        // Ignore
      }
    }
  } else if (baseline.diffArgs) {
    try {
      const baseNumstat = execFileSync(
        'git',
        [
          '-c',
          'core.quotepath=false',
          'diff',
          '--ignore-cr-at-eol',
          '--numstat',
          '--no-renames',
          '-z',
          ...baseline.diffArgs
        ],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 10 * 1024 * 1024
        }
      );
      parseNumstatZIntoMap(baseNumstat, trackedChangedLines, gitCtx.relPrefix);
    } catch {
      // Handled via verified baseline check above
    }
  }

  // Shallow-clone fail-closed fallback: preserve recorded merge-time file snapshots when Git objects are missing
  for (const rawFallback of mergedInfo.shallowFallbackFiles) {
    const fallbackRel = toProjectRelPath(rawFallback, gitCtx.relPrefix) ?? rawFallback;
    if (!trackedChangedLines.has(fallbackRel)) {
      trackedChangedLines.set(fallbackRel, 1);
    }
  }

  // 2. Untracked files across the full Git repository (`cwd: gitCtx.repoRoot`) so newly created
  //    high-risk files in sibling packages NEVER evade auditing, while subproject paths are
  //    normalized exactly once via `toProjectRelPath` (never double-stripped).
  try {
    const untrackedRaw = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
      {
        cwd: gitCtx.repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      }
    );
    const untrackedSet = new Set<string>();
    for (const rawRel of untrackedRaw.split('\0').filter(Boolean)) {
      const rawPosix = toPosixPath(rawRel);
      if (/(?:^|\/)specrule\//i.test(rawPosix)) continue;
      const displayRel = toProjectRelPath(rawPosix, gitCtx.relPrefix) ?? rawPosix;
      if (!untrackedSet.has(displayRel)) {
        untrackedSet.add(displayRel);
        untrackedFiles.push(displayRel);
        untrackedAbsPathByRel.set(displayRel, path.join(gitCtx.repoRoot, ...rawPosix.split('/')));
      }
    }
  } catch {
    // Ignore
  }

  const skipTrackedDiff =
    trackedChangedLines.size === 0 && validMergedCommits.length === 0 && !baseline.diffArgs && directBoundaryRanges.length === 0;
  const addedTextByFile = skipTrackedDiff
    ? new Map<string, string>()
    : readAddedDiffLinesByFile(projectRoot, hasHead, validMergedCommits, gitCtx.relPrefix, baseline.diffArgs, directBoundaryRanges);
  // Inspect interleaved direct commits strictly between consecutive slices ONLY for hard strict
  // content hazards (eval/child_process/crypto/interpolated SQL) so benign unrelated teammate
  // commits stay isolated while interleaved decoy attacks injecting hazardous patterns cannot hide!
  for (const gapRng of directGaps.interleavedGapRanges) {
    try {
      const gapRaw = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '--ignore-cr-at-eol', '-U0', ...gapRng],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 10 * 1024 * 1024
        }
      );
      const gapAdded = new Map<string, string>();
      parseAddedLinesFromUnifiedDiff(gapRaw, gapAdded, gitCtx.relPrefix);
      for (const [gapFile, gapText] of gapAdded.entries()) {
        if (!isProductionSourcePath(gapFile)) continue;
        const scannedGap = stripCommentsForRiskScan(gapText, gapFile);
        const sqlRisk = hasLinearSqlRisk(gapText, gapFile);
        if (
          STRICT_CONTENT_REGEX.test(scannedGap) ||
          STRICT_NATIVE_CONTENT_REGEX.test(scannedGap) ||
          sqlRisk.hasInterpolatedDml
        ) {
          const prevText = addedTextByFile.get(gapFile);
          addedTextByFile.set(gapFile, prevText ? `${prevText}\n${gapText}` : gapText);
          const lineCount = gapText.split('\n').filter(Boolean).length || 1;
          trackedChangedLines.set(gapFile, (trackedChangedLines.get(gapFile) ?? 0) + lineCount);
        }
      }
    } catch {
      // Ignore unreachable gap range
    }
  }
  for (const rel of untrackedFiles) {
    if (!isProductionSourcePath(rel)) continue;
    const abs = untrackedAbsPathByRel.get(rel) ?? path.join(projectRoot, ...rel.split('/'));
    try {
      const stat = fs.statSync(abs);
      if (stat.isFile() && stat.size <= 256 * 1024) {
        addedTextByFile.set(rel, fs.readFileSync(abs, 'utf8'));
      }
    } catch {
      // Ignore unreadable file
    }
  }

  return {
    trackedChangedLines,
    untrackedFiles: untrackedFiles.sort(),
    untrackedAbsPathByRel,
    addedTextByFile,
    gitCtx,
    baseline
  };
}
