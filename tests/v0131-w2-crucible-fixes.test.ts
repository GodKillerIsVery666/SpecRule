import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { extractCliNextStep } from '../src/core/mcp/cli-error-extract.js';
import { extractCliMcpErrorMeta } from '../src/core/mcp/cli-error-extract.js';
import { McpToolExecutor } from '../src/core/mcp/executor.js';
import { MCP_TOOL_DEFINITIONS, listPublicMcpTools } from '../src/core/mcp/tools.js';
import { probeReferencesProdCode } from '../src/core/probe-runner/import-guard.js';
import { hasRustPackageManifest } from '../src/core/probe-runner/mount-helpers.js';
import { extractInvariantsAndKeywords } from '../src/core/spec-index/helpers.js';
import { updateSpecIndex } from '../src/core/spec-index/store-sync.js';
import { buildEffectiveEntries } from '../src/core/spec-index/store-sync.js';

const tmpDirs: string[] = [];
function mkTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.13.1-w2: MCP terminal handoff, spec-index keyword hygiene & W1 residual LOWs', () => {
  it('[S1] MCP PROBE_EVIDENCE_REQUIRED returns non-actionable handoff and never exposes specrule_probe', async () => {
    // Blind isolation invariant: MCP must NEVER expose specrule_probe
    const toolNames = listPublicMcpTools(false).map((t) => t.name);
    expect(toolNames).not.toContain('specrule_probe');
    const finishDef = MCP_TOOL_DEFINITIONS.find((t) => t.name === 'specrule_finish');
    expect(finishDef?.description).toMatch(/probe/i);
    expect(finishDef?.description).toMatch(/CLI|terminal|subagent|does not execute/i);

    // Structured CLI error extraction for PROBE_EVIDENCE_REQUIRED & sibling loop-prone codes
    const probeNext = extractCliNextStep(
      { strictProbeRequired: true, next: '1) run specrule probe chg1 2) re-run specrule finish chg1' },
      'PROBE_EVIDENCE_REQUIRED'
    );
    expect(probeNext).toMatch(/do not retry|never retry/i);
    expect(probeNext).toMatch(/specrule probe/i);

    const escNext = extractCliNextStep(
      { escalated: true, next: 'Upgrade complete' },
      'QUICK_ESCALATION_REQUIRED'
    );
    expect(escNext).toMatch(/specrule_finish/i);
    expect(escNext).toMatch(/full/i);

    const boundaryNext = extractCliNextStep(
      { boundaryCheckRequired: true },
      'QUICK_BOUNDARY_CHECK_REQUIRED'
    );
    expect(boundaryNext).toMatch(/notes/i);

    const redNoCmdNext = extractCliNextStep(
      { error: { code: 'RED_RECEIPT_INVALID', message: 'RED_RECEIPT_INVALID: No test command configured.' } },
      'RED_RECEIPT_INVALID'
    );
    expect(redNoCmdNext).toMatch(/verification\.testCommand/i);
    expect(redNoCmdNext).toMatch(/--trust/i);

    // Real McpToolExecutor end-to-end structuredContent check using a fake CLI stub emitting PROBE_EVIDENCE_REQUIRED
    const repo = mkTmpDir('sr-w2-mcp-');
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\n', 'utf8');
    const stubBin = path.join(repo, 'fake-cli.mjs');
    fs.writeFileSync(
      stubBin,
      `console.log(JSON.stringify({ ok: false, strictProbeRequired: true, code: "PROBE_EVIDENCE_REQUIRED", message: "PROBE_EVIDENCE_REQUIRED: run specrule probe chg-1", next: "run specrule probe chg-1 then specrule finish chg-1" }));\nprocess.exit(2);\n`,
      'utf8'
    );
    const repoReal = fs.realpathSync.native(repo);
    const exec = new McpToolExecutor(repoReal, stubBin);
    const res = await exec.executeGovernedWrite(
      'specrule_finish',
      { changeId: 'chg-1' },
      { effectiveCwd: repoReal, anchorBaseReal: repoReal },
      1
    );
    expect(res.isError).toBe(true);
    expect(res.structuredContent.code).toBe('PROBE_EVIDENCE_REQUIRED');
    expect(res.structuredContent.mcpActionable).toBe(false);
    expect(res.structuredContent.mcpNoProbeExecution).toBe(true);
    expect(String(res.structuredContent.next ?? '')).toMatch(/do not retry|never retry/i);
  });

  it('[S2] recoverable MCP verification errors stay actionable without mcpActionable=false', async () => {
    const repo = mkTmpDir('sr-w2-mcp-ok-');
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\n', 'utf8');
    const stubBin = path.join(repo, 'fake-cli-fail.mjs');
    fs.writeFileSync(
      stubBin,
      `console.log(JSON.stringify({ allPassed: false, commands: [{ label: "Test", passed: false, exitCode: 1, outputTail: "AssertionError: 1 !== 2" }] }));\nprocess.exit(1);\n`,
      'utf8'
    );
    const repoReal = fs.realpathSync.native(repo);
    const exec = new McpToolExecutor(repoReal, stubBin);
    const res = await exec.executeGovernedWrite(
      'specrule_verify',
      { changeId: 'chg-2' },
      { effectiveCwd: repoReal, anchorBaseReal: repoReal },
      2
    );
    expect(res.isError).toBe(true);
    expect(res.structuredContent.code).toBe('VERIFY_COMMAND_FAILED');
    expect(res.structuredContent.mcpActionable).toBeUndefined();
    expect(res.structuredContent.mcpNoProbeExecution).toBeUndefined();
  });

  it('[S3] spec-index filters generic stopwords/extensions and evicts deleted renamed paths from keywords', () => {
    const md = [
      '# discount-core Specification',
      'Touches `src/discount.mjs` and `src/promo-engine.mjs`.',
      '## Invariants',
      '- Discount percentage MUST stay in [0, 50].',
      '## Requirements',
      '### Requirement: Subtotal and Tax API with JWT',
      'Uses `src/promo-engine.mjs`, `jwt`, and `api` tokens for tax calculation.'
    ].join('\n');

    const extracted = extractInvariantsAndKeywords('discount-core', md);
    expect(extracted.keywords).not.toContain('and');
    expect(extracted.keywords).not.toContain('with');
    expect(extracted.keywords).not.toContain('for');
    expect(extracted.keywords).not.toContain('core');
    expect(extracted.keywords).not.toContain('src');
    expect(extracted.keywords).not.toContain('mjs');
    // Preserve legitimate 3-letter domain terms
    expect(extracted.keywords).toContain('jwt');
    expect(extracted.keywords).toContain('tax');
    expect(extracted.keywords).toContain('api');
    expect(extracted.keywords).toContain('subtotal');
    expect(extracted.keywords).toContain('discount');

    // End-to-end updateSpecIndex: deleted `src/discount.mjs` stays in aliases, NOT keywords
    const repo = mkTmpDir('sr-w2-idx-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'discount-core'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'promo-engine.mjs'), 'export const applyPromo = () => 0;\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'specrule', 'specs', 'discount-core', 'spec.md'), md, 'utf8');

    const index = updateSpecIndex(repo, {
      changeId: 'rename-promo',
      summary: 'Renamed discount to promo-engine',
      capabilities: ['discount-core'],
      explicitPaths: ['src/promo-engine.mjs']
    });
    const entry = index.capabilities['discount-core']!;
    expect(entry.paths).toContain('src/promo-engine.mjs');
    expect(entry.paths).not.toContain('src/discount.mjs');
    expect(entry.aliases).toContain('src/discount.mjs');
    expect(entry.keywords).not.toContain('src/discount.mjs');
    expect(entry.keywords).toContain('src/promo-engine.mjs');
    expect(entry.keywords).not.toContain('and');
    expect(entry.keywords).not.toContain('mjs');
  });

  it('[S4] rejects whitespace-separated nested Rust paths and non-root package.name decoys while preserving valid root paths', () => {
    const repo = mkTmpDir('sr-w2-rust-lows-');
    fs.mkdirSync(path.join(repo, 'crates', 'core-lib', 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'Cargo.toml'),
      '[workspace]\nmembers = ["crates/*"]\n[workspace.metadata]\npackage.name = "decoy"\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'crates', 'core-lib', 'Cargo.toml'),
      '[package]\nname = "core-lib"\nversion = "0.1.0"\n',
      'utf8'
    );

    // Whitespace / newline after `::` or identifier MUST be rejected
    expect(
      probeReferencesProdCode('#[test] fn t() { let _ = fake_crate:: core_lib::check(); }', repo, 'tests/probe.rs')
    ).toBe(false);
    expect(
      probeReferencesProdCode('#[test] fn t() { let _ = fake_crate\n  ::core_lib::check(); }', repo, 'tests/probe.rs')
    ).toBe(false);
    expect(
      probeReferencesProdCode('#[test] fn t() { let _ = obj. core_lib::check(); }', repo, 'tests/probe.rs')
    ).toBe(false);

    // Valid root-level qualified crate paths MUST still pass
    expect(
      probeReferencesProdCode('#[test] fn t() { let _ = ::core_lib::check(); }', repo, 'tests/probe.rs')
    ).toBe(true);
    expect(
      probeReferencesProdCode('#[test] fn t() { foo( :: core_lib :: check() ); }', repo, 'tests/probe.rs')
    ).toBe(true);

    // [workspace.metadata] package.name = "decoy" MUST NOT register as a root [package]
    expect(hasRustPackageManifest(repo)).toBe(false);

    // Root preamble dotted `package.name = "real"` MUST register as a root [package]
    const rootPkg = mkTmpDir('sr-w2-rust-rootpkg-');
    fs.writeFileSync(path.join(rootPkg, 'Cargo.toml'), 'package.name = "real"\n[dependencies]\n', 'utf8');
    expect(hasRustPackageManifest(rootPkg)).toBe(true);
  });

  it('[S4] preserves keyword-preceded Rust root crate calls (return core_lib:: and return ::core_lib::)', () => {
    const repo = mkTmpDir('sr-w2-rust-kw-');
    fs.mkdirSync(path.join(repo, 'crates', 'core-lib', 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'Cargo.toml'), '[workspace]\nmembers = ["crates/*"]\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'crates', 'core-lib', 'Cargo.toml'),
      '[package]\nname = "core-lib"\nversion = "0.1.0"\n',
      'utf8'
    );
    expect(
      probeReferencesProdCode('#[test] fn t() { return core_lib::check(); }', repo, 'tests/probe.rs')
    ).toBe(true);
    expect(
      probeReferencesProdCode('#[test] fn t() { return ::core_lib::check(); }', repo, 'tests/probe.rs')
    ).toBe(true);
  });

  it('[S1] [S3] [S4] red-team hardening: VERIFY_COMMANDS_UNTRUSTED handoff, buildEffectiveEntries dead-path/casing/traversal guard, and Rust r#/UFCS/type-colon edge cases', () => {
    // 1. Real CLI code VERIFY_COMMANDS_UNTRUSTED maps to mcpActionable=false + terminal trust handoff
    const untrustedPayload = {
      error: {
        code: 'VERIFY_COMMANDS_UNTRUSTED',
        message: 'Verification commands are not trusted yet.'
      }
    };
    expect(extractCliMcpErrorMeta(untrustedPayload, 'VERIFY_COMMANDS_UNTRUSTED')).toEqual({
      mcpActionable: false
    });
    expect(extractCliNextStep(untrustedPayload, 'VERIFY_COMMANDS_UNTRUSTED')).toMatch(/--trust/i);

    // 2. buildEffectiveEntries does NOT resurrect dead paths, preserves mixed-case live paths, and blocks `..` traversal
    const repo = mkTmpDir('sr-w2-redteam-idx-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'auth-lock'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'AuthService.ts'), 'export const check = () => true;\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'auth-lock', 'spec.md'),
      [
        '# auth-lock Specification',
        'Touches `src/OldDead.ts`, `src/AuthService.ts`, and `src/../../outside.ts`.',
        '## Invariants',
        '- Distributed lock must never deadlock.',
        '## Requirements',
        '### Requirement: Rust Lock Guard',
        'Uses `lock` and `rust` checks.'
      ].join('\n'),
      'utf8'
    );
    updateSpecIndex(repo, {
      changeId: 'rename-auth',
      summary: 'Updated auth service',
      capabilities: ['auth-lock'],
      explicitPaths: ['src/AuthService.ts']
    });
    const eff = buildEffectiveEntries(repo);
    const authEntry = eff.entries.find((e) => e.capability === 'auth-lock')!;
    expect(authEntry.keywords).not.toContain('src/olddead.ts');
    expect(authEntry.keywords).not.toContain('src/../../outside.ts');
    expect(authEntry.keywords).toContain('src/authservice.ts');
    expect(authEntry.keywords).toContain('lock');
    expect(authEntry.keywords).toContain('rust');

    // 3. Rust raw-ident `r#return::`, generic/UFCS `>::`, and single-colon `let x: ::core_lib::T`
    const rsRepo = mkTmpDir('sr-w2-redteam-rs-');
    fs.mkdirSync(path.join(rsRepo, 'crates', 'core-lib', 'src'), { recursive: true });
    fs.writeFileSync(path.join(rsRepo, 'Cargo.toml'), '[workspace]\nmembers = ["crates/*"]\n', 'utf8');
    fs.writeFileSync(
      path.join(rsRepo, 'crates', 'core-lib', 'Cargo.toml'),
      '[package]\nname = "core-lib"\nversion = "0.1.0"\n',
      'utf8'
    );
    expect(
      probeReferencesProdCode('#[test] fn t() { let _ = r#return::core_lib::check(); }', rsRepo, 'tests/probe.rs')
    ).toBe(false);
    expect(
      probeReferencesProdCode('#[test] fn t() { let _ = <fake::S as fake::T>::core_lib::check(); }', rsRepo, 'tests/probe.rs')
    ).toBe(false);
    expect(
      probeReferencesProdCode('#[test] fn t() { let _ = fake::Wrap<u8>::core_lib::check(); }', rsRepo, 'tests/probe.rs')
    ).toBe(false);
    expect(
      probeReferencesProdCode('#[test] fn t() { let x: ::core_lib::T = todo!(); }', rsRepo, 'tests/probe.rs')
    ).toBe(true);
    expect(
      probeReferencesProdCode('#[test] fn t() -> ::core_lib::T { todo!() }', rsRepo, 'tests/probe.rs')
    ).toBe(true);
    expect(
      probeReferencesProdCode('#[test] fn t() { match 1 { _ => ::core_lib::check() }; }', rsRepo, 'tests/probe.rs')
    ).toBe(true);
  });
});
