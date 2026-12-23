import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { loadConfig, saveConfig } from '../src/core/config.js';
import { buildStrictProbeActionGuidance } from '../src/core/probe-runner.js';
import { probeReferencesProdCode } from '../src/core/probe-runner/import-guard.js';
import { detectProbeRunnerCommand } from '../src/core/probe-runner/runner-detect.js';
import { getLanguageDriverById } from '../src/core/red-receipt.js';
import { fastInitGit } from './helpers/fast-git.js';

const repoRoot = path.resolve(process.cwd());
const tempDirs: string[] = [];

function mkRepo(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  fastInitGit(dir);
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  return dir;
}

const SINGLE_MODULE_POM = [
  '<project xmlns="http://maven.apache.org/POM/4.0.0">',
  '  <modelVersion>4.0.0</modelVersion>',
  '  <groupId>com.example</groupId>',
  '  <artifactId>quota-app</artifactId>',
  '  <version>1.0.0</version>',
  '  <dependencies>',
  '    <dependency>',
  '      <groupId>org.junit.jupiter</groupId>',
  '      <artifactId>junit-jupiter</artifactId>',
  '      <version>5.10.2</version>',
  '      <scope>test</scope>',
  '    </dependency>',
  '  </dependencies>',
  '</project>'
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

describe('v0.10.0 Part A: 0.n.x policy, out-of-repo JVM launcher, Maven native probe, and 3-OS JVM CI', () => {
  it('[S1] establishes permanent 0.n.x rolling milestone policy with zero pre-1.0 promises across README and SECURITY', () => {
    const readmeZh = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const readmeEn = fs.readFileSync(path.join(repoRoot, 'README_en.md'), 'utf8');
    const securityMd = fs.readFileSync(path.join(repoRoot, 'SECURITY.md'), 'utf8');

    expect(readmeZh).not.toMatch(/`?1\.0`?\s*前/);
    expect(readmeEn).not.toMatch(/pre-`?1\.0`?/i);
    expect(readmeZh).toContain('0.n.x');
    expect(readmeEn).toContain('0.n.x');
    expect(securityMd).toContain('0.n.x');
    expect(readmeZh).toMatch(/公开契约|稳定契约/);
    expect(readmeEn).toMatch(/stable.*contract/i);
  });

  it('[S2] wires hardened out-of-repo JVM shell:false launcher with env stripping into compiled specializers', () => {
    const launcherPath = path.join(repoRoot, 'src', 'core', 'red-receipt', 'jvm-launcher.ts');
    expect(fs.existsSync(launcherPath)).toBe(true);
    const launcherSrc = fs.readFileSync(launcherPath, 'utf8');
    expect(launcherSrc).toContain('resolveSystemJvmToolOutsideRepo');
    expect(launcherSrc).toContain('resolveWindowsMavenLauncher');
    expect(launcherSrc).toContain('resolveWindowsGradleLauncher');
    expect(launcherSrc).toContain('buildSanitizedJvmEnv');
    expect(launcherSrc).toContain('JAVA_TOOL_OPTIONS');
    expect(launcherSrc).toContain('_JAVA_OPTIONS');
    expect(launcherSrc).toContain('plexus-classworlds');
    expect(launcherSrc).toContain('gradle-launcher');

    const compiledSrc = fs.readFileSync(
      path.join(repoRoot, 'src', 'core', 'red-receipt', 'compiled-specializers.ts'),
      'utf8'
    );
    expect(compiledSrc).toContain('resolveSystemJvmToolOutsideRepo');
    expect(compiledSrc).toContain('buildSanitizedJvmEnv');
  });

  it('[S3] enables Java Maven single-module native auto-probe while failing closed on multi-module, .mvn hooks, unicode escapes, text-block spoofing, and class collisions', () => {
    // 1. LanguageDriver honesty: java -> native (single-module Maven), kotlin & cpp still manual-cmd in Part A
    expect(getLanguageDriverById('java')?.autoProbe).toBe('native');
    expect(getLanguageDriverById('kotlin')?.autoProbe).toBe('manual-cmd');
    expect(getLanguageDriverById('cpp')?.autoProbe).toBe('manual-cmd');

    // 2. Java text-block literal must NOT spoof prod code reference
    const textBlockSpoof = [
      'package com.example;',
      'import org.junit.jupiter.api.Test;',
      'public class SrProbeSpoofTest {',
      '    static final String S = """',
      'import com.example.prod.QuotaGuard;',
      '""";',
      '    @Test void s1() {}',
      '}'
    ].join('\n');
    expect(probeReferencesProdCode(textBlockSpoof, undefined, 'SrProbeSpoofTest.java')).toBe(false);

    // 3. STRICT probe action guidance for Java production files
    const dir = mkRepo('sr-v0100-mvn-probe-');
    fs.mkdirSync(path.join(dir, 'src', 'main', 'java', 'com', 'example'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'test', 'java', 'com', 'example'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'pom.xml'), SINGLE_MODULE_POM, 'utf8');
    fs.writeFileSync(
      path.join(dir, 'src', 'main', 'java', 'com', 'example', 'QuotaGuard.java'),
      'package com.example;\npublic class QuotaGuard { public static int consume(int rem, int amt) { return amt > rem ? -1 : rem - amt; } }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'test', 'java', 'com', 'example', 'QuotaGuardTest.java'),
      'package com.example;\nimport org.junit.jupiter.api.Test;\npublic class QuotaGuardTest { @Test void ok() {} }\n',
      'utf8'
    );
    saveConfig(dir, {
      ...loadConfig(dir),
      language: 'en',
      verification: { testCommand: 'mvn test' }
    });
    createChange(dir, { id: 'jvm-probe', mode: 'full', capability: 'quota', noTasks: true });

    const guidance = buildStrictProbeActionGuidance({
      projectRoot: dir,
      changeId: 'jvm-probe',
      relBrief: 'specrule/changes/jvm-probe/.review-brief.md',
      productionFiles: ['src/main/java/com/example/QuotaGuard.java'],
      finishRerunMd: '`specrule finish jvm-probe`'
    });
    expect(guidance.probeRelPath).toBe('specrule/changes/jvm-probe/.probes/SrProbeAdversarialTest.java');
    expect(guidance.nextCmd).toContain('SrProbeAdversarialTest');

    const probeRel = 'specrule/changes/jvm-probe/.probes/SrProbeQuotaTest.java';
    const probeAbs = path.join(dir, ...probeRel.split('/'));
    fs.mkdirSync(path.dirname(probeAbs), { recursive: true });

    // 4. Negative: ASCII Java unicode escape `\u002a` must fail closed with PROBE_INVALID
    fs.writeFileSync(
      probeAbs,
      [
        'package com.example;',
        'import org.junit.jupiter.api.Test;',
        '// \\u002a trick',
        'public class SrProbeQuotaTest { @Test void s1() {} }'
      ].join('\n'),
      'utf8'
    );
    expect(() => detectProbeRunnerCommand(dir, 'jvm-probe', [probeRel], loadConfig(dir))).toThrow(
      /PROBE_INVALID.*unicode/i
    );

    // 5. Negative: repo-wide class collision with existing `QuotaGuardTest` must fail closed with PROBE_INVALID
    fs.writeFileSync(
      probeAbs,
      'package com.example;\nimport org.junit.jupiter.api.Test;\npublic class QuotaGuardTest { @Test void s1() {} }\n',
      'utf8'
    );
    expect(() => detectProbeRunnerCommand(dir, 'jvm-probe', [probeRel], loadConfig(dir))).toThrow(
      /PROBE_INVALID.*collid/i
    );

    // 6. Negative: multi-module pom.xml (<modules>) must fail closed with PROBE_RUNNER_REQUIRED
    fs.writeFileSync(
      probeAbs,
      'package com.example;\nimport org.junit.jupiter.api.Test;\npublic class SrProbeQuotaTest { @Test void s1() {} }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'pom.xml'),
      SINGLE_MODULE_POM.replace('</project>', '  <modules><module>sub</module></modules>\n</project>'),
      'utf8'
    );
    expect(() => detectProbeRunnerCommand(dir, 'jvm-probe', [probeRel], loadConfig(dir))).toThrow(
      /PROBE_RUNNER_REQUIRED/
    );

    // 7. Negative: untrusted `.mvn/extensions.xml` must fail closed with PROBE_RUNNER_REQUIRED
    fs.writeFileSync(path.join(dir, 'pom.xml'), SINGLE_MODULE_POM, 'utf8');
    fs.mkdirSync(path.join(dir, '.mvn'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.mvn', 'extensions.xml'), '<extensions />', 'utf8');
    expect(() => detectProbeRunnerCommand(dir, 'jvm-probe', [probeRel], loadConfig(dir))).toThrow(
      /PROBE_RUNNER_REQUIRED/
    );
  });

  it('[S4] configures Maven/Gradle CI caches in ci.yml & release.yml and wires live 3-OS JVM test suite', () => {
    const ciYml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci.yml'), 'utf8');
    const releaseYml = fs.readFileSync(
      path.join(repoRoot, '.github', 'workflows', 'release.yml'),
      'utf8'
    );
    expect(ciYml).toContain('actions/cache@v4');
    expect(ciYml).toContain('.m2/repository');
    expect(ciYml).toContain('.gradle/caches');
    expect(releaseYml).toContain('actions/cache@v4');
    expect(releaseYml).toContain('.m2/repository');
    expect(releaseYml).toContain('.gradle/caches');

    const jvmLivePath = path.join(repoRoot, 'tests', 'v0100-jvm-live.test.ts');
    expect(fs.existsSync(jvmLivePath)).toBe(true);
    const jvmLiveSrc = fs.readFileSync(jvmLivePath, 'utf8');
    expect(jvmLiveSrc).toContain('detectMavenToolchain');
    expect(jvmLiveSrc).toContain('detectGradleToolchain');
    expect(jvmLiveSrc).toContain('-Dtest=');
    expect(jvmLiveSrc).toContain('--tests');
    expect(jvmLiveSrc).toContain('--no-daemon');
    expect(jvmLiveSrc).toContain('--offline');
  });
});
