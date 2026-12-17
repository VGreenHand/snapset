/**
 * 真机体验优化回归：
 * - finishSession 单事务自动软删未完成预填组与 0 组完成的动作快照，且不污染原训练计划；
 * - 未练预设动作不污染最近训练记录上下文与渐进提示；
 * - auto_open_rest_modal 持久化读写、Store 同步与备份白名单；
 * - responsive 缩放函数边界值。
 */
import { WEEK_TYPE_IDS } from '../db/schema';
import {
  addPlanExercise,
  createPlan,
  getPlanWithDetails,
  upsertPlanExerciseTarget,
} from '../db/repositories/planRepo';
import {
  finishSession,
  getSessionReview,
  listSessionExercises,
  startSessionFromPlan,
} from '../db/repositories/sessionRepo';
import { listSetsBySession } from '../db/repositories/setRepo';
import { exportFullBackup } from '../db/repositories/backupRepo';
import {
  APP_SETTINGS_EXPORT_WHITELIST,
  isExportableSettingKey,
  parseAndValidateBackup,
} from '../domain/backup';
import {
  SETTING_KEYS,
  getAutoOpenRestModal,
  getSetting,
  setAutoOpenRestModal,
} from '../db/repositories/settingsRepo';
import { getExerciseSessionContext } from '../db/repositories/inheritanceRepo';
import {
  COMPACT_SCREEN_MAX_WIDTH,
  RESPONSIVE_BASE_WIDTH,
  RESPONSIVE_MAX_SCALE,
  RESPONSIVE_MIN_SCALE,
  clamp,
  computeResponsiveScale,
  getResponsiveMetrics,
  isCompactWidth,
  rf,
  rs,
  scaleFont,
  scaleSize,
} from '../ui/responsive';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

async function createThreeExercisePlan(db: SeededTestDb): Promise<string> {
  const plan = await createPlan({ name: '回归训练计划', note: null }, db);
  await addPlanExercise(
    { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.benchPress },
    db
  );
  await addPlanExercise(
    { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.barbellRow },
    db
  );
  await addPlanExercise(
    { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.barbellSquat },
    db
  );
  const detail = await getPlanWithDetails(plan.id, db);
  for (const item of detail?.items ?? []) {
    await upsertPlanExerciseTarget(
      {
        planExerciseId: item.planExercise.id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 4,
        targetReps: 5,
        restSeconds: 120,
      },
      db
    );
  }
  return plan.id;
}

describe('finishSession 自动清理未完成训练组与 0 组动作', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  test('软删 0 组动作与未完成预填组，保留已完成组，且原训练计划模板零变化', async () => {
    const planId = await createThreeExercisePlan(db);
    const detailBefore = await getPlanWithDetails(planId, db);
    const snapshotTemplate = async () => ({
      plans: await db.getAllAsync('SELECT * FROM plans ORDER BY id'),
      planExercises: await db.getAllAsync('SELECT * FROM plan_exercises ORDER BY id'),
      targets: await db.getAllAsync('SELECT * FROM plan_exercise_targets ORDER BY id'),
    });
    const templateBefore = await snapshotTemplate();

    const started = await startSessionFromPlan(
      { planId, weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-06-20' },
      db
    );
    const sessionId = started.session.id;
    const completedAt = '2026-06-20T09:30:00.000Z';
    const endedAt = '2026-06-20T10:00:00.000Z';

    const setsByExercise = new Map<string, typeof started.sets>();
    for (const set of started.sets) {
      const list = setsByExercise.get(set.exerciseId) ?? [];
      list.push(set);
      setsByExercise.set(set.exerciseId, list);
    }

    // 杠铃卧推 4 组全部完成；杠铃划船只完成第 1 组；杠铃深蹲 0 组完成
    for (const set of setsByExercise.get(SEED_EXERCISE_IDS.benchPress) ?? []) {
      await db.runAsync(
        `UPDATE workout_sets
         SET is_completed = 1, completed_at = ?, reps = COALESCE(reps, target_reps), updated_at = ?
         WHERE id = ?`,
        [completedAt, completedAt, set.id]
      );
    }
    const rowSets = setsByExercise.get(SEED_EXERCISE_IDS.barbellRow) ?? [];
    await db.runAsync(
      `UPDATE workout_sets
       SET is_completed = 1, completed_at = ?, reps = COALESCE(reps, target_reps), updated_at = ?
       WHERE id = ?`,
      [completedAt, completedAt, rowSets[0].id]
    );

    const finished = await finishSession(sessionId, endedAt, db);
    expect(finished?.status).toBe('done');
    expect(finished?.endedAt).toBe(endedAt);

    const sessionExerciseRows = await db.getAllAsync<{
      id: string;
      exercise_id: string;
      deleted_at: string | null;
    }>(
      `SELECT id, exercise_id, deleted_at FROM session_exercises
       WHERE session_id = ? ORDER BY position ASC`,
      [sessionId]
    );
    const exerciseRowByExercise = new Map(
      sessionExerciseRows.map((row) => [row.exercise_id, row])
    );
    expect(exerciseRowByExercise.get(SEED_EXERCISE_IDS.benchPress)?.deleted_at).toBeNull();
    expect(exerciseRowByExercise.get(SEED_EXERCISE_IDS.barbellRow)?.deleted_at).toBeNull();
    expect(exerciseRowByExercise.get(SEED_EXERCISE_IDS.barbellSquat)?.deleted_at).not.toBeNull();

    const benchRows = await db.getAllAsync<{
      is_completed: number;
      deleted_at: string | null;
    }>(
      `SELECT is_completed, deleted_at FROM workout_sets
       WHERE session_id = ? AND exercise_id = ?`,
      [sessionId, SEED_EXERCISE_IDS.benchPress]
    );
    expect(benchRows).toHaveLength(4);
    expect(
      benchRows.every((row) => row.is_completed === 1 && row.deleted_at === null)
    ).toBe(true);

    const rowRows = await db.getAllAsync<{
      is_completed: number;
      deleted_at: string | null;
    }>(
      `SELECT is_completed, deleted_at FROM workout_sets
       WHERE session_id = ? AND exercise_id = ?`,
      [sessionId, SEED_EXERCISE_IDS.barbellRow]
    );
    expect(rowRows).toHaveLength(4);
    expect(
      rowRows
        .filter((row) => row.is_completed === 1)
        .every((row) => row.deleted_at === null)
    ).toBe(true);
    expect(
      rowRows
        .filter((row) => row.is_completed === 0)
        .every((row) => row.deleted_at !== null)
    ).toBe(true);

    const squatRows = await db.getAllAsync<{
      is_completed: number;
      deleted_at: string | null;
    }>(
      `SELECT is_completed, deleted_at FROM workout_sets
       WHERE session_id = ? AND exercise_id = ?`,
      [sessionId, SEED_EXERCISE_IDS.barbellSquat]
    );
    expect(squatRows).toHaveLength(4);
    expect(
      squatRows.every((row) => row.is_completed === 0 && row.deleted_at !== null)
    ).toBe(true);

    // 历史复盘只看到已完成动作与已完成训练组
    const visibleExercises = await listSessionExercises(sessionId, db);
    expect(visibleExercises.map((item) => item.exerciseId)).toEqual([
      SEED_EXERCISE_IDS.benchPress,
      SEED_EXERCISE_IDS.barbellRow,
    ]);
    const visibleSets = await listSetsBySession(sessionId, db);
    expect(visibleSets).toHaveLength(5);
    expect(visibleSets.every((set) => set.isCompleted)).toBe(true);
    const review = await getSessionReview(sessionId, db);
    expect(review?.sessionExercises).toHaveLength(2);
    expect(review?.sets).toHaveLength(5);

    // 原训练计划模板（plans / plan_exercises / plan_exercise_targets）完全未被修改
    expect(await snapshotTemplate()).toEqual(templateBefore);
    const detailAfter = await getPlanWithDetails(planId, db);
    expect(detailAfter).toEqual(detailBefore);
  });
});

describe('未练预设动作不污染最近训练上下文与渐进提示', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  async function insertDoneSession(input: {
    sessionId: string;
    sessionExerciseId: string;
    startedAt: string;
    endedAt: string;
    targetSets: number;
    targetReps: number;
    completed: boolean;
    weightKg: number;
  }): Promise<void> {
    const localDate = input.startedAt.slice(0, 10);
    await db.runAsync(
      `INSERT INTO workout_sessions (
         id, week_type_id, status, local_date, started_at, ended_at,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, 'done', ?, ?, ?, ?, ?, NULL, 0)`,
      [
        input.sessionId,
        WEEK_TYPE_IDS.strength,
        localDate,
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
        input.sessionExerciseId,
        input.sessionId,
        SEED_EXERCISE_IDS.benchPress,
        input.targetSets,
        input.targetReps,
        input.startedAt,
        input.endedAt,
      ]
    );
    for (let index = 1; index <= input.targetSets; index += 1) {
      await db.runAsync(
        `INSERT INTO workout_sets (
           id, session_id, session_exercise_id, exercise_id, set_index, set_type,
           target_reps, weight_kg, reps, duration_seconds, assist_weight_kg,
           reps_left, reps_right, is_completed, completed_at,
           created_at, updated_at, deleted_at, server_seq
         ) VALUES (?, ?, ?, ?, ?, 'normal', ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, NULL, 0)`,
        [
          `${input.sessionId}-set-${index}`,
          input.sessionId,
          input.sessionExerciseId,
          SEED_EXERCISE_IDS.benchPress,
          index,
          input.targetReps,
          input.weightKg,
          input.completed ? input.targetReps : null,
          input.completed ? 1 : 0,
          input.completed ? input.endedAt : null,
          input.startedAt,
          input.endedAt,
        ]
      );
    }
  }

  test('较新训练日志里的 0 组动作不会占据最新块，渐进提示与上次重量仍来自真正完成的训练日志', async () => {
    await insertDoneSession({
      sessionId: 'session-real',
      sessionExerciseId: 'session-exercise-real',
      startedAt: '2026-06-01T10:00:00.000Z',
      endedAt: '2026-06-01T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      completed: true,
      weightKg: 90,
    });
    await insertDoneSession({
      sessionId: 'session-empty',
      sessionExerciseId: 'session-exercise-empty',
      startedAt: '2026-06-08T10:00:00.000Z',
      endedAt: '2026-06-08T10:30:00.000Z',
      targetSets: 5,
      targetReps: 5,
      completed: false,
      weightKg: 100,
    });

    const context = await getExerciseSessionContext(
      {
        exercise: {
          trackingType: 'weight_reps' as const,
          isUnilateral: false,
        },
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetReps: 5,
      },
      db
    );

    expect(context.inheritedWeightKg).toBe(90);
    expect(context.lastPerformanceText).toBe('上次：5×5 @ 90kg');
    expect(context.completedAsPlanned).toBe(true);
    expect(context.lastWorkingWeightKg).toBe(90);
    expect(context.previousSessionWeightKg).toBeNull();
  });
});

describe('auto_open_rest_modal 持久化与备份白名单', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  test('默认关闭（0），读写持久化，并纳入备份导出 / 校验白名单', async () => {
    expect(SETTING_KEYS.autoOpenRestModal).toBe('auto_open_rest_modal');
    expect(APP_SETTINGS_EXPORT_WHITELIST).toContain('auto_open_rest_modal');
    expect(isExportableSettingKey('auto_open_rest_modal')).toBe(true);

    expect(await getAutoOpenRestModal(db)).toBe(false);
    expect(await getSetting('auto_open_rest_modal', db)).toBe('0');

    await setAutoOpenRestModal(true, db);
    expect(await getSetting('auto_open_rest_modal', db)).toBe('1');
    expect(await getAutoOpenRestModal(db)).toBe(true);

    const exported = await exportFullBackup(db);
    expect(
      exported.tables.app_settings.find((row) => row.key === 'auto_open_rest_modal')
        ?.value
    ).toBe('1');
    const parsed = parseAndValidateBackup(JSON.stringify(exported));
    expect(
      parsed.tables.app_settings.find((row) => row.key === 'auto_open_rest_modal')
        ?.value
    ).toBe('1');

    await setAutoOpenRestModal(false, db);
    expect(await getSetting('auto_open_rest_modal', db)).toBe('0');
    expect(await getAutoOpenRestModal(db)).toBe(false);
  });
});

describe('workoutStore auto_open_rest_modal 开关', () => {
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

  test('bootstrap 默认关闭，切换开关同步内存并落盘', async () => {
    const { useWorkoutStore } = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    expect(useWorkoutStore.getState().autoOpenRestModal).toBe(false);
    expect(await getSetting('auto_open_rest_modal', seeded)).toBe('0');

    await useWorkoutStore.getState().setAutoOpenRestModal(true);
    expect(useWorkoutStore.getState().autoOpenRestModal).toBe(true);
    expect(await getSetting('auto_open_rest_modal', seeded)).toBe('1');

    await useWorkoutStore.getState().setAutoOpenRestModal(false);
    expect(useWorkoutStore.getState().autoOpenRestModal).toBe(false);
    expect(await getSetting('auto_open_rest_modal', seeded)).toBe('0');
  });
});

describe('responsive 缩放函数边界值', () => {
  test('scale 以 390 为基准并夹在 0.85–1.15', () => {
    expect(RESPONSIVE_BASE_WIDTH).toBe(390);
    expect(RESPONSIVE_MIN_SCALE).toBe(0.85);
    expect(RESPONSIVE_MAX_SCALE).toBe(1.15);
    expect(computeResponsiveScale(390)).toBe(1);
    expect(computeResponsiveScale(320)).toBe(RESPONSIVE_MIN_SCALE);
    expect(computeResponsiveScale(200)).toBe(RESPONSIVE_MIN_SCALE);
    expect(computeResponsiveScale(360)).toBeCloseTo(360 / 390, 6);
    expect(computeResponsiveScale(450)).toBe(RESPONSIVE_MAX_SCALE);
    expect(computeResponsiveScale(1000)).toBe(RESPONSIVE_MAX_SCALE);
    expect(computeResponsiveScale(0)).toBe(1);
    expect(computeResponsiveScale(-100)).toBe(1);
    expect(computeResponsiveScale(Number.NaN)).toBe(1);
  });

  test('clamp / isCompact / rs / rf 与 metrics 边界', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.5, 0, 1)).toBe(0.5);

    expect(isCompactWidth(320)).toBe(true);
    expect(isCompactWidth(COMPACT_SCREEN_MAX_WIDTH)).toBe(true);
    expect(isCompactWidth(COMPACT_SCREEN_MAX_WIDTH + 1)).toBe(false);
    expect(isCompactWidth(390)).toBe(false);
    expect(isCompactWidth(0)).toBe(false);

    expect(rs(48, 0.85)).toBe(41);
    expect(scaleSize(48, 1.15)).toBe(55);
    expect(rf(16, 0.85)).toBe(13.6);
    expect(scaleFont(16, 1.15)).toBe(18.4);

    const narrow = getResponsiveMetrics(320);
    expect(narrow.width).toBe(320);
    expect(narrow.scale).toBe(0.85);
    expect(narrow.isCompact).toBe(true);
    expect(narrow.rs(10)).toBe(9);
    expect(narrow.rf(10)).toBe(8.5);

    const fallback = getResponsiveMetrics(0);
    expect(fallback.width).toBe(390);
    expect(fallback.scale).toBe(1);
    expect(fallback.isCompact).toBe(false);
  });
});
