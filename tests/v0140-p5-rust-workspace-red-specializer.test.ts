import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { specializeRustRed } from '../src/core/red-receipt/driver-specializers.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  return fs.realpathSync.native(dir);
}

function makeFakeCargoFixture(): { ws: string; outside: string } {
  const ws = makeTempDir('f008-ws');
  const outside = makeTempDir('f008-out');

  fs.mkdirSync(path.join(ws, 'crates', 'alpha', 'src'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'crates', 'alpha', 'tests'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'crates', 'beta', 'src'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'crates', 'beta', 'tests', 'beta_sub'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'crates', 'bench-skip', 'src'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'crates', 'bench-skip', 'tests'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'crates', 'sym-tests-pkg', 'src'), { recursive: true });
  fs.mkdirSync(path.join(outside, 'src'), { recursive: true });
  fs.mkdirSync(path.join(outside, 'tests'), { recursive: true });

  fs.writeFileSync(
    path.join(ws, 'Cargo.toml'),
    [
      '[workspace]',
      'resolver = "2"',
      'members = ["crates/*"]',
      'exclude = ["crates/bench-*"]',
      ''
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(ws, 'crates', 'alpha', 'Cargo.toml'),
    '[package]\nname = "pkg-alpha"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.writeFileSync(path.join(ws, 'crates', 'alpha', 'src', 'lib.rs'), 'pub fn a() -> i32 { 1 }\n', 'utf8');
  fs.writeFileSync(
    path.join(ws, 'crates', 'alpha', 'tests', 'alpha_tests.rs'),
    '#[test] fn t() { assert_eq!(1, 1); }\n',
    'utf8'
  );

  fs.writeFileSync(
    path.join(ws, 'crates', 'beta', 'Cargo.toml'),
    '[package]\nname = "pkg-beta"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.writeFileSync(path.join(ws, 'crates', 'beta', 'src', 'lib.rs'), 'pub fn b() -> i32 { 2 }\n', 'utf8');
  fs.writeFileSync(
    path.join(ws, 'crates', 'beta', 'tests', 'beta_sub', 'main.rs'),
    '#[test] fn t() { assert_eq!(2, 2); }\n',
    'utf8'
  );

  fs.writeFileSync(
    path.join(ws, 'crates', 'bench-skip', 'Cargo.toml'),
    '[package]\nname = "pkg-excluded"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.writeFileSync(path.join(ws, 'crates', 'bench-skip', 'src', 'lib.rs'), '', 'utf8');
  fs.writeFileSync(
    path.join(ws, 'crates', 'bench-skip', 'tests', 'excluded_test.rs'),
    '#[test] fn t() { assert_eq!(1, 1); }\n',
    'utf8'
  );

  fs.writeFileSync(
    path.join(ws, 'crates', 'sym-tests-pkg', 'Cargo.toml'),
    '[package]\nname = "pkg-sym-tests"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.writeFileSync(path.join(ws, 'crates', 'sym-tests-pkg', 'src', 'lib.rs'), '', 'utf8');
  fs.writeFileSync(
    path.join(outside, 'Cargo.toml'),
    '[package]\nname = "pkg-outside"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.writeFileSync(path.join(outside, 'src', 'lib.rs'), '', 'utf8');
  fs.writeFileSync(
    path.join(outside, 'tests', 'escaped_test.rs'),
    '#[test] fn t() { assert_eq!(1, 1); }\n',
    'utf8'
  );

  // Symlinked external workspace member + symlinked tests/ dir inside a valid member
  const dirLinkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(outside, path.join(ws, 'crates', 'evil-link'), dirLinkType);
  fs.symlinkSync(path.join(outside, 'tests'), path.join(ws, 'crates', 'sym-tests-pkg', 'tests'), dirLinkType);
  // Intra-repo symlinked tests/ dir pointing from sym-tests-pkg to alpha/tests
  fs.mkdirSync(path.join(ws, 'crates', 'intra-sym-pkg', 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(ws, 'crates', 'intra-sym-pkg', 'Cargo.toml'),
    '[package]\nname = "pkg-intra-sym"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.writeFileSync(path.join(ws, 'crates', 'intra-sym-pkg', 'src', 'lib.rs'), '', 'utf8');
  fs.symlinkSync(
    path.join(ws, 'crates', 'alpha', 'tests'),
    path.join(ws, 'crates', 'intra-sym-pkg', 'tests'),
    dirLinkType
  );

  return { ws, outside };
}

function runSpecializer(ws: string, scopedTokens: string[], baseTokens: string[] = ['cargo', 'test']) {
  return specializeRustRed({
    projectRoot: ws,
    canonicalRoot: ws,
    baseTokens,
    scopedTokens,
    baseHead: baseTokens.map((t) => t.toLowerCase()),
    scopedHead: scopedTokens.map((t) => t.toLowerCase())
  });
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.shift()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.14.0 F-008: Rust virtual workspace RED specialization & --no-fail-fast', () => {
  // @spec S1
  it('[S1] accepts workspace-wide --test <stem>, --test=<stem>, nested tests/<stem>/main.rs, --no-fail-fast, and trailing -p <pkg>', () => {
    const { ws } = makeFakeCargoFixture();

    const multi = runSpecializer(ws, [
      'cargo',
      'test',
      '--no-fail-fast',
      '--test',
      'alpha_tests',
      '--test=beta_sub'
    ]);
    expect(multi.applicable).toBe(true);
    if (multi.applicable) {
      expect(multi.matched).toBe(true);
      if (multi.matched) {
        expect(multi.result.args).toEqual([
          'test',
          '--no-fail-fast',
          '--test',
          'alpha_tests',
          '--test=beta_sub'
        ]);
      }
    }

    // `--test` placed BEFORE `-p pkg-alpha` MUST still succeed when alpha_tests belongs to pkg-alpha
    const trailingPkg = runSpecializer(ws, [
      'cargo',
      'test',
      '--test',
      'alpha_tests',
      '-p',
      'pkg-alpha'
    ]);
    expect(trailingPkg.applicable).toBe(true);
    if (trailingPkg.applicable) {
      expect(trailingPkg.matched).toBe(true);
    }
  });

  // @spec S2
  it('[S2] fail-closes standalone --no-fail-fast, post-dash --no-fail-fast, --workspace, excluded/symlinked targets, and cross-package -p mismatches', () => {
    const { ws } = makeFakeCargoFixture();

    // 1. Standalone --no-fail-fast with NO test target MUST NOT count as a filter target
    const bareFlag = runSpecializer(ws, ['cargo', 'test', '--no-fail-fast']);
    expect(bareFlag).toMatchObject({ applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET' });

    // 2. --no-fail-fast AFTER `--` is invalid for Rust libtest harness
    const postDash = runSpecializer(ws, ['cargo', 'test', '--test', 'alpha_tests', '--', '--no-fail-fast']);
    expect(postDash).toMatchObject({ applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG' });

    // 3. --workspace MUST remain disallowed
    const wsFlag = runSpecializer(ws, ['cargo', 'test', '--workspace', '--test', 'alpha_tests']);
    expect(wsFlag).toMatchObject({ applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG' });

    // 4. Excluded member test MUST be rejected
    const excluded = runSpecializer(ws, ['cargo', 'test', '--test', 'excluded_test']);
    expect(excluded).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });

    // 5. External symlinked member & symlinked tests/ dir MUST be rejected
    const escaped = runSpecializer(ws, ['cargo', 'test', '--test', 'escaped_test']);
    expect(escaped).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });

    // 6. Intra-repo symlinked tests/ dir when scoped explicitly via -p pkg-intra-sym MUST be rejected
    const intraSym = runSpecializer(ws, ['cargo', 'test', '-p', 'pkg-intra-sym', '--test', 'alpha_tests']);
    expect(intraSym).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });

    // 7. Cross-package mismatch BOTH before AND after `--test` MUST fail closed
    const crossBefore = runSpecializer(ws, ['cargo', 'test', '-p', 'pkg-alpha', '--test', 'beta_sub']);
    expect(crossBefore).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });

    const crossAfter = runSpecializer(ws, ['cargo', 'test', '--test', 'beta_sub', '-p', 'pkg-alpha']);
    expect(crossAfter).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });

    // 8. Conflicting `-p pkg-alpha ... -p pkg-beta` MUST fail closed
    const conflictPkg = runSpecializer(ws, [
      'cargo',
      'test',
      '-p',
      'pkg-alpha',
      '--test',
      'alpha_tests',
      '-p',
      'pkg-beta'
    ]);
    expect(conflictPkg).toMatchObject({ applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG' });

    // 9. Empty `--test=` MUST fail closed
    const emptyEq = runSpecializer(ws, ['cargo', 'test', '--test=']);
    expect(emptyEq).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });
  });

  // @spec S2
  it('[S2] red-team: closes baseTokens -p<pkg>/multi--p/empty---package=, stray virtual root tests, symlinked Cargo.toml/subdirs, colon ADS stems, and --test -- edge cases', () => {
    const { ws, outside } = makeFakeCargoFixture();
    const dirLinkType = process.platform === 'win32' ? 'junction' : 'dir';

    // 1. Attached `-ppkg-alpha` in baseTokens MUST block conflicting `-p pkg-beta` in appended
    const attachedConflict = runSpecializer(
      ws,
      ['cargo', 'test', '-ppkg-alpha', '-p', 'pkg-beta', '--test', 'beta_sub'],
      ['cargo', 'test', '-ppkg-alpha']
    );
    expect(attachedConflict).toMatchObject({ applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG' });

    // 2. Multiple distinct `-p` flags in baseTokens MUST fail closed
    const multiBasePkg = runSpecializer(
      ws,
      ['cargo', 'test', '-p', 'pkg-alpha', '-p', 'pkg-beta', '--test', 'beta_sub'],
      ['cargo', 'test', '-p', 'pkg-alpha', '-p', 'pkg-beta']
    );
    expect(multiBasePkg).toMatchObject({ applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG' });

    // 3. Empty `--package=` in baseTokens MUST fail closed (NOT fall back to workspace-wide!)
    const emptyBasePkg = runSpecializer(
      ws,
      ['cargo', 'test', '--package=', '--test', 'alpha_tests'],
      ['cargo', 'test', '--package=']
    );
    expect(emptyBasePkg).toMatchObject({ applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG' });

    // 4. Virtual workspace (no root [package]) with stray root tests/stray.rs MUST fail closed
    fs.mkdirSync(path.join(ws, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'tests', 'stray.rs'), '#[test] fn s() { assert!(true); }\n', 'utf8');
    const strayRoot = runSpecializer(ws, ['cargo', 'test', '--test', 'stray']);
    expect(strayRoot).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });

    // 5. Symlinked tests/<stem> subdirectory inside valid member MUST fail closed
    fs.symlinkSync(
      path.join(ws, 'crates', 'beta', 'tests', 'beta_sub'),
      path.join(ws, 'crates', 'alpha', 'tests', 'sym_sub'),
      dirLinkType
    );
    const symSub = runSpecializer(ws, ['cargo', 'test', '-p', 'pkg-alpha', '--test', 'sym_sub']);
    expect(symSub).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });

    // 6. Symlinked root Cargo.toml MUST fail closed (even if root tests/real.rs exists)
    const symRootWs = makeTempDir('f008-sym-cargo');
    fs.mkdirSync(path.join(symRootWs, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(symRootWs, 'tests', 'real.rs'), '#[test] fn r() { assert!(true); }\n', 'utf8');
    let createdFileLink = false;
    try {
      fs.symlinkSync(path.join(outside, 'Cargo.toml'), path.join(symRootWs, 'Cargo.toml'), 'file');
      createdFileLink = true;
    } catch {
      // Unprivileged Windows without Developer Mode may disallow file symlinks; directory junction still tested above
    }
    if (createdFileLink) {
      const symManifest = runSpecializer(symRootWs, ['cargo', 'test', '--test', 'real']);
      expect(symManifest).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });
    }

    // 7. Colon in `--test` stem (NTFS ADS / module path) MUST fail closed
    const colonStem = runSpecializer(ws, ['cargo', 'test', '--test', 'alpha:ads']);
    expect(colonStem).toMatchObject({ applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET' });

    // 8. `--test --` with trailing `-p pkg-nonexistent` MUST report DISALLOWED_FLAG on `--test` (NOT skip `--`)
    const testBeforeDash = runSpecializer(ws, ['cargo', 'test', '--test', '--', '-p', 'pkg-nonexistent']);
    expect(testBeforeDash).toMatchObject({ applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG' });

    // 9. Trailing `--test`, `-p --`, trailing `-p`, and empty `--package=` MUST all fail closed
    expect(runSpecializer(ws, ['cargo', 'test', '--test'])).toMatchObject({
      applicable: true,
      matched: false,
      reasonCode: 'DISALLOWED_FLAG'
    });
    expect(runSpecializer(ws, ['cargo', 'test', '-p', '--', 'alpha_tests'])).toMatchObject({
      applicable: true,
      matched: false,
      reasonCode: 'DISALLOWED_FLAG'
    });
    expect(runSpecializer(ws, ['cargo', 'test', '-p'])).toMatchObject({
      applicable: true,
      matched: false,
      reasonCode: 'DISALLOWED_FLAG'
    });
    expect(runSpecializer(ws, ['cargo', 'test', '--package=', '--test', 'alpha_tests'])).toMatchObject({
      applicable: true,
      matched: false,
      reasonCode: 'DISALLOWED_FLAG'
    });
  });
});
