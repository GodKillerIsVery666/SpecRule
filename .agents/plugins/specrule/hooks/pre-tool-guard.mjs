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

const READONLY_STORE_PATTERNS = [
  /^specrule\/\.stores(?:\/|$)/i,
  /^specrule\/stores\.lock$/i
];

let activeGuardMode = 'warn';

function tryRealpath(p) {
  try { return fs.realpathSync.native(p); } catch { return null; }
}

function walkUpForSpecRuleRoot(startDir) {
  let cur = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(cur, 'specrule', 'config.yaml'))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function findSpecRuleRoot(startDir) {
  const logicalHit = walkUpForSpecRuleRoot(startDir);
  if (logicalHit) return logicalHit;
  const realStart = tryRealpath(startDir);
  return realStart && realStart !== path.resolve(startDir) ? walkUpForSpecRuleRoot(realStart) : null;
}

function readProtocolFallback(protocolPath) {
  if (!fs.existsSync(protocolPath)) return { mode: null, message: '' };
  try {
    const parsed = JSON.parse(fs.readFileSync(protocolPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      const mode = parsed.guardMode === 'off' || parsed.guardMode === 'warn' || parsed.guardMode === 'block' ? parsed.guardMode : null;
      const message = typeof parsed.guardMessage === 'string' && parsed.guardMessage.trim() ? parsed.guardMessage.trim() : '';
      return { mode, message };
    }
  } catch { /* Ignore corrupt protocol.json */ }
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
  let guardDestructiveGit = false;
  let language = '';

  const checkGuardModeValue = (rawVal) => {
    foundGuardMode = true;
    const cleaned = rawVal.replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '').toLowerCase();
    if (cleaned === 'off' || cleaned === 'warn' || cleaned === 'block') validGuardMode = cleaned;
    else invalidGuardModeRaw = cleaned;
  };
  const checkDestructiveGitValue = (rawVal) => {
    const cleaned = rawVal.replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '').toLowerCase();
    if (cleaned === 'true') guardDestructiveGit = true;
    else if (cleaned === 'false') guardDestructiveGit = false;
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
      const flowWf = trimmed.match(/^workflow\s*:\s*\{([\s\S]*)\}\s*(?:#.*)?$/);
      if (flowWf) {
        const inner = flowWf[1];
        const gmFlow = inner.match(/(?:^|[,\s])guardMode\s*:\s*([^,}\n]+)/i);
        if (gmFlow) checkGuardModeValue(gmFlow[1]);
        const dgFlow = inner.match(/(?:^|[,\s])guardDestructiveGit\s*:\s*([^,}\n]+)/i);
        if (dgFlow) checkDestructiveGitValue(dgFlow[1]);
        continue;
      }
      if (/^workflow\s*:\s*(?:#.*)?$/.test(trimmed)) { inWorkflow = true; workflowIndent = indent; continue; }
      continue;
    }

    // Inside `workflow:` block
    if (inWorkflow) {
      const gmMatch = trimmed.match(/^guardMode\s*:\s*(.*)$/i);
      if (gmMatch) checkGuardModeValue(gmMatch[1]);
      const dgMatch = trimmed.match(/^guardDestructiveGit\s*:\s*(.*)$/i);
      if (dgMatch) checkDestructiveGitValue(dgMatch[1]);
    }
  }

  return { foundGuardMode, validGuardMode, invalidGuardModeRaw, guardDestructiveGit, language };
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
  const storeMessage = isZh
    ? '[SpecRule Guard] 检测到修改只读外部规范存储缓存（`specrule/.stores/` 或 `specrule/stores.lock`）。请勿直接编辑缓存文件；如需同步请运行 `specrule sync --stores`。'
    : '[SpecRule Guard] Detected write to read-only external spec store cache (`specrule/.stores/` or `specrule/stores.lock`). Do not edit cached store files directly; run `specrule sync --stores` to refresh.';
  const gitMessage = isZh
    ? '[SpecRule Guard] 检测到不可逆高危 Git 命令（`workflow.guardDestructiveGit: true`）。请改用安全命令（如 `git reset --soft`、`git clean -nd`、`git push --force-with-lease`、`git branch -d`）或由人工确认执行。'
    : '[SpecRule Guard] Detected destructive Git command (`workflow.guardDestructiveGit: true`). Prefer safe alternatives (`git reset --soft`, `git clean -nd`, `git push --force-with-lease`, `git branch -d`) or confirm manually.';
  return { mode, guardDestructiveGit: parsed.guardDestructiveGit, message: proto.message || defaultMessage, storeMessage, gitMessage };
}

function getToolInputObject(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const input = payload.tool_input ?? payload.toolInput ?? payload.arguments ?? payload.input ?? null;
  return input && typeof input === 'object' && !Array.isArray(input) ? input : null;
}

function extractTargetPaths(payload) {
  const input = getToolInputObject(payload);
  if (!input) return [];
  const results = [];
  const pushIfValid = (val) => { if (typeof val === 'string' && val.trim().length > 0) results.push(val); };
  for (const c of [input.file_path, input.filePath, input.path, input.Path, input.TargetFile, input.notebook_path, input.notebookPath]) pushIfValid(c);
  if (Array.isArray(input.edits)) {
    for (const item of input.edits) {
      if (item && typeof item === 'object') pushIfValid(item.file_path ?? item.filePath ?? item.path ?? item.Path);
    }
  }
  return results;
}

const READ_ONLY_TOOL_NAMES = new Set([
  'read', 'read_file', 'read_image', 'view', 'view_file', 'view_file_outline',
  'view_code_item', 'glob', 'grep', 'grep_search', 'find', 'find_by_name', 'ls', 'list_dir'
]);
const TEXT_EDITOR_TOOL_NAMES = new Set([
  'str_replace_editor', 'text_editor', 'text_editor_20250124', 'text_editor_20250429'
]);

const TEXT_EDITOR_SUBCOMMANDS = new Set(['view', 'create', 'str_replace', 'insert', 'undo_edit']);

function getNormalizedToolName(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  for (const cand of [payload.tool_name, payload.toolName, payload.tool]) {
    if (typeof cand === 'string' && cand.trim()) return cand.trim().toLowerCase();
  }
  return '';
}

function isReadOnlyToolCall(payload) {
  const toolName = getNormalizedToolName(payload);
  if (!toolName) return false;
  const input = getToolInputObject(payload);
  if (READ_ONLY_TOOL_NAMES.has(toolName)) {
    return !(input && (input.command || input.CommandLine || input.cmd || input.edits));
  }
  if (!TEXT_EDITOR_TOOL_NAMES.has(toolName)) return false;
  return typeof input?.command === 'string' && input.command.trim().toLowerCase() === 'view';
}

function extractShellCommand(payload) {
  const input = getToolInputObject(payload);
  if (!input) return '';
  if (
    TEXT_EDITOR_TOOL_NAMES.has(getNormalizedToolName(payload)) &&
    typeof input.command === 'string' &&
    TEXT_EDITOR_SUBCOMMANDS.has(input.command.trim().toLowerCase())
  ) {
    return '';
  }
  for (const c of [input.command, input.CommandLine, input.cmd, input.script]) {
    if (typeof c === 'string' && c.trim().length > 0) return c;
  }
  return '';
}

function classifyProtectedRel(repoRelPosix) {
  if (!repoRelPosix) return null;
  if (READONLY_STORE_PATTERNS.some((re) => re.test(repoRelPosix))) return 'store';
  if (CONFLICTING_REL_PATTERNS.some((re) => re.test(repoRelPosix))) return 'conflicting';
  return null;
}

/**
 * Quote-aware shell segment splitter (`;`, `&&`, `||`, `|`, standalone `&`, `\n`).
 * Preserves `>|` noclobber redirects and `&>` / `>&` / `<&` fd redirections intact.
 * Best-effort guardrail (not a sandbox); verify/archive diff gates provide the authoritative backstop.
 */
function splitShellSegments(command) {
  const segments = [];
  let cur = '';
  let quote = '';
  let escaped = false;
  const flush = () => { if (cur.trim()) segments.push(cur.trim()); cur = ''; };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (escaped) { cur += ch; escaped = false; continue; }
    if (quote === '"') {
      if (ch === '\\') { cur += ch; escaped = true; continue; }
      if (ch === '"') quote = '';
      cur += ch;
      continue;
    }
    if (quote === "'" || quote === '`') {
      if (ch === quote) quote = '';
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; cur += ch; continue; }
    if (ch === ';' || ch === '\n' || ch === '\r') { flush(); continue; }
    if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
      flush(); i++; continue;
    }
    // Preserve `>|` noclobber and `>&`/`<&`/`&>` fd redirections
    if (ch === '|') {
      if (i > 0 && command[i - 1] === '>') { cur += ch; continue; }
      flush(); continue;
    }
    if (ch === '&') {
      const prev = i > 0 ? command[i - 1] : '';
      const next = i + 1 < command.length ? command[i + 1] : '';
      if (prev === '>' || prev === '<' || next === '>') { cur += ch; continue; }
      flush(); continue;
    }
    cur += ch;
  }
  flush();
  return segments;
}

function tokenizeShellSegment(segment) {
  const tokens = [];
  let cur = '';
  let quote = '';
  let escaped = false;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (escaped) { cur += ch; escaped = false; continue; }
    if (quote === '"') {
      if (ch === '\\' && i + 1 < segment.length && (segment[i + 1] === '"' || segment[i + 1] === '\\')) {
        escaped = true; continue;
      }
      if (ch === '"') { quote = ''; continue; }
      cur += ch; continue;
    }
    if (quote === "'") {
      if (ch === "'") { quote = ''; continue; }
      cur += ch; continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (/\s/.test(ch)) { if (cur) { tokens.push(cur); cur = ''; } continue; }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

/**
 * Quote-aware output redirection scanner. Ignores `>` inside single/double/backtick quotes
 * (so `echo "a > docs/plans/x.md"` and `rg "foo > docs/plans/x.md"` NEVER false-positive),
 * while accurately capturing `>`, `>>`, `>|`, `&>`, `&>>`, `1>`, `2>`, and tight `123>file`.
 */
function extractRedirectionTargets(segment) {
  const targets = [];
  let quote = '';
  let escaped = false;
  const len = segment.length;

  for (let i = 0; i < len; i++) {
    const ch = segment[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') quote = '';
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = '';
      continue;
    }
    if (quote === '`') {
      if (ch === '`') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }

    let opEnd = -1;
    if (ch === '&' && segment[i + 1] === '>') {
      opEnd = segment[i + 2] === '>' ? i + 3 : i + 2;
    } else if (ch === '>') {
      if (segment[i + 1] === '&') {
        // Check if fd dup (`>&1`, `>&2`, `>&0`, `>&-`) vs zsh/bash `&` redirect
        let j = i + 2;
        while (j < len && /\s/.test(segment[j])) j++;
        if (j < len && /^[012-](?:[\s;|&]|$)/.test(segment.slice(j, j + 2))) {
          i = j;
          continue;
        }
        opEnd = i + 2;
      } else if (segment[i + 1] === '>' || segment[i + 1] === '|') {
        opEnd = i + 2;
      } else {
        opEnd = i + 1;
      }
    }

    if (opEnd === -1) continue;

    // Read the shell word immediately following the redirection operator
    let j = opEnd;
    while (j < len && /\s/.test(segment[j])) j++;
    if (j >= len) break;

    let word = '';
    if (segment[j] === '"' || segment[j] === "'") {
      const q = segment[j];
      j++;
      while (j < len) {
        if (q === '"' && segment[j] === '\\' && j + 1 < len) {
          word += segment[j + 1];
          j += 2;
          continue;
        }
        if (segment[j] === q) {
          j++;
          break;
        }
        word += segment[j];
        j++;
      }
    } else {
      while (j < len && !/[\s;|&<>]/.test(segment[j])) {
        word += segment[j];
        j++;
      }
    }

    if (word && !/^(?:\/dev\/null|nul|\$null)$/i.test(word)) {
      targets.push(word);
    }
    i = j - 1;
  }

  return targets;
}

/**
 * Extracts matching-quote string literals AND recursively unpacks nested opposite-quote
 * literals inside them (e.g. `node -e "fs.writeFileSync('docs/plans/x.md','x')"`).
 */
function extractNestedStringLiterals(text, depth = 0) {
  const found = [];
  if (depth > 3) return found;
  for (const m of text.matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'|`([^`]*)`/g)) {
    const val = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\\(["'\\])/g, '$1');
    if (val) {
      found.push(val);
      if (/['"`]/.test(val)) {
        for (const inner of extractNestedStringLiterals(val, depth + 1)) {
          found.push(inner);
        }
      }
    }
  }
  return found;
}

const SHELL_WRITE_VERBS = new Set([
  'tee', 'set-content', 'add-content', 'out-file', 'new-item', 'remove-item', 'clear-content',
  'copy-item', 'move-item', 'rename-item', 'cp', 'mv', 'rm', 'rmdir', 'del', 'erase',
  'touch', 'mkdir', 'md', 'ni', 'ri', 'sc', 'ac'
]);

const SHELL_WRAPPER_BINS = new Set([
  'bash', 'sh', 'zsh', 'dash', 'ash', 'ksh', 'cmd', 'cmd.exe',
  'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe'
]);

function checkCandidatePath(repoRoot, baseCwd, rawCandidate) {
  if (!rawCandidate) return null;
  let cleaned = rawCandidate.trim().replace(/^['"`]+|['"`]+$/g, '');
  if (!cleaned) return null;
  // Strip flag=value / -Path:value prefixes (e.g. --output=docs/plans/x.md or -Destination:docs\plans\x.md)
  const flagEq = cleaned.match(/^--?[A-Za-z][A-Za-z0-9_-]*[=:](.+)$/);
  if (flagEq) cleaned = flagEq[1].trim().replace(/^['"`]+|['"`]+$/g, '');
  if (!cleaned || cleaned.startsWith('-')) return null;
  const rel = resolveRepoRelativePosix(repoRoot, baseCwd, cleaned);
  const kind = classifyProtectedRel(rel);
  return kind ? { kind, target: rawCandidate } : null;
}

function inspectShellCommandForProtectedWrite(repoRoot, baseCwd, command, depth = 0) {
  if (depth > 3 || !command || !command.trim()) return null;
  const segments = splitShellSegments(command);
  for (const seg of segments) {
    if (!seg.trim()) continue;

    // 1. Quote-aware explicit output redirections (`>`, `>>`, `>|`, `&>`, `123>file`)
    //    (Even `specrule status >| docs/plans/a.md` is caught here, while `"a > docs/plans/x.md"` is ignored!)
    for (const target of extractRedirectionTargets(seg)) {
      const hit = checkCandidatePath(repoRoot, baseCwd, target);
      if (hit) return hit;
    }

    const tokens = tokenizeShellSegment(seg);
    if (tokens.length === 0) continue;

    // Advance past leading VAR=val assignments, `env`, `sudo`, `command`
    let idx = 0;
    while (idx < tokens.length) {
      const t = tokens[idx];
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t) || /^(?:env|sudo|command)$/i.test(t)) {
        idx++;
        continue;
      }
      break;
    }
    if (idx >= tokens.length) continue;

    const headRaw = tokens[idx];
    const head = path.basename(headRaw).toLowerCase();

    // Pure `specrule` / `npx specrule` segment with NO protected redirection -> allow!
    if (
      head === 'specrule' ||
      head === 'sr' ||
      (head === 'npx' && idx + 1 < tokens.length && /^(?:specrule|sr)$/i.test(tokens[idx + 1]))
    ) {
      continue;
    }

    const argTokens = tokens.slice(idx + 1);

    // 2. Recursive shell wrapper unwrapping (`bash -c`, `sh -c`, `cmd /c`, `powershell -Command`, `pwsh -c`)
    if (SHELL_WRAPPER_BINS.has(head)) {
      for (let ai = 0; ai < argTokens.length; ai++) {
        const flag = argTokens[ai].toLowerCase();
        if (
          (flag === '-c' ||
            flag === '-lc' ||
            flag === '/c' ||
            flag === '/k' ||
            flag === '-command' ||
            flag === '-cmd') &&
          ai + 1 < argTokens.length
        ) {
          const innerCmd = argTokens.slice(ai + 1).join(' ');
          const hit = inspectShellCommandForProtectedWrite(repoRoot, baseCwd, innerCmd, depth + 1);
          if (hit) return hit;
          break;
        }
      }
      continue;
    }

    const isCpLike = head === 'cp' || head === 'copy-item';
    const isSedInPlace =
      (head === 'sed' || head === 'perl') &&
      argTokens.some((a) => /^-i(?:$|\S)|^--in-place(?:=|$)/.test(a));
    const isInlineScriptWrite =
      (/^(?:python3?|py|node)(?:\.exe)?$/i.test(head) &&
        argTokens.some((a) => /^-[ce]$/.test(a)) &&
        /(?:open\s*\([^)]*['"][wax+]|writeFile|appendFile|rmSync|unlinkSync|mkdirSync|write_text|write_bytes|shutil\.|os\.(?:remove|unlink|rename|replace))/i.test(
          seg
        )) ||
      /\[(?:system\.)?io\.(?:file|directory)\]::(?:write|append|delete|move|copy|create)/i.test(seg);

    if (isCpLike) {
      // Check `-t <dir>`, `--target-directory=<dir>`, `-Destination <dir>`, `-Destination:<dir>`
      for (let ai = 0; ai < argTokens.length; ai++) {
        const a = argTokens[ai];
        const eqMatch = a.match(/^(?:--target-directory|-t|-dest(?:ination)?)[=:](.+)$/i);
        if (eqMatch) {
          const hit = checkCandidatePath(repoRoot, baseCwd, eqMatch[1]);
          if (hit) return hit;
          continue;
        }
        if (/^(?:--target-directory|-t|-dest(?:ination)?)$/i.test(a) && ai + 1 < argTokens.length) {
          const hit = checkCandidatePath(repoRoot, baseCwd, argTokens[ai + 1]);
          if (hit) return hit;
          ai++;
        }
      }
      // Standard positional `cp src... dest`: check last positional non-flag arg
      const nonFlags = argTokens.filter((a) => !a.startsWith('-'));
      if (nonFlags.length >= 2) {
        const hit = checkCandidatePath(repoRoot, baseCwd, nonFlags[nonFlags.length - 1]);
        if (hit) return hit;
      }
      continue;
    }

    if (SHELL_WRITE_VERBS.has(head) || isSedInPlace) {
      for (const tok of argTokens) {
        const hit = checkCandidatePath(repoRoot, baseCwd, tok);
        if (hit) return hit;
      }
      continue;
    }

    if (isInlineScriptWrite) {
      // Extract matching & nested quoted path literals (handles `node -e "fs.writeFileSync('docs/plans/x.md','x')"`)
      for (const lit of extractNestedStringLiterals(seg)) {
        const hit = checkCandidatePath(repoRoot, baseCwd, lit);
        if (hit) return hit;
      }
    }
  }
  return null;
}

function extractCommandSubstitutions(cmd) {
  const out = [];
  let sq = false, dq = false;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (ch === '\\' && !sq && i + 1 < cmd.length) { i++; continue; }
    if (ch === "'" && !dq) { sq = !sq; continue; }
    if (ch === '"' && !sq) { dq = !dq; continue; }
    if (sq) continue;
    if (ch === '$' && cmd[i + 1] === '(') {
      let d = 1, j = i + 2;
      while (j < cmd.length && d > 0) {
        if (cmd[j] === '\\' && j + 1 < cmd.length) { j += 2; continue; }
        if (cmd[j] === '(') d++; else if (cmd[j] === ')') d--;
        j++;
      }
      if (d === 0) out.push(cmd.slice(i + 2, j - 1));
      i = j - 1;
    } else if (ch === '`') {
      let j = i + 1;
      while (j < cmd.length && cmd[j] !== '`') j += cmd[j] === '\\' && j + 1 < cmd.length ? 2 : 1;
      if (j < cmd.length) out.push(cmd.slice(i + 1, j));
      i = j;
    }
  }
  return out;
}

function inspectDestructiveGitCommand(command, depth = 0) {
  if (depth > 3 || !command || !command.trim()) return null;
  for (const sub of extractCommandSubstitutions(command)) {
    const hit = inspectDestructiveGitCommand(sub, depth + 1);
    if (hit) return hit;
  }
  for (const seg of splitShellSegments(command)) {
    const tokens = tokenizeShellSegment(seg);
    let idx = 0;
    while (idx < tokens.length) {
      const t = tokens[idx];
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) { idx++; continue; }
      const low = t.toLowerCase();
      if (low === 'env' || low === 'sudo' || low === 'command') {
        idx++;
        while (idx < tokens.length && tokens[idx].startsWith('-')) {
          const f = tokens[idx++];
          if (f === '--') break;
          if (low === 'env' && (f === '-S' || f === '--split-string' || f.startsWith('--split-string='))) {
            const inner = f.startsWith('--split-string=') ? [f.slice(15), ...tokens.slice(idx)].join(' ') : tokens.slice(idx).join(' ');
            const hit = inspectDestructiveGitCommand(inner, depth + 1);
            if (hit) return hit;
            idx = tokens.length;
            break;
          }
          if ((low === 'env' && /^(?:-[uC]|--unset|--chdir)$/.test(f)) || (low === 'sudo' && /^(?:-[ugChpt]|--user|--group)$/.test(f))) idx++;
        }
        continue;
      }
      break;
    }
    if (idx >= tokens.length) continue;
    const head = path.basename(tokens[idx]).toLowerCase();
    const args = tokens.slice(idx + 1);
    if (SHELL_WRAPPER_BINS.has(head)) {
      for (let ai = 0; ai < args.length; ai++) {
        if (/^(?:-[A-Za-z]*c[A-Za-z]*|\/[ck]|-command|-cmd)$/i.test(args[ai]) && ai + 1 < args.length) {
          const hit = inspectDestructiveGitCommand(args.slice(ai + 1).join(' '), depth + 1);
          if (hit) return hit;
          break;
        }
      }
      continue;
    }
    if (head !== 'git' && head !== 'git.exe') continue;
    let gi = 0;
    while (gi < args.length) {
      const a = args[gi];
      if (/^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/.test(a)) { gi += 2; continue; }
      if (a.startsWith('-')) { gi++; continue; }
      break;
    }
    if (gi >= args.length) continue;
    const sub = args[gi].toLowerCase();
    const subArgs = args.slice(gi + 1);
    const dd = subArgs.indexOf('--');
    const optArgs = dd === -1 ? subArgs : subArgs.slice(0, dd);
    if (sub === 'reset' && optArgs.includes('--hard')) return { kind: 'git', target: seg };
    if (sub === 'clean') {
      const isDry = optArgs.some((a) => a === '--dry-run' || /^-[A-Za-z]*n[A-Za-z]*$/.test(a));
      const isForce = optArgs.some((a) => a === '--force' || /^-[A-Za-z]*f[A-Za-z]*$/.test(a));
      if (isForce && !isDry) return { kind: 'git', target: seg };
    }
    if (sub === 'push') {
      if (optArgs.some((a) => a === '--force' || /^-[A-Za-z]*f[A-Za-z]*$/.test(a))) return { kind: 'git', target: seg };
      const posArgs = [];
      for (let pi = 0; pi < optArgs.length; pi++) {
        const a = optArgs[pi];
        if (/^(?:-o|--push-option|--repo|--receive-pack|--exec)$/.test(a)) { pi++; continue; }
        if (!a.startsWith('-')) posArgs.push(a);
      }
      if (dd !== -1) posArgs.push(...subArgs.slice(dd + 1));
      if (posArgs.some((a) => /^\+\S/.test(a))) return { kind: 'git', target: seg };
    }
    if (sub === 'branch') {
      const hasUpperD = optArgs.some((a) => /^-[A-Za-z]*D[A-Za-z]*$/.test(a));
      const hasDel = optArgs.some((a) => a === '--delete' || /^-[A-Za-z]*d[A-Za-z]*$/.test(a));
      const hasForce = optArgs.some((a) => a === '--force' || /^-[A-Za-z]*f[A-Za-z]*$/.test(a));
      if (hasUpperD || (hasDel && hasForce)) return { kind: 'git', target: seg };
    }
  }
  return null;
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
  if (plainMode) { process.stderr.write(`${reason}\n`); process.exit(2); }
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })}\n`);
}

async function readBoundedStdin(maxBytes) {
  if (process.stdin.isTTY) return { raw: '', oversized: false, totalBytes: 0 };
  const chunks = [];
  let totalBytes = 0, oversized = false;
  for await (const chunk of process.stdin) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      oversized = true;
      try { process.stdin.destroy(); } catch {}
      break;
    }
    chunks.push(buf);
  }
  return { raw: oversized ? '' : Buffer.concat(chunks).toString('utf8'), oversized, totalBytes };
}

async function main() {
  const repoRoot = findSpecRuleRoot(cwd);
  if (!repoRoot) return;

  const { mode, guardDestructiveGit, message, storeMessage, gitMessage } = readGuardSettings(repoRoot);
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

  if (isReadOnlyToolCall(parsed)) return;

  let hit = null;
  const targetPaths = extractTargetPaths(parsed);
  for (const targetPath of targetPaths) {
    const repoRelPosix = resolveRepoRelativePosix(repoRoot, cwd, targetPath);
    const kind = classifyProtectedRel(repoRelPosix);
    if (kind) {
      hit = { kind, target: targetPath };
      break;
    }
  }
  if (!hit) {
    const shellCmd = extractShellCommand(parsed);
    if (shellCmd) {
      hit = inspectShellCommandForProtectedWrite(repoRoot, cwd, shellCmd);
      if (!hit && guardDestructiveGit) hit = inspectDestructiveGitCommand(shellCmd);
    }
  }
  if (!hit) return;

  const baseMsg = hit.kind === 'store' ? storeMessage : hit.kind === 'git' ? gitMessage : message;
  const detail = `${baseMsg} (Target: "${hit.target}")`;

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
