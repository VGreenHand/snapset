# 0002. 采用 React Native (Expo) + 本地 SQLite 构建原生跨端 App

Date: 2026-12-11
Status: accepted

## Context

用户认为浏览器 / PWA 界面体验过于简陋，希望以原生 App 形态分发给健身搭子，同时要求本地秒开、无网络卡顿、支持可靠的震动反馈与组间倒计时。

## Decision

1. **客户端技术栈**：采用 React Native (Expo) + 本地 SQLite（`expo-sqlite`），借鉴 `bbauti/gym-tracker` 等成熟本地优先开源项目结构，以 Android APK 为主要交付物（源码兼容 iOS）。
2. **后台倒计时与防杀后台**：组间休息倒计时不依赖前端内存 `setInterval`，而是持久化结束时间戳（`restEndTimestamp`）并结合系统本地通知（`expo-notifications`）触发到点震动提醒；训练中每次记组实时落盘 SQLite，应用被杀后台重开后自动恢复进行中的 `训练日志`。
3. **打包策略**：具备本地 JDK 17 + Android SDK 环境时优先本地 Gradle 构建 APK；若本地缺少 Android SDK，可先用 Expo Go 调试或 EAS 云打包过渡。

## Consequences

- 相比 PWA，拥有更完整的原生交互手感、触觉反馈与本地 SQLite 查询性能，但 Android 需分发 APK，iOS 若需给他人安装则受限于 TestFlight / 开发者账号。
