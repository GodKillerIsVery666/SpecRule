import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_ADAPTERS } from '../src/adapters/registry.js';

const repoRoot = path.resolve(process.cwd());

describe('documentation & release metadata consistency guard', () => {
  it('keeps SECURITY.md supported version aligned with package.json minor line', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
      scripts: Record<string, string>;
    };
    const [major, minor] = pkg.version.split('.');
    const expectedLine = `${major}.${minor}.x`;
    const securityMd = fs.readFileSync(path.join(repoRoot, 'SECURITY.md'), 'utf8');

    expect(securityMd).toContain(`\`${expectedLine}\``);
    expect(securityMd).toMatch(new RegExp(`\\|\\s*\`${major}\\.${minor}\\.x\`\\s*\\|\\s*Yes\\s*\\|`));
    expect(securityMd).not.toMatch(/\|\s*`0\.1\.x`\s*\|\s*Yes\s*\|/);
    expect(pkg.scripts['lint:size']).toContain('check-file-size.mjs');
    expect(pkg.scripts['test:fast']).toBeTruthy();
    expect(pkg.scripts['test:git']).toBeTruthy();
  });

  it('keeps ARCHITECTURE.md adapter count, CLI subcommand count, and modular guard accurate', () => {
    const archMd = fs.readFileSync(path.join(repoRoot, 'ARCHITECTURE.md'), 'utf8');
    const cliSrc = fs.readFileSync(path.join(repoRoot, 'src', 'cli.ts'), 'utf8');
    const commandCount = (cliSrc.match(/\.command\(/g) ?? []).length;

    const verifiedCount = TOOL_ADAPTERS.filter((t) => t.maturity === 'verified').length;
    const communityCount = TOOL_ADAPTERS.filter((t) => t.maturity === 'community').length;

    expect(archMd).toContain(`${TOOL_ADAPTERS.length}-tool adapter registry`);
    expect(archMd).toContain(`${verifiedCount} verified core + ${communityCount} experimental community`);
    expect(archMd).toContain(`${commandCount} CLI subcommands`);
    expect(archMd).toContain('check-file-size.mjs');
  });

  it('keeps CONTRIBUTING.md, plugin manifests, release workflow, and vitest timeout aligned with CI hygiene', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    const contribMd = fs.readFileSync(path.join(repoRoot, 'CONTRIBUTING.md'), 'utf8');
    const vitestCfg = fs.readFileSync(path.join(repoRoot, 'vitest.config.ts'), 'utf8');
    const claudePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const zcodePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.zcode-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const qoderPlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.qoder-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const marketplace = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')
    ) as { metadata: { version: string }; plugins: Array<{ version: string }> };
    const releaseYml = fs.readFileSync(
      path.join(repoRoot, '.github', 'workflows', 'release.yml'),
      'utf8'
    );
    const ciYml = fs.readFileSync(
      path.join(repoRoot, '.github', 'workflows', 'ci.yml'),
      'utf8'
    );

    expect(contribMd).toContain('npm run lint:size');
    expect(contribMd).toContain('npm run test:fast');
    const timeoutMatch = vitestCfg.match(/testTimeout:\s*(\d+)/);
    expect(timeoutMatch).not.toBeNull();
    expect(Number(timeoutMatch![1])).toBeGreaterThanOrEqual(180000);

    // Plugin manifests must stay version-locked with package.json
    expect(claudePlugin.version).toBe(pkg.version);
    expect(zcodePlugin.version).toBe(pkg.version);
    expect(qoderPlugin.version).toBe(pkg.version);
    expect(marketplace.metadata.version).toBe(pkg.version);
    expect(marketplace.plugins[0]?.version).toBe(pkg.version);

    // CI workflow must guard against macOS arm64 queue starvation via PR-only concurrency and 5-job matrix
    expect(ciYml).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
    expect(ciYml).toMatch(/exclude:\s*\r?\n\s*-\s*os:\s*macos-latest\s*\r?\n\s*node-version:\s*20\b/);

    // Release workflow must require 3-OS cross-platform verification + architecture guards + macOS contention wait + workflow_dispatch
    expect(releaseYml).toMatch(/needs:\s*(?:\[[^\]]*\bverify\b[^\]]*\]|verify\b)/);
    expect(releaseYml).toContain('workflow_dispatch:');
    expect(releaseYml).toContain('wait-for-ci:');
    expect(releaseYml).toContain('concurrency:');
    expect(releaseYml).toContain('ubuntu-latest');
    expect(releaseYml).toContain('macos-latest');
    expect(releaseYml).toContain('windows-latest');
    expect(releaseYml).toContain('npm run lint:size');
    expect(releaseYml).toContain('npm run lint:cycles');
    expect(releaseYml).toContain('Tag/version mismatch');
  });
});
