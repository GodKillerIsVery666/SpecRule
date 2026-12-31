import { ansi } from '../core/ansi.js';
import { loadConfig } from '../core/config.js';
import { resolveCommandProjectRoot } from '../core/paths.js';
import {
  buildHandoffSummary,
  renderHandoffMarkdown,
  writeHandoffFileSafely
} from '../core/handoff.js';
import { resolveLanguage } from '../i18n/index.js';

export interface HandoffCommandOptions {
  temp?: boolean;
  out?: string;
  plain?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runHandoffCommand(
  changeId?: string,
  options: HandoffCommandOptions = {}
): void {
  if (options.plain && options.json) {
    const msg =
      '✖ [HANDOFF_CONFLICTING_FLAGS] Cannot combine --plain and --json on `specrule handoff`.';
    console.error(options.plain ? msg : ansi.red(msg));
    process.exitCode = 1;
    return;
  }
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);
  const isZh = lang === 'zh-CN';

  const summary = buildHandoffSummary(projectRoot, changeId, lang);
  const markdown = renderHandoffMarkdown(summary, lang);

  if (options.temp || options.out) {
    const savedPath = writeHandoffFileSafely(projectRoot, markdown, {
      temp: Boolean(options.temp),
      out: options.out,
      changeId: summary.changeId
    });
    if (options.json) {
      console.log(JSON.stringify({ ...summary, savedPath }, null, 2));
      return;
    }
    const savedLabel = isZh
      ? '✔ 已写入只读交接摘要（零仓库污染）'
      : '✔ Saved handoff summary';
    console.log(`${options.plain ? savedLabel : ansi.green(savedLabel)}: ${savedPath}`);
    return;
  }

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  process.stdout.write(markdown);
}
