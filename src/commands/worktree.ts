import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import {
  createChangeWorktree,
  getChangeWorktreeStatus,
  listChangeWorktrees,
  mergeChangeWorktree,
  removeChangeWorktree
} from '../core/worktree-manager.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface WorktreeCommandOptions {
  slice?: string;
  allSlices?: boolean;
  touch?: string | string[];
  clean?: boolean;
  force?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runWorktreeCommand(
  action: string,
  changeId: string | undefined,
  options: WorktreeCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const act = action.trim().toLowerCase();
  const rawTouches = Array.isArray(options.touch)
    ? options.touch
    : options.touch
      ? [options.touch]
      : [];
  const flattenedTouches = Array.from(
    new Set(
      rawTouches
        .flatMap((entry) => entry.split(','))
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
  const touchGlobs = flattenedTouches.length > 0 ? flattenedTouches : undefined;

  try {
    if (act === 'list') {
      const worktrees = listChangeWorktrees(projectRoot, { slice: options.slice });
      if (options.json) {
        console.log(JSON.stringify({ worktrees }, null, 2));
        return;
      }
      console.log(
        ansi.bold(
          lang === 'zh-CN'
            ? `\nGit Worktree 列表 (${worktrees.length}):\n`
            : `\nGit Worktrees (${worktrees.length}):\n`
        )
      );
      for (const wt of worktrees) {
        const branchLabel = wt.branch ?? '(detached)';
        const changeTag = wt.changeId
          ? ` [change: ${wt.changeId}${wt.slice ? `#${wt.slice}` : ''}]`
          : '';
        const dirtyTag = wt.dirty ? ansi.yellow(' (dirty)') : ansi.green(' (clean)');
        console.log(`  - ${ansi.cyan(branchLabel)}${changeTag}${dirtyTag} -> ${wt.worktreePath}`);
      }
      console.log('');
      return;
    }

    if (!changeId) {
      const msg = `Action "${act}" requires a <change-id> argument.`;
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'WORKTREE_ERROR', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }

    if (act === 'create') {
      const res = createChangeWorktree(projectRoot, changeId, {
        slice: options.slice,
        touchGlobs
      });
      if (options.json) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      console.log(ansi.green(`✔ Worktree created for "${changeId}"`));
      console.log(`  Branch: ${ansi.cyan(res.branch)}`);
      console.log(`  Path:   ${res.worktreePath}`);
      if (res.touchGlobs.length > 0) {
        console.log(`  Touch:  ${res.touchGlobs.join(', ')}`);
      }
      if (options.slice) {
        console.error(
          ansi.dim(
            `  Tip: record TDD RED once on the primary branch (\`specrule verify ${changeId} --red\`); keep slice worktrees strictly on production/test code inside touchGlobs.`
          )
        );
      }
      return;
    }

    if (act === 'status') {
      const st = getChangeWorktreeStatus(projectRoot, changeId, { slice: options.slice });
      if (options.json) {
        console.log(JSON.stringify(st, null, 2));
        return;
      }
      console.log(
        ansi.bold(`\nWorktree Status: ${changeId}${st.slice ? ` (slice: ${st.slice})` : ''}`)
      );
      if (st.slices && st.slices.length > 0) {
        console.log(`  Slices:   ${st.slices.length} (${st.slices.map((s) => s.slice).join(', ')})`);
        console.log(`  Dirty:    ${st.dirty ? ansi.yellow('yes') : ansi.green('no')}`);
        for (const sl of st.slices) {
          console.log(
            `  - [${sl.slice ?? '?'}] ${ansi.cyan(sl.branch ?? '(none)')} ${sl.dirty ? ansi.yellow('(dirty)') : ansi.green('(clean)')} -> ${sl.worktreePath ?? '(none)'}${sl.exists ? '' : ' (missing)'}`
          );
          if (sl.touchGlobs.length > 0) {
            console.log(`      Touch: ${sl.touchGlobs.join(', ')}`);
          }
          if (sl.outOfBoundsFiles.length > 0) {
            console.warn(
              ansi.yellow(`      ! Out-of-bounds files: ${sl.outOfBoundsFiles.join(', ')}`)
            );
          }
        }
      } else {
        console.log(`  Branch:   ${st.branch ?? '(none)'}`);
        console.log(`  Path:     ${st.worktreePath ?? '(none)'}${st.exists ? '' : ' (missing)'}`);
        console.log(`  Dirty:    ${st.dirty ? ansi.yellow('yes') : ansi.green('no')}`);
        if (st.touchGlobs.length > 0) {
          console.log(`  Touch:    ${st.touchGlobs.join(', ')}`);
        }
        if (st.outOfBoundsFiles.length > 0) {
          console.warn(
            ansi.yellow(`  ! Out-of-bounds files: ${st.outOfBoundsFiles.join(', ')}`)
          );
        }
      }
      if (st.sliceConflicts.length > 0) {
        for (const sc of st.sliceConflicts) {
          console.warn(ansi.yellow(`  ! Slice conflict: ${sc.reason}`));
        }
      }
      if (st.crossChangeConflicts.length > 0) {
        for (const cc of st.crossChangeConflicts) {
          console.warn(
            ansi.yellow(
              `  ! Cross-change conflict: "${cc.globA}" overlaps ${cc.otherChangeId} ("${cc.globB}")`
            )
          );
        }
      }
      console.log('');
      return;
    }

    if (act === 'merge') {
      const res = mergeChangeWorktree(projectRoot, changeId, {
        slice: options.slice,
        clean: Boolean(options.clean)
      });
      if (options.json) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      console.log(
        ansi.green(
          `✔ Merged branch "${res.branch}" into current branch${res.cleaned ? ' and removed worktree' : ''}.`
        )
      );
      return;
    }

    if (act === 'remove') {
      const res = removeChangeWorktree(projectRoot, changeId, {
        slice: options.slice,
        allSlices: Boolean(options.allSlices),
        force: Boolean(options.force)
      });
      if (options.json) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (res.removedSlices && res.removedSlices.length > 0) {
        console.log(
          ansi.green(
            `✔ Removed ${res.removedSlices.length} slice worktree(s) for "${changeId}" (${res.removedSlices.join(', ')}).`
          )
        );
        return;
      }
      console.log(
        ansi.green(
          res.removed
            ? `✔ Removed worktree for "${changeId}" (${res.worktreePath}).`
            : `ℹ No worktree directory present for "${changeId}" (metadata cleared).`
        )
      );
      return;
    }

    const msg = `Unknown worktree action "${action}". Expected: create | list | status | merge | remove.`;
    if (options.json) {
      console.log(JSON.stringify({ error: { code: 'WORKTREE_ERROR', message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.log(JSON.stringify({ error: { message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
  }
}
