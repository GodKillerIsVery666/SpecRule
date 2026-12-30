# Proposal: v0.14.0 Round 3 Closure — Strict Anchored Stray Probe Filter & Win32 Path Normalization

## Why
第三轮四模型终审中 `cc-fable52-v140`（Claude Fable 5.2）精准发现 `risk-rules.ts:38` 的保留探针正则未做完整扩展名锚定，导致 `src/.probes/__sr_probe_evil.ts`、`src/.probes/.probe-anything.ts`、`src/.probes/__sr_probe_evil.rs` 等仍可能误判为非生产文件；同时 Fable 5.2 与 Opus 5.6 分别提示 `module-mismatch.ts` 在 Windows 下需剥离 `\\?\` 长路径前缀并覆盖反斜杠根相对/UNC 路径。

## What Changes
- **Capability `spec-engine`**: 移除 `risk-rules.ts:38` 宽泛正则，改为 `isStrayReservedProbeArtifactPath` 直接复用 `PROBE_FILE_REGEX` / `PROBE_RECEIPT_FILE` 单一真源，仅豁免非源码根目录下 `.probes/` 直接子项中的严格锚定探针产物；在 `module-mismatch.ts` 剥离 Win32 `\\?\` 长路径前缀并识别反斜杠根相对/UNC `.csproj` 目标。
- **Target files**: `src/core/review-planner/risk-rules.ts`, `src/core/probe-runner/module-mismatch.ts`, `tests/v0140-rt-round3-probes-closure.test.ts`。
