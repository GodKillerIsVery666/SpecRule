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

const PLACEHOLDER_TERM_RE =
  /(?:not\s+(?:yet\s+)?implemented|\bunimplemented!?\b|\btodo!\s*\(|NotImplementedError|\bTODO\b(?:\s*[:!]|(?=\s|$|["'`\]\)])))/i;
const PLACEHOLDER_EXPECTATION_CALL_RE =
  /\b(?:toThrow|assert\.throws|assert\.rejects|pytest\.raises|assertRaises(?:Regex)?|should_panic)\s*\([^)\n]{0,100}(?:not\s+(?:yet\s+)?implemented|\bunimplemented!?\b|\btodo!\s*\(|NotImplementedError|\bTODO\b)/i;
const PLACEHOLDER_EXPECTED_TO_THROW_RE =
  /\bexpected\s+[^\n]{0,50}\bto\s+throw\b[^\n]{0,80}(?:not\s+(?:yet\s+)?implemented|\bunimplemented!?\b|\btodo!\s*\(|NotImplementedError|\bTODO\b)/i;
const PLACEHOLDER_EXPECTED_LABEL_RE =
  /^\s*(?:AssertionError(?:\s*\[[^\]]+\])?:\s*)?Expected\s*:(.*)$/i;
const STUB_UNIMPLEMENTED_THROW_RE =
  /\b(?:Error:\s*not\s+(?:yet\s+)?implemented|NotImplementedError|not yet implemented|todo!\s*\(|unimplemented!\s*\()/i;
const REAL_BEHAVIORAL_ASSERTION_DIFF_RE =
  /\b(?:AssertionError|Assertion failed|Expected:|Received:|Actual:|expected .+ to (?:be|equal|throw|contain|match|have)|assert(?:_eq|_ne)?!?\s*\(|assertion `[^`]+` failed)/i;
const COMPILE_OR_MISSING_MODULE_RE =
  /\b(?:Cannot find module|ERR_MODULE_NOT_FOUND|Failed to resolve import|TS2307|TS2305|ModuleNotFoundError|ImportError|undefined:|cannot find value|not found in this scope|could not compile)\b|\[build failed\]/i;

function hasPlaceholderExpectationCheat(lines: string[]): boolean {
  for (let i = 0; i < lines.length; i++) {
    const cleanLine = lines[i]!;
    if (PLACEHOLDER_EXPECTATION_CALL_RE.test(cleanLine)) return true;
    if (PLACEHOLDER_EXPECTED_TO_THROW_RE.test(cleanLine)) return true;
    const expMatch = cleanLine.match(PLACEHOLDER_EXPECTED_LABEL_RE);
    if (expMatch) {
      const rest = expMatch[1] ?? '';
      const beforeActual = rest.split(/\b(?:Received|Actual)\s*:/i)[0] ?? rest;
      if (PLACEHOLDER_TERM_RE.test(beforeActual)) return true;
      // Multiline Expected:\n  "not implemented"\nReceived: window (stops before Received/Actual/Error)
      if (!beforeActual.trim()) {
        for (let k = 1; k <= 2 && i + k < lines.length; k++) {
          const next = lines[i + k]!.trim();
          if (!next || /^(?:Received|Actual|\+\s*actual|Error)\s*[: ]/i.test(next)) break;
          if (PLACEHOLDER_TERM_RE.test(next)) return true;
        }
      }
    }
  }
  return false;
}

/**
 * Sums structured test execution and failure counts across multi-crate / multi-suite runner
 * summaries so an empty binary crate (`0 passed; 0 failed`) never overrides real failures in
 * sibling crates, while prose/test titles mentioning `"1 failed"` cannot spoof execution counts.
 */
function countStructuredTestResults(cleanText: string): {
  totalExecuted: number;
  totalFailed: number;
} {
  let summaryExecuted = 0;
  let summaryFailed = 0;
  let suiteExecuted = 0;
  let suiteFailed = 0;
  let tapExecuted = 0;
  let tapFailed = 0;

  for (const rawLine of cleanText.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. Cargo / Rust test summary line
    const cargoMatch = line.match(
      /^test result:\s*(?:ok|FAILED)\.\s*(\d+)\s+passed;\s*(\d+)\s+failed;/i
    );
    if (cargoMatch) {
      const passed = Number(cargoMatch[1]);
      const failed = Number(cargoMatch[2]);
      summaryExecuted += passed + failed;
      summaryFailed += failed;
      continue;
    }

    // 2a. Vitest / Jest Test Files / Test Suites summary line (separate bucket to avoid double-counting with Tests)
    const jsSuiteMatch = line.match(
      /^(?:Test Files|Test Suites):?\s+(\d+\s+(?:failed|passed|skipped|todo|total)\b.*)$/i
    );
    if (jsSuiteMatch) {
      const rest = jsSuiteMatch[1]!;
      for (const m of rest.matchAll(/\b(\d+)\s+failed\b/gi)) {
        const n = Number(m[1]);
        suiteExecuted += n;
        suiteFailed += n;
      }
      for (const m of rest.matchAll(/\b(\d+)\s+passed\b/gi)) {
        suiteExecuted += Number(m[1]);
      }
      continue;
    }

    // 2b. Vitest / Jest Tests summary line (count MUST immediately follow `Tests[:]`, blocking prose spoofing)
    const jsTestsMatch = line.match(
      /^(?:Tests|Suites):?\s+(\d+\s+(?:failed|passed|skipped|todo|total)\b.*)$/i
    );
    if (jsTestsMatch) {
      const rest = jsTestsMatch[1]!;
      for (const m of rest.matchAll(/\b(\d+)\s+failed\b/gi)) {
        const n = Number(m[1]);
        summaryExecuted += n;
        summaryFailed += n;
      }
      for (const m of rest.matchAll(/\b(\d+)\s+passed\b/gi)) {
        summaryExecuted += Number(m[1]);
      }
      continue;
    }

    // 3. Pytest summary banner (`=== 2 failed, 3 passed in 0.12s ===`)
    const pytestMatch = line.match(/^=+\s+(.+?)\s+=+$/);
    if (pytestMatch && /\b\d+\s+(?:failed|passed|errors?)\b/i.test(pytestMatch[1]!)) {
      const rest = pytestMatch[1]!;
      for (const m of rest.matchAll(/\b(\d+)\s+(?:failed|errors?)\b/gi)) {
        const n = Number(m[1]);
        summaryExecuted += n;
        summaryFailed += n;
      }
      for (const m of rest.matchAll(/\b(\d+)\s+passed\b/gi)) {
        summaryExecuted += Number(m[1]);
      }
      continue;
    }

    // 4. dotnet test summary line (`Failed!  - Failed:     1, Passed:     2, ...`)
    const dotnetMatch = line.match(
      /^(?:Passed|Failed)!\s*-\s*Failed:\s*(\d+),\s*Passed:\s*(\d+)/i
    );
    if (dotnetMatch) {
      const failed = Number(dotnetMatch[1]);
      const passed = Number(dotnetMatch[2]);
      summaryExecuted += failed + passed;
      summaryFailed += failed;
      continue;
    }

    // 5. Maven Surefire / JUnit summary line (`Tests run: 5, Failures: 2, Errors: 0`)
    const surefireMatch = line.match(
      /^(?:\[(?:ERROR|INFO|WARNING)\]\s*)?Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+)/i
    );
    if (surefireMatch) {
      summaryExecuted += Number(surefireMatch[1]);
      summaryFailed += Number(surefireMatch[2]) + Number(surefireMatch[3]);
      continue;
    }

    // 6. Python unittest summary line (`Ran 4 tests in 0.002s`)
    const unittestMatch = line.match(/^Ran\s+(\d+)\s+tests?\s+in\b/i);
    if (unittestMatch) {
      summaryExecuted += Number(unittestMatch[1]);
      continue;
    }

    // 7. Node test runner summary lines (`ℹ pass 5`, `ℹ fail 2`, `# pass 5`, `# fail 2`)
    const nodeSummaryMatch = line.match(/^(?:ℹ|#)\s*(pass|fail)\s+(\d+)$/i);
    if (nodeSummaryMatch) {
      const n = Number(nodeSummaryMatch[2]);
      summaryExecuted += n;
      if (nodeSummaryMatch[1]!.toLowerCase() === 'fail') summaryFailed += n;
      continue;
    }

    // 8. Generic `FAILURES (N)` / `FAILURE (N)` header
    const failuresMatch = line.match(/^FAILURES?\s*\((\d+)\)/i);
    if (failuresMatch) {
      const n = Number(failuresMatch[1]);
      summaryExecuted += n;
      summaryFailed += n;
      continue;
    }

    // 9a. Go verbose test lines (`--- FAIL: TestFoo` / `--- PASS: TestBar`)
    const goLineMatch = line.match(/^---\s*(FAIL|PASS):\s+\S/);
    if (goLineMatch) {
      summaryExecuted += 1;
      if (goLineMatch[1] === 'FAIL') summaryFailed += 1;
      continue;
    }

    // 9b. Go non-verbose package summary lines (`FAIL\texample.com/pkg\t0.005s` / `ok\texample.com/pkg\t0.002s`)
    const goPkgMatch = line.match(
      /^(ok|FAIL)\s+[A-Za-z0-9_./-]+\s+(?:\d+(?:\.\d+)?s|\(cached\)|\[build failed\])/
    );
    if (goPkgMatch) {
      suiteExecuted += 1;
      if (goPkgMatch[1] === 'FAIL') suiteFailed += 1;
      continue;
    }

    // 10. TAP lines (`not ok 1 ...` / `ok 1 ...`), excluding `# TODO` and `# SKIP` directives
    const tapMatch = line.match(/^(not ok|ok)\s+\d+\b(.*)$/i);
    if (tapMatch && !/#\s*(?:TODO|SKIP)\b/i.test(tapMatch[2] ?? '')) {
      tapExecuted += 1;
      if (tapMatch[1]!.toLowerCase() === 'not ok') tapFailed += 1;
    }
  }

  return {
    totalExecuted: Math.max(summaryExecuted, suiteExecuted, tapExecuted),
    totalFailed: Math.max(summaryFailed, suiteFailed, tapFailed)
  };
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
  const cleanFull = text.replace(ANSI_ESCAPE_RE, '');
  const structuredCounts = countStructuredTestResults(cleanFull);
  if (
    structuredCounts.totalExecuted === 0 &&
    !COMPILE_OR_MISSING_MODULE_RE.test(cleanFull) &&
    /\b(?:No test files found|collected 0 items|0 passed.*0 failed|no tests to run)\b/i.test(
      cleanFull
    )
  ) {
    return { quality: 'invalid', reason: 'Zero tests were executed during RED run.', failedCount: 0 };
  }

  const cleanLines = cleanFull.replace(/\r\n/g, '\n').split('\n');
  const missingEsmExports: MissingEsmExportMatch[] = [];
  let hasFatalSyntaxError = false;
  for (const cleanLine of cleanLines) {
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

  if (hasPlaceholderExpectationCheat(cleanLines)) {
    return {
      quality: 'invalid',
      reason: 'RED assertion expects a placeholder TODO / not implemented error.',
      failedCount: 0
    };
  }

  // Prefer structured multi-suite failure sum; fall back to single-pattern match
  const failCountMatch =
    cleanFull.match(/(\d+)\s+failed\b/i) ??
    cleanFull.match(/FAILURES?\s*\((\d+)\)/i) ??
    cleanFull.match(/Tests?\s+(\d+)\s+failed/i);
  const failedCount =
    structuredCounts.totalFailed > 0
      ? structuredCounts.totalFailed
      : failCountMatch
        ? Math.max(1, Number(failCountMatch[1]))
        : 1;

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
  if (COMPILE_OR_MISSING_MODULE_RE.test(cleanFull)) {
    return {
      quality: 'weak',
      reason: 'Missing new module or symbol (valid compile-phase TDD RED; re-run or verify assertion failure once stubbed).',
      failedCount
    };
  }

  // Uncaught stub `Error: not implemented` / `NotImplementedError` / `todo!()` without a real
  // behavioral assertion diff is a legitimate stub-phase RED (`weak`), never `invalid` or falsely `strong`.
  if (
    STUB_UNIMPLEMENTED_THROW_RE.test(cleanFull) &&
    !REAL_BEHAVIORAL_ASSERTION_DIFF_RE.test(cleanFull)
  ) {
    return {
      quality: 'weak',
      reason: 'Stub threw unimplemented error without behavioral assertion diff (valid stub-phase TDD RED).',
      failedCount
    };
  }

  // Strong behavioral assertion failure (JS/TS, Python, Go, Rust, C/C++, C#, Java)
  if (
    /\b(?:AssertionError|Assertion failed|Expected:|Received:|Actual:|expected .+ to (?:be|equal|throw|contain|match|have)|assert\s|FAIL\s|FAILED\b|Failed!|--- FAIL:|×\s|✗\s|not ok \d+)/i.test(
      cleanFull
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
