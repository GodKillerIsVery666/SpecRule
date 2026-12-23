import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertNoJvmClassCollision,
  buildMavenDtestFilter,
  discoverSingleModuleMavenProject,
  extractJvmProbeTestClasses,
  extractJvmTypesWithPackage,
  isMavenSurefireZeroTestOutput,
  isSingleModuleMavenPom,
  maskJvmCommentsAndStrings
} from '../src/core/probe-runner/jvm-probe.js';
import {
  buildJvmEnvStripOverlay,
  buildSanitizedJvmEnv,
  resolveWindowsGradleLauncher,
  resolveWindowsMavenLauncher
} from '../src/core/red-receipt/jvm-launcher.js';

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

describe('v0.10.0 Part A deterministic unit guards: JVM launcher, Java/Kotlin lexer, and Maven probe security', () => {
  it('[S2] builds direct java.exe Maven/Gradle launchers outside repo, strips dangerous JVM env vars, and rejects repo/multi-jar escapes', () => {
    const repo = mkTmp('sr-v0100-repo-');
    const sysRoot = mkTmp('sr-v0100-sys-');
    const fakeJava = path.join(sysRoot, 'java.exe');
    fs.writeFileSync(fakeJava, 'stub-java', 'utf8');

    // Valid out-of-repo Maven install root
    const mvnHome = path.join(sysRoot, 'apache-maven-3.9.9');
    fs.mkdirSync(path.join(mvnHome, 'boot'), { recursive: true });
    fs.mkdirSync(path.join(mvnHome, 'bin'), { recursive: true });
    const cwJar = path.join(mvnHome, 'boot', 'plexus-classworlds-2.8.0.jar');
    const m2Conf = path.join(mvnHome, 'bin', 'm2.conf');
    fs.writeFileSync(cwJar, 'jar', 'utf8');
    fs.writeFileSync(m2Conf, 'main is org.apache.maven.cli.MavenCli', 'utf8');

    const mvnRes = resolveWindowsMavenLauncher(mvnHome, fakeJava, repo);
    expect(mvnRes).not.toBeNull();
    expect(mvnRes!.viaJavaLauncher).toBe(true);
    expect(mvnRes!.exe).toBe(fs.realpathSync.native(fakeJava));
    expect(mvnRes!.prefixArgs).toContain('-Duser.language=en');
    expect(mvnRes!.prefixArgs).toContain(fs.realpathSync.native(cwJar));
    expect(mvnRes!.prefixArgs).toContain('org.codehaus.plexus.classworlds.launcher.Launcher');

    // Fail-closed: ambiguous 2 classworlds jars
    const dupJar = path.join(mvnHome, 'boot', 'plexus-classworlds-2.9.0.jar');
    fs.writeFileSync(dupJar, 'jar2', 'utf8');
    expect(resolveWindowsMavenLauncher(mvnHome, fakeJava, repo)).toBeNull();
    fs.rmSync(dupJar, { force: true });

    // Fail-closed: install root inside repository
    const insideMvn = path.join(repo, 'vendor-mvn');
    fs.mkdirSync(path.join(insideMvn, 'boot'), { recursive: true });
    fs.mkdirSync(path.join(insideMvn, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(insideMvn, 'boot', 'plexus-classworlds-2.8.0.jar'), 'jar', 'utf8');
    fs.writeFileSync(path.join(insideMvn, 'bin', 'm2.conf'), 'conf', 'utf8');
    expect(resolveWindowsMavenLauncher(insideMvn, fakeJava, repo)).toBeNull();

    // Valid out-of-repo Gradle install root
    const gradleHome = path.join(sysRoot, 'gradle-8.10');
    fs.mkdirSync(path.join(gradleHome, 'lib'), { recursive: true });
    const gJar = path.join(gradleHome, 'lib', 'gradle-launcher-8.10.jar');
    fs.writeFileSync(gJar, 'jar', 'utf8');

    const gradleRes = resolveWindowsGradleLauncher(gradleHome, fakeJava, repo);
    expect(gradleRes).not.toBeNull();
    expect(gradleRes!.prefixArgs).toContain('-Dorg.gradle.appname=gradle');
    expect(gradleRes!.prefixArgs).toContain('org.gradle.launcher.GradleMain');
    expect(gradleRes!.prefixArgs).toContain(fs.realpathSync.native(gJar));

    // Env sanitization strips all high-risk JVM injection vars (case-insensitive)
    const dirtyEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      JAVA_TOOL_OPTIONS: '-javaagent:/evil.jar',
      _JAVA_OPTIONS: '-Xmx1G',
      JDK_JAVA_OPTIONS: '-javaagent:/evil2.jar',
      MAVEN_OPTS: '-DskipTests=true',
      GRADLE_OPTS: '-Dorg.gradle.daemon=true',
      M2_HOME: '/evil/mvn',
      GRADLE_HOME: '/evil/gradle',
      SAFE_KEEP: 'ok'
    };
    const sanitized = buildSanitizedJvmEnv(dirtyEnv);
    expect(sanitized.SAFE_KEEP).toBe('ok');
    expect(sanitized.JAVA_TOOL_OPTIONS).toBeUndefined();
    expect(sanitized._JAVA_OPTIONS).toBeUndefined();
    expect(sanitized.JDK_JAVA_OPTIONS).toBeUndefined();
    expect(sanitized.MAVEN_OPTS).toBeUndefined();
    expect(sanitized.GRADLE_OPTS).toBeUndefined();
    expect(sanitized.M2_HOME).toBeUndefined();
    expect(sanitized.GRADLE_HOME).toBeUndefined();

    const overlay = buildJvmEnvStripOverlay(dirtyEnv);
    expect('JAVA_TOOL_OPTIONS' in overlay).toBe(true);
    expect(overlay.JAVA_TOOL_OPTIONS).toBeUndefined();
  });

  it('[S3] parses Java text blocks, Kotlin nested comments/templates, spaced packages, and rejects ASCII unicode escapes & multi-public classes', () => {
    // Kotlin nested block comments + template interpolation hole with inner `"/*"`
    const ktSource = [
      'package com . example . kt',
      '/* outer /* inner */ still outer class FakeClass {} */',
      'class SrProbeKtTest {',
      '  val s = "${"/*"} literal"',
      '  val r = """${"/*"} raw """',
      '}'
    ].join('\n');
    const maskedKt = maskJvmCommentsAndStrings(ktSource, true);
    expect(maskedKt).not.toContain('FakeClass');
    const parsedKt = extractJvmTypesWithPackage(ktSource, true);
    expect(parsedKt.pkg).toBe('com.example.kt');
    expect(parsedKt.types.map((t) => t.fqn)).toEqual(['com.example.kt.SrProbeKtTest']);

    // Java non-ASCII unicode string (Chinese `\u4e2d`) is allowed, ASCII `\uuuu002a` is blocked
    const legitUnicode = 'package com.app;\npublic class SrProbeZhTest { String s = "\\u4e2d\\u6587"; }\n';
    expect(extractJvmProbeTestClasses(legitUnicode, false).map((c) => c.fqn)).toEqual([
      'com.app.SrProbeZhTest'
    ]);
    expect(buildMavenDtestFilter(extractJvmProbeTestClasses(legitUnicode, false))).toBe(
      'com.app.SrProbeZhTest'
    );

    const asciiUnicodeAttack = 'package com.app;\n// \\uuuu002a\npublic class SrProbeBadTest {}\n';
    expect(() => extractJvmProbeTestClasses(asciiUnicodeAttack, false)).toThrow(/PROBE_INVALID.*unicode/i);

    const twoPublicClasses = 'public class A {} public class B {}';
    expect(() => extractJvmProbeTestClasses(twoPublicClasses, false)).toThrow(/PROBE_INVALID/);
  });

  it('[S3] enforces single-module pom.xml checks, repo-wide JVM collision blocking, and strict anchored Surefire zero-test detection', () => {
    expect(isSingleModuleMavenPom('<project><artifactId>ok</artifactId></project>')).toBe(true);
    expect(isSingleModuleMavenPom('<project><modules><module>a</module></modules></project>')).toBe(false);
    expect(isSingleModuleMavenPom('<project><packaging>pom</packaging></project>')).toBe(false);
    expect(isSingleModuleMavenPom('<project><properties><skipTests>true</skipTests></properties></project>')).toBe(false);
    expect(isSingleModuleMavenPom('<project><build><testSourceDirectory>custom</testSourceDirectory></build></project>')).toBe(false);

    // Nested child pom.xml must also fail closed
    const repo = mkTmp('sr-v0100-nested-pom-');
    fs.mkdirSync(path.join(repo, 'src', 'test', 'java'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'pom.xml'), '<project><artifactId>root</artifactId></project>', 'utf8');
    expect(discoverSingleModuleMavenProject(repo, false)).not.toBeNull();
    fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'sub', 'pom.xml'), '<project><artifactId>sub</artifactId></project>', 'utf8');
    expect(discoverSingleModuleMavenProject(repo, false)).toBeNull();

    // Repo-wide collision check blocks spaced-package existing test
    const colRepo = mkTmp('sr-v0100-col-');
    fs.mkdirSync(path.join(colRepo, 'src', 'test', 'java', 'com', 'app'), { recursive: true });
    fs.writeFileSync(
      path.join(colRepo, 'src', 'test', 'java', 'com', 'app', 'ExistingTest.java'),
      'package com . app;\npublic class ExistingTest {}\n',
      'utf8'
    );
    const colliding = extractJvmProbeTestClasses('public class ExistingTest {}\n', false);
    expect(() => assertNoJvmClassCollision(colRepo, colliding)).toThrow(/PROBE_INVALID.*collid/i);

    // Surefire anchored 0-test & spoofed-stdout rejection
    const spoofedStdout = [
      'Tests run: 2, Failures: 0, Errors: 0, Skipped: 0',
      '[INFO] Results:',
      '[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 2',
      '[INFO] BUILD SUCCESS'
    ].join('\n');
    const noTestsRun = '[INFO] No tests were executed!\n[INFO] BUILD SUCCESS\n';
    const buildFailed = [
      '[INFO] Results:',
      '[INFO] Tests run: 2, Failures: 1, Errors: 0, Skipped: 0',
      '[INFO] BUILD FAILURE'
    ].join('\n');
    const validSurefire = [
      '[INFO] Results:',
      '[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0',
      '[INFO] BUILD SUCCESS'
    ].join('\n');

    expect(isMavenSurefireZeroTestOutput(spoofedStdout)).toBe(true);
    expect(isMavenSurefireZeroTestOutput(noTestsRun)).toBe(true);
    expect(isMavenSurefireZeroTestOutput(buildFailed)).toBe(true);
    expect(isMavenSurefireZeroTestOutput('Tests run: 2, Failures: 0, Errors: 0, Skipped: 0')).toBe(true);
    expect(isMavenSurefireZeroTestOutput(validSurefire)).toBe(false);
  });
});
