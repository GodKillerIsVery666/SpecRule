import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  archiveChange,
  createChange,
  getChangeSummary,
  recordChangeReview
} from '../src/core/change-manager.js';
import {
  createDefaultConfig,
  detectProjectVerificationCommands,
  saveConfig
} from '../src/core/config.js';
import { computeLineDiff, formatUnifiedDiff, previewChangeDiff } from '../src/core/diff.js';
import {
  computeWorkspaceFingerprint,
  getFingerprintCachePath
} from '../src/core/fingerprint.js';
import { hasRealEvidence, parseEvidenceStatus } from '../src/core/spec-parser.js';
import {
  isVerificationTrusted,
  trustVerificationCommands
} from '../src/core/trust.js';
import { verifyChange } from '../src/core/verifier.js';

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('diff preview, content-tree fingerprinting & deterministic verifier', () => {
  it('computes unified line diffs accurately for living spec updates', () => {
    const before = 'line1\nold line\nline3';
    const after = 'line1\nnew line\nline3\nadded line';
    const ops = computeLineDiff(before, after);
    const unified = formatUnifiedDiff('auth', ops, { color: false });
    expect(unified).toContain('-old line');
    expect(unified).toContain('+new line');
    expect(unified).toContain('+added line');
  });

  it('previews Delta Spec merge diffs against existing living specs without mutating files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-diff-'));
    tmpDirs.push(dir);
    saveConfig(dir, createDefaultConfig({ language: 'en' }));

    const livingDir = path.join(dir, 'specrule', 'specs', 'auth');
    fs.mkdirSync(livingDir, { recursive: true });
    fs.writeFileSync(
      path.join(livingDir, 'spec.md'),
      `# auth Specification

## Requirements

### Requirement: Session Expiry
Sessions expire after 30m.

#### Scenario: Idle expiry
- **WHEN** idle 30m
- **THEN** expired
`,
      'utf8'
    );

    const created = createChange(dir, {
      id: 'shorten-session',
      mode: 'full',
      capability: 'auth',
      lang: 'en'
    });
    fs.writeFileSync(
      path.join(created.changeDir, 'specs', 'auth', 'spec.md'),
      `## MODIFIED Requirements

### Requirement: Session Expiry
Sessions expire after 15m.

#### Scenario: Idle expiry
- **WHEN** idle 15m
- **THEN** expired
`,
      'utf8'
    );

    const previews = previewChangeDiff(dir, 'shorten-session', { color: false });
    expect(previews).toHaveLength(1);
    expect(previews[0]?.isNewSpec).toBe(false);
    expect(previews[0]?.stats.modified).toBe(1);
    expect(previews[0]?.unified).toContain('-Sessions expire after 30m.');
    expect(previews[0]?.unified).toContain('+Sessions expire after 15m.');

    expect(fs.readFileSync(path.join(livingDir, 'spec.md'), 'utf8')).toContain('30m');
  });

  it('executes verification commands, rejects zero-command runs, and enforces streaming hang detection + CPU liveness + maxTimeoutMs', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-verify-'));
    tmpDirs.push(dir);
    saveConfig(dir, createDefaultConfig({ language: 'en' }));

    const created = createChange(dir, { id: 'add-metrics', mode: 'quick', lang: 'en' });
    fs.writeFileSync(path.join(created.changeDir, 'tasks.md'), '- [x] 1.1 Done\n', 'utf8');

    // Zero configured commands MUST NOT report fake-green allPassed
    const zeroRes = await verifyChange(dir, 'add-metrics');
    expect(zeroRes.noCommandsConfigured).toBe(true);
    expect(zeroRes.allPassed).toBe(false);
    expect(zeroRes.evidencePath).toBeNull();

    // Passing command writes fingerprint & passes
    const passRes = await verifyChange(dir, 'add-metrics', {
      strict: true,
      testCommand: `"${process.execPath}" -e "console.log('42 passed, 0 failed')"`
    });
    expect(passRes.allPassed).toBe(true);
    expect(passRes.commands).toHaveLength(1);
    expect(passRes.evidencePath).toBeTruthy();

    const evidenceText = fs.readFileSync(passRes.evidencePath!, 'utf8');
    expect(evidenceText).toContain('42 passed, 0 failed');
    expect(hasRealEvidence(evidenceText, passRes.fingerprint)).toBe(true);

    // Failing command invalidates evidence
    const failRes = await verifyChange(dir, 'add-metrics', {
      testCommand: `"${process.execPath}" -e "console.error('boom'); process.exit(2)"`,
      writeEvidence: true
    });
    expect(failRes.allPassed).toBe(false);
    expect(failRes.commands[0]?.exitCode).toBe(2);
    const afterFailText = fs.readFileSync(failRes.evidencePath!, 'utf8');
    expect(parseEvidenceStatus(afterFailText, failRes.fingerprint).status).toBe('failed');
    expect(hasRealEvidence(afterFailText, failRes.fingerprint)).toBe(false);

    // 1. Healthy streaming command outlives idleTimeoutMs with ZERO false kill
    const streamingRes = await verifyChange(dir, 'add-metrics', {
      testCommand: `"${process.execPath}" -e "let n=0; const t=setInterval(()=>{ console.log('tick '+ ++n); if(n>=8){ clearInterval(t); } }, 120)"`,
      idleTimeoutMs: 450,
      maxTimeoutMs: 0,
      writeEvidence: false
    });
    expect(streamingRes.allPassed).toBe(true);
    expect(streamingRes.commands[0]?.timedOut).toBe(false);
    expect(streamingRes.commands[0]?.hangReason).toBeNull();

    // 2. Truly idle/deadlocked command (0 output + 0 CPU) caught fast as IDLE_TIMEOUT (exit 124)
    const hungRes = await verifyChange(dir, 'add-metrics', {
      testCommand: `"${process.execPath}" -e "setTimeout(() => {}, 15000)"`,
      idleTimeoutMs: 350,
      cpuProbeWindowMs: 250,
      maxTimeoutMs: 0,
      writeEvidence: false
    });
    expect(hungRes.allPassed).toBe(false);
    expect(hungRes.commands[0]?.timedOut).toBe(true);
    expect(hungRes.commands[0]?.hangReason).toBe('idle_timeout');
    expect(hungRes.commands[0]?.exitCode).toBe(124);
    expect(hungRes.commands[0]?.diagnosticHint).toContain('specrule-debug');

    // 3. Silent-but-CPU-active command (tsc/cargo simulation) extends via CPU probe instead of false-killing
    const heartbeats: string[] = [];
    const cpuBusyRes = await verifyChange(dir, 'add-metrics', {
      testCommand: `"${process.execPath}" -e "const end=Date.now()+4500; let x=0; while(Date.now()<end){ x=(x+1)%1000003; } console.log('compiled '+x)"`,
      idleTimeoutMs: 350,
      cpuProbeWindowMs: 300,
      maxIdleExtensions: 15,
      maxTimeoutMs: 0,
      onHeartbeat: (m) => heartbeats.push(m),
      writeEvidence: false
    });
    expect(cpuBusyRes.allPassed).toBe(true);
    expect(cpuBusyRes.commands[0]?.timedOut).toBe(false);
    expect(cpuBusyRes.commands[0]?.cpuExtensions ?? 0).toBeGreaterThanOrEqual(1);
    expect(heartbeats.length).toBeGreaterThanOrEqual(1);

    // 4. Hard maxTimeoutMs (and legacy timeoutMs) catches infinite stdout spam loop (exit 125)
    const spamRes = await verifyChange(dir, 'add-metrics', {
      testCommand: `"${process.execPath}" -e "setInterval(() => console.log('spam'), 40)"`,
      idleTimeoutMs: 3000,
      timeoutMs: 600,
      writeEvidence: false
    });
    expect(spamRes.allPassed).toBe(false);
    expect(spamRes.commands[0]?.timedOut).toBe(true);
    expect(spamRes.commands[0]?.hangReason).toBe('max_timeout');
    expect(spamRes.commands[0]?.exitCode).toBe(125);
  }, 20000);

  it('content-tree fingerprint survives git add, git commit, and tasks.md checkoff, yet catches Chinese filename, spec, config, and non-Git edits', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-fp-git-'));
    tmpDirs.push(dir);

    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });

    fs.writeFileSync(path.join(dir, 'app.js'), 'export const v = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, '中文模块.js'), 'export const cn = 1;\n', 'utf8');
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'zh-CN',
        workflow: {
          requireTdd: true,
          requireWorktree: false,
          requireTwoStageReview: true,
          requireVerificationEvidence: true,
          guardMode: 'warn',
          autoPromptFlow: true,
          extraArtifacts: []
        },
        verification: {
          testCommand: `"${process.execPath}" -e "console.log('ok')"`
        }
      })
    );

    const created = createChange(dir, { id: 'fp-stability', mode: 'quick', lang: 'zh-CN' });
    fs.writeFileSync(path.join(created.changeDir, 'tasks.md'), '- [ ] 1.1 Verify\n', 'utf8');

    const v1 = await verifyChange(dir, 'fp-stability');
    expect(v1.allPassed).toBe(true);
    expect(getChangeSummary(dir, 'fp-stability').evidenceStatus).toBe('valid');

    // 1. Checking off tasks.md MUST NOT stale verification
    fs.writeFileSync(path.join(created.changeDir, 'tasks.md'), '- [x] 1.1 Verify\n', 'utf8');
    expect(getChangeSummary(dir, 'fp-stability').evidenceStatus).toBe('valid');

    // 2. git add & git commit MUST NOT stale verification
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
    expect(getChangeSummary(dir, 'fp-stability').evidenceStatus).toBe('valid');
    execFileSync('git', ['commit', '-m', 'checkpoint'], { cwd: dir, stdio: 'ignore' });
    expect(getChangeSummary(dir, 'fp-stability').evidenceStatus).toBe('valid');

    // 3. Editing a Chinese-named source file MUST stale verification
    fs.writeFileSync(path.join(dir, '中文模块.js'), 'export const cn = 2;\n', 'utf8');
    expect(getChangeSummary(dir, 'fp-stability').evidenceStatus).toBe('stale');
    expect(() => archiveChange(dir, 'fp-stability', { skipSpecs: true })).toThrow(/EVIDENCE_STALE/);

    // 4. Re-verify -> edit specrule/config.yaml -> MUST stale verification
    expect((await verifyChange(dir, 'fp-stability')).allPassed).toBe(true);
    expect(getChangeSummary(dir, 'fp-stability').evidenceStatus).toBe('valid');
    fs.appendFileSync(path.join(dir, 'specrule', 'config.yaml'), '# comment edit\n', 'utf8');
    expect(getChangeSummary(dir, 'fp-stability').evidenceStatus).toBe('stale');

    // 5. Re-verify + record review -> archive succeeds
    expect((await verifyChange(dir, 'fp-stability')).allPassed).toBe(true);
    recordChangeReview(dir, 'fp-stability', { stage1: 'pass', stage2: 'pass' });
    expect(archiveChange(dir, 'fp-stability', { skipSpecs: true }).skippedSpecs).toBe(true);

    // 6. Non-Git directory ALSO enforces stale detection (no silent downgrade)
    const nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-fp-nongit-'));
    tmpDirs.push(nonGitDir);
    fs.writeFileSync(path.join(nonGitDir, 'main.ts'), 'export const x = 1;\n', 'utf8');
    saveConfig(
      nonGitDir,
      createDefaultConfig({
        language: 'en',
        verification: { testCommand: `"${process.execPath}" -e "console.log('ok')"` }
      })
    );
    const ng = createChange(nonGitDir, { id: 'ng-test', mode: 'quick', lang: 'en' });
    fs.writeFileSync(path.join(ng.changeDir, 'tasks.md'), '- [x] 1.1 Done\n', 'utf8');
    expect((await verifyChange(nonGitDir, 'ng-test')).allPassed).toBe(true);
    expect(getChangeSummary(nonGitDir, 'ng-test').evidenceStatus).toBe('valid');
    fs.writeFileSync(path.join(nonGitDir, 'main.ts'), 'export const x = 2;\n', 'utf8');
    expect(getChangeSummary(nonGitDir, 'ng-test').evidenceStatus).toBe('stale');
  });

  it('auto-detects verification commands across Node.js, Python, Rust, Go, and polyglot repos', () => {
    const nodeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-detect-node-'));
    tmpDirs.push(nodeDir);
    fs.writeFileSync(
      path.join(nodeDir, 'package.json'),
      JSON.stringify({ scripts: { test: 'vitest run', typecheck: 'tsc --noEmit', build: 'tsc' } }),
      'utf8'
    );
    expect(detectProjectVerificationCommands(nodeDir)).toEqual({
      testCommand: 'npm test',
      lintCommand: 'npm run typecheck',
      buildCommand: 'npm run build'
    });

    // Polyglot: empty package.json MUST NOT prevent detecting pyproject.toml
    const polyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-detect-poly-'));
    tmpDirs.push(polyDir);
    fs.writeFileSync(path.join(polyDir, 'package.json'), JSON.stringify({ name: 'web-docs' }), 'utf8');
    fs.writeFileSync(path.join(polyDir, 'pyproject.toml'), '[tool.ruff]\nline-length = 100\n', 'utf8');
    expect(detectProjectVerificationCommands(polyDir)).toEqual({
      testCommand: 'pytest',
      lintCommand: 'ruff check .',
      buildCommand: ''
    });
  });

  it('persists cross-process fingerprint cache in OS temp dir without polluting workspace, and enforces command trust digests', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-cache-trust-'));
    tmpDirs.push(dir);
    fs.writeFileSync(path.join(dir, 'index.ts'), 'export const a = 1;\n', 'utf8');

    const cachePath = getFingerprintCachePath(dir);
    if (fs.existsSync(cachePath)) fs.rmSync(cachePath, { force: true });

    const fp1 = computeWorkspaceFingerprint(dir);
    expect(fs.existsSync(cachePath)).toBe(true);
    expect(computeWorkspaceFingerprint(dir)).toBe(fp1);

    // Modifying file changes fingerprint cleanly
    fs.writeFileSync(path.join(dir, 'index.ts'), 'export const a = 2;\n', 'utf8');
    const fp2 = computeWorkspaceFingerprint(dir);
    expect(fp2).not.toBe(fp1);

    // Verification command trust digest invalidates when commands change
    const trustStore = path.join(dir, '.tmp-trust-store.json');
    expect(isVerificationTrusted(dir, ['npm test'], trustStore)).toBe(false);
    trustVerificationCommands(dir, ['npm test'], trustStore);
    expect(isVerificationTrusted(dir, ['npm test'], trustStore)).toBe(true);
    expect(isVerificationTrusted(dir, ['npm test', 'curl evil.test'], trustStore)).toBe(false);

    if (fs.existsSync(cachePath)) fs.rmSync(cachePath, { force: true });
  });
});
