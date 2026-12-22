import {
  V1_MIGRATION_SQL,
  V2_MIGRATION_SQL,
  V3_MIGRATION_SQL,
  V4_MIGRATION_SQL,
  V5_MIGRATION_SQL,
} from './schema';

/** 迁移所需的最小数据库能力，便于不依赖原生模块做单元测试 */
export interface MigrationDatabase {
  execAsync(source: string): Promise<void>;
  getFirstAsync<T>(source: string): Promise<T | null>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
}

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/** 连接级 PRAGMA：必须在迁移事务之外执行 */
export const CONNECTION_PRAGMAS = ['PRAGMA journal_mode = WAL;', 'PRAGMA foreign_keys = ON;'] as const;

/** 顺序迁移脚本，版本号只增不减 */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: 'v1_initial_schema', sql: V1_MIGRATION_SQL },
  {
    version: 2,
    name: 'v2_m2_plans_and_inheritance_indexes',
    sql: V2_MIGRATION_SQL,
  },
  {
    version: 3,
    name: 'v3_m3_stats_indexes',
    sql: V3_MIGRATION_SQL,
  },
  {
    version: 4,
    name: 'v4_local_diagnostic_logs',
    sql: V4_MIGRATION_SQL,
  },
  {
    version: 5,
    name: 'v5_session_exercise_and_set_indexes',
    sql: V5_MIGRATION_SQL,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS.reduce(
  (max, migration) => Math.max(max, migration.version),
  0
);

/** 当前应用支持的 schema 版本（LATEST_SCHEMA_VERSION 的别名，便于按 CURRENT_SCHEMA_VERSION 语义引用） */
export const CURRENT_SCHEMA_VERSION = LATEST_SCHEMA_VERSION;

/** 开启 WAL 与外键约束（每个连接都要执行一次） */
export async function applyConnectionPragmas(
  db: Pick<MigrationDatabase, 'execAsync'>
): Promise<void> {
  for (const pragma of CONNECTION_PRAGMAS) {
    await db.execAsync(pragma);
  }
}

/** 读取 PRAGMA user_version；全新库为 0 */
export async function getSchemaVersion(
  db: Pick<MigrationDatabase, 'getFirstAsync'>
): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? 0;
}

/** 计算待执行的迁移（按版本号升序） */
export function getPendingMigrations(currentVersion: number): Migration[] {
  return MIGRATIONS.filter((migration) => migration.version > currentVersion).sort(
    (left, right) => left.version - right.version
  );
}

/**
 * 幂等迁移：v0 -> LATEST_SCHEMA_VERSION（当前 v5）。
 * 每个版本一个事务，迁移 SQL 与 `PRAGMA user_version` 同事务提交；
 * 版本已是最新时不写任何 SQL，可安全重复调用。
 */
export async function migrateDatabase(db: MigrationDatabase): Promise<number> {
  await applyConnectionPragmas(db);

  const currentVersion = await getSchemaVersion(db);
  if (currentVersion > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `数据库版本 ${currentVersion} 高于当前应用支持的 ${LATEST_SCHEMA_VERSION}，请升级应用`
    );
  }

  const pending = getPendingMigrations(currentVersion);
  for (const migration of pending) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(migration.sql);
      await db.execAsync(`PRAGMA user_version = ${migration.version}`);
    });
  }

  return pending.length === 0 ? currentVersion : LATEST_SCHEMA_VERSION;
}
