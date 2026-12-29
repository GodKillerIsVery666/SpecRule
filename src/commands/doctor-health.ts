import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SkillDocument } from '../types.js';
import { isGitTrackedFile } from '../adapters/installer.js';
import { getBundledHooksDir, toPosixPath } from '../core/paths.js';

export interface SkillDirHealth {
  missing: string[];
  drifted: string[];
  orphaned: string[];
}

export function sha256Normalized(content: string): string {
  return crypto
    .createHash('sha256')
    .update(content.replace(/\r\n/g, '\n'))
    .digest('hex');
}

function dirHasAnyTrackedFile(projectRoot: string, absDir: string): boolean {
  if (!fs.existsSync(absDir)) return false;
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(absDir);
  } catch {
    return false;
  }
  const rel = toPosixPath(path.relative(projectRoot, absDir));
  if (lst.isSymbolicLink() || lst.isFile()) {
    return Boolean(rel && isGitTrackedFile(projectRoot, rel));
  }
  if (!lst.isDirectory()) return false;
  try {
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (dirHasAnyTrackedFile(projectRoot, path.join(absDir, entry.name))) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function inspectSkillDirHealth(
  projectRoot: string,
  absBaseDir: string,
  bundledSkills: SkillDocument[],
  localOnly: boolean
): SkillDirHealth {
  const missing: string[] = [];
  const drifted: string[] = [];
  const orphaned: string[] = [];
  const bundledIds = new Set(bundledSkills.map((s) => s.id));

  for (const skill of bundledSkills) {
    const skillDir = path.join(absBaseDir, skill.id);
    const skillMdPath = path.join(skillDir, 'SKILL.md');
    const skillMdRel = toPosixPath(path.relative(projectRoot, skillMdPath));
    const skillMdTrackedSkip = localOnly && isGitTrackedFile(projectRoot, skillMdRel);

    if (!fs.existsSync(skillMdPath)) {
      if (!skillMdTrackedSkip) missing.push(skill.id);
      continue;
    }

    let isDrifted = false;
    try {
      if (!skillMdTrackedSkip) {
        const installedMd = fs.readFileSync(skillMdPath, 'utf8');
        if (sha256Normalized(installedMd) !== sha256Normalized(skill.content)) {
          isDrifted = true;
        }
      }
      if (!isDrifted) {
        for (const ref of skill.references) {
          const refPath = path.join(skillDir, ...ref.relPath.split('/'));
          const refRel = toPosixPath(path.relative(projectRoot, refPath));
          if (localOnly && isGitTrackedFile(projectRoot, refRel)) continue;
          if (!fs.existsSync(refPath)) {
            isDrifted = true;
            break;
          }
          const installedRef = fs.readFileSync(refPath, 'utf8');
          if (sha256Normalized(installedRef) !== sha256Normalized(ref.content)) {
            isDrifted = true;
            break;
          }
        }
      }
    } catch {
      isDrifted = true;
    }

    if (isDrifted) {
      drifted.push(skill.id);
    }
  }

  if (fs.existsSync(absBaseDir)) {
    try {
      for (const entry of fs.readdirSync(absBaseDir, { withFileTypes: true })) {
        if (
          (entry.isDirectory() || entry.isSymbolicLink()) &&
          entry.name.startsWith('specrule-') &&
          !bundledIds.has(entry.name)
        ) {
          const absOrphan = path.join(absBaseDir, entry.name);
          if (localOnly && dirHasAnyTrackedFile(projectRoot, absOrphan)) continue;
          orphaned.push(entry.name);
        }
      }
    } catch {
      // Ignore unreadable directory
    }
  }

  return { missing, drifted, orphaned: orphaned.sort() };
}

export function formatSkillHealthProblems(health: SkillDirHealth): string[] {
  const parts: string[] = [];
  if (health.missing.length > 0) {
    parts.push(`missing ${health.missing.length}: ${health.missing.join(', ')}`);
  }
  if (health.drifted.length > 0) {
    parts.push(`drifted ${health.drifted.length}: ${health.drifted.join(', ')}`);
  }
  if (health.orphaned.length > 0) {
    parts.push(`orphaned ${health.orphaned.length}: ${health.orphaned.join(', ')}`);
  }
  return parts;
}

function claudeHookListContains(list: unknown, marker: string): boolean {
  if (!Array.isArray(list)) return false;
  return list.some((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const inner = (entry as Record<string, unknown>).hooks;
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

export function inspectClaudeHooksAndSettings(
  projectRoot: string,
  guardMode: 'off' | 'warn' | 'block',
  localOnly: boolean
): string[] {
  const issues: string[] = [];
  const bundledHooksDir = getBundledHooksDir();
  const enableGuard = guardMode !== 'off';

  const requiredHooks: Array<{ rel: string; src: string }> = [
    {
      rel: '.claude/hooks/specrule-session-start.mjs',
      src: path.join(bundledHooksDir, 'session-start.mjs')
    }
  ];
  if (enableGuard) {
    requiredHooks.push({
      rel: '.claude/hooks/specrule-pre-tool-guard.mjs',
      src: path.join(bundledHooksDir, 'pre-tool-guard.mjs')
    });
  }

  for (const hp of requiredHooks) {
    if (localOnly && isGitTrackedFile(projectRoot, hp.rel)) continue;
    const absHook = path.join(projectRoot, ...hp.rel.split('/'));
    if (!fs.existsSync(absHook)) {
      issues.push(`${hp.rel} (missing)`);
    } else if (fs.existsSync(hp.src)) {
      try {
        const actualHash = sha256Normalized(fs.readFileSync(absHook, 'utf8'));
        const expectedHash = sha256Normalized(fs.readFileSync(hp.src, 'utf8'));
        if (actualHash !== expectedHash) {
          issues.push(`${hp.rel} (drifted)`);
        }
      } catch {
        issues.push(`${hp.rel} (unreadable)`);
      }
    }
  }

  if (!enableGuard) {
    const guardRel = '.claude/hooks/specrule-pre-tool-guard.mjs';
    if (!(localOnly && isGitTrackedFile(projectRoot, guardRel))) {
      const absGuard = path.join(projectRoot, ...guardRel.split('/'));
      if (fs.existsSync(absGuard)) {
        issues.push(`${guardRel} (residual while guardMode=off)`);
      }
    }
  }

  const settingsRel = localOnly ? '.claude/settings.local.json' : '.claude/settings.json';
  if (!(localOnly && isGitTrackedFile(projectRoot, settingsRel))) {
    const settingsPath = path.join(projectRoot, ...settingsRel.split('/'));
    if (!fs.existsSync(settingsPath)) {
      issues.push(`${settingsRel} (missing hook registration)`);
    } else {
      try {
        const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
        const hooksObj =
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed) &&
          typeof parsed.hooks === 'object' &&
          parsed.hooks !== null
            ? (parsed.hooks as Record<string, unknown>)
            : {};
        if (!claudeHookListContains(hooksObj.SessionStart, 'specrule-session-start.mjs')) {
          issues.push(`${settingsRel} (missing SessionStart hook)`);
        }
        const hasGuardReg = claudeHookListContains(hooksObj.PreToolUse, 'specrule-pre-tool-guard.mjs');
        if (enableGuard && !hasGuardReg) {
          issues.push(`${settingsRel} (missing PreToolUse hook)`);
        } else if (!enableGuard && hasGuardReg) {
          issues.push(`${settingsRel} (residual PreToolUse hook while guardMode=off)`);
        }
      } catch {
        issues.push(`${settingsRel} (invalid JSON)`);
      }
    }
  }

  return issues;
}
