# 执行任务清单：支持 JWT 刷新令牌轮换

- **变更 ID**: `add-jwt-refresh`

## 1. 准备与基线检查
- [x] 1.1 运行 `npm test` 确认基线测试全绿并记录基线

## 2. 核心实现（严格 TDD）
- [x] 2.1 [文件: `tests/auth/refresh.test.ts`] 编写正常轮换与重放吊销的失败测试（RED）
- [x] 2.2 [文件: `src/auth/token-store.ts`, `src/auth/refresh-handler.ts`] 实现最小令牌家族轮换逻辑（GREEN）并重构

## 3. 验证与双阶段审查
- [x] 3.1 运行 `specrule verify add-jwt-refresh --strict` 记录真实命令输出到 `evidence.md`
- [x] 3.2 完成 Stage 1（Spec 合规性）与 Stage 2（代码质量）双阶段审查
