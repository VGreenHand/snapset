import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { logDiagnostic } from './logger';

/**
 * 组间休息本地通知 / 震动封装。
 *
 * 约束（docs/PLAN.md §4.2）：
 * - 倒计时唯一事实是落库的 `restEndTimestamp`，这里只负责到点提醒；
 * - 权限被拒、渠道创建失败、调度失败一律静默降级，不阻塞记组、不抛错。
 */

/**
 * Android 通知渠道 id。
 * 从旧渠道 rest-timer 升级到 rest-timer-v2：Android 渠道重要性 / 锁屏可见性创建后不可修改，
 * 升级渠道 id 才能让已安装用户获得 MAX 重要性 + 锁屏 PUBLIC 可见 + 声音震动全开。
 */
export const REST_TIMER_CHANNEL_ID = 'rest-timer-v2';

/** 通知内容里的业务标记，便于重启后清理遗留的旧通知 */
const REST_TIMER_PAYLOAD_KEY = 'snapset_rest_timer';
const REST_TIMER_PAYLOAD_VALUE = '1';

let scheduledNotificationId: string | null = null;
let androidChannelPromise: Promise<void> | null = null;
let permissionPromise: Promise<boolean> | null = null;

/** 串行化通知操作，避免「先取消旧通知、再调度新通知」被并发打乱 */
let notificationQueue: Promise<void> = Promise.resolve();
/** 待触发的防抖调度定时器与 resolver（用于连点 +30s / -30s 合并系统闹钟调用） */
let pendingDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDebounceResolve: (() => void) | null = null;

function clearPendingDebounce(): void {
  if (pendingDebounceTimer != null) {
    clearTimeout(pendingDebounceTimer);
    pendingDebounceTimer = null;
  }
  if (pendingDebounceResolve != null) {
    const resolve = pendingDebounceResolve;
    pendingDebounceResolve = null;
    resolve();
  }
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = notificationQueue.then(task, task);
  notificationQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function installNotificationHandler(): void {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: false,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  } catch {
    // 通知能力不可用（如 Web / 受限环境）时静默降级为前台倒计时
  }
}

installNotificationHandler();

let notificationResponseListenerInstalled = false;

/**
 * 幂等注册通知点击监听：用户点击休息提醒时主动清除该通知与其余已展示的休息提醒，
 * 避免通知栏残留。原生能力缺失或注册失败时静默降级。
 */
export function installNotificationResponseListener(): void {
  if (notificationResponseListenerInstalled) {
    return;
  }
  try {
    if (
      typeof Notifications.addNotificationResponseReceivedListener !== 'function'
    ) {
      return;
    }
    notificationResponseListenerInstalled = true;
    Notifications.addNotificationResponseReceivedListener((response) => {
      const request = response?.notification?.request;
      if (!request || !isRestTimerRequest(request)) {
        return;
      }
      if (typeof Notifications.dismissNotificationAsync === 'function') {
        void Notifications.dismissNotificationAsync(request.identifier).catch(
          () => undefined
        );
      }
      void dismissPresentedRestNotifications();
    });
  } catch {
    // 监听注册失败时不影响倒计时与记组
  }
}

installNotificationResponseListener();

function isPermissionGranted(
  status: Notifications.NotificationPermissionsStatus
): boolean {
  return (
    status.granted ||
    status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  );
}

/** 权限只永久缓存已授权结果；未授权时允许后续（如用户在系统设置授权后）重试 */
async function ensurePermission(): Promise<boolean> {
  if (!permissionPromise) {
    permissionPromise = (async () => {
      const current = await Notifications.getPermissionsAsync();
      void logDiagnostic('rest_permission_check', {
        granted: isPermissionGranted(current),
        canAskAgain: current.canAskAgain,
        status: current.status,
      });
      if (isPermissionGranted(current)) {
        return true;
      }
      if (!current.canAskAgain) {
        void logDiagnostic(
          'rest_permission_denied',
          { reason: 'cannot_ask_again', status: current.status },
          'warn'
        );
        return false;
      }
      const requested = await Notifications.requestPermissionsAsync();
      const granted = isPermissionGranted(requested);
      void logDiagnostic('rest_permission_request', {
        granted,
        canAskAgain: requested.canAskAgain,
        status: requested.status,
      });
      return granted;
    })()
      .catch((error: unknown) => {
        void logDiagnostic(
          'rest_permission_error',
          { error: error instanceof Error ? error.message : String(error) },
          'warn'
        );
        return false;
      })
      .then((granted) => {
        if (!granted) {
          permissionPromise = null;
        }
        return granted;
      });
  }
  return permissionPromise;
}

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  if (!androidChannelPromise) {
    androidChannelPromise = Notifications.setNotificationChannelAsync(
      REST_TIMER_CHANNEL_ID,
      {
        name: '组间休息',
        description: '组间休息到点提醒（高优先级、锁屏可见）',
        importance: Notifications.AndroidImportance.MAX,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
        enableVibrate: true,
        enableLights: true,
        showBadge: false,
      }
    )
      .then(() => {
        void logDiagnostic('rest_channel_ready', {
          channelId: REST_TIMER_CHANNEL_ID,
          importance: 'MAX',
          lockscreenVisibility: 'PUBLIC',
        });
      })
      .catch((error: unknown) => {
        void logDiagnostic(
          'rest_channel_failed',
          {
            channelId: REST_TIMER_CHANNEL_ID,
            error: error instanceof Error ? error.message : String(error),
          },
          'warn'
        );
        androidChannelPromise = null;
      });
  }
  return androidChannelPromise;
}

function isRestTimerRequest(
  request: Notifications.NotificationRequest | null | undefined
): boolean {
  return (
    request?.content?.data?.[REST_TIMER_PAYLOAD_KEY] === REST_TIMER_PAYLOAD_VALUE
  );
}

/**
 * 清理系统通知栏里已展示的休息提醒（仅匹配业务标记，忽略其他通知）。
 * 原生能力缺失或单条取消失败时静默忽略，不抛错。
 */
export async function dismissPresentedRestNotifications(): Promise<void> {
  try {
    if (typeof Notifications.getPresentedNotificationsAsync !== 'function') {
      return;
    }
    if (typeof Notifications.dismissNotificationAsync !== 'function') {
      return;
    }
    const presented = await Notifications.getPresentedNotificationsAsync();
    const pending: Promise<void>[] = [];
    for (const notification of presented) {
      const request = notification?.request;
      if (!request || !isRestTimerRequest(request)) {
        continue;
      }
      pending.push(
        Notifications.dismissNotificationAsync(request.identifier).catch(
          () => undefined
        )
      );
    }
    await Promise.all(pending);
  } catch {
    // 查询或清理已展示通知失败时静默降级
  }
}

/**
 * 无锁内部实现：取消当前进程记录的通知 + 清理所有带休息标记的遗留通知。
 * 只能在 `enqueue(...)` 队列内调用。
 */
async function cancelRestNotificationsUnlocked(): Promise<void> {
  const pending: Promise<void>[] = [];
  let cancelledCount = 0;

  if (scheduledNotificationId) {
    const id = scheduledNotificationId;
    scheduledNotificationId = null;
    cancelledCount += 1;
    pending.push(
      Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined)
    );
  }

  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const request of scheduled) {
      if (isRestTimerRequest(request)) {
        cancelledCount += 1;
        pending.push(
          Notifications.cancelScheduledNotificationAsync(
            request.identifier
          ).catch(() => undefined)
        );
      }
    }
  } catch {
    // 查询失败时至少已尝试取消内存中的 id
  }

  await Promise.all(pending);
  await dismissPresentedRestNotifications();
  void logDiagnostic('rest_cancel', { cancelledCount });
}

/**
 * 取消当前进程记录的通知 + 清理所有带休息标记的遗留通知。
 * 先撤销待触发的防抖调度，再通过串行队列执行，避免与 `scheduleRestNotification` 并发误杀新通知。
 */
export async function cancelRestNotifications(): Promise<void> {
  clearPendingDebounce();
  return enqueue(cancelRestNotificationsUnlocked);
}

export interface ScheduleRestNotificationOptions {
  /** 可选防抖时长（毫秒）；连续调整休息时长时仅保留最后一次闹钟调度 */
  debounceMs?: number;
}

async function scheduleRestNotificationUnlocked(
  restEndTimestampMs: number
): Promise<void> {
  try {
    await cancelRestNotificationsUnlocked();
  } catch (error: unknown) {
    // 取消失败不阻断后续调度
    void logDiagnostic(
      'rest_cancel_failed',
      { error: error instanceof Error ? error.message : String(error) },
      'warn'
    );
  }

  // 取消 / 请求权限期间可能已经到点，不再补发过期提醒
  if (restEndTimestampMs <= Date.now()) {
    void logDiagnostic('rest_schedule_skipped', {
      reason: 'already_expired',
      restEndTimestampMs,
    });
    return;
  }

  const secondsUntil = Math.max(
    0,
    Math.round((restEndTimestampMs - Date.now()) / 1000)
  );
  void logDiagnostic('rest_schedule', {
    restEndTimestampMs,
    secondsUntil,
    channelId: Platform.OS === 'android' ? REST_TIMER_CHANNEL_ID : undefined,
  });

  try {
    await ensureAndroidChannel();
    const granted = await ensurePermission();
    if (!granted || restEndTimestampMs <= Date.now()) {
      void logDiagnostic(
        'rest_schedule_skipped',
        {
          reason: granted ? 'expired_during_permission' : 'permission_not_granted',
          restEndTimestampMs,
        },
        'warn'
      );
      return;
    }

    scheduledNotificationId = await Notifications.scheduleNotificationAsync({
      content: {
        title: '组间休息结束',
        body: '下一组就绪，开始吧。',
        sound: 'default',
        autoDismiss: true,
        data: { [REST_TIMER_PAYLOAD_KEY]: REST_TIMER_PAYLOAD_VALUE },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: restEndTimestampMs,
        channelId:
          Platform.OS === 'android' ? REST_TIMER_CHANNEL_ID : undefined,
        // Android 走 AlarmManager.setAlarmClock()，避免 Doze / 厂商省电延迟
        delivery: 'alarmClock',
      },
    });
    void logDiagnostic('rest_scheduled', {
      notificationId: scheduledNotificationId,
      restEndTimestampMs,
      channelId: Platform.OS === 'android' ? REST_TIMER_CHANNEL_ID : undefined,
    });
  } catch (error: unknown) {
    scheduledNotificationId = null;
    void logDiagnostic(
      'rest_schedule_failed',
      {
        restEndTimestampMs,
        error: error instanceof Error ? error.message : String(error),
      },
      'warn'
    );
  }
}

/**
 * 先取消旧定时通知，再按 `restEndTimestampMs` 调度新通知。
 * 支持 `debounceMs` 合并连续调整（如连点 +30s / -30s）；已过期、权限被拒或调度失败时静默返回。
 */
export async function scheduleRestNotification(
  restEndTimestampMs: number,
  options?: ScheduleRestNotificationOptions
): Promise<void> {
  if (!Number.isFinite(restEndTimestampMs)) {
    return;
  }

  clearPendingDebounce();

  const debounceMs = options?.debounceMs ?? 0;
  if (debounceMs > 0) {
    return new Promise<void>((resolve) => {
      pendingDebounceResolve = resolve;
      pendingDebounceTimer = setTimeout(() => {
        pendingDebounceTimer = null;
        const done = pendingDebounceResolve;
        pendingDebounceResolve = null;
        void enqueue(() => scheduleRestNotificationUnlocked(restEndTimestampMs)).finally(
          () => done?.()
        );
      }, debounceMs);
    });
  }

  return enqueue(() => scheduleRestNotificationUnlocked(restEndTimestampMs));
}

/** Android 精确闹钟权限状态（未知用于非 Android / 原生能力缺失 / 测试 mock 缺失兜底） */
export type ExactAlarmPermissionState = 'granted' | 'denied' | 'unknown';

function mapExactAlarmPermissionResponse(
  response: unknown
): ExactAlarmPermissionState {
  if (response == null || typeof response !== 'object') {
    return 'unknown';
  }
  const candidate = response as { granted?: unknown; status?: unknown };
  if (candidate.granted === true || candidate.status === 'granted') {
    return 'granted';
  }
  if (
    candidate.granted === false ||
    candidate.status === 'denied' ||
    candidate.status === 'undetermined'
  ) {
    return 'denied';
  }
  return 'unknown';
}

/**
 * 查询 Android 精确闹钟授权状态。
 * 非 Android、原生方法缺失或调用失败时安全降级为 unknown，不抛错。
 */
export async function getExactAlarmPermissionState(): Promise<ExactAlarmPermissionState> {
  if (Platform.OS !== 'android') {
    return 'unknown';
  }
  try {
    if (typeof Notifications.getExactAlarmPermissionsAsync !== 'function') {
      return 'unknown';
    }
    const response = await Notifications.getExactAlarmPermissionsAsync();
    return mapExactAlarmPermissionResponse(response);
  } catch (error: unknown) {
    void logDiagnostic(
      'exact_alarm_permission_check_failed',
      { error: error instanceof Error ? error.message : String(error) },
      'warn'
    );
    return 'unknown';
  }
}

/**
 * 申请 Android 精确闹钟权限（打开系统精确闹钟授权页，返回后 resolve 当前授权结果）。
 * 非 Android、原生方法缺失或调用失败时返回 unknown，由调用方兜底跳系统应用设置。
 */
export async function requestExactAlarmPermissionState(): Promise<ExactAlarmPermissionState> {
  if (Platform.OS !== 'android') {
    return 'unknown';
  }
  try {
    if (typeof Notifications.requestExactAlarmPermissionsAsync !== 'function') {
      return 'unknown';
    }
    const response = await Notifications.requestExactAlarmPermissionsAsync();
    const state = mapExactAlarmPermissionResponse(response);
    void logDiagnostic('exact_alarm_permission_request', { state });
    return state;
  } catch (error: unknown) {
    void logDiagnostic(
      'exact_alarm_permission_request_failed',
      { error: error instanceof Error ? error.message : String(error) },
      'warn'
    );
    return 'unknown';
  }
}

/** 取消休息提醒；失败静默 */
export async function cancelRestNotification(): Promise<void> {
  clearPendingDebounce();
  return enqueue(async () => {
    try {
      await cancelRestNotificationsUnlocked();
    } catch (error: unknown) {
      // 静默降级
      void logDiagnostic(
        'rest_cancel_failed',
        { error: error instanceof Error ? error.message : String(error) },
        'warn'
      );
    }
  });
}

/**
 * 回到前台 / 重新聚焦时按时间戳对齐后的偏差诊断：
 * 记录对齐前后剩余秒数与按时间戳计算的期望值之差。
 */
export async function logRestForegroundResync(input: {
  restEndTimestampMs: number | null;
  remainingBefore: number;
  remainingAfter: number;
  nowMs?: number;
}): Promise<void> {
  const nowMs = input.nowMs ?? Date.now();
  const expectedRemainingSeconds =
    input.restEndTimestampMs == null
      ? 0
      : Math.max(0, Math.ceil((input.restEndTimestampMs - nowMs) / 1000));
  await logDiagnostic('rest_foreground_resync', {
    restEndTimestampMs: input.restEndTimestampMs,
    remainingBefore: input.remainingBefore,
    remainingAfter: input.remainingAfter,
    expectedRemainingSeconds,
    deviationSeconds: input.remainingAfter - expectedRemainingSeconds,
  });
}

/** 轻触反馈；用于 +30s / 结束休息等即时操作 */
export async function triggerLightHaptic(): Promise<void> {
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // 设备不支持震动时静默降级
  }
}

/** 成功反馈；用于完成一组 / 倒计时到点 */
export async function triggerSuccessHaptic(): Promise<void> {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // 设备不支持震动时静默降级
  }
}
