import fs from 'node:fs';
import path from 'node:path';
import { configExists, loadConfigSafe } from '../../core/config.js';
import {
  removeManagedBlockFile,
  removeManagedGitignoreBlock,
  removeManagedLocalExcludeBlock,
  upsertManagedLocalExcludeBlock
} from '../../core/managed-block.js';
import { getSpecRuleRoot, toPosixPath, UNIVERSAL_SKILLS_DIR } from '../../core/paths.js';
import { loadBundledSkills, WORKFLOW_COMMANDS } from '../../skills/loader.js';
import { TOOL_ADAPTERS } from '../registry.js';
import {
  isGitTrackedFile,
  isRealPathStrictlyInsideRoot,
  removeDirIfEmpty,
  removeTreePreservingTracked,
  resolveGitExcludeBoundaryRoot,
  resolveGitInfoExcludePath,
  resolveGitRepoPrefix
} from './fs-guards.js';
import { getCommandFileName } from './sync-helpers.js';
import type { UninstallAdaptersResult } from './types.js';

export function unhookClaudeSettingsFile(
  projectRoot: string,
  settingsFileName: 'settings.json' | 'settings.local.json',
  removedPaths: string[],
  deleteIfEmpty: boolean
): void {
  const settingsPath = path.join(projectRoot, '.claude', settingsFileName);
  if (!fs.existsSync(settingsPath)) return;

  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const settings = parsed as Record<string, unknown>;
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
function buildWhitelistedAdapterTopDirs(): Set<string> {
  const tops = new Set<string>(['.agents', '.claude']);
  for (const tool of TOOL_ADAPTERS) {
    for (const candidate of [tool.skillsDir, tool.commandsDir, tool.ruleFile?.path]) {
      if (!candidate) continue;
      const top = toPosixPath(candidate).replace(/^\.\//, '').split('/')[0];
      if (top && top !== '.' && top !== '..') {
        tops.add(top);
      }
    }
  }
  return tops;
}

/**
 * Verifies every directory segment from `projectRoot` down to `absTarget` (inclusive of
 * all intermediate segments, and optionally checking the leaf itself) contains ZERO symlinks
 * and resolves strictly inside `projectRoot`'s realpath. Prevents symlink/junction escape.
 */
export function hasSafeNoSymlinkPathInsideRoot(
  projectRoot: string,
  absTarget: string,
  allowLeafSymlink = false
): boolean {
  const rootAbs = path.resolve(projectRoot);
  const targetAbs = path.resolve(absTarget);
  const rel = toPosixPath(path.relative(rootAbs, targetAbs));
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    return false;
  }
  const parts = rel.split('/').filter(Boolean);
  let cur = rootAbs;
  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i]!);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(cur);
    } catch {
      return false;
    }
    const isLeaf = i === parts.length - 1;
    if (stat.isSymbolicLink()) {
      if (!(isLeaf && allowLeafSymlink)) return false;
    }
  }
  if (!allowLeafSymlink) {
    try {
      const rootReal = fs.realpathSync.native(rootAbs);
      const targetReal = fs.realpathSync.native(targetAbs);
      const realRel = toPosixPath(path.relative(rootReal, targetReal));
      if (!realRel || realRel === '.' || realRel.startsWith('..') || path.isAbsolute(realRel)) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Safely prunes empty directories walking upward from `startDir`, strictly bounded inside
 * `projectRoot` and within `allowedTopDirs` (adapter roots). Verifies EVERY intermediate
 * path segment via `lstatSync` so symlinks/junctions are NEVER followed, and stops
 * immediately on any non-empty directory or directory outside the whitelist.
 */
function removeEmptyWhitelistedDirsUpward(
  projectRoot: string,
  startDir: string,
  allowedTopDirs: Set<string>
): void {
  const rootAbs = path.resolve(projectRoot);
  let cur = path.resolve(startDir);
  while (cur !== rootAbs) {
    const rel = toPosixPath(path.relative(rootAbs, cur));
    if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) break;
    const top = rel.split('/')[0]!;
    if (!allowedTopDirs.has(top)) break;
    if (!hasSafeNoSymlinkPathInsideRoot(rootAbs, cur, false)) break;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(cur);
    } catch {
      break;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) break;
    let entries: string[];
    try {
      entries = fs.readdirSync(cur);
    } catch {
      break;
    }
    if (entries.length > 0) break;
    try {
      fs.rmdirSync(cur);
    } catch {
      break;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
}

export function uninstallToolAdapters(
  projectRoot: string,
  options: { purgeSpecs?: boolean } = {}
): UninstallAdaptersResult {
  const loadedCfg = loadConfigSafe(projectRoot);
  if (configExists(projectRoot) && loadedCfg.parseError) {
    throw new Error(
      `Invalid YAML syntax in specrule/config.yaml: ${loadedCfg.parseError}`
    );
  }
  const skills = loadBundledSkills();
  const removedPaths: string[] = [];
  const cleanedInstructionFiles: string[] = [];
  const localOnly = Boolean(loadedCfg.config.workflow.localOnly);
  const allowedTopDirs = buildWhitelistedAdapterTopDirs();

  // 1. Remove synced specrule-* skills across canonical & all known tool skill dirs
  const skillDirs = new Set<string>([UNIVERSAL_SKILLS_DIR]);
  for (const tool of TOOL_ADAPTERS) {
    if (tool.skillsDir) skillDirs.add(tool.skillsDir);
  }

  const bundledIds = new Set(skills.map((s) => s.id));
  for (const relDir of skillDirs) {
    const absBase = path.join(projectRoot, relDir);
    if (!hasSafeNoSymlinkPathInsideRoot(projectRoot, absBase, false)) continue;
    for (const entry of fs.readdirSync(absBase, { withFileTypes: true })) {
      if (
        (entry.isDirectory() || entry.isSymbolicLink()) &&
        (bundledIds.has(entry.name) || entry.name.startsWith('specrule-'))
      ) {
        const target = path.join(absBase, entry.name);
        if (hasSafeNoSymlinkPathInsideRoot(projectRoot, target, true)) {
          removeTreePreservingTracked(projectRoot, target, localOnly, removedPaths);
        }
      }
    }
    removeEmptyWhitelistedDirsUpward(projectRoot, absBase, allowedTopDirs);
  }

  // 2. Remove SpecRule slash commands, rule files, hooks, and Antigravity plugin
  const seenInstr = new Set<string>();
  for (const tool of TOOL_ADAPTERS) {
    if (tool.commandsDir && tool.commandStyle) {
      const absCmdDir = path.join(projectRoot, tool.commandsDir);
      if (hasSafeNoSymlinkPathInsideRoot(projectRoot, absCmdDir, false)) {
        for (const cmd of WORKFLOW_COMMANDS) {
          const target = path.join(
            absCmdDir,
            getCommandFileName(cmd.id, tool.commandStyle)
          );
          const cmdRel = toPosixPath(path.relative(projectRoot, target));
          if (
            hasSafeNoSymlinkPathInsideRoot(projectRoot, target, true) &&
            !(localOnly && isGitTrackedFile(projectRoot, cmdRel))
          ) {
            fs.rmSync(target, { force: true });
            removedPaths.push(cmdRel);
          }
        }
        removeEmptyWhitelistedDirsUpward(projectRoot, absCmdDir, allowedTopDirs);
      }
    }

    if (tool.ruleFile) {
      const ruleRel = toPosixPath(tool.ruleFile.path);
      const absRule = path.join(projectRoot, tool.ruleFile.path);
      if (
        hasSafeNoSymlinkPathInsideRoot(projectRoot, absRule, true) &&
        !(localOnly && isGitTrackedFile(projectRoot, ruleRel))
      ) {
        fs.rmSync(absRule, { force: true });
        removedPaths.push(ruleRel);
        removeEmptyWhitelistedDirsUpward(projectRoot, path.dirname(absRule), allowedTopDirs);
      }
    }

    if (tool.instructionFile && !seenInstr.has(tool.instructionFile.path)) {
      seenInstr.add(tool.instructionFile.path);
      const instrRel = toPosixPath(tool.instructionFile.path);
      if (!(localOnly && isGitTrackedFile(projectRoot, instrRel))) {
        const absInstr = path.join(projectRoot, tool.instructionFile.path);
        const res = removeManagedBlockFile(absInstr, projectRoot);
        if (res.action !== 'not-found') {
          cleanedInstructionFiles.push(instrRel);
        }
      }
    }
  }

  // Claude local instructions, hooks & settings cleanup
  if (!(localOnly && isGitTrackedFile(projectRoot, 'CLAUDE.local.md'))) {
    const claudeLocalRes = removeManagedBlockFile(path.join(projectRoot, 'CLAUDE.local.md'), projectRoot);
    if (claudeLocalRes.action !== 'not-found') {
      cleanedInstructionFiles.push('CLAUDE.local.md');
    }
  }
  for (const hookFile of [
    '.claude/hooks/specrule-session-start.mjs',
    '.claude/hooks/specrule-pre-tool-guard.mjs'
  ]) {
    const absHook = path.join(projectRoot, hookFile);
    if (
      hasSafeNoSymlinkPathInsideRoot(projectRoot, absHook, true) &&
      !(localOnly && isGitTrackedFile(projectRoot, hookFile))
    ) {
      fs.rmSync(absHook, { force: true });
      removedPaths.push(hookFile);
    }
  }
  removeEmptyWhitelistedDirsUpward(projectRoot, path.join(projectRoot, '.claude', 'hooks'), allowedTopDirs);
  if (
    hasSafeNoSymlinkPathInsideRoot(projectRoot, path.join(projectRoot, '.claude', 'settings.json'), false) &&
    !(localOnly && isGitTrackedFile(projectRoot, '.claude/settings.json'))
  ) {
    unhookClaudeSettingsFile(projectRoot, 'settings.json', removedPaths, false);
  }
  if (
    hasSafeNoSymlinkPathInsideRoot(projectRoot, path.join(projectRoot, '.claude', 'settings.local.json'), false) &&
    !(localOnly && isGitTrackedFile(projectRoot, '.claude/settings.local.json'))
  ) {
    unhookClaudeSettingsFile(projectRoot, 'settings.local.json', removedPaths, true);
  }
  removeEmptyWhitelistedDirsUpward(projectRoot, path.join(projectRoot, '.claude'), allowedTopDirs);

  // Antigravity plugin cleanup
  const agyPluginDir = path.join(projectRoot, '.agents', 'plugins', 'specrule');
  if (hasSafeNoSymlinkPathInsideRoot(projectRoot, agyPluginDir, false)) {
    removeTreePreservingTracked(projectRoot, agyPluginDir, localOnly, removedPaths);
    removeEmptyWhitelistedDirsUpward(projectRoot, path.join(projectRoot, '.agents', 'plugins'), allowedTopDirs);
  }
  removeEmptyWhitelistedDirsUpward(projectRoot, path.join(projectRoot, '.agents'), allowedTopDirs);

  let purgedSpecsDir = false;
  const specRoot = getSpecRuleRoot(projectRoot);
  if (options.purgeSpecs) {
    if (fs.existsSync(specRoot)) {
      fs.rmSync(specRoot, { recursive: true, force: true });
      removedPaths.push('specrule');
      purgedSpecsDir = true;
    }
  }

  // Remove managed adapter block from .gitignore (if present) and clean/narrow .git/info/exclude
  if (!(localOnly && isGitTrackedFile(projectRoot, '.gitignore'))) {
    const giRes = removeManagedGitignoreBlock(path.join(projectRoot, '.gitignore'), projectRoot);
    if (giRes.action !== 'not-found') {
      cleanedInstructionFiles.push('.gitignore');
    }
  }
  const excludePath = resolveGitInfoExcludePath(projectRoot);
  if (excludePath) {
    const excludeBoundary = resolveGitExcludeBoundaryRoot(projectRoot, excludePath);
    if (localOnly && !options.purgeSpecs && fs.existsSync(specRoot)) {
      // Keep only specrule/ excluded when preserving local workspace specs on uninstall
      const repoPrefix = resolveGitRepoPrefix(projectRoot);
      upsertManagedLocalExcludeBlock(excludePath, [`${repoPrefix}specrule/`], excludeBoundary);
    } else {
      const locRes = removeManagedLocalExcludeBlock(excludePath, excludeBoundary);
      if (locRes.action !== 'not-found') {
        cleanedInstructionFiles.push('.git/info/exclude');
      }
    }
  }

  return {
    removedPaths,
    cleanedInstructionFiles,
    purgedSpecsDir
  };
}
