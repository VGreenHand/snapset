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
let scheduledRestEndTimestampMs: number | null = null;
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

/**
 * 通知点击路由载荷：从 `content.data` 中解析出的上下文，用于点击休息结束通知后智能路由。
 */
export interface RestNotificationPayload {
  /** 该休息提醒归属的进行中训练日志 id；空表示无上下文 */
  sessionId: string | null;
  /** 该休息提醒归属的动作快照（session_exercises.id）；空表示无上下文 */
  sessionExerciseId: string | null;
  /** 系统通知标识（用于冷启动响应去重）；空表示无标识 */
  notificationId: string | null;
}

/**
 * 路由判定所需的最小进行中会话与动作快照形状（WorkoutStore 状态直接满足）。
 */
export interface RestNotificationRouteSession {
  id: string;
  status?: string;
  sessionExercises?: readonly { id: string }[];
  skippedExerciseIds?: readonly string[];
}

/**
 * 通知点击路由结果：
 * - `exercise`：训练进行中且目标动作仍在清单且未被标记「本次不做」→ 直达动作记录页；
 * - `workout`：训练进行中但目标动作不可用（缺失 / 已标记本次不做）→ 回退当前训练日志页；
 * - `none`：训练已结束 / 会话不匹配 / 无载荷上下文 → 仅拉起前台不跳转；
 * - `noop`：目标动作页正是当前所在页面，不重复压栈。
 */
export type RestNotificationRoute =
  | { type: 'exercise'; sessionId: string; sessionExerciseId: string }
  | { type: 'workout'; sessionId: string }
  | { type: 'noop'; sessionId: string; sessionExerciseId: string }
  | { type: 'none'; reason: string };

function readStringField(
  source: Record<string, unknown> | undefined,
  key: string
): string | null {
  const value = source?.[key];
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * 从系统通知请求（`Notifications.NotificationRequest` 形态）解析休息提醒载荷上下文。
 * 非休息提醒（缺少 `snapset_rest_timer = '1'` 标记）返回 null。
 */
export function parseRestNotificationPayload(
  request: Notifications.NotificationRequest | null | undefined
): RestNotificationPayload | null {
  if (!request || !isRestTimerRequest(request)) {
    return null;
  }
  const content = request.content as
    | { data?: unknown }
    | null
    | undefined;
  const rawData = content?.data;
  const data =
    rawData != null && typeof rawData === 'object'
      ? (rawData as Record<string, unknown>)
      : undefined;
  return {
    sessionId: readStringField(data, 'sessionId'),
    sessionExerciseId: readStringField(data, 'sessionExerciseId'),
    notificationId:
      readStringField(data, 'notificationId') ??
      (typeof request.identifier === 'string' && request.identifier.trim() !== ''
        ? request.identifier
        : null),
  };
}

/**
 * 纯路由判定（Issue #2）：
 * - 训练已结束（activeSession 为空 / 非进行中）或会话不匹配 → `none`；
 * - 训练进行中且目标动作仍在清单且未标记「本次不做」：
 *   - 当前已在同一动作记录页 → `noop`（不重复压栈）；
 *   - 否则 → `exercise` 直达动作记录页；
 * - 训练进行中但目标动作不可用（缺失 / 被标记「本次不做」）→ `workout` 回退当前训练日志页。
 */
export function resolveRestNotificationTarget(input: {
  payload: RestNotificationPayload | null | undefined;
  activeSession: RestNotificationRouteSession | null | undefined;
  currentPathname: string | null | undefined;
}): RestNotificationRoute {
  const { payload, activeSession, currentPathname } = input;
  const sessionId = payload?.sessionId ?? null;
  if (!sessionId) {
    return { type: 'none', reason: 'missing_payload' };
  }
  if (!activeSession || activeSession.id !== sessionId) {
    return { type: 'none', reason: 'session_not_active' };
  }
  if (activeSession.status != null && activeSession.status !== 'active') {
    return { type: 'none', reason: 'session_not_active' };
  }

  const sessionExerciseId = payload?.sessionExerciseId ?? null;
  if (
    sessionExerciseId &&
    activeSession.sessionExercises?.some(
      (exercise) => exercise.id === sessionExerciseId
    ) &&
    !(activeSession.skippedExerciseIds ?? []).includes(sessionExerciseId)
  ) {
    const current = (currentPathname ?? '').trim();
    if (
      current === `/workout/exercise/${sessionExerciseId}` ||
      current.endsWith(`/workout/exercise/${sessionExerciseId}`)
    ) {
      return { type: 'noop', sessionId, sessionExerciseId };
    }
    return { type: 'exercise', sessionId, sessionExerciseId };
  }

  return { type: 'workout', sessionId };
}

/** 已消费的通知响应 id，避免冷启动兜底重复触发同一通知的跳转 */
const consumedNotificationResponseIds = new Set<string>();

/** 标记某通知响应已消费；返回 true 表示此前已消费过（重复） */
export function markNotificationResponseConsumed(
  notificationId: string
): boolean {
  if (consumedNotificationResponseIds.has(notificationId)) {
    return true;
  }
  consumedNotificationResponseIds.add(notificationId);
  return false;
}

/** 重置已消费通知响应集合（供测试与冷启动重置使用） */
export function resetConsumedNotificationResponses(): void {
  consumedNotificationResponseIds.clear();
}

/** 点击休息结束通知时的回调（在通知清理之后触发；可返回 Promise） */
export type RestNotificationTapHandler = (
  payload: RestNotificationPayload
) => void | Promise<void>;

function handleNotificationResponse(
  response: Notifications.NotificationResponse | null | undefined,
  onRestNotificationTap?: RestNotificationTapHandler
): void {
  const request = response?.notification?.request;
  if (!request) {
    return;
  }
  const payload = parseRestNotificationPayload(request);
  if (!payload) {
    return;
  }
  // 同一通知（热启动监听回调与冷启动兜底可能同时收到）只处理一次
  if (
    payload.notificationId != null &&
    markNotificationResponseConsumed(payload.notificationId)
  ) {
    return;
  }
  if (typeof Notifications.dismissNotificationAsync === 'function') {
    void Notifications.dismissNotificationAsync(request.identifier).catch(
      () => undefined
    );
  }
  void dismissPresentedRestNotifications();
  try {
    void Promise.resolve(onRestNotificationTap?.(payload)).catch(() => undefined);
  } catch {
    // 回调异常不影响通知清理与主流程
  }
}

let latestNotificationTapHandler: RestNotificationTapHandler | undefined;
let notificationResponseListenerInstalled = false;

/**
 * 幂等注册通知点击监听：用户点击休息提醒时主动清除该通知与其余已展示的休息提醒，
 * 并按载荷上下文触发 `onRestNotificationTap` 回调（用于智能路由到动作记录页）。
 * 原生能力缺失或注册失败时静默降级。
 */
export function installNotificationResponseListener(
  onRestNotificationTap?: RestNotificationTapHandler
): void {
  if (onRestNotificationTap) {
    latestNotificationTapHandler = onRestNotificationTap;
  }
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
      handleNotificationResponse(response, latestNotificationTapHandler);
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
      const [current, exactAlarmPermission] = await Promise.all([
        Notifications.getPermissionsAsync(),
        getExactAlarmPermissionState(),
      ]);
      void logDiagnostic('rest_permission_check', {
        granted: isPermissionGranted(current),
        canAskAgain: current.canAskAgain,
        status: current.status,
        exactAlarmPermission,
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

export interface CancelRestNotificationOptions {
  /** 被取消倒计时原定的到期时间戳（毫秒）；用于识别取消的是未到期闹钟还是已超期延迟闹钟 */
  restEndTimestampMs?: number | null;
}

/**
 * 无锁内部实现：取消当前进程记录的通知 + 清理所有带休息标记的遗留通知。
 * 只能在 `enqueue(...)` 队列内调用。
 */
async function cancelRestNotificationsUnlocked(
  options?: CancelRestNotificationOptions
): Promise<void> {
  const pending: Promise<void>[] = [];
  let cancelledCount = 0;
  let targetRestEndTimestampMs: number | null =
    typeof options?.restEndTimestampMs === 'number' &&
    Number.isFinite(options.restEndTimestampMs)
      ? options.restEndTimestampMs
      : scheduledRestEndTimestampMs;
  scheduledRestEndTimestampMs = null;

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
        if (targetRestEndTimestampMs == null) {
          const trigger = request.trigger as
            | { date?: number | Date; value?: number }
            | undefined;
          const rawTriggerDate = trigger?.date ?? trigger?.value;
          const triggerMs =
            rawTriggerDate instanceof Date
              ? rawTriggerDate.getTime()
              : typeof rawTriggerDate === 'number'
                ? rawTriggerDate
                : null;
          if (triggerMs != null && Number.isFinite(triggerMs)) {
            targetRestEndTimestampMs = triggerMs;
          }
        }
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
  const cancelDetail: Record<string, unknown> = { cancelledCount };
  if (
    typeof targetRestEndTimestampMs === 'number' &&
    Number.isFinite(targetRestEndTimestampMs)
  ) {
    const overdueMs = Date.now() - targetRestEndTimestampMs;
    const wasOverdue = overdueMs > 0;
    cancelDetail.targetRestEndTimestampMs = targetRestEndTimestampMs;
    cancelDetail.wasOverdue = wasOverdue;
    cancelDetail.overdueSeconds = wasOverdue ? Math.round(overdueMs / 1000) : 0;
  }
  void logDiagnostic('rest_cancel', cancelDetail);
}

/**
 * 取消当前进程记录的通知 + 清理所有带休息标记的遗留通知。
 * 先撤销待触发的防抖调度，再通过串行队列执行，避免与 `scheduleRestNotification` 并发误杀新通知。
 */
export async function cancelRestNotifications(
  options?: CancelRestNotificationOptions
): Promise<void> {
  clearPendingDebounce();
  return enqueue(() => cancelRestNotificationsUnlocked(options));
}

export interface ScheduleRestNotificationOptions {
  /** 可选防抖时长（毫秒）；连续调整休息时长时仅保留最后一次闹钟调度 */
  debounceMs?: number;
  /** 该休息提醒归属的进行中训练日志 id；写入 `content.data.sessionId`，用于点击后智能路由 */
  sessionId?: string | null;
  /** 该休息提醒归属的动作快照 id；写入 `content.data.sessionExerciseId`，用于点击后直达动作记录页 */
  sessionExerciseId?: string | null;
}

/** 通知 `content.data` 中承载路由上下文的键 */
export interface RestNotificationContext {
  sessionId: string | null;
  sessionExerciseId: string | null;
}

async function scheduleRestNotificationUnlocked(
  restEndTimestampMs: number,
  context?: RestNotificationContext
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
        data: {
          [REST_TIMER_PAYLOAD_KEY]: REST_TIMER_PAYLOAD_VALUE,
          sessionId: context?.sessionId ?? null,
          sessionExerciseId: context?.sessionExerciseId ?? null,
        },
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
    scheduledRestEndTimestampMs = restEndTimestampMs;
    void logDiagnostic('rest_scheduled', {
      notificationId: scheduledNotificationId,
      restEndTimestampMs,
      channelId: Platform.OS === 'android' ? REST_TIMER_CHANNEL_ID : undefined,
    });
  } catch (error: unknown) {
    scheduledNotificationId = null;
    scheduledRestEndTimestampMs = null;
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
  const context: RestNotificationContext = {
    sessionId: options?.sessionId ?? null,
    sessionExerciseId: options?.sessionExerciseId ?? null,
  };
  if (debounceMs > 0) {
    return new Promise<void>((resolve) => {
      pendingDebounceResolve = resolve;
      pendingDebounceTimer = setTimeout(() => {
        pendingDebounceTimer = null;
        const done = pendingDebounceResolve;
        pendingDebounceResolve = null;
        void enqueue(() =>
          scheduleRestNotificationUnlocked(restEndTimestampMs, context)
        ).finally(() => done?.());
      }, debounceMs);
    });
  }

  return enqueue(() =>
    scheduleRestNotificationUnlocked(restEndTimestampMs, context)
  );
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
export async function cancelRestNotification(
  options?: CancelRestNotificationOptions
): Promise<void> {
  clearPendingDebounce();
  return enqueue(async () => {
    try {
      await cancelRestNotificationsUnlocked(options);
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
 * 冷启动兜底：读取 App 因点击休息提醒被唤醒时携带的最近一次通知响应（`getLastNotificationResponseAsync`）。
 * 同一 `notificationId` 已在本进程消费过时返回 null，避免与热启动监听回调重复触发跳转；
 * 非休息提醒、原生能力缺失或调用失败时静默返回 null。
 */
export async function consumeLastRestNotificationResponse(): Promise<RestNotificationPayload | null> {
  try {
    if (
      typeof Notifications.getLastNotificationResponseAsync !== 'function'
    ) {
      return null;
    }
    const response = await Notifications.getLastNotificationResponseAsync();
    const request = response?.notification?.request;
    if (!request) {
      return null;
    }
    const payload = parseRestNotificationPayload(request);
    if (!payload) {
      return null;
    }
    if (
      payload.notificationId != null &&
      markNotificationResponseConsumed(payload.notificationId)
    ) {
      return null;
    }
    if (typeof Notifications.dismissNotificationAsync === 'function') {
      void Notifications.dismissNotificationAsync(request.identifier).catch(
        () => undefined
      );
    }
    void dismissPresentedRestNotifications();
    return payload;
  } catch {
    return null;
  }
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
