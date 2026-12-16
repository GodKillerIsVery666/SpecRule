import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { getBundledHooksDir } from '../src/core/paths.js';
import { loadBundledSkills } from '../src/skills/loader.js';

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('bundled SpecRule skills & hooks', () => {
  it('ships all 10 unified skills conforming strictly to the Agent Skills specification', () => {
    const skills = loadBundledSkills();
    expect(skills.map((s) => s.id)).toEqual([
      'specrule-archive',
      'specrule-debug',
      'specrule-execute',
      'specrule-explore',
      'specrule-propose',
      'specrule-review',
      'specrule-tdd',
      'specrule-using',
      'specrule-verify',
      'specrule-worktree'
    ]);

    for (const skill of skills) {
      expect(skill.name).toBe(skill.id);
      expect(skill.name).toMatch(/^[a-z0-9-]+$/);
      expect(skill.description.length).toBeGreaterThan(20);
      expect(skill.description.length).toBeLessThanOrEqual(1024);
      const lineCount = skill.content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(500);
    }
  });

  it('executes session-start.mjs cross-platform in both Claude JSON and Antigravity plain modes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-hook-'));
    tmpDirs.push(dir);
    saveConfig(dir, createDefaultConfig({ language: 'zh-CN' }));
    fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'add-billing'), {
      recursive: true
    });

    const hookScript = path.join(getBundledHooksDir(), 'session-start.mjs');

    const jsonRaw = execFileSync(process.execPath, [hookScript], {
      cwd: dir,
      encoding: 'utf8'
    });
    const parsed = JSON.parse(jsonRaw) as {
      hookSpecificOutput?: { hookEventName?: string; additionalContext?: string };
    };
    expect(parsed.hookSpecificOutput?.hookEventName).toBe('SessionStart');
    expect(parsed.hookSpecificOutput?.additionalContext).toContain('add-billing');
    expect(parsed.hookSpecificOutput?.additionalContext).toContain('Simplified Chinese');

    const plainOut = execFileSync(process.execPath, [hookScript, '--plain'], {
      cwd: dir,
      encoding: 'utf8'
    });
    expect(plainOut).toContain('[SpecRule Active]');
    expect(plainOut).toContain('add-billing');
  });

  it('warns via pre-tool-guard.mjs when targeting conflicting docs/plans/ paths and stays silent otherwise', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-guard-'));
    tmpDirs.push(dir);
    saveConfig(dir, createDefaultConfig({ language: 'en' }));

    const guardScript = path.join(getBundledHooksDir(), 'pre-tool-guard.mjs');

    // Conflicting path triggers warning
    const warnJson = execFileSync(process.execPath, [guardScript], {
      cwd: dir,
      input: JSON.stringify({ tool_input: { file_path: 'docs/plans/2026-feature.md' } }),
      encoding: 'utf8'
    });
    const parsed = JSON.parse(warnJson) as {
      hookSpecificOutput?: { hookEventName?: string; additionalContext?: string };
    };
    expect(parsed.hookSpecificOutput?.hookEventName).toBe('PreToolUse');
    expect(parsed.hookSpecificOutput?.additionalContext).toContain('specrule/changes/');

    // Safe path produces empty output
    const safeOut = execFileSync(process.execPath, [guardScript], {
      cwd: dir,
      input: JSON.stringify({ tool_input: { file_path: 'specrule/changes/auth/tasks.md' } }),
      encoding: 'utf8'
    });
    expect(safeOut.trim()).toBe('');
  });
});
