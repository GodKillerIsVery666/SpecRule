import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import { syncChangeSpecs } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { syncExternalStoresIntoSpecIndex } from '../core/spec-index.js';
import {
  executeSpecSplit,
  generateSpecSplitPlan,
  loadSplitPlanFromFile
} from '../core/spec-split.js';
import { syncSpecStores } from '../core/stores.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface SyncCommandOptions {
  stores?: boolean;
  splitPlan?: string;
  split?: string;
  plan?: string;
  maxLines?: string | number;
  allowOversize?: boolean;
  dryRun?: boolean;
  force?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runSyncCommand(
  changeId: string | undefined,
  options: SyncCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const activeModes: string[] = [];
  if (options.stores) activeModes.push('--stores');
  if (options.splitPlan) activeModes.push('--split-plan');
  if (options.split) activeModes.push('--split');
  if (changeId) activeModes.push('<change-id>');

  if (activeModes.length > 1) {
    console.error(
      ansi.red(
        `✖ [SYNC_MODE_CONFLICT] Mutually exclusive sync modes combined: ${activeModes.join(' + ')}. Use only one mode per invocation.`
      )
    );
    process.exitCode = 1;
    return;
  }

  if (options.plan && !options.split) {
    console.error(
      ansi.red('✖ [SYNC_MODE_CONFLICT] Option `--plan <file>` can only be used together with `--split <capability>`.')
    );
    process.exitCode = 1;
    return;
  }

  if (options.maxLines !== undefined && !options.splitPlan) {
    console.error(
      ansi.red('✖ [SYNC_MODE_CONFLICT] Option `--max-lines` is only valid with `--split-plan <capability>` (set `maxLines` inside the plan JSON for `--split`).')
    );
    process.exitCode = 1;
    return;
  }

  if (options.allowOversize && !options.split) {
    console.error(
      ansi.red('✖ [SYNC_MODE_CONFLICT] Option `--allow-oversize` can only be used together with `--split <capability>`.')
    );
    process.exitCode = 1;
    return;
  }

  if (options.splitPlan) {
    try {
      const parsedMaxLines =
        options.maxLines !== undefined ? Number(options.maxLines) : undefined;
      if (
        parsedMaxLines !== undefined &&
        (!Number.isInteger(parsedMaxLines) || parsedMaxLines < 20)
      ) {
        console.error(ansi.red('✖ [INVALID_ARGUMENT] `--max-lines` must be an integer >= 20.'));
        process.exitCode = 1;
        return;
      }
      const { plan, preview } = generateSpecSplitPlan(projectRoot, options.splitPlan, {
        ...(parsedMaxLines !== undefined ? { maxLines: parsedMaxLines } : {})
      });
      if (options.json) {
        console.log(JSON.stringify(plan, null, 2));
        return;
      }
      console.log(
        ansi.bold(
          lang === 'zh-CN'
            ? `活规范无损拆分草案：${plan.source}（只读预览，未写入磁盘）`
            : `Lossless Living-Spec Split Plan: ${plan.source} (read-only preview, 0 files written)`
        )
      );
      console.log(ansi.dim(`  sourceDigest: ${plan.sourceDigest}`));
      for (const target of preview.targets) {
        console.log(
          `  - ${ansi.cyan(target.capability)}: ${target.requirementCount} req(s), ${target.scenarioCount} scenario(s), ${target.invariantCount} invariant(s), ${target.guardrailCount} guardrail(s), ${target.contractTestCount} contract(s), ~${target.estimatedLines} lines`
        );
      }
      console.log(
        ansi.dim(
          lang === 'zh-CN'
            ? `提示：运行 \`specrule sync --split-plan ${plan.source} --json > split-plan.json\` 保存（或通过 \`--plan -\` 管道传入）；调整时须保留源域 "${plan.source}" 至少 1 条需求并整块保留每个 invariant，再执行 \`specrule sync --split ${plan.source} --plan split-plan.json --dry-run\` 校验。`
            : `Tip: Save via \`specrule sync --split-plan ${plan.source} --json > split-plan.json\` (or pipe via \`--plan -\`); keep >=1 requirement in "${plan.source}" and copy each invariant block verbatim, then validate with \`specrule sync --split ${plan.source} --plan split-plan.json --dry-run\`.`
        )
      );
    } catch (err) {
      console.error(ansi.red(err instanceof Error ? err.message : String(err)));
      process.exitCode = 1;
    }
    return;
  }

  if (options.split) {
    if (!options.plan) {
      console.error(
        ansi.red(
          `✖ [INVALID_ARGUMENT] \`--split ${options.split}\` requires \`--plan <file>\` (generate a starter plan with \`specrule sync --split-plan ${options.split} --json\`).`
        )
      );
      process.exitCode = 1;
      return;
    }
    try {
      const plan = loadSplitPlanFromFile(projectRoot, options.plan);
      const result = executeSpecSplit(projectRoot, options.split, plan, {
        dryRun: Boolean(options.dryRun),
        allowOversize: Boolean(options.allowOversize)
      });
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      if (result.dryRun) {
        console.log(
          ansi.yellow(
            lang === 'zh-CN'
              ? `ℹ [Dry-Run] 无损拆分守恒校验通过（未修改磁盘）：${result.source}`
              : `ℹ [Dry-Run] Lossless split conservation checks passed (0 files written): ${result.source}`
          )
        );
      } else {
        console.log(
          ansi.green(
            lang === 'zh-CN'
              ? `✔ 已原子完成活规范无损拆分：${result.source} -> ${result.targets.length} 个能力域`
              : `✔ Atomically split living spec "${result.source}" into ${result.targets.length} capability domain(s)`
          )
        );
      }
      for (const target of result.targets) {
        console.log(
          `  - ${ansi.cyan(target.capability)}${target.append ? ' (append)' : ''}: ${target.requirementCount} req(s), ${target.scenarioCount} scenario(s), ${target.invariantCount} invariant(s), ${target.guardrailCount} guardrail(s), ${target.contractTestCount} contract(s), ${target.estimatedLines} lines`
        );
      }
    } catch (err) {
      console.error(ansi.red(err instanceof Error ? err.message : String(err)));
      process.exitCode = 1;
    }
    return;
  }

  if (options.stores) {
    try {
      const storeResult = syncSpecStores(projectRoot, config);
      syncExternalStoresIntoSpecIndex(projectRoot, config);
      if (options.json) {
        console.log(JSON.stringify(storeResult, null, 2));
        if (!storeResult.ok) process.exitCode = 1;
        return;
      }
      if (storeResult.items.length === 0) {
        console.log(
          ansi.dim(
            lang === 'zh-CN'
              ? '未在 specrule/config.yaml 中配置任何共享规范库（stores）。'
              : 'No shared spec stores configured in specrule/config.yaml.'
          )
        );
        return;
      }
      const syncedCount = storeResult.items.filter((i) => i.status === 'synced').length;
      const fallbackCount = storeResult.items.filter((i) => i.status === 'cached-fallback').length;
      const failedCount = storeResult.items.filter((i) => i.status === 'failed').length;
      for (const item of storeResult.items) {
        if (item.status === 'synced') {
          console.log(ansi.green(`  ✔ store:${item.name} synced (@${item.sha ?? 'ok'})`));
        } else if (item.status === 'cached-fallback') {
          console.warn(ansi.yellow(`  ! store:${item.name} ${item.message ?? 'using cached snapshot'}`));
        } else {
          console.error(ansi.red(`  ✖ store:${item.name} ${item.message ?? 'sync failed'}`));
        }
      }
      console.log(
        ansi.dim(
          lang === 'zh-CN'
            ? `Shared stores: ${syncedCount}/${storeResult.items.length} synced${fallbackCount > 0 ? `, ${fallbackCount} cached-fallback` : ''}${failedCount > 0 ? `, ${failedCount} failed` : ''}（提示：\`specrule update\` 也会同步 stores 与适配器）`
            : `Shared stores: ${syncedCount}/${storeResult.items.length} synced${fallbackCount > 0 ? `, ${fallbackCount} cached-fallback` : ''}${failedCount > 0 ? `, ${failedCount} failed` : ''} (tip: \`specrule update\` also syncs stores and adapters)`
        )
      );
      if (!storeResult.ok) {
        process.exitCode = 1;
      }
    } catch (err) {
      console.error(ansi.red(err instanceof Error ? err.message : String(err)));
      process.exitCode = 1;
    }
    return;
  }

  if (!changeId) {
    console.error(
      ansi.red(
        lang === 'zh-CN'
          ? '✖ 缺少 <change-id> 参数（若需同步共享规范库请用 `--stores`，若需拆分臃肿活规范请用 `--split-plan <cap>` / `--split <cap> --plan <file>`）。'
          : '✖ Missing <change-id> argument (use `--stores` for shared stores, or `--split-plan <cap>` / `--split <cap> --plan <file>` for living-spec splitting).'
      )
    );
    process.exitCode = 1;
    return;
  }

  try {
    const result = syncChangeSpecs(projectRoot, changeId, {
      dryRun: Boolean(options.dryRun),
      force: Boolean(options.force)
    });

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    if (result.dryRun) {
      console.log(ansi.yellow(`ℹ ${t(lang, 'archiveDryRun')}`));
    }

    if (result.mergedCapabilities.length === 0) {
      console.log(ansi.dim(t(lang, 'diffNoDeltas')));
      return;
    }

    console.log(ansi.bold(t(lang, 'deltaSummaryLabel')));
    for (const cap of result.mergedCapabilities) {
      const s = cap.stats;
      console.log(
        `  - ${ansi.cyan(cap.capability)}: +${s.added} added, ~${s.modified} modified, -${s.removed} removed, ⇄${s.renamed} renamed`
      );
      for (const w of cap.warnings) {
        console.warn(ansi.yellow(`    ! ${w}`));
      }
    }

    console.log(ansi.green(`✔ ${t(lang, 'syncSuccess')}`));
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
