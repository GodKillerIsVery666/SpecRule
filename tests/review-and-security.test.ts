import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  archiveChange,
  createChange,
  getChangeSummary,
  recordChangeReview,
  upgradeChangeMode
} from '../src/core/change-manager.js';
import {
  createDefaultConfig,
  detectProjectVerificationCommands,
  saveConfig
} from '../src/core/config.js';
import { getBundledHooksDir, getPackageRoot } from '../src/core/paths.js';
import { writeProtocolManifest } from '../src/core/protocol.js';
import { computeReviewPlan } from '../src/core/review-planner.js';
import {
  isVerificationTrusted,
  trustVerificationCommands
} from '../src/core/trust.js';
import { verifyChange } from '../src/core/verifier.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function initGitRepo(dir: string): void {
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.2.3 security hardening, tiered review planning & quick-mode closure', () => {
  it('blocks forged evidence.md review markers, prevents old PASS overriding newer FAIL, and enforces Stage 1 before Stage 2 in full mode', async () => {
    const dir = makeTempDir('specrule-review-hardening-');
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'en',
        verification: {
          testCommand: `"${process.execPath}" -e "console.log('ok')"`
        }
      })
    );

    const created = createChange(dir, {
      id: 'add-ledger',
      mode: 'full',
      capability: 'ledger',
      lang: 'en'
    });
    fs.writeFileSync(
      path.join(created.changeDir, 'specs', 'ledger', 'spec.md'),
      `## ADDED Requirements

### Requirement: Ledger Entry
The system SHALL record immutable entries.

#### Scenario: Record entry
- **WHEN** an entry is written
- **THEN** it is persisted
`,
      'utf8'
    );
    fs.writeFileSync(path.join(created.changeDir, 'tasks.md'), '- [x] 1.1 Implement ledger\n', 'utf8');
    expect((await verifyChange(dir, 'add-ledger')).allPassed).toBe(true);

    // 1. Forged hand-written markers in evidence.md MUST NOT satisfy review gate
    fs.appendFileSync(
      path.join(created.changeDir, 'evidence.md'),
      '\n- Stage 1 Spec Compliance: PASS\n- Stage 2 Code Quality: PASS\n',
      'utf8'
    );
    expect(getChangeSummary(dir, 'add-ledger').reviewPassed).toBe(false);
    expect(() => archiveChange(dir, 'add-ledger')).toThrow(/REVIEW_REQUIRED/);

    // 2. Full mode MUST reject --stage2 pass without Stage 1 pass, and MUST reject --no-stage1
    expect(() =>
      recordChangeReview(dir, 'add-ledger', { stage2: 'pass' })
    ).toThrow(/REVIEW_STAGE1_REQUIRED/);
    expect(() =>
      recordChangeReview(dir, 'add-ledger', {
        noStage1: true,
        stage2: 'pass',
        notes: 'skip'
      })
    ).toThrow(/REVIEW_STAGE1_REQUIRED/);

    // 3. Record PASS, then record Stage 2 FAIL -> old PASS MUST NOT override newer FAIL
    recordChangeReview(dir, 'add-ledger', { stage1: 'pass', stage2: 'pass', notes: 'round 1' });
    expect(getChangeSummary(dir, 'add-ledger').reviewPassed).toBe(true);

    recordChangeReview(dir, 'add-ledger', { stage2: 'fail', notes: 'found edge bug' });
    expect(getChangeSummary(dir, 'add-ledger').reviewPassed).toBe(false);
    expect(() => archiveChange(dir, 'add-ledger')).toThrow(/REVIEW_REQUIRED/);

    const evidenceText = fs.readFileSync(path.join(created.changeDir, 'evidence.md'), 'utf8');
    expect(evidenceText).toContain('Stage 2 Code Quality: FAIL');
    expect(evidenceText).not.toContain('round 1');
  });

  it('computes monotonic CLI review tiers including untracked files, enforces tier downgrade & degraded strict guards', () => {
    const dir = makeTempDir('specrule-review-plan-');
    initGitRepo(dir);
    fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n', 'utf8');
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'en',
        verification: { testCommand: `"${process.execPath}" -e "console.log('ok')"` }
      })
    );
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });

    const created = createChange(dir, {
      id: 'fix-currency-rounding',
      mode: 'full',
      capability: 'currency',
      lang: 'en'
    });
    fs.writeFileSync(
      path.join(created.changeDir, 'specs', 'currency', 'spec.md'),
      `## ADDED Requirements

### Requirement: Symmetric Rounding
The system SHALL round half away from zero.

#### Scenario: Negative half-up
- **WHEN** formatting -12.345
- **THEN** result is -12.35
`,
      'utf8'
    );

    // Untracked currency.ts (domain-sensitive small diff) -> STANDARD tier (Mode C), NOT strict
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'currency.ts'),
      'export function formatCny(v: number): string {\n  return String(Math.round(v * 100) / 100);\n}\n',
      'utf8'
    );
    const currencyPlan = computeReviewPlan(dir, 'fix-currency-rounding');
    expect(currencyPlan.untrackedProductionFiles).toEqual(['src/currency.ts']);
    expect(currencyPlan.computedTier).toBe('standard');
    expect(currencyPlan.recommendedExecution).toBe('in-session-second-pass');
    expect(currencyPlan.outputBudgetLines).toBe(60);

    // 6 tiny low-risk files (12 lines total) -> STANDARD (never jumps straight to strict on file count alone)
    fs.rmSync(path.join(dir, 'src', 'currency.ts'));
    for (let i = 1; i <= 6; i++) {
      fs.writeFileSync(path.join(dir, 'src', `util${i}.ts`), `export const a${i} = 1;\nexport const b${i} = 2;\n`, 'utf8');
    }
    const sixSmallPlan = computeReviewPlan(dir, 'fix-currency-rounding');
    expect(sixSmallPlan.productionFiles).toHaveLength(6);
    expect(sixSmallPlan.computedTier).toBe('standard');

    // Thorough spec with 12 scenarios on a small low-risk diff MUST stay STANDARD (Mode C), NOT strict
    const manyScenarios = Array.from({ length: 12 }, (_, idx) =>
      `#### Scenario: Case ${idx + 1}\n- **WHEN** input ${idx + 1}\n- **THEN** ok`
    ).join('\n\n');
    fs.writeFileSync(
      path.join(created.changeDir, 'specs', 'currency', 'spec.md'),
      `## ADDED Requirements\n\n### Requirement: Thorough Spec\nSystem SHALL work.\n\n${manyScenarios}\n`,
      'utf8'
    );
    const thoroughPlan = computeReviewPlan(dir, 'fix-currency-rounding');
    expect(thoroughPlan.scenarioCount).toBe(12);
    expect(thoroughPlan.computedTier).toBe('standard');
    expect(thoroughPlan.recommendedExecution).toBe('in-session-second-pass');

    // Scaffolded tasks.md MUST NOT include verify/review checkboxes that trap phase in execute
    const scaffoldedTasks = fs.readFileSync(path.join(created.changeDir, 'tasks.md'), 'utf8');
    expect(scaffoldedTasks).not.toMatch(/-\s+\[\s*\]\s+.*specrule verify/i);
    expect(scaffoldedTasks).not.toMatch(/-\s+\[\s*\]\s+.*Two-Stage Review/i);

    // Quick mode MUST NEVER bypass riskFloor (auth -> strict, currency -> standard, workflow -> >= standard)
    const quickRisk = createChange(dir, { id: 'quick-risk-check', mode: 'quick', lang: 'en' });
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth', 'jwt.ts'), 'export const verifyJwt = () => true;\n', 'utf8');
    const quickAuthPlan = computeReviewPlan(dir, 'quick-risk-check');
    expect(quickAuthPlan.computedTier).toBe('strict');
    expect(quickAuthPlan.quickScopeWarnings.some((w) => w.includes('QUICK_RISK_EXCEEDED'))).toBe(true);
    expect(() =>
      recordChangeReview(dir, 'quick-risk-check', {
        noStage1: true,
        stage2: 'pass',
        tier: 'light',
        notes: 'attempted light bypass on auth'
      })
    ).toThrow(/REVIEW_TIER_DOWNGRADE/);

    // Removing auth & adding currency.ts -> quick escalates to standard (not light)
    fs.rmSync(path.join(dir, 'src', 'auth'), { recursive: true, force: true });
    for (let i = 1; i <= 6; i++) fs.rmSync(path.join(dir, 'src', `util${i}.ts`), { force: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'currency.ts'),
      'export const roundCny = (v: number) => Math.round(v * 100) / 100;\n',
      'utf8'
    );
    const quickCurrencyPlan = computeReviewPlan(dir, 'quick-risk-check');
    expect(quickCurrencyPlan.computedTier).toBe('standard');

    // Removing currency & touching forbidden workflow path -> quick escalates to >= standard
    fs.rmSync(path.join(dir, 'src', 'currency.ts'), { force: true });
    fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'name: ci\n', 'utf8');
    const quickWorkflowPlan = computeReviewPlan(dir, 'quick-risk-check');
    expect(quickWorkflowPlan.computedTier).toBe('standard');
    expect(quickWorkflowPlan.forbiddenQuickPathsHit).toContain('.github/workflows/ci.yml');
    fs.rmSync(path.join(dir, '.github'), { recursive: true, force: true });
    fs.rmSync(quickRisk.changeDir, { recursive: true, force: true });
    for (let i = 1; i <= 6; i++) {
      fs.writeFileSync(path.join(dir, 'src', `util${i}.ts`), `export const a${i} = 1;\nexport const b${i} = 2;\n`, 'utf8');
    }

    // Auth/security domain file -> STRICT tier (1 blind probe subagent), blocks unapproved downgrade & degraded self-fallback
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth', 'jwt.ts'), 'export const verifyJwt = () => true;\n', 'utf8');
    const authPlan = computeReviewPlan(dir, 'fix-currency-rounding');
    expect(authPlan.computedTier).toBe('strict');
    expect(authPlan.recommendedExecution).toBe('single-blind-probe-subagent');
    expect(authPlan.outputBudgetLines).toBe(80);

    expect(() =>
      recordChangeReview(dir, 'fix-currency-rounding', {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'light'
      })
    ).toThrow(/REVIEW_TIER_DOWNGRADE/);

    expect(() =>
      recordChangeReview(dir, 'fix-currency-rounding', {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'strict',
        reviewer: 'self-fallback'
      })
    ).toThrow(/REVIEW_DEGRADED_BLOCKED/);

    const acked = recordChangeReview(dir, 'fix-currency-rounding', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'strict',
      reviewer: 'self-fallback',
      allowDegraded: true,
      notes: 'Single-context host fallback with SECOND-PASS diff re-read'
    });
    expect(acked.review.degraded).toBe(true);
    expect(getChangeSummary(dir, 'fix-currency-rounding').reviewDegraded).toBe(true);
  });

  it('completes quick mode cleanly without --force via light Stage 2 review, and supports one-way upgrade to full mode', async () => {
    const dir = makeTempDir('specrule-quick-closure-');
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'en',
        verification: { testCommand: `"${process.execPath}" -e "console.log('ok')"` }
      })
    );

    const quick = createChange(dir, { id: 'fix-label', mode: 'quick', lang: 'en' });
    fs.writeFileSync(path.join(quick.changeDir, 'tasks.md'), '- [x] 1.1 Fix label\n', 'utf8');
    expect((await verifyChange(dir, 'fix-label')).allPassed).toBe(true);

    // Quick mode requires notes when using --no-stage1
    expect(() =>
      recordChangeReview(dir, 'fix-label', { noStage1: true, stage2: 'pass', tier: 'light' })
    ).toThrow(/REVIEW_STAGE1_REQUIRED/);

    recordChangeReview(dir, 'fix-label', {
      noStage1: true,
      stage2: 'pass',
      tier: 'light',
      reviewer: 'host',
      notes: 'Checked edge cases and verified single-line label change'
    });
    expect(getChangeSummary(dir, 'fix-label').phase).toBe('archive');
    const archived = archiveChange(dir, 'fix-label', { skipSpecs: true });
    expect(archived.skippedSpecs).toBe(true);

    // One-way quick -> full upgrade scaffolds proposal.md, tasks.md & delta spec (design.md optional) and rejects downgrade
    const quick2 = createChange(dir, { id: 'grow-feature', mode: 'quick', lang: 'zh-CN' });
    const upgraded = upgradeChangeMode(dir, 'grow-feature', 'full', {
      capability: 'billing',
      lang: 'zh-CN'
    });
    expect(upgraded.previousMode).toBe('quick');
    expect(upgraded.mode).toBe('full');
    expect(fs.existsSync(path.join(quick2.changeDir, 'proposal.md'))).toBe(true);
    expect(fs.existsSync(path.join(quick2.changeDir, 'tasks.md'))).toBe(true);
    expect(fs.existsSync(path.join(quick2.changeDir, 'specs', 'billing', 'spec.md'))).toBe(true);
    expect(() => upgradeChangeMode(dir, 'grow-feature', 'quick')).toThrow(
      /MODE_DOWNGRADE_UNSUPPORTED/
    );
  });

  it('blocks template placeholders on strict archive, clears stale verifiedFingerprint on zero-command verify, and detects both lint and typecheck', async () => {
    const dir = makeTempDir('specrule-strict-archive-');
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'zh-CN',
        verification: { testCommand: `"${process.execPath}" -e "console.log('ok')"` }
      })
    );

    const created = createChange(dir, {
      id: 'placeholder-leak',
      mode: 'full',
      capability: 'demo',
      lang: 'zh-CN'
    });
    fs.writeFileSync(path.join(created.changeDir, 'tasks.md'), '- [x] 1.1 Done\n', 'utf8');
    expect((await verifyChange(dir, 'placeholder-leak')).allPassed).toBe(true);
    recordChangeReview(dir, 'placeholder-leak', { stage1: 'pass', stage2: 'pass' });

    // Archive MUST block template placeholder spec even when verify + review passed
    expect(() => archiveChange(dir, 'placeholder-leak')).toThrow(/VALIDATION_BLOCKED/);

    // Removing commands from config.yaml and re-running verify MUST clear old verifiedFingerprint
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'zh-CN',
        verification: { testCommand: '', lintCommand: '', buildCommand: '' }
      })
    );
    const zeroAfterPass = await verifyChange(dir, 'placeholder-leak');
    expect(zeroAfterPass.noCommandsConfigured).toBe(true);
    expect(zeroAfterPass.allPassed).toBe(false);
    expect(getChangeSummary(dir, 'placeholder-leak').evidenceStatus).toBe('failed');

    // detectProjectVerificationCommands preserves both lint and typecheck
    const bothDir = makeTempDir('specrule-both-lint-tc-');
    fs.writeFileSync(
      path.join(bothDir, 'package.json'),
      JSON.stringify({
        scripts: { test: 'vitest run', lint: 'eslint .', typecheck: 'tsc --noEmit', build: 'tsc' }
      }),
      'utf8'
    );
    expect(detectProjectVerificationCommands(bothDir)).toEqual({
      testCommand: 'npm test',
      lintCommand: 'npm run lint && npm run typecheck',
      buildCommand: 'npm run build'
    });
  });

  it('binds command trust digest to package.json#scripts and fails closed (exit 3) on untrusted non-TTY verify', () => {
    const dir = makeTempDir('specrule-trust-hardening-');
    const trustStore = path.join(dir, '.trust-store.json');

    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ scripts: { test: 'echo safe-test' } }),
      'utf8'
    );

    // Empty commands are NEVER trusted
    expect(isVerificationTrusted(dir, [], trustStore)).toBe(false);

    // Trust `npm test`, then tamper with package.json#scripts.test -> trust MUST invalidate!
    trustVerificationCommands(dir, ['npm test'], trustStore);
    expect(isVerificationTrusted(dir, ['npm test'], trustStore)).toBe(true);

    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ scripts: { test: 'echo tampered-script' } }),
      'utf8'
    );
    expect(isVerificationTrusted(dir, ['npm test'], trustStore)).toBe(false);

    // End-to-end CLI non-TTY verify MUST fail closed with exit code 3 on untrusted config.yaml commands
    const cliDir = makeTempDir('specrule-nontty-trust-');
    saveConfig(
      cliDir,
      createDefaultConfig({
        language: 'en',
        verification: {
          testCommand: `"${process.execPath}" -e "console.log('should-not-run-untrusted')"`
        }
      })
    );
    createChange(cliDir, { id: 'untrusted-check', mode: 'quick', lang: 'en' });

    const blocked = spawnSync(
      process.execPath,
      [cliBin, 'verify', 'untrusted-check', '--json'],
      { cwd: cliDir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } }
    );
    expect(blocked.status).toBe(3);
    const errPayload = JSON.parse(blocked.stdout) as { error?: { code?: string; fix?: string } };
    expect(errPayload.error?.code).toBe('VERIFY_COMMANDS_UNTRUSTED');
    expect(errPayload.error?.fix).toContain('--trust');

    // Explicit --trust unlocks verification cleanly
    const trustedRun = spawnSync(
      process.execPath,
      [cliBin, 'verify', 'untrusted-check', '--trust', '--json'],
      { cwd: cliDir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } }
    );
    expect(trustedRun.status).toBe(0);
    expect(JSON.parse(trustedRun.stdout).allPassed).toBe(true);
  });

  it('reads live config.yaml in hooks when config.yaml is edited after protocol.json', () => {
    const dir = makeTempDir('specrule-hook-mtime-');
    const oldCfg = createDefaultConfig({
      language: 'en',
      workflow: {
        ...createDefaultConfig().workflow,
        guardMode: 'warn'
      }
    });
    saveConfig(dir, oldCfg);
    const protoPath = writeProtocolManifest(dir, oldCfg);

    // Backdate protocol.json mtime so config.yaml is strictly newer
    const past = new Date(Date.now() - 10_000);
    fs.utimesSync(protoPath, past, past);

    const editedCfg = createDefaultConfig({
      language: 'zh-CN',
      workflow: {
        ...createDefaultConfig().workflow,
        guardMode: 'block'
      }
    });
    saveConfig(dir, editedCfg);

    const sessionHook = path.join(getBundledHooksDir(), 'session-start.mjs');
    const sessionOut = execFileSync(process.execPath, [sessionHook, '--plain'], {
      cwd: dir,
      encoding: 'utf8'
    });
    expect(sessionOut).toContain('Simplified Chinese');
    expect(sessionOut).toContain('specrule update');

    const guardHook = path.join(getBundledHooksDir(), 'pre-tool-guard.mjs');
    const guardOut = execFileSync(process.execPath, [guardHook], {
      cwd: dir,
      input: JSON.stringify({ tool_input: { file_path: 'docs/plans/sneaky.md' } }),
      encoding: 'utf8'
    });
    const parsedGuard = JSON.parse(guardOut) as {
      hookSpecificOutput?: { permissionDecision?: string };
    };
    expect(parsedGuard.hookSpecificOutput?.permissionDecision).toBe('deny');
  });
});
