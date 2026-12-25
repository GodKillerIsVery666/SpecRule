import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, saveConfig } from '../src/core/config.js';
import { McpToolExecutor } from '../src/core/mcp/executor.js';
import { countAssertionsInTestContent } from '../src/core/red-receipt.js';
import { isProductionSourcePath } from '../src/core/review-planner.js';
import { scanScenarioTraceability } from '../src/core/traceability.js';
import { trustVerificationCommands } from '../src/core/trust.js';

const cliBin = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];

function makeTmpRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'c1@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule C1'], { cwd: dir, stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'archive'), { recursive: true });
  saveConfig(dir, {
    ...DEFAULT_CONFIG,
    language: 'en',
    tools: [],
    verification: { testCommand: 'node -e "process.exit(0)"', lintCommand: '', buildCommand: '' },
    workflow: { ...DEFAULT_CONFIG.workflow, requireTdd: false, autoPromptFlow: false }
  });
  trustVerificationCommands(dir, ['node -e "process.exit(0)"']);
  fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const a = 1;\n', 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.13.0 Wave 1 Crucible Battlegrounds 1-3 real defect fixes', () => {
  it('[S1] unwraps top-level CLI gate codes (QUICK_BOUNDARY_CHECK_REQUIRED, PROBE_EVIDENCE_REQUIRED) and concise messages in MCP without degrading to E_CHILD_FAILED', async () => {
    const repo = makeTmpRepo('sr-c1-s1-');
    const repoReal = fs.realpathSync.native(repo);
    const executor = new McpToolExecutor(repoReal, cliBin);

    // Case 1: Quick boundary check with preceding MISSING_SCENARIO warning in JSON
    spawnSync(process.execPath, [cliBin, 'new', 'qb-check', '--mode', 'quick', '--json'], {
      cwd: repo,
      windowsHide: true
    });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'qb-check', 'spec.md'),
      '# Quick Spec: qb-check\n\n## Goal\nMissing formal scenario headings.\n',
      'utf8'
    );
    const qbRes = await executor.executeGovernedWrite(
      'specrule_finish',
      { changeId: 'qb-check', notes: 'Attempting quick close without scenarios' },
      { effectiveCwd: repoReal, anchorBaseReal: repoReal },
      1
    );
    expect(qbRes.isError).toBe(true);
    expect(qbRes.structuredContent.code).toBe('QUICK_BOUNDARY_CHECK_REQUIRED');
    expect(String(qbRes.structuredContent.message).trimStart().startsWith('{')).toBe(false);
    spawnSync(process.execPath, [cliBin, 'abandon', 'qb-check', '--force'], { cwd: repo, windowsHide: true });

    // Case 2: STRICT auth change missing blind probe -> CLI JSON & MCP both report PROBE_EVIDENCE_REQUIRED
    spawnSync(process.execPath, [cliBin, 'new', 'strict-auth', '--mode', 'full', '--no-tasks', '--capability', 'auth'], {
      cwd: repo,
      windowsHide: true
    });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'strict-auth', 'proposal.md'),
      '# Proposal: strict-auth\n\n## Intent\nAdd auth check.\n\n## Scope\n- `src/auth.ts`\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'strict-auth', 'specs', 'auth', 'spec.md'),
      '# Delta Specification: auth\n\n## ADDED Requirements\n\n### Requirement: Auth check\nVerify token.\n\n#### Scenario [S1]: Valid\n- **WHEN** ok\n- **THEN** true\n\n#### Scenario [S2]: Invalid\n- **WHEN** empty\n- **THEN** false\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'src', 'auth.ts'), 'export function verifyAuth(t: string) { return t.length > 0; }\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'auth.test.ts'),
      "it('[S1] [S2] auth', () => { expect(true).toBe(true); });\n",
      'utf8'
    );
    const strictRes = await executor.executeGovernedWrite(
      'specrule_finish',
      { changeId: 'strict-auth' },
      { effectiveCwd: repoReal, anchorBaseReal: repoReal },
      2
    );
    expect(strictRes.isError).toBe(true);
    expect(strictRes.structuredContent.code).toBe('PROBE_EVIDENCE_REQUIRED');
    expect(String(strictRes.structuredContent.message).trimStart().startsWith('{')).toBe(false);
    executor.dispose();
  });

  it('[S2] excludes Python __pycache__/*.pyc and Java *.class bytecode artifacts from isProductionSourcePath while preserving real sources', () => {
    expect(isProductionSourcePath('src/__pycache__/calc.cpython-314.pyc')).toBe(false);
    expect(isProductionSourcePath('pkg/sub/__pycache__/mod.pyo')).toBe(false);
    expect(isProductionSourcePath('.pytest_cache/v/cache/nodeids')).toBe(false);
    expect(isProductionSourcePath('services/ledger/com/ledger/Main.class')).toBe(false);
    expect(isProductionSourcePath('src/calc.py')).toBe(true);
    expect(isProductionSourcePath('services/ledger/src/com/ledger/Main.java')).toBe(true);
  });

  it('[S3] traces Python leading indented `# [S1]` body comments inside `def test_*:` without leaking body-deep or out-of-scope comments', () => {
    const repo = makeTmpRepo('sr-c1-s3-');
    spawnSync(process.execPath, [cliBin, 'new', 'py-trace', '--mode', 'quick', '--json'], {
      cwd: repo,
      windowsHide: true
    });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'py-trace', 'spec.md'),
      '# Quick Spec: py-trace\n\n## Goal\nPython trace.\n\n#### Scenario [S1]: First\n- **WHEN** a\n- **THEN** ok\n\n#### Scenario [S2]: Second\n- **WHEN** b\n- **THEN** err\n\n#### Scenario [S3]: Deep not mapped\n- **WHEN** c\n- **THEN** deep\n\n### Invariant: Trace strictness\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'tests', 'test_sample.py'),
      [
        'import unittest',
        'class TestSample(unittest.TestCase):',
        '    def test_first(self):',
        '        # [S1] leading indented comment inside body',
        '        self.assertEqual(1, 1)',
        '        # [S3] deep comment AFTER first statement must NOT map',
        '',
        '    def test_second(self):',
        '        # @spec S2 leading indented @spec comment',
        '        self.assertTrue(True)',
        ''
      ].join('\n'),
      'utf8'
    );
    const report = scanScenarioTraceability(repo, 'py-trace');
    const mappedIds = report.mapped.map((m) => m.scenarioId).sort();
    expect(mappedIds).toEqual(['S1', 'S2']);
    expect(report.unmappedIds).toEqual(['S3']);
  });

  it('[S4] counts Java inline `{ assert ...; }`, post-semicolon `; assert ...`, and post-catch `} assert ...` while rejecting comments, strings, and identifier false hits', () => {
    const javaInline = [
      'public class SlugTest {',
      '  static void test_s1() { assert "a-b".equals(slug("A B")); }',
      '  static void test_s2() { boolean th = false; try { slug(""); } catch (IllegalArgumentException e) { th = true; } assert th; }',
      '  static void test_s3() { int x = 1; assert x == 1; }',
      '}'
    ].join('\n');
    expect(countAssertionsInTestContent(javaInline, { filePath: 'tests/SlugTest.java' })).toBe(3);

    const nonAssertions = [
      'public class FakeTest {',
      '  // assert fake_comment == 1',
      '  static void test_fake() {',
      '    String s = "{ assert fake_string; }";',
      '    int my_assert = 1;',
      '  }',
      '}'
    ].join('\n');
    expect(countAssertionsInTestContent(nonAssertions, { filePath: 'tests/FakeTest.java' })).toBe(0);
  });

  it('[S2] [S4] red-team hardening: never drops real src/target or src/obj production paths and never phantom-counts import/destructuring `{ assert }`', () => {
    expect(isProductionSourcePath('src/target/auth.ts')).toBe(true);
    expect(isProductionSourcePath('src/obj/billing.ts')).toBe(true);
    expect(isProductionSourcePath('services/ads/target/audience.ts')).toBe(true);
    expect(isProductionSourcePath('pkg/obj/parser.py')).toBe(true);
    expect(isProductionSourcePath('target/debug/app')).toBe(false);
    expect(isProductionSourcePath('services/app/target/classes/Main.class')).toBe(false);
    expect(isProductionSourcePath('services/app/obj/Debug/net8.0/App.dll')).toBe(false);

    const phantomImports = [
      "import { assert } from 'node:assert';",
      "export { assert } from './helpers';",
      "import { assert as check } from 'node:assert';",
      'const { assert } = ctx;',
      'const { assert, ok } = ctx;',
      'const { assert = fn } = ctx;',
      'const o = { foo: assert };',
      'type T = { assert };'
    ].join('\n');
    expect(countAssertionsInTestContent(phantomImports, { filePath: 'tests/phantom.test.ts' })).toBe(0);
  });
});
