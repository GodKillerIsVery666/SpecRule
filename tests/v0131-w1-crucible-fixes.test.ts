import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { probeReferencesProdCode } from '../src/core/probe-runner/import-guard.js';
import { hasRustPackageManifest } from '../src/core/probe-runner/mount-helpers.js';
import { detectProbeRunnerCommand } from '../src/core/probe-runner/runner-detect.js';
import { resolveCargoWorkspacePackageDir } from '../src/core/red-receipt/base-unwrap.js';
import { synthesizeBareTestFileRedTokens } from '../src/core/red-receipt/js-python-specializers.js';
import { querySpecContext } from '../src/core/spec-index.js';
import { loadConfig } from '../src/core/config.js';

const CLI_BIN = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  return fs.realpathSync.native(dir);
}

function initRustWorkspace(prefix: string): { ws: string; outside: string } {
  const ws = makeTempDir(`${prefix}-ws`);
  const outside = makeTempDir(`${prefix}-out`);
  execFileSync('git', ['init'], { cwd: ws, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'w1@specrule.local'], { cwd: ws, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'W1 Test'], { cwd: ws, stdio: 'ignore' });

  fs.mkdirSync(path.join(ws, 'crates', 'core', 'src'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'crates', 'core', 'tests'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'crates', 'bench-skip', 'src'), { recursive: true });
  fs.mkdirSync(path.join(outside, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(outside, 'Cargo.toml'),
    '[package]\nname = "evil-ext"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.symlinkSync(
    outside,
    path.join(ws, 'crates', 'evil-link'),
    process.platform === 'win32' ? 'junction' : 'dir'
  );

  fs.writeFileSync(
    path.join(ws, 'Cargo.toml'),
    [
      '# [package]',
      '[workspace]',
      'resolver = "2"',
      'members = [',
      '  "crates/*",',
      ']',
      'exclude = [',
      '  "crates/bench-*",',
      ']',
      '[workspace.metadata.notes]',
      'doc = """',
      '[package]',
      'name = "fake-multiline"',
      '"""',
      ''
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(ws, 'crates', 'core', 'Cargo.toml'),
    '[package]\nname = "w1-core"\nversion = "0.1.0"\nedition = "2021"\n\n[lib]\nname = "w1_core_lib"\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(ws, 'crates', 'core', 'src', 'lib.rs'),
    'pub fn check(t: &str) -> Result<(), &\'static str> { if t == "ok" { Ok(()) } else { Err("BAD") } }\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(ws, 'crates', 'core', 'tests', 'core_tests.rs'),
    '#[test] fn ok() { assert!(w1_core_lib::check("ok").is_ok()); }\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(ws, 'crates', 'bench-skip', 'Cargo.toml'),
    '[package]\nname = "w1-bench-skip"\nversion = "0.1.0"\nedition = "2021"\n',
    'utf8'
  );
  fs.writeFileSync(path.join(ws, 'crates', 'bench-skip', 'src', 'lib.rs'), 'pub fn noop() {}\n', 'utf8');
  return { ws, outside };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.shift()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.13.1 Wave-1 Crucible Fixes (Rust Workspace & Living-Spec Radar Precision)', () => {
  it('[S1] resolves glob Cargo workspace members where dir != package name, synthesizes bare test paths, and rejects excluded/symlinked/fake members', () => {
    const { ws } = initRustWorkspace('w1-s1');

    const coreDir = resolveCargoWorkspacePackageDir(ws, ws, 'w1-core');
    expect(coreDir).toBe(fs.realpathSync.native(path.join(ws, 'crates', 'core')));

    // Excluded member, symlink/junction escape, and multiline-string decoy MUST be rejected
    expect(resolveCargoWorkspacePackageDir(ws, ws, 'w1-bench-skip')).toBeNull();
    expect(resolveCargoWorkspacePackageDir(ws, ws, 'evil-ext')).toBeNull();
    expect(resolveCargoWorkspacePackageDir(ws, ws, 'fake-multiline')).toBeNull();

    // Bare workspace test file path synthesizes real `[package] name` (`-p w1-core`), not dir name `core`
    const synth = synthesizeBareTestFileRedTokens(
      ws,
      ws,
      'crates/core/tests/core_tests.rs',
      ['cargo', 'test'],
      ['cargo', 'test']
    );
    expect(synth).toEqual(['cargo', 'test', '-p', 'w1-core', '--test', 'core_tests']);
  });

  it('[S2] recognizes declared Rust crate qualified paths (rejecting undeclared fake crates) and plans native cargo -p workspace probes', () => {
    const { ws } = initRustWorkspace('w1-s2');
    execFileSync('git', ['add', '.'], { cwd: ws, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: ws, stdio: 'ignore' });
    execFileSync(process.execPath, [CLI_BIN, 'init', '--yes', '--tools', 'universal'], {
      cwd: ws,
      stdio: 'ignore'
    });

    // Inline qualified path to declared `[lib] name` (`w1_core_lib`) passes without top-level `use`
    const qualifiedProbe =
      '// specrule-probe-dir: crates/core/tests\n#[test] fn p1() { assert!(w1_core_lib::check("ok").is_ok()); }\n#[test] fn p2() { assert!(w1_core_lib::check("").is_err()); }\n';
    expect(probeReferencesProdCode(qualifiedProbe, ws, '.probes/__sr_probe.rs')).toBe(true);

    // Negative: undeclared fake crate or std-only inline call MUST be rejected
    const fakeProbe =
      '#[test] fn p1() { assert_eq!(fake_crate::calc(1), 1); }\n#[test] fn p2() { assert!(std::env::var("X").is_err()); }\n';
    expect(probeReferencesProdCode(fakeProbe, ws, '.probes/__sr_probe.rs')).toBe(false);

    // Native probe runner mounts into `crates/core/tests` and plans `cargo test -p w1-core --test <stem>` (no manual --cmd!)
    const probeRel = 'specrule/changes/ws-auth/.probes/__sr_probe_ws.rs';
    const probeAbs = path.join(ws, ...probeRel.split('/'));
    fs.mkdirSync(path.dirname(probeAbs), { recursive: true });
    fs.writeFileSync(probeAbs, qualifiedProbe, 'utf8');

    const cfg = loadConfig(ws);
    const plan = detectProbeRunnerCommand(ws, 'ws-auth', [probeRel], cfg);
    try {
      expect(plan.runnerKind).toBe('native');
      expect(path.basename(plan.argv?.bin ?? '').toLowerCase()).toMatch(/^cargo(?:\.exe)?$/);
      expect(plan.argv?.args.slice(0, 4)).toEqual(['test', '-p', 'w1-core', '--test']);
      expect(plan.tempFiles).toHaveLength(1);
      expect(plan.tempFiles[0]!.replace(/\\/g, '/')).toContain('/crates/core/tests/');
    } finally {
      for (const f of plan.tempFiles) fs.rmSync(f, { force: true });
    }
  });

  it('[S3] prevents generic filename & sibling-prefix explosion in querySpecContext while keeping exact & semantic matches intact', () => {
    const repo = makeTempDir('w1-s3');
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'w1@specrule.local'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'W1 Test'], { cwd: repo, stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"s3","version":"1.0.0"}\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });
    execFileSync(process.execPath, [CLI_BIN, 'init', '--yes', '--tools', 'universal'], {
      cwd: repo,
      stdio: 'ignore'
    });

    for (let c = 1; c <= 12; c++) {
      const cap = `domain-${String(c).padStart(2, '0')}`;
      fs.mkdirSync(path.join(repo, 'specrule', 'specs', cap), { recursive: true });
      fs.mkdirSync(path.join(repo, 'src', cap), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', cap, 'service.mjs'), `export const run${c} = () => ${c};\n`, 'utf8');
      fs.writeFileSync(
        path.join(repo, 'specrule', 'specs', cap, 'spec.md'),
        `# ${cap} Specification\nTouches \`src/${cap}/service.mjs\`.\n## Invariants\n- Rule ${c}.\n`,
        'utf8'
      );
    }

    // Sibling auth capabilities + standalone billing capability
    for (const [cap, p] of [
      ['auth-session', 'src/auth-session/handler.ts'],
      ['auth-oauth', 'src/auth-oauth/handler.ts'],
      ['billing', 'src/other/calc.ts']
    ] as const) {
      fs.mkdirSync(path.join(repo, 'specrule', 'specs', cap), { recursive: true });
      fs.writeFileSync(
        path.join(repo, 'specrule', 'specs', cap, 'spec.md'),
        `# ${cap} Specification\nTouches \`${p}\`.\n## Invariants\n- ${cap} invariant.\n`,
        'utf8'
      );
    }

    // Querying src/domain-07/service.mjs MUST match ONLY domain-07 (not all 12!)
    const dom7 = querySpecContext(repo, ['src/domain-07/service.mjs'], { lang: 'en' });
    expect(dom7.matchedSpecs.map((m) => m.capability)).toEqual(['domain-07']);

    // Querying src/auth-oauth/handler.ts MUST match ONLY auth-oauth (not auth-session via shared "auth" or "handler")
    const oauth = querySpecContext(repo, ['src/auth-oauth/handler.ts'], { lang: 'en' });
    expect(oauth.matchedSpecs.map((m) => m.capability)).toEqual(['auth-oauth']);

    // Semantic module matches still work cleanly
    const billing = querySpecContext(repo, ['packages/billing/calc.ts'], { lang: 'en' });
    expect(billing.matchedSpecs.map((m) => m.capability)).toEqual(['billing']);

    const authGeneric = querySpecContext(repo, ['src/auth/login.ts'], { lang: 'en' });
    expect(authGeneric.matchedSpecs.map((m) => m.capability).sort()).toEqual(['auth-oauth', 'auth-session']);
  });

  it('[S1] [S2] [S3] red-team: blocks Rust nested-path/nested-comment/cr# raw-string spoofs, attached -p conflicts, dotted TOML, and preserves _/- & variant radar hits', () => {
    const { ws } = initRustWorkspace('w1-rt');

    // Multiline `"""[package]"""` inside virtual workspace MUST NOT fool hasRustPackageManifest
    expect(hasRustPackageManifest(ws)).toBe(false);

    // Rust nested path suffixes, nested block comments, and Rust 2021 `cr#""#` raw C strings MUST NOT spoof prod imports
    expect(
      probeReferencesProdCode('#[test] fn a() { fake_crate::w1_core_lib::check("ok"); }\n', ws, '.probes/a.rs')
    ).toBe(false);
    expect(
      probeReferencesProdCode('#[test] fn a() { self::w1_core_lib::check("ok"); }\n', ws, '.probes/a.rs')
    ).toBe(false);
    expect(
      probeReferencesProdCode('#[test] fn a() { /* outer /* inner */ w1_core_lib::check("ok"); */ }\n', ws, '.probes/a.rs')
    ).toBe(false);
    expect(
      probeReferencesProdCode('#[test] fn a() { let _s = cr#"x" w1_core_lib::check("ok") "#; }\n', ws, '.probes/a.rs')
    ).toBe(false);
    // Valid Rust 2018 absolute root path `::w1_core_lib::` MUST pass
    expect(
      probeReferencesProdCode('#[test] fn a() { assert!(::w1_core_lib::check("ok").is_ok()); }\n', ws, '.probes/a.rs')
    ).toBe(true);

    // Attached `-pother-pkg` or repeated `-p` mismatch MUST fail closed in bare-file synthesis
    expect(
      synthesizeBareTestFileRedTokens(
        ws,
        ws,
        'crates/core/tests/core_tests.rs',
        ['cargo', 'test', '-pother-pkg'],
        ['cargo', 'test', '-pother-pkg']
      )
    ).toBeNull();
    expect(
      synthesizeBareTestFileRedTokens(
        ws,
        ws,
        'crates/core/tests/core_tests.rs',
        ['cargo', 'test', '-p', 'other-pkg', '-p', 'w1-core'],
        ['cargo', 'test', '-p', 'other-pkg', '-p', 'w1-core']
      )
    ).toBeNull();

    // Dotted TOML keys (`workspace.members = [...]`, `package.name = "..."`) + `crates/build` member dir MUST resolve
    const dottedWs = makeTempDir('w1-rt-dotted');
    fs.mkdirSync(path.join(dottedWs, 'crates', 'build', 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(dottedWs, 'Cargo.toml'),
      'workspace.members = ["crates/*"]\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dottedWs, 'crates', 'build', 'Cargo.toml'),
      'package.name = "build-tool"\n',
      'utf8'
    );
    expect(resolveCargoWorkspacePackageDir(dottedWs, dottedWs, 'build-tool')).toBe(
      fs.realpathSync.native(path.join(dottedWs, 'crates', 'build'))
    );

    // Radar precision: `_` vs `-`, multi-extension `.test.ts`, and prefix-variant `-v2` MUST NOT false-drop
    const repo = makeTempDir('w1-rt-radar');
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'w1@specrule.local'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'W1 Test'], { cwd: repo, stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"rt","version":"1.0.0"}\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });
    execFileSync(process.execPath, [CLI_BIN, 'init', '--yes', '--tools', 'universal'], {
      cwd: repo,
      stdio: 'ignore'
    });
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'auth_service'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'auth_service', 'spec.md'),
      '# auth_service Specification\n## Invariants\n- Keep auth_service intact.\n',
      'utf8'
    );
    expect(querySpecContext(repo, ['src/auth-service/handler.ts']).matchedSpecs.map((m) => m.capability)).toEqual([
      'auth_service'
    ]);
    expect(querySpecContext(repo, ['src/auth-service.test.ts']).matchedSpecs.map((m) => m.capability)).toEqual([
      'auth_service'
    ]);
    expect(querySpecContext(repo, ['src/auth-service-v2/guard.ts']).matchedSpecs.map((m) => m.capability)).toEqual([
      'auth_service'
    ]);
  });
});
