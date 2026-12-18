# 变更提案：v0.5.8 核心缺陷与安全边界加固

## 为什么做
第 13 轮双回合三方代码盲审（Fable 5.2 × Opus 5.5 × 氖）定位出 16 项真实可复现缺陷，涵盖损坏配置被静默重置、`--local` 跟踪文件保护漏网与无法退出、单工具切换后 `doctor` 永久 `drifted` 死循环、`finish` 交互式盲签、`--allow-no-red` 提前落盘、Bun 内建命令冲突、`.claude/settings.json` 非对象崩溃、`quick` 顶层 `spec.md` 漏算与指纹缓存同毫秒碰撞。

## 改动范围
- **工具适配器域（`tool-adapters`）**：`init.ts` / `update.ts` / `uninstall.ts` / `installer.ts` / `doctor.ts` / `registry.ts` / `cli.ts`（覆盖 M1–M3、M5–M6、M8、M13–M14、M18）。
- **规范引擎域（`spec-engine`）**：`config.ts` / `fingerprint.ts` / `finish.ts` / `protocol.ts` / `hooks/session-start.mjs`（覆盖 M4、M7、M9–M12、M15、M17–M18）。

## 预期收益与兼容性
全部为最小外科修复，零新概念、零额外隐藏配置源；对既有 75 项单测与所有团队/本地/自动探测契约保持 100% 兼容。
