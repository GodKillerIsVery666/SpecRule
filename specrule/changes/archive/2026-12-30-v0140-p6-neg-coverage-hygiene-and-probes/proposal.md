# 提案：P6 战后第二波次 — 防伪 HTTP 负向覆盖、不变量去重巡检、探针加固与 Gate A 短路

- **背景**：四模型 P6 战后圆桌一致确认需补齐 HTTP 4xx/5xx 负向断言（含同文件 1-hop 校验辅助函数）与 Rust 永真式拦截、只读近似重复不变量巡检、探针 basename 旁路封堵、Cargo `Doc-tests`/`--workspace` 精准度、同语言族别名保留与 Gate A 失败短路 Gate B。
- **范围**：`src/core/traceability/`、`src/commands/doctor-spec-index.ts`、`src/core/probe-runner/static-audit.ts`、`src/core/probe-runner/rust-probe.ts`、`src/core/spec-index/store-sync.ts`、`src/core/verifier.ts`、`src/commands/verify/helpers.ts`。
- **边界**：沿用 `tdd-verification`、`probe-runners`、`spec-engine` 既有活规范，绝不引入运行时依赖、绝不削弱任何 fail-closed 门禁，全部模块化 `.ts` 严守 `<= 700` 行与零环依赖。
