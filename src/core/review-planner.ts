import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ReviewTier, WorkflowMode } from '../types.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import { getChangeDir, toPosixPath } from './paths.js';
import { parseDeltaSpec } from './spec-parser.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from './validator.js';

export type ReviewExecutionMode =
  | 'self-structured'
  | 'single-blind-subagent'
  | 'serial-dual-blind-subagents';

export interface ReviewRiskHit {
  file: string;
  level: 'standard' | 'strict';
  reason: string;
}

export interface ReviewBrief {
  changeId: string;
  plan: ReviewPlan;
  maxLines: number;
  totalLines: number;
  truncated: boolean;
  lines: string[];
  text: string;
}

export interface ReviewPlan {
  changeId: string;
  mode: WorkflowMode;
  computedTier: ReviewTier;
  recommendedExecution: ReviewExecutionMode;
  outputBudgetLines: number;
  riskFloor: ReviewTier;
  sizeFloor: ReviewTier;
  tierReasons: string[];
  productionFiles: string[];
  untrackedProductionFiles: string[];
  changedProductionLines: number;
  scenarioCount: number;
  riskHits: ReviewRiskHit[];
  allChangedFiles: string[];
  untrackedFiles: string[];
  quickScopeWarnings: string[];
  forbiddenQuickPathsHit: string[];
  noTestRerunDirective: string;
}

const TIER_RANK: Record<ReviewTier, number> = {
  light: 0,
  standard: 1,
  strict: 2
};

export function compareReviewTier(a: ReviewTier, b: ReviewTier): number {
  return TIER_RANK[a] - TIER_RANK[b];
}

export function maxReviewTier(a: ReviewTier, b: ReviewTier): ReviewTier {
  return TIER_RANK[a] >= TIER_RANK[b] ? a : b;
}

const DEFAULT_QUICK_FORBIDDEN_GLOBS = [
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  '.github/workflows/**',
  '**/migrations/**',
  '**/prisma/schema.prisma'
];

const NON_PRODUCTION_PATTERNS: RegExp[] = [
  /^specrule\//i,
  /^\.(?:agents|claude|codex|cursor|windsurf|cline|roo|kilocode|trae|zcode|continue|augment|opencode|qoder|codebuddy|lingma|amazonq|gemini|github)\//i,
  /^docs\//i,
  /^(?:dist|build|out|coverage|node_modules)\//i,
  /\.(?:md|mdx|txt|rst)$/i,
  /(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures)\//i,
  /\.(?:test|spec)\.[a-z0-9]+$/i,
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock)$/i
];

const STRICT_PATH_REGEX =
  /(?:^|\/)(?:auth|oauth|jwt|rbac|acl|permission|permissions|security|crypto|cipher|secret|secrets|credential|credentials|migration|migrations|payment|payments|billing|checkout|refund|refunds|ledger|wallet)(?:[./_-]|$)/i;

const STRICT_CONTENT_REGEX =
  /\b(?:child_process|spawnSync|execSync|execFileSync|eval|createCipheriv|createDecipheriv|pbkdf2|scrypt|bcrypt|argon2)\b|jwt\.(?:sign|verify)|\b(?:CREATE|ALTER|DROP)\s+TABLE\b/i;

const STANDARD_PATH_REGEX =
  /(?:^|\/)(?:currency|money|price|pricing|decimal|tax|prorate|exchange|discount|coupon|workflow|state[-_]?machine|lock|mutex|queue|store|storage|parser|protocol)(?:[./_-]|$)/i;

const STANDARD_CONTENT_REGEX =
  /\b(?:Math\.round|toFixed|Intl\.NumberFormat|currency|exchangeRate|idempoten\w*|transaction)\b/i;

export function matchesSimpleGlob(relPosixPath: string, pattern: string): boolean {
  const normalizedPath = relPosixPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const normalizedPattern = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalizedPattern) return false;

  // Convert glob syntax (** / * / ?) into a safe anchored RegExp
  let regexStr = '^';
  for (let i = 0; i < normalizedPattern.length; i++) {
    const ch = normalizedPattern[i]!;
    if (ch === '*') {
      if (normalizedPattern[i + 1] === '*') {
        if (normalizedPattern[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 2;
        } else {
          regexStr += '.*';
          i += 1;
        }
      } else {
        regexStr += '[^/]*';
      }
    } else if (ch === '?') {
      regexStr += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch;
    }
  }
  regexStr += '$';
  return new RegExp(regexStr, 'i').test(normalizedPath);
}

export function isProductionSourcePath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean) return false;
  return !NON_PRODUCTION_PATTERNS.some((re) => re.test(clean));
}

function countFileLines(absPath: string): number {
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

function readAddedDiffLinesByFile(projectRoot: string, hasHead: boolean): Map<string, string> {
  const addedByFile = new Map<string, string>();
  try {
    const args = hasHead
      ? ['-c', 'core.quotepath=false', 'diff', '-U0', 'HEAD']
      : ['-c', 'core.quotepath=false', 'diff', '-U0'];
    const raw = execFileSync('git', args, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 10 * 1024 * 1024
    });

    let currentFile: string | null = null;
    let bucket: string[] = [];
    const flush = () => {
      if (currentFile && bucket.length > 0) {
        addedByFile.set(currentFile, bucket.join('\n'));
      }
      bucket = [];
    };

    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith('+++ b/')) {
        flush();
        currentFile = toPosixPath(line.slice(6).trim());
      } else if (line.startsWith('+++ /dev/null')) {
        flush();
        currentFile = null;
      } else if (currentFile && line.startsWith('+') && !line.startsWith('+++')) {
        bucket.push(line.slice(1));
      }
    }
    flush();
  } catch {
    // Non-git or empty diff
  }
  return addedByFile;
}

interface WorkspaceDiffSnapshot {
  trackedChangedLines: Map<string, number>;
  untrackedFiles: string[];
  addedTextByFile: Map<string, string>;
}

function inspectWorkspaceChanges(projectRoot: string): WorkspaceDiffSnapshot {
  const trackedChangedLines = new Map<string, number>();
  const untrackedFiles: string[] = [];

  let isGit = false;
  let hasHead = false;
  try {
    const top = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    isGit = top === 'true';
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

  if (!isGit) {
    return {
      trackedChangedLines,
      untrackedFiles,
      addedTextByFile: new Map()
    };
  }

  // 1. Tracked modifications (unstaged + staged against HEAD, or unstaged if unborn HEAD)
  try {
    const numstatArgs = hasHead
      ? ['-c', 'core.quotepath=false', 'diff', '--numstat', 'HEAD']
      : ['-c', 'core.quotepath=false', 'diff', '--numstat'];
    const numstatRaw = execFileSync('git', numstatArgs, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 10 * 1024 * 1024
    });

    for (const line of numstatRaw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split('\t');
      if (parts.length < 3) continue;
      const added = parts[0] === '-' ? 0 : Number(parts[0]) || 0;
      const deleted = parts[1] === '-' ? 0 : Number(parts[1]) || 0;
      const filePart = parts.slice(2).join('\t').trim();
      if (!filePart) continue;
      const relPosix = toPosixPath(filePart);
      trackedChangedLines.set(relPosix, (trackedChangedLines.get(relPosix) ?? 0) + added + deleted);
    }

    // If unborn HEAD, also include staged files via --cached
    if (!hasHead) {
      const cachedRaw = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '--cached', '--numstat'],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 10 * 1024 * 1024
        }
      );
      for (const line of cachedRaw.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const parts = line.split('\t');
        if (parts.length < 3) continue;
        const added = parts[0] === '-' ? 0 : Number(parts[0]) || 0;
        const deleted = parts[1] === '-' ? 0 : Number(parts[1]) || 0;
        const filePart = parts.slice(2).join('\t').trim();
        if (!filePart) continue;
        const relPosix = toPosixPath(filePart);
        trackedChangedLines.set(
          relPosix,
          (trackedChangedLines.get(relPosix) ?? 0) + added + deleted
        );
      }
    }
  } catch {
    // Ignore git diff failure
  }

  // 2. Untracked files (including newly created TDD source & test files!)
  try {
    const untrackedRaw = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      }
    );
    for (const rel of untrackedRaw.split('\0').filter(Boolean)) {
      untrackedFiles.push(toPosixPath(rel));
    }
  } catch {
    // Ignore
  }

  const addedTextByFile = readAddedDiffLinesByFile(projectRoot, hasHead);
  for (const rel of untrackedFiles) {
    if (!isProductionSourcePath(rel)) continue;
    const abs = path.join(projectRoot, ...rel.split('/'));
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
    addedTextByFile
  };
}

function countChangeScenarios(changeDir: string): number {
  let count = 0;
  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
    if (!fs.existsSync(specPath)) continue;
    const parsed = parseDeltaSpec(fs.readFileSync(specPath, 'utf8'));
    for (const req of [...parsed.added, ...parsed.modified]) {
      count += req.scenarios.length;
    }
  }
  return count;
}

/**
 * Deterministically computes the SpecRule Review Plan (tier, file scope including untracked files,
 * risk hits, output budget, and execution mode) for a change.
 */
export function computeReviewPlan(projectRoot: string, changeId: string): ReviewPlan {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const meta = readChangeMetadata(changeDir, changeId);
  const snapshot = inspectWorkspaceChanges(projectRoot);
  const scenarioCount = countChangeScenarios(changeDir);

  const allChangedSet = new Set<string>([
    ...snapshot.trackedChangedLines.keys(),
    ...snapshot.untrackedFiles
  ]);
  const allChangedFiles = Array.from(allChangedSet).sort();

  const productionFiles: string[] = [];
  const untrackedProductionFiles: string[] = [];
  let changedProductionLines = 0;

  const untrackedSet = new Set(snapshot.untrackedFiles);
  for (const rel of allChangedFiles) {
    if (!isProductionSourcePath(rel)) continue;
    productionFiles.push(rel);
    if (untrackedSet.has(rel)) {
      untrackedProductionFiles.push(rel);
      changedProductionLines += countFileLines(path.join(projectRoot, ...rel.split('/')));
    } else {
      changedProductionLines += snapshot.trackedChangedLines.get(rel) ?? 0;
    }
  }

  // Evaluate riskFloor
  let riskFloor: ReviewTier = 'light';
  const riskHits: ReviewRiskHit[] = [];
  const customRiskGlobs = config.workflow.riskGlobs ?? [];

  for (const rel of productionFiles) {
    const customHit = customRiskGlobs.find((g) => matchesSimpleGlob(rel, g));
    if (customHit) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason: `matches configured workflow.riskGlobs ("${customHit}")`
      });
      continue;
    }

    if (STRICT_PATH_REGEX.test(rel)) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason: 'high-risk domain path (auth/security/migration/payment/secrets)'
      });
      continue;
    }

    const addedText = snapshot.addedTextByFile.get(rel) ?? '';
    if (addedText && STRICT_CONTENT_REGEX.test(addedText)) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason: 'high-risk execution/security/schema pattern in diff'
      });
      continue;
    }

    if (STANDARD_PATH_REGEX.test(rel)) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'domain-sensitive path (currency/rounding/workflow/parser/store)'
      });
    } else if (addedText && STANDARD_CONTENT_REGEX.test(addedText)) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'numeric rounding/currency/transaction semantics in diff'
      });
    }
  }

  // Evaluate sizeFloor (strictly monotonic: file count & scenario thoroughness never jump straight to strict)
  let sizeFloor: ReviewTier = 'light';
  const tierReasons: string[] = [];

  if (changedProductionLines >= 400) {
    sizeFloor = 'strict';
    tierReasons.push(`production diff size ${changedProductionLines} lines (>= 400)`);
  } else if (changedProductionLines > 150 || productionFiles.length > 3 || scenarioCount >= 6) {
    sizeFloor = 'standard';
    if (changedProductionLines > 150) {
      tierReasons.push(`production diff size ${changedProductionLines} lines (> 150)`);
    }
    if (productionFiles.length > 3) {
      tierReasons.push(`${productionFiles.length} production files changed (> 3)`);
    }
    if (scenarioCount >= 6) {
      tierReasons.push(`delta spec defines ${scenarioCount} scenarios (>= 6 -> standard Mode C)`);
    }
  } else {
    tierReasons.push(
      `localized scope (${productionFiles.length} prod file(s), ${changedProductionLines} line(s), ${scenarioCount} scenario(s))`
    );
  }

  for (const hit of riskHits) {
    tierReasons.push(`${hit.file}: ${hit.reason}`);
  }

  // Quick-mode scope locks
  const quickForbiddenGlobs =
    config.workflow.quickForbiddenPaths && config.workflow.quickForbiddenPaths.length > 0
      ? config.workflow.quickForbiddenPaths
      : DEFAULT_QUICK_FORBIDDEN_GLOBS;

  const forbiddenQuickPathsHit =
    meta.mode === 'quick'
      ? allChangedFiles.filter((rel) =>
          quickForbiddenGlobs.some((glob) => matchesSimpleGlob(rel, glob))
        )
      : [];

  const quickScopeWarnings: string[] = [];
  if (meta.mode === 'quick') {
    if (riskFloor !== 'light') {
      quickScopeWarnings.push(
        `QUICK_RISK_EXCEEDED: quick change touches ${riskFloor}-risk domain (${riskHits.map((h) => h.file).join(', ')}). Review tier automatically escalated to "${riskFloor}"; consider upgrading via \`specrule mode ${changeId} full\`.`
      );
    }
    if (changedProductionLines > 150 || productionFiles.length > 3) {
      quickScopeWarnings.push(
        `QUICK_SCOPE_EXCEEDED: ${productionFiles.length} prod file(s) / ${changedProductionLines} line(s) exceed quick-mode guideline (<=3 files, <=150 lines). Consider upgrading via \`specrule mode ${changeId} full\`.`
      );
    }
    if (forbiddenQuickPathsHit.length > 0) {
      quickScopeWarnings.push(
        `QUICK_FORBIDDEN_PATH: sensitive file(s) touched (${forbiddenQuickPathsHit.join(', ')}). Review tier escalated to at least "standard"; consider upgrading via \`specrule mode ${changeId} full\`.`
      );
    }
  }

  const rawComputed = maxReviewTier(riskFloor, sizeFloor);
  // Quick mode NEVER bypasses riskFloor (e.g. auth/payment/currency); forbidden paths escalate to >= standard
  const computedTier: ReviewTier =
    meta.mode === 'quick'
      ? forbiddenQuickPathsHit.length === 0
        ? riskFloor
        : maxReviewTier(rawComputed, 'standard')
      : rawComputed;

  const recommendedExecution: ReviewExecutionMode =
    computedTier === 'strict'
      ? 'serial-dual-blind-subagents'
      : computedTier === 'standard'
        ? 'single-blind-subagent'
        : 'self-structured';

  const outputBudgetLines =
    computedTier === 'strict' ? 80 : computedTier === 'standard' ? 60 : 40;

  return {
    changeId,
    mode: meta.mode,
    computedTier,
    recommendedExecution,
    outputBudgetLines,
    riskFloor,
    sizeFloor,
    tierReasons,
    productionFiles,
    untrackedProductionFiles,
    changedProductionLines,
    scenarioCount,
    riskHits,
    allChangedFiles,
    untrackedFiles: snapshot.untrackedFiles,
    quickScopeWarnings,
    forbiddenQuickPathsHit,
    noTestRerunDirective:
      'Reviewer subagents MUST NOT re-run test/lint/build commands; inspect existing fresh verification logs in evidence.md instead.'
  };
}

function collectGitDiffSummary(projectRoot: string): {
  statLines: string[];
  hunkLines: string[];
} {
  const statLines: string[] = [];
  const hunkLines: string[] = [];

  let hasHead = false;
  try {
    const top = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (top !== 'true') return { statLines, hunkLines };
    try {
      execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
        cwd: projectRoot,
        stdio: ['ignore', 'ignore', 'ignore']
      });
      hasHead = true;
    } catch {
      hasHead = false;
    }
  } catch {
    return { statLines, hunkLines };
  }

  try {
    const statArgs = hasHead
      ? ['-c', 'core.quotepath=false', 'diff', '--stat', 'HEAD']
      : ['-c', 'core.quotepath=false', 'diff', '--stat'];
    const rawStat = execFileSync('git', statArgs, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 5 * 1024 * 1024
    });
    for (const line of rawStat.split(/\r?\n/)) {
      if (line.trim()) statLines.push(line);
    }
    if (!hasHead) {
      const cachedStat = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '--cached', '--stat'],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 5 * 1024 * 1024
        }
      );
      for (const line of cachedStat.split(/\r?\n/)) {
        if (line.trim()) statLines.push(`[staged] ${line}`);
      }
    }
  } catch {
    // Ignore git diff stat error
  }

  try {
    const hunkArgSets = hasHead
      ? [['-c', 'core.quotepath=false', 'diff', '-U0', 'HEAD']]
      : [
          ['-c', 'core.quotepath=false', 'diff', '-U0'],
          ['-c', 'core.quotepath=false', 'diff', '--cached', '-U0']
        ];

    const MAX_HUNKS_PER_FILE = 8;
    const seenHeaders = new Set<string>();

    for (const hunkArgs of hunkArgSets) {
      const rawDiff = execFileSync('git', hunkArgs, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024
      });

      let currentFile: string | null = null;
      let hunksInFile = 0;

      for (const line of rawDiff.split(/\r?\n/)) {
        if (line.startsWith('+++ b/')) {
          currentFile = toPosixPath(line.slice(6).trim());
          hunksInFile = 0;
          if (isProductionSourcePath(currentFile)) {
            if (!seenHeaders.has(currentFile)) {
              seenHeaders.add(currentFile);
              hunkLines.push(`  [${currentFile}]`);
            }
          } else {
            currentFile = null;
          }
        } else if (line.startsWith('+++ /dev/null')) {
          currentFile = null;
        } else if (currentFile && line.startsWith('@@ ')) {
          hunksInFile++;
          if (hunksInFile <= MAX_HUNKS_PER_FILE) {
            hunkLines.push(`    ${line}`);
          } else if (hunksInFile === MAX_HUNKS_PER_FILE + 1) {
            hunkLines.push('    ... (more hunks omitted)');
          }
        }
      }
    }
  } catch {
    // Ignore git diff hunk error
  }

  return { statLines, hunkLines };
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
  }
  return outline;
}

/**
 * Builds a bounded single-packet review brief (`<= maxLines`, default 200) combining the
 * deterministic review plan, git diff stat, production hunk headers, untracked files with line
 * counts, and delta spec requirement/scenario outline.
 */
export function buildReviewBrief(
  projectRoot: string,
  changeId: string,
  maxLines = 200
): ReviewBrief {
  const limit = Math.max(20, maxLines);
  const plan = computeReviewPlan(projectRoot, changeId);
  const changeDir = getChangeDir(projectRoot, changeId);
  const { statLines, hunkLines } = collectGitDiffSummary(projectRoot);
  const deltaOutline = collectDeltaSpecOutline(changeDir);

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

  if (deltaOutline.length > 0) {
    rawLines.push('Delta Spec Outline:');
    rawLines.push(...deltaOutline);
  }

  if (plan.untrackedFiles.length > 0) {
    rawLines.push('Untracked Files (NOT in git diff — MUST inspect directly):');
    for (const rel of plan.untrackedFiles) {
      const lineCount = countFileLines(path.join(projectRoot, ...rel.split('/')));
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

  if (hunkLines.length > 0) {
    rawLines.push('Production Diff Hunks:');
    rawLines.push(...hunkLines);
  }

  rawLines.push(`Rule: ${plan.noTestRerunDirective}`);

  const totalLines = rawLines.length;
  const truncated = totalLines > limit;
  const boundedLines = truncated
    ? [
        ...rawLines.slice(0, limit - 1),
        `... [truncated: showing ${limit - 1}/${totalLines} lines; inspect full files directly]`
      ]
    : rawLines;

  return {
    changeId,
    plan,
    maxLines: limit,
    totalLines,
    truncated,
    lines: boundedLines,
    text: boundedLines.join('\n')
  };
}
