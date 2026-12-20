import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { uninstallToolAdapters } from '../src/adapters/installer.js';
import { runFinishCommand } from '../src/commands/finish.js';
import { runVerifyCommand } from '../src/commands/verify.js';
import { createChange, upgradeChangeMode } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { sanitizeCapabilityName } from '../src/core/paths.js';
import { hasStrictRiskSignal } from '../src/core/review-planner.js';
import { scanScenarioTraceability } from '../src/core/traceability.js';
import { getChangeStaleDays, readChangeMetadata } from '../src/core/validator.js';

async function withTempDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-v065-'));
  try { return await fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

describe('v0.6.5 blind adversarial probe', () => {
  it('[S5] [Invariant] uninstallToolAdapters must not traverse intermediate symlink outside projectRoot', async () => {
    await withTempDir((base) => {
      const root = path.join(base, 'repo');
      const outside = path.join(base, 'outside-cmds');
      for (const d of [path.join(root, '.claude'), path.join(root, '.agents'), path.join(root, 'user-empty'), path.join(outside, 'sr')]) fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(outside, 'sr', 'explore.md'), '# keep\n', 'utf8');
      fs.writeFileSync(path.join(root, '.agents', 'keep.txt'), 'keep\n', 'utf8');
      fs.symlinkSync(outside, path.join(root, '.claude', 'commands'), process.platform === 'win32' ? 'junction' : 'dir');
      uninstallToolAdapters(root);
      expect({
        outsideDir: fs.existsSync(path.join(outside, 'sr')),
        outsideFile: fs.existsSync(path.join(outside, 'sr', 'explore.md')),
        linkIntact: fs.lstatSync(path.join(root, '.claude', 'commands')).isSymbolicLink(),
        nonWhitelist: fs.existsSync(path.join(root, 'user-empty')),
        userFile: fs.existsSync(path.join(root, '.agents', 'keep.txt'))
      }).toEqual({ outsideDir: true, outsideFile: true, linkIntact: true, nonWhitelist: true, userFile: true });
    });
  });

  it('[S4] Python docstring traceability handles escaped triple-quotes, multiline skip decorators, and non-docstring expressions', async () => {
    await withTempDir((root) => {
      saveConfig(root, createDefaultConfig());
      createChange(root, { id: 'py-doc', mode: 'full', capability: 'spec-engine', lang: 'zh-CN' });
      const specBody = '# Delta Spec: spec-engine\n## ADDED Requirements\n### Requirement: PyTrace\n'
        + '#### Scenario [S1]: escaped triple\n- WHEN x\n#### Scenario [S2]: typed sig\n- WHEN x\n'
        + '#### Scenario [S3]: inline doc\n- WHEN x\n#### Scenario [S4]: non-doc expr & f/b\n- WHEN x\n'
        + '#### Scenario [S5]: multiline deco skip\n- WHEN x\n#### Scenario [S6]: overlong doc\n- WHEN x\n';
      fs.writeFileSync(path.join(root, 'specrule', 'changes', 'py-doc', 'specs', 'spec-engine', 'spec.md'), specBody, 'utf8');
      const filler = Array.from({ length: 40 }, (_, i) => `    line_${i}`).join('\n');
      const pyCode = [
        'def test_escaped_triple():\n    """Verify \\""" delimiter for [S1]"""\n    pass',
        'async def test_typed_sig(\n    x: int,\n    cfg: dict[str, int] = {"a:b": 1},\n) -> None:\n    r"""@spec S2"""\n    pass',
        'def test_inline_doc(): """[S3]"""',
        'def test_non_doc():\n    "[S4]".upper()\n    rf"[S4]"\n    fr"""[S4]"""\n    b"""[S4]"""\n    pass',
        '@pytest.mark.skip(reason="wip")\n@pytest.mark.parametrize(\n    "v",\n    [1, 2],\n)\ndef test_multiline_skip(v):\n    """[S5]"""\n    pass',
        `def test_overlong_doc():\n    """\n    [S6]\n${filler}\n    """\n    pass`
      ].join('\n');
      fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
      fs.writeFileSync(path.join(root, 'tests', 'test_py_doc.py'), pyCode, 'utf8');
      const rep = scanScenarioTraceability(root, 'py-doc');
      const active = rep.mapped.filter((m) => !m.skipped).map((m) => m.scenarioId).sort();
      expect({ active, skipped: rep.skippedIds.sort(), unmapped: rep.unmappedIds.sort() })
        .toEqual({ active: ['S1', 'S2', 'S3'], skipped: ['S5'], unmapped: ['S4', 'S6'] });
    });
  });

  it('[S1] [S2] quick escalation migrates multiline invariants cleanly, strips stale mode hint, blocks blank waiver, and aligns risk classifier', async () => {
    await withTempDir(async (root) => {
      execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' });
      saveConfig(root, createDefaultConfig({ verification: { testCommand: '' } }));
      fs.mkdirSync(path.join(root, 'src', 'auth'), { recursive: true });
      for (const f of ['src/auth/guard.ts', 'src/a.ts', 'src/b.ts', 'src/c.ts']) fs.writeFileSync(path.join(root, f), 'export const v = 1;\n', 'utf8');
      fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
      fs.writeFileSync(path.join(root, 'tests', 'q.test.ts'), '// @spec S1\n// @spec S2\n', 'utf8');
      createChange(root, { id: 'q-esc', mode: 'quick', lang: 'zh-CN' });
      fs.writeFileSync(path.join(root, 'specrule', 'changes', 'q-esc', 'spec.md'), '#### 场景 [S1]: 正常\n- **WHEN** ok\n#### 场景 [S2]: 异常\n- **WHEN** bad\n### 不变量:\n严禁绕过常量时间签名校验\n', 'utf8');
      const errs: string[] = [];
      const [origErr, origLog, origExit] = [console.error, console.log, process.exitCode];
      let exitClose: number | string | undefined;
      let exitBlank: number | string | undefined;
      try {
        console.error = (...a: unknown[]) => errs.push(a.join(' '));
        console.log = () => {};
        process.exitCode = 0;
        await runVerifyCommand('q-esc', { close: true, trust: true, test: 'node -e "process.exit(0)"', cwd: root });
        exitClose = process.exitCode;
        process.exitCode = 0;
        await runFinishCommand('q-esc', { allowNoRed: '  \t ', trust: true, test: 'node -e "process.exit(0)"', json: true, cwd: root });
        exitBlank = process.exitCode;
      } finally {
        [console.error, console.log, process.exitCode] = [origErr, origLog, origExit ?? 0];
      }
      const d1Path = path.join(root, 'specrule', 'changes', 'q-esc', 'specs', 'q-esc', 'spec.md');
      const d1 = fs.readFileSync(d1Path, 'utf8');
      fs.writeFileSync(d1Path, `${d1}\n<!-- KEEP -->\n`, 'utf8');
      upgradeChangeMode(root, 'q-esc', 'full', { noTasks: true, escalatedFromQuick: true, lang: 'zh-CN' });
      createChange(root, { id: 'q-html', mode: 'quick', lang: 'zh-CN' });
      fs.writeFileSync(path.join(root, 'specrule', 'changes', 'q-html', 'spec.md'), '#### 场景 [S1]: 正常\n- **WHEN** a\n### 不变量: <!--\n待补\n-->\n', 'utf8');
      upgradeChangeMode(root, 'q-html', 'full', { noTasks: true, escalatedFromQuick: true, lang: 'zh-CN' });
      const d2 = fs.readFileSync(path.join(root, 'specrule', 'changes', 'q-html', 'specs', 'q-html', 'spec.md'), 'utf8');
      expect({
        exitClose, exitBlank, noStaleModeHint: !errs.join('\n').includes('specrule mode'),
        noTasks: !fs.existsSync(path.join(root, 'specrule', 'changes', 'q-esc', 'tasks.md')),
        preservedInv: d1.includes('严禁绕过常量时间签名校验'),
        idempotent: fs.readFileSync(d1Path, 'utf8').includes('<!-- KEEP -->'),
        escalated: readChangeMetadata(path.join(root, 'specrule', 'changes', 'q-esc'), 'q-esc').escalatedFromQuick === true,
        noBrokenComment: !d2.includes('<!--')
      }).toEqual({ exitClose: 4, exitBlank: 2, noStaleModeHint: true, noTasks: true, preservedInv: true, idempotent: true, escalated: true, noBrokenComment: true });
      expect([
        hasStrictRiskSignal('src/cache/tokenCache.ts', 'timingSafeEqual(a, b)'),
        hasStrictRiskSignal('src/sig.py', 'hmac.new(k, m)'),
        hasStrictRiskSignal('src/cache/TokenStore.ts', 'await redis.get(k)'),
        hasStrictRiskSignal('src/utils/tokenizer.ts', 'export const tokenize = (s: string) => s.split(" ");')
      ]).toEqual([true, true, true, false]);
    });
  });

  it('[S3] [S6] sanitizeCapabilityName blocks invalid/reserved names without residue and getChangeStaleDays handles corrupt/future timestamps', async () => {
    await withTempDir((root) => {
      saveConfig(root, createDefaultConfig());
      const validOut = ['计费', 'cafe\u0301', '用户-认证', '计费\u200b'].map(sanitizeCapabilityName);
      const badRejected = ['', '   ', '..', 'a/b', 'COM1.spec', 'lpt9 ', '-CON', 'com1\u200b', '***', '\u200b\ufeff'].every((raw) => {
        try { sanitizeCapabilityName(raw); return false; } catch (e) { return (e as { code?: string }).code === 'INVALID_CAPABILITY_NAME'; }
      });
      let cleanFail = false;
      try { createChange(root, { id: 'bad-cap', mode: 'full', capability: 'COM1.spec', lang: 'zh-CN' }); } catch (e) {
        cleanFail = (e as { code?: string }).code === 'INVALID_CAPABILITY_NAME' && !fs.existsSync(path.join(root, 'specrule', 'changes', 'bad-cap'));
      }
      expect({ validOut, badRejected, cleanFail }).toEqual({ validOut: ['计费', 'café', '用户-认证', '计费'], badRejected: true, cleanFail: true });
      const nowMs = Date.parse('2026-12-20T00:00:00.000Z');
      for (const [id, yaml] of [
        ['st-future', 'id: st-future\nmode: quick\nupdatedAt: "2099-01-01T00:00:00.000Z"\n'],
        ['st-bad', 'id: st-bad\nmode: quick\ncreatedAt: "2026-11-20T00:00:00.000Z"\nupdatedAt: "not-a-date"\n'],
        ['st-corrupt', ': [corrupt yaml\n']
      ] as const) {
        createChange(root, { id, mode: 'quick', lang: 'en' });
        fs.writeFileSync(path.join(root, 'specrule', 'changes', id, '.specrule.yaml'), yaml, 'utf8');
      }
      const cDir = path.join(root, 'specrule', 'changes', 'st-corrupt');
      fs.utimesSync(cDir, new Date(nowMs - 20 * 86_400_000), new Date(nowMs - 20 * 86_400_000));
      expect({
        futureDays: getChangeStaleDays(root, 'st-future', nowMs),
        fallbackCreatedDays: getChangeStaleDays(root, 'st-bad', nowMs),
        fallbackMtimeDays: getChangeStaleDays(root, 'st-corrupt', nowMs)
      }).toEqual({ futureDays: 0, fallbackCreatedDays: 30, fallbackMtimeDays: 20 });
    });
  });
});
