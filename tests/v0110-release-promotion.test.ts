import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_ADAPTERS } from '../src/adapters/registry.js';

const repoRoot = path.resolve(process.cwd());

describe('v0.11.0 Qoder, DSH & ZCode Level-2 real-device promotion & release sync', () => {
  it('[S1] promotes dsh, zcode, and qoder to verified (9 verified + 15 community) while keeping unverified clients community', () => {
    const verified = TOOL_ADAPTERS.filter((t) => t.maturity === 'verified').map((t) => t.id);
    const community = TOOL_ADAPTERS.filter((t) => t.maturity === 'community').map((t) => t.id);

    expect(TOOL_ADAPTERS).toHaveLength(24);
    expect(verified.length + community.length).toBe(TOOL_ADAPTERS.length);

    for (const promotedId of ['dsh', 'zcode', 'qoder']) {
      expect(TOOL_ADAPTERS.find((t) => t.id === promotedId)?.maturity).toBe('verified');
    }
    for (const unverifiedId of ['cursor', 'windsurf', 'lingma']) {
      expect(TOOL_ADAPTERS.find((t) => t.id === unverifiedId)?.maturity).toBe('community');
    }
  });

  it('[S2] records Qoder/DSH/ZCode Level-2 evidence and locks v0.11.0 version manifests, SECURITY.md & 9/15 bilingual docs', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    const claudePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const market = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')
    ) as { metadata: { version: string }; plugins: Array<{ version: string }> };
    const zcodePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.zcode-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const qoderPlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.qoder-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };

    expect(pkg.version).toMatch(/^0\.(?:1[1-9]|[2-9]\d)\.\d+$/);
    expect(claudePlugin.version).toBe(pkg.version);
    expect(market.metadata.version).toBe(pkg.version);
    expect(market.plugins[0]?.version).toBe(pkg.version);
    expect(zcodePlugin.version).toBe(pkg.version);
    expect(qoderPlugin.version).toBe(pkg.version);

    const securityMd = fs.readFileSync(path.join(repoRoot, 'SECURITY.md'), 'utf8');
    const [maj, min] = pkg.version.split('.');
    expect(securityMd).toContain(`| \`${maj}.${min}.x\` | Yes |`);

    const verifyDoc = fs.readFileSync(
      path.join(repoRoot, 'docs', 'verification', 'adapter-verification-v090.md'),
      'utf8'
    );
    expect(verifyDoc).toContain('Qoder');
    expect(verifyDoc).toContain('DeepSeek Harness (DSH)');
    expect(verifyDoc).toContain('ZCode');
    expect(verifyDoc).toContain('quota-overdraft-guard');
    expect(verifyDoc).toContain('9ba544f0bd791ba8');
    expect(verifyDoc).toContain('7806c1326c0aad2b');
    expect(verifyDoc).toContain('acae878973125a6c');

    const changelog = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('## [0.11.0]');

    const verifiedCount = TOOL_ADAPTERS.filter((t) => t.maturity === 'verified').length;
    const communityCount = TOOL_ADAPTERS.filter((t) => t.maturity === 'community').length;
    const archMd = fs.readFileSync(path.join(repoRoot, 'ARCHITECTURE.md'), 'utf8');
    expect(archMd).toContain(`${verifiedCount} verified core + ${communityCount} experimental community`);

    const readmeZh = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const readmeEn = fs.readFileSync(path.join(repoRoot, 'README_en.md'), 'utf8');
    expect(readmeZh).toContain(`${verifiedCount} 个真机实测`);
    expect(readmeZh).toContain(`${communityCount} 个实验性社区`);
    expect(readmeEn).toContain(`${verifiedCount} Verified Core + ${communityCount} Experimental Community`);
  });
});
