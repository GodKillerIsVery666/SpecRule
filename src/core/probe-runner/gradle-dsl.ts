/**
 * Pure lexical & static-policy guards for Gradle DSL (`settings.gradle(.kts)`,
 * `build.gradle(.kts)`) and `gradle.properties`.
 */

export const DANGEROUS_GRADLE_PROP_RE =
  /(?:-javaagent\s*:|-agentpath\s*:|-agentlib\s*:|-Xrunjdwp\b|-Xrun\w*|-Xbootclasspath\b|-XX:On(?:Error|OutOfMemoryError)\b|systemProp\.java\.ext\.dirs\b|^\s*org\.gradle\.java\.home\s*[:=])/i;

/**
 * Parses `gradle.properties` faithfully per `java.util.Properties.load()`:
 * - Comment lines (`#`/`!`) NEVER continue across lines even when ending in `\`.
 * - Non-comment lines ending in an odd count of `\` join with the next line (trimmed of leading spaces).
 * - Decodes `\uXXXX` Unicode escapes and single-character backslash escapes (`\a` -> `a`, `\:` -> `:`).
 */
export function parseJavaPropertiesLogicalLines(raw: string): string[] {
  const physical = raw.split(/\r\n|\n|\r/);
  const logical: string[] = [];
  let current = '';
  let continuing = false;

  for (const rawLine of physical) {
    if (!continuing) {
      const trimmedLead = rawLine.replace(/^[ \t\f]+/, '');
      if (!trimmedLead || trimmedLead.startsWith('#') || trimmedLead.startsWith('!')) {
        continue;
      }
      current = trimmedLead;
    } else {
      current += rawLine.replace(/^[ \t\f]+/, '');
    }

    let trailingSlashes = 0;
    for (let i = current.length - 1; i >= 0 && current[i] === '\\'; i--) {
      trailingSlashes++;
    }
    if (trailingSlashes % 2 === 1) {
      current = current.slice(0, -1);
      continuing = true;
    } else {
      logical.push(current);
      current = '';
      continuing = false;
    }
  }
  if (continuing && current) logical.push(current);

  return logical.map((line) => {
    let decoded = '';
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '\\' && i + 1 < line.length) {
        const next = line[i + 1]!;
        if (next === 'u' && /^[0-9a-fA-F]{4}/.test(line.slice(i + 2, i + 6))) {
          decoded += String.fromCharCode(parseInt(line.slice(i + 2, i + 6), 16));
          i += 5;
          continue;
        }
        if (next === 't') decoded += '\t';
        else if (next === 'n') decoded += '\n';
        else if (next === 'r') decoded += '\r';
        else if (next === 'f') decoded += '\f';
        else decoded += next;
        i++;
        continue;
      }
      decoded += ch;
    }
    return decoded;
  });
}

type GradleLexFrame =
  | { kind: 'code'; braceDepth: number }
  | { kind: 'dq' }
  | { kind: 'sq' }
  | { kind: 'tdq' }
  | { kind: 'tsq' };

/**
 * Stack-aware Groovy & Kotlin Gradle DSL masker:
 * - Strips `//` and `/* ... *\/` comments (nested when `isKts`).
 * - Properly handles recursive `${ ... }` interpolation holes inside BOTH `"..."` and `"""..."""`
 *   for BOTH Groovy GStrings and Kotlin string templates, plus Kotlin trailing 4+ quotes (`""""`)
 *   and Groovy `'''...'''` triple single-quoted strings.
 * - When `maskStrings` is true, string literal text (outside `${...}` code holes) is blanked to spaces.
 */
export function maskGradleDsl(raw: string, isKts: boolean, maskStrings = true): string {
  const src = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const stack: GradleLexFrame[] = [{ kind: 'code', braceDepth: 0 }];
  let out = '';
  let i = 0;

  while (i < src.length) {
    const top = stack[stack.length - 1]!;
    const ch = src[i]!;
    const next = src[i + 1] ?? '';

    if (top.kind === 'code') {
      if (ch === '/' && next === '/') {
        out += '  ';
        i += 2;
        while (i < src.length && src[i] !== '\n') {
          out += ' ';
          i++;
        }
        continue;
      }
      if (ch === '/' && next === '*') {
        let depth = 1;
        out += '  ';
        i += 2;
        while (i < src.length && depth > 0) {
          if (isKts && src[i] === '/' && src[i + 1] === '*') {
            depth++;
            out += '  ';
            i += 2;
            continue;
          }
          if (src[i] === '*' && src[i + 1] === '/') {
            depth--;
            out += '  ';
            i += 2;
            continue;
          }
          out += src[i] === '\n' ? '\n' : ' ';
          i++;
        }
        continue;
      }
      if (ch === '"' && src.slice(i, i + 3) === '"""') {
        out += maskStrings ? '   ' : '"""';
        i += 3;
        stack.push({ kind: 'tdq' });
        continue;
      }
      if (!isKts && ch === "'" && src.slice(i, i + 3) === "'''") {
        out += maskStrings ? '   ' : "'''";
        i += 3;
        stack.push({ kind: 'tsq' });
        continue;
      }
      if (ch === '"') {
        out += maskStrings ? ' ' : '"';
        i++;
        stack.push({ kind: 'dq' });
        continue;
      }
      if (ch === "'") {
        out += maskStrings ? ' ' : "'";
        i++;
        stack.push({ kind: 'sq' });
        continue;
      }
      if (ch === '{') {
        top.braceDepth++;
        out += ch;
        i++;
        continue;
      }
      if (ch === '}') {
        if (top.braceDepth === 0 && stack.length > 1) {
          stack.pop();
          out += maskStrings ? ' ' : '}';
        } else {
          if (top.braceDepth > 0) top.braceDepth--;
          out += ch;
        }
        i++;
        continue;
      }
      out += ch;
      i++;
      continue;
    }

    if (top.kind === 'dq') {
      if (ch === '\\' && i + 1 < src.length) {
        const esc = src.slice(i, i + 2);
        out += maskStrings ? (esc[1] === '\n' ? ' \n' : '  ') : esc;
        i += 2;
        continue;
      }
      if (ch === '$' && next === '{') {
        out += maskStrings ? '  ' : '${';
        i += 2;
        stack.push({ kind: 'code', braceDepth: 0 });
        continue;
      }
      if (ch === '"') {
        out += maskStrings ? ' ' : '"';
        i++;
        stack.pop();
        continue;
      }
      if (ch === '\n' && isKts) {
        out += '\n';
        i++;
        stack.pop();
        continue;
      }
      out += ch === '\n' ? '\n' : maskStrings ? ' ' : ch;
      i++;
      continue;
    }

    if (top.kind === 'tdq') {
      if (!isKts && ch === '\\' && i + 1 < src.length) {
        const esc = src.slice(i, i + 2);
        out += maskStrings ? (esc[1] === '\n' ? ' \n' : '  ') : esc;
        i += 2;
        continue;
      }
      if (ch === '$' && next === '{') {
        out += maskStrings ? '  ' : '${';
        i += 2;
        stack.push({ kind: 'code', braceDepth: 0 });
        continue;
      }
      if (ch === '"' && src.slice(i, i + 3) === '"""') {
        let runEnd = i + 3;
        while (runEnd < src.length && src[runEnd] === '"') runEnd++;
        const runLen = runEnd - i;
        out += maskStrings ? ' '.repeat(runLen) : '"'.repeat(runLen);
        i = runEnd;
        stack.pop();
        continue;
      }
      out += ch === '\n' ? '\n' : maskStrings ? ' ' : ch;
      i++;
      continue;
    }

    if (top.kind === 'tsq') {
      if (ch === '\\' && i + 1 < src.length) {
        const esc = src.slice(i, i + 2);
        out += maskStrings ? (esc[1] === '\n' ? ' \n' : '  ') : esc;
        i += 2;
        continue;
      }
      if (ch === "'" && src.slice(i, i + 3) === "'''") {
        out += maskStrings ? '   ' : "'''";
        i += 3;
        stack.pop();
        continue;
      }
      out += ch === '\n' ? '\n' : maskStrings ? ' ' : ch;
      i++;
      continue;
    }

    if (ch === '\\' && i + 1 < src.length) {
      const esc = src.slice(i, i + 2);
      out += maskStrings ? (esc[1] === '\n' ? ' \n' : '  ') : esc;
      i += 2;
      continue;
    }
    if (ch === "'") {
      out += maskStrings ? ' ' : "'";
      i++;
      stack.pop();
      continue;
    }
    if (ch === '\n' && isKts) {
      out += '\n';
      i++;
      stack.pop();
      continue;
    }
    out += ch === '\n' ? '\n' : maskStrings ? ' ' : ch;
    i++;
  }

  return out;
}

export function stripGradleComments(raw: string, isKts: boolean): string {
  return maskGradleDsl(raw, isKts, false);
}

export function isSingleModuleGradleSettings(settingsRaw: string, isKts: boolean): boolean {
  const masked = maskGradleDsl(settingsRaw, isKts, true);
  if (/\b(?:include|includeFlat|includeBuild)\b/.test(masked)) {
    return false;
  }
  if (/\bapply\s*(?:\(\s*from\s*[=:]|\s+from\s*:)/i.test(masked)) {
    return false;
  }
  return true;
}

export function isSafeSingleModuleGradleBuild(buildRaw: string, isKts: boolean): boolean {
  const masked = maskGradleDsl(buildRaw, isKts, true);

  if (/\bsourceSets\b/.test(masked) && /\b(?:srcDirs?|setSrcDirs|testClassesDirs)\b/.test(masked)) {
    return false;
  }
  if (
    /\b(?:is)?enabled\s*(?:=|\.\s*set\s*\(|\.\s*value\s*\(|\s+|\()\s*false\b|\bsetEnabled\s*\(\s*false\b/i.test(
      masked
    )
  ) {
    return false;
  }
  if (/\bonlyIf\s*(?:\([^)]*\))?\s*\{[\s\S]{0,200}\bfalse\b|\bsetOnlyIf\s*\(/i.test(masked)) {
    return false;
  }
  if (
    /\b(?:is)?ignoreFailures\s*(?:=|\.\s*set\s*\(|\.\s*value\s*\(|\s+|\()\s*true\b|\bsetIgnoreFailures\s*\(\s*true\b/i.test(
      masked
    )
  ) {
    return false;
  }
  if (
    /\b(?:failOnNoDiscoveredTests|failOnNoMatchingTests)\s*(?:=|\.\s*set\s*\(|\.\s*value\s*\(|\s+|\()\s*false\b|\bsetFailOnNoDiscoveredTests\s*\(\s*false\b/i.test(
      masked
    )
  ) {
    return false;
  }
  if (/\bexcludeTestsMatching\b/i.test(masked)) return false;
  if (
    /\b(?:junitXml|getJunitXml)\b/i.test(masked) &&
    /\b(?:(?:required|getRequired|enabled|isEnabled)\b[\s\S]*?\bfalse\b|outputLocation|destination)\b/i.test(
      masked
    )
  ) {
    return false;
  }
  if (/\b(?:subprojects|allprojects)\b/.test(masked)) return false;
  if (/\bapply\s*(?:\(\s*from\s*[=:]|\s+from\s*:)/i.test(masked)) return false;
  return true;
}
