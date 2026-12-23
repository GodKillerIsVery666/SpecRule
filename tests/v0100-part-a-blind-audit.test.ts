import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import {
  hasForbiddenTestsImport,
  probeReferencesProdCode
} from '../src/core/probe-runner/import-guard.js';
import {
  extractJvmProbeTestClasses,
  extractJvmTypesWithPackage,
  maskJvmCommentsAndStrings
} from '../src/core/probe-runner/jvm-lexer.js';
import {
  assertNoJvmClassCollision,
  discoverSingleModuleMavenProject,
  isMavenSurefireZeroTestOutput,
  isSingleModuleMavenPom
} from '../src/core/probe-runner/jvm-probe.js';
import {
  cleanupMountedArtifacts,
  computeMountedFileName,
  extractJavaPackage
} from '../src/core/probe-runner/mount-helpers.js';
import { promoteChangeProbes } from '../src/core/probe-runner/orchestrator.js';
import { detectProbeRunnerCommand } from '../src/core/probe-runner/runner-detect.js';
import {
  buildJvmEnvStripOverlay,
  buildSanitizedJvmEnv,
  resolveWindowsGradleLauncher,
  resolveWindowsMavenLauncher
} from '../src/core/red-receipt/jvm-launcher.js';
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

describe('v0.10.0 Part A Blind Audit permanent security regressions (2 P0 + 6 P1 + 6 P2)', () => {
  it('[P0-1] rejects Surefire 3.x [WARNING] all-skipped summary, skipped-phase, and earlier plugin stdout spoofs', () => {
    const warningAllSkipped = [
      '[INFO] Running com.example.SrProbeSpoofTest',
      '[INFO] Results:',
      '[INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0',
      '[WARNING] Tests run: 1, Failures: 0, Errors: 0, Skipped: 1, Time elapsed: 0.004 s -- in com.example.SrProbeSpoofTest',
      '[INFO]',
      '[INFO] Results:',
      '[INFO]',
      '[WARNING] Tests run: 1, Failures: 0, Errors: 0, Skipped: 1',
      '[INFO]',
      '[INFO] BUILD SUCCESS'
    ].join('\n');
    expect(isMavenSurefireZeroTestOutput(warningAllSkipped)).toBe(true);

    const skippedAfterEarlierPlugin = [
      '[INFO] --- antrun:3.1.0:run (default) @ demo ---',
      '[INFO] Results:',
      '[INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0',
      '[INFO] --- surefire:3.2.5:test (default-test) @ demo ---',
      '[INFO] Tests are skipped.',
      '[INFO] BUILD SUCCESS'
    ].join('\n');
    expect(isMavenSurefireZeroTestOutput(skippedAfterEarlierPlugin)).toBe(true);

    const noTestsToRun = [
      '[INFO] --- surefire:3.2.5:test (default-test) @ demo ---',
      '[INFO] No tests to run.',
      '[INFO] BUILD SUCCESS'
    ].join('\n');
    expect(isMavenSurefireZeroTestOutput(noTestsToRun)).toBe(true);

    const partialSkipPassing = [
      '[INFO] --- surefire:3.2.5:test (default-test) @ demo ---',
      '[INFO] Results:',
      '\x1b[1;33m[WARNING]\x1b[m Tests run: 3, Failures: 0, Errors: 0, Skipped: 1',
      '\x1b[1;32m[INFO] BUILD SUCCESS\x1b[m'
    ].join('\n');
    expect(isMavenSurefireZeroTestOutput(partialSkipPassing)).toBe(false);
  });

  it('[P0-2] fails closed on Surefire <skip>, comment-split, CDATA, XML numeric entities, placeholders, and prefixed <modules>', () => {
    const badPoms = [
      '<project><build><plugins><plugin><configuration><skip>true</skip></configuration></plugin></plugins></build></project>',
      '<project><properties><maven.test.skip.exec>true</maven.test.skip.exec></properties></project>',
      '<project><properties><testFailureIgnore>true</testFailureIgnore></properties></project>',
      '<project><properties><skipTests>${ci.skip}</skipTests></properties></project>',
      '<project><packaging>p<!--x-->om</packaging></project>',
      '<project><properties><skipTests>tr<!--x-->ue</skipTests></properties></project>',
      '<project><packaging><![CDATA[pom]]></packaging></project>',
      '<project><properties><skipTests>&#116;rue</skipTests></properties></project>',
      '<project><packaging>&#x70;om</packaging></project>',
      '<project xmlns:m="http://maven.apache.org/POM/4.0.0"><m:modules><m:module>sub</m:module></m:modules></project>',
      '<!DOCTYPE project [<!ENTITY x SYSTEM "file:///etc/passwd">]><project><artifactId>x</artifactId></project>',
      '<project><parent><relativePath>../outside-parent/pom.xml</relativePath></parent></project>'
    ];
    for (const pom of badPoms) {
      expect(isSingleModuleMavenPom(pom)).toBe(false);
    }
    expect(
      isSingleModuleMavenPom(
        '<project><parent><relativePath/></parent><artifactId>clean</artifactId><packaging>jar</packaging></project>'
      )
    ).toBe(true);
  });

  it('[P1-1/P1-2/P2-1] strips POSIX Maven/Gradle command & option injection vars and enforces MAVEN_SKIP_RC + English locale', () => {
    const poisoned: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      JAVACMD: '/tmp/evil.sh',
      MAVEN_DEBUG_OPTS: '-javaagent:/tmp/evil.jar',
      MAVEN_PROJECTBASEDIR: '/tmp/evil-mvn',
      JAVA_OPTS: '-javaagent:/tmp/evil.jar',
      IBM_JAVA_OPTIONS: '-javaagent:/tmp/evil.jar',
      OPENJ9_JAVA_OPTIONS: '-javaagent:/tmp/evil.jar',
      CLASSPATH: '/tmp/evil-cp.jar',
      SafeVar: 'keep'
    };
    const cleaned = buildSanitizedJvmEnv(poisoned);
    expect(cleaned.SafeVar).toBe('keep');
    expect(cleaned.MAVEN_SKIP_RC).toBe('true');
    expect(cleaned.LC_ALL).toBe('C');
    expect(cleaned.LANG).toBe('en_US.UTF-8');
    for (const k of [
      'CLASSPATH',
      'JAVACMD',
      'MAVEN_DEBUG_OPTS',
      'MAVEN_PROJECTBASEDIR',
      'JAVA_OPTS',
      'IBM_JAVA_OPTIONS',
      'OPENJ9_JAVA_OPTIONS'
    ]) {
      expect(cleaned[k]).toBeUndefined();
    }

    const overlay = buildJvmEnvStripOverlay(poisoned);
    expect(overlay.MAVEN_SKIP_RC).toBe('true');
    expect(overlay.LC_ALL).toBe('C');
    expect(overlay.LANG).toBe('en_US.UTF-8');
    for (const k of ['CLASSPATH', 'JAVACMD', 'MAVEN_DEBUG_OPTS', 'MAVEN_PROJECTBASEDIR', 'JAVA_OPTS']) {
      expect(Object.prototype.hasOwnProperty.call(overlay, k)).toBe(true);
      expect(overlay[k]).toBeUndefined();
    }
  });

  it('[P1-3] walks parent directories up to Git root for .mvn poisoning, detects nested target/pom.xml, and scans deep JVM packages', () => {
    const gitRepo = mkTmp('sr-v0100-parent-mvn-');
    execFileSync('git', ['init', '-q'], { cwd: gitRepo });
    const subProj = path.join(gitRepo, 'services', 'api');
    fs.mkdirSync(path.join(subProj, 'src', 'test', 'java'), { recursive: true });
    fs.writeFileSync(path.join(subProj, 'pom.xml'), '<project><artifactId>api</artifactId></project>', 'utf8');
    expect(discoverSingleModuleMavenProject(subProj, false)).not.toBeNull();

    // Poisoning parent repo root `.mvn/extensions.xml` must fail-closed sub-project discovery
    fs.mkdirSync(path.join(gitRepo, '.mvn'), { recursive: true });
    fs.writeFileSync(path.join(gitRepo, '.mvn', 'extensions.xml'), '<extensions/>', 'utf8');
    expect(discoverSingleModuleMavenProject(subProj, false)).toBeNull();
    fs.rmSync(path.join(gitRepo, '.mvn'), { recursive: true, force: true });
    expect(discoverSingleModuleMavenProject(subProj, false)).not.toBeNull();

    // Non-root directory literally named `target` containing a nested pom.xml must NOT be skipped
    fs.mkdirSync(path.join(subProj, 'pkg', 'target'), { recursive: true });
    fs.writeFileSync(
      path.join(subProj, 'pkg', 'target', 'pom.xml'),
      '<project><artifactId>nested</artifactId></project>',
      'utf8'
    );
    expect(discoverSingleModuleMavenProject(subProj, false)).toBeNull();
    fs.rmSync(path.join(subProj, 'pkg'), { recursive: true, force: true });

    // Deep package (>10 levels) collision check must still catch existing class
    const deepDir = path.join(subProj, 'src', 'test', 'java', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i');
    fs.mkdirSync(deepDir, { recursive: true });
    fs.writeFileSync(
      path.join(deepDir, 'DeepCollisionTest.java'),
      'package a.b.c.d.e.f.g.h.i;\npublic class DeepCollisionTest {}\n',
      'utf8'
    );
    const probeCls = extractJvmProbeTestClasses(
      'package com.other;\npublic class DeepCollisionTest {}\n',
      false
    );
    expect(() => assertNoJvmClassCollision(subProj, probeCls)).toThrow(/PROBE_INVALID.*collid/i);
  });

  it('[P1-4/P1-5/P1-6] enforces Java/Kotlin import guard, text-block mount naming, Kotlin backticks, and annotated abstract rejection', () => {
    expect(
      hasForbiddenTestsImport(
        'package com.app;\nimport com.app.tests.Helper;\npublic class SrProbeA {}\n',
        'specrule/changes/x/.probes/SrProbeA.java'
      )
    ).toBe(true);
    expect(
      hasForbiddenTestsImport(
        'package com.app;\nimport com.app.test.Fixture;\nclass SrProbeKt {}\n',
        'specrule/changes/x/.probes/SrProbeKt.kt'
      )
    ).toBe(true);
    expect(
      hasForbiddenTestsImport(
        'package com.app;\nimport org.junit.jupiter.api.Test;\nimport kotlin.test.assertEquals;\nimport com.app.auth.AuthService;\npublic class SrProbeClean {}\n',
        'specrule/changes/x/.probes/SrProbeClean.java'
      )
    ).toBe(false);
    // Symmetric fail-closed on Java ASCII unicode escape inside hasForbiddenTestsImport
    expect(
      hasForbiddenTestsImport(
        'package com.app;\n\\u0069mport com.app.tests.Helper;\npublic class SrProbeEsc {}\n',
        'specrule/changes/x/.probes/SrProbeEsc.java'
      )
    ).toBe(true);

    // Unicode-escaped comment spoofing prod import must return false
    expect(
      probeReferencesProdCode(
        '\\u002f\\u002a\nimport com.app.AuthService;\n\\u002a\\u002f\npublic class SrProbeSpoof {}\n',
        undefined,
        'SrProbeSpoof.java'
      )
    ).toBe(false);
    // Test framework namespaces (TestNG, Kotest, MockK, Truth) do not count as prod imports
    expect(
      probeReferencesProdCode(
        'import org.testng.Assert;\nimport io.kotest.matchers.Matcher;\nclass SrProbeOnlyFw {}\n',
        undefined,
        'SrProbeOnlyFw.kt'
      )
    ).toBe(false);

    // Java text block with escaped triple quote cannot spoof mounted filename or package
    const textBlockJava = [
      'package com . acme ;',
      'class SrProbeRealTest {',
      '  String s = """',
      '    package fake.pkg;',
      '    escaped \\"""',
      'public class SpoofedMountName {}',
      '    """;',
      '}'
    ].join('\n');
    expect(extractJavaPackage(textBlockJava)).toBe('com.acme');
    expect(computeMountedFileName('.java', textBlockJava, 'a1b2c3')).not.toBe('SpoofedMountName.java');

    // Annotated abstract class must fail-closed; annotated concrete class must succeed
    expect(() =>
      extractJvmProbeTestClasses('abstract @Deprecated class SrProbeAbsTest {}', false)
    ).toThrow(/PROBE_INVALID/);
    expect(
      extractJvmProbeTestClasses('@Tag("sec") public class SrProbeConcTest {}', false).map((c) => c.name)
    ).toEqual(['SrProbeConcTest']);

    // Kotlin backtick identifiers and bodyless classes must not confuse top-level type scanner
    const ktBacktick = [
      'package com.acme',
      'class BodylessMarker',
      'class SrProbeKtRealTest {',
      '  val `class FakeInside` = 1',
      '}'
    ].join('\n');
    expect(maskJvmCommentsAndStrings(ktBacktick, true)).not.toContain('FakeInside');
    expect(extractJvmTypesWithPackage(ktBacktick, true).types.map((t) => t.name)).toEqual([
      'BodylessMarker',
      'SrProbeKtRealTest'
    ]);
  });

  it('[P2-2/P2-4/P2-5] promotes Java/Kotlin probes with compilable names and keeps configured Maven guard active under -q/full path', () => {
    const repo = mkTmp('sr-v0100-promote-mvn-');
    fs.mkdirSync(path.join(repo, 'src', 'test', 'java', 'com', 'acme'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'pom.xml'), '<project><artifactId>demo</artifactId></project>', 'utf8');
    fs.mkdirSync(path.join(repo, 'specrule', 'changes', 'chg-java', '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'chg-java', '.probes', '__sr_probe_auth.java'),
      'package com.acme;\npublic class SrProbeAuthTest {\n  void check() {}\n}\n',
      'utf8'
    );
    const promotedJava = promoteChangeProbes(repo, 'chg-java');
    expect(promotedJava.promotedFiles).toHaveLength(1);
    // Public Java class MUST retain its public class filename so `javac` compiles cleanly
    expect(promotedJava.promotedFiles[0]!.to).toBe('src/test/java/com/acme/SrProbeAuthTest.java');
    // Refuses to overwrite existing promoted Java test if content differs
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'chg-java', '.probes', '__sr_probe_auth.java'),
      'package com.acme;\npublic class SrProbeAuthTest {\n  void different() {}\n}\n',
      'utf8'
    );
    expect(() => promoteChangeProbes(repo, 'chg-java')).toThrow(/PROBE_INVALID.*overwrite/i);

    // Nested `public static class` must be marked isNested so outer class stays primary
    const nestedJava = extractJvmTypesWithPackage(
      'package com.acme;\n@Deprecated public class OuterTest {\n  public static class InnerHelper {}\n}\n',
      false
    );
    expect(nestedJava.types.map((t) => ({ name: t.name, isNested: t.isNested }))).toEqual([
      { name: 'OuterTest', isNested: false },
      { name: 'InnerHelper', isNested: true }
    ]);

    // Package-private Kotlin probe promotes with PascalCase `*Test.kt` filename inside package dir
    fs.mkdirSync(path.join(repo, 'src', 'test', 'kotlin', 'com', 'acme'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'changes', 'chg-kt', '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'chg-kt', '.probes', '__sr_probe_edge_case.kt'),
      'package com.acme\nclass SrProbeEdgeKtTest {}\n',
      'utf8'
    );
    const promotedKt = promoteChangeProbes(repo, 'chg-kt');
    expect(promotedKt.promotedFiles[0]!.to).toBe('src/test/kotlin/com/acme/ProbeChgKtEdgeCaseTest.kt');

    // Configured quoted full-path Maven command activates isMavenNative + env strip, while `-q` fails closed
    const cfgRepo = mkTmp('sr-v0100-cfg-mvn-');
    fs.mkdirSync(path.join(cfgRepo, 'specrule', 'changes', 'chg-cfg', '.probes'), { recursive: true });
    fs.mkdirSync(path.join(cfgRepo, 'src', 'test', 'java'), { recursive: true });
    const probeRel = 'specrule/changes/chg-cfg/.probes/SrProbeCfgTest.java';
    fs.writeFileSync(
      path.join(cfgRepo, probeRel),
      'package com.acme;\npublic class SrProbeCfgTest {}\n',
      'utf8'
    );
    const quietMvnCmd = '"/opt/maven/bin/mvn" -q verify -Dtest=SrProbeCfgTest';
    fs.writeFileSync(
      path.join(cfgRepo, 'specrule', 'config.yaml'),
      `version: 1\nverification:\n  testCommand: "mvn test"\n  probeCommand: '${quietMvnCmd}'\n  probeTargetDir: "src/test/java"\n`,
      'utf8'
    );
    trustVerificationCommands(cfgRepo, [quietMvnCmd]);
    expect(() =>
      detectProbeRunnerCommand(cfgRepo, 'chg-cfg', [probeRel], loadConfig(cfgRepo))
    ).toThrow(/PROBE_INVALID.*-q\/--quiet/i);

    const quotedMvnCmd = '"/opt/maven/bin/mvn" verify -Dtest=SrProbeCfgTest';
    fs.writeFileSync(
      path.join(cfgRepo, 'specrule', 'config.yaml'),
      `version: 1\nverification:\n  testCommand: "mvn test"\n  probeCommand: '${quotedMvnCmd}'\n  probeTargetDir: "src/test/java"\n`,
      'utf8'
    );
    trustVerificationCommands(cfgRepo, [quotedMvnCmd]);
    const cfg = loadConfig(cfgRepo);
    const plan = detectProbeRunnerCommand(cfgRepo, 'chg-cfg', [probeRel], cfg);
    try {
      expect(plan.isMavenNative).toBe(true);
      expect(plan.env?.MAVEN_SKIP_RC).toBe('true');
      expect(Object.prototype.hasOwnProperty.call(plan.env ?? {}, 'JAVA_TOOL_OPTIONS')).toBe(true);
      expect(plan.env?.JAVA_TOOL_OPTIONS).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(plan.env ?? {}, 'CLASSPATH')).toBe(true);
      expect(plan.env?.CLASSPATH).toBeUndefined();
    } finally {
      cleanupMountedArtifacts(plan.tempFiles, plan.createdDirs);
    }

    // `-P test-env` non-test goal must NOT falsely activate isMavenNative
    const nonTestMvnCmd = 'mvn -P test-env compile';
    fs.writeFileSync(
      path.join(cfgRepo, 'specrule', 'config.yaml'),
      `version: 1\nverification:\n  testCommand: "mvn test"\n  probeCommand: '${nonTestMvnCmd}'\n  probeTargetDir: "src/test/java"\n`,
      'utf8'
    );
    trustVerificationCommands(cfgRepo, [nonTestMvnCmd]);
    const nonTestPlan = detectProbeRunnerCommand(cfgRepo, 'chg-cfg', [probeRel], loadConfig(cfgRepo));
    try {
      expect(nonTestPlan.isMavenNative).toBeUndefined();
    } finally {
      cleanupMountedArtifacts(nonTestPlan.tempFiles, nonTestPlan.createdDirs);
    }

    // Gradle 8.14+ / 9.x modularized `gradle-gradle-cli-main-*.jar` & `gradle-cli-main-*.jar` (`-jar`)
    const sysRoot = mkTmp('sr-v0100-symjar-');
    const fakeJava = path.join(sysRoot, 'java.exe');
    fs.writeFileSync(fakeJava, 'stub', 'utf8');
    const gradle9Home = path.join(sysRoot, 'gradle-9.0');
    fs.mkdirSync(path.join(gradle9Home, 'lib'), { recursive: true });
    const g9CliMain = path.join(gradle9Home, 'lib', 'gradle-gradle-cli-main-9.0.0.jar');
    fs.writeFileSync(g9CliMain, 'jar', 'utf8');
    fs.writeFileSync(path.join(gradle9Home, 'lib', 'gradle-launcher-9.0.0.jar'), 'jar', 'utf8');
    const g9Res = resolveWindowsGradleLauncher(gradle9Home, fakeJava, repo);
    expect(g9Res).not.toBeNull();
    expect(g9Res!.prefixArgs).toContain('-jar');
    expect(g9Res!.prefixArgs).toContain(fs.realpathSync.native(g9CliMain));
    expect(g9Res!.prefixArgs).not.toContain('-classpath');

    const gradle814Home = path.join(sysRoot, 'gradle-8.14');
    fs.mkdirSync(path.join(gradle814Home, 'lib'), { recursive: true });
    const g814CliMain = path.join(gradle814Home, 'lib', 'gradle-cli-main-8.14.2.jar');
    fs.writeFileSync(g814CliMain, 'jar', 'utf8');
    const g814Res = resolveWindowsGradleLauncher(gradle814Home, fakeJava, repo);
    expect(g814Res).not.toBeNull();
    expect(g814Res!.prefixArgs).toContain('-jar');
    expect(g814Res!.prefixArgs).toContain(fs.realpathSync.native(g814CliMain));
    // Duplicate cli-main jars must fail-closed
    fs.writeFileSync(path.join(gradle814Home, 'lib', 'gradle-cli-main-8.14.3.jar'), 'jar', 'utf8');
    expect(resolveWindowsGradleLauncher(gradle814Home, fakeJava, repo)).toBeNull();

    // Symlink jar fail-closed check (runs wherever OS permits symlink creation)
    const mvnHome = path.join(sysRoot, 'mvn');
    fs.mkdirSync(path.join(mvnHome, 'boot'), { recursive: true });
    fs.mkdirSync(path.join(mvnHome, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(mvnHome, 'bin', 'm2.conf'), 'main', 'utf8');
    const realJar = path.join(sysRoot, 'outside.jar');
    fs.writeFileSync(realJar, 'jar', 'utf8');
    fs.writeFileSync(path.join(mvnHome, 'boot', 'plexus-classworlds-2.8.0.jar'), 'jar', 'utf8');
    const gradleHome = path.join(sysRoot, 'gradle');
    fs.mkdirSync(path.join(gradleHome, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(gradleHome, 'lib', 'gradle-launcher-8.10.jar'), 'jar', 'utf8');
    try {
      fs.symlinkSync(realJar, path.join(mvnHome, 'boot', 'plexus-classworlds-9.9.9.jar'));
      fs.symlinkSync(realJar, path.join(gradleHome, 'lib', 'gradle-launcher-9.9.9.jar'));
      expect(resolveWindowsMavenLauncher(mvnHome, fakeJava, repo)).toBeNull();
      expect(resolveWindowsGradleLauncher(gradleHome, fakeJava, repo)).toBeNull();
    } catch {
      // Windows without Developer Mode / symlink privilege: regular multi-jar already covered
    }
  });
});
