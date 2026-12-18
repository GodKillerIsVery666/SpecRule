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
  removeManagedGitignoreBlock,
  upsertManagedBlockFile,
  upsertManagedGitignoreBlock
} from '../core/managed-block.js';
import {
  getBundledHooksDir,
  getSpecRuleRoot,
  toPosixPath,
  UNIVERSAL_SKILLS_DIR
} from '../core/paths.js';
import {
  renderManagedInstructionBody,
  writeProtocolManifest
} from '../core/protocol.js';
import {
  loadBundledSkills,
  renderCommandFile,
  WORKFLOW_COMMANDS
} from '../skills/loader.js';
import { TOOL_ADAPTERS } from './registry.js';

export { renderManagedInstructionBody } from '../core/protocol.js';

export interface InstallAdaptersOptions {
  projectRoot: string;
  config: SpecRuleConfig;
  tools: ToolAdapterDefinition[];
  useSymlink?: boolean;
  gitignoreAdapters?: boolean;
}

export interface InstallAdaptersResult {
  syncedSkillDirs: string[];
  writtenFiles: string[];
  updatedInstructionFiles: string[];
  prunedPaths: string[];
  warnings: string[];
}

export interface UninstallAdaptersResult {
  removedPaths: string[];
  cleanedInstructionFiles: string[];
  purgedSpecsDir: boolean;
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

function pruneStaleReferences(destSkillDir: string, expectedRelPaths: Set<string>): void {
  const refsRoot = path.join(destSkillDir, 'references');
  if (!fs.existsSync(refsRoot)) return;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        removeDirIfEmpty(abs);
      } else if (entry.isFile()) {
        const relPosix = toPosixPath(path.relative(destSkillDir, abs));
        if (!expectedRelPaths.has(relPosix)) {
          fs.rmSync(abs, { force: true });
        }
      }
    }
  };
  walk(refsRoot);
  removeDirIfEmpty(refsRoot);
}

function syncSkillsToDirectory(
  projectRoot: string,
  targetBaseDir: string,
  skills: SkillDocument[],
  canonicalBaseDir: string | null,
  useSymlink: boolean,
  prunedPaths: string[],
  warnings: string[]
): number {
  fs.mkdirSync(targetBaseDir, { recursive: true });
  const bundledIds = new Set(skills.map((s) => s.id));
  let count = 0;

  // Prune orphaned specrule-* skill directories no longer bundled (never touch non-specrule-* user skills)
  for (const entry of fs.readdirSync(targetBaseDir, { withFileTypes: true })) {
    if (
      (entry.isDirectory() || entry.isSymbolicLink()) &&
      entry.name.startsWith('specrule-') &&
      !bundledIds.has(entry.name)
    ) {
      const staleDir = path.join(targetBaseDir, entry.name);
      fs.rmSync(staleDir, { recursive: true, force: true });
      prunedPaths.push(toPosixPath(path.relative(projectRoot, staleDir)));
    }
  }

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
    const expectedRefs = new Set<string>();
    for (const ref of skill.references) {
      expectedRefs.add(toPosixPath(ref.relPath));
      const refDest = path.join(destSkillDir, ...ref.relPath.split('/'));
      fs.mkdirSync(path.dirname(refDest), { recursive: true });
      fs.writeFileSync(refDest, ref.content, 'utf8');
    }
    pruneStaleReferences(destSkillDir, expectedRefs);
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
  config: SpecRuleConfig,
  writtenFiles: string[],
  warnings: string[]
): void {
  const hookDestDir = path.join(projectRoot, '.claude', 'hooks');
  fs.mkdirSync(hookDestDir, { recursive: true });
  const enableGuard = config.workflow.guardMode !== 'off';

  const sessionSrc = path.join(getBundledHooksDir(), 'session-start.mjs');
  const sessionDest = path.join(hookDestDir, 'specrule-session-start.mjs');
  fs.copyFileSync(sessionSrc, sessionDest);
  writtenFiles.push(toPosixPath(path.relative(projectRoot, sessionDest)));

  const guardDest = path.join(hookDestDir, 'specrule-pre-tool-guard.mjs');
  if (enableGuard) {
    const guardSrc = path.join(getBundledHooksDir(), 'pre-tool-guard.mjs');
    fs.copyFileSync(guardSrc, guardDest);
    writtenFiles.push(toPosixPath(path.relative(projectRoot, guardDest)));
  } else if (fs.existsSync(guardDest)) {
    fs.rmSync(guardDest, { force: true });
  }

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
  let preToolList = Array.isArray(hooksObj.PreToolUse)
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

  if (enableGuard) {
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
  } else if (hookListContains(preToolList, 'specrule-pre-tool-guard.mjs')) {
    preToolList = preToolList.filter((entry) => !hookListContains([entry], 'specrule-pre-tool-guard.mjs'));
    if (preToolList.length === 0) {
      delete hooksObj.PreToolUse;
    } else {
      hooksObj.PreToolUse = preToolList;
    }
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
  const enableGuard = config.workflow.guardMode !== 'off';

  fs.mkdirSync(hooksDir, { recursive: true });
  fs.mkdirSync(rulesDir, { recursive: true });

  const sessionDest = path.join(hooksDir, 'session-start.mjs');
  fs.copyFileSync(path.join(getBundledHooksDir(), 'session-start.mjs'), sessionDest);
  writtenFiles.push(toPosixPath(path.relative(projectRoot, sessionDest)));

  const guardDest = path.join(hooksDir, 'pre-tool-guard.mjs');
  if (enableGuard) {
    fs.copyFileSync(path.join(getBundledHooksDir(), 'pre-tool-guard.mjs'), guardDest);
    writtenFiles.push(toPosixPath(path.relative(projectRoot, guardDest)));
  } else if (fs.existsSync(guardDest)) {
    fs.rmSync(guardDest, { force: true });
  }

  const pluginJsonPath = path.join(pluginRoot, 'plugin.json');
  fs.writeFileSync(
    pluginJsonPath,
    `${JSON.stringify(
      {
        name: 'specrule',
        description:
          'SDD (Spec-Driven Development) x TDD (Test-Driven Development) deterministic engineering framework for AI coding agents.'
      },
      null,
      2
    )}\n`,
    'utf8'
  );
  writtenFiles.push(toPosixPath(path.relative(projectRoot, pluginJsonPath)));

  const hookGroup: Record<string, unknown> = {
    SessionStart: [
      {
        type: 'command',
        command: 'node ./.agents/plugins/specrule/hooks/session-start.mjs --plain',
        timeout: 5
      }
    ]
  };
  if (enableGuard) {
    hookGroup.PreToolUse = [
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
    ];
  }

  const hooksJsonPath = path.join(pluginRoot, 'hooks.json');
  fs.writeFileSync(
    hooksJsonPath,
    `${JSON.stringify({ 'specrule-bootstrap': hookGroup }, null, 2)}\n`,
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
  const {
    projectRoot,
    config,
    tools,
    useSymlink = false,
    gitignoreAdapters = Boolean(config.workflow.gitignoreAdapters)
  } = options;
  const skills = loadBundledSkills();
  const syncedSkillDirs: string[] = [];
  const writtenFiles: string[] = [];
  const updatedInstructionFiles: string[] = [];
  const prunedPaths: string[] = [];
  const warnings: string[] = [];
  const gitignoreEntries: string[] = [
    'specrule/protocol.json',
    'specrule/.backup/',
    'specrule/.view.html'
  ];

  const canonicalSkillsDir = path.join(projectRoot, UNIVERSAL_SKILLS_DIR);
  syncSkillsToDirectory(
    projectRoot,
    canonicalSkillsDir,
    skills,
    null,
    false,
    prunedPaths,
    warnings
  );
  syncedSkillDirs.push(toPosixPath(UNIVERSAL_SKILLS_DIR));

  // Emit single-source protocol.json consumed directly by zero-dependency hooks
  const manifestPath = writeProtocolManifest(projectRoot, config);
  writtenFiles.push(toPosixPath(path.relative(projectRoot, manifestPath)));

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
        syncSkillsToDirectory(
          projectRoot,
          absDir,
          skills,
          canonicalSkillsDir,
          useSymlink,
          prunedPaths,
          warnings
        );
        syncedSkillDirs.push(posixDir);
        gitignoreEntries.push(`${posixDir}/specrule-*/`);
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
      const posixCmdDir = toPosixPath(tool.commandsDir);
      gitignoreEntries.push(
        tool.commandStyle === 'claude-nested'
          ? `${posixCmdDir}/`
          : `${posixCmdDir}/sr-*`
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
        gitignoreEntries.push(posixRule);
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
      installClaudeHookSupport(projectRoot, config, writtenFiles, warnings);
      gitignoreEntries.push(
        '.claude/hooks/specrule-session-start.mjs',
        '.claude/hooks/specrule-pre-tool-guard.mjs'
      );
    } else if (tool.pluginStyle === 'antigravity') {
      installAntigravityPluginSupport(projectRoot, config, writtenFiles);
      gitignoreEntries.push('.agents/plugins/specrule/');
    }
  }

  if (gitignoreAdapters) {
    const gitignoreRes = upsertManagedGitignoreBlock(
      path.join(projectRoot, '.gitignore'),
      gitignoreEntries
    );
    if (gitignoreRes.action !== 'unchanged') {
      updatedInstructionFiles.push('.gitignore');
    }
  }

  return {
    syncedSkillDirs,
    writtenFiles,
    updatedInstructionFiles,
    prunedPaths,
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

  const bundledIds = new Set(skills.map((s) => s.id));
  for (const relDir of skillDirs) {
    const absBase = path.join(projectRoot, relDir);
    if (!fs.existsSync(absBase)) continue;
    for (const entry of fs.readdirSync(absBase, { withFileTypes: true })) {
      if (
        (entry.isDirectory() || entry.isSymbolicLink()) &&
        (bundledIds.has(entry.name) || entry.name.startsWith('specrule-'))
      ) {
        const target = path.join(absBase, entry.name);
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

  // Remove managed adapter block from .gitignore (if present)
  const giRes = removeManagedGitignoreBlock(path.join(projectRoot, '.gitignore'));
  if (giRes.action !== 'not-found') {
    cleanedInstructionFiles.push('.gitignore');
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
