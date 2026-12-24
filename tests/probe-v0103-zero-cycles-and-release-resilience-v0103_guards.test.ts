import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { checkSourceCyclesAndImports } from '../scripts/check-cycles.mjs';
import { checkFileSizes } from '../scripts/check-file-size.mjs';

const REPO_ROOT = path.resolve(process.cwd());
const tmpDirs: string[] = [];

function createFixture(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-v0103-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.10.3 adversarial blind probe', () => {
  it('[S1] Invariant: checkSourceCyclesAndImports rejects subdirectory case mismatch and hidden cycle', () => {
    const root = createFixture({
      'src/a.ts': "import { mod } from './SubDir/mod.js';\nexport const a = mod;\n",
      'src/subdir/mod.ts': "import { a } from '../a.js';\nexport const mod = a;\n"
    });
    const res = checkSourceCyclesAndImports(root);
    expect(res.ok).toBe(false);
    expect(res.caseMismatches.length).toBeGreaterThan(0);
    expect(res.cycles.length).toBeGreaterThan(0);
  });

  it('[S1] Invariant: checkSourceCyclesAndImports detects cycles after external import type, export type, regex, and nested template', () => {
    const rImportType = checkSourceCyclesAndImports(
      createFixture({
        'src/a.ts': "import type { Stats } from 'node:fs';\nimport { b } from './b.js';\nexport const a = b;\n",
        'src/b.ts': "import { a } from './a.js';\nexport const b = a;\n"
      })
    );
    const rExportType = checkSourceCyclesAndImports(
      createFixture({
        'src/a.ts': "export type Foo = string;\nexport * from './b.js';\n",
        'src/b.ts': "import { x } from './a.js';\nexport const x = 1;\n"
      })
    );
    const rLexer = checkSourceCyclesAndImports(
      createFixture({
        'src/a.ts': 'const re = /[/*]/;\nconst s = `${`}`}`;\nexport * from "./b.js";\n',
        'src/b.ts': "import { x } from './a.js';\nexport const x = 1;\n"
      })
    );
    expect(rImportType.cycles.length).toBeGreaterThan(0);
    expect(rExportType.cycles.length).toBeGreaterThan(0);
    expect(rLexer.cycles.length).toBeGreaterThan(0);
  });

  it('[S4] checkFileSizes enforces 699/700/800/801 boundaries and suppresses legacy soft warnings', () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => `// L${i + 1}`).join('\n') + '\n';
    const root = createFixture({
      'src/n699.ts': mk(699),
      'src/n700.ts': mk(700),
      'src/n800.ts': mk(800),
      'hooks/pre-tool-guard.mjs': mk(850)
    });
    const r1 = checkFileSizes(root);
    expect({ ok: r1.ok, warns: r1.warnings.map((w: { rel: string }) => w.rel) }).toEqual({
      ok: true,
      warns: ['src/n700.ts', 'src/n800.ts']
    });
    fs.writeFileSync(path.join(root, 'src', 'n801.ts'), mk(801), 'utf8');
    const r2 = checkFileSizes(root);
    expect({ ok: r2.ok, viols: r2.violations.map((v: { rel: string }) => v.rel) }).toEqual({
      ok: false,
      viols: ['src/n801.ts']
    });
  });

  it('[S4] Invariant: release.yml parses validly, preserves 3-OS gate, handles retried CI, and guards Windows shell', () => {
    const relRaw = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/release.yml'), 'utf8');
    const ciRaw = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
    const relDoc = YAML.parseDocument(relRaw);
    const ciDoc = YAML.parseDocument(ciRaw);
    expect(relDoc.errors.length + ciDoc.errors.length).toBe(0);

    const rel = relDoc.toJS() as Record<string, any>;
    const verifyOs = [
      ...(rel.jobs?.verify?.strategy?.matrix?.os ?? []),
      ...(rel.jobs?.['verify-macos']?.['runs-on'] ? [rel.jobs['verify-macos']['runs-on']] : [])
    ];
    expect(verifyOs).toEqual(expect.arrayContaining(['ubuntu-latest', 'macos-latest', 'windows-latest']));
    expect(verifyOs.length).toBe(3);

    const pollStep = (rel.jobs?.['wait-for-ci']?.steps ?? []).find((s: any) =>
      String(s.name ?? '').includes('Wait for Active CI')
    );
    const match = String(pollStep?.run ?? '').match(/STATE=\$\(node -e '([\s\S]*?)' "\$\{RUNS_JSON\}"\)/);
    const payload = JSON.stringify({
      workflow_runs: [
        { id: 2, status: 'completed', conclusion: 'success' },
        { id: 1, status: 'completed', conclusion: 'failure' }
      ]
    });
    const waitStateAfterRetry = match
      ? execFileSync(process.execPath, ['-e', match[1]!, payload], { encoding: 'utf8' }).trim()
      : 'MISSING';
    const gateStep = (rel.jobs?.verify?.steps ?? []).find((s: any) =>
      String(s.run ?? '').includes('lint:cycles')
    );
    const multiLineGate = String(gateStep?.run ?? '').trim().split('\n').length > 1;
    const gateSafeOnWin = !multiLineGate || gateStep?.shell === 'bash';
    expect({ waitStateAfterRetry, gateSafeOnWin }).toEqual({
      waitStateAfterRetry: 'CLEAR',
      gateSafeOnWin: true
    });
  });
});
