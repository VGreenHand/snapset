# MVP 开发计划（docs/PLAN.md）

本文件是 [README.md](../README.md) 中 MVP 范围的可执行拆解，也是**验收条件的唯一来源**。
术语文案以 [GLOSSARY.md](../GLOSSARY.md) 为准；任何与 [docs/adr/](./adr/) 已接受决策冲突的做法，本文件不得写入。

- 计划基线：2026-12-11（M0 验收口径已冻结；M1 前 5 项选型见 §2.4，本地环境事实见 §5.1）
- 当前状态：见 [docs/PROGRESS.md](./PROGRESS.md) 的 `## 1. 当前入口`（本文件不复制状态值）

---

## 1. 计划目标与非目标

### 1.1 计划目标（North Star）

组间休息时，**单手 3 秒内完成一组记录**（README.md:19-28）：

1. 冷启动秒开：不等网络、不强制登录；
2. 自动带出组次（按 `训练计划`）与重量（按历史）；
3. 一键打勾完成一组；
4. 打勾后自动开始组间休息倒计时，到点震动。

本条是唯一主流程。统计、PR、同步都是次要功能，**任何一项不得让主流程多一次点击或一次等待**。

### 1.2 MVP 要做（README.md:32-41）

- 力量训练 + 自重训练；三种 `记录方式`：负重 × 次数 / 计时 / 助力 × 次数；`单侧动作`；`热身组`（不计入统计）
- `训练计划` + 可选 `周期模式`（默认关闭，直接记录当日训练）；`训练阶段`（增肌期 / 减脂期，可选）
- 空白开练、训练中加动作或改组次（只影响当天）
- 内置 30~40 个常见中文动作，可新建 / 改名 / 归档；MVP 仅支持 `kg`，负重与助力动作快捷步进 ±2.5kg / ±5kg，计时动作 ±15s / ±30s
- 组间倒计时：默认时长跟随 `训练周类型`，可按动作覆盖，支持 +30s / 跳过
- 统计：训练日历（每天练了什么、总容量）+ 单个动作历史曲线与 PR
- JSON 导出 / 导入；可选云备份（ID + 口令 + 邀请码）
- `训练计划` 模板可分享给搭子导入

### 1.3 明确不做（MVP 非目标，README.md:43-50）

| 不做 | 理由 / 边界 |
| --- | --- |
| 动作动画 / 视频教学 | `动作` 只存名称、肌群与 `记录方式`，不含媒体 |
| 有氧、心率、HIIT 计时器 | `记录方式` 只有三种，不扩枚举 |
| 超级组 | 一个 `训练组` 只属于一个 `动作` |
| 社交功能（动态、点赞、排行榜） | 分享限于 `训练计划` 模板导出 / 导入 |
| 体脂 / 围度、肌群热力图、1RM 预测 | 统计只做训练日历 + 单动作曲线与 PR |
| 自动加重 | 只给提示，由用户决定（ADR 0001 第 6 条） |

**计划本身的非目标**：本文件不承诺排期与人力，只承诺「范围 → 关键技术点 → 可量化验收」的对应关系；不引入多端（Web / iOS 上架）、不做多用户权限体系。

---

## 2. 技术架构总览

### 2.1 客户端（ADR 0002）

| 项 | 选择 | 约束 |
| --- | --- | --- |
| 框架 | React Native (Expo) + TypeScript | 以 Android APK 为主要交付物，源码兼容 iOS |
| 数据库 | 裸 `expo-sqlite` + 手写 Repository（已确认），本地为唯一主数据源 | 所有读写 100% 本地完成；`journal_mode = WAL`；不引入 ORM |
| 通知 / 震动 | `expo-notifications` | 与持久化的 `restEndTimestamp` 配合，不依赖内存 `setInterval` |
| 导航 / 状态 | Expo Router + **Zustand**（已确认） | 首屏不等待网络、不等待鉴权 |
| 迁移 | `PRAGMA user_version` 单调递增 + 顺序 SQL 脚本（已确认） | 迁移必须幂等且带事务 |
| 单测 | **`jest-expo`**（已确认） | 覆盖三种 `记录方式`、总容量、重量继承与迁移；不引入第二套测试框架 |

`单侧动作` 的一个 `训练组` 同时包含左右两侧，次数记每侧次数；`热身组` 标记为 `W`，不计入正式组数、总容量、PR 与长组间倒计时。

### 2.2 服务端（可选，ADR 0003）

- 形态：单进程 **Go** 服务（已确认，与同机 `syncwatch` 服务端技术栈一致），SQLite **WAL** 模式，Docker 部署；
- 职责仅三件：鉴权（ID + 口令 + 邀请码）、增量同步、`训练计划` 模板分享；
- 口令加盐哈希存储；邀请码由管理员设定，不开放无邀请码注册；
- 客户端在服务器停机、断网时功能完全不受影响，同步是纯附加能力。
- 部署与 HTTPS：**DuckDNS 免费子域名 + Caddy 自动证书**（已确认），或复用现有轻量服务器；Caddy 负责 80/443 与证书续期，Go 服务只监听容器内网端口。

### 2.3 数据同步模型（Local-First）

```
本地写入（立即，事务内） → 本地 SQLite（主数据源）
        │
        └─ 训练结束 / 有网回前台 / 手动触发 → 后台增量推送（失败静默重试）
服务端：按接收顺序分配单调递增 server_seq，落库
客户端拉取：GET /sync?since=<last_pull_seq> → 按 server_seq 升序应用 → 更新游标
冲突：单表实体粒度（动作 / 训练计划 / 训练日志 / 训练组）按 updated_at 取新者（LWW）
```

三条硬约束（ADR 0003:18-21）：

1. 所有需同步实体必须带 `id`（UUID）、`updated_at`、`deleted_at`（软删除，删除也参与 LWW，防止旧数据复活）；
2. 游标用**服务端**分配的 `server_seq`，不用客户端时钟——`updated_at` 只用于 LWW 比较，避免手机时钟偏差导致漏同步；
3. 鉴权必须 HTTPS；JSON 全量导出 / 导入是兜底路径，任何时候都要能替代服务器。

### 2.4 M1 前已确认的技术与产品选型（2026-12-11 冻结）

| # | 主题 | 已确认结论 |
| --- | --- | --- |
| 1 | SQLite 访问层 / 状态管理 / 单测 | 裸 `expo-sqlite` + 手写 Repository + `user_version` 顺序迁移脚本；状态管理用 **Zustand**；单测用 **`jest-expo`** |
| 2 | 内置动作种子 | M1 按 7 大肌群（胸 / 背 / 肩 / 腿 / 手臂 / 核心 / 全身）+ 三种 `记录方式`（负重 × 次数、计时、助力 × 次数）+ `单侧动作`，先拟 35 个常见中文 `动作` 写入 TS 种子常量，再由用户审阅增删 |
| 3 | 单位与步进 | MVP 仅支持 `kg`；负重与助力动作快捷步进 `±2.5kg / ±5kg`，计时动作步进 `±15s / ±30s` |
| 4 | 倒计时细节 | `热身组` 默认休息 `60s`（正式组跟随 `训练周类型`，默认 `120s`）；`+30s` 不设硬上限；计时 `动作` 支持手动点击开始 / 结束 |
| 5 | M4 服务端与 HTTPS | 服务端 **Go + SQLite (WAL) + Docker**（与同机 `syncwatch` 服务端技术栈一致）；HTTPS 采用 **DuckDNS 免费子域名 + Caddy 自动证书**，或复用现有轻量服务器 |

以上 5 项自本条冻结；要改动须先更新本节并取得用户确认，涉及 ADR 结论的按 ADR 流程另立新条目。

---

## 3. 核心数据模型草案（SQLite Schema）

命名与语义对照 `GLOSSARY.md`：`exercises` = `动作`，`plans` = `训练计划`，`week_types` = `训练周类型`，`training_phases` = `训练阶段`，`workout_sessions` = `训练日志`，`workout_sets` = `训练组`。

通用列约定（所有需同步实体）：

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | UUID v4，客户端生成，跨设备稳定 |
| `created_at` | TEXT | ISO-8601 UTC |
| `updated_at` | TEXT | ISO-8601 UTC，LWW 比较键 |
| `deleted_at` | TEXT NULL | 软删除时间戳，非空即已删除 |
| `server_seq` | INTEGER DEFAULT 0 | 服务端分配序号，本地写入为 0；拉取后回填 |

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 动作：名称、肌群、记录方式；不含教学媒体（非目标）
CREATE TABLE exercises (
  id                   TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  muscle_group         TEXT NOT NULL,              -- 胸 / 背 / 肩 / 腿 / 手臂 / 核心 / 全身
  tracking_type        TEXT NOT NULL               -- 记录方式
                       CHECK (tracking_type IN ('weight_reps','duration','assist_reps')),
  is_unilateral        INTEGER NOT NULL DEFAULT 0, -- 单侧动作
  default_rest_seconds INTEGER,                    -- 按动作覆盖组间休息，空则跟随周类型
  is_archived          INTEGER NOT NULL DEFAULT 0, -- 归档（区别于软删除）
  sort_order           INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  deleted_at           TEXT,
  server_seq           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_exercises_seq ON exercises(server_seq);

-- 训练计划（Workout Template）。注意：本表与 plan_exercises / plan_exercise_targets 均不存重量（ADR 0001:14）。
CREATE TABLE plans (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  note       TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  server_seq INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_plans_seq ON plans(server_seq);

-- 训练周类型。周期模式关闭时统一落到内置 `plain`（不分周），模型与开启后一致（ADR 0001:12）
CREATE TABLE week_types (
  id                   TEXT PRIMARY KEY,
  code                 TEXT NOT NULL UNIQUE,       -- plain / strength / endurance / deload
  name                 TEXT NOT NULL,              -- 不分周 / 力量周 / 耐力周 / 减载周
  is_builtin           INTEGER NOT NULL DEFAULT 0,
  default_rest_seconds INTEGER NOT NULL DEFAULT 120,
  cycle_position       INTEGER,                    -- 可选周期顺序（力→耐→力→耐→减）
  sort_order           INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  deleted_at           TEXT,
  server_seq           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_week_types_seq ON week_types(server_seq);

-- 训练计划的动作清单：一份清单，所有周类型共享（ADR 0001:14）
CREATE TABLE plan_exercises (
  id          TEXT PRIMARY KEY,
  plan_id     TEXT NOT NULL REFERENCES plans(id),
  exercise_id TEXT NOT NULL REFERENCES exercises(id),
  position    INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT,
  server_seq  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_plan_exercises_plan ON plan_exercises(plan_id, position);
CREATE INDEX ix_plan_exercises_seq  ON plan_exercises(server_seq);

-- 正交预设：同一 plan_exercise 在每个周类型下各一套目标组数 / 次数 / 休息时长
CREATE TABLE plan_exercise_targets (
  id               TEXT PRIMARY KEY,
  plan_exercise_id TEXT NOT NULL REFERENCES plan_exercises(id),
  week_type_id     TEXT NOT NULL REFERENCES week_types(id),
  target_sets      INTEGER,                        -- 目标正式组数（不含热身组）
  target_reps      INTEGER,                        -- 目标次数（单侧动作为每侧次数）
  rest_seconds     INTEGER,                        -- 该周类型下默认组间休息
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT,
  server_seq       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX ux_targets ON plan_exercise_targets(plan_exercise_id, week_type_id)
  WHERE deleted_at IS NULL;
CREATE INDEX ix_targets_seq ON plan_exercise_targets(server_seq);

-- 训练阶段：增肌 / 减脂，可空；与训练周类型相互独立（GLOSSARY.md:43-45）
CREATE TABLE training_phases (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  kind       TEXT CHECK (kind IN ('bodybuilding','cutting','custom')),
  started_at TEXT,
  ended_at   TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  server_seq INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_phases_seq ON training_phases(server_seq);

-- 训练日志：进行中 / 已完成；plan_id 可空 = 空白开练
CREATE TABLE workout_sessions (
  id            TEXT PRIMARY KEY,
  plan_id       TEXT REFERENCES plans(id),
  week_type_id  TEXT REFERENCES week_types(id),    -- 本次实际套用的周类型
  phase_id      TEXT REFERENCES training_phases(id),
  title         TEXT,
  status        TEXT NOT NULL CHECK (status IN ('active','done')),
  local_date    TEXT NOT NULL,                     -- 本地日期 YYYY-MM-DD，训练日历分组键
  started_at    TEXT NOT NULL,
  ended_at      TEXT,
  note          TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT,
  server_seq    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_sessions_date ON workout_sessions(local_date);
CREATE INDEX ix_sessions_seq  ON workout_sessions(server_seq);

-- 当日快照：开练时从「训练计划 + 周类型」生成；当天改动只落在这里，不反向写模板（ADR 0001:15）
CREATE TABLE session_exercises (
  id                    TEXT PRIMARY KEY,
  session_id            TEXT NOT NULL REFERENCES workout_sessions(id),
  exercise_id           TEXT NOT NULL REFERENCES exercises(id),
  position              INTEGER NOT NULL,
  target_sets           INTEGER,                   -- 开练时快照，允许当天临时改
  target_reps           INTEGER,
  rest_seconds          INTEGER,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  deleted_at            TEXT,
  server_seq            INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_session_exercises_session ON session_exercises(session_id, position);
CREATE INDEX ix_session_exercises_seq     ON session_exercises(server_seq);

-- 训练组：同时存目标次数与实际执行，用于区分「按计划完成」与「偏离计划」（ADR 0001:21）
CREATE TABLE workout_sets (
  id                   TEXT PRIMARY KEY,
  session_id           TEXT NOT NULL REFERENCES workout_sessions(id),
  session_exercise_id  TEXT REFERENCES session_exercises(id),
  exercise_id          TEXT NOT NULL REFERENCES exercises(id),
  set_index            INTEGER NOT NULL,           -- 该动作内的序号
  set_type             TEXT NOT NULL CHECK (set_type IN ('normal','warmup')), -- 正式组 / 热身组
  target_reps          INTEGER,                    -- 按计划生成的目标次数
  weight_kg            REAL,                       -- 负重；哑铃为单只重量
  reps                 INTEGER,                    -- 实际次数；单侧动作为每侧次数
  duration_seconds     INTEGER,                    -- 记录方式 = 计时
  assist_weight_kg     REAL,                       -- 记录方式 = 助力 × 次数
  reps_left            INTEGER,                    -- 可选：左右侧不一致时分别记录
  reps_right           INTEGER,
  is_completed         INTEGER NOT NULL DEFAULT 0,
  completed_at         TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  deleted_at           TEXT,
  server_seq           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_sets_session  ON workout_sets(session_id, set_index);
CREATE INDEX ix_sets_exercise ON workout_sets(exercise_id, completed_at);
CREATE INDEX ix_sets_seq      ON workout_sets(server_seq);

-- 同步状态：仅本地，不参与同步
CREATE TABLE sync_state (
  key   TEXT PRIMARY KEY,   -- device_id / last_pull_seq / last_push_at / sync_enabled
  value TEXT
);

-- 应用设置：仅本地，不参与同步（含重启后恢复倒计时所需的运行态）
CREATE TABLE app_settings (
  key   TEXT PRIMARY KEY,   -- cycle_mode_enabled / current_week_type_id / active_phase_id /
  value TEXT                -- active_session_id / rest_end_timestamp / rest_session_id
);
```

设计要点：

- **模板不存重量**是刻意设计（ADR 0001:23）：重量只从历史按「同 `(动作, 周类型)` + 同目标次数」继承，找不到则留空并灰字提示其他周类型的最近记录；
- 组次在开练时由「`训练计划` + `训练周类型`」生成到 `session_exercises`，当次任何改动只写 `session_exercises` / `workout_sets`，**不会污染下次默认值**；
- `rest_end_timestamp` 放在本地 `app_settings`，它只是运行态，不进同步集，避免 LWW 把倒计时当成业务数据搬来搬去；
- 归档（`is_archived`）与软删除（`deleted_at`）是两件事：归档仍参与历史曲线，软删除只在同步层留墓碑；
- 同步脏标记与重试队列在 M4 视实现补 `sync_outbox`（本地表，可随时丢弃重建）。

---

## 4. 里程碑拆解

状态取值：`⬜ 未开始 → 🚧 实现中 → ⏸ 阻塞(等待 X) → 🔶 待验收 → ✅ 已验收`。
每个里程碑的 `DoD` 全部通过才算 `✅ 已验收`；数字指标在真机上测，测不出就写「未验证」。

### 4.1 M0：设计冻结与工程初始化

**范围**

- 仓库初始化：`git init`、`.gitignore`、基础目录规范（`docs/`、`docs/adr/`、`.agents/skills/`）；
- 接入 `session-handover`：`SKILL.md` 原样放置 + `AGENTS.md` 的「会话交接配置」13 键；
- 状态账本 `docs/PROGRESS.md`（入口节 + 里程碑任务清单 + 流水）；
- 开发计划 `docs/PLAN.md` 定稿：North Star、非目标、架构、Schema 草案、M0~M4 与 DoD；
- `README.md` 的「下一步（待定）」改为指针，不在 README 复制状态值。

**关键技术点**

- 账本契约五项必须同时成立（入口节 / 连续编号流水 / 单写者 / 证据指针 / 状态机）；
- 状态副本为零：README 只放路径，不写 `🔶 待验收` 之类的值；
- ADR 与 `GLOSSARY.md` 冻结，后续实现不得绕开。

**DoD（可量化）**

1. 仓库根存在 `README.md`、`GLOSSARY.md`、`docs/adr/0001~0003`（3 份，`Status: accepted`）；
2. 新增 `.gitignore`、`docs/PLAN.md`、`docs/PROGRESS.md`、`AGENTS.md` 四个文件，路径与本节一致；
3. `AGENTS.md` 的 13 个配置键名与 `session-handover/SKILL.md` 逐字一致，无「无 / TBD」占位；
4. `docs/PROGRESS.md` 入口节纯值 ≤ 15 行，每个动态值带 `（来源：流水 N）`；
5. `docs/PLAN.md` 的 M0~M4 均含「范围 / 关键技术点 / DoD」三节，DoD 至少 3 条可量化断言；
6. `README.md` 中不出现里程碑状态符号（`🔶` / `⬜` / `🚧` / `⏸`）；第 65-66 行环境检查用的 `✅` 属事实标注，不算状态副本；
7. 用户明确回复「M0 与里程碑拆解通过」，账本状态才可置 `✅`。

### 4.2 M1：Expo 骨架 + 本地 SQLite + 核心记录闭环（MVP 主干）

**范围**

- Expo + TypeScript 工程骨架、Expo Router 路由、`expo-sqlite` 打开与迁移（`user_version`）；
- 内置 30~40 个常见中文 `动作`（已确认：先拟定 35 个，覆盖 7 大肌群 + 三种 `记录方式` + `单侧动作`，写入 TS 种子常量后交用户审阅增删）；
- 空白开练 → 选动作 → 记组 → 完成的主链路；单手一键打勾；
- 三种 `记录方式`：负重 × 次数、计时、助力 × 次数；
- `单侧动作` 一组内左右各记次数；`热身组` 标记 `W` 并与统计隔离；
- 单位与步进（已确认）：MVP 仅 `kg`；负重与助力动作 ±2.5kg / ±5kg，计时动作 ±15s / ±30s；
- 组间倒计时：`restEndTimestamp` 落库 + `expo-notifications` 本地通知，杀后台 / 杀进程可恢复（ADR 0002:13）；`热身组` 默认 60s，正式组跟随 `训练周类型`（默认 120s），`+30s` 不设硬上限，计时动作支持手动开始 / 结束（已确认）。

**关键技术点**

- 冷启动路径：启动即渲染本地数据，鉴权与网络全部后置；
- 每次记组**事务内立即落盘**（不做内存攒批），保证强杀不丢；
- 倒计时只信时间戳：前台用 ticker 渲染剩余时间，回前台 / 重启时用 `now - restEndTimestamp` 重算，不用累计计时；
- 通知权限与厂商后台限制必须在真机验证，通知失败时降级为前台震动，不得阻塞记组；
- 步进控件命中区域按单手拇指可达设计，长按连续步进。

**DoD（可量化）**

1. 中端 Android 真机冷启动到「可记录首组」≤ 2s（连续 5 次取中位数），SQLite 首次打开 ≤ 300ms；
2. 内置动作种子 30~40 个（目标 35），三种 `记录方式` 各 ≥ 3 个，`单侧动作` ≥ 5 个，全部为中文名；
3. 记一组：从「完成当前组」到「下一组就绪」≤ 3 次点击、≤ 3 秒，单手可完成（录屏佐证）；
4. 三种 `记录方式` 各跑通 1 个动作，写库后 `adb shell am force-stop` 强杀重启，数据 10/10 不丢；
5. `单侧动作` 一组内左右次数分别入库，总容量按双侧计（单测断言）；
6. `热身组`：标记 `W` 后不计入正式组数、总容量、PR、长组间倒计时（单测 ≥ 4 条）；
7. 重量步进：±2.5 / ±5 一次点击生效，减到 0 以下被拦截；计时动作 ±15s / ±30s 生效（已确认）；
8. 倒计时：`restEndTimestamp` 落库；退后台 60s、杀进程重启两种场景恢复误差 ≤ 2s；到点本地通知 + 震动；
9. 飞行模式下完整跑完一次训练（≥ 5 个动作、≥ 15 组），全程无网络等待与错误弹窗。

### 4.3 M2：训练计划 × 周类型正交矩阵 + 同次数重量继承 + 训练阶段

**范围**

- `训练计划` CRUD：动作清单、顺序、归档；
- `周期模式` 开关（**默认关闭**）；关闭时统一套用内置 `plain`（不分周）；
- `训练周类型`：力量周 / 耐力周 / 减载周，各自的默认组次与组间休息（按 `plan_exercise_targets` 正交预设）；
- 每周选择一次周类型，同周沿用；新一周默认沿用上周并提醒确认；可选周期顺序自动推进且允许手动覆盖；
- 当天临时改组次 / 加动作只写 `session_exercises`，不污染 `训练计划`；
- 重量按「同 `(动作, 周类型)` + 同目标次数」继承历史正式组；无记录留空 + 灰字提示其他周类型最近记录；动作旁显示「上次：3×3 @ 90kg」；
- 渐进超负荷提示：只看上次是否**全部正式组按计划次数完成**，只提示不自动加重；
- `训练阶段`：增肌 / 减脂，影响提示文案（ADR 0001:17）。

**关键技术点**

- 一条 SQL 取继承重量：按 `(exercise_id, week_type_id, target_reps)` 过滤 `set_type='normal'`、`is_completed=1`，按 `completed_at DESC` 取 1；
- 「按计划完成」判定：`COUNT(normal) = target_sets AND 每组 reps >= target_reps`（`单侧动作` 用每侧次数）；
- 提示文案三态：增肌 →「可尝试加重」；减脂完成 →「保持住了」，低于上次 →「掉重量」；未设置 →「上次全部完成」；
- 周类型推进是纯客户端状态（`app_settings.current_week_type_id`），不写模板。

**DoD（可量化）**

1. `周期模式` 默认关闭（全新安装 `app_settings.cycle_mode_enabled = '0'`）；
2. 同一 `训练计划` 在 3 个周类型下生成 3 套不同组次，切换周类型后开练组次随之变化（用例表 3 行）；
3. 开练后临时改目标组次并完成，重开同一 `训练计划`，模板目标组次不变（自动化测试 ≥ 1 条）；
4. 重量继承：给定历史返回最近一次同次数正式组重量；无记录返回空并带其他周类型提示（用例 ≥ 3 条，含 `热身组` 被排除）；
5. 渐进提示：上次全部按计划完成才出现；有任一组偏离则不出现（用例 ≥ 3 条）；
6. `训练阶段` 切换后，同一历史对应的提示文案随之变化（增肌 / 减脂 / 未设置 三态各 1 条）；
7. 继承查询在 1 万组数据集上 ≤ 50ms；开练生成组次 ≤ 100ms。

### 4.4 M3：统计视图 + JSON 备份 + 模板分享

**范围**

- 训练日历：按 `local_date` 聚合，每日显示练了什么与总容量；
- 单个 `动作` 历史曲线（重量 / 次数 / 容量）与 PR；
- JSON 全量导出 / 导入（带 `schema_version`，导入可预览与回滚）；
- `训练计划` 模板导出 / 导入给搭子（不含重量、不含个人记录）。

**关键技术点**

- 总容量 = Σ(`weight_kg` × `reps`)，`单侧动作` × 2，`热身组` 与 `deleted_at` 非空全部排除；`计时` 动作用 `duration_seconds` 单独统计，不混入容量；
- 日历聚合走单条 `GROUP BY local_date`，避免 N+1；
- 导入必须是「事务 + 冲突策略」：同 `id` 走 LWW，`deleted_at` 非空不复活；
- 模板文件带 `kind: "template"` 与版本号，导入时做字段白名单校验。

**DoD（可量化）**

1. 1 万组数据集下，训练日历切月加载 ≤ 200ms（真机冷渲染计时）；
2. 总容量算法：`热身组` 不计、`单侧动作` 按双侧、软删除不计（单测 ≥ 4 条，含手算对拍样例）；
3. 单动作历史曲线可切 重量 / 次数 / 容量 三个口径，PR 至少覆盖「最大重量」与「同次数最大重量」；
4. 导出文件含 `schema_version` 与导出时间；导入 1 万组 ≤ 5s；
5. `导出 → 清库 → 导入 → 再导出`，两次导出的记录数与字段值一致（自动化对拍）；
6. 导入非法 / 半截 JSON 时事务整体回滚，本地数据零变化（用例 ≥ 2 条）；
7. `训练计划` 模板在两个干净环境导入后，动作清单、顺序、各周类型目标组次完全一致，且文件内无重量字段。

### 4.5 M4：多用户整包快照云备份 + 在线模板短码分享（按 ADR 0004 更新）

**范围**

- 服务端：单进程 **Go**（已确认）+ SQLite WAL + Docker；仅鉴权、整包快照云备份、在线模板短码分享三类极简接口（不再拆表实现 `server_seq` 实体级增量同步，见 ADR 0004）；
- 注册与鉴权：ID + 口令 + 管理员邀请码；ID 冲突提示更换；口令加盐哈希；鉴权全程走 HTTPS；
- 云备份与换机：直接复用 M3 已验证的 JSON 全量备份格式（gzip 压缩传输与存储）；换机时 `ID + 口令` 登录 → 一键拉取最新云端快照并走 M3 导入事务恢复；
- 冲突保护与历史留底：服务端按账号维护单调 `revision` 乐观锁（上传带 `base_revision`，遇 `409` 时客户端先拉取云端快照，走 M3 同 `id` LWW 合并后再重推）；每账号保留最近 **5 份** gzip 快照；
- 在线模板分享：登录用户上传不含重量的 `训练计划` 模板生成 6~8 位短分享码（**7 天自动过期**）；搭子在 App 内免登录凭短码拉取并走 M3 既有模板预览/导入流程；
- 客户端：设置内开关自动云备份（默认关）、内置默认服务端地址且允许手动修改；支持训练结束 / 回前台 / 手动备份与恢复，失败静默不阻塞；
- 部署（已确认）：**DuckDNS 免费子域名 + DNS-01 自动签发 Let's Encrypt 证书 + 高位端口（如 `:8443`）**；`docker compose` 一键启动并文档化。

**关键技术点**

- 乐观锁与幂等：服务端在单事务内校验 `base_revision`、递增 `revision`、写入压缩快照并按账号裁剪保留最新 5 份；
- 409 冲突自动合并：客户端收到 `409` 后拉取最新快照，直接复用 M3 的「单事务同 `id` 按 `updated_at` LWW + 软删除不复活」导入逻辑合并本地状态，再以新 `revision` 重试上传（最多重试 1 次防死循环）；
- 模板分享校验：服务端同样校验模板载荷大小与白名单，严格拒绝含重量字段的模板，定时或惰性清理超过 7 天的短码记录；
- 失败处理：全部网络异常捕获 → 退避重试 → 只写本地日志，**不弹窗、不阻塞记组**；
- 安全：仅高位端口 HTTPS 监听，明文 HTTP 拒绝；口令、邀请码与 `DUCKDNS_TOKEN` 永不入库、不进日志与导出文件。

**DoD（可量化）**

1. 注册：无邀请码 / 错误邀请码返回 403，正确邀请码成功，重复 ID 返回 409（curl 用例 ≥ 3 条）；
2. 换机：新设备 `ID + 口令` 登录后拉取最新快照并恢复，实体计数与字段值与源设备一致（自动化脚本断言）；
3. 冲突保护与留底：两设备先后修改并上传，后上传触发 `409` → 自动拉取走 M3 LWW 合并并重推成功，双边新记录均保留且软删除不复活；连续上传 6 次后服务端精确保留最近 5 份快照（自动化用例 ≥ 3 条）；
4. 在线模板分享：登录用户生成 6~8 位短码，未登录客户端凭短码拉取导入后动作清单、顺序与各周类型目标组次完全一致且无重量字段；过期短码返回 404/410（用例 ≥ 2 条）；
5. 失败静默：断网 / 500 / 超时三种场景下无弹窗、无阻塞，训练主流程耗时无变化（手测 + 日志佐证）；
6. 客户端关闭自动云备份开关后，全程零网络请求（抓包或日志佐证），且设置页修改服务端地址即时生效；
7. 部署：单条 `docker compose up -d` 起服务，数据卷持久化；DuckDNS DNS-01 证书有效，蜂窝网络访问高位端口 `https://<subname>.duckdns.org:<port>/health` 返回 `200 OK`、HTTP 明文请求被拒（`curl -I` 佐证）；
8. 服务器整机停机 24h 期间，客户端所有本地功能与数据零影响。

### 4.6 后续演进规划（M4 之后，v1.1）

以下能力已纳入 M4 之后的后续演进规划（v1.1），当前 MVP（M0~M4）范围暂不实现；本节不改变 M0~M4 的既定范围与 DoD：

| 能力 | 规划口径 |
| --- | --- |
| 周 / 月 / 年训练统计 | 按自然周、自然月、自然年聚合训练天数、正式组数、总容量等统计视图 |
| 同比与环比对比 | 环比对比上一周 / 上一月 / 上一年，同比对比上年同期，展示训练量与总容量变化 |
| 年度训练报告 | 按自然年汇总训练频率、总容量趋势、PR 与主要训练部位的年度回顾 |

说明：以上仅为后续规划记录，不属于 MVP 验收范围；正式启动时再补充对应里程碑与 DoD。

---

## 5. 环境与风险提示

### 5.1 当前环境事实（2026-12-11，README.md:63-68）

| 项 | 状态 | 影响与对策 |
| --- | --- | --- |
| Node.js v24.20.0 | ✅ | 直接开发 |
| OpenJDK 17.0.10 | ✅ | 具备本地 Gradle 构建前提 |
| Android SDK | ✅ 已安装于 `C:\Users\x\AppData\Local\Android\Sdk`（含 `platforms/android-34`、`build-tools/34.0.0`、`36.1.0`、`cmdline-tools/latest`、`platform-tools/adb.exe`）；`ANDROID_HOME` 未设置 | M1 日常 UI 用 **Expo Go**；补设 `ANDROID_HOME` 或 `expo prebuild` 后写 `android/local.properties`，即可用 JDK 17 本地 Gradle 直出 APK + `adb install`，真机验证冷启动与后台倒计时通知；后续可补 GitHub Actions 打 tag 自动产 APK |
| HTTPS | 方案已定，未部署 | M4 用 **DuckDNS 免费子域名 + DNS-01 自动签发证书 + 高位端口（如 `:8443`）**（ADR 0004 已确认），绕开国内无备案 80/443 限制 |

### 5.2 风险与缓解

| 风险 | 触发点 | 缓解 |
| --- | --- | --- |
| Android 本地打包链路未验证 | 首次 `expo prebuild` 后 Gradle / SDK / build-tools 版本不匹配 | 补设 `ANDROID_HOME` 或写 `android/local.properties`；先用 SDK 34 + build-tools 34.0.0 打通 `assembleDebug` / `assembleRelease`，再用 `adb install` 复测冷启动与通知；Expo Go 仅作日常 UI 迭代 |
| HTTPS 前置未满足，M4 无法上线 | DuckDNS DNS-01 证书签发失败或云厂商阻断高位端口 HTTPS | M4 开工前完成 DuckDNS 子域名配置、放行高位端口（如 `8443`）并用手机蜂窝网络冒烟验证 HTTPS 连通性 |
| 本地通知被系统限制 | Android 13+ 通知权限、厂商省电策略 | 倒计时以 `restEndTimestamp` 为唯一事实，通知失败降级为前台震动；真机逐厂商验证 |
| 手机时钟偏差影响 LWW | 多设备改同一实体 | 游标只用 `server_seq`；`updated_at` 仅做 LWW 比较，冲突结果写日志可追溯 |
| 数据丢失（换机 / 误删） | 单机 SQLite | M3 的 JSON 导出必须在 M4 前可用；导入前自动备份一份 |
| 模板被「补上」重量字段 | 后续实现者误解 | ADR 0001:23 明确禁止；Schema 无 `weight` 列，代码评审拦截 |
| 同步拖慢主流程 | 同步写在记组事务里 | 推送独立任务队列，记组事务只写本地表 |
| 术语漂移 | 文案随手写「动作类型」 | 提交前按 `GLOSSARY.md` 的 `_Avoid_` 清单自检 |

### 5.3 依赖顺序

`M0 → M1 →（M2 与 M3 可并行）→ M4`。M4 的接口字段依赖 M3 的导出格式，M3 开工时就要冻结 `schema_version` 与实体字段清单。
