# Workout Logger（极简本地健身记录 App）

<a href="https://github.com/the-shop/mitnc/blob/main/LICENSE"><img alt="license" src="https://img.shields.io/badge/License-MITNC--1.0-red.svg"></a>

一个本地优先、秒开不卡顿的力量 / 自重训练记录 App，供自己和少量健身搭子使用。

本仓库包含 Expo (React Native + TypeScript) 客户端源码（`app/` 路由页面、`src/` 本地 SQLite 数据层与领域逻辑）及架构设计文档。

- 本地安装与校验：`npm ci`（或 `npm install`）、`npm run lint`、`npm run typecheck`、`npm test`、`npm start`

- 领域术语：[GLOSSARY.md](./GLOSSARY.md)
- 架构决策：[docs/adr/](./docs/adr/)
  - [0001 训练计划 × 周类型正交矩阵，重量按同次数继承](./docs/adr/0001-orthogonal-plan-week-type-matrix.md)
  - [0002 Expo + 本地 SQLite 原生 App](./docs/adr/0002-expo-sqlite-local-first-app.md)
  - [0003 本地主库 + 可选后台同步 + 轻量服务器](./docs/adr/0003-local-first-async-sync-and-lightweight-server.md)
  - [0004 M4 降级为整包 JSON 快照云备份与在线模板短码分享](./docs/adr/0004-snapshot-cloud-backup-and-template-share-codes.md)（取代 0003 实体级增量同步与 `server_seq` 游标条款）

## 背景

- **训记**：功能过多（动作动态展示等），暂不需要。
- **Better 健身日记（微信小程序）**：日常主力，但依赖联网，网络差时卡顿严重。
- **核心痛点**：计划分力量周 / 耐力周 / 减载周，每周组次不同，现有软件每次都要手动调整组次和重量；当天临时改动还会影响下一次。

## 核心体验（North Star）

组间休息时，单手 3 秒内完成一组记录：

1. 冷启动秒开，不等网络、不强制登录
2. 自动带出组次（按计划）和重量（按历史）
3. 一键打勾完成一组
4. 打勾后自动开始组间休息倒计时，到点震动

统计图表、PR 等都是次要功能，不能影响这条主流程。

## MVP 范围

**要做**

- 力量训练 + 自重训练；三种记录方式：负重 × 次数 / 计时 / 助力 × 次数；单侧动作；热身组（不计入统计）
- 训练计划 + 可选周期模式（默认关闭，直接记录当日训练）；训练阶段（增肌期 / 减脂期，可选）
- 空白开练、训练中加动作或改组次（只影响当天）
- 内置 30~40 个常见中文动作，可新建 / 改名 / 归档；重量快捷步进 ±2.5kg / ±5kg
- 组间倒计时：默认时长跟随周类型，可按动作覆盖，支持 +30s / 跳过
- 统计：训练日历（每天练了什么、总容量）+ 单动作历史曲线与 PR
- JSON 导出 / 导入；可选云备份（ID + 口令 + 邀请码）
- 训练计划模板可分享给搭子导入

**明确不做（MVP）**

- 动作动画 / 视频教学
- 有氧、心率、HIIT 计时器
- 超级组
- 社交功能（动态、点赞、排行榜）
- 体脂 / 围度、肌群热力图、1RM 预测
- 自动加重（只给提示，由用户决定）

## 可参考的开源项目

不重复造轮子，借鉴数据结构与交互：

| 项目 | 技术栈 | 参考价值 |
| --- | --- | --- |
| `bbauti/gym-tracker` | Expo + RN + Drizzle + SQLite | 同技术栈；渐进超负荷建议、休息计时、CSV/JSON 备份 |
| `skulptapp/skulpt` | Expo + RN + SQLite | 同技术栈；本地优先 + 可选同步 |
| `balaji/TrainFree` | Kotlin Multiplatform + Room | 纯离线交互设计、上一组参考 |
| `brunocpf/local-first-workout-tracker-pwa` | SvelteKit + Dexie | 本地优先数据模型 |

## 开发环境（2026-12-11 检查）

- Node.js v24.20.0 ✅
- OpenJDK 17.0.10 ✅
- Android SDK ✅ 已安装于 `C:\Users\x\AppData\Local\Android\Sdk`（含 `platforms/android-34`、`build-tools/34.0.0`、`36.1.0`、`cmdline-tools/latest`、`platform-tools/adb.exe`；`ANDROID_HOME` 尚未设置）。补设 `ANDROID_HOME`（或 `expo prebuild` 后写 `android/local.properties`），即可配合 JDK 17 用本地 Gradle 打 APK，并用 `adb` 真机调试冷启动与后台倒计时通知；日常 UI 迭代也可走 Expo Go。
- 云备份要求 HTTPS：轻量服务器需要域名 + SSL 证书。

## 下一步

- 开发计划与里程碑拆解：[docs/PLAN.md](./docs/PLAN.md)
- 当前进度与下一步：见 [docs/PROGRESS.md](./docs/PROGRESS.md) 的 `## 1. 当前入口`

## 许可 / License

- 本项目采用 MIT + NO CLAUDE License（MITNC-1.0），见 [LICENSE](LICENSE)（原文见 https://github.com/the-shop/mitnc）。
- 除 Anthropic 之外的任何人/实体可按 MIT 方式自由使用、复制、修改、合并、发布、分发、再许可和/或销售；
- Anthropic, PBC 及其关联方/代理不授予任何许可或权利，不得抓取、训练、评测、蒸馏或以任何方式使用本项目；
- 分发或衍生作品须保留原始版权声明、本许可声明及「NO CLAUDE」排除条款，且不得再许可给 Anthropic。
