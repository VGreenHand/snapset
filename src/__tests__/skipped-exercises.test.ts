/**
 * 回归：进行中训练日志「本次不做」动作的持久化、恢复与完成前未完成组统计。
 */
import {
  countUncompletedSetsInStartedExercises,
  type StartedExerciseSets,
} from '../domain/workout';
import {
  APP_SETTINGS_EXPORT_WHITELIST,
  isExportableSettingKey,
} from '../domain/backup';
import { addPlanExercise, createPlan, getPlanWithDetails, removePlanExercise } from '../db/repositories/planRepo';
import {
  SETTING_KEYS,
  getActiveSkippedExerciseIds,
  getSetting,
  setActiveSkippedExerciseIds,
  setSetting,
} from '../db/repositories/settingsRepo';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

describe('active_skipped_exercise_ids 持久化', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(async () => {
    await db.closeAsync();
  });

  test('键名为运行态，空列表删除键，非空写 JSON，非法内容回落空数组', async () => {
    expect(SETTING_KEYS.ACTIVE_SKIPPED_EXERCISE_IDS).toBe(
      'active_skipped_exercise_ids'
    );
    expect(APP_SETTINGS_EXPORT_WHITELIST).not.toContain(
      'active_skipped_exercise_ids'
    );
    expect(isExportableSettingKey('active_skipped_exercise_ids')).toBe(false);

    expect(await getActiveSkippedExerciseIds(db)).toEqual([]);

    await setActiveSkippedExerciseIds(['se-1', 'se-2'], db);
    expect(await getSetting('active_skipped_exercise_ids', db)).toBe(
      JSON.stringify(['se-1', 'se-2'])
    );
    expect(await getActiveSkippedExerciseIds(db)).toEqual(['se-1', 'se-2']);

    await setActiveSkippedExerciseIds([], db);
    expect(await getSetting('active_skipped_exercise_ids', db)).toBeNull();
    expect(await getActiveSkippedExerciseIds(db)).toEqual([]);

    for (const invalid of ['not-json', '{"a":1}', '123', '"se-1"', '']) {
      await setSetting('active_skipped_exercise_ids', invalid, db);
      expect(await getActiveSkippedExerciseIds(db)).toEqual([]);
    }

    await setSetting('active_skipped_exercise_ids', '["se-1", 2, null]', db);
    expect(await getActiveSkippedExerciseIds(db)).toEqual(['se-1']);
  });
});

describe('countUncompletedSetsInStartedExercises', () => {
  function exercise(
    id: string,
    flags: readonly (boolean | null)[]
  ): StartedExerciseSets {
    return {
      id,
      sets: flags.map((flag) =>
        flag === null
          ? { isCompleted: false, deletedAt: '2026-12-01T00:00:00.000Z' }
          : { isCompleted: flag, deletedAt: null }
      ),
    };
  }

  test('已略过动作与 0 组完成的未做动作不计入', () => {
    const exercises = [
      exercise('se-skipped', [true, false, false]),
      exercise('se-not-started', [false, false]),
    ];
    expect(countUncompletedSetsInStartedExercises(exercises)).toBe(2);
    expect(
      countUncompletedSetsInStartedExercises(exercises, ['se-skipped'])
    ).toBe(0);
    expect(
      countUncompletedSetsInStartedExercises(exercises, new Set(['se-skipped']))
    ).toBe(0);
  });

  test('仅统计已至少完成 1 组的动作里剩余的未完成组，忽略软删除组', () => {
    const exercises = [
      exercise('se-a', [true, false, false]),
      exercise('se-b', [true, true]),
      exercise('se-c', [false, null]),
      exercise('se-d', [true, false, null]),
    ];
    expect(countUncompletedSetsInStartedExercises(exercises)).toBe(3);
  });
});

describe('workoutStore 本次不做持久化与跨重进恢复', () => {
  let seeded: SeededTestDb;

  beforeEach(async () => {
    jest.resetModules();
    seeded = await createSeededTestDb();
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => seeded),
    }));
  });

  afterEach(async () => {
    const { closeDatabase } = require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.dontMock('expo-sqlite');
    seeded.close();
  });

  test('略过与恢复同步内存和落盘；bootstrap 过滤无效 id 并跨重进恢复；完成与放弃后清空', async () => {
    const storeModule = require('../store/workoutStore') as typeof import('../store/workoutStore');
    const store = storeModule.useWorkoutStore;
    await store.getState().bootstrap();

    await store.getState().startBlankWorkout();
    const bench = await store
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.benchPress);
    const row = await store
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.barbellRow);
    expect(store.getState().skippedExerciseIds).toEqual([]);

    await store.getState().skipExerciseForSession(bench.id);
    await store.getState().skipExerciseForSession(bench.id);
    expect(store.getState().skippedExerciseIds).toEqual([bench.id]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBe(
      JSON.stringify([bench.id])
    );

    // 模拟退出重进：持久化里混入已不存在的动作 id，恢复时过滤掉
    await setSetting(
      'active_skipped_exercise_ids',
      JSON.stringify([bench.id, 'ghost-session-exercise-id']),
      seeded
    );
    jest.resetModules();
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => seeded),
    }));
    const reloadedModule = require('../store/workoutStore') as typeof import('../store/workoutStore');
    const reloaded = reloadedModule.useWorkoutStore;
    await reloaded.getState().bootstrap();
    expect(reloaded.getState().activeSession).not.toBeNull();
    expect(reloaded.getState().skippedExerciseIds).toEqual([bench.id]);

    await reloaded.getState().restoreSkippedExercise(bench.id);
    expect(reloaded.getState().skippedExerciseIds).toEqual([]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBeNull();
    expect(await getActiveSkippedExerciseIds(seeded)).toEqual([]);

    // 完成后清空并落盘
    await reloaded.getState().skipExerciseForSession(row.id);
    expect(await getActiveSkippedExerciseIds(seeded)).toEqual([row.id]);
    await reloaded.getState().finishWorkout();
    expect(reloaded.getState().skippedExerciseIds).toEqual([]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBeNull();

    // 放弃后清空并落盘
    await reloaded.getState().startBlankWorkout();
    const plank = await reloaded
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.plank);
    await reloaded.getState().skipExerciseForSession(plank.id);
    expect(await getActiveSkippedExerciseIds(seeded)).toEqual([plank.id]);
    await reloaded.getState().discardWorkout();
    expect(reloaded.getState().skippedExerciseIds).toEqual([]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBeNull();

    // 开启新训练也会清掉历史残留键
    await setSetting(
      'active_skipped_exercise_ids',
      JSON.stringify(['stale-id']),
      seeded
    );
    await reloaded.getState().startBlankWorkout();
    expect(reloaded.getState().skippedExerciseIds).toEqual([]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBeNull();
  });

  test('同步训练计划移除动作时同步清理已略过 id 并落盘', async () => {
    const plan = await createPlan({ name: '同步清理计划', note: null }, seeded);
    await addPlanExercise(
      { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.benchPress },
      seeded
    );
    await addPlanExercise(
      { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.barbellRow },
      seeded
    );
    const detail = await getPlanWithDetails(plan.id, seeded);
    const rowItem = detail?.items.find(
      (item) => item.exercise.id === SEED_EXERCISE_IDS.barbellRow
    );
    expect(rowItem).toBeDefined();

    const storeModule = require('../store/workoutStore') as typeof import('../store/workoutStore');
    const store = storeModule.useWorkoutStore;
    await store.getState().bootstrap();
    await store.getState().startWorkoutFromPlan(plan.id);
    const rowSessionExercise = store
      .getState()
      .sessionExercises.find(
        (item) => item.exerciseId === SEED_EXERCISE_IDS.barbellRow
      );
    expect(rowSessionExercise).toBeDefined();
    await store.getState().skipExerciseForSession(rowSessionExercise!.id);
    expect(await getActiveSkippedExerciseIds(seeded)).toEqual([
      rowSessionExercise!.id,
    ]);

    await removePlanExercise(rowItem!.planExercise.id, seeded);
    const result = await store.getState().syncActiveSessionFromPlan();
    expect(result?.summary.removedExercises).toBe(1);
    expect(
      store
        .getState()
        .sessionExercises.some((item) => item.id === rowSessionExercise!.id)
    ).toBe(false);
    expect(store.getState().skippedExerciseIds).toEqual([]);
    expect(await getSetting('active_skipped_exercise_ids', seeded)).toBeNull();
  });
});
