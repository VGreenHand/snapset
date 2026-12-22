import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { migrateDatabase } from './migrations';
import { ensureSeedExercises } from './seedExercises';

export const DATABASE_NAME = 'snapset.db';

let databasePromise: Promise<SQLiteDatabase> | null = null;
/** 单连接串行写队列：避免并发事务或无事务写入插队钻入主流程事务 */
let writeQueue: Promise<void> = Promise.resolve();

function enqueueDbWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task);
  writeQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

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
 * 在单连接串行写队列中执行无显式事务的写操作（如诊断日志写入与滚动裁剪），
 * 与 `withTransactionAsync` 互斥排队，防止 SQL 语句钻入正在进行的主流程事务。
 */
export async function runSerializedDbWrite<T>(
  task: (db: SQLiteDatabase) => Promise<T>
): Promise<T> {
  const db = await getDatabase();
  return enqueueDbWrite(() => task(db));
}

/**
 * 在 SQLite 事务内执行任务并返回结果；回调抛错时整体回滚。
 * 通过进程内串行写队列进入事务，确保单连接上绝不并发重叠两个事务。
 * 记组等写操作必须走这里，保证「事务内立即落盘」。
 */
export async function withTransactionAsync<T>(
  task: (db: SQLiteDatabase) => Promise<T>
): Promise<T> {
  const db = await getDatabase();
  return enqueueDbWrite(async () => {
    let result: T | undefined;
    await db.withTransactionAsync(async () => {
      result = await task(db);
    });
    return result as T;
  });
}

/** 关闭连接（主要用于开发调试与重置）；先等待串行写队列排空 */
export async function closeDatabase(): Promise<void> {
  const pendingQueue = writeQueue;
  writeQueue = Promise.resolve();
  await pendingQueue.catch(() => undefined);

  if (!databasePromise) {
    return;
  }
  const pending = databasePromise;
  databasePromise = null;
  const db = await pending;
  await db.closeAsync();
}
