/**
 * M2 批次 3 性能测试：真实内存 SQLite（node:sqlite，v0 → v2 迁移 + 索引，内置动作种子）上，
 * 覆盖 docs/PLAN.md §4.3 M2 DoD #7：
 * - 继承查询（queryInheritedWeight / getExerciseSessionContext）在 1 万组数据集上 ≤ 50ms；
 * - 开练生成组次（startSessionFromPlan，6 动作 × 4 组 = 24 组）≤ 100ms。
 *
 * 夹具：批量插入 200 场已完成训练日志（每场 5 个动作 × 10 组 = 50 组）共 10,000 条 workout_sets。
 * 性能计时在同步 内存 SQLite 上取多次运行的最小值，并打印每项实测毫秒数。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import { getExerciseById } from '../db/repositories/exerciseRepo';
import {
  getExerciseSessionContext,
  queryInheritedWeight,
} from '../db/repositories/inheritanceRepo';
import { addPlanExercise, createPlan } from '../db/repositories/planRepo';
import { startSessionFromPlan } from '../db/repositories/sessionRepo';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

const SESSION_COUNT = 200;
const SETS_PER_SESSION = 50;
const TOTAL_SETS = SESSION_COUNT * SETS_PER_SESSION; // 10,000
const PERF_LIMIT_MS = 50;
const START_SESSION_LIMIT_MS = 100;
const MEASURE_RUNS = 5;

const WEEK_TYPE_ROTATION = [
  WEEK_TYPE_IDS.strength,
  WEEK_TYPE_IDS.endurance,
  WEEK_TYPE_IDS.deload,
  WEEK_TYPE_IDS.strength,
  WEEK_TYPE_IDS.endurance,
];

const SESSION_EXERCISES = [
  { id: SEED_EXERCISE_IDS.benchPress, reps: 5, weightKg: 80 },
  { id: SEED_EXERCISE_IDS.barbellRow, reps: 5, weightKg: 70 },
  { id: SEED_EXERCISE_IDS.overheadPress, reps: 5, weightKg: 45 },
  { id: SEED_EXERCISE_IDS.barbellSquat, reps: 5, weightKg: 100 },
  { id: SEED_EXERCISE_IDS.latPulldown, reps: 10, weightKg: 50 },
] as const;

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/** 第 index 场训练日志的日期（从 2026-01-01 起每天一场，时间固定 10:00 UTC） */
function sessionTimestamp(index: number): string {
  const dayOffset = index;
  const date = new Date(Date.UTC(2026, 0, 1 + dayOffset, 10, 0, 0, 0));
  return date.toISOString();
}

/**
 * 批量写入 200 场已完成训练日志 + 10,000 条 workout_sets。
 * 用单条事务 + 预编译语句直接插入（同步路径仅用于夹具准备，不参与性能断言）。
 */
function seedHistory(db: SeededTestDb): void {
  db.execSync('BEGIN');
  try {
    const insertSession = db.prepare(
      `INSERT INTO workout_sessions (
         id, plan_id, week_type_id, phase_id, title, status, local_date,
         started_at, ended_at, note, created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, NULL, ?, NULL, ?, 'done', ?, ?, ?, NULL, ?, ?, NULL, 0)`
    );
    const insertSessionExercise = db.prepare(
      `INSERT INTO session_exercises (
         id, session_id, exercise_id, position, target_sets, target_reps, rest_seconds,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, 10, ?, 120, ?, ?, NULL, 0)`
    );
    const insertSet = db.prepare(
      `INSERT INTO workout_sets (
         id, session_id, session_exercise_id, exercise_id, set_index, set_type,
         target_reps, weight_kg, reps, duration_seconds, assist_weight_kg,
         reps_left, reps_right, is_completed, completed_at,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, 'normal', ?, ?, ?, NULL, NULL, NULL, NULL, 1, ?, ?, ?, NULL, 0)`
    );

    for (let sessionIndex = 0; sessionIndex < SESSION_COUNT; sessionIndex += 1) {
      const sessionId = `perf-s-${pad(sessionIndex, 4)}`;
      const startedAt = sessionTimestamp(sessionIndex);
      const endedAt = new Date(Date.parse(startedAt) + 45 * 60_000).toISOString();
      const localDate = startedAt.slice(0, 10);
      const weekTypeId = WEEK_TYPE_ROTATION[sessionIndex % WEEK_TYPE_ROTATION.length];

      insertSession.run(sessionId, weekTypeId, null, localDate, startedAt, endedAt, startedAt, startedAt);

      for (let exerciseIndex = 0; exerciseIndex < SESSION_EXERCISES.length; exerciseIndex += 1) {
        const exercise = SESSION_EXERCISES[exerciseIndex];
        const sessionExerciseId = `perf-se-${pad(sessionIndex, 4)}-${exerciseIndex}`;
        insertSessionExercise.run(
          sessionExerciseId,
          sessionId,
          exercise.id,
          exerciseIndex + 1,
          exercise.reps,
          startedAt,
          startedAt
        );

        // 每场每动作 10 组：前 5 组与目标次数一致（可继承），后 5 组为不同次数（不匹配目标次数）
        for (let setIndex = 1; setIndex <= 10; setIndex += 1) {
          const setId = `perf-st-${pad(sessionIndex, 4)}-${exerciseIndex}-${pad(setIndex, 2)}`;
          const reps = setIndex <= 5 ? exercise.reps : exercise.reps + setIndex;
          // 同次数的前 5 组用较晚的 completed_at，确保「最近一次」落在可继承组上
          const completedAt = new Date(
            Date.parse(endedAt) + (setIndex <= 5 ? setIndex : 10 + setIndex) * 1000
          ).toISOString();
          insertSet.run(
            setId,
            sessionId,
            sessionExerciseId,
            exercise.id,
            setIndex,
            exercise.reps,
            exercise.weightKg,
            reps,
            completedAt,
            completedAt,
            completedAt
          );
        }
      }
    }
    db.execSync('COMMIT');
  } catch (error) {
    try {
      db.execSync('ROLLBACK');
    } catch {
      // 忽略二次回滚错误
    }
    throw error;
  }
}

/**
 * 同步测量一个异步任务（内置同步 SQLite，微任务开销可忽略）；
 * 单次调用可能落在 1ms 取整边界而显示 0.000ms，因此取多次运行的最小毫秒数。
 */
async function measureMinMs(task: () => Promise<void>): Promise<number> {
  let min = Number.POSITIVE_INFINITY;
  for (let run = 0; run < MEASURE_RUNS; run += 1) {
    const startedAt = performance.now();
    await task();
    const elapsed = performance.now() - startedAt;
    if (elapsed < min) {
      min = elapsed;
    }
  }
  return min;
}

describe('M2 DoD #7：1 万组数据集上的继承查询与开练性能', () => {
  let db: SeededTestDb;
  /** 构建好的训练计划：6 个动作（力量周下各 4 组 → 24 组） */
  let planId: string;

  beforeAll(async () => {
    db = await createSeededTestDb();
    seedHistory(db);

    const plan = await createPlan({ name: '性能开练计划', note: null }, db);
    planId = plan.id;
    for (const exerciseId of [
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellRow,
      SEED_EXERCISE_IDS.overheadPress,
      SEED_EXERCISE_IDS.barbellSquat,
      SEED_EXERCISE_IDS.latPulldown,
      SEED_EXERCISE_IDS.dumbbellPress,
    ]) {
      await addPlanExercise({ planId, exerciseId }, db);
    }
  });

  afterAll(() => {
    db.close();
  });

  it('数据集规模符合预期：200 场已完成训练日志 / 10,000 条 workout_sets / v2 索引就绪', async () => {
    const sessions = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM workout_sessions WHERE status = 'done' AND deleted_at IS NULL`
    );
    expect(sessions?.count).toBe(SESSION_COUNT);

    const sets = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM workout_sets WHERE deleted_at IS NULL`
    );
    expect(sets?.count).toBe(TOTAL_SETS);

    const indexes = (
      await db.getAllAsync<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`
      )
    ).map((row) => row.name);
    expect(indexes).toEqual(
      expect.arrayContaining(['ix_sets_inheritance', 'ix_sessions_week_type', 'ix_sets_exercise'])
    );
  });

  it(`queryInheritedWeight 命中继承路径 ≤ ${PERF_LIMIT_MS}ms（同 (动作, 力量周) + 同 5 次最近正式组）`, async () => {
    const input = {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      isUnilateral: false,
      weekTypeId: WEEK_TYPE_IDS.strength,
      targetReps: 5,
    };
    const inherited = await queryInheritedWeight(input, db);
    // 最近一场力量周（2026-06-08 附近）的 5 次正式组重量 80kg，日期间隔 5 天轮转
    expect(inherited).toEqual({ weightKg: 80, assistWeightKg: null });

    const elapsedMs = await measureMinMs(async () => {
      await queryInheritedWeight(input, db);
    });
    // eslint-disable-next-line no-console
    console.log(`[perf] queryInheritedWeight（10,000 组）: ${elapsedMs.toFixed(3)} ms`);
    expect(elapsedMs).toBeLessThanOrEqual(PERF_LIMIT_MS);
  });

  it('EXPLAIN QUERY PLAN 实证核心继承查询命中 ix_sets_inheritance 索引（且无全表扫描）', async () => {
    // 捕获 queryInheritedWeight 实际执行的 SQL（含全部绑定），再给它加 EXPLAIN QUERY PLAN 前缀，
    // 确保断言针对的就是生产查询本身而不是手工复刻的 SQL 形状。
    let capturedSql: string | null = null;
    let capturedParams: unknown[] = [];
    const spyDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === 'getFirstAsync') {
          return (sql: string, ...params: unknown[]) => {
            capturedSql = sql;
            capturedParams = params;
            return target.getFirstAsync(sql, ...params);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const inherited = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 5,
      },
      spyDb
    );
    expect(inherited).toEqual({ weightKg: 80, assistWeightKg: null });
    expect(capturedSql).not.toBeNull();

    const plan = await db.getAllAsync<{ id: number; parent: number; detail: string }>(
      `EXPLAIN QUERY PLAN ${capturedSql ?? ''}`,
      ...capturedParams
    );
    const details = plan.map((row) => row.detail);
    // eslint-disable-next-line no-console
    console.log(`[perf] EXPLAIN QUERY PLAN: ${details.join(' | ')}`);
    expect(details.some((detail) => detail.includes('ix_sets_inheritance'))).toBe(true);
    // 不出现对 workout_sets 的全表扫描（SCAN workout_sets ... USING INDEX 属于索引扫描，允许；
    // 兼容新旧版本的 EXPLAIN QUERY PLAN 文本格式，因此用「SCAN ... 且不带 USING INDEX」判定）
    expect(
      details.some(
        (detail) =>
          /^SCAN\b/.test(detail) &&
          detail.includes('workout_sets') &&
          !detail.includes('USING INDEX')
      )
    ).toBe(false);
  });

  it(`getExerciseSessionContext 单动作上下文 ≤ ${PERF_LIMIT_MS}ms`, async () => {
    const exercise = await getExerciseById(SEED_EXERCISE_IDS.benchPress, db);
    expect(exercise).not.toBeNull();
    const contextInput = {
      exercise: { id: SEED_EXERCISE_IDS.benchPress, trackingType: exercise!.trackingType, isUnilateral: exercise!.isUnilateral },
      weekTypeId: WEEK_TYPE_IDS.strength,
      targetReps: 5,
    };
    const context = await getExerciseSessionContext(contextInput, db);
    expect(context.inheritedWeightKg).toBe(80);
    expect(context.lastWorkingWeightKg).toBe(80);
    expect(context.lastPerformanceText).not.toBeNull();

    const elapsedMs = await measureMinMs(async () => {
      await getExerciseSessionContext(contextInput, db);
    });
    // eslint-disable-next-line no-console
    console.log(`[perf] getExerciseSessionContext（10,000 组）: ${elapsedMs.toFixed(3)} ms`);
    expect(elapsedMs).toBeLessThanOrEqual(PERF_LIMIT_MS);
  });

  it(`startSessionFromPlan 6 动作 × 4 组（24 组）≤ ${START_SESSION_LIMIT_MS}ms`, async () => {
    const started = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-07-20' },
      db
    );
    // 力量周预设 5×5；这里在临时改目标组次后验证 6 动作 × 4 组 = 24 组：先验证常规生成
    expect(started.sessionExercises).toHaveLength(6);
    expect(started.sets).toHaveLength(6 * 5);
    expect(started.sets.every((set) => set.targetReps === 5)).toBe(true);
    // 已完成的 10,000 组历史仍在，开练生成的组次同步落库
    const totalSetsAfter = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM workout_sets WHERE deleted_at IS NULL`
    );
    expect(totalSetsAfter?.count).toBe(TOTAL_SETS + 6 * 5);

    // 性能断言：6 动作 × 4 组 = 24 组的开练（把 6 个动作的 力量周 目标组次改成 4）
    await db.runAsync(
      `UPDATE plan_exercise_targets
       SET target_sets = 4
       WHERE week_type_id = ?
         AND plan_exercise_id IN (SELECT id FROM plan_exercises WHERE plan_id = ? AND deleted_at IS NULL)`,
      [WEEK_TYPE_IDS.strength, planId]
    );
    const measured = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-07-21' },
      db
    );
    expect(measured.sessionExercises).toHaveLength(6);
    expect(measured.sets).toHaveLength(24);

    const elapsedMs = await measureMinMs(async () => {
      const result = await startSessionFromPlan(
        { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-07-22' },
        db
      );
      expect(result.sets).toHaveLength(24);
    });
    // eslint-disable-next-line no-console
    console.log(`[perf] startSessionFromPlan（6 动作 × 4 组 = 24 组，10,000 组历史）: ${elapsedMs.toFixed(3)} ms`);
    expect(elapsedMs).toBeLessThanOrEqual(START_SESSION_LIMIT_MS);
  });
});
