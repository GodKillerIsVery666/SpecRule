#!/usr/bin/env node
/**
 * SpecRule cross-platform SessionStart hook (Windows / macOS / Linux).
 * Reads single-source `specrule/protocol.json` (with fallback to `config.yaml`)
 * and injects a compact (<250 token) dynamic state card listing active changes,
 * mode, task progress, and autoPromptFlow cue without duplicating static CLAUDE.md/AGENTS.md rules.
 */
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const configPath = path.join(cwd, 'specrule', 'config.yaml');
const protocolPath = path.join(cwd, 'specrule', 'protocol.json');
const changesDir = path.join(cwd, 'specrule', 'changes');
const plainMode = process.argv.includes('--plain');
const MAX_CHANGES_SHOWN = 10;

function readProtocol() {
  let protocolStale = false;
  if (fs.existsSync(protocolPath)) {
    try {
      const cfgMtime = fs.existsSync(configPath) ? fs.statSync(configPath).mtimeMs : 0;
      const protoMtime = fs.statSync(protocolPath).mtimeMs;
      if (cfgMtime > protoMtime) {
        protocolStale = true;
      } else {
        const parsed = JSON.parse(fs.readFileSync(protocolPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          return {
            language: typeof parsed.language === 'string' ? parsed.language : 'auto',
            defaultMode: typeof parsed.defaultMode === 'string' ? parsed.defaultMode : 'full',
            autoPromptFlow:
              typeof parsed.autoPromptFlow === 'boolean' ? parsed.autoPromptFlow : true,
            languageDirective:
              typeof parsed.languageDirective === 'string' ? parsed.languageDirective : '',
            protocolStale: false
          };
        }
      }
    } catch {
      // Fallback below
    }
  }
  const raw = fs.readFileSync(configPath, 'utf8');
  const langMatch = raw.match(/^\s*language\s*:\s*['"]?([a-zA-Z0-9_-]+)['"]?/m);
  const modeMatch = raw.match(/^\s*defaultMode\s*:\s*['"]?(full|quick)['"]?/mi);
  const promptMatch = raw.match(/^\s*autoPromptFlow\s*:\s*(true|false)\b/mi);
  return {
    language: langMatch ? langMatch[1] : 'auto',
    defaultMode: modeMatch ? modeMatch[1].toLowerCase() : 'full',
    autoPromptFlow: promptMatch ? promptMatch[1].toLowerCase() === 'true' : true,
    languageDirective: '',
    protocolStale
  };
}

function summarizeActiveChanges(dir) {
  if (!fs.existsSync(dir)) return { shown: [], overflow: 0 };
  const dirs = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'archive')
    .map((entry) => entry.name)
    .sort();

  const shown = dirs.slice(0, MAX_CHANGES_SHOWN).map((name) => {
    const changeRoot = path.join(dir, name);
    const metaPath = path.join(changeRoot, '.specrule.yaml');
    let mode = 'full';
    if (fs.existsSync(metaPath)) {
      const metaRaw = fs.readFileSync(metaPath, 'utf8');
      const m = metaRaw.match(/^\s*mode\s*:\s*(quick|full)\b/mi);
      if (m) mode = m[1].toLowerCase();
    }
    const tasksPath = path.join(changeRoot, 'tasks.md');
    if (fs.existsSync(tasksPath)) {
      const raw = fs.readFileSync(tasksPath, 'utf8');
      const all = raw.match(/^\s*[-*]\s+\[[ xX]\]/gm) ?? [];
      const done = raw.match(/^\s*[-*]\s+\[[xX]\]/gm) ?? [];
      if (all.length > 0) {
        return `${name}[${mode}](${done.length}/${all.length})`;
      }
    }
    return `${name}[${mode}]`;
  });

  return { shown, overflow: Math.max(0, dirs.length - MAX_CHANGES_SHOWN) };
}

function buildDynamicCard() {
  if (!fs.existsSync(configPath)) {
    return '[SpecRule] Skills available. Run `specrule init` to enable in this repo, or load `specrule-using`.';
  }

  const proto = readProtocol();
  const { shown, overflow } = summarizeActiveChanges(changesDir);
  const changesText =
    shown.length > 0
      ? `${shown.join(', ')}${overflow > 0 ? ` (+${overflow} more)` : ''}`
      : 'none';

  const langHint =
    proto.language === 'zh-CN'
      ? 'zh-CN (English commands, Simplified Chinese docs/plans/chat)'
      : proto.language === 'en'
        ? 'en (English commands & docs)'
        : 'auto (English commands, mirror user language)';

  const lines = [
    `[SpecRule Active] lang=${langHint} | defaultMode=${proto.defaultMode}`,
    `- Active changes: ${changesText}`,
    '- Fast start: run `specrule context` if living specs exist, or `specrule new <id> --mode quick|full` (quick needs ZERO SKILL.md reads and closes via `specrule verify <id> --close --notes "..."`). Keep plans in `specrule/changes/<id>/`.'
  ];

  if (proto.autoPromptFlow) {
    lines.push(
      '- Chat-UI Auto Flow Prompting (inline): ENABLED — `new`, `verify`, `review`, `archive` emit the 3-line Flow Banner automatically (no separate `status --banner` call needed).'
    );
  }
  if (proto.protocolStale) {
    lines.push(
      '- Notice: `specrule/config.yaml` was edited after `protocol.json` (read live config directly; run `specrule update` to resync).'
    );
  }

  return lines.join('\n');
}

try {
  const context = buildDynamicCard();
  if (plainMode) {
    process.stdout.write(`${context}\n`);
  } else {
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext: context
        }
      })}\n`
    );
  }
} catch {
  // Never block session startup on hook error
  process.exit(0);
}
