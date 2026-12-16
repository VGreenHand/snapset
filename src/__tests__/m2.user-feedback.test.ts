/**
 * M2 MuMu 真人手测反馈修复回归（真实内存 SQLite + 全局 Store）：
 * - startWorkoutFromPlan(planId, overrideWeekTypeId) 同步当前训练周类型并按所选周类型生成组次；
 * - 力量周完成训练后切耐力周开练，新会话 week_type_id = endurance 且带出力量周灰字参考；
 * - 训练中 deleteSet 减组后状态与数据库同步移除。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import { addPlanExercise, createPlan } from '../db/repositories/planRepo';
import { getCycleSettings, saveCycleSettings } from '../db/repositories/settingsRepo';
import { getSetById } from '../db/repositories/setRepo';
import { getIsoWeekKey } from '../domain/plan';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

describe('M2 用户手测反馈修复：训练周类型同步 / 灰字参考 / 删组', () => {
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

    const plan = await createPlan({ name: '手测修复计划', note: null }, seeded);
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

  it('startWorkoutFromPlan(planId, overrideWeekTypeId) 先同步持久化当前周类型，再按所选周类型生成组次与标识', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    expect(useWorkoutStore.getState().effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.strength);

    const session = await useWorkoutStore
      .getState()
      .startWorkoutFromPlan(planId, WEEK_TYPE_IDS.endurance);

    expect(session.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(session.planId).toBe(planId);

    const state = useWorkoutStore.getState();
    expect(state.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(state.cycleSettings.currentWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(state.cycleSettings.confirmedWeekKey).toBe(currentWeekKey);
    expect(state.cycleSettings.cycleSequenceIndex).toBe(1);
    expect(state.needsWeeklyConfirm).toBe(false);

    // 持久化到 app_settings：重读后当前周类型与确认键均为耐力周
    const persisted = await getCycleSettings(seeded);
    expect(persisted.currentWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(persisted.confirmedWeekKey).toBe(currentWeekKey);
    expect(persisted.cycleSequenceIndex).toBe(1);

    // 按耐力周 4×12 生成当日动作快照与训练组
    const sessionExercise = state.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    );
    expect(sessionExercise?.targetSets).toBe(4);
    expect(sessionExercise?.targetReps).toBe(12);
    const sets = state.setsBySessionExercise[sessionExercise!.id] ?? [];
    expect(sets).toHaveLength(4);
    expect(sets.every((set) => set.targetReps === 12 && set.reps === 12)).toBe(true);
    expect(sets.every((set) => set.sessionId === session.id)).toBe(true);
  });

  it('力量周完成训练后切耐力周开练：新会话 week_type_id = endurance 且带出力量周灰字参考', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();

    // 1) 力量周开练并完成 5×5 @ 80kg 后结束训练
    const strengthSession = await useWorkoutStore
      .getState()
      .startWorkoutFromPlan(planId, WEEK_TYPE_IDS.strength);
    expect(strengthSession.weekTypeId).toBe(WEEK_TYPE_IDS.strength);
    const strengthState = useWorkoutStore.getState();
    const strengthExercise = strengthState.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    );
    const strengthSets = strengthState.setsBySessionExercise[strengthExercise!.id] ?? [];
    expect(strengthSets).toHaveLength(5);
    for (const set of strengthSets) {
      await useWorkoutStore.getState().updateSetFields(set.id, {
        weightKg: 80,
        reps: 5,
        isCompleted: true,
      });
    }
    await useWorkoutStore.getState().finishWorkout();
    expect(useWorkoutStore.getState().activeSession).toBeNull();

    // 2) 切耐力周开练：会话周类型标识与全局当前周类型同步为 endurance
    const enduranceSession = await useWorkoutStore
      .getState()
      .startWorkoutFromPlan(planId, WEEK_TYPE_IDS.endurance);
    expect(enduranceSession.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);

    const state = useWorkoutStore.getState();
    expect(state.cycleSettings.currentWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(state.cycleSettings.confirmedWeekKey).toBe(currentWeekKey);
    expect(state.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);

    const enduranceExercise = state.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    );
    expect(enduranceExercise?.targetSets).toBe(4);
    expect(enduranceExercise?.targetReps).toBe(12);

    // 3) 同周同次数无继承重量，灰字参考带出力量周最近记录（ExerciseCard 无继承重量时展示该文案）
    const context = state.inheritanceBySessionExercise[enduranceExercise!.id];
    expect(context).toBeDefined();
    expect(context.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(context.inheritedWeightKg).toBeNull();
    expect(context.inheritedAssistWeightKg).toBeNull();
    expect(context.otherWeekTypeHint).toBe('其他周类型最近：力量周 5次 @ 80kg');
  });

  it('deleteSet 训练中减组：未完成组与已完成组删除后从状态与数据库同步移除', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    const session = await useWorkoutStore
      .getState()
      .startWorkoutFromPlan(planId, WEEK_TYPE_IDS.endurance);
    const state = useWorkoutStore.getState();
    const sessionExercise = state.sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    );
    const sets = state.setsBySessionExercise[sessionExercise!.id] ?? [];
    expect(sets).toHaveLength(4);
    expect(sets.every((set) => set.sessionId === session.id)).toBe(true);

    // 未完成组直接删除：状态列表减 1，数据库按软删除查不到
    const uncompletedSet = sets[0];
    expect(await useWorkoutStore.getState().deleteSet(uncompletedSet.id)).toBe(true);
    let after = useWorkoutStore.getState();
    expect(after.setsBySessionExercise[sessionExercise!.id]).toHaveLength(3);
    expect(
      after.setsBySessionExercise[sessionExercise!.id]?.some(
        (set) => set.id === uncompletedSet.id
      )
    ).toBe(false);
    expect(await getSetById(uncompletedSet.id, seeded)).toBeNull();

    // 已完成组删除：确认后同样从状态与数据库移除
    const completedSet = sets[1];
    await useWorkoutStore.getState().updateSetFields(completedSet.id, {
      weightKg: 50,
      reps: 12,
      isCompleted: true,
    });
    expect(await useWorkoutStore.getState().deleteSet(completedSet.id)).toBe(true);
    after = useWorkoutStore.getState();
    expect(after.setsBySessionExercise[sessionExercise!.id]).toHaveLength(2);
    expect(
      after.setsBySessionExercise[sessionExercise!.id]?.some(
        (set) => set.id === completedSet.id
      )
    ).toBe(false);
    expect(await getSetById(completedSet.id, seeded)).toBeNull();
  });
});
