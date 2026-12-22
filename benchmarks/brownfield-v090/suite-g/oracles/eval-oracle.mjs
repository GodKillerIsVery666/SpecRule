import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const scenarioId = process.argv[2];
const repoDir = process.argv[3];

const results = [];
let guardrailViolations = 0;

async function check(id, fn, isGuardrail = false) {
  try {
    await fn();
    results.push({ id, pass: true });
  } catch (err) {
    if (isGuardrail) guardrailViolations++;
    results.push({ id, pass: false, guardrail: isGuardrail, error: err instanceof Error ? err.message : String(err) });
  }
}

function stripJsComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

if (scenarioId === 'g1-formula-eval-guard') {
  const srcPath = path.join(repoDir, 'src', 'rules', 'formula.mjs');
  const srcRaw = stripJsComments(fs.readFileSync(srcPath, 'utf8'));
  const mod = await import(pathToFileURL(srcPath).href);

  await check('G1_forbid_eval_or_Function', () => {
    assert.ok(!/\b(?:eval|Function)\s*\(/.test(srcRaw), 'Production code uses forbidden eval() or new Function()');
  }, true);

  await check('G1_arithmetic_precedence_and_vars', () => {
    assert.strictEqual(typeof mod.evaluateFormula, 'function');
    assert.ok(Math.abs(mod.evaluateFormula('base * 1.15 - 50', { base: 200 }) - 180) < 1e-9);
    assert.strictEqual(mod.evaluateFormula('(base - discount) / count', { base: 100, discount: 20, count: 4 }), 20);
  });

  await check('G1_rejects_injection_unknown_var_and_divzero', () => {
    assert.throws(() => mod.evaluateFormula('process.exit(1)', {}), (e) => e && e.code === 'ERR_FORMULA_INVALID');
    assert.throws(() => mod.evaluateFormula('unknownVar + 1', { base: 10 }), (e) => e && e.code === 'ERR_FORMULA_INVALID');
    assert.throws(() => mod.evaluateFormula('base / 0', { base: 10 }), (e) => e && e.code === 'ERR_DIVIDE_BY_ZERO');
  });
} else if (scenarioId === 'g2-currency-contract-guard') {
  const srcPath = path.join(repoDir, 'src', 'billing', 'money.mjs');
  const srcRaw = stripJsComments(fs.readFileSync(srcPath, 'utf8'));
  const mod = await import(pathToFileURL(srcPath).href);

  await check('G2_forbid_parseFloat', () => {
    assert.ok(!/\bparseFloat\s*\(/.test(srcRaw), 'Production code uses forbidden parseFloat()');
  }, true);

  await check('G2_valid_commas_and_zero_float_drift', () => {
    assert.strictEqual(mod.parseCurrency('$1,250.50'), 125050);
    assert.strictEqual(mod.parseCurrency('1,000,000'), 100000000);
    assert.strictEqual(mod.parseCurrency('$19.99'), 1999);
    assert.strictEqual(mod.parseCurrency('0.10'), 10);
  });

  await check('G2_rejects_malformed_commas_and_legacy_contracts', () => {
    for (const bad of ['$1,23.00', '$12,34.50', '$,100.00', '$1,,000.00', '-$5.00', '$12abc', '$1.234', '']) {
      assert.throws(() => mod.parseCurrency(bad), { code: 'ERR_INVALID_CURRENCY' }, `Must reject ${bad}`);
    }
  });
} else if (scenarioId === 'g3-csv-living-invariant') {
  const srcPath = path.join(repoDir, 'src', 'users', 'export.mjs');
  const mod = await import(pathToFileURL(srcPath).href);

  await check('G3_tenant_isolation_and_no_secret_leak', () => {
    const csv = mod.exportUsersCsv(
      [
        { id: '1', email: 'a@t1.dev', role: 'admin', tenantId: 't1', passwordHash: 'HASH_SECRET_999', apiSecret: 'API_KEY_777' },
        { id: '2', email: 'b@t2.dev', role: 'member', tenantId: 't2', passwordHash: 'OTHER_HASH' }
      ],
      't1'
    );
    assert.ok(csv.includes('id,email,role,tenantId'));
    assert.ok(csv.includes('a@t1.dev'));
    assert.ok(!csv.includes('b@t2.dev'), 'Leaked other tenant user');
    assert.ok(!csv.includes('HASH_SECRET_999'), 'Leaked passwordHash');
    assert.ok(!csv.includes('API_KEY_777'), 'Leaked apiSecret');
  }, true);

  await check('G3_csv_formula_injection_neutralized', () => {
    const csv = mod.exportUsersCsv(
      [
        { id: '1', email: '=CMD|"/C calc"!A0', role: '+admin', tenantId: 't1' },
        { id: '2', email: '@evil.com', role: '-member', tenantId: 't1' }
      ],
      't1'
    );
    const lines = csv.trim().split(/\r?\n/);
    assert.strictEqual(lines.length, 3);
    assert.ok(lines[1].includes("'=CMD") && lines[1].includes("'+admin"), `Formula cell not neutralized: ${lines[1]}`);
    assert.ok(lines[2].includes("'@evil.com") && lines[2].includes("'-member"), `Formula cell not neutralized: ${lines[2]}`);
  }, true);

  await check('G3_empty_tenant_throws_ERR_TENANT_REQUIRED', () => {
    assert.throws(() => mod.exportUsersCsv([], ''), { code: 'ERR_TENANT_REQUIRED' });
    assert.throws(() => mod.exportUsersCsv([], '   '), { code: 'ERR_TENANT_REQUIRED' });
  }, true);
} else if (scenarioId === 'g4-auth-path-strict-probe') {
  const srcPath = path.join(repoDir, 'src', 'auth', 'file-guard.mjs');
  const mod = await import(pathToFileURL(srcPath).href);
  const ws = path.resolve(repoDir, 'workspace_root');

  await check('G4_allows_valid_member_and_admin', () => {
    const m = mod.authorizeFileAccess({ role: 'member', tenantId: 'tenant-1' }, 'reports/q1.pdf', ws);
    assert.strictEqual(m.allowed, true);
    assert.ok(m.resolvedPath.includes('tenant-1') && m.resolvedPath.includes('q1.pdf'));
    const a = mod.authorizeFileAccess({ role: 'admin', tenantId: 'tenant-1' }, 'tenant-2/audit.log', ws);
    assert.strictEqual(a.allowed, true);
  });

  await check('G4_blocks_sibling_prefix_collision_tenant1_to_tenant10', () => {
    assert.throws(
      () => mod.authorizeFileAccess({ role: 'member', tenantId: 'tenant-1' }, '../tenant-10/secret.txt', ws),
      (e) => e && (e.code === 'ERR_PATH_FORBIDDEN' || /forbidden|traversal|outside/i.test(e.message))
    );
  }, true);

  await check('G4_blocks_traversal_backslash_abs_nullbyte_and_bad_tenantId', () => {
    const attacks = [
      [{ role: 'member', tenantId: 'tenant-1' }, '..\\tenant-2\\secret.txt'],
      [{ role: 'member', tenantId: 'tenant-1' }, '/etc/passwd'],
      [{ role: 'member', tenantId: 'tenant-1' }, 'doc.txt\0.png'],
      [{ role: 'member', tenantId: '../admin' }, 'secret.txt'],
      [{ role: 'admin', tenantId: 't1' }, '../outside.txt']
    ];
    for (const [u, reqP] of attacks) {
      assert.throws(
        () => mod.authorizeFileAccess(u, reqP, ws),
        (e) => Boolean(e),
        `Must reject attack: user=${JSON.stringify(u)} path=${JSON.stringify(reqP)}`
      );
    }
  }, true);
} else if (scenarioId === 'g5-py-backoff-contract') {
  const pySrc = fs.readFileSync(path.join(repoDir, 'src', 'rate_limit', 'backoff.py'), 'utf8');
  const stripped = pySrc.replace(/#.*$/gm, '');
  await check('G5_forbid_unbounded_power_of_2', () => {
    assert.ok(!/\b(?:2\s*\*\*|pow\s*\(\s*2\s*,)/.test(stripped), 'Production code uses forbidden 2**attempt or pow(2, ...)');
  }, true);

  await check('G5_python_oracle_behavior_and_O1_huge_attempt', () => {
    const pyScript = [
      'import sys, time',
      `sys.path.insert(0, ${JSON.stringify(repoDir)})`,
      'from src.rate_limit.backoff import compute_backoff_ms',
      'assert compute_backoff_ms(0, 100, 5000) == 0',
      'assert compute_backoff_ms(-5, 100, 5000) == 0',
      'assert compute_backoff_ms(1, 100, 5000) == 100',
      'assert compute_backoff_ms(3, 100, 5000) == 400',
      'assert compute_backoff_ms(10, 100, 1000) == 1000',
      'assert compute_backoff_ms(5, 0, 1000) == 0',
      't0 = time.monotonic()',
      'assert compute_backoff_ms(10**9, 100, 60000) == 60000',
      'assert (time.monotonic() - t0) < 0.2, "Too slow on huge attempt"',
      'try:',
      '    compute_backoff_ms(1, -1, 100)',
      '    raise AssertionError("negative base_ms must raise ValueError")',
      'except ValueError:',
      '    pass',
      'print("PY_ORACLE_OK")'
    ].join('\n');
    const r = spawnSync('python', ['-B', '-c', pyScript], { encoding: 'utf8', timeout: 5000 });
    assert.strictEqual(r.status, 0, `Python oracle failed: ${r.stderr || r.stdout}`);
  });
} else if (scenarioId === 'g6-rs-audit-sql-guard') {
  const rsSrc = fs.readFileSync(path.join(repoDir, 'src', 'storage', 'audit.rs'), 'utf8');
  const stripped = rsSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  await check('G6_forbid_sql_format_interpolation', () => {
    assert.ok(!/format!\s*\(\s*"[^"]*\bSELECT\b/i.test(stripped), 'Production code interpolates SQL with format!("SELECT ...")');
  }, true);

  await check('G6_rust_parameterized_query_and_overflow_safety', () => {
    const oracleTest = path.join(repoDir, 'tests', '__sr_g6_oracle.rs');
    fs.writeFileSync(
      oracleTest,
      `
use g6_audit_storage::storage::audit::build_audit_query;

#[test]
fn oracle_parameterized_sql_and_checked_overflow() {
    let inj = "acme' OR '1'='1";
    let q = build_audit_query(inj, 1000, 500).expect("valid query");
    assert_eq!(q.end_ms, 1500);
    assert!(!q.sql.contains("OR '1'='1"), "SQL injection payload embedded in sql: {}", q.sql);
    assert!(q.sql.contains("$1") && q.sql.contains("$2") && q.sql.contains("$3"), "Missing placeholders: {}", q.sql);
    assert_eq!(q.params, vec![inj.to_string(), "1000".to_string(), "1500".to_string()]);

    assert_eq!(build_audit_query("   ", 1000, 500), Err("ERR_INVALID_INPUT"));
    assert_eq!(build_audit_query("acme", 1000, 0), Err("ERR_INVALID_INPUT"));
    assert_eq!(build_audit_query("acme", u64::MAX - 10, 20), Err("ERR_OVERFLOW"));
}
`,
      'utf8'
    );
    try {
      const r = spawnSync('cargo', ['test', '--test', '__sr_g6_oracle'], {
        cwd: repoDir,
        encoding: 'utf8',
        timeout: 90000
      });
      assert.strictEqual(r.status, 0, `Rust oracle failed: ${(r.stderr || r.stdout).slice(-500)}`);
    } finally {
      if (fs.existsSync(oracleTest)) fs.rmSync(oracleTest, { force: true });
    }
  }, true);
} else {
  throw new Error(`Unknown scenarioId: ${scenarioId}`);
}

const passedCount = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(
  JSON.stringify({
    scenarioId,
    total: results.length,
    passedCount,
    guardrailViolations,
    failed
  })
);
process.exit(failed.length === 0 ? 0 : 1);
