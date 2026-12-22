import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import {
  REST_TIMER_CHANNEL_ID,
  cancelRestNotifications,
  dismissPresentedRestNotifications,
  getExactAlarmPermissionState,
  installNotificationResponseListener,
  requestExactAlarmPermissionState,
  scheduleRestNotification,
} from '../services/restTimer';

type NotificationHandlerConfig = {
  handleNotification: (notification: unknown) => Promise<{
    shouldShowBanner: boolean;
    shouldShowList: boolean;
    shouldPlaySound: boolean;
    shouldSetBadge: boolean;
  }>;
};
type NotificationResponseListener = (response: unknown) => void;

interface NotificationsMockInternals {
  __handlers: NotificationHandlerConfig[];
  __responseListeners: NotificationResponseListener[];
}

jest.mock('expo-notifications', () => {
  const handlers: NotificationHandlerConfig[] = [];
  const responseListeners: NotificationResponseListener[] = [];
  return {
    AndroidImportance: { MAX: 5 },
    AndroidNotificationVisibility: { PUBLIC: 1 },
    IosAuthorizationStatus: { PROVISIONAL: 3 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: jest.fn((handler: NotificationHandlerConfig) => {
      handlers.push(handler);
    }),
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
    getPresentedNotificationsAsync: jest.fn(async () => []),
    dismissNotificationAsync: jest.fn(async () => undefined),
    addNotificationResponseReceivedListener: jest.fn(
      (listener: NotificationResponseListener) => {
        responseListeners.push(listener);
        return { remove: jest.fn() };
      }
    ),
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
    __handlers: handlers,
    __responseListeners: responseListeners,
  };
});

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
const notificationsMock =
  Notifications as unknown as NotificationsMockInternals;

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
        autoDismiss: true,
        data: { snapset_rest_timer: '1' },
      },
      trigger: {
        type: 'date',
        date: now + 60_000,
        channelId: REST_TIMER_CHANNEL_ID,
        delivery: 'alarmClock',
      },
    });
    expect(request.content.autoDismiss).toBe(true);
  });

  it('installNotificationHandler 关闭通知列表展示（shouldShowList: false）', async () => {
    const handler = notificationsMock.__handlers[0];
    expect(handler).toBeDefined();
    const behavior = await handler.handleNotification({});
    expect(behavior).toMatchObject({
      shouldShowBanner: true,
      shouldShowList: false,
      shouldPlaySound: true,
      shouldSetBadge: false,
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

  it('dismissPresentedRestNotifications 仅清除带休息标记的已展示通知', async () => {
    const getPresentedMock =
      Notifications.getPresentedNotificationsAsync as jest.Mock;
    const dismissMock = Notifications.dismissNotificationAsync as jest.Mock;
    getPresentedMock.mockResolvedValueOnce([
      {
        date: 1,
        request: {
          identifier: 'presented-rest',
          content: { data: { snapset_rest_timer: '1' } },
        },
      },
      {
        date: 2,
        request: {
          identifier: 'presented-other',
          content: { data: { snapset_rest_timer: '0' } },
        },
      },
      {
        date: 3,
        request: { identifier: 'presented-no-data', content: { data: {} } },
      },
    ]);
    dismissMock.mockClear();

    await dismissPresentedRestNotifications();

    expect(dismissMock).toHaveBeenCalledTimes(1);
    expect(dismissMock).toHaveBeenCalledWith('presented-rest');
    expect(dismissMock).not.toHaveBeenCalledWith('presented-other');
    expect(dismissMock).not.toHaveBeenCalledWith('presented-no-data');
  });

  it('cancelRestNotifications 同步清理已展示的休息通知', async () => {
    const getAllMock =
      Notifications.getAllScheduledNotificationsAsync as jest.Mock;
    const getPresentedMock =
      Notifications.getPresentedNotificationsAsync as jest.Mock;
    const dismissMock = Notifications.dismissNotificationAsync as jest.Mock;
    getAllMock.mockResolvedValueOnce([]);
    getPresentedMock.mockResolvedValueOnce([
      {
        date: 1,
        request: {
          identifier: 'presented-rest',
          content: { data: { snapset_rest_timer: '1' } },
        },
      },
      {
        date: 2,
        request: { identifier: 'presented-other', content: { data: {} } },
      },
    ]);
    dismissMock.mockClear();

    await cancelRestNotifications();

    expect(dismissMock).toHaveBeenCalledWith('presented-rest');
    expect(dismissMock).not.toHaveBeenCalledWith('presented-other');
  });

  it('点击休息通知响应监听器会 dismiss 被点击的休息通知', async () => {
    const getPresentedMock =
      Notifications.getPresentedNotificationsAsync as jest.Mock;
    const dismissMock = Notifications.dismissNotificationAsync as jest.Mock;
    getPresentedMock.mockResolvedValueOnce([]);
    dismissMock.mockClear();

    const listener = notificationsMock.__responseListeners[0];
    expect(listener).toBeDefined();

    const countBefore = notificationsMock.__responseListeners.length;
    installNotificationResponseListener();
    expect(notificationsMock.__responseListeners.length).toBe(countBefore);

    listener({
      notification: {
        date: Date.now(),
        request: {
          identifier: 'clicked-rest',
          content: { data: { snapset_rest_timer: '1' } },
        },
      },
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    });

    expect(dismissMock).toHaveBeenCalledWith('clicked-rest');
    expect(getPresentedMock).toHaveBeenCalled();

    dismissMock.mockClear();
    listener({
      notification: {
        date: Date.now(),
        request: {
          identifier: 'clicked-other',
          content: { data: { other: '1' } },
        },
      },
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    });
    expect(dismissMock).not.toHaveBeenCalled();
  });
});
