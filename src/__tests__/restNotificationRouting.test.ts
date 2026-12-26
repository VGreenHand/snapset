/**
 * Issue #2：点击休息结束通知返回当前动作页。
 *
 * 覆盖：
 * - `scheduleRestNotification` 在 `content.data` 携带 `{ sessionId, sessionExerciseId }`；
 * - `resolveRestNotificationTarget` 全部智能路由分支：
 *   训练进行中且目标动作可用 → 直达动作记录页；
 *   已在同一动作记录页 → 不重复压栈（noop）；
 *   目标动作被删除 / 标记「本次不做」 → 回退当前训练日志页；
 *   训练已结束 / 会话不匹配 / 无载荷 → 仅拉起前台不跳转（none）；
 * - `installNotificationResponseListener` 解析载荷并触发回调；
 * - `consumeLastRestNotificationResponse` 冷启动兜底 + notificationId 去重防止重复跳转。
 */
import {
  consumeLastRestNotificationResponse,
  installNotificationResponseListener,
  parseRestNotificationPayload,
  resetConsumedNotificationResponses,
  resolveRestNotificationTarget,
} from '../services/restTimer';

type RestData = Record<string, unknown>;

function makeRequest(identifier: string, data: RestData = {}) {
  return {
    identifier,
    content: {
      title: '组间休息结束',
      body: '下一组就绪，开始吧。',
      data: { snapset_rest_timer: '1', ...data },
    },
    trigger: null,
  } as unknown as Parameters<typeof parseRestNotificationPayload>[0];
}

const basedSession = {
  id: 'session-1',
  status: 'active',
  sessionExercises: [{ id: 'se-1' }, { id: 'se-2' }],
  skippedExerciseIds: ['se-2'],
};

describe('resolveRestNotificationTarget 智能路由纯函数', () => {
  it('训练进行中且目标动作仍在清单且未标记「本次不做」→ 直达动作记录页', () => {
    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: 'session-1', sessionExerciseId: 'se-1', notificationId: 'n1' },
        activeSession: basedSession,
        currentPathname: '/',
      })
    ).toEqual({ type: 'exercise', sessionId: 'session-1', sessionExerciseId: 'se-1' });
  });

  it('已在同一动作记录页 → 不重复压栈（noop）', () => {
    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: 'session-1', sessionExerciseId: 'se-1', notificationId: 'n1' },
        activeSession: basedSession,
        currentPathname: '/workout/exercise/se-1',
      })
    ).toEqual({ type: 'noop', sessionId: 'session-1', sessionExerciseId: 'se-1' });

    // 带基路径前缀的路径同样识别为同页
    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: 'session-1', sessionExerciseId: 'se-1', notificationId: 'n1' },
        activeSession: basedSession,
        currentPathname: '/(app)/workout/exercise/se-1',
      })
    ).toEqual({ type: 'noop', sessionId: 'session-1', sessionExerciseId: 'se-1' });
  });

  it('训练进行中但目标动作被标记「本次不做」→ 回退当前训练日志页', () => {
    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: 'session-1', sessionExerciseId: 'se-2', notificationId: 'n1' },
        activeSession: basedSession,
        currentPathname: '/',
      })
    ).toEqual({ type: 'workout', sessionId: 'session-1' });
  });

  it('训练进行中但目标动作已从清单删除 → 回退当前训练日志页', () => {
    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: 'session-1', sessionExerciseId: 'se-deleted', notificationId: 'n1' },
        activeSession: basedSession,
        currentPathname: '/workout/exercise/se-deleted',
      })
    ).toEqual({ type: 'workout', sessionId: 'session-1' });
  });

  it('训练进行中但载荷缺少动作 id → 回退当前训练日志页', () => {
    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: 'session-1', sessionExerciseId: null, notificationId: 'n1' },
        activeSession: basedSession,
        currentPathname: '/',
      })
    ).toEqual({ type: 'workout', sessionId: 'session-1' });
  });

  it('训练已结束（无进行中会话 / 非 active 状态）→ 不跳转', () => {
    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: 'session-1', sessionExerciseId: 'se-1', notificationId: 'n1' },
        activeSession: null,
        currentPathname: '/',
      })
    ).toMatchObject({ type: 'none' });

    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: 'session-1', sessionExerciseId: 'se-1', notificationId: 'n1' },
        activeSession: { ...basedSession, status: 'done' },
        currentPathname: '/',
      })
    ).toMatchObject({ type: 'none' });
  });

  it('会话不匹配 → 不跳转', () => {
    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: 'session-other', sessionExerciseId: 'se-1', notificationId: 'n1' },
        activeSession: basedSession,
        currentPathname: '/',
      })
    ).toMatchObject({ type: 'none' });
  });

  it('载荷缺失 / 非休息提醒 → 不跳转', () => {
    expect(
      resolveRestNotificationTarget({
        payload: null,
        activeSession: basedSession,
        currentPathname: '/',
      })
    ).toMatchObject({ type: 'none' });

    expect(
      resolveRestNotificationTarget({
        payload: { sessionId: null, sessionExerciseId: null, notificationId: null },
        activeSession: basedSession,
        currentPathname: '/',
      })
    ).toMatchObject({ type: 'none' });
  });
});

describe('parseRestNotificationPayload 解析 content.data 上下文', () => {
  it('解析 sessionId / sessionExerciseId，缺失回落 null', () => {
    expect(
      parseRestNotificationPayload(
        makeRequest('n1', { sessionId: 'session-1', sessionExerciseId: 'se-1' })
      )
    ).toEqual({ sessionId: 'session-1', sessionExerciseId: 'se-1', notificationId: 'n1' });

    expect(parseRestNotificationPayload(makeRequest('n2'))).toEqual({
      sessionId: null,
      sessionExerciseId: null,
      notificationId: 'n2',
    });

    // 非休息提醒 → null
    expect(
      parseRestNotificationPayload({
        identifier: 'other',
        content: { data: { other: '1' } },
      } as never)
    ).toBeNull();
  });
});

describe('通知点击监听、冷启动消费与去重', () => {
  let responseListeners: ((response: unknown) => void)[];
  let notificationsMock: Record<string, jest.Mock | unknown>;
  let restTimer: typeof import('../services/restTimer');

  beforeEach(() => {
    jest.resetModules();
    responseListeners = [];
    notificationsMock = {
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
      scheduleNotificationAsync: jest.fn(async () => 'scheduled-1'),
      getPresentedNotificationsAsync: jest.fn(async () => []),
      dismissNotificationAsync: jest.fn(async () => undefined),
      addNotificationResponseReceivedListener: jest.fn(
        (listener: (response: unknown) => void) => {
          responseListeners.push(listener);
          return { remove: jest.fn() };
        }
      ),
      getLastNotificationResponseAsync: jest.fn(async () => null),
    };
    jest.doMock('expo-notifications', () => notificationsMock);
    jest.doMock('expo-haptics', () => ({
      ImpactFeedbackStyle: { Light: 'light' },
      NotificationFeedbackType: { Success: 'success' },
      impactAsync: jest.fn(async () => undefined),
      notificationAsync: jest.fn(async () => undefined),
    }));
    jest.doMock('../services/logger', () => ({
      logDiagnostic: jest.fn(async () => undefined),
    }));
    restTimer = require('../services/restTimer') as typeof import('../services/restTimer');
  });

  afterEach(() => {
    jest.dontMock('expo-notifications');
    jest.dontMock('expo-haptics');
    jest.dontMock('../services/logger');
  });

  it('scheduleRestNotification 写入 content.data 的 sessionId / sessionExerciseId', async () => {
    const now = Date.now();
    await restTimer.scheduleRestNotification(now + 60_000, {
      sessionId: 'session-1',
      sessionExerciseId: 'se-1',
    });
    const scheduleMock = notificationsMock.scheduleNotificationAsync as jest.Mock;
    expect(scheduleMock).toHaveBeenCalledTimes(1);
    const request = scheduleMock.mock.calls[0]?.[0];
    expect(request.content.data).toEqual({
      snapset_rest_timer: '1',
      sessionId: 'session-1',
      sessionExerciseId: 'se-1',
    });
  });

  it('点击通知监听回调收到解析后的 { sessionId, sessionExerciseId, notificationId }', () => {
    const tap = jest.fn();
    restTimer.installNotificationResponseListener(tap);

    expect(responseListeners).toHaveLength(1);
    responseListeners[0]({
      notification: {
        date: 1,
        request: makeRequest('n-tap-1', {
          sessionId: 'session-1',
          sessionExerciseId: 'se-1',
        }),
      },
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    });

    expect(tap).toHaveBeenCalledTimes(1);
    expect(tap).toHaveBeenCalledWith({
      sessionId: 'session-1',
      sessionExerciseId: 'se-1',
      notificationId: 'n-tap-1',
    });
  });

  it('非休息通知点击不触发回调和清理', () => {
    const tap = jest.fn();
    restTimer.installNotificationResponseListener(tap);
    responseListeners[0]({
      notification: {
        date: 1,
        request: {
          identifier: 'other-notification',
          content: { data: { other: '1' } },
        },
      },
    });
    expect(tap).not.toHaveBeenCalled();
    expect(notificationsMock.dismissNotificationAsync).not.toHaveBeenCalled();
  });

  it('冷启动 getLastNotificationResponseAsync 兜底返回上下文，并按 notificationId 去重', async () => {
    const getLast = notificationsMock.getLastNotificationResponseAsync as jest.Mock;
    const response = {
      notification: {
        date: 1,
        request: makeRequest('n-cold-1', {
          sessionId: 'session-1',
          sessionExerciseId: 'se-1',
        }),
      },
    };
    getLast.mockResolvedValueOnce(response);
    getLast.mockResolvedValueOnce(response);

    const first = await restTimer.consumeLastRestNotificationResponse();
    expect(first).toEqual({
      sessionId: 'session-1',
      sessionExerciseId: 'se-1',
      notificationId: 'n-cold-1',
    });

    // 同一 notificationId 已消费 → 二次消费返回 null，避免重复跳转
    await expect(restTimer.consumeLastRestNotificationResponse()).resolves.toBeNull();
  });

  it('监听回调已消费的 notificationId 不再被冷启动兜底重复消费', async () => {
    const tap = jest.fn();
    restTimer.installNotificationResponseListener(tap);
    const getLast = notificationsMock.getLastNotificationResponseAsync as jest.Mock;
    const response = {
      notification: {
        date: 1,
        request: makeRequest('n-shared', {
          sessionId: 'session-1',
          sessionExerciseId: 'se-1',
        }),
      },
    };

    responseListeners[0](response);
    expect(tap).toHaveBeenCalledTimes(1);

    getLast.mockResolvedValueOnce(response);
    await expect(restTimer.consumeLastRestNotificationResponse()).resolves.toBeNull();
    expect(tap).toHaveBeenCalledTimes(1);
  });

  it('resetConsumedNotificationResponses 后同一 notificationId 可再次消费', async () => {
    const getLast = notificationsMock.getLastNotificationResponseAsync as jest.Mock;
    const response = {
      notification: {
        date: 1,
        request: makeRequest('n-reset', { sessionId: 'session-1' }),
      },
    };
    getLast.mockResolvedValue(response);
    expect(await restTimer.consumeLastRestNotificationResponse()).not.toBeNull();
    restTimer.resetConsumedNotificationResponses();
    expect(await restTimer.consumeLastRestNotificationResponse()).not.toBeNull();
  });
});
