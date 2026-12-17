import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import {
  REST_TIMER_CHANNEL_ID,
  cancelRestNotifications,
  getExactAlarmPermissionState,
  requestExactAlarmPermissionState,
  scheduleRestNotification,
} from '../services/restTimer';

jest.mock('expo-notifications', () => ({
  AndroidImportance: { MAX: 5 },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({
    granted: true,
    status: 'granted',
    canAskAgain: true,
  })),
  requestPermissionsAsync: jest.fn(async () => ({
    granted: true,
    status: 'granted',
    canAskAgain: true,
  })),
  setNotificationChannelAsync: jest.fn(async () => null),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  scheduleNotificationAsync: jest.fn(async () => 'notification-1'),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({
    granted: true,
    status: 'granted',
    canAskAgain: true,
  })),
  requestExactAlarmPermissionsAsync: jest.fn(async () => ({
    granted: false,
    status: 'denied',
    canAskAgain: true,
  })),
}));

jest.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success' },
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
}));

jest.mock('../services/logger', () => ({
  logDiagnostic: jest.fn(async () => undefined),
  logColdStart: jest.fn(async () => undefined),
  getColdStartElapsedMs: jest.fn(() => 0),
}));

const ORIGINAL_PLATFORM_OS = Platform.OS;

describe('restTimer 精确闹钟通知与权限状态', () => {
  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', {
      value: 'android',
      configurable: true,
    });
  });

  afterEach(async () => {
    jest.useRealTimers();
    Object.defineProperty(Platform, 'OS', {
      value: ORIGINAL_PLATFORM_OS,
      configurable: true,
    });
    jest.clearAllMocks();
  });

  it('scheduleRestNotification 的 DATE trigger 携带 delivery: alarmClock', async () => {
    jest.useFakeTimers();
    const now = new Date(2026, 6, 1, 10, 0, 0).getTime();
    jest.setSystemTime(now);

    const scheduleMock = Notifications.scheduleNotificationAsync as jest.Mock;
    scheduleMock.mockResolvedValue('notification-1');

    await scheduleRestNotification(now + 60_000);

    expect(scheduleMock).toHaveBeenCalledTimes(1);
    const request = scheduleMock.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      content: {
        title: '组间休息结束',
        data: { snapset_rest_timer: '1' },
      },
      trigger: {
        type: 'date',
        date: now + 60_000,
        channelId: REST_TIMER_CHANNEL_ID,
        delivery: 'alarmClock',
      },
    });
  });

  it('精确闹钟权限查询 / 申请映射真实状态，异常或原生缺失时兜底为 unknown', async () => {
    const getMock = Notifications.getExactAlarmPermissionsAsync as jest.Mock;
    const requestMock =
      Notifications.requestExactAlarmPermissionsAsync as jest.Mock;

    getMock.mockResolvedValueOnce({ granted: true, status: 'granted' });
    await expect(getExactAlarmPermissionState()).resolves.toBe('granted');

    getMock.mockResolvedValueOnce({ granted: false, status: 'denied' });
    await expect(getExactAlarmPermissionState()).resolves.toBe('denied');

    getMock.mockRejectedValueOnce(new Error('native unavailable'));
    await expect(getExactAlarmPermissionState()).resolves.toBe('unknown');

    requestMock.mockResolvedValueOnce({ granted: true, status: 'granted' });
    await expect(requestExactAlarmPermissionState()).resolves.toBe('granted');

    requestMock.mockRejectedValueOnce(new Error('missing'));
    await expect(requestExactAlarmPermissionState()).resolves.toBe('unknown');
  });

  it('非 Android 平台精确闹钟安全兜底为 unknown', async () => {
    Object.defineProperty(Platform, 'OS', {
      value: 'ios',
      configurable: true,
    });
    await expect(getExactAlarmPermissionState()).resolves.toBe('unknown');
    await expect(requestExactAlarmPermissionState()).resolves.toBe('unknown');
  });

  it('cancelRestNotifications 清理带休息标记的遗留通知', async () => {
    const getAllMock = Notifications.getAllScheduledNotificationsAsync as jest.Mock;
    const cancelMock = Notifications.cancelScheduledNotificationAsync as jest.Mock;
    getAllMock.mockResolvedValueOnce([
      {
        identifier: 'old-rest',
        content: { data: { snapset_rest_timer: '1' } },
      },
      {
        identifier: 'other-notification',
        content: { data: {} },
      },
    ]);

    await cancelRestNotifications();

    expect(cancelMock).toHaveBeenCalledWith('old-rest');
    expect(cancelMock).not.toHaveBeenCalledWith('other-notification');
  });
});
