import { maskMarkdownCodeForInlineDirectives } from './markdown-fence.js';
import { toPosixPath } from './paths.js';
import { isTestSourcePath } from './review-planner/risk-rules.js';

export type GuardrailKind = 'forbid' | 'require';

export interface ParsedGuardrailRule {
  kind: GuardrailKind;
  source: string;
  rawDirective: string;
  pattern: string;
  flags: string;
  reason: string;
  scopes: string[];
  regex: RegExp | null;
  invalidReason?: string;
}

const MAX_GUARDRAIL_PATTERN_LEN = 200;
const MAX_UNBOUNDED_QUANTIFIERS = 5;
const MAX_SCOPE_GLOBS = 8;
const MAX_SCOPE_GLOB_LEN = 160;
const MAX_GLOB_DOUBLE_STARS = 4;
const SAFE_SCOPE_GLOB_CHARS_RE = /^[A-Za-z0-9_./*?,-]+$/;
const FORBIDDEN_SCOPE_SEGMENTS = new Set([
  'specrule',
  '.agents',
  '.claude',
  '.codex',
  '.cursor',
  '.windsurf',
  '.gemini',
  '.git',
  '.github',
  'node_modules',
  'tests',
  'test',
  '__tests__',
  '__mocks__'
]);

export function isSafeGuardrailRegex(
  pattern: string,
  flags: string
): { safe: boolean; reason?: string } {
  if (!pattern) return { safe: false, reason: 'empty pattern' };
  if (pattern.length > MAX_GUARDRAIL_PATTERN_LEN) {
    return { safe: false, reason: `pattern exceeds ${MAX_GUARDRAIL_PATTERN_LEN} chars` };
  }
  if (!/^[im]*$/.test(flags)) {
    return { safe: false, reason: `unsupported regex flags "${flags}" (allowed: i, m)` };
  }
  if (/\\[1-9]/.test(pattern)) {
    return { safe: false, reason: 'backreferences are forbidden in guardrail rules' };
  }
  const groupStack: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [];
  let inCharClass = false;
  let prevWasQuantifier = false;
  let unboundedQuantifierCount = 0;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '\\') {
      prevWasQuantifier = false;
      i++;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      prevWasQuantifier = false;
      continue;
    }
    if (ch === '(') {
      groupStack.push({ hasQuantifier: false, hasAlternation: false });
      prevWasQuantifier = false;
      continue;
    }
    if (ch === '|') {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1]!.hasAlternation = true;
      }
      prevWasQuantifier = false;
      continue;
    }
    if (ch === ')') {
      const grp = groupStack.pop();
      const next = pattern[i + 1] ?? '';
      let groupQuantified = false;
      if (next === '+' || next === '*') {
        groupQuantified = true;
      } else if (next === '{') {
        const braceEnd = pattern.indexOf('}', i + 2);
        if (braceEnd !== -1) {
          const inner = pattern.slice(i + 2, braceEnd);
          const m = inner.match(/^(\d+)(?:,(\d*))?$/);
          if (m) {
            const min = Number(m[1]);
            const max = m[2] === undefined ? min : m[2] === '' ? Infinity : Number(m[2]);
            if (max > 1) groupQuantified = true;
          }
        }
      }
      if (grp && groupQuantified && (grp.hasQuantifier || grp.hasAlternation)) {
        return {
          safe: false,
          reason: 'ReDoS-prone quantified group containing inner quantifier or alternation'
        };
      }
      if (grp && groupStack.length > 0) {
        const parent = groupStack[groupStack.length - 1]!;
        if (grp.hasQuantifier || groupQuantified) parent.hasQuantifier = true;
        if (grp.hasAlternation) parent.hasAlternation = true;
      }
      prevWasQuantifier = false;
      continue;
    }
    if (ch === '+' || ch === '*' || ch === '?' || ch === '{') {
      if (ch === '{') {
        const braceEnd = pattern.indexOf('}', i + 1);
        if (braceEnd !== -1 && /^\d+(?:,\d*)?$/.test(pattern.slice(i + 1, braceEnd))) {
          if (prevWasQuantifier) {
            return { safe: false, reason: 'nested consecutive quantifiers are forbidden' };
          }
          const inner = pattern.slice(i + 1, braceEnd);
          if (inner.endsWith(',')) {
            unboundedQuantifierCount++;
            if (unboundedQuantifierCount > MAX_UNBOUNDED_QUANTIFIERS) {
              return {
                safe: false,
                reason: `excessive chained unbounded quantifiers (>${MAX_UNBOUNDED_QUANTIFIERS}) risk polynomial ReDoS`
              };
            }
          }
          if (groupStack.length > 0) {
            groupStack[groupStack.length - 1]!.hasQuantifier = true;
          }
          prevWasQuantifier = true;
          i = braceEnd;
          continue;
        }
        prevWasQuantifier = false;
        continue;
      }
      if (ch === '?') {
        const prevCh = i > 0 ? pattern[i - 1]! : '';
        if (prevCh === '(') {
          prevWasQuantifier = false;
          continue;
        }
        if (prevWasQuantifier) {
          prevWasQuantifier = false;
          continue;
        }
        if (groupStack.length > 0) {
          groupStack[groupStack.length - 1]!.hasQuantifier = true;
        }
        prevWasQuantifier = true;
        continue;
      }
      if (prevWasQuantifier && (ch === '+' || ch === '*')) {
        return { safe: false, reason: 'nested consecutive quantifiers are forbidden' };
      }
      if (ch === '+' || ch === '*') {
        unboundedQuantifierCount++;
        if (unboundedQuantifierCount > MAX_UNBOUNDED_QUANTIFIERS) {
          return {
            safe: false,
            reason: `excessive chained unbounded quantifiers (>${MAX_UNBOUNDED_QUANTIFIERS}) risk polynomial ReDoS`
          };
        }
        if (groupStack.length > 0) {
          groupStack[groupStack.length - 1]!.hasQuantifier = true;
        }
        prevWasQuantifier = true;
      } else {
        prevWasQuantifier = false;
      }
      continue;
    }
    prevWasQuantifier = false;
  }
  return { safe: true };
}

/**
 * Guaranteed O(N*M) linear/polynomial iterative single-segment wildcard matcher (`*` and `?`),
 * completely immune to exponential RegExp backtracking even on adversarial patterns like `*a*a*a*b`.
 */
function matchSegmentLinear(pattern: string, text: string): boolean {
  let pi = 0;
  let ti = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (ti < text.length) {
    if (pi < pattern.length && (pattern[pi] === '?' || pattern[pi] === text[ti])) {
      pi++;
      ti++;
    } else if (pi < pattern.length && pattern[pi] === '*') {
      starIdx = pi;
      matchIdx = ti;
      pi++;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx++;
      ti = matchIdx;
    } else {
      return false;
    }
  }
  while (pi < pattern.length && pattern[pi] === '*') pi++;
  return pi === pattern.length;
}

// Guaranteed O(S_pat * S_path) iterative segment-DP POSIX glob matcher (`**`, `*`, `?`),
// with zero RegExp backtracking even on deeply repeated double-star globs.
export function matchPosixGlobLinear(glob: string, relPath: string): boolean {
  const gSegs = glob.split('/');
  const pSegs = relPath.split('/');
  const m = gSegs.length;
  const n = pSegs.length;
  let prev = new Uint8Array(n + 1);
  prev[0] = 1;
  for (let i = 1; i <= m; i++) {
    const curr = new Uint8Array(n + 1);
    const gs = gSegs[i - 1]!;
    if (gs === '**') {
      curr[0] = prev[0]!;
      for (let j = 1; j <= n; j++) {
        curr[j] = prev[j]! || curr[j - 1]! ? 1 : 0;
      }
    } else {
      for (let j = 1; j <= n; j++) {
        if (prev[j - 1] && matchSegmentLinear(gs, pSegs[j - 1]!)) {
          curr[j] = 1;
        }
      }
    }
    prev = curr;
  }
  return prev[n] === 1;
}

function normalizeAndCollapseGlob(raw: string): string {
  const clean = toPosixPath(raw.trim()).replace(/\\/g, '/').replace(/^\.\//, '');
  // Collapse consecutive `***` inside segments to `**` only if full segment, else `*`
  const segs = clean.split('/').map((seg) => {
    if (/^\*{2,}$/.test(seg)) return '**';
    return seg.replace(/\*{2,}/g, '*');
  });
  // Collapse adjacent `**` segments (`src/**/**/**` -> `src/**`)
  const collapsed: string[] = [];
  for (const seg of segs) {
    if (seg === '**' && collapsed[collapsed.length - 1] === '**') continue;
    collapsed.push(seg);
  }
  return collapsed.join('/');
}

function globCouldMatchTestFile(glob: string): boolean {
  const segs = glob.split('/');
  const lastSeg = segs[segs.length - 1] ?? '';
  if (
    /\.(?:test|spec)\.[a-z0-9*?]+$/i.test(lastSeg) ||
    /^test_[^/]*\.p[y*?]$/i.test(lastSeg) ||
    /_test\.[a-z0-9*?]+$/i.test(lastSeg) ||
    /Tests?\.[a-z0-9*?]+$/i.test(lastSeg)
  ) {
    return true;
  }
  // Probe multiple concrete wildcard substitutions so `*.test.?s` / `test_*.p?` / `*_test.?o` cannot evade `isTestSourcePath`
  for (const ch of ['t', 'y', 'g', 'c', 'j', 'r', 'a']) {
    const sample = glob.replace(/\*\*/g, 'dir').replace(/\*/g, 'file').replace(/\?/g, ch);
    if (isTestSourcePath(sample)) return true;
  }
  return false;
}

function validateScopeGlobs(
  rawScope: string | undefined,
  hasInClause: boolean,
  kind: GuardrailKind
): { ok: true; scopes: string[] } | { ok: false; reason: string } {
  const trimmed = (rawScope ?? '').trim();
  if (hasInClause && !trimmed) {
    return {
      ok: false,
      reason: `empty "in" scope clause in specrule-${kind} directive is forbidden`
    };
  }
  if (!trimmed) {
    if (kind === 'require') {
      return {
        ok: false,
        reason: 'specrule-require MUST specify an explicit production scope (`in <glob>`)'
      };
    }
    return { ok: true, scopes: [] };
  }
  const rawParts = trimmed.split(',').map((s) => s.trim());
  if (rawParts.some((p) => !p)) {
    return { ok: false, reason: 'empty glob entry in comma-separated scope list' };
  }
  if (rawParts.length === 0 || rawParts.length > MAX_SCOPE_GLOBS) {
    return { ok: false, reason: `scope must contain 1..${MAX_SCOPE_GLOBS} globs` };
  }

  const scopes: string[] = [];
  for (const rawPart of rawParts) {
    const rawPosix = toPosixPath(rawPart).replace(/\\/g, '/');
    if (rawPosix.length > MAX_SCOPE_GLOB_LEN || !SAFE_SCOPE_GLOB_CHARS_RE.test(rawPosix)) {
      return { ok: false, reason: `invalid scope glob "${rawPosix.slice(0, 64)}"` };
    }
    if (rawPosix.startsWith('/') || /^[A-Za-z]:/.test(rawPosix)) {
      return { ok: false, reason: `absolute path scope "${rawPosix}" is forbidden` };
    }
    const rawSegs = rawPosix.replace(/^\.\//, '').split('/');
    if (rawSegs.some((seg) => !seg || seg === '.' || seg === '..')) {
      return { ok: false, reason: `path traversal or empty segment in scope "${rawPosix}" is forbidden` };
    }
    const g = normalizeAndCollapseGlob(rawPosix);
    const segs = g.split('/');
    const firstSeg = segs[0]!.toLowerCase();
    if (firstSeg.includes('*') || firstSeg.includes('?')) {
      return {
        ok: false,
        reason: `scope "${g}" must start with a concrete production root directory (wildcard root is forbidden)`
      };
    }
    // Check EVERY segment against forbidden guardrail, metadata, VCS, CI, and test dirs
    for (const seg of segs) {
      const lowerSeg = seg.toLowerCase();
      if (FORBIDDEN_SCOPE_SEGMENTS.has(lowerSeg)) {
        return {
          ok: false,
          reason: `scope "${g}" cannot target guardrail, metadata, or test segment "${seg}"`
        };
      }
    }
    const doubleStarCount = segs.filter((s) => s === '**').length;
    if (doubleStarCount > MAX_GLOB_DOUBLE_STARS) {
      return {
        ok: false,
        reason: `scope "${g}" exceeds max ${MAX_GLOB_DOUBLE_STARS} "**" segments`
      };
    }
    if (globCouldMatchTestFile(g)) {
      return { ok: false, reason: `scope "${g}" cannot target test files` };
    }
    scopes.push(g);
  }
  return { ok: true, scopes };
}

function parseGuardrailDirectiveBody(
  body: string
): {
  pattern: string;
  flags: string;
  hasInClause: boolean;
  scopeRaw?: string;
  reason: string;
} | null {
  if (!body.startsWith('/')) return null;
  let closeSlash = -1;
  let inCharClass = false;
  for (let i = 1; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === '\\') {
      i++;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '/') {
      closeSlash = i;
      break;
    }
  }
  if (closeSlash <= 1) return null;
  const pattern = body.slice(1, closeSlash);
  const tail = body.slice(closeSlash + 1);
  // Capture optional `in <scope>` (including empty `in |` so it is caught fail-closed, never silently ignored!)
  const tailMatch = tail.match(/^([A-Za-z]*)(?:\s+in(?:\s+([^|]*))?)?\s*\|\s*(.+)$/);
  if (!tailMatch) return null;
  const reason = tailMatch[3]!.trim();
  if (!reason) return null;
  const beforePipe = tail.slice(0, tail.indexOf('|')).slice((tailMatch[1] ?? '').length).trim();
  const hasInClause = /^in(?:\s|$)/i.test(beforePipe);
  return {
    pattern,
    flags: tailMatch[1] ?? '',
    hasInClause,
    scopeRaw: tailMatch[2]?.trim(),
    reason
  };
}

export function extractGuardrailRulesFromMarkdown(
  source: string,
  markdown: string
): ParsedGuardrailRule[] {
  const rules: ParsedGuardrailRule[] = [];
  const cleanedMd = maskMarkdownCodeForInlineDirectives(markdown);
  const re = /<!--\s*specrule-(forbid|require)\s*:\s*([\s\S]*?)-->/gi;
  for (const m of cleanedMd.matchAll(re)) {
    const kind = m[1]!.toLowerCase() as GuardrailKind;
    const body = (m[2] ?? '').trim();
    const rawDirective = m[0]!.trim();
    const parsed = parseGuardrailDirectiveBody(body);
    if (!parsed) {
      rules.push({
        kind,
        source,
        rawDirective,
        pattern: body,
        flags: '',
        reason: `Malformed specrule-${kind} directive`,
        scopes: [],
        regex: null,
        invalidReason:
          kind === 'require'
            ? 'Expected syntax: <!-- specrule-require: /pattern/flags in <glob> | reason -->'
            : 'Expected syntax: <!-- specrule-forbid: /pattern/flags [in <glob>] | reason -->'
      });
      continue;
    }
    const { pattern, flags, hasInClause, scopeRaw, reason } = parsed;
    const scopeCheck = validateScopeGlobs(scopeRaw, hasInClause, kind);
    if (!scopeCheck.ok) {
      rules.push({
        kind,
        source,
        rawDirective,
        pattern,
        flags,
        reason,
        scopes: [],
        regex: null,
        invalidReason: scopeCheck.reason
      });
      continue;
    }
    const safety = isSafeGuardrailRegex(pattern, flags);
    if (!safety.safe) {
      rules.push({
        kind,
        source,
        rawDirective,
        pattern,
        flags,
        reason,
        scopes: scopeCheck.scopes,
        regex: null,
        invalidReason: safety.reason
      });
      continue;
    }
    try {
      const compiled = new RegExp(pattern, flags);
      rules.push({
        kind,
        source,
        rawDirective,
        pattern,
        flags,
        reason,
        scopes: scopeCheck.scopes,
        regex: compiled
      });
    } catch (err) {
      rules.push({
        kind,
        source,
        rawDirective,
        pattern,
        flags,
        reason,
        scopes: scopeCheck.scopes,
        regex: null,
        invalidReason: err instanceof Error ? err.message : String(err)
      });
    }
  }
  return rules;
}

export function ruleMatchesFile(rule: ParsedGuardrailRule, relFile: string): boolean {
  const cleanFile = toPosixPath(relFile).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!cleanFile) return false;
  if (rule.scopes.length === 0) return rule.kind === 'forbid';
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const cmpFile = caseInsensitive ? cleanFile.toLowerCase() : cleanFile;
  return rule.scopes.some((glob) =>
    matchPosixGlobLinear(caseInsensitive ? glob.toLowerCase() : glob, cmpFile)
  );
}

export const MAX_GUARDRAIL_SCAN_WINDOW = 4096;

function inspectEndBoundaryAnchors(source: string): {
  hasDollar: boolean;
  hasWordBoundary: boolean;
} {
  let inClass = false;
  let hasDollar = false;
  let hasWordBoundary = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === '\\') {
      const next = source[i + 1];
      if (!inClass && (next === 'b' || next === 'B')) {
        hasWordBoundary = true;
      }
      i++;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === '$') hasDollar = true;
  }
  return { hasDollar, hasWordBoundary };
}

/**
 * Bounded 50%-overlap sliding-window regex matcher shared by BOTH `forbid` and `require`.
 * Guards artificial window cut boundaries so `^`, `$`, `\b`/`\B`, and `/m` line anchors NEVER
 * produce false positives or false negatives on split edges while keeping every regex call bounded.
 */
export function findFirstBoundedWindowMatch(regex: RegExp, text: string): number {
  if (text.length <= MAX_GUARDRAIL_SCAN_WINDOW) {
    regex.lastIndex = 0;
    const m = regex.exec(text);
    return m ? m.index : -1;
  }
  const baseFlags = regex.flags.replace(/[gy]/g, '');
  const gRe = new RegExp(regex.source, `${baseFlags}g`);
  const { hasDollar, hasWordBoundary } = inspectEndBoundaryAnchors(regex.source);
  const yRe = hasDollar || hasWordBoundary ? new RegExp(regex.source, `${baseFlags}y`) : null;
  const step = Math.max(1, Math.floor(MAX_GUARDRAIL_SCAN_WINDOW / 2));

  for (let winStart = 0; winStart < text.length; ) {
    const winEnd = Math.min(text.length, winStart + MAX_GUARDRAIL_SCAN_WINDOW);
    const slice = text.slice(winStart, winEnd);
    const nextChar = winEnd < text.length ? text[winEnd]! : '';
    const needStartGuard =
      winStart > 0 && (!regex.multiline || text[winStart - 1] !== '\n');
    const needDollarGuard =
      hasDollar && winEnd < text.length && (!regex.multiline || nextChar !== '\n');
    const needWordEndGuard = hasWordBoundary && winEnd < text.length && /\w/.test(nextChar);
    const needEndGuard = needDollarGuard || needWordEndGuard;

    const prevChar = winStart > 0 ? text[winStart - 1]! : '';
    const prefix = needStartGuard ? (/\w/.test(prevChar) ? prevChar : '\u0000') : '';
    const prefixLen = prefix.length;
    const scanText = prefix + slice;
    const sliceEndInScan = prefixLen + slice.length;
    const endSentinel = /\w/.test(nextChar) ? nextChar : '\u0000';
    const endCheckText = needEndGuard ? `${scanText}${endSentinel}` : scanText;

    gRe.lastIndex = prefixLen;
    let m: RegExpExecArray | null;
    while ((m = gRe.exec(scanText)) !== null) {
      const mEnd = m.index + m[0].length;
      if (needEndGuard && yRe && mEnd === sliceEndInScan) {
        yRe.lastIndex = m.index;
        const vm = yRe.exec(endCheckText);
        if (!vm || vm.index + vm[0].length > sliceEndInScan) {
          if (m[0].length === 0) {
            if (gRe.lastIndex >= scanText.length) break;
            gRe.lastIndex = m.index + 1;
          }
          continue;
        }
      }
      return winStart + (m.index - prefixLen);
    }

    if (winEnd >= text.length) break;
    winStart += step;
  }
  return -1;
}

export function matchesInBoundedWindows(regex: RegExp, text: string): boolean {
  return findFirstBoundedWindowMatch(regex, text) !== -1;
}
