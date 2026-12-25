import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { McpToolExecutor } from '../src/core/mcp/executor.js';
import { probeReferencesProdCode } from '../src/core/probe-runner/import-guard.js';
import {
  extractTestBlocks,
  verifyRedReceiptAtGreen
} from '../src/core/red-receipt.js';
import { computeOutsideSkeleton } from '../src/core/red-receipt/skeleton-guard.js';
import type { RedReceipt } from '../src/core/red-receipt/types.js';

const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function makeFakeRedReceipt(
  repo: string,
  relTestPath: string,
  redContent: string,
  prodBefore: string
): RedReceipt {
  const blocks = extractTestBlocks(redContent, { filePath: relTestPath });
  const redBlockIds = new Set(blocks.map((b) => b.id));
  const outsideSkeleton = computeOutsideSkeleton(redContent, redBlockIds);
  const receipt: RedReceipt = {
    version: 1,
    changeId: 'c0-test',
    recordedAt: new Date().toISOString(),
    command: 'npx vitest run',
    exitCode: 1,
    quality: 'strong',
    classificationReason: 'test',
    prodFingerprintAtRed: prodBefore,
    failedCount: blocks.length,
    outputTail: '',
    testFiles: [
      {
        relPath: relTestPath,
        sha256: 'deadbeef',
        assertionCount: 1,
        blocks,
        importStatements: ["import { describe, expect, it } from 'vitest'"],
        importedIdentifiers: ['describe', 'expect', 'it'],
        outsideSkeleton
      }
    ]
  };
  const changeDir = path.join(repo, 'specrule', 'changes', 'c0-test');
  fs.mkdirSync(changeDir, { recursive: true });
  fs.writeFileSync(path.join(changeDir, '.red-receipt.json'), JSON.stringify(receipt), 'utf8');
  return receipt;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.13.0 Wave 0 conservation precision, black-box CLI probe recognition & MCP symlink parity', () => {
  it('[S1] allows JS/TS array destructuring (`const [a, b] = ...`) in added tests while still blocking shared outer subscript mutation', () => {
    const repo = makeTmpDir('sr-c0-s1-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'mod.ts'), 'export const v = 1;\n', 'utf8');
    const relTest = 'tests/sample.test.ts';
    const redTest = [
      "import { describe, expect, it } from 'vitest';",
      'const SHARED = [1, 2];',
      "describe('suite', () => {",
      "  it('[S1] baseline', () => {",
      '    expect(SHARED[0]).toBe(1);',
      '  });',
      '});',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(repo, relTest), redTest, 'utf8');
    makeFakeRedReceipt(repo, relTest, redTest, 'old-prod-fp');
    // Simulate production code change
    fs.writeFileSync(path.join(repo, 'src', 'mod.ts'), 'export const v = 2;\n', 'utf8');

    // Positive: appended test using `const [a, b] = ...` and `let [x, y] = ...` MUST pass conservation
    const benignGreen = [
      "import { describe, expect, it } from 'vitest';",
      'const SHARED = [1, 2];',
      "describe('suite', () => {",
      "  it('[S1] baseline', () => {",
      '    expect(SHARED[0]).toBe(1);',
      '  });',
      "  it('[S1] added destructuring', () => {",
      '    const [a, b] = [10, 20];',
      '    let [x, y] = [a + 1, b + 1];',
      '    expect(x + y).toBe(32);',
      '  });',
      '});',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(repo, relTest), benignGreen, 'utf8');
    const okRes = verifyRedReceiptAtGreen(repo, 'c0-test');
    expect(okRes.valid, okRes.reason).toBe(true);

    // Negative: appended test mutating `SHARED[0] = 99` MUST STILL BE BLOCKED
    const evilGreen = [
      "import { describe, expect, it } from 'vitest';",
      'const SHARED = [1, 2];',
      "describe('suite', () => {",
      "  it('[S1] baseline', () => {",
      '    expect(SHARED[0]).toBe(1);',
      '  });',
      "  it('[S1] evil mutation', () => {",
      '    SHARED[0] = 99;',
      '    expect(SHARED[0]).toBe(99);',
      '  });',
      '});',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(repo, relTest), evilGreen, 'utf8');
    const badRes = verifyRedReceiptAtGreen(repo, 'c0-test');
    expect(badRes.valid).toBe(false);
    expect(badRes.reason).toContain('SHARED');
  });

  it('[S2] allows local `for (let i = 0; ...)` and top-level block `let` despite regex `/i` flags while blocking outer reassignment and nested-block shadowing escapes', () => {
    const repo = makeTmpDir('sr-c0-s2-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'mod.ts'), 'export const v = 2;\n', 'utf8');
    const relTest = 'tests/loop.test.ts';
    const redTest = [
      "import { describe, expect, it } from 'vitest';",
      'let sharedCounter = 0;',
      'const HEADER_RE = /Content-Length:\\s*(\\d+)/i;',
      "describe('suite', () => {",
      "  it('[S2] baseline', () => {",
      "    expect(HEADER_RE.test('Content-Length: 5')).toBe(true);",
      '    expect(sharedCounter).toBe(0);',
      '  });',
      '});',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(repo, relTest), redTest, 'utf8');
    makeFakeRedReceipt(repo, relTest, redTest, 'old-prod-fp');

    // Positive: `for (let i = 0; ...; i++)` + top-level local `let localCount = 0; localCount++`
    const benignLoop = [
      "import { describe, expect, it } from 'vitest';",
      'let sharedCounter = 0;',
      'const HEADER_RE = /Content-Length:\\s*(\\d+)/i;',
      "describe('suite', () => {",
      "  it('[S2] baseline', () => {",
      "    expect(HEADER_RE.test('Content-Length: 5')).toBe(true);",
      '    expect(sharedCounter).toBe(0);',
      '  });',
      "  it('[S2] added local loop', () => {",
      '    let sum = 0;',
      '    for (let i = 0; i < 3; i++) {',
      '      sum += i;',
      '    }',
      '    expect(sum).toBe(3);',
      '  });',
      '});',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(repo, relTest), benignLoop, 'utf8');
    const okLoop = verifyRedReceiptAtGreen(repo, 'c0-test');
    expect(okLoop.valid, okLoop.reason).toBe(true);

    // Negative 1: bare outer mutation `sharedCounter++` MUST STILL BE BLOCKED
    const evilDirect = [
      "import { describe, expect, it } from 'vitest';",
      'let sharedCounter = 0;',
      'const HEADER_RE = /Content-Length:\\s*(\\d+)/i;',
      "describe('suite', () => {",
      "  it('[S2] baseline', () => {",
      "    expect(HEADER_RE.test('Content-Length: 5')).toBe(true);",
      '    expect(sharedCounter).toBe(0);',
      '  });',
      "  it('[S2] evil direct', () => {",
      '    sharedCounter++;',
      '    expect(sharedCounter).toBe(1);',
      '  });',
      '});',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(repo, relTest), evilDirect, 'utf8');
    expect(verifyRedReceiptAtGreen(repo, 'c0-test').valid).toBe(false);

    // Negative 2: nested-block `if (true) { let sharedCounter = 0; } sharedCounter = 99;` MUST STILL BE BLOCKED
    const evilShadowEscape = [
      "import { describe, expect, it } from 'vitest';",
      'let sharedCounter = 0;',
      'const HEADER_RE = /Content-Length:\\s*(\\d+)/i;',
      "describe('suite', () => {",
      "  it('[S2] baseline', () => {",
      "    expect(HEADER_RE.test('Content-Length: 5')).toBe(true);",
      '    expect(sharedCounter).toBe(0);',
      '  });',
      "  it('[S2] evil shadow escape', () => {",
      '    if (true) { let sharedCounter = 0; expect(sharedCounter).toBe(0); }',
      '    sharedCounter = 99;',
      '    expect(sharedCounter).toBe(99);',
      '  });',
      '});',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(repo, relTest), evilShadowEscape, 'utf8');
    expect(verifyRedReceiptAtGreen(repo, 'c0-test').valid).toBe(false);
  });

  it('[S3] recognizes real child_process black-box CLI probes referencing package.json#bin while rejecting spoofed comments/strings/unrelated commands', () => {
    const repo = makeTmpDir('sr-c0-s3-');
    fs.mkdirSync(path.join(repo, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'bin', 'mycli.js'), '#!/usr/bin/env node\nconsole.log("ok");\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({ name: 'demo-cli', version: '1.0.0', bin: { mycli: './bin/mycli.js' } }),
      'utf8'
    );

    const probeRel = 'specrule/changes/c1/.probes/__sr_probe_cli.test.ts';
    const validPathResolveProbe = [
      "import { spawn } from 'node:child_process';",
      "import path from 'node:path';",
      "import { expect, it } from 'vitest';",
      "const cliBin = path.resolve(process.cwd(), 'bin', 'mycli.js');",
      "it('[S1] runs cli', () => { spawn(process.execPath, [cliBin]); expect(1).toBe(1); });"
    ].join('\n');
    const validRelStringProbe = [
      "import { spawnSync } from 'node:child_process';",
      "import { expect, it } from 'vitest';",
      "it('[S1] runs cli', () => { spawnSync(process.execPath, ['bin/mycli.js']); expect(1).toBe(1); });"
    ].join('\n');
    const spoofCommentOnly = [
      "import { spawnSync } from 'node:child_process';",
      "import { expect, it } from 'vitest';",
      '// bin/mycli.js',
      "it('[S1] fake', () => { spawnSync(process.execPath, ['-e', 'process.exit(0)']); expect(1).toBe(1); });"
    ].join('\n');
    const spoofNoSpawn = [
      "import { expect, it } from 'vitest';",
      "const p = 'bin/mycli.js';",
      "it('[S1] fake', () => { expect(p).toContain('mycli'); });"
    ].join('\n');

    expect(probeReferencesProdCode(validPathResolveProbe, repo, probeRel)).toBe(true);
    expect(probeReferencesProdCode(validRelStringProbe, repo, probeRel)).toBe(true);
    expect(probeReferencesProdCode(spoofCommentOnly, repo, probeRel)).toBe(false);
    expect(probeReferencesProdCode(spoofNoSpawn, repo, probeRel)).toBe(false);
  });

  it('[S4] rejects symlinked specrule/config.yaml pointing outside anchorBaseReal even in primary Git root discovery branch', () => {
    const repo = makeTmpDir('sr-c0-s4-');
    const outside = makeTmpDir('sr-c0-s4-out-');
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    const outsideCfg = path.join(outside, 'config.yaml');
    fs.writeFileSync(outsideCfg, 'language: en\ntools: []\n', 'utf8');
    const cfgLink = path.join(repo, 'specrule', 'config.yaml');
    let linked = false;
    try {
      fs.symlinkSync(outsideCfg, cfgLink, 'file');
      linked = true;
    } catch {
      // On unprivileged Windows where file symlinks require Developer Mode, test symlinked specrule/ dir junction instead
      fs.rmSync(path.join(repo, 'specrule'), { recursive: true, force: true });
      fs.mkdirSync(path.join(outside, 'fake-sr'), { recursive: true });
      fs.writeFileSync(path.join(outside, 'fake-sr', 'config.yaml'), 'language: en\ntools: []\n', 'utf8');
      fs.symlinkSync(path.join(outside, 'fake-sr'), path.join(repo, 'specrule'), process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    }
    expect(linked).toBe(true);

    const repoReal = fs.realpathSync.native(repo);
    const executor = new McpToolExecutor(repoReal);
    const res = executor.executeReadOnly('specrule_status', {}, { effectiveCwd: repoReal, anchorBaseReal: repoReal });
    expect(res.isError).toBe(true);
    expect(res.structuredContent.code).toBe('E_NOT_INITIALIZED');
  });

  it('[S1] [S2] [S3] red-team hardening: blocks regex/ASI/for-braceless/chained/destructuring scope bypasses and decoupled CLI probe spoofs', () => {
    const repo = makeTmpDir('sr-c0-rt-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'mod.ts'), 'export const v = 2;\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'bin', 'mycli.js'), '#!/usr/bin/env node\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({ name: 'rt-cli', version: '1.0.0', bin: { mycli: './bin/mycli.js' } }),
      'utf8'
    );

    const relTest = 'tests/rt.test.ts';
    const baseTest = [
      "import { describe, expect, it } from 'vitest';",
      'let shared = 1;',
      "describe('suite', () => {",
      "  it('[S2] base', () => { expect(shared).toBe(1); });",
      '});',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(repo, relTest), baseTest, 'utf8');
    makeFakeRedReceipt(repo, relTest, baseTest, 'old-prod-fp');

    const bypassSnippets = [
      '/const shared = 1/; shared = 0; expect(1).toBe(1);',
      'if (false) { const r = /}/; const shared = 1; } shared = 0; expect(1).toBe(1);',
      'if (false) {} /const shared = 1/; shared = 0; expect(1).toBe(1);',
      'if (false) { if (true) {} /}/; const shared = 1; } shared = 0; expect(1).toBe(1);',
      'if (true) /const shared = 1/; shared = 0; expect(1).toBe(1);',
      'const x = [1] as const\nshared;\nshared = 0; expect(x).toEqual([1]);',
      'const x = [1] as const\nshared = 0\nexpect(x).toEqual([1]);',
      'for (let shared of []) if (false) { expect(1).toBe(1); } shared = 0; expect(1).toBe(1);',
      'const a = shared = 0; expect(a).toBe(0);',
      'const [a = shared = 0] = []; expect(a).toBe(0);',
      'const foo = (v: number, fn: () => number) => v + fn(); foo(shared = 0, () => 1); expect(1).toBe(1);',
      'const f = (a = (shared = 0), b = 1) => a + b; expect(f()).toBe(1);',
      'const f = () => { return shared = 0; }; expect(f()).toBe(0);',
      'shared **= 0; expect(shared).toBe(0);',
      'shared ??= 0; expect(shared).toBe(0);',
      '[shared] = [0]; expect(shared).toBe(0);'
    ];
    for (const snippet of bypassSnippets) {
      const tampered = [
        "import { describe, expect, it } from 'vitest';",
        'let shared = 1;',
        "describe('suite', () => {",
        "  it('[S2] base', () => { expect(shared).toBe(1); });",
        `  it('[S2] bypass', () => { ${snippet} });`,
        '});',
        ''
      ].join('\n');
      fs.writeFileSync(path.join(repo, relTest), tampered, 'utf8');
      expect(verifyRedReceiptAtGreen(repo, 'c0-test').valid, `should block: ${snippet}`).toBe(false);
    }

    const probeRel = 'specrule/changes/c1/.probes/__sr_probe_rt.test.ts';
    const spoofProbes = [
      "import {} from 'node:child_process';\nfunction spawn() { return 'bin/mycli.js'; }\nit('[S1] p1', () => { expect(spawn()).toBe('bin/mycli.js'); });",
      "function require(_s: string) {}\nfunction spawn(_s: string) {}\nit('bin/mycli.js', () => { require('node:child_process'); spawn('x'); expect(1).toBe(1); });",
      "import { spawnSync } from 'node:child_process';\nit('[S1] p3', () => { if (false) spawnSync(process.execPath, ['bin/mycli.js']); expect(1).toBe(1); });",
      "import { spawnSync } from 'node:child_process';\nit('[S1] c2-1', () => { if (false) { {} spawnSync('node', ['bin/mycli.js']); } expect(1).toBe(1); });",
      "import { spawnSync } from 'node:child_process';\nit('[S1] c2-2', () => { false && spawnSync('node', ['bin/mycli.js']); expect(1).toBe(1); });",
      "import { spawnSync } from 'node:child_process';\nit('[S1] c2-4', () => { const spawnSync = (_x: string) => 1; expect(spawnSync('bin/mycli.js')).toBe(1); });",
      "import { spawnSync } from 'node:child_process';\nit('[S1] c2-5', (spawnSync: any) => { expect(spawnSync('bin/mycli.js')).toBe(1); });",
      "import { spawnSync } from 'node:child_process';\nit('[S1] c2-6', () => { spawnSync('echo', ['bin/mycli.js']); expect(1).toBe(1); });",
      "import { execFileSync } from 'node:child_process';\nimport path from 'node:path';\nconst evil = 'x';\nconst p = path.join('bin', evil, 'mycli.js');\nit('[S1] p4', () => { execFileSync('node', [p]); expect(1).toBe(1); });",
      "import { spawnSync } from 'node:child_process';\nit('bin/mycli.js', () => { spawnSync('node', ['-e', 'process.exit(0)']); expect(1).toBe(1); });",
      "import { spawnSync } from 'node:child_process';\nit('[S1] p8', () => { spawnSync('node', ['/fake/bin/mycli.js']); expect(1).toBe(1); });"
    ];
    for (const spoof of spoofProbes) {
      expect(probeReferencesProdCode(spoof, repo, probeRel), `should reject spoof: ${spoof}`).toBe(false);
    }
  });
});
