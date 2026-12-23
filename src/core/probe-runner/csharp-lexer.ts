import { SpecRuleError } from '../errors.js';
import { maskCSharpCommentsAndStrings } from './csharp-mask.js';
import { WIN_RESERVED_DEVICE_RE } from './types.js';

export { maskCSharpCommentsAndStrings };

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

interface CSharpScanState {
  fileScopedNs: string | null;
  braceDepth: number;
  parenDepth: number;
  bracketDepth: number;
  blockNsStack: Array<{ depth: number; name: string }>;
  typeBraceStack: number[];
  pendingBlockNs: string | null;
  pendingTypeBody: boolean;
  pendingModifiers: string[];
  pendingNsCollect: boolean;
  pendingNsParts: string[];
}

interface CSharpPpFrame {
  entry: CSharpScanState;
  condNorm: string;
  hasElse: boolean;
  skipActive: boolean;
  branchTaken: boolean;
  branchEndStates: Array<{ condNorm: string; state: CSharpScanState }>;
}

const CS_PP_LINE_RE =
  /^\s*#\s*(if|elif|else|endif|region|endregion|pragma|nullable|define|undef|line|error|warning)\b(.*)$/;

function cloneScanState(s: CSharpScanState): CSharpScanState {
  return {
    fileScopedNs: s.fileScopedNs,
    braceDepth: s.braceDepth,
    parenDepth: s.parenDepth,
    bracketDepth: s.bracketDepth,
    blockNsStack: s.blockNsStack.map((b) => ({ ...b })),
    typeBraceStack: [...s.typeBraceStack],
    pendingBlockNs: s.pendingBlockNs,
    pendingTypeBody: s.pendingTypeBody,
    pendingModifiers: [...s.pendingModifiers],
    pendingNsCollect: s.pendingNsCollect,
    pendingNsParts: [...s.pendingNsParts]
  };
}

function unwrapOuterParens(rawExpr: string): string {
  let expr = rawExpr.trim();
  while (expr.startsWith('(') && expr.endsWith(')')) {
    let depth = 0;
    let wrapsWhole = true;
    for (let i = 0; i < expr.length; i++) {
      if (expr[i] === '(') depth++;
      else if (expr[i] === ')') {
        depth--;
        if (depth === 0 && i < expr.length - 1) {
          wrapsWhole = false;
          break;
        }
      }
    }
    if (!wrapsWhole || depth !== 0) break;
    expr = expr.slice(1, -1).trim();
  }
  return expr;
}

function normalizePpCondKey(rawExpr: string): string {
  return unwrapOuterParens(rawExpr).replace(/\s+/g, '');
}

function negatePpCondKey(normCond: string): string {
  if (!normCond) return '';
  return normCond.startsWith('!') ? normCond.slice(1) : `!${normCond}`;
}

function classifyStaticPpCond(rawExpr: string): 'true' | 'false' | 'dynamic' {
  const expr = unwrapOuterParens(rawExpr).replace(/\s+/g, '');
  if (expr === 'false' || expr === '!true' || expr === '0') return 'false';
  if (expr === 'true' || expr === '!false' || expr === '1') return 'true';
  return 'dynamic';
}

export function extractCSharpTypesWithNamespaces(rawSource: string): {
  types: CSharpTypeDecl[];
  hasPartial: boolean;
} {
  const masked = maskCSharpCommentsAndStrings(rawSource);
  const lines = masked.split('\n');
  const types: CSharpTypeDecl[] = [];
  const seenTypeKeys = new Set<string>();
  let state: CSharpScanState = {
    fileScopedNs: null,
    braceDepth: 0,
    parenDepth: 0,
    bracketDepth: 0,
    blockNsStack: [],
    typeBraceStack: [],
    pendingBlockNs: null,
    pendingTypeBody: false,
    pendingModifiers: [],
    pendingNsCollect: false,
    pendingNsParts: []
  };

  const ppStack: CSharpPpFrame[] = [];
  const unmatchedOpenDelta = new Map<string, number>();
  const activeLinesForPartial: string[] = [];
  const tokenRe = /[{}();,:.\[\]=]|@?[A-Za-z_][A-Za-z0-9_]*/g;
  const isCurrentlySkipped = (): boolean => ppStack.some((f) => f.skipActive);

  const currentNamespace = (): string => {
    const parts: string[] = [];
    if (state.fileScopedNs) parts.push(state.fileScopedNs);
    for (const b of state.blockNsStack) parts.push(b.name);
    return parts.join('.');
  };

  for (const line of lines) {
    const ppMatch = line.match(CS_PP_LINE_RE);
    if (ppMatch) {
      const directive = ppMatch[1]!;
      const rest = ppMatch[2] ?? '';
      if (directive === 'if') {
        const parentSkipped = isCurrentlySkipped();
        const cond = classifyStaticPpCond(rest);
        ppStack.push({
          entry: cloneScanState(state),
          condNorm: normalizePpCondKey(rest),
          hasElse: false,
          skipActive: parentSkipped || cond === 'false',
          branchTaken: !parentSkipped && cond === 'true',
          branchEndStates: []
        });
      } else if (directive === 'elif') {
        if (ppStack.length > 0) {
          const top = ppStack[ppStack.length - 1]!;
          const parentSkipped = ppStack.slice(0, -1).some((f) => f.skipActive);
          if (!top.skipActive) {
            top.branchEndStates.push({ condNorm: top.condNorm, state: cloneScanState(state) });
          }
          top.condNorm = normalizePpCondKey(rest);
          const cond = classifyStaticPpCond(rest);
          if (parentSkipped || top.branchTaken || cond === 'false') {
            top.skipActive = true;
          } else {
            top.skipActive = false;
            if (cond === 'true') top.branchTaken = true;
          }
          state = cloneScanState(top.entry);
        }
      } else if (directive === 'else') {
        if (ppStack.length > 0) {
          const top = ppStack[ppStack.length - 1]!;
          const parentSkipped = ppStack.slice(0, -1).some((f) => f.skipActive);
          if (!top.skipActive) {
            top.branchEndStates.push({ condNorm: top.condNorm, state: cloneScanState(state) });
          }
          top.hasElse = true;
          top.condNorm = negatePpCondKey(top.condNorm);
          top.skipActive = parentSkipped || top.branchTaken;
          state = cloneScanState(top.entry);
        }
      } else if (directive === 'endif') {
        if (ppStack.length > 0) {
          const top = ppStack.pop()!;
          if (!top.skipActive) {
            top.branchEndStates.push({ condNorm: top.condNorm, state: cloneScanState(state) });
          }
          if (top.branchEndStates.length === 0) {
            state = cloneScanState(top.entry);
          } else if (top.hasElse || top.branchEndStates.length >= 2) {
            // Multiple mutually exclusive branches: pick minimum braceDepth to prevent drift
            // and record any positive extra-open delta on skipped alternative conditions
            // so paired `#if COND } #endif` closures never under-decrement enclosing classes.
            let chosen = top.branchEndStates[0]!;
            for (const cand of top.branchEndStates.slice(1)) {
              if (cand.state.braceDepth < chosen.state.braceDepth) chosen = cand;
            }
            for (const cand of top.branchEndStates) {
              const extra = cand.state.braceDepth - chosen.state.braceDepth;
              if (extra > 0 && cand.condNorm) {
                unmatchedOpenDelta.set(
                  cand.condNorm,
                  (unmatchedOpenDelta.get(cand.condNorm) ?? 0) + extra
                );
              }
            }
            state = cloneScanState(chosen.state);
          } else {
            const only = top.branchEndStates[0]!;
            const delta = only.state.braceDepth - top.entry.braceDepth;
            if (delta < 0 && only.condNorm) {
              const pending = unmatchedOpenDelta.get(only.condNorm) ?? 0;
              if (pending >= -delta) {
                unmatchedOpenDelta.set(only.condNorm, pending + delta);
                state = cloneScanState(top.entry);
              } else {
                state = cloneScanState(only.state);
              }
            } else {
              state = cloneScanState(only.state);
            }
          }
        }
      }
      // All preprocessor directive lines (#if/#region/#pragma/#warning/...) are excluded from C# code tokens
      continue;
    }

    if (isCurrentlySkipped()) {
      continue;
    }
    activeLinesForPartial.push(line);

    const tokens: string[] = [];
    for (const m of line.matchAll(tokenRe)) {
      tokens.push(m[0]!);
    }

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (state.pendingNsCollect) {
        if (tok === ';' || tok === '{') {
          const nsName = state.pendingNsParts.join('');
          state.pendingNsCollect = false;
          state.pendingNsParts = [];
          if (nsName && SAFE_CS_FQN_RE.test(nsName)) {
            if (tok === ';') {
              if (state.braceDepth === 0) state.fileScopedNs = nsName;
              continue;
            }
            state.pendingBlockNs = nsName;
            // Fall through to handle `{` below
          }
        } else if (tok === '.' || SAFE_CS_IDENT_RE.test(tok)) {
          state.pendingNsParts.push(tok);
          continue;
        } else {
          state.pendingNsCollect = false;
          state.pendingNsParts = [];
        }
      }

      if (tok === '(') {
        state.parenDepth++;
        continue;
      }
      if (tok === ')') {
        state.parenDepth = Math.max(0, state.parenDepth - 1);
        continue;
      }
      if (tok === '[') {
        state.bracketDepth++;
        continue;
      }
      if (tok === ']') {
        state.bracketDepth = Math.max(0, state.bracketDepth - 1);
        continue;
      }
      if (tok === '{') {
        state.braceDepth++;
        if (state.parenDepth === 0 && state.bracketDepth === 0) {
          state.pendingModifiers = [];
          if (state.pendingBlockNs) {
            state.blockNsStack.push({ depth: state.braceDepth, name: state.pendingBlockNs });
            state.pendingBlockNs = null;
          }
          if (state.pendingTypeBody) {
            state.typeBraceStack.push(state.braceDepth);
            state.pendingTypeBody = false;
          }
        }
        continue;
      }
      if (tok === '}') {
        while (
          state.typeBraceStack.length > 0 &&
          state.typeBraceStack[state.typeBraceStack.length - 1] === state.braceDepth
        ) {
          state.typeBraceStack.pop();
        }
        while (
          state.blockNsStack.length > 0 &&
          state.blockNsStack[state.blockNsStack.length - 1]!.depth === state.braceDepth
        ) {
          state.blockNsStack.pop();
        }
        state.braceDepth = Math.max(0, state.braceDepth - 1);
        state.pendingModifiers = [];
        continue;
      }
      if (tok === ';') {
        if (state.parenDepth === 0 && state.bracketDepth === 0) {
          state.pendingTypeBody = false;
          state.pendingBlockNs = null;
          state.pendingModifiers = [];
        }
        continue;
      }

      if (state.parenDepth > 0 || state.bracketDepth > 0) {
        continue;
      }

      if (tok === 'namespace' && state.typeBraceStack.length === 0) {
        state.pendingModifiers = [];
        state.pendingNsCollect = true;
        state.pendingNsParts = [];
        continue;
      }

      if (CS_MODIFIERS.has(tok)) {
        state.pendingModifiers.push(tok);
        continue;
      }

      if (tok === 'class' || tok === 'record' || tok === 'struct' || tok === 'interface' || tok === 'enum') {
        const prev = i > 0 ? tokens[i - 1]! : '';
        if (prev === ':' || prev === ',' || prev === 'record' || prev === 'from' || prev === 'var') {
          state.pendingModifiers = [];
          continue;
        }

        let nameIdx = i + 1;
        if (tok === 'record' && (tokens[nameIdx] === 'class' || tokens[nameIdx] === 'struct')) {
          nameIdx++;
        }
        const name = tokens[nameIdx];
        const nextAfterName = tokens[nameIdx + 1] ?? '';
        if (
          !name ||
          name.startsWith('@') ||
          !SAFE_CS_IDENT_RE.test(name) ||
          name === 'in' ||
          nextAfterName === '='
        ) {
          state.pendingModifiers = [];
          continue;
        }

        const modifiers = [...state.pendingModifiers];
        state.pendingModifiers = [];

        const ns = currentNamespace();
        const fqn = ns ? `${ns}.${name}` : name;
        const isNested = state.typeBraceStack.length > 0;
        const dedupeKey = `${tok}:${fqn}:${isNested ? '1' : '0'}`;
        if (!seenTypeKeys.has(dedupeKey)) {
          seenTypeKeys.add(dedupeKey);
          types.push({
            kind: tok,
            name,
            fqn,
            modifiers,
            isNested
          });
        }
        state.pendingTypeBody = true;
        i = nameIdx;
        continue;
      }

      // Any non-modifier, non-type token resets pending modifiers
      state.pendingModifiers = [];
    }
  }

  const hasPartial =
    /\bpartial\s+(?:(?:sealed|abstract|static|readonly|ref)\s+)*(?:class|record|struct)\b/.test(
      activeLinesForPartial.join('\n')
    );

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
