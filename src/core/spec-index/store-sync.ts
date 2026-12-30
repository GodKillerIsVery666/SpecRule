import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig } from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import { loadConfig } from '../config.js';
import { getLivingSpecsDir, getSpecRuleRoot, toPosixPath } from '../paths.js';
import { assertSafeProjectPath } from '../safe-path.js';
import { isProductionSourcePath, isTestSourcePath } from '../review-planner/risk-rules.js';
import { readSafeLivingSpecMarkdown } from '../spec-guardrails-migration.js';
import { extractGuardrailRulesFromMarkdown } from '../spec-guardrails-parser.js';
import { parseLivingSpec } from '../spec-parser.js';
import { loadCachedStoreSpecs } from '../stores.js';
import {
  collectChangePriorityTestFiles,
  normalizeInvariantKey,
  scanScenarioTraceability
} from '../traceability.js';
import { readChangeMetadata } from '../validator.js';
import {
  contractPathCompareKey,
  normalizeContractDirectiveRel,
  validateChangeContractDirectives
} from './contract-directives.js';
import {
  collectGitTouchedFiles,
  computeDirPrefixes,
  countTestsInFile,
  extractDeclaredContractsFromSpec,
  extractInvariantsAndKeywords,
  extractMentionedPathsFromText,
  getSpecIndexPath,
  loadSpecIndex
} from './helpers.js';
import type {
  ContractTestBaseline,
  SpecDecisionEntry,
  SpecIndexEntry,
  SpecIndexFile,
  UpdateSpecIndexOptions
} from './types.js';

export const MAX_ALIASES_PER_CAPABILITY = 32;

const DEAD_PATH_KEYWORD_RE =
  /^(?:src|lib|libs|app|apps|packages?|crates?|services?|server|client|api|cmd|internal)\//;

function isSafeRepoRelativePath(rel: string): boolean {
  if (!rel || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) return false;
  const segments = rel.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) return false;
  const norm = path.posix.normalize(rel);
  return norm === rel && !norm.startsWith('..') && !path.posix.isAbsolute(norm);
}

export function filterActiveKeywords(
  projectRoot: string,
  keywords: readonly string[],
  livePaths: readonly string[],
  prunedAliases: readonly string[] = []
): string[] {
  const liveLowerSet = new Set(livePaths.map((p) => p.toLowerCase()));
  const prunedAliasSet = new Set(prunedAliases.map((p) => p.toLowerCase()));
  return keywords.filter((kw) => {
    const low = kw.toLowerCase();
    // Preserve live paths first (fixes case-sensitive Linux FS where kw is lowercased e.g. `src/authservice.ts`
    // while `src/AuthService.ts` exists on disk, or `src/Foo.ts` was deleted while `src/foo.ts` still lives)
    if (liveLowerSet.has(low)) return true;
    if (prunedAliasSet.has(low)) return false;
    if (DEAD_PATH_KEYWORD_RE.test(low)) {
      if (!isSafeRepoRelativePath(kw)) return false;
      return fs.existsSync(path.join(projectRoot, ...kw.split('/')));
    }
    return true;
  });
}

export function extractCompiledGuardrailScopes(source: string, markdown: string): string[] {
  const scopes = new Set<string>();
  for (const rule of extractGuardrailRulesFromMarkdown(source, markdown)) {
    if (!rule.regex) continue;
    for (const scope of rule.scopes) {
      if (scope) scopes.add(scope);
    }
  }
  return Array.from(scopes).sort();
}

export function boundCapabilityAliases(
  newestAliases: readonly string[],
  existingAliases: readonly string[] = [],
  maxAliases = MAX_ALIASES_PER_CAPABILITY
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const alias of [...newestAliases, ...existingAliases]) {
    if (!alias || seen.has(alias)) continue;
    seen.add(alias);
    out.push(alias);
    if (out.length >= maxAliases) break;
  }
  return out;
}

function getExtensionLanguageFamily(ext: string): string {
  const low = ext.toLowerCase();
  if (/^\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts)$/.test(low)) return 'js-ts';
  if (/^\.(?:py|pyi)$/.test(low)) return 'python';
  if (/^\.(?:c|h|cc|cpp|cxx|hh|hpp|hxx)$/.test(low)) return 'c-cpp';
  return low;
}

/**
 * Distinguishes genuinely deleted/renamed capability paths (including same-language-family
 * migrations like `.js` -> `.ts`) from cross-language illustrative backtick paths mentioned
 * in spec prose (e.g. `src/FakeController.java` in a TS repo).
 */
export function filterLegacyCapabilityAliases(
  existingAliases: readonly string[],
  livePaths: readonly string[]
): string[] {
  const liveFamilies = new Set(
    livePaths
      .map((lp) => path.posix.extname(lp).toLowerCase())
      .filter(Boolean)
      .map(getExtensionLanguageFamily)
  );
  if (liveFamilies.size === 0) return [...existingAliases];
  return existingAliases.filter((a) => {
    const ext = path.posix.extname(a).toLowerCase();
    return !ext || liveFamilies.has(getExtensionLanguageFamily(ext));
  });
}

export function isPlausibleRetiredPath(
  projectRoot: string,
  relPath: string,
  livePaths: readonly string[],
  priorRealPaths: ReadonlySet<string>
): boolean {
  if (priorRealPaths.has(relPath)) return true;
  if (!isSafeRepoRelativePath(relPath)) return false;
  const parentRel = path.posix.dirname(relPath);
  if (!parentRel || parentRel === '.') return false;
  if (!fs.existsSync(path.join(projectRoot, ...parentRel.split('/')))) return false;
  const ext = path.posix.extname(relPath).toLowerCase();
  if (!ext) return false;
  const fam = getExtensionLanguageFamily(ext);
  return livePaths.some((lp) => getExtensionLanguageFamily(path.posix.extname(lp).toLowerCase()) === fam);
}

/**
 * Single source of truth for canonical capability `invariants`, `keywords`, and `guardrailScopes`
 * shared by `updateSpecIndex`, `inspectSpecIndexHealth`, `repairSpecIndexSafely`,
 * `executeSpecSplit`, and `buildEffectiveEntries`.
 */
export function computeCanonicalCapabilityFields(
  projectRoot: string,
  capability: string,
  markdown: string,
  livePaths: readonly string[],
  aliases: readonly string[] = []
): { invariants: string[]; keywords: string[]; guardrailScopes: string[] } {
  const { invariants, keywords } = extractInvariantsAndKeywords(capability, markdown);
  return {
    invariants,
    keywords: filterActiveKeywords(projectRoot, keywords, livePaths, aliases),
    guardrailScopes: extractCompiledGuardrailScopes(`spec:${capability}`, markdown)
  };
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
  const gitTouched = collectGitTouchedFiles(projectRoot, options.mergedCommits, {
    changeId: options.changeId,
    baseSha: options.baseSha,
    baseTree: options.baseTree
  });

  const docPaths: string[] = [];
  const priorityTestFiles: string[] = [];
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
    const markdown = readSafeLivingSpecMarkdown(projectRoot, cap);
    if (markdown === null) continue;
    const specMentioned = extractMentionedPathsFromText(markdown);
    const declaredContracts = extractDeclaredContractsFromSpec(markdown);

    const existing = index.capabilities[cap];
    const priorRealPaths = new Set<string>([
      ...(existing?.paths ?? []),
      ...gitTouched.paths,
      ...(options.explicitPaths ?? []).map(toPosixPath).filter(isProductionSourcePath)
    ]);
    const rawMergedPaths = Array.from(
      new Set([...priorRealPaths, ...docPaths, ...specMentioned])
    ).sort();
    // Only genuinely retired paths (previously indexed/touched OR existing parent dir + matching live ext)
    // are archived into aliases — cross-language illustrative prose paths never pollute aliases.
    const mergedPaths: string[] = [];
    const missingCandidates: string[] = [];
    for (const p of rawMergedPaths) {
      if (fs.existsSync(path.join(projectRoot, ...p.split('/')))) {
        mergedPaths.push(p);
      } else {
        missingCandidates.push(p);
      }
    }
    const prunedAliases = missingCandidates.filter((p) =>
      isPlausibleRetiredPath(projectRoot, p, mergedPaths, priorRealPaths)
    );
    const mergedAliases = boundCapabilityAliases(
      [...gitTouched.aliases, ...prunedAliases],
      filterLegacyCapabilityAliases(existing?.aliases ?? [], mergedPaths)
    );
    const { invariants, keywords: activeKeywords, guardrailScopes } =
      computeCanonicalCapabilityFields(projectRoot, cap, markdown, mergedPaths, mergedAliases);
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
      try {
        assertSafeProjectPath(projectRoot, absTest);
      } catch {
        continue;
      }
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
      keywords: activeKeywords,
      ...(guardrailScopes.length > 0 ? { guardrailScopes } : {}),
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

export function buildStoreIndexEntries(
  projectRoot: string,
  config: SpecRuleConfig
): { entries: SpecIndexEntry[]; warnings: string[]; missingStores: string[] } {
  const loaded = loadCachedStoreSpecs(projectRoot, config);
  const now = new Date().toISOString();
  const entries: SpecIndexEntry[] = [];

  for (const spec of loaded.specs) {
    const { invariants, keywords } = extractInvariantsAndKeywords(spec.capability, spec.markdown);
    const mentioned = extractMentionedPathsFromText(spec.markdown);
    const guardrailScopes = extractCompiledGuardrailScopes(spec.namespacedCapability, spec.markdown);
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
      ...(guardrailScopes.length > 0 ? { guardrailScopes } : {}),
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

export function buildEffectiveEntries(projectRoot: string): {
  entries: SpecIndexEntry[];
  storeWarnings: string[];
  missingStores: string[];
} {
  const index = loadSpecIndex(projectRoot);
  const livingDir = getLivingSpecsDir(projectRoot);
  const indexedByCap = new Map<string, SpecIndexEntry>();
  const map = new Map<string, SpecIndexEntry>();

  for (const [cap, entry] of Object.entries(index.capabilities)) {
    if (cap.startsWith('store:') || cap.startsWith('.') || cap.includes('/') || cap.includes('\\')) {
      continue;
    }
    indexedByCap.set(cap, entry);
  }

  let livingEntries: fs.Dirent[] = [];
  try {
    const srLst = fs.lstatSync(getSpecRuleRoot(projectRoot));
    const lvLst = fs.lstatSync(livingDir);
    if (!srLst.isSymbolicLink() && srLst.isDirectory() && !lvLst.isSymbolicLink() && lvLst.isDirectory()) {
      livingEntries = fs.readdirSync(livingDir, { withFileTypes: true });
    }
  } catch {
    livingEntries = [];
  }

  for (const entry of livingEntries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
      const cap = entry.name;
      const markdown = readSafeLivingSpecMarkdown(projectRoot, cap);
      if (markdown === null) continue;
      const abs = path.join(livingDir, cap, 'spec.md');
      const { invariants, keywords } = extractInvariantsAndKeywords(cap, markdown);
      const specMentioned = extractMentionedPathsFromText(markdown);
      const guardrailScopes = extractCompiledGuardrailScopes(`spec:${cap}`, markdown);
      const declaredContracts: ContractTestBaseline[] = extractDeclaredContractsFromSpec(markdown)
        .filter((f) => {
          const absTest = path.join(projectRoot, ...f.split('/'));
          try {
            assertSafeProjectPath(projectRoot, absTest);
          } catch {
            return false;
          }
          return fs.existsSync(absTest);
        })
        .map((file) => ({
          file,
          baselineTestCount: countTestsInFile(path.join(projectRoot, ...file.split('/'))),
          counterVersion: 2
        }));

      const existing = indexedByCap.get(cap);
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
        const liveExistingPaths = Array.from(
          new Set([...(existing.paths ?? []), ...specMentioned])
        ).filter((p) => isSafeRepoRelativePath(p) && fs.existsSync(path.join(projectRoot, ...p.split('/'))));
        const boundedAliases = boundCapabilityAliases([], existing.aliases ?? []);
        const canonical = computeCanonicalCapabilityFields(
          projectRoot,
          cap,
          markdown,
          liveExistingPaths,
          boundedAliases
        );
        const { guardrailScopes: _staleScopes, ...existingWithoutScopes } = existing;
        map.set(cap, {
          ...existingWithoutScopes,
          aliases: boundedAliases,
          invariants: canonical.invariants,
          keywords: canonical.keywords,
          ...(canonical.guardrailScopes.length > 0 ? { guardrailScopes: canonical.guardrailScopes } : {}),
          contractTests: Array.from(mergedContracts.values())
        });
      } else {
        const liveMentioned = specMentioned.filter(
          (p) => isSafeRepoRelativePath(p) && fs.existsSync(path.join(projectRoot, ...p.split('/')))
        );
        const canonical = computeCanonicalCapabilityFields(projectRoot, cap, markdown, liveMentioned, []);
        map.set(cap, {
          capability: cap,
          specPath: `specrule/specs/${cap}/spec.md`,
          paths: liveMentioned,
          dirPrefixes: computeDirPrefixes(liveMentioned),
          aliases: [],
          invariants: canonical.invariants,
          keywords: canonical.keywords,
          ...(canonical.guardrailScopes.length > 0 ? { guardrailScopes: canonical.guardrailScopes } : {}),
          contractTests: declaredContracts,
          recentDecisions: [],
          updatedAt: new Date(fs.lstatSync(abs).mtimeMs).toISOString()
        });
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
