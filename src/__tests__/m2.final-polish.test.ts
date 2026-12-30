/**
 * M2 收口回归（真实内存 SQLite + 全局 Store）：
 * deletePlan 软删除训练计划后，计划从 listPlans / 详情读取中消失，
 * 但基于该计划生成的历史训练日志与训练组完整保留、仍可正常读取。
 * 另覆盖：自重展示与「单独加练」独立训练日志。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import { formatLastPerformance, type SetPerformanceInfo } from '../domain/plan';
import { queryOtherWeekTypeHint } from '../db/repositories/inheritanceRepo';
import {
  addPlanExercise,
  createPlan,
  getPlanWithDetails,
  listPlans,
} from '../db/repositories/planRepo';
import {
  finishSession,
  getSessionById,
  listRecentSessions,
  startSessionFromPlan,
} from '../db/repositories/sessionRepo';
import { getSetting } from '../db/repositories/settingsRepo';
import { listSetsBySession } from '../db/repositories/setRepo';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

describe('M2 收口：删除训练计划保留历史训练日志', () => {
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

    const plan = await createPlan({ name: '待删除计划', note: null }, seeded);
    planId = plan.id;
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.benchPress }, seeded);
  });

  afterEach(async () => {
    const { closeDatabase } = require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.useRealTimers();
    jest.dontMock('expo-sqlite');
    seeded.close();
  });

  it('deletePlan 后计划从列表与详情消失，历史训练日志与训练组仍可读取', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();

    // 先生成一份基于该计划的历史训练日志并完成
    const started = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.plain },
      seeded
    );
    const sessionId = started.session.id;
    const setsBefore = await listSetsBySession(sessionId, seeded);
    expect(setsBefore.length).toBeGreaterThan(0);
    // 完成全部训练组后再结束：未完成预填组会按新规则在 finishSession 内自动软删除
    await seeded.runAsync(
      `UPDATE workout_sets
       SET is_completed = 1, completed_at = ?, updated_at = ?
       WHERE session_id = ? AND deleted_at IS NULL`,
      ['2026-06-17T10:20:00.000Z', '2026-06-17T10:20:00.000Z', sessionId]
    );
    const finished = await finishSession(sessionId, '2026-06-17T10:30:00.000Z', seeded);
    expect(finished?.status).toBe('done');

    // 删除前：计划可见，历史可读
    expect((await listPlans({ includeArchived: true }, seeded)).map((plan) => plan.id)).toContain(
      planId
    );
    expect(await getPlanWithDetails(planId, seeded)).not.toBeNull();

    await useWorkoutStore.getState().deletePlan(planId);

    // 计划从仓储列表 / 详情与 Store 列表中消失
    expect(
      (await listPlans({ includeArchived: true }, seeded)).some((plan) => plan.id === planId)
    ).toBe(false);
    expect(await getPlanWithDetails(planId, seeded)).toBeNull();
    expect(await useWorkoutStore.getState().loadPlanDetail(planId)).toBeNull();
    expect(useWorkoutStore.getState().plans.some((plan) => plan.id === planId)).toBe(false);
    expect(useWorkoutStore.getState().archivedPlans.some((plan) => plan.id === planId)).toBe(
      false
    );

    // 历史训练日志仍可读取，且仍关联原计划 id
    const session = await getSessionById(sessionId, seeded);
    expect(session).not.toBeNull();
    expect(session?.planId).toBe(planId);
    expect(session?.status).toBe('done');
    expect((await listRecentSessions(10, seeded)).some((item) => item.id === sessionId)).toBe(
      true
    );

    // 历史训练组完整保留
    const setsAfter = await listSetsBySession(sessionId, seeded);
    expect(setsAfter.map((set) => set.id)).toEqual(setsBefore.map((set) => set.id));

    // 数据库层确认 workout_sessions / workout_sets 未被写入删除墓碑
    const sessionRow = await seeded.getFirstAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM workout_sessions WHERE id = ?',
      [sessionId]
    );
    expect(sessionRow?.deleted_at).toBeNull();
    const setRows = await seeded.getAllAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM workout_sets WHERE session_id = ?',
      [sessionId]
    );
    expect(setRows.length).toBeGreaterThan(0);
    expect(setRows.every((row) => row.deleted_at === null)).toBe(true);
  });
});

describe('M2 回归：自重展示与单独加练', () => {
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

    const plan = await createPlan({ name: '保持不变的训练计划', note: null }, seeded);
    planId = plan.id;
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.benchPress }, seeded);
  });

  afterEach(async () => {
    const { closeDatabase } = require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.useRealTimers();
    jest.dontMock('expo-sqlite');
    seeded.close();
  });

  const perf = (weightKg: number | null, reps: number | null): SetPerformanceInfo => ({
    setType: 'normal',
    isCompleted: true,
    deletedAt: null,
    weightKg,
    reps,
    durationSeconds: null,
    assistWeightKg: null,
  });

  it('formatLastPerformance：weight_reps 且 weightKg = 0 输出含自重而非 @ 0kg', () => {
    const sets = [perf(0, 10), perf(0, 10), perf(0, 10)];
    const text = formatLastPerformance(sets, { trackingType: 'weight_reps' });
    expect(text).toBe('上次：3×10 · 自重');
    expect(text).not.toContain('@ 0kg');
    expect(
      formatLastPerformance(sets, { trackingType: 'weight_reps', isUnilateral: true })
    ).toBe('上次：3×10(每侧) · 自重');
    // 次数不一致的自重组给组数、自重与最高次数，不出现 0kg
    expect(
      formatLastPerformance([perf(0, 10), perf(0, 8)], { trackingType: 'weight_reps' })
    ).toBe('上次：2组 · 自重（最高 10次）');
    // 缺少重量仍沿用省略重量的旧口径
    expect(
      formatLastPerformance([perf(null, 10), perf(null, 10)], { trackingType: 'weight_reps' })
    ).toBe('上次：2×10');
  });

  it('其他周类型灰字提示：weight_reps 且 weightKg = 0 展示自重而非 @ 0kg', async () => {
    const started = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength },
      seeded
    );
    const completedAt = '2026-06-16T09:30:00.000Z';
    await seeded.runAsync(
      `UPDATE workout_sets
       SET weight_kg = 0, is_completed = 1, completed_at = ?, updated_at = ?
       WHERE session_id = ?`,
      [completedAt, completedAt, started.session.id]
    );
    await finishSession(started.session.id, completedAt, seeded);

    const exerciseInfo = {
      id: SEED_EXERCISE_IDS.benchPress,
      trackingType: 'weight_reps' as const,
      isUnilateral: false,
    };
    const hint = await queryOtherWeekTypeHint(
      { exercise: exerciseInfo, weekTypeId: WEEK_TYPE_IDS.plain },
      seeded
    );
    expect(hint).toBe('其他周类型最近：力量周 5次 · 自重');
    expect(hint).not.toContain('@ 0kg');
  });

  it('startSoloWorkout 创建 planId = null 的独立训练日志，自动加入指定动作与首组，且不修改任何训练计划', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();

    const snapshotPlanTables = async () => ({
      plans: await seeded.getAllAsync('SELECT * FROM plans ORDER BY id'),
      planExercises: await seeded.getAllAsync('SELECT * FROM plan_exercises ORDER BY id'),
      targets: await seeded.getAllAsync('SELECT * FROM plan_exercise_targets ORDER BY id'),
    });
    const before = await snapshotPlanTables();
    expect(before.plans.length).toBeGreaterThan(0);
    expect(before.planExercises.length).toBeGreaterThan(0);
    expect(before.targets.length).toBeGreaterThan(0);

    const session = await useWorkoutStore
      .getState()
      .startSoloWorkout(SEED_EXERCISE_IDS.pullUp, '引体向上');

    expect(session.planId).toBeNull();
    expect(session.title).toBe('单独加练 · 引体向上');
    expect(session.status).toBe('active');
    expect(session.weekTypeId).toBe(WEEK_TYPE_IDS.plain);
    expect(await getSetting('active_session_id', seeded)).toBe(session.id);

    const state = useWorkoutStore.getState();
    expect(state.activeSession?.id).toBe(session.id);
    expect(state.sessionExercises).toHaveLength(1);
    const sessionExercise = state.sessionExercises[0];
    expect(sessionExercise.exerciseId).toBe(SEED_EXERCISE_IDS.pullUp);
    const sets = state.setsBySessionExercise[sessionExercise.id] ?? [];
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({
      exerciseId: SEED_EXERCISE_IDS.pullUp,
      setIndex: 1,
      setType: 'normal',
      isCompleted: false,
    });

    const sessionRow = await seeded.getFirstAsync<{
      plan_id: string | null;
      title: string | null;
      status: string;
    }>('SELECT plan_id, title, status FROM workout_sessions WHERE id = ?', [session.id]);
    expect(sessionRow).toEqual({
      plan_id: null,
      title: '单独加练 · 引体向上',
      status: 'active',
    });
    const setRows = await seeded.getAllAsync<{
      id: string;
      set_type: string;
      is_completed: number;
    }>(
      `SELECT id, set_type, is_completed FROM workout_sets
       WHERE session_id = ? AND deleted_at IS NULL`,
      [session.id]
    );
    expect(setRows).toEqual([{ id: sets[0].id, set_type: 'normal', is_completed: 0 }]);

    // 训练计划相关三张表在单独加练前后完全一致（含模板目标）
    expect(await snapshotPlanTables()).toEqual(before);
  });
});
