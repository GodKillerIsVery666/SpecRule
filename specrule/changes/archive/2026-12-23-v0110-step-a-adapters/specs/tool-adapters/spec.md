# Delta Spec: tool-adapters

## ADDED Requirements

### Requirement: PreToolUse 守卫兼容 DSH 小写工具名并放行只读工具调用
`hooks/pre-tool-guard.mjs` MUST 识别工具名（大小写不敏感），对只读工具（`read`/`read_file`/`read_image`/`view`/`view_file`/`glob`/`grep`/`find`/`ls`/`list_dir` 以及 `str_replace_editor` 且 `command: "view"`）无条件放行，同时对写入/变异工具（`write`/`edit`/`str_replace_editor` 非 `view` 命令/`bash`/`pwsh` 及缺省工具名的传统载荷）继续严格拦截冲突目录与只读存储写入。

#### Scenario [S1]: 只读工具与 str_replace_editor view 放行而写入变异继续拦截
- **WHEN** 在 `guardMode: block` 仓库中分别向 `hooks/pre-tool-guard.mjs` 发送 DSH 只读载荷（`read`、`read_image`、`str_replace_editor` `command: "view"`）与写入载荷（`write`、`edit`、`str_replace_editor` `command: "create"`/`"str_replace"`、`pwsh` 写文件、无 `tool_name` 载荷），目标指向 `docs/plans/` 或 `specrule/.stores/`
- **THEN** 所有只读载荷均以退出码 0 放行且无 `deny`；所有写入/变异载荷均被拒绝（JSON `permissionDecision: "deny"` 或 `--plain` 退出码 2）

### Requirement: ZCode、Qoder 与 DSH 运行时环境自动探测及零入侵默认初始化
`src/adapters/registry.ts` MUST 通过会话级环境变量自动探测 `zcode`、`qoder` 与 `dsh`；默认 `specrule init` MUST 保持零入侵（绝不在工作区强写 `.zcode/hooks` 或 `.dsh/hooks`），且未获真机 Level-2 证据前保持 `community` 状态。

#### Scenario [S2]: 环境变量探测精确命中且默认初始化零工作区钩子入侵
- **WHEN** 分别注入 `ZCODE_SESSION_ID`/`ZCODE_PROJECT_DIR`、`QODER_PRODUCT_ID`/`QODER_PLUGIN_ROOT`、`DSH_PLUGIN_ROOT` 调用 `detectActiveAgentTools`，并对临时仓库执行 `specrule init --tools dsh,zcode,qoder --yes`
- **THEN** 环境变量精确映射至对应适配器且空环境返回空数组；`init` 仅生成技能/命令/规则/托管块，不创建 `.zcode/hooks` 或 `.dsh/hooks`

### Requirement: ZCode 与 Qoder 仓库根目录原生插件清单版本锁死
仓库根目录 MUST 提供符合本机实测官方规范的 `.zcode-plugin/plugin.json` 与 `.qoder-plugin/plugin.json`，版本号与 `package.json` 严格锁死，纳入 `package.json#files` 发布白名单，且仅引用真实存在的技能目录。

#### Scenario [S3]: 根插件清单规范合规、版本与 package.json 一致且纳入打包清单
- **WHEN** 解析 `.zcode-plugin/plugin.json`、`.qoder-plugin/plugin.json` 与 `package.json`
- **THEN** 二者版本号均等于 `package.json#version`，具备官方双语描述字段（`description_i18n` / `descriptionZh`），`skills` 指向真实存在的 `skills/` 目录且不引用不存在的路径或跨宿主 `${CLAUDE_PLUGIN_ROOT}`，`package.json#files` 包含二者目录

### Requirement: 60 秒真机 Level-2 沙箱完整覆盖 DSH、ZCode 与 Qoder
`scripts/prepare-ide-level2-sandbox.mjs` MUST 支持 `--tool dsh`（保护既有 `AGENTS.local.md` 并校验 `.dsh/skills` + `AGENTS.md`）与 `--tool zcode`（保护既有 `.zcode/user-custom.md` 并校验 `.zcode/skills` + `AGENTS.md`），与既有 `--tool qoder` 保持同等防篡改校验强度。

#### Scenario [S4]: DSH 与 ZCode 60 秒沙箱初始化校验通过且能检出用户规则篡改
- **WHEN** 对 `dsh` 与 `zcode` 分别运行 `--tool <id>` 与 `--verify <dir>`，随后人为篡改 `AGENTS.local.md` 或 `.zcode/user-custom.md` 再次运行 `--verify`
- **THEN** 首次 `--verify` 返回退出码 0、`checksumsValid: true`、`userCustomRuleIntact: true`、`doctorExitCode: 0`；篡改用户自定义规则后 `--verify` 返回非零退出码且 `userCustomRuleIntact: false`

## Invariants

### Invariant: 零入侵默认初始化与诚实已验证底线
默认 `specrule init` 严禁向工作区强写会触发弹窗的宿主私有 hook 目录；任何适配器在未获得真实客户端 Level-2 会话取证并落盘前不得标为 `verified`。
