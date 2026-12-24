import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { RedEvidenceSummary } from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import { loadConfig } from '../config.js';
import { SpecRuleError } from '../errors.js';
import { CHANGE_META_FILE, getChangeDir } from '../paths.js';
import { readChangeMetadata } from '../validator.js';
import {
  countAssertionsInTestContent,
  extractAssertionTokens,
  stripStringsForAssertionScan
} from './assertion-scan.js';
import { extractTestBlocks, isStrictAppendOnlyBlockConserved } from './block-extract.js';
import { collectEsmStaticImportBindings, matchesAnyStaticEsmImportBinding } from './esm-bindings.js';
import { computeProductionTokenFingerprint, sha256 } from './fingerprint.js';
import { extractImportMetadata } from './import-lexer.js';
import { isBareSourceOrTestFileToken } from './js-python-specializers.js';
import { classifyRedOutput } from './output-classifier.js';
import {
  computeOutsideSkeleton,
  DISALLOWED_JAVA_NEW_TEST_RE,
  DISALLOWED_NEW_TEST_BLOCK_RE,
  extractReferencedIdentifiersFromBlocks,
  hasTopLevelShadowingOrRebinding
} from './skeleton-guard.js';
import { findRegisteredSliceWorktreeMatch } from './slice-guard.js';
import {
  extractExplicitTestFilesFromCommand,
  listTargetTestFiles,
  resolveRedCommand,
  runRedCommand
} from './test-discovery.js';
import {
  RED_RECEIPT_FILE,
  type RedReceipt,
  type RedTestFileSnapshot,
  type RedVerificationCheck,
  type TestBlockSnapshot
} from './types.js';

export async function recordRedReceipt(
  projectRoot: string,
  changeId: string,
  options: {
    testCommand?: string;
    timeoutMs?: number;
    safeDirectExec?: { exe: string; args: string[]; env?: NodeJS.ProcessEnv };
  } = {}
): Promise<RedReceipt> {
  // Block recording TDD RED inside a registered SpecRule slice worktree (including detached HEAD
  // and monorepo subdirectories), while never blocking the primary worktree or ordinary developer worktrees.
  const sliceMatch = findRegisteredSliceWorktreeMatch(projectRoot, changeId);
  if (sliceMatch) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: Cannot record TDD RED inside registered slice worktree "${sliceMatch.slice}" (${sliceMatch.branch}). Record 1 TDD RED receipt on the primary worktree branch BEFORE creating slice worktrees, then implement GREEN strictly inside each slice worktree.`
    );
  }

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
  if (!options.safeDirectExec && isBareSourceOrTestFileToken(cmd)) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      `RED_RECEIPT_INVALID: --test expects a runnable test command (e.g. \`npx vitest run <file>\`, \`pytest <file>\`, \`cargo test -p <pkg> --test <name>\`), not a bare source/test file path ("${cmd}").`
    );
  }

  const testRelPaths = listTargetTestFiles(projectRoot, cmd);
  if (testRelPaths.length === 0) {
    throw new SpecRuleError(
      'RED_RECEIPT_INVALID',
      'RED_RECEIPT_INVALID: No test files found in workspace. Write failing test(s) BEFORE running `specrule verify --red`.'
    );
  }

  const extraAssertionPatterns = config.verification.extraAssertionPatterns;
  const testFiles: RedTestFileSnapshot[] = [];
  for (const rel of testRelPaths) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    const content = fs.readFileSync(abs, 'utf8');
    const importMeta = extractImportMetadata(content);
    const scanOpts = { extraAssertionPatterns, filePath: rel };
    const blocks = extractTestBlocks(content, scanOpts);
    const redBlockIds = new Set(blocks.map((b) => b.id));
    testFiles.push({
      relPath: rel,
      sha256: sha256(content),
      assertionCount: countAssertionsInTestContent(content, scanOpts),
      blocks,
      importStatements: importMeta.importStatements,
      importedIdentifiers: importMeta.importedIdentifiers,
      outsideSkeleton: computeOutsideSkeleton(content, redBlockIds)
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
  const run = await runRedCommand(cmd, projectRoot, options.timeoutMs ?? 60_000, options.safeDirectExec);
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

  // Cross-verify ESM missing-export SyntaxErrors against actual static import bindings
  // (restricted to explicitly targeted test file(s) when present in `cmd` to prevent cross-file
  // borrowing across unrelated dirty test files, checking original exported name, in-repo relative
  // specifier match, URL query parity, and verifying target module does NOT already export the symbol).
  if (classification.missingEsmExports && classification.missingEsmExports.length > 0) {
    const explicitCmdTests = extractExplicitTestFilesFromCommand(projectRoot, cmd);
    const scopedTestFiles =
      explicitCmdTests.length > 0
        ? testFiles.filter((tf) => explicitCmdTests.includes(tf.relPath))
        : testFiles;
    const validBindings = collectEsmStaticImportBindings(projectRoot, scopedTestFiles);
    for (const reported of classification.missingEsmExports) {
      if (!matchesAnyStaticEsmImportBinding(projectRoot, validBindings, reported)) {
        throw new SpecRuleError(
          'RED_RECEIPT_INVALID',
          `RED_RECEIPT_INVALID: Reported ESM missing export "${reported.exportName}" from "${reported.moduleSpecifier}" does not match any unexported in-repo static import binding in target test file(s).`
        );
      }
    }
  }

  const now = new Date().toISOString();
  const tail = run.output
    .trim()
    .split(/\r?\n/)
    .slice(-15)
    .join('\n');

  const meta = readChangeMetadata(changeDir, changeId);
  const receipt: RedReceipt = {
    version: 1,
    changeId,
    recordedAt: now,
    command: cmd,
    exitCode: run.exitCode,
    quality: classification.quality,
    classificationReason: classification.reason,
    prodFingerprintAtRed,
    ...(meta.baseSha ? { baseShaAtRed: meta.baseSha } : {}),
    failedCount: classification.failedCount,
    outputTail: tail || '(no output)',
    testFiles
  };

  writeFileAtomically(
    path.join(changeDir, RED_RECEIPT_FILE),
    `${JSON.stringify(receipt, null, 2)}\n`
  );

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

  const extraAssertionPatterns = loadConfig(projectRoot).verification.extraAssertionPatterns;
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

    // Additive edits & benign formatting/comment tweaks are allowed ONLY if:
    // 1. All RED import statements remain intact and outside-block skeleton is strictly conserved
    //    (blocks `if (false)`/`describe.skip` wrappers, `@unittest.skip` decorators, `before` hooks,
    //    multiline import swaps, destructuring shadowing, and top-level rebinding);
    // 2. Duplicate RED block IDs are rejected (no Map overwrite!) and every recorded RED test block
    //    is conserved verbatim or via strict token-boundary append-only extension.
    const scanOpts = { extraAssertionPatterns, filePath: snap.relPath };
    const currentBlocks = extractTestBlocks(currentContent, scanOpts);
    const currentById = new Map<string, TestBlockSnapshot[]>();
    for (const b of currentBlocks) {
      const list = currentById.get(b.id) ?? [];
      list.push(b);
      currentById.set(b.id, list);
    }
    const origById = new Map<string, TestBlockSnapshot[]>();
    for (const b of snap.blocks) {
      const list = origById.get(b.id) ?? [];
      list.push(b);
      origById.set(b.id, list);
    }
    const currentAssertions = countAssertionsInTestContent(currentContent, scanOpts);

    let fileTampered = false;
    if (currentAssertions < snap.assertionCount) {
      fileTampered = true;
      droppedBlocks.push(
        `${snap.relPath} (assertions dropped ${snap.assertionCount} -> ${currentAssertions})`
      );
    }

    const redBlockIds = new Set(snap.blocks.map((b) => b.id));
    const newBenignJavaTestIds = new Set<string>();
    for (const nowBlock of currentBlocks) {
      if (
        !redBlockIds.has(nowBlock.id) &&
        nowBlock.blockKind === 'c-family' &&
        /^test_[A-Za-z0-9_]+$/.test(nowBlock.id)
      ) {
        const blockCodeOnly = stripStringsForAssertionScan(nowBlock.normalizedBody, 'c-family');
        if (
          !DISALLOWED_NEW_TEST_BLOCK_RE.test(blockCodeOnly) &&
          !DISALLOWED_JAVA_NEW_TEST_RE.test(blockCodeOnly)
        ) {
          newBenignJavaTestIds.add(nowBlock.id);
        }
      }
    }
    const protectedIds = new Set<string>([
      ...(snap.importedIdentifiers ?? []),
      ...extractReferencedIdentifiersFromBlocks(snap.blocks, snap.outsideSkeleton),
      'assert',
      'expect',
      'test',
      'it',
      'describe',
      'context',
      'suite'
    ]);
    if (snap.outsideSkeleton !== undefined) {
      const nowOutsideSkeleton = computeOutsideSkeleton(currentContent, redBlockIds, {
        ignoreNewSafeImports: {
          origImports: new Set(snap.importStatements ?? []),
          protectedIds,
          newBenignJavaTestIds
        }
      });
      if (nowOutsideSkeleton !== snap.outsideSkeleton) {
        fileTampered = true;
        droppedBlocks.push(
          `${snap.relPath} (outside-block structure, wrapper, decorator, or import altered)`
        );
      }
    }

    // Guard against newly added test blocks poisoning shared imported/outer/ambient state.
    // Do NOT include strictly function-local identifiers from other RED test bodies (e.g. `err`, `res`,
    // `delays`) here, otherwise an unrelated appended test declaring its own local `const err = ...;
    // err.code = 'EAGAIN'` false-positives as mutating a protected symbol.
    const outerProtectedIds = new Set<string>([
      ...(snap.importedIdentifiers ?? []),
      ...extractReferencedIdentifiersFromBlocks([], snap.outsideSkeleton)
    ]);
    const sharedStateProtectedIds = new Set<string>([
      ...outerProtectedIds,
      'assert', 'expect', 'test', 'it', 'describe', 'context', 'suite',
      'process', 'console', 'global', 'globalThis', 'window', 'self', 'this', 'cls', 'document',
      'Math', 'Date', 'Object', 'Array', 'JSON', 'Buffer', 'Number', 'String',
      'Boolean', 'Symbol', 'Function', 'Promise', 'Map', 'Set', 'Error', 'RegExp',
      'URL', 'Reflect', 'Proxy', 'Intl', 'fetch', 'crypto', 'performance',
      'sys', 'os', 'builtins', 'System', 'Runtime', 'Environment', 'Thread', 'TimeZone', 'Locale'
    ]);
    for (const nowBlock of currentBlocks) {
      if (redBlockIds.has(nowBlock.id)) continue;
      const blockStyle: 'c-family' | 'python' = nowBlock.blockKind === 'python' ? 'python' : 'c-family';
      const blockCodeOnly = stripStringsForAssertionScan(nowBlock.normalizedBody, blockStyle);
      if (DISALLOWED_NEW_TEST_BLOCK_RE.test(blockCodeOnly)) {
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (disallowed state/assertion mutation in added test)`);
        continue;
      }
      // Multi-hop property/subscript assignment (`OBJ.box.val = 1`, `NESTED[0][1] = 2`, `SHARED[0] //= 2`).
      // Require a non-empty subscript (`[\s*[^\s\]][^\]]*]`) so TypeScript array type annotations
      // (`number[] = []`, `Foo[] = []`) never false-positive, and skip plain `=` directly inside a
      // typed variable declaration (`const err: NodeJS.ErrnoException = ...`, `let v: Foo['k'] = ...`).
      const propAssignRe =
        /\b([A-Za-z_$][\w$]*)(?:\s*(?:\.[A-Za-z_$][\w$]*|\[\s*[^\s\]][^\]]*\]))+\s*((?:\*\*|\/\/|<<|>>|[+\-*/%&|^@])?=(?![=>])|\+\+|--)/g;
      let pm: RegExpExecArray | null;
      let mutatedProtected = false;
      while ((pm = propAssignRe.exec(blockCodeOnly)) !== null) {
        if (!sharedStateProtectedIds.has(pm[1]!)) continue;
        const op = pm[2]!;
        if (op === '=' && blockStyle === 'c-family') {
          const prefix = blockCodeOnly.slice(0, pm.index);
          if (
            /(?:^|[^\w$.])(?:const|let|var|val)\s+[A-Za-z_$][\w$]*[!?]?\s*:\s*(?:readonly\s+)?$/.test(
              prefix
            )
          ) {
            continue;
          }
        }
        fileTampered = true;
        mutatedProtected = true;
        droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates protected symbol "${pm[1]}")`);
        break;
      }
      if (mutatedProtected) continue;
      if (blockStyle === 'python') {
        // Use `normalizedLines` (preserving statement newlines!) and fold explicit `\` continuations.
        const pyCode = (
          nowBlock.normalizedLines
            ? stripStringsForAssertionScan(nowBlock.normalizedLines.join('\n'), 'python')
            : blockCodeOnly
        ).replace(/\\\r?\n/g, ' ');

        // 0. Block in-place mutable container methods (`SHARED.clear()`, `CONFIG.update(...)`, `OBJ.box.append(...)`)
        //    and `del SHARED[0]` / `del OBJ.attr` on any protected outer symbol
        const pyContainerMutRe =
          /\b([A-Za-z_][\w$]*)(?:\s*(?:\.[A-Za-z_][\w$]*|\[[^\]]*\]))*\s*\.\s*(?:append|extend|insert|pop|remove|clear|sort|reverse|update|setdefault|popitem|add|discard|difference_update|intersection_update|symmetric_difference_update)\s*\(/g;
        let cm: RegExpExecArray | null;
        while ((cm = pyContainerMutRe.exec(pyCode)) !== null) {
          if (sharedStateProtectedIds.has(cm[1]!)) {
            fileTampered = true;
            mutatedProtected = true;
            droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates protected container "${cm[1]}")`);
            break;
          }
        }
        if (mutatedProtected) continue;

        const pyDelPropRe = /\bdel\s+(?:[(*\s]*)([A-Za-z_][\w$]*)(?:\s*(?:\.[A-Za-z_][\w$]*|\[[^\]]*\]))+/g;
        let dm: RegExpExecArray | null;
        while ((dm = pyDelPropRe.exec(pyCode)) !== null) {
          if (sharedStateProtectedIds.has(dm[1]!)) {
            fileTampered = true;
            mutatedProtected = true;
            droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates protected symbol "${dm[1]}")`);
            break;
          }
        }
        if (mutatedProtected) continue;

        // In Python, bare assignments inside a `def` test block create strictly local bindings
        // UNLESS the symbol is explicitly declared `global` or `nonlocal` in that block.
        const declaredOuter = new Set<string>();
        for (const gm of pyCode.matchAll(
          /(?:^|[;:\n])[ \t]*(?:global|nonlocal)[ \t]+([A-Za-z_][\w]*(?:[ \t]*,[ \t]*[A-Za-z_][\w]*)*)/g
        )) {
          for (const sym of gm[1]!.split(',')) {
            const trimmed = sym.trim();
            if (trimmed && outerProtectedIds.has(trimmed)) declaredOuter.add(trimmed);
          }
        }
        if (declaredOuter.size > 0) {
          // 1. Walrus `sym := ...` at any nesting depth
          for (const wm of pyCode.matchAll(/\b([A-Za-z_][\w]*)\s*:=/g)) {
            if (declaredOuter.has(wm[1]!)) {
              fileTampered = true;
              mutatedProtected = true;
              droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates outer static/shared symbol "${wm[1]}")`);
              break;
            }
          }
          // Helper: extract bare target identifiers from a Python assignment/unpacking target expression
          // (handles `(SECRET, y)`, `[SECRET, y]`, `*SECRET, y`, ignoring dotted `.attr` and subscript `[idx]`).
          const findDeclaredTargetInLhs = (lhsExpr: string): string | null => {
            const cleaned = lhsExpr.replace(/\.[A-Za-z_][\w]*/g, ' ').replace(/\[[^\]]*\]/g, (m) => {
              // Keep list-unpacking `[a, b]` while dropping subscript `arr[i]`
              return /^\[/.test(m) ? m : ' ';
            });
            // Strip subscript `ident[...]` ONLY when preceded by an identifier (preserves `[SECRET, y]`)
            let noSubscripts = '';
            let i = 0;
            while (i < lhsExpr.length) {
              const ch = lhsExpr[i]!;
              if (ch === '[' && i > 0 && /[\w)\]]/.test(lhsExpr[i - 1]!)) {
                let d = 1;
                i++;
                while (i < lhsExpr.length && d > 0) {
                  if (lhsExpr[i] === '[') d++;
                  else if (lhsExpr[i] === ']') d--;
                  i++;
                }
                continue;
              }
              noSubscripts += ch;
              i++;
            }
            const bareOnly = noSubscripts.replace(/\.[A-Za-z_][\w]*/g, ' ');
            void cleaned;
            for (const tm of bareOnly.matchAll(/\b([A-Za-z_][\w]*)\b/g)) {
              if (declaredOuter.has(tm[1]!)) return tm[1]!;
            }
            return null;
          };

          // 2. Statement-level split at depth 0, PRESERVING full statement text (including `()`/`[]` for unpacking!)
          if (!mutatedProtected) {
            const checkPythonStmt = (stmt: string): string | null => {
              const s = stmt.trim();
              if (!s) return null;

              // Find ALL depth-0 assignment operators (`=`, `+=`, `//=`, `**=`, `<<=`, `>>=`, `@=`, etc., not `==`/`!=`/`<=`/`>=`/`:=`)
              // Handles chained assignments (`_ = SECRET = "x"`) AND tuple/list/starred unpacking (`(SECRET, _) = ...`, `[SECRET, y] = ...`, `*SECRET, y = ...`)
              let d = 0;
              let segStart = 0;
              for (let k = 0; k < s.length; k++) {
                const c = s[k]!;
                if (c === '(' || c === '[' || c === '{') { d++; continue; }
                if (c === ')' || c === ']' || c === '}') { if (d > 0) d--; continue; }
                if (d === 0 && c === '=') {
                  const prev = k > 0 ? s[k - 1]! : '';
                  const next = k + 1 < s.length ? s[k + 1]! : '';
                  if (next === '=' || prev === '!' || prev === '<' || prev === '>' || prev === ':') {
                    // Check `<<=` / `>>=` compound assignment where prev === '<' or '>' and s[k-2] === prev
                    const isShiftAssign =
                      (prev === '<' || prev === '>') && k >= 2 && s[k - 2] === prev && next !== '=';
                    if (!isShiftAssign) continue;
                  }
                  const lhs = s.slice(segStart, k).replace(/(?:\*\*|\/\/|<<|>>|[+\-*/%&|^@])\s*$/, '').trim();
                  const hit = findDeclaredTargetInLhs(lhs);
                  if (hit) return hit;
                  segStart = k + 1;
                }
              }

              const delM = s.match(/^del\s+(.+)$/);
              if (delM) {
                const hit = findDeclaredTargetInLhs(delM[1]!);
                if (hit) return hit;
              }
              const forM = s.match(/^(?:async\s+)?for\s+([\s\S]+?)\s+in\b/);
              if (forM) {
                const hit = findDeclaredTargetInLhs(forM[1]!);
                if (hit) return hit;
              }
              for (const asM of s.matchAll(/\bas\s+([A-Za-z_(*[][\w\s,*()[\]]*)/g)) {
                const hit = findDeclaredTargetInLhs(asM[1]!);
                if (hit) return hit;
              }
              return null;
            };

            let depth = 0;
            let stmtBuf = '';
            for (let ci = 0; ci <= pyCode.length; ci++) {
              const ch = ci < pyCode.length ? pyCode[ci]! : '\n';
              if (ch === '(' || ch === '[' || ch === '{') {
                depth++;
                stmtBuf += ch;
                continue;
              }
              if (ch === ')' || ch === ']' || ch === '}') {
                if (depth > 0) depth--;
                stmtBuf += ch;
                continue;
              }
              if (depth === 0) {
                const isColonSplit = ch === ':' && pyCode[ci + 1] !== '=';
                if (ch === '\n' || ch === ';' || isColonSplit) {
                  const hit = checkPythonStmt(stmtBuf);
                  if (hit) {
                    fileTampered = true;
                    mutatedProtected = true;
                    droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates outer static/shared symbol "${hit}")`);
                    break;
                  }
                  stmtBuf = '';
                  continue;
                }
              }
              stmtBuf += ch;
            }
          }
        }
        if (mutatedProtected) continue;
      } else {
        // Bare assignment / compound assignment / increment against outer-scope static/module fields
        const bareAssignRe =
          /(?:^|[;{}()\n]\s*)([A-Za-z_$][\w$]*)\s*(?:[+\-*/%&|^]?=(?!=)|\+\+|--)/g;
        let bm: RegExpExecArray | null;
        while ((bm = bareAssignRe.exec(blockCodeOnly)) !== null) {
          if (outerProtectedIds.has(bm[1]!)) {
            fileTampered = true;
            mutatedProtected = true;
            droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates outer static/shared symbol "${bm[1]}")`);
            break;
          }
        }
        if (mutatedProtected) continue;
        const prefixIncRe = /(?:\+\+|--)\s*([A-Za-z_$][\w$]*)/g;
        let im: RegExpExecArray | null;
        while ((im = prefixIncRe.exec(blockCodeOnly)) !== null) {
          if (outerProtectedIds.has(im[1]!)) {
            fileTampered = true;
            droppedBlocks.push(`${snap.relPath}::${nowBlock.id} (mutates outer static/shared symbol "${im[1]}")`);
            break;
          }
        }
      }
    }

    if (snap.importStatements && snap.importStatements.length > 0) {
      const currentImportMeta = extractImportMetadata(currentContent);
      const currentImportSet = new Set(currentImportMeta.importStatements);
      for (const imp of snap.importStatements) {
        if (!currentImportSet.has(imp)) {
          fileTampered = true;
          droppedBlocks.push(`${snap.relPath} (import modified/removed: ${imp.slice(0, 60)})`);
          break;
        }
      }
      const shadowViolation = hasTopLevelShadowingOrRebinding(
        currentContent,
        snap.importedIdentifiers ?? [],
        snap.importStatements
      );
      if (shadowViolation) {
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath} (${shadowViolation})`);
      }
    }

    for (const [blockId, origList] of origById.entries()) {
      const nowList = currentById.get(blockId) ?? [];
      if (nowList.length !== origList.length) {
        fileTampered = true;
        droppedBlocks.push(`${snap.relPath}::${blockId} (block count ${origList.length} -> ${nowList.length})`);
        continue;
      }
      for (let idx = 0; idx < origList.length; idx++) {
        const origBlock = origList[idx]!;
        const nowBlock = nowList[idx]!;
        if (nowBlock.normalizedBody === origBlock.normalizedBody) {
          continue;
        }
        if (!isStrictAppendOnlyBlockConserved(origBlock, nowBlock)) {
          fileTampered = true;
          droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
          continue;
        }
        const origTokens =
          origBlock.assertionTokens ??
          extractAssertionTokens(origBlock.normalizedBody, 'c-family', scanOpts);
        const nowTokens =
          nowBlock.assertionTokens ??
          extractAssertionTokens(nowBlock.normalizedBody, 'c-family', scanOpts);
        if (origTokens.length > 0) {
          const nowPool = [...nowTokens];
          let missing = false;
          for (const tok of origTokens) {
            const pos = nowPool.indexOf(tok);
            if (pos === -1) {
              missing = true;
              break;
            }
            nowPool.splice(pos, 1);
          }
          if (missing) {
            fileTampered = true;
            droppedBlocks.push(`${snap.relPath}::${origBlock.id}`);
          }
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

export const verifyRedReceiptConservation = verifyRedReceiptAtGreen;

