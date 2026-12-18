## ADDED Requirements

### Requirement: Verification Trust Display, Safe Config Normalization, Accurate Fingerprinting, and Finish/Hook Consistency
`specrule finish` SHALL display repository verification commands before interactive trust prompts (catching store errors with exit code 3), persist `--allow-no-red` waivers only after non-RED gates pass and only when RED is not already valid, honor `workflow.requireTdd: false`, and propagate hang exit codes `124`/`125`. Config detection SHALL emit `bun run <script>` for Bun repos and strip non-array `riskGlobs`/`quickForbiddenPaths`. Fingerprinting SHALL hash quick-mode top-level `spec.md`, guard disk cache against same-millisecond same-size mutations and space-padded paths, and `session-start.mjs` SHALL scan all changes for `STALE_CHANGE` before truncating display.

#### Scenario [H9]: `finish` 交互式授信前必须打印待执行命令并在信任存储失败时返回 exit 3，且尊重 `requireTdd: false` 与超时退出码 124/125
- **GIVEN** 配置了验证命令或将 `workflow.requireTdd` 设为 `false` 的活跃变更
- **WHEN** 执行 `specrule finish` 触发授信失败、配置了 `requireTdd: false` 无 RED 回执、或验证命令触发 `idle_timeout` / `max_timeout`
- **THEN** 交互授信逻辑复用明文命令展示且异常返回 exit 3，`requireTdd: false` 不拦截 `RED_RECEIPT_REQUIRED`，超时分别透传退出码 `124` 与 `125`

#### Scenario [H10]: `--allow-no-red` 在前置门禁失败时绝不提前落盘，且有效 RED 回执下不附带旧豁免
- **GIVEN** 存在未完成 `tasks.md` 的 full 模式变更（未记录 RED）
- **WHEN** 首次运行 `specrule finish <id> --allow-no-red "legacy"` 因 `TASKS_INCOMPLETE` 失败退出后，勾选完任务再不带 `--allow-no-red` 运行 `specrule finish <id>`
- **THEN** 第二次执行仍被 `RED_RECEIPT_REQUIRED`（exit 2）拦截，不会因前次失败调用留下永久豁免；若已记录有效 RED 则结果中不再追加 `[RED waived]`

#### Scenario [H11]: Bun 项目自动探测必须生成 `bun run <script>` 以避免命中 Bun 内建命令
- **GIVEN** 包含 `bun.lock` 与 `package.json`（含 `scripts.test`、`scripts.lint`、`scripts.build`）的项目目录
- **WHEN** 调用 `detectProjectVerificationCommands`
- **THEN** 返回 `bun run test`、`bun run lint`、`bun run build`，绝不返回会绕过 `package.json` 的 `bun test` 或 `bun build`

#### Scenario [H12]: `workflow.riskGlobs` 与 `workflow.quickForbiddenPaths` 传入非法非数组值时必须剔除不透传
- **GIVEN** `specrule/config.yaml` 中误将 `riskGlobs` 或 `quickForbiddenPaths` 写成单个字符串（如 `"src/**"`）
- **WHEN** 调用 `loadConfig` / `createDefaultConfig`
- **THEN** 返回配置对象中不存在字符串类型的 `riskGlobs` 或 `quickForbiddenPaths` 字段，避免下游 `.some()`/`.map()` 抛 `TypeError`

#### Scenario [H13]: `computeArtifactsFingerprint` 必须纳入 `quick` 模式顶层 `spec.md`
- **GIVEN** 包含顶层 `specrule/changes/<id>/spec.md` 的 `quick` 模式变更
- **WHEN** 修改该 `spec.md` 内容前后分别调用 `computeArtifactsFingerprint`
- **THEN** 两次返回的 16 位十六进制产物指纹必须不同

#### Scenario [H14]: 工作区指纹缓存必须防范同毫秒同长度改写、保留空格文件名并按平台区分大小写键
- **GIVEN** 启用磁盘缓存的工作区文件（含首尾空格文件名或在同 1 秒内以相同字节长度改写内容如 `aaaa` -> `bbbb`）
- **WHEN** 连续调用 `computeWorkspaceFingerprint`（`useDiskCache: true`）
- **THEN** 同长度即时改写后指纹必然变化（绝不命中过期缓存），且首尾含空格文件名不被 `.trim()` 截断；Linux 环境下不同大小写路径映射不同缓存文件键

#### Scenario [H15]: `hooks/session-start.mjs` 在超过 10 个活跃变更时必须全量检出过期变更（`STALE_CHANGE`）
- **GIVEN** 工作区存在 12 个活跃变更，且按字典序排在第 12 位的变更 `updatedAt` 距今超过 60 分钟
- **WHEN** 执行 `hooks/session-start.mjs --plain`
- **THEN** 输出仍包含 `STALE_CHANGE detected` 并列出第 12 个过期变更名称，同时活跃列表展示保持截断上限并提示 `(+2 more)`

#### Scenario [H16]: `buildChineseNextHint` 覆盖 `explore` 阶段不误导至归档，`finish` 在 `zh-CN` 下保留机器错误码并输出一致提示
- **GIVEN** 处于 `explore` 阶段的 `ChangeSummary`
- **WHEN** 调用 `renderFlowBanner(summary, 'zh-CN')`
- **THEN** 中文下一步提示明确引导探索与需求对齐，绝不误落入 `archive` 分支

### Invariant: 确定性验证与指纹缓存绝不可因快速改写、异常配置或前置失败产生假通过或静默状态污染，且全链路 SDD×TDD 既有契约必须 100% 保持兼容。
