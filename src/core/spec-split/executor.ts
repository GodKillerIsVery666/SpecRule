import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomically } from '../atomic-fs.js';
import { SpecRuleError } from '../errors.js';
import { getLivingSpecsDir, getSpecRuleRoot, toPosixPath } from '../paths.js';
import { assertSafeProjectPath } from '../safe-path.js';
import {
  contractPathCompareKey,
  normalizeContractDirectiveRel
} from '../spec-index/contract-directives.js';
import {
  computeDirPrefixes,
  countTestsInFile,
  extractMentionedPathsFromText,
  getSpecIndexPath
} from '../spec-index/helpers.js';
import {
  boundCapabilityAliases,
  computeCanonicalCapabilityFields
} from '../spec-index/store-sync.js';
import type { ContractTestBaseline, SpecIndexEntry } from '../spec-index/types.js';
import { normalizeRequirementKey } from '../spec-parser.js';
import {
  countLivingSpecMetrics,
  dissectLivingSpec,
  extractGuardrailDirectives,
  normalizeFullInvariantBlockKey,
  normalizeGuardrailKey,
  renderSplitLivingSpec
} from './parser.js';
import type {
  ParsedInvariantBlock,
  ParsedRequirementBlock,
  SpecSplitPlan,
  SpecSplitResult,
  SplitPlanReportTarget
} from './types.js';
import {
  assertValidCapabilityName,
  collectCapabilityContractBaselines,
  DEFAULT_MAX_INVARIANTS,
  DEFAULT_MAX_LINES,
  findActiveChangesTargetingCapabilities,
  loadSpecIndexStrict,
  loadSplitPlanFromFile,
  normalizeSafeRepoRelPath,
  validatePositiveIntBound
} from './validator.js';

export { loadSplitPlanFromFile };

export interface ExecuteSpecSplitOptions {
  dryRun?: boolean;
  allowOversize?: boolean;
  /** Test-only hook to simulate mid-write I/O faults for atomic rollback verification. */
  _injectWriteFaultAtIndex?: number;
}

interface PreparedTargetWrite {
  capability: string;
  append: boolean;
  targetDirAbs: string;
  targetSpecAbs: string;
  renderedMarkdown: string;
  indexEntry: SpecIndexEntry;
  report: SplitPlanReportTarget;
}

/**
 * Validates and atomically executes a lossless living-spec split plan.
 * Fails closed on corrupt spec-index, source drift, active changes targeting source or
 * any target, dropped/duplicated requirements, scenarios, multi-line invariants,
 * guardrails, contractTests baselines, symlink escapes, undeclared existing targets,
 * or post-split bloat.
 */
export function executeSpecSplit(
  projectRoot: string,
  sourceCap: string,
  plan: SpecSplitPlan,
  options: ExecuteSpecSplitOptions = {}
): SpecSplitResult {
  const cap = sourceCap.trim();
  assertValidCapabilityName(cap, 'source');

  if (!plan || plan.planVersion !== 1) {
    throw new SpecRuleError('INVALID_SPLIT_PLAN', 'Split plan must specify planVersion: 1.');
  }
  if (plan.source !== cap) {
    throw new SpecRuleError(
      'INVALID_SPLIT_PLAN',
      `Split plan source "${plan.source}" does not match requested capability "${cap}".`
    );
  }
  if (!Array.isArray(plan.targets) || plan.targets.length === 0) {
    throw new SpecRuleError('INVALID_SPLIT_PLAN', 'Split plan must specify at least one target.');
  }

  const maxLines = validatePositiveIntBound(plan.maxLines, 'maxLines', 1, DEFAULT_MAX_LINES);
  const maxInvariants = validatePositiveIntBound(
    plan.maxInvariants,
    'maxInvariants',
    1,
    DEFAULT_MAX_INVARIANTS
  );

  // 1. Validate core workspace path safety & strict spec-index integrity
  const specRuleRoot = getSpecRuleRoot(projectRoot);
  const livingDir = getLivingSpecsDir(projectRoot);
  const indexPath = getSpecIndexPath(projectRoot);
  const sourceSpecAbs = path.join(livingDir, cap, 'spec.md');
  assertSafeProjectPath(projectRoot, specRuleRoot);
  assertSafeProjectPath(projectRoot, livingDir);
  assertSafeProjectPath(projectRoot, sourceSpecAbs);
  const index = loadSpecIndexStrict(projectRoot);

  if (!fs.existsSync(sourceSpecAbs)) {
    throw new SpecRuleError('SPEC_NOT_FOUND', `Source living spec "${cap}" does not exist.`);
  }

  // 2. Validate target capability names, uniqueness, path safety, and target existence
  const seenTargets = new Set<string>();
  let sourceTargetPlan: (typeof plan.targets)[number] | null = null;
  for (const target of plan.targets) {
    assertValidCapabilityName(target.capability, 'target');
    if (seenTargets.has(target.capability)) {
      throw new SpecRuleError(
        'INVALID_SPLIT_PLAN',
        `Duplicate target capability "${target.capability}" in split plan.`
      );
    }
    seenTargets.add(target.capability);
    if (target.capability === cap) sourceTargetPlan = target;
    const targetDirAbs = path.join(livingDir, target.capability);
    const targetSpecAbs = path.join(targetDirAbs, 'spec.md');
    assertSafeProjectPath(projectRoot, targetDirAbs);
    assertSafeProjectPath(projectRoot, targetSpecAbs);
    if (target.capability !== cap && fs.existsSync(targetSpecAbs) && !target.append) {
      throw new SpecRuleError(
        'TARGET_ALREADY_EXISTS',
        `TARGET_ALREADY_EXISTS: Target living spec "${target.capability}" already exists. Set "append": true in the plan to merge into it explicitly.`
      );
    }
  }

  // 3. Refuse splitting while any active unarchived change targets source OR any target capability
  const activeConflicts = findActiveChangesTargetingCapabilities(projectRoot, [
    cap,
    ...plan.targets.map((t) => t.capability)
  ]);
  if (activeConflicts.length > 0) {
    const desc = activeConflicts.map((c) => `${c.changeId}(${c.capability})`).join(', ');
    throw new SpecRuleError(
      'SPLIT_ACTIVE_CHANGE_CONFLICT',
      `SPLIT_ACTIVE_CHANGE_CONFLICT: Cannot split while active change(s) target affected capabilities: ${desc}. Archive or abandon them first.`
    );
  }

  if (!sourceTargetPlan || !Array.isArray(sourceTargetPlan.requirements) || sourceTargetPlan.requirements.length === 0) {
    throw new SpecRuleError(
      'SPLIT_EMPTY_SOURCE',
      `SPLIT_EMPTY_SOURCE: Source capability "${cap}" must retain at least 1 Requirement to avoid dangling references. Fix: keep a target with "capability": "${cap}" containing >=1 requirement in your plan.`
    );
  }

  // 4. Dissect source & enforce sourceDigest lock
  const sourceMd = fs.readFileSync(sourceSpecAbs, 'utf8');
  const dissected = dissectLivingSpec(sourceMd, cap);
  if (typeof plan.sourceDigest !== 'string' || plan.sourceDigest !== dissected.sourceDigest) {
    throw new SpecRuleError(
      'SPLIT_SOURCE_DRIFT',
      `SPLIT_SOURCE_DRIFT: Source spec "${cap}" changed since plan generation (expected ${plan.sourceDigest || 'missing'}, actual ${dissected.sourceDigest}). Regenerate via \`specrule sync --split-plan ${cap}\`.`
    );
  }
  if (dissected.duplicateRequirementNames.length > 0) {
    throw new SpecRuleError(
      'SPLIT_DUPLICATE_REQUIREMENT',
      `SPLIT_DUPLICATE_REQUIREMENT: Source spec "${cap}" has duplicate requirement title(s): ${dissected.duplicateRequirementNames.join(', ')}.`
    );
  }

  // 5. Build source conservation lookup maps (index + declared contracts)
  const existingSourceEntry = index.capabilities[cap];
  const sourceReqByKey = new Map<string, ParsedRequirementBlock>();
  for (const r of dissected.requirements) sourceReqByKey.set(r.normKey, r);

  const sourceInvByKey = new Map<string, ParsedInvariantBlock>();
  for (const inv of dissected.invariants) sourceInvByKey.set(inv.normKey, inv);

  const sourceGuardrailByKey = new Map<string, string>();
  for (const g of dissected.guardrails) sourceGuardrailByKey.set(normalizeGuardrailKey(g), g);

  const sourceContractByKey = collectCapabilityContractBaselines(
    projectRoot,
    existingSourceEntry,
    sourceMd
  );

  // 6. Prepare all targets in memory & check per-target conservation + bloat
  const assignedReqKeys = new Set<string>();
  const assignedInvKeys = new Set<string>();
  const assignedGuardrailKeys = new Set<string>();
  const assignedContractKeys = new Set<string>();
  const claimedNonSourcePaths = new Set<string>();
  const prepared: PreparedTargetWrite[] = [];
  const now = new Date().toISOString();
  let totalMigratedScenarios = 0;

  for (const target of plan.targets) {
    const targetDirAbs = path.join(livingDir, target.capability);
    const targetSpecAbs = path.join(targetDirAbs, 'spec.md');
    const isAppending = target.capability !== cap && Boolean(target.append) && fs.existsSync(targetSpecAbs);
    const existingTargetMd = isAppending ? fs.readFileSync(targetSpecAbs, 'utf8') : '';
    const existingTargetDissected = isAppending
      ? dissectLivingSpec(existingTargetMd, target.capability)
      : null;

    if (existingTargetDissected && existingTargetDissected.duplicateRequirementNames.length > 0) {
      throw new SpecRuleError(
        'SPLIT_DUPLICATE_REQUIREMENT',
        `SPLIT_DUPLICATE_REQUIREMENT: Existing target "${target.capability}" has duplicate requirement title(s): ${existingTargetDissected.duplicateRequirementNames.join(', ')}.`
      );
    }

    const reqBlocks: string[] = [];
    const targetReqKeySet = new Set<string>();
    let targetScenarios = 0;

    if (existingTargetDissected) {
      for (const er of existingTargetDissected.requirements) {
        reqBlocks.push(er.rawBlock);
        targetReqKeySet.add(er.normKey);
        targetScenarios += er.scenarioCount;
      }
    }

    const reqNames = Array.isArray(target.requirements) ? target.requirements : [];
    if (reqNames.length === 0) {
      throw new SpecRuleError(
        'INVALID_SPLIT_PLAN',
        `Target "${target.capability}" must declare at least 1 Requirement.`
      );
    }

    for (const rawName of reqNames) {
      const key = normalizeRequirementKey(String(rawName ?? ''));
      const srcReq = sourceReqByKey.get(key);
      if (!srcReq) {
        throw new SpecRuleError(
          'SPLIT_UNKNOWN_REQUIREMENT',
          `SPLIT_UNKNOWN_REQUIREMENT: Requirement "${rawName}" for target "${target.capability}" does not exist in "${cap}".`
        );
      }
      if (assignedReqKeys.has(key) || targetReqKeySet.has(key)) {
        throw new SpecRuleError(
          'SPLIT_REQUIREMENT_DUPLICATE',
          `SPLIT_REQUIREMENT_DUPLICATE: Requirement "${rawName}" is assigned more than once or collides with existing target "${target.capability}".`
        );
      }
      assignedReqKeys.add(key);
      targetReqKeySet.add(key);
      reqBlocks.push(srcReq.rawBlock);
      targetScenarios += srcReq.scenarioCount;
      totalMigratedScenarios += srcReq.scenarioCount;
    }

    const invBlocks: string[] = [];
    const targetInvKeys = new Set<string>();
    if (existingTargetDissected) {
      for (const ei of existingTargetDissected.invariants) {
        invBlocks.push(ei.rawBlock);
        targetInvKeys.add(ei.normKey);
      }
    }
    for (const rawInv of Array.isArray(target.invariants) ? target.invariants : []) {
      const key = normalizeFullInvariantBlockKey(String(rawInv ?? ''));
      const srcInv = sourceInvByKey.get(key);
      if (!srcInv) {
        throw new SpecRuleError(
          'SPLIT_INVARIANT_MISSING',
          `SPLIT_INVARIANT_MISSING: Invariant block for "${target.capability}" does not match any complete invariant block in "${cap}" (partial bullet truncation is forbidden). Fix: copy each invariant block string verbatim from \`specrule sync --split-plan ${cap} --json\` without splitting multi-line bullets.`
        );
      }
      assignedInvKeys.add(key);
      if (!targetInvKeys.has(key)) {
        targetInvKeys.add(key);
        invBlocks.push(srcInv.rawBlock);
      }
    }

    const targetGuardrails: string[] = [];
    const targetGuardrailKeys = new Set<string>();
    if (existingTargetDissected) {
      for (const eg of existingTargetDissected.guardrails) {
        const gk = normalizeGuardrailKey(eg);
        if (!targetGuardrailKeys.has(gk)) {
          targetGuardrailKeys.add(gk);
          targetGuardrails.push(eg);
        }
      }
    }
    for (const rawG of Array.isArray(target.guardrails) ? target.guardrails : []) {
      const gk = normalizeGuardrailKey(String(rawG ?? ''));
      const srcG = sourceGuardrailByKey.get(gk);
      if (!srcG) {
        throw new SpecRuleError(
          'SPLIT_UNKNOWN_GUARDRAIL',
          `SPLIT_UNKNOWN_GUARDRAIL: Guardrail "${rawG}" for "${target.capability}" does not match source "${cap}".`
        );
      }
      assignedGuardrailKeys.add(gk);
      if (!targetGuardrailKeys.has(gk)) {
        targetGuardrailKeys.add(gk);
        targetGuardrails.push(srcG);
      }
    }

    // Conserve pre-existing target contracts (index + declared in spec.md) + migrated contracts
    // BEFORE rendering so `<!-- specrule-contracts: ... -->` is losslessly emitted into each target spec.md!
    const existingTargetEntry = isAppending ? index.capabilities[target.capability] : undefined;
    const contractMap = isAppending
      ? collectCapabilityContractBaselines(projectRoot, existingTargetEntry, existingTargetMd)
      : new Map<string, ContractTestBaseline>();

    for (const rawContract of Array.isArray(target.contractTests) ? target.contractTests : []) {
      const cleanRel = normalizeContractDirectiveRel(String(rawContract ?? ''));
      const ck = contractPathCompareKey(cleanRel);
      const srcContract = sourceContractByKey.get(ck);
      if (!srcContract) {
        throw new SpecRuleError(
          'SPLIT_UNKNOWN_CONTRACT',
          `SPLIT_UNKNOWN_CONTRACT: Contract test "${rawContract}" for "${target.capability}" is not bound to "${cap}".`
        );
      }
      assignedContractKeys.add(ck);
      const absTest = path.join(projectRoot, ...srcContract.file.split('/'));
      assertSafeProjectPath(projectRoot, absTest);
      const diskCount = fs.existsSync(absTest) ? countTestsInFile(absTest) : 0;
      const prev = contractMap.get(ck);
      const srcIsV2 = (srcContract.counterVersion ?? 1) >= 2;
      const prevIsV2 = prev ? (prev.counterVersion ?? 1) >= 2 : false;
      const baselineTestCount =
        srcIsV2 || prevIsV2
          ? Math.max(
              prevIsV2 ? prev!.baselineTestCount : 0,
              srcIsV2 ? srcContract.baselineTestCount : 0,
              diskCount
            )
          : diskCount > 0
            ? diskCount
            : srcContract.baselineTestCount;
      contractMap.set(ck, {
        file: srcContract.file,
        baselineTestCount,
        counterVersion: diskCount > 0 || srcIsV2 || prevIsV2 ? 2 : 1
      });
    }

    const contractList = Array.from(contractMap.values()).sort((a, b) =>
      a.file.localeCompare(b.file)
    );

    const renderedMarkdown = renderSplitLivingSpec({
      capability: target.capability,
      requirementsHeading: dissected.requirementsHeading,
      requirementBlocks: reqBlocks,
      invariantBlocks: invBlocks,
      guardrails: targetGuardrails,
      contractTests: contractList.map((c) => c.file),
      existingPreamble: isAppending
        ? existingTargetDissected?.preamble
        : target.capability === cap
          ? dissected.preamble
          : undefined,
      trailingProse: isAppending
        ? existingTargetDissected?.trailingProse
        : target.capability === cap
          ? dissected.trailingProse
          : undefined
    });

    const metrics = countLivingSpecMetrics(renderedMarkdown);
    if (!options.allowOversize && (metrics.lineCount > maxLines || metrics.uniqueInvariants > maxInvariants)) {
      throw new SpecRuleError(
        'POST_SPLIT_BLOAT',
        `POST_SPLIT_BLOAT: Target "${target.capability}" would have ${metrics.lineCount} lines (max ${maxLines}) and ${metrics.uniqueInvariants} invariants (max ${maxInvariants}). Split further or pass --allow-oversize.`
      );
    }

    const candidatePaths = new Set<string>([
      ...(existingTargetEntry?.paths ?? []),
      ...extractMentionedPathsFromText(renderedMarkdown)
    ]);
    for (const explicitP of Array.isArray(target.paths) ? target.paths : []) {
      const normP = normalizeSafeRepoRelPath(String(explicitP ?? ''));
      if (normP) candidatePaths.add(normP);
    }
    const livePaths: string[] = [];
    for (const p of Array.from(candidatePaths).sort()) {
      const normP = normalizeSafeRepoRelPath(p);
      if (!normP) continue;
      const absP = path.join(projectRoot, ...normP.split('/'));
      assertSafeProjectPath(projectRoot, absP);
      if (fs.existsSync(absP)) {
        livePaths.push(normP);
        if (target.capability !== cap) {
          claimedNonSourcePaths.add(contractPathCompareKey(normP));
        }
      }
    }

    const targetAliases = boundCapabilityAliases(
      [],
      target.capability === cap
        ? (existingSourceEntry?.aliases ?? [])
        : (existingTargetEntry?.aliases ?? [])
    );
    const {
      invariants: indexedInvariants,
      keywords,
      guardrailScopes
    } = computeCanonicalCapabilityFields(
      projectRoot,
      target.capability,
      renderedMarkdown,
      livePaths,
      targetAliases
    );
    const recentDecisions =
      target.capability === cap
        ? (existingSourceEntry?.recentDecisions ?? [])
        : [
            {
              changeId: `split-from-${cap}`,
              summary: `Lossless split from ${cap} (${reqNames.length} req(s))`,
              updatedAt: now
            },
            ...(existingTargetEntry?.recentDecisions ?? [])
          ].slice(0, 3);

    const renderedGuardrails = extractGuardrailDirectives(renderedMarkdown, target.capability);
    prepared.push({
      capability: target.capability,
      append: isAppending,
      targetDirAbs,
      targetSpecAbs,
      renderedMarkdown,
      indexEntry: {
        capability: target.capability,
        specPath: `specrule/specs/${target.capability}/spec.md`,
        paths: livePaths,
        dirPrefixes: computeDirPrefixes(livePaths),
        aliases: targetAliases,
        invariants: indexedInvariants,
        keywords,
        ...(guardrailScopes.length > 0 ? { guardrailScopes } : {}),
        contractTests: contractList,
        recentDecisions,
        updatedAt: now
      },
      report: {
        capability: target.capability,
        append: isAppending,
        requirementCount: reqBlocks.length,
        scenarioCount: targetScenarios,
        invariantCount: metrics.uniqueInvariants,
        guardrailCount: renderedGuardrails.length,
        contractTestCount: contractList.length,
        pathCount: livePaths.length,
        estimatedLines: metrics.lineCount
      }
    });
  }

  // Retain unmapped live source paths on remaining source entry
  const sourcePrepared = prepared.find((p) => p.capability === cap)!;
  if (existingSourceEntry) {
    const retained = new Set<string>(sourcePrepared.indexEntry.paths);
    for (const oldPath of existingSourceEntry.paths ?? []) {
      const normOld = normalizeSafeRepoRelPath(oldPath);
      if (!normOld || claimedNonSourcePaths.has(contractPathCompareKey(normOld))) continue;
      const absP = path.join(projectRoot, ...normOld.split('/'));
      assertSafeProjectPath(projectRoot, absP);
      if (fs.existsSync(absP)) retained.add(normOld);
    }
    const sortedRetained = Array.from(retained).sort();
    sourcePrepared.indexEntry.paths = sortedRetained;
    sourcePrepared.indexEntry.dirPrefixes = computeDirPrefixes(sortedRetained);
    const refreshed = computeCanonicalCapabilityFields(
      projectRoot,
      sourcePrepared.capability,
      sourcePrepared.renderedMarkdown,
      sortedRetained,
      sourcePrepared.indexEntry.aliases
    );
    sourcePrepared.indexEntry.keywords = refreshed.keywords;
    sourcePrepared.report.pathCount = sortedRetained.length;
  }

  // 7. Global 100% conservation assertions
  const missingReqs = dissected.requirements
    .filter((r) => !assignedReqKeys.has(r.normKey))
    .map((r) => r.name);
  if (missingReqs.length > 0) {
    throw new SpecRuleError(
      'SPLIT_REQUIREMENT_MISSING',
      `SPLIT_REQUIREMENT_MISSING: Requirement(s) from "${cap}" not assigned to any target: ${missingReqs.join(', ')}.`
    );
  }
  if (totalMigratedScenarios !== dissected.totalScenarios) {
    throw new SpecRuleError(
      'SPLIT_SCENARIO_MISMATCH',
      `SPLIT_SCENARIO_MISMATCH: Scenario count conservation failed (${dissected.totalScenarios} -> ${totalMigratedScenarios}).`
    );
  }
  const missingInvs = dissected.invariants
    .filter((inv) => !assignedInvKeys.has(inv.normKey))
    .map((inv) => inv.firstLine);
  if (missingInvs.length > 0) {
    throw new SpecRuleError(
      'SPLIT_INVARIANT_MISSING',
      `SPLIT_INVARIANT_MISSING: Invariant block(s) from "${cap}" not conserved across targets: ${missingInvs.join('; ')}.`
    );
  }
  const missingGuardrails = dissected.guardrails.filter(
    (g) => !assignedGuardrailKeys.has(normalizeGuardrailKey(g))
  );
  if (missingGuardrails.length > 0) {
    throw new SpecRuleError(
      'SPLIT_GUARDRAIL_MISSING',
      `SPLIT_GUARDRAIL_MISSING: Guardrail directive(s) from "${cap}" not conserved across targets: ${missingGuardrails.join('; ')}.`
    );
  }
  const renderedGuardrailUnion = new Set<string>();
  for (const item of prepared) {
    for (const rg of extractGuardrailDirectives(item.renderedMarkdown, item.capability)) {
      renderedGuardrailUnion.add(normalizeGuardrailKey(rg));
    }
  }
  const missingRendered = dissected.guardrails.filter(
    (g) => !renderedGuardrailUnion.has(normalizeGuardrailKey(g))
  );
  if (missingRendered.length > 0) {
    throw new SpecRuleError(
      'SPLIT_GUARDRAIL_MISSING',
      `SPLIT_GUARDRAIL_MISSING: Rendered target specs lost guardrail directive(s): ${missingRendered.join('; ')}.`
    );
  }
  const missingContracts = Array.from(sourceContractByKey.entries())
    .filter(([k]) => !assignedContractKeys.has(k))
    .map(([, v]) => v.file);
  if (missingContracts.length > 0) {
    throw new SpecRuleError(
      'SPLIT_CONTRACT_MISSING',
      `SPLIT_CONTRACT_MISSING: Bound contract test(s) from "${cap}" not assigned to any target: ${missingContracts.join(', ')}.`
    );
  }

  // 8. Pure --dry-run exits with zero disk writes
  if (options.dryRun) {
    return {
      ok: true,
      dryRun: true,
      source: cap,
      sourceDigest: dissected.sourceDigest,
      targets: prepared.map((p) => p.report),
      writtenFiles: [],
      warnings: []
    };
  }

  // 9. Atomic multi-file write with full rollback
  const backups = new Map<string, string | null>();
  const createdDirs: string[] = [];
  const writtenFiles: string[] = [];
  const captureBackup = (absFile: string) => {
    if (!backups.has(absFile)) {
      backups.set(absFile, fs.existsSync(absFile) ? fs.readFileSync(absFile, 'utf8') : null);
    }
  };
  captureBackup(indexPath);
  for (const item of prepared) captureBackup(item.targetSpecAbs);

  try {
    for (let i = 0; i < prepared.length; i++) {
      const item = prepared[i]!;
      if (options._injectWriteFaultAtIndex === i) {
        throw new Error(`Injected write fault at target index ${i}`);
      }
      if (!fs.existsSync(item.targetDirAbs)) {
        fs.mkdirSync(item.targetDirAbs, { recursive: true });
        createdDirs.push(item.targetDirAbs);
      }
      writeFileAtomically(item.targetSpecAbs, item.renderedMarkdown);
      writtenFiles.push(toPosixPath(path.relative(projectRoot, item.targetSpecAbs)));
    }
    if (options._injectWriteFaultAtIndex === prepared.length) {
      throw new Error('Injected write fault at spec-index.json');
    }
    const nextCapabilities: Record<string, SpecIndexEntry> = { ...index.capabilities };
    for (const item of prepared) nextCapabilities[item.capability] = item.indexEntry;
    const sortedCapabilities: Record<string, SpecIndexEntry> = {};
    for (const key of Object.keys(nextCapabilities).sort()) {
      sortedCapabilities[key] = nextCapabilities[key]!;
    }
    writeFileAtomically(
      indexPath,
      `${JSON.stringify({ version: 1 as const, updatedAt: now, capabilities: sortedCapabilities }, null, 2)}\n`
    );
    writtenFiles.push(toPosixPath(path.relative(projectRoot, indexPath)));
  } catch (err) {
    for (const [absFile, priorContent] of backups.entries()) {
      try {
        if (priorContent === null) fs.rmSync(absFile, { force: true });
        else writeFileAtomically(absFile, priorContent);
      } catch {}
    }
    for (const dirAbs of createdDirs.reverse()) {
      try {
        fs.rmSync(dirAbs, { recursive: true, force: true });
      } catch {}
    }
    throw err;
  }

  return {
    ok: true,
    dryRun: false,
    source: cap,
    sourceDigest: dissected.sourceDigest,
    targets: prepared.map((p) => p.report),
    writtenFiles,
    warnings: []
  };
}
