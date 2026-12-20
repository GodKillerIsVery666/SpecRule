#!/usr/bin/env node
/**
 * SpecRule cross-platform PreToolUse guard hook (Windows / macOS / Linux).
 * - Locates the nearest ancestor repo root containing `specrule/config.yaml` via both logical
 *   and `realpathSync.native` paths (supports Monorepo subdirs and symlink/junction cwd).
 * - Reads live `workflow.guardMode` directly from `specrule/config.yaml` with indentation- &
 *   block-scalar-aware parsing (supports flow YAML, rejects hijacking by block scalars, never
 *   silently falls back to stale `protocol.json: off` on invalid values, fail-closed on read error
 *   when `protocol.json` specifies `block`).
 * - Resolves target paths segment-by-segment via `fs.realpathSync.native` (defeats `docs/./plans/`,
 *   `docs/x/../plans/`, Windows drive-relative `C:docs\plans\x.md`, symlinks, junctions & 8.3 short
 *   names while ignoring outside-repo paths).
 * - Caps stdin at 2MB (fail-closed with actionable stderr recovery hint in `block` mode).
 */
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const plainMode = process.argv.includes('--plain');
const MAX_STDIN_BYTES = 2 * 1024 * 1024; // 2MB hard cap

const CONFLICTING_REL_PATTERNS = [
  /^docs\/plans(?:\/|$)/i,
  /^docs\/superplans(?:\/|$)/i,
  /^openspec\/changes(?:\/|$)/i
];

let activeGuardMode = 'warn';

function tryRealpath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

function walkUpForSpecRuleRoot(startDir) {
  let cur = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(cur, 'specrule', 'config.yaml'))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function findSpecRuleRoot(startDir) {
  const logicalHit = walkUpForSpecRuleRoot(startDir);
  if (logicalHit) return logicalHit;
  const realStart = tryRealpath(startDir);
  if (realStart && realStart !== path.resolve(startDir)) {
    return walkUpForSpecRuleRoot(realStart);
  }
  return null;
}

function readProtocolFallback(protocolPath) {
  if (!fs.existsSync(protocolPath)) return { mode: null, message: '' };
  try {
    const parsed = JSON.parse(fs.readFileSync(protocolPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      const mode =
        parsed.guardMode === 'off' ||
        parsed.guardMode === 'warn' ||
        parsed.guardMode === 'block'
          ? parsed.guardMode
          : null;
      const message =
        typeof parsed.guardMessage === 'string' && parsed.guardMessage.trim()
          ? parsed.guardMessage.trim()
          : '';
      return { mode, message };
    }
  } catch {
    // Ignore corrupt protocol.json
  }
  return { mode: null, message: '' };
}

/**
 * Lightweight indentation- & block-scalar-aware extractor for `workflow.guardMode` and top-level `language`.
 * Immune to block scalars (`description: |\n  guardMode: off`), supports flow-style `workflow: { guardMode: block }`,
 * and distinguishes "key omitted" vs "key present with invalid value" so invalid values never degrade to stale `off`.
 */
function parseLiveConfigYaml(raw) {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let blockScalarIndent = null;
  let inWorkflow = false;
  let workflowIndent = -1;
  let foundGuardMode = false;
  let validGuardMode = null;
  let invalidGuardModeRaw = null;
  let language = '';

  const checkGuardModeValue = (rawVal) => {
    foundGuardMode = true;
    const cleaned = rawVal.replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '').toLowerCase();
    if (cleaned === 'off' || cleaned === 'warn' || cleaned === 'block') {
      validGuardMode = cleaned;
    } else {
      invalidGuardModeRaw = cleaned;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;

    // Skip lines inside a YAML block scalar (`|` / `>`)
    if (blockScalarIndent !== null) {
      if (indent > blockScalarIndent) continue;
      blockScalarIndent = null;
    }

    // Track exit from `workflow:` section
    if (inWorkflow && indent <= workflowIndent) {
      inWorkflow = false;
    }

    // Detect start of any block scalar (`key: |`, `key: >-`, `key: |2`, etc.)
    if (/:\s*[|>][+-]?\d*\s*(?:#.*)?$/.test(trimmed)) {
      blockScalarIndent = indent;
      continue;
    }

    // Top-level keys
    if (indent === 0) {
      const langMatch = trimmed.match(/^language\s*:\s*([^#\n]+)/);
      if (langMatch) {
        language = langMatch[1].trim().replace(/^['"]|['"]$/g, '');
        continue;
      }
      // Flow-style `workflow: { guardMode: block, ... }`
      const flowWf = trimmed.match(/^workflow\s*:\s*\{([\s\S]*)\}\s*(?:#.*)?$/);
      if (flowWf) {
        const inner = flowWf[1];
        const gmFlow = inner.match(/(?:^|[,\s])guardMode\s*:\s*([^,}\n]+)/i);
        if (gmFlow) checkGuardModeValue(gmFlow[1]);
        continue;
      }
      if (/^workflow\s*:\s*(?:#.*)?$/.test(trimmed)) {
        inWorkflow = true;
        workflowIndent = indent;
        continue;
      }
      continue;
    }

    // Inside `workflow:` block
    if (inWorkflow) {
      const gmMatch = trimmed.match(/^guardMode\s*:\s*(.*)$/i);
      if (gmMatch) {
        checkGuardModeValue(gmMatch[1]);
      }
    }
  }

  return { foundGuardMode, validGuardMode, invalidGuardModeRaw, language };
}

function readGuardSettings(repoRoot) {
  const configPath = path.join(repoRoot, 'specrule', 'config.yaml');
  const protocolPath = path.join(repoRoot, 'specrule', 'protocol.json');
  const proto = readProtocolFallback(protocolPath);
  // Immediately sync activeGuardMode BEFORE reading config.yaml so a read failure in `block` mode fails CLOSED!
  if (proto.mode) {
    activeGuardMode = proto.mode;
  }

  let raw = '';
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch (err) {
    if (proto.mode === 'block') {
      activeGuardMode = 'block';
      throw err;
    }
    return { mode: proto.mode ?? 'warn', message: proto.message };
  }

  const parsed = parseLiveConfigYaml(raw);
  let mode;
  if (parsed.foundGuardMode) {
    if (parsed.validGuardMode) {
      mode = parsed.validGuardMode;
    } else {
      // Explicit invalid `guardMode` in config.yaml -> NEVER fall back to stale protocol.json `off`!
      process.stderr.write(
        `[SpecRule Guard] Invalid workflow.guardMode "${parsed.invalidGuardModeRaw ?? ''}" in specrule/config.yaml; falling back to "warn".\n`
      );
      mode = proto.mode === 'block' ? 'block' : 'warn';
    }
  } else {
    mode = proto.mode ?? 'warn';
  }

  const isZh = parsed.language.toLowerCase().startsWith('zh');
  const defaultMessage = isZh
    ? '[SpecRule Guard] 检测到写入冲突目录。请将提案、设计与任务计划存放在 `specrule/changes/<change-id>/`，不要写入 `docs/plans/`、`docs/superplans/` 或 `openspec/changes/`。'
    : '[SpecRule Guard] Detected write to a conflicting plan/change path. Store all proposals, designs, delta specs, and micro-task plans strictly under `specrule/changes/<change-id>/` instead of `docs/plans/`, `docs/superplans/`, or `openspec/changes/`.';
  return { mode, message: proto.message || defaultMessage };
}

function extractTargetPath(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const input =
    payload.tool_input ??
    payload.toolInput ??
    payload.arguments ??
    payload.input ??
    null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return '';
  const candidates = [
    input.file_path,
    input.filePath,
    input.path,
    input.Path,
    input.TargetFile
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return c;
    }
  }
  return '';
}

function normalizeWinDriveCase(p) {
  if (process.platform !== 'win32') return p;
  return p.replace(/^[A-Z]:/, (m) => m.toLowerCase());
}

/**
 * Resolves `targetPath` segment-by-segment against `baseCwd`, handling:
 * - Windows drive-relative paths (`C:docs\plans\x.md` -> relative to `baseCwd` if same drive, else resolved on that drive)
 * - Symlinks/junctions resolved via `realpathSync.native` at every existing segment BEFORE any subsequent `..`
 * - Returns POSIX path relative to `repoRoot`'s realpath, or `null` if strictly outside the repository.
 */
function resolveRepoRelativePosix(repoRoot, baseCwd, rawTarget) {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;

  const repoReal = normalizeWinDriveCase(tryRealpath(repoRoot) ?? path.resolve(repoRoot));
  const cwdReal = normalizeWinDriveCase(tryRealpath(baseCwd) ?? path.resolve(baseCwd));

  let effectiveTarget = trimmed;
  if (process.platform === 'win32') {
    const driveRelMatch = effectiveTarget.match(/^([a-zA-Z]):(?![\\/])(.*)$/);
    if (driveRelMatch) {
      const targetDrive = driveRelMatch[1].toLowerCase();
      const cwdDriveMatch = cwdReal.match(/^([a-zA-Z]):/);
      if (cwdDriveMatch && cwdDriveMatch[1].toLowerCase() === targetDrive) {
        effectiveTarget = driveRelMatch[2] || '.';
      } else {
        effectiveTarget = path.resolve(effectiveTarget);
      }
    }
  }

  const isAbs = path.isAbsolute(effectiveTarget) || /^[a-zA-Z]:[\\/]/.test(effectiveTarget);
  let cur;
  let rest;
  if (isAbs) {
    const parsed = path.parse(effectiveTarget);
    cur = normalizeWinDriveCase(parsed.root);
    rest = effectiveTarget.slice(parsed.root.length);
  } else {
    cur = cwdReal;
    rest = effectiveTarget;
  }

  const segments = rest.split(/[\\/]+/);
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      const resolvedCur = tryRealpath(cur);
      if (resolvedCur) cur = normalizeWinDriveCase(resolvedCur);
      cur = path.dirname(cur);
      continue;
    }
    cur = path.join(cur, seg);
    const resolvedCur = tryRealpath(cur);
    if (resolvedCur) {
      cur = normalizeWinDriveCase(resolvedCur);
    }
  }

  const rel = path.relative(repoReal, cur);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return rel.split(path.sep).join('/');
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

async function readBoundedStdin(maxBytes) {
  if (process.stdin.isTTY) {
    return { raw: '', oversized: false, totalBytes: 0 };
  }
  const chunks = [];
  let totalBytes = 0;
  let oversized = false;
  for await (const chunk of process.stdin) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      oversized = true;
      try {
        process.stdin.destroy();
      } catch {
        // ignore
      }
      break;
    }
    chunks.push(buf);
  }
  return {
    raw: oversized ? '' : Buffer.concat(chunks).toString('utf8'),
    oversized,
    totalBytes
  };
}

async function main() {
  const repoRoot = findSpecRuleRoot(cwd);
  if (!repoRoot) return;

  const { mode, message } = readGuardSettings(repoRoot);
  activeGuardMode = mode;
  if (mode === 'off') return;

  const { raw, oversized, totalBytes } = await readBoundedStdin(MAX_STDIN_BYTES);
  if (oversized) {
    const overMsg = `[SpecRule Guard] PreToolUse payload exceeded 2MB safety limit (${totalBytes} bytes). For legitimate large writes, split the edit or set \`guardMode: warn\` in specrule/config.yaml.`;
    if (mode === 'block') {
      if (!plainMode) process.stderr.write(`${overMsg}\n`);
      emitBlock(overMsg);
    } else {
      process.stderr.write(`${overMsg}\n`);
    }
    return;
  }
  if (!raw.trim()) return;

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const errMsg = `[SpecRule Guard] Failed to parse PreToolUse hook payload: ${err instanceof Error ? err.message : String(err)}`;
    if (mode === 'block') {
      if (!plainMode) process.stderr.write(`${errMsg}\n`);
      emitBlock(errMsg);
    } else {
      process.stderr.write(`${errMsg}\n`);
    }
    return;
  }

  const targetPath = extractTargetPath(parsed);
  if (!targetPath) return;

  const repoRelPosix = resolveRepoRelativePosix(repoRoot, cwd, targetPath);
  if (!repoRelPosix) return; // Strictly outside repository -> never falsely block!

  const isConflicting = CONFLICTING_REL_PATTERNS.some((re) => re.test(repoRelPosix));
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
  if (activeGuardMode === 'block') {
    if (!plainMode) process.stderr.write(`${errMsg}\n`);
    emitBlock(errMsg);
    return;
  }
  process.stderr.write(`${errMsg}\n`);
  process.exit(0);
});
