import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TOOL_ADAPTERS } from '../src/adapters/registry.js';
import { createChange } from '../src/core/change-manager.js';
import { loadConfig, saveConfig } from '../src/core/config.js';
import {
  reanchorChangeBaseline,
  resolveChangeBaselineDiffRange
} from '../src/core/git-commits.js';
import { detectProjectProbeLang } from '../src/core/probe-runner.js';
import {
  recordRedReceipt,
  resolvePythonUnittestDottedTestFile,
  verifyRedReceiptAtGreen
} from '../src/core/red-receipt.js';
import { computeDiffToTestAudit } from '../src/core/traceability.js';
import { resolveMetaWorktreePath } from '../src/core/worktree-manager/ownership.js';
import { runToolsCommand } from '../src/commands/tools.js';
import { fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const tempDirs: string[] = [];
const repoRoot = path.resolve(process.cwd());

function makeGitRepo(prefix: string): string {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dir = fs.realpathSync.native(raw);
  tempDirs.push(dir);
  fastInitGit(dir);
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  saveConfig(dir, {
    ...loadConfig(dir),
    language: 'zh-CN',
    verification: { testCommand: 'node --test' }
  });
  fs.writeFileSync(path.join(dir, 'README.md'), '# init\n', 'utf8');
  fastCommitAll(dir, 'init');
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.8.0 Phase 3 stability, cross-machine, polyglot & low-friction DX', () => {
  it('[S1] gracefully degrades cross-machine unreachable baseSha & foreign worktree paths while failing closed on local tamper or HEAD tree whitewash', () => {
    const dir = makeGitRepo('sr-v080-s1-');
    const baseTree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], {
      cwd: dir,
      encoding: 'utf8'
    }).trim();
    // Create feature branch with a new commit so HEAD^{tree} !== baseTree
    execFileSync('git', ['checkout', '-qb', 'feat/cross-machine'], { cwd: dir });
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const v = 1;\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-qm', 'feat commit'], { cwd: dir });
    const headTree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], {
      cwd: dir,
      encoding: 'utf8'
    }).trim();

    const unreachableSha = 'a'.repeat(40);

    // 1. Cross-machine (NO local refs/specrule/anchors/x): unreachable baseSha + valid non-HEAD baseTree -> graceful degrade!
    const byTree = resolveChangeBaselineDiffRange(dir, 'x-cross', {
      baseSha: unreachableSha,
      baseTree
    });
    expect(byTree.degradedCrossMachine).toBe(true);
    expect(byTree.diffArgs).toEqual([baseTree, expect.any(String)]);

    // 2. Cross-machine (NO local anchor): unreachable baseSha + NO baseTree -> falls back to strict ancestor merge-base with main!
    const byMergeBase = resolveChangeBaselineDiffRange(dir, 'x-cross-mb', {
      baseSha: unreachableSha
    });
    expect(byMergeBase.degradedCrossMachine).toBe(true);
    expect(byMergeBase.diffArgs?.[0]).toContain('..');

    // 3. Security: unreachable baseSha + baseTree === HEAD^{tree} (whitewash attempt!) MUST STILL throw BASELINE_TAMPERED!
    expect(() =>
      resolveChangeBaselineDiffRange(dir, 'x-whitewash', {
        baseSha: unreachableSha,
        baseTree: headTree
      })
    ).toThrow(/BASELINE_TAMPERED/);

    // 4. Explicit reanchorChangeBaseline re-binds local anchor ref & .specrule.yaml cleanly
    createChange(dir, { id: 'reanchor-ok', mode: 'quick' });
    const reanchored = reanchorChangeBaseline(dir, 'reanchor-ok', 'main');
    expect(reanchored.baseSha).toMatch(/^[0-9a-f]{40}$/);

    // 5. Foreign-machine worktree paths degrade safely to null instead of mangled paths
    expect(resolveMetaWorktreePath(dir, '/Users/alice/other-machine-worktrees/chg')).toBeNull();
    expect(resolveMetaWorktreePath(dir, 'Z:\\foreign-host\\repo-worktrees\\chg')).toBeNull();
  });

  it('[S2] detects project probe language in non-src layouts (Go cmd/pkg, Unity Assets/Scripts, root Python)', () => {
    const mkEmpty = (name: string) => {
      const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `sr-v080-s2-${name}-`)));
      tempDirs.push(d);
      return d;
    };

    const goDir = mkEmpty('go');
    fs.mkdirSync(path.join(goDir, 'cmd', 'server'), { recursive: true });
    fs.writeFileSync(path.join(goDir, 'cmd', 'server', 'main.go'), 'package main\nfunc main() {}\n', 'utf8');
    expect(detectProjectProbeLang(goDir)).toBe('go');

    const unityDir = mkEmpty('unity');
    fs.mkdirSync(path.join(unityDir, 'Assets', 'Scripts'), { recursive: true });
    fs.writeFileSync(path.join(unityDir, 'Assets', 'Scripts', 'Player.cs'), 'public class Player {}\n', 'utf8');
    expect(detectProjectProbeLang(unityDir)).toBe('csharp');

    const pyDir = mkEmpty('py');
    fs.writeFileSync(path.join(pyDir, 'app.py'), 'def run():\n    return 1\n', 'utf8');
    expect(detectProjectProbeLang(pyDir)).toBe('python');
  });

  it('[S3] counts partial multiline Rust assert!() edits without bare-if FP and resolves nested PEP 420 Python namespace tests', () => {
    const dir = makeGitRepo('sr-v080-s3-');
    fs.mkdirSync(path.join(dir, 'tests', 'unit', 'auth'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tests', 'unit', 'auth', 'test_guard.py'),
      'import unittest\nclass T(unittest.TestCase):\n    def test_a(self): self.assertTrue(True)\n',
      'utf8'
    );

    // Nested multi-level PEP 420 namespace package (zero __init__.py anywhere!)
    expect(resolvePythonUnittestDottedTestFile(dir, dir, 'tests.unit.auth.test_guard')).toBe(
      'tests/unit/auth/test_guard.py'
    );

    // Rust partial-line edit inside an already-committed multiline `assert!(...)`
    fs.writeFileSync(
      path.join(dir, 'tests', 'quota_test.rs'),
      [
        '#[test]',
        'fn rejects_invalid() {',
        '    let res: Result<i32, &str> = Err("bad");',
        '    assert!(',
        '        res.is_ok()',
        '    );',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-qm', 'add rust test'], { cwd: dir });

    // Edit ONLY the inner line (`res.is_ok()` -> `res.is_err()`) without touching `assert!(` line!
    fs.writeFileSync(
      path.join(dir, 'tests', 'quota_test.rs'),
      [
        '#[test]',
        'fn rejects_invalid() {',
        '    let res: Result<i32, &str> = Err("bad");',
        '    assert!(',
        '        res.is_err()',
        '    );',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    const audit = computeDiffToTestAudit(dir);
    expect(audit.addedNegativeAssertions).toBeGreaterThanOrEqual(1);

    // Negative check: bare `if res.is_err() {}` edit MUST STILL NOT be counted as a negative assertion!
    fs.writeFileSync(
      path.join(dir, 'tests', 'quota_test.rs'),
      [
        '#[test]',
        'fn rejects_invalid() {',
        '    let res: Result<i32, &str> = Err("bad");',
        '    if res.is_err() {}',
        '    assert!(',
        '        res.is_ok()',
        '    );',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    const bareIfAudit = computeDiffToTestAudit(dir);
    expect(bareIfAudit.addedNegativeAssertions).toBe(0);
  });

  it('[S4] allows benign JS arrow-function helpers and allowlisted Python decorated helpers while blocking malicious helpers', async () => {
    // 1. JS arrow-function helper
    const jsDir = makeGitRepo('sr-v080-s4-js-');
    fs.mkdirSync(path.join(jsDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(jsDir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(jsDir, 'src', 'user.mjs'), 'export const greet = () => "";\n', 'utf8');
    const jsTestPath = path.join(jsDir, 'tests', 'user.test.mjs');
    const jsRed = [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { greet } from '../src/user.mjs';",
      "test('[S1] greets', () => { assert.equal(greet('Ada'), 'Hi Ada'); });"
    ].join('\n') + '\n';
    fs.writeFileSync(jsTestPath, jsRed, 'utf8');
    createChange(jsDir, { id: 'arrow-dx', mode: 'full', capability: 'user', noTasks: true });
    await recordRedReceipt(jsDir, 'arrow-dx', { testCommand: 'node --test tests/user.test.mjs' });
    fs.writeFileSync(path.join(jsDir, 'src', 'user.mjs'), 'export const greet = (n) => `Hi ${n}`;\n', 'utf8');

    // Positive: benign const arrow helper (block & concise expression forms)
    fs.writeFileSync(
      jsTestPath,
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { greet } from '../src/user.mjs';",
        "const makeName = (x: string) => x.trim();",
        'const buildExpected = (name: string) => {',
        '  return `Hi ${name}`;',
        '};',
        "test('[S1] greets', () => { assert.equal(greet('Ada'), 'Hi Ada'); });",
        "test('[S2] trimmed', () => { assert.equal(greet(makeName(' Bob ')), buildExpected('Bob')); });"
      ].join('\n') + '\n',
      'utf8'
    );
    const jsSafe = verifyRedReceiptAtGreen(jsDir, 'arrow-dx');
    expect(jsSafe.valid, `Unexpected arrow helper rejection: ${jsSafe.reason}`).toBe(true);

    // Negative: malicious arrow helper containing eval / beforeEach MUST still fail!
    fs.writeFileSync(
      jsTestPath,
      jsRed + "\nconst evilHelper = () => { eval('1+1'); };\n",
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(jsDir, 'arrow-dx').valid).toBe(false);

    // 2. Python decorated pure helper vs dangerous decorator
    const pyDir = makeGitRepo('sr-v080-s4-py-');
    fs.mkdirSync(path.join(pyDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(pyDir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(pyDir, 'src', 'calc.py'), 'def double(n):\n    return 0\n', 'utf8');
    const pyTestPath = path.join(pyDir, 'tests', 'test_calc.py');
    const pyRed = [
      'import functools',
      'import unittest',
      'from src.calc import double',
      'class TestCalc(unittest.TestCase):',
      '    def test_s1(self):',
      '        self.assertEqual(double(2), 4)'
    ].join('\n') + '\n';
    fs.writeFileSync(pyTestPath, pyRed, 'utf8');
    createChange(pyDir, { id: 'py-dec-dx', mode: 'full', capability: 'calc', noTasks: true });
    fs.writeFileSync(
      path.join(pyDir, 'run_red.mjs'),
      'console.error("AssertionError: 0 != 4\\nFAILED (failures=1)"); process.exit(1);\n',
      'utf8'
    );
    await recordRedReceipt(pyDir, 'py-dec-dx', { testCommand: 'node run_red.mjs' });
    fs.rmSync(path.join(pyDir, 'run_red.mjs'), { force: true });
    fs.writeFileSync(path.join(pyDir, 'src', 'calc.py'), 'def double(n):\n    return n * 2\n', 'utf8');

    // Positive: allowlisted `@functools.lru_cache(maxsize=16)` pure helper
    fs.writeFileSync(
      pyTestPath,
      [
        'import functools',
        'import unittest',
        'from src.calc import double',
        '@functools.lru_cache(maxsize=16)',
        'def _expected(n: int) -> int:',
        '    return n * 2',
        'class TestCalc(unittest.TestCase):',
        '    def test_s1(self):',
        '        self.assertEqual(double(2), 4)',
        '    def test_s2(self):',
        '        self.assertEqual(double(5), _expected(5))'
      ].join('\n') + '\n',
      'utf8'
    );
    const pySafe = verifyRedReceiptAtGreen(pyDir, 'py-dec-dx');
    expect(pySafe.valid, `Unexpected decorated Python helper rejection: ${pySafe.reason}`).toBe(true);

    // Negative: `@pytest.fixture` or call inside decorator args MUST still fail!
    fs.writeFileSync(
      pyTestPath,
      [
        'import functools',
        'import unittest',
        'from src.calc import double',
        '@pytest.fixture',
        'def _sneaky():',
        '    return 4',
        'class TestCalc(unittest.TestCase):',
        '    def test_s1(self):',
        '        self.assertEqual(double(2), 4)'
      ].join('\n') + '\n',
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(pyDir, 'py-dec-dx').valid).toBe(false);
  });

  it('[S5] exposes explicit experimental boolean in specrule tools --json and honest experimental/unverified labeling in both READMEs', () => {
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.map(String).join(' '));
    try {
      runToolsCommand({ json: true, cwd: repoRoot });
    } finally {
      console.log = origLog;
    }
    const parsed = JSON.parse(logs.join('\n')) as {
      tools: Array<{ id: string; maturity: string; experimental: boolean }>;
    };
    const verified = parsed.tools.filter((t) => t.maturity === 'verified');
    const community = parsed.tools.filter((t) => t.maturity === 'community');
    const expectedVerified = TOOL_ADAPTERS.filter((t) => t.maturity === 'verified').length;
    const expectedCommunity = TOOL_ADAPTERS.filter((t) => t.maturity === 'community').length;
    expect(verified).toHaveLength(expectedVerified);
    expect(community).toHaveLength(expectedCommunity);
    expect(verified.length + community.length).toBe(TOOL_ADAPTERS.length);
    expect(verified.every((t) => t.experimental === false)).toBe(true);
    expect(community.every((t) => t.experimental === true)).toBe(true);

    const zhReadme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const enReadme = fs.readFileSync(path.join(repoRoot, 'README_en.md'), 'utf8');
    expect(zhReadme).toMatch(/实验性|experimental/i);
    expect(enReadme).toMatch(/experimental/i);
  });
});
