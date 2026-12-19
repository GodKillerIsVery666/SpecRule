import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord, ResolvedLanguage, SpecRuleConfig } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import {
  parseGitDiffNameStatusZ,
  resolveGitProjectContext,
  resolveValidMergedCommits,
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
  countTestCases,
  countTestCasesLegacyV1,
  extractInvariantsFromMarkdown,
  scanScenarioTraceability
} from './traceability.js';
import { listDeltaSpecCapabilities } from './validator.js';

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

export interface LivingContractIntegrityResult {
  ok: boolean;
  checkedContracts: number;
  violations: LivingContractViolation[];
  matchedInvariants: string[];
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
  const found = new Set<string>();
  // 1. HTML comment binding: <!-- specrule-contracts: tests/a.test.ts, tests/b.test.ts -->
  for (const m of markdown.matchAll(/<!--\s*specrule-contracts\s*:\s*([^>]+)-->/gi)) {
    for (const part of m[1]!.split(/[,\s]+/)) {
      const cleaned = toPosixPath(part.trim().replace(/^`|`$/g, ''));
      if (cleaned && isTestSourcePath(cleaned)) found.add(cleaned);
    }
  }
  // 2. `## Contracts` section bullet paths
  const secMatch = markdown.match(/^##\s+Contracts\b([\s\S]*?)(?=^##\s+|\Z)/im);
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
  const seenInv = new Set(explicitInvs.map((s) => s.toLowerCase()));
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
    if (!seenInv.has(line.toLowerCase())) {
      invariants.push(line);
      seenInv.add(line.toLowerCase());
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

  for (const m of markdown.matchAll(/`((?:src|lib|app|packages?)\/[a-zA-Z0-9_./-]+)`/g)) {
    kwSet.add(m[1]!.toLowerCase());
  }

  return {
    invariants,
    keywords: Array.from(kwSet).sort()
  };
}

function extractMentionedPathsFromText(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(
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

/**
 * Atomically updates `specrule/spec-index.json` when specs are synced or archived.
 * Tracks git-changed production files, renames (`-M` aliases), directory prefixes,
 * extracted Invariants, cross-language bound `contractTests` with case-count baselines,
 * and the latest <=3 change decisions per capability.
 */
export function updateSpecIndex(
  projectRoot: string,
  options: UpdateSpecIndexOptions
): SpecIndexFile {
  const index = loadSpecIndex(projectRoot);
  const now = new Date().toISOString();
  const gitTouched = collectGitTouchedFiles(projectRoot, options.mergedCommits);

  const docPaths: string[] = [];
  const tracedTestFiles: string[] = [];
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
      const trace = scanScenarioTraceability(projectRoot, options.changeId);
      for (const m of trace.mapped) {
        if (!m.skipped && m.file) {
          const norm = toPosixPath(m.file).replace(/^\.\//, '');
          if (norm && !norm.startsWith('..') && !path.isAbsolute(norm) && isTestSourcePath(norm)) {
            tracedTestFiles.push(norm);
          }
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const combinedPaths = Array.from(
    new Set([
      ...gitTouched.paths,
      ...(options.explicitPaths ?? []).map(toPosixPath).filter(isProductionSourcePath),
      ...docPaths
    ])
  ).sort();

  for (const cap of options.capabilities) {
    const livingPath = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
    if (!fs.existsSync(livingPath)) continue;

    const markdown = fs.readFileSync(livingPath, 'utf8');
    const { invariants, keywords } = extractInvariantsAndKeywords(cap, markdown);
    const specMentioned = extractMentionedPathsFromText(markdown);
    const declaredContracts = extractDeclaredContractsFromSpec(markdown);

    const existing = index.capabilities[cap];
    const mergedPaths = Array.from(
      new Set([...(existing?.paths ?? []), ...combinedPaths, ...specMentioned])
    ).sort();
    const mergedAliases = Array.from(
      new Set([...(existing?.aliases ?? []), ...gitTouched.aliases])
    ).sort();
    const dirPrefixes = computeDirPrefixes(mergedPaths);

    // Merge contract test baselines (v2 entries preserve highest observed non-zero baseline;
    // legacy v1 entries recalibrate cleanly to exact v2 count + counterVersion: 2 on refresh)
    const contractMap = new Map<string, ContractTestBaseline>();
    for (const c of existing?.contractTests ?? []) {
      contractMap.set(c.file, { ...c });
    }
    for (const testRel of new Set([...declaredContracts, ...gitTouched.testFiles, ...tracedTestFiles])) {
      const cleanRel = toPosixPath(testRel).replace(/^\.\//, '');
      if (!cleanRel || cleanRel.startsWith('..') || path.isAbsolute(cleanRel)) continue;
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
 * have NOT been silently deleted or reduced below their indexed case baseline (`CONTRACT_TEST_SHRINK`).
 * Also returns verbatim invariant strings for immediate top-of-screen injection.
 */
export function checkLivingContractIntegrity(
  projectRoot: string,
  changedProdFiles: string[]
): LivingContractIntegrityResult {
  const ctx =
    changedProdFiles.length > 0
      ? querySpecContext(projectRoot, changedProdFiles)
      : querySpecContext(projectRoot, []);

  const gitCtx = resolveGitProjectContext(projectRoot);
  const violations: LivingContractViolation[] = [];
  const matchedInvariants: string[] = [];
  let checkedContracts = 0;

  for (const spec of ctx.matchedSpecs) {
    for (const inv of spec.invariants.slice(0, 3)) {
      matchedInvariants.push(`[${spec.capability}] ${inv}`);
    }
    for (const contract of spec.contractTests) {
      checkedContracts++;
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
          message: `Living-spec contract test "${contract.file}" bound to "${spec.capability}" was DELETED (expected >= ${contract.baselineTestCount} test(s)).`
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
            message: `Living-spec contract test "${contract.file}" bound to "${spec.capability}" shrank (${contract.baselineTestCount} -> ${currentCount} test(s)). Restoring or explicitly migrating the spec is required.`
          });
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    checkedContracts,
    violations,
    matchedInvariants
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
