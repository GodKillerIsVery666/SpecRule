import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  abandonChange,
  createChange,
  listActiveChangeIds,
  listArchivedChangeIds,
  recordChangeReview
} from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { getPackageRoot } from '../src/core/paths.js';
import { runChangeProbes } from '../src/core/probe-runner.js';
import { recordRedReceipt, verifyRedReceiptAtGreen } from '../src/core/red-receipt.js';
import { computeReviewPlan } from '../src/core/review-planner.js';
import { validateChange } from '../src/core/validator.js';
import { verifyChange } from '../src/core/verifier.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

function createTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v051-'));
  tmpDirs.push(dir);
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  saveConfig(
    dir,
    createDefaultConfig({
      language: 'en',
      defaultMode: 'full',
      tools: ['claude'],
      verification: {
        testCommand: `"${process.execPath}" -e "console.log('tests-ok')"`
      }
    })
  );
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const OK = true;\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'tests', 'smoke.test.ts'),
    `import { describe, it, expect } from 'vitest';\ndescribe('smoke', () => { it('works', () => { expect(1).toBe(1); }); });\n`,
    'utf8'
  );
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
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

describe('v0.5.1: Hard/Soft STRICT Tiering & Purity Escape', () => {
  it('routes pure in-memory src/billing.ts to standard while keeping async auth src/payments/refund-api.ts strict', () => {
    const dir = createTempRepo();
    createChange(dir, { id: 'pure-billing', mode: 'full', capability: 'billing', noTasks: true, lang: 'en' });
    fs.writeFileSync(
      path.join(dir, 'src', 'billing.ts'),
      'export function computeTax(cents: number, bps: number): number { return Math.floor((cents * bps) / 10000); }\n',
      'utf8'
    );
    const purePlan = computeReviewPlan(dir, 'pure-billing');
    expect(purePlan.computedTier).toBe('standard');
    expect(purePlan.riskFloor).toBe('standard');

    // Now add async store + verifyAuthToken to src/payments/refund-api.ts -> escalates cleanly to STRICT
    fs.mkdirSync(path.join(dir, 'src', 'payments'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'payments', 'refund-api.ts'),
      'export async function refundPayment(authHeader: string, store: any) { const s = await store.read(); return verifyAuthToken(authHeader) ? s : null; }\n',
      'utf8'
    );
    const strictPlan = computeReviewPlan(dir, 'pure-billing');
    expect(strictPlan.computedTier).toBe('strict');
    expect(strictPlan.riskFloor).toBe('strict');
  });
});

describe('v0.5.1: Single-Command `specrule finish`, Optional tasks.md & `specrule abandon`', () => {
  it('[V51] closes clean quick & standard full changes in 1 `finish` command without tasks.md or manual --notes, and abandons stale changes cleanly', () => {
    const dir = createTempRepo();

    // 1. Quick mode: auto-notes (no --notes flag), NO --red required, 1-step `finish`
    const qNew = runCli(['new', 'fix-util', '--mode', 'quick'], dir);
    expect(qNew.status).toBe(0);
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'fix-util', 'spec.md'),
      `# Quick: Fix Util\n\n#### Scenario [S1]: Happy\n- **WHEN** ok\n- **THEN** ok\n\n#### Scenario [S2]: Bad\n- **WHEN** bad\n- **THEN** throws\n\n### Invariant: util never mutates caller input\n`,
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'src', 'util.ts'), 'export const dbl = (n: number) => n * 2;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'util.test.ts'),
      `it('[S1] doubles', () => { expect(2).toBe(2); });\nit('[S2] handles bad', () => { expect(1).toBe(1); });\n`,
      'utf8'
    );
    const qFinish = runCli(['finish', 'fix-util', '--trust'], dir);
    expect(qFinish.status).toBe(0);
    expect(qFinish.stdout).toContain('archived quick change');
    expect(listArchivedChangeIds(dir)).toHaveLength(1);

    // 2. Full standard mode with `--no-tasks`: validates cleanly & closes via 1 `finish` command
    const fNew = runCli(['new', 'add-billing-calc', '--mode', 'full', '--no-tasks', '-c', 'billing'], dir);
    expect(fNew.status).toBe(0);
    const fDir = path.join(dir, 'specrule', 'changes', 'add-billing-calc');
    expect(fs.existsSync(path.join(fDir, 'tasks.md'))).toBe(false);

    fs.writeFileSync(
      path.join(fDir, 'specs', 'billing', 'spec.md'),
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Billing Tax Calc',
        'Calculates tax cleanly.',
        '',
        '#### Scenario [S1]: Standard tax',
        '- **WHEN** 100 cents at 1000 bps',
        '- **THEN** returns 10',
        '',
        '#### Scenario [S2]: Negative rejected',
        '- **WHEN** negative subtotal',
        '- **THEN** throws RangeError',
        '',
        '### Invariant: Tax uses banker rounding'
      ].join('\n'),
      'utf8'
    );
    expect(validateChange(dir, 'add-billing-calc', { strict: true }).valid).toBe(true);

    fs.writeFileSync(
      path.join(dir, 'src', 'billing.ts'),
      'export function calcTax(c: number): number { if (c < 0) throw new RangeError("neg"); return Math.round(c * 0.1); }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'billing.test.ts'),
      `it('[S1] tax', () => { expect(10).toBe(10); });\nit('[S2] rejects neg', () => { expect(() => { throw new RangeError(); }).toThrow(); });\n`,
      'utf8'
    );
    // Without RED receipt or --allow-no-red, full-mode finish blocks with exit 2 (RED_RECEIPT_REQUIRED)
    const fNoRed = runCli(['finish', 'add-billing-calc', '--trust', '--json'], dir);
    expect(fNoRed.status).toBe(2);
    expect(fNoRed.stdout).toContain('RED_RECEIPT_REQUIRED');

    // With explicit --allow-no-red waiver, standard full mode closes in 1 `finish` command
    const fFinish = runCli(
      ['finish', 'add-billing-calc', '--trust', '--allow-no-red', 'synthetic unit test waiver', '--json'],
      dir
    );
    expect(fFinish.status).toBe(0);
    const fJson = JSON.parse(fFinish.stdout) as { finished: boolean; secondPassSkipped: boolean; review: { notes?: string } };
    expect(fJson.finished).toBe(true);
    expect(fJson.secondPassSkipped).toBe(true);
    expect(fJson.review.notes).toContain('RED waived: synthetic unit test waiver');
    expect(listActiveChangeIds(dir)).toHaveLength(0);

    // 3. `specrule abandon` moves stale change into changes/abandoned/ cleanly
    createChange(dir, { id: 'stale-wip', mode: 'full', capability: 'demo', noTasks: true, lang: 'en' });
    expect(listActiveChangeIds(dir)).toContain('stale-wip');
    const ab = abandonChange(dir, 'stale-wip', 'timed out previous session');
    expect(fs.existsSync(path.join(ab.abandonedDir, 'abandoned.json'))).toBe(true);
    expect(listActiveChangeIds(dir)).not.toContain('stale-wip');
  });
});

describe('v0.5.1: Probe Hard Caps (PROBE_TOO_LARGE / PROBE_TAG_UNSPECIFIED), Adjudication & Normalized RED Stream', () => {
  it('rejects oversized/untagged probes, caps attempts at 2, supports spec-gap adjudication, and tolerates benign test reformatting in RED->GREEN', async () => {
    const dir = createTempRepo();
    const chg = createChange(dir, { id: 'strict-auth', mode: 'full', capability: 'auth', noTasks: true, lang: 'en' });
    fs.writeFileSync(
      path.join(chg.changeDir, 'specs', 'auth', 'spec.md'),
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Token Verification',
        'Validates bearer tokens.',
        '',
        '#### Scenario [S1]: Accepts valid token',
        '- **WHEN** valid token',
        '- **THEN** returns true',
        '',
        '#### Scenario [S2]: Rejects forged token',
        '- **WHEN** forged token',
        '- **THEN** throws error',
        '',
        '### Invariant: Forged tokens never succeed'
      ].join('\n'),
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'verify.mjs'),
      'export function verify(t) { return false; }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'auth.test.ts'),
      `import { it, expect } from 'vitest';\nit('[S1] accepts valid', () => {\n  const x = true;\n  expect(x).toBe(true);\n});\nit('[S2] rejects forged', () => {\n  expect(() => { throw new Error('bad'); }).toThrow();\n});\n`,
      'utf8'
    );

    // Record RED receipt, then reformat test with comments/whitespace + implement prod -> STILL VALID!
    await recordRedReceipt(dir, 'strict-auth', {
      testCommand: `"${process.execPath}" -e "console.error('AssertionError: expected false to be true'); process.exit(1)"`
    });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'verify.mjs'),
      'export function verify(t) { if (t !== "ok") throw new Error("DENY"); return true; }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'auth.test.ts'),
      `import { it, expect } from 'vitest';\nit('[S1] accepts valid', () => {\n  // benign comment added during cleanup\n  const x = true;\n  expect(x).toBe(true);\n  expect('extra').toBe('extra');\n});\nit('[S2] rejects forged', () => {\n  expect(() => { throw new Error('bad'); }).toThrow();\n});\n`,
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(dir, 'strict-auth').valid).toBe(true);
    await verifyChange(dir, 'strict-auth');

    const probesDir = path.join(chg.changeDir, '.probes');
    fs.mkdirSync(probesDir, { recursive: true });

    // 1. Oversized probe (>4 cases) -> PROBE_TOO_LARGE
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_big.test.mjs'),
      [
        `import { test } from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { verify } from '../../../../src/auth/verify.mjs';`,
        `test('[S1] c1', () => { assert.equal(verify('ok'), true); });`,
        `test('[S1] c2', () => { assert.equal(verify('ok'), true); });`,
        `test('[S2] c3', () => { assert.throws(() => verify('x')); });`,
        `test('[S2] c4', () => { assert.throws(() => verify('y')); });`,
        `test('[S2] c5', () => { assert.throws(() => verify('z')); });`
      ].join('\n'),
      'utf8'
    );
    await expect(runChangeProbes(dir, 'strict-auth')).rejects.toThrow(/PROBE_TOO_LARGE/);
    fs.rmSync(path.join(probesDir, '__sr_probe_big.test.mjs'));

    // 2. Untagged probe inventing non-spec condition -> PROBE_TAG_UNSPECIFIED
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_untagged.test.mjs'),
      [
        `import { test } from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { verify } from '../../../../src/auth/verify.mjs';`,
        `test('invented empty check', () => { assert.equal(verify('ok'), true); });`,
        `test('invented null check', () => { assert.throws(() => verify('x')); });`
      ].join('\n'),
      'utf8'
    );
    await expect(runChangeProbes(dir, 'strict-auth')).rejects.toThrow(/PROBE_TAG_UNSPECIFIED/);
    fs.rmSync(path.join(probesDir, '__sr_probe_untagged.test.mjs'));

    // 3. Failing probe on UNSPECIFIED edge case -> FAIL receipt recorded; review blocks without adjudication, passes WITH explicit spec-gap adjudication
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_adv.test.mjs'),
      [
        `import { test } from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { verify } from '../../../../src/auth/verify.mjs';`,
        `test('[S1] accepts ok', () => { assert.equal(verify('ok'), true); });`,
        `test('UNSPECIFIED empty string behavior', () => { assert.equal(verify(''), false); });`
      ].join('\n'),
      'utf8'
    );
    const failProbe = await runChangeProbes(dir, 'strict-auth');
    expect(failProbe.passed).toBe(false);
    expect(failProbe.receipt.attempts).toBe(1);

    expect(() =>
      recordChangeReview(dir, 'strict-auth', {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'strict',
        reviewer: 'subagent',
        notes: 'attempted without adjudication'
      })
    ).toThrow(/PROBE_EVIDENCE_REQUIRED/);

    const adjudicated = recordChangeReview(dir, 'strict-auth', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'strict',
      reviewer: 'subagent',
      adjudicateProbe: 'spec-gap',
      probeAdjudicationNote: 'UNSPECIFIED: spec requires throwing on non-ok tokens, not returning false',
      notes: 'Adjudicated unspecified empty-string probe finding'
    });
    expect(adjudicated.review.stage2).toBe('pass');
    expect(adjudicated.warnings.some((w) => w.includes('spec-gap'))).toBe(true);
  });
});
