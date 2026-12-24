import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runUpdateCommand } from '../src/commands/update.js';
import { renderLanguageProtocol } from '../src/core/protocol.js';
import { countAssertionsInTestContent } from '../src/core/red-receipt/assertion-scan.js';
import { extractTestBlocks } from '../src/core/red-receipt/block-extract.js';
import { verifyRedReceiptAtGreen } from '../src/core/red-receipt/conservation.js';
import { sha256 } from '../src/core/red-receipt/fingerprint.js';
import { extractImportMetadata } from '../src/core/red-receipt/import-lexer.js';
import { classifyRedOutput } from '../src/core/red-receipt/output-classifier.js';
import { computeOutsideSkeleton } from '../src/core/red-receipt/skeleton-guard.js';
import { collectActiveGuardrailSummaries } from '../src/core/spec-guardrails.js';
import { readStdinBounded } from '../src/core/spec-split/validator.js';

const repoRoot = path.resolve(process.cwd());
const tmpDirs: string[] = [];

function makeTmpRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    try {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.12.3 engineering hygiene, non-busy stdin, default-English thinking & honest boundaries', () => {
  it('[S1] backs off cleanly on EAGAIN in readStdinBounded and fails closed on timeout without busy-spinning', () => {
    const delays: number[] = [];
    let attempts = 0;
    const okBuf = readStdinBounded(1024, {
      timeoutMs: 500,
      sleepMs: (ms) => delays.push(ms),
      readChunk: (target) => {
        attempts++;
        if (attempts <= 3) {
          const err = new Error('Resource temporarily unavailable') as NodeJS.ErrnoException;
          err.code = 'EAGAIN';
          throw err;
        }
        if (attempts === 4) {
          return target.write('{"ok":true}');
        }
        return 0;
      }
    });
    expect(okBuf.toString('utf8')).toBe('{"ok":true}');
    expect(delays.length).toBe(3);
    expect(delays.every((d) => d > 0)).toBe(true);

    // Timeout fail-closed: perpetual EAGAIN MUST abort deterministically with INVALID_SPLIT_PLAN
    let now = 0;
    const timeoutDelays: number[] = [];
    expect(() =>
      readStdinBounded(1024, {
        timeoutMs: 50,
        nowMs: () => now,
        sleepMs: (ms) => {
          timeoutDelays.push(ms);
          now += ms;
        },
        readChunk: () => {
          const err = new Error('EAGAIN') as NodeJS.ErrnoException;
          err.code = 'EAGAIN';
          throw err;
        }
      })
    ).toThrow(/INVALID_SPLIT_PLAN|timed out/i);
    expect(timeoutDelays.length).toBeGreaterThan(0);
    expect(timeoutDelays.length).toBeLessThan(20);
  });

  it('[S2] keeps internal thinking/reasoning in English by default while localizing all user-facing outputs', () => {
    const zh = renderLanguageProtocol('zh-CN');
    expect(zh).toMatch(/English by default/i);
    expect(zh).toMatch(/unless the user explicitly/i);
    expect(zh).toContain('Simplified Chinese (简体中文)');

    const auto = renderLanguageProtocol('auto');
    expect(auto).toMatch(/English by default/i);
    expect(auto).toMatch(/unless the user explicitly/i);
  });

  it('[S3] documents honest engineering boundaries across README.md, README_en.md, and SECURITY.md', () => {
    const readmeZh = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const readmeEn = fs.readFileSync(path.join(repoRoot, 'README_en.md'), 'utf8');
    const securityMd = fs.readFileSync(path.join(repoRoot, 'SECURITY.md'), 'utf8');

    expect(readmeZh).toContain('设计边界与适用范围');
    expect(readmeZh).toMatch(/AST|控制流/);
    expect(readmeZh).toContain('manual-cmd');
    expect(readmeZh).toContain('Husky');

    expect(readmeEn).toContain('Design Boundaries & Scope');
    expect(readmeEn).toMatch(/AST|control-flow/i);
    expect(readmeEn).toContain('manual-cmd');
    expect(readmeEn).toContain('Husky');

    expect(securityMd).toMatch(/Scope & Non-Goals|Boundaries/i);
    expect(securityMd).toMatch(/AST|control-flow/i);
  });

  it('[S4] configures test:heavy/test:all scripts, runs both on Node 24 Actions v5 in CI/Release, and avoids stale spec-governance release prose', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['test:heavy']).toContain('v0105-legacy-syntax-longevity.test.ts');
    expect(pkg.scripts['test:heavy']).toContain('v0120-post-compaction-eval.test.ts');
    expect(pkg.scripts['test:all']).toBeTruthy();
    expect(pkg.scripts['test']).toContain('--exclude tests/v0105-legacy-syntax-longevity.test.ts');
    expect(pkg.scripts['test']).toContain('--exclude tests/v0120-post-compaction-eval.test.ts');

    const ciYml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci.yml'), 'utf8');
    const releaseYml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    for (const wf of [ciYml, releaseYml]) {
      expect(wf).toContain('actions/checkout@v5');
      expect(wf).toContain('actions/setup-node@v5');
      expect(wf).toContain('actions/cache@v5');
      expect(wf).not.toMatch(/actions\/(?:checkout|setup-node|cache)@v4\b/);
      expect(wf).toContain('npm run test:heavy');
    }
  });

  it('[S5] closes v96 micro-hardening: inline dotted SyntaxError, hidden/symlink guardrail summaries, and non-dry-run update configWarnings', () => {
    // 1. Inline dotted SyntaxError inside FAIL / AssertionError lines must NOT bypass RED syntax rejection
    const inlineDotted = classifyRedOutput(
      'AssertionError: builtins.SyntaxError: unexpected EOF while parsing\n',
      1
    );
    expect(inlineDotted.quality).toBe('invalid');
    const failDotted = classifyRedOutput(
      'FAIL xml.etree.ElementTree.ParseError: mismatched tag\n',
      1
    );
    expect(failDotted.quality).toBe('invalid');

    // 2. collectActiveGuardrailSummaries skips .hidden directories and symlinked specrule/specs
    const dir = makeTmpRepo('sr-v0123-s5-');
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', '.hidden'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'realcap'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ntools:\n  - claude\nworkflow:\n  riskGlobs:\n    strict:\n      - "src/a.ts"\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', '.hidden', 'spec.md'),
      '# Hidden\n<!-- specrule-forbid: /secretLeak\\(/ | hidden decoy -->\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'realcap', 'spec.md'),
      '# Real\n<!-- specrule-forbid: /eval\\(/ | no eval -->\n## Requirements\n### Requirement: R\n#### Scenario [S1]: ok\n- **WHEN** x\n- **THEN** y.\n',
      'utf8'
    );
    const summaries = collectActiveGuardrailSummaries(dir);
    expect(summaries.some((s) => s.capability === '.hidden')).toBe(false);
    expect(summaries.some((s) => s.capability === 'realcap')).toBe(true);

    // 3. Non-dry-run text `specrule update` surfaces deprecated riskGlobs configWarnings
    const warns: string[] = [];
    const origWarn = console.warn;
    const origLog = console.log;
    console.warn = (...a: unknown[]) => warns.push(a.map(String).join(' '));
    console.log = () => {};
    try {
      runUpdateCommand({ cwd: dir });
    } finally {
      console.warn = origWarn;
      console.log = origLog;
    }
    expect(warns.some((w) => w.includes('riskGlobs'))).toBe(true);
  });

  it('[S1] [S5] guards NaN timeoutMs in readStdinBounded and prevents lowercase fail bypass & quoted SyntaxError false positives', () => {
    let now = 0;
    const delays: number[] = [];
    expect(() =>
      readStdinBounded(1024, {
        timeoutMs: Number.NaN,
        nowMs: () => now,
        sleepMs: (ms) => {
          delays.push(ms);
          now += 20_000;
        },
        readChunk: () => {
          const err = new Error('EAGAIN') as NodeJS.ErrnoException;
          err.code = 'EAGAIN';
          throw err;
        }
      })
    ).toThrow(/INVALID_SPLIT_PLAN|timed out/i);
    expect(delays.length).toBeGreaterThan(0);
    expect(delays.every((d) => Number.isFinite(d) && d > 0)).toBe(true);

    // Lowercase `fail builtins.SyntaxError` must be rejected as invalid
    expect(classifyRedOutput('fail builtins.SyntaxError\n', 1).quality).toBe('invalid');
    // Quoted "SyntaxError: bad" inside test title or AssertionError expected string must stay strong!
    const quotedFail = classifyRedOutput(
      'FAIL tests/a.test.ts > formats "SyntaxError: bad"\nAssertionError: expected "SyntaxError: x" to be "y"\n',
      1
    );
    expect(quotedFail.quality).toBe('strong');
  });

  it('[S5] allows TypeScript typed declarations in post-RED appended tests while blocking real protected property/subscript mutations', () => {
    const dir = makeTmpRepo('sr-v0123-conservation-ts-');
    fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'chg-ts'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\ntools:\n  - claude\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const val = 2;\n', 'utf8');

    const redTestContent = [
      "import { describe, expect, it } from 'vitest';",
      "import { OBJ } from '../src/state.js';",
      "describe('suite', () => {",
      "  it('[S1] base', () => {",
      "    const xs: number[] = [];",
      "    const e = new Error('x') as NodeJS.ErrnoException;",
      "    expect(OBJ.val + xs.length).toBeGreaterThanOrEqual(0);",
      "    expect(e.message).toBe('x');",
      '  });',
      '});'
    ].join('\n');

    const testRel = 'tests/sample.test.ts';
    const blocks = extractTestBlocks(redTestContent, { filePath: testRel });
    const importMeta = extractImportMetadata(redTestContent);
    const redIds = new Set(blocks.map((b) => b.id));
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'chg-ts', '.red-receipt.json'),
      JSON.stringify({
        version: 1,
        changeId: 'chg-ts',
        recordedAt: new Date().toISOString(),
        command: 'npx vitest run tests/sample.test.ts',
        exitCode: 1,
        quality: 'strong',
        classificationReason: 'ok',
        prodFingerprintAtRed: 'old-prod-fp',
        failedCount: 1,
        outputTail: 'FAIL',
        testFiles: [
          {
            relPath: testRel,
            sha256: sha256(redTestContent),
            assertionCount: countAssertionsInTestContent(redTestContent, { filePath: testRel }),
            blocks,
            importStatements: importMeta.importStatements,
            importedIdentifiers: importMeta.importedIdentifiers,
            outsideSkeleton: computeOutsideSkeleton(redTestContent, redIds)
          }
        ]
      }),
      'utf8'
    );

    const writeAppended = (extraBlock: string) => {
      const updated = redTestContent.replace(/\n\}\);$/, `\n${extraBlock}\n});`);
      fs.writeFileSync(path.join(dir, 'tests', 'sample.test.ts'), updated, 'utf8');
      return verifyRedReceiptAtGreen(dir, 'chg-ts');
    };

    // Benign TypeScript type annotations (`number[] = []`, `NodeJS.ErrnoException = ...`, `OBJ['val'] = ...`)
    // and same-named strictly local variables (`const e = new Error('y'); e.code = 'EAGAIN'`) MUST pass
    const okCheck = writeAppended(
      "  it('[S2] typed annotations and local vars', () => { const ys: number[] = []; const e = new Error('y') as NodeJS.ErrnoException; e.code = 'EAGAIN'; const err: NodeJS.ErrnoException = e; const picked: OBJ['val'] = 1; expect(ys.length + picked).toBe(1); expect(err.code).toBe('EAGAIN'); });"
    );
    expect(okCheck.valid).toBe(true);

    // Ambient global mutations (`process.env.X = ...`, `Date.now = ...`) MUST remain blocked even if unimported!
    const envMut = writeAppended(
      "  it('[S2] env', () => { process.env.SR_TEST = '1'; expect(process.env.SR_TEST).toBe('1'); });"
    );
    expect(envMut.valid).toBe(false);
    expect(envMut.reason).toContain('mutates protected symbol "process"');

    const dateMut = writeAppended(
      "  it('[S2] date', () => { Date.now = () => 0; expect(Date.now()).toBe(0); });"
    );
    expect(dateMut.valid).toBe(false);
    expect(dateMut.reason).toContain('mutates protected symbol "Date"');

    // Real mutations (ternary, object literal, subscript, parenthesized RHS inside typed decl) MUST stay blocked!
    const ternaryMut = writeAppended(
      "  it('[S2] ternary', () => { const z = true ? 0 : OBJ.val = 1; expect(z).toBe(0); });"
    );
    expect(ternaryMut.valid).toBe(false);
    expect(ternaryMut.reason).toContain('mutates protected symbol "OBJ"');

    const objLitMut = writeAppended(
      "  it('[S2] objlit', () => { const z = { k: OBJ.val = 2 }; expect(z.k).toBe(2); });"
    );
    expect(objLitMut.valid).toBe(false);
    expect(objLitMut.reason).toContain('mutates protected symbol "OBJ"');

    const subMut = writeAppended(
      "  it('[S2] sub', () => { OBJ[0] = 3; expect(OBJ[0]).toBe(3); });"
    );
    expect(subMut.valid).toBe(false);
    expect(subMut.reason).toContain('mutates protected symbol "OBJ"');

    const nestedMut = writeAppended(
      "  it('[S2] nested', () => { const a: OBJ.val = (OBJ.val = 4); expect(a).toBe(4); });"
    );
    expect(nestedMut.valid).toBe(false);
    expect(nestedMut.reason).toContain('mutates protected symbol "OBJ"');
  });
});
