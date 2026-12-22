import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { diagnoseTrustedBaseRedSpecialization } from '../src/core/red-receipt.js';
import { resolveSystemExecutableOutsideRepo } from '../src/core/red-receipt/driver-specializers.js';

const tempDirs: string[] = [];
const origPath = process.env.PATH;
const origWinPath = process.env.Path;

function makeStubEnv(): { root: string; repoDir: string; binDir: string } {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-v090-ba-')));
  tempDirs.push(root);
  const binDir = path.join(root, 'ext-bin');
  const repoDir = path.join(root, 'repo');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  const ext = process.platform === 'win32' ? '.exe' : '';
  for (const name of ['dotnet', 'mvn', 'gradle', 'ctest', 'pytest', 'go']) {
    fs.writeFileSync(path.join(binDir, `${name}${ext}`), 'stub', { encoding: 'utf8', mode: 0o755 });
  }
  const nextPath = `${binDir}${path.delimiter}${origPath ?? origWinPath ?? ''}`;
  process.env.PATH = nextPath;
  if (process.platform === 'win32') process.env.Path = nextPath;
  return { root, repoDir, binDir };
}

afterEach(() => {
  if (origPath === undefined) delete process.env.PATH;
  else process.env.PATH = origPath;
  if (process.platform === 'win32') {
    if (origWinPath === undefined) delete process.env.Path;
    else process.env.Path = origWinPath;
  }
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.9.0 blind adversarial audit regression tests (5 P1 + 5 P2)', () => {
  it('[S1] blocks dotnet MSBuild slash switches, ctest dash smuggling, Maven/Gradle loose task bypasses, and path-traversal exe names', () => {
    const { repoDir } = makeStubEnv();

    // P1-1: path traversal in bareName
    expect(resolveSystemExecutableOutsideRepo('../repo/evil', repoDir)).toBeNull();
    expect(resolveSystemExecutableOutsideRepo('a/b', repoDir)).toBeNull();

    // P1-2: dotnet slash switches and whitespace-separated smuggled switches
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'dotnet test --filter /p:PreBuildEvent=evil', 'dotnet test').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'dotnet test --filter /settings:evil.runsettings', 'dotnet test').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'dotnet test --filter "Foo /p:PreBuildEvent=evil"', 'dotnet test').matched).toBe(false);

    // P1-3: ctest dash-prefixed dangerous options via -R / --tests-regex
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'ctest -R -S/tmp/evil.cmake', 'ctest').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'ctest --tests-regex=-S', 'ctest').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'ctest -R --test-dir', 'ctest').matched).toBe(false);

    // P1-4: Maven non-test goal / profile & Gradle non-test task bypasses
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'mvn -P test deploy -Dtest=FooTest', 'mvn -P test deploy').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'mvn --version test -Dtest=FooTest', 'mvn --version test').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'gradle :notatest --tests Foo', 'gradle :notatest').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'gradle :deploy_test --tests Foo', 'gradle :deploy_test').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'gradle -p test publish --tests Foo', 'gradle -p test publish').matched).toBe(false);

    // Legitimate Gradle subproject without leading colon + inner-class `$` (P2-1) + Kotlin DSL driver attribution (P2-2)
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'gradle app:test --tests com.acme.Outer$InnerTest', 'gradle app:test').matched).toBe(true);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'mvn test -Dtest=Outer$InnerTest', 'mvn test').matched).toBe(true);
    fs.writeFileSync(path.join(repoDir, 'build.gradle.kts'), '// kotlin dsl\n', 'utf8');
    const ktDiag = diagnoseTrustedBaseRedSpecialization(repoDir, 'gradle test --tests com.acme.KtTest', 'gradle test');
    expect(ktDiag.matched).toBe(true);
    expect(ktDiag.driverId).toBe('kotlin');

    // P2-4: dash-prefixed filter smuggling in Vitest/Pytest/Go
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'pytest -k --rootdir tests/test_a.py', 'pytest').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'go test -run -exec ./...', 'go test ./...').matched).toBe(false);

    // P2-5: trusted ctest base with ^/$ anchors
    expect(diagnoseTrustedBaseRedSpecialization(repoDir, 'ctest -R ^Unit$ -R ^Auth$', 'ctest -R ^Unit$').matched).toBe(true);
  });

  it('[S2] redacts ANSI/C1 escapes and raw shell metacharacters in non-TTY verify JSON & stderr diagnostics', () => {
    const { repoDir, binDir } = makeStubEnv();
    const homeDir = path.join(path.dirname(repoDir), 'home');
    fs.mkdirSync(homeDir, { recursive: true });
    const binPath = path.resolve(process.cwd(), 'bin', 'specrule.js');
    const env = {
      ...process.env,
      HOME: homeDir,
      USERPROFILE: homeDir,
      APPDATA: homeDir,
      LOCALAPPDATA: homeDir,
      PATH: `${binDir}${path.delimiter}${origPath ?? origWinPath ?? ''}`
    };

    // P2-3: C1 control character (\x9b) rejected cleanly without echo
    const c1Diag = diagnoseTrustedBaseRedSpecialization(repoDir, 'dotnet test --bad\x9b31m --filter Foo', 'dotnet test');
    expect(c1Diag.matched).toBe(false);
    expect(c1Diag.reason ?? '').not.toContain('\x9b');

    // P1-5: Non-TTY verify --red never echoes ANSI escapes in Fix or $(whoami) in stderr
    spawnSync('git', ['init'], { cwd: repoDir, encoding: 'utf8' });
    spawnSync(process.execPath, [binPath, 'init', '--yes', '--lang', 'en'], { cwd: repoDir, env, encoding: 'utf8' });
    const cfgPath = path.join(repoDir, 'specrule', 'config.yaml');
    fs.writeFileSync(cfgPath, fs.readFileSync(cfgPath, 'utf8').replace(/testCommand:\s*.*$/m, 'testCommand: "dotnet test"'));
    spawnSync(process.execPath, [binPath, 'new', 'demo', '--mode', 'quick'], { cwd: repoDir, env, encoding: 'utf8' });
    spawnSync(process.execPath, [binPath, 'verify', 'demo', '--red', '--trust'], { cwd: repoDir, env, encoding: 'utf8' });

    const ansiJson = spawnSync(
      process.execPath,
      [binPath, 'verify', 'demo', '--red', '--json', '--test', 'dotnet test --filter \x1b[31mRED\x1b[0m'],
      { cwd: repoDir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const parsed = JSON.parse(ansiJson.stdout || '{}') as { error?: { fix?: string } };
    expect(parsed.error?.fix ?? '').not.toContain('\x1b');

    const shellText = spawnSync(
      process.execPath,
      [binPath, 'verify', 'demo', '--red', '--test', 'dotnet test --filter Foo; $(whoami)'],
      { cwd: repoDir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    expect(shellText.stderr).not.toContain('$(whoami)');
  });
});
