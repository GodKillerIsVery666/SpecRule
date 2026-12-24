import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfigSafe } from '../src/core/config.js';
import { installGitGuard } from '../src/core/git-guard.js';
import { classifyRedOutput } from '../src/core/red-receipt/output-classifier.js';
import { checkForbidGuardrails } from '../src/core/spec-guardrails.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function initGitRepo(dir: string): void {
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'audit@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Audit'], { cwd: dir, stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'auth'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'specrule', 'config.yaml'), 'version: 1\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'specrule', 'specs', 'auth', 'spec.md'),
    [
      '# Auth Spec',
      '## Requirements',
      '### Requirement: No Eval',
      '<!-- specrule-forbid: /eval\\(/ in src/auth/** | no eval -->',
      '#### Scenario [S1]: Reject eval',
      '- **WHEN** code runs',
      '- **THEN** eval is forbidden'
    ].join('\n'),
    'utf8'
  );
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
}

afterEach(() => {
  for (const d of temps.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('v0122 blind adversarial audit', () => {
  it('[S2] Invariant: rejects guardrail migration into hidden dir or junctioned living specs dir', () => {
    const repo = makeTmp('sr-probe-guard-');
    initGitRepo(repo);

    // Attack A: move baseline rule into hidden specrule/specs/.hidden/spec.md
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'auth', 'spec.md'),
      '# Auth Spec\n## Requirements\n### Requirement: No Eval\n#### Scenario [S1]: Empty\n- ok\n',
      'utf8'
    );
    const hiddenDir = path.join(repo, 'specrule', 'specs', '.hidden');
    fs.mkdirSync(hiddenDir, { recursive: true });
    fs.writeFileSync(
      path.join(hiddenDir, 'spec.md'),
      '# Hidden\n## Requirements\n### Requirement: Decoy\n<!-- specrule-forbid: /eval\\(/ in src/auth/** | no eval -->\n',
      'utf8'
    );
    const hiddenRes = checkForbidGuardrails(repo, []);
    expect(hiddenRes.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);

    // Attack B: swap specrule/specs to an in-repo junction pointing at docs/fake-specs
    const backup = path.join(repo, 'docs', 'fake-specs');
    fs.mkdirSync(backup, { recursive: true });
    fs.cpSync(path.join(repo, 'specrule', 'specs', 'auth'), path.join(backup, 'auth'), { recursive: true });
    fs.cpSync(hiddenDir, path.join(backup, 'legit'), { recursive: true });
    fs.rmSync(path.join(repo, 'specrule', 'specs'), { recursive: true, force: true });
    fs.symlinkSync(backup, path.join(repo, 'specrule', 'specs'), process.platform === 'win32' ? 'junction' : 'dir');
    const juncRes = checkForbidGuardrails(repo, []);
    expect(juncRes.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);
    expect(juncRes.ok).toBe(false);
  });

  it('[S3] Invariant: loadConfigSafe fails closed on proto keys, non-object workflow, and non-object root YAML', () => {
    const dir = makeTmp('sr-probe-cfg-');
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });

    fs.writeFileSync(cfgPath, 'workflow:\n  riskGlobs:\n    strict: ["src/a.ts"]\n    __proto__: ["x"]\n', 'utf8');
    expect(loadConfigSafe(dir).configErrors.length).toBeGreaterThan(0);

    fs.writeFileSync(cfgPath, 'workflow: "not-an-object"\n', 'utf8');
    const wfRes = loadConfigSafe(dir);
    expect(Boolean(wfRes.parseError) || wfRes.configErrors.length > 0).toBe(true);

    fs.writeFileSync(cfgPath, '- item1\n- item2\n', 'utf8');
    const rootRes = loadConfigSafe(dir);
    expect(Boolean(rootRes.parseError) || rootRes.configErrors.length > 0).toBe(true);
  });

  it('[S5] git-guard blocks quoted root .probes/ path emitted on tab/quote filenames', () => {
    const repo = makeTmp('sr-probe-gg-');
    initGitRepo(repo);
    const installed = installGitGuard(repo);
    const hookBody = fs.readFileSync(installed.hookPath!, 'utf8');
    const match = hookBody.match(/grep -Ei "([^"]+)"/);
    const re = new RegExp(match![1]!, 'i');

    expect(re.test('.probes/blind.test.ts')).toBe(true);
    expect(re.test('.probes')).toBe(false);
    // Git emits double-quoted path even with core.quotepath=false when name contains \t or "
    expect(re.test('".probes/a\\tb.test.ts"')).toBe(true);
  });

  it('[S8] classifyRedOutput catches dotted Python/XML SyntaxError/ParseError and preserves toThrow(SyntaxError) frame', () => {
    const pyDotted = classifyRedOutput('builtins.SyntaxError: invalid syntax\n', 1);
    expect(pyDotted.quality).toBe('invalid');

    const xmlDotted = classifyRedOutput('xml.etree.ElementTree.ParseError: not well-formed\n', 1);
    expect(xmlDotted.quality).toBe('invalid');

    const validToThrowFrame = classifyRedOutput(
      [
        'FAIL tests/parser.test.ts > rejects malformed input',
        'AssertionError: expected [Function] to throw',
        '> 12 |   expect(() => parse(bad)).toThrow(SyntaxError);'
      ].join('\n'),
      1
    );
    expect(validToThrowFrame.quality).toBe('strong');
  });
});
