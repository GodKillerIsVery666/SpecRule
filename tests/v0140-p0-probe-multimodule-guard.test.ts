import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { runChangeProbes } from '../src/core/probe-runner/orchestrator.js';
import { assertProbeDirMatchesConfiguredCommand } from '../src/core/probe-runner/module-mismatch.js';
import { isProbeCommandCompatibleWithStack } from '../src/core/probe-runner/mount-helpers.js';
import { detectProbeRunnerCommand } from '../src/core/probe-runner/runner-detect.js';
import { isCargoTestCommand, verifyCargoProbeExecution } from '../src/core/probe-runner/rust-probe.js';
import { computeDiffToTestAudit } from '../src/core/traceability/diff-audit.js';
import { trustVerificationCommands } from '../src/core/trust.js';
import { createDefaultConfig } from '../src/core/config.js';

const tmpDirs: string[] = [];

function makeTempGitRepo(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function setupCargoVirtualWorkspace(dir: string): void {
  fs.writeFileSync(path.join(dir, '.gitignore'), 'target/\nCargo.lock\n', 'utf8');
  fs.mkdirSync(path.join(dir, 'crates', 'yinpan', 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'crates', 'yinpan', 'tests'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'crates', 'app-server', 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'crates', 'app-server', 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'Cargo.toml'),
    '[workspace]\nmembers = ["crates/*"]\nresolver = "2"\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'crates', 'yinpan', 'Cargo.toml'),
    '[package]\nname = "qimen-yinpan"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'crates', 'yinpan', 'src', 'lib.rs'),
    'pub fn calc() -> i32 { 42 }\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'crates', 'yinpan', 'tests', 'smoke.rs'),
    '#[test] fn smoke_ok() { assert_eq!(qimen_yinpan::calc(), 42); }\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'crates', 'app-server', 'Cargo.toml'),
    '[package]\nname = "qimen-server"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'crates', 'app-server', 'src', 'lib.rs'),
    'pub fn health(ok: bool) -> Result<&\'static str, &\'static str> {\n  if ok { Ok("UP") } else { Err("DOWN") }\n}\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'crates', 'app-server', 'tests', 'existing.rs'),
    '#[test] fn existing_ok() { assert!(qimen_server::health(true).is_ok()); }\n',
    'utf8'
  );
}

function seedChange(
  dir: string,
  changeId: string,
  probeName: string,
  probeContent: string,
  probeCmd?: string
): string {
  const changeDir = path.join(dir, 'specrule', 'changes', changeId);
  const probesDir = path.join(changeDir, '.probes');
  fs.mkdirSync(path.join(changeDir, 'specs', 'core'), { recursive: true });
  fs.mkdirSync(probesDir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'specrule', 'config.yaml'),
    [
      'version: 1',
      'language: zh-CN',
      'verification:',
      '  testCommand: "echo ok"',
      ...(probeCmd ? [`  probeCommand: ${JSON.stringify(probeCmd)}`] : []),
      ''
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(changeDir, '.specrule.yaml'),
    `id: ${changeId}\nmode: full\ncapabilities:\n  - core\n`,
    'utf8'
  );
  fs.writeFileSync(path.join(changeDir, 'proposal.md'), '# Proposal\n\nFix.\n', 'utf8');
  fs.writeFileSync(
    path.join(changeDir, 'specs', 'core', 'spec.md'),
    [
      '## ADDED Requirements',
      '### Requirement: Core',
      'SHALL work.',
      '#### Scenario [S1]: ok',
      '- **GIVEN** a',
      '- **WHEN** b',
      '- **THEN** c',
      '#### Scenario [S2]: err',
      '- **GIVEN** bad',
      '- **WHEN** b',
      '- **THEN** fail'
    ].join('\n'),
    'utf8'
  );
  const probeRel = `specrule/changes/${changeId}/.probes/${probeName}`;
  fs.writeFileSync(path.join(dir, ...probeRel.split('/')), probeContent, 'utf8');
  return probeRel;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.14.0 P0 multi-module probe guard & Rust exports coverage', () => {
  it('[S1] prefers native cargo test -p <crate> --test <stem> over single-module config.yaml probeCommand and ignores foreign stack commands', async () => {
    const repo = makeTempGitRepo('sr-p0-f004-s1-');
    setupCargoVirtualWorkspace(repo);
    const probeRel = seedChange(
      repo,
      'chg-s1',
      '__sr_probe_server.rs',
      [
        '// specrule-probe-dir: crates/app-server/tests',
        '// [S1]',
        '#[test] fn s1_up() { assert_eq!(qimen_server::health(true), Ok("UP")); }',
        '// [S2]',
        '#[test] fn s2_down() { assert_eq!(qimen_server::health(false), Err("DOWN")); }'
      ].join('\n') + '\n',
      'cargo test -p qimen-yinpan --tests'
    );
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    // Even when config.yaml specifies a single-module (or untrusted) probeCommand for another crate,
    // native precise runner MUST win and target `qimen-server` with `rustExpectedStems`.
    const cfg = loadConfig(repo);
    const plan = detectProbeRunnerCommand(repo, 'chg-s1', [probeRel], cfg);
    try {
      expect(plan.runnerKind).toBe('native');
      expect(plan.argv?.args.slice(0, 4)).toEqual(['test', '-p', 'qimen-server', '--test']);
      expect(plan.rustExpectedStems).toHaveLength(1);
      expect(plan.rustExpectedStems?.[0]).toMatch(/^sr_probe_exec_[0-9a-f]+$/);
    } finally {
      for (const f of plan.tempFiles) fs.rmSync(f, { force: true });
    }

    // Real end-to-end Cargo execution on the virtual workspace MUST succeed and preserve existing.rs
    const runRes = await runChangeProbes(repo, 'chg-s1', { timeoutMs: 120_000 });
    expect(runRes.passed).toBe(true);
    expect(runRes.receipt.runnerKind).toBe('native');
    expect(runRes.command).toContain('-p qimen-server --test sr_probe_exec_');
    expect(fs.readdirSync(path.join(repo, 'crates', 'app-server', 'tests'))).toEqual([
      'existing.rs'
    ]);

    // Polyglot safety: foreign stack probeCommand (mvn/gradle/dotnet/ctest) must NEVER be fed to .rs probes
    const nonCargoDir = makeTempGitRepo('sr-p0-poly-');
    fs.mkdirSync(path.join(nonCargoDir, 'custom', 'tests'), { recursive: true });
    const polyProbe = seedChange(
      nonCargoDir,
      'chg-poly',
      '__sr_probe_poly.rs',
      [
        '// specrule-probe-dir: custom/tests',
        '// [S1]',
        '#[test] fn s1() { assert_eq!(qimen_server::health(true), Ok("UP")); }',
        '// [S2]',
        '#[test] fn s2() { assert_eq!(qimen_server::health(false), Err("DOWN")); }'
      ].join('\n') + '\n',
      'mvn -pl service-a test'
    );
    expect(() => detectProbeRunnerCommand(nonCargoDir, 'chg-poly', [polyProbe], loadConfig(nonCargoDir))).toThrow(
      /PROBE_RUNNER_REQUIRED/
    );
  }, 120_000);

  it('[S2] blocks fake-green Cargo runs when mounted probe was not executed or ran 0 tests while keeping custom non-cargo --cmd intact', async () => {
    const repo = makeTempGitRepo('sr-p0-f004-s2-');
    setupCargoVirtualWorkspace(repo);
    const probeRel = seedChange(
      repo,
      'chg-s2',
      '__sr_probe_mismatch.rs',
      [
        '// specrule-probe-dir: crates/app-server/tests',
        '// [S1]',
        '#[test] fn s1_up() { assert_eq!(qimen_server::health(true), Ok("UP")); }',
        '// [S2]',
        '#[test] fn s2_down() { assert_eq!(qimen_server::health(false), Err("DOWN")); }'
      ].join('\n') + '\n'
    );
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    // 1. Explicit --cmd running another crate (`qimen-yinpan`, whose smoke.rs passes 1 test!) MUST fail with exitCode=5
    const wrongCrateCmd = 'cargo test -p qimen-yinpan --tests';
    trustVerificationCommands(repo, ['echo ok', wrongCrateCmd]);
    const wrongRes = await runChangeProbes(repo, 'chg-s2', {
      command: wrongCrateCmd,
      timeoutMs: 120_000
    });
    expect(wrongRes.passed).toBe(false);
    expect(wrongRes.receipt.exitCode).toBe(5);
    expect(wrongRes.outputTail).toContain('PROBE_INVALID');

    // 2. Mounted .rs file that passes static audit yet runs 0 Cargo tests (`#[cfg(feature = "never")]`) MUST fail with exitCode=5
    const zeroTestProbeRel = seedChange(
      repo,
      'chg-s2-zero',
      '__sr_probe_zero.rs',
      [
        '// specrule-probe-dir: crates/app-server/tests',
        '// [S1]',
        '#[cfg(feature = "never")]',
        '#[test]',
        'fn s1_never() { assert!(qimen_server::health(true).is_ok()); }',
        '// [S2]',
        '#[cfg(feature = "never")]',
        '#[test]',
        'fn s2_never() { assert!(qimen_server::health(false).is_err()); }'
      ].join('\n') + '\n'
    );
    expect(fs.existsSync(path.join(repo, zeroTestProbeRel))).toBe(true);
    const zeroRes = await runChangeProbes(repo, 'chg-s2-zero', { timeoutMs: 120_000 });
    expect(zeroRes.passed).toBe(false);
    expect(zeroRes.receipt.exitCode).toBe(5);
    expect(zeroRes.outputTail).toContain('PROBE_INVALID');

    // 3. Explicit non-cargo custom `--cmd` (like v061 `node -e ...`) MUST NOT populate rustExpectedStems or fail verification
    const customCheckCmd = `"${process.execPath}" -e "const fs=require('fs'); const f=fs.readdirSync('crates/app-server/tests'); process.exit(f.some(x=>/^sr_probe_exec_/.test(x))?0:2);"`;
    trustVerificationCommands(repo, ['echo ok', customCheckCmd]);
    const customPlan = detectProbeRunnerCommand(repo, 'chg-s2', [probeRel], loadConfig(repo), customCheckCmd);
    try {
      expect(customPlan.runnerKind).toBe('custom');
      expect(customPlan.rustExpectedStems).toBeUndefined();
    } finally {
      for (const f of customPlan.tempFiles) fs.rmSync(f, { force: true });
    }

    // 4. Multi-target Cargo output segmentation: smoke.rs 1 passed MUST NOT mask mounted stem 0 passed
    const fakeMultiOut = [
      '     Running tests/smoke.rs (target/debug/deps/smoke-1111)',
      '',
      'running 1 test',
      'test smoke_ok ... ok',
      '',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      '',
      '     Running tests/sr_probe_exec_deadbeef.rs (target/debug/deps/sr_probe_exec_deadbeef-2222)',
      '',
      'running 0 tests',
      '',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s'
    ].join('\n');
    expect(verifyCargoProbeExecution(fakeMultiOut, ['sr_probe_exec_deadbeef']).ok).toBe(false);

    const realMultiOut = fakeMultiOut
      .replace('running 0 tests', 'running 2 tests')
      .replace('ok. 0 passed;', 'ok. 2 passed;');
    expect(verifyCargoProbeExecution(realMultiOut, ['sr_probe_exec_deadbeef']).ok).toBe(true);
  }, 120_000);

  it('[S3] rejects cross-module // specrule-probe-dir vs configured probeCommand mismatches in Maven, Gradle, and C# while allowing root unscoped commands', () => {
    const repo = makeTempGitRepo('sr-p0-f004-s3-');
    fs.mkdirSync(path.join(repo, 'service-a', 'src', 'test', 'java'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'service-b', 'src', 'test', 'java'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'apps', 'api', 'src', 'test', 'kotlin'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'apps', 'worker', 'src', 'test', 'kotlin'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'Tests.Unit'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'Tests.Integration'), { recursive: true });

    const javaProbe = seedChange(
      repo,
      'chg-mvn',
      'SrProbeAuthTest.java',
      [
        '// specrule-probe-dir: service-b/src/test/java',
        'import com.acme.AuthService;',
        'public class SrProbeAuthTest {',
        '  // [S1]',
        '  @Test void s1() { Assertions.assertTrue(AuthService.ok()); }',
        '  // [S2]',
        '  @Test void s2() { Assertions.assertFalse(AuthService.fail()); }',
        '}'
      ].join('\n') + '\n'
    );
    const ktProbe = seedChange(
      repo,
      'chg-gradle',
      'SrProbeWorkerTest.kt',
      [
        '// specrule-probe-dir: apps/worker/src/test/kotlin',
        'import com.acme.Worker',
        'class SrProbeWorkerTest {',
        '  // [S1]',
        '  @Test fun s1() { assertTrue(Worker.run()) }',
        '  // [S2]',
        '  @Test fun s2() { assertFalse(Worker.fail()) }',
        '}'
      ].join('\n') + '\n'
    );
    const csProbe = seedChange(
      repo,
      'chg-cs',
      'SrProbeIntTests.cs',
      [
        '// specrule-probe-dir: Tests.Integration',
        'using Acme.Auth;',
        'public class SrProbeIntTests {',
        '  // [S1]',
        '  [Fact] public void S1() { Assert.True(Auth.Ok()); }',
        '  // [S2]',
        '  [Fact] public void S2() { Assert.False(Auth.Fail()); }',
        '}'
      ].join('\n') + '\n'
    );

    const cmdsToTrust = [
      'mvn -pl service-a test -Dtest=SrProbe*',
      'mvn --projects service-a test',
      'mvn -pl service-a,service-b test',
      'mvn test',
      './gradlew :apps:api:test --tests "SrProbe*"',
      './gradlew :apps:worker:test --tests "SrProbe*"',
      './gradlew test',
      'dotnet test Tests.Unit/Tests.Unit.csproj --filter SrProbe',
      'dotnet test Tests.Integration/Tests.Integration.csproj --filter SrProbe',
      'dotnet test',
      'dotnet test Demo.sln'
    ];
    trustVerificationCommands(repo, cmdsToTrust);

    // Mismatches MUST fail closed with PROBE_INVALID
    for (const [probe, cmd] of [
      [javaProbe, 'mvn -pl service-a test -Dtest=SrProbe*'],
      [javaProbe, 'mvn --projects service-a test'],
      [ktProbe, './gradlew :apps:api:test --tests "SrProbe*"'],
      [csProbe, 'dotnet test Tests.Unit/Tests.Unit.csproj --filter SrProbe']
    ] as const) {
      const cfg = createDefaultConfig({ verification: { testCommand: 'echo ok', probeCommand: cmd } });
      expect(() => detectProbeRunnerCommand(repo, 'chg-mismatch', [probe], cfg)).toThrow(
        /PROBE_INVALID/
      );
    }

    // Matching modules AND root unscoped commands MUST NOT false-positive
    for (const [probe, cmd] of [
      [javaProbe, 'mvn -pl service-a,service-b test'],
      [javaProbe, 'mvn test'],
      [ktProbe, './gradlew :apps:worker:test --tests "SrProbe*"'],
      [ktProbe, './gradlew test'],
      [csProbe, 'dotnet test Tests.Integration/Tests.Integration.csproj --filter SrProbe'],
      [csProbe, 'dotnet test'],
      [csProbe, 'dotnet test Demo.sln']
    ] as const) {
      const cfg = createDefaultConfig({ verification: { testCommand: 'echo ok', probeCommand: cmd } });
      const plan = detectProbeRunnerCommand(repo, 'chg-ok', [probe], cfg);
      try {
        expect(plan.runnerKind).toBe('configured');
      } finally {
        for (const f of plan.tempFiles) fs.rmSync(f, { force: true });
      }
    }
  });

  it('[S4] recognizes Rust pub exported symbols in Exports Coverage while excluding restricted visibility and comments/strings', () => {
    const repo = makeTempGitRepo('sr-p0-f002-s4-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'Cargo.toml'),
      '[package]\nname = "demo_exports"\nversion = "0.1.0"\nedition = "2021"\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'src', 'lib.rs'), '// initial\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'tests', 'basic.rs'), '// initial\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    fs.writeFileSync(
      path.join(repo, 'src', 'lib.rs'),
      [
        '// pub fn comment_decoy() {}',
        '/// pub struct DocDecoy;',
        '/* pub enum BlockDecoy { A } */',
        'pub fn public_sync() {}',
        'pub async fn public_async() {}',
        'pub unsafe fn public_unsafe() {}',
        'pub const fn public_const_fn() -> usize { 1 }',
        'pub extern "C" fn public_extern() {}',
        'pub struct PublicStruct { pub field_not_item: i32 }',
        'pub enum PublicEnum { A }',
        'pub trait PublicTrait {}',
        'pub type PublicAlias = usize;',
        'pub const PUBLIC_CONST: usize = 7;',
        'pub static PUBLIC_STATIC: i32 = 9;',
        'pub(crate) fn crate_only() {}',
        'pub(super) struct SuperOnly;',
        'pub(in crate::inner) enum InOnly { X }',
        'pub (crate) fn spaced_crate_only() {}',
        'pub fn has_string_decoy() -> &\'static str { let _ = r#"pub fn raw_str_decoy() {}"#; "pub trait StrDecoy {}" }'
      ].join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'tests', 'basic.rs'),
      [
        '#[test]',
        'fn covers_some_exports() {',
        '  demo_exports::public_sync();',
        '  let _ = demo_exports::public_const_fn();',
        '  let _ = demo_exports::PUBLIC_CONST;',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );

    const audit = computeDiffToTestAudit(repo);
    expect(audit.exportedSymbols).toEqual([
      'PUBLIC_CONST',
      'PUBLIC_STATIC',
      'PublicAlias',
      'PublicEnum',
      'PublicStruct',
      'PublicTrait',
      'has_string_decoy',
      'public_async',
      'public_const_fn',
      'public_extern',
      'public_sync',
      'public_unsafe'
    ]);
    expect(audit.referencedExports).toEqual(['PUBLIC_CONST', 'public_const_fn', 'public_sync']);
    expect(audit.summaryLines[0]).toContain('Exports Coverage: 3/12');
  });

  it('[S2] R1 Group 1: recognizes Cargo global flags, alias t, env/rustup wrappers, and blocks cargo test -q/--quiet', () => {
    for (const cmd of [
      'env -u RUSTFLAGS cargo --manifest-path Cargo.toml --color always t',
      'cross-env RUST_LOG=debug rustup run stable cargo --config build.jobs=1 -C target-cpu=native test',
      'sh -c "cargo --frozen --locked --offline --target-dir target t"'
    ]) {
      expect(isCargoTestCommand(cmd)).toBe(true);
    }

    const repo = makeTempGitRepo('sr-p0-r1-g1-');
    setupCargoVirtualWorkspace(repo);
    const probeRel = seedChange(
      repo,
      'chg-q',
      '__sr_probe_q.rs',
      [
        '// specrule-probe-dir: crates/app-server/tests',
        '// [S1]',
        '#[test] fn s1() { assert_eq!(qimen_server::health(true), Ok("UP")); }',
        '// [S2]',
        '#[test] fn s2() { assert_eq!(qimen_server::health(false), Err("DOWN")); }'
      ].join('\n') + '\n'
    );
    const quietCustom = 'cargo test -p qimen-server -q';
    trustVerificationCommands(repo, ['echo ok', quietCustom]);
    expect(() =>
      detectProbeRunnerCommand(repo, 'chg-q', [probeRel], loadConfig(repo), quietCustom)
    ).toThrow(/PROBE_INVALID/);
  });

  it('[S2] R1 Group 2: blocks stdout-spoofed Running headers, missing paren/running lines, partial failures, and global FAILED in verifyCargoProbeExecution', () => {
    const spoofedCombined = [
      '     Running tests/smoke.rs (target/debug/deps/smoke-1111)',
      '',
      'running 1 test',
      'Running tests/sr_probe_exec_deadbeef.rs (target/debug/deps/sr_probe_exec_deadbeef-2222)',
      'running 2 tests',
      'test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      'test smoke_ok ... ok',
      '',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s'
    ].join('\n');
    const realStderrWithoutProbe =
      '     Running tests/smoke.rs (target/debug/deps/smoke-1111)\n';
    expect(
      verifyCargoProbeExecution(spoofedCombined, ['sr_probe_exec_deadbeef'], realStderrWithoutProbe).ok
    ).toBe(false);

    // Missing artifact `(path)` after `.rs`
    const noParen = [
      '     Running tests/sr_probe_exec_deadbeef.rs',
      'running 1 test',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out'
    ].join('\n');
    expect(verifyCargoProbeExecution(noParen, ['sr_probe_exec_deadbeef']).ok).toBe(false);

    // Missing `^running N test` line
    const noRunningLine = [
      '     Running tests/sr_probe_exec_deadbeef.rs (target/debug/deps/sr_probe_exec_deadbeef-2222)',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out'
    ].join('\n');
    expect(verifyCargoProbeExecution(noRunningLine, ['sr_probe_exec_deadbeef']).ok).toBe(false);

    // One passing section + one failing/0-test section for same stem OR global FAILED MUST fail
    const partialFail = [
      '     Running tests/sr_probe_exec_deadbeef.rs (target/debug/deps/sr_probe_exec_deadbeef-1)',
      'running 1 test',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out',
      '     Running tests/sr_probe_exec_deadbeef.rs (target/debug/deps/sr_probe_exec_deadbeef-2)',
      'running 0 tests',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out'
    ].join('\n');
    expect(verifyCargoProbeExecution(partialFail, ['sr_probe_exec_deadbeef']).ok).toBe(false);

    const globalFailed = [
      '     Running tests/sr_probe_exec_deadbeef.rs (target/debug/deps/sr_probe_exec_deadbeef-1)',
      'running 1 test',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out',
      'test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out'
    ].join('\n');
    expect(verifyCargoProbeExecution(globalFailed, ['sr_probe_exec_deadbeef']).ok).toBe(false);
  });

  it('[S4] R1 Group 3: handles multi-line /* ... */ block comments across unchanged lines and r# raw identifiers in Rust exports', () => {
    const repo = makeTempGitRepo('sr-p0-r1-g3-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', 'lib.rs'),
      [
        '/* existing multi-line block comment start',
        '   keep untouched line',
        '   end later */',
        'pub fn untouched_base() {}'
      ].join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'tests', 'raw_id.rs'), '#[test] fn t() { let _ = demo::r#match_new(); }\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    // Edit adds a line INSIDE the pre-existing `/* ... */` block AND adds `pub fn r#match_new()` outside
    fs.writeFileSync(
      path.join(repo, 'src', 'lib.rs'),
      [
        '/* existing multi-line block comment start',
        'pub fn inside_existing_block_comment() {}',
        '   keep untouched line',
        '   end later */',
        'pub fn untouched_base() {}',
        'pub fn r#match_new() {}'
      ].join('\n') + '\n',
      'utf8'
    );

    const audit = computeDiffToTestAudit(repo);
    expect(audit.exportedSymbols).toEqual(['r#match_new']);
    expect(audit.exportedSymbols).not.toContain('r');
    expect(audit.exportedSymbols).not.toContain('inside_existing_block_comment');
    expect(audit.referencedExports).toEqual(['r#match_new']);
  });

  it('[S3] R1 Group 4: covers path normalization, Maven :artifact/!exclude/-f .XML/FQN/-am, C# positional dir/--roll-forward/MSBuild flags, and sh -c wrappers', () => {
    const repo = makeTempGitRepo('sr-p0-r1-g4-');
    fs.mkdirSync(path.join(repo, 'apps', 'sub'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'service-a', 'src', 'test', 'java'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'service-b', 'src', 'test', 'java'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'Tests.Unit'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'Tests.Integration'), { recursive: true });

    const javaA = seedChange(
      repo,
      'chg-g4-a',
      'SrProbeATest.java',
      '// specrule-probe-dir: service-a/src/test/java\nimport com.acme.A;\npublic class SrProbeATest { @Test void s1() { Assertions.assertTrue(A.ok()); } @Test void s2() { Assertions.assertFalse(A.no()); } }\n'
    );
    const javaB = seedChange(
      repo,
      'chg-g4-b',
      'SrProbeBTest.java',
      '// specrule-probe-dir: service-b/src/test/java\nimport com.acme.B;\npublic class SrProbeBTest { @Test void s1() { Assertions.assertTrue(B.ok()); } @Test void s2() { Assertions.assertFalse(B.no()); } }\n'
    );
    const csInt = seedChange(
      repo,
      'chg-g4-cs',
      'SrProbeCsTests.cs',
      '// specrule-probe-dir: Tests.Integration\nusing Acme;\npublic class SrProbeCsTests { [Fact] public void S1() { Assert.True(C.Ok()); } [Fact] public void S2() { Assert.False(C.No()); } }\n'
    );

    const cmds = [
      'mvn -pl ./apps/../service-a test',
      'mvn -pl :service-a org.apache.maven.plugins:maven-surefire-plugin:3.2.5:test',
      'mvn -pl !service-b test',
      'mvn -f service-a/POM.XML test',
      'mvn -pl service-a -am test',
      'sh -c "mvn -pl service-a test"',
      'dotnet test Tests.Unit',
      'dotnet test --roll-forward Major Tests.Unit/Tests.Unit.csproj /m /bl /nologo'
    ];
    trustVerificationCommands(repo, cmds);
    expect(() =>
      assertProbeDirMatchesConfiguredCommand('mvn -pl service-a test', './apps/../service-a/src/test/java', '.java')
    ).not.toThrow();

    // Mismatches MUST fail closed
    for (const [probe, cmd] of [
      [javaB, 'mvn -pl ./apps/../service-a test'],
      [javaB, 'mvn -pl :service-a org.apache.maven.plugins:maven-surefire-plugin:3.2.5:test'],
      [javaB, 'mvn -pl !service-b test'],
      [javaB, 'mvn -f service-a/POM.XML test'],
      [javaB, 'sh -c "mvn -pl service-a test"'],
      [csInt, 'dotnet test Tests.Unit'],
      [csInt, 'dotnet test --roll-forward Major Tests.Unit/Tests.Unit.csproj /m /bl /nologo']
    ] as const) {
      const cfg = createDefaultConfig({ verification: { testCommand: 'echo ok', probeCommand: cmd } });
      expect(() => detectProbeRunnerCommand(repo, 'chg-g4-bad', [probe], cfg)).toThrow(/PROBE_INVALID/);
    }

    // Normalized matching paths, -pl :service-a, !service-b on A, and -am MUST NOT false-positive
    for (const [probe, cmd] of [
      [javaA, 'mvn -pl ./apps/../service-a test'],
      [javaA, 'mvn -pl :service-a org.apache.maven.plugins:maven-surefire-plugin:3.2.5:test'],
      [javaA, 'mvn -pl !service-b test'],
      [javaA, 'mvn -f service-a/POM.XML test'],
      [javaB, 'mvn -pl service-a -am test']
    ] as const) {
      const cfg = createDefaultConfig({ verification: { testCommand: 'echo ok', probeCommand: cmd } });
      const plan = detectProbeRunnerCommand(repo, 'chg-g4-ok', [probe], cfg);
      try {
        expect(plan.runnerKind).toBe('configured');
      } finally {
        for (const f of plan.tempFiles) fs.rmSync(f, { force: true });
      }
    }
  });

  it('[S1] R1 Group 5: preserves trusted same-crate cargo test probeCommand with rustExpectedStems, avoids disk writes on untrusted no-target fail, and rejects expanded foreign stacks', async () => {
    for (const foreign of ['npx vitest run', 'uv run pytest', 'poetry run pytest', 'pipenv run pytest', 'make test', 'cmake --build build']) {
      expect(isProbeCommandCompatibleWithStack(foreign, 'rust')).toBe(false);
    }

    // 1. Untrusted probeCommand when NO native target can be resolved MUST fail BEFORE writing any temp files
    const noTargetRepo = makeTempGitRepo('sr-p0-r1-notgt-');
    fs.mkdirSync(path.join(noTargetRepo, 'custom', 'tests'), { recursive: true });
    const noTgtProbe = seedChange(
      noTargetRepo,
      'chg-notgt',
      '__sr_probe_notgt.rs',
      '// specrule-probe-dir: custom/tests\n// [S1]\n#[test] fn s1() { assert!(true || false); }\n// [S2]\n#[test] fn s2() { assert_eq!(1 + 1, 2); }\n',
      'cargo test --test sr_probe_exec'
    );
    expect(() =>
      detectProbeRunnerCommand(noTargetRepo, 'chg-notgt', [noTgtProbe], loadConfig(noTargetRepo))
    ).toThrow(/VERIFY_COMMANDS_UNTRUSTED/);
    expect(fs.readdirSync(path.join(noTargetRepo, 'custom', 'tests'))).toEqual([]);

    // 2. Trusted same-crate cargo test probeCommand (e.g. `--features extra` or `-p qimen-server`) is preserved + rustExpectedStems enforced
    const wsRepo = makeTempGitRepo('sr-p0-r1-samepkg-');
    setupCargoVirtualWorkspace(wsRepo);
    const sameCrateCmd = 'cargo test -p qimen-server --all-features';
    const wsProbe = seedChange(
      wsRepo,
      'chg-same',
      '__sr_probe_same.rs',
      [
        '// specrule-probe-dir: crates/app-server/tests',
        '// [S1]',
        '#[test] fn s1_up() { assert_eq!(qimen_server::health(true), Ok("UP")); }',
        '// [S2]',
        '#[test] fn s2_down() { assert_eq!(qimen_server::health(false), Err("DOWN")); }'
      ].join('\n') + '\n',
      sameCrateCmd
    );
    execFileSync('git', ['add', '.'], { cwd: wsRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: wsRepo, stdio: 'ignore' });
    trustVerificationCommands(wsRepo, ['echo ok', sameCrateCmd]);

    const plan = detectProbeRunnerCommand(wsRepo, 'chg-same', [wsProbe], loadConfig(wsRepo));
    try {
      expect(plan.runnerKind).toBe('configured');
      expect(plan.command).toBe(sameCrateCmd);
      expect(plan.rustExpectedStems).toHaveLength(1);
    } finally {
      for (const f of plan.tempFiles) fs.rmSync(f, { force: true });
    }

    const res = await runChangeProbes(wsRepo, 'chg-same', { timeoutMs: 120_000 });
    expect(res.passed).toBe(true);
    expect(res.receipt.runnerKind).toBe('configured');
  }, 120_000);
});
