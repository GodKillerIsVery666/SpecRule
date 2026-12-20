import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  archiveChange,
  createChange,
  getChangeSummary,
  listArchivedChangeIds,
  recordChangeReview,
  refreshReviewAfterImportantFix
} from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { SpecRuleError } from '../src/core/errors.js';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import { getPackageRoot } from '../src/core/paths.js';
import { buildPhaseBrief } from '../src/core/phase-brief.js';
import { computeReviewPlan, REVIEW_BRIEF_FILE } from '../src/core/review-planner.js';
import {
  findUncoveredSpecWarnings,
  getSpecIndexPath,
  loadSpecIndex,
  querySpecContext
} from '../src/core/spec-index.js';
import { readChangeMetadata, validateChange } from '../src/core/validator.js';
import { verifyChange } from '../src/core/verifier.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

function createTempRepo(initGit = true): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v040-'));
  tmpDirs.push(dir);
  if (initGit) {
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  }
  saveConfig(
    dir,
    createDefaultConfig({
      language: 'zh-CN',
      defaultMode: 'full',
      tools: ['claude'],
      verification: {
        testCommand: `"${process.execPath}" -e "console.log('tests-ok')"`
      }
    })
  );
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'src', 'math.ts'),
    'export function add(a: number, b: number): number {\n  return a + b;\n}\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'tests', 'math.test.ts'),
    `import { describe, it, expect } from 'vitest';\ndescribe('math', () => {\n  it('adds', () => { expect(1+1).toBe(2); });\n  it('subtracts', () => { expect(2-1).toBe(1); });\n});\n`,
    'utf8'
  );
  if (initGit) {
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  }
  return dir;
}

function runCli(args: string[], cwd: string) {
  return spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' }
  });
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.4.0: Ultra-Fast Quick Mode & verify --close Hard Escalation (exit 4)', () => {
  it('scaffolds ONLY .specrule.yaml in quick mode and closes cleanly in 1 command (idempotently)', () => {
    const dir = createTempRepo(true);

    const newRes = runCli(['new', 'fix-add', '--mode', 'quick'], dir);
    expect(newRes.status).toBe(0);
    expect(newRes.stdout).toContain('SpecRule 单屏阶段卡');
    expect(newRes.stdout).toContain('SpecRule 流程');

    const changeDir = path.join(dir, 'specrule', 'changes', 'fix-add');
    expect(fs.existsSync(path.join(changeDir, '.specrule.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(changeDir, 'spec.md'))).toBe(true);
    expect(fs.existsSync(path.join(changeDir, 'proposal.md'))).toBe(false);
    expect(fs.existsSync(path.join(changeDir, 'tasks.md'))).toBe(false);
    expect(fs.existsSync(path.join(changeDir, 'evidence.md'))).toBe(false);

    // Tag tests with [S1]/[S2] so micro-spec traceability passes cleanly on first --close
    fs.writeFileSync(
      path.join(dir, 'tests', 'math.test.ts'),
      `import { describe, it, expect } from 'vitest';\ndescribe('math', () => {\n  it('[S1] adds numbers', () => { expect(1+1).toBe(2); });\n  it('[S2] handles invalid boundary', () => { expect(() => { throw new RangeError('bad'); }).toThrow(RangeError); });\n});\n`,
      'utf8'
    );

    // Quick mode passes strict validation with lazy-omitted proposal & tasks
    expect(validateChange(dir, 'fix-add', { strict: true }).valid).toBe(true);
    expect(getChangeSummary(dir, 'fix-add').phase).toBe('verify');

    // Replace placeholder Invariant in quick micro spec.md so 2-rule exit-2 check passes cleanly
    fs.writeFileSync(
      path.join(changeDir, 'spec.md'),
      `# Quick Micro-Spec: Fix Add\n\n#### Scenario [S1]: Adds numbers\n- **WHEN** valid numbers\n- **THEN** returns sum\n\n#### Scenario [S2]: Invalid boundary\n- **WHEN** bad input\n- **THEN** throws RangeError\n\n### Invariant: add() must never return NaN for valid numeric inputs\n`,
      'utf8'
    );

    // Edit low-risk production file
    fs.writeFileSync(
      path.join(dir, 'src', 'math.ts'),
      'export function add(a: number, b: number): number {\n  return Number(a) + Number(b);\n}\n',
      'utf8'
    );

    // Manual short --notes (<10 chars) rejected; omitting --notes auto-generates summary cleanly
    const shortNotes = runCli(['verify', 'fix-add', '--trust', '--close', '--notes', 'short'], dir);
    expect(shortNotes.status).toBe(1);
    expect(shortNotes.stderr).toContain('QUICK_BOUNDARY_CHECK_REQUIRED');

    // Single-command --close verifies, light-reviews, archives, and prints completion banner
    const closed = runCli(
      ['verify', 'fix-add', '--trust', '--close', '--notes', 'Coerced numeric add inputs and verified'],
      dir
    );
    expect(closed.status).toBe(0);
    expect(closed.stdout).toContain('archived quick change');
    expect(closed.stdout).toContain('Archive ✔');
    expect(listArchivedChangeIds(dir)).toHaveLength(1);
    expect(fs.existsSync(changeDir)).toBe(false);

    // Re-running --close is idempotent (exit 0)
    const idempotent = runCli(
      ['verify', 'fix-add', '--close', '--notes', 'retry', '--json'],
      dir
    );
    expect(idempotent.status).toBe(0);
    const idempJson = JSON.parse(idempotent.stdout) as { alreadyArchived: boolean; closed: boolean };
    expect(idempJson.alreadyArchived).toBe(true);
    expect(idempJson.closed).toBe(true);
  });

  it('hard-rejects verify --close with exit code 4 on risk/forbidden paths and auto-upgrades to full mode', () => {
    const dir = createTempRepo(true);
    createChange(dir, { id: 'sneaky-auth-quick', mode: 'quick', lang: 'en' });

    // Touch high-risk auth path while in quick mode
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'session.ts'),
      'export const checkAuth = (t: string) => t.length > 0;\n',
      'utf8'
    );

    const esc = runCli(
      ['verify', 'sneaky-auth-quick', '--trust', '--close', '--notes', 'tried quick close on auth'],
      dir
    );
    expect(esc.status).toBe(4);
    expect(esc.stderr).toContain('ESCALATE: full');
    expect(esc.stderr).toContain('QUICK_RISK_EXCEEDED');

    // Must remain unarchived, auto-upgraded to full, with scaffolded artifacts + .review-brief.md
    const changeDir = path.join(dir, 'specrule', 'changes', 'sneaky-auth-quick');
    expect(fs.existsSync(changeDir)).toBe(true);
    expect(listArchivedChangeIds(dir)).toHaveLength(0);
    expect(readChangeMetadata(changeDir, 'sneaky-auth-quick').mode).toBe('full');
    expect(fs.existsSync(path.join(changeDir, 'proposal.md'))).toBe(true);
    // v0.6.5: auto-escalation scaffolds/migrates delta spec without creating an unrequested empty tasks.md
    expect(fs.existsSync(path.join(changeDir, 'specs', 'sneaky-auth-quick', 'spec.md'))).toBe(true);
    expect(fs.existsSync(path.join(changeDir, 'tasks.md'))).toBe(false);
    expect(fs.existsSync(path.join(changeDir, REVIEW_BRIEF_FILE))).toBe(true);

    // Also test forbidden quick path (.github/workflows/ci.yml) -> exit 4 in --json mode (pure JSON!)
    fs.rmSync(path.join(dir, 'src', 'auth'), { recursive: true, force: true });
    createChange(dir, { id: 'sneaky-ci-quick', mode: 'quick', lang: 'en' });
    fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'name: ci\n', 'utf8');

    const ciEsc = runCli(
      ['verify', 'sneaky-ci-quick', '--trust', '--close', '--notes', 'ci tweak', '--json'],
      dir
    );
    expect(ciEsc.status).toBe(4);
    const parsed = JSON.parse(ciEsc.stdout) as { escalated: boolean; code: string; exitCode: number };
    expect(parsed.escalated).toBe(true);
    expect(parsed.code).toBe('QUICK_ESCALATION_REQUIRED');
    expect(parsed.exitCode).toBe(4);
  });
});

describe('v0.4.0: Optional design.md, Compact <=12-line Phase Cards & Recalibrated Tiers', () => {
  it('omits design.md in full mode without warnings, removes scenarioCount>=6 penalty, and writes .review-brief.md on verify', () => {
    const dir = createTempRepo(true);
    const created = createChange(dir, {
      id: 'add-formatter',
      mode: 'full',
      capability: 'formatter',
      lang: 'en'
    });

    // design.md and evidence.md are NOT pre-scaffolded
    expect(fs.existsSync(path.join(created.changeDir, 'design.md'))).toBe(false);
    expect(fs.existsSync(path.join(created.changeDir, 'evidence.md'))).toBe(false);

    // Author 10 scenarios on a tiny low-risk file -> MUST stay LIGHT (scenarioCount penalty removed!)
    const scenarios = Array.from({ length: 10 }, (_, i) =>
      `#### Scenario: Format case ${i + 1}\n- **WHEN** input ${i + 1}\n- **THEN** formatted`
    ).join('\n\n');
    fs.writeFileSync(
      path.join(created.changeDir, 'specs', 'formatter', 'spec.md'),
      `## ADDED Requirements\n\n### Requirement: Clean Formatter\nFormats cleanly.\n\n${scenarios}\n`,
      'utf8'
    );
    fs.writeFileSync(path.join(created.changeDir, 'tasks.md'), '- [x] 1.1 Implement formatter\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'formatter.ts'), 'export const fmt = (s: string) => s.trim();\n', 'utf8');

    const val = validateChange(dir, 'add-formatter', { strict: true });
    expect(val.valid).toBe(true);
    expect(val.issues.some((i) => i.code === 'MISSING_DESIGN')).toBe(false);

    // Compact Phase Card strictly <= 12 lines
    const card = buildPhaseBrief(dir, 'add-formatter', 'zh-CN');
    expect(card.renderedText.split('\n').length).toBeLessThanOrEqual(12);

    // Recalibrated tier: 10 scenarios + 1 small low-risk file -> LIGHT (not standard!)
    const plan = computeReviewPlan(dir, 'add-formatter');
    expect(plan.scenarioCount).toBe(10);
    expect(plan.computedTier).toBe('light');

    // Passing verify writes .review-brief.md automatically and keeps --json pure JSON
    const verJson = runCli(['verify', 'add-formatter', '--trust', '--json'], dir);
    expect(verJson.status).toBe(0);
    const parsedVer = JSON.parse(verJson.stdout) as { allPassed: boolean; reviewBriefPath: string };
    expect(parsedVer.allPassed).toBe(true);
    expect(parsedVer.reviewBriefPath).toContain('.review-brief.md');
    expect(fs.existsSync(path.join(created.changeDir, REVIEW_BRIEF_FILE))).toBe(true);

    // Simulate temporary .probes/ created by reviewer -> MUST NOT stale fingerprint & MUST be cleaned on archive
    const fpBefore = computeWorkspaceFingerprint(dir);
    const probesDir = path.join(created.changeDir, '.probes');
    fs.mkdirSync(probesDir, { recursive: true });
    fs.writeFileSync(path.join(probesDir, '__sr_probe_edge.test.ts'), '// probe\n', 'utf8');
    expect(computeWorkspaceFingerprint(dir)).toBe(fpBefore);

    // Record review & archive cleanly
    recordChangeReview(dir, 'add-formatter', { stage1: 'pass', stage2: 'pass', notes: 'clean' });
    const arch = archiveChange(dir, 'add-formatter');
    expect(arch.postArchiveValidation?.valid).toBe(true);
    expect(fs.existsSync(path.join(arch.archiveDir, '.probes'))).toBe(false);
  });
});

describe('v0.4.0: Bounded Post-Review Fix Refresh (`verify --refresh-review`)', () => {
  it('enforces all 6 hard CLI gates (<=2 files, <=40 lines, <=1x, non-strict, no deleted tests, no strict risk)', async () => {
    const dir = createTempRepo(true);
    const created = createChange(dir, {
      id: 'update-pricing',
      mode: 'full',
      capability: 'pricing',
      lang: 'en'
    });
    fs.writeFileSync(
      path.join(created.changeDir, 'specs', 'pricing', 'spec.md'),
      `## ADDED Requirements\n\n### Requirement: Price Calc\nComputes prices.\n\n#### Scenario: Basic\n- **WHEN** price 10\n- **THEN** 10\n`,
      'utf8'
    );
    fs.writeFileSync(path.join(created.changeDir, 'tasks.md'), '- [x] 1.1 Implement pricing\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'src', 'pricing.ts'),
      'export function calcPrice(cents: number): number {\n  return Math.round(cents);\n}\n',
      'utf8'
    );

    const v1 = await verifyChange(dir, 'update-pricing');
    expect(v1.allPassed).toBe(true);
    const rev = recordChangeReview(dir, 'update-pricing', {
      stage1: 'pass',
      stage2: 'pass',
      notes: 'Stage 1 + SECOND-PASS clean'
    });
    expect(rev.computedTier).toBe('standard');
    expect(rev.review.reviewer).toBe('host');
    expect(rev.review.degraded).toBeUndefined();

    // 1. Small 2-line IMPORTANT fix in 1 file -> --refresh-review SUCCEEDS
    fs.writeFileSync(
      path.join(dir, 'src', 'pricing.ts'),
      'export function calcPrice(cents: number): number {\n  if (!Number.isFinite(cents)) throw new RangeError("invalid");\n  return Math.round(cents);\n}\n',
      'utf8'
    );
    const refCli = runCli(['verify', 'update-pricing', '--trust', '--refresh-review', '--json'], dir);
    expect(refCli.status).toBe(0);
    const refJson = JSON.parse(refCli.stdout) as {
      refreshedReview: { changedProdFiles: string[]; changedProdLines: number; refreshCount: number };
    };
    expect(refJson.refreshedReview.changedProdFiles).toEqual(['src/pricing.ts']);
    expect(refJson.refreshedReview.changedProdLines).toBeLessThanOrEqual(40);
    expect(refJson.refreshedReview.refreshCount).toBe(1);
    expect(getChangeSummary(dir, 'update-pricing').reviewPassed).toBe(true);

    // 2. Second --refresh-review attempt MUST BE DENIED (max 1x per change)
    fs.appendFileSync(path.join(dir, 'src', 'pricing.ts'), '\nexport const X = 1;\n', 'utf8');
    const v2 = await verifyChange(dir, 'update-pricing');
    expect(() => refreshReviewAfterImportantFix(dir, 'update-pricing', v2.fingerprint)).toThrow(
      SpecRuleError
    );

    // 3. Re-review fresh, then delete a test case -> MUST BE DENIED
    recordChangeReview(dir, 'update-pricing', { stage1: 'pass', stage2: 'pass', notes: 'fresh' });
    fs.writeFileSync(
      path.join(dir, 'tests', 'math.test.ts'),
      `import { describe, it, expect } from 'vitest';\ndescribe('math', () => {\n  it('adds', () => { expect(1+1).toBe(2); });\n});\n`,
      'utf8'
    );
    const v3 = await verifyChange(dir, 'update-pricing');
    try {
      refreshReviewAfterImportantFix(dir, 'update-pricing', v3.fingerprint);
      expect.unreachable('should reject shrunk test count');
    } catch (err) {
      expect((err as SpecRuleError).code).toBe('REVIEW_REFRESH_DENIED');
      expect((err as SpecRuleError).message).toContain('decreased');
    }

    // Restore test, re-review, then add >40 lines -> MUST BE DENIED
    fs.writeFileSync(
      path.join(dir, 'tests', 'math.test.ts'),
      `import { describe, it, expect } from 'vitest';\ndescribe('math', () => {\n  it('adds', () => { expect(1+1).toBe(2); });\n  it('subtracts', () => { expect(2-1).toBe(1); });\n});\n`,
      'utf8'
    );
    await verifyChange(dir, 'update-pricing');
    recordChangeReview(dir, 'update-pricing', { stage1: 'pass', stage2: 'pass', notes: 'fresh2' });
    const bigChunk = Array.from({ length: 45 }, (_, i) => `export const v${i} = ${i};`).join('\n');
    fs.appendFileSync(path.join(dir, 'src', 'pricing.ts'), `\n${bigChunk}\n`, 'utf8');
    const v4 = await verifyChange(dir, 'update-pricing');
    try {
      refreshReviewAfterImportantFix(dir, 'update-pricing', v4.fingerprint);
      expect.unreachable('should reject >40 lines');
    } catch (err) {
      expect((err as SpecRuleError).code).toBe('REVIEW_REFRESH_DENIED');
      expect((err as SpecRuleError).message).toContain('limit <= 40');
    }

    // 4. Strict-tier change MUST ALWAYS deny --refresh-review
    const strictChg = createChange(dir, { id: 'auth-strict', mode: 'full', capability: 'auth', lang: 'en' });
    fs.writeFileSync(
      path.join(strictChg.changeDir, 'specs', 'auth', 'spec.md'),
      `## ADDED Requirements\n\n### Requirement: Auth\nAuth.\n\n#### Scenario: Check\n- **WHEN** call\n- **THEN** ok\n`,
      'utf8'
    );
    fs.writeFileSync(path.join(strictChg.changeDir, 'tasks.md'), '- [x] 1.1 Auth\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth', 'guard.ts'), 'export const ok = true;\n', 'utf8');
    await verifyChange(dir, 'auth-strict');
    recordChangeReview(dir, 'auth-strict', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'strict',
      reviewer: 'self-fallback',
      allowDegraded: true,
      notes: 'Strict degraded review for refresh-review denial test'
    });
    fs.appendFileSync(path.join(dir, 'src', 'auth', 'guard.ts'), '// 1 line tweak\n', 'utf8');
    const vStrict = await verifyChange(dir, 'auth-strict');
    try {
      refreshReviewAfterImportantFix(dir, 'auth-strict', vStrict.fingerprint);
      expect.unreachable('strict change must deny refresh-review');
    } catch (err) {
      expect((err as SpecRuleError).code).toBe('REVIEW_REFRESH_DENIED');
      expect((err as SpecRuleError).message).toContain('strict');
    }
  });
});

describe('v0.4.0: Active Living Spec Radar (`specrule context` & `spec-index.json`)', () => {
  it('indexes archived specs into spec-index.json, excludes it from codeFingerprint, surfaces invariants via `specrule context`, and warns on uncovered edits', async () => {
    const dir = createTempRepo(true);

    // 1. Archive a tax-rounding change touching src/tax/calc.ts
    const chg = createChange(dir, {
      id: 'init-tax-rounding',
      mode: 'full',
      capability: 'tax-rounding',
      title: 'Enforce Banker Rounding for Tax',
      lang: 'en'
    });
    fs.writeFileSync(
      path.join(chg.changeDir, 'specs', 'tax-rounding', 'spec.md'),
      `## ADDED Requirements\n\n### Requirement: Tax Banker Rounding Invariant\nAll tax calculations SHALL strictly use \`roundBankersCents\` (round-half-to-even).\n\n#### Scenario: Half cent\n- **WHEN** 2.5 cents\n- **THEN** rounds to 2 cents\n`,
      'utf8'
    );
    fs.writeFileSync(path.join(chg.changeDir, 'tasks.md'), '- [x] 1.1 Tax calc\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'src', 'tax'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'tax', 'calc.ts'),
      'export function roundBankersCents(v: number): number { return Math.round(v); }\n',
      'utf8'
    );

    await verifyChange(dir, 'init-tax-rounding');
    recordChangeReview(dir, 'init-tax-rounding', { stage1: 'pass', stage2: 'pass', notes: 'ok' });
    archiveChange(dir, 'init-tax-rounding');

    // spec-index.json created & excluded from workspace codeFingerprint
    expect(fs.existsSync(getSpecIndexPath(dir))).toBe(true);
    const idx = loadSpecIndex(dir);
    expect(idx.capabilities['tax-rounding']?.paths).toContain('src/tax/calc.ts');
    expect(idx.capabilities['tax-rounding']?.recentDecisions[0]?.changeId).toBe('init-tax-rounding');

    const fp1 = computeWorkspaceFingerprint(dir);
    fs.appendFileSync(getSpecIndexPath(dir), '\n', 'utf8');
    expect(computeWorkspaceFingerprint(dir)).toBe(fp1);

    // Commit cleanly, then query `specrule context` for exact file AND sibling file in src/tax/
    execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'archive tax'], { cwd: dir, stdio: 'ignore' });

    const ctxExact = querySpecContext(dir, ['src/tax/calc.ts'], { lang: 'en' });
    expect(ctxExact.matchedSpecs).toHaveLength(1);
    expect(ctxExact.matchedSpecs[0]?.capability).toBe('tax-rounding');
    expect(ctxExact.renderedLines.length).toBeLessThanOrEqual(80);
    expect(ctxExact.renderedText).toContain('Tax Banker Rounding Invariant');

    const ctxSibling = querySpecContext(dir, ['src/tax/refund-tax.ts'], { lang: 'zh-CN' });
    expect(ctxSibling.matchedSpecs).toHaveLength(1);
    expect(ctxSibling.matchedSpecs[0]?.matchReason).toContain('directory prefix');

    // CLI `specrule context --json` returns pure valid JSON
    const cliCtx = runCli(['context', 'src/tax/calc.ts', '--json'], dir);
    expect(cliCtx.status).toBe(0);
    const parsedCtx = JSON.parse(cliCtx.stdout) as { matchedSpecs: Array<{ capability: string }> };
    expect(parsedCtx.matchedSpecs[0]?.capability).toBe('tax-rounding');

    // Uncovered living-spec warning fires when a new quick change edits src/tax/calc.ts without addressing tax-rounding
    createChange(dir, { id: 'tweak-tax', mode: 'quick', lang: 'en' });
    fs.appendFileSync(path.join(dir, 'src', 'tax', 'calc.ts'), '// comment\n', 'utf8');
    const uncovered = findUncoveredSpecWarnings(dir, 'tweak-tax', ['src/tax/calc.ts']);
    expect(uncovered.length).toBeGreaterThanOrEqual(1);
    expect(uncovered[0]).toContain('UNCOVERED_SPEC_REQUIREMENT');
    expect(uncovered[0]).toContain('tax-rounding');
  });
});
