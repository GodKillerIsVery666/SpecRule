# SpecRule npm 官方包发布指南（OIDC Trusted Publishing / NPM_TOKEN）

`specrule`（无 scope 裸包名）已完成 npm 发布就绪配置：
- `package.json` 已声明 `"publishConfig": { "access": "public", "provenance": true }` 与最小白名单 `files`（仅包含 `bin/`、`dist/`、`skills/`、`hooks/`、`rules/`、`.claude-plugin/` 与许可/说明文档，严格排除 `tests/`、`specrule/`、`.git/`、`src/`）。
- `.github/workflows/release.yml` 已在打包阶段增加 `tar -tzf` 内容白名单/黑名单防泄漏校验、SLSA `--provenance` 溯源签名、`npm view` 重复发布幂等保护，并在未配置发布凭据时自动跳过 npm 发布（绝不阻断 GitHub Release）。

---

## 方式一（推荐，1 分钟零密钥）：npm OIDC Trusted Publishing

无需在 GitHub 存放长期 `NPM_TOKEN`，由 GitHub Actions `id-token: write` 签发一次性短时 OIDC 凭据并附带公开构建溯源（Provenance）：

1. **首次建包（仅首次需要一次）**：由于 npm 平台要求包已存在后才能在网页绑定 Trusted Publisher，且 `--provenance` 仅在受信任 CI（公开仓库 + `id-token: write`）中受支持，本地首次建包必须显式传入 `--provenance=false`：
   ```bash
   npm login
   npm run build
   npm pack --dry-run
   npm publish --access public --provenance=false
   ```
2. **绑定 Trusted Publisher**：打开 `https://www.npmjs.com/package/specrule/access` → **Trusted Publisher** → 选择 **GitHub Actions**，填入：
   - **Organization / User**: `GodKillerIsVery666`
   - **Repository**: `SpecRule`
   - **Workflow filename**: `release.yml`
   - **Environment**: 留空
3. **开启仓库变量**：在 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables** 新增：
   - Name: `NPM_OIDC_ENABLED`
   - Value: `true`
4. **验证生效**：后续推送任意 `v0.10.x` 标签（或在 Actions 中手动触发 `Release` workflow_dispatch），流水线会固定安装 `npm@11.5.1`、通过 `--userconfig /dev/null` 跳过 `setup-node` 写入的空 `.npmrc` `_authToken`、仅在 `npm view` 返回 `E404` 时直接发布已过 `tar -tzf` 行首锚定白名单/黑名单校验的 `${TARBALL}`（附带 `--provenance`）。

---

## 方式二（备选）：使用 Automation `NPM_TOKEN`

如果暂不使用 OIDC（注意：`--provenance` 依赖公开 GitHub 仓库与 `release.yml` 顶层已声明的 `permissions: id-token: write`）：
1. 在 `npmjs.com` 生成 **Granular Access Token**（权限：`specrule` 包的 Read and write，勾选 Bypass 2FA for automation）。
2. 在 GitHub 仓库 **Settings → Secrets and variables → Actions → Secrets** 新增 `NPM_TOKEN`。
3. 推送新 tag 时 `.github/workflows/release.yml` 将自动检测 `NPM_TOKEN` 并对已校验的 `${TARBALL}` 执行 `npm publish "${TARBALL}" --provenance --access public`。

---

## 发布后核验与文档同步纪律

首次成功发布到 npmjs 后，请确认以下命令正常后再更新 `README.md` / `README_en.md` 主安装入口（避免文档超前于包生效）：

```bash
npm view specrule version
npx specrule@latest --version
# 国内镜像验证（同步通常需 1-5 分钟）
npm view specrule version --registry=https://registry.npmmirror.com
```
