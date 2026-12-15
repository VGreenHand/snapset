/**
 * M2 批次 3 集成测试：真实内存 SQLite（node:sqlite，v0 → v2 迁移 + 内置动作种子）上，
 * 覆盖 docs/PLAN.md §4.3 M2 DoD #1 / #2 / #3。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import { getPlanWithDetails, reorderPlanExercises } from '../db/repositories/planRepo';
import {
  createPlan,
  addPlanExercise,
  upsertPlanExerciseTarget,
} from '../db/repositories/planRepo';
import { listSetsBySession } from '../db/repositories/setRepo';
import { getExerciseById } from '../db/repositories/exerciseRepo';
import {
  finishSession,
  listSessionExercises,
  startSessionFromPlan,
  updateSessionExerciseTargets,
} from '../db/repositories/sessionRepo';
import { getSetting, getCycleSettings, saveCycleSettings } from '../db/repositories/settingsRepo';
import {
  resolveEffectiveWeekState,
  getIsoWeekKey,
  type EffectiveWeekState,
} from '../domain/plan';
import { getRestDurationSeconds } from '../domain/workout';
import type { WorkoutSet } from '../types/domain';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

describe('M2 DoD #1：周期模式默认关闭', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  it('全新库 app_settings.cycle_mode_enabled === "0"，getCycleSettings() 关闭且有效周类型为 plain', async () => {
    const row = await getSetting('cycle_mode_enabled', db);
    expect(row).toBe('0');

    const settings = await getCycleSettings(db);
    expect(settings.cycleModeEnabled).toBe(false);
    expect(settings.currentWeekTypeId).toBe(WEEK_TYPE_IDS.plain);
    expect(settings.confirmedWeekKey).toBeNull();
    expect(settings.cycleSequenceIds).toEqual([]);
    expect(settings.cycleSequenceIndex).toBe(0);

    const state = resolveEffectiveWeekState(settings, '2026-06-10');
    expect(state.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.plain);
    expect(state.suggestedWeekTypeId).toBe(WEEK_TYPE_IDS.plain);
    expect(state.needsWeeklyConfirm).toBe(false);
  });

  it('开启周期模式后：首次开启取周期顺序首位，新自然周沿用提醒并按 力→耐→力→耐→减 自动推进，支持手动覆盖', async () => {
    // 周期顺序：力量周 → 耐力周 → 力量周 → 耐力周 → 减载周
    const cycleSequenceIds = [
      WEEK_TYPE_IDS.strength,
      WEEK_TYPE_IDS.endurance,
      WEEK_TYPE_IDS.strength,
      WEEK_TYPE_IDS.endurance,
      WEEK_TYPE_IDS.deload,
    ];
    await saveCycleSettings(
      {
        cycleModeEnabled: true,
        cycleSequenceIds,
        cycleSequenceIndex: 0,
        confirmedWeekKey: null,
        currentWeekTypeId: WEEK_TYPE_IDS.plain,
      },
      db
    );
    expect(await getSetting('cycle_mode_enabled', db)).toBe('1');

    // 首次开启（尚未确认任何自然周）：建议周期顺序首位 strength，并提醒确认
    const firstOpen = resolveEffectiveWeekState(await getCycleSettings(db), '2026-06-10');
    expect(firstOpen.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.strength);
    expect(firstOpen.needsWeeklyConfirm).toBe(true);
    expect(firstOpen.nextSequenceIndex).toBe(0);

    // 用户确认本周为力量周
    const week0 = getIsoWeekKey('2026-06-10'); // 2026-W24（周三）
    await saveCycleSettings(
      { currentWeekTypeId: firstOpen.effectiveWeekTypeId, confirmedWeekKey: week0 },
      db
    );

    // 同一自然周内再开练：沿用已确认的力量周，不再提醒
    const sameWeek = resolveEffectiveWeekState(await getCycleSettings(db), '2026-06-14');
    expect(sameWeek.needsWeeklyConfirm).toBe(false);
    expect(sameWeek.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.strength);

    // 连续 5 个新自然周：每次提醒确认，并自动推进到下一个周类型
    const nextWeekDates = ['2026-06-17', '2026-06-24', '2026-07-01', '2026-07-08', '2026-07-15'];
    const expectedProgression = [
      WEEK_TYPE_IDS.endurance,
      WEEK_TYPE_IDS.strength,
      WEEK_TYPE_IDS.endurance,
      WEEK_TYPE_IDS.deload,
      WEEK_TYPE_IDS.strength, // 回绕到顺序首位
    ];
    let state: EffectiveWeekState | null = null;
    for (let i = 0; i < nextWeekDates.length; i += 1) {
      const date = nextWeekDates[i];
      state = resolveEffectiveWeekState(await getCycleSettings(db), date);
      expect(state.needsWeeklyConfirm).toBe(true);
      expect(state.suggestedWeekTypeId).toBe(expectedProgression[i]);
      expect(state.effectiveWeekTypeId).toBe(expectedProgression[i]);
      // 用户确认自动推进的周类型
      await saveCycleSettings(
        {
          currentWeekTypeId: state.effectiveWeekTypeId,
          confirmedWeekKey: getIsoWeekKey(date),
          cycleSequenceIndex: state.nextSequenceIndex,
        },
        db
      );
    }
    expect(state?.nextSequenceIndex).toBe(0);

    // 手动覆盖：2026-07-22 所在自然周自动建议为耐力周，但用户改成减载周并确认；
    // 确认时把下标写为对齐后的位置 4（周期顺序中减载周的下标）
    const overrideState = resolveEffectiveWeekState(await getCycleSettings(db), '2026-07-22');
    expect(overrideState.needsWeeklyConfirm).toBe(true);
    expect(overrideState.suggestedWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    await saveCycleSettings(
      {
        currentWeekTypeId: WEEK_TYPE_IDS.deload,
        confirmedWeekKey: getIsoWeekKey('2026-07-22'),
        cycleSequenceIndex: 4,
      },
      db
    );

    // 同一周沿用被手动覆盖的减载周
    const afterOverrideSameWeek = resolveEffectiveWeekState(await getCycleSettings(db), '2026-07-23');
    expect(afterOverrideSameWeek.needsWeeklyConfirm).toBe(false);
    expect(afterOverrideSameWeek.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.deload);
    expect(afterOverrideSameWeek.nextSequenceIndex).toBe(4);

    // 下一自然周（2026-07-29 所在自然周）：从覆盖值所在位置 4 的下一个回绕到顺序首位 0，建议力量周
    const afterOverrideNextWeek = resolveEffectiveWeekState(await getCycleSettings(db), '2026-07-29');
    expect(afterOverrideNextWeek.needsWeeklyConfirm).toBe(true);
    expect(afterOverrideNextWeek.suggestedWeekTypeId).toBe(WEEK_TYPE_IDS.strength);
    expect(afterOverrideNextWeek.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.strength);
    expect(afterOverrideNextWeek.nextSequenceIndex).toBe(0);
  });

  it('关闭周期模式后即使保存过 currentWeekTypeId，有效周类型仍落回 plain', async () => {
    await saveCycleSettings(
      {
        cycleModeEnabled: true,
        currentWeekTypeId: WEEK_TYPE_IDS.deload,
        confirmedWeekKey: getIsoWeekKey('2026-06-10'),
        cycleSequenceIds: [WEEK_TYPE_IDS.strength, WEEK_TYPE_IDS.endurance],
        cycleSequenceIndex: 1,
      },
      db
    );
    await saveCycleSettings({ cycleModeEnabled: false }, db);
    const settings = await getCycleSettings(db);
    expect(settings.cycleModeEnabled).toBe(false);
    const state = resolveEffectiveWeekState(settings, '2026-06-17');
    expect(state.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.plain);
    expect(state.needsWeeklyConfirm).toBe(false);
  });
});

/** 读取一组预填的训练组并汇总成 组数 × 次数 / 休息秒 的判定信息 */
function summarizeExerciseSets(
  sessionExercises: Awaited<ReturnType<typeof listSessionExercises>>,
  sets: readonly WorkoutSet[],
  exerciseId: string
) {
  const sessionExercise = sessionExercises.find((item) => item.exerciseId === exerciseId);
  const exerciseSets = sets.filter((set) => set.exerciseId === exerciseId);
  return {
    sessionExercise,
    setCount: exerciseSets.length,
    targetReps: exerciseSets.map((set) => set.targetReps),
    reps: exerciseSets.map((set) => set.reps),
    restSeconds: sessionExercise?.restSeconds ?? null,
    allNormalUncompleted: exerciseSets.every(
      (set) => set.setType === 'normal' && set.isCompleted === false
    ),
  };
}

describe('M2 DoD #2：同一训练计划在 3 个训练周类型下生成 3 套不同组次', () => {
  let db: SeededTestDb;
  let planId: string;

  beforeEach(async () => {
    db = await createSeededTestDb();
    const plan = await createPlan({ name: '全身 A', note: null }, db);
    planId = plan.id;
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.benchPress }, db);
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.barbellRow }, db);
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.barbellSquat }, db);
  });

  afterEach(() => {
    db.close();
  });

  it.each([
    { label: '力量周 5×5 / 180s', weekTypeId: WEEK_TYPE_IDS.strength, sets: 5, reps: 5, rest: 180 },
    { label: '耐力周 4×12 / 90s', weekTypeId: WEEK_TYPE_IDS.endurance, sets: 4, reps: 12, rest: 90 },
    { label: '减载周 3×8 / 90s', weekTypeId: WEEK_TYPE_IDS.deload, sets: 3, reps: 8, rest: 90 },
  ])('$label：startSessionFromPlan 生成 $sets×$reps / $rest 秒休息', async ({ weekTypeId, sets, reps, rest }) => {
    const result = await startSessionFromPlan({ planId, weekTypeId }, db);
    expect(result.session.planId).toBe(planId);
    expect(result.session.weekTypeId).toBe(weekTypeId);
    expect(result.session.status).toBe('active');

    const sessionExercises = await listSessionExercises(result.session.id, db);
    const detailedSets = await listSetsBySession(result.session.id, db);

    expect(sessionExercises).toHaveLength(3);
    for (const sessionExercise of sessionExercises) {
      expect(sessionExercise.targetSets).toBe(sets);
      expect(sessionExercise.targetReps).toBe(reps);
      // 目标覆盖值存在时照抄进当日快照（未覆盖时写 null 由 workoutStore 四级回退，见专门用例）
      expect(sessionExercise.restSeconds).toBe(rest);
    }

    for (const exerciseId of [
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellRow,
      SEED_EXERCISE_IDS.barbellSquat,
    ]) {
      const summary = summarizeExerciseSets(sessionExercises, detailedSets, exerciseId);
      expect(summary.setCount).toBe(sets);
      expect(summary.targetReps).toEqual(Array(sets).fill(reps));
      expect(summary.reps).toEqual(Array(sets).fill(reps));
      expect(summary.restSeconds).toBe(rest);
      expect(summary.allNormalUncompleted).toBe(true);
    }
    // 返回的预填组与落库组一致
    expect(result.sets).toHaveLength(3 * sets);
  });

  it('reorderPlanExercises 调整动作顺序后，所有周类型的开练顺序与组次同步生效，模板目标不变', async () => {
    const before = await getPlanWithDetails(planId, db);
    expect(before?.items.map((item) => item.exercise.id)).toEqual([
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellRow,
      SEED_EXERCISE_IDS.barbellSquat,
    ]);
    const beforeTargets = before?.items.map((item) =>
      Object.fromEntries(
        Object.entries(item.targetsByWeekType).map(([weekTypeId, target]) => [
          weekTypeId,
          `${target.targetSets}×${target.targetReps}/${target.restSeconds}`,
        ])
      )
    );

    const planExercises = before?.items.map((item) => item.planExercise.id) ?? [];
    const reordered = [planExercises[2], planExercises[0], planExercises[1]];
    await reorderPlanExercises(planId, reordered, db);

    const after = await getPlanWithDetails(planId, db);
    expect(after?.items.map((item) => item.exercise.id)).toEqual([
      SEED_EXERCISE_IDS.barbellSquat,
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellRow,
    ]);
    expect(after?.items.map((item) => item.planExercise.position)).toEqual([1, 2, 3]);

    // 三个周类型下重新开练：顺序全是新的，且组次仍按各自周类型（5×5 / 4×12 / 3×8）
    const cases: { weekTypeId: string; sets: number; reps: number }[] = [
      { weekTypeId: WEEK_TYPE_IDS.strength, sets: 5, reps: 5 },
      { weekTypeId: WEEK_TYPE_IDS.endurance, sets: 4, reps: 12 },
      { weekTypeId: WEEK_TYPE_IDS.deload, sets: 3, reps: 8 },
    ];
    for (const { weekTypeId, sets, reps } of cases) {
      const result = await startSessionFromPlan({ planId, weekTypeId }, db);
      const sessionExercises = await listSessionExercises(result.session.id, db);
      expect(sessionExercises.map((item) => item.exerciseId)).toEqual([
        SEED_EXERCISE_IDS.barbellSquat,
        SEED_EXERCISE_IDS.benchPress,
        SEED_EXERCISE_IDS.barbellRow,
      ]);
      expect(sessionExercises.map((item) => item.position)).toEqual([1, 2, 3]);
      for (const sessionExercise of sessionExercises) {
        expect(sessionExercise.targetSets).toBe(sets);
        expect(sessionExercise.targetReps).toBe(reps);
      }
    }

    // 模板目标组次在调整顺序前后完全一致
    const afterTargets = after?.items.map((item) =>
      Object.fromEntries(
        Object.entries(item.targetsByWeekType).map(([weekTypeId, target]) => [
          weekTypeId,
          `${target.targetSets}×${target.targetReps}/${target.restSeconds}`,
        ])
      )
    );
    const beforeByExercise = new Map(
      (before?.items ?? []).map((item) => [item.planExercise.exerciseId, item])
    );
    for (const item of after?.items ?? []) {
      const original = beforeByExercise.get(item.exercise.id);
      expect(original).toBeDefined();
      expect(original?.planExercise.id).toBe(item.planExercise.id);
    }
    expect(afterTargets?.length).toBe(beforeTargets?.length);
    // 每个动作条目的各周类型目标在重排前后相同（按动作 id 对齐比较）
    for (const original of before?.items ?? []) {
      const current = after?.items.find(
        (item) => item.planExercise.id === original.planExercise.id
      );
      expect(current).toBeDefined();
      for (const [weekTypeId, target] of Object.entries(original.targetsByWeekType)) {
        const currentTarget = current?.targetsByWeekType[weekTypeId];
        expect(currentTarget?.targetSets).toBe(target.targetSets);
        expect(currentTarget?.targetReps).toBe(target.targetReps);
        expect(currentTarget?.restSeconds).toBe(target.restSeconds);
      }
    }
  });
});

describe('M2 DoD #3：开练后临时改目标组次 + 加动作并完成，模板目标组次不变', () => {
  let db: SeededTestDb;
  let planId: string;

  beforeEach(async () => {
    db = await createSeededTestDb();
    const plan = await createPlan({ name: '力量 5×5', note: null }, db);
    planId = plan.id;
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.benchPress }, db);
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.barbellSquat }, db);
  });

  afterEach(() => {
    db.close();
  });

  it('力量周开练 5×5 → 临时改 3×3 并加动作 → 完成后重开仍是 5×5，模板表目标组次不变', async () => {
    // 期望值：力量周 5×5 / 180s
    const templateBefore = await getPlanWithDetails(planId, db);
    expect(templateBefore?.items).toHaveLength(2);
    for (const item of templateBefore?.items ?? []) {
      const strengthTarget = item.targetsByWeekType[WEEK_TYPE_IDS.strength];
      expect(strengthTarget.targetSets).toBe(5);
      expect(strengthTarget.targetReps).toBe(5);
      expect(strengthTarget.restSeconds).toBe(180);
    }
    const planExerciseRowsBefore = await db.getAllAsync<{
      id: string;
      exercise_id: string;
      position: number;
    }>('SELECT id, exercise_id, position FROM plan_exercises WHERE plan_id = ? ORDER BY position', [
      planId,
    ]);
    const targetRowsBefore = await db.getAllAsync<Record<string, unknown>>(
      `SELECT t.* FROM plan_exercise_targets t
       JOIN plan_exercises pe ON pe.id = t.plan_exercise_id
       WHERE pe.plan_id = ? ORDER BY t.week_type_id, t.plan_exercise_id`,
      [planId]
    );

    // 1) 力量周开练：生成 5×5
    const started = await startSessionFromPlan({ planId, weekTypeId: WEEK_TYPE_IDS.strength }, db);
    const sessionId = started.session.id;
    const sessionExercises = await listSessionExercises(sessionId, db);
    expect(sessionExercises).toHaveLength(2);
    const benchSessionExercise = sessionExercises.find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    );
    expect(benchSessionExercise?.targetSets).toBe(5);
    expect(benchSessionExercise?.targetReps).toBe(5);
    expect(benchSessionExercise?.restSeconds).toBe(180);
    expect(started.sets.filter((set) => set.exerciseId === SEED_EXERCISE_IDS.benchPress)).toHaveLength(5);

    // 2) 当天临时把卧推改为 3×3（只写当日快照，补齐/裁剪不影响模板）
    const updated = await updateSessionExerciseTargets(
      benchSessionExercise!.id,
      { targetSets: 3, targetReps: 3 },
      db
    );
    expect(updated).not.toBeNull();
    expect(updated?.targetSets).toBe(3);
    expect(updated?.targetReps).toBe(3);
    expect(updated?.restSeconds).toBe(180);

    // 3) 当天加一个计划外动作（哑铃卧推 3×10）并完成全部组
    const addedSessionExercise = await addSessionExerciseRow(db, sessionId, SEED_EXERCISE_IDS.dumbbellPress, 3);
    const allSessionExercises = await listSessionExercises(sessionId, db);
    expect(allSessionExercises.map((item) => item.exerciseId)).toEqual([
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellSquat,
      SEED_EXERCISE_IDS.dumbbellPress,
    ]);

    // 4) 完成训练：所有正式组打勾
    const setsBeforeComplete = await listSetsBySession(sessionId, db);
    expect(setsBeforeComplete.every((set) => set.isCompleted === false)).toBe(true);
    for (const set of setsBeforeComplete) {
      await db.runAsync(
        `UPDATE workout_sets SET is_completed = 1, completed_at = ?, reps = COALESCE(reps, target_reps), updated_at = ? WHERE id = ?`,
        ['2026-06-10T10:00:00.000Z', '2026-06-10T10:00:00.000Z', set.id]
      );
    }
    const finished = await finishSession(sessionId, '2026-06-10T10:30:00.000Z', db);
    expect(finished?.status).toBe('done');
    expect(finished?.endedAt).toBe('2026-06-10T10:30:00.000Z');

    // 当日快照为改后的 3×3
    const snapshot = await db.getFirstAsync<{
      target_sets: number;
      target_reps: number;
    }>('SELECT target_sets, target_reps FROM session_exercises WHERE id = ?', [
      benchSessionExercise!.id,
    ]);
    expect(snapshot).toEqual({ target_sets: 3, target_reps: 3 });
    const benchSets = await db.getAllAsync<{ target_reps: number; reps_left: number | null }>(
      `SELECT target_reps FROM workout_sets
       WHERE session_exercise_id = ? AND set_type = 'normal' AND deleted_at IS NULL`,
      [benchSessionExercise!.id]
    );
    expect(benchSets.length).toBeGreaterThanOrEqual(3);
    expect(benchSets.every((row) => row.target_reps === 3)).toBe(true);

    // 5) 模板表未被污染：plan_exercises 仍 2 条、plan_exercise_targets 目标组次不变
    const planExerciseRowsAfter = await db.getAllAsync<{
      id: string;
      exercise_id: string;
      position: number;
    }>('SELECT id, exercise_id, position FROM plan_exercises WHERE plan_id = ? ORDER BY position', [
      planId,
    ]);
    expect(planExerciseRowsAfter).toEqual(planExerciseRowsBefore);
    const targetRowsAfter = await db.getAllAsync<Record<string, unknown>>(
      `SELECT t.* FROM plan_exercise_targets t
       JOIN plan_exercises pe ON pe.id = t.plan_exercise_id
       WHERE pe.plan_id = ? ORDER BY t.week_type_id, t.plan_exercise_id`,
      [planId]
    );
    expect(targetRowsAfter).toEqual(targetRowsBefore);

    // 6) 重开同一训练计划：力量周仍生成 5×5，且动作清单仍只有模板里的 2 个
    const restarted = await startSessionFromPlan({ planId, weekTypeId: WEEK_TYPE_IDS.strength }, db);
    const restartedExercises = await listSessionExercises(restarted.session.id, db);
    expect(restartedExercises.map((item) => item.exerciseId)).toEqual([
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellSquat,
    ]);
    for (const sessionExercise of restartedExercises) {
      expect(sessionExercise.targetSets).toBe(5);
      expect(sessionExercise.targetReps).toBe(5);
      expect(sessionExercise.restSeconds).toBe(180);
    }
    const restartedSets = await listSetsBySession(restarted.session.id, db);
    const restartedBenchSets = restartedSets.filter(
      (set) => set.exerciseId === SEED_EXERCISE_IDS.benchPress
    );
    expect(restartedBenchSets).toHaveLength(5);
    expect(restartedBenchSets.every((set) => set.targetReps === 5)).toBe(true);
    expect(restartedSets.filter((set) => set.exerciseId === SEED_EXERCISE_IDS.barbellSquat)).toHaveLength(5);

    // 其他周类型的模板目标也未被牵连（继续按各自预设生成）
    const endurance = await startSessionFromPlan({ planId, weekTypeId: WEEK_TYPE_IDS.endurance }, db);
    const enduranceExercises = await listSessionExercises(endurance.session.id, db);
    expect(enduranceExercises.every((item) => item.targetSets === 4 && item.targetReps === 12)).toBe(
      true
    );
  });

  it('临时只改组数不改次数：当日目标组数写入，模板仍为原值', async () => {
    const started = await startSessionFromPlan({ planId, weekTypeId: WEEK_TYPE_IDS.deload }, db);
    const sessionExercises = await listSessionExercises(started.session.id, db);
    const bench = sessionExercises.find((item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress)!;
    expect(bench.targetSets).toBe(3);
    expect(bench.targetReps).toBe(8);

    await updateSessionExerciseTargets(bench.id, { targetSets: 2 }, db);
    const updated = await db.getFirstAsync<{ target_sets: number; target_reps: number }>(
      'SELECT target_sets, target_reps FROM session_exercises WHERE id = ?',
      [bench.id]
    );
    expect(updated).toEqual({ target_sets: 2, target_reps: 8 });

    const plan = await getPlanWithDetails(planId, db);
    const benchItem = plan?.items.find((item) => item.exercise.id === SEED_EXERCISE_IDS.benchPress);
    expect(benchItem?.targetsByWeekType[WEEK_TYPE_IDS.deload]?.targetSets).toBe(3);
    expect(benchItem?.targetsByWeekType[WEEK_TYPE_IDS.deload]?.targetReps).toBe(8);
  });

  it('upsertPlanExerciseTarget 修改模板后，开练按新模板生成', async () => {
    const plan = await getPlanWithDetails(planId, db);
    const benchItem = plan?.items.find((item) => item.exercise.id === SEED_EXERCISE_IDS.benchPress)!;
    await upsertPlanExerciseTarget(
      {
        planExerciseId: benchItem.planExercise.id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 4,
        targetReps: 6,
        restSeconds: 150,
      },
      db
    );
    const started = await startSessionFromPlan({ planId, weekTypeId: WEEK_TYPE_IDS.strength }, db);
    const sessionExercises = await listSessionExercises(started.session.id, db);
    const bench = sessionExercises.find((item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress)!;
    expect(bench.targetSets).toBe(4);
    expect(bench.targetReps).toBe(6);
    expect(bench.restSeconds).toBe(150);
    const squat = sessionExercises.find((item) => item.exerciseId === SEED_EXERCISE_IDS.barbellSquat)!;
    expect(squat.targetSets).toBe(5);
    expect(squat.targetReps).toBe(5);
  });

  it('改小 targetSets 只裁剪多余的未完成正式组（按 set_index DESC 软删除），保留已完成组与热身组', async () => {
    // 力量周 5×5：生成 5 条未完成正式组
    const started = await startSessionFromPlan({ planId, weekTypeId: WEEK_TYPE_IDS.strength }, db);
    const sessionId = started.session.id;
    const bench = (await listSessionExercises(sessionId, db)).find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    )!;
    expect(bench.targetSets).toBe(5);

    // 准备现场：第 1 组已完成（set_index 1）；第 2 组标记为热身组（训练组类型热身）；其余未完成
    const beforeSets = (await listSetsBySession(sessionId, db))
      .filter((set) => set.sessionExerciseId === bench.id)
      .sort((a, b) => a.setIndex - b.setIndex);
    expect(beforeSets.map((set) => set.setIndex)).toEqual([1, 2, 3, 4, 5]);
    await db.runAsync(
      `UPDATE workout_sets SET is_completed = 1, completed_at = ?, updated_at = ? WHERE id = ?`,
      ['2026-06-10T10:05:00.000Z', '2026-06-10T10:05:00.000Z', beforeSets[0].id]
    );
    await db.runAsync(
      `UPDATE workout_sets SET set_type = 'warmup', updated_at = ? WHERE id = ?`,
      ['2026-06-10T10:06:00.000Z', beforeSets[1].id]
    );

    // 当前未删正式组：set_index 1（已完成）、3、4、5（未完成）→ normalCount = 4
    const updated = await updateSessionExerciseTargets(bench.id, { targetSets: 2 }, db);
    expect(updated?.targetSets).toBe(2);

    const afterRows = await db.getAllAsync<{
      id: string;
      set_index: number;
      set_type: string;
      is_completed: number;
      deleted_at: string | null;
      updated_at: string;
    }>(
      `SELECT id, set_index, set_type, is_completed, deleted_at, updated_at
       FROM workout_sets WHERE session_exercise_id = ? ORDER BY set_index ASC`,
      [bench.id]
    );
    const byIndex = new Map(afterRows.map((row) => [row.set_index, row]));
    // 只删了 2 条（normalCount - targetSets = 4 - 2），且是从 set_index 最大的开始删：5、4
    const softDeleted = afterRows.filter((row) => row.deleted_at != null);
    expect(softDeleted.map((row) => row.set_index)).toEqual([4, 5]);
    for (const row of softDeleted) {
      expect(row.updated_at).toBe(row.deleted_at);
      expect(row.set_type).toBe('normal');
      expect(row.is_completed).toBe(0);
    }
    // 已完成正式组（set_index 1）与热身组（set_index 2）绝不被删除
    expect(byIndex.get(1)?.deleted_at).toBeNull();
    expect(byIndex.get(1)?.is_completed).toBe(1);
    expect(byIndex.get(2)?.deleted_at).toBeNull();
    expect(byIndex.get(2)?.set_type).toBe('warmup');
    // 剩余未删正式组：set_index 1 与 3 → 正好 2 条 = 新目标组数
    const remainingNormal = afterRows.filter(
      (row) => row.set_type === 'normal' && row.deleted_at == null
    );
    expect(remainingNormal.map((row) => row.set_index)).toEqual([1, 3]);
    expect(remainingNormal).toHaveLength(2);

    // 已完成组多于新目标组数时（如目标 1 组但 2 组都已完成）：绝不删除已完成组，只裁剪未完成组
    await db.runAsync(
      `UPDATE workout_sets SET is_completed = 1, completed_at = ?, updated_at = ? WHERE id = ?`,
      ['2026-06-10T10:07:00.000Z', '2026-06-10T10:07:00.000Z', byIndex.get(3)!.id]
    );
    // 此时未删正式组 = 2 条且都已完成 → 再改小到 1 组：没有未完成正式组可裁，2 条都保留
    await updateSessionExerciseTargets(bench.id, { targetSets: 1 }, db);
    const remainingNormalRows = await db.getAllAsync<{
      set_index: number;
      is_completed: number;
    }>(
      `SELECT set_index, is_completed FROM workout_sets
       WHERE session_exercise_id = ? AND set_type = 'normal' AND deleted_at IS NULL
       ORDER BY set_index ASC`,
      [bench.id]
    );
    expect(remainingNormalRows.map((row) => row.set_index)).toEqual([1, 3]);
    expect(remainingNormalRows.every((row) => row.is_completed === 1)).toBe(true);
    // 模板表不受影响
    const planAfter = await getPlanWithDetails(planId, db);
    const benchTarget = planAfter?.items.find(
      (item) => item.exercise.id === SEED_EXERCISE_IDS.benchPress
    )?.targetsByWeekType[WEEK_TYPE_IDS.strength];
    expect(benchTarget?.targetSets).toBe(5);
    expect(benchTarget?.targetReps).toBe(5);
  });
});

describe('M2 回归：正式组休息时长四级优先级（目标覆盖 → 动作默认 → 训练周类型默认 → 120s）', () => {
  let db: SeededTestDb;
  let planId: string;

  beforeEach(async () => {
    db = await createSeededTestDb();
    const plan = await createPlan({ name: '休息优先级计划', note: null }, db);
    planId = plan.id;
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.benchPress }, db);
  });

  afterEach(() => {
    db.close();
  });

  it('startSessionFromPlan 仅在目标覆盖时写 rest_seconds，不把周类型默认值烤死进快照', async () => {
    const plan = await getPlanWithDetails(planId, db);
    const benchItem = plan?.items.find(
      (item) => item.exercise.id === SEED_EXERCISE_IDS.benchPress
    )!;

    // 1) 目标覆盖存在：写覆盖值
    await upsertPlanExerciseTarget(
      {
        planExerciseId: benchItem.planExercise.id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 5,
        targetReps: 5,
        restSeconds: 150,
      },
      db
    );
    const withOverride = await startSessionFromPlan({ planId, weekTypeId: WEEK_TYPE_IDS.strength }, db);
    const overridden = (await listSessionExercises(withOverride.session.id, db)).find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    )!;
    expect(overridden.restSeconds).toBe(150);

    // 2) 目标覆盖为空：快照写 null，而非周类型默认 180
    await upsertPlanExerciseTarget(
      {
        planExerciseId: benchItem.planExercise.id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 5,
        targetReps: 5,
        restSeconds: null,
      },
      db
    );
    const noOverride = await startSessionFromPlan({ planId, weekTypeId: WEEK_TYPE_IDS.strength }, db);
    const snapshotRow = await db.getFirstAsync<{ rest_seconds: number | null }>(
      `SELECT rest_seconds FROM session_exercises
       WHERE session_id = ? AND exercise_id = ? AND deleted_at IS NULL`,
      [noOverride.session.id, SEED_EXERCISE_IDS.benchPress]
    );
    expect(snapshotRow?.rest_seconds).toBeNull();
    const snapshotExercise = (await listSessionExercises(noOverride.session.id, db)).find(
      (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
    )!;
    expect(snapshotExercise.restSeconds).toBeNull();

    // 3) 按 workoutStore.completeSet 的同一取值公式四级回退
    const exercise = await getExerciseById(SEED_EXERCISE_IDS.benchPress, db);
    const weekType = await db.getFirstAsync<{ default_rest_seconds: number }>(
      'SELECT default_rest_seconds FROM week_types WHERE id = ?',
      [WEEK_TYPE_IDS.strength]
    );
    expect(exercise?.defaultRestSeconds).toBeNull(); // 内置动作默认无单独覆盖
    expect(weekType?.default_rest_seconds).toBe(180);
    const resolveRest = (opts: {
      sessionRest: number | null;
      exerciseRest: number | null;
      weekTypeRest: number | null;
      setType?: 'normal' | 'warmup';
    }) =>
      getRestDurationSeconds(opts.setType ?? 'normal', {
        exerciseDefaultRest: opts.sessionRest ?? opts.exerciseRest ?? null,
        weekTypeDefaultRest: opts.weekTypeRest,
      });

    // ① 当次目标覆盖为空：快照为 null，动作默认也为空 → 回退到训练周类型默认 180（而非被烤死的其它值）
    expect(
      resolveRest({
        sessionRest: snapshotExercise.restSeconds,
        exerciseRest: exercise?.defaultRestSeconds ?? null,
        weekTypeRest: weekType?.default_rest_seconds ?? null,
      })
    ).toBe(180);
    // ② 当次目标为空 → 动作默认（先把动作默认休息写成 45）
    await db.runAsync(
      'UPDATE exercises SET default_rest_seconds = ? WHERE id = ?',
      [45, SEED_EXERCISE_IDS.benchPress]
    );
    const withExerciseDefault = await getExerciseById(SEED_EXERCISE_IDS.benchPress, db);
    expect(withExerciseDefault?.defaultRestSeconds).toBe(45);
    const startedWithExerciseDefault = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength },
      db
    );
    expect(
      (await listSessionExercises(startedWithExerciseDefault.session.id, db)).find(
        (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
      )?.restSeconds
    ).toBeNull();
    expect(
      resolveRest({
        sessionRest: null,
        exerciseRest: withExerciseDefault?.defaultRestSeconds ?? null,
        weekTypeRest: weekType?.default_rest_seconds ?? null,
      })
    ).toBe(45);
    // ③ 动作默认也为空 → 训练周类型默认（力量周 180 / 耐力周 90）
    // ④ 当次目标覆盖优先于动作默认与周类型默认
    expect(
      resolveRest({
        sessionRest: 150,
        exerciseRest: 45,
        weekTypeRest: 180,
      })
    ).toBe(150);
    expect(
      resolveRest({
        sessionRest: null,
        exerciseRest: null,
        weekTypeRest: 180,
      })
    ).toBe(180);
    // ⑤ 周类型默认为空 → 120s
    expect(
      resolveRest({
        sessionRest: null,
        exerciseRest: null,
        weekTypeRest: null,
      })
    ).toBe(120);
    // 热身组恒为 60s，不受四级优先级影响
    expect(
      getRestDurationSeconds('warmup', {
        exerciseDefaultRest: 150,
        weekTypeDefaultRest: 180,
      })
    ).toBe(60);
  });
});

describe('M2 回归：新自然周未确认直接开练自动收敛 needsConfirmation', () => {
  // 使用全局单例连接（getDatabase）让 workoutStore.startWorkoutFromPlan 直接跑真实实现
  let seeded: SeededTestDb;
  let planId: string;

  beforeAll(async () => {
    jest.resetModules();
    seeded = await createSeededTestDb();
    // 把测试用内存库挂到 expo-sqlite 的 openDatabaseAsync 上，供生产单例 getDatabase() 打开
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => seeded),
    }));

    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 5, 17, 10, 0, 0)); // 本地 2026-06-17（2026-W25，周三）
    const plan = await createPlan({ name: '新周自动确认计划', note: null }, seeded);
    planId = plan.id;
    await addPlanExercise({ planId, exerciseId: SEED_EXERCISE_IDS.benchPress }, seeded);
    await saveCycleSettings(
      {
        cycleModeEnabled: true,
        currentWeekTypeId: WEEK_TYPE_IDS.strength,
        confirmedWeekKey: getIsoWeekKey('2026-06-10'), // 上一自然周 2026-W24 已确认力量周
        cycleSequenceIds: [WEEK_TYPE_IDS.strength, WEEK_TYPE_IDS.endurance],
        cycleSequenceIndex: 0,
      },
      seeded
    );
  });

  afterAll(async () => {
    // 测试运行在 CommonJS 下，不能用动态 import（会触发 ESM 限制），改用同步 require
    const { closeDatabase } = require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.useRealTimers();
    jest.dontMock('expo-sqlite');
    seeded.close();
  });

  it('startWorkoutFromPlan 在新自然周未确认时先自动确认 effectiveWeekTypeId 并持久化 confirmedWeekKey', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();

    // 开练前：新自然周待确认，建议耐力周
    const before = useWorkoutStore.getState();
    expect(before.needsWeeklyConfirm).toBe(true);
    const beforeSettings = await getCycleSettings(seeded);
    const resolved = resolveEffectiveWeekState(before.cycleSettings, '2026-06-17');
    expect(resolved.needsWeeklyConfirm).toBe(true);
    expect(resolved.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(before.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(beforeSettings.confirmedWeekKey).toBe(getIsoWeekKey('2026-06-10'));

    // 未点确认条直接开练
    const session = await useWorkoutStore.getState().startWorkoutFromPlan(planId);
    expect(session.weekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    const after = useWorkoutStore.getState();
    expect(after.needsWeeklyConfirm).toBe(false);
    expect(after.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(after.cycleSettings.confirmedWeekKey).toBe(getIsoWeekKey('2026-06-17'));
    expect(after.cycleSettings.currentWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    expect(after.cycleSettings.cycleSequenceIndex).toBe(1);

    // 持久化到 app_settings：重新读取不再是待确认
    const persisted = await getCycleSettings(seeded);
    expect(persisted.confirmedWeekKey).toBe(getIsoWeekKey('2026-06-17'));
    expect(persisted.currentWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    const confirmed = resolveEffectiveWeekState(persisted, '2026-06-17');
    expect(confirmed.needsWeeklyConfirm).toBe(false);
    expect(confirmed.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
    // 同一自然周后续日期保持已确认状态
    const sameWeek = resolveEffectiveWeekState(persisted, '2026-06-19');
    expect(sameWeek.needsWeeklyConfirm).toBe(false);
    expect(sameWeek.effectiveWeekTypeId).toBe(WEEK_TYPE_IDS.endurance);
  });
});

/** 通过适配器直接插入一条当日快照动作（addSessionExercise 走的是全局单例连接，测试里直接写表） */
async function addSessionExerciseRow(
  db: SeededTestDb,
  sessionId: string,
  exerciseId: string,
  targetSets: number,
  targetReps = 10
): Promise<string> {
  const nextRow = await db.getFirstAsync<{ next_position: number }>(
    `SELECT COALESCE(MAX(position), 0) + 1 AS next_position
     FROM session_exercises WHERE session_id = ? AND deleted_at IS NULL`,
    [sessionId]
  );
  const id = `sx-${sessionId}-${exerciseId}`;
  const timestamp = '2026-06-10T09:30:00.000Z';
  await db.runAsync(
    `INSERT INTO session_exercises (
       id, session_id, exercise_id, position, target_sets, target_reps, rest_seconds,
       created_at, updated_at, deleted_at, server_seq
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
    [id, sessionId, exerciseId, nextRow?.next_position ?? 1, targetSets, targetReps, 120, timestamp, timestamp]
  );
  return id;
}
