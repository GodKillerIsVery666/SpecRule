import fs from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { getPackageRoot } from './core/paths.js';

function getPackageVersion(): string {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(getPackageRoot(), 'package.json'), 'utf8')
    ) as { version?: string };
    return pkg.version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export function createProgram(): Command {
  const program = new Command();

  program
    .name('specrule')
    .description(
      'SpecRule — SDD (Spec-Driven Development) x TDD (Test-Driven Development) engine for AI coding agents'
    )
    .version(getPackageVersion())
    .configureHelp({
      formatHelp(cmd, helper) {
        if (cmd.parent) {
          return Object.getPrototypeOf(helper).formatHelp.call(helper, cmd, helper);
        }
        const termWidth = helper.padWidth(cmd, helper);
        const itemIndent = 2;
        const formatItem = (term: string, desc: string) =>
          `${' '.repeat(itemIndent)}${term.padEnd(termWidth + 2)}${desc}`;

        const lines: string[] = [
          `Usage: ${helper.commandUsage(cmd)}`,
          '',
          helper.commandDescription(cmd),
          '',
          'Options:'
        ];
        for (const opt of helper.visibleOptions(cmd)) {
          lines.push(formatItem(helper.optionTerm(opt), helper.optionDescription(opt)));
        }

        const coreNames = new Set(['init', 'new', 'verify', 'finish', 'doctor']);
        const specReviewNames = new Set([
          'status',
          'phase',
          'context',
          'list',
          'validate',
          'diff',
          'probe',
          'review',
          'sync',
          'archive',
          'mode',
          'abandon',
          'worktree'
        ]);
        const visible = helper.visibleCommands(cmd);
        const renderGroup = (title: string, preds: (name: string) => boolean) => {
          const group = visible.filter((sub) => preds(sub.name()));
          if (group.length === 0) return;
          lines.push('', `${title}:`);
          for (const sub of group) {
            lines.push(formatItem(helper.subcommandTerm(sub), helper.subcommandDescription(sub)));
          }
        };

        renderGroup('Core Workflow (Daily 5)', (n) => coreNames.has(n));
        renderGroup('Spec, Verification & Review', (n) => specReviewNames.has(n));
        renderGroup(
          'Workspace & Maintenance',
          (n) => !coreNames.has(n) && !specReviewNames.has(n)
        );
        lines.push('');
        return lines.join('\n');
      }
    });

  program
    .command('init')
    .description('Initialize SpecRule workspace, skills, commands, hooks, and AI tool adapters')
    .option(
      '-t, --tools <list>',
      'Comma-separated tool IDs or presets (flagship, mainstream, china, all)'
    )
    .option('-l, --lang <locale>', 'Output & doc language (zh-CN | en | auto)')
    .option('-m, --mode <mode>', 'Default workflow mode (full | quick)')
    .option('--symlink', 'Prefer symlinks over copies for mirrored tool skill directories')
    .option(
      '--gitignore-adapters',
      'Add generated mirrored adapter files into a managed .gitignore block'
    )
    .option(
      '--no-gitignore-adapters',
      'Disable gitignore adapters mode and remove the managed .gitignore block'
    )
    .option(
      '--local',
      'Personal local stealth mode: write all SpecRule paths to .git/info/exclude without touching .gitignore or Git-tracked files'
    )
    .option(
      '--no-local',
      'Disable personal local stealth mode and clean up the managed .git/info/exclude block'
    )
    .option('-y, --yes', 'Skip interactive prompts and use defaults / flags')
    .action(async (opts) => {
      const { runInitCommand } = await import('./commands/init.js');
      await runInitCommand(opts);
    });

  program
    .command('update')
    .description('Refresh SpecRule skills, commands, hooks, and managed rules safely')
    .option('-t, --tools <list>', 'Override configured tools list')
    .option('-l, --lang <locale>', 'Override configured language (zh-CN | en | auto)')
    .option('--symlink', 'Prefer symlinks over copies for mirrored tool skill directories')
    .option(
      '--gitignore-adapters',
      'Add generated mirrored adapter files into a managed .gitignore block'
    )
    .option(
      '--no-gitignore-adapters',
      'Disable gitignore adapters mode and remove the managed .gitignore block'
    )
    .option(
      '--local',
      'Personal local stealth mode: write all SpecRule paths to .git/info/exclude without touching .gitignore or Git-tracked files'
    )
    .option(
      '--no-local',
      'Disable personal local stealth mode and clean up the managed .git/info/exclude block'
    )
    .option('--dry-run', 'Preview planned adapter/skill updates without modifying any files')
    .option('--force', 'Overwrite user-modified managed skill files and prune extra references')
    .option('--json', 'Output machine-readable JSON')
    .action(async (opts) => {
      const { runUpdateCommand } = await import('./commands/update.js');
      runUpdateCommand(opts);
    });

  program
    .command('uninstall')
    .description('Cleanly remove SpecRule adapters and managed blocks without deleting user rules or specs')
    .option('--purge-specs', 'Also delete the specrule/ workspace directory')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (opts) => {
      const { runUninstallCommand } = await import('./commands/uninstall.js');
      runUninstallCommand(opts);
    });

  const collectRepeatable = (value: string, prev: string[]): string[] => [...prev, value];

  program
    .command('new <change-id>')
    .description('Scaffold a new SpecRule change under specrule/changes/<change-id>/')
    .option('--title <title>', 'Human-readable change title')
    .option('-m, --mode <mode>', 'Workflow mode (full | quick)')
    .option('-c, --capability <name>', 'Initial delta spec capability name (full mode)')
    .option('--no-tasks', 'Omit optional tasks.md scaffold in full mode (lean 2-doc flow)')
    .option(
      '--touch <globs>',
      'Write-set glob(s) (comma-separated or repeatable) for parallel worktree conflict detection',
      collectRepeatable,
      []
    )
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'Template language override (zh-CN | en)')
    .action(async (changeId, opts) => {
      const { runNewCommand } = await import('./commands/new.js');
      runNewCommand(changeId, {
        ...opts,
        noTasks: opts.tasks === false
      });
    });

  program
    .command('list')
    .description('List active changes, archived changes, and living specs')
    .option('--archived', 'Show archived changes instead of active changes')
    .option('--specs', 'Show living specs only')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (opts) => {
      const { runListCommand } = await import('./commands/list.js');
      runListCommand(opts);
    });

  program
    .command('status [change-id]')
    .description('Show change phase, artifact completeness, tasks progress, and next recommended step')
    .option('--banner', 'Output concise 3-line Chat-UI flow banner for agent prompting')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runStatusCommand } = await import('./commands/status.js');
      runStatusCommand(changeId, opts);
    });

  program
    .command('context [paths...]')
    .description('Active living-spec radar: surface matched invariants, decisions, and active change overlaps (<=80 lines)')
    .option('--max-lines <n>', 'Maximum output lines (default 80)')
    .option('--refresh-stores', 'Refresh configured read-only external spec stores before querying')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (paths, opts) => {
      const { runContextCommand } = await import('./commands/context.js');
      runContextCommand(Array.isArray(paths) ? (paths as string[]) : [], opts);
    });

  program
    .command('worktree <action> [change-id]')
    .description('Manage isolated git worktrees & write-set slices (create | list | status | merge | remove)')
    .option('--slice <name>', 'Optional parallel subagent slice suffix (creates specrule/<id>-<slice>)')
    .option('--all-slices', 'Remove all active slice worktrees for a change (remove action only)')
    .option(
      '--touch <globs>',
      'Write-set glob(s) (comma-separated or repeatable) to validate against active changes',
      collectRepeatable,
      []
    )
    .option('--clean', 'Remove worktree and merged branch automatically after a clean merge')
    .option('--force', 'Force-remove a dirty worktree (remove action only)')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (action, changeId, opts) => {
      const { runWorktreeCommand } = await import('./commands/worktree.js');
      runWorktreeCommand(action, changeId, opts);
    });

  program
    .command('phase [change-id]')
    .description('Output a compact single-screen phase card (<=12 lines) with active guardrails and next commands')
    .option('--brief', 'Render concise single-screen phase card (default format)')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runPhaseCommand } = await import('./commands/phase.js');
      runPhaseCommand(changeId, opts);
    });

  program
    .command('validate [change-id]')
    .description('Validate change artifacts, delta specs, and living specs')
    .option('--all', 'Validate all active changes and living specs')
    .option('--strict', 'Treat missing design/delta specs and placeholders as errors')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runValidateCommand } = await import('./commands/validate.js');
      runValidateCommand(changeId, opts);
    });

  program
    .command('verify <change-id>')
    .description('Run deterministic verification commands, write .review-brief.md, and optionally close quick changes or refresh bounded fixes')
    .option('--strict', 'Run strict spec validation as Gate A')
    .option('--test <cmd>', 'Override verification test command')
    .option('--lint <cmd>', 'Override verification lint command')
    .option('--build <cmd>', 'Override verification build command')
    .option('--idle-timeout <ms>', 'Idle silence hang-detection threshold in ms (default 300000; 0 disables)')
    .option('--max-timeout <ms>', 'Optional hard total wall-clock ceiling in ms (default 0 = unlimited)')
    .option('--timeout <ms>', 'Deprecated alias for --max-timeout')
    .option('--trust', 'Explicitly trust configured repository verification commands on this machine')
    .option('--red', 'Record a mechanically verifiable TDD RED receipt before implementing production code')
    .option('--allow-no-red <reason>', 'Explicitly waive RED receipt on strict changes with permanent audit reason')
    .option('--close', 'Quick mode only: verify + boundary/trace check + light review + archive --skip-specs in 1 command (exit 2 once on missing boundaries, exit 4 on high-risk escalation)')
    .option('--notes <text>', 'Concise boundary audit summary (required with --close, >=15 chars)')
    .option('--refresh-review', 'Non-strict only: re-bind prior passing review after bounded IMPORTANT fix (<=2 prod files, <=40 lines, <=1x, no deleted tests)')
    .option('--no-write', 'Do not append results to evidence.md')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runVerifyCommand } = await import('./commands/verify.js');
      await runVerifyCommand(changeId, opts);
    });

  program
    .command('finish <change-id>')
    .description('Single-command closure: verify + auto-review (light/standard with 0 findings) + archive; stops at first failure or strict probe gate')
    .option('--notes <text>', 'Optional review summary notes (auto-generated when omitted)')
    .option('--strict', 'Run strict spec validation as Gate A')
    .option('--test <cmd>', 'Override verification test command')
    .option('--lint <cmd>', 'Override verification lint command')
    .option('--build <cmd>', 'Override verification build command')
    .option('--trust', 'Explicitly trust configured repository verification commands on this machine')
    .option('--allow-no-red <reason>', 'Explicitly waive RED receipt with permanent audit reason')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runFinishCommand } = await import('./commands/finish.js');
      await runFinishCommand(changeId, opts);
    });

  program
    .command('abandon <change-id>')
    .description('Move a stale or timed-out active change into specrule/changes/abandoned/ so it never blocks new tasks')
    .option('--reason <text>', 'Reason for abandoning the change')
    .option('--force', 'Force-remove dirty or unmerged worktrees/slices after recording branch SHAs in abandoned.json')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runAbandonCommand } = await import('./commands/abandon.js');
      runAbandonCommand(changeId, opts);
    });

  program
    .command('probe <change-id>')
    .description('Run isolated adversarial probe tests (.probes/__sr_probe_*) and write tamper-evident receipt')
    .option('--promote', 'Promote .probes/ tests into permanent tests/ regression files')
    .option('--cmd <command>', 'Custom command to run probe files')
    .option('--trust', 'Explicitly trust configured verification.probeCommand on this machine')
    .option('--timeout <ms>', 'Maximum probe execution timeout in ms (default 60000)')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runProbeCommand } = await import('./commands/probe.js');
      await runProbeCommand(changeId, opts);
    });

  program
    .command('review <change-id>')
    .description('Compute tiered review plan / bounded brief or record Two-Stage Review verdicts')
    .option('--plan', 'Compute deterministic review tier, changed/untracked file scope, and output budget')
    .option('--brief', 'Output bounded <=250-line single-packet review brief (inline -U3 prod diff, untracked preview, delta outline)')
    .option('--stage1 <status>', 'Stage 1 Spec Compliance verdict (pass | fail)')
    .option('--stage2 <status>', 'Stage 2 Code Quality verdict (pass | fail)')
    .option('--no-stage1', 'Quick mode only: mark Stage 1 skipped and record light Stage 2 review')
    .option('--tier <tier>', 'Review tier executed (light | standard | strict)')
    .option('--override-tier <reason>', 'Explicit audit reason when downgrading below CLI-computed tier')
    .option('--reviewer <kind>', 'Reviewer execution kind (subagent | host | self-fallback)')
    .option('--allow-degraded', 'Acknowledge degraded single-context review on strict-tier changes')
    .option('--notes <text>', 'Review summary notes (required with --no-stage1)')
    .option('--adjudicate-probe <disposition>', 'Explicit disposition for a failing strict probe (spec-gap | fixed)')
    .option('--probe-note <text>', 'Audit explanation for --adjudicate-probe (e.g. "UNSPECIFIED: ...")')
    .option(
      '--defer <item>',
      'Record a non-blocking deferred review item (repeatable; rejects CRITICAL/BLOCKING)',
      (val: string, prev?: string[]) => [...(prev ?? []), val],
      undefined
    )
    .option(
      '--defer-approved',
      'Human-only interactive confirmation for deferred review items (blocked in non-TTY agent sessions)'
    )
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runReviewCommand } = await import('./commands/review.js');
      runReviewCommand(changeId, {
        ...opts,
        // Commander sets opts.stage1 = false when --no-stage1 is passed without --stage1
        noStage1: opts.stage1 === false,
        stage1: typeof opts.stage1 === 'string' ? opts.stage1 : undefined,
        defer: Array.isArray(opts.defer) ? (opts.defer as string[]) : undefined,
        deferApproved: opts.deferApproved ? true : undefined
      });
    });

  program
    .command('mode <change-id> <target-mode>')
    .description('Upgrade an active quick change to full mode (scaffolds design.md and delta spec)')
    .option('-c, --capability <name>', 'Initial delta spec capability name when upgrading to full')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, targetMode, opts) => {
      const { runModeCommand } = await import('./commands/mode.js');
      runModeCommand(changeId, targetMode, opts);
    });

  program
    .command('diff <change-id>')
    .description('Preview colored unified diff of Delta Specs merged against living specs')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runDiffCommand } = await import('./commands/diff.js');
      runDiffCommand(changeId, opts);
    });

  program
    .command('sync [change-id]')
    .description('Merge delta specs into specrule/specs/, sync stores (--stores), or losslessly split bloated living specs (--split-plan / --split)')
    .option('--stores', 'Sync configured read-only shared spec stores (specrule/.stores & stores.lock)')
    .option('--split-plan <capability>', 'Generate a read-only deterministic lossless split plan for a bloated living spec')
    .option('--split <capability>', 'Atomically execute a lossless living-spec split plan preserving all contracts and invariants')
    .option('--plan <file>', 'Path to a split plan JSON file (required with --split)')
    .option('--max-lines <n>', 'Maximum target living-spec line threshold for --split-plan (default 400)')
    .option('--allow-oversize', 'Explicitly allow post-split targets exceeding line/invariant hygiene thresholds')
    .option('--dry-run', 'Preview delta merge or living-spec split without modifying any files')
    .option('--force', 'Ignore delta merge errors')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runSyncCommand } = await import('./commands/sync.js');
      runSyncCommand(changeId, opts);
    });

  program
    .command('archive <change-id>')
    .description('Merge delta specs into specrule/specs/ and archive a completed change')
    .option('--dry-run', 'Preview delta merge and archive target without modifying files')
    .option('--skip-specs', 'Archive change without merging delta specs into living specs')
    .option('--force', 'Bypass validation and incomplete task gates')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runArchiveCommand } = await import('./commands/archive.js');
      runArchiveCommand(changeId, opts);
    });

  program
    .command('view')
    .description('Render a visual dashboard of living specs, active changes, progress, and conflicts')
    .option('--html [file]', 'Export an offline single-file HTML dashboard (default specrule/.view.html)')
    .option('--json', 'Output machine-readable JSON snapshot')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (opts) => {
      const { runViewCommand } = await import('./commands/view.js');
      runViewCommand(opts);
    });

  program
    .command('doctor')
    .description('Diagnose SpecRule workspace health, adapter/hook sync state, spec-index drift, and optionally auto-repair whitelisted issues or set up multi-module probes')
    .option('--fix', 'Safely auto-repair whitelisted drift (managed adapters/hooks, --local exclude block, and spec-index.json preserving contractTests baselines)')
    .option('--setup-probe', 'Interactively (or with --module <label>) configure verification.probeTargetDir & probeCommand for multi-module/compiled repos')
    .option('--module <label>', 'Select a specific multi-module candidate label with --setup-probe (non-interactive; never auto-trusts)')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (opts) => {
      const { runDoctorCommand } = await import('./commands/doctor.js');
      await runDoctorCommand(opts);
    });

  program
    .command('tools')
    .description('List all 24 supported AI coding tools by tier and detection status')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (opts) => {
      const { runToolsCommand } = await import('./commands/tools.js');
      runToolsCommand(opts);
    });

  program
    .command('handoff [change-id]')
    .description('Generate a strictly read-only session handoff summary (stdout, --json, or --temp outside repo)')
    .option('--temp', 'Write handoff markdown to the OS temporary directory (zero repo pollution)')
    .option('--out <file>', 'Write handoff markdown to an explicit non-protected file path')
    .option('--plain', 'Output plain Markdown text (default; mutually exclusive with --json)')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (changeId, opts) => {
      const { runHandoffCommand } = await import('./commands/handoff.js');
      runHandoffCommand(changeId, opts);
    });

  program
    .command('git-guard [action]')
    .description('Manage optional cross-host L1 Git pre-commit guard (install | uninstall | status)')
    .option('--husky', 'Explicitly opt in to installing/removing the guard inside in-repo .husky/pre-commit')
    .option('--json', 'Output machine-readable JSON')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (action, opts) => {
      const { runGitGuardCommand } = await import('./commands/git-guard.js');
      runGitGuardCommand(action ?? 'status', opts);
    });

  program
    .command('mcp')
    .description('Start zero-dependency cross-host MCP stdio server (or print read-only host config snippet)')
    .option('--root <dir>', 'Anchor repository root directory for MCP tools')
    .option('--read-only', 'Expose only the 5 read-only SpecRule tools (disable write/gate tools)')
    .option(
      '--print-config [tool]',
      'Print read-only copy-paste MCP config snippet (cursor | claude | codex | trae | windsurf | copilot | qoder | generic)'
    )
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (opts) => {
      const { runMcpCommand } = await import('./commands/mcp.js');
      await runMcpCommand(opts);
    });

  program
    .command('migrate-openspec')
    .description('Import an existing openspec/ repository cleanly into specrule/')
    .option('--dry-run', 'Preview migration counts without writing files')
    .option('-l, --lang <locale>', 'CLI output language override')
    .action(async (opts) => {
      const { runMigrateCommand } = await import('./commands/migrate.js');
      runMigrateCommand(opts);
    });

  program.addHelpText(
    'after',
    [
      '',
      'Command Tiers (in Natural Dialogue mode, your AI agent invokes these automatically):',
      '  Daily Core (5):     init, new, verify, finish, status',
      '  Review & Probes:    probe, review, diff, validate, archive, abandon, mode',
      '  Workspace & Scale:  mcp, worktree, sync, context, phase, list, view, handoff, git-guard, doctor, tools, update, uninstall, migrate-openspec',
      ''
    ].join('\n')
  );

  return program;
}

export async function runCli(argv: string[]): Promise<void> {
  const program = createProgram();
  await program.parseAsync(argv);
}
