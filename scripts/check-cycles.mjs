#!/usr/bin/env node
/**
 * CI architectural dependency guard powered by TypeScript's own compiler AST (devDependency, zero runtime deps):
 * 1. Enforces 0 runtime circular dependencies across all `.ts` modules under `src/`
 *    (covering static `import`/`export ... from`, side-effect `import`, and static-literal dynamic `import()`).
 * 2. Enforces exact segment-by-segment case-sensitive relative import path resolution on disk
 *    from `rootDir` down to every directory and filename (preventing Windows/macOS leaks from breaking Linux CI).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

function parseArgs(argv) {
  let root = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') {
      if (!argv[i + 1]) {
        console.error('✖ Missing value for --root');
        process.exit(1);
      }
      root = path.resolve(argv[i + 1]);
      i++;
    } else {
      console.error(`✖ Unknown argument: ${argv[i]}`);
      process.exit(1);
    }
  }
  return { root };
}

function collectTsFiles(rootDir) {
  const files = [];
  const srcRoot = path.join(rootDir, 'src');
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
        walk(abs);
      } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        files.push(abs);
      }
    }
  };
  walk(srcRoot);
  return files.sort();
}

/**
 * Verifies every path segment from `baseRoot` down to `targetAbs` exists with EXACT case on disk.
 * Defeats Windows/macOS case-insensitive filesystems for both parent directories (`./SubDir/mod.js`)
 * and filenames (`./Mod.js`).
 */
function existsExactCaseFromRoot(baseRoot, targetAbs, dirCache) {
  const normRoot = path.resolve(baseRoot);
  const normTarget = path.resolve(targetAbs);
  const rel = path.relative(normRoot, normTarget);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    // Fallback for targets outside baseRoot: check basename + parent directory
    const dir = path.dirname(normTarget);
    const base = path.basename(normTarget);
    let entries = dirCache.get(dir);
    if (entries === undefined) {
      entries = fs.existsSync(dir) ? new Set(fs.readdirSync(dir)) : null;
      dirCache.set(dir, entries);
    }
    return entries !== null && entries.has(base);
  }

  const segments = rel.split(path.sep).filter(Boolean);
  let cur = normRoot;
  for (const seg of segments) {
    let entries = dirCache.get(cur);
    if (entries === undefined) {
      entries = fs.existsSync(cur) ? new Set(fs.readdirSync(cur)) : null;
      dirCache.set(cur, entries);
    }
    if (entries === null || !entries.has(seg)) {
      return false;
    }
    cur = path.join(cur, seg);
  }
  return true;
}

/**
 * Extracts all relative module specifiers from a TypeScript file using `ts.createSourceFile` AST.
 * Properly handles regex literals, nested template literals, comments, `import type`,
 * inline `{ type Foo, bar }`, `export type`, `export * from`, side-effect imports,
 * and static-literal dynamic `import('./...')`.
 */
function extractModuleImportsAst(absFile, sourceText) {
  const sf = ts.createSourceFile(absFile, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const results = [];

  const isImportTypeOnly = (node) => {
    const clause = node.importClause;
    if (!clause) return false; // side-effect `import './foo.js'` is runtime
    if (clause.isTypeOnly) return true;
    if (clause.name) return false; // default value import
    const bindings = clause.namedBindings;
    if (!bindings) return false;
    if (ts.isNamespaceImport(bindings)) return false;
    if (ts.isNamedImports(bindings)) {
      return bindings.elements.length > 0 && bindings.elements.every((el) => el.isTypeOnly);
    }
    return false;
  };

  const isExportTypeOnly = (node) => {
    if (node.isTypeOnly) return true;
    const clause = node.exportClause;
    if (!clause) return false; // `export * from './x.js'` is runtime
    if (ts.isNamespaceExport(clause)) return false; // `export * as ns from './x.js'` is runtime
    if (ts.isNamedExports(clause)) {
      return clause.elements.length > 0 && clause.elements.every((el) => el.isTypeOnly);
    }
    return false;
  };

  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      if (spec.startsWith('.')) {
        results.push({ specifier: spec, runtime: !isImportTypeOnly(node) });
      }
      return;
    }
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      const spec = node.moduleSpecifier.text;
      if (spec.startsWith('.')) {
        results.push({ specifier: spec, runtime: !isExportTypeOnly(node) });
      }
      return;
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      const spec = node.arguments[0].text;
      if (spec.startsWith('.')) {
        results.push({ specifier: spec, runtime: true });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return results;
}

export function checkSourceCyclesAndImports(rootDir) {
  const normRoot = path.resolve(rootDir);
  const files = collectTsFiles(normRoot);
  const fileByLower = new Map(files.map((f) => [path.resolve(f).toLowerCase(), path.resolve(f)]));
  const dirCache = new Map();
  const adj = new Map();
  const caseMismatches = [];
  let checkedImports = 0;

  for (const absFile of files) {
    const src = fs.readFileSync(absFile, 'utf8');
    const imports = extractModuleImportsAst(absFile, src);
    const deps = [];
    const relFile = path.relative(normRoot, absFile).split(path.sep).join('/');

    for (const imp of imports) {
      const spec = imp.specifier;
      if (!/\.(?:js|mjs|cjs|ts)$/.test(spec)) continue;
      checkedImports++;
      const dir = path.dirname(absFile);
      const tsCandidate = spec.endsWith('.js')
        ? path.resolve(dir, spec.slice(0, -3) + '.ts')
        : spec.endsWith('.ts')
          ? path.resolve(dir, spec)
          : null;
      const exactCandidate = path.resolve(dir, spec);

      const tsMatch = tsCandidate ? existsExactCaseFromRoot(normRoot, tsCandidate, dirCache) : false;
      const exactMatch = existsExactCaseFromRoot(normRoot, exactCandidate, dirCache);
      if (!tsMatch && !exactMatch) {
        caseMismatches.push({ file: relFile, specifier: spec });
        // Still link canonical on-disk target when it exists with different casing so associated cycles are also reported!
        if (imp.runtime && tsCandidate) {
          const canonicalHit = fileByLower.get(path.resolve(tsCandidate).toLowerCase());
          if (canonicalHit) deps.push(canonicalHit);
        }
        continue;
      }
      if (imp.runtime && tsMatch && tsCandidate) {
        deps.push(path.resolve(tsCandidate));
      }
    }
    adj.set(path.resolve(absFile), Array.from(new Set(deps)));
  }

  // Deterministic DFS cycle detection
  const visited = new Set();
  const onStack = new Set();
  const cycles = [];
  const seenCycles = new Set();

  const dfs = (node, trail) => {
    visited.add(node);
    onStack.add(node);
    for (const next of adj.get(node) || []) {
      if (!visited.has(next)) {
        dfs(next, [...trail, next]);
      } else if (onStack.has(next)) {
        const idx = trail.indexOf(next);
        const cycle = [...trail.slice(idx), next].map((p) =>
          path.relative(normRoot, p).split(path.sep).join('/')
        );
        const key = cycle.join(' -> ');
        if (!seenCycles.has(key)) {
          seenCycles.add(key);
          cycles.push(cycle);
        }
      }
    }
    onStack.delete(node);
  };

  for (const node of adj.keys()) {
    if (!visited.has(node)) dfs(node, [node]);
  }

  return {
    ok: cycles.length === 0 && caseMismatches.length === 0,
    checkedFiles: files.length,
    checkedImports,
    cycles,
    caseMismatches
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
  const { root } = parseArgs(process.argv.slice(2));
  const res = checkSourceCyclesAndImports(root);
  if (!res.ok) {
    if (res.cycles.length > 0) {
      console.error(`✖ Runtime circular dependencies detected (${res.cycles.length}):`);
      for (const c of res.cycles) {
        console.error(`  - ${c.join(' -> ')}`);
      }
    }
    if (res.caseMismatches.length > 0) {
      console.error(`✖ Case-sensitive relative import mismatches detected (${res.caseMismatches.length}):`);
      for (const m of res.caseMismatches) {
        console.error(`  - ${m.file} -> ${m.specifier}`);
      }
    }
    process.exit(1);
  }
  console.log(
    `✔ Dependency cycle & case-sensitive import guard PASSED (${res.checkedFiles} files, ${res.checkedImports} imports, 0 cycles, 0 case mismatches)`
  );
}
