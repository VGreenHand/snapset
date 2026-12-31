# 开发进度账本

本文件是唯一状态账本。读取与收尾规则见 `AGENTS.md` 的「会话交接配置」与 `.agents/skills/session-handover/SKILL.md`；本文件不重复流程细节。

## 1. 当前入口

- 当前阶段 / 任务：M3 已验收；Issue #2 / #3 / #4 / #5 / #6 / #8 已关闭；**Issue #9**（同场最大重量继承、自由训练续组继承状态、无计划结单去误弹窗、往日记录纯 RN 左滑与轻量编辑）已在 `v0.3.17-m3` 真机验收四点全通过并关闭远端 Issue #9（来源：流水 49）；已建档并完成 **Issue #10**（左滑卡片圆角与防透底、训练记组页与历史编辑页动作级负重/自重切换、紧凑 `kg × 次` 排版、历史单组手风琴编辑及增删单个动作）代码实现、全量回归及打标发布 `v0.3.18-m3` 触发云端双架构建包，待用户真机验收（来源：流水 49）；**Issue #7**（正式名称与应用图标）归入 M4 大型任务分支暂缓一并处理，四泳道并行蓝图归档于 `docs/PARALLEL-BLUEPRINT-2026-12-29.md`（来源：流水 43、流水 45）；M4 架构按 ADR 0004 保持待启动（来源：流水 12、流水 25）
- 当前状态：🔶 待验收（**Issue #10** 已完成实现与全量回归，并打标发布 `v0.3.18-m3` 触发云端双架构建包，待真机安装验收关闭 Issue #10，来源：流水 49）；Issue #9 ✅ 已验收并关闭（来源：流水 49）；M3 ✅ 已验收；M4 ⬜ 未开始
- 最近刷新：流水 49（来源：流水 49）
- 最新基线：发布标签 `v0.3.18-m3`（含 Issue #10 全部改动与单测、`CHANGELOG.md` 更新）；本地 `npm run lint` 退出码 `0`，`npm run typecheck` 退出码 `0`，`npm test -- --runInBand --no-cache` **42 套件 / 367 用例**全通过（`23.364s`）；术语合规扫描 `0` 违规（来源：流水 49）
- 下一步：等待 `v0.3.18-m3` 云端出包完成，用户真机安装验收 Issue #10 后关闭 Issue #10；待用户启动 M4 大型任务分支时按 `docs/PARALLEL-BLUEPRINT-2026-12-29.md` 第 6 节一并推进 M4 与 Issue #7（来源：流水 43、流水 49）
- 阻塞项 / 去向：Issue #10 待 `v0.3.18-m3` 真机实测反馈；M4 与 Issue #7 暂搁置，待用户拍板 `docs/PARALLEL-BLUEPRINT-2026-12-29.md` 第 6 节及准备 DuckDNS 与服务器高位端口后统一启动（来源：流水 43、流水 49）

## 2. 里程碑任务清单

| 里程碑 | 范围摘要 | 状态 | 计划原文 |
| --- | --- | --- | --- |
| M0 | 设计冻结与工程初始化：`.gitignore`、`AGENTS.md`、账本、`PLAN.md`、目录规范 | ✅ 已验收 | `docs/PLAN.md` §4.1 |
| M1 | Expo 骨架 + 本地 SQLite + 核心记录闭环（秒开、三种记录方式、单侧、热身组、倒计时） | ✅ 已验收 | `docs/PLAN.md` §4.2 |
| M2 | 训练计划 × 训练周类型正交矩阵 + 同次数重量继承 + 渐进提示 + 训练阶段 | ✅ 已验收 | `docs/PLAN.md` §4.3 |
| M3 | 统计视图（训练日历 / 单动作曲线 / PR）+ JSON 备份 + 模板分享 | ✅ 已验收 | `docs/PLAN.md` §4.4 |
| M4 | 多用户整包快照云备份（`revision` 乐观锁 + 5 份留底）+ 在线模板短码分享 + 高位端口 HTTPS 部署 | ⬜ 未开始 | `docs/PLAN.md` §4.5 |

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

## 流水 4 — 2026-12-14 本地 Gradle Release APK 打包、修复实测发现的细节问题并完成 MuMu（Android 15）M1 实测

**类型**：实现与模拟器实测补充（M1 保持 `🔶 待验收`）
**工作线**：单线，分支 `main`

### 记录

- **本地 Gradle 独立 Release APK 打包打通**：
  - 配置 `app.json` 补充 `VIBRATE` 与 `POST_NOTIFICATIONS` 权限，在 `src/services/restTimer.ts` 允许未授权状态下后续重试权限请求，并在 `src/store/workoutStore.ts` + `app/index.tsx` 增加 `[snapset:perf] dbOpenMs` 日志与首页底栏耗时展示。
  - 执行 `npx expo prebuild --platform android --no-install` 并写入 `android/local.properties`（指向 `C:\Users\x\AppData\Local\Android\Sdk`），通过无代理直连 + 阿里云 Maven 镜像及 `-DCMAKE_OBJECT_PATH_MAX=240` 绕过 Windows Ninja 260 字符路径限制，成功产出独立 Release APK（`android/app/build/outputs/apk/release/app-release.apk`，`33,039,377` 字节，约 `31.5 MB`，`x86_64`）。
- **MuMu 模拟器实测捕获并修复 3 项应用层问题**：
  1. `src/domain/workout.ts:108`：`calculateSessionStats` 原仅过滤 `deletedAt` 未过滤 `!set.isCompleted`，导致未完成组被计入顶部 `正式组` 计数；已修复并补充单测断言（`src/__tests__/workout.domain.test.ts:78-79`）。
  2. `src/store/workoutStore.ts:450-467`：`tickRestTimer()` 倒计时归零时未清理持久化休息状态也未触发 `triggerSuccessHaptic()` 震动兜底；已修复。
  3. `src/ui/components.tsx:340-374` & `src/ui/SetRow.tsx:56`：`NumberField` 改用 `focusedRef` 防止失焦时被尚未回写的旧 `value` 闪回覆盖；手动计时刷新间隔由 `500ms` 调整为 `1000ms` 以降低无效重渲染并兼容无障碍抓取。
- **MuMu 模拟器（Android 15）M1 DoD 实测结果**：
  - 模拟设备：MuMu Player 12（VM 0，`vivo V2284A`，Android `15`，SDK `35`，ABI `x86_64`）。
  - **DoD #1（冷启动 & SQLite 打开）**：新包首次建库+35条种子冷启动 `TotalTime=692ms`、`dbOpenMs=91ms`；复测冷启动 `TotalTime=424ms`、`dbOpenMs=8ms`（此前初版包 5 次冷启动为 `290 / 292 / 368 / 401 / 441 ms`，中位数 `368ms ≤ 2000ms`；首次开库 `91ms / 281ms ≤ 300ms`）。
  - **DoD #2（内置 35 个中文动作）**：动作库页正常渲染 `内置 35 个 · 自定义 0 个` 与 7 大肌群筛选栏。
  - **DoD #3 & #7（单手步进与下限拦截）**：`0 kg` 点 `−5` 拦截保持 `0 kg`，`+5` / `+2.5` 一次点击变为 `7.5 kg`；计时动作 `0s` 点 `−15s` 拦截，`+30s` / `+15s` 变为 `00:45`，手动「开始计时」3s 后「结束计时」写回 `00:03`。
  - **DoD #4 & #5（三种记录方式 + 单侧双侧容量 + 强杀 10/10 恢复）**：覆盖 `weight_reps`（双侧「杠铃卧推」+ 单侧「单臂哑铃划船」`10kg × 左8/右8 × 2` 总容量 `+320 kg`）、`duration`（「平板支撑」2 组）、`assist_reps`（「助力引体向上」`10kg × 6 × 3` 组）共 10 组已完成（1 热身 + 9 正式组 = `9 组 / 340 kg`）；`am force-stop` 强杀后重启进入「继续训练」，10/10 组完整恢复（`9 组 / 340 kg`）。
  - **DoD #6（热身组 `W` 隔离 & 权限拒绝降级）**：切为 `W` 后完成 `7.5kg × 10`，首次弹出系统通知权限框点「不允许」后未阻塞记组，顶部保持 `正式组 0 组`、`总容量 0 kg`，底部倒计时按热身组 `60s`（`00:57` 实拍）启动。
  - **DoD #8（`restEndTimestamp` 恢复 & 本地通知）**：授予 `POST_NOTIFICATIONS` 后，`dumpsys notification` 确认渠道 `rest-timer` 已建且 `numEnqueuedByApp=1, numPostedByApp=1`；退后台 60s（实测 `62.5s`）UI 倒计时从 `01:48` 降至 `00:45`（误差 `≤ 1s`）；`am force-stop` 杀进程等待 10s 重开（总耗时 `16.5s`）后恢复为 `00:29`（误差 `≤ 1s`）。

### 证据指针

- 本次修复与配置提交：`3b144c6`
- 源码微调与修复：`app.json:9-16`、`app/index.tsx:36,168`、`src/services/restTimer.ts:62-84`、`src/domain/workout.ts:108`、`src/store/workoutStore.ts:204-207,450-467`、`src/ui/SetRow.tsx:56`、`src/ui/components.tsx:340-374`、`src/__tests__/workout.domain.test.ts:78-79`
- 回归校验（所有修改完成后执行）：
  - `npm run typecheck` → 退出码 `0`
  - `npm test` → 4 suites / 53 tests 全通过（退出码 `0`）
  - 术语扫描：`app/` 与 `src/` 无 `GLOSSARY.md` `_Avoid_` 禁用词
- APK 产物（本地构建，不入库）：`android/app/build/outputs/apk/release/app-release.apk`（`33,039,377` 字节）

### 未验证 / 待办项

1. **DoD #9（断网第 5 动作收尾）及 `+30s` 按钮模拟器实测未完成**：执行 `adb shell svc wifi disable` 切断 MuMu 虚拟网卡时导致 `adbd` 离线（`127.0.0.1:16384 offline`），未能继续操作第 5 个动作「杠铃深蹲」及「完成训练」收尾（此前 4 动作 10 组全程在无网络请求、无服务端下本地完成；`+30s` 逻辑已有单测覆盖）。
2. **真机物理手感与厂商后台限制未在实体手机复核**：本次按用户指示由 MuMu Android 15 模拟器替代真机测试；物理马达震感、国内各厂商 ROM 省电策略及单手 3 秒记组真机录屏待实体手机按需复核。
3. **35 个内置中文动作待用户审阅**：见 `src/db/seedExercises.ts`，待用户确认增删并验收 M1。

## 流水 5 — 2026-12-15 M1 验收通过、清理文档过时描述并启动 M2

**类型**：验收与里程碑切换（M1 → `✅ 已验收`，M2 → `🚧 实现中`）
**工作线**：单线，分支 `main`

### 记录

- **M1 验收通过**：用户确认按计划推进，M1（含 35 个内置中文动作与 MuMu Android 15 实测结果）置为 `✅ 已验收`。
- **清理文档过时描述**：更新 `README.md:5-7` 去除「尚无代码」并补充本地运行/测试命令；更新 `AGENTS.md:4` 去除过时的 M0 状态复述，保持 `docs/PROGRESS.md` 为唯一进度状态副本。
- **启动 M2**：按 `docs/PLAN.md` §4.3 与 ADR 0001 进入 M2（训练计划 × 训练周类型正交矩阵 + 同次数重量继承 + 渐进提示 + 训练阶段）开发。

### 证据指针

- 文档修正：`README.md:5-7`、`AGENTS.md:4`
- M1 基线提交：`cdea98b`、`3b144c6`、`c4d129c`

## 流水 6 — 2026-12-15 完成 M2 训练计划 × 训练周类型正交矩阵、同次数重量继承与渐进提示

**类型**：实现方收尾（M2 → `🔶 待验收`）
**工作线**：单线，分支 `main`

### 记录

- **Schema v2 迁移与领域纯函数**：
  - `src/db/schema.ts:260-266` & `src/db/migrations.ts:22-26`：新增 v2 迁移（`plans.is_archived` 列、继承查询复合索引 `ix_sets_inheritance`、`ix_sessions_week_type`，以及 `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('cycle_mode_enabled', '0')` 确保周期模式默认关闭）；`plans` / `plan_exercises` / `plan_exercise_targets` 仍严禁含任何重量列（ADR 0001）。
  - `src/domain/plan.ts`：实现 ISO 自然周键 `getIsoWeekKey`、`resolveEffectiveWeekState`（关闭周期模式统一走 `plain`；开启后新自然周沿用提醒或按周期顺序自动推进 + 允许手动覆盖）、`isSessionCompletedAsPlanned`（`COUNT(normal) === target_sets` 且每组达标，单侧看每侧次数，热身组排除）、`evaluateProgressionHint`（增肌期「可尝试加重」、减脂期「保持住了」/「掉重量」、未设置「上次全部完成」，偏离计划一律不提示）、`formatLastPerformance`（如「上次：3×3 @ 90kg」）。
- **Repository 层与事务快照生成**：
  - `src/db/repositories/planRepo.ts`：训练计划 CRUD、归档/恢复、共享动作清单增删与排序（改一次全周类型同步）、正交目标预设读写（无重量列）。
  - `src/db/repositories/cycleRepo.ts` & `src/db/repositories/settingsRepo.ts`：训练周类型、周期模式设置、训练阶段三态持久化。
  - `src/db/repositories/inheritanceRepo.ts`：单条索引 SQL 按 `(exercise_id, week_type_id, target_reps)` 取最近已完成正式组重量（排除热身组与偏离次数的记录）；无记录留空并查其他周类型最近记录作为灰字提示；汇总上次实际执行情况与近两次会话重量供渐进提示使用。
  - `src/db/repositories/sessionRepo.ts`：实现 `startSessionFromPlan`（单事务生成当日 `session_exercises` 快照与预填 `workout_sets`）与 `updateSessionExerciseTargets`（仅改当天快照，不反向污染原模板）。
- **Zustand Store 与 Expo Router UI 闭环**：
  - `src/store/workoutStore.ts`：接入训练计划、周期模式、训练周类型、训练阶段与动作继承上下文；正式组休息时长按「当次目标覆盖 → 动作默认 → 训练周类型默认 → 120s」三级优先级取值（热身组仍恒为 60s）。
  - `app/plans/index.tsx` & `app/plans/[id].tsx`：训练计划列表/归档、周期模式开关、本周周类型与周期顺序预设、训练阶段三态切换、正交矩阵目标编辑（界面零重量字段）。
  - `app/index.tsx`、`app/workout/[id].tsx`、`src/ui/ExerciseCard.tsx`：首页顶部「训练计划」入口、周期/阶段状态条、新周确认条、训练计划一键开练；训练页展示上次实际执行灰字、三态渐进提示、其他周类型灰字参考与当次目标内联微调。

### 证据指针

- M2 实现与文档清理提交：`78ad4da`
- 数据层与领域：`src/types/domain.ts`、`src/db/schema.ts:260-266`、`src/db/migrations.ts:22-26`、`src/domain/plan.ts`、`src/db/repositories/{planRepo,cycleRepo,inheritanceRepo,sessionRepo,settingsRepo}.ts`
- 状态与 UI：`src/store/workoutStore.ts`、`app/_layout.tsx`、`app/index.tsx`、`app/plans/index.tsx`、`app/plans/[id].tsx`、`app/workout/[id].tsx`、`src/ui/ExerciseCard.tsx`
- 自动化测试（`npm test` → 退出码 `0`，**7 suites / 95 tests 全通过**，基于 Node v24 `node:sqlite` 真实内存 SQLite）：
  - `src/__tests__/migrations.test.ts`（DoD #1：`cycle_mode_enabled='0'`、v2 迁移与模板无重量列）
  - `src/__tests__/m2.plan-matrix.test.ts`（DoD #1 周期模式与新周推进、DoD #2 同一计划 × 3 周类型生成 3 套组次、DoD #3 当天改目标不污染模板）
  - `src/__tests__/m2.inheritance-progression.test.ts`（DoD #4 同次数继承/排热身组/其他周类型灰字提示、DoD #5 偏离计划不提示、DoD #6 训练阶段三态与减脂掉重量）
  - `src/__tests__/m2.perf.test.ts`（DoD #7 10,000 组真实 SQLite 压测：`queryInheritedWeight` **`0.000 ms`**、`getExerciseSessionContext` **`3.000 ms`**（≤ 50ms）；`startSessionFromPlan` 6 动作 24 组 **`4.000 ms`**（≤ 100ms））
- 类型检查：`npm run typecheck`（`tsc --noEmit`）→ 退出码 `0`
- Android Metro 打包：`npx expo export --platform android` → 退出码 `0`（1261 modules，`3MB` `.hbc` bundle）
- 术语扫描：`app/` 与 `src/` 无 `GLOSSARY.md` `_Avoid_` 禁用词

### 未验证 / 待办项

1. **M2 模拟器 / 真机手工交互走查未执行**：本条通过真实 `node:sqlite` 内存库集成测试、1 万组基准测试与 Android Metro 导出完成验证，尚未在 MuMu 模拟器或实体 Android 真机重编 APK 进行手工点按验收。

## 流水 7 — 2026-12-15 M2 独立对抗式审查、P1/P2 缺陷修复与跨机交接

**类型**：实现补充与缺陷修复（M2 保持 `🔶 待验收`）
**工作线**：单线，分支 `main`

### 记录

- **独立对抗式审查**：对照 `docs/PLAN.md` §4.3、`docs/adr/0001-orthogonal-plan-week-type-matrix.md` 与 `GLOSSARY.md` 对 M2 实现与测试做独立审查，核实并修复 5 项 P1 缺陷与 2 项 P2 细节：
  1. **助力 / 计时渐进提示语义修正**（`src/domain/plan.ts`、`src/db/repositories/inheritanceRepo.ts`、`src/types/domain.ts`、`src/ui/ExerciseCard.tsx`）：`evaluateProgressionHint` 按 `trackingType` 区分文案——助力动作增肌期改为「可尝试减助力」、减脂期助力变大改为「助力增加」；计时动作增肌期改为「可尝试延长时间」。
  2. **当天改小目标组数自动裁剪**（`src/db/repositories/sessionRepo.ts`）：`updateSessionExerciseTargets` 改小 `targetSets` 时按 `set_index DESC` 软删除多余未完成正式组，不误删已完成组与热身组。
  3. **计划详情页防重复开练**（`app/plans/[id].tsx`）：补齐 `activeSession` 拦截弹窗，与首页及计划列表页行为一致。
  4. **新自然周确认条收敛**（`src/store/workoutStore.ts`）：跨周未点确认直接按计划开练时，自动确认并持久化当前展示的 `effectiveWeekTypeId`，避免确认条反复滞留。
  5. **正式组休息时长四级优先级修正**（`src/db/repositories/sessionRepo.ts`、`src/store/workoutStore.ts`）：开练快照不再提前写死周类型默认休息，使运行期严格按「当次目标覆盖 → 动作默认 → 训练周类型默认 → 120s」回退（热身组仍恒为 60s）。
  6. **P2 展示与术语细节**：单侧动作「上次执行」标明 `(每侧)` 且缺重量时不显示 `@ 0kg`；`app/plans/index.tsx` 副标题统一为「训练计划不存重量」。
- **补齐回归测试与索引实证**：新增 11 条回归测试，并在 `src/__tests__/m2.perf.test.ts` 中通过代理捕获真实继承 SQL 执行 `EXPLAIN QUERY PLAN`，实证命中 `ix_sets_inheritance` 索引且无 `workout_sets` 全表扫描。
- **本机 MuMu（`x86_64`）Release APK 构建**：使用 `-PreactNativeArchitectures=x86_64` 成功产出单 ABI Release APK（`android/` 已由 `.gitignore` 忽略，不入库）。

### 证据指针

- 修复与回归测试提交：`641693a`（12 文件变更：`app/plans/{index,[id]}.tsx`、`src/domain/{plan,workout}.ts`、`src/db/repositories/{inheritanceRepo,sessionRepo}.ts`、`src/store/workoutStore.ts`、`src/types/domain.ts`、`src/ui/ExerciseCard.tsx`、`src/__tests__/m2.{inheritance-progression,plan-matrix,perf}.test.ts`）
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npm test` → 退出码 `0`（**7 suites / 106 tests 全通过**）
- 索引执行计划实测（`src/__tests__/m2.perf.test.ts:227-275`）：
  `SEARCH ws USING INDEX ix_sets_inheritance (exercise_id=? AND set_type=? AND is_completed=?) | SEARCH s USING INDEX sqlite_autoindex_workout_sessions_1 (id=?) | USE TEMP B-TREE FOR LAST TERM OF ORDER BY`
- 术语扫描：`app/` 与 `src/` 无 `GLOSSARY.md` `_Avoid_` 禁用词违规
- 本地 APK 产物（不入库，本机路径）：`android/app/build/outputs/apk/release/app-release.apk`（`33,164,821` 字节，2026-12-15 `17:24:55`，`x86_64` 单 ABI）

### 未验证 / 交接说明

1. **M2 模拟器 / 真机真人手测尚未执行**：当前电脑尚未启动 MuMu 完成 7 组真人手测清单（默认关闭周期模式与零重量红线、正交矩阵切换、当天微调含改小组数裁剪、同次数继承排热身组与灰字参考、渐进提示三态含助力/计时文案、计划详情页防重与归档、单手体感），故 M2 保持 `🔶 待验收`。
2. **另一台电脑续作指引**：
   - 拉取最新 `main` 后执行 `npm install && npm test` 核对基线（7 套件 / 106 用例）。
   - 如需在另一台电脑运行模拟器/真机手测，先按 `docs/PLAN.md` §5.1 配好 `ANDROID_HOME`（或 `android/local.properties`），再用 `npx expo prebuild --platform android --no-install` + 单 ABI 构建（模拟器 `'-PreactNativeArchitectures=x86_64'` / 实体机 `'-PreactNativeArchitectures=arm64-v8a'`）；日常 M3 调试建议使用 Debug/Dev 包配合 Metro 热重载。
   - 用户确认 M2 真人手测通过后，再写验收流水将 M2 置为 `✅ 已验收` 并启动 M3。

## 流水 8 — 2026-12-16 M2 真人手测多轮体验打磨闭环与 M2 验收通过

**类型**：实现优化 + 验收通过（M2 → `✅ 已验收`，进入 M3 待启动）
**工作线**：单线，分支 `main`

### 记录

- **MuMu Android 15 多轮真人实测反馈闭环**（提交 `2a8c457`）：
  1. **训练周类型全链路同步与一键直切**：修复计划详情页切换训练周类型未同步全局状态导致开练卡死在旧周类型的问题；首页（周期模式开启时）与训练页摘要区下方均新增「力量周 / 耐力周 / 减载周」三按钮一键切换（训练中 0 组秒切，已有已完成组确认后保留已完成组并按新周类型重建未完成组与继承重量）。
  2. **自定义循环持久预设**：支持自由增删拼装周期序列并保存为独立持久预设（`app_settings.custom_cycle_presets`），与内置预设平级展示、互切不重置、支持删除。
  3. **记组与倒计时核心体验**：`Stepper` 支持负重/助力直接键盘输入；新增「自重 / 负重」切换胶囊（自重记 `0kg`，上次执行与灰字参考显示「自重」）；每组支持删组且剩余正式组号动态重排、删组按钮远离打勾防误删；按计划达标后不再自动追加空组；底部倒计时条新增 `-30s` 并支持点击展开 `RestTimerModal` 大屏倒计时（内置 `1:00 ~ 5:00` 每半分钟预设），且通过 `rest_start_timestamp` 实现按本轮已休息时间连续重算终点；计时动作修正目标单位为「秒」并在计时中直接打勾时自动结算停表。
  4. **计划管理与单独加练闭环**：支持彻底删除训练计划（软删除 `plans.deleted_at`，保留历史训练日志）；计划编辑页支持显式「保存」返回、底栏按钮均分、添加动作弹窗支持直接「+ 新建动作」并一步加入计划；训练页新增「放弃训练」不留垃圾日志；主界面并列放置「单独加练」一级入口（选动作 1 步开练，不挂靠也不污染任何训练计划）。
- **M2 验收通过**：用户在 MuMu（Android 15，`x86_64`）实测确认 M2 全部核心能力与体验优化均达预期，正式签字 **M2 验收通过**（`✅ 已验收`）。

### 证据指针

- 优化与回归测试提交：`2a8c457`（20 文件变更，含新增 `src/ui/RestTimerModal.tsx` 与 4 个回归测试套件）
- 类型检查：`npm run typecheck`（`tsc --noEmit`）→ 退出码 `0`
- 单元测试：`npm test` → 退出码 `0`（**11 suites / 128 tests 全通过**）
- 术语扫描：`app/` 与 `src/` 无 `GLOSSARY.md` `_Avoid_` 禁用词违规
- MuMu Android 15 最终实测包（本机产物，不入库）：`android/app/build/outputs/apk/release/app-release.apk`（`33,226,481` 字节，2026-12-16 `14:58:42`，`x86_64` 单 ABI，`adb logcat` 零 JS 报错/闪退）

### 交接说明

- M2 已正式收口；启动 M3 前建议先参考 Skulpt / Flex 成熟方案用简短交互稿对齐训练日历、单动作曲线/PR 与 JSON 导出导入页面，再进入编码（日常 UI 调试优先走 Dev 包 + Metro 热重载提速）。

## 流水 9 — 2026-12-16 完成 M3 统计视图、JSON 全量备份与训练计划模板分享

**类型**：实现方收尾（M3 → `🔶 待验收`）
**工作线**：单线，分支 `main`

### 记录

- **交互对齐与依赖安装**：确认保持轻量 Stack 导航（首页新增「统计」与「数据备份」快捷入口、「最近完成」支持点击复盘）、单动作「次数」曲线按单组最高次数 `MAX(reps)` 聚合（节点详情附当日总正式组数与总次数）、模板分享采用系统文件 + 剪贴板文本双通道；安装 Expo SDK 58 官方兼容依赖 `react-native-svg`、`expo-file-system`、`expo-sharing`、`expo-document-picker`、`expo-clipboard`。
- **统计、训练日历与 PR 数据层**：
  - 数据库 schema 升级至 v3（`src/db/schema.ts`、`src/db/migrations.ts`），补齐月度日历与单动作历史查询索引。
  - 新增 `src/domain/stats.ts` 与 `src/db/repositories/statsRepo.ts`：总容量严格排除热身组、未完成组与软删除组，单侧动作按双侧计，计时动作单独统计不混入容量；日历按月聚合走单条 `GROUP BY local_date` SQL（无 N+1）；单动作曲线支持 `重量 / 次数 / 容量`（及计时/助力适配）与 `近1月 / 近3月 / 近1年 / 全部` 切换；PR 覆盖最大重量、单次最大容量、同次数最大重量列表及计时/助力 PR。
- **JSON 全量备份与训练计划模板分享服务**：
  - 新增 `src/domain/backup.ts` 与 `src/db/repositories/backupRepo.ts`：导出带 `kind: 'full_backup'`、`schema_version`、`exported_at` 与 10 张业务表（`app_settings` 白名单过滤敏感键、不含 `sync_state`）；导入支持严格格式校验、导入前预览与单事务 LWW 合并（`deleted_at` 非空绝不复活，异常整事务回滚），事务内预加载状态 Map 保证 1 万组导入 ≤ 5s。
  - 新增 `src/domain/templateShare.ts` 与 `src/db/repositories/templateShareRepo.ts`：导出带 `kind: 'template'` 与白名单字段（严格遵守 ADR 0001，零重量字段、零个人记录），导入做白名单硬校验与缺失动作/周类型预览，单事务落盘保证动作清单、顺序与周类型目标组次完全一致。
- **M3 页面与交互闭环**：
  - 新增 `src/ui/LineChart.tsx`（`react-native-svg` 轻量折线图）、`app/stats/index.tsx`（训练日历月视图 + 选中日训练卡片 + 动作曲线列表）、`app/stats/exercise/[id].tsx`（PR 摘要、同次数 PR 芯片条、多口径折线图、历史记录时间线）、`app/settings/data.tsx`（数据概览、JSON 导出与导入预览 Sheet）。
  - 更新 `app/index.tsx`（新增「统计」「数据备份」入口，「最近完成」可点击复盘）、`app/exercises.tsx`（动作行直达历史曲线/PR）、`app/plans/[id].tsx`（双通道「分享模板」）、`app/plans/index.tsx`（双通道「导入模板」与预览 Sheet）、`app/_layout.tsx`。

- **MuMu Android 15 首轮构建与手测反馈（已定位根因，待下轮修复）**：
  - 本地打包 `x86_64` Release APK 并安装启动成功（`dbOpenMs=49ms`，`logcat` 零 JS 报错/闪退）。
  - 正向确认：第二次训练重量正常继承。
  - 待修复 4 项（均已定位至精确行号并对齐方案）：
    1. **历史训练日志复盘不显示**：`app/workout/[id].tsx:56` 只读 `activeSession`（`getActiveSession` 仅查 `status='active'`），缺少按 `id` 加载已完成训练日志的只读复盘视图；
    2. **返回动画方向错误（从右到左而非从左到右）**：`app/workout/[id].tsx:384`、`app/stats/exercise/[id].tsx:583`、`app/plans/[id].tsx:596` 返回按钮误用 `router.replace`，需统一改为 `router.canGoBack() ? router.back() : router.replace(...)` 并在 `app/_layout.tsx` 增补 `animationTypeForReplace: 'pop'`；
    3. **新增删除历史训练日志**：在 `sessionRepo.ts` 新增单事务 `softDeleteSession`（同时软删 `workout_sessions` 与 `workout_sets`，不动其他进行中会话），在复盘页提供二次确认删除入口并刷新首页与统计日历；
    4. **正式组重量向后跟进（用户已确认方案 A）**：正式组打勾完成后自动将 `weightKg` / `assistWeightKg` 同步给同动作后续未完成正式组（仅覆盖空值或未手动改过的组，热身组不触发）。

### 证据指针

- 统计与日历实现：`src/domain/stats.ts`、`src/db/repositories/statsRepo.ts`、`src/ui/LineChart.tsx`、`app/stats/index.tsx`、`app/stats/exercise/[id].tsx`
- 备份与模板分享实现：`src/domain/backup.ts`、`src/db/repositories/backupRepo.ts`、`src/domain/templateShare.ts`、`src/db/repositories/templateShareRepo.ts`、`app/settings/data.tsx`、`app/plans/index.tsx`、`app/plans/[id].tsx`
- 迁移与测试套件：`src/db/schema.ts`、`src/db/migrations.ts`、`src/__tests__/stats.test.ts`、`src/__tests__/backup.test.ts`、`src/__tests__/templateShare.test.ts`
- 类型检查：`npm run typecheck`（`tsc --noEmit`）→ 退出码 `0`
- 单元测试与基准：`npx jest --runInBand --no-cache --silent` → 退出码 `0`（**14 suites / 150 tests 全通过**，含 1 万组日历切月查询 ≤ 200ms + `EXPLAIN QUERY PLAN` 命中索引、1 万组 JSON 导入 ≤ 5s、`导出→清库→导入→再导出` 逐表对拍、3 条非法/半截/外键异常回滚用例、双干净环境模板导入一致性与零重量字段校验）
- MuMu Android 15 首轮实测包（本机产物，不入库）：`android/app/build/outputs/apk/release/app-release.apk`（`30,686,844` 字节，2026-12-16 `17:10:01`，`x86_64` 单 ABI，启动 `dbOpenMs=49ms`，`logcat` 零 JS 报错/闪退）

### 未验证 / 待办项

1. **首轮 MuMu 手测 4 项修复尚未实施**：上述复盘只读视图、返回动画、删历史记录、正式组重量跟进 4 项已在交接前暂停实施，工作区保持在 M3 基线（14 套件 / 150 用例全绿）；下轮会话可直接开工修复并补回归单测。
2. **M3 其余真机项待复测**：1 万组日历切月真机冷渲染计时、SVG 折线图触摸、系统文件分享/导入与双通道模板分享待下轮重装 MuMu 一并验证。
3. **外层统一提交**：按 `AGENTS.md` 纪律未自行执行 `git commit` / `git push`，留待外层提交（收尾提交建议：`docs(ledger): 流水 9 — 完成 M3 统计视图、JSON 备份与模板分享`）。

## 流水 10 — 2026-12-17 落地 M3 首轮手测 4 项修复、补齐回归单测并打通 Debug 包 + Metro 调试流

**类型**：实现方收尾与模拟器阶段复测（M3 保持 `🔶 待验收`）
**工作线**：单线，分支 `main`

### 记录

- **落地首轮 MuMu 手测确认的 4 项修复**：
  1. **历史训练日志只读复盘页**：在 `src/db/repositories/sessionRepo.ts` 新增 `getSessionReview(id)`（按 `id` 读取已完成/历史训练日志、未软删训练组及对应动作含已归档动作，不干扰进行中会话）；在 `app/workout/[id].tsx` 区分进行中与历史只读复盘视图，不存在或已软删时展示空态与返回按钮。
  2. **返回动画改为从左到右 pop**：在 `app/_layout.tsx` 增补 `animationTypeForReplace: 'pop'`，并将 `app/workout/[id].tsx`、`app/stats/exercise/[id].tsx`、`app/plans/[id].tsx` 的返回按钮统一改为 `router.canGoBack() ? router.back() : router.replace(...)`。
  3. **单事务删除历史训练日志与联动刷新**：在 `src/db/repositories/sessionRepo.ts` 新增单事务 `softDeleteSession(sessionId)`（同步软删 `workout_sessions` 与对应 `workout_sets`，不触碰其他会话）；在 `src/store/workoutStore.ts` 新增 `deleteHistorySession` 与 `refreshRecentSessions`；在 `app/workout/[id].tsx` 复盘页提供二次确认删除入口，删除返回后首页「最近完成」（`app/index.tsx`）与统计日历（`app/stats/index.tsx` `useFocusEffect`）自动刷新。
  4. **正式组完成后重量向后跟进（方案 A）**：在 `src/domain/workout.ts` 抽离纯函数 `computeWeightFollowForwardUpdates`（仅正式组打勾完成触发，将 `weightKg` / `assistWeightKg` 同步给同动作后续未完成正式组，保留用户手改过的非空后续组，热身组与计时动作不触发）；在 `src/store/workoutStore.ts` 追踪会话内手改记录并在 `completeSet` 时同步落盘 SQLite。
- **补齐回归单测**：新增 `src/__tests__/m3.fixes.test.ts`（+12 条用例，覆盖历史复盘读取、单事务软删与隔离、删除后统计/首页排除、重量向后跟进纯函数与 Store + SQLite 落盘）。
- **Android 调试流优化与 MuMu（Android 15）阶段实测**：
  - 采纳本地经验加固 `android/build.gradle`（CMake 短路径 `D:/s/<module>`、`-DCMAKE_OBJECT_PATH_MAX=240`、阿里云 Maven 镜像）与 `android/gradle.properties`（`-Xmx4096m`），编出 `x86_64` Debug APK 装入 MuMu（`127.0.0.1:16384`）并跑通 `npx expo start --port 8081 --localhost` Metro 热重载。
  - 已在 MuMu 实测通过：首次开库 `dbOpenMs=223ms` 且零 JS 报错；新建训练计划 `PushDay` 并添加「杠铃卧推」；模板分享（剪贴板 JSON 导出，零重量字段、零个人记录）；`app/plans/[id].tsx` 返回按钮（pop）；导入模板（剪贴板粘贴预览）；按计划开练生成 3 组「杠铃卧推」。
  - 后续清单实测按用户指令暂停（已确认 `dsh` 在 Windows 下通过 `--permission-mode danger-full-access --approval-policy never` 调用 PowerShell 7.7 可完整接管长程 `adb` 测试）。

### 证据指针

- 4 项修复实现：`src/db/repositories/sessionRepo.ts:191,328`、`src/domain/workout.ts:173`、`src/store/workoutStore.ts:20,388,390,795,1017,1022`、`app/_layout.tsx:19`、`app/workout/[id].tsx`、`app/plans/[id].tsx`、`app/stats/exercise/[id].tsx`、`app/index.tsx`
- 回归单测套件：`src/__tests__/m3.fixes.test.ts`
- 类型检查：`npm run typecheck`（`tsc --noEmit`）→ 退出码 `0`
- 单元测试：`npx jest --runInBand --no-cache --silent` → 退出码 `0`（**15 suites / 162 tests 全通过**）
- 术语扫描：改动及新增 9 个文件扫描 `GLOSSARY.md` `_Avoid_` 禁用词 → `0` 命中
- Debug APK 产物（本地构建，不入库）：`android/app/build/outputs/apk/debug/app-debug.apk`（`85,069,265` 字节，2026-12-16 `23:50:29`，`x86_64`；MuMu Android 15 首次开库 `dbOpenMs=223ms`）

### 未验证 / 待办项

1. **MuMu 剩余清单项待续测**：正式组重量向后跟进结果核验、完成训练 → 历史训练日志只读复盘页、统计日历 / 单动作曲线（SVG 折线图触摸与维度切换）、数据备份页、删除历史训练日志与首页/统计刷新、全程 `logcat` 校验，以及还原 MuMu `displayId=2` 临时分辨率（`wm size reset -d 2` / `wm density reset -d 2`）。
2. **M3 封版 Release APK 未重打**：上述调试阶段使用的是 Debug + Metro 包，待全部清单复测通过后，再按单引号锁定 `'-PreactNativeArchitectures=x86_64'` 重打最终 Release APK 供 M3 验收。
3. **工作区未提交文件**：含本次修复改动与回归单测，以及 Expo 自动更新的 `tsconfig.json` 与既有未提交 `package-lock.json`；按 `AGENTS.md` 纪律未执行 `git commit` / `git push`，留待外层统一提交（收尾提交建议：`docs(ledger): 流水 10 — 落地 M3 首轮手测 4 项修复与回归单测`）。

## 流水 11 — 2026-12-17 M3 适老化 UI 深度打磨、专业人体解剖图、周期第 N 周精确切换与 M3 验收通过

**类型**：实现 + 真人手测闭环 + 验收方通过（M3 → `✅ 已验收`，进入 M4 待启动）
**工作线**：单线，分支 `main`

### 记录

- **M3 适老化大字高对比 UI 重构（结合支付宝长辈版 / 微信关怀模式调研）**：
  - **首页瘦身与重构**（`app/index.tsx`、`src/ui/Icons.tsx`）：移除首页「最近完成」区块；新增基于 `react-native-svg` 的矢量图标；顶部新增「训练周期」快捷控制条（首页一键开关周期模式，开启时按循环序列直接渲染带周次序号的大按钮如 `第1周·力量 / 第2周·力量 / 第3周·耐力 / 第4周·减载`，支持一键切换具体周次）；Hero 计划卡同时展示主要训练部位色块与具体动作名称清单；合并重叠的「单独加练 / 空白开练」为单一通栏大按钮「自由开练」；底部重排为 2×2 大瓷贴功能宫格（训练计划 / 训练日历 / 动作库 / 数据备份），并补齐首页统一开练互斥锁防并发建双会话。
  - **训练日历多行色块 + 开源人体解剖图 + 统一二级页**（`src/ui/muscleColors.ts`、`src/ui/BodyMuscleMap.tsx`、`src/domain/stats.ts`、`src/db/repositories/statsRepo.ts`、`app/stats/index.tsx`、`app/stats/day/[date].tsx`）：定义 7 大肌群统一高对比色块令牌；日历格拉高至 `minHeight: 74` 并在日期下方以多行彩色小色块展示当日部位；安装开源 `react-native-body-highlighter`（MIT，复用 `react-native-svg`）在日历下方渲染正面+背面专业人体肌肉解剖分色图及本月 7 色图例；彻底移除日历底部抽屉框，新增二级页 `app/stats/day/[date].tsx`，点击任意有训练的日期统一跳转二级页查看当日全部训练场次并进入复盘。
  - **训练计划页、可视化自定义循环与常规组次联动**（`app/plans/index.tsx`、`app/plans/[id].tsx`、`src/db/repositories/settingsRepo.ts`、`src/store/workoutStore.ts`、`src/domain/backup.ts`）：列表页顶部周期配置收拢为紧凑摘要大卡（显示 `第 X/N 周 · 周类型名`）+「周期设置」底部抽屉，抽屉内提供可视化周次时间轴（标注「本周」、点选改类型/前移/后移/移除、`+ 力量 / + 耐力 / + 减载` 大按钮、预设独立大热区删除与二次确认）；持久化 `cycle_index`（并加入备份白名单）与 `setCycleStepIndex`，支持跨自然周取模自动回绕循环；计划列表卡同步展示部位色块与具体动作清单；计划详情页在关闭周期模式时隐藏三周分段、直接编辑 `plain` 常规目标组次，并补齐归档二次确认与 `←` 返回收起键盘防残留。
  - **零打勾记录开练返回自动放弃**（`src/domain/workout.ts`、`app/workout/[id].tsx`、`src/__tests__/m3.fixes.test.ts`）：新增 `shouldAutoDiscardWorkoutOnBack`，进行中训练在 `0` 组打勾完成时点击 `←` 或系统返回静默自动放弃，已有 `≥ 1` 组打勾则保留进行中状态。
  - **后续演进规划登记**（`docs/PLAN.md` §4.6）：将周/月/年训练统计、同比/环比对比与年度训练报告纳入 M4 之后（v1.1）演进规划，MVP 阶段暂不实现。
- **独立对抗式审查与真人多轮手测闭环**：按 Obsidian 经验卡执行独立对抗式审查并完成全部 3 项 P2 瑕疵修复；用户已在 MuMu（Android 15）最新 Release APK 上完成真人手测并明确回复 **「M3已验收」**（决策：✅ M3 已验收通过）。
- **轮转评估**：账本当前 11 条流水，体量可控，暂不启用 `ledger-rotation`。

### 证据指针

- 首页与矢量图标：`app/index.tsx`、`src/ui/Icons.tsx`、`src/ui/components.tsx`
- 肌群色块、人体解剖图与日历二级页：`src/ui/muscleColors.ts`、`src/ui/BodyMuscleMap.tsx`、`src/domain/stats.ts`、`src/db/repositories/statsRepo.ts`、`app/stats/index.tsx`、`app/stats/day/[date].tsx`
- 周期第 N 周、计划页与常规组次：`src/db/repositories/settingsRepo.ts`、`src/store/workoutStore.ts`、`src/domain/backup.ts`、`app/plans/index.tsx`、`app/plans/[id].tsx`
- 零记录自动放弃与回归单测：`src/domain/workout.ts`、`app/workout/[id].tsx`、`src/__tests__/m3.fixes.test.ts`、`src/__tests__/stats.test.ts`
- 后续规划文档：`docs/PLAN.md:449-459`
- 类型检查：`npm run typecheck`（`tsc --noEmit`）→ 退出码 `0`
- 单元测试：`npx jest --runInBand --no-cache --silent` → 退出码 `0`（**15 suites / 168 tests 全通过**）
- 最终封版 Release APK（本地构建，不入库）：`android/app/build/outputs/apk/release/app-release.apk`（`35,478,535` 字节，2026-12-17，`x86_64`）；MuMu Player 12（Android 15，`127.0.0.1:16384`）安装覆盖成功，冷启动 `TotalTime=611ms`、`dbOpenMs=39ms`（PID `9701`），`logcat` 零 JS 报错、零闪退。
- 未实测说明：1 万组日历切月 ≤ 200ms 已由真库集成单测 + `EXPLAIN QUERY PLAN` 实证命中索引通过，未单独向模拟器灌入 1 万条测试数据做真机冷计时，模拟器小数据集切月实测流畅，用户已认可并通过 M3 验收。

### 交接说明

- 按 `AGENTS.md` 纪律未自行执行 `git commit` / `git push`，留待外层统一提交（收尾提交建议：`docs(ledger): 流水 11 — M3 适老化 UI 升级、人体解剖图与 M3 验收通过`）。
- 下一会话按 `session-handover` 读取 `## 1. 当前入口` + `docs/PLAN.md` §4.5 + `docs/adr/0003-local-first-async-sync-and-lightweight-server.md`，正式启动 **M4（Go + SQLite WAL 轻量同步服务端 + 客户端可选后台增量同步 + HTTPS 部署）**。

## 流水 12 — 2026-12-17 M4 架构收敛为整包快照云备份与在线模板短码分享（新增 ADR 0004）

**类型**：文档与架构决策（不改变任务完成状态：M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **通过多轮 `/grill-with-docs` 对齐并冻结 M4 架构（新增 ADR 0004）**：
  - 结合无付费域名/无 ICP 备案及目标服务器（国内公网 IPv4，实测 `80` / `443` 端口不可达）约束，同时保留向健身搭子提供公网直连与模板推送的需求，正式将 M4 从原版「实体级增量同步 + `server_seq` 游标」收敛为：
    1. **多用户整包 JSON 快照云备份**：直接复用 M3 已验证的 JSON 备份格式（gzip 压缩），服务端维护单调 `revision` 乐观锁；遇 `409` 时客户端先拉取云端快照并调用 M3 既有同 `id` LWW 合并事务后再重推；每账号保留最近 **5 份**历史快照。
    2. **在线「训练计划」模板短码分享**：登录用户可上传不含重量字段的训练计划生成 6~8 位短码（7 天自动过期），搭子免登录即可凭短码拉取导入。
    3. **无付费域名 HTTPS 与客户端配置**：采用 DuckDNS 免费子域名 + DNS-01 自动签发 Let's Encrypt 证书 + 高位端口（如 `:8443`）；客户端内置默认服务端地址且支持在设置页手动修改。
- **同步文档与外部知识库**：
  - 新建 `docs/adr/0004-snapshot-cloud-backup-and-template-share-codes.md`（正式取代 ADR 0003 中的增量同步条款，保留 Local-First、邀请码鉴权与 HTTPS 硬约束）。
  - 同步更新 `docs/PLAN.md` §4.5（范围、关键技术点与 DoD）与 §5.1 / §5.2 的 HTTPS 部署说明。
  - 同步更新 Obsidian 项目总览卡片 `D:\Study\Project\my-doc\knowledge\10-Projects\SnapSet.md`。
- **构建并发布 M3 Android 真机 `arm64-v8a` Release APK**：
  - 此前本地封版 `app-release.apk` 仅含 `x86_64`（供 MuMu 模拟器使用）；本轮按用户要求执行 `.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a'` 重打真机包（`34,754,944` 字节，仅含 `arm64-v8a` 27 个 `.so`，SHA256 `e66ec88c9a6503f0cd4c212424c04bb0195feed49b9b4c16f1433a96975959dd`），并已上传至 GitHub Release `v0.3.0-m3` 供直接下载安装。

### 证据指针

- 新 ADR：`docs/adr/0004-snapshot-cloud-backup-and-template-share-codes.md`
- 计划更新：`docs/PLAN.md` §4.5（M4 范围、关键技术点与 DoD）及 §5.1 / §5.2
- Obsidian 项目卡：`D:\Study\Project\my-doc\knowledge\10-Projects\SnapSet.md`
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a'` → 退出码 `0`（`34,754,944` 字节，`lib/arm64-v8a`，SHA256 `e66ec88c9a6503f0cd4c212424c04bb0195feed49b9b4c16f1433a96975959dd`）
- GitHub Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.0-m3`（附件 `snapset-v0.3.0-m3-arm64-v8a.apk`）
- 服务器端口探测：`47.109.196.250` TCP `80` / `443` → `TcpTestSucceeded = False`

### 交接说明

- 按用户明确指令完成本轮文档提交并推送 `origin/main`；下一会话可直接按 `docs/PLAN.md` §4.5 与 ADR 0004 启动 M4。

## 流水 13 — 2026-12-17 落地真机首测 5 项体验优化与隐藏缺陷修复并发布 v0.3.1-m3 真机 APK

**类型**：真机体验补丁与缺陷修复（M3 保持 `✅ 已验收`，本次 5 项优化待真机复测；M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **1. 适老化 UI 屏幕自适应与防大字溢出**：
  - 新增 `src/ui/responsive.ts`（基于 `useWindowDimensions().width` 以 `390` 为基准做 `clamp(width / 390, 0.85, 1.15)` 缩放并提供 `rs/rf/isCompact/useResponsive`）。
  - 将 `src/ui/components.tsx`（Stepper）、`src/ui/SetRow.tsx`（头部控件与单侧左右次数输入框）、`app/workout/[id].tsx`（小屏倒计时条）、`src/ui/RestTimerModal.tsx`（大屏时钟）、`app/stats/index.tsx`（月份栏/日历格/肌群色块）与 `app/index.tsx`（顶部标题/状态胶囊）改为弹性自适应布局并补充 `maxFontSizeMultiplier` / `adjustsFontSizeToFit` 限制。
- **2. 大屏倒计时「下一组」快捷卡片**：
  - 改造 `src/ui/RestTimerModal.tsx` 与 `app/workout/[id].tsx`：将快捷时长收拢为一行常用档（`1:00 / 1:30 / 2:00 / 3:00`），下半屏展示下一个未完成组的动作名、组序号与预设数值，支持单手微调并一键「完成下一组」直接落库打勾开启下一轮倒计时。
- **3. 彻底解决倒计时与 GKD 跳广告规则冲突**：
  - 移除 `app/workout/[id].tsx` 与 `src/ui/RestTimerModal.tsx` 中所有字面「跳过」文案与无障碍标签，改为「结束」（小屏条）与「结束休息」（大屏弹窗）。
- **4. 训练计划预设动作「本次不做」+ 完成自动清理 + 修复渐进提示污染 Bug**：
  - 在 `src/ui/ExerciseCard.tsx` 与 `app/workout/[id].tsx` 中为无已完成组的动作卡片增加「本次不做」入口，折叠至底部「已略过动作（N）」区支持一键恢复，不触碰原训练计划模板（遵守 ADR 0001）。
  - 在 `src/db/repositories/sessionRepo.ts` 的 `finishSession` 单事务内自动软删除未完成预填组与 0 组完成的动作快照；修复 `src/db/repositories/inheritanceRepo.ts` 的 `loadRecentSessionExercises`，仅统计至少存在 1 条未软删已完成组的动作快照，彻底杜绝未做动作污染渐进提示与上次重量。
- **5. 正式组完成自动进入大屏倒计时开关**：
  - 在 `src/db/repositories/settingsRepo.ts`、`src/store/workoutStore.ts` 与 `src/domain/backup.ts` 白名单中新增持久化配置 `auto_open_rest_modal`（默认 `'0'` 关闭），在 `RestTimerModal` 顶部提供「正式组自动大屏」开关。

### 证据指针

- 改动文件：`src/ui/responsive.ts`、`src/ui/components.tsx`、`src/ui/SetRow.tsx`、`src/ui/ExerciseCard.tsx`、`src/ui/RestTimerModal.tsx`、`app/workout/[id].tsx`、`app/stats/index.tsx`、`app/index.tsx`、`src/db/repositories/sessionRepo.ts`、`src/db/repositories/inheritanceRepo.ts`、`src/db/repositories/settingsRepo.ts`、`src/store/workoutStore.ts`、`src/domain/backup.ts`
- 回归单测：`src/__tests__/experience-fixes.test.ts`、`src/__tests__/m2.final-polish.test.ts`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npx jest --runInBand --no-cache --silent` → 退出码 `0`（**16 套件 / 174 用例全通过**）
- 文案与术语扫描：倒计时 UI 字面「跳过」命中 `0`；15 个改动文件 `GLOSSARY.md` `_Avoid_` 禁用词命中 `0`
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain` → 退出码 `0`（`34,775,464` 字节，`lib/arm64-v8a`，SHA256 `E77B5606B852AF1DF43DD4792F5DD342760CB38280EC414ACEE14B0197EB275C`）
- GitHub Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.1-m3`（附件 `snapset-v0.3.1-m3-arm64-v8a.apk`）

### 交接说明

- 本轮 5 项体验优化已完成全量自动化单测与 `arm64-v8a` 真机包构建，尚待用户在 Android 真机安装 `v0.3.1-m3` 实测体验；M4 保持待启动状态。

## 流水 14 — 2026-12-17 落地 5 项已确认优化（次数 / 时长跟随与休息覆盖、计划同步条、倒计时加固、诊断日志、动作手风琴）与回归单测

**类型**：实现方收尾（5 项体验优化与回归加固 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **1. 次数 / 时长向后跟随 + 休息时间动作级覆盖**：
  - `src/domain/workout.ts`：新增字段级 `computeFollowForwardUpdates`，正式组完成后除 `weightKg` / `assistWeightKg` 外，同步实际填写的 `reps`（单侧同步 `repsLeft` / `repsRight`）与 `durationSeconds` 到同动作后续未完成且未被手改的正式组；补丁永不包含 `targetReps`（遵守 ADR 0001）。
  - `src/store/workoutStore.ts`：内存手改标记升级为按字段粒度（weight / reps / duration）；`completeSet` 应用字段级跟随并落盘 SQLite；新增 `updateTodayExerciseRestSeconds` 仅更新本次 `session_exercises.rest_seconds`；`setRestDuration` 同步写回当前触发休息动作的 `rest_seconds`，`extendRest` / `adjustRest` 仅微调当次不改动作级覆盖；`settingsRepo` 持久化 `rest_session_exercise_id` 运行态。
  - `src/ui/ExerciseCard.tsx` 与 `app/workout/[id].tsx`：「当天目标」编辑区新增「组间休息（秒）」编辑项，仅改本次训练日志快照。
- **2. 修改训练计划后进行中训练显式一键同步条**：
  - `src/db/repositories/sessionRepo.ts`：新增 `checkPlanUpdatedForActiveSession` 与单事务 `syncActiveSessionFromPlan`：已完成组 100% 保留；计划新增动作追加并生成当前周类型预设组与同次数重量继承；已有动作更新目标并仅增补 / 软删未完成正式组；计划已删动作 0 组完成则移除、已有完成组则保留；`src/db/repositories/planRepo.ts` 在计划内容变更时刷新 `plans.updated_at`。
  - `app/workout/[id].tsx`：顶部轻量提示条「训练计划已修改 · [同步到本次训练]」，支持关闭忽略；同步后刷新快照与继承上下文。
- **3. 后台倒计时提醒可靠性加固**：
  - `app.json` 与 `android/app/src/main/AndroidManifest.xml` 直接补充 `android.permission.SCHEDULE_EXACT_ALARM`、`android.permission.WAKE_LOCK`（未运行 `expo prebuild`）。
  - `src/services/restTimer.ts`：Android 通知渠道升级为 `rest-timer-v2`（`AndroidImportance.MAX`、锁屏 `PUBLIC` 可见、声音与震动开启），并在调度 / 取消 / 权限检查 / 回前台偏差接入本地诊断日志。
  - `app/settings/data.tsx`：新增「后台提醒诊断」卡片，展示通知权限状态与精确闹钟 / 电池无限制引导，支持 `Linking.openSettings()` 一键跳转系统应用设置。
- **4. 本地诊断日志收集与一键导出**：
  - 新增 `src/services/logger.ts`；`src/db/schema.ts` + `src/db/migrations.ts` 升级到 v4，新增轻量表 `diagnostic_logs`，写入后自动滚动保留最新 800 条；严格脱敏口令 / 邀请码等敏感内容；不纳入 `src/domain/backup.ts` 业务备份白名单。
  - 关键节点埋点：`app/_layout.tsx` 全局未捕获 JS 错误；`workoutStore` 冷启动环境头（平台 / 版本 / 屏幕宽高 dp / fontScale / App 版本）与开练 / 完成组 / 完成训练 / 丢弃、休息调整、计划同步；`restTimer` 调度 / 取消 / 权限 / 偏差。
  - `app/settings/data.tsx`：新增「诊断日志」卡片，展示最近条数与摘要预览，提供「一键复制诊断日志」与「导出日志文件」。
- **5. 训练页动作手风琴折叠卡片**：
  - `src/ui/ExerciseCard.tsx` 与 `app/workout/[id].tsx`：进行中训练默认仅展开首个未全部完成正式组的动作，其余收起为紧凑摘要卡（动作名 + `已完成 4/4 ✓ / 进行中 1/4 / 未开始 0/4` 进度徽章 + 上次记录摘要），点击卡片头部可展开 / 收起并支持多张同时展开；某动作全部正式组刚完成时自动收起并展开下一个未完成动作；历史只读复盘页保持全部展开。
- **6. 回归单测**：
  - 新增 `src/__tests__/m4.optimizations.test.ts`（12 用例）：次数 / 时长跟随且不动 `targetReps`、快捷时长写回 `rest_seconds` 而 ±30s 不写回、`syncActiveSessionFromPlan` 合并边界、`diagnostic_logs` 800 条滚动裁剪 / 脱敏 / 不进业务备份。
  - 更新 `src/__tests__/migrations.test.ts` 覆盖 schema v4 迁移与幂等。

### 证据指针

- 改动文件：`src/domain/workout.ts`、`src/store/workoutStore.ts`、`src/db/repositories/sessionRepo.ts`、`src/db/repositories/planRepo.ts`、`src/db/repositories/settingsRepo.ts`、`src/db/schema.ts`、`src/db/migrations.ts`、`src/services/restTimer.ts`、`src/services/logger.ts`、`src/ui/ExerciseCard.tsx`、`app/workout/[id].tsx`、`app/_layout.tsx`、`app/settings/data.tsx`、`app.json`、`android/app/src/main/AndroidManifest.xml`、`src/__tests__/m4.optimizations.test.ts`、`src/__tests__/migrations.test.ts`
- 类型检查：`npm run typecheck`（`tsc --noEmit`）→ 退出码 `0`
- 单元测试：`npx jest --runInBand --no-cache --silent` → 退出码 `0`（**17 套件 / 187 用例全通过**）
- 文案与术语扫描：倒计时 UI 禁用字面命中 `0`（统一为「结束休息」）；修改文件 `GLOSSARY.md` `_Avoid_` 禁用词命中 `0`
- 约束确认：未运行 `expo prebuild --clean`；`v0.3.2-m3` 真机 APK 构建按用户指令中途暂停，待后续需要时再构建发布
- 未实测项：Android 真机后台锁屏通知（渠道 `rest-timer-v2`）、精确闹钟授权与厂商电池无限制引导、手风琴交互与计划同步提示条真机视觉需在重打真机 APK 后补测

### 交接说明

- 按用户明确指令暂停 APK 构建并将流水 14 全部代码、单测与账本提交推送至 `origin/main`。
- 下一会话可直接重打 `arm64-v8a` Release APK 供真机验收流水 14，或按 `docs/PLAN.md` §4.5 与 ADR 0004 启动 M4。

## 流水 15 — 2026-12-17 落地 5 项 UX 优化、倒计时/通知延迟根治与 v0.3.3-m3 真机 APK 构建

**类型**：实现方收尾与真机包构建（流水 15 优化 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **前置发布与环境补全**：在本机安装并登录 GitHub CLI（`gh 2.108.0`，账号 `VGreenHand`），基于 `59a4014`（流水 14）构建并发布 `v0.3.2-m3` 真机 `arm64-v8a` Release APK（`30,259,838` 字节，SHA256 `db9e73ed9c87a1e81e731635e0be6c90678d86edeaaa941e8a5252ab0b1915d9`）。
- **1. 预设休息时间 1:00~5:00 滚轮选择（步长 30s）+ 大屏 9 档扩展**：
  - 新增纯 RN 组件 `src/ui/RestDurationPicker.tsx`（9 档 `60..300s` 底部滚轮选择器，兼容历史非 30s 整倍值展示并自动吸附最近档位）。
  - 接入 `app/plans/[id].tsx` 与 `src/ui/ExerciseCard.tsx` 的休息时间编辑；`src/ui/RestTimerModal.tsx` 快捷档位同步扩展为 1:00 ~ 5:00 横向可滚动 9 档。
- **2. 去掉步进按钮，改为纯自填数值（含大屏下一组）**：
  - `src/ui/SetRow.tsx` 移除负重/助力 `±5 / ±2.5` 与计时 `±30s / ±15s` 步进按钮，改为紧凑并排自填数值输入框（计时动作保留手动计时开始/暂停）。
  - `src/ui/RestTimerModal.tsx`「下一组」快捷卡片同步改为自填数值输入框并补充弹层内键盘避让。
- **3. Android 输入法自适应避让**：
  - `app.json` 新增 `android.softwareKeyboardLayoutMode: "resize"`，`android/app/src/main/AndroidManifest.xml` 主 Activity 设为 `android:windowSoftInputMode="adjustResize"`。
  - 新增 `src/ui/keyboardAvoidance.ts`，接入 `app/workout/[id].tsx`、`app/plans/[id].tsx` 与 `app/plans/index.tsx`，监听键盘高度动态补底部留白并在聚焦时自动滚动至可视区。
- **4. 训练组完成按钮下置 + 完成后自动折叠（点开后才显删除）**：
  - `src/ui/SetRow.tsx` 未完成组保留左上角 `×` 删除、「✓ 完成本组」大按钮移至正下方；完成后自动折叠为紧凑单行摘要且折叠态隐藏删除，点击展开后显示 `×` 删除与编辑项。
- **5. 根治下一组通知与休息倒计时延迟**：
  - `app.json` 与 `android/app/src/main/AndroidManifest.xml` 补充 `android.permission.USE_EXACT_ALARM`。
  - `src/services/restTimer.ts` 的 `DATE` trigger 启用 `delivery: 'alarmClock'`（走 Android `AlarmManager.setAlarmClock()`，防止 Doze 与厂商延迟），并新增真实精确闹钟权限查询与申请封装，接入 `app/settings/data.tsx`「后台提醒诊断」。
  - `src/store/workoutStore.ts` 与 `src/db/repositories/setRepo.ts`：`completeSet` 将当前组落盘与后续正式组跟随更新合并进单次 SQLite 事务减少起跳延迟；前台 `tickRestTimer` 归零后主动取消残留系统通知，避免迟到补响。
- **回归单测与 `v0.3.3-m3` 真机 APK 构建**：
  - 新增 `src/__tests__/restDurationPicker.test.ts`、`src/__tests__/restTimer.service.test.ts`、`src/__tests__/restTimer.store-regression.test.ts`。
  - 本地编出 `v0.3.3-m3` 真机 `arm64-v8a` Release APK（`30,278,798` 字节，仅含 `lib/arm64-v8a/` 22 个 `.so`）。

### 证据指针

- 前置 Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.2-m3`（附件 `snapset-v0.3.2-m3-arm64-v8a.apk`）
- 改动与新增文件：`app.json`、`android/app/src/main/AndroidManifest.xml`、`app/plans/[id].tsx`、`app/plans/index.tsx`、`app/settings/data.tsx`、`app/workout/[id].tsx`、`src/db/repositories/setRepo.ts`、`src/services/restTimer.ts`、`src/store/workoutStore.ts`、`src/ui/ExerciseCard.tsx`、`src/ui/RestTimerModal.tsx`、`src/ui/SetRow.tsx`、`src/ui/components.tsx`、`src/ui/RestDurationPicker.tsx`、`src/ui/keyboardAvoidance.ts`、`src/__tests__/restDurationPicker.test.ts`、`src/__tests__/restTimer.service.test.ts`、`src/__tests__/restTimer.store-regression.test.ts`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npx jest --runInBand --no-cache --silent` → 退出码 `0`（**20 套件 / 196 用例全通过**）
- 术语与文案扫描：`GLOSSARY.md` `_Avoid_` 禁用词 `0` 命中；倒计时 UI 字面「跳过」`0` 命中
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain` → 退出码 `0`（`30,278,798` 字节，`lib/arm64-v8a` 22 个 `.so`，SHA256 `79A043DFB663C19CDF0CC6BDA54048108CBF853B78AF3B25793E9B0D1E0EE23C`；副本 `C:\Users\91423\AppData\Local\Temp\herdr-tmp\snapset-v0.3.3-m3-arm64-v8a.apk`）
- 未实测项：Android 真机覆盖安装后的 `setAlarmClock` 后台倒计时准点率、`adjustResize` + 自动滚动避让、滚轮与折叠组交互需真机实测验收。

### 交接说明

- 按 `AGENTS.md` 纪律未自行执行 `git commit` / `git push`；待外层确认提交推送流水 15 后，基于新提交发布 GitHub Release `v0.3.3-m3`。

## 流水 16 — 2026-12-17 修复大屏下一组匹配、滚轮选框遮挡与大屏快捷时长竖向选择并发布 v0.3.4-m3

**类型**：真机反馈修复与发版（流水 16 修复 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **前置发布记录**：流水 15 按用户授权完成提交推送（`9af7d67`）并发布 GitHub Release `v0.3.3-m3`。
- **1. 大屏「下一组」严格锁定当前触发倒计时的动作**：
  - `src/domain/workout.ts` 新增纯函数 `findNextUncompletedSetForExercise(exercises, restSessionExerciseId, skippedIds?)`，仅在当前触发倒计时的动作内查找下一条未完成组；该动作全部组完成后返回 `null`，不再跨动作回落到模板第 1 个或其他未完成动作。
  - `app/workout/[id].tsx` 与 `src/ui/RestTimerModal.tsx` 接入该逻辑：完成某动作最后一组后直接留在 / 返回训练页由用户选择下一个动作；若手动打开大屏且当前动作已无剩余组，仅展示简洁提示与「返回选择下一个动作」按钮。
- **2. 修复滚轮选中框遮挡时间文字**：
  - `src/ui/RestDurationPicker.tsx` 将居中高亮选框移至滚轮列表底层渲染，滚轮与选项行背景设为透明，确保选中时间文字清晰无遮挡。
- **3. 大屏快捷时长改为方案 B（紧凑触发按钮 + 底部竖向滚轮）**：
  - `src/ui/RestTimerModal.tsx` 移除横向快捷时长胶囊条，改为紧凑触发入口复用 `RestDurationPicker` 底部竖向滚轮（1:00 ~ 5:00，步长 30 秒），并兼容 Android 弹层嵌套。
- **4. 回归单测与 `v0.3.4-m3` 真机 APK 构建发版**：
  - 更新 `src/__tests__/workout.domain.test.ts` 与 `src/__tests__/restDurationPicker.test.ts`（总计 **20 套件 / 201 用例**全通过）。
  - 构建并校验 `v0.3.4-m3` 真机 `arm64-v8a` Release APK（`30,280,946` 字节，仅含 `lib/arm64-v8a/` 22 个 `.so`），按用户明确授权提交推送并发布至 GitHub Release `v0.3.4-m3`。

### 证据指针

- 前置提交与 Release：`9af7d67` / `https://github.com/VGreenHand/snapset/releases/tag/v0.3.3-m3`
- 改动文件：`app/workout/[id].tsx`、`src/domain/workout.ts`、`src/ui/RestDurationPicker.tsx`、`src/ui/RestTimerModal.tsx`、`src/__tests__/workout.domain.test.ts`、`src/__tests__/restDurationPicker.test.ts`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npx jest --runInBand --no-cache --silent` → 退出码 `0`（**20 套件 / 201 用例全通过**）
- 术语与文案扫描：`GLOSSARY.md` `_Avoid_` 禁用词 `0` 命中；倒计时 UI 字面「跳过」`0` 命中
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain` → 退出码 `0`（`30,280,946` 字节，`lib/arm64-v8a` 22 个 `.so`，SHA256 `6861F554507D87E686406B36A302A1FE54B015C8EC5C081408EF993776DC117C`）
- GitHub Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.4-m3`（附件 `snapset-v0.3.4-m3-arm64-v8a.apk`）
- 未实测项：Android 真机覆盖安装 `v0.3.4-m3` 后的滚轮视觉、大屏嵌套弹层与跳选动作大屏「下一组」行为需真机验收。

### 交接说明

- 按用户明确授权提交推送流水 16 至 `origin/main` 并发布 `v0.3.4-m3`；待真机验收通过后可按 `docs/PLAN.md` §4.5 与 ADR 0004 启动 M4。

## 流水 17 — 2026-12-17 持久化「本次不做」状态、修正未做动作未完成计数、开练默认全折叠并发布 v0.3.5-m3

**类型**：真机反馈修复与发版（流水 17 修复 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **前置发布记录**：流水 16 按用户授权完成提交推送（`e498eb1`）并发布 GitHub Release `v0.3.4-m3`。
- **1. 持久化「本次不做」（略过动作）状态**：
  - `src/db/repositories/settingsRepo.ts` 新增运行态配置键 `active_skipped_exercise_ids` 及安全读写函数（不纳入业务备份白名单）。
  - `src/store/workoutStore.ts` 新增 `skippedExerciseIds` 与 `skipExerciseForSession` / `restoreSkippedExercise`，冷启动与返回续练自动恢复并过滤无效 id，开新训练 / 完成 / 丢弃训练自动清空；`app/workout/[id].tsx` 改为消费 Store 状态；`app/index.tsx` 进行中卡片的动作数同步扣除已略过动作。
- **2. 未做动作不计入未完成与日志统计**：
  - `src/domain/workout.ts` 新增纯函数 `countUncompletedSetsInStartedExercises(exercises, skippedIds?)`，仅统计未略过且已至少完成 1 组的动作中剩余未完成组，彻底排除「本次不做」与 0 组未做动作。
  - `app/workout/[id].tsx` 的 `handleFinish` 接入该函数；历史复盘页（`buildHistoryGroups`）仅展示已实际完成的训练组。
  - `src/db/repositories/statsRepo.ts` 单日动作列表与日历 / 单日回退肌群查询限定仅计入 `ws.is_completed = 1`，排除未做动作与残留未完成组。
- **3. 开始训练默认全折叠 + 做完仅收起当前动作**：
  - `app/workout/[id].tsx` 首次进入会话默认 `expandedExerciseIds = []`（所有动作折叠）；某动作全部正式组刚完成时仅自动收起当前动作，不再自动展开其他动作。
- **4. 回归单测与 `v0.3.5-m3` 真机 APK 构建发版**：
  - 新增 `src/__tests__/skipped-exercises.test.ts` 并扩展 `src/__tests__/stats.test.ts`（总计 **21 套件 / 207 用例**全通过）。
  - 构建并校验 `v0.3.5-m3` 真机 `arm64-v8a` Release APK（`30,285,650` 字节，仅含 `lib/arm64-v8a/` 22 个 `.so`），按用户明确授权提交推送并发布至 GitHub Release `v0.3.5-m3`。

### 证据指针

- 前置提交与 Release：`e498eb1` / `https://github.com/VGreenHand/snapset/releases/tag/v0.3.4-m3`
- 改动与新增文件：`app/index.tsx`、`app/workout/[id].tsx`、`src/db/repositories/settingsRepo.ts`、`src/db/repositories/statsRepo.ts`、`src/domain/workout.ts`、`src/store/workoutStore.ts`、`src/__tests__/stats.test.ts`、`src/__tests__/skipped-exercises.test.ts`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npx jest --runInBand --no-cache --silent` → 退出码 `0`（**21 套件 / 207 用例全通过**）
- 术语与文案扫描：`GLOSSARY.md` `_Avoid_` 禁用词 `0` 命中；倒计时 UI 字面「跳过」`0` 命中
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain` → 退出码 `0`（`30,285,650` 字节，`lib/arm64-v8a` 22 个 `.so`，SHA256 `35C4251B614D5E7A45F8F1DFC707D2D6B850A185814AC71AD32881D11A3E1AB4`）
- GitHub Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.5-m3`（附件 `snapset-v0.3.5-m3-arm64-v8a.apk`）
- 未实测项：Android 真机覆盖安装 `v0.3.5-m3` 后的略过跨页持久化、完成训练弹窗与开练全折叠交互需真机验收。

### 交接说明

- 按用户明确授权提交推送流水 17 至 `origin/main` 并发布 `v0.3.5-m3`；待真机验收通过后可按 `docs/PLAN.md` §4.5 与 ADR 0004 启动 M4。

## 流水 18 — 2026-12-17 M3 阶段经验总结与「先讨论、确认后再执行」协作纪律固化

**类型**：文档与流程（不改变任务完成状态：M3 保持 `✅ 已验收`，流水 14~17 保持 `🔶 待验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **固化协作纪律（最高优先级）**：在 `AGENTS.md` 新增通用开发纪律第 7 条与交接配置附加纪律第 (5) 条——**「先讨论、确认后再执行」**：用户提出问题、真机反馈、体验建议或新需求时，除非明确要求直接执行，否则 agent 必须先只读核对现状、给出原因分析与方案选项，待用户明确拍板后再修改代码、构建或发版，杜绝未确认即抢跑。
- **M3 阶段（流水 9 ~ 流水 17，`v0.3.0-m3` → `v0.3.5-m3`）核心经验总结**：
  1. **协作与需求收敛**：多轮真机实测暴露的交互细节（大屏下一组归属、滚轮弹窗 vs 内联、默认全折叠）证明「先对齐交互预期、再写代码」能直接避免返工与无效构建。
  2. **Android 后台倒计时与权限**：`targetSdk 36`（Android 14+）下仅声明 `SCHEDULE_EXACT_ALARM` 或使用默认 `setExactAndAllowWhileIdle()` 会被系统/厂商 ROM 推迟；必须使用 `delivery: 'alarmClock'`（`AlarmManager.setAlarmClock()`）+ `USE_EXACT_ALARM` + 真实权限状态诊断 + 前台归零取消残留通知，才能保证准点提醒且不补响。
  3. **移动端表单、手势与布局**：Android 含输入表单页必须配 `softwareKeyboardLayoutMode: "resize"`（`adjustResize`）+ 键盘高度监听与聚焦自动滚动；滚轮选中高亮框必须渲染在列表底层且行背景透明；长列表内优先用底部弹窗滚轮避免与外层 `ScrollView` 抢手势。
  4. **状态持久化与统计口径统一**：进行中训练的运行态（`active_skipped_exercise_ids`、`rest_session_exercise_id` 等）必须落盘至 `app_settings` 而非页面 `useState`，否则退回首页再续练会丢状态；完成训练弹窗、历史复盘、单日与日历统计必须统一以「实际已完成组（`is_completed = 1`）」为口径，未做动作绝不计入未完成。
  5. **跨机构建与发版工程化**：`android/` 不入库，跨机打 Release APK 前务必先核对 `AndroidManifest.xml` 权限与 `windowSoftInputMode`；单依赖增量安装禁用 `npm ci` 全量删 `node_modules`；`gh` CLI 就绪后形成「`typecheck` → 全量 Jest → 禁用词扫描 → 增量 `arm64-v8a` APK 校验 SHA256 → GitHub Release」的稳定发版闭环。
- **同步轮转配置说明**：更新 `AGENTS.md` 会话交接配置中的轮转条数说明（截至流水 18 共 18 条，M4 阶段切换时按 `ledger-rotation` 评估）。

### 证据指针

- 协作纪律固化：`AGENTS.md`（通用开发纪律第 7 条、会话交接配置 `轮转` 与 `附加纪律` 第 5 项）
- 本轮前置发版基线：`a223593` / `https://github.com/VGreenHand/snapset/releases/tag/v0.3.5-m3`（21 套件 / 207 用例全通过）
- 未变更源码：本条为纯文档/流程收尾，未改动业务代码与 APK。

### 交接说明

- 按用户明确指令提交并推送 `origin/main`；下一会话接手时先读 `AGENTS.md` 与 `docs/PROGRESS.md` `## 1. 当前入口`，任何问题或新需求务必先讨论确认再执行。

## 流水 19 — 2026-12-18 自动后置并折叠上次未练动作、动作记录二级界面、日历部位字体放大并发布 v0.3.6-m3

**类型**：真机体验升级与发版（流水 19 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **前置讨论确认**：严格遵循「先讨论、确认后再执行」纪律，先只读核对现状并给出方案对比，经用户逐项拍板后实施 1~3 项改造；正式 Release 签名（解决安装调试签名安全警告）按用户决策保留至 M4 处理。
- **1. 按训练计划开练自动后置并折叠上次未练动作（方案 A）**：
  - `src/db/repositories/sessionRepo.ts` 新增 `findLastUnworkedExerciseIdsForPlan`，查询同一 `plan_id` 最近一次已完成训练日志；仅当至少有 1 个动作存在已完成训练组且存在 0 组完成动作时，将未练动作排在本次 `session_exercises` 末尾（不改模板顺序），并返回 `autoSkippedExerciseIds`。
  - `src/store/workoutStore.ts` 的 `startWorkoutFromPlan` 自动持久化 `autoSkippedExerciseIds` 至 `active_skipped_exercise_ids` 并同步 `skippedExerciseIds`，开练即直接折叠进底部「本次不做」区（可一键恢复）；空白开练、单动作开练与首次开练保持原逻辑。
  - 新增单元测试 `src/__tests__/auto-fold-unworked-exercises.test.ts`（4 条用例覆盖后置折叠、原模板不变、首次开练、全 0 保护与再次练完后恢复）。
- **2. 具体动作记录改为二级界面 + 底部唯一「完成此组」按钮**：
  - 一级动作清单页 `app/workout/[id].tsx` 改用 `src/ui/ExerciseSummaryCard.tsx` 与 `src/ui/RestCountdownBar.tsx`，移除原地手风琴展开组列表，点击动作卡片跳转至二级页。
  - 新增二级动作记录页 `app/workout/exercise/[sessionExerciseId].tsx` 并在 `app/_layout.tsx` 注册路由；配合 `src/ui/SetRow.tsx` 隐藏组内完成按钮，中部采用单组手风琴展开（默认展开首个未完成组，同屏仅 1 组展开）。
  - 底部固定倒计时条 + 唯一通栏主按钮：展开未完成组显示「完成此组」（仅完成当前展开组，完成后自动展开下一未完成组，全部完成后收起且留在二级页由用户手动返回）；展开已完成组显示「收起此组」；无展开组时按剩余状态显示「展开下一组」或「返回动作清单」。
- **3. 训练日历部位展示字体放大（方案 A）**：
  - `app/stats/index.tsx` 将单字肌群色块放大至 `Math.max(20, rs(21))`，部位文字字号提高至 `rf(13.5)` / `lineHeight: rf(16)` / `fontWeight: '700'`（`minimumFontScale={0.85}`），保持 2×2 紧致排布并将单格 `minHeight` 提高至 `Math.max(78, rs(84))`。
- **4. 校验与 `v0.3.6-m3` 真机 APK 构建发版**：
  - `npm run typecheck` 通过；Jest **22 套件 / 211 用例**全通过；术语与倒计时规范扫描 `0` 违规。
  - 构建 `arm64-v8a` Release APK（`34,870,324` 字节，SHA256 `2DC7281CAB6A00D940B8CBB7F81634BE3CAF2AC863C290D70670FF2AAB9ADFD5`），按用户明确授权提交推送并发布 GitHub Release `v0.3.6-m3`。

### 证据指针

- 前置基线：`d2f499a`（流水 18） / `https://github.com/VGreenHand/snapset/releases/tag/v0.3.5-m3`
- 改动与新增文件：`app/_layout.tsx`、`app/stats/index.tsx`、`app/workout/[id].tsx`、`app/workout/exercise/[sessionExerciseId].tsx`、`src/db/repositories/sessionRepo.ts`、`src/store/workoutStore.ts`、`src/ui/SetRow.tsx`、`src/ui/ExerciseSummaryCard.tsx`、`src/ui/RestCountdownBar.tsx`、`src/__tests__/auto-fold-unworked-exercises.test.ts`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：Jest **22 套件 / 211 用例全通过**（含 `src/__tests__/auto-fold-unworked-exercises.test.ts` 与单独复跑 `src/__tests__/backup.test.ts` `1.228s` 通过）
- 术语与文案扫描：改动/新增文件 `GLOSSARY.md` `_Avoid_` 禁用词 `0` 违规；倒计时 UI 字面「跳过」`0` 命中
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain` → 退出码 `0`（`34,870,324` 字节，SHA256 `2DC7281CAB6A00D940B8CBB7F81634BE3CAF2AC863C290D70670FF2AAB9ADFD5`）
- GitHub Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.6-m3`（附件 `snapset-v0.3.6-m3-arm64-v8a.apk`）
- 未实测项：Android 真机覆盖安装 `v0.3.6-m3` 后的二级动作记录页交互、上次未练自动后置折叠与日历放大字体需真机验收。

### 交接说明

- 按用户明确授权提交推送流水 19 至 `origin/main` 并发布 `v0.3.6-m3`；正式 Release 签名（处理安装安全警告）与云备份功能一并留待 M4 启动前讨论确认。

## 流水 20 — 2026-12-20 修复大屏自动弹出与返回动作清单、底部 4 Tab 分类导航、新增 CHANGELOG 并发布 v0.3.7-m3

**类型**：Bug 修复与导航体验改造（流水 20 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **前置讨论确认**：严格遵循「先讨论、确认后再执行」纪律，先只读核对并定位两处 Bug 根因与导航改造方案，经用户逐项拍板后按顺序完成 1~4 项修改。
- **1. 修复完成一组后自动打开大屏倒计时失败（并保持最后一组继续大屏）**：
  - `app/workout/exercise/[sessionExerciseId].tsx` 的 `handleCompleteSet` 补回「正式组自动大屏」判断：只要 `autoOpenRestModal` 为真且 `restEndTimestampMs != null`，完成组（含当前动作最后一组）后立即打开大屏倒计时。
  - `src/ui/RestTimerModal.tsx` 移除 `handleCompleteNext` 中完成当前动作最后一组时自动 `onClose()` 的逻辑，保持大屏停留至用户主动返回或倒计时结束。
- **2. 修复休息界面返回动作清单 / 全部完成返回完成训练页**：
  - `src/ui/RestTimerModal.tsx` 新增可选回调 `onReturnToExerciseList` 与 `allExercisesCompleted`：点击「返回选择下一个动作」（全部非跳过动作完成时显示「本轮动作已全部完成」+「返回完成训练」）调用 `onReturnToExerciseList`，未传时回退 `onClose()`。
  - `app/workout/exercise/[sessionExerciseId].tsx` 计算 `allExercisesCompleted` 并传入 `onReturnToExerciseList={() => { setRestModalVisible(false); router.back(); }}`，直接回到一级动作清单页 `app/workout/[id].tsx`（含完成训练按钮）。右上角关闭、系统返回键与倒计时归零仍仅走 `onClose()` 留在当前动作页。
- **3. 底部 4 Tab 分类导航（方案 A：`开练 / 计划 / 日历 / 我的`）**：
  - 新增 `app/(tabs)/_layout.tsx`、`app/(tabs)/plans.tsx`、`app/(tabs)/stats.tsx`、`app/(tabs)/more.tsx`，并在 `src/ui/Icons.tsx` 新增 `UserIcon`；`app/_layout.tsx` 入口由 `index` 改为 `(tabs)`。
  - 原 `app/index.tsx` 迁移至 `app/(tabs)/index.tsx`：移除底部 2×2 宫格及未使用样式，聚焦续练、周期模式、推荐计划与自由开练；`计划` / `日历` 入口切至 `/(tabs)/plans`。
  - `app/plans/index.tsx` 与 `app/stats/index.tsx` 导出 `PlansIndexScreenContent` / `StatsScreenContent`（`embeddedInTabs` 为真时隐藏左上角返回箭头），保留原有 `default` 导出兼容 `/plans` 与 `/stats` 独立路由。
  - 「我的」页收拢「动作库」（`/exercises`）与「数据备份」（`/settings/data`），预留后续 M4 扩展位置；训练日志页与二级动作页位于 `(tabs)` 之外自动隐藏底栏。
- **4. 新增版本说明与 `v0.3.7-m3` 发版**：创建根目录 `CHANGELOG.md`，汇总 `v0.3.0-m3` ~ `v0.3.7-m3` 变更记录；构建 `arm64-v8a` Release APK（`30,304,366` 字节，SHA256 `5017A7A3C9A97AD280AA6F61D6B81E903DB8F9E1AAAFA00C8383699B6B3D9714`），按用户明确授权提交推送并发布 GitHub Release `v0.3.7-m3`。

### 证据指针

- 前置基线：`e98f8a9`（`v0.3.6-m3`，流水 19）
- 改动文件：`src/ui/RestTimerModal.tsx`、`app/workout/exercise/[sessionExerciseId].tsx`、`src/ui/Icons.tsx`、`app/_layout.tsx`、`app/plans/index.tsx`、`app/stats/index.tsx`
- 移动文件：`app/index.tsx` → `app/(tabs)/index.tsx`
- 新增文件：`app/(tabs)/_layout.tsx`、`app/(tabs)/plans.tsx`、`app/(tabs)/stats.tsx`、`app/(tabs)/more.tsx`、`CHANGELOG.md`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npm test -- --watchAll=false` → 退出码 `0`，**22 套件 / 211 用例全通过**（`9.44s`）
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain` → 退出码 `0`（`30,304,366` 字节，SHA256 `5017A7A3C9A97AD280AA6F61D6B81E903DB8F9E1AAAFA00C8383699B6B3D9714`）
- GitHub Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.7-m3`（附件 `snapset-v0.3.7-m3-arm64-v8a.apk`）
- 未实测项：Android 真机覆盖安装 `v0.3.7-m3` 后的底部 4 Tab 切换、大屏自动弹出及全部完成后返回动作清单页交互需真机验收。

### 交接说明

- 按用户明确授权提交推送流水 20 至 `origin/main` 并发布 `v0.3.7-m3`；正式 Release 签名与云备份功能继续留待 M4 启动前讨论确认。

## 流水 21 — 2026-12-20 根治弹窗键盘遮挡与表单过滚、周期记忆按周类型隔离、首页计划平铺

**类型**：Bug 修复与体验优化（流水 21 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **前置讨论确认**：严格遵循「先讨论、确认后再执行」纪律，针对真机反馈逐项定位根因并确认方案后执行第一批 1~4 项（不修改 ADR 0001）；第 5 项「方向 1：极简运动卡片风 UI 升级」留待下一批单独推进。
- **1. 根治 `SheetModal` 键盘遮挡 + 防止背景页在弹层打开时乱滑（覆盖全 App 9 处弹层）**：
  - `src/ui/components.tsx`：在 `SheetModal` 内监听 Android `keyboardDidShow` / `keyboardDidHide` 事件，动态应用 `marginBottom: androidKeyboardHeight` 并按 `(windowHeight - androidKeyboardHeight - insets.top) * 0.9` 约束 `maxHeight`；iOS 保持 `KeyboardAvoidingView behavior="padding"`。
  - `app/plans/index.tsx` 与 `app/plans/[id].tsx`：维护 `anyModalOpenRef`，当页内任意弹层打开时跳过全局 `keyboardDidShow` / `handleFieldFocus` 背景滚动并清空背景 `keyboardHeight`。
- **2. 自适应不同屏幕修复表单上滑过头（`scrollFieldIntoView`）**：
  - `src/ui/keyboardAvoidance.ts`：滚动前优先测量 `ScrollView` 自身窗口坐标 `[scrollTop, scrollTop + scrollHeight]`，取与 `screenHeight - keyboardHeight` 的交集作为真正可视底部（兼容 `adjustResize` 避免双减键盘高度）；输入框已完整位于可视区内时不滚动。
  - `app/plans/[id].tsx`：`handleFieldFocus` 在键盘尚未弹出（`keyboardHeightRef.current <= 0`）时仅记录 `lastFocusedWindowYRef.current`，等待 `keyboardDidShow` 统一滚动一次，避免二次叠加滑出画面。
- **3. 周期记忆按 `(plan_id, week_type_id)` 隔离（遵守 ADR 0001，零 Schema 迁移）**：
  - `src/db/repositories/sessionRepo.ts`：`findLastUnworkedExerciseIdsForPlan` 增加 `weekTypeId` 过滤，力量周、耐力周、减载周各自独立记忆上次 0 组动作并默认自动后置折叠（可一键恢复，练完后自动重新激活，不修改原模板）。
  - `src/__tests__/auto-fold-unworked-exercises.test.ts`：新增周期记忆隔离回归用例（耐力周未练深蹲不影响力量周与首次减载周）。
- **4. 首页训练计划改为 2 列等宽卡片平铺**：
  - `app/(tabs)/index.tsx`：将「切换其他训练计划」由横向 `<ScrollView horizontal>` 改为 `flexWrap: 'wrap'` 2 列等宽卡片平铺（`width: '48%'`、`borderRadius: radius.lg`）。

### 证据指针

- 前置基线：`fd369a9`（`v0.3.7-m3`，流水 20）
- 改动文件：`src/ui/components.tsx`、`src/ui/keyboardAvoidance.ts`、`src/db/repositories/sessionRepo.ts`、`app/plans/index.tsx`、`app/plans/[id].tsx`、`app/(tabs)/index.tsx`、`src/__tests__/auto-fold-unworked-exercises.test.ts`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npm test -- --watchAll=false` → 退出码 `0`，**22 套件 / 212 用例全通过**（`8.395s`）
- 术语扫描：改动文件 `GLOSSARY.md` `_Avoid_` 禁用词 `0` 命中
- 未实测项：未构建新 APK，未在 Android 真机复核弹层键盘避让、计划详情页填组次滚动、周期记忆隔离与首页计划 2 列平铺。

### 交接说明

- 按 `AGENTS.md` 附加纪律，本次未执行 `git commit` / `git push` 与 APK 构建；待真机确认或授权后再发版；第 5 项 UI 升级（方向 1：极简运动卡片风）待下一步单独推进。

## 流水 22 — 2026-12-20 UI 阶段 A 试水升级（极简运动卡片风）并发布 v0.3.8-m3

**类型**：UI 视觉升级（流水 22 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **范围**：按用户拍板的「先进行 A 阶段试水」，保留品牌墨绿 `#1F6F5C`，对标 Strong / Hevy 浅色运动卡片风完成底层令牌与高频核心页面视觉精修；不改变任何业务逻辑、`testID` 或无障碍标签。
- **1. 视觉令牌与基础组件（`src/ui/theme.ts`、`src/ui/components.tsx`）**：
  - 新增 `surfaceSubtle`、`borderLight`、`shadows`（`card` / `elevated` / `accentButton`）与 4 级 `typography` 排版阶梯；统一圆角体系（`md: 14`、`lg: 16`、`xl: 20`）。
  - 精修 `PrimaryButton`（主按钮轻投影、字距与按压微缩反馈）、`SecondaryButton`、`TopBar`（极淡分割线）与 `Tag`。
- **2. 底部 4 Tab 栏（`app/(tabs)/_layout.tsx`）**：
  - 新增柔和顶部阴影与极淡分割线；激活图标包裹浅墨绿胶囊底（`colors.accentSoft`）。
- **3. 开练首页（`app/(tabs)/index.tsx`）**：
  - 周期模式卡片移除与底部「计划」Tab 重复的「编排 →」按钮，改用轻投影白卡 + 极淡描边。
  - 开练 Hero 大卡应用 `shadows.elevated` 与更大内边距；主按钮「开始训练」应用 `shadows.accentButton`；2 列平铺计划切换选中态改为浅墨绿底 + 墨绿描边。
  - 「自由开练」弱化为纯白次级浮卡 + 浅绿图标徽章，拉开主次层级。
- **4. 训练中动作清单与二级记组页（`src/ui/ExerciseSummaryCard.tsx`、`app/workout/exercise/[sessionExerciseId].tsx`、`src/ui/SetRow.tsx`）**：
  - `ExerciseSummaryCard` 新增左侧 `4px` 状态指示条（已完成绿 / 进行中墨绿 / 未开始浅灰）、右侧等宽数字进度胶囊（`2/4` / `✓ 4/4`）与已完成降噪底色。
  - 二级页顶部信息卡应用 `shadows.card`，底部固定操作条改为纯白悬浮底栏。
  - `SetRow` 展开态采用 `1.5px` 墨绿描边 + `22px` 等宽输入数字；折叠态已完成组简化为柔和浅绿灰单行条。

### 证据指针

- 前置基线：流水 21（基于 `fd369a9` / `v0.3.7-m3`）
- 改动文件：`src/ui/theme.ts`、`src/ui/components.tsx`、`app/(tabs)/_layout.tsx`、`app/(tabs)/index.tsx`、`src/ui/ExerciseSummaryCard.tsx`、`app/workout/exercise/[sessionExerciseId].tsx`、`src/ui/SetRow.tsx`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npm test -- --watchAll=false` → 退出码 `0`，**22 套件 / 212 用例全通过**（`6.742s`）
- 术语扫描：改动文件 `GLOSSARY.md` `_Avoid_` 禁用词 `0` 命中
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain` → 退出码 `0`（`30,308,434` 字节，SHA256 `516A75B0E794B831EAF6A24D496A92A1C4FBD5C258AB5087498DFF55645FBE0F`）
- GitHub Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.8-m3`（附件 `snapset-v0.3.8-m3-arm64-v8a.apk`）
- 未实测项：Android 真机覆盖安装 `v0.3.8-m3` 后的键盘避让、周期记忆隔离与 UI 阶段 A 视觉层次效果需真机复核。

### 交接说明

- 按用户明确授权将流水 21~22 一起提交推送至 `origin/main` 并发布 `v0.3.8-m3`；待真机试水反馈后再决定是否继续 UI 阶段 B（计划页 / 日历页 / 我的页 / 动作库全站视觉收口）或启动 M4。

## 流水 23 — 2026-12-20 放大训练日历与部位字体、人体肌群图改为当日展示并联动选中日期

**类型**：真机体验优化（流水 23 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **前置讨论确认**：针对 `v0.3.8-m3` 真机反馈，先确认思路：交互体验按实际操作痛点小步迭代，不再盲目追求大改配色；优先落地日历放大与当日肌群人体图展示。
- **1. `BodyMuscleMap` 支持当日展示模式（`src/ui/BodyMuscleMap.tsx`）**：
  - 未传入 `groupDayCounts` 时进入当日模式：图例区仅展示当天激活的肌群胶囊（去掉 `· 0天`），无训练时提示「当日暂无训练部位记录」。
- **2. 放大训练日历、压缩其他展示并联动当日人体图（`app/stats/index.tsx`）**：
  - 月度统计从三列大卡片压缩为紧凑单行统计条（`summaryStrip`），释放垂直空间；页面与日历卡片左右边距收窄，最大化 7 列格子宽度。
  - 日历格子最小高度提升至 `Math.max(88, rs(94))`；去掉 `daySwatch` 边框与水平内边距，单字部位字号提升至 `rf(15)` / `lineHeight: rf(18)` / `fontWeight: '800'`。
  - 新增 `selectedDate` 选中态（默认今天，若今天不在当月则选当月最近训练日）；点击日期格高亮选中并实时切换下方「M月D日 训练肌群」人体图；有训练时提供「查看 M月D日 训练详情 →」按钮跳转 `/stats/day/[date]`。
- **3. 单日训练详情页同步当日人体图（`app/stats/day/[date].tsx`）**：
  - 汇总当日所有场次的 `mainMuscleGroups`，在顶部统计卡下方展示当日 `BodyMuscleMap`。

### 证据指针

- 前置基线：`10b2223`（`v0.3.8-m3`，流水 22）
- 改动文件：`src/ui/BodyMuscleMap.tsx`、`app/stats/index.tsx`、`app/stats/day/[date].tsx`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npm test -- --watchAll=false` → 退出码 `0`，**22 套件 / 212 用例全通过**（`6.838s`）
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain` → 退出码 `0`（`30,310,430` 字节，SHA256 `421D56BC0C8EDBA09C1411D2238A502AA9C421341541B03FCCE4894E2A1CD04E`）
- GitHub Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.9-m3`（附件 `snapset-v0.3.9-m3-arm64-v8a.apk`）
- 未实测项：Android 真机覆盖安装 `v0.3.9-m3` 后的日历部位字体与当日人体图联动效果需真机复核。

### 交接说明

- 按用户明确授权构建 `v0.3.9-m3` APK 并发布 GitHub Release；待真机复核反馈后继续下一轮优化或启动 M4。

## 流水 24 — 2026-12-20 单日详情页移除肌群图、日历部位改用实心高对比色块并发布 v0.3.10-m3

**类型**：真机体验优化与发版（流水 24 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **前置讨论确认**：针对 `v0.3.9-m3` 真机反馈，经用户确认按推荐方案执行并打包发布 `v0.3.10-m3`。
- **1. 单日详情页聚焦训练记录（`app/stats/day/[date].tsx`）**：
  - 移除顶部 `BodyMuscleMap` 肌群图及未再使用的 `MUSCLE_COLOR_GROUPS` / `MuscleGroup` 导入与 `activeGroups` 计算；肌群图只保留在日历主页面联动展示。
- **2. 训练日历格子与部位色块高对比优化（`app/stats/index.tsx`，方案 2A）**：
  - 有训练日期的日历格子底色由 `colors.accentSoft` 浅绿改为中性浅灰 `#F5F5F0`，避免与绿色「腿」、浅蓝「背」及「核心」撞色融合（选中日期继续保留粗墨绿边框）。
  - 部位单字色块改为实心主色底（`token.text`）+ 纯白粗体字（`colors.surface`），圆角调为 `5`，保持 `15px` 字号清晰易读。
- **3. 校验与发版**：构建 `arm64-v8a` Release APK（`30,310,130` 字节，SHA256 `0F6E7B7ADF24E52B3408D7FC13C7B226377E95697B0162138DA824312EC8056E`），更新 `CHANGELOG.md` 并发布 GitHub Release `v0.3.10-m3`。

### 证据指针

- 前置基线：`aacc718`（`v0.3.9-m3`，流水 23）
- 改动文件：`app/stats/day/[date].tsx`、`app/stats/index.tsx`、`CHANGELOG.md`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 单元测试：`npm test -- --watchAll=false` → 退出码 `0`，**22 套件 / 212 用例全通过**（`6.973s`）
- 真机 Release APK 构建：`.\gradlew.bat assembleRelease '-PreactNativeArchitectures=arm64-v8a' --console=plain` → 退出码 `0`（`30,310,130` 字节，SHA256 `0F6E7B7ADF24E52B3408D7FC13C7B226377E95697B0162138DA824312EC8056E`）
- GitHub Release：`https://github.com/VGreenHand/snapset/releases/tag/v0.3.10-m3`（附件 `snapset-v0.3.10-m3-arm64-v8a.apk`）
- 未实测项：Android 真机覆盖安装 `v0.3.10-m3` 后的日历实心色块辨识度与单日详情页体验需真机复核。

### 交接说明

- 按用户明确授权提交推送流水 24 至 `origin/main` 并发布 `v0.3.10-m3`；待真机复核反馈后继续下一轮优化或启动 M4。

## 流水 25 — 2026-12-21 同步远端至 v0.3.10-m3、补齐 GitHub Actions 云端自动打包并对齐 react@19.3.1

**类型**：工程基础设施（CI 自动发版）、依赖对齐与 M4 前置确认（不改变里程碑状态：M3 保持 `✅ 已验收`，`v0.3.10-m3` 维持 `🔶 待验收` 进入稳定测试，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **多机同步**：通过 `session-handover` 检索远端发现本地落后 `origin/main` 5 个提交（`e98f8a9..3172541`，流水 19 → 流水 24 / `v0.3.10-m3`），经用户确认执行 `git pull --ff-only` 完成快进同步。
- **M4 前置决策对齐（不动代码）**：
  - 确认 `v0.3.10-m3` 进入稳定测试期继续做真实训练记录，M3 暂维持现状以承接可能的小修改；
  - 确认 M4 两项实现默认值：鉴权采用 SQLite 持久化随机不透明 session token（零额外依赖、吊销即时生效）；正式 Release 签名切换延后至 M4 联调完成后统一换签（切换前先导出本地 JSON 备份）；
  - 确认当前 Windows 开发机未安装 `go` / `docker`，且 DuckDNS 子域名与服务器 `:8443` 端口尚未准备，后续按需推进。
- **GitHub Actions 云端自动打包 APK（`.github/workflows/release-apk.yml`）**：
  - 新增 `v*` tag 自动发版（直接上传裸 `.apk` + `.sha256` 至 GitHub Release）与 `workflow_dispatch` 手动试跑（仅上传 14 天临时 Artifact，不改动已有 Releases）的构建工作流，包含 `typecheck`、Jest 单测、`npx expo prebuild --platform android --no-install`（适配 `android/` 被 `.gitignore` 忽略）、Gradle 缓存与 `arm64-v8a` Release 构建（commit `ed7a87b`）；
  - 首次试跑（Run `50748525050`）在严格 `npm ci` 阶段暴露本机缓存掩盖的 peer 依赖冲突（`react@19.3.0` vs `expo-router` 间接引入的 `react-dom@19.3.1`）；经用户确认选择本机与云端对齐方案，将 `package.json` 的 `react` 升级至 `19.3.1` 并重新生成 `package-lock.json`（commit `55e95d4`），本机与云端严格 `npm ci` 均无需 `--legacy-peer-deps` 通过；
  - 二次试跑（Run `50752208458`）全流程绿灯（冷构建 `11m14s`）；下载解压产物后核对 SHA256 与 `apksigner` V2 签名证书，证实与本机 `android/app/debug.keystore` 指纹完全一致，可安全覆盖升级 `v0.3.10-m3`；
  - 清理 CI 中 2 条轻微告警（`actions/setup-java@v4` → `@v5`，移除 `gradle/actions/setup-gradle@v4` 多余参数 `build-root-directory`，commit `6bf5a36`）。
- **知识库沉淀**：更新 Obsidian 项目卡 `SnapSet.md`，新建经验卡 `Expo云端CI打包与多机交接避坑.md` 并在实证绿灯后转正为 `confirmed` 登记入 `50-Insights/INDEX.md`。

### 证据指针

- 相关提交：
  - `ed7a87b`：`ci: 新增 tag 触发的 GitHub Actions 自动打包 arm64-v8a APK`
  - `55e95d4`：`chore(deps): 对齐 react 至 19.3.1 以修复严格 npm ci 依赖冲突`
  - `6bf5a36`：`ci: 清理 setup-java 与 setup-gradle 轻微告警`
- 改动文件：`.github/workflows/release-apk.yml`、`package.json`、`package-lock.json`
- 本机严格验证（`55e95d4`）：
  - `npm install --package-lock-only` → 退出码 `0`
  - 严格 `npm ci` → 退出码 `0`
  - `npm run typecheck` → 退出码 `0`
  - `npm test` → 退出码 `0`，**22 套件 / 212 用例全通过**（`23.279s`）
- 云端构建实证：
  - 失败对照：GitHub Actions Run `50748525050`（`npm ci` 报 `ERESOLVE`）
  - 成功实证：GitHub Actions Run `50752208458`（`https://github.com/VGreenHand/snapset/actions/runs/50752208458`，Artifact `17417287446` `snapset-main-55e95d4-arm64-v8a`，全流程 `success`，耗时 `11m14s`）
- 解压 APK 核对（`C:\Users\x\Desktop\snapset-main-55e95d4-arm64-v8a.apk`，`34,882,060` 字节）：
  - SHA256：`7a6366827b6318b1c4a93a683d20f338b0448983cf8dd5f0c03af0302fbef2c0`（与 `.sha256` 一致）
  - V2 签名证书 SHA-256：`fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`（与本机 `android/app/debug.keystore` 一致）
- Obsidian 沉淀：`D:\Study\Project\my-doc\knowledge\10-Projects\SnapSet.md`、`D:\Study\Project\my-doc\knowledge\50-Insights\Expo云端CI打包与多机交接避坑.md`（`status: confirmed`）及 `50-Insights\INDEX.md`
- 未验证项：`6bf5a36` 清理告警后未再额外跑一次 Actions；`v*` tag 自动发布 Release 链路待下次实际打 tag 时验证；真机实际覆盖安装云端 APK 待用户方便时自测。

### 交接说明

- 按 `AGENTS.md` 纪律，账本更新已写入但尚未自行 `git commit` / `git push`，待用户确认后以 `docs(ledger): 流水 25 — 同步 v0.3.10-m3、补齐云端 CI 打包与 react 依赖对齐` 提交推送。

## 流水 26 — 2026-12-22 落地 Issue #1 5 项真机反馈修复（倒计时内联、曲线分组、通知清理、训练中新建动作）并准备 v0.3.11-m3

**类型**：实现方收尾（`v0.3.11-m3` 置 `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

围绕远端 GitHub Issue #1（`v0.3.10-m3` 真机反馈）完成经用户拍板的 4 组改动（覆盖全部 5 个问题），并同步更新 `CHANGELOG.md`：

- **问题 1 + 2（方向 A：倒计时内联进 L3 + 大屏降级为纯看表）**：
  - `app/workout/exercise/[sessionExerciseId].tsx` 移除 `handleCompleteSet` 自动弹出 `RestTimerModal` 的逻辑，保留内联 `RestCountdownBar` 与手动点击打开大屏入口；
  - `src/ui/RestTimerModal.tsx` 移除内嵌下一组输入表单、「完成下一组」提交逻辑与 `autoOpenRestModal` 开关，保留超大数字倒计时、`+30s`、`结束休息` 及只读下一组预告（保留 `settingsRepo` / `workoutStore` 中既有 `autoOpenRestModal` 字段以兼容旧库与单测）；
  - `app/workout/[id].tsx` 同步简化后的 `RestTimerModal` props，保留手动打开入口与 `!restActive` 自动关闭逻辑。
- **问题 3（方案 A：肌群分组折叠 + 默认开启「仅看已练过」+ 默认折叠）**：
  - 新增纯函数模块 `src/domain/statsGrouping.ts`，提供 `filterAndSortExercisesForCurves`、`groupExercisesByMuscleGroup`（7 大肌群规范顺序，跳过空组，已练优先排序）与 `shouldGroupExercisesByMuscle`；
  - `app/stats/index.tsx` 新增 `onlyTrained`（默认 `true`）与 `expandedMuscleGroups`（默认 `{}`，全折叠），在筛选条下方新增「仅看已练过」开关；「全部」视图且无搜索词时渲染可折叠肌群分组，选单肌群或搜索时自动平铺展示；空状态提供一键「显示全部动作」按钮。
- **问题 4（通知栏清理与点击消失）**：
  - `src/services/restTimer.ts` 将 `installNotificationHandler` 的 `shouldShowList` 改为 `false`（前台不堆积通知栏列表）；`scheduleRestNotification` 显式补齐 `autoDismiss: true`；新增 `dismissPresentedRestNotifications()`（仅清理 `snapset_rest_timer: '1'` 通知）并接入 `cancelRestNotifications`；新增幂等 `installNotificationResponseListener()` 在点击休息通知时清除已展示通知；
  - `app/_layout.tsx` 注册 `AppState` `'active'` 监听，在 App 回到前台且无进行中倒计时时兜底调用 `dismissPresentedRestNotifications()`。
- **问题 5（抽取共享组件 `ExercisePickerSheet`）**：
  - 新增 `src/ui/ExercisePickerSheet.tsx`，封装「选择已有动作 / 新建自定义动作」双模式弹窗与表单状态（严格遵守 `GLOSSARY.md`：`名称 / 肌群 / 记录方式 / 单侧动作`）；
  - `app/plans/[id].tsx` 与 `app/workout/[id].tsx` 统一复用 `ExercisePickerSheet`；训练中新建动作复用 `workoutStore.createCustomExercise`（自动刷新 `exercises` 列表）后调用 `addExerciseToSession(created.id)` 加入当前训练会话，不改写原训练计划模板。
- **单元测试与版本说明**：
  - 新增 `src/__tests__/statsGrouping.test.ts`；
  - 更新 `src/__tests__/restTimer.service.test.ts`，覆盖 `shouldShowList: false`、`autoDismiss: true`、按标记清理已展示通知、`cancelRestNotifications` 联动清理与通知点击响应监听（同时修正 mock 中 `setNotificationHandler` 接收 `{ handleNotification }` 对象的形状）；
  - 在 `CHANGELOG.md` 顶部补充 `v0.3.11-m3` 版本说明。

### 证据指针

- 基线提交：`f5d31c6`（本条改动尚未提交）
- 修改文件（8 个，含本流水）：`app/_layout.tsx`、`app/plans/[id].tsx`、`app/stats/index.tsx`、`app/workout/[id].tsx`、`app/workout/exercise/[sessionExerciseId].tsx`、`src/services/restTimer.ts`、`src/ui/RestTimerModal.tsx`、`src/__tests__/restTimer.service.test.ts`（另加 `CHANGELOG.md`、`docs/PROGRESS.md`）
- 新增文件（3 个）：`src/domain/statsGrouping.ts`、`src/ui/ExercisePickerSheet.tsx`、`src/__tests__/statsGrouping.test.ts`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 串行全量单测：`npm test -- --runInBand` → 退出码 `0`，**23 套件 / 222 用例全通过**（`10.558s`）
- 并发全量单测备注：`npm test`（默认并发）下所有功能用例全部通过，仅既有性能基准 `src/__tests__/backup.test.ts`（10,000 组导入 ≤ 5s）在本机多进程抢 CPU 时录得 `5737ms`，串行 `--runInBand` 稳定通过
- 残留引用检查：`git grep -n 'autoOpenRestModal\|完成下一组\|pickerMode' app/ src/ui/` → 无匹配（退出码 `1`）
- 未验证项：
  1. 真机覆盖安装与 Issue #1 全部 5 项交互实测（大屏纯看表、统计页默认折叠与开关、通知点击消失 / 前台不堆积、训练中新建自定义动作）尚未执行；
  2. 推送 `v0.3.11-m3` tag 触发 GitHub Actions 云端打包并发布 Release 尚未执行（注意：CI 运行的是 `npm test`，待云端跑完核对 `backup.test.ts` 性能基准是否受 runner 波动影响）。

### 交接说明

- 按 `AGENTS.md` 纪律，本次未自行执行 `git commit` / `git push`；外层确认后可一并提交代码改动与 `docs/PROGRESS.md` / `CHANGELOG.md`，并打 `v0.3.11-m3` 标签推送至 `origin/main` 触发远端自动打包发布。

## 流水 27 — 2026-12-22 第一批稳定性与数据安全底座加固（任务 1 + 2 + 3）

**类型**：实现方收尾（第一批 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

基于全仓深度体检与用户提供的真机诊断日志（`Android 16 / API 36`、`320dp`、`fontScale=1.3`、573 条事件），经用户确认后在不改变既有界面布局与操作习惯的前提下落地第一批（任务 1 + 2 + 3）：

- **任务 1（SQLite 串行队列、通知队列防抖、全局唯一倒计时监听与 Store 防重原子化）**：
  - `src/db/database.ts`：新增进程内 `writeQueue` 串行队列与 `runSerializedDbWrite`，`withTransactionAsync` 全量串行化，`closeDatabase` 先排空队列再关闭连接。
  - `src/services/logger.ts`：`logDiagnostic` 未传外部 `db` 时统一走 `runSerializedDbWrite`，消除诊断日志钻入主流程事务与乱序穿插。
  - `src/services/restTimer.ts`：抽出无锁 `cancelRestNotificationsUnlocked`，`cancelRestNotifications` 与 `cancelRestNotification` 全部收口入 `notificationQueue`；`scheduleRestNotification` 新增可选 `{ debounceMs }` 合并连点调时长（`cancel` 时同步撤销待发防抖）。
  - `app/_layout.tsx`、`app/workout/[id].tsx`、`app/workout/exercise/[sessionExerciseId].tsx`：将 1s `setInterval` ticker 与 `AppState` 回前台对齐/日志/清理残留通知收口至 `RootLayout` 全局唯一实例，移除 L2/L3 重复监听器与双倍 `rest_foreground_resync` 日志。
  - `src/store/workoutStore.ts`、`src/db/repositories/sessionRepo.ts`、`src/db/repositories/setRepo.ts`：`addSessionExercise` / `addSet` 支持复用外部 `db`；`startBlankWorkout` / `startSoloWorkout` / `startWorkoutFromPlan` 增加 `activeSession` + in-flight 防重锁并打包进单次事务；`completeSet` 增加 `completingSetIds` 并发防重；`adjustRest` / `setRestDuration` 启用 `debounceMs: 200`；`finishWorkout` / `discardWorkout` 原子化并补清 `inheritanceBySessionExercise`；新增静默 `reloadFromDatabase`。
  - `src/__tests__/helpers/nodeSqliteAdapter.ts`：新增 `strictNoNestedTransactions` 选项用于仿真真机单连接并发事务崩溃。
- **任务 2（备份剥离运行态、跨设备唯一键冲突合并、导入前留底与万组提速）**：
  - `src/domain/backup.ts`：从 `APP_SETTINGS_EXPORT_WHITELIST` 剥离 `active_session_id` / `rest_end_timestamp` / `rest_start_timestamp` / `rest_session_id`（保留 `auto_open_rest_modal` 等持久化设置）；新增 `LEGACY_IGNORED_APP_SETTING_KEYS` 在导入校验时静默忽略旧备份运行态键；优化 `validateBackupRow` / `validateColumnValue` 热路径（预计算 `BACKUP_TABLE_COLUMN_ENTRIES`、延迟构造错误前缀、减少 `Object.keys` / `Object.entries` 分配）。
  - `src/db/repositories/backupRepo.ts`：新增 `week_types.code` 跨设备冲突重映射（透明回填 `plan_exercise_targets`、`workout_sessions` 与 `app_settings`）及 `plan_exercise_targets` 活跃唯一对 `(plan_exercise_id, week_type_id)` LWW 合并（预览/导入共用同一套分类逻辑）；新增 `runBatchInserts` 多行批量 `INSERT`（生产路径走 `withTransactionAsync` 串行队列）。
  - `app/settings/data.tsx`：导入确认前自动留底本地快照 `snapset-pre-import-backup.json`（优先 `Paths.document`、回退 `Paths.cache`）；导入后改用 `reloadFromDatabase()` 静默重载，不再产生虚假冷启动日志。
- **任务 3（训练快照语义保护、重复动作隔离与孤儿数据清理）**：
  - `src/db/repositories/settingsRepo.ts` & `src/store/workoutStore.ts`：新增仅本地运行态 `active_adhoc_exercise_ids`，在 `addExerciseToSession` 持久化手动临时加入的动作快照 id。
  - `src/db/repositories/sessionRepo.ts`：`discardSession` 与 `softDeleteSession` 同事务级联软删 `session_exercises`；`switchSessionWeekType` 跳过计划外临时动作不清空/删组；`syncActiveSessionFromPlan` 步骤 `(d)` 保护 `active_adhoc_exercise_ids` 不误删手加动作；`findLastUnworkedExerciseIdsForPlan` 修正 `status = 'done'` 与 `COALESCE(week_type_id, plain) = ?`。
  - `src/domain/workout.ts`：`computeFollowForwardUpdates` 在双方含 `sessionExerciseId` 时按动作快照隔离，防止同会话重复动作串改。
  - `src/db/repositories/inheritanceRepo.ts`：`queryOtherWeekTypeHint` 支持显式 `input.exerciseId`。
  - `src/db/repositories/planRepo.ts`：`addPlanExercise` 查询全部未删除 `week_types`（含自定义周类型）写入默认正交目标。

### 证据指针

- 基线提交：`d912391`（本条改动尚未提交）
- 修改文件（17 个，另加本账本）：`app/_layout.tsx`、`app/settings/data.tsx`、`app/workout/[id].tsx`、`app/workout/exercise/[sessionExerciseId].tsx`、`src/__tests__/helpers/nodeSqliteAdapter.ts`、`src/db/database.ts`、`src/db/repositories/{backupRepo,inheritanceRepo,planRepo,sessionRepo,setRepo,settingsRepo}.ts`、`src/domain/{backup,workout}.ts`、`src/services/{logger,restTimer}.ts`、`src/store/workoutStore.ts`
- 新增文件（1 个）：`src/__tests__/batch1.stability-and-semantics.test.ts`（12 条回归用例）
- 类型检查：`npm run typecheck` → 退出码 `0`
- 并发全量单测（与 CI 一致）：`npm test` → 退出码 `0`，**24 套件 / 234 用例全通过**（`16.751s`，含 `backup.test.ts` 10,000 组导入 ≤ 5s 基准）
- 串行全量单测：`npm test -- --runInBand` → 退出码 `0`，**24 套件 / 234 用例全通过**（`7.859s`）
- 术语扫描：`app/` 与 `src/`（排除 `__tests__`）无 `GLOSSARY.md` `_Avoid_` 禁用词违规
- 未验证项：
  1. Android 真机覆盖安装后复核全局单倒计时监听（切前后台不再重复两条 `rest_foreground_resync`）、连点 `+30s / -30s` 防抖手感、以及训练中临时加动作切换周类型/同步计划的真实交互；
  2. GitHub Actions 云端 CI 并发 `npm test` 与 APK 打包待外层提交推送后复核。

### 交接说明

- 按 `AGENTS.md` 纪律，本次未自行执行 `git commit` / `git push`；待外层确认验收后统一提交。后续可按既定路线在合适时机进入第二批（任务 4 单库逻辑冷热分层与 Schema v5 索引 + 任务 6 UI 交互自动测试护城河）。

## 流水 28 — 2026-12-22 第二批数据库冷热分层、Schema v5 索引与高风险 UI 交互测试护城河（任务 4 + 6）

**类型**：实现方收尾（第二批 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

经用户确认「管后不毁前」软删除口径、同意安装仅开发期 UI 测试依赖包，并基于当前工作区（含流水 27 第一批未提交改动）分块落地并验证第二批（任务 4 + 任务 6）：

- **任务 4（单库逻辑冷热分层、Schema v5 索引、N+1 消除与软删除口径统一）**：
  - `src/db/schema.ts`、`src/db/migrations.ts`：新增幂等 `V5_MIGRATION_SQL`，创建两条非部分复合索引 `ix_session_exercises_exercise`（`exercise_id, deleted_at, session_id`）与 `ix_sets_session_exercise`（`session_exercise_id, deleted_at, set_index`）；注册 v5 迁移（`LATEST_SCHEMA_VERSION === 5`）。
  - `src/db/repositories/exerciseRepo.ts`、`src/db/repositories/sessionRepo.ts`、`src/db/repositories/planRepo.ts`：新增 `getExerciseByIdIncludingDeleted` 与 500 分片批量查询 `listExercisesByIds`；将 `getSessionReview`（`includeDeleted: true`）与 `getPlanWithDetails`（`includeDeleted: false`）从循环单查改为批量一次查询，消除 N+1 并保持原有顺序与契约。
  - `src/db/repositories/statsRepo.ts`：`listExercisesWithPRSummary` 改造成 SQLite 侧 4 条紧凑聚合 / 窗口函数查询（热路径），不再将全库原始 `workout_sets` 拉进 JS 内存；完整对齐 `WORKING_REPS_SQL`、`CHRONO_ORDER_SQL`、热身组排除 / 最近日期包含已完成热身组、0kg 有效及并列取更早等规则；`getExerciseHistoryRows` 保留为单动作详情页按需读取的冷明细查询。
  - 统一软删除「管后不毁前」口径：`statsRepo.ts` 的 `getMonthlyCalendar` 与 `getDaySessionSummaries` 移除肌群 / 动作名关联处的 `AND e.deleted_at IS NULL`（软删会话与软删组仍排除，与组数 / 容量 / 时长口径一致）；`app/stats/exercise/[id].tsx` 改用 `getExerciseByIdIncludingDeleted`，并在 `exercise.deletedAt != null` 时显示中性 `已删除` 标签。
  - 测试：`src/__tests__/migrations.test.ts` 升级至 v5 并验证 `v4 -> v5`、索引存在与幂等；`src/__tests__/stats.test.ts` 同步更新为「管后不毁前」断言（`['胸', '背', '肩', '腿']`）；新增 `src/__tests__/batch2.scalability-and-parity.test.ts`（规避 `.gitignore` 的 `*.db-*` 规则），在 10,000 组数据集上验证 `EXPLAIN QUERY PLAN` 命中两条 v5 索引、SQLite 下推与旧 JS `computeExercisePRs` 逐字段 100% 对拍一致、N+1 查询次数恒定与软删除口径统一。
- **任务 6（高风险 UI 交互与状态流集成测试护城河）**：
  - `package.json`、`package-lock.json`：仅在 `devDependencies` 安装 `@testing-library/react-native@^14.1.1` 与 `react-test-renderer@^19.3.1`（`dependencies` 未变动，不影响 APK 体积）。
  - `src/__tests__/helpers/uiTestHelper.ts`：提供 React 19 `IS_REACT_ACT_ENVIRONMENT` 标记、并发冷启动 `jest.setTimeout(15000)`、Zustand `resetWorkoutStore` 及实体工厂。
  - 新增 5 套 UI 回归测试（全部适配 RNTL v14 异步 API，并通过 `--detectOpenHandles` 零句柄泄漏校验）：
    - `src/__tests__/ui.numberField.test.tsx`（`NumberField` 聚焦草稿保护、`integerOnly` 过滤与失焦回写对齐）；
    - `src/__tests__/ui.setRow.test.tsx`（自重 / 负重切换、计时走表暂停结算、完成前先写回时长、收起自动结算；假时钟无 `waitFor` 挂起）；
    - `src/__tests__/ui.exercisePickerSheet.test.tsx`（关键词 + 肌群筛选清空恢复、新建自定义动作预填关键词与同名拦截、计时强制关闭单侧动作）；
    - `src/__tests__/ui.exerciseAccordion.test.tsx`（首进默认展开首个未完成组、手风琴互斥切换、完成自动切下一组直至全完成收起返回）；
    - `src/__tests__/ui.workoutZeroSetDiscard.test.tsx`（0 组完成时顶部返回与 `usePreventRemove` 系统返回均静默放弃且不弹 `Alert`；≥ 1 组完成时保留进行中训练）。

### 证据指针

- 基线提交：`d912391`（含流水 27 第一批改动与本流水第二批改动，均未提交）
- 第二批修改文件：`package.json`、`package-lock.json`、`src/db/schema.ts`、`src/db/migrations.ts`、`src/db/repositories/{exerciseRepo,sessionRepo,planRepo,statsRepo}.ts`、`app/stats/exercise/[id].tsx`、`src/__tests__/{migrations,stats}.test.ts`（另加本账本 `docs/PROGRESS.md`）
- 第二批新增文件：`src/__tests__/batch2.scalability-and-parity.test.ts`、`src/__tests__/helpers/uiTestHelper.ts`、`src/__tests__/ui.{numberField,setRow,exercisePickerSheet,exerciseAccordion,workoutZeroSetDiscard}.test.tsx`
- `git fetch`（经 `127.0.0.1:7897` 代理）：退出码 `0`，与 `origin/main` 一致（`0	0`）
- 类型检查：`npm run typecheck` → 退出码 `0`
- UI 专项零句柄检查：`npx jest src/__tests__/ui.*.test.tsx --runInBand --detectOpenHandles` → 退出码 `0`，**5 套件 / 12 用例全通过**（`3.042s`，零警告、零未关闭句柄）
- 并发全量单测（连续 2 次，与 CI 一致）：`npm test` → 退出码 `0`，**30 套件 / 250 用例全通过**（`16.085s` / `16.016s`）
- 串行全量单测：`npm test -- --runInBand` → 退出码 `0`，**30 套件 / 250 用例全通过**（`20.47s`）
- 命名规避 `.gitignore` 验证：原 `batch2.db-scalability.test.ts` 命中 `.gitignore:69`（`*.db-*`），已重命名为 `batch2.scalability-and-parity.test.ts` 并单独复测通过（3/3，`2.744s`），`git status --short src/__tests__/` 确认可见
- 术语扫描：`app/` 与 `src/`（排除 `__tests__`）无 `GLOSSARY.md` `_Avoid_` 禁用词违规（仅命中既有注释 `src/ui/format.ts:24`）
- 未验证项：
  1. Android 真机覆盖安装后复核 Schema v4 → v5 平滑升级、已删除动作详情页显示「已删除」标签及统计页曲线列表加载手感；
  2. GitHub Actions 云端 CI 并发 `npm test` 与 APK 打包待外层提交推送后复核。

### 交接说明

- 按 `AGENTS.md` 纪律，本次未自行执行 `git commit` / `git push`；外层确认后可统一提交第一批与第二批改动。下一步可在第二批 UI 交互测试护城河保护下推进第三批（任务 5：超大文件模块化拆解与历史死代码清理）。

## 流水 29 — 2026-12-22 第三批超大文件模块化拆解与历史死代码清理（任务 5）

**类型**：实现方收尾（第三批 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

在第二批 5 套 UI 回归测试护城河保护下，完成**零行为/零界面改动**的纯结构拆解与死代码清理（分 4 块依次落地并逐块验证）：

- **块 1 — 清理历史死代码**：
  - 删除 0 处生产引用的遗留文件 `src/ui/ExerciseCard.tsx`（663 行，已由 `ExerciseSummaryCard` + 三级动作记录页替代）；
  - 更新 `src/__tests__/m2.user-feedback.test.ts:138` 过时注释为「动作记录页」。
- **块 2 — 拆解 `src/store/workoutStore.ts`（`1,930 → 762` 行，`-60.5%`）**：
  - `src/store/workoutStoreTypes.ts`（217 行）：抽离 `WorkoutStoreState`、`WorkoutStoreActions`、`WorkoutStore`、`WorkoutStoreSet`、`WorkoutStoreGet`；
  - `src/store/workoutStoreHelpers.ts`（355 行）：抽离 `readStoreSnapshotFromDatabase`、`manuallyEditedFieldsBySetId` 及其辅助函数、集合更新工具、周期下标/生效周推导及重量继承上下文加载；
  - `src/store/slices/restTimerSlice.ts`（205 行）：`extendRest`、`adjustRest`、`setRestDuration`、`skipRest`、`tickRestTimer`（保留 200ms 防抖与通知取消语义）；
  - `src/store/slices/cycleAndPlanSlice.ts`（241 行）：周期模式、自定义循环预设、训练阶段、训练计划 CRUD 与 `autoOpenRestModal` 兼容开关；
  - `src/store/slices/planSessionSyncSlice.ts`（317 行）：`startWorkoutFromPlan`（通过注入的 `runExclusiveWorkoutStart` 与 `startBlankWorkout` / `startSoloWorkout` 共享**同一把** in-flight 互斥锁）、`updateTodayExerciseTargets`、`updateTodayExerciseRestSeconds`、`checkPlanUpdatedForActiveSession`、`syncActiveSessionFromPlan`、`switchActiveSessionWeekType`；
  - `src/store/workoutStore.ts` 原样重新导出 `WorkoutStore` / `WorkoutStoreState` / `WorkoutStoreActions` / `useWorkoutStore`，所有外部导入与 `jest.resetModules()` 隔离完全兼容。
- **块 3 — 拆解 `app/workout/[id].tsx`（`1,709 → 1,270` 行，`-25.7%`）**：
  - 新增 `src/ui/WorkoutHistoryReview.tsx`（550 行），抽离 `HistoryExerciseGroup`、`formatHistoryReps`、`formatHistorySetValue`、`buildHistoryGroups` 以及整块 `historyMode` 只读复盘视图与局部样式；进行中训练主流程、`usePreventRemove` 0 组静默放弃与弹窗保持原样。
- **块 4 — 拆解 `app/plans/index.tsx`（`2,493 → 988` 行，`-60.4%`）**：
  - 新增 `src/ui/plans/CycleSettingsSheet.tsx`（1,173 行）：抽离周期/阶段常量与纯函数、`ChoiceCard`、`RadioCard` 及「周期设置」弹窗完整状态与局部样式；
  - 新增 `src/ui/plans/CreatePlanSheet.tsx`（127 行）：抽离「新建训练计划」弹窗；
  - 新增 `src/ui/plans/ImportTemplateSheet.tsx`（462 行）：抽离「导入训练计划模板 / 导入预览」弹窗；
  - `app/plans/index.tsx` 保持 `PlansIndexScreenContent` 与默认导出不变（`app/(tabs)/plans.tsx` 零改动）。

### 证据指针

- 基线提交：`d912391`（含流水 27、流水 28 及本流水未提交改动）
- 删除文件（1 个）：`src/ui/ExerciseCard.tsx`
- 修改文件（4 个，另加本账本 `docs/PROGRESS.md`）：`src/store/workoutStore.ts`、`app/workout/[id].tsx`、`app/plans/index.tsx`、`src/__tests__/m2.user-feedback.test.ts`
- 新增文件（9 个）：`src/store/workoutStoreTypes.ts`、`src/store/workoutStoreHelpers.ts`、`src/store/slices/{restTimerSlice,cycleAndPlanSlice,planSessionSyncSlice}.ts`、`src/ui/WorkoutHistoryReview.tsx`、`src/ui/plans/{CycleSettingsSheet,CreatePlanSheet,ImportTemplateSheet}.tsx`
- 分块验证：
  - 块 1：`npm run typecheck && npx jest src/__tests__/m2.user-feedback.test.ts --runInBand` → 退出码 `0`（3/3）
  - 块 2：`npm run typecheck && npx jest batch1 / restTimer.store-regression / m2.plan-matrix / m2.round2-fixes / skipped-exercises / experience-fixes --runInBand` → 退出码 `0`（6 套件 / 43 用例）
  - 块 3：`npm run typecheck && npx jest src/__tests__/ui.workoutZeroSetDiscard.test.tsx --runInBand` → 退出码 `0`（3/3）
- 全量验证：
  - `npm run typecheck` → 退出码 `0`
  - 默认并发 `npm test`（连续 2 次，与 CI 一致）→ 退出码 `0`，**30 套件 / 250 用例全通过**（`15.922s` / `16.579s`）
  - 串行 `npm test -- --runInBand` → 退出码 `0`，**30 套件 / 250 用例全通过**（`10.112s`）
- 死代码与术语核对：`src/ui/ExerciseCard.tsx` 已删除且全仓零引用；`GLOSSARY.md` 禁用词扫描零违规（仅既有注释 `src/ui/format.ts:24`）
- 未验证项：
  1. Android 真机覆盖安装后的交互抽检（训练计划列表、周期设置弹窗、新建/导入模板弹窗、历史只读复盘视图）；
  2. GitHub Actions 云端 CI 并发 `npm test` 与 APK 打包待外层提交推送后复核。

### 交接说明

- 按 `AGENTS.md` 纪律，本次未自行执行 `git commit` / `git push`；前三批（任务 1 + 2 + 3 + 4 + 6 + 5）代码与账本均已就绪，待外层审阅验收后统一提交。

## 流水 30 — 2026-12-22 统一提交前三批优化并打标发布 v0.3.12-m3

**类型**：流程 / 发版收尾（前三批与 `v0.3.12-m3` 保持 `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

经用户明确授权，补充 `CHANGELOG.md` 的 `v0.3.12-m3` 版本说明，复跑全量 `npm run typecheck` 与 `npm test`，将流水 27–29 的全部代码与账本改动统一提交至 `main`，打标 `v0.3.12-m3`（不覆盖已发布的 `v0.3.11-m3`）并经本地代理 `http://127.0.0.1:7897` 推送至 `origin`，触发 GitHub Actions 云端打包并发布 GitHub Release，供后续一段时间真机记录测试与验收。

### 证据指针

- 基线提交：`d912391`
- 发版标签：`v0.3.12-m3`（新建标签，保留 `v0.3.11-m3` 指向 `d912391`）
- 修改文件：`CHANGELOG.md`、`docs/PROGRESS.md`（并随同流水 27–29 全部改动一并提交）
- 本地验证：
  - `npm run typecheck` → 退出码 `0`
  - 并发 `npm test`（与 CI 一致）→ 退出码 `0`，**30 套件 / 250 用例全通过**（`16.269s`）
- 未验证项：
  1. Android 真机覆盖安装与长期真实训练记录实测验收（待用户实测后反馈或置 `✅ 已验收`）。

### 交接说明

- 本次提交与推送已获用户明确指令授权；推送后监控 `release-apk.yml` 云端构建并交付 GitHub Release 下载链接。

## 流水 31 — 2026-12-23 恢复「自动大屏倒计时」双入口自由开关（方案 A）

**类型**：实现方收尾（新增体验改动置 `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

针对用户真机测试 `v0.3.12-m3` 后的反馈（希望可自由开启「完成训练组后自动弹出大屏倒计时」），经确认方案 A 后复用既有底层持久化键 `auto_open_rest_modal`（零 Schema 迁移，默认关闭，已含在 JSON 备份白名单）落地双入口同步开关与自动弹出逻辑：

- **「我的」页新增训练偏好开关**（`app/(tabs)/more.tsx`）：新增「训练偏好 → 自动大屏倒计时」卡片与 `Switch`（`testID="more-auto-open-rest-switch"`），绑定 `autoOpenRestModal` / `setAutoOpenRestModal`。
- **大屏倒计时内新增快捷开关**（`src/ui/RestTimerModal.tsx`）：在「快捷时长」下方增加紧凑的「完成后自动弹出大屏」开关行（`testID="rest-modal-auto-open-switch"`），与「我的」页双向同步；大屏保持纯看表形态不变。
- **完成正式训练组自动弹出**（`app/workout/exercise/[sessionExerciseId].tsx`）：在 `handleCompleteSet` 完成训练组后，仅当 `completed.setType !== 'warmup'`、开关为开启且倒计时已生效（`restEndTimestampMs != null && remainingRestSeconds > 0`）时自动打开大屏倒计时；热身组与开关关闭时不弹出。
- **回归测试**（`src/__tests__/ui.autoOpenRestModal.test.tsx`）：新增 4 条 UI 回归用例，覆盖开关关闭不弹、开关开启自动弹且可在大屏内关闭、热身组不弹、以及「我的」页开关双向同步。

### 证据指针

- 实现提交：`e4f8909`（基于 `5a92e43`）
- 修改文件（4 个，含本账本）：`app/(tabs)/more.tsx`、`src/ui/RestTimerModal.tsx`、`app/workout/exercise/[sessionExerciseId].tsx`、`docs/PROGRESS.md`
- 新增文件（1 个）：`src/__tests__/ui.autoOpenRestModal.test.tsx`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 新增 UI 专项测试：`npx jest src/__tests__/ui.autoOpenRestModal.test.tsx --runInBand --detectOpenHandles` → 退出码 `0`，**1 套件 / 4 用例全通过**（`7.679s`，零未关闭句柄）
- 并发全量单测（与 CI 一致）：`npm test` → 退出码 `0`，**31 套件 / 254 用例全通过**（`32.493s`）
- 未验证项：
  1. Android 真机实测（`320dp` / `fontScale=1.3` 下的开关排版、开启后完成正式组自动弹大屏、关闭后仅留底部倒计时条）。

### 交接说明

- 本次代码与账本收尾提交已获用户明确指令授权并推送 `origin/main`；暂未打 `v0.3.13-m3` 标签，待用户需要打包真机安装时再补充 `CHANGELOG.md` 并打标触发云端构建。

## 流水 32 — 2026-12-24 补充 CHANGELOG 并打标发布 v0.3.13-m3 触发云端打包

**类型**：流程 / 发版收尾（`v0.3.13-m3` 保持 `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

经用户明确指令授权（「1. 使用 .13 版本；2. 云端出包下载测试」），补充 `CHANGELOG.md` 的 `v0.3.13-m3` 版本说明（覆盖流水 31「自动大屏倒计时」双入口自由开关），提交收尾文档并打标 `v0.3.13-m3` 经本地代理 `http://127.0.0.1:7897` 推送至 `origin`，触发 GitHub Actions（`.github/workflows/release-apk.yml`）云端构建与发布 GitHub Release，供下载后安装至 MuMu 模拟器测试并验收关闭 Issue #1。

### 证据指针

- 代码基线：`e4f8909`（本次仅变更文档 `CHANGELOG.md` 与 `docs/PROGRESS.md`，零业务代码改动）
- 发版标签：`v0.3.13-m3`（指向本发版收尾提交，保留 `v0.3.12-m3` 等既有标签不动）
- 修改文件：`CHANGELOG.md`、`docs/PROGRESS.md`
- 未验证项：
  1. GitHub Actions `release-apk.yml` 云端构建结果与 Release APK 下载；
  2. MuMu 模拟器安装 `v0.3.13-m3` 实测（Issue #1 全部 5 项 + 流水 31 自动大屏双入口开关）及验收后关闭 Issue #1。

### 交接说明

- 本次提交、打标与推送均已获用户明确指令授权；推送后持续跟踪云端打包状态，出包后下载 APK 供 MuMu 模拟器安装测试。

## 流水 33 — 2026-12-24 完成 v0.3.13-m3 MuMu AI 自测并升级 CI 双架构并行出包

**类型**：测试验证与 CI 优化（`v0.3.13-m3` 保持 `🔶 待验收`，待用户真机实测通过后关闭 Issue #1；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **`v0.3.13-m3` 云端打包完成与下载校验**：GitHub Actions Run `51480602677` 成功发布 Release `v0.3.13-m3`（`snapset-v0.3.13-m3-arm64-v8a.apk`，`34,926,788` 字节，SHA256 `6629b8c33532ae6a11028aca8efb4866deaec681b385c69bb937815ab516d67f` 校验一致）。
- **定位 MuMu 模拟器安装云端单架构包闪退根因**：在 MuMu 实例 0（Android 15.0，`ro.product.cpu.abilist = x86_64,arm64-v8a,x86`）安装 `arm64-v8a` 单架构 Release 包启动时，因 `extractNativeLibs=false` 且 React Native `SoLoader` 的 `DirectApkSoSource` 按模拟器主 ABI 查找 `base.apk!/lib/x86_64` 失败导致崩溃（ARM64 真机主 ABI 为 `arm64-v8a`，不受影响）。
- **完成 MuMu Android 15 端到端 AI 自测**：基于同代码基线 `e4f8909` / `7edfe30` 构建 `x86_64` Release 测试包并在 MuMu（Android 15.0，ADB `127.0.0.1:16384`）完成全流程验证（后半段经 `dsh --profile headless` 执行并由主会话逐张复核截图）：
  - 冷启动无崩溃（本地库加载 `43ms ~ 121ms`）；
  - Issue #1 #1/#2：默认完成正式组不弹大屏、底部内联倒计时条正常，大屏维持纯看表形态；
  - Issue #1 #3：统计页动作曲线默认「仅看已练过：开」、按肌群折叠、展开含 PR 摘要、单肌群筛选自动平铺；
  - Issue #1 #4：前台 120s 倒计时自然结束与多次启停后，`dumpsys notification` 活跃通知记录为 `0` 条，无堆积；
  - Issue #1 #5：训练中 `+ 添加动作` → `+ 新建动作` 表单完整且术语合规；
  - 流水 31 双入口自由开关：「我的」页默认 `checked="false"` → 开启为 `true` → 正式组自动弹大屏（`01:59`，大屏内开关同步开启）→ 热身组（`W`）不弹大屏仅留底部 `00:59` 内联条 → 大屏内关闭后回「我的」页同步为 `checked="false"`；
  - `logcat -d *:E` 零 `ReactNativeJS` / `AndroidRuntime` / `FATAL` 业务异常；已放弃测试训练，恢复干净状态。
- **升级 CI 支持双架构并行云端出包**（经用户确认方案 1）：重构 `.github/workflows/release-apk.yml`，新增前置 `verify` 任务（单次执行 `typecheck` + `npm test`），`build-android-release` 改为 `arm64-v8a` + `x86_64` 并行矩阵构建并在 `workflow_dispatch` 增加 `arch`（`both` / `arm64-v8a` / `x86_64`）选项，拆出独立 `publish-release` 汇总双包一次性发布至 GitHub Release，后续 AI 自测无需在低配本机编译。

### 证据指针

- 发版基线：`7edfe30`（标签 `v0.3.13-m3`，业务代码基线 `e4f8909`）
- 云端构建：GitHub Actions Run `51480602677` → `success`，Release `v0.3.13-m3`
- MuMu 自测环境：MuMu 安卓设备实例 0（Android 15.0，端口 `16384`），`logcat -d *:E` 业务错误 `0` 条，`dumpsys notification` 活跃通知 `0` 条
- 修改文件：`.github/workflows/release-apk.yml`、`docs/PROGRESS.md`（零业务代码改动）
- 未验证项：
  1. ARM64 真机安装 `snapset-v0.3.13-m3-arm64-v8a.apk` 进行真实训练实测与后台/锁屏通知抽检（用户确认真机测完后再验收并关闭 Issue #1）；
  2. 新版双架构 `.github/workflows/release-apk.yml` 待下次打标或手动 `workflow_dispatch` 时在云端实跑验证。

### 交接说明

- 本次 CI 优化提交、账本收尾与推送均已获用户明确指令授权；远端 Issue #1 保持 `open`，待用户真机训练测试无问题后再行验收关闭。

## 流水 34 — 2026-12-26 完成 v0.3.13-m3（Issue #1）真机验收并建档 Issue #3、Issue #4

**类型**：验收方通过与需求建档（`v0.3.13-m3` → `✅ 已验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **Issue #1 正式验收关闭**：用户完成 `v0.3.13-m3` 真机实测确认（完成正式组正常弹出大屏倒计时、统计页默认筛选生效、点击通知清理通知栏、训练过程中直接新建自定义动作），已于 GitHub 正式关闭远端 Issue #1。
- **新建远端 Issue #3（单动作趋势图按训练周类型分色与筛选）**：完成 `statsRepo.ts`、`LineChart.tsx`、`app/stats/exercise/[id].tsx` 只读排查，定位当前所有训练周类型混连成单色折线导致「力量周 80kg → 耐力周 40kg」呈现假性下降的问题，并写入方案对比与待拍板清单。
- **新建远端 Issue #4（忘记点击「完成训练」导致训练时长过长）**：完成 `schema.ts`、`sessionRepo.ts`、`workoutStore.ts`、`format.ts`、`setRepo.ts` 只读排查，定位当前 `ended_at` 固定取点击完成时刻且无隔夜/未活跃超时判定，并给出基于 `MAX(workout_sets.completed_at)` 的 A1/A2/B 方案对比与待拍板清单。
- **排期约定**：Issue #2（点击休息结束通知返回当前动作页）、Issue #3、Issue #4 均保持 `open`，暂不改动业务代码，待方案拍板后合并开发。

### 证据指针

- 验收基线：`e4f8909` / `v0.3.13-m3`（`7edfe30`），主线最新提交 `aaa512b`
- 远端 Issue 状态：Issue #1 已关闭（`CLOSED`）；Issue #2、#3、#4 为 `OPEN`
- 修改文件：`docs/PROGRESS.md`（仅账本收尾，零业务代码改动）
- 未验证项：
  1. 双架构 `.github/workflows/release-apk.yml` 仍待下次发版/手动触发在云端实跑验证；
  2. Issue #2 / #3 / #4 方案待用户拍板后一并实施。

### 交接说明

- 按 `AGENTS.md` 纪律，本次未自行执行 `git commit` / `git push`，留待外层确认后统一提交 `docs(ledger): 流水 34 — 完成 v0.3.13-m3（Issue #1）真机验收并建档 Issue #3、Issue #4`。

## 流水 35 — 2026-12-26 合并实现 Issue #2、#3、#4（休息通知跳转、趋势图按训练周类型分色筛选、未活跃自动完成训练）

**类型**：实现方收尾（Issue #2 / #3 / #4 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

经用户确认全部采用推荐方案并同意执行，按互不重叠文件域并行落地 Issue #2、#3、#4，并在 Lead 侧完成 diff 审查、边界修复与全量验证：

- **Issue #2（点击休息结束通知返回当前动作页 — 方案 A + 冷启动兜底）**：
  - `src/services/restTimer.ts`：`scheduleRestNotification` 透传 `{ sessionId, sessionExerciseId }` 写入 `content.data`；新增 `parseRestNotificationPayload`、`resolveRestNotificationTarget`、`consumeLastRestNotificationResponse`（按 `notificationId` 去重防冷启动二次跳转）；更新 `installNotificationResponseListener` 支持动态更新回调并先清理通知再路由；
  - `src/store/workoutStore.ts`、`src/store/slices/restTimerSlice.ts`：开组倒计时、`+30s`、切换休息时长均透传当前 `sessionId` / `sessionExerciseId`；
  - `app/_layout.tsx`：监听通知点击与 `initialized` 后冷启动兜底；Lead 审查阶段补齐将 `latest.sessionExercises` / `latest.skippedExerciseIds` 传入 `resolveRestNotificationTarget` 及 `/workout/[id]` 同页防重复压栈守卫，确保有效动作直达 `/workout/exercise/[sessionExerciseId]`、已删/跳过回退 `/workout/[sessionId]`、已结束不跳转。
- **Issue #3（单动作趋势图按训练周类型分色与筛选 — 方案 A）**：
  - `src/db/repositories/statsRepo.ts`：单动作历史查询补带 `week_type_id` 与 `week_type_code`（保留 `week_type_name` 兼容）；
  - `src/domain/stats.ts`：新增 `getWeekTypeChartColor`（力量 `#2563EB`、耐力 `#10B981`、减载 `#F59E0B`、不分周 `#64748B` + 自定义调色板）、`buildExerciseWeekTypeChartData`（按 `(localDate, weekTypeKey)` 分组，同日不同周类型拆为两点各自归属对应系列，绝不跨周类型连线）及筛选可见性/回退纯函数；
  - `src/ui/LineChart.tsx`：向后兼容保留 `points`，新增 `series` + `xLabels` 多系列模式（共享纵横轴、每系列独立彩色 `<Path>` 与 `<Circle>`、单点仅画圆点、单系列保留面积填充、多系列去重叠填充）；
  - `app/stats/exercise/[id].tsx`：存在 ≥ 2 种训练周类型时展示带色点的「训练周类型」筛选行（`全部 + 单选某周类型`）与多系列图例，单一周类型自动退化为简洁单线；切换时间范围后原周类型无记录自动回退「全部」。
- **Issue #4（未活跃超时自动完成训练 — 方案 A1 + 可配置阈值 + 轻提示）**：
  - `src/db/repositories/settingsRepo.ts` & `src/domain/backup.ts`：新增 `inactivity_timeout_minutes` 设置（默认 `120`，可选 `0 / 60 / 90 / 120 / 180` 分钟）并纳入 JSON 备份导出/导入白名单（零 Schema 迁移）；
  - `src/db/repositories/sessionRepo.ts` & `src/domain/workout.ts`：新增 `getLastCompletedSetTimestamp`、`countCompletedSets` 与纯函数 `evaluateSessionInactivityTimeout`（有已完成组按 `MAX(completed_at)` 截断 `ended_at` 自动完成，0 组自动放弃，阈值 `0` 关闭）；
  - `src/store/workoutStore.ts`、`src/store/workoutStoreTypes.ts`、`src/store/workoutStoreHelpers.ts`：新增 `inactivityTimeoutMinutes`、`lastAutoFinishNotice`、`checkAndHandleInactivityTimeout`、`setInactivityTimeoutMinutes`、`clearAutoFinishNotice`，接入 `bootstrap()` 与手动 `finishWorkout()` 防隔夜保底截断；
  - `app/_layout.tsx`、`app/(tabs)/index.tsx`、`app/(tabs)/more.tsx`：回前台自动检测超时（若当时停留在 `/workout/*` 则 `router.replace('/(tabs)')` 防滞留），首页展示可关闭的轻提示条，「我的 → 训练偏好」新增阈值选择卡片。

### 证据指针

- 基线提交：`ad98b3e`（本次代码、CHANGELOG 与账本收尾经用户明确指令授权统一提交并打标 `v0.3.14-m3` 推送触发双架构 CI）
- 修改文件（22 个，含 `CHANGELOG.md` 与本账本）：`app/_layout.tsx`、`app/(tabs)/index.tsx`、`app/(tabs)/more.tsx`、`app/stats/exercise/[id].tsx`、`src/db/repositories/sessionRepo.ts`、`src/db/repositories/settingsRepo.ts`、`src/db/repositories/statsRepo.ts`、`src/domain/backup.ts`、`src/domain/stats.ts`、`src/domain/workout.ts`、`src/services/restTimer.ts`、`src/store/slices/restTimerSlice.ts`、`src/store/workoutStore.ts`、`src/store/workoutStoreHelpers.ts`、`src/store/workoutStoreTypes.ts`、`src/ui/LineChart.tsx`、`src/__tests__/batch1.stability-and-semantics.test.ts`、`src/__tests__/restTimer.service.test.ts`、`src/__tests__/restTimer.store-regression.test.ts`、`src/__tests__/stats.test.ts`、`CHANGELOG.md`、`docs/PROGRESS.md`
- 新增测试文件（3 个）：`src/__tests__/inactivityTimeout.test.ts`、`src/__tests__/restNotificationRouting.test.ts`、`src/__tests__/statsWeekTypeChart.test.ts`
- 发版标签：`v0.3.14-m3`（触发 `.github/workflows/release-apk.yml` 并行产出 `arm64-v8a` + `x86_64` Release APK）
- 类型检查：`npm run typecheck` → 退出码 `0`
- 串行全量单测：`npm test -- --runInBand` → 退出码 `0`，**34 套件 / 304 用例全通过**（`24.326s`）
- 并发全量单测（与 CI 一致）：`npm test` → 退出码 `0`，**34 套件 / 304 用例全通过**（`8.251s`）
- 术语合规扫描：全部新增/修改代码未检出 `GLOSSARY.md` 禁用词
- 未验证项：
  1. Android 真机端到端实测（锁屏/后台点击休息通知直达动作页、冷启动点击通知、多训练周类型趋势图视觉排版、隔夜未活跃自动结单与首页轻提示）；
  2. 新版双架构 `.github/workflows/release-apk.yml` 云端实际运行与双包发布结果。

### 交接说明

- 本次提交、打标 `v0.3.14-m3` 与推送均已获用户明确指令授权；远端 Issue #2 / #3 / #4 保持 `open`，待用户下载真机 APK 实测确认后再验收关闭。

## 流水 36 — 2026-12-26 完成 v0.3.14-m3 双架构云端出包、MuMu 全链路自测并建档 Issue #5

**类型**：CI 修复、端到端测试验证与需求建档（`v0.3.14-m3` 保持 `🔶 待验收`，待用户真机实测后验收关闭 Issue #2 / #3 / #4；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **修复双架构 CI 矩阵语法并首次云端并行出包成功**：
  - 首次推送 `v0.3.14-m3` 时发现 `.github/workflows/release-apk.yml` 在 `build-android-release` 的 `job-level if` 引用 `matrix.arch` 触发 GitHub Actions 0s 语法校验失败；提交 `742cec3` 改为由前置 `verify` 任务输出动态 `arches` JSON 数组供 `fromJSON(needs.verify.outputs.arches)` 驱动矩阵，并重推 `v0.3.14-m3` 标签。
  - GitHub Actions Run `51911881678` 全绿通过（`Typecheck & Unit Tests` 53s → `arm64-v8a` 9m2s + `x86_64` 8m17s 并行构建 → `Publish GitHub Release` 27s），一次性发布双架构 Release `v0.3.14-m3`。
- **完成 MuMu Android 15 端到端实测（零本地编译）**：
  - 直接从 Release `v0.3.14-m3` 下载 `snapset-v0.3.14-m3-x86_64.apk`（`35,679,983` B，SHA256 校验通过）并安装至 MuMu 安卓设备实例 0（Android 15.0，ADB `127.0.0.1:16384`，双屏渲染 `displayId=2`），逐项验证并目视复核截图：
    - **Issue #4（未活跃自动完成训练）**：冷启动（本地库 `28ms`）直接命中库内残留的 `12/17` 未完成会话，自动按最后一组时间结单并在首页展示 `已按最后一组时间（12/17 00:06）自动完成上次训练` 与 `知道了` 轻提示；「我的 → 训练偏好」默认选中 `120分钟`，切换 `60分钟` 与恢复 `120分钟` 正常。
    - **Issue #3（单动作趋势图按训练周类型分色筛选）**：开启周期模式连续记录 `力量周 80kg × 5次` 与 `耐力周 40kg × 12次`（叠加 `12/17` `不分周 10kg`），全部周类型视图展示带色点筛选行（`全部周类型 / 不分周 / 力量周 / 耐力周`）与多系列图例，`12/26` 同日正确拆分为蓝点与绿点且无跨周类型连线；单选 `力量周` 后图例自动隐藏、Y 轴自适应缩放至 `72~88`。
    - **Issue #2（点击休息通知直达动作页）**：在「杠铃卧推」完成热身组触发 60s 倒计时，退回首页 Tab 并切至 Android 系统设置进入真正后台；到期收到 `组间休息结束` 通知（`dumpsys notification --noredact` 实测载荷含 `sessionId` + `sessionExerciseId`），下拉通知栏点击通知后直接返回「杠铃卧推」动作记录页，通知栏残留 `0` 条。
    - `logcat -d -s ReactNativeJS:E AndroidRuntime:E FATAL:E` 零异常；已放弃临时测试训练恢复干净状态。
- **分析 Android 16 真机历史诊断日志并新建远端 Issue #5**：
  - 对用户导出的 `2026-12-17 ~ 12-18`（800 条）Android 16（API 36，`320dp`，`fontScale=1.3`）旧日志逐行交叉核对当前代码：确认 3 项旧问题（重复 `AppState` 监听、`-30s` 未防抖、日志并发写乱序）已在 `v0.3.12-m3` 修复，同时识别出 3 项待优化项（导出正序 800 条易截断最新记录、环境头版本固定 `1.0.0`、缺少 `exactAlarmPermission` 与超期闹钟 `overdueSeconds` 埋点及同值冗余重调度），已新建远端 **Issue #5**（`open`）。

### 证据指针

- 代码与发版提交：业务实现 `0724ac2`、流水 35 `8f8025c`、CI 双架构矩阵修复 `742cec3`（标签 `v0.3.14-m3`）
- 云端构建与产物：GitHub Actions Run `51911881678` → `success`，Release `v0.3.14-m3`
  - `snapset-v0.3.14-m3-arm64-v8a.apk`：`34,956,392` B，SHA256 `3c3c20233a5c38a60acfccbc443df1db0539614ff05464bd58e2e377758f96e6`
  - `snapset-v0.3.14-m3-x86_64.apk`：`35,679,983` B，SHA256 `ac310d2b60d26e6ae46539b70a42709e6d26ecb10d31d6cee1d31a9835cfffaa`
- MuMu 自测环境：MuMu 实例 0（Android 15.0，`127.0.0.1:16384`），`logcat` 业务错误 `0` 条，通知栏残留 `0` 条
- 远端 Issue 状态：Issue #2 / #3 / #4（已实现并过 MuMu，待真机验收关闭）、Issue #5（新建，`OPEN`）
- 修改文件：`docs/PROGRESS.md`（仅账本收尾，零业务代码改动）
- 未验证项：
  1. ARM64 真机安装 `snapset-v0.3.14-m3-arm64-v8a.apk` 完成真实训练与后台/锁屏通知跳转实测（确认后验收并关闭 Issue #2 / #3 / #4）。

### 交接说明

- 本次账本更新、Obsidian 项目卡记录与远端推送均已获用户明确指令授权。

## 流水 37 — 2026-12-28 完成 v0.3.14-m3（Issue #2/#3/#4）真机验收并关闭远端 Issue

**类型**：验收方通过（`v0.3.14-m3` → `✅ 已验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **`v0.3.14-m3` 真机验收通过并关闭 Issue #2 / #3 / #4**：用户确认在真机实测通过 Issue #2（点击休息结束通知返回当前动作界面）、Issue #3（单动作趋势图按训练周类型分色展示并支持筛选）、Issue #4（未活跃超时自动完成训练与可配置阈值），已于 GitHub 正式关闭远端 Issue #2、#3、#4。
- **后续事项**：远端剩余 Open Issues 为 **Issue #5** 与 **Issue #6**，转入方案讨论与评估阶段（本条零业务代码改动）。

### 证据指针

- 验收基线：业务代码 `0724ac2` / 发版标签 `v0.3.14-m3`（`742cec3`，GitHub Actions Run `51911881678`），主线最新提交 `6be521c`
- 远端 Issue 状态：Issue #2、#3、#4 已关闭（`CLOSED`）；Issue #5、#6 为 `OPEN`
- 修改文件：`docs/PROGRESS.md`（仅账本收尾，零业务代码改动）

### 交接说明

- 按 `AGENTS.md` 纪律，本次未自行执行 `git commit` / `git push`，留待外层确认后统一提交 `docs(ledger): 流水 37 — 完成 v0.3.14-m3（Issue #2/#3/#4）真机验收并关闭远端 Issue`。

## 流水 38 — 2026-12-28 实现 Issue #5（诊断日志倒序与条数拆分、发版版本号注入、精确闹钟与超期取消埋点）

**类型**：实现方收尾（Issue #5 → `🔶 待验收`；`v0.3.14-m3` 保持 `✅ 已验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

经用户确认按推荐方案实施 Issue #5（Issue #6 暂不改动），落地以下变更并完成全量验证：

- **诊断日志导出最新在前 & 复制/导出条数拆分**：
  - `src/services/logger.ts`：新增 `DIAGNOSTIC_LOG_COPY_LIMIT = 150`；`buildDiagnosticLogText` 取消 `.reverse()` 改为最新在前（头部显式输出 `order: newest-first（最新在前）` 与导出上限），同时支持对象选项与旧版数字 `limit` 双签名兼容；
  - `app/settings/data.tsx`：「复制最近 150 条诊断日志」仅复制最近 150 条防粘贴截断，「导出日志文件（全量 800 条）」保留完整 800 条，均透传当前 `exactAlarmPermission`。
- **发版版本号注入与展示**：
  - 新增 `src/services/appVersion.ts` 导出 `getAppReleaseVersion()`（优先 `EXPO_PUBLIC_APP_RELEASE`，回退 `Constants.expoConfig?.version ?? '1.0.0'`）；
  - `src/services/logger.ts` 环境头与 `logColdStart` 统一写入真实发版版本号及 `exactAlarmPermission`；
  - `app/(tabs)/more.tsx` 底部新增 `版本 <releaseVersion>` 展示；
  - `.github/workflows/release-apk.yml`：在 `build-android-release` 的 `expo prebuild` 前新增 `Resolve release version` 步骤，通过 `env` 安全解析 `label` / `app_version`，临时同步 CI 工作区 `app.json` 的 `expo.version` 并向 `prebuild` 与 Gradle 构建注入 `EXPO_PUBLIC_APP_RELEASE`（不污染源码，保留既有动态双架构矩阵）。
- **精确闹钟权限与超期延迟埋点 + 同值跳过冗余重调度**：
  - `src/services/restTimer.ts`：`rest_permission_check` 补带 `exactAlarmPermission`；`cancelRestNotifications` / `cancelRestNotification` 兼容新增 `{ restEndTimestampMs?: number | null }`，在 `rest_cancel` 写入 `targetRestEndTimestampMs`、`wasOverdue` 与 `overdueSeconds`（进程内亦跟踪最近一次调度到期时间并兜底读取系统触发器时间）；
  - `src/store/slices/restTimerSlice.ts` & `src/store/workoutStore.ts`：`bootstrap()` 冷启动埋点传入 `exactAlarmPermission`；各取消路径（尤其前台自然归零 `tickRestTimer`）透传 `restEndTimestampMs`；`setRestDuration` 在目标 `restEndTimestampMs` 未变化时仅同步 `remainingRestSeconds`，短路跳过冗余的 `setRestTimerState` 与闹钟 `cancel + schedule`。

### 证据指针

- 代码提交：`785a65d`（基于 `6be521c`，含 `CHANGELOG.md` 的 `v0.3.15-m3` 版本说明）
- 发版标签：`v0.3.15-m3`（指向本账本收尾提交，触发 `.github/workflows/release-apk.yml` 并行产出 `arm64-v8a` + `x86_64` 双架构 APK）
- 修改文件（9 个）：`.github/workflows/release-apk.yml`、`app/(tabs)/more.tsx`、`app/settings/data.tsx`、`src/services/logger.ts`、`src/services/restTimer.ts`、`src/store/slices/restTimerSlice.ts`、`src/store/workoutStore.ts`、`CHANGELOG.md`、`docs/PROGRESS.md`
- 新增文件（2 个）：`src/services/appVersion.ts`、`src/__tests__/issue5.diagnostics-and-rest-telemetry.test.ts`
- 类型检查：`npm run typecheck` → 退出码 `0`
- 全量单测：`npm test` → 退出码 `0`，**35 套件 / 309 用例全通过**（`10.029s`）
- 术语合规扫描：全部新增与修改文件检出 `GLOSSARY.md` 禁用词 `0` 处
- 远端 Issue 状态：Issue #2 / #3 / #4 已关闭（`CLOSED`）；Issue #5（待云端出包实测验收，保持 `OPEN`）；Issue #6（保持 `OPEN` 观察）
- 未验证项：
  1. CI `.github/workflows/release-apk.yml` 新版 `Resolve release version` 步骤云端实跑与产出 APK 的系统 `versionName` / App 内版本展示校验；
  2. 真机验证「复制最近 150 条」粘贴完整性、导出 `.log` 倒序格式与精确闹钟 / 超期取消日志字段。

### 交接说明

- 本次补齐 `CHANGELOG.md`、提交、打标 `v0.3.15-m3` 与推送均已获用户明确指令授权；Issue #6 按确认保持 `OPEN` 观察。

## 流水 39 — 2026-12-29 同步至 v0.3.15-m3 并完成全仓深度体检与通俗化改进方案归档（待选批执行）

**类型**：只读审计与文档交接（不改变业务代码与既定状态；`v0.3.15-m3` / Issue #5 保持 `🔶 待验收`，`v0.3.14-m3` 与 M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **同步本地仓库至最新远端主干**：执行 `git fetch origin --tags` 并将本地误基于滞后基线 `aaa512b` 修改的 `docs/PROGRESS.md` 还原后快进拉取至 `origin/main`（`20be3f3` / `v0.3.15-m3`，含 `v0.3.14-m3` 的 Issue #2 / #3 / #4 与 `v0.3.15-m3` 的 Issue #5 全部改动）。
- **基于 `v0.3.15-m3` 重新全仓核对并更新体检报告**：
  - 复核原 16 项排查结论并同步审查 `v0.3.14-m3` / `v0.3.15-m3` 增量改动：确认原 `P0-5` 的 `${{ inputs.label }}` 命令插值风险已在 `v0.3.15-m3` 中通过环境变量隔离消除（剩余工作流最小权限收窄与白名单正则校验）；其余 15 项（含 `P0-1`~`P0-4`、`P1-1`~`P1-7`、`P2-1`~`P2-4`）均仍存在，且 `P0-2` 单侧次数口径问题同样影响 `v0.3.14-m3` 新增的多训练周类型趋势图。
  - 刷新 `docs/AUDIT-2026-12-29.md` 全部基线、测试数据、准确文件行号与新增增量注记，工作区未改动任何业务代码。

### 证据指针

- 同步基线：`20be3f3`（标签 `v0.3.15-m3`，业务代码基线 `785a65d`）
- 体检报告归档：`docs/AUDIT-2026-12-29.md`（按「人话速查总表 → P0/P1/P2 逐项说明 → 增量附注 → 3 批推荐组合」组织，含 16 项精确行号与方案）
- 基线只读验证（2026-12-29 在 `20be3f3` 上执行）：
  - 类型检查：`npm run typecheck`（`tsc --noEmit`）→ 退出码 `0`
  - 串行全量测试：`npm test -- --runInBand --no-cache` → 退出码 `0`（**35 套件 / 309 用例全通过**，`19.575s`）
  - Lint 检查：只读核对 `package.json` 与仓库根目录无 `eslint` 依赖及配置文件（未运行 `expo lint` 以免自动改写 `package.json`）
  - 术语合规：扫描 `app/` 与 `src/`（排除 `__tests__`）未检出 `GLOSSARY.md` `_Avoid_` 禁用词违规
- 未验证 / 待拍板项：
  1. 16 项改进条目（含 `P0-5` 剩余收窄与校验）尚未修改业务代码，待用户拍板选批后按「先补复现单测再修复」实施；
  2. 待拍板小决定：`P1-7` 是否安装 `eslint` + `eslint-config-expo` 至 `devDependencies`；`P1-3` 训练进行中导入全量备份是否弹窗拦截；`P2-4` 是否在动作库页面补齐「改名 / 归档」入口。

### 交接说明

- 按 `AGENTS.md` 附加纪律，本会话未自行执行 `git commit` / `git push`，留待外层提交（收尾提交建议：`docs(ledger): 流水 39 — 同步至 v0.3.15-m3 并完成全仓深度体检归档`）。

## 流水 40 — 2026-12-29 完成全仓体检第一批修复（P0-1 ~ P0-5）与回归测试

**类型**：实现方收尾（第一批 `P0-1` ~ `P0-5` → `🔶 待验收`；`v0.3.15-m3` / Issue #5 保持 `🔶 待验收`，`v0.3.14-m3` 与 M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

按 `docs/AUDIT-2026-12-29.md` 推荐方案实施第一批 `P0-1` ~ `P0-5` 修复并补齐回归单测（零 UI 布局改动、严格遵守 ADR 0001 与 `GLOSSARY.md`）：

- **`P0-1`（首页切换第 N 周后直接开练对齐）**：`src/store/slices/cycleAndPlanSlice.ts:150-165` 的 `setCycleStepIndex` 同步写入 `confirmedWeekKey: getIsoWeekKey(toLocalDate())`，使首次开启或跨自然周点选第 N 周后立即确认并按该周类型开练（保留 `setCycleSequence` 兼容断言）。
- **`P0-2`（单侧动作次数读写一致性与单侧计时清理）**：
  - 写侧：`src/db/repositories/sessionRepo.ts` `buildPrefilledSet` 在 `trackingType === 'duration'` 时强制 `repsLeft: null, repsRight: null`（消除「侧平板支撑」预填虚假次数）；`src/store/workoutStore.ts` 的 `updateSetFields` 与 `completeSet` 在写入单侧 `repsLeft`/`repsRight` 时同步维护派生 `reps`（不改写 `targetReps`，不修改 `computeFollowForwardUpdates` 纯函数返回结构）；
  - 读侧自愈老数据：`src/domain/stats.ts` `getSetWorkingReps` 与 `src/db/repositories/statsRepo.ts` `WORKING_REPS_SQL` 改为单侧优先取左右次数较大值、`aggregateChartDay` 对计时动作恒设 `totalReps = 0`（同步修复旧单线与 `v0.3.14-m3` 多周类型趋势图）；`src/domain/plan.ts` `formatLastPerformance` 与 `src/db/repositories/inheritanceRepo.ts` `queryOtherWeekTypeHint` 同步优先读取单侧 `repsLeft`/`repsRight`。
- **`P0-3`（8 处本地写库统一串行队列）**：未传入外部 `db` 时，将 `templateShareRepo.ts`（`importPlanTemplate`）、`backupRepo.ts`（`clearAllDataForRestoreTest`）、`cycleRepo.ts`（`setActiveTrainingPhaseKind`）、`settingsRepo.ts`（`saveCustomCyclePreset` / `deleteCustomCyclePreset`）纳入 `withTransactionAsync`，将 `exerciseRepo.ts`（`createExercise` / `updateExercise` / `softDeleteExercise`）、`planRepo.ts`（`updatePlan`）、`sessionRepo.ts`（`createSession`）、`src/services/logger.ts`（`clearDiagnosticLogs`）纳入 `runSerializedDbWrite`。
- **`P0-4`（`completeSet` 异步返回后复检当前会话）**：`src/store/workoutStore.ts` `completeSet` 在 `await updateSetsBatch` 返回后及 `await setRestTimerState` / `logDiagnostic` 返回后复检 `get().activeSession?.id !== session.id`，若训练已结束或切换立即清理残留倒计时并中止调度与续组，防止幽灵倒计时或抛错。
- **`P0-5`（CI 工作流权限收窄与 `INPUT_LABEL` 格式校验）**：`.github/workflows/release-apk.yml` 顶层 `permissions` 缩窄为 `contents: read`，仅在 `publish-release` job 声明 `permissions: contents: write`，并在 `Resolve release version` 中增加 `^[A-Za-z0-9._-]+$` 字符白名单校验。

### 证据指针

- 业务修改文件（15 个）：`src/store/slices/cycleAndPlanSlice.ts`、`src/store/workoutStore.ts`、`src/db/repositories/sessionRepo.ts`、`src/db/repositories/statsRepo.ts`、`src/db/repositories/inheritanceRepo.ts`、`src/db/repositories/templateShareRepo.ts`、`src/db/repositories/backupRepo.ts`、`src/db/repositories/exerciseRepo.ts`、`src/db/repositories/planRepo.ts`、`src/db/repositories/cycleRepo.ts`、`src/db/repositories/settingsRepo.ts`、`src/domain/stats.ts`、`src/domain/plan.ts`、`src/services/logger.ts`、`.github/workflows/release-apk.yml`
- 新增 / 更新测试文件（3 个）：`src/__tests__/audit.batch1-p0.test.ts`（新增 P0-1 / P0-2 回归 5 条）、`src/__tests__/batch1.stability-and-semantics.test.ts`（新增 P0-3 并发冲突回归 1 条）、`src/__tests__/restTimer.store-regression.test.ts`（新增 P0-4 并发 finish/discard 回归 2 条）
- 类型检查：`npm run typecheck` → 退出码 `0`
- 专项回归测试：`npx jest src/__tests__/audit.batch1-p0.test.ts src/__tests__/batch1.stability-and-semantics.test.ts src/__tests__/restTimer.store-regression.test.ts src/__tests__/batch2.scalability-and-parity.test.ts src/__tests__/m4.optimizations.test.ts --runInBand --no-cache` → 退出码 `0`（**5 套件 / 37 用例全通过**，`8.152s`）
- 全量串行单测：`npm test -- --runInBand --no-cache` → 退出码 `0`（**36 套件 / 317 用例全通过**，`26.311s`）
- 术语合规扫描：扫描 `app/` 与 `src/`（排除 `__tests__`）未检出 `GLOSSARY.md` `_Avoid_` 禁用词违规
- 更新文档：`docs/AUDIT-2026-12-29.md`、`docs/PROGRESS.md`
- 未验证项：
  1. `.github/workflows/release-apk.yml` 权限收窄与 `INPUT_LABEL` 校验需下次云端触发时验证；
  2. 第二批（`P1-1` / `P1-2` / `P1-4` / `P1-5` / `P1-6`）与第三批（`P1-7` / `P2-1`~`P2-4` / `P1-3`）尚待确认与实施。

### 交接说明

- 按 `AGENTS.md` 附加纪律，本会话未自行执行 `git commit` / `git push`，留待外层统一提交（收尾提交建议：`docs(ledger): 流水 41 — 完成全仓体检第二批与第三批修复与账本刷新`）。

## 流水 41 — 2026-12-29 完成全仓体检第二批与第三批修复（P1-1~P1-7、P2-1~P2-4）与 ESLint 接入

**类型**：实现方收尾（第二批 & 第三批 → `🔶 待验收`；`v0.3.15-m3` / Issue #5 保持 `🔶 待验收`，`v0.3.14-m3` 与 M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

经用户同意按推荐方案推进，完成 [docs/AUDIT-2026-12-29.md](./AUDIT-2026-12-29.md) 第二批与第三批全部修复、`ESLint` 接入 CI 及回归验证（零 `git commit` / `git push`）：

- **`P1-1`（`SetRow` 自重/负重状态同步）**：`src/ui/SetRow.tsx` 通过 `prevWeightKgRef` 监听外部 `set.weightKg` 变更（`> 0` 切负重，折叠态或 `null -> 0` 切自重，保留展开态手清为 `0` 不跳走）。
- **`P1-2`（模板导入静默重载）**：`src/ui/plans/ImportTemplateSheet.tsx` 改用 `reloadFromDatabase()`，不再重置 `initialized: false` 或写假冷启动日志。
- **`P1-3`（进行中训练拦截全量导入）**：`app/settings/data.tsx` 在 `handlePickImport` 与 `handleConfirmImport` 入口检测到 `activeSession != null` 时弹窗拦截，提示先完成或放弃当前训练。
- **`P1-4`（计划详情页等待落盘 & 去重查库）**：`app/plans/[id].tsx` 增加 `flushPendingTargetSaves()` 在开练/分享/保存/返回前等待在途 `targetSaveChainsRef` 完成，并用 `focusMountedRef` 跳过首进 `useFocusEffect` 重复刷新。
- **`P1-5`（计划列表 O(1) 批量摘要 & 日历标题去重 SQL）**：`src/db/repositories/planRepo.ts` 新增 `listPlanExerciseSummaries` 并在 `app/plans/index.tsx` 替换逐计划 `loadPlanDetail`；`src/db/repositories/statsRepo.ts` `getMonthlyCalendar` 标题改为按 `month_sessions` 子查询去重 `GROUP_CONCAT`。
- **`P1-6`（深链兜底、过渡态防闪与跨零点刷新）**：`app/workout/exercise/[sessionExerciseId].tsx`、`app/plans/[id].tsx`、`app/stats/day/[date].tsx`、`app/stats/exercise/[id].tsx` 统一兜底回到 `/(tabs)/...` 或对应会话；`app/workout/[id].tsx` 新增 `leavingActiveSession` 阻止离开瞬间翻转 `historyMode` 误查 `getSessionReview`；`app/stats/index.tsx` `todayDate` 改为状态并在 `useFocusEffect` 与 `goToday` 中感知跨零点刷新。
- **`P1-7`（ESLint 接入 CI & 性能测试稳定化）**：`package.json` `devDependencies` 安装 `eslint` + `eslint-config-expo` 并新增 `test:perf` 串行基准脚本；新增 `eslint.config.js`（保留 `rules-of-hooks` / `exhaustive-deps` / 未使用变量与类型护栏，关闭未启用的 React Compiler 5 条规则与 `import/namespace` 误报，测试目录放宽 `require`/mock 顺序），清零全仓 25+ 处真实警告并接入 `.github/workflows/release-apk.yml` `verify`；`src/__tests__/backup.test.ts` 串行 `SNAPSET_STRICT_PERF=1` 保留 `5s` 严限、并发放宽至 `15s`。
- **`P2-1` / `P2-2` / `P2-3` / `P2-4`（体验打磨、死代码清理与文档同步）**：
  - `src/ui/format.ts`、`app/stats/index.tsx`、`app/stats/exercise/[id].tsx` 对 `weightKg === 0` 统一展示「自重」；
  - 清理 `SummaryStat` 与废弃抽屉样式、`Stepper` / `normalizeStepperDraft`、`BoltIcon`、`formatRestClock`、`typography` 与冗余 `!set.isCompleted`，将 `pickCurrentWorkingWeightKg` 收拢至 `src/domain/plan.ts`、`formatExercisePreview` 收拢至 `src/ui/format.ts`；
  - `app/exercises.tsx` 内置数量改为动态计算；新增 `src/services/exportCache.ts` 在备份/诊断日志/模板导出前清理同类旧缓存（保留 `snapset-pre-import-backup.json`）；
  - 同步 `README.md`、`AGENTS.md`（更新至 4 份 ADR 与流水 41）及 `app/_layout.tsx` 注释（`P2-4` 动作库改名/归档按钮暂保留未改，待确认）。

### 证据指针

- 新增文件（4 个）：`eslint.config.js`、`src/services/exportCache.ts`、`src/__tests__/audit.batch2-p1.test.tsx`、`src/__tests__/audit.batch3-p2.test.tsx`
- 修改文件（主要）：`package.json`、`package-lock.json`、`.github/workflows/release-apk.yml`、`README.md`、`AGENTS.md`、`app/_layout.tsx`、`app/(tabs)/index.tsx`、`app/exercises.tsx`、`app/plans/index.tsx`、`app/plans/[id].tsx`、`app/settings/data.tsx`、`app/stats/index.tsx`、`app/stats/day/[date].tsx`、`app/stats/exercise/[id].tsx`、`app/workout/[id].tsx`、`app/workout/exercise/[sessionExerciseId].tsx`、`src/db/repositories/{planRepo,sessionRepo,statsRepo}.ts`、`src/domain/{plan,workout}.ts`、`src/ui/{BodyMuscleMap,ExerciseSummaryCard,Icons,SetRow,components,format,theme}.ts(x)`、`src/ui/plans/ImportTemplateSheet.tsx`、及 `src/__tests__/{backup,batch2.scalability-and-parity,m2.perf,m2.plan-matrix,m3.fixes,m4.optimizations,restNotificationRouting,templateShare,ui.numberField,ui.setRow,ui.workoutZeroSetDiscard}.test.ts(x)` + `helpers/nodeSqliteAdapter.ts`
- 更新文档：`docs/AUDIT-2026-12-29.md`、`docs/PROGRESS.md`
- `npm run lint` → 退出码 `0`（**0 errors / 0 warnings**）
- `npm run typecheck` → 退出码 `0`
- `npm run test:perf` → 退出码 `0`（**2 套件 / 9 用例全通过**，`4.28s`）
- 并发全量测试：连续 3 次 `npm test` → 全部退出码 `0`
- 串行全量测试：`npm test -- --runInBand --no-cache` → 退出码 `0`（**38 套件 / 326 用例全通过**，`23.839s`）
- 术语合规扫描：扫描 `app/` 与 `src/`（排除 `__tests__`）及更新文档无 `GLOSSARY.md` `_Avoid_` 禁用词违规
- 未验证项：
  1. CI `.github/workflows/release-apk.yml` 新增 `Lint` 步骤需下次云端触发时验证；
  2. 第二、三批 UI 改动与缓存清理需在真机或模拟器实测确认；
  3. `P2-4` 动作库页面是否补齐「改名 / 归档」入口待用户另行拍板。

### 交接说明

- 按 `AGENTS.md` 附加纪律，本会话未自行执行 `git commit` / `git push`，留待外层统一提交（收尾提交建议：`docs(ledger): 流水 41 — 完成全仓体检第二批与第三批修复与账本刷新`）。

## 流水 42 — 2026-12-29 云端双架构建包、MuMu 全链路自测与纯自重趋势点修复复测

**类型**：实现与模拟器自测收尾（保持 `🔶 待验收`，待实体真机验收；`v0.3.14-m3` 与 M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

经用户明确授权提交推送、触发云端建包并按 Herdr 规则在本机 MuMu（Android 15，`x86_64`）完成全链路自测、问题修复与二次出包复测：

1. **首批体检改动提交推送与云端 `x86_64` 建包**：
   - 将流水 39~41 的 60 处本机改动提交并推送至 `origin/main`（`cb16346`），触发 GitHub Actions `workflow_dispatch`（`arch=x86_64`，Run `52445400712`），`verify`（含新接入的 `npm run lint` / `typecheck` / 单测）与 `Build x86_64 Release APK` 全绿通过。
2. **MuMu Android 15（`x86_64`）三段全链路自测**：
   - **基线与 Issue #5**：`install -r` 覆盖安装成功（`versionName=0.0.0-cb16346`）；3 次冷启动 `696ms (dbOpenMs=67)` → `418ms (20ms)` → `310ms (14ms)`；四 Tab 切换与「我的」页版本号 `main-cb16346` 正常；诊断日志复制（150 条）与全量导出（800 条上限）均含 `order: newest-first（最新在前）`、`exactAlarmPermission: "granted"`；`rest_cancel` 覆盖 `wasOverdue: false (0s)` 与 `wasOverdue: true (1s)` 且含 `targetRestEndTimestampMs`。
   - **核心记组与体检修复**：热身组 `W` 隔离、单侧「单臂哑铃划船」左右次数与折叠组继承（`P1-1`）、倒计时强杀重启恢复（`01:59` → `01:24`）、`P0-4` 结束训练立即取消倒计时且 `dumpsys alarm` 无残留闹钟、`P1-4` 计划详情改目标组数（`3 → 5`）不退出直接开练立即生效、`P1-3` 进行中训练拦截 JSON 导入、`P1-6` 0 组放弃返回带底栏首页不闪错误页、`P2-3` 连续导出备份/日志仅留最新时间戳文件且不跨前缀误删，三段全量 `logcat` 零 `FATAL EXCEPTION` / `SQLiteException` / `ReactNativeJS Error`。
   - **自测捕获 1 处小瑕疵**：纯自重动作（「俯卧撑」`0 kg`）在动作曲线页中，顶部「最大重量 PR：自重」与芯片「12次 自重」正常，但下方「重量趋势 · 选中数据点」指标值仍显示 `重量 0 kg`。
3. **修复纯自重趋势点口径、双架构云端建包与 MuMu 复测**：
   - 修改 `app/stats/exercise/[id].tsx:100-106`：`formatMetricValue` 对 `key === 'weight'` 复用 `formatWeightOrBodyweight(value)`，使趋势图数据点与选中数据点统一显示 `重量 自重`；在 `src/__tests__/audit.batch3-p2.test.tsx:210-214` 补充回归断言（`getByText('重量 自重')`、`queryByText('重量 0 kg') === null`）。
   - 本地全量校验通过后提交并推送 `98488bd`，触发 GitHub Actions 双架构并行建包（`arch=both`，Run `52460831218`），`arm64-v8a`（`8m57s`）与 `x86_64`（`8m29s`）均成功产出。
   - 下载 `snapset-main-98488bd-x86_64.apk`（SHA256 校验通过）覆盖安装到 MuMu，实测 `versionName=0.0.0-98488bd`、冷启动 `519ms (dbOpenMs=19)`、「我的」显示 `版本 main-98488bd`、「俯卧撑」曲线页选中数据点已显示 `重量 自重` 且无 `重量 0 kg`，`logcat` 零崩溃。

### 证据指针

- 首批提交与 `x86_64` 云端构建：`cb16346`；GitHub Actions Run `52445400712`（`snapset-main-cb16346-x86_64.apk`，`35,688,435` B，SHA256 `70809b68fe7691175cf315131b737b254cc3c3bc5854cb220d62dd4be4d35536`）
- 修复提交与双架构云端构建：`98488bd`（`app/stats/exercise/[id].tsx:100-106`、`src/__tests__/audit.batch3-p2.test.tsx:210-214`）；GitHub Actions Run `52460831218`（`Typecheck & Unit Tests` `1m3s`、`Build arm64-v8a Release APK` `8m57s`、`Build x86_64 Release APK` `8m29s`；`snapset-main-98488bd-x86_64.apk`，`35,688,487` B，SHA256 `8faf1a44268a112a262c42b9af7619b672e74556a4ab0cb0527af4f4ed8dcd5b`）
- 本地回归验证：`npm run lint` 退出码 `0`（0 errors / 0 warnings）；`npm run typecheck` 退出码 `0`；`npm test -- --runInBand --no-cache` 退出码 `0`（**38 套件 / 326 用例全通过**，`23.635s`）
- 模拟器实测环境：MuMu Player VM 0（Android `15.0` / SDK `35`，ABI `x86_64`，`127.0.0.1:16384`）；全量截图与日志验证留存于本机临时目录 `$env:TEMP\herdr-tmp\mumu-test\`（不入库）
- 未验证项：
  1. 实体 Android 真机（`arm64-v8a`）物理手感、国内厂商后台保活/精确闹钟实测与关闭 Issue #5 尚待用户真机验收；
  2. `P2-4` 动作库页面是否补齐「改名 / 归档」入口待用户另行决定。

## 流水 43 — 2026-12-29 建档 Issue #7 并归档四泳道并行实施蓝图

**类型**：文档与规划（不改变功能与代码基线状态；保持 `🔶 待验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

1. **建档 GitHub Issue #7**：创建 [Issue #7](https://github.com/VGreenHand/snapset/issues/7)（`完善软件正式名称与应用图标（桌面图标、Adaptive Icon 与启动/通知图标）`），记录当前 `app.json` 占位名 `Workout Logger` 与缺失图标资源的现状及保持 `com.snapset.workoutlogger` 不变以确保覆盖升级不丢数据的要求。
2. **三路并行只读调研与四泳道蓝图归档**：按 Herdr 规则并发运行 3 个只读 `dsh` 调研任务，基于 `fe2d5ec` 实际源码精确核对 M3 备份/模板 Schema、`workoutStore` 挂钩、`exerciseRepo` 与 `app.json` / CI prebuild 约束，产出并归档 [docs/PARALLEL-BLUEPRINT-2026-12-29.md](./PARALLEL-BLUEPRINT-2026-12-29.md)（零代码修改）：
   - **泳道 A**：M4 Go 服务端（`server/**`）REST API 契约、SQLite WAL 4 表最小设计与留底 5 份 / 7 天短码过期规则；
   - **泳道 B**：M4 客户端服务层（`expo-secure-store`、HTTPS-only、单飞锁、`409` LWW 合并重推、`finishWorkout` + 未活跃自动结单 + `AppState` 三处静默触发点）与薄 UI 接入点；
   - **泳道 C**：Issue #7 图像资产尺寸/安全区规格表、全仓硬编码名称替换清单与覆盖升级红线；
   - **泳道 D**：`P2-4` 动作库改名 / 归档 / 恢复 Store 增量与防呆边界。

### 证据指针

- 远端 Issue：`https://github.com/VGreenHand/snapset/issues/7`
- 规划文档：`docs/PARALLEL-BLUEPRINT-2026-12-29.md`（含第 6 节 5 项开工前待拍板清单）
- 代码基线未变：仍为 `98488bd`（Run `52460831218`）

## 流水 44 — 2026-12-30 完成 Issue #5 真机验收并关闭远端 Issue

**类型**：验收方通过（Issue #5 与全仓体检三批修复基线 `main-98488bd` → `✅ 已验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **Android 16 实体真机实测与日志核验通过**：
  - 用户在 Android 16（API 36，`320×707dp`，`fontScale=1.3`）真机覆盖安装 GitHub Actions Run `52460831218` 产出的 `arm64-v8a` APK（`main-98488bd`），完成完整训练并导出诊断日志（800/800 条）。
  - 逐项核对 **Issue #5** 验收点全部实证生效：
    1. **诊断日志倒序与条数上限**：文件头输出 `order: newest-first（最新在前）`、`条数: 800/800（导出上限 800）`，最新记录位于顶部；
    2. **发版版本号注入**：环境头与 `app_cold_start` 均正确写入 `"appVersion":"main-98488bd"`（升级前同机日志仍为 `"1.0.0"`）；
    3. **精确闹钟与超期取消埋点**：环境头、`app_cold_start`、`rest_permission_check` 均输出 `"exactAlarmPermission":"granted"`，`rest_cancel` 完整记录 `targetRestEndTimestampMs`、`wasOverdue`、`overdueSeconds`；
    4. **运行健康度**：全量 800 条日志 `0 warn / 0 error`，冷启动 `dbOpenMs: 34ms / coldStartMs: 94ms`，覆盖安装后进行中训练无缝接续，全程 `rest_foreground_resync` 偏差 `deviationSeconds: 0`，用户确认休息提醒均准时触发且版本展示与复制 150 条日志体验正常。
- **关闭远端 Issue #5**：经用户确认，已通过 `gh issue close 5 --reason completed` 正式关闭远端 [Issue #5](https://github.com/VGreenHand/snapset/issues/5)。
- **备注（非阻塞观察）**：`src/services/restTimer.ts:387-418` 中 `cancelRestNotificationsUnlocked` 会把内存缓存的 `scheduledNotificationId` 无条件计入 `cancelledCount += 1`，因此通知准时响过后用户延迟切回 App 也会记录 `cancelledCount: 1, wasOverdue: true`；属埋点粒度现象，不影响功能，后续顺手拆分 `stillPendingInOs` 即可。

### 证据指针

- 验收基线：代码 `98488bd`（Run `52460831218`），真机环境 Android 16（API 36，`320×707dp`，`fontScale=1.3`）
- 远端 Issue 状态：Issue #5 已关闭（`CLOSED`，`https://github.com/VGreenHand/snapset/issues/5`）；剩余 Open Issues 为 Issue #6（观察中）与 Issue #7（纳入四泳道蓝图待拍板）
- 修改文件：`docs/PROGRESS.md`（仅账本收尾，零业务代码改动）

### 交接说明

- 按 `AGENTS.md` 纪律，本次未自行执行 `git commit` / `git push`，留待外层统一提交 `docs(ledger): 流水 44 — 完成 Issue #5 真机验收并关闭远端 Issue`。

## 流水 45 — 2026-12-30 关闭 Issue #6、搁置 Issue #7 并实现 Issue #8（往日参考偏移修复）

**类型**：实现方收尾（Issue #8 → `🔶 待验收`；Issue #6 → 关闭 `not planned`；Issue #7 → 归入 M4 大型任务分支暂缓；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **Issue 处置决策落地**：
  - **Issue #6**：经用户拍板保持首页切换训练计划的极简交互，已通过 `gh issue close 6 --reason "not planned"` 关闭远端 [Issue #6](https://github.com/VGreenHand/snapset/issues/6)。
  - **Issue #7**：按用户决策归入 M4 大型任务分支暂缓，保持 `OPEN` 后续一并处理。
- **实现 Issue #8（往日参考偏移：尾组力竭未达标导致下次参考偏低）**：
  - 只读核查 `app/workout/exercise/[sessionExerciseId].tsx`、`src/db/repositories/sessionRepo.ts`、`src/store/workoutStore.ts`，确认开练/加组默认次数与同次数重量继承（`queryInheritedWeight`）均不被尾组力竭污染，偏移源集中在 `queryOtherWeekTypeHint` 与 `formatLastPerformance`。
  - `src/db/repositories/inheritanceRepo.ts`（L59-66、L184-254、L263-340）：重写 `queryOtherWeekTypeHint` 为两步查询——先定位其他周类型最近一场包含该动作的已完成训练日志，再通过 `pickRepresentativeSet` 从该场全部已完成正式组中选取代表组（`duration` 取最长时长；`weight_reps` / `assist_reps` 优先取达到 `targetReps ?? session_target_reps` 的达标组，再按强度与最高有效次数择优），避免尾组力竭拉偏灰字提示；返回文案格式与 ADR 0001 约束保持不变。
  - `src/domain/plan.ts`（L380-458）：升级 `formatLastPerformance`，在纯自重（`weightKg = 0`）与无重量记录各组次数不一致时补出最高次数（`上次：N组 · 自重（最高 X次）` / `上次：N组（最高 X次）`，含单侧 `(每侧)` 后缀）。
  - 单元测试：新增 `src/__tests__/issue8.reference-bias.test.ts`（11 条用例，覆盖 `queryOtherWeekTypeHint` 负重/自重/单侧/计时/助力/全未达标/多场不跨场回溯，及 `formatLastPerformance` 自重/无重量/负重场景），并同步更新 `src/__tests__/m2.final-polish.test.ts` 与 `src/__tests__/m2.inheritance-progression.test.ts` 中 2 处旧文案断言。

### 证据指针

- 远端 Issue 状态：Issue #6 已关闭（`CLOSED / NOT_PLANNED`，`https://github.com/VGreenHand/snapset/issues/6`）；Issue #8 保持 `OPEN` 待真机验收（`https://github.com/VGreenHand/snapset/issues/8`）；Issue #7 保持 `OPEN` 随 M4 推进（`https://github.com/VGreenHand/snapset/issues/7`）
- 修改 / 新增文件（6 个）：`src/db/repositories/inheritanceRepo.ts`、`src/domain/plan.ts`、`src/__tests__/issue8.reference-bias.test.ts`、`src/__tests__/m2.final-polish.test.ts`、`src/__tests__/m2.inheritance-progression.test.ts`、`docs/PROGRESS.md`
- 静态检查与全量回归：
  - `npm run lint` → 退出码 `0`
  - `npm run typecheck` → 退出码 `0`
  - `npm test -- --runInBand --no-cache` → 退出码 `0`，**39 套件 / 337 用例**全通过（`24.951s`）
  - 术语合规扫描：`GLOSSARY.md` 禁用词 `0` 处
- 未验证项：
  1. 云端出包与真机实测 Issue #8 场景（确认尾组力竭后「其他周类型最近」与自重「上次：…」展示符合预期后关闭 Issue #8）。

### 交接说明

- 按 `AGENTS.md` 纪律，本次未自行执行 `git commit` / `git push`，留待外层统一提交业务改动与 `docs(ledger): 流水 45 — 关闭 Issue #6、搁置 Issue #7 并实现 Issue #8（往日参考偏移修复）`。

## 流水 46 — 2026-12-30 修复云端发版缺失版本说明、补齐历史 Release 与精简知识库 Hook

**类型**：CI / 文档与流程（不改变业务功能状态；Issue #8 保持 `🔶 待验收`，M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

- **定位并修复云端建包发布缺失版本说明**：
  - 根因：`publish-release` 任务未 `checkout` 读取 `CHANGELOG.md`，且 `softprops/action-gh-release@v2` 的 `generate_release_notes: true` 仅汇总已合并 PR，对本仓库直推 `main` 打 tag 模式几乎不生成变更条目（只剩 `Full Changelog` 链接）。
  - 改造 `.github/workflows/release-apk.yml`（L173-L251）：增加 `actions/checkout@v4`（`fetch-depth: 0`），按 `github.ref_name` 自动从 `CHANGELOG.md` 截取对应 `## <tag>` 章节正文拼至 `release-body.md` 顶部（`## 更新内容`），缺失章节时自动降级输出上一个 `v*` tag 至当前 tag 的 `git log --no-merges` 摘要兜底，其后保留 `## 构建产物与校验`（双架构 SHA256 与签名说明）。
- **补齐历史 GitHub Release 说明**：
  - 通过 `gh release edit --notes-file` 将 `CHANGELOG.md` 对应中文更新说明补回 `v0.3.11-m3` ~ `v0.3.15-m3` 共 5 个已发布 Release（保留原有 APK 附件、SHA256 校验与 `Full Changelog` 链接不变），并抽查核验 `v0.3.15-m3` 正文排版与 UTF-8 编码无误。
- **沉淀知识库经验与精简 Hook 注入**：
  - 将本次云端发布版本说明排障与自动提取方案合并入 Obsidian 经验卡 `Expo云端CI双架构建包避坑.md` 及症状索引 `INDEX.md`（`my-doc` commit `9267c61`），并同步本机所有 Agent。
  - 按用户反馈精简 `kb-hook.ps1` 的 `SessionStart` / `PreInvocation` 注入格式（截断症状预览、限制条数上限、压缩尾部文案，`my-doc` commit `92359af`）。

### 证据指针

- CI 改动提交：`dfe411f`（`.github/workflows/release-apk.yml`，已推送至 `origin/main`）
- Issue #8 业务代码与单测提交：`4e932af`（随本轮统一提交并推送至 `origin/main`）
- 历史 Release 补齐验证：`v0.3.11-m3` ~ `v0.3.15-m3` 均已更新，`gh release view v0.3.15-m3` 抽查正文完整
- 提取脚本本地验证：实测 `v0.3.11-m3` ~ `v0.3.15-m3` 全部命中对应章节，缺失 tag 兜底分支正确输出提交摘要
- 知识库同步：`my-doc` commit `9267c61`、`92359af` 及项目卡 `10-Projects/SnapSet.md` 已同步推送至远端
- 未验证项：下次真实打 tag 触发 `publish-release` 的云端实跑待下次发版时自动验证。

## 流水 47 — 2026-12-31 补充 CHANGELOG 并打标发布 v0.3.16-m3 触发云端双架构建包

**类型**：发布与流程（不改变功能状态；Issue #8 保持 `🔶 待验收`，M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

经用户明确要求先发 `v0.3.16-m3` 触发云端出包以供真机测试 Issue #8，完成以下操作：

- 补充 `CHANGELOG.md` 的 `## v0.3.16-m3 — 2026-12-31（流水 47）` 章节，汇总自 `v0.3.15-m3` 以来的 Issue #8 往日参考偏移修复、纯自重展示与全仓体检修复及 CI 升级。
- 提交收尾改动并打标签 `v0.3.16-m3`，推送 `main` 与标签 `v0.3.16-m3` 至 `origin`，触发 `.github/workflows/release-apk.yml` 云端双架构（`arm64-v8a` + `x86_64`）构建与自动提取 `CHANGELOG.md` 生成 GitHub Release 说明。

### 证据指针

- 更新文件：`CHANGELOG.md`、`docs/PROGRESS.md`
- 发布标签：`v0.3.16-m3`（推送触发云端 CI 构建与 Release 发布）
- 未验证项：
  1. `v0.3.16-m3` 云端双架构构建与 Release 自动说明提取结果；
  2. 用户真机安装 `v0.3.16-m3` 完成 Issue #8 三个手动测试场景并反馈验收结论。

## 流水 48 — 2026-12-31 验收关闭 Issue #8、实现 Issue #9 并打标发布 v0.3.17-m3

**类型**：验收与实现方收尾（Issue #8 → `✅ 已验收` 并关闭；Issue #9 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

1. **Issue #8 真机验收通过并关闭**：
   - `v0.3.16-m3` 云端双架构构建（Run `52918019629`）一次通过，自动提取 `CHANGELOG.md` 生成 GitHub Release 更新说明验证正常。
   - 用户安装 `v0.3.16-m3` 真机复测通过（力量周「其他周类型最近」正确展示减载周代表组 `12次 @ 20kg`，自重悬垂举腿「上次：…」按预期展示），已关闭远端 [Issue #8](https://github.com/VGreenHand/snapset/issues/8)。
2. **建档并实现 Issue #9（四项单手记组与历史复盘打磨）**：
   - 经用户拍板（方案 A、方案 2A、方案 A1、轻量编辑、路线 1 一起发版），建档 [Issue #9](https://github.com/VGreenHand/snapset/issues/9) 并按小粒度顺序完成：
   - **同场最大重量继承（方案 A）**：`src/db/repositories/inheritanceRepo.ts` `queryInheritedWeight` 改为两步查询，先定位最近一场包含同目标次数正式组的已完成训练日志，再取该场同目标次数正式组中的 `MAX(weight_kg)` / `MIN(assist_weight_kg)`（保留 `0 kg` 自重有效）。
   - **续组 / 加组继承上一组状态**：`src/store/workoutStore.ts` `addSet` 追加正式组时自动继承同动作最近一组正式组的重量（含 `0 kg` 自重）/ 助力 / 时长，无计划动作同时继承上一组次数（含单侧左右），有计划动作保持 `targetReps` 预设，热身组互不污染。
   - **无计划结单去误弹窗（方案 2A）**：`src/domain/workout.ts` 新增 `countBlockingUncompletedSets` 并接入 `app/workout/[id].tsx`，对 `targetSets == null` 且已完成 ≥ 1 组的动作忽略末尾自动续出的未完成占位组。
   - **往日记录纯 RN 左滑（方案 A1）与轻量编辑**：新增零额外原生依赖的 `src/ui/SwipeableRow.tsx`（关闭态不抢占右滑返回手势）；`app/stats/day/[date].tsx` 接入左滑「编辑 / 删除」（二次确认，进行中场次隐藏删除）；`app/workout/[id].tsx` + `src/ui/WorkoutHistoryReview.tsx` 接入 `?edit=1` 与顶栏「编辑 / 完成」轻量编辑态（改重量/自重/助力/次数/时长/热身、删组、补加一组并实时刷新统计）。
3. **发版 `v0.3.17-m3`**：更新 `CHANGELOG.md`、提交代码与收尾账本、打标签 `v0.3.17-m3` 并推送至 `origin` 触发云端双架构建包。

### 证据指针

- 远端 Issue：Issue #8 已关闭（`CLOSED`，`https://github.com/VGreenHand/snapset/issues/8`）；Issue #9 建档（`OPEN`，`https://github.com/VGreenHand/snapset/issues/9`）
- 修改 / 新增文件（9 个业务与测试文件 + `CHANGELOG.md` + `docs/PROGRESS.md`）：
  - `src/db/repositories/inheritanceRepo.ts`、`src/domain/workout.ts`、`src/store/workoutStore.ts`
  - `src/ui/SwipeableRow.tsx`、`src/ui/WorkoutHistoryReview.tsx`、`app/stats/day/[date].tsx`、`app/workout/[id].tsx`
  - `src/__tests__/issue9.inherit-and-free-workout.test.ts`、`src/__tests__/issue9.history-swipe-edit.test.tsx`
- 静态检查与全量回归：
  - `npm run lint` → 退出码 `0`（0 errors / 0 warnings）
  - `npm run typecheck` → 退出码 `0`
  - `npm test -- --runInBand --no-cache` → 退出码 `0`，**41 套件 / 356 用例**全通过（`26.897s`）
  - 术语合规扫描：`GLOSSARY.md` 禁用词 `0` 处
- 发布标签：`v0.3.17-m3`
- 未验证项：
  1. `v0.3.17-m3` 云端双架构构建结果与 Release 页面校验；
  2. 用户真机安装 `v0.3.17-m3` 验收 Issue #9 四项功能并反馈结论。

## 流水 49 — 2026-12-31 验收关闭 Issue #9、实现 Issue #10 并打标发布 v0.3.18-m3

**类型**：验收与实现方收尾（Issue #9 → `✅ 已验收` 并关闭；Issue #10 → `🔶 待验收`；M3 保持 `✅ 已验收`，M4 保持 `⬜ 未开始`）
**工作线**：单线，分支 `main`

### 记录

1. **Issue #9 真机验收通过并关闭**：
   - 用户安装 `v0.3.17-m3` 完成 4 项核心测试并全部符合预期，已关闭远端 [Issue #9](https://github.com/VGreenHand/snapset/issues/9)。
2. **建档并实现 Issue #10（四项 UI 与历史编辑深度打磨）**：
   - 经用户拍板按短期推荐方案一次性做完（范围 A：训练记组页 + 历史编辑页统一改造），建档 [Issue #10](https://github.com/VGreenHand/snapset/issues/10) 并分批完成：
   - **左滑卡片视觉修复**：`src/ui/SwipeableRow.tsx` 支持 `borderRadius` 裁切且底层操作栏 `opacity` 随 `translateX` 联动（静止时隐藏）；`app/stats/day/[date].tsx` 传入 `radius.xl` 且卡片按压态改用实色 `colors.surfaceMuted` 不再透底。
   - **动作级「负重 / 自重」统一切换 + 紧凑 `kg × 次` 排版**：`app/workout/exercise/[sessionExerciseId].tsx` 与 `src/ui/SetRow.tsx` 接入动作级分段切换与紧凑 `kg × 次` 单行输入（去掉顶部重复标题，未传 `exerciseWeightMode` 时保持向后兼容）。
   - **历史编辑单组手风琴 + 增删单个动作**：`src/db/repositories/sessionRepo.ts` 新增 `addHistorySessionExercise` 与 `softDeleteHistorySessionExercise` 单事务持久化与级联软删；`src/ui/WorkoutHistoryReview.tsx` 与 `app/workout/[id].tsx` 升级为默认折叠、点击单组展开的手风琴编辑，接入动作级负重/自重、紧凑 `kg × 次`、「删除动作」、「+ 添加动作」（复用 `ExercisePickerSheet`）及 0 组空场保护询问。
3. **发版 `v0.3.18-m3`**：更新 `CHANGELOG.md`、提交代码与收尾账本、打标签 `v0.3.18-m3` 并推送至 `origin` 触发云端双架构建包。

### 证据指针

- 远端 Issue：Issue #9 已关闭（`CLOSED`，`https://github.com/VGreenHand/snapset/issues/9`）；Issue #10 建档（`OPEN`，`https://github.com/VGreenHand/snapset/issues/10`）
- 修改 / 新增文件（9 个业务与测试文件 + `CHANGELOG.md` + `docs/PROGRESS.md`）：
  - `src/ui/SwipeableRow.tsx`、`app/stats/day/[date].tsx`、`src/ui/SetRow.tsx`、`app/workout/exercise/[sessionExerciseId].tsx`
  - `src/db/repositories/sessionRepo.ts`、`src/ui/WorkoutHistoryReview.tsx`、`app/workout/[id].tsx`
  - `src/__tests__/issue9.history-swipe-edit.test.tsx`、`src/__tests__/issue10.ui-and-history-edit.test.tsx`
- 静态检查与全量回归：
  - `npm run lint` → 退出码 `0`（0 errors / 0 warnings）
  - `npm run typecheck` → 退出码 `0`
  - `npm test -- --runInBand --no-cache` → 退出码 `0`，**42 套件 / 367 用例**全通过（`23.364s`）
  - 术语合规扫描：`GLOSSARY.md` 禁用词 `0` 处
- 发布标签：`v0.3.18-m3`
- 未验证项：
  1. `v0.3.18-m3` 云端双架构构建结果与 Release 页面校验；
  2. 用户真机安装 `v0.3.18-m3` 验收 Issue #10 四项功能并反馈结论。
