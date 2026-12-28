import fs from 'node:fs';
import path from 'node:path';
import { findMatchingParenEnd, stripCommentsAndStrings, stripCommentsPreservingLiterals } from '../lexer.js';
import { listSafeCargoWorkspaceMembers } from '../red-receipt/cargo-workspace.js';
import { probeSpawnsDeclaredCliBin } from './cli-bin-guard.js';
import { collectCSharpProdTypeNames, maskCSharpCommentsAndStrings } from './csharp-probe.js';
import { hasJavaAsciiUnicodeEscape, maskJvmCommentsAndStrings } from './jvm-lexer.js';
import { RUST_NON_PROD_CRATES } from './types.js';

export function isNormalizedTestsPath(specifier: string): boolean {
  const cleaned = specifier.trim().replace(/\\/g, '/').split(/[?#]/)[0] ?? '';
  if (!cleaned) return false;
  const normalized = path.posix.normalize(cleaned);
  return /(?:^|\/)(?:tests|__tests__)(?:\/|$)/i.test(normalized);
}

export function isPythonTestsModuleName(modName: string): boolean {
  const cleaned = modName.trim();
  if (!cleaned) return false;
  return /^(?:\.*(?:tests|__tests__))(?:\.|$)/i.test(cleaned);
}

/**
 * Produces comment-stripped source (`code`) alongside an exact 1:1 offset-aligned
 * string-masked projection (`masked`) where string/template/docstring interiors are
 * blanked with spaces/newlines. Matches run on `masked` can never be spoofed by
 * comments, docstrings, or string literals, while `readStringAt(quoteIdx)` recovers
 * the exact original string content from `code`.
 */
export function buildOffsetAlignedCodeMask(
  raw: string,
  style: 'python' | 'c-family',
  isRust = false
): { code: string; masked: string } {
  let code = stripCommentsPreservingLiterals(raw.replace(/\r\n/g, '\n'), style, {
    nestedBlockComments: isRust
  });
  if (style === 'python') {
    // Fold explicit Python backslash line continuations outside comments (preserves 1:1 with masked)
    code = code.replace(/\\\n/g, '  ');
  }
  const masked = stripCommentsAndStrings(code, style, isRust);
  return { code, masked };
}

export function extractStringLiteralsInSlice(code: string, masked: string, start: number, end: number): string[] {
  const results: string[] = [];
  const sub = masked.slice(start, end);
  for (const m of sub.matchAll(/("""|'''|"|'|`)([\s\S]*?)\1/g)) {
    const delim = m[1]!;
    const absStart = start + (m.index ?? 0) + delim.length;
    const absEnd = absStart + (m[2]?.length ?? 0);
    results.push(code.slice(absStart, absEnd));
  }
  return results;
}

export function hasForbiddenTestsImport(raw: string, relPath = ''): boolean {
  const lower = relPath.toLowerCase();
  const isPy = lower.endsWith('.py');
  const isJsTs = !relPath || /\.[cm]?[jt]sx?$/i.test(lower);
  const isGo = lower.endsWith('.go');
  const isCpp = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/i.test(lower);
  const isCsharp = lower.endsWith('.cs');
  const isJvm = /\.(?:java|kt)$/i.test(lower);
  if (lower.endsWith('.java') && hasJavaAsciiUnicodeEscape(raw)) {
    return true;
  }
  const style: 'python' | 'c-family' = isPy ? 'python' : 'c-family';
  const { code, masked: baseMasked } = buildOffsetAlignedCodeMask(raw, style, lower.endsWith('.rs'));
  const masked = isCsharp
    ? maskCSharpCommentsAndStrings(raw)
    : isJvm
      ? maskJvmCommentsAndStrings(raw, lower.endsWith('.kt'))
      : baseMasked;

  // 1. JS/TS static imports (`import ... from 'x'`, `export ... from 'x'`, side-effect `import 'x'`),
  //    `require('x')`, `require.resolve('x')`, dynamic `import('x')`, `vi.mock`/`jest.mock`
  if (isJsTs) {
    const jsSpecRe =
      /(?:\b(?:from|import)\s+(['"])([^'"]*)\1|\brequire(?:\.resolve)?\s*\(\s*(['"])([^'"]*)\3|\bimport\s*\(\s*(['"`])([^'"`]*)\5|\b(?:vi|jest)\.(?:do)?[Mm]ock\s*\(\s*(['"])([^'"]*)\7)/g;
    for (const m of masked.matchAll(jsSpecRe)) {
      const fullIdx = m.index ?? 0;
      const quoteChar = m[1] ?? m[3] ?? m[5] ?? m[7] ?? '';
      const innerLen = (m[2] ?? m[4] ?? m[6] ?? m[8] ?? '').length;
      const qPos = masked.indexOf(quoteChar, fullIdx);
      if (qPos !== -1) {
        const spec = code.slice(qPos + 1, qPos + 1 + innerLen);
        if (isNormalizedTestsPath(spec)) return true;
      }
    }
  }

  // 2. Python imports (`from tests... import`, `from . import tests`, `import tests...`,
  //    semicolon/compound statements `x=1; import tests`, `if True: from tests import ...`,
  //    `importlib.import_module`/`import_module`/`__import__`/`runpy`/`sys.path`/`open("tests/...")`)
  if (isPy || !relPath) {
    for (const m of masked.matchAll(
      /(?:^|[;:\n])[ \t]*from[ \t]+(\.+|\.*[A-Za-z_][A-Za-z0-9_.]*)[ \t]+import[ \t]+([^\n;]+)/gm
    )) {
      const mod = (m[1] ?? '').trim();
      if (isPythonTestsModuleName(mod)) return true;
      // Check `from . import tests` / `from .. import tests as t`
      if (/^\.+$/.test(mod)) {
        const importedList = (m[2] ?? '').replace(/[()]/g, '');
        for (const item of importedList.split(',')) {
          const sym = item.trim().split(/\s+as\s+/i)[0]?.trim() ?? '';
          if (isPythonTestsModuleName(sym)) return true;
        }
      }
    }
    for (const m of masked.matchAll(/(?:^|[;:\n])[ \t]*import[ \t]+([^\n;]+)/gm)) {
      const items = (m[1] ?? '').split(',');
      for (const item of items) {
        const mod = item.trim().split(/\s+as\s+/i)[0]?.trim() ?? '';
        if (isPythonTestsModuleName(mod)) return true;
      }
    }
    // Call-based dynamic imports / path manipulation / file opens targeting `tests`
    for (const m of masked.matchAll(
      /\b(?:importlib\.import_module|import_module|__import__|runpy\.run_module|runpy\.run_path|sys\.path\.(?:insert|append|extend)|open)\s*\(/g
    )) {
      const openParen = (m.index ?? 0) + m[0].length - 1;
      const closeParen = findMatchingParenEnd(masked, openParen);
      const end = closeParen !== -1 ? closeParen : Math.min(masked.length, openParen + 240);
      const lits = extractStringLiteralsInSlice(code, masked, openParen + 1, end);
      for (const lit of lits) {
        if (
          isPythonTestsModuleName(lit) ||
          isNormalizedTestsPath(lit) ||
          /^(?:tests|__tests__)$/i.test(lit.trim())
        ) {
          return true;
        }
      }
    }
    // `sys.path += ["tests"]` or `sys.path = ["tests"] + sys.path`
    for (const m of masked.matchAll(/\bsys\.path\s*(?:\+?=)\s*([^\n;]+)/g)) {
      const start = (m.index ?? 0) + m[0].length - (m[1]?.length ?? 0);
      const lits = extractStringLiteralsInSlice(code, masked, start, start + (m[1]?.length ?? 0));
      for (const lit of lits) {
        if (isNormalizedTestsPath(lit) || /^(?:tests|__tests__)$/i.test(lit.trim())) return true;
      }
    }
  }

  // 3. Go imports referencing `.../tests`
  if (isGo || !relPath) {
    for (const m of masked.matchAll(/^[ \t]*import[ \t]+(?:[A-Za-z_][A-Za-z0-9_]*[ \t]+)?"([^"]*)"/gm)) {
      const qPos = masked.indexOf('"', m.index ?? 0);
      if (qPos !== -1) {
        const pkg = code.slice(qPos + 1, qPos + 1 + (m[1]?.length ?? 0));
        if (isNormalizedTestsPath(pkg)) return true;
      }
    }
    for (const block of masked.matchAll(/\bimport\s*\(/g)) {
      const openParen = (block.index ?? 0) + block[0].length - 1;
      const closeParen = findMatchingParenEnd(masked, openParen);
      if (closeParen !== -1) {
        for (const pkg of extractStringLiteralsInSlice(code, masked, openParen + 1, closeParen)) {
          if (isNormalizedTestsPath(pkg)) return true;
        }
      }
    }
  }

  // 4. C / C++ local includes targeting `tests/`
  if (isCpp || !relPath) {
    for (const m of masked.matchAll(/^[ \t]*#[ \t]*include[ \t]*"([^"]*)"/gm)) {
      const qPos = masked.indexOf('"', m.index ?? 0);
      if (qPos !== -1) {
        const hdr = code.slice(qPos + 1, qPos + 1 + (m[1]?.length ?? 0));
        if (isNormalizedTestsPath(hdr)) return true;
      }
    }
  }

  // 5. C# `using` directives targeting `*.Tests` / `*.Test` / `Tests.*` test namespaces
  if (isCsharp) {
    for (const m of masked.matchAll(/^[ \t]*using[ \t]+(?:static[ \t]+)?([A-Za-z_][A-Za-z0-9_.]*)[ \t]*;/gm)) {
      const ns = m[1] ?? '';
      if (ns && /(?:^|\.)(?:Tests?|__Tests__)(?:\.|$)/i.test(ns)) {
        return true;
      }
    }
  }

  // 6. Java / Kotlin `import` directives targeting `*.tests.*` / `*.test.*` / `tests.*` test packages
  //    (allow official test framework imports such as `org.junit.jupiter.api.Test`, `org.junit.Test`, `kotlin.test.*`)
  const JVM_FRAMEWORK_IMPORT_RE =
    /^(?:org\.junit\.|junit\.|org\.testng\.|kotlin\.test\.|io\.kotest\.|org\.assertj\.|org\.hamcrest\.|org\.mockito\.|io\.mockk\.|com\.google\.common\.truth\.|org\.spockframework\.|org\.easymock\.)/;
  if (isJvm) {
    for (const m of masked.matchAll(/^[ \t]*import[ \t]+(?:static[ \t]+)?([A-Za-z_][A-Za-z0-9_.*]*)[ \t]*;?/gm)) {
      const imp = m[1] ?? '';
      if (!imp || JVM_FRAMEWORK_IMPORT_RE.test(imp)) continue;
      if (/(?:^|\.)(?:tests?|__tests__)\./i.test(imp)) {
        return true;
      }
    }
  }

  return false;
}

const PY_STDLIB_OR_TEST =
  /^(?:pytest|unittest|os|sys|re|json|math|time|pathlib|typing|datetime|collections|itertools|functools|dataclasses|tempfile|subprocess|shutil|io|abc|enum|copy|random|hashlib|hmac|base64|uuid|decimal|fractions|asyncio|concurrent|threading|multiprocessing|logging|warnings|inspect|contextlib|tests?)(?:\.|$)/i;

function collectJavaProdTypeNames(projectRoot: string): string[] {
  const srcDir = path.join(projectRoot, 'src');
  if (!fs.existsSync(srcDir)) return [];
  const names = new Set<string>();
  const stack: Array<{ dir: string; depth: number }> = [{ dir: srcDir, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    if (depth > 5) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'test' && entry.name !== 'tests') {
          stack.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
      } else if (entry.isFile() && /\.(?:java|kt)$/i.test(entry.name)) {
        const stem = path.basename(entry.name, path.extname(entry.name));
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(stem)) names.add(stem);
        try {
          const text = stripCommentsPreservingLiterals(
            fs.readFileSync(path.join(dir, entry.name), 'utf8'),
            'c-family'
          );
          for (const tm of text.matchAll(/\b(?:class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
            if (tm[1]) names.add(tm[1]);
          }
        } catch {
          // Ignore unreadable Java source
        }
      }
    }
  }
  return Array.from(names);
}

const JS_NON_PROD_IMPORT_SPEC =
  /^(?:node:|vitest(?:\/|$)|jest(?:\/|$)|mocha(?:\/|$)|chai(?:\/|$)|ava(?:\/|$)|sinon(?:\/|$)|supertest(?:\/|$)|@testing-library\/)/i;

export function probeReferencesProdCode(raw: string, projectRoot?: string, relPath?: string): boolean {
  const lower = (relPath ?? '').toLowerCase();
  const isPythonFile = lower.endsWith('.py');
  const isJsTsFile = !relPath || /\.[cm]?[jt]sx?$/i.test(lower);
  const isGoFile = !relPath || lower.endsWith('.go');
  const isRustFile = !relPath || lower.endsWith('.rs');
  const isCppFile = !relPath || /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/i.test(lower);
  const isCsharpFile = !relPath || lower.endsWith('.cs');
  const isJvmFile = !relPath || /\.(?:java|kt)$/i.test(lower);
  const style: 'python' | 'c-family' = isPythonFile ? 'python' : 'c-family';
  const { code, masked: baseMasked } = buildOffsetAlignedCodeMask(raw, style, lower.endsWith('.rs'));
  const masked = lower.endsWith('.cs')
    ? maskCSharpCommentsAndStrings(raw)
    : /\.(?:java|kt)$/i.test(lower)
      ? maskJvmCommentsAndStrings(raw, lower.endsWith('.kt'))
      : baseMasked;

  // JS / TS imports (static, multiline, side-effect `import './...'`, `require`, dynamic `import()`)
  if (isJsTsFile) {
    const jsProdRe =
      /(?:\b(?:from|import)\s+(['"])([^'"]*)\1|\brequire\s*\(\s*(['"])([^'"]*)\3|\bimport\s*\(\s*(['"`])([^'"`]*)\5)/g;
    for (const m of masked.matchAll(jsProdRe)) {
      const fullIdx = m.index ?? 0;
      const quoteChar = m[1] ?? m[3] ?? m[5] ?? '';
      const innerLen = (m[2] ?? m[4] ?? m[6] ?? '').length;
      const qPos = masked.indexOf(quoteChar, fullIdx);
      if (qPos === -1) continue;
      const spec = code.slice(qPos + 1, qPos + 1 + innerLen).trim();
      if (!spec || JS_NON_PROD_IMPORT_SPEC.test(spec)) continue;
      if (isNormalizedTestsPath(spec)) continue;
      const posixSpec = spec.replace(/\\/g, '/');
      const norm = path.posix.normalize(posixSpec);
      if (
        posixSpec.startsWith('./') ||
        posixSpec.startsWith('../') ||
        norm.startsWith('../') ||
        /(?:^|\/)(?:src|lib|dist|app)\//i.test(norm)
      ) {
        return true;
      }
    }
    if (projectRoot && probeSpawnsDeclaredCliBin(code, masked, projectRoot)) {
      return true;
    }
  }
  // Python imports (masked so docstrings/strings can never spoof imports!)
  if (isPythonFile || !relPath) {
    for (const m of masked.matchAll(
      /(?:^|[;:\n])[ \t]*from[ \t]+(\.+|\.*[a-zA-Z_][a-zA-Z0-9_.]*)[ \t]+import[ \t]+([^\n;]+)/gm
    )) {
      const rawMod = (m[1] ?? '').trim();
      if (/^\.+$/.test(rawMod)) {
        // Relative package import `from . import mod`
        const importedList = (m[2] ?? '').replace(/[()]/g, '');
        for (const item of importedList.split(',')) {
          const sym = item.trim().split(/\s+as\s+/i)[0]?.trim() ?? '';
          if (sym && !PY_STDLIB_OR_TEST.test(sym) && !isPythonTestsModuleName(sym)) return true;
        }
        continue;
      }
      const mod = rawMod.replace(/^\.+/, '');
      if (mod && !PY_STDLIB_OR_TEST.test(mod) && !isPythonTestsModuleName(mod)) return true;
    }
    for (const m of masked.matchAll(/(?:^|[;:\n])[ \t]*import[ \t]+([^\n;]+)/gm)) {
      for (const item of (m[1] ?? '').split(',')) {
        const mod = item.trim().split(/\s+as\s+/i)[0]?.trim() ?? '';
        if (mod && !PY_STDLIB_OR_TEST.test(mod) && !isPythonTestsModuleName(mod)) return true;
      }
    }
    for (const m of masked.matchAll(/\b(?:importlib\.import_module|import_module)\s*\(/g)) {
      const openParen = (m.index ?? 0) + m[0].length - 1;
      const closeParen = findMatchingParenEnd(masked, openParen);
      if (closeParen !== -1) {
        for (const lit of extractStringLiteralsInSlice(code, masked, openParen + 1, closeParen)) {
          const mod = lit.trim().replace(/^\.+/, '');
          if (mod && !PY_STDLIB_OR_TEST.test(mod) && !isPythonTestsModuleName(mod)) return true;
        }
      }
    }
  }
  // Go single-line or grouped imports referencing a module/package path (contains `/`, not `/tests`)
  if (isGoFile) {
    for (const m of masked.matchAll(/^[ \t]*import[ \t]+(?:[a-zA-Z_][a-zA-Z0-9_]*[ \t]+)?"([^"]*)"/gm)) {
      const qPos = masked.indexOf('"', m.index ?? 0);
      if (qPos !== -1) {
        const pkg = code.slice(qPos + 1, qPos + 1 + (m[1]?.length ?? 0));
        if (pkg.includes('/') && !isNormalizedTestsPath(pkg)) return true;
      }
    }
    for (const block of masked.matchAll(/\bimport\s*\(/g)) {
      const openParen = (block.index ?? 0) + block[0].length - 1;
      const closeParen = findMatchingParenEnd(masked, openParen);
      if (closeParen !== -1) {
        for (const pkg of extractStringLiteralsInSlice(code, masked, openParen + 1, closeParen)) {
          if (pkg.includes('/') && !isNormalizedTestsPath(pkg)) return true;
        }
      }
    }
  }
  // Rust (`use crate::...`, `use super::...`, integration test `use my_crate::...`, `extern crate ...`,
  // or inline qualified paths `<declared_crate>::...` verified against root/workspace Cargo.toml manifests)
  if (isRustFile) {
    for (const m of masked.matchAll(
      /^[ \t]*(?:use[ \t]+([a-zA-Z_][a-zA-Z0-9_]*)::[a-zA-Z0-9_:{},* \t]+|extern[ \t]+crate[ \t]+([a-zA-Z_][a-zA-Z0-9_]*))/gm
    )) {
      const root = (m[1] ?? m[2] ?? '').trim();
      if (root && !RUST_NON_PROD_CRATES.test(root)) {
        return true;
      }
    }
    if (projectRoot) {
      try {
        const canonicalRoot = fs.realpathSync.native(path.resolve(projectRoot));
        const members = listSafeCargoWorkspaceMembers(projectRoot, canonicalRoot);
        const declaredCrates = new Set(
          members
            .map((m) => m.libIdent)
            .filter((id) => Boolean(id) && !RUST_NON_PROD_CRATES.test(id))
        );
        if (declaredCrates.size > 0) {
          const rustRootPrefixKeywords = new Set([
            'return', 'in', 'match', 'if', 'else', 'while', 'for', 'loop', 'let',
            'mut', 'ref', 'as', 'where', 'move', 'async', 'await', 'unsafe', 'pub',
            'use', 'break', 'yield', 'const', 'static', 'type', 'impl', 'trait', 'fn'
          ]);
          // Match ONLY root-level qualified crate paths (`crate_ident::...` or `::crate_ident::...`),
          // using lookahead `(?=\s*::)` so preceding tokens never consume `::`, strictly rejecting nested
          // suffixes across optional whitespace/newlines (`fake_crate:: crate_ident::`, `fake_crate\n::crate_ident::`,
          // `self::crate_ident::`, `x. crate_ident::`) while preserving `let x: crate_ident::T`,
          // `return crate_ident::check()`, and `return ::crate_ident::check()`.
          for (const m of masked.matchAll(/([A-Za-z_][A-Za-z0-9_]*)(?=\s*::)/g)) {
            if (!m[1] || !declaredCrates.has(m[1])) continue;
            const matchStart = m.index ?? 0;
            const immPrev = matchStart > 0 ? masked[matchStart - 1]! : '';
            if (/[A-Za-z0-9_.]/.test(immPrev)) continue;
            let k = matchStart - 1;
            while (k >= 0 && /\s/.test(masked[k]!)) k--;
            if (k >= 0 && masked[k] === '.') continue;
            if (k >= 1 && masked[k] === ':' && masked[k - 1] === ':') {
              // Preceded by `::` — valid ONLY as a global root path `::crate_ident::`, NOT `<expr>::crate_ident::`,
              // `r#return::crate_ident::`, `Wrap<u8>::crate_ident::`, or `<S as T>::crate_ident::`, while
              // preserving single-colon type annotations (`let x: ::crate_ident::T`), `-> ::crate_ident::T`, and `=> ::crate_ident::check()`.
              let beforeColons = k - 2;
              while (beforeColons >= 0 && /\s/.test(masked[beforeColons]!)) beforeColons--;
              if (beforeColons >= 0) {
                const prev = masked[beforeColons]!;
                if (prev === '.' || prev === ')' || prev === ']') continue;
                if (prev === ':' && beforeColons > 0 && masked[beforeColons - 1] === ':') continue;
                if (prev === '>') {
                  const arrowLead = beforeColons > 0 ? masked[beforeColons - 1]! : '';
                  if (arrowLead !== '-' && arrowLead !== '=') continue;
                }
                if (/[A-Za-z0-9_]/.test(prev)) {
                  let tokStart = beforeColons;
                  while (tokStart > 0 && /[A-Za-z0-9_]/.test(masked[tokStart - 1]!)) tokStart--;
                  const isRawIdent =
                    tokStart >= 2 &&
                    masked[tokStart - 1] === '#' &&
                    masked[tokStart - 2] === 'r' &&
                    (tokStart === 2 || !/[A-Za-z0-9_]/.test(masked[tokStart - 3]!));
                  if (isRawIdent) continue;
                  if (!rustRootPrefixKeywords.has(masked.slice(tokStart, beforeColons + 1))) continue;
                }
              }
            }
            return true;
          }
        }
      } catch {
        // Non-fatal fallback
      }
    }
  }
  // C / C++ local header includes (`#include "foo.h"` / `#include "src/..."`)
  if (isCppFile) {
    for (const m of masked.matchAll(/^[ \t]*#[ \t]*include[ \t]*"([^"]*)"/gm)) {
      const qPos = masked.indexOf('"', m.index ?? 0);
      if (qPos !== -1) {
        const hdr = code.slice(qPos + 1, qPos + 1 + (m[1]?.length ?? 0));
        if (hdr && !isNormalizedTestsPath(hdr) && !/(?:gtest|catch|unity)/i.test(hdr)) return true;
      }
    }
  }
  // C# `using AppNamespace;` (excluding System / test frameworks / *.Tests namespaces)
  // or same-namespace reference to a declared non-test C# production type
  if (isCsharpFile) {
    for (const m of masked.matchAll(/^[ \t]*using[ \t]+(?:static[ \t]+)?([A-Za-z_][A-Za-z0-9_.]*)[ \t]*;/gm)) {
      const ns = m[1] ?? '';
      if (
        ns &&
        !/^(?:System|Xunit|NUnit|MSTest|TUnit|Microsoft\.VisualStudio|Microsoft\.NET\.Test\.Sdk|FluentAssertions|Shouldly|Moq|NSubstitute|FakeItEasy)(?:\.|$)/i.test(
          ns
        ) &&
        !/(?:^|\.)(?:Tests?|__Tests__)(?:\.|$)/i.test(ns)
      ) {
        return true;
      }
    }
    if (projectRoot && relPath && lower.endsWith('.cs')) {
      const prodTypes = collectCSharpProdTypeNames(projectRoot);
      const selfStem = path.basename(relPath, '.cs');
      for (const typeName of prodTypes) {
        if (typeName === selfStem) continue;
        const re = new RegExp(`\\b${typeName}\\b`);
        if (re.test(masked)) {
          return true;
        }
      }
    }
  }
  // Java / Kotlin `import com.example.app...;` (STRICTLY scoped to .java/.kt so Python `import os.path` never matches!)
  if (isJvmFile) {
    if (lower.endsWith('.java') && hasJavaAsciiUnicodeEscape(raw)) {
      return false;
    }
    for (const m of masked.matchAll(/^[ \t]*import[ \t]+(?:static[ \t]+)?([A-Za-z_][A-Za-z0-9_.*]*)[ \t]*;?/gm)) {
      const imp = m[1] ?? '';
      if (
        imp.includes('.') &&
        !/^(?:java|javax|jakarta|kotlin|org\.junit|org\.testng|org\.assertj|org\.mockito|org\.hamcrest|org\.easymock|org\.spockframework|io\.kotest|io\.mockk|com\.google\.common\.truth)(?:\.|$)/i.test(
          imp
        ) &&
        !/(?:^|\.)(?:tests?|__tests__)(?:\.|$)/i.test(imp)
      ) {
        return true;
      }
    }
    // Default-package or same-package Java/Kotlin probes referencing declared `src/` production types directly
    if (projectRoot && relPath && /\.(?:java|kt)$/i.test(relPath)) {
      const prodTypes = collectJavaProdTypeNames(projectRoot);
      if (prodTypes.length > 0) {
        const selfStem = path.basename(relPath, path.extname(relPath));
        for (const typeName of prodTypes) {
          if (typeName === selfStem) continue;
          const re = new RegExp(`\\b${typeName}\\b`);
          if (re.test(masked)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}
