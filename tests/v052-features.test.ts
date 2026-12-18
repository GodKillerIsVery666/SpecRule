import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange, recordChangeReview } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { getPackageRoot } from '../src/core/paths.js';
import { runChangeProbes } from '../src/core/probe-runner.js';
import { recordRedReceipt } from '../src/core/red-receipt.js';
import { readChangeMetadata } from '../src/core/validator.js';
import { verifyChange } from '../src/core/verifier.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

function createTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v052-'));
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
    `import { it, expect } from 'vitest';\nit('smoke', () => { expect(1).toBe(1); });\n`,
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

describe('v0.5.2: finish.ts RED Conservation Gate, Tasks Pre-check & Strict specHash/spec-gap', () => {
  it('[V52] blocks tampered RED assertions in finish with exit 2 unless waived, and blocks incomplete tasks.md BEFORE writing review PASS', async () => {
    const dir = createTempRepo();
    const chg = createChange(dir, { id: 'calc-tax', mode: 'full', capability: 'billing', lang: 'en' });
    fs.writeFileSync(
      path.join(chg.changeDir, 'specs', 'billing', 'spec.md'),
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Tax Calc',
        'Computes tax.',
        '',
        '#### Scenario [S1]: Standard tax',
        '- **WHEN** 100 cents',
        '- **THEN** returns 10',
        '',
        '### Invariant: Tax is never negative'
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'src', 'calc.ts'), 'export const calc = () => 0;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'calc.test.ts'),
      `import { it, expect } from 'vitest';\nit('[S1] tax', () => {\n  expect(10).toBe(10);\n  expect(true).toBe(true);\n});\n`,
      'utf8'
    );

    await recordRedReceipt(dir, 'calc-tax', {
      testCommand: `"${process.execPath}" -e "console.error('AssertionError: expected 0 to be 10'); process.exit(1)"`
    });
    fs.writeFileSync(path.join(dir, 'src', 'calc.ts'), 'export const calc = () => 10;\n', 'utf8');
    // Tamper: weaken RED test by dropping an assertion
    fs.writeFileSync(
      path.join(dir, 'tests', 'calc.test.ts'),
      `import { it, expect } from 'vitest';\nit('[S1] tax', () => {\n  expect(10).toBe(10);\n});\n`,
      'utf8'
    );

    // 1. Tampered RED -> finish blocks with exit 2 (RED_RECEIPT_INVALID)
    const tamperedRes = runCli(['finish', 'calc-tax', '--trust', '--json'], dir);
    expect(tamperedRes.status).toBe(2);
    expect(tamperedRes.stdout).toContain('RED_RECEIPT_INVALID');

    // 2. Restore RED assertions -> tasks.md still has unchecked items -> TASKS_INCOMPLETE BEFORE writing review PASS!
    fs.writeFileSync(
      path.join(dir, 'tests', 'calc.test.ts'),
      `import { it, expect } from 'vitest';\nit('[S1] tax', () => {\n  expect(10).toBe(10);\n  expect(true).toBe(true);\n});\n`,
      'utf8'
    );
    const incompleteTasks = runCli(['finish', 'calc-tax', '--trust', '--json'], dir);
    expect(incompleteTasks.status).toBe(1);
    expect(incompleteTasks.stdout).toContain('TASKS_INCOMPLETE');
    expect(readChangeMetadata(chg.changeDir, 'calc-tax').review).toBeUndefined();

    // 3. Check off tasks.md -> finish succeeds cleanly in 1 command
    fs.writeFileSync(path.join(chg.changeDir, 'tasks.md'), '# Tasks\n- [x] Implement calc\n', 'utf8');
    const okRes = runCli(['finish', 'calc-tax', '--trust', '--json'], dir);
    expect(okRes.status).toBe(0);
    expect(JSON.parse(okRes.stdout).finished).toBe(true);
  });

  it('enforces specHash on passing strict probe and allows finish after spec-gap adjudication even if spec is clarified', async () => {
    const dir = createTempRepo();
    const chg = createChange(dir, {
      id: 'strict-token',
      mode: 'full',
      capability: 'auth',
      noTasks: true,
      lang: 'en'
    });
    const specPath = path.join(chg.changeDir, 'specs', 'auth', 'spec.md');
    fs.writeFileSync(
      specPath,
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Token Check',
        'Checks bearer token.',
        '',
        '#### Scenario [S1]: Accepts valid',
        '- **WHEN** valid token',
        '- **THEN** returns true',
        '',
        '### Invariant: Forged tokens rejected'
      ].join('\n'),
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth', 'check.mjs'), 'export const check = () => false;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'check.test.ts'),
      `import { it, expect } from 'vitest';\nit('[S1] valid', () => { expect(true).toBe(true); });\n`,
      'utf8'
    );
    await recordRedReceipt(dir, 'strict-token', {
      testCommand: `"${process.execPath}" -e "console.error('AssertionError'); process.exit(1)"`
    });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'check.mjs'),
      'export const check = (t) => t === "ok";\n',
      'utf8'
    );
    await verifyChange(dir, 'strict-token');

    const probesDir = path.join(chg.changeDir, '.probes');
    fs.mkdirSync(probesDir, { recursive: true });
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_ok.test.mjs'),
      [
        `import { test } from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { check } from '../../../../src/auth/check.mjs';`,
        `test('[S1] accepts valid [UTF-8] token', () => { assert.equal(check('ok'), true); });`,
        `test('不变量: 拒绝伪造 token', () => { assert.equal(check('bad'), false); });`
      ].join('\n'),
      'utf8'
    );
    const passProbe = await runChangeProbes(dir, 'strict-token');
    expect(passProbe.passed).toBe(true);

    // Mutate spec.md AFTER passing probe -> specHash mismatch blocks finish (exit 2)
    fs.appendFileSync(specPath, '\n- Extra post-probe spec edit\n', 'utf8');
    const staleSpecFinish = runCli(['finish', 'strict-token', '--trust', '--json'], dir);
    expect(staleSpecFinish.status).toBe(2);
    expect(staleSpecFinish.stdout).toContain('strictProbeRequired');

    // Now test failing probe + spec-gap adjudication + post-adjudication spec clarification -> finish SUCCEEDS!
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_ok.test.mjs'),
      [
        `import { test } from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { check } from '../../../../src/auth/check.mjs';`,
        `test('[S1] accepts valid', () => { assert.equal(check('ok'), true); });`,
        `test('UNSPECIFIED empty token', () => { assert.equal(check(''), true); });`
      ].join('\n'),
      'utf8'
    );
    const failProbe = await runChangeProbes(dir, 'strict-token');
    expect(failProbe.passed).toBe(false);

    recordChangeReview(dir, 'strict-token', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'strict',
      reviewer: 'subagent',
      adjudicateProbe: 'spec-gap',
      probeAdjudicationNote: 'UNSPECIFIED: empty token must return false',
      notes: 'Adjudicated spec-gap'
    });
    // Clarifying spec after spec-gap adjudication MUST NOT falsely block finish!
    fs.appendFileSync(specPath, '\n- Clarified empty token returns false\n', 'utf8');
    const gapFinish = runCli(['finish', 'strict-token', '--trust', '--json'], dir);
    expect(gapFinish.status).toBe(0);
    expect(JSON.parse(gapFinish.stdout).finished).toBe(true);
  });
});

describe('v0.5.2: probe-runner.ts Tag/Line/Python-Go Fixes & verify.ts Quick >=1 [Sn]', () => {
  it('ignores [BOM] prose brackets, supports Chinese 不变量, counts effective code lines, and supports Python/Go prod imports', async () => {
    const dir = createTempRepo();
    const chg = createChange(dir, {
      id: 'probe-fixes',
      mode: 'full',
      capability: 'auth',
      noTasks: true,
      lang: 'en'
    });
    fs.writeFileSync(
      path.join(chg.changeDir, 'specs', 'auth', 'spec.md'),
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Parser',
        'Parses inputs.',
        '',
        '#### Scenario [S1]: BOM input',
        '- **WHEN** BOM prefix',
        '- **THEN** strips cleanly',
        '',
        '### Invariant: Safe parsing'
      ].join('\n'),
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth', 'p.mjs'), 'export const p = (s) => s.trim();\n', 'utf8');

    const probesDir = path.join(chg.changeDir, '.probes');
    fs.mkdirSync(probesDir, { recursive: true });

    // 1. 165 raw lines (comments + blank lines) but only ~10 effective code lines + [BOM] + Chinese 不变量 -> PASSES!
    const comments = Array.from({ length: 155 }, (_, i) => `// comment line ${i + 1}`).join('\n');
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_comments.test.mjs'),
      [
        comments,
        '',
        `import { test } from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { p } from '../../../../src/auth/p.mjs';`,
        `test('[S1] strips [BOM] and [CSV] padding', () => { assert.equal(p(' a '), 'a'); });`,
        `test('不变量: 返回去空白结果', () => { assert.equal(p('b'), 'b'); });`,
        ''
      ].join('\n'),
      'utf8'
    );
    const res1 = await runChangeProbes(dir, 'probe-fixes');
    expect(res1.passed).toBe(true);

    // 2. Undeclared [S99] still rejected with PROBE_TAG_UNSPECIFIED
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_comments.test.mjs'),
      [
        `import { test } from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { p } from '../../../../src/auth/p.mjs';`,
        `test('[S99] invented rule', () => { assert.equal(p('a'), 'a'); });`,
        `test('[S1] ok', () => { assert.equal(p('a'), 'a'); });`
      ].join('\n'),
      'utf8'
    );
    await expect(runChangeProbes(dir, 'probe-fixes')).rejects.toThrow(/PROBE_TAG_UNSPECIFIED/);

    // 3. Python probe import (`from src.auth import p`) passes static audit with custom runner command
    fs.rmSync(path.join(probesDir, '__sr_probe_comments.test.mjs'));
    fs.writeFileSync(
      path.join(probesDir, 'test_sr_probe_py.py'),
      [
        'from src.auth import parser',
        'def test_s1():',
        '    # [S1] checks parser',
        '    assert parser("a") == "a"',
        'def test_inv():',
        '    # Invariant: safe',
        '    assert parser("b") == "b"'
      ].join('\n'),
      'utf8'
    );
    // Note: extractTestBlocks supports Python `def test_...` too; verify static audit does NOT fail on PROBE_INVALID import check
    const pyProbeRes = await runChangeProbes(dir, 'probe-fixes', {
      command: `"${process.execPath}" -e "console.log('py-ok')"`
    }).catch((err: Error) => err.message);
    // Must not fail with "do not appear to import any production module"
    expect(typeof pyProbeRes === 'string' ? pyProbeRes : '').not.toContain(
      'do not appear to import any production module'
    );

    // 4. Go probe grouped import passes static audit prod-import check
    fs.rmSync(path.join(probesDir, 'test_sr_probe_py.py'));
    fs.writeFileSync(
      path.join(probesDir, 'sr_probe_auth_test.go'),
      [
        'package auth_test',
        'import (',
        '  "testing"',
        '  "myrepo/internal/auth"',
        ')',
        'func TestS1(t *testing.T) { assert.Equal(t, auth.Check("ok"), true) }',
        'func TestInvariant(t *testing.T) { assert.Equal(t, auth.Check("x"), false) }'
      ].join('\n'),
      'utf8'
    );
    const goProbeRes = await runChangeProbes(dir, 'probe-fixes', {
      command: `"${process.execPath}" -e "console.log('go-ok')"`
    }).catch((err: Error) => err.message);
    expect(typeof goProbeRes === 'string' ? goProbeRes : '').not.toContain(
      'do not appear to import any production module'
    );
  });

  it('rejects quick --close with exit 2 when micro spec.md has Invariant but zero [Sn] scenarios', () => {
    const dir = createTempRepo();
    const qNew = runCli(['new', 'zero-scenario-quick', '--mode', 'quick'], dir);
    expect(qNew.status).toBe(0);
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'zero-scenario-quick', 'spec.md'),
      `# Quick: No Scenarios\n\n### Invariant: Must never return NaN\n`,
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'src', 'num.ts'), 'export const safe = (n: number) => n;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'num.test.ts'),
      `import { it, expect } from 'vitest';\nit('works', () => { expect(1).toBe(1); });\n`,
      'utf8'
    );
    const closeRes = runCli(['finish', 'zero-scenario-quick', '--trust', '--json'], dir);
    expect(closeRes.status).toBe(2);
    expect(closeRes.stdout).toContain('at least 1 explicit scenario ID');
  });
});
