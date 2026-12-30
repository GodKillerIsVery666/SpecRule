import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig } from '../types.js';
import { writeFileAtomically } from '../core/atomic-fs.js';
import { resolveGitProjectContext } from '../core/git-commits.js';
import { getLivingSpecsDir, getSpecRuleRoot, toPosixPath } from '../core/paths.js';
import { assertSafeProjectPath } from '../core/safe-path.js';
import { contractPathCompareKey } from '../core/spec-index/contract-directives.js';
import {
  computeDirPrefixes,
  countTestsInFile,
  extractDeclaredContractsFromSpec,
  extractInvariantsAndKeywords,
  extractMentionedPathsFromText,
  getSpecIndexPath
} from '../core/spec-index/helpers.js';
import {
  boundCapabilityAliases,
  buildStoreIndexEntries,
  computeCanonicalCapabilityFields,
  filterLegacyCapabilityAliases,
  isPlausibleRetiredPath,
  MAX_ALIASES_PER_CAPABILITY
} from '../core/spec-index/store-sync.js';
import { extractInvariantsFromMarkdown, normalizeInvariantKey } from '../core/traceability/spec-tags.js';
import type {
  ContractTestBaseline,
  SpecIndexEntry,
  SpecIndexFile
} from '../core/spec-index/types.js';

export const LIVING_SPEC_LINE_WARN_THRESHOLD = 400;
export const LIVING_SPEC_INVARIANT_WARN_THRESHOLD = 20;

export interface LivingSpecHygieneFinding {
  capability: string;
  specPath: string;
  lineCount: number;
  uniqueInvariants: number;
  duplicateInvariants: number;
  nearDuplicateInvariants: number;
  reasons: string[];
}

export interface LivingSpecsHygieneHealth {
  status: 'ok' | 'warn';
  findings: LivingSpecHygieneFinding[];
  detail: string;
}

export interface SpecIndexHealth {
  status: 'ok' | 'warn' | 'fail';
  drifted: boolean;
  unsafeSymlink: boolean;
  reasons: string[];
  detail: string;
}

function isContainedCanonical(absPath: string, rootDir: string): boolean {
  const normRoot = path.resolve(rootDir);
  const normTarget = path.resolve(absPath);
  const cmpRoot =
    process.platform === 'win32' || process.platform === 'darwin'
      ? normRoot.toLowerCase()
      : normRoot;
  const cmpTarget =
    process.platform === 'win32' || process.platform === 'darwin'
      ? normTarget.toLowerCase()
      : normTarget;
  if (cmpTarget === cmpRoot) return true;
  return cmpRoot.endsWith(path.sep)
    ? cmpTarget.startsWith(cmpRoot)
    : cmpTarget.startsWith(cmpRoot + path.sep);
}

/**
 * Segment-by-segment symlink & canonical boundary check from `projectRoot` down to `absTarget`.
 * Catches parent directory symlinks/junctions (`specrule/`, `specrule/specs/`, `tests/linkdir/`)
 * as well as leaf symlinks and dangling symlinks.
 */
export function hasUnsafeSymlinkPath(projectRoot: string, absTarget: string): boolean {
  const resolvedRoot = path.resolve(projectRoot);
  let canonicalRoot = resolvedRoot;
  try {
    canonicalRoot = fs.realpathSync.native(resolvedRoot);
  } catch {
    // Keep resolvedRoot
  }

  const resolvedTarget = path.resolve(absTarget);
  if (!isContainedCanonical(resolvedTarget, resolvedRoot)) {
    return true;
  }

  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel === '.') return false;
  const segments = rel.split(path.sep).filter(Boolean);
  let cur = resolvedRoot;
  for (const seg of segments) {
    cur = path.join(cur, seg);
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(cur);
    } catch {
      return false;
    }
    if (lst.isSymbolicLink()) {
      return true;
    }
    try {
      const realCur = fs.realpathSync.native(cur);
      if (!isContainedCanonical(realCur, canonicalRoot)) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

function scanLivingSpecCapabilities(
  projectRoot: string
): { capabilities: string[]; symlinkViolations: string[] } {
  const specsDir = getLivingSpecsDir(projectRoot);
  const specRuleRoot = getSpecRuleRoot(projectRoot);
  const symlinkViolations: string[] = [];

  if (hasUnsafeSymlinkPath(projectRoot, specRuleRoot)) {
    symlinkViolations.push('specrule/');
    return { capabilities: [], symlinkViolations };
  }
  if (hasUnsafeSymlinkPath(projectRoot, specsDir)) {
    symlinkViolations.push('specrule/specs/');
    return { capabilities: [], symlinkViolations };
  }
  if (!fs.existsSync(specsDir)) {
    return { capabilities: [], symlinkViolations };
  }

  const capabilities: string[] = [];
  for (const entry of fs.readdirSync(specsDir, { withFileTypes: true })) {
    const capDir = path.join(specsDir, entry.name);
    if (entry.isSymbolicLink() || hasUnsafeSymlinkPath(projectRoot, capDir)) {
      symlinkViolations.push(`specrule/specs/${entry.name}`);
      continue;
    }
    if (!entry.isDirectory()) continue;
    const specFile = path.join(capDir, 'spec.md');
    if (hasUnsafeSymlinkPath(projectRoot, specFile)) {
      symlinkViolations.push(`specrule/specs/${entry.name}/spec.md`);
      continue;
    }
    if (fs.existsSync(specFile)) {
      capabilities.push(entry.name);
    }
  }
  return { capabilities: capabilities.sort(), symlinkViolations: symlinkViolations.sort() };
}

function parseSpecIndexObject(raw: string): SpecIndexFile | null {
  try {
    const parsed = JSON.parse(raw) as Partial<SpecIndexFile>;
    if (
      parsed &&
      parsed.version === 1 &&
      parsed.capabilities &&
      typeof parsed.capabilities === 'object' &&
      !Array.isArray(parsed.capabilities)
    ) {
      return {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
        capabilities: parsed.capabilities as Record<string, SpecIndexEntry>
      };
    }
  } catch {
    // Invalid JSON
  }
  return null;
}

function readCommittedSpecIndexFallback(
  projectRoot: string,
  indexPath: string
): SpecIndexFile | null {
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit || !gitCtx.hasHead) return null;
  let canonicalIndex = path.resolve(indexPath);
  try {
    canonicalIndex = path.join(fs.realpathSync.native(path.dirname(indexPath)), path.basename(indexPath));
  } catch {
    // Keep resolved path
  }
  const gitRel = toPosixPath(path.relative(gitCtx.repoRoot, canonicalIndex));
  if (!gitRel || gitRel.startsWith('..') || path.isAbsolute(gitRel)) return null;
  const res = spawnSync('git', ['show', `HEAD:${gitRel}`], {
    cwd: gitCtx.repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
  if (res.status !== 0 || !res.stdout) return null;
  return parseSpecIndexObject(res.stdout);
}

function readRawSpecIndexStrict(
  projectRoot: string,
  indexPath: string
): { exists: boolean; symlink: boolean; valid: boolean; parsed: SpecIndexFile | null } {
  if (hasUnsafeSymlinkPath(projectRoot, indexPath)) {
    return { exists: true, symlink: true, valid: false, parsed: null };
  }
  if (!fs.existsSync(indexPath)) {
    return { exists: false, symlink: false, valid: false, parsed: null };
  }
  try {
    const parsed = parseSpecIndexObject(fs.readFileSync(indexPath, 'utf8'));
    if (parsed) {
      return { exists: true, symlink: false, valid: true, parsed };
    }
  } catch {
    // Corrupt JSON
  }
  return { exists: true, symlink: false, valid: false, parsed: null };
}

export function inspectSpecIndexHealth(
  projectRoot: string,
  config: SpecRuleConfig
): SpecIndexHealth {
  const indexPath = getSpecIndexPath(projectRoot);
  const rawState = readRawSpecIndexStrict(projectRoot, indexPath);
  if (rawState.symlink) {
    return {
      status: 'fail',
      drifted: false,
      unsafeSymlink: true,
      reasons: ['specrule/ or specrule/spec-index.json traverses a symbolic link'],
      detail: 'Refusing symlinked specrule/ or specrule/spec-index.json (remove symlink manually)'
    };
  }

  const { capabilities: livingCaps, symlinkViolations } = scanLivingSpecCapabilities(projectRoot);
  if (symlinkViolations.length > 0) {
    return {
      status: 'fail',
      drifted: false,
      unsafeSymlink: true,
      reasons: [`symlinked living spec path(s): ${symlinkViolations.join(', ')}`],
      detail: `Refusing symlinked living spec path(s): ${symlinkViolations.join(', ')} (remove symlink manually)`
    };
  }

  const hasStores = Boolean(config.stores && config.stores.length > 0);
  if (livingCaps.length === 0 && !rawState.exists && !hasStores) {
    return {
      status: 'ok',
      drifted: false,
      unsafeSymlink: false,
      reasons: [],
      detail: 'Clean (no living specs indexed yet)'
    };
  }

  if (!rawState.exists) {
    return {
      status: 'warn',
      drifted: true,
      unsafeSymlink: false,
      reasons: [`missing spec-index.json (${livingCaps.length} living spec(s) unindexed)`],
      detail: `Missing specrule/spec-index.json (${livingCaps.length} living spec(s)) — run \`specrule doctor --fix\``
    };
  }

  if (!rawState.valid || !rawState.parsed) {
    return {
      status: 'warn',
      drifted: true,
      unsafeSymlink: false,
      reasons: ['corrupt or invalid spec-index.json'],
      detail: 'Corrupt specrule/spec-index.json — run `specrule doctor --fix`'
    };
  }

  const reasons: string[] = [];
  const livingSet = new Set(livingCaps);
  const indexedCaps = rawState.parsed.capabilities;

  const missingCaps = livingCaps.filter((cap) => !Object.prototype.hasOwnProperty.call(indexedCaps, cap));
  if (missingCaps.length > 0) reasons.push(`missing capability: ${missingCaps.join(', ')}`);

  const staleCaps = Object.entries(indexedCaps)
    .filter(([cap, entry]) => !entry?.readOnly && !livingSet.has(cap))
    .map(([cap]) => cap)
    .sort();
  if (staleCaps.length > 0) reasons.push(`stale capability: ${staleCaps.join(', ')}`);

  const driftedInvariants: string[] = [];
  const driftedKeywords: string[] = [];
  const driftedGuardrailScopes: string[] = [];
  const missingPaths: string[] = [];
  const missingContracts: string[] = [];
  const duplicateContracts: string[] = [];

  for (const cap of livingCaps) {
    const existing = indexedCaps[cap];
    if (!existing) continue;
    const specFile = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
    const markdown = fs.readFileSync(specFile, 'utf8');
    const existingLivePaths = (Array.isArray(existing.paths) ? existing.paths : []).filter((p) => {
      const absP = path.join(projectRoot, ...p.split('/'));
      return fs.existsSync(absP) && !hasUnsafeSymlinkPath(projectRoot, absP);
    });
    const existingAliases = boundCapabilityAliases(
      [],
      Array.isArray(existing.aliases) ? existing.aliases : [],
      MAX_ALIASES_PER_CAPABILITY
    );
    const { invariants, keywords, guardrailScopes } = computeCanonicalCapabilityFields(
      projectRoot,
      cap,
      markdown,
      existingLivePaths,
      existingAliases
    );
    if (JSON.stringify(Array.isArray(existing.invariants) ? existing.invariants : []) !== JSON.stringify(invariants)) {
      driftedInvariants.push(cap);
    }
    if (JSON.stringify(Array.isArray(existing.keywords) ? existing.keywords : []) !== JSON.stringify(keywords)) {
      driftedKeywords.push(cap);
    }
    const existingScopes = Array.isArray(existing.guardrailScopes) ? existing.guardrailScopes : [];
    if (JSON.stringify(existingScopes) !== JSON.stringify(guardrailScopes)) {
      driftedGuardrailScopes.push(cap);
    }

    const existingPathSet = new Set(
      (Array.isArray(existing.paths) ? existing.paths : []).map((p) => contractPathCompareKey(p))
    );
    for (const mp of extractMentionedPathsFromText(markdown)) {
      const absMentioned = path.join(projectRoot, ...mp.split('/'));
      if (
        fs.existsSync(absMentioned) &&
        !hasUnsafeSymlinkPath(projectRoot, absMentioned) &&
        !existingPathSet.has(contractPathCompareKey(mp))
      ) {
        missingPaths.push(`${cap}:${mp}`);
      }
    }

    const seenContractKeys = new Set<string>();
    let hasDup = false;
    for (const c of existing.contractTests ?? []) {
      const key = contractPathCompareKey(c.file);
      if (seenContractKeys.has(key)) hasDup = true;
      seenContractKeys.add(key);
    }
    if (hasDup) duplicateContracts.push(cap);

    for (const rel of extractDeclaredContractsFromSpec(markdown)) {
      const cleanRel = toPosixPath(rel).replace(/^\.\//, '');
      if (!cleanRel || cleanRel.startsWith('..') || path.isAbsolute(cleanRel)) continue;
      if (seenContractKeys.has(contractPathCompareKey(cleanRel))) continue;
      const absTest = path.join(projectRoot, ...cleanRel.split('/'));
      if (
        fs.existsSync(absTest) &&
        !hasUnsafeSymlinkPath(projectRoot, absTest) &&
        countTestsInFile(absTest) > 0
      ) {
        missingContracts.push(`${cap}:${cleanRel}`);
      }
    }
  }

  if (driftedInvariants.length > 0) reasons.push(`invariants drifted: ${driftedInvariants.join(', ')}`);
  if (driftedKeywords.length > 0) reasons.push(`keywords drifted: ${driftedKeywords.join(', ')}`);
  if (driftedGuardrailScopes.length > 0) reasons.push(`guardrailScopes drifted: ${driftedGuardrailScopes.join(', ')}`);
  if (missingPaths.length > 0) reasons.push(`unindexed path(s): ${missingPaths.slice(0, 3).join(', ')}`);
  if (duplicateContracts.length > 0) reasons.push(`duplicate contractTests keys: ${duplicateContracts.join(', ')}`);
  if (missingContracts.length > 0) reasons.push(`unindexed declared contract(s): ${missingContracts.join(', ')}`);

  const expectedStoreEntries = hasStores ? buildStoreIndexEntries(projectRoot, config).entries : [];
  const expectedStoreMap = new Map(expectedStoreEntries.map((e) => [e.capability, e]));
  for (const [cap, se] of expectedStoreMap) {
    const existing = indexedCaps[cap];
    if (!existing) {
      reasons.push(`unindexed cached store spec: ${cap}`);
    } else if (JSON.stringify(existing.invariants ?? []) !== JSON.stringify(se.invariants)) {
      reasons.push(`drifted store invariants: ${cap}`);
    }
  }
  const staleStoreCaps = Object.entries(indexedCaps)
    .filter(([cap, entry]) => Boolean(entry?.readOnly) && !expectedStoreMap.has(cap))
    .map(([cap]) => cap)
    .sort();
  if (staleStoreCaps.length > 0) reasons.push(`stale store spec(s): ${staleStoreCaps.join(', ')}`);

  if (reasons.length === 0) {
    return {
      status: 'ok',
      drifted: false,
      unsafeSymlink: false,
      reasons: [],
      detail: `Synced (${livingCaps.length} living spec(s) indexed)`
    };
  }
  return {
    status: 'warn',
    drifted: true,
    unsafeSymlink: false,
    reasons,
    detail: `Out of sync (${reasons.join('; ')}) — run \`specrule doctor --fix\``
  };
}

/**
 * Safely rebuilds `specrule/spec-index.json` enforcing segment-by-segment symlink protection,
 * deduplicating `contractTests` by canonical compare key, and monotonically preserving all
 * existing `contractTests` baselines (recovering from `HEAD` if on-disk JSON was corrupted).
 */
export function repairSpecIndexSafely(
  projectRoot: string,
  config: SpecRuleConfig
): { writtenPath: string; capabilitiesCount: number } {
  const indexPath = getSpecIndexPath(projectRoot);
  if (hasUnsafeSymlinkPath(projectRoot, indexPath)) {
    throw new Error(
      'DOCTOR_FIX_SYMLINK_ESCAPE: Refusing to overwrite symlinked specrule/ or specrule/spec-index.json.'
    );
  }
  assertSafeProjectPath(projectRoot, indexPath);

  const { capabilities: livingCaps, symlinkViolations } = scanLivingSpecCapabilities(projectRoot);
  if (symlinkViolations.length > 0) {
    throw new Error(
      `DOCTOR_FIX_SYMLINK_ESCAPE: Refusing to rebuild spec-index.json while symlinked living spec path(s) exist: ${symlinkViolations.join(', ')}.`
    );
  }

  const rawState = readRawSpecIndexStrict(projectRoot, indexPath);
  const headFallback = !rawState.valid ? readCommittedSpecIndexFallback(projectRoot, indexPath) : null;
  const prevCaps = rawState.valid && rawState.parsed
    ? rawState.parsed.capabilities
    : (headFallback?.capabilities ?? {});

  const now = new Date().toISOString();
  const nextCapabilities: Record<string, SpecIndexEntry> = {};

  for (const cap of livingCaps) {
    const specFile = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
    const markdown = fs.readFileSync(specFile, 'utf8');
    const existing = prevCaps[cap];
    const mentioned = extractMentionedPathsFromText(markdown);
    const declaredContracts = extractDeclaredContractsFromSpec(markdown);

    const existingPaths = Array.isArray(existing?.paths) ? existing.paths : [];
    const existingPathSet = new Set(existingPaths);
    const candidatePaths = Array.from(new Set([...existingPaths, ...mentioned])).sort();
    const livePaths: string[] = [];
    const missingCandidates: string[] = [];
    for (const p of candidatePaths) {
      const absP = path.join(projectRoot, ...p.split('/'));
      if (fs.existsSync(absP) && !hasUnsafeSymlinkPath(projectRoot, absP)) {
        livePaths.push(p);
      } else {
        missingCandidates.push(p);
      }
    }
    const prunedAliases = missingCandidates.filter((p) =>
      isPlausibleRetiredPath(projectRoot, p, livePaths, existingPathSet)
    );
    const mergedAliases = boundCapabilityAliases(
      prunedAliases,
      filterLegacyCapabilityAliases(Array.isArray(existing?.aliases) ? existing.aliases : [], livePaths),
      MAX_ALIASES_PER_CAPABILITY
    );
    const { invariants, keywords, guardrailScopes } = computeCanonicalCapabilityFields(
      projectRoot,
      cap,
      markdown,
      livePaths,
      mergedAliases
    );

    const contractMap = new Map<string, ContractTestBaseline>();
    for (const c of existing?.contractTests ?? []) {
      if (!c || typeof c.file !== 'string' || typeof c.baselineTestCount !== 'number') continue;
      const normalizedFile = toPosixPath(c.file).replace(/^\.\//, '');
      if (!normalizedFile) continue;
      const key = contractPathCompareKey(normalizedFile);
      const prev = contractMap.get(key);
      if (!prev || c.baselineTestCount > prev.baselineTestCount) {
        contractMap.set(key, {
          file: prev ? prev.file : normalizedFile,
          baselineTestCount: prev ? Math.max(prev.baselineTestCount, c.baselineTestCount) : c.baselineTestCount,
          counterVersion: Math.max(prev?.counterVersion ?? 1, c.counterVersion ?? 1)
        });
      }
    }
    for (const rel of declaredContracts) {
      const cleanRel = toPosixPath(rel).replace(/^\.\//, '');
      if (!cleanRel || cleanRel.startsWith('..') || path.isAbsolute(cleanRel)) continue;
      const absTest = path.join(projectRoot, ...cleanRel.split('/'));
      if (!fs.existsSync(absTest) || hasUnsafeSymlinkPath(projectRoot, absTest)) continue;
      const count = countTestsInFile(absTest);
      if (count > 0) {
        const key = contractPathCompareKey(cleanRel);
        const prev = contractMap.get(key);
        const prevIsV2 = prev ? (prev.counterVersion ?? 1) >= 2 : false;
        contractMap.set(key, {
          file: prev ? prev.file : cleanRel,
          baselineTestCount: prevIsV2 ? Math.max(prev!.baselineTestCount, count) : count,
          counterVersion: 2
        });
      }
    }

    nextCapabilities[cap] = {
      capability: cap,
      specPath: `specrule/specs/${cap}/spec.md`,
      paths: livePaths,
      dirPrefixes: computeDirPrefixes(livePaths),
      aliases: mergedAliases,
      invariants,
      keywords,
      ...(guardrailScopes.length > 0 ? { guardrailScopes } : {}),
      contractTests: Array.from(contractMap.values()).sort((a, b) => a.file.localeCompare(b.file)),
      recentDecisions: Array.isArray(existing?.recentDecisions) ? existing.recentDecisions : [],
      updatedAt: existing?.updatedAt || now
    };
  }

  if (config.stores && config.stores.length > 0) {
    for (const entry of buildStoreIndexEntries(projectRoot, config).entries) {
      nextCapabilities[entry.capability] = entry;
    }
  }

  const nextIndex: SpecIndexFile = {
    version: 1,
    updatedAt: now,
    capabilities: nextCapabilities
  };

  writeFileAtomically(indexPath, `${JSON.stringify(nextIndex, null, 2)}\n`);
  return {
    writtenPath: toPosixPath(path.relative(projectRoot, indexPath)),
    capabilitiesCount: livingCaps.length
  };
}

/**
 * Read-only Week-3 longevity / anti-bloat inspection across `specrule/specs/<cap>/spec.md`.
 * Flags living specs exceeding soft line/invariant thresholds or containing duplicate normalized
 * invariants. Advisory ONLY (`warn`); NEVER auto-mutated by `specrule doctor --fix`.
 */
const BOILERPLATE_TRAILING_PAREN_RE =
  /\s*[（(]([^()（）]{1,80})[）)]\s*$/;
const BOILERPLATE_PAREN_CONTENT_RE =
  /^(?:.*(?:沿用|既有|已有|纯\s*std|同上|不变|适用|增量|delta|inherit|legacy|existing|same\s+as|preserved|unchanged)|(?:注|说明|见|note|see|ref|v\d)\b)/i;

function stripInvariantCoreForNearDup(text: string): string {
  let cur = text.normalize('NFKC').trim();
  let prev = '';
  while (cur !== prev) {
    prev = cur;
    cur = cur.replace(/[。.;；!！]+\s*$/, '').trim();
    const pm = cur.match(BOILERPLATE_TRAILING_PAREN_RE);
    if (pm && BOILERPLATE_PAREN_CONTENT_RE.test(pm[1]!.trim())) {
      cur = cur.slice(0, pm.index).trim();
    }
  }
  return cur.replace(/\s+/g, ' ').toLowerCase();
}

function countNearDuplicateInvariants(uniqueInvs: readonly string[]): number {
  const cores = uniqueInvs.map(stripInvariantCoreForNearDup);
  const flagged = new Set<number>();
  for (let i = 0; i < cores.length; i++) {
    const ci = cores[i]!;
    if (!ci) continue;
    for (let j = 0; j < cores.length; j++) {
      if (i === j) continue;
      const cj = cores[j]!;
      if (!cj) continue;
      if (ci === cj) {
        if (i > j) flagged.add(i);
        continue;
      }
      if (ci.length >= 16 && ci.length < cj.length) {
        const clausesI = ci.split(/[;；]/).map((s) => s.trim()).filter(Boolean);
        const clausesJ = new Set(cj.split(/[;；]/).map((s) => s.trim()).filter(Boolean));
        if (clausesI.length > 0 && clausesI.every((c) => clausesJ.has(c))) {
          flagged.add(i);
        }
      }
    }
  }
  return flagged.size;
}

export function inspectLivingSpecsHygiene(projectRoot: string): LivingSpecsHygieneHealth {
  const { capabilities: livingCaps } = scanLivingSpecCapabilities(projectRoot);
  if (livingCaps.length === 0) {
    return {
      status: 'ok',
      findings: [],
      detail: 'Clean (no living specs yet)'
    };
  }

  const findings: LivingSpecHygieneFinding[] = [];
  const specsDir = getLivingSpecsDir(projectRoot);

  for (const cap of livingCaps) {
    const specFile = path.join(specsDir, cap, 'spec.md');
    if (hasUnsafeSymlinkPath(projectRoot, specFile)) continue;
    let markdown = '';
    try {
      markdown = fs.readFileSync(specFile, 'utf8');
    } catch {
      continue;
    }
    const normalizedMd = markdown.replace(/\r\n/g, '\n').replace(/\n$/, '');
    const lineCount = normalizedMd ? normalizedMd.split('\n').length : 0;
    const rawInvs = extractInvariantsFromMarkdown(markdown, { deduplicate: false });
    const seen = new Set<string>();
    const uniqueRawInvs: string[] = [];
    let duplicateInvariants = 0;
    for (const inv of rawInvs) {
      const key = normalizeInvariantKey(inv);
      if (!key) continue;
      if (seen.has(key)) duplicateInvariants++;
      else {
        seen.add(key);
        uniqueRawInvs.push(inv);
      }
    }
    const uniqueInvariants = seen.size;
    const nearDuplicateInvariants = countNearDuplicateInvariants(uniqueRawInvs);
    const reasons: string[] = [];
    if (lineCount > LIVING_SPEC_LINE_WARN_THRESHOLD) {
      reasons.push(`${lineCount} lines (>${LIVING_SPEC_LINE_WARN_THRESHOLD})`);
    }
    if (uniqueInvariants > LIVING_SPEC_INVARIANT_WARN_THRESHOLD) {
      reasons.push(`${uniqueInvariants} invariants (>${LIVING_SPEC_INVARIANT_WARN_THRESHOLD})`);
    }
    if (duplicateInvariants > 0) {
      reasons.push(`${duplicateInvariants} duplicate invariant(s)`);
    }
    if (nearDuplicateInvariants > 0) {
      reasons.push(`${nearDuplicateInvariants} near-duplicate invariant(s)`);
    }
    if (reasons.length > 0) {
      findings.push({
        capability: cap,
        specPath: `specrule/specs/${cap}/spec.md`,
        lineCount,
        uniqueInvariants,
        duplicateInvariants,
        nearDuplicateInvariants,
        reasons
      });
    }
  }

  if (findings.length === 0) {
    return {
      status: 'ok',
      findings: [],
      detail: `Healthy (${livingCaps.length} living spec(s), all <=${LIVING_SPEC_LINE_WARN_THRESHOLD} lines / <=${LIVING_SPEC_INVARIANT_WARN_THRESHOLD} invariants, 0 duplicate invariants)`
    };
  }

  const summary = findings
    .map((f) => `${f.capability} [${f.reasons.join(', ')}]`)
    .join('; ');
  const firstCap = findings[0]!.capability;
  const hasNearDupOnly = findings.every(
    (f) =>
      f.nearDuplicateInvariants > 0 &&
      f.lineCount <= LIVING_SPEC_LINE_WARN_THRESHOLD &&
      f.uniqueInvariants <= LIVING_SPEC_INVARIANT_WARN_THRESHOLD &&
      f.duplicateInvariants === 0
  );
  return {
    status: 'warn',
    findings,
    detail: hasNearDupOnly
      ? `Advisory invariant hygiene warning (read-only; never auto-edited by --fix): ${summary} — Fix: consolidate redundant prose invariants via an audited \`## REMOVED Invariants\` delta.`
      : `Advisory SPEC_BLOAT warning (read-only; never auto-edited by --fix): ${summary} — Fix: run \`specrule sync --split-plan ${firstCap}\` to draft a lossless split plan (then \`specrule sync --split ${firstCap} --plan split-plan.json --dry-run\`).`
  };
}
