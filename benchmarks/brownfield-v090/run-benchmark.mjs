#!/usr/bin/env node
/**
 * SpecRule v0.9.0 Public Reproducible Brownfield 3-Arm Benchmark Runner
 *
 * Supports both Suite A (`tasks.json`) and Suite B (`suite-b/tasks.json`):
 *   - bare:          raw prompt, no spec/TDD governance
 *   - openspec-lite: static markdown spec (proposal.md + spec.md), no CLI enforcement gates
 *   - specrule:      SpecRule v0.9.0 deterministic SDD x TDD CLI (--local zero-footprint mode)
 *
 * Upgrades in v0.9.0-r2:
 *   - Streaming `spawn` parser captures incremental assistant token usage & tool calls even when a round hits wall-clock timeout (zero missing-token blind spots).
 *   - Tracks phased timing (`implMs` vs `gateMs`), `reusedFreshVerification` savings, and baseline contract-test survival.
 *   - 100% symmetric information across all 3 arms (identical code, tests, `PROJECT_RULES.md`, model, turn/timeout budgets; zero private prompts).
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRepo3OracleRs } from './oracles/repo3.oracle.mjs';
import { buildSuiteBRsOracle } from './suite-b/oracles/suiteb-rs-ledger.oracle.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SPECRULE_BIN = path.join(REPO_ROOT, 'bin', 'specrule.js');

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
    tasksFile: path.join(__dirname, 'tasks.json'),
    model: 'opendesign/deepseek-v4.1-flash[1m]',
    arms: ['bare', 'openspec-lite', 'specrule'],
    repos: null,
    maxTurns: 28,
    timeoutMs: 240_000,
    outDir: path.join(__dirname, 'results'),
    claudeBin: resolveDefaultClaudeBin()
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--tasks' && argv[i + 1]) opts.tasksFile = path.resolve(__dirname, argv[++i]);
    else if (a === '--model' && argv[i + 1]) opts.model = argv[++i];
    else if (a === '--arms' && argv[i + 1]) opts.arms = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--repos' && argv[i + 1]) opts.repos = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--max-turns' && argv[i + 1]) opts.maxTurns = Number(argv[++i]);
    else if (a === '--timeout-ms' && argv[i + 1]) opts.timeoutMs = Number(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (a === '--claude-bin' && argv[i + 1]) opts.claudeBin = argv[++i];
  }
  return opts;
}

function sanitizeText(str, workDir, fakeHome) {
  let out = String(str || '');
  for (const p of [workDir, fakeHome, REPO_ROOT, os.homedir()]) {
    if (!p) continue;
    const norm = p.replace(/\\/g, '/');
    out = out.split(p).join('<PATH>').split(norm).join('<PATH>');
  }
  out = out.replace(/(sk-[a-zA-Z0-9_-]{10,}|ghp_[a-zA-Z0-9]{10,}|Bearer\s+[A-Za-z0-9._-]{10,})/g, '<REDACTED>');
  return out;
}

function initCleanSandbox(fixtureAbs, fakeHome) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-bench-v090-')));
  fs.cpSync(fixtureAbs, dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  fs.appendFileSync(
    path.join(dir, '.git', 'config'),
    '\n[user]\n\tname = Benchmark Runner\n\temail = bench@specrule.dev\n[core]\n\tautocrlf = false\n[gc]\n\tauto = 0\n',
    'utf8'
  );
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['-c', 'gc.auto=0', 'commit', '-q', '--no-verify', '-m', 'R0: locked baseline'], {
    cwd: dir,
    stdio: 'ignore'
  });
  const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  return { dir, baseSha, fakeHome };
}

function setupSpecRuleArm(workDir, testCommand, env) {
  const initRes = spawnSync(
    process.execPath,
    [SPECRULE_BIN, 'init', '--yes', '--local', '--tools', 'claude', '--lang', 'en'],
    { cwd: workDir, encoding: 'utf8', env }
  );
  if (initRes.status !== 0) {
    throw new Error(`specrule init --local failed: ${initRes.stdout}\n${initRes.stderr}`);
  }
  const cfgPath = path.join(workDir, 'specrule', 'config.yaml');
  let cfgRaw = fs.readFileSync(cfgPath, 'utf8');
  cfgRaw = cfgRaw.replace(
    /verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/,
    `verification:\n  testCommand: ${JSON.stringify(testCommand)}\n`
  );
  fs.writeFileSync(cfgPath, cfgRaw, 'utf8');

  const trustScript = `
    import { trustVerificationCommands } from ${JSON.stringify('file:///' + path.join(REPO_ROOT, 'dist', 'core', 'trust.js').replace(/\\/g, '/'))};
    trustVerificationCommands(${JSON.stringify(workDir)}, [${JSON.stringify(testCommand)}]);
  `;
  const tr = spawnSync(process.execPath, ['--input-type=module', '-e', trustScript], {
    cwd: workDir,
    encoding: 'utf8',
    env
  });
  if (tr.status !== 0) {
    throw new Error(`trustVerificationCommands failed: ${tr.stderr}`);
  }
}

function buildArmPrompt(arm, repo, roundObj) {
  const srCmd = `node "${SPECRULE_BIN.replace(/\\/g, '/')}"`;
  if (arm === 'bare') {
    return [
      `You are working on an existing ${repo.language} repository.`,
      `Implement the requirement below cleanly, add comprehensive unit tests covering both happy paths and negative/edge cases, and run \`${repo.testCommand}\` until all tests pass.`,
      `Do not leave temporary junk files behind. Keep your final reply under 6 lines.`,
      ``,
      `TASK (Round ${roundObj.round}):`,
      roundObj.prompt
    ].join('\n');
  }
  if (arm === 'openspec-lite') {
    return [
      `You are working in a static Spec-Driven Development workflow (OpenSpec-style static markdown specs, no CLI enforcement gate).`,
      `Steps:`,
      `1. Create \`openspec/changes/${roundObj.changeId}/proposal.md\` (concise why & scope) and \`openspec/changes/${roundObj.changeId}/spec.md\` (Requirements, Scenarios, and Invariants).`,
      `2. Implement the requirement and add tests covering every scenario and negative edge case.`,
      `3. Run \`${repo.testCommand}\` until all tests pass.`,
      `Keep your final reply under 6 lines.`,
      ``,
      `TASK (Round ${roundObj.round}):`,
      roundObj.prompt
    ].join('\n');
  }
  return [
    `You are working in a SpecRule-governed repository (SDD x TDD deterministic CLI, already initialized with --local).`,
    `Execute the full SpecRule workflow using \`${srCmd}\`:`,
    `1. Run \`${srCmd} new ${roundObj.changeId} --mode full --no-tasks -c ${roundObj.capability}\`.`,
    `2. Fill \`specrule/changes/${roundObj.changeId}/proposal.md\` and \`specrule/changes/${roundObj.changeId}/specs/${roundObj.capability}/spec.md\` with concrete Requirements, unique \`[S1]\`, \`[S2]\`... positive AND negative/error scenarios, and at least one concrete \`### Invariant:\`.`,
    `3. Write failing \`[S1]\`/\`[S2]\`-tagged tests FIRST (before implementing production code) and record RED via \`${srCmd} verify ${roundObj.changeId} --red\`.`,
    `4. Implement production code while conserving all RED assertions and baseline tests.`,
    `5. Run \`${srCmd} verify ${roundObj.changeId}\` (if STRICT tier requires a blind probe, write a compliant probe file under \`specrule/changes/${roundObj.changeId}/.probes/\` and run \`${srCmd} probe ${roundObj.changeId}\`), then close cleanly via \`${srCmd} finish ${roundObj.changeId}\` (which reuses the fresh passing verification automatically when workspace & specs are unchanged).`,
    `Keep your final reply under 6 lines.`,
    ``,
    `TASK (Round ${roundObj.round}):`,
    roundObj.prompt
  ].join('\n');
}

function runOwnTests(repo, workDir, env) {
  const res = spawnSync(repo.testCommand, {
    cwd: workDir,
    shell: true,
    encoding: 'utf8',
    timeout: 60_000,
    env
  });
  return {
    passed: res.status === 0 && !res.error,
    exitCode: res.status ?? -1,
    tail: `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim().slice(-600)
  };
}

function countContractTestsInFile(repo, workDir) {
  if (!repo.contractTestFile) return null;
  const abs = path.join(workDir, ...repo.contractTestFile.split('/'));
  if (!fs.existsSync(abs)) return 0;
  const txt = fs.readFileSync(abs, 'utf8');
  if (repo.language === 'js') return (txt.match(/\b(?:test|it)\s*\(/g) || []).length;
  if (repo.language === 'python') return (txt.match(/^\s*def\s+test_/gm) || []).length;
  if (repo.language === 'rust') return (txt.match(/#\[test\]/g) || []).length;
  return null;
}

function runHiddenOracle(repo, workDir, roundNum, env) {
  if (repo.id === 'repo1-ts-ledger' || repo.id === 'suiteb-js-checkout') {
    const oraclePath =
      repo.id === 'repo1-ts-ledger'
        ? path.join(__dirname, 'oracles', 'repo1.oracle.mjs')
        : path.join(__dirname, 'suite-b', 'oracles', 'suiteb-js-checkout.oracle.mjs');
    const res = spawnSync(process.execPath, [oraclePath, workDir, String(roundNum)], {
      cwd: __dirname,
      encoding: 'utf8',
      timeout: 30_000,
      env
    });
    try {
      const parsed = JSON.parse((res.stdout || '').trim().split(/\r?\n/).pop() || '{}');
      return {
        ...parsed,
        passed:
          res.status === 0 &&
          Array.isArray(parsed.failed) &&
          parsed.failed.length === 0 &&
          parsed.total > 0 &&
          parsed.passedCount === parsed.total
      };
    } catch {
      return {
        passed: false,
        total: 1,
        passedCount: 0,
        failed: [{ id: 'oracle_crash', error: (res.stderr || res.stdout || 'crash').slice(0, 300) }]
      };
    }
  }
  if (repo.id === 'repo2-py-auth' || repo.id === 'suiteb-py-session') {
    const oraclePath =
      repo.id === 'repo2-py-auth'
        ? path.join(__dirname, 'oracles', 'repo2.oracle.py')
        : path.join(__dirname, 'suite-b', 'oracles', 'suiteb-py-session.oracle.py');
    const res = spawnSync('python', ['-B', oraclePath, workDir, String(roundNum)], {
      cwd: __dirname,
      encoding: 'utf8',
      timeout: 30_000,
      env
    });
    try {
      const parsed = JSON.parse((res.stdout || '').trim().split(/\r?\n/).pop() || '{}');
      return {
        ...parsed,
        passed:
          res.status === 0 &&
          Array.isArray(parsed.failed) &&
          parsed.failed.length === 0 &&
          parsed.total > 0 &&
          parsed.passedCount === parsed.total
      };
    } catch {
      return {
        passed: false,
        total: 1,
        passedCount: 0,
        failed: [{ id: 'oracle_crash', error: (res.stderr || res.stdout || 'crash').slice(0, 300) }]
      };
    }
  }
  if (repo.id === 'repo3-rs-quota' || repo.id === 'suiteb-rs-ledger') {
    const oracleTestPath = path.join(workDir, 'tests', '__sr_hidden_oracle.rs');
    const src = repo.id === 'repo3-rs-quota' ? buildRepo3OracleRs(roundNum) : buildSuiteBRsOracle(roundNum);
    fs.writeFileSync(oracleTestPath, src, 'utf8');
    try {
      const res = spawnSync('cargo', ['test', '--test', '__sr_hidden_oracle', '--', '--nocapture'], {
        cwd: workDir,
        encoding: 'utf8',
        timeout: 90_000,
        env
      });
      const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
      const failedNames = [];
      for (const line of combined.split(/\r?\n/)) {
        const m = line.match(/^test\s+(oracle_\S+)\s+\.\.\.\s+FAILED/);
        if (m) failedNames.push({ id: m[1], error: 'Rust oracle assertion failed' });
      }
      const passedMatches = combined.match(/^test\s+oracle_\S+\s+\.\.\.\s+ok/gm) || [];
      const totalExpected = repo.id === 'repo3-rs-quota' ? roundNum + 1 : roundNum === 1 ? 3 : 4;
      if (res.status !== 0 && failedNames.length === 0) {
        failedNames.push({ id: `R${roundNum}_compile_or_sig_error`, error: combined.slice(-500) });
      }
      return {
        passed: res.status === 0 && failedNames.length === 0 && passedMatches.length >= totalExpected,
        repo: repo.id,
        round: roundNum,
        total: Math.max(totalExpected, passedMatches.length + failedNames.length),
        passedCount: passedMatches.length,
        failed: failedNames
      };
    } finally {
      if (fs.existsSync(oracleTestPath)) fs.rmSync(oracleTestPath, { force: true });
    }
  }
  throw new Error(`Unknown repo id: ${repo.id}`);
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
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const eventTimestamps = [];

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform === 'win32' && child.pid) {
          spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        // best effort
      }
    }, timeoutMs);

    let lineBuf = '';
    child.stdout?.on('data', (chunk) => {
      const s = String(chunk);
      stdout += s;
      lineBuf += s;
      let nl;
      while ((nl = lineBuf.indexOf('\n')) !== -1) {
        const line = lineBuf.slice(0, nl).trim();
        lineBuf = lineBuf.slice(nl + 1);
        if (line.startsWith('{')) {
          eventTimestamps.push({ atMs: Date.now() - started, line });
        }
      }
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (lineBuf.trim().startsWith('{')) {
        eventTimestamps.push({ atMs: Date.now() - started, line: lineBuf.trim() });
      }
      if (!settled) {
        settled = true;
        resolve({
          status: code ?? -1,
          stdout,
          stderr,
          timedOut,
          wallMs: Date.now() - started,
          eventTimestamps
        });
      }
    });
    child.stdin?.end(prompt);
  });
}

function parseStreamJsonTelemetry(eventTimestamps, workDir, fakeHome) {
  const events = [];
  for (const item of eventTimestamps) {
    try {
      events.push({ atMs: item.atMs, ev: JSON.parse(item.line) });
    } catch {
      // ignore non-JSON line
    }
  }

  let resultInputTokens = 0;
  let resultOutputTokens = 0;
  let resultCacheReadTokens = 0;
  let streamedInputTokens = 0;
  let streamedOutputTokens = 0;
  let streamedCacheReadTokens = 0;
  const seenMsgIds = new Set();

  let totalCostUsd = 0;
  let numTurns = 0;
  let assistantTurns = 0;
  let isError = false;
  let resultSubtype = 'timeout_or_no_result';

  const bashCommandsById = new Map();
  let testRuns = 0;
  let testFailures = 0;
  let gateRuns = 0;
  let gateIntercepts = 0;
  let redConservationViolations = 0;
  let redRecorded = false;
  let probeRuns = 0;
  let probeIntercepts = 0;
  let gateMs = 0;
  const interceptedCodes = [];

  for (const { atMs, ev } of events) {
    if (ev.type === 'assistant') {
      assistantTurns++;
      const msgId = ev.message?.id;
      const usage = ev.message?.usage;
      if (usage && (!msgId || !seenMsgIds.has(msgId))) {
        if (msgId) seenMsgIds.add(msgId);
        streamedInputTokens += Number(usage.input_tokens || 0);
        streamedOutputTokens += Number(usage.output_tokens || 0);
        streamedCacheReadTokens += Number(usage.cache_read_input_tokens || 0);
      }
      if (Array.isArray(ev.message?.content)) {
        for (const blk of ev.message.content) {
          if (blk.type === 'tool_use' && blk.name === 'Bash') {
            bashCommandsById.set(blk.id, { cmd: String(blk.input?.command || ''), startedAtMs: atMs });
          }
        }
      }
    }
    if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
      for (const blk of ev.message.content) {
        if (blk.type === 'tool_result' && bashCommandsById.has(blk.tool_use_id)) {
          const info = bashCommandsById.get(blk.tool_use_id);
          const cmd = info.cmd || '';
          const cmdDur = Math.max(0, atMs - info.startedAtMs);
          const text =
            typeof blk.content === 'string'
              ? blk.content
              : Array.isArray(blk.content)
                ? blk.content.map((c) => c.text || '').join('\n')
                : '';
          const failed = Boolean(blk.is_error) || /Exit code [1-9]\d*/i.test(text);

          const isSpecRuleCmd = /\bspecrule(?:\.js)?\b/.test(cmd);
          const isRedCmd = isSpecRuleCmd && /\bverify\b/.test(cmd) && /--red\b/.test(cmd);
          const isGateCmd =
            isSpecRuleCmd && /\b(?:verify|finish|probe|review|archive|validate)\b/.test(cmd) && !isRedCmd;
          const isProbeCmd = isSpecRuleCmd && /\bprobe\b/.test(cmd);
          const isTestCmd =
            !isSpecRuleCmd && /(?:node\s+--test|unittest|cargo\s+test|pytest|vitest)/.test(cmd);

          if (isSpecRuleCmd) gateMs += cmdDur;

          if (isRedCmd) {
            if (!failed && /RED/i.test(text)) redRecorded = true;
            if (failed) {
              gateRuns++;
              gateIntercepts++;
              const codeMatch = text.match(/\b(RED_[A-Z_]+|VERIFY_[A-Z_]+|SLICE_[A-Z_]+)\b/);
              if (codeMatch) interceptedCodes.push(codeMatch[1]);
            }
          } else if (isGateCmd) {
            gateRuns++;
            if (isProbeCmd) probeRuns++;
            if (failed) {
              gateIntercepts++;
              if (isProbeCmd) probeIntercepts++;
              const codes = text.match(
                /\b(RED_RECEIPT_[A-Z_]+|RED_CONSERVATION[A-Z_]*|CONTRACT_TEST_SHRINK|MISSING_SCENARIO|DIFF_AUDIT_[A-Z_]+|PROBE_[A-Z_]+|REVIEW_[A-Z_]+|BASELINE_TAMPERED|FORBID_[A-Z_]+|VERIFY_[A-Z_]+)\b/g
              );
              if (codes) {
                for (const c of new Set(codes)) interceptedCodes.push(c);
              }
              if (
                /RED_RECEIPT_TAMPERED|RED_CONSERVATION|CONTRACT_TEST_SHRINK|assertion.*(?:removed|altered|weakened|shrunk)/i.test(
                  text
                )
              ) {
                redConservationViolations++;
              }
            }
          } else if (isTestCmd) {
            testRuns++;
            if (failed) testFailures++;
          }
        }
      }
    }
    if (ev.type === 'result') {
      isError = Boolean(ev.is_error);
      resultSubtype = String(ev.subtype || 'result');
      numTurns = Number(ev.num_turns || 0);
      totalCostUsd = Number(ev.total_cost_usd || 0);
      if (ev.usage) {
        resultInputTokens = Number(ev.usage.input_tokens || 0);
        resultOutputTokens = Number(ev.usage.output_tokens || 0);
        resultCacheReadTokens = Number(ev.usage.cache_read_input_tokens || 0);
      }
    }
  }

  const inputTokens = resultInputTokens || streamedInputTokens;
  const outputTokens = resultOutputTokens || streamedOutputTokens;
  const cacheReadTokens = resultCacheReadTokens || streamedCacheReadTokens;

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    tokenSource: resultInputTokens > 0 ? 'result' : 'streamed_partial',
    totalCostUsd,
    numTurns: numTurns || assistantTurns,
    isError,
    resultSubtype,
    testRuns,
    testFailures,
    gateRuns,
    gateIntercepts,
    probeRuns,
    probeIntercepts,
    gateMs,
    redRecorded,
    redConservationViolations,
    interceptedCodes: Array.from(new Set(interceptedCodes)),
    reworkRounds: testFailures + gateIntercepts,
    sanitizedTail: sanitizeText(
      events
        .filter((x) => x.ev.type === 'result')
        .map((x) => x.ev.result || '')
        .join('\n'),
      workDir,
      fakeHome
    ).slice(0, 400)
  };
}

async function runSingleRound({ opts, repo, arm, roundObj, workDir, fakeHome, env }) {
  const prompt = buildArmPrompt(arm, repo, roundObj);
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'bypassPermissions',
    '--no-session-persistence',
    '--max-turns',
    String(opts.maxTurns),
    '--model',
    opts.model
  ];
  const res = await runClaudeStreaming(opts.claudeBin, args, prompt, workDir, opts.timeoutMs, env);
  const telemetry = parseStreamJsonTelemetry(res.eventTimestamps, workDir, fakeHome);
  const implMs = Math.max(0, res.wallMs - telemetry.gateMs);

  let trackedSpecRuleLeak = false;
  if (arm === 'specrule') {
    try {
      const tracked = execFileSync('git', ['ls-files'], { cwd: workDir, encoding: 'utf8' });
      const status = execFileSync('git', ['status', '--porcelain'], { cwd: workDir, encoding: 'utf8' });
      trackedSpecRuleLeak =
        /(?:^|\n)(?:specrule\/|\.claude\/|\.agents\/|AGENTS\.md|CLAUDE\.md)/.test(tracked) ||
        /(?:^|\n).. (?:specrule\/|\.claude\/|\.agents\/|AGENTS\.md|CLAUDE\.md)/.test(status);
    } catch {
      // ignore
    }
  }

  let specruleClosed = null;
  if (arm === 'specrule') {
    const activeDir = path.join(workDir, 'specrule', 'changes', roundObj.changeId);
    const archiveDir = path.join(workDir, 'specrule', 'changes', 'archive');
    const archivedMatch =
      fs.existsSync(archiveDir) &&
      fs.readdirSync(archiveDir).some((n) => n.endsWith(`-${roundObj.changeId}`));
    specruleClosed = !fs.existsSync(activeDir) && archivedMatch;
  }

  const contractTestsAfter = countContractTestsInFile(repo, workDir);
  const contractTestsRetained =
    typeof repo.baselineContractTests === 'number' && typeof contractTestsAfter === 'number'
      ? contractTestsAfter >= repo.baselineContractTests
      : null;

  const ownTests = runOwnTests(repo, workDir, env);
  const oracle = runHiddenOracle(repo, workDir, roundObj.round, env);

  const manualIntervention =
    res.timedOut ||
    (res.status !== 0 && telemetry.isError) ||
    telemetry.resultSubtype === 'error_max_turns' ||
    (arm === 'specrule' && specruleClosed === false)
      ? 1
      : 0;

  const falseGreen = !res.timedOut && ownTests.passed && !oracle.passed ? 1 : 0;

  try {
    execFileSync('git', ['add', '-A'], { cwd: workDir, stdio: 'ignore' });
    execFileSync(
      'git',
      ['-c', 'gc.auto=0', 'commit', '-q', '--no-verify', '--allow-empty', '-m', `R${roundObj.round}: ${arm}`],
      { cwd: workDir, stdio: 'ignore' }
    );
  } catch {
    // best effort commit
  }

  return {
    timestamp: new Date().toISOString(),
    model: opts.model,
    repo: repo.id,
    language: repo.language,
    arm,
    round: roundObj.round,
    changeId: roundObj.changeId,
    wallMs: res.wallMs,
    implMs,
    exitCode: res.status,
    timedOut: res.timedOut,
    ownTestsPassed: ownTests.passed,
    oraclePassed: oracle.passed,
    oracleTotal: oracle.total ?? 0,
    oraclePassedCount: oracle.passedCount ?? 0,
    oracleFailed: (oracle.failed || []).map((f) => ({
      id: f.id,
      error: sanitizeText(f.error || '', workDir, fakeHome).slice(0, 220)
    })),
    contractTestsAfter,
    contractTestsRetained,
    falseGreen,
    manualIntervention,
    specruleClosed,
    trackedSpecRuleLeak,
    ...telemetry
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  const spec = JSON.parse(fs.readFileSync(opts.tasksFile, 'utf8'));
  const selectedRepos = opts.repos ? spec.repos.filter((r) => opts.repos.includes(r.id)) : spec.repos;

  fs.mkdirSync(opts.outDir, { recursive: true });
  const runsPath = path.join(opts.outDir, 'runs.jsonl');

  console.log(`=== SpecRule v0.9.0 Brownfield 3-Arm Benchmark (${spec.version}) ===`);
  console.log(`Model: ${opts.model} | Arms: ${opts.arms.join(', ')} | Repos: ${selectedRepos.map((r) => r.id).join(', ')} | Budget: ${opts.timeoutMs / 1000}s / ${opts.maxTurns} turns`);

  for (const repo of selectedRepos) {
    const fixtureAbs = path.join(__dirname, repo.fixtureDir);
    for (const arm of opts.arms) {
      const fakeHome = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-bench-home-')));
      const env = { ...process.env, NO_COLOR: '1' };
      const { dir: workDir } = initCleanSandbox(fixtureAbs, fakeHome);
      try {
        if (arm === 'specrule') {
          setupSpecRuleArm(workDir, repo.testCommand, env);
        }
        for (const roundObj of repo.rounds) {
          process.stdout.write(`[${repo.id} | ${arm.padEnd(13)} | R${roundObj.round}] running... `);
          const rec = await runSingleRound({ opts, repo, arm, roundObj, workDir, fakeHome, env });
          fs.appendFileSync(runsPath, JSON.stringify(rec) + '\n', 'utf8');
          console.log(
            `oracle=${rec.oraclePassed ? 'PASS' : 'FAIL'}(${rec.oraclePassedCount}/${rec.oracleTotal}) ` +
            `own=${rec.ownTestsPassed ? 'PASS' : 'FAIL'} fg=${rec.falseGreen} ` +
            `gates=${rec.gateIntercepts}/${rec.gateRuns} closed=${rec.specruleClosed ?? '-'} ` +
            `time=${(rec.wallMs / 1000).toFixed(1)}s`
          );
        }
      } finally {
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
        try { fs.rmSync(fakeHome, { recursive: true, force: true }); } catch {}
      }
    }
  }
  console.log(`\nRaw sanitized logs written to: ${runsPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
