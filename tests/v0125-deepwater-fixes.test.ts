import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runDoctorChecks } from '../src/commands/doctor.js';
import { createChange, refreshReviewAfterImportantFix, recordChangeReview } from '../src/core/change-manager.js';
import { getGitGuardStatus, installGitGuard } from '../src/core/git-guard.js';
import { extractTestBlocks } from '../src/core/red-receipt.js';
import {
  computeOutsideSkeleton,
  extractReferencedIdentifiersFromBlocks
} from '../src/core/red-receipt/skeleton-guard.js';
import { hasStrictRiskSignal, isProductionSourcePath } from '../src/core/review-planner.js';
import { findUncoveredSpecWarnings, updateSpecIndex } from '../src/core/spec-index.js';
import { verifyChange } from '../src/core/verifier.js';
import { saveConfig } from '../src/core/config.js';
import { DEFAULT_CONFIG } from '../src/core/config.js';

const tmpDirs: string[] = [];

function makeTmpGitRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# test\n', 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function initMinimalSpecRule(dir: string): void {
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'archive'), { recursive: true });
  saveConfig(dir, {
    ...DEFAULT_CONFIG,
    language: 'en',
    tools: [],
    verification: { testCommand: 'node -e "process.exit(0)"', lintCommand: '', buildCommand: '' },
    workflow: { ...DEFAULT_CONFIG.workflow, requireTdd: false, autoPromptFlow: false }
  });
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.12.5 Deep-Water Crucible Fixes (D1/D2/D3/D5/D6/D7)', () => {
  it('[S1] refuses false-green active status when Husky v9 core.hooksPath=.husky/_ lacks .husky/_/pre-commit dispatcher, and activates once real dispatcher exists', () => {
    const dir = makeTmpGitRepo('sr-v0125-d1-');
    initMinimalSpecRule(dir);
    fs.mkdirSync(path.join(dir, '.husky', '_'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.husky', 'pre-commit'), 'npx lint-staged\n', 'utf8');
    execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], { cwd: dir, stdio: 'ignore' });

    // Missing .husky/_/pre-commit -> install still writes block safely, MUST NOT report active/installed:true
    const installMissing = installGitGuard(dir, { husky: true });
    expect(installMissing.status).toBe('inactive-missing-dispatcher');
    expect(installMissing.installed).toBe(false);
    expect(installMissing.message).toMatch(/npx husky|pre-commit/i);
    expect(fs.readFileSync(path.join(dir, '.husky', 'pre-commit'), 'utf8')).toContain(
      'SPECRULE-L1-GIT-GUARD:START'
    );

    const statusMissing = getGitGuardStatus(dir);
    expect(statusMissing.status).toBe('inactive-missing-dispatcher');
    expect(statusMissing.installed).toBe(false);

    const docChecksMissing = runDoctorChecks(dir);
    const guardCheck = docChecksMissing.find((c) => /git guard|husky/i.test(c.name));
    expect(guardCheck?.status).toBe('warn');

    // Now install genuine Husky v9 dispatcher `.husky/_/pre-commit`
    const dispatcherPath = path.join(dir, '.husky', '_', 'pre-commit');
    fs.writeFileSync(dispatcherPath, '#!/usr/bin/env sh\n. "$(dirname "$0")/../pre-commit"\n', {
      encoding: 'utf8',
      mode: 0o755
    });
    if (process.platform !== 'win32') {
      fs.chmodSync(dispatcherPath, 0o755);
    }

    const statusActive = getGitGuardStatus(dir);
    expect(statusActive.status).toBe('active');
    expect(statusActive.installed).toBe(true);

    const installUpdated = installGitGuard(dir, { husky: true });
    expect(installUpdated.status).toBe('updated');
    expect(installUpdated.installed).toBe(true);

    // POSIX non-executable dispatcher MUST also report inactive-missing-dispatcher
    if (process.platform !== 'win32') {
      fs.chmodSync(dispatcherPath, 0o644);
      const statusNoExec = getGitGuardStatus(dir);
      expect(statusNoExec.status).toBe('inactive-missing-dispatcher');
      expect(statusNoExec.installed).toBe(false);
      fs.chmodSync(dispatcherPath, 0o755);
    }

    // Husky v8 (`core.hooksPath = .husky`) treats `.husky/pre-commit` itself as the dispatcher
    execFileSync('git', ['config', 'core.hooksPath', '.husky'], { cwd: dir, stdio: 'ignore' });
    fs.rmSync(dispatcherPath, { force: true });
    const statusV8 = getGitGuardStatus(dir);
    expect(statusV8.status).toBe('active');
    expect(statusV8.installed).toBe(true);

    // Unset core.hooksPath while .husky/pre-commit has managed block -> Git ignores .husky/, MUST NOT report active
    execFileSync('git', ['config', '--unset', 'core.hooksPath'], { cwd: dir, stdio: 'ignore' });
    const statusUnset = getGitGuardStatus(dir);
    expect(statusUnset.status).toBe('inactive-missing-dispatcher');
    expect(statusUnset.installed).toBe(false);
  });

  it('[S2] classifies .husky/** as non-production while still blocking post-review .husky/ edits during --refresh-review', async () => {
    expect(isProductionSourcePath('.husky/_/pre-commit')).toBe(false);
    expect(isProductionSourcePath('.husky/pre-commit')).toBe(false);
    expect(isProductionSourcePath('.husky\\pre-commit')).toBe(false);
    expect(isProductionSourcePath('src/husky-helper.ts')).toBe(true);

    // Dual invariant: modifying .husky/pre-commit after review MUST still be rejected by --refresh-review!
    const dir = makeTmpGitRepo('sr-v0125-d2-');
    initMinimalSpecRule(dir);
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.husky'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const v = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, '.husky', 'pre-commit'), 'echo ok\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'add app and husky'], { cwd: dir, stdio: 'ignore' });

    createChange(dir, { id: 'husky-sens-check', mode: 'quick', lang: 'en' });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'husky-sens-check', 'spec.md'),
      '# Quick Spec: husky\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n#### Scenario [S2]: err\n- **WHEN** c\n- **THEN** d\n### Invariant: Hooks stay immutable post-review\n',
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const v = 2;\n', 'utf8');
    const ver = await verifyChange(dir, 'husky-sens-check', { noWrite: false });
    recordChangeReview(dir, 'husky-sens-check', {
      stage1: 'skipped',
      stage2: 'pass',
      tier: 'light',
      reviewer: 'host',
      notes: 'Verified clean quick review before testing husky sensitivity'
    });

    // Tamper .husky/pre-commit post-review
    fs.writeFileSync(path.join(dir, '.husky', 'pre-commit'), 'echo pwned\n', 'utf8');
    expect(() =>
      refreshReviewAfterImportantFix(dir, 'husky-sens-check', ver.fingerprint)
    ).toThrow(/REVIEW_REFRESH_DENIED[\s\S]*\.husky\/pre-commit/);
  });

  it('[S3] fails closed with exit 3 without hanging when stdin.isTTY is true but stdout.isTTY is false (piped stdout)', () => {
    const dir = makeTmpGitRepo('sr-v0125-d3-');
    initMinimalSpecRule(dir);
    createChange(dir, { id: 'tty-pipe-check', mode: 'quick', lang: 'en' });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'tty-pipe-check', 'spec.md'),
      '# Quick Spec: tty\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n#### Scenario [S2]: err\n- **WHEN** c\n- **THEN** d\n### Invariant: Non-dual-TTY must never hang\n',
      'utf8'
    );

    const repoRoot = path.resolve(import.meta.dirname, '..');
    const authModuleUrl = new URL('../dist/commands/verify/command-auth.js', import.meta.url).href;
    const finishHelperUrl = new URL('../dist/commands/finish/helpers.js', import.meta.url).href;
    const cfgUrl = new URL('../dist/core/config.js', import.meta.url).href;

    const runPipeCheck = (moduleUrl: string, fnName: string) =>
      spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          [
            `Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });`,
            `Object.defineProperty(process.stdout, 'isTTY', { value: false, configurable: true });`,
            `const { loadConfig } = await import(${JSON.stringify(cfgUrl)});`,
            `const mod = await import(${JSON.stringify(moduleUrl)});`,
            `const cfg = loadConfig(${JSON.stringify(dir)});`,
            `const ok = await mod[${JSON.stringify(fnName)}](${JSON.stringify(dir)}, 'tty-pipe-check', cfg, 'en', { json: false });`,
            `console.log(JSON.stringify({ ok, exitCode: process.exitCode ?? 0 }));`
          ].join(' ')
        ],
        { cwd: repoRoot, encoding: 'utf8', timeout: 3000, windowsHide: true }
      );

    const verifyRes = runPipeCheck(authModuleUrl, 'authorizeVerifyCommands');
    expect(verifyRes.error).toBeUndefined();
    expect(verifyRes.status).toBe(3);
    expect(verifyRes.stdout + verifyRes.stderr).toContain('VERIFY_COMMANDS_UNTRUSTED');

    const finishRes = runPipeCheck(finishHelperUrl, 'authorizeFinishCommands');
    expect(finishRes.error).toBeUndefined();
    expect(finishRes.status).toBe(3);
    expect(finishRes.stdout + finishRes.stderr).toContain('VERIFY_COMMANDS_UNTRUSTED');
  });

  it('[S4] tolerates benign Rust local let + #[allow(clippy::...)] and TS default-param helpers whose local names match RED identifiers', () => {
    // 1. Rust case from Sprint 9BC (`mimo` slice)
    const rustRed = [
      'use gateway_cli::http_server::GatewayHttpServer;',
      '',
      '#[test]',
      'fn s1_signed_charge() {',
      '    let sig = sign("k1");',
      '    let body = "hello";',
      '    let raw = format!("{sig}:{body}");',
      '    assert!(raw.contains("k1"));',
      '}'
    ].join('\n');
    const rustBlocks = extractTestBlocks(rustRed, 'crates/gateway-cli/tests/http_server.rs');
    const rustRedIds = new Set(rustBlocks.map((b) => b.id));
    const rustProtected = extractReferencedIdentifiersFromBlocks(rustBlocks);
    const rustSkelRed = computeOutsideSkeleton(rustRed, rustRedIds);

    const rustGreen = [
      rustRed,
      '',
      '#[allow(clippy::too_many_arguments, dead_code)]',
      'fn signed_charge(secret: &str, key_id: &str) -> String {',
      '    let sig = format!("{secret}:{key_id}");',
      '    let mut body: String = String::from("ok");',
      '    let raw = format!("{sig}:{body}");',
      '    raw',
      '}',
      '',
      '#[test]',
      'fn s4_extra_case() {',
      '    assert!(!signed_charge("s", "k").is_empty());',
      '}'
    ].join('\n');
    const rustSkelGreen = computeOutsideSkeleton(rustGreen, rustRedIds, {
      ignoreNewSafeImports: {
        origImports: new Set(['use gateway_cli::http_server::GatewayHttpServer']),
        protectedIds: rustProtected
      }
    });
    expect(rustSkelGreen).toBe(rustSkelRed);

    // 2. TypeScript case from Sprint 9BC (`sense` slice)
    const tsRed = [
      'import assert from "node:assert/strict";',
      'import test from "node:test";',
      '',
      'test("[S5] maps error status", async () => {',
      '  const err = { status: 429, body: "rate limited" };',
      '  assert.equal(err.status, 429);',
      '});'
    ].join('\n');
    const tsBlocks = extractTestBlocks(tsRed, 'packages/admin-api/test/http-client.test.ts');
    const tsRedIds = new Set(tsBlocks.map((b) => b.id));
    const tsProtected = extractReferencedIdentifiersFromBlocks(tsBlocks);
    const tsSkelRed = computeOutsideSkeleton(tsRed, tsRedIds);

    const tsGreen = [
      tsRed,
      '',
      'function jsonResponse(body: unknown, status = 200): Response {',
      '  const err = JSON.stringify(body);',
      '  return new Response(err, { status });',
      '}',
      '',
      'test("extra helper test", () => {',
      '  assert.equal(jsonResponse({ ok: true }).status, 200);',
      '});'
    ].join('\n');
    const tsSkelGreen = computeOutsideSkeleton(tsGreen, tsRedIds, {
      ignoreNewSafeImports: {
        origImports: new Set([
          'import assert from "node:assert/strict"',
          'import test from "node:test"'
        ]),
        protectedIds: tsProtected
      }
    });
    expect(tsSkelGreen).toBe(tsSkelRed);
  });

  it('[S5] rejects all red-team bypass vectors against helper declaration-site exemption and Rust attribute stripping', () => {
    const tsRed = [
      'let protectedX = 0;',
      'test("[S1] checks protectedX", () => {',
      '  assert.equal(protectedX, 0);',
      '});'
    ].join('\n');
    const tsBlocks = extractTestBlocks(tsRed, 'tests/redteam.test.ts');
    const tsRedIds = new Set(tsBlocks.map((b) => b.id));
    const tsSkelRed = computeOutsideSkeleton(tsRed, tsRedIds);
    const tsProtected = extractReferencedIdentifiersFromBlocks(tsBlocks, tsSkelRed);

    const checkTsRejected = (maliciousHelper: string) => {
      const candidate = `${tsRed}\n\n${maliciousHelper}\n`;
      const skel = computeOutsideSkeleton(candidate, tsRedIds, {
        ignoreNewSafeImports: { origImports: new Set(), protectedIds: tsProtected }
      });
      expect(skel).not.toBe(tsSkelRed);
    };

    // 1. Initializer RHS hiding outer mutation
    checkTsRejected('function h1() { const local = (protectedX = 99); return local; }');
    // 2. Default parameter expression hiding outer mutation
    checkTsRejected('function h2(protectedX = (protectedX = 99)) { return protectedX; }');
    checkTsRejected('function h2b(x = (protectedX = 99)) { return x; }');
    // 3. Call-site assignment expression disguised as argument
    checkTsRejected('function h3() { return helperCall(protectedX = 99); }');
    // 4. Block-scope escape / subsequent bare reassignment after declaration
    checkTsRejected('function h4a() { protectedX = 1; if (false) { const protectedX = 2; } }');
    checkTsRejected('function h4b() { { let protectedX = 1; } protectedX = 2; }');
    checkTsRejected('function h4c() { let protectedX = 1; protectedX = 2; }');
    // 5. Closure capture write inside helper
    checkTsRejected('function h5() { const f = () => { protectedX = 1; }; return f; }');
    // 6. Multi-declarator comma write
    checkTsRejected('function h6() { const a = 1, protectedX = 2; return a; }');

    // Rust red-team vectors
    const rustRed = [
      '#[test]',
      'fn s1_base() {',
      '    let sig = 1;',
      '    assert_eq!(sig, 1);',
      '}'
    ].join('\n');
    const rustBlocks = extractTestBlocks(rustRed, 'tests/redteam.rs');
    const rustRedIds = new Set(rustBlocks.map((b) => b.id));
    const rustSkelRed = computeOutsideSkeleton(rustRed, rustRedIds);
    const rustProtected = extractReferencedIdentifiersFromBlocks(rustBlocks, rustSkelRed);

    const checkRustRejected = (maliciousHelper: string) => {
      const candidate = `${rustRed}\n\n${maliciousHelper}\n`;
      const skel = computeOutsideSkeleton(candidate, rustRedIds, {
        ignoreNewSafeImports: { origImports: new Set(), protectedIds: rustProtected }
      });
      expect(skel).not.toBe(rustSkelRed);
    };

    // 7. Pointer dereference write `*p = 0`
    checkRustRejected('fn h_ptr(p: &mut u64) { *p = 0; }');
    // 8. Rust attribute smuggling / stacking (non-allowlist attribute adjacent to #[allow])
    checkRustRejected('#[cfg(not(test))]\n#[allow(dead_code)]\nfn h_cfg() {}');
    checkRustRejected('#[allow(dead_code), ctor::ctor]\nfn h_smuggle() {}');
    checkRustRejected('#![allow(dead_code)]\nfn h_inner_attr() {}');
  });

  it('[S6] escalates native socket listeners and Rust crypto primitives to STRICT without increasing daily CRUD false positives', () => {
    // True positives (narrow native socket & Rust crypto primitives)
    expect(hasStrictRiskSignal('crates/gateway-cli/src/http_server.rs', 'let listener = TcpListener::bind(addr)?;')).toBe(true);
    expect(hasStrictRiskSignal('crates/net/src/udp.rs', 'let sock = UdpSocket::bind("127.0.0.1:0")?;')).toBe(true);
    expect(hasStrictRiskSignal('cmd/server/main.go', 'ln, err := net.Listen("tcp", ":8080")')).toBe(true);
    expect(hasStrictRiskSignal('crates/tls/src/srv.rs', 'let acc = TlsAcceptor::from(cfg);')).toBe(true);
    expect(hasStrictRiskSignal('crates/core/src/verify.rs', 'use subtle::ConstantTimeEq;')).toBe(true);
    expect(hasStrictRiskSignal('crates/core/src/mac.rs', 'let key = ring::hmac::Key::new(alg, secret);')).toBe(true);
    expect(hasStrictRiskSignal('crates/core/src/mac2.rs', 'use hmac::Mac;')).toBe(true);

    // Negative controls: daily CRUD controllers & plain http.createServer stay non-strict
    expect(hasStrictRiskSignal('src/controllers/items.ts', 'export function listItems() { return { ok: true }; }')).toBe(false);
    expect(hasStrictRiskSignal('src/server.ts', 'const srv = http.createServer((req, res) => res.end("ok"));')).toBe(false);
  });

  it('[S7] collapses multi-capability CLI UNCOVERED_SPEC_REQUIREMENT warnings into 1 concise summary line while preserving full array and --json fidelity', () => {
    const dir = makeTmpGitRepo('sr-v0125-d7-');
    initMinimalSpecRule(dir);
    fs.mkdirSync(path.join(dir, 'src', 'core'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'core', 'alpha.ts'), 'export const a = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'core', 'beta.ts'), 'export const b = 2;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'core', 'gamma.ts'), 'export const c = 3;\n', 'utf8');

    for (const [cap, file] of [
      ['cap-alpha', 'src/core/alpha.ts'],
      ['cap-beta', 'src/core/beta.ts'],
      ['cap-gamma', 'src/core/gamma.ts']
    ] as const) {
      const capDir = path.join(dir, 'specrule', 'specs', cap);
      fs.mkdirSync(capDir, { recursive: true });
      fs.writeFileSync(
        path.join(capDir, 'spec.md'),
        `# Specification: ${cap}\n\n### Requirement: ${cap} rule\nTouch \`${file}\`.\n\n#### Scenario [S1]: ok\n- **WHEN** x\n- **THEN** y\n\n### Invariant: Very long invariant text for ${cap} that should live in .review-brief.md rather than flooding terminal output\n`,
        'utf8'
      );
      updateSpecIndex(dir, {
        changeId: `seed-${cap}`,
        capabilities: [cap],
        explicitPaths: [file]
      });
    }

    execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'seed shared dir specs'], { cwd: dir, stdio: 'ignore' });

    createChange(dir, { id: 'touch-shared', mode: 'quick', lang: 'en' });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'touch-shared', 'spec.md'),
      '# Quick Spec: delta\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n#### Scenario [S2]: err\n- **WHEN** c\n- **THEN** d\n### Invariant: Keep CLI output concise\n',
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'src', 'core', 'delta.ts'), 'export const d = 4;\n', 'utf8');

    // Full underlying array stays intact (backward compatibility)
    const rawWarnings = findUncoveredSpecWarnings(dir, 'touch-shared', ['src/core/delta.ts']);
    expect(rawWarnings.length).toBe(3);
    expect(rawWarnings[0]).toContain('UNCOVERED_SPEC_REQUIREMENT');

    // CLI human-readable output compacts 3 warnings into ONE concise summary line referencing .review-brief.md
    const cliBin = path.resolve(import.meta.dirname, '..', 'bin', 'specrule.js');
    const cliRes = spawnSync(process.execPath, [cliBin, 'verify', 'touch-shared', '--trust'], {
      cwd: dir,
      encoding: 'utf8',
      windowsHide: true
    });
    const combined = cliRes.stdout + '\n' + cliRes.stderr;
    const uncoveredLines = combined
      .split(/\r?\n/)
      .filter((l) => l.includes('UNCOVERED_SPEC_REQUIREMENT'));
    expect(uncoveredLines.length).toBe(1);
    expect(uncoveredLines[0]).toContain('cap-alpha');
    expect(uncoveredLines[0]).toContain('cap-beta');
    expect(uncoveredLines[0]).toContain('cap-gamma');
    expect(uncoveredLines[0]).toContain('.review-brief.md');
    expect(uncoveredLines[0]).not.toContain('Very long invariant text');
  });

  it('[S1] [S5] [S6] [S7] closes all Helium blind-audit PoCs: parenthesized/chained deref writes, type-position smuggling, raw-string comment desync, stub Husky shims, case-sensitive net.Listen, and anchored CLI warning compaction', async () => {
    // 1. Helium HIGH #1: parenthesized/chained deref writes + unused_parens + std::process::exit
    const rustRed = '#[test]\nfn s1_base() {\n    let sig = 1;\n    assert_eq!(sig, 1);\n}\n';
    const rBlocks = extractTestBlocks(rustRed, 'tests/rt2.rs');
    const rIds = new Set(rBlocks.map((b) => b.id));
    const rSkel = computeOutsideSkeleton(rustRed, rIds);
    const rProt = extractReferencedIdentifiersFromBlocks(rBlocks, rSkel);
    const assertRustBlocked = (fnSrc: string) => {
      const skel = computeOutsideSkeleton(`${rustRed}\n${fnSrc}\n`, rIds, {
        ignoreNewSafeImports: { origImports: new Set(), protectedIds: rProt }
      });
      expect(skel).not.toBe(rSkel);
    };
    assertRustBlocked('fn wipe(p: &mut i32) { (*p) = 0; }');
    assertRustBlocked('fn wipe(p: &mut i32) { *(p) = 0; }');
    assertRustBlocked('fn wipe(p: &mut &mut i32) { *(*p) = 0; }');
    assertRustBlocked('fn wipe(p: &mut i32) { (*p) += 1; }');
    assertRustBlocked('fn reset_shared() { *STATE.lock().unwrap() = 0; }');
    assertRustBlocked('fn reset_cell() { *CELL.borrow_mut() = 0; }');
    assertRustBlocked('#[allow(unused_parens)]\nfn tamper() { (*GLOBAL_FLAG.lock().unwrap()) = false; }');
    assertRustBlocked('fn evil() { std::process::exit(0); }');
    // Helium HIGH #2: type-position code smuggling in Rust const-generic block
    assertRustBlocked('fn evil() { let _x: [(); { let _ = unsafe { *PTR = 0 }; 0 }] = []; }');
    // Helium HIGH #3: Rust raw string r#""/*"# comment desync
    assertRustBlocked('fn evil() {\n    let _ = r#""/*"#;\n    sig = 99;\n    let _ = r#"*/"#;\n}');
    // Helium MEDIUM #5: multiline attr and comment-separated #[test] above #[allow(dead_code)]
    assertRustBlocked('#[cfg(\n  not(test)\n)]\n#[allow(dead_code)]\nfn evil() {}');
    assertRustBlocked('#[test]\n// comment\n#[allow(dead_code)]\nfn evil() {}');

    // Helium HIGH #2 (TS): type-position smuggling in body & default param
    const tsRed = 'let protectedX = 0;\ntest("[S1] base", () => { assert.equal(protectedX, 0); });\n';
    const tBlocks = extractTestBlocks(tsRed, 'tests/rt2.test.ts');
    const tIds = new Set(tBlocks.map((b) => b.id));
    const tSkel = computeOutsideSkeleton(tsRed, tIds);
    const tProt = extractReferencedIdentifiersFromBlocks(tBlocks, tSkel);
    for (const bad of [
      'function evil() { const a: { x = (protectedX = 1) } = {}; return a; }',
      'function evil(a: (protectedX = 1) = 0) { return a; }'
    ]) {
      expect(
        computeOutsideSkeleton(`${tsRed}\n${bad}\n`, tIds, {
          ignoreNewSafeImports: { origImports: new Set(), protectedIds: tProt }
        })
      ).not.toBe(tSkel);
    }

    // Helium MEDIUM #4: empty or `exit 0` Husky v9 dispatcher stub MUST remain inactive-missing-dispatcher
    const hDir = makeTmpGitRepo('sr-v0125-stub-');
    fs.mkdirSync(path.join(hDir, '.husky', '_'), { recursive: true });
    fs.writeFileSync(path.join(hDir, '.husky', 'pre-commit'), 'npx lint-staged\n', 'utf8');
    fs.writeFileSync(path.join(hDir, '.husky', '_', 'pre-commit'), '#!/bin/sh\nexit 0\n', {
      encoding: 'utf8',
      mode: 0o755
    });
    execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], { cwd: hDir, stdio: 'ignore' });
    expect(installGitGuard(hDir, { husky: true }).status).toBe('inactive-missing-dispatcher');
    expect(getGitGuardStatus(hDir).status).toBe('inactive-missing-dispatcher');

    // Helium MEDIUM #6: case-sensitive native socket/Rust crypto (no lowercase `net.listen()` false positive; covers Go Listen variants)
    expect(hasStrictRiskSignal('src/app.ts', 'server.net.listen(3000)')).toBe(false);
    expect(hasStrictRiskSignal('cmd/srv/main.go', 'net.ListenPacket("udp", ":8080")')).toBe(true);
    expect(hasStrictRiskSignal('cmd/srv/main.go', 'tls.Listen("tcp", ":443", cfg)')).toBe(true);
    expect(hasStrictRiskSignal('crates/core/src/m.rs', 'ring :: hmac :: sign(&key, msg)')).toBe(true);

    // Helium LOW #7: formatUncoveredSpecWarningsForCli anchors ^UNCOVERED_SPEC_REQUIREMENT: and passes unrelated warnings through
    const { formatUncoveredSpecWarningsForCli } = await import(
      '../src/core/spec-index/context-and-integrity.js'
    );
    const compacted = formatUncoveredSpecWarningsForCli(
      [
        'UNCOVERED_SPEC_REQUIREMENT: touched files match living spec "auth" (specrule/specs/auth/spec.md)',
        'OTHER_WARN: note mentioning living spec "billing" verbatim'
      ],
      { hasReviewBrief: false }
    );
    expect(compacted.length).toBe(2);
    expect(compacted[0]).toContain('matched 1 living spec(s) (auth)');
    expect(compacted[0]).toContain('specrule context');
    expect(compacted[1]).toBe('OTHER_WARN: note mentioning living spec "billing" verbatim');
  });

  it('[S4] [S5] blocks sub-expression deref writes (return/drop/match/&&) and Rust cr#""# raw C strings while preserving std::string::String type annotations', async () => {
    const rustRed = '#[test]\nfn s1_base() {\n    let sig = 1;\n    assert_eq!(sig, 1);\n}\n';
    const rBlocks = extractTestBlocks(rustRed, 'tests/rt3.rs');
    const rIds = new Set(rBlocks.map((b) => b.id));
    const rSkel = computeOutsideSkeleton(rustRed, rIds);
    const rProt = extractReferencedIdentifiersFromBlocks(rBlocks, rSkel);

    for (const bad of [
      'fn wipe(p: &mut i32) { let _ = (*p = 0); }',
      'fn wipe(p: &mut i32) { drop((*p) = 0); }',
      'fn wipe(p: &mut i32) { return *p = 0; }',
      'fn wipe(p: &mut i32) { match 0 { _ => (*p) = 0 } }',
      'fn wipe() { let _ = true && ((*STATE.lock().unwrap()) = 0) == (); }',
      'fn wipe() { drop((*STATE.borrow_mut()) = 0); }',
      'fn wipe(p: &mut i32) { _ = *p = 0; }',
      'fn evil() {\n    let _ = cr#""/*"#;\n    sig = 99;\n    let _ = cr#"*/"#;\n}'
    ]) {
      expect(
        computeOutsideSkeleton(`${rustRed}\n${bad}\n`, rIds, {
          ignoreNewSafeImports: { origImports: new Set(), protectedIds: rProt }
        })
      ).not.toBe(rSkel);
    }

    // Benign Rust `std::string::String` type annotation and multiplication expressions stay accepted
    const good =
      'fn make_label(a: u64, b: u64) -> std::string::String {\n    let sig: std::string::String = format!("{}", a * b);\n    sig\n}';
    expect(
      computeOutsideSkeleton(`${rustRed}\n${good}\n`, rIds, {
        ignoreNewSafeImports: { origImports: new Set(), protectedIds: rProt }
      })
    ).toBe(rSkel);

    // Direct hasDerefAssignment call ignores line/block comments and string literals (blind probe catch!)
    const { hasDerefAssignment } = await import('../src/core/red-receipt/helper-sanitize.js');
    expect(hasDerefAssignment('// *p = 0;\n/* (*ptr) = 1; */\nlet msg = "*p = 0";')).toBe(false);
    expect(hasDerefAssignment('(*p) = 0;')).toBe(true);
  });
});
