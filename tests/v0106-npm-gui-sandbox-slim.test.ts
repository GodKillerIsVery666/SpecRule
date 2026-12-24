import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getToolById } from '../src/adapters/registry.js';
import {
  extractCSharpProbeTestClasses,
  maskCSharpCommentsAndStrings
} from '../src/core/probe-runner/csharp-lexer.js';
import {
  inspectConfiguredJvmCommand,
  parseShellSubcommands
} from '../src/core/probe-runner/jvm-probe.js';
import {
  hasTwoStageReviewMarkers,
  parseEvidenceStatus,
  parseTasks
} from '../src/core/spec-parser.js';
import { computeDiffToTestAudit } from '../src/core/traceability/diff-audit.js';
import {
  countTestCases,
  detectCountLang,
  stripCommentsAndStringBodies
} from '../src/core/traceability/test-counter.js';

const repoRoot = path.resolve(process.cwd());
const sandboxScript = path.join(repoRoot, 'scripts', 'prepare-ide-level2-sandbox.mjs');
const tempDirs: string[] = [];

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

describe('v0.10.6 npm OIDC publishing readiness, GUI 60s sandbox expansion & zero soft-warning modularization', () => {
  it('[S1] configures npm publishConfig, OIDC/NPM_TOKEN dual-path release workflow with tarball content guard, and docs/publishing-npm.md', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      name: string;
      version: string;
      publishConfig?: { access?: string; provenance?: boolean };
    };
    expect(pkg.name).toBe('specrule');
    expect(pkg.publishConfig).toEqual({ access: 'public', provenance: true });

    const releaseYml = fs.readFileSync(
      path.join(repoRoot, '.github', 'workflows', 'release.yml'),
      'utf8'
    );
    expect(releaseYml).toContain('NPM_OIDC_ENABLED');
    expect(releaseYml).toContain('--provenance');
    expect(releaseYml).toMatch(/tar\s+-tzf/);
    expect(releaseYml).toContain('package/bin/specrule.js');
    expect(releaseYml).toContain('package/tests/');

    const guidePath = path.join(repoRoot, 'docs', 'publishing-npm.md');
    expect(fs.existsSync(guidePath), 'docs/publishing-npm.md must exist').toBe(true);
    const guide = fs.readFileSync(guidePath, 'utf8');
    expect(guide).toMatch(/Trusted Publisher|OIDC/i);
    expect(guide).toContain('NPM_OIDC_ENABLED');
    expect(guide).toContain('specrule');

    // Post-v0.11.3 live npm launch: README.md now legitimately promotes `npm install -g specrule` while keeping GitHub Release tarball fallback
    const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    expect(readme).toMatch(/npm install -g specrule(?:\s|$)/);
    expect(readme).toContain('releases/latest/download/specrule.tgz');
  });

  it('[S2] supports copilot, qoder, and lingma in prepare-ide-level2-sandbox.mjs while preserving user rules and rejecting unknown tools', () => {
    for (const toolId of ['copilot', 'qoder', 'lingma'] as const) {
      const targetDir = path.join(
        os.tmpdir(),
        `sr-v0106-sb-${toolId}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
      );
      tempDirs.push(targetDir);

      const prep = spawnSync(
        process.execPath,
        [sandboxScript, '--tool', toolId, '--dir', targetDir],
        { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 }
      );
      expect(prep.status, `prepare failed for ${toolId}: ${prep.stderr}`).toBe(0);
      const prepJson = JSON.parse(prep.stdout) as { toolId: string; managedFileCount: number };
      expect(prepJson.toolId).toBe(toolId);
      expect(prepJson.managedFileCount).toBeGreaterThan(0);

      const ver = spawnSync(
        process.execPath,
        [sandboxScript, '--verify', targetDir],
        { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 }
      );
      expect(ver.status, `verify failed for ${toolId}: ${ver.stderr}`).toBe(0);
      const verJson = JSON.parse(ver.stdout) as {
        checksumsValid: boolean;
        userCustomRuleIntact: boolean;
        doctorExitCode: number;
      };
      expect(verJson.checksumsValid).toBe(true);
      expect(verJson.userCustomRuleIntact).toBe(true);
      expect(verJson.doctorExitCode).toBe(0);

      // Honesty guard: unverified GUI adapters MUST remain community until real-device Level-2 proof
      // (qoder completed Level-2 verification on Qoder 0.6.11 in v0.11.0; copilot on GitHub Copilot Desktop 1.8.0 in v0.12.1)
      expect(getToolById(toolId)?.maturity).toBe(
        toolId === 'qoder' || toolId === 'copilot' ? 'verified' : 'community'
      );
    }

    // Negative check: unknown tool ID fails closed with non-zero exit
    const bad = spawnSync(
      process.execPath,
      [sandboxScript, '--tool', 'nonexistent-ide'],
      { cwd: repoRoot, encoding: 'utf8', timeout: 30_000 }
    );
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toMatch(/Unsupported --tool/i);
  });

  it('[S3] achieves zero >=700-line soft warnings across 100% of src/ with zero cycles, preserved facade exports, and synced v0.10.6 metadata', () => {
    const sizeRes = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'check-file-size.mjs')], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 30_000
    });
    expect(sizeRes.status).toBe(0);
    expect(sizeRes.stdout).not.toMatch(/Soft budget notice/i);

    const cycleRes = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'check-cycles.mjs')], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 30_000
    });
    expect(cycleRes.status).toBe(0);
    expect(cycleRes.stdout).toContain('0 cycles, 0 case mismatches');

    // Backward-compatible re-exports on all 5 slimmed modules stay functional
    expect(typeof maskCSharpCommentsAndStrings).toBe('function');
    expect(typeof extractCSharpProbeTestClasses).toBe('function');
    expect(parseShellSubcommands('mvn -B test')[0]).toEqual(['mvn', '-B', 'test']);
    expect(inspectConfiguredJvmCommand('mvn -B test').isMavenTest).toBe(true);
    expect(parseTasks('- [x] done\n- [ ] todo\n').completed).toBe(1);
    expect(typeof parseEvidenceStatus).toBe('function');
    expect(typeof hasTwoStageReviewMarkers).toBe('function');
    expect(typeof computeDiffToTestAudit).toBe('function');
    expect(detectCountLang('a.ts')).toBe('js');
    expect(typeof stripCommentsAndStringBodies).toBe('function');
    expect(countTestCases("it('ok', () => expect(1).toBe(1));", 'a.test.ts')).toBe(1);

    // Synced v0.10.6 version metadata & CHANGELOG
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as { version: string };
    const plugin = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')) as { version: string };
    const market = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')) as {
      metadata: { version: string };
      plugins: Array<{ version: string }>;
    };
    expect(pkg.version).toMatch(/^0\.(?:10\.(?:[6-9]|\d{2,})|(?:1[1-9]|[2-9]\d)\.\d+)$/);
    expect(plugin.version).toBe(pkg.version);
    expect(market.metadata.version).toBe(pkg.version);
    expect(market.plugins[0]?.version).toBe(pkg.version);
    expect(fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8')).toContain('## [0.10.6]');
  });
});
