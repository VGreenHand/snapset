import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { migrateDatabase } from './migrations';
import { ensureSeedExercises } from './seedExercises';

export const DATABASE_NAME = 'snapset.db';

let databasePromise: Promise<SQLiteDatabase> | null = null;

async function openAndPrepare(): Promise<SQLiteDatabase> {
  const db = await openDatabaseAsync(DATABASE_NAME);
  await migrateDatabase(db);

  const row = await db.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) AS count FROM exercises'
  );
  if ((row?.count ?? 0) === 0) {
    await ensureSeedExercises(db);
  }
  return db;
}

/**
 * 单例数据库连接：打开 → 连接 PRAGMA（WAL / foreign_keys）→ 迁移 → 首次写入内置动作。
 * 打开失败不缓存失败结果，下次调用可重试。
 */
export async function getDatabase(): Promise<SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = openAndPrepare().catch((error: unknown) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

/**
 * 在 SQLite 事务内执行任务并返回结果；回调抛错时整体回滚。
 * 记组等写操作必须走这里，保证「事务内立即落盘」。
 */
export async function withTransactionAsync<T>(
  task: (db: SQLiteDatabase) => Promise<T>
): Promise<T> {
  const db = await getDatabase();
  let result: T | undefined;
  await db.withTransactionAsync(async () => {
    result = await task(db);
  });
  return result as T;
}

/** 关闭连接（主要用于开发调试与重置） */
export async function closeDatabase(): Promise<void> {
  if (!databasePromise) {
    return;
  }
  const pending = databasePromise;
  databasePromise = null;
  const db = await pending;
  await db.closeAsync();
}
