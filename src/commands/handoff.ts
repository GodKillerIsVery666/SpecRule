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
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runHandoffCommand(
  changeId?: string,
  options: HandoffCommandOptions = {}
): void {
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
    console.log(
      `${ansi.green(
        isZh
          ? '✔ 已写入只读交接摘要（零仓库污染）'
          : '✔ Saved handoff summary'
      )}: ${savedPath}`
    );
    return;
  }

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  process.stdout.write(markdown);
}
