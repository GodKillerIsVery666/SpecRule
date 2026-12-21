import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import { validateAll, validateChange } from '../core/validator.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ValidateCommandOptions {
  all?: boolean;
  strict?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runValidateCommand(
  changeId: string | undefined,
  options: ValidateCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const results =
    changeId && !options.all
      ? [validateChange(projectRoot, changeId, { strict: Boolean(options.strict) })]
      : validateAll(projectRoot, { strict: Boolean(options.strict) });

  const allValid = results.every((r) => r.valid);

  if (options.json) {
    console.log(JSON.stringify({ valid: allValid, results }, null, 2));
    if (!allValid) process.exitCode = 1;
    return;
  }

  if (results.length === 0) {
    console.log(ansi.green(`✔ ${t(lang, 'validationPassed')} (no active changes or specs yet)`));
    return;
  }

  for (const res of results) {
    const icon = res.valid ? ansi.green('✔') : ansi.red('✖');
    console.log(`${icon} ${ansi.bold(res.target)}`);
    for (const issue of res.issues) {
      const color = issue.severity === 'error' ? ansi.red : ansi.yellow;
      const loc = issue.file
        ? issue.line
          ? ` (${issue.file}:${issue.line})`
          : ` (${issue.file})`
        : '';
      console.log(`  ${color(`[${issue.severity.toUpperCase()}] ${issue.code}`)}${loc}: ${issue.message}`);
    }
  }

  if (allValid) {
    console.log(ansi.green(`\n✔ ${t(lang, 'validationPassed')}`));
  } else {
    console.error(ansi.red(`\n✖ ${t(lang, 'validationFailed')}`));
    process.exitCode = 1;
  }
}
