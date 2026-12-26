/**
 * Issue #4：未活跃超时自动结束训练。
 *
 * 覆盖：
 * - 纯判定 `evaluateSessionInactivityTimeout`（关闭 / 未超时 / 有已完成组按最后一组截断 / 0 组自动放弃）；
 * - `settingsRepo`：`inactivity_timeout_minutes` 默认 120、合法档位、默认补写、备份导出 / 校验白名单；
 * - `sessionRepo.getLastCompletedSetTimestamp`：未软删且已完成的训练组的最大 `completed_at`；
 * - `workoutStore`：bootstrap 自动处理、切回前台调用、手动完成训练截断 `ended_at`、
 *   超时结单清理倒计时与通知、首页轻提示可关闭、历史统计刷新。
 */
import {
  APP_SETTINGS_EXPORT_WHITELIST,
  isExportableSettingKey,
} from '../domain/backup';
import {
  DEFAULT_INACTIVITY_TIMEOUT_MINUTES,
  evaluateSessionInactivityTimeout,
} from '../domain/workout';
import { exportFullBackup, parseAndValidateBackup } from '../db/repositories/backupRepo';
import {
  countCompletedSets,
  getLastCompletedSetTimestamp,
} from '../db/repositories/sessionRepo';
import {
  INACTIVITY_TIMEOUT_MINUTE_OPTIONS,
  SETTING_KEYS,
  getInactivityTimeoutMinutes,
  getSetting,
  setInactivityTimeoutMinutes,
} from '../db/repositories/settingsRepo';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

const MINUTE_MS = 60_000;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

describe('evaluateSessionInactivityTimeout 纯判定', () => {
  const NOW_MS = new Date(2026, 6, 1, 12, 0, 0).getTime();
  const STARTED_AT = iso(NOW_MS - 240 * MINUTE_MS);

  it('timeoutMinutes <= 0 表示关闭，任何情况都判定未超时', () => {
    expect(
      evaluateSessionInactivityTimeout({
        startedAt: STARTED_AT,
        lastCompletedAt: iso(NOW_MS - 600 * MINUTE_MS),
        completedSetCount: 3,
        nowMs: NOW_MS,
        timeoutMinutes: 0,
      })
    ).toEqual({ timedOut: false });

    expect(
      evaluateSessionInactivityTimeout({
        startedAt: STARTED_AT,
        lastCompletedAt: null,
        completedSetCount: 0,
        nowMs: NOW_MS,
        timeoutMinutes: -10,
      })
    ).toEqual({ timedOut: false });
  });

  it('未超过阈值（含恰好等于阈值）不判定超时', () => {
    // 有已完成组：基准为最后一组完成时间
    expect(
      evaluateSessionInactivityTimeout({
        startedAt: STARTED_AT,
        lastCompletedAt: iso(NOW_MS - 120 * MINUTE_MS),
        completedSetCount: 2,
        nowMs: NOW_MS,
        timeoutMinutes: 120,
      })
    ).toEqual({ timedOut: false });

    // 0 组：基准为 startedAt
    expect(
      evaluateSessionInactivityTimeout({
        startedAt: iso(NOW_MS - 60 * MINUTE_MS),
        lastCompletedAt: null,
        completedSetCount: 0,
        nowMs: NOW_MS,
        timeoutMinutes: 60,
      })
    ).toEqual({ timedOut: false });
  });

  it('有已完成组且超过阈值：按最后一组完成时间截断 endedAt 自动完成训练', () => {
    const lastCompletedAt = iso(NOW_MS - 125 * MINUTE_MS);
    const verdict = evaluateSessionInactivityTimeout({
      startedAt: STARTED_AT,
      lastCompletedAt,
      completedSetCount: 4,
      nowMs: NOW_MS,
      timeoutMinutes: 120,
    });
    expect(verdict).toEqual({
      timedOut: true,
      action: 'finish',
      endedAt: lastCompletedAt,
    });
  });

  it('结束时间不早于 startedAt（乱序时间戳时取 startedAt）', () => {
    const startedAt = iso(NOW_MS - 200 * MINUTE_MS);
    const verdict = evaluateSessionInactivityTimeout({
      startedAt,
      lastCompletedAt: iso(NOW_MS - 500 * MINUTE_MS),
      completedSetCount: 1,
      nowMs: NOW_MS,
      timeoutMinutes: 120,
    });
    expect(verdict).toEqual({
      timedOut: true,
      action: 'finish',
      endedAt: startedAt,
    });
  });

  it('0 组已完成且超过阈值：自动放弃空会话', () => {
    const verdict = evaluateSessionInactivityTimeout({
      startedAt: iso(NOW_MS - 121 * MINUTE_MS),
      lastCompletedAt: null,
      completedSetCount: 0,
      nowMs: NOW_MS,
      timeoutMinutes: 120,
    });
    expect(verdict).toEqual({ timedOut: true, action: 'discard' });
  });
});

describe('inactivity_timeout_minutes 设置持久化与备份白名单', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  test('默认 120 分钟，首次读取补写默认值，合法档位 0 / 60 / 90 / 120 / 180', async () => {
    expect(SETTING_KEYS.inactivityTimeoutMinutes).toBe('inactivity_timeout_minutes');
    expect(DEFAULT_INACTIVITY_TIMEOUT_MINUTES).toBe(120);
    expect(INACTIVITY_TIMEOUT_MINUTE_OPTIONS).toEqual([0, 60, 90, 120, 180]);

    expect(await getInactivityTimeoutMinutes(db)).toBe(120);
    expect(await getSetting('inactivity_timeout_minutes', db)).toBe('120');

    for (const minutes of [0, 60, 90, 120, 180] as const) {
      await setInactivityTimeoutMinutes(minutes, db);
      expect(await getInactivityTimeoutMinutes(db)).toBe(minutes);
      expect(await getSetting('inactivity_timeout_minutes', db)).toBe(String(minutes));
    }

    // 非法 / 越界值归一化到默认 120
    await setInactivityTimeoutMinutes(45, db);
    expect(await getSetting('inactivity_timeout_minutes', db)).toBe('120');
    await db.runAsync(
      'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)',
      ['inactivity_timeout_minutes', 'oops']
    );
    expect(await getInactivityTimeoutMinutes(db)).toBe(120);
  });

  test('纳入备份导出 / 校验白名单', async () => {
    expect(APP_SETTINGS_EXPORT_WHITELIST).toContain('inactivity_timeout_minutes');
    expect(isExportableSettingKey('inactivity_timeout_minutes')).toBe(true);
    expect(isExportableSettingKey('active_session_id')).toBe(false);

    await setInactivityTimeoutMinutes(90, db);
    const exported = await exportFullBackup(db);
    expect(
      exported.tables.app_settings.find((row) => row.key === 'inactivity_timeout_minutes')
        ?.value
    ).toBe('90');
    const parsed = parseAndValidateBackup(JSON.stringify(exported));
    expect(
      parsed.tables.app_settings.find((row) => row.key === 'inactivity_timeout_minutes')
        ?.value
    ).toBe('90');
  });
});

describe('sessionRepo.getLastCompletedSetTimestamp', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(() => {
    db.close();
  });

  async function insertSession(
    sessionId: string,
    startedAt: string
  ): Promise<void> {
    await db.runAsync(
      `INSERT INTO workout_sessions (
         id, plan_id, week_type_id, phase_id, title, status, local_date,
         started_at, ended_at, note, created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, NULL, NULL, NULL, NULL, 'active', '2026-07-01', ?, NULL, NULL, ?, ?, NULL, 0)`,
      [sessionId, startedAt, startedAt, startedAt]
    );
  }

  async function insertSessionExercise(
    id: string,
    sessionId: string,
    exerciseId: string,
    position: number,
    deletedAt: string | null = null
  ): Promise<void> {
    await db.runAsync(
      `INSERT INTO session_exercises (
         id, session_id, exercise_id, position, target_sets, target_reps, rest_seconds,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, 3, 8, 120, '2026-07-01T10:00:00.000Z', '2026-07-01T10:00:00.000Z', ?, 0)`,
      [id, sessionId, exerciseId, position, deletedAt]
    );
  }

  async function insertSet(input: {
    id: string;
    sessionId: string;
    sessionExerciseId: string;
    exerciseId: string;
    setIndex: number;
    isCompleted: boolean;
    completedAt: string | null;
    deletedAt?: string | null;
  }): Promise<void> {
    await db.runAsync(
      `INSERT INTO workout_sets (
         id, session_id, session_exercise_id, exercise_id, set_index, set_type,
         target_reps, weight_kg, reps, duration_seconds, assist_weight_kg,
         reps_left, reps_right, is_completed, completed_at,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, 'normal', 8, 60, 8, NULL, NULL, NULL, NULL, ?, ?, '2026-07-01T10:00:00.000Z', '2026-07-01T10:00:00.000Z', ?, 0)`,
      [
        input.id,
        input.sessionId,
        input.sessionExerciseId,
        input.exerciseId,
        input.setIndex,
        input.isCompleted ? 1 : 0,
        input.completedAt,
        input.deletedAt ?? null,
      ]
    );
  }

  it('返回该会话未软删且已完成训练组里的最大 completed_at；忽略未完成 / 软删 / 其他会话', async () => {
    const startedAt = '2026-07-01T10:00:00.000Z';
    await insertSession('sess-a', startedAt);
    await insertSession('sess-b', startedAt);
    await insertSessionExercise('se-a1', 'sess-a', SEED_EXERCISE_IDS.benchPress, 1);
    await insertSessionExercise('se-a2', 'sess-a', SEED_EXERCISE_IDS.barbellSquat, 2);
    await insertSessionExercise('se-b1', 'sess-b', SEED_EXERCISE_IDS.benchPress, 1);

    await insertSet({
      id: 'set-a1',
      sessionId: 'sess-a',
      sessionExerciseId: 'se-a1',
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      setIndex: 1,
      isCompleted: true,
      completedAt: '2026-07-01T10:10:00.000Z',
    });
    await insertSet({
      id: 'set-a2',
      sessionId: 'sess-a',
      sessionExerciseId: 'se-a2',
      exerciseId: SEED_EXERCISE_IDS.barbellSquat,
      setIndex: 1,
      isCompleted: true,
      completedAt: '2026-07-01T10:25:00.000Z',
    });
    // 未完成但带 completed_at：不计入
    await insertSet({
      id: 'set-a3',
      sessionId: 'sess-a',
      sessionExerciseId: 'se-a1',
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      setIndex: 2,
      isCompleted: false,
      completedAt: '2026-07-01T11:00:00.000Z',
    });
    // 已完成但已软删：不计入
    await insertSet({
      id: 'set-a4',
      sessionId: 'sess-a',
      sessionExerciseId: 'se-a1',
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      setIndex: 3,
      isCompleted: true,
      completedAt: '2026-07-01T11:30:00.000Z',
      deletedAt: '2026-07-01T11:31:00.000Z',
    });
    // 其他会话：不计入
    await insertSet({
      id: 'set-b1',
      sessionId: 'sess-b',
      sessionExerciseId: 'se-b1',
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      setIndex: 1,
      isCompleted: true,
      completedAt: '2026-07-01T12:00:00.000Z',
    });

    expect(await getLastCompletedSetTimestamp('sess-a', db)).toBe(
      '2026-07-01T10:25:00.000Z'
    );
    expect(await getLastCompletedSetTimestamp('sess-b', db)).toBe(
      '2026-07-01T12:00:00.000Z'
    );
    expect(await countCompletedSets('sess-a', db)).toBe(2);
    expect(await getLastCompletedSetTimestamp('sess-unknown', db)).toBeNull();

    // 0 组完成的新会话 → null
    await insertSession('sess-empty', startedAt);
    await insertSessionExercise('se-empty', 'sess-empty', SEED_EXERCISE_IDS.benchPress, 1);
    await insertSet({
      id: 'set-empty',
      sessionId: 'sess-empty',
      sessionExerciseId: 'se-empty',
      exerciseId: SEED_EXERCISE_IDS.benchPress,
      setIndex: 1,
      isCompleted: false,
      completedAt: null,
    });
    expect(await getLastCompletedSetTimestamp('sess-empty', db)).toBeNull();
    expect(await countCompletedSets('sess-empty', db)).toBe(0);
  });
});

describe('workoutStore 未活跃超时自动结束训练', () => {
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
    jest.doMock('../services/logger', () => ({
      logDiagnostic: jest.fn(async () => undefined),
      logColdStart: jest.fn(async () => undefined),
      getColdStartElapsedMs: jest.fn(() => 0),
    }));
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-07-01T10:00:00.000Z'));
  });

  afterEach(async () => {
    const { closeDatabase } =
      require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.useRealTimers();
    jest.dontMock('expo-sqlite');
    jest.dontMock('../services/restTimer');
    jest.dontMock('../services/logger');
    seeded.close();
  });

  async function bootStore() {
    const { useWorkoutStore } =
      require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    return useWorkoutStore;
  }

  /** 开练并完成 1 组，返回会话与组 id */
  async function startAndCompleteOneSet(
    store: {
      getState: () => import('../store/workoutStoreTypes').WorkoutStore;
    }
  ) {
    const session = await store.getState().startBlankWorkout();
    const sessionExercise = await store
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.benchPress);
    const firstSet =
      store.getState().setsBySessionExercise[sessionExercise.id]?.[0];
    await store.getState().completeSet(firstSet.id);
    return { session, sessionExercise, setId: firstSet.id };
  }

  it('bootstrap 结束后自动检测超时：有已完成组按最后一组时间自动完成并清理残留倒计时', async () => {
    const store = await bootStore();
    expect(store.getState().inactivityTimeoutMinutes).toBe(120);
    expect(await getSetting('inactivity_timeout_minutes', seeded)).toBe('120');

    const { session } = await startAndCompleteOneSet(store);
    expect(store.getState().activeSession?.id).toBe(session.id);
    expect(store.getState().restEndTimestampMs).not.toBeNull();

    // 超过 120 分钟未记组
    jest.setSystemTime(new Date('2026-07-01T13:00:00.000Z'));
    const handled = await store.getState().checkAndHandleInactivityTimeout();
    expect(handled).toBe(true);

    const after = store.getState();
    expect(after.activeSession).toBeNull();
    expect(after.sessionExercises).toEqual([]);
    expect(after.setsBySessionExercise).toEqual({});
    expect(after.restEndTimestampMs).toBeNull();
    expect(after.remainingRestSeconds).toBe(0);
    expect(after.skippedExerciseIds).toEqual([]);

    // 落盘：已完成 + ended_at 截断到最后一组完成时间（10:00），而非当前 13:00
    const row = await seeded.getFirstAsync<{ status: string; ended_at: string }>(
      'SELECT status, ended_at FROM workout_sessions WHERE id = ?',
      [session.id]
    );
    expect(row?.status).toBe('done');
    expect(row?.ended_at).toBe('2026-07-01T10:00:00.000Z');

    // 历史统计刷新
    expect(after.recentSessions.some((item) => item.id === session.id)).toBe(true);

    // 首页轻提示
    expect(after.lastAutoFinishNotice).toEqual({
      sessionId: session.id,
      title: '本次训练',
      endedAt: '2026-07-01T10:00:00.000Z',
      discarded: false,
    });

    // 残留倒计时与通知已清理
    const restTimer = require('../services/restTimer') as {
      cancelRestNotifications: jest.Mock;
    };
    expect(restTimer.cancelRestNotifications).toHaveBeenCalled();

    // 可关闭轻提示
    after.clearAutoFinishNotice();
    expect(store.getState().lastAutoFinishNotice).toBeNull();
  });

  it('0 组已完成且超时：自动放弃空会话，提示为已自动清理', async () => {
    const store = await bootStore();
    const session = await store.getState().startBlankWorkout();
    const sessionExercise = await store
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.benchPress);
    expect(sessionExercise).toBeDefined();

    jest.setSystemTime(new Date('2026-07-01T12:30:00.000Z'));
    const handled = await store.getState().checkAndHandleInactivityTimeout();
    expect(handled).toBe(true);

    const after = store.getState();
    expect(after.activeSession).toBeNull();
    expect(after.lastAutoFinishNotice).toEqual({
      sessionId: session.id,
      title: '本次训练',
      endedAt: null,
      discarded: true,
    });

    const row = await seeded.getFirstAsync<{
      deleted_at: string | null;
      status: string;
    }>('SELECT deleted_at, status FROM workout_sessions WHERE id = ?', [session.id]);
    expect(row?.deleted_at).not.toBeNull();
    expect(row?.status).toBe('active');
    // 空会话不出现在最近完成列表中
    expect(after.recentSessions.some((item) => item.id === session.id)).toBe(false);
  });

  it('未超过阈值 / 关闭自动结束时返回 false，会话保持进行中', async () => {
    const store = await bootStore();
    const { session } = await startAndCompleteOneSet(store);

    jest.setSystemTime(new Date('2026-07-01T11:30:00.000Z'));
    expect(await store.getState().checkAndHandleInactivityTimeout()).toBe(false);
    expect(store.getState().activeSession?.id).toBe(session.id);

    // 关闭阈值
    await store.getState().setInactivityTimeoutMinutes(0);
    expect(store.getState().inactivityTimeoutMinutes).toBe(0);
    expect(await getSetting('inactivity_timeout_minutes', seeded)).toBe('0');

    jest.setSystemTime(new Date('2026-07-05T10:00:00.000Z'));
    expect(await store.getState().checkAndHandleInactivityTimeout()).toBe(false);
    expect(store.getState().activeSession?.id).toBe(session.id);
  });

  it('切回前台调用抛错时安全降级，不阻断后续流程', async () => {
    const store = await bootStore();
    await startAndCompleteOneSet(store);

    // 模拟数据库查询失败
    const originalGetFirst = seeded.getFirstAsync.bind(seeded);
    seeded.getFirstAsync = (async () => {
      throw new Error('boom');
    }) as typeof seeded.getFirstAsync;
    try {
      expect(await store.getState().checkAndHandleInactivityTimeout()).toBe(false);
    } finally {
      seeded.getFirstAsync = originalGetFirst;
    }
    expect(store.getState().activeSession).not.toBeNull();
  });

  it('手动点击「完成训练」时若已超时，按最后一组完成时间截断 ended_at', async () => {
    const store = await bootStore();
    const { session } = await startAndCompleteOneSet(store);

    // 超过 120 分钟未记组后手动完成
    jest.setSystemTime(new Date('2026-07-01T13:15:00.000Z'));
    await store.getState().finishWorkout();

    const row = await seeded.getFirstAsync<{ status: string; ended_at: string }>(
      'SELECT status, ended_at FROM workout_sessions WHERE id = ?',
      [session.id]
    );
    expect(row?.status).toBe('done');
    expect(row?.ended_at).toBe('2026-07-01T10:00:00.000Z');
    expect(store.getState().activeSession).toBeNull();
  });

  it('未超时手动完成训练时 ended_at 取当前时间，不截断', async () => {
    const store = await bootStore();
    const { session } = await startAndCompleteOneSet(store);

    jest.setSystemTime(new Date('2026-07-01T10:30:00.000Z'));
    await store.getState().finishWorkout();

    const row = await seeded.getFirstAsync<{ ended_at: string }>(
      'SELECT ended_at FROM workout_sessions WHERE id = ?',
      [session.id]
    );
    expect(row?.ended_at).toBe('2026-07-01T10:30:00.000Z');
  });

  it('setInactivityTimeoutMinutes 归一化非法档位并持久化，bootstrap 恢复配置', async () => {
    let store = await bootStore();
    await store.getState().setInactivityTimeoutMinutes(180);
    expect(store.getState().inactivityTimeoutMinutes).toBe(180);
    expect(await getSetting('inactivity_timeout_minutes', seeded)).toBe('180');

    // 重新 bootstrap 读取持久化档位
    jest.resetModules();
    const { closeDatabase } =
      require('../db/database') as typeof import('../db/database');
    await closeDatabase();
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
    jest.doMock('../services/logger', () => ({
      logDiagnostic: jest.fn(async () => undefined),
      logColdStart: jest.fn(async () => undefined),
      getColdStartElapsedMs: jest.fn(() => 0),
    }));
    const reloaded = require('../store/workoutStore') as typeof import('../store/workoutStore');
    await reloaded.useWorkoutStore.getState().bootstrap();
    expect(reloaded.useWorkoutStore.getState().inactivityTimeoutMinutes).toBe(180);
  });
});
