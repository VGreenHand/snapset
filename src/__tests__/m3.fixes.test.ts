/**
 * M3 首轮 MuMu 手测修复回归：
 * 1. 历史训练日志只读复盘读取（未软删训练组 + 动作信息 + 不存在 / 已删空态）；
 * 2. softDeleteSession 单事务软删日志与训练组，不伤及其他会话；
 * 3. 删除后首页最近完成、统计日历 / 单动作历史排除；
 * 4. 正式组完成后重量向后跟进的纯判定与 Store + SQLite 落盘；
 * 5. 进行中训练返回时 0 组打勾完成的自动放弃判定与放弃落盘。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import {
  addPlanExercise,
  createPlan,
} from '../db/repositories/planRepo';
import {
  finishSession,
  getActiveSession,
  getSessionById,
  getSessionReview,
  listRecentSessions,
  softDeleteSession,
  startSessionFromPlan,
} from '../db/repositories/sessionRepo';
import {
  getSetById,
  listSetsBySession,
} from '../db/repositories/setRepo';
import {
  getDaySessionSummaries,
  getExerciseHistoryRows,
  getMonthlyCalendar,
  listExercisesWithPRSummary,
} from '../db/repositories/statsRepo';
import {
  computeWeightFollowForwardUpdates,
  shouldAutoDiscardWorkoutOnBack,
  type WeightFollowForwardSet,
} from '../domain/workout';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

const TEST_DATE = '2026-06-10';
const TEST_STARTED_AT = '2026-06-10T09:00:00.000Z';
const TEST_ENDED_AT = '2026-06-10T10:00:00.000Z';

async function createBenchPlan(
  seeded: SeededTestDb,
  name: string = 'M3 历史复盘计划'
): Promise<string> {
  const plan = await createPlan({ name, note: null }, seeded);
  await addPlanExercise(
    { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.benchPress },
    seeded
  );
  return plan.id;
}

/** 预置一场已完成的 5×5 杠铃卧推训练日志，返回 sessionId 与全部训练组 id */
async function seedCompletedBenchSession(
  seeded: SeededTestDb,
  planId: string,
  weightKg: number = 80,
  localDate: string = TEST_DATE
): Promise<{ sessionId: string; setIds: string[] }> {
  const started = await startSessionFromPlan(
    { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate },
    seeded
  );
  const rows = await seeded.getAllAsync<{
    id: string;
    target_reps: number | null;
  }>(
    `SELECT id, target_reps FROM workout_sets
     WHERE session_id = ? AND deleted_at IS NULL`,
    [started.session.id]
  );
  for (const row of rows) {
    await seeded.runAsync(
      `UPDATE workout_sets
       SET weight_kg = ?, reps = ?, is_completed = 1, completed_at = ?, updated_at = ?
       WHERE id = ?`,
      [weightKg, row.target_reps, TEST_ENDED_AT, TEST_ENDED_AT, row.id]
    );
  }
  await finishSession(started.session.id, TEST_ENDED_AT, seeded);
  return {
    sessionId: started.session.id,
    setIds: rows.map((row) => row.id),
  };
}

function makeFollowForwardSet(
  id: string,
  overrides: Partial<Omit<WeightFollowForwardSet, 'id'>> = {}
): WeightFollowForwardSet {
  return {
    id,
    exerciseId: SEED_EXERCISE_IDS.benchPress,
    setIndex: 1,
    setType: 'normal',
    isCompleted: false,
    deletedAt: null,
    weightKg: null,
    assistWeightKg: null,
    ...overrides,
  };
}

describe('M3 离开进行中训练自动放弃判定', () => {
  test('空组 / 仅未打勾组 / 仅软删除已打勾组 → 自动放弃', () => {
    expect(shouldAutoDiscardWorkoutOnBack([])).toBe(true);
    expect(
      shouldAutoDiscardWorkoutOnBack([{ isCompleted: false, deletedAt: null }])
    ).toBe(true);
    expect(
      shouldAutoDiscardWorkoutOnBack([
        { isCompleted: true, deletedAt: TEST_ENDED_AT },
        { isCompleted: false, deletedAt: null },
      ])
    ).toBe(true);
  });

  test('有 1 组已打勾完成（正式或热身）→ 不自动放弃', () => {
    expect(
      shouldAutoDiscardWorkoutOnBack([{ isCompleted: true, deletedAt: null }])
    ).toBe(false);
    expect(
      shouldAutoDiscardWorkoutOnBack([
        { isCompleted: false, deletedAt: null },
        { isCompleted: true, deletedAt: null },
      ])
    ).toBe(false);
  });
});

describe('M3 正式组重量向后跟进：纯判定', () => {
  test('热身组完成、计时动作、未完成 / 已软删除的完成组都不触发', () => {
    const completed = makeFollowForwardSet('done', {
      setIndex: 1,
      isCompleted: true,
      weightKg: 100,
    });
    const next = makeFollowForwardSet('next', { setIndex: 2 });

    expect(
      computeWeightFollowForwardUpdates({
        completedSet: { ...completed, setType: 'warmup' },
        trackingType: 'weight_reps',
        sets: [{ ...completed, setType: 'warmup' }, next],
      })
    ).toEqual([]);
    expect(
      computeWeightFollowForwardUpdates({
        completedSet: completed,
        trackingType: 'duration',
        sets: [completed, next],
      })
    ).toEqual([]);
    expect(
      computeWeightFollowForwardUpdates({
        completedSet: { ...completed, isCompleted: false },
        trackingType: 'weight_reps',
        sets: [{ ...completed, isCompleted: false }, next],
      })
    ).toEqual([]);
    expect(
      computeWeightFollowForwardUpdates({
        completedSet: { ...completed, deletedAt: '2026-06-10T10:00:00.000Z' },
        trackingType: 'weight_reps',
        sets: [{ ...completed, deletedAt: '2026-06-10T10:00:00.000Z' }, next],
      })
    ).toEqual([]);
  });

  test('只同步同动作后续未完成正式组：空值和未手改组覆盖，手改非空组 / 已完成 / 软删 / 其他动作不覆盖', () => {
    const completed = makeFollowForwardSet('done', {
      setIndex: 1,
      isCompleted: true,
      weightKg: 100,
    });
    const sets: WeightFollowForwardSet[] = [
      completed,
      makeFollowForwardSet('empty', { setIndex: 2 }),
      makeFollowForwardSet('manual', { setIndex: 3, weightKg: 70 }),
      makeFollowForwardSet('inherited', { setIndex: 4, weightKg: 80 }),
      makeFollowForwardSet('already-done', {
        setIndex: 5,
        isCompleted: true,
        weightKg: null,
      }),
      makeFollowForwardSet('deleted', {
        setIndex: 6,
        deletedAt: '2026-06-10T10:00:00.000Z',
      }),
      makeFollowForwardSet('manual-empty', { setIndex: 7, weightKg: null }),
      makeFollowForwardSet('other-exercise', {
        setIndex: 8,
        exerciseId: SEED_EXERCISE_IDS.barbellSquat,
      }),
      makeFollowForwardSet('before', { setIndex: 0 }),
    ];

    const updates = computeWeightFollowForwardUpdates({
      completedSet: completed,
      trackingType: 'weight_reps',
      sets,
      manuallyEditedSetIds: new Set(['manual', 'manual-empty']),
    });

    expect(updates).toEqual([
      { setId: 'empty', patch: { weightKg: 100 } },
      { setId: 'inherited', patch: { weightKg: 100 } },
      { setId: 'manual-empty', patch: { weightKg: 100 } },
    ]);
  });

  test('助力 × 次数只同步 assistWeightKg，不写 weightKg', () => {
    const completed = makeFollowForwardSet('assist-done', {
      setIndex: 1,
      isCompleted: true,
      assistWeightKg: 20,
      weightKg: 999,
    });
    const next = makeFollowForwardSet('assist-next', {
      setIndex: 2,
      assistWeightKg: null,
      weightKg: null,
    });

    expect(
      computeWeightFollowForwardUpdates({
        completedSet: completed,
        trackingType: 'assist_reps',
        sets: [completed, next],
      })
    ).toEqual([
      { setId: 'assist-next', patch: { assistWeightKg: 20 } },
    ]);
  });
});

describe('M3 历史训练日志读取 / 删除 / 统计排除', () => {
  let seeded: SeededTestDb;
  let planId: string;

  beforeEach(async () => {
    seeded = await createSeededTestDb();
    planId = await createBenchPlan(seeded);
  });

  afterEach(() => {
    seeded.close();
  });

  test('getSessionReview 按 id 读取已完成日志、排除软删训练组并带出动作信息', async () => {
    const { sessionId, setIds } = await seedCompletedBenchSession(
      seeded,
      planId
    );
    await seeded.runAsync(
      `UPDATE workout_sets SET deleted_at = ?, updated_at = ? WHERE id = ?`,
      [TEST_ENDED_AT, TEST_ENDED_AT, setIds[2]]
    );

    const review = await getSessionReview(sessionId, seeded);
    expect(review).not.toBeNull();
    expect(review!.session.id).toBe(sessionId);
    expect(review!.session.status).toBe('done');
    expect(review!.session.localDate).toBe(TEST_DATE);
    expect(review!.sessionExercises).toHaveLength(1);
    expect(review!.sets).toHaveLength(4);
    expect(review!.sets.some((set) => set.id === setIds[2])).toBe(false);
    expect(
      review!.exercises.some(
        (exercise) => exercise.id === SEED_EXERCISE_IDS.benchPress
      )
    ).toBe(true);
    expect(await getSessionReview('missing-session-id', seeded)).toBeNull();

    await softDeleteSession(sessionId, seeded);
    expect(await getSessionReview(sessionId, seeded)).toBeNull();
  });

  test('softDeleteSession 同事务软删日志与训练组，不触碰其他已完成 / 进行中会话', async () => {
    const first = await seedCompletedBenchSession(seeded, planId, 80);
    const second = await seedCompletedBenchSession(seeded, planId, 75);
    const active = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: TEST_DATE },
      seeded
    );

    const firstSetsBefore = await listSetsBySession(first.sessionId, seeded);
    const secondSessionBefore = await getSessionById(second.sessionId, seeded);
    const secondSetsBefore = await seeded.getAllAsync<{
      id: string;
      deleted_at: string | null;
      updated_at: string;
    }>(
      `SELECT id, deleted_at, updated_at FROM workout_sets
       WHERE session_id = ? ORDER BY id ASC`,
      [second.sessionId]
    );
    const activeSetsBefore = await seeded.getAllAsync<{
      id: string;
      deleted_at: string | null;
      updated_at: string;
    }>(
      `SELECT id, deleted_at, updated_at FROM workout_sets
       WHERE session_id = ? ORDER BY id ASC`,
      [active.session.id]
    );

    await softDeleteSession(first.sessionId, seeded);

    expect(await getSessionById(first.sessionId, seeded)).toBeNull();
    expect(await listSetsBySession(first.sessionId, seeded)).toEqual([]);
    expect(firstSetsBefore.length).toBeGreaterThan(0);

    const firstSessionRow = await seeded.getFirstAsync<{
      deleted_at: string | null;
      updated_at: string;
    }>(
      'SELECT deleted_at, updated_at FROM workout_sessions WHERE id = ?',
      [first.sessionId]
    );
    expect(firstSessionRow?.deleted_at).not.toBeNull();
    expect(firstSessionRow?.updated_at).toBe(firstSessionRow?.deleted_at);

    const firstSetRows = await seeded.getAllAsync<{
      deleted_at: string | null;
      updated_at: string;
    }>(
      'SELECT deleted_at, updated_at FROM workout_sets WHERE session_id = ?',
      [first.sessionId]
    );
    expect(firstSetRows).toHaveLength(firstSetsBefore.length);
    expect(
      firstSetRows.every(
        (row) =>
          row.deleted_at !== null && row.updated_at === row.deleted_at
      )
    ).toBe(true);

    expect(await getSessionById(second.sessionId, seeded)).toEqual(
      secondSessionBefore
    );
    expect(
      await seeded.getAllAsync<{
        id: string;
        deleted_at: string | null;
        updated_at: string;
      }>(
        `SELECT id, deleted_at, updated_at FROM workout_sets
         WHERE session_id = ? ORDER BY id ASC`,
        [second.sessionId]
      )
    ).toEqual(secondSetsBefore);
    expect(
      await seeded.getAllAsync<{
        id: string;
        deleted_at: string | null;
        updated_at: string;
      }>(
        `SELECT id, deleted_at, updated_at FROM workout_sets
         WHERE session_id = ? ORDER BY id ASC`,
        [active.session.id]
      )
    ).toEqual(activeSetsBefore);
    expect((await getActiveSession(seeded))?.id).toBe(active.session.id);
  });

  test('删除后首页最近完成、训练日历、单动作历史与 PR 列表均排除该日志', async () => {
    const first = await seedCompletedBenchSession(seeded, planId, 80);
    const second = await seedCompletedBenchSession(seeded, planId, 75);

    await softDeleteSession(first.sessionId, seeded);

    const recent = await listRecentSessions(10, seeded);
    expect(recent.map((session) => session.id)).toEqual([second.sessionId]);

    const calendar = await getMonthlyCalendar(seeded, TEST_DATE.slice(0, 7));
    const day = calendar.find((item) => item.localDate === TEST_DATE);
    expect(day?.sessionCount).toBe(1);
    expect(day?.workingSetCount).toBe(5);
    expect(day?.totalVolumeKg).toBe(75 * 5 * 5);

    const daySessions = await getDaySessionSummaries(seeded, TEST_DATE);
    expect(daySessions.map((item) => item.sessionId)).toEqual([
      second.sessionId,
    ]);

    const exerciseSummaries = await listExercisesWithPRSummary(seeded);
    const benchSummary = exerciseSummaries.find(
      (item) => item.exercise.id === SEED_EXERCISE_IDS.benchPress
    );
    expect(benchSummary?.workingSetCount).toBe(5);

    const historyRows = await getExerciseHistoryRows(
      seeded,
      SEED_EXERCISE_IDS.benchPress
    );
    expect(historyRows).toHaveLength(5);
    expect(
      historyRows.every((row) => row.sessionId === second.sessionId)
    ).toBe(true);
  });
});

describe('M3 正式组重量向后跟进：Store + SQLite', () => {
  let seeded: SeededTestDb;
  let planId: string;

  beforeEach(async () => {
    jest.resetModules();
    seeded = await createSeededTestDb();
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => seeded),
    }));
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 5, 17, 10, 0, 0));
    planId = await createBenchPlan(seeded, 'M3 重量跟进计划');
  });

  afterEach(async () => {
    const { closeDatabase } = require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.useRealTimers();
    jest.dontMock('expo-sqlite');
    seeded.close();
  });

  async function bootStore() {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    await useWorkoutStore.getState().setCycleModeEnabled(true);
    return useWorkoutStore;
  }

  async function startBenchWorkout() {
    const store = await bootStore();
    const started = await store
      .getState()
      .startWorkoutFromPlan(planId, WEEK_TYPE_IDS.strength);
    const sessionExercise = store
      .getState()
      .sessionExercises.find(
        (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
      )!;
    const sets =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    return { store, started, sessionExercise, sets };
  }

  test('0 组打勾时放弃训练：activeSession 清空且不进入已完成日志', async () => {
    const { store, started } = await startBenchWorkout();
    expect(store.getState().activeSession?.id).toBe(started.id);
    expect(await getActiveSession(seeded)).not.toBeNull();

    await store.getState().discardWorkout();

    expect(store.getState().activeSession).toBeNull();
    expect(await getActiveSession(seeded)).toBeNull();
    expect(await getSessionById(started.id, seeded)).toBeNull();
    const recent = await listRecentSessions(10, seeded);
    expect(recent.some((session) => session.id === started.id)).toBe(false);
  });

  test('完成正式组后空值后续组同步重量并同时更新内存与 SQLite', async () => {
    const { store, sessionExercise, sets } = await startBenchWorkout();
    expect(sets).toHaveLength(5);

    await store
      .getState()
      .updateSetFields(sets[0].id, { weightKg: 100, reps: 5 });
    await store.getState().completeSet(sets[0].id);

    const after =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(after.map((set) => set.weightKg)).toEqual([100, 100, 100, 100, 100]);
    for (const set of after) {
      const persisted = await getSetById(set.id, seeded);
      expect(persisted?.weightKg).toBe(100);
    }
  });

  test('用户手改过的后续组保留原值，继承组与空值组按完成重量覆盖', async () => {
    const { store, sessionExercise, sets } = await startBenchWorkout();
    await store.getState().updateSetFields(sets[2].id, { weightKg: 70 });
    await store.getState().updateSetFields(sets[0].id, { weightKg: 100 });
    await store.getState().completeSet(sets[0].id);

    const after =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(after[1].weightKg).toBe(100);
    expect(after[2].weightKg).toBe(70);
    expect(after[3].weightKg).toBe(100);
    expect(after[4].weightKg).toBe(100);
    expect((await getSetById(after[2].id, seeded))?.weightKg).toBe(70);
  });

  test('热身组完成不触发重量向后跟进', async () => {
    const { store, sessionExercise } = await startBenchWorkout();
    const warmup = await store
      .getState()
      .addSet(sessionExercise.id, SEED_EXERCISE_IDS.benchPress, 'warmup');
    await store.getState().updateSetFields(warmup.id, { weightKg: 40 });
    await store.getState().completeSet(warmup.id);

    const after =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(after.filter((set) => set.setType === 'normal').every(
      (set) => set.weightKg === null
    )).toBe(true);
  });

  test('完成后覆盖未手改的继承重量', async () => {
    const history = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: TEST_DATE },
      seeded
    );
    const historyRows = await seeded.getAllAsync<{ id: string }>(
      'SELECT id FROM workout_sets WHERE session_id = ?',
      [history.session.id]
    );
    for (const row of historyRows) {
      await seeded.runAsync(
        `UPDATE workout_sets
         SET weight_kg = 80, reps = 5, is_completed = 1,
             completed_at = ?, updated_at = ?
         WHERE id = ?`,
        [TEST_ENDED_AT, TEST_ENDED_AT, row.id]
      );
    }
    await finishSession(history.session.id, TEST_ENDED_AT, seeded);

    const { store, sessionExercise, sets } = await startBenchWorkout();
    expect(sets.every((set) => set.weightKg === 80)).toBe(true);

    await store.getState().updateSetFields(sets[0].id, { weightKg: 100 });
    await store.getState().completeSet(sets[0].id);

    const after =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(after.slice(1).every((set) => set.weightKg === 100)).toBe(true);
    expect((await getSetById(after[4].id, seeded))?.weightKg).toBe(100);
  });

  test('助力 × 次数只同步 assistWeightKg，不影响 weightKg', async () => {
    const assistPlan = await createPlan({ name: 'M3 助力计划', note: null }, seeded);
    await addPlanExercise(
      {
        planId: assistPlan.id,
        exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
      },
      seeded
    );

    const store = await bootStore();
    await store
      .getState()
      .startWorkoutFromPlan(assistPlan.id, WEEK_TYPE_IDS.strength);
    const sessionExercise = store
      .getState()
      .sessionExercises.find(
        (item) => item.exerciseId === SEED_EXERCISE_IDS.assistedPullUp
      )!;
    const sets =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(sets).toHaveLength(5);

    await store
      .getState()
      .updateSetFields(sets[0].id, { assistWeightKg: 20 });
    await store.getState().completeSet(sets[0].id);

    const after =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(after.slice(1).every((set) => set.assistWeightKg === 20)).toBe(true);
    expect(after.every((set) => set.weightKg === null)).toBe(true);
    expect((await getSetById(after[1].id, seeded))?.assistWeightKg).toBe(20);
  });

  test('同会话其他动作的训练组不被跟进', async () => {
    await addPlanExercise(
      { planId, exerciseId: SEED_EXERCISE_IDS.barbellSquat },
      seeded
    );
    const { store, sets } = await startBenchWorkout();
    const squatExercise = store
      .getState()
      .sessionExercises.find(
        (item) => item.exerciseId === SEED_EXERCISE_IDS.barbellSquat
      )!;
    const squatSets =
      store.getState().setsBySessionExercise[squatExercise.id] ?? [];
    expect(squatSets.length).toBeGreaterThan(0);

    await store.getState().updateSetFields(sets[0].id, { weightKg: 100 });
    await store.getState().completeSet(sets[0].id);

    const squatAfter =
      store.getState().setsBySessionExercise[squatExercise.id] ?? [];
    expect(squatAfter.every((set) => set.weightKg === null)).toBe(true);
    for (const set of squatAfter) {
      expect((await getSetById(set.id, seeded))?.weightKg).toBeNull();
    }
  });
});
