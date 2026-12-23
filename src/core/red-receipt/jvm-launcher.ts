import fs from 'node:fs';
import path from 'node:path';
import { resolveGitProjectContext } from '../git-commits.js';
import { resolveSystemExecutableOutsideRepo } from './driver-specializers.js';
import { isContainedInRoot } from './test-discovery.js';

/**
 * High-risk JVM / build-tool environment variables that could inject arbitrary
 * `-javaagent:` hooks, classpath overrides, or untrusted Maven/Gradle options.
 * Always stripped before launching Maven or Gradle with `shell: false`.
 */
export const JVM_SANITIZED_ENV_STRIP_KEYS: readonly string[] = [
  'CLASSPATH',
  'JAVA_TOOL_OPTIONS',
  '_JAVA_OPTIONS',
  'JDK_JAVA_OPTIONS',
  'IBM_JAVA_OPTIONS',
  'OPENJ9_JAVA_OPTIONS',
  'JAVA_OPTS',
  'JAVACMD',
  'MAVEN_OPTS',
  'MAVEN_DEBUG_OPTS',
  'MAVEN_PROJECTBASEDIR',
  'GRADLE_OPTS',
  'MAVEN_ARGS',
  'M2_HOME',
  'MAVEN_HOME',
  'GRADLE_HOME'
];

const JVM_STRIP_KEYS_LOWER = new Set(JVM_SANITIZED_ENV_STRIP_KEYS.map((k) => k.toLowerCase()));

export interface ResolvedJvmLauncher {
  exe: string;
  prefixArgs: string[];
  homeDir: string;
  viaJavaLauncher: boolean;
}

/**
 * Returns a full sanitized copy of `baseEnv` with all high-risk JVM / Maven / Gradle
 * option & home override variables removed (case-insensitive on Windows).
 */
export function buildSanitizedJvmEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v === undefined) continue;
    if (JVM_STRIP_KEYS_LOWER.has(k.toLowerCase())) continue;
    cleaned[k] = v;
  }
  cleaned.MAVEN_SKIP_RC = 'true';
  cleaned.LC_ALL = 'C';
  cleaned.LANG = 'en_US.UTF-8';
  return cleaned;
}

/**
 * Returns an env overlay object explicitly setting every high-risk JVM variable
 * (and any case-variant currently in `baseEnv`) to `undefined` for callers that
 * merge overlays on top of `process.env`, while disabling `~/.mavenrc` and forcing English locale.
 */
export function buildJvmEnvStripOverlay(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const overlay: NodeJS.ProcessEnv = {
    MAVEN_SKIP_RC: 'true',
    LC_ALL: 'C',
    LANG: 'en_US.UTF-8'
  };
  for (const key of JVM_SANITIZED_ENV_STRIP_KEYS) {
    overlay[key] = undefined;
  }
  for (const key of Object.keys(baseEnv)) {
    if (JVM_STRIP_KEYS_LOWER.has(key.toLowerCase())) {
      overlay[key] = undefined;
    }
  }
  return overlay;
}

function getRepoBoundaries(projectRoot: string): { rootReal: string; boundaryRoot: string } {
  let rootReal = path.resolve(projectRoot);
  try {
    rootReal = fs.realpathSync.native(rootReal);
  } catch {
    // Keep resolved path
  }
  let boundaryRoot = rootReal;
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (gitCtx.isGit) {
    try {
      const repoReal = fs.realpathSync.native(path.resolve(gitCtx.repoRoot));
      if (isContainedInRoot(rootReal, repoReal)) boundaryRoot = repoReal;
    } catch {
      // Keep rootReal boundary
    }
  }
  return { rootReal, boundaryRoot };
}

function isOutsideRepoBoundaries(
  candidateReal: string,
  boundaries: { rootReal: string; boundaryRoot: string }
): boolean {
  return (
    !isContainedInRoot(candidateReal, boundaries.rootReal) &&
    !isContainedInRoot(candidateReal, boundaries.boundaryRoot)
  );
}

function verifyRegularFileInInstallRoot(
  filePath: string,
  installRootReal: string,
  boundaries: { rootReal: string; boundaryRoot: string }
): string | null {
  try {
    const lst = fs.lstatSync(filePath);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    const real = fs.realpathSync.native(filePath);
    if (!isContainedInRoot(real, installRootReal)) return null;
    if (!isOutsideRepoBoundaries(real, boundaries)) return null;
    return real;
  } catch {
    return null;
  }
}

function verifyDirInInstallRoot(
  dirPath: string,
  installRootReal: string,
  boundaries: { rootReal: string; boundaryRoot: string }
): string | null {
  try {
    const lst = fs.lstatSync(dirPath);
    if (lst.isSymbolicLink() || !lst.isDirectory()) return null;
    const real = fs.realpathSync.native(dirPath);
    if (!isContainedInRoot(real, installRootReal)) return null;
    if (!isOutsideRepoBoundaries(real, boundaries)) return null;
    return real;
  } catch {
    return null;
  }
}

function verifyRealExecutableOutsideRepo(
  exePath: string,
  boundaries: { rootReal: string; boundaryRoot: string }
): string | null {
  try {
    if (!path.isAbsolute(exePath)) return null;
    const st = fs.statSync(exePath);
    if (!st.isFile()) return null;
    const real = fs.realpathSync.native(exePath);
    if (!isOutsideRepoBoundaries(real, boundaries)) return null;
    return real;
  } catch {
    return null;
  }
}

/**
 * Constructs a `shell: false` direct `java.exe` invocation of Maven's
 * `org.codehaus.plexus.classworlds.launcher.Launcher` from a verified out-of-repo
 * Maven installation root (never executes `mvn.cmd`, never reads `.mvn/jvm.config`).
 */
export function resolveWindowsMavenLauncher(
  installRoot: string,
  javaExe: string,
  projectRoot: string
): ResolvedJvmLauncher | null {
  if (!installRoot || !path.isAbsolute(installRoot)) return null;
  const boundaries = getRepoBoundaries(projectRoot);
  const realJava = verifyRealExecutableOutsideRepo(javaExe, boundaries);
  if (!realJava) return null;

  let installRootReal: string;
  try {
    const lst = fs.lstatSync(installRoot);
    if (!lst.isDirectory()) return null;
    installRootReal = fs.realpathSync.native(installRoot);
    if (!isOutsideRepoBoundaries(installRootReal, boundaries)) return null;
  } catch {
    return null;
  }

  const bootDir = verifyDirInInstallRoot(
    path.join(installRootReal, 'boot'),
    installRootReal,
    boundaries
  );
  if (!bootDir) return null;

  let bootEntries: fs.Dirent[];
  try {
    bootEntries = fs.readdirSync(bootDir, { withFileTypes: true });
  } catch {
    return null;
  }

  const classworldsJars: string[] = [];
  for (const entry of bootEntries) {
    if (!/^plexus-classworlds-[A-Za-z0-9._-]+\.jar$/i.test(entry.name)) continue;
    if (entry.isSymbolicLink() || !entry.isFile()) return null; // Fail-closed on symlink jar
    const verified = verifyRegularFileInInstallRoot(
      path.join(bootDir, entry.name),
      installRootReal,
      boundaries
    );
    if (!verified) return null;
    classworldsJars.push(verified);
  }
  if (classworldsJars.length !== 1) return null;

  const m2Conf = verifyRegularFileInInstallRoot(
    path.join(installRootReal, 'bin', 'm2.conf'),
    installRootReal,
    boundaries
  );
  if (!m2Conf) return null;

  return {
    exe: realJava,
    prefixArgs: [
      '-Duser.language=en',
      '-Duser.country=US',
      '-classpath',
      classworldsJars[0]!,
      `-Dclassworlds.conf=${m2Conf}`,
      `-Dmaven.home=${installRootReal}`,
      `-Dmaven.multiModuleProjectDirectory=${boundaries.rootReal}`,
      'org.codehaus.plexus.classworlds.launcher.Launcher'
    ],
    homeDir: installRootReal,
    viaJavaLauncher: true
  };
}

/**
 * Constructs a `shell: false` direct `java.exe` invocation of Gradle's
 * `org.gradle.launcher.GradleMain` from a verified out-of-repo Gradle installation root
 * (never executes `gradle.bat` or repo-local `./gradlew`).
 */
export function resolveWindowsGradleLauncher(
  installRoot: string,
  javaExe: string,
  projectRoot: string
): ResolvedJvmLauncher | null {
  if (!installRoot || !path.isAbsolute(installRoot)) return null;
  const boundaries = getRepoBoundaries(projectRoot);
  const realJava = verifyRealExecutableOutsideRepo(javaExe, boundaries);
  if (!realJava) return null;

  let installRootReal: string;
  try {
    const lst = fs.lstatSync(installRoot);
    if (!lst.isDirectory()) return null;
    installRootReal = fs.realpathSync.native(installRoot);
    if (!isOutsideRepoBoundaries(installRootReal, boundaries)) return null;
  } catch {
    return null;
  }

  const libDir = verifyDirInInstallRoot(
    path.join(installRootReal, 'lib'),
    installRootReal,
    boundaries
  );
  if (!libDir) return null;

  let libEntries: fs.Dirent[];
  try {
    libEntries = fs.readdirSync(libDir, { withFileTypes: true });
  } catch {
    return null;
  }

  const gradleGradleCliMainJars: string[] = [];
  const gradleCliMainJars: string[] = [];
  const launcherJars: string[] = [];
  for (const entry of libEntries) {
    const isGradleGradleCliMain = /^gradle-gradle-cli-main-[A-Za-z0-9._-]+\.jar$/i.test(entry.name);
    const isGradleCliMain = /^gradle-cli-main-[A-Za-z0-9._-]+\.jar$/i.test(entry.name);
    const isLegacyLauncher = /^gradle-launcher-[A-Za-z0-9._-]+\.jar$/i.test(entry.name);
    if (!isGradleGradleCliMain && !isGradleCliMain && !isLegacyLauncher) continue;
    if (entry.isSymbolicLink() || !entry.isFile()) return null; // Fail-closed on symlink jar
    const verified = verifyRegularFileInInstallRoot(
      path.join(libDir, entry.name),
      installRootReal,
      boundaries
    );
    if (!verified) return null;
    if (isGradleGradleCliMain) gradleGradleCliMainJars.push(verified);
    else if (isGradleCliMain) gradleCliMainJars.push(verified);
    else launcherJars.push(verified);
  }

  // Gradle 8.14+ / 9.x modularized CLI entrypoint (`-jar` avoids empty/ambient CLASSPATH issues)
  if (gradleGradleCliMainJars.length > 0) {
    if (gradleGradleCliMainJars.length !== 1) return null;
    return {
      exe: realJava,
      prefixArgs: [
        '-Duser.language=en',
        '-Duser.country=US',
        '-Dorg.gradle.appname=gradle',
        '-jar',
        gradleGradleCliMainJars[0]!
      ],
      homeDir: installRootReal,
      viaJavaLauncher: true
    };
  }
  if (gradleCliMainJars.length > 0) {
    if (gradleCliMainJars.length !== 1) return null;
    return {
      exe: realJava,
      prefixArgs: [
        '-Duser.language=en',
        '-Duser.country=US',
        '-Dorg.gradle.appname=gradle',
        '-jar',
        gradleCliMainJars[0]!
      ],
      homeDir: installRootReal,
      viaJavaLauncher: true
    };
  }

  // Legacy Gradle <= 8.13 launcher JAR (`-classpath <jar> org.gradle.launcher.GradleMain`)
  if (launcherJars.length !== 1) return null;

  return {
    exe: realJava,
    prefixArgs: [
      '-Duser.language=en',
      '-Duser.country=US',
      '-Dorg.gradle.appname=gradle',
      '-classpath',
      launcherJars[0]!,
      'org.gradle.launcher.GradleMain'
    ],
    homeDir: installRootReal,
    viaJavaLauncher: true
  };
}

/**
 * Resolves system Maven (`mvn`) or Gradle (`gradle`) strictly outside `projectRoot`:
 * - Never trusts `$M2_HOME` / `$MAVEN_HOME` / `$GRADLE_HOME` environment overrides.
 * - Never resolves repo-local wrappers (`./mvnw`, `./gradlew`).
 * - On POSIX, resolves the executable directly outside the repository.
 * - On Windows, resolves the installation root from `PATH` (`mvn.cmd` / `gradle.bat`)
 *   and launches the verified launcher JAR directly via system `java.exe` (`shell: false`).
 */
export function resolveSystemJvmToolOutsideRepo(
  tool: 'mvn' | 'gradle',
  projectRoot: string
): ResolvedJvmLauncher | null {
  const boundaries = getRepoBoundaries(projectRoot);
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);

  // Prefer direct native executable outside repo first (standard on POSIX; also supports native
  // `.exe` binaries on Windows without invoking cmd.exe).
  const directExe = resolveSystemExecutableOutsideRepo(tool, projectRoot);
  if (directExe) {
    try {
      const realExe = fs.realpathSync.native(directExe);
      if (
        !(process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(realExe)) &&
        isOutsideRepoBoundaries(realExe, boundaries)
      ) {
        return {
          exe: realExe,
          prefixArgs: [],
          homeDir: path.dirname(path.dirname(realExe)),
          viaJavaLauncher: false
        };
      }
    } catch {
      // Fall through to Windows launcher resolution if applicable
    }
  }

  if (process.platform !== 'win32') {
    return null;
  }

  const javaExe = resolveSystemExecutableOutsideRepo('java', projectRoot);
  if (!javaExe) return null;

  const cmdCandidates = tool === 'mvn' ? ['mvn.cmd', 'mvn.bat'] : ['gradle.bat', 'gradle.cmd'];
  for (const rawDir of dirs) {
    const dir = rawDir.replace(/^"+|"+$/g, '').trim();
    if (!dir || dir === '.' || !path.isAbsolute(dir)) continue;
    let dirReal: string;
    try {
      dirReal = fs.realpathSync.native(dir);
    } catch {
      continue;
    }
    if (!isOutsideRepoBoundaries(dirReal, boundaries)) continue;

    for (const cmdName of cmdCandidates) {
      const cand = path.join(dirReal, cmdName);
      try {
        const st = fs.statSync(cand);
        if (!st.isFile()) continue;
        const realCmd = fs.realpathSync.native(cand);
        if (!isOutsideRepoBoundaries(realCmd, boundaries)) continue;
        const installRoot = path.dirname(path.dirname(realCmd));
        const resolved =
          tool === 'mvn'
            ? resolveWindowsMavenLauncher(installRoot, javaExe, projectRoot)
            : resolveWindowsGradleLauncher(installRoot, javaExe, projectRoot);
        if (resolved) return resolved;
      } catch {
        // Continue scanning PATH
      }
    }
  }

  return null;
}
