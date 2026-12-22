#!/usr/bin/env node
/**
 * CI single-file line-count guard (anti-monolith ratchet).
 * - Hard cap: <= 800 lines for all newly created and modularized files under `src/` and `hooks/`.
 * - Ratchet ceiling: remaining unrefactored legacy files are locked to their current size
 *   (may only shrink, never grow).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_MAX_LINES = 800;

/**
 * Explicit ratchet ceilings for legacy files not yet decomposed in v0.8.0.
 * Entries may only be lowered or removed as files are split — never raised.
 */
const LEGACY_RATCHET_CEILINGS = {
  'src/core/spec-index.ts': 2090,
  'src/core/review-planner.ts': 1765,
  'src/adapters/installer.ts': 1365,
  'src/commands/verify.ts': 1275,
  'src/core/validator.ts': 1030,
  'src/commands/finish.ts': 955,
  // Standalone zero-dependency PreToolUse hook copied directly into user repos
  'hooks/pre-tool-guard.mjs': 920
};

function parseArgs(argv) {
  let root = process.cwd();
  let maxLines = DEFAULT_MAX_LINES;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') {
      if (!argv[i + 1]) {
        console.error('✖ Missing value for --root');
        process.exit(1);
      }
      root = path.resolve(argv[i + 1]);
      i++;
    } else if (argv[i] === '--max-lines') {
      const rawVal = argv[i + 1];
      if (!rawVal || !/^[1-9]\d*$/.test(rawVal)) {
        console.error(`✖ Invalid value for --max-lines: "${rawVal ?? ''}" (expected positive integer)`);
        process.exit(1);
      }
      maxLines = Number(rawVal);
      i++;
    }
  }
  return { root, maxLines };
}

function collectSourceFiles(rootDir) {
  const results = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
        walk(abs);
      } else if (entry.isFile() && /\.(?:ts|mts|cts|js|mjs|cjs)$/.test(entry.name)) {
        results.push(abs);
      }
    }
  };
  walk(path.join(rootDir, 'src'));
  walk(path.join(rootDir, 'hooks'));
  return results.sort();
}

export function checkFileSizes(rootDir, maxLines = DEFAULT_MAX_LINES) {
  if (!Number.isInteger(maxLines) || maxLines <= 0) {
    throw new RangeError(`Invalid maxLines: ${String(maxLines)} (expected positive integer)`);
  }
  const files = collectSourceFiles(rootDir);
  const violations = [];
  let maxModularLines = 0;

  for (const abs of files) {
    const rel = path.relative(rootDir, abs).split(path.sep).join('/');
    const content = fs.readFileSync(abs, 'utf8');
    const normalized = content.replace(/\r\n/g, '\n');
    const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
    const lines = trimmed.length === 0 ? 0 : trimmed.split('\n').length;
    const ceiling = Object.prototype.hasOwnProperty.call(LEGACY_RATCHET_CEILINGS, rel)
      ? LEGACY_RATCHET_CEILINGS[rel]
      : maxLines;
    if (!Object.prototype.hasOwnProperty.call(LEGACY_RATCHET_CEILINGS, rel) && lines > maxModularLines) {
      maxModularLines = lines;
    }
    if (lines > ceiling) {
      violations.push({ rel, lines, ceiling });
    }
  }

  return { ok: violations.length === 0, checked: files.length, maxModularLines, violations };
}

function canonicalCliPath(p) {
  const resolved = path.resolve(p);
  try {
    const real = fs.realpathSync.native(resolved);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  } catch {
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  }
}

const isCli =
  Boolean(process.argv[1]) &&
  canonicalCliPath(process.argv[1]) === canonicalCliPath(fileURLToPath(import.meta.url));

if (isCli) {
  const { root, maxLines } = parseArgs(process.argv.slice(2));
  const res = checkFileSizes(root, maxLines);
  if (!res.ok) {
    console.error(`✖ File-size budget exceeded (${res.violations.length} violation(s)):`);
    for (const v of res.violations) {
      console.error(`  - ${v.rel}: ${v.lines} lines (limit <= ${v.ceiling})`);
    }
    process.exit(1);
  }
  console.log(
    `✔ File-size guard PASSED (${res.checked} files checked; max modular file = ${res.maxModularLines} <= ${maxLines} lines)`
  );
}
