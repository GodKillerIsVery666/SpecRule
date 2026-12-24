import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig, ToolAdapterDefinition } from '../../types.js';
import { SpecRuleError } from '../../core/errors.js';
import { toPosixPath } from '../../core/paths.js';
import { renderManagedInstructionBody } from '../../core/protocol.js';
import {
  isUnmodifiedManagedFile,
  type ManagedSkillBaseline
} from './skill-baseline.js';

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

export function resolveGitExcludeBoundaryRoot(projectRoot: string, excludePath: string): string {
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

export function removeTreePreservingTracked(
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

export function renderRuleFileContent(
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

export function stripWinLongPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

export function isRealPathStrictlyInsideRoot(rootReal: string, targetReal: string): boolean {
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
export function assertSafeInstallPath(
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

export function safeMkdirSync(projectRoot: string, absDir: string): void {
  assertSafeInstallPath(projectRoot, absDir);
  fs.mkdirSync(absDir, { recursive: true });
  assertSafeInstallPath(projectRoot, absDir);
}

export function safeWriteFileSync(projectRoot: string, absFile: string, content: string): void {
  assertSafeInstallPath(projectRoot, absFile);
  safeMkdirSync(projectRoot, path.dirname(absFile));
  assertSafeInstallPath(projectRoot, absFile);
  fs.writeFileSync(absFile, content, 'utf8');
}

export function safeCopyFileSync(projectRoot: string, src: string, absDest: string): void {
  assertSafeInstallPath(projectRoot, absDest);
  safeMkdirSync(projectRoot, path.dirname(absDest));
  assertSafeInstallPath(projectRoot, absDest);
  fs.copyFileSync(src, absDest);
}

export interface PruneReferencesOptions {
  localOnly?: boolean;
  dryRun?: boolean;
  protectUserEdits?: boolean;
  baseline?: ManagedSkillBaseline;
  prunedPaths?: string[];
  skippedModifiedFiles?: string[];
  warnings?: string[];
}

export function pruneStaleReferences(
  projectRoot: string,
  destSkillDir: string,
  expectedRelPaths: Set<string>,
  localOnlyOrOptions: boolean | PruneReferencesOptions = false
): void {
  const opts: PruneReferencesOptions =
    typeof localOnlyOrOptions === 'boolean'
      ? { localOnly: localOnlyOrOptions }
      : localOnlyOrOptions;
  const localOnly = Boolean(opts.localOnly);
  const dryRun = Boolean(opts.dryRun);
  const protectUserEdits = Boolean(opts.protectUserEdits);
  const refsRoot = path.join(destSkillDir, 'references');
  if (!fs.existsSync(refsRoot)) return;
  assertSafeInstallPath(projectRoot, refsRoot);
  const expectedMatchSet = new Set<string>(
    Array.from(expectedRelPaths, (p) => (process.platform === 'win32' ? p.toLowerCase() : p))
  );
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        assertSafeInstallPath(projectRoot, abs);
        walk(abs);
        if (!dryRun) removeDirIfEmpty(abs);
      } else if (entry.isFile()) {
        const relPosix = toPosixPath(path.relative(destSkillDir, abs));
        const cmpRel = process.platform === 'win32' ? relPosix.toLowerCase() : relPosix;
        if (!expectedMatchSet.has(cmpRel)) {
          const projRel = toPosixPath(path.relative(projectRoot, abs));
          if (localOnly && isGitTrackedFile(projectRoot, projRel)) {
            continue;
          }
          assertSafeInstallPath(projectRoot, abs);
          if (
            protectUserEdits &&
            (!opts.baseline || !isUnmodifiedManagedFile(abs, projRel, opts.baseline))
          ) {
            opts.skippedModifiedFiles?.push(projRel);
            opts.warnings?.push(
              `Preserved custom/modified skill reference "${projRel}" (pass --force to prune).`
            );
            continue;
          }
          if (!dryRun) {
            fs.rmSync(abs, { force: true });
          }
          opts.prunedPaths?.push(projRel);
        }
      }
    }
  };
  walk(refsRoot);
  if (!dryRun) removeDirIfEmpty(refsRoot);
}

export function removeDirIfEmpty(dirPath: string): void {
  if (!fs.existsSync(dirPath)) return;
  try {
    if (fs.readdirSync(dirPath).length === 0) {
      fs.rmdirSync(dirPath);
    }
  } catch {
    // Ignore cleanup errors
  }
}
