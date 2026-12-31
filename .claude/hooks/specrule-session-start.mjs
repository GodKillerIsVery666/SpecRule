#!/usr/bin/env node
/**
 * SpecRule cross-platform SessionStart hook (Windows / macOS / Linux).
 * - Locates the nearest ancestor repo root containing `specrule/config.yaml` via both logical
 *   and `realpathSync.native` paths with cycle protection (supports Monorepo subdirs and symlinks/junctions).
 * - Parses live `specrule/config.yaml` directly (indentation-, sequence-block-scalar-, and multiline-flow-aware,
 *   strict allowlist to prevent prompt injection and eliminate same-mtime stale `protocol.json` caching).
 * - Injects a compact (<250 token) dynamic state card listing active changes, mode, task progress,
 *   living-spec invariants (skipping CommonMark fenced code blocks & safe HTML comments on fallback),
 *   and autoPromptFlow cue.
 */
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const plainMode = process.argv.includes('--plain');
const MAX_CHANGES_SHOWN = 10;
const STALE_CHANGE_MS = 60 * 60 * 1000;
const VALID_LANGUAGES = new Set(['zh-CN', 'en', 'auto']);

function tryRealpath(p) {
  try { return fs.realpathSync.native(p); } catch { return null; }
}

function isRealInsideRoot(rootReal, targetReal) {
  const norm = (p) => (process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p);
  const r = path.resolve(norm(rootReal));
  const t = path.resolve(norm(targetReal));
  const fold = process.platform === 'win32' || process.platform === 'darwin';
  const cr = fold ? r.toLowerCase() : r;
  const ct = fold ? t.toLowerCase() : t;
  return ct === cr || ct.startsWith(cr.endsWith(path.sep) ? cr : cr + path.sep);
}

function readSafeRepoText(rootDir, relSegments, maxBytes = 32768) {
  const rootReal = tryRealpath(rootDir);
  if (!rootReal) return null;
  let cur = path.resolve(rootDir);
  let leafStat = null;
  for (let i = 0; i < relSegments.length; i++) {
    cur = path.join(cur, relSegments[i]);
    let lst;
    try { lst = fs.lstatSync(cur); } catch { return null; }
    if (lst.isSymbolicLink()) return null;
    const isLeaf = i === relSegments.length - 1;
    if (isLeaf ? !lst.isFile() : !lst.isDirectory()) return null;
    if (isLeaf) leafStat = lst;
    const realCur = tryRealpath(cur);
    if (!realCur || !isRealInsideRoot(rootReal, realCur)) return null;
  }
  try {
    const flags =
      process.platform === 'win32'
        ? fs.constants.O_RDONLY
        : fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
    const fd = fs.openSync(cur, flags);
    try {
      const fst = fs.fstatSync(fd);
      if (!fst.isFile() || !leafStat || fst.dev !== leafStat.dev || fst.ino !== leafStat.ino) return null;
      const buf = Buffer.alloc(Math.min(fst.size, maxBytes));
      return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

function summarizeWorkingAgreements(rootDir) {
  const H2_AGREE = /^##\s+(?:Working\s+Agreements?|Hard\s+Constraints?|Engineering\s+Conventions?(?:\s*&\s*Guardrails?)?|Conventions?|Agreements?|用户硬约定|工作约定|协作约定|工程约定与硬约束|工程约束与编码规范|工程约定|硬约束)\s*$/i;
  const CTRL = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]|\x9b[0-9;?]*[ -/]*[@-~]|[\x00-\x1f\x7f-\x9f]/g;
  const INVIS = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u{E0000}-\u{E007F}]/gu;
  const items = [];
  const seen = new Set();
  const extract = (raw, tag, allowFallback) => {
    const lines = stripFencedCodeAndComments(raw.replace(/^\uFEFF/, '')).split('\n');
    const scoped = [], all = [];
    let inSec = false, sawSec = false;
    for (const line of lines) {
      if (H2_AGREE.test(line)) { inSec = true; sawSec = true; continue; }
      if (/^##\s+/.test(line)) { inSec = false; continue; }
      const m = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+?)\s*$/);
      if (!m) continue;
      const clean = m[1].replace(CTRL, ' ').replace(INVIS, '').replace(/\|/g, '¦').replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      all.push(clean);
      if (inSec) scoped.push(clean);
    }
    for (const text of (sawSec ? scoped : allowFallback ? all : [])) {
      const key = text.normalize('NFKC').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(`[${tag}] ${text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text}`);
      if (items.length >= 6) return;
    }
  };
  const localMd = readSafeRepoText(rootDir, ['specrule', 'local-rules.md']);
  if (localMd !== null) extract(localMd, 'local', true);
  if (items.length < 6) {
    const projMd = readSafeRepoText(rootDir, ['specrule', 'project.md']);
    if (projMd !== null) extract(projMd, 'project', false);
  }
  return items;
}

function walkUpForSpecRuleRoot(startDir) {
  let cur = path.resolve(startDir);
  const visited = new Set();
  while (true) {
    const key = process.platform === 'win32' ? cur.toLowerCase() : cur;
    if (visited.has(key)) return null;
    visited.add(key);

    const cfgCandidate = path.join(cur, 'specrule', 'config.yaml');
    try {
      if (fs.existsSync(cfgCandidate) && fs.statSync(cfgCandidate).isFile()) {
        return cur;
      }
    } catch {
      // Ignore unreadable candidate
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

function stripYamlCommentAndQuotes(rawVal) {
  const val = rawVal.trim();
  if (!val) return '';
  if (val.startsWith('"') || val.startsWith("'")) {
    const quote = val[0];
    const endIdx = val.indexOf(quote, 1);
    if (endIdx === -1) return '';
    const trailing = val.slice(endIdx + 1).trim();
    // Reject non-comment trailing garbage after closing quote (`'en' garbage`)
    if (trailing && !trailing.startsWith('#')) return '';
    return val.slice(1, endIdx).trim();
  }
  const unquoted = val.replace(/\s+#.*$/, '').trim();
  if (unquoted.includes('"') || unquoted.includes("'")) return '';
  return unquoted;
}

/**
 * Indentation-, sequence-block-scalar-, and multiline-flow-aware live parser for `specrule/config.yaml`.
 * Enforces strict allowlists on `language`, `defaultMode`, and `autoPromptFlow`
 * so block-scalar or arbitrary YAML values can never inject prompt text.
 */
function parseLiveConfigYaml(raw) {
  const cleanedRaw = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  const lines = cleanedRaw.replace(/\r\n/g, '\n').split('\n');
  let blockScalarIndent = null;
  let inWorkflow = false;
  let workflowIndent = -1;
  let inWorkflowFlow = false;
  let workflowFlowBuf = '';

  let language = null;
  let defaultMode = null;
  let autoPromptFlow = null;

  const acceptLanguage = (rawVal) => { const c = stripYamlCommentAndQuotes(rawVal); if (VALID_LANGUAGES.has(c)) language = c; };
  const acceptDefaultMode = (rawVal) => { const c = stripYamlCommentAndQuotes(rawVal).toLowerCase(); if (c === 'full' || c === 'quick') defaultMode = c; };
  const acceptAutoPromptFlow = (rawVal) => { const c = stripYamlCommentAndQuotes(rawVal).toLowerCase(); if (c === 'true') autoPromptFlow = true; else if (c === 'false') autoPromptFlow = false; };
  const parseWorkflowFlow = (flowText) => {
    const inner = flowText.replace(/^\{|\}$/g, '');
    const apfFlow = inner.match(/(?:^|[,{\s])autoPromptFlow\s*:\s*([^,}#]+)/);
    if (apfFlow) acceptAutoPromptFlow(apfFlow[1] ?? '');
    const dmFlow = inner.match(/(?:^|[,{\s])defaultMode\s*:\s*([^,}#]+)/);
    if (dmFlow) acceptDefaultMode(dmFlow[1] ?? '');
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;

    if (blockScalarIndent !== null) {
      if (indent > blockScalarIndent) continue;
      blockScalarIndent = null;
    }

    if (inWorkflowFlow) {
      const noComment = rawLine.replace(/\s+#.*$/, '');
      const closeBrace = noComment.indexOf('}');
      if (closeBrace !== -1) {
        workflowFlowBuf += ' ' + noComment.slice(0, closeBrace + 1);
        parseWorkflowFlow(workflowFlowBuf);
        inWorkflowFlow = false;
        workflowFlowBuf = '';
      } else {
        workflowFlowBuf += ' ' + noComment;
      }
      continue;
    }

    if (inWorkflow && indent <= workflowIndent) {
      inWorkflow = false;
      workflowIndent = -1;
    }

    // Detect YAML mapping OR sequence-item block scalar opener (`key: |`, `- |`, `- >-`, etc.)
    const scalarMatch =
      rawLine.match(/^[ \t]*[^#:\s][^:]*:[ \t]*[|>][0-9+-]*(?:[ \t]+#.*)?$/) ||
      rawLine.match(/^[ \t]*-[ \t]+[|>][0-9+-]*(?:[ \t]+#.*)?$/);
    if (scalarMatch) {
      blockScalarIndent = indent;
      continue;
    }

    if (indent === 0) {
      const langM = rawLine.match(/^language\s*:\s*(.*)$/);
      if (langM) { acceptLanguage(langM[1] ?? ''); continue; }
      const modeM = rawLine.match(/^defaultMode\s*:\s*(.*)$/);
      if (modeM) { acceptDefaultMode(modeM[1] ?? ''); continue; }
      const wfM = rawLine.match(/^workflow\s*:\s*(.*)$/);
      if (wfM) {
        const rest = (wfM[1] ?? '').trim();
        if (rest.startsWith('{')) {
          const noComment = rest.replace(/\s+#.*$/, '');
          const closeBrace = noComment.indexOf('}');
          if (closeBrace !== -1) parseWorkflowFlow(noComment.slice(0, closeBrace + 1));
          else { inWorkflowFlow = true; workflowFlowBuf = noComment; }
        } else if (!rest || rest.startsWith('#')) { inWorkflow = true; workflowIndent = indent; }
        continue;
      }
    } else if (inWorkflow) {
      const apfM = rawLine.match(/^[ \t]+autoPromptFlow\s*:\s*(.*)$/);
      if (apfM) { acceptAutoPromptFlow(apfM[1] ?? ''); continue; }
      const dmM = rawLine.match(/^[ \t]+defaultMode\s*:\s*(.*)$/);
      if (dmM) { acceptDefaultMode(dmM[1] ?? ''); continue; }
    }
  }

  return { language, defaultMode, autoPromptFlow };
}

function readProtocol(rootDir) {
  const configPath = path.join(rootDir, 'specrule', 'config.yaml');
  const protocolPath = path.join(rootDir, 'specrule', 'protocol.json');

  let protoParsed = null;
  let protocolStale = false;
  if (fs.existsSync(protocolPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(protocolPath, 'utf8'));
      if (parsed && typeof parsed === 'object') protoParsed = parsed;
    } catch {}
  }

  let live = { language: null, defaultMode: null, autoPromptFlow: null };
  let configReadOk = false;
  try {
    live = parseLiveConfigYaml(fs.readFileSync(configPath, 'utf8'));
    configReadOk = true;
  } catch {}

  const protoLang = protoParsed && typeof protoParsed.language === 'string' && VALID_LANGUAGES.has(protoParsed.language) ? protoParsed.language : null;
  const protoMode = protoParsed && (protoParsed.defaultMode === 'full' || protoParsed.defaultMode === 'quick') ? protoParsed.defaultMode : null;
  const protoAutoPrompt = protoParsed && typeof protoParsed.autoPromptFlow === 'boolean' ? protoParsed.autoPromptFlow : null;
  const language = configReadOk ? (live.language ?? 'auto') : (protoLang ?? 'auto');
  const defaultMode = configReadOk ? (live.defaultMode ?? 'full') : (protoMode ?? 'full');
  const autoPromptFlow = configReadOk ? (live.autoPromptFlow ?? true) : (protoAutoPrompt ?? true);

  if (protoParsed) {
    if ((protoLang && protoLang !== language) || (protoMode && protoMode !== defaultMode) || (protoAutoPrompt !== null && protoAutoPrompt !== autoPromptFlow)) {
      protocolStale = true;
    } else {
      try { if (fs.statSync(configPath).mtimeMs > fs.statSync(protocolPath).mtimeMs) protocolStale = true; } catch {}
    }
  }

  return { language, defaultMode, autoPromptFlow, protocolStale };
}

function summarizeActiveChanges(dir) {
  if (!fs.existsSync(dir)) return { shown: [], stale: [], overflow: 0, activeDirs: [] };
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
      try {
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
      } catch {
        // Ignore unreadable metadata
      }
    }
    if (i < MAX_CHANGES_SHOWN) {
      const tasksPath = path.join(changeRoot, 'tasks.md');
      if (fs.existsSync(tasksPath)) {
        try {
          const raw = fs.readFileSync(tasksPath, 'utf8');
          const all = raw.match(/^\s*[-*]\s+\[[ xX]\]/gm) ?? [];
          const done = raw.match(/^\s*[-*]\s+\[[xX]\]/gm) ?? [];
          if (all.length > 0) {
            shown.push(`${name}[${mode}](${done.length}/${all.length})`);
            continue;
          }
        } catch {
          // Ignore unreadable tasks
        }
      }
      shown.push(`${name}[${mode}]`);
    }
  }

  return { shown, stale, overflow: Math.max(0, dirs.length - MAX_CHANGES_SHOWN), activeDirs: dirs };
}

const FENCE_SENTINEL = '\u0000SR_FENCE\u0000';

/**
 * Mirrors `src/core/markdown-fence.ts` (`computeFencedLineMask` + `stripHtmlCommentsOutsideCode`)
 * so fallback invariant extraction never closes fences prematurely and never lets inline/cross-fence
 * HTML comments swallow real invariants.
 */
function stripFencedCodeAndComments(markdown) {
  const lines = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  let openChar = null;
  let openLen = 0;
  let openBq = 0;
  let openListIndent = 0;
  const maskedLines = [];

  const stripOutside = (rawLine) => {
    let s = rawLine;
    let bq = 0;
    let listIndent = 0;
    while (true) {
      const m = s.match(/^ {0,3}>[ \t]?/);
      if (!m) break;
      bq++;
      s = s.slice(m[0].length);
    }
    const listM = s.match(/^( {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+)/);
    if (listM && /^ {0,3}(?:`{3,}|~{3,})/.test(s.slice(listM[1].length))) {
      listIndent = listM[1].length;
      s = s.slice(listM[1].length);
    }
    return { content: s, bq, listIndent };
  };

  const stripExactBq = (rawLine, maxBq) => {
    let s = rawLine;
    let depth = 0;
    while (depth < maxBq) {
      const m = s.match(/^ {0,3}>[ \t]?/);
      if (!m) break;
      depth++;
      s = s.slice(m[0].length);
    }
    return { remaining: s, depth };
  };

  const stripUpToSpaces = (s, maxSpaces) => {
    let k = 0;
    while (k < s.length && k < maxSpaces && s[k] === ' ') k++;
    return s.slice(k);
  };

  for (const rawLine of lines) {
    if (openChar === null) {
      const { content, bq, listIndent } = stripOutside(rawLine);
      const openM = content.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (openM && !(openM[1][0] === '`' && (openM[2] ?? '').includes('`'))) {
        openChar = openM[1][0];
        openLen = openM[1].length;
        openBq = bq;
        openListIndent = listIndent;
        maskedLines.push(FENCE_SENTINEL);
        continue;
      }
      maskedLines.push(rawLine);
      continue;
    }

    const { remaining, depth } = stripExactBq(rawLine, openBq);
    if (openBq > 0 && depth < openBq && rawLine.trim() !== '') {
      openChar = null;
      openLen = 0;
      openBq = 0;
      openListIndent = 0;
      const { content, bq, listIndent } = stripOutside(rawLine);
      const retryM = content.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (retryM && !(retryM[1][0] === '`' && (retryM[2] ?? '').includes('`'))) {
        openChar = retryM[1][0];
        openLen = retryM[1].length;
        openBq = bq;
        openListIndent = listIndent;
        maskedLines.push(FENCE_SENTINEL);
        continue;
      }
      maskedLines.push(rawLine);
      continue;
    }

    maskedLines.push(FENCE_SENTINEL);
    const closeTarget = openListIndent > 0 ? stripUpToSpaces(remaining, openListIndent) : remaining;
    const closeM = closeTarget.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
    if (closeM && closeM[1][0] === openChar && closeM[1].length >= openLen) {
      openChar = null;
      openLen = 0;
      openBq = 0;
      openListIndent = 0;
    }
  }

  const text = maskedLines.join('\n');
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith(FENCE_SENTINEL, i)) {
      i += FENCE_SENTINEL.length;
      continue;
    }
    if (text[i] === '\\' && i + 1 < text.length && text[i + 1] === '`') {
      out += '\\`';
      i += 2;
      continue;
    }
    if (text[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < text.length && text[i + tickLen] === '`') tickLen++;
      const delim = '`'.repeat(tickLen);
      const paraBreak = text.indexOf('\n\n', i + tickLen);
      const limit = paraBreak === -1 ? text.length : paraBreak;
      let search = i + tickLen;
      let closeIdx = -1;
      while (search < limit) {
        const hit = text.indexOf(delim, search);
        if (hit === -1 || hit >= limit) break;
        const prevTick = hit > 0 && text[hit - 1] === '`';
        const nextTick = hit + tickLen < text.length && text[hit + tickLen] === '`';
        if (!prevTick && !nextTick) {
          closeIdx = hit;
          break;
        }
        search = hit + 1;
      }
      if (closeIdx !== -1) {
        const slice = text.slice(i, closeIdx + tickLen);
        if (!slice.includes(FENCE_SENTINEL)) {
          out += slice;
          i = closeIdx + tickLen;
          continue;
        }
      }
      out += delim;
      i += tickLen;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const closeIdx = text.indexOf('-->', i + 4);
      const fenceIdx = text.indexOf(FENCE_SENTINEL, i + 4);
      if (closeIdx !== -1 && (fenceIdx === -1 || closeIdx < fenceIdx)) {
        out += text.slice(i, closeIdx + 3).replace(/[^\n]/g, '');
        i = closeIdx + 3;
        continue;
      }
    }
    out += text[i];
    i++;
  }

  return out;
}

function collectActiveChangeHints(rootDir, activeDirs) {
  const priorityCaps = new Set();
  const mentionedPaths = new Set();
  const changesDir = path.join(rootDir, 'specrule', 'changes');
  for (const id of activeDirs.slice(0, MAX_CHANGES_SHOWN)) {
    const chgDir = path.join(changesDir, id);
    const deltaSpecsDir = path.join(chgDir, 'specs');
    try {
      if (fs.existsSync(deltaSpecsDir)) {
        for (const e of fs.readdirSync(deltaSpecsDir, { withFileTypes: true })) {
          if (e.isDirectory() && !e.name.startsWith('.')) priorityCaps.add(e.name);
        }
      }
    } catch {
      // Ignore unreadable delta specs dir
    }
    for (const doc of ['spec.md', 'proposal.md']) {
      const p = path.join(chgDir, doc);
      try {
        if (!fs.existsSync(p)) continue;
        const text = fs.readFileSync(p, 'utf8').slice(0, 8192);
        // Linear O(n) tokenization: never backtracks on slash chains and ignores URLs (`://`)
        for (const rawTok of text.split(/[\s`"'\[\](){}<>,;!?|]+/)) {
          if (!rawTok || rawTok.includes('://') || !rawTok.includes('/')) continue;
          const rel = rawTok
            .replace(/^[:.]+(?=\/)/, '')
            .replace(/^:+|:+$/g, '')
            .replace(/^\.\//, '')
            .replace(/\.+$/, '')
            .replace(/\\/g, '/')
            .toLowerCase();
          if (
            rel.startsWith('specrule/') ||
            rel.startsWith('/') ||
            rel.includes(':') ||
            rel.includes('..') ||
            !/^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+\.[a-z0-9]{1,10}$/.test(rel)
          ) {
            continue;
          }
          mentionedPaths.add(rel);
        }
      } catch {
        // Ignore unreadable doc
      }
    }
  }
  return { priorityCaps, mentionedPaths };
}

function summarizeTopInvariants(rootDir, activeDirs = []) {
  const indexPath = path.join(rootDir, 'specrule', 'spec-index.json');
  const { priorityCaps, mentionedPaths } = collectActiveChangeHints(rootDir, activeDirs);
  const invs = [];
  if (fs.existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      const caps = parsed && parsed.capabilities ? Object.values(parsed.capabilities) : [];
      const prioritized = [];
      const others = [];
      for (const entry of caps) {
        if (!entry || !Array.isArray(entry.invariants) || !entry.invariants[0]) continue;
        const isPriority =
          priorityCaps.has(entry.capability) ||
          (mentionedPaths.size > 0 &&
            ((Array.isArray(entry.paths) &&
              entry.paths.some((p) => mentionedPaths.has(String(p).toLowerCase()))) ||
              (Array.isArray(entry.aliases) &&
                entry.aliases.some((a) => mentionedPaths.has(String(a).toLowerCase()))) ||
              (Array.isArray(entry.dirPrefixes) &&
                entry.dirPrefixes.some((dp) => {
                  const low = String(dp ?? '').trim().toLowerCase();
                  if (!low) return false;
                  for (const mp of mentionedPaths) {
                    if (mp.startsWith(low)) return true;
                  }
                  return false;
                }))));
        if (isPriority) prioritized.push(entry);
        else others.push(entry);
      }
      const maxShown = Math.min(6, Math.max(4, prioritized.length));
      for (const entry of [...prioritized, ...others]) {
        invs.push(`[${entry.capability}] ${String(entry.invariants[0]).slice(0, 90)}`);
        if (invs.length >= maxShown) break;
      }
    } catch {
      // Corrupt spec-index.json -> fall back to living specs below
    }
  }
  if (invs.length === 0) {
    const specsDir = path.join(rootDir, 'specrule', 'specs');
    if (fs.existsSync(specsDir)) {
      try {
        const capDirs = fs
          .readdirSync(specsDir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
          .sort((a, b) => Number(priorityCaps.has(b)) - Number(priorityCaps.has(a)) || a.localeCompare(b));
        const maxShown = Math.min(6, Math.max(4, priorityCaps.size));
        for (const capName of capDirs) {
          const sp = path.join(specsDir, capName, 'spec.md');
          if (!fs.existsSync(sp)) continue;
          const raw = fs.readFileSync(sp, 'utf8');
          const unmasked = stripFencedCodeAndComments(raw);
          const invMatch = unmasked.match(/^###\s+(?:Invariant|不变量)\s*[:：]?\s*(.+)$/im);
          const fallbackMatch =
            invMatch ?? unmasked.match(/^###\s+(?:Requirement|需求)\s*[:：]?\s*(.+)$/im);
          if (fallbackMatch) {
            invs.push(`[${capName}] ${fallbackMatch[1].trim().slice(0, 90)}`);
          }
          if (invs.length >= maxShown) break;
        }
      } catch {
        // Ignore unreadable specs
      }
    }
  }
  return invs;
}

function buildDynamicCard() {
  const rootDir = findSpecRuleRoot(cwd);
  if (!rootDir) {
    return '[SpecRule] Skills available. Run `specrule init` to enable in this repo, or load `specrule-using`.';
  }

  const proto = readProtocol(rootDir);
  const changesDir = path.join(rootDir, 'specrule', 'changes');
  const { shown, stale, overflow, activeDirs } = summarizeActiveChanges(changesDir);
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

  const topInvs = summarizeTopInvariants(rootDir, activeDirs);
  const workingAgreements = summarizeWorkingAgreements(rootDir);
  const lines = [
    `[SpecRule Active] lang=${langHint} | defaultMode=${proto.defaultMode}`,
    `- Active changes: ${changesText}`,
    '- Fast SDD+TDD flow (NO need to read sub-SKILL files): quick = `new <id> --mode quick` -> fill 10-line spec.md -> [S1]/[S2] tests + code -> `finish <id>` | full = `new <id> --mode full --no-tasks -c <cap>` -> proposal(<=15L) + spec([S1]/[S2]/Invariant) -> `verify <id> --red --test <file>` -> implement -> `finish <id>` (strict adds 1 blind probe via `specrule probe <id>`).'
  ];
  if (workingAgreements.length > 0) {
    lines.push(`- Working Agreements (MUST follow): ${workingAgreements.join(' | ')}`);
  }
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
