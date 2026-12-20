# 增量规范：spec-engine

## ADDED Requirements

### Requirement: 探针执行信任边界与升级防覆盖
`src/commands/probe.ts` 与 `src/core/probe-runner.ts` SHALL 阻止任意 `--cmd` 绕过原生探针运行器或机器信任门禁，校验 `.probes/` 文件真实落于目录内且回执双边一致，并在 `--promote` 时以原子预检防止覆盖已有用户测试文件或发生符号链接越界。

#### Scenario [S1]: 原生语言禁用临时 --cmd 且编译型 --cmd 受非 TTY 信任锁约束
- **GIVEN** 一个存在失败探针用例的 JS/TS 或 Python 变更，以及一个配置了编译型探针的变更
- **WHEN** 在非交互终端下执行 `specrule probe <id> --cmd 'node -e "process.exit(0)"'`（无论是否附带 `--trust`），或删除 `.probes/receipt.json` 后提交 STRICT 审查
- **THEN** 原生语言直接返回非零并报 `PROBE_INVALID`；未预先受信任的编译型 `--cmd` 返回退出码 3 并报 `VERIFY_COMMANDS_UNTRUSTED`；缺失或篡改 `.probes/receipt.json` 时审查报 `PROBE_EVIDENCE_REQUIRED`

#### Scenario [S6]: probe --promote 拒绝覆盖不同内容的用户测试并拦截符号链接与冲突
- **GIVEN** 目标目录 `tests/` 下已存在不同内容的同名文件、大小写冲突文件或符号链接
- **WHEN** 执行 `specrule probe <id> --promote`
- **THEN** 预检阶段全部 fail-closed 抛出 `PROBE_INVALID` 且零部分写入、保留用户原始文件分毫不损；若目标普通文件内容完全一致则幂等成功

### Requirement: STRICT 审查门禁防降级与归档地板复验
`src/commands/review.ts` 与 `src/core/change-manager.ts` SHALL 封闭 `strict` 层的全部审查绕过通道（含 `reviewer=host` 豁免、`riskFloor=strict` 降至 `light`、非 TTY 自主降级与 `--allow-degraded`、中文阻断词 `--defer` 与含增量规范时的 `--skip-specs`），并在归档前重新校验严格层地板与显式审计 `--force`。

#### Scenario [S2]: 拦截 STRICT 的 host 绕过、非 TTY 降级与归档元数据篡改
- **GIVEN** 一个命中 `src/auth/`（`riskFloor === 'strict'`）的变更
- **WHEN** 尝试 `--tier strict --reviewer host`、或 `--tier light --override-tier "..."`、或在非 TTY 尝试 `--tier standard --override-tier "..."` / `--allow-degraded`、或手改 `.specrule.yaml` 后执行 `specrule archive`
- **THEN** 审查与归档均 fail-closed 拦截（分别报 `REVIEW_DEGRADED_BLOCKED` / `REVIEW_TIER_DOWNGRADE` / `PROBE_EVIDENCE_REQUIRED`），仅在合法盲测探针通过后放行；`--force` 归档写入显式审计标记与告警

#### Scenario [S7]: 拦截中英文阻断词延迟项并豁免否定句，同时阻断含增量规范的 --skip-specs
- **GIVEN** 审查 `--defer` 包含中文阻断词（如「严重」「阻断」「高危」「安全漏洞」）或英文阻断词（`CRITICAL`/`BLOCKING`/`Sev-1`），以及包含否定前缀（如「无严重问题」「非阻断」「non-blocking」）的普通记录；另有一个含 `specs/*/spec.md` 的变更尝试 `archive --skip-specs`
- **WHEN** 执行 `specrule review` 与 `specrule archive`
- **THEN** 真实阻断词被 `REVIEW_DEFER_BLOCKING` 拦截，否定句正常放行；存在增量规范文件且无 `--force` 时 `archive --skip-specs` 被 `ARCHIVE_SKIP_SPECS_BLOCKED` 拦截

### Requirement: Markdown 围栏代码块与托管块安全解析
`src/core/markdown-fence.ts`、`src/core/spec-parser.ts`、`src/core/delta-merger.ts`、`src/core/traceability.ts`、`src/core/spec-index.ts`、`src/core/validator.ts`、`src/core/managed-block.ts` 与 `hooks/session-start.mjs` SHALL 确保围栏代码块内示例绝不劫持规范/护栏解析，托管块更新与卸载绝不丢失用户正文，且会话启动钩子在子目录、Junction 与同 mtime 配置编辑下始终准确生效。

#### Scenario [S3]: 围栏代码块内假需求、假不变量、假 REMOVED 与假 forbid 指令全部失效
- **GIVEN** 规范文件在反引号（3/4 反引号）、波浪线（`~~~`）、列表/引用内嵌围栏或未闭合围栏中包含假 `### Requirement:`、`#### Scenario [S99]:`、`### Invariant:`、`## REMOVED Requirements` 与 `<!-- specrule-forbid: ... -->`
- **WHEN** 运行活规范解析、增量合并、不变量提取、护栏校验与规范校验
- **THEN** 围栏内假指令全部被忽略且正文示例代码与真实行号保持原样；未闭合围栏触发 `SPEC_UNCLOSED_FENCE` 报错

#### Scenario [S4]: managed-block 在未闭合标记、重复块、行内标记与 CRLF/BOM 下零数据丢失
- **GIVEN** 用户规则文件包含未闭合 `<!-- SPECRULE:START -->` 及其后用户正文、多个重复受管块夹带中间用户正文、行内/围栏内假标记或 CRLF/UTF-8 BOM
- **WHEN** 连续执行 `upsertManagedBlockFile` 与 `removeManagedBlockFile`
- **THEN** 用户所有非受管正文（块前、块间、块后及未闭合标记后正文）字节零丢失，重复受管块被彻底清理且保留原 BOM/EOL

#### Scenario [S5]: session-start 支持子目录/Junction 根定位、实时配置白名单与围栏安全回退
- **GIVEN** 在 Monorepo 子目录或 Windows Junction 目录中启动 `hooks/session-start.mjs`，或以与 `protocol.json` 相同 mtime 修改 `config.yaml` 语言，或损坏 `spec-index.json` / 注入 block scalar 配置
- **WHEN** 执行 `hooks/session-start.mjs`
- **THEN** 均能准确向上定位仓库根并输出真实活规范不变量，实时反映最新合法语言配置，拒绝 block scalar/非白名单注入，并在回退扫描活规范时跳过围栏内假不变量

### Invariant: 确定性安全门禁与用户正文不可逆保护
任何探针命令覆写、STRICT 降级、围栏示例代码、畸形受管标记或子目录会话启动均不得伪造通过回执、静默跳过盲测探针或破坏用户既有文件正文。
