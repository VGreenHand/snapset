/**
 * M2 第二轮修复回归（真实内存 SQLite + 全局 Store）：
 * - 训练中直接切换训练周类型：0 组完成直接切换组次 / 目标 / 继承与灰字提示；
 *   有已完成组时保留已完成组与热身组，软删除未完成组并按新目标重建；
 * - 随时放弃训练：软删除训练日志与训练组、清空进行中日志与倒计时，不出现在历史查询；
 * - 大屏倒计时预设按本轮已休息时间连续计算，超过新目标时立即结束。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import { addPlanExercise, createPlan, upsertPlanExerciseTarget } from '../db/repositories/planRepo';
import {
  getRestTimerState,
  getSetting,
  saveCycleSettings,
} from '../db/repositories/settingsRepo';
import {
  finishSession,
  getActiveSession,
  getSessionById,
  listRecentSessions,
  startSessionFromPlan,
} from '../db/repositories/sessionRepo';
import { listSetsBySession } from '../db/repositories/setRepo';
import { getIsoWeekKey } from '../domain/plan';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

/** 写入一场已完成的历史训练日志（用于重量继承 / 其他周类型灰字提示） */
async function seedFinishedHistory(
  seeded: SeededTestDb,
  planId: string,
  weekTypeId: string,
  weightKg: number
): Promise<string> {
  const started = await startSessionFromPlan({ planId, weekTypeId }, seeded);
  const completedAt = '2026-06-16T09:30:00.000Z';
  const rows = await seeded.getAllAsync<{ id: string; target_reps: number | null }>(
    `SELECT id, target_reps FROM workout_sets
     WHERE session_id = ? AND deleted_at IS NULL`,
    [started.session.id]
  );
  for (const row of rows) {
    await seeded.runAsync(
      `UPDATE workout_sets
       SET weight_kg = ?, reps = ?, is_completed = 1, completed_at = ?, updated_at = ?
       WHERE id = ?`,
      [weightKg, row.target_reps, completedAt, completedAt, row.id]
    );
  }
  await finishSession(started.session.id, completedAt, seeded);
  return started.session.id;
}

describe('M2 第二轮修复：训练中切换训练周类型 / 放弃训练 / 倒计时连续计算', () => {
  let seeded: SeededTestDb;
  let planId: string;
  const currentWeekKey = getIsoWeekKey('2026-06-17');

  beforeEach(async () => {
    jest.resetModules();
    seeded = await createSeededTestDb();
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => seeded),
    }));
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 5, 17, 10, 0, 0)); // 本地 2026-06-17（2026-W25）

    const plan = await createPlan({ name: '第二轮修复计划', note: null }, seeded);
    planId = plan.id;
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.benchPress }, seeded);
    await saveCycleSettings(
      {
        cycleModeEnabled: true,
        currentWeekTypeId: WEEK_TYPE_IDS.strength,
        confirmedWeekKey: currentWeekKey,
        cycleSequenceIds: [
          WEEK_TYPE_IDS.strength,
          WEEK_TYPE_IDS.endurance,
          WEEK_TYPE_IDS.deload,
        ],
        cycleSequenceIndex: 0,
      },
      seeded
    );
  });

  afterEach(async () => {
    const { closeDatabase } = require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.useRealTimers();
    jest.dontMock('expo-sqlite');
    seeded.close();
  });

  it('0 组完成时从力量周切耐力周：组次 / 目标 / 灰字提示立即更新，未完成组按新周类型重建', async () => {
    await seedFinishedHistory(seeded, planId, WEEK_TYPE_IDS.strength, 80);

    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    const started = await useWorkoutStore
      .getState()
      .startWorkoutFromPlan(planId, WEEK_TYPE_IDS.strength);

    const before = useWorkoutStore.getState();
    const beforeExercise = before.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    )!;
    const beforeSets = before.setsBySessionExercise[beforeExercise.id] ?? [];
    expect(beforeExercise.targetSets).toBe(5);
    expect(beforeExercise.targetReps).toBe(5);
    expect(beforeSets).toHaveLength(5);
    expect(beforeSets.every((set) => set.targetReps === 5 && set.isCompleted === false)).toBe(true);
    expect(before.inheritanceBySessionExercise[beforeExercise.id]?.inheritedWeightKg).toBe(80);

    await useWorkoutStore.getState().switchActiveSessionWeekType(WEEK_TYPE_IDS.endurance);

    const state = useWorkoutStore.getState();
    expect(state.activeSession?.id).toBe(started.id);
    expect(state.activeSession?.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(state.cycleSettings.currentWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(state.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(state.cycleSettings.cycleSequenceIndex).toBe(1);

    const exercise = state.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    )!;
    expect(exercise.id).toBe(beforeExercise.id);
    expect(exercise.targetSets).toBe(4);
    expect(exercise.targetReps).toBe(12);
    expect(exercise.restSeconds).toBe(90);

    const sets = state.setsBySessionExercise[exercise.id] ?? [];
    expect(sets).toHaveLength(4);
    expect(
      sets.every(
        (set) =>
          set.setType === 'normal' &&
          set.isCompleted === false &&
          set.deletedAt === null &&
          set.targetReps === 12 &&
          set.reps === 12
      )
    ).toBe(true);

    // 力量周旧未完成组全部软删除（数据库保留墓碑）
    const deletedOldSets = await seeded.getAllAsync<{ id: string }>(
      `SELECT id FROM workout_sets
       WHERE session_id = ? AND deleted_at IS NOT NULL`,
      [started.id]
    );
    expect(deletedOldSets.map((row) => row.id).sort()).toEqual(
      beforeSets.map((set) => set.id).sort()
    );

    // 灰字提示切换到力量周参考，继承上下文按新周类型与新目标次数刷新
    const context = state.inheritanceBySessionExercise[exercise.id];
    expect(context).toBeDefined();
    expect(context.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(context.targetReps).toBe(12);
    expect(context.inheritedWeightKg).toBeNull();
    expect(context.otherWeekTypeHint).toBe('其他周类型最近：力量周 5次 @ 80kg');
  });

  it('力量周 0 组完成切耐力周：按耐力周同次数历史重量预填继承重量', async () => {
    await seedFinishedHistory(seeded, planId, WEEK_TYPE_IDS.endurance, 60);

    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    await useWorkoutStore.getState().startWorkoutFromPlan(planId, WEEK_TYPE_IDS.strength);

    await useWorkoutStore.getState().switchActiveSessionWeekType(WEEK_TYPE_IDS.endurance);

    const state = useWorkoutStore.getState();
    const exercise = state.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    )!;
    expect(exercise.targetSets).toBe(4);
    expect(exercise.targetReps).toBe(12);

    const sets = state.setsBySessionExercise[exercise.id] ?? [];
    expect(sets).toHaveLength(4);
    expect(sets.every((set) => set.targetReps === 12 && set.weightKg === 60)).toBe(true);
    expect(sets.every((set) => set.reps === 12 && set.isCompleted === false)).toBe(true);
    const context = state.inheritanceBySessionExercise[exercise.id];
    expect(context?.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(context?.inheritedWeightKg).toBe(60);
  });

  it('已有已完成组时切换：保留已完成正式组与热身组，未完成组按新目标重建并预填继承重量', async () => {
    await seedFinishedHistory(seeded, planId, WEEK_TYPE_IDS.endurance, 60);

    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    const started = await useWorkoutStore
      .getState()
      .startWorkoutFromPlan(planId, WEEK_TYPE_IDS.strength);

    const beforeState = useWorkoutStore.getState();
    const sessionExercise = beforeState.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    )!;
    const initialSets = beforeState.setsBySessionExercise[sessionExercise.id] ?? [];
    expect(initialSets).toHaveLength(5);
    const completedSet = initialSets[0];
    const oldUncompletedSets = initialSets.slice(1);

    await useWorkoutStore.getState().updateSetFields(completedSet.id, {
      weightKg: 80,
      reps: 5,
      isCompleted: true,
    });
    const warmupSet = await useWorkoutStore
      .getState()
      .addSet(sessionExercise.id, SEED_EXERCISE_IDS.benchPress, 'warmup');
    await useWorkoutStore.getState().updateSetFields(warmupSet.id, {
      weightKg: 40,
      reps: 10,
    });

    await useWorkoutStore.getState().switchActiveSessionWeekType(WEEK_TYPE_IDS.endurance);

    const state = useWorkoutStore.getState();
    const updatedExercise = state.sessionExercises.find(
      (item) => item.id === sessionExercise.id
    )!;
    expect(updatedExercise.targetSets).toBe(4);
    expect(updatedExercise.targetReps).toBe(12);
    expect(updatedExercise.restSeconds).toBe(90);

    const afterSets = state.setsBySessionExercise[sessionExercise.id] ?? [];
    const keptCompleted = afterSets.find((set) => set.id === completedSet.id);
    expect(keptCompleted).toBeDefined();
    expect(keptCompleted?.isCompleted).toBe(true);
    expect(keptCompleted?.setType).toBe('normal');
    expect(keptCompleted?.weightKg).toBe(80);
    expect(keptCompleted?.reps).toBe(5);
    expect(keptCompleted?.targetReps).toBe(5);
    expect(keptCompleted?.deletedAt).toBeNull();

    const keptWarmup = afterSets.find((set) => set.id === warmupSet.id);
    expect(keptWarmup).toBeDefined();
    expect(keptWarmup?.setType).toBe('warmup');
    expect(keptWarmup?.weightKg).toBe(40);
    expect(keptWarmup?.reps).toBe(10);
    expect(keptWarmup?.deletedAt).toBeNull();

    const rebuilt = afterSets.filter(
      (set) => !oldUncompletedSets.some((old) => old.id === set.id) &&
        set.id !== completedSet.id &&
        set.id !== warmupSet.id
    );
    expect(rebuilt).toHaveLength(3); // max(0, 4 - 1)
    expect(
      rebuilt.every(
        (set) =>
          set.setType === 'normal' &&
          set.isCompleted === false &&
          set.targetReps === 12 &&
          set.reps === 12 &&
          set.weightKg === 60 &&
          set.deletedAt === null
      )
    ).toBe(true);

    const visibleNormal = afterSets.filter(
      (set) => set.setType === 'normal' && set.deletedAt === null
    );
    expect(visibleNormal).toHaveLength(4);
    expect(visibleNormal.filter((set) => set.isCompleted)).toHaveLength(1);
    expect(visibleNormal.filter((set) => !set.isCompleted)).toHaveLength(3);
    expect(afterSets.some((set) => set.id === warmupSet.id)).toBe(true);

    // 旧未完成正式组被软删除，已完成组与热身组墓碑为空
    for (const oldSet of oldUncompletedSets) {
      const row = await seeded.getFirstAsync<{ deleted_at: string | null }>(
        'SELECT deleted_at FROM workout_sets WHERE id = ?',
        [oldSet.id]
      );
      expect(row?.deleted_at).not.toBeNull();
    }
    for (const keptId of [completedSet.id, warmupSet.id]) {
      const row = await seeded.getFirstAsync<{ deleted_at: string | null }>(
        'SELECT deleted_at FROM workout_sets WHERE id = ?',
        [keptId]
      );
      expect(row?.deleted_at).toBeNull();
    }
    const session = await getSessionById(started.id, seeded);
    expect(session?.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);
  });

  it('discardWorkout：放弃后清空进行中状态与倒计时，训练日志和训练组软删除且不出现在历史查询', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    const session = await useWorkoutStore
      .getState()
      .startWorkoutFromPlan(planId, WEEK_TYPE_IDS.strength);
    const state = useWorkoutStore.getState();
    const exercise = state.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    )!;
    const sets = state.setsBySessionExercise[exercise.id] ?? [];
    expect(sets.length).toBeGreaterThan(0);

    await useWorkoutStore.getState().completeSet(sets[0].id);
    const duringRest = useWorkoutStore.getState();
    expect(duringRest.restStartTimestamp).not.toBeNull();
    expect(duringRest.restEndTimestampMs).not.toBeNull();
    expect(duringRest.remainingRestSeconds).toBeGreaterThan(0);

    await useWorkoutStore.getState().discardWorkout();

    const after = useWorkoutStore.getState();
    expect(after.activeSession).toBeNull();
    expect(after.sessionExercises).toEqual([]);
    expect(after.setsBySessionExercise).toEqual({});
    expect(after.inheritanceBySessionExercise).toEqual({});
    expect(after.restEndTimestampMs).toBeNull();
    expect(after.restStartTimestamp).toBeNull();
    expect(after.remainingRestSeconds).toBe(0);

    expect(await getSessionById(session.id, seeded)).toBeNull();
    expect(await getActiveSession(seeded)).toBeNull();
    expect((await listRecentSessions(10, seeded)).some((item) => item.id === session.id)).toBe(false);
    expect(await listSetsBySession(session.id, seeded)).toEqual([]);

    const sessionRow = await seeded.getFirstAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM workout_sessions WHERE id = ?',
      [session.id]
    );
    expect(sessionRow?.deleted_at).not.toBeNull();
    const setRows = await seeded.getAllAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM workout_sets WHERE session_id = ?',
      [session.id]
    );
    expect(setRows.length).toBeGreaterThan(0);
    expect(setRows.every((row) => row.deleted_at !== null)).toBe(true);

    expect(await getSetting('active_session_id', seeded)).toBeNull();
    expect(await getSetting('rest_end_timestamp', seeded)).toBeNull();
    expect(await getSetting('rest_start_timestamp', seeded)).toBeNull();
    const restState = await getRestTimerState(seeded);
    expect(restState.restEndTimestamp).toBeNull();
    expect(restState.restStartTimestamp).toBeNull();
    expect(restState.restSessionId).toBeNull();
  });

  it('setRestDuration：60s 倒计时已过 30s 后点 300s → 剩余 270s；已过 90s 后点 60s → 立即结束', async () => {
    const planDetail = await seeded.getFirstAsync<{ id: string }>(
      `SELECT id FROM plan_exercises WHERE plan_id = ? AND deleted_at IS NULL LIMIT 1`,
      [planId]
    );
    await upsertPlanExerciseTarget(
      {
        planExerciseId: planDetail!.id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 5,
        targetReps: 5,
        restSeconds: 60,
      },
      seeded
    );

    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    await useWorkoutStore.getState().startWorkoutFromPlan(planId, WEEK_TYPE_IDS.strength);
    const exercise = useWorkoutStore
      .getState()
      .sessionExercises.find((item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress)!;
    const sets = useWorkoutStore.getState().setsBySessionExercise[exercise.id] ?? [];
    expect(sets).toHaveLength(5);

    const startedAt = Date.now();
    await useWorkoutStore.getState().completeSet(sets[0].id);
    let state = useWorkoutStore.getState();
    expect(state.restStartTimestamp).toBe(startedAt);
    expect(state.restEndTimestampMs).toBe(startedAt + 60_000);
    expect(state.remainingRestSeconds).toBe(60);
    let persisted = await getRestTimerState(seeded);
    expect(persisted.restStartTimestamp).toBe(startedAt);
    expect(persisted.restEndTimestamp).toBe(startedAt + 60_000);

    // 已过 30s 后点 5 分钟预设：按本轮开始时刻连续计算，剩余 270s（4:30）
    jest.advanceTimersByTime(30_000);
    await useWorkoutStore.getState().setRestDuration(300);
    state = useWorkoutStore.getState();
    expect(state.restStartTimestamp).toBe(startedAt);
    expect(state.restEndTimestampMs).toBe(startedAt + 300_000);
    expect(state.remainingRestSeconds).toBe(270);
    persisted = await getRestTimerState(seeded);
    expect(persisted.restStartTimestamp).toBe(startedAt);
    expect(persisted.restEndTimestamp).toBe(startedAt + 300_000);

    // 跳过休息清空本轮开始时间戳
    await useWorkoutStore.getState().skipRest();
    state = useWorkoutStore.getState();
    expect(state.restStartTimestamp).toBeNull();
    expect(state.restEndTimestampMs).toBeNull();
    expect(state.remainingRestSeconds).toBe(0);
    persisted = await getRestTimerState(seeded);
    expect(persisted.restStartTimestamp).toBeNull();
    expect(persisted.restEndTimestamp).toBeNull();

    // 新一轮 60s 倒计时已过 90s 后点 1 分钟：超过新目标，立即结束并清空状态与持久化
    const secondStartedAt = Date.now();
    await useWorkoutStore.getState().completeSet(sets[1].id);
    expect(useWorkoutStore.getState().restStartTimestamp).toBe(secondStartedAt);
    jest.advanceTimersByTime(90_000);
    await useWorkoutStore.getState().setRestDuration(60);
    state = useWorkoutStore.getState();
    expect(state.restStartTimestamp).toBeNull();
    expect(state.restEndTimestampMs).toBeNull();
    expect(state.remainingRestSeconds).toBe(0);
    persisted = await getRestTimerState(seeded);
    expect(persisted.restStartTimestamp).toBeNull();
    expect(persisted.restEndTimestamp).toBeNull();
    expect(persisted.restSessionId).toBeNull();
  });
});
