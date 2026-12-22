/**
 * 测试专用适配器：用 Node 24 内置的 `node:sqlite`（DatabaseSync）在内存里跑真实 SQLite，
 * 对外暴露与 expo-sqlite `SQLiteDatabase` 兼容的最小异步接口，供仓储层（planRepo / sessionRepo /
 * inheritanceRepo / settingsRepo / cycleRepo）在 Jest 下直接跑真实 SQL。
 *
 * - 不新增任何 npm 依赖：`node:sqlite` 与 `node:crypto` 通过 `eval('require')` 加载，绕开 Jest / Babel
 *   对 `require` 的字面量解析与 TypeScript 对 Node 类型声明的依赖（本仓 tsconfig 只带 jest 类型）。
 * - 参数绑定支持数组（`runAsync(sql, [a, b])`）、展开参数（`runAsync(sql, a, b)`）与命名参数对象。
 * - `withTransactionAsync`：未在事务中时 `BEGIN` / `COMMIT` / `ROLLBACK`；已在事务中时改用
 *   `SAVEPOINT` / `RELEASE` / `ROLLBACK TO` 避免 SQLite 嵌套事务报错；失败时抛出原错误。
 * - `expo-crypto` 在 jest-expo 下若 `randomUUID` 不可用，可回退到 `node:crypto` 的 `randomUUID`
 *   （见 `createExpoCryptoMock` 与 `applyNodeCryptoFallback`）。
 */
import type { SQLiteDatabase } from 'expo-sqlite';

import { migrateDatabase } from '../../db/migrations';
import { ensureSeedExercises } from '../../db/seedExercises';

/* -------------------------------------------------------------------------------------------------
 * node:sqlite 局部类型（不依赖 @types/node）
 * ----------------------------------------------------------------------------------------------- */

type SqliteBindValue = string | number | bigint | Uint8Array | null;
type SqliteParam = SqliteBindValue | boolean | undefined;
type BindParams = readonly SqliteParam[] | Record<string, SqliteParam>;
type ParamsArg = readonly SqliteParam[] | readonly unknown[] | BindParams | undefined;

interface NodeStatementSync {
  run(...params: SqliteBindValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: SqliteBindValue[]): Record<string, unknown> | undefined;
  all(...params: SqliteBindValue[]): Record<string, unknown>[];
}

interface NodeDatabaseSync {
  exec(source: string): void;
  prepare(source: string): NodeStatementSync;
  close(): void;
  readonly isTransaction?: boolean;
}

interface NodeSqliteModule {
  DatabaseSync: new (location: string) => NodeDatabaseSync;
}

interface NodeCryptoModule {
  randomUUID?: () => string;
}

type RequireFn = (id: string) => unknown;

/** 通过 `eval('require')` 加载模块：不触发 Jest 对静态 require 的模块解析，也不进 tsc 的 node_modules 检查 */
function loadNodeModule<T>(id: string): T {
  const req = eval('require') as RequireFn;
  return req(id) as T;
}

let cachedDatabaseSync: (new (location: string) => NodeDatabaseSync) | null = null;

/** 加载 Node 24 内置 `node:sqlite` 的 DatabaseSync 构造器（结果缓存） */
export function loadNodeDatabaseSync(): new (location: string) => NodeDatabaseSync {
  if (!cachedDatabaseSync) {
    const sqlite = loadNodeModule<NodeSqliteModule>('node:sqlite');
    if (typeof sqlite?.DatabaseSync !== 'function') {
      throw new Error(
        'node:sqlite 不可用：需要 Node 24 及以上版本（当前 Node 未提供 DatabaseSync）'
      );
    }
    cachedDatabaseSync = sqlite.DatabaseSync;
  }
  return cachedDatabaseSync;
}

/** `node:crypto` 的 randomUUID（作为 expo-crypto 不可用时的回退实现） */
export function nodeRandomUUID(): string {
  const crypto = loadNodeModule<NodeCryptoModule>('node:crypto');
  if (typeof crypto?.randomUUID !== 'function') {
    throw new Error('node:crypto.randomUUID 不可用，无法为测试生成 UUID');
  }
  return crypto.randomUUID();
}

export interface ExpoCryptoLike {
  randomUUID?: () => string;
  [key: string]: unknown;
}

/**
 * 测试共用的 `expo-crypto` 模组替身（配合 jest.mock('expo-crypto', factory) 使用）：
 * 仅把 `randomUUID` 回退到 `node:crypto`，其余导出（如 digestStringAsync）如需可在此补充。
 */
export function createExpoCryptoMock(): ExpoCryptoLike & { randomUUID: () => string } {
  return {
    randomUUID: () => nodeRandomUUID(),
  };
}

/**
 * 运行时兜底：若 expo-crypto 的 `randomUUID` 缺失或抛错，就地替换成 `node:crypto.randomUUID`。
 * 在 jest.mock('expo-crypto', ...) 之前调用也无害（模块工厂里同样可以使用 createExpoCryptoMock）。
 */
export function applyNodeCryptoFallback(expoCryptoModule: ExpoCryptoLike): void {
  let needsFallback = typeof expoCryptoModule.randomUUID !== 'function';
  if (!needsFallback) {
    try {
      expoCryptoModule.randomUUID?.();
    } catch {
      needsFallback = true;
    }
  }
  if (needsFallback) {
    expoCryptoModule.randomUUID = () => nodeRandomUUID();
  }
}

/* -------------------------------------------------------------------------------------------------
 * expo-sqlite `SQLiteDatabase` 兼容适配器
 * ----------------------------------------------------------------------------------------------- */

/**
 * 把 expo-sqlite 风格的参数（数组 / 展开参数 / 命名对象）统一成位置参数数组。
 * 适配器的 `runAsync(sql, ...params)` 会把「数组调用」(sql, [a, b]) 和「展开调用」(sql, a, b)
 * 都收成 rest 数组：只有 rest 长度恰为 1 且首项是数组时才解包；像 `[planId, exerciseId, 1]`
 * 这种「展开调用且首项是数组」的不解包，否则参数会错位（曾导致 INSERT 的 plan_id 变成动作 id）。
 */
function normalizeBindParams(params: ParamsArg): SqliteBindValue[] {
  if (params === undefined) {
    return [];
  }
  const rest = params as readonly unknown[];
  if (rest.length === 0) {
    return [];
  }
  if (rest.length === 1) {
    const first = rest[0];
    if (first === undefined) {
      return [];
    }
    if (Array.isArray(first)) {
      return first.map(toBindValue);
    }
    if (first !== null && typeof first === 'object' && !(first instanceof Uint8Array)) {
      // 命名参数对象（{ $x: 1 } / { x: 1 } / { :x: 1 } / { @x: 1 }）：去掉名字前缀按出现顺序绑定
      return Object.values(first as Record<string, unknown>).map(toBindValue);
    }
    return [toBindValue(first)];
  }
  return rest.map(toBindValue);
}

function toBindValue(value: unknown): SqliteBindValue {
  if (value === undefined) {
    return null;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  return value as SqliteBindValue;
}

/** 去掉 node:sqlite 返回的 null 原型对象，复制成普通对象，方便 Jest 深度比较与展开 */
function materializeRow(row: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (row === undefined) {
    return null;
  }
  const plain: Record<string, unknown> = {};
  for (const key of Object.keys(row)) {
    plain[key] = row[key];
  }
  return plain;
}

/** 兼容 expo-sqlite `SQLiteDatabase` 的最小内存库适配器；仓库层函数都只声明 `db?: SQLiteDatabase`，直接传入即可 */
export interface NodeSqliteDatabaseAdapter extends SQLiteDatabase {
  readonly name: string;
  execAsync(source: string): Promise<void>;
  runAsync(source: string, ...params: unknown[]): Promise<{ changes: number; lastInsertRowId: number }>;
  getFirstAsync<T>(source: string, ...params: unknown[]): Promise<T | null>;
  getAllAsync<T>(source: string, ...params: unknown[]): Promise<T[]>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
  /** 同步执行 SQL（测试夹具批量插入用，不属于 expo-sqlite 接口） */
  execSync(source: string): void;
  /** 同步准备语句（测试夹具批量插入用，不属于 expo-sqlite 接口） */
  prepare(source: string): {
    get(...params: SqliteBindValue[]): Record<string, unknown> | undefined;
    all(...params: SqliteBindValue[]): Record<string, unknown>[];
    run(...params: SqliteBindValue[]): { changes: number; lastInsertRowId: number };
  };
  /** 当前是否处于事务中（含 SAVEPOINT 嵌套） */
  isInTransaction(): boolean;
  /** 事务嵌套深度（0 = 空闲） */
  transactionDepth(): number;
  /** 同步关闭（幂等） */
  close(): void;
}

export interface CreateTestSqliteDbOptions {
  readonly name?: string;
  /**
   * 默认 true：在创建适配器时把 expo-crypto 的 randomUUID 兜底到 node:crypto（仅当缺失或抛错时替换）。
   * 个别只需要裸适配器的单测可传 false。
   */
  readonly fallbackExpoCrypto?: boolean;
  /**
   * 严格禁止嵌套 / 重叠事务：为 true 时，若已处于事务中再次调用 `withTransactionAsync`，
   * 直接抛错模拟真机 `expo-sqlite` 单连接冲突（用于验证串行写队列）。
   */
  readonly strictNoNestedTransactions?: boolean;
}

/** 懒加载 expo-crypto 并兜底 randomUUID（不改动模块本身，只在缺失/抛错时赋值） */
export function ensureExpoCryptoFallback(): void {
  try {
    const expoCrypto = loadNodeModule<ExpoCryptoLike>('expo-crypto');
    if (expoCrypto && typeof expoCrypto === 'object') {
      applyNodeCryptoFallback(expoCrypto);
    }
  } catch {
    // expo-crypto 模块不可加载时忽略：需要时由测试自行 jest.mock
  }
}

/**
 * 创建一个内存 SQLite 数据库适配器（对应生产环境的 `openDatabaseAsync(DATABASE_NAME)`）。
 * `DatabaseSync` 是同步 API，这里用 async 包装以便与 expo-sqlite 的 `openDatabaseAsync` 对齐。
 */
export function createTestSqliteDb(options: CreateTestSqliteDbOptions = {}): NodeSqliteDatabaseAdapter {
  if (options.fallbackExpoCrypto !== false) {
    ensureExpoCryptoFallback();
  }
  const DatabaseSync = loadNodeDatabaseSync();
  const database = new DatabaseSync(':memory:');
  const name = options.name ?? 'snapset-test.db';

  // 显式计数：兼容旧版嵌入 SQLite 没有 `isTransaction` 字段的情况
  let depth = 0;
  let savepointCounter = 0;
  let closed = false;

  const isInTransaction = (): boolean => {
    if (typeof database.isTransaction === 'boolean') {
      return database.isTransaction;
    }
    return depth > 0;
  };

  // 对象字面量先按结构检查（不含 SQLiteDatabase 的无关成员），结尾再用 `unknown` 桥接成
  // `NodeSqliteDatabaseAdapter`（extends SQLiteDatabase），供仓储层的 `db?: SQLiteDatabase` 参数直接使用。
  const adapter = {
    database,

    async execAsync(source: string): Promise<void> {
      database.exec(source);
    },

    async runAsync(source: string, ...params: unknown[]) {
      const bound = normalizeBindParams(params as ParamsArg);
      const result = database.prepare(source).run(...bound);
      return {
        changes: Number(result.changes),
        lastInsertRowId: Number(result.lastInsertRowid),
      };
    },

    async getFirstAsync<T>(source: string, ...params: unknown[]): Promise<T | null> {
      const bound = normalizeBindParams(params as ParamsArg);
      const row = database.prepare(source).get(...bound);
      return materializeRow(row) as T | null;
    },

    async getAllAsync<T>(source: string, ...params: unknown[]): Promise<T[]> {
      const bound = normalizeBindParams(params as ParamsArg);
      const rows = database.prepare(source).all(...bound);
      return rows.map((row) => materializeRow(row) as T);
    },

    async withTransactionAsync(task: () => Promise<void>): Promise<void> {
      if (isInTransaction()) {
        if (options.strictNoNestedTransactions) {
          throw new Error('SQLITE_ERROR: cannot start a transaction within a transaction');
        }
        // 已在事务中（或由外部显式 BEGIN）：用 SAVEPOINT 避免嵌套事务报错
        savepointCounter += 1;
        const savepointName = `sp_${savepointCounter}`;
        depth += 1;
        database.exec(`SAVEPOINT ${savepointName}`);
        try {
          await task();
          database.exec(`RELEASE SAVEPOINT ${savepointName}`);
        } catch (error) {
          try {
            database.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
            database.exec(`RELEASE SAVEPOINT ${savepointName}`);
          } catch {
            // 忽略回滚失败，抛出原始错误
          }
          throw error;
        } finally {
          depth = Math.max(0, depth - 1);
        }
        return;
      }

      depth += 1;
      database.exec('BEGIN');
      try {
        await task();
        database.exec('COMMIT');
      } catch (error) {
        try {
          database.exec('ROLLBACK');
        } catch {
          // 事务已被 SQLite 自动回滚（如 SQL 错误）时忽略二次回滚错误
        }
        throw error;
      } finally {
        depth = Math.max(0, depth - 1);
      }
    },

    async closeAsync(): Promise<void> {
      adapter.close();
    },

    execSync(source: string): void {
      database.exec(source);
    },

    prepare(source: string) {
      const statement = database.prepare(source);
      return {
        get: (...params: SqliteBindValue[]) => statement.get(...params),
        all: (...params: SqliteBindValue[]) => statement.all(...params),
        run: (...params: SqliteBindValue[]) => {
          const result = statement.run(...params);
          return {
            changes: Number(result.changes),
            lastInsertRowId: Number(result.lastInsertRowid),
          };
        },
      };
    },

    isInTransaction,

    transactionDepth: () => depth,

    close(): void {
      if (closed) {
        return;
      }
      closed = true;
      database.close();
    },
  };

  // 适配器只实现了仓储层实际用到的 expo-sqlite 方法子集（execAsync / runAsync / getFirstAsync /
  // getAllAsync / withTransactionAsync / closeAsync 及其同步变体），用 `unknown` 桥接给
  // `SQLiteDatabase` 的完整声明类型，避免为了凑齐无关成员而伪造空实现。
  return adapter as unknown as NodeSqliteDatabaseAdapter;
}

/* -------------------------------------------------------------------------------------------------
 * 迁移与常用夹具
 * ----------------------------------------------------------------------------------------------- */

/** 运行完整迁移（v0 → LATEST_SCHEMA_VERSION，含连接 PRAGMA、v2 / v3 索引与 cycle_mode_enabled 默认值） */
export async function migrateTestDb(db: NodeSqliteDatabaseAdapter): Promise<number> {
  return migrateDatabase(db as unknown as Parameters<typeof migrateDatabase>[0]);
}

export interface SeededTestDb extends NodeSqliteDatabaseAdapter {
  /** 迁移完成后的 schema 版本 */
  readonly schemaVersion: number;
  /** 写入的内置动作数量 */
  readonly seededExerciseCount: number;
}

/**
 * 常用测试库：等同生产 `getDatabase()` 的首启流程 —— 连接 PRAGMA → 迁移到最新版本 → 写入 35 个内置动作。
 */
export async function createSeededTestDb(
  options: CreateTestSqliteDbOptions = {}
): Promise<SeededTestDb> {
  const db = createTestSqliteDb(options);
  const schemaVersion = await migrateTestDb(db);
  const seededExerciseCount = await ensureSeedExercises(
    db as unknown as Parameters<typeof ensureSeedExercises>[0]
  );
  return Object.assign(db, { schemaVersion, seededExerciseCount });
}

/** 测试中常用的内置动作种子 id（与 src/db/seedExercises.ts 一致） */
export const SEED_EXERCISE_IDS = {
  benchPress: '5eed0000-0000-4000-8000-000000000001', // 杠铃卧推 weight_reps
  dumbbellPress: '5eed0000-0000-4000-8000-000000000002', // 哑铃卧推 weight_reps
  pullUp: '5eed0000-0000-4000-8000-000000000006', // 引体向上 weight_reps
  latPulldown: '5eed0000-0000-4000-8000-000000000007', // 高位下拉 weight_reps
  barbellRow: '5eed0000-0000-4000-8000-000000000008', // 杠铃划船 weight_reps
  oneArmDumbbellRow: '5eed0000-0000-4000-8000-000000000009', // 单臂哑铃划船 单侧动作 weight_reps
  assistedPullUp: '5eed0000-0000-4000-8000-000000000010', // 助力引体向上 assist_reps
  overheadPress: '5eed0000-0000-4000-8000-000000000011', // 杠铃推举 weight_reps
  barbellSquat: '5eed0000-0000-4000-8000-000000000016', // 杠铃深蹲 weight_reps
  bulgarianSplitSquat: '5eed0000-0000-4000-8000-000000000019', // 保加利亚分腿蹲 单侧动作 weight_reps
  barbellCurl: '5eed0000-0000-4000-8000-000000000021', // 杠铃弯举 weight_reps
  plank: '5eed0000-0000-4000-8000-000000000026', // 平板支撑 duration
} as const;

export type SeedExerciseKey = keyof typeof SEED_EXERCISE_IDS;

/** 生成一个 UUID v4（测试用） */
export function testUuid(): string {
  return nodeRandomUUID();
}
