/**
 * 5 项确认优化回归：
 * 1. 正式组完成后次数 / 时长向后跟随，且严格保持 targetReps 不变；
 * 2. 大屏快捷时长写回动作级 rest_seconds，±30s 微调不写回，且不改原训练计划；
 * 3. syncActiveSessionFromPlan 安全合并边界（已完成组保留 / 新增动作继承 / 更新目标 / 增删未完成组 / 已删动作处理 / 同步标记）；
 * 4. diagnostic_logs 800 条滚动裁剪、脱敏与不进入业务备份。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import {
  addPlanExercise,
  createPlan,
  getPlanWithDetails,
  removePlanExercise,
  upsertPlanExerciseTarget,
} from '../db/repositories/planRepo';
import {
  checkPlanUpdatedForActiveSession,
  finishSession,
  listSessionExercises,
  startSessionFromPlan,
  syncActiveSessionFromPlan,
  updateSessionExerciseRestSeconds,
} from '../db/repositories/sessionRepo';
import { getSetById, listSetsBySession } from '../db/repositories/setRepo';
import { exportFullBackup } from '../db/repositories/backupRepo';
import { FULL_BACKUP_TABLES, parseAndValidateBackup } from '../domain/backup';
import {
  computeFollowForwardUpdates,
  type FollowForwardField,
  type WeightFollowForwardSet,
} from '../domain/workout';
import {
  DIAGNOSTIC_LOG_MAX_ROWS,
  buildDiagnosticLogText,
  countDiagnosticLogs,
  listDiagnosticLogs,
  logDiagnostic,
} from '../services/logger';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

type TestFollowForwardSet = WeightFollowForwardSet & {
  targetReps?: number | null;
};

function makeFollowForwardSet(
  id: string,
  overrides: Partial<TestFollowForwardSet> = {}
): TestFollowForwardSet {
  return {
    id,
    exerciseId: SEED_EXERCISE_IDS.benchPress,
    setIndex: 1,
    setType: 'normal',
    isCompleted: false,
    deletedAt: null,
    weightKg: null,
    assistWeightKg: null,
    reps: null,
    repsLeft: null,
    repsRight: null,
    durationSeconds: null,
    targetReps: 5,
    ...overrides,
  };
}

function expectNoTargetRepsPatch(
  updates: ReturnType<typeof computeFollowForwardUpdates>
): void {
  for (const update of updates) {
    expect(Object.keys(update.patch)).not.toContain('targetReps');
  }
}

describe('字段级向后跟随纯判定：次数 / 时长且保持 targetReps 不变', () => {
  test('负重动作同步重量与次数；手改按字段粒度保留；targetReps 永不写入', () => {
    const completed = makeFollowForwardSet('done', {
      setIndex: 1,
      isCompleted: true,
      weightKg: 100,
      reps: 8,
      targetReps: 5,
    });
    const manualFields = new Map<string, Set<FollowForwardField>>();
    manualFields.set('manual-weight', new Set<FollowForwardField>(['weight']));
    manualFields.set('manual-reps', new Set<FollowForwardField>(['reps']));

    const sets: TestFollowForwardSet[] = [
      completed,
      makeFollowForwardSet('next', {
        setIndex: 2,
        weightKg: 80,
        reps: 5,
        targetReps: 5,
      }),
      makeFollowForwardSet('manual-weight', {
        setIndex: 3,
        weightKg: 70,
        reps: 5,
        targetReps: 5,
      }),
      makeFollowForwardSet('manual-reps', {
        setIndex: 4,
        weightKg: 80,
        reps: 6,
        targetReps: 5,
      }),
      makeFollowForwardSet('empty', {
        setIndex: 5,
        weightKg: null,
        reps: null,
        targetReps: 5,
      }),
      makeFollowForwardSet('warmup', {
        setIndex: 6,
        setType: 'warmup',
        weightKg: 40,
        reps: 10,
        targetReps: 5,
      }),
      makeFollowForwardSet('other', {
        setIndex: 7,
        exerciseId: SEED_EXERCISE_IDS.barbellSquat,
        weightKg: 80,
        reps: 5,
        targetReps: 5,
      }),
      makeFollowForwardSet('before', {
        setIndex: 0,
        weightKg: 80,
        reps: 5,
        targetReps: 5,
      }),
    ];

    const updates = computeFollowForwardUpdates({
      completedSet: completed,
      trackingType: 'weight_reps',
      sets,
      manuallyEditedFields: manualFields,
    });
    expectNoTargetRepsPatch(updates);
    expect(updates).toEqual([
      { setId: 'next', patch: { weightKg: 100, reps: 8 } },
      { setId: 'manual-weight', patch: { reps: 8 } },
      { setId: 'manual-reps', patch: { weightKg: 100 } },
      { setId: 'empty', patch: { weightKg: 100, reps: 8 } },
    ]);
    expect(completed.targetReps).toBe(5);
  });

  test('单侧动作同步 repsLeft / repsRight，不同步 targetReps', () => {
    const completed = makeFollowForwardSet('done', {
      setIndex: 1,
      isCompleted: true,
      weightKg: 20,
      reps: 5,
      repsLeft: 9,
      repsRight: 8,
      targetReps: 5,
    });
    const next = makeFollowForwardSet('next', {
      setIndex: 2,
      weightKg: 20,
      reps: 5,
      repsLeft: 5,
      repsRight: 5,
      targetReps: 5,
    });
    const updates = computeFollowForwardUpdates({
      completedSet: completed,
      trackingType: 'weight_reps',
      sets: [completed, next],
      isUnilateral: true,
    });
    expectNoTargetRepsPatch(updates);
    expect(updates).toEqual([
      { setId: 'next', patch: { repsLeft: 9, repsRight: 8 } },
    ]);
  });

  test('计时动作同步 durationSeconds，手改非空时长保留，targetReps 不变', () => {
    const completed = makeFollowForwardSet('done', {
      exerciseId: SEED_EXERCISE_IDS.plank,
      setIndex: 1,
      isCompleted: true,
      durationSeconds: 75,
      targetReps: 45,
    });
    const manualFields = new Map<string, Set<FollowForwardField>>();
    manualFields.set('manual', new Set<FollowForwardField>(['duration']));
    const updates = computeFollowForwardUpdates({
      completedSet: completed,
      trackingType: 'duration',
      sets: [
        completed,
        makeFollowForwardSet('next', {
          exerciseId: SEED_EXERCISE_IDS.plank,
          setIndex: 2,
          durationSeconds: 45,
          targetReps: 45,
        }),
        makeFollowForwardSet('manual', {
          exerciseId: SEED_EXERCISE_IDS.plank,
          setIndex: 3,
          durationSeconds: 60,
          targetReps: 45,
        }),
        makeFollowForwardSet('empty', {
          exerciseId: SEED_EXERCISE_IDS.plank,
          setIndex: 4,
          durationSeconds: null,
          targetReps: 45,
        }),
      ],
      manuallyEditedFields: manualFields,
    });
    expectNoTargetRepsPatch(updates);
    expect(updates).toEqual([
      { setId: 'next', patch: { durationSeconds: 75 } },
      { setId: 'empty', patch: { durationSeconds: 75 } },
    ]);
  });

  test('热身组 / 未完成 / 已软删的完成组不触发跟随', () => {
    const completed = makeFollowForwardSet('done', {
      setIndex: 1,
      isCompleted: true,
      weightKg: 100,
      reps: 8,
    });
    const next = makeFollowForwardSet('next', { setIndex: 2 });
    expect(
      computeFollowForwardUpdates({
        completedSet: { ...completed, setType: 'warmup' },
        trackingType: 'weight_reps',
        sets: [{ ...completed, setType: 'warmup' }, next],
      })
    ).toEqual([]);
    expect(
      computeFollowForwardUpdates({
        completedSet: { ...completed, isCompleted: false },
        trackingType: 'weight_reps',
        sets: [{ ...completed, isCompleted: false }, next],
      })
    ).toEqual([]);
    expect(
      computeFollowForwardUpdates({
        completedSet: { ...completed, deletedAt: '2026-06-10T10:00:00.000Z' },
        trackingType: 'weight_reps',
        sets: [{ ...completed, deletedAt: '2026-06-10T10:00:00.000Z' }, next],
      })
    ).toEqual([]);
  });
});

async function createPlanWithTargets(
  db: SeededTestDb,
  name: string,
  items: Array<{
    exerciseId: string;
    targetSets: number;
    targetReps: number;
    restSeconds: number;
  }>
): Promise<string> {
  const plan = await createPlan({ name, note: null }, db);
  for (const item of items) {
    await addPlanExercise(
      { planId: plan.id, exerciseId: item.exerciseId },
      db
    );
    const detail = await getPlanWithDetails(plan.id, db);
    const planItem = detail?.items.find(
      (entry) => entry.exercise.id === item.exerciseId
    );
    if (!planItem) {
      throw new Error(`计划动作未创建：${item.exerciseId}`);
    }
    await upsertPlanExerciseTarget(
      {
        planExerciseId: planItem.planExercise.id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: item.targetSets,
        targetReps: item.targetReps,
        restSeconds: item.restSeconds,
      },
      db
    );
  }
  return plan.id;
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

describe('workoutStore：次数 / 时长向后跟随与组间休息写回', () => {
  let seeded: SeededTestDb;
  let benchPlanId: string;

  beforeEach(async () => {
    jest.resetModules();
    seeded = await createSeededTestDb();
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => seeded),
    }));
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 5, 20, 10, 0, 0));
    benchPlanId = await createPlanWithTargets(seeded, '归因优化计划', [
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        targetSets: 5,
        targetReps: 5,
        restSeconds: 60,
      },
    ]);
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
    await useWorkoutStore.getState().setCycleModeEnabled(true);
    return useWorkoutStore;
  }

  test('完成正式组后次数与重量向后跟随，手改字段保留，targetReps 与 SQLite 均不变', async () => {
    const store = await bootStore();
    await store
      .getState()
      .startWorkoutFromPlan(benchPlanId, WEEK_TYPE_IDS.strength);
    const sessionExercise = store
      .getState()
      .sessionExercises.find(
        (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
      )!;
    const sets =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(sets).toHaveLength(5);

    await store
      .getState()
      .updateSetFields(sets[0].id, { weightKg: 100, reps: 8 });
    await store.getState().updateSetFields(sets[2].id, { reps: 6 });
    await store.getState().completeSet(sets[0].id);

    const after =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(after.map((set) => set.weightKg)).toEqual([100, 100, 100, 100, 100]);
    expect(after.map((set) => set.reps)).toEqual([8, 8, 6, 8, 8]);
    expect(after.map((set) => set.targetReps)).toEqual([5, 5, 5, 5, 5]);

    for (const set of after) {
      const persisted = await getSetById(set.id, seeded);
      expect(persisted?.targetReps).toBe(5);
      expect(persisted?.weightKg).toBe(100);
    }
    expect((await getSetById(after[2].id, seeded))?.reps).toBe(6);
    expect((await getSetById(after[1].id, seeded))?.reps).toBe(8);
  });

  test('计时动作完成正式组后 durationSeconds 向后跟随且 targetReps 保持', async () => {
    const plankPlanId = await createPlanWithTargets(seeded, '计时优化计划', [
      {
        exerciseId: SEED_EXERCISE_IDS.plank,
        targetSets: 3,
        targetReps: 45,
        restSeconds: 90,
      },
    ]);
    const store = await bootStore();
    await store
      .getState()
      .startWorkoutFromPlan(plankPlanId, WEEK_TYPE_IDS.strength);
    const sessionExercise = store
      .getState()
      .sessionExercises.find(
        (item) => item.exerciseId === SEED_EXERCISE_IDS.plank
      )!;
    const sets =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(sets).toHaveLength(3);
    expect(sets.every((set) => set.targetReps === 45)).toBe(true);

    await store
      .getState()
      .updateSetFields(sets[0].id, { durationSeconds: 75 });
    await store.getState().completeSet(sets[0].id);

    const after =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(after.map((set) => set.durationSeconds)).toEqual([75, 75, 75]);
    expect(after.map((set) => set.targetReps)).toEqual([45, 45, 45]);
    for (const set of after) {
      const persisted = await getSetById(set.id, seeded);
      expect(persisted?.durationSeconds).toBe(75);
      expect(persisted?.targetReps).toBe(45);
    }
  });

  test('大屏快捷时长写回动作级 rest_seconds；±30s 不写回；原训练计划模板不变', async () => {
    const store = await bootStore();
    await store
      .getState()
      .startWorkoutFromPlan(benchPlanId, WEEK_TYPE_IDS.strength);
    const sessionExercise = store
      .getState()
      .sessionExercises.find(
        (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
      )!;
    const sets =
      store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    const templateBefore = await snapshotPlanTemplate(seeded);
    const restRow = async () =>
      seeded.getFirstAsync<{ rest_seconds: number | null }>(
        'SELECT rest_seconds FROM session_exercises WHERE id = ?',
        [sessionExercise.id]
      );

    const startedAt = Date.now();
    await store.getState().completeSet(sets[0].id);
    expect(store.getState().restSessionExerciseId).toBe(sessionExercise.id);
    expect(store.getState().restEndTimestampMs).toBe(startedAt + 60_000);
    expect((await restRow())?.rest_seconds).toBe(60);

    jest.advanceTimersByTime(10_000);
    await store.getState().extendRest();
    expect((await restRow())?.rest_seconds).toBe(60);
    expect(store.getState().restEndTimestampMs).toBe(startedAt + 90_000);

    jest.advanceTimersByTime(10_000);
    await store.getState().adjustRest(-30);
    expect((await restRow())?.rest_seconds).toBe(60);
    expect(store.getState().restEndTimestampMs).toBe(startedAt + 60_000);

    await store.getState().setRestDuration(180);
    expect((await restRow())?.rest_seconds).toBe(180);
    expect(
      store
        .getState()
        .sessionExercises.find((item) => item.id === sessionExercise.id)
        ?.restSeconds
    ).toBe(180);
    expect(store.getState().restEndTimestampMs).toBe(startedAt + 180_000);
    expect(await snapshotPlanTemplate(seeded)).toEqual(templateBefore);

    await store.getState().updateTodayExerciseRestSeconds(sessionExercise.id, 90);
    expect((await restRow())?.rest_seconds).toBe(90);
    expect(
      store
        .getState()
        .sessionExercises.find((item) => item.id === sessionExercise.id)
        ?.restSeconds
    ).toBe(90);
    expect(await snapshotPlanTemplate(seeded)).toEqual(templateBefore);
  });
});

describe('syncActiveSessionFromPlan：安全合并边界与同步标记', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    db.close();
  });

  test('保留已完成组、追加新动作并继承同次数重量、更新目标、处理计划已删动作', async () => {
    // 1) 预先准备同 (动作, 力量周, 同目标次数 5) 的历史重量 40kg
    jest.setSystemTime(new Date(2026, 5, 18, 9, 0, 0));
    const historyPlanId = await createPlanWithTargets(db, '历史继承计划', [
      {
        exerciseId: SEED_EXERCISE_IDS.overheadPress,
        targetSets: 4,
        targetReps: 5,
        restSeconds: 120,
      },
    ]);
    const history = await startSessionFromPlan(
      { planId: historyPlanId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-06-18' },
      db
    );
    const historyCompletedAt = '2026-06-18T09:30:00.000Z';
    await db.runAsync(
      `UPDATE workout_sets
       SET weight_kg = 40, reps = 5, is_completed = 1, completed_at = ?, updated_at = ?
       WHERE session_id = ?`,
      [historyCompletedAt, historyCompletedAt, history.session.id]
    );
    await finishSession(history.session.id, historyCompletedAt, db);

    // 2) 当前进行中训练：卧推 4x5 / 划船 3x8 / 弯举 3x10 / 深蹲 5x5
    jest.setSystemTime(new Date(2026, 5, 20, 10, 0, 0));
    const planId = await createPlanWithTargets(db, '同步边界计划', [
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        targetSets: 4,
        targetReps: 5,
        restSeconds: 120,
      },
      {
        exerciseId: SEED_EXERCISE_IDS.barbellRow,
        targetSets: 3,
        targetReps: 8,
        restSeconds: 90,
      },
      {
        exerciseId: SEED_EXERCISE_IDS.barbellCurl,
        targetSets: 3,
        targetReps: 10,
        restSeconds: 60,
      },
      {
        exerciseId: SEED_EXERCISE_IDS.barbellSquat,
        targetSets: 5,
        targetReps: 5,
        restSeconds: 180,
      },
    ]);
    const started = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-06-20' },
      db
    );
    const sessionId = started.session.id;
    const initialExercises = await listSessionExercises(sessionId, db);
    const byExercise = (exerciseId: string) =>
      initialExercises.find((item) => item.exerciseId === exerciseId)!;
    const benchSets = await listSetsBySession(sessionId, db);
    const benchSetIds = benchSets
      .filter((set) => set.exerciseId === SEED_EXERCISE_IDS.benchPress)
      .sort((left, right) => left.setIndex - right.setIndex)
      .map((set) => set.id);
    const curlSetIds = benchSets
      .filter((set) => set.exerciseId === SEED_EXERCISE_IDS.barbellCurl)
      .sort((left, right) => left.setIndex - right.setIndex)
      .map((set) => set.id);

    const completedAt = '2026-06-20T10:05:00.000Z';
    await db.runAsync(
      `UPDATE workout_sets
       SET weight_kg = 100, reps = 5, is_completed = 1, completed_at = ?, updated_at = ?
       WHERE id IN (?, ?)`,
      [completedAt, completedAt, benchSetIds[0], benchSetIds[1]]
    );
    await db.runAsync(
      `UPDATE workout_sets
       SET weight_kg = 20, reps = 10, is_completed = 1, completed_at = ?, updated_at = ?
       WHERE id = ?`,
      [completedAt, completedAt, curlSetIds[0]]
    );
    const completedIds = [benchSetIds[0], benchSetIds[1], curlSetIds[0]];
    const completedRowsBefore = await db.getAllAsync<Record<string, unknown>>(
      `SELECT * FROM workout_sets WHERE id IN (?, ?, ?) ORDER BY id`,
      completedIds
    );

    // 3) 修改训练计划（时间推进，确保 plans.updated_at 晚于会话创建时间）
    jest.advanceTimersByTime(10_000);
    const detailBeforeEdit = await getPlanWithDetails(planId, db);
    const planItemOf = (exerciseId: string) =>
      detailBeforeEdit!.items.find(
        (item) => item.exercise.id === exerciseId
      )!.planExercise;
    await upsertPlanExerciseTarget(
      {
        planExerciseId: planItemOf(SEED_EXERCISE_IDS.benchPress).id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 3,
        targetReps: 6,
        restSeconds: 150,
      },
      db
    );
    await upsertPlanExerciseTarget(
      {
        planExerciseId: planItemOf(SEED_EXERCISE_IDS.barbellRow).id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 5,
        targetReps: 8,
        restSeconds: 100,
      },
      db
    );
    await removePlanExercise(planItemOf(SEED_EXERCISE_IDS.barbellCurl).id, db);
    await removePlanExercise(planItemOf(SEED_EXERCISE_IDS.barbellSquat).id, db);
    await addPlanExercise(
      { planId, exerciseId: SEED_EXERCISE_IDS.overheadPress },
      db
    );
    const detailAfterAdd = await getPlanWithDetails(planId, db);
    const addedItem = detailAfterAdd!.items.find(
      (item) => item.exercise.id === SEED_EXERCISE_IDS.overheadPress
    )!;
    await upsertPlanExerciseTarget(
      {
        planExerciseId: addedItem.planExercise.id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 4,
        targetReps: 5,
        restSeconds: 120,
      },
      db
    );

    const checkBefore = await checkPlanUpdatedForActiveSession(sessionId, db);
    expect(checkBefore?.needsSync).toBe(true);
    expect(checkBefore?.planId).toBe(planId);

    const templateBeforeSync = await snapshotPlanTemplate(db);
    const result = await syncActiveSessionFromPlan(sessionId, db);
    expect(result).not.toBeNull();
    expect(result?.summary).toEqual({
      addedExercises: 1,
      updatedExercises: 2,
      removedExercises: 1,
      addedSets: 6,
      removedSets: 1,
    });
    expect(await snapshotPlanTemplate(db)).toEqual(templateBeforeSync);

    // (a) 所有已完成组 100% 保留不动（含原 target_reps 与 updated_at）
    const completedRowsAfter = await db.getAllAsync<Record<string, unknown>>(
      `SELECT * FROM workout_sets WHERE id IN (?, ?, ?) ORDER BY id`,
      completedIds
    );
    expect(completedRowsAfter).toEqual(completedRowsBefore);

    // (c) 卧推目标 3x6 休息 150：只软删 1 个未完成组，已完成组保持
    const benchExerciseRow = await db.getFirstAsync<{
      target_sets: number;
      target_reps: number;
      rest_seconds: number;
    }>(
      'SELECT target_sets, target_reps, rest_seconds FROM session_exercises WHERE id = ?',
      [byExercise(SEED_EXERCISE_IDS.benchPress).id]
    );
    expect(benchExerciseRow).toEqual({
      target_sets: 3,
      target_reps: 6,
      rest_seconds: 150,
    });
    const benchRowsAfter = await db.getAllAsync<{
      id: string;
      is_completed: number;
      deleted_at: string | null;
      target_reps: number;
    }>(
      `SELECT id, is_completed, deleted_at, target_reps FROM workout_sets
       WHERE session_exercise_id = ? AND set_type = 'normal'
       ORDER BY set_index ASC`,
      [byExercise(SEED_EXERCISE_IDS.benchPress).id]
    );
    expect(benchRowsAfter).toHaveLength(4);
    expect(
      benchRowsAfter.filter((row) => row.deleted_at == null)
    ).toHaveLength(3);
    expect(
      benchRowsAfter.filter((row) => row.is_completed === 1)
    ).toHaveLength(2);
    const deletedBench = benchRowsAfter.filter((row) => row.deleted_at != null);
    expect(deletedBench).toHaveLength(1);
    expect(deletedBench[0].is_completed).toBe(0);
    const activeBenchUncompleted = benchRowsAfter.filter(
      (row) => row.deleted_at == null && row.is_completed === 0
    );
    expect(activeBenchUncompleted).toHaveLength(1);
    expect(activeBenchUncompleted[0].target_reps).toBe(6);

    // 划船 3x8 → 5x8 休息 100：补齐 2 组未完成正式组
    const rowExerciseRow = await db.getFirstAsync<{
      target_sets: number;
      target_reps: number;
      rest_seconds: number;
    }>(
      'SELECT target_sets, target_reps, rest_seconds FROM session_exercises WHERE id = ?',
      [byExercise(SEED_EXERCISE_IDS.barbellRow).id]
    );
    expect(rowExerciseRow).toEqual({
      target_sets: 5,
      target_reps: 8,
      rest_seconds: 100,
    });
    const rowSetsAfter = await listSetsBySession(sessionId, db);
    expect(
      rowSetsAfter.filter(
        (set) => set.exerciseId === SEED_EXERCISE_IDS.barbellRow
      )
    ).toHaveLength(5);

    // (d) 弯举有已完成组 → 动作与已完成组保留；深蹲 0 组完成 → 动作与组软删
    const curlRow = await db.getFirstAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM session_exercises WHERE id = ?',
      [byExercise(SEED_EXERCISE_IDS.barbellCurl).id]
    );
    expect(curlRow?.deleted_at).toBeNull();
    expect(
      rowSetsAfter.filter(
        (set) => set.exerciseId === SEED_EXERCISE_IDS.barbellCurl
      )
    ).toHaveLength(3);
    const squatRow = await db.getFirstAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM session_exercises WHERE id = ?',
      [byExercise(SEED_EXERCISE_IDS.barbellSquat).id]
    );
    expect(squatRow?.deleted_at).not.toBeNull();
    const squatSetRows = await db.getAllAsync<{ deleted_at: string | null }>(
      `SELECT deleted_at FROM workout_sets
       WHERE session_exercise_id = ?`,
      [byExercise(SEED_EXERCISE_IDS.barbellSquat).id]
    );
    expect(squatSetRows.length).toBeGreaterThan(0);
    expect(squatSetRows.every((row) => row.deleted_at !== null)).toBe(true);

    // (b) 计划新增动作：追加到末尾、按当前周类型生成 4 组并继承同次数重量 40kg
    const finalExercises = await listSessionExercises(sessionId, db);
    const overheadExercise = finalExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.overheadPress
    )!;
    expect(overheadExercise).toBeDefined();
    expect(overheadExercise.position).toBe(
      Math.max(...finalExercises.map((item) => item.position))
    );
    expect(overheadExercise.targetSets).toBe(4);
    expect(overheadExercise.targetReps).toBe(5);
    expect(overheadExercise.restSeconds).toBe(120);
    const overheadSets = rowSetsAfter
      .filter((set) => set.exerciseId === SEED_EXERCISE_IDS.overheadPress)
      .sort((left, right) => left.setIndex - right.setIndex);
    expect(overheadSets).toHaveLength(4);
    expect(
      overheadSets.every(
        (set) =>
          set.weightKg === 40 &&
          set.targetReps === 5 &&
          set.reps === 5 &&
          !set.isCompleted
      )
    ).toBe(true);

    // 同步标记：同步后不再提示；再次改计划后重新提示
    expect(
      (await checkPlanUpdatedForActiveSession(sessionId, db))?.needsSync
    ).toBe(false);
    jest.advanceTimersByTime(5_000);
    await upsertPlanExerciseTarget(
      {
        planExerciseId: planItemOf(SEED_EXERCISE_IDS.barbellRow).id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 5,
        targetReps: 8,
        restSeconds: 110,
      },
      db
    );
    expect(
      (await checkPlanUpdatedForActiveSession(sessionId, db))?.needsSync
    ).toBe(true);
  });

  test('updateSessionExerciseRestSeconds 只改 session_exercises，不触碰训练计划模板', async () => {
    const planId = await createPlanWithTargets(db, '动作休息计划', [
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        targetSets: 3,
        targetReps: 5,
        restSeconds: 60,
      },
    ]);
    const started = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-06-20' },
      db
    );
    const sessionExercise = (await listSessionExercises(started.session.id, db))[0];
    const templateBefore = await snapshotPlanTemplate(db);
    await updateSessionExerciseRestSeconds(sessionExercise.id, 75, db);
    expect(
      (
        await db.getFirstAsync<{ rest_seconds: number | null }>(
          'SELECT rest_seconds FROM session_exercises WHERE id = ?',
          [sessionExercise.id]
        )
      )?.rest_seconds
    ).toBe(75);
    expect(await snapshotPlanTemplate(db)).toEqual(templateBefore);
  });
});

describe('诊断日志：800 条滚动裁剪、脱敏与不进入业务备份', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  test('超过 800 条自动滚动保留最新 800 条，摘要文本可用', async () => {
    expect(DIAGNOSTIC_LOG_MAX_ROWS).toBe(800);
    for (let index = 0; index < 805; index += 1) {
      await logDiagnostic('test_trim', { index }, 'info', db);
    }
    expect(await countDiagnosticLogs(db)).toBe(800);
    const logs = await listDiagnosticLogs(800, db);
    expect(logs).toHaveLength(800);
    expect(logs[0].detail).toContain('"index":804');
    expect(logs[logs.length - 1].detail).toContain('"index":5');
    const text = await buildDiagnosticLogText(800, db);
    expect(text).toContain('test_trim');
    expect(text).toContain('"index":804');
    expect(text).not.toContain('"index":4}');
  });

  test('敏感字段与文本片段严格脱敏，绝不记录口令 / 邀请码', async () => {
    await logDiagnostic(
      'secret_check',
      {
        password: 'raw-password-123',
        inviteCode: 'INV-RAW-888',
        nested: {
          token: 'raw-token-abc',
          text: '邀请码=INVITE-IN-TEXT 口令: raw-pass-in-text',
        },
      },
      'info',
      db
    );
    const latest = (await listDiagnosticLogs(1, db))[0];
    const serialized = `${latest.message ?? ''} ${latest.detail ?? ''}`;
    expect(serialized).toContain('[REDACTED]');
    expect(serialized).not.toContain('raw-password-123');
    expect(serialized).not.toContain('INV-RAW-888');
    expect(serialized).not.toContain('raw-token-abc');
    expect(serialized).not.toContain('INVITE-IN-TEXT');
    expect(serialized).not.toContain('raw-pass-in-text');
  });

  test('diagnostic_logs 不在业务备份白名单，导出 JSON 不包含诊断日志内容', async () => {
    expect(FULL_BACKUP_TABLES).not.toContain('diagnostic_logs');
    await logDiagnostic(
      'backup_marker',
      { marker: 'DIAG_ONLY_MARKER' },
      'info',
      db
    );
    const exported = await exportFullBackup(db);
    expect(Object.keys(exported.tables)).not.toContain('diagnostic_logs');
    expect(JSON.stringify(exported)).not.toContain('DIAG_ONLY_MARKER');
    expect(() => parseAndValidateBackup(JSON.stringify(exported))).not.toThrow();
  });
});
