import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runInitCommand } from '../src/commands/init.js';
import {
  applyMultiModuleProbeToConfigYaml,
  runProbeSetupWizard
} from '../src/commands/doctor-probe-setup.js';
import { loadConfigSafe } from '../src/core/config.js';
import {
  detectMultiModuleManualProbeAdvice,
  formatMultiModuleAdviceBlock
} from '../src/core/probe-runner/multimodule-advisor.js';
import {
  isCommandSetTrusted,
  trustAdditionalVerificationCommands,
  trustVerificationCommands
} from '../src/core/trust.js';

const repoRoot = path.resolve(process.cwd());
const binPath = path.join(repoRoot, 'bin', 'specrule.js');
const tempDirs: string[] = [];

function createGitRepo(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# test\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function createIsolatedHome(prefix: string): { homeDir: string; trustStorePath: string } {
  const homeDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(homeDir);
  return {
    homeDir,
    trustStorePath: path.join(homeDir, '.specrule', 'trusted-commands.json')
  };
}

function runCli(cwd: string, args: string[], homeDir?: string) {
  const env = homeDir
    ? { ...process.env, HOME: homeDir, USERPROFILE: homeDir }
    : process.env;
  return spawnSync(process.execPath, [binPath, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 60_000
  });
}

function setupMavenMultiModule(dir: string): void {
  fs.writeFileSync(
    path.join(dir, 'pom.xml'),
    '<project><packaging>pom</packaging><modules><module>service-a</module><module>service-b</module></modules></project>\n',
    'utf8'
  );
  fs.mkdirSync(path.join(dir, 'service-a', 'src', 'test', 'java'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'service-b', 'src', 'test', 'java'), { recursive: true });
}

function setupGradleMultiProject(dir: string): void {
  fs.writeFileSync(
    path.join(dir, 'settings.gradle.kts'),
    'rootProject.name = "demo"\ninclude(":app", ":core")\n',
    'utf8'
  );
  fs.mkdirSync(path.join(dir, 'app', 'src', 'test', 'kotlin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'core', 'src', 'test', 'java'), { recursive: true });
}

function setupCSharpMultiProject(dir: string): void {
  fs.writeFileSync(path.join(dir, 'Demo.sln'), 'Microsoft Visual Studio Solution File\n', 'utf8');
  fs.mkdirSync(path.join(dir, 'Tests.Unit'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Tests.Integration'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'Tests.Unit', 'Tests.Unit.csproj'),
    '<Project Sdk="Microsoft.NET.Sdk"></Project>\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'Tests.Integration', 'Tests.Integration.csproj'),
    '<Project Sdk="Microsoft.NET.Sdk"></Project>\n',
    'utf8'
  );
}

function setupUnityProject(dir: string): void {
  fs.mkdirSync(path.join(dir, 'Assets', 'Scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Assets', 'Tests'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'ProjectSettings'), { recursive: true });
}

function setupCMakeProject(dir: string): void {
  fs.writeFileSync(
    path.join(dir, 'CMakeLists.txt'),
    'cmake_minimum_required(VERSION 3.20)\nenable_testing()\n',
    'utf8'
  );
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
}

function setupCargoVirtualWorkspace(dir: string): void {
  fs.writeFileSync(
    path.join(dir, 'Cargo.toml'),
    '[workspace]\nmembers = ["crates/*"]\n',
    'utf8'
  );
  fs.mkdirSync(path.join(dir, 'crates', 'billing', 'tests'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'crates', 'ledger', 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'crates', 'billing', 'Cargo.toml'),
    '[package]\nname = "acme-billing"\nversion = "0.1.0"\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'crates', 'ledger', 'Cargo.toml'),
    '[package]\nname = "acme-ledger"\nversion = "0.1.0"\n',
    'utf8'
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.14.0 enterprise multi-module interactive probe setup wizard', () => {
  it('[S1] configures all 6 multi-module ecosystems via --setup-probe --module <label> preserving comments, never auto-trusting, and flipping doctor green', () => {
    const { homeDir, trustStorePath } = createIsolatedHome('sr-mm-home-');

    // 1. Maven multi-module with custom user comments & inline comments in specrule/config.yaml
    const mvnDir = createGitRepo('sr-mm-wiz-mvn-');
    setupMavenMultiModule(mvnDir);
    expect(runCli(mvnDir, ['init', '--tools', 'universal', '--yes'], homeDir).status).toBe(0);

    const cfgPath = path.join(mvnDir, 'specrule', 'config.yaml');
    const customComment = '# TEAM_CUSTOM_COMMENT: keep-me-intact\n';
    const rawBefore = fs.readFileSync(cfgPath, 'utf8');
    fs.writeFileSync(cfgPath, `${customComment}${rawBefore}`, 'utf8');

    const docBefore = JSON.parse(runCli(mvnDir, ['doctor', '--json'], homeDir).stdout) as {
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    expect(docBefore.checks.find((c) => c.name.includes('Multi-module probe config'))?.status).toBe(
      'warn'
    );

    const setupRes = runCli(
      mvnDir,
      ['doctor', '--setup-probe', '--module', 'service-b', '--json'],
      homeDir
    );
    expect(setupRes.status).toBe(0);
    const setupJson = JSON.parse(setupRes.stdout) as {
      ok: boolean;
      configured: boolean;
      trusted: boolean;
      selected: { label: string; probeTargetDir: string; probeCommand: string } | null;
    };
    expect(setupJson.ok).toBe(true);
    expect(setupJson.configured).toBe(true);
    expect(setupJson.trusted).toBe(false);
    expect(setupJson.selected).toEqual({
      label: 'service-b',
      probeTargetDir: 'service-b/src/test/java',
      probeCommand: 'mvn -pl service-b test -Dtest=SrProbe*'
    });

    const rawAfter = fs.readFileSync(cfgPath, 'utf8');
    expect(rawAfter).toContain('# TEAM_CUSTOM_COMMENT: keep-me-intact');
    const loaded = loadConfigSafe(mvnDir);
    expect(loaded.parseError).toBeNull();
    expect(loaded.configErrors).toEqual([]);
    expect(loaded.config.verification.probeTargetDir).toBe('service-b/src/test/java');
    expect(loaded.config.verification.probeCommand).toBe('mvn -pl service-b test -Dtest=SrProbe*');

    // MUST NEVER auto-trust in --module mode
    expect(
      isCommandSetTrusted(mvnDir, ['mvn -pl service-b test -Dtest=SrProbe*'], trustStorePath)
    ).toBe(false);

    // Doctor multi-module check now flips from warn -> ok
    const docAfter = JSON.parse(runCli(mvnDir, ['doctor', '--json'], homeDir).stdout) as {
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    expect(docAfter.checks.find((c) => c.name.includes('Multi-module probe config'))?.status).toBe(
      'ok'
    );

    // 2. Gradle multi-project (:core)
    const gradleDir = createGitRepo('sr-mm-wiz-gradle-');
    setupGradleMultiProject(gradleDir);
    expect(runCli(gradleDir, ['init', '--tools', 'universal', '--yes'], homeDir).status).toBe(0);
    const gradleSetup = runCli(
      gradleDir,
      ['doctor', '--setup-probe', '--module', ':core'],
      homeDir
    );
    expect(gradleSetup.status).toBe(0);
    expect(gradleSetup.stdout).toMatch(/--trust/);
    expect(loadConfigSafe(gradleDir).config.verification.probeTargetDir).toBe('core/src/test/java');
    expect(loadConfigSafe(gradleDir).config.verification.probeCommand).toContain(':core:test');

    // 3. C# multi-project .sln (Tests.Unit)
    const csDir = createGitRepo('sr-mm-wiz-cs-');
    setupCSharpMultiProject(csDir);
    expect(runCli(csDir, ['init', '--tools', 'universal', '--yes'], homeDir).status).toBe(0);
    expect(
      runCli(csDir, ['doctor', '--setup-probe', '--module', 'Tests.Unit', '--json'], homeDir).status
    ).toBe(0);
    expect(loadConfigSafe(csDir).config.verification.probeTargetDir).toBe('Tests.Unit');
    expect(loadConfigSafe(csDir).config.verification.probeCommand).toContain(
      'Tests.Unit/Tests.Unit.csproj'
    );

    // 4. Unity workspace (Unity)
    const unityDir = createGitRepo('sr-mm-wiz-unity-');
    setupUnityProject(unityDir);
    expect(runCli(unityDir, ['init', '--tools', 'universal', '--yes'], homeDir).status).toBe(0);
    expect(
      runCli(unityDir, ['doctor', '--setup-probe', '--module', 'Unity', '--json'], homeDir).status
    ).toBe(0);
    expect(loadConfigSafe(unityDir).config.verification.probeTargetDir).toBe('Assets/Tests');
    expect(loadConfigSafe(unityDir).config.verification.probeCommand).toContain('dotnet test');

    // 5. CMake C/C++ (CMake / CTest)
    const cmakeDir = createGitRepo('sr-mm-wiz-cmake-');
    setupCMakeProject(cmakeDir);
    expect(runCli(cmakeDir, ['init', '--tools', 'universal', '--yes'], homeDir).status).toBe(0);
    expect(
      runCli(cmakeDir, ['doctor', '--setup-probe', '--module', 'CMake / CTest', '--json'], homeDir)
        .status
    ).toBe(0);
    expect(loadConfigSafe(cmakeDir).config.verification.probeTargetDir).toBe('tests');
    expect(loadConfigSafe(cmakeDir).config.verification.probeCommand).toContain('ctest');

    // 6. Cargo virtual workspace (acme-ledger)
    const cargoDir = createGitRepo('sr-mm-wiz-cargo-');
    setupCargoVirtualWorkspace(cargoDir);
    expect(runCli(cargoDir, ['init', '--tools', 'universal', '--yes'], homeDir).status).toBe(0);
    expect(
      runCli(cargoDir, ['doctor', '--setup-probe', '--module', 'acme-ledger', '--json'], homeDir)
        .status
    ).toBe(0);
    expect(loadConfigSafe(cargoDir).config.verification.probeTargetDir).toBe('crates/ledger/tests');
    expect(loadConfigSafe(cargoDir).config.verification.probeCommand).toBe(
      'cargo test -p acme-ledger --tests'
    );
  });

  it('[S2] keeps non-TTY --setup-probe read-only and fails closed on invalid flags, unknown/padded module, forbidden dirs/reserved names, corrupt/anchored/aliased/proto YAML, and symlinks', () => {
    const { homeDir } = createIsolatedHome('sr-mm-neg-home-');
    const mvnDir = createGitRepo('sr-mm-neg-mvn-');
    setupMavenMultiModule(mvnDir);
    expect(runCli(mvnDir, ['init', '--tools', 'universal', '--yes'], homeDir).status).toBe(0);
    const cfgPath = path.join(mvnDir, 'specrule', 'config.yaml');
    const cfgBefore = fs.readFileSync(cfgPath, 'utf8');

    // 1. Non-TTY --setup-probe without --module MUST NOT guess or mutate config.yaml
    const previewRes = runCli(mvnDir, ['doctor', '--setup-probe', '--json'], homeDir);
    expect(previewRes.status).toBe(0);
    const previewJson = JSON.parse(previewRes.stdout) as {
      ok: boolean;
      detected: boolean;
      configured: boolean;
      candidates: Array<{ label: string }>;
    };
    expect(previewJson.ok).toBe(true);
    expect(previewJson.detected).toBe(true);
    expect(previewJson.configured).toBe(false);
    expect(previewJson.candidates.map((c) => c.label)).toEqual(['service-a', 'service-b']);
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgBefore);

    // 2. --module without --setup-probe and --setup-probe --fix fail closed
    expect(runCli(mvnDir, ['doctor', '--module', 'service-a'], homeDir).status).not.toBe(0);
    expect(runCli(mvnDir, ['doctor', '--fix', '--setup-probe'], homeDir).status).not.toBe(0);
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgBefore);

    // 3. Unknown, empty, or whitespace-padded --module fails closed strictly (exact match)
    for (const badLabel of ['nonexistent-mod', '', ' service-a ']) {
      const badMod = runCli(
        mvnDir,
        ['doctor', '--setup-probe', '--module', badLabel, '--json'],
        homeDir
      );
      expect(badMod.status).not.toBe(0);
      expect(badMod.stdout + badMod.stderr).toContain('service-a');
      expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgBefore);
    }

    // 4. Non-multi-module repo: --setup-probe is benign no-op; --setup-probe --module fails closed
    const plainDir = createGitRepo('sr-mm-plain-');
    expect(runCli(plainDir, ['init', '--tools', 'universal', '--yes'], homeDir).status).toBe(0);
    const plainNoop = runCli(plainDir, ['doctor', '--setup-probe', '--json'], homeDir);
    expect(plainNoop.status).toBe(0);
    expect(JSON.parse(plainNoop.stdout)).toMatchObject({
      ok: true,
      detected: false,
      configured: false
    });
    expect(
      runCli(plainDir, ['doctor', '--setup-probe', '--module', 'any'], homeDir).status
    ).not.toBe(0);

    // 5. Corrupt YAML, aliased verification, nested anchor inside probeCommand, aliased probeCommand, and prototype keys fail closed
    const badYamlPayloads = [
      'version: 1\nverification: [unclosed\n',
      'version: 1\nshared: &shared_ver\n  testCommand: "mvn test"\nverification: *shared_ver\n',
      'version: 1\nbase: &cmd "mvn test"\nverification:\n  probeCommand: *cmd\n',
      'version: 1\nverification:\n  probeCommand:\n    nested: &inner "x"\nother: *inner\n',
      'version: 1\n__proto__:\n  polluted: true\nverification:\n  testCommand: "mvn test"\n',
      'version: 1\n---\nversion: 2\n'
    ];
    for (const payload of badYamlPayloads) {
      fs.writeFileSync(cfgPath, payload, 'utf8');
      expect(() =>
        applyMultiModuleProbeToConfigYaml(mvnDir, {
          label: 'service-a',
          probeTargetDir: 'service-a/src/test/java',
          probeCommand: 'mvn -pl service-a test -Dtest=SrProbe*'
        })
      ).toThrow(/INVALID_CONFIG|verification|alias|anchor|prototype|YAML/i);
      expect(fs.readFileSync(cfgPath, 'utf8')).toBe(payload);
    }

    // 6. UTF-8 BOM, `verification: null # keep me`, and special YAML chars preserve cleanly
    const bomNullYaml = '\uFEFF# header\r\nversion: 1\r\nverification: null # keep-null-comment\r\n';
    fs.writeFileSync(cfgPath, bomNullYaml, 'utf8');
    applyMultiModuleProbeToConfigYaml(mvnDir, {
      label: ':core',
      probeTargetDir: 'service-a/src/test/java',
      probeCommand: './gradlew :core:test --tests "SrProbe*" # special'
    });
    const bomAfter = fs.readFileSync(cfgPath, 'utf8');
    expect(bomAfter.startsWith('\uFEFF')).toBe(true);
    expect(bomAfter).toContain('# keep-null-comment');
    expect(bomAfter).toContain('\r\n');
    expect(loadConfigSafe(mvnDir).config.verification.probeCommand).toBe(
      './gradlew :core:test --tests "SrProbe*" # special'
    );

    // 7. Forbidden dirs, Windows reserved device names, traversal, and Unicode line separators rejected
    fs.writeFileSync(cfgPath, cfgBefore, 'utf8');
    const badCandidates = [
      { label: 'e1', probeTargetDir: '../outside/tests', probeCommand: 'mvn test' },
      { label: 'e2', probeTargetDir: 'specrule/specs', probeCommand: 'mvn test' },
      { label: 'e3', probeTargetDir: 'node_modules/pkg', probeCommand: 'mvn test' },
      { label: 'e4', probeTargetDir: 'dist/tests', probeCommand: 'mvn test' },
      { label: 'e5', probeTargetDir: 'CON', probeCommand: 'mvn test' },
      { label: 'e6', probeTargetDir: 'NUL/tests', probeCommand: 'mvn test' },
      { label: 'e7', probeTargetDir: 'AUX.txt/tests', probeCommand: 'mvn test' },
      { label: 'e8', probeTargetDir: 'service-a/src/test/java', probeCommand: 'mvn\u2028test' }
    ];
    for (const cand of badCandidates) {
      expect(() => applyMultiModuleProbeToConfigYaml(mvnDir, cand)).toThrow(/INVALID_CONFIG/i);
      expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgBefore);
    }

    // 8. Symlinked specrule/config.yaml fails closed (skip cleanly only if host disallows file symlinks)
    const outsideDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-mm-out-')));
    tempDirs.push(outsideDir);
    const outsideCfg = path.join(outsideDir, 'stolen.yaml');
    fs.writeFileSync(outsideCfg, cfgBefore, 'utf8');
    const symDir = createGitRepo('sr-mm-sym-');
    setupMavenMultiModule(symDir);
    fs.mkdirSync(path.join(symDir, 'specrule'), { recursive: true });
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideCfg, path.join(symDir, 'specrule', 'config.yaml'));
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows environment without symlink privilege
    }
    if (symlinkCreated) {
      expect(() =>
        applyMultiModuleProbeToConfigYaml(symDir, {
          label: 'service-a',
          probeTargetDir: 'service-a/src/test/java',
          probeCommand: 'mvn -pl service-a test -Dtest=SrProbe*'
        })
      ).toThrow(/ADAPTER_SYMLINK_ESCAPE|symlink/i);
      expect(fs.readFileSync(outsideCfg, 'utf8')).toBe(cfgBefore);
    }
  });

  it('[S3] supports interactive TTY selection, cancel, AbortError/EOF safety, yes:true override block, overwrite guard, explicit [y/N] trust merging, and init reuse', async () => {
    const { trustStorePath } = createIsolatedHome('sr-mm-tty-home-');
    const mvnDir = createGitRepo('sr-mm-tty-mvn-');
    setupMavenMultiModule(mvnDir);
    await runInitCommand({ cwd: mvnDir, tools: 'universal', lang: 'en', yes: true });

    const cfgPath = path.join(mvnDir, 'specrule', 'config.yaml');
    const cfgInitial = fs.readFileSync(cfgPath, 'utf8');

    // Seed an already-trusted testCommand so we prove trust merging NEVER clobbers existing trust
    trustVerificationCommands(mvnDir, ['mvn test'], trustStorePath);
    expect(isCommandSetTrusted(mvnDir, ['mvn test'], trustStorePath)).toBe(true);

    // 1. Passing yes:true MUST disable interactivity even when interactive:true is set
    const resYesBlocked = await runProbeSetupWizard(mvnDir, {
      interactive: true,
      yes: true,
      promptFn: async () => '1',
      trustStorePath
    });
    expect(resYesBlocked.ok).toBe(true);
    expect(resYesBlocked.configured).toBe(false);
    expect(resYesBlocked.trusted).toBe(false);
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgInitial);

    // 2. Pressing Enter (empty), '0', invalid input, or AbortError before write cancels with zero writes
    for (const ans of ['', '0', '99', 'not-a-number']) {
      const res = await runProbeSetupWizard(mvnDir, {
        interactive: true,
        promptFn: async () => ans,
        trustStorePath
      });
      expect(res.cancelled).toBe(true);
      expect(res.configured).toBe(false);
      expect(res.trusted).toBe(false);
      expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgInitial);
    }

    const resAbortBefore = await runProbeSetupWizard(mvnDir, {
      interactive: true,
      promptFn: async () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      },
      trustStorePath
    });
    expect(resAbortBefore.ok).toBe(true);
    expect(resAbortBefore.cancelled).toBe(true);
    expect(resAbortBefore.configured).toBe(false);
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgInitial);

    // 3. Selecting candidate #2 + AbortError on trust prompt -> writes config cleanly, never crashes, never trusts
    let step = 0;
    const resAbortOnTrust = await runProbeSetupWizard(mvnDir, {
      interactive: true,
      promptFn: async () => {
        step++;
        if (step === 1) return '2';
        const err = new Error('readline was closed');
        err.name = 'AbortError';
        throw err;
      },
      trustStorePath
    });
    expect(resAbortOnTrust.ok).toBe(true);
    expect(resAbortOnTrust.configured).toBe(true);
    expect(resAbortOnTrust.trusted).toBe(false);
    expect(resAbortOnTrust.cancelled).toBe(true);
    expect(resAbortOnTrust.selected?.label).toBe('service-b');
    expect(
      isCommandSetTrusted(mvnDir, ['mvn -pl service-b test -Dtest=SrProbe*'], trustStorePath)
    ).toBe(false);

    // 4. Re-running interactive wizard when already configured: declining overwrite leaves config untouched
    const cfgAfterB = fs.readFileSync(cfgPath, 'utf8');
    const resKeepExisting = await runProbeSetupWizard(mvnDir, {
      interactive: true,
      promptFn: async () => 'n',
      trustStorePath
    });
    expect(resKeepExisting.cancelled).toBe(true);
    expect(resKeepExisting.alreadyConfigured).toBe(true);
    expect(resKeepExisting.configured).toBe(false);
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgAfterB);

    // 5. Confirming overwrite ('y') + choosing #1 ('1') + trusting ('y') -> merges trust preserving 'mvn test'
    const answersOverwriteAndTrust = ['y', '1', 'y'];
    const resTrusted = await runProbeSetupWizard(mvnDir, {
      interactive: true,
      promptFn: async () => answersOverwriteAndTrust.shift() ?? '',
      trustStorePath
    });
    expect(resTrusted.ok).toBe(true);
    expect(resTrusted.configured).toBe(true);
    expect(resTrusted.trusted).toBe(true);
    expect(resTrusted.selected?.label).toBe('service-a');
    expect(loadConfigSafe(mvnDir).config.verification.probeTargetDir).toBe(
      'service-a/src/test/java'
    );
    expect(
      isCommandSetTrusted(
        mvnDir,
        ['mvn test', 'mvn -pl service-a test -Dtest=SrProbe*'],
        trustStorePath
      )
    ).toBe(true);

    // Trusting additional init commands afterwards MUST also preserve previously trusted probeCommand
    trustAdditionalVerificationCommands(mvnDir, ['mvn compile'], trustStorePath);
    expect(
      isCommandSetTrusted(
        mvnDir,
        ['mvn test', 'mvn compile', 'mvn -pl service-a test -Dtest=SrProbe*'],
        trustStorePath
      )
    ).toBe(true);

    // 6. Interactive `init` reuse on a fresh multi-module repo (without yes:true) + preservation on re-init
    const initRepo = createGitRepo('sr-mm-init-reuse-');
    setupMavenMultiModule(initRepo);
    const initPrompts = ['1', 'y'];
    await runInitCommand({
      cwd: initRepo,
      tools: 'universal',
      lang: 'en',
      mode: 'full',
      _probeSetupTestHooks: {
        interactive: true,
        promptFn: async () => initPrompts.shift() ?? '',
        trustStorePath
      }
    });
    expect(loadConfigSafe(initRepo).config.verification.probeTargetDir).toBe(
      'service-a/src/test/java'
    );
    expect(
      isCommandSetTrusted(initRepo, ['mvn -pl service-a test -Dtest=SrProbe*'], trustStorePath)
    ).toBe(true);

    // Re-running `init --yes` MUST preserve existing probeTargetDir & probeCommand
    await runInitCommand({ cwd: initRepo, tools: 'universal', lang: 'en', yes: true });
    expect(loadConfigSafe(initRepo).config.verification.probeTargetDir).toBe(
      'service-a/src/test/java'
    );
    expect(loadConfigSafe(initRepo).config.verification.probeCommand).toBe(
      'mvn -pl service-a test -Dtest=SrProbe*'
    );
  });

  it('[S4] keeps default doctor read-only with --setup-probe hint, handles partial config & init configErrors fail-closed, keeps init --yes free of auto-guessing, and locks CLI at 26 subcommands', () => {
    const { homeDir } = createIsolatedHome('sr-mm-compat-home-');
    const mvnDir = createGitRepo('sr-mm-compat-mvn-');
    setupMavenMultiModule(mvnDir);

    // 1. `init --yes` MUST NOT auto-select any module
    const initRes = runCli(mvnDir, ['init', '--tools', 'universal', '--yes'], homeDir);
    expect(initRes.status).toBe(0);
    expect(initRes.stdout).toContain('specrule doctor --setup-probe');
    const cfgAfterInit = loadConfigSafe(mvnDir).config;
    expect(cfgAfterInit.verification.probeTargetDir).toBeUndefined();
    expect(cfgAfterInit.verification.probeCommand).toBeUndefined();

    // 2. Default `doctor` stays 100% read-only and includes actionable `--setup-probe` hint
    const cfgPath = path.join(mvnDir, 'specrule', 'config.yaml');
    const rawBefore = fs.readFileSync(cfgPath, 'utf8');
    const docRes = runCli(mvnDir, ['doctor', '--json'], homeDir);
    expect(docRes.status).toBe(0);
    const docOut = JSON.parse(docRes.stdout) as {
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    const mmCheck = docOut.checks.find((c) => c.name.includes('Multi-module probe config'));
    expect(mmCheck?.status).toBe('warn');
    expect(mmCheck?.detail).toContain('specrule doctor --setup-probe');
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(rawBefore);

    // 3. Partial probe config (probeCommand set, probeTargetDir missing) MUST still warn consistently in doctor & init
    const partialYaml = `${rawBefore.trimEnd()}\n  probeCommand: "mvn -pl service-a test -Dtest=SrProbe*"\n`;
    fs.writeFileSync(cfgPath, partialYaml, 'utf8');
    const docPartial = JSON.parse(runCli(mvnDir, ['doctor', '--json'], homeDir).stdout) as {
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    const mmPartial = docPartial.checks.find((c) => c.name.includes('Multi-module probe config'));
    expect(mmPartial?.status).toBe('warn');
    expect(mmPartial?.detail).toContain('probeTargetDir');

    const initPartial = runCli(mvnDir, ['init', '--tools', 'universal', '--yes'], homeDir);
    expect(initPartial.status).toBe(0);
    expect(initPartial.stdout).toContain('probeTargetDir');

    // 4. Semantically invalid config (`configErrors`, e.g. malformed workflow.riskGlobs) MUST fail closed on `specrule init` without overwriting
    const invalidRiskYaml = '# KEEP_ME\nversion: 1\nworkflow:\n  riskGlobs:\n    bad: true\n';
    fs.writeFileSync(cfgPath, invalidRiskYaml, 'utf8');
    const initInvalidRes = runCli(mvnDir, ['init', '--tools', 'universal', '--yes'], homeDir);
    expect(initInvalidRes.status).not.toBe(0);
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(invalidRiskYaml);

    // 5. formatMultiModuleAdviceBlock also points users to `specrule doctor --setup-probe`
    const advice = detectMultiModuleManualProbeAdvice(mvnDir);
    expect(formatMultiModuleAdviceBlock(advice)).toContain('specrule doctor --setup-probe');

    // 6. Strictly 26 top-level CLI subcommands (no 27th command added)
    const cliSrc = fs.readFileSync(path.join(repoRoot, 'src', 'cli.ts'), 'utf8');
    expect((cliSrc.match(/\.command\(/g) ?? []).length).toBe(26);
  });
});
