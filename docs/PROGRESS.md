# 开发进度账本

本文件是唯一状态账本。读取与收尾规则见 `AGENTS.md` 的「会话交接配置」与 `.agents/skills/session-handover/SKILL.md`；本文件不重复流程细节。

## 1. 当前入口

- 当前阶段 / 任务：M0 设计冻结与工程初始化（来源：流水 1）
- 当前状态：🔶 待验收（来源：流水 1）
- 最近刷新：流水 1（来源：流水 1）
- 最新基线：已初始化本地 Git（`main` 分支，关联 `origin` = `https://github.com/VGreenHand/snapset.git`），完成 M0 首次提交（来源：流水 1）
- 下一步：在 GitHub `VGreenHand` 下建同名仓库并 `git push -u origin main`，验收 M0 与 `docs/PLAN.md` 后进入 M1（来源：流水 1）
- 阻塞项 / 去向：无（来源：流水 1）

## 2. 里程碑任务清单

| 里程碑 | 范围摘要 | 状态 | 计划原文 |
| --- | --- | --- | --- |
| M0 | 设计冻结与工程初始化：`.gitignore`、`AGENTS.md`、账本、`PLAN.md`、目录规范 | 🔶 待验收 | `docs/PLAN.md` §4.1 |
| M1 | Expo 骨架 + 本地 SQLite + 核心记录闭环（秒开、三种记录方式、单侧、热身组、倒计时） | ⬜ 未开始 | `docs/PLAN.md` §4.2 |
| M2 | 训练计划 × 训练周类型正交矩阵 + 同次数重量继承 + 渐进提示 + 训练阶段 | ⬜ 未开始 | `docs/PLAN.md` §4.3 |
| M3 | 统计视图（训练日历 / 单动作曲线 / PR）+ JSON 备份 + 模板分享 | ⬜ 未开始 | `docs/PLAN.md` §4.4 |
| M4 | 轻量同步服务端 + 客户端可选后台增量同步 + HTTPS 部署 | ⬜ 未开始 | `docs/PLAN.md` §4.5 |

## 流水 1 — 2026-12-11 项目初始化、接入 session-handover 与开发计划定稿

**类型**：文档与流程（不改变功能状态）
**工作线**：单线，分支 `main`（已完成本地 `git init -b main` 与 `origin` 关联）

### 记录

仓库在本条之前已存在的设计资产：`README.md`、`GLOSSARY.md`、`docs/adr/0001~0003`（三份 ADR 均为 2026-12-11，`Status: accepted`）。本条之内完成：

- 接入 `session-handover`：`.agents/skills/session-handover/SKILL.md` 原样放置，未做任何修改。
- 新建 `.gitignore`：覆盖 Node / Expo / React Native 构建产物、Android 与 iOS 目录、APK / AAB / 签名文件、`.env*`、本地 SQLite 文件（`.db` / `.sqlite*` / WAL / shm）、导出备份、macOS 与 Windows 系统垃圾文件、IDE 目录。
- 新建 `docs/PLAN.md`：North Star 与 MVP 非目标、技术架构（客户端 / 可选服务端 / Local-First 同步模型）、SQLite Schema 草案、M0~M4 里程碑与 DoD、环境与风险。
- 新建 `AGENTS.md`：仓库纪律 6 条 + 「会话交接配置」13 键 + 一条指向 `session-handover/SKILL.md` 的指针。
- 新建 `docs/PROGRESS.md`（本账本）：入口节 + 里程碑任务清单 + 本条流水。
- 更新 `README.md`：`## 下一步（待定）` 改为指向 `docs/PLAN.md` 与 `docs/PROGRESS.md` 入口节的指针，未复制任何状态值。

### 证据指针

- 领域词表（10 个核心术语与 `_Avoid_` 清单）：`GLOSSARY.md:9-49`
- 模板不存重量、正交预设：`docs/adr/0001-orthogonal-plan-week-type-matrix.md:14`
- 同次数重量继承与开练生成组次：`docs/adr/0001-orthogonal-plan-week-type-matrix.md:15-16`
- 渐进提示只看按计划完成的组、受训练阶段影响：`docs/adr/0001-orthogonal-plan-week-type-matrix.md:17`
- 目标次数与实际次数并存：`docs/adr/0001-orthogonal-plan-week-type-matrix.md:21`
- Expo + `expo-sqlite` + `restEndTimestamp` + `expo-notifications`：`docs/adr/0002-expo-sqlite-local-first-app.md:12-14`
- Local-First、邀请码、LWW、`server_seq`、HTTPS：`docs/adr/0003-local-first-async-sync-and-lightweight-server.md:12-21`
- 计划正文：`docs/PLAN.md` §1（目标与非目标）、§2（架构）、§3（Schema）、§4（里程碑）、§5（环境与风险）
- 账本配置来源：`AGENTS.md` → `## 会话交接配置`（13 键）
- 指针改法：`README.md:70-74` → 现为两行指针
- Git 初始化：已执行 `git init -b main` 并设置 `origin` = `https://github.com/VGreenHand/snapset.git`，随本流水完成首次本地提交

### 未验证 / 待办项

1. **远端仓库未创建与推送**：本机未安装 `gh` CLI，尚未在 GitHub 账号 `VGreenHand` 下创建 `snapset` 空仓库，故尚未执行 `git push -u origin main`。
3. **用户验收未获得**：M0 范围与 `docs/PLAN.md` 的 M0~M4 拆解尚待用户确认，故入口节为 `🔶 待验收`。
4. **工程未初始化**：Expo 工程、`package.json`、SQLite 迁移脚本均不存在；M1 的冷启动、倒计时、通知等指标全部未实测。
5. **平台行为未真机验证**：Android 13+ 通知权限、厂商后台省电策略对本地通知的影响、EAS 云打包与本地 Gradle 的取舍，均需在 M1 用真机确认。
