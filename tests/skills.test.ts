import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { getBundledHooksDir } from '../src/core/paths.js';
import { writeProtocolManifest } from '../src/core/protocol.js';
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

    const executeSkill = skills.find((s) => s.id === 'specrule-execute');
    const reviewSkill = skills.find((s) => s.id === 'specrule-review');
    expect(executeSkill?.references.map((r) => r.relPath)).toContain(
      'references/implementer-prompt.md'
    );
    expect(reviewSkill?.references.map((r) => r.relPath)).toEqual([
      'references/quality-reviewer-prompt.md',
      'references/spec-reviewer-prompt.md'
    ]);
  });

  it('executes session-start.mjs as a compact dynamic card in both Claude JSON and Antigravity plain modes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-hook-'));
    tmpDirs.push(dir);
    const cfg = createDefaultConfig({ language: 'zh-CN' });
    saveConfig(dir, cfg);
    writeProtocolManifest(dir, cfg);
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
    const ctx = parsed.hookSpecificOutput?.additionalContext ?? '';
    expect(parsed.hookSpecificOutput?.hookEventName).toBe('SessionStart');
    expect(ctx).toContain('add-billing');
    expect(ctx).toContain('Simplified Chinese');
    expect(ctx).toContain('Chat-UI Auto Flow Prompting');
    expect(ctx.length).toBeLessThan(800);

    const plainOut = execFileSync(process.execPath, [hookScript, '--plain'], {
      cwd: dir,
      encoding: 'utf8'
    });
    expect(plainOut).toContain('[SpecRule Active]');
    expect(plainOut).toContain('add-billing');
  });

  it('enforces guardMode off / warn (localized) / block (fail-closed) via pre-tool-guard.mjs', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-guard-'));
    tmpDirs.push(dir);
    const warnCfg = createDefaultConfig({ language: 'zh-CN' });
    saveConfig(dir, warnCfg);
    writeProtocolManifest(dir, warnCfg);

    const guardScript = path.join(getBundledHooksDir(), 'pre-tool-guard.mjs');

    // Conflicting path triggers localized Chinese warning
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
    expect(parsed.hookSpecificOutput?.additionalContext).toContain('单一事实源');

    // Safe path produces empty output
    const safeOut = execFileSync(process.execPath, [guardScript], {
      cwd: dir,
      input: JSON.stringify({ tool_input: { file_path: 'specrule/changes/auth/tasks.md' } }),
      encoding: 'utf8'
    });
    expect(safeOut.trim()).toBe('');

    // guardMode: off stays completely silent even on conflicting path
    const offCfg = createDefaultConfig({
      language: 'en',
      workflow: { ...warnCfg.workflow, guardMode: 'off' }
    });
    saveConfig(dir, offCfg);
    writeProtocolManifest(dir, offCfg);
    const offOut = execFileSync(process.execPath, [guardScript], {
      cwd: dir,
      input: JSON.stringify({ tool_input: { file_path: 'docs/plans/x.md' } }),
      encoding: 'utf8'
    });
    expect(offOut.trim()).toBe('');

    // guardMode: block denies openspec/changes/ writes AND fails closed on corrupt JSON payload
    const blockCfg = createDefaultConfig({
      language: 'en',
      workflow: { ...warnCfg.workflow, guardMode: 'block' }
    });
    saveConfig(dir, blockCfg);
    writeProtocolManifest(dir, blockCfg);
    const blockJson = execFileSync(process.execPath, [guardScript], {
      cwd: dir,
      input: JSON.stringify({ tool_input: { file_path: 'openspec/changes/foo/proposal.md' } }),
      encoding: 'utf8'
    });
    const blocked = JSON.parse(blockJson) as {
      hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
    };
    expect(blocked.hookSpecificOutput?.permissionDecision).toBe('deny');
    expect(blocked.hookSpecificOutput?.permissionDecisionReason).toContain('openspec/changes/');

    const corruptBlockJson = execFileSync(process.execPath, [guardScript], {
      cwd: dir,
      input: '{not-valid-json',
      encoding: 'utf8'
    });
    const corruptBlocked = JSON.parse(corruptBlockJson) as {
      hookSpecificOutput?: { permissionDecision?: string };
    };
    expect(corruptBlocked.hookSpecificOutput?.permissionDecision).toBe('deny');
  });
});
