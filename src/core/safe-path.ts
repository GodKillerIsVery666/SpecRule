import fs from 'node:fs';
import path from 'node:path';
import { SpecRuleError } from './errors.js';
import { toPosixPath } from './paths.js';

function stripWinLongPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

export function isRealPathStrictlyInsideRoot(rootReal: string, targetReal: string): boolean {
  const normRoot = stripWinLongPrefix(path.resolve(rootReal));
  const normTarget = stripWinLongPrefix(path.resolve(targetReal));
  const fold = process.platform === 'win32' || process.platform === 'darwin';
  const cmpRoot = fold ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = fold ? normTarget.toLowerCase() : normTarget;
  return cmpTarget === cmpRoot || cmpTarget.startsWith(cmpRoot + path.sep);
}

/**
 * Hard containment & no-symlink/junction guard for ALL SpecRule managed writes, copies,
 * directory creations, and deletions inside `projectRoot`. Walks every path segment from
 * `projectRoot` down to `absTarget` via `lstatSync` and validates `realpathSync.native`
 * remains strictly inside `projectRoot`.
 */
export function assertSafeProjectPath(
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
      `ADAPTER_SYMLINK_ESCAPE: Refusing operation outside project root ("${rel || absTarget}").`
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
        `ADAPTER_SYMLINK_ESCAPE: Unable to verify path safety at "${toPosixPath(path.relative(rootAbs, cur))}".`
      );
    }
    const isLeaf = i === parts.length - 1;
    if (lst.isSymbolicLink()) {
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
        `ADAPTER_SYMLINK_ESCAPE: Refusing write/traversal through symlink or junction "${toPosixPath(path.relative(rootAbs, cur))}".`
      );
    }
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
