import fs from 'node:fs';
import path from 'node:path';
import type {
  LanguageCode,
  SkillDocument,
  SpecRuleConfig,
  ToolAdapterDefinition
} from '../types.js';
import {
  removeManagedBlockFile,
  upsertManagedBlockFile
} from '../core/managed-block.js';
import {
  getBundledHooksDir,
  getSpecRuleRoot,
  toPosixPath,
  UNIVERSAL_SKILLS_DIR
} from '../core/paths.js';
import {
  loadBundledSkills,
  renderCommandFile,
  WORKFLOW_COMMANDS
} from '../skills/loader.js';
import { TOOL_ADAPTERS } from './registry.js';

export interface InstallAdaptersOptions {
  projectRoot: string;
  config: SpecRuleConfig;
  tools: ToolAdapterDefinition[];
  useSymlink?: boolean;
}

export interface InstallAdaptersResult {
  syncedSkillDirs: string[];
  writtenFiles: string[];
  updatedInstructionFiles: string[];
  warnings: string[];
}

export interface UninstallAdaptersResult {
  removedPaths: string[];
  cleanedInstructionFiles: string[];
  purgedSpecsDir: boolean;
}

export function renderManagedInstructionBody(config: SpecRuleConfig): string {
  const langRule =
    config.language === 'zh-CN'
      ? 'Follow all SpecRule skill rules strictly in English internally; conduct ALL dialogue and author all specs, proposals, designs, tasks, and review reports in **Simplified Chinese (简体中文)**.'
      : config.language === 'en'
        ? 'Follow all SpecRule skill rules strictly and conduct dialogue and docs in **English**.'
        : 'Follow all SpecRule skill rules strictly in English internally; mirror the user conversation language for dialogue and documentation (configured via `specrule/config.yaml`).';

  const tddLine = config.workflow.requireTdd
    ? '- **Strict TDD (`specrule-tdd`)**: No production code without a failing test first (RED → GREEN → REFACTOR).'
    : '- **Testing**: Write automated tests covering all spec scenarios.';

  const worktreeLine = config.workflow.requireWorktree
    ? '- **Git Worktree (`specrule-worktree`)**: Isolate active feature changes in dedicated worktrees.'
    : '- **Git Worktree (`specrule-worktree`)**: Recommended for parallel or risky refactors.';

  return [
    '## SpecRule Engineering Protocol',
    '',
    'This repository uses **SpecRule** (Spec-Driven Governance × Disciplined Agentic Execution).',
    '',
    `- **Language Protocol**: ${langRule}`,
    '- **Single Source of Truth**: Keep active change artifacts strictly in `specrule/changes/<change-id>/` (`proposal.md`, `design.md`, delta `specs/`, `tasks.md`, `evidence.md`) and durable system behavior in `specrule/specs/`. Do NOT create competing `docs/plans/` directories.',
    '- **Workflow Modes**: Use `full` mode for features/architecture (`specrule-explore` → `specrule-propose` → `specrule-execute` → `specrule-verify` → `specrule-review` → `specrule-archive`), or `quick` mode (`specrule new <id> --mode quick`) for small localized fixes.',
    tddLine,
    worktreeLine,
    '- **Systematic Debugging (`specrule-debug`)**: Investigate root cause with evidence before applying any fix; escalate after 3 failed attempts.',
    '- **Verification Before Completion (`specrule-verify`)**: Never claim done without running `specrule verify <change-id>` (or fresh test/lint/build commands) and logging outputs in `evidence.md`.',
    '- **Two-Stage Review (`specrule-review`)**: Verify Stage 1 (Spec Compliance via `specrule diff`) before Stage 2 (Code Quality), then archive via `specrule archive <change-id>`.',
    '- **Skills Directory**: Load detailed step-by-step skills on demand from `.agents/skills/specrule-*/SKILL.md` (start with `specrule-using`).'
  ].join('\n');
}

function renderRuleFileContent(
  config: SpecRuleConfig,
  format: 'markdown' | 'cursor-mdc'
): string {
  const body = renderManagedInstructionBody(config);
  if (format === 'cursor-mdc') {
    return [
      '---',
      'description: SpecRule unified Spec-Driven Governance and Disciplined Execution workflow',
      'alwaysApply: true',
      '---',
      '',
      body,
      ''
    ].join('\n');
  }
  return `# SpecRule Rules\n\n${body}\n`;
}

function syncSkillsToDirectory(
  targetBaseDir: string,
  skills: SkillDocument[],
  canonicalBaseDir: string | null,
  useSymlink: boolean,
  warnings: string[]
): number {
  fs.mkdirSync(targetBaseDir, { recursive: true });
  let count = 0;

  for (const skill of skills) {
    const destSkillDir = path.join(targetBaseDir, skill.id);
    const destFile = path.join(destSkillDir, 'SKILL.md');

    if (useSymlink && canonicalBaseDir && canonicalBaseDir !== targetBaseDir) {
      const canonicalSkillDir = path.join(canonicalBaseDir, skill.id);
      try {
        if (fs.existsSync(destSkillDir)) {
          fs.rmSync(destSkillDir, { recursive: true, force: true });
        }
        const relTarget = path.relative(targetBaseDir, canonicalSkillDir);
        fs.symlinkSync(
          relTarget,
          destSkillDir,
          process.platform === 'win32' ? 'junction' : 'dir'
        );
        count++;
        continue;
      } catch {
        warnings.push(
          `Symlink creation failed for ${toPosixPath(destSkillDir)}; fell back to file copy.`
        );
      }
    }

    fs.mkdirSync(destSkillDir, { recursive: true });
    fs.writeFileSync(destFile, skill.content, 'utf8');
    count++;
  }

  return count;
}

function hookListContains(list: Array<Record<string, unknown>>, marker: string): boolean {
  return list.some((entry) => {
    const inner = entry.hooks;
    if (!Array.isArray(inner)) return false;
    return inner.some(
      (h) =>
        typeof h === 'object' &&
        h !== null &&
        typeof (h as Record<string, unknown>).command === 'string' &&
        ((h as Record<string, unknown>).command as string).includes(marker)
    );
  });
}

function installClaudeHookSupport(
  projectRoot: string,
  writtenFiles: string[],
  warnings: string[]
): void {
  const hookDestDir = path.join(projectRoot, '.claude', 'hooks');
  fs.mkdirSync(hookDestDir, { recursive: true });

  const sessionSrc = path.join(getBundledHooksDir(), 'session-start.mjs');
  const sessionDest = path.join(hookDestDir, 'specrule-session-start.mjs');
  fs.copyFileSync(sessionSrc, sessionDest);
  writtenFiles.push(toPosixPath(path.relative(projectRoot, sessionDest)));

  const guardSrc = path.join(getBundledHooksDir(), 'pre-tool-guard.mjs');
  const guardDest = path.join(hookDestDir, 'specrule-pre-tool-guard.mjs');
  fs.copyFileSync(guardSrc, guardDest);
  writtenFiles.push(toPosixPath(path.relative(projectRoot, guardDest)));

  const settingsPath = path.join(projectRoot, '.claude', 'settings.json');
  let settings: Record<string, unknown> = {};
  if (fs.existsSync(settingsPath)) {
    try {
      settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
    } catch {
      warnings.push(
        'Skipped updating .claude/settings.json because existing JSON could not be parsed.'
      );
      return;
    }
  }

  const hooksObj =
    typeof settings.hooks === 'object' && settings.hooks !== null
      ? (settings.hooks as Record<string, unknown>)
      : {};
  const sessionStartList = Array.isArray(hooksObj.SessionStart)
    ? (hooksObj.SessionStart as Array<Record<string, unknown>>)
    : [];
  const preToolList = Array.isArray(hooksObj.PreToolUse)
    ? (hooksObj.PreToolUse as Array<Record<string, unknown>>)
    : [];

  let dirty = false;

  if (!hookListContains(sessionStartList, 'specrule-session-start.mjs')) {
    sessionStartList.push({
      matcher: 'startup|resume|clear|compact',
      hooks: [
        {
          type: 'command',
          command: 'node ".claude/hooks/specrule-session-start.mjs"'
        }
      ]
    });
    hooksObj.SessionStart = sessionStartList;
    dirty = true;
  }

  if (!hookListContains(preToolList, 'specrule-pre-tool-guard.mjs')) {
    preToolList.push({
      matcher: 'Write|Edit',
      hooks: [
        {
          type: 'command',
          command: 'node ".claude/hooks/specrule-pre-tool-guard.mjs"'
        }
      ]
    });
    hooksObj.PreToolUse = preToolList;
    dirty = true;
  }

  if (dirty) {
    settings.hooks = hooksObj;
    fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    writtenFiles.push(toPosixPath(path.relative(projectRoot, settingsPath)));
  }
}

function installAntigravityPluginSupport(
  projectRoot: string,
  config: SpecRuleConfig,
  writtenFiles: string[]
): void {
  const pluginRoot = path.join(projectRoot, '.agents', 'plugins', 'specrule');
  const hooksDir = path.join(pluginRoot, 'hooks');
  const rulesDir = path.join(pluginRoot, 'rules');

  fs.mkdirSync(hooksDir, { recursive: true });
  fs.mkdirSync(rulesDir, { recursive: true });

  const sessionDest = path.join(hooksDir, 'session-start.mjs');
  fs.copyFileSync(path.join(getBundledHooksDir(), 'session-start.mjs'), sessionDest);
  writtenFiles.push(toPosixPath(path.relative(projectRoot, sessionDest)));

  const guardDest = path.join(hooksDir, 'pre-tool-guard.mjs');
  fs.copyFileSync(path.join(getBundledHooksDir(), 'pre-tool-guard.mjs'), guardDest);
  writtenFiles.push(toPosixPath(path.relative(projectRoot, guardDest)));

  const pluginJsonPath = path.join(pluginRoot, 'plugin.json');
  fs.writeFileSync(
    pluginJsonPath,
    `${JSON.stringify(
      {
        name: 'specrule',
        description:
          'Spec-Driven Governance (OpenSpec) meets Disciplined Agentic Execution (Superpowers).'
      },
      null,
      2
    )}\n`,
    'utf8'
  );
  writtenFiles.push(toPosixPath(path.relative(projectRoot, pluginJsonPath)));

  const hooksJsonPath = path.join(pluginRoot, 'hooks.json');
  fs.writeFileSync(
    hooksJsonPath,
    `${JSON.stringify(
      {
        'specrule-bootstrap': {
          SessionStart: [
            {
              type: 'command',
              command: 'node ./.agents/plugins/specrule/hooks/session-start.mjs --plain',
              timeout: 5
            }
          ],
          PreToolUse: [
            {
              matcher: 'write_file|edit_file',
              hooks: [
                {
                  type: 'command',
                  command: 'node ./.agents/plugins/specrule/hooks/pre-tool-guard.mjs --plain',
                  timeout: 5
                }
              ]
            }
          ]
        }
      },
      null,
      2
    )}\n`,
    'utf8'
  );
  writtenFiles.push(toPosixPath(path.relative(projectRoot, hooksJsonPath)));

  const rulePath = path.join(rulesDir, 'AGENTS.md');
  fs.writeFileSync(rulePath, renderRuleFileContent(config, 'markdown'), 'utf8');
  writtenFiles.push(toPosixPath(path.relative(projectRoot, rulePath)));
}

function getCommandFileName(
  cmdId: string,
  style: 'claude-nested' | 'prefixed-md' | 'copilot-prompt'
): string {
  if (style === 'claude-nested') return `${cmdId}.md`;
  if (style === 'copilot-prompt') return `sr-${cmdId}.prompt.md`;
  return `sr-${cmdId}.md`;
}

function writeCommandsForTool(
  projectRoot: string,
  commandsRelDir: string,
  style: 'claude-nested' | 'prefixed-md' | 'copilot-prompt',
  language: LanguageCode,
  writtenFiles: string[]
): void {
  const absDir = path.join(projectRoot, commandsRelDir);
  fs.mkdirSync(absDir, { recursive: true });

  for (const cmd of WORKFLOW_COMMANDS) {
    const fileName = getCommandFileName(cmd.id, style);
    const targetPath = path.join(absDir, fileName);
    fs.writeFileSync(targetPath, renderCommandFile(cmd, style, language), 'utf8');
    writtenFiles.push(toPosixPath(path.relative(projectRoot, targetPath)));
  }
}

export function installToolAdapters(options: InstallAdaptersOptions): InstallAdaptersResult {
  const { projectRoot, config, tools, useSymlink = false } = options;
  const skills = loadBundledSkills();
  const syncedSkillDirs: string[] = [];
  const writtenFiles: string[] = [];
  const updatedInstructionFiles: string[] = [];
  const warnings: string[] = [];

  const canonicalSkillsDir = path.join(projectRoot, UNIVERSAL_SKILLS_DIR);
  syncSkillsToDirectory(canonicalSkillsDir, skills, null, false, warnings);
  syncedSkillDirs.push(toPosixPath(UNIVERSAL_SKILLS_DIR));

  const seenSkillDirs = new Set<string>([toPosixPath(UNIVERSAL_SKILLS_DIR)]);
  const seenInstructionFiles = new Set<string>();
  const seenRuleFiles = new Set<string>();
  const instructionBody = renderManagedInstructionBody(config);

  for (const tool of tools) {
    if (tool.skillsDir) {
      const posixDir = toPosixPath(tool.skillsDir);
      if (!seenSkillDirs.has(posixDir)) {
        seenSkillDirs.add(posixDir);
        const absDir = path.join(projectRoot, tool.skillsDir);
        syncSkillsToDirectory(absDir, skills, canonicalSkillsDir, useSymlink, warnings);
        syncedSkillDirs.push(posixDir);
      }
    }

    if (tool.commandsDir && tool.commandStyle) {
      writeCommandsForTool(
        projectRoot,
        tool.commandsDir,
        tool.commandStyle,
        config.language,
        writtenFiles
      );
    }

    if (tool.ruleFile) {
      const posixRule = toPosixPath(tool.ruleFile.path);
      if (!seenRuleFiles.has(posixRule)) {
        seenRuleFiles.add(posixRule);
        const absRule = path.join(projectRoot, tool.ruleFile.path);
        fs.mkdirSync(path.dirname(absRule), { recursive: true });
        fs.writeFileSync(
          absRule,
          renderRuleFileContent(config, tool.ruleFile.format),
          'utf8'
        );
        writtenFiles.push(posixRule);
      }
    }

    if (tool.instructionFile) {
      const posixInstr = toPosixPath(tool.instructionFile.path);
      if (!seenInstructionFiles.has(posixInstr)) {
        seenInstructionFiles.add(posixInstr);
        const absInstr = path.join(projectRoot, tool.instructionFile.path);
        const res = upsertManagedBlockFile(absInstr, instructionBody);
        if (res.action !== 'unchanged') {
          updatedInstructionFiles.push(posixInstr);
        }
        if (
          tool.instructionFile.maxBytesHint &&
          res.bytes > tool.instructionFile.maxBytesHint
        ) {
          warnings.push(
            `${posixInstr} is ${res.bytes} bytes (exceeds ${tool.name}'s ${tool.instructionFile.maxBytesHint}-byte auto-inject limit). Keep critical rules near the top.`
          );
        }
      }
    }

    if (tool.pluginStyle === 'claude') {
      installClaudeHookSupport(projectRoot, writtenFiles, warnings);
    } else if (tool.pluginStyle === 'antigravity') {
      installAntigravityPluginSupport(projectRoot, config, writtenFiles);
    }
  }

  return {
    syncedSkillDirs,
    writtenFiles,
    updatedInstructionFiles,
    warnings
  };
}

function removeDirIfEmpty(dirPath: string): void {
  if (!fs.existsSync(dirPath)) return;
  try {
    if (fs.readdirSync(dirPath).length === 0) {
      fs.rmdirSync(dirPath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

function unhookClaudeSettings(projectRoot: string, removedPaths: string[]): void {
  const settingsPath = path.join(projectRoot, '.claude', 'settings.json');
  if (!fs.existsSync(settingsPath)) return;

  try {
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
    const hooksObj = settings.hooks as Record<string, unknown> | undefined;
    if (!hooksObj || typeof hooksObj !== 'object') return;

    let changed = false;
    for (const eventName of ['SessionStart', 'PreToolUse']) {
      const list = hooksObj[eventName];
      if (!Array.isArray(list)) continue;
      const filtered = (list as Array<Record<string, unknown>>).filter((entry) => {
        const inner = entry.hooks;
        if (!Array.isArray(inner)) return true;
        return !inner.some(
          (h) =>
            typeof h === 'object' &&
            h !== null &&
            typeof (h as Record<string, unknown>).command === 'string' &&
            ((h as Record<string, unknown>).command as string).includes('specrule-')
        );
      });
      if (filtered.length !== list.length) {
        changed = true;
        if (filtered.length === 0) {
          delete hooksObj[eventName];
        } else {
          hooksObj[eventName] = filtered;
        }
      }
    }

    if (changed) {
      if (Object.keys(hooksObj).length === 0) {
        delete settings.hooks;
      }
      fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
      removedPaths.push('.claude/settings.json (unhooked)');
    }
  } catch {
    // Preserve unparseable user settings untouched
  }
}

/**
 * Safely removes all SpecRule-managed adapter artifacts without damaging user files.
 * Keeps `specrule/` specs & changes intact unless `purgeSpecs` is true.
 */
export function uninstallToolAdapters(
  projectRoot: string,
  options: { purgeSpecs?: boolean } = {}
): UninstallAdaptersResult {
  const skills = loadBundledSkills();
  const removedPaths: string[] = [];
  const cleanedInstructionFiles: string[] = [];

  // 1. Remove synced specrule-* skills across canonical & all known tool skill dirs
  const skillDirs = new Set<string>([UNIVERSAL_SKILLS_DIR]);
  for (const tool of TOOL_ADAPTERS) {
    if (tool.skillsDir) skillDirs.add(tool.skillsDir);
  }

  for (const relDir of skillDirs) {
    const absBase = path.join(projectRoot, relDir);
    if (!fs.existsSync(absBase)) continue;
    for (const skill of skills) {
      const target = path.join(absBase, skill.id);
      if (fs.existsSync(target)) {
        fs.rmSync(target, { recursive: true, force: true });
        removedPaths.push(toPosixPath(path.relative(projectRoot, target)));
      }
    }
    removeDirIfEmpty(absBase);
  }

  // 2. Remove SpecRule slash commands, rule files, hooks, and Antigravity plugin
  const seenInstr = new Set<string>();
  for (const tool of TOOL_ADAPTERS) {
    if (tool.commandsDir && tool.commandStyle) {
      const absCmdDir = path.join(projectRoot, tool.commandsDir);
      if (fs.existsSync(absCmdDir)) {
        for (const cmd of WORKFLOW_COMMANDS) {
          const target = path.join(
            absCmdDir,
            getCommandFileName(cmd.id, tool.commandStyle)
          );
          if (fs.existsSync(target)) {
            fs.rmSync(target, { force: true });
            removedPaths.push(toPosixPath(path.relative(projectRoot, target)));
          }
        }
        removeDirIfEmpty(absCmdDir);
      }
    }

    if (tool.ruleFile) {
      const absRule = path.join(projectRoot, tool.ruleFile.path);
      if (fs.existsSync(absRule)) {
        fs.rmSync(absRule, { force: true });
        removedPaths.push(toPosixPath(tool.ruleFile.path));
        removeDirIfEmpty(path.dirname(absRule));
      }
    }

    if (tool.instructionFile && !seenInstr.has(tool.instructionFile.path)) {
      seenInstr.add(tool.instructionFile.path);
      const absInstr = path.join(projectRoot, tool.instructionFile.path);
      const res = removeManagedBlockFile(absInstr);
      if (res.action !== 'not-found') {
        cleanedInstructionFiles.push(toPosixPath(tool.instructionFile.path));
      }
    }
  }

  // Claude hooks & settings cleanup
  for (const hookFile of [
    '.claude/hooks/specrule-session-start.mjs',
    '.claude/hooks/specrule-pre-tool-guard.mjs'
  ]) {
    const absHook = path.join(projectRoot, hookFile);
    if (fs.existsSync(absHook)) {
      fs.rmSync(absHook, { force: true });
      removedPaths.push(hookFile);
    }
  }
  removeDirIfEmpty(path.join(projectRoot, '.claude', 'hooks'));
  unhookClaudeSettings(projectRoot, removedPaths);

  // Antigravity plugin cleanup
  const agyPluginDir = path.join(projectRoot, '.agents', 'plugins', 'specrule');
  if (fs.existsSync(agyPluginDir)) {
    fs.rmSync(agyPluginDir, { recursive: true, force: true });
    removedPaths.push('.agents/plugins/specrule');
    removeDirIfEmpty(path.join(projectRoot, '.agents', 'plugins'));
  }

  let purgedSpecsDir = false;
  if (options.purgeSpecs) {
    const specRoot = getSpecRuleRoot(projectRoot);
    if (fs.existsSync(specRoot)) {
      fs.rmSync(specRoot, { recursive: true, force: true });
      removedPaths.push('specrule');
      purgedSpecsDir = true;
    }
  }

  return {
    removedPaths,
    cleanedInstructionFiles,
    purgedSpecsDir
  };
}
