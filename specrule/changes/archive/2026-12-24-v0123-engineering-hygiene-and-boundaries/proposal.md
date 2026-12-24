# Proposal: v0123-engineering-hygiene-and-boundaries

## Why & Delta Scope
落实 4 模型圆桌 v97 针对两份外部深度代码评价达成的一次性工程止血共识（发版后冻结内核迭代，进入真实大项目实战）：
1. 修复 `spec-split/validator.ts` `readStdinBounded` 在非阻塞 `EAGAIN` 下无退避忙等吃 CPU 隐患（改为指数退避 + 总超时上限）。
2. 按用户要求调整 `src/core/protocol.ts` 语言协议：内部思考/推理过程默认保持英语（除非用户明确要求切中文），其余所有用户可见输出继续严格跟随用户语言偏好。
3. 工程减负与质量基线固化：将 2 个超重长跑套件拆分至 `test:heavy` 把默认 `npm test` 压入 `< 60s`（CI/Release 仍全量运行）、解耦硬编码易变清单的历史测试、清洗 `spec-governance` 活规范过时旧版本漂移需求、升级 CI/Release Actions 至 Node 24 原生 `@v5`、在双语 README & `SECURITY.md` 诚实声明 4 条设计边界，并合入圆桌 v96 遗留的 3 处轻量安全硬化。
