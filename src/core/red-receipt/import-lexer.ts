import { findMatchingBraceEnd, stripCommentsPreservingLiterals } from '../lexer.js';

export const IMPORT_LINE_RE =
  /^(?:import\s+.+|export\s+\{[^}]*\}\s+from\s+['"].+|from\s+[\w.]+\s+import\s+.+|(?:const|let|var)\s+[^=]+=\s*require\s*\(.+|use\s+[\w:]+.+|#include\s+[<"].+|using\s+[\w.]+;)/;

/**
 * Masks comments (//..., /*...*\/, #...) with spaces while preserving ALL string literals
 * and exact byte/char offsets (newlines preserved 1:1) so commented-out tests can NEVER be
 * extracted as live test blocks!
 */
export function maskCommentsPreservingOffsets(
  text: string,
  style: 'c-family' | 'python'
): string {
  const out = new Array<string>(text.length);
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (style === 'python') {
      if ((ch === '"' || ch === "'") && text.slice(i, i + 3) === ch.repeat(3)) {
        const delim = ch.repeat(3);
        out[i] = ch; out[i + 1] = ch; out[i + 2] = ch;
        i += 3;
        while (i < n) {
          if (text[i] === '\\' && i + 1 < n) {
            out[i] = text[i]!; out[i + 1] = text[i + 1]!;
            i += 2;
            continue;
          }
          if (text.slice(i, i + 3) === delim) {
            out[i] = ch; out[i + 1] = ch; out[i + 2] = ch;
            i += 3;
            break;
          }
          out[i] = text[i]!;
          i++;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        out[i] = ch;
        i++;
        while (i < n) {
          out[i] = text[i]!;
          if (text[i] === '\\' && i + 1 < n) {
            out[i + 1] = text[i + 1]!;
            i += 2;
            continue;
          }
          if (text[i] === ch || text[i] === '\n') {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      if (ch === '#') {
        while (i < n && text[i] !== '\n') {
          out[i] = ' ';
          i++;
        }
        continue;
      }
      out[i] = ch;
      i++;
      continue;
    }

    // c-family
    const copyQuotedPreservingOffsets = (startIdx: number, q: '"' | "'"): number => {
      out[startIdx] = q;
      let k = startIdx + 1;
      while (k < n) {
        out[k] = text[k]!;
        if (text[k] === '\\' && k + 1 < n) {
          out[k + 1] = text[k + 1]!;
          k += 2;
          continue;
        }
        if (text[k] === q || text[k] === '\n') {
          k++;
          break;
        }
        k++;
      }
      return k;
    };

    const copyTemplatePreservingOffsets = (startIdx: number): number => {
      out[startIdx] = '`';
      let k = startIdx + 1;
      while (k < n) {
        const c = text[k]!;
        if (c === '\\' && k + 1 < n) {
          out[k] = c;
          out[k + 1] = text[k + 1]!;
          k += 2;
          continue;
        }
        if (c === '`') {
          out[k] = c;
          return k + 1;
        }
        if (c === '$' && text[k + 1] === '{') {
          out[k] = '$';
          out[k + 1] = '{';
          k += 2;
          let depth = 1;
          let innerPrevNonWs = '{';
          while (k < n && depth > 0) {
            const ic = text[k]!;
            const inext = text[k + 1];
            if (ic === '"' || ic === "'") {
              k = copyQuotedPreservingOffsets(k, ic);
              innerPrevNonWs = ic;
              continue;
            }
            if (ic === '`') {
              k = copyTemplatePreservingOffsets(k);
              innerPrevNonWs = '`';
              continue;
            }
            if (ic === '/' && inext === '/') {
              while (k < n && text[k] !== '\n') {
                out[k] = ' ';
                k++;
              }
              continue;
            }
            if (ic === '/' && inext === '*') {
              out[k] = ' ';
              out[k + 1] = ' ';
              k += 2;
              while (k < n) {
                if (text[k] === '*' && text[k + 1] === '/') {
                  out[k] = ' ';
                  out[k + 1] = ' ';
                  k += 2;
                  break;
                }
                out[k] = text[k] === '\n' ? '\n' : ' ';
                k++;
              }
              continue;
            }
            if (ic === '/' && canPrecedeJsRegexLiteral(innerPrevNonWs)) {
              const reEnd = findJsRegexLiteralEnd(text, k);
              if (reEnd !== -1) {
                for (let r = k; r <= reEnd; r++) out[r] = text[r]!;
                k = reEnd + 1;
                innerPrevNonWs = '/';
                continue;
              }
            }
            out[k] = ic;
            if (ic === '{') {
              depth++;
              innerPrevNonWs = '{';
            } else if (ic === '}') {
              depth--;
              innerPrevNonWs = '}';
            } else if (!/\s/.test(ic)) {
              innerPrevNonWs = ic;
            }
            k++;
          }
          continue;
        }
        out[k] = c;
        k++;
      }
      return k;
    };

    if ((ch === 'r' || ((ch === 'b' || ch === 'c') && next === 'r')) && !/[A-Za-z0-9_$]/.test(text[i - 1] ?? '')) {
      let j = ch === 'b' || ch === 'c' ? i + 2 : i + 1;
      let hashes = 0;
      while (j < n && text[j] === '#') {
        hashes++;
        j++;
      }
      if (j < n && text[j] === '"') {
        const closeSeq = `"${'#'.repeat(hashes)}`;
        const closeIdx = text.indexOf(closeSeq, j + 1);
        const end = closeIdx === -1 ? n : closeIdx + closeSeq.length;
        for (let k = i; k < end; k++) out[k] = text[k]!;
        i = end;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      i = copyQuotedPreservingOffsets(i, ch);
      continue;
    }
    if (ch === '`') {
      i = copyTemplatePreservingOffsets(i);
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && text[i] !== '\n') {
        out[i] = ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < n) {
        if (text[i] === '*' && text[i + 1] === '/') {
          out[i] = ' ';
          out[i + 1] = ' ';
          i += 2;
          break;
        }
        out[i] = text[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    if (ch === '/') {
      let p = i - 1;
      while (p >= 0 && /\s/.test(out[p] ?? text[p]!)) p--;
      const prevNonWs = p >= 0 ? (out[p] ?? text[p]!) : '';
      if (canPrecedeJsRegexLiteral(prevNonWs)) {
        const reEnd = findJsRegexLiteralEnd(text, i);
        if (reEnd !== -1) {
          for (let r = i; r <= reEnd; r++) out[r] = text[r]!;
          i = reEnd + 1;
          continue;
        }
      }
    }
    out[i] = ch;
    i++;
  }
  return out.join('');
}

export function detectTestFileCommentStyle(content: string): 'c-family' | 'python' {
  return /^\s*(?:def\s+test_|async\s+def\s+test_|import\s+pytest|import\s+unittest|from\s+[\w.]+\s+import\b)/m.test(
    content
  )
    ? 'python'
    : 'c-family';
}

export function canPrecedeJsRegexLiteral(prevNonWs: string): boolean {
  if (!prevNonWs) return true;
  return '([,{;:=!&|?+-*%^~<>'.includes(prevNonWs);
}

export function findJsRegexLiteralEnd(code: string, slashIdx: number): number {
  let inClass = false;
  for (let i = slashIdx + 1; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === '\n' || ch === '\r') return -1;
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === ']') {
      inClass = false;
      continue;
    }
    if (ch === '/' && !inClass) {
      let end = i;
      while (end + 1 < code.length && /[a-z]/i.test(code[end + 1]!)) end++;
      return end;
    }
  }
  return -1;
}

/**
 * Replaces JS/TS backtick template literal interiors (`...`) with empty backticks (preserving
 * line breaks), properly handling JS regex literals (e.g. `/`/`) and nested `${...}` template
 * expressions (including strings/regexes/nested templates inside `${...}`) so backtick state
 * can NEVER desync to expose fake `import` lines embedded inside template literals.
 */
export function stripJsTemplateLiteralBodies(code: string): string {
  const out: string[] = [];
  const n = code.length;

  const consumeTemplate = (startIdx: number): number => {
    out.push('``');
    let j = startIdx + 1;
    while (j < n) {
      const c = code[j]!;
      if (c === '\\' && j + 1 < n) {
        if (code[j + 1] === '\n') out.push('\n');
        j += 2;
        continue;
      }
      if (c === '`') {
        return j + 1;
      }
      if (c === '$' && code[j + 1] === '{') {
        j += 2;
        let braceDepth = 1;
        let innerPrevNonWs = '{';
        while (j < n && braceDepth > 0) {
          const ic = code[j]!;
          if (ic === '"' || ic === "'") {
            let k = j + 1;
            while (k < n) {
              if (code[k] === '\\' && k + 1 < n) {
                k += 2;
                continue;
              }
              if (code[k] === ic || code[k] === '\n') {
                k++;
                break;
              }
              k++;
            }
            j = k;
            innerPrevNonWs = ic;
            continue;
          }
          if (ic === '`') {
            j = consumeTemplate(j);
            innerPrevNonWs = '`';
            continue;
          }
          if (ic === '/' && canPrecedeJsRegexLiteral(innerPrevNonWs)) {
            const reEnd = findJsRegexLiteralEnd(code, j);
            if (reEnd !== -1) {
              j = reEnd + 1;
              innerPrevNonWs = '/';
              continue;
            }
          }
          if (ic === '{') {
            braceDepth++;
            innerPrevNonWs = '{';
          } else if (ic === '}') {
            braceDepth--;
            innerPrevNonWs = '}';
          } else if (ic === '\n') {
            out.push('\n');
          } else if (!/\s/.test(ic)) {
            innerPrevNonWs = ic;
          }
          j++;
        }
        continue;
      }
      if (c === '\n') out.push('\n');
      j++;
    }
    return j;
  };

  let i = 0;
  let prevNonWs = '';
  while (i < n) {
    const ch = code[i]!;
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n) {
        if (code[j] === '\\' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (code[j] === ch || code[j] === '\n') {
          j++;
          break;
        }
        j++;
      }
      out.push(code.slice(i, j));
      i = j;
      prevNonWs = ch;
      continue;
    }
    if (ch === '/' && canPrecedeJsRegexLiteral(prevNonWs)) {
      const reEnd = findJsRegexLiteralEnd(code, i);
      if (reEnd !== -1) {
        out.push(code.slice(i, reEnd + 1));
        i = reEnd + 1;
        prevNonWs = '/';
        continue;
      }
    }
    if (ch === '`') {
      i = consumeTemplate(i);
      prevNonWs = '`';
      continue;
    }
    out.push(ch);
    if (!/\s/.test(ch)) prevNonWs = ch;
    i++;
  }
  return out.join('');
}

/**
 * Collapses multiline JS/TS `import ... from '...'`, `export { ... } from '...'`, and Python
 * `from ... import (...)` / trailing-backslash statements into single normalized logical lines
 * before import parsing. Never merges separate Python `import X` + `from Y import Z` lines.
 */
export function collapseMultilineImports(
  stripped: string,
  style: 'c-family' | 'python' = 'c-family'
): string[] {
  const rawLines = stripped.split('\n');
  const logical: string[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    let cur = rawLines[i]!.trim();
    if (!cur) continue;
    if (style === 'python') {
      if (/^from\s+[\w.]+\s+import\s*\(/.test(cur) && !cur.includes(')')) {
        while (i + 1 < rawLines.length && !cur.includes(')')) {
          cur = `${cur} ${rawLines[i + 1]!.trim()}`;
          i++;
        }
      } else if (/^(?:import|from)\s+/.test(cur) && cur.endsWith('\\')) {
        while (cur.endsWith('\\') && i + 1 < rawLines.length) {
          cur = `${cur.slice(0, -1).trim()} ${rawLines[i + 1]!.trim()}`;
          i++;
        }
      }
      logical.push(cur.replace(/\s+/g, ' '));
      continue;
    }

    // Multiline JS/TS `import ...` or `export { ... } from ...` spanning braces/newlines until `from`
    const isJsImportStart = /^import(?:\s|$)/.test(cur) && !/\bfrom\s+['"]/.test(cur) && !cur.endsWith(';');
    const isJsReexportStart = /^export\s*(?:type\s+)?\{/.test(cur) && !/\bfrom\s+['"]/.test(cur) && !cur.endsWith(';');
    if (isJsImportStart || isJsReexportStart) {
      let openBraces = (cur.match(/\{/g)?.length ?? 0) - (cur.match(/\}/g)?.length ?? 0);
      while (i + 1 < rawLines.length && (openBraces > 0 || !/\bfrom\s+['"]/.test(cur))) {
        const nextLine = rawLines[i + 1]!.trim();
        if (!nextLine) {
          i++;
          continue;
        }
        // Stop merging if next line clearly begins another unrelated statement
        // (strictly require JS `from '...'` / `from` line ending, never Python `from pkg import ...`)
        const canContinue =
          openBraces > 0 ||
          nextLine.startsWith('{') ||
          nextLine.startsWith('}') ||
          nextLine.startsWith('*') ||
          nextLine.startsWith(',') ||
          /^from(?:\s*$|\s+['"])/.test(nextLine) ||
          /^type\b/.test(nextLine) ||
          (cur === 'import' && /^[A-Za-z_$]/.test(nextLine));
        if (!canContinue) {
          break;
        }
        cur = `${cur} ${nextLine}`;
        openBraces += (nextLine.match(/\{/g)?.length ?? 0) - (nextLine.match(/\}/g)?.length ?? 0);
        i++;
        if (openBraces <= 0 && /\bfrom\s+['"]/.test(cur)) break;
      }
    } else if (/^from\s+[\w.]+\s+import\s*\(/.test(cur) && !cur.includes(')')) {
      while (i + 1 < rawLines.length && !cur.includes(')')) {
        cur = `${cur} ${rawLines[i + 1]!.trim()}`;
        i++;
      }
    }
    logical.push(cur.replace(/\s+/g, ' '));
  }
  return logical;
}

export function extractImportMetadata(content: string): {
  importStatements: string[];
  importedIdentifiers: string[];
} {
  const style = detectTestFileCommentStyle(content);
  const commentStripped = stripCommentsPreservingLiterals(content.replace(/\r\n/g, '\n'), style);
  const stripped = style === 'c-family' ? stripJsTemplateLiteralBodies(commentStripped) : commentStripped;
  const importStatements: string[] = [];
  const idSet = new Set<string>();

  for (const line of collapseMultilineImports(stripped, style)) {
    if (!line || !IMPORT_LINE_RE.test(line)) continue;
    importStatements.push(line.replace(/;$/, ''));

    // Extract imported local binding names across JS/TS/Python/CommonJS
    const esNamed = line.match(/^import\s+(?:type\s+)?\{([^}]+)\}\s+from\b/);
    if (esNamed) {
      for (const part of esNamed[1]!.split(',')) {
        const cleaned = part.trim().replace(/^type\s+/, '');
        const aliasMatch = cleaned.match(/\bas\s+([A-Za-z_$][\w$]*)$/);
        const name = aliasMatch ? aliasMatch[1] : cleaned.match(/^([A-Za-z_$][\w$]*)$/)?.[1];
        if (name) idSet.add(name);
      }
      continue;
    }
    const esDefaultAndNamed = line.match(
      /^import\s+([A-Za-z_$][\w$]*)\s*(?:,\s*\{([^}]+)\})?\s+from\b/
    );
    if (esDefaultAndNamed) {
      idSet.add(esDefaultAndNamed[1]!);
      if (esDefaultAndNamed[2]) {
        for (const part of esDefaultAndNamed[2].split(',')) {
          const cleaned = part.trim();
          const aliasMatch = cleaned.match(/\bas\s+([A-Za-z_$][\w$]*)$/);
          const name = aliasMatch ? aliasMatch[1] : cleaned.match(/^([A-Za-z_$][\w$]*)$/)?.[1];
          if (name) idSet.add(name);
        }
      }
      continue;
    }
    const esStar = line.match(/^import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\b/);
    if (esStar) {
      idSet.add(esStar[1]!);
      continue;
    }
    const cjsReq = line.match(/^(?:const|let|var)\s+(\{[^}]+\}|[A-Za-z_$][\w$]*)\s*=\s*require\s*\(/);
    if (cjsReq) {
      const lhs = cjsReq[1]!.trim();
      if (lhs.startsWith('{')) {
        for (const part of lhs.slice(1, -1).split(',')) {
          const cleaned = part.trim();
          const aliasMatch = cleaned.match(/:\s*([A-Za-z_$][\w$]*)$/);
          const name = aliasMatch ? aliasMatch[1] : cleaned.match(/^([A-Za-z_$][\w$]*)$/)?.[1];
          if (name) idSet.add(name);
        }
      } else {
        idSet.add(lhs);
      }
      continue;
    }
    const pyFrom = line.match(/^from\s+[\w.]+\s+import\s+(.+)$/);
    if (pyFrom) {
      for (const part of pyFrom[1]!.replace(/[()]/g, '').split(',')) {
        const cleaned = part.trim();
        const aliasMatch = cleaned.match(/\bas\s+([A-Za-z_]\w*)$/);
        const name = aliasMatch ? aliasMatch[1] : cleaned.match(/^([A-Za-z_]\w*)$/)?.[1];
        if (name && name !== '*') idSet.add(name);
      }
      continue;
    }
    // Rust `use crate::mod::{a, b as c};` or `use crate::mod::foo;`
    const rustUseGroup = line.match(/^use\s+[\w:]+::\{([^}]+)\}/);
    if (rustUseGroup) {
      for (const part of rustUseGroup[1]!.split(',')) {
        const cleaned = part.trim();
        const aliasMatch = cleaned.match(/\bas\s+([A-Za-z_]\w*)$/);
        const name = aliasMatch ? aliasMatch[1] : cleaned.match(/([A-Za-z_]\w*)$/)?.[1];
        if (name && name !== 'self' && name !== '*') idSet.add(name);
      }
      continue;
    }
    const rustUseSingle = line.match(/^use\s+[\w:]+::([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?$/);
    if (rustUseSingle) {
      const name = rustUseSingle[2] ?? rustUseSingle[1];
      if (name && name !== 'self') idSet.add(name);
    }
  }

  return {
    importStatements,
    importedIdentifiers: Array.from(idSet).sort()
  };
}
