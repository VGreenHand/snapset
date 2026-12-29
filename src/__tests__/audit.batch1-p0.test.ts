import { queryOtherWeekTypeHint } from '../db/repositories/inheritanceRepo';
import { addPlanExercise, createPlan } from '../db/repositories/planRepo';
import { finishSession } from '../db/repositories/sessionRepo';
import { saveCycleSettings } from '../db/repositories/settingsRepo';
import {
  getExerciseHistoryRows,
  listExercisesWithPRSummary,
} from '../db/repositories/statsRepo';
import { WEEK_TYPE_IDS } from '../db/schema';
import { toLocalDate } from '../db/ids';
import { formatLastPerformance, getIsoWeekKey } from '../domain/plan';
import {
  buildExerciseChartSeries,
  buildExerciseWeekTypeChartData,
  computeExercisePRs,
} from '../domain/stats';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  testUuid,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

const SIDE_PLANK_ID = '5eed0000-0000-4000-8000-000000000027';

describe('第一批 P0 回归测试（P0-1 / P0-2）', () => {
  let seeded: SeededTestDb;

  beforeEach(async () => {
    jest.resetModules();
    seeded = await createSeededTestDb();
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => seeded),
    }));
    jest.doMock('../services/restTimer', () => ({
      cancelRestNotification: jest.fn(async () => undefined),
      cancelRestNotifications: jest.fn(async () => undefined),
      scheduleRestNotification: jest.fn(async () => undefined),
      triggerLightHaptic: jest.fn(async () => undefined),
      triggerSuccessHaptic: jest.fn(async () => undefined),
    }));
  });

  afterEach(async () => {
    const { closeDatabase } =
      require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.dontMock('expo-sqlite');
    jest.dontMock('../services/restTimer');
    seeded.close();
  });

  async function bootStore() {
    const { useWorkoutStore } =
      require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    return useWorkoutStore;
  }

  describe('P0-1：首页切换第 N 周后直接开练应与所选周类型一致', () => {
    it('首次开启周期模式（confirmedWeekKey=null）点选第 3 周后，立即确认并按第 3 周开练', async () => {
      const plan = await createPlan({ name: '推拉测试计划' }, seeded);
      await addPlanExercise(
        { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.benchPress },
        seeded
      );
      await saveCycleSettings(
        {
          cycleModeEnabled: true,
          cycleSequenceIds: [
            WEEK_TYPE_IDS.strength,
            WEEK_TYPE_IDS.strength,
            WEEK_TYPE_IDS.endurance,
            WEEK_TYPE_IDS.deload,
          ],
          cycleIndex: 0,
          cycleSequenceIndex: 0,
          confirmedWeekKey: null,
        },
        seeded
      );

      const store = await bootStore();
      expect(store.getState().needsWeeklyConfirm).toBe(true);

      await store.getState().setCycleStepIndex(2);

      const state = store.getState();
      expect(state.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
      expect(state.needsWeeklyConfirm).toBe(false);
      expect(state.cycleSettings.confirmedWeekKey).toBe(getIsoWeekKey(toLocalDate()));

      const session = await store.getState().startWorkoutFromPlan(plan.id);
      expect(session.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    });

    it('跨入新自然周尚未确认时，点选第 3 周直接开练不会跳回第 2 周', async () => {
      const plan = await createPlan({ name: '跨周测试计划' }, seeded);
      await addPlanExercise(
        { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.benchPress },
        seeded
      );
      await saveCycleSettings(
        {
          cycleModeEnabled: true,
          cycleSequenceIds: [
            WEEK_TYPE_IDS.strength,
            WEEK_TYPE_IDS.strength,
            WEEK_TYPE_IDS.endurance,
            WEEK_TYPE_IDS.deload,
          ],
          cycleIndex: 0,
          cycleSequenceIndex: 0,
          confirmedWeekKey: '2025-W01',
          currentWeekTypeId: WEEK_TYPE_IDS.strength,
        },
        seeded
      );

      const store = await bootStore();
      expect(store.getState().needsWeeklyConfirm).toBe(true);

      await store.getState().setCycleStepIndex(2);

      const state = store.getState();
      expect(state.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
      expect(state.needsWeeklyConfirm).toBe(false);

      const session = await store.getState().startWorkoutFromPlan(plan.id);
      expect(session.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    });
  });

  describe('P0-2：单侧动作次数读写一致性与单侧计时虚假次数清理', () => {
    it('按计划开练单侧动作改左右次数为 12 后：落盘 reps=12（保留 targetReps=8），且上次执行/提示/曲线/PR 全一致', async () => {
      const plan = await createPlan({ name: '单侧划船计划' }, seeded);
      await addPlanExercise(
        { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.oneArmDumbbellRow },
        seeded
      );

      const store = await bootStore();
      const session = await store.getState().startWorkoutFromPlan(plan.id);
      const sessionExercises = store.getState().sessionExercises;
      expect(sessionExercises).toHaveLength(1);
      const se = sessionExercises[0];
      const sets = store.getState().setsBySessionExercise[se.id] ?? [];
      expect(sets.length).toBeGreaterThanOrEqual(2);
      const originalTargetReps = sets[0].targetReps;

      // 模拟第 1 组把左右次数从目标 8 次改为 12 次并完成（触发第 2 组跟随）
      await store
        .getState()
        .updateSetFields(sets[0].id, { weightKg: 22.5, repsLeft: 12, repsRight: 12 });
      await store.getState().completeSet(sets[0].id);

      const updatedSets = store.getState().setsBySessionExercise[se.id] ?? [];
      expect(updatedSets[0].reps).toBe(12);
      expect(updatedSets[0].targetReps).toBe(originalTargetReps);
      expect(updatedSets[1].repsLeft).toBe(12);
      expect(updatedSets[1].repsRight).toBe(12);
      expect(updatedSets[1].reps).toBe(12);
      expect(updatedSets[1].targetReps).toBe(originalTargetReps);

      await store.getState().finishWorkout();
      expect(session.id).toBeTruthy();

      // 验证历史查询、JS 计算与 SQLite 下推 PR 100% 一致
      const historyRows = await getExerciseHistoryRows(
        seeded,
        SEED_EXERCISE_IDS.oneArmDumbbellRow
      );
      expect(historyRows).toHaveLength(1);
      expect(historyRows[0].reps).toBe(12);

      const jsPRs = computeExercisePRs(historyRows, 'weight_reps', true);
      expect(jsPRs.maxWeight?.reps).toBe(12);
      expect(jsPRs.maxWeightByReps).toEqual([
        { reps: 12, weightKg: 22.5, localDate: historyRows[0].localDate },
      ]);

      const summaries = await listExercisesWithPRSummary(seeded);
      const rowSummary = summaries.find(
        (item) => item.exercise.id === SEED_EXERCISE_IDS.oneArmDumbbellRow
      );
      expect(rowSummary?.prs.maxWeight?.reps).toBe(12);
      expect(rowSummary?.prs.maxWeightByReps).toHaveLength(1);
      expect(rowSummary?.prs.maxWeightByReps[0].reps).toBe(12);

      const chartPoints = buildExerciseChartSeries(
        historyRows,
        'weight_reps',
        true,
        'all'
      );
      expect(chartPoints[0].reps).toBe(12);

      const weekChart = buildExerciseWeekTypeChartData(
        historyRows,
        'weight_reps',
        true,
        'all',
        { metric: 'reps' }
      );
      expect(weekChart.series[0].points[0].value).toBe(12);

      // 验证其他训练周类型灰字提示同样读到 12 次
      const hint = await queryOtherWeekTypeHint(
        {
          exerciseId: SEED_EXERCISE_IDS.oneArmDumbbellRow,
          exercise: { trackingType: 'weight_reps', isUnilateral: true },
          weekTypeId: WEEK_TYPE_IDS.strength,
        },
        seeded
      );
      expect(hint).toBe('其他周类型最近：不分周 12次 @ 22.5kg');
    });

    it('读侧自愈老数据：reps=8 或 reps=null 但 repsLeft=10/repsRight=10 时，上次执行/曲线/PR/提示均取左右值', async () => {
      const legacyText = formatLastPerformance(
        [
          {
            setType: 'normal',
            isCompleted: true,
            deletedAt: null,
            weightKg: 20,
            reps: null,
            repsLeft: 10,
            repsRight: 10,
            durationSeconds: null,
            assistWeightKg: null,
          },
        ],
        { trackingType: 'weight_reps', isUnilateral: true }
      );
      expect(legacyText).toBe('上次：1×10(每侧) @ 20kg');

      const now = '2026-12-20T10:00:00.000Z';
      const sessionId = testUuid();
      await seeded.runAsync(
        `INSERT INTO workout_sessions (id, status, local_date, started_at, ended_at, created_at, updated_at)
         VALUES (?, 'done', '2026-12-20', ?, ?, ?, ?)`,
        [sessionId, now, now, now, now]
      );
      // 模拟历史老数据：reps 仍为旧的 8，但 reps_left/reps_right 已改成 12
      await seeded.runAsync(
        `INSERT INTO workout_sets (
           id, session_id, exercise_id, set_index, set_type, target_reps,
           weight_kg, reps, reps_left, reps_right, is_completed, completed_at, created_at, updated_at
         ) VALUES (?, ?, ?, 1, 'normal', 8, 25, 8, 12, 12, 1, ?, ?, ?)`,
        [testUuid(), sessionId, SEED_EXERCISE_IDS.oneArmDumbbellRow, now, now, now]
      );

      const historyRows = await getExerciseHistoryRows(
        seeded,
        SEED_EXERCISE_IDS.oneArmDumbbellRow
      );
      const jsPRs = computeExercisePRs(historyRows, 'weight_reps', true);
      const summaries = await listExercisesWithPRSummary(seeded);
      const rowSummary = summaries.find(
        (item) => item.exercise.id === SEED_EXERCISE_IDS.oneArmDumbbellRow
      );
      expect(jsPRs.maxWeight?.reps).toBe(12);
      expect(rowSummary?.prs.maxWeight?.reps).toBe(12);
      expect(rowSummary?.prs.maxWeightByReps[0].reps).toBe(12);

      const hint = await queryOtherWeekTypeHint(
        {
          exerciseId: SEED_EXERCISE_IDS.oneArmDumbbellRow,
          exercise: { trackingType: 'weight_reps', isUnilateral: true },
          weekTypeId: WEEK_TYPE_IDS.strength,
        },
        seeded
      );
      expect(hint).toBe('其他周类型最近：不分周 12次 @ 25kg');
    });

    it('单侧计时动作（侧平板支撑）开练不填 repsLeft/repsRight，且老数据在趋势图 totalReps 恒为 0', async () => {
      const plan = await createPlan({ name: '核心计划' }, seeded);
      await addPlanExercise(
        { planId: plan.id, exerciseId: SIDE_PLANK_ID },
        seeded
      );

      const store = await bootStore();
      await store.getState().startWorkoutFromPlan(plan.id);
      const se = store.getState().sessionExercises[0];
      const sets = store.getState().setsBySessionExercise[se.id] ?? [];
      expect(sets.length).toBeGreaterThanOrEqual(1);
      expect(sets[0].reps).toBeNull();
      expect(sets[0].repsLeft).toBeNull();
      expect(sets[0].repsRight).toBeNull();
      expect(sets[0].durationSeconds).toBeGreaterThan(0);

      await finishSession(store.getState().activeSession!.id, undefined, seeded);

      // 构造老数据带错误 reps_left/reps_right=60 的单侧计时行
      const now = '2026-12-21T10:00:00.000Z';
      const oldSessionId = testUuid();
      await seeded.runAsync(
        `INSERT INTO workout_sessions (id, status, local_date, started_at, ended_at, created_at, updated_at)
         VALUES (?, 'done', '2026-12-21', ?, ?, ?, ?)`,
        [oldSessionId, now, now, now, now]
      );
      await seeded.runAsync(
        `INSERT INTO workout_sets (
           id, session_id, exercise_id, set_index, set_type, target_reps,
           duration_seconds, reps_left, reps_right, is_completed, completed_at, created_at, updated_at
         ) VALUES (?, ?, ?, 1, 'normal', 60, 60, 60, 60, 1, ?, ?, ?)`,
        [testUuid(), oldSessionId, SIDE_PLANK_ID, now, now, now]
      );

      const rows = await getExerciseHistoryRows(seeded, SIDE_PLANK_ID);
      const chart = buildExerciseChartSeries(rows, 'duration', true, 'all');
      expect(chart).toHaveLength(1);
      expect(chart[0].totalReps).toBe(0);

      const weekChart = buildExerciseWeekTypeChartData(
        rows,
        'duration',
        true,
        'all',
        { metric: 'longestDuration' }
      );
      expect(weekChart.series[0].points[0].totalReps).toBe(0);
    });
  });
});
