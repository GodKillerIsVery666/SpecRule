import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TOOL_ADAPTERS } from '../src/adapters/registry.js';
import { renderLanguageProtocol } from '../src/core/protocol.js';
import { executeSpecSplit, generateSpecSplitPlan } from '../src/core/spec-split.js';
import { loadSpecIndex } from '../src/core/spec-index.js';

const repoRoot = path.resolve(process.cwd());
const tmpDirs: string[] = [];

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.12.1 GitHub Copilot Level-2 promotion, CRLF-safe sandbox verification & thinking language guidance', () => {
  it('[S1] promotes copilot to verified (10 verified + 14 community), records Section 1F evidence, and syncs 0.12.1 docs/manifests', () => {
    const verified = TOOL_ADAPTERS.filter((t) => t.maturity === 'verified').map((t) => t.id);
    const community = TOOL_ADAPTERS.filter((t) => t.maturity === 'community').map((t) => t.id);

    expect(TOOL_ADAPTERS).toHaveLength(24);
    expect(verified.length + community.length).toBe(TOOL_ADAPTERS.length);
    expect(TOOL_ADAPTERS.find((t) => t.id === 'copilot')?.maturity).toBe('verified');
    for (const unverifiedId of ['cursor', 'windsurf', 'lingma']) {
      expect(TOOL_ADAPTERS.find((t) => t.id === unverifiedId)?.maturity).toBe('community');
    }

    const verifyDoc = fs.readFileSync(
      path.join(repoRoot, 'docs', 'verification', 'adapter-verification-v090.md'),
      'utf8'
    );
    expect(verifyDoc).toContain('GitHub Copilot');
    expect(verifyDoc).toContain('1.8.0');
    expect(verifyDoc).toContain('0770b444dcb2df43');
    expect(verifyDoc).toContain('73995d6b57fa63b0');

    const archMd = fs.readFileSync(path.join(repoRoot, 'ARCHITECTURE.md'), 'utf8');
    const readmeZh = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const readmeEn = fs.readFileSync(path.join(repoRoot, 'README_en.md'), 'utf8');
    expect(archMd).toContain(`${verified.length} verified core + ${community.length} experimental community`);
    expect(readmeZh).toContain(`${verified.length} 个真机实测`);
    expect(readmeZh).toContain(`${community.length} 个实验性社区`);
    expect(readmeEn).toContain(`${verified.length} Verified Core + ${community.length} Experimental Community`);

    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as { version: string };
    const claudePlugin = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')) as { version: string };
    const zcodePlugin = JSON.parse(fs.readFileSync(path.join(repoRoot, '.zcode-plugin', 'plugin.json'), 'utf8')) as { version: string };
    const qoderPlugin = JSON.parse(fs.readFileSync(path.join(repoRoot, '.qoder-plugin', 'plugin.json'), 'utf8')) as { version: string };
    expect(pkg.version).toMatch(/^0\.(?:12\.(?:[1-9]|\d{2,})|(?:1[3-9]|[2-9]\d)\.\d+)$/);
    expect(claudePlugin.version).toBe(pkg.version);
    expect(zcodePlugin.version).toBe(pkg.version);
    expect(qoderPlugin.version).toBe(pkg.version);
  });

  it('[S2] accepts LF->CRLF line-ending conversions in prepare-ide-level2-sandbox.mjs --verify while rejecting real tampering, and covers thinking summaries in zh-CN protocol', () => {
    const zhProtocol = renderLanguageProtocol('zh-CN');
    expect(zhProtocol).toMatch(/thinking|reasoning/i);
    expect(renderLanguageProtocol('auto')).toMatch(/thinking|reasoning/i);

    const sandboxDir = path.join(os.tmpdir(), `sr-v0121-crlf-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    tmpDirs.push(sandboxDir);
    const script = path.join(repoRoot, 'scripts', 'prepare-ide-level2-sandbox.mjs');

    const prep = spawnSync(process.execPath, [script, '--tool', 'copilot', '--dir', sandboxDir], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    expect(prep.status).toBe(0);

    // Simulate Windows Git worktree checkout converting LF -> CRLF across managed & custom rule files
    const instrAbs = path.join(sandboxDir, '.github', 'copilot-instructions.md');
    const customAbs = path.join(sandboxDir, '.github', 'instructions', 'user-custom.instructions.md');
    fs.writeFileSync(instrAbs, fs.readFileSync(instrAbs, 'utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
    fs.writeFileSync(customAbs, fs.readFileSync(customAbs, 'utf8').replace(/\r?\n/g, '\r\n'), 'utf8');

    const verifyCrlf = spawnSync(process.execPath, [script, '--verify', sandboxDir], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    expect(verifyCrlf.status).toBe(0);
    const crlfJson = JSON.parse(verifyCrlf.stdout) as {
      checksumsValid: boolean;
      userCustomRuleIntact: boolean;
    };
    expect(crlfJson.checksumsValid).toBe(true);
    expect(crlfJson.userCustomRuleIntact).toBe(true);

    // Negative control: modifying 1 content character MUST still fail closed!
    fs.appendFileSync(instrAbs, 'tampered\r\n', 'utf8');
    const verifyTampered = spawnSync(process.execPath, [script, '--verify', sandboxDir], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    expect(verifyTampered.status).not.toBe(0);
    const tamperedJson = JSON.parse(verifyTampered.stdout) as { checksumsValid: boolean };
    expect(tamperedJson.checksumsValid).toBe(false);
  });

  it('[S2] recalibrates legacy counterVersion: 1 contract baselines on split while keeping counterVersion: 2 strictly monotonic', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-v0121-v1cal-'));
    tmpDirs.push(dir);
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'umbrella'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tests', 'legacy-v1.test.ts'),
      "import { it, expect } from 'vitest';\nit('real case 1', () => { const fixture = \"test('fake1', () => {}); test('fake2', () => {});\"; expect(fixture).toBeTruthy(); });\nit('real case 2', () => { expect(1).toBe(1); });\n",
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'modern-v2.test.ts'),
      "import { it, expect } from 'vitest';\nit('case 1', () => { expect(1).toBe(1); });\n",
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'umbrella', 'spec.md'),
      '# Specification: umbrella\n\n## Requirements\n\n### Requirement: Keep\nKeep.\n#### Scenario [S1]: k\n- **WHEN** k\n- **THEN** ok\n\n### Requirement: Move\nMove.\n#### Scenario [S1]: m\n- **WHEN** m\n- **THEN** ok\n\n### Invariant: inv\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'spec-index.json'),
      JSON.stringify({
        version: 1,
        updatedAt: '2026-12-24T00:00:00Z',
        capabilities: {
          umbrella: {
            capability: 'umbrella',
            specPath: 'specrule/specs/umbrella/spec.md',
            paths: [],
            dirPrefixes: [],
            aliases: [],
            invariants: ['inv'],
            keywords: ['umbrella'],
            contractTests: [
              { file: 'tests/legacy-v1.test.ts', baselineTestCount: 15, counterVersion: 1 },
              { file: 'tests/modern-v2.test.ts', baselineTestCount: 4, counterVersion: 2 }
            ],
            recentDecisions: [],
            updatedAt: '2026-12-24T00:00:00Z'
          }
        }
      }),
      'utf8'
    );

    const planned = generateSpecSplitPlan(dir, 'umbrella');
    executeSpecSplit(dir, 'umbrella', {
      planVersion: 1,
      source: 'umbrella',
      sourceDigest: planned.plan.sourceDigest,
      targets: [
        { capability: 'umbrella', requirements: ['Keep'], invariants: ['### Invariant: inv'], contractTests: ['tests/modern-v2.test.ts'] },
        { capability: 'sub', requirements: ['Move'], invariants: [], contractTests: ['tests/legacy-v1.test.ts'] }
      ]
    });

    const idx = loadSpecIndex(dir);
    // Legacy v1 (15 -> real 2) recalibrated cleanly to v2 count 2; modern v2 (4 > disk 1) stays strictly monotonic at 4!
    expect(idx.capabilities['sub']?.contractTests).toEqual([
      { file: 'tests/legacy-v1.test.ts', baselineTestCount: 2, counterVersion: 2 }
    ]);
    expect(idx.capabilities['umbrella']?.contractTests).toEqual([
      { file: 'tests/modern-v2.test.ts', baselineTestCount: 4, counterVersion: 2 }
    ]);
  });
});
