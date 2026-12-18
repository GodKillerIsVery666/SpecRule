import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  LanguageCode,
  SkillDocument,
  SpecRuleConfig,
  ToolAdapterDefinition
} from '../types.js';
import { loadConfigSafe } from '../core/config.js';
import {
  removeManagedBlockFile,
  removeManagedGitignoreBlock,
  removeManagedLocalExcludeBlock,
  upsertManagedBlockFile,
  upsertManagedGitignoreBlock,
  upsertManagedLocalExcludeBlock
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
  localOnly?: boolean;
}

export function resolveGitInfoExcludePath(projectRoot: string): string | null {
  try {
    const out = execFileSync('git', ['rev-parse', '--git-path', 'info/exclude'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (out) {
      return path.isAbsolute(out) ? out : path.resolve(projectRoot, out);
    }
  } catch {
    // Fall back to direct .git directory check
  }
  const directGit = path.join(projectRoot, '.git');
  if (fs.existsSync(directGit) && fs.statSync(directGit).isDirectory()) {
    return path.join(directGit, 'info', 'exclude');
  }
  return null;
}

export function isGitTrackedFile(projectRoot: string, relPosixPath: string): boolean {
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', '--', relPosixPath], {
      cwd: projectRoot,
      stdio: 'ignore'
    });
    return true;
  } catch {
    return false;
  }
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
  warnings: string[],
  useLocalSettings = false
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

  const settingsFileName = useLocalSettings ? 'settings.local.json' : 'settings.json';
  const settingsRel = `.claude/${settingsFileName}`;
  if (useLocalSettings && isGitTrackedFile(projectRoot, settingsRel)) {
    warnings.push(
      `Skipped Git-tracked "${settingsRel}" in --local mode to keep git status clean.`
    );
    return;
  }

  const settingsPath = path.join(projectRoot, '.claude', settingsFileName);
  let settings: Record<string, unknown> = {};
  if (fs.existsSync(settingsPath)) {
    try {
      settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
    } catch {
      warnings.push(
        `Skipped updating ${settingsRel} because existing JSON could not be parsed.`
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
    gitignoreAdapters = Boolean(config.workflow.gitignoreAdapters),
    localOnly = Boolean(config.workflow.localOnly)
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
  const needsUniversalSkills =
    useSymlink || tools.some((tool) => tool.skillsDir === null);
  const localExcludeEntries: string[] = ['specrule/'];
  const canonicalSkillsDir = path.join(projectRoot, UNIVERSAL_SKILLS_DIR);
  const seenSkillDirs = new Set<string>();

  if (needsUniversalSkills) {
    syncSkillsToDirectory(
      projectRoot,
      canonicalSkillsDir,
      skills,
      null,
      false,
      prunedPaths,
      warnings
    );
    const posixUniversal = toPosixPath(UNIVERSAL_SKILLS_DIR);
    syncedSkillDirs.push(posixUniversal);
    seenSkillDirs.add(posixUniversal);
    localExcludeEntries.push(`${posixUniversal}/specrule-*/`);
  }

  // Emit single-source protocol.json consumed directly by zero-dependency hooks
  const manifestPath = writeProtocolManifest(projectRoot, config);
  writtenFiles.push(toPosixPath(path.relative(projectRoot, manifestPath)));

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
          needsUniversalSkills ? canonicalSkillsDir : null,
          useSymlink,
          prunedPaths,
          warnings
        );
        syncedSkillDirs.push(posixDir);
        gitignoreEntries.push(`${posixDir}/specrule-*/`);
        localExcludeEntries.push(`${posixDir}/specrule-*/`);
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
      const cmdPattern =
        tool.commandStyle === 'claude-nested'
          ? `${posixCmdDir}/`
          : `${posixCmdDir}/sr-*`;
      gitignoreEntries.push(cmdPattern);
      localExcludeEntries.push(cmdPattern);
    }

    if (tool.ruleFile) {
      const posixRule = toPosixPath(tool.ruleFile.path);
      if (!seenRuleFiles.has(posixRule)) {
        seenRuleFiles.add(posixRule);
        if (localOnly && isGitTrackedFile(projectRoot, posixRule)) {
          warnings.push(
            `Skipped Git-tracked "${posixRule}" in --local mode to keep git status clean.`
          );
        } else {
          const absRule = path.join(projectRoot, tool.ruleFile.path);
          fs.mkdirSync(path.dirname(absRule), { recursive: true });
          fs.writeFileSync(
            absRule,
            renderRuleFileContent(config, tool.ruleFile.format),
            'utf8'
          );
          writtenFiles.push(posixRule);
          gitignoreEntries.push(posixRule);
          localExcludeEntries.push(posixRule);
        }
      }
    }

    if (tool.instructionFile) {
      const posixInstr = toPosixPath(tool.instructionFile.path);
      if (!seenInstructionFiles.has(posixInstr)) {
        seenInstructionFiles.add(posixInstr);
        if (localOnly && isGitTrackedFile(projectRoot, posixInstr)) {
          if (posixInstr === 'CLAUDE.md' && !isGitTrackedFile(projectRoot, 'CLAUDE.local.md')) {
            const absLocal = path.join(projectRoot, 'CLAUDE.local.md');
            const res = upsertManagedBlockFile(absLocal, instructionBody);
            if (res.action !== 'unchanged') {
              updatedInstructionFiles.push('CLAUDE.local.md');
            }
            localExcludeEntries.push('CLAUDE.local.md');
          } else {
            warnings.push(
              `Skipped Git-tracked "${posixInstr}" in --local mode to keep git status clean; SpecRule skills remain active.`
            );
          }
        } else {
          const absInstr = path.join(projectRoot, tool.instructionFile.path);
          const res = upsertManagedBlockFile(absInstr, instructionBody);
          if (res.action !== 'unchanged') {
            updatedInstructionFiles.push(posixInstr);
          }
          if (localOnly) {
            localExcludeEntries.push(posixInstr);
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
    }

    if (tool.pluginStyle === 'claude') {
      installClaudeHookSupport(projectRoot, config, writtenFiles, warnings, localOnly);
      gitignoreEntries.push(
        '.claude/hooks/specrule-session-start.mjs',
        '.claude/hooks/specrule-pre-tool-guard.mjs'
      );
      localExcludeEntries.push(
        '.claude/hooks/specrule-session-start.mjs',
        '.claude/hooks/specrule-pre-tool-guard.mjs',
        '.claude/settings.local.json'
      );
    } else if (tool.pluginStyle === 'antigravity') {
      installAntigravityPluginSupport(projectRoot, config, writtenFiles);
      gitignoreEntries.push('.agents/plugins/specrule/');
      localExcludeEntries.push('.agents/plugins/specrule/');
    }
  }

  if (localOnly) {
    const excludePath = resolveGitInfoExcludePath(projectRoot);
    if (excludePath) {
      upsertManagedLocalExcludeBlock(excludePath, localExcludeEntries);
    } else {
      warnings.push(
        'Skipped .git/info/exclude in --local mode because no Git repository was detected.'
      );
    }
  } else if (gitignoreAdapters) {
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

function unhookClaudeSettingsFile(
  projectRoot: string,
  settingsFileName: 'settings.json' | 'settings.local.json',
  removedPaths: string[],
  deleteIfEmpty: boolean
): void {
  const settingsPath = path.join(projectRoot, '.claude', settingsFileName);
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
      if (deleteIfEmpty && Object.keys(settings).length === 0) {
        fs.rmSync(settingsPath, { force: true });
        removedPaths.push(`.claude/${settingsFileName}`);
      } else {
        fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
        removedPaths.push(`.claude/${settingsFileName} (unhooked)`);
      }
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
  const localOnly = Boolean(loadConfigSafe(projectRoot).config.workflow.localOnly);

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
      const ruleRel = toPosixPath(tool.ruleFile.path);
      const absRule = path.join(projectRoot, tool.ruleFile.path);
      if (fs.existsSync(absRule) && !(localOnly && isGitTrackedFile(projectRoot, ruleRel))) {
        fs.rmSync(absRule, { force: true });
        removedPaths.push(ruleRel);
        removeDirIfEmpty(path.dirname(absRule));
      }
    }

    if (tool.instructionFile && !seenInstr.has(tool.instructionFile.path)) {
      seenInstr.add(tool.instructionFile.path);
      const instrRel = toPosixPath(tool.instructionFile.path);
      if (!(localOnly && isGitTrackedFile(projectRoot, instrRel))) {
        const absInstr = path.join(projectRoot, tool.instructionFile.path);
        const res = removeManagedBlockFile(absInstr);
        if (res.action !== 'not-found') {
          cleanedInstructionFiles.push(instrRel);
        }
      }
    }
  }

  // Claude local instructions, hooks & settings cleanup
  if (!(localOnly && isGitTrackedFile(projectRoot, 'CLAUDE.local.md'))) {
    const claudeLocalRes = removeManagedBlockFile(path.join(projectRoot, 'CLAUDE.local.md'));
    if (claudeLocalRes.action !== 'not-found') {
      cleanedInstructionFiles.push('CLAUDE.local.md');
    }
  }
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
  if (!(localOnly && isGitTrackedFile(projectRoot, '.claude/settings.json'))) {
    unhookClaudeSettingsFile(projectRoot, 'settings.json', removedPaths, false);
  }
  if (!(localOnly && isGitTrackedFile(projectRoot, '.claude/settings.local.json'))) {
    unhookClaudeSettingsFile(projectRoot, 'settings.local.json', removedPaths, true);
  }
  removeDirIfEmpty(path.join(projectRoot, '.claude'));

  // Antigravity plugin cleanup
  const agyPluginDir = path.join(projectRoot, '.agents', 'plugins', 'specrule');
  if (fs.existsSync(agyPluginDir)) {
    fs.rmSync(agyPluginDir, { recursive: true, force: true });
    removedPaths.push('.agents/plugins/specrule');
    removeDirIfEmpty(path.join(projectRoot, '.agents', 'plugins'));
  }
  removeDirIfEmpty(path.join(projectRoot, '.agents'));

  // Remove managed adapter block from .gitignore (if present) and local exclude block from .git/info/exclude
  if (!(localOnly && isGitTrackedFile(projectRoot, '.gitignore'))) {
    const giRes = removeManagedGitignoreBlock(path.join(projectRoot, '.gitignore'));
    if (giRes.action !== 'not-found') {
      cleanedInstructionFiles.push('.gitignore');
    }
  }
  const excludePath = resolveGitInfoExcludePath(projectRoot);
  if (excludePath) {
    const locRes = removeManagedLocalExcludeBlock(excludePath);
    if (locRes.action !== 'not-found') {
      cleanedInstructionFiles.push('.git/info/exclude');
    }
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
