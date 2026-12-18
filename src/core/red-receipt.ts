import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { RedEvidenceSummary, RedReceiptQuality } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from './paths.js';
import { terminateProcessTree } from './process-monitor.js';
import { isProductionSourcePath, isTestSourcePath } from './review-planner.js';
import { readChangeMetadata } from './validator.js';

export const RED_RECEIPT_FILE = '.red-receipt.json';

export interface TestBlockSnapshot {
  id: string;
  normalizedBody: string;
  assertionTokens?: string[];
}

export interface RedTestFileSnapshot {
  relPath: string;
  sha256: string;
  assertionCount: number;
  blocks: TestBlockSnapshot[];
}

export interface RedReceipt {
  version: 1;
  changeId: string;
  recordedAt: string;
  command: string;
  exitCode: number;
  quality: 'strong' | 'weak';
  classificationReason: string;
  prodFingerprintAtRed: string;
  failedCount: number;
  outputTail: string;
  testFiles: RedTestFileSnapshot[];
}

export interface RedVerificationCheck {
  present: boolean;
  valid: boolean;
  quality: RedReceiptQuality | 'missing';
  prodChanged: boolean;
  tamperedFiles: string[];
  droppedBlocks: string[];
  reason: string;
  receipt?: RedReceipt;
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  'specrule'
]);

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

function normalizeCodeForProdHash(content: string): string {
  // Strip single-line comments, block comments, and whitespace so comment-only edits cannot forge prod changes
  const noBlock = content.replace(/\/\*[\s\S]*?\*\//g, '');
  const lines = noBlock
    .split(/\r?\n/)
    .map((l) => l.replace(/\/\/.*$/, '').replace(/^\s*#.*$/, '').trim())
    .filter(Boolean);
  return lines.join('\n').replace(/\s+/g, ' ');
}

/**
 * Computes a normalized content fingerprint of production source files ONLY.
 * Missing or empty production tree hashes deterministically to `EMPTY_PROD_TREE` (valid pure-TDD RED start).
 */
export function computeProductionTokenFingerprint(projectRoot: string): string {
  const prodPaths: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const abs = path.join(dir, entry.name);
        const rel = toPosixPath(path.relative(projectRoot, abs));
        if (isProductionSourcePath(rel)) {
          prodPaths.push(rel);
        }
      }
    }
  };
  walk(projectRoot);
  if (prodPaths.length === 0) return 'EMPTY_PROD_TREE';

  const hash = crypto.createHash('sha256');
  for (const rel of prodPaths.sort()) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    try {
      const stat = fs.statSync(abs);
      if (stat.size > 512 * 1024) continue;
      const norm = normalizeCodeForProdHash(fs.readFileSync(abs, 'utf8'));
      hash.update(`P:${rel}:${sha256(norm)}\0`);
    } catch {
      // Ignore unreadable
    }
  }
  return hash.digest('hex').slice(0, 16);
}

function normalizeBlockBody(raw: string): string {
  const noBlockComments = raw.replace(/\/\*[\s\S]*?\*\//g, '');
  const noLineComments = noBlockComments
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\/\/.*$/, '').replace(/^\s*#.*$/, ''))
    .join('\n');
  return noLineComments.replace(/\s+/g, ' ').trim();
}

/**
 * Extracts normalized assertion statement tokens from a test block body (comment/whitespace stripped)
 * so benign formatting or comment tweaks do NOT invalidate RED receipts while deleted or weakened
 * assertions are strictly caught.
 */
export function extractAssertionTokens(rawBlock: string): string[] {
  const cleaned = rawBlock
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\/\/.*$/, '').replace(/^\s*#.*$/, '').trim())
    .filter(Boolean);

  const tokens: string[] = [];
  const assertRe =
    /\b(?:expect\s*\(|assert(?:\.\w+)?\s*\(|assert_eq!\s*\(|assert_ne!\s*\(|assert!\s*\(|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\(|pytest\.raises\s*\()/;
  for (const line of cleaned) {
    if (assertRe.test(line)) {
      tokens.push(line.replace(/\s+/g, ' ').replace(/;$/, '').trim());
    }
  }
  return tokens;
}

export function countAssertionsInTestContent(content: string): number {
  const matches = content.match(
    /\b(?:expect\s*\(|assert(?:\.\w+)?\s*\(|assert_eq!\s*\(|assert_ne!\s*\(|assert!\s*\(|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\(|pytest\.raises\s*\()/g
  );
  return matches ? matches.length : 0;
}

/**
 * Extracts individual test blocks (`it`/`test`, `def test_`, `func Test`, `#[test] fn`)
 * with normalized block text so GREEN verification can prove no RED assertion block was deleted,
 * skipped, or weakened while still allowing developers to append extra tests cleanly.
 */
export function extractTestBlocks(content: string): TestBlockSnapshot[] {
  const text = content.replace(/\r\n/g, '\n');
  const blocks: TestBlockSnapshot[] = [];

  // 1. JS / TS `it('name', ...)` or `test('name', ...)` (skipping `.skip` / `xit`)
  const jsRe = /(?:^|[^\w.])(?:it|test)(?:\.only)?\s*\(\s*(['"`])((?:\\.|(?!\1).)+)\1/gm;
  let m: RegExpExecArray | null;
  while ((m = jsRe.exec(text)) !== null) {
    const id = m[2]!.trim();
    const startIdx = m.index;
    const openBrace = text.indexOf('{', jsRe.lastIndex);
    if (openBrace === -1) continue;
    let depth = 0;
    let endIdx = openBrace;
    for (let i = openBrace; i < text.length; i++) {
      const ch = text[i];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }
    const rawBlock = text.slice(startIdx, endIdx);
    blocks.push({
      id,
      normalizedBody: normalizeBlockBody(rawBlock),
      assertionTokens: extractAssertionTokens(rawBlock)
    });
  }

  // 2. Python `def test_name(...):`
  if (blocks.length === 0) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const pyMatch = lines[i]!.match(/^(\s*)def\s+(test_[a-zA-Z0-9_]+)\s*\(/);
      if (!pyMatch) continue;
      const baseIndent = pyMatch[1]!.length;
      const id = pyMatch[2]!;
      const bodyLines = [lines[i]!];
      for (let j = i + 1; j < lines.length; j++) {
        const nextLine = lines[j]!;
        if (nextLine.trim() === '') {
          bodyLines.push(nextLine);
          continue;
        }
        const indent = nextLine.match(/^(\s*)/)?.[1]?.length ?? 0;
        if (indent <= baseIndent) break;
        bodyLines.push(nextLine);
      }
      const rawPy = bodyLines.join('\n');
      blocks.push({
        id,
        normalizedBody: normalizeBlockBody(rawPy),
        assertionTokens: extractAssertionTokens(rawPy)
      });
    }
  }

  // 3. Go `func TestName(...)` & Rust `#[test] fn name(...)`
  if (blocks.length === 0) {
    const goRustRe = /(?:func\s+(Test[a-zA-Z0-9_]+)\s*\(|#\[test\]\s*(?:async\s+)?fn\s+([a-zA-Z0-9_]+)\s*\()/gm;
    while ((m = goRustRe.exec(text)) !== null) {
      const id = (m[1] ?? m[2] ?? '').trim();
      const openBrace = text.indexOf('{', goRustRe.lastIndex);
      if (openBrace === -1) continue;
      let depth = 0;
      let endIdx = openBrace;
      for (let i = openBrace; i < text.length; i++) {
        const ch = text[i];
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            endIdx = i + 1;
            break;
          }
        }
      }
      const rawGoRust = text.slice(m.index, endIdx);
      blocks.push({
        id,
        normalizedBody: normalizeBlockBody(rawGoRust),
        assertionTokens: extractAssertionTokens(rawGoRust)
      });
    }
  }

  return blocks;
}

/**
 * Classifies RED test runner output into `strong` (real assertion failure),
 * `weak` (legitimate compile/missing-module failure before prod file exists),
 * or `invalid` (syntax error, zero tests collected, all skipped, or placeholder TODO cheat).
 */
export function classifyRedOutput(
  output: string,
  exitCode: number
): { quality: RedReceiptQuality; reason: string; failedCount: number } {
  if (exitCode === 0) {
    return { quality: 'invalid', reason: 'Command exited 0 (passed) instead of failing RED.', failedCount: 0 };
  }

  const text = output || '';
  if (/\b(?:No test files found|collected 0 items|0 passed.*0 failed|no tests to run)\b/i.test(text)) {
    return { quality: 'invalid', reason: 'Zero tests were executed during RED run.', failedCount: 0 };
  }

  if (/\b(?:SyntaxError|IndentationError|ParseError|Unexpected token)\b/i.test(text)) {
    return {
      quality: 'invalid',
      reason: 'RED failed due to SyntaxError/ParseError rather than missing behavior.',
      failedCount: 0
    };
  }

  if (/\b(?:toThrow|Expected)[^\n]{0,80}(?:not implemented|TODO|NotImplementedError)/i.test(text)) {
    return {
      quality: 'invalid',
      reason: 'RED assertion expects a placeholder TODO / not implemented error.',
      failedCount: 0
    };
  }

  // Estimate failed test count from common test runners
  const failCountMatch =
    text.match(/(\d+)\s+failed\b/i) ??
    text.match(/FAILURES?\s*\((\d+)\)/i) ??
    text.match(/Tests?\s+(\d+)\s+failed/i);
  const failedCount = failCountMatch ? Math.max(1, Number(failCountMatch[1])) : 1;

  // Legitimate compile / missing newly-tested module RED (common in pure TDD for TS/Go/Rust/Python)
  if (
    /\b(?:Cannot find module|ERR_MODULE_NOT_FOUND|Failed to resolve import|TS2307|TS2305|ModuleNotFoundError|ImportError|undefined:|cannot find value|not found in this scope)\b/i.test(
      text
    )
  ) {
    return {
      quality: 'weak',
      reason: 'Missing new module or symbol (valid compile-phase TDD RED; re-run or verify assertion failure once stubbed).',
      failedCount
    };
  }

  // Strong behavioral assertion failure
  if (
    /\b(?:AssertionError|Assertion failed|Expected:|Received:|expected .+ to (?:be|equal|throw|contain|match|have)|assert\s|FAIL\s|×\s|✗\s|not ok \d+)/i.test(
      text
    )
  ) {
    return {
      quality: 'strong',
      reason: 'Real behavioral assertion failure confirmed.',
      failedCount
    };
  }

  return {
    quality: 'weak',
    reason: 'Non-zero test exit without recognized assertion diff marker (recorded as weak RED).',
    failedCount
  };
}

function listTargetTestFiles(projectRoot: string): string[] {
  // Prefer dirty/untracked test files from git; fall back to scanning all test files
  const gitTests = new Set<string>();
  try {
    const status = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'],
      { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    for (const line of status.split(/\r?\n/)) {
      if (line.length < 4) continue;
      let rel = line.slice(3).trim();
      const arrow = rel.indexOf(' -> ');
      if (arrow !== -1) rel = rel.slice(arrow + 4).trim();
      rel = toPosixPath(rel);
      if (isTestSourcePath(rel) && fs.existsSync(path.join(projectRoot, ...rel.split('/')))) {
        gitTests.add(rel);
      }
    }
  } catch {
    // Non-git fallback below
  }

  if (gitTests.size > 0) {
    return Array.from(gitTests).sort();
  }

  const allTests: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const abs = path.join(dir, entry.name);
        const rel = toPosixPath(path.relative(projectRoot, abs));
        if (isTestSourcePath(rel)) allTests.push(rel);
      }
    }
  };
  walk(projectRoot);
  return allTests.sort();
}

function runRedCommand(
  command: string,
  cwd: string,
  timeoutMs = 60_000
): Promise<{ exitCode: number; timedOut: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(async () => {
      if (settled) return;
      timedOut = true;
      await terminateProcessTree(child.pid, 1500);
      if (!settled) {
        settled = true;
        resolve({ exitCode: 124, timedOut: true, output });
      }
    }, timeoutMs);
    timer.unref?.();

    const onData = (chunk: Buffer | string) => {
      output += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (output.length > 128 * 1024) output = output.slice(-64 * 1024);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: 1, timedOut: false, output: `${output}\n${err.message}` });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, timedOut, output });
    });
  });
}

function resolveRedCommand(projectRoot: string, rawCmd: string): string {
  const trimmed = rawCmd.trim();
  if (!trimmed) return '';
  // Allow passing a bare test file path directly (e.g. `tests/foo.test.ts`)
  if (!/\s/.test(trimmed) && /\.(?:test|spec)\.[a-z0-9]+$|^test_.*\.py$|_test\.go$/i.test(trimmed)) {
    if (trimmed.endsWith('.py')) return `pytest "${trimmed}"`;
    if (trimmed.endsWith('.go')) return `go test "./${path.dirname(trimmed)}"`;
    const pkgPath = path.join(projectRoot, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
        if (/vitest/i.test(pkgRaw)) return `npx vitest run "${trimmed}"`;
        if (/jest/i.test(pkgRaw)) return `npx jest "${trimmed}"`;
      } catch {}
    }
    return `"${process.execPath}" --test "${trimmed}"`;
  }
  return trimmed;
}

export async function recordRedReceipt(
  projectRoot: string,
  changeId: string,
  options: { testCommand?: string; timeoutMs?: number } = {}
): Promise<RedReceipt> {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const cmd = resolveRedCommand(
    projectRoot,
    options.testCommand ?? config.verification.testCommand ?? ''
  );
  if (!cmd) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: No test command configured. Pass --test "<targeted test command>" or set verification.testCommand.'
    );
  }

  const testRelPaths = listTargetTestFiles(projectRoot);
  if (testRelPaths.length === 0) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: No test files found in workspace. Write failing test(s) BEFORE running `specrule verify --red`.'
    );
  }

  const testFiles: RedTestFileSnapshot[] = [];
  for (const rel of testRelPaths) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    const content = fs.readFileSync(abs, 'utf8');
    testFiles.push({
      relPath: rel,
      sha256: sha256(content),
      assertionCount: countAssertionsInTestContent(content),
      blocks: extractTestBlocks(content)
    });
  }

  const totalAssertions = testFiles.reduce((s, f) => s + f.assertionCount, 0);
  if (totalAssertions === 0) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: Target test file(s) contain 0 assertions. Add real behavioral assertions before recording RED.'
    );
  }

  const prodFingerprintAtRed = computeProductionTokenFingerprint(projectRoot);
  const run = await runRedCommand(cmd, projectRoot, options.timeoutMs ?? 60_000);
  if (run.timedOut) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: RED test command timed out after ${options.timeoutMs ?? 60_000}ms.`
    );
  }

  const classification = classifyRedOutput(run.output, run.exitCode);
  if (classification.quality === 'invalid') {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: ${classification.reason}`
    );
  }

  const now = new Date().toISOString();
  const tail = run.output
    .trim()
    .split(/\r?\n/)
    .slice(-15)
    .join('\n');

  const receipt: RedReceipt = {
    version: 1,
    changeId,
    recordedAt: now,
    command: cmd,
    exitCode: run.exitCode,
    quality: classification.quality,
    classificationReason: classification.reason,
    prodFingerprintAtRed,
    failedCount: classification.failedCount,
    outputTail: tail || '(no output)',
    testFiles
  };

  writeFileAtomically(
    path.join(changeDir, RED_RECEIPT_FILE),
    `${JSON.stringify(receipt, null, 2)}\n`
  );

  const meta = readChangeMetadata(changeDir, changeId);
  const summary: RedEvidenceSummary = {
    quality: receipt.quality,
    recordedAt: now,
    prodFingerprintAtRed,
    testFiles: testFiles.map((f) => f.relPath),
    failedCount: receipt.failedCount
  };
  meta.redEvidence = summary;
  meta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(meta, { indent: 2 })
  );

  return receipt;
}

export function loadRedReceipt(projectRoot: string, changeId: string): RedReceipt | null {
  const filePath = path.join(getChangeDir(projectRoot, changeId), RED_RECEIPT_FILE);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<RedReceipt>;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.testFiles)) {
      return parsed as RedReceipt;
    }
  } catch {
    // Corrupt receipt
  }
  return null;
}

/**
 * Mechanically verifies at GREEN time that:
 * 1. A valid RED receipt exists;
 * 2. Production code meaningfully changed (non-whitespace/non-comment tokens) since RED;
 * 3. Every test file from RED either matches its exact SHA-256 OR retains EVERY recorded
 *    test block verbatim (allowing additive tests while blocking deletion/skip/weakening).
 */
export function verifyRedReceiptAtGreen(
  projectRoot: string,
  changeId: string
): RedVerificationCheck {
  const receipt = loadRedReceipt(projectRoot, changeId);
  if (!receipt) {
    return {
      present: false,
      valid: false,
      quality: 'missing',
      prodChanged: false,
      tamperedFiles: [],
      droppedBlocks: [],
      reason: 'No TDD RED receipt recorded (`specrule verify <id> --red`).'
    };
  }

  const currentProdFp = computeProductionTokenFingerprint(projectRoot);
  const prodChanged = currentProdFp !== receipt.prodFingerprintAtRed;
  const tamperedFiles: string[] = [];
  const droppedBlocks: string[] = [];

  for (const snap of receipt.testFiles) {
    const abs = path.join(projectRoot, ...snap.relPath.split('/'));
    if (!fs.existsSync(abs)) {
      tamperedFiles.push(snap.relPath);
      droppedBlocks.push(`${snap.relPath} (deleted)`);
      continue;
    }

    const currentContent = fs.readFileSync(abs, 'utf8');
    const currentSha = sha256(currentContent);
    if (currentSha === snap.sha256) {
      continue; // Exact unmodified test file passed -> rock-solid conservation!
    }

    // Additive edits & benign formatting/comment tweaks are allowed ONLY if every RED assertion
    // token inside each recorded test block is conserved unweakened and unskipped.
    const currentBlocks = extractTestBlocks(currentContent);
    const currentById = new Map(currentBlocks.map((b) => [b.id, b]));
    const currentAssertions = countAssertionsInTestContent(currentContent);

    let fileTampered = false;
    if (currentAssertions < snap.assertionCount) {
      fileTampered = true;
      droppedBlocks.push(
        `${snap.relPath} (assertions dropped ${snap.assertionCount} -> ${currentAssertions})`
      );
    }

    for (const origBlock of snap.blocks) {
      const nowBlock = currentById.get(origBlock.id);
      if (!nowBlock) {
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
        continue;
      }
      if (nowBlock.normalizedBody === origBlock.normalizedBody) {
        continue;
      }
      const origTokens = origBlock.assertionTokens ?? extractAssertionTokens(origBlock.normalizedBody);
      const nowTokens = nowBlock.assertionTokens ?? extractAssertionTokens(nowBlock.normalizedBody);
      if (origTokens.length === 0) {
        // Fallback to normalized body when block had non-standard assertions
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
      } else {
        // Every RED assertion token must still exist in the GREEN block (superset check)
        const nowPool = [...nowTokens];
        let missing = false;
        for (const tok of origTokens) {
          const idx = nowPool.indexOf(tok);
          if (idx === -1) {
            missing = true;
            break;
          }
          nowPool.splice(idx, 1);
        }
        if (missing) {
          fileTampered = true;
          droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
        }
      }
    }

    if (fileTampered) {
      tamperedFiles.push(snap.relPath);
    }
  }

  if (!prodChanged) {
    return {
      present: true,
      valid: false,
      quality: receipt.quality,
      prodChanged: false,
      tamperedFiles,
      droppedBlocks,
      reason: 'Production source tokens did not change since RED receipt (cannot turn GREEN without implementing production code).',
      receipt
    };
  }

  if (tamperedFiles.length > 0) {
    return {
      present: true,
      valid: false,
      quality: receipt.quality,
      prodChanged: true,
      tamperedFiles,
      droppedBlocks,
      reason: `RED receipt invalidated — recorded test block(s) were modified, skipped, or deleted: ${droppedBlocks.slice(0, 4).join(', ')}. Re-record RED.`,
      receipt
    };
  }

  return {
    present: true,
    valid: true,
    quality: receipt.quality,
    prodChanged: true,
    tamperedFiles: [],
    droppedBlocks: [],
    reason: `TDD RED (${receipt.quality}) -> GREEN conservation verified across ${receipt.testFiles.length} test file(s).`,
    receipt
  };
}
