# Delta Specification: probe-runners

## ADDED Requirements

### Requirement: STRICT 探针 `specHash` 重绑免死锁与失败计数防绕过
`runChangeProbes`（`src/core/probe-runner/orchestrator.ts`）在校验 `MAX_PROBE_ATTEMPTS` 时 MUST 区分「通过后因 `spec.md` 更新触发 `specHash` 变更的重绑」与「失败探针的循环改写」：
- 当上一回执 `codeFingerprint === fpBefore` 且 `exitCode === 0` 且 `specHash !== audit.specHash` 时，允许重置该新 `specHash` 的尝试计数（消除 `finish` 要求重跑 `probe` 而 `probe` 报 2 次上限的 Catch-22 死锁）。
- 当上一回执 `exitCode !== 0`（失败）或 `specHash` 未变时，MUST 严格保留基于 `codeFingerprint` 的尝试计数，绝不允许通过修改 `spec.md` 绕过 `MAX_PROBE_ATTEMPTS` 2 次上限。
- 同时 `verifyCargoProbeExecution` 在收到显式 `stderrOutput`（含空串）时 MUST 强制校验 `stderr` 含 `Running ...tests/<stem>.rs (`；`module-mismatch.ts` MUST 支持 `-pl !:mod` 嵌套排除与 `-f <parent>/pom.xml -pl :mod` 作用域匹配；`isProbeCommandCompatibleWithStack(..., 'rust')` MUST 拒绝 `node`/`deno`/`tsx`/`ts-node`/`ruby`/`php`。

#### Scenario [S1]: 通过探针后修订 `spec.md`（`specHash` 变化）可正常重跑 `specrule probe` 并消除死锁
- **GIVEN** 某变更在相同 `codeFingerprint` 下已通过 2 次 `specrule probe`（`exitCode: 0`, `attempts: 2`），随后更新 `spec.md` 导致 `specHash` 改变
- **WHEN** 重新执行 `specrule probe <id>`
- **THEN** 允许重新执行并签发绑定新 `specHash` 的通过回执（`attempts: 1`, `exitCode: 0`），不再死锁报 `Reached hard limit of 2 probe attempt(s)`

#### Scenario [S2]: 失败探针修改 `spec.md` 绝不得重置 `MAX_PROBE_ATTEMPTS`，且空 `stderr` 伪造与 `-pl !:mod`/异构栈均被拦阻
- **GIVEN** 某变更在相同 `codeFingerprint` 下已连续失败 2 次 `specrule probe`（`exitCode !== 0`, `attempts: 2`）并修改 `spec.md` 企图重置次数；以及空 `stderr` 的 Cargo stdout 伪造输出、Maven `-pl !:service-a` / `-f parent/pom.xml -pl :service-a`、Rust 下 `node --test` / `tsx`
- **WHEN** 执行 `specrule probe`、`verifyCargoProbeExecution`、`assertProbeDirMatchesConfiguredCommand` 与 `isProbeCommandCompatibleWithStack`
- **THEN** 失败探针修改 `spec.md` 仍被 `PROBE_INVALID` 硬拦；空 `stderr` 伪造返回 `ok: false`；`-pl !:service-a` 拦截 `modules/service-a/src/test/java`、`-f parent/pom.xml -pl :service-a` 放行 `parent/modules/service-a/src/test/java` 且拦截 `other/service-a/src/test/java`；`node`/`deno`/`tsx`/`ruby`/`php` 在 `'rust'` 栈返回 `false`

### Invariant: 失败探针（`exitCode !== 0`）的 `MAX_PROBE_ATTEMPTS` 上限严禁因 `spec.md` 改动而重置；仅 `exitCode === 0` 且 `specHash` 真实变化时允许重绑。
