import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TOOL_ADAPTERS } from '../src/adapters/registry.js';
import { createChange } from '../src/core/change-manager.js';
import { loadConfig, saveConfig } from '../src/core/config.js';
import { buildStrictProbeActionGuidance } from '../src/core/probe-runner.js';
import { probeReferencesProdCode } from '../src/core/probe-runner/import-guard.js';
import { cleanupMountedArtifacts } from '../src/core/probe-runner/mount-helpers.js';
import { detectProbeRunnerCommand } from '../src/core/probe-runner/runner-detect.js';
import { getLanguageDriverById } from '../src/core/red-receipt.js';
import { fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const repoRoot = path.resolve(process.cwd());
const cliBin = path.resolve(repoRoot, 'bin', 'specrule.js');
const tempDirs: string[] = [];

function mkRepo(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  fastInitGit(dir);
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  return dir;
}

function hasSystemDotnetBinary(): boolean {
  const res = spawnSync('dotnet', ['--info'], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: 5000
  });
  return !res.error && res.status === 0;
}

const VALID_TEST_CSPROJ = [
  '<Project Sdk="Microsoft.NET.Sdk">',
  '  <PropertyGroup>',
  '    <TargetFramework>net8.0</TargetFramework>',
  '    <IsPackable>false</IsPackable>',
  '  </PropertyGroup>',
  '  <ItemGroup>',
  '    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.11.0" />',
  '    <PackageReference Include="xunit" Version="2.9.0" />',
  '  </ItemGroup>',
  '</Project>'
].join('\n');

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

describe('v0.9.1 deterministic CI, Go live matrix, C# native auto-probe, migration compat, and GUI IDE protocol', () => {
  it('[S1] enforces PR-scoped concurrency and 5-job macOS Node 22 matrix in ci.yml without retired macos-13', () => {
    const ciYml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ciYml).toMatch(/^\s*concurrency:\s*$/m);
    expect(ciYml).toContain(
      "group: ${{ github.workflow }}-${{ github.event_name == 'pull_request' && github.ref || github.sha }}"
    );
    expect(ciYml).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
    expect(ciYml).not.toMatch(/cancel-in-progress:\s*true\b/);
    expect(ciYml).toMatch(/exclude:\s*\r?\n\s*-\s*os:\s*macos-latest\s*\r?\n\s*node-version:\s*20\b/);
    expect(ciYml).not.toContain('macos-13');
  });

  it('[S2] wires real Go RED->GREEN verification in live compiled suite and updates honest matrix docs', () => {
    const liveSuite = fs.readFileSync(
      path.join(repoRoot, 'tests', 'v090-compiled-live-red.test.ts'),
      'utf8'
    );
    expect(liveSuite).toContain('detectGoToolchain');
    expect(liveSuite).toContain('go test ./pkg/quota');

    const verifyDoc = fs.readFileSync(
      path.join(repoRoot, 'docs', 'verification', 'adapter-verification-v090.md'),
      'utf8'
    );
    expect(verifyDoc).toMatch(/Go.*Live 3-OS CI/i);
    expect(verifyDoc).toMatch(/C#.*native/i);
    expect(verifyDoc).toMatch(/CMakeLists\.txt/i);
  });

  it('[S3] upgrades C# single SDK-style test .csproj to native auto-probe while failing closed on ambiguity, partial classes, and class collisions', () => {
    // 1. LanguageDriver honesty: C#, Java & Kotlin -> native; C++ remains permanent manual-cmd
    expect(getLanguageDriverById('csharp')?.autoProbe).toBe('native');
    expect(getLanguageDriverById('java')?.autoProbe).toBe('native');
    expect(getLanguageDriverById('kotlin')?.autoProbe).toBe('native');
    expect(getLanguageDriverById('cpp')?.autoProbe).toBe('manual-cmd');

    // 2. Positive: unambiguous single SDK-style test .csproj + same-namespace prod reference + probe hint
    const dir = mkRepo('sr-v091-cs-native-');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests', 'QuotaTests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'QuotaGuard.cs'),
      'namespace QuotaTests;\npublic static class QuotaGuard { public static int Consume(int rem, int amt) => amt > rem ? -1 : rem - amt; }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'QuotaTests', 'QuotaTests.csproj'),
      VALID_TEST_CSPROJ,
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'QuotaTests', 'QuotaGuardTests.cs'),
      'using Xunit;\nnamespace QuotaTests;\npublic class QuotaGuardTests { [Fact] public void S1_Ok() { Assert.Equal(-1, QuotaGuard.Consume(5, 10)); } }\n',
      'utf8'
    );
    saveConfig(dir, {
      ...loadConfig(dir),
      language: 'en',
      verification: { testCommand: 'dotnet test tests/QuotaTests/QuotaTests.csproj' }
    });
    createChange(dir, { id: 'cs-probe', mode: 'full', capability: 'quota', noTasks: true });

    const probeRel = 'specrule/changes/cs-probe/.probes/SrProbeQuotaTests.cs';
    const probeAbs = path.join(dir, ...probeRel.split('/'));
    fs.mkdirSync(path.dirname(probeAbs), { recursive: true });
    const validProbeCode = [
      'using Xunit;',
      'namespace QuotaTests;',
      'public class SrProbeQuotaTests {',
      '    [Fact]',
      '    public void S1_RejectsOverdraw() {',
      '        Assert.Equal(-1, QuotaGuard.Consume(5, 10));',
      '    }',
      '    [Fact]',
      '    public void S2_AllowsWithinLimit() {',
      '        Assert.Equal(3, QuotaGuard.Consume(5, 2));',
      '    }',
      '}'
    ].join('\n');
    fs.writeFileSync(probeAbs, validProbeCode, 'utf8');

    // Same-namespace C# probe referencing src/QuotaGuard.cs must satisfy prod-code import check
    expect(probeReferencesProdCode(validProbeCode, dir, probeRel)).toBe(true);

    // STRICT probe guidance for C# must emit C# filename & class guidance
    const guidance = buildStrictProbeActionGuidance({
      projectRoot: dir,
      changeId: 'cs-probe',
      relBrief: 'specrule/changes/cs-probe/.review-brief.md',
      productionFiles: ['src/QuotaGuard.cs'],
      finishRerunMd: '`specrule finish cs-probe`'
    });
    expect(guidance.probeRelPath).toBe('specrule/changes/cs-probe/.probes/SrProbeAdversarialTests.cs');
    expect(guidance.nextCmd).toContain('SrProbeAdversarialTests');

    if (hasSystemDotnetBinary()) {
      const plan = detectProbeRunnerCommand(dir, 'cs-probe', [probeRel], loadConfig(dir));
      try {
        expect(plan.runnerKind).toBe('native');
        expect(plan.argv).toBeDefined();
        expect(plan.argv!.args[0]).toBe('test');
        expect(plan.argv!.args[1]).toBe('./tests/QuotaTests/QuotaTests.csproj');
        expect(plan.env?.DOTNET_CLI_UI_LANGUAGE).toBe('en');
        expect(plan.argv!.args).toContain('--filter');
        const filterIdx = plan.argv!.args.indexOf('--filter');
        expect(plan.argv!.args[filterIdx + 1]).toBe('FullyQualifiedName~QuotaTests.SrProbeQuotaTests.');
        expect(plan.tempFiles.length).toBe(1);
        expect(fs.existsSync(plan.tempFiles[0]!)).toBe(true);
      } finally {
        cleanupMountedArtifacts(plan.tempFiles, plan.createdDirs);
      }
      // Verify cleanup left zero temp probe files behind
      expect(fs.existsSync(path.join(dir, 'tests', 'QuotaTests', 'QuotaTests.csproj'))).toBe(true);
      expect(
        fs.readdirSync(path.join(dir, 'tests', 'QuotaTests')).filter((f) => f.startsWith('SrProbeExec_'))
      ).toEqual([]);
    }

    // 3. Negative: partial class hijacking must be rejected fail-closed
    fs.writeFileSync(
      probeAbs,
      'using Xunit;\nnamespace QuotaTests;\npublic partial class QuotaGuardTests { [Fact] public void S1_Hijack() { Assert.True(true); } }\n',
      'utf8'
    );
    expect(() => detectProbeRunnerCommand(dir, 'cs-probe', [probeRel], loadConfig(dir))).toThrow(
      /PROBE_INVALID.*partial/i
    );

    // 4. Negative: class name suffix collision with existing test class must be rejected fail-closed
    fs.writeFileSync(
      probeAbs,
      'using Xunit;\nnamespace QuotaTests;\npublic class GuardTests { [Fact] public void S1_Collide() { Assert.Equal(-1, QuotaGuard.Consume(5, 10)); } }\n',
      'utf8'
    );
    expect(() => detectProbeRunnerCommand(dir, 'cs-probe', [probeRel], loadConfig(dir))).toThrow(
      /PROBE_INVALID.*collid/i
    );

    // 5. Negative: EnableDefaultCompileItems=false must NOT silently auto-mount (fail-closed)
    fs.writeFileSync(probeAbs, validProbeCode, 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'QuotaTests', 'QuotaTests.csproj'),
      VALID_TEST_CSPROJ.replace(
        '</PropertyGroup>',
        '    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>\n  </PropertyGroup>'
      ),
      'utf8'
    );
    expect(() => detectProbeRunnerCommand(dir, 'cs-probe', [probeRel], loadConfig(dir))).toThrow(
      /PROBE_RUNNER_REQUIRED/
    );

    // 6. Negative: ambiguous multi-test-.csproj solution must fail closed without explicit probeTargetDir
    fs.writeFileSync(
      path.join(dir, 'tests', 'QuotaTests', 'QuotaTests.csproj'),
      VALID_TEST_CSPROJ,
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'tests', 'OtherTests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tests', 'OtherTests', 'OtherTests.csproj'),
      VALID_TEST_CSPROJ,
      'utf8'
    );
    expect(() => detectProbeRunnerCommand(dir, 'cs-probe', [probeRel], loadConfig(dir))).toThrow(
      /PROBE_RUNNER_REQUIRED/
    );
  });

  it('[S4] upgrades v0.7/v0.8 legacy repositories cleanly via update/doctor/validate/context and fails closed on corrupt config', () => {
    const dir = mkRepo('sr-v091-migration-');
    // Construct a legacy v0.7/v0.8 repo layout missing newer optional config fields
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      [
        'version: "0.7.4"',
        'language: zh-CN',
        'tools:',
        '  - claude',
        '  - universal',
        'verification:',
        '  testCommand: "node -e \\"process.exit(0)\\""'
      ].join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'AGENTS.md'),
      [
        '# Team Custom Rules (TOP)',
        '',
        '<!-- SPECRULE:START -->',
        'Old v0.7 SpecRule block that should be replaced',
        '<!-- SPECRULE:END -->',
        '',
        'Custom footer line preserved byte-for-byte.'
      ].join('\n') + '\n',
      'utf8'
    );
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.claude', 'settings.json'),
      JSON.stringify(
        {
          hooks: {
            PreToolUse: [
              {
                matcher: 'Write|Edit',
                hooks: [{ type: 'command', command: 'node .claude/hooks/specrule-pre-tool-guard.mjs' }]
              },
              {
                matcher: 'CustomTool',
                hooks: [{ type: 'command', command: 'echo user-custom-hook' }]
              }
            ]
          }
        },
        null,
        2
      ),
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'auth'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'auth', 'spec.md'),
      [
        '# auth Specification',
        '',
        '## Requirements',
        '',
        '### Requirement: Token guard',
        '- Reject expired tokens.',
        '',
        '#### Scenario [S1]: Reject expired token',
        '- **GIVEN** expired JWT',
        '- **WHEN** verify runs',
        '- **THEN** rejects with 401',
        '',
        '### Invariant: No hardcoded secrets',
        '- Never embed raw JWT secrets in source.',
        '<!-- specrule-forbid: /HARDCODED_SECRET/ | Never hardcode JWT secrets -->'
      ].join('\n') + '\n',
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth.ts'), 'export const verify = () => true;\n', 'utf8');
    fastCommitAll(dir, 'legacy v0.7 repo');

    const upd = spawnSync(process.execPath, [cliBin, 'update'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' }
    });
    expect(upd.status, `update stderr: ${upd.stderr}\nstdout: ${upd.stdout}`).toBe(0);

    // User custom rules preserved outside managed block, managed block refreshed
    const agentsAfter = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    expect(agentsAfter).toContain('# Team Custom Rules (TOP)');
    expect(agentsAfter).toContain('Custom footer line preserved byte-for-byte.');
    expect(agentsAfter).not.toContain('Old v0.7 SpecRule block that should be replaced');

    // Legacy Claude PreToolUse hook upgraded without dropping custom user hook
    const claudeSettings = JSON.parse(
      fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')
    ) as { hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }> } };
    const srHook = claudeSettings.hooks.PreToolUse.find((e) =>
      e.hooks.some((h) => h.command.includes('specrule-pre-tool-guard'))
    );
    expect(srHook?.matcher).toContain('MultiEdit');
    expect(srHook?.matcher).toContain('Bash');
    expect(
      claudeSettings.hooks.PreToolUse.some((e) => e.matcher === 'CustomTool')
    ).toBe(true);

    // Doctor, validate --all, and context radar all pass cleanly
    const doc = spawnSync(process.execPath, [cliBin, 'doctor', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' }
    });
    expect(doc.status, doc.stderr).toBe(0);
    const val = spawnSync(process.execPath, [cliBin, 'validate', '--all'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' }
    });
    expect(val.status, val.stderr).toBe(0);
    const ctx = spawnSync(process.execPath, [cliBin, 'context', 'src/auth.ts', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' }
    });
    expect(ctx.status, ctx.stderr).toBe(0);
    expect(ctx.stdout).toContain('HARDCODED_SECRET');

    // Negative: corrupt legacy config must fail closed without clobbering AGENTS.md
    const agentsBeforeCorrupt = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    fs.writeFileSync(path.join(dir, 'specrule', 'config.yaml'), 'tools: [broken\n  bad: :::\n', 'utf8');
    const badUpd = spawnSync(process.execPath, [cliBin, 'update'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' }
    });
    expect(badUpd.status).not.toBe(0);
    expect(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')).toBe(agentsBeforeCorrupt);
  });

  it('[S5] publishes two-level GUI IDE verification protocol, honest Trae CN record, and keeps unverified IDEs community', () => {
    const protocolPath = path.join(repoRoot, 'docs', 'verification', 'gui-ide-verification-protocol.md');
    expect(fs.existsSync(protocolPath)).toBe(true);
    const protocolMd = fs.readFileSync(protocolPath, 'utf8');
    expect(protocolMd).toContain('Level 1');
    expect(protocolMd).toContain('Level 2');
    expect(protocolMd).toMatch(/verified/i);
    expect(protocolMd).toMatch(/Trae/i);
    expect(protocolMd).toMatch(/Cursor/i);
    expect(protocolMd).toMatch(/Windsurf/i);

    const verifyDoc = fs.readFileSync(
      path.join(repoRoot, 'docs', 'verification', 'adapter-verification-v090.md'),
      'utf8'
    );
    expect(verifyDoc).toContain('Trae CN');
    expect(verifyDoc).toMatch(/Level[- ]1/i);

    // Honest anti-inflation lock: GUI IDEs without Level-2 real session loading evidence MUST stay community;
    // Trae CN 3.4.18 completed Level-2 verification and was promoted in v0.10.1.
    expect(TOOL_ADAPTERS.find((t) => t.id === 'trae')?.maturity).toBe('verified');
    for (const id of ['cursor', 'windsurf']) {
      const adapter = TOOL_ADAPTERS.find((t) => t.id === id);
      expect(adapter?.maturity).toBe('community');
    }

    // Bilingual README honesty: C# single-.csproj native probe & C/C++ manual-cmd rationale
    const readmeZh = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const readmeEn = fs.readFileSync(path.join(repoRoot, 'README_en.md'), 'utf8');
    expect(readmeZh).not.toContain('稳定节奏与入口说明（`v0.8.x`）');
    expect(readmeZh).toContain('CMakeLists.txt');
    expect(readmeEn).toContain('CMakeLists.txt');
    expect(readmeZh).toMatch(/单测试.*`\.csproj`|唯一.*`\.csproj`/);
    expect(readmeEn).toMatch(/single.*`\.csproj`/i);
  });
});
