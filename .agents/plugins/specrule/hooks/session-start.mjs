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

const STALE_CHANGE_MS = 60 * 60 * 1000;

function summarizeActiveChanges(dir) {
  if (!fs.existsSync(dir)) return { shown: [], stale: [], overflow: 0 };
  const dirs = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'archive' && entry.name !== 'abandoned')
    .map((entry) => entry.name)
    .sort();

  const stale = [];
  const nowMs = Date.now();
  const shown = [];

  for (let i = 0; i < dirs.length; i++) {
    const name = dirs[i];
    const changeRoot = path.join(dir, name);
    const metaPath = path.join(changeRoot, '.specrule.yaml');
    let mode = 'full';
    if (fs.existsSync(metaPath)) {
      const metaRaw = fs.readFileSync(metaPath, 'utf8');
      const m = metaRaw.match(/^\s*mode\s*:\s*(quick|full)\b/mi);
      if (m) mode = m[1].toLowerCase();
      const upd = metaRaw.match(/^\s*updatedAt\s*:\s*['"]?([^\r\n'"]+)['"]?/m);
      if (upd) {
        const ts = Date.parse(upd[1].trim());
        if (Number.isFinite(ts) && nowMs - ts > STALE_CHANGE_MS) {
          const ageMin = Math.round((nowMs - ts) / 60000);
          stale.push(`${name}(${ageMin}m)`);
        }
      }
    }
    if (i < MAX_CHANGES_SHOWN) {
      const tasksPath = path.join(changeRoot, 'tasks.md');
      if (fs.existsSync(tasksPath)) {
        const raw = fs.readFileSync(tasksPath, 'utf8');
        const all = raw.match(/^\s*[-*]\s+\[[ xX]\]/gm) ?? [];
        const done = raw.match(/^\s*[-*]\s+\[[xX]\]/gm) ?? [];
        if (all.length > 0) {
          shown.push(`${name}[${mode}](${done.length}/${all.length})`);
          continue;
        }
      }
      shown.push(`${name}[${mode}]`);
    }
  }

  return { shown, stale, overflow: Math.max(0, dirs.length - MAX_CHANGES_SHOWN) };
}

function summarizeTopInvariants(rootDir) {
  const indexPath = path.join(rootDir, 'specrule', 'spec-index.json');
  const invs = [];
  if (fs.existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      const caps = parsed && parsed.capabilities ? Object.values(parsed.capabilities) : [];
      for (const entry of caps) {
        if (entry && Array.isArray(entry.invariants) && entry.invariants[0]) {
          invs.push(`[${entry.capability}] ${String(entry.invariants[0]).slice(0, 90)}`);
        }
        if (invs.length >= 4) break;
      }
    } catch {}
  }
  if (invs.length === 0) {
    const specsDir = path.join(rootDir, 'specrule', 'specs');
    if (fs.existsSync(specsDir)) {
      try {
        for (const e of fs.readdirSync(specsDir, { withFileTypes: true })) {
          if (!e.isDirectory()) continue;
          const sp = path.join(specsDir, e.name, 'spec.md');
          if (!fs.existsSync(sp)) continue;
          const raw = fs.readFileSync(sp, 'utf8');
          const m = raw.match(/^###\s+(?:Invariant|不变量|Requirement|需求)\s*[:：]?\s*(.+)$/im);
          if (m) invs.push(`[${e.name}] ${m[1].trim().slice(0, 90)}`);
          if (invs.length >= 4) break;
        }
      } catch {}
    }
  }
  return invs;
}

function buildDynamicCard() {
  if (!fs.existsSync(configPath)) {
    return '[SpecRule] Skills available. Run `specrule init` to enable in this repo, or load `specrule-using`.';
  }

  const proto = readProtocol();
  const { shown, stale, overflow } = summarizeActiveChanges(changesDir);
  const changesText =
    shown.length > 0
      ? `${shown.join(', ')}${overflow > 0 ? ` (+${overflow} more)` : ''}`
      : 'none';

  const langHint =
    proto.language === 'zh-CN'
      ? 'zh-CN (English CLI/keywords; Simplified Chinese consistently for chat, steps/todo, status, tool summaries, docs/specs)'
      : proto.language === 'en'
        ? 'en (English consistently for CLI, chat, steps/todo, status, tool summaries, docs/specs)'
        : 'auto (English CLI/keywords; mirror user language consistently for chat, steps/todo, status, tool summaries, docs/specs)';

  const topInvs = summarizeTopInvariants(cwd);
  const lines = [
    `[SpecRule Active] lang=${langHint} | defaultMode=${proto.defaultMode}`,
    `- Active changes: ${changesText}`,
    '- Fast SDD+TDD flow (NO need to read sub-SKILL files): quick = `new <id> --mode quick` -> fill 10-line spec.md -> [S1]/[S2] tests + code -> `finish <id>` | full = `new <id> --mode full --no-tasks -c <cap>` -> proposal(<=15L) + spec([S1]/[S2]/Invariant) -> `verify <id> --red --test <file>` -> implement -> `finish <id>` (strict adds 1 blind probe via `specrule probe <id>`).'
  ];
  if (stale.length > 0) {
    lines.push(
      `- STALE_CHANGE detected (${stale.join(', ')}): NEVER burn a new task's budget finishing an unrelated/timed-out old change — run \`specrule abandon <old-id> --reason "timed out / superseded"\` or resume only if this turn is the same task.`
    );
  }
  if (topInvs.length > 0) {
    lines.push(`- Living Invariants (MUST preserve): ${topInvs.join(' | ')}`);
  }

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
