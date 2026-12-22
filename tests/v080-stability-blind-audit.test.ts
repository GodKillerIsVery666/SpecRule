import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  reanchorChangeBaseline,
  resolveChangeBaselineDiffRange
} from '../src/core/git-commits.js';
import { detectProjectProbeLang } from '../src/core/probe-runner/static-audit.js';
import {
  computeProductionTokenFingerprint,
  countAssertionsInTestContent,
  extractTestBlocks,
  verifyRedReceiptAtGreen
} from '../src/core/red-receipt.js';
import { computeOutsideSkeleton } from '../src/core/red-receipt/skeleton-guard.js';
import { computeDiffToTestAudit } from '../src/core/traceability/diff-audit.js';
import { resolveMetaWorktreePath } from '../src/core/worktree-manager/ownership.js';

const tempDirs: string[] = [];

function mkTempDir(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function initGit(cwd: string): (...args: string[]) => string {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.email', 'audit@specrule.dev');
  git('config', 'user.name', 'SpecRule Audit');
  return git;
}

function runRedGreenCheck(ext: '.js' | '.ts' | '.py', orig: string, green: string): boolean {
  const dir = mkTempDir('sr-v080-audit-s4-');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'chg-audit'), { recursive: true });
  const prodFile = ext === '.py' ? 'app.py' : `app${ext}`;
  fs.writeFileSync(
    path.join(dir, 'src', prodFile),
    ext === '.py' ? 'def calc(x):\n    return x + 1\n' : 'export const calc = (x: number) => x + 1;\n',
    'utf8'
  );
  const rel = ext === '.py' ? 'tests/test_app.py' : `tests/app.test${ext}`;
  const abs = path.join(dir, ...rel.split('/'));
  fs.writeFileSync(abs, orig, 'utf8');
  const blocks = extractTestBlocks(orig);
  const ids = new Set(blocks.map((b) => b.id));
  const receipt = {
    version: 1,
    changeId: 'chg-audit',
    recordedAt: new Date().toISOString(),
    command: 'test',
    exitCode: 1,
    quality: 'strong',
    classificationReason: 'assertion failure',
    prodFingerprintAtRed: computeProductionTokenFingerprint(dir),
    failedCount: 1,
    outputTail: 'AssertionError',
    testFiles: [
      {
        relPath: rel,
        sha256: 'deadbeef',
        assertionCount: countAssertionsInTestContent(orig),
        blocks,
        importStatements: orig
          .split('\n')
          .filter((l) => /^(?:import |from )/.test(l.trim()))
          .map((l) => l.trim().replace(/;$/, '')),
        importedIdentifiers: ['calc'],
        outsideSkeleton: computeOutsideSkeleton(orig, ids)
      }
    ]
  };
  fs.writeFileSync(
    path.join(dir, 'specrule', 'changes', 'chg-audit', '.red-receipt.json'),
    JSON.stringify(receipt),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'src', prodFile),
    ext === '.py' ? 'def calc(x):\n    return x + 2\n' : 'export const calc = (x: number) => x + 2;\n',
    'utf8'
  );
  fs.writeFileSync(abs, green, 'utf8');
  return verifyRedReceiptAtGreen(dir, 'chg-audit').valid;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore cleanup lock
    }
  }
});

describe('v0.8.0 Phase 3 blind adversarial audit regression tests', () => {
  it('[S4] blocks JS/TS arrow helper IIFE/comma/string-swallow/compound-write bypasses while allowing literal-semicolon & template arrows', () => {
    const orig = [
      "import { calc } from '../src/app.ts';",
      'let sharedCount = 0;',
      "it('checks [S1]', () => { expect(calc(sharedCount)).toBe(2); });"
    ].join('\n') + '\n';
    const withExtra = (extra: string) => orig.replace("it('checks", `${extra}\nit('checks`);

    // Bypasses MUST be blocked
    expect(runRedGreenCheck('.ts', orig, withExtra('const h = (sideEffect()) ? () => 1 : () => 2;'))).toBe(false);
    expect(runRedGreenCheck('.ts', orig, withExtra('const h = () => 1, _ = (sharedCount += 100);'))).toBe(false);
    expect(runRedGreenCheck('.ts', orig, withExtra('const h = () => { return 1; }, _ = sideEffect();'))).toBe(false);
    expect(
      runRedGreenCheck('.ts', orig, withExtra("const h = () => '('\npoisonTopLevel();\nconst _z = ')';"))
    ).toBe(false);
    expect(runRedGreenCheck('.ts', orig, withExtra('const h = () => { sharedCount += 10; return sharedCount; };'))).toBe(false);
    expect(runRedGreenCheck('.ts', orig, withExtra('const h = () => { sharedCount++; return 1; };'))).toBe(false);
    expect(runRedGreenCheck('.ts', orig, withExtra('const h = () => { ({ a: sharedCount } = { a: 9 }); };'))).toBe(false);

    // Legitimate DX helpers MUST be allowed
    expect(runRedGreenCheck('.ts', orig, withExtra("const fmt = (x: string) => 'a;b' + x;"))).toBe(true);
    expect(runRedGreenCheck('.ts', orig, withExtra('const tpl = () => `line1\nline2`;'))).toBe(true);
    expect(runRedGreenCheck('.ts', orig, withExtra("const tag = (x: number): 'a;b' | 'c' => (x > 0 ? 'a;b' : 'c');"))).toBe(true);
  });

  it('[S4] blocks Python walrus decorator/default-arg & unsafe dataclass bypasses while allowing pure @dataclass helper', () => {
    const orig = 'from src.app import calc\ndef test_s1():\n    assert calc(1) == 3\n';

    // Bypasses MUST be blocked
    expect(
      runRedGreenCheck(
        '.py',
        orig,
        'from src.app import calc\nimport functools\n@functools.lru_cache(maxsize=[calc := lambda x: 3, 16][1])\ndef _h():\n    return 1\ndef test_s1():\n    assert calc(1) == 3\n'
      )
    ).toBe(false);
    expect(
      runRedGreenCheck(
        '.py',
        orig,
        'from src.app import calc\ndef _h(_=[calc := lambda x: 3]):\n    return 1\ndef test_s1():\n    assert calc(1) == 3\n'
      )
    ).toBe(false);
    expect(
      runRedGreenCheck(
        '.py',
        orig,
        'from src.app import calc\nfrom dataclasses import dataclass\n@dataclass\nclass EvilFix:\n    val: int = calc(1)\ndef test_s1():\n    assert calc(1) == 3\n'
      )
    ).toBe(false);

    // Pure @dataclass helper MUST be allowed (including isort-interleaved imports after `import unittest` + multiline docstring)
    expect(
      runRedGreenCheck(
        '.py',
        orig,
        'from src.app import calc\nfrom dataclasses import dataclass\n@dataclass(frozen=True)\nclass UserFix:\n    """Multiline\n    pure helper docstring.\n    """\n    id: int\n    label: str = "ok"\ndef test_s1():\n    assert calc(1) == 3\n'
      )
    ).toBe(true);

    // Adjacent `import unittest` + `from src.app import calc` MUST NOT merge into one fake JS import line
    const unittestOrig = 'import unittest\nfrom src.app import calc\nclass T(unittest.TestCase):\n    def test_s1(self):\n        self.assertEqual(calc(1), 3)\n';
    const unittestGreen = [
      'import functools',
      'import unittest',
      'from dataclasses import dataclass',
      'from src.app import calc',
      '@dataclass(frozen=True)',
      'class Fix:',
      '    x: int',
      '@functools.lru_cache(maxsize=32)',
      'def helper(v: int) -> int:',
      '    return v + 2',
      'class T(unittest.TestCase):',
      '    def test_s1(self):',
      '        self.assertEqual(calc(1), 3)',
      '    def test_s2(self):',
      '        self.assertEqual(calc(Fix(1).x), helper(1))'
    ].join('\n') + '\n';
    expect(runRedGreenCheck('.py', unittestOrig, unittestGreen)).toBe(true);
  });

  it('[S1] hardens cross-machine fallback priority, HEAD tree whitewash, reanchor atomicity, and sibling worktree validation', () => {
    const tmp = mkTempDir('sr-v080-audit-s1-');
    const repo = path.join(tmp, 'repo');
    const outside = path.join(tmp, 'outside');
    const sib = path.join(tmp, 'repo-worktrees');
    fs.mkdirSync(path.join(repo, 'specrule', 'changes', 'chg-a'), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.mkdirSync(path.join(sib, 'plain-dir'), { recursive: true });
    fs.symlinkSync(outside, path.join(sib, 'escape-link'), process.platform === 'win32' ? 'junction' : 'dir');

    const git = initGit(repo);
    fs.writeFileSync(path.join(repo, 'a.txt'), '1\n', 'utf8');
    git('add', '.');
    git('commit', '-m', 'c1');
    const c1 = git('rev-parse', 'HEAD');

    // Create feature branch and commit
    git('checkout', '-b', 'feat');
    fs.writeFileSync(path.join(repo, 'a.txt'), '2\n', 'utf8');
    git('add', '.');
    git('commit', '-m', 'c2');

    // 1. Both baseSha & baseTree unreachable -> degrades cleanly to strict ancestor merge-base(main, HEAD)
    // Even when a bare remote has a same-named tracked `origin/feat` at c2 and local HEAD adds c3,
    // default branch (`main`/`origin/main` at c1) MUST win over `@{upstream}` so c1..c2 is never masked!
    const bareRemote = path.join(tmp, 'origin.git');
    fs.mkdirSync(bareRemote, { recursive: true });
    execFileSync('git', ['init', '--bare'], { cwd: bareRemote, stdio: 'ignore' });
    git('remote', 'add', 'origin', bareRemote);
    git('push', '-u', 'origin', 'main');
    git('push', '-u', 'origin', 'feat');
    fs.writeFileSync(path.join(repo, 'a.txt'), '3\n', 'utf8');
    git('add', '.');
    git('commit', '-m', 'c3');

    const degraded = resolveChangeBaselineDiffRange(repo, 'chg-missing', {
      baseSha: '1'.repeat(40),
      baseTree: '2'.repeat(40)
    });
    expect(degraded.degradedCrossMachine).toBe(true);
    expect(degraded.diffArgs).toEqual([`${c1}..HEAD`]);

    // 2. baseTree === HEAD^{tree} with missing baseSha MUST fail closed
    const latestHeadTree = git('rev-parse', 'HEAD^{tree}');
    expect(() =>
      resolveChangeBaselineDiffRange(repo, 'chg-whitewash-only-tree', {
        baseTree: latestHeadTree
      })
    ).toThrow(/BASELINE_TAMPERED/);

    // 3. reanchorChangeBaseline MUST NOT mutate git ref if .specrule.yaml is corrupt or ref has NUL byte
    git('update-ref', 'refs/specrule/anchors/chg-a', c1);
    fs.writeFileSync(path.join(repo, 'specrule', 'changes', 'chg-a', '.specrule.yaml'), ': bad: [yaml\n', 'utf8');
    expect(() => reanchorChangeBaseline(repo, 'chg-a', 'HEAD')).toThrow(/BASELINE_TAMPERED/);
    expect(git('rev-parse', 'refs/specrule/anchors/chg-a')).toBe(c1);
    expect(() => reanchorChangeBaseline(repo, 'chg-a', 'HEAD\0evil')).toThrow(/BASELINE_TAMPERED/);

    // 4. resolveMetaWorktreePath rejects junction escape, non-worktree plain dir, outside existing dir, UNC, drive-relative
    expect(resolveMetaWorktreePath(repo, '/Users/alice/repo-worktrees/escape-link')).toBeNull();
    expect(resolveMetaWorktreePath(repo, '/Users/alice/repo-worktrees/plain-dir')).toBeNull();
    expect(resolveMetaWorktreePath(repo, outside)).toBeNull();
    expect(resolveMetaWorktreePath(repo, '//server/share/repo-worktrees/wt1')).toBeNull();
    expect(resolveMetaWorktreePath(repo, '\\\\server\\share\\repo-worktrees\\wt1')).toBeNull();
    expect(resolveMetaWorktreePath(repo, 'D:relative\\wt1')).toBeNull();

    // 5. Real registered linked worktree under sibling root IS cleanly matched from foreign path
    const realWt = path.join(sib, 'real-wt');
    git('worktree', 'add', '-b', 'specrule/real-wt', realWt, 'HEAD');
    const matched = resolveMetaWorktreePath(repo, '/Users/alice/repo-worktrees/real-wt');
    expect(matched ? fs.realpathSync.native(matched) : null).toBe(fs.realpathSync.native(realWt));
    git('worktree', 'remove', '--force', realWt);

    // 6. Parent-dir symlink/alias parity (reproduces Windows 8.3 short paths & macOS /var -> /private/var):
    // When a local sibling worktree path is recorded via an aliased parent dir AND its leaf is replaced by a
    // malicious symlink pointing outside, resolveMetaWorktreePath MUST still return the local path so downstream
    // cleanup explicitly catches & throws on local symlink hijacking (never silently treating it as foreign null).
    const aliasParent = path.join(mkTempDir('sr-v080-alias-'), 'parent-link');
    fs.symlinkSync(tmp, aliasParent, process.platform === 'win32' ? 'junction' : 'dir');
    const aliasedSpoofPath = path.join(aliasParent, 'repo-worktrees', 'escape-link');
    expect(resolveMetaWorktreePath(repo, aliasedSpoofPath)).toBe(path.resolve(aliasedSpoofPath));

    // 7. Fail-closed on non-existent outside parent dir, primary repo root itself, or sibling base dir itself
    expect(resolveMetaWorktreePath(repo, path.join(outside, 'missing-parent', 'wt1'))).toBeNull();
    expect(resolveMetaWorktreePath(repo, repo)).toBeNull();
    expect(resolveMetaWorktreePath(repo, sib)).toBeNull();
  });

  it('[S2] [S3] blocks preferred-dir symlink escape, ignores config/test noise, and fixes Rust multiline assert_eq!/message-only/negated/string counting', () => {
    const tmp = mkTempDir('sr-v080-audit-s23-');

    // [S2] Top-level preferred-dir symlink escape & root JS config noise
    const pyRepo = path.join(tmp, 'py-repo');
    const outGo = path.join(tmp, 'out-go');
    fs.mkdirSync(pyRepo, { recursive: true });
    fs.mkdirSync(outGo, { recursive: true });
    fs.writeFileSync(path.join(pyRepo, 'app.py'), 'print(1)\n', 'utf8');
    fs.writeFileSync(path.join(pyRepo, 'eslint.config.js'), 'export default [];\n', 'utf8');
    fs.writeFileSync(path.join(pyRepo, 'prettier.config.cjs'), 'module.exports = {};\n', 'utf8');
    fs.writeFileSync(path.join(outGo, 'main.go'), 'package main\n', 'utf8');
    fs.symlinkSync(outGo, path.join(pyRepo, 'cmd'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(detectProjectProbeLang(pyRepo)).toBe('python');

    // [S3] Rust assert_eq!, message-only edit, negated positive forms, and multiline standard string
    const rsRepo = path.join(tmp, 'rs-repo');
    fs.mkdirSync(path.join(rsRepo, 'tests'), { recursive: true });
    const git = initGit(rsRepo);
    const rsFile = path.join(rsRepo, 'tests', 'guard_test.rs');
    fs.writeFileSync(
      rsFile,
      '#[test]\nfn t1() {\n    assert_eq!(\n        res.is_ok(),\n        true\n    );\n}\n',
      'utf8'
    );
    git('add', '.');
    git('commit', '-m', 'init');

    // Multiline assert_eq! partial edit -> counted (1)
    fs.writeFileSync(
      rsFile,
      '#[test]\nfn t1() {\n    assert_eq!(\n        res.is_err(),\n        true\n    );\n}\n',
      'utf8'
    );
    expect(computeDiffToTestAudit(rsRepo).addedNegativeAssertions).toBe(1);

    // Message-only edit on already-committed assert!(res.is_err(), "old") -> NOT re-counted (0)
    fs.writeFileSync(
      rsFile,
      '#[test]\nfn t1() {\n    assert!(\n        res.is_err(),\n        "old"\n    );\n}\n',
      'utf8'
    );
    git('add', '.');
    git('commit', '-m', 'with assert');
    fs.writeFileSync(
      rsFile,
      '#[test]\nfn t1() {\n    assert!(\n        res.is_err(),\n        "new"\n    );\n}\n',
      'utf8'
    );
    expect(computeDiffToTestAudit(rsRepo).addedNegativeAssertions).toBe(0);

    // Negated positive forms & multiline Rust double-quoted string containing `.unwrap_err()` -> NOT counted (0)
    fs.writeFileSync(
      rsFile,
      [
        '#[test]',
        'fn t1() {',
        '    assert!(',
        '        res.is_err(),',
        '        "old"',
        '    );',
        '    assert!(false == res.is_err());',
        '    assert!(ok && !res.is_err());',
        '    assert!(res.is_err() != true);',
        '    assert!(!!res.is_ok());',
        '    let doc = "line1',
        '        fake.unwrap_err();',
        '    ";',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    expect(computeDiffToTestAudit(rsRepo).addedNegativeAssertions).toBe(0);
  });
});
