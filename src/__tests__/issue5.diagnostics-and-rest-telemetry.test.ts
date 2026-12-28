import { Platform } from 'react-native';

import {
  DIAGNOSTIC_LOG_COPY_LIMIT,
  DIAGNOSTIC_LOG_MAX_ROWS,
  buildDiagnosticLogText,
  collectEnvironmentHeader,
  listDiagnosticLogs,
  logColdStart,
  logDiagnostic,
} from '../services/logger';
import { getAppReleaseVersion } from '../services/appVersion';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

describe('Issue #5：发版版本号注入与诊断日志倒序 / 条数拆分', () => {
  let db: SeededTestDb;
  const originalReleaseEnv = process.env.EXPO_PUBLIC_APP_RELEASE;

  beforeEach(async () => {
    db = await createSeededTestDb();
    delete process.env.EXPO_PUBLIC_APP_RELEASE;
  });

  afterEach(() => {
    if (originalReleaseEnv === undefined) {
      delete process.env.EXPO_PUBLIC_APP_RELEASE;
    } else {
      process.env.EXPO_PUBLIC_APP_RELEASE = originalReleaseEnv;
    }
    db.close();
  });

  test('getAppReleaseVersion 优先返回 EXPO_PUBLIC_APP_RELEASE，空值时回退 expoConfig', () => {
    process.env.EXPO_PUBLIC_APP_RELEASE = '  v0.3.15-m3  ';
    expect(getAppReleaseVersion()).toBe('v0.3.15-m3');

    process.env.EXPO_PUBLIC_APP_RELEASE = '   ';
    expect(getAppReleaseVersion()).toBeTruthy();
    expect(getAppReleaseVersion()).not.toBe('v0.3.15-m3');
  });

  test('collectEnvironmentHeader 与 logColdStart 写入发版版本与 exactAlarmPermission', async () => {
    process.env.EXPO_PUBLIC_APP_RELEASE = 'v0.3.15-m3';

    const defaultHeader = collectEnvironmentHeader();
    expect(defaultHeader.appVersion).toBe('v0.3.15-m3');
    expect(defaultHeader.exactAlarmPermission).toBe('unknown');

    const grantedHeader = collectEnvironmentHeader({
      exactAlarmPermission: 'granted',
    });
    expect(grantedHeader.exactAlarmPermission).toBe('granted');

    await logColdStart({
      dbOpenMs: 28,
      totalMs: 120,
      exactAlarmPermission: 'denied',
      db,
    });
    const [entry] = await listDiagnosticLogs(1, db);
    expect(entry.event).toBe('app_cold_start');
    const detail = JSON.parse(entry.detail ?? '{}') as Record<string, unknown>;
    expect(detail.appVersion).toBe('v0.3.15-m3');
    expect(detail.exactAlarmPermission).toBe('denied');
  });

  test('buildDiagnosticLogText 默认最新在前，支持复制 150 条与全量 800 条导出及数字兼容签名', async () => {
    process.env.EXPO_PUBLIC_APP_RELEASE = 'v0.3.15-m3';
    expect(DIAGNOSTIC_LOG_COPY_LIMIT).toBe(150);
    expect(DIAGNOSTIC_LOG_MAX_ROWS).toBe(800);

    for (let i = 0; i < 160; i += 1) {
      await logDiagnostic('seq_evt', { seq: i }, 'info', db);
    }

    const copyText = await buildDiagnosticLogText(
      {
        limit: DIAGNOSTIC_LOG_COPY_LIMIT,
        exactAlarmPermission: 'granted',
      },
      db
    );
    expect(copyText).toContain('order: newest-first');
    expect(copyText).toContain(`条数: 150/${DIAGNOSTIC_LOG_MAX_ROWS}（导出上限 150）`);
    expect(copyText).toContain('"appVersion":"v0.3.15-m3"');
    expect(copyText).toContain('"exactAlarmPermission":"granted"');

    // 最新记录在前，最旧记录在后，且超限的旧记录（seq: 0..9）不出现在 150 条复制文本内
    const idx159 = copyText.indexOf('"seq":159');
    const idx158 = copyText.indexOf('"seq":158');
    const idx10 = copyText.indexOf('"seq":10');
    expect(idx159).toBeGreaterThan(-1);
    expect(idx158).toBeGreaterThan(idx159);
    expect(idx10).toBeGreaterThan(idx158);
    expect(copyText).not.toContain('"seq":9}');

    // 兼容旧版数字签名
    const compatText = await buildDiagnosticLogText(5, db);
    expect(compatText).toContain('"seq":159');
    expect(compatText).toContain('"seq":155');
    expect(compatText).not.toContain('"seq":154}');
  });
});

describe('Issue #5：restTimer 精确闹钟埋点与超期取消诊断', () => {
  const originalPlatformOs = Platform.OS;

  beforeEach(() => {
    jest.resetModules();
    Object.defineProperty(Platform, 'OS', {
      value: 'android',
      configurable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', {
      value: originalPlatformOs,
      configurable: true,
    });
    jest.dontMock('expo-notifications');
    jest.dontMock('../services/logger');
    jest.useRealTimers();
  });

  test('rest_permission_check 携带 exactAlarmPermission，rest_cancel 区分未超期与已超期延迟闹钟', async () => {
    jest.useFakeTimers();
    const baseMs = new Date(2026, 11, 28, 10, 0, 0).getTime();
    jest.setSystemTime(baseMs);

    const logDiagnosticMock = jest.fn<
      Promise<void>,
      [string, Record<string, unknown>?, string?]
    >(async () => undefined);
    const scheduleAsync = jest.fn(async () => 'notif-1');
    const cancelAsync = jest.fn(async () => undefined);

    jest.doMock('../services/logger', () => ({
      logDiagnostic: logDiagnosticMock,
    }));
    jest.doMock('expo-notifications', () => ({
      AndroidImportance: { MAX: 5 },
      AndroidNotificationVisibility: { PUBLIC: 1 },
      IosAuthorizationStatus: { PROVISIONAL: 3 },
      SchedulableTriggerInputTypes: { DATE: 'date' },
      setNotificationHandler: jest.fn(),
      setNotificationChannelAsync: jest.fn(async () => undefined),
      addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
      getPermissionsAsync: jest.fn(async () => ({
        granted: true,
        canAskAgain: true,
        status: 'granted',
      })),
      requestPermissionsAsync: jest.fn(async () => ({
        granted: true,
        canAskAgain: true,
        status: 'granted',
      })),
      getExactAlarmPermissionsAsync: jest.fn(async () => ({
        granted: false,
        status: 'denied',
      })),
      getAllScheduledNotificationsAsync: jest.fn(async () => []),
      getPresentedNotificationsAsync: jest.fn(async () => []),
      scheduleNotificationAsync: scheduleAsync,
      cancelScheduledNotificationAsync: cancelAsync,
      dismissNotificationAsync: jest.fn(async () => undefined),
    }));

    const restTimer =
      require('../services/restTimer') as typeof import('../services/restTimer');

    const targetEndMs = baseMs + 300_000;
    await restTimer.scheduleRestNotification(targetEndMs, {
      sessionId: 's1',
      sessionExerciseId: 'se1',
    });

    const permCall = logDiagnosticMock.mock.calls.find(
      (call) => call[0] === 'rest_permission_check'
    );
    expect(permCall).toBeDefined();
    expect(permCall?.[1]).toEqual(
      expect.objectContaining({
        granted: true,
        exactAlarmPermission: 'denied',
      })
    );

    // 推进到到期后 2 分 17 秒（137s），模拟闹钟延迟未触发、回前台被取消
    logDiagnosticMock.mockClear();
    jest.setSystemTime(targetEndMs + 137_000);
    await restTimer.cancelRestNotifications({ restEndTimestampMs: targetEndMs });

    const overdueCancelCall = logDiagnosticMock.mock.calls.find(
      (call) => call[0] === 'rest_cancel'
    );
    expect(overdueCancelCall?.[1]).toEqual(
      expect.objectContaining({
        cancelledCount: 1,
        targetRestEndTimestampMs: targetEndMs,
        wasOverdue: true,
        overdueSeconds: 137,
      })
    );

    // 取消未到期闹钟时 wasOverdue=false, overdueSeconds=0
    logDiagnosticMock.mockClear();
    const futureEndMs = Date.now() + 90_000;
    await restTimer.cancelRestNotification({ restEndTimestampMs: futureEndMs });
    const earlyCancelCall = logDiagnosticMock.mock.calls.find(
      (call) => call[0] === 'rest_cancel'
    );
    expect(earlyCancelCall?.[1]).toEqual(
      expect.objectContaining({
        targetRestEndTimestampMs: futureEndMs,
        wasOverdue: false,
        overdueSeconds: 0,
      })
    );
  });
});

describe('Issue #5：setRestDuration 同值跳过冗余重调度与 tickRestTimer 透传到期时间', () => {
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
      getExactAlarmPermissionState: jest.fn(async () => 'granted'),
      scheduleRestNotification: jest.fn(async () => undefined),
      triggerLightHaptic: jest.fn(async () => undefined),
      triggerSuccessHaptic: jest.fn(async () => undefined),
    }));
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 28, 10, 0, 0));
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

  test('保存与当前 restEndTimestampMs 相同的休息时长时跳过 cancel/schedule，变更时长才重调度', async () => {
    const { useWorkoutStore } =
      require('../store/workoutStore') as typeof import('../store/workoutStore');
    const restTimer = require('../services/restTimer') as {
      cancelRestNotification: jest.Mock;
      cancelRestNotifications: jest.Mock;
      scheduleRestNotification: jest.Mock;
    };

    await useWorkoutStore.getState().bootstrap();
    await useWorkoutStore.getState().startBlankWorkout();
    const se = await useWorkoutStore
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.benchPress);
    const [firstSet] =
      useWorkoutStore.getState().setsBySessionExercise[se.id] ?? [];
    await useWorkoutStore
      .getState()
      .updateSetFields(firstSet.id, { weightKg: 60, reps: 8 });
    await useWorkoutStore.getState().completeSet(firstSet.id);

    const initialEndMs = useWorkoutStore.getState().restEndTimestampMs;
    const initialStartMs = useWorkoutStore.getState().restStartTimestamp;
    expect(initialEndMs).not.toBeNull();
    expect(initialStartMs).not.toBeNull();
    const currentSeconds = Math.round(
      ((initialEndMs as number) - (initialStartMs as number)) / 1000
    );

    restTimer.scheduleRestNotification.mockClear();
    restTimer.cancelRestNotification.mockClear();

    // 再次保存完全相同的休息时长 → 应短路，不重调度
    await useWorkoutStore.getState().setRestDuration(currentSeconds);
    expect(restTimer.scheduleRestNotification).not.toHaveBeenCalled();
    expect(restTimer.cancelRestNotification).not.toHaveBeenCalled();
    expect(useWorkoutStore.getState().restEndTimestampMs).toBe(initialEndMs);

    // 修改为不同时长 → 正常重调度
    await useWorkoutStore.getState().setRestDuration(currentSeconds + 30);
    expect(restTimer.scheduleRestNotification).toHaveBeenCalledTimes(1);
    const updatedEndMs = useWorkoutStore.getState().restEndTimestampMs;
    expect(updatedEndMs).toBe((initialStartMs as number) + (currentSeconds + 30) * 1000);

    // 推进至超期后回前台 tickRestTimer → cancelRestNotifications 收到原 restEndTimestampMs
    restTimer.cancelRestNotifications.mockClear();
    jest.setSystemTime((updatedEndMs as number) + 45_000);
    useWorkoutStore.getState().tickRestTimer();
    expect(restTimer.cancelRestNotifications).toHaveBeenCalledWith({
      restEndTimestampMs: updatedEndMs,
    });
  });
});
