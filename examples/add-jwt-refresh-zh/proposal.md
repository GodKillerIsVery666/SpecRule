# 变更提案：支持 JWT 刷新令牌轮换（Refresh Token Rotation）

- **变更 ID**: `add-jwt-refresh`
- **工作流模式**: `full`

## 背景与动机（Why）
当前访问令牌有效期为 7 天且不可主动吊销，一旦泄露风险极大。引入短周期 Access Token（15 分钟）+ 一次性轮换 Refresh Token，可在保障用户体验的同时显著降低会话劫持风险。

## 变更范围（Scope）
### 包含（In Scope）
- 新增 `/api/auth/refresh` 端点，支持 Refresh Token 一次性轮换
- 重放已消费的 Refresh Token 时自动吊销该令牌家族（Token Family）
- 覆盖正常轮换、过期拒绝、重放吊销三大验收场景的自动化测试

### 不包含（Out of Scope）
- 第三方 OAuth2 提供商接入
- 多设备管理后台界面

## 影响面（Impact）
- 涉及能力域：`auth`
- 兼容性：向后兼容登录响应结构，新增 `refreshToken` 字段

## 验收标准（Success Criteria）
- [x] 所有增量规范场景均有自动化测试覆盖并通过
- [x] 运行 `specrule verify add-jwt-refresh` 通过并记录到 `evidence.md`
