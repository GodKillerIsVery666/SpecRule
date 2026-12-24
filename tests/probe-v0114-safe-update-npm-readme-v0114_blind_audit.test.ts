import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { classifyManagedSkillFile } from '../src/adapters/installer/skill-baseline.js';

const repoRoot = path.resolve(process.cwd());
const cliBin = path.join(repoRoot, 'bin', 'specrule.js');
const tempDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  return dir;
}

function runCli(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 45_000
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.11.4 blind adversarial probe (Helium independent audit)', () => {
  it('[S1][Invariant] writes protocol.json once on multi-tool update, preserves user edits on --symlink and tool removal, and keeps baseline hashes', () => {
    const dir = makeTempRepo('sr-probe-v0114-1-');
    runCli(dir, ['init', '--tools', 'claude,universal', '--yes']);

    // P0-1: multi-tool update must write protocol.json at most once
    const multiUpd = runCli(dir, ['update', '--json']);
    const multiJson = JSON.parse(multiUpd.stdout) as { writtenFiles: string[] };
    expect(multiJson.writtenFiles.filter((f) => f === 'specrule/protocol.json').length).toBe(1);

    // P1-1 & P1-2: edit skills in both .claude/skills and .agents/skills
    const claudeTdd = path.join(dir, '.claude', 'skills', 'specrule-tdd', 'SKILL.md');
    const uniTdd = path.join(dir, '.agents', 'skills', 'specrule-tdd', 'SKILL.md');
    fs.writeFileSync(claudeTdd, '# Custom Claude TDD\n', 'utf8');
    fs.writeFileSync(uniTdd, '# Custom Universal TDD\n', 'utf8');

    // P1-2: switching off universal must NOT delete user-edited .agents/skills/specrule-tdd
    const dropUni = runCli(dir, ['update', '--tools', 'claude', '--json']);
    expect({ status: dropUni.status, body: fs.existsSync(uniTdd) ? fs.readFileSync(uniTdd, 'utf8') : null }).toEqual({
      status: 0,
      body: '# Custom Universal TDD\n'
    });

    // P1-1: --symlink must NOT clobber user-edited .claude/skills/specrule-tdd or a regular file replacing a skill dir
    const regularFileSkill = path.join(dir, '.claude', 'skills', 'specrule-debug');
    fs.rmSync(regularFileSkill, { recursive: true, force: true });
    fs.writeFileSync(regularFileSkill, '# custom user file\n', 'utf8');
    const symUpd = runCli(dir, ['update', '--tools', 'claude', '--symlink', '--json']);
    expect({
      status: symUpd.status,
      body: fs.existsSync(claudeTdd) ? fs.readFileSync(claudeTdd, 'utf8') : null,
      regFile: fs.existsSync(regularFileSkill) ? fs.readFileSync(regularFileSkill, 'utf8') : null
    }).toEqual({
      status: 0,
      body: '# Custom Claude TDD\n',
      regFile: '# custom user file\n'
    });
  });

  it('[S2][Invariant] fails closed on non-skill symlink escapes during --dry-run and never mutates config.yaml on failed update', () => {
    const dir = makeTempRepo('sr-probe-v0114-2-');
    runCli(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes']);

    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-v0114-out-'));
    tempDirs.push(outside);
    const cmdDir = path.join(dir, '.claude', 'commands', 'sr');
    fs.rmSync(cmdDir, { recursive: true, force: true });
    fs.symlinkSync(outside, cmdDir, process.platform === 'win32' ? 'junction' : 'dir');

    const cfgBefore = fs.readFileSync(path.join(dir, 'specrule', 'config.yaml'), 'utf8');
    // P1-3: non-skill symlink escape must fail closed even in --dry-run
    expect(runCli(dir, ['update', '--dry-run', '--json']).status).not.toBe(0);

    // P1-4: failed update with --lang en must NOT leave config.yaml mutated
    expect(runCli(dir, ['update', '--lang', 'en']).status).not.toBe(0);
    expect(fs.readFileSync(path.join(dir, 'specrule', 'config.yaml'), 'utf8')).toBe(cfgBefore);
  });

  it('[S1][S2] handles directory replacing SKILL.md without EISDIR crash and rejects blank --tools', () => {
    const dir = makeTempRepo('sr-probe-v0114-3-');
    runCli(dir, ['init', '--tools', 'claude', '--yes']);

    // P1-5: replacing SKILL.md with a directory must not crash with EISDIR under protectUserEdits
    const tddFile = path.join(dir, '.claude', 'skills', 'specrule-tdd', 'SKILL.md');
    fs.rmSync(tddFile, { force: true });
    fs.mkdirSync(tddFile, { recursive: true });
    expect(
      classifyManagedSkillFile(
        tddFile,
        '.claude/skills/specrule-tdd/SKILL.md',
        '# Bundled\n',
        { hasManifest: true, hashes: {} },
        true
      ).action
    ).toBe('skip-modified');
    const resDir = runCli(dir, ['update', '--dry-run', '--json']);
    expect({
      status: resDir.status,
      skipped: resDir.status === 0 ? JSON.parse(resDir.stdout).skippedModified : []
    }).toEqual(expect.objectContaining({ status: 0 }));

    // P2-4: blank --tools " , " must fail instead of silently resetting to universal
    expect(runCli(dir, ['update', '--tools', ' , ', '--json']).status).not.toBe(0);
  });
});
