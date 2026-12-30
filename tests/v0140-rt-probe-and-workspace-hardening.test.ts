import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { assertProbeDirMatchesConfiguredCommand } from '../src/core/probe-runner/module-mismatch.js';
import { detectMultiModuleManualProbeAdvice } from '../src/core/probe-runner/multimodule-advisor.js';
import { planRustProbeRunner, verifyCargoProbeExecution } from '../src/core/probe-runner/rust-probe.js';
import {
  listSafeCargoWorkspaceMembers,
  matchCargoExcludePattern
} from '../src/core/red-receipt/cargo-workspace.js';
import { specializeRustRed } from '../src/core/red-receipt/driver-specializers.js';
import { trustAdditionalVerificationCommands } from '../src/core/trust.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  return fs.realpathSync.native(dir);
}

function writeFile(absPath: string, content: string): void {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, content, 'utf8');
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.shift()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.14.0 Roundtable Wave 2: Probe Runner, Module Mismatch & Cargo Workspace Hardening', () => {
  // @spec S1
  it('[S1] supports ** and ? in matchCargoExcludePattern and deduplicates cargo-workspace-advisor with dotted root package parity', () => {
    expect(matchCargoExcludePattern('crates/exp/**', 'crates/exp/nested')).toBe(true);
    expect(matchCargoExcludePattern('crates/exp/**', 'crates/exp/a/b/c')).toBe(true);
    expect(matchCargoExcludePattern('crates/exp/**', 'crates/exp')).toBe(true);
    expect(matchCargoExcludePattern('crates/exp/**', 'crates/other/nested')).toBe(false);
    expect(matchCargoExcludePattern('crates/tmp?', 'crates/tmp1')).toBe(true);
    expect(matchCargoExcludePattern('crates/tmp?', 'crates/tmp12')).toBe(false);

    const wsRoot = makeTempDir('rt2-cargo-ws');
    writeFile(
      path.join(wsRoot, 'Cargo.toml'),
      [
        '[workspace]',
        'members = ["crates/exp/nested", "crates/tmp1", "crates/tmp12", "crates/ok"]',
        'exclude = ["crates/exp/**", "crates/tmp?"]',
        ''
      ].join('\n')
    );
    for (const [rel, name] of [
      ['crates/exp/nested', 'exp-nested'],
      ['crates/tmp1', 'tmp-one'],
      ['crates/tmp12', 'tmp-twelve'],
      ['crates/ok', 'ok-crate']
    ]) {
      writeFile(path.join(wsRoot, rel, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\n`);
      writeFile(path.join(wsRoot, rel, 'src', 'lib.rs'), 'pub fn f() -> u8 { 1 }\n');
    }

    const members = listSafeCargoWorkspaceMembers(wsRoot, wsRoot);
    expect(members.map((m) => m.pkgName).sort()).toEqual(['ok-crate', 'tmp-twelve']);

    const advice = detectMultiModuleManualProbeAdvice(wsRoot);
    expect(advice.detected).toBe(true);
    expect(advice.kind).toBe('cargo-virtual-workspace');
    expect(advice.candidates.map((c) => c.label)).toEqual(['ok-crate', 'tmp-twelve']);
    expect(advice.summary).toMatch(/specrule-probe-dir/i);

    // Dotted root `package.name` MUST NOT be misclassified as a virtual workspace
    const dottedRoot = makeTempDir('rt2-cargo-dotted');
    writeFile(
      path.join(dottedRoot, 'Cargo.toml'),
      'package.name = "root-pkg"\nworkspace.members = ["crates/child"]\n'
    );
    writeFile(path.join(dottedRoot, 'crates', 'child', 'Cargo.toml'), '[package]\nname = "child"\n');
    expect(detectMultiModuleManualProbeAdvice(dottedRoot).detected).toBe(false);
  });

  // @spec S2
  it('[S2] fixes POSIX .csproj, dotnet --tl flag swallow, Gradle *Tests plural tasks, and Maven nonModuleLeaf ancestor check', () => {
    // 1. POSIX absolute .csproj path
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test /abs/repo/Other.Tests/Other.Tests.csproj',
        'Core.Tests',
        '.cs',
        '/abs/repo'
      )
    ).toThrow(/PROBE_INVALID/);
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test /abs/repo/Other.Tests/Other.Tests.csproj',
        'Other.Tests',
        '.cs',
        '/abs/repo'
      )
    ).not.toThrow();
    // 3-arg fallback without projectRoot
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test /abs/repo/Other.Tests/Other.Tests.csproj',
        'Core.Tests',
        '.cs'
      )
    ).toThrow(/PROBE_INVALID/);
    // MSBuild switch must still be ignored
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test /p:Configuration=Release Core.Tests/Core.Tests.csproj',
        'Core.Tests',
        '.cs'
      )
    ).not.toThrow();

    // 2. dotnet --tl / -tl without value must NOT swallow positional .csproj
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test --tl Other.Tests/Other.Tests.csproj',
        'Core.Tests',
        '.cs'
      )
    ).toThrow(/PROBE_INVALID/);
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test -tl Other.Tests/Other.Tests.csproj',
        'Core.Tests',
        '.cs'
      )
    ).toThrow(/PROBE_INVALID/);
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test --tl off Other.Tests/Other.Tests.csproj',
        'Other.Tests',
        '.cs'
      )
    ).not.toThrow();

    // 3. Gradle plural *Tests task
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        './gradlew :service-a:allTests',
        'service-b/src/test/kotlin',
        '.kt'
      )
    ).toThrow(/PROBE_INVALID/);
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        './gradlew :service-a:allTests',
        'service-a/src/test/kotlin',
        '.kt'
      )
    ).not.toThrow();

    // 4. Maven :artifact must NOT match a Java package segment inside another module's src/test/java/
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'mvn -pl :service-b test',
        'service-a/src/test/java/service-b',
        '.java'
      )
    ).toThrow(/PROBE_INVALID/);
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'mvn -pl :service-b test',
        'nested/service-b/src/test/java',
        '.java'
      )
    ).not.toThrow();
  });

  // @spec S3
  it('[S3] fails closed when system cargo is missing, bypasses incompatible same-crate cargo filters, and verifies interleaved stderr/stdout safely', () => {
    const repo = makeTempDir('rt2-rust-probe');
    writeFile(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\n');
    writeFile(path.join(repo, 'Cargo.toml'), '[workspace]\nmembers = ["crates/app-core"]\n');
    writeFile(path.join(repo, 'crates', 'app-core', 'Cargo.toml'), '[package]\nname = "app-core"\nversion = "0.1.0"\n');
    writeFile(path.join(repo, 'crates', 'app-core', 'src', 'lib.rs'), 'pub fn ok() -> bool { true }\n');
    fs.mkdirSync(path.join(repo, 'crates', 'app-core', 'tests'), { recursive: true });
    const probeRel = 'specrule/changes/chg-r/'.concat('.probes/__sr_probe_adv.rs');
    writeFile(
      path.join(repo, ...probeRel.split('/')),
      '// specrule-probe-dir: crates/app-core/tests\n#[test]\nfn probe_ok() { assert!(app_core::ok()); }\n'
    );

    // 1. Fail closed when system cargo is absent from PATH (never return bare 'cargo')
    const cfgPlain = loadConfig(repo);
    const savedPath = process.env.PATH;
    const savedPathWin = process.env.Path;
    try {
      process.env.PATH = '';
      if ('Path' in process.env) process.env.Path = '';
      expect(() =>
        planRustProbeRunner(repo, 'chg-r', [probeRel], cfgPlain)
      ).toThrow(/PROBE_RUNNER_REQUIRED/);
    } finally {
      process.env.PATH = savedPath;
      if (savedPathWin !== undefined) process.env.Path = savedPathWin;
      // Clean any leftover mounted temp files if any
      for (const f of fs.readdirSync(path.join(repo, 'crates', 'app-core', 'tests'))) {
        if (f.startsWith('sr_probe_')) fs.rmSync(path.join(repo, 'crates', 'app-core', 'tests', f), { force: true });
      }
    }

    // 2. Incompatible same-crate probeCommand (--lib / --doc / --test other / --exclude app-core) falls back to native
    for (const badCfgCmd of [
      'cargo test -p app-core --lib',
      'cargo test -p app-core --doc',
      'cargo test -p app-core --test smoke_other',
      'cargo test --exclude app-core'
    ]) {
      const cfg = loadConfig(repo);
      cfg.verification.probeCommand = badCfgCmd;
      trustAdditionalVerificationCommands(repo, [badCfgCmd]);
      const plan = planRustProbeRunner(repo, 'chg-r', [probeRel], cfg);
      try {
        expect(plan.runnerKind).toBe('native');
        expect(plan.argv?.args).toContain('-p');
        expect(plan.argv?.args).toContain('app-core');
        expect(plan.argv?.args).toContain('--test');
      } finally {
        for (const tf of plan.tempFiles) fs.rmSync(tf, { force: true });
      }
    }

    // Compatible same-crate feature override MUST still be preserved as configured
    const goodCfgCmd = 'cargo test -p app-core --features extra --tests';
    const cfgGood = loadConfig(repo);
    cfgGood.verification.probeCommand = goodCfgCmd;
    trustAdditionalVerificationCommands(repo, [goodCfgCmd]);
    const goodPlan = planRustProbeRunner(repo, 'chg-r', [probeRel], cfgGood);
    try {
      expect(goodPlan.runnerKind).toBe('configured');
      expect(goodPlan.command).toBe(goodCfgCmd);
    } finally {
      for (const tf of goodPlan.tempFiles) fs.rmSync(tf, { force: true });
    }

    // 3. verifyCargoProbeExecution handles pipe-interleaved stdout-before-stderr cleanly while blocking spoof & 0-test
    const stderrReal = '     Running tests/sr_probe_interleaved.rs (target/debug/deps/sr_probe_interleaved-abc)\n';
    const stdoutReal = [
      'running 2 tests',
      'test case_a ... ok',
      'test case_b ... ok',
      '',
      'test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s',
      ''
    ].join('\n');
    const interleavedOut = `${stdoutReal}\n${stderrReal}`;
    expect(
      verifyCargoProbeExecution(interleavedOut, ['sr_probe_interleaved'], stderrReal, stdoutReal).ok
    ).toBe(true);

    // Multi-target where smoke passed 1 test but mounted probe ran 0 tests -> MUST FAIL
    const stderrMulti = [
      '     Running tests/smoke.rs (target/debug/deps/smoke-111)',
      '     Running tests/sr_probe_empty.rs (target/debug/deps/sr_probe_empty-222)',
      ''
    ].join('\n');
    const stdoutMulti = [
      'running 1 test',
      'test smoke_ok ... ok',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      'running 0 tests',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      ''
    ].join('\n');
    expect(
      verifyCargoProbeExecution(`${stdoutMulti}\n${stderrMulti}`, ['sr_probe_empty'], stderrMulti, stdoutMulti).ok
    ).toBe(false);

    // Spoofed stdout without stderr Running header -> MUST STILL FAIL
    expect(
      verifyCargoProbeExecution(`${stderrReal}\n${stdoutReal}`, ['sr_probe_interleaved'], '', `${stderrReal}\n${stdoutReal}`).ok
    ).toBe(false);
  });

  // @spec S4
  it('[S4] supports attached -p<pkg> and -p=<pkg> symmetrically in specializeRustRed baseTokens and appended args', () => {
    const repo = makeTempDir('rt2-rust-red');
    writeFile(path.join(repo, 'Cargo.toml'), '[workspace]\nmembers = ["crates/app-core", "crates/other-pkg"]\n');
    writeFile(path.join(repo, 'crates', 'app-core', 'Cargo.toml'), '[package]\nname = "app-core"\nversion = "0.1.0"\n');
    writeFile(path.join(repo, 'crates', 'app-core', 'tests', 'smoke.rs'), '#[test] fn a() {}\n');
    writeFile(path.join(repo, 'crates', 'other-pkg', 'Cargo.toml'), '[package]\nname = "other-pkg"\nversion = "0.1.0"\n');
    writeFile(path.join(repo, 'crates', 'other-pkg', 'tests', 'other.rs'), '#[test] fn b() {}\n');

    const runSpec = (baseTokens: string[], scopedTokens: string[]) =>
      specializeRustRed({
        projectRoot: repo,
        canonicalRoot: repo,
        baseTokens,
        scopedTokens,
        baseHead: baseTokens.slice(0, 2),
        scopedHead: scopedTokens.slice(0, 2)
      });

    // Valid attached -p<pkg> and -p=<pkg> in appended
    const r1 = runSpec(['cargo', 'test'], ['cargo', 'test', '-papp-core', '--test', 'smoke']);
    expect(r1.applicable && r1.matched).toBe(true);
    const r2 = runSpec(['cargo', 'test'], ['cargo', 'test', '-p=app-core', '--test', 'smoke']);
    expect(r2.applicable && r2.matched).toBe(true);

    // Valid -p=<pkg> in baseTokens
    const r3 = runSpec(['cargo', 'test', '-p=app-core'], ['cargo', 'test', '-p=app-core', '--test', 'smoke']);
    expect(r3.applicable && r3.matched).toBe(true);

    // Invalid / missing workspace crate in appended -p<pkg> / -p=<pkg> -> rejected
    const rBad = runSpec(['cargo', 'test'], ['cargo', 'test', '-pghost-pkg', '--test', 'smoke']);
    expect(rBad.applicable && rBad.matched).toBe(false);

    // Conflicting package in appended -pother-pkg -> rejected
    const rConflict = runSpec(
      ['cargo', 'test', '-p', 'app-core'],
      ['cargo', 'test', '-p', 'app-core', '-pother-pkg', '--test', 'smoke']
    );
    expect(rConflict.applicable && rConflict.matched).toBe(false);
  });
});
