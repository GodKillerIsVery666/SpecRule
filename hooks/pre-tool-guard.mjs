#!/usr/bin/env node
/**
 * SpecRule cross-platform PreToolUse guard hook (Windows / macOS / Linux).
 * Reads tool-use JSON from stdin and warns (non-blocking) if an agent attempts
 * to write competing plan files under docs/plans/ or docs/superplans/ while
 * SpecRule is active in the workspace.
 */
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const configPath = path.join(cwd, 'specrule', 'config.yaml');
const plainMode = process.argv.includes('--plain');

const CONFLICTING_PATH_PATTERNS = [
  /(?:^|[\\/])docs[\\/]plans(?:[\\/]|$)/i,
  /(?:^|[\\/])docs[\\/]superplans(?:[\\/]|$)/i
];

function extractTargetPath(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const input =
    payload.tool_input ??
    payload.toolInput ??
    payload.arguments ??
    payload.input ??
    {};
  if (!input || typeof input !== 'object') return '';
  const candidate =
    input.file_path ??
    input.filePath ??
    input.path ??
    input.Path ??
    input.TargetFile ??
    '';
  return typeof candidate === 'string' ? candidate : '';
}

async function main() {
  if (!fs.existsSync(configPath)) return;

  let raw = '';
  if (!process.stdin.isTTY) {
    for await (const chunk of process.stdin) {
      raw += chunk.toString('utf8');
    }
  }
  if (!raw.trim()) return;

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }

  const targetPath = extractTargetPath(parsed);
  if (!targetPath) return;

  const isConflicting = CONFLICTING_PATH_PATTERNS.some((re) =>
    re.test(targetPath)
  );
  if (!isConflicting) return;

  const warning =
    `[SpecRule Guard] Detected write targeting "${targetPath}". ` +
    'This repository uses SpecRule as its Single Source of Truth. ' +
    'Store all proposals, designs, delta specs, and micro-task plans strictly under `specrule/changes/<change-id>/` instead of `docs/plans/` or `docs/superplans/`.';

  if (plainMode) {
    process.stdout.write(`${warning}\n`);
  } else {
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          additionalContext: warning
        }
      })}\n`
    );
  }
}

main().catch(() => {
  process.exit(0);
});
