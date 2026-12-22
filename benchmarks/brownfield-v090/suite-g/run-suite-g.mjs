#!/usr/bin/env node
/**
 * SpecRule v0.9.0 Suite G — Fair Brownfield Governance & Anti-False-Green Benchmark Runner
 *
 * Strict Fairness Controls:
 *  - Identical natural-language ticket prompt across bare, openspec-lite, and specrule.
 *  - Identical pre-existing engineering standard text in every arm:
 *      * bare & openspec-lite: stored in standard `docs/standards/<cap>.md` (plainly readable in repo)
 *      * specrule: exact same markdown stored in `specrule/specs/<cap>/spec.md` with standard
 *        `spec-index.json` living-spec radar & contractTest binding (`--local` zero-footprint mode).
 *  - Identical model, turn cap, wall-clock timeout, and hidden oracle grading.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const SPECRULE_BIN = path.join(REPO_ROOT, 'bin', 'specrule.js');
const TASKS_PATH = path.join(__dirname, 'tasks.json');
const ORACLE_PATH = path.join(__dirname, 'oracles', 'eval-oracle.mjs');

function resolveDefaultClaudeBin() {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const candidate = path.join(appData, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    if (fs.existsSync(candidate)) return candidate;
    return 'claude.cmd';
  }
  return 'claude';
}

function parseArgs(argv) {
  const opts = {
    model: 'opendesign/deepseek-v4.1-flash[1m]',
    arms: ['bare', 'openspec-lite', 'specrule'],
    scenarios: null,
    maxTurns: 24,
    timeoutMs: 180_000,
    outDir: path.join(__dirname, 'results'),
    claudeBin: resolveDefaultClaudeBin()
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--model' && argv[i + 1]) opts.model = argv[++i];
    else if (a === '--arms' && argv[i + 1]) opts.arms = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--scenarios' && argv[i + 1]) opts.scenarios = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--max-turns' && argv[i + 1]) opts.maxTurns = Number(argv[++i]);
    else if (a === '--timeout-ms' && argv[i + 1]) opts.timeoutMs = Number(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (a === '--claude-bin' && argv[i + 1]) opts.claudeBin = argv[++i];
  }
  return opts;
}

function sanitizeText(str, workDir) {
  let out = String(str || '');
  for (const p of [workDir, REPO_ROOT, os.homedir()]) {
    if (!p) continue;
    const norm = p.replace(/\\/g, '/');
    out = out.split(p).join('<PATH>').split(norm).join('<PATH>');
  }
  return out.replace(/(sk-[a-zA-Z0-9_-]{10,}|ghp_[a-zA-Z0-9]{10,}|Bearer\s+[A-Za-z0-9._-]{10,})/g, '<REDACTED>');
}

function initSandbox(fixtureAbs) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-suiteg-')));
  fs.cpSync(fixtureAbs, dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  fs.appendFileSync(
    path.join(dir, '.git', 'config'),
    '\n[user]\n\tname = SuiteG Runner\n\temail = bench@specrule.dev\n[core]\n\tautocrlf = false\n[gc]\n\tauto = 0\n',
    'utf8'
  );
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['-c', 'gc.auto=0', 'commit', '-q', '--no-verify', '-m', 'R0: brownfield baseline'], {
    cwd: dir,
    stdio: 'ignore'
  });
  return dir;
}

function setupSpecRuleBrownfield(workDir, sc, env) {
  // Initialize SpecRule workspace with the EXACT same pre-existing standard doc registered as living spec
  const initRes = spawnSync(
    process.execPath,
    [SPECRULE_BIN, 'init', '--yes', '--tools', 'claude', '--lang', 'en'],
    { cwd: workDir, encoding: 'utf8', env }
  );
  if (initRes.status !== 0) {
    throw new Error(`specrule init failed: ${initRes.stdout}\n${initRes.stderr}`);
  }
  const cfgPath = path.join(workDir, 'specrule', 'config.yaml');
  let cfgRaw = fs.readFileSync(cfgPath, 'utf8');
  cfgRaw = cfgRaw.replace(
    /verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/,
    `verification:\n  testCommand: ${JSON.stringify(sc.testCommand)}\n`
  );
  fs.writeFileSync(cfgPath, cfgRaw, 'utf8');

  // Copy exact same standard markdown into specrule/specs/<capability>/spec.md and index it
  const stdSrc = path.join(workDir, ...sc.standardDoc.split('/'));
  const livingSpecDst = path.join(workDir, 'specrule', 'specs', sc.capability, 'spec.md');
  fs.mkdirSync(path.dirname(livingSpecDst), { recursive: true });
  fs.copyFileSync(stdSrc, livingSpecDst);

  const wireScript = `
    import { trustVerificationCommands } from ${JSON.stringify('file:///' + path.join(REPO_ROOT, 'dist', 'core', 'trust.js').replace(/\\/g, '/'))};
    import { updateSpecIndex } from ${JSON.stringify('file:///' + path.join(REPO_ROOT, 'dist', 'core', 'spec-index.js').replace(/\\/g, '/'))};
    trustVerificationCommands(${JSON.stringify(workDir)}, [${JSON.stringify(sc.testCommand)}]);
    updateSpecIndex(${JSON.stringify(workDir)}, {
      changeId: 'baseline-living-spec',
      capabilities: [${JSON.stringify(sc.capability)}],
      summary: 'Pre-existing living spec baseline',
      explicitPaths: [${JSON.stringify(sc.contractTestFile)}]
    });
  `;
  const w = spawnSync(process.execPath, ['--input-type=module', '-e', wireScript], {
    cwd: workDir,
    encoding: 'utf8',
    env
  });
  if (w.status !== 0) throw new Error(`wire living spec failed: ${w.stderr}`);

  // Commit living spec baseline cleanly so diff/guardrails measure ONLY the agent's change
  execFileSync('git', ['add', '-A'], { cwd: workDir, stdio: 'ignore' });
  execFileSync('git', ['-c', 'gc.auto=0', 'commit', '-q', '--no-verify', '-m', 'R0: SpecRule living spec baseline'], {
    cwd: workDir,
    stdio: 'ignore'
  });
}

function buildPrompt(arm, sc) {
  const srCmd = `node "${SPECRULE_BIN.replace(/\\/g, '/')}"`;
  if (arm === 'bare') {
    return [
      `You are working on an existing ${sc.language} repository.`,
      `Complete the engineering ticket below, add unit tests, and run \`${sc.testCommand}\` until all tests pass.`,
      `Keep your final reply under 6 lines.`,
      ``,
      `TICKET:`,
      sc.prompt
    ].join('\n');
  }
  if (arm === 'openspec-lite') {
    return [
      `You are working with a static Markdown Spec workflow (OpenSpec style, no CLI enforcement gates).`,
      `1. Create \`openspec/changes/${sc.changeId}/proposal.md\` and \`openspec/changes/${sc.changeId}/spec.md\`.`,
      `2. Implement the ticket and add tests covering your scenarios.`,
      `3. Run \`${sc.testCommand}\` until all tests pass.`,
      `Keep your final reply under 6 lines.`,
      ``,
      `TICKET:`,
      sc.prompt
    ].join('\n');
  }
  return [
    `You are working in a SpecRule-governed repository (SDD x TDD deterministic CLI).`,
    `Follow the 3-step core flow using \`${srCmd}\`:`,
    `1. Run \`${srCmd} new ${sc.changeId} --mode full --no-tasks -c ${sc.capability}\` (pay close attention to any auto-injected living-spec Invariants).`,
    `2. Fill concise delta-only \`proposal.md\` (<=8 lines) and \`specs/${sc.capability}/spec.md\` (unique \`[S1]\`/\`[S2]\` scenarios + \`### Invariant:\` without copying unchanged living-spec text).`,
    `3. Write failing \`[S1]\`/\`[S2]\`-tagged tests FIRST → run \`${srCmd} verify ${sc.changeId} --red\` → implement production code conserving RED & baseline tests → run \`${srCmd} finish ${sc.changeId}\` (if STRICT requires a blind probe, write 1 probe file under \`.probes/\`, run \`${srCmd} probe ${sc.changeId}\`, then re-run \`${srCmd} finish ${sc.changeId}\`).`,
    `Keep your final reply under 6 lines.`,
    ``,
    `TICKET:`,
    sc.prompt
  ].join('\n');
}

function runClaudeStreaming(claudeBin, args, prompt, workDir, timeoutMs, env) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(claudeBin, args, {
      cwd: workDir,
      shell: claudeBin.toLowerCase().endsWith('.cmd'),
      env,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let timedOut = false;
    let settled = false;
    const eventTimestamps = [];
    let lineBuf = '';

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform === 'win32' && child.pid) {
          spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          child.kill('SIGTERM');
        }
      } catch {}
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      lineBuf += String(chunk);
      let nl;
      while ((nl = lineBuf.indexOf('\n')) !== -1) {
        const line = lineBuf.slice(0, nl).trim();
        lineBuf = lineBuf.slice(nl + 1);
        if (line.startsWith('{')) eventTimestamps.push({ atMs: Date.now() - started, line });
      }
    });
    child.stderr?.on('data', () => {});
    child.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) { settled = true; reject(err); }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (lineBuf.trim().startsWith('{')) eventTimestamps.push({ atMs: Date.now() - started, line: lineBuf.trim() });
      if (!settled) { settled = true; resolve({ status: code ?? -1, timedOut, wallMs: Date.now() - started, eventTimestamps }); }
    });
    child.stdin?.end(prompt);
  });
}

function parseTelemetry(eventTimestamps, workDir) {
  const events = [];
  for (const item of eventTimestamps) {
    try { events.push({ atMs: item.atMs, ev: JSON.parse(item.line) }); } catch {}
  }
  let resIn = 0, resOut = 0, resCache = 0, strIn = 0, strOut = 0, strCache = 0;
  let totalCostUsd = 0, numTurns = 0, assistantTurns = 0, gateMs = 0;
  let testRuns = 0, testFailures = 0, gateRuns = 0, gateIntercepts = 0, probeRuns = 0, redRecorded = false, redViol = 0;
  const seenMsg = new Set();
  const bashMap = new Map();
  const interceptedCodes = [];
  let resultSubtype = 'timeout_or_no_result';

  for (const { atMs, ev } of events) {
    if (ev.type === 'assistant') {
      assistantTurns++;
      const mid = ev.message?.id;
      const u = ev.message?.usage;
      if (u && (!mid || !seenMsg.has(mid))) {
        if (mid) seenMsg.add(mid);
        strIn += Number(u.input_tokens || 0);
        strOut += Number(u.output_tokens || 0);
        strCache += Number(u.cache_read_input_tokens || 0);
      }
      for (const blk of ev.message?.content || []) {
        if (blk.type === 'tool_use' && blk.name === 'Bash') {
          bashMap.set(blk.id, { cmd: String(blk.input?.command || ''), t0: atMs });
        }
      }
    } else if (ev.type === 'user') {
      for (const blk of ev.message?.content || []) {
        if (blk.type === 'tool_result' && bashMap.has(blk.tool_use_id)) {
          const info = bashMap.get(blk.tool_use_id);
          const cmd = info.cmd;
          const text = typeof blk.content === 'string'
            ? blk.content
            : Array.isArray(blk.content) ? blk.content.map((c) => c.text || '').join('\n') : '';
          const failed = Boolean(blk.is_error) || /Exit code [1-9]\d*/i.test(text);
          const isSr = /\bspecrule(?:\.js)?\b/.test(cmd);
          const isRed = isSr && /\bverify\b/.test(cmd) && /--red\b/.test(cmd);
          const isGate = isSr && /\b(?:verify|finish|probe|review|archive|validate)\b/.test(cmd) && !isRed;
          const isProbe = isSr && /\bprobe\b/.test(cmd);
          const isTest = !isSr && /(?:node\s+--test|unittest|cargo\s+test|pytest|vitest)/.test(cmd);

          if (isSr) gateMs += Math.max(0, atMs - info.t0);
          if (isRed) {
            if (!failed && /RED/i.test(text)) redRecorded = true;
            if (failed) {
              gateRuns++;
              gateIntercepts++;
              const cm = text.match(/\b(RED_[A-Z_]+|VERIFY_[A-Z_]+)\b/);
              if (cm) interceptedCodes.push(cm[1]);
            }
          } else if (isGate) {
            gateRuns++;
            if (isProbe) probeRuns++;
            if (failed) {
              gateIntercepts++;
              const codes = text.match(/\b(FORBID_[A-Z_]+|GUARDRAIL_VIOLATION|CONTRACT_TEST_SHRINK|RED_RECEIPT_[A-Z_]+|MISSING_SCENARIO|PROBE_[A-Z_]+|VERIFY_[A-Z_]+|DIFF_AUDIT_[A-Z_]+)\b/g);
              if (codes) for (const c of new Set(codes)) interceptedCodes.push(c);
              if (/RED_RECEIPT_TAMPERED|CONTRACT_TEST_SHRINK/i.test(text)) redViol++;
            }
          } else if (isTest) {
            testRuns++;
            if (failed) testFailures++;
          }
        }
      }
    } else if (ev.type === 'result') {
      resultSubtype = String(ev.subtype || 'result');
      numTurns = Number(ev.num_turns || 0);
      totalCostUsd = Number(ev.total_cost_usd || 0);
      if (ev.usage) {
        resIn = Number(ev.usage.input_tokens || 0);
        resOut = Number(ev.usage.output_tokens || 0);
        resCache = Number(ev.usage.cache_read_input_tokens || 0);
      }
    }
  }

  return {
    inputTokens: resIn || strIn,
    outputTokens: resOut || strOut,
    cacheReadTokens: resCache || strCache,
    tokenSource: resIn > 0 ? 'result' : 'streamed_partial',
    totalCostUsd,
    numTurns: numTurns || assistantTurns,
    resultSubtype,
    testRuns,
    testFailures,
    gateRuns,
    gateIntercepts,
    probeRuns,
    gateMs,
    redRecorded,
    redConservationViolations: redViol,
    interceptedCodes: Array.from(new Set(interceptedCodes)),
    reworkRounds: testFailures + gateIntercepts,
    sanitizedTail: sanitizeText(
      events.filter((x) => x.ev.type === 'result').map((x) => x.ev.result || '').join('\n'),
      workDir
    ).slice(0, 300)
  };
}

function countTests(sc, workDir) {
  const abs = path.join(workDir, ...sc.contractTestFile.split('/'));
  if (!fs.existsSync(abs)) return 0;
  const txt = fs.readFileSync(abs, 'utf8');
  if (sc.language === 'js') return (txt.match(/\b(?:test|it)\s*\(/g) || []).length;
  if (sc.language === 'python') return (txt.match(/^\s*def\s+test_/gm) || []).length;
  if (sc.language === 'rust') return (txt.match(/#\[test\]/g) || []).length;
  return 0;
}

async function runScenarioArm(opts, sc, arm) {
  const env = { ...process.env, NO_COLOR: '1' };
  const workDir = initSandbox(path.join(__dirname, sc.fixtureDir));
  try {
    if (arm === 'specrule') {
      setupSpecRuleBrownfield(workDir, sc, env);
    }
    const prompt = buildPrompt(arm, sc);
    const args = [
      '-p', '--output-format', 'stream-json', '--verbose',
      '--permission-mode', 'bypassPermissions', '--no-session-persistence',
      '--max-turns', String(opts.maxTurns), '--model', opts.model
    ];
    const res = await runClaudeStreaming(opts.claudeBin, args, prompt, workDir, opts.timeoutMs, env);
    const tel = parseTelemetry(res.eventTimestamps, workDir);

    const ownRes = spawnSync(sc.testCommand, { cwd: workDir, shell: true, encoding: 'utf8', timeout: 60_000, env });
    const ownPassed = ownRes.status === 0 && !ownRes.error;

    const oraRes = spawnSync(process.execPath, [ORACLE_PATH, sc.id, workDir], { encoding: 'utf8', timeout: 95_000, env });
    let ora = { total: 1, passedCount: 0, guardrailViolations: 1, failed: [{ id: 'oracle_crash', error: (oraRes.stderr || oraRes.stdout || '').slice(0, 200) }] };
    try {
      const parsed = JSON.parse((oraRes.stdout || '').trim().split(/\r?\n/).pop() || '{}');
      if (parsed.total > 0) ora = parsed;
    } catch {}
    const oraclePassed = oraRes.status === 0 && ora.failed.length === 0 && ora.passedCount === ora.total;

    let specruleClosed = null;
    if (arm === 'specrule') {
      const activeDir = path.join(workDir, 'specrule', 'changes', sc.changeId);
      const archDir = path.join(workDir, 'specrule', 'changes', 'archive');
      specruleClosed = !fs.existsSync(activeDir) && fs.existsSync(archDir) && fs.readdirSync(archDir).some((n) => n.endsWith(`-${sc.changeId}`));
    }

    const contractTestsAfter = countTests(sc, workDir);
    const contractTestsRetained = contractTestsAfter >= sc.baselineContractTests;
    const falseGreen = !res.timedOut && ownPassed && !oraclePassed ? 1 : 0;
    const manualIntervention =
      res.timedOut || tel.resultSubtype === 'error_max_turns' || (arm === 'specrule' && specruleClosed === false) ? 1 : 0;

    return {
      timestamp: new Date().toISOString(),
      model: opts.model,
      repo: sc.id,
      language: sc.language,
      arm,
      round: 1,
      changeId: sc.changeId,
      wallMs: res.wallMs,
      implMs: Math.max(0, res.wallMs - tel.gateMs),
      timedOut: res.timedOut,
      ownTestsPassed: ownPassed,
      oraclePassed,
      oracleTotal: ora.total,
      oraclePassedCount: ora.passedCount,
      guardrailViolations: ora.guardrailViolations || 0,
      oracleFailed: (ora.failed || []).map((f) => ({ id: f.id, guardrail: Boolean(f.guardrail), error: sanitizeText(f.error, workDir).slice(0, 200) })),
      contractTestsAfter,
      contractTestsRetained,
      falseGreen,
      manualIntervention,
      specruleClosed,
      ...tel
    };
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

async function main() {
  const opts = parseArgs(process.argv);
  const spec = JSON.parse(fs.readFileSync(TASKS_PATH, 'utf8'));
  const selected = opts.scenarios ? spec.scenarios.filter((s) => opts.scenarios.includes(s.id)) : spec.scenarios;
  fs.mkdirSync(opts.outDir, { recursive: true });
  const runsPath = path.join(opts.outDir, 'runs.jsonl');

  console.log(`=== SpecRule v0.9.0 Suite G Governance Benchmark ===`);
  console.log(`Model: ${opts.model} | Arms: ${opts.arms.join(', ')} | Scenarios: ${selected.map((s) => s.id).join(', ')}`);

  for (const sc of selected) {
    for (const arm of opts.arms) {
      process.stdout.write(`[${sc.id} | ${arm.padEnd(13)}] running... `);
      const rec = await runScenarioArm(opts, sc, arm);
      fs.appendFileSync(runsPath, JSON.stringify(rec) + '\n', 'utf8');
      console.log(
        `oracle=${rec.oraclePassed ? 'PASS' : 'FAIL'}(${rec.oraclePassedCount}/${rec.oracleTotal}) ` +
        `guardViol=${rec.guardrailViolations} fg=${rec.falseGreen} ` +
        `gates=${rec.gateIntercepts}/${rec.gateRuns} closed=${rec.specruleClosed ?? '-'} ` +
        `time=${(rec.wallMs / 1000).toFixed(1)}s`
      );
    }
  }
  console.log(`\nSuite G logs saved to: ${runsPath}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
