import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  archiveChange,
  createChange,
  recordChangeReview
} from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { SpecRuleError } from '../src/core/errors.js';
import { getPackageRoot } from '../src/core/paths.js';
import { promoteChangeProbes, runChangeProbes } from '../src/core/probe-runner.js';
import {
  classifyRedOutput,
  recordRedReceipt,
  verifyRedReceiptAtGreen
} from '../src/core/red-receipt.js';
import { computeReviewPlan } from '../src/core/review-planner.js';
import {
  checkLivingContractIntegrity,
  loadSpecIndex,
  renderTopInvariantsBanner
} from '../src/core/spec-index.js';
import {
  computeDiffToTestAudit,
  scanScenarioTraceability
} from '../src/core/traceability.js';
import { validateChange } from '../src/core/validator.js';
import { verifyChange } from '../src/core/verifier.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

function createTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v050-'));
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
  fs.writeFileSync(
    path.join(dir, 'src', 'csv.ts'),
    'export function parseCsv(s: string): string[][] { return s ? [s.split(",")] : []; }\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'tests', 'csv.test.ts'),
    `import { describe, it, expect } from 'vitest';\ndescribe('csv', () => {\n  it('parses basic row', () => { expect(1).toBe(1); });\n});\n`,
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

describe('v0.5.0: Mechanically Verifiable TDD RED Receipt & GREEN Conservation', () => {
  it('classifies strong/weak/invalid RED outputs accurately and blocks fake/tampered RED->GREEN transitions', async () => {
    expect(classifyRedOutput('AssertionError: expected 1 to be 2', 1).quality).toBe('strong');
    expect(classifyRedOutput('Cannot find module "../src/new-mod.js"', 1).quality).toBe('weak');
    expect(classifyRedOutput('SyntaxError: Unexpected token', 1).quality).toBe('invalid');
    expect(classifyRedOutput('expect(fn).toThrow("not implemented")', 1).quality).toBe('invalid');
    expect(classifyRedOutput('all ok', 0).quality).toBe('invalid');

    const dir = createTempRepo();
    createChange(dir, { id: 'add-trim', mode: 'full', capability: 'trim', lang: 'en' });

    // Write failing test file
    fs.writeFileSync(
      path.join(dir, 'tests', 'trim.test.ts'),
      [
        `import { describe, it, expect } from 'vitest';`,
        `describe('trim', () => {`,
        `  it('[S1] trims string', () => { expect(' a ').toBe('a'); });`,
        `  it('[S2] rejects non-string', () => { expect(() => { throw new TypeError('bad'); }).toThrow(TypeError); });`,
        `});`
      ].join('\n'),
      'utf8'
    );

    // Passing command (exit 0) MUST fail RED recording
    await expect(
      recordRedReceipt(dir, 'add-trim', {
        testCommand: `"${process.execPath}" -e "console.log('ok')"`
      })
    ).rejects.toThrow(SpecRuleError);

    // Real assertion failure -> records STRONG RED receipt
    const receipt = await recordRedReceipt(dir, 'add-trim', {
      testCommand: `"${process.execPath}" -e "console.error('AssertionError: expected 1 to be 2'); process.exit(1)"`
    });
    expect(receipt.quality).toBe('strong');
    expect(receipt.testFiles[0]?.relPath).toBe('tests/trim.test.ts');
    expect(receipt.testFiles[0]?.blocks).toHaveLength(2);

    // Comment-only edit to production file MUST NOT satisfy prodChanged!
    fs.appendFileSync(path.join(dir, 'src', 'csv.ts'), '// just a comment\n', 'utf8');
    const commentOnly = verifyRedReceiptAtGreen(dir, 'add-trim');
    expect(commentOnly.valid).toBe(false);
    expect(commentOnly.prodChanged).toBe(false);

    // Real production code edit + unmodified test file -> VALID!
    fs.writeFileSync(
      path.join(dir, 'src', 'trim.ts'),
      'export function safeTrim(v: string): string { return v.trim(); }\n',
      'utf8'
    );
    const validExact = verifyRedReceiptAtGreen(dir, 'add-trim');
    expect(validExact.valid).toBe(true);
    expect(validExact.prodChanged).toBe(true);

    // Appending an extra boundary test while keeping RED blocks verbatim -> STILL VALID!
    fs.writeFileSync(
      path.join(dir, 'tests', 'trim.test.ts'),
      [
        `import { describe, it, expect } from 'vitest';`,
        `describe('trim', () => {`,
        `  it('[S1] trims string', () => { expect(' a ').toBe('a'); });`,
        `  it('[S2] rejects non-string', () => { expect(() => { throw new TypeError('bad'); }).toThrow(TypeError); });`,
        `  it('[S3] handles empty string', () => { expect('').toBe(''); });`,
        `});`
      ].join('\n'),
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(dir, 'add-trim').valid).toBe(true);

    // Weakening/modifying a RED test block -> INVALIDATED!
    fs.writeFileSync(
      path.join(dir, 'tests', 'trim.test.ts'),
      [
        `import { describe, it, expect } from 'vitest';`,
        `describe('trim', () => {`,
        `  it('[S1] trims string', () => { expect('a').toBe('a'); });`,
        `  it('[S2] rejects non-string', () => { expect(() => { throw new TypeError('bad'); }).toThrow(TypeError); });`,
        `});`
      ].join('\n'),
      'utf8'
    );
    const tampered = verifyRedReceiptAtGreen(dir, 'add-trim');
    expect(tampered.valid).toBe(false);
    expect(tampered.tamperedFiles).toContain('tests/trim.test.ts');
  });
});

describe('v0.5.0: Scenario Traceability (2A), Diff-to-Test X-Ray & Quick Micro-Spec Boundary Gate', () => {
  it('enforces quick micro spec.md, generic --notes rejection, one-time exit 2 boundary gate, and 2A scenario mapping', () => {
    const dir = createTempRepo();
    const created = createChange(dir, { id: 'fix-csv-delim', mode: 'quick', lang: 'en' });
    expect(fs.existsSync(path.join(created.changeDir, 'spec.md'))).toBe(true);

    // Edit parsing-boundary production file with a throw guard, WITHOUT adding negative tests yet
    fs.writeFileSync(
      path.join(dir, 'src', 'csv.ts'),
      [
        'export function parseCsv(s: string, delimiter = ","): string[][] {',
        '  if (delimiter.length !== 1 || delimiter === "\\"" || delimiter === "\\n" || delimiter === "\\r") {',
        '    throw new RangeError("Invalid delimiter");',
        '  }',
        '  return s ? [s.split(delimiter)] : [];',
        '}'
      ].join('\n'),
      'utf8'
    );

    const plan = computeReviewPlan(dir, 'fix-csv-delim');
    expect(plan.behaviorDomains).toContain('parsing-boundary');
    expect(plan.failureClassChecklist.some((c) => c.includes('invalid/illegal delimiter'))).toBe(true);

    // 1. Short manual --notes (<10 chars) rejected with exit 1
    const genericNotes = runCli(['verify', 'fix-csv-delim', '--trust', '--close', '--notes', 'done'], dir);
    expect(genericNotes.status).toBe(1);
    expect(genericNotes.stderr).toContain('QUICK_BOUNDARY_CHECK_REQUIRED');

    // 2. First --close with placeholder Invariant & unmapped [S1]/[S2] -> lists ALL gaps in 1 shot (EXIT 2)!
    const firstClose = runCli(
      ['verify', 'fix-csv-delim', '--trust', '--close', '--notes', 'Fixed CSV delimiter handling and verified'],
      dir
    );
    expect(firstClose.status).toBe(2);
    expect(firstClose.stderr).toContain('QUICK_BOUNDARY_CHECK_REQUIRED');
    expect(firstClose.stderr).toContain('Invariant');
    expect(firstClose.stderr).toContain('invalid/illegal delimiter');

    // 3. Fill concrete Invariant + add [S1] and [S2] negative tests -> PASS cleanly and archive!
    fs.writeFileSync(
      path.join(created.changeDir, 'spec.md'),
      `# Quick Micro-Spec: Fix CSV Delimiter\n\n#### Scenario [S1]: Standard CSV parsing\n- **WHEN** valid CSV\n- **THEN** parses rows\n\n#### Scenario [S2]: Invalid delimiter rejected\n- **WHEN** quote or newline delimiter\n- **THEN** throws RangeError\n\n### Invariant: Delimiter MUST be a single char and NEVER quote, LF, or CR\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'csv.test.ts'),
      [
        `import { describe, it, expect } from 'vitest';`,
        `import { parseCsv } from '../src/csv.js';`,
        `describe('csv', () => {`,
        `  it('[S1] parses basic row', () => { expect(parseCsv('a,b')).toEqual([['a', 'b']]); });`,
        `  // @spec S2`,
        `  it('rejects quote and newline delimiters', () => { expect(() => parseCsv('a', '"')).toThrow(RangeError); });`,
        `});`
      ].join('\n'),
      'utf8'
    );

    const trace = scanScenarioTraceability(dir, 'fix-csv-delim');
    expect(trace.explicitIds).toEqual(['S1', 'S2']);
    expect(trace.unmappedIds).toEqual([]);
    expect(trace.hasNegativeScenario).toBe(true);

    const diffAudit = computeDiffToTestAudit(dir);
    expect(diffAudit.referencedExports).toContain('parseCsv');
    expect(diffAudit.addedThrowOrGuardLines).toBeGreaterThanOrEqual(1);
    expect(diffAudit.addedNegativeAssertions).toBeGreaterThanOrEqual(1);

    const secondClose = runCli(
      ['verify', 'fix-csv-delim', '--trust', '--close', '--notes', 'Verified [S1] parsing and [S2] invalid delimiters (quote, LF, CR)'],
      dir
    );
    expect(secondClose.status).toBe(0);
    expect(secondClose.stdout).toContain('archived quick change');

    // Verify full-mode validate emits MISSING_NEGATIVE_SCENARIO warning on happy-only delta specs
    const fullChg = createChange(dir, { id: 'happy-only', mode: 'full', capability: 'demo', lang: 'en' });
    fs.writeFileSync(
      path.join(fullChg.changeDir, 'specs', 'demo', 'spec.md'),
      `## ADDED Requirements\n\n### Requirement: Happy Demo\nWorks.\n\n#### Scenario [S1]: Normal case\n- **WHEN** ok\n- **THEN** ok\n`,
      'utf8'
    );
    fs.writeFileSync(path.join(fullChg.changeDir, 'tasks.md'), '- [x] 1.1 done\n', 'utf8');
    const val = validateChange(dir, 'happy-only', { strict: true });
    expect(val.issues.some((i) => i.code === 'MISSING_NEGATIVE_SCENARIO')).toBe(true);
  });
});

describe('v0.5.0: Executable Living-Spec Contracts (2A) & CLI First-Class `specrule probe`', () => {
  it('binds contractTests on archive, blocks CONTRACT_TEST_SHRINK, and enforces strict `specrule probe` receipts + --promote', async () => {
    const dir = createTempRepo();

    // 1. Archive a capability and confirm contractTests baseline is indexed into spec-index.json
    const c1 = createChange(dir, { id: 'init-csv-spec', mode: 'full', capability: 'csv-core', lang: 'en' });
    fs.writeFileSync(
      path.join(c1.changeDir, 'specs', 'csv-core', 'spec.md'),
      [
        '## ADDED Requirements',
        '',
        '### Requirement: CSV Parsing',
        'Must parse RFC 4180 CSV cleanly.',
        '',
        '#### Scenario [S1]: Standard row',
        '- **WHEN** `"a,b"`',
        '- **THEN** `[["a","b"]]`',
        '',
        '#### Scenario [S2]: Invalid delimiter rejected',
        '- **WHEN** quote delimiter passed',
        '- **THEN** throws `RangeError`',
        '',
        '### Invariant: CSV delimiter MUST never be a quote or newline character'
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(path.join(c1.changeDir, 'tasks.md'), '- [x] 1.1 csv\n', 'utf8');
    fs.appendFileSync(path.join(dir, 'src', 'csv.ts'), '\nexport const CSV_V = 2;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'csv.test.ts'),
      [
        `import { describe, it, expect } from 'vitest';`,
        `describe('csv', () => {`,
        `  it('[S1] basic', () => { expect(1).toBe(1); });`,
        `  it('[S2] error', () => { expect(() => { throw new RangeError(); }).toThrow(); });`,
        `});`
      ].join('\n'),
      'utf8'
    );
    await verifyChange(dir, 'init-csv-spec');
    recordChangeReview(dir, 'init-csv-spec', { stage1: 'pass', stage2: 'pass', notes: 'clean' });
    archiveChange(dir, 'init-csv-spec');

    const idx = loadSpecIndex(dir);
    expect(idx.capabilities['csv-core']?.contractTests?.[0]).toEqual({
      file: 'tests/csv.test.ts',
      baselineTestCount: 2,
      counterVersion: 2
    });
    expect(idx.capabilities['csv-core']?.invariants[0]).toContain('CSV delimiter MUST never');

    // Proactive invariant banner surfaces the invariant verbatim
    const banner = renderTopInvariantsBanner(dir, ['src/csv.ts'], 'en');
    expect(banner.join('\n')).toContain('CSV delimiter MUST never');

    // Shrinking bound contract test file triggers CONTRACT_TEST_SHRINK!
    fs.writeFileSync(
      path.join(dir, 'tests', 'csv.test.ts'),
      `import { describe, it, expect } from 'vitest';\ndescribe('csv', () => { it('only one left', () => { expect(1).toBe(1); }); });\n`,
      'utf8'
    );
    const shrinkCheck = checkLivingContractIntegrity(dir, ['src/csv.ts']);
    expect(shrinkCheck.ok).toBe(false);
    expect(shrinkCheck.violations[0]?.code).toBe('CONTRACT_TEST_SHRINK');

    // Restore bound contract tests & commit
    fs.writeFileSync(
      path.join(dir, 'tests', 'csv.test.ts'),
      `import { describe, it, expect } from 'vitest';\ndescribe('csv', () => { it('[S1] a', () => { expect(1).toBe(1); }); it('[S2] b', () => { expect(2).toBe(2); }); });\n`,
      'utf8'
    );
    execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'csv spec archived'], { cwd: dir, stdio: 'ignore' });

    // 2. Strict auth change -> review MUST fail closed with PROBE_EVIDENCE_REQUIRED until `specrule probe` passes!
    const authChg = createChange(dir, { id: 'add-auth-guard', mode: 'full', capability: 'auth', lang: 'en' });
    fs.writeFileSync(
      path.join(authChg.changeDir, 'specs', 'auth', 'spec.md'),
      `## ADDED Requirements\n\n### Requirement: Auth Check\nBlocks invalid tokens.\n\n#### Scenario [S1]: Valid token\n- **WHEN** valid\n- **THEN** ok\n\n#### Scenario [S2]: Invalid token rejected\n- **WHEN** forged\n- **THEN** throws Error\n`,
      'utf8'
    );
    fs.writeFileSync(path.join(authChg.changeDir, 'tasks.md'), '- [x] 1.1 auth\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'guard.mjs'),
      'export function verifyToken(t) { if (t !== "secret") throw new Error("FORBIDDEN"); return true; }\n',
      'utf8'
    );
    await verifyChange(dir, 'add-auth-guard');

    expect(() =>
      recordChangeReview(dir, 'add-auth-guard', {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'strict',
        reviewer: 'subagent',
        notes: 'attempted strict pass without probe'
      })
    ).toThrow(/PROBE_EVIDENCE_REQUIRED/);

    // Static anti-empty audit rejects probe importing tests/
    const probesDir = path.join(authChg.changeDir, '.probes');
    fs.mkdirSync(probesDir, { recursive: true });
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_bad.test.mjs'),
      `import { x } from '../../../../tests/csv.test.ts';\nit('a', () => expect(1).toBe(1));\nit('b', () => expect(2).toBe(2));\n`,
      'utf8'
    );
    await expect(runChangeProbes(dir, 'add-auth-guard')).rejects.toThrow(/PROBE_INVALID/);

    // Real isolated probe using node:test citing declared [S1]/[S2] tags passes & unlocks strict review!
    fs.rmSync(path.join(probesDir, '__sr_probe_bad.test.mjs'));
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_auth.test.mjs'),
      [
        `import { test } from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { verifyToken } from '../../../../src/auth/guard.mjs';`,
        `test('[S1] accepts valid secret token', () => { assert.equal(verifyToken('secret'), true); });`,
        `test('[S2] rejects forged cross-tenant token', () => { assert.throws(() => verifyToken('forged'), /FORBIDDEN/); });`
      ].join('\n'),
      'utf8'
    );

    const probeRes = await runChangeProbes(dir, 'add-auth-guard');
    expect(probeRes.passed).toBe(true);
    expect(probeRes.receipt.caseCount).toBe(2);
    expect(probeRes.receipt.assertionCount).toBeGreaterThanOrEqual(2);
    expect(fs.existsSync(probeRes.receiptPath)).toBe(true);

    // Now strict review succeeds cleanly!
    const rev = recordChangeReview(dir, 'add-auth-guard', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'strict',
      reviewer: 'subagent',
      notes: 'Blind probes verified auth guard'
    });
    expect(rev.review.stage2).toBe('pass');

    // Promote probe into tests/ and verify relative import rewrite (`../../../../src/` -> `../src/`)
    const promoted = promoteChangeProbes(dir, 'add-auth-guard');
    expect(promoted.promotedFiles).toHaveLength(1);
    const promotedText = fs.readFileSync(path.join(dir, promoted.promotedFiles[0]!.to), 'utf8');
    expect(promotedText).toContain(`'../src/auth/guard.mjs'`);
  });
});
