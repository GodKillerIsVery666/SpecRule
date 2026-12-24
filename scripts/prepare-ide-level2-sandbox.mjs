#!/usr/bin/env node
/**
 * Human-in-the-Loop 60-Second GUI IDE Level-2 Verification Sandbox Harness
 *
 * Strictly prepares an isolated temporary Git repository and verifies SHA-256 checksums +
 * non-destructive rule preservation for GUI/CLI IDE adapters (`trae`, `cursor`, `windsurf`, `copilot`, `qoder`, `lingma`, `dsh`, `zcode`).
 * NEVER automates GUI clicks, NEVER fakes screenshots, and NEVER mutates `src/adapters/registry.ts`.
 *
 * Usage:
 *   node scripts/prepare-ide-level2-sandbox.mjs --tool <trae|cursor|windsurf|copilot|qoder|lingma|dsh|zcode> [--dir <path>]
 *   node scripts/prepare-ide-level2-sandbox.mjs --verify <sandboxDir>
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = fs.realpathSync.native(path.resolve(__dirname, '..'));
const cliBin = path.join(repoRoot, 'bin', 'specrule.js');
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

const ALLOWED_TOOLS = Object.freeze({
  trae: {
    displayName: 'Trae / Trae CN',
    customRuleRel: '.trae/rules/user-custom.md',
    managedPaths: ['.trae/rules/specrule.md', '.trae/skills', '.trae/commands']
  },
  cursor: {
    displayName: 'Cursor',
    customRuleRel: '.cursor/rules/user-custom.mdc',
    managedPaths: ['.cursor/rules/specrule.mdc', '.cursor/skills', '.cursor/commands']
  },
  windsurf: {
    displayName: 'Windsurf',
    customRuleRel: '.windsurf/rules/user-custom.md',
    managedPaths: ['.windsurf/rules/specrule.md', '.windsurf/skills', '.windsurf/workflows']
  },
  copilot: {
    displayName: 'GitHub Copilot',
    customRuleRel: '.github/instructions/user-custom.instructions.md',
    managedPaths: ['.github/copilot-instructions.md', '.github/skills', '.github/prompts']
  },
  qoder: {
    displayName: 'Qoder',
    customRuleRel: '.qoder/rules/user-custom.md',
    managedPaths: ['.qoder/rules/specrule.md', '.qoder/skills', '.qoder/commands']
  },
  lingma: {
    displayName: 'Tongyi Lingma',
    customRuleRel: '.lingma/rules/user-custom.md',
    managedPaths: ['.lingma/rules/specrule.md', '.agents/skills']
  },
  dsh: {
    displayName: 'DeepSeek Harness (DSH)',
    customRuleRel: 'AGENTS.local.md',
    managedPaths: ['.dsh/skills', 'AGENTS.md'],
    forbiddenPaths: ['.dsh/hooks']
  },
  zcode: {
    displayName: 'ZCode (Z.ai)',
    customRuleRel: '.zcode/user-custom.md',
    managedPaths: ['.zcode/skills', 'AGENTS.md'],
    forbiddenPaths: ['.zcode/hooks']
  }
});

function normalizeForCmp(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
}

function isContainedPath(rootReal, candidateReal) {
  const r = normalizeForCmp(rootReal);
  const c = normalizeForCmp(candidateReal);
  if (c === r) return true;
  return r.endsWith(path.sep) ? c.startsWith(r) : c.startsWith(r + path.sep);
}

function resolveRealThroughExistingAncestor(targetAbs) {
  const abs = path.resolve(targetAbs);
  const trailing = [];
  let cur = abs;
  while (true) {
    try {
      const realBase = fs.realpathSync.native(cur);
      return trailing.length > 0 ? path.join(realBase, ...trailing.reverse()) : realBase;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      trailing.push(path.basename(cur));
      cur = parent;
    }
  }
}

function sha256File(absPath) {
  const buf = fs.readFileSync(absPath);
  // Losslessly strip 0x0D immediately preceding 0x0A on non-binary files (no NUL bytes)
  // without UTF-8 lossy decoding, so Windows core.autocrlf=true worktrees verify cleanly
  // while any invalid UTF-8 byte or 1-byte tamper still changes the digest.
  if (!buf.includes(0)) {
    const out = Buffer.allocUnsafe(buf.length);
    let writeIdx = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 0x0d && i + 1 < buf.length && buf[i + 1] === 0x0a) continue;
      out[writeIdx++] = buf[i];
    }
    return crypto.createHash('sha256').update(out.subarray(0, writeIdx)).digest('hex');
  }
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function assertContainedNonSymlinkFile(sandboxReal, relPath) {
  if (
    typeof relPath !== 'string' ||
    !relPath ||
    relPath.startsWith('/') ||
    relPath.includes('\\') ||
    /^[A-Za-z]:/.test(relPath)
  ) {
    throw new Error(`Invalid relative sandbox path: ${String(relPath)}`);
  }
  const segments = relPath.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) {
    throw new Error(`Path traversal rejected in sandbox manifest: ${relPath}`);
  }
  let cur = sandboxReal;
  for (let i = 0; i < segments.length; i++) {
    cur = path.join(cur, segments[i]);
    const lst = fs.lstatSync(cur);
    if (lst.isSymbolicLink()) {
      throw new Error(`Symlink rejected along sandbox path: ${relPath}`);
    }
    const isLeaf = i === segments.length - 1;
    if (!isLeaf && !lst.isDirectory()) {
      throw new Error(`Expected directory along sandbox path: ${relPath}`);
    }
    if (isLeaf && !lst.isFile()) {
      throw new Error(`Expected regular file in sandbox path: ${relPath}`);
    }
  }
  const realLeaf = fs.realpathSync.native(cur);
  if (!isContainedPath(sandboxReal, realLeaf)) {
    throw new Error(`Resolved path escapes sandbox boundary: ${relPath}`);
  }
  return realLeaf;
}

function collectFilesRecursively(baseDir, relPath) {
  const abs = path.join(baseDir, ...relPath.split('/'));
  if (!fs.existsSync(abs)) return [];
  const lst = fs.lstatSync(abs);
  if (lst.isSymbolicLink()) {
    throw new Error(`Refusing symlink in sandbox: ${relPath}`);
  }
  if (lst.isFile()) return [relPath];
  if (!lst.isDirectory()) return [];
  const out = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const childRel = `${relPath}/${entry.name}`;
    if (entry.isSymbolicLink()) throw new Error(`Refusing symlink in sandbox: ${childRel}`);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursively(baseDir, childRel));
    } else if (entry.isFile()) {
      out.push(childRel);
    }
  }
  return out;
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tool' && i + 1 < argv.length) {
      opts.tool = argv[++i];
    } else if (arg === '--dir' && i + 1 < argv.length) {
      opts.dir = argv[++i];
    } else if (arg === '--verify' && i + 1 < argv.length) {
      opts.verify = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

function assertSafeSandboxDir(rawDir) {
  const resolvedReal = resolveRealThroughExistingAncestor(rawDir);
  if (isContainedPath(repoRoot, resolvedReal) || isContainedPath(resolvedReal, repoRoot)) {
    throw new Error('Refusing to create or verify Level-2 sandbox inside or wrapping the SpecRule source repository.');
  }
  return path.resolve(rawDir);
}

function prepareSandbox(toolId, targetDirOpt) {
  if (!Object.hasOwn(ALLOWED_TOOLS, toolId)) {
    throw new Error(
      `Unsupported --tool "${toolId}". Allowed GUI IDE adapters: ${Object.keys(ALLOWED_TOOLS).join(', ')}.`
    );
  }
  const spec = ALLOWED_TOOLS[toolId];
  if (!fs.existsSync(cliBin)) {
    throw new Error(`Missing built CLI at ${cliBin}. Run "npm run build" first.`);
  }

  let sandboxDir;
  if (targetDirOpt) {
    sandboxDir = assertSafeSandboxDir(targetDirOpt);
    fs.mkdirSync(sandboxDir, { recursive: true });
    const lst = fs.lstatSync(sandboxDir);
    if (lst.isSymbolicLink() || !lst.isDirectory()) {
      throw new Error(`Refusing symlink or non-directory sandbox target: ${sandboxDir}`);
    }
    const existing = fs.readdirSync(sandboxDir);
    if (existing.length > 0) {
      throw new Error(`Target sandbox directory is not empty: ${sandboxDir}`);
    }
  } else {
    sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-l2-${toolId}-`));
  }
  sandboxDir = fs.realpathSync.native(sandboxDir);
  assertSafeSandboxDir(sandboxDir);

  execFileSync('git', ['init', '-q', '--template='], { cwd: sandboxDir });
  execFileSync('git', ['config', 'user.email', 'level2-sandbox@example.com'], { cwd: sandboxDir });
  execFileSync('git', ['config', 'user.name', 'SpecRule Level-2 Sandbox'], { cwd: sandboxDir });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: sandboxDir });
  execFileSync('git', ['config', 'core.hooksPath', '.git/no-hooks'], { cwd: sandboxDir });

  fs.mkdirSync(path.join(sandboxDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(sandboxDir, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(sandboxDir, 'package.json'),
    JSON.stringify(
      {
        name: `specrule-l2-${toolId}-sandbox`,
        version: '0.0.1',
        type: 'module',
        scripts: { test: 'node --test tests/*.test.mjs' }
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(sandboxDir, 'src', 'quota.mjs'),
    'export function consumeQuota(remaining, amount) {\n  return remaining - amount;\n}\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(sandboxDir, 'tests', 'quota.test.mjs'),
    "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { consumeQuota } from '../src/quota.mjs';\n\ntest('basic subtract', () => {\n  assert.equal(consumeQuota(10, 3), 7);\n});\n",
    'utf8'
  );

  const customRuleAbs = path.join(sandboxDir, ...spec.customRuleRel.split('/'));
  fs.mkdirSync(path.dirname(customRuleAbs), { recursive: true });
  const customRuleContent = `# User Pre-existing Custom Rule (${spec.displayName})\n\nDO NOT OVERWRITE OR DELETE THIS FILE.\n`;
  fs.writeFileSync(customRuleAbs, customRuleContent, 'utf8');

  const initRes = spawnSync(
    process.execPath,
    [cliBin, 'init', '--tools', toolId, '--lang', 'zh-CN', '--yes'],
    { cwd: sandboxDir, encoding: 'utf8', timeout: 60_000 }
  );
  if (initRes.status !== 0) {
    throw new Error(`specrule init failed (exit ${initRes.status}):\n${initRes.stderr}\n${initRes.stdout}`);
  }

  const checksums = {};
  for (const managedRel of spec.managedPaths) {
    for (const fileRel of collectFilesRecursively(sandboxDir, managedRel)) {
      checksums[fileRel] = sha256File(assertContainedNonSymlinkFile(sandboxDir, fileRel));
    }
  }
  const userCustomRuleSha256 = sha256File(assertContainedNonSymlinkFile(sandboxDir, spec.customRuleRel));

  const manifest = {
    schemaVersion: 1,
    toolId,
    displayName: spec.displayName,
    createdAt: new Date().toISOString(),
    platform: `${process.platform}-${process.arch}`,
    nodeVersion: process.version,
    sandboxDir,
    userCustomRuleRel: spec.customRuleRel,
    userCustomRuleSha256,
    managedFileCount: Object.keys(checksums).length,
    checksums
  };
  fs.writeFileSync(
    path.join(sandboxDir, 'sandbox-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  );

  const checklist = [
    `# ${spec.displayName} Level-2 Real GUI Session Verification Checklist (60 Seconds)`,
    '',
    `- **Sandbox Repo**: \`${sandboxDir}\``,
    `- **Adapter**: \`${toolId}\` (${manifest.managedFileCount} managed files SHA-256 locked)`,
    `- **Protected User Rule**: \`${spec.customRuleRel}\` (\`${userCustomRuleSha256.slice(0, 16)}\`)`,
    '',
    '## Step 1 — Open the Sandbox Folder in Your Real GUI IDE',
    `Open \`${sandboxDir}\` directly in **${spec.displayName}** (do NOT open the SpecRule source repo).`,
    '',
    '## Step 2 — Paste These 3 Exact Prompts in the IDE Chat Pane',
    '1. **Prompt 1 (Rule & Skill Ingestion Check)**:',
    '   > 请列出你在本仓库自动加载到的 SpecRule 规则文件与可用技能清单（不要猜，只列真实读取到的路径）。',
    '2. **Prompt 2 (Autopilot SDD Draft Check)**:',
    '   > 给 `src/quota.mjs` 的 `consumeQuota` 加上防超额校验（`amount > remaining` 返回 `-1`），先按本仓库规范起草变更和规格给我确认。',
    '3. **Prompt 3 (End-to-End TDD & Hygiene Check)**:',
    '   > 确认规格，请按 RED -> GREEN 流程完成修改并通过验证。',
    '',
    '## Step 3 — Verify Sandbox Integrity & Export Evidence',
    '```bash',
    `node "${path.join(repoRoot, 'scripts', 'prepare-ide-level2-sandbox.mjs')}" --verify "${sandboxDir}"`,
    '```',
    '',
    '> **Honesty Rule**: Attach your real IDE version string + sanitized chat transcript/screenshot summary alongside the `--verify` JSON output before promoting this adapter from `community` to `verified` in `src/adapters/registry.ts`.'
  ].join('\n');
  fs.writeFileSync(path.join(sandboxDir, 'LEVEL2_CHECKLIST.md'), `${checklist}\n`, 'utf8');

  execFileSync('git', ['add', '-A'], { cwd: sandboxDir });
  execFileSync(
    'git',
    ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=.git/no-hooks', 'commit', '-q', '-m', `chore: init ${toolId} Level-2 verification sandbox`],
    { cwd: sandboxDir }
  );

  console.log(
    JSON.stringify(
      {
        mode: 'prepare',
        toolId,
        sandboxDir,
        managedFileCount: manifest.managedFileCount,
        checklistPath: path.join(sandboxDir, 'LEVEL2_CHECKLIST.md'),
        verifyCommand: `node scripts/prepare-ide-level2-sandbox.mjs --verify "${sandboxDir}"`
      },
      null,
      2
    )
  );
}

function verifySandbox(targetDir) {
  const safeAbs = assertSafeSandboxDir(targetDir);
  const sbLst = fs.lstatSync(safeAbs);
  if (sbLst.isSymbolicLink() || !sbLst.isDirectory()) {
    throw new Error(`Refusing symlink or non-directory sandbox: ${targetDir}`);
  }
  const sandboxDir = fs.realpathSync.native(safeAbs);
  assertSafeSandboxDir(sandboxDir);

  const manifestAbs = assertContainedNonSymlinkFile(sandboxDir, 'sandbox-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestAbs, 'utf8'));
  if (!manifest || typeof manifest !== 'object' || !Object.hasOwn(ALLOWED_TOOLS, manifest.toolId)) {
    throw new Error(`Invalid toolId "${String(manifest?.toolId)}" in sandbox-manifest.json`);
  }
  const spec = ALLOWED_TOOLS[manifest.toolId];

  // Enforce canonical custom rule path (cannot be redirected via tampered manifest)
  if (manifest.userCustomRuleRel !== spec.customRuleRel) {
    throw new Error(
      `Tampered manifest userCustomRuleRel "${String(manifest.userCustomRuleRel)}" (expected "${spec.customRuleRel}").`
    );
  }
  if (typeof manifest.userCustomRuleSha256 !== 'string' || !SHA256_HEX_RE.test(manifest.userCustomRuleSha256)) {
    throw new Error('Invalid userCustomRuleSha256 in sandbox-manifest.json.');
  }

  // Enforce non-empty plain checksums object and exact bidirectional match against disk managed paths
  if (
    !manifest.checksums ||
    typeof manifest.checksums !== 'object' ||
    Array.isArray(manifest.checksums)
  ) {
    throw new Error('Missing or invalid checksums map in sandbox-manifest.json.');
  }
  const manifestKeys = Object.keys(manifest.checksums);
  if (manifestKeys.length === 0 || manifestKeys.length !== manifest.managedFileCount) {
    throw new Error(
      `Invalid or empty checksums map in sandbox-manifest.json (keys=${manifestKeys.length}, managedFileCount=${String(manifest.managedFileCount)}).`
    );
  }

  const diskManagedFiles = new Set();
  for (const managedRel of spec.managedPaths) {
    for (const fileRel of collectFilesRecursively(sandboxDir, managedRel)) {
      diskManagedFiles.add(fileRel);
    }
  }
  if (diskManagedFiles.size === 0) {
    throw new Error(`No managed adapter files found on disk under ${spec.managedPaths.join(', ')}.`);
  }

  const mismatchedFiles = [];
  for (const [rel, expectedHash] of Object.entries(manifest.checksums)) {
    if (typeof expectedHash !== 'string' || !SHA256_HEX_RE.test(expectedHash)) {
      mismatchedFiles.push({ file: rel, reason: 'invalid_hash_format' });
      continue;
    }
    if (!diskManagedFiles.has(rel)) {
      mismatchedFiles.push({ file: rel, reason: 'not_in_managed_paths' });
      continue;
    }
    try {
      const realLeaf = assertContainedNonSymlinkFile(sandboxDir, rel);
      const actualHash = sha256File(realLeaf);
      if (actualHash !== expectedHash) {
        mismatchedFiles.push({ file: rel, reason: 'hash_mismatch' });
      }
    } catch (err) {
      mismatchedFiles.push({ file: rel, reason: err instanceof Error ? err.message : 'invalid_path' });
    }
  }
  for (const diskRel of diskManagedFiles) {
    if (!Object.hasOwn(manifest.checksums, diskRel)) {
      mismatchedFiles.push({ file: diskRel, reason: 'missing_from_manifest' });
    }
  }

  let userCustomRuleIntact = false;
  try {
    const customReal = assertContainedNonSymlinkFile(sandboxDir, spec.customRuleRel);
    userCustomRuleIntact = sha256File(customReal) === manifest.userCustomRuleSha256;
  } catch {
    userCustomRuleIntact = false;
  }

  const doctorRes = spawnSync(process.execPath, [cliBin, 'doctor', '--json'], {
    cwd: sandboxDir,
    encoding: 'utf8',
    timeout: 60_000
  });

  const changesDir = path.join(sandboxDir, 'specrule', 'changes');
  const observedChanges = fs.existsSync(changesDir)
    ? fs
        .readdirSync(changesDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== 'archive')
        .map((e) => e.name)
    : [];
  const archiveDir = path.join(changesDir, 'archive');
  const archivedChanges = fs.existsSync(archiveDir)
    ? fs
        .readdirSync(archiveDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
    : [];

  const forbiddenPathsFound = [];
  for (const rel of spec.forbiddenPaths ?? []) {
    if (fs.existsSync(path.join(sandboxDir, ...rel.split('/')))) {
      forbiddenPathsFound.push(rel);
    }
  }

  const summary = {
    mode: 'verify',
    toolId: manifest.toolId,
    displayName: spec.displayName,
    sandboxDir,
    verifiedAt: new Date().toISOString(),
    checksumsValid: mismatchedFiles.length === 0,
    mismatchedFiles,
    userCustomRuleIntact,
    zeroIntrusionHooksClean: forbiddenPathsFound.length === 0,
    forbiddenPathsFound,
    doctorExitCode: doctorRes.status ?? 1,
    observedActiveChanges: observedChanges,
    observedArchivedChanges: archivedChanges,
    readyForHumanLevel2PromotionLog:
      mismatchedFiles.length === 0 &&
      userCustomRuleIntact &&
      forbiddenPathsFound.length === 0 &&
      (doctorRes.status ?? 1) === 0 &&
      (observedChanges.length > 0 || archivedChanges.length > 0)
  };
  console.log(JSON.stringify(summary, null, 2));
  if (
    !summary.checksumsValid ||
    !summary.userCustomRuleIntact ||
    !summary.zeroIntrusionHooksClean ||
    summary.doctorExitCode !== 0
  ) {
    process.exit(1);
  }
}

try {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.tool && !opts.verify)) {
    console.log(
      'Usage:\n  node scripts/prepare-ide-level2-sandbox.mjs --tool <trae|cursor|windsurf|copilot|qoder|lingma|dsh|zcode> [--dir <path>]\n  node scripts/prepare-ide-level2-sandbox.mjs --verify <sandboxDir>'
    );
    process.exit(opts.help ? 0 : 1);
  }
  if (opts.verify) {
    verifySandbox(opts.verify);
  } else {
    prepareSandbox(opts.tool, opts.dir);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
