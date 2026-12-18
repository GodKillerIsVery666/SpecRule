import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProgram } from '../src/cli.js';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import { getPackageRoot } from '../src/core/paths.js';

const tmpDirs: string[] = [];
const pkgRoot = getPackageRoot();
const cliBin = path.join(pkgRoot, 'bin', 'specrule.js');

function runBin(
  args: string[],
  cwd: string
): { status: number; stdout: string; stderr: string; combined: string } {
  const res = spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' }
  });
  const stdout = res.stdout ?? '';
  const stderr = res.stderr ?? '';
  return {
    status: res.status ?? 1,
    stdout,
    stderr,
    combined: `${stdout}\n${stderr}`
  };
}

function makeTmpDir(prefix = 'specrule-v060-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

function initGitRepo(files: Record<string, string> = { 'README.md': '# demo\n' }): string {
  const parent = makeTmpDir('specrule-v060-sandbox-');
  const repo = path.join(parent, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: repo, stdio: 'ignore' });
  writeFiles(repo, files);
  execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });
  return repo;
}

function gitStatusPorcelain(dir: string): string {
  return execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).trim();
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup on Windows worktree locks
    }
  }
});

describe('v0.6.0: Worktree Write-Set Orchestration & Read-Only Shared Spec Stores', () => {
  it('[W1] detects overlapping --touch globs across changes and [files:] slices inside tasks.md', () => {
    const repo = initGitRepo();
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);

    const a = runBin(['new', 'chg-a', '--mode', 'full', '-c', 'auth', '--touch', 'src/auth/**'], repo);
    expect(a.status).toBe(0);
    expect(fs.readFileSync(path.join(repo, 'specrule', 'changes', 'chg-a', '.specrule.yaml'), 'utf8')).toContain(
      'src/auth/**'
    );

    // Non-overlapping change passes cleanly
    const b = runBin(['new', 'chg-b', '--mode', 'full', '--no-tasks', '-c', 'billing', '--touch', 'src/billing/**'], repo);
    expect(b.status).toBe(0);

    // Overlapping change fails closed with WORKTREE_WRITE_SET_CONFLICT
    const c = runBin(['new', 'chg-c', '--mode', 'full', '--no-tasks', '-c', 'jwt', '--touch', 'src/auth/jwt.ts'], repo);
    expect(c.status).not.toBe(0);
    expect(c.combined).toContain('WORKTREE_WRITE_SET_CONFLICT');

    // Overlapping [files: ...] parallel slices inside tasks.md are flagged by worktree status
    writeFiles(repo, {
      'specrule/changes/chg-a/tasks.md': [
        '# Tasks',
        '- [ ] Slice 1 [files: src/auth/jwt.ts]',
        '- [ ] Slice 2 [files: src/auth/**]'
      ].join('\n') + '\n'
    });
    const st = runBin(['worktree', 'status', 'chg-a', '--json'], repo);
    expect(st.status).toBe(0);
    const parsed = JSON.parse(st.stdout) as { sliceConflicts: Array<{ fileA: string; fileB: string }> };
    expect(parsed.sliceConflicts.length).toBeGreaterThan(0);
  });

  it('[W2] creates an isolated git worktree recorded in .specrule.yaml and rejects unsafe traversal slice names', () => {
    const repo = initGitRepo();
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    expect(runBin(['new', 'feat-wt', '--mode', 'full', '--no-tasks', '-c', 'core'], repo).status).toBe(0);

    // Negative: path traversal slice rejected
    const bad = runBin(['worktree', 'create', 'feat-wt', '--slice', '../evil'], repo);
    expect(bad.status).not.toBe(0);

    // Positive: isolated sibling worktree created
    const created = runBin(['worktree', 'create', 'feat-wt', '--json'], repo);
    expect(created.status).toBe(0);
    const info = JSON.parse(created.stdout) as { worktreePath: string; branch: string };
    expect(info.branch).toBe('specrule/feat-wt');
    expect(fs.existsSync(info.worktreePath)).toBe(true);
    const meta = fs.readFileSync(path.join(repo, 'specrule', 'changes', 'feat-wt', '.specrule.yaml'), 'utf8');
    expect(meta).toContain('specrule/feat-wt');

    // Clean up worktree before temp dir deletion
    expect(runBin(['worktree', 'remove', 'feat-wt', '--force'], repo).status).toBe(0);
  });

  it('[W3] lists worktrees and reports dirty status plus out-of-bounds files violating touchGlobs', () => {
    const repo = initGitRepo();
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    expect(
      runBin(['new', 'feat-bounds', '--mode', 'full', '--no-tasks', '-c', 'billing', '--touch', 'src/billing/**'], repo).status
    ).toBe(0);

    const created = JSON.parse(runBin(['worktree', 'create', 'feat-bounds', '--json'], repo).stdout) as {
      worktreePath: string;
    };
    writeFiles(created.worktreePath, {
      'src/billing/calc.ts': 'export const tax = 1;\n',
      'src/auth/login.ts': 'export const leaked = true;\n'
    });

    const listRes = runBin(['worktree', 'list', '--json'], repo);
    expect(listRes.status).toBe(0);
    const listJson = JSON.parse(listRes.stdout) as { worktrees: Array<{ branch?: string }> };
    expect(listJson.worktrees.some((w) => w.branch === 'specrule/feat-bounds')).toBe(true);

    const statusRes = runBin(['worktree', 'status', 'feat-bounds', '--json'], repo);
    expect(statusRes.status).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout) as {
      dirty: boolean;
      outOfBoundsFiles: string[];
    };
    expect(statusJson.dirty).toBe(true);
    expect(statusJson.outOfBoundsFiles).toContain('src/auth/login.ts');
    expect(statusJson.outOfBoundsFiles).not.toContain('src/billing/calc.ts');

    expect(runBin(['worktree', 'remove', 'feat-bounds', '--force'], repo).status).toBe(0);
  });

  it('[W4] merges clean committed worktree branches, rejects dirty worktrees, and aborts merge conflicts cleanly', () => {
    const repo = initGitRepo({ 'README.md': 'line-1\n' });
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'add specrule'], { cwd: repo, stdio: 'ignore' });

    // 1. Clean merge + --clean
    expect(runBin(['new', 'feat-merge', '--mode', 'full', '--no-tasks', '-c', 'billing'], repo).status).toBe(0);
    const wt1 = JSON.parse(runBin(['worktree', 'create', 'feat-merge', '--json'], repo).stdout) as {
      worktreePath: string;
    };
    writeFiles(wt1.worktreePath, { 'src/billing/ok.ts': 'export const ok = true;\n' });
    // Dirty merge must fail first
    expect(runBin(['worktree', 'merge', 'feat-merge'], repo).status).not.toBe(0);

    execFileSync('git', ['add', '-A'], { cwd: wt1.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat billing ok'], { cwd: wt1.worktreePath, stdio: 'ignore' });

    const mergeOk = runBin(['worktree', 'merge', 'feat-merge', '--clean', '--json'], repo);
    expect(mergeOk.status).toBe(0);
    expect(fs.existsSync(path.join(repo, 'src', 'billing', 'ok.ts'))).toBe(true);
    expect(fs.existsSync(wt1.worktreePath)).toBe(false);

    // 2. Merge conflict must abort cleanly leaving main tree uncorrupted
    expect(runBin(['new', 'feat-conflict', '--mode', 'full', '--no-tasks', '-c', 'core'], repo).status).toBe(0);
    const wt2 = JSON.parse(runBin(['worktree', 'create', 'feat-conflict', '--json'], repo).stdout) as {
      worktreePath: string;
    };
    fs.writeFileSync(path.join(wt2.worktreePath, 'README.md'), 'worktree-change\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: wt2.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'wt edit'], { cwd: wt2.worktreePath, stdio: 'ignore' });

    fs.writeFileSync(path.join(repo, 'README.md'), 'main-change\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'main edit'], { cwd: repo, stdio: 'ignore' });

    const mergeConflict = runBin(['worktree', 'merge', 'feat-conflict'], repo);
    expect(mergeConflict.status).not.toBe(0);
    expect(gitStatusPorcelain(repo)).not.toContain('UU');
    expect(fs.readFileSync(path.join(repo, 'README.md'), 'utf8')).toBe('main-change\n');

    expect(runBin(['worktree', 'remove', 'feat-conflict', '--force'], repo).status).toBe(0);
  });

  it('[W5] refuses removing a dirty worktree without --force and never creates a root .specrule/ directory', () => {
    const repo = initGitRepo();
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    expect(runBin(['new', 'feat-rm', '--mode', 'full', '--no-tasks', '-c', 'core'], repo).status).toBe(0);

    const wt = JSON.parse(runBin(['worktree', 'create', 'feat-rm', '--json'], repo).stdout) as {
      worktreePath: string;
    };
    writeFiles(wt.worktreePath, { 'src/wip.ts': 'export const wip = 1;\n' });

    expect(runBin(['worktree', 'remove', 'feat-rm'], repo).status).not.toBe(0);
    expect(fs.existsSync(path.join(wt.worktreePath, 'src', 'wip.ts'))).toBe(true);

    expect(runBin(['worktree', 'remove', 'feat-rm', '--force'], repo).status).toBe(0);
    expect(fs.existsSync(wt.worktreePath)).toBe(false);
    expect(fs.existsSync(path.join(repo, '.specrule'))).toBe(false);
  });

  it('[S1] syncs local-path and read-only Git spec stores into specrule/.stores/ + specrule/stores.lock without polluting codeFingerprint', () => {
    const sandbox = makeTmpDir('specrule-v060-s1-');
    const localStore = path.join(sandbox, 'shared-local');
    writeFiles(localStore, {
      'specs/security/spec.md': [
        '# Security Living Spec',
        '## Requirements',
        '### Requirement: Tenant Header',
        '### Invariant: All endpoints MUST validate X-Tenant-ID.'
      ].join('\n') + '\n'
    });

    const gitStore = path.join(sandbox, 'shared-git');
    fs.mkdirSync(gitStore, { recursive: true });
    execFileSync('git', ['init'], { cwd: gitStore, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: gitStore, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: gitStore, stdio: 'ignore' });
    writeFiles(gitStore, {
      'specs/payments/spec.md': [
        '# Payments Living Spec',
        '## Requirements',
        '### Requirement: Idempotency',
        '### Invariant: Payment retries MUST remain idempotent.'
      ].join('\n') + '\n'
    });
    execFileSync('git', ['add', '-A'], { cwd: gitStore, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init shared specs'], { cwd: gitStore, stdio: 'ignore' });

    const repo = path.join(sandbox, 'app');
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo, stdio: 'ignore' });
    writeFiles(repo, { 'README.md': '# app\n' });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init app'], { cwd: repo, stdio: 'ignore' });

    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    const cfgRaw = fs.readFileSync(cfgPath, 'utf8');
    fs.writeFileSync(
      cfgPath,
      `${cfgRaw}\nstores:\n  - name: local-shared\n    path: "../shared-local"\n  - name: git-shared\n    git: "${gitStore.replace(/\\/g, '/')}"\n`,
      'utf8'
    );

    const upd = runBin(['update'], repo);
    expect(upd.status).toBe(0);
    expect(fs.existsSync(path.join(repo, 'specrule', '.stores', 'local-shared', 'specs', 'security', 'spec.md'))).toBe(true);
    expect(fs.existsSync(path.join(repo, 'specrule', '.stores', 'git-shared', 'specs', 'payments', 'spec.md'))).toBe(true);
    expect(fs.existsSync(path.join(repo, '.specrule'))).toBe(false);

    const lock = JSON.parse(fs.readFileSync(path.join(repo, 'specrule', 'stores.lock'), 'utf8')) as {
      stores: Record<string, { sha: string }>;
    };
    expect(lock.stores['local-shared']?.sha).toBeTruthy();
    expect(lock.stores['git-shared']?.sha).toBeTruthy();

    const fpBefore = computeWorkspaceFingerprint(repo, { useDiskCache: false });
    fs.writeFileSync(
      path.join(repo, 'specrule', '.stores', 'local-shared', 'extra.txt'),
      'cache-noise\n',
      'utf8'
    );
    const fpAfter = computeWorkspaceFingerprint(repo, { useDiskCache: false });
    expect(fpAfter).toBe(fpBefore);
  });

  it('[S2] injects synced external store invariants under store:<name>/ into spec-index.json, context, and new', () => {
    const sandbox = makeTmpDir('specrule-v060-s2-');
    const platformStore = path.join(sandbox, 'platform-specs');
    const originalSpec = [
      '# Platform Auth Spec',
      '## Requirements',
      '### Requirement: Tenant Isolation',
      '### Invariant: 所有内部服务必须校验 X-Tenant-ID'
    ].join('\n') + '\n';
    writeFiles(platformStore, { 'specs/auth/spec.md': originalSpec });

    const repo = path.join(sandbox, 'svc');
    fs.mkdirSync(repo, { recursive: true });
    expect(runBin(['init', '--yes', '--tools', 'claude', '--lang', 'zh-CN'], repo).status).toBe(0);
    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    fs.appendFileSync(
      cfgPath,
      `\nstores:\n  - name: platform\n    path: "../platform-specs"\n`,
      'utf8'
    );
    expect(runBin(['update'], repo).status).toBe(0);

    const indexJson = JSON.parse(
      fs.readFileSync(path.join(repo, 'specrule', 'spec-index.json'), 'utf8')
    ) as { capabilities: Record<string, { source?: string; invariants: string[] }> };
    expect(indexJson.capabilities['store:platform/auth']?.source).toMatch(/^store:platform@/);

    const ctxRes = runBin(['context', 'src/auth/handler.ts', '--json'], repo);
    expect(ctxRes.status).toBe(0);
    const ctxJson = JSON.parse(ctxRes.stdout) as {
      matchedSpecs: Array<{ capability: string; invariants: string[] }>;
    };
    const matched = ctxJson.matchedSpecs.find((m) => m.capability === 'store:platform/auth');
    expect(matched).toBeTruthy();
    expect(matched!.invariants.join('\n')).toContain('X-Tenant-ID');

    const newRes = runBin(['new', 'add-sso', '--mode', 'full', '--no-tasks'], repo);
    expect(newRes.status).toBe(0);
    expect(newRes.stdout).toContain('X-Tenant-ID');

    // Read-only invariant: external store untouched
    expect(fs.readFileSync(path.join(platformStore, 'specs', 'auth', 'spec.md'), 'utf8')).toBe(originalSpec);
  });

  it('[S3] fails closed on uncached update store pull failure while degrading softly on offline context consumption unless storesOnMissing=error', () => {
    const repo = initGitRepo();
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    fs.appendFileSync(
      cfgPath,
      `\nstores:\n  - name: broken\n    git: "/nonexistent/specrule-missing-store-repo"\n`,
      'utf8'
    );

    // Explicit pull with no cache -> fails closed
    const badUpd = runBin(['update'], repo);
    expect(badUpd.status).not.toBe(0);

    // Offline context with default warn -> exits 0 with storeWarnings
    const softCtx = runBin(['context', '--json'], repo);
    expect(softCtx.status).toBe(0);
    const softJson = JSON.parse(softCtx.stdout) as { storeWarnings?: string[] };
    expect((softJson.storeWarnings ?? []).length).toBeGreaterThan(0);

    // Strict storesOnMissing: error -> context fails closed
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace('localOnly: false', 'localOnly: false\n  storesOnMissing: error'),
      'utf8'
    );
    const strictCtx = runBin(['context', '--json'], repo);
    expect(strictCtx.status).not.toBe(0);
  });

  it('[S4] reports store health in doctor and rejects illegal path-traversal store names', () => {
    const sandbox = makeTmpDir('specrule-v060-s4-');
    const shared = path.join(sandbox, 'shared');
    writeFiles(shared, { 'specs/core/spec.md': '# Core\n### Invariant: Keep stable\n' });

    const repo = path.join(sandbox, 'app');
    fs.mkdirSync(repo, { recursive: true });
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    fs.appendFileSync(
      cfgPath,
      `\nstores:\n  - name: shared\n    path: "../shared"\n  - name: "../escape"\n    path: "../shared"\n`,
      'utf8'
    );

    // Before sync, doctor warns about unsynced stores
    const docBefore = JSON.parse(runBin(['doctor', '--json'], repo).stdout) as {
      checks: Array<{ name: string; status: string }>;
    };
    expect(docBefore.checks.find((c) => /store/i.test(c.name))?.status).toBe('warn');

    // Sync runs cleanly for valid store while rejecting traversal store name
    const upd = runBin(['update'], repo);
    expect(upd.status).not.toBe(0);
    expect(fs.existsSync(path.join(repo, 'specrule', 'escape'))).toBe(false);

    // Remove illegal entry and sync valid store -> doctor reports ok
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(/\s+-\s+name:\s+"\.\.\/escape"\r?\n\s+path:\s+"\.\.\/shared"/, ''),
      'utf8'
    );
    expect(runBin(['update'], repo).status).toBe(0);
    const docAfter = JSON.parse(runBin(['doctor', '--json'], repo).stdout) as {
      checks: Array<{ name: string; status: string }>;
    };
    expect(docAfter.checks.find((c) => /store/i.test(c.name))?.status).toBe('ok');
  });

  it('[S5] caps total CLI subcommands at <=23 and documents host-agnostic parallel subagent protocol in skills', () => {
    const program = createProgram();
    expect(program.commands.length).toBeLessThanOrEqual(23);

    const helpRes = runBin(['--help'], pkgRoot);
    expect(helpRes.status).toBe(0);
    expect(helpRes.stdout).toContain('Core Workflow (Daily 5)');
    expect(helpRes.stdout).toContain('worktree');

    const wtSkill = fs.readFileSync(path.join(pkgRoot, 'skills', 'specrule-worktree', 'SKILL.md'), 'utf8');
    const execSkill = fs.readFileSync(path.join(pkgRoot, 'skills', 'specrule-execute', 'SKILL.md'), 'utf8');
    expect(wtSkill).toContain('specrule worktree');
    expect(wtSkill).toContain('--touch');
    expect(wtSkill).toContain('[files:');
    expect(execSkill).toMatch(/subagent|parallel|worktree/i);
  });

  it('[W2] supports --slice end-to-end lifecycle (create/list/status/merge/remove) with isolated slice touchGlobs', () => {
    const repo = initGitRepo({ 'README.md': '# demo\n' });
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init specrule'], { cwd: repo, stdio: 'ignore' });
    expect(runBin(['new', 'feat-slices', '--mode', 'full', '--no-tasks', '-c', 'core'], repo).status).toBe(0);

    const s1 = runBin(
      ['worktree', 'create', 'feat-slices', '--slice', 'api', '--touch', 'src/api/**', '--json'],
      repo
    );
    expect(s1.status).toBe(0);
    const s1Json = JSON.parse(s1.stdout) as { worktreePath: string; branch: string; slice: string };
    expect(s1Json.slice).toBe('api');
    expect(s1Json.branch).toBe('specrule/feat-slices-api');

    // Overlapping second slice on same change must fail closed
    const overlap = runBin(
      ['worktree', 'create', 'feat-slices', '--slice', 'api2', '--touch', 'src/api/routes.ts'],
      repo
    );
    expect(overlap.status).not.toBe(0);
    expect(overlap.combined).toContain('WORKTREE_WRITE_SET_CONFLICT');

    // Disjoint second slice succeeds and does not pollute change-level touchGlobs
    const s2 = runBin(
      ['worktree', 'create', 'feat-slices', '--slice', 'ui', '--touch', 'src/ui/**', '--json'],
      repo
    );
    expect(s2.status).toBe(0);
    const s2Json = JSON.parse(s2.stdout) as { worktreePath: string; branch: string };

    // List filtered by --slice
    const listed = JSON.parse(runBin(['worktree', 'list', '--slice', 'api', '--json'], repo).stdout) as {
      worktrees: Array<{ slice?: string; branch?: string }>;
    };
    expect(listed.worktrees.length).toBe(1);
    expect(listed.worktrees[0]?.slice).toBe('api');

    // Touching specrule/config.yaml inside a bounded slice is flagged out-of-bounds (narrowed exemption)
    writeFiles(s1Json.worktreePath, {
      'src/api/ok.ts': 'export const ok = 1;\n',
      'specrule/config.yaml': '# mutated\n'
    });
    const st1 = JSON.parse(
      runBin(['worktree', 'status', 'feat-slices', '--slice', 'api', '--json'], repo).stdout
    ) as { outOfBoundsFiles: string[] };
    expect(st1.outOfBoundsFiles).toContain('specrule/config.yaml');
    expect(st1.outOfBoundsFiles).not.toContain('src/api/ok.ts');

    // Restore config.yaml, commit valid file, merge --slice api --clean
    execFileSync('git', ['checkout', '--', 'specrule/config.yaml'], { cwd: s1Json.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['add', 'src/api/ok.ts'], { cwd: s1Json.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'api slice'], { cwd: s1Json.worktreePath, stdio: 'ignore' });

    const merged = runBin(['worktree', 'merge', 'feat-slices', '--slice', 'api', '--clean', '--json'], repo);
    expect(merged.status).toBe(0);
    expect(fs.existsSync(path.join(repo, 'src', 'api', 'ok.ts'))).toBe(true);
    expect(fs.existsSync(s1Json.worktreePath)).toBe(false);

    // Slice ui remains intact until explicitly removed (and branch is deleted so re-create works)
    expect(fs.existsSync(s2Json.worktreePath)).toBe(true);
    expect(runBin(['worktree', 'remove', 'feat-slices', '--slice', 'ui', '--force'], repo).status).toBe(0);
    expect(fs.existsSync(s2Json.worktreePath)).toBe(false);
    // Re-creating the same slice succeeds because branch was cleaned up
    const recreated = runBin(['worktree', 'create', 'feat-slices', '--slice', 'ui', '--json'], repo);
    expect(recreated.status).toBe(0);
    expect(runBin(['worktree', 'remove', 'feat-slices', '--slice', 'ui', '--force'], repo).status).toBe(0);
  });

  it('[W4] refuses merging into dirty primary worktree or existing MERGE_HEAD without destroying user merge state', () => {
    const repo = initGitRepo({ 'README.md': 'base\n' });
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init specrule'], { cwd: repo, stdio: 'ignore' });
    expect(runBin(['new', 'feat-guard', '--mode', 'full', '--no-tasks', '-c', 'core'], repo).status).toBe(0);

    const wt = JSON.parse(runBin(['worktree', 'create', 'feat-guard', '--json'], repo).stdout) as {
      worktreePath: string;
    };
    writeFiles(wt.worktreePath, { 'src/safe.ts': 'export const s = 1;\n' });
    execFileSync('git', ['add', '-A'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'safe work'], { cwd: wt.worktreePath, stdio: 'ignore' });

    // Dirty primary worktree non-specrule file blocks merge
    fs.writeFileSync(path.join(repo, 'README.md'), 'dirty-primary\n', 'utf8');
    const dirtyRes = runBin(['worktree', 'merge', 'feat-guard'], repo);
    expect(dirtyRes.status).not.toBe(0);
    expect(fs.readFileSync(path.join(repo, 'README.md'), 'utf8')).toBe('dirty-primary\n');
    execFileSync('git', ['checkout', '--', 'README.md'], { cwd: repo, stdio: 'ignore' });

    // Pre-existing MERGE_HEAD must be preserved (never aborted)
    const gitDir = path.resolve(
      repo,
      execFileSync('git', ['rev-parse', '--git-dir'], { cwd: repo, encoding: 'utf8' }).trim()
    );
    const mergeHead = path.join(gitDir, 'MERGE_HEAD');
    fs.writeFileSync(mergeHead, '0000000000000000000000000000000000000000\n', 'utf8');
    const mergeHeadRes = runBin(['worktree', 'merge', 'feat-guard'], repo);
    expect(mergeHeadRes.status).not.toBe(0);
    expect(fs.existsSync(mergeHead)).toBe(true);
    fs.rmSync(mergeHead, { force: true });

    expect(runBin(['worktree', 'remove', 'feat-guard', '--force'], repo).status).toBe(0);
  });

  it('[W1] detects cross-segment wildcard overlap (src/*/a.ts vs src/b/*.ts) without false negative', () => {
    const repo = initGitRepo();
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    expect(
      runBin(['new', 'chg-wild-a', '--mode', 'full', '--no-tasks', '-c', 'a', '--touch', 'src/*/a.ts'], repo).status
    ).toBe(0);
    const conflict = runBin(
      ['new', 'chg-wild-b', '--mode', 'full', '--no-tasks', '-c', 'b', '--touch', 'src/b/*.ts'],
      repo
    );
    expect(conflict.status).not.toBe(0);
    expect(conflict.combined).toContain('WORKTREE_WRITE_SET_CONFLICT');
  });

  it('[S1] cleans up stale .stores, stores.lock, and spec-index store:* entries when stores are removed, and handles missing store name safely', () => {
    const sandbox = makeTmpDir('specrule-v060-cleanup-');
    const shared = path.join(sandbox, 'shared');
    writeFiles(shared, { 'specs/net/spec.md': '# Net\n### Invariant: TLS 1.3 required\n' });

    const repo = path.join(sandbox, 'app');
    fs.mkdirSync(repo, { recursive: true });
    expect(runBin(['init', '--yes', '--tools', 'claude'], repo).status).toBe(0);
    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    const baseCfg = fs.readFileSync(cfgPath, 'utf8');

    // Sync store first
    fs.writeFileSync(cfgPath, `${baseCfg}\nstores:\n  - name: netstore\n    path: "../shared"\n`, 'utf8');
    expect(runBin(['update'], repo).status).toBe(0);
    expect(fs.existsSync(path.join(repo, 'specrule', '.stores', 'netstore'))).toBe(true);
    expect(fs.existsSync(path.join(repo, 'specrule', 'stores.lock'))).toBe(true);

    // Remove stores from config.yaml -> update must prune .stores/, stores.lock, and store:* index entries
    fs.writeFileSync(cfgPath, baseCfg, 'utf8');
    expect(runBin(['update'], repo).status).toBe(0);
    expect(fs.existsSync(path.join(repo, 'specrule', '.stores'))).toBe(false);
    expect(fs.existsSync(path.join(repo, 'specrule', 'stores.lock'))).toBe(false);
    const idx = JSON.parse(fs.readFileSync(path.join(repo, 'specrule', 'spec-index.json'), 'utf8')) as {
      capabilities: Record<string, unknown>;
    };
    expect(Object.keys(idx.capabilities).some((k) => k.startsWith('store:'))).toBe(false);

    // Store object missing `name` must not crash config load or update
    fs.writeFileSync(cfgPath, `${baseCfg}\nstores:\n  - path: "../shared"\n`, 'utf8');
    expect(runBin(['update'], repo).status).toBe(0);
  });
});
