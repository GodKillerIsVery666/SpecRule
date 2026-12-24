import { ansi } from '../core/ansi.js';
import { loadConfig } from '../core/config.js';
import { SpecRuleError } from '../core/errors.js';
import { getGitGuardStatus, installGitGuard, uninstallGitGuard } from '../core/git-guard.js';
import { resolveCommandProjectRoot } from '../core/paths.js';
import { resolveLanguage } from '../i18n/index.js';

export interface GitGuardCommandOptions {
  husky?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runGitGuardCommand(
  action: string,
  options: GitGuardCommandOptions = {}
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);
  const isZh = lang === 'zh-CN';

  const normalized = (action || 'status').trim().toLowerCase();
  if (normalized !== 'install' && normalized !== 'uninstall' && normalized !== 'status') {
    throw new SpecRuleError(
      'INVALID_ARGUMENT',
      `Unknown git-guard action "${action}". Expected: install | uninstall | status.`
    );
  }

  const result =
    normalized === 'install'
      ? installGitGuard(projectRoot, { husky: Boolean(options.husky) })
      : normalized === 'uninstall'
        ? uninstallGitGuard(projectRoot, { husky: Boolean(options.husky) })
        : getGitGuardStatus(projectRoot);

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const icon =
    result.status === 'installed' || result.status === 'updated' || result.status === 'active'
      ? ansi.green('✔')
      : result.status === 'uninstalled' || result.status === 'not-installed'
        ? ansi.cyan('ℹ')
        : ansi.yellow('!');

  console.log(`${icon} ${result.message}`);
  if (result.manualSnippet) {
    console.log(
      ansi.dim(
        isZh
          ? '\n可手动追加到现有 pre-commit 钩子的最小片段：\n'
          : '\nOptional snippet to append to your existing pre-commit hook:\n'
      ) + result.manualSnippet
    );
  }
}
