import path from 'node:path';
import { ansi } from '../core/ansi.js';
import { abandonChange } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { isSpecRuleError } from '../core/errors.js';
import { toPosixPath, resolveCommandProjectRoot } from '../core/paths.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface AbandonCommandOptions {
  reason?: string;
  force?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runAbandonCommand(
  changeId: string,
  options: AbandonCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  try {
    const res = abandonChange(
      projectRoot,
      changeId,
      options.reason ?? 'Abandoned stale or superseded change',
      { force: Boolean(options.force) }
    );
    const rel = toPosixPath(path.relative(projectRoot, res.abandonedDir));
    if (options.json) {
      console.log(JSON.stringify({ ...res, abandonedDir: rel }, null, 2));
      return;
    }
    console.log(ansi.yellow(`✔ Abandoned change "${changeId}" -> ${rel}`));
    if (res.cleanedWorktrees && res.cleanedWorktrees.length > 0) {
      console.log(
        `  Cleaned worktrees (${res.cleanedWorktrees.length}): ${res.cleanedWorktrees.map((w) => w.branch ?? w.worktreePath ?? '(unknown)').join(', ')}`
      );
    }
    console.log(`  Reason: ${res.reason}\n`);
  } catch (err) {
    const code = isSpecRuleError(err) ? err.code : 'ABANDON_FAILED';
    const msg = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.log(JSON.stringify({ error: { code, message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
  }
}
