import path from 'node:path';

export interface ConfiguredJvmCommandInspection {
  isMavenTest: boolean;
  mavenQuiet: boolean;
  isGradleTest: boolean;
  hasRootGradleTest: boolean;
  gradleQuiet: boolean;
  gradleExcludedTest: boolean;
  gradleDryRun: boolean;
}

/**
 * Shell-aware subcommand tokenizer that concatenates intra-word quotes (`test""` -> `test`,
 * `-q""` -> `-q`, `gr"a"dle` -> `gradle`), splits compound commands on unquoted `&&`/`||`/`;`/`|`,
 * and strips leading `KEY=VAL` environment assignments so configured Maven/Gradle guards
 * cannot be bypassed by shell quoting or command chaining.
 */
export function parseShellSubcommands(command: string): string[][] {
  const subcommands: string[][] = [];
  let curTokens: string[] = [];
  let curTok = '';
  let hasTok = false;
  let inSingle = false;
  let inDouble = false;

  const flushToken = () => {
    if (hasTok) {
      curTokens.push(curTok);
      curTok = '';
      hasTok = false;
    }
  };
  const flushCmd = () => {
    flushToken();
    if (curTokens.length > 0) {
      subcommands.push(curTokens);
      curTokens = [];
    }
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    const next = command[i + 1] ?? '';
    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        curTok += ch;
      }
      hasTok = true;
      continue;
    }
    if (inDouble) {
      if (ch === '\\' && (next === '"' || next === '\\' || next === '$' || next === '`')) {
        curTok += next;
        i++;
      } else if (ch === '"') {
        inDouble = false;
      } else {
        curTok += ch;
      }
      hasTok = true;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      hasTok = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      hasTok = true;
      continue;
    }
    if (ch === '\\' && i + 1 < command.length && /[\s'"\\&|;]/.test(next)) {
      curTok += next;
      hasTok = true;
      i++;
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      flushCmd();
      i++;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '\n' || ch === '\r') {
      flushCmd();
      continue;
    }
    if (/\s/.test(ch)) {
      flushToken();
      continue;
    }
    curTok += ch;
    hasTok = true;
  }
  flushCmd();

  return subcommands
    .map((tokens) => {
      let idx = 0;
      if (tokens[idx]?.toLowerCase() === 'env') idx++;
      while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx]!)) idx++;
      return tokens.slice(idx);
    })
    .filter((t) => t.length > 0);
}

const MVN_VALUE_FLAGS_CFG = new Set([
  '-P', '-pl', '-f', '-s', '-gs', '-t', '-l', '-rf', '-T',
  '--file', '--settings', '--global-settings', '--projects',
  '--activate-profiles', '--toolchains', '--log-file', '--resume-from', '--threads'
]);

const GRADLE_VALUE_FLAGS_CFG = new Set([
  '-p', '-b', '-I', '-c', '-g', '-x', '-P', '-D',
  '--project-dir', '--build-file', '--init-script',
  '--settings-file', '--gradle-user-home', '--exclude-task', '--tests',
  '--project-prop', '--system-prop', '--include-build',
  '--console', '--warning-mode', '--max-workers', '--priority'
]);

export function inspectConfiguredJvmCommand(command: string): ConfiguredJvmCommandInspection {
  const result: ConfiguredJvmCommandInspection = {
    isMavenTest: false,
    mavenQuiet: false,
    isGradleTest: false,
    hasRootGradleTest: false,
    gradleQuiet: false,
    gradleExcludedTest: false,
    gradleDryRun: false
  };

  for (const tokens of parseShellSubcommands(command)) {
    const exeBase = path.posix.basename((tokens[0] ?? '').replace(/\\/g, '/')).toLowerCase();

    if (/^(?:mvn(?:\.(?:cmd|bat|exe))?|mvnw(?:\.(?:cmd|bat))?)$/.test(exeBase)) {
      let hasGoal = false;
      let hasQuiet = false;
      for (let i = 1; i < tokens.length; i++) {
        const tok = tokens[i]!;
        if (tok === '-q' || tok === '--quiet') {
          hasQuiet = true;
          continue;
        }
        if (MVN_VALUE_FLAGS_CFG.has(tok)) {
          i++;
          continue;
        }
        if (tok.startsWith('-')) continue;
        if (/^(?:test|verify|package|integration-test|surefire:test|failsafe:integration-test)$/i.test(tok)) {
          hasGoal = true;
        }
      }
      if (hasGoal) {
        result.isMavenTest = true;
        if (hasQuiet) result.mavenQuiet = true;
      }
      continue;
    }

    if (/^(?:gradle(?:\.(?:bat|cmd|exe))?|gradlew(?:\.(?:bat|cmd))?)$/.test(exeBase)) {
      let hasTask = false;
      let hasRootTask = false;
      let hasQuiet = false;
      let hasCustomProjectDir = false;
      let excludedTest = false;
      let dryRun = false;
      for (let i = 1; i < tokens.length; i++) {
        const tok = tokens[i]!;
        if (tok === '-q' || tok === '--quiet' || /^-Dorg\.gradle\.logging\.level=quiet$/i.test(tok)) {
          hasQuiet = true;
          continue;
        }
        if (tok === '-m' || tok === '--dry-run') {
          dryRun = true;
          continue;
        }
        if (tok === '-p' || tok === '--project-dir' || tok === '-b' || tok === '--build-file') {
          hasCustomProjectDir = true;
          i++;
          continue;
        }
        if (/^--(?:project-dir|build-file)=/i.test(tok)) {
          hasCustomProjectDir = true;
          continue;
        }
        if (tok === '-x' || tok === '--exclude-task') {
          const excluded = tokens[i + 1] ?? '';
          if (
            /^(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:tests?|check|build)$/i.test(excluded) ||
            /^(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:[a-z][A-Za-z0-9_]*Tests?|tests?[A-Z][A-Za-z0-9_]*)$/.test(
              excluded
            )
          ) {
            excludedTest = true;
          }
          i++;
          continue;
        }
        if (
          /^--exclude-task=(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:tests?|check|build)$/i.test(tok) ||
          /^--exclude-task=(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:[a-z][A-Za-z0-9_]*Tests?|tests?[A-Z][A-Za-z0-9_]*)$/.test(
            tok
          )
        ) {
          excludedTest = true;
          continue;
        }
        if (tok === '-D' || tok === '--system-prop') {
          const prop = tokens[i + 1] ?? '';
          if (/^org\.gradle\.logging\.level=quiet$/i.test(prop)) hasQuiet = true;
          i++;
          continue;
        }
        if (GRADLE_VALUE_FLAGS_CFG.has(tok)) {
          i++;
          continue;
        }
        if (tok.startsWith('-')) continue;
        if (
          /^(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:tests?|check|build)$/i.test(tok) ||
          /^(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:[a-z][A-Za-z0-9_]*Tests?|tests?[A-Z][A-Za-z0-9_]*)$/.test(tok)
        ) {
          hasTask = true;
          if (/^:?(?:tests?|check|build)$/i.test(tok)) hasRootTask = true;
        }
      }
      if (hasTask) {
        result.isGradleTest = true;
        if (hasRootTask && !hasCustomProjectDir) result.hasRootGradleTest = true;
        if (hasQuiet) result.gradleQuiet = true;
        if (excludedTest) result.gradleExcludedTest = true;
        if (dryRun) result.gradleDryRun = true;
      }
    }
  }

  return result;
}
