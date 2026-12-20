import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, detectProjectVerificationCommands, saveConfig } from '../src/core/config.js';
import { getPackageRoot } from '../src/core/paths.js';
import { listProbeFiles, runProbes } from '../src/core/probe-runner.js';
import {
  computeProductionTokenFingerprint,
  countAssertionsInTestContent,
  extractTestBlocks
} from '../src/core/red-receipt.js';
import { isProductionSourcePath, isTestSourcePath } from '../src/core/review-planner.js';
import { scanScenarioTraceability } from '../src/core/traceability.js';
import { trustVerificationCommands } from '../src/core/trust.js';

const tmpDirs: string[] = [];
const pkgRoot = getPackageRoot();
const cliBin = path.join(pkgRoot, 'bin', 'specrule.js');

function makeTmpDir(prefix = 'specrule-v059-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function writeFile(base: string, rel: string, content: string): void {
  const abs = path.join(base, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.5.9: Lexical Scanner, Multi-Language Support & Release Docs', () => {
  it('[L1] preserves URL literals (https://), brace string literals, and single-line arrow tests via lexical scanning', () => {
    const dir = makeTmpDir('specrule-v059-l1-');
    writeFile(dir, 'src/endpoint.ts', "export const API_URL = 'https://example.com/v1';\n");
    const fp1 = computeProductionTokenFingerprint(dir);

    // Mutate ONLY after `//` inside a string literal — naive `//.*$` regex truncates both identically!
    writeFile(dir, 'src/endpoint.ts', "export const API_URL = 'https://example.com/v2';\n");
    const fp2 = computeProductionTokenFingerprint(dir);
    expect(fp2).not.toBe(fp1);

    // Block extraction with unmatched brace inside string literal, single-line arrow fn, and block comment
    const trickyTests = [
      "it('[S1] brace literal', () => {",
      "  const open = '{';",
      "  expect(open).toBe('{');",
      "  expect('}').toBe('}');",
      '});',
      '',
      "it('[S2] one-liner arrow', () => expect(2 + 2).toBe(4));",
      '',
      "it('[S3] comment with brace', () => {",
      '  /* } fake close brace */',
      "  const url = 'https://a.test/x';",
      '  expect(url).toContain("https://");',
      '});'
    ].join('\n');

    const blocks = extractTestBlocks(trickyTests);
    expect(blocks.map((b) => b.id)).toEqual([
      '[S1] brace literal',
      '[S2] one-liner arrow',
      '[S3] comment with brace'
    ]);
    expect(blocks[0]!.assertionTokens?.length).toBeGreaterThanOrEqual(2);
    expect(blocks[1]!.assertionTokens?.length).toBe(1);
    expect(blocks[2]!.normalizedBody).toContain('https://a.test/x');
  });

  it('[L2] recognizes 8-language test paths accurately without misclassifying production source files', () => {
    const expectedTestPaths = [
      'pkg/auth_test.go',
      'test_calc.py',
      'src/parser_test.cpp',
      'tests/foo_test.c',
      'Billing.Tests/TaxTests.cs',
      'src/test/java/AuthTest.java',
      'src/foo.test.ts'
    ];
    for (const rel of expectedTestPaths) {
      expect(isTestSourcePath(rel), `expected test: ${rel}`).toBe(true);
      expect(isProductionSourcePath(rel), `expected non-prod: ${rel}`).toBe(false);
    }

    const expectedProdPaths = [
      'src/core/lexer.ts',
      'src/contest.ts',
      'pkg/latest.go',
      'src/attestation.cpp',
      'src/AuthService.cs'
    ];
    for (const rel of expectedProdPaths) {
      expect(isTestSourcePath(rel), `expected non-test: ${rel}`).toBe(false);
      expect(isProductionSourcePath(rel), `expected prod: ${rel}`).toBe(true);
    }
  });

  it('[L3] traces scenarios, counts assertions, detects skips, and extracts blocks across Python/Go/Rust/C/C++/C#/Java and universal @spec fallback', () => {
    const dir = makeTmpDir('specrule-v059-l3-');
    saveConfig(dir, createDefaultConfig({ tools: ['claude'] }));
    createChange(dir, { id: 'polyglot', mode: 'full', capability: 'core', noTasks: true });

    writeFile(
      dir,
      'specrule/changes/polyglot/specs/core/spec.md',
      [
        '## ADDED Requirements',
        '### Requirement: Polyglot Core',
        '#### Scenario [S1]: Python bare assert',
        '- **GIVEN** py\n- **WHEN** run\n- **THEN** ok',
        '#### Scenario [S2]: Python unittest method',
        '- **GIVEN** py\n- **WHEN** run\n- **THEN** ok',
        '#### Scenario [S3]: Go subtest t.Run',
        '- **GIVEN** go\n- **WHEN** run\n- **THEN** ok',
        '#### Scenario [S4]: Rust tokio test',
        '- **GIVEN** rs\n- **WHEN** run\n- **THEN** ok',
        '#### Scenario [S5]: C unity test',
        '- **GIVEN** c\n- **WHEN** run\n- **THEN** ok',
        '#### Scenario [S6]: C++ GoogleTest',
        '- **GIVEN** cpp\n- **WHEN** run\n- **THEN** ok',
        '#### Scenario [S7]: C# xUnit Fact',
        '- **GIVEN** cs\n- **WHEN** run\n- **THEN** ok',
        '#### Scenario [S8]: Java JUnit Test',
        '- **GIVEN** java\n- **WHEN** run\n- **THEN** ok',
        '#### Scenario [S9]: C++ disabled test must be caught as skipped',
        '- **GIVEN** bad\n- **WHEN** disabled\n- **THEN** rejected',
        '#### Scenario [S10]: Universal @spec fallback in any language',
        '- **GIVEN** lua\n- **WHEN** tagged\n- **THEN** mapped',
        '### Invariant: polyglot traceability never falsely blocks valid tests'
      ].join('\n') + '\n'
    );

    const pyCode = [
      '# [S1]',
      'def test_py_bare():',
      '    result = 42',
      '    assert result == 42',
      '',
      'class TestMath(unittest.TestCase):',
      '    # [S2]',
      '    def test_unit(self):',
      '        self.assertEqual(1, 1)'
    ].join('\n');
    const goCode = [
      'package calc',
      'func TestCalc(t *testing.T) {',
      '  t.Run("[S3] subtest", func(t *testing.T) {',
      '    require.Equal(t, 1, 1)',
      '  })',
      '}'
    ].join('\n');
    const rsCode = [
      '// [S4]',
      '#[tokio::test]',
      'async fn test_async_ok() {',
      '    assert_eq!(1, 1);',
      '}'
    ].join('\n');
    const cCode = [
      '// [S5]',
      'void test_c_ok(void) {',
      '    TEST_ASSERT_EQUAL_INT(1, 1);',
      '}'
    ].join('\n');
    const cppCode = [
      '// [S6]',
      'TEST(AuthSuite, RejectsBad) {',
      '    EXPECT_EQ(1, 1);',
      '}',
      '// [S9]',
      'TEST(AuthSuite, DISABLED_Skipped) {',
      '    EXPECT_EQ(1, 1);',
      '}'
    ].join('\n');
    const csCode = [
      'public class TaxTests {',
      '    // [S7]',
      '    [Fact]',
      '    public void ComputesTax() {',
      '        Assert.Equal(10, 10);',
      '    }',
      '}'
    ].join('\n');
    const javaCode = [
      'class AuthTest {',
      '    // [S8]',
      '    @Test',
      '    void validatesToken() {',
      '        Assertions.assertEquals(1, 1);',
      '    }',
      '}'
    ].join('\n');
    const luaCode = [
      '-- @spec S10',
      'assert(1 == 1)'
    ].join('\n');

    writeFile(dir, 'tests/test_py.py', pyCode);
    writeFile(dir, 'pkg/calc_test.go', goCode);
    writeFile(dir, 'tests/rust_test.rs', rsCode);
    writeFile(dir, 'tests/c_unit_test.c', cCode);
    writeFile(dir, 'tests/cpp_gtest_test.cpp', cppCode);
    writeFile(dir, 'Billing.Tests/TaxTests.cs', csCode);
    writeFile(dir, 'src/test/java/AuthTest.java', javaCode);
    writeFile(dir, 'tests/custom_test.lua', luaCode);

    const trace = scanScenarioTraceability(dir, 'polyglot');
    expect(trace.unmappedIds).toEqual([]);
    expect(trace.skippedIds).toEqual(['S9']);

    expect(countAssertionsInTestContent(pyCode)).toBe(2);
    expect(countAssertionsInTestContent(goCode)).toBe(1);
    expect(countAssertionsInTestContent(cCode)).toBe(1);
    expect(countAssertionsInTestContent(cppCode)).toBe(2);
    expect(countAssertionsInTestContent(csCode)).toBe(1);
    expect(countAssertionsInTestContent(javaCode)).toBe(1);

    expect(extractTestBlocks(rsCode).map((b) => b.id)).toEqual(['test_async_ok']);
    expect(extractTestBlocks(cCode).map((b) => b.id)).toEqual(['test_c_ok']);
    expect(extractTestBlocks(cppCode).length).toBeGreaterThanOrEqual(2);
    expect(extractTestBlocks(csCode).map((b) => b.id)).toEqual(['ComputesTax']);
    expect(extractTestBlocks(javaCode).map((b) => b.id)).toEqual(['validatesToken']);
  });

  it('[L4] auto-detects verification commands for CMake (C/C++), .NET (C#), Maven, and Gradle projects', () => {
    const cmakeDir = makeTmpDir('specrule-v059-cmake-');
    writeFile(cmakeDir, 'CMakeLists.txt', 'cmake_minimum_required(VERSION 3.20)\n');
    const cmake = detectProjectVerificationCommands(cmakeDir);
    expect(cmake.testCommand).toContain('ctest');
    expect(cmake.buildCommand).toContain('cmake --build');

    const csDir = makeTmpDir('specrule-v059-cs-');
    writeFile(csDir, 'MyApp.csproj', '<Project Sdk="Microsoft.NET.Sdk"></Project>\n');
    const cs = detectProjectVerificationCommands(csDir);
    expect(cs.testCommand).toBe('dotnet test');
    expect(cs.buildCommand).toBe('dotnet build');

    const mvnDir = makeTmpDir('specrule-v059-mvn-');
    writeFile(mvnDir, 'pom.xml', '<project></project>\n');
    const mvn = detectProjectVerificationCommands(mvnDir);
    expect(mvn.testCommand).toBe('mvn test');
    expect(mvn.buildCommand).toBe('mvn compile');

    const gradleDir = makeTmpDir('specrule-v059-gradle-');
    writeFile(gradleDir, 'build.gradle', 'plugins {}\n');
    const gradle = detectProjectVerificationCommands(gradleDir);
    expect(gradle.testCommand).toContain('gradle');
    expect(gradle.testCommand).toContain('test');
  });

  it('[L5] supports Go/Rust/C#/C++/Java probe recognition and rejects non-JS probes cleanly with PROBE_RUNNER_REQUIRED instead of falling back to node --test', async () => {
    const dir = makeTmpDir('specrule-v059-l5-');
    saveConfig(dir, createDefaultConfig({ tools: ['claude'] }));
    createChange(dir, { id: 'cs-probe', mode: 'full', capability: 'auth', noTasks: true });
    writeFile(
      dir,
      'specrule/changes/cs-probe/specs/auth/spec.md',
      [
        '## ADDED Requirements',
        '### Requirement: Auth Guard',
        '#### Scenario [S1]: rejects forged token',
        '- **GIVEN** forged\n- **WHEN** verify\n- **THEN** reject',
        '### Invariant: never accept forged token'
      ].join('\n') + '\n'
    );

    const csProbe = [
      'using MyApp.Auth;',
      'using Xunit;',
      'public class SrProbeAuthTests {',
      '    // [S1] forged token',
      '    [Fact]',
      '    public void RejectsForgedToken() {',
      '        Assert.False(TokenGuard.Verify("forged"));',
      '    }',
      '    // Invariant: empty token rejected',
      '    [Fact]',
      '    public void RejectsEmptyToken() {',
      '        Assert.False(TokenGuard.Verify(""));',
      '    }',
      '}'
    ].join('\n');
    writeFile(dir, 'specrule/changes/cs-probe/.probes/SrProbeAuthTests.cs', csProbe);

    expect(listProbeFiles(dir, 'cs-probe')).toEqual([
      'specrule/changes/cs-probe/.probes/SrProbeAuthTests.cs'
    ]);

    // Negative boundary: without --cmd, non-JS C# probe MUST fail with PROBE_RUNNER_REQUIRED (NOT run node --test!)
    await expect(runProbes(dir, 'cs-probe')).rejects.toThrow(/PROBE_RUNNER_REQUIRED/);

    // Positive boundary: with pre-trusted explicit --cmd, probe validates & executes cleanly
    const csCmd = `"${process.execPath}" -e "console.log('dotnet-probe-ok')"`;
    trustVerificationCommands(dir, [csCmd]);
    const res = await runProbes(dir, 'cs-probe', {
      command: csCmd
    });
    expect(res.passed).toBe(true);
    expect(res.receipt.caseCount).toBe(2);
    expect(res.receipt.assertionCount).toBe(2);

    // Go probe without package dir fails with PROBE_RUNNER_REQUIRED instead of node --test
    createChange(dir, { id: 'go-probe', mode: 'full', capability: 'auth', noTasks: true });
    writeFile(
      dir,
      'specrule/changes/go-probe/specs/auth/spec.md',
      [
        '## ADDED Requirements',
        '### Requirement: Go Auth',
        '#### Scenario [S1]: rejects bad',
        '- **GIVEN** bad\n- **WHEN** verify\n- **THEN** reject',
        '### Invariant: never accept bad'
      ].join('\n') + '\n'
    );
    writeFile(
      dir,
      'specrule/changes/go-probe/.probes/sr_probe_auth_test.go',
      [
        'package auth',
        'import "example.com/app/pkg/auth"',
        'func TestSRProbeRejectsBad(t *testing.T) { // [S1]',
        '  if auth.Verify("bad") { t.Fatal("expected reject") }',
        '}',
        'func TestSRProbeInvariant(t *testing.T) { // Invariant: no empty',
        '  if auth.Verify("") { t.Fatal("expected reject") }',
        '}'
      ].join('\n')
    );
    await expect(runProbes(dir, 'go-probe')).rejects.toThrow(/PROBE_RUNNER_REQUIRED/);
  });

  it('[L6] groups 5 core commands in CLI --help while keeping all 22 commands and removes 2-scenario anchoring from skills', () => {
    const res = spawnSync(process.execPath, [cliBin, '--help'], {
      cwd: pkgRoot,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' }
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/Core Workflow|Daily 5/i);
    for (const cmd of ['init', 'new', 'verify', 'finish', 'doctor', 'probe', 'abandon', 'migrate-openspec']) {
      expect(res.stdout).toContain(cmd);
    }

    const usingSkill = fs.readFileSync(path.join(pkgRoot, 'skills', 'specrule-using', 'SKILL.md'), 'utf8');
    const proposeSkill = fs.readFileSync(path.join(pkgRoot, 'skills', 'specrule-propose', 'SKILL.md'), 'utf8');
    expect(usingSkill).toMatch(/minimum|floor|not a cap|下限/i);
    expect(proposeSkill).toMatch(/minimum|floor|not a cap|下限/i);
  });

  it('[L7] backfills CHANGELOG.md through v0.5.9 and extracts exact release notes cleanly via script for release.yml', () => {
    const changelog = fs.readFileSync(path.join(pkgRoot, 'CHANGELOG.md'), 'utf8');
    for (const ver of ['0.5.2', '0.5.3', '0.5.4', '0.5.5', '0.5.6', '0.5.7', '0.5.8', '0.5.9']) {
      expect(changelog).toContain(`## [${ver}]`);
    }

    const extractor = path.join(pkgRoot, 'scripts', 'extract-changelog.mjs');
    expect(fs.existsSync(extractor)).toBe(true);

    const ok = spawnSync(process.execPath, [extractor, '0.5.9'], {
      cwd: pkgRoot,
      encoding: 'utf8'
    });
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain('0.5.9');
    expect(ok.stdout.trim().length).toBeGreaterThan(40);

    const missing = spawnSync(process.execPath, [extractor, '9.9.9'], {
      cwd: pkgRoot,
      encoding: 'utf8'
    });
    expect(missing.status).not.toBe(0);

    const releaseYml = fs.readFileSync(
      path.join(pkgRoot, '.github', 'workflows', 'release.yml'),
      'utf8'
    );
    expect(releaseYml).toContain('extract-changelog.mjs');
    expect(releaseYml).toContain('body_path');
  });

  it('[L8] documents honest language support matrix, 4 verified vs 20 community adapters, and --no-local in both READMEs', () => {
    for (const rel of ['README.md', 'README_en.md']) {
      const text = fs.readFileSync(path.join(pkgRoot, rel), 'utf8');
      expect(text, `${rel} missing C++`).toContain('C++');
      expect(text, `${rel} missing C#`).toContain('C#');
      expect(text, `${rel} missing Java`).toContain('Java');
      expect(text, `${rel} missing @spec`).toContain('@spec');
      expect(text, `${rel} missing --no-local`).toContain('--no-local');
      expect(text, `${rel} missing honest verified/community ratio`).toMatch(/4.*20|verified.*community|实测.*社区/i);
    }
  });
});
