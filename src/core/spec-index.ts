import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ResolvedLanguage } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import {
  getChangeDir,
  getChangesDir,
  getLivingSpecsDir,
  getSpecRuleRoot,
  toPosixPath
} from './paths.js';
import { isProductionSourcePath } from './review-planner.js';
import { parseLivingSpec } from './spec-parser.js';
import { listDeltaSpecCapabilities } from './validator.js';

export const SPEC_INDEX_FILE = 'spec-index.json';

export interface SpecDecisionEntry {
  changeId: string;
  summary: string;
  updatedAt: string;
}

export interface SpecIndexEntry {
  capability: string;
  specPath: string;
  paths: string[];
  dirPrefixes: string[];
  aliases: string[];
  invariants: string[];
  keywords: string[];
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
  matchReason: string;
  invariants: string[];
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
  renderedLines: string[];
  renderedText: string;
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

function extractInvariantsAndKeywords(
  capability: string,
  markdown: string
): { invariants: string[]; keywords: string[] } {
  const parsed = parseLivingSpec(markdown);
  const invariants: string[] = [];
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
    invariants.push(compact ? `${req.name}: ${compact}` : req.name);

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

  // Also scan spec markdown for explicit repo-relative paths like `src/tax/tax-calculator.ts`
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

function collectGitTouchedProductionFiles(projectRoot: string): {
  paths: string[];
  aliases: string[];
} {
  const paths = new Set<string>();
  const aliases = new Set<string>();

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
    return { paths: [], aliases: [] };
  }

  // 1. Tracked diffs with rename detection (-M)
  const diffArgSets = hasHead
    ? [['-c', 'core.quotepath=false', 'diff', '--name-status', '-M', 'HEAD']]
    : [
        ['-c', 'core.quotepath=false', 'diff', '--name-status', '-M'],
        ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-status', '-M']
      ];

  for (const args of diffArgSets) {
    try {
      const raw = execFileSync('git', args, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 5 * 1024 * 1024
      });
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const parts = line.split('\t');
        const status = parts[0] ?? '';
        if (status.startsWith('R') && parts.length >= 3) {
          const oldPath = toPosixPath(parts[1]!.trim());
          const newPath = toPosixPath(parts[2]!.trim());
          if (isProductionSourcePath(newPath)) {
            paths.add(newPath);
            aliases.add(oldPath);
          }
        } else if (parts.length >= 2) {
          const filePath = toPosixPath(parts[1]!.trim());
          if (isProductionSourcePath(filePath)) {
            paths.add(filePath);
          }
        }
      }
    } catch {
      // Ignore git diff error
    }
  }

  // 2. Untracked production files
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
    }
  } catch {
    // Ignore
  }

  return {
    paths: Array.from(paths).sort(),
    aliases: Array.from(aliases).sort()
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
}

/**
 * Atomically updates `specrule/spec-index.json` when specs are synced or archived.
 * Automatically tracks git-changed production files, renames (`-M` aliases), directory prefixes,
 * extracted Requirement invariants, and the latest <=3 change decisions per capability.
 */
export function updateSpecIndex(
  projectRoot: string,
  options: UpdateSpecIndexOptions
): SpecIndexFile {
  const index = loadSpecIndex(projectRoot);
  const now = new Date().toISOString();
  const gitTouched = collectGitTouchedProductionFiles(projectRoot);

  // Fallback for non-git workspaces or post-commit archive: scan proposal/tasks for explicit paths
  const docPaths: string[] = [];
  if (options.changeDir && fs.existsSync(options.changeDir)) {
    for (const doc of ['proposal.md', 'tasks.md', 'design.md']) {
      const abs = path.join(options.changeDir, doc);
      if (fs.existsSync(abs)) {
        try {
          docPaths.push(...extractMentionedPathsFromText(fs.readFileSync(abs, 'utf8')));
        } catch {
          // Ignore unreadable doc
        }
      }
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

    const existing = index.capabilities[cap];
    const mergedPaths = Array.from(
      new Set([...(existing?.paths ?? []), ...combinedPaths, ...specMentioned])
    ).sort();
    const mergedAliases = Array.from(
      new Set([...(existing?.aliases ?? []), ...gitTouched.aliases])
    ).sort();
    const dirPrefixes = computeDirPrefixes(mergedPaths);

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

function buildEffectiveEntries(projectRoot: string): SpecIndexEntry[] {
  const index = loadSpecIndex(projectRoot);
  const livingDir = getLivingSpecsDir(projectRoot);
  const map = new Map<string, SpecIndexEntry>();

  for (const [cap, entry] of Object.entries(index.capabilities)) {
    const abs = path.join(livingDir, cap, 'spec.md');
    if (fs.existsSync(abs)) {
      map.set(cap, entry);
    }
  }

  // Always include live `specrule/specs/*/spec.md` even before first v0.4.0 archive!
  if (fs.existsSync(livingDir)) {
    for (const entry of fs.readdirSync(livingDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const cap = entry.name;
      const abs = path.join(livingDir, cap, 'spec.md');
      if (!fs.existsSync(abs)) continue;
      const markdown = fs.readFileSync(abs, 'utf8');
      const { invariants, keywords } = extractInvariantsAndKeywords(cap, markdown);
      const specMentioned = extractMentionedPathsFromText(markdown);

      const existing = map.get(cap);
      if (existing) {
        map.set(cap, {
          ...existing,
          invariants: invariants.length > 0 ? invariants : existing.invariants,
          keywords: Array.from(new Set([...(existing.keywords ?? []), ...keywords])).sort()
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
          recentDecisions: [],
          updatedAt: new Date(fs.statSync(abs).mtimeMs).toISOString()
        });
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => a.capability.localeCompare(b.capability));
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

  // Keyword/identifier match on path segments OR exported symbols inside existing target files
  const capParts = entry.capability.toLowerCase().split(/[-_./]+/).filter((p) => p.length >= 3);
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

  // Inspect small target files for direct symbol mentions from living spec (e.g. `roundBankersCents`)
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
    } catch {
      // Ignore unreadable file
    }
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
    if (!entry.isDirectory() || entry.name === 'archive') continue;
    const changeDir = getChangeDir(projectRoot, entry.name);
    const caps = listDeltaSpecCapabilities(changeDir);
    if (matchedCaps.size === 0 || caps.some((c) => matchedCaps.has(c))) {
      overlaps.push({ changeId: entry.name, capabilities: caps });
    }
  }
  return overlaps.sort((a, b) => a.changeId.localeCompare(b.changeId));
}

/**
 * Queries relevant living specs, historical invariants, recent decisions, and active change overlaps
 * for given paths (or auto-detected dirty git files / full overview when omitted).
 * Output is strictly bounded to `<= maxLines` (default 80).
 */
export function querySpecContext(
  projectRoot: string,
  rawPaths: string[] = [],
  options: { lang?: ResolvedLanguage; maxLines?: number } = {}
): SpecContextQueryResult {
  const lang: ResolvedLanguage = options.lang ?? 'en';
  const maxLines = Math.max(20, options.maxLines ?? 80);
  const allEntries = buildEffectiveEntries(projectRoot);

  let queryPaths = rawPaths
    .map((p) => toPosixPath(p.trim()).replace(/^\.\//, ''))
    .filter(Boolean);
  let autoDetectedFromGit = false;

  if (queryPaths.length === 0) {
    const touched = collectGitTouchedProductionFiles(projectRoot).paths;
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
        matchReason: 'workspace overview',
        invariants: entry.invariants,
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
          matchReason: reason,
          invariants: entry.invariants,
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
      lines.push(`- [${m.capability}] ${m.specPath} (${m.matchReason})`);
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
    renderedLines: bounded,
    renderedText: bounded.join('\n')
  };
}

/**
 * Checks whether changed production files hit indexed living specs that are NOT covered
 * by the active change's delta specs (or mentioned in proposal.md). Returns non-blocking
 * `UNCOVERED_SPEC_REQUIREMENT` hints for `specrule verify`.
 */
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
  const proposalText = fs.existsSync(proposalPath)
    ? fs.readFileSync(proposalPath, 'utf8').toLowerCase()
    : '';

  const warnings: string[] = [];
  for (const matched of ctx.matchedSpecs) {
    if (deltaCaps.has(matched.capability)) continue;
    if (proposalText && proposalText.includes(matched.capability.toLowerCase())) continue;
    warnings.push(
      `UNCOVERED_SPEC_REQUIREMENT: touched files match living spec "${matched.capability}" (${matched.specPath}, via ${matched.matchReason}) with ${matched.invariants.length} invariant(s). Run \`specrule context\` to verify no existing contract was broken.`
    );
  }
  return warnings;
}
