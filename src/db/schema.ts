/**
 * SQLite v1 Schema，严格对应 docs/PLAN.md §3。
 * 模板相关表（plans / plan_exercises / plan_exercise_targets）刻意不存重量（ADR 0001:23）。
 */

/** 内置训练周类型 id（固定 UUID v4，跨设备稳定） */
export const WEEK_TYPE_IDS = {
  plain: '00000000-0000-4000-8000-000000000001',
  strength: '00000000-0000-4000-8000-000000000002',
  endurance: '00000000-0000-4000-8000-000000000003',
  deload: '00000000-0000-4000-8000-000000000004',
} as const;

export interface BuiltinWeekTypeSeed {
  id: string;
  code: 'plain' | 'strength' | 'endurance' | 'deload';
  name: string;
  defaultRestSeconds: number;
  cyclePosition: number | null;
  sortOrder: number;
}

/**
 * 周期模式关闭时统一落到 `plain`（不分周）；
 * 正式组默认休息：不分周 120s、力量周 180s、耐力周 90s、减载周 90s。
 */
export const BUILTIN_WEEK_TYPES: readonly BuiltinWeekTypeSeed[] = [
  {
    id: WEEK_TYPE_IDS.plain,
    code: 'plain',
    name: '不分周',
    defaultRestSeconds: 120,
    cyclePosition: null,
    sortOrder: 0,
  },
  {
    id: WEEK_TYPE_IDS.strength,
    code: 'strength',
    name: '力量周',
    defaultRestSeconds: 180,
    cyclePosition: 1,
    sortOrder: 1,
  },
  {
    id: WEEK_TYPE_IDS.endurance,
    code: 'endurance',
    name: '耐力周',
    defaultRestSeconds: 90,
    cyclePosition: 2,
    sortOrder: 2,
  },
  {
    id: WEEK_TYPE_IDS.deload,
    code: 'deload',
    name: '减载周',
    defaultRestSeconds: 90,
    cyclePosition: 3,
    sortOrder: 3,
  },
];

const BUILTIN_WEEK_TYPE_CREATED_AT = '2026-12-11T00:00:00.000Z';

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function buildWeekTypeInsertSql(weekType: BuiltinWeekTypeSeed): string {
  const cyclePosition = weekType.cyclePosition == null ? 'NULL' : String(weekType.cyclePosition);
  return (
    'INSERT OR IGNORE INTO week_types ' +
    '(id, code, name, is_builtin, default_rest_seconds, cycle_position, sort_order, created_at, updated_at, deleted_at, server_seq) ' +
    `VALUES (${sqlString(weekType.id)}, ${sqlString(weekType.code)}, ${sqlString(weekType.name)}, 1, ` +
    `${weekType.defaultRestSeconds}, ${cyclePosition}, ${weekType.sortOrder}, ` +
    `${sqlString(BUILTIN_WEEK_TYPE_CREATED_AT)}, ${sqlString(BUILTIN_WEEK_TYPE_CREATED_AT)}, NULL, 0);`
  );
}

/** 内置训练周类型的幂等写入语句 */
export const V1_WEEK_TYPE_SEED_SQL = BUILTIN_WEEK_TYPES.map(buildWeekTypeInsertSql).join('\n');

/** v1 建表与索引 */
export const V1_SCHEMA_TABLES_SQL = `
-- 动作：名称、肌群、记录方式；不含教学媒体（非目标）
CREATE TABLE IF NOT EXISTS exercises (
  id                   TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  muscle_group         TEXT NOT NULL,              -- 胸 / 背 / 肩 / 腿 / 手臂 / 核心 / 全身
  tracking_type        TEXT NOT NULL               -- 记录方式
                       CHECK (tracking_type IN ('weight_reps','duration','assist_reps')),
  is_unilateral        INTEGER NOT NULL DEFAULT 0, -- 单侧动作
  default_rest_seconds INTEGER,                    -- 按动作覆盖组间休息，空则跟随训练周类型
  is_archived          INTEGER NOT NULL DEFAULT 0, -- 归档（区别于软删除）
  sort_order           INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  deleted_at           TEXT,
  server_seq           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_exercises_seq ON exercises(server_seq);

-- 训练计划（Workout Template）。本表与 plan_exercises / plan_exercise_targets 均不存重量（ADR 0001:14）。
CREATE TABLE IF NOT EXISTS plans (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  note       TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  server_seq INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_plans_seq ON plans(server_seq);

-- 训练周类型。周期模式关闭时统一落到内置 plain（不分周），模型与开启后一致（ADR 0001:12）
CREATE TABLE IF NOT EXISTS week_types (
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
CREATE INDEX IF NOT EXISTS ix_week_types_seq ON week_types(server_seq);

-- 训练计划的动作清单：一份清单，所有训练周类型共享（ADR 0001:14）
CREATE TABLE IF NOT EXISTS plan_exercises (
  id          TEXT PRIMARY KEY,
  plan_id     TEXT NOT NULL REFERENCES plans(id),
  exercise_id TEXT NOT NULL REFERENCES exercises(id),
  position    INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT,
  server_seq  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_plan_exercises_plan ON plan_exercises(plan_id, position);
CREATE INDEX IF NOT EXISTS ix_plan_exercises_seq  ON plan_exercises(server_seq);

-- 正交预设：同一 plan_exercise 在每个训练周类型下各一套目标组数 / 次数 / 休息时长
CREATE TABLE IF NOT EXISTS plan_exercise_targets (
  id               TEXT PRIMARY KEY,
  plan_exercise_id TEXT NOT NULL REFERENCES plan_exercises(id),
  week_type_id     TEXT NOT NULL REFERENCES week_types(id),
  target_sets      INTEGER,                        -- 目标正式组数（不含热身组）
  target_reps      INTEGER,                        -- 目标次数（单侧动作为每侧次数）
  rest_seconds     INTEGER,                        -- 该训练周类型下默认组间休息
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT,
  server_seq       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_targets ON plan_exercise_targets(plan_exercise_id, week_type_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_targets_seq ON plan_exercise_targets(server_seq);

-- 训练阶段：增肌 / 减脂，可空；与训练周类型相互独立（GLOSSARY.md:43-45）
CREATE TABLE IF NOT EXISTS training_phases (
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
CREATE INDEX IF NOT EXISTS ix_phases_seq ON training_phases(server_seq);

-- 训练日志：进行中 / 已完成；plan_id 可空 = 空白开练
CREATE TABLE IF NOT EXISTS workout_sessions (
  id            TEXT PRIMARY KEY,
  plan_id       TEXT REFERENCES plans(id),
  week_type_id  TEXT REFERENCES week_types(id),    -- 本次实际套用的训练周类型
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
CREATE INDEX IF NOT EXISTS ix_sessions_date ON workout_sessions(local_date);
CREATE INDEX IF NOT EXISTS ix_sessions_seq  ON workout_sessions(server_seq);

-- 当日快照：开练时从「训练计划 + 训练周类型」生成；当天改动只落在这里，不反向写模板（ADR 0001:15）
CREATE TABLE IF NOT EXISTS session_exercises (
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
CREATE INDEX IF NOT EXISTS ix_session_exercises_session ON session_exercises(session_id, position);
CREATE INDEX IF NOT EXISTS ix_session_exercises_seq     ON session_exercises(server_seq);

-- 训练组：同时存目标次数与实际执行，用于区分「按计划完成」与「偏离计划」（ADR 0001:21）
CREATE TABLE IF NOT EXISTS workout_sets (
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
CREATE INDEX IF NOT EXISTS ix_sets_session  ON workout_sets(session_id, set_index);
CREATE INDEX IF NOT EXISTS ix_sets_exercise ON workout_sets(exercise_id, completed_at);
CREATE INDEX IF NOT EXISTS ix_sets_seq      ON workout_sets(server_seq);

-- 同步状态：仅本地，不参与同步
CREATE TABLE IF NOT EXISTS sync_state (
  key   TEXT PRIMARY KEY,   -- device_id / last_pull_seq / last_push_at / sync_enabled
  value TEXT
);

-- 应用设置：仅本地，不参与同步（含重启后恢复倒计时所需的运行态）
CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,   -- cycle_mode_enabled / current_week_type_id / active_phase_id /
  value TEXT                -- active_session_id / rest_end_timestamp / rest_session_id
);
`;

/** v1 迁移完整 SQL：建表 + 索引 + 内置训练周类型 */
export const V1_MIGRATION_SQL = `${V1_SCHEMA_TABLES_SQL}\n${V1_WEEK_TYPE_SEED_SQL}\n`;

/**
 * v2 迁移（M2）：训练计划归档标记、同次数重量继承索引、训练日志按训练周类型索引、
 * 周期模式开关的默认值（默认关闭）。
 * 注意：仅给 plans 增加 is_archived，模板相关表仍不得出现任何重量列（ADR 0001:14）。
 */
export const V2_MIGRATION_SQL = `
ALTER TABLE plans ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS ix_sets_inheritance ON workout_sets(exercise_id, set_type, is_completed, completed_at DESC);
CREATE INDEX IF NOT EXISTS ix_sessions_week_type ON workout_sessions(week_type_id, status, started_at DESC);
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('cycle_mode_enabled', '0');
`;

/**
 * v3 迁移（M3）：统计 / 训练日历 / 单动作历史查询索引。
 * - ix_sessions_calendar：按月范围扫描未删除训练日志并按 local_date 分组（覆盖 id / title / started_at）；
 * - ix_sets_session_working：从训练日志回表训练组时直接命中「正式组 + 已完成 + 未软删除」过滤；
 * - ix_sets_exercise_history：单动作历史查询按 (exercise_id, is_completed, deleted_at) 定位训练组。
 * 全部使用 CREATE INDEX IF NOT EXISTS，可平滑升级已存在的 v1 / v2 库。
 */
export const V3_MIGRATION_SQL = `
CREATE INDEX IF NOT EXISTS ix_sessions_calendar
  ON workout_sessions(local_date, started_at, id, title) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_sets_session_working
  ON workout_sets(session_id, set_type, is_completed, deleted_at);
CREATE INDEX IF NOT EXISTS ix_sets_exercise_history
  ON workout_sets(exercise_id, is_completed, deleted_at, session_id);
`;

/**
 * v4 迁移：本地诊断日志表（轻量滚动保留最新 800 条）。
 * 仅本地诊断使用，不属于业务备份白名单（backup.ts 不导出本表）。
 * 严禁写入口令 / 邀请码等敏感内容。
 */
export const V4_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS diagnostic_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  level      TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info','warn','error')),
  event      TEXT NOT NULL,
  message    TEXT,
  detail     TEXT
);
CREATE INDEX IF NOT EXISTS ix_diagnostic_logs_created
  ON diagnostic_logs(id DESC);
`;

/**
 * v5 迁移：补齐按动作查训练快照、按训练快照查训练组的缺失复合索引。
 * 使用非部分复合索引（含 deleted_at），同时覆盖带/不带 deleted_at IS NULL 的查询。
 * 全部使用 CREATE INDEX IF NOT EXISTS，可平滑升级已存在的 v1~v4 库。
 */
export const V5_MIGRATION_SQL = `
CREATE INDEX IF NOT EXISTS ix_session_exercises_exercise
  ON session_exercises(exercise_id, deleted_at, session_id);
CREATE INDEX IF NOT EXISTS ix_sets_session_exercise
  ON workout_sets(session_exercise_id, deleted_at, set_index);
`;

/** 模板相关表：不得出现任何重量列 */
export const TEMPLATE_TABLE_NAMES = ['plans', 'plan_exercises', 'plan_exercise_targets'] as const;

/** v1 应存在的全部表 */
export const V1_TABLE_NAMES = [
  'exercises',
  'plans',
  'week_types',
  'plan_exercises',
  'plan_exercise_targets',
  'training_phases',
  'workout_sessions',
  'session_exercises',
  'workout_sets',
  'sync_state',
  'app_settings',
] as const;

/** 仅本地诊断使用的表，不属于业务备份白名单 */
export const LOCAL_DIAGNOSTIC_TABLE_NAMES = ['diagnostic_logs'] as const;
