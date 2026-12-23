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

export function syncSkillsToDirectory(
  projectRoot: string,
  targetBaseDir: string,
  skills: SkillDocument[],
  canonicalBaseDir: string | null,
  useSymlink: boolean,
  prunedPaths: string[],
  warnings: string[],
  localOnly = false
): number {
  safeMkdirSync(projectRoot, targetBaseDir);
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
      const staleRel = toPosixPath(path.relative(projectRoot, staleDir));
      assertSafeInstallPath(projectRoot, staleDir, { allowLeafSymlinkUnlink: true });
      if (localOnly && isGitTrackedFile(projectRoot, staleRel)) {
        warnings.push(
          `Skipped pruning Git-tracked "${staleRel}" in --local mode to keep git status clean.`
        );
        continue;
      }
      fs.rmSync(staleDir, { recursive: true, force: true });
      prunedPaths.push(staleRel);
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
      assertSafeInstallPath(projectRoot, destSkillDir, { allowLeafSymlinkUnlink: true });
      try {
        if (fs.existsSync(destSkillDir) || (() => { try { fs.lstatSync(destSkillDir); return true; } catch { return false; } })()) {
          fs.rmSync(destSkillDir, { recursive: true, force: true });
        }
        const relTarget = path.relative(targetBaseDir, canonicalSkillDir);
        fs.symlinkSync(
          relTarget,
          destSkillDir,
          process.platform === 'win32' ? 'junction' : 'dir'
        );
        assertSafeInstallPath(projectRoot, destSkillDir, { allowLeafSymlinkInsideRoot: true });
        count++;
        continue;
      } catch (err) {
        if (err instanceof SpecRuleError) throw err;
        warnings.push(
          `Symlink creation failed for ${toPosixPath(destSkillDir)}; fell back to file copy.`
        );
      }
    }

    safeMkdirSync(projectRoot, destSkillDir);
    if (localOnly && isGitTrackedFile(projectRoot, destFileRel)) {
      warnings.push(
        `Skipped Git-tracked "${destFileRel}" in --local mode to keep git status clean.`
      );
    } else {
      safeWriteFileSync(projectRoot, destFile, skill.content);
    }
    const expectedRefs = new Set<string>();
    for (const ref of skill.references) {
      expectedRefs.add(toPosixPath(ref.relPath));
      const refDest = path.join(destSkillDir, ...ref.relPath.split('/'));
      const refProjRel = toPosixPath(path.relative(projectRoot, refDest));
      if (localOnly && isGitTrackedFile(projectRoot, refProjRel)) {
        warnings.push(
          `Skipped Git-tracked "${refProjRel}" in --local mode to keep git status clean.`
        );
        continue;
      }
      safeWriteFileSync(projectRoot, refDest, ref.content);
    }
    pruneStaleReferences(projectRoot, destSkillDir, expectedRefs, localOnly);
    count++;
  }

  return count;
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
  } else if (fs.existsSync(guardDest)) {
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
  } else if (fs.existsSync(guardDest)) {
    const guardRel = toPosixPath(path.relative(projectRoot, guardDest));
    if (localOnly && isGitTrackedFile(projectRoot, guardRel)) {
      warnings.push(`Skipped removing Git-tracked "${guardRel}" in --local mode to keep git status clean.`);
    } else {
      fs.rmSync(guardDest, { force: true });
    }
  }

  const pluginJsonPath = path.join(pluginRoot, 'plugin.json');
  writeIfSafe(
    pluginJsonPath,
    `${JSON.stringify(
      {
        name: 'specrule',
        description:
          'SDD (Spec-Driven Development) x TDD (Test-Driven Development) deterministic engineering framework for AI coding agents.'
      },
      null,
      2
    )}\n`
  );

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

  const hooksJsonPath = path.join(pluginRoot, 'hooks.json');
  writeIfSafe(hooksJsonPath, `${JSON.stringify({ 'specrule-bootstrap': hookGroup }, null, 2)}\n`);

  const rulePath = path.join(rulesDir, 'AGENTS.md');
  writeIfSafe(rulePath, renderRuleFileContent(config, 'markdown'));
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
