import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { SpecRuleError } from './errors.js';

export const GIT_GUARD_START = '# >>> SPECRULE-L1-GIT-GUARD:START >>>';
export const GIT_GUARD_END = '# <<< SPECRULE-L1-GIT-GUARD:END <<<';

export type GitGuardInstallStatus =
  | 'installed'
  | 'updated'
  | 'skipped-custom-hooks-path'
  | 'skipped-non-shell-hook'
  | 'not-a-git-repo';

export interface GitGuardResult {
  action: 'install' | 'uninstall' | 'status';
  status: GitGuardInstallStatus | 'uninstalled' | 'not-installed' | 'active';
  installed: boolean;
  hookPath: string | null;
  customHooksPath: string | null;
  hasHusky: boolean;
  message: string;
  manualSnippet?: string;
}

const POSIX_SHEBANG_RE = /^#!\s*(?:\/usr\/bin\/env\s+(?:-S\s+)?(?:sh|bash|dash|ash|zsh)|\/(?:usr\/)?bin\/(?:sh|bash|dash|ash|zsh))\b/;

const MANAGED_GUARD_BLOCK = [
  GIT_GUARD_START,
  '# SpecRule L1 cross-host pre-commit guard (blocks .probes/, conflicting plan dirs, and read-only .stores/)',
  'sr_staged=$(git -c core.quotepath=false diff --cached --name-only --diff-filter=ACMRT 2>/dev/null || true)',
  'if [ -n "$sr_staged" ]; then',
  '  sr_bad=$(printf "%s\\n" "$sr_staged" | LC_ALL=C grep -Ei "(^|/)specrule/changes/[^/]+/\\.probes(/|$)|^[^A-Za-z0-9_./@-]?\\.probes/|(^|/)(docs/plans|docs/superplans|openspec/changes)(/|$)|(^|/)specrule/(\\.stores(/|$)|stores\\.lock$)" || true)',
  '  if [ -n "$sr_bad" ]; then',
  '    printf "\\n[SpecRule L1 Git Guard] Commit blocked — forbidden staged path(s):\\n%s\\n" "$sr_bad" >&2',
  '    printf "Unstage temporary .probes/ (root or change probe dir), conflicting docs/plans/ or openspec/changes/, or read-only specrule/.stores/ files.\\n" >&2',
  '    exit 1',
  '  fi',
  'fi',
  GIT_GUARD_END
].join('\n');

const MANUAL_HUSKY_SNIPPET = [
  'sr_bad=$(git -c core.quotepath=false diff --cached --name-only --diff-filter=ACMRT | LC_ALL=C grep -Ei "(^|/)specrule/changes/[^/]+/\\.probes(/|$)|^[^A-Za-z0-9_./@-]?\\.probes/|(^|/)(docs/plans|docs/superplans|openspec/changes)(/|$)|(^|/)specrule/(\\.stores(/|$)|stores\\.lock$)" || true)',
  '[ -z "$sr_bad" ] || { printf "[SpecRule L1 Git Guard] Blocked:\\n%s\\n" "$sr_bad" >&2; exit 1; }'
].join('\n');

function resolveGitHooksContext(projectRoot: string): {
  isGit: boolean;
  hookPath: string | null;
  customHooksPath: string | null;
  hasHusky: boolean;
} {
  let commonDirRaw = '';
  try {
    commonDirRaw = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    return { isGit: false, hookPath: null, customHooksPath: null, hasHusky: false };
  }
  const commonDirAbs = path.resolve(projectRoot, commonDirRaw);

  let customHooksPath: string | null = null;
  try {
    const configured = execFileSync('git', ['config', '--get', 'core.hooksPath'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (configured) customHooksPath = configured;
  } catch {
    // Not configured (standard .git/hooks)
  }

  let repoTopLevel = projectRoot;
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (top) repoTopLevel = path.resolve(top);
  } catch {
    // Bare repo or worktree fallback
  }

  const huskyDir = path.join(repoTopLevel, '.husky');
  const hasHusky = fs.existsSync(huskyDir);
  const hookPath = path.join(commonDirAbs, 'hooks', 'pre-commit');
  return { isGit: true, hookPath, customHooksPath, hasHusky };
}

function hasManagedBlock(content: string): boolean {
  const s = content.indexOf(GIT_GUARD_START);
  const e = s === -1 ? -1 : content.indexOf(GIT_GUARD_END, s + GIT_GUARD_START.length);
  return s !== -1 && e !== -1 && e > s;
}

function replaceManagedBlock(content: string, replacement: string): string {
  const s = content.indexOf(GIT_GUARD_START);
  const e = s === -1 ? -1 : content.indexOf(GIT_GUARD_END, s + GIT_GUARD_START.length);
  if (s === -1 || e === -1 || e <= s) return content;
  const endIdx = e + GIT_GUARD_END.length;
  const before = content.slice(0, s);
  const after = content.slice(endIdx);
  if (!replacement) {
    // Cleanly remove the block and a single surrounding newline if present
    const cleanedAfter = after.startsWith('\r\n')
      ? after.slice(2)
      : after.startsWith('\n')
        ? after.slice(1)
        : after;
    return `${before}${cleanedAfter}`;
  }
  return `${before}${replacement}${after}`;
}

function assertNotSymlink(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const lst = fs.lstatSync(filePath);
  if (lst.isSymbolicLink() || !lst.isFile()) {
    throw new SpecRuleError(
      'INVALID_ARGUMENT',
      `Refusing to modify symlink or non-file Git hook: ${filePath}`
    );
  }
}

export function getGitGuardStatus(projectRoot: string): GitGuardResult {
  const ctx = resolveGitHooksContext(projectRoot);
  if (!ctx.isGit || !ctx.hookPath) {
    return {
      action: 'status',
      status: 'not-a-git-repo',
      installed: false,
      hookPath: null,
      customHooksPath: null,
      hasHusky: false,
      message: 'Not a Git repository.'
    };
  }
  if (ctx.customHooksPath || ctx.hasHusky) {
    return {
      action: 'status',
      status: 'skipped-custom-hooks-path',
      installed: false,
      hookPath: ctx.hookPath,
      customHooksPath: ctx.customHooksPath,
      hasHusky: ctx.hasHusky,
      message: `Custom Git hooks manager detected (${ctx.customHooksPath ?? '.husky'}); SpecRule L1 guard is not auto-installed to avoid clobbering existing hooks.`,
      manualSnippet: MANUAL_HUSKY_SNIPPET
    };
  }
  let installed = false;
  if (fs.existsSync(ctx.hookPath)) {
    try {
      const lst = fs.lstatSync(ctx.hookPath);
      if (!lst.isSymbolicLink() && lst.isFile()) {
        installed = hasManagedBlock(fs.readFileSync(ctx.hookPath, 'utf8'));
      }
    } catch {}
  }
  return {
    action: 'status',
    status: installed ? 'active' : 'not-installed',
    installed,
    hookPath: ctx.hookPath,
    customHooksPath: null,
    hasHusky: false,
    message: installed
      ? `SpecRule L1 pre-commit guard is active at ${ctx.hookPath}.`
      : 'SpecRule L1 pre-commit guard is not installed (run `specrule git-guard install` to enable).'
  };
}

export function installGitGuard(projectRoot: string): GitGuardResult {
  const ctx = resolveGitHooksContext(projectRoot);
  if (!ctx.isGit || !ctx.hookPath) {
    return {
      action: 'install',
      status: 'not-a-git-repo',
      installed: false,
      hookPath: null,
      customHooksPath: null,
      hasHusky: false,
      message: 'Cannot install L1 git-guard: not inside a Git repository.'
    };
  }
  if (ctx.customHooksPath || ctx.hasHusky) {
    return {
      action: 'install',
      status: 'skipped-custom-hooks-path',
      installed: false,
      hookPath: ctx.hookPath,
      customHooksPath: ctx.customHooksPath,
      hasHusky: ctx.hasHusky,
      message: `Skipped installing L1 git-guard: detected ${ctx.customHooksPath ? `core.hooksPath="${ctx.customHooksPath}"` : '.husky/pre-commit'}. Add the snippet manually to avoid clobbering your hook manager.`,
      manualSnippet: MANUAL_HUSKY_SNIPPET
    };
  }

  fs.mkdirSync(path.dirname(ctx.hookPath), { recursive: true });
  assertNotSymlink(ctx.hookPath);

  if (!fs.existsSync(ctx.hookPath)) {
    const body = `#!/bin/sh\n${MANAGED_GUARD_BLOCK}\n`;
    fs.writeFileSync(ctx.hookPath, body, { encoding: 'utf8', mode: 0o755 });
    try {
      fs.chmodSync(ctx.hookPath, 0o755);
    } catch {}
    return {
      action: 'install',
      status: 'installed',
      installed: true,
      hookPath: ctx.hookPath,
      customHooksPath: null,
      hasHusky: false,
      message: `Installed SpecRule L1 pre-commit guard at ${ctx.hookPath}.`
    };
  }

  const existing = fs.readFileSync(ctx.hookPath, 'utf8');
  if (hasManagedBlock(existing)) {
    const updated = replaceManagedBlock(existing, MANAGED_GUARD_BLOCK);
    fs.writeFileSync(ctx.hookPath, updated, { encoding: 'utf8', mode: 0o755 });
    try {
      fs.chmodSync(ctx.hookPath, 0o755);
    } catch {}
    return {
      action: 'install',
      status: 'updated',
      installed: true,
      hookPath: ctx.hookPath,
      customHooksPath: null,
      hasHusky: false,
      message: `Updated SpecRule L1 pre-commit guard at ${ctx.hookPath}.`
    };
  }

  const hasBom = existing.startsWith('\uFEFF');
  const strippedBom = hasBom ? existing.slice(1) : existing;
  const firstLine = strippedBom.replace(/\r\n/g, '\n').split('\n')[0] ?? '';
  const hasNonEmptyContent = strippedBom.trim().length > 0;
  if (hasNonEmptyContent && (hasBom || !firstLine.startsWith('#!') || !POSIX_SHEBANG_RE.test(firstLine))) {
    return {
      action: 'install',
      status: 'skipped-non-shell-hook',
      installed: false,
      hookPath: ctx.hookPath,
      customHooksPath: null,
      hasHusky: false,
      message: `Skipped installing L1 git-guard: existing pre-commit uses non-POSIX/BOM or missing shebang ("${firstLine.trim()}").`,
      manualSnippet: MANUAL_HUSKY_SNIPPET
    };
  }

  let nextContent: string;
  if (!hasNonEmptyContent) {
    nextContent = `#!/bin/sh\n${MANAGED_GUARD_BLOCK}\n`;
  } else {
    const eol = existing.includes('\r\n') ? '\r\n' : '\n';
    const nl = existing.indexOf('\n');
    if (nl === -1) {
      nextContent = `${existing}${eol}${MANAGED_GUARD_BLOCK}${eol}`;
    } else {
      const shebangWithEol = existing.slice(0, nl + 1);
      const rest = existing.slice(nl + 1);
      nextContent = `${shebangWithEol}${MANAGED_GUARD_BLOCK}${eol}${rest}`;
    }
  }

  fs.writeFileSync(ctx.hookPath, nextContent, { encoding: 'utf8', mode: 0o755 });
  try {
    fs.chmodSync(ctx.hookPath, 0o755);
  } catch {}

  return {
    action: 'install',
    status: 'installed',
    installed: true,
    hookPath: ctx.hookPath,
    customHooksPath: null,
    hasHusky: false,
    message: `Installed SpecRule L1 pre-commit guard non-destructively into ${ctx.hookPath}.`
  };
}

export function uninstallGitGuard(projectRoot: string): GitGuardResult {
  const ctx = resolveGitHooksContext(projectRoot);
  if (!ctx.isGit || !ctx.hookPath) {
    return {
      action: 'uninstall',
      status: 'not-a-git-repo',
      installed: false,
      hookPath: null,
      customHooksPath: null,
      hasHusky: false,
      message: 'Not a Git repository.'
    };
  }
  if (!fs.existsSync(ctx.hookPath)) {
    return {
      action: 'uninstall',
      status: 'not-installed',
      installed: false,
      hookPath: ctx.hookPath,
      customHooksPath: ctx.customHooksPath,
      hasHusky: ctx.hasHusky,
      message: 'SpecRule L1 pre-commit guard is not installed.'
    };
  }

  assertNotSymlink(ctx.hookPath);
  const existing = fs.readFileSync(ctx.hookPath, 'utf8');
  if (!hasManagedBlock(existing)) {
    return {
      action: 'uninstall',
      status: 'not-installed',
      installed: false,
      hookPath: ctx.hookPath,
      customHooksPath: ctx.customHooksPath,
      hasHusky: ctx.hasHusky,
      message: 'No SpecRule L1 managed block found in pre-commit hook.'
    };
  }

  const remaining = replaceManagedBlock(existing, '');
  const meaningfulLines = remaining
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !POSIX_SHEBANG_RE.test(l));

  if (meaningfulLines.length === 0) {
    fs.unlinkSync(ctx.hookPath);
  } else {
    fs.writeFileSync(ctx.hookPath, remaining, { encoding: 'utf8', mode: 0o755 });
  }

  return {
    action: 'uninstall',
    status: 'uninstalled',
    installed: false,
    hookPath: ctx.hookPath,
    customHooksPath: ctx.customHooksPath,
    hasHusky: ctx.hasHusky,
    message: `Removed SpecRule L1 pre-commit guard cleanly from ${ctx.hookPath}.`
  };
}
