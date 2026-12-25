import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runDoctorChecks } from '../src/commands/doctor.js';
import { formatSafeRedFixCommand } from '../src/commands/verify/helpers.js';
import { runVerifyCommand } from '../src/commands/verify.js';
import { createChange } from '../src/core/change-manager.js';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import { getGitGuardStatus, installGitGuard, uninstallGitGuard } from '../src/core/git-guard.js';
import { sanitizeCapabilityName } from '../src/core/paths.js';
import { detectMultiModuleManualProbeAdvice } from '../src/core/probe-runner/multimodule-advisor.js';
import { renderManagedInstructionBody } from '../src/core/protocol.js';
import {
  diagnoseTrustedBaseRedSpecialization,
  recordRedReceipt
} from '../src/core/red-receipt.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { trustAdditionalVerificationCommands } from '../src/core/trust.js';
import {
  filterDetectedInitVerification,
  inspectConfiguredVerificationBinaries
} from '../src/core/toolchain-probe.js';

const tmpDirs: string[] = [];

function makeTmpRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    try {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.12.4 real-world battle-test fixes (NestJS, Flask, ripgrep, FluentValidation)', () => {
  it('[S1] unwraps trusted npm test / pytest -q / Cargo workspace RED targets and hard-blocks bare source file execution even with --trust', async () => {
    // 1. Trusted `npm test` backed by strict `vitest run` in non-symlink package.json
    const jsDir = makeTmpRepo('sr-v0124-s1-js-');
    fs.mkdirSync(path.join(jsDir, 'node_modules', 'vitest'), { recursive: true });
    fs.mkdirSync(path.join(jsDir, 'packages', 'core', 'test'), { recursive: true });
    fs.writeFileSync(
      path.join(jsDir, 'node_modules', 'vitest', 'package.json'),
      JSON.stringify({ name: 'vitest', version: '5.0.0' }),
      'utf8'
    );
    fs.writeFileSync(path.join(jsDir, 'node_modules', 'vitest', 'vitest.mjs'), '// stub\n', 'utf8');
    fs.writeFileSync(
      path.join(jsDir, 'package.json'),
      JSON.stringify({ name: 'demo', scripts: { test: 'vitest run' } }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(jsDir, 'packages', 'core', 'test', 'guard.spec.ts'),
      "import { it, expect } from 'vitest';\nit('[S1] x', () => { expect(1).toBe(1); });\n",
      'utf8'
    );

    const npmExplicit = diagnoseTrustedBaseRedSpecialization(
      jsDir,
      'npx vitest run packages/core/test/guard.spec.ts',
      'npm test'
    );
    expect(npmExplicit.matched).toBe(true);
    expect(npmExplicit.driverId).toBe('js');

    const npmBare = diagnoseTrustedBaseRedSpecialization(
      jsDir,
      'packages/core/test/guard.spec.ts',
      'npm test'
    );
    expect(npmBare.matched).toBe(true);

    // Negative: `npm test` with extra flags or shell meta in scripts.test MUST NOT unwrap
    fs.writeFileSync(
      path.join(jsDir, 'package.json'),
      JSON.stringify({ name: 'demo', scripts: { test: 'vitest run && echo pwn' } }),
      'utf8'
    );
    const npmDirty = diagnoseTrustedBaseRedSpecialization(
      jsDir,
      'npx vitest run packages/core/test/guard.spec.ts',
      'npm test'
    );
    expect(npmDirty.matched).toBe(false);

    // 2. Trusted `pytest -q` and `pytest --tb=short` specialization (and reject invalid --tb value)
    const pyDir = makeTmpRepo('sr-v0124-s1-py-');
    fs.mkdirSync(path.join(pyDir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(pyDir, 'tests', 'test_sess.py'),
      'def test_ok():\n    assert 1 == 1\n',
      'utf8'
    );
    const pyDiag = diagnoseTrustedBaseRedSpecialization(
      pyDir,
      'pytest -q tests/test_sess.py',
      'pytest -q'
    );
    // On hosts without global pytest installed, driverId must still match 'python' (BINARY_NOT_FOUND rather than UNSUPPORTED_RUNNER!)
    expect(pyDiag.driverId).toBe('python');
    expect(pyDiag.reasonCode).not.toBe('UNSUPPORTED_RUNNER');

    const pyBadTb = diagnoseTrustedBaseRedSpecialization(
      pyDir,
      'pytest --tb=evil tests/test_sess.py',
      'pytest -q'
    );
    expect(pyBadTb.matched).toBe(false);
    expect(pyBadTb.reasonCode).toBe('DISALLOWED_FLAG');

    // 3. Cargo workspace `-p globset --test api` and bare `crates/globset/tests/api.rs`
    const rsDir = makeTmpRepo('sr-v0124-s1-rs-');
    fs.mkdirSync(path.join(rsDir, 'crates', 'globset', 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(rsDir, 'Cargo.toml'),
      '[workspace]\nmembers = ["crates/globset"]\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(rsDir, 'crates', 'globset', 'Cargo.toml'),
      '[package]\nname = "globset"\nversion = "0.1.0"\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(rsDir, 'crates', 'globset', 'tests', 'api.rs'),
      '#[test]\nfn t_s1() { assert_eq!(1, 1); }\n',
      'utf8'
    );
    const rsExplicit = diagnoseTrustedBaseRedSpecialization(
      rsDir,
      'cargo test -p globset --test api',
      'cargo test -p globset'
    );
    expect(rsExplicit.driverId).toBe('rust');
    expect(rsExplicit.reasonCode).not.toBe('INVALID_TEST_TARGET');

    const rsBare = diagnoseTrustedBaseRedSpecialization(
      rsDir,
      'crates/globset/tests/api.rs',
      'cargo test -p globset'
    );
    expect(rsBare.driverId).toBe('rust');
    expect(rsBare.reasonCode).not.toBe('INVALID_SHELL_SYNTAX');

    // 4. Hard ban: unexpanded bare source file MUST NEVER suggest `--trust --test "<file>"` and MUST fail closed even with --trust
    const bareDir = makeTmpRepo('sr-v0124-s1-bare-');
    fs.mkdirSync(path.join(bareDir, 'specrule'), { recursive: true });
    fs.mkdirSync(path.join(bareDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(bareDir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(bareDir, 'src', 'app.py'), 'x = 1\n', 'utf8');
    fs.writeFileSync(
      path.join(bareDir, 'tests', 'test_app.py'),
      'def test_s1():\n    assert 1 == 2\n',
      'utf8'
    );
    const cfg = createDefaultConfig({
      verification: {
        testCommand: 'custom-runner --all',
        lintCommand: '',
        buildCommand: ''
      }
    });
    saveConfig(bareDir, cfg);
    trustAdditionalVerificationCommands(bareDir, ['custom-runner --all']);
    createChange(bareDir, { id: 'bare-chg', mode: 'full', capability: 'core', noTasks: true });

    expect(formatSafeRedFixCommand('bare-chg', 'tests/test_app.py', true)).not.toContain(
      '--trust --test "tests/test_app.py"'
    );

    await expect(
      recordRedReceipt(bareDir, 'bare-chg', { testCommand: 'tests/test_app.py' })
    ).rejects.toThrow(/RED_RECEIPT_INVALID/);

    const origExit = process.exitCode;
    const origErr = console.error;
    const errLines: string[] = [];
    console.error = (...a: unknown[]) => errLines.push(a.map(String).join(' '));
    try {
      process.exitCode = 0;
      await runVerifyCommand('bare-chg', {
        cwd: bareDir,
        red: true,
        trust: true,
        test: 'tests/test_app.py'
      });
      expect(process.exitCode).toBe(1);
      expect(errLines.join('\n')).toContain('RED_RECEIPT_INVALID');
    } finally {
      console.error = origErr;
      process.exitCode = origExit ?? 0;
    }
  });

  it('[S2] skips unavailable optional linters during init filtering without writing .venv to config, and warns in doctor on missing binaries', () => {
    const dir = makeTmpRepo('sr-v0124-s2-');
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });
    const venvDir =
      process.platform === 'win32'
        ? path.join(dir, '.venv', 'Scripts')
        : path.join(dir, '.venv', 'bin');
    fs.mkdirSync(venvDir, { recursive: true });
    fs.writeFileSync(
      path.join(venvDir, process.platform === 'win32' ? 'pytest.exe' : 'pytest'),
      '',
      'utf8'
    );

    const filtered = filterDetectedInitVerification(
      dir,
      {
        testCommand: 'pytest',
        lintCommand: 'ruff check .',
        buildCommand: ''
      },
      {
        probeBinary: (bin) => bin === 'node'
      }
    );
    expect(filtered.verification.lintCommand).toBe('');
    // Never write local .venv path into shared config.yaml!
    expect(filtered.verification.testCommand).toBe('pytest');
    expect(filtered.notices.some((n) => /ruff/i.test(n))).toBe(true);
    expect(filtered.notices.some((n) => /\.venv/i.test(n))).toBe(true);

    // Doctor warns on configured command whose binary does not exist on PATH
    const cfg = createDefaultConfig({
      verification: {
        testCommand: 'nonexistent_sr_test_bin_xyz --all',
        lintCommand: '',
        buildCommand: ''
      }
    });
    saveConfig(dir, cfg);
    const probeRes = inspectConfiguredVerificationBinaries(dir, cfg.verification);
    expect(probeRes.ok).toBe(false);
    expect(probeRes.missing.some((m) => m.binary === 'nonexistent_sr_test_bin_xyz')).toBe(true);

    const checks = runDoctorChecks(dir);
    const binCheck = checks.find((c) => /Verification binaries/i.test(c.name));
    expect(binCheck?.status).toBe('warn');
    expect(binCheck?.detail).toContain('nonexistent_sr_test_bin_xyz');
  });

  it('[S3] produces bit-for-bit identical workspace fingerprints with per-call ancestor dir memoization while preserving symlink containment', () => {
    const dir = makeTmpRepo('sr-v0124-s3-');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-v0124-s3-out-'));
    tmpDirs.push(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside-secret\n', 'utf8');

    fs.mkdirSync(path.join(dir, 'packages', 'core', 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'packages', 'common', 'src'), { recursive: true });
    for (let i = 0; i < 15; i++) {
      fs.writeFileSync(path.join(dir, 'packages', 'core', 'src', `f${i}.ts`), `export const n${i} = ${i};\n`, 'utf8');
      fs.writeFileSync(path.join(dir, 'packages', 'common', 'src', `c${i}.ts`), `export const c${i} = ${i};\n`, 'utf8');
    }
    try {
      fs.symlinkSync(outside, path.join(dir, 'packages', 'ext-link'), process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      // Ignore if symlink permissions unavailable
    }

    const fp1 = computeWorkspaceFingerprint(dir, { useDiskCache: false });
    const fp2 = computeWorkspaceFingerprint(dir, { useDiskCache: false });
    expect(fp1).toBe(fp2);
    expect(fp1).toMatch(/^[0-9a-f]{16}$/);

    // Mutating external symlinked target MUST NOT change workspace fingerprint
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'mutated-secret-999\n', 'utf8');
    const fpAfterOutsideEdit = computeWorkspaceFingerprint(dir, { useDiskCache: false });
    expect(fpAfterOutsideEdit).toBe(fp1);

    // Mutating real in-repo file MUST immediately change fingerprint
    fs.writeFileSync(path.join(dir, 'packages', 'core', 'src', 'f0.ts'), 'export const n0 = 999;\n', 'utf8');
    const fpAfterInsideEdit = computeWorkspaceFingerprint(dir, { useDiskCache: false });
    expect(fpAfterInsideEdit).not.toBe(fp1);
  });

  it('[S4] rejects pure-numeric capability names and uses --capability <name> in managed protocol instructions', () => {
    for (const bad of ['300', '40', '0', '  999  ']) {
      let code = '';
      try {
        sanitizeCapabilityName(bad);
      } catch (err) {
        code = (err as { code?: string }).code ?? '';
      }
      expect(code, `Expected pure-numeric capability "${bad}" to fail`).toBe('INVALID_CAPABILITY_NAME');
    }
    expect(sanitizeCapabilityName('v2')).toBe('v2');
    expect(sanitizeCapabilityName('计费')).toBe('计费');

    const body = renderManagedInstructionBody(createDefaultConfig());
    expect(body).toContain('--capability <name>');
    expect(body).not.toContain('-c <cap>');
  });

  it('[S5] excludes BenchmarkDotNet .csproj from C# multi-project manual-cmd detection (FluentValidation pattern)', () => {
    const dir = makeTmpRepo('sr-v0124-s5-');
    fs.writeFileSync(path.join(dir, 'FluentValidation.sln'), 'Microsoft Visual Studio Solution File\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'src', 'FluentValidation'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'FluentValidation.Tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'FluentValidation.Tests.Benchmarks'), { recursive: true });

    fs.writeFileSync(
      path.join(dir, 'src', 'FluentValidation', 'FluentValidation.csproj'),
      '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'FluentValidation.Tests', 'FluentValidation.Tests.csproj'),
      '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.0.0" /><PackageReference Include="xunit" Version="2.9.0" /></ItemGroup></Project>\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'FluentValidation.Tests.Benchmarks', 'FluentValidation.Tests.Benchmarks.csproj'),
      '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType></PropertyGroup><ItemGroup><PackageReference Include="BenchmarkDotNet" Version="0.12.1" /></ItemGroup></Project>\n',
      'utf8'
    );

    const advice = detectMultiModuleManualProbeAdvice(dir);
    expect(advice.detected).toBe(false);

    // True multi-test-project solution (2 real test projects) MUST still be detected cleanly
    fs.mkdirSync(path.join(dir, 'src', 'FluentValidation.IntegrationTests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'FluentValidation.IntegrationTests', 'FluentValidation.IntegrationTests.csproj'),
      '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.0.0" /></ItemGroup></Project>\n',
      'utf8'
    );
    const multiAdvice = detectMultiModuleManualProbeAdvice(dir);
    expect(multiAdvice.detected).toBe(true);
    expect(multiAdvice.candidates.some((c) => c.probeTargetDir.includes('Benchmarks'))).toBe(false);
    expect(multiAdvice.candidates.length).toBe(2);
  });

  it('[S6] supports opt-in --husky install/status/uninstall on Husky v9 hooks while keeping default skip and symlink rejection', () => {
    const dir = makeTmpRepo('sr-v0124-s6-');
    fs.mkdirSync(path.join(dir, '.husky', '_'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.husky', '_', 'pre-commit'),
      '#!/usr/bin/env sh\n. "$(dirname "$0")/../pre-commit"\n',
      { encoding: 'utf8', mode: 0o755 }
    );
    const huskyPreCommit = path.join(dir, '.husky', 'pre-commit');
    fs.writeFileSync(huskyPreCommit, 'npx lint-staged\n', 'utf8');
    execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], { cwd: dir, stdio: 'ignore' });

    // Default install WITHOUT --husky MUST stay conservative and skip
    const defaultRes = installGitGuard(dir);
    expect(defaultRes.status).toBe('skipped-custom-hooks-path');
    expect(defaultRes.installed).toBe(false);

    // Opt-in install WITH --husky succeeds on Husky v9 shebangless hook and preserves npx lint-staged
    const huskyInstall = installGitGuard(dir, { husky: true });
    expect(huskyInstall.status).toBe('installed');
    expect(huskyInstall.installed).toBe(true);
    const hookContent = fs.readFileSync(huskyPreCommit, 'utf8');
    expect(hookContent).toContain('npx lint-staged');
    expect(hookContent).toContain('SPECRULE-L1-GIT-GUARD:START');

    // Idempotent second install returns updated without duplicating block
    const huskyUpdate = installGitGuard(dir, { husky: true });
    expect(huskyUpdate.status).toBe('updated');
    expect(fs.readFileSync(huskyPreCommit, 'utf8').match(/SPECRULE-L1-GIT-GUARD:START/g)?.length).toBe(1);

    // Status sees active Husky guard
    const statusRes = getGitGuardStatus(dir);
    expect(statusRes.status).toBe('active');
    expect(statusRes.installed).toBe(true);

    // Uninstall removes only managed block and preserves user npx lint-staged verbatim
    const unRes = uninstallGitGuard(dir, { husky: true });
    expect(unRes.status).toBe('uninstalled');
    expect(fs.readFileSync(huskyPreCommit, 'utf8').trim()).toBe('npx lint-staged');

    // Fail-closed: refuse external/symlinked .husky/pre-commit
    const outsideHook = path.join(os.tmpdir(), `sr-evil-hook-${Date.now()}.sh`);
    fs.writeFileSync(outsideHook, 'echo hi\n', 'utf8');
    fs.unlinkSync(huskyPreCommit);
    let linked = false;
    try {
      fs.symlinkSync(outsideHook, huskyPreCommit, 'file');
      linked = true;
    } catch {
      // Skip symlink assertion only if OS disallows file symlinks
    }
    try {
      if (linked) {
        expect(() => installGitGuard(dir, { husky: true })).toThrow(/symlink|non-file|escapes/i);
      }
    } finally {
      fs.rmSync(outsideHook, { force: true });
    }
  });

  it('[S1] [S5] [S6] closes Helium blind-audit edge cases: dangling hook symlinks, quoted spaced bare paths, TUnit/xunit.v3 Exe tests, and Husky uninstall alongside .git/hooks', () => {
    // 1. Quoted bare path with spaces MUST still be caught as bare source/test file
    expect(formatSafeRedFixCommand('c1', '"tests/my test file.py"', true)).not.toContain('--trust --test');

    // 2. C# TUnit.Core / xunit.v3.core Exe test projects MUST still be recognized as real test projects
    const csDir = makeTmpRepo('sr-v0124-ba-cs-');
    fs.writeFileSync(path.join(csDir, 'App.sln'), 'Microsoft Visual Studio Solution File\n', 'utf8');
    fs.mkdirSync(path.join(csDir, 'tests', 'UnitA'), { recursive: true });
    fs.mkdirSync(path.join(csDir, 'tests', 'UnitB'), { recursive: true });
    fs.writeFileSync(
      path.join(csDir, 'tests', 'UnitA', 'UnitA.csproj'),
      '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType></PropertyGroup><ItemGroup><PackageReference Include="TUnit.Core" Version="0.1.0" /></ItemGroup></Project>\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(csDir, 'tests', 'UnitB', 'UnitB.csproj'),
      '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType></PropertyGroup><ItemGroup><PackageReference Include="xunit.v3.core" Version="1.0.0" /></ItemGroup></Project>\n',
      'utf8'
    );
    const csMulti = detectMultiModuleManualProbeAdvice(csDir);
    expect(csMulti.detected).toBe(true);
    expect(csMulti.candidates.length).toBe(2);

    // 3. Default uninstall removes Husky guard even when an unrelated .git/hooks/pre-commit exists
    const hDir = makeTmpRepo('sr-v0124-ba-husky-');
    fs.mkdirSync(path.join(hDir, '.husky', '_'), { recursive: true });
    fs.writeFileSync(
      path.join(hDir, '.husky', '_', 'pre-commit'),
      '#!/usr/bin/env sh\n. "$(dirname "$0")/../pre-commit"\n',
      { encoding: 'utf8', mode: 0o755 }
    );
    fs.mkdirSync(path.join(hDir, '.git', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(hDir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho unrelated\n', 'utf8');
    fs.writeFileSync(path.join(hDir, '.husky', 'pre-commit'), 'npx lint-staged\n', 'utf8');
    execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], { cwd: hDir, stdio: 'ignore' });
    expect(installGitGuard(hDir, { husky: true }).status).toBe('installed');
    const autoUn = uninstallGitGuard(hDir);
    expect(autoUn.status).toBe('uninstalled');
    expect(fs.readFileSync(path.join(hDir, '.husky', 'pre-commit'), 'utf8').trim()).toBe('npx lint-staged');

    // 4. Dangling symlink on .husky/pre-commit MUST fail closed without creating outside file!
    const nonexistentOutside = path.join(os.tmpdir(), `sr-dangling-target-${Date.now()}.sh`);
    fs.rmSync(nonexistentOutside, { force: true });
    fs.unlinkSync(path.join(hDir, '.husky', 'pre-commit'));
    let danglingLinked = false;
    try {
      fs.symlinkSync(nonexistentOutside, path.join(hDir, '.husky', 'pre-commit'), 'file');
      danglingLinked = true;
    } catch {
      // Skip only when OS denies symlink creation
    }
    if (danglingLinked) {
      expect(() => installGitGuard(hDir, { husky: true })).toThrow(/symlink|non-file/i);
      expect(fs.existsSync(nonexistentOutside)).toBe(false);
    }
  });
});
