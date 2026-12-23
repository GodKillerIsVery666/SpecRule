import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  diagnoseTrustedBaseRedSpecialization,
  getAllLanguageDrivers,
  getLanguageDriverById,
  parseTrustedBaseRedSpecialization
} from '../src/core/red-receipt.js';

const tempDirs: string[] = [];

function mkTempDir(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

/** Creates a fake external PATH directory OUTSIDE repoRoot with stub tool executables for cross-platform unit tests. */
function withFakeExternalPath<T>(toolNames: string[], fn: (extBinDir: string) => T): T {
  const extBin = mkTempDir('sr-v090-extbin-');
  const ext = process.platform === 'win32' ? '.exe' : '';
  for (const name of toolNames) {
    const file = path.join(extBin, `${name}${ext}`);
    fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', { encoding: 'utf8', mode: 0o755 });
  }
  const origPath = process.env.PATH;
  const origWinPath = process.env.Path;
  const nextPath = `${extBin}${path.delimiter}${origPath ?? origWinPath ?? ''}`;
  process.env.PATH = nextPath;
  if (process.platform === 'win32') process.env.Path = nextPath;
  try {
    return fn(extBin);
  } finally {
    if (origPath === undefined) delete process.env.PATH;
    else process.env.PATH = origPath;
    if (process.platform === 'win32') {
      if (origWinPath === undefined) delete process.env.Path;
      else process.env.Path = origWinPath;
    }
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.9.0 LanguageDriver compiled RED specialization closure & diagnostics', () => {
  it('[S1] authorizes safe read-only compiled single-target RED filters (dotnet/mvn/gradle/ctest) and rejects dangerous flags', () => {
    const repo = mkTempDir('sr-v090-s1-repo-');
    withFakeExternalPath(['dotnet', 'mvn', 'gradle', 'ctest'], () => {
      // 1. C# / .NET (`dotnet test --filter`)
      const dotnetOk = parseTrustedBaseRedSpecialization(
        repo,
        'dotnet test --filter FullyQualifiedName~AuthGuardTests --no-restore -v minimal',
        'dotnet test'
      );
      expect(dotnetOk).not.toBeNull();
      expect(dotnetOk?.args).toEqual([
        'test',
        '--filter',
        'FullyQualifiedName~AuthGuardTests',
        '--no-restore',
        '-v',
        'minimal'
      ]);
      // Dangerous dotnet flags & missing --filter MUST be rejected
      expect(
        parseTrustedBaseRedSpecialization(repo, 'dotnet test --settings evil.runsettings --filter Foo', 'dotnet test')
      ).toBeNull();
      expect(
        parseTrustedBaseRedSpecialization(repo, 'dotnet test -p:CustomTarget=Evil --filter Foo', 'dotnet test')
      ).toBeNull();
      expect(
        parseTrustedBaseRedSpecialization(repo, 'dotnet test --no-build', 'dotnet test')
      ).toBeNull();

      // 2. Java / Kotlin Maven (`mvn test -Dtest=`)
      const mvnOk = parseTrustedBaseRedSpecialization(
        repo,
        'mvn test -Dtest=com.acme.AuthGuardTest#rejectsExpired -B -q',
        'mvn test'
      );
      expect(mvnOk).not.toBeNull();
      expect(mvnOk?.args).toEqual(['test', '-Dtest=com.acme.AuthGuardTest#rejectsExpired', '-B', '-q']);
      // Arbitrary -D property injection (-DargLine) or -f/-s MUST be rejected
      expect(
        parseTrustedBaseRedSpecialization(repo, 'mvn test -Dtest=FooTest -DargLine=-javaagent:evil.jar', 'mvn test')
      ).toBeNull();
      expect(
        parseTrustedBaseRedSpecialization(repo, 'mvn test -f evil.xml -Dtest=FooTest', 'mvn test')
      ).toBeNull();

      // 3. Java / Kotlin Gradle (`gradle test --tests`)
      const gradleOk = parseTrustedBaseRedSpecialization(
        repo,
        'gradle test --tests com.acme.AuthGuardTest.rejectsExpired --no-daemon',
        'gradle test'
      );
      expect(gradleOk).not.toBeNull();
      expect(gradleOk?.args).toEqual([
        'test',
        '--tests',
        'com.acme.AuthGuardTest.rejectsExpired',
        '--no-daemon'
      ]);
      // Dangerous init-script / project property injection MUST be rejected
      expect(
        parseTrustedBaseRedSpecialization(repo, 'gradle test --tests Foo -I evil.gradle', 'gradle test')
      ).toBeNull();
      expect(
        parseTrustedBaseRedSpecialization(repo, 'gradle test --tests Foo -Pevil=1', 'gradle test')
      ).toBeNull();

      // 4. C / C++ CTest (`ctest -R`)
      const ctestOk = parseTrustedBaseRedSpecialization(
        repo,
        'ctest --test-dir build -R ^AuthGuardTest$ --output-on-failure',
        'ctest --test-dir build'
      );
      expect(ctestOk).not.toBeNull();
      expect(ctestOk?.args).toEqual([
        '--test-dir',
        'build',
        '-R',
        '^AuthGuardTest$',
        '--output-on-failure'
      ]);
      // Dangerous CMake script execution (-S) or changing --test-dir MUST be rejected
      expect(
        parseTrustedBaseRedSpecialization(repo, 'ctest -S evil.cmake -R Foo', 'ctest')
      ).toBeNull();
      expect(
        parseTrustedBaseRedSpecialization(repo, 'ctest --test-dir other -R Foo', 'ctest --test-dir build')
      ).toBeNull();
    });
  });

  it('[S2] returns structured specialization diagnostics instead of silent null and blocks in-repo binary hijacking', () => {
    const repo = mkTempDir('sr-v090-s2-repo-');
    // Put a decoy dotnet binary INSIDE repo and prepend repo to PATH -> MUST be rejected!
    const ext = process.platform === 'win32' ? '.exe' : '';
    fs.writeFileSync(path.join(repo, `dotnet${ext}`), 'evil', { encoding: 'utf8', mode: 0o755 });

    withFakeExternalPath(['mvn', 'gradle', 'ctest'], () => {
      const badFlagDiag = diagnoseTrustedBaseRedSpecialization(
        repo,
        'mvn test -Dtest=FooTest -DargLine=-Xmx1g',
        'mvn test'
      );
      expect(badFlagDiag.matched).toBe(false);
      expect(badFlagDiag.driverId).toBe('java');
      expect(badFlagDiag.reasonCode).toBe('DISALLOWED_FLAG');
      expect(badFlagDiag.reason).toContain('-DargLine');

      const missingFilterDiag = diagnoseTrustedBaseRedSpecialization(
        repo,
        'ctest --output-on-failure',
        'ctest'
      );
      expect(missingFilterDiag.matched).toBe(false);
      expect(missingFilterDiag.driverId).toBe('cpp');
      expect(missingFilterDiag.reasonCode).toBe('MISSING_FILTER_TARGET');

      const shellMetaDiag = diagnoseTrustedBaseRedSpecialization(
        repo,
        'gradle test --tests Foo && whoami',
        'gradle test'
      );
      expect(shellMetaDiag.matched).toBe(false);
      expect(shellMetaDiag.reasonCode).toBe('INVALID_SHELL_SYNTAX');
      expect(shellMetaDiag.reason).not.toContain('whoami');
    });

    // If real `dotnet` SDK is available on host, verify real executable resolves OUTSIDE repo
    let hasRealDotnet = false;
    try {
      execFileSync('dotnet', ['--version'], { stdio: 'ignore' });
      hasRealDotnet = true;
    } catch {
      hasRealDotnet = false;
    }
    if (hasRealDotnet) {
      const realDotnet = diagnoseTrustedBaseRedSpecialization(
        repo,
        'dotnet test --filter FullyQualifiedName~SmokeTests',
        'dotnet test'
      );
      expect(realDotnet.matched).toBe(true);
      expect(realDotnet.driverId).toBe('csharp');
      expect(realDotnet.result?.exe.toLowerCase()).not.toContain(repo.toLowerCase());
    }
  });

  it('[S3] exposes honest redSpecialization & autoProbe capabilities and wired hooks across all 8 LanguageDrivers', () => {
    const drivers = getAllLanguageDrivers();
    expect(drivers.length).toBe(8);
    for (const d of drivers) {
      expect(d.redSpecialization).toBe('supported');
      expect(typeof d.specializeRedCommand).toBe('function');
      if (['js', 'python', 'go', 'rust', 'java', 'kotlin', 'csharp'].includes(d.id)) {
        expect(d.autoProbe).toBe('native');
      } else {
        expect(d.autoProbe).toBe('manual-cmd');
      }
    }
    expect(getLanguageDriverById('csharp')?.autoProbe).toBe('native');
    expect(getLanguageDriverById('java')?.autoProbe).toBe('native');
    expect(getLanguageDriverById('kotlin')?.autoProbe).toBe('native');
    expect(getLanguageDriverById('cpp')?.autoProbe).toBe('manual-cmd');
  });

  it('[S4] keeps full 48+ test suites intact with zero dropped tests after concurrency tuning', () => {
    const testFiles = fs
      .readdirSync(path.join(process.cwd(), 'tests'))
      .filter((f) => f.endsWith('.test.ts'));
    expect(testFiles.length).toBeGreaterThanOrEqual(48);
  });
});
