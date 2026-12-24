import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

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

function sha256Norm(text: string): string {
  return crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.11.4 safe non-destructive update (--dry-run / --force), skill polish & npm README cutover', () => {
  it('[S1] protects user-modified SKILL.md and custom references on update while upgrading unmodified outdated skills and honoring --force', () => {
    const dir = makeTempRepo('sr-v0114-s1-');
    expect(runCli(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes']).status).toBe(0);

    const protoPath = path.join(dir, 'specrule', 'protocol.json');
    const protoBefore = JSON.parse(fs.readFileSync(protoPath, 'utf8')) as {
      managedSkillHashes?: Record<string, string>;
    };
    expect(protoBefore.managedSkillHashes).toBeTruthy();
    expect(protoBefore.managedSkillHashes?.['.claude/skills/specrule-tdd/SKILL.md']).toMatch(
      /^[0-9a-f]{64}$/
    );

    // 1. User manually edits specrule-tdd/SKILL.md -> MUST be preserved on default update
    const editedSkill = path.join(dir, '.claude', 'skills', 'specrule-tdd', 'SKILL.md');
    const customSkillBody = '# My Team Custom TDD Skill\nKeep this edit.\n';
    fs.writeFileSync(editedSkill, customSkillBody, 'utf8');

    // 2. User adds a custom file under specrule-execute/references/ -> MUST NOT be pruned on default update
    const customRef = path.join(dir, '.claude', 'skills', 'specrule-execute', 'references', 'team-checklist.md');
    const customRefBody = '# Team Local Reference\n';
    fs.writeFileSync(customRef, customRefBody, 'utf8');

    // 3. Simulate an unmodified older bundled skill (disk matches recorded baseline hash, differs from current bundle)
    const oldSkill = path.join(dir, '.claude', 'skills', 'specrule-explore', 'SKILL.md');
    const oldContent = '# Old Bundled Explore\n';
    fs.writeFileSync(oldSkill, oldContent, 'utf8');
    protoBefore.managedSkillHashes!['.claude/skills/specrule-explore/SKILL.md'] = sha256Norm(oldContent);
    fs.writeFileSync(protoPath, `${JSON.stringify(protoBefore, null, 2)}\n`, 'utf8');

    // 4. CRLF-only change on an unmodified skill MUST NOT be falsely flagged as user-modified
    const crlfSkill = path.join(dir, '.claude', 'skills', 'specrule-debug', 'SKILL.md');
    fs.writeFileSync(crlfSkill, fs.readFileSync(crlfSkill, 'utf8').replace(/\r?\n/g, '\r\n'), 'utf8');

    const upd = runCli(dir, ['update', '--json']);
    expect(upd.status, upd.stderr).toBe(0);
    const updJson = JSON.parse(upd.stdout) as {
      dryRun: boolean;
      force: boolean;
      updated: string[];
      skippedModified: string[];
    };
    expect(updJson.dryRun).toBe(false);
    expect(updJson.force).toBe(false);
    expect(updJson.skippedModified).toContain('.claude/skills/specrule-tdd/SKILL.md');
    expect(updJson.skippedModified).toContain('.claude/skills/specrule-execute/references/team-checklist.md');
    expect(updJson.skippedModified).not.toContain('.claude/skills/specrule-debug/SKILL.md');
    expect(updJson.updated).toContain('.claude/skills/specrule-explore/SKILL.md');

    // Byte-for-byte preservation of user edits + upgrade of unmodified outdated skill
    expect(fs.readFileSync(editedSkill, 'utf8')).toBe(customSkillBody);
    expect(fs.readFileSync(customRef, 'utf8')).toBe(customRefBody);
    expect(fs.readFileSync(oldSkill, 'utf8')).not.toBe(oldContent);

    // 5. Explicit --force overwrites modified skill & prunes extra ref cleanly
    const forced = runCli(dir, ['update', '--force', '--json']);
    expect(forced.status, forced.stderr).toBe(0);
    const forcedJson = JSON.parse(forced.stdout) as { force: boolean; skippedModified: string[] };
    expect(forcedJson.force).toBe(true);
    expect(forcedJson.skippedModified).toEqual([]);
    expect(fs.readFileSync(editedSkill, 'utf8')).not.toBe(customSkillBody);
    expect(fs.existsSync(customRef)).toBe(false);
  });

  it('[S2] supports strictly read-only update --dry-run --json and still fails closed on symlink escape', () => {
    const dir = makeTempRepo('sr-v0114-s2-');
    expect(runCli(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes']).status).toBe(0);

    const editedSkill = path.join(dir, '.claude', 'skills', 'specrule-tdd', 'SKILL.md');
    fs.writeFileSync(editedSkill, '# User Edited\n', 'utf8');

    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    const protoPath = path.join(dir, 'specrule', 'protocol.json');
    const cfgBefore = fs.readFileSync(cfgPath, 'utf8');
    const protoBefore = fs.readFileSync(protoPath, 'utf8');

    const dry = runCli(dir, ['update', '--dry-run', '--lang', 'en', '--json']);
    expect(dry.status, dry.stderr).toBe(0);
    const dryJson = JSON.parse(dry.stdout) as {
      dryRun: boolean;
      skippedModified: string[];
      unchanged: string[];
    };
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.skippedModified).toContain('.claude/skills/specrule-tdd/SKILL.md');
    expect(dryJson.unchanged.length).toBeGreaterThan(0);

    // Zero writes to config.yaml, protocol.json, or edited skill
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgBefore);
    expect(fs.readFileSync(protoPath, 'utf8')).toBe(protoBefore);
    expect(fs.readFileSync(editedSkill, 'utf8')).toBe('# User Edited\n');

    // Negative: symlink escaping repo root MUST fail closed even under --dry-run
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-v0114-outside-'));
    tempDirs.push(outsideDir);
    const tddDir = path.join(dir, '.claude', 'skills', 'specrule-tdd');
    fs.rmSync(tddDir, { recursive: true, force: true });
    fs.symlinkSync(outsideDir, tddDir, process.platform === 'win32' ? 'junction' : 'dir');
    const badDry = runCli(dir, ['update', '--dry-run']);
    expect(badDry.status).not.toBe(0);
  });

  it('[S3] removes stale v0.x.y headers across all 10 bundled SKILL.md files and embeds low-friction explore/worktree guards', () => {
    const skillsRoot = path.join(repoRoot, 'skills');
    const dirs = fs.readdirSync(skillsRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
    expect(dirs).toHaveLength(10);
    for (const d of dirs) {
      const content = fs.readFileSync(path.join(skillsRoot, d.name, 'SKILL.md'), 'utf8');
      const heading = content.split(/\r?\n/).find((l) => l.startsWith('# ')) ?? '';
      expect(heading, `${d.name}/SKILL.md heading has stale version`).not.toMatch(/v0\.\d+\.\d+/);
    }

    const exploreSkill = fs.readFileSync(path.join(skillsRoot, 'specrule-explore', 'SKILL.md'), 'utf8');
    expect(exploreSkill).toMatch(/before asking/i);
    expect(exploreSkill).toMatch(/one message|single message/i);

    const worktreeSkill = fs.readFileSync(path.join(skillsRoot, 'specrule-worktree', 'SKILL.md'), 'utf8');
    expect(worktreeSkill).toMatch(/uncommitted/i);
  });

  it('[S4] promotes npm install (npx specrule init + badge) in bilingual READMEs and locks v0.11.4 metadata', () => {
    const readmeZh = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const readmeEn = fs.readFileSync(path.join(repoRoot, 'README_en.md'), 'utf8');

    for (const [name, md] of [
      ['README.md', readmeZh],
      ['README_en.md', readmeEn]
    ] as const) {
      expect(md, `${name} missing npm badge`).toContain('https://www.npmjs.com/package/specrule');
      expect(md, `${name} missing npx specrule init`).toContain('npx specrule init');
      expect(md, `${name} missing npm install -g specrule`).toContain('npm install -g specrule');
      const npmIdx = md.indexOf('npx specrule init');
      const tgzIdx = md.indexOf('releases/latest/download/specrule.tgz');
      expect(npmIdx, `${name} should recommend npx specrule init before GitHub tarball`).toBeGreaterThan(-1);
      expect(tgzIdx).toBeGreaterThan(npmIdx);
    }

    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    const claudePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const zcodePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.zcode-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const qoderPlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.qoder-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    expect(pkg.version).toMatch(/^0\.(?:11\.(?:[4-9]|\d{2,})|(?:1[2-9]|[2-9]\d)\.\d+)$/);
    expect(claudePlugin.version).toBe(pkg.version);
    expect(zcodePlugin.version).toBe(pkg.version);
    expect(qoderPlugin.version).toBe(pkg.version);
    expect(fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8')).toContain('## [0.11.4]');
  });
});
