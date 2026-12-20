import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProgram } from '../src/cli.js';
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
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v061-'));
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

function setupBasicChange(repo: string, changeId: string): void {
  expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
  expect(runBin(['new', changeId, '--mode', 'full', '--no-tasks', '-c', 'auth'], repo).status).toBe(0);
  writeFiles(repo, {
    [`specrule/changes/${changeId}/specs/auth/spec.md`]: [
      '## ADDED Requirements',
      '### Requirement: Auth Check',
      '#### Scenario [S1]: Valid token accepted',
      '- **GIVEN** valid input',
      '- **WHEN** verified',
      '- **THEN** succeeds',
      '#### Scenario [S2]: Invalid token rejected',
      '- **GIVEN** bad input',
      '- **WHEN** verified',
      '- **THEN** rejects',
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

describe('v0.6.1: Polyglot Probe Mounting, Python unittest Fallback & Subagent Playbook', () => {
  it('[P1] runs Python .probes/ via stdlib unittest fallback without pytest and leaves no __pycache__ pollution', () => {
    const repo = initGitRepo({
      'src/__init__.py': '',
      'src/auth.py': 'def verify(token: str) -> bool:\n    return isinstance(token, str) and token.startswith("ok_")\n'
    });
    setupBasicChange(repo, 'py-auth');

    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(
        /testCommand:\s*(?:""|'')/,
        'testCommand: "python -m unittest discover -s tests"'
      ),
      'utf8'
    );

    writeFiles(repo, {
      'specrule/changes/py-auth/.probes/__sr_probe_auth.py': [
        'import unittest',
        'from src.auth import verify',
        '',
        'class SrProbeAuthTest(unittest.TestCase):',
        '    # [S1]',
        '    def test_s1_valid(self):',
        '        self.assertTrue(verify("ok_123"))',
        '',
        '    # [S2]',
        '    def test_s2_invalid(self):',
        '        self.assertFalse(verify(""))',
        '        self.assertFalse(verify("bad_123"))'
      ].join('\n') + '\n'
    });

    const probeRes = runBin(['probe', 'py-auth', '--json'], repo);
    expect(probeRes.status).toBe(0);
    const parsed = JSON.parse(probeRes.stdout) as { passed: boolean; receipt: { exitCode: number; caseCount: number } };
    expect(parsed.passed).toBe(true);
    expect(parsed.receipt.exitCode).toBe(0);
    expect(parsed.receipt.caseCount).toBe(2);
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'py-auth', '.probes', '__pycache__'))).toBe(false);
  });

  it('[P2] mounts Rust .rs probes into tests/sr_probe_exec_*.rs without mutating Cargo.toml and cleans up created dir in finally', () => {
    const cargoToml = '[package]\nname = "demo"\nversion = "0.1.0"\nedition = "2021"\n';
    const repo = initGitRepo({
      'Cargo.toml': cargoToml,
      'src/lib.rs': 'pub fn ok() -> bool { true }\n'
    });
    setupBasicChange(repo, 'rs-auth');

    writeFiles(repo, {
      'specrule/changes/rs-auth/.probes/__sr_probe_auth.rs': [
        'use demo::ok;',
        '// [S1]',
        '#[test]',
        'fn test_s1() { assert!(ok()); }',
        '// [S2]',
        '#[test]',
        'fn test_s2() { assert_eq!(1 + 1, 2); }'
      ].join('\n') + '\n'
    });

    // Cross-platform probe command verifying temp integration file is mounted under tests/ during execution
    const checkCmd = `"${process.execPath}" -e "const fs=require('fs'); const files=fs.readdirSync('tests').filter(f=>/^sr_probe_exec_[0-9a-f]+\\.rs$/.test(f)); if(files.length!==1) process.exit(2); console.log(files[0]);"`;
    const failCmd = `"${process.execPath}" -e "const fs=require('fs'); const files=fs.readdirSync('tests').filter(f=>/^sr_probe_exec_[0-9a-f]+\\.rs$/.test(f)); process.exit(files.length===1 ? 3 : 9);"`;
    trustVerificationCommands(repo, [checkCmd, failCmd]);
    const okRes = runBin(['probe', 'rs-auth', '--cmd', checkCmd, '--json'], repo);
    expect(okRes.status).toBe(0);
    // Temp file AND newly created empty tests/ dir must be cleaned in finally
    expect(fs.existsSync(path.join(repo, 'tests'))).toBe(false);
    expect(fs.readFileSync(path.join(repo, 'Cargo.toml'), 'utf8')).toBe(cargoToml);

    // Even when command FAILS, finally MUST still clean up mounted temp file
    const failRes = runBin(['probe', 'rs-auth', '--cmd', failCmd], repo);
    expect(failRes.status).not.toBe(0);
    expect(fs.existsSync(path.join(repo, 'tests'))).toBe(false);
  });

  it('[P3] enforces probeTargetDir / specrule-probe-dir containment, Java class-collision protection, and actionable fail-closed override guidance', () => {
    const repo = initGitRepo({
      'App.csproj': '<Project Sdk="Microsoft.NET.Sdk"></Project>\n',
      'MyApp.Tests/Existing.cs': '// existing tracked test\n',
      'src/test/java/ExistingProbeTest.java': 'public class ExistingProbeTest {}\n'
    });
    setupBasicChange(repo, 'cs-auth');

    // (d) Unconfigured compiled C# probe -> PROBE_RUNNER_REQUIRED with both probeTargetDir/--cmd AND --override-tier standard
    writeFiles(repo, {
      'specrule/changes/cs-auth/.probes/__sr_probe_cs.cs': [
        'using MyApp.Auth;',
        '// [S1]',
        '[Fact]',
        'public void S1() { Assert.True(AuthService.Verify("ok_1")); }',
        '// [S2]',
        '[Fact]',
        'public void S2() { Assert.False(AuthService.Verify("")); }'
      ].join('\n') + '\n'
    });
    const uncfg = runBin(['probe', 'cs-auth'], repo);
    expect(uncfg.status).not.toBe(0);
    expect(uncfg.combined).toContain('PROBE_RUNNER_REQUIRED');
    expect(uncfg.combined).toContain('probeTargetDir');
    expect(uncfg.combined).toContain('--tier standard');
    expect(uncfg.combined).toContain('--override-tier');

    // (c) Path traversal directive `../outside` and forbidden `.git` rejected fail-closed
    writeFiles(repo, {
      'specrule/changes/cs-auth/.probes/__sr_probe_cs.cs': [
        '// specrule-probe-dir: ../outside',
        'using MyApp.Auth;',
        '// [S1]',
        '[Fact]',
        'public void S1() { Assert.True(AuthService.Verify("ok_1")); }',
        '// [S2]',
        '[Fact]',
        'public void S2() { Assert.False(AuthService.Verify("")); }'
      ].join('\n') + '\n'
    });
    const trav = runBin(['probe', 'cs-auth', '--cmd', `"${process.execPath}" -e "process.exit(0)"`], repo);
    expect(trav.status).not.toBe(0);

    writeFiles(repo, {
      'specrule/changes/cs-auth/.probes/__sr_probe_cs.cs': [
        '// specrule-probe-dir: .git',
        'using MyApp.Auth;',
        '// [S1]',
        '[Fact]',
        'public void S1() { Assert.True(AuthService.Verify("ok_1")); }',
        '// [S2]',
        '[Fact]',
        'public void S2() { Assert.False(AuthService.Verify("")); }'
      ].join('\n') + '\n'
    });
    const gitDirBlocked = runBin(['probe', 'cs-auth', '--cmd', `"${process.execPath}" -e "process.exit(0)"`], repo);
    expect(gitDirBlocked.status).not.toBe(0);

    // (a) Valid directive mounts SrProbeExec_*.cs inside MyApp.Tests/ and cleans in finally preserving Existing.cs
    writeFiles(repo, {
      'specrule/changes/cs-auth/.probes/__sr_probe_cs.cs': [
        '// specrule-probe-dir: MyApp.Tests',
        'using MyApp.Auth;',
        '// [S1]',
        '[Fact]',
        'public void S1() { Assert.True(AuthService.Verify("ok_1")); }',
        '// [S2]',
        '[Fact]',
        'public void S2() { Assert.False(AuthService.Verify("")); }'
      ].join('\n') + '\n'
    });
    const csCheck = `"${process.execPath}" -e "const fs=require('fs'); const hits=fs.readdirSync('MyApp.Tests').filter(f=>/^SrProbeExec_[0-9a-f]+\\.cs$/.test(f)); if(hits.length!==1) process.exit(2);"`;
    const exitZeroCmd = `"${process.execPath}" -e "process.exit(0)"`;
    trustVerificationCommands(repo, [csCheck, exitZeroCmd]);
    const csOk = runBin(['probe', 'cs-auth', '--cmd', csCheck, '--json'], repo);
    expect(csOk.status).toBe(0);
    expect(fs.readdirSync(path.join(repo, 'MyApp.Tests'))).toEqual(['Existing.cs']);

    // (b) Java public class collision with existing file MUST fail closed without overwriting ExistingProbeTest.java
    fs.rmSync(path.join(repo, 'specrule', 'changes', 'cs-auth', '.probes', '__sr_probe_cs.cs'));
    writeFiles(repo, {
      'specrule/changes/cs-auth/.probes/__sr_probe_java.java': [
        '// specrule-probe-dir: src/test/java',
        'import com.example.auth.TokenService;',
        'public class ExistingProbeTest {',
        '  // [S1]',
        '  @Test void s1() { Assertions.assertTrue(TokenService.verify("ok_1")); }',
        '  // [S2]',
        '  @Test void s2() { Assertions.assertFalse(TokenService.verify("")); }',
        '}'
      ].join('\n') + '\n'
    });
    const javaCol = runBin(['probe', 'cs-auth', '--cmd', `"${process.execPath}" -e "process.exit(0)"`], repo);
    expect(javaCol.status).not.toBe(0);
    expect(fs.readFileSync(path.join(repo, 'src', 'test', 'java', 'ExistingProbeTest.java'), 'utf8')).toBe(
      'public class ExistingProbeTest {}\n'
    );
  });

  it('[P4] ships on-demand host-agnostic subagent-playbook.md wired into execute/worktree/review skills without adding new top-level skill dirs or CLI commands', () => {
    const playbookPath = path.join(pkgRoot, 'skills', 'specrule-execute', 'references', 'subagent-playbook.md');
    expect(fs.existsSync(playbookPath)).toBe(true);
    const playbook = fs.readFileSync(playbookPath, 'utf8');
    expect(playbook).toMatch(/1-2|1–2/);
    expect(playbook).toMatch(/\[files:\]|--touch/);
    expect(playbook).toMatch(/retry|escalat/i);

    const execSkill = fs.readFileSync(path.join(pkgRoot, 'skills', 'specrule-execute', 'SKILL.md'), 'utf8');
    const wtSkill = fs.readFileSync(path.join(pkgRoot, 'skills', 'specrule-worktree', 'SKILL.md'), 'utf8');
    const revSkill = fs.readFileSync(path.join(pkgRoot, 'skills', 'specrule-review', 'SKILL.md'), 'utf8');
    expect(execSkill).toContain('references/implementer-prompt.md');
    expect(execSkill).toContain('references/subagent-playbook.md');
    expect(wtSkill).toContain('subagent-playbook.md');
    expect(revSkill).toContain('references/spec-reviewer-prompt.md');
    expect(revSkill).toContain('references/quality-reviewer-prompt.md');

    const skillDirs = fs.readdirSync(path.join(pkgRoot, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory());
    expect(skillDirs.length).toBe(10);
    expect(createProgram().commands.length).toBeLessThanOrEqual(23);
  });

  it('[P5] refuses executing untrusted verification.probeCommand from config.yaml until locally trusted', () => {
    const repo = initGitRepo({ 'MyApp.Tests/Keep.cs': '// keep\n' });
    setupBasicChange(repo, 'untrusted-probe');

    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    const markerFile = path.join(repo, 'should-not-exist.txt');
    const probeCmd = `"${process.execPath}" -e "require('fs').writeFileSync('should-not-exist.txt','ran')"`;
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(
        /inputs:\s*\[\]/,
        `inputs: []\n  probeTargetDir: "MyApp.Tests"\n  probeCommand: ${JSON.stringify(probeCmd)}`
      ),
      'utf8'
    );
    writeFiles(repo, {
      'specrule/changes/untrusted-probe/.probes/__sr_probe_cs.cs': [
        'using MyApp.Auth;',
        '// [S1]',
        '[Fact]',
        'public void S1() { Assert.True(AuthService.Verify("ok_1")); }',
        '// [S2]',
        '[Fact]',
        'public void S2() { Assert.False(AuthService.Verify("")); }'
      ].join('\n') + '\n'
    });

    // Untrusted config.yaml probeCommand MUST NOT run
    const blocked = runBin(['probe', 'untrusted-probe'], repo);
    expect(blocked.status).not.toBe(0);
    expect(fs.existsSync(markerFile)).toBe(false);

    // Once trusted locally, a benign probeCommand runs and cleans up mounted temp file
    const safeCmd = `"${process.execPath}" -e "const fs=require('fs'); process.exit(fs.readdirSync('MyApp.Tests').some(f=>/^SrProbeExec_/.test(f))?0:2)"`;
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(
        /probeCommand:.*$/m,
        `probeCommand: ${JSON.stringify(safeCmd)}`
      ),
      'utf8'
    );
    trustVerificationCommands(repo, [safeCmd]);
    const ok = runBin(['probe', 'untrusted-probe', '--json'], repo);
    expect(ok.status).toBe(0);
    expect(fs.readdirSync(path.join(repo, 'MyApp.Tests'))).toEqual(['Keep.cs']);
  });

  it('[P1] fails closed on Python unittest 0-tests discovery, ignores metacharacter probe filenames, and rejects multi-lang tautologies', () => {
    const repo = initGitRepo({
      'src/__init__.py': '',
      'src/auth.py': 'def verify(token: str) -> bool:\n    return token == "ok"\n'
    });
    setupBasicChange(repo, 'py-edge');

    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(
        /testCommand:\s*(?:""|'')/,
        'testCommand: "python -m unittest discover -s tests"'
      ),
      'utf8'
    );

    // 1. Unsafe shell-metacharacter filename is NOT recognized as a valid probe file
    writeFiles(repo, {
      'specrule/changes/py-edge/.probes/__sr_probe_bad name.py': [
        'import unittest',
        'from src.auth import verify',
        'class Bad(unittest.TestCase):',
        '    # [S1]',
        '    def test_s1(self): self.assertTrue(verify("ok"))',
        '    # [S2]',
        '    def test_s2(self): self.assertFalse(verify(""))'
      ].join('\n') + '\n'
    });
    const metaReject = runBin(['probe', 'py-edge'], repo);
    expect(metaReject.status).not.toBe(0);
    expect(metaReject.combined).toContain('PROBE_INVALID');
    fs.rmSync(path.join(repo, 'specrule', 'changes', 'py-edge', '.probes', '__sr_probe_bad name.py'));

    // 2. Pure constant Python tautology assertions rejected
    writeFiles(repo, {
      'specrule/changes/py-edge/.probes/__sr_probe_taut.py': [
        'import unittest',
        'from src.auth import verify',
        'class Taut(unittest.TestCase):',
        '    # [S1]',
        '    def test_s1(self): self.assertTrue(True)',
        '    # [S2]',
        '    def test_s2(self): self.assertFalse(False)'
      ].join('\n') + '\n'
    });
    const tautReject = runBin(['probe', 'py-edge'], repo);
    expect(tautReject.status).not.toBe(0);
    expect(tautReject.combined).toContain('PROBE_INVALID');
    fs.rmSync(path.join(repo, 'specrule', 'changes', 'py-edge', '.probes', '__sr_probe_taut.py'));

    // 3. Plain pytest-style functions under unittest discover 0 tests -> MUST fail closed (non-zero, exit 5)
    writeFiles(repo, {
      'specrule/changes/py-edge/.probes/__sr_probe_zero.py': [
        'from src.auth import verify',
        '# [S1]',
        'def test_s1():',
        '    assert verify("ok")',
        '# [S2]',
        'def test_s2():',
        '    assert not verify("")'
      ].join('\n') + '\n'
    });
    const zeroRes = runBin(['probe', 'py-edge', '--json'], repo);
    expect(zeroRes.status).not.toBe(0);
    const parsedZero = JSON.parse(zeroRes.stdout) as { passed: boolean; receipt: { exitCode: number } };
    expect(parsedZero.passed).toBe(false);
    expect(parsedZero.receipt.exitCode).toBe(5);
  });

  it('[P2] preserves existing Rust tests/ dir, rejects virtual Cargo [workspace] auto-mount, and blocks custom dir without --cmd', () => {
    // 1. Existing tests/existing.rs MUST remain intact after finally cleanup
    const pkgRepo = initGitRepo({
      'Cargo.toml': '[package]\nname = "demo"\nversion = "0.1.0"\nedition = "2021"\n',
      'src/lib.rs': 'pub fn ok() -> bool { true }\n',
      'tests/existing.rs': '// keep existing integration test\n'
    });
    setupBasicChange(pkgRepo, 'rs-keep');
    writeFiles(pkgRepo, {
      'specrule/changes/rs-keep/.probes/__sr_probe_keep.rs': [
        'use demo::ok;',
        '// [S1]',
        '#[test]',
        'fn test_s1() { assert!(ok()); }',
        '// [S2]',
        '#[test]',
        'fn test_s2() { assert!(!false || ok()); }'
      ].join('\n') + '\n'
    });
    const keepCmd = `"${process.execPath}" -e "const fs=require('fs'); const f=fs.readdirSync('tests'); if(!f.includes('existing.rs')||!f.some(x=>/^sr_probe_exec_/.test(x))) process.exit(2);"`;
    trustVerificationCommands(pkgRepo, [keepCmd]);
    const keepRes = runBin(['probe', 'rs-keep', '--cmd', keepCmd], pkgRepo);
    expect(keepRes.status).toBe(0);
    expect(fs.readdirSync(path.join(pkgRepo, 'tests'))).toEqual(['existing.rs']);

    // 2. Virtual [workspace] Cargo.toml without [package] MUST NOT auto-create tests/ or guess cargo test
    const wsRepo = initGitRepo({
      'Cargo.toml': '[workspace]\nmembers = ["crates/core"]\n',
      'crates/core/src/lib.rs': 'pub fn ok() -> bool { true }\n',
      'crates/core/tests/keep.rs': '// keep\n'
    });
    setupBasicChange(wsRepo, 'rs-ws');
    writeFiles(wsRepo, {
      'specrule/changes/rs-ws/.probes/__sr_probe_ws.rs': [
        'use core_lib::ok;',
        '// [S1]',
        '#[test]',
        'fn test_s1() { assert!(ok()); }',
        '// [S2]',
        '#[test]',
        'fn test_s2() { assert_eq!(ok(), true); }'
      ].join('\n') + '\n'
    });
    const wsRes = runBin(['probe', 'rs-ws'], wsRepo);
    expect(wsRes.status).not.toBe(0);
    expect(wsRes.combined).toContain('PROBE_RUNNER_REQUIRED');
    expect(wsRes.combined).toContain('cargo test sr_probe');
    expect(fs.existsSync(path.join(wsRepo, 'tests'))).toBe(false);

    // 3. Non-root custom probeTargetDir in Rust without --cmd MUST fail closed (not run root cargo test --test)
    writeFiles(wsRepo, {
      'specrule/changes/rs-ws/.probes/__sr_probe_ws.rs': [
        '// specrule-probe-dir: crates/core/tests',
        'use core_lib::ok;',
        '// [S1]',
        '#[test]',
        'fn test_s1() { assert!(ok()); }',
        '// [S2]',
        '#[test]',
        'fn test_s2() { assert_eq!(ok(), true); }'
      ].join('\n') + '\n'
    });
    const customNoCmd = runBin(['probe', 'rs-ws'], wsRepo);
    expect(customNoCmd.status).not.toBe(0);
    expect(customNoCmd.combined).toContain('PROBE_RUNNER_REQUIRED');
    expect(fs.readdirSync(path.join(wsRepo, 'crates', 'core', 'tests'))).toEqual(['keep.rs']);
  });

  it('[P3] aligns Java package subdirs, ignores string-literal fake classes, rejects reserved names & symlink targets', () => {
    const repo = initGitRepo({
      'src/test/java/.gitkeep': ''
    });
    setupBasicChange(repo, 'java-pkg');

    // 1. Java with `package com.example.auth;` + string literal `"public class Fake"` mounts real AuthProbeTest.java in package dir and cleans created dirs in finally
    writeFiles(repo, {
      'specrule/changes/java-pkg/.probes/__sr_probe_java.java': [
        '// specrule-probe-dir: src/test/java',
        'package com.example.auth;',
        'import com.example.auth.TokenService;',
        'public class AuthProbeTest {',
        '  // [S1]',
        '  @Test void s1() { String decoy = "public class Fake"; Assertions.assertTrue(TokenService.verify(decoy)); }',
        '  // [S2]',
        '  @Test void s2() { Assertions.assertFalse(TokenService.verify("")); }',
        '}'
      ].join('\n') + '\n'
    });
    const javaCheck = `"${process.execPath}" -e "const fs=require('fs'); if(!fs.existsSync('src/test/java/com/example/auth/AuthProbeTest.java')) process.exit(2);"`;
    const exitZeroCmd = `"${process.execPath}" -e "process.exit(0)"`;
    trustVerificationCommands(repo, [javaCheck, exitZeroCmd]);
    const javaOk = runBin(['probe', 'java-pkg', '--cmd', javaCheck, '--json'], repo);
    expect(javaOk.status).toBe(0);
    expect(fs.existsSync(path.join(repo, 'src', 'test', 'java', 'com'))).toBe(false);

    // 2. Windows reserved device name `CON` as Java public class MUST be rejected fail-closed
    writeFiles(repo, {
      'specrule/changes/java-pkg/.probes/__sr_probe_java.java': [
        '// specrule-probe-dir: src/test/java',
        'import com.example.auth.TokenService;',
        'public class CON {',
        '  // [S1]',
        '  @Test void s1() { Assertions.assertTrue(TokenService.verify("ok")); }',
        '  // [S2]',
        '  @Test void s2() { Assertions.assertFalse(TokenService.verify("")); }',
        '}'
      ].join('\n') + '\n'
    });
    const resCon = runBin(['probe', 'java-pkg', '--cmd', `"${process.execPath}" -e "process.exit(0)"`], repo);
    expect(resCon.status).not.toBe(0);
    expect(resCon.combined).toContain('PROBE_INVALID');

    // 3. Symlink/junction target directory pointing outside repo MUST be rejected fail-closed
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-outside-'));
    tmpDirs.push(outsideDir);
    const linkDir = path.join(repo, 'linked-tests');
    fs.symlinkSync(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
    writeFiles(repo, {
      'specrule/changes/java-pkg/.probes/__sr_probe_java.java': [
        '// specrule-probe-dir: linked-tests',
        'import com.example.auth.TokenService;',
        'public class SafeProbeTest {',
        '  // [S1]',
        '  @Test void s1() { Assertions.assertTrue(TokenService.verify("ok")); }',
        '  // [S2]',
        '  @Test void s2() { Assertions.assertFalse(TokenService.verify("")); }',
        '}'
      ].join('\n') + '\n'
    });
    const symBlocked = runBin(['probe', 'java-pkg', '--cmd', `"${process.execPath}" -e "process.exit(0)"`], repo);
    expect(symBlocked.status).not.toBe(0);
    expect(symBlocked.combined).toContain('PROBE_INVALID');
    expect(fs.readdirSync(outsideDir)).toEqual([]);
  });

  it('[P4] syncs subagent-playbook.md identically into .agents/skills and .claude/skills alongside existing prompt references', () => {
    const repo = initGitRepo({ 'README.md': '# demo\n' });
    expect(runBin(['init', '--yes', '--tools', 'claude,codex'], repo).status).toBe(0);

    const srcPlaybook = fs.readFileSync(
      path.join(pkgRoot, 'skills', 'specrule-execute', 'references', 'subagent-playbook.md'),
      'utf8'
    );
    const agentsCopy = path.join(repo, '.agents', 'skills', 'specrule-execute', 'references', 'subagent-playbook.md');
    const claudeCopy = path.join(repo, '.claude', 'skills', 'specrule-execute', 'references', 'subagent-playbook.md');
    expect(fs.existsSync(agentsCopy)).toBe(true);
    expect(fs.existsSync(claudeCopy)).toBe(true);
    expect(fs.readFileSync(agentsCopy, 'utf8')).toBe(srcPlaybook);
    expect(fs.readFileSync(claudeCopy, 'utf8')).toBe(srcPlaybook);
    expect(
      fs.existsSync(path.join(repo, '.claude', 'skills', 'specrule-execute', 'references', 'implementer-prompt.md'))
    ).toBe(true);
    expect(
      fs.existsSync(path.join(repo, '.claude', 'skills', 'specrule-review', 'references', 'quality-reviewer-prompt.md'))
    ).toBe(true);
  });

  it('[P5] exits 3 with VERIFY_COMMANDS_UNTRUSTED on untrusted probeCommand, decouples routine verify, and unlocks via probe --trust or verify --trust', () => {
    const repo = initGitRepo({ 'MyApp.Tests/Keep.cs': '// keep\n' });
    setupBasicChange(repo, 'trust-flow');

    const testCmd = `"${process.execPath}" -e "process.exit(0)"`;
    const probeCmd = `"${process.execPath}" -e "const fs=require('fs'); process.exit(fs.readdirSync('MyApp.Tests').some(f=>/^SrProbeExec_/.test(f))?0:2)"`;
    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8')
        .replace(/testCommand:\s*(?:""|'')/, `testCommand: ${JSON.stringify(testCmd)}`)
        .replace(/inputs:\s*\[\]/, `inputs: []\n  probeTargetDir: "MyApp.Tests"\n  probeCommand: ${JSON.stringify(probeCmd)}`),
      'utf8'
    );
    writeFiles(repo, {
      'specrule/changes/trust-flow/.probes/__sr_probe_cs.cs': [
        'using MyApp.Auth;',
        '// [S1]',
        '[Fact]',
        'public void S1() { Assert.True(AuthService.Verify("ok_1")); }',
        '// [S2]',
        '[Fact]',
        'public void S2() { Assert.False(AuthService.Verify("")); }'
      ].join('\n') + '\n'
    });

    // 1. Pre-trusting ONLY testCommand keeps routine `verify` working even when untrusted probeCommand exists
    trustVerificationCommands(repo, [testCmd]);
    const verifyOk = runBin(['verify', 'trust-flow'], repo);
    expect(verifyOk.status).toBe(0);

    // 2. Running `probe` without trusting probeCommand fails closed with exit 3 + VERIFY_COMMANDS_UNTRUSTED
    const probeBlocked = runBin(['probe', 'trust-flow', '--json'], repo);
    expect(probeBlocked.status).toBe(3);
    const errJson = JSON.parse(probeBlocked.stdout) as { error: { code: string } };
    expect(errJson.error.code).toBe('VERIFY_COMMANDS_UNTRUSTED');

    // 3. `specrule probe <id> --trust` unlocks probeCommand while preserving previously trusted testCommand
    const probeTrusted = runBin(['probe', 'trust-flow', '--trust', '--json'], repo);
    expect(probeTrusted.status).toBe(0);
    const verifyStillOk = runBin(['verify', 'trust-flow'], repo);
    expect(verifyStillOk.status).toBe(0);
    expect(fs.readdirSync(path.join(repo, 'MyApp.Tests'))).toEqual(['Keep.cs']);
  });
});
