#!/usr/bin/env node
/**
 * SpecRule cross-platform PreToolUse guard hook (Windows / macOS / Linux).
 * Reads single-source `specrule/protocol.json` (fallback `config.yaml`) and handles
 * `guardMode: off | warn | block` for Write/Edit writes targeting conflicting directories
 * (`docs/plans/`, `docs/superplans/`, `openspec/changes/`).
 *
 * Security property: in `block` mode, unexpected hook errors fail CLOSED (visible stderr + deny/exit 2)
 * instead of silently failing open.
 */
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const configPath = path.join(cwd, 'specrule', 'config.yaml');
const protocolPath = path.join(cwd, 'specrule', 'protocol.json');
const plainMode = process.argv.includes('--plain');

const CONFLICTING_PATH_PATTERNS = [
  /(?:^|[\\/])docs[\\/]plans(?:[\\/]|$)/i,
  /(?:^|[\\/])docs[\\/]superplans(?:[\\/]|$)/i,
  /(?:^|[\\/])openspec[\\/]changes(?:[\\/]|$)/i
];

function readGuardSettings() {
  if (fs.existsSync(protocolPath)) {
    try {
      const cfgMtime = fs.existsSync(configPath) ? fs.statSync(configPath).mtimeMs : 0;
      const protoMtime = fs.statSync(protocolPath).mtimeMs;
      if (cfgMtime <= protoMtime) {
        const parsed = JSON.parse(fs.readFileSync(protocolPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          const mode =
            parsed.guardMode === 'off' ||
            parsed.guardMode === 'warn' ||
            parsed.guardMode === 'block'
              ? parsed.guardMode
              : 'warn';
          const message =
            typeof parsed.guardMessage === 'string' && parsed.guardMessage.trim()
              ? parsed.guardMessage
              : '';
          return { mode, message };
        }
      }
    } catch {
      // Fallback to config.yaml
    }
  }
  const raw = fs.readFileSync(configPath, 'utf8');
  const match = raw.match(/^\s*guardMode\s*:\s*['"]?(off|warn|block)['"]?/mi);
  const mode = match ? match[1].toLowerCase() : 'warn';
  const langMatch = raw.match(/^\s*language\s*:\s*['"]?([a-zA-Z0-9_-]+)['"]?/m);
  const isZh = langMatch && langMatch[1].toLowerCase().startsWith('zh');
  const message = isZh
    ? '[SpecRule Guard] 检测到写入冲突目录。请将提案、设计与任务计划存放在 `specrule/changes/<change-id>/`，不要写入 `docs/plans/`、`docs/superplans/` 或 `openspec/changes/`。'
    : '[SpecRule Guard] Detected write to a conflicting plan/change path. Store all proposals, designs, delta specs, and micro-task plans strictly under `specrule/changes/<change-id>/` instead of `docs/plans/`, `docs/superplans/`, or `openspec/changes/`.';
  return { mode, message };
}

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

function emitBlock(reason) {
  if (plainMode) {
    process.stderr.write(`${reason}\n`);
    process.exit(2);
  } else {
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: reason
        }
      })}\n`
    );
  }
}

let activeGuardMode = 'warn';

async function main() {
  if (!fs.existsSync(configPath)) return;

  const { mode, message } = readGuardSettings();
  activeGuardMode = mode;
  if (mode === 'off') return;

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
  } catch (err) {
    const errMsg = `[SpecRule Guard] Failed to parse PreToolUse hook payload: ${err instanceof Error ? err.message : String(err)}`;
    if (mode === 'block') {
      emitBlock(errMsg);
      return;
    }
    process.stderr.write(`${errMsg}\n`);
    return;
  }

  const targetPath = extractTargetPath(parsed);
  if (!targetPath) return;

  const isConflicting = CONFLICTING_PATH_PATTERNS.some((re) =>
    re.test(targetPath)
  );
  if (!isConflicting) return;

  const detail = `${message} (Target: "${targetPath}")`;

  if (mode === 'block') {
    emitBlock(detail);
    return;
  }

  if (plainMode) {
    process.stdout.write(`${detail}\n`);
  } else {
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          additionalContext: detail
        }
      })}\n`
    );
  }
}

main().catch((err) => {
  const errMsg = `[SpecRule Guard] Unexpected hook error: ${err instanceof Error ? err.message : String(err)}`;
  process.stderr.write(`${errMsg}\n`);
  if (activeGuardMode === 'block') {
    emitBlock(errMsg);
    return;
  }
  process.exit(0);
});
