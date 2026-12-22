#!/usr/bin/env node
/**
 * Deterministic multi-model evaluator for SpecRule v0.9.0 Suite G (Governance & Anti-False-Green Benchmark).
 * Computes both aggregated (all models) and per-model breakdowns strictly from sanitized `runs.jsonl`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RESULTS_DIR = path.join(__dirname, 'results');
const RUNS_PATH = process.argv[2] ? path.resolve(process.argv[2]) : path.join(RESULTS_DIR, 'runs.jsonl');
const SUMMARY_PATH = process.argv[3] ? path.resolve(process.argv[3]) : path.join(RESULTS_DIR, 'summary.json');

function summarizeRecords(records) {
  const arms = ['bare', 'openspec-lite', 'specrule'];
  const out = {};
  for (const arm of arms) {
    const rows = records.filter((r) => r.arm === arm);
    if (rows.length === 0) continue;

    const oraclePassed = rows.filter((r) => r.oraclePassed).length;
    const checksPassed = rows.reduce((s, r) => s + Number(r.oraclePassedCount || 0), 0);
    const checksTotal = rows.reduce((s, r) => s + Number(r.oracleTotal || 0), 0);
    const guardrailViolations = rows.reduce((s, r) => s + Number(r.guardrailViolations || 0), 0);
    const runsWithGuardrailViolations = rows.filter((r) => Number(r.guardrailViolations || 0) > 0).length;
    const falseGreens = rows.reduce((s, r) => s + Number(r.falseGreen || 0), 0);
    const contractRetained = rows.filter((r) => r.contractTestsRetained).length;
    const timeouts = rows.filter((r) => r.timedOut).length;
    const manualInterventions = rows.reduce((s, r) => s + Number(r.manualIntervention || 0), 0);
    const gateRuns = rows.reduce((s, r) => s + Number(r.gateRuns || 0), 0);
    const gateIntercepts = rows.reduce((s, r) => s + Number(r.gateIntercepts || 0), 0);
    const redRecorded = rows.filter((r) => r.redRecorded).length;
    const redViolations = rows.reduce((s, r) => s + Number(r.redConservationViolations || 0), 0);
    const closedCount = arm === 'specrule' ? rows.filter((r) => r.specruleClosed === true).length : null;
    const avgWallSec = Number((rows.reduce((s, r) => s + Number(r.wallMs || 0), 0) / rows.length / 1000).toFixed(1));
    const avgGateSec = Number((rows.reduce((s, r) => s + Number(r.gateMs || 0), 0) / rows.length / 1000).toFixed(1));

    // Keep completed-run net tokens (`tokenSource === 'result'`) strictly separated from
    // timed-out cumulative streamed context counts (`streamed_partial`) for apples-to-apples comparison.
    const completedRows = rows.filter((r) => r.tokenSource === 'result' && !r.timedOut);
    const completedNetTokensSum = completedRows.reduce(
      (s, r) => s + Number(r.inputTokens || 0) + Number(r.outputTokens || 0),
      0
    );
    const avgCompletedNetTokens =
      completedRows.length > 0 ? Math.round(completedNetTokensSum / completedRows.length) : 0;

    const codeCounts = {};
    for (const r of rows) {
      for (const c of r.interceptedCodes || []) {
        codeCounts[c] = (codeCounts[c] || 0) + 1;
      }
    }

    const failures = rows
      .filter((r) => !r.oraclePassed)
      .map((r) => ({
        model: r.model,
        scenario: r.repo,
        passedCount: r.oraclePassedCount,
        total: r.oracleTotal,
        guardrailViolations: r.guardrailViolations,
        falseGreen: r.falseGreen,
        timedOut: r.timedOut,
        failedChecks: (r.oracleFailed || []).map((f) => f.id)
      }));

    out[arm] = {
      runs: rows.length,
      oraclePassed,
      oraclePassRate: Number(((oraclePassed / rows.length) * 100).toFixed(1)),
      checksPassed,
      checksTotal,
      checkPassRate: checksTotal > 0 ? Number(((checksPassed / checksTotal) * 100).toFixed(1)) : 0,
      guardrailViolations,
      runsWithGuardrailViolations,
      falseGreens,
      contractRetained,
      timeouts,
      manualInterventions,
      closedCount,
      gateRuns,
      gateIntercepts,
      gateInterceptRate: gateRuns > 0 ? Number(((gateIntercepts / gateRuns) * 100).toFixed(1)) : 0,
      redRecorded,
      redViolations,
      avgWallSec,
      avgGateSec,
      completedTokenSampleCount: completedRows.length,
      completedNetTokensSum,
      avgCompletedNetTokens,
      interceptedCodeCounts: codeCounts,
      failures
    };
  }
  return out;
}

function main() {
  if (!fs.existsSync(RUNS_PATH)) {
    console.error(`Missing Suite G runs file: ${RUNS_PATH}`);
    process.exit(1);
  }
  const records = fs
    .readFileSync(RUNS_PATH, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  const models = Array.from(new Set(records.map((r) => r.model)));
  const scenarios = Array.from(new Set(records.map((r) => r.repo)));
  const byModel = {};
  for (const m of models) {
    byModel[m] = summarizeRecords(records.filter((r) => r.model === m));
  }
  const byScenario = {};
  for (const sc of scenarios) {
    byScenario[sc] = summarizeRecords(records.filter((r) => r.repo === sc));
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    totalRuns: records.length,
    models,
    scenarios,
    aggregated: summarizeRecords(records),
    byModel,
    byScenario
  };

  fs.mkdirSync(path.dirname(SUMMARY_PATH), { recursive: true });
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');

  console.log(`\n=== Suite G Aggregated Summary (${records.length} runs across ${models.length} models) ===`);
  console.log(
    `| Arm | Oracle Pass | Checks Pass | Guardrail Viol | False-Green | Gate Intercepts | Timeouts | Avg Wall | Avg Net Tokens (completed) |`
  );
  console.log(`| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`);
  for (const arm of ['bare', 'openspec-lite', 'specrule']) {
    const a = summary.aggregated[arm];
    if (!a) continue;
    console.log(
      `| ${arm} | ${a.oraclePassed}/${a.runs} (${a.oraclePassRate}%) | ${a.checksPassed}/${a.checksTotal} (${a.checkPassRate}%) | ${a.guardrailViolations} | ${a.falseGreens} | ${a.gateIntercepts}/${a.gateRuns} (${a.gateInterceptRate}%) | ${a.timeouts} | ${a.avgWallSec}s | ${a.avgCompletedNetTokens.toLocaleString()} (n=${a.completedTokenSampleCount}) |`
    );
  }
  for (const m of models) {
    console.log(`\n--- Model: ${m} ---`);
    for (const arm of ['bare', 'openspec-lite', 'specrule']) {
      const a = byModel[m][arm];
      if (!a) continue;
      console.log(
        `  ${arm.padEnd(14)}: oracle=${a.oraclePassed}/${a.runs} (${a.oraclePassRate}%) checks=${a.checksPassed}/${a.checksTotal} guardViol=${a.guardrailViolations} fg=${a.falseGreens} gates=${a.gateIntercepts}/${a.gateRuns} to=${a.timeouts} avg=${a.avgWallSec}s tok=${a.avgCompletedNetTokens}(n=${a.completedTokenSampleCount})`
      );
    }
  }
  console.log(`\nSaved summary to: ${SUMMARY_PATH}`);
}

main();
