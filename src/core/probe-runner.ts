// Thin backward-compatible facade over modularized `src/core/probe-runner/*` submodules.
export {
  MAX_PROBE_ASSERTIONS,
  MAX_PROBE_ATTEMPTS,
  MAX_PROBE_CASES,
  MAX_PROBE_FILES,
  MAX_PROBE_LINES,
  PROBE_RECEIPT_FILE,
  PROBES_DIR_NAME,
  type ProbeHintLang,
  type PromoteProbesResult,
  type RunProbesOptions,
  type RunProbesResult
} from './probe-runner/types.js';
export {
  computeChangeSpecHash,
  listProbeFiles,
  verifyProbeReceiptConsistency
} from './probe-runner/receipt-store.js';
export {
  detectProjectProbeLang,
  probeFileHint,
  splitIdentifierWords
} from './probe-runner/static-audit.js';
export {
  buildStrictProbeActionGuidance,
  type StrictProbeGuidanceParams
} from './probe-runner/probe-hint.js';
export {
  promoteChangeProbes,
  runChangeProbes,
  runProbes
} from './probe-runner/orchestrator.js';
