import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  LanguageCode,
  SkillDocument,
  SpecRuleConfig,
  ToolAdapterDefinition
} from '../types.js';
import { configExists, loadConfigSafe } from '../core/config.js';
import { SpecRuleError } from '../core/errors.js';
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
  const directGit = path.join(projectRoot, '.git');
  try {
    const lst = fs.lstatSync(directGit);
    if (lst.isSymbolicLink()) {
      throw new SpecRuleError(
        'ADAPTER_SYMLINK_ESCAPE',
        'ADAPTER_SYMLINK_ESCAPE: Refusing to follow symlinked .git directory for info/exclude.'
      );
    }
  } catch (err) {
    if (err instanceof SpecRuleError) throw err;
    // .git may live in a parent repo directory
  }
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
  if (fs.existsSync(directGit) && fs.statSync(directGit).isDirectory()) {
    return path.join(directGit, 'info', 'exclude');
  }
  return null;
}

function resolveGitExcludeBoundaryRoot(projectRoot: string, excludePath: string): string {
  const rootAbs = path.resolve(projectRoot);
  const exclAbs = path.resolve(excludePath);
  const rel = path.relative(rootAbs, exclAbs);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rootAbs;
  }
  // Linked worktree / --separate-git-dir: boundary is the Git common dir containing `info/exclude`
  return path.dirname(path.dirname(exclAbs));
}

export function resolveGitRepoPrefix(projectRoot: string): string {
  try {
    const out = execFileSync('git', ['rev-parse', '--show-prefix'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (!out) return '';
    const posix = toPosixPath(out).replace(/^\/+/, '');
    return posix.endsWith('/') ? posix : `${posix}/`;
  } catch {
    return '';
  }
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

function removeTreePreservingTracked(
  projectRoot: string,
  absTarget: string,
  localOnly: boolean,
  removedPaths: string[]
): void {
  if (!fs.existsSync(absTarget)) return;
  const relTarget = toPosixPath(path.relative(projectRoot, absTarget));
  if (!localOnly || !isGitTrackedFile(projectRoot, relTarget)) {
    fs.rmSync(absTarget, { recursive: true, force: true });
    removedPaths.push(relTarget);
    return;
  }

  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(absTarget);
  } catch {
    return;
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    return;
  }
  for (const entry of fs.readdirSync(absTarget, { withFileTypes: true })) {
    const childAbs = path.join(absTarget, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      removeTreePreservingTracked(projectRoot, childAbs, localOnly, removedPaths);
    } else {
      const childRel = toPosixPath(path.relative(projectRoot, childAbs));
      if (!isGitTrackedFile(projectRoot, childRel)) {
        fs.rmSync(childAbs, { force: true });
        removedPaths.push(childRel);
      }
    }
  }
  removeDirIfEmpty(absTarget);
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

function stripWinLongPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

function isRealPathStrictlyInsideRoot(rootReal: string, targetReal: string): boolean {
  const normRoot = stripWinLongPrefix(path.resolve(rootReal));
  const normTarget = stripWinLongPrefix(path.resolve(targetReal));
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget;
  return cmpTarget === cmpRoot || cmpTarget.startsWith(cmpRoot + path.sep);
}

/**
 * Hard containment & no-symlink/junction guard for ALL adapter installation writes, copies,
 * directory creations, and deletions. Walks every path segment from `projectRoot` down to
 * `absTarget` via `lstatSync` and validates `realpathSync.native` stays inside `projectRoot`.
 */
function assertSafeInstallPath(
  projectRoot: string,
  absTarget: string,
  options: { allowLeafSymlinkInsideRoot?: boolean; allowLeafSymlinkUnlink?: boolean } = {}
): void {
  const rootAbs = path.resolve(projectRoot);
  const targetAbs = path.resolve(absTarget);
  const rel = toPosixPath(path.relative(rootAbs, targetAbs));
  if (!rel || rel === '.' || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) {
    throw new SpecRuleError(
      'ADAPTER_SYMLINK_ESCAPE',
      `ADAPTER_SYMLINK_ESCAPE: Refusing adapter operation outside project root ("${rel || absTarget}").`
    );
  }
  let rootReal = rootAbs;
  try {
    rootReal = fs.realpathSync.native(rootAbs);
  } catch {
    // Keep resolved root
  }

  const parts = rel.split('/').filter(Boolean);
  let cur = rootAbs;
  let deepestExisting = rootAbs;
  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i]!);
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(cur);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        break;
      }
      throw new SpecRuleError(
        'ADAPTER_SYMLINK_ESCAPE',
        `ADAPTER_SYMLINK_ESCAPE: Unable to verify adapter path safety at "${toPosixPath(path.relative(rootAbs, cur))}".`
      );
    }
    const isLeaf = i === parts.length - 1;
    const isLink = lst.isSymbolicLink();
    if (isLink) {
      if (isLeaf && options.allowLeafSymlinkUnlink) {
        return;
      }
      if (isLeaf && options.allowLeafSymlinkInsideRoot) {
        let resolvedLinkTarget: string;
        try {
          resolvedLinkTarget = fs.realpathSync.native(cur);
        } catch {
          const rawTarget = fs.readlinkSync(cur, 'utf8');
          resolvedLinkTarget = path.resolve(path.dirname(cur), rawTarget);
        }
        if (isRealPathStrictlyInsideRoot(rootReal, resolvedLinkTarget)) {
          return;
        }
      }
      throw new SpecRuleError(
        'ADAPTER_SYMLINK_ESCAPE',
        `ADAPTER_SYMLINK_ESCAPE: Refusing adapter write/traversal through symlink or junction "${toPosixPath(path.relative(rootAbs, cur))}".`
      );
    }
    // Defense-in-depth for Windows NTFS Junctions / reparse points: realpath MUST stay inside rootReal
    try {
      const curReal = fs.realpathSync.native(cur);
      if (!isRealPathStrictlyInsideRoot(rootReal, curReal)) {
        throw new SpecRuleError(
          'ADAPTER_SYMLINK_ESCAPE',
          `ADAPTER_SYMLINK_ESCAPE: Path "${toPosixPath(path.relative(rootAbs, cur))}" resolves outside project root.`
        );
      }
    } catch (err) {
      if (err instanceof SpecRuleError) throw err;
      throw new SpecRuleError(
        'ADAPTER_SYMLINK_ESCAPE',
        `ADAPTER_SYMLINK_ESCAPE: Failed to resolve realpath for "${toPosixPath(path.relative(rootAbs, cur))}".`
      );
    }
    deepestExisting = cur;
  }

  try {
    const ancestorReal = fs.realpathSync.native(deepestExisting);
    if (!isRealPathStrictlyInsideRoot(rootReal, ancestorReal)) {
      throw new SpecRuleError(
        'ADAPTER_SYMLINK_ESCAPE',
        `ADAPTER_SYMLINK_ESCAPE: Ancestor of "${rel}" resolves outside project root.`
      );
    }
  } catch (err) {
    if (err instanceof SpecRuleError) throw err;
    throw new SpecRuleError(
      'ADAPTER_SYMLINK_ESCAPE',
      `ADAPTER_SYMLINK_ESCAPE: Failed to verify ancestor containment for "${rel}".`
    );
  }
}

function safeMkdirSync(projectRoot: string, absDir: string): void {
  assertSafeInstallPath(projectRoot, absDir);
  fs.mkdirSync(absDir, { recursive: true });
  assertSafeInstallPath(projectRoot, absDir);
}

function safeWriteFileSync(projectRoot: string, absFile: string, content: string): void {
  assertSafeInstallPath(projectRoot, absFile);
  safeMkdirSync(projectRoot, path.dirname(absFile));
  assertSafeInstallPath(projectRoot, absFile);
  fs.writeFileSync(absFile, content, 'utf8');
}

function safeCopyFileSync(projectRoot: string, src: string, absDest: string): void {
  assertSafeInstallPath(projectRoot, absDest);
  safeMkdirSync(projectRoot, path.dirname(absDest));
  assertSafeInstallPath(projectRoot, absDest);
  fs.copyFileSync(src, absDest);
}

function pruneStaleReferences(
  projectRoot: string,
  destSkillDir: string,
  expectedRelPaths: Set<string>,
  localOnly = false
): void {
  const refsRoot = path.join(destSkillDir, 'references');
  if (!fs.existsSync(refsRoot)) return;
  assertSafeInstallPath(projectRoot, refsRoot);
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        assertSafeInstallPath(projectRoot, abs);
        walk(abs);
        removeDirIfEmpty(abs);
      } else if (entry.isFile()) {
        const relPosix = toPosixPath(path.relative(destSkillDir, abs));
        if (!expectedRelPaths.has(relPosix)) {
          const projRel = toPosixPath(path.relative(projectRoot, abs));
          if (!(localOnly && isGitTrackedFile(projectRoot, projRel))) {
            assertSafeInstallPath(projectRoot, abs);
            fs.rmSync(abs, { force: true });
          }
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

function installAntigravityPluginSupport(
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
      localOnly
    );
    const posixUniversal = toPosixPath(UNIVERSAL_SKILLS_DIR);
    syncedSkillDirs.push(posixUniversal);
    seenSkillDirs.add(posixUniversal);
    localExcludeEntries.push(`${posixUniversal}/specrule-*/`);
  } else if (
    fs.existsSync(canonicalSkillsDir) &&
    hasSafeNoSymlinkPathInsideRoot(projectRoot, canonicalSkillsDir, false)
  ) {
    // Prune orphaned SpecRule skills under .agents/skills when no configured tool needs it
    // (never touches user-owned non-specrule-* skills)
    for (const entry of fs.readdirSync(canonicalSkillsDir, { withFileTypes: true })) {
      if (
        (entry.isDirectory() || entry.isSymbolicLink()) &&
        entry.name.startsWith('specrule-')
      ) {
        const staleDir = path.join(canonicalSkillsDir, entry.name);
        if (hasSafeNoSymlinkPathInsideRoot(projectRoot, staleDir, true)) {
          removeTreePreservingTracked(projectRoot, staleDir, localOnly, prunedPaths);
        }
      }
    }
    removeDirIfEmpty(canonicalSkillsDir);
    removeDirIfEmpty(path.dirname(canonicalSkillsDir));
  }

  // Emit single-source protocol.json consumed directly by zero-dependency hooks
  assertSafeInstallPath(projectRoot, path.join(getSpecRuleRoot(projectRoot), 'protocol.json'));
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
          warnings,
          localOnly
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
function hasSafeNoSymlinkPathInsideRoot(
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
