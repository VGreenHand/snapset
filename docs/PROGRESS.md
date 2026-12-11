# 开发进度账本

本文件是唯一状态账本。读取与收尾规则见 `AGENTS.md` 的「会话交接配置」与 `.agents/skills/session-handover/SKILL.md`；本文件不重复流程细节。

## 1. 当前入口

- 当前阶段 / 任务：M1 Expo 骨架 + 本地 SQLite + 核心记录闭环（来源：流水 3）
- 当前状态：🔶 待验收（来源：流水 3）
- 最近刷新：流水 3（来源：流水 3）
- 最新基线：M1 核心闭环代码、35 个内置中文动作、4 套件 / 53 条单测与 Android Metro 导出均已通过，待真机实测验收（来源：流水 3）
- 下一步：在另一台电脑或真机上拉取 `main` 后，审阅 35 个内置动作清单并跑通 M1 真机验收（冷启动、force-stop 持久化、后台倒计时与通知/震动），确认后进入 M2（来源：流水 3）
- 阻塞项 / 去向：无（真机实测与内置动作审阅待用户验收）（来源：流水 3）

## 2. 里程碑任务清单

| 里程碑 | 范围摘要 | 状态 | 计划原文 |
| --- | --- | --- | --- |
| M0 | 设计冻结与工程初始化：`.gitignore`、`AGENTS.md`、账本、`PLAN.md`、目录规范 | ✅ 已验收 | `docs/PLAN.md` §4.1 |
| M1 | Expo 骨架 + 本地 SQLite + 核心记录闭环（秒开、三种记录方式、单侧、热身组、倒计时） | 🔶 待验收 | `docs/PLAN.md` §4.2 |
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

## 流水 2 — 2026-12-11 M0 验收通过、修正本地 Android SDK 事实并冻结 M1 前技术选型

**类型**：验收与计划冻结（M0 → `✅ 已验收`，进入 M1 待启动）
**工作线**：单线，分支 `main`

### 记录

- **M0 验收通过**：用户已确认验收 M0 产出与 `docs/PLAN.md` 的 M0~M4 拆解，并同意全部推荐方案。
- **修正本地环境事实**：经对照同机 `syncwatch` 项目与目录检查，确认本机已安装完整 Android SDK（`C:\Users\x\AppData\Local\Android\Sdk`，含 `platforms/android-34`、`build-tools/34.0.0`、`36.1.0`、`cmdline-tools/latest`），仅未设置 `ANDROID_HOME` 环境变量；补设 `ANDROID_HOME` 或在 `prebuild` 后写 `android/local.properties` 即可本地 Gradle 直出 APK + `adb install` 真机验证，无需依赖 EAS 云打包。
- **冻结 M1 前 5 项选型**（均已写入 `docs/PLAN.md`）：
  1. **数据层 / 状态 / 单测**：裸 `expo-sqlite` + 手写 Repository + `user_version` 顺序迁移；状态管理 **Zustand**；单测 **`jest-expo`**。
  2. **内置动作库**：M1 按 7 大肌群 + 三种记录方式 + 单侧动作先拟定 35 个中文常见动作写入 TS 种子常量，再由用户审阅增删。
  3. **单位与步进**：MVP 仅 `kg`；负重与助力动作步进 `±2.5kg / ±5kg`，计时动作步进 `±15s / ±30s`。
  4. **倒计时细节**：热身组默认休息 `60s`（正式组跟周类型，默认 `120s`）；`+30s` 不设硬上限；计时动作支持手动点击开始/结束。
  5. **M4 服务端与 HTTPS**：**Go + SQLite (WAL) + Docker**（与 `syncwatch` 服务端栈一致）；HTTPS 用 **DuckDNS 免费子域名 + Caddy 自动证书**（或复用现有轻量服务器）。

### 证据指针

- M0 首提交：`bc14831`
- 本机 Android SDK 验证：`Test-Path 'C:\Users\x\AppData\Local\Android\Sdk'` → `True`（`ANDROID_HOME` 暂为空）
- 环境修正：`README.md:67`、`docs/PLAN.md:459-467`
- 选型冻结：`docs/PLAN.md:57-71`、`docs/PLAN.md:90-101`、`docs/PLAN.md:336-359`、`docs/PLAN.md:423-428`

### 交接说明

- 下一新会话按 `session-handover` 启动读取协议读 `## 1. 当前入口` + `docs/PLAN.md` §4.2，直接启动 M1，无需通读历史流水。
- 若命令行因无代理无法直连 GitHub，可在已打开的 GitHub Desktop 中一键 Publish / Push `main` 分支完成远端同步。

## 流水 3 — 2026-12-11 完成 M1 工程骨架、SQLite 数据层、核心领域逻辑与单手记组闭环

**类型**：实现方收尾（M1 → `🔶 待验收`）
**工作线**：单线，分支 `main`

### 记录

- **Expo + TypeScript 工程骨架**：初始化 Expo SDK 58 + Expo Router + TypeScript 工程（`package.json`、`app.json`、`tsconfig.json`），安装 `expo-sqlite`、`expo-notifications`、`expo-haptics`、`expo-crypto`、`zustand`、`jest-expo`。
- **SQLite Schema 与迁移（`user_version`）**：按 `docs/PLAN.md` §3 实现 v1 建表（`exercises`、`plans`、`week_types`、`plan_exercises`、`plan_exercise_targets`、`training_phases`、`workout_sessions`、`session_exercises`、`workout_sets`、`sync_state`、`app_settings`），开启 `WAL` 与外键约束；`plans` / `plan_exercises` / `plan_exercise_targets` 严格不含重量列（ADR 0001）。
- **内置种子与 Repository 层**：
  - `src/db/seedExercises.ts`：内置 35 个中文常见动作，覆盖 7 大肌群（胸 / 背 / 肩 / 腿 / 手臂 / 核心 / 全身），三种记录方式（`weight_reps` / `duration` / `assist_reps`）各 ≥ 3 个，单侧动作 ≥ 5 个，全部遵守 `GLOSSARY.md`。
  - `src/db/repositories/`（`exerciseRepo`、`sessionRepo`、`setRepo`、`settingsRepo`）：每次记组在 `withTransactionAsync` 事务内立即落盘，`active_session_id` 与 `rest_end_timestamp` 持久化至 `app_settings`。
- **领域计算、状态管理与倒计时通知**：
  - `src/domain/workout.ts`：实现步进（`±2.5 / ±5kg`、`±15s / ±30s`，下限 0 拦截）、单侧动作左右分别计次与双侧总容量计算、热身组（`W`）隔离（不计入正式组数/总容量/PR/长组间倒计时，默认 60s）、`restEndTimestamp` 剩余秒数重算与 `+30s` 无硬上限延长。
  - `src/services/restTimer.ts` & `src/store/workoutStore.ts`：本地通知调度（权限拒绝或调度失败静默降级为前台震动）+ 启动自动恢复进行中训练与倒计时。
- **单手记组核心 UI**：`app/_layout.tsx`、`app/index.tsx`、`app/workout/[id].tsx`、`app/exercises.tsx` 与 `src/ui/`（空白开练、单手大按钮步进与一键打勾完成并自动就绪下一组、热身组 `W` 切换、计时动作手动开始/结束、7 大肌群筛选与自定义动作）。

### 证据指针

- 工程与配置：`package.json`、`app.json`、`tsconfig.json`
- 数据库与种子：`src/db/schema.ts`、`src/db/migrations.ts`、`src/db/seedExercises.ts`、`src/db/database.ts`、`src/db/repositories/{exerciseRepo,sessionRepo,setRepo,settingsRepo}.ts`
- 领域逻辑、服务与状态：`src/types/domain.ts`、`src/domain/workout.ts`、`src/services/restTimer.ts`、`src/store/workoutStore.ts`
- UI 页面与组件：`app/_layout.tsx`、`app/index.tsx`、`app/workout/[id].tsx`、`app/exercises.tsx`、`src/ui/{components,format,theme}.ts`
- 单元测试（`npm test` → 退出码 0，4 suites / 53 tests 全通过）：
  - `src/__tests__/smoke.test.ts`
  - `src/__tests__/workout.domain.test.ts`
  - `src/__tests__/seedExercises.test.ts`
  - `src/__tests__/migrations.test.ts`
- 类型检查（`npm run typecheck` → `tsc --noEmit` 退出码 0）
- Android Metro 打包验证（`npx expo export --platform android` → 退出码 0，1255 modules，产出 `2.9MB` `.hbc` bundle）
- 术语检查：扫描 `app/`、`src/` 确认无 `GLOSSARY.md` `_Avoid_` 禁用词混入业务代码或界面文案

### 未验证 / 待办项

1. **Android 真机实测未执行**：冷启动 ≤ 2s、SQLite 首次打开 ≤ 300ms、`adb shell am force-stop` 强杀重启 10/10 不丢、退后台 60s / 杀进程恢复误差 ≤ 2s、Android 13+ 通知与震动、飞行模式完整训练与单手 3 秒记组录屏，均需在真机验收时补测。
2. **本地 Gradle APK 打包链路未执行**：尚未运行 `npx expo prebuild` + Gradle `assembleDebug`（跨机继续开发时按 `docs/PLAN.md` §5.1 补设 `ANDROID_HOME` 或 `android/local.properties`）。
3. **35 个内置中文动作待用户审阅**：`src/db/seedExercises.ts` 已按选型拟定 35 个动作，待用户按个人习惯增删。
