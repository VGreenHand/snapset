/**
 * 回归：按训练计划开练时，自动把同一模板上次 0 组完成的动作后置到末尾，
 * 并把新生成的 session_exercises.id 写入 active_skipped_exercise_ids 与 store.skippedExerciseIds。
 * 覆盖：部分未练自动折叠 / 首次开练 / 全 0 保护 / 再次完成训练后不再折叠。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import {
  addPlanExercise,
  createPlan,
  getPlanWithDetails,
  upsertPlanExerciseTarget,
} from '../db/repositories/planRepo';
import {
  finishSession,
  listSessionExercises,
  startSessionFromPlan,
} from '../db/repositories/sessionRepo';
import {
  getActiveSkippedExerciseIds,
  getSetting,
} from '../db/repositories/settingsRepo';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

const PLAN_EXERCISE_ORDER = [
  SEED_EXERCISE_IDS.benchPress,
  SEED_EXERCISE_IDS.barbellRow,
  SEED_EXERCISE_IDS.barbellSquat,
] as const;

async function createOrderedPlan(
  db: SeededTestDb,
  name: string
): Promise<string> {
  const plan = await createPlan({ name, note: null }, db);
  for (const exerciseId of PLAN_EXERCISE_ORDER) {
    const item = await addPlanExercise({ planId: plan.id, exerciseId }, db);
    await upsertPlanExerciseTarget(
      {
        planExerciseId: item.planExercise.id,
        weekTypeId: WEEK_TYPE_IDS.plain,
        targetSets: 2,
        targetReps: 8,
        restSeconds: 60,
      },
      db
    );
  }
  return plan.id;
}

async function completeSetsForExercises(
  db: SeededTestDb,
  sessionId: string,
  exerciseIds: readonly string[],
  completedAt: string
): Promise<void> {
  for (const exerciseId of exerciseIds) {
    await db.runAsync(
      `UPDATE workout_sets
       SET is_completed = 1, completed_at = ?, reps = COALESCE(reps, target_reps), updated_at = ?
       WHERE session_id = ? AND exercise_id = ? AND deleted_at IS NULL`,
      [completedAt, completedAt, sessionId, exerciseId]
    );
  }
}

async function snapshotPlanTemplate(db: SeededTestDb): Promise<{
  plans: unknown[];
  planExercises: unknown[];
  targets: unknown[];
}> {
  return {
    plans: await db.getAllAsync('SELECT * FROM plans ORDER BY id'),
    planExercises: await db.getAllAsync(
      'SELECT * FROM plan_exercises ORDER BY id'
    ),
    targets: await db.getAllAsync(
      'SELECT * FROM plan_exercise_targets ORDER BY id'
    ),
  };
}

describe('按计划开练：上次未练动作自动后置并折叠', () => {
  let seeded: SeededTestDb;
  let planId: string;

  beforeEach(async () => {
    jest.resetModules();
    seeded = await createSeededTestDb();
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => seeded),
    }));
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 5, 20, 10, 0, 0));
    planId = await createOrderedPlan(seeded, '自动折叠计划');
  });

  afterEach(async () => {
    const { closeDatabase } =
      require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.useRealTimers();
    jest.dontMock('expo-sqlite');
    seeded.close();
  });

  async function bootStore() {
    const { useWorkoutStore } =
      require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    return useWorkoutStore;
  }

  test('同模板上次部分动作 0 组完成：未练动作排在末尾并自动进入 skippedExerciseIds，原模板顺序不变', async () => {
    const history = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.plain, localDate: '2026-06-18' },
      seeded
    );
    const historyRow = history.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.barbellRow
    )!;
    await completeSetsForExercises(
      seeded,
      history.session.id,
      [SEED_EXERCISE_IDS.benchPress, SEED_EXERCISE_IDS.barbellSquat],
      '2026-06-18T09:30:00.000Z'
    );
    await finishSession(history.session.id, '2026-06-18T10:00:00.000Z', seeded);

    const templateBefore = await snapshotPlanTemplate(seeded);
    const store = await bootStore();
    const session = await store.getState().startWorkoutFromPlan(planId);

    const sessionExercises = store.getState().sessionExercises;
    expect(sessionExercises.map((item) => item.exerciseId)).toEqual([
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellSquat,
      SEED_EXERCISE_IDS.barbellRow,
    ]);
    const folded = sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.barbellRow
    )!;
    // 命中的是新 session_exercises.id，而不是上次历史快照 id
    expect(folded.id).not.toBe(historyRow.id);
    expect(store.getState().skippedExerciseIds).toEqual([folded.id]);
    expect(await getActiveSkippedExerciseIds(seeded)).toEqual([folded.id]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBe(
      JSON.stringify([folded.id])
    );
    // 新快照落库顺序与内存一致
    expect(
      (await listSessionExercises(session.id, seeded)).map(
        (item) => item.exerciseId
      )
    ).toEqual([
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellSquat,
      SEED_EXERCISE_IDS.barbellRow,
    ]);
    // 原训练计划模板未被修改，原顺序仍为 卧推 → 划船 → 深蹲
    expect(await snapshotPlanTemplate(seeded)).toEqual(templateBefore);
    const detail = await getPlanWithDetails(planId, seeded);
    expect(detail?.items.map((item) => item.exercise.id)).toEqual([
      ...PLAN_EXERCISE_ORDER,
    ]);
  });

  test('首次开练（无已完成历史）：保持原顺序且 skippedExerciseIds 为空', async () => {
    const store = await bootStore();
    await store.getState().startWorkoutFromPlan(planId);

    expect(store.getState().sessionExercises.map((item) => item.exerciseId)).toEqual([
      ...PLAN_EXERCISE_ORDER,
    ]);
    expect(store.getState().skippedExerciseIds).toEqual([]);
    expect(await getActiveSkippedExerciseIds(seeded)).toEqual([]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBeNull();
  });

  test('上次全部动作均 0 组完成（全 0 保护）：不自动折叠，保持原顺序', async () => {
    const history = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.plain, localDate: '2026-06-18' },
      seeded
    );
    await finishSession(history.session.id, '2026-06-18T10:00:00.000Z', seeded);

    const store = await bootStore();
    await store.getState().startWorkoutFromPlan(planId);

    expect(store.getState().sessionExercises.map((item) => item.exerciseId)).toEqual([
      ...PLAN_EXERCISE_ORDER,
    ]);
    expect(store.getState().skippedExerciseIds).toEqual([]);
    expect(await getActiveSkippedExerciseIds(seeded)).toEqual([]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBeNull();
  });

  test('再次完成训练且练了上次没练的动作：下次开练不再折叠该动作', async () => {
    const firstHistory = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.plain, localDate: '2026-06-18' },
      seeded
    );
    await completeSetsForExercises(
      seeded,
      firstHistory.session.id,
      [SEED_EXERCISE_IDS.benchPress, SEED_EXERCISE_IDS.barbellSquat],
      '2026-06-18T09:30:00.000Z'
    );
    await finishSession(
      firstHistory.session.id,
      '2026-06-18T10:00:00.000Z',
      seeded
    );

    const store = await bootStore();
    const secondSession = await store.getState().startWorkoutFromPlan(planId);
    expect(store.getState().sessionExercises.map((item) => item.exerciseId)).toEqual([
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellSquat,
      SEED_EXERCISE_IDS.barbellRow,
    ]);

    // 第二次训练把上次没练的杠铃划船也练完，再正常结束训练
    await completeSetsForExercises(
      seeded,
      secondSession.id,
      [...PLAN_EXERCISE_ORDER],
      '2026-06-20T10:05:00.000Z'
    );
    await store.getState().finishWorkout();
    expect(
      (await listSessionExercises(secondSession.id, seeded)).map(
        (item) => item.exerciseId
      )
    ).toEqual(expect.arrayContaining([SEED_EXERCISE_IDS.barbellRow]));

    const thirdSession = await store.getState().startWorkoutFromPlan(planId);
    expect(thirdSession.id).not.toBe(secondSession.id);
    expect(store.getState().sessionExercises.map((item) => item.exerciseId)).toEqual([
      ...PLAN_EXERCISE_ORDER,
    ]);
    expect(store.getState().skippedExerciseIds).toEqual([]);
    expect(await getActiveSkippedExerciseIds(seeded)).toEqual([]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBeNull();
  });

  test('周期记忆按 (plan_id, week_type_id) 隔离：耐力周未练不影响力量周与首次减载周', async () => {
    // 力量周：全部 3 个动作都完成
    const strengthHistory = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-06-15' },
      seeded
    );
    await completeSetsForExercises(
      seeded,
      strengthHistory.session.id,
      [...PLAN_EXERCISE_ORDER],
      '2026-06-15T09:30:00.000Z'
    );
    await finishSession(
      strengthHistory.session.id,
      '2026-06-15T10:00:00.000Z',
      seeded
    );

    // 耐力周（时间更新）：未练杠铃深蹲
    const enduranceHistory = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.endurance, localDate: '2026-06-18' },
      seeded
    );
    await completeSetsForExercises(
      seeded,
      enduranceHistory.session.id,
      [SEED_EXERCISE_IDS.benchPress, SEED_EXERCISE_IDS.barbellRow],
      '2026-06-18T09:30:00.000Z'
    );
    await finishSession(
      enduranceHistory.session.id,
      '2026-06-18T10:00:00.000Z',
      seeded
    );

    // 1. 下次力量周开练：不受耐力周未练深蹲影响，全部激活且保持原顺序
    const nextStrength = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-06-22' },
      seeded
    );
    expect(nextStrength.sessionExercises.map((item) => item.exerciseId)).toEqual([
      ...PLAN_EXERCISE_ORDER,
    ]);
    expect(nextStrength.autoSkippedExerciseIds).toEqual([]);

    // 2. 下次耐力周开练：杠铃深蹲自动后置并折叠
    const nextEndurance = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.endurance, localDate: '2026-06-25' },
      seeded
    );
    expect(nextEndurance.sessionExercises.map((item) => item.exerciseId)).toEqual([
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellRow,
      SEED_EXERCISE_IDS.barbellSquat,
    ]);
    expect(nextEndurance.autoSkippedExerciseIds).toEqual([
      nextEndurance.sessionExercises[2].id,
    ]);

    // 3. 首次减载周开练（无历史）：全部激活，不串用耐力周记录
    const firstDeload = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.deload, localDate: '2026-06-29' },
      seeded
    );
    expect(firstDeload.sessionExercises.map((item) => item.exerciseId)).toEqual([
      ...PLAN_EXERCISE_ORDER,
    ]);
    expect(firstDeload.autoSkippedExerciseIds).toEqual([]);
  });
});
