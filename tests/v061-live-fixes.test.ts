import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getPackageRoot } from '../src/core/paths.js';
import { trustVerificationCommands } from '../src/core/trust.js';

const tmpDirs: string[] = [];
const pkgRoot = getPackageRoot();
const cliBin = path.join(pkgRoot, 'bin', 'specrule.js');

function runBin(
  args: string[],
  cwd: string
): { status: number; stdout: string; stderr: string; combined: string } {
  const res = spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' }
  });
  const stdout = res.stdout ?? '';
  const stderr = res.stderr ?? '';
  return {
    status: res.status ?? 1,
    stdout,
    stderr,
    combined: `${stdout}\n${stderr}`
  };
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

function initGitRepo(files: Record<string, string> = { 'README.md': '# demo\n' }): string {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v061-fix-'));
  tmpDirs.push(parent);
  const repo = path.join(parent, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: repo, stdio: 'ignore' });
  writeFiles(repo, files);
  execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });
  return repo;
}

function setupPyChange(repo: string, changeId: string): void {
  expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
  const cfgPath = path.join(repo, 'specrule', 'config.yaml');
  const pyBin = process.platform === 'win32' ? 'python' : 'python3';
  const pyCmd = `${pyBin} -B -m unittest discover -s tests -v`;
  fs.writeFileSync(
    cfgPath,
    fs.readFileSync(cfgPath, 'utf8').replace(/testCommand:\s*(?:""|'')/, `testCommand: "${pyCmd}"`),
    'utf8'
  );
  trustVerificationCommands(repo, [pyCmd]);
  expect(runBin(['new', changeId, '--mode', 'full', '--no-tasks', '-c', 'auth'], repo).status).toBe(0);
  writeFiles(repo, {
    [`specrule/changes/${changeId}/specs/auth/spec.md`]: [
      '## ADDED Requirements',
      '### Requirement: Auth Signer',
      '#### Scenario [S1]: Valid token accepted',
      '- **GIVEN** valid input',
      '- **WHEN** verified',
      '- **THEN** returns True',
      '#### Scenario [S2]: Invalid token rejected',
      '- **GIVEN** invalid input',
      '- **WHEN** verified',
      '- **THEN** returns False',
      '### Invariant: Must reject empty tokens'
    ].join('\n') + '\n'
  });
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
});

describe('v0.6.1 Live-Field Hardening: Identifier Tagging, Python importlib Loader, Hints & Slice RED Guard', () => {
  it('[F1] accepts snake_case/CamelCase Invariant and declared scenario tokens while rejecting invariants, InvariantX, untagged, and [S99]', () => {
    const repo = initGitRepo({
      'src/__init__.py': '',
      'src/auth.py': 'def verify(token: str) -> bool:\n    return token == "ok"\n'
    });
    setupPyChange(repo, 'tag-audit');

    // Positive: snake_case test_Invariant_*, CamelCase TestInvariant*, declared test_s1_*
    writeFiles(repo, {
      'specrule/changes/tag-audit/.probes/__sr_probe_tags.py': [
        'import unittest',
        'from src.auth import verify',
        'class ProbeTags(unittest.TestCase):',
        '    def test_Invariant_rejects_empty(self):',
        '        self.assertFalse(verify(""))',
        '    def test_s1_valid_accepted(self):',
        '        self.assertTrue(verify("ok"))',
        '    def test_TestInvariantAuth(self):',
        '        self.assertFalse(verify("bad"))'
      ].join('\n') + '\n'
    });
    const okRes = runBin(['probe', 'tag-audit', '--json'], repo);
    expect(okRes.status).toBe(0);
    expect(JSON.parse(okRes.stdout).passed).toBe(true);

    // Negative cases: `invariants`, `InvariantX`, untagged `test_random`, undeclared `[S99]`
    const negatives: Array<{ name: string; code: string }> = [
      {
        name: 'invariants plural',
        code: [
          'import unittest',
          'from src.auth import verify',
          'class Bad(unittest.TestCase):',
          '    def test_invariants_foo(self): self.assertTrue(verify("ok"))',
          '    def test_s1_ok(self): self.assertTrue(verify("ok"))'
        ].join('\n') + '\n'
      },
      {
        name: 'InvariantX suffix',
        code: [
          'import unittest',
          'from src.auth import verify',
          'class Bad(unittest.TestCase):',
          '    def test_InvariantX(self): self.assertTrue(verify("ok"))',
          '    def test_s1_ok(self): self.assertTrue(verify("ok"))'
        ].join('\n') + '\n'
      },
      {
        name: 'untagged case',
        code: [
          'import unittest',
          'from src.auth import verify',
          'class Bad(unittest.TestCase):',
          '    def test_random_check(self): self.assertTrue(verify("ok"))',
          '    def test_s1_ok(self): self.assertTrue(verify("ok"))'
        ].join('\n') + '\n'
      },
      {
        name: 'undeclared [S99]',
        code: [
          'import unittest',
          'from src.auth import verify',
          'class Bad(unittest.TestCase):',
          '    # [S99]',
          '    def test_extra(self): self.assertTrue(verify("ok"))',
          '    def test_s1_ok(self): self.assertTrue(verify("ok"))'
        ].join('\n') + '\n'
      }
    ];
    for (const neg of negatives) {
      writeFiles(repo, { 'specrule/changes/tag-audit/.probes/__sr_probe_tags.py': neg.code });
      const res = runBin(['probe', 'tag-audit'], repo);
      expect(res.status, `expected reject for ${neg.name}`).not.toBe(0);
      expect(res.combined, `expected PROBE_TAG_UNSPECIFIED for ${neg.name}`).toContain('PROBE_TAG_UNSPECIFIED');
    }
  });

  it('[F2] executes dotted/hyphenated Python probes with @dataclass via importlib loader and returns exact 0/1/2/5 exit codes with zero __pycache__', () => {
    const repo = initGitRepo({
      'src/__init__.py': '',
      'src/auth.py': 'def verify(token: str) -> bool:\n    return token == "ok"\n'
    });
    setupPyChange(repo, 'py-loader');

    // 1. Dotted filename (exact MiMo repro!) + @dataclass (requires sys.modules registration) -> exit 0 & zero __pycache__
    const dottedPath = 'specrule/changes/py-loader/.probes/__sr_probe_adversarial.test_security.py';
    writeFiles(repo, {
      [dottedPath]: [
        'from dataclasses import dataclass',
        'import unittest',
        'from src.auth import verify',
        '',
        '@dataclass',
        'class Case:',
        '    token: str',
        '    expected: bool',
        '',
        'class DottedProbe(unittest.TestCase):',
        '    def test_s1_valid(self):',
        '        c = Case("ok", True)',
        '        self.assertEqual(verify(c.token), c.expected)',
        '    def test_Invariant_empty_rejected(self):',
        '        c = Case("", False)',
        '        self.assertEqual(verify(c.token), c.expected)'
      ].join('\n') + '\n'
    });
    const passRes = runBin(['probe', 'py-loader', '--json'], repo);
    expect(passRes.status).toBe(0);
    const passJson = JSON.parse(passRes.stdout) as { passed: boolean; receipt: { exitCode: number } };
    expect(passJson.passed).toBe(true);
    expect(passJson.receipt.exitCode).toBe(0);
    expect(fs.existsSync(path.join(repo, 'src', '__pycache__'))).toBe(false);
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'py-loader', '.probes', '__pycache__'))).toBe(false);

    // 2. Failing assertion on hyphenated filename -> exit 1 (change prod slightly so attempt counter resets cleanly)
    fs.rmSync(path.join(repo, ...dottedPath.split('/')));
    writeFiles(repo, { 'src/auth.py': 'def verify(token: str) -> bool:\n    return token == "ok" and len(token) == 2\n' });
    const hyphenPath = 'specrule/changes/py-loader/.probes/__sr_probe_url-signer.py';
    writeFiles(repo, {
      [hyphenPath]: [
        'import unittest',
        'from src.auth import verify',
        'class FailProbe(unittest.TestCase):',
        '    def test_s1_valid(self): self.assertTrue(verify("ok"))',
        '    def test_s2_fail(self): self.assertTrue(verify("bad"))'
      ].join('\n') + '\n'
    });
    const failRes = runBin(['probe', 'py-loader', '--json'], repo);
    expect(failRes.status).toBe(1);
    expect(JSON.parse(failRes.stdout).receipt.exitCode).toBe(1);

    // 3. SyntaxError in probe -> exit 2
    writeFiles(repo, { 'src/auth.py': 'def verify(token: str) -> bool:\n    return token == "ok" and bool(token)\n' });
    writeFiles(repo, {
      [hyphenPath]: [
        'import unittest',
        'from src.auth import verify',
        'class Broken(unittest.TestCase):',
        '    def test_s1_valid(self): self.assertTrue(verify("ok"))',
        '    def test_s2_bad(self): self.assertFalse(verify(""))',
        'def broken(:'
      ].join('\n') + '\n'
    });
    const synRes = runBin(['probe', 'py-loader', '--json'], repo);
    expect(synRes.status).toBe(2);
    expect(JSON.parse(synRes.stdout).receipt.exitCode).toBe(2);

    // 4. 0 tests discovered (plain pytest functions under unittest) -> exit 5
    writeFiles(repo, { 'src/auth.py': 'def verify(token: str) -> bool:\n    return isinstance(token, str) and token == "ok"\n' });
    writeFiles(repo, {
      [hyphenPath]: [
        'from src.auth import verify',
        'def test_s1_valid(): assert verify("ok")',
        'def test_s2_invalid(): assert not verify("")'
      ].join('\n') + '\n'
    });
    const zeroRes = runBin(['probe', 'py-loader', '--json'], repo);
    expect(zeroRes.status).toBe(5);
    expect(JSON.parse(zeroRes.stdout).receipt.exitCode).toBe(5);
  });

  it('[F3] emits language-aware probe filename hints without misleading JS .test.* patterns on Python repos', () => {
    const repo = initGitRepo({
      'src/__init__.py': '',
      'src/auth/__init__.py': '',
      'src/auth/signer.py': 'def sign(v: str) -> str:\n    return v\n',
      'tests/__init__.py': '',
      'tests/test_signer.py': [
        'import unittest',
        'from src.auth.signer import sign',
        'class T(unittest.TestCase):',
        '    # [S1]',
        '    def test_s1(self): self.assertEqual(sign("a"), "a")',
        '    # [S2]',
        '    def test_s2(self): self.assertNotEqual(sign("a"), "b")'
      ].join('\n') + '\n'
    });
    setupPyChange(repo, 'py-hints');

    // Trigger PROBE_INVALID (no probe files yet) -> hint must show Python probe filename, NOT `.test.*`
    const missingProbe = runBin(['probe', 'py-hints'], repo);
    expect(missingProbe.status).not.toBe(0);
    expect(missingProbe.combined).toContain('__sr_probe_');
    expect(missingProbe.combined).toContain('.py');
    expect(missingProbe.combined).not.toContain('__sr_probe_*.test.*');

    // Trigger STRICT verify next-step hint on Python auth file
    writeFiles(repo, { 'src/auth/signer.py': 'def sign(v: str) -> str:\n    return v.strip()\n' });
    const verifyOut = runBin(['verify', 'py-hints'], repo);
    expect(verifyOut.status).toBe(0);
    expect(verifyOut.combined).toContain('.py');
    expect(verifyOut.combined).not.toContain('__sr_probe_*.test.*');
  });

  it('[F4] blocks RED recording inside SpecRule slice worktrees while allowing ordinary developer git worktrees and codifies 1-pass primary RED in playbook', () => {
    const repo = initGitRepo({
      'src/a.mjs': 'export function a() { return 0; }\n',
      'tests/a.test.mjs': 'import test from "node:test"; import assert from "node:assert"; import { a } from "../src/a.mjs"; test("[S1] a", () => { assert.equal(a(), 1); });\n'
    });
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    expect(runBin(['new', 'slice-demo', '--mode', 'full', '--no-tasks', '-c', 'core'], repo).status).toBe(0);
    writeFiles(repo, {
      'specrule/changes/slice-demo/specs/core/spec.md': [
        '## ADDED Requirements',
        '### Requirement: A',
        '#### Scenario [S1]: returns 1',
        '- **GIVEN** a',
        '- **WHEN** called',
        '- **THEN** returns 1',
        '#### Scenario [S2]: rejects bad',
        '- **GIVEN** bad',
        '- **WHEN** called',
        '- **THEN** rejects',
        '### Invariant: never crashes'
      ].join('\n') + '\n'
    });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'spec'], { cwd: repo, stdio: 'ignore' });

    // 1. SpecRule slice worktree (`specrule/slice-demo-mod-a`) MUST reject `verify --red` cleanly
    const wtRes = runBin(['worktree', 'create', 'slice-demo', '--slice', 'mod-a', '--touch', 'src/a.mjs,tests/a.test.mjs', '--json'], repo);
    expect(wtRes.status).toBe(0);
    const slicePath = (JSON.parse(wtRes.stdout) as { worktreePath: string }).worktreePath;
    const redInSlice = runBin(['verify', 'slice-demo', '--red', '--test', `"${process.execPath}" --test tests/a.test.mjs`], slicePath);
    expect(redInSlice.status).not.toBe(0);
    expect(redInSlice.combined).toContain('RED_RECEIPT_INVALID');
    expect(redInSlice.combined).toMatch(/primary/i);

    // 2. Ordinary developer linked git worktree (`feature/dev`) MUST still be allowed to record RED!
    const devWt = path.join(path.dirname(repo), 'dev-checkout');
    execFileSync('git', ['worktree', 'add', '-b', 'feature/dev', devWt], { cwd: repo, stdio: 'ignore' });
    const redInDev = runBin(['verify', 'slice-demo', '--red', '--test', `"${process.execPath}" --test tests/a.test.mjs`], devWt);
    expect(redInDev.status).toBe(0);

    // 3. Playbook & worktree skill explicitly document 1-pass primary RED and fast single-session fallback
    const playbook = fs.readFileSync(path.join(pkgRoot, 'skills', 'specrule-execute', 'references', 'subagent-playbook.md'), 'utf8');
    expect(playbook).toMatch(/primary branch/i);
    expect(playbook).toMatch(/--red/i);
    expect(playbook).toMatch(/stall|timeout|fallback/i);
  });
});
