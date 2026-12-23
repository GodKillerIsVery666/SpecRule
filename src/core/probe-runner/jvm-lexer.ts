import { SpecRuleError } from '../errors.js';
import { WIN_RESERVED_DEVICE_RE } from './types.js';

export interface JvmTypeDecl {
  kind: 'class' | 'interface' | 'enum' | 'record' | 'object';
  name: string;
  fqn: string;
  pkg: string | null;
  modifiers: string[];
  isNested: boolean;
}

export const SAFE_JVM_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const SAFE_JVM_FQN_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;

// JLS §3.3 translates `\u+XXXX` BEFORE lexing comments/strings. Rejecting ASCII `\u+0000`–`\u+007f`
// prevents comment/string breakouts (`// \u000a class Spoof`, `/* \u002a\u002f`) while allowing
// legitimate non-ASCII test strings (e.g. `\u4e2d\u6587`).
const JAVA_ASCII_UNICODE_ESCAPE_RE = /(?<!\\)(?:\\\\)*\\u+00[0-7][0-9a-fA-F]/;

const JVM_MODIFIERS = new Set([
  'public',
  'private',
  'protected',
  'internal',
  'abstract',
  'final',
  'open',
  'sealed',
  'non',
  'static',
  'strictfp',
  'data',
  'value',
  'inner',
  'companion',
  'annotation',
  'actual',
  'expect'
]);

export function hasJavaAsciiUnicodeEscape(raw: string): boolean {
  return JAVA_ASCII_UNICODE_ESCAPE_RE.test(raw);
}

/**
 * Stack-aware Java / Kotlin lexical masker that masks line comments, block comments
 * (including Kotlin nested block comments), Java text blocks `"""..."""`,
 * Kotlin raw strings `"""..."""` with `${ ... }` interpolation holes, regular `"..."` strings
 * (with Kotlin `${ ... }` interpolation holes), and char literals `'c'`, preserving newlines.
 */
export function maskJvmCommentsAndStrings(raw: string, isKotlin = false): string {
  const src = raw.replace(/\r\n/g, '\n');
  const len = src.length;
  const out: string[] = [];

  const pushBlank = (start: number, end: number): void => {
    for (let k = start; k < end; k++) {
      out.push(src[k] === '\n' ? '\n' : ' ');
    }
  };

  const scanKotlinTemplateHole = (startIdx: number): number => {
    let i = startIdx;
    let nestedBraces = 0;
    while (i < len) {
      const ch = src[i]!;
      if (ch === '}' && nestedBraces === 0) {
        out.push(' ');
        return i + 1;
      }
      const nextLit = tryScanCommentOrLiteral(i);
      if (nextLit !== -1) {
        i = nextLit;
        continue;
      }
      if (ch === '{') nestedBraces++;
      else if (ch === '}' && nestedBraces > 0) nestedBraces--;
      out.push(ch === '\n' ? '\n' : ' ');
      i++;
    }
    return i;
  };

  const scanTripleQuoted = (startIdx: number): number => {
    pushBlank(startIdx, startIdx + 3);
    let i = startIdx + 3;
    while (i < len) {
      if (!isKotlin && src[i] === '\\' && i + 1 < len) {
        pushBlank(i, i + 2);
        i += 2;
        continue;
      }
      if (src.slice(i, i + 3) === '"""') {
        // In Kotlin raw strings, trailing `""""` leaves final 3 quotes as closing delimiter
        if (isKotlin) {
          let qRun = 3;
          while (i + qRun < len && src[i + qRun] === '"') qRun++;
          pushBlank(i, i + qRun);
          return i + qRun;
        }
        pushBlank(i, i + 3);
        return i + 3;
      }
      if (isKotlin && src[i] === '$' && i + 1 < len && src[i + 1] === '{') {
        pushBlank(i, i + 2);
        i = scanKotlinTemplateHole(i + 2);
        continue;
      }
      out.push(src[i] === '\n' ? '\n' : ' ');
      i++;
    }
    return i;
  };

  const scanDoubleQuoted = (startIdx: number): number => {
    out.push(' ');
    let i = startIdx + 1;
    while (i < len) {
      const ch = src[i]!;
      if (ch === '\\' && i + 1 < len) {
        pushBlank(i, i + 2);
        i += 2;
        continue;
      }
      if (isKotlin && ch === '$' && i + 1 < len && src[i + 1] === '{') {
        pushBlank(i, i + 2);
        i = scanKotlinTemplateHole(i + 2);
        continue;
      }
      if (ch === '"') {
        out.push(' ');
        return i + 1;
      }
      if (ch === '\n') {
        out.push('\n');
        return i + 1;
      }
      out.push(' ');
      i++;
    }
    return i;
  };

  const tryScanCommentOrLiteral = (i: number): number => {
    const ch = src[i]!;
    const next = i + 1 < len ? src[i + 1]! : '';

    // Line comment `//`
    if (ch === '/' && next === '/') {
      let j = i + 2;
      while (j < len && src[j] !== '\n') j++;
      pushBlank(i, j);
      if (j < len && src[j] === '\n') {
        out.push('\n');
        j++;
      }
      return j;
    }

    // Block comment `/* ... */` (nested for Kotlin)
    if (ch === '/' && next === '*') {
      let j = i + 2;
      let depth = 1;
      while (j < len && depth > 0) {
        if (isKotlin && src[j] === '/' && j + 1 < len && src[j + 1] === '*') {
          depth++;
          j += 2;
          continue;
        }
        if (src[j] === '*' && j + 1 < len && src[j + 1] === '/') {
          depth--;
          j += 2;
          continue;
        }
        j++;
      }
      pushBlank(i, j);
      return j;
    }

    // Triple-quoted Java text block / Kotlin raw string `"""..."""`
    if (ch === '"' && src.slice(i, i + 3) === '"""') {
      return scanTripleQuoted(i);
    }

    // Regular double-quoted string `"..."`
    if (ch === '"') {
      return scanDoubleQuoted(i);
    }

    // Kotlin backtick-escaped identifier (e.g. ``fun `rejects /* comment`()``)
    if (isKotlin && ch === '`') {
      let j = i + 1;
      while (j < len && src[j] !== '`' && src[j] !== '\n') j++;
      if (j < len && src[j] === '`') j++;
      pushBlank(i, j);
      return j;
    }

    // Char literal `'c'`
    if (ch === "'") {
      let j = i + 1;
      while (j < len) {
        if (src[j] === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (src[j] === "'") {
          j++;
          break;
        }
        if (src[j] === '\n') break;
        j++;
      }
      pushBlank(i, j);
      return j;
    }

    return -1;
  };

  let i = 0;
  while (i < len) {
    const nextIdx = tryScanCommentOrLiteral(i);
    if (nextIdx !== -1) {
      i = nextIdx;
      continue;
    }
    out.push(src[i]!);
    i++;
  }

  return out.join('');
}

export function extractJvmTypesWithPackage(
  rawSource: string,
  isKotlin = false
): { pkg: string | null; types: JvmTypeDecl[] } {
  const masked = maskJvmCommentsAndStrings(rawSource, isKotlin);
  let pkg: string | null = null;
  const types: JvmTypeDecl[] = [];

  // Keep `.`, `;`, `{`, `}`, `(`, `)`, `[`, `]`, `:`, `,`, `@`, `\n` for annotations & Kotlin packages
  const tokenRe = /[{}();,:.\[\]@\n]|[A-Za-z_$][A-Za-z0-9_$]*/g;
  const rawTokens: string[] = [];
  for (const m of masked.matchAll(tokenRe)) {
    rawTokens.push(m[0]!);
  }

  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  const typeBraceStack: number[] = [];
  let pendingTypeBody = false;

  const prevNonNewline = (idx: number): string => {
    for (let k = idx - 1; k >= 0; k--) {
      if (rawTokens[k] !== '\n') return rawTokens[k]!;
    }
    return '';
  };

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i]!;
    if (tok === '\n') continue;
    if (tok === '(') {
      parenDepth++;
      continue;
    }
    if (tok === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (tok === '[') {
      bracketDepth++;
      continue;
    }
    if (tok === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (tok === '{') {
      braceDepth++;
      if (parenDepth === 0 && bracketDepth === 0 && pendingTypeBody) {
        typeBraceStack.push(braceDepth);
        pendingTypeBody = false;
      }
      continue;
    }
    if (tok === '}') {
      while (typeBraceStack.length > 0 && typeBraceStack[typeBraceStack.length - 1] === braceDepth) {
        typeBraceStack.pop();
      }
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (tok === ';') {
      if (parenDepth === 0 && bracketDepth === 0) pendingTypeBody = false;
      continue;
    }

    if (
      tok === 'package' &&
      pkg === null &&
      braceDepth === 0 &&
      parenDepth === 0 &&
      bracketDepth === 0 &&
      typeBraceStack.length === 0
    ) {
      const segs: string[] = [];
      let k = i + 1;
      while (k < rawTokens.length && rawTokens[k] === '\n') k++;
      if (k < rawTokens.length && SAFE_JVM_IDENT_RE.test(rawTokens[k]!)) {
        segs.push(rawTokens[k]!);
        k++;
        while (k < rawTokens.length) {
          let p = k;
          while (p < rawTokens.length && rawTokens[p] === '\n') p++;
          if (rawTokens[p] !== '.') break;
          p++;
          while (p < rawTokens.length && rawTokens[p] === '\n') p++;
          if (p < rawTokens.length && SAFE_JVM_IDENT_RE.test(rawTokens[p]!)) {
            segs.push(rawTokens[p]!);
            k = p + 1;
          } else {
            break;
          }
        }
      }
      const candidatePkg = segs.join('.');
      if (candidatePkg && SAFE_JVM_FQN_RE.test(candidatePkg)) {
        // In Java, require `;` after package; in Kotlin, newline or `;` terminates package
        let tIdx = k;
        while (!isKotlin && tIdx < rawTokens.length && rawTokens[tIdx] === '\n') tIdx++;
        if (isKotlin || rawTokens[tIdx] === ';') {
          pkg = candidatePkg;
          i = rawTokens[tIdx] === ';' ? tIdx : k - 1;
        }
      }
      continue;
    }

    if (
      isKotlin &&
      pendingTypeBody &&
      parenDepth === 0 &&
      bracketDepth === 0 &&
      (tok === 'fun' || tok === 'val' || tok === 'var' || tok === 'typealias')
    ) {
      pendingTypeBody = false;
    }

    if (
      parenDepth === 0 &&
      bracketDepth === 0 &&
      (tok === 'class' ||
        tok === 'interface' ||
        tok === 'enum' ||
        tok === 'record' ||
        (isKotlin && tok === 'object'))
    ) {
      // Skip `Foo.class` / `Foo::class` / `annotation class` / `enum class` duplicate head
      const prev = prevNonNewline(i);
      if (prev === '.' || prev === ':') continue;
      if (tok === 'class' && (prev === 'enum' || prev === 'annotation')) continue;

      let nameIdx = i + 1;
      while (nameIdx < rawTokens.length && rawTokens[nameIdx] === '\n') nameIdx++;
      if (tok === 'enum' && rawTokens[nameIdx] === 'class') {
        nameIdx++;
        while (nameIdx < rawTokens.length && rawTokens[nameIdx] === '\n') nameIdx++;
      }
      const name = rawTokens[nameIdx];
      if (!name || !SAFE_JVM_IDENT_RE.test(name)) continue;

      // Backtrack past both modifiers AND interleaved annotations (`abstract @Deprecated class`,
      // `public @Tag("x") class`, `@com.acme.MyAnn(1) public class`)
      const modifiers: string[] = [];
      for (let j = i - 1; j >= 0; j--) {
        const cand = rawTokens[j]!;
        if (cand === '\n') continue;
        if (JVM_MODIFIERS.has(cand)) {
          modifiers.unshift(cand);
          continue;
        }
        // Skip annotation argument list `(...)` preceding `@Ann`
        if (cand === ')') {
          let pDepth = 1;
          let k = j - 1;
          while (k >= 0 && pDepth > 0) {
            if (rawTokens[k] === ')') pDepth++;
            else if (rawTokens[k] === '(') pDepth--;
            k--;
          }
          if (pDepth !== 0) break;
          // Walk back over dotted annotation name `pkg.Ann` to `@`
          while (k >= 0 && rawTokens[k] === '\n') k--;
          let annCursor = k;
          let sawIdent = false;
          while (annCursor >= 0) {
            const t = rawTokens[annCursor]!;
            if (t === '\n') {
              annCursor--;
              continue;
            }
            if (t === '.' || SAFE_JVM_IDENT_RE.test(t)) {
              if (SAFE_JVM_IDENT_RE.test(t)) sawIdent = true;
              annCursor--;
              continue;
            }
            break;
          }
          if (sawIdent && annCursor >= 0 && rawTokens[annCursor] === '@') {
            j = annCursor;
            continue;
          }
          break;
        }
        // Skip parameterless annotation `@Deprecated` / `@pkg.Ann`
        if (SAFE_JVM_IDENT_RE.test(cand)) {
          let annCursor = j - 1;
          while (annCursor >= 0) {
            const t = rawTokens[annCursor]!;
            if (t === '\n') {
              annCursor--;
              continue;
            }
            if (t === '.' || SAFE_JVM_IDENT_RE.test(t)) {
              annCursor--;
              continue;
            }
            break;
          }
          if (annCursor >= 0 && rawTokens[annCursor] === '@') {
            j = annCursor;
            continue;
          }
        }
        break;
      }

      const fqn = pkg ? `${pkg}.${name}` : name;
      types.push({
        kind: tok,
        name,
        fqn,
        pkg,
        modifiers,
        isNested: typeBraceStack.length > 0
      });
      pendingTypeBody = true;
      i = nameIdx;
    }
  }

  return { pkg, types };
}

export function extractJvmProbeTestClasses(
  rawSource: string,
  isKotlin = false
): JvmTypeDecl[] {
  if (!isKotlin && hasJavaAsciiUnicodeEscape(rawSource)) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: Java adversarial probe contains ASCII unicode escape (\\u00xx) which can bypass lexical parsing. Write plain ASCII syntax instead.'
    );
  }

  const { types } = extractJvmTypesWithPackage(rawSource, isKotlin);
  const topLevelPublicClasses = types.filter(
    (t) => t.kind === 'class' && !t.isNested && t.modifiers.includes('public')
  );
  if (!isKotlin && topLevelPublicClasses.length > 1) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: Java probe file must declare at most one top-level `public class`.'
    );
  }

  const concreteClasses = types.filter(
    (t) =>
      t.kind === 'class' &&
      !t.isNested &&
      !t.modifiers.includes('abstract') &&
      !t.modifiers.includes('private') &&
      !t.modifiers.includes('protected') &&
      !t.modifiers.includes('static')
  );
  if (concreteClasses.length === 0) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: ${isKotlin ? 'Kotlin' : 'Java'} probe must declare at least one top-level concrete non-abstract test class (e.g. \`public class SrProbeAdversarialTest\`).`
    );
  }

  for (const cls of concreteClasses) {
    if (
      !SAFE_JVM_IDENT_RE.test(cls.name) ||
      !SAFE_JVM_FQN_RE.test(cls.fqn) ||
      WIN_RESERVED_DEVICE_RE.test(cls.name)
    ) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Unsafe JVM probe class identifier "${cls.fqn}".`
      );
    }
  }

  return concreteClasses;
}
