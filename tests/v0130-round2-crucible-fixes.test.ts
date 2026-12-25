import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHostConfigSnippet } from '../src/commands/mcp.js';
import {
  extractCliErrorCode,
  extractCliErrorMessage,
  extractCliNextStep
} from '../src/core/mcp/cli-error-extract.js';
import { McpToolExecutor } from '../src/core/mcp/executor.js';
import { resolveAuthorizedCwd } from '../src/core/mcp/security.js';
import { collectActiveGuardrailSummaries } from '../src/core/spec-guardrails.js';
import { extractInvariantsFromMarkdown } from '../src/core/traceability/spec-tags.js';
import {
  checkLivingContractIntegrity,
  findUncoveredSpecWarnings,
  querySpecContext,
  renderTopInvariantsBanner,
  updateSpecIndex
} from '../src/core/spec-index.js';

const CLI_BIN = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.local'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  return fs.realpathSync.native(dir);
}

function runCli(cwd: string, args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI_BIN, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: e.status ?? 1,
      stdout: String(e.stdout ?? ''),
      stderr: String(e.stderr ?? '')
    };
  }
}

function initBaseRepo(prefix: string, testCmd = 'node --test'): string {
  const dir = makeTempRepo(prefix);
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'r2-test', version: '1.0.0', type: 'module' }, null, 2) + '\n',
    'utf8'
  );
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'app.mjs'), 'export const add = (a, b) => a + b;\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'tests', 'app.test.mjs'),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "../src/app.mjs";\ntest("[S1] add", () => { assert.equal(add(1, 2), 3); });\n',
    'utf8'
  );
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });

  const init = runCli(dir, ['init', '--yes', '--tools', 'universal']);
  expect(init.status).toBe(0);

  const cfgPath = path.join(dir, 'specrule', 'config.yaml');
  let cfg = fs.readFileSync(cfgPath, 'utf8');
  if (/testCommand:/m.test(cfg)) {
    cfg = cfg.replace(/testCommand:.*$/m, `testCommand: "${testCmd}"`);
  } else {
    cfg += `\nverification:\n  testCommand: "${testCmd}"\n`;
  }
  fs.writeFileSync(cfgPath, cfg, 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'specrule init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.13.0 Round-2 Crucible Fixes (B5-BUG-01, B5-BUG-02, B6-UX-01, B4-UX-01)', () => {
  it('[S1] surfaces read-only org store scoped specrule-forbid in context & banner without false UNCOVERED_SPEC_REQUIREMENT', () => {
    const repo = initBaseRepo('r2-s1');
    const orgStoreRepo = makeTempRepo('r2-s1-org-store');
    const orgSpecFile = path.join(orgStoreRepo, 'specs', 'org-security', 'spec.md');
    fs.mkdirSync(path.dirname(orgSpecFile), { recursive: true });
    fs.writeFileSync(
      orgSpecFile,
      [
        '# org-security Specification',
        '',
        '## Invariants',
        '- Organization security policy bans dynamic code execution.',
        '<!-- specrule-forbid: /\\beval\\s*\\(/ in packages/** | Org policy forbids eval() in all packages -->',
        ''
      ].join('\n'),
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: orgStoreRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'org policy'], { cwd: orgStoreRepo, stdio: 'ignore' });

    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    fs.appendFileSync(
      cfgPath,
      `\nstores:\n  - name: org\n    path: "${orgStoreRepo.replace(/\\/g, '/')}"\n    subdir: specs\n`,
      'utf8'
    );
    const syncStore = runCli(repo, ['sync', '--stores']);
    expect(syncStore.status).toBe(0);

    const ctx = querySpecContext(repo, ['packages/alpha/src/index.mjs'], { lang: 'en' });
    expect(ctx.matchedSpecs.some((m) => m.capability === 'store:org/org-security')).toBe(true);
    const matched = ctx.matchedSpecs.find((m) => m.capability === 'store:org/org-security');
    expect(matched?.matchReason).toContain('guardrail scope');
    expect(ctx.renderedText).toContain('Org policy forbids eval()');
    expect(ctx.renderedText).toContain('Organization security policy bans dynamic code execution.');

    const banner = renderTopInvariantsBanner(repo, ['packages/alpha/src/index.mjs'], 'en', 8).join('\n');
    expect(banner).toContain('store:org/org-security');
    expect(banner).toContain('eval');

    const newRes = runCli(repo, ['new', 'alpha-change', '--mode', 'quick']);
    expect(newRes.status).toBe(0);
    const uncovered = findUncoveredSpecWarnings(repo, 'alpha-change', ['packages/alpha/src/index.mjs']);
    expect(uncovered.some((w) => w.includes('store:org/org-security'))).toBe(false);
  });

  it('[S2] surfaces global forbid on production targets while isolating non-production paths and empty-set legacy callers', () => {
    const repo = initBaseRepo('r2-s2');
    const secSpec = path.join(repo, 'specrule', 'specs', 'global-sec', 'spec.md');
    fs.mkdirSync(path.dirname(secSpec), { recursive: true });
    fs.writeFileSync(
      secSpec,
      [
        '# global-sec Specification',
        '',
        '## Invariants',
        '- Ban Function constructor globally.',
        '<!-- specrule-forbid: /\\bnew\\s+Function\\s*\\(/ | Global ban on Function constructor -->',
        '<!-- specrule-forbid: /\\bexecSync\\s*\\(/ in packages/** | Ban execSync in packages -->',
        ''
      ].join('\n'),
      'utf8'
    );

    // Legacy empty-set caller without targetPaths MUST still return [] (zero leakage)
    expect(collectActiveGuardrailSummaries(repo, new Set())).toEqual([]);

    // Non-production query (README.md) must NOT trigger global forbid or packages/** scoped forbid
    const docCtx = querySpecContext(repo, ['README.md'], { lang: 'en' });
    expect(docCtx.matchedSpecs).toHaveLength(0);
    expect(docCtx.renderedText).not.toContain('Global ban on Function constructor');
    expect(docCtx.renderedText).not.toContain('Ban execSync in packages');

    // Unrelated production path (apps/web/main.ts) gets global forbid alert ONLY, without polluting matchedSpecs
    const appCtx = querySpecContext(repo, ['apps/web/main.ts'], { lang: 'en' });
    expect(appCtx.matchedSpecs).toHaveLength(0);
    expect(appCtx.renderedText).toContain('Global ban on Function constructor');
    expect(appCtx.renderedText).not.toContain('Ban execSync in packages');

    // Banner on unmatched production path still surfaces global guardrail warning
    const appBanner = renderTopInvariantsBanner(repo, ['apps/web/main.ts'], 'en', 8).join('\n');
    expect(appBanner).toContain('Function');
  });

  it('[S3] MCP returns VERIFY_COMMAND_FAILED with sanitized outputTail and top-level next without scraping user test error tokens', async () => {
    const repo = initBaseRepo('r2-s3');
    // Trust testCommand via an initial RED run
    const newRes = runCli(repo, ['new', 'fail-cmd-demo', '--mode', 'quick']);
    expect(newRes.status).toBe(0);
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'fail-cmd-demo', 'spec.md'),
      [
        '# Quick Micro-Spec: Fail Cmd Demo',
        '- **Change ID**: `fail-cmd-demo` | **Goal**: Exercise failing command diagnostics.',
        '#### Scenario [S1]: Happy path',
        '- **WHEN** add is called',
        '- **THEN** returns sum',
        '#### Scenario [S2]: Reject invalid input',
        '- **WHEN** broken assertion runs',
        '- **THEN** fails loudly',
        ''
      ].join('\n'),
      'utf8'
    );
    // Trust config command first
    const trustSeed = runCli(repo, ['verify', 'fail-cmd-demo', '--trust']);
    expect(trustSeed.status).toBe(0);

    // Introduce a failing test whose error contains an uppercase token `ERR_USER_NOT_FOUND`
    fs.writeFileSync(
      path.join(repo, 'tests', 'app.test.mjs'),
      [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'test("[S1] fails with user token", () => {',
        '  throw new Error("USER_NOT_FOUND expected 42 got 999");',
        '});',
        'test("[S2] negative boundary", () => {',
        '  assert.throws(() => { throw new Error("BAD"); }, /BAD/);',
        '});',
        ''
      ].join('\n'),
      'utf8'
    );

    const executor = new McpToolExecutor(repo, CLI_BIN);
    const cwdRes = resolveAuthorizedCwd(repo, undefined);
    try {
      const res = await executor.executeGovernedWrite(
        'specrule_finish',
        { changeId: 'fail-cmd-demo' },
        cwdRes,
        'req-s3'
      );

      expect(res.isError).toBe(true);
      expect(res.structuredContent.code).toBe('VERIFY_COMMAND_FAILED');
      expect(String(res.structuredContent.message)).toContain('Test');
      expect(String(res.structuredContent.message)).toContain('exit 1');
      expect(String(res.structuredContent.message)).toContain('USER_NOT_FOUND expected 42 got 999');
      expect(typeof res.structuredContent.next).toBe('string');
      expect(String(res.structuredContent.next).length).toBeGreaterThan(10);
    } finally {
      executor.dispose();
    }
  });

  it('[S4] MCP returns SPEC_VALIDATION_FAILED and QUICK_ESCALATION_REQUIRED with explicit message and top-level next', async () => {
    const repo = initBaseRepo('r2-s4');
    // Part A: SPEC_VALIDATION_FAILED on invalid full change (empty proposal & missing scenarios)
    const badNew = runCli(repo, ['new', 'bad-spec-demo', '--mode', 'full', '--capability', 'demo', '--no-tasks']);
    expect(badNew.status).toBe(0);
    // Trust command once cleanly first via a quick check or directly test validation failure before trust
    const trustQuick = runCli(repo, ['new', 'esc-auth-demo', '--mode', 'quick']);
    expect(trustQuick.status).toBe(0);
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'esc-auth-demo', 'spec.md'),
      [
        '# Quick Micro-Spec: Auth Touch',
        '- **Change ID**: `esc-auth-demo` | **Goal**: Touch auth path to trigger quick escalation.',
        '#### Scenario [S1]: Validate session',
        '- **WHEN** valid token arrives',
        '- **THEN** returns true',
        '#### Scenario [S2]: Reject empty token',
        '- **WHEN** empty token arrives',
        '- **THEN** throws error',
        ''
      ].join('\n'),
      'utf8'
    );
    const trustRes = runCli(repo, ['verify', 'esc-auth-demo', '--trust']);
    expect(trustRes.status).toBe(0);

    // Corrupt bad-spec-demo spec so validation fails cleanly
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'bad-spec-demo', 'specs', 'demo', 'spec.md'),
      '# broken spec without requirements or scenarios\n',
      'utf8'
    );

    const executor = new McpToolExecutor(repo, CLI_BIN);
    const cwdRes = resolveAuthorizedCwd(repo, undefined);
    try {
      const valRes = await executor.executeGovernedWrite(
        'specrule_verify',
        { changeId: 'bad-spec-demo' },
        cwdRes,
        'req-s4-val'
      );
      expect(valRes.isError).toBe(true);
      expect(valRes.structuredContent.code).toBe('SPEC_VALIDATION_FAILED');
      expect(String(valRes.structuredContent.message)).toContain('SPEC_VALIDATION_FAILED');
      expect(String(valRes.structuredContent.message)).toMatch(/requirement|scenario|proposal/i);
      expect(typeof valRes.structuredContent.next).toBe('string');

      // Part B: QUICK_ESCALATION_REQUIRED when quick change modifies src/auth/session.mjs
      fs.mkdirSync(path.join(repo, 'src', 'auth'), { recursive: true });
      fs.writeFileSync(
        path.join(repo, 'src', 'auth', 'session.mjs'),
        'export function verify(t) { if (!t) throw new Error("EMPTY"); return true; }\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(repo, 'tests', 'app.test.mjs'),
        [
          'import test from "node:test";',
          'import assert from "node:assert/strict";',
          'import { verify } from "../src/auth/session.mjs";',
          'test("[S1] valid token", () => { assert.equal(verify("ok"), true); });',
          'test("[S2] empty token", () => { assert.throws(() => verify(""), /EMPTY/); });',
          ''
        ].join('\n'),
        'utf8'
      );

      const escRes = await executor.executeGovernedWrite(
        'specrule_finish',
        { changeId: 'esc-auth-demo' },
        cwdRes,
        'req-s4-esc'
      );

      expect(escRes.isError).toBe(true);
      expect(escRes.structuredContent.code).toBe('QUICK_ESCALATION_REQUIRED');
      expect(String(escRes.structuredContent.message)).toContain('esc-auth-demo');
      expect(String(escRes.structuredContent.message)).toContain('STRICT');
      expect(String(escRes.structuredContent.message)).toContain('proposal.md');
      expect(String(escRes.structuredContent.message)).not.toContain('gate stopped with exit code 4');
      expect(typeof escRes.structuredContent.next).toBe('string');
      expect(String(escRes.structuredContent.next)).toContain('esc-auth-demo');
      expect(String(escRes.structuredContent.next)).toContain('specrule probe esc-auth-demo');
    } finally {
      executor.dispose();
    }
  });

  it('[S5] print-config claude emits clean paths without doubled Windows backslashes while keeping shell quoting safe', () => {
    const base = makeTempRepo('r2-s5');
    const spacedRepo = path.join(base, '客户 仓库');
    fs.mkdirSync(spacedRepo, { recursive: true });
    execFileSync('git', ['init'], { cwd: spacedRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@specrule.local'], { cwd: spacedRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: spacedRepo, stdio: 'ignore' });
    fs.writeFileSync(path.join(spacedRepo, 'package.json'), '{"name":"s5","version":"1.0.0"}\n', 'utf8');
    const init = runCli(spacedRepo, ['init', '--yes', '--tools', 'universal']);
    expect(init.status).toBe(0);

    const out = runCli(spacedRepo, ['mcp', '--print-config', 'claude', '--read-only']);
    expect(out.status).toBe(0);
    expect(out.stdout).toContain('claude mcp add specrule -- ');
    expect(out.stdout).toContain('"--read-only"');
    expect(out.stdout).toContain('客户 仓库');
    expect(out.stdout).not.toContain('\\\\');
    if (process.platform === 'win32') {
      expect(out.stdout).toMatch(/"[A-Za-z]:\/[^"]*node(\.exe)?"/i);
    }
  });

  it('[S1] [S2] red-team: isolates non-production files inside scope, avoids local guardrail UNCOVERED/CONTRACT false positives, invalidates removed scopes, and respects maxLines<=0', () => {
    const repo = initBaseRepo('r2-rt-radar');
    const secSpec = path.join(repo, 'specrule', 'specs', 'local-sec', 'spec.md');
    fs.mkdirSync(path.dirname(secSpec), { recursive: true });
    fs.writeFileSync(
      secSpec,
      [
        '# local-sec Specification',
        '',
        '## Invariants',
        '- Local policy forbids eval in packages.',
        '<!-- specrule-forbid: /\\beval\\s*\\(/ in packages/** | Local policy forbids eval -->',
        '<!-- specrule-contracts: tests/app.test.mjs -->',
        ''
      ].join('\n'),
      'utf8'
    );
    updateSpecIndex(repo, {
      changeId: 'seed-local-sec',
      capabilities: ['local-sec'],
      summary: 'Seed local-sec guardrail scope'
    });

    // Non-production files inside packages/** MUST NOT match scoped guardrail or surface guardrail alert
    const readmeCtx = querySpecContext(repo, ['packages/alpha/README.md'], { lang: 'en' });
    expect(readmeCtx.matchedSpecs).toHaveLength(0);
    expect(readmeCtx.renderedText).not.toContain('Local policy forbids eval');

    const testCtx = querySpecContext(repo, ['packages/alpha/tests/unit.test.ts'], { lang: 'en' });
    expect(testCtx.matchedSpecs).toHaveLength(0);
    expect(testCtx.renderedText).not.toContain('Local policy forbids eval');

    // Local living spec matched solely via guardrail scope MUST NOT trigger false UNCOVERED or CONTRACT_TEST_SHRINK
    const newRes = runCli(repo, ['new', 'unrelated-pkg', '--mode', 'quick']);
    expect(newRes.status).toBe(0);
    const uncovered = findUncoveredSpecWarnings(repo, 'unrelated-pkg', ['packages/alpha/src/index.mjs']);
    expect(uncovered.some((w) => w.includes('local-sec'))).toBe(false);

    // Even if tests/app.test.mjs were deleted, touching unrelated packages/alpha/src/index.mjs must NOT blame local-sec contractTests via guardrail scope
    fs.rmSync(path.join(repo, 'tests', 'app.test.mjs'), { force: true });
    const integrity = checkLivingContractIntegrity(repo, ['packages/alpha/src/index.mjs'], {
      changeId: 'unrelated-pkg'
    });
    expect(integrity.violations.some((v) => v.capability === 'local-sec')).toBe(false);

    // maxLines <= 0 returns empty banner
    expect(renderTopInvariantsBanner(repo, ['packages/alpha/src/index.mjs'], 'en', 0)).toEqual([]);

    // Removing guardrail from spec.md immediately clears stale guardrailScopes from buildEffectiveEntries
    fs.writeFileSync(
      secSpec,
      '# local-sec Specification\n\n## Invariants\n- Guardrail removed.\n',
      'utf8'
    );
    const afterRemove = querySpecContext(repo, ['packages/alpha/src/index.mjs'], { lang: 'en' });
    expect(afterRemove.matchedSpecs.some((m) => m.capability === 'local-sec')).toBe(false);
    expect(afterRemove.renderedText).not.toContain('Local policy forbids eval');

    // Guardrail scope fallback must NOT shadow semantic capability match for CONTRACT_TEST_SHRINK
    const billingSpec = path.join(repo, 'specrule', 'specs', 'billing', 'spec.md');
    fs.mkdirSync(path.dirname(billingSpec), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'tests', 'billing.test.mjs'),
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("[S1] billing", () => { assert.equal(1, 1); });\n',
      'utf8'
    );
    fs.writeFileSync(
      billingSpec,
      [
        '# billing Specification',
        '',
        '## Invariants',
        '- Billing totals are exact cents.',
        '  - Indented sub-note must not inflate invariant count.',
        '```md',
        '- Fenced bullet must not be extracted.',
        '```',
        '### Invariant: Explicit heading invariant',
        '- Sub-bullet under heading must not duplicate.',
        '<!-- specrule-forbid: /\\beval\\s*\\(/ in packages/** | Ban eval -->',
        '<!-- specrule-contracts: tests/billing.test.mjs -->',
        ''
      ].join('\n'),
      'utf8'
    );
    const extractedInvs = extractInvariantsFromMarkdown(fs.readFileSync(billingSpec, 'utf8'));
    expect(extractedInvs).toEqual([
      'Billing totals are exact cents.',
      'Explicit heading invariant: Sub-bullet under heading must not duplicate.'
    ]);
    updateSpecIndex(repo, {
      changeId: 'seed-billing',
      capabilities: ['billing'],
      summary: 'Seed billing contract'
    });
    const billingCtx = querySpecContext(repo, ['packages/billing/calc.ts'], { lang: 'en' });
    const billingMatch = billingCtx.matchedSpecs.find((m) => m.capability === 'billing');
    expect(billingMatch?.matchReason).toContain('module match');
    fs.rmSync(path.join(repo, 'tests', 'billing.test.mjs'), { force: true });
    const billingIntegrity = checkLivingContractIntegrity(repo, ['packages/billing/calc.ts']);
    expect(billingIntegrity.violations.some((v) => v.capability === 'billing')).toBe(true);
  });

  it('[S3] [S4] [S5] red-team: sanitizes outputTail before slicing, classifies timeout/no-cmd/guardrail precedence, and tests cross-OS print-config escaping', () => {
    // Path & secret placed right across the -450 slice boundary + ANSI escapes + node:test stack frames
    const padTail = 'x'.repeat(380);
    const trickyTail =
      `prefix \x1b[31mERROR\x1b[0m /Users/alice/secret-project/src/auth.ts ` +
      `Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig ` +
      `ghp_1234567890abcdef1234567890abcdef1234\n` +
      `    at TestContext.<anonymous> (file:///C:/Users/alice/secret/test.mjs:10:5)\n` +
      `AssertionError: expected 1 to equal 2 ${padTail}`;
    const parsedFail = {
      allPassed: false,
      commands: [{ label: 'Test', passed: false, exitCode: 1, outputTail: trickyTail }]
    };
    expect(extractCliErrorCode(parsedFail, trickyTail)).toBe('VERIFY_COMMAND_FAILED');
    const msg = extractCliErrorMessage(parsedFail, 'VERIFY_COMMAND_FAILED', '', '', 1);
    expect(msg).not.toContain('alice');
    expect(msg).not.toContain('\x1b[');
    expect(msg).not.toContain('ghp_1234567890');
    expect(msg).not.toContain('eyJhbGciOi');
    expect(msg).toContain('AssertionError: expected 1 to equal 2');

    // Node 20/22 TAP reporter: failing test 1 appears BEFORE long passing test 2 + summary footer
    const tapTail =
      `TAP version 13\nnot ok 1 - [S1] fails\n  ---\n  error: 'TAP_ERR_42'\n  ...\n` +
      `ok 2 - [S2] passes\n${'# padding line '.repeat(45)}\n# tests 2\n# pass 1\n# fail 1\n`;
    const tapMsg = extractCliErrorMessage(
      { allPassed: false, commands: [{ label: 'Test', passed: false, exitCode: 1, outputTail: tapTail }] },
      'VERIFY_COMMAND_FAILED',
      '',
      '',
      1
    );
    expect(tapMsg).toContain('TAP_ERR_42');

    // Timeout & zero-command & explicit guardrail precedence
    expect(
      extractCliErrorCode(
        { allPassed: false, commands: [{ label: 'Test', passed: false, hangReason: 'idle_timeout' }] },
        ''
      )
    ).toBe('VERIFY_COMMAND_TIMEOUT');
    expect(extractCliErrorNext(extractCliNextStep({}, 'VERIFY_COMMAND_TIMEOUT'))).toContain('timeout');
    expect(extractCliErrorCode({ allPassed: false, noCommandsConfigured: true }, '')).toBe('NO_VERIFY_COMMANDS');
    expect(
      extractCliErrorCode(
        { allPassed: false, code: 'GUARDRAIL_VIOLATION', commands: [{ label: 'Test', passed: false }] },
        ''
      )
    ).toBe('GUARDRAIL_VIOLATION');

    // Cross-OS renderHostConfigSnippet unit verification (runs on Win/Linux/macOS CI identically)
    const winExt = renderHostConfigSnippet(
      'claude',
      '\\\\?\\C:\\Program Files\\nodejs\\node.exe',
      'F:\\ZcodeProject\\安装 测试\\bin\\specrule.js',
      '\\\\?\\UNC\\srv\\share\\repo$1',
      false,
      'win32'
    );
    expect(winExt).toContain('"C:/Program Files/nodejs/node.exe"');
    expect(winExt).toContain('"F:/ZcodeProject/安装 测试/bin/specrule.js"');
    expect(winExt).toContain('"//srv/share/repo\\$1"');
    expect(winExt).not.toContain('//?/');
    expect(winExt).toContain('contains $, %, or `');

    const linuxEsc = renderHostConfigSnippet(
      'claude',
      '/usr/bin/node',
      '/opt/specrule/bin/specrule.js',
      '/tmp/dir$var`cmd`"quote"',
      true,
      'linux'
    );
    expect(linuxEsc).toContain('"/tmp/dir\\$var\\`cmd\\`\\"quote\\""');
    expect(linuxEsc).toContain('"--read-only"');
  });
});

function extractCliErrorNext(v: string | null): string {
  return v ?? '';
}
