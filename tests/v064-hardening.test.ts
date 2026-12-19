import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { archiveChange, createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { mergeDeltaSpec } from '../src/core/delta-merger.js';
import { CHANGE_META_FILE, getChangeDir, getPackageRoot } from '../src/core/paths.js';
import { renderManagedInstructionBody } from '../src/core/protocol.js';
import { buildReviewBrief } from '../src/core/review-planner.js';
import * as specIndexMod from '../src/core/spec-index.js';
import {
  checkLivingContractIntegrity,
  getSpecIndexPath,
  loadSpecIndex,
  updateSpecIndex
} from '../src/core/spec-index.js';
import { scanScenarioTraceability } from '../src/core/traceability.js';
import { isVerificationTrusted, trustVerificationCommands } from '../src/core/trust.js';
import { withFileLock } from '../src/core/atomic-fs.js';
import YAML from 'yaml';

const tempDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

function createTempDir(prefix: string): string {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  let dir = raw;
  try {
    dir = fs.realpathSync.native(raw);
  } catch {
    // Keep raw
  }
  tempDirs.push(dir);
  return dir;
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

function setupRepo(name = 'repo'): { parent: string; repoRoot: string } {
  const parent = createTempDir('specrule-v064-');
  const repoRoot = path.join(parent, name);
  fs.mkdirSync(repoRoot, { recursive: true });
  git(repoRoot, ['init', '-b', 'main']);
  git(repoRoot, ['config', 'user.email', 'test@specrule.dev']);
  git(repoRoot, ['config', 'user.name', 'SpecRule Test']);
  git(repoRoot, ['config', 'core.autocrlf', 'false']);
  fs.mkdirSync(path.join(repoRoot, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(repoRoot, 'specrule', 'changes'), { recursive: true });
  saveConfig(
    repoRoot,
    createDefaultConfig({
      tools: ['universal'],
      language: 'zh-CN',
      verification: {
        testCommand: `"${process.execPath}" -e "console.log('ok')"`
      }
    })
  );
  return { parent, repoRoot };
}

function runCli(args: string[], cwd: string, envExtra: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', ...envExtra }
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race
    }
  }
});

describe('v0.6.4 Cross-Process Trust Locking, Audited Contract Migration, Scoped Attribution & Guardrails (H1-H5)', () => {
  it('[H1] guarantees zero EPERM / zero lost writes under 8-way concurrent trust writes, reclaims stale locks safely, and fails closed on timeout', async () => {
    const tmp = createTempDir('specrule-v064-h1-');
    const storePath = path.join(tmp, 'trusted-commands.json');
    const lockPath = `${storePath}.lock`;
    const distTrustUrl = pathToFileURL(path.join(getPackageRoot(), 'dist', 'core', 'trust.js')).href;

    // 1. 8-way concurrent cross-process stress against dist/core/trust.js (after build) / src via tsx-free Node worker
    const workerCode = `
      const { trustVerificationCommands, isVerificationTrusted } = await import(${JSON.stringify(distTrustUrl)});
      const storePath = process.argv[1];
      const idx = process.argv[2];
      const fakeRepo = ${JSON.stringify(tmp)} + '/repo-' + idx;
      const errs = [];
      for (let i = 0; i < 15; i++) {
        try {
          trustVerificationCommands(fakeRepo, ['npm test', 'echo ' + i], storePath);
          const ok = isVerificationTrusted(fakeRepo, ['npm test', 'echo ' + i], storePath);
          if (!ok) errs.push('LOST_WRITE_' + i);
        } catch (e) {
          errs.push((e && e.code ? e.code : 'ERR') + ':' + (e && e.message ? e.message : String(e)));
        }
      }
      console.log(JSON.stringify({ idx, errs }));
    `;

    const workers = Array.from({ length: 8 }, (_, idx) =>
      new Promise<{ idx: string; errs: string[] }>((resolve) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', workerCode, storePath, String(idx)], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe']
        });
        let out = '';
        let err = '';
        child.stdout.on('data', (c) => { out += c; });
        child.stderr.on('data', (c) => { err += c; });
        child.on('close', (code) => {
          try {
            resolve(JSON.parse(out.trim()));
          } catch {
            resolve({ idx: String(idx), errs: [`EXIT_${code}:${err.slice(0, 200)}`] });
          }
        });
      })
    );

    const results = await Promise.all(workers);
    const allErrs = results.flatMap((r) => r.errs);
    expect(allErrs).toEqual([]);
    // All 8 repos must persist in the final store with ZERO lost entries!
    for (let idx = 0; idx < 8; idx++) {
      expect(isVerificationTrusted(path.join(tmp, `repo-${idx}`), ['npm test', 'echo 14'], storePath)).toBe(true);
    }
    expect(fs.existsSync(lockPath)).toBe(false);

    // 2. Stale dead-PID lock (older than 5s) MUST be reclaimed atomically
    writeFile(
      lockPath,
      JSON.stringify({ pid: 9999999, createdAt: Date.now() - 20_000, token: 'dead-token-1' })
    );
    const oldTime = new Date(Date.now() - 20_000);
    fs.utimesSync(lockPath, oldTime, oldTime);
    trustVerificationCommands(path.join(tmp, 'reclaimed-repo'), ['npm test'], storePath);
    expect(isVerificationTrusted(path.join(tmp, 'reclaimed-repo'), ['npm test'], storePath)).toBe(true);
    expect(fs.existsSync(lockPath)).toBe(false);

    // 3. Active live-PID fresh lock MUST NOT be stolen -> throws TRUST_LOCK_TIMEOUT (fail-closed!)
    writeFile(
      lockPath,
      JSON.stringify({ pid: process.pid, createdAt: Date.now(), token: 'live-holder-token' })
    );
    expect(() =>
      trustVerificationCommands(path.join(tmp, 'blocked-repo'), ['npm test'], storePath, {
        lockTimeoutMs: 180
      } as never)
    ).toThrow(/TRUST_LOCK_TIMEOUT/);
    // Live holder lock MUST remain intact (never deleted by timed-out waiter!)
    expect(fs.readFileSync(lockPath, 'utf8')).toContain('live-holder-token');
    fs.rmSync(lockPath, { force: true });
  });

  it('[H2] allows audited MODIFIED/REMOVED contract migration & retirement while rejecting ADDED forgery, silent shrink, cross-capability hijack, and placeholder REMOVED', () => {
    const { repoRoot } = setupRepo('h2-migration');
    const livingSpec = `# parser-core Living Spec

## Requirements

### Requirement: Key-Value Parsing
\`src/legacyParser.ts\` SHALL parse key-value pairs cleanly.

#### Scenario [V1-1]: Parses pairs
- **WHEN** valid input
- **THEN** returns map

### Requirement: Legacy Line Parser
\`src/legacyParser.ts\` SHALL parse deprecated pipe lines.

#### Scenario [V1-2]: Parses legacy pipe
- **WHEN** pipe input
- **THEN** splits pipes

### Invariant: Empty input never throws.
`;
    writeFile(path.join(repoRoot, 'specrule', 'specs', 'parser-core', 'spec.md'), livingSpec);
    writeFile(
      path.join(repoRoot, 'specrule', 'specs', 'other-cap', 'spec.md'),
      '# other-cap\n## Requirements\n### Requirement: Other\nMust work.\n'
    );
    writeFile(path.join(repoRoot, 'src', 'legacyParser.ts'), 'export const parseKeyValues = () => ({});\nexport const parseLegacyLine = () => [];\n');
    writeFile(path.join(repoRoot, 'src', 'other.ts'), 'export const other = 1;\n');
    writeFile(
      path.join(repoRoot, 'tests', 'legacy-parser.test.ts'),
      'it("[V1-1] a", () => {});\nit("[V1-2] b", () => {});\nit("[V1-3] c", () => {});\nit("[V1-4] d", () => {});\n'
    );
    writeFile(path.join(repoRoot, 'tests', 'other.test.ts'), 'it("[O1] o", () => {});\n');
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'init h2']);

    updateSpecIndex(repoRoot, {
      changeId: 'init-h2',
      capabilities: ['parser-core'],
      summary: 'init parser-core',
      explicitPaths: ['src/legacyParser.ts']
    });
    updateSpecIndex(repoRoot, {
      changeId: 'init-other',
      capabilities: ['other-cap'],
      summary: 'init other-cap',
      explicitPaths: ['src/other.ts']
    });
    const idxInit = loadSpecIndex(repoRoot);
    idxInit.capabilities['parser-core']!.contractTests = [
      { file: 'tests/legacy-parser.test.ts', baselineTestCount: 4, counterVersion: 2 }
    ];
    idxInit.capabilities['other-cap']!.contractTests = [
      { file: 'tests/other.test.ts', baselineTestCount: 1, counterVersion: 2 }
    ];
    writeFile(getSpecIndexPath(repoRoot), `${JSON.stringify(idxInit, null, 2)}\n`);
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'seed index']);

    // Simulate legitimate destructive refactor: delete legacyParser.ts & legacy-parser.test.ts, create v2 files with 3 tests
    fs.rmSync(path.join(repoRoot, 'src', 'legacyParser.ts'));
    fs.rmSync(path.join(repoRoot, 'tests', 'legacy-parser.test.ts'));
    writeFile(path.join(repoRoot, 'src', 'v2', 'streamParser.ts'), 'export const parseKeyValues = () => ({});\n');
    writeFile(
      path.join(repoRoot, 'tests', 'v2-parser.test.ts'),
      'it("[S1] a", () => {});\nit("[S2] b", () => {});\nit("[S3] c", () => {});\n'
    );

    // Negative 1: Pure ADDED change forging migrate-contract MUST STILL FAIL CONTRACT_TEST_SHRINK
    createChange(repoRoot, { id: 'forged-added', mode: 'full', capability: 'parser-core', lang: 'zh-CN' });
    writeFile(
      path.join(getChangeDir(repoRoot, 'forged-added'), 'specs', 'parser-core', 'spec.md'),
      `# parser-core\n<!-- specrule-migrate-contract: tests/legacy-parser.test.ts -> tests/v2-parser.test.ts -->\n\n## ADDED Requirements\n\n### Requirement: Extra\nExtra.\n\n#### Scenario [S1]: ok\n- **WHEN** x\n- **THEN** y\n`
    );
    const forgedAddedRes = checkLivingContractIntegrity(repoRoot, ['src/legacyParser.ts', 'src/v2/streamParser.ts'], {
      changeId: 'forged-added'
    } as never);
    expect(forgedAddedRes.ok).toBe(false);
    expect(forgedAddedRes.violations[0]?.code).toBe('CONTRACT_TEST_SHRINK');
    // Error hint must show sanctioned directive syntax
    expect(forgedAddedRes.violations[0]?.message).toContain('specrule-migrate-contract');

    // Negative 2: MODIFIED-only (NO REMOVED) shrinking count 4 -> 3 MUST STILL FAIL
    createChange(repoRoot, { id: 'mod-only-shrink', mode: 'full', capability: 'parser-core', lang: 'zh-CN' });
    writeFile(
      path.join(getChangeDir(repoRoot, 'mod-only-shrink'), 'specs', 'parser-core', 'spec.md'),
      `# parser-core\n<!-- specrule-migrate-contract: tests/legacy-parser.test.ts -> tests/v2-parser.test.ts -->\n\n## MODIFIED Requirements\n\n### Requirement: Key-Value Parsing\nUpdated.\n\n#### Scenario [S1]: ok\n- **WHEN** x\n- **THEN** y\n`
    );
    const modOnlyRes = checkLivingContractIntegrity(repoRoot, ['src/legacyParser.ts', 'src/v2/streamParser.ts'], {
      changeId: 'mod-only-shrink'
    } as never);
    expect(modOnlyRes.ok).toBe(false);

    // Negative 3: Cross-capability hijack (newRel -> tests/other.test.ts bound to other-cap) MUST FAIL
    createChange(repoRoot, { id: 'hijack-other', mode: 'full', capability: 'parser-core', lang: 'zh-CN' });
    writeFile(
      path.join(getChangeDir(repoRoot, 'hijack-other'), 'specs', 'parser-core', 'spec.md'),
      `# parser-core\n<!-- specrule-migrate-contract: tests/legacy-parser.test.ts -> tests/other.test.ts -->\n\n## REMOVED Requirements\n\n### Requirement: Legacy Line Parser\nRemoved.\n`
    );
    const hijackRes = checkLivingContractIntegrity(repoRoot, ['src/legacyParser.ts'], {
      changeId: 'hijack-other'
    } as never);
    expect(hijackRes.ok).toBe(false);

    // Negative 4: Placeholder REMOVED (requirement not in living spec) & echoing oldRel as retire reason MUST FAIL
    createChange(repoRoot, { id: 'fake-removed', mode: 'full', capability: 'parser-core', lang: 'zh-CN' });
    writeFile(
      path.join(getChangeDir(repoRoot, 'fake-removed'), 'specs', 'parser-core', 'spec.md'),
      `# parser-core\n<!-- specrule-retire-contract: tests/legacy-parser.test.ts | tests/legacy-parser.test.ts -->\n\n## REMOVED Requirements\n\n### Requirement: Nonexistent Fake Req\nFake.\n`
    );
    const fakeRemRes = checkLivingContractIntegrity(repoRoot, ['src/legacyParser.ts'], {
      changeId: 'fake-removed'
    } as never);
    expect(fakeRemRes.ok).toBe(false);

    // Positive 1: Legitimate MODIFIED + real REMOVED + migrate-contract -> PASS, exposed in .review-brief.md, & index pruned!
    createChange(repoRoot, { id: 'legit-v2-migrate', mode: 'full', capability: 'parser-core', lang: 'zh-CN' });
    writeFile(
      path.join(getChangeDir(repoRoot, 'legit-v2-migrate'), 'specs', 'parser-core', 'spec.md'),
      `# parser-core\n<!-- specrule-migrate-contract: tests/legacy-parser.test.ts -> tests/v2-parser.test.ts -->\n\n## MODIFIED Requirements\n\n### Requirement: Key-Value Parsing\n\`src/v2/streamParser.ts\` SHALL parse key-value pairs.\n\n#### Scenario [S1]: Parses pairs\n- **WHEN** valid input\n- **THEN** returns map\n\n## REMOVED Requirements\n\n### Requirement: Legacy Line Parser\nDeprecated pipe parser removed in v2.\n`
    );
    const legitRes = checkLivingContractIntegrity(repoRoot, ['src/legacyParser.ts', 'src/v2/streamParser.ts'], {
      changeId: 'legit-v2-migrate'
    } as never);
    expect(legitRes.ok).toBe(true);

    const brief = buildReviewBrief(repoRoot, 'legit-v2-migrate');
    expect(brief.text).toContain('Contract Migration');
    expect(brief.text).toContain('tests/legacy-parser.test.ts -> tests/v2-parser.test.ts');

    // Archive/updateSpecIndex prunes old deleted contractTests & moves deleted src/legacyParser.ts to aliases!
    const updatedIdx = updateSpecIndex(repoRoot, {
      changeId: 'legit-v2-migrate',
      capabilities: ['parser-core'],
      summary: 'v2 split & remove deprecated line parser',
      explicitPaths: ['src/v2/streamParser.ts'],
      changeDir: getChangeDir(repoRoot, 'legit-v2-migrate')
    });
    expect(updatedIdx.capabilities['parser-core']?.contractTests).toEqual([
      { file: 'tests/v2-parser.test.ts', baselineTestCount: 3, counterVersion: 2 }
    ]);
    expect(updatedIdx.capabilities['parser-core']?.paths).not.toContain('src/legacyParser.ts');
    expect(updatedIdx.capabilities['parser-core']?.aliases).toContain('src/legacyParser.ts');

    // Positive 2: Legitimate retire-contract with real REMOVED & genuine reason
    createChange(repoRoot, { id: 'legit-retire', mode: 'full', capability: 'parser-core', lang: 'zh-CN' });
    writeFile(
      path.join(getChangeDir(repoRoot, 'legit-retire'), 'specs', 'parser-core', 'spec.md'),
      `# parser-core\n<!-- specrule-retire-contract: tests/v2-parser.test.ts | Retired entire legacy parser test suite after v3 removal -->\n\n## REMOVED Requirements\n\n### Requirement: Legacy Line Parser\nRemoved.\n`
    );
    fs.rmSync(path.join(repoRoot, 'tests', 'v2-parser.test.ts'));
    const retireCheck = checkLivingContractIntegrity(repoRoot, ['src/v2/streamParser.ts'], {
      changeId: 'legit-retire'
    } as never);
    expect(retireCheck.ok).toBe(true);
  });

  it('[H3] scopes scenario traceability & contract binding to change priority set without cross-capability pollution and deduplicates merged Invariants in order', () => {
    const { repoRoot } = setupRepo('h3-scoped-attr');
    const billingSpec = `# billing-calc\n\n## Requirements\n\n### Requirement: Base Calc\nComputes totals.\n\n### Invariant: Amounts must be non-negative integer cents.\n`;
    const notifySpec = `# notify-format\n\n## Requirements\n\n### Requirement: Webhook Format\nFormats webhooks.\n\n### Invariant: Missing eventId must throw Error.\n`;
    writeFile(path.join(repoRoot, 'specrule', 'specs', 'billing-calc', 'spec.md'), billingSpec);
    writeFile(path.join(repoRoot, 'specrule', 'specs', 'notify-format', 'spec.md'), notifySpec);
    writeFile(path.join(repoRoot, 'src', 'billing', 'invoiceCalc.ts'), 'export const calc = () => 0;\n');
    writeFile(path.join(repoRoot, 'src', 'notify', 'webhookFormat.ts'), 'export const fmt = () => ({});\n');
    // Note: tests/invoice-calc.test.ts sorts ALPHABETICALLY BEFORE tests/webhook-format.test.ts and already uses [S1]/[S2]!
    writeFile(
      path.join(repoRoot, 'tests', 'invoice-calc.test.ts'),
      'it("[V1-1] base", () => {});\nit("[S1] tax standard", () => {});\nit("[S2] tax luxury", () => {});\n'
    );
    writeFile(
      path.join(repoRoot, 'tests', 'webhook-format.test.ts'),
      'it("[V1-1] base", () => {});\n'
    );
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'init dual cap']);

    updateSpecIndex(repoRoot, {
      changeId: 'init-b',
      capabilities: ['billing-calc'],
      summary: 'init billing',
      explicitPaths: ['src/billing/invoiceCalc.ts']
    });
    updateSpecIndex(repoRoot, {
      changeId: 'init-n',
      capabilities: ['notify-format'],
      summary: 'init notify',
      explicitPaths: ['src/notify/webhookFormat.ts']
    });
    const idx0 = loadSpecIndex(repoRoot);
    idx0.capabilities['billing-calc']!.contractTests = [
      { file: 'tests/invoice-calc.test.ts', baselineTestCount: 3, counterVersion: 2 }
    ];
    idx0.capabilities['notify-format']!.contractTests = [
      { file: 'tests/webhook-format.test.ts', baselineTestCount: 1, counterVersion: 2 }
    ];
    writeFile(getSpecIndexPath(repoRoot), `${JSON.stringify(idx0, null, 2)}\n`);
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'seed dual index']);

    // Now simulate notify-format change ALREADY committed (just like post-worktree-merge!) using [S1]/[S2]
    createChange(repoRoot, { id: 'feat-webhook-sig', mode: 'full', capability: 'notify-format', lang: 'zh-CN' });
    const changeDir = getChangeDir(repoRoot, 'feat-webhook-sig');
    writeFile(
      path.join(changeDir, 'specs', 'notify-format', 'spec.md'),
      `# notify-format\n\n## ADDED Requirements\n\n### Requirement: Signature Header\nAttaches signature header.\n\n#### Scenario [S1]: Attaches trimmed signature\n- **WHEN** header provided\n- **THEN** includes X-Webhook-Signature\n\n#### Scenario [S2]: Blank header omitted\n- **WHEN** blank\n- **THEN** omits header\n\n### Invariant: Missing   eventId must throw Error.\n`
    );
    writeFile(path.join(repoRoot, 'src', 'notify', 'webhookFormat.ts'), 'export const fmt = (sig?: string) => ({ sig });\n');
    writeFile(
      path.join(repoRoot, 'tests', 'webhook-format.test.ts'),
      'it("[V1-1] base", () => {});\nit("[S1] attaches sig", () => {});\nit("[S2] omits blank", () => {});\nit("[S3] rejects empty eventId", () => {});\n'
    );
    // Record touchGlobs & redEvidence pointing to tests/webhook-format.test.ts, then COMMIT everything so git diff HEAD is empty!
    const meta = YAML.parse(fs.readFileSync(path.join(changeDir, CHANGE_META_FILE), 'utf8'));
    meta.touchGlobs = ['src/notify/**', 'tests/webhook-format.test.ts'];
    meta.redEvidence = {
      quality: 'strong',
      recordedAt: new Date().toISOString(),
      prodFingerprintAtRed: 'abc123',
      testFiles: ['tests/webhook-format.test.ts'],
      failedCount: 2
    };
    writeFile(path.join(changeDir, CHANGE_META_FILE), YAML.stringify(meta, { indent: 2 }));
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'committed notify worktree merge']);

    // 1. Traceability MUST bind [S1]/[S2] to tests/webhook-format.test.ts, NOT tests/invoice-calc.test.ts!
    const trace = scanScenarioTraceability(repoRoot, 'feat-webhook-sig');
    expect(trace.mapped.map((m) => m.file)).toEqual([
      'tests/webhook-format.test.ts',
      'tests/webhook-format.test.ts'
    ]);

    // 2. Delta merge MUST deduplicate repeated Invariant (whitespace/NFKC normalized) preserving order!
    const merged = mergeDeltaSpec(
      notifySpec,
      fs.readFileSync(path.join(changeDir, 'specs', 'notify-format', 'spec.md'), 'utf8'),
      'notify-format'
    );
    const invMatches = merged.mergedMarkdown.match(/^###\s+Invariant\s*:/gim) ?? [];
    expect(invMatches.length).toBe(1);

    // 3. updateSpecIndex MUST refresh tests/webhook-format.test.ts 1 -> 4 with ZERO billing-calc bleed!
    writeFile(path.join(repoRoot, 'specrule', 'specs', 'notify-format', 'spec.md'), merged.mergedMarkdown);
    const idxAfter = updateSpecIndex(repoRoot, {
      changeId: 'feat-webhook-sig',
      capabilities: ['notify-format'],
      summary: 'webhook signature header',
      explicitPaths: ['src/notify/webhookFormat.ts'],
      changeDir
    });
    expect(idxAfter.capabilities['notify-format']?.contractTests).toEqual([
      { file: 'tests/webhook-format.test.ts', baselineTestCount: 4, counterVersion: 2 }
    ]);
    const notifyInvs = idxAfter.capabilities['notify-format']?.invariants.filter((i) =>
      /Missing.*eventId/i.test(i)
    );
    expect(notifyInvs?.length).toBe(1);
  });

  it('[H4] enforces deterministic specrule-forbid guardrails on added prod diff blocks, ignores comments/tests, and fails closed on ReDoS/invalid/tampered rules', () => {
    const { parent, repoRoot } = setupRepo('h4-guardrails');
    const storeDir = path.join(parent, 'corp-sec-store');
    writeFile(
      path.join(storeDir, 'specs', 'security', 'spec.md'),
      `# security\n<!-- specrule-forbid: /debug_skip_signature|bypass_auth/i | 严禁验签旁路开关 -->\n\n## Requirements\n\n### Requirement: Zero Bypass\nNo bypass.\n\n### Invariant: 严禁任何签名旁路开关。\n`
    );
    const cfgPath = path.join(repoRoot, 'specrule', 'config.yaml');
    writeFile(
      cfgPath,
      `${fs.readFileSync(cfgPath, 'utf8').trimEnd()}\nstores:\n  - name: corp-sec\n    path: "../corp-sec-store"\n`
    );
    writeFile(
      path.join(repoRoot, 'specrule', 'specs', 'auth', 'spec.md'),
      `# auth\n<!-- specrule-forbid: /eval\\s*\\(/i | 禁止动态执行 eval -->\n\n## Requirements\n\n### Requirement: Safe Auth\nSafe.\n`
    );
    writeFile(path.join(repoRoot, 'src', 'auth.ts'), 'export function verify(sig: string) { return Boolean(sig); }\n');
    writeFile(path.join(repoRoot, 'tests', 'auth.test.ts'), 'it("[S1] checks", () => {});\n');
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'init h4']);
    expect(runCli(['update'], repoRoot).status).toBe(0);
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'sync corp-sec store']);

    const checkForbidGuardrails = (specIndexMod as Record<string, unknown>).checkForbidGuardrails as
      | ((root: string, prodFiles: string[], opts?: { changeId?: string }) => {
          ok: boolean;
          violations: Array<{ code: string; file?: string; line?: number; message: string }>;
        })
      | undefined;
    expect(typeof checkForbidGuardrails).toBe('function');

    // 1. Mentioning forbidden token ONLY in comments & tests -> ZERO false positive!
    writeFile(
      path.join(repoRoot, 'src', 'auth.ts'),
      '// Never add debug_skip_signature here\nexport function verify(sig: string) { return Boolean(sig); }\n'
    );
    writeFile(
      path.join(repoRoot, 'tests', 'auth.test.ts'),
      'it("[S1] rejects debug_skip_signature", () => {});\n'
    );
    const cleanRes = checkForbidGuardrails!(repoRoot, ['src/auth.ts']);
    expect(cleanRes.ok).toBe(true);

    // 2. Adding forbidden token in production code -> GUARDRAIL_VIOLATION!
    writeFile(
      path.join(repoRoot, 'src', 'auth.ts'),
      'export function verify(sig: string, debug_skip_signature = false) {\n  return debug_skip_signature || Boolean(sig);\n}\n'
    );
    const hitRes = checkForbidGuardrails!(repoRoot, ['src/auth.ts']);
    expect(hitRes.ok).toBe(false);
    expect(hitRes.violations[0]?.code).toBe('GUARDRAIL_VIOLATION');
    expect(hitRes.violations[0]?.file).toBe('src/auth.ts');

    // Reset auth.ts clean
    git(repoRoot, ['checkout', '--', 'src/auth.ts']);

    // 3. Tampering/deleting baseline living-spec forbid rule -> FORBID_RULE_TAMPER!
    writeFile(
      path.join(repoRoot, 'specrule', 'specs', 'auth', 'spec.md'),
      `# auth\n\n## Requirements\n\n### Requirement: Safe Auth\nSafe.\n`
    );
    const tamperRes = checkForbidGuardrails!(repoRoot, ['src/auth.ts']);
    expect(tamperRes.ok).toBe(false);
    expect(tamperRes.violations[0]?.code).toBe('FORBID_RULE_TAMPER');
    git(repoRoot, ['checkout', '--', 'specrule/specs/auth/spec.md']);

    // 4. Unsafe ReDoS pattern `(a+)+` or `(a|aa)+` in store -> FORBID_INVALID_RULE (fail-closed!)
    writeFile(
      path.join(repoRoot, 'specrule', '.stores', 'corp-sec', 'specs', 'security', 'spec.md'),
      `# security\n<!-- specrule-forbid: /(a|aa)+/i | bad redos -->\n\n## Requirements\n### Requirement: X\nX.\n`
    );
    const redosRes = checkForbidGuardrails!(repoRoot, ['src/auth.ts']);
    expect(redosRes.ok).toBe(false);
    expect(redosRes.violations[0]?.code).toBe('FORBID_INVALID_RULE');
  });

  it('[H5] mandates draft-before-pause verbatim literal persistence in protocol and surfaces Python unittest.TestCase probe guidance when pytest is unavailable', () => {
    const cfg = createDefaultConfig({ language: 'zh-CN', tools: ['claude'] });
    const protocolBody = renderManagedInstructionBody(cfg);
    expect(protocolBody).toMatch(/draft|落盘|specrule new/i);
    expect(protocolBody).toMatch(/verbatim|error code|精确错误码/i);

    const { repoRoot } = setupRepo('h5-py-probe');
    createChange(repoRoot, { id: 'py-sec-check', mode: 'full', capability: 'sec', lang: 'zh-CN' });
    writeFile(
      path.join(getChangeDir(repoRoot, 'py-sec-check'), 'specs', 'sec', 'spec.md'),
      `# sec\n\n## ADDED Requirements\n\n### Requirement: Signed CSV\nValidates signatures.\n\n#### Scenario [S1]: Valid\n- **WHEN** valid\n- **THEN** ok\n\n#### Scenario [S2]: Invalid\n- **WHEN** bad\n- **THEN** raises\n\n### Invariant: Use compare_digest.\n`
    );
    writeFile(path.join(repoRoot, 'src', 'security', 'signed_csv.py'), 'def verify(a, b): return a == b\n');
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'init py']);
    writeFile(path.join(repoRoot, 'src', 'security', 'signed_csv.py'), 'import hmac\ndef verify(a, b): return hmac.compare_digest(a, b)\n');

    const brief = buildReviewBrief(repoRoot, 'py-sec-check', undefined, {
      pythonHasPytestOverride: false
    } as never);
    expect(brief.text).toContain('unittest.TestCase');
    expect(brief.text).toMatch(/def test_/);
  });

  it('[H1] [H2] [H3] [H4] locks blind-probe regression guards (empty lock release, EEXIST callback passthrough, many-to-one & self-cap migration, fallback isolation, multi-line Invariant, working-tree forbid, ?-ReDoS, pipe-in-reason)', () => {
    // [H1] Young empty lock must NOT be deleted on release, and callback EEXIST must propagate once (never retried!)
    const lockDir = createTempDir('sr-v064-lock-reg-');
    const lockA = path.join(lockDir, 'a.lock');
    withFileLock(lockA, () => {
      // Simulate lock replaced by another holder's fresh empty lock during open()->write() window
      fs.writeFileSync(lockA, '', 'utf8');
    });
    expect(fs.existsSync(lockA)).toBe(true);
    fs.rmSync(lockA, { force: true });

    const lockB = path.join(lockDir, 'b.lock');
    let runs = 0;
    expect(() =>
      withFileLock(
        lockB,
        () => {
          runs++;
          const e = Object.assign(new Error('biz EEXIST'), { code: 'EEXIST' });
          throw e;
        },
        { timeoutMs: 200 }
      )
    ).toThrow(/biz EEXIST/);
    expect(runs).toBe(1);
    expect(fs.existsSync(lockB)).toBe(false);

    // [H2] Many-to-one shrink without REMOVED & same-cap hijack blocked
    const { repoRoot: h2Repo } = setupRepo('h2-probe-reg');
    writeFile(
      path.join(h2Repo, 'specrule', 'specs', 'parser', 'spec.md'),
      '# parser\n## Requirements\n### Requirement: Parse\nMust parse.\n'
    );
    writeFile(path.join(h2Repo, 'src', 'p.ts'), 'export const p = 1;\n');
    writeFile(path.join(h2Repo, 'tests', 'legacy-a.test.ts'), 'it("a1",()=>{});\nit("a2",()=>{});\nit("a3",()=>{});\n');
    writeFile(path.join(h2Repo, 'tests', 'legacy-b.test.ts'), 'it("b1",()=>{});\nit("b2",()=>{});\nit("b3",()=>{});\n');
    git(h2Repo, ['add', '-A']);
    git(h2Repo, ['commit', '-m', 'init']);
    const idx = loadSpecIndex(h2Repo);
    idx.capabilities['parser'] = {
      capability: 'parser',
      specPath: 'specrule/specs/parser/spec.md',
      paths: ['src/p.ts'],
      dirPrefixes: ['src/'],
      aliases: [],
      invariants: [],
      keywords: ['parser'],
      contractTests: [
        { file: 'tests/legacy-a.test.ts', baselineTestCount: 3, counterVersion: 2 },
        { file: 'tests/legacy-b.test.ts', baselineTestCount: 3, counterVersion: 2 }
      ],
      recentDecisions: [],
      updatedAt: new Date().toISOString()
    };
    writeFile(getSpecIndexPath(h2Repo), `${JSON.stringify(idx, null, 2)}\n`);
    fs.rmSync(path.join(h2Repo, 'tests', 'legacy-a.test.ts'));
    fs.rmSync(path.join(h2Repo, 'tests', 'legacy-b.test.ts'));
    writeFile(path.join(h2Repo, 'tests', 'merged.test.ts'), 'it("m1",()=>{});\nit("m2",()=>{});\nit("m3",()=>{});\n');
    createChange(h2Repo, { id: 'many-to-one-shrink', mode: 'full', capability: 'parser', lang: 'zh-CN' });
    writeFile(
      path.join(getChangeDir(h2Repo, 'many-to-one-shrink'), 'specs', 'parser', 'spec.md'),
      '# parser\n<!-- specrule-migrate-contract: tests\\legacy-a.test.ts -> tests/merged.test.ts -->\n<!-- specrule-migrate-contract: tests/legacy-b.test.ts -> tests/merged.test.ts -->\n## MODIFIED Requirements\n### Requirement: Parse\nUpdated.\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n'
    );
    expect(checkLivingContractIntegrity(h2Repo, ['src/p.ts'], { changeId: 'many-to-one-shrink' }).ok).toBe(false);

    // [H3] Multi-line Invariant deduplication + fallback isolation
    const multiBase = '# cap\n\n## Requirements\n\n### Requirement: A\nA.\n\n### Invariant:\n- 严禁负数\n';
    const multiDelta = '# cap\n\n## ADDED Requirements\n\n### Requirement: B\nB.\n\n### Invariant:\n- 严禁负数\n';
    const multiMerged = mergeDeltaSpec(multiBase, multiDelta, 'cap');
    expect((multiMerged.mergedMarkdown.match(/^###\s+Invariant\s*:/gim) ?? []).length).toBe(1);

    // [H4] Working-tree rule on committed HEAD spec, `/(a?){25}a{25}/` ReDoS, and `/i |` in reason
    const { repoRoot: h4Repo } = setupRepo('h4-probe-reg');
    writeFile(path.join(h4Repo, 'specrule', 'specs', 'sec', 'spec.md'), '# sec\n## Requirements\n### Requirement: S\nS.\n');
    writeFile(path.join(h4Repo, 'src', 'app.ts'), 'export const ok = 1;\n');
    git(h4Repo, ['add', '-A']);
    git(h4Repo, ['commit', '-m', 'init h4 reg']);

    writeFile(
      path.join(h4Repo, 'specrule', 'specs', 'sec', 'spec.md'),
      '# sec\n<!-- specrule-forbid: /debug_skip/i | 禁止 debug/i | 安全红线 -->\n<!-- specrule-forbid: /http:\\/\\/insecure/i | 严禁明文 HTTP -->\n## Requirements\n### Requirement: S\nS.\n'
    );
    writeFile(path.join(h4Repo, 'src', 'app.ts'), 'export const ok = 1;\nexport const debug_skip = true;\nexport const u = "http://insecure.local";\n');
    const rPipe = specIndexMod.checkForbidGuardrails(h4Repo, ['src/app.ts']);
    expect(rPipe.ok).toBe(false);
    expect(rPipe.violations.filter((v) => v.code === 'GUARDRAIL_VIOLATION').length).toBe(2);

    writeFile(
      path.join(h4Repo, 'specrule', 'specs', 'sec', 'spec.md'),
      '# sec\n<!-- specrule-forbid: /(a?){25}a{25}/ | bad redos -->\n## Requirements\n### Requirement: S\nS.\n'
    );
    const rQRedos = specIndexMod.checkForbidGuardrails(h4Repo, ['src/app.ts']);
    expect(rQRedos.ok).toBe(false);
    expect(rQRedos.violations[0]?.code).toBe('FORBID_INVALID_RULE');
  });
});
