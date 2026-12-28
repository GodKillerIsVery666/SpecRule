import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { writeFileAtomically } from '../atomic-fs.js';
import { loadConfig } from '../config.js';
import { computeLineDiff } from '../diff.js';
import { SpecRuleError } from '../errors.js';
import { computeArtifactsFingerprint } from '../fingerprint.js';
import { CHANGE_META_FILE, getChangeDir } from '../paths.js';
import {
  extractAssertionTokens,
  isStrictAppendOnlyBlockConserved,
  type TestBlockSnapshot,
  verifyRedReceiptAtGreen
} from '../red-receipt.js';
import { computeReviewPlan, hasStrictRiskSignal } from '../review-planner.js';
import { hasLinearSqlRisk, stripCommentsForRiskScan } from '../review-planner/risk-rules.js';
import { checkForbidGuardrails, checkLivingContractIntegrity } from '../spec-index.js';
import { scanScenarioTraceability } from '../traceability.js';
import { readChangeMetadata } from '../validator.js';
import {
  collectWorkspaceSnapshot,
  REVIEWED_SNAPSHOT_FILE,
  saveReviewedWorkspaceSnapshot
} from './review-snapshot.js';
import type { RefreshReviewResult, ReviewedWorkspaceSnapshot } from './types.js';

const MAX_POST_REVIEW_REFRESH_FILES = 2;
const MAX_POST_REVIEW_REFRESH_LINES = 40;
const MAX_POST_REVIEW_REFRESH_COUNT = 1;
const HUNK_CONTEXT_WINDOW_LINES = 10;

/**
 * Checks whether a post-review edit introduces ANY strict security signal:
 * 1) Direct strict hit on added lines (or strict path / custom riskGlob);
 * 2) Comment-unmasking hit (e.g., removing block-comment delimiters around existing `eval(...)`);
 * 3) Per-hunk +-10-line context window escalation (catches multiline split SQL injection / auth
 *    declarations even in legacy files that already contain an unrelated strict call elsewhere);
 * 4) Whole-file fallback escalation.
 */
function introducesPostReviewStrictRisk(
  rel: string,
  before: string,
  after: string,
  ops: ReturnType<typeof computeLineDiff>,
  addedText: string,
  riskGlobs: string[]
): boolean {
  if (hasStrictRiskSignal(rel, addedText, riskGlobs)) return true;

  // Comment-stripped diff catches deleting `/*` / `*/` to uncomment pre-existing strict code
  const beforeStripped = stripCommentsForRiskScan(before, rel);
  const afterStripped = stripCommentsForRiskScan(after, rel);
  if (beforeStripped !== afterStripped) {
    const strippedAdded = computeLineDiff(beforeStripped, afterStripped)
      .filter((op) => op.type === 'add')
      .map((op) => op.text);
    if (strippedAdded.length > 0 && hasStrictRiskSignal(rel, strippedAdded.join('\n'), riskGlobs)) {
      return true;
    }
  }

  // Per-hunk local context comparison defeats whole-file boolean short-circuiting by unrelated legacy code
  const beforeLines = before.replace(/\r\n/g, '\n').split('\n');
  const afterLines = after.replace(/\r\n/g, '\n').split('\n');
  let bIdx = 0;
  let aIdx = 0;
  let hunkBStart = -1;
  let hunkBEnd = -1;
  let hunkAStart = -1;
  let hunkAEnd = -1;

  const checkHunk = (): boolean => {
    if (hunkBStart === -1) return false;
    const bSlice = beforeLines
      .slice(Math.max(0, hunkBStart - HUNK_CONTEXT_WINDOW_LINES), Math.min(beforeLines.length, hunkBEnd + HUNK_CONTEXT_WINDOW_LINES))
      .join('\n');
    const aSlice = afterLines
      .slice(Math.max(0, hunkAStart - HUNK_CONTEXT_WINDOW_LINES), Math.min(afterLines.length, hunkAEnd + HUNK_CONTEXT_WINDOW_LINES))
      .join('\n');
    hunkBStart = -1;
    hunkBEnd = -1;
    hunkAStart = -1;
    hunkAEnd = -1;
    return (
      (!hasStrictRiskSignal(rel, bSlice, riskGlobs) && hasStrictRiskSignal(rel, aSlice, riskGlobs)) ||
      (!hasLinearSqlRisk(bSlice, rel).hasInterpolatedDml &&
        hasLinearSqlRisk(aSlice, rel).hasInterpolatedDml)
    );
  };

  for (const op of ops) {
    if (op.type === 'context') {
      if (checkHunk()) return true;
      bIdx++;
      aIdx++;
    } else if (op.type === 'remove') {
      if (hunkBStart === -1) {
        hunkBStart = bIdx;
        hunkAStart = aIdx;
      }
      bIdx++;
      hunkBEnd = bIdx;
      hunkAEnd = aIdx;
    } else {
      if (hunkBStart === -1) {
        hunkBStart = bIdx;
        hunkAStart = aIdx;
      }
      aIdx++;
      hunkBEnd = bIdx;
      hunkAEnd = aIdx;
    }
  }
  if (checkHunk()) return true;

  return !hasStrictRiskSignal(rel, before, riskGlobs) && hasStrictRiskSignal(rel, after, riskGlobs);
}

/**
 * CLI-enforced post-review IMPORTANT fix re-bind (`specrule verify <id> --refresh-review`).
 * Enforces ALL 6 hard gates:
 * 1. Prior review PASS with 0 blocking failures;
 * 2. Used at most ONCE per change (`refreshCount < 1`);
 * 3. Strictly banned on `strict`-tier or `riskFloor === 'strict'` changes;
 * 4. Post-review production diff <= 2 files AND <= 40 changed lines, with ZERO strict risk hits;
 * 5. Zero deleted test files and zero dropped test cases (`it`/`test` count must not shrink);
 * 6. Fresh passing `verify` fingerprint + audit entry recorded in `evidence.md`.
 */
export function refreshReviewAfterImportantFix(
  projectRoot: string,
  changeId: string,
  newCodeFingerprint: string,
  verifyContext?: {
    timestamp?: string;
    tasksSnapshot?: string | null;
    evidenceEntry?: string;
    /** When true, run all read-only Gates 1-5 and return without mutating any files (fail-fast pre-flight). */
    dryRun?: boolean;
  }
): RefreshReviewResult {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const meta = readChangeMetadata(changeDir, changeId);
  const prev = meta.review;

  // Gate 1: Prior review must exist and have passed
  const priorPassed =
    Boolean(prev) &&
    prev?.stage1 !== 'fail' &&
    prev?.stage2 === 'pass' &&
    (meta.mode === 'quick'
      ? prev.stage1 === 'skipped' || prev.stage1 === 'pass'
      : prev.stage1 === 'pass');
  if (!priorPassed || !prev) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Change "${changeId}" has no prior passing review to refresh. Complete a review first.`
    );
  }

  // Gate 2: Max 1 refresh per change
  const usedCount = prev.refreshCount ?? 0;
  if (usedCount >= MAX_POST_REVIEW_REFRESH_COUNT) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Post-review refresh already used (${usedCount}/${MAX_POST_REVIEW_REFRESH_COUNT}) for "${changeId}". Run a fresh review instead.`
    );
  }

  // Gate 3: Strictly banned on strict tier or strict risk floor
  const plan = computeReviewPlan(projectRoot, changeId);
  if (
    plan.computedTier === 'strict' ||
    plan.riskFloor === 'strict' ||
    prev.tier === 'strict' ||
    prev.computedTier === 'strict'
  ) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: --refresh-review is strictly forbidden on strict-tier / high-risk changes ("${changeId}"). Re-run blind review instead.`
    );
  }

  // Gate 4: Exact v2 post-review snapshot comparison (reject legacy v1 snapshots and symlinks)
  const snapPath = path.join(changeDir, REVIEWED_SNAPSHOT_FILE);
  let snapStat: fs.Stats;
  try {
    snapStat = fs.lstatSync(snapPath);
  } catch {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: No post-review snapshot found for "${changeId}". Record a fresh review before using --refresh-review.`
    );
  }
  if (snapStat.isSymbolicLink() || !snapStat.isFile()) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Post-review snapshot for "${changeId}" is a symbolic link or non-file. Re-run full review.`
    );
  }

  let priorSnapRaw: Partial<ReviewedWorkspaceSnapshot>;
  try {
    priorSnapRaw = JSON.parse(
      fs.readFileSync(snapPath, 'utf8')
    ) as Partial<ReviewedWorkspaceSnapshot>;
  } catch {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Corrupt post-review snapshot for "${changeId}". Re-run full review.`
    );
  }
  if (
    priorSnapRaw.version !== 2 ||
    priorSnapRaw.counterVersion !== 2 ||
    typeof priorSnapRaw.configHash !== 'string' ||
    typeof priorSnapRaw.storesHash !== 'string' ||
    typeof priorSnapRaw.specIndexHash !== 'string' ||
    !priorSnapRaw.sensitiveFiles ||
    !priorSnapRaw.oversizedFiles
  ) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Legacy or incomplete review snapshot detected for "${changeId}" (lacks v2 integrity hashes). Re-run full review to refresh snapshot.`
    );
  }
  const priorSnap = priorSnapRaw as ReviewedWorkspaceSnapshot;
  const currentSnap = collectWorkspaceSnapshot(projectRoot, changeId);

  // Gate 4b: Spec artifacts, living specs, config.yaml, .stores/, spec-index.json & sensitive CI/config files MUST be unchanged
  const currentArtifactsFp = currentSnap.artifactsFingerprint;
  if (
    (prev.artifactsFingerprint && prev.artifactsFingerprint !== currentArtifactsFp) ||
    (priorSnap.artifactsFingerprint && priorSnap.artifactsFingerprint !== currentArtifactsFp)
  ) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Change spec/proposal artifacts changed after review (${prev.artifactsFingerprint ?? priorSnap.artifactsFingerprint} -> ${currentArtifactsFp}). Re-run Stage 1 & Stage 2 review.`
    );
  }
  if (priorSnap.livingSpecsHash && priorSnap.livingSpecsHash !== currentSnap.livingSpecsHash) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Living specs under specrule/specs/ changed after review (${priorSnap.livingSpecsHash} -> ${currentSnap.livingSpecsHash}). Re-run full review.`
    );
  }
  if (priorSnap.configHash !== currentSnap.configHash) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: specrule/config.yaml changed after review. Config edits disqualify --refresh-review; re-run full review.`
    );
  }
  if (priorSnap.storesHash !== currentSnap.storesHash) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Read-only external stores (specrule/.stores/ or stores.lock) changed after review. Re-run full review.`
    );
  }
  if (priorSnap.specIndexHash !== currentSnap.specIndexHash) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: specrule/spec-index.json changed after review. Re-run full review.`
    );
  }

  // Block ANY add/delete/modification of sensitive CI/hooks/build/lock files (.github/, .husky/, package.json, etc.)
  const allSensitiveKeys = new Set([
    ...Object.keys(priorSnap.sensitiveFiles),
    ...Object.keys(currentSnap.sensitiveFiles)
  ]);
  for (const rel of Array.from(allSensitiveKeys).sort()) {
    if (priorSnap.sensitiveFiles[rel] !== currentSnap.sensitiveFiles[rel]) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Sensitive workflow/hook/build config "${rel}" was added, deleted, or modified after review. Full review is required.`
      );
    }
  }

  // Block ANY add/delete/retarget of workspace symlinks/junctions after review
  const priorSymlinks = priorSnap.symlinks ?? {};
  const currentSymlinks = currentSnap.symlinks ?? {};
  const allSymlinkKeys = new Set([
    ...Object.keys(priorSymlinks),
    ...Object.keys(currentSymlinks)
  ]);
  for (const rel of Array.from(allSymlinkKeys).sort()) {
    if (priorSymlinks[rel] !== currentSymlinks[rel]) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Symbolic link or junction "${rel}" was added, deleted, or retargeted after review. Full review is required.`
      );
    }
  }

  // Block ANY add/delete/modification of oversized (>256KB prod / >4MB test) files so size caps can NEVER bypass limits
  const allOversizedKeys = new Set([
    ...Object.keys(priorSnap.oversizedFiles),
    ...Object.keys(currentSnap.oversizedFiles)
  ]);
  for (const rel of Array.from(allOversizedKeys).sort()) {
    const before = priorSnap.oversizedFiles[rel];
    const after = currentSnap.oversizedFiles[rel];
    if (!before || !after || before.sha256 !== after.sha256) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Oversized ${after?.kind ?? before?.kind ?? 'source'} file "${rel}" was added, deleted, or modified after review (cannot bound diff safely). Re-run full review.`
      );
    }
  }

  // Gate 4c: Scenario traceability & TDD RED receipt integrity MUST stay intact
  const traceability = scanScenarioTraceability(projectRoot, changeId);
  const missingScenarioIds = [...traceability.unmappedIds, ...traceability.skippedIds];
  if (traceability.explicitIds.length > 0 && missingScenarioIds.length > 0) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Unmapped or skipped spec scenario(s) detected after review (${missingScenarioIds.join(', ')}). Restore test tags or re-run full review.`
    );
  }
  if (priorSnap.redReceiptPresent) {
    if (!currentSnap.redReceiptPresent) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: TDD RED receipt (.red-receipt.json) was deleted after review. Deleting RED evidence disqualifies --refresh-review.`
      );
    }
    if (
      priorSnap.redReceiptSha256 &&
      currentSnap.redReceiptSha256 !== priorSnap.redReceiptSha256
    ) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: TDD RED receipt (.red-receipt.json) was modified after review. Re-run full review.`
      );
    }
  }
  let preReviewWaiverCarried = false;
  if (meta.mode === 'full' && config.workflow.requireTdd !== false) {
    const redCheck = verifyRedReceiptAtGreen(projectRoot, changeId);
    // Legacy snapshots lacking `allowNoRedReasonAtReview` fail-closed as unwaived ('').
    const priorWaiver =
      typeof priorSnap.allowNoRedReasonAtReview === 'string'
        ? priorSnap.allowNoRedReasonAtReview.trim()
        : '';
    const currentWaiver = meta.redEvidence?.allowNoRedReason?.trim() ?? '';
    if (priorWaiver !== currentWaiver) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: TDD RED waiver (--allow-no-red) was added, removed, or modified after review. Re-run full review.`
      );
    }
    // Allow carrying forward ONLY a waiver that ALREADY existed & was approved at review time
    // (with untouched .red-receipt.json SHA-256 and Gate 5 proving zero test/assertion shrinkage
    // and zero newly added skip/only/xfail markers).
    const hasPreReviewWaiver = priorWaiver.length > 0 && currentWaiver === priorWaiver;
    preReviewWaiverCarried = hasPreReviewWaiver;
    if (!hasPreReviewWaiver && (priorSnap.redReceiptPresent || redCheck.present) && !redCheck.valid) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: TDD RED->GREEN conservation check failed after review (${redCheck.reason || 'RED receipt invalid'}). Restore RED assertions or re-run full review.`
      );
    }
  }

  // Gate 4d: Living-spec contract integrity & read-only specrule-forbid guardrails
  const contractIntegrity = checkLivingContractIntegrity(projectRoot, plan.productionFiles, {
    changeId
  });
  if (!contractIntegrity.ok) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Living contract integrity failed (${contractIntegrity.violations.map((v) => v.message).join(' | ')}).`
    );
  }
  const guardrailCheck = checkForbidGuardrails(projectRoot, plan.productionFiles, {
    changeId,
    baseSha: meta.baseSha,
    baseTree: meta.baseTree,
    mergedCommits: meta.mergedCommits
  });
  if (!guardrailCheck.ok) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Guardrail violation detected (${guardrailCheck.violations.map((v) => v.message).join(' | ')}).`
    );
  }

  // Gate 5: Check deleted, shrunk, or assertion-weakened tests using unified 8-language countTestCases
  for (const [testRel, priorStats] of Object.entries(priorSnap.testFiles)) {
    const cur = currentSnap.testFiles[testRel];
    if (!cur) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Test file "${testRel}" was deleted after review. Deleting tests disqualifies --refresh-review.`
      );
    }
    if (cur.testCount < priorStats.testCount) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Test count in "${testRel}" decreased (${priorStats.testCount} -> ${cur.testCount}). Removing tests disqualifies --refresh-review.`
      );
    }
    if (
      typeof priorStats.assertionCount === 'number' &&
      cur.assertionCount < priorStats.assertionCount
    ) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Assertion count in "${testRel}" decreased (${priorStats.assertionCount} -> ${cur.assertionCount}). Weakening test assertions disqualifies --refresh-review.`
      );
    }
    const priorSkips = typeof priorStats.skipCount === 'number' ? priorStats.skipCount : 0;
    const curSkips = typeof cur.skipCount === 'number' ? cur.skipCount : 0;
    if (curSkips > priorSkips) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: New skipped/only/xfail test marker(s) added in "${testRel}" after review (${priorSkips} -> ${curSkips}). Re-run full review.`
      );
    }
    // Conserve every reviewed test block verbatim or via strict append-only extension
    // (blocks equal-line assertion neutering like `assert(true)`, early `return;`, or `if (false)` wrappers!)
    if (Array.isArray(priorStats.blocks) && priorStats.blocks.length > 0) {
      const nowBlocks = cur.blocks ?? [];
      const origById = new Map<string, TestBlockSnapshot[]>();
      for (const b of priorStats.blocks) {
        const list = origById.get(b.id) ?? [];
        list.push(b);
        origById.set(b.id, list);
      }
      const nowById = new Map<string, TestBlockSnapshot[]>();
      for (const b of nowBlocks) {
        const list = nowById.get(b.id) ?? [];
        list.push(b);
        nowById.set(b.id, list);
      }
      for (const [blockId, origList] of origById.entries()) {
        const nowList = nowById.get(blockId) ?? [];
        if (nowList.length < origList.length) {
          throw new SpecRuleError(
            'REVIEW_REFRESH_DENIED',
            `REVIEW_REFRESH_DENIED: Reviewed test block "${testRel}::${blockId}" was removed or renamed after review. Re-run full review.`
          );
        }
        for (let idx = 0; idx < origList.length; idx++) {
          const origBlock = origList[idx]!;
          const nowBlock = nowList[idx]!;
          if (nowBlock.normalizedBody === origBlock.normalizedBody) continue;
          if (!isStrictAppendOnlyBlockConserved(origBlock, nowBlock)) {
            throw new SpecRuleError(
              'REVIEW_REFRESH_DENIED',
              `REVIEW_REFRESH_DENIED: Reviewed test block "${testRel}::${blockId}" was modified or neutered after review. Re-run full review.`
            );
          }
          const origTokens =
            origBlock.assertionTokens ?? extractAssertionTokens(origBlock.normalizedBody);
          const nowTokens =
            nowBlock.assertionTokens ?? extractAssertionTokens(nowBlock.normalizedBody);
          if (origTokens.length > 0) {
            const pool = [...nowTokens];
            for (const tok of origTokens) {
              const found = pool.indexOf(tok);
              if (found === -1) {
                throw new SpecRuleError(
                  'REVIEW_REFRESH_DENIED',
                  `REVIEW_REFRESH_DENIED: Reviewed assertion(s) in "${testRel}::${blockId}" were altered or weakened after review. Re-run full review.`
                );
              }
              pool.splice(found, 1);
            }
          }
        }
      }
    }
  }
  for (const [testRel, cur] of Object.entries(currentSnap.testFiles)) {
    if (priorSnap.testFiles[testRel]) continue;
    const curSkips = typeof cur.skipCount === 'number' ? cur.skipCount : 0;
    if (curSkips > 0) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Newly added test file "${testRel}" contains skipped/only/xfail marker(s) (${curSkips}). Re-run full review.`
      );
    }
  }

  // Compute exact post-review production file & line delta
  const allProdKeys = new Set([
    ...Object.keys(priorSnap.prodFiles),
    ...Object.keys(currentSnap.prodFiles)
  ]);
  const changedProdFiles: string[] = [];
  let changedProdLines = 0;

  for (const rel of Array.from(allProdKeys).sort()) {
    const before = priorSnap.prodFiles[rel] ?? '';
    const after = currentSnap.prodFiles[rel] ?? '';
    if (before === after) continue;

    changedProdFiles.push(rel);
    const ops = computeLineDiff(before, after);
    const addedLines: string[] = [];
    for (const op of ops) {
      if (op.type === 'add') {
        changedProdLines++;
        addedLines.push(op.text);
      } else if (op.type === 'remove') {
        changedProdLines++;
      }
    }

    const riskGlobs = config.workflow.riskGlobs ?? [];
    if (introducesPostReviewStrictRisk(rel, before, after, ops, addedLines.join('\n'), riskGlobs)) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Post-review edit in "${rel}" introduces high-risk / strict security signal. Full blind re-review is required.`
      );
    }
  }

  if (changedProdFiles.length > MAX_POST_REVIEW_REFRESH_FILES) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Post-review edit touched ${changedProdFiles.length} production files (limit <= ${MAX_POST_REVIEW_REFRESH_FILES}: ${changedProdFiles.join(', ')}). Re-run full review.`
    );
  }
  if (changedProdLines > MAX_POST_REVIEW_REFRESH_LINES) {
    throw new SpecRuleError(
      'REVIEW_REFRESH_DENIED',
      `REVIEW_REFRESH_DENIED: Post-review edit changed ${changedProdLines} production lines (limit <= ${MAX_POST_REVIEW_REFRESH_LINES}). Re-run full review.`
    );
  }

  if (verifyContext?.dryRun) {
    return {
      changeId,
      changedProdFiles,
      changedProdLines,
      refreshCount: usedCount,
      fingerprint: newCodeFingerprint,
      artifactsFingerprint: currentArtifactsFp,
      evidencePath: path.join(changeDir, 'evidence.md')
    };
  }

  // Gate 6: All checks passed -> atomically commit verification + refreshed review + v2 snapshot
  const now = verifyContext?.timestamp ?? new Date().toISOString();
  const nextRefreshCount = usedCount + 1;
  const latestMeta = readChangeMetadata(changeDir, changeId);
  latestMeta.verifiedAt = now;
  latestMeta.verifiedFingerprint = newCodeFingerprint;
  if (verifyContext?.tasksSnapshot) {
    latestMeta.verifiedTasksSnapshot = verifyContext.tasksSnapshot;
  }
  latestMeta.review = {
    ...prev,
    fingerprint: newCodeFingerprint,
    artifactsFingerprint: currentArtifactsFp,
    refreshCount: nextRefreshCount,
    postReviewFix: true,
    updatedAt: now
  };
  latestMeta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(latestMeta, { indent: 2 })
  );
  saveReviewedWorkspaceSnapshot(projectRoot, changeDir);

  const evidencePath = path.join(changeDir, 'evidence.md');
  const auditLines = [
    '',
    `### Post-Review Fix Refresh (${nextRefreshCount}/${MAX_POST_REVIEW_REFRESH_COUNT}) — ${now}`,
    `- Re-bound Review Fingerprint: \`${newCodeFingerprint}\` (Artifacts FP: \`${currentArtifactsFp}\`)`,
    `- Bounded Post-Review Diff: ${changedProdFiles.length} prod file(s) (${changedProdFiles.join(', ') || 'docs/tests only'}), ${changedProdLines} changed prod line(s)`,
    `- Guardrails Verified: prior PASS, unchanged spec/living-spec/config/stores/index/sensitive hashes, 100% scenario traceability, ${preReviewWaiverCarried ? 'unchanged pre-review RED waiver + intact receipt' : 'intact RED receipt'}, non-strict tier, zero strict risk hits, zero deleted/shrunk/weakened/skipped tests (8-language), fresh \`verify\` PASS.`
  ].join('\n');

  const combinedNewBlock = verifyContext?.evidenceEntry
    ? `${verifyContext.evidenceEntry.trimEnd()}\n${auditLines}\n`
    : `${auditLines}\n`;

  if (fs.existsSync(evidencePath)) {
    const existing = fs.readFileSync(evidencePath, 'utf8');
    writeFileAtomically(evidencePath, `${existing.trimEnd()}\n${combinedNewBlock}`);
  } else {
    writeFileAtomically(
      evidencePath,
      `# Verification Evidence: ${changeId}\n${combinedNewBlock}`
    );
  }

  return {
    changeId,
    changedProdFiles,
    changedProdLines,
    refreshCount: nextRefreshCount,
    fingerprint: newCodeFingerprint,
    artifactsFingerprint: currentArtifactsFp,
    evidencePath
  };
}
