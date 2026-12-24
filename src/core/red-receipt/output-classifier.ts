import type { RedReceiptQuality } from '../../types.js';
import { stripCommentsPreservingLiterals } from '../lexer.js';
import { stripStringsForAssertionScan } from './assertion-scan.js';
import type { MissingEsmExportMatch } from './types.js';

const ANSI_ESCAPE_RE = /\x1B\[[0-9;]*m/g;

const NODE_ESM_MISSING_EXPORT_LINE_RE =
  /^\s*(?:#\s+)?(?:Uncaught\s+)?(?:Error:\s*)?SyntaxError:\s*The requested module\s+(['"])([^'"]+)\1\s+does not provide an export named\s+(['"])([A-Za-z_$][\w$]*)\3\.?\s*$/;

const BUN_ESM_MISSING_EXPORT_LINE_RE =
  /^\s*(?:#\s+)?(?:Uncaught\s+)?(?:Error:\s*)?SyntaxError:\s*Export named\s+(['"])([A-Za-z_$][\w$]*)\1\s+not found in module\s+(['"])([^'"]+)\3\.?\s*$/;

function extractEsmMissingExportFromLine(rawLine: string): MissingEsmExportMatch | null {
  const line = rawLine.replace(ANSI_ESCAPE_RE, '').trim();
  const nodeMatch = line.match(NODE_ESM_MISSING_EXPORT_LINE_RE);
  if (nodeMatch) {
    return { moduleSpecifier: nodeMatch[2]!, exportName: nodeMatch[4]! };
  }
  const bunMatch = line.match(BUN_ESM_MISSING_EXPORT_LINE_RE);
  if (bunMatch) {
    return { moduleSpecifier: bunMatch[4]!, exportName: bunMatch[2]! };
  }
  return null;
}

const FATAL_SYNTAX_CLASS_RE = /\b(?:SyntaxError|IndentationError|ParseError)\b/;
const FATAL_SYNTAX_HEADER_RE = /\b(?:SyntaxError|IndentationError|ParseError)\s*:/;
const FATAL_UNEXPECTED_TOKEN_RE = /\bUnexpected token\b/i;

function hasFatalSyntaxKeyword(text: string): boolean {
  return FATAL_SYNTAX_CLASS_RE.test(text) || FATAL_UNEXPECTED_TOKEN_RE.test(text);
}

function isNonFatalSyntaxMentionLine(cleanLine: string): boolean {
  // Never exempt lines that contain an actual runtime/compiler syntax error header (`SyntaxError:`,
  // `ParseError:`, `IndentationError:`) or bare `Unexpected token` outside quoted source literals.
  const trimmed = cleanLine.trim();
  // 1. Vitest/Jest numbered code-frame snippets (`  63|   "SyntaxError: ..."` or
  //    `> 12 | expect(() => parse(bad)).toThrow(SyntaxError);`):
  //    Exempt when the stripped code frame has NO actual `SyntaxError:`/`ParseError:`/`IndentationError:`
  //    header and NO bare `Unexpected token`.
  const codeFrameMatch = trimmed.match(/^(?:>\s*)?\d+\s*\|(.*)$/);
  if (codeFrameMatch) {
    const frameBody = codeFrameMatch[1] ?? '';
    const frameCodeOnly = stripStringsForAssertionScan(
      stripCommentsPreservingLiterals(frameBody, 'c-family'),
      'c-family'
    );
    return !FATAL_SYNTAX_HEADER_RE.test(frameCodeOnly) && !FATAL_UNEXPECTED_TOKEN_RE.test(frameCodeOnly);
  }
  // 2. Failing test-title headers (`FAIL tests/parser.test.ts > throws SyntaxError on invalid JSON`):
  //    MUST NOT start with `FAIL SyntaxError` / `✖ SyntaxError` or contain unquoted `SyntaxError:` / `Unexpected token|end of input|identifier|EOF`!
  if (/^(?:FAIL\s|✖\s|✗\s|×\s|test at\s)/i.test(trimmed)) {
    if (/^(?:[fF][aA][iI][lL]|✖|✗|×)\s+(?:[A-Za-z_][\w.]*\.)?(?:SyntaxError|IndentationError|ParseError)\b/.test(trimmed)) return false;
    const unquoted = stripStringsForAssertionScan(trimmed, 'c-family');
    if (FATAL_SYNTAX_HEADER_RE.test(unquoted)) return false;
    if (/\bUnexpected\s+(?:token|end\s+of\s+input|identifier|EOF)\b/i.test(unquoted)) return false;
    return true;
  }
  // 3. AssertionError / Expected / Received / Actual lines mentioning `SyntaxError` as an expected class name:
  //    Reject if it embeds a real unquoted `SyntaxError:`/`ParseError:`/`IndentationError:` header or `Unexpected token|end of input`.
  if (/^(?:AssertionError(?:\s*\[[^\]]+\])?|Expected|Received|Actual)\s*:/i.test(trimmed)) {
    const colonIdx = trimmed.indexOf(':');
    const rest = colonIdx === -1 ? '' : trimmed.slice(colonIdx + 1);
    const unquotedRest = stripStringsForAssertionScan(rest, 'c-family');
    if (FATAL_SYNTAX_HEADER_RE.test(unquotedRest)) return false;
    if (/\bUnexpected\s+(?:token|end\s+of\s+input|identifier|EOF)\b/i.test(unquotedRest)) return false;
    return true;
  }
  return false;
}

/**
 * Classifies RED test runner output into `strong` (real assertion failure),
 * `weak` (legitimate compile/missing-module/missing-ESM-export failure before prod implementation),
 * or `invalid` (syntax error, zero tests collected, all skipped, or placeholder TODO cheat).
 */
export function classifyRedOutput(
  output: string,
  exitCode: number
): {
  quality: RedReceiptQuality;
  reason: string;
  failedCount: number;
  missingEsmExports?: MissingEsmExportMatch[];
} {
  if (exitCode === 0) {
    return { quality: 'invalid', reason: 'Command exited 0 (passed) instead of failing RED.', failedCount: 0 };
  }

  const text = output || '';
  if (/\b(?:No test files found|collected 0 items|0 passed.*0 failed|no tests to run)\b/i.test(text)) {
    return { quality: 'invalid', reason: 'Zero tests were executed during RED run.', failedCount: 0 };
  }

  const missingEsmExports: MissingEsmExportMatch[] = [];
  let hasFatalSyntaxError = false;
  for (const rawLine of text.replace(/\r\n/g, '\n').split('\n')) {
    const cleanLine = rawLine.replace(ANSI_ESCAPE_RE, '');
    const esmMissing = extractEsmMissingExportFromLine(cleanLine);
    if (esmMissing) {
      missingEsmExports.push(esmMissing);
      continue;
    }
    if (isNonFatalSyntaxMentionLine(cleanLine)) {
      continue;
    }
    if (hasFatalSyntaxKeyword(cleanLine)) {
      hasFatalSyntaxError = true;
      break;
    }
  }

  if (hasFatalSyntaxError) {
    return {
      quality: 'invalid',
      reason: 'RED failed due to SyntaxError/ParseError rather than missing behavior.',
      failedCount: 0
    };
  }

  if (/\b(?:toThrow|Expected)[^\n]{0,80}(?:not implemented|TODO|NotImplementedError)/i.test(text)) {
    return {
      quality: 'invalid',
      reason: 'RED assertion expects a placeholder TODO / not implemented error.',
      failedCount: 0
    };
  }

  // Estimate failed test count from common test runners
  const failCountMatch =
    text.match(/(\d+)\s+failed\b/i) ??
    text.match(/FAILURES?\s*\((\d+)\)/i) ??
    text.match(/Tests?\s+(\d+)\s+failed/i);
  const failedCount = failCountMatch ? Math.max(1, Number(failCountMatch[1])) : 1;

  if (missingEsmExports.length > 0) {
    return {
      quality: 'weak',
      reason:
        'Missing new ESM export (valid compile-phase TDD RED; implement the exported symbol and verify GREEN).',
      failedCount,
      missingEsmExports
    };
  }

  // Legitimate compile / missing newly-tested module RED (common in pure TDD for TS/Go/Rust/Python)
  if (
    /\b(?:Cannot find module|ERR_MODULE_NOT_FOUND|Failed to resolve import|TS2307|TS2305|ModuleNotFoundError|ImportError|undefined:|cannot find value|not found in this scope)\b/i.test(
      text
    )
  ) {
    return {
      quality: 'weak',
      reason: 'Missing new module or symbol (valid compile-phase TDD RED; re-run or verify assertion failure once stubbed).',
      failedCount
    };
  }

  // Strong behavioral assertion failure (JS/TS, Python, Go, Rust, C/C++, C#, Java)
  if (
    /\b(?:AssertionError|Assertion failed|Expected:|Received:|Actual:|expected .+ to (?:be|equal|throw|contain|match|have)|assert\s|FAIL\s|FAILED\b|Failed!|--- FAIL:|×\s|✗\s|not ok \d+)/i.test(
      text
    )
  ) {
    return {
      quality: 'strong',
      reason: 'Real behavioral assertion failure confirmed.',
      failedCount
    };
  }

  return {
    quality: 'weak',
    reason: 'Non-zero test exit without recognized assertion diff marker (recorded as weak RED).',
    failedCount
  };
}
