# Proposal: v0.7.3 跨模型实战短板加固

## Why
`v0.7.2` 12 臂（`M1`–`M4` × 3 个 Flash 模型）跨模型实战暴露出 4 类真实引擎短板：活规范 `### Invariant:` 被末条 `REMOVED`/`MODIFIED` 静默吞删且 `RENAMED` 匹配过窄；Windows 长路径导致 `worktree add`/`remove`/`merge --clean` 报 `Filename too long` 分裂态且脏主树提示诱导 `git stash -u` 藏掉 `.specrule.yaml`；`verify --red --test` 未信任提示丢失 `--test` 且未区分外链 `node_modules` 拦截原因；`finish` 覆写同指纹已录入的详细 `review.notes`。

## What Changes
- 独立解析与保全 `### Invariant:`/`## Invariants`，放宽 `RENAMED` 确定性格式并对零解析/孤立 `FROM` 报显式错误。
- Windows 下 worktree Git 调用注入单次 `-c core.longpaths=true`，补齐 5 重安全守卫兜底清理、幂等续清与防 `git stash -u` 提示。
- 保持 `v0.7.1` 外链 `node_modules` 安全底线零回退，精准化 `verify --red --test` 三态诊断与可复制 `Fix:` 命令。
- `finish` 在指纹、产物指纹、档位枚举与 `strict` probe 校验全匹配时复用既有通过 `review` 并支持去重追加 `--notes`。

## Capabilities
- `spec-engine`
