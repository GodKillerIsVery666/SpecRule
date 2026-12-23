import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveGitProjectContext } from '../git-commits.js';
import {
  maskMarkdownCodeForInlineDirectives,
  maskMarkdownFencedCodeBlocks
} from '../markdown-fence.js';
import { getChangeDir, getLivingSpecsDir, toPosixPath } from '../paths.js';
import { isTestSourcePath } from '../review-planner/risk-rules.js';
import { normalizeRequirementKey, parseDeltaSpec, parseLivingSpec } from '../spec-parser.js';
import { listDeltaSpecCapabilities } from '../validator.js';
import { countTestsInFile, loadSpecIndex } from './helpers.js';
import type {
  AuditedContractMigration,
  AuditedContractRetirement,
  ContractTestBaseline,
  RawContractMigrationDirective,
  RawContractRetirementDirective,
  SpecIndexFile
} from './types.js';

export function normalizeContractDirectiveRel(raw: string): string {
  return path.posix.normalize(toPosixPath(raw.trim().replace(/^`|`$/g, '')).replace(/\\/g, '/')).replace(/^\.\//, '');
}

export function contractPathCompareKey(rel: string): string {
  const norm = normalizeContractDirectiveRel(rel);
  return process.platform === 'win32' || process.platform === 'darwin' ? norm.toLowerCase() : norm;
}

export function parseContractDirectivesFromDelta(deltaMarkdown: string): {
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

export function isContainedRealPath(absTarget: string, projectRoot: string): boolean {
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

export function collectLivingRequirementKeys(projectRoot: string, capability: string): Set<string> {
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
