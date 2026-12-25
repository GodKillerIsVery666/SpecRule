import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ResolvedLanguage } from '../../types.js';
import { loadConfig } from '../config.js';
import { resolveGitProjectContext, toProjectRelPath } from '../git-commits.js';
import { getChangeDir, getChangesDir, getLivingSpecsDir, toPosixPath } from '../paths.js';
import { countAssertionsInTestContent } from '../red-receipt/assertion-scan.js';
import { isProductionSourcePath, isTestSourcePath } from '../review-planner/risk-rules.js';
import {
  collectActiveGuardrailSummaries,
  formatActiveGuardrailsBannerLine,
  formatActiveGuardrailsContextLines
} from '../spec-guardrails.js';
import { matchPosixGlobLinear } from '../spec-guardrails-parser.js';
import {
  analyzeParameterizedTestCases,
  hasParameterizedTestConstruct
} from '../traceability/parameterized-counter.js';
import {
  countTestCases,
  countTestCasesLegacyV1,
  normalizeInvariantKey,
  scanScenarioTraceability
} from '../traceability.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from '../validator.js';
import {
  contractPathCompareKey,
  normalizeContractDirectiveRel,
  validateChangeContractDirectives
} from './contract-directives.js';
import { collectGitTouchedFiles, loadSpecIndex } from './helpers.js';
import { buildEffectiveEntries } from './store-sync.js';
import type {
  ActiveChangeOverlap,
  AuditedContractMigration,
  AuditedContractRetirement,
  LivingContractIntegrityResult,
  LivingContractViolation,
  MatchedSpecContext,
  SpecContextQueryResult,
  SpecIndexEntry
} from './types.js';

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
  queryPaths: string[],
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

  // Lowest-priority fallback: scoped guardrail match surfaces security invariants/guardrails
  // without shadowing semantic capability/keyword/symbol hits needed for contract enforcement.
  if (entry.guardrailScopes && entry.guardrailScopes.length > 0) {
    const isWin = process.platform === 'win32';
    for (const scope of entry.guardrailScopes) {
      const cmpScope = isWin ? scope.toLowerCase() : scope;
      for (const q of queryPaths) {
        if (!isProductionSourcePath(q)) continue;
        const cmpQ = isWin ? q.toLowerCase() : q;
        if (matchPosixGlobLinear(cmpScope, cmpQ)) {
          return `guardrail scope (${scope})`;
        }
      }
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
    if (!entry.isDirectory() || entry.name === 'archive' || entry.name === 'abandoned') continue;
    const changeDir = getChangeDir(projectRoot, entry.name);
    const caps = listDeltaSpecCapabilities(changeDir);
    if (matchedCaps.size === 0 || caps.some((c) => matchedCaps.has(c))) {
      overlaps.push({ changeId: entry.name, capabilities: caps });
    }
  }
  return overlaps.sort((a, b) => a.changeId.localeCompare(b.changeId));
}

function deduplicateInvariantsReadTime(invariants: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const inv of invariants) {
    const trimmed = inv.trim();
    if (!trimmed) continue;
    const key = normalizeInvariantKey(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function findOptionalGlossaryPath(projectRoot: string): string | null {
  for (const rel of ['specrule/GLOSSARY.md', 'GLOSSARY.md']) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    try {
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        return rel;
      }
    } catch {
      // Ignore unreadable path
    }
  }
  return null;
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
    .map((p) => toPosixPath(p.trim()).replace(/\\/g, '/').replace(/^\.\//, ''))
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
        invariants: deduplicateInvariantsReadTime(entry.invariants),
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
        queryPaths,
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
          invariants: deduplicateInvariantsReadTime(entry.invariants),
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
  const scopeLabel =
    queryPaths.length === 0
      ? isZh
        ? '全局主规范概览'
        : 'workspace overview'
      : `${queryPaths.slice(0, 6).join(', ')}${queryPaths.length > 6 ? ` (+${queryPaths.length - 6})` : ''}${autoDetectedFromGit ? ' [git]' : ''}`;

  const headerLines: string[] = [
    isZh
      ? `[SpecRule 规范雷达] 命中 ${matchedSpecs.length}/${allEntries.length} 项活规范 | 目标: ${scopeLabel}`
      : `[SpecRule Context Radar] Matched ${matchedSpecs.length}/${allEntries.length} living spec(s) | Scope: ${scopeLabel}`
  ];

  const glossaryRel = findOptionalGlossaryPath(projectRoot);
  if (glossaryRel) {
    headerLines.push(
      isZh
        ? `[领域术语表] 检测到 \`${glossaryRel}\`（涉及领域术语命名/边界时请先对齐）`
        : `[Domain Glossary] Found \`${glossaryRel}\` (align domain terminology before modeling specs)`
    );
  }

  // Reserve highest priority for storeWarnings, activeOverlaps, and active specrule-forbid guardrails
  // so spec bloat NEVER silently truncates critical safety & conflict alerts.
  const criticalAlertLines: string[] = [];
  for (const sw of storeWarnings) {
    criticalAlertLines.push(`! ${sw}`);
  }
  if (activeOverlaps.length > 0) {
    const overlapStr = activeOverlaps
      .map((o) =>
        o.capabilities.length > 0 ? `${o.changeId}(${o.capabilities.join(',')})` : o.changeId
      )
      .join(', ');
    criticalAlertLines.push(
      `${isZh ? '活跃变更重叠提醒' : 'Active change overlap'}: ${overlapStr}`
    );
  }
  criticalAlertLines.push(
    ...formatActiveGuardrailsContextLines(
      collectActiveGuardrailSummaries(projectRoot, matchedCapSet, queryPaths),
      isZh
    )
  );

  const specLines: string[] = [];
  if (matchedSpecs.length === 0) {
    specLines.push(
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
      specLines.push(`- [${m.capability}] ${m.specPath} (${m.matchReason}${contractsTag})`);
      for (const inv of m.invariants.slice(0, 5)) {
        specLines.push(`    * ${inv}`);
      }
      if (m.invariants.length > 5) {
        specLines.push(`    * ... (+${m.invariants.length - 5} more — read ${m.specPath})`);
      }
      if (m.recentDecisions.length > 0) {
        const decStr = m.recentDecisions
          .map((d) => `${d.changeId}: ${d.summary}`)
          .join(' | ');
        specLines.push(`    @ ${isZh ? '近期决策' : 'Recent'}: ${decStr}`);
      }
    }
  }

  let bounded: string[];
  const totalLines = headerLines.length + criticalAlertLines.length + specLines.length;
  if (totalLines <= maxLines) {
    bounded = [...headerLines, ...criticalAlertLines, ...specLines];
  } else {
    const alertBudget = Math.max(0, maxLines - headerLines.length - 1);
    const keptAlerts = criticalAlertLines.slice(0, alertBudget);
    const omittedAlerts = criticalAlertLines.length - keptAlerts.length;
    const specBudget = Math.max(0, maxLines - headerLines.length - keptAlerts.length - 1);
    const keptSpecs = specLines.slice(0, specBudget);
    const truncNotice =
      omittedAlerts > 0
        ? `... [truncated to ${maxLines} lines (${omittedAlerts} critical alert(s) omitted) — increase maxLines or run specrule doctor]`
        : `... [truncated to ${maxLines} lines — read listed specrule/specs/*/spec.md directly]`;
    bounded = [...headerLines, ...keptAlerts, ...keptSpecs, truncNotice];
  }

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
    if (spec.matchReason.startsWith('guardrail scope (')) continue;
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
        // 1. Legacy v1 baseline compatibility
        const isLegacyV1 = (contract.counterVersion ?? 1) < 2;
        const legacyCount = isLegacyV1 ? countTestCasesLegacyV1(currentContent) : currentCount;
        const legacySatisfied = isLegacyV1 && legacyCount >= contract.baselineTestCount;

        // 2. Parameterized-refactor conservation: allow consolidating N redundant unit tests
        //    into a genuine parameterized test ONLY when >=1 real assertion survives AND either
        //    effective parameterized row count >= baselineTestCount OR (for external variable tables
        //    without an explicit inline table) Git HEAD non-tautology assertions did not shrink.
        let parameterizedSatisfied = false;
        if (!legacySatisfied && currentCount >= 1 && hasParameterizedTestConstruct(currentContent, abs)) {
          const extraAssertionPatterns = loadConfig(projectRoot).verification.extraAssertionPatterns;
          const currentAssertions = countAssertionsInTestContent(currentContent, {
            extraAssertionPatterns,
            filePath: abs
          });
          if (currentAssertions >= 1) {
            const analysis = analyzeParameterizedTestCases(currentContent, abs);
            if (analysis.effectiveCases >= contract.baselineTestCount) {
              parameterizedSatisfied = true;
            } else if (
              !analysis.hasExplicitInlineTable &&
              gitCtx.isGit &&
              gitCtx.hasHead &&
              currentAssertions >= contract.baselineTestCount
            ) {
              const gitRel = gitCtx.relPrefix
                ? `${gitCtx.relPrefix}${normContractFile}`
                : normContractFile;
              try {
                const headContent = execFileSync('git', ['show', `HEAD:${gitRel}`], {
                  cwd: gitCtx.repoRoot,
                  encoding: 'utf8',
                  stdio: ['ignore', 'pipe', 'ignore']
                });
                const headAssertions = countAssertionsInTestContent(headContent, {
                  extraAssertionPatterns,
                  filePath: abs
                });
                if (headAssertions > 0 && currentAssertions >= headAssertions) {
                  parameterizedSatisfied = true;
                }
              } catch {
                // File not in HEAD -> stay fail-closed
              }
            }
          }
        }

        if (!legacySatisfied && !parameterizedSatisfied) {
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
  if (maxLines <= 0) return [];
  const ctx = querySpecContext(projectRoot, targetPaths, { lang, maxLines: 40 });
  const activeGuardrails = collectActiveGuardrailSummaries(
    projectRoot,
    new Set(ctx.matchedSpecs.map((m) => m.capability)),
    ctx.queryPaths
  );
  if (ctx.matchedSpecs.length === 0) {
    const gLine = formatActiveGuardrailsBannerLine(activeGuardrails, lang === 'zh-CN');
    return gLine ? [gLine] : [];
  }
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
  if (lines.length < maxLines) {
    const gLine = formatActiveGuardrailsBannerLine(activeGuardrails, lang === 'zh-CN');
    if (gLine) lines.push(gLine);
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
    if (matched.matchReason.startsWith('guardrail scope (')) continue;
    if (deltaCaps.has(matched.capability)) continue;
    if (docText && docText.includes(matched.capability.toLowerCase())) continue;
    const topInv = matched.invariants[0] ? ` | Invariant: ${matched.invariants[0]}` : '';
    warnings.push(
      `UNCOVERED_SPEC_REQUIREMENT: touched files match living spec "${matched.capability}" (${matched.specPath}, via ${matched.matchReason})${topInv}`
    );
  }
  return warnings;
}

/**
 * Compacts human-readable CLI advisory warnings for `UNCOVERED_SPEC_REQUIREMENT` into a single
 * deduplicated summary line pointing to `.review-brief.md` (preserving full arrays for `--json`
 * and full `Invariant:` text inside `.review-brief.md`).
 */
export function formatUncoveredSpecWarningsForCli(
  warnings: readonly string[],
  options: { hasReviewBrief?: boolean } = {}
): string[] {
  if (warnings.length === 0) return [];
  const caps: string[] = [];
  const seen = new Set<string>();
  const passthrough: string[] = [];
  for (const w of warnings) {
    const m = w.match(/^UNCOVERED_SPEC_REQUIREMENT:[\s\S]*?living spec "([^"]+)"/);
    if (m?.[1]) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        caps.push(m[1]);
      }
    } else {
      passthrough.push(w);
    }
  }
  if (caps.length === 0) return passthrough;
  const shown = caps.slice(0, 6).join(', ');
  const extra = caps.length > 6 ? `, +${caps.length - 6} more` : '';
  const where =
    options.hasReviewBrief === false
      ? 'run `specrule context` to inspect full Invariant(s)'
      : 'inspect full Invariant(s) in .review-brief.md';
  return [
    `UNCOVERED_SPEC_REQUIREMENT: matched ${caps.length} living spec(s) (${shown}${extra}) — ${where}`,
    ...passthrough
  ];
}
