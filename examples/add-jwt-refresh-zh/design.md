# 技术设计：支持 JWT 刷新令牌轮换

- **变更 ID**: `add-jwt-refresh`

## 方案对比与决策（Brainstorm Trade-offs）
| 候选方案 | 优点 | 缺点 / 风险 | 结论 |
| :--- | :--- | :--- | :--- |
| 方案 A：Refresh Token 家族轮换（推荐） | 可立即检测令牌重放并精准吊销家族 | 需要持久化家族 ID 与已消费哈希 | 采纳 |
| 方案 B：无状态长周期 Refresh Token | 无需数据库存储 | 泄露后无法吊销，不满足安全红线 | 放弃 |

## 架构与关键改动
- `src/auth/token-store.ts`：按 `familyId` 存储当前有效令牌哈希与已消费记录
- `src/auth/refresh-handler.ts`：校验签名与状态，签发新令牌对并作废旧令牌；遇到重放时整族吊销

## 测试与验证策略（TDD Plan）
- 单元测试：覆盖有效轮换、过期令牌拒绝、重放攻击整族吊销
- 验证命令：`npm test && npm run build`
