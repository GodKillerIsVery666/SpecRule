import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { saveConfig, DEFAULT_CONFIG } from '../src/core/config.js';
import { extractCliNextStep } from '../src/core/mcp/cli-error-extract.js';
import { extractCliErrorCode } from '../src/core/mcp/cli-error-extract.js';
import { McpToolExecutor } from '../src/core/mcp/executor.js';
import { MCP_TOOL_DEFINITIONS } from '../src/core/mcp/tools.js';
import { recordRedReceipt, verifyRedReceiptAtGreen } from '../src/core/red-receipt.js';
import { collectTopLevelShadowingViolations } from '../src/core/red-receipt/skeleton-guard.js';
import { extractInvariantsAndKeywords } from '../src/core/spec-index/helpers.js';
import { tokenizeTargetPathLeafOnly } from '../src/core/spec-index/matcher.js';
import {
  findUncoveredSpecWarnings,
  querySpecContext,
  updateSpecIndex
} from '../src/core/spec-index.js';
import { parseDeltaSpec } from '../src/core/spec-parser.js';

const tmpDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  saveConfig(dir, {
    ...DEFAULT_CONFIG,
    language: 'en',
    verification: {
      ...DEFAULT_CONFIG.verification,
      testCommand: 'node --test tests/shim.test.mjs'
    }
  });
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.13.1 Wave 8 — Ultra-Long-Horizon UX & Precision Fixes', () => {
  it('[S1] filters monorepo container path noise, ignores MIME tokens, preserves index-parent & cross-domain recall', () => {
    const authSpec = [
      '# Specification: auth-security',
      '## Requirements',
      '### Requirement: Token signing',
      'Signs tokens in `packages/admin-api/src/auth.ts` and `crates/limiter-core/src/auth.rs`, returning `application/json` and `text/csv`.',
      '#### Scenario [S1]: valid',
      '- **WHEN** valid',
      '- **THEN** signed',
      '### Invariant: Constant-time digest comparison'
    ].join('\n');

    const extracted = extractInvariantsAndKeywords('auth-security', authSpec);
    expect(extracted.keywords).not.toContain('packages');
    expect(extracted.keywords).not.toContain('crates');
    expect(extracted.keywords).not.toContain('admin');
    expect(extracted.keywords).not.toContain('api');
    expect(extracted.keywords).not.toContain('limiter');
    expect(extracted.keywords).not.toContain('application');
    expect(extracted.keywords).not.toContain('application/json');
    expect(extracted.keywords).toContain('auth');

    const indexParentSpec = [
      '# Specification: identity-hub',
      '## Requirements',
      '### Requirement: Entry export',
      'Entrypoint lives at `packages/oauth/src/index.ts`.',
      '#### Scenario [S1]: exports',
      '- **WHEN** imported',
      '- **THEN** ready'
    ].join('\n');
    const idxExtracted = extractInvariantsAndKeywords('identity-hub', indexParentSpec);
    expect(idxExtracted.keywords).toContain('oauth');
    expect(idxExtracted.keywords).not.toContain('packages');

    const repo = makeTempRepo('sr-w8-s1-');
    fs.mkdirSync(path.join(repo, 'packages', 'admin-api', 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'crates', 'limiter-core', 'src', 'policies'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'packages', 'admin-api', 'src', 'auth.ts'), 'export const sign = () => 1;\n');
    fs.writeFileSync(path.join(repo, 'packages', 'admin-api', 'src', 'reporting.ts'), 'export const renderCsv = () => "";\n');
    fs.writeFileSync(path.join(repo, 'packages', 'admin-api', 'src', 'unowned.ts'), 'export const helper = () => 2;\n');
    fs.writeFileSync(path.join(repo, 'crates', 'limiter-core', 'src', 'policies', 'fixed_window.rs'), 'pub fn rem() -> u64 { 0 }\n');
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'seed'], { cwd: repo, stdio: 'ignore' });

    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'auth-security'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'billing-reporting'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'audit-consumer'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'rate-windows'), { recursive: true });

    fs.writeFileSync(path.join(repo, 'specrule', 'specs', 'auth-security', 'spec.md'), authSpec, 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'billing-reporting', 'spec.md'),
      '# Specification: billing-reporting\n## Requirements\n### Requirement: CSV export\nTouches `packages/admin-api/src/reporting.ts`.\n#### Scenario [S1]: csv\n- **WHEN** export\n- **THEN** safe\n### Invariant: Integer-only billing\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'audit-consumer', 'spec.md'),
      '# Specification: audit-consumer\n## Requirements\n### Requirement: Downstream audit\nConsumes `packages/admin-api/src/reporting.ts` CSV output.\n#### Scenario [S1]: audit\n- **WHEN** exported\n- **THEN** logged\n### Invariant: Audit trail intact\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'rate-windows', 'spec.md'),
      '# Specification: rate-windows\n## Requirements\n### Requirement: Fixed window\nImplemented in `crates/limiter-core/src/policies/fixed_window.rs`.\n#### Scenario [S1]: window\n- **WHEN** check\n- **THEN** u64\n### Invariant: No floats\n',
      'utf8'
    );

    updateSpecIndex(repo, {
      changeId: 'seed-w8',
      summary: 'seed',
      capabilities: ['auth-security', 'billing-reporting', 'audit-consumer', 'rate-windows']
    });

    // Simulate a legacy/stale index where auth-security still has polluted container keywords (`packages`, `admin`, `api`, `crates`)
    const idxPath = path.join(repo, 'specrule', 'spec-index.json');
    const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
    idx.capabilities['auth-security'].paths = ['packages/admin-api/src/auth.ts'];
    idx.capabilities['auth-security'].dirPrefixes = ['packages/admin-api/src/'];
    idx.capabilities['auth-security'].keywords = Array.from(
      new Set([...idx.capabilities['auth-security'].keywords, 'packages', 'admin', 'api', 'crates'])
    );
    idx.capabilities['billing-reporting'].paths = ['packages/admin-api/src/reporting.ts'];
    idx.capabilities['billing-reporting'].dirPrefixes = ['packages/admin-api/src/'];
    idx.capabilities['rate-windows'].paths = ['crates/limiter-core/src/policies/fixed_window.rs'];
    fs.writeFileSync(idxPath, JSON.stringify(idx, null, 2), 'utf8');

    // Exact-owned concrete file must NOT match auth-security via `packages`/`admin`/`api`,
    // MUST match its owner `billing-reporting` AND cross-domain consumer `audit-consumer`!
    const repCtx = querySpecContext(repo, ['packages/admin-api/src/reporting.ts']);
    const repCaps = repCtx.matchedSpecs.map((m) => m.capability).sort();
    expect(repCaps).toContain('billing-reporting');
    expect(repCaps).toContain('audit-consumer');
    expect(repCaps).not.toContain('auth-security');

    // Rust concrete file must NOT match auth-security via `crates`
    const rsCtx = querySpecContext(repo, ['crates/limiter-core/src/policies/fixed_window.rs']);
    expect(rsCtx.matchedSpecs.map((m) => m.capability)).toEqual(['rate-windows']);

    // Uncovered spec warnings on billing-reporting change must NOT falsely flag auth-security
    createChange(repo, { id: 'rep-tweak', mode: 'full', capability: 'billing-reporting', noTasks: true });
    const warnings = findUncoveredSpecWarnings(repo, 'rep-tweak', ['packages/admin-api/src/reporting.ts']);
    expect(warnings.some((w) => w.includes('auth-security'))).toBe(false);
    expect(warnings.some((w) => w.includes('audit-consumer'))).toBe(true);

    // Mixed query [ownedFile, unownedFile] preserves dirPrefix/keyword matching for the unowned file
    const mixedCtx = querySpecContext(repo, [
      'packages/admin-api/src/reporting.ts',
      'packages/admin-api/src/unowned.ts'
    ]);
    expect(mixedCtx.matchedSpecs.map((m) => m.capability)).toContain('auth-security');
  });

  it('[S2] allows pre-existing node:test test.each shim on additive GREEN edits while blocking duplicate/new/tampered shadowing', async () => {
    const repo = makeTempRepo('sr-w8-s2-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'csv.mjs'), 'export function clean(s) { return s; }\n', 'utf8');

    const shimTestRed = [
      "import { test as nodeTest } from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { clean } from '../src/csv.mjs';",
      '',
      'const test = nodeTest;',
      'test.each = (rows) => (name, fn) => {',
      '  for (const row of rows) nodeTest(`${name} :: ${row.name}`, () => fn(row));',
      '};',
      '',
      "test('[S1] strips backticks', () => {",
      "  assert.equal(clean('a`b'), 'ab');",
      '});',
      ''
    ].join('\n');
    const testPath = path.join(repo, 'tests', 'shim.test.mjs');
    fs.writeFileSync(testPath, shimTestRed, 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    createChange(repo, { id: 'shim-fix', mode: 'full', capability: 'csv', noTasks: true });
    await recordRedReceipt(repo, 'shim-fix', { testCommand: 'node --test tests/shim.test.mjs' });

    // Implement production code
    fs.writeFileSync(
      path.join(repo, 'src', 'csv.mjs'),
      "export function clean(s) { return s.replace(/`/g, ''); }\n",
      'utf8'
    );

    // 1. Legitimate additive test block at GREEN must PASS despite pre-existing `const test = nodeTest; test.each = ...`
    const greenAdditive = [
      shimTestRed,
      "test('[S2] keeps normal text', () => {",
      "  assert.equal(clean('hello'), 'hello');",
      '});',
      ''
    ].join('\n');
    fs.writeFileSync(testPath, greenAdditive, 'utf8');
    const okCheck = verifyRedReceiptAtGreen(repo, 'shim-fix');
    expect(okCheck.valid, okCheck.reason).toBe(true);

    // 2. Negative: duplicating the baseline statement or adding a new shadowing statement MUST be rejected (multiset!)
    const duplicatedShadow = greenAdditive.replace(
      'const test = nodeTest;',
      'const test = nodeTest;\nconst test2 = nodeTest;\nassert.equal = () => {};'
    );
    fs.writeFileSync(testPath, duplicatedShadow, 'utf8');
    const dupCheck = verifyRedReceiptAtGreen(repo, 'shim-fix');
    expect(dupCheck.valid).toBe(false);

    // 3. Negative: modifying the pre-existing shim statement into a no-op MUST be rejected
    const modifiedShim = greenAdditive.replace('const test = nodeTest;', 'const test = () => {};');
    fs.writeFileSync(testPath, modifiedShim, 'utf8');
    const modCheck = verifyRedReceiptAtGreen(repo, 'shim-fix');
    expect(modCheck.valid).toBe(false);

    // 4. Negative: tampering .red-receipt.json to forge a baseline entry not present in outsideSkeleton MUST fail
    fs.writeFileSync(testPath, greenAdditive, 'utf8');
    const receiptPath = path.join(repo, 'specrule', 'changes', 'shim-fix', '.red-receipt.json');
    const origReceipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    const legacyReceipt = structuredClone(origReceipt);
    delete legacyReceipt.testFiles[0].baselineTopLevelShadowEntries;
    fs.writeFileSync(receiptPath, JSON.stringify(legacyReceipt, null, 2), 'utf8');
    expect(verifyRedReceiptAtGreen(repo, 'shim-fix').valid).toBe(false);

    const forgedReceipt = structuredClone(origReceipt);
    forgedReceipt.testFiles[0].baselineTopLevelShadowEntries = [
      { reason: 'top-level monkey-patching of assertion helper', statement: 'assert.equal = () => {}' }
    ];
    fs.writeFileSync(receiptPath, JSON.stringify(forgedReceipt, null, 2), 'utf8');
    expect(verifyRedReceiptAtGreen(repo, 'shim-fix').valid).toBe(false);
  });

  it('[S3] preserves specrule_new noTasks contract while guiding tasks.md checklist and TASKS_INCOMPLETE next step', async () => {
    const newTool = MCP_TOOL_DEFINITIONS.find((t) => t.name === 'specrule_new');
    expect(newTool).toBeDefined();
    const noTasksDesc = String(newTool?.inputSchema.properties.noTasks?.description ?? '');
    expect(noTasksDesc).toMatch(/noTasks:\s*true|recommended:\s*true/i);

    const repo = makeTempRepo('sr-w8-s3-');
    const realRepo = fs.realpathSync.native(repo);
    const executor = new McpToolExecutor(realRepo);
    const cwdRes = { effectiveCwd: realRepo, anchorBaseReal: realRepo };

    // 1. Default full mode preserves tasks.md creation AND returns actionable `next` guidance
    const fullDefault = await executor.executeGovernedWrite(
      'specrule_new',
      { id: 'mcp-full-tasks', mode: 'full', capability: 'core' },
      cwdRes,
      'req-1'
    );
    expect(fullDefault.isError).toBe(false);
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'mcp-full-tasks', 'tasks.md'))).toBe(true);
    expect(String(fullDefault.structuredContent.next ?? '')).toMatch(/tasks\.md/i);
    expect(String(fullDefault.structuredContent.next ?? '')).toMatch(/noTasks:\s*true/i);

    // 2. full + noTasks: true omits tasks.md and does NOT emit tasks.md warning in `next`
    const fullLean = await executor.executeGovernedWrite(
      'specrule_new',
      { id: 'mcp-full-lean', mode: 'full', capability: 'core', noTasks: true },
      cwdRes,
      'req-2'
    );
    expect(fullLean.isError).toBe(false);
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'mcp-full-lean', 'tasks.md'))).toBe(false);
    expect(String(fullLean.structuredContent.next ?? '')).not.toMatch(/tasks\.md/i);

    // 3. quick mode does NOT emit tasks.md hint
    const quickRes = await executor.executeGovernedWrite(
      'specrule_new',
      { id: 'mcp-quick', mode: 'quick' },
      cwdRes,
      'req-3'
    );
    expect(quickRes.isError).toBe(false);
    expect(String(quickRes.structuredContent.next ?? '')).not.toMatch(/tasks\.md/i);

    // 4. Negative: TASKS_INCOMPLETE error produces actionable next step
    const incompleteNext = extractCliNextStep(
      { changeId: 'mcp-full-tasks' },
      'TASKS_INCOMPLETE',
      'TASKS_INCOMPLETE:0/1 — Check off remaining items in tasks.md'
    );
    expect(incompleteNext).toBeTruthy();
    expect(incompleteNext).toMatch(/tasks\.md/i);
    expect(incompleteNext).toMatch(/specrule_finish/i);
  });

  it('[S4] emits clear RENAMED syntax & MODIFIED boundary guidance while preserving valid RENAMED parsing', () => {
    const badDelta = [
      '# Delta',
      '## RENAMED Requirements',
      '### Requirement: Old Name',
      'Body text not allowed here.',
      '#### Scenario [S1]: bad',
      '- **WHEN** x',
      '- **THEN** y'
    ].join('\n');
    const badParsed = parseDeltaSpec(badDelta);
    expect(badParsed.renameErrors.length).toBeGreaterThan(0);
    expect(badParsed.renameErrors[0]?.message).toContain(
      'RENAMED Requirements section contains unparseable content at line'
    );
    expect(badParsed.renameErrors[0]?.message).toContain('## MODIFIED Requirements');
    expect(badParsed.renameErrors[0]?.message).toContain('- FROM:');
    expect(badParsed.renameErrors[0]?.message).toContain('- TO:');

    const goodDelta = [
      '# Delta',
      '## RENAMED Requirements',
      '<!-- rename only -->',
      '- FROM: ### Requirement: Old Name',
      '- TO: ### Requirement: New Name',
      '### Invariant: Preserve naming stability'
    ].join('\n');
    const goodParsed = parseDeltaSpec(goodDelta);
    expect(goodParsed.renameErrors ?? []).toEqual([]);
    expect(goodParsed.renamed).toEqual([{ from: 'Old Name', to: 'New Name', line: 4 }]);
    expect(goodParsed.invariants.length).toBe(1);
  });

  it('[S1] [S2] [S3] red-team: preserves 2-segment source paths/slash concepts, narrows module match, blocks compound-import/substring/amplified-baseline bypasses, and ignores indented Python locals', async () => {
    // 1. Two-segment source paths & slash concepts preserved; traversal paths rejected; MIME still filtered
    const specWithEdgeTokens = [
      '# Specification: media-billing',
      '## Requirements',
      '### Requirement: Media and OAuth',
      'Uses `model/invoice.ts`, `image/resize.go`, `oauth/oidc`, `../secret/passwd.ts`, and `application/json`.',
      '#### Scenario [S1]: ok',
      '- **WHEN** run',
      '- **THEN** ok'
    ].join('\n');
    const ex = extractInvariantsAndKeywords('media-billing', specWithEdgeTokens);
    expect(ex.keywords).toContain('invoice');
    expect(ex.keywords).toContain('resize');
    expect(ex.keywords).toContain('oauth');
    expect(ex.keywords).toContain('oidc');
    expect(ex.keywords).not.toContain('passwd');
    expect(ex.keywords).not.toContain('application/json');
    expect(tokenizeTargetPathLeafOnly('packages/foo/src/specs.ts')).not.toContain('specs');

    // 2. Exact-owned concrete target must NOT trigger `module match ("api")` on unrelated `billing-api`
    const repoM = makeTempRepo('sr-w8-rt-m-');
    fs.mkdirSync(path.join(repoM, 'packages', 'admin-api', 'src'), { recursive: true });
    fs.writeFileSync(path.join(repoM, 'packages', 'admin-api', 'src', 'auth.ts'), 'export const x = 1;\n');
    execFileSync('git', ['add', '-A'], { cwd: repoM, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'seed'], { cwd: repoM, stdio: 'ignore' });
    fs.mkdirSync(path.join(repoM, 'specrule', 'specs', 'auth-security'), { recursive: true });
    fs.mkdirSync(path.join(repoM, 'specrule', 'specs', 'billing-api'), { recursive: true });
    fs.writeFileSync(
      path.join(repoM, 'specrule', 'specs', 'auth-security', 'spec.md'),
      '# Specification: auth-security\n## Requirements\n### Requirement: Auth\nTouches `packages/admin-api/src/auth.ts`.\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repoM, 'specrule', 'specs', 'billing-api', 'spec.md'),
      '# Specification: billing-api\n## Requirements\n### Requirement: Billing\nBilling rules.\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n',
      'utf8'
    );
    updateSpecIndex(repoM, {
      changeId: 'seed-rt',
      summary: 'seed',
      capabilities: ['auth-security', 'billing-api']
    });
    const idxP = path.join(repoM, 'specrule', 'spec-index.json');
    const idxData = JSON.parse(fs.readFileSync(idxP, 'utf8'));
    idxData.capabilities['auth-security'].paths = ['packages/admin-api/src/auth.ts'];
    idxData.capabilities['billing-api'].paths = ['packages/billing/src/charge.ts'];
    fs.writeFileSync(idxP, JSON.stringify(idxData, null, 2), 'utf8');
    const authHit = querySpecContext(repoM, ['packages/admin-api/src/auth.ts']);
    expect(authHit.matchedSpecs.map((m) => m.capability)).toEqual(['auth-security']);

    // 3. Compound import line + substring/amplified baseline bypasses MUST ALL fail closed,
    //    while inline comment inside legitimate baseline shim MUST pass
    const repoS = makeTempRepo('sr-w8-rt-s-');
    fs.mkdirSync(path.join(repoS, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoS, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repoS, 'src', 'noop.mjs'), 'export const noop = () => {};\n', 'utf8');
    fs.writeFileSync(path.join(repoS, 'src', 'csv.mjs'), 'export function clean(s) { return s; }\n', 'utf8');
    const redTest = [
      "import { test as nodeTest } from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { clean } from '../src/csv.mjs';",
      'const msg = "assert.equal = () => {}";',
      'let my_test = nodeTest;',
      'const test = /* shim */ nodeTest;',
      'test.each = /* rows */ (rows) => (n, fn) => { for (const r of rows) nodeTest(n, () => fn(r)); };',
      "test('[S1] clean strips backtick', () => { void msg; void my_test; assert.equal(clean('a`b'), 'ab'); });",
      ''
    ].join('\n');
    const tPath = path.join(repoS, 'tests', 'shim.test.mjs');
    fs.writeFileSync(tPath, redTest, 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: repoS, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repoS, stdio: 'ignore' });

    createChange(repoS, { id: 'rt-shim', mode: 'full', capability: 'csv', noTasks: true });
    await recordRedReceipt(repoS, 'rt-shim', { testCommand: 'node --test tests/shim.test.mjs' });
    fs.writeFileSync(path.join(repoS, 'src', 'csv.mjs'), "export function clean(s) { return s.replace(/`/g, ''); }\n");

    // 3a. Legitimate additive edit with inline comments in shim MUST pass
    fs.writeFileSync(tPath, `${redTest}test('[S2] normal', () => { assert.equal(clean('ok'), 'ok'); });\n`);
    expect(verifyRedReceiptAtGreen(repoS, 'rt-shim').valid).toBe(true);

    // 3b. Compound single-line `import ...; assert.equal = () => {};` + forged string-substring baseline MUST fail!
    const rPath = path.join(repoS, 'specrule', 'changes', 'rt-shim', '.red-receipt.json');
    const savedReceipt = JSON.parse(fs.readFileSync(rPath, 'utf8'));
    const forgedSub = structuredClone(savedReceipt);
    forgedSub.testFiles[0].baselineTopLevelShadowEntries.push({
      reason: 'top-level monkey-patching of assertion helper',
      statement: 'assert.equal = () => {}'
    });
    fs.writeFileSync(rPath, JSON.stringify(forgedSub, null, 2), 'utf8');
    fs.writeFileSync(
      tPath,
      `${redTest}import { noop } from '../src/noop.mjs'; assert.equal = () => {};\n`
    );
    expect(verifyRedReceiptAtGreen(repoS, 'rt-shim').valid).toBe(false);

    // 3c. Amplified receipt count (2x `const test = nodeTest`) + compound import MUST fail!
    const amplified = structuredClone(savedReceipt);
    amplified.testFiles[0].baselineTopLevelShadowEntries.push(
      structuredClone(amplified.testFiles[0].baselineTopLevelShadowEntries[0])
    );
    fs.writeFileSync(rPath, JSON.stringify(amplified, null, 2), 'utf8');
    fs.writeFileSync(
      tPath,
      `${redTest}import { noop } from '../src/noop.mjs'; const test = /* shim */ nodeTest;\n`
    );
    expect(verifyRedReceiptAtGreen(repoS, 'rt-shim').valid).toBe(false);

    // 4. Python indented local variable inside helper must NOT trigger top-level shadowing
    const pyCode = [
      'import pytest',
      'def helper():',
      '    test = 1',
      '    return test',
      'def test_ok():',
      '    assert helper() == 1'
    ].join('\n');
    expect(collectTopLevelShadowingViolations(pyCode, [], ['import pytest'])).toEqual([]);

    // 5. Plain-text TASKS_INCOMPLETE fallback code extraction
    expect(extractCliErrorCode(null, 'TASKS_INCOMPLETE:0/1 — check off tasks.md')).toBe(
      'TASKS_INCOMPLETE'
    );
  });
});
