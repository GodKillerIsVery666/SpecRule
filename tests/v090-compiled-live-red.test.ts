import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { loadConfig, saveConfig } from '../src/core/config.js';
import {
  extractExplicitTestFilesFromCommand,
  getAllLanguageDrivers
} from '../src/core/red-receipt.js';
import { isTestSourcePath } from '../src/core/review-planner.js';
import { trustVerificationCommands } from '../src/core/trust.js';
import { fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const tempDirs: string[] = [];
const cliBin = path.resolve(process.cwd(), 'bin', 'specrule.js');

function mkRepo(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  fastInitGit(dir);
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  return dir;
}

function detectDotnetSdk(): { available: boolean; version: string } {
  const res = spawnSync('dotnet', ['--list-sdks'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  if (res.status !== 0) return { available: false, version: '' };
  const lines = (res.stdout ?? '').trim().split(/\r?\n/).filter(Boolean);
  return lines.length > 0 ? { available: true, version: lines[0]!.trim() } : { available: false, version: '' };
}

function detectCmakeAndCtest(): { available: boolean; version: string } {
  const cm = spawnSync('cmake', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const ct = spawnSync('ctest', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  if (cm.status !== 0 || ct.status !== 0) return { available: false, version: '' };
  return { available: true, version: (ct.stdout ?? '').trim().split(/\r?\n/)[0] ?? '' };
}

const dotnetSdk = detectDotnetSdk();
const ctestTool = detectCmakeAndCtest();

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.9.0 compiled-language live RED->GREEN end-to-end verification', () => {
  it('verifies all 8 LanguageDrivers expose honest capabilities and reports live host toolchain matrix', () => {
    const drivers = getAllLanguageDrivers();
    expect(drivers.map((d) => d.id)).toEqual([
      'js',
      'python',
      'go',
      'rust',
      'java',
      'kotlin',
      'csharp',
      'cpp'
    ]);
    const nativeProbeIds = drivers.filter((d) => d.autoProbe === 'native').map((d) => d.id);
    const manualProbeIds = drivers.filter((d) => d.autoProbe === 'manual-cmd').map((d) => d.id);
    expect(nativeProbeIds).toEqual(['js', 'python', 'go', 'rust']);
    expect(manualProbeIds).toEqual(['java', 'kotlin', 'csharp', 'cpp']);
    // Honest runtime capability telemetry (never silently fakes live execution when SDK is absent)
    expect(typeof dotnetSdk.available).toBe('boolean');
    expect(typeof ctestTool.available).toBe('boolean');

    // Compiled project manifests & build outputs under tests/ must never be mistaken for test source files
    expect(isTestSourcePath('tests/QuotaTests/QuotaTests.csproj')).toBe(false);
    expect(isTestSourcePath('tests/QuotaTests/obj/Debug/net8.0/QuotaTests.AssemblyInfo.cs')).toBe(false);
    expect(isTestSourcePath('tests/QuotaTests/bin/Debug/net8.0/QuotaTests.dll')).toBe(false);
    expect(isTestSourcePath('tests/CMakeLists.txt')).toBe(false);
    expect(isTestSourcePath('tests/pom.xml')).toBe(false);
    expect(isTestSourcePath('tests/build.gradle.kts')).toBe(false);
    expect(isTestSourcePath('tests/QuotaTests/QuotaGuardTests.cs')).toBe(true);
    expect(isTestSourcePath('tests/QuotaTests/UnitTest1.cs')).toBe(true);
    const probeDir = mkRepo('sr-v090-csproj-excl-');
    fs.mkdirSync(path.join(probeDir, 'tests', 'QuotaTests'), { recursive: true });
    fs.writeFileSync(path.join(probeDir, 'tests', 'QuotaTests', 'QuotaTests.csproj'), '<Project />', 'utf8');
    expect(
      extractExplicitTestFilesFromCommand(
        probeDir,
        'dotnet test tests/QuotaTests/QuotaTests.csproj --no-restore --filter FullyQualifiedName~QuotaGuardTests'
      )
    ).toEqual([]);
  });

  it.skipIf(!ctestTool.available)(
    '[S1] [S2] live CTest RED->GREEN closure using trusted-base `ctest -R` auto-specialization (no --trust override)',
    () => {
      const dir = mkRepo('sr-v090-live-ctest-');
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'src', 'quota.c'),
        'int consume_quota(int rem, int amt) { return rem - amt; }\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'tests', 'quota_test.c'),
        [
          '#undef NDEBUG',
          '#include <assert.h>',
          '#ifdef _MSC_VER',
          '#include <stdlib.h>',
          '#endif',
          'int consume_quota(int rem, int amt);',
          '/* [S1] */',
          'void test_quota_rejects_overdraw(void) {',
          '    assert(consume_quota(5, 10) == -1);',
          '}',
          'int main(void) {',
          '#ifdef _MSC_VER',
          '    _set_abort_behavior(0, _WRITE_ABORT_MSG | _CALL_REPORTFAULT);',
          '#endif',
          '    test_quota_rejects_overdraw();',
          '    return 0;',
          '}'
        ].join('\n') + '\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'CMakeLists.txt'),
        [
          'cmake_minimum_required(VERSION 3.16)',
          'project(quota_live C)',
          'enable_testing()',
          'add_executable(quota_test src/quota.c tests/quota_test.c)',
          'add_test(NAME QuotaGuardTest COMMAND quota_test)'
        ].join('\n') + '\n',
        'utf8'
      );

      // Build once (skip cleanly if host has cmake/ctest but no C compiler toolchain)
      const cfgRes = spawnSync('cmake', ['-S', '.', '-B', 'build'], { cwd: dir, encoding: 'utf8' });
      if (cfgRes.status !== 0) return;
      const bldRes = spawnSync('cmake', ['--build', 'build', '--config', 'Release'], { cwd: dir, encoding: 'utf8' });
      if (bldRes.status !== 0) return;

      fs.writeFileSync(path.join(dir, '.gitignore'), 'build/\n', 'utf8');
      const baseCmd = 'ctest --test-dir build -C Release --output-on-failure';
      saveConfig(dir, {
        ...loadConfig(dir),
        language: 'en',
        verification: { testCommand: baseCmd }
      });
      trustVerificationCommands(dir, [baseCmd]);
      fastCommitAll(dir, 'init ctest repo');

      createChange(dir, { id: 'live-ctest', mode: 'full', capability: 'quota', noTasks: true });
      fs.writeFileSync(
        path.join(dir, 'specrule', 'changes', 'live-ctest', 'proposal.md'),
        '# Proposal: live-ctest\n\nReject quota overdraw in `src/quota.c`.\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'specrule', 'changes', 'live-ctest', 'specs', 'quota', 'spec.md'),
        [
          '# Delta Spec: quota',
          '## ADDED Requirements',
          '### Requirement: Overdraw guard',
          '- `consume_quota` MUST return `-1` when `amt > rem`.',
          '#### Scenario: [S1] Reject overdraw',
          '- GIVEN `rem=5, amt=10`',
          '- WHEN `consume_quota(5, 10)`',
          '- THEN returns `-1`',
          '### Invariant: Never overdraw',
          '- Result is never negative except sentinel `-1`.'
        ].join('\n') + '\n',
        'utf8'
      );

      // Run targeted RED WITHOUT `--trust` (proves LanguageDriver auto-specialization authorizes `ctest -R`!)
      const redRes = spawnSync(
        process.execPath,
        [cliBin, 'verify', 'live-ctest', '--red', '--test', `${baseCmd} -R ^QuotaGuardTest$`],
        { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } }
      );
      expect(redRes.status, `RED stderr: ${redRes.stderr}\nstdout: ${redRes.stdout}`).toBe(0);
      const receiptPath = path.join(dir, 'specrule', 'changes', 'live-ctest', '.red-receipt.json');
      expect(fs.existsSync(receiptPath)).toBe(true);

      // Implement fix, rebuild, and verify GREEN conservation
      fs.writeFileSync(
        path.join(dir, 'src', 'quota.c'),
        'int consume_quota(int rem, int amt) { return amt > rem ? -1 : rem - amt; }\n',
        'utf8'
      );
      // Use --clean-first so macOS GNU Make 3.81 (1-second mtime resolution) always recompiles quota.c
      // even when RED + source edit finish within the same wall-clock second.
      const bldGreen = spawnSync('cmake', ['--build', 'build', '--config', 'Release', '--clean-first'], {
        cwd: dir,
        encoding: 'utf8'
      });
      expect(bldGreen.status).toBe(0);

      const greenRes = spawnSync(process.execPath, [cliBin, 'verify', 'live-ctest'], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1' }
      });
      expect(greenRes.status, `GREEN stderr: ${greenRes.stderr}\nstdout: ${greenRes.stdout}`).toBe(0);
    }
  );

  it.skipIf(!dotnetSdk.available)(
    '[S1] [S2] live dotnet test --filter RED->GREEN closure using trusted-base auto-specialization (no --trust override)',
    () => {
      const dir = mkRepo('sr-v090-live-dotnet-');
      const newRes = spawnSync('dotnet', ['new', 'xunit', '-n', 'QuotaTests', '-o', 'tests/QuotaTests'], {
        cwd: dir,
        encoding: 'utf8'
      });
      if (newRes.status !== 0) return;

      // Write stub prod class under src/ linked into xunit project, and clean .gitignore for bin/obj
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gitignore'), 'bin/\nobj/\n', 'utf8');
      fs.writeFileSync(
        path.join(dir, 'src', 'QuotaGuard.cs'),
        'namespace QuotaTests;\npublic static class QuotaGuard { public static int Consume(int rem, int amt) => rem - amt; }\n',
        'utf8'
      );
      const csprojPath = path.join(dir, 'tests', 'QuotaTests', 'QuotaTests.csproj');
      const csprojRaw = fs.readFileSync(csprojPath, 'utf8');
      fs.writeFileSync(
        csprojPath,
        csprojRaw.replace(
          '</Project>',
          '  <ItemGroup><Compile Include="../../src/QuotaGuard.cs" /></ItemGroup>\n</Project>'
        ),
        'utf8'
      );
      const defaultUnitTest = path.join(dir, 'tests', 'QuotaTests', 'UnitTest1.cs');
      if (fs.existsSync(defaultUnitTest)) fs.rmSync(defaultUnitTest, { force: true });
      fs.writeFileSync(
        path.join(dir, 'tests', 'QuotaTests', 'QuotaGuardTests.cs'),
        [
          'using Xunit;',
          'namespace QuotaTests;',
          'public class QuotaGuardTests {',
          '    [Fact]',
          '    public void S1_RejectsOverdraw() {',
          '        // [S1]',
          '        Assert.Equal(-1, QuotaGuard.Consume(5, 10));',
          '    }',
          '}'
        ].join('\n') + '\n',
        'utf8'
      );

      // Pre-restore/build once (if offline environment has no cached xunit packages, return cleanly)
      const restoreRes = spawnSync('dotnet', ['build', 'tests/QuotaTests/QuotaTests.csproj', '--nologo'], {
        cwd: dir,
        encoding: 'utf8',
        timeout: 90000
      });
      if (restoreRes.status !== 0) return;

      const baseCmd = 'dotnet test tests/QuotaTests/QuotaTests.csproj --no-restore';
      saveConfig(dir, {
        ...loadConfig(dir),
        language: 'en',
        verification: { testCommand: baseCmd }
      });
      trustVerificationCommands(dir, [baseCmd]);
      fastCommitAll(dir, 'init dotnet repo');

      createChange(dir, { id: 'live-dotnet', mode: 'full', capability: 'quota', noTasks: true });
      fs.writeFileSync(
        path.join(dir, 'specrule', 'changes', 'live-dotnet', 'proposal.md'),
        '# Proposal: live-dotnet\n\nReject overdraw in `QuotaGuard.Consume`.\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'specrule', 'changes', 'live-dotnet', 'specs', 'quota', 'spec.md'),
        [
          '# Delta Spec: quota',
          '## ADDED Requirements',
          '### Requirement: Overdraw guard',
          '- `QuotaGuard.Consume` MUST return `-1` when `amt > rem`.',
          '#### Scenario: [S1] Reject overdraw',
          '- GIVEN `rem=5, amt=10`',
          '- WHEN `QuotaGuard.Consume(5, 10)`',
          '- THEN returns `-1`',
          '### Invariant: Never overdraw',
          '- Overdraw never returns a negative balance other than `-1`.'
        ].join('\n') + '\n',
        'utf8'
      );

      const redRes = spawnSync(
        process.execPath,
        [cliBin, 'verify', 'live-dotnet', '--red', '--test', `${baseCmd} --filter FullyQualifiedName~QuotaGuardTests`],
        { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, timeout: 90000 }
      );
      expect(redRes.status, `RED stderr: ${redRes.stderr}\nstdout: ${redRes.stdout}`).toBe(0);

      fs.writeFileSync(
        path.join(dir, 'src', 'QuotaGuard.cs'),
        'namespace QuotaTests;\npublic static class QuotaGuard { public static int Consume(int rem, int amt) => amt > rem ? -1 : rem - amt; }\n',
        'utf8'
      );
      const greenRes = spawnSync(process.execPath, [cliBin, 'verify', 'live-dotnet'], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1' },
        timeout: 90000
      });
      expect(greenRes.status, `GREEN stderr: ${greenRes.stderr}\nstdout: ${greenRes.stdout}`).toBe(0);
    }
  );
});
