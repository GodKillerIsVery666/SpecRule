import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  installToolAdapters,
  uninstallToolAdapters
} from '../src/adapters/installer.js';
import {
  detectToolsInWorkspace,
  resolveToolSelection,
  TOOL_ADAPTERS
} from '../src/adapters/registry.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { hasManagedBlock } from '../src/core/managed-block.js';

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('adapters registry, installer & uninstaller', () => {
  it('registers all 24 AI coding tools with honest maturity badges, presets, and aliases', () => {
    expect(TOOL_ADAPTERS).toHaveLength(24);
    const verifiedIds = TOOL_ADAPTERS.filter((t) => t.maturity === 'verified').map((t) => t.id);
    expect(verifiedIds).toEqual([
      'claude',
      'codex',
      'antigravity',
      'copilot',
      'gemini',
      'dsh',
      'zcode',
      'trae',
      'qoder',
      'universal'
    ]);
    const communityCount = TOOL_ADAPTERS.filter((t) => t.maturity === 'community').length;
    expect(communityCount).toBe(14);
    // Unverified clients MUST remain community until real-device Level-2 evidence is archived
    for (const unverifiedId of ['cursor', 'windsurf', 'cline']) {
      expect(TOOL_ADAPTERS.find((t) => t.id === unverifiedId)?.maturity).toBe('community');
    }

    const flagship = resolveToolSelection(['flagship']);
    expect(flagship.tools.map((t) => t.id)).toEqual([
      'claude',
      'codex',
      'antigravity'
    ]);

    const china = resolveToolSelection(['china']);
    expect(china.tools.map((t) => t.id)).toEqual([
      'dsh',
      'zcode',
      'trae',
      'qoder',
      'codebuddy',
      'qwen',
      'kimi',
      'lingma',
      'comate',
      'iflow'
    ]);

    const aliased = resolveToolSelection([
      'claude-code',
      'agy',
      'z.ai',
      'deepseek-harness',
      'pi-coding-agent',
      'github-copilot',
      'kimi-cli',
      'unknown-client'
    ]);
    expect(aliased.tools.map((t) => t.id)).toEqual([
      'claude',
      'antigravity',
      'copilot',
      'pi',
      'dsh',
      'zcode',
      'kimi'
    ]);
    expect(aliased.unknown).toEqual(['unknown-client']);
  });

  it('installs all 24 tools cleanly and uninstalls without clobbering user files or specs', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-adapters-'));
    tmpDirs.push(dir);

    // Pre-existing user files & specs that MUST be preserved
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Custom Team Rules\nKeep this.\n', 'utf8');
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { allow: ['Bash(npm test)'] } }, null, 2),
      'utf8'
    );

    const { tools } = resolveToolSelection(['all']);
    const config = createDefaultConfig({
      language: 'zh-CN',
      tools: tools.map((t) => t.id)
    });
    saveConfig(dir, config);

    const first = installToolAdapters({ projectRoot: dir, config, tools });
    expect(first.syncedSkillDirs).toContain('.agents/skills');
    expect(first.syncedSkillDirs).toContain('.claude/skills');
    expect(first.syncedSkillDirs).toContain('.zcode/skills');
    expect(first.syncedSkillDirs).toContain('.trae/skills');
    expect(first.syncedSkillDirs).toContain('.qoder/skills');
    expect(first.syncedSkillDirs).toContain('.codebuddy/skills');
    expect(first.syncedSkillDirs).toContain('.kimi/skills');
    expect(first.syncedSkillDirs).toContain('.qwen/skills');
    expect(first.syncedSkillDirs).toContain('.opencode/skills');
    expect(first.syncedSkillDirs).toContain('.devin/skills');
    expect(first.syncedSkillDirs).toContain('.dsh/skills');
    expect(first.syncedSkillDirs).toContain('.pi/skills');

    // Verify all adapter rule & instruction surfaces inherit Zero-Command Natural Dialogue + Single-Language Consistency
    for (const relRule of ['AGENTS.md', 'CLAUDE.md', '.cursor/rules/specrule.mdc', '.trae/rules/specrule.md']) {
      const content = fs.readFileSync(path.join(dir, relRule), 'utf8');
      expect(content).toContain('Zero-Command Natural Dialogue');
      expect(content).toContain('tool/command summaries');
    }

    // Claude Code: /sr:* commands + skill references + SessionStart + PreToolUse hooks + preserved settings.json
    expect(fs.existsSync(path.join(dir, '.claude/commands/sr/propose.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.claude/commands/sr/sync.md'))).toBe(true);
    expect(
      fs.existsSync(
        path.join(dir, '.agents/skills/specrule-review/references/spec-reviewer-prompt.md')
      )
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(dir, '.claude/skills/specrule-execute/references/implementer-prompt.md')
      )
    ).toBe(true);
    expect(fs.existsSync(path.join(dir, '.claude/hooks/specrule-session-start.mjs'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.claude/hooks/specrule-pre-tool-guard.mjs'))).toBe(true);
    const claudeSettings = JSON.parse(
      fs.readFileSync(path.join(dir, '.claude/settings.json'), 'utf8')
    ) as {
      permissions?: { allow?: string[] };
      hooks?: { SessionStart?: unknown[]; PreToolUse?: unknown[] };
    };
    expect(claudeSettings.permissions?.allow).toEqual(['Bash(npm test)']);
    expect(claudeSettings.hooks?.SessionStart).toHaveLength(1);
    expect(claudeSettings.hooks?.PreToolUse).toHaveLength(1);

    // Re-running install must NOT duplicate hooks
    installToolAdapters({ projectRoot: dir, config, tools });
    const claudeSettingsAfter = JSON.parse(
      fs.readFileSync(path.join(dir, '.claude/settings.json'), 'utf8')
    ) as { hooks?: { SessionStart?: unknown[]; PreToolUse?: unknown[] } };
    expect(claudeSettingsAfter.hooks?.SessionStart).toHaveLength(1);
    expect(claudeSettingsAfter.hooks?.PreToolUse).toHaveLength(1);

    // Antigravity native plugin structure with both SessionStart & PreToolUse
    expect(fs.existsSync(path.join(dir, '.agents/plugins/specrule/plugin.json'))).toBe(true);
    const agyHooks = JSON.parse(
      fs.readFileSync(path.join(dir, '.agents/plugins/specrule/hooks.json'), 'utf8')
    ) as Record<string, { SessionStart?: Array<{ command: string }>; PreToolUse?: unknown[] }>;
    expect(agyHooks['specrule-bootstrap']?.SessionStart?.[0]?.command).toContain(
      'session-start.mjs --plain'
    );
    expect(agyHooks['specrule-bootstrap']?.PreToolUse).toHaveLength(1);

    // Extended commands for Cursor, Trae, Qoder, Windsurf, Copilot, iFlow (no Claude-only $ARGUMENTS)
    expect(fs.existsSync(path.join(dir, 'specrule', 'protocol.json'))).toBe(true);
    expect(fs.readFileSync(path.join(dir, '.cursor/rules/specrule.mdc'), 'utf8')).toContain(
      'alwaysApply: true'
    );
    const cursorPropose = fs.readFileSync(
      path.join(dir, '.cursor/commands/sr-propose.md'),
      'utf8'
    );
    expect(cursorPropose).toContain('# SpecRule: propose');
    expect(cursorPropose).not.toContain('$ARGUMENTS');
    expect(fs.existsSync(path.join(dir, '.trae/commands/sr-execute.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.qoder/commands/sr-verify.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.windsurf/workflows/sr-review.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.github/prompts/sr-verify.prompt.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.lingma/rules/specrule.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.comate/rules/specrule.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.iflow/commands/sr-execute.md'))).toBe(true);

    // Non-destructive uninstall preserves user AGENTS.md, .claude/settings.json permissions, and specrule/
    const uninstall = uninstallToolAdapters(dir, { purgeSpecs: false });
    expect(uninstall.purgedSpecsDir).toBe(false);
    expect(uninstall.removedPaths.length).toBeGreaterThan(20);
    expect(fs.existsSync(path.join(dir, 'specrule', 'config.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.agents/plugins/specrule'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.cursor/rules/specrule.mdc'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.claude/hooks/specrule-session-start.mjs'))).toBe(false);

    const agentsAfter = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    expect(agentsAfter).toContain('Custom Team Rules');
    expect(hasManagedBlock(agentsAfter)).toBe(false);

    const settingsAfterUninstall = JSON.parse(
      fs.readFileSync(path.join(dir, '.claude/settings.json'), 'utf8')
    ) as { permissions?: { allow?: string[] }; hooks?: unknown };
    expect(settingsAfterUninstall.permissions?.allow).toEqual(['Bash(npm test)']);
    expect(settingsAfterUninstall.hooks).toBeUndefined();
  });

  it('auto-detects existing AI tool directories in workspace', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-detect-'));
    tmpDirs.push(dir);
    fs.mkdirSync(path.join(dir, '.zcode'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.trae'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });

    const detected = detectToolsInWorkspace(dir);
    expect(detected).toContain('zcode');
    expect(detected).toContain('trae');
    expect(detected).toContain('claude');
  });

  it('skips registering PreToolUse hooks when guardMode is off', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-guard-off-'));
    tmpDirs.push(dir);
    const { tools } = resolveToolSelection(['claude', 'antigravity']);
    const config = createDefaultConfig({
      language: 'zh-CN',
      tools: ['claude', 'antigravity'],
      workflow: {
        requireTdd: true,
        requireWorktree: false,
        requireTwoStageReview: true,
        requireVerificationEvidence: true,
        guardMode: 'off',
        autoPromptFlow: true,
        extraArtifacts: []
      }
    });
    saveConfig(dir, config);
    installToolAdapters({ projectRoot: dir, config, tools });

    const claudeSettings = JSON.parse(
      fs.readFileSync(path.join(dir, '.claude/settings.json'), 'utf8')
    ) as { hooks?: { SessionStart?: unknown[]; PreToolUse?: unknown[] } };
    expect(claudeSettings.hooks?.SessionStart).toHaveLength(1);
    expect(claudeSettings.hooks?.PreToolUse).toBeUndefined();

    const agyHooks = JSON.parse(
      fs.readFileSync(path.join(dir, '.agents/plugins/specrule/hooks.json'), 'utf8')
    ) as Record<string, { SessionStart?: unknown[]; PreToolUse?: unknown[] }>;
    expect(agyHooks['specrule-bootstrap']?.SessionStart).toHaveLength(1);
    expect(agyHooks['specrule-bootstrap']?.PreToolUse).toBeUndefined();
  });

  it('manages .gitignore adapter entries non-destructively with --gitignore-adapters and cleans up on uninstall', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-gitignore-'));
    tmpDirs.push(dir);
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n.env\n', 'utf8');

    const { tools } = resolveToolSelection(['claude', 'cursor', 'trae']);
    const config = createDefaultConfig({
      language: 'zh-CN',
      tools: ['claude', 'cursor', 'trae'],
      workflow: {
        requireTdd: true,
        requireWorktree: false,
        requireTwoStageReview: true,
        requireVerificationEvidence: true,
        guardMode: 'warn',
        autoPromptFlow: true,
        gitignoreAdapters: true,
        extraArtifacts: []
      }
    });
    saveConfig(dir, config);
    installToolAdapters({ projectRoot: dir, config, tools, gitignoreAdapters: true });

    const giAfterInstall = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
    expect(giAfterInstall).toContain('node_modules/');
    expect(giAfterInstall).toContain('# SPECRULE:ADAPTERS:START');
    expect(giAfterInstall).toContain('.claude/skills/specrule-*/');
    expect(giAfterInstall).toContain('.cursor/rules/specrule.mdc');
    expect(giAfterInstall).toContain('specrule/protocol.json');

    uninstallToolAdapters(dir, { purgeSpecs: false });
    const giAfterUninstall = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
    expect(giAfterUninstall).toContain('node_modules/');
    expect(giAfterUninstall).toContain('.env');
    expect(giAfterUninstall).not.toContain('SPECRULE:ADAPTERS:START');
  });
});
