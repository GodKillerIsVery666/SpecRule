import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  LanguageCode,
  SkillDocument,
  SpecRuleConfig,
  ToolAdapterDefinition
} from '../../types.js';
import { SpecRuleError } from '../../core/errors.js';
import { getBundledHooksDir, toPosixPath } from '../../core/paths.js';
import { renderManagedInstructionBody } from '../../core/protocol.js';
import { renderCommandFile, WORKFLOW_COMMANDS } from '../../skills/loader.js';
import {
  assertSafeInstallPath,
  isGitTrackedFile,
  pruneStaleReferences,
  renderRuleFileContent,
  safeCopyFileSync,
  safeMkdirSync,
  safeWriteFileSync
} from './fs-guards.js';
import {
  classifyManagedSkillFile,
  isUnmodifiedManagedFile,
  lookupBaselineHash,
  type ManagedSkillBaseline
} from './skill-baseline.js';

export interface SyncSkillsOptions {
  dryRun?: boolean;
  protectUserEdits?: boolean;
  baseline?: ManagedSkillBaseline;
  nextBaselineHashes?: Record<string, string>;
  createdFiles?: string[];
  updatedFiles?: string[];
  unchangedFiles?: string[];
  skippedModifiedFiles?: string[];
}

export function dirHasUserModifiedFiles(
  projectRoot: string,
  dirAbs: string,
  baseline: ManagedSkillBaseline
): boolean {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(dirAbs);
  } catch {
    return false;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const childAbs = path.join(dirAbs, entry.name);
    if (entry.isSymbolicLink()) return true;
    if (entry.isDirectory()) {
      if (dirHasUserModifiedFiles(projectRoot, childAbs, baseline)) return true;
    } else if (entry.isFile()) {
      const rel = toPosixPath(path.relative(projectRoot, childAbs));
      if (!isUnmodifiedManagedFile(childAbs, rel, baseline)) return true;
    }
  }
  return false;
}

function isSymlinkPointingToTarget(linkAbs: string, expectedTargetAbs: string): boolean {
  try {
    const lst = fs.lstatSync(linkAbs);
    if (!lst.isSymbolicLink()) return false;
    const actualReal = fs.realpathSync.native(linkAbs);
    const expectedReal = fs.realpathSync.native(expectedTargetAbs);
    return process.platform === 'win32'
      ? actualReal.toLowerCase() === expectedReal.toLowerCase()
      : actualReal === expectedReal;
  } catch {
    return false;
  }
}

export function syncSkillsToDirectory(
  projectRoot: string,
  targetBaseDir: string,
  skills: SkillDocument[],
  canonicalBaseDir: string | null,
  useSymlink: boolean,
  prunedPaths: string[],
  warnings: string[],
  localOnly = false,
  syncOpts: SyncSkillsOptions = {}
): number {
  const dryRun = Boolean(syncOpts.dryRun);
  const protectUserEdits = Boolean(syncOpts.protectUserEdits);
  const baseline = syncOpts.baseline ?? { hasManifest: false, hashes: {} };
  assertSafeInstallPath(projectRoot, targetBaseDir);
  if (!dryRun) {
    safeMkdirSync(projectRoot, targetBaseDir);
  }
  const bundledIds = new Set(skills.map((s) => s.id));
  let count = 0;

  // Prune orphaned specrule-* skill directories no longer bundled (never touch non-specrule-* user skills)
  if (fs.existsSync(targetBaseDir)) {
    for (const entry of fs.readdirSync(targetBaseDir, { withFileTypes: true })) {
      if (
        (entry.isDirectory() || entry.isSymbolicLink()) &&
        entry.name.startsWith('specrule-') &&
        !bundledIds.has(entry.name)
      ) {
        const staleDir = path.join(targetBaseDir, entry.name);
        const staleRel = toPosixPath(path.relative(projectRoot, staleDir));
        assertSafeInstallPath(projectRoot, staleDir, { allowLeafSymlinkInsideRoot: true });
        if (localOnly && isGitTrackedFile(projectRoot, staleRel)) {
          warnings.push(
            `Skipped pruning Git-tracked "${staleRel}" in --local mode to keep git status clean.`
          );
          continue;
        }
        if (protectUserEdits && dirHasUserModifiedFiles(projectRoot, staleDir, baseline)) {
          syncOpts.skippedModifiedFiles?.push(staleRel);
          warnings.push(
            `Preserved modified orphaned skill directory "${staleRel}" (pass --force to remove).`
          );
          continue;
        }
        if (!dryRun) {
          fs.rmSync(staleDir, { recursive: true, force: true });
        }
        prunedPaths.push(staleRel);
      }
    }
  }

  for (const skill of skills) {
    const destSkillDir = path.join(targetBaseDir, skill.id);
    const destSkillRel = toPosixPath(path.relative(projectRoot, destSkillDir));
    const destFile = path.join(destSkillDir, 'SKILL.md');
    const destFileRel = toPosixPath(path.relative(projectRoot, destFile));

    if (useSymlink && canonicalBaseDir && canonicalBaseDir !== targetBaseDir) {
      if (localOnly && isGitTrackedFile(projectRoot, destSkillRel)) {
        warnings.push(
          `Skipped Git-tracked "${destSkillRel}" in --local mode to keep git status clean.`
        );
        count++;
        continue;
      }
      const canonicalSkillDir = path.join(canonicalBaseDir, skill.id);
      assertSafeInstallPath(projectRoot, canonicalSkillDir);
      assertSafeInstallPath(projectRoot, destSkillDir, { allowLeafSymlinkInsideRoot: true });

      let existingStat: fs.Stats | null = null;
      try {
        existingStat = fs.lstatSync(destSkillDir);
      } catch {
        existingStat = null;
      }

      if (existingStat?.isSymbolicLink() && isSymlinkPointingToTarget(destSkillDir, canonicalSkillDir)) {
        syncOpts.unchangedFiles?.push(destSkillRel);
        count++;
        continue;
      }

      if (
        existingStat &&
        !existingStat.isSymbolicLink() &&
        protectUserEdits &&
        (!existingStat.isDirectory() || dirHasUserModifiedFiles(projectRoot, destSkillDir, baseline))
      ) {
        syncOpts.skippedModifiedFiles?.push(destSkillRel);
        warnings.push(
          `Preserved modified skill path "${destSkillRel}" instead of replacing with symlink (pass --force to overwrite).`
        );
        count++;
        continue;
      }

      if (dryRun) {
        if (existingStat) syncOpts.updatedFiles?.push(destSkillRel);
        else syncOpts.createdFiles?.push(destSkillRel);
        count++;
        continue;
      }

      const backupDir = existingStat
        ? path.join(targetBaseDir, `.sr-bak-${skill.id}-${process.pid}-${Date.now()}`)
        : null;
      let movedToBackup = false;
      let linkCreated = false;
      try {
        if (backupDir) {
          fs.renameSync(destSkillDir, backupDir);
          movedToBackup = true;
        }
        const linkTarget =
          process.platform === 'win32'
            ? path.resolve(canonicalSkillDir)
            : path.relative(targetBaseDir, canonicalSkillDir);
        fs.symlinkSync(
          linkTarget,
          destSkillDir,
          process.platform === 'win32' ? 'junction' : 'dir'
        );
        linkCreated = true;
        assertSafeInstallPath(projectRoot, destSkillDir, { allowLeafSymlinkInsideRoot: true });
        if (movedToBackup && backupDir) {
          fs.rmSync(backupDir, { recursive: true, force: true });
        }
        if (existingStat) syncOpts.updatedFiles?.push(destSkillRel);
        else syncOpts.createdFiles?.push(destSkillRel);
        count++;
        continue;
      } catch (err) {
        if (linkCreated) {
          try {
            fs.rmSync(destSkillDir, { recursive: true, force: true });
          } catch {}
        }
        if (movedToBackup && backupDir && fs.existsSync(backupDir)) {
          try {
            fs.renameSync(backupDir, destSkillDir);
          } catch {}
        }
        if (err instanceof SpecRuleError) throw err;
        warnings.push(
          `Symlink creation failed for ${toPosixPath(destSkillDir)}; fell back to file copy.`
        );
      }
    }

    assertSafeInstallPath(projectRoot, destSkillDir);
    if (!dryRun) {
      safeMkdirSync(projectRoot, destSkillDir);
    }

    const syncOneManagedFile = (absFile: string, relPosix: string, content: string): void => {
      assertSafeInstallPath(projectRoot, absFile);
      if (localOnly && isGitTrackedFile(projectRoot, relPosix)) {
        warnings.push(
          `Skipped Git-tracked "${relPosix}" in --local mode to keep git status clean.`
        );
        const existingBase = lookupBaselineHash(baseline, relPosix);
        if (existingBase && syncOpts.nextBaselineHashes) {
          syncOpts.nextBaselineHashes[relPosix] = existingBase;
        }
        return;
      }
      const cls = classifyManagedSkillFile(absFile, relPosix, content, baseline, protectUserEdits);
      if (cls.action === 'skip-modified') {
        syncOpts.skippedModifiedFiles?.push(relPosix);
        warnings.push(
          `Preserved modified/unverified skill file "${relPosix}" (pass --force to overwrite).`
        );
        if (cls.preservedBaselineHash && syncOpts.nextBaselineHashes) {
          syncOpts.nextBaselineHashes[relPosix] = cls.preservedBaselineHash;
        }
        return;
      }
      if (cls.action === 'create') {
        syncOpts.createdFiles?.push(relPosix);
        if (!dryRun) safeWriteFileSync(projectRoot, absFile, content);
      } else if (cls.action === 'update') {
        syncOpts.updatedFiles?.push(relPosix);
        if (!dryRun) safeWriteFileSync(projectRoot, absFile, content);
      } else {
        syncOpts.unchangedFiles?.push(relPosix);
      }
      if (syncOpts.nextBaselineHashes) {
        syncOpts.nextBaselineHashes[relPosix] = cls.desiredHash;
      }
    };

    syncOneManagedFile(destFile, destFileRel, skill.content);

    const expectedRefs = new Set<string>();
    for (const ref of skill.references) {
      expectedRefs.add(toPosixPath(ref.relPath));
      const refDest = path.join(destSkillDir, ...ref.relPath.split('/'));
      const refProjRel = toPosixPath(path.relative(projectRoot, refDest));
      syncOneManagedFile(refDest, refProjRel, ref.content);
    }
    pruneStaleReferences(projectRoot, destSkillDir, expectedRefs, {
      localOnly,
      dryRun,
      protectUserEdits,
      baseline,
      prunedPaths,
      skippedModifiedFiles: syncOpts.skippedModifiedFiles,
      warnings
    });
    count++;
  }

  return count;
}

function pathExistsByLstat(absPath: string): boolean {
  try {
    fs.lstatSync(absPath);
    return true;
  } catch {
    return false;
  }
}

export function hookListContains(list: Array<Record<string, unknown>>, marker: string): boolean {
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

export function installClaudeHookSupport(
  projectRoot: string,
  config: SpecRuleConfig,
  writtenFiles: string[],
  warnings: string[],
  useLocalSettings = false
): void {
  const hookDestDir = path.join(projectRoot, '.claude', 'hooks');
  safeMkdirSync(projectRoot, hookDestDir);
  const enableGuard = config.workflow.guardMode !== 'off';

  const sessionSrc = path.join(getBundledHooksDir(), 'session-start.mjs');
  const sessionDest = path.join(hookDestDir, 'specrule-session-start.mjs');
  const sessionRel = '.claude/hooks/specrule-session-start.mjs';
  if (useLocalSettings && isGitTrackedFile(projectRoot, sessionRel)) {
    warnings.push(
      `Skipped Git-tracked "${sessionRel}" in --local mode to keep git status clean.`
    );
  } else {
    safeCopyFileSync(projectRoot, sessionSrc, sessionDest);
    writtenFiles.push(sessionRel);
  }

  const guardDest = path.join(hookDestDir, 'specrule-pre-tool-guard.mjs');
  const guardRel = '.claude/hooks/specrule-pre-tool-guard.mjs';
  if (enableGuard) {
    if (useLocalSettings && isGitTrackedFile(projectRoot, guardRel)) {
      warnings.push(
        `Skipped Git-tracked "${guardRel}" in --local mode to keep git status clean.`
      );
    } else {
      const guardSrc = path.join(getBundledHooksDir(), 'pre-tool-guard.mjs');
      safeCopyFileSync(projectRoot, guardSrc, guardDest);
      writtenFiles.push(guardRel);
    }
  } else if (pathExistsByLstat(guardDest)) {
    if (useLocalSettings && isGitTrackedFile(projectRoot, guardRel)) {
      warnings.push(
        `Skipped removing Git-tracked "${guardRel}" in --local mode to keep git status clean.`
      );
    } else {
      assertSafeInstallPath(projectRoot, guardDest, { allowLeafSymlinkUnlink: true });
      fs.rmSync(guardDest, { force: true });
    }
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
  assertSafeInstallPath(projectRoot, settingsPath);
  let settings: Record<string, unknown> = {};
  if (fs.existsSync(settingsPath)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        warnings.push(
          `Skipped updating ${settingsRel} because existing JSON root must be an object.`
        );
        return;
      }
      settings = parsed as Record<string, unknown>;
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
    const desiredMatcher = 'Write|Edit|MultiEdit|NotebookEdit|Bash';
    if (!hookListContains(preToolList, 'specrule-pre-tool-guard.mjs')) {
      preToolList.push({
        matcher: desiredMatcher,
        hooks: [
          {
            type: 'command',
            command: 'node ".claude/hooks/specrule-pre-tool-guard.mjs"'
          }
        ]
      });
      hooksObj.PreToolUse = preToolList;
      dirty = true;
    } else {
      for (const entry of preToolList) {
        if (
          entry &&
          typeof entry === 'object' &&
          hookListContains([entry], 'specrule-pre-tool-guard.mjs') &&
          (entry as Record<string, unknown>).matcher === 'Write|Edit'
        ) {
          (entry as Record<string, unknown>).matcher = desiredMatcher;
          dirty = true;
        }
      }
      if (dirty) hooksObj.PreToolUse = preToolList;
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
    safeWriteFileSync(projectRoot, settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
    writtenFiles.push(toPosixPath(path.relative(projectRoot, settingsPath)));
  }
}

export function renderAntigravityPluginJson(): string {
  return `${JSON.stringify(
    {
      name: 'specrule',
      description:
        'SDD (Spec-Driven Development) x TDD (Test-Driven Development) deterministic engineering framework for AI coding agents.'
    },
    null,
    2
  )}\n`;
}

export function renderAntigravityHooksJson(enableGuard: boolean): string {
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
        matcher: 'write_file|edit_file|run_command',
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
  return `${JSON.stringify({ 'specrule-bootstrap': hookGroup }, null, 2)}\n`;
}

function sha256TextNormalized(content: string): string {
  return crypto
    .createHash('sha256')
    .update(content.replace(/\r\n/g, '\n'), 'utf8')
    .digest('hex');
}

export function planManagedHookDryRun(
  projectRoot: string,
  config: SpecRuleConfig,
  pluginStyle: 'claude' | 'antigravity',
  localOnly: boolean,
  buckets: {
    createdFiles: string[];
    updatedFiles: string[];
    unchangedFiles: string[];
    prunedPaths: string[];
  }
): void {
  const enableGuard = config.workflow.guardMode !== 'off';
  const bundledHooksDir = getBundledHooksDir();

  const classifyTarget = (relPosix: string, expectedContent: string | null): void => {
    if (localOnly && isGitTrackedFile(projectRoot, relPosix)) return;
    const absDest = path.join(projectRoot, ...relPosix.split('/'));
    assertSafeInstallPath(projectRoot, absDest);
    if (expectedContent === null) return;
    if (!fs.existsSync(absDest)) {
      buckets.createdFiles.push(relPosix);
      return;
    }
    try {
      const stat = fs.lstatSync(absDest);
      if (!stat.isFile()) {
        buckets.updatedFiles.push(relPosix);
        return;
      }
      const actualHash = sha256TextNormalized(fs.readFileSync(absDest, 'utf8'));
      const desiredHash = sha256TextNormalized(expectedContent);
      if (actualHash === desiredHash) buckets.unchangedFiles.push(relPosix);
      else buckets.updatedFiles.push(relPosix);
    } catch {
      buckets.updatedFiles.push(relPosix);
    }
  };

  const planResidualRemoval = (relPosix: string): void => {
    if (localOnly && isGitTrackedFile(projectRoot, relPosix)) return;
    const absDest = path.join(projectRoot, ...relPosix.split('/'));
    assertSafeInstallPath(projectRoot, absDest, { allowLeafSymlinkUnlink: true });
    if (pathExistsByLstat(absDest)) {
      buckets.prunedPaths.push(relPosix);
    }
  };

  const readBundledHook = (fileName: string): string | null => {
    const src = path.join(bundledHooksDir, fileName);
    if (!fs.existsSync(src)) return null;
    try {
      return fs.readFileSync(src, 'utf8');
    } catch {
      return null;
    }
  };
  const sessionContent = readBundledHook('session-start.mjs');
  const guardContent = enableGuard ? readBundledHook('pre-tool-guard.mjs') : '';

  if (pluginStyle === 'claude') {
    classifyTarget('.claude/hooks/specrule-session-start.mjs', sessionContent);
    if (enableGuard) {
      classifyTarget('.claude/hooks/specrule-pre-tool-guard.mjs', guardContent);
    } else {
      planResidualRemoval('.claude/hooks/specrule-pre-tool-guard.mjs');
    }
    return;
  }

  classifyTarget('.agents/plugins/specrule/hooks/session-start.mjs', sessionContent);
  if (enableGuard) {
    classifyTarget('.agents/plugins/specrule/hooks/pre-tool-guard.mjs', guardContent);
  } else {
    planResidualRemoval('.agents/plugins/specrule/hooks/pre-tool-guard.mjs');
  }
  classifyTarget('.agents/plugins/specrule/plugin.json', renderAntigravityPluginJson());
  classifyTarget('.agents/plugins/specrule/hooks.json', renderAntigravityHooksJson(enableGuard));
  classifyTarget(
    '.agents/plugins/specrule/rules/AGENTS.md',
    renderRuleFileContent(config, 'markdown')
  );
}

export function installAntigravityPluginSupport(
  projectRoot: string,
  config: SpecRuleConfig,
  writtenFiles: string[],
  warnings: string[],
  localOnly = false
): void {
  const pluginRoot = path.join(projectRoot, '.agents', 'plugins', 'specrule');
  const hooksDir = path.join(pluginRoot, 'hooks');
  const rulesDir = path.join(pluginRoot, 'rules');
  const enableGuard = config.workflow.guardMode !== 'off';

  safeMkdirSync(projectRoot, hooksDir);
  safeMkdirSync(projectRoot, rulesDir);

  const copyIfSafe = (src: string, dest: string) => {
    const rel = toPosixPath(path.relative(projectRoot, dest));
    if (localOnly && isGitTrackedFile(projectRoot, rel)) {
      warnings.push(`Skipped Git-tracked "${rel}" in --local mode to keep git status clean.`);
      return;
    }
    safeCopyFileSync(projectRoot, src, dest);
    writtenFiles.push(rel);
  };
  const writeIfSafe = (dest: string, content: string) => {
    const rel = toPosixPath(path.relative(projectRoot, dest));
    if (localOnly && isGitTrackedFile(projectRoot, rel)) {
      warnings.push(`Skipped Git-tracked "${rel}" in --local mode to keep git status clean.`);
      return;
    }
    safeWriteFileSync(projectRoot, dest, content);
    writtenFiles.push(rel);
  };

  const sessionDest = path.join(hooksDir, 'session-start.mjs');
  copyIfSafe(path.join(getBundledHooksDir(), 'session-start.mjs'), sessionDest);

  const guardDest = path.join(hooksDir, 'pre-tool-guard.mjs');
  if (enableGuard) {
    copyIfSafe(path.join(getBundledHooksDir(), 'pre-tool-guard.mjs'), guardDest);
  } else if (pathExistsByLstat(guardDest)) {
    const guardRel = toPosixPath(path.relative(projectRoot, guardDest));
    if (localOnly && isGitTrackedFile(projectRoot, guardRel)) {
      warnings.push(`Skipped removing Git-tracked "${guardRel}" in --local mode to keep git status clean.`);
    } else {
      assertSafeInstallPath(projectRoot, guardDest, { allowLeafSymlinkUnlink: true });
      fs.rmSync(guardDest, { force: true });
    }
  }

  writeIfSafe(path.join(pluginRoot, 'plugin.json'), renderAntigravityPluginJson());
  writeIfSafe(path.join(pluginRoot, 'hooks.json'), renderAntigravityHooksJson(enableGuard));
  writeIfSafe(path.join(rulesDir, 'AGENTS.md'), renderRuleFileContent(config, 'markdown'));
}

export function getCommandFileName(
  cmdId: string,
  style: 'claude-nested' | 'prefixed-md' | 'copilot-prompt'
): string {
  if (style === 'claude-nested') return `${cmdId}.md`;
  if (style === 'copilot-prompt') return `sr-${cmdId}.prompt.md`;
  return `sr-${cmdId}.md`;
}

export function writeCommandsForTool(
  projectRoot: string,
  commandsRelDir: string,
  style: 'claude-nested' | 'prefixed-md' | 'copilot-prompt',
  language: LanguageCode,
  writtenFiles: string[],
  warnings: string[],
  localOnly = false
): void {
  const absDir = path.join(projectRoot, commandsRelDir);
  safeMkdirSync(projectRoot, absDir);

  for (const cmd of WORKFLOW_COMMANDS) {
    const fileName = getCommandFileName(cmd.id, style);
    const targetPath = path.join(absDir, fileName);
    const rel = toPosixPath(path.relative(projectRoot, targetPath));
    if (localOnly && isGitTrackedFile(projectRoot, rel)) {
      warnings.push(`Skipped Git-tracked "${rel}" in --local mode to keep git status clean.`);
      continue;
    }
    safeWriteFileSync(projectRoot, targetPath, renderCommandFile(cmd, style, language));
    writtenFiles.push(rel);
  }
}
