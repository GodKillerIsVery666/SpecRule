import fs from 'node:fs';
import path from 'node:path';
import { SpecRuleError } from './errors.js';

export function isContainedInRealDir(targetAbs: string, rootReal: string): boolean {
  const normRoot = path.resolve(rootReal);
  const normTarget = path.resolve(targetAbs);
  const cmpRoot =
    process.platform === 'win32' || process.platform === 'darwin' ? normRoot.toLowerCase() : normRoot;
  const cmpTarget =
    process.platform === 'win32' || process.platform === 'darwin'
      ? normTarget.toLowerCase()
      : normTarget;
  return (
    cmpTarget === cmpRoot ||
    cmpTarget.startsWith(cmpRoot.endsWith(path.sep) ? cmpRoot : cmpRoot + path.sep)
  );
}

export function inspectHookFileNoFollow(filePath: string): { exists: boolean } {
  try {
    const lst = fs.lstatSync(filePath);
    if (lst.isSymbolicLink() || !lst.isFile()) {
      throw new SpecRuleError(
        'INVALID_ARGUMENT',
        `Refusing to modify symlink or non-file Git hook: ${filePath}`
      );
    }
    return { exists: true };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { exists: false };
    }
    throw err;
  }
}

export function resolveVerifiedHuskyPreCommitPath(
  repoTopLevel: string,
  customHooksPath: string | null
): string {
  const repoReal = fs.realpathSync.native(path.resolve(repoTopLevel));
  const huskyDir = path.join(repoTopLevel, '.husky');
  let huskyLst: fs.Stats;
  try {
    huskyLst = fs.lstatSync(huskyDir);
  } catch {
    throw new SpecRuleError(
      'INVALID_ARGUMENT',
      'Cannot use --husky: `.husky/` directory does not exist in repository root.'
    );
  }
  if (huskyLst.isSymbolicLink() || !huskyLst.isDirectory()) {
    throw new SpecRuleError(
      'INVALID_ARGUMENT',
      'Refusing --husky: `.husky` must be a real non-symlink directory inside the repository.'
    );
  }
  const huskyReal = fs.realpathSync.native(huskyDir);
  if (!isContainedInRealDir(huskyReal, repoReal)) {
    throw new SpecRuleError(
      'INVALID_ARGUMENT',
      'Refusing --husky: `.husky` resolves outside the repository boundary.'
    );
  }
  if (customHooksPath) {
    const resolvedCustom = path.resolve(repoTopLevel, customHooksPath);
    try {
      if (fs.lstatSync(resolvedCustom).isSymbolicLink()) {
        throw new SpecRuleError(
          'INVALID_ARGUMENT',
          `Refusing --husky: core.hooksPath="${customHooksPath}" is a symbolic link.`
        );
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
    let customReal = resolvedCustom;
    try {
      customReal = fs.realpathSync.native(resolvedCustom);
    } catch {
      // Allow uninitialized `.husky/_` subdirectory inside verified `.husky`
    }
    if (!isContainedInRealDir(customReal, huskyReal)) {
      throw new SpecRuleError(
        'INVALID_ARGUMENT',
        `Refusing --husky: core.hooksPath="${customHooksPath}" does not point inside repository .husky/.`
      );
    }
  }
  const preCommitPath = path.join(huskyDir, 'pre-commit');
  const hookCheck = inspectHookFileNoFollow(preCommitPath);
  if (hookCheck.exists) {
    const realHook = fs.realpathSync.native(preCommitPath);
    if (!isContainedInRealDir(realHook, huskyReal)) {
      throw new SpecRuleError(
        'INVALID_ARGUMENT',
        `Refusing --husky: hook path escapes .husky directory: ${preCommitPath}`
      );
    }
  }
  return preCommitPath;
}

export function inspectHuskyDispatcher(
  repoTopLevel: string,
  customHooksPath: string | null
): { active: boolean; dispatcherPath: string | null; reason: string } {
  if (!customHooksPath) {
    return {
      active: false,
      dispatcherPath: null,
      reason: 'Git core.hooksPath is not configured for Husky (Git ignores .husky/pre-commit)'
    };
  }
  const huskyReal = fs.realpathSync.native(path.join(repoTopLevel, '.husky'));
  const hooksDirAbs = path.resolve(repoTopLevel, customHooksPath);
  const dispatcherPath = path.join(hooksDirAbs, 'pre-commit');
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(dispatcherPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return {
        active: false,
        dispatcherPath,
        reason: `Husky dispatcher "${path.join(customHooksPath, 'pre-commit')}" is missing`
      };
    }
    return {
      active: false,
      dispatcherPath,
      reason: `Cannot inspect Husky dispatcher "${dispatcherPath}"`
    };
  }
  if (lst.isSymbolicLink() || !lst.isFile()) {
    return {
      active: false,
      dispatcherPath,
      reason: `Husky dispatcher "${dispatcherPath}" is a symlink or non-file`
    };
  }
  try {
    const realDisp = fs.realpathSync.native(dispatcherPath);
    if (!isContainedInRealDir(realDisp, huskyReal)) {
      return {
        active: false,
        dispatcherPath,
        reason: `Husky dispatcher "${dispatcherPath}" resolves outside .husky/`
      };
    }
  } catch {
    return {
      active: false,
      dispatcherPath,
      reason: `Cannot resolve Husky dispatcher "${dispatcherPath}"`
    };
  }
  if (process.platform !== 'win32' && (lst.mode & 0o111) === 0) {
    return {
      active: false,
      dispatcherPath,
      reason: `Husky dispatcher "${path.join(customHooksPath, 'pre-commit')}" is not executable (chmod +x required)`
    };
  }
  const huskyPreCommitReal = (() => {
    try {
      return fs.realpathSync.native(path.join(repoTopLevel, '.husky', 'pre-commit'));
    } catch {
      return null;
    }
  })();
  const dispReal = fs.realpathSync.native(dispatcherPath);
  if (!huskyPreCommitReal || !isContainedInRealDir(dispReal, huskyPreCommitReal)) {
    const dispBody = fs.readFileSync(dispatcherPath, 'utf8').trim();
    const nonCommentLines = dispBody
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const dispatches =
      nonCommentLines.length > 0 &&
      !/^exit\s+0\b/.test(nonCommentLines[0]!) &&
      nonCommentLines.some((l) => /\.\.\/|\/h\b|\bhusky\b|pre-commit/i.test(l));
    if (!dispatches) {
      return {
        active: false,
        dispatcherPath,
        reason: `Husky dispatcher "${path.join(customHooksPath, 'pre-commit')}" is empty or does not invoke Husky hooks`
      };
    }
  }
  return { active: true, dispatcherPath, reason: '' };
}
