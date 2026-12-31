import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { loadConfig, saveConfig } from '../src/core/config.js';
import {
  buildSanitizedJvmEnv,
  resolveSystemJvmToolOutsideRepo
} from '../src/core/red-receipt/jvm-launcher.js';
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

const isCI = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';

function probeJvmVersionOnce(exe: string, args: string[]) {
  let res = spawnSync(exe, args, {
    encoding: 'utf8',
    env: buildSanitizedJvmEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000
  });
  if ((res.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
    res = spawnSync(exe, args, {
      encoding: 'utf8',
      env: buildSanitizedJvmEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000
    });
  }
  return res;
}

function detectMavenToolchain(): { available: boolean; viaJavaLauncher?: boolean; detail?: string } {
  const resolved = resolveSystemJvmToolOutsideRepo('mvn', process.cwd());
  if (!resolved) return { available: false, detail: 'resolveSystemJvmToolOutsideRepo("mvn") returned null' };
  const res = probeJvmVersionOnce(resolved.exe, [...resolved.prefixArgs, '-v']);
  return {
    available: !res.error && res.status === 0,
    viaJavaLauncher: resolved.viaJavaLauncher,
    detail: res.error?.message ?? (res.status === 0 ? 'ok' : `status=${res.status} stderr=${(res.stderr || '').slice(0, 300)}`)
  };
}

function detectGradleToolchain(): { available: boolean; viaJavaLauncher?: boolean; detail?: string } {
  const resolved = resolveSystemJvmToolOutsideRepo('gradle', process.cwd());
  if (!resolved) return { available: false, detail: 'resolveSystemJvmToolOutsideRepo("gradle") returned null' };
  const res = probeJvmVersionOnce(resolved.exe, [...resolved.prefixArgs, '--version']);
  return {
    available: !res.error && res.status === 0,
    viaJavaLauncher: resolved.viaJavaLauncher,
    detail: res.error?.message ?? (res.status === 0 ? 'ok' : `status=${res.status} stderr=${(res.stderr || '').slice(0, 300)}`)
  };
}

const mvnTool = detectMavenToolchain();
const gradleTool = detectGradleToolchain();

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
});

describe('v0.10.0 live 3-OS JVM (Maven & Gradle) offline RED->GREEN & Maven native blind probe verification', () => {
  it('exposes honest runtime Maven/Gradle toolchain telemetry and enforces availability on CI', () => {
    expect(typeof mvnTool.available).toBe('boolean');
    expect(typeof gradleTool.available).toBe('boolean');
    if (isCI) {
      expect(mvnTool.available, `CI Maven unavailable (${mvnTool.detail})`).toBe(true);
      expect(gradleTool.available, `CI Gradle unavailable (${gradleTool.detail})`).toBe(true);
    }
  });

  it.skipIf(!mvnTool.available && !isCI)(
    '[S4] live Maven RED->GREEN offline (-o) closure using trusted-base `mvn -Dtest=` + zero-config native Maven blind probe',
    () => {
      const dir = mkRepo('sr-v0100-live-mvn-');
      fs.mkdirSync(path.join(dir, 'src', 'main', 'java', 'com', 'example'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'src', 'test', 'java', 'com', 'example'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gitignore'), 'target/\n', 'utf8');
      fs.writeFileSync(
        path.join(dir, 'pom.xml'),
        [
          '<project xmlns="http://maven.apache.org/POM/4.0.0">',
          '  <modelVersion>4.0.0</modelVersion>',
          '  <groupId>com.example</groupId>',
          '  <artifactId>quota-mvn-live</artifactId>',
          '  <version>1.0.0</version>',
          '  <properties>',
          '    <maven.compiler.source>17</maven.compiler.source>',
          '    <maven.compiler.target>17</maven.compiler.target>',
          '    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>',
          '  </properties>',
          '  <dependencies>',
          '    <dependency>',
          '      <groupId>org.junit.jupiter</groupId>',
          '      <artifactId>junit-jupiter</artifactId>',
          '      <version>5.10.2</version>',
          '      <scope>test</scope>',
          '    </dependency>',
          '  </dependencies>',
          '  <build>',
          '    <plugins>',
          '      <plugin>',
          '        <groupId>org.apache.maven.plugins</groupId>',
          '        <artifactId>maven-surefire-plugin</artifactId>',
          '        <version>3.2.5</version>',
          '      </plugin>',
          '    </plugins>',
          '  </build>',
          '</project>'
        ].join('\n') + '\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'src', 'main', 'java', 'com', 'example', 'QuotaGuard.java'),
        'package com.example;\npublic class QuotaGuard {\n  public static int consume(int rem, int amt) { return rem - amt; }\n}\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'src', 'test', 'java', 'com', 'example', 'QuotaGuardTest.java'),
        [
          'package com.example;',
          'import static org.junit.jupiter.api.Assertions.assertEquals;',
          'import org.junit.jupiter.api.Test;',
          'public class QuotaGuardTest {',
          '  // [S1]',
          '  @Test',
          '  void s1_rejectsOverdraw() {',
          '    assertEquals(-1, QuotaGuard.consume(5, 10));',
          '  }',
          '}'
        ].join('\n') + '\n',
        'utf8'
      );

      // Warm up Maven compile + JUnit 5 + surefire-junit-platform runtime provider by running
      // the RED test once online, then delete `target/` so the actual offline RED run starts clean.
      const launcher = resolveSystemJvmToolOutsideRepo('mvn', dir)!;
      const warm = spawnSync(
        launcher.exe,
        [...launcher.prefixArgs, '-B', 'test', '-Dtest=com.example.QuotaGuardTest', '-DfailIfNoTests=true'],
        { cwd: dir, env: buildSanitizedJvmEnv(), encoding: 'utf8', timeout: 180_000 }
      );
      const warmOut = `${warm.stdout ?? ''}\n${warm.stderr ?? ''}`;
      const mvnResErr =
        /Could not resolve|Could not download|Failed to resolve|The following artifacts could not be resolved|UnknownHostException/i.test(
          warmOut
        );
      if (warm.error || mvnResErr || !/Tests run:\s*1\b/.test(warmOut)) {
        if (isCI) {
          throw new Error(
            `CI Maven warm-up failed (status=${warm.status}, err=${warm.error?.message ?? 'none'}):\n${warmOut.slice(-1500)}`
          );
        }
        return;
      }
      fs.rmSync(path.join(dir, 'target'), { recursive: true, force: true });

      const baseCmd = 'mvn -B -o test';
      saveConfig(dir, {
        ...loadConfig(dir),
        language: 'en',
        verification: { testCommand: baseCmd }
      });
      trustVerificationCommands(dir, [baseCmd]);
      fastCommitAll(dir, 'init maven repo');

      createChange(dir, { id: 'live-mvn', mode: 'full', capability: 'quota', noTasks: true });
      fs.writeFileSync(
        path.join(dir, 'specrule', 'changes', 'live-mvn', 'proposal.md'),
        '# Proposal: live-mvn\n\nReject quota overdraw in `QuotaGuard.consume`.\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'specrule', 'changes', 'live-mvn', 'specs', 'quota', 'spec.md'),
        [
          '# Delta Spec: quota',
          '## ADDED Requirements',
          '### Requirement: Overdraw guard',
          '- `QuotaGuard.consume` MUST return `-1` when `amt > rem`.',
          '#### Scenario: [S1] Reject overdraw',
          '- GIVEN `rem=5, amt=10`',
          '- WHEN `QuotaGuard.consume(5, 10)`',
          '- THEN returns `-1`',
          '### Invariant: Never overdraw',
          '- Overdraw never returns a negative balance other than `-1`.'
        ].join('\n') + '\n',
        'utf8'
      );

      // Run targeted offline RED WITHOUT `--trust` (proves Windows java.exe launcher + Maven RED specialization)
      const redRes = spawnSync(
        process.execPath,
        [cliBin, 'verify', 'live-mvn', '--red', '--test', `${baseCmd} -Dtest=com.example.QuotaGuardTest`],
        { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, timeout: 120_000 }
      );
      expect(redRes.status, `MVN RED stderr: ${redRes.stderr}\nstdout: ${redRes.stdout}`).toBe(0);

      // Implement fix & verify offline GREEN
      fs.writeFileSync(
        path.join(dir, 'src', 'main', 'java', 'com', 'example', 'QuotaGuard.java'),
        'package com.example;\npublic class QuotaGuard {\n  public static int consume(int rem, int amt) { return amt > rem ? -1 : rem - amt; }\n}\n',
        'utf8'
      );
      const greenRes = spawnSync(process.execPath, [cliBin, 'verify', 'live-mvn'], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1' },
        timeout: 120_000
      });
      expect(greenRes.status, `MVN GREEN stderr: ${greenRes.stderr}\nstdout: ${greenRes.stdout}`).toBe(0);

      // Zero-config native Maven blind probe (no --cmd, no probeTargetDir, runs offline `-o` + cleans temp file)
      const probeDir = path.join(dir, 'specrule', 'changes', 'live-mvn', '.probes');
      fs.mkdirSync(probeDir, { recursive: true });
      fs.writeFileSync(
        path.join(probeDir, 'SrProbeQuotaTest.java'),
        [
          'package com.example;',
          'import static org.junit.jupiter.api.Assertions.assertEquals;',
          'import org.junit.jupiter.api.Test;',
          'public class SrProbeQuotaTest {',
          '  // [S1]',
          '  @Test',
          '  void s1_probeRejectsOverdraw() {',
          '    assertEquals(-1, QuotaGuard.consume(5, 10));',
          '  }',
          '  // [Invariant]',
          '  @Test',
          '  void invariant_probeExactQuota() {',
          '    assertEquals(0, QuotaGuard.consume(5, 5));',
          '  }',
          '}'
        ].join('\n') + '\n',
        'utf8'
      );
      const probeRes = spawnSync(process.execPath, [cliBin, 'probe', 'live-mvn'], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1' },
        timeout: 120_000
      });
      expect(probeRes.status, `MVN PROBE stderr: ${probeRes.stderr}\nstdout: ${probeRes.stdout}`).toBe(0);
      expect(
        fs.existsSync(path.join(dir, 'src', 'test', 'java', 'com', 'example', 'SrProbeQuotaTest.java'))
      ).toBe(false);
    },
    300_000
  );

  it.skipIf(!gradleTool.available && !isCI)(
    '[S4] live Gradle RED->GREEN offline (--offline --no-daemon) closure using trusted-base `gradle test --tests`',
    () => {
      const dir = mkRepo('sr-v0100-live-gradle-');
      fs.mkdirSync(path.join(dir, 'src', 'main', 'java', 'com', 'example'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'src', 'test', 'java', 'com', 'example'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.gitignore'), 'build/\n.gradle/\n', 'utf8');
      fs.writeFileSync(path.join(dir, 'settings.gradle'), "rootProject.name = 'quota-gradle-live'\n", 'utf8');
      fs.writeFileSync(
        path.join(dir, 'build.gradle'),
        [
          'plugins { id "java" }',
          'repositories { mavenCentral() }',
          'dependencies {',
          '  testImplementation "org.junit.jupiter:junit-jupiter:5.10.2"',
          '  testRuntimeOnly "org.junit.platform:junit-platform-launcher"',
          '}',
          'tasks.test { useJUnitPlatform() }'
        ].join('\n') + '\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'src', 'main', 'java', 'com', 'example', 'QuotaGuard.java'),
        'package com.example;\npublic class QuotaGuard {\n  public static int consume(int rem, int amt) { return rem - amt; }\n}\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'src', 'test', 'java', 'com', 'example', 'QuotaGuardTest.java'),
        [
          'package com.example;',
          'import static org.junit.jupiter.api.Assertions.assertEquals;',
          'import org.junit.jupiter.api.Test;',
          'public class QuotaGuardTest {',
          '  // [S1]',
          '  @Test',
          '  void s1_rejectsOverdraw() {',
          '    assertEquals(-1, QuotaGuard.consume(5, 10));',
          '  }',
          '}'
        ].join('\n') + '\n',
        'utf8'
      );

      // Warm up Gradle compile + testRuntimeClasspath (`junit-platform-launcher` + engine) by running
      // the RED test once online, then wipe `build/` and `.gradle/` so offline RED starts clean.
      const launcher = resolveSystemJvmToolOutsideRepo('gradle', dir)!;
      const warm = spawnSync(
        launcher.exe,
        [...launcher.prefixArgs, '--no-daemon', '--console=plain', 'test', '--tests', 'com.example.QuotaGuardTest'],
        { cwd: dir, env: buildSanitizedJvmEnv(), encoding: 'utf8', timeout: 180_000 }
      );
      const warmOut = `${warm.stdout ?? ''}\n${warm.stderr ?? ''}`;
      const gradleResErr =
        /Could not resolve|Could not download|No cached version|Failed to resolve|UnknownHostException/i.test(
          warmOut
        );
      if (warm.error || gradleResErr || !/QuotaGuardTest/.test(warmOut)) {
        if (isCI) {
          throw new Error(
            `CI Gradle warm-up failed (status=${warm.status}, err=${warm.error?.message ?? 'none'}):\n${warmOut.slice(-1500)}`
          );
        }
        return;
      }
      fs.rmSync(path.join(dir, 'build'), { recursive: true, force: true });
      fs.rmSync(path.join(dir, '.gradle'), { recursive: true, force: true });

      const baseCmd = 'gradle --no-daemon --offline --console=plain test';
      saveConfig(dir, {
        ...loadConfig(dir),
        language: 'en',
        verification: { testCommand: baseCmd }
      });
      trustVerificationCommands(dir, [baseCmd]);
      fastCommitAll(dir, 'init gradle repo');

      createChange(dir, { id: 'live-gradle', mode: 'full', capability: 'quota', noTasks: true });
      fs.writeFileSync(
        path.join(dir, 'specrule', 'changes', 'live-gradle', 'proposal.md'),
        '# Proposal: live-gradle\n\nReject quota overdraw in `QuotaGuard.consume`.\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'specrule', 'changes', 'live-gradle', 'specs', 'quota', 'spec.md'),
        [
          '# Delta Spec: quota',
          '## ADDED Requirements',
          '### Requirement: Overdraw guard',
          '- `QuotaGuard.consume` MUST return `-1` when `amt > rem`.',
          '#### Scenario: [S1] Reject overdraw',
          '- GIVEN `rem=5, amt=10`',
          '- WHEN `QuotaGuard.consume(5, 10)`',
          '- THEN returns `-1`',
          '### Invariant: Never overdraw',
          '- Overdraw never returns a negative balance other than `-1`.'
        ].join('\n') + '\n',
        'utf8'
      );

      // Targeted offline RED WITHOUT `--trust` (proves Windows java.exe launcher + Gradle RED specialization)
      const redRes = spawnSync(
        process.execPath,
        [
          cliBin,
          'verify',
          'live-gradle',
          '--red',
          '--test',
          `${baseCmd} --tests com.example.QuotaGuardTest`
        ],
        { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, timeout: 150_000 }
      );
      expect(redRes.status, `GRADLE RED stderr: ${redRes.stderr}\nstdout: ${redRes.stdout}`).toBe(0);

      fs.writeFileSync(
        path.join(dir, 'src', 'main', 'java', 'com', 'example', 'QuotaGuard.java'),
        'package com.example;\npublic class QuotaGuard {\n  public static int consume(int rem, int amt) { return amt > rem ? -1 : rem - amt; }\n}\n',
        'utf8'
      );
      const greenRes = spawnSync(process.execPath, [cliBin, 'verify', 'live-gradle'], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1' },
        timeout: 150_000
      });
      expect(greenRes.status, `GRADLE GREEN stderr: ${greenRes.stderr}\nstdout: ${greenRes.stdout}`).toBe(0);

      // Zero-config native Gradle blind probe (no --cmd, no probeTargetDir; verifies fresh TEST-<fqn>.xml + cleans temp file)
      const probeDir = path.join(dir, 'specrule', 'changes', 'live-gradle', '.probes');
      fs.mkdirSync(probeDir, { recursive: true });
      fs.writeFileSync(
        path.join(probeDir, 'SrProbeGradleQuotaTest.java'),
        [
          'package com.example;',
          'import static org.junit.jupiter.api.Assertions.assertEquals;',
          'import org.junit.jupiter.api.Test;',
          'public class SrProbeGradleQuotaTest {',
          '  // [S1]',
          '  @Test',
          '  void s1_probeRejectsOverdraw() {',
          '    assertEquals(-1, QuotaGuard.consume(5, 10));',
          '  }',
          '  // [Invariant]',
          '  @Test',
          '  void invariant_probeExactQuota() {',
          '    assertEquals(0, QuotaGuard.consume(5, 5));',
          '  }',
          '}'
        ].join('\n') + '\n',
        'utf8'
      );
      const probeRes = spawnSync(process.execPath, [cliBin, 'probe', 'live-gradle'], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1' },
        timeout: 150_000
      });
      expect(
        probeRes.status,
        `GRADLE PROBE stderr: ${probeRes.stderr}\nstdout: ${probeRes.stdout}`
      ).toBe(0);
      expect(
        fs.existsSync(
          path.join(dir, 'src', 'test', 'java', 'com', 'example', 'SrProbeGradleQuotaTest.java')
        )
      ).toBe(false);
      expect(
        fs.existsSync(
          path.join(
            dir,
            'build',
            'test-results',
            'test',
            'TEST-com.example.SrProbeGradleQuotaTest.xml'
          )
        )
      ).toBe(true);
    },
    300_000
  );
});
