import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { archiveChange, createChange, recordChangeReview } from '../src/core/change-manager.js';
import { extractCSharpProbeTestClasses, extractCSharpTypesWithNamespaces } from '../src/core/probe-runner/csharp-lexer.js';
import { extractTestBlocks } from '../src/core/red-receipt.js';
import { querySpecContext, renderTopInvariantsBanner } from '../src/core/spec-index.js';
import { countTestCases } from '../src/core/traceability.js';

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

function runCli(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [binPath, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000
  });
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

describe('v0.10.5 legacy syntax hardening, Week-3 longevity guards & multi-module manual-cmd advisor', () => {
  it('[S1] extracts RED blocks and counts JS/TS it.each/test.each (array & tagged template) while excluding describe.each/skip/todo', () => {
    const jsParameterized = [
      "import { describe, expect, it, test } from 'vitest';",
      "describe.each([[1], [2]])('suite %i', (suiteVal) => {",
      "  it.each([[1, 2], [3, 4]])('[S1] array table %i + %i', (a, b) => {",
      '    expect(a + b).toBeGreaterThan(0);',
      '  });',
      '  test.each`',
      '    a | b | expected',
      '    1 | 2 | 3',
      '    4 | 5 | 9',
      "  `('[S2] template table $a + $b', ({ a, b, expected }) => {",
      '    expect(a + b).toBe(expected);',
      '  });',
      "  it.concurrent.each([{ x: 1 }])('[S3] concurrent table $x', ({ x }) => {",
      '    expect(x).toBe(1);',
      '  });',
      "  it.skip.each([[0]])('skipped table %i', (v) => {",
      '    expect(v).toBe(0);',
      '  });',
      "  test.todo('pending todo case');",
      '});'
    ].join('\n');

    const blocks = extractTestBlocks(jsParameterized);
    const count = countTestCases(jsParameterized, 'tests/param.test.ts');

    expect(count).toBe(3);
    expect(blocks.map((b) => b.id)).toEqual([
      '[S1] array table %i + %i',
      '[S2] template table $a + $b',
      '[S3] concurrent table $x'
    ]);
    expect(blocks.every((b) => b.assertionTokens.length >= 1)).toBe(true);
  });

  it('[S2] balances C# #if/#elif/#else/#endif conditional braces so top-level test classes stay non-nested while true nested classes remain nested', () => {
    const csSource = [
      'namespace MyApp.Tests;',
      'public class HelperBefore {',
      '  public void Run(bool flag) {',
      '#if DEBUG',
      '    if (flag) {',
      '#elif TRACE',
      '    if (!flag) {',
      '#else',
      '    if (true) {',
      '#endif',
      '      int v = 1;',
      '    }',
      '  }',
      '}',
      'public class RealTest {',
      '  string raw = """"',
      'public partial class FakeInsideRaw4 {}',
      '"""";',
      '  public class InnerHelper {}',
      '  [Fact]',
      '  public void ShouldPass() {',
      '    Assert.True(true);',
      '  }',
      '}'
    ].join('\n');

    const { types, hasPartial } = extractCSharpTypesWithNamespaces(csSource);
    expect(hasPartial).toBe(false);

    const realTest = types.find((t) => t.name === 'RealTest');
    const innerHelper = types.find((t) => t.name === 'InnerHelper');
    expect(realTest?.isNested).toBe(false);
    expect(realTest?.fqn).toBe('MyApp.Tests.RealTest');
    expect(innerHelper?.isNested).toBe(true);

    const probeClasses = extractCSharpProbeTestClasses(csSource);
    expect(probeClasses.map((c) => c.name)).toContain('RealTest');
    expect(probeClasses.map((c) => c.name)).not.toContain('InnerHelper');
  });

  it('[S3] passes 30-consecutive-archive Week-3 longevity stress test with bounded context injection, deduplicated invariants, preserved contractTests, and read-only doctor bloat warning', () => {
    const dir = createGitRepo('sr-week3-longevity-');
    expect(runCli(dir, ['init', '--tools', 'universal', '--yes']).status).toBe(0);

    // Create a stable source & contract test bound on change #1
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'billing.ts'), 'export const charge = (n: number) => n;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'billing.test.ts'),
      [
        "import { expect, it } from 'vitest';",
        "it('[S1] base 1', () => expect(1).toBe(1));",
        "it('[S2] base 2', () => expect(2).toBe(2));",
        "it('[S3] base 3', () => expect(3).toBe(3));"
      ].join('\n'),
      'utf8'
    );
    execFileSync('git', ['add', 'src/billing.ts', 'tests/billing.test.ts'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'seed billing'], { cwd: dir, stdio: 'ignore' });

    // Simulate 30 consecutive real SpecRule archives into the same living spec `billing`
    for (let i = 1; i <= 30; i++) {
      const id = `chg-week3-${String(i).padStart(2, '0')}`;
      createChange(dir, { id, mode: 'full', capability: 'billing', noTasks: true, lang: 'en' });
      const changeDir = path.join(dir, 'specrule', 'changes', id);
      const dupOrUniqueInv =
        i % 3 === 0
          ? 'Billing amounts MUST stay non-negative integer cents.'
          : `Rule #${i}: invoice sequence ${i} MUST remain monotonic in src/billing.ts.`;
      const contractDirective = i === 1 ? '<!-- specrule-contracts: tests/billing.test.ts -->\n' : '';
      const deltaSpec = [
        '# Delta Specification: billing',
        '',
        '## ADDED Requirements',
        '',
        `### Requirement: Billing rule ${i}`,
        `${contractDirective}Applies deterministic rule ${i} to \`src/billing.ts\`.`,
        'Additional audit detail line A for realistic Week-3 living spec growth.',
        'Additional audit detail line B for realistic Week-3 living spec growth.',
        'Additional audit detail line C for realistic Week-3 living spec growth.',
        '',
        `#### Scenario [S1]: Happy path ${i}`,
        `- **GIVEN** valid input ${i}`,
        `- **WHEN** processing rule ${i}`,
        `- **THEN** returns valid result ${i}`,
        '',
        `#### Scenario [S2]: Reject invalid ${i}`,
        `- **GIVEN** negative input ${i}`,
        `- **WHEN** processing rule ${i}`,
        `- **THEN** throws invalid amount error`,
        '',
        '### Invariant:',
        `- ${dupOrUniqueInv}`,
        ''
      ].join('\n');
      fs.writeFileSync(path.join(changeDir, 'specs', 'billing', 'spec.md'), deltaSpec, 'utf8');
      recordChangeReview(dir, id, {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'light',
        reviewer: 'host',
        notes: `Week-3 archive ${i} verified`
      });
      archiveChange(dir, id, { force: true });
    }

    const livingSpecPath = path.join(dir, 'specrule', 'specs', 'billing', 'spec.md');
    const livingSpecBefore = fs.readFileSync(livingSpecPath, 'utf8');
    expect(livingSpecBefore.split('\n').length).toBeGreaterThan(400);

    // 1. Read-time bounded context injection & deduplicated invariants
    const ctx = querySpecContext(dir, ['src/billing.ts'], { maxLines: 80, lang: 'en' });
    expect(ctx.renderedLines.length).toBeLessThanOrEqual(80);
    const billingMatch = ctx.matchedSpecs.find((m) => m.capability === 'billing');
    expect(billingMatch).toBeDefined();
    const dupCount = billingMatch!.invariants.filter((inv) =>
      inv.includes('Billing amounts MUST stay non-negative integer cents.')
    ).length;
    expect(dupCount).toBe(1);

    // Contract test baseline from change #1 MUST survive all 30 archives intact
    expect(billingMatch!.contractTests).toEqual([
      expect.objectContaining({ file: 'tests/billing.test.ts', baselineTestCount: 3 })
    ]);

    // 2. Top invariants banner strictly bounded <= 8 lines
    const banner = renderTopInvariantsBanner(dir, ['src/billing.ts'], 'en', 8);
    expect(banner.length).toBeLessThanOrEqual(8);

    // 3. Doctor surfaces read-only SPEC_BLOAT / hygiene advisory warning; doctor --fix NEVER rewrites living spec.md
    const docRes = runCli(dir, ['doctor', '--json']);
    const docOut = JSON.parse(docRes.stdout) as {
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    const hygieneCheck = docOut.checks.find((c) => c.name.includes('Living spec hygiene'));
    expect(hygieneCheck?.status).toBe('warn');
    expect(hygieneCheck?.detail).toMatch(/billing/i);

    runCli(dir, ['doctor', '--fix', '--json']);
    expect(fs.readFileSync(livingSpecPath, 'utf8')).toBe(livingSpecBefore);
  });

  it('[S4] generates read-only copy-paste multi-module manual-cmd YAML snippets (Maven, Gradle, C#, C++) without touching config.yaml or false-triggering single-module repos', async () => {
    const advisorPath = path.join(repoRoot, 'dist', 'core', 'probe-runner', 'multimodule-advisor.js');
    expect(fs.existsSync(advisorPath), 'dist/core/probe-runner/multimodule-advisor.js must exist').toBe(true);

    const mod = (await import(pathToFileURL(advisorPath).href)) as {
      detectMultiModuleManualProbeAdvice: (root: string) => {
        detected: boolean;
        kind: string | null;
        sourceFile: string | null;
        candidates: Array<{ label: string; probeTargetDir: string; probeCommand: string }>;
        yamlSnippet: string;
      };
    };

    // 1. Multi-module Maven
    const mvnDir = createGitRepo('sr-mm-mvn-');
    fs.writeFileSync(
      path.join(mvnDir, 'pom.xml'),
      '<project><packaging>pom</packaging><modules><module>service-a</module><module>service-b</module></modules></project>\n',
      'utf8'
    );
    fs.mkdirSync(path.join(mvnDir, 'service-a', 'src', 'test', 'java'), { recursive: true });
    fs.mkdirSync(path.join(mvnDir, 'service-b', 'src', 'test', 'java'), { recursive: true });
    const mvnAdvice = mod.detectMultiModuleManualProbeAdvice(mvnDir);
    expect(mvnAdvice.detected).toBe(true);
    expect(mvnAdvice.kind).toBe('maven-multi-module');
    expect(mvnAdvice.sourceFile).toBe('pom.xml');
    expect(mvnAdvice.candidates.length).toBe(2);
    expect(mvnAdvice.yamlSnippet).toContain('probeTargetDir:');
    expect(mvnAdvice.yamlSnippet).toContain('probeCommand:');
    expect(mvnAdvice.yamlSnippet).not.toMatch(/(?:\s-q\b|\|\|\s*exit\s+0|-DskipTests)/i);

    // 2. Multi-project Gradle
    const gradleDir = createGitRepo('sr-mm-gradle-');
    fs.writeFileSync(
      path.join(gradleDir, 'settings.gradle.kts'),
      'rootProject.name = "demo"\ninclude(":app", ":core")\n',
      'utf8'
    );
    fs.mkdirSync(path.join(gradleDir, 'app', 'src', 'test', 'kotlin'), { recursive: true });
    fs.mkdirSync(path.join(gradleDir, 'core', 'src', 'test', 'java'), { recursive: true });
    const gradleAdvice = mod.detectMultiModuleManualProbeAdvice(gradleDir);
    expect(gradleAdvice.detected).toBe(true);
    expect(gradleAdvice.kind).toBe('gradle-multi-project');
    expect(gradleAdvice.candidates.length).toBe(2);

    // 3. Multi-test C# solution
    const csDir = createGitRepo('sr-mm-cs-');
    fs.writeFileSync(path.join(csDir, 'Demo.sln'), 'Microsoft Visual Studio Solution File\n', 'utf8');
    fs.mkdirSync(path.join(csDir, 'Tests.Unit'), { recursive: true });
    fs.mkdirSync(path.join(csDir, 'Tests.Integration'), { recursive: true });
    fs.writeFileSync(path.join(csDir, 'Tests.Unit', 'Tests.Unit.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>\n');
    fs.writeFileSync(path.join(csDir, 'Tests.Integration', 'Tests.Integration.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>\n');
    const csAdvice = mod.detectMultiModuleManualProbeAdvice(csDir);
    expect(csAdvice.detected).toBe(true);
    expect(csAdvice.kind).toBe('csharp-multi-project');
    expect(csAdvice.candidates.length).toBe(2);

    // 4. C/C++ CMakeLists.txt
    const cppDir = createGitRepo('sr-mm-cpp-');
    fs.writeFileSync(path.join(cppDir, 'CMakeLists.txt'), 'cmake_minimum_required(VERSION 3.20)\nenable_testing()\n', 'utf8');
    const cppAdvice = mod.detectMultiModuleManualProbeAdvice(cppDir);
    expect(cppAdvice.detected).toBe(true);
    expect(cppAdvice.kind).toBe('cmake-cpp');
    expect(cppAdvice.yamlSnippet).toContain('ctest');

    // 5. Negative check: single-module Maven & empty <modules> MUST NOT false-trigger!
    const singleMvn = createGitRepo('sr-mm-single-');
    fs.writeFileSync(
      path.join(singleMvn, 'pom.xml'),
      '<project><artifactId>single</artifactId><modules></modules></project>\n',
      'utf8'
    );
    expect(mod.detectMultiModuleManualProbeAdvice(singleMvn).detected).toBe(false);

    // 6. Doctor surfaces multi-module snippet read-only without mutating config.yaml
    expect(runCli(mvnDir, ['init', '--tools', 'universal', '--yes']).status).toBe(0);
    const cfgBefore = fs.readFileSync(path.join(mvnDir, 'specrule', 'config.yaml'), 'utf8');
    const docMvn = runCli(mvnDir, ['doctor', '--json']);
    const docMvnOut = JSON.parse(docMvn.stdout) as {
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    const mmCheck = docMvnOut.checks.find((c) => c.name.includes('Multi-module probe config'));
    expect(mmCheck?.status).toBe('warn');
    expect(mmCheck?.detail).toContain('probeTargetDir');
    expect(fs.readFileSync(path.join(mvnDir, 'specrule', 'config.yaml'), 'utf8')).toBe(cfgBefore);

    // 7. v0.10.5 version metadata & CHANGELOG lock
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as { version: string };
    const plugin = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')) as { version: string };
    const market = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')) as {
      metadata: { version: string };
      plugins: Array<{ version: string }>;
    };
    expect(pkg.version).toMatch(/^0\.(?:10\.(?:[5-9]|\d{2,})|(?:1[1-9]|[2-9]\d)\.\d+)$/);
    expect(plugin.version).toBe(pkg.version);
    expect(market.metadata.version).toBe(pkg.version);
    expect(market.plugins[0]?.version).toBe(pkg.version);
    expect(fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8')).toContain('## [0.10.5]');
  });
});
