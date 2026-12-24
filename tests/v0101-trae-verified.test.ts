import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_ADAPTERS } from '../src/adapters/registry.js';

const repoRoot = path.resolve(process.cwd());

describe('v0.10.1 Trae CN Level-2 real-device promotion to verified', () => {
  it('[S1] promotes trae to verified (6 verified core + 18 community) while keeping unverified GUI/CLI clients community', () => {
    const verified = TOOL_ADAPTERS.filter((t) => t.maturity === 'verified').map((t) => t.id);
    const community = TOOL_ADAPTERS.filter((t) => t.maturity === 'community').map((t) => t.id);

    expect(TOOL_ADAPTERS.length).toBe(24);
    expect(verified.length + community.length).toBe(TOOL_ADAPTERS.length);
    expect(verified).toContain('trae');
    expect(TOOL_ADAPTERS.find((t) => t.id === 'trae')?.maturity).toBe('verified');

    for (const unverifiedId of ['cursor', 'windsurf', 'cline']) {
      expect(TOOL_ADAPTERS.find((t) => t.id === unverifiedId)?.maturity).toBe('community');
    }
  });

  it('[S2] records Trae CN 3.4.18 Level-2 evidence and syncs release metadata & verified/community docs consistently', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    const plugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const market = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')
    ) as { metadata: { version: string }; plugins: Array<{ version: string }> };

    expect(pkg.version).toMatch(/^0\.(?:10|11|1[2-9]|[2-9]\d)\.\d+$/);
    expect(plugin.version).toBe(pkg.version);
    expect(market.metadata.version).toBe(pkg.version);
    expect(market.plugins[0]?.version).toBe(pkg.version);

    const verifyDoc = fs.readFileSync(
      path.join(repoRoot, 'docs', 'verification', 'adapter-verification-v090.md'),
      'utf8'
    );
    expect(verifyDoc).toContain('Trae CN 3.4.18');
    expect(verifyDoc).toContain('quota-overdraw-redgreen');
    expect(verifyDoc).toMatch(/Level-2/i);

    const changelog = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('## [0.10.1]');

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
