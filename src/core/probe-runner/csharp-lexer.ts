import { SpecRuleError } from '../errors.js';
import { WIN_RESERVED_DEVICE_RE } from './types.js';

export interface CSharpTypeDecl {
  kind: 'class' | 'record' | 'struct' | 'interface' | 'enum';
  name: string;
  fqn: string;
  modifiers: string[];
  isNested: boolean;
}

export const SAFE_CS_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const SAFE_CS_FQN_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;

const CS_MODIFIERS = new Set([
  'public',
  'internal',
  'private',
  'protected',
  'sealed',
  'abstract',
  'static',
  'partial',
  'file',
  'new',
  'unsafe',
  'readonly',
  'ref'
]);

/**
 * Stack-aware C# lexical masker that masks comments (`//`, `/* ... *\/`) and ALL C#
 * string/char literal forms — including regular `"..."`, verbatim `@"..."`,
 * interpolated `$"..."`, verbatim-interpolated `$@"..."` / `@$"..."`, and raw/interpolated
 * raw `$*"""+..."""+` strings with nested `{ ... }` expression holes — preserving newlines.
 */
export function maskCSharpCommentsAndStrings(raw: string): string {
  const src = raw.replace(/\r\n/g, '\n');
  const len = src.length;
  const out: string[] = [];

  const pushBlank = (start: number, end: number): void => {
    for (let k = start; k < end; k++) {
      out.push(src[k] === '\n' ? '\n' : ' ');
    }
  };

  const scanInterpolationHole = (startIdx: number, closeBraceCount: number): number => {
    let i = startIdx;
    let nestedBraces = 0;
    let nestedParens = 0;
    let nestedBrackets = 0;
    const closeDelim = '}'.repeat(closeBraceCount);

    while (i < len) {
      const ch = src[i]!;
      const next = i + 1 < len ? src[i + 1]! : '';

      if (
        ch === '}' &&
        nestedBraces === 0 &&
        nestedParens === 0 &&
        nestedBrackets === 0 &&
        src.slice(i, i + closeBraceCount) === closeDelim
      ) {
        pushBlank(i, i + closeBraceCount);
        return i + closeBraceCount;
      }

      const nextAfterLit = tryScanCommentOrLiteral(i);
      if (nextAfterLit !== -1) {
        i = nextAfterLit;
        continue;
      }

      // Skip C# namespace alias qualifier `::` (e.g. `global::App.Fmt("}")`) so it never triggers format-specifier mode
      if (ch === ':' && next === ':') {
        pushBlank(i, i + 2);
        i += 2;
        continue;
      }

      // At hole top level, single `:` starts a C# format specifier (raw chars until closing brace delim)
      if (ch === ':' && nestedBraces === 0 && nestedParens === 0 && nestedBrackets === 0) {
        out.push(' ');
        i++;
        while (i < len) {
          if (src.slice(i, i + closeBraceCount) === closeDelim) {
            pushBlank(i, i + closeBraceCount);
            return i + closeBraceCount;
          }
          out.push(src[i] === '\n' ? '\n' : ' ');
          i++;
        }
        return i;
      }

      if (ch === '{') nestedBraces++;
      else if (ch === '}' && nestedBraces > 0) nestedBraces--;
      else if (ch === '(') nestedParens++;
      else if (ch === ')' && nestedParens > 0) nestedParens--;
      else if (ch === '[') nestedBrackets++;
      else if (ch === ']' && nestedBrackets > 0) nestedBrackets--;

      out.push(ch === '\n' ? '\n' : ' ');
      i++;
    }
    return i;
  };

  const scanRawString = (startIdx: number, dollarCount: number, quoteCount: number): number => {
    const closing = '"'.repeat(quoteCount);
    pushBlank(startIdx, startIdx + dollarCount + quoteCount);
    let i = startIdx + dollarCount + quoteCount;
    while (i < len) {
      if (src.slice(i, i + quoteCount) === closing) {
        pushBlank(i, i + quoteCount);
        return i + quoteCount;
      }
      if (dollarCount > 0 && src[i] === '{') {
        let braceRun = 0;
        while (i + braceRun < len && src[i + braceRun] === '{') braceRun++;
        // C# 11 raw interpolated string rule: when braceRun >= dollarCount, any excess leading
        // braces are literal `{` text and the final `dollarCount` braces open an interpolation hole.
        if (braceRun >= dollarCount) {
          pushBlank(i, i + braceRun);
          i = scanInterpolationHole(i + braceRun, dollarCount);
          continue;
        }
        pushBlank(i, i + braceRun);
        i += braceRun;
        continue;
      }
      out.push(src[i] === '\n' ? '\n' : ' ');
      i++;
    }
    return i;
  };

  const scanQuotedString = (
    startIdx: number,
    prefixLen: number,
    verbatim: boolean,
    interpolated: boolean
  ): number => {
    pushBlank(startIdx, startIdx + prefixLen);
    let i = startIdx + prefixLen;
    while (i < len) {
      const ch = src[i]!;
      const next = i + 1 < len ? src[i + 1]! : '';

      if (interpolated && ch === '{') {
        if (next === '{') {
          pushBlank(i, i + 2);
          i += 2;
          continue;
        }
        out.push(' ');
        i = scanInterpolationHole(i + 1, 1);
        continue;
      }
      if (interpolated && ch === '}' && next === '}') {
        pushBlank(i, i + 2);
        i += 2;
        continue;
      }

      if (verbatim) {
        if (ch === '"') {
          if (next === '"') {
            pushBlank(i, i + 2);
            i += 2;
            continue;
          }
          out.push(' ');
          return i + 1;
        }
        out.push(ch === '\n' ? '\n' : ' ');
        i++;
        continue;
      }

      if (ch === '\\' && i + 1 < len) {
        pushBlank(i, i + 2);
        i += 2;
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
    const next2 = i + 2 < len ? src[i + 2]! : '';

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

    if (ch === '/' && next === '*') {
      let j = i + 2;
      while (j < len) {
        if (src[j] === '*' && j + 1 < len && src[j + 1] === '/') {
          j += 2;
          break;
        }
        j++;
      }
      pushBlank(i, j);
      return j;
    }

    if (ch === '$' || ch === '"') {
      let d = 0;
      while (i + d < len && src[i + d] === '$') d++;
      let q = 0;
      while (i + d + q < len && src[i + d + q] === '"') q++;
      if (q >= 3) return scanRawString(i, d, q);
    }

    if (
      (ch === '$' && next === '@' && next2 === '"') ||
      (ch === '@' && next === '$' && next2 === '"')
    ) {
      return scanQuotedString(i, 3, true, true);
    }
    if (ch === '@' && next === '"') return scanQuotedString(i, 2, true, false);
    if (ch === '$' && next === '"') return scanQuotedString(i, 2, false, true);
    if (ch === '"') return scanQuotedString(i, 1, false, false);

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

export function extractCSharpTypesWithNamespaces(rawSource: string): {
  types: CSharpTypeDecl[];
  hasPartial: boolean;
} {
  const masked = maskCSharpCommentsAndStrings(rawSource);
  const hasPartial = /\bpartial\s+(?:(?:sealed|abstract|static|readonly|ref)\s+)*(?:class|record|struct)\b/.test(
    masked
  );

  const types: CSharpTypeDecl[] = [];
  let fileScopedNs: string | null = null;
  const blockNsStack: Array<{ depth: number; name: string }> = [];
  const typeBraceStack: number[] = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;

  const tokenRe = /[{}();,:.\[\]]|[A-Za-z_][A-Za-z0-9_]*/g;
  const tokens: string[] = [];
  for (const m of masked.matchAll(tokenRe)) {
    tokens.push(m[0]!);
  }

  let pendingBlockNs: string | null = null;
  let pendingTypeBody = false;

  const currentNamespace = (): string => {
    const parts: string[] = [];
    if (fileScopedNs) parts.push(fileScopedNs);
    for (const b of blockNsStack) parts.push(b.name);
    return parts.join('.');
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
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
      if (parenDepth === 0 && bracketDepth === 0) {
        if (pendingBlockNs) {
          blockNsStack.push({ depth: braceDepth, name: pendingBlockNs });
          pendingBlockNs = null;
        }
        if (pendingTypeBody) {
          typeBraceStack.push(braceDepth);
          pendingTypeBody = false;
        }
      }
      continue;
    }
    if (tok === '}') {
      while (typeBraceStack.length > 0 && typeBraceStack[typeBraceStack.length - 1] === braceDepth) {
        typeBraceStack.pop();
      }
      while (blockNsStack.length > 0 && blockNsStack[blockNsStack.length - 1]!.depth === braceDepth) {
        blockNsStack.pop();
      }
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (tok === ';') {
      if (parenDepth === 0 && bracketDepth === 0) {
        pendingTypeBody = false;
        pendingBlockNs = null;
      }
      continue;
    }

    if (tok === 'namespace' && typeBraceStack.length === 0 && parenDepth === 0 && bracketDepth === 0) {
      const segs: string[] = [];
      let k = i + 1;
      if (k < tokens.length && SAFE_CS_IDENT_RE.test(tokens[k]!)) {
        segs.push(tokens[k]!);
        k++;
        while (k + 1 < tokens.length && tokens[k] === '.' && SAFE_CS_IDENT_RE.test(tokens[k + 1]!)) {
          segs.push(tokens[k + 1]!);
          k += 2;
        }
      }
      const nsName = segs.join('.');
      const terminator = tokens[k];
      if (nsName && SAFE_CS_FQN_RE.test(nsName)) {
        if (terminator === ';') {
          if (braceDepth === 0) fileScopedNs = nsName;
          i = k;
        } else if (terminator === '{') {
          pendingBlockNs = nsName;
          i = k - 1;
        }
      }
      continue;
    }

    if (
      parenDepth === 0 &&
      bracketDepth === 0 &&
      (tok === 'class' || tok === 'record' || tok === 'struct' || tok === 'interface' || tok === 'enum')
    ) {
      const prev = i > 0 ? tokens[i - 1]! : '';
      if (prev === ':' || prev === ',' || prev === 'record') continue;

      let nameIdx = i + 1;
      if (tok === 'record' && (tokens[nameIdx] === 'class' || tokens[nameIdx] === 'struct')) {
        nameIdx++;
      }
      const name = tokens[nameIdx];
      if (!name || !SAFE_CS_IDENT_RE.test(name)) continue;

      const modifiers: string[] = [];
      for (let j = i - 1; j >= 0; j--) {
        const cand = tokens[j]!;
        if (CS_MODIFIERS.has(cand)) {
          modifiers.unshift(cand);
        } else {
          break;
        }
      }

      const ns = currentNamespace();
      const fqn = ns ? `${ns}.${name}` : name;
      types.push({
        kind: tok,
        name,
        fqn,
        modifiers,
        isNested: typeBraceStack.length > 0
      });
      pendingTypeBody = true;
      i = nameIdx;
    }
  }

  return { types, hasPartial };
}

export function extractCSharpProbeTestClasses(rawSource: string): CSharpTypeDecl[] {
  const { types, hasPartial } = extractCSharpTypesWithNamespaces(rawSource);
  if (hasPartial) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: C# adversarial probes must not declare partial types (prevents merging into existing implementer test classes).'
    );
  }
  const concreteClasses = types.filter(
    (t) =>
      t.kind === 'class' &&
      !t.isNested &&
      !t.modifiers.includes('abstract') &&
      !t.modifiers.includes('static') &&
      !t.modifiers.includes('private') &&
      !t.modifiers.includes('protected') &&
      !t.modifiers.includes('file')
  );
  if (concreteClasses.length === 0) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: C# probe must declare at least one public/internal non-partial concrete test class (e.g. `public class SrProbeAdversarialTests`).'
    );
  }
  for (const cls of concreteClasses) {
    if (
      !SAFE_CS_IDENT_RE.test(cls.name) ||
      !SAFE_CS_FQN_RE.test(cls.fqn) ||
      WIN_RESERVED_DEVICE_RE.test(cls.name)
    ) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Unsafe C# probe class identifier "${cls.fqn}".`
      );
    }
  }
  return concreteClasses;
}
