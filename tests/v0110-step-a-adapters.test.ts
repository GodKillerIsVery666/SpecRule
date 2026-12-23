import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectActiveAgentTools } from '../src/adapters/registry.js';

const repoRoot = path.resolve(process.cwd());
const hookPath = path.join(repoRoot, 'hooks', 'pre-tool-guard.mjs');
const cliBin = path.join(repoRoot, 'bin', 'specrule.js');
const sandboxScript = path.join(repoRoot, 'scripts', 'prepare-ide-level2-sandbox.mjs');
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runPreToolGuard(cwd: string, payload: unknown, plain = false) {
  const args = plain ? [hookPath, '--plain'] : [hookPath];
  return spawnSync(process.execPath, args, {
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 15_000
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.11.0 Step A: Qoder, DSH & ZCode deep adapter upgrades and Level-2 sandbox', () => {
  it('[S1] allows DSH/Claude read-only tool calls (read, read_image, str_replace_editor view) while blocking mutating writes and pwsh/bash writes', () => {
    const dir = makeTempDir('sr-v0110-s1-');
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ndefaultMode: full\ntools: [dsh]\nworkflow:\n  guardMode: block\n',
      'utf8'
    );

    // 1. Positive (read-only MUST be allowed even on protected paths)
    const allowedPayloads = [
      { tool_name: 'read', tool_input: { path: 'specrule/.stores/shared/spec.md' } },
      { tool_name: 'read_image', tool_input: { path: 'docs/plans/diagram.png' } },
      { tool_name: 'Read', tool_input: { file_path: 'docs/plans/legacy.md' } },
      {
        tool_name: 'str_replace_editor',
        tool_input: { command: 'view', path: 'docs/plans/legacy.md' }
      },
      {
        tool_name: 'str_replace_editor',
        tool_input: { command: 'view', path: 'specrule/.stores/shared/spec.md' }
      }
    ];
    for (const payload of allowedPayloads) {
      const res = runPreToolGuard(dir, payload);
      expect(res.status, `expected exit 0 for ${JSON.stringify(payload)}`).toBe(0);
      expect(res.stdout).not.toContain('deny');
      const plainRes = runPreToolGuard(dir, payload, true);
      expect(plainRes.status, `expected plain exit 0 for ${JSON.stringify(payload)}`).toBe(0);
    }

    // 2. Negative (mutating writes MUST stay blocked)
    const blockedPayloads = [
      { tool_name: 'write', tool_input: { path: 'docs/plans/new.md' } },
      { tool_name: 'edit', tool_input: { path: 'specrule/.stores/shared/spec.md' } },
      {
        tool_name: 'str_replace_editor',
        tool_input: { command: 'str_replace', path: 'docs/plans/new.md' }
      },
      {
        tool_name: 'str_replace_editor',
        tool_input: { command: 'create', path: 'specrule/.stores/x.md' }
      },
      {
        tool_name: 'pwsh',
        tool_input: { command: 'Set-Content docs/plans/new.md "bad"' }
      },
      // Legacy payload without tool_name stays strictly blocked
      { tool_input: { file_path: 'docs/plans/legacy-payload.md' } }
    ];
    for (const payload of blockedPayloads) {
      const res = runPreToolGuard(dir, payload);
      expect(res.status).toBe(0);
      expect(res.stdout, `expected deny for ${JSON.stringify(payload)}`).toContain('"permissionDecision":"deny"');
      const plainRes = runPreToolGuard(dir, payload, true);
      expect(plainRes.status, `expected plain exit 2 for ${JSON.stringify(payload)}`).toBe(2);
    }
  });

  it('[S2] detects ZCode, Qoder & DSH runtime env vars accurately and keeps default init zero-intrusion (no workspace hook dirs)', () => {
    expect(detectActiveAgentTools({})).toEqual([]);
    expect(detectActiveAgentTools({ ZCODE_SESSION_ID: 'sess-1' })).toEqual(['zcode']);
    expect(detectActiveAgentTools({ ZCODE_PROJECT_DIR: '/repo' })).toEqual(['zcode']);
    expect(detectActiveAgentTools({ QODER_PRODUCT_ID: 'qoder' })).toEqual(['qoder']);
    expect(detectActiveAgentTools({ QODER_PLUGIN_ROOT: '/plugins/specrule' })).toEqual(['qoder']);
    expect(detectActiveAgentTools({ DSH_PLUGIN_ROOT: '/dsh/plugin' })).toEqual(['dsh']);

    const dir = makeTempDir('sr-v0110-s2-');
    execFileSync('git', ['init', '-q'], { cwd: dir });
    const initRes = spawnSync(
      process.execPath,
      [cliBin, 'init', '--tools', 'dsh,zcode,qoder', '--lang', 'zh-CN', '--yes'],
      { cwd: dir, encoding: 'utf8', timeout: 60_000 }
    );
    expect(initRes.status).toBe(0);
    expect(fs.existsSync(path.join(dir, '.dsh', 'skills'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.zcode', 'skills'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.qoder', 'skills'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.qoder', 'rules', 'specrule.md'))).toBe(true);
    // Zero-intrusion invariant: never auto-write workspace `.dsh/hooks` or `.zcode/hooks`
    expect(fs.existsSync(path.join(dir, '.dsh', 'hooks'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.zcode', 'hooks'))).toBe(false);
  });

  it('[S3] ships version-locked authentic root plugin manifests for ZCode and Qoder included in package.json#files', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
      files: string[];
    };
    const zcodeManifestPath = path.join(repoRoot, '.zcode-plugin', 'plugin.json');
    const qoderManifestPath = path.join(repoRoot, '.qoder-plugin', 'plugin.json');

    expect(fs.existsSync(zcodeManifestPath)).toBe(true);
    expect(fs.existsSync(qoderManifestPath)).toBe(true);

    const zcodePlugin = JSON.parse(fs.readFileSync(zcodeManifestPath, 'utf8')) as {
      name: string;
      version: string;
      skills: string;
      description_i18n?: Record<string, string>;
    };
    const qoderPlugin = JSON.parse(fs.readFileSync(qoderManifestPath, 'utf8')) as {
      name: string;
      displayName: string;
      version: string;
      descriptionZh?: string;
      skills: string;
    };

    expect(zcodePlugin.name).toBe('specrule');
    expect(zcodePlugin.version).toBe(pkg.version);
    expect(zcodePlugin.description_i18n?.['zh-CN']).toBeTruthy();
    expect(fs.existsSync(path.join(repoRoot, zcodePlugin.skills))).toBe(true);
    expect(JSON.stringify(zcodePlugin)).not.toContain('CLAUDE_PLUGIN_ROOT');

    expect(qoderPlugin.name).toBe('specrule');
    expect(qoderPlugin.displayName).toBe('SpecRule');
    expect(qoderPlugin.version).toBe(pkg.version);
    expect(qoderPlugin.descriptionZh).toBeTruthy();
    expect(fs.existsSync(path.join(repoRoot, qoderPlugin.skills))).toBe(true);
    expect(JSON.stringify(qoderPlugin)).not.toContain('CLAUDE_PLUGIN_ROOT');

    expect(pkg.files).toContain('.zcode-plugin/');
    expect(pkg.files).toContain('.qoder-plugin/');
  });

  it('[S4] prepares and verifies 60s Level-2 real-device sandboxes for dsh and zcode while catching user-rule tampering', () => {
    for (const [toolId, expectedCustomRule] of [
      ['dsh', 'AGENTS.local.md'],
      ['zcode', '.zcode/user-custom.md']
    ] as const) {
      const targetDir = path.join(makeTempDir(`sr-v0110-l2-${toolId}-`), 'sb');
      const prep = spawnSync(
        process.execPath,
        [sandboxScript, '--tool', toolId, '--dir', targetDir],
        { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 }
      );
      expect(prep.status, `prepare ${toolId}: ${prep.stderr}`).toBe(0);
      const prepJson = JSON.parse(prep.stdout) as { toolId: string; managedFileCount: number };
      expect(prepJson.toolId).toBe(toolId);
      expect(prepJson.managedFileCount).toBeGreaterThanOrEqual(10);

      const verifyOk = spawnSync(
        process.execPath,
        [sandboxScript, '--verify', targetDir],
        { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 }
      );
      expect(verifyOk.status, `verify ${toolId}: ${verifyOk.stderr}`).toBe(0);
      const okJson = JSON.parse(verifyOk.stdout) as {
        checksumsValid: boolean;
        userCustomRuleIntact: boolean;
        doctorExitCode: number;
      };
      expect(okJson.checksumsValid).toBe(true);
      expect(okJson.userCustomRuleIntact).toBe(true);
      expect(okJson.doctorExitCode).toBe(0);

      // Negative: tampering with protected user custom rule fails closed
      fs.appendFileSync(path.join(targetDir, ...expectedCustomRule.split('/')), '\nTAMPERED\n', 'utf8');
      const verifyTampered = spawnSync(
        process.execPath,
        [sandboxScript, '--verify', targetDir],
        { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 }
      );
      expect(verifyTampered.status).not.toBe(0);
      const badJson = JSON.parse(verifyTampered.stdout) as { userCustomRuleIntact: boolean };
      expect(badJson.userCustomRuleIntact).toBe(false);
    }
  });
});
