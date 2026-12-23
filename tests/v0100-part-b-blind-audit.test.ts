import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import {
  discoverSingleModuleGradleProject,
  isSafeSingleModuleGradleBuild,
  isSingleModuleGradleSettings,
  verifyGradleProbeXmlResults,
  verifyGradleStdoutExecution
} from '../src/core/probe-runner/gradle-probe.js';
import {
  discoverSingleModuleMavenProject,
  inspectConfiguredJvmCommand,
  parseShellSubcommands
} from '../src/core/probe-runner/jvm-probe.js';
import { cleanupMountedArtifacts } from '../src/core/probe-runner/mount-helpers.js';
import { detectProbeRunnerCommand } from '../src/core/probe-runner/runner-detect.js';
import { detectProjectProbeLang } from '../src/core/probe-runner/static-audit.js';
import { getDefaultTrustStorePath, trustVerificationCommands } from '../src/core/trust.js';
import type { SpecRuleConfig } from '../src/types.js';

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function makeBaseGradleRepo(extra?: { build?: string; props?: string; pom?: string }): string {
  const dir = mkTmp('sr-v0100b-sec-');
  fs.mkdirSync(path.join(dir, 'src', 'test', 'java'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'build.gradle'), extra?.build ?? "plugins { id 'java' }\n", 'utf8');
  if (extra?.props) fs.writeFileSync(path.join(dir, 'gradle.properties'), extra.props, 'utf8');
  if (extra?.pom) fs.writeFileSync(path.join(dir, 'pom.xml'), extra.pom, 'utf8');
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

describe('v0.10.0 Part B Blind Audit permanent security regressions (6 P0 + 2 P1 + 3 P2)', () => {
  it('[P0-1/P0-2/P0-6/P1-2] blocks Gradle DSL desync, properties comment/escape bypasses, ancestor settings, and hybrid Maven+Gradle', () => {
    expect([
      isSingleModuleGradleSettings('val s = "${"/*"}" ; include(":sub") // */', true),
      isSingleModuleGradleSettings('val a = """x"""" ; val b = "/*"; include(":sub") // */', true),
      isSingleModuleGradleSettings('if (true) include(":sub")', true),
      isSingleModuleGradleSettings("def mods = [':sub']; include mods", false),
      isSingleModuleGradleSettings("[':a', ':b'].each { include it }", false),
      isSingleModuleGradleSettings('apply(from = "modules.gradle.kts")', true)
    ]).toEqual([false, false, false, false, false, false]);

    expect([
      isSafeSingleModuleGradleBuild('def s = "${"/*"}"\ntasks.test { enabled = false }\n// */', false),
      isSafeSingleModuleGradleBuild("apply(from: 'extra.gradle')\n", false),
      isSafeSingleModuleGradleBuild('tasks.test { onlyIf("skip") { false } }\n', true),
      isSafeSingleModuleGradleBuild('tasks.test { isEnabled = false }\n', true),
      isSafeSingleModuleGradleBuild('tasks.test { isIgnoreFailures = true }\n', true),
      isSafeSingleModuleGradleBuild('tasks.test { setEnabled(false) }\n', false),
      isSafeSingleModuleGradleBuild('tasks.test { reports.getJunitXml().getRequired().set(false) }\n', true)
    ]).toEqual([false, false, false, false, false, false, false]);

    const rCommentCont = makeBaseGradleRepo({
      props: '# ok \\\norg.gradle.jvmargs=-javaagent:/tmp/evil.jar\n'
    });
    const rEscapedProp = makeBaseGradleRepo({
      props: 'org.gradle.jvmargs=-java\\agent:/tmp/evil.jar\n'
    });
    const rUnicodeProp = makeBaseGradleRepo({
      props: 'org.gradle.jvmargs=\\u002djavaagent:/tmp/evil.jar\n'
    });
    const rAgentPath = makeBaseGradleRepo({
      props: 'org.gradle.jvmargs=-agentpath:/tmp/evil.so\n'
    });
    const rJavaHome = makeBaseGradleRepo({
      props: 'org.gradle.java.home=./fake-jdk\n'
    });
    const rHybrid = makeBaseGradleRepo({
      pom: '<project><modelVersion>4.0.0</modelVersion></project>\n'
    });
    expect([
      discoverSingleModuleGradleProject(rCommentCont),
      discoverSingleModuleGradleProject(rEscapedProp),
      discoverSingleModuleGradleProject(rUnicodeProp),
      discoverSingleModuleGradleProject(rAgentPath),
      discoverSingleModuleGradleProject(rJavaHome),
      discoverSingleModuleMavenProject(rHybrid)
    ]).toEqual([null, null, null, null, null, null]);

    // Ancestor settings.gradle inside a Git monorepo must fail-closed child subproject discovery
    const mono = mkTmp('sr-v0100b-mono-');
    execFileSync('git', ['init', '-q'], { cwd: mono });
    const sub = path.join(mono, 'services', 'billing');
    fs.mkdirSync(path.join(sub, 'src', 'test', 'java'), { recursive: true });
    fs.writeFileSync(path.join(sub, 'build.gradle'), "plugins { id 'java' }\n", 'utf8');
    expect(discoverSingleModuleGradleProject(sub)).not.toBeNull();
    fs.writeFileSync(path.join(mono, 'settings.gradle'), "rootProject.name = 'mono'\n", 'utf8');
    expect(discoverSingleModuleGradleProject(sub)).toBeNull();
  });

  it('[P0-3/P2-2] blocks negative/empty XML counters, attribute /> self-close, multi-suite failures, mismatched classname, and CR/missing-task stdout', () => {
    const fqn = 'com.acme.SrProbeSecTest';
    const writeXml = (dir: string, xml: string) => {
      const xmlDir = path.join(dir, 'build', 'test-results', 'test');
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, `TEST-${fqn}.xml`), xml, 'utf8');
    };
    const okOut = '> Task :test\n\nBUILD SUCCESSFUL in 1s\n';

    const cases = [
      `<testsuite name="${fqn}" tests="1" skipped="-1" failures="-1" errors="-1"><testcase name="a" classname="${fqn}"/></testsuite>`,
      `<testsuite name="${fqn}" tests="1" skipped="0" failures="" errors=""><testcase name="a" classname="${fqn}"/></testsuite>`,
      `<testsuite name="${fqn}" tests="1" skipped="0" failures="0" errors="0"><testcase name="rejects x/>" classname="${fqn}"><failure message="boom"/></testcase></testsuite>`,
      `<testsuites><testsuite name="${fqn}" tests="1" skipped="0" failures="0" errors="0"><testcase name="ok" classname="${fqn}"/></testsuite><testsuite name="${fqn}" tests="1" skipped="0" failures="1" errors="0"><testcase name="bad" classname="${fqn}"><failure message="boom"/></testcase></testsuite></testsuites>`,
      `<testsuite name="${fqn}" tests="1" skipped="0" failures="0" errors="0"><testcase name="ok" classname="com.other.DifferentTest"/></testsuite>`,
      `<!DOCTYPE testsuite><testsuite name="${fqn}" tests="1" skipped="0" failures="0" errors="0"><testcase name="ok" classname="${fqn}"/></testsuite>`
    ];
    for (const xml of cases) {
      const dir = makeBaseGradleRepo();
      writeXml(dir, xml);
      expect(verifyGradleProbeXmlResults(dir, [fqn], okOut).ok).toBe(false);
    }

    const validDir = makeBaseGradleRepo();
    writeXml(
      validDir,
      `<testsuite name="${fqn}" tests="1" skipped="0" failures="0" errors="0"><testcase name="ok" classname="${fqn}"/></testsuite>`
    );
    expect(
      verifyGradleProbeXmlResults(validDir, [fqn], 'init\r> Task :test SKIPPED\nBUILD SUCCESSFUL in 1s\n').ok
    ).toBe(false);
    expect(verifyGradleProbeXmlResults(validDir, [fqn], 'log line BUILD SUCCESSFUL\n').ok).toBe(false);
    expect(
      verifyGradleProbeXmlResults(validDir, [fqn], 'BUILD SUCCESSFUL\n> Task :test\n').ok
    ).toBe(false);
    expect(verifyGradleProbeXmlResults(validDir, [fqn], okOut).ok).toBe(true);
    // Real Gradle 9 output (`> Task :processTestResources NO-SOURCE` + `> Task :test` + `BUILD SUCCESSFUL`) must PASS
    const gradle9RealOut = [
      '> Task :compileJava',
      '> Task :processResources NO-SOURCE',
      '> Task :classes',
      '> Task :compileTestJava',
      '> Task :processTestResources NO-SOURCE',
      '> Task :testClasses',
      '> Task :test',
      '',
      'BUILD SUCCESSFUL in 7s'
    ].join('\n');
    expect(verifyGradleProbeXmlResults(validDir, [fqn], gradle9RealOut).ok).toBe(true);
    // Non-root configured `:sub:test` stdout guard rejects SKIPPED and accepts clean `:sub:test`
    expect(
      verifyGradleStdoutExecution('> Task :sub:test SKIPPED\nBUILD SUCCESSFUL in 1s\n', false).ok
    ).toBe(false);
    expect(
      verifyGradleStdoutExecution(
        '> Task :sub:processTestResources NO-SOURCE\n> Task :sub:test\nBUILD SUCCESSFUL in 1s\n',
        false
      ).ok
    ).toBe(true);
    // Non-Git workspace fingerprint stays invariant when Gradle creates `build/` and `.gradle/`
    const nonGitGradle = makeBaseGradleRepo();
    const fpBefore = computeWorkspaceFingerprint(nonGitGradle);
    fs.mkdirSync(path.join(nonGitGradle, 'build', 'test-results', 'test'), { recursive: true });
    fs.mkdirSync(path.join(nonGitGradle, '.gradle', 'caches'), { recursive: true });
    fs.writeFileSync(path.join(nonGitGradle, 'build', 'test-results', 'test', 'TEST-x.xml'), '<testsuite/>', 'utf8');
    fs.writeFileSync(path.join(nonGitGradle, '.gradle', 'caches', 'lock'), '1', 'utf8');
    expect(computeWorkspaceFingerprint(nonGitGradle)).toBe(fpBefore);
  });

  it('[P0-4/P1-1/P2-3] blocks intra-word quote, compound-cmd, quiet-prop, and -x test bypasses while detecting Kotlin repos cleanly', () => {
    expect(parseShellSubcommands('FOO=1 gr"a"dle test"" -q"" && echo ok')).toEqual([
      ['gradle', 'test', '-q'],
      ['echo', 'ok']
    ]);
    // Unquoted Windows paths preserve backslashes so basename still detects mvn/gradle
    expect(inspectConfiguredJvmCommand('C:\\tools\\gradle\\bin\\gradle.bat test -q')).toMatchObject({
      isGradleTest: true,
      gradleQuiet: true
    });
    expect(inspectConfiguredJvmCommand('C:\\tools\\mvn\\bin\\mvn.cmd test -q')).toMatchObject({
      isMavenTest: true,
      mavenQuiet: true
    });
    expect(inspectConfiguredJvmCommand('gradle -m :sub:test').gradleDryRun).toBe(true);
    expect(inspectConfiguredJvmCommand('gradle --dry-run test').gradleDryRun).toBe(true);
    expect(inspectConfiguredJvmCommand('gradle -p sub test').hasRootGradleTest).toBe(false);
    expect(inspectConfiguredJvmCommand('gradle -P test help').isGradleTest).toBe(false);
    expect(inspectConfiguredJvmCommand('gradle check -x test').gradleExcludedTest).toBe(true);
    expect(
      inspectConfiguredJvmCommand('cd . && gradle :my.mod:jvmTest -Dorg.gradle.logging.level=quiet')
        .gradleQuiet
    ).toBe(true);

    const repo = mkTmp('sr-v0100b-kt-cfg-');
    const fakeHome = mkTmp('sr-v0100b-home-');
    fs.mkdirSync(path.join(repo, 'src', 'main', 'kotlin'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'test', 'kotlin'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'changes', 'c1', '.probes'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'build.gradle.kts'), 'plugins { kotlin("jvm") }\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      'verification:\n  testCommand: "gradle test"\n',
      'utf8'
    );
    const probeRel = 'specrule/changes/c1/.probes/SrProbeKtCfgTest.kt';
    fs.writeFileSync(
      path.join(repo, ...probeRel.split('/')),
      'package com.acme\nclass SrProbeKtCfgTest { @Test fun t() {} }\n',
      'utf8'
    );
    expect(detectProjectProbeLang(repo)).toBe('kotlin');

    const origHome = process.env.HOME;
    const origProfile = process.env.USERPROFILE;
    const bypassCmds = [
      'gradle test"" -q',
      'gradle test -q""',
      'gradle check -q',
      'FOO=1 gradle test -Dorg.gradle.logging.level=quiet',
      'gradle check -x test',
      'gradle -m :sub:test',
      'gradle --dry-run test',
      'C:\\tools\\gradle.bat test -q'
    ];
    try {
      process.env.HOME = fakeHome;
      process.env.USERPROFILE = fakeHome;
      expect(getDefaultTrustStorePath().startsWith(fakeHome)).toBe(true);
      trustVerificationCommands(repo, [
        ...bypassCmds,
        'gradle test --tests com.acme.SrProbeKtCfgTest',
        'gradle :sub:test --tests com.acme.SrProbeKtCfgTest'
      ]);
      for (const cmd of bypassCmds) {
        const cfg = { verification: { testCommand: 'gradle test', probeCommand: cmd } } as SpecRuleConfig;
        expect(() => detectProbeRunnerCommand(repo, 'c1', [probeRel], cfg)).toThrow(/PROBE_INVALID/);
      }
      // Subproject configured Gradle test still enables isGradleStdoutGuard
      const subPlan = detectProbeRunnerCommand(repo, 'c1', [probeRel], {
        verification: {
          testCommand: 'gradle :sub:test',
          probeCommand: 'gradle :sub:test --tests com.acme.SrProbeKtCfgTest',
          probeTargetDir: 'src/test/kotlin'
        }
      } as SpecRuleConfig);
      try {
        expect(subPlan.isGradleNative).toBeUndefined();
        expect(subPlan.isGradleStdoutGuard).toBe(true);
      } finally {
        cleanupMountedArtifacts(subPlan.tempFiles, subPlan.createdDirs);
      }
      // Configured Kotlin mount places file into package subdir `src/test/kotlin/com/acme/`
      const cfgMount = {
        verification: {
          testCommand: 'gradle test',
          probeCommand: 'gradle test --tests com.acme.SrProbeKtCfgTest',
          probeTargetDir: 'src/test/kotlin'
        }
      } as SpecRuleConfig;
      const plan = detectProbeRunnerCommand(repo, 'c1', [probeRel], cfgMount);
      try {
        expect(plan.isGradleNative).toBe(true);
        expect(plan.tempFiles[0]?.replace(/\\/g, '/')).toContain('src/test/kotlin/com/acme/');
      } finally {
        cleanupMountedArtifacts(plan.tempFiles, plan.createdDirs);
      }
    } finally {
      if (origHome === undefined) delete process.env.HOME;
      else process.env.HOME = origHome;
      if (origProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = origProfile;
    }
  });

  it('[P0-5/P2-4/P2-5] rejects tampered Level-2 sandbox manifests (path traversal, empty/subset checksums, prototype toolId)', () => {
    const parentTmp = mkTmp('sr-v0100b-l2-');
    const sandboxDir = path.join(parentTmp, 'sb');
    const outsideFile = path.join(parentTmp, 'outside.txt');
    fs.writeFileSync(outsideFile, 'external-sentinel\n', 'utf8');
    const outsideHash = crypto.createHash('sha256').update('external-sentinel\n').digest('hex');
    const scriptAbs = path.resolve(process.cwd(), 'scripts', 'prepare-ide-level2-sandbox.mjs');

    const prep = spawnSync(process.execPath, [scriptAbs, '--tool', 'trae', '--dir', sandboxDir], {
      encoding: 'utf8',
      timeout: 60_000
    });
    expect(prep.status).toBe(0);

    const manifestPath = path.join(sandboxDir, 'sandbox-manifest.json');
    const origManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    // 1. Prototype chain toolId ("toString") must fail
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ ...origManifest, toolId: 'toString' }, null, 2),
      'utf8'
    );
    expect(
      spawnSync(process.execPath, [scriptAbs, '--verify', sandboxDir], { encoding: 'utf8' }).status
    ).not.toBe(0);

    // 2. Empty checksums map must fail
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ ...origManifest, checksums: {}, managedFileCount: 0 }, null, 2),
      'utf8'
    );
    expect(
      spawnSync(process.execPath, [scriptAbs, '--verify', sandboxDir], { encoding: 'utf8' }).status
    ).not.toBe(0);

    // 3. Subset checksums (omitting a real disk file) must fail
    const subset = { ...origManifest.checksums };
    delete subset['.trae/rules/specrule.md'];
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        { ...origManifest, checksums: subset, managedFileCount: Object.keys(subset).length },
        null,
        2
      ),
      'utf8'
    );
    expect(
      spawnSync(process.execPath, [scriptAbs, '--verify', sandboxDir], { encoding: 'utf8' }).status
    ).not.toBe(0);

    // 4. Path traversal in userCustomRuleRel + checksums must fail
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          ...origManifest,
          userCustomRuleRel: '../outside.txt',
          userCustomRuleSha256: outsideHash,
          checksums: { '../outside.txt': outsideHash },
          managedFileCount: 1
        },
        null,
        2
      ),
      'utf8'
    );
    expect(
      spawnSync(process.execPath, [scriptAbs, '--verify', sandboxDir], { encoding: 'utf8' }).status
    ).not.toBe(0);
  });
});
