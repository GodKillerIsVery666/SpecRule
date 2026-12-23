import fs from 'node:fs';
import path from 'node:path';
import {
  hasAnyShellMeta,
  hasExactBasePrefix,
  resolveSystemExecutableOutsideRepo,
  sanitizeTokenForDiag,
  type RedCommandSpecializationContext,
  type RedDriverAttemptResult
} from './specializer-helpers.js';
import { buildSanitizedJvmEnv, resolveSystemJvmToolOutsideRepo } from './jvm-launcher.js';
import { RED_SHELL_METACHAR_RE } from './types.js';

const SAFE_DOTNET_FILTER_RE = /^[A-Za-z0-9_.=~ -]{1,200}$/;
const SAFE_DOTNET_VERBOSITY_RE = /^(?:q|quiet|m|minimal|n|normal|d|detailed)$/i;
const SAFE_MVN_DTEST_RE = /^[A-Za-z0-9_.$#,+*?][A-Za-z0-9_.$#,+*?-]{0,239}$/;
const SAFE_GRADLE_TASK_RE = /^(?:(?::?[A-Za-z0-9_-]+:)+|:?)test$/;
const SAFE_GRADLE_TESTS_PATTERN_RE = /^[A-Za-z0-9_$.*#]{1,240}$/;
const SAFE_CTEST_REGEX_RE = /^\^?[A-Za-z0-9_.:/\-?*+[\]]{1,200}\$?$/;

const MVN_VALUE_FLAGS = new Set([
  '-P', '-pl', '-f', '-s', '-gs', '-t', '-l', '-rf', '-T',
  '--file', '--settings', '--global-settings', '--projects',
  '--activate-profiles', '--toolchains', '--log-file', '--resume-from', '--threads'
]);
const GRADLE_VALUE_FLAGS = new Set([
  '-p', '-b', '-I', '-c', '-g', '-x',
  '--project-dir', '--build-file', '--init-script',
  '--settings-file', '--gradle-user-home', '--exclude-task'
]);

function hasStandaloneMavenTestGoal(baseTokens: readonly string[]): boolean {
  let hasTest = false;
  for (let i = 1; i < baseTokens.length; i++) {
    const tok = baseTokens[i]!;
    if (tok === '-v' || tok === '--version' || tok === '-h' || tok === '--help') return false;
    if (MVN_VALUE_FLAGS.has(tok)) {
      i++;
      continue;
    }
    if (tok.startsWith('-')) continue;
    if (tok === 'test') hasTest = true;
  }
  return hasTest;
}

function hasStandaloneGradleTestTask(baseTokens: readonly string[]): boolean {
  let hasTest = false;
  for (let i = 1; i < baseTokens.length; i++) {
    const tok = baseTokens[i]!;
    if (tok === '-v' || tok === '--version' || tok === '-h' || tok === '--help') return false;
    if (GRADLE_VALUE_FLAGS.has(tok)) {
      i++;
      continue;
    }
    if (tok.startsWith('-')) continue;
    if (SAFE_GRADLE_TASK_RE.test(tok)) hasTest = true;
  }
  return hasTest;
}

function isKotlinBuildWorkspace(projectRoot: string): boolean {
  return (
    fs.existsSync(path.join(projectRoot, 'build.gradle.kts')) ||
    fs.existsSync(path.join(projectRoot, 'settings.gradle.kts'))
  );
}

/** 5. C# / .NET (`dotnet test --filter <safeExpr>`) */
export function specializeDotnetRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  const { projectRoot, baseTokens, scopedTokens, baseHead, scopedHead } = ctx;
  if (!(baseHead.length >= 2 && baseHead[0] === 'dotnet' && baseHead[1] === 'test')) {
    return { applicable: false };
  }
  if (scopedHead[0] !== 'dotnet' || scopedHead[1] !== 'test') return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in dotnet test command.' };
  }
  if (!hasExactBasePrefix(baseTokens, scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'PREFIX_MISMATCH', reason: 'dotnet test specialization must extend the trusted base command verbatim.' };
  }
  const isSafeDotnetFilter = (rawExpr: string | undefined): boolean => {
    const expr = (rawExpr ?? '').trim();
    if (!expr || expr.startsWith('-') || expr.startsWith('/') || expr.includes('..')) return false;
    if (/(?:^|\s)[-/]/.test(expr)) return false;
    return SAFE_DOTNET_FILTER_RE.test(expr);
  };
  const appended = scopedTokens.slice(baseTokens.length);
  let filterCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    if (arg === '--filter') {
      if (!isSafeDotnetFilter(appended[i + 1])) {
        return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'Invalid dotnet --filter expression.' };
      }
      filterCount++;
      i++;
      continue;
    }
    if (arg.startsWith('--filter=')) {
      if (!isSafeDotnetFilter(arg.slice('--filter='.length))) {
        return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'Invalid dotnet --filter= expression.' };
      }
      filterCount++;
      continue;
    }
    if (arg === '--no-build' || arg === '--no-restore' || arg === '--nologo') continue;
    if (arg === '-v' || arg === '--verbosity') {
      const lvl = appended[i + 1];
      if (!lvl || !SAFE_DOTNET_VERBOSITY_RE.test(lvl)) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Invalid dotnet verbosity level.' };
      }
      i++;
      continue;
    }
    if (arg.startsWith('--verbosity=')) {
      if (!SAFE_DOTNET_VERBOSITY_RE.test(arg.slice('--verbosity='.length))) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Invalid dotnet --verbosity= level.' };
      }
      continue;
    }
    return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Disallowed dotnet test argument "${sanitizeTokenForDiag(arg)}".` };
  }
  if (filterCount === 0) {
    return { applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET', reason: 'dotnet test specialization requires at least one --filter target.' };
  }
  const dotnetExe = resolveSystemExecutableOutsideRepo('dotnet', projectRoot);
  if (!dotnetExe) {
    return { applicable: true, matched: false, reasonCode: 'BINARY_NOT_FOUND', reason: 'System dotnet executable not found outside repository.' };
  }
  return { applicable: true, matched: true, result: { exe: dotnetExe, args: scopedTokens.slice(1) } };
}

function specializeJvmCommon(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  const { projectRoot, baseTokens, scopedTokens, baseHead, scopedHead } = ctx;

  // Maven (`mvn ... test ...` -> `-Dtest=<Class#method>`, supports inner class `Outer$InnerTest`)
  if (baseHead.length >= 2 && baseHead[0] === 'mvn' && hasStandaloneMavenTestGoal(baseTokens)) {
    if (scopedHead[0] !== 'mvn') return { applicable: false };
    if (hasAnyShellMeta(baseTokens)) {
      return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in base mvn command.' };
    }
    if (!hasExactBasePrefix(baseTokens, scopedTokens)) {
      return { applicable: true, matched: false, reasonCode: 'PREFIX_MISMATCH', reason: 'mvn test specialization must extend the trusted base command verbatim.' };
    }
    const appended = scopedTokens.slice(baseTokens.length);
    let filterCount = 0;
    for (const arg of appended) {
      if (arg.startsWith('-Dtest=')) {
        const pat = arg.slice('-Dtest='.length);
        if (!pat || pat.includes('..') || !SAFE_MVN_DTEST_RE.test(pat)) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'Invalid Maven -Dtest= pattern.' };
        }
        filterCount++;
        continue;
      }
      if (RED_SHELL_METACHAR_RE.test(arg)) {
        return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in mvn argument.' };
      }
      if (
        arg === '-DfailIfNoTests=false' ||
        arg === '-DfailIfNoTests=true' ||
        arg === '-q' ||
        arg === '--quiet' ||
        arg === '-B' ||
        arg === '--batch-mode' ||
        arg === '-o' ||
        arg === '--offline'
      ) {
        continue;
      }
      return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Disallowed Maven argument "${sanitizeTokenForDiag(arg)}".` };
    }
    if (filterCount === 0) {
      return { applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET', reason: 'mvn test specialization requires at least one -Dtest= target.' };
    }
    const mvnLauncher = resolveSystemJvmToolOutsideRepo('mvn', projectRoot);
    if (!mvnLauncher) {
      return { applicable: true, matched: false, reasonCode: 'BINARY_NOT_FOUND', reason: 'System mvn executable or verified Windows java/plexus-classworlds launcher not found outside repository.' };
    }
    return {
      applicable: true,
      matched: true,
      result: {
        exe: mvnLauncher.exe,
        args: [...mvnLauncher.prefixArgs, ...scopedTokens.slice(1)],
        env: buildSanitizedJvmEnv()
      }
    };
  }

  // Gradle (`gradle [subproj:]test` -> `--tests <Class.method>`, supports inner class `Outer$InnerTest`)
  if (baseHead.length >= 2 && baseHead[0] === 'gradle' && hasStandaloneGradleTestTask(baseTokens)) {
    if (scopedHead[0] !== 'gradle') return { applicable: false };
    if (hasAnyShellMeta(baseTokens)) {
      return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in base gradle command.' };
    }
    if (!hasExactBasePrefix(baseTokens, scopedTokens)) {
      return { applicable: true, matched: false, reasonCode: 'PREFIX_MISMATCH', reason: 'gradle test specialization must extend the trusted base command verbatim.' };
    }
    const appended = scopedTokens.slice(baseTokens.length);
    let filterCount = 0;
    for (let i = 0; i < appended.length; i++) {
      const arg = appended[i]!;
      if (arg === '--tests') {
        const pat = appended[i + 1];
        if (!pat || pat.startsWith('-') || pat.includes('..') || !SAFE_GRADLE_TESTS_PATTERN_RE.test(pat)) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'Invalid Gradle --tests pattern.' };
        }
        filterCount++;
        i++;
        continue;
      }
      if (arg.startsWith('--tests=')) {
        const pat = arg.slice('--tests='.length);
        if (!pat || pat.startsWith('-') || pat.includes('..') || !SAFE_GRADLE_TESTS_PATTERN_RE.test(pat)) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'Invalid Gradle --tests= pattern.' };
        }
        filterCount++;
        continue;
      }
      if (RED_SHELL_METACHAR_RE.test(arg)) {
        return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in gradle argument.' };
      }
      if (
        arg === '--info' ||
        arg === '--quiet' ||
        arg === '--rerun-tasks' ||
        arg === '--offline' ||
        arg === '--no-daemon' ||
        arg === '--console=plain'
      ) {
        continue;
      }
      return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Disallowed Gradle argument "${sanitizeTokenForDiag(arg)}".` };
    }
    if (filterCount === 0) {
      return { applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET', reason: 'gradle test specialization requires at least one --tests target.' };
    }
    const gradleLauncher = resolveSystemJvmToolOutsideRepo('gradle', projectRoot);
    if (!gradleLauncher) {
      return { applicable: true, matched: false, reasonCode: 'BINARY_NOT_FOUND', reason: 'System gradle executable or verified Windows java/gradle-launcher not found outside repository.' };
    }
    return {
      applicable: true,
      matched: true,
      result: {
        exe: gradleLauncher.exe,
        args: [...gradleLauncher.prefixArgs, ...scopedTokens.slice(1)],
        env: buildSanitizedJvmEnv()
      }
    };
  }

  return { applicable: false };
}

/** 6. Java Maven/Gradle specializer (defers Kotlin DSL Gradle workspaces to the Kotlin driver). */
export function specializeJvmRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  if (isKotlinBuildWorkspace(ctx.projectRoot)) return { applicable: false };
  return specializeJvmCommon(ctx);
}

/** 7. Kotlin Gradle/Maven specializer (handles `.kts` Gradle workspaces cleanly). */
export function specializeKotlinRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  if (!isKotlinBuildWorkspace(ctx.projectRoot)) return { applicable: false };
  return specializeJvmCommon(ctx);
}

/** 8. C / C++ CTest (`ctest -R <safeRegex>`) */
export function specializeCppRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  const { projectRoot, baseTokens, scopedTokens, baseHead, scopedHead } = ctx;
  if (!(baseHead.length >= 1 && baseHead[0] === 'ctest')) return { applicable: false };
  if (scopedHead[0] !== 'ctest') return { applicable: false };
  if (!hasExactBasePrefix(baseTokens, scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'PREFIX_MISMATCH', reason: 'ctest specialization must extend the trusted base command verbatim.' };
  }
  const isSafeCtestRegex = (pat: string | undefined): boolean =>
    Boolean(pat && !pat.startsWith('-') && !pat.includes('..') && SAFE_CTEST_REGEX_RE.test(pat));
  const appended = scopedTokens.slice(baseTokens.length);
  let filterCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    if (arg === '-R' || arg === '--tests-regex' || arg === '-E' || arg === '--exclude-regex') {
      if (!isSafeCtestRegex(appended[i + 1])) {
        return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Invalid CTest ${arg} regex pattern.` };
      }
      if (arg === '-R' || arg === '--tests-regex') filterCount++;
      i++;
      continue;
    }
    if (arg.startsWith('--tests-regex=') || arg.startsWith('--exclude-regex=')) {
      const pat = arg.slice(arg.indexOf('=') + 1);
      if (!isSafeCtestRegex(pat)) {
        return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'Invalid CTest regex pattern.' };
      }
      if (arg.startsWith('--tests-regex=')) filterCount++;
      continue;
    }
    if (RED_SHELL_METACHAR_RE.test(arg)) {
      return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in ctest argument.' };
    }
    if (
      arg === '--output-on-failure' ||
      arg === '-V' ||
      arg === '--verbose' ||
      arg === '-Q' ||
      arg === '--quiet' ||
      arg === '--stop-on-failure' ||
      arg === '--no-tests=error'
    ) {
      continue;
    }
    return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Disallowed CTest argument "${sanitizeTokenForDiag(arg)}".` };
  }
  if (filterCount === 0) {
    return { applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET', reason: 'ctest specialization requires at least one -R / --tests-regex target.' };
  }
  const ctestExe = resolveSystemExecutableOutsideRepo('ctest', projectRoot);
  if (!ctestExe) {
    return { applicable: true, matched: false, reasonCode: 'BINARY_NOT_FOUND', reason: 'System ctest executable not found outside repository.' };
  }
  return { applicable: true, matched: true, result: { exe: ctestExe, args: scopedTokens.slice(1) } };
}
