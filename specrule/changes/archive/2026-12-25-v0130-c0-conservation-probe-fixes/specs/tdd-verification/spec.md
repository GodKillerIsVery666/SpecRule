# Delta Specification: tdd-verification

## ADDED Requirements

### Requirement: Wave 0 RED Conservation Destructuring & Local Scope Precision
`verifyRedReceiptAtGreen` 在审查新增 JS/TS 测试块时，MUST 将语言保留关键字与正则标志排除在外部受保护符号集之外，放行合法的数组解构声明与真正局部作用域循环/顶层 `let` 绑定，同时严禁放过对外部共享状态或内层块外同名变量的真实篡改。

#### Scenario [S1]: 新增测试块数组解构放行且保留外部下标篡改拦截
- **WHEN** 新增测试块使用 `const [a, b] = ...` 或 `let [x, y] = ...` 解构声明
- **THEN** `verifyRedReceiptAtGreen` 放行且不误报 `mutates protected symbol "const"`；但若新增测试块改写外部 `SHARED[0] = 99`，仍必须阻断

#### Scenario [S2]: 局部循环与顶层 let 放行且保留外部变量篡改拦截
- **WHEN** `outsideSkeleton` 含 `/.../i` 正则标志或外部变量，新增测试块使用 `for (let i = 0; i < 3; i++)` 或块顶层 `let local = 0; local++`
- **THEN** 守恒校验放行；但若直接改写未在块顶层声明的外部变量（含 `if (true) { let outer = 0; } outer = 99` 逃逸模式），仍必须阻断

### Requirement: Black-Box CLI Probe Entrypoint Recognition
`probeReferencesProdCode` MUST 识别通过 `child_process` 真实拉起当前仓库 `package.json#bin` 实文件的黑盒 CLI 探针，并严禁注释、未调用子进程的纯字符串或无关命令绕过。

#### Scenario [S3]: 黑盒 CLI 探针白名单放行与伪造拒收
- **WHEN** 探针导入 `child_process` 并使用 `spawn`/`spawnSync`/`execFileSync` 调用仓库 `package.json#bin` 声明的真实 CLI 文件
- **THEN** `probeReferencesProdCode` 返回 `true`；仅注释提及、无 `child_process` 调用或仅运行 `node -e` 时仍返回 `false`

### Requirement: MCP Primary Git Branch Config Symlink Fail-Closed Parity
`McpToolExecutor` 在 Git 仓主路径发现工作区根时，MUST 对 `specrule/` 与 `specrule/config.yaml` 执行与非 Git 回退路径等价的 `lstatSync` 非软链与 `anchorBaseReal` 边界校验。

#### Scenario [S4]: Git 仓内软链 config.yaml 外逃阻断
- **WHEN** Git 仓内 `specrule/config.yaml` 为指向外部文件的符号链接
- **THEN** MCP 只读与受控写工具均返回 `E_NOT_INITIALIZED` 而非放行读取
