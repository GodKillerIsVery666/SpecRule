# Delta Specification: spec-engine

> 增量说明：遵循现有 `specrule/specs/spec-engine/spec.md` 与 `specrule/specs/tdd-verification/spec.md` 全部既有不变量，仅追加 Wave 8 超长程实战发现的 4 项精准度与交互修复。

## ADDED Requirements

### Requirement: Monorepo 规范雷达去噪与跨域召回守恒
`spec-index` 关键词提取与匹配 MUST 过滤 Monorepo 容器目录词（`packages`/`crates`/`apps`/`pkg`/`cmd`/`internal`/`workspace`/`libs` 等），对反引号内的文件路径仅提取完整路径与文件主干（文件主干为通用名如 `index`/`mod`/`main` 时保留最近非通用父目录，同时排除无协议 MIME 串如 `application/json`），且对已有精确归属的具体目标文件仅以文件主干与完整路径参与弱关键词匹配，不得阻断跨域契约引用、符号引用与护栏作用域。

#### Scenario [S1]: Monorepo 共享目录不污染无关活规范且保留跨域契约召回
- **GIVEN** 多个活规范分别引用 `packages/admin-api/src/auth.ts`、`packages/admin-api/src/reporting.ts`、`packages/auth/src/index.ts` 与 `application/json`
- **WHEN** 重建索引并对 `packages/admin-api/src/reporting.ts` 执行 `querySpecContext` 与 `findUncoveredSpecWarnings`
- **THEN** 仅命中真实归属活规范及显式跨域引用者（不因 `packages`/`crates`/`admin`/`api` 误命中无关活规范），混合查询 `[owned, unowned]` 与 `packages/auth/src/index.ts` 的 `auth` 语义均完整保留

### Requirement: TDD RED 既有顶层测试垫片的多重集无损放行
`recordRedReceipt` 与 `verifyRedReceiptAtGreen` MUST 在 `outsideSkeleton` 保持一致的前提下，按多重集（`reason + statement` 计数）且经 `outsideSkeleton` 交叉验证放行 RED 阶段即已存在的合法顶层测试垫片（如 `const test = nodeTest as EachShim; test.each = ...`），同时 100% 拦截 GREEN 阶段新增、复制或改写的顶层遮蔽/重绑定/猴子补丁，以及篡改收据或旧版无基线收据。

#### Scenario [S2]: 既有 `test.each` 垫片追加测试通过且新增/复制/篡改遮蔽全量拦截
- **GIVEN** 测试文件在 RED 阶段已含 `const test = nodeTest as EachShim` 与 `test.each = ...`
- **WHEN** GREEN 阶段仅追加新测试块并实现生产代码，对比新增重复声明、改写垫片或伪造收据
- **THEN** 合法追加返回 `valid: true`，而重复声明、新增重绑定、改写垫片、无基线旧收据或伪造基线均 fail-closed 返回 `valid: false`

### Requirement: Pure MCP `specrule_new` 与 `TASKS_INCOMPLETE` 契约兼容引导
`specrule_new` MUST 保持既有 `noTasks` 可选默认语义与 CLI 对齐，并在工具描述与创建了 `tasks.md` 的成功响应（不含 `quick` 或 `noTasks: true`）以及 `TASKS_INCOMPLETE` 错误 `next` 字段中给出可执行指引。

#### Scenario [S3]: `specrule_new` 契约守恒与 `tasks.md` 精准提示
- **GIVEN** 通过 MCP 工具定义与执行器调用 `specrule_new`（分别测试 `full` 默认、`full + noTasks: true`、`quick`）及 `TASKS_INCOMPLETE` 错误提取
- **WHEN** 检查响应 `createdFiles` 与 `next`
- **THEN** `full` 默认仍生成 `tasks.md` 并附带勾选/跳过指引，`quick` 与 `noTasks: true` 不附带 `tasks.md` 提示，`TASKS_INCOMPLETE` 返回可执行 `next`

### Requirement: `RENAMED Requirements` 解析报错明确边界与标准示例
`parseDeltaSpec` 在 `## RENAMED Requirements` 中遇到不可解析行（如需求标题、正文或 `#### Scenario:`）时 MUST 保留既有错误前缀并明确说明仅应写 `- FROM:` / `- TO:` 成对条目且正文修改须移至 `## MODIFIED Requirements`。

#### Scenario [S4]: `RENAMED` 报错清晰提示边界且不破坏既有合法语法
- **GIVEN** `## RENAMED Requirements` 内误写 `### Requirement:` 或正文，对比合法 `- FROM: ### Requirement: Old` / `- TO: ### Requirement: New` + `### Invariant:`
- **WHEN** 调用 `parseDeltaSpec`
- **THEN** 错误信息保留既有前缀并包含 `## MODIFIED Requirements` 与 `- FROM:`/`- TO:` 示例，合法语法 0 报错解析

### Invariant: Wave 8 精准度与交互修补不得削弱既有安全门禁与公开契约
- 绝不得因 Monorepo 去噪漏检真实跨域契约引用、符号引用或护栏作用域；绝不得因基线测试垫片放行引入多重集重复声明或篡改收据白名单绕过；绝不得擅自翻转 `specrule_new` 的 `noTasks` 默认契约。
