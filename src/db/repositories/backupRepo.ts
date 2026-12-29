import type { SQLiteDatabase } from 'expo-sqlite';

import {
  BACKUP_TABLE_COLUMNS,
  BACKUP_TABLE_PRIMARY_KEYS,
  FULL_BACKUP_TABLES,
  compareIsoTimestamps,
  decideBackupEntityAction,
  decideBackupSettingAction,
  isExportableSettingKey,
  parseAndValidateBackup,
  validateBackupPayload,
  type BackupImportAction,
  type BackupLocalEntityState,
  type BackupRow,
  type BackupTables,
  type BackupValue,
  type FullBackupPayload,
  type FullBackupTableName,
} from '../../domain/backup';
import { CURRENT_SCHEMA_VERSION } from '../migrations';
import { getDatabase, withTransactionAsync } from '../database';
import { nowIso } from '../ids';

export { parseAndValidateBackup, validateBackupPayload };
export type { FullBackupPayload, FullBackupTableName };

/**
 * JSON 全量备份 Repository：
 * - 导出：10 张业务表白名单导出，app_settings 仅导出非敏感白名单键，绝不触碰 sync_state；
 * - 预览 / 导入：单事务内按外键顺序写入，事务内一次性加载各表已有 id/updated_at/deleted_at 建内存 Map，
 *   避免逐行 SELECT；同 id 走 LWW 且软删除墓碑绝不复活；
 * - 清库：单事务按外键逆序清空业务表，供「导出→清库→导入→再导出」对拍测试使用。
 */

export interface BackupTablePreview {
  table: FullBackupTableName;
  incomingCount: number;
  localCount: number;
  insertCount: number;
  updateCount: number;
  skipCount: number;
}

export interface BackupPreviewSummary {
  kind: 'full_backup';
  schemaVersion: number;
  exportedAt: string;
  tables: BackupTablePreview[];
  totalIncoming: number;
  totalLocal: number;
  totalInsert: number;
  totalUpdate: number;
  totalSkip: number;
}

export interface BackupImportTableResult {
  table: FullBackupTableName;
  inserted: number;
  updated: number;
  skipped: number;
}

export interface BackupImportResult {
  schemaVersion: number;
  exportedAt: string;
  inserted: number;
  updated: number;
  skipped: number;
  tables: BackupImportTableResult[];
}

function toBackupValue(value: unknown): BackupValue {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return value;
  }
  if (typeof value === 'bigint') {
    return Number(value);
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  return String(value);
}

function pickRowValues(
  raw: Record<string, unknown>,
  columns: readonly string[]
): BackupRow {
  const row: BackupRow = {};
  for (const column of columns) {
    row[column] = toBackupValue(raw[column]);
  }
  return row;
}

/**
 * 导出完整备份：覆盖 10 张业务表，按主键排序便于对比；
 * app_settings 只导出白名单内的非敏感键，绝不含 sync_state 或 token/password/invite/secret。
 */
export async function exportFullBackup(db?: SQLiteDatabase): Promise<FullBackupPayload> {
  const database = db ?? (await getDatabase());
  const tables = {} as BackupTables;

  for (const table of FULL_BACKUP_TABLES) {
    const columns = BACKUP_TABLE_COLUMNS[table];
    const primaryKey = BACKUP_TABLE_PRIMARY_KEYS[table];

    if (table === 'app_settings') {
      const rows = await database.getAllAsync<{ key: string; value: string | null }>(
        'SELECT key, value FROM app_settings ORDER BY key ASC'
      );
      tables.app_settings = rows
        .filter((row) => isExportableSettingKey(row.key))
        .map((row) => ({ key: row.key, value: row.value ?? null }));
      continue;
    }

    const rows = await database.getAllAsync<Record<string, unknown>>(
      `SELECT ${columns.join(', ')} FROM ${table} ORDER BY ${primaryKey} ASC`
    );
    tables[table] = rows.map((row) => pickRowValues(row, columns));
  }

  return {
    kind: 'full_backup',
    schema_version: CURRENT_SCHEMA_VERSION,
    exported_at: nowIso(),
    tables,
  };
}

function resolvePayload(payload: unknown): FullBackupPayload {
  if (typeof payload === 'string') {
    return parseAndValidateBackup(payload);
  }
  return validateBackupPayload(payload);
}

/** 一次查询加载整表本地实体状态（id / updated_at / deleted_at），供 LWW 判定使用 */
async function loadLocalEntityStates(
  database: SQLiteDatabase,
  table: Exclude<FullBackupTableName, 'app_settings'>
): Promise<Map<string, BackupLocalEntityState>> {
  const rows = await database.getAllAsync<{
    id: string;
    updated_at: string;
    deleted_at: string | null;
  }>(`SELECT id, updated_at, deleted_at FROM ${table}`);
  const map = new Map<string, BackupLocalEntityState>();
  for (const row of rows) {
    map.set(row.id, {
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at ?? null,
    });
  }
  return map;
}

async function loadLocalSettingValues(
  database: SQLiteDatabase
): Promise<Map<string, string | null>> {
  const rows = await database.getAllAsync<{ key: string; value: string | null }>(
    'SELECT key, value FROM app_settings'
  );
  const map = new Map<string, string | null>();
  for (const row of rows) {
    map.set(row.key, row.value ?? null);
  }
  return map;
}

interface LocalWeekTypeState extends BackupLocalEntityState {
  id: string;
  code: string;
}

interface LocalTargetActiveState {
  id: string;
  updatedAt: string;
}

interface TargetSoftDelete {
  id: string;
  deletedAt: string;
  updatedAt: string;
}

async function loadLocalWeekTypeStates(
  database: SQLiteDatabase
): Promise<{
  byId: Map<string, BackupLocalEntityState>;
  byCode: Map<string, LocalWeekTypeState>;
}> {
  const rows = await database.getAllAsync<{
    id: string;
    code: string;
    updated_at: string;
    deleted_at: string | null;
  }>('SELECT id, code, updated_at, deleted_at FROM week_types');
  const byId = new Map<string, BackupLocalEntityState>();
  const byCode = new Map<string, LocalWeekTypeState>();
  for (const row of rows) {
    const state: LocalWeekTypeState = {
      id: row.id,
      code: row.code,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at ?? null,
    };
    byId.set(row.id, state);
    byCode.set(row.code, state);
  }
  return { byId, byCode };
}

function targetPairKey(planExerciseId: BackupValue, weekTypeId: BackupValue): string {
  return `${String(planExerciseId)}\u0000${String(weekTypeId)}`;
}

async function loadLocalTargetStates(
  database: SQLiteDatabase
): Promise<{
  byId: Map<string, BackupLocalEntityState>;
  activeByPair: Map<string, LocalTargetActiveState>;
}> {
  const rows = await database.getAllAsync<{
    id: string;
    plan_exercise_id: string;
    week_type_id: string;
    updated_at: string;
    deleted_at: string | null;
  }>(
    'SELECT id, plan_exercise_id, week_type_id, updated_at, deleted_at FROM plan_exercise_targets'
  );
  const byId = new Map<string, BackupLocalEntityState>();
  const activeByPair = new Map<string, LocalTargetActiveState>();
  for (const row of rows) {
    byId.set(row.id, {
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at ?? null,
    });
    if (row.deleted_at == null) {
      activeByPair.set(targetPairKey(row.plan_exercise_id, row.week_type_id), {
        id: row.id,
        updatedAt: row.updated_at,
      });
    }
  }
  return { byId, activeByPair };
}

function remapWeekTypeId(
  value: BackupValue,
  remap: ReadonlyMap<string, string>
): BackupValue {
  if (typeof value !== 'string' || remap.size === 0) {
    return value;
  }
  return remap.get(value) ?? value;
}

function remapSettingValue(
  key: string,
  value: BackupValue,
  remap: ReadonlyMap<string, string>
): BackupValue {
  if (typeof value !== 'string' || remap.size === 0) {
    return value;
  }
  if (key === 'current_week_type_id') {
    return remap.get(value) ?? value;
  }
  if (key === 'cycle_sequence') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return JSON.stringify(
            parsed.map((item) =>
              typeof item === 'string' ? (remap.get(item) ?? item) : item
            )
          );
        }
      } catch {
        // 非合法 JSON 时按逗号分隔处理
      }
    }
    if (trimmed.length === 0) {
      return value;
    }
    return trimmed
      .split(',')
      .map((part) => {
        const id = part.trim();
        return remap.get(id) ?? id;
      })
      .join(',');
  }
  if (key === 'custom_cycle_presets') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return JSON.stringify(
          parsed.map((item) => {
            if (item != null && typeof item === 'object' && Array.isArray((item as Record<string, unknown>).sequence)) {
              const record = item as Record<string, unknown>;
              return {
                ...record,
                sequence: (record.sequence as unknown[]).map((entry) =>
                  typeof entry === 'string' ? (remap.get(entry) ?? entry) : entry
                ),
              };
            }
            return item;
          })
        );
      }
    } catch {
      return value;
    }
  }
  return value;
}

interface TableClassification {
  preview: BackupTablePreview;
  inserts: BackupRow[];
  updates: BackupRow[];
  targetSoftDeletes: TargetSoftDelete[];
}

const SQLITE_MAX_BIND_PARAMS = 900;

function buildBatchInsertSql(table: FullBackupTableName, rowCount: number): string {
  const columns = BACKUP_TABLE_COLUMNS[table];
  const tuplePlaceholder = `(${columns.map(() => '?').join(', ')})`;
  return `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${Array.from(
    { length: rowCount },
    () => tuplePlaceholder
  ).join(', ')}`;
}

function buildUpdateSql(table: FullBackupTableName): string {
  const columns = BACKUP_TABLE_COLUMNS[table];
  const primaryKey = BACKUP_TABLE_PRIMARY_KEYS[table];
  const updateColumns = columns.filter((column) => column !== primaryKey);
  return `UPDATE ${table} SET ${updateColumns
    .map((column) => `${column} = ?`)
    .join(', ')} WHERE ${primaryKey} = ?`;
}

function rowParams(row: BackupRow, columns: readonly string[]): BackupValue[] {
  return columns.map((column) => row[column] ?? null);
}

async function runBatchInserts(
  database: SQLiteDatabase,
  table: FullBackupTableName,
  rows: readonly BackupRow[]
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  const columns = BACKUP_TABLE_COLUMNS[table];
  const batchSize = Math.max(1, Math.floor(SQLITE_MAX_BIND_PARAMS / columns.length));
  let fullBatchSql: string | null = null;
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const chunk = rows.slice(offset, offset + batchSize);
    const sql =
      chunk.length === batchSize
        ? (fullBatchSql ??= buildBatchInsertSql(table, batchSize))
        : buildBatchInsertSql(table, chunk.length);
    const params: BackupValue[] = [];
    for (const row of chunk) {
      for (const column of columns) {
        params.push(row[column] ?? null);
      }
    }
    await database.runAsync(sql, params);
  }
}

function classifyEntityTable(
  table: Exclude<FullBackupTableName, 'app_settings'>,
  incomingRows: readonly BackupRow[],
  localStates: ReadonlyMap<string, BackupLocalEntityState>
): TableClassification {
  const inserts: BackupRow[] = [];
  const updates: BackupRow[] = [];
  let skipCount = 0;

  for (const row of incomingRows) {
    const id = String(row.id);
    const action: BackupImportAction = decideBackupEntityAction(localStates.get(id), {
      updated_at: String(row.updated_at),
      deleted_at: row.deleted_at == null ? null : String(row.deleted_at),
    });
    if (action === 'insert') {
      inserts.push(row);
    } else if (action === 'update') {
      updates.push(row);
    } else {
      skipCount += 1;
    }
  }

  return {
    preview: {
      table,
      incomingCount: incomingRows.length,
      localCount: localStates.size,
      insertCount: inserts.length,
      updateCount: updates.length,
      skipCount,
    },
    inserts,
    updates,
    targetSoftDeletes: [],
  };
}

/**
 * week_types 跨设备合并：按 id 未命中但按唯一 code 命中本地行时，
 * 建立 incomingId -> localId 重映射，并按 LWW 判定是否覆盖本地行（保持 localId 与 code）。
 */
function classifyWeekTypesTable(
  incomingRows: readonly BackupRow[],
  localById: ReadonlyMap<string, BackupLocalEntityState>,
  localByCode: ReadonlyMap<string, LocalWeekTypeState>,
  weekTypeIdRemap: Map<string, string>
): TableClassification {
  const inserts: BackupRow[] = [];
  const updates: BackupRow[] = [];
  let skipCount = 0;

  for (const row of incomingRows) {
    const id = String(row.id);
    const localByIdState = localById.get(id);
    if (localByIdState) {
      const action = decideBackupEntityAction(localByIdState, {
        updated_at: String(row.updated_at),
        deleted_at: row.deleted_at == null ? null : String(row.deleted_at),
      });
      if (action === 'update') {
        updates.push(row);
      } else {
        skipCount += 1;
      }
      continue;
    }

    const code = String(row.code);
    const localByCodeState = localByCode.get(code);
    if (localByCodeState) {
      weekTypeIdRemap.set(id, localByCodeState.id);
      const action = decideBackupEntityAction(localByCodeState, {
        updated_at: String(row.updated_at),
        deleted_at: row.deleted_at == null ? null : String(row.deleted_at),
      });
      if (action === 'update') {
        updates.push({ ...row, id: localByCodeState.id });
      } else {
        skipCount += 1;
      }
      continue;
    }

    inserts.push(row);
  }

  return {
    preview: {
      table: 'week_types',
      incomingCount: incomingRows.length,
      localCount: localById.size,
      insertCount: inserts.length,
      updateCount: updates.length,
      skipCount,
    },
    inserts,
    updates,
    targetSoftDeletes: [],
  };
}

/**
 * plan_exercise_targets 跨设备合并：
 * 当导入行 id 不存在、自身未软删除、但 (plan_exercise_id, week_type_id) 命中本地活跃行时，
 * 按 updated_at LWW 裁决：导入更新则先软删本地旧行再插入新行，否则跳过保留本地行。
 */
function classifyPlanExerciseTargetsTable(
  incomingRows: readonly BackupRow[],
  localById: ReadonlyMap<string, BackupLocalEntityState>,
  localActiveByPair: Map<string, LocalTargetActiveState>,
  weekTypeIdRemap: ReadonlyMap<string, string>
): TableClassification {
  const inserts: BackupRow[] = [];
  const updates: BackupRow[] = [];
  const targetSoftDeletes: TargetSoftDelete[] = [];
  let skipCount = 0;

  for (const rawRow of incomingRows) {
    const row: BackupRow =
      weekTypeIdRemap.size > 0
        ? {
            ...rawRow,
            week_type_id: remapWeekTypeId(rawRow.week_type_id, weekTypeIdRemap),
          }
        : rawRow;
    const id = String(row.id);
    const localByIdState = localById.get(id);
    if (localByIdState) {
      const action = decideBackupEntityAction(localByIdState, {
        updated_at: String(row.updated_at),
        deleted_at: row.deleted_at == null ? null : String(row.deleted_at),
      });
      if (action === 'update') {
        updates.push(row);
      } else {
        skipCount += 1;
      }
      continue;
    }

    if (row.deleted_at == null) {
      const pair = targetPairKey(row.plan_exercise_id, row.week_type_id);
      const localActive = localActiveByPair.get(pair);
      if (localActive && localActive.id !== id) {
        if (compareIsoTimestamps(String(row.updated_at), localActive.updatedAt) > 0) {
          const ts = String(row.updated_at);
          targetSoftDeletes.push({
            id: localActive.id,
            deletedAt: ts,
            updatedAt: ts,
          });
          inserts.push(row);
          localActiveByPair.set(pair, { id, updatedAt: ts });
        } else {
          skipCount += 1;
        }
        continue;
      }
      localActiveByPair.set(pair, { id, updatedAt: String(row.updated_at) });
    }

    inserts.push(row);
  }

  return {
    preview: {
      table: 'plan_exercise_targets',
      incomingCount: incomingRows.length,
      localCount: localById.size,
      insertCount: inserts.length,
      updateCount: updates.length,
      skipCount,
    },
    inserts,
    updates,
    targetSoftDeletes,
  };
}

function classifyAppSettingsTable(
  incomingRows: readonly BackupRow[],
  localValues: ReadonlyMap<string, string | null>,
  weekTypeIdRemap: ReadonlyMap<string, string>
): TableClassification {
  const inserts: BackupRow[] = [];
  const updates: BackupRow[] = [];
  let skipCount = 0;

  for (const rawRow of incomingRows) {
    const key = String(rawRow.key);
    const remappedValue = remapSettingValue(key, rawRow.value ?? null, weekTypeIdRemap);
    const row: BackupRow =
      remappedValue === rawRow.value ? rawRow : { ...rawRow, value: remappedValue };
    const incomingValue = row.value == null ? null : String(row.value);
    const action = decideBackupSettingAction(localValues.get(key), incomingValue);
    if (action === 'insert') {
      inserts.push(row);
    } else if (action === 'update') {
      updates.push(row);
    } else {
      skipCount += 1;
    }
  }

  return {
    preview: {
      table: 'app_settings',
      incomingCount: incomingRows.length,
      localCount: localValues.size,
      insertCount: inserts.length,
      updateCount: updates.length,
      skipCount,
    },
    inserts,
    updates,
    targetSoftDeletes: [],
  };
}

async function classifyTable(
  database: SQLiteDatabase,
  table: FullBackupTableName,
  incomingRows: readonly BackupRow[],
  weekTypeIdRemap: Map<string, string>
): Promise<TableClassification> {
  if (table === 'app_settings') {
    const localValues = await loadLocalSettingValues(database);
    return classifyAppSettingsTable(incomingRows, localValues, weekTypeIdRemap);
  }
  if (table === 'week_types') {
    const { byId, byCode } = await loadLocalWeekTypeStates(database);
    return classifyWeekTypesTable(incomingRows, byId, byCode, weekTypeIdRemap);
  }
  if (table === 'plan_exercise_targets') {
    const { byId, activeByPair } = await loadLocalTargetStates(database);
    return classifyPlanExerciseTargetsTable(
      incomingRows,
      byId,
      activeByPair,
      weekTypeIdRemap
    );
  }
  const remappedRows =
    table === 'workout_sessions' && weekTypeIdRemap.size > 0
      ? incomingRows.map((row) => ({
          ...row,
          week_type_id: remapWeekTypeId(row.week_type_id, weekTypeIdRemap),
        }))
      : incomingRows;
  const localStates = await loadLocalEntityStates(database, table);
  return classifyEntityTable(table, remappedRows, localStates);
}

/**
 * 预览导入：统计各表条数并与本地对比估算新增 / 更新 / 跳过数量（含跨设备唯一键冲突消解）。
 * 校验失败时直接抛错，不读取也不写入数据库本地数据。
 */
export async function previewBackupImport(
  db: SQLiteDatabase | undefined,
  payload: unknown
): Promise<BackupPreviewSummary> {
  const validated = resolvePayload(payload);
  const database = db ?? (await getDatabase());

  const weekTypeIdRemap = new Map<string, string>();
  const tables: BackupTablePreview[] = [];
  for (const table of FULL_BACKUP_TABLES) {
    const classification = await classifyTable(
      database,
      table,
      validated.tables[table],
      weekTypeIdRemap
    );
    tables.push(classification.preview);
  }

  return {
    kind: 'full_backup',
    schemaVersion: validated.schema_version,
    exportedAt: validated.exported_at,
    tables,
    totalIncoming: tables.reduce((sum, item) => sum + item.incomingCount, 0),
    totalLocal: tables.reduce((sum, item) => sum + item.localCount, 0),
    totalInsert: tables.reduce((sum, item) => sum + item.insertCount, 0),
    totalUpdate: tables.reduce((sum, item) => sum + item.updateCount, 0),
    totalSkip: tables.reduce((sum, item) => sum + item.skipCount, 0),
  };
}

/**
 * 事务导入全量备份：
 * - 入口先完整校验 payload（非法输入不触碰数据库）；
 * - 单个事务内按外键顺序写入，任何异常整体回滚；
 * - 每表只做一次状态查询建内存 Map，新增行按多行批量 INSERT 提速；
 * - 跨设备唯一键（week_types.code / plan_exercise_targets 活跃对）按 LWW 安全合并；
 * - 冲突策略：同 id 按 updated_at LWW，本地 deleted_at 非空绝不复活，导入墓碑按 LWW 覆盖或保持软删除。
 */
export async function importFullBackup(
  db: SQLiteDatabase | undefined,
  payload: unknown
): Promise<BackupImportResult> {
  const validated = resolvePayload(payload);

  const run = async (database: SQLiteDatabase): Promise<BackupImportResult> => {
    const weekTypeIdRemap = new Map<string, string>();
    const tableResults: BackupImportTableResult[] = [];

    for (const table of FULL_BACKUP_TABLES) {
      const classification = await classifyTable(
        database,
        table,
        validated.tables[table],
        weekTypeIdRemap
      );

      if (table === 'app_settings') {
        await runBatchInserts(database, table, classification.inserts);
        for (const row of classification.updates) {
          await database.runAsync(
            'UPDATE app_settings SET value = ? WHERE key = ?',
            [row.value == null ? null : String(row.value), String(row.key)]
          );
        }
        tableResults.push({
          table,
          inserted: classification.inserts.length,
          updated: classification.updates.length,
          skipped: classification.preview.skipCount,
        });
        continue;
      }

      // 先软删被更新替换的本地活跃唯一对，避免插入时撞 ux_targets
      for (const softDelete of classification.targetSoftDeletes) {
        await database.runAsync(
          `UPDATE plan_exercise_targets
           SET deleted_at = ?, updated_at = ?
           WHERE id = ? AND deleted_at IS NULL`,
          [softDelete.deletedAt, softDelete.updatedAt, softDelete.id]
        );
      }

      const columns = BACKUP_TABLE_COLUMNS[table];
      const primaryKey = BACKUP_TABLE_PRIMARY_KEYS[table];
      const updateColumns = columns.filter((column) => column !== primaryKey);
      const updateSql = buildUpdateSql(table);

      await runBatchInserts(database, table, classification.inserts);
      for (const row of classification.updates) {
        const updateParams = [
          ...rowParams(row, updateColumns),
          row[primaryKey] ?? null,
        ];
        await database.runAsync(updateSql, updateParams);
      }

      tableResults.push({
        table,
        inserted: classification.inserts.length,
        updated: classification.updates.length,
        skipped: classification.preview.skipCount,
      });
    }

    return {
      schemaVersion: validated.schema_version,
      exportedAt: validated.exported_at,
      inserted: tableResults.reduce((sum, item) => sum + item.inserted, 0),
      updated: tableResults.reduce((sum, item) => sum + item.updated, 0),
      skipped: tableResults.reduce((sum, item) => sum + item.skipped, 0),
      tables: tableResults,
    };
  };

  if (db) {
    let result: BackupImportResult | undefined;
    await db.withTransactionAsync(async () => {
      result = await run(db);
    });
    if (!result) {
      throw new Error('备份导入事务未产生结果');
    }
    return result;
  }

  return withTransactionAsync(run);
}

/** 清库顺序：外键子表在前、父表在后 */
const CLEAR_TABLE_ORDER: readonly FullBackupTableName[] = [
  'workout_sets',
  'session_exercises',
  'workout_sessions',
  'plan_exercise_targets',
  'plan_exercises',
  'plans',
  'exercises',
  'week_types',
  'training_phases',
  'app_settings',
];

/**
 * 单事务清空全部业务表（保留 sync_state），供自动化对拍测试
 * 「导出 → 清库 → 导入 → 再导出」使用；清空后不重新写入内置种子。
 */
export async function clearAllDataForRestoreTest(db?: SQLiteDatabase): Promise<void> {
  const run = async (database: SQLiteDatabase): Promise<void> => {
    for (const table of CLEAR_TABLE_ORDER) {
      await database.runAsync(`DELETE FROM ${table}`);
    }
  };
  if (db) {
    await db.withTransactionAsync(async () => {
      await run(db);
    });
    return;
  }
  await withTransactionAsync(run);
}
