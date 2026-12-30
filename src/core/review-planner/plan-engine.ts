import fs from 'node:fs';
import path from 'node:path';
import type { ReviewTier } from '../../types.js';
import { loadConfigSafe } from '../config.js';
import { SpecRuleError } from '../errors.js';
import type { resolveGitProjectContext, resolveVerifiedBaselineDiffRange } from '../git-commits.js';
import { getChangeDir } from '../paths.js';
import { validateChangeContractDirectives } from '../spec-index/contract-directives.js';
import { parseDeltaSpec } from '../spec-parser.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from '../validator.js';
import {
  DEFAULT_QUICK_FORBIDDEN_GLOBS,
  DOMAIN_FAILURE_CLASSES,
  SOFT_STRICT_CONTENT_REGEX,
  STANDARD_CONTENT_REGEX,
  STRICT_CONTENT_REGEX,
  STRICT_NATIVE_CONTENT_REGEX,
  detectAuthDeclarationRisk,
  detectBehaviorDomains,
  hasLinearSqlRisk,
  isHardStrictPath,
  isProductionSourcePath,
  isSoftStrictPath,
  isStandardRiskPath,
  isStylesheetAssetPath,
  matchesSimpleGlob,
  stripCommentsForRiskScan
} from './risk-rules.js';
import {
  maxReviewTier,
  type ReviewExecutionMode,
  type ReviewPlan,
  type ReviewRiskHit,
  type WorkspaceDiffSnapshot
} from './types.js';
import { countFileLines, inspectWorkspaceChanges } from './workspace-diff.js';

export function countChangeScenarios(changeDir: string): number {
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
export function computeReviewPlanWithPaths(
  projectRoot: string,
  changeId: string
): { plan: ReviewPlan; untrackedAbsPathByRel: Map<string, string>; gitCtx?: ReturnType<typeof resolveGitProjectContext>; baseline?: ReturnType<typeof resolveVerifiedBaselineDiffRange>; hasTrackedDiff: boolean } {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const { config, parseError, configErrors } = loadConfigSafe(projectRoot);
  if (parseError || configErrors.length > 0) {
    const detail = parseError ?? configErrors.join('; ');
    throw new SpecRuleError(
      'INVALID_CONFIG',
      `INVALID_CONFIG: Refusing to compute review plan while specrule/config.yaml has invalid security configuration (${detail}).`
    );
  }
  const meta = readChangeMetadata(changeDir, changeId);
  const snapshot = inspectWorkspaceChanges(projectRoot, {
    changeId,
    baseSha: meta.baseSha,
    baseTree: meta.baseTree,
    mergedCommits: meta.mergedCommits
  });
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
    const skipSize = isStylesheetAssetPath(rel);
    if (untrackedSet.has(rel)) {
      untrackedProductionFiles.push(rel);
      if (!skipSize) {
        const abs = snapshot.untrackedAbsPathByRel.get(rel) ?? path.join(projectRoot, ...rel.split('/'));
        changedProductionLines += countFileLines(abs);
      }
    } else if (!skipSize) {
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

    if (isHardStrictPath(rel)) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason: 'high-risk security/auth/migration path'
      });
      continue;
    }

    const addedText = snapshot.addedTextByFile.get(rel) ?? '';
    const scannedText = addedText ? stripCommentsForRiskScan(addedText, rel) : '';
    const sqlRisk = addedText
      ? hasLinearSqlRisk(addedText, rel)
      : { hasDml: false, hasInterpolatedDml: false };
    if (
      scannedText &&
      (STRICT_CONTENT_REGEX.test(scannedText) ||
        STRICT_NATIVE_CONTENT_REGEX.test(scannedText) ||
        sqlRisk.hasInterpolatedDml)
    ) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason: sqlRisk.hasInterpolatedDml
          ? 'high-risk interpolated/concatenated SQL query in diff'
          : 'high-risk execution/crypto/schema/network pattern in diff'
      });
      continue;
    }

    const authDecl = addedText
      ? detectAuthDeclarationRisk(addedText, rel)
      : { hasAuthDecl: false, hasTenantContext: false, hasAuthSecurityContext: false };

    // Auth/access-control declaration paired with SQL or tenant isolation ALWAYS escalates to STRICT,
    // including inside soft-strict paths (prevents purity escape downgrade on `src/billing/guard.ts`!)
    if (authDecl.hasAuthDecl && (sqlRisk.hasDml || authDecl.hasTenantContext)) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: rel,
        level: 'strict',
        reason:
          'auth/access-control declaration paired with SQL or tenant isolation in diff (AUTH_SQL_OR_TENANT)'
      });
      continue;
    }

    if (isSoftStrictPath(rel)) {
      if (scannedText && (SOFT_STRICT_CONTENT_REGEX.test(scannedText) || sqlRisk.hasDml)) {
        riskFloor = maxReviewTier(riskFloor, 'strict');
        riskHits.push({
          file: rel,
          level: 'strict',
          reason: 'payment/billing path paired with async I/O, auth, concurrency, SQL, or persistence risk'
        });
      } else {
        riskFloor = maxReviewTier(riskFloor, 'standard');
        riskHits.push({
          file: rel,
          level: 'standard',
          reason: 'pure in-memory financial/billing calculation (purity escape -> standard)'
        });
      }
      continue;
    }

    if (authDecl.hasAuthDecl && authDecl.hasAuthSecurityContext) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'auth/access-control declaration in diff (AUTH_DECLARATION)'
      });
      continue;
    }

    if (sqlRisk.hasDml) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'structured SQL DML query in diff (SQL_DML)'
      });
      continue;
    }

    if (isStandardRiskPath(rel)) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'domain-sensitive path (currency/rounding/workflow/parser/store)'
      });
    } else if (scannedText && STANDARD_CONTENT_REGEX.test(scannedText)) {
      riskFloor = maxReviewTier(riskFloor, 'standard');
      riskHits.push({
        file: rel,
        level: 'standard',
        reason: 'numeric rounding/currency/transaction semantics in diff'
      });
    }
  }

  // Any delta removing a living invariant ALWAYS escalates to STRICT review
  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
    if (!fs.existsSync(specPath)) continue;
    const parsed = parseDeltaSpec(fs.readFileSync(specPath, 'utf8'));
    if (parsed.removedInvariants && parsed.removedInvariants.length > 0) {
      riskFloor = maxReviewTier(riskFloor, 'strict');
      riskHits.push({
        file: `specrule/changes/${changeId}/specs/${cap}/spec.md`,
        level: 'strict',
        reason: `removes ${parsed.removedInvariants.length} living invariant(s) (requires STRICT review)`
      });
    }
  }

  // Evaluate sizeFloor (v0.5.1: size alone caps at standard; never forces strict blind subagent without risk signals!)
  let sizeFloor: ReviewTier = 'light';
  const tierReasons: string[] = [];

  if (changedProductionLines > 150 || productionFiles.length > 3) {
    sizeFloor = 'standard';
    if (changedProductionLines > 150) {
      tierReasons.push(`production diff size ${changedProductionLines} lines (> 150)`);
    }
    if (productionFiles.length > 3) {
      tierReasons.push(`${productionFiles.length} production files changed (> 3)`);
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
      ? 'single-blind-probe-subagent'
      : computedTier === 'standard'
        ? 'in-session-second-pass'
        : 'self-structured';

  const outputBudgetLines =
    computedTier === 'strict' ? 80 : computedTier === 'standard' ? 60 : 40;

  const noTestRerunDirective =
    computedTier === 'strict'
      ? 'Blind subagent MUST NOT read design.md, run git commands, or re-run existing test suites; inspect .review-brief.md + truncated files and write EXACTLY 1 probe file in specrule/changes/<id>/.probes/ (2-4 cases, <=12 assertions, <=150 lines, <=60s, no prod edits).'
      : 'Do NOT run git diff/log or re-run the test suite; perform Stage 1 + adversarial SECOND-PASS directly from .review-brief.md, evidence.md, and any truncated files.';

  const { behaviorDomains, failureClassChecklist } = detectBehaviorDomains(
    productionFiles,
    snapshot.addedTextByFile
  );

  const plan: ReviewPlan = {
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
    behaviorDomains,
    failureClassChecklist,
    noTestRerunDirective
  };
  return { plan, untrackedAbsPathByRel: snapshot.untrackedAbsPathByRel, gitCtx: snapshot.gitCtx, baseline: snapshot.baseline, hasTrackedDiff: snapshot.trackedChangedLines.size > 0 };
}

export function computeReviewPlan(projectRoot: string, changeId: string): ReviewPlan {
  return computeReviewPlanWithPaths(projectRoot, changeId).plan;
}
