# auth 增量规范（Delta Spec）

## ADDED Requirements

### Requirement: Refresh Token 一次性轮换
系统 MUST 在客户端提交合法 Refresh Token 时签发新的 Access Token 与 Refresh Token，并立即作废旧 Refresh Token。

#### Scenario: 合法刷新令牌正常轮换
- **GIVEN** 用户持有未过期且未使用的 Refresh Token
- **WHEN** 客户端调用 `POST /api/auth/refresh`
- **THEN** 系统返回新的令牌对，且旧 Refresh Token 状态标记为已消费

#### Scenario: 重放已消费令牌触发整族吊销
- **GIVEN** 某个 Refresh Token 已被消费轮换过
- **WHEN** 攻击者或客户端再次使用该旧令牌请求刷新
- **THEN** 系统返回 HTTP 401，并吊销该令牌所属家族的所有活跃令牌
