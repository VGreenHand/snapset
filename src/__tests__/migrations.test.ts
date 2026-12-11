import {
  CONNECTION_PRAGMAS,
  LATEST_SCHEMA_VERSION,
  MIGRATIONS,
  migrateDatabase,
  getPendingMigrations,
  type MigrationDatabase,
} from '../db/migrations';
import {
  TEMPLATE_TABLE_NAMES,
  V1_MIGRATION_SQL,
  V1_SCHEMA_TABLES_SQL,
  V1_TABLE_NAMES,
} from '../db/schema';

/**
 * 伪造 expo-sqlite 的 SQLiteDatabase：
 * 只实现迁移实际用到的最小能力，并记录每条 SQL 与 `PRAGMA user_version` 状态，
 * 让迁移逻辑可以在不加载原生模块的前提下被验证。
 */
class MockSQLiteDatabase implements MigrationDatabase {
  version: number;
  executed: string[] = [];
  transactionCount = 0;

  constructor(initialVersion = 0) {
    this.version = initialVersion;
  }

  async execAsync(source: string): Promise<void> {
    this.executed.push(source);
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

describe('migrateDatabase：v0 -> v1', () => {
  it('执行 v1 schema 并设置 PRAGMA user_version = 1', async () => {
    const db = new MockSQLiteDatabase(0);

    await expect(migrateDatabase(db)).resolves.toBe(1);

    expect(db.version).toBe(1);
    expect(db.executed).toContain(V1_MIGRATION_SQL);
    expect(db.executed).toContain('PRAGMA user_version = 1');
    expect(db.transactionCount).toBe(1);
  });

  it('连接级 PRAGMA 在迁移事务之前执行', async () => {
    const db = new MockSQLiteDatabase(0);

    await migrateDatabase(db);

    expect(db.executed.slice(0, CONNECTION_PRAGMAS.length)).toEqual([...CONNECTION_PRAGMAS]);
    const migrationIndex = db.executed.indexOf(V1_MIGRATION_SQL);
    expect(migrationIndex).toBeGreaterThanOrEqual(CONNECTION_PRAGMAS.length);
  });

  it('重复调用幂等：不再重复执行建表与版本写入', async () => {
    const db = new MockSQLiteDatabase(0);

    await migrateDatabase(db);
    const executedAfterFirstRun = db.executed.length;
    const createTableCountAfterFirstRun = countCreateTableStatements(db);

    await expect(migrateDatabase(db)).resolves.toBe(1);

    expect(db.version).toBe(1);
    expect(db.executed).toHaveLength(executedAfterFirstRun + CONNECTION_PRAGMAS.length);
    expect(countCreateTableStatements(db)).toBe(createTableCountAfterFirstRun);
    expect(countCreateTableStatements(db)).toBe(V1_TABLE_NAMES.length);
    expect(countExecuted(db, 'PRAGMA user_version = 1')).toBe(1);
    expect(countExecuted(db, V1_MIGRATION_SQL)).toBe(1);
    expect(db.transactionCount).toBe(1);
  });

  it('版本已是最新时只重放连接 PRAGMA，不写任何迁移 SQL', async () => {
    const db = new MockSQLiteDatabase(1);

    await expect(migrateDatabase(db)).resolves.toBe(1);

    expect(db.executed).toEqual([...CONNECTION_PRAGMAS]);
    expect(db.transactionCount).toBe(0);
  });

  it('数据库版本高于应用支持版本时拒绝启动', async () => {
    const db = new MockSQLiteDatabase(LATEST_SCHEMA_VERSION + 1);

    await expect(migrateDatabase(db)).rejects.toThrow(/高于当前应用支持/);
    expect(countCreateTableStatements(db)).toBe(0);
    expect(db.transactionCount).toBe(0);
  });

  it('MIGRATIONS 与 getPendingMigrations 版本契约', () => {
    expect(LATEST_SCHEMA_VERSION).toBe(1);
    expect(MIGRATIONS.map((migration) => migration.version)).toEqual([1]);
    expect(getPendingMigrations(0)).toHaveLength(1);
    expect(getPendingMigrations(1)).toEqual([]);
  });
});

describe('v1 schema：模板相关表严禁出现 weight 列', () => {
  it('TEMPLATE_TABLE_NAMES 恰为 plans / plan_exercises / plan_exercise_targets', () => {
    expect([...TEMPLATE_TABLE_NAMES]).toEqual([
      'plans',
      'plan_exercises',
      'plan_exercise_targets',
    ]);
  });

  it.each(TEMPLATE_TABLE_NAMES)('%s 建表 SQL 不含任何 weight 列', (table) => {
    const body = createTableBody(table);
    expect(body).not.toMatch(/weight/i);
    expect(body).not.toMatch(/kg/i);
  });

  it('plans 只保存名称 / 备注 / 排序与审计列', () => {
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
});
