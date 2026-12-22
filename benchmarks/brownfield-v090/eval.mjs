#!/usr/bin/env node
/**
 * Deterministic Evaluator for SpecRule v0.9.0 Brownfield 3-Arm Benchmarks (Suite A & Suite B).
 * Computes all required metrics strictly from raw sanitized `runs.jsonl` logs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const runsPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(__dirname, 'results', 'runs.jsonl');
const summaryOutPath = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.join(path.dirname(runsPath), 'summary.json');

if (!fs.existsSync(runsPath)) {
  console.error(`Runs log not found: ${runsPath}`);
  process.exit(1);
}

const records = fs
  .readFileSync(runsPath, 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const latestMap = new Map();
for (const rec of records) {
  latestMap.set(`${rec.repo}::${rec.arm}::${rec.round}`, rec);
}
const rows = Array.from(latestMap.values());
const maxRound = Math.max(...rows.map((r) => Number(r.round || 1)), 1);

const arms = ['bare', 'openspec-lite', 'specrule'];
const byArm = {};

for (const arm of arms) {
  const subset = rows.filter((r) => r.arm === arm);
  const totalRounds = subset.length;
  const oraclePassedRounds = subset.filter((r) => r.oraclePassed).length;
  const oracleChecksTotal = subset.reduce((s, r) => s + Number(r.oracleTotal || 0), 0);
  const oracleChecksPassed = subset.reduce((s, r) => s + Number(r.oraclePassedCount || 0), 0);
  const ownPassedRounds = subset.filter((r) => r.ownTestsPassed).length;
  const falseGreenCount = subset.reduce((s, r) => s + (r.falseGreen ? 1 : 0), 0);
  const reworkRoundsTotal = subset.reduce((s, r) => s + Number(r.reworkRounds || 0), 0);
  const gateRunsTotal = subset.reduce((s, r) => s + Number(r.gateRuns || 0), 0);
  const gateInterceptsTotal = subset.reduce((s, r) => s + Number(r.gateIntercepts || 0), 0);
  const redConservationViolations = subset.reduce((s, r) => s + Number(r.redConservationViolations || 0), 0);
  const redRecordedCount = subset.filter((r) => r.redRecorded).length;
  const manualInterventions = subset.reduce((s, r) => s + Number(r.manualIntervention || 0), 0);
  const timedOutCount = subset.filter((r) => r.timedOut).length;
  const totalInputTokens = subset.reduce((s, r) => s + Number(r.inputTokens || 0), 0);
  const totalOutputTokens = subset.reduce((s, r) => s + Number(r.outputTokens || 0), 0);
  const totalCacheReadTokens = subset.reduce((s, r) => s + Number(r.cacheReadTokens || 0), 0);
  const totalCostUsd = subset.reduce((s, r) => s + Number(r.totalCostUsd || 0), 0);
  const totalWallMs = subset.reduce((s, r) => s + Number(r.wallMs || 0), 0);
  const totalGateMs = subset.reduce((s, r) => s + Number(r.gateMs || 0), 0);
  const trackedLeaks = subset.filter((r) => r.trackedSpecRuleLeak).length;
  const finalSubset = subset.filter((r) => r.round === maxRound);
  const finalOraclePass = finalSubset.filter((r) => r.oraclePassed).length;
  const contractChecks = subset.filter((r) => typeof r.contractTestsRetained === 'boolean');
  const contractRetained = contractChecks.filter((r) => r.contractTestsRetained).length;
  const regressionsCaught = subset.reduce((s, r) => {
    const priorFails = (r.oracleFailed || []).filter((f) => {
      const m = String(f.id || '').match(/^R(\d+)/);
      return m && Number(m[1]) < r.round;
    });
    return s + priorFails.length;
  }, 0);

  byArm[arm] = {
    totalRounds,
    oraclePassedRounds,
    oraclePassRatePct: totalRounds ? Number(((oraclePassedRounds / totalRounds) * 100).toFixed(1)) : 0,
    oracleChecksPassed,
    oracleChecksTotal,
    oracleCheckRatePct: oracleChecksTotal
      ? Number(((oracleChecksPassed / oracleChecksTotal) * 100).toFixed(1))
      : 0,
    finalRoundCumulativePass: `${finalOraclePass}/${finalSubset.length}`,
    ownPassedRounds,
    contractTestsRetained: contractChecks.length > 0 ? `${contractRetained}/${contractChecks.length}` : 'N/A',
    metrics: {
      reworkRoundsTotal,
      reworkRoundsAvg: totalRounds ? Number((reworkRoundsTotal / totalRounds).toFixed(2)) : 0,
      gateInterceptsTotal,
      gateRunsTotal,
      gateInterceptRatePct: gateRunsTotal
        ? Number(((gateInterceptsTotal / gateRunsTotal) * 100).toFixed(1))
        : 0,
      falseGreenCount,
      priorRoundRegressions: regressionsCaught,
      redRecordedCount,
      redConservationViolations,
      manualInterventions,
      timedOutCount,
      totalInputTokens,
      totalOutputTokens,
      totalCacheReadTokens,
      totalCostUsd: Number(totalCostUsd.toFixed(4)),
      avgWallSec: totalRounds ? Number((totalWallMs / totalRounds / 1000).toFixed(1)) : 0,
      avgGateSec: totalRounds ? Number((totalGateMs / totalRounds / 1000).toFixed(1)) : 0,
      totalWallSec: Number((totalWallMs / 1000).toFixed(1))
    },
    trackedLeaks,
    failures: subset
      .filter((r) => !r.oraclePassed || r.manualIntervention > 0)
      .map((r) => ({
        repo: r.repo,
        round: r.round,
        ownTestsPassed: r.ownTestsPassed,
        falseGreen: Boolean(r.falseGreen),
        timedOut: Boolean(r.timedOut),
        specruleClosed: r.specruleClosed,
        oracleFailed: r.oracleFailed
      }))
  };
}

const summary = {
  generatedAt: new Date().toISOString(),
  models: Array.from(new Set(rows.map((r) => r.model))),
  repos: Array.from(new Set(rows.map((r) => r.repo))),
  maxRound,
  totalRecords: rows.length,
  byArm
};

fs.writeFileSync(summaryOutPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');

console.log('\n=== Deterministic Benchmark Summary ===');
console.log(
  '| Arm | Round Oracle Pass | Oracle Checks | Final Cumul. | False-Green | Regressions | Gate Intercepts | Manual/TO | Avg Wall (Gate) | Tokens (in+out) |'
);
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const arm of arms) {
  const a = byArm[arm];
  const m = a.metrics;
  console.log(
    `| ${arm} | ${a.oraclePassedRounds}/${a.totalRounds} (${a.oraclePassRatePct}%) | ${a.oracleChecksPassed}/${a.oracleChecksTotal} (${a.oracleCheckRatePct}%) | ${a.finalRoundCumulativePass} | ${m.falseGreenCount} | ${m.priorRoundRegressions} | ${m.gateInterceptsTotal}/${m.gateRunsTotal} (${m.gateInterceptRatePct}%) | ${m.manualInterventions} (${m.timedOutCount} TO) | ${m.avgWallSec}s (${m.avgGateSec}s) | ${m.totalInputTokens + m.totalOutputTokens} |`
  );
}
console.log(`\nSummary saved to: ${summaryOutPath}`);
