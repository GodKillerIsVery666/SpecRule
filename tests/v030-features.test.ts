import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  installToolAdapters,
  uninstallToolAdapters
} from '../src/adapters/installer.js';
import { getToolById } from '../src/adapters/registry.js';
import { runDoctorChecks } from '../src/commands/doctor.js';
import {
  archiveChange,
  createChange,
  getChangeSummary,
  recordChangeReview
} from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { SpecRuleError } from '../src/core/errors.js';
import {
  computeArtifactsFingerprint,
  computeWorkspaceFingerprint
} from '../src/core/fingerprint.js';
import { getPackageRoot } from '../src/core/paths.js';
import { buildPhaseBrief } from '../src/core/phase-brief.js';
import { buildReviewBrief, computeReviewPlan } from '../src/core/review-planner.js';
import {
  buildCrossChangeConflictIndex,
  readChangeMetadata,
  validateAll
} from '../src/core/validator.js';
import { verifyChange } from '../src/core/verifier.js';

const tmpDirs: string[] = [];

function createTempRepo(initGit = true): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v030-'));
  tmpDirs.push(dir);
  if (initGit) {
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], {
      cwd: dir,
      stdio: 'ignore'
    });
    execFileSync('git', ['config', 'user.name', 'SpecRule Test'], {
      cwd: dir,
      stdio: 'ignore'
    });
  }
  const cfg = createDefaultConfig({
    language: 'zh-CN',
    defaultMode: 'full',
    tools: ['claude', 'codex']
  });
  saveConfig(dir, cfg);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'src', 'app.ts'),
    'export function greet(name: string): string {\n  return `hello ${name}`;\n}\n',
    'utf8'
  );
  if (initGit) {
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  }
  return dir;
}

function writeCleanChangeArtifacts(
  dir: string,
  changeId: string,
  capability: string,
  doneTasks = true
): void {
  const changeDir = path.join(dir, 'specrule', 'changes', changeId);
  fs.writeFileSync(
    path.join(changeDir, 'proposal.md'),
    `# Proposal: ${changeId}\n\n## Why\nAdd deterministic greeting feature.\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(changeDir, 'design.md'),
    `# Design: ${changeId}\n\n## Architecture\nKeep greet pure and deterministic.\n`,
    'utf8'
  );
  const specDir = path.join(changeDir, 'specs', capability);
  fs.mkdirSync(specDir, { recursive: true });
  fs.writeFileSync(
    path.join(specDir, 'spec.md'),
    [
      '## ADDED Requirements',
      '',
      '### Requirement: Deterministic Greeting Output',
      'The greeter SHALL return a trimmed greeting for any non-empty name.',
      '',
      '#### Scenario: Greeting a standard user name',
      '- **GIVEN** a name `"Alice"`',
      '- **WHEN** `greet("Alice")` is called',
      '- **THEN** it returns `"hello Alice"`',
      ''
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(changeDir, 'tasks.md'),
    `# Tasks\n\n- [${doneTasks ? 'x' : ' '}] Implement greet helper in src/app.ts\n`,
    'utf8'
  );
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.3.0: Single-Screen Phase Card (`specrule phase --brief`)', () => {
  it('renders <=30-line localized phase cards across explore, execute, review, and archive', async () => {
    const dir = createTempRepo(true);

    // 1. No active change -> explore phase
    const exploreZh = buildPhaseBrief(dir, undefined, 'zh-CN');
    expect(exploreZh.changeId).toBeNull();
    expect(exploreZh.phase).toBe('explore');
    expect(exploreZh.renderedText).toContain('SpecRule 单屏阶段卡');
    expect(exploreZh.renderedText.split('\n').length).toBeLessThanOrEqual(30);

    const exploreEn = buildPhaseBrief(dir, undefined, 'en');
    expect(exploreEn.renderedText).toContain('SpecRule Phase Card');
    expect(exploreEn.renderedText.split('\n').length).toBeLessThanOrEqual(30);

    // 2. Single active change -> auto-resolved in execute phase
    createChange(dir, {
      id: 'add-greeting',
      mode: 'full',
      capability: 'greeting',
      lang: 'zh-CN'
    });
    writeCleanChangeArtifacts(dir, 'add-greeting', 'greeting', false);

    const execCard = buildPhaseBrief(dir, undefined, 'zh-CN');
    expect(execCard.changeId).toBe('add-greeting');
    expect(execCard.phase).toBe('execute');
    expect(execCard.filesToReadInBatch).toContain(
      'specrule/changes/add-greeting/specs/greeting/spec.md'
    );
    expect(execCard.renderedText.split('\n').length).toBeLessThanOrEqual(30);

    // 3. Complete tasks + verify -> review phase includes reviewPlan + untracked files
    writeCleanChangeArtifacts(dir, 'add-greeting', 'greeting', true);
    fs.writeFileSync(path.join(dir, 'src', 'new-helper.ts'), 'export const X = 1;\n', 'utf8');
    await verifyChange(dir, 'add-greeting', {
      testCommand: `"${process.execPath}" -e "console.log('ok')"`,
      trust: true
    });

    const reviewCard = buildPhaseBrief(dir, 'add-greeting', 'en');
    expect(reviewCard.phase).toBe('review');
    expect(reviewCard.reviewPlan).not.toBeNull();
    expect(reviewCard.reviewPlan?.untrackedFiles).toContain('src/new-helper.ts');
    expect(reviewCard.renderedText).toContain('src/new-helper.ts');
    expect(reviewCard.renderedText.split('\n').length).toBeLessThanOrEqual(30);

    // 4. Multiple active changes without explicit ID throws INVALID_CHANGE_ID
    createChange(dir, { id: 'second-change', mode: 'quick', lang: 'en' });
    expect(() => buildPhaseBrief(dir, undefined, 'en')).toThrow(SpecRuleError);
  });
});

describe('v0.3.0: Dual Fingerprint Split (codeFingerprint vs artifactsFingerprint)', () => {
  it('keeps verify valid when change docs edit, while staling review until re-reviewed', async () => {
    const dir = createTempRepo(true);
    createChange(dir, {
      id: 'dual-fp-demo',
      mode: 'full',
      capability: 'greeting',
      lang: 'en'
    });
    writeCleanChangeArtifacts(dir, 'dual-fp-demo', 'greeting', true);

    const codeFpBefore = computeWorkspaceFingerprint(dir);
    const artFpBefore = computeArtifactsFingerprint(dir, 'dual-fp-demo');

    const verifyRes = await verifyChange(dir, 'dual-fp-demo', {
      testCommand: `"${process.execPath}" -e "console.log('pass')"`,
      trust: true
    });
    expect(verifyRes.allPassed).toBe(true);

    const revRes = recordChangeReview(dir, 'dual-fp-demo', {
      stage1: 'pass',
      stage2: 'pass',
      notes: 'initial clean pass'
    });
    expect(revRes.review.fingerprint).toBe(codeFpBefore);
    expect(revRes.review.artifactsFingerprint).toBe(artFpBefore);

    // Editing design.md inside specrule/changes/ MUST NOT stale verify,
    // MUST stale review (REVIEW_STALE)!
    fs.appendFileSync(
      path.join(dir, 'specrule', 'changes', 'dual-fp-demo', 'design.md'),
      '\n## Follow-up Note\nClarified error contract.\n',
      'utf8'
    );

    expect(computeWorkspaceFingerprint(dir)).toBe(codeFpBefore);
    expect(computeArtifactsFingerprint(dir, 'dual-fp-demo')).not.toBe(artFpBefore);

    const summaryAfterDocEdit = getChangeSummary(dir, 'dual-fp-demo');
    expect(summaryAfterDocEdit.evidenceStatus).toBe('valid');
    expect(summaryAfterDocEdit.reviewPassed).toBe(false);
    expect(summaryAfterDocEdit.phase).toBe('review');

    let caught: unknown;
    try {
      archiveChange(dir, 'dual-fp-demo', { dryRun: true });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SpecRuleError);
    expect((caught as SpecRuleError).code).toBe('REVIEW_STALE');

    // Re-recording review refreshes artifactsFingerprint and makes archive pass without re-verifying
    recordChangeReview(dir, 'dual-fp-demo', {
      stage1: 'pass',
      stage2: 'pass',
      notes: 're-reviewed after design clarification'
    });
    const summaryAfterReReview = getChangeSummary(dir, 'dual-fp-demo');
    expect(summaryAfterReReview.evidenceStatus).toBe('valid');
    expect(summaryAfterReReview.reviewPassed).toBe(true);
    const dryArchive = archiveChange(dir, 'dual-fp-demo', { dryRun: true });
    expect(dryArchive.dryRun).toBe(true);

    // Editing production source code stales BOTH verify AND review
    fs.appendFileSync(path.join(dir, 'src', 'app.ts'), '\nexport const V = 2;\n', 'utf8');
    const summaryAfterCodeEdit = getChangeSummary(dir, 'dual-fp-demo');
    expect(summaryAfterCodeEdit.evidenceStatus).toBe('stale');
    expect(summaryAfterCodeEdit.reviewPassed).toBe(false);
  });
});

describe('v0.3.0: Structured --defer & --defer-approved Review Gate', () => {
  it('blocks CRITICAL/BLOCKING in --defer, allows free-text --notes, and enforces >3 approval threshold', async () => {
    const dir = createTempRepo(true);
    createChange(dir, {
      id: 'defer-gate',
      mode: 'full',
      capability: 'greeting',
      lang: 'en'
    });
    writeCleanChangeArtifacts(dir, 'defer-gate', 'greeting', true);
    await verifyChange(dir, 'defer-gate', {
      testCommand: `"${process.execPath}" -e "console.log('ok')"`,
      trust: true
    });

    // 1. Free-text --notes mentioning "0 CRITICAL/BLOCKING findings" MUST NOT false-positive
    const cleanNotesRes = recordChangeReview(dir, 'defer-gate', {
      stage1: 'pass',
      stage2: 'pass',
      notes: '0 CRITICAL/BLOCKING findings; clean implementation'
    });
    expect(cleanNotesRes.review.stage2).toBe('pass');
    expect(cleanNotesRes.warnings).toHaveLength(0);

    // 2. Deferring CRITICAL or BLOCKING items MUST throw REVIEW_DEFER_BLOCKING
    expect(() =>
      recordChangeReview(dir, 'defer-gate', {
        stage1: 'pass',
        stage2: 'pass',
        defer: ['CRITICAL: missing auth guard']
      })
    ).toThrow(SpecRuleError);

    try {
      recordChangeReview(dir, 'defer-gate', {
        stage1: 'pass',
        stage2: 'pass',
        defer: ['blocking race condition on save']
      });
    } catch (err) {
      expect((err as SpecRuleError).code).toBe('REVIEW_DEFER_BLOCKING');
    }

    // 3. >3 deferrals without --defer-approved MUST throw REVIEW_DEFER_APPROVAL_REQUIRED
    try {
      recordChangeReview(dir, 'defer-gate', {
        stage1: 'pass',
        stage2: 'pass',
        defer: ['minor-1', 'minor-2', 'minor-3', 'minor-4']
      });
      expect.unreachable('should have thrown REVIEW_DEFER_APPROVAL_REQUIRED');
    } catch (err) {
      expect((err as SpecRuleError).code).toBe('REVIEW_DEFER_APPROVAL_REQUIRED');
    }

    // 4. 2 unapproved deferrals succeed with warnings in review + archive and persist to YAML/evidence.md
    const warnRes = recordChangeReview(dir, 'defer-gate', {
      stage1: 'pass',
      stage2: 'pass',
      defer: ['extract helper', 'rename local var']
    });
    expect(warnRes.warnings).toHaveLength(1);
    expect(warnRes.review.deferred).toEqual(['extract helper', 'rename local var']);
    expect(warnRes.review.deferApproved).toBeUndefined();

    const meta = readChangeMetadata(
      path.join(dir, 'specrule', 'changes', 'defer-gate'),
      'defer-gate'
    );
    expect(meta.review?.deferred).toEqual(['extract helper', 'rename local var']);
    const evidenceText = fs.readFileSync(
      path.join(dir, 'specrule', 'changes', 'defer-gate', 'evidence.md'),
      'utf8'
    );
    expect(evidenceText).toContain('Deferred Items (2, UNAPPROVED)');

    const archiveWithWarn = archiveChange(dir, 'defer-gate', { dryRun: true });
    expect(
      archiveWithWarn.warnings.some((w) => w.includes('DEFERRED REVIEW ITEMS (2, unapproved)'))
    ).toBe(true);

    // 5. --defer-approved with empty --defer list MUST fail
    try {
      recordChangeReview(dir, 'defer-gate', {
        stage1: 'pass',
        stage2: 'pass',
        defer: [],
        deferApproved: true
      });
      expect.unreachable('should reject empty deferApproved');
    } catch (err) {
      expect((err as SpecRuleError).code).toBe('REVIEW_DEFER_APPROVAL_REQUIRED');
    }

    // 6. CLI non-TTY --defer-approved fails closed without leaking env override name
    const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');
    const nonTtyBlocked = spawnSync(
      process.execPath,
      [
        cliBin,
        'review',
        'defer-gate',
        '--stage1',
        'pass',
        '--stage2',
        'pass',
        '--defer',
        'minor-1',
        '--defer-approved'
      ],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', SPECRULE_HUMAN_APPROVAL: '' } }
    );
    expect(nonTtyBlocked.status).toBe(1);
    expect(nonTtyBlocked.stderr).toContain('REVIEW_DEFER_APPROVAL_REQUIRED');
    expect(nonTtyBlocked.stderr).toContain('interactive terminal');
    expect(nonTtyBlocked.stderr).not.toContain('SPECRULE_HUMAN_APPROVAL');

    // Explicit human approval env unlocks CLI non-TTY confirmation cleanly
    const envApproved = spawnSync(
      process.execPath,
      [
        cliBin,
        'review',
        'defer-gate',
        '--stage1',
        'pass',
        '--stage2',
        'pass',
        '--defer',
        'minor-1',
        '--defer-approved',
        '--json'
      ],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', SPECRULE_HUMAN_APPROVAL: '1' } }
    );
    expect(envApproved.status).toBe(0);
    expect(JSON.parse(envApproved.stdout).review.deferApproved).toBe(true);

    // 7. Programmatic API: 4 deferrals WITH deferApproved succeed cleanly with zero warnings
    const approvedRes = recordChangeReview(dir, 'defer-gate', {
      stage1: 'pass',
      stage2: 'pass',
      defer: ['minor-1', 'minor-2', 'minor-3', 'minor-4'],
      deferApproved: true
    });
    expect(approvedRes.warnings).toHaveLength(0);
    expect(approvedRes.review.deferApproved).toBe(true);
    expect(approvedRes.review.deferred).toHaveLength(4);
  });
});

describe('v0.3.1: Calibrated STRICT vs STANDARD Path Risk & Inline -U3 Review Brief', () => {
  it('routes pure in-memory ledger/wallet to standard (Mode C), while preserving strict for auth & strict content', () => {
    const dir = createTempRepo(true);
    createChange(dir, {
      id: 'ledger-tier-check',
      mode: 'full',
      capability: 'ledger',
      lang: 'en'
    });
    writeCleanChangeArtifacts(dir, 'ledger-tier-check', 'ledger', true);

    // Small pure in-memory ledger/wallet -> STANDARD (Mode C single blind subagent)
    fs.writeFileSync(
      path.join(dir, 'src', 'ledger.ts'),
      'export function addCents(a: number, b: number): number { return a + b; }\n',
      'utf8'
    );
    const ledgerPlan = computeReviewPlan(dir, 'ledger-tier-check');
    expect(ledgerPlan.computedTier).toBe('standard');
    expect(ledgerPlan.recommendedExecution).toBe('in-session-second-pass');

    // Ledger WITH strict security/schema content -> auto-escalates back to STRICT
    fs.writeFileSync(
      path.join(dir, 'src', 'ledger.ts'),
      'import { createCipheriv } from "node:crypto";\nexport const c = createCipheriv;\n',
      'utf8'
    );
    const cryptoLedgerPlan = computeReviewPlan(dir, 'ledger-tier-check');
    expect(cryptoLedgerPlan.computedTier).toBe('strict');
    expect(cryptoLedgerPlan.recommendedExecution).toBe('single-blind-probe-subagent');

    // Tiny 1-line auth file -> ALWAYS unconditionally STRICT
    fs.rmSync(path.join(dir, 'src', 'ledger.ts'));
    fs.writeFileSync(path.join(dir, 'src', 'auth.ts'), 'export const ok = true;\n', 'utf8');
    const authPlan = computeReviewPlan(dir, 'ledger-tier-check');
    expect(authPlan.computedTier).toBe('strict');
  });

  it('inlines -U3 production diffs & untracked previews, flags truncatedFiles, and enforces maxLines bound', () => {
    const dir = createTempRepo(true);
    createChange(dir, {
      id: 'brief-check',
      mode: 'full',
      capability: 'greeting',
      lang: 'en'
    });
    writeCleanChangeArtifacts(dir, 'brief-check', 'greeting', true);

    // Modify tracked file & add untracked file
    fs.writeFileSync(
      path.join(dir, 'src', 'app.ts'),
      'export function greet(name: string): string {\n  const clean = name.trim();\n  return `hello ${clean}`;\n}\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'formatter.ts'),
      'export function upper(v: string): string {\n  return v.toUpperCase();\n}\n',
      'utf8'
    );

    const brief = buildReviewBrief(dir, 'brief-check', 250);
    expect(brief.truncated).toBe(false);
    expect(brief.truncatedFiles).toEqual([]);
    expect(brief.lines.length).toBeLessThanOrEqual(250);
    expect(brief.text).toContain('Delta Spec Outline:');
    expect(brief.text).toContain('Deterministic Greeting Output');
    expect(brief.text).toContain('src/formatter.ts');
    expect(brief.text).toContain('Tracked Diff Stat:');
    expect(brief.text).toContain('Production Diff (-U3 inline):');
    expect(brief.text).toContain('+  const clean = name.trim();');
    expect(brief.text).toContain('Untracked Production Files (inline preview):');
    expect(brief.text).toContain('L1: export function upper');

    // Enforce tight maxLines truncation + explicit truncatedFiles marker
    const capped = buildReviewBrief(dir, 'brief-check', 25);
    expect(capped.lines.length).toBeLessThanOrEqual(25);
    expect(capped.truncated).toBe(true);
    expect(capped.truncatedFiles.length).toBeGreaterThan(0);
    expect(capped.text).toContain('MUST read');
  });
});

describe('v0.3.0: Adapter Orphan Pruning & Deep SHA-256 Doctor Health Checks', () => {
  it('detects drifted/orphaned specrule-* skills in doctor and prunes orphans while preserving user skills', () => {
    const dir = createTempRepo(false);
    const config = createDefaultConfig({
      language: 'en',
      defaultMode: 'full',
      tools: ['claude', 'codex']
    });
    saveConfig(dir, config);
    const tools = [getToolById('claude')!, getToolById('codex')!];

    installToolAdapters({ projectRoot: dir, config, tools });

    // Baseline doctor should be completely clean & SHA-256 verified
    const healthyChecks = runDoctorChecks(dir);
    expect(
      healthyChecks.find((c) => c.name === 'Universal skills (.agents/skills)')?.status
    ).toBe('ok');
    expect(
      healthyChecks.find((c) => c.name === 'Adapter: Claude Code')?.status
    ).toBe('ok');

    // Inject user custom skills (MUST NEVER BE REMOVED), orphan specrule-* dirs, stale ref, and drifted SKILL.md
    const userUniversal = path.join(dir, '.agents', 'skills', 'my-custom-skill', 'SKILL.md');
    const userClaude = path.join(dir, '.claude', 'skills', 'team-style', 'SKILL.md');
    const orphanUniversal = path.join(dir, '.agents', 'skills', 'specrule-obsolete', 'SKILL.md');
    const orphanClaude = path.join(dir, '.claude', 'skills', 'specrule-legacy', 'SKILL.md');
    const staleRef = path.join(
      dir,
      '.agents',
      'skills',
      'specrule-review',
      'references',
      'stale-old-prompt.md'
    );
    for (const p of [userUniversal, userClaude, orphanUniversal, orphanClaude, staleRef]) {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, '# placeholder\n', 'utf8');
    }

    // Drift content of specrule-using in .agents/skills and a reference in .claude/skills
    fs.appendFileSync(
      path.join(dir, '.agents', 'skills', 'specrule-using', 'SKILL.md'),
      '\n<!-- manual drift -->\n',
      'utf8'
    );
    fs.appendFileSync(
      path.join(
        dir,
        '.claude',
        'skills',
        'specrule-review',
        'references',
        'spec-reviewer-prompt.md'
      ),
      '\n<!-- ref drift -->\n',
      'utf8'
    );

    const driftedChecks = runDoctorChecks(dir);
    const uniCheck = driftedChecks.find(
      (c) => c.name === 'Universal skills (.agents/skills)'
    );
    expect(uniCheck?.status).toBe('warn');
    expect(uniCheck?.detail).toContain('drifted 1: specrule-using');
    expect(uniCheck?.detail).toContain('orphaned 1: specrule-obsolete');

    const claudeCheck = driftedChecks.find((c) => c.name === 'Adapter: Claude Code');
    expect(claudeCheck?.status).toBe('warn');
    expect(claudeCheck?.detail).toContain('drifted 1: specrule-review');
    expect(claudeCheck?.detail).toContain('orphaned 1: specrule-legacy');

    // Running installToolAdapters (specrule update) prunes orphans/stale refs, restores drifted skills, keeps user skills
    const updateRes = installToolAdapters({ projectRoot: dir, config, tools });
    expect(updateRes.prunedPaths).toContain('.agents/skills/specrule-obsolete');
    expect(updateRes.prunedPaths).toContain('.claude/skills/specrule-legacy');
    expect(fs.existsSync(path.dirname(orphanUniversal))).toBe(false);
    expect(fs.existsSync(path.dirname(orphanClaude))).toBe(false);
    expect(fs.existsSync(staleRef)).toBe(false);
    expect(fs.existsSync(userUniversal)).toBe(true);
    expect(fs.existsSync(userClaude)).toBe(true);

    const restoredChecks = runDoctorChecks(dir);
    expect(
      restoredChecks.find((c) => c.name === 'Universal skills (.agents/skills)')?.status
    ).toBe('ok');
    expect(
      restoredChecks.find((c) => c.name === 'Adapter: Claude Code')?.status
    ).toBe('ok');

    // Uninstall also removes orphaned specrule-* dirs while keeping user custom skills untouched
    const orphanBeforeUninstall = path.join(
      dir,
      '.agents',
      'skills',
      'specrule-ancient',
      'SKILL.md'
    );
    fs.mkdirSync(path.dirname(orphanBeforeUninstall), { recursive: true });
    fs.writeFileSync(orphanBeforeUninstall, '# old\n', 'utf8');

    const uninstallRes = uninstallToolAdapters(dir);
    expect(uninstallRes.removedPaths).toContain('.agents/skills/specrule-ancient');
    expect(fs.existsSync(path.dirname(orphanBeforeUninstall))).toBe(false);
    expect(fs.existsSync(userUniversal)).toBe(true);
    expect(fs.existsSync(userClaude)).toBe(true);
  });
});

describe('v0.3.0: O(N) Cross-Change Conflict Index & validateAll', () => {
  it('detects overlapping active requirements accurately without false positives on disjoint changes', () => {
    const dir = createTempRepo(false);

    createChange(dir, { id: 'chg-a', mode: 'full', capability: 'billing', lang: 'en' });
    createChange(dir, { id: 'chg-b', mode: 'full', capability: 'billing', lang: 'en' });
    createChange(dir, { id: 'chg-c', mode: 'full', capability: 'search', lang: 'en' });
    createChange(dir, { id: 'chg-d', mode: 'full', capability: 'profile', lang: 'en' });

    writeCleanChangeArtifacts(dir, 'chg-a', 'billing', false);
    writeCleanChangeArtifacts(dir, 'chg-b', 'billing', false);
    writeCleanChangeArtifacts(dir, 'chg-c', 'search', false);
    writeCleanChangeArtifacts(dir, 'chg-d', 'profile', false);

    const index = buildCrossChangeConflictIndex(dir);
    expect(index.all).toHaveLength(1);
    expect(index.all[0]?.capability).toBe('billing');
    expect(index.all[0]?.changeIds).toEqual(['chg-a', 'chg-b']);
    expect(index.byChangeId.get('chg-a')).toHaveLength(1);
    expect(index.byChangeId.get('chg-c')).toBeUndefined();

    const results = validateAll(dir);
    const resA = results.find((r) => r.target === 'change:chg-a');
    const resB = results.find((r) => r.target === 'change:chg-b');
    const resC = results.find((r) => r.target === 'change:chg-c');
    expect(resA?.issues.some((i) => i.code === 'CROSS_CHANGE_CONFLICT')).toBe(true);
    expect(resB?.issues.some((i) => i.code === 'CROSS_CHANGE_CONFLICT')).toBe(true);
    expect(resC?.issues.some((i) => i.code === 'CROSS_CHANGE_CONFLICT')).toBe(false);
  });
});
