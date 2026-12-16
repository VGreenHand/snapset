import type { SQLiteDatabase } from 'expo-sqlite';

import {
  BACKUP_TABLE_COLUMNS,
  BACKUP_TABLE_PRIMARY_KEYS,
  FULL_BACKUP_TABLES,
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
import { getDatabase } from '../database';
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

interface TableClassification {
  preview: BackupTablePreview;
  inserts: BackupRow[];
  updates: BackupRow[];
}

function buildInsertSql(table: FullBackupTableName): string {
  const columns = BACKUP_TABLE_COLUMNS[table];
  return `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns
    .map(() => '?')
    .join(', ')})`;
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
  };
}

function classifyAppSettingsTable(
  incomingRows: readonly BackupRow[],
  localValues: ReadonlyMap<string, string | null>
): TableClassification {
  const inserts: BackupRow[] = [];
  const updates: BackupRow[] = [];
  let skipCount = 0;

  for (const row of incomingRows) {
    const key = String(row.key);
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
  };
}

/**
 * 预览导入：统计各表条数并与本地对比估算新增 / 更新 / 跳过数量。
 * 校验失败时直接抛错，不读取也不写入数据库本地数据。
 */
export async function previewBackupImport(
  db: SQLiteDatabase | undefined,
  payload: unknown
): Promise<BackupPreviewSummary> {
  const validated = resolvePayload(payload);
  const database = db ?? (await getDatabase());

  const tables: BackupTablePreview[] = [];
  for (const table of FULL_BACKUP_TABLES) {
    const incomingRows = validated.tables[table];
    let classification: TableClassification;
    if (table === 'app_settings') {
      const localValues = await loadLocalSettingValues(database);
      classification = classifyAppSettingsTable(incomingRows, localValues);
    } else {
      const localStates = await loadLocalEntityStates(database, table);
      classification = classifyEntityTable(table, incomingRows, localStates);
    }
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
 * - 单个 withTransactionAsync 事务内按外键顺序写入，任何异常整体回滚；
 * - 每表只做一次全表状态查询建内存 Map，再仅对需新增 / 更新的行执行 INSERT / UPDATE；
 * - 冲突策略：同 id 按 updated_at LWW，本地 deleted_at 非空绝不复活，导入墓碑按 LWW 覆盖或保持软删除。
 */
export async function importFullBackup(
  db: SQLiteDatabase | undefined,
  payload: unknown
): Promise<BackupImportResult> {
  const validated = resolvePayload(payload);
  const database = db ?? (await getDatabase());

  let result: BackupImportResult | undefined;
  await database.withTransactionAsync(async () => {
    const tableResults: BackupImportTableResult[] = [];

    for (const table of FULL_BACKUP_TABLES) {
      const incomingRows = validated.tables[table];

      if (table === 'app_settings') {
        const localValues = await loadLocalSettingValues(database);
        const classification = classifyAppSettingsTable(incomingRows, localValues);
        for (const row of classification.inserts) {
          await database.runAsync(
            'INSERT INTO app_settings (key, value) VALUES (?, ?)',
            [String(row.key), row.value == null ? null : String(row.value)]
          );
        }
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

      const localStates = await loadLocalEntityStates(database, table);
      const classification = classifyEntityTable(table, incomingRows, localStates);
      const columns = BACKUP_TABLE_COLUMNS[table];
      const primaryKey = BACKUP_TABLE_PRIMARY_KEYS[table];
      const insertSql = buildInsertSql(table);
      const updateSql = buildUpdateSql(table);

      for (const row of classification.inserts) {
        await database.runAsync(insertSql, rowParams(row, columns));
      }
      for (const row of classification.updates) {
        const updateParams = [
          ...rowParams(
            row,
            columns.filter((column) => column !== primaryKey)
          ),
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

    result = {
      schemaVersion: validated.schema_version,
      exportedAt: validated.exported_at,
      inserted: tableResults.reduce((sum, item) => sum + item.inserted, 0),
      updated: tableResults.reduce((sum, item) => sum + item.updated, 0),
      skipped: tableResults.reduce((sum, item) => sum + item.skipped, 0),
      tables: tableResults,
    };
  });

  if (!result) {
    throw new Error('备份导入事务未产生结果');
  }
  return result;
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
  const database = db ?? (await getDatabase());
  await database.withTransactionAsync(async () => {
    for (const table of CLEAR_TABLE_ORDER) {
      await database.runAsync(`DELETE FROM ${table}`);
    }
  });
}
