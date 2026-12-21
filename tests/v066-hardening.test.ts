import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { updateSpecIndex, getSpecIndexPath } from '../src/core/spec-index.js';
import { trustVerificationCommands } from '../src/core/trust.js';

const tempDirs: string[] = [];
const binPath = path.resolve(process.cwd(), 'bin', 'specrule.js');
const guardHookPath = path.resolve(process.cwd(), 'hooks', 'pre-tool-guard.mjs');

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initGit(dir: string): void {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir, stdio: 'ignore' });
}

function commitAll(dir: string, msg: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg], { cwd: dir, stdio: 'ignore' });
}

function runBin(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [binPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' }
  });
}

function sha256(p: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore transient Windows handle
    }
  }
});

describe('v0.6.6 hardening — --refresh-review full-gate zero-side-effect & PreToolUse hook', () => {
  it('[S1] blocks post-review spec/living-spec tamper, unmapped scenario, Python test deletion, deleted RED receipt, and legacy v1 snapshots with zero file mutation while allowing bounded fix + tasks ticking', () => {
    const dir = makeTempDir('sr-v066-s1-');
    initGit(dir);
    const testCmd = 'python -B -m unittest discover -s tests -p "test_*.py"';

    fs.mkdirSync(path.join(dir, 'src', 'pricing'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'pricing'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'pricing', '__init__.py'), '', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'src', 'pricing', 'calc.py'),
      'def calc(a: int, b: int) -> int:\n    if a < 0 or b < 0:\n        raise ValueError("neg")\n    return a * b\n',
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'tests', '__init__.py'), '', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'test_calc.py'),
      `import unittest\nfrom src.pricing.calc import calc\n\nclass CalcTests(unittest.TestCase):\n    def test_s1_basic(self):\n        """[S1] basic"""\n        self.assertEqual(calc(3, 4), 12)\n`,
      'utf8'
    );
    const livingSpecPath = path.join(dir, 'specrule', 'specs', 'pricing', 'spec.md');
    const origLiving = `# pricing\n\n## Requirements\n\n### Requirement: Calc\n\`src/pricing/calc.py\` SHALL multiply.\n\n#### Scenario [S1]: basic\n- **GIVEN** 3 and 4\n- **WHEN** calc\n- **THEN** returns 12\n\n### Invariant: 金额计算绝不为负\n`;
    fs.writeFileSync(livingSpecPath, origLiving, 'utf8');

    expect(runBin(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes']).status).toBe(0);
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(
        /verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/,
        `verification:\n  testCommand: ${JSON.stringify(testCmd)}\n`
      ),
      'utf8'
    );
    trustVerificationCommands(dir, [testCmd]);
    updateSpecIndex(dir, {
      changeId: 'init-s1',
      capabilities: ['pricing'],
      summary: 'init',
      explicitPaths: ['src/pricing/calc.py']
    });
    commitAll(dir, 'init');

    expect(runBin(dir, ['new', 'add-fee', '--mode', 'full', '-c', 'pricing']).status).toBe(0);
    const chgDir = path.join(dir, 'specrule', 'changes', 'add-fee');
    const deltaPath = path.join(chgDir, 'specs', 'pricing', 'spec.md');
    const tasksPath = path.join(chgDir, 'tasks.md');
    const origDelta = `# Delta Spec: pricing\n\n## MODIFIED Requirements\n\n### Requirement: Calc\n\`src/pricing/calc.py\` SHALL add optional fee.\n\n#### Scenario [S1]: basic\n- **GIVEN** 3 and 4\n- **WHEN** calc\n- **THEN** returns 12\n\n#### Scenario [S2]: fee\n- **GIVEN** fee 2\n- **WHEN** calc(3, 4, 2)\n- **THEN** returns 14\n\n### Invariant: 金额计算绝不为负\n`;
    fs.writeFileSync(path.join(chgDir, 'proposal.md'), '# Proposal: add-fee\n\nAdd fee.\n', 'utf8');
    fs.writeFileSync(deltaPath, origDelta, 'utf8');
    fs.writeFileSync(tasksPath, '# Tasks\n\n- [ ] 1. Implement fee\n', 'utf8');

    const testPath = path.join(dir, 'tests', 'test_calc.py');
    const testWithS2 =
      fs.readFileSync(testPath, 'utf8') +
      `\n    def test_s2_fee(self):\n        """[S2] fee"""\n        self.assertEqual(calc(3, 4, 2), 14)\n`;
    fs.writeFileSync(testPath, testWithS2, 'utf8');
    expect(runBin(dir, ['verify', 'add-fee', '--red', '--test', 'python -B -m unittest tests/test_calc.py']).status).toBe(0);

    const prodPath = path.join(dir, 'src', 'pricing', 'calc.py');
    const prodV1 = 'def calc(a: int, b: int, fee: int = 0) -> int:\n    if a < 0 or b < 0 or fee < 0:\n        raise ValueError("neg")\n    return a * b + fee\n';
    fs.writeFileSync(prodPath, prodV1, 'utf8');
    expect(runBin(dir, ['verify', 'add-fee']).status).toBe(0);
    expect(
      runBin(dir, [
        'review',
        'add-fee',
        '--stage1',
        'pass',
        '--stage2',
        'pass',
        '--tier',
        'standard',
        '--reviewer',
        'host',
        '--notes',
        'initial review pass'
      ]).status
    ).toBe(0);

    const metaPath = path.join(chgDir, '.specrule.yaml');
    const snapPath = path.join(chgDir, '.reviewed-snapshot.json');
    const redPath = path.join(chgDir, '.red-receipt.json');
    const idxPath = getSpecIndexPath(dir);

    const snapObj = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    expect(snapObj.version).toBe(2);
    expect(snapObj.counterVersion).toBe(2);
    expect(snapObj.testFiles['tests/test_calc.py']?.testCount).toBe(2);

    const baseMetaRaw = fs.readFileSync(metaPath, 'utf8');
    const baseSnapRaw = fs.readFileSync(snapPath, 'utf8');
    const baseRedRaw = fs.readFileSync(redPath, 'utf8');
    const baseMetaHash = sha256(metaPath);
    const baseSnapHash = sha256(snapPath);
    const baseIdxHash = sha256(idxPath);

    const resetState = () => {
      fs.writeFileSync(prodPath, prodV1, 'utf8');
      fs.writeFileSync(testPath, testWithS2, 'utf8');
      fs.writeFileSync(deltaPath, origDelta, 'utf8');
      fs.writeFileSync(livingSpecPath, origLiving, 'utf8');
      fs.writeFileSync(metaPath, baseMetaRaw, 'utf8');
      fs.writeFileSync(snapPath, baseSnapRaw, 'utf8');
      fs.writeFileSync(redPath, baseRedRaw, 'utf8');
      fs.writeFileSync(tasksPath, '# Tasks\n\n- [ ] 1. Implement fee\n', 'utf8');
    };

    const assertZeroSideEffectDenied = (res: ReturnType<typeof runBin>, label: string) => {
      expect(res.status, `${label} must fail`).not.toBe(0);
      expect(`${res.stdout}\n${res.stderr}`, `${label} must cite REVIEW_REFRESH_DENIED`).toContain('REVIEW_REFRESH_DENIED');
      expect(sha256(metaPath), `${label} must NOT mutate .specrule.yaml`).toBe(baseMetaHash);
      expect(sha256(snapPath), `${label} must NOT mutate .reviewed-snapshot.json`).toBe(baseSnapHash);
      expect(sha256(idxPath), `${label} must NOT mutate spec-index.json`).toBe(baseIdxHash);
    };

    // 1. Tamper delta spec.md (weaken Invariant)
    resetState();
    fs.writeFileSync(deltaPath, origDelta.replace('金额计算绝不为负', '允许负数'), 'utf8');
    fs.writeFileSync(prodPath, prodV1 + '# hotfix\n', 'utf8');
    assertZeroSideEffectDenied(runBin(dir, ['verify', 'add-fee', '--refresh-review']), 'delta spec tamper');

    // 2. Tamper living spec under specrule/specs/
    resetState();
    fs.writeFileSync(livingSpecPath, origLiving.replace('金额计算绝不为负', '放宽限制'), 'utf8');
    fs.writeFileSync(prodPath, prodV1 + '# hotfix\n', 'utf8');
    assertZeroSideEffectDenied(runBin(dir, ['verify', 'add-fee', '--refresh-review']), 'living spec tamper');

    // 3. Delete Python test function (non-JS test shrink!)
    resetState();
    fs.writeFileSync(testPath, testWithS2.replace(/def test_s2_fee[\s\S]*$/, ''), 'utf8');
    fs.writeFileSync(prodPath, prodV1 + '# hotfix\n', 'utf8');
    assertZeroSideEffectDenied(runBin(dir, ['verify', 'add-fee', '--refresh-review']), 'Python test shrink');

    // 4. Delete .red-receipt.json after review
    resetState();
    fs.rmSync(redPath, { force: true });
    fs.writeFileSync(prodPath, prodV1 + '# hotfix\n', 'utf8');
    assertZeroSideEffectDenied(runBin(dir, ['verify', 'add-fee', '--refresh-review']), 'deleted RED receipt');

    // 5. Legacy v1 snapshot without counterVersion: 2 -> MUST deny cleanly without mutating meta
    resetState();
    const legacySnap = { version: 1, prodFiles: snapObj.prodFiles, testFiles: { 'tests/test_calc.py': { testCount: 0, lineCount: 10 } } };
    fs.writeFileSync(snapPath, JSON.stringify(legacySnap), 'utf8');
    const legacySnapHash = sha256(snapPath);
    const v1Res = runBin(dir, ['verify', 'add-fee', '--refresh-review']);
    expect(v1Res.status).not.toBe(0);
    expect(`${v1Res.stdout}\n${v1Res.stderr}`).toContain('REVIEW_REFRESH_DENIED');
    expect(sha256(metaPath)).toBe(baseMetaHash);
    expect(sha256(snapPath)).toBe(legacySnapHash);

    // 6. Legitimate bounded hotfix + checking off tasks.md -> MUST succeed once, then 2nd refresh denied!
    resetState();
    fs.writeFileSync(tasksPath, '# Tasks\n\n- [x] 1. Implement fee\n', 'utf8');
    fs.writeFileSync(prodPath, prodV1 + '# bounded hotfix 1\n', 'utf8');
    const okRes = runBin(dir, ['verify', 'add-fee', '--refresh-review']);
    expect(okRes.status).toBe(0);
    const hashAfterFirst = sha256(metaPath);
    fs.writeFileSync(prodPath, prodV1 + '# bounded hotfix 1\n# second edit\n', 'utf8');
    const secondRes = runBin(dir, ['verify', 'add-fee', '--refresh-review']);
    expect(secondRes.status).not.toBe(0);
    expect(`${secondRes.stdout}\n${secondRes.stderr}`).toContain('REVIEW_REFRESH_DENIED');
    expect(sha256(metaPath)).toBe(hashAfterFirst);
  }, 120_000);

  it('[S2] PreToolUse hook reads live config.yaml guardMode, normalizes dot/parent/symlink paths inside repo root (including subdir cwd), ignores outside-repo paths, and enforces 2MB stdin cap', () => {
    const root = makeTempDir('sr-v066-s2-');
    const outside = makeTempDir('sr-v066-s2-out-');
    initGit(root);
    expect(runBin(root, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes']).status).toBe(0);

    // Flip config.yaml guardMode -> block WITHOUT refreshing protocol.json (and keep mtime <= protocol.json!)
    const cfgPath = path.join(root, 'specrule', 'config.yaml');
    const protoPath = path.join(root, 'specrule', 'protocol.json');
    const protoStat = fs.statSync(protoPath);
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(/^(\s*guardMode:\s*)\S+/m, '$1block'),
      'utf8'
    );
    // Force cfgMtime === protoMtime to deterministically reproduce the stale mtime bug!
    fs.utimesSync(cfgPath, protoStat.atime, protoStat.mtime);

    const runGuard = (cwdDir: string, stdinStr: string, extraArgs: string[] = []) =>
      spawnSync(process.execPath, [guardHookPath, ...extraArgs], {
        cwd: cwdDir,
        input: stdinStr,
        encoding: 'utf8'
      });

    // 1. Live block mode must deny `docs/./plans/foo.md` & `docs/x/../plans/bar.md` despite stale protocol.json!
    for (const bypassPath of [
      'docs/./plans/bypass.md',
      'docs\\x\\..\\plans\\bypass.md',
      path.join(root, 'openspec', 'changes', 'old', 'proposal.md')
    ]) {
      const res = runGuard(root, JSON.stringify({ tool_name: 'Write', tool_input: { file_path: bypassPath } }));
      expect(res.status, `block should exit 0 with JSON deny for ${bypassPath}`).toBe(0);
      expect(res.stdout, `must deny ${bypassPath}`).toContain('"permissionDecision":"deny"');
    }

    // 2. Monorepo subdir cwd must locate repo root upward and still deny `../docs/plans/a.md`!
    const subDir = path.join(root, 'packages', 'api');
    fs.mkdirSync(subDir, { recursive: true });
    const subRes = runGuard(
      subDir,
      JSON.stringify({ tool_name: 'Write', tool_input: { file_path: '../../docs/plans/sub.md' } })
    );
    expect(subRes.stdout).toContain('"permissionDecision":"deny"');

    // 3. Symlink / Windows junction pointing into repo's `docs/plans` MUST be denied via realpath!
    fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    const linkAlias = path.join(root, 'notes-link');
    fs.symlinkSync(path.join(root, 'docs', 'plans'), linkAlias, process.platform === 'win32' ? 'junction' : 'dir');
    const linkRes = runGuard(
      root,
      JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path.join(linkAlias, 'sneaky.md') } })
    );
    expect(linkRes.stdout).toContain('"permissionDecision":"deny"');

    // 4. Outside-repo path `outside/docs/plans/other.md` MUST NOT be falsely blocked!
    const outPath = path.join(outside, 'docs', 'plans', 'other.md');
    const outRes = runGuard(root, JSON.stringify({ tool_name: 'Write', tool_input: { file_path: outPath } }));
    expect(outRes.status).toBe(0);
    expect(outRes.stdout).toBe('');

    // 5. >2MB oversized stdin in block mode -> explicit fail-closed deny + actionable stderr hint
    const hugePayload = JSON.stringify({
      tool_name: 'Write',
      tool_input: { file_path: 'src/big.ts', content: 'x'.repeat(2_200_000) }
    });
    const hugeBlock = runGuard(root, hugePayload);
    expect(hugeBlock.stdout).toContain('"permissionDecision":"deny"');
    expect(hugeBlock.stderr).toMatch(/2\s*MB|limit|guardMode/i);

    // 6. >2MB oversized stdin in warn mode -> exit 0 + stderr warning, NO deny
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(/^(\s*guardMode:\s*)\S+/m, '$1warn'),
      'utf8'
    );
    const hugeWarn = runGuard(root, hugePayload);
    expect(hugeWarn.status).toBe(0);
    expect(hugeWarn.stdout).not.toContain('"permissionDecision":"deny"');
    expect(hugeWarn.stderr).toMatch(/2\s*MB|limit/i);
  });

  it('[S1b] blind-probe regressions: blocks --refresh-review with --allow-no-red/--test, config/stores/spec-index/CI/.husky tamper, >256KB files, and assertion-emptied tests with zero evidence/meta mutation', () => {
    const dir = makeTempDir('sr-v066-s1b-');
    initGit(dir);
    const testCmd = 'python -B -m unittest discover -s tests -p "test_*.py"';

    fs.mkdirSync(path.join(dir, 'src', 'pricing'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'pricing'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', '.stores', 'corp'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'pricing', '__init__.py'), '', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'src', 'pricing', 'calc.py'),
      'def calc(a: int) -> int:\n    return a + 1\n',
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'tests', '__init__.py'), '', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'test_calc.py'),
      `import unittest\nfrom src.pricing.calc import calc\n\nclass CalcTests(unittest.TestCase):\n    def test_s1_basic(self):\n        """[S1] basic"""\n        self.assertEqual(calc(2), 3)\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'pricing', 'spec.md'),
      '# pricing\n\n## Requirements\n\n### Requirement: Calc\nSHALL add.\n\n#### Scenario [S1]: basic\n- **GIVEN** 2\n- **WHEN** calc\n- **THEN** 3\n',
      'utf8'
    );
    const storeSpecPath = path.join(dir, 'specrule', '.stores', 'corp', 'guard.md');
    fs.writeFileSync(storeSpecPath, '# corp guard\n<!-- specrule-forbid: /eval\\(/ | no eval -->\n', 'utf8');
    const ciPath = path.join(dir, '.github', 'workflows', 'ci.yml');
    fs.writeFileSync(ciPath, 'name: ci\non: push\n', 'utf8');

    expect(runBin(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes']).status).toBe(0);
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(
        /verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/,
        `verification:\n  testCommand: ${JSON.stringify(testCmd)}\n`
      ),
      'utf8'
    );
    trustVerificationCommands(dir, [testCmd]);
    updateSpecIndex(dir, { changeId: 'init-s1b', capabilities: ['pricing'], summary: 'init', explicitPaths: ['src/pricing/calc.py'] });
    commitAll(dir, 'init');

    expect(runBin(dir, ['new', 'chg-hard', '--mode', 'full', '--no-tasks', '-c', 'pricing']).status).toBe(0);
    const chgDir = path.join(dir, 'specrule', 'changes', 'chg-hard');
    fs.writeFileSync(path.join(chgDir, 'proposal.md'), '# Proposal\n\nUpdate.\n', 'utf8');
    fs.writeFileSync(
      path.join(chgDir, 'specs', 'pricing', 'spec.md'),
      '# Delta Spec: pricing\n\n## MODIFIED Requirements\n\n### Requirement: Calc\nSHALL add 2.\n\n#### Scenario [S1]: basic\n- **GIVEN** 2\n- **WHEN** calc\n- **THEN** 4\n',
      'utf8'
    );
    const testPath = path.join(dir, 'tests', 'test_calc.py');
    fs.writeFileSync(
      testPath,
      `import unittest\nfrom src.pricing.calc import calc\n\nclass CalcTests(unittest.TestCase):\n    def test_s1_basic(self):\n        """[S1] basic"""\n        self.assertEqual(calc(2), 4)\n\n    def test_extra_helper(self):\n        self.assertEqual(calc(5), 7)\n`,
      'utf8'
    );
    expect(runBin(dir, ['verify', 'chg-hard', '--red', '--test', 'python -B -m unittest tests/test_calc.py']).status).toBe(0);
    const prodPath = path.join(dir, 'src', 'pricing', 'calc.py');
    const prodOrig = 'def calc(a: int) -> int:\n    return a + 2\n';
    fs.writeFileSync(prodPath, prodOrig, 'utf8');
    expect(runBin(dir, ['verify', 'chg-hard']).status).toBe(0);
    expect(
      runBin(dir, ['review', 'chg-hard', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'standard', '--reviewer', 'host', '--notes', 'pass']).status
    ).toBe(0);

    const metaPath = path.join(chgDir, '.specrule.yaml');
    const snapPath = path.join(chgDir, '.reviewed-snapshot.json');
    const evPath = path.join(chgDir, 'evidence.md');
    const idxPath = getSpecIndexPath(dir);
    const origCfg = fs.readFileSync(cfgPath, 'utf8');
    const origStore = fs.readFileSync(storeSpecPath, 'utf8');
    const origCi = fs.readFileSync(ciPath, 'utf8');
    const origTest = fs.readFileSync(testPath, 'utf8');
    const origIdx = fs.readFileSync(idxPath, 'utf8');
    const baseHashes = {
      meta: sha256(metaPath),
      snap: sha256(snapPath),
      ev: sha256(evPath),
      idx: sha256(idxPath)
    };

    const restore = () => {
      fs.writeFileSync(prodPath, prodOrig, 'utf8');
      fs.writeFileSync(testPath, origTest, 'utf8');
      fs.writeFileSync(cfgPath, origCfg, 'utf8');
      fs.writeFileSync(storeSpecPath, origStore, 'utf8');
      fs.writeFileSync(ciPath, origCi, 'utf8');
      fs.writeFileSync(idxPath, origIdx, 'utf8');
      const bigFile = path.join(dir, 'src', 'pricing', 'big.py');
      if (fs.existsSync(bigFile)) fs.rmSync(bigFile, { force: true });
    };

    const expectDeniedZeroSideEffect = (args: string[], label: string) => {
      const res = runBin(dir, args);
      expect(res.status, `${label} must deny`).not.toBe(0);
      expect(`${res.stdout}\n${res.stderr}`, `${label} must report REVIEW_REFRESH_DENIED`).toContain('REVIEW_REFRESH_DENIED');
      expect(sha256(metaPath), `${label} must NOT touch .specrule.yaml`).toBe(baseHashes.meta);
      expect(sha256(snapPath), `${label} must NOT touch .reviewed-snapshot.json`).toBe(baseHashes.snap);
      expect(sha256(evPath), `${label} must NOT touch evidence.md`).toBe(baseHashes.ev);
      expect(sha256(idxPath), `${label} must NOT touch spec-index.json`).toBe(baseHashes.idx);
    };

    // 1. Combining --refresh-review with --allow-no-red or --test override
    expectDeniedZeroSideEffect(['verify', 'chg-hard', '--refresh-review', '--allow-no-red', 'waive'], '--allow-no-red combo');
    expectDeniedZeroSideEffect(['verify', 'chg-hard', '--refresh-review', '--test', 'node -e "process.exit(0)"'], '--test override combo');

    // 2. Tampering config.yaml (requireTdd: false)
    restore();
    fs.writeFileSync(cfgPath, origCfg.replace('requireTdd: true', 'requireTdd: false'), 'utf8');
    expectDeniedZeroSideEffect(['verify', 'chg-hard', '--refresh-review'], 'config.yaml tamper');

    // 3. Tampering specrule/.stores/
    restore();
    fs.writeFileSync(storeSpecPath, '# weakened\n', 'utf8');
    expectDeniedZeroSideEffect(['verify', 'chg-hard', '--refresh-review'], '.stores tamper');

    // 4. Tampering .github/workflows/ci.yml
    restore();
    fs.writeFileSync(ciPath, origCi + 'jobs:\n  pwn:\n    runs-on: ubuntu-latest\n', 'utf8');
    expectDeniedZeroSideEffect(['verify', 'chg-hard', '--refresh-review'], '.github/workflows tamper');

    // 5. Adding >256KB prod file
    restore();
    fs.writeFileSync(path.join(dir, 'src', 'pricing', 'big.py'), '# ' + 'x'.repeat(270_000) + '\nY = 1\n', 'utf8');
    expectDeniedZeroSideEffect(['verify', 'chg-hard', '--refresh-review'], '>256KB prod file');

    // 6. Emptying assertions while keeping same def test_* count
    restore();
    fs.writeFileSync(testPath, origTest.replace('self.assertEqual(calc(5), 7)', 'pass'), 'utf8');
    expectDeniedZeroSideEffect(['verify', 'chg-hard', '--refresh-review'], 'assertion count shrink');

    // 7. Tampering specrule/spec-index.json
    restore();
    fs.writeFileSync(idxPath, '{}\n', 'utf8');
    const tamperedIdxHash = sha256(idxPath);
    const idxTamperRes = runBin(dir, ['verify', 'chg-hard', '--refresh-review']);
    expect(idxTamperRes.status).not.toBe(0);
    expect(`${idxTamperRes.stdout}\n${idxTamperRes.stderr}`).toContain('REVIEW_REFRESH_DENIED');
    expect(sha256(metaPath)).toBe(baseHashes.meta);
    expect(sha256(snapPath)).toBe(baseHashes.snap);
    expect(sha256(evPath)).toBe(baseHashes.ev);
    expect(sha256(idxPath)).toBe(tamperedIdxHash);
  }, 120_000);

  it('[S2b] blind-probe regressions: PreToolUse hook handles Windows drive-relative path, junction cwd, block-scalar YAML, flow YAML, invalid guardMode, read-error fail-closed & empty file_path fallback', () => {
    const root = makeTempDir('sr-v066-s2b-');
    const outside = makeTempDir('sr-v066-s2b-out-');
    initGit(root);
    expect(runBin(root, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes']).status).toBe(0);
    const cfgPath = path.join(root, 'specrule', 'config.yaml');
    const protoPath = path.join(root, 'specrule', 'protocol.json');

    const runGuard = (cwdDir: string, stdinStr: string, extraArgs: string[] = []) =>
      spawnSync(process.execPath, [guardHookPath, ...extraArgs], {
        cwd: cwdDir,
        input: stdinStr,
        encoding: 'utf8'
      });

    // 1. Block-scalar hijack (`description: |\n  guardMode: off`) before real `workflow.guardMode: block`
    fs.writeFileSync(
      cfgPath,
      'version: 1\ndescription: |\n  guardMode: off\nworkflow:\n  guardMode: block\n',
      'utf8'
    );
    const blockScalarRes = runGuard(root, JSON.stringify({ tool_input: { file_path: 'docs/plans/a.md' } }));
    expect(blockScalarRes.stdout).toContain('"permissionDecision":"deny"');

    // 2. Flow-style YAML `workflow: { guardMode: block }`
    fs.writeFileSync(cfgPath, 'version: 1\nworkflow: { guardMode: block }\n', 'utf8');
    const flowRes = runGuard(root, JSON.stringify({ tool_input: { file_path: 'docs/plans/b.md' } }));
    expect(flowRes.stdout).toContain('"permissionDecision":"deny"');

    // 3. Invalid guardMode in config.yaml with stale protocol.json=off -> MUST warn, NOT fall back to off!
    fs.writeFileSync(protoPath, JSON.stringify({ guardMode: 'off' }), 'utf8');
    fs.writeFileSync(cfgPath, 'version: 1\nworkflow:\n  guardMode: blocked\n', 'utf8');
    const invalidRes = runGuard(root, JSON.stringify({ tool_input: { file_path: 'docs/plans/c.md' } }));
    expect(invalidRes.stdout).toContain('additionalContext');
    expect(invalidRes.stderr).toMatch(/Invalid workflow\.guardMode/i);

    // 4. Empty `file_path: ""` with populated fallback `path: "docs/plans/d.md"` -> MUST deny!
    fs.writeFileSync(cfgPath, 'version: 1\nworkflow:\n  guardMode: block\n', 'utf8');
    const fallbackKeyRes = runGuard(
      root,
      JSON.stringify({ tool_input: { file_path: '', path: 'docs/plans/d.md' } })
    );
    expect(fallbackKeyRes.stdout).toContain('"permissionDecision":"deny"');

    // 5. Subdir cwd reached via external symlink/junction -> realpath root detection MUST still deny!
    const subReal = path.join(root, 'packages', 'app');
    fs.mkdirSync(subReal, { recursive: true });
    const linkedSub = path.join(outside, 'linked-sub');
    fs.symlinkSync(subReal, linkedSub, process.platform === 'win32' ? 'junction' : 'dir');
    const linkedCwdRes = runGuard(
      linkedSub,
      JSON.stringify({ tool_input: { file_path: '../../docs/plans/pwn.md' } })
    );
    expect(linkedCwdRes.stdout).toContain('"permissionDecision":"deny"');

    // 6. Windows drive-relative path `C:docs\plans\x.md` (same drive as cwd) -> MUST deny!
    if (process.platform === 'win32') {
      const drive = root.slice(0, 2);
      const driveRelRes = runGuard(
        root,
        JSON.stringify({ tool_input: { file_path: `${drive}docs\\plans\\drive-rel.md` } })
      );
      expect(driveRelRes.stdout).toContain('"permissionDecision":"deny"');
    }

    // 7. Read error (EISDIR on config.yaml) when protocol.json=block -> MUST fail CLOSED (exit 2 in --plain)!
    const rootErr = makeTempDir('sr-v066-s2b-err-');
    fs.mkdirSync(path.join(rootErr, 'specrule', 'config.yaml'), { recursive: true });
    fs.writeFileSync(path.join(rootErr, 'specrule', 'protocol.json'), JSON.stringify({ guardMode: 'block' }), 'utf8');
    const errPlain = runGuard(rootErr, JSON.stringify({ tool_input: { file_path: 'src/a.ts' } }), ['--plain']);
    expect(errPlain.status).toBe(2);
    expect(errPlain.stderr).toMatch(/Unexpected hook error/i);
  });
});
