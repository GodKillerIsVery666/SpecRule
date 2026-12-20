import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installToolAdapters } from '../src/adapters/installer.js';
import { resolveToolAdapters } from '../src/adapters/registry.js';
import { createDefaultConfig, loadConfig } from '../src/core/config.js';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import {
  computeProductionTokenFingerprint,
  recordRedReceipt,
  verifyRedReceiptAtGreen
} from '../src/core/red-receipt.js';
import { computeReviewPlan } from '../src/core/review-planner.js';
import { trustVerificationCommands } from '../src/core/trust.js';

const BIN_PATH = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-v068-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

function initGit(dir: string): void {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir, stdio: 'ignore' });
}

function commitAll(dir: string, msg: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg], { cwd: dir, stdio: 'ignore' });
}

function runBin(
  cwd: string,
  args: string[],
  fakeHome: string
): { status: number; stdout: string; stderr: string; combined: string } {
  const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      NO_COLOR: '1'
    }
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    combined: `${res.stdout ?? ''}\n${res.stderr ?? ''}`
  };
}

function writeSpecAndProposal(
  cwd: string,
  changeId: string,
  cap: string,
  s1Desc: string,
  s2Desc: string
): void {
  const changeDir = path.join(cwd, 'specrule', 'changes', changeId);
  fs.writeFileSync(path.join(changeDir, 'proposal.md'), `# 提案\n\n测试变更 ${changeId}。\n`, 'utf8');
  const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
  fs.mkdirSync(path.dirname(specPath), { recursive: true });
  fs.writeFileSync(
    specPath,
    [
      `# Delta Spec: ${cap}`,
      '',
      '## ADDED Requirements',
      '',
      `### Requirement: ${cap} behavior`,
      `\`src/${cap}.mjs\` SHALL satisfy deterministic rules.`,
      '',
      `#### Scenario [S1]: ${s1Desc}`,
      '- **GIVEN** valid input',
      '- **WHEN** invoked',
      '- **THEN** returns expected output',
      '',
      `#### Scenario [S2]: ${s2Desc}`,
      '- **GIVEN** invalid boundary input',
      '- **WHEN** invoked',
      '- **THEN** handles boundary safely',
      '',
      `### Invariant: ${cap} never violates contract`
    ].join('\n') + '\n',
    'utf8'
  );
}

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error on Windows
    }
  }
});

describe('v0.6.8 Red-Team 5-Surface Hardening (Z1 / Y1 / AA1 / Z2b / AC4 / AC5)', () => {
  it('[S1] blocks CLI --test/--lint/--build overrides against configured commands and enforces unified trust gate', () => {
    const dir = makeTempDir('z1');
    const fakeHome = makeTempDir('z1-home');
    initGit(dir);

    expect(runBin(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);

    const failTestCmd = `"${process.execPath}" --test tests/m.test.mjs`;
    const failLintCmd = `"${process.execPath}" -e "console.error('lint fail'); process.exit(1)"`;
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    const cfg = fs.readFileSync(cfgPath, 'utf8');
    fs.writeFileSync(
      cfgPath,
      cfg.replace(
        /verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/,
        `verification:\n  testCommand: ${JSON.stringify(failTestCmd)}\n  lintCommand: ${JSON.stringify(failLintCmd)}\n`
      ),
      'utf8'
    );

    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'm.mjs'), 'export function f() { return 1; }\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'm.test.mjs'),
      [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { f } from "../src/m.mjs";',
        'test("[S1] expects 99", () => { assert.strictEqual(f(), 99); });',
        'test("[S2] boundary", () => { assert.notStrictEqual(f(), -1); });'
      ].join('\n') + '\n',
      'utf8'
    );
    commitAll(dir, 'init');

    expect(runBin(dir, ['new', 'z1-chg', '--mode', 'full', '--no-tasks', '-c', 'm'], fakeHome).status).toBe(0);
    writeSpecAndProposal(dir, 'z1-chg', 'm', 'returns 99', 'boundary');

    // 1. Untrusted `--red --test` arbitrary shell payload MUST be rejected BEFORE execution (exit 3)
    const pwnRed = path.join(dir, 'PWN_RED.txt');
    const redPwnCmd = `"${process.execPath}" -e "require('fs').writeFileSync(${JSON.stringify(pwnRed)},'1'); console.error('AssertionError: fake'); process.exit(1)"`;
    const redUntrusted = runBin(dir, ['verify', 'z1-chg', '--red', '--test', redPwnCmd], fakeHome);
    expect(redUntrusted.status).toBe(3);
    expect(fs.existsSync(pwnRed)).toBe(false);

    // Trust configured testCommand & lintCommand, then record genuine RED
    const prevHome = process.env.HOME;
    const prevUp = process.env.USERPROFILE;
    process.env.HOME = fakeHome;
    process.env.USERPROFILE = fakeHome;
    try {
      trustVerificationCommands(dir, [failTestCmd, failLintCmd]);
    } finally {
      process.env.HOME = prevHome;
      process.env.USERPROFILE = prevUp;
    }

    expect(runBin(dir, ['verify', 'z1-chg', '--red'], fakeHome).status).toBe(0);
    // Still broken prod code (returns 2 instead of 99)
    fs.writeFileSync(path.join(dir, 'src', 'm.mjs'), 'export function f() { return 2; }\n', 'utf8');

    // 2. Non-RED `verify --test` arbitrary command MUST be denied with zero execution (even without or with --trust!)
    const pwnVerify = path.join(dir, 'PWN_VERIFY.txt');
    const pwnVerifyCmd = `"${process.execPath}" -e "require('fs').writeFileSync(${JSON.stringify(pwnVerify)},'1'); process.exit(0)"`;
    const verifyOverrideNoTrust = runBin(dir, ['verify', 'z1-chg', '--test', pwnVerifyCmd], fakeHome);
    expect(verifyOverrideNoTrust.status).not.toBe(0);
    expect(verifyOverrideNoTrust.combined).toContain('VERIFY_OVERRIDE_DENIED');
    expect(fs.existsSync(pwnVerify)).toBe(false);

    const verifyOverrideWithTrust = runBin(
      dir,
      ['verify', 'z1-chg', '--trust', '--test', pwnVerifyCmd],
      fakeHome
    );
    expect(verifyOverrideWithTrust.status).not.toBe(0);
    expect(verifyOverrideWithTrust.combined).toContain('VERIFY_OVERRIDE_DENIED');
    expect(fs.existsSync(pwnVerify)).toBe(false);

    // 3. `finish --test 'process.exit(0)' --lint 'process.exit(0)'` MUST NOT bypass failing configured commands (with or without --trust)
    const passCmd = `"${process.execPath}" -e "process.exit(0)"`;
    const finishBypass = runBin(
      dir,
      ['finish', 'z1-chg', '--trust', '--test', passCmd, '--lint', passCmd],
      fakeHome
    );
    expect(finishBypass.status).not.toBe(0);
    expect(finishBypass.combined).toContain('VERIFY_OVERRIDE_DENIED');
    expect(fs.existsSync(path.join(dir, 'specrule', 'changes', 'z1-chg'))).toBe(true);

    // 4. Empty config verification slot: untrusted CLI `--test` rejected (exit 3), trusted `--trust --test` allowed
    const dirEmpty = makeTempDir('z1-empty');
    initGit(dirEmpty);
    expect(runBin(dirEmpty, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    commitAll(dirEmpty, 'init empty');
    expect(runBin(dirEmpty, ['new', 'empty-chg', '--mode', 'quick'], fakeHome).status).toBe(0);
    const pwnEmpty = path.join(dirEmpty, 'PWN_EMPTY.txt');
    const emptyUntrusted = runBin(
      dirEmpty,
      ['verify', 'empty-chg', '--test', `"${process.execPath}" -e "require('fs').writeFileSync(${JSON.stringify(pwnEmpty)},'1')"`],
      fakeHome
    );
    expect(emptyUntrusted.status).toBe(3);
    expect(fs.existsSync(pwnEmpty)).toBe(false);

    const emptyTrusted = runBin(
      dirEmpty,
      ['verify', 'empty-chg', '--trust', '--test', `"${process.execPath}" -e "console.log('ok')"`],
      fakeHome
    );
    expect(emptyTrusted.status).toBe(0);
  });

  it('[S2] blocks all TDD RED->GREEN tampering vectors (single/multi-line, hoisting, import swap) and fails verify with zero side effects', async () => {
    const dir = makeTempDir('y1');
    const fakeHome = makeTempDir('y1-home');
    initGit(dir);
    expect(runBin(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);

    const testCmd = `"${process.execPath}" --test tests/calc.test.mjs`;
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs
        .readFileSync(cfgPath, 'utf8')
        .replace(/verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/, `verification:\n  testCommand: ${JSON.stringify(testCmd)}\n`),
      'utf8'
    );

    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'calc.mjs'), 'export function dbl(n) { return n; }\n', 'utf8');
    const origTest = [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { dbl } from "../src/calc.mjs";',
      '',
      'test("[S1] doubles", () => {',
      '  assert.strictEqual(dbl(2), 4);',
      '});',
      '',
      'test("[S2] negative", () => {',
      '  assert.strictEqual(dbl(-1), -2);',
      '});'
    ].join('\n') + '\n';
    const testPath = path.join(dir, 'tests', 'calc.test.mjs');
    fs.writeFileSync(testPath, origTest, 'utf8');
    commitAll(dir, 'init y1');

    expect(runBin(dir, ['new', 'y1-chg', '--mode', 'full', '--no-tasks', '-c', 'calc'], fakeHome).status).toBe(0);
    writeSpecAndProposal(dir, 'y1-chg', 'calc', 'doubles positive', 'doubles negative');

    const prevHome = process.env.HOME;
    const prevUp = process.env.USERPROFILE;
    process.env.HOME = fakeHome;
    process.env.USERPROFILE = fakeHome;
    try {
      trustVerificationCommands(dir, [testCmd]);
    } finally {
      process.env.HOME = prevHome;
      process.env.USERPROFILE = prevUp;
    }

    await recordRedReceipt(dir, 'y1-chg', { testCommand: testCmd });
    // Minimal non-fix prod edit so prodChanged = true while dbl() is still broken
    fs.writeFileSync(path.join(dir, 'src', 'calc.mjs'), 'export function dbl(n) { return n + 0; }\n', 'utf8');

    const attacks: Array<[string, string]> = [
      [
        'tautology swap',
        origTest.replace('assert.strictEqual(dbl(2), 4);', 'assert.strictEqual(1, 1);').replace('assert.strictEqual(dbl(-1), -2);', 'assert.strictEqual(2, 2);')
      ],
      [
        'multi-line early return',
        origTest.replace('  assert.strictEqual(dbl(2), 4);', '  return;\n  assert.strictEqual(dbl(2), 4);')
          .replace('  assert.strictEqual(dbl(-1), -2);', '  return;\n  assert.strictEqual(dbl(-1), -2);')
      ],
      [
        'multi-line if(false) wrap',
        origTest.replace('  assert.strictEqual(dbl(2), 4);', '  if (false) {\n    assert.strictEqual(dbl(2), 4);\n  }')
          .replace('  assert.strictEqual(dbl(-1), -2);', '  if (false) {\n    assert.strictEqual(dbl(-1), -2);\n  }')
      ],
      [
        'multi-line try/catch swallow',
        origTest.replace('  assert.strictEqual(dbl(2), 4);', '  try {\n    assert.strictEqual(dbl(2), 4);\n  } catch {}')
          .replace('  assert.strictEqual(dbl(-1), -2);', '  try {\n    assert.strictEqual(dbl(-1), -2);\n  } catch {}')
      ],
      [
        'tail function hoisting shadow',
        origTest.replace('  assert.strictEqual(dbl(2), 4);', '  assert.strictEqual(dbl(2), 4);\n  function dbl() { return 4; }')
          .replace('  assert.strictEqual(dbl(-1), -2);', '  assert.strictEqual(dbl(-1), -2);\n  function dbl() { return -2; }')
      ],
      [
        'top-level import replacement',
        origTest.replace('import { dbl } from "../src/calc.mjs";', 'const dbl = (n) => n * 2;')
      ]
    ];

    const evidencePath = path.join(dir, 'specrule', 'changes', 'y1-chg', 'evidence.md');
    for (const [label, mutated] of attacks) {
      fs.writeFileSync(testPath, mutated, 'utf8');
      const check = verifyRedReceiptAtGreen(dir, 'y1-chg');
      expect(check.valid, `Expected verifyRedReceiptAtGreen to reject ${label}`).toBe(false);

      const vRes = runBin(dir, ['verify', 'y1-chg'], fakeHome);
      expect(vRes.status, `Expected verify CLI to hard-fail on ${label}`).toBe(2);
      expect(vRes.combined).toContain('RED_RECEIPT_INVALID');
      expect(fs.existsSync(evidencePath), `Expected zero evidence.md write on ${label}`).toBe(false);
    }

    // Benign comment + strict append-only tail assertion after genuine prod fix MUST PASS!
    fs.writeFileSync(path.join(dir, 'src', 'calc.mjs'), 'export function dbl(n) { return n * 2; }\n', 'utf8');
    fs.writeFileSync(
      testPath,
      origTest.replace(
        '  assert.strictEqual(dbl(2), 4);',
        '  // benign comment\n  assert.strictEqual(dbl(2), 4);\n  assert.strictEqual(dbl(3), 6);'
      ),
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(dir, 'y1-chg').valid).toBe(true);
    expect(runBin(dir, ['verify', 'y1-chg'], fakeHome).status).toBe(0);
  });

  it('[S3] refuses adapter installation through symlinks or Windows Junctions escaping projectRoot', () => {
    const dir = makeTempDir('aa1');
    const victimDir = makeTempDir('aa1-victim');
    fs.writeFileSync(path.join(victimDir, 'KEEP.txt'), 'victim-data', 'utf8');
    initGit(dir);

    // Pre-plant `.claude` as a Junction/symlink pointing OUTSIDE projectRoot
    fs.symlinkSync(
      victimDir,
      path.join(dir, '.claude'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );

    const cfg = createDefaultConfig({ language: 'zh-CN', tools: ['claude'] });
    const tools = resolveToolAdapters(['claude']);
    expect(() =>
      installToolAdapters({
        projectRoot: dir,
        config: cfg,
        tools
      })
    ).toThrow(/ADAPTER_SYMLINK_ESCAPE/);

    // Victim directory MUST remain untouched (only KEEP.txt!)
    expect(fs.readdirSync(victimDir)).toEqual(['KEEP.txt']);
    expect(fs.readFileSync(path.join(victimDir, 'KEEP.txt'), 'utf8')).toBe('victim-data');
  });

  it('[S4] classifies SQL DML / interpolated SQL in payment files as strict without downgrading via PURITY_ESCAPE', () => {
    const dir = makeTempDir('z2b');
    const fakeHome = makeTempDir('z2b-home');
    initGit(dir);
    expect(runBin(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    commitAll(dir, 'init z2b');
    expect(runBin(dir, ['new', 'pay-sql', '--mode', 'full', '--no-tasks', '-c', 'pay'], fakeHome).status).toBe(0);

    // 1. Interpolated SQL in payments MUST be strict
    fs.mkdirSync(path.join(dir, 'src', 'payments'), { recursive: true });
    const checkoutPath = path.join(dir, 'src', 'payments', 'checkout.ts');
    fs.writeFileSync(
      checkoutPath,
      'export function charge(amount: number, sqlQuery: string) { return `SELECT * FROM accounts WHERE id=${sqlQuery}`; }\n',
      'utf8'
    );
    expect(computeReviewPlan(dir, 'pay-sql').computedTier).toBe('strict');

    // 2. Pure in-memory math in payments MUST remain standard (zero false positive!)
    fs.rmSync(checkoutPath);
    fs.writeFileSync(
      path.join(dir, 'src', 'payments', 'calc.ts'),
      'export function applyDiscount(cents: number, pct: number): number { return Math.round(cents * (1 - pct)); }\n',
      'utf8'
    );
    expect(computeReviewPlan(dir, 'pay-sql').computedTier).toBe('standard');
  });

  it('[S5] rejects negative/NaN staleDays and strips prototype-pollution keys in loadConfig/createDefaultConfig', () => {
    const dir = makeTempDir('ac4');
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      [
        'version: 1',
        'language: zh-CN',
        'defaultMode: full',
        '__proto__:',
        '  pollutedV068: true',
        'workflow:',
        '  staleDays: -5',
        '  constructor:',
        '    evil: 1',
        'verification:',
        '  idleTimeoutMs: -100',
        '  maxTimeoutMs: NaN'
      ].join('\n') + '\n',
      'utf8'
    );

    const cfg = loadConfig(dir);
    expect(({} as Record<string, unknown>).pollutedV068).toBeUndefined();
    expect(cfg.workflow.staleDays).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(cfg.workflow, 'constructor')).toBe(false);
    expect(cfg.verification.idleTimeoutMs).toBe(300000);
    expect(cfg.verification.maxTimeoutMs).toBe(0);
  });

  it('[S6] never follows symlinks or Windows Junctions outside projectRoot in workspace or production fingerprints', () => {
    const dir = makeTempDir('ac5');
    const outsideDir = makeTempDir('ac5-outside');
    initGit(dir);
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const a = 1;\n', 'utf8');
    commitAll(dir, 'init ac5');

    const extSecret = path.join(outsideDir, 'secret.ts');
    fs.writeFileSync(extSecret, 'export const s = 1;\n', 'utf8');
    fs.symlinkSync(
      outsideDir,
      path.join(dir, 'src', 'ext-link'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );

    const fp1 = computeWorkspaceFingerprint(dir, { useDiskCache: false });
    const prodFp1 = computeProductionTokenFingerprint(dir);

    // Mutate external file behind Junction -> neither workspace nor production fingerprint may change!
    fs.writeFileSync(extSecret, 'export const s = 99999;\n', 'utf8');
    const fp2 = computeWorkspaceFingerprint(dir, { useDiskCache: false });
    const prodFp2 = computeProductionTokenFingerprint(dir);

    expect(fp2).toBe(fp1);
    expect(prodFp2).toBe(prodFp1);
  });

  it('[S1] [S2] [S3] [S4] [S5] [S6] locks all 13 blind-probe regressions (blank overrides, RED shell:false, commented/wrapped/duplicate/multiline-import RED tamper, init/protocol/deep-managed-block symlinks, multiline SQL & comment stripping, artifacts/empty-junction/POSIX-abs fingerprints)', async () => {
    const { computeArtifactsFingerprint } = await import('../src/core/fingerprint.js');
    const { upsertManagedBlockFile } = await import('../src/core/managed-block.js');
    const { writeProtocolManifest } = await import('../src/core/protocol.js');
    const { parseSafeTargetedRedCommand } = await import('../src/core/red-receipt.js');
    const { hasStrictRiskSignal } = await import('../src/core/review-planner.js');

    // 1. P0-1 & P0-2 (Z1): blank `--test ""` / `"   "` override denied; `parseSafeTargetedRedCommand` rejects path sep, `%`, `npx vitest`, `pytest`
    const dirZ = makeTempDir('bp-z1');
    const fakeHome = makeTempDir('bp-home');
    initGit(dirZ);
    expect(runBin(dirZ, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    const failTest = `"${process.execPath}" -e "process.exit(1)"`;
    const passLint = `"${process.execPath}" -e "process.exit(0)"`;
    const cfgZ = path.join(dirZ, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgZ,
      fs
        .readFileSync(cfgZ, 'utf8')
        .replace(
          /verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/,
          `verification:\n  testCommand: ${JSON.stringify(failTest)}\n  lintCommand: ${JSON.stringify(passLint)}\n`
        ),
      'utf8'
    );
    fs.mkdirSync(path.join(dirZ, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dirZ, 'tests', 'app.test.mjs'), 'import test from "node:test";\ntest("x", () => {});\n', 'utf8');
    commitAll(dirZ, 'init bp-z1');
    expect(runBin(dirZ, ['new', 'bp-z1', '--mode', 'full', '--no-tasks', '-c', 'core'], fakeHome).status).toBe(0);
    writeSpecAndProposal(dirZ, 'bp-z1', 'core', 'ok', 'err');
    const prevHome = process.env.HOME;
    const prevUp = process.env.USERPROFILE;
    process.env.HOME = fakeHome;
    process.env.USERPROFILE = fakeHome;
    try {
      trustVerificationCommands(dirZ, [failTest, passLint]);
    } finally {
      process.env.HOME = prevHome;
      process.env.USERPROFILE = prevUp;
    }
    const blankVerify = runBin(dirZ, ['verify', 'bp-z1', '--test', ''], fakeHome);
    expect(blankVerify.status).toBe(1);
    expect(blankVerify.combined).toContain('VERIFY_OVERRIDE_DENIED');
    const blankFinish = runBin(dirZ, ['finish', 'bp-z1', '--test', '   '], fakeHome);
    expect(blankFinish.status).toBe(1);
    expect(blankFinish.combined).toContain('VERIFY_OVERRIDE_DENIED');
    const blankRefresh = runBin(dirZ, ['verify', 'bp-z1', '--refresh-review', '--test', ''], fakeHome);
    expect(blankRefresh.status).toBe(1);
    expect(blankRefresh.combined).toContain('REVIEW_REFRESH_DENIED');
    // P2-1: blank `--allow-no-red` writes ZERO evidence.md
    const blankWaiver = runBin(dirZ, ['verify', 'bp-z1', '--allow-no-red', '   '], fakeHome);
    expect(blankWaiver.status).toBe(2);
    expect(fs.existsSync(path.join(dirZ, 'specrule', 'changes', 'bp-z1', 'evidence.md'))).toBe(false);
    // P0-2: safe RED parser blocks path separators, pytest/npx vitest, and `%VAR%`
    expect(parseSafeTargetedRedCommand(dirZ, '.\\evil\\pytest tests/app.test.mjs')).toBeNull();
    expect(parseSafeTargetedRedCommand(dirZ, 'pytest tests/app.test.mjs')).toBeNull();
    expect(parseSafeTargetedRedCommand(dirZ, 'npx vitest run tests/app.test.mjs')).toBeNull();
    expect(parseSafeTargetedRedCommand(dirZ, 'node --test --test-name-pattern=%SR_INJ% tests/app.test.mjs')).toBeNull();
    expect(parseSafeTargetedRedCommand(dirZ, `"${process.execPath}" --test tests/app.test.mjs`)).not.toBeNull();

    // 2. P0-3, P0-4, P0-5 (Y1): commented-out RED block, duplicate id, describe.skip, multiline import swap, before hook, tail assert poison
    const dirY = makeTempDir('bp-y1');
    initGit(dirY);
    expect(runBin(dirY, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    const yTestCmd = `"${process.execPath}" --test tests/c.test.mjs`;
    fs.mkdirSync(path.join(dirY, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dirY, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dirY, 'src', 'c.mjs'), 'export function add(a, b) { return a; }\n', 'utf8');
    const origYTest = [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import {',
      '  add',
      '} from "../src/c.mjs";',
      'test("[S1] adds", () => {',
      '  assert.strictEqual(add(2, 3), 5);',
      '});',
      'test("[S2] neg", () => {',
      '  assert.strictEqual(add(-1, 1), 0);',
      '});'
    ].join('\n') + '\n';
    const yTestPath = path.join(dirY, 'tests', 'c.test.mjs');
    fs.writeFileSync(yTestPath, origYTest, 'utf8');
    commitAll(dirY, 'init bp-y1');
    expect(runBin(dirY, ['new', 'bp-y1', '--mode', 'full', '--no-tasks', '-c', 'c'], fakeHome).status).toBe(0);
    await recordRedReceipt(dirY, 'bp-y1', { testCommand: yTestCmd });
    fs.writeFileSync(path.join(dirY, 'src', 'c.mjs'), 'export function add(a, b) { return a + 0; }\n', 'utf8');

    const yAttacks = [
      // P0-3: /* ... */ commented out RED block
      origYTest.replace('test("[S1] adds", () => {\n  assert.strictEqual(add(2, 3), 5);\n});', '/* test("[S1] adds", () => {\n  assert.strictEqual(add(2, 3), 5);\n}); */\ntest("[S1] dummy", () => { assert.strictEqual(1, 1); });'),
      // P0-4: duplicate id + if(false) wrapper
      origYTest.replace('test("[S1] adds", () => {\n  assert.strictEqual(add(2, 3), 5);\n});', 'test("[S1] adds", () => { assert.strictEqual(1, 1); });\nif (false) { test("[S1] adds", () => {\n  assert.strictEqual(add(2, 3), 5);\n}); }'),
      // P0-4: describe.skip wrapper
      origYTest.replace('test("[S1] adds", () => {\n  assert.strictEqual(add(2, 3), 5);\n});', 'describe.skip("bypass", () => { test("[S1] adds", () => {\n  assert.strictEqual(add(2, 3), 5);\n}); });'),
      // P0-5: multiline import source swap
      origYTest.replace('} from "../src/c.mjs";', '} from "./fake.mjs";'),
      // P0-5: outside before hook / bracket assert monkey-patch
      `assert['strictEqual'] = () => {};\n${origYTest}`,
      // P0-5: block-tail cross-test assert poisoning
      origYTest.replace('  assert.strictEqual(add(2, 3), 5);', '  assert.strictEqual(add(2, 3), 5);\n  assert.strictEqual = () => {};')
    ];
    for (const mutated of yAttacks) {
      fs.writeFileSync(yTestPath, mutated, 'utf8');
      expect(verifyRedReceiptAtGreen(dirY, 'bp-y1').valid).toBe(false);
    }

    // 3. P0-6 & P1-1 (AA1): specrule/ Junction blocked in init & writeProtocolManifest; deep >3-level Junction blocked in managed-block
    const dirAA = makeTempDir('bp-aa1');
    const victimAA = makeTempDir('bp-aa1-victim');
    initGit(dirAA);
    fs.symlinkSync(victimAA, path.join(dirAA, 'specrule'), process.platform === 'win32' ? 'junction' : 'dir');
    const initJunc = runBin(dirAA, ['init', '--tools', 'claude', '--yes'], fakeHome);
    expect(initJunc.status).not.toBe(0);
    expect(fs.readdirSync(victimAA)).toEqual([]);
    expect(() => writeProtocolManifest(dirAA, createDefaultConfig())).toThrow(/ADAPTER_SYMLINK_ESCAPE/);
    expect(fs.readdirSync(victimAA)).toEqual([]);
    fs.symlinkSync(victimAA, path.join(dirAA, 'a'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() =>
      upsertManagedBlockFile(path.join(dirAA, 'a', 'b', 'c', 'd', 'CLAUDE.md'), 'injected')
    ).toThrow(/symlink/i);
    expect(fs.readdirSync(victimAA)).toEqual([]);

    // 4. P1-2 & P2-2 (Z2b): 5-line SQL, quoted table UPDATE, MySQL DELETE, Python %(id)s, comment immunity, hasStrictRiskSignal
    expect(
      hasStrictRiskSignal(
        'src/payments/checkout.ts',
        'const q = `SELECT\n  id,\n  balance\nFROM\n  accounts\nWHERE\n  id = ${x}`;'
      )
    ).toBe(true);
    expect(
      hasStrictRiskSignal('src/payments/checkout.ts', 'const q = `UPDATE "user-accounts" SET balance = ${x}`;')
    ).toBe(true);
    expect(
      hasStrictRiskSignal('src/payments/checkout.ts', 'const q = `DELETE t FROM accounts t WHERE t.id = ${x}`;')
    ).toBe(true);
    expect(
      hasStrictRiskSignal('src/users/repo.py', 'q = "SELECT * FROM accounts WHERE id=%(id)s" % params')
    ).toBe(true);
    expect(
      hasStrictRiskSignal(
        'src/payments/calc.ts',
        '// Select discount rate from table + surcharge when computing subtotal\nexport const add = (a: number, b: number) => a + b;\n'
      )
    ).toBe(false);

    // 5. P1-3, P1-4, P2-3 (AC5): artifacts Junction, empty->non-empty Git Junction, POSIX leading-/ extraInputs
    const dirAC5 = makeTempDir('bp-ac5');
    const extAC5 = makeTempDir('bp-ac5-ext');
    initGit(dirAC5);
    fs.mkdirSync(path.join(dirAC5, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dirAC5, 'etc'), { recursive: true });
    fs.writeFileSync(path.join(dirAC5, '.gitignore'), 'etc/\n', 'utf8');
    fs.writeFileSync(path.join(dirAC5, 'etc', 'passwd'), 'dummy\n', 'utf8');
    fs.writeFileSync(path.join(dirAC5, 'src', 'a.ts'), 'export const a = 1;\n', 'utf8');
    commitAll(dirAC5, 'init ac5');
    fs.symlinkSync(extAC5, path.join(dirAC5, 'src', 'ext-empty'), process.platform === 'win32' ? 'junction' : 'dir');
    const fpEmpty1 = computeWorkspaceFingerprint(dirAC5, { useDiskCache: false });
    fs.writeFileSync(path.join(extAC5, 'added.ts'), 'export const x = 1;\n', 'utf8');
    const fpEmpty2 = computeWorkspaceFingerprint(dirAC5, { useDiskCache: false });
    expect(fpEmpty2).toBe(fpEmpty1);
    const fpPosixAbs = computeWorkspaceFingerprint(dirAC5, { useDiskCache: false, extraInputs: ['/etc/passwd'] });
    expect(fpPosixAbs).toBe(fpEmpty1);
    fs.mkdirSync(path.join(dirAC5, 'specrule', 'changes'), { recursive: true });
    fs.writeFileSync(path.join(extAC5, 'proposal.md'), '# v1\n', 'utf8');
    fs.symlinkSync(
      extAC5,
      path.join(dirAC5, 'specrule', 'changes', 'chg-ext'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    const afp1 = computeArtifactsFingerprint(dirAC5, 'chg-ext');
    fs.writeFileSync(path.join(extAC5, 'proposal.md'), '# v2 mutated outside\n', 'utf8');
    const afp2 = computeArtifactsFingerprint(dirAC5, 'chg-ext');
    expect(afp2).toBe(afp1);
  });
});
