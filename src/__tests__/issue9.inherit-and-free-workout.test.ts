/**
 * Issue #9 Part 1 回归：
 * 1. 同次数重量继承方案 A：最近一场内同次数已完成正式组取 MAX(weight_kg) / MIN(assist_weight_kg)；
 * 2. 续组 / 加组继承上一组状态（保留自重 0；自由训练继承次数；有计划动作不破坏 targetReps）；
 * 3. 无计划训练结单去误弹窗（方案 2A）：countBlockingUncompletedSets。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import { queryInheritedWeight } from '../db/repositories/inheritanceRepo';
import {
  countBlockingUncompletedSets,
  type BlockingUncompletedExerciseSets,
} from '../domain/workout';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

/* -------------------------------------------------------------------------------------------------
 * 历史夹具
 * ----------------------------------------------------------------------------------------------- */

interface SeedSetSpec {
  weightKg?: number | null;
  assistWeightKg?: number | null;
  reps?: number | null;
  setType?: 'normal' | 'warmup';
  isCompleted?: boolean;
  deleted?: boolean;
  completedAt?: string;
}

let fixtureSeq = 0;
function nextId(prefix: string): string {
  fixtureSeq += 1;
  return `issue9-${prefix}-${fixtureSeq}`;
}

async function seedHistorySession(
  db: SeededTestDb,
  input: {
    exerciseId: string;
    weekTypeId?: string | null;
    startedAt: string;
    endedAt: string;
    sets: readonly SeedSetSpec[];
  }
): Promise<{ sessionId: string; sessionExerciseId: string }> {
  const sessionId = nextId('s');
  const sessionExerciseId = nextId('se');
  const first = input.sets[0];
  const targetReps = first?.reps ?? null;

  await db.runAsync(
    `INSERT INTO workout_sessions (
       id, plan_id, week_type_id, phase_id, title, status, local_date,
       started_at, ended_at, note, created_at, updated_at, deleted_at, server_seq
     ) VALUES (?, NULL, ?, NULL, NULL, 'done', ?, ?, ?, NULL, ?, ?, NULL, 0)`,
    [
      sessionId,
      input.weekTypeId ?? null,
      input.startedAt.slice(0, 10),
      input.startedAt,
      input.endedAt,
      input.startedAt,
      input.endedAt,
    ]
  );
  await db.runAsync(
    `INSERT INTO session_exercises (
       id, session_id, exercise_id, position, target_sets, target_reps, rest_seconds,
       created_at, updated_at, deleted_at, server_seq
     ) VALUES (?, ?, ?, 1, ?, ?, 120, ?, ?, NULL, 0)`,
    [
      sessionExerciseId,
      sessionId,
      input.exerciseId,
      input.sets.length,
      targetReps,
      input.startedAt,
      input.endedAt,
    ]
  );

  for (let index = 0; index < input.sets.length; index += 1) {
    const set = input.sets[index];
    const isCompleted = set.isCompleted ?? true;
    const completedAt = isCompleted
      ? set.completedAt ?? new Date(Date.parse(input.startedAt) + (index + 1) * 60_000).toISOString()
      : null;
    await db.runAsync(
      `INSERT INTO workout_sets (
         id, session_id, session_exercise_id, exercise_id, set_index, set_type,
         target_reps, weight_kg, reps, duration_seconds, assist_weight_kg,
         reps_left, reps_right, is_completed, completed_at,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?, ?, ?, ?, 0)`,
      [
        nextId('st'),
        sessionId,
        sessionExerciseId,
        input.exerciseId,
        index + 1,
        set.setType ?? 'normal',
        targetReps,
        set.weightKg ?? null,
        set.reps ?? null,
        set.assistWeightKg ?? null,
        isCompleted ? 1 : 0,
        completedAt,
        input.startedAt,
        completedAt ?? input.startedAt,
        set.deleted ? input.endedAt : null,
      ]
    );
  }

  return { sessionId, sessionExerciseId };
}

/* -------------------------------------------------------------------------------------------------
 * 1. queryInheritedWeight：同场最大重量 / 最小助力（方案 A）
 * ----------------------------------------------------------------------------------------------- */

describe('Issue #9 方案 A：queryInheritedWeight 同场最大重量继承', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  it('同场 80kg×5 与 75kg×5（尾组更晚完成）→ 下次继承同场最大 80kg', async () => {
    await seedHistorySession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-01T10:00:00.000Z',
      endedAt: '2026-06-01T11:00:00.000Z',
      sets: [
        { weightKg: 80, reps: 5, completedAt: '2026-06-01T10:10:00.000Z' },
        { weightKg: 80, reps: 5, completedAt: '2026-06-01T10:20:00.000Z' },
        { weightKg: 75, reps: 5, completedAt: '2026-06-01T10:30:00.000Z' },
      ],
    });

    const inherited = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 5,
      },
      db
    );
    expect(inherited).toEqual({ weightKg: 80, assistWeightKg: null });
  });

  it('跨场降重：第 1 天 80kg×5、第 2 天全场 75kg×5 → 继承第 2 天 75kg', async () => {
    await seedHistorySession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-01T10:00:00.000Z',
      endedAt: '2026-06-01T11:00:00.000Z',
      sets: [
        { weightKg: 80, reps: 5 },
        { weightKg: 80, reps: 5 },
      ],
    });
    await seedHistorySession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      sets: [
        { weightKg: 75, reps: 5 },
        { weightKg: 75, reps: 5 },
      ],
    });

    const inherited = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 5,
      },
      db
    );
    expect(inherited).toEqual({ weightKg: 75, assistWeightKg: null });
  });

  it('第 2 天只做 75kg×3 未命中目标 5 次 → 5 次仍沿用第 1 天 80kg', async () => {
    await seedHistorySession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-01T10:00:00.000Z',
      endedAt: '2026-06-01T11:00:00.000Z',
      sets: [{ weightKg: 80, reps: 5 }, { weightKg: 70, reps: 5 }],
    });
    await seedHistorySession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      sets: [{ weightKg: 75, reps: 3 }, { weightKg: 70, reps: 3 }],
    });

    const fiveReps = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 5,
      },
      db
    );
    expect(fiveReps).toEqual({ weightKg: 80, assistWeightKg: null });

    const threeReps = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 3,
      },
      db
    );
    expect(threeReps).toEqual({ weightKg: 75, assistWeightKg: null });
  });

  it('助力动作同场 10kg×6 + 15kg×6 → 继承最小助力 10kg', async () => {
    await seedHistorySession(db, {
      exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      sets: [
        { assistWeightKg: 10, reps: 6 },
        { assistWeightKg: 15, reps: 6 },
      ],
    });

    const inherited = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 6,
      },
      db
    );
    expect(inherited).toEqual({ weightKg: null, assistWeightKg: 10 });
  });

  it('纯自重 weightKg = 0 正常继承 0（不被当成空值）', async () => {
    await seedHistorySession(db, {
      exerciseId: SEED_EXERCISE_IDS.pullUp,
      weekTypeId: WEEK_TYPE_IDS.plain,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      sets: [
        { weightKg: 0, reps: 12 },
        { weightKg: 0, reps: 12 },
      ],
    });

    const inherited = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.pullUp,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.plain,
        targetReps: 12,
      },
      db
    );
    expect(inherited).toEqual({ weightKg: 0, assistWeightKg: null });
  });
});

/* -------------------------------------------------------------------------------------------------
 * 2. workoutStore.addSet / completeSet：续组 / 加组继承上一组状态
 * ----------------------------------------------------------------------------------------------- */

describe('Issue #9：workoutStore 续组与加组继承上一组状态', () => {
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
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 6, 1, 10, 0, 0));
  });

  afterEach(async () => {
    const { closeDatabase } =
      require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.useRealTimers();
    jest.dontMock('expo-sqlite');
    jest.dontMock('../services/restTimer');
    seeded.close();
  });

  async function bootFreeSessionWithExercise(exerciseName: string) {
    const { useWorkoutStore } =
      require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    await useWorkoutStore.getState().startBlankWorkout();
    const exercise = useWorkoutStore
      .getState()
      .exercises.find((item) => item.name === exerciseName)!;
    expect(exercise).toBeDefined();
    const sessionExercise = await useWorkoutStore
      .getState()
      .addExerciseToSession(exercise.id);
    return { store: useWorkoutStore, exercise, sessionExercise };
  }

  it('自由悬垂举腿（weight_reps）第 1 组改 0kg×12 完成后，自动续出第 2 组继承 weightKg 0 与 reps 12', async () => {
    const { store, exercise, sessionExercise } =
      await bootFreeSessionWithExercise('悬垂举腿');
    expect(exercise.trackingType).toBe('weight_reps');
    expect(sessionExercise.targetSets).toBeNull();
    expect(sessionExercise.targetReps).toBeNull();

    const firstSet =
      store.getState().setsBySessionExercise[sessionExercise.id]?.[0];
    await store
      .getState()
      .updateSetFields(firstSet.id, { weightKg: 0, reps: 12 });
    await store.getState().completeSet(firstSet.id);

    const after = store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(after).toHaveLength(2);
    expect(after[0]).toMatchObject({
      isCompleted: true,
      weightKg: 0,
      reps: 12,
    });
    expect(after[1]).toMatchObject({
      setType: 'normal',
      isCompleted: false,
      weightKg: 0,
      reps: 12,
      targetReps: null,
    });

    // 手动加组也继承最后一组已完成正式组（保留 0）
    const manual = await store
      .getState()
      .addSet(sessionExercise.id, exercise.id, 'normal');
    expect(manual.weightKg).toBe(0);
    expect(manual.reps).toBe(12);
    expect(manual.targetReps).toBeNull();
  });

  it('无已完成正式组时回退最后一组正式组；热身组不被正式组状态污染', async () => {
    const { store, exercise, sessionExercise } =
      await bootFreeSessionWithExercise('悬垂举腿');
    const firstSet =
      store.getState().setsBySessionExercise[sessionExercise.id]?.[0];
    await store
      .getState()
      .updateSetFields(firstSet.id, { weightKg: 15, reps: 9 });

    const addedNormal = await store
      .getState()
      .addSet(sessionExercise.id, exercise.id, 'normal');
    expect(addedNormal.weightKg).toBe(15);
    expect(addedNormal.reps).toBe(9);
    expect(addedNormal.isCompleted).toBe(false);

    const addedWarmup = await store
      .getState()
      .addSet(sessionExercise.id, exercise.id, 'warmup');
    expect(addedWarmup.setType).toBe('warmup');
    expect(addedWarmup.weightKg).toBeNull();
    expect(addedWarmup.reps).toBeNull();
  });

  it('有计划动作加组继承上一组重量且不破坏 targetReps 与计划次数口径', async () => {
    const { createPlan, addPlanExercise } =
      require('../db/repositories/planRepo') as typeof import('../db/repositories/planRepo');
    const plan = await createPlan({ name: 'Issue9 计划', note: null }, seeded);
    await addPlanExercise(
      { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.benchPress },
      seeded
    );

    const { useWorkoutStore } =
      require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    await useWorkoutStore.getState().startWorkoutFromPlan(plan.id);

    const sessionExercise = useWorkoutStore
      .getState()
      .sessionExercises.find(
        (item) => item.exerciseId === SEED_EXERCISE_IDS.benchPress
      )!;
    const targetReps = sessionExercise.targetReps;
    const targetSets = sessionExercise.targetSets;
    expect(targetReps).not.toBeNull();
    expect(targetSets).not.toBeNull();

    const initialSets =
      useWorkoutStore.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(initialSets).toHaveLength(targetSets!);

    // 无已完成正式组时回退最后一组正式组：把末尾正式组改 105kg（未完成）后加组继承 105kg
    const lastInitialSet = initialSets[initialSets.length - 1];
    await useWorkoutStore
      .getState()
      .updateSetFields(lastInitialSet.id, { weightKg: 105 });
    const beforeCompleteAdd = await useWorkoutStore
      .getState()
      .addSet(sessionExercise.id, SEED_EXERCISE_IDS.benchPress, 'normal');
    expect(beforeCompleteAdd.weightKg).toBe(105);
    expect(beforeCompleteAdd.targetReps).toBe(targetReps);
    expect(beforeCompleteAdd.reps).toBe(targetReps);

    // 完成第 1 组（100kg）后，最后一组已完成正式组变为 100kg；加组继承 100kg
    await useWorkoutStore
      .getState()
      .updateSetFields(initialSets[0].id, { weightKg: 100 });
    await useWorkoutStore.getState().completeSet(initialSets[0].id);
    const afterCompleteAdd = await useWorkoutStore
      .getState()
      .addSet(sessionExercise.id, SEED_EXERCISE_IDS.benchPress, 'normal');
    expect(afterCompleteAdd.weightKg).toBe(100);
    expect(afterCompleteAdd.targetReps).toBe(targetReps);
    expect(afterCompleteAdd.reps).toBe(targetReps);

    const persisted = await seeded.getFirstAsync<{
      weight_kg: number | null;
      reps: number | null;
      target_reps: number | null;
    }>(
      'SELECT weight_kg, reps, target_reps FROM workout_sets WHERE id = ?',
      [afterCompleteAdd.id]
    );
    expect(persisted).toEqual({
      weight_kg: 100,
      reps: targetReps,
      target_reps: targetReps,
    });
  });
});

/* -------------------------------------------------------------------------------------------------
 * 3. countBlockingUncompletedSets：无计划结单去误弹窗（方案 2A）
 * ----------------------------------------------------------------------------------------------- */

describe('Issue #9 方案 2A：countBlockingUncompletedSets', () => {
  function makeExercise(
    id: string,
    targetSets: number | null,
    flags: readonly (boolean | null)[]
  ): BlockingUncompletedExerciseSets {
    return {
      id,
      targetSets,
      deletedAt: null,
      sets: flags.map((flag) =>
        flag === null
          ? { isCompleted: false, deletedAt: '2026-12-01T00:00:00.000Z' }
          : { isCompleted: flag, deletedAt: null }
      ),
    };
  }

  it('自由训练完成 2 组 + 自动续出第 3 组未完成 → 返回 0（不弹窗）', () => {
    const exercises = [makeExercise('free-1', null, [true, true, false])];
    expect(countBlockingUncompletedSets(exercises)).toBe(0);
  });

  it('有计划目标 3 组只完成 2 组 → 返回 1（弹窗）', () => {
    const exercises = [makeExercise('plan-1', 3, [true, true, false])];
    expect(countBlockingUncompletedSets(exercises)).toBe(1);
  });

  it('自由训练未完成任何一组（0 组完成 + 1 组未完成）→ 返回 1', () => {
    const exercises = [makeExercise('free-0', null, [false])];
    expect(countBlockingUncompletedSets(exercises)).toBe(1);
  });

  it('跳过已略过与已删除动作、忽略软删除组，混合场景只累计需提醒的未完成组', () => {
    const skippedPlanned = makeExercise('skip-plan', 3, [true, false]);
    const deletedFree = {
      ...makeExercise('deleted-free', null, [false]),
      deletedAt: '2026-12-01T00:00:00.000Z',
    };
    const mixed = [
      makeExercise('free-started', null, [true, false, null]),
      skippedPlanned,
      deletedFree,
      makeExercise('plan-none', 3, [false, false, false, null]),
      makeExercise('free-none', null, [false, null]),
    ];
    // 未传 skippedIds 时 skip-plan 计 1 组 + plan-none 3 组 + free-none 1 组 = 5
    expect(countBlockingUncompletedSets(mixed)).toBe(5);
    // 传入 skippedIds 后 skip-plan 不计：plan-none 3 组 + free-none 1 组 = 4
    expect(countBlockingUncompletedSets(mixed, new Set(['skip-plan']))).toBe(4);
    expect(countBlockingUncompletedSets(mixed, ['skip-plan'])).toBe(4);
  });
});
