import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

/**
 * 组间休息本地通知 / 震动封装。
 *
 * 约束（docs/PLAN.md §4.2）：
 * - 倒计时唯一事实是落库的 `restEndTimestamp`，这里只负责到点提醒；
 * - 权限被拒、渠道创建失败、调度失败一律静默降级，不阻塞记组、不抛错。
 */

/** Android 通知渠道 id */
export const REST_TIMER_CHANNEL_ID = 'rest-timer';

/** 通知内容里的业务标记，便于重启后清理遗留的旧通知 */
const REST_TIMER_PAYLOAD_KEY = 'snapset_rest_timer';
const REST_TIMER_PAYLOAD_VALUE = '1';

let scheduledNotificationId: string | null = null;
let androidChannelPromise: Promise<void> | null = null;
let permissionPromise: Promise<boolean> | null = null;

/** 串行化通知操作，避免「先取消旧通知、再调度新通知」被并发打乱 */
let notificationQueue: Promise<void> = Promise.resolve();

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
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  } catch {
    // 通知能力不可用（如 Web / 受限环境）时静默降级为前台倒计时
  }
}

installNotificationHandler();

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
      if (isPermissionGranted(current)) {
        return true;
      }
      if (!current.canAskAgain) {
        return false;
      }
      const requested = await Notifications.requestPermissionsAsync();
      return isPermissionGranted(requested);
    })()
      .catch(() => false)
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
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
        enableVibrate: true,
        showBadge: false,
      }
    )
      .then(() => undefined)
      .catch(() => {
        androidChannelPromise = null;
      });
  }
  return androidChannelPromise;
}

function isRestTimerRequest(
  request: Notifications.NotificationRequest
): boolean {
  return (
    request.content.data?.[REST_TIMER_PAYLOAD_KEY] === REST_TIMER_PAYLOAD_VALUE
  );
}

/**
 * 取消当前进程记录的通知 + 清理所有带休息标记的遗留通知。
 * 杀进程后内存里的 id 会丢失，因此必须回查系统里已调度的通知。
 */
async function cancelRestNotifications(): Promise<void> {
  const pending: Promise<void>[] = [];

  if (scheduledNotificationId) {
    const id = scheduledNotificationId;
    scheduledNotificationId = null;
    pending.push(
      Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined)
    );
  }

  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const request of scheduled) {
      if (isRestTimerRequest(request)) {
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
}

/**
 * 先取消旧定时通知，再按 `restEndTimestampMs` 调度新通知。
 * 已过期、权限被拒或调度失败时静默返回，不抛错。
 */
export async function scheduleRestNotification(
  restEndTimestampMs: number
): Promise<void> {
  if (!Number.isFinite(restEndTimestampMs)) {
    return;
  }

  return enqueue(async () => {
    try {
      await cancelRestNotifications();
    } catch {
      // 取消失败不阻断后续调度
    }

    // 取消 / 请求权限期间可能已经到点，不再补发过期提醒
    if (restEndTimestampMs <= Date.now()) {
      return;
    }

    try {
      await ensureAndroidChannel();
      const granted = await ensurePermission();
      if (!granted || restEndTimestampMs <= Date.now()) {
        return;
      }

      scheduledNotificationId = await Notifications.scheduleNotificationAsync({
        content: {
          title: '组间休息结束',
          body: '下一组就绪，开始吧。',
          sound: 'default',
          data: { [REST_TIMER_PAYLOAD_KEY]: REST_TIMER_PAYLOAD_VALUE },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: restEndTimestampMs,
          channelId:
            Platform.OS === 'android' ? REST_TIMER_CHANNEL_ID : undefined,
        },
      });
    } catch {
      scheduledNotificationId = null;
    }
  });
}

/** 取消休息提醒；失败静默 */
export async function cancelRestNotification(): Promise<void> {
  return enqueue(async () => {
    try {
      await cancelRestNotifications();
    } catch {
      // 静默降级
    }
  });
}

/** 轻触反馈；用于 +30s / 跳过等即时操作 */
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
