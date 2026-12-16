/**
 * M2 交互体验优化回归（真实内存 SQLite + 全局 Store）：
 * - 自定义循环预设持久化到 app_settings，切换内置/自定义预设与删除都不丢失其它预设；
 * - setRestDuration 立即按 now + seconds*1000 更新结束时间戳并持久化；
 * - 有 targetSets 的动作达标后不再自动补组，空白开练（无 targetSets）仍自动续组。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import { addPlanExercise, createPlan } from '../db/repositories/planRepo';
import {
  getCustomCyclePresets,
  getRestTimerState,
  saveCustomCyclePresets,
  saveCycleSettings,
} from '../db/repositories/settingsRepo';
import { getIsoWeekKey } from '../domain/plan';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

describe('M2 交互体验优化：自定义循环预设 / 倒计时预设时长 / 达标不补组', () => {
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

    const plan = await createPlan({ name: '交互优化计划', note: null }, seeded);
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

  it('自定义循环预设保存后持久化；切换内置/自定义预设不丢失，留空自动命名，删除只移除目标项', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    expect(useWorkoutStore.getState().customCyclePresets).toEqual([]);

    await useWorkoutStore
      .getState()
      .setCycleSequence([WEEK_TYPE_IDS.strength, WEEK_TYPE_IDS.deload]);
    const saved = await useWorkoutStore
      .getState()
      .saveCustomCyclePreset('力→减', [WEEK_TYPE_IDS.strength, WEEK_TYPE_IDS.deload]);
    expect(saved.name).toBe('力→减');
    expect(saved.sequence).toEqual([WEEK_TYPE_IDS.strength, WEEK_TYPE_IDS.deload]);
    expect(useWorkoutStore.getState().customCyclePresets).toEqual([saved]);
    expect(await getCustomCyclePresets(seeded)).toEqual([saved]);

    // 切到内置「力→耐→力→耐→减」：只改当前 cycleSequence，已保存的自定义预设仍在
    const builtinSequence = [
      WEEK_TYPE_IDS.strength,
      WEEK_TYPE_IDS.endurance,
      WEEK_TYPE_IDS.strength,
      WEEK_TYPE_IDS.endurance,
      WEEK_TYPE_IDS.deload,
    ];
    await useWorkoutStore.getState().setCycleSequence(builtinSequence);
    expect(useWorkoutStore.getState().cycleSettings.cycleSequenceIds).toEqual(
      builtinSequence
    );
    expect(useWorkoutStore.getState().customCyclePresets).toEqual([saved]);
    expect(await getCustomCyclePresets(seeded)).toEqual([saved]);

    // 切到已保存的自定义预设：只复制 sequence 到当前 cycleSequence，预设列表保持不变
    await useWorkoutStore.getState().setCycleSequence([...saved.sequence]);
    expect(useWorkoutStore.getState().cycleSettings.cycleSequenceIds).toEqual(
      saved.sequence
    );
    expect(useWorkoutStore.getState().customCyclePresets).toEqual([saved]);

    // 留空名称自动命名并追加，不覆盖已有预设
    const autoNamed = await useWorkoutStore
      .getState()
      .saveCustomCyclePreset('  ', [WEEK_TYPE_IDS.endurance]);
    expect(autoNamed.name.trim().length).toBeGreaterThan(0);
    expect(useWorkoutStore.getState().customCyclePresets.map((preset) => preset.id)).toEqual([
      saved.id,
      autoNamed.id,
    ]);
    expect(await getCustomCyclePresets(seeded)).toHaveLength(2);

    // 删除只移除目标预设，当前周期顺序不被清空
    await useWorkoutStore.getState().deleteCustomCyclePreset(saved.id);
    expect(useWorkoutStore.getState().customCyclePresets.map((preset) => preset.id)).toEqual([
      autoNamed.id,
    ]);
    expect(await getCustomCyclePresets(seeded)).toEqual([autoNamed]);
    expect(useWorkoutStore.getState().cycleSettings.cycleSequenceIds).toEqual(
      saved.sequence
    );
  });

  it('bootstrap 从 app_settings.custom_cycle_presets 恢复已保存预设', async () => {
    const preset = {
      id: 'preset-restored',
      name: '已保存循环',
      sequence: [WEEK_TYPE_IDS.endurance, WEEK_TYPE_IDS.deload],
    };
    await saveCustomCyclePresets([preset], seeded);

    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    expect(useWorkoutStore.getState().customCyclePresets).toEqual([preset]);
  });

  it('setRestDuration 立即按 now + seconds*1000 更新结束时间戳、持久化并重算剩余秒数', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    const now = Date.now();

    await useWorkoutStore.getState().setRestDuration(120);
    let state = useWorkoutStore.getState();
    expect(state.restEndTimestampMs).toBe(now + 120_000);
    expect(state.remainingRestSeconds).toBe(120);
    expect((await getRestTimerState(seeded)).restEndTimestamp).toBe(now + 120_000);

    // 已流逝 30s 后切到 90s 预设：从新的 now 起算，不在旧结束时间戳上叠加
    jest.advanceTimersByTime(30_000);
    const laterNow = Date.now();
    await useWorkoutStore.getState().setRestDuration(90);
    state = useWorkoutStore.getState();
    expect(state.restEndTimestampMs).toBe(laterNow + 90_000);
    expect(state.remainingRestSeconds).toBe(90);
    expect((await getRestTimerState(seeded)).restEndTimestamp).toBe(laterNow + 90_000);
  });

  it('completeSet 有 targetSets 达到目标后不再自动补组；空白开练无 targetSets 仍自动续组', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();

    // 减载周 3×8：完成全部 3 组后组数仍为 3，不追加第 4 个空组
    await useWorkoutStore.getState().startWorkoutFromPlan(planId, WEEK_TYPE_IDS.deload);
    const sessionExercise = useWorkoutStore
      .getState()
      .sessionExercises.find((item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress);
    expect(sessionExercise?.targetSets).toBe(3);
    const sets = useWorkoutStore.getState().setsBySessionExercise[sessionExercise!.id] ?? [];
    expect(sets).toHaveLength(3);

    for (const set of sets) {
      await useWorkoutStore.getState().completeSet(set.id);
    }
    const afterPlanned = useWorkoutStore.getState().setsBySessionExercise[sessionExercise!.id] ?? [];
    expect(afterPlanned).toHaveLength(3);
    expect(afterPlanned.every((set) => set.isCompleted)).toBe(true);

    // 空白开练没有 targetSets：完成唯一一组后自动追加下一组未完成正式组
    await useWorkoutStore.getState().finishWorkout();
    await useWorkoutStore.getState().startBlankWorkout();
    const added = await useWorkoutStore
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.benchPress);
    expect(added.targetSets).toBeNull();
    const firstSet = useWorkoutStore.getState().setsBySessionExercise[added.id]?.[0];
    expect(firstSet).toBeDefined();

    await useWorkoutStore.getState().completeSet(firstSet!.id);
    const afterBlank = useWorkoutStore.getState().setsBySessionExercise[added.id] ?? [];
    expect(afterBlank).toHaveLength(2);
    expect(afterBlank[0].isCompleted).toBe(true);
    expect(afterBlank[1].isCompleted).toBe(false);
    expect(afterBlank[1].setType).toBe('normal');
  });
});
