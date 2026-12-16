#!/usr/bin/env node
/**
 * SpecRule cross-platform SessionStart hook (Windows / macOS / Linux).
 * Detects whether the current workspace uses SpecRule, summarizes active changes
 * and language protocol, and injects lightweight bootstrap context into the agent.
 */
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const configPath = path.join(cwd, 'specrule', 'config.yaml');
const changesDir = path.join(cwd, 'specrule', 'changes');
const plainMode = process.argv.includes('--plain');

function detectLanguage(configText) {
  const match = configText.match(/^\s*language\s*:\s*['"]?([a-zA-Z0-9_-]+)['"]?/m);
  return match ? match[1] : 'auto';
}

function listActiveChanges(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'archive')
    .map((entry) => entry.name)
    .sort();
}

function buildContext() {
  if (!fs.existsSync(configPath)) {
    return [
      '[SpecRule] SpecRule skills are available in this environment.',
      'To initialize SpecRule in this workspace, run `specrule init`.',
      'For non-trivial tasks, consult the `specrule-using` skill first.'
    ].join('\n');
  }

  const rawConfig = fs.readFileSync(configPath, 'utf8');
  const language = detectLanguage(rawConfig);
  const activeChanges = listActiveChanges(changesDir);
  const changesSummary =
    activeChanges.length > 0 ? activeChanges.join(', ') : 'none';

  const langDirective =
    language === 'zh-CN'
      ? 'Language Protocol: Follow English skill rules strictly internally; respond and author all docs/specs/tasks in Simplified Chinese (简体中文).'
      : language === 'en'
        ? 'Language Protocol: Follow English skill rules strictly; respond and author all docs/specs/tasks in English.'
        : 'Language Protocol: Follow English skill rules strictly; mirror the user conversation language for dialogue and docs.';

  return [
    '[SpecRule Active] This repository uses SpecRule (Spec-Driven Governance x Disciplined Execution).',
    `- ${langDirective}`,
    `- Active changes under specrule/changes/: ${changesSummary}`,
    '- Workflow: specrule-explore -> specrule-propose -> (specrule-worktree) -> specrule-execute + specrule-tdd -> specrule-verify -> specrule-review -> specrule-archive.',
    '- Single Source of Truth: Keep all change artifacts strictly inside specrule/changes/<id>/ and living specs inside specrule/specs/. Never write competing docs/plans/ files or skip fresh verification evidence.'
  ].join('\n');
}

try {
  const context = buildContext();
  if (plainMode) {
    process.stdout.write(`${context}\n`);
  } else {
    const payload = {
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: context
      }
    };
    process.stdout.write(`${JSON.stringify(payload)}\n`);
  }
} catch {
  // Never break an agent session startup due to hook error
  process.exit(0);
}
