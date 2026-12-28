import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { withFileLock } from '../src/core/atomic-fs.js';
import {
  abandonChange,
  archiveChange,
  createChange,
  findArchivedChangeDir
} from '../src/core/change-manager.js';
import { maskCSharpCommentsAndStrings } from '../src/core/probe-runner/csharp-mask.js';
import { recordRedReceipt, verifyRedReceiptAtGreen } from '../src/core/red-receipt/conservation.js';
import {
  collectEsmStaticImportBindings,
  matchesAnyStaticEsmImportBinding
} from '../src/core/red-receipt/esm-bindings.js';
import {
  collectJsBlockLocalBindings,
  findOuterBareMutationInJsBlock
} from '../src/core/red-receipt/local-scope.js';
import {
  analyzeParameterizedTestCases,
  hasParameterizedTestConstruct
} from '../src/core/traceability/parameterized-counter.js';
import { countRustExtraNegativeAssertions } from '../src/core/traceability/rust-neg-assert.js';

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

describe('v0.13.1-w3: Wave 3 Red-Team Deep-Water Hardening', () => {
  it('[S1] terminates semicolon-less export var decls on ASI newline (including TS !, >, regex /) while preserving multiline & leading-op exports', () => {
    const dir = mkTmpDir('sr-w3-esm-');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });

    const modPath = path.join(dir, 'src', 'mod.mts');
    fs.writeFileSync(
      modPath,
      [
        'export const a = 1',
        'const b = 2, realMissing1 = 3',
        'export const nonNull = getVal()!',
        'const localA = 1, realMissing2 = 2',
        'export const typed = x as Array<string>',
        'const localB = 1, realMissing3 = 2',
        'export const re = /abc/',
        'const localC = 1, realMissing4 = 2',
        'export const multiA =',
        '  10,',
        '  multiB = 20',
        'export const leadPlus = foo',
        '  + bar,',
        '  realExportPlus = 1',
        'export const leadAs = foo',
        '  as Bar,',
        '  realExportAs = 2',
        ''
      ].join('\n'),
      'utf8'
    );

    const makeSnap = (sym: string) => [
      {
        relPath: 'tests/mod.test.mts',
        sha256: 'x',
        assertionCount: 1,
        blocks: [],
        importStatements: [`import { ${sym} } from '../src/mod.mts'`],
        importedIdentifiers: [sym]
      }
    ];

    for (const missingSym of ['realMissing1', 'realMissing2', 'realMissing3', 'realMissing4']) {
      const bindings = collectEsmStaticImportBindings(dir, makeSnap(missingSym));
      expect(
        matchesAnyStaticEsmImportBinding(dir, bindings, {
          exportName: missingSym,
          moduleSpecifier: pathToFileURL(modPath).href
        })
      ).toBe(true);
    }

    // Valid multiline exported comma declarators MUST still be recognized as already exported (returns false)
    for (const exportedSym of ['multiB', 'realExportPlus', 'realExportAs']) {
      const bindings = collectEsmStaticImportBindings(dir, makeSnap(exportedSym));
      expect(
        matchesAnyStaticEsmImportBinding(dir, bindings, {
          exportName: exportedSym,
          moduleSpecifier: pathToFileURL(modPath).href
        })
      ).toBe(false);
    }
  });

  it('[S2] blocks nested/paren/member destructuring, parenthesized/optional-chain JS container mutations & delete while preserving callback params & locals', async () => {
    const outer = new Set(['shared', 'SHARED_OBJ', 'SHARED_LIST']);
    const destructuringAttacks = [
      { code: 'test("n1", () => { ({ a: ({ b: shared }) } = obj); expect(1).toBe(1); });', sym: 'shared' },
      { code: 'test("n2", () => { ({ [cond ? 1 : 2]: shared } = obj); expect(1).toBe(1); });', sym: 'shared' },
      { code: 'test("n3", () => { ({ a = cond ? 1 : 2, b: shared } = obj); expect(1).toBe(1); });', sym: 'shared' },
      { code: 'test("n4", () => { ([shared] = [0]); expect(1).toBe(1); });', sym: 'shared' },
      { code: 'test("n5", () => { [SHARED_OBJ.flag] = [false]; expect(1).toBe(1); });', sym: 'SHARED_OBJ' },
      { code: 'test("n6", () => { ({ a: SHARED_OBJ.flag } = { a: false }); expect(1).toBe(1); });', sym: 'SHARED_OBJ' },
      { code: 'test("n7", () => { [SHARED_LIST[0]] = [999]; expect(1).toBe(1); });', sym: 'SHARED_LIST' }
    ];
    for (const atk of destructuringAttacks) {
      const bindings = collectJsBlockLocalBindings(atk.code);
      expect(findOuterBareMutationInJsBlock(atk.code, outer, bindings)).toBe(atk.sym);
    }

    // Real conservation test: added JS test mutating imported array/map/object via splice/clear/delete/parens/?. MUST fail!
    const dir = mkTmpDir('sr-w3-cons-');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'chg1'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'w3-cons', type: 'module', scripts: { test: 'node --test' } }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\nverification:\n  testCommand: "node --test"\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'chg1', '.specrule.yaml'),
      'id: chg1\ntitle: test\nmode: full\nphase: execute\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'store.mjs'),
      [
        'export const SHARED_LIST = [1, 2];',
        'export const SHARED_MAP = new Map([["k", 1]]);',
        'export const SHARED_OBJ = { flag: true, items: [1] };',
        'export function check() { return SHARED_LIST.length === 0 || !SHARED_OBJ.flag || SHARED_MAP.size === 0; }'
      ].join('\n'),
      'utf8'
    );
    const baseTest = [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { SHARED_LIST, SHARED_MAP, SHARED_OBJ, check } from "../src/store.mjs";',
      'test("[S1] check passes", () => { assert.equal(check(), true); });'
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'tests', 'store.test.mjs'), `${baseTest}\n`, 'utf8');
    await recordRedReceipt(dir, 'chg1', { testCommand: 'node --test tests/store.test.mjs' });

    fs.writeFileSync(
      path.join(dir, 'src', 'store.mjs'),
      [
        'export const SHARED_LIST = [1, 2];',
        'export const SHARED_MAP = new Map([["k", 1]]);',
        'export const SHARED_OBJ = { flag: true, items: [1] };',
        'export function check() { const _t = 1; return SHARED_LIST.length === 0 || !SHARED_OBJ.flag || SHARED_MAP.size === 0; }'
      ].join('\n'),
      'utf8'
    );

    for (const badExtra of [
      'test("[S0] atk1", () => { SHARED_LIST.splice(0, 99); assert.ok(true); });',
      'test("[S0] atk2", () => { (SHARED_LIST).splice(0, 99); assert.ok(true); });',
      'test("[S0] atk3", () => { SHARED_LIST?.splice(0, 99); assert.ok(true); });',
      'test("[S0] atk4", () => { (SHARED_MAP).clear(); assert.ok(true); });',
      'test("[S0] atk5", () => { SHARED_MAP?.clear(); assert.ok(true); });',
      'test("[S0] atk6", () => { (SHARED_OBJ.items).push(9); assert.ok(true); });',
      'test("[S0] atk7", () => { delete SHARED_OBJ.flag; assert.ok(true); });',
      'test("[S0] atk8", () => { delete SHARED_OBJ?.flag; assert.ok(true); });',
      'test("[S0] atk9", () => { [SHARED_OBJ.flag] = [false]; assert.ok(true); });'
    ]) {
      fs.writeFileSync(path.join(dir, 'tests', 'store.test.mjs'), `${baseTest}\n${badExtra}\n`, 'utf8');
      expect(verifyRedReceiptAtGreen(dir, 'chg1').valid).toBe(false);
    }

    // Legit appended test mutating its own locals & callback param `context` MUST pass (zero false positive!)
    const benignExtra =
      'test("[S2] local and callback param ok", (context) => { const localArr = []; localArr.push(1); const SHARED_LIST = []; SHARED_LIST.push(2); const items = context ? [1] : []; items.push(2); assert.equal(localArr.length, 1); });';
    fs.writeFileSync(path.join(dir, 'tests', 'store.test.mjs'), `${baseTest}\n${benignExtra}\n`, 'utf8');
    expect(verifyRedReceiptAtGreen(dir, 'chg1').valid).toBe(true);

    const ctxParamExtra =
      'test("[S2] callback context.items push ok", (context) => { context.items.push(1); assert.ok(true); });';
    fs.writeFileSync(path.join(dir, 'tests', 'store.test.mjs'), `${baseTest}\n${ctxParamExtra}\n`, 'utf8');
    expect(verifyRedReceiptAtGreen(dir, 'chg1').valid).toBe(true);
  });

  it('[S3] reclaims aged 1-byte corrupt locks within timeout while protecting fresh 0-byte open-write windows', () => {
    const dir = mkTmpDir('sr-w3-lock-');
    const corruptLock = path.join(dir, 'corrupt.lock');
    fs.writeFileSync(corruptLock, '{', 'utf8');
    const aged = new Date(Date.now() - 3500);
    fs.utimesSync(corruptLock, aged, aged);

    const val = withFileLock(corruptLock, () => 'acquired', { timeoutMs: 1200 });
    expect(val).toBe('acquired');
    expect(fs.existsSync(corruptLock)).toBe(false);

    // Fresh 0-byte lock (< stalePidMinAgeMs) MUST NOT be prematurely reclaimed even if staleCorruptMinAgeMs is passed as 0!
    const emptyLock = path.join(dir, 'empty.lock');
    fs.writeFileSync(emptyLock, '', 'utf8');
    expect(() =>
      withFileLock(emptyLock, () => 'should-not-enter', {
        timeoutMs: 250,
        stalePidMinAgeMs: 5000,
        staleCorruptMinAgeMs: 0
      })
    ).toThrow(/TRUST_LOCK_TIMEOUT/);
  });

  it('[S4] masks C# static/compound #if dead branches, blocks all Rust empty-iterator bypasses, and enforces Rust |/^/matches!/|| precedence', () => {
    // 1. C# #if false / compound Kleene boolean dead-branch masking while keeping #if DEBUG visible
    const cs = [
      '#if false',
      'class DeadA {}',
      '#else',
      'class AliveA {}',
      '#endif',
      '#if false && DEBUG',
      'class DeadB {}',
      '#endif',
      '#if true || DEBUG',
      'class AliveC {}',
      '#else',
      'class DeadC {}',
      '#endif',
      '#if true == false',
      'class DeadD {}',
      '#endif',
      '#if DEBUG',
      'class ConditionalDebug {}',
      '#endif'
    ].join('\n');
    const maskedCs = maskCSharpCommentsAndStrings(cs);
    expect(maskedCs).not.toContain('DeadA');
    expect(maskedCs).not.toContain('DeadB');
    expect(maskedCs).not.toContain('DeadC');
    expect(maskedCs).not.toContain('DeadD');
    expect(maskedCs).toContain('AliveA');
    expect(maskedCs).toContain('AliveC');
    expect(maskedCs).toContain('ConditionalDebug');

    // 2. Rust parameterized counter: reject ALL empty-iterator variants & empty loop bodies; count tables, ranges & [val; N]
    const emptyRustCases = [
      '#[test]\nfn t1() { for _ in [] { assert!(false); } }\n',
      '#[test]\nfn t2() { for _ in 0..0 { assert_eq!(1, 1); } }\n',
      '#[test]\nfn t3() { for _ in vec![] { assert!(false); } }\n',
      '#[test]\nfn t4() { for _ in vec!{} { assert!(false); } }\n',
      '#[test]\nfn t5() { for _ in [].iter() { assert!(false); } }\n',
      '#[test]\nfn t6() { for _ in (0..0) { assert!(false); } }\n',
      '#[test]\nfn t7() { for _ in ::std::iter::empty::<u8>() { assert!(false); } }\n',
      '#[test]\nfn t8() { for _ in std::iter::empty::<Vec<u8>>() { assert!(false); } }\n',
      '#[test]\nfn t9() { for _ in &mut [] { assert!(false); } }\n',
      '#[test]\nfn t10() { for _ in 0usize..0usize { assert!(false); } }\n',
      '#[test]\nfn t11() { for _ in [0; 0] { assert!(false); } }\n',
      '#[test]\nfn t12() { for _ in [1, 2] {} assert!(true); }\n'
    ];
    for (const src of emptyRustCases) {
      expect(hasParameterizedTestConstruct(src, 'tests/foo.rs')).toBe(false);
    }

    const rsRealTable = '#[test]\nfn t4() { for (a, b) in [(1, 1), (2, 2), (3, 3)] { assert_eq!(a, b); } }\n';
    const rsRealRange = '#[test]\nfn t5() { for i in 0..4 { assert!(i < 4); } }\n';
    const rsRepeatArr = '#[test]\nfn t6() { for x in [1; 5] { assert_eq!(x, 1); } }\n';
    expect(analyzeParameterizedTestCases(rsRealTable, 'tests/foo.rs')).toEqual({
      effectiveCases: 3,
      hasExplicitInlineTable: true
    });
    expect(analyzeParameterizedTestCases(rsRealRange, 'tests/foo.rs')).toEqual({
      effectiveCases: 4,
      hasExplicitInlineTable: true
    });
    expect(analyzeParameterizedTestCases(rsRepeatArr, 'tests/foo.rs')).toEqual({
      effectiveCases: 5,
      hasExplicitInlineTable: true
    });

    // 3. Rust negative assertion boolean precedence: ||, |, ^, and matches!(Err(_) | Ok(_))
    expect(countRustExtraNegativeAssertions('assert!(res.is_err() || true);')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert!(matches!(res, Err(_)) || true);')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert!(true || res.is_err());')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert!(true | res.is_err());')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert!(res.is_ok() | res.is_err());')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert!(res.is_err() || true | res.is_err());')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert!(matches!(res, Err(_) | Ok(_)));')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert!(res.is_err() ^ true);')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert!(matches!(res, Err(E::A) | Err(E::B)));')).toBe(1);
    expect(countRustExtraNegativeAssertions('assert!(res.is_err() || other.is_err());')).toBe(1);
    expect(countRustExtraNegativeAssertions('assert!(res.is_err() && res.unwrap_err().code() == 400);')).toBe(2);
  });

  it('[S5] infers unique structural living capability on quick escalation (blocking weak keyword hijack) and dedups date prefixes on archive/abandon', () => {
    const repo = mkTmpDir('sr-w3-esc-');
    fs.mkdirSync(path.join(repo, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({ name: 'w3-esc', type: 'module', scripts: { test: 'node --test' } }),
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'src', 'ledger.mjs'), 'export function calcFee(c) { return c; }\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'ledger.test.mjs'),
      'import test from "node:test"; import assert from "node:assert/strict"; import { calcFee } from "../src/ledger.mjs"; test("[S1] fee", () => assert.equal(calcFee(10), 10));\n',
      'utf8'
    );
    const git = (args: string[]) =>
      spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true });
    const cli = (args: string[]) =>
      spawnSync(process.execPath, [path.resolve('bin', 'specrule.js'), ...args], {
        cwd: repo,
        encoding: 'utf8',
        windowsHide: true
      });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 't@t.local']);
    git(['config', 'user.name', 't']);
    git(['add', '.']);
    git(['commit', '-m', 'init']);

    expect(cli(['init', '--yes', '--tools', 'universal', '--lang', 'zh-CN']).status).toBe(0);
    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(/testCommand:.*$/m, 'testCommand: "node --test"'),
      'utf8'
    );
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'ledger-core'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'ledger-core', 'spec.md'),
      [
        '# ledger-core Specification',
        'Touches `src/ledger.mjs`.',
        '## Invariants',
        '- Exact cents and `timeout` guard.',
        '## Requirements',
        '### Requirement: Ledger Timeout Fee',
        'Compute fee with `timeout`.',
        '#### Scenario [S1]: valid',
        '- **WHEN** cents >= 0',
        '- **THEN** returns cents'
      ].join('\n'),
      'utf8'
    );
    cli(['doctor', '--fix']);
    git(['add', '.']);
    git(['commit', '-m', 'seed spec']);

    // 1. High-confidence exact path match (`src/ledger.mjs`) -> MUST infer `ledger-core`!
    const dateChangeId = '2026-12-28-calc-bonus';
    createChange(repo, { id: dateChangeId, mode: 'quick', lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(repo, 'src', 'ledger.mjs'),
      'export function calcFee(c) { return c; }\nexport function calcBonus(c) { return Math.floor(c * 0.05); }\n',
      'utf8'
    );
    const escRes = cli(['verify', dateChangeId, '--close', '--trust', '--json']);
    expect(escRes.status).toBe(4);
    expect(
      fs.existsSync(path.join(repo, 'specrule', 'changes', dateChangeId, 'specs', 'ledger-core', 'spec.md'))
    ).toBe(true);
    expect(
      fs.existsSync(path.join(repo, 'specrule', 'changes', dateChangeId, 'specs', dateChangeId, 'spec.md'))
    ).toBe(false);

    // 2. Archive date-prefixed changeId twice -> `2026-12-28-calc-bonus` then `2026-12-28-calc-bonus-2` (no double date!)
    const arch1 = archiveChange(repo, dateChangeId, { force: true, skipSpecs: true });
    expect(path.basename(arch1.archiveDir)).toBe(dateChangeId);
    expect(findArchivedChangeDir(repo, dateChangeId)).toBe(arch1.archiveDir);

    createChange(repo, { id: dateChangeId, mode: 'quick', lang: 'zh-CN' });
    const arch2 = archiveChange(repo, dateChangeId, { force: true, skipSpecs: true });
    expect(path.basename(arch2.archiveDir)).toBe(`${dateChangeId}-2`);

    // 3. Abandon date-prefixed changeId -> no double date prefix
    const abId = '2026-12-28-drop-me';
    createChange(repo, { id: abId, mode: 'quick', lang: 'zh-CN' });
    const abRes = abandonChange(repo, abId, 'cleanup');
    expect(path.basename(abRes.abandonedDir)).toBe(abId);

    // 4. Unrelated auth file mentioning weak keyword `timeout` MUST NOT hijack `ledger-core`!
    git(['checkout', '--', 'src/ledger.mjs']);
    const authId = 'harden-auth-timeout';
    createChange(repo, { id: authId, mode: 'quick', lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(repo, 'src', 'auth', 'guard.mjs'),
      'export function checkToken(t) { const timeout = 30; return Boolean(t && timeout); }\n',
      'utf8'
    );
    const escAuth = cli(['verify', authId, '--close', '--trust', '--json']);
    expect(escAuth.status).toBe(4);
    expect(
      fs.existsSync(path.join(repo, 'specrule', 'changes', authId, 'specs', 'ledger-core', 'spec.md'))
    ).toBe(false);
    expect(
      fs.existsSync(path.join(repo, 'specrule', 'changes', authId, 'specs', authId, 'spec.md'))
    ).toBe(true);
  });
});
