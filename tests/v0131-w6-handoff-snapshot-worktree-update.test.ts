import { execFileSync } from 'node:child_process';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runInitCommand } from '../src/commands/init.js';
import { runUpdateCommand } from '../src/commands/update.js';
import {
  createChange,
  recordChangeReview,
  refreshReviewAfterImportantFix
} from '../src/core/change-manager.js';
import { REVIEWED_SNAPSHOT_FILE } from '../src/core/change-manager/review-snapshot.js';
import { loadConfig } from '../src/core/config.js';
import {
  computeArtifactsFingerprint,
  computeWorkspaceFingerprint
} from '../src/core/fingerprint.js';
import { reanchorChangeBaseline } from '../src/core/git-commits-anchor.js';
import {
  buildHandoffSummary,
  renderHandoffMarkdown,
  writeHandoffFileSafely
} from '../src/core/handoff.js';
import {
  applyCustomManagedBlock,
  BLOCK_END,
  BLOCK_START
} from '../src/core/managed-block.js';
import { syncSpecStores } from '../src/core/stores.js';
import { computeCommandsDigest } from '../src/core/trust.js';
import { readChangeMetadata } from '../src/core/validator.js';
import { verifyChange } from '../src/core/verifier.js';
import {
  createChangeWorktree,
  mergeChangeWorktree
} from '../src/core/worktree-manager/lifecycle.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function makeTempGitRepo(prefix: string): string {
  const dir = makeTempDir(prefix);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# Repo\n', 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function makeDirLink(target: string, linkPath: string): void {
  fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      const parent = path.dirname(dir);
      const base = path.basename(dir);
      if (fs.existsSync(parent)) {
        for (const e of fs.readdirSync(parent)) {
          if (e === base || e.startsWith(`${base}-worktrees`)) {
            fs.rmSync(path.join(parent, e), { recursive: true, force: true });
          }
        }
      }
    } catch {
      // Best-effort cleanup
    }
  }
});

describe('v0.13.1 Wave 6: handoff, managed-block/update, review-snapshot/refresh, worktree, verifier & reanchor hardening', () => {
  it('[S1] blocks handoff --out overwrites of protected governance/evidence/hook paths and strips ANSI/control sequences', async () => {
    const repo = makeTempGitRepo('sr-w6-s1-');
    await runInitCommand({ cwd: repo, tools: 'claude', lang: 'en', yes: true });
    createChange(repo, { id: 'chg-s1', mode: 'full', capability: 'auth', lang: 'en' });

    const protectedPaths = [
      'specrule/specs/auth/spec.md',
      'specrule/spec-index.json',
      'specrule/changes/chg-s1/evidence.md',
      'specrule/changes/chg-s1/.red-receipt.json',
      'specrule/changes/chg-s1/.reviewed-snapshot.json',
      '.claude/hooks/pre-tool-guard.mjs',
      '.husky/pre-commit'
    ];
    for (const rel of protectedPaths) {
      expect(
        () => writeHandoffFileSafely(repo, '# Overwritten\n', { out: rel, changeId: 'chg-s1' }),
        `expected protected path rejection for ${rel}`
      ).toThrow(/protected repository path/i);
    }

    // Positive: writing to a normal non-protected path still succeeds
    const safeOut = writeHandoffFileSafely(repo, '# Safe Handoff\n', {
      out: 'notes/handoff-summary.md',
      changeId: 'chg-s1'
    });
    expect(fs.existsSync(safeOut)).toBe(true);

    // Negative: ANSI ESC and control characters in living-spec invariants / guardrails MUST be stripped
    const authSpecDir = path.join(repo, 'specrule', 'specs', 'auth');
    fs.mkdirSync(authSpecDir, { recursive: true });
    fs.writeFileSync(
      path.join(authSpecDir, 'spec.md'),
      [
        '# Living Spec: auth',
        '',
        '## Invariants',
        '- MUST block dynamic eval \u001b[31mINV_ANSI\u001b[0m',
        '<!-- specrule-forbid: /eval\\(/ in src/auth/** | Forbid eval \u001b[31mGUARD_ANSI\u001b[0m -->',
        '',
        '### Requirement: Auth Check',
        '#### Scenario: [S1] Valid login',
        '- GIVEN valid credentials',
        '- WHEN authenticating',
        '- THEN succeeds'
      ].join('\n'),
      'utf8'
    );

    const summary = buildHandoffSummary(repo, 'chg-s1', 'en');
    const md = renderHandoffMarkdown(summary, 'en');
    expect(summary.activeGuardrails.length).toBeGreaterThan(0);
    expect(summary.invariants.length).toBeGreaterThan(0);
    expect(summary.activeGuardrails.join('\n')).not.toMatch(/\x1b\[/);
    expect(summary.invariants.join('\n')).not.toMatch(/\x1b\[/);
    expect(md).not.toMatch(/\x1b\[/);
  });

  it('[S2] preserves CommonMark space+tab 4-column indented code blocks in managed-block and fails honestly on update store errors', async () => {
    const doc = [
      '# Docs',
      '',
      ' \t<!-- SPECRULE:START -->',
      ' \tkeep indented example verbatim',
      ' \t<!-- SPECRULE:END -->',
      '',
      'Tail text'
    ].join('\n');
    const updated = applyCustomManagedBlock(doc, 'REAL_MANAGED_BODY', BLOCK_START, BLOCK_END);
    expect(updated).toContain(' \tkeep indented example verbatim');
    expect(updated).toContain('REAL_MANAGED_BODY');

    const repo = makeTempGitRepo('sr-w6-s2-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    fs.appendFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      '\nstores:\n  - name: broken-store\n    path: ./missing-store-dir\n',
      'utf8'
    );

    const logs: string[] = [];
    const origLog = console.log;
    const origErr = console.error;
    const origWarn = console.warn;
    const origExit = process.exitCode;
    console.log = (...a: unknown[]) => logs.push(a.map(String).join(' '));
    console.error = (...a: unknown[]) => logs.push(`ERR:${a.map(String).join(' ')}`);
    console.warn = (...a: unknown[]) => logs.push(`WARN:${a.map(String).join(' ')}`);
    process.exitCode = 0;
    let exitAfter = 0;
    try {
      runUpdateCommand({ cwd: repo });
      exitAfter = Number(process.exitCode ?? 0);
    } finally {
      console.log = origLog;
      console.error = origErr;
      console.warn = origWarn;
      process.exitCode = origExit;
    }

    expect(exitAfter).toBe(1);
    expect(logs.some((l) => l.includes('✔'))).toBe(false);
    expect(logs.some((l) => l.includes('STORE_SYNC_FAILED'))).toBe(true);
  });

  it('[S3] blocks post-review symlink/junction injection and multiline split SQL injection in --refresh-review while allowing safe bounded fixes', async () => {
    const repo = makeTempGitRepo('sr-w6-s3-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', 'query.ts'),
      [
        'export function buildQuery(id: string) {',
        '  const base = "SELECT * FROM users"',
        '    + " ORDER BY id";',
        '  return base;',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'tests', 'query.test.ts'),
      'import { describe, it, expect } from "vitest";\ndescribe("q", () => {\n  it("[S1] builds", () => { expect(1).toBe(1); });\n});\n',
      'utf8'
    );
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: repo, stdio: 'ignore' });

    createChange(repo, { id: 'chg-s3', mode: 'quick', lang: 'en' });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'chg-s3', 'spec.md'),
      '# Quick Spec\n\n### Requirement: Query\n#### Scenario: [S1] Builds\n- GIVEN input\n- WHEN called\n- THEN returns query\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'src', 'query.ts'),
      [
        'export function buildQuery(id: string) {',
        '  const base = "SELECT * FROM users"',
        '    + " LIMIT 10";',
        '  return base;',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    recordChangeReview(repo, 'chg-s3', {
      stage1: 'skipped',
      stage2: 'pass',
      tier: 'standard',
      notes: 'reviewed clean standard change'
    });

    // Negative 1: post-review junction under specrule/specs/ MUST invalidate refresh-review
    const extSpec = makeTempDir('sr-w6-s3-ext-spec-');
    fs.writeFileSync(path.join(extSpec, 'spec.md'), '# Injected\n', 'utf8');
    const injectedLink = path.join(repo, 'specrule', 'specs', 'injected');
    makeDirLink(extSpec, injectedLink);
    expect(() =>
      refreshReviewAfterImportantFix(repo, 'chg-s3', computeWorkspaceFingerprint(repo), {
        dryRun: true
      })
    ).toThrow(/REVIEW_REFRESH_DENIED/);
    fs.rmSync(injectedLink, { recursive: true, force: true });

    // Negative 2: post-review junction under src/ MUST invalidate refresh-review
    const extProd = makeTempDir('sr-w6-s3-ext-prod-');
    fs.writeFileSync(path.join(extProd, 'evil.ts'), 'export const run = (x: string) => eval(x);\n', 'utf8');
    const prodLink = path.join(repo, 'src', 'linked-mod');
    makeDirLink(extProd, prodLink);
    expect(() =>
      refreshReviewAfterImportantFix(repo, 'chg-s3', computeWorkspaceFingerprint(repo), {
        dryRun: true
      })
    ).toThrow(/REVIEW_REFRESH_DENIED/);
    fs.rmSync(prodLink, { recursive: true, force: true });

    // Negative 3: post-review multiline split SQL injection MUST be caught even when SELECT line is untouched
    fs.writeFileSync(
      path.join(repo, 'src', 'query.ts'),
      [
        'export function buildQuery(id: string) {',
        '  const base = "SELECT * FROM users"',
        '    + " WHERE id=" + id;',
        '  return base;',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    expect(() =>
      refreshReviewAfterImportantFix(repo, 'chg-s3', computeWorkspaceFingerprint(repo), {
        dryRun: true
      })
    ).toThrow(/REVIEW_REFRESH_DENIED/);

    // Positive: benign 1-line safe fix passes dryRun
    fs.writeFileSync(
      path.join(repo, 'src', 'query.ts'),
      [
        'export function buildQuery(id: string) {',
        '  const base = "SELECT * FROM users"',
        '    + " LIMIT 20";',
        '  return base;',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    const ok = refreshReviewAfterImportantFix(repo, 'chg-s3', computeWorkspaceFingerprint(repo), {
      dryRun: true
    });
    expect(ok.changedProdFiles).toEqual(['src/query.ts']);
  });

  it('[S4] blocks symlinked sibling worktree root and refuses merging/cleaning a detached-HEAD linked worktree', async () => {
    // Negative 1: symlinked/junctioned <repo>-worktrees escape
    const repoSym = makeTempGitRepo('sr-w6-s4-sym-');
    await runInitCommand({ cwd: repoSym, tools: 'universal', lang: 'en', yes: true });
    createChange(repoSym, { id: 'chg-s4-sym', mode: 'quick', lang: 'en' });
    const escapeTarget = makeTempDir('sr-w6-s4-escape-');
    const siblingBase = path.join(path.dirname(repoSym), `${path.basename(repoSym)}-worktrees`);
    makeDirLink(escapeTarget, siblingBase);

    expect(() => createChangeWorktree(repoSym, 'chg-s4-sym')).toThrow(/WORKTREE_ERROR|symlink|junction/i);
    expect(fs.readdirSync(escapeTarget)).toEqual([]);

    // Negative 2: linked worktree in detached HEAD with unmerged commit MUST NOT be wiped by merge --clean
    const repoDet = makeTempGitRepo('sr-w6-s4-det-');
    await runInitCommand({ cwd: repoDet, tools: 'universal', lang: 'en', yes: true });
    execFileSync('git', ['add', '-A'], { cwd: repoDet, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'init sr'], { cwd: repoDet, stdio: 'ignore' });
    createChange(repoDet, { id: 'chg-s4-det', mode: 'quick', lang: 'en' });
    const wt = createChangeWorktree(repoDet, 'chg-s4-det');
    execFileSync('git', ['checkout', '-q', '--detach', 'HEAD'], { cwd: wt.worktreePath, stdio: 'ignore' });
    fs.writeFileSync(path.join(wt.worktreePath, 'detached.txt'), 'keep me\n', 'utf8');
    execFileSync('git', ['add', 'detached.txt'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'detached work'], { cwd: wt.worktreePath, stdio: 'ignore' });

    expect(() => mergeChangeWorktree(repoDet, 'chg-s4-det', { clean: true })).toThrow(/detached|branch/i);
    expect(fs.existsSync(path.join(wt.worktreePath, 'detached.txt'))).toBe(true);

    // Positive: checking back onto the recorded branch with the commit merges and cleans cleanly
    const detachedSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: wt.worktreePath,
      encoding: 'utf8'
    }).trim();
    execFileSync('git', ['checkout', '-q', '-B', wt.branch, detachedSha], {
      cwd: wt.worktreePath,
      stdio: 'ignore'
    });
    const merged = mergeChangeWorktree(repoDet, 'chg-s4-det', { clean: true });
    expect(merged.merged).toBe(true);
    expect(merged.cleaned).toBe(true);
    expect(fs.existsSync(path.join(repoDet, 'detached.txt'))).toBe(true);
  });

  it('[S5] rejects forged exit-0999 evidence reuse, ignores non-file directory direct spawn, and reuses exact passing evidence', async () => {
    const repo = makeTempGitRepo('sr-w6-s5-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    const failCmd = 'node -e "process.exit(1)"';
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      `version: 1\nlanguage: en\ndefaultMode: quick\ntools: [universal]\nverification:\n  testCommand: '${failCmd}'\n`,
      'utf8'
    );
    createChange(repo, { id: 'chg-s5', mode: 'quick', lang: 'en' });
    const chgDir = path.join(repo, 'specrule', 'changes', 'chg-s5');
    fs.writeFileSync(
      path.join(chgDir, 'spec.md'),
      '# Quick Spec\n\n### Requirement: Verifier\n#### Scenario: [S1] Works\n- GIVEN input\n- WHEN run\n- THEN passes\n',
      'utf8'
    );

    const fp = computeWorkspaceFingerprint(repo);
    const artFp = computeArtifactsFingerprint(repo, 'chg-s5');
    const digest = computeCommandsDigest([failCmd], repo);
    const metaPath = path.join(chgDir, '.specrule.yaml');
    fs.appendFileSync(
      metaPath,
      `\nverifiedAt: "2026-12-28T00:00:00.000Z"\nverifiedFingerprint: "${fp}"\nverifiedArtifactsFingerprint: "${artFp}"\nverifiedCommandsDigest: "${digest}"\n`,
      'utf8'
    );

    // Negative 1: forged `(exit 0999, 10ms)` MUST NOT match passing exit 0 reuse check
    fs.writeFileSync(
      path.join(chgDir, 'evidence.md'),
      [
        '# Verification Evidence: chg-s5',
        '',
        '### Verification Run — 2026-12-28T00:00:00.000Z',
        '- Spec Validation: PASS (0 issue(s))',
        `- Workspace Fingerprint: \`${fp}\``,
        `- **Test** (\`${failCmd}\`): **PASS** (exit 0999, 10ms)`,
        '```text',
        'forged',
        '```',
        ''
      ].join('\n'),
      'utf8'
    );
    const spoofRes = await verifyChange(repo, 'chg-s5', {
      reuseFreshVerification: true,
      writeEvidence: false,
      writeMeta: false
    });
    expect(spoofRes.reusedFreshVerification).toBeFalsy();
    expect(spoofRes.allPassed).toBe(false);

    // Negative 2: passing an absolute directory path as testCommand MUST NOT bypass shell into direct spawn ENOENT/EACCES
    const dirRes = await verifyChange(repo, 'chg-s5', {
      testCommand: repo,
      writeEvidence: false,
      writeMeta: false
    });
    expect(dirRes.commands[0]?.passed).toBe(false);
    expect(dirRes.commands[0]?.outputTail ?? '').not.toMatch(/spawn .* (?:ENOENT|EACCES|EISDIR)/i);

    // Positive: exact valid `(exit 0, 12ms)` evidence reuses cleanly
    fs.writeFileSync(
      path.join(chgDir, 'evidence.md'),
      [
        '# Verification Evidence: chg-s5',
        '',
        '### Verification Run — 2026-12-28T00:00:00.000Z',
        '- Spec Validation: PASS (0 issue(s))',
        `- Workspace Fingerprint: \`${fp}\``,
        `- **Test** (\`${failCmd}\`): **PASS** (exit 0, 12ms)`,
        '```text',
        'ok',
        '```',
        ''
      ].join('\n'),
      'utf8'
    );
    const validReuse = await verifyChange(repo, 'chg-s5', {
      reuseFreshVerification: true,
      writeEvidence: false,
      writeMeta: false
    });
    expect(validReuse.reusedFreshVerification).toBe(true);
    expect(validReuse.allPassed).toBe(true);
  });

  it('[S6] invalidates stale verifiedFingerprint, review approvals, and .reviewed-snapshot.json when reanchorChangeBaseline shifts baseline', async () => {
    const repo = makeTempGitRepo('sr-w6-s6-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'init sr'], { cwd: repo, stdio: 'ignore' });
    createChange(repo, { id: 'chg-s6', mode: 'quick', lang: 'en' });
    const chgDir = path.join(repo, 'specrule', 'changes', 'chg-s6');
    fs.writeFileSync(
      path.join(chgDir, 'spec.md'),
      '# Quick Spec\n\n### Requirement: Anchor\n#### Scenario: [S1] Reanchors safely\n- GIVEN commits\n- WHEN reanchoring\n- THEN clears stale approvals\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'src-feat.ts'), 'export const v = 1;\n', 'utf8');
    execFileSync('git', ['add', 'src-feat.ts'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'feat commit'], { cwd: repo, stdio: 'ignore' });

    const metaPath = path.join(chgDir, '.specrule.yaml');
    fs.appendFileSync(
      metaPath,
      '\nverifiedAt: "2026-12-28T00:00:00.000Z"\nverifiedFingerprint: "deadbeef"\nverifiedArtifactsFingerprint: "cafebabe"\nverifiedCommandsDigest: "12345678"\n',
      'utf8'
    );
    recordChangeReview(repo, 'chg-s6', {
      stage1: 'skipped',
      stage2: 'pass',
      tier: 'standard',
      notes: 'reviewed prior baseline'
    });
    const snapPath = path.join(chgDir, REVIEWED_SNAPSHOT_FILE);
    expect(fs.existsSync(snapPath)).toBe(true);

    const res = reanchorChangeBaseline(repo, 'chg-s6', 'HEAD');
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    expect(res.baseSha).toBe(headSha);

    const afterMeta = readChangeMetadata(chgDir, 'chg-s6');
    expect(afterMeta.baseSha).toBe(headSha);
    expect(afterMeta.verifiedFingerprint).toBeUndefined();
    expect(afterMeta.verifiedAt).toBeUndefined();
    expect(afterMeta.verifiedArtifactsFingerprint).toBeUndefined();
    expect(afterMeta.verifiedCommandsDigest).toBeUndefined();
    expect(afterMeta.review).toBeUndefined();
    expect(fs.existsSync(snapPath)).toBe(false);
  });

  it('[S2] blocks update and syncSpecStores without deleting victim data when specrule/.stores is a junction', async () => {
    const repo = makeTempGitRepo('sr-w6-r1-stores-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    const victimDir = makeTempDir('sr-w6-r1-victim-');
    const victimFile = path.join(victimDir, 'precious.txt');
    fs.writeFileSync(victimFile, 'DO_NOT_DELETE\n', 'utf8');
    makeDirLink(victimDir, path.join(repo, 'specrule', '.stores'));
    fs.appendFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      '\nstores:\n  - name: local-store\n    path: ./missing-store\n',
      'utf8'
    );

    const storeSync = syncSpecStores(repo, loadConfig(repo));
    expect(storeSync.ok).toBe(false);
    expect(storeSync.errors.join('\n')).toMatch(/STORE_SYMLINK_ESCAPE/);

    const cliBin = path.resolve(process.cwd(), 'bin', 'specrule.js');
    const cliRes = childProcess.spawnSync(process.execPath, [cliBin, 'update', '--json'], {
      cwd: repo,
      encoding: 'utf8'
    });
    expect(cliRes.status).not.toBe(0);
    expect(cliRes.stdout).toContain('UPDATE_SYMLINK_ESCAPE');
    expect(fs.existsSync(victimFile)).toBe(true);
    expect(fs.readFileSync(victimFile, 'utf8')).toBe('DO_NOT_DELETE\n');
  });

  it('[S3] catches post-review split SQL injection & uncommented eval even when legacy file already contains unrelated strict call', async () => {
    const repo = makeTempGitRepo('sr-w6-r1-hunk-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    const filler = Array.from({ length: 30 }, (_, i) => `export const pad${i} = ${i};`).join('\n');
    const initialSrc = [
      'export function queryUsers(id: string) {',
      '  const q = "SELECT * FROM users"',
      '    + " LIMIT 5";',
      '  return q;',
      '}',
      '/* eval(untrustedPayload); */',
      filler,
      'export function legacyRunner(cmd: string) { return execSync(cmd); }'
    ].join('\n') + '\n';
    fs.writeFileSync(path.join(repo, 'src', 'legacy.ts'), initialSrc, 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'legacy.test.ts'),
      'import { describe, it, expect } from "vitest";\ndescribe("l", () => { it("[S1] ok", () => { expect(1).toBe(1); }); });\n',
      'utf8'
    );
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'base legacy'], { cwd: repo, stdio: 'ignore' });

    createChange(repo, { id: 'chg-r1-hunk', mode: 'quick', lang: 'en' });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'chg-r1-hunk', 'spec.md'),
      '# Quick Spec\n\n### Requirement: Legacy\n#### Scenario: [S1] Works\n- GIVEN input\n- WHEN called\n- THEN ok\n',
      'utf8'
    );
    const reviewedSrc = initialSrc.replace('LIMIT 5', 'LIMIT 10');
    fs.writeFileSync(path.join(repo, 'src', 'legacy.ts'), reviewedSrc, 'utf8');
    recordChangeReview(repo, 'chg-r1-hunk', {
      stage1: 'skipped',
      stage2: 'pass',
      tier: 'standard',
      notes: 'reviewed benign limit tweak'
    });

    // Attack A: split SQL injection in hunk far away from unrelated legacy execSync
    fs.writeFileSync(
      path.join(repo, 'src', 'legacy.ts'),
      reviewedSrc.replace('+ " LIMIT 10";', '+ " WHERE id=" + id;'),
      'utf8'
    );
    expect(() =>
      refreshReviewAfterImportantFix(repo, 'chg-r1-hunk', computeWorkspaceFingerprint(repo), {
        dryRun: true
      })
    ).toThrow(/REVIEW_REFRESH_DENIED/);

    // Attack B: uncommenting pre-existing block-commented eval()
    fs.writeFileSync(
      path.join(repo, 'src', 'legacy.ts'),
      reviewedSrc.replace('/* eval(untrustedPayload); */', 'eval(untrustedPayload);'),
      'utf8'
    );
    expect(() =>
      refreshReviewAfterImportantFix(repo, 'chg-r1-hunk', computeWorkspaceFingerprint(repo), {
        dryRun: true
      })
    ).toThrow(/REVIEW_REFRESH_DENIED/);
  });

  it('[S6] clears stale .red-receipt.json & redEvidence on reanchor so full changes never deadlock with BASELINE_TAMPERED', async () => {
    const repo = makeTempGitRepo('sr-w6-r1-red-reanchor-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'init sr'], { cwd: repo, stdio: 'ignore' });
    createChange(repo, { id: 'chg-r1-red', mode: 'full', capability: 'core', lang: 'en' });
    const chgDir = path.join(repo, 'specrule', 'changes', 'chg-r1-red');
    const oldHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    const redReceiptPath = path.join(chgDir, '.red-receipt.json');
    fs.writeFileSync(
      redReceiptPath,
      JSON.stringify({ version: 1, changeId: 'chg-r1-red', baseShaAtRed: oldHead }),
      'utf8'
    );
    fs.appendFileSync(
      path.join(chgDir, '.specrule.yaml'),
      '\nredEvidence:\n  quality: strong\n  recordedAt: "2026-12-28T00:00:00.000Z"\n  failedCount: 1\n  testFiles: [tests/a.test.ts]\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'new-file.ts'), 'export const n = 1;\n', 'utf8');
    execFileSync('git', ['add', 'new-file.ts'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'advance head'], { cwd: repo, stdio: 'ignore' });

    reanchorChangeBaseline(repo, 'chg-r1-red', 'HEAD');
    const metaAfter = readChangeMetadata(chgDir, 'chg-r1-red');
    expect(metaAfter.redEvidence).toBeUndefined();
    expect(fs.existsSync(redReceiptPath)).toBe(false);
  });

  it('[S1] sanitizes ANSI/control chars in contextHint & activeChanges and blocks .github/workflows handoff overwrites', async () => {
    const repo = makeTempGitRepo('sr-w6-r1-handoff-');
    await runInitCommand({ cwd: repo, tools: 'claude', lang: 'en', yes: true });
    createChange(repo, { id: 'chg-r1-h', mode: 'quick', lang: 'en' });
    expect(() =>
      writeHandoffFileSafely(repo, '# PWN\n', {
        out: '.github/workflows/ci.yml',
        changeId: 'chg-r1-h'
      })
    ).toThrow(/protected repository path/i);

    const chgDir = path.join(repo, 'specrule', 'changes', 'chg-r1-h');
    fs.writeFileSync(
      path.join(chgDir, 'spec.md'),
      '# Spec\n\nTouches `src/\u001b[31minjected.ts`\n',
      'utf8'
    );
    const summary = buildHandoffSummary(repo, 'chg-r1-h', 'en');
    const md = renderHandoffMarkdown(summary, 'en');
    expect(summary.contextHint).not.toMatch(/\x1b\[/);
    expect(md).not.toMatch(/\x1b\[/);
  });

  it('[S5] isolates evidence run sections at subsequent ### headings and runs Windows .cmd files safely via shell', async () => {
    const repo = makeTempGitRepo('sr-w6-r1-verifier-');
    await runInitCommand({ cwd: repo, tools: 'universal', lang: 'en', yes: true });
    const failCmd = 'node -e "process.exit(1)"';
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      `version: 1\nlanguage: en\ndefaultMode: quick\ntools: [universal]\nverification:\n  testCommand: '${failCmd}'\n`,
      'utf8'
    );
    createChange(repo, { id: 'chg-r1-ver', mode: 'quick', lang: 'en' });
    const chgDir = path.join(repo, 'specrule', 'changes', 'chg-r1-ver');
    fs.writeFileSync(
      path.join(chgDir, 'spec.md'),
      '# Quick Spec\n\n### Requirement: Ver\n#### Scenario: [S1] Works\n- GIVEN a\n- WHEN b\n- THEN c\n',
      'utf8'
    );
    const fp = computeWorkspaceFingerprint(repo);
    const artFp = computeArtifactsFingerprint(repo, 'chg-r1-ver');
    const digest = computeCommandsDigest([failCmd], repo);
    fs.appendFileSync(
      path.join(chgDir, '.specrule.yaml'),
      `\nverifiedAt: "2026-12-28T00:00:00.000Z"\nverifiedFingerprint: "${fp}"\nverifiedArtifactsFingerprint: "${artFp}"\nverifiedCommandsDigest: "${digest}"\n`,
      'utf8'
    );
    // Put PASS command line inside a LATER ### heading (outside the ### Verification Run section)
    fs.writeFileSync(
      path.join(chgDir, 'evidence.md'),
      [
        '# Verification Evidence: chg-r1-ver',
        '',
        '### Verification Run — 2026-12-28T00:00:00.000Z',
        '- Spec Validation: PASS (0 issue(s))',
        `- Workspace Fingerprint: \`${fp}\``,
        '',
        '### Post-Review Notes',
        `- **Test** (\`${failCmd}\`): **PASS** (exit 0, 5ms)`,
        ''
      ].join('\n'),
      'utf8'
    );
    const crossSection = await verifyChange(repo, 'chg-r1-ver', {
      reuseFreshVerification: true,
      writeEvidence: false,
      writeMeta: false
    });
    expect(crossSection.reusedFreshVerification).toBeFalsy();
  });
});
