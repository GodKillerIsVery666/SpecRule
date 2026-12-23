import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inspectLivingSpecsHygiene } from '../src/commands/doctor-spec-index.js';
import {
  extractCSharpProbeTestClasses,
  extractCSharpTypesWithNamespaces
} from '../src/core/probe-runner/csharp-lexer.js';
import { detectMultiModuleManualProbeAdvice } from '../src/core/probe-runner/multimodule-advisor.js';
import { extractTestBlocks } from '../src/core/red-receipt/block-extract.js';
import { countTestCases } from '../src/core/traceability/test-counter.js';

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-v0105-blind-'));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('v0.10.5 blind adversarial audit', () => {
  it('[S1] JS/TS parameterized tests: template backtick expr must not leak commented tests or break countTestCases', () => {
    const bt = String.fromCharCode(96);
    const fixture = [
      'test.each' + bt,
      '  a | b',
      '  ${fn("' + bt + '")} | 1',
      bt + '("[S1] tpl", ({ a, b }) => { void a; void b; });',
      '// it("[S2] commented fake", () => { void 1; });',
      'it.each<{ a: number; b: number }>([{ a: 1, b: 2 }])("[S3] obj generic", ({ a, b }) => { void a; void b; });',
      'it',
      '  .each([[1, 2]])("[S4] multiline chain", () => { void 1; });'
    ].join('\n');

    const blocks = extractTestBlocks(fixture);
    expect(blocks.map((b) => b.id)).toEqual([
      '[S1] tpl',
      '[S3] obj generic',
      '[S4] multiline chain'
    ]);
    expect(countTestCases(fixture, 'sample.test.ts')).toBe(3);

    const memberFake = ['obj.', '  it.each([1])("fake member", () => { void 1; });'].join('\n');
    expect(countTestCases(memberFake, 'member.test.ts')).toBe(0);
  });

  it('[S2] C# lexer: #region /* must not hide partial class, cross-line modifiers & #if file-scoped ns must hold', () => {
    const regionBypass = [
      '#region Note /*',
      'public partial class SneakyMerge { }',
      '// */',
      'public class DecoyTests { }'
    ].join('\n');
    expect(() => extractCSharpProbeTestClasses(regionBypass)).toThrow(/partial/i);

    const crossLineMods = [
      'abstract',
      'class BaseProbe { }',
      'static',
      'class StaticProbe { }',
      'public',
      'class RealProbe { }'
    ].join('\n');
    expect(extractCSharpProbeTestClasses(crossLineMods).map((c) => c.name)).toEqual(['RealProbe']);

    const conditionalNs = [
      '#if NET8_0',
      'namespace Modern;',
      'public class ModernTest { }',
      '#else',
      'namespace Legacy {',
      '  public class LegacyTest { }',
      '}',
      '#endif'
    ].join('\n');
    const parsedNs = extractCSharpTypesWithNamespaces(conditionalNs);
    expect(parsedNs.types.find((t) => t.name === 'LegacyTest')?.fqn).toBe('Legacy.LegacyTest');
  });

  it('[S3] Week-3 hygiene: inspectLivingSpecsHygiene must warn on duplicate invariants even under 400 lines', () => {
    withTempDir((root) => {
      const specDir = path.join(root, 'specrule', 'specs', 'auth');
      fs.mkdirSync(specDir, { recursive: true });
      fs.writeFileSync(
        path.join(specDir, 'spec.md'),
        [
          '# auth Specification',
          '',
          '## Requirements',
          '',
          '### Requirement: Token Safety',
          'Never log bearer tokens.',
          '',
          '### Invariant:',
          '- Never expose bearer tokens in logs.',
          '',
          '### Invariant:',
          '- Never expose bearer tokens in logs.',
          '',
          '### Invariant:',
          '- Never expose bearer tokens in logs.',
          ''
        ].join('\n'),
        'utf8'
      );

      const hygiene = inspectLivingSpecsHygiene(root);
      expect(hygiene.status).toBe('warn');
      expect(hygiene.findings[0]?.duplicateInvariants).toBe(2);
    });
  });

  it('[S4] Multi-module advisor: reject Maven CLI flag modules (-q/-DskipTests) and Gradle includeGroup false positive', () => {
    withTempDir((mvnRoot) => {
      fs.writeFileSync(
        path.join(mvnRoot, 'pom.xml'),
        '<project><modules><module>-q</module><module>-DskipTests</module><module>svc-a</module></modules></project>\n',
        'utf8'
      );
      const mvnAdvice = detectMultiModuleManualProbeAdvice(mvnRoot);
      expect(mvnAdvice.candidates.map((c) => c.label)).toEqual(['svc-a']);
      expect(mvnAdvice.yamlSnippet).not.toMatch(/(?:^|\s|")(?:-q|-DskipTests)(?:\s|"|$)/);
    });

    withTempDir((gradleRoot) => {
      fs.writeFileSync(
        path.join(gradleRoot, 'settings.gradle.kts'),
        [
          'pluginManagement {',
          '  repositories {',
          '    google { content { includeGroup("com.google") } }',
          '  }',
          '}',
          'rootProject.name = "solo-app"',
          ''
        ].join('\n'),
        'utf8'
      );
      const gradleAdvice = detectMultiModuleManualProbeAdvice(gradleRoot);
      expect(gradleAdvice.detected).toBe(false);
    });
  });
});
