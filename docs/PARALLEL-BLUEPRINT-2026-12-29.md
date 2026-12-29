# SnapSet 四泳道并行实施详细蓝图（2026-12-29）

> **状态**：规划文档（待拍板第 6 节后开工），基于 `fe2d5ec`（流水 42）源码只读调研产出，可直接作为多泳道并行开发与 `dsh` Brief Contract 输入。

## 1. 并行拓扑与文件所有权矩阵（零合并冲突）

| 泳道 | 独占写文件域 | 共享文件归属（禁止并发写） | 预期工期（`dsh` 粒度） |
| --- | --- | --- | --- |
| **A：M4 Go 服务端** | `server/**` | 无（完全独立目录） | 3~4 个小步顺序派发 |
| **B1：M4 客户端服务层** | `docs/M4-API.md`、`src/services/cloud*.ts`、`src/services/secureSession.ts`、`src/services/templateShareCode.ts`、`src/__tests__/m4.cloud*.test.ts` | `package.json`（加 `expo-secure-store`）由 Lead 串行处理 | 3 个小步顺序派发 |
| **B2：M4 薄 UI 接入（A/B1 汇合后）** | `app/settings/cloud-backup.tsx`、`app/(tabs)/more.tsx`、`app/_layout.tsx`、`app/plans/[id].tsx`、`src/ui/plans/ImportTemplateSheet.tsx`、`src/store/workoutStore.ts`、`src/db/repositories/settingsRepo.ts` | 串行收口，避免与泳道 D 竞争 `workoutStore.ts` | 2~3 个小步顺序派发 |
| **C：Issue #7 定名与图标** | `assets/**`、`app.json`、`app/settings/data.tsx`（仅 2 处文案）、`src/services/logger.ts`（仅 1 处标题） | 若加 `expo-splash-screen`，`package.json` 由 Lead 串行统一装包 | 1~2 个小步 |
| **D：P2-4 动作库管理** | `app/exercises.tsx`、`src/__tests__/ui.exercises*.test.tsx`、`src/store/workoutStore.ts`（动作 2 个 action）、`src/store/workoutStoreTypes.ts` | 仅需避免与 B2 同期改 `workoutStore.ts` | 2 个小步 |

- **并发建议**：若通过 Herdr / `dsh` 派活，同一时间并行写任务不超过 **2 条**（如先并行 **A + B1** 或 **A + D**），其余按小步顺序落盘；`package.json` 依赖增补与 `lint` / `typecheck` / `jest` 由外层 Lead 统一收口。

---

## 2. 泳道 A：M4 Go 服务端详细设计（`server/**`）

### 2.1 与 M3 既有载荷精确对齐
- **整包备份 JSON**（`src/domain/backup.ts:14-60`、`src/db/repositories/backupRepo.ts:104-134`）：
  - 结构：`{ kind: "full_backup", schema_version: 5, exported_at: ISO, tables: { 10 张表 } }`（顶层严格 4 键）。
  - 体积限流建议：10,000 组 JSON 约 `2~3 MB`、gzip 后约 `0.3~0.8 MB`，服务端双限流 **gzip ≤ 2 MB、解压后 ≤ 16 MB**（超限返回 `413`）。
  - 敏感信息防护：`app_settings` 导出仅 10 个白名单键，正则拦截 `token / password / invite / secret / sync_state`。
- **训练计划模板 JSON**（`src/domain/templateShare.ts:17-101`）：
  - 结构：`{ kind: "template", schema_version: 1, exported_at, plan: { name, note, exercises[], week_types[] } }`。
  - **ADR 0001 红线**：服务端同样递归扫描 JSON 键名，凡命中 `/weight/i` 或非白名单顶层键一律拒绝 `400`。

### 2.2 REST API 契约（草案，开工时冻结至 `docs/M4-API.md`）

全程仅监听高位端口 HTTPS（明文 HTTP 拒绝）；鉴权请求头 `Authorization: Bearer <token>`。

| 方法与路径 | 鉴权 | 请求体 / 参数 | 成功响应 | 关键错误码 |
| --- | --- | --- | --- | --- |
| `GET /health` | 无 | 无 | `200 { "ok": true, "time": "..." }` | — |
| `POST /api/v1/auth/register` | 无 | `{ "id", "password", "invite_code" }` | `201 { "id", "token", "expires_at" }` | `400` 校验失败、`403` 邀请码错、`409` ID 已存在 |
| `POST /api/v1/auth/login` | 无 | `{ "id", "password" }` | `200 { "id", "token", "expires_at" }` | `401` 凭据错误 |
| `POST /api/v1/auth/logout` | Bearer | 无 | `204` | `401` |
| `GET /api/v1/backup/snapshot` | Bearer | 无 | `200`（头带 `X-Backup-Revision`、`X-Backup-Exported-At`，响应体为 gzip 二进制） | `401`、`404` 尚无云端快照 |
| `PUT /api/v1/backup/snapshot` | Bearer | 头/参数带 `base_revision` + gzip 快照体 | `200 { "revision": N+1, "kept_count": <=5 }` | `401`、`409 { "current_revision": M }`、`413` 超大 |
| `POST /api/v1/templates` | Bearer | 模板 JSON（≤ 256 KB） | `201 { "code": "6~8位", "expires_at": "+7d" }` | `400` 含重量键或格式错、`401`、`413` |
| `GET /api/v1/templates/{code}` | **免登录** | 路径参数 `code` | `200` 原始模板 JSON | `404` 不存在、`410` 已过期 |

### 2.3 Go + SQLite（WAL）最小表结构
1. `users(id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)`（口令 `argon2id`/`bcrypt` 加盐哈希；邀请码由环境变量注入，永不入库、不进日志）。
2. `sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL, created_at TEXT NOT NULL)`（库内仅存 `SHA-256(token)`）。
3. `snapshots(user_id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot BLOB NOT NULL, exported_at TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (user_id, revision))`（单事务校验 `base_revision` → 递增 `revision` → 仅保留最新 **5 份**）。
4. `template_shares(code TEXT PRIMARY KEY, user_id TEXT NOT NULL, payload BLOB NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)` + `INDEX ix_template_shares_expires(expires_at)`（过期返 `410`，定时+惰性清理）。

---

## 3. 泳道 B：M4 客户端云同步与短码接入详细设计

### 3.1 存储与安全边界（ADR 0003 / 0004）
- **敏感凭据**：新增 `expo-secure-store` 封装 `src/services/secureSession.ts`，仅存 `session_token`（口令绝不落盘）；不写 `app_settings`、不进导出文件、不进诊断日志。
- **非敏感云状态**：存于既有未使用的 `sync_state(key, value)` 表（`src/db/schema.ts:240-243`，不参与导出）或非白名单 `app_settings` 键：`cloud_backup_enabled`（默认 `'0'`）、`cloud_server_url`、`cloud_account_id`、`cloud_last_revision`、`cloud_last_backup_at`、`device_id`。

### 3.2 服务层核心逻辑（泳道 B1，可与服务端并行）
1. `src/services/cloudClient.ts`：强制 `https://`（拒绝明文 `http://`）、超时（`15s`）与错误归一化。
2. `src/services/cloudBackup.ts`：开关门控（默认关闭零网络请求）+ 全局单飞锁 + `409 Conflict` 自动拉取并复用 `importFullBackup` 单事务 LWW 合并后最多重推 1 次 + 全失败静默写 `logDiagnostic('cloud_backup_failed', ..., 'warn')`（不弹窗、不阻塞记组）。
3. `src/services/templateShareCode.ts`：上传前先过 `exportPlanTemplate` + `validateTemplatePayload`；免登录拉取后区分 `404`/`410` 并交给既有白名单解析预览。

### 3.3 薄 UI 与生命周期挂钩（泳道 B2，A/B1 汇合后串行收口）
- 新建独立页 `app/settings/cloud-backup.tsx`，在 `app/(tabs)/more.tsx:155-179`「数据与备份」区增加入口；`app/settings/data.tsx` 保持纯本地 JSON 备份。
- 3 处自动静默触发点：
  1. `src/store/workoutStore.ts:777-835` `finishWorkout`（事务提交后 `void maybeAutoCloudBackup('workout_finished')`，不 `await`；`discardWorkout` 不触发）；
  2. `src/store/workoutStore.ts:878-979` `checkAndHandleInactivityTimeout`（未活跃自动结单成功后同样触发）；
  3. `app/_layout.tsx:172-206` `AppState -> active`（仅当 `activeSession == null` 时触发）。
- 模板短码 UI 薄接：`app/plans/[id].tsx:1169-1201` 增加「生成 7 天分享短码」；`src/ui/plans/ImportTemplateSheet.tsx:57-154` 增加「输入短码拉取」并喂给既有 `applyTemplateText()`。

---

## 4. 泳道 C：Issue #7 软件正式名称与图标接入方案

- **覆盖升级红线**：严格保持 `app.json` 中 `android.package = "com.snapset.workoutlogger"`、`slug = "snapset"`、`scheme = "snapset"` 与 `restTimer.ts:20` 渠道 `rest-timer-v2` 不变。
- **图像资产规格（必须提交在 `assets/`，不可仅改本地忽略的 `android/`）**：
  - `assets/icon.png`：`1024×1024` 不透明无圆角 PNG（`expo.icon`）
  - `assets/adaptive-icon.png`：`1024×1024` 透明 PNG，核心图形在中心 **66%** 安全区内（`android.adaptiveIcon.foregroundImage` + `backgroundColor`）
  - `assets/adaptive-monochrome.png`（可选）：`1024×1024` 纯白透明 PNG（Android 13+ 主题图标）
  - `assets/notification-icon.png`：`96×96` 纯白透明 PNG（`expo-notifications` 插件 `icon` + `color`）
  - `assets/splash-icon.png`（可选）：仅在决定安装 `expo-splash-screen` 时配置（须同步 `package-lock.json`）。
- **硬编码名称替换清单**：`app.json:3`（`Workout Logger`）、`app/settings/data.tsx:290,562`（两处引导文案）、`src/services/logger.ts:337`（`# Snapset 诊断日志`）及文档标题。

---

## 5. 泳道 D：`P2-4` 动作库改名 / 归档 / 恢复闭环方案

- **复用底层**：`src/db/repositories/exerciseRepo.ts:68-239` 已有 `updateExercise`、`archiveExercise`、`listExercises({ includeArchived })`，无需改 Schema；内置种子 `INSERT OR IGNORE` 不会复活改名或归档的内置动作。
- **Store 增量**：`workoutStore` 增加 `archivedExercises`、`renameExercise(id, name)`、`setExerciseArchived(id, isArchived)`。
- **UI 与防呆（`app/exercises.tsx:176-315`）**：
  1. 动作行加「改名」（复用 `SheetModal`）与「归档」（`Alert.alert` 二次确认），底部加可折叠「已归档（N）」区提供「恢复」。
  2. 改名校验 `trim` 非空、≤ 30 字、`active + archived` 全局去重；提示历史记录同步显示新名。
  3. 当前 `activeSession` 引用的动作禁止归档；归档不删历史与统计曲线（`statsRepo.ts:592-608`）。
  4. 被未归档训练计划引用时的处理策略（拦截提示移出 vs 允许归档且开练可读元数据）待拍板。

---

## 6. 开工前待拍板清单（5 项）

1. **首批并行组合**：先并行 **泳道 A + 泳道 B1**（冲刺 M4），还是先并行 **泳道 C + 泳道 D**（收口门面与动作库）？
2. **M4 快照传输**：推荐 `PUT/GET /api/v1/backup/snapshot` 直传 gzip 二进制 + Header 携带 `X-Backup-Revision`。
3. **泳道 C 品牌定名与风格**：正式桌面显示名（如 `SnapSet` / 中文名）与图标视觉风格偏好。
4. **泳道 C 启动屏**：是否暂不引入 `expo-splash-screen`（零新增原生依赖），仅接桌面图标 + Adaptive Icon + 通知小图标？
5. **泳道 D 动作库边界**：是否允许内置动作同样改名/归档；若被未归档训练计划引用，归档时拦截还是提示后允许？
