import { CURRENT_SCHEMA_VERSION } from '../db/migrations';

/**
 * JSON 全量备份的纯领域逻辑：类型、表结构白名单、严格解析校验与 LWW 冲突判定。
 * 不依赖数据库 / React Native，可在 Node 环境直接单测；仓储层负责 IO 与事务。
 *
 * 设计约束：
 * - 只导出业务表（不含 sync_state，也不导出任何敏感 app_settings 键）；
 * - 导出 / 导入使用 SQLite 真实 snake_case 列名，与 src/db/schema.ts 严格一致；
 * - 模板相关表（plans / plan_exercises / plan_exercise_targets）不含任何重量列（ADR 0001）。
 */

/** 全量备份覆盖的表，顺序即外键依赖顺序（父表在前，导入按此顺序写入） */
export const FULL_BACKUP_TABLES = [
  'exercises',
  'plans',
  'week_types',
  'plan_exercises',
  'plan_exercise_targets',
  'training_phases',
  'workout_sessions',
  'session_exercises',
  'workout_sets',
  'app_settings',
] as const;

export type FullBackupTableName = (typeof FULL_BACKUP_TABLES)[number];

export type BackupValue = string | number | null;
export type BackupRow = Record<string, BackupValue>;
export type BackupTables = Record<FullBackupTableName, BackupRow[]>;

export interface FullBackupPayload {
  kind: 'full_backup';
  schema_version: number;
  exported_at: string;
  tables: BackupTables;
}

/** 敏感设置键黑名单模式：任何含 token / password / invite / secret 的键绝不导出 */
export const SENSITIVE_SETTING_KEY_PATTERN =
  /(token|password|passwd|pwd|invite|secret|credential|api[_-]?key|sync_state)/i;

/**
 * app_settings 的白名单导出键（与 src/db/repositories/settingsRepo.ts 的 SETTING_KEYS 保持一致）。
 * 仅导出这些非敏感且跨设备有意义的持久化设置项；
 * 绝不包括 sync_state、任何凭据类键，以及仅限当前设备的临时运行态（进行中会话 / 倒计时等）。
 */
export const APP_SETTINGS_EXPORT_WHITELIST = [
  'cycle_mode_enabled',
  'current_week_type_id',
  'week_type_confirmed_week',
  'cycle_sequence',
  'cycle_sequence_index',
  'cycle_index',
  'custom_cycle_presets',
  'active_phase_id',
  'auto_open_rest_modal',
  'inactivity_timeout_minutes',
] as const;

/**
 * 旧版备份可能携带的纯本地运行态键：导入时静默跳过，
 * 确保历史 JSON 备份仍可平滑恢复，同时不会把过期的倒计时或进行中会话串入目标设备。
 */
export const LEGACY_IGNORED_APP_SETTING_KEYS = [
  'active_session_id',
  'rest_end_timestamp',
  'rest_start_timestamp',
  'rest_session_id',
  'rest_session_exercise_id',
  'active_skipped_exercise_ids',
  'active_adhoc_exercise_ids',
  'plan_sync_state',
] as const;

const APP_SETTINGS_EXPORT_WHITELIST_SET: ReadonlySet<string> = new Set<string>(
  APP_SETTINGS_EXPORT_WHITELIST
);

const LEGACY_IGNORED_APP_SETTING_KEYS_SET: ReadonlySet<string> = new Set<string>(
  LEGACY_IGNORED_APP_SETTING_KEYS
);

export function isSensitiveSettingKey(key: string): boolean {
  return SENSITIVE_SETTING_KEY_PATTERN.test(key);
}

/** 是否可以写入导出文件的 app_settings 键（白名单 + 非敏感） */
export function isExportableSettingKey(key: string): boolean {
  return APP_SETTINGS_EXPORT_WHITELIST_SET.has(key) && !isSensitiveSettingKey(key);
}

export const MUSCLE_GROUP_VALUES = ['胸', '背', '肩', '腿', '手臂', '核心', '全身'] as const;
export const TRACKING_TYPE_VALUES = ['weight_reps', 'duration', 'assist_reps'] as const;
export const SET_TYPE_VALUES = ['normal', 'warmup'] as const;
export const SESSION_STATUS_VALUES = ['active', 'done'] as const;
export const TRAINING_PHASE_KIND_VALUES = ['bodybuilding', 'cutting', 'custom'] as const;
export const WEEK_TYPE_CODE_VALUES = ['plain', 'strength', 'endurance', 'deload'] as const;

type ColumnKind = 'string' | 'integer' | 'number' | 'flag' | 'enum';

interface BackupColumnSpec {
  kind: ColumnKind;
  nullable?: boolean;
  required?: boolean;
  defaultValue?: BackupValue;
  enumValues?: readonly string[];
  nonEmpty?: boolean;
}

interface BackupTableSpec {
  primaryKey: 'id' | 'key';
  columns: Record<string, BackupColumnSpec>;
}

const REQUIRED_TEXT: BackupColumnSpec = {
  kind: 'string',
  required: true,
  nonEmpty: true,
};

const REQUIRED_TIMESTAMP: BackupColumnSpec = {
  kind: 'string',
  required: true,
  nonEmpty: true,
};

const OPTIONAL_TEXT: BackupColumnSpec = {
  kind: 'string',
  nullable: true,
  defaultValue: null,
};

const OPTIONAL_NONEMPTY_TEXT: BackupColumnSpec = {
  kind: 'string',
  nullable: true,
  nonEmpty: true,
  defaultValue: null,
};

const OPTIONAL_INTEGER: BackupColumnSpec = {
  kind: 'integer',
  nullable: true,
  defaultValue: null,
};

const REQUIRED_INTEGER: BackupColumnSpec = {
  kind: 'integer',
  required: true,
};

const FLAG_COLUMN: BackupColumnSpec = {
  kind: 'flag',
  defaultValue: 0,
};

const TIMESTAMP_COLUMN: BackupColumnSpec = {
  kind: 'string',
  nullable: true,
  nonEmpty: true,
  defaultValue: null,
};

const SERVER_SEQ_COLUMN: BackupColumnSpec = {
  kind: 'integer',
  defaultValue: 0,
};

function enumColumn(
  enumValues: readonly string[],
  options: { nullable?: boolean; required?: boolean; defaultValue?: BackupValue } = {}
): BackupColumnSpec {
  return {
    kind: 'enum',
    enumValues,
    nullable: options.nullable,
    required: options.required,
    defaultValue: options.defaultValue,
  };
}

/**
 * 每表的真实列定义与核心必填校验规则。
 * 非核心列允许缺省（按 schema 默认值补齐），但只要出现就必须类型正确；未知列直接拒绝。
 */
const BACKUP_TABLE_SPECS: Record<FullBackupTableName, BackupTableSpec> = {
  exercises: {
    primaryKey: 'id',
    columns: {
      id: REQUIRED_TEXT,
      name: REQUIRED_TEXT,
      muscle_group: enumColumn(MUSCLE_GROUP_VALUES, { required: true }),
      tracking_type: enumColumn(TRACKING_TYPE_VALUES, { required: true }),
      is_unilateral: FLAG_COLUMN,
      default_rest_seconds: OPTIONAL_INTEGER,
      is_archived: FLAG_COLUMN,
      sort_order: { kind: 'integer', defaultValue: 0 },
      created_at: REQUIRED_TIMESTAMP,
      updated_at: REQUIRED_TIMESTAMP,
      deleted_at: OPTIONAL_NONEMPTY_TEXT,
      server_seq: SERVER_SEQ_COLUMN,
    },
  },
  plans: {
    primaryKey: 'id',
    columns: {
      id: REQUIRED_TEXT,
      name: REQUIRED_TEXT,
      note: OPTIONAL_TEXT,
      is_archived: FLAG_COLUMN,
      sort_order: { kind: 'integer', defaultValue: 0 },
      created_at: REQUIRED_TIMESTAMP,
      updated_at: REQUIRED_TIMESTAMP,
      deleted_at: OPTIONAL_NONEMPTY_TEXT,
      server_seq: SERVER_SEQ_COLUMN,
    },
  },
  week_types: {
    primaryKey: 'id',
    columns: {
      id: REQUIRED_TEXT,
      code: REQUIRED_TEXT,
      name: REQUIRED_TEXT,
      is_builtin: FLAG_COLUMN,
      default_rest_seconds: { kind: 'integer', defaultValue: 120 },
      cycle_position: OPTIONAL_INTEGER,
      sort_order: { kind: 'integer', defaultValue: 0 },
      created_at: REQUIRED_TIMESTAMP,
      updated_at: REQUIRED_TIMESTAMP,
      deleted_at: OPTIONAL_NONEMPTY_TEXT,
      server_seq: SERVER_SEQ_COLUMN,
    },
  },
  plan_exercises: {
    primaryKey: 'id',
    columns: {
      id: REQUIRED_TEXT,
      plan_id: REQUIRED_TEXT,
      exercise_id: REQUIRED_TEXT,
      position: REQUIRED_INTEGER,
      created_at: REQUIRED_TIMESTAMP,
      updated_at: REQUIRED_TIMESTAMP,
      deleted_at: OPTIONAL_NONEMPTY_TEXT,
      server_seq: SERVER_SEQ_COLUMN,
    },
  },
  plan_exercise_targets: {
    primaryKey: 'id',
    columns: {
      id: REQUIRED_TEXT,
      plan_exercise_id: REQUIRED_TEXT,
      week_type_id: REQUIRED_TEXT,
      target_sets: OPTIONAL_INTEGER,
      target_reps: OPTIONAL_INTEGER,
      rest_seconds: OPTIONAL_INTEGER,
      created_at: REQUIRED_TIMESTAMP,
      updated_at: REQUIRED_TIMESTAMP,
      deleted_at: OPTIONAL_NONEMPTY_TEXT,
      server_seq: SERVER_SEQ_COLUMN,
    },
  },
  training_phases: {
    primaryKey: 'id',
    columns: {
      id: REQUIRED_TEXT,
      name: REQUIRED_TEXT,
      kind: enumColumn(TRAINING_PHASE_KIND_VALUES, {
        nullable: true,
        defaultValue: null,
      }),
      started_at: TIMESTAMP_COLUMN,
      ended_at: TIMESTAMP_COLUMN,
      created_at: REQUIRED_TIMESTAMP,
      updated_at: REQUIRED_TIMESTAMP,
      deleted_at: OPTIONAL_NONEMPTY_TEXT,
      server_seq: SERVER_SEQ_COLUMN,
    },
  },
  workout_sessions: {
    primaryKey: 'id',
    columns: {
      id: REQUIRED_TEXT,
      plan_id: OPTIONAL_NONEMPTY_TEXT,
      week_type_id: OPTIONAL_NONEMPTY_TEXT,
      phase_id: OPTIONAL_NONEMPTY_TEXT,
      title: OPTIONAL_TEXT,
      status: enumColumn(SESSION_STATUS_VALUES, { required: true }),
      local_date: REQUIRED_TEXT,
      started_at: REQUIRED_TIMESTAMP,
      ended_at: TIMESTAMP_COLUMN,
      note: OPTIONAL_TEXT,
      created_at: REQUIRED_TIMESTAMP,
      updated_at: REQUIRED_TIMESTAMP,
      deleted_at: OPTIONAL_NONEMPTY_TEXT,
      server_seq: SERVER_SEQ_COLUMN,
    },
  },
  session_exercises: {
    primaryKey: 'id',
    columns: {
      id: REQUIRED_TEXT,
      session_id: REQUIRED_TEXT,
      exercise_id: REQUIRED_TEXT,
      position: REQUIRED_INTEGER,
      target_sets: OPTIONAL_INTEGER,
      target_reps: OPTIONAL_INTEGER,
      rest_seconds: OPTIONAL_INTEGER,
      created_at: REQUIRED_TIMESTAMP,
      updated_at: REQUIRED_TIMESTAMP,
      deleted_at: OPTIONAL_NONEMPTY_TEXT,
      server_seq: SERVER_SEQ_COLUMN,
    },
  },
  workout_sets: {
    primaryKey: 'id',
    columns: {
      id: REQUIRED_TEXT,
      session_id: REQUIRED_TEXT,
      session_exercise_id: OPTIONAL_NONEMPTY_TEXT,
      exercise_id: REQUIRED_TEXT,
      set_index: REQUIRED_INTEGER,
      set_type: enumColumn(SET_TYPE_VALUES, { required: true }),
      target_reps: OPTIONAL_INTEGER,
      weight_kg: { kind: 'number', nullable: true, defaultValue: null },
      reps: OPTIONAL_INTEGER,
      duration_seconds: OPTIONAL_INTEGER,
      assist_weight_kg: { kind: 'number', nullable: true, defaultValue: null },
      reps_left: OPTIONAL_INTEGER,
      reps_right: OPTIONAL_INTEGER,
      is_completed: FLAG_COLUMN,
      completed_at: TIMESTAMP_COLUMN,
      created_at: REQUIRED_TIMESTAMP,
      updated_at: REQUIRED_TIMESTAMP,
      deleted_at: OPTIONAL_NONEMPTY_TEXT,
      server_seq: SERVER_SEQ_COLUMN,
    },
  },
  app_settings: {
    primaryKey: 'key',
    columns: {
      key: REQUIRED_TEXT,
      value: { kind: 'string', nullable: true, defaultValue: null },
    },
  },
};

/** 各表固定导出 / 导入列顺序（与 SQLite 真实列名一致） */
export const BACKUP_TABLE_COLUMNS: Record<FullBackupTableName, readonly string[]> = {
  exercises: Object.keys(BACKUP_TABLE_SPECS.exercises.columns),
  plans: Object.keys(BACKUP_TABLE_SPECS.plans.columns),
  week_types: Object.keys(BACKUP_TABLE_SPECS.week_types.columns),
  plan_exercises: Object.keys(BACKUP_TABLE_SPECS.plan_exercises.columns),
  plan_exercise_targets: Object.keys(BACKUP_TABLE_SPECS.plan_exercise_targets.columns),
  training_phases: Object.keys(BACKUP_TABLE_SPECS.training_phases.columns),
  workout_sessions: Object.keys(BACKUP_TABLE_SPECS.workout_sessions.columns),
  session_exercises: Object.keys(BACKUP_TABLE_SPECS.session_exercises.columns),
  workout_sets: Object.keys(BACKUP_TABLE_SPECS.workout_sets.columns),
  app_settings: Object.keys(BACKUP_TABLE_SPECS.app_settings.columns),
};

export const BACKUP_TABLE_PRIMARY_KEYS: Record<FullBackupTableName, 'id' | 'key'> = {
  exercises: 'id',
  plans: 'id',
  week_types: 'id',
  plan_exercises: 'id',
  plan_exercise_targets: 'id',
  training_phases: 'id',
  workout_sessions: 'id',
  session_exercises: 'id',
  workout_sets: 'id',
  app_settings: 'key',
};

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeJsonError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 各表预计算的 [列名, 规范] 数组，避免导入万级行时重复分配 Object.entries */
const BACKUP_TABLE_COLUMN_ENTRIES: Record<
  FullBackupTableName,
  readonly (readonly [string, BackupColumnSpec])[]
> = {
  exercises: Object.entries(BACKUP_TABLE_SPECS.exercises.columns),
  plans: Object.entries(BACKUP_TABLE_SPECS.plans.columns),
  week_types: Object.entries(BACKUP_TABLE_SPECS.week_types.columns),
  plan_exercises: Object.entries(BACKUP_TABLE_SPECS.plan_exercises.columns),
  plan_exercise_targets: Object.entries(BACKUP_TABLE_SPECS.plan_exercise_targets.columns),
  training_phases: Object.entries(BACKUP_TABLE_SPECS.training_phases.columns),
  workout_sessions: Object.entries(BACKUP_TABLE_SPECS.workout_sessions.columns),
  session_exercises: Object.entries(BACKUP_TABLE_SPECS.session_exercises.columns),
  workout_sets: Object.entries(BACKUP_TABLE_SPECS.workout_sets.columns),
  app_settings: Object.entries(BACKUP_TABLE_SPECS.app_settings.columns),
};

const HAS_OWN = Object.prototype.hasOwnProperty;

function fieldErrorPrefix(
  table: FullBackupTableName,
  rowNumber: number,
  column: string
): string {
  return `备份表 ${table} 第 ${rowNumber} 行字段 ${column}`;
}

function validateColumnValue(
  table: FullBackupTableName,
  rowNumber: number,
  column: string,
  rawValue: unknown,
  spec: BackupColumnSpec
): BackupValue {
  if (rawValue === null || rawValue === undefined) {
    if (spec.nullable) {
      return null;
    }
    throw new Error(`${fieldErrorPrefix(table, rowNumber, column)} 不能为空`);
  }

  switch (spec.kind) {
    case 'string': {
      if (typeof rawValue !== 'string') {
        throw new Error(`${fieldErrorPrefix(table, rowNumber, column)} 必须是字符串`);
      }
      if (spec.nonEmpty && rawValue.trim() === '') {
        throw new Error(`${fieldErrorPrefix(table, rowNumber, column)} 不能是空字符串`);
      }
      return rawValue;
    }
    case 'integer': {
      if (typeof rawValue !== 'number' || !Number.isInteger(rawValue)) {
        throw new Error(`${fieldErrorPrefix(table, rowNumber, column)} 必须是整数`);
      }
      return rawValue;
    }
    case 'number': {
      if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
        throw new Error(`${fieldErrorPrefix(table, rowNumber, column)} 必须是有限数字`);
      }
      return rawValue;
    }
    case 'flag': {
      if (rawValue === true || rawValue === 1) {
        return 1;
      }
      if (rawValue === false || rawValue === 0) {
        return 0;
      }
      throw new Error(
        `${fieldErrorPrefix(table, rowNumber, column)} 必须是 0 / 1 或布尔值`
      );
    }
    case 'enum': {
      if (typeof rawValue !== 'string' || !spec.enumValues?.includes(rawValue)) {
        throw new Error(
          `${fieldErrorPrefix(table, rowNumber, column)} 取值非法（允许：${(spec.enumValues ?? []).join(' / ')}）`
        );
      }
      return rawValue;
    }
  }
  throw new Error(`${fieldErrorPrefix(table, rowNumber, column)} 类型不受支持`);
}

function validateBackupRow(
  table: FullBackupTableName,
  rawRow: unknown,
  rowNumber: number
): BackupRow {
  if (!isPlainObject(rawRow)) {
    throw new Error(`备份表 ${table} 第 ${rowNumber} 行必须是对象`);
  }

  const columnsSpec = BACKUP_TABLE_SPECS[table].columns;
  for (const key in rawRow) {
    if (HAS_OWN.call(rawRow, key) && !HAS_OWN.call(columnsSpec, key)) {
      throw new Error(`备份表 ${table} 第 ${rowNumber} 行包含未知字段：${key}`);
    }
  }

  const normalized: BackupRow = {};
  const entries = BACKUP_TABLE_COLUMN_ENTRIES[table];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const column = entry[0];
    const columnSpec = entry[1];
    if (!HAS_OWN.call(rawRow, column)) {
      if (columnSpec.required) {
        throw new Error(`备份表 ${table} 第 ${rowNumber} 行缺少必填字段：${column}`);
      }
      normalized[column] = columnSpec.defaultValue ?? null;
      continue;
    }
    normalized[column] = validateColumnValue(
      table,
      rowNumber,
      column,
      rawRow[column],
      columnSpec
    );
  }
  return normalized;
}

function validateTableRows(
  table: FullBackupTableName,
  rawRows: unknown
): BackupRow[] {
  if (!Array.isArray(rawRows)) {
    throw new Error(`备份文件的 tables.${table} 必须是数组`);
  }

  const rows: BackupRow[] = [];
  const primaryKey = BACKUP_TABLE_PRIMARY_KEYS[table];
  const seenPrimaryKeys = new Set<string>();

  for (let index = 0; index < rawRows.length; index += 1) {
    const row = validateBackupRow(table, rawRows[index], index + 1);
    const key = String(row[primaryKey]);
    if (seenPrimaryKeys.has(key)) {
      throw new Error(`备份表 ${table} 存在重复 ${primaryKey}：${key}`);
    }
    seenPrimaryKeys.add(key);

    if (table === 'app_settings') {
      const settingKey = String(row.key);
      if (isSensitiveSettingKey(settingKey)) {
        throw new Error(`备份文件包含敏感设置项，已拒绝：${settingKey}`);
      }
      if (LEGACY_IGNORED_APP_SETTING_KEYS_SET.has(settingKey)) {
        continue;
      }
      if (!APP_SETTINGS_EXPORT_WHITELIST_SET.has(settingKey)) {
        throw new Error(`备份文件包含未知设置项：${settingKey}`);
      }
    }

    rows.push(row);
  }

  if (table === 'week_types') {
    const seenCodes = new Set<string>();
    for (const row of rows) {
      const code = String(row.code);
      if (seenCodes.has(code)) {
        throw new Error(`备份表 week_types 存在重复 code：${code}`);
      }
      seenCodes.add(code);
    }
  }

  if (table === 'plan_exercise_targets') {
    const seenActivePairs = new Set<string>();
    for (const row of rows) {
      if (row.deleted_at != null) {
        continue;
      }
      const pair = `${String(row.plan_exercise_id)}\u0000${String(row.week_type_id)}`;
      if (seenActivePairs.has(pair)) {
        throw new Error(
          `备份表 plan_exercise_targets 存在重复的 (plan_exercise_id, week_type_id) 未删除目标`
        );
      }
      seenActivePairs.add(pair);
    }
  }

  return rows;
}

/**
 * 严格校验已解析的备份对象（不触碰数据库）：
 * 校验 kind / schema_version / exported_at / tables 覆盖、每行字段类型与核心必填字段、
 * 主键唯一性与 app_settings 白名单。返回补齐默认值后的规范化副本。
 */
export function validateBackupPayload(raw: unknown): FullBackupPayload {
  if (!isPlainObject(raw)) {
    throw new Error('备份文件顶层必须是 JSON 对象');
  }

  const allowedTopKeys = ['kind', 'schema_version', 'exported_at', 'tables'];
  for (const key of Object.keys(raw)) {
    if (!allowedTopKeys.includes(key)) {
      throw new Error(`备份文件包含未知字段：${key}`);
    }
  }
  for (const requiredKey of allowedTopKeys) {
    if (!Object.prototype.hasOwnProperty.call(raw, requiredKey)) {
      throw new Error(`备份文件缺少必填字段：${requiredKey}`);
    }
  }

  if (raw.kind !== 'full_backup') {
    if (raw.kind === 'template') {
      throw new Error('这是训练计划模板文件，请使用模板导入功能');
    }
    throw new Error(`备份文件 kind 必须为 "full_backup"，当前为：${String(raw.kind)}`);
  }

  if (
    typeof raw.schema_version !== 'number' ||
    !Number.isInteger(raw.schema_version) ||
    raw.schema_version < 1 ||
    raw.schema_version > CURRENT_SCHEMA_VERSION
  ) {
    throw new Error(
      `备份文件 schema_version 不受支持：${String(raw.schema_version)}（当前支持 1..${CURRENT_SCHEMA_VERSION}）`
    );
  }

  if (typeof raw.exported_at !== 'string' || raw.exported_at.trim() === '') {
    throw new Error('备份文件缺少合法的 exported_at（ISO 时间字符串）');
  }
  if (Number.isNaN(Date.parse(raw.exported_at))) {
    throw new Error('备份文件的 exported_at 不是合法的 ISO 时间字符串');
  }

  if (!isPlainObject(raw.tables)) {
    throw new Error('备份文件的 tables 必须是对象');
  }
  const rawTables = raw.tables;
  for (const key of Object.keys(rawTables)) {
    if (!(FULL_BACKUP_TABLES as readonly string[]).includes(key)) {
      if (key === 'sync_state') {
        throw new Error('备份文件不得包含 sync_state 表');
      }
      throw new Error(`备份文件包含未知数据表：${key}`);
    }
  }
  for (const table of FULL_BACKUP_TABLES) {
    if (!Object.prototype.hasOwnProperty.call(rawTables, table)) {
      throw new Error(`备份文件缺少数据表：${table}`);
    }
  }

  const tables = {} as BackupTables;
  for (const table of FULL_BACKUP_TABLES) {
    tables[table] = validateTableRows(table, rawTables[table]);
  }

  return {
    kind: 'full_backup',
    schema_version: raw.schema_version,
    exported_at: raw.exported_at,
    tables,
  };
}

/**
 * 解析并严格校验备份 JSON 文本。
 * 非法 / 半截 JSON 或字段不合法时抛出带中文说明的 Error，绝不触碰数据库。
 */
export function parseAndValidateBackup(rawText: string): FullBackupPayload {
  if (typeof rawText !== 'string' || rawText.replace(/^\uFEFF/, '').trim() === '') {
    throw new Error('备份文件内容为空，无法解析');
  }
  const normalizedText = rawText.replace(/^\uFEFF/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(normalizedText);
  } catch (error) {
    throw new Error(
      `备份文件不是合法的 JSON（可能内容不完整或已损坏）：${describeJsonError(error)}`
    );
  }
  return validateBackupPayload(parsed);
}

/* -------------------------------------------------------------------------------------------------
 * LWW 冲突判定（导入与预览共用，保证预览统计与实际写入完全一致）
 * ----------------------------------------------------------------------------------------------- */

export type BackupImportAction = 'insert' | 'update' | 'skip';

export interface BackupLocalEntityState {
  updatedAt: string;
  deletedAt: string | null;
}

export interface BackupIncomingEntityState {
  updated_at: string;
  deleted_at: string | null;
}

/** 比较两个 ISO 时间戳；无法解析时回退到字符串字典序 */
export function compareIsoTimestamps(left: string, right: string): number {
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs)) {
    return leftMs - rightMs;
  }
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/**
 * 单表实体导入冲突策略：
 * - 本地不存在 → 新增（含软删除墓碑，保证导出→清库→导入→再导出对拍一致）；
 * - 本地 deleted_at 非空且导入记录未删除 → 忽略，绝不复活软删除记录；
 * - 其余同 id 冲突按 updated_at LWW：导入更新（严格大于）才覆盖；
 *   - 本地未删除 + 导入已删除：导入更新时覆盖为墓碑，否则保持本地；
 *   - 双方均已删除：按 LWW 决定是否覆盖墓碑字段。
 */
export function decideBackupEntityAction(
  local: BackupLocalEntityState | undefined,
  incoming: BackupIncomingEntityState
): BackupImportAction {
  if (!local) {
    return 'insert';
  }
  if (local.deletedAt != null && incoming.deleted_at == null) {
    return 'skip';
  }
  if (compareIsoTimestamps(incoming.updated_at, local.updatedAt) > 0) {
    return 'update';
  }
  return 'skip';
}

/** app_settings 无 updated_at / deleted_at：按主键 key 覆盖，值相同则忽略 */
export function decideBackupSettingAction(
  localValue: string | null | undefined,
  incomingValue: string | null
): BackupImportAction {
  if (localValue === undefined) {
    return 'insert';
  }
  return localValue === incomingValue ? 'skip' : 'update';
}
