import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import {
  buildHandoffSummary,
  renderHandoffMarkdown,
  writeHandoffFileSafely
} from '../src/core/handoff.js';
import { querySpecContext } from '../src/core/spec-index/context-and-integrity.js';
import {
  collectWorkingAgreements,
  renderWorkingAgreementsBanner
} from '../src/core/working-agreements.js';

const CLI_BIN = path.resolve(process.cwd(), 'bin', 'specrule.js');
const SESSION_HOOK = path.resolve(process.cwd(), 'hooks', 'session-start.mjs');
const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  return fs.realpathSync.native(dir);
}

function makeTempRepo(prefix: string): string {
  const real = makeTempDir(prefix);
  execFileSync('git', ['init'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'wa@specrule.local'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'WA Test'], { cwd: real, stdio: 'ignore' });
  fs.writeFileSync(path.join(real, 'package.json'), '{"name":"wa-repo","version":"1.0.0"}\n', 'utf8');
  fs.mkdirSync(path.join(real, 'src'), { recursive: true });
  fs.writeFileSync(path.join(real, 'src', 'app.ts'), 'export const app = 1;\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: real, stdio: 'ignore' });
  execFileSync(process.execPath, [CLI_BIN, 'init', '--yes', '--tools', 'universal', '--lang', 'zh-CN'], {
    cwd: real,
    stdio: 'ignore'
  });
  execFileSync('git', ['add', '.'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'specrule init'], { cwd: real, stdio: 'ignore' });
  return real;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.shift()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.14.0 Working Agreements Compaction Survival (local-rules.md & project.md)', () => {
  // @spec S1
  it('[S1] extracts local-first working agreements while ignoring fenced blocks, HTML comments, and unrelated sections', () => {
    const repo = makeTempRepo('wa-s1');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'local-rules.md'),
      [
        '# Local Rules',
        '<!-- - Commented fake local rule -->',
        '```md',
        '- Fenced fake local rule',
        '```',
        '## Working Agreements',
        '- \x1b[31mKeep external review requests single-shot (1 turn max)\x1b[0m',
        '- Never auto git push without explicit user approval',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'project.md'),
      [
        '# Project Context',
        '## 技术栈与目录结构',
        '- Node.js 24 + TypeScript (must NOT appear as agreement)',
        '## 工程约定与硬约束',
        '<!-- placeholder comment -->',
        '- Cross-platform Windows/macOS/Linux native CLI only',
        '- Never auto git push without explicit user approval',
        '```',
        '- Fake fenced project rule',
        '```',
        ''
      ].join('\n'),
      'utf8'
    );

    const items = collectWorkingAgreements(repo);
    expect(items.map((i) => i.source)).toEqual(['local', 'local', 'project']);
    expect(items[0]?.text).toBe('Keep external review requests single-shot (1 turn max)');
    expect(items[1]?.text).toBe('Never auto git push without explicit user approval');
    expect(items[2]?.text).toBe('Cross-platform Windows/macOS/Linux native CLI only');
    const joined = items.map((i) => i.text).join('\n');
    expect(joined).not.toContain('Fenced fake');
    expect(joined).not.toContain('Commented fake');
    expect(joined).not.toContain('Node.js 24');
    expect(joined).not.toContain('\x1b[');

    const banner = renderWorkingAgreementsBanner(repo, 'zh-CN');
    expect(banner.length).toBeGreaterThanOrEqual(4);
    expect(banner[0]).toContain('工作约定');
  });

  // @spec S2
  it('[S2] surfaces working agreements across handoff, session-start hook, new, and truncated context radar', () => {
    const repo = makeTempRepo('wa-s2');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'local-rules.md'),
      '## Working Agreements\n- Strict 1-request budget per external roundtable turn\n',
      'utf8'
    );
    // Seed 6 living specs so context radar exceeds 20 lines and tests critical-priority survival
    for (let i = 1; i <= 6; i++) {
      const capDir = path.join(repo, 'specrule', 'specs', `cap-${i}`);
      fs.mkdirSync(capDir, { recursive: true });
      fs.writeFileSync(
        path.join(capDir, 'spec.md'),
        `# cap-${i} Specification\n\n## Requirements\n\n### Requirement: R${i}\nUses \`src/app.ts\`.\n\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n\n### Invariant: Inv ${i}A\n### Invariant: Inv ${i}B\n### Invariant: Inv ${i}C\n`,
        'utf8'
      );
    }

    // 1. handoff summary & markdown
    const handoff = buildHandoffSummary(repo, undefined, 'zh-CN');
    expect(handoff.workingAgreements).toEqual([
      '[local] Strict 1-request budget per external roundtable turn'
    ]);
    const handoffMd = renderHandoffMarkdown(handoff, 'zh-CN');
    expect(handoffMd).toContain('Strict 1-request budget per external roundtable turn');
    const waIdx = handoffMd.indexOf('Strict 1-request budget');
    const invIdx = handoffMd.indexOf('必须守住的活规范不变量');
    if (invIdx !== -1) expect(waIdx).toBeLessThan(invIdx);

    // 2. session-start.mjs --plain
    const hookRes = spawnSync(process.execPath, [SESSION_HOOK, '--plain'], {
      cwd: repo,
      encoding: 'utf8'
    });
    expect(hookRes.status).toBe(0);
    expect(hookRes.stdout).toContain('Working Agreements (MUST follow):');
    expect(hookRes.stdout).toContain('Strict 1-request budget per external roundtable turn');

    // 3. specrule new output
    const newOut = execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-wa', '--mode', 'quick', '--title', 'WA Check'],
      { cwd: repo, encoding: 'utf8' }
    );
    expect(newOut).toContain('Strict 1-request budget per external roundtable turn');

    // 4. truncated querySpecContext (maxLines: 20) preserves working agreements
    const ctx = querySpecContext(repo, ['src/app.ts'], { lang: 'zh-CN', maxLines: 20 });
    expect(ctx.renderedText).toContain('Strict 1-request budget per external roundtable turn');
  });

  // @spec S3
  it('[S3] rejects symlinked local-rules.md fail-closed, blocks handoff overwrite, and isolates local-rules.md from codeFingerprint', () => {
    const repo = makeTempRepo('wa-s3');
    const outside = makeTempDir('wa-outside');
    const secretFile = path.join(outside, 'secret.md');
    fs.writeFileSync(secretFile, '- EXFILTRATED_EXTERNAL_RULE_DO_NOT_READ\n', 'utf8');

    // 1. Editing real in-repo local-rules.md MUST NOT change computeWorkspaceFingerprint
    const fpBefore = computeWorkspaceFingerprint(repo, { useDiskCache: false });
    const localPath = path.join(repo, 'specrule', 'local-rules.md');
    fs.writeFileSync(localPath, '- Local rule alpha\n', 'utf8');
    const fpAfter = computeWorkspaceFingerprint(repo, { useDiskCache: false });
    expect(fpAfter).toBe(fpBefore);

    // 2. writeHandoffFileSafely MUST refuse overwriting specrule/local-rules.md and specrule/project.md
    expect(() =>
      writeHandoffFileSafely(repo, '# spoof', { out: 'specrule/local-rules.md' })
    ).toThrow(/protected repository path/i);
    expect(() =>
      writeHandoffFileSafely(repo, '# spoof', { out: 'specrule/project.md' })
    ).toThrow(/protected repository path/i);

    // 3. Symlinked local-rules.md pointing outside repo MUST be rejected fail-closed in both TS & hook
    fs.rmSync(localPath);
    let linked = false;
    try {
      fs.symlinkSync(secretFile, localPath, 'file');
      linked = true;
    } catch {
      // Fallback: directory junction on Windows without Developer Mode
      const srDir = path.join(repo, 'specrule');
      const altRepo = makeTempRepo('wa-s3-junc');
      fs.rmSync(path.join(altRepo, 'specrule'), { recursive: true, force: true });
      try {
        fs.symlinkSync(outside, path.join(altRepo, 'specrule'), 'junction');
        fs.writeFileSync(path.join(outside, 'local-rules.md'), '- EXFILTRATED_JUNCTION\n', 'utf8');
        expect(collectWorkingAgreements(altRepo)).toEqual([]);
        const hookJunc = spawnSync(process.execPath, [SESSION_HOOK, '--plain'], {
          cwd: altRepo,
          encoding: 'utf8'
        });
        expect(hookJunc.stdout).not.toContain('EXFILTRATED_JUNCTION');
      } catch {
        void srDir;
      }
    }
    if (linked) {
      expect(collectWorkingAgreements(repo)).toEqual([]);
      const hookSym = spawnSync(process.execPath, [SESSION_HOOK, '--plain'], {
        cwd: repo,
        encoding: 'utf8'
      });
      expect(hookSym.stdout).not.toContain('EXFILTRATED_EXTERNAL_RULE_DO_NOT_READ');
    }
  });

  // @spec S4
  it('[S4] emits zero working-agreement lines on a freshly initialized default repository', () => {
    const repo = makeTempRepo('wa-s4');
    expect(collectWorkingAgreements(repo)).toEqual([]);
    expect(renderWorkingAgreementsBanner(repo, 'zh-CN')).toEqual([]);
    const handoff = buildHandoffSummary(repo, undefined, 'zh-CN');
    expect(handoff.workingAgreements).toEqual([]);
    const hookRes = spawnSync(process.execPath, [SESSION_HOOK, '--plain'], {
      cwd: repo,
      encoding: 'utf8'
    });
    expect(hookRes.status).toBe(0);
    expect(hookRes.stdout).not.toContain('Working Agreements');
  });
});
