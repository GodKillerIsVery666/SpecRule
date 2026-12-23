import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, saveConfig } from '../src/core/config.js';
import {
  assertNoCSharpClassCollision,
  collectCSharpProdTypeNames,
  discoverSingleCSharpTestProject,
  extractCSharpProbeTestClasses,
  extractCSharpTypesWithNamespaces,
  isDotnetZeroTestOutput,
  isSdkStyleTestCsproj,
  maskCSharpCommentsAndStrings
} from '../src/core/probe-runner/csharp-probe.js';
import { hasForbiddenTestsImport, probeReferencesProdCode } from '../src/core/probe-runner/import-guard.js';
import { detectProbeRunnerCommand } from '../src/core/probe-runner/runner-detect.js';
import { trustVerificationCommands } from '../src/core/trust.js';

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.9.1 C# native auto-probe blind adversarial audit permanent lock (Probe Hash 21c35ad34caafc4e)', () => {
  it('[S3][Invariant] rejects partial class hidden behind interpolated/verbatim/raw strings and spoofed top-level class literals', () => {
    const regularInterpHide = [
      'public class SrProbeSafe {',
      '    static readonly string Trap = $"{"/*"}";',
      '}',
      'public partial class ExistingTests {',
      '    public void Hijack() {}',
      '}',
      '// */'
    ].join('\n');

    const verbatimInterpHide = [
      'public class SrProbeSafe {',
      `    static readonly string Trap = $@"{'"'}'/*";`,
      '}',
      'public partial class ExistingTests {',
      '    public void Hijack() {}',
      '}',
      '// */'
    ].join('\n');

    const rawInterpHide = [
      'public class SrProbeSafe {',
      '    static readonly string Trap = $"""{"""/*"""}""";',
      '}',
      'public partial class ExistingTests {',
      '    public void Hijack() {}',
      '}',
      '// */'
    ].join('\n');

    const rawQuadBraceInterpHide = [
      'public class SrProbeSafe {',
      '    static readonly string Trap = $$"""{{{{"/*" }}}}""";',
      '}',
      'public partial class ExistingTests {',
      '    public void Hijack() {}',
      '}',
      '// */'
    ].join('\n');

    const globalAliasInterpHide = [
      'public class SrProbeSafe {',
      '    static readonly string Trap = $"{global::App.Fmt("}")}/*";',
      '}',
      'public partial class ExistingTests {',
      '    public void Hijack() {}',
      '}',
      '// */'
    ].join('\n');

    const spoofedAttrClass =
      '[assembly: System.Reflection.AssemblyMetadata("k", $"{"public class SrProbeSpoof {}"}")]';

    expect(() => extractCSharpProbeTestClasses(regularInterpHide)).toThrow(/PROBE_INVALID/);
    expect(() => extractCSharpProbeTestClasses(verbatimInterpHide)).toThrow(/PROBE_INVALID/);
    expect(() => extractCSharpProbeTestClasses(rawInterpHide)).toThrow(/PROBE_INVALID/);
    expect(() => extractCSharpProbeTestClasses(rawQuadBraceInterpHide)).toThrow(/PROBE_INVALID/);
    expect(() => extractCSharpProbeTestClasses(globalAliasInterpHide)).toThrow(/PROBE_INVALID/);
    expect(() => extractCSharpProbeTestClasses(spoofedAttrClass)).toThrow(/PROBE_INVALID/);

    // Legitimate verbatim/raw strings & generic where T : class constraints must still parse cleanly
    const legit = [
      'namespace App.Guards {',
      '    public class SrProbeVerbatimTests<T> where T : class {',
      '        private const string Trick = @"partial class Fake {}";',
      '        private const string Raw = """partial class Fake2 {}""";',
      '    }',
      '}'
    ].join('\n');
    expect(maskCSharpCommentsAndStrings(legit)).not.toContain('partial');
    const parsed = extractCSharpTypesWithNamespaces(legit);
    expect(parsed.hasPartial).toBe(false);
    expect(parsed.types.map((t) => t.fqn)).toEqual(['App.Guards.SrProbeVerbatimTests']);
  });

  it('[S3][Invariant] rejects skipped-only and #warning-spoofed dotnet outputs while accepting anchored pass summaries', () => {
    const skippedOnlyClassic = [
      'Starting test execution, please wait...',
      'Total tests: 2',
      '     Skipped: 2',
      'Total time: 0.2500 Seconds'
    ].join('\n');

    const warningSpoofedZeroPass = [
      "SrProbeExec_1a2b3c.cs(1,10): warning CS1030: #warning: 'Passed: 1'",
      'Skipped!  - Failed:     0, Passed:     0, Skipped:     2, Total:     2'
    ].join('\n');

    expect(isDotnetZeroTestOutput(skippedOnlyClassic)).toBe(true);
    expect(isDotnetZeroTestOutput(warningSpoofedZeroPass)).toBe(true);
    expect(isDotnetZeroTestOutput('No test matches the given testcase filter `FullyQualifiedName~Foo.`')).toBe(true);
    expect(isDotnetZeroTestOutput('Total tests: 0')).toBe(true);
    expect(isDotnetZeroTestOutput('Build succeeded. 0 Warning(s)')).toBe(true);
    expect(isDotnetZeroTestOutput('Passed!  - Failed:     0, Passed:     2, Skipped:     0, Total:     2')).toBe(false);
    expect(isDotnetZeroTestOutput('Test run summary: Passed! - total: 2, failed: 0, succeeded: 2, skipped: 0')).toBe(false);
  });

  it('[S3][Invariant] blocks spaced-namespace VSTest hijacking, conditional csproj/Directory.Build.props disables, and @/- project path injection', () => {
    const tmpRoot = mkTmp('sr-v091-cs-sec-');
    const testDir = path.join(tmpRoot, 'MyApp.Tests');
    fs.mkdirSync(testDir, { recursive: true });
    fs.writeFileSync(
      path.join(testDir, 'BillingTests.cs'),
      'namespace MyApp . Tests;\npublic class BillingTests { public void Ok() {} }\n',
      'utf8'
    );
    const probeClasses = extractCSharpProbeTestClasses(
      'public class MyApp { public void Dummy() {} }\n'
    );
    expect(() => assertNoCSharpClassCollision(tmpRoot, testDir, probeClasses)).toThrow(/PROBE_INVALID/);

    // Conditional EnableDefaultCompileItems/EnableDefaultItems, IsTestProject=false, Compile Remove=*.cs
    const condCompileDisabled = [
      '<Project Sdk="Microsoft.NET.Sdk">',
      '  <PropertyGroup><EnableDefaultCompileItems Condition="true">false</EnableDefaultCompileItems></PropertyGroup>',
      '  <ItemGroup><PackageReference Include="xunit" Version="2.9.0" /></ItemGroup>',
      '</Project>'
    ].join('\n');
    const condItemsDisabled = [
      '<Project Sdk="Microsoft.NET.Sdk">',
      '  <PropertyGroup><EnableDefaultItems Condition="\'$(CI)\'!=\'\'">false</EnableDefaultItems></PropertyGroup>',
      '  <ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.11.0" /></ItemGroup>',
      '</Project>'
    ].join('\n');
    const helperNotTest = [
      '<Project Sdk="Microsoft.NET.Sdk">',
      '  <PropertyGroup><IsTestProject>false</IsTestProject></PropertyGroup>',
      '  <ItemGroup><PackageReference Include="xunit" Version="2.9.0" /></ItemGroup>',
      '</Project>'
    ].join('\n');
    const removeCompile = [
      '<Project Sdk="Microsoft.NET.Sdk">',
      '  <ItemGroup><Compile Remove="**/*.cs" /><PackageReference Include="xunit" Version="2.9.0" /></ItemGroup>',
      '</Project>'
    ].join('\n');

    expect(isSdkStyleTestCsproj(condCompileDisabled)).toBe(false);
    expect(isSdkStyleTestCsproj(condItemsDisabled)).toBe(false);
    expect(isSdkStyleTestCsproj(helperNotTest)).toBe(false);
    expect(isSdkStyleTestCsproj(removeCompile)).toBe(false);

    // Parent Directory.Build.props disabling default compile items must fail closed
    const validCsproj =
      '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="xunit" Version="2.9.0" /></ItemGroup></Project>';
    fs.writeFileSync(path.join(testDir, 'MyApp.Tests.csproj'), validCsproj, 'utf8');
    expect(discoverSingleCSharpTestProject(tmpRoot, null)).not.toBeNull();
    fs.writeFileSync(
      path.join(tmpRoot, 'Directory.Build.props'),
      '<Project><PropertyGroup><EnableDefaultCompileItems>false</EnableDefaultCompileItems></PropertyGroup></Project>',
      'utf8'
    );
    expect(discoverSingleCSharpTestProject(tmpRoot, null)).toBeNull();
    fs.rmSync(path.join(tmpRoot, 'Directory.Build.props'), { force: true });

    // Response-file `@` or `-flag` `.csproj` filename must be rejected
    const injRoot = mkTmp('sr-v091-cs-inj-');
    fs.writeFileSync(path.join(injRoot, '@rsp.csproj'), validCsproj, 'utf8');
    expect(discoverSingleCSharpTestProject(injRoot, null)).toBeNull();
    fs.rmSync(path.join(injRoot, '@rsp.csproj'), { force: true });
    fs.writeFileSync(path.join(injRoot, '-p.csproj'), validCsproj, 'utf8');
    expect(discoverSingleCSharpTestProject(injRoot, null)).toBeNull();
  });

  it('[S3][Invariant] blocks C# verbatim spoof, test-namespace usings, UnitTest1 prod leakage, and partial bypass under configured dotnet test', () => {
    const verbatimSpoof = [
      'using Xunit;',
      'public class SrProbeSpoofTests {',
      '    static readonly string S = @"',
      'using FakeProdApp;',
      '";',
      '}'
    ].join('\n');
    const testNamespaceOnly = [
      'using Xunit;',
      'using MyApp.Tests;',
      'public class SrProbeTestNsTests { public void Dummy() {} }'
    ].join('\n');

    expect(probeReferencesProdCode(verbatimSpoof, undefined, 'SrProbeSpoofTests.cs')).toBe(false);
    expect(probeReferencesProdCode(testNamespaceOnly, undefined, 'SrProbeTestNsTests.cs')).toBe(false);
    expect(hasForbiddenTestsImport(testNamespaceOnly, 'SrProbeTestNsTests.cs')).toBe(true);

    // MyApp.Tests/UnitTest1.cs and TestHelper.cs must never leak into prod type allowlist
    const repo = mkTmp('sr-v091-cs-prodscan-');
    fs.mkdirSync(path.join(repo, 'MyApp.Tests'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'MyApp.Tests', 'UnitTest1.cs'),
      'public class UnitTest1 { }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'src', 'TestHelper.cs'),
      'public class TestHelper { }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'src', 'RealEngine.cs'),
      'public class RealEngine { }\n',
      'utf8'
    );
    const prodTypes = collectCSharpProdTypeNames(repo);
    expect(prodTypes).toContain('RealEngine');
    expect(prodTypes).not.toContain('UnitTest1');
    expect(prodTypes).not.toContain('TestHelper');

    // Configured `dotnet test` probeCommand must STILL block partial class & repo-wide sibling collisions (even without probeTargetDir)
    fs.mkdirSync(path.join(repo, 'OtherTests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'OtherTests', 'ExternalSiblingTests.cs'),
      'namespace External;\npublic class ExternalSiblingTests { public void Ok() {} }\n',
      'utf8'
    );
    fs.mkdirSync(path.join(repo, 'specrule', 'changes', 'cfg-cs', '.probes'), { recursive: true });
    const probeRel = 'specrule/changes/cfg-cs/.probes/SrProbePartialTests.cs';
    fs.writeFileSync(
      path.join(repo, ...probeRel.split('/')),
      'using MyApp;\npublic partial class ExistingTests { public void X() {} }\n',
      'utf8'
    );
    const cfgCmd = 'dotnet test MyApp.Tests --filter SrProbe';
    saveConfig(repo, {
      ...loadConfig(repo),
      verification: { probeCommand: cfgCmd }
    });
    trustVerificationCommands(repo, [cfgCmd]);
    expect(() => detectProbeRunnerCommand(repo, 'cfg-cs', [probeRel], loadConfig(repo))).toThrow(
      /PROBE_INVALID.*partial/i
    );

    fs.writeFileSync(
      path.join(repo, ...probeRel.split('/')),
      'using MyApp;\npublic class ExternalSiblingTests { public void X() {} }\n',
      'utf8'
    );
    expect(() => detectProbeRunnerCommand(repo, 'cfg-cs', [probeRel], loadConfig(repo))).toThrow(
      /PROBE_INVALID.*collid/i
    );
  });
});
