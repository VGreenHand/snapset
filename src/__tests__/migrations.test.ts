import {
  CONNECTION_PRAGMAS,
  LATEST_SCHEMA_VERSION,
  MIGRATIONS,
  migrateDatabase,
  getPendingMigrations,
  getSchemaVersion,
  type MigrationDatabase,
} from '../db/migrations';
import {
  BUILTIN_WEEK_TYPES,
  TEMPLATE_TABLE_NAMES,
  V1_MIGRATION_SQL,
  V1_SCHEMA_TABLES_SQL,
  V1_TABLE_NAMES,
  V2_MIGRATION_SQL,
  V3_MIGRATION_SQL,
  V4_MIGRATION_SQL,
  V5_MIGRATION_SQL,
  WEEK_TYPE_IDS,
  LOCAL_DIAGNOSTIC_TABLE_NAMES,
} from '../db/schema';
import {
  createSeededTestDb,
  createTestSqliteDb,
  migrateTestDb,
  type NodeSqliteDatabaseAdapter,
} from './helpers/nodeSqliteAdapter';

/**
 * 伪造 expo-sqlite 的 SQLiteDatabase：
 * 只实现迁移实际用到的最小能力，并记录每条 SQL 与 `PRAGMA user_version` 状态，
 * 让迁移逻辑可以在不加载原生模块的前提下被验证（验证迁移SQL/事务顺序与幂等调用契约）。
 * 真实 SQL 的可用性由下方「真实内存 SQLite」测试块用 node:sqlite 校验。
 */
class MockSQLiteDatabase implements MigrationDatabase {
  version: number;
  executed: string[] = [];
  transactionCount = 0;
  /** 记录每个版本对应的迁移 SQL（按执行顺序） */
  executedMigrations: string[] = [];

  constructor(initialVersion = 0) {
    this.version = initialVersion;
  }

  async execAsync(source: string): Promise<void> {
    this.executed.push(source);
    if (
      source === V1_MIGRATION_SQL ||
      source === V2_MIGRATION_SQL ||
      source === V3_MIGRATION_SQL ||
      source === V4_MIGRATION_SQL ||
      source === V5_MIGRATION_SQL
    ) {
      this.executedMigrations.push(source);
    }
    const match = /^\s*PRAGMA user_version = (\d+)\s*;?\s*$/.exec(source);
    if (match?.[1] != null) {
      this.version = Number(match[1]);
    }
  }

  async getFirstAsync<T>(_source: string): Promise<T | null> {
    return { user_version: this.version } as T;
  }

  async withTransactionAsync(task: () => Promise<void>): Promise<void> {
    this.transactionCount += 1;
    await task();
  }
}

/** 取出单张表的建表 SQL 主体（列定义部分） */
function createTableBody(table: string): string {
  const pattern = new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)\\n\\);`);
  const match = pattern.exec(V1_SCHEMA_TABLES_SQL);
  if (!match?.[1]) {
    throw new Error(`未找到 ${table} 的建表 SQL`);
  }
  return match[1];
}

function countExecuted(db: MockSQLiteDatabase, needle: string): number {
  return db.executed.filter((source) => source.includes(needle)).length;
}

/** schema 整体是一条 SQL 字符串，这里统计其中实际的建表语句条数 */
function countCreateTableStatements(db: MockSQLiteDatabase): number {
  return db.executed.reduce(
    (total, source) => total + (source.match(/CREATE TABLE IF NOT EXISTS/g)?.length ?? 0),
    0
  );
}

/** 读取某张表在真实 SQLite 中的列定义（PRAGMA table_info） */
async function tableColumns(
  db: NodeSqliteDatabaseAdapter,
  table: string
): Promise<{ name: string; type: string; notnull: number; dflt_value: string | null }[]> {
  const rows = await db.getAllAsync<{
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | null;
  }>(`PRAGMA table_info(${table})`);
  return rows;
}

/** 把一个空库手工推进到 v1（只执行 v1 schema + seed + PRAGMA user_version = 1） */
async function createV1Database(): Promise<NodeSqliteDatabaseAdapter> {
  const db = createTestSqliteDb();
  await db.execAsync('PRAGMA foreign_keys = ON;');
  await db.execAsync(V1_MIGRATION_SQL);
  await db.execAsync('PRAGMA user_version = 1');
  return db;
}

describe('migrateDatabase：v0 -> v5（Mock 契约）', () => {
  it('LATEST_SCHEMA_VERSION === 5 且 MIGRATIONS 依次为 v1 / v2 / v3 / v4 / v5', () => {
    expect(LATEST_SCHEMA_VERSION).toBe(5);
    expect(MIGRATIONS.map((migration) => migration.version)).toEqual([1, 2, 3, 4, 5]);
    expect(MIGRATIONS[0].sql).toBe(V1_MIGRATION_SQL);
    expect(MIGRATIONS[1].sql).toBe(V2_MIGRATION_SQL);
    expect(MIGRATIONS[2].sql).toBe(V3_MIGRATION_SQL);
    expect(MIGRATIONS[3].sql).toBe(V4_MIGRATION_SQL);
    expect(MIGRATIONS[4].sql).toBe(V5_MIGRATION_SQL);
    expect(getPendingMigrations(0).map((migration) => migration.version)).toEqual([1, 2, 3, 4, 5]);
    expect(getPendingMigrations(1).map((migration) => migration.version)).toEqual([2, 3, 4, 5]);
    expect(getPendingMigrations(2).map((migration) => migration.version)).toEqual([3, 4, 5]);
    expect(getPendingMigrations(3).map((migration) => migration.version)).toEqual([4, 5]);
    expect(getPendingMigrations(4).map((migration) => migration.version)).toEqual([5]);
    expect(getPendingMigrations(5)).toEqual([]);
  });

  it('v0 -> v5：依次执行 v1~v5 五段迁移并设置 PRAGMA user_version = 5', async () => {
    const db = new MockSQLiteDatabase(0);

    await expect(migrateDatabase(db)).resolves.toBe(5);

    expect(db.version).toBe(5);
    expect(db.executedMigrations).toEqual([
      V1_MIGRATION_SQL,
      V2_MIGRATION_SQL,
      V3_MIGRATION_SQL,
      V4_MIGRATION_SQL,
      V5_MIGRATION_SQL,
    ]);
    expect(db.executed).toContain(V1_MIGRATION_SQL);
    expect(db.executed).toContain(V2_MIGRATION_SQL);
    expect(db.executed).toContain(V3_MIGRATION_SQL);
    expect(db.executed).toContain(V4_MIGRATION_SQL);
    expect(db.executed).toContain(V5_MIGRATION_SQL);
    expect(db.executed).toContain('PRAGMA user_version = 1');
    expect(db.executed).toContain('PRAGMA user_version = 2');
    expect(db.executed).toContain('PRAGMA user_version = 3');
    expect(db.executed).toContain('PRAGMA user_version = 4');
    expect(db.executed).toContain('PRAGMA user_version = 5');
    // 每个版本一个事务
    expect(db.transactionCount).toBe(5);
  });

  it('v1 -> v5：只执行 v2~v5 迁移并设置 PRAGMA user_version = 5', async () => {
    const db = new MockSQLiteDatabase(1);

    await expect(migrateDatabase(db)).resolves.toBe(5);

    expect(db.version).toBe(5);
    expect(db.executedMigrations).toEqual([
      V2_MIGRATION_SQL,
      V3_MIGRATION_SQL,
      V4_MIGRATION_SQL,
      V5_MIGRATION_SQL,
    ]);
    expect(db.executed).not.toContain(V1_MIGRATION_SQL);
    expect(db.executed).toContain('PRAGMA user_version = 2');
    expect(db.executed).not.toContain('PRAGMA user_version = 1');
    expect(db.executed).toContain('PRAGMA user_version = 3');
    expect(db.executed).toContain('PRAGMA user_version = 4');
    expect(db.executed).toContain('PRAGMA user_version = 5');
    expect(db.transactionCount).toBe(4);
  });

  it('v2 -> v5：只执行 v3~v5 迁移并设置 PRAGMA user_version = 5', async () => {
    const db = new MockSQLiteDatabase(2);

    await expect(migrateDatabase(db)).resolves.toBe(5);

    expect(db.version).toBe(5);
    expect(db.executedMigrations).toEqual([V3_MIGRATION_SQL, V4_MIGRATION_SQL, V5_MIGRATION_SQL]);
    expect(db.executed).toContain('PRAGMA user_version = 3');
    expect(db.executed).toContain('PRAGMA user_version = 4');
    expect(db.executed).toContain('PRAGMA user_version = 5');
    expect(db.executed).not.toContain('PRAGMA user_version = 2');
    expect(db.transactionCount).toBe(3);
  });

  it('v3 -> v5：只执行 v4、v5 迁移并设置 PRAGMA user_version = 5', async () => {
    const db = new MockSQLiteDatabase(3);

    await expect(migrateDatabase(db)).resolves.toBe(5);

    expect(db.version).toBe(5);
    expect(db.executedMigrations).toEqual([V4_MIGRATION_SQL, V5_MIGRATION_SQL]);
    expect(db.executed).toContain('PRAGMA user_version = 4');
    expect(db.executed).toContain('PRAGMA user_version = 5');
    expect(db.executed).not.toContain('PRAGMA user_version = 3');
    expect(db.transactionCount).toBe(2);
  });

  it('v4 -> v5：只执行 v5 迁移并设置 PRAGMA user_version = 5', async () => {
    const db = new MockSQLiteDatabase(4);

    await expect(migrateDatabase(db)).resolves.toBe(5);

    expect(db.version).toBe(5);
    expect(db.executedMigrations).toEqual([V5_MIGRATION_SQL]);
    expect(db.executed).toContain('PRAGMA user_version = 5');
    expect(db.executed).not.toContain('PRAGMA user_version = 4');
    expect(db.transactionCount).toBe(1);
  });

  it('连接级 PRAGMA 在迁移事务之前执行', async () => {
    const db = new MockSQLiteDatabase(0);

    await migrateDatabase(db);

    expect(db.executed.slice(0, CONNECTION_PRAGMAS.length)).toEqual([...CONNECTION_PRAGMAS]);
    const migrationIndex = db.executed.indexOf(V1_MIGRATION_SQL);
    expect(migrationIndex).toBeGreaterThanOrEqual(CONNECTION_PRAGMAS.length);
  });

  it('v5 幂等：重复调用不再重复执行建表、索引或版本写入', async () => {
    const db = new MockSQLiteDatabase(0);

    await migrateDatabase(db);
    const executedAfterFirstRun = db.executed.length;
    const createTableCountAfterFirstRun = countCreateTableStatements(db);

    await expect(migrateDatabase(db)).resolves.toBe(5);
    await expect(migrateDatabase(db)).resolves.toBe(5);

    expect(db.version).toBe(5);
    expect(db.executed).toHaveLength(executedAfterFirstRun + 2 * CONNECTION_PRAGMAS.length);
    expect(countCreateTableStatements(db)).toBe(createTableCountAfterFirstRun);
    expect(countCreateTableStatements(db)).toBe(
      V1_TABLE_NAMES.length + LOCAL_DIAGNOSTIC_TABLE_NAMES.length
    );
    expect(countExecuted(db, 'PRAGMA user_version = 1')).toBe(1);
    expect(countExecuted(db, 'PRAGMA user_version = 2')).toBe(1);
    expect(countExecuted(db, 'PRAGMA user_version = 3')).toBe(1);
    expect(countExecuted(db, 'PRAGMA user_version = 4')).toBe(1);
    expect(countExecuted(db, 'PRAGMA user_version = 5')).toBe(1);
    expect(countExecuted(db, V1_MIGRATION_SQL)).toBe(1);
    expect(countExecuted(db, V2_MIGRATION_SQL)).toBe(1);
    expect(countExecuted(db, V3_MIGRATION_SQL)).toBe(1);
    expect(countExecuted(db, V4_MIGRATION_SQL)).toBe(1);
    expect(countExecuted(db, V5_MIGRATION_SQL)).toBe(1);
    expect(db.transactionCount).toBe(5);
  });

  it('版本已是最新时只重放连接 PRAGMA，不写任何迁移 SQL、不开事务', async () => {
    const db = new MockSQLiteDatabase(5);

    await expect(migrateDatabase(db)).resolves.toBe(5);

    expect(db.executed).toEqual([...CONNECTION_PRAGMAS]);
    expect(db.transactionCount).toBe(0);
  });

  it('数据库版本高于应用支持版本时拒绝启动', async () => {
    const db = new MockSQLiteDatabase(LATEST_SCHEMA_VERSION + 1);

    await expect(migrateDatabase(db)).rejects.toThrow(/高于当前应用支持/);
    expect(countCreateTableStatements(db)).toBe(0);
    expect(db.transactionCount).toBe(0);
  });

  it('任一迁移失败时整段回滚（事务内抛错不被吞掉）', async () => {
    class FailingDatabase extends MockSQLiteDatabase {
      override async execAsync(source: string): Promise<void> {
        if (source === V2_MIGRATION_SQL) {
          throw new Error('boom v2');
        }
        await super.execAsync(source);
      }
    }
    const db = new FailingDatabase(0);

    await expect(migrateDatabase(db)).rejects.toThrow('boom v2');
    // v2 的 SQL 是在事务里执行的：PRAGMA user_version = 2 不应被写入
    expect(db.version).toBe(1);
    expect(countExecuted(db, 'PRAGMA user_version = 2')).toBe(0);
  });
});

describe('migrateDatabase：真实内存 SQLite（node:sqlite）', () => {
  it('v0 -> v5：建表 12 张（含 diagnostic_logs）、内置 4 种周类型、app_settings.cycle_mode_enabled 默认为 0', async () => {
    const db = createTestSqliteDb();
    try {
      await expect(migrateTestDb(db)).resolves.toBe(5);
      await expect(getSchemaVersion(db)).resolves.toBe(5);

      const tables = await db.getAllAsync<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
      );
      const tableNames = tables.map((row) => row.name);
      for (const table of V1_TABLE_NAMES) {
        expect(tableNames).toContain(table);
      }
      for (const table of LOCAL_DIAGNOSTIC_TABLE_NAMES) {
        expect(tableNames).toContain(table);
      }
      expect(tableNames.filter((name) => !name.startsWith('sqlite_'))).toHaveLength(
        V1_TABLE_NAMES.length + LOCAL_DIAGNOSTIC_TABLE_NAMES.length
      );

      expect(await db.getFirstAsync<{ value: string }>(
        `SELECT value FROM app_settings WHERE key = 'cycle_mode_enabled'`
      )).toEqual({ value: '0' });

      const weekTypes = await db.getAllAsync<{ id: string; code: string }>(
        'SELECT id, code FROM week_types ORDER BY sort_order ASC'
      );
      expect(weekTypes.map((row) => row.code)).toEqual(['plain', 'strength', 'endurance', 'deload']);
      expect(weekTypes.map((row) => row.id)).toEqual(BUILTIN_WEEK_TYPES.map((weekType) => weekType.id));

      // v2 / v3 / v5 索引存在
      const indexes = (
        await db.getAllAsync<{ name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`
        )
      ).map((row) => row.name);
      expect(indexes).toEqual(
        expect.arrayContaining([
          'ix_sets_inheritance',
          'ix_sessions_week_type',
          'ix_sessions_calendar',
          'ix_sets_session_working',
          'ix_sets_exercise_history',
          'ix_session_exercises_exercise',
          'ix_sets_session_exercise',
        ])
      );

      // plans.is_archived 已由 v2 添加
      const planColumns = await tableColumns(db, 'plans');
      const archivedColumn = planColumns.find((column) => column.name === 'is_archived');
      expect(archivedColumn).toBeDefined();
      expect(archivedColumn?.notnull).toBe(1);
      expect(archivedColumn?.dflt_value).toBe('0');
    } finally {
      db.close();
    }
  });

  it('v0 -> v5：再次调用 migrateDatabase 幂等（版本仍为 5、内置周类型不重复）', async () => {
    const db = createTestSqliteDb();
    try {
      await migrateTestDb(db);
      await expect(migrateTestDb(db)).resolves.toBe(5);
      await expect(migrateTestDb(db)).resolves.toBe(5);
      await expect(getSchemaVersion(db)).resolves.toBe(5);

      const count = await db.getFirstAsync<{ count: number }>(
        'SELECT COUNT(*) AS count FROM week_types'
      );
      expect(count?.count).toBe(BUILTIN_WEEK_TYPES.length);
      const seedRow = await db.getFirstAsync<{ value: string }>(
        `SELECT value FROM app_settings WHERE key = 'cycle_mode_enabled'`
      );
      expect(seedRow?.value).toBe('0');
    } finally {
      db.close();
    }
  });

  it('v1 -> v5：老库升级后 plans 增加 is_archived 列、写入 cycle_mode_enabled = 0、新增 diagnostic_logs 与 v5 索引且保留原有数据', async () => {
    const db = await createV1Database();
    try {
      await expect(getSchemaVersion(db)).resolves.toBe(1);
      // v1 时 plans 还没有 is_archived 列
      const columnsBefore = (await tableColumns(db, 'plans')).map((column) => column.name);
      expect(columnsBefore).not.toContain('is_archived');
      // v1 时 app_settings 尚无 cycle_mode_enabled 行
      expect(
        await db.getFirstAsync(`SELECT value FROM app_settings WHERE key = 'cycle_mode_enabled'`)
      ).toBeNull();

      // 插入一条 v1 计划数据，升级后应保留且 is_archived 默认 0
      await db.runAsync(
        `INSERT INTO plans (id, name, note, sort_order, created_at, updated_at, deleted_at, server_seq)
         VALUES ('p-legacy', '老计划', NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', NULL, 0)`
      );

      await expect(migrateTestDb(db)).resolves.toBe(5);
      await expect(getSchemaVersion(db)).resolves.toBe(5);

      const legacy = await db.getFirstAsync<{ id: string; name: string; is_archived: number }>(
        `SELECT id, name, is_archived FROM plans WHERE id = 'p-legacy'`
      );
      expect(legacy).toEqual({ id: 'p-legacy', name: '老计划', is_archived: 0 });

      expect(
        await db.getFirstAsync<{ value: string }>(
          `SELECT value FROM app_settings WHERE key = 'cycle_mode_enabled'`
        )
      ).toEqual({ value: '0' });

      const indexes = (
        await db.getAllAsync<{ name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`
        )
      ).map((row) => row.name);
      expect(indexes).toEqual(
        expect.arrayContaining([
          'ix_sets_inheritance',
          'ix_sessions_week_type',
          'ix_sessions_calendar',
          'ix_sets_session_working',
          'ix_sets_exercise_history',
          'ix_session_exercises_exercise',
          'ix_sets_session_exercise',
        ])
      );

      // 重复迁移仍幂等（ALTER TABLE 不会因列已存在而失败）
      await expect(migrateTestDb(db)).resolves.toBe(5);
      await expect(getSchemaVersion(db)).resolves.toBe(5);
    } finally {
      db.close();
    }
  });

  it('全新库写入内置动作后 app_settings.cycle_mode_enabled 仍为 0', async () => {
    const db = await createSeededTestDb();
    try {
      expect(db.schemaVersion).toBe(5);
      expect(db.seededExerciseCount).toBe(35);
      const row = await db.getFirstAsync<{ value: string }>(
        `SELECT value FROM app_settings WHERE key = 'cycle_mode_enabled'`
      );
      expect(row?.value).toBe('0');
    } finally {
      db.close();
    }
  });
});

describe('v2 schema：模板相关表严禁出现 weight / kg 列', () => {
  it('TEMPLATE_TABLE_NAMES 恰为 plans / plan_exercises / plan_exercise_targets', () => {
    expect([...TEMPLATE_TABLE_NAMES]).toEqual([
      'plans',
      'plan_exercises',
      'plan_exercise_targets',
    ]);
  });

  it.each(TEMPLATE_TABLE_NAMES)('%s 建表 SQL 不含任何 weight / kg 列', (table) => {
    const body = createTableBody(table);
    expect(body).not.toMatch(/weight/i);
    expect(body).not.toMatch(/kg/i);
  });

  it('v2 迁移 SQL 不给模板表增加任何 weight / kg 列', () => {
    expect(V2_MIGRATION_SQL).not.toMatch(/weight/i);
    expect(V2_MIGRATION_SQL).not.toMatch(/\bkg\b/i);
    // 仅 plans 增加 is_archived 一列
    const alterTables = [...V2_MIGRATION_SQL.matchAll(/ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)/gi)].map(
      (match) => `${match[1]}.${match[2]}`
    );
    expect(alterTables).toEqual(['plans.is_archived']);
  });

  it('plans 只保存名称 / 备注 / 排序 / 归档与审计列', () => {
    const body = createTableBody('plans');
    for (const column of ['id', 'name', 'note', 'sort_order']) {
      expect(body).toMatch(new RegExp(`\\b${column}\\b`));
    }
  });

  it('plan_exercise_targets 只保存组数 / 次数 / 休息时长目标', () => {
    const body = createTableBody('plan_exercise_targets');
    for (const column of ['target_sets', 'target_reps', 'rest_seconds', 'week_type_id']) {
      expect(body).toMatch(new RegExp(`\\b${column}\\b`));
    }
    expect(body).not.toMatch(/weight/i);
  });

  it('对照组：workout_sets 允许存储负重与助力重量', () => {
    const body = createTableBody('workout_sets');
    expect(body).toMatch(/\bweight_kg\b/);
    expect(body).toMatch(/\bassist_weight_kg\b/);
  });

  it('v1 建表覆盖 V1_TABLE_NAMES 全部 11 张表', () => {
    expect(V1_TABLE_NAMES).toHaveLength(11);
    for (const table of V1_TABLE_NAMES) {
      expect(V1_SCHEMA_TABLES_SQL).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`);
    }
  });

  it.each(['plans', 'plan_exercises', 'plan_exercise_targets'])(
    '真实 SQLite 的 %s 表列（PRAGMA table_info）不含 weight / kg',
    async (table) => {
      const db = await createSeededTestDb();
      try {
        const columns = await tableColumns(db, table);
        expect(columns.length).toBeGreaterThan(0);
        for (const column of columns) {
          expect(column.name).not.toMatch(/weight/i);
          expect(column.name).not.toMatch(/kg/i);
          expect(column.type).not.toMatch(/weight/i);
          expect(column.type).not.toMatch(/kg/i);
        }
      } finally {
        db.close();
      }
    }
  );

  it('真实 SQLite 的 plans 表含 is_archived 列（v2 新增）', async () => {
    const db = await createSeededTestDb();
    try {
      const columns = (await tableColumns(db, 'plans')).map((column) => column.name);
      expect(columns).toEqual(
        expect.arrayContaining([
          'id',
          'name',
          'note',
          'is_archived',
          'sort_order',
          'created_at',
          'updated_at',
          'deleted_at',
          'server_seq',
        ])
      );
    } finally {
      db.close();
    }
  });

  it('内置周类型 id 与 schema 常量一致', () => {
    expect(BUILTIN_WEEK_TYPES.map((weekType) => weekType.id)).toEqual([
      WEEK_TYPE_IDS.plain,
      WEEK_TYPE_IDS.strength,
      WEEK_TYPE_IDS.endurance,
      WEEK_TYPE_IDS.deload,
    ]);
  });
});
