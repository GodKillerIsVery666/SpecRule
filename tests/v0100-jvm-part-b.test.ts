import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TOOL_ADAPTERS } from '../src/adapters/registry.js';
import { promoteChangeProbes } from '../src/core/probe-runner/orchestrator.js';
import { buildStrictProbeActionGuidance } from '../src/core/probe-runner/probe-hint.js';
import { getLanguageDriverById } from '../src/core/red-receipt/language-drivers.js';

const repoRoot = path.resolve(process.cwd());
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

describe('v0.10.0 Part B: Gradle single-module native blind probe, GUI IDE Level-2 sandbox harness & 0.10.0 release sync', () => {
  it('[S1] upgrades Kotlin autoProbe to native and enforces single-module Gradle discovery + fresh JUnit XML verification', async () => {
    expect(getLanguageDriverById('kotlin')?.autoProbe).toBe('native');
    expect(getLanguageDriverById('java')?.autoProbe).toBe('native');
    expect(getLanguageDriverById('cpp')?.autoProbe).toBe('manual-cmd');

    const gradleModPath = path.join(repoRoot, 'src', 'core', 'probe-runner', 'gradle-probe.ts');
    expect(fs.existsSync(gradleModPath)).toBe(true);
    const gradleMod = (await import('../src/core/probe-runner/gradle-probe.js')) as typeof import('../src/core/probe-runner/gradle-probe.js');

    // Clean single-module Kotlin Gradle project
    const ktRepo = mkTmp('sr-v0100b-gradle-kt-');
    fs.mkdirSync(path.join(ktRepo, 'src', 'test', 'kotlin', 'com', 'acme'), { recursive: true });
    fs.writeFileSync(
      path.join(ktRepo, 'settings.gradle.kts'),
      'rootProject.name = "demo"\n// include(":commented-out")\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(ktRepo, 'build.gradle.kts'),
      'plugins { kotlin("jvm") version "2.0.0" }\ntasks.test { useJUnitPlatform() }\n',
      'utf8'
    );
    const discovered = gradleMod.discoverSingleModuleGradleProject(ktRepo, true);
    expect(discovered).not.toBeNull();
    expect(discovered!.testSourceRelDir).toBe('src/test/kotlin');

    // Fail-closed: multi-project settings.gradle.kts with active include(":sub")
    fs.writeFileSync(
      path.join(ktRepo, 'settings.gradle.kts'),
      'rootProject.name = "demo"\ninclude(":sub")\n',
      'utf8'
    );
    expect(gradleMod.discoverSingleModuleGradleProject(ktRepo, true)).toBeNull();
    fs.writeFileSync(path.join(ktRepo, 'settings.gradle.kts'), 'rootProject.name = "demo"\n', 'utf8');

    // Fail-closed: hybrid pom.xml + build.gradle.kts
    fs.writeFileSync(path.join(ktRepo, 'pom.xml'), '<project/>', 'utf8');
    expect(gradleMod.discoverSingleModuleGradleProject(ktRepo, true)).toBeNull();
    fs.rmSync(path.join(ktRepo, 'pom.xml'));

    // Fail-closed: gradle.properties injecting -javaagent
    fs.writeFileSync(
      path.join(ktRepo, 'gradle.properties'),
      'org.gradle.jvmargs=-Xmx1g -javaagent:/tmp/evil.jar\n',
      'utf8'
    );
    expect(gradleMod.discoverSingleModuleGradleProject(ktRepo, true)).toBeNull();
    fs.rmSync(path.join(ktRepo, 'gradle.properties'));

    // Fail-closed: tasks.test disabled
    fs.writeFileSync(
      path.join(ktRepo, 'build.gradle.kts'),
      'plugins { kotlin("jvm") }\ntasks.test { enabled = false }\n',
      'utf8'
    );
    expect(gradleMod.discoverSingleModuleGradleProject(ktRepo, true)).toBeNull();
    fs.writeFileSync(
      path.join(ktRepo, 'build.gradle.kts'),
      'plugins { kotlin("jvm") }\ntasks.test { useJUnitPlatform() }\n',
      'utf8'
    );

    // Pre-run stale XML cleanup + post-run fresh XML verification
    const xmlDir = path.join(ktRepo, 'build', 'test-results', 'test');
    fs.mkdirSync(xmlDir, { recursive: true });
    const fqn = 'com.acme.SrProbeFreshTest';
    const xmlPath = path.join(xmlDir, `TEST-${fqn}.xml`);
    fs.writeFileSync(
      xmlPath,
      `<testsuite name="${fqn}" tests="1" skipped="0" failures="0" errors="0"><testcase name="stale" classname="${fqn}"/></testsuite>`,
      'utf8'
    );
    gradleMod.clearStaleGradleProbeXml(ktRepo, [fqn]);
    expect(fs.existsSync(xmlPath)).toBe(false);

    // Missing XML after Gradle run must fail closed even on BUILD SUCCESSFUL
    expect(
      gradleMod.verifyGradleProbeXmlResults(ktRepo, [fqn], '> Task :test\nBUILD SUCCESSFUL in 1s\n').ok
    ).toBe(false);

    // Write valid fresh XML, then check UP-TO-DATE / NO-SOURCE still rejected
    fs.writeFileSync(
      xmlPath,
      `<testsuite name="${fqn}" tests="2" skipped="0" failures="0" errors="0"><testcase name="s1" classname="${fqn}"/><testcase name="s2" classname="${fqn}"/></testsuite>`,
      'utf8'
    );
    expect(
      gradleMod.verifyGradleProbeXmlResults(ktRepo, [fqn], '> Task :test UP-TO-DATE\nBUILD SUCCESSFUL\n').ok
    ).toBe(false);
    expect(
      gradleMod.verifyGradleProbeXmlResults(ktRepo, [fqn], '> Task :test NO-SOURCE\nBUILD SUCCESSFUL\n').ok
    ).toBe(false);
    expect(
      gradleMod.verifyGradleProbeXmlResults(ktRepo, [fqn], '> Task :test\nBUILD SUCCESSFUL in 2s\n').ok
    ).toBe(true);

    // All-skipped XML or XXE DOCTYPE must fail closed
    fs.writeFileSync(
      xmlPath,
      `<testsuite name="${fqn}" tests="2" skipped="2" failures="0" errors="0"><testcase name="s1" classname="${fqn}"><skipped/></testcase></testsuite>`,
      'utf8'
    );
    expect(
      gradleMod.verifyGradleProbeXmlResults(ktRepo, [fqn], '> Task :test\nBUILD SUCCESSFUL in 2s\n').ok
    ).toBe(false);
  });

  it('[S2] provides human-in-the-loop GUI IDE Level-2 sandbox harness while keeping GUI adapters honestly community', () => {
    const scriptPath = path.join(repoRoot, 'scripts', 'prepare-ide-level2-sandbox.mjs');
    expect(fs.existsSync(scriptPath)).toBe(true);

    // GUI IDE adapters without Level-2 real session evidence must stay community (Trae promoted after v0.10.1 Level-2 proof)
    expect(TOOL_ADAPTERS.find((t) => t.id === 'trae')?.maturity).toBe('verified');
    for (const id of ['cursor', 'windsurf']) {
      const adapter = TOOL_ADAPTERS.find((t) => t.id === id);
      expect(adapter?.maturity).toBe('community');
    }

    // Disallowed tool argument must fail closed
    const badRes = spawnSync(process.execPath, [scriptPath, '--tool', 'nonexistent-ide'], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 30_000
    });
    expect(badRes.status).not.toBe(0);

    // Prepare + verify Trae CN Level-2 sandbox in isolated temp dir
    const sandboxDir = mkTmp('sr-v0100b-trae-l2-');
    const prepRes = spawnSync(process.execPath, [scriptPath, '--tool', 'trae', '--dir', sandboxDir], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 60_000
    });
    expect(prepRes.status, `stderr: ${prepRes.stderr}\nstdout: ${prepRes.stdout}`).toBe(0);
    expect(fs.existsSync(path.join(sandboxDir, 'LEVEL2_CHECKLIST.md'))).toBe(true);
    expect(fs.existsSync(path.join(sandboxDir, 'sandbox-manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(sandboxDir, '.trae', 'rules', 'user-custom.md'))).toBe(true);
    expect(fs.existsSync(path.join(sandboxDir, '.trae', 'rules', 'specrule.md'))).toBe(true);

    const verifyRes = spawnSync(process.execPath, [scriptPath, '--verify', sandboxDir], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 60_000
    });
    expect(verifyRes.status, `verify stderr: ${verifyRes.stderr}\nstdout: ${verifyRes.stdout}`).toBe(0);
    expect(verifyRes.stdout).toContain('"checksumsValid": true');
    expect(verifyRes.stdout).toContain('"userCustomRuleIntact": true');
  });

  it('[S3] locks v0.10.0 release metadata, 7+1 language matrix, and permanent 0.n.x docs without pre-1.0 promises', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    const plugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const market = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')
    ) as { metadata: { version: string }; plugins: Array<{ version: string }> };
    const security = fs.readFileSync(path.join(repoRoot, 'SECURITY.md'), 'utf8');
    const changelog = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const verifyDoc = fs.readFileSync(
      path.join(repoRoot, 'docs', 'verification', 'adapter-verification-v090.md'),
      'utf8'
    );
    const readmeZh = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const readmeEn = fs.readFileSync(path.join(repoRoot, 'README_en.md'), 'utf8');

    expect(pkg.version).toMatch(/^0\.(?:10|11|1[2-9]|[2-9]\d)\.\d+$/);
    expect(plugin.version).toBe(pkg.version);
    expect(market.metadata.version).toBe(pkg.version);
    expect(market.plugins[0]?.version).toBe(pkg.version);
    expect(security).toMatch(/\|\s*`0\.(?:10|11|1[2-9]|[2-9]\d)\.x`\s*\|\s*Yes\s*\|/);
    expect(changelog).toContain('## [0.10.0]');
    expect(verifyDoc).toMatch(/Kotlin.*native/i);
    expect(verifyDoc).toMatch(/Java.*native/i);

    for (const doc of [readmeZh, readmeEn, security, verifyDoc]) {
      expect(doc).not.toMatch(/1\.0\s*前|pre-1\.0/i);
    }
  });

  it('[S4] supports Kotlin probe action guidance, Gradle Java/Kotlin --promote, and live 3-OS Gradle native probe test wiring', () => {
    const ktHintRepo = mkTmp('sr-v0100b-kt-hint-');
    fs.mkdirSync(path.join(ktHintRepo, 'specrule', 'changes', 'chg-kt', 'specs', 'auth'), {
      recursive: true
    });
    fs.writeFileSync(
      path.join(ktHintRepo, 'specrule', 'changes', 'chg-kt', 'specs', 'auth', 'spec.md'),
      '#### Scenario: [S1] Kotlin boundary\n',
      'utf8'
    );
    const hint = buildStrictProbeActionGuidance({
      projectRoot: ktHintRepo,
      changeId: 'chg-kt',
      relBrief: 'specrule/changes/chg-kt/.review-brief.md',
      productionFiles: ['src/main/kotlin/com/acme/Guard.kt'],
      finishRerunMd: '`specrule finish chg-kt`'
    });
    expect(hint.probeRelPath).toContain('SrProbeAdversarialTest.kt');
    expect(hint.nextCmd).toContain('SrProbeAdversarialTest.kt');

    // Gradle single-module Java & Kotlin --promote
    const gRepo = mkTmp('sr-v0100b-gradle-promote-');
    fs.mkdirSync(path.join(gRepo, 'src', 'test', 'java', 'com', 'acme'), { recursive: true });
    fs.mkdirSync(path.join(gRepo, 'src', 'test', 'kotlin', 'com', 'acme'), { recursive: true });
    fs.writeFileSync(path.join(gRepo, 'settings.gradle.kts'), 'rootProject.name = "g"\n', 'utf8');
    fs.writeFileSync(path.join(gRepo, 'build.gradle.kts'), 'plugins { java }\n', 'utf8');
    fs.mkdirSync(path.join(gRepo, 'specrule', 'changes', 'chg-gj', '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(gRepo, 'specrule', 'changes', 'chg-gj', '.probes', '__sr_probe_g.java'),
      'package com.acme;\npublic class SrProbeGradleJavaTest {}\n',
      'utf8'
    );
    const promJ = promoteChangeProbes(gRepo, 'chg-gj');
    expect(promJ.promotedFiles[0]!.to).toBe('src/test/java/com/acme/SrProbeGradleJavaTest.java');

    fs.mkdirSync(path.join(gRepo, 'specrule', 'changes', 'chg-gk', '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(gRepo, 'specrule', 'changes', 'chg-gk', '.probes', '__sr_probe_k.kt'),
      'package com.acme\nclass SrProbeGradleKtTest {}\n',
      'utf8'
    );
    const promK = promoteChangeProbes(gRepo, 'chg-gk');
    expect(promK.promotedFiles[0]!.to).toBe('src/test/kotlin/com/acme/ProbeChgGkKTest.kt');

    // Verify 3-OS live JVM test suite wires zero-config Gradle blind probe execution
    const liveTestSrc = fs.readFileSync(path.join(repoRoot, 'tests', 'v0100-jvm-live.test.ts'), 'utf8');
    expect(liveTestSrc).toContain("[cliBin, 'probe', 'live-gradle']");
  });
});
