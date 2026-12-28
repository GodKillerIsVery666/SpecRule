import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repairSpecIndexSafely } from '../src/commands/doctor-spec-index.js';
import { runInitCommand } from '../src/commands/init.js';
import { createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, loadConfig } from '../src/core/config.js';
import { detectProbeRunnerCommand } from '../src/core/probe-runner/runner-detect.js';
import {
  countAssertionsInTestContent,
  extractAssertionTokens
} from '../src/core/red-receipt/assertion-scan.js';
import { computeReviewPlan } from '../src/core/review-planner.js';
import { inspectWorkspaceChanges } from '../src/core/review-planner/workspace-diff.js';
import { checkForbidGuardrails } from '../src/core/spec-guardrails.js';
import { querySpecContext } from '../src/core/spec-index.js';
import { readChangeMetadata } from '../src/core/validator.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function makeTempGitRepo(prefix: string): string {
  const dir = makeTempDir(prefix);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# Repo\n', 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.13.1 Wave 7: ultra-long-horizon real pain points (regex assertion scan, polyglot probe, batch guardrails, session-start, radar precision, CRLF diff)', () => {
  it('[S1] skips JS/TS regex literals with odd backticks/quotes without swallowing subsequent expect() assertions or counting regex fakes', () => {
    const sample = [
      'import { it, expect } from "vitest";',
      'it("[S1] regex with backticks and quotes", () => {',
      '  const md = "``a`b``";',
      '  const decoy = /expect\\(999\\)/;',
      '  const div = 10 / 2;',
      '  expect(md).toMatch(/``[^`]*`[^`]*``/);',
      '  expect(md).toMatch(/[\'"`]/);',
      '  expect(div).toBe(5);',
      '  expect(decoy.test("hello")).toBe(false);',
      '});',
      'it("[S2] following test block stays fully visible", () => {',
      '  expect("ok").toBe("ok");',
      '  expect(1 + 1).toBe(2);',
      '});'
    ].join('\n');

    expect(countAssertionsInTestContent(sample, { filePath: 'tests/regex.test.ts' })).toBe(6);
    const tokens = extractAssertionTokens(sample, 'c-family', { filePath: 'tests/regex.test.ts' });
    expect(tokens.length).toBe(6);
    expect(tokens.some((t) => t.includes('expect(1 + 1).toBe(2)'))).toBe(true);
    expect(tokens.some((t) => t.includes('expect(999)'))).toBe(false);
  });

  it('[S2] ignores foreign compiled probeCommand (cargo test) for JS/TS and Python probes while still guarding same-stack untrusted probeCommand', () => {
    const repo = makeTempDir('sr-w7-s2-polyglot-');
    fs.writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({ name: 'polyglot', scripts: { test: 'node --test' } }),
      'utf8'
    );
    fs.mkdirSync(path.join(repo, 'specrule', 'changes', 'chg-poly', '.probes'), { recursive: true });
    const tsProbeRel = 'specrule/changes/chg-poly/.probes/__sr_probe_ts.test.ts';
    const pyProbeRel = 'specrule/changes/chg-poly/.probes/__sr_probe_py.py';
    fs.writeFileSync(path.join(repo, tsProbeRel), 'import test from "node:test";\n', 'utf8');
    fs.writeFileSync(path.join(repo, pyProbeRel), 'import unittest\n', 'utf8');

    const rustCfg = createDefaultConfig({
      verification: {
        testCommand: 'node scripts/run-tests.mjs',
        probeTargetDir: 'crates/limiter-core/tests',
        probeCommand: 'cargo test -p limiter-core --no-fail-fast'
      }
    });

    // Positive: JS/TS probe ignores foreign `cargo test` and selects native node --test runner without VERIFY_COMMANDS_UNTRUSTED
    const tsPlan = detectProbeRunnerCommand(repo, 'chg-poly', [tsProbeRel], rustCfg);
    expect(tsPlan.runnerKind).toBe('native');
    expect(tsPlan.command).toContain('--test');

    // Positive: Python probe ignores foreign `cargo test` and selects native python runner without VERIFY_COMMANDS_UNTRUSTED
    const pyPlan = detectProbeRunnerCommand(repo, 'chg-poly', [pyProbeRel], rustCfg);
    expect(pyPlan.runnerKind).toBe('native');

    // Negative: same-stack untrusted JS probeCommand MUST STILL fail closed with VERIFY_COMMANDS_UNTRUSTED
    const untrustedJsCfg = createDefaultConfig({
      verification: {
        testCommand: 'node scripts/run-tests.mjs',
        probeCommand: 'npx vitest run specrule/changes/chg-poly/.probes'
      }
    });
    expect(() => detectProbeRunnerCommand(repo, 'chg-poly', [tsProbeRel], untrustedJsCfg)).toThrow(
      /VERIFY_COMMANDS_UNTRUSTED/
    );
  });

  it('[S3] batch-reads multi-byte Chinese living specs from Git without losing FORBID_RULE_TAMPER or GUARDRAIL_VIOLATION accuracy', () => {
    const repo = makeTempGitRepo('sr-w7-s3-batch-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\n',
      'utf8'
    );

    // Seed 12 living specs with multi-byte UTF-8 Chinese text and scoped forbid guardrails
    for (let i = 1; i <= 12; i++) {
      const cap = `cap-${String(i).padStart(2, '0')}`;
      const dir = path.join(repo, 'specrule', 'specs', cap);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'spec.md'),
        [
          `# 活规范：能力域 ${cap}（中文多字节字节长度验证）`,
          `<!-- specrule-forbid: /\\beval\\s*\\(/ in src/${cap}/** | 严禁在 ${cap} 使用动态 eval -->`,
          '## Requirements',
          `### Requirement: ${cap} 核心规则`,
          '#### Scenario [S1]: 正常执行',
          '- **WHEN** 输入合法',
          '- **THEN** 返回成功',
          `### Invariant: ${cap} 严禁动态求值`,
          ''
        ].join('\n'),
        'utf8'
      );
      fs.mkdirSync(path.join(repo, 'src', cap), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', cap, 'mod.ts'), `export const v = ${i};\n`, 'utf8');
    }
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'seed 12 chinese specs'], { cwd: repo, stdio: 'ignore' });

    // 1. Clean baseline -> 0 violations across all 12 compiled rules
    const clean = checkForbidGuardrails(repo, ['src/cap-12/mod.ts']);
    expect(clean.ok).toBe(true);
    expect(clean.checkedRules).toBe(12);

    // 2. Violation on cap-12 -> GUARDRAIL_VIOLATION caught accurately
    fs.appendFileSync(path.join(repo, 'src', 'cap-12', 'mod.ts'), 'export const bad = eval("1");\n', 'utf8');
    const violated = checkForbidGuardrails(repo, ['src/cap-12/mod.ts']);
    expect(violated.ok).toBe(false);
    expect(violated.violations.some((v) => v.code === 'GUARDRAIL_VIOLATION' && v.file === 'src/cap-12/mod.ts')).toBe(true);

    // 3. Tamper (delete guardrail) on cap-11 -> FORBID_RULE_TAMPER caught accurately
    const cap11Path = path.join(repo, 'specrule', 'specs', 'cap-11', 'spec.md');
    fs.writeFileSync(cap11Path, '# Tampered without guardrail\n', 'utf8');
    const tampered = checkForbidGuardrails(repo, ['src/cap-11/mod.ts']);
    expect(tampered.ok).toBe(false);
    expect(tampered.violations.some((v) => v.code === 'FORBID_RULE_TAMPER' && v.file === 'specrule/specs/cap-11/spec.md')).toBe(true);
  });

  it('[S4] prioritizes active-change capability invariants in hooks/session-start.mjs across large multi-domain repos', async () => {
    const repo = makeTempGitRepo('sr-w7-s4-hook-');
    await runInitCommand({ cwd: repo, tools: 'claude', lang: 'zh-CN', yes: true });

    for (let i = 1; i <= 12; i++) {
      const dom = `domain-${String(i).padStart(2, '0')}`;
      fs.mkdirSync(path.join(repo, 'src', dom), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', dom, 'svc.ts'), `export const id = ${i};\n`, 'utf8');
      const specDir = path.join(repo, 'specrule', 'specs', dom);
      fs.mkdirSync(specDir, { recursive: true });
      fs.writeFileSync(
        path.join(specDir, 'spec.md'),
        [
          `# ${dom}`,
          `Touches \`src/${dom}/svc.ts\`.`,
          '## Requirements',
          `### Requirement: ${dom} rule`,
          '#### Scenario [S1]: ok',
          '- **WHEN** x',
          '- **THEN** y',
          `### Invariant: ${dom.toUpperCase()}_CRITICAL_INV`,
          ''
        ].join('\n'),
        'utf8'
      );
    }
    repairSpecIndexSafely(repo, loadConfig(repo));

    // Active change targeting domain-12 (beyond the first 4 alphabetical domains!)
    createChange(repo, { id: 'fix-dom-12', mode: 'full', capability: 'domain-12', lang: 'zh-CN' });

    const hookScript = path.resolve(process.cwd(), 'hooks', 'session-start.mjs');
    const hookRes = spawnSync(process.execPath, [hookScript, '--plain'], {
      cwd: repo,
      encoding: 'utf8'
    });
    expect(hookRes.status).toBe(0);
    expect(hookRes.stdout).toContain('[domain-12]');
    expect(hookRes.stdout).toContain('DOMAIN-12_CRITICAL_INV');
    // Still compact: does NOT dump all 12 domains into SessionStart
    expect(hookRes.stdout).not.toContain('[domain-11]');
  });

  it('[S5] suppresses sibling dirPrefix flood when querying an exact-owned file in a shared directory while preserving new-file fallback', async () => {
    const repo = makeTempGitRepo('sr-w7-s5-radar-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    const srcDir = path.join(repo, 'packages', 'admin-api', 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'auth.ts'), 'export function verifyToken() { return true; }\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'reporting.ts'), 'export function exportCsv() { return ""; }\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'billing-service.ts'), 'export function chargeCents() { return 0; }\n', 'utf8');

    const specs: Array<[string, string, string]> = [
      ['auth-security', 'packages/admin-api/src/auth.ts', 'HMAC auth token verification'],
      ['billing-reporting', 'packages/admin-api/src/reporting.ts', 'CSV formula-safe reporting'],
      ['quota-billing', 'packages/admin-api/src/billing-service.ts', 'Integer quota ledger billing']
    ];
    for (const [cap, rel, inv] of specs) {
      const spDir = path.join(repo, 'specrule', 'specs', cap);
      fs.mkdirSync(spDir, { recursive: true });
      const md = `# ${cap}\nTouches \`${rel}\`.\n### Invariant: ${inv}\n`;
      fs.writeFileSync(path.join(spDir, 'spec.md'), md, 'utf8');
    }
    repairSpecIndexSafely(repo, loadConfig(repo));

    // Exact-owned file: MUST match ONLY billing-reporting, NOT unrelated auth-security / quota-billing via shared dirPrefix!
    const exactCtx = querySpecContext(repo, ['packages/admin-api/src/reporting.ts']);
    const exactCaps = exactCtx.matchedSpecs.map((m) => m.capability);
    expect(exactCaps).toEqual(['billing-reporting']);

    // Unowned brand-new file in the same shared directory: MUST still fall back to dirPrefixes!
    const newFileCtx = querySpecContext(repo, ['packages/admin-api/src/brand-new.ts']);
    const newFileCaps = newFileCtx.matchedSpecs.map((m) => m.capability).sort();
    expect(newFileCaps).toEqual(['auth-security', 'billing-reporting', 'quota-billing']);
  });

  it('[S6] ignores pure CRLF/LF line-ending flips when counting workspace diff lines so 2-line edits do not falsely escalate to STRICT', async () => {
    const repo = makeTempGitRepo('sr-w7-s6-crlf-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });

    // Commit a 260-line LF production file
    const lfLines = Array.from({ length: 260 }, (_, i) => `export const item_${i} = ${i};`);
    const filePath = path.join(repo, 'src', 'catalog.ts');
    fs.writeFileSync(filePath, `${lfLines.join('\n')}\n`, 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'add 260-line LF catalog'], { cwd: repo, stdio: 'ignore' });

    createChange(repo, { id: 'chg-crlf', mode: 'full', capability: 'catalog', lang: 'en' });
    const meta = readChangeMetadata(path.join(repo, 'specrule', 'changes', 'chg-crlf'), 'chg-crlf');

    // Rewrite entire file with CRLF + only 2 real benign line changes
    const crlfLines = [...lfLines];
    crlfLines[0] = 'export const item_0 = 100;';
    crlfLines[1] = 'export const item_1 = 200;';
    fs.writeFileSync(filePath, `${crlfLines.join('\r\n')}\r\n`, 'utf8');

    const diff = inspectWorkspaceChanges(repo, {
      changeId: 'chg-crlf',
      baseSha: meta.baseSha,
      baseTree: meta.baseTree
    });
    expect(diff.trackedChangedLines.get('src/catalog.ts') ?? 999).toBeLessThan(20);

    const plan = computeReviewPlan(repo, 'chg-crlf');
    expect(plan.changedProductionLines).toBeLessThan(20);
    expect(plan.computedTier).not.toBe('strict');
  });

  it('[S1] never misparses single-line JSX/TSX closing tags as regex literals or swallows adjacent expect() assertions', () => {
    const jsxSample = [
      'import { it, expect } from "vitest";',
      'it("[S1] renders JSX elements", () => {',
      '  expect(render(<div>a</div>)).toBeTruthy(); expect(render(<span>b</span>)).toBeTruthy();',
      '  const a = <Comp.Item>hi</Comp.Item>; expect(a).toBeTruthy(); const b = <>ok</>;',
      '  expect(b).toBeDefined();',
      '});'
    ].join('\n');

    expect(countAssertionsInTestContent(jsxSample, { filePath: 'tests/ui.test.tsx' })).toBe(4);
    const tokens = extractAssertionTokens(jsxSample, 'c-family', { filePath: 'tests/ui.test.tsx' });
    expect(tokens.length).toBe(4);
  });

  it('[S2] unwraps shell and env wrappers when checking polyglot probeCommand stack compatibility', () => {
    const repo = makeTempDir('sr-w7-r1-wrap-');
    fs.writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({ name: 'poly-wrap', scripts: { test: 'node --test' } }),
      'utf8'
    );
    fs.mkdirSync(path.join(repo, 'specrule', 'changes', 'chg-wrap', '.probes'), { recursive: true });
    const tsProbeRel = 'specrule/changes/chg-wrap/.probes/__sr_probe_wrap.test.ts';
    fs.writeFileSync(path.join(repo, tsProbeRel), 'import test from "node:test";\n', 'utf8');

    for (const foreignCmd of [
      'env -u RUSTFLAGS cargo test -p core',
      'sh -c "cargo test --workspace"',
      'cmd /c cargo test -p core'
    ]) {
      const cfg = createDefaultConfig({
        verification: { testCommand: 'node --test', probeCommand: foreignCmd }
      });
      const plan = detectProbeRunnerCommand(repo, 'chg-wrap', [tsProbeRel], cfg);
      expect(plan.runnerKind).toBe('native');
    }
  });

  it('[S4] strips trailing sentence periods and ignores scheme URLs in SessionStart active-change path hints', async () => {
    const repo = makeTempGitRepo('sr-w7-r2-hook-');
    await runInitCommand({ cwd: repo, tools: 'claude', lang: 'en', yes: true });
    for (let i = 1; i <= 10; i++) {
      const dom = `domain-${String(i).padStart(2, '0')}`;
      fs.mkdirSync(path.join(repo, 'src', dom), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', dom, 'svc.ts'), `export const n = ${i};\n`, 'utf8');
      const specDir = path.join(repo, 'specrule', 'specs', dom);
      fs.mkdirSync(specDir, { recursive: true });
      fs.writeFileSync(
        path.join(specDir, 'spec.md'),
        `# ${dom}\nTouches \`src/${dom}/svc.ts\`.\n### Invariant: ${dom.toUpperCase()}_INV\n`,
        'utf8'
      );
    }
    repairSpecIndexSafely(repo, loadConfig(repo));

    createChange(repo, { id: 'prose-ref', mode: 'quick', lang: 'en' });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'prose-ref', 'spec.md'),
      '# Quick\nSee https://example.com/src/domain-08/svc.ts and update src/domain-10/svc.ts.\n',
      'utf8'
    );
    const hookScript = path.resolve(process.cwd(), 'hooks', 'session-start.mjs');
    const hookRes = spawnSync(process.execPath, [hookScript, '--plain'], {
      cwd: repo,
      encoding: 'utf8'
    });
    expect(hookRes.status).toBe(0);
    expect(hookRes.stdout).toContain('[domain-10]');
    expect(hookRes.stdout).not.toContain('[domain-08]');
  });
});
