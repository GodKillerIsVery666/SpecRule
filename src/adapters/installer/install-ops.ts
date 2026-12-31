import fs from 'node:fs';
import path from 'node:path';
import {
  removeManagedBlockFile,
  removeManagedGitignoreBlock,
  removeManagedLocalExcludeBlock,
  upsertManagedBlockFile,
  upsertManagedGitignoreBlock,
  upsertManagedLocalExcludeBlock
} from '../../core/managed-block.js';
import { getSpecRuleRoot, toPosixPath, UNIVERSAL_SKILLS_DIR } from '../../core/paths.js';
import { renderManagedInstructionBody, writeProtocolManifest } from '../../core/protocol.js';
import { loadBundledSkills } from '../../skills/loader.js';
import {
  assertSafeInstallPath,
  isGitTrackedFile,
  removeDirIfEmpty,
  removeTreePreservingTracked,
  renderRuleFileContent,
  resolveGitExcludeBoundaryRoot,
  resolveGitInfoExcludePath,
  resolveGitRepoPrefix,
  safeWriteFileSync
} from './fs-guards.js';
import {
  dirHasUserModifiedFiles,
  getCommandFileName,
  installAntigravityPluginSupport,
  installClaudeHookSupport,
  planManagedHookDryRun,
  syncSkillsToDirectory,
  writeCommandsForTool
} from './sync-helpers.js';
import { WORKFLOW_COMMANDS } from '../../skills/loader.js';
import { readManagedSkillHashes } from './skill-baseline.js';
import {
  hasSafeNoSymlinkPathInsideRoot,
  unhookClaudeSettingsFile
} from './uninstall-ops.js';
import type { InstallAdaptersOptions, InstallAdaptersResult } from './types.js';

export function installToolAdapters(options: InstallAdaptersOptions): InstallAdaptersResult {
  const {
    projectRoot,
    config,
    tools,
    useSymlink = false,
    gitignoreAdapters = Boolean(config.workflow.gitignoreAdapters),
    localOnly = Boolean(config.workflow.localOnly),
    dryRun = false,
    protectUserEdits = false
  } = options;
  const skills = loadBundledSkills();
  const baseline = readManagedSkillHashes(projectRoot);
  const nextBaselineHashes: Record<string, string> = { ...baseline.hashes };
  const syncedSkillDirs: string[] = [];
  const writtenFiles: string[] = [];
  const updatedInstructionFiles: string[] = [];
  const prunedPaths: string[] = [];
  const warnings: string[] = baseline.warning ? [baseline.warning] : [];
  const createdFiles: string[] = [];
  const updatedFiles: string[] = [];
  const unchangedFiles: string[] = [];
  const skippedModifiedFiles: string[] = [];
  const skillSyncOpts = {
    dryRun,
    protectUserEdits,
    baseline,
    nextBaselineHashes,
    createdFiles,
    updatedFiles,
    unchangedFiles,
    skippedModifiedFiles
  };
  const gitignoreEntries: string[] = [
    'specrule/protocol.json',
    'specrule/.backup/',
    'specrule/.stores/',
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
      warnings,
      localOnly,
      skillSyncOpts
    );
    const posixUniversal = toPosixPath(UNIVERSAL_SKILLS_DIR);
    syncedSkillDirs.push(posixUniversal);
    seenSkillDirs.add(posixUniversal);
    localExcludeEntries.push(`${posixUniversal}/specrule-*/`);
  } else if (
    (() => {
      try {
        fs.lstatSync(canonicalSkillsDir);
        return true;
      } catch {
        return false;
      }
    })()
  ) {
    assertSafeInstallPath(projectRoot, canonicalSkillsDir);
    // Prune orphaned SpecRule skills under .agents/skills when no configured tool needs it
    // (never touches user-owned non-specrule-* skills or user-modified specrule-* skills when protectUserEdits is enabled)
    for (const entry of fs.readdirSync(canonicalSkillsDir, { withFileTypes: true })) {
      if (
        (entry.isDirectory() || entry.isSymbolicLink()) &&
        entry.name.startsWith('specrule-')
      ) {
        const staleDir = path.join(canonicalSkillsDir, entry.name);
        const staleRel = toPosixPath(path.relative(projectRoot, staleDir));
        assertSafeInstallPath(projectRoot, staleDir, { allowLeafSymlinkInsideRoot: true });
        if (protectUserEdits && dirHasUserModifiedFiles(projectRoot, staleDir, baseline)) {
          skippedModifiedFiles.push(staleRel);
          warnings.push(
            `Preserved modified skill directory "${staleRel}" while switching tools (pass --force to remove).`
          );
          continue;
        }
        if (dryRun) {
          prunedPaths.push(staleRel);
        } else {
          removeTreePreservingTracked(projectRoot, staleDir, localOnly, prunedPaths);
          const prefix = `${staleRel}/`;
          for (const key of Object.keys(nextBaselineHashes)) {
            if (key === staleRel || key.startsWith(prefix)) {
              delete nextBaselineHashes[key];
            }
          }
        }
      }
    }
    if (!dryRun) {
      removeDirIfEmpty(canonicalSkillsDir);
      removeDirIfEmpty(path.dirname(canonicalSkillsDir));
    }
  }

  // Validate protocol.json path up front; emit after all skills are synced so managedSkillHashes is complete
  const protocolPathAbs = path.join(getSpecRuleRoot(projectRoot), 'protocol.json');
  assertSafeInstallPath(projectRoot, protocolPathAbs);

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
          warnings,
          localOnly,
          skillSyncOpts
        );
        syncedSkillDirs.push(posixDir);
        gitignoreEntries.push(`${posixDir}/specrule-*/`);
        localExcludeEntries.push(`${posixDir}/specrule-*/`);
      }
    }

    if (dryRun) {
      // Read-only path safety checks across all non-skill targets so --dry-run fails closed on symlink escapes
      if (tool.commandsDir && tool.commandStyle) {
        const absCmdDir = path.join(projectRoot, tool.commandsDir);
        assertSafeInstallPath(projectRoot, absCmdDir);
        for (const cmd of WORKFLOW_COMMANDS) {
          assertSafeInstallPath(
            projectRoot,
            path.join(absCmdDir, getCommandFileName(cmd.id, tool.commandStyle))
          );
        }
      }
      if (tool.ruleFile) {
        assertSafeInstallPath(projectRoot, path.join(projectRoot, tool.ruleFile.path));
      }
      if (tool.instructionFile) {
        const posixInstr = toPosixPath(tool.instructionFile.path);
        if (localOnly && isGitTrackedFile(projectRoot, posixInstr)) {
          if (posixInstr === 'CLAUDE.md' && !isGitTrackedFile(projectRoot, 'CLAUDE.local.md')) {
            assertSafeInstallPath(projectRoot, path.join(projectRoot, 'CLAUDE.local.md'));
          }
        } else {
          assertSafeInstallPath(projectRoot, path.join(projectRoot, tool.instructionFile.path));
        }
      }
      if (tool.pluginStyle === 'claude') {
        assertSafeInstallPath(projectRoot, path.join(projectRoot, '.claude', 'hooks'));
        assertSafeInstallPath(
          projectRoot,
          path.join(projectRoot, '.claude', localOnly ? 'settings.local.json' : 'settings.json')
        );
        planManagedHookDryRun(projectRoot, config, 'claude', localOnly, {
          createdFiles,
          updatedFiles,
          unchangedFiles,
          prunedPaths
        });
      } else if (tool.pluginStyle === 'antigravity') {
        assertSafeInstallPath(
          projectRoot,
          path.join(projectRoot, '.agents', 'plugins', 'specrule', 'hooks')
        );
        assertSafeInstallPath(
          projectRoot,
          path.join(projectRoot, '.agents', 'plugins', 'specrule', 'rules')
        );
        planManagedHookDryRun(projectRoot, config, 'antigravity', localOnly, {
          createdFiles,
          updatedFiles,
          unchangedFiles,
          prunedPaths
        });
      }
      continue;
    }

    if (tool.commandsDir && tool.commandStyle) {
      writeCommandsForTool(
        projectRoot,
        tool.commandsDir,
        tool.commandStyle,
        config.language,
        writtenFiles,
        warnings,
        localOnly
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
          safeWriteFileSync(
            projectRoot,
            absRule,
            renderRuleFileContent(config, tool.ruleFile.format)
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
            assertSafeInstallPath(projectRoot, absLocal);
            const res = upsertManagedBlockFile(absLocal, instructionBody, projectRoot);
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
          assertSafeInstallPath(projectRoot, absInstr);
          const res = upsertManagedBlockFile(absInstr, instructionBody, projectRoot);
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
      installAntigravityPluginSupport(projectRoot, config, writtenFiles, warnings, localOnly);
      gitignoreEntries.push('.agents/plugins/specrule/');
      localExcludeEntries.push('.agents/plugins/specrule/');
    }
  }

  if (dryRun) {
    resolveGitInfoExcludePath(projectRoot);
    if (!localOnly && gitignoreAdapters) {
      assertSafeInstallPath(projectRoot, path.join(projectRoot, '.gitignore'));
    }
    return {
      syncedSkillDirs,
      writtenFiles,
      updatedInstructionFiles,
      prunedPaths,
      warnings,
      createdFiles,
      updatedFiles,
      unchangedFiles,
      skippedModifiedFiles
    };
  }

  if (localOnly) {
    const excludePath = resolveGitInfoExcludePath(projectRoot);
    if (excludePath) {
      const repoPrefix = resolveGitRepoPrefix(projectRoot);
      const prefixedEntries = localExcludeEntries.map((entry) =>
        repoPrefix ? `${repoPrefix}${entry}` : entry
      );
      const excludeBoundary = resolveGitExcludeBoundaryRoot(projectRoot, excludePath);
      upsertManagedLocalExcludeBlock(excludePath, prefixedEntries, excludeBoundary);
    } else {
      warnings.push(
        'Skipped .git/info/exclude in --local mode because no Git repository was detected.'
      );
    }
  } else {
    // Exiting --local mode: cleanly strip prior local exclude block & SpecRule-managed local Claude artifacts
    const excludePath = resolveGitInfoExcludePath(projectRoot);
    if (excludePath) {
      const excludeBoundary = resolveGitExcludeBoundaryRoot(projectRoot, excludePath);
      removeManagedLocalExcludeBlock(excludePath, excludeBoundary);
    }
    if (!isGitTrackedFile(projectRoot, 'CLAUDE.local.md')) {
      const absClaudeLocal = path.join(projectRoot, 'CLAUDE.local.md');
      if (hasSafeNoSymlinkPathInsideRoot(projectRoot, absClaudeLocal, false)) {
        const claudeLocalClean = removeManagedBlockFile(absClaudeLocal, projectRoot);
        if (claudeLocalClean.action === 'deleted-empty') {
          prunedPaths.push('CLAUDE.local.md');
        }
      }
    }
    if (
      !isGitTrackedFile(projectRoot, '.claude/settings.local.json') &&
      hasSafeNoSymlinkPathInsideRoot(
        projectRoot,
        path.join(projectRoot, '.claude', 'settings.local.json'),
        false
      )
    ) {
      unhookClaudeSettingsFile(projectRoot, 'settings.local.json', prunedPaths, true);
    }

    const absGitignore = path.join(projectRoot, '.gitignore');
    if (gitignoreAdapters) {
      assertSafeInstallPath(projectRoot, absGitignore);
      const gitignoreRes = upsertManagedGitignoreBlock(absGitignore, gitignoreEntries, projectRoot);
      if (gitignoreRes.action !== 'unchanged') {
        updatedInstructionFiles.push('.gitignore');
      }
    } else if (hasSafeNoSymlinkPathInsideRoot(projectRoot, absGitignore, false)) {
      const giClean = removeManagedGitignoreBlock(absGitignore, projectRoot);
      if (giClean.action !== 'not-found') {
        updatedInstructionFiles.push('.gitignore');
      }
    }
  }

  if (!dryRun) {
    options.onBeforeWriteProtocol?.();
    const manifestPath = writeProtocolManifest(projectRoot, config, nextBaselineHashes);
    writtenFiles.push(toPosixPath(path.relative(projectRoot, manifestPath)));
  }

  return {
    syncedSkillDirs,
    writtenFiles,
    updatedInstructionFiles,
    prunedPaths,
    warnings,
    createdFiles,
    updatedFiles,
    unchangedFiles,
    skippedModifiedFiles
  };
}
