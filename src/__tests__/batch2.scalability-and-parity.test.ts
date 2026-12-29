import {
  createExercise,
  getExerciseById,
  getExerciseByIdIncludingDeleted,
  softDeleteExercise,
} from '../db/repositories/exerciseRepo';
import {
  addPlanExercise,
  createPlan,
  getPlanWithDetails,
  listPlanExerciseSummaries,
} from '../db/repositories/planRepo';
import { getSessionReview } from '../db/repositories/sessionRepo';
import {
  getDaySessionSummaries,
  getExerciseHistoryRows,
  getMonthlyCalendar,
  listExercisesWithPRSummary,
} from '../db/repositories/statsRepo';
import { computeExercisePRs } from '../domain/stats';
import type { Exercise } from '../types/domain';
import {
  createSeededTestDb,
  SEED_EXERCISE_IDS,
  testUuid,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

interface QueryPlanRow {
  id: number;
  parent: number;
  notused: number;
  detail: string;
}

function wrapDbWithQueryCounter(db: SeededTestDb) {
  let getAllCount = 0;
  let getFirstCount = 0;
  const reset = () => {
    getAllCount = 0;
    getFirstCount = 0;
  };
  const wrapped = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'getAllAsync') {
        return (...args: Parameters<SeededTestDb['getAllAsync']>) => {
          getAllCount += 1;
          return target.getAllAsync(...args);
        };
      }
      if (prop === 'getFirstAsync') {
        return (...args: Parameters<SeededTestDb['getFirstAsync']>) => {
          getFirstCount += 1;
          return target.getFirstAsync(...args);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return {
    db: wrapped as unknown as SeededTestDb,
    reset,
    total: () => getAllCount + getFirstCount,
    counts: () => ({ getAllCount, getFirstCount }),
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

describe('任务 4：Schema v5 索引、单库冷热分层（PR SQLite 下推）、N+1 消除与软删除口径统一', () => {
  jest.setTimeout(30000);

  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  test('10,000 组数据集：Schema v5 索引命中 EXPLAIN QUERY PLAN，且 PR SQLite 下推与旧 JS 计算 100% 对拍一致', async () => {
    // 额外构造特殊动作：单侧负重、归档负重、计时、助力、仅热身、软删除、无记录
    const archivedExercise = await createExercise(
      {
        name: '归档推举',
        muscleGroup: '肩',
        trackingType: 'weight_reps',
        isUnilateral: false,
      },
      db
    );
    await db.runAsync('UPDATE exercises SET is_archived = 1 WHERE id = ?', [
      archivedExercise.id,
    ]);

    const warmupOnlyExercise = await createExercise(
      {
        name: '仅热身拉伸',
        muscleGroup: '全身',
        trackingType: 'weight_reps',
        isUnilateral: false,
      },
      db
    );

    const deletedExercise = await createExercise(
      {
        name: '已删测试动作',
        muscleGroup: '腿',
        trackingType: 'weight_reps',
        isUnilateral: false,
      },
      db
    );
    await softDeleteExercise(deletedExercise.id, db);

    const activeExerciseRows = await db.getAllAsync<{
      id: string;
      tracking_type: string;
      is_unilateral: number;
    }>(
      `SELECT id, tracking_type, is_unilateral FROM exercises WHERE deleted_at IS NULL ORDER BY sort_order ASC, name ASC`
    );

    // 挑选覆盖全部类型的代表动作用于 10,000 组填充
    const weightPool = [
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellSquat,
      SEED_EXERCISE_IDS.barbellRow,
      SEED_EXERCISE_IDS.oneArmDumbbellRow, // unilateral
      archivedExercise.id,
    ];
    const durationPool = [SEED_EXERCISE_IDS.plank];
    const assistPool = [SEED_EXERCISE_IDS.assistedPullUp];
    const allPool = [...weightPool, ...durationPool, ...assistPool];

    // 400 个会话 × 25 组 = 10,000 组（含热身、未完成、软删除、0kg、单侧 reps_left/reps_right、并列记录）
    const totalSessions = 400;
    const setsPerSession = 25;
    let totalInsertedSets = 0;

    await db.withTransactionAsync(async () => {
      for (let sIdx = 0; sIdx < totalSessions; sIdx += 1) {
        const sessionId = `perf-s-${sIdx}`;
        const year = 2025 + Math.floor(sIdx / 360);
        const dayOfYear = sIdx % 360;
        const month = Math.floor(dayOfYear / 30) + 1;
        const day = (dayOfYear % 30) + 1;
        const localDate = `${year}-${pad2(month)}-${pad2(day)}`;
        const startedAt = `${localDate}T10:${pad2(sIdx % 60)}:00.000Z`;
        const isDeletedSession = sIdx % 50 === 49;

        await db.runAsync(
          `INSERT INTO workout_sessions
             (id, title, local_date, started_at, ended_at, status, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, 'done', ?, ?, ?)`,
          [
            sessionId,
            `训练日 ${sIdx}`,
            localDate,
            startedAt,
            startedAt,
            startedAt,
            startedAt,
            isDeletedSession ? startedAt : null,
          ]
        );

        // 每场挂 5 个动作快照（其中固定插入若干已删动作快照，确保索引有真实基数）
        const sessionExercises: { seId: string; exerciseId: string }[] = [];
        for (let slot = 0; slot < 5; slot += 1) {
          const seId = `perf-se-${sIdx}-${slot}`;
          const exerciseId =
            slot === 4 && sIdx % 10 === 0
              ? deletedExercise.id
              : allPool[(sIdx + slot) % allPool.length];
          sessionExercises.push({ seId, exerciseId });
          await db.runAsync(
            `INSERT INTO session_exercises
               (id, session_id, exercise_id, position, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL)`,
            [seId, sessionId, exerciseId, slot, startedAt, startedAt]
          );
        }

        const placeholders: string[] = [];
        const params: unknown[] = [];
        for (let k = 0; k < setsPerSession; k += 1) {
          const slot = k % 5;
          const { seId, exerciseId } = sessionExercises[slot];
          const setId = `perf-ws-${sIdx}-${k}`;
          const setType = k === 0 ? 'warmup' : 'normal';
          const isCompleted = k === setsPerSession - 1 && sIdx % 7 === 0 ? 0 : 1;
          const deletedAt = k === 2 && sIdx % 11 === 0 ? startedAt : null;

          let weightKg: number | null = null;
          let reps: number | null = null;
          let repsLeft: number | null = null;
          let repsRight: number | null = null;
          let durationSeconds: number | null = null;
          let assistWeightKg: number | null = null;

          if (exerciseId === SEED_EXERCISE_IDS.plank) {
            durationSeconds = k % 13 === 0 ? null : 30 + ((sIdx * 7 + k * 5) % 90);
          } else if (exerciseId === SEED_EXERCISE_IDS.assistedPullUp) {
            assistWeightKg = k % 13 === 0 ? null : 5 + ((sIdx + k) % 6) * 5;
            reps = k % 17 === 0 ? null : 4 + ((sIdx * 3 + k) % 10);
          } else if (exerciseId === SEED_EXERCISE_IDS.oneArmDumbbellRow) {
            // 故意覆盖 weightKg = 0 与仅填 reps_left/reps_right 的单侧场景
            weightKg = k % 9 === 0 ? 0 : 10 + ((sIdx + k) % 8) * 2.5;
            if (k % 3 === 0) {
              repsLeft = 8 + (k % 5);
              repsRight = 7 + (k % 5);
            } else {
              reps = 6 + ((sIdx + k) % 8);
            }
          } else {
            // 故意制造大量同重量/同次数的跨日与同日并列，严格检验 tie-break
            weightKg = k % 10 === 0 ? 0 : 40 + ((sIdx + k) % 10) * 5;
            reps = k % 19 === 0 ? null : 3 + ((sIdx + k) % 8);
          }

          placeholders.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
          params.push(
            setId,
            sessionId,
            seId,
            exerciseId,
            k,
            setType,
            reps,
            weightKg,
            reps,
            repsLeft,
            repsRight,
            durationSeconds,
            assistWeightKg,
            isCompleted,
            startedAt,
            startedAt,
            deletedAt
          );
          totalInsertedSets += 1;
        }

        await db.runAsync(
          `INSERT INTO workout_sets
             (id, session_id, session_exercise_id, exercise_id, set_index, set_type,
              target_reps, weight_kg, reps, reps_left, reps_right, duration_seconds,
              assist_weight_kg, is_completed, created_at, updated_at, deleted_at)
           VALUES ${placeholders.join(', ')}`,
          params.map((v) => v as string | number | null)
        );
      }

      // 再给仅热身动作插入 1 条已完成热身组，验证 lastTrainedLocalDate 含热身组而 workingSetCount === 0
      const warmupSessionId = 'perf-s-warmup-only';
      await db.runAsync(
        `INSERT INTO workout_sessions
           (id, title, local_date, started_at, ended_at, status, created_at, updated_at, deleted_at)
         VALUES (?, '热身专场', '2026-12-20', '2026-12-20T09:00:00.000Z', '2026-12-20T09:30:00.000Z', 'done', '2026-12-20T09:00:00.000Z', '2026-12-20T09:00:00.000Z', NULL)`,
        [warmupSessionId]
      );
      await db.runAsync(
        `INSERT INTO workout_sets
           (id, session_id, exercise_id, set_index, set_type, weight_kg, reps, is_completed, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, 0, 'warmup', 20, 10, 1, '2026-12-20T09:05:00.000Z', '2026-12-20T09:05:00.000Z', NULL)`,
        ['perf-ws-warmup-only', warmupSessionId, warmupOnlyExercise.id]
      );
    });

    expect(totalInsertedSets).toBe(10000);

    // 1) EXPLAIN QUERY PLAN 验证两条新增 v5 复合索引被实际使用（不扫全表）
    const sePlan = await db.getAllAsync<QueryPlanRow>(
      `EXPLAIN QUERY PLAN
       SELECT id, session_id FROM session_exercises
       WHERE exercise_id = ? AND deleted_at IS NULL`,
      [SEED_EXERCISE_IDS.benchPress]
    );
    const sePlanText = sePlan.map((row) => row.detail).join(' | ');
    expect(sePlanText).toContain('ix_session_exercises_exercise');

    const wsPlan = await db.getAllAsync<QueryPlanRow>(
      `EXPLAIN QUERY PLAN
       SELECT id, set_index FROM workout_sets
       WHERE session_exercise_id = ? AND deleted_at IS NULL
       ORDER BY set_index ASC`,
      ['perf-se-0-0']
    );
    const wsPlanText = wsPlan.map((row) => row.detail).join(' | ');
    expect(wsPlanText).toContain('ix_sets_session_exercise');

    // 2) 新 SQLite 下推版本耗时 + 不拉全表 workout_sets 检查
    const startMs = Date.now();
    const newSummaries = await listExercisesWithPRSummary(db);
    const elapsedMs = Date.now() - startMs;
    expect(elapsedMs).toBeLessThan(1500);
    expect(newSummaries.length).toBe(activeExerciseRows.length);
    // 已删动作不出现在默认动作曲线列表
    expect(
      newSummaries.find((item) => item.exercise.id === deletedExercise.id)
    ).toBeUndefined();
    // 仅热身动作保留 lastTrainedLocalDate 且 workingSetCount === 0
    const warmupSummary = newSummaries.find(
      (item) => item.exercise.id === warmupOnlyExercise.id
    );
    expect(warmupSummary?.workingSetCount).toBe(0);
    expect(warmupSummary?.lastTrainedLocalDate).toBe('2026-12-20');
    expect(warmupSummary?.prs.maxWeight).toBeNull();

    // 3) 100% 对拍：逐动作对比 SQLite 下推结果与旧 JS computeExercisePRs 基线
    for (const item of newSummaries) {
      const historyRows = await getExerciseHistoryRows(db, item.exercise.id);
      let expectedWorkingCount = 0;
      let expectedLastDate: string | null = null;
      for (const row of historyRows) {
        if (row.deletedAt != null || !row.isCompleted) {
          continue;
        }
        if (!row.isWarmup) {
          expectedWorkingCount += 1;
        }
        if (expectedLastDate == null || row.localDate > expectedLastDate) {
          expectedLastDate = row.localDate;
        }
      }
      const expectedPRs = computeExercisePRs(
        historyRows,
        item.exercise.trackingType,
        item.exercise.isUnilateral
      );

      expect(item.workingSetCount).toBe(expectedWorkingCount);
      expect(item.lastTrainedLocalDate).toBe(expectedLastDate);
      expect(item.prs).toEqual(expectedPRs);
    }
  });

  test('N+1 消除：getSessionReview 与 getPlanWithDetails 查询次数恒定，不随动作数线性增长', async () => {
    const allExercises = await db.getAllAsync<{ id: string }>(
      `SELECT id FROM exercises WHERE deleted_at IS NULL ORDER BY sort_order ASC LIMIT 16`
    );
    expect(allExercises.length).toBe(16);

    const smallPlan = await createPlan({ name: '小计划' }, db);
    const largePlan = await createPlan({ name: '大计划' }, db);
    for (let i = 0; i < 2; i += 1) {
      await addPlanExercise({ planId: smallPlan.id, exerciseId: allExercises[i].id }, db);
    }
    for (let i = 0; i < 16; i += 1) {
      await addPlanExercise({ planId: largePlan.id, exerciseId: allExercises[i].id }, db);
    }

    const smallSessionId = testUuid();
    const largeSessionId = testUuid();
    const now = '2026-12-22T08:00:00.000Z';
    await db.runAsync(
      `INSERT INTO workout_sessions (id, title, local_date, started_at, ended_at, status, created_at, updated_at, deleted_at)
       VALUES
         (?, '小复盘', '2026-12-22', ?, ?, 'done', ?, ?, NULL),
         (?, '大复盘', '2026-12-22', ?, ?, 'done', ?, ?, NULL)`,
      [smallSessionId, now, now, now, now, largeSessionId, now, now, now, now]
    );
    for (let i = 0; i < 2; i += 1) {
      await db.runAsync(
        `INSERT INTO session_exercises (id, session_id, exercise_id, position, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
        [testUuid(), smallSessionId, allExercises[i].id, i, now, now]
      );
    }
    for (let i = 0; i < 16; i += 1) {
      await db.runAsync(
        `INSERT INTO session_exercises (id, session_id, exercise_id, position, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
        [testUuid(), largeSessionId, allExercises[i].id, i, now, now]
      );
    }

    const spy = wrapDbWithQueryCounter(db);

    spy.reset();
    const smallPlanDetail = await getPlanWithDetails(smallPlan.id, spy.db);
    const smallPlanQueries = spy.total();

    spy.reset();
    const largePlanDetail = await getPlanWithDetails(largePlan.id, spy.db);
    const largePlanQueries = spy.total();

    expect(smallPlanDetail?.items).toHaveLength(2);
    expect(largePlanDetail?.items).toHaveLength(16);
    expect(largePlanDetail?.items.map((item) => item.exercise.id)).toEqual(
      allExercises.map((e) => e.id)
    );
    expect(largePlanQueries).toBe(smallPlanQueries);
    expect(largePlanQueries).toBeLessThanOrEqual(4);

    spy.reset();
    const smallReview = await getSessionReview(smallSessionId, spy.db);
    const smallReviewQueries = spy.total();

    spy.reset();
    const largeReview = await getSessionReview(largeSessionId, spy.db);
    const largeReviewQueries = spy.total();

    expect(smallReview?.exercises).toHaveLength(2);
    expect(largeReview?.exercises).toHaveLength(16);
    expect(largeReview?.exercises.map((e: Exercise) => e.id)).toEqual(
      allExercises.map((e) => e.id)
    );
    expect(largeReviewQueries).toBe(smallReviewQueries);
    expect(largeReviewQueries).toBeLessThanOrEqual(4);
  });

  test('软删除统一口径（管后不毁前）：选动作/列表隐藏已删动作，但日历/单日/复盘/详情查询完整一致保留', async () => {
    const temp = await createExercise(
      {
        name: '淘汰哑铃飞鸟',
        muscleGroup: '胸',
        trackingType: 'weight_reps',
        isUnilateral: false,
      },
      db
    );
    const sessionId = testUuid();
    const sessionExerciseId = testUuid();
    const now = '2026-12-18T10:00:00.000Z';

    await db.runAsync(
      `INSERT INTO workout_sessions (id, title, local_date, started_at, ended_at, status, created_at, updated_at, deleted_at)
       VALUES (?, '胸日历史', '2026-12-18', ?, ?, 'done', ?, ?, NULL)`,
      [sessionId, now, now, now, now]
    );
    await db.runAsync(
      `INSERT INTO session_exercises (id, session_id, exercise_id, position, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, 0, ?, ?, NULL)`,
      [sessionExerciseId, sessionId, temp.id, now, now]
    );
    await db.runAsync(
      `INSERT INTO workout_sets
         (id, session_id, session_exercise_id, exercise_id, set_index, set_type, weight_kg, reps, is_completed, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, 0, 'normal', 15, 12, 1, ?, ?, NULL)`,
      [testUuid(), sessionId, sessionExerciseId, temp.id, now, now]
    );

    // 软删除动作
    await softDeleteExercise(temp.id, db);

    // “管后”：常规查单动作与动作曲线总列表不出现
    expect(await getExerciseById(temp.id, db)).toBeNull();
    const summaryList = await listExercisesWithPRSummary(db);
    expect(summaryList.find((item) => item.exercise.id === temp.id)).toBeUndefined();

    // “不毁前”：历史详情、复盘、月历、单日汇总全部一致保留
    const deletedMeta = await getExerciseByIdIncludingDeleted(temp.id, db);
    expect(deletedMeta?.name).toBe('淘汰哑铃飞鸟');
    expect(deletedMeta?.deletedAt).not.toBeNull();

    const historyRows = await getExerciseHistoryRows(db, temp.id);
    expect(historyRows).toHaveLength(1);

    const review = await getSessionReview(sessionId, db);
    expect(review?.exercises.map((e) => e.name)).toContain('淘汰哑铃飞鸟');

    const month = await getMonthlyCalendar(db, '2026-12');
    const day = month.find((d) => d.localDate === '2026-12-18');
    expect(day?.workingSetCount).toBe(1);
    expect(day?.totalVolumeKg).toBe(180);
    expect(day?.mainMuscleGroups).toEqual(['胸']);

    const cards = await getDaySessionSummaries(db, '2026-12-18');
    expect(cards).toHaveLength(1);
    expect(cards[0].workingSetCount).toBe(1);
    expect(cards[0].totalVolumeKg).toBe(180);
    expect(cards[0].exerciseNames).toEqual(['淘汰哑铃飞鸟']);
    expect(cards[0].mainMuscleGroups).toEqual(['胸']);
  });

  test('P1-5 回归：listPlanExerciseSummaries 批量查询 8 个计划为 O(1) 单条 SQL，getMonthlyCalendar 单日多组标题去重', async () => {
    const planIds: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const plan = await createPlan({ name: `批量摘要计划-${i}` }, db);
      await addPlanExercise(
        { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.benchPress },
        db
      );
      await addPlanExercise(
        { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.barbellRow },
        db
      );
      planIds.push(plan.id);
    }

    const spy = wrapDbWithQueryCounter(db);
    spy.reset();
    const summaries = await listPlanExerciseSummaries(planIds, spy.db);
    expect(spy.total()).toBe(1);

    for (const planId of planIds) {
      const detail = await getPlanWithDetails(planId, db);
      expect(summaries[planId]).toEqual(
        detail!.items.map((item) => ({
          exerciseId: item.exercise.id,
          exerciseName: item.exercise.name,
          muscleGroup: item.exercise.muscleGroup,
        }))
      );
    }

    // 月度日历单日 2 场训练 × 每场 10 组，summaryTitles 仅返回去重后的 2 个标题
    const now = '2026-12-19T10:00:00.000Z';
    for (let s = 0; s < 2; s += 1) {
      const sessionId = testUuid();
      const seId = testUuid();
      await db.runAsync(
        `INSERT INTO workout_sessions (id, title, local_date, started_at, ended_at, status, created_at, updated_at, deleted_at)
         VALUES (?, ?, '2026-12-19', ?, ?, 'done', ?, ?, NULL)`,
        [sessionId, `高组数训练-${s + 1}`, now, now, now, now]
      );
      await db.runAsync(
        `INSERT INTO session_exercises (id, session_id, exercise_id, position, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, 0, ?, ?, NULL)`,
        [seId, sessionId, SEED_EXERCISE_IDS.benchPress, now, now]
      );
      for (let k = 0; k < 10; k += 1) {
        await db.runAsync(
          `INSERT INTO workout_sets
             (id, session_id, session_exercise_id, exercise_id, set_index, set_type, weight_kg, reps, is_completed, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, 'normal', 60, 8, 1, ?, ?, NULL)`,
          [testUuid(), sessionId, seId, SEED_EXERCISE_IDS.benchPress, k, now, now]
        );
      }
    }

    const month = await getMonthlyCalendar(db, '2026-12');
    const dec19 = month.find((d) => d.localDate === '2026-12-19');
    expect(dec19?.sessionCount).toBe(2);
    expect(dec19?.workingSetCount).toBe(20);
    expect(dec19?.summaryTitles).toEqual(['高组数训练-1', '高组数训练-2']);
  });
});
