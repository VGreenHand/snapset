/**
 * Issue #8 回归：往日参考偏移修复。
 * - queryOtherWeekTypeHint：定位最近一场包含该动作的已完成训练日志后，在该场全部已完成正式组中
 *   选代表组（优先达标组，再按强度 / 最高次数择优），不再被尾组力竭拉低；
 * - formatLastPerformance：纯自重与无重量记录各组次数不一致时补出最高次数。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import { queryOtherWeekTypeHint } from '../db/repositories/inheritanceRepo';
import { formatLastPerformance, type SetPerformanceInfo } from '../domain/plan';
import type { TrackingType } from '../types/domain';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

interface SeedSetInput {
  weightKg?: number | null;
  assistWeightKg?: number | null;
  reps?: number | null;
  durationSeconds?: number | null;
  repsLeft?: number | null;
  repsRight?: number | null;
  targetReps?: number | null;
}

interface SeedSessionInput {
  exerciseId: string;
  weekTypeId: string | null;
  startedAt: string;
  endedAt?: string | null;
  targetSets?: number | null;
  targetReps?: number | null;
  sets: SeedSetInput[];
}

let idCounter = 0;

function fixtureId(prefix: string): string {
  idCounter += 1;
  return `issue8-${prefix}-${String(idCounter).padStart(6, '0')}`;
}

async function seedSession(
  db: SeededTestDb,
  input: SeedSessionInput
): Promise<{ sessionId: string }> {
  const sessionId = fixtureId('s');
  const sessionExerciseId = fixtureId('se');
  const startedAt = input.startedAt;
  const endedAt = input.endedAt ?? input.startedAt;
  const targetSets = input.targetSets ?? input.sets.length;
  const targetReps = input.targetReps ?? null;

  await db.runAsync(
    `INSERT INTO workout_sessions (
       id, plan_id, week_type_id, phase_id, title, status, local_date,
       started_at, ended_at, note, created_at, updated_at, deleted_at, server_seq
     ) VALUES (?, NULL, ?, NULL, NULL, 'done', ?, ?, ?, NULL, ?, ?, NULL, 0)`,
    [sessionId, input.weekTypeId, startedAt.slice(0, 10), startedAt, endedAt, startedAt, startedAt]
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
    const completedAt = new Date(Date.parse(endedAt) - (input.sets.length - index) * 60_000).toISOString();
    await db.runAsync(
      `INSERT INTO workout_sets (
         id, session_id, session_exercise_id, exercise_id, set_index, set_type,
         target_reps, weight_kg, reps, duration_seconds, assist_weight_kg,
         reps_left, reps_right, is_completed, completed_at,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, 'normal', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, NULL, 0)`,
      [
        fixtureId('st'),
        sessionId,
        sessionExerciseId,
        input.exerciseId,
        index + 1,
        set.targetReps ?? null,
        set.weightKg ?? null,
        set.reps ?? null,
        set.durationSeconds ?? null,
        set.assistWeightKg ?? null,
        set.repsLeft ?? null,
        set.repsRight ?? null,
        completedAt,
        completedAt,
        completedAt,
      ]
    );
  }

  return { sessionId };
}

function exerciseWithId(
  exerciseId: string,
  trackingType: TrackingType,
  isUnilateral = false
) {
  return { id: exerciseId, trackingType, isUnilateral };
}

describe('Issue #8：queryOtherWeekTypeHint 不被尾组力竭拉低', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  it('a) 3 组 12 次 @ 60kg + 第 4 组力竭 7 次（target 12）→ 返回 12 次 @ 60kg', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      targetReps: 12,
      sets: [
        { weightKg: 60, reps: 12 },
        { weightKg: 60, reps: 12 },
        { weightKg: 60, reps: 12 },
        { weightKg: 60, reps: 7 },
      ],
    });

    const hint = await queryOtherWeekTypeHint(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.benchPress, 'weight_reps'),
        weekTypeId: WEEK_TYPE_IDS.endurance,
      },
      db
    );
    expect(hint).toBe('其他周类型最近：力量周 12次 @ 60kg');
  });

  it('b) 全部组未达标（target 12，实际 10, 9, 7 @ 60kg）→ 返回 10 次 @ 60kg', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      targetReps: 12,
      sets: [
        { weightKg: 60, reps: 10 },
        { weightKg: 60, reps: 9 },
        { weightKg: 60, reps: 7 },
      ],
    });

    const hint = await queryOtherWeekTypeHint(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.benchPress, 'weight_reps'),
        weekTypeId: WEEK_TYPE_IDS.endurance,
      },
      db
    );
    expect(hint).toBe('其他周类型最近：力量周 10次 @ 60kg');
  });

  it('c) 同场达标组 12 次 @ 60kg 与更重未达标组 8 次 @ 65kg → 优先达标组 12 次 @ 60kg', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      targetReps: 12,
      sets: [
        { weightKg: 65, reps: 8 },
        { weightKg: 60, reps: 12 },
        { weightKg: 65, reps: 8 },
      ],
    });

    const hint = await queryOtherWeekTypeHint(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.benchPress, 'weight_reps'),
        weekTypeId: WEEK_TYPE_IDS.endurance,
      },
      db
    );
    expect(hint).toBe('其他周类型最近：力量周 12次 @ 60kg');
  });

  it('d) 单侧动作尾组力竭（含 repsLeft / repsRight）→ 不被尾组拉偏', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.oneArmDumbbellRow,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      targetReps: 12,
      sets: [
        { weightKg: 25, repsLeft: 12, repsRight: 12 },
        { weightKg: 25, repsLeft: 12, repsRight: 12 },
        { weightKg: 25, repsLeft: 9, repsRight: 5 },
      ],
    });

    const hint = await queryOtherWeekTypeHint(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.oneArmDumbbellRow, 'weight_reps', true),
        weekTypeId: WEEK_TYPE_IDS.endurance,
      },
      db
    );
    expect(hint).toBe('其他周类型最近：力量周 12次 @ 25kg');
  });

  it('e) 纯自重（weightKg = 0）尾组力竭（12, 12, 7）→ 返回 12 次 · 自重', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.pullUp,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      targetReps: 12,
      sets: [
        { weightKg: 0, reps: 12 },
        { weightKg: 0, reps: 12 },
        { weightKg: 0, reps: 7 },
      ],
    });

    const hint = await queryOtherWeekTypeHint(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.pullUp, 'weight_reps'),
        weekTypeId: WEEK_TYPE_IDS.endurance,
      },
      db
    );
    expect(hint).toBe('其他周类型最近：力量周 12次 · 自重');
  });

  it('f) 计时动作（60s, 60s, 35s）→ 返回 60s', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.plank,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      targetReps: 60,
      sets: [
        { durationSeconds: 60 },
        { durationSeconds: 60 },
        { durationSeconds: 35 },
      ],
    });

    const hint = await queryOtherWeekTypeHint(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.plank, 'duration'),
        weekTypeId: WEEK_TYPE_IDS.endurance,
      },
      db
    );
    expect(hint).toBe('其他周类型最近：力量周 60s');
  });

  it('g) 助力动作（15kg/12 次、10kg/12 次、10kg/7 次，target 12）→ 返回 12 次 @ 助力 10kg', async () => {
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      targetReps: 12,
      sets: [
        { assistWeightKg: 15, reps: 12 },
        { assistWeightKg: 10, reps: 12 },
        { assistWeightKg: 10, reps: 7 },
      ],
    });

    const hint = await queryOtherWeekTypeHint(
      {
        exercise: exerciseWithId(SEED_EXERCISE_IDS.assistedPullUp, 'assist_reps'),
        weekTypeId: WEEK_TYPE_IDS.endurance,
      },
      db
    );
    expect(hint).toBe('其他周类型最近：力量周 12次 @ 助力10kg');
  });

  it('h) 多场历史时严格只取最近一场已完成训练，不跨场回溯更旧会话', async () => {
    // 更早一场力量周：全部达标 12 次 @ 70kg
    await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-01T10:00:00.000Z',
      endedAt: '2026-06-01T11:00:00.000Z',
      targetReps: 12,
      sets: [
        { weightKg: 70, reps: 12 },
        { weightKg: 70, reps: 12 },
      ],
    });
    // 最近一场力量周：全部未达标（target 12，实际 10, 8 @ 55kg）
    const latest = await seedSession(db, {
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      weekTypeId: WEEK_TYPE_IDS.strength,
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T11:00:00.000Z',
      targetReps: 12,
      sets: [
        { weightKg: 55, reps: 10 },
        { weightKg: 55, reps: 8 },
      ],
    });

    const exercise = exerciseWithId(SEED_EXERCISE_IDS.benchPress, 'weight_reps');
    expect(
      await queryOtherWeekTypeHint({ exercise, weekTypeId: WEEK_TYPE_IDS.endurance }, db)
    ).toBe('其他周类型最近：力量周 10次 @ 55kg');

    // 排除最近一场后才回落到更早一场
    expect(
      await queryOtherWeekTypeHint(
        { exercise, weekTypeId: WEEK_TYPE_IDS.endurance, excludeSessionId: latest.sessionId },
        db
      )
    ).toBe('其他周类型最近：力量周 12次 @ 70kg');
  });
});

describe('Issue #8：formatLastPerformance 自重 / 无重量补出最高次数', () => {
  const perf = (weightKg: number | null, reps: number | null): SetPerformanceInfo => ({
    setType: 'normal',
    isCompleted: true,
    deletedAt: null,
    weightKg,
    reps,
    durationSeconds: null,
    assistWeightKg: null,
  });

  it('a) 纯自重 12, 12, 12, 7 → 上次：4组 · 自重（最高 12次）（含单侧标注）', () => {
    const sets = [perf(0, 12), perf(0, 12), perf(0, 12), perf(0, 7)];
    expect(formatLastPerformance(sets, { trackingType: 'weight_reps' })).toBe(
      '上次：4组 · 自重（最高 12次）'
    );
    expect(
      formatLastPerformance(sets, { trackingType: 'weight_reps', isUnilateral: true })
    ).toBe('上次：4组 · 自重（最高 12次(每侧)）');
  });

  it('b) 无重量 12, 12, 7 → 上次：3组（最高 12次）', () => {
    const sets = [perf(null, 12), perf(null, 12), perf(null, 7)];
    expect(formatLastPerformance(sets, { trackingType: 'weight_reps' })).toBe(
      '上次：3组（最高 12次）'
    );
    expect(
      formatLastPerformance(sets, { trackingType: 'weight_reps', isUnilateral: true })
    ).toBe('上次：3组（最高 12次(每侧)）');
  });

  it('c) 负重 60kg × 12, 12, 12, 7 → 保持 上次：4组（最高 60kg × 12）', () => {
    const sets = [perf(60, 12), perf(60, 12), perf(60, 12), perf(60, 7)];
    expect(formatLastPerformance(sets, { trackingType: 'weight_reps' })).toBe(
      '上次：4组（最高 60kg × 12）'
    );
  });
});
