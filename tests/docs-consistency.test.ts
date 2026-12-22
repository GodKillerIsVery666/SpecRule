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

    expect(archMd).toContain(`${TOOL_ADAPTERS.length}-tool adapter registry`);
    expect(archMd).toContain(`${commandCount} CLI subcommands`);
    expect(archMd).toContain('check-file-size.mjs');
  });

  it('keeps CONTRIBUTING.md and vitest timeout aligned with CI hygiene', () => {
    const contribMd = fs.readFileSync(path.join(repoRoot, 'CONTRIBUTING.md'), 'utf8');
    const vitestCfg = fs.readFileSync(path.join(repoRoot, 'vitest.config.ts'), 'utf8');

    expect(contribMd).toContain('npm run lint:size');
    expect(contribMd).toContain('npm run test:fast');
    const timeoutMatch = vitestCfg.match(/testTimeout:\s*(\d+)/);
    expect(timeoutMatch).not.toBeNull();
    expect(Number(timeoutMatch![1])).toBeGreaterThanOrEqual(180000);
  });
});
