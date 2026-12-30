/**
 * M2 批次 3 集成测试：真实内存 SQLite（node:sqlite，v0 → v2 迁移 + 内置动作种子）上，
 * 覆盖 docs/PLAN.md §4.3 M2 DoD #4（重量继承 + 其他周类型提示 + 热身组排除）、
 * DoD #5（渐进提示：按计划完成才出现 / 偏离不出现）、
 * DoD #6（训练阶段三态：增肌 / 减脂 / 未设置，及减脂「掉重量」）。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import { getExerciseById } from '../db/repositories/exerciseRepo';
import {
  getExerciseSessionContext,
  queryInheritedWeight,
  queryOtherWeekTypeHint,
} from '../db/repositories/inheritanceRepo';
import {
  setActiveTrainingPhaseKind,
  getActiveTrainingPhase,
} from '../db/repositories/cycleRepo';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';
import {
  evaluateProgressionHint,
  formatLastPerformance,
  isSessionCompletedAsPlanned,
  type SetPerformanceInfo,
} from '../domain/plan';
import type {
  ExerciseInheritanceContext,
  TrackingType,
  TrainingPhaseKind,
} from '../types/domain';

/* -------------------------------------------------------------------------------------------------
 * 测试夹具：直接写 workout_sessions / session_exercises / workout_sets
 * ----------------------------------------------------------------------------------------------- */

interface SeedSetInput {
  /** 记录方式：weight_reps / assist_reps / duration */
  isAssist?: boolean;
  isDuration?: boolean;
  weightKg?: number | null;
  assistWeightKg?: number | null;
  reps?: number | null;
  durationSeconds?: number | null;
  repsLeft?: number | null;
  repsRight?: number | null;
  targetReps?: number | null;
  setType?: 'normal' | 'warmup';
  isCompleted?: boolean;
  deleted?: boolean;
  completedAt?: string;
}

let idCounter = 0;

/** 测试内生成确定性的唯一 id（不依赖 expo-crypto） */
function fixtureId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${String(idCounter).padStart(6, '0')}`;
}

interface SeedSessionInput {
  exerciseId: string;
  /** 查询/继承语义下的训练周类型（null = 未指定，按 plain 处理） */
  weekTypeId: string | null;
  startedAt: string;
  endedAt?: string | null;
  status?: 'active' | 'done';
  targetSets?: number | null;
  targetReps?: number | null;
  sets: SeedSetInput[];
}

/**
 * 写入一场已完成（或进行中）的训练日志：session + 1 条 session_exercise + N 条 workout_sets。
 * 返回 sessionId / sessionExerciseId。
 */
async function seedSession(
  db: SeededTestDb,
  input: SeedSessionInput
): Promise<{ sessionId: string; sessionExerciseId: string }> {
  const sessionId = fixtureId('s');
  const sessionExerciseId = fixtureId('se');
  const startedAt = input.startedAt;
  const endedAt = input.endedAt ?? input.startedAt;
  const status = input.status ?? 'done';
  const targetSets = input.targetSets ?? null;
  const targetReps = input.targetReps ?? null;

  await db.runAsync(
    `INSERT INTO workout_sessions (
       id, plan_id, week_type_id, phase_id, title, status, local_date,
       started_at, ended_at, note, created_at, updated_at, deleted_at, server_seq
     ) VALUES (?, NULL, ?, NULL, NULL, ?, ?, ?, ?, NULL, ?, ?, NULL, 0)`,
    [sessionId, input.weekTypeId, status, startedAt.slice(0, 10), startedAt, endedAt, startedAt, startedAt]
  );
  await db.runAsync(
    `INSERT INTO session_exercises (
       id, session_id, exercise_id, position, target_sets, target_reps, rest_seconds,
       created_at, updated_at, deleted_at, server_seq
     ) VALUES (?, ?, ?, 1, ?, ?, 120, ?, ?, NULL, 0)`,
    [sessionExerciseId, sessionId, input.exerciseId, targetSets, targetReps, startedAt, startedAt]
  );

  for (let index = 0; index < input.sets.length; index += 1) {
    const set = input.sets[index];
    const setId = fixtureId('st');
    const setType = set.setType ?? 'normal';
    const isCompleted = set.isCompleted ?? true;
    const completedAt = isCompleted ? set.completedAt ?? endedAt : null;
    const deletedAt = set.deleted ? endedAt : null;
    const timestamp = endedAt;
    const isAssist = set.isAssist === true;
    const isDuration = set.isDuration === true;
    await db.runAsync(
      `INSERT INTO workout_sets (
         id, session_id, session_exercise_id, exercise_id, set_index, set_type,
         target_reps, weight_kg, reps, duration_seconds, assist_weight_kg,
         reps_left, reps_right, is_completed, completed_at,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        setId,
        sessionId,
        sessionExerciseId,
        input.exerciseId,
        index + 1,
        setType,
        set.targetReps ?? null,
        isAssist || isDuration ? null : set.weightKg ?? null,
        isDuration ? null : set.reps ?? null,
        isDuration ? set.durationSeconds ?? null : null,
        isAssist ? set.assistWeightKg ?? null : null,
        set.repsLeft ?? null,
        set.repsRight ?? null,
        isCompleted ? 1 : 0,
        completedAt,
        timestamp,
        timestamp,
        deletedAt,
      ]
    );
  }

  return { sessionId, sessionExerciseId };
}

function exerciseWithId(exerciseId: string, trackingType: TrackingType, isUnilateral = false) {
  return { id: exerciseId, trackingType, isUnilateral };
}

/* -------------------------------------------------------------------------------------------------
 * DoD #4：重量继承（≥ 4 条，含热身组排除、无记录返回空 + 其他周类型提示）
 * ----------------------------------------------------------------------------------------------- */

describe('M2 DoD #4：同 (动作, 周类型) + 同目标次数重量继承', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  it('给定历史返回最近一次同次数正式组重量（按 completed_at 倒序取最近一次）', async () => {
    // 更早的一场力量周 5 次@80kg
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-01T10:00:00.000Z',
      endedAt: '2026-06-01T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: Array.from({ length: 5 }, () => ({ weightKg: 80, reps: 5, targetReps: 5, completedAt: '2026-06-01T10:10:00.000Z' })),
    });
    // 最近一场力量周 5 次@90kg（各组 completed_at 更晚）
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: Array.from({ length: 5 }, () => ({ weightKg: 90, reps: 5, targetReps: 5, completedAt: '2026-06-08T10:10:00.000Z' })),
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
    expect(inherited).toEqual({ weightKg: 90, assistWeightKg: null });

    // 同动作同周类型但目标次数不同：没有 12 次的历史正式组，返回空
    const differentReps = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 12,
      },
      db
    );
    expect(differentReps).toEqual({ weightKg: null, assistWeightKg: null });

    // 同动作同次数但不同训练周类型：不跨周类型继承
    const differentWeekType = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.endurance,
        targetReps: 5,
      },
      db
    );
    expect(differentWeekType).toEqual({ weightKg: null, assistWeightKg: null });
  });

  it('热身组（含更晚完成的热身组）、未完成组、软删除组都被排除，只取正式组重量', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: [
        // 热身组：重量 60，完成时间最晚，绝不能被继承
        { setType: 'warmup', weightKg: 60, reps: 5, targetReps: 5, completedAt: '2026-06-08T10:25:00.000Z' },
        // 正式组 90kg
        { weightKg: 90, reps: 5, targetReps: 5, completedAt: '2026-06-08T10:10:00.000Z' },
        // 未完成正式组：不应被采用
        { weightKg: 100, reps: 5, targetReps: 5, isCompleted: false },
        // 软删除正式组：不应被采用
        { weightKg: 110, reps: 5, targetReps: 5, deleted: true, completedAt: '2026-06-08T10:20:00.000Z' },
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
    expect(inherited.weightKg).toBe(90);

    // 只有热身组的历史：继承为空
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.overheadPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-09T10:00:00.000Z',
      endedAt: '2026-06-09T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: [{ setType: 'warmup', weightKg: 40, reps: 5, targetReps: 5 }],
    });
    const warmupOnly = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.overheadPress,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 5,
      },
      db
    );
    expect(warmupOnly).toEqual({ weightKg: null, assistWeightKg: null });
  });

  it('无同周类型记录时返回空并带其他周类型最近记录灰字提示（含次数 / 重量文案）', async () => {
    // 只有力量周 5×80kg 的历史
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.barbellSquat,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: Array.from({ length: 5 }, () => ({ weightKg: 80, reps: 5, targetReps: 5, completedAt: '2026-06-08T10:10:00.000Z' })),
    });

    const exercise = exerciseWithId(SEED_EXERCISE_IDS.barbellSquat, 'weight_reps');
    const context = await getExerciseSessionContext(
      { exercise, weekTypeId: WEEK_TYPE_IDS.endurance, targetReps: 12 },
      db
    );
    // 耐力周没有同次数记录：继承为空
    expect(context.inheritedWeightKg).toBeNull();
    expect(context.inheritedAssistWeightKg).toBeNull();
    // 其他周类型（力量周）的灰字提示
    expect(context.otherWeekTypeHint).toBe('其他周类型最近：力量周 5次 @ 80kg');

    // 同周类型有记录时不再给其他周类型提示
    const sameWeekContext = await getExerciseSessionContext(
      { exercise, weekTypeId: WEEK_TYPE_IDS.strength, targetReps: 5 },
      db
    );
    expect(sameWeekContext.inheritedWeightKg).toBe(80);
    expect(sameWeekContext.otherWeekTypeHint).toBeNull();

    // 直接调用 queryOtherWeekTypeHint 也返回同一文案；无任何历史时为空
    expect(
      await queryOtherWeekTypeHint(
        { exercise, weekTypeId: WEEK_TYPE_IDS.endurance },
        db
      )
    ).toBe('其他周类型最近：力量周 5次 @ 80kg');
    const noHistoryExercise = exerciseWithId(SEED_EXERCISE_IDS.barbellCurl, 'weight_reps');
    expect(
      await queryOtherWeekTypeHint(
        { exercise: noHistoryExercise, weekTypeId: WEEK_TYPE_IDS.endurance },
        db
      )
    ).toBeNull();
  });

  it('助力 × 次数继承 assist_weight_kg，单侧动作按左右侧次数匹配，计时动作不给负重', async () => {
    // 助力引体向上（assist_reps）：力量周 5 次、助力 10kg
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 3,
      targetReps: 5,
      sets: Array.from({ length: 3 }, () => ({ isAssist: true, assistWeightKg: 10, reps: 5, targetReps: 5 })),
    });
    const assist = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
        isUnilateral: false,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 5,
      },
      db
    );
    expect(assist).toEqual({ weightKg: null, assistWeightKg: 10 });

    // 单侧动作（保加利亚分腿蹲）：力量周 8 次，左右侧均 8 次，重量 20kg
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.bulgarianSplitSquat,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-10T10:00:00.000Z',
      endedAt: '2026-06-10T10:30:00.000Z',
      targetSets: 3,
      targetReps: 8,
      sets: Array.from({ length: 3 }, () => ({
        weightKg: 20,
        reps: 8,
        repsLeft: 8,
        repsRight: 8,
        targetReps: 8,
      })),
    });
    const unilateral = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.bulgarianSplitSquat,
        isUnilateral: true,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 8,
      },
      db
    );
    expect(unilateral).toEqual({ weightKg: 20, assistWeightKg: null });
    // 目标次数 10 不匹配左右侧的 8
    const unilateralMismatch = await queryInheritedWeight(
      {
        exerciseId: SEED_EXERCISE_IDS.bulgarianSplitSquat,
        isUnilateral: true,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 10,
      },
      db
    );
    expect(unilateralMismatch).toEqual({ weightKg: null, assistWeightKg: null });

    // 计时动作（平板支撑）：上下文按 3×45s 汇总上次实际执行，不出现负重
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.plank,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-11T10:00:00.000Z',
      endedAt: '2026-06-11T10:30:00.000Z',
      targetSets: 3,
      targetReps: 45,
      sets: Array.from({ length: 3 }, () => ({
        isDuration: true,
        durationSeconds: 45,
        targetReps: 45,
      })),
    });
    const plankExercise = await getExerciseById(SEED_EXERCISE_IDS.plank, db);
    expect(plankExercise?.trackingType).toBe('duration');
    const plankContext = await getExerciseSessionContext(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.plank, 'duration'),
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 45,
      },
      db
    );
    expect(plankContext.lastPerformanceText).toBe('上次：3×45s');
    expect(plankContext.lastWorkingWeightKg).toBeNull();
    expect(plankContext.completedAsPlanned).toBe(true);
  });

  it('开练继承上下文：上次实际执行文案 + 上次/再上次负重 + excludeSessionId 排除当前日志', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-01T10:00:00.000Z',
      endedAt: '2026-06-01T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: Array.from({ length: 5 }, () => ({ weightKg: 85, reps: 5, targetReps: 5, completedAt: '2026-06-01T10:10:00.000Z' })),
    });
    const latest = await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: Array.from({ length: 5 }, () => ({ weightKg: 90, reps: 5, targetReps: 5, completedAt: '2026-06-08T10:10:00.000Z' })),
    });

    const exercise = exerciseWithId(SEED_EXERCISE_IDS.benchPress, 'weight_reps');
    const context = await getExerciseSessionContext(
      { exercise, weekTypeId: WEEK_TYPE_IDS.strength, targetReps: 5 },
      db
    );
    expect(context.inheritedWeightKg).toBe(90);
    expect(context.lastPerformanceText).toBe('上次：5×5 @ 90kg');
    expect(context.completedAsPlanned).toBe(true);
    expect(context.lastWorkingWeightKg).toBe(90);
    expect(context.previousSessionWeightKg).toBe(85);

    // 排除最近一场：退回更早一场的继承重量
    const excluded = await getExerciseSessionContext(
      {
        exercise,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 5,
        excludeSessionId: latest.sessionId,
      },
      db
    );
    expect(excluded.inheritedWeightKg).toBe(85);
    expect(excluded.lastPerformanceText).toBe('上次：5×5 @ 85kg');
    expect(excluded.lastWorkingWeightKg).toBe(85);
    expect(excluded.previousSessionWeightKg).toBeNull();

    // 无任何历史：全空
    const empty = await getExerciseSessionContext(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.barbellRow, 'weight_reps'),
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 5,
      },
      db
    );
    expect(empty.inheritedWeightKg).toBeNull();
    expect(empty.otherWeekTypeHint).toBeNull();
    expect(empty.lastPerformanceText).toBeNull();
    expect(empty.completedAsPlanned).toBe(false);
    expect(empty.lastWorkingWeightKg).toBeNull();
    expect(empty.previousSessionWeightKg).toBeNull();
  });
});

/* -------------------------------------------------------------------------------------------------
 * DoD #5：渐进提示（上次全部按计划完成才出现；任一组偏离则不出现）
 * ----------------------------------------------------------------------------------------------- */

/** 读取最近一场训练日志的动作实际组，按仓储层的 context 判定是否按计划完成 */
async function contextFor(
  db: SeededTestDb,
  exerciseId: string,
  weekTypeId: string,
  targetReps: number,
  trackingType: 'weight_reps' | 'assist_reps' | 'duration' = 'weight_reps',
  isUnilateral = false
): Promise<ExerciseInheritanceContext> {
  return getExerciseSessionContext(
    { exercise: exerciseWithId(exerciseId, trackingType, isUnilateral), weekTypeId, targetReps },
    db
  );
}

describe('M2 DoD #5：渐进提示只在「上次全部正式组按计划次数完成」时出现', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  it('全部正式组按计划完成 → completedAsPlanned=true；增肌期给「可尝试加重」', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: Array.from({ length: 5 }, () => ({ weightKg: 90, reps: 5, targetReps: 5 })),
    });
    const context = await contextFor(db, SEED_EXERCISE_IDS.benchPress, WEEK_TYPE_IDS.strength, 5);
    expect(context.completedAsPlanned).toBe(true);
    expect(
      evaluateProgressionHint({
        completedAsPlanned: context.completedAsPlanned,
        phaseKind: 'bodybuilding',
        lastWorkingWeightKg: context.lastWorkingWeightKg,
        previousSessionWeightKg: context.previousSessionWeightKg,
      })
    ).toBe('可尝试加重');
  });

  it('任一正式组次数低于目标 → completedAsPlanned=false，提示不出现（null）', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: [
        { weightKg: 90, reps: 5, targetReps: 5 },
        { weightKg: 90, reps: 5, targetReps: 5 },
        { weightKg: 90, reps: 5, targetReps: 5 },
        { weightKg: 90, reps: 5, targetReps: 5 },
        // 最后一组只做了 3 次 < 目标 5 次
        { weightKg: 90, reps: 3, targetReps: 5 },
      ],
    });
    const context = await contextFor(db, SEED_EXERCISE_IDS.benchPress, WEEK_TYPE_IDS.strength, 5);
    expect(context.completedAsPlanned).toBe(false);
    expect(
      evaluateProgressionHint({
        completedAsPlanned: context.completedAsPlanned,
        phaseKind: 'bodybuilding',
        lastWorkingWeightKg: context.lastWorkingWeightKg,
        previousSessionWeightKg: context.previousSessionWeightKg,
      })
    ).toBeNull();
    // 直接走纯函数也得到同样结论
    expect(
      isSessionCompletedAsPlanned({
        targetSets: 5,
        targetReps: 5,
        trackingType: 'weight_reps',
        isUnilateral: false,
        normalSets: [
          ...Array.from({ length: 4 }, () => ({
            setType: 'normal' as const,
            isCompleted: true,
            deletedAt: null,
            reps: 5,
            repsLeft: null,
            repsRight: null,
            durationSeconds: null,
          })),
          {
            setType: 'normal' as const,
            isCompleted: true,
            deletedAt: null,
            reps: 3,
            repsLeft: null,
            repsRight: null,
            durationSeconds: null,
          },
        ],
      })
    ).toBe(false);
  });

  it('正式组数量与目标组数不一致（少完成一组 / 多做了未计入的组）→ 提示不出现', async () => {
    // 少一组：目标 5 组只完成 4 组
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: Array.from({ length: 4 }, () => ({ weightKg: 90, reps: 5, targetReps: 5 })),
    });
    const fewerSets = await contextFor(db, SEED_EXERCISE_IDS.benchPress, WEEK_TYPE_IDS.strength, 5);
    expect(fewerSets.completedAsPlanned).toBe(false);
    expect(
      evaluateProgressionHint({
        completedAsPlanned: fewerSets.completedAsPlanned,
        phaseKind: 'bodybuilding',
      })
    ).toBeNull();

    // 第 5 组未完成（打勾缺失）：不算按计划完成
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.barbellSquat,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-09T10:00:00.000Z',
      endedAt: '2026-06-09T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: [
        ...Array.from({ length: 4 }, () => ({ weightKg: 100, reps: 5, targetReps: 5 })),
        { weightKg: 100, reps: 5, targetReps: 5, isCompleted: false },
      ],
    });
    const incomplete = await contextFor(db, SEED_EXERCISE_IDS.barbellSquat, WEEK_TYPE_IDS.strength, 5);
    expect(incomplete.completedAsPlanned).toBe(false);
    expect(
      evaluateProgressionHint({ completedAsPlanned: incomplete.completedAsPlanned, phaseKind: 'bodybuilding' })
    ).toBeNull();
  });

  it('热身组不计入正式组数量：4 正式组 + 1 热身组、目标 5 组时不算按计划完成', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: [
        { setType: 'warmup', weightKg: 60, reps: 5, targetReps: 5 },
        ...Array.from({ length: 4 }, () => ({ weightKg: 90, reps: 5, targetReps: 5 })),
      ],
    });
    const context = await contextFor(db, SEED_EXERCISE_IDS.benchPress, WEEK_TYPE_IDS.strength, 5);
    expect(context.completedAsPlanned).toBe(false);
    expect(
      evaluateProgressionHint({ completedAsPlanned: context.completedAsPlanned, phaseKind: 'bodybuilding' })
    ).toBeNull();
  });

  it('正式组全部达标但存在软删除的正式组 / 目标组次为空 → 不判按计划完成', async () => {
    // 有 5 组达标，但其中 1 组被软删除 → 只剩 4 组，不算按计划完成
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: [
        ...Array.from({ length: 4 }, () => ({ weightKg: 90, reps: 5, targetReps: 5 })),
        { weightKg: 90, reps: 5, targetReps: 5, deleted: true },
      ],
    });
    const softDeleted = await contextFor(db, SEED_EXERCISE_IDS.benchPress, WEEK_TYPE_IDS.strength, 5);
    expect(softDeleted.completedAsPlanned).toBe(false);
    expect(
      evaluateProgressionHint({ completedAsPlanned: softDeleted.completedAsPlanned, phaseKind: 'bodybuilding' })
    ).toBeNull();

    // 目标组次为空（空白开练场景）→ 直接判否
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.dumbbellPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-09T10:00:00.000Z',
      endedAt: '2026-06-09T10:30:00.000Z',
      targetSets: null,
      targetReps: null,
      sets: Array.from({ length: 3 }, () => ({ weightKg: 30, reps: 10, targetReps: null })),
    });
    const noTarget = await contextFor(db, SEED_EXERCISE_IDS.dumbbellPress, WEEK_TYPE_IDS.strength, 10);
    expect(noTarget.completedAsPlanned).toBe(false);
    expect(
      evaluateProgressionHint({ completedAsPlanned: noTarget.completedAsPlanned, phaseKind: 'bodybuilding' })
    ).toBeNull();
  });

  it('计时动作的「上次」文案与收集上下文带 trackingType（3×45s）', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.plank,
      weekTypeId: WEEK_TYPE_IDS.endurance,
      startedAt: '2026-06-12T10:00:00.000Z',
      endedAt: '2026-06-12T10:30:00.000Z',
      targetSets: 3,
      targetReps: 60,
      sets: Array.from({ length: 3 }, () => ({ isDuration: true, durationSeconds: 60, targetReps: 60 })),
    });
    const context = await contextFor(db, SEED_EXERCISE_IDS.plank, WEEK_TYPE_IDS.endurance, 60, 'duration');
    expect(context.trackingType).toBe('duration');
    expect(context.lastPerformanceText).toBe('上次：3×60s');
    expect(context.completedAsPlanned).toBe(true);
  });

  it('单侧动作与计时动作按每侧次数 / 时长判定按计划完成', async () => {
    // 单侧动作（保加利亚分腿蹲）：左右侧各 8 次达标 → 按计划完成；任一侧不足 → 不完成
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.bulgarianSplitSquat,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 3,
      targetReps: 8,
      sets: Array.from({ length: 3 }, () => ({
        weightKg: 20,
        reps: 8,
        repsLeft: 8,
        repsRight: 8,
        targetReps: 8,
      })),
    });
    const unilateralOk = await getExerciseSessionContext(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.bulgarianSplitSquat, 'weight_reps', true),
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 8,
      },
      db
    );
    expect(unilateralOk.completedAsPlanned).toBe(true);

    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.oneArmDumbbellRow,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-09T10:00:00.000Z',
      endedAt: '2026-06-09T10:30:00.000Z',
      targetSets: 1,
      targetReps: 8,
      sets: [{ weightKg: 25, reps: 8, repsLeft: 8, repsRight: 6, targetReps: 8 }],
    });
    const unilateralOff = await getExerciseSessionContext(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.oneArmDumbbellRow, 'weight_reps', true),
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 8,
      },
      db
    );
    expect(unilateralOff.completedAsPlanned).toBe(false);

    // 计时动作（平板支撑）：3 组均 45 秒 → 完成；有一组 30 秒 → 未完成
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.plank,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-10T10:00:00.000Z',
      endedAt: '2026-06-10T10:30:00.000Z',
      targetSets: 3,
      targetReps: 45,
      sets: Array.from({ length: 3 }, () => ({ isDuration: true, durationSeconds: 45, targetReps: 45 })),
    });
    const durationOk = await contextFor(db, SEED_EXERCISE_IDS.plank, WEEK_TYPE_IDS.strength, 45, 'duration');
    expect(durationOk.completedAsPlanned).toBe(true);
    // 计时动作在增肌期提示「可尝试延长时间」（不再误报「可尝试加重」）
    expect(
      evaluateProgressionHint({
        completedAsPlanned: durationOk.completedAsPlanned,
        phaseKind: 'bodybuilding',
        trackingType: 'duration',
      })
    ).toBe('可尝试延长时间');

    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.plank,
      weekTypeId: WEEK_TYPE_IDS.endurance,
      startedAt: '2026-06-11T10:00:00.000Z',
      endedAt: '2026-06-11T10:30:00.000Z',
      targetSets: 3,
      targetReps: 60,
      sets: [
        { isDuration: true, durationSeconds: 60, targetReps: 60 },
        { isDuration: true, durationSeconds: 30, targetReps: 60 },
        { isDuration: true, durationSeconds: 60, targetReps: 60 },
      ],
    });
    const durationOff = await contextFor(db, SEED_EXERCISE_IDS.plank, WEEK_TYPE_IDS.endurance, 60, 'duration');
    expect(durationOff.completedAsPlanned).toBe(false);
    expect(
      evaluateProgressionHint({
        completedAsPlanned: durationOff.completedAsPlanned,
        phaseKind: 'bodybuilding',
        trackingType: 'duration',
      })
    ).toBeNull();
  });
});

/* -------------------------------------------------------------------------------------------------
 * DoD #6：训练阶段切换后同一历史对应提示文案随之变化（三态 + 减脂掉重量）
 * ----------------------------------------------------------------------------------------------- */

describe('M2 DoD #6：训练阶段三态（增肌 / 减脂 / 未设置）+ 减脂掉重量', () => {
  let db: SeededTestDb;
  /** 固定同一份历史：再上次(06-01) 85kg、上次(06-08) 90kg、当前 90kg 或 85kg */
  let contextAllPlanned: ExerciseInheritanceContext;

  beforeEach(async () => {
    db = await createSeededTestDb();
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-01T10:00:00.000Z',
      endedAt: '2026-06-01T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: Array.from({ length: 5 }, () => ({ weightKg: 85, reps: 5, targetReps: 5 })),
    });
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      sets: Array.from({ length: 5 }, () => ({ weightKg: 90, reps: 5, targetReps: 5 })),
    });
    contextAllPlanned = await contextFor(db, SEED_EXERCISE_IDS.benchPress, WEEK_TYPE_IDS.strength, 5);
    expect(contextAllPlanned.completedAsPlanned).toBe(true);
    expect(contextAllPlanned.lastWorkingWeightKg).toBe(90);
    expect(contextAllPlanned.previousSessionWeightKg).toBe(85);
  });

  afterEach(() => {
    db.close();
  });

  /** 读取当前激活训练阶段的 kind（通过仓储层查询 app_settings.active_phase_id） */
  async function activeKind(): Promise<TrainingPhaseKind | null> {
    const phase = await getActiveTrainingPhase(db);
    return phase?.kind ?? null;
  }

  it('增肌期：同一历史 → 可尝试加重', async () => {
    const phase = await setActiveTrainingPhaseKind('bodybuilding', db);
    expect(phase?.kind).toBe('bodybuilding');
    expect(await activeKind()).toBe('bodybuilding');

    const hint = evaluateProgressionHint({
      completedAsPlanned: contextAllPlanned.completedAsPlanned,
      phaseKind: 'bodybuilding',
      lastWorkingWeightKg: contextAllPlanned.lastWorkingWeightKg,
      previousSessionWeightKg: contextAllPlanned.previousSessionWeightKg,
      currentWorkingWeightKg: contextAllPlanned.lastWorkingWeightKg,
    });
    expect(hint).toBe('可尝试加重');
  });

  it('减脂期：同一历史未掉重量 → 保持住了；当前负重低于上次 → 掉重量', async () => {
    const phase = await setActiveTrainingPhaseKind('cutting', db);
    expect(phase?.kind).toBe('cutting');
    expect(await activeKind()).toBe('cutting');

    const kept = evaluateProgressionHint({
      completedAsPlanned: contextAllPlanned.completedAsPlanned,
      phaseKind: 'cutting',
      lastWorkingWeightKg: contextAllPlanned.lastWorkingWeightKg,
      previousSessionWeightKg: contextAllPlanned.previousSessionWeightKg,
      currentWorkingWeightKg: contextAllPlanned.lastWorkingWeightKg,
    });
    expect(kept).toBe('保持住了');

    // 当前负重（85kg）低于上次（90kg）→ 掉重量
    const dropped = evaluateProgressionHint({
      completedAsPlanned: contextAllPlanned.completedAsPlanned,
      phaseKind: 'cutting',
      lastWorkingWeightKg: contextAllPlanned.lastWorkingWeightKg,
      previousSessionWeightKg: contextAllPlanned.previousSessionWeightKg,
      currentWorkingWeightKg: 85,
    });
    expect(dropped).toBe('掉重量');
  });

  it('未设置训练阶段：同一历史 → 上次全部完成；清空阶段后 active_phase_id 被移除', async () => {
    expect(await activeKind()).toBeNull();
    const hint = evaluateProgressionHint({
      completedAsPlanned: contextAllPlanned.completedAsPlanned,
      phaseKind: null,
      lastWorkingWeightKg: contextAllPlanned.lastWorkingWeightKg,
      previousSessionWeightKg: contextAllPlanned.previousSessionWeightKg,
      currentWorkingWeightKg: contextAllPlanned.lastWorkingWeightKg,
    });
    expect(hint).toBe('上次全部完成');

    // 先切到增肌期再清空 → active_phase_id 被移除，提示回到「上次全部完成」
    await setActiveTrainingPhaseKind('bodybuilding', db);
    expect(await activeKind()).toBe('bodybuilding');
    await setActiveTrainingPhaseKind(null, db);
    expect(await activeKind()).toBeNull();
    const row = await db.getFirstAsync<{ value: string }>(
      `SELECT value FROM app_settings WHERE key = 'active_phase_id'`
    );
    expect(row).toBeNull();
  });

  it('同一份历史切换三种训练阶段：提示文案依次为 可尝试加重 → 保持住了（掉重量）→ 上次全部完成', async () => {
    const hintFor = (phaseKind: TrainingPhaseKind | null, currentWorkingWeightKg?: number | null) =>
      evaluateProgressionHint({
        completedAsPlanned: contextAllPlanned.completedAsPlanned,
        phaseKind,
        lastWorkingWeightKg: contextAllPlanned.lastWorkingWeightKg,
        previousSessionWeightKg: contextAllPlanned.previousSessionWeightKg,
        currentWorkingWeightKg,
      });

    const bodybuilding = await setActiveTrainingPhaseKind('bodybuilding', db);
    expect(hintFor(bodybuilding?.kind ?? null, contextAllPlanned.lastWorkingWeightKg)).toBe('可尝试加重');

    const cutting = await setActiveTrainingPhaseKind('cutting', db);
    expect(hintFor(cutting?.kind ?? null, contextAllPlanned.lastWorkingWeightKg)).toBe('保持住了');
    expect(hintFor(cutting?.kind ?? null, 85)).toBe('掉重量');

    await setActiveTrainingPhaseKind(null, db);
    expect(hintFor(await activeKind(), contextAllPlanned.lastWorkingWeightKg)).toBe('上次全部完成');

    // 上次未按计划完成时，任何训练阶段都不出提示
    expect(
      evaluateProgressionHint({
        completedAsPlanned: false,
        phaseKind: 'bodybuilding',
        lastWorkingWeightKg: 90,
        previousSessionWeightKg: 85,
        currentWorkingWeightKg: 85,
      })
    ).toBeNull();
  });

  it('同 kind 的训练阶段重复切换复用已有记录，不重复创建 training_phases', async () => {
    const first = await setActiveTrainingPhaseKind('bodybuilding', db);
    const second = await setActiveTrainingPhaseKind('bodybuilding', db);
    expect(second?.id).toBe(first?.id);
    const count = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM training_phases WHERE kind = 'bodybuilding' AND deleted_at IS NULL`
    );
    expect(count?.count).toBe(1);
    // 启动训练时 session.phase_id 会记录当前激活的训练阶段 id
    const cutting = await setActiveTrainingPhaseKind('cutting', db);
    expect(cutting?.id).not.toBe(first?.id);
    const phaseRow = await db.getFirstAsync<{ value: string }>(
      `SELECT value FROM app_settings WHERE key = 'active_phase_id'`
    );
    expect(phaseRow?.value).toBe(cutting?.id);
  });
});

/* -------------------------------------------------------------------------------------------------
 * M2 审查修复回归：助力 × 次数 / 计时 的渐进提示语义按记录方式区分
 * ----------------------------------------------------------------------------------------------- */

describe('M2 回归：助力 × 次数三态渐进提示（可尝试减助力 / 助力增加 / 保持住了 / 上次全部完成）', () => {
  let db: SeededTestDb;
  let assistContext: ExerciseInheritanceContext;

  beforeEach(async () => {
    db = await createSeededTestDb();
    // 再上次（06-01）助力 10kg，上次（06-08）助力 15kg，目标 3×6
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-01T10:00:00.000Z',
      endedAt: '2026-06-01T10:30:00.000Z',
      targetSets: 3,
      targetReps: 6,
      sets: Array.from({ length: 3 }, () => ({ isAssist: true, assistWeightKg: 10, reps: 6, targetReps: 6 })),
    });
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 3,
      targetReps: 6,
      sets: Array.from({ length: 3 }, () => ({ isAssist: true, assistWeightKg: 15, reps: 6, targetReps: 6 })),
    });
    assistContext = await contextFor(
      db,
      SEED_EXERCISE_IDS.assistedPullUp,
      WEEK_TYPE_IDS.strength,
      6,
      'assist_reps'
    );
  });

  afterEach(() => {
    db.close();
  });

  it('汇总上下文带 trackingType，近两次重量取 assist_weight_kg（10 → 15）', () => {
    expect(assistContext.trackingType).toBe('assist_reps');
    expect(assistContext.completedAsPlanned).toBe(true);
    expect(assistContext.lastPerformanceText).toBe('上次：3×6 @ 助力15kg');
    expect(assistContext.lastWorkingWeightKg).toBe(15);
    expect(assistContext.previousSessionWeightKg).toBe(10);
  });

  it('增肌期 → 可尝试减助力；未设置 → 上次全部完成；上次未按计划完成 → null', () => {
    expect(
      evaluateProgressionHint({
        completedAsPlanned: assistContext.completedAsPlanned,
        phaseKind: 'bodybuilding',
        trackingType: 'assist_reps',
        lastWorkingWeightKg: assistContext.lastWorkingWeightKg,
        previousSessionWeightKg: assistContext.previousSessionWeightKg,
        currentWorkingWeightKg: 15,
      })
    ).toBe('可尝试减助力');
    expect(
      evaluateProgressionHint({
        completedAsPlanned: assistContext.completedAsPlanned,
        phaseKind: null,
        trackingType: 'assist_reps',
        lastWorkingWeightKg: assistContext.lastWorkingWeightKg,
        previousSessionWeightKg: assistContext.previousSessionWeightKg,
      })
    ).toBe('上次全部完成');
    expect(
      evaluateProgressionHint({
        completedAsPlanned: false,
        phaseKind: 'bodybuilding',
        trackingType: 'assist_reps',
        lastWorkingWeightKg: 15,
        previousSessionWeightKg: 10,
      })
    ).toBeNull();
  });

  it('减脂期：本次助力大于上次 → 助力增加；上次助力大于再上次 → 助力增加；否则保持住了', () => {
    const cuttingHint = (currentWorkingWeightKg?: number | null) =>
      evaluateProgressionHint({
        completedAsPlanned: assistContext.completedAsPlanned,
        phaseKind: 'cutting',
        trackingType: 'assist_reps',
        lastWorkingWeightKg: assistContext.lastWorkingWeightKg,
        previousSessionWeightKg: assistContext.previousSessionWeightKg,
        currentWorkingWeightKg,
      });
    // 本次 20kg > 上次 15kg：助力变大（掉力量）
    expect(cuttingHint(20)).toBe('助力增加');
    // 本次 15kg = 上次 15kg，但上次 15kg > 再上次 10kg：助力变大
    expect(cuttingHint(15)).toBe('助力增加');
    // 本次 10kg < 上次 15kg 且上次 > 再上次 时仍提示助力增加（历史已掉力）
    expect(cuttingHint(10)).toBe('助力增加');
    // 助力未变大：上次 10kg 且再上次 12kg → 保持住了
    expect(
      evaluateProgressionHint({
        completedAsPlanned: true,
        phaseKind: 'cutting',
        trackingType: 'assist_reps',
        lastWorkingWeightKg: 10,
        previousSessionWeightKg: 12,
        currentWorkingWeightKg: 10,
      })
    ).toBe('保持住了');
  });
});

describe('M2 回归：计时动作三态渐进提示（可尝试延长时间 / 保持住了 / 上次全部完成）', () => {
  let db: SeededTestDb;
  let durationContext: ExerciseInheritanceContext;

  beforeEach(async () => {
    db = await createSeededTestDb();
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.plank,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 3,
      targetReps: 45,
      sets: Array.from({ length: 3 }, () => ({ isDuration: true, durationSeconds: 45, targetReps: 45 })),
    });
    durationContext = await contextFor(db, SEED_EXERCISE_IDS.plank, WEEK_TYPE_IDS.strength, 45, 'duration');
  });

  afterEach(() => {
    db.close();
  });

  it('增肌期 → 可尝试延长时间；减脂期 → 保持住了；未设置 → 上次全部完成；未按计划完成 → null', () => {
    expect(durationContext.trackingType).toBe('duration');
    expect(durationContext.completedAsPlanned).toBe(true);
    const hintFor = (phaseKind: TrainingPhaseKind | null) =>
      evaluateProgressionHint({
        completedAsPlanned: durationContext.completedAsPlanned,
        phaseKind,
        trackingType: 'duration',
        lastWorkingWeightKg: durationContext.lastWorkingWeightKg,
        previousSessionWeightKg: durationContext.previousSessionWeightKg,
      });
    expect(hintFor('bodybuilding')).toBe('可尝试延长时间');
    expect(hintFor('cutting')).toBe('保持住了');
    expect(hintFor(null)).toBe('上次全部完成');
    expect(hintFor('custom')).toBe('上次全部完成');
    expect(
      evaluateProgressionHint({
        completedAsPlanned: false,
        phaseKind: 'bodybuilding',
        trackingType: 'duration',
      })
    ).toBeNull();
  });
});

/* -------------------------------------------------------------------------------------------------
 * M2 审查修复回归：formatLastPerformance 单侧「(每侧)」标注与缺重量不显示 @ 0kg
 * ----------------------------------------------------------------------------------------------- */

describe('M2 回归：formatLastPerformance 单侧标注与缺重量省略', () => {
  const perf = (
    input: Partial<SetPerformanceInfo> & { setType?: 'normal' | 'warmup' }
  ): SetPerformanceInfo => ({
    setType: input.setType ?? 'normal',
    isCompleted: input.isCompleted ?? true,
    deletedAt: input.deletedAt ?? null,
    weightKg: input.weightKg ?? null,
    reps: input.reps ?? null,
    durationSeconds: input.durationSeconds ?? null,
    assistWeightKg: input.assistWeightKg ?? null,
  });

  it('单侧动作在各组一致时标明每侧：上次：3×8(每侧) @ 20kg', () => {
    const sets = Array.from({ length: 3 }, () => perf({ weightKg: 20, reps: 8 }));
    expect(
      formatLastPerformance(sets, { trackingType: 'weight_reps', isUnilateral: true })
    ).toBe('上次：3×8(每侧) @ 20kg');
    // 双侧动作不标注
    expect(
      formatLastPerformance(sets, { trackingType: 'weight_reps', isUnilateral: false })
    ).toBe('上次：3×8 @ 20kg');
    // 未传 isUnilateral 时按双侧处理
    expect(formatLastPerformance(sets, { trackingType: 'weight_reps' })).toBe('上次：3×8 @ 20kg');
    // 助力单侧同样标注
    const assistSets = Array.from({ length: 2 }, () =>
      perf({ assistWeightKg: 10, reps: 6 })
    );
    expect(
      formatLastPerformance(assistSets, { trackingType: 'assist_reps', isUnilateral: true })
    ).toBe('上次：2×6(每侧) @ 助力10kg');
    // 不一致汇总保持原样式（不出现额外表述）
    expect(
      formatLastPerformance(
        [perf({ weightKg: 20, reps: 8 }), perf({ weightKg: 25, reps: 6 })],
        { trackingType: 'weight_reps', isUnilateral: true }
      )
    ).toBe('上次：2组（最高 25kg × 6）');
  });

  it('缺少重量时不显示 @ 0kg', () => {
    const noWeight = [perf({ weightKg: null, reps: 8 }), perf({ weightKg: null, reps: 8 })];
    expect(formatLastPerformance(noWeight, { trackingType: 'weight_reps' })).toBe('上次：2×8');
    expect(
      formatLastPerformance(noWeight, { trackingType: 'weight_reps', isUnilateral: true })
    ).toBe('上次：2×8(每侧)');
    // 次数不一致且无重量：给组数与最高次数
    expect(
      formatLastPerformance(
        [perf({ weightKg: null, reps: 8 }), perf({ weightKg: null, reps: 6 })],
        { trackingType: 'weight_reps' }
      )
    ).toBe('上次：2组（最高 8次）');
    // 助力 × 次数缺助力同样不显示 助力0kg
    expect(
      formatLastPerformance(
        [perf({ assistWeightKg: null, reps: 6 }), perf({ assistWeightKg: null, reps: 6 })],
        { trackingType: 'assist_reps' }
      )
    ).toBe('上次：2×6');
  });
});
