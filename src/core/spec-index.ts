import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord, ResolvedLanguage, SpecRuleConfig } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import {
  GIT_EMPTY_TREE_SHA,
  parseGitDiffNameStatusZ,
  resolveGitProjectContext,
  resolveValidMergedCommits,
  resolveVerifiedBaselineDiffRange,
  toProjectRelPath
} from './git-commits.js';
import {
  getChangeDir,
  getChangesDir,
  getLivingSpecsDir,
  getSpecRuleRoot,
  toPosixPath
} from './paths.js';
import { isProductionSourcePath, isTestSourcePath } from './review-planner.js';
import { parseLivingSpec } from './spec-parser.js';
import { loadCachedStoreSpecs } from './stores.js';
import {
  collectChangePriorityTestFiles,
  countTestCases,
  countTestCasesLegacyV1,
  extractInvariantsFromMarkdown,
  normalizeInvariantKey,
  scanScenarioTraceability
} from './traceability.js';
import { stripCommentsPreservingLiterals } from './lexer.js';
import {
  maskMarkdownCodeForInlineDirectives,
  maskMarkdownFencedCodeBlocks
} from './markdown-fence.js';
import { parseDeltaSpec, normalizeRequirementKey } from './spec-parser.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from './validator.js';

export const SPEC_INDEX_FILE = 'spec-index.json';

export interface SpecDecisionEntry {
  changeId: string;
  summary: string;
  updatedAt: string;
}

export interface ContractTestBaseline {
  file: string;
  baselineTestCount: number;
  /** Counter schema version (`2` = extension-gated 8-language comment/skip-aware counter; omitted = legacy v1). */
  counterVersion?: number;
}

export interface SpecIndexEntry {
  capability: string;
  specPath: string;
  source?: string;
  readOnly?: boolean;
  paths: string[];
  dirPrefixes: string[];
  aliases: string[];
  invariants: string[];
  keywords: string[];
  contractTests?: ContractTestBaseline[];
  recentDecisions: SpecDecisionEntry[];
  updatedAt: string;
}

export interface SpecIndexFile {
  version: 1;
  updatedAt: string;
  capabilities: Record<string, SpecIndexEntry>;
}

export interface MatchedSpecContext {
  capability: string;
  specPath: string;
  source?: string;
  readOnly?: boolean;
  matchReason: string;
  invariants: string[];
  contractTests: ContractTestBaseline[];
  recentDecisions: SpecDecisionEntry[];
  indexedPaths: string[];
}

export interface ActiveChangeOverlap {
  changeId: string;
  capabilities: string[];
}

export interface SpecContextQueryResult {
  queryPaths: string[];
  autoDetectedFromGit: boolean;
  matchedSpecs: MatchedSpecContext[];
  activeOverlaps: ActiveChangeOverlap[];
  totalLivingSpecs: number;
  storeWarnings: string[];
  missingStores: string[];
  renderedLines: string[];
  renderedText: string;
}

export interface LivingContractViolation {
  capability: string;
  file: string;
  code: 'CONTRACT_TEST_SHRINK';
  message: string;
}

export interface AuditedContractMigration {
  capability: string;
  from: string;
  to: string;
  oldBaselineCount: number;
  newTestCount: number;
  hasRemovedRequirements: boolean;
}

export interface AuditedContractRetirement {
  capability: string;
  file: string;
  reason: string;
  oldBaselineCount: number;
}

export interface LivingContractIntegrityResult {
  ok: boolean;
  checkedContracts: number;
  violations: LivingContractViolation[];
  matchedInvariants: string[];
  appliedMigrations: AuditedContractMigration[];
  appliedRetirements: AuditedContractRetirement[];
}

export interface ForbidGuardrailViolation {
  code: 'GUARDRAIL_VIOLATION' | 'FORBID_INVALID_RULE' | 'FORBID_RULE_TAMPER';
  source: string;
  rule: string;
  reason: string;
  file?: string;
  line?: number;
  message: string;
}

export interface ForbidGuardrailResult {
  ok: boolean;
  checkedRules: number;
  violations: ForbidGuardrailViolation[];
}

export function getSpecIndexPath(projectRoot: string): string {
  return path.join(getSpecRuleRoot(projectRoot), SPEC_INDEX_FILE);
}

export function loadSpecIndex(projectRoot: string): SpecIndexFile {
  const indexPath = getSpecIndexPath(projectRoot);
  if (fs.existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(indexPath, 'utf8')
      ) as Partial<SpecIndexFile>;
      if (
        parsed &&
        parsed.version === 1 &&
        parsed.capabilities &&
        typeof parsed.capabilities === 'object'
      ) {
        return {
          version: 1,
          updatedAt:
            typeof parsed.updatedAt === 'string'
              ? parsed.updatedAt
              : new Date().toISOString(),
          capabilities: parsed.capabilities
        };
      }
    } catch {
      // Rebuild cleanly on corrupt JSON
    }
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    capabilities: {}
  };
}

function countTestsInFile(absPath: string): number {
  try {
    const content = fs.readFileSync(absPath, 'utf8');
    return countTestCases(content, absPath);
  } catch {
    return 0;
  }
}

function extractDeclaredContractsFromSpec(markdown: string): string[] {
  const cleanedMd = maskMarkdownCodeForInlineDirectives(markdown);
  const found = new Set<string>();
  // 1. HTML comment binding: <!-- specrule-contracts: tests/a.test.ts, tests/b.test.ts -->
  for (const m of cleanedMd.matchAll(/<!--\s*specrule-contracts\s*:\s*([^>]+)-->/gi)) {
    for (const part of m[1]!.split(/[,\s]+/)) {
      const cleaned = toPosixPath(part.trim().replace(/^`|`$/g, ''));
      if (cleaned && isTestSourcePath(cleaned)) found.add(cleaned);
    }
  }
  // 2. `## Contracts` section bullet paths (use `(?![\s\S])` for JS EOF — `\Z` is PCRE only!)
  const secMatch = maskMarkdownFencedCodeBlocks(markdown).match(
    /^##\s+Contracts\b([\s\S]*?)(?=^##\s+|(?![\s\S]))/im
  );
  if (secMatch) {
    for (const m of secMatch[1]!.matchAll(/`?([a-zA-Z0-9_./-]+\.(?:test|spec)\.[a-z0-9]+|tests?\/[a-zA-Z0-9_./-]+)`?/gi)) {
      const cleaned = toPosixPath(m[1]!.trim());
      if (cleaned && isTestSourcePath(cleaned)) found.add(cleaned);
    }
  }
  return Array.from(found).sort();
}

function extractInvariantsAndKeywords(
  capability: string,
  markdown: string
): { invariants: string[]; keywords: string[] } {
  const parsed = parseLivingSpec(markdown);
  const explicitInvs = extractInvariantsFromMarkdown(markdown);
  const invariants: string[] = [...explicitInvs];
  const seenInv = new Set(explicitInvs.map((s) => normalizeInvariantKey(s)));
  const kwSet = new Set<string>();

  for (const part of capability.toLowerCase().split(/[-_./]+/)) {
    if (part.length >= 3) kwSet.add(part);
  }

  for (const req of parsed.requirements) {
    const firstNonEmpty = req.body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('####'));
    const compact = firstNonEmpty
      ? firstNonEmpty.length > 140
        ? `${firstNonEmpty.slice(0, 137)}...`
        : firstNonEmpty
      : '';
    const line = compact ? `${req.name}: ${compact}` : req.name;
    const normLine = normalizeInvariantKey(line);
    if (!seenInv.has(normLine)) {
      invariants.push(line);
      seenInv.add(normLine);
    }

    for (const token of req.name.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/)) {
      if (token.length >= 3) kwSet.add(token);
    }
    const backticks = req.body.matchAll(/`([a-zA-Z0-9_./-]{3,})`/g);
    for (const m of backticks) {
      const raw = m[1]!.toLowerCase();
      kwSet.add(raw);
      for (const seg of raw.split(/[^a-z0-9]+/)) {
        if (seg.length >= 3) kwSet.add(seg);
      }
    }
  }

  for (const m of maskMarkdownFencedCodeBlocks(markdown).matchAll(/`((?:src|lib|app|packages?)\/[a-zA-Z0-9_./-]+)`/g)) {
    kwSet.add(m[1]!.toLowerCase());
  }

  return {
    invariants,
    keywords: Array.from(kwSet).sort()
  };
}

function extractMentionedPathsFromText(text: string): string[] {
  const found = new Set<string>();
  for (const m of maskMarkdownFencedCodeBlocks(text).matchAll(
    /`((?:src|lib|app|packages?|server|client|api)\/[a-zA-Z0-9_./-]+\.[a-z0-9]+)`/g
  )) {
    const p = toPosixPath(m[1]!);
    if (isProductionSourcePath(p)) found.add(p);
  }
  return Array.from(found).sort();
}

function collectGitTouchedFiles(
  projectRoot: string,
  mergedCommits?: readonly MergedCommitRecord[]
): {
  paths: string[];
  aliases: string[];
  testFiles: string[];
} {
  const paths = new Set<string>();
  const aliases = new Set<string>();
  const testFiles = new Set<string>();

  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) {
    return { paths: [], aliases: [], testFiles: [] };
  }
  const hasHead = gitCtx.hasHead;

  const validMergedCommits = resolveValidMergedCommits(projectRoot, mergedCommits);
  const diffArgSets: string[][] = hasHead
    ? [['-c', 'core.quotepath=false', 'diff', '--name-status', '-M', '-z', 'HEAD']]
    : [
        ['-c', 'core.quotepath=false', 'diff', '--name-status', '-M', '-z'],
        ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-status', '-M', '-z']
      ];
  for (const mc of validMergedCommits) {
    diffArgSets.push([
      '-c',
      'core.quotepath=false',
      'diff',
      '--name-status',
      '-M',
      '-z',
      `${mc.baseSha}..${mc.mergeSha}`
    ]);
  }

  for (const args of diffArgSets) {
    try {
      const raw = execFileSync('git', args, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 5 * 1024 * 1024
      });
      for (const entry of parseGitDiffNameStatusZ(raw)) {
        const newPath = toProjectRelPath(entry.path, gitCtx.relPrefix);
        if (!newPath) continue;
        if (entry.status.startsWith('R') && entry.oldPath) {
          const oldPath = toProjectRelPath(entry.oldPath, gitCtx.relPrefix);
          if (isProductionSourcePath(newPath)) {
            paths.add(newPath);
            if (oldPath) aliases.add(oldPath);
          } else if (isTestSourcePath(newPath)) {
            testFiles.add(newPath);
          }
        } else {
          if (isProductionSourcePath(newPath)) {
            paths.add(newPath);
          } else if (isTestSourcePath(newPath) && !entry.status.startsWith('D')) {
            testFiles.add(newPath);
          }
        }
      }
    } catch {
      // Ignore git diff error
    }
  }

  try {
    const raw = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 5 * 1024 * 1024
      }
    );
    for (const rel of raw.split('\0').filter(Boolean)) {
      const posix = toPosixPath(rel);
      if (isProductionSourcePath(posix)) paths.add(posix);
      else if (isTestSourcePath(posix)) testFiles.add(posix);
    }
  } catch {
    // Ignore
  }

  return {
    paths: Array.from(paths).sort(),
    aliases: Array.from(aliases).sort(),
    testFiles: Array.from(testFiles).sort()
  };
}

function computeDirPrefixes(paths: string[]): string[] {
  const dirs = new Set<string>();
  for (const rel of paths) {
    const dir = path.posix.dirname(rel);
    if (dir && dir !== '.' && dir !== 'src' && dir !== 'lib') {
      dirs.add(`${dir}/`);
    }
  }
  return Array.from(dirs).sort();
}

export interface UpdateSpecIndexOptions {
  changeId: string;
  capabilities: string[];
  summary: string;
  explicitPaths?: string[];
  changeDir?: string;
  mergedCommits?: readonly MergedCommitRecord[];
}

interface RawContractMigrationDirective {
  from: string;
  to: string;
}

interface RawContractRetirementDirective {
  file: string;
  reason: string;
}

function normalizeContractDirectiveRel(raw: string): string {
  return path.posix.normalize(toPosixPath(raw.trim().replace(/^`|`$/g, '')).replace(/\\/g, '/')).replace(/^\.\//, '');
}

function contractPathCompareKey(rel: string): string {
  const norm = normalizeContractDirectiveRel(rel);
  return process.platform === 'win32' || process.platform === 'darwin' ? norm.toLowerCase() : norm;
}

function parseContractDirectivesFromDelta(deltaMarkdown: string): {
  migrations: RawContractMigrationDirective[];
  retirements: RawContractRetirementDirective[];
} {
  const cleanedMd = maskMarkdownCodeForInlineDirectives(deltaMarkdown);
  const migrations: RawContractMigrationDirective[] = [];
  const retirements: RawContractRetirementDirective[] = [];
  const migRe = /<!--\s*specrule-migrate-contract\s*:\s*([^\r\n>]+?)\s*->\s*([^\r\n>]+?)-->/gi;
  for (const m of cleanedMd.matchAll(migRe)) {
    const from = normalizeContractDirectiveRel(m[1] ?? '');
    const to = normalizeContractDirectiveRel(m[2] ?? '');
    if (from && to) migrations.push({ from, to });
  }
  const retRe = /<!--\s*specrule-retire-contract\s*:\s*([^|>]+?)\s*\|\s*([^>]+?)-->/gi;
  for (const m of cleanedMd.matchAll(retRe)) {
    const file = normalizeContractDirectiveRel(m[1] ?? '');
    const reason = (m[2] ?? '').trim();
    if (file) retirements.push({ file, reason });
  }
  return { migrations, retirements };
}

function isContainedRealPath(absTarget: string, projectRoot: string): boolean {
  try {
    const realRoot = fs.realpathSync.native(path.resolve(projectRoot));
    const realTarget = fs.realpathSync.native(path.resolve(absTarget));
    const normRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot;
    const normTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
    return normTarget === normRoot || normTarget.startsWith(normRoot + path.sep);
  } catch {
    return false;
  }
}

function collectLivingRequirementKeys(projectRoot: string, capability: string): Set<string> {
  const keys = new Set<string>();
  const addFromMarkdown = (md: string) => {
    const parsed = parseLivingSpec(md);
    for (const req of parsed.requirements) {
      keys.add(normalizeRequirementKey(req.name));
    }
  };
  const livingAbs = path.join(getLivingSpecsDir(projectRoot), capability, 'spec.md');
  if (fs.existsSync(livingAbs)) {
    try {
      addFromMarkdown(fs.readFileSync(livingAbs, 'utf8'));
    } catch {}
  }
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (gitCtx.isGit && gitCtx.hasHead) {
    const relFromProj = `specrule/specs/${capability}/spec.md`;
    const gitPath = gitCtx.relPrefix ? `${gitCtx.relPrefix}${relFromProj}` : relFromProj;
    try {
      const headMd = execFileSync('git', ['show', `HEAD:${gitPath}`], {
        cwd: gitCtx.repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      });
      addFromMarkdown(headMd);
    } catch {
      // File may not exist at HEAD yet
    }
  }
  return keys;
}

/**
 * Validates delta-spec native contract migration (`specrule-migrate-contract: old -> new`)
 * and retirement (`specrule-retire-contract: old | reason`) directives strictly for `changeId`.
 * Enforces:
 * - Pure ADDED changes can NEVER migrate or retire contracts.
 * - `oldRel` must exist in `spec-index.json` for that capability (baseline read strictly from index).
 * - `newRel` must resolve inside `projectRoot` via `realpathSync.native`, exist as a test file with >=1 case,
 *   and must NOT be bound to another capability's `contractTests`.
 * - MODIFIED-only (without real REMOVED matching a living requirement) requires `newCount >= oldBaselineCount`.
 * - Retirements require real REMOVED matching a living requirement and non-echoing reason >= 8 chars.
 */
export function validateChangeContractDirectives(
  projectRoot: string,
  changeId: string,
  indexOverride?: SpecIndexFile
): {
  migrations: AuditedContractMigration[];
  retirements: AuditedContractRetirement[];
  rejectedReasons: string[];
} {
  const migrations: AuditedContractMigration[] = [];
  const retirements: AuditedContractRetirement[] = [];
  const rejectedReasons: string[] = [];

  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    return { migrations, retirements, rejectedReasons };
  }

  const index = indexOverride ?? loadSpecIndex(projectRoot);
  const deltaCaps = listDeltaSpecCapabilities(changeDir);

  for (const cap of deltaCaps) {
    const deltaPath = path.join(changeDir, 'specs', cap, 'spec.md');
    if (!fs.existsSync(deltaPath)) continue;
    const deltaMd = fs.readFileSync(deltaPath, 'utf8');
    const rawDirectives = parseContractDirectivesFromDelta(deltaMd);
    if (rawDirectives.migrations.length === 0 && rawDirectives.retirements.length === 0) {
      continue;
    }

    const parsedDelta = parseDeltaSpec(deltaMd);
    const livingReqKeys = collectLivingRequirementKeys(projectRoot, cap);
    const validRemovedReqs = parsedDelta.removed.filter((r) =>
      livingReqKeys.has(normalizeRequirementKey(r.name))
    );
    const hasValidRemoved = validRemovedReqs.length > 0;
    const hasModified = parsedDelta.modified.length > 0;

    const capContracts = index.capabilities[cap]?.contractTests ?? [];
    const capContractMap = new Map<string, ContractTestBaseline>();
    for (const c of capContracts) {
      capContractMap.set(contractPathCompareKey(c.file), c);
    }

    // Build set of contract test files already owned by OTHER capabilities (case-normalized on win32/darwin)
    const otherCapContracts = new Set<string>();
    for (const [otherCap, entry] of Object.entries(index.capabilities)) {
      if (otherCap === cap) continue;
      for (const c of entry.contractTests ?? []) {
        otherCapContracts.add(contractPathCompareKey(c.file));
      }
    }

    // Stage valid individual migrations first so we can enforce summed-baseline conservation on many-to-one merges
    const stagedMigrations: AuditedContractMigration[] = [];
    const seenFromKeys = new Set<string>();

    for (const mig of rawDirectives.migrations) {
      if (!hasModified && !hasValidRemoved) {
        rejectedReasons.push(
          `[${cap}] migrate-contract "${mig.from} -> ${mig.to}" rejected: requires ## MODIFIED Requirements or valid ## REMOVED Requirements (disallowed on pure ADDED changes).`
        );
        continue;
      }
      const fromKey = contractPathCompareKey(mig.from);
      if (seenFromKeys.has(fromKey)) {
        rejectedReasons.push(
          `[${cap}] migrate-contract "${mig.from} -> ${mig.to}" rejected: duplicate migration source "${mig.from}".`
        );
        continue;
      }
      const oldBinding = capContractMap.get(fromKey);
      if (!oldBinding) {
        rejectedReasons.push(
          `[${cap}] migrate-contract "${mig.from} -> ${mig.to}" rejected: "${mig.from}" is not bound in spec-index.json for "${cap}".`
        );
        continue;
      }
      if (
        !mig.to ||
        mig.to === '.' ||
        mig.to.startsWith('..') ||
        path.isAbsolute(mig.to) ||
        !isTestSourcePath(mig.to)
      ) {
        rejectedReasons.push(
          `[${cap}] migrate-contract "${mig.from} -> ${mig.to}" rejected: invalid target test path "${mig.to}".`
        );
        continue;
      }
      const toKey = contractPathCompareKey(mig.to);
      // Reject cross-capability hijack AND same-capability existing contract hijack (including self-migration A -> A)
      if (otherCapContracts.has(toKey) || capContractMap.has(toKey)) {
        rejectedReasons.push(
          `[${cap}] migrate-contract "${mig.from} -> ${mig.to}" rejected: target "${mig.to}" is already an existing bound contract test.`
        );
        continue;
      }
      const newAbs = path.resolve(projectRoot, ...mig.to.split('/'));
      if (!fs.existsSync(newAbs) || !fs.statSync(newAbs).isFile() || !isContainedRealPath(newAbs, projectRoot)) {
        rejectedReasons.push(
          `[${cap}] migrate-contract "${mig.from} -> ${mig.to}" rejected: target file does not exist inside repository root.`
        );
        continue;
      }
      const newCount = countTestsInFile(newAbs);
      if (newCount < 1) {
        rejectedReasons.push(
          `[${cap}] migrate-contract "${mig.from} -> ${mig.to}" rejected: target test file has 0 active test cases.`
        );
        continue;
      }
      if (!hasValidRemoved && newCount < oldBinding.baselineTestCount) {
        rejectedReasons.push(
          `[${cap}] migrate-contract "${mig.from} -> ${mig.to}" rejected: test count shrank (${oldBinding.baselineTestCount} -> ${newCount}) without valid ## REMOVED Requirements.`
        );
        continue;
      }
      seenFromKeys.add(fromKey);
      stagedMigrations.push({
        capability: cap,
        from: oldBinding.file,
        to: mig.to,
        oldBaselineCount: oldBinding.baselineTestCount,
        newTestCount: newCount,
        hasRemovedRequirements: hasValidRemoved
      });
    }

    // Aggregate many-to-one migrations sharing the same target `to`: without valid REMOVED,
    // target test count MUST be >= SUM of all merged old baselines (prevents halving 3+3 -> 3!).
    const byTarget = new Map<string, AuditedContractMigration[]>();
    for (const m of stagedMigrations) {
      const tk = contractPathCompareKey(m.to);
      const list = byTarget.get(tk) ?? [];
      list.push(m);
      byTarget.set(tk, list);
    }
    for (const group of byTarget.values()) {
      const totalOld = group.reduce((sum, item) => sum + item.oldBaselineCount, 0);
      const targetNewCount = group[0]!.newTestCount;
      if (!hasValidRemoved && group.length > 1 && targetNewCount < totalOld) {
        rejectedReasons.push(
          `[${cap}] many-to-one migrate-contract -> "${group[0]!.to}" rejected: combined baseline shrank (${totalOld} -> ${targetNewCount}) without valid ## REMOVED Requirements.`
        );
        continue;
      }
      migrations.push(...group);
    }

    for (const ret of rawDirectives.retirements) {
      if (!hasValidRemoved) {
        rejectedReasons.push(
          `[${cap}] retire-contract "${ret.file}" rejected: requires valid ## REMOVED Requirements matching an existing living requirement.`
        );
        continue;
      }
      const oldBinding = capContractMap.get(contractPathCompareKey(ret.file));
      if (!oldBinding) {
        rejectedReasons.push(
          `[${cap}] retire-contract "${ret.file}" rejected: "${ret.file}" is not bound in spec-index.json for "${cap}".`
        );
        continue;
      }
      const compactReason = ret.reason.replace(/\s+/g, '');
      const compactFile = ret.file.replace(/\s+/g, '');
      if (
        compactReason.length < 8 ||
        ret.reason.trim().toLowerCase() === ret.file.trim().toLowerCase() ||
        compactReason.toLowerCase() === compactFile.toLowerCase()
      ) {
        rejectedReasons.push(
          `[${cap}] retire-contract "${ret.file}" rejected: reason must be >= 8 non-space chars and cannot merely echo the file path.`
        );
        continue;
      }
      retirements.push({
        capability: cap,
        file: oldBinding.file,
        reason: ret.reason,
        oldBaselineCount: oldBinding.baselineTestCount
      });
    }
  }

  return { migrations, retirements, rejectedReasons };
}

/**
 * Atomically updates `specrule/spec-index.json` when specs are synced or archived.
 * Tracks git-changed production files, renames (`-M` aliases), directory prefixes,
 * extracted Invariants, cross-language bound `contractTests` with case-count baselines,
 * audited contract migrations/retirements, and the latest <=3 change decisions per capability.
 */
export function updateSpecIndex(
  projectRoot: string,
  options: UpdateSpecIndexOptions
): SpecIndexFile {
  const index = loadSpecIndex(projectRoot);
  const now = new Date().toISOString();
  const gitTouched = collectGitTouchedFiles(projectRoot, options.mergedCommits);

  const docPaths: string[] = [];
  const priorityTestFiles: string[] = [];
  const fallbackTracedTestFiles: string[] = [];
  if (options.changeDir && fs.existsSync(options.changeDir)) {
    for (const doc of ['proposal.md', 'tasks.md', 'design.md', 'spec.md']) {
      const abs = path.join(options.changeDir, doc);
      if (fs.existsSync(abs)) {
        try {
          docPaths.push(...extractMentionedPathsFromText(fs.readFileSync(abs, 'utf8')));
        } catch {}
      }
    }
    try {
      for (const pf of collectChangePriorityTestFiles(projectRoot, options.changeId)) {
        priorityTestFiles.push(pf);
      }
      const trace = scanScenarioTraceability(projectRoot, options.changeId);
      for (const pf of trace.priorityMappedFiles) {
        priorityTestFiles.push(pf);
      }
      for (const m of trace.mapped) {
        if (!m.skipped && m.file && !m.fromPriority) {
          const norm = toPosixPath(m.file).replace(/^\.\//, '');
          if (norm && !norm.startsWith('..') && !path.isAbsolute(norm) && isTestSourcePath(norm)) {
            fallbackTracedTestFiles.push(norm);
          }
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  // Re-validate audited contract migrations/retirements right at archive/sync time (closes verify->archive tamper window)
  const auditedDirectives = validateChangeContractDirectives(projectRoot, options.changeId, index);

  const combinedPaths = Array.from(
    new Set([
      ...gitTouched.paths,
      ...(options.explicitPaths ?? []).map(toPosixPath).filter(isProductionSourcePath),
      ...docPaths
    ])
  ).sort();

  // Strictly bind ONLY change-scoped test files (git-touched, RED receipt, mergedCommits, touchGlobs,
  // or explicit `<!-- specrule-contracts: ... -->`). Full-repo fallback trace matches NEVER pollute `contractTests`.
  const effectiveTracedTests = Array.from(
    new Set<string>([...gitTouched.testFiles, ...priorityTestFiles])
  );

  for (const cap of options.capabilities) {
    const livingPath = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
    if (!fs.existsSync(livingPath)) continue;

    const markdown = fs.readFileSync(livingPath, 'utf8');
    const { invariants, keywords } = extractInvariantsAndKeywords(cap, markdown);
    const specMentioned = extractMentionedPathsFromText(markdown);
    const declaredContracts = extractDeclaredContractsFromSpec(markdown);

    const existing = index.capabilities[cap];
    const rawMergedPaths = Array.from(
      new Set([...(existing?.paths ?? []), ...combinedPaths, ...specMentioned])
    ).sort();
    // Prune physically deleted production paths into aliases so dead paths never linger as zombies
    const mergedPaths: string[] = [];
    const prunedAliases: string[] = [];
    for (const p of rawMergedPaths) {
      if (fs.existsSync(path.join(projectRoot, ...p.split('/')))) {
        mergedPaths.push(p);
      } else {
        prunedAliases.push(p);
      }
    }
    const mergedAliases = Array.from(
      new Set([...(existing?.aliases ?? []), ...gitTouched.aliases, ...prunedAliases])
    ).sort();
    const dirPrefixes = computeDirPrefixes(mergedPaths);

    // Apply audited migrations & retirements for this capability
    const capMigrations = auditedDirectives.migrations.filter((m) => m.capability === cap);
    const capRetirements = auditedDirectives.retirements.filter((r) => r.capability === cap);
    const retiredOrMigratedOld = new Set<string>([
      ...capMigrations.map((m) => normalizeContractDirectiveRel(m.from)),
      ...capRetirements.map((r) => normalizeContractDirectiveRel(r.file))
    ]);

    // Merge contract test baselines (v2 entries preserve highest observed non-zero baseline;
    // legacy v1 entries recalibrate cleanly to exact v2 count + counterVersion: 2 on refresh)
    const contractMap = new Map<string, ContractTestBaseline>();
    for (const c of existing?.contractTests ?? []) {
      const normFile = normalizeContractDirectiveRel(c.file);
      if (retiredOrMigratedOld.has(normFile)) continue;
      contractMap.set(c.file, { ...c });
    }
    for (const mig of capMigrations) {
      contractMap.set(mig.to, {
        file: mig.to,
        baselineTestCount: mig.newTestCount,
        counterVersion: 2
      });
    }
    for (const testRel of new Set([...declaredContracts, ...effectiveTracedTests])) {
      const cleanRel = toPosixPath(testRel).replace(/^\.\//, '');
      if (!cleanRel || cleanRel.startsWith('..') || path.isAbsolute(cleanRel)) continue;
      if (retiredOrMigratedOld.has(normalizeContractDirectiveRel(cleanRel))) continue;
      const absTest = path.join(projectRoot, ...cleanRel.split('/'));
      if (!fs.existsSync(absTest)) continue;
      const count = countTestsInFile(absTest);
      if (count > 0) {
        const prev = contractMap.get(cleanRel);
        const baselineTestCount =
          prev && (prev.counterVersion ?? 1) >= 2
            ? Math.max(prev.baselineTestCount, count)
            : count;
        contractMap.set(cleanRel, {
          file: cleanRel,
          baselineTestCount,
          counterVersion: 2
        });
      }
    }
    const contractTests: ContractTestBaseline[] = Array.from(contractMap.values()).sort((a, b) =>
      a.file.localeCompare(b.file)
    );

    const priorDecisions = (existing?.recentDecisions ?? []).filter(
      (d) => d.changeId !== options.changeId
    );
    const recentDecisions: SpecDecisionEntry[] = [
      {
        changeId: options.changeId,
        summary: options.summary,
        updatedAt: now
      },
      ...priorDecisions
    ].slice(0, 3);

    index.capabilities[cap] = {
      capability: cap,
      specPath: `specrule/specs/${cap}/spec.md`,
      paths: mergedPaths,
      dirPrefixes,
      aliases: mergedAliases,
      invariants,
      keywords,
      contractTests,
      recentDecisions,
      updatedAt: now
    };
  }

  index.updatedAt = now;
  writeFileAtomically(
    getSpecIndexPath(projectRoot),
    `${JSON.stringify(index, null, 2)}\n`
  );
  return index;
}

function buildStoreIndexEntries(
  projectRoot: string,
  config: SpecRuleConfig
): { entries: SpecIndexEntry[]; warnings: string[]; missingStores: string[] } {
  const loaded = loadCachedStoreSpecs(projectRoot, config);
  const now = new Date().toISOString();
  const entries: SpecIndexEntry[] = [];

  for (const spec of loaded.specs) {
    const { invariants, keywords } = extractInvariantsAndKeywords(spec.capability, spec.markdown);
    const mentioned = extractMentionedPathsFromText(spec.markdown);
    entries.push({
      capability: spec.namespacedCapability,
      specPath: spec.relCachePath,
      source: spec.sourceTag,
      readOnly: true,
      paths: mentioned,
      dirPrefixes: computeDirPrefixes(mentioned),
      aliases: [],
      invariants,
      keywords,
      contractTests: [],
      recentDecisions: [],
      updatedAt: now
    });
  }
  return {
    entries,
    warnings: loaded.warnings,
    missingStores: loaded.missingStores
  };
}

/**
 * Indexes cached read-only external stores into `specrule/spec-index.json` under `store:<name>/`
 * while preserving all local living-spec entries untouched.
 */
export function syncExternalStoresIntoSpecIndex(
  projectRoot: string,
  config: SpecRuleConfig
): SpecIndexFile {
  const indexPath = getSpecIndexPath(projectRoot);
  const index = loadSpecIndex(projectRoot);
  let removedAny = false;
  // Remove stale external `store:*` entries before re-adding active synced ones
  for (const key of Object.keys(index.capabilities)) {
    if (key.startsWith('store:')) {
      delete index.capabilities[key];
      removedAny = true;
    }
  }
  const { entries } = buildStoreIndexEntries(projectRoot, config);
  for (const entry of entries) {
    index.capabilities[entry.capability] = entry;
  }
  if (entries.length > 0 || removedAny) {
    index.updatedAt = new Date().toISOString();
    writeFileAtomically(indexPath, `${JSON.stringify(index, null, 2)}\n`);
  }
  return index;
}

function buildEffectiveEntries(projectRoot: string): {
  entries: SpecIndexEntry[];
  storeWarnings: string[];
  missingStores: string[];
} {
  const index = loadSpecIndex(projectRoot);
  const livingDir = getLivingSpecsDir(projectRoot);
  const map = new Map<string, SpecIndexEntry>();

  for (const [cap, entry] of Object.entries(index.capabilities)) {
    if (cap.startsWith('store:')) continue;
    const abs = path.join(livingDir, cap, 'spec.md');
    if (fs.existsSync(abs)) {
      map.set(cap, entry);
    }
  }

  if (fs.existsSync(livingDir)) {
    for (const entry of fs.readdirSync(livingDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const cap = entry.name;
      const abs = path.join(livingDir, cap, 'spec.md');
      if (!fs.existsSync(abs)) continue;
      const markdown = fs.readFileSync(abs, 'utf8');
      const { invariants, keywords } = extractInvariantsAndKeywords(cap, markdown);
      const specMentioned = extractMentionedPathsFromText(markdown);
      const declaredContracts: ContractTestBaseline[] = extractDeclaredContractsFromSpec(markdown)
        .filter((f) => fs.existsSync(path.join(projectRoot, ...f.split('/'))))
        .map((file) => ({
          file,
          baselineTestCount: countTestsInFile(path.join(projectRoot, ...file.split('/'))),
          counterVersion: 2
        }));

      const existing = map.get(cap);
      if (existing) {
        const mergedContracts = new Map<string, ContractTestBaseline>();
        for (const c of existing.contractTests ?? []) {
          mergedContracts.set(c.file, { ...c });
        }
        for (const c of declaredContracts) {
          const prev = mergedContracts.get(c.file);
          if (!prev) {
            mergedContracts.set(c.file, c);
          } else if ((prev.counterVersion ?? 1) >= 2) {
            mergedContracts.set(c.file, {
              file: c.file,
              baselineTestCount: Math.max(prev.baselineTestCount, c.baselineTestCount),
              counterVersion: Math.max(prev.counterVersion ?? 2, c.counterVersion ?? 2)
            });
          }
          // Legacy v1 entries (counterVersion < 2) are preserved verbatim until recalibrated by updateSpecIndex.
        }
        map.set(cap, {
          ...existing,
          invariants: invariants.length > 0 ? invariants : existing.invariants,
          keywords: Array.from(new Set([...(existing.keywords ?? []), ...keywords])).sort(),
          contractTests: Array.from(mergedContracts.values())
        });
      } else {
        map.set(cap, {
          capability: cap,
          specPath: `specrule/specs/${cap}/spec.md`,
          paths: specMentioned,
          dirPrefixes: computeDirPrefixes(specMentioned),
          aliases: [],
          invariants,
          keywords,
          contractTests: declaredContracts,
          recentDecisions: [],
          updatedAt: new Date(fs.statSync(abs).mtimeMs).toISOString()
        });
      }
    }
  }

  const config = loadConfig(projectRoot);
  const storeCtx = buildStoreIndexEntries(projectRoot, config);
  for (const sEntry of storeCtx.entries) {
    map.set(sEntry.capability, sEntry);
  }

  return {
    entries: Array.from(map.values()).sort((a, b) => a.capability.localeCompare(b.capability)),
    storeWarnings: storeCtx.warnings,
    missingStores: storeCtx.missingStores
  };
}

function tokenizeTargetPath(relPath: string): string[] {
  const clean = toPosixPath(relPath).replace(/^\.\//, '').toLowerCase();
  const withoutExt = clean.replace(/\.[a-z0-9]+$/i, '');
  const tokens = withoutExt.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const extra: string[] = [];
  for (const t of tokens) {
    if (t.endsWith('s') && t.length >= 4) extra.push(t.slice(0, -1));
  }
  return Array.from(new Set([...tokens, ...extra]));
}

function matchEntryAgainstTargets(
  entry: SpecIndexEntry,
  normalizedTargets: string[],
  targetTokens: Set<string>,
  projectRoot: string
): string | null {
  for (const target of normalizedTargets) {
    if (entry.paths.some((p) => p.toLowerCase() === target)) {
      return `exact path (${target})`;
    }
    if (entry.aliases.some((a) => a.toLowerCase() === target)) {
      return `renamed alias (${target})`;
    }
    const targetPrefix = target.endsWith('/') ? target : `${target}/`;
    if (
      entry.paths.some((p) => p.toLowerCase().startsWith(targetPrefix)) ||
      entry.dirPrefixes.some((dp) => target.startsWith(dp.toLowerCase()))
    ) {
      return `directory prefix (${target})`;
    }
  }

  const capForTokens = entry.capability.startsWith('store:')
    ? entry.capability.slice(entry.capability.indexOf('/') + 1)
    : entry.capability;
  const capParts = capForTokens.toLowerCase().split(/[-_./:]+/).filter((p) => p.length >= 3);
  for (const cp of capParts) {
    if (targetTokens.has(cp)) {
      return `module match ("${cp}")`;
    }
  }

  const kwSet = new Set(entry.keywords.map((k) => k.toLowerCase()));
  for (const tok of targetTokens) {
    if (kwSet.has(tok) && !['src', 'lib', 'app', 'index', 'types', 'utils', 'test', 'tests', 'spec'].includes(tok)) {
      return `spec keyword ("${tok}")`;
    }
  }

  for (const target of normalizedTargets) {
    const abs = path.join(projectRoot, ...target.split('/'));
    if (!fs.existsSync(abs)) continue;
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size > 64 * 1024) continue;
      const content = fs.readFileSync(abs, 'utf8').toLowerCase();
      for (const kw of entry.keywords) {
        if (kw.length >= 6 && /^[a-z][a-z0-9_]+$/i.test(kw) && content.includes(kw.toLowerCase())) {
          return `symbol reference (\`${kw}\` in ${target})`;
        }
      }
    } catch {}
  }

  return null;
}

function collectActiveChangeOverlaps(
  projectRoot: string,
  matchedCaps: Set<string>
): ActiveChangeOverlap[] {
  const changesDir = getChangesDir(projectRoot);
  if (!fs.existsSync(changesDir)) return [];
  const overlaps: ActiveChangeOverlap[] = [];
  for (const entry of fs.readdirSync(changesDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'archive' || entry.name === 'abandoned') continue;
    const changeDir = getChangeDir(projectRoot, entry.name);
    const caps = listDeltaSpecCapabilities(changeDir);
    if (matchedCaps.size === 0 || caps.some((c) => matchedCaps.has(c))) {
      overlaps.push({ changeId: entry.name, capabilities: caps });
    }
  }
  return overlaps.sort((a, b) => a.changeId.localeCompare(b.changeId));
}

export function querySpecContext(
  projectRoot: string,
  rawPaths: string[] = [],
  options: { lang?: ResolvedLanguage; maxLines?: number } = {}
): SpecContextQueryResult {
  const lang: ResolvedLanguage = options.lang ?? 'en';
  const maxLines = Math.max(20, options.maxLines ?? 80);
  const { entries: allEntries, storeWarnings, missingStores } = buildEffectiveEntries(projectRoot);

  let queryPaths = rawPaths
    .map((p) => toPosixPath(p.trim()).replace(/^\.\//, ''))
    .filter(Boolean);
  let autoDetectedFromGit = false;

  if (queryPaths.length === 0) {
    const touched = collectGitTouchedFiles(projectRoot).paths;
    if (touched.length > 0) {
      queryPaths = touched;
      autoDetectedFromGit = true;
    }
  }

  const matchedSpecs: MatchedSpecContext[] = [];
  if (queryPaths.length === 0) {
    for (const entry of allEntries) {
      matchedSpecs.push({
        capability: entry.capability,
        specPath: entry.specPath,
        ...(entry.source ? { source: entry.source } : {}),
        ...(entry.readOnly ? { readOnly: entry.readOnly } : {}),
        matchReason: 'workspace overview',
        invariants: entry.invariants,
        contractTests: entry.contractTests ?? [],
        recentDecisions: entry.recentDecisions,
        indexedPaths: entry.paths
      });
    }
  } else {
    const normalizedTargets = queryPaths.map((p) => p.toLowerCase());
    const targetTokens = new Set<string>();
    for (const t of normalizedTargets) {
      for (const tok of tokenizeTargetPath(t)) targetTokens.add(tok);
    }

    for (const entry of allEntries) {
      const reason = matchEntryAgainstTargets(
        entry,
        normalizedTargets,
        targetTokens,
        projectRoot
      );
      if (reason) {
        matchedSpecs.push({
          capability: entry.capability,
          specPath: entry.specPath,
          ...(entry.source ? { source: entry.source } : {}),
          ...(entry.readOnly ? { readOnly: entry.readOnly } : {}),
          matchReason: reason,
          invariants: entry.invariants,
          contractTests: entry.contractTests ?? [],
          recentDecisions: entry.recentDecisions,
          indexedPaths: entry.paths
        });
      }
    }
  }

  const matchedCapSet = new Set(matchedSpecs.map((m) => m.capability));
  const activeOverlaps = collectActiveChangeOverlaps(projectRoot, matchedCapSet);

  const isZh = lang === 'zh-CN';
  const lines: string[] = [];
  const scopeLabel =
    queryPaths.length === 0
      ? isZh
        ? '全局主规范概览'
        : 'workspace overview'
      : `${queryPaths.slice(0, 6).join(', ')}${queryPaths.length > 6 ? ` (+${queryPaths.length - 6})` : ''}${autoDetectedFromGit ? ' [git]' : ''}`;

  lines.push(
    isZh
      ? `[SpecRule 规范雷达] 命中 ${matchedSpecs.length}/${allEntries.length} 项活规范 | 目标: ${scopeLabel}`
      : `[SpecRule Context Radar] Matched ${matchedSpecs.length}/${allEntries.length} living spec(s) | Scope: ${scopeLabel}`
  );

  if (matchedSpecs.length === 0) {
    lines.push(
      isZh
        ? '  (未命中关联活规范；若需全量查看请直接运行 `specrule list --specs`)'
        : '  (No matching living specs; run `specrule list --specs` to inspect all specs)'
    );
  } else {
    for (const m of matchedSpecs) {
      const contractsTag =
        m.contractTests.length > 0
          ? ` | contracts: ${m.contractTests.map((c) => `${c.file}(>=${c.baselineTestCount})`).join(', ')}`
          : '';
      lines.push(`- [${m.capability}] ${m.specPath} (${m.matchReason}${contractsTag})`);
      for (const inv of m.invariants.slice(0, 5)) {
        lines.push(`    * ${inv}`);
      }
      if (m.invariants.length > 5) {
        lines.push(`    * ... (+${m.invariants.length - 5} more — read ${m.specPath})`);
      }
      if (m.recentDecisions.length > 0) {
        const decStr = m.recentDecisions
          .map((d) => `${d.changeId}: ${d.summary}`)
          .join(' | ');
        lines.push(`    @ ${isZh ? '近期决策' : 'Recent'}: ${decStr}`);
      }
    }
  }

  if (activeOverlaps.length > 0) {
    const overlapStr = activeOverlaps
      .map((o) =>
        o.capabilities.length > 0 ? `${o.changeId}(${o.capabilities.join(',')})` : o.changeId
      )
      .join(', ');
    lines.push(
      `${isZh ? '活跃变更重叠提醒' : 'Active change overlap'}: ${overlapStr}`
    );
  }

  for (const sw of storeWarnings) {
    lines.push(`! ${sw}`);
  }

  const bounded =
    lines.length > maxLines
      ? [
          ...lines.slice(0, maxLines - 1),
          `... [truncated to ${maxLines} lines — read listed specrule/specs/*/spec.md directly]`
        ]
      : lines;

  return {
    queryPaths,
    autoDetectedFromGit,
    matchedSpecs,
    activeOverlaps,
    totalLivingSpecs: allEntries.length,
    storeWarnings,
    missingStores,
    renderedLines: bounded,
    renderedText: bounded.join('\n')
  };
}

/**
 * Verifies that bound living-spec contract test files intersecting changed production files
 * (or capabilities touched by `options.changeId`) have NOT been silently deleted or reduced
 * below their indexed case baseline (`CONTRACT_TEST_SHRINK`), while honoring audited
 * `specrule-migrate-contract` / `specrule-retire-contract` directives in `MODIFIED`/`REMOVED` delta specs.
 */
export function checkLivingContractIntegrity(
  projectRoot: string,
  changedProdFiles: string[],
  options: { changeId?: string } = {}
): LivingContractIntegrityResult {
  const ctx =
    changedProdFiles.length > 0
      ? querySpecContext(projectRoot, changedProdFiles)
      : querySpecContext(projectRoot, []);

  const index = loadSpecIndex(projectRoot);
  const audited = options.changeId
    ? validateChangeContractDirectives(projectRoot, options.changeId, index)
    : { migrations: [], retirements: [], rejectedReasons: [] };

  // Also include capabilities explicitly declared in changeId's delta specs so destructive
  // refactors that rename/delete all old prod files still get audited properly.
  const matchedByCap = new Map<string, MatchedSpecContext>();
  for (const spec of ctx.matchedSpecs) {
    matchedByCap.set(spec.capability, spec);
  }
  if (options.changeId) {
    const changeDir = getChangeDir(projectRoot, options.changeId);
    for (const cap of listDeltaSpecCapabilities(changeDir)) {
      if (matchedByCap.has(cap)) continue;
      const entry = index.capabilities[cap];
      if (!entry) continue;
      matchedByCap.set(cap, {
        capability: cap,
        specPath: entry.specPath,
        source: entry.source,
        readOnly: entry.readOnly,
        matchReason: 'delta-capability',
        invariants: entry.invariants,
        contractTests: entry.contractTests ?? [],
        recentDecisions: entry.recentDecisions,
        indexedPaths: entry.paths
      });
    }
  }

  const gitCtx = resolveGitProjectContext(projectRoot);
  const violations: LivingContractViolation[] = [];
  const matchedInvariants: string[] = [];
  let checkedContracts = 0;

  for (const spec of matchedByCap.values()) {
    for (const inv of spec.invariants.slice(0, 3)) {
      matchedInvariants.push(`[${spec.capability}] ${inv}`);
    }
    const capMigratedOld = new Set(
      audited.migrations
        .filter((m) => m.capability === spec.capability)
        .map((m) => normalizeContractDirectiveRel(m.from))
    );
    const capRetiredOld = new Set(
      audited.retirements
        .filter((r) => r.capability === spec.capability)
        .map((r) => normalizeContractDirectiveRel(r.file))
    );

    for (const contract of spec.contractTests) {
      checkedContracts++;
      const normContractFile = normalizeContractDirectiveRel(contract.file);
      if (capMigratedOld.has(normContractFile) || capRetiredOld.has(normContractFile)) {
        continue;
      }

      const migrateHint =
        ` For an authorized refactor/removal, declare ## MODIFIED/REMOVED Requirements in your delta spec with ` +
        `\`<!-- specrule-migrate-contract: ${contract.file} -> tests/<new>.test.ts -->\` or ` +
        `\`<!-- specrule-retire-contract: ${contract.file} | <reason> -->\`.`;

      let abs = path.join(projectRoot, ...contract.file.split('/'));
      if (!fs.existsSync(abs) && gitCtx.isGit && gitCtx.relPrefix) {
        // Backward compatibility for legacy repo-root-prefixed contractTests in Monorepo subdirs
        const stripped = toProjectRelPath(contract.file, gitCtx.relPrefix);
        if (stripped) {
          const fallbackAbs = path.join(projectRoot, ...stripped.split('/'));
          if (fs.existsSync(fallbackAbs)) {
            abs = fallbackAbs;
          }
        }
      }
      if (!fs.existsSync(abs)) {
        violations.push({
          capability: spec.capability,
          file: contract.file,
          code: 'CONTRACT_TEST_SHRINK',
          message: `Living-spec contract test "${contract.file}" bound to "${spec.capability}" was DELETED (expected >= ${contract.baselineTestCount} test(s)).${migrateHint}`
        });
        continue;
      }
      let currentContent = '';
      try {
        currentContent = fs.readFileSync(abs, 'utf8');
      } catch {
        currentContent = '';
      }
      const currentCount = countTestCases(currentContent, abs);
      if (currentCount < contract.baselineTestCount) {
        // Legacy v1 baseline compatibility: if an unversioned v1 baseline drops solely because v2
        // strips comments/skips while the frozen v1 count has NOT shrunk, allow seamless migration
        // without false-blocking; real test deletions still fail frozen v1 count and block.
        const isLegacyV1 = (contract.counterVersion ?? 1) < 2;
        const legacyCount = isLegacyV1 ? countTestCasesLegacyV1(currentContent) : currentCount;
        if (!isLegacyV1 || legacyCount < contract.baselineTestCount) {
          violations.push({
            capability: spec.capability,
            file: contract.file,
            code: 'CONTRACT_TEST_SHRINK',
            message: `Living-spec contract test "${contract.file}" bound to "${spec.capability}" shrank (${contract.baselineTestCount} -> ${currentCount} test(s)). Restoring or explicitly migrating the spec is required.${migrateHint}`
          });
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    checkedContracts,
    violations,
    matchedInvariants,
    appliedMigrations: audited.migrations,
    appliedRetirements: audited.retirements
  };
}

interface ParsedForbidRule {
  source: string;
  rawDirective: string;
  pattern: string;
  flags: string;
  reason: string;
  regex: RegExp | null;
  invalidReason?: string;
}

const MAX_FORBID_PATTERN_LEN = 200;
const MAX_FORBID_HUNK_SCAN_LEN = 4096;

function isSafeForbidRegex(pattern: string, flags: string): { safe: boolean; reason?: string } {
  if (!pattern) return { safe: false, reason: 'empty pattern' };
  if (pattern.length > MAX_FORBID_PATTERN_LEN) {
    return { safe: false, reason: `pattern exceeds ${MAX_FORBID_PATTERN_LEN} chars` };
  }
  if (!/^[im]*$/.test(flags)) {
    return { safe: false, reason: `unsupported regex flags "${flags}" (allowed: i, m)` };
  }
  if (/\\[1-9]/.test(pattern)) {
    return { safe: false, reason: 'backreferences are forbidden in specrule-forbid rules' };
  }
  // Scan character-by-character tracking char classes & parenthesized groups to detect nested
  // quantifiers (e.g. `(a+)+`, `([a-z]+)*`, `a++`) and quantified alternations (e.g. `(a|aa)+`).
  const groupStack: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [];
  let inCharClass = false;
  let prevWasQuantifier = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '\\') {
      prevWasQuantifier = false;
      i++;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      prevWasQuantifier = false;
      continue;
    }
    if (ch === '(') {
      groupStack.push({ hasQuantifier: false, hasAlternation: false });
      prevWasQuantifier = false;
      continue;
    }
    if (ch === '|') {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1]!.hasAlternation = true;
      }
      prevWasQuantifier = false;
      continue;
    }
    if (ch === ')') {
      const grp = groupStack.pop();
      // Check if this closing group is immediately followed by a repeating quantifier (+, *, {m,n})
      const next = pattern[i + 1] ?? '';
      let groupQuantified = false;
      if (next === '+' || next === '*') {
        groupQuantified = true;
      } else if (next === '{') {
        const braceEnd = pattern.indexOf('}', i + 2);
        if (braceEnd !== -1) {
          const inner = pattern.slice(i + 2, braceEnd);
          const m = inner.match(/^(\d+)(?:,(\d*))?$/);
          if (m) {
            const min = Number(m[1]);
            const max = m[2] === undefined ? min : m[2] === '' ? Infinity : Number(m[2]);
            if (max > 1) groupQuantified = true;
          }
        }
      }
      if (grp && groupQuantified && (grp.hasQuantifier || grp.hasAlternation)) {
        return {
          safe: false,
          reason: 'ReDoS-prone quantified group containing inner quantifier or alternation'
        };
      }
      if (grp && groupStack.length > 0) {
        const parent = groupStack[groupStack.length - 1]!;
        if (grp.hasQuantifier || groupQuantified) parent.hasQuantifier = true;
        if (grp.hasAlternation) parent.hasAlternation = true;
      }
      prevWasQuantifier = false;
      continue;
    }
    if (ch === '+' || ch === '*' || ch === '?' || ch === '{') {
      if (ch === '{') {
        const braceEnd = pattern.indexOf('}', i + 1);
        if (braceEnd !== -1 && /^\d+(?:,\d*)?$/.test(pattern.slice(i + 1, braceEnd))) {
          if (prevWasQuantifier) {
            return { safe: false, reason: 'nested consecutive quantifiers are forbidden' };
          }
          if (groupStack.length > 0) {
            groupStack[groupStack.length - 1]!.hasQuantifier = true;
          }
          prevWasQuantifier = true;
          i = braceEnd;
          continue;
        }
        prevWasQuantifier = false;
        continue;
      }
      // Allow single non-greedy `?` modifier right after `+`/`*`/`{...}`/`?`, or group prefix `(?`
      if (ch === '?') {
        const prevCh = i > 0 ? pattern[i - 1]! : '';
        if (prevCh === '(') {
          prevWasQuantifier = false;
          continue;
        }
        if (prevWasQuantifier) {
          prevWasQuantifier = false;
          continue;
        }
        // Standalone optional quantifier (`a?` / `{0,1}`): mark enclosing group as quantified (catches `(a?){25}a{25}`)
        if (groupStack.length > 0) {
          groupStack[groupStack.length - 1]!.hasQuantifier = true;
        }
        prevWasQuantifier = true;
        continue;
      }
      if (prevWasQuantifier && (ch === '+' || ch === '*')) {
        return { safe: false, reason: 'nested consecutive quantifiers are forbidden' };
      }
      if (ch === '+' || ch === '*') {
        if (groupStack.length > 0) {
          groupStack[groupStack.length - 1]!.hasQuantifier = true;
        }
        prevWasQuantifier = true;
      } else {
        prevWasQuantifier = false;
      }
      continue;
    }
    prevWasQuantifier = false;
  }
  return { safe: true };
}

function parseForbidDirectiveBody(
  body: string
): { pattern: string; flags: string; reason: string } | null {
  if (!body.startsWith('/')) return null;
  let closeSlash = -1;
  let inCharClass = false;
  for (let i = 1; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === '\\') {
      i++;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '/') {
      closeSlash = i;
      break;
    }
  }
  if (closeSlash <= 1) return null;
  const pattern = body.slice(1, closeSlash);
  const tail = body.slice(closeSlash + 1);
  const tailMatch = tail.match(/^([A-Za-z]*)\s*\|\s*(.+)$/);
  if (!tailMatch) return null;
  return {
    pattern,
    flags: tailMatch[1] ?? '',
    reason: tailMatch[2]!.trim()
  };
}

function extractForbidRulesFromMarkdown(source: string, markdown: string): ParsedForbidRule[] {
  const rules: ParsedForbidRule[] = [];
  const cleanedMd = maskMarkdownCodeForInlineDirectives(markdown);
  const re = /<!--\s*specrule-forbid\s*:\s*([\s\S]*?)-->/gi;
  for (const m of cleanedMd.matchAll(re)) {
    const body = (m[1] ?? '').trim();
    const rawDirective = m[0]!.trim();
    const parsed = parseForbidDirectiveBody(body);
    if (!parsed) {
      rules.push({
        source,
        rawDirective,
        pattern: body,
        flags: '',
        reason: 'Malformed specrule-forbid directive',
        regex: null,
        invalidReason: 'Expected syntax: <!-- specrule-forbid: /pattern/flags | reason -->'
      });
      continue;
    }
    const { pattern, flags, reason } = parsed;
    const safety = isSafeForbidRegex(pattern, flags);
    if (!safety.safe) {
      rules.push({
        source,
        rawDirective,
        pattern,
        flags,
        reason,
        regex: null,
        invalidReason: safety.reason
      });
      continue;
    }
    try {
      const compiled = new RegExp(pattern, flags);
      rules.push({
        source,
        rawDirective,
        pattern,
        flags,
        reason,
        regex: compiled
      });
    } catch (err) {
      rules.push({
        source,
        rawDirective,
        pattern,
        flags,
        reason,
        regex: null,
        invalidReason: err instanceof Error ? err.message : String(err)
      });
    }
  }
  return rules;
}

interface AddedDiffHunk {
  file: string;
  startLine: number;
  lines: string[];
}

function collectAddedProdDiffHunks(
  projectRoot: string,
  prodFiles: string[],
  options: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
  } = {}
): AddedDiffHunk[] {
  const hunks: AddedDiffHunk[] = [];
  const gitCtx = resolveGitProjectContext(projectRoot);
  const coveredFiles = new Set<string>();
  const hasMergedCommits = Boolean(options.mergedCommits && options.mergedCommits.length > 0);
  const baseline = resolveVerifiedBaselineDiffRange(projectRoot, options.changeId, {
    baseSha: options.baseSha,
    baseTree: options.baseTree,
    hasMergedCommits
  });

  const parseUnifiedZeroDiff = (rawDiff: string) => {
    let currentFile: string | null = null;
    let currentHunk: AddedDiffHunk | null = null;
    let curLine = 0;
    let inHunk = false;

    const flush = () => {
      if (currentHunk && currentHunk.lines.length > 0) {
        hunks.push(currentHunk);
      }
      currentHunk = null;
    };

    for (const rawLine of rawDiff.replace(/\r\n/g, '\n').split('\n')) {
      if (rawLine.startsWith('diff --git ')) {
        flush();
        currentFile = null;
        inHunk = false;
        continue;
      }
      if (!inHunk && rawLine.startsWith('+++ b/')) {
        flush();
        const gitRel = rawLine.slice(6).trim();
        const projRel = toProjectRelPath(gitRel, gitCtx.relPrefix);
        currentFile = projRel && isProductionSourcePath(projRel) ? projRel : null;
        if (currentFile) coveredFiles.add(currentFile);
        continue;
      }
      if (rawLine.startsWith('@@ ')) {
        flush();
        const hm = rawLine.match(/\+(\d+)(?:,\d+)?/);
        curLine = hm ? Number(hm[1]) : 1;
        inHunk = true;
        continue;
      }
      if (!currentFile || !inHunk) continue;
      if (rawLine.startsWith('+')) {
        if (!currentHunk) {
          currentHunk = { file: currentFile, startLine: curLine, lines: [] };
        }
        currentHunk.lines.push(rawLine.slice(1));
        curLine++;
      } else {
        flush();
      }
    }
    flush();
  };

  if (gitCtx.isGit) {
    const diffArgSets: string[][] = gitCtx.hasHead
      ? [['-c', 'core.quotepath=false', 'diff', '-U0', '--no-ext-diff', '--no-textconv', 'HEAD']]
      : [
          ['-c', 'core.quotepath=false', 'diff', '-U0', '--no-ext-diff', '--no-textconv'],
          ['-c', 'core.quotepath=false', 'diff', '--cached', '-U0', '--no-ext-diff', '--no-textconv']
        ];
    if (baseline.diffArgs) {
      diffArgSets.push([
        '-c',
        'core.quotepath=false',
        'diff',
        '-U0',
        '--no-ext-diff',
        '--no-textconv',
        ...baseline.diffArgs
      ]);
    }
    for (const mc of resolveValidMergedCommits(projectRoot, options.mergedCommits)) {
      diffArgSets.push([
        '-c',
        'core.quotepath=false',
        'diff',
        '-U0',
        '--no-ext-diff',
        '--no-textconv',
        `${mc.baseSha}..${mc.mergeSha}`
      ]);
    }
    for (const args of diffArgSets) {
      try {
        const out = execFileSync('git', args, {
          cwd: projectRoot,
          encoding: 'utf8',
          maxBuffer: 20 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore']
        });
        if (out) parseUnifiedZeroDiff(out);
      } catch {
        // Skip unreachable diff range
      }
    }
  }

  // Also scan untracked / newly added production files not yet in git diff HEAD
  for (const rel of prodFiles) {
    const clean = toPosixPath(rel).replace(/^\.\//, '');
    if (!clean || !isProductionSourcePath(clean) || coveredFiles.has(clean)) continue;
    const abs = path.join(projectRoot, ...clean.split('/'));
    if (!fs.existsSync(abs)) continue;
    try {
      const content = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
      hunks.push({ file: clean, startLine: 1, lines: content.split('\n') });
    } catch {
      // Ignore unreadable file
    }
  }

  return hunks;
}

/**
 * Deterministic mechanical guardrail checker for `<!-- specrule-forbid: /regex/flags | reason -->`
 * declared in read-only external stores (`specrule/.stores/`) and baseline living specs
 * (`specrule/specs/`). Fails closed on invalid/ReDoS rules (`FORBID_INVALID_RULE`), baseline
 * rule tampering (`FORBID_RULE_TAMPER`), and production diff hits (`GUARDRAIL_VIOLATION`)
 * while never false-triggering on comments, test files, or repos with zero forbid rules.
 */
function hydrateBaselineOptionsFromMeta(
  projectRoot: string,
  options: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
  }
): {
  changeId?: string;
  baseSha?: string;
  baseTree?: string;
  mergedCommits?: readonly MergedCommitRecord[];
} {
  if (!options.changeId) return options;
  if (options.baseSha !== undefined || options.baseTree !== undefined) return options;
  const changeDir = getChangeDir(projectRoot, options.changeId);
  if (!fs.existsSync(changeDir)) return options;
  try {
    const meta = readChangeMetadata(changeDir, options.changeId);
    return {
      ...options,
      baseSha: meta.baseSha,
      baseTree: meta.baseTree,
      mergedCommits: options.mergedCommits ?? meta.mergedCommits
    };
  } catch {
    return options;
  }
}

export function checkForbidGuardrails(
  projectRoot: string,
  changedProdFiles: string[],
  rawOptions: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
  } = {}
): ForbidGuardrailResult {
  const options = hydrateBaselineOptionsFromMeta(projectRoot, rawOptions);
  const config = loadConfig(projectRoot);
  const violations: ForbidGuardrailViolation[] = [];
  const compiledRules: ParsedForbidRule[] = [];

  // 1. Collect rules from read-only cached external stores (`specrule/.stores/`)
  const loadedStores = loadCachedStoreSpecs(projectRoot, config);
  for (const spec of loadedStores.specs) {
    const rules = extractForbidRulesFromMarkdown(spec.namespacedCapability, spec.markdown);
    for (const r of rules) {
      if (r.regex) {
        compiledRules.push(r);
      } else {
        violations.push({
          code: 'FORBID_INVALID_RULE',
          source: r.source,
          rule: r.rawDirective,
          reason: r.invalidReason ?? 'Invalid specrule-forbid regex',
          message: `FORBID_INVALID_RULE (${r.source}): ${r.invalidReason ?? 'Invalid rule'} — ${r.rawDirective}`
        });
      }
    }
  }

  // 2. Collect baseline rules from living specs at BOTH change anchor (`baseSha`/`baseTree`) and `HEAD`
  //    so mid-change commits deleting `specrule-forbid` rules CANNOT whitewash FORBID_RULE_TAMPER!
  const gitCtx = resolveGitProjectContext(projectRoot);
  const livingDir = getLivingSpecsDir(projectRoot);
  const checkedLivingCaps = new Set<string>();
  const hasMergedCommits = Boolean(options.mergedCommits && options.mergedCommits.length > 0);
  const baselineForRules = resolveVerifiedBaselineDiffRange(projectRoot, options.changeId, {
    baseSha: options.baseSha,
    baseTree: options.baseTree,
    hasMergedCommits,
    gitCtx
  });

  const normalizeRuleKey = (r: ParsedForbidRule) => `/${r.pattern}/${r.flags}`;

  if (gitCtx.isGit && gitCtx.hasHead) {
    const livingRel = gitCtx.relPrefix ? `${gitCtx.relPrefix}specrule/specs` : 'specrule/specs';
    const revsToCheck: string[] = [];
    const anchorRev =
      baselineForRules.anchorSha && baselineForRules.anchorSha !== GIT_EMPTY_TREE_SHA
        ? baselineForRules.anchorSha
        : baselineForRules.anchorTree && baselineForRules.anchorTree !== GIT_EMPTY_TREE_SHA
          ? baselineForRules.anchorTree
          : null;
    if (anchorRev && anchorRev !== gitCtx.headSha) revsToCheck.push(anchorRev);
    revsToCheck.push('HEAD');

    const seenCapRuleGlobal = new Map<string, Set<string>>();
    const seenTamperViolations = new Set<string>();

    for (const rev of revsToCheck) {
      try {
        const revFilesRaw = execFileSync(
          'git',
          ['ls-tree', '-r', '--name-only', rev, '--', livingRel],
          { cwd: gitCtx.repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
        );
        for (const gitPath of revFilesRaw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
          if (!gitPath.endsWith('/spec.md')) continue;
          const projRel = toProjectRelPath(gitPath, gitCtx.relPrefix);
          if (!projRel) continue;
          const capMatch = projRel.match(/^specrule\/specs\/([^/]+)\/spec\.md$/);
          if (!capMatch) continue;
          const cap = capMatch[1]!;
          checkedLivingCaps.add(cap);

          let revMd = '';
          try {
            revMd = execFileSync('git', ['show', `${rev}:${gitPath}`], {
              cwd: gitCtx.repoRoot,
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore']
            });
          } catch {
            continue;
          }
          const revRules = extractForbidRulesFromMarkdown(`spec:${cap}`, revMd);
          const workingAbs = path.join(projectRoot, ...projRel.split('/'));
          const workingMd = fs.existsSync(workingAbs) ? fs.readFileSync(workingAbs, 'utf8') : '';
          const workingRules = extractForbidRulesFromMarkdown(`spec:${cap}`, workingMd);
          const workingRuleKeys = new Set(workingRules.map(normalizeRuleKey));
          let seenCapRuleKeys = seenCapRuleGlobal.get(cap);
          if (!seenCapRuleKeys) {
            seenCapRuleKeys = new Set<string>();
            seenCapRuleGlobal.set(cap, seenCapRuleKeys);
          }

          for (const hr of revRules) {
            const rk = normalizeRuleKey(hr);
            const firstSeen = !seenCapRuleKeys.has(rk);
            seenCapRuleKeys.add(rk);
            if (!workingRuleKeys.has(rk)) {
              const tamperKey = `${projRel}|${rk}`;
              if (!seenTamperViolations.has(tamperKey)) {
                seenTamperViolations.add(tamperKey);
                violations.push({
                  code: 'FORBID_RULE_TAMPER',
                  source: hr.source,
                  rule: hr.rawDirective,
                  reason: 'Baseline specrule-forbid guardrail was deleted or altered since change baseline',
                  file: projRel,
                  message: `FORBID_RULE_TAMPER (${projRel}): Baseline guardrail ${hr.rawDirective} was deleted or modified.`
                });
              }
            }
            if (firstSeen) {
              if (hr.regex) {
                compiledRules.push(hr);
              } else {
                violations.push({
                  code: 'FORBID_INVALID_RULE',
                  source: hr.source,
                  rule: hr.rawDirective,
                  reason: hr.invalidReason ?? 'Invalid specrule-forbid regex',
                  message: `FORBID_INVALID_RULE (${hr.source}): ${hr.invalidReason ?? 'Invalid rule'} — ${hr.rawDirective}`
                });
              }
            }
          }
          // Also evaluate any newly added working-tree forbid rules on this existing living spec!
          for (const wr of workingRules) {
            const wk = normalizeRuleKey(wr);
            if (seenCapRuleKeys.has(wk)) continue;
            seenCapRuleKeys.add(wk);
            if (wr.regex) {
              compiledRules.push(wr);
            } else {
              violations.push({
                code: 'FORBID_INVALID_RULE',
                source: wr.source,
                rule: wr.rawDirective,
                reason: wr.invalidReason ?? 'Invalid specrule-forbid regex',
                message: `FORBID_INVALID_RULE (${wr.source}): ${wr.invalidReason ?? 'Invalid rule'} — ${wr.rawDirective}`
              });
            }
          }
        }
      } catch {
        // Fall through to filesystem scan below
      }
    }
  }

  // Also scan living specs not yet at HEAD (e.g. non-git or brand-new living spec)
  if (fs.existsSync(livingDir)) {
    for (const entry of fs.readdirSync(livingDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || checkedLivingCaps.has(entry.name)) continue;
      const abs = path.join(livingDir, entry.name, 'spec.md');
      if (!fs.existsSync(abs)) continue;
      const rules = extractForbidRulesFromMarkdown(`spec:${entry.name}`, fs.readFileSync(abs, 'utf8'));
      for (const r of rules) {
        if (r.regex) {
          compiledRules.push(r);
        } else {
          violations.push({
            code: 'FORBID_INVALID_RULE',
            source: r.source,
            rule: r.rawDirective,
            reason: r.invalidReason ?? 'Invalid specrule-forbid regex',
            message: `FORBID_INVALID_RULE (${r.source}): ${r.invalidReason ?? 'Invalid rule'} — ${r.rawDirective}`
          });
        }
      }
    }
  }

  if (compiledRules.length === 0) {
    return { ok: violations.length === 0, checkedRules: 0, violations };
  }

  // 3. Scan contiguous added `+` production diff hunk blocks (comment-stripped, bounded window)
  const hunks = collectAddedProdDiffHunks(projectRoot, changedProdFiles, options);
  for (const hunk of hunks) {
    const ext = path.extname(hunk.file).toLowerCase();
    const commentStyle: 'python' | 'c-family' = ext === '.py' ? 'python' : 'c-family';
    const rawBlock = hunk.lines.join('\n');
    const strippedBlock = stripCommentsPreservingLiterals(rawBlock, commentStyle);

    // Bounded window scan to guarantee linear runtime even on massive diffs
    const reportedRulesInHunk = new Set<ParsedForbidRule>();
    for (let offset = 0; offset < strippedBlock.length; offset += MAX_FORBID_HUNK_SCAN_LEN - 200) {
      const windowText = strippedBlock.slice(offset, offset + MAX_FORBID_HUNK_SCAN_LEN);
      for (const rule of compiledRules) {
        if (!rule.regex || reportedRulesInHunk.has(rule)) continue;
        rule.regex.lastIndex = 0;
        const m = rule.regex.exec(windowText);
        if (m) {
          reportedRulesInHunk.add(rule);
          const matchPos = offset + m.index;
          const lineDelta = strippedBlock.slice(0, matchPos).split('\n').length - 1;
          const exactLine = hunk.startLine + lineDelta;
          violations.push({
            code: 'GUARDRAIL_VIOLATION',
            source: rule.source,
            rule: rule.rawDirective,
            reason: rule.reason,
            file: hunk.file,
            line: exactLine,
            message: `GUARDRAIL_VIOLATION [${rule.source}] ${hunk.file}:${exactLine} matched /${rule.pattern}/${rule.flags} — ${rule.reason}`
          });
        }
      }
      if (offset + MAX_FORBID_HUNK_SCAN_LEN >= strippedBlock.length) break;
    }
  }

  return {
    ok: violations.length === 0,
    checkedRules: compiledRules.length,
    violations
  };
}

/**
 * Renders a compact <=maxLines top-of-screen banner of living-spec invariants & contract tests
 * for proactive auto-injection into `new`, `verify`, `.review-brief.md`, and `session-start`.
 */
export function renderTopInvariantsBanner(
  projectRoot: string,
  targetPaths: string[] = [],
  lang: ResolvedLanguage = 'en',
  maxLines = 8
): string[] {
  const ctx = querySpecContext(projectRoot, targetPaths, { lang, maxLines: 40 });
  if (ctx.matchedSpecs.length === 0) return [];
  const lines: string[] = [
    lang === 'zh-CN'
      ? `[活规范不变量提醒] 命中 ${ctx.matchedSpecs.length} 项既有契约（禁止静默破坏）：`
      : `[Living-Spec Invariants] Matched ${ctx.matchedSpecs.length} existing contract(s) (MUST preserve):`
  ];
  for (const m of ctx.matchedSpecs) {
    if (lines.length >= maxLines) break;
    const inv = m.invariants[0] ?? m.specPath;
    const cTag =
      m.contractTests.length > 0
        ? ` [contracts: ${m.contractTests.map((c) => c.file).join(', ')}]`
        : '';
    lines.push(`  - [${m.capability}] ${inv}${cTag}`);
  }
  return lines.slice(0, maxLines);
}

export function findUncoveredSpecWarnings(
  projectRoot: string,
  changeId: string,
  changedProdFiles: string[]
): string[] {
  if (changedProdFiles.length === 0) return [];
  const ctx = querySpecContext(projectRoot, changedProdFiles);
  if (ctx.matchedSpecs.length === 0) return [];

  const changeDir = getChangeDir(projectRoot, changeId);
  const deltaCaps = new Set(listDeltaSpecCapabilities(changeDir));
  const proposalPath = path.join(changeDir, 'proposal.md');
  const microPath = path.join(changeDir, 'spec.md');
  const docText = [proposalPath, microPath]
    .filter((p) => fs.existsSync(p))
    .map((p) => fs.readFileSync(p, 'utf8'))
    .join('\n')
    .toLowerCase();

  const warnings: string[] = [];
  for (const matched of ctx.matchedSpecs) {
    if (matched.readOnly) continue;
    if (deltaCaps.has(matched.capability)) continue;
    if (docText && docText.includes(matched.capability.toLowerCase())) continue;
    const topInv = matched.invariants[0] ? ` | Invariant: ${matched.invariants[0]}` : '';
    warnings.push(
      `UNCOVERED_SPEC_REQUIREMENT: touched files match living spec "${matched.capability}" (${matched.specPath}, via ${matched.matchReason})${topInv}`
    );
  }
  return warnings;
}
