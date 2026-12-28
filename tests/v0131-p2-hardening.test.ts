import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { extractCliErrorMessage } from '../src/core/mcp/cli-error-extract.js';
import { sanitizeErrorText, scrubCommandOutputForMcp } from '../src/core/mcp/security.js';
import { buildEffectiveEntries } from '../src/core/spec-index/store-sync.js';
import { querySpecContext, updateSpecIndex } from '../src/core/spec-index.js';

const CLI_BIN = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  return fs.realpathSync.native(dir);
}

function initRepo(prefix: string): string {
  const dir = makeTempDir(prefix);
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'p2@specrule.local'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'P2 Test'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"p2-test","version":"1.0.0"}\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  execFileSync(process.execPath, [CLI_BIN, 'init', '--yes', '--tools', 'universal'], {
    cwd: dir,
    stdio: 'ignore'
  });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.13.1 P2 Hardening (Symlink Living-Spec Eviction & MCP Error Scrubbing)', () => {
  it('[S1] evicts previously indexed living specs replaced by symlink/junction as well as hidden/traversal keys while keeping sibling valid specs', () => {
    const repo = initRepo('p2-s1-repo');
    const outsideDir = makeTempDir('p2-s1-outside');

    // Seed two valid living specs: `sec-cap` (to be replaced by external junction/symlink) and `good-cap` (stays real)
    const secDir = path.join(repo, 'specrule', 'specs', 'sec-cap');
    const goodDir = path.join(repo, 'specrule', 'specs', 'good-cap');
    fs.mkdirSync(secDir, { recursive: true });
    fs.mkdirSync(goodDir, { recursive: true });
    fs.writeFileSync(
      path.join(secDir, 'spec.md'),
      [
        '# sec-cap Specification',
        '',
        '## Invariants',
        '- Cached secret policy invariant.',
        '<!-- specrule-forbid: /\\beval\\s*\\(/ in packages/** | Ban eval in packages -->',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(goodDir, 'spec.md'),
      '# good-cap Specification\n\n## Invariants\n- Valid sibling invariant.\n',
      'utf8'
    );
    updateSpecIndex(repo, {
      changeId: 'seed-p2',
      capabilities: ['sec-cap', 'good-cap'],
      summary: 'Seed both specs'
    });

    // Sanity: before replacement, `sec-cap` is present in effective entries and matches packages/**
    expect(buildEffectiveEntries(repo).entries.some((e) => e.capability === 'sec-cap')).toBe(true);

    // Replace `specrule/specs/sec-cap` with a directory junction (Win) / symlink (POSIX) pointing outside the repo
    fs.writeFileSync(
      path.join(outsideDir, 'spec.md'),
      '# outside Specification\n\n## Invariants\n- Outside injected invariant.\n',
      'utf8'
    );
    fs.rmSync(secDir, { recursive: true, force: true });
    fs.symlinkSync(outsideDir, secDir, process.platform === 'win32' ? 'junction' : 'dir');

    // Also inject a hidden capability directory + traversal key into spec-index.json
    const hiddenDir = path.join(repo, 'specrule', 'specs', '.hidden-cap');
    fs.mkdirSync(hiddenDir, { recursive: true });
    fs.writeFileSync(path.join(hiddenDir, 'spec.md'), '# hidden\n', 'utf8');

    const indexPath = path.join(repo, 'specrule', 'spec-index.json');
    const rawIndex = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as {
      capabilities: Record<string, unknown>;
    };
    rawIndex.capabilities['.hidden-cap'] = {
      capability: '.hidden-cap',
      specPath: 'specrule/specs/.hidden-cap/spec.md',
      paths: ['packages/alpha/src/index.mjs'],
      dirPrefixes: ['packages/'],
      aliases: [],
      invariants: ['Hidden leaked invariant'],
      keywords: ['alpha'],
      recentDecisions: [],
      updatedAt: new Date().toISOString()
    };
    rawIndex.capabilities['../escape'] = {
      capability: '../escape',
      specPath: 'specrule/specs/../escape/spec.md',
      paths: ['packages/alpha/src/index.mjs'],
      dirPrefixes: ['packages/'],
      aliases: [],
      invariants: ['Traversal leaked invariant'],
      keywords: ['alpha'],
      recentDecisions: [],
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(indexPath, JSON.stringify(rawIndex, null, 2), 'utf8');

    const effective = buildEffectiveEntries(repo);
    const caps = effective.entries.map((e) => e.capability);
    expect(caps).toEqual(['good-cap']);
    expect(caps).not.toContain('sec-cap');
    expect(caps).not.toContain('.hidden-cap');
    expect(caps).not.toContain('../escape');

    const ctx = querySpecContext(repo, ['packages/alpha/src/index.mjs'], { lang: 'en' });
    expect(ctx.matchedSpecs.some((m) => m.capability === 'sec-cap')).toBe(false);
    expect(ctx.renderedText).not.toContain('Cached secret policy invariant');
    expect(ctx.renderedText).not.toContain('Outside injected invariant');
    expect(ctx.renderedText).not.toContain('Hidden leaked invariant');

    // Replacing specrule/specs itself with an external junction must also yield 0 living entries
    const specsRoot = path.join(repo, 'specrule', 'specs');
    fs.rmSync(specsRoot, { recursive: true, force: true });
    fs.symlinkSync(outsideDir, specsRoot, process.platform === 'win32' ? 'junction' : 'dir');
    expect(buildEffectiveEntries(repo).entries).toEqual([]);
  });

  it('[S2] redacts Bearer Base64 padding (= / ==) completely and scrubs/bounds failedCmd.label', () => {
    const raw =
      'Auth failed: Bearer dG9rZW4xMjM0NTY3OA== and Bearer abcdefghijkl= (header "Bearer ZXlKaGJHY2lPaUpJVXpJMU5pSXNJblI1Y0NJNklrcFhWQ0o5==") ok';
    const scrubbed = scrubCommandOutputForMcp(raw);
    expect(scrubbed).not.toContain('dG9rZW4');
    expect(scrubbed).not.toContain('abcdefghijkl');
    expect(scrubbed).not.toContain('==');
    expect(scrubbed).not.toContain('<redacted>=');
    expect(scrubbed).toBe('Auth failed: <redacted> and <redacted> (header "<redacted>") ok');

    const sanitized = sanitizeErrorText('Err: Bearer dG9rZW4xMjM0NTY3OA==\n  at foo (/Users/bob/app.ts:1:1)');
    expect(sanitized).toBe('Err: <redacted>');

    // Malicious failedCmd.label with ANSI, host path, Bearer== secret, newlines, and >64 chars
    const dirtyLabel =
      '\x1b[31mTest\x1b[0m C:\\Users\\alice\\secret Bearer dG9rZW4xMjM0NTY3OA==\n' +
      'EXTRA_LONG_LABEL_'.repeat(6);
    const msg = extractCliErrorMessage(
      {
        allPassed: false,
        commands: [{ label: dirtyLabel, passed: false, exitCode: 1, outputTail: 'AssertionError: boom' }]
      },
      'VERIFY_COMMAND_FAILED',
      '',
      '',
      1
    );
    expect(msg).not.toContain('\x1b[');
    expect(msg).not.toContain('alice');
    expect(msg).not.toContain('dG9rZW4');
    expect(msg).not.toContain('==');
    expect(msg).not.toContain('\n');
    const labelMatch = msg.match(/^VERIFY_COMMAND_FAILED \((.*?), exit 1\):/);
    expect(labelMatch).not.toBeNull();
    expect(Array.from(labelMatch![1]!).length).toBeLessThanOrEqual(64);
    expect(msg).toContain('AssertionError: boom');
  });

  it('[S2] red-team: still redacts Bearer tokens when ANSI reset or trailing text directly abuts =/==/=== padding', () => {
    const ansiJoined = 'Auth: Bearer dG9rZW4xMjM0NTY3OA==\x1b[0mOK and Bearer AAAAAAAAAAAAAAAAAAAA===x and Bearer dG9rZW4xMjM0NTY3OA==foo';
    const out = scrubCommandOutputForMcp(ansiJoined);
    expect(out).not.toContain('dG9rZW4');
    expect(out).not.toContain('AAAAAAAAAAAA');
    expect(out).not.toContain('==');
    expect(out).toBe('Auth: <redacted>OK and <redacted>x and <redacted>foo');
  });
});
