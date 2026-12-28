import fs from 'node:fs';
import path from 'node:path';
import { SpecRuleError } from '../errors.js';
import { getLivingSpecsDir } from '../paths.js';
import { assertSafeProjectPath } from '../safe-path.js';
import {
  contractPathCompareKey,
  normalizeContractDirectiveRel
} from '../spec-index/contract-directives.js';
import {
  countTestsInFile,
  extractDeclaredContractsFromSpec,
  extractMentionedPathsFromText,
  loadSpecIndex
} from '../spec-index/helpers.js';
import {
  countLivingSpecMetrics,
  dissectLivingSpec,
  normalizeGuardrailKey,
  renderSplitLivingSpec
} from './parser.js';
import type {
  ParsedInvariantBlock,
  ParsedRequirementBlock,
  SpecSplitPlan,
  SpecSplitResult,
  SplitPlanReportTarget,
  SplitTargetPlan
} from './types.js';

const DEFAULT_MAX_LINES = 400;
const DEFAULT_MAX_INVARIANTS = 20;
const VALID_CAP_RE = /^[a-z0-9][a-z0-9-]*$/;

interface TargetBucket {
  capability: string;
  requirements: ParsedRequirementBlock[];
  invariants: ParsedInvariantBlock[];
  guardrails: string[];
  contractTests: string[];
  paths: Set<string>;
}

function tokenizeTopic(text: string): Set<string> {
  const stop = new Set([
    'spec',
    'rule',
    'specrule',
    'test',
    'tests',
    'src',
    'core',
    'and',
    'the',
    'for',
    'with',
    'from',
    'must',
    'never',
    'all',
    'when',
    'then'
  ]);
  const tokens = new Set<string>();
  for (const m of text.toLowerCase().matchAll(/[a-z][a-z0-9]{2,}|[\u4e00-\u9fa5]{2,}/g)) {
    const tok = m[0]!;
    if (!stop.has(tok)) tokens.add(tok);
  }
  return tokens;
}

function scoreOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let score = 0;
  for (const tok of a) {
    if (b.has(tok)) score++;
  }
  return score;
}

function estimateBucketLines(bucket: TargetBucket, heading: string, trailingProse?: string): number {
  const rendered = renderSplitLivingSpec({
    capability: bucket.capability,
    requirementsHeading: heading,
    requirementBlocks: bucket.requirements.map((r) => r.rawBlock),
    invariantBlocks: bucket.invariants.map((i) => i.rawBlock),
    guardrails: bucket.guardrails,
    trailingProse
  });
  return countLivingSpecMetrics(rendered).lineCount;
}

function bucketText(bucket: TargetBucket): string {
  return [
    bucket.capability,
    ...bucket.requirements.map((r) => r.rawBlock),
    ...Array.from(bucket.paths)
  ].join('\n');
}

function makeTargetName(sourceCap: string, index: number, used: Set<string>): string {
  let n = index;
  while (true) {
    const candidate = `${sourceCap}-part-${n}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
    n++;
  }
}

/**
 * Generates a read-only, deterministic split plan for a living spec capability.
 * Never mutates any files on disk.
 */
export function generateSpecSplitPlan(
  projectRoot: string,
  sourceCap: string,
  options: { maxLines?: number; maxInvariants?: number } = {}
): { plan: SpecSplitPlan; preview: SpecSplitResult } {
  const cap = sourceCap.trim();
  if (!VALID_CAP_RE.test(cap) || cap === '_archive') {
    throw new SpecRuleError('INVALID_ARGUMENT', `Invalid capability name "${sourceCap}".`);
  }

  const maxLines = Math.max(20, Math.floor(options.maxLines ?? DEFAULT_MAX_LINES));
  const maxInvariants = Math.max(1, Math.floor(options.maxInvariants ?? DEFAULT_MAX_INVARIANTS));
  const livingSpecAbs = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
  assertSafeProjectPath(projectRoot, livingSpecAbs);
  if (!fs.existsSync(livingSpecAbs)) {
    throw new SpecRuleError('SPEC_NOT_FOUND', `Living spec "${cap}" does not exist (${livingSpecAbs}).`);
  }

  const markdown = fs.readFileSync(livingSpecAbs, 'utf8');
  const dissected = dissectLivingSpec(markdown, cap);
  if (dissected.duplicateRequirementNames.length > 0) {
    throw new SpecRuleError(
      'SPLIT_DUPLICATE_REQUIREMENT',
      `Source living spec "${cap}" contains duplicate requirement title(s): ${dissected.duplicateRequirementNames.join(', ')}. Deduplicate them before splitting.`
    );
  }
  if (dissected.requirements.length === 0) {
    throw new SpecRuleError(
      'SPLIT_EMPTY_SOURCE',
      `Source living spec "${cap}" has 0 requirements to split.`
    );
  }

  const usedNames = new Set<string>([cap]);
  const buckets: TargetBucket[] = [];
  const createBucket = (name: string): TargetBucket => ({
    capability: name,
    requirements: [],
    invariants: [],
    guardrails: [],
    contractTests: [],
    paths: new Set<string>()
  });

  // Step 1: Partition requirements deterministically respecting maxLines while keeping source non-empty.
  let current = createBucket(cap);
  buckets.push(current);
  const reqBudget = Math.max(12, maxLines - Math.min(40, Math.ceil(maxLines * 0.2)));

  for (const req of dissected.requirements) {
    const reqLines = req.rawBlock.split('\n').length + 2;
    const curLines = estimateBucketLines(
      current,
      dissected.requirementsHeading,
      current.capability === cap ? dissected.trailingProse : undefined
    );
    if (current.requirements.length > 0 && curLines + reqLines > reqBudget) {
      current = createBucket(makeTargetName(cap, buckets.length + 1, usedNames));
      buckets.push(current);
    }
    current.requirements.push(req);
    for (const p of extractMentionedPathsFromText(req.rawBlock)) {
      current.paths.add(p);
    }
    for (const g of req.guardrails) {
      if (!current.guardrails.some((e) => normalizeGuardrailKey(e) === normalizeGuardrailKey(g))) {
        current.guardrails.push(g);
      }
    }
  }

  // Step 2: Assign every invariant block by token overlap while honoring maxInvariants per bucket.
  const bucketTokens = buckets.map((b) => tokenizeTopic(bucketText(b)));
  for (const inv of dissected.invariants) {
    const invTokens = tokenizeTopic(inv.rawBlock);
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < buckets.length; i++) {
      if (buckets[i]!.invariants.length >= maxInvariants) continue;
      const score = scoreOverlap(invTokens, bucketTokens[i]!);
      if (
        score > bestScore ||
        (score === bestScore && buckets[i]!.invariants.length < (buckets[bestIdx]?.invariants.length ?? Infinity))
      ) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) {
      bestIdx = 0;
      for (let i = 1; i < buckets.length; i++) {
        if (buckets[i]!.invariants.length < buckets[bestIdx]!.invariants.length) bestIdx = i;
      }
    }
    buckets[bestIdx]!.invariants.push(inv);
  }

  // Step 3: Assign any remaining top-level guardrails not embedded inside a requirement block.
  for (const g of dissected.guardrails) {
    const key = normalizeGuardrailKey(g);
    const alreadyAssigned = buckets.some((b) =>
      b.guardrails.some((bg) => normalizeGuardrailKey(bg) === key)
    );
    if (alreadyAssigned) continue;
    const gTokens = tokenizeTopic(g);
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < buckets.length; i++) {
      const score = scoreOverlap(gTokens, bucketTokens[i]!);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    buckets[bestIdx]!.guardrails.push(g);
  }

  // Step 4: Collect bound contracts from BOTH spec-index.json AND spec.md `specrule-contracts` declarations
  const index = loadSpecIndex(projectRoot);
  const existingEntry = index.capabilities[cap];
  const contractFilesByKey = new Map<string, string>();
  for (const c of existingEntry?.contractTests ?? []) {
    const clean = normalizeContractDirectiveRel(c.file);
    if (clean) contractFilesByKey.set(contractPathCompareKey(clean), clean);
  }
  for (const rel of extractDeclaredContractsFromSpec(markdown)) {
    const clean = normalizeContractDirectiveRel(rel);
    if (!clean || clean.startsWith('..') || path.isAbsolute(clean)) continue;
    const key = contractPathCompareKey(clean);
    if (!contractFilesByKey.has(key)) {
      const absTest = path.join(projectRoot, ...clean.split('/'));
      try {
        assertSafeProjectPath(projectRoot, absTest);
        if (fs.existsSync(absTest) && countTestsInFile(absTest) > 0) {
          contractFilesByKey.set(key, clean);
        }
      } catch {
        // Skip unsafe paths in read-only planner; executor will fail closed
      }
    }
  }

  for (const file of contractFilesByKey.values()) {
    const cTokens = tokenizeTopic(file);
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < buckets.length; i++) {
      const score = scoreOverlap(cTokens, bucketTokens[i]!);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    buckets[bestIdx]!.contractTests.push(file);
  }

  const targets: SplitTargetPlan[] = [];
  const reportTargets: SplitPlanReportTarget[] = [];

  for (const b of buckets) {
    const rendered = renderSplitLivingSpec({
      capability: b.capability,
      requirementsHeading: dissected.requirementsHeading,
      requirementBlocks: b.requirements.map((r) => r.rawBlock),
      invariantBlocks: b.invariants.map((i) => i.rawBlock),
      guardrails: b.guardrails,
      contractTests: b.contractTests,
      existingPreamble: b.capability === cap ? dissected.preamble : undefined,
      trailingProse: b.capability === cap ? dissected.trailingProse : undefined
    });
    const metrics = countLivingSpecMetrics(rendered);
    targets.push({
      capability: b.capability,
      requirements: b.requirements.map((r) => r.name),
      invariants: b.invariants.map((i) => i.rawBlock),
      ...(b.guardrails.length > 0 ? { guardrails: b.guardrails } : {}),
      ...(b.contractTests.length > 0 ? { contractTests: b.contractTests.sort() } : {}),
      ...(b.paths.size > 0 ? { paths: Array.from(b.paths).sort() } : {})
    });
    reportTargets.push({
      capability: b.capability,
      append: false,
      requirementCount: b.requirements.length,
      scenarioCount: b.requirements.reduce((sum, r) => sum + r.scenarioCount, 0),
      invariantCount: metrics.uniqueInvariants,
      guardrailCount: b.guardrails.length,
      contractTestCount: b.contractTests.length,
      pathCount: b.paths.size,
      estimatedLines: metrics.lineCount
    });
  }

  const plan: SpecSplitPlan = {
    planVersion: 1,
    source: cap,
    sourceDigest: dissected.sourceDigest,
    maxLines,
    maxInvariants,
    targets
  };

  const preview: SpecSplitResult = {
    ok: true,
    dryRun: true,
    source: cap,
    sourceDigest: dissected.sourceDigest,
    targets: reportTargets,
    writtenFiles: [],
    warnings: []
  };

  return { plan, preview };
}
