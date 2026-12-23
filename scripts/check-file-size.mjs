#!/usr/bin/env node
/**
 * CI single-file line-count guard (anti-monolith ratchet).
 * - Hard cap: <= 800 lines for all newly created and modularized files under `src/` and `hooks/`.
 * - Soft budget notice: >= 700 lines emits a non-blocking warning so growing modules are noticed early.
 * - Ratchet ceiling: standalone zero-dependency hook copy `hooks/pre-tool-guard.mjs` stays explicitly bounded.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_MAX_LINES = 800;
const DEFAULT_WARN_LINES = 700;

/**
 * Explicit ratchet ceilings for standalone zero-dependency hook scripts.
 * All `src/` files are 100% modularized and strictly enforced <= 800 lines (zero legacy `src/` ceilings).
 */
const LEGACY_RATCHET_CEILINGS = {
  // Standalone zero-dependency PreToolUse hook copied directly into user repos
  'hooks/pre-tool-guard.mjs': 920
};

function parseArgs(argv) {
  let root = process.cwd();
  let maxLines = DEFAULT_MAX_LINES;
  let warnLines = undefined;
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
    } else if (argv[i] === '--warn-lines') {
      const rawVal = argv[i + 1];
      if (!rawVal || !/^[1-9]\d*$/.test(rawVal)) {
        console.error(`✖ Invalid value for --warn-lines: "${rawVal ?? ''}" (expected positive integer)`);
        process.exit(1);
      }
      warnLines = Number(rawVal);
      i++;
    } else {
      console.error(`✖ Unknown argument: ${argv[i]}`);
      process.exit(1);
    }
  }
  return { root, maxLines, warnLines };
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

export function checkFileSizes(
  rootDir,
  maxLines = DEFAULT_MAX_LINES,
  warnLines = undefined
) {
  if (!Number.isInteger(maxLines) || maxLines <= 0) {
    throw new RangeError(`Invalid maxLines: ${String(maxLines)} (expected positive integer)`);
  }
  const effectiveWarnLines =
    warnLines === undefined
      ? Math.min(DEFAULT_WARN_LINES, Math.max(1, Math.floor(maxLines * 0.875)))
      : warnLines;
  if (!Number.isInteger(effectiveWarnLines) || effectiveWarnLines <= 0 || effectiveWarnLines > maxLines) {
    throw new RangeError(
      `Invalid warnLines: ${String(warnLines)} (expected integer in 1..${maxLines})`
    );
  }
  const files = collectSourceFiles(rootDir);
  const violations = [];
  const warnings = [];
  let maxModularLines = 0;

  for (const abs of files) {
    const rel = path.relative(rootDir, abs).split(path.sep).join('/');
    const content = fs.readFileSync(abs, 'utf8');
    const normalized = content.replace(/\r\n/g, '\n');
    const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
    const lines = trimmed.length === 0 ? 0 : trimmed.split('\n').length;
    const isLegacy = Object.prototype.hasOwnProperty.call(LEGACY_RATCHET_CEILINGS, rel);
    const ceiling = isLegacy ? LEGACY_RATCHET_CEILINGS[rel] : maxLines;
    if (!isLegacy && lines > maxModularLines) {
      maxModularLines = lines;
    }
    if (lines > ceiling) {
      violations.push({ rel, lines, ceiling });
    } else if (!isLegacy && lines >= effectiveWarnLines) {
      warnings.push({ rel, lines, warnLines: effectiveWarnLines, ceiling });
    }
  }

  return {
    ok: violations.length === 0,
    checked: files.length,
    maxModularLines,
    warnLines: effectiveWarnLines,
    violations,
    warnings
  };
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
  const { root, maxLines, warnLines } = parseArgs(process.argv.slice(2));
  const res = checkFileSizes(root, maxLines, warnLines);
  if (!res.ok) {
    console.error(`✖ File-size budget exceeded (${res.violations.length} violation(s)):`);
    for (const v of res.violations) {
      console.error(`  - ${v.rel}: ${v.lines} lines (limit <= ${v.ceiling})`);
    }
    process.exit(1);
  }
  if (res.warnings.length > 0) {
    console.warn(`! Soft budget notice (${res.warnings.length} modular file(s) >= ${res.warnLines} lines):`);
    for (const w of res.warnings) {
      console.warn(`  - ${w.rel}: ${w.lines}/${w.ceiling} lines`);
    }
  }
  console.log(
    `✔ File-size guard PASSED (${res.checked} files checked; max modular file = ${res.maxModularLines} <= ${maxLines} lines)`
  );
}
