import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { maskCSharpCommentsAndStrings } from '../src/core/probe-runner/csharp-mask.js';
import { parseShellSubcommands } from '../src/core/probe-runner/jvm-cmd-inspect.js';
import { parseEvidenceStatus } from '../src/core/spec-evidence-parser.js';

const repoRoot = path.resolve(process.cwd());
const releaseYmlPath = path.join(repoRoot, '.github', 'workflows', 'release.yml');
const pubDocPath = path.join(repoRoot, 'docs', 'publishing-npm.md');
const sandboxScript = path.join(repoRoot, 'scripts', 'prepare-ide-level2-sandbox.mjs');

describe('v0.10.6 blind adversarial audit', () => {
  it('[S1] docs/publishing-npm.md must disable CI-only provenance for local first publish & release.yml must clear .npmrc authToken in OIDC mode', () => {
    const pubDoc = fs.readFileSync(pubDocPath, 'utf8');
    const relYml = fs.readFileSync(releaseYmlPath, 'utf8');

    expect(pubDoc).toMatch(/npm publish --access public --provenance=false/);
    expect(relYml).toMatch(/--userconfig\s+\/dev\/null|NPM_CONFIG_USERCONFIG=\/dev\/null/);
    expect(relYml).not.toContain('npm@latest');
  });

  it('[S1] release.yml tarball guard must use line-anchored matching, E404-only npm view check, and publish the verified tarball directly', () => {
    const relYml = fs.readFileSync(releaseYmlPath, 'utf8');

    expect(relYml).toMatch(/grep -Fxq/);
    expect(relYml).toMatch(/\^package\/\(tests\|specrule\|\\\.git\|src\)\//);
    expect(relYml).toContain('E404');
    expect(relYml).toMatch(/npm publish "\$\{?TARBALL\}?"/);
  });

  it('[S2] prepare-ide-level2-sandbox.mjs must fail closed when a copilot managed file is tampered after prepare', () => {
    const tmpDir = path.join(os.tmpdir(), `sr-v0106-tamper-${Date.now()}`);
    try {
      const prep = spawnSync(process.execPath, [sandboxScript, '--tool', 'copilot', '--dir', tmpDir], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 60_000
      });
      expect(prep.status).toBe(0);

      fs.appendFileSync(path.join(tmpDir, '.github', 'copilot-instructions.md'), '\n# tamper\n', 'utf8');
      const ver = spawnSync(process.execPath, [sandboxScript, '--verify', tmpDir], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 60_000
      });
      expect(ver.status).not.toBe(0);
      expect(JSON.parse(ver.stdout).checksumsValid).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('[S3] extracted leaf modules must preserve behavior without circular dependencies', () => {
    expect(parseShellSubcommands('mvn -B "test"')[0]).toEqual(['mvn', '-B', 'test']);
    expect(
      maskCSharpCommentsAndStrings('#region /*\nclass A {}\n').includes('class A {}') &&
        parseEvidenceStatus('### Verification Run\n- Spec Validation: FAIL\n').status === 'failed'
    ).toBe(true);
  });
});
