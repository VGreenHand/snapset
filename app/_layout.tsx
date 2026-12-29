import { useEffect, useRef } from 'react';
import { Stack, usePathname, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { logUncaughtError } from '../src/services/logger';
import {
  consumeLastRestNotificationResponse,
  dismissPresentedRestNotifications,
  installNotificationResponseListener,
  logRestForegroundResync,
  resolveRestNotificationTarget,
  type RestNotificationPayload,
} from '../src/services/restTimer';
import { useWorkoutStore } from '../src/store/workoutStore';
import { colors } from '../src/ui/theme';

type GlobalErrorHandler = (error: Error, isFatal?: boolean) => void;

interface ErrorUtilsLike {
  getGlobalHandler?: () => GlobalErrorHandler;
  setGlobalHandler?: (handler: GlobalErrorHandler) => void;
}

type GlobalWithErrorUtils = typeof globalThis & {
  ErrorUtils?: ErrorUtilsLike;
  __snapsetGlobalErrorLoggerInstalled?: boolean;
};

/**
 * 全局未捕获 JS 错误接入本地诊断日志（严格脱敏、静默失败），
 * 并继续转交给原有全局处理函数，不吞掉原行为。
 */
function installGlobalErrorLogger(): void {
  try {
    const globalObject = globalThis as GlobalWithErrorUtils;
    if (globalObject.__snapsetGlobalErrorLoggerInstalled) {
      return;
    }
    const errorUtils = globalObject.ErrorUtils;
    if (!errorUtils?.setGlobalHandler) {
      return;
    }
    const previousHandler = errorUtils.getGlobalHandler?.();
    errorUtils.setGlobalHandler((error, isFatal) => {
      void logUncaughtError(error, isFatal ? 'global_fatal' : 'global');
      if (previousHandler) {
        previousHandler(error, isFatal);
      }
    });
    globalObject.__snapsetGlobalErrorLoggerInstalled = true;
  } catch {
    // 全局错误日志接入失败时静默降级，不影响启动
  }
}

installGlobalErrorLogger();

/**
 * 根路由栈：`(tabs)` 四主标签页 + 训练日志 / 二级动作记录 / 动作库 / 训练计划与统计详情页。
 * 页面自带顶部栏，Stack 不再重复渲染系统 header。
 */
export default function RootLayout() {
  const router = useRouter();
  const pathname = usePathname();
  const currentPathnameRef = useRef(pathname);
  currentPathnameRef.current = pathname;

  const remainingRestSeconds = useWorkoutStore(
    (state) => state.remainingRestSeconds
  );
  const tickRestTimer = useWorkoutStore((state) => state.tickRestTimer);
  const restActive = remainingRestSeconds > 0;

  // 全 App 唯一一份组间倒计时 ticker：只按时间戳重算，不写库
  useEffect(() => {
    if (!restActive) {
      return;
    }
    const interval = setInterval(() => tickRestTimer(), 1000);
    return () => clearInterval(interval);
  }, [restActive, tickRestTimer]);

  // 休息结束通知点击后的智能路由（Issue #2）：
  // 先确保未活跃超时检查已执行，再按最新 activeSession + 当前路径决定跳转目标。
  const handleRestNotificationTap = useRef<
    (payload: RestNotificationPayload) => Promise<void>
  >(async () => undefined);
  handleRestNotificationTap.current = async (
    payload: RestNotificationPayload
  ) => {
    try {
      const state = useWorkoutStore.getState();
      const autoHandled = await state.checkAndHandleInactivityTimeout();
      if (autoHandled && currentPathnameRef.current.startsWith('/workout/')) {
        router.replace('/(tabs)');
        return;
      }
      const latest = useWorkoutStore.getState();
      const target = resolveRestNotificationTarget({
        payload,
        activeSession: latest.activeSession
          ? {
              id: latest.activeSession.id,
              status: latest.activeSession.status,
              sessionExercises: latest.sessionExercises,
              skippedExerciseIds: latest.skippedExerciseIds,
            }
          : null,
        currentPathname: currentPathnameRef.current,
      });
      // 训练已结束 / 会话不匹配 / 目标动作页已是当前页：不跳转，仅拉起前台
      if (target.type === 'none' || target.type === 'noop') {
        return;
      }
      if (target.type === 'exercise') {
        router.push(`/workout/exercise/${target.sessionExerciseId}`);
        return;
      }
      const workoutPath = `/workout/${target.sessionId}`;
      if (
        currentPathnameRef.current === workoutPath ||
        currentPathnameRef.current.endsWith(workoutPath)
      ) {
        return;
      }
      router.push(workoutPath);
    } catch {
      // 通知路由失败静默降级：仅拉起前台，不影响训练主流程
    }
  };

  // 注册 / 更新通知点击监听回调，并将最新回调挂到全局，供已安装的监听器调用
  useEffect(() => {
    installNotificationResponseListener((payload) => {
      void handleRestNotificationTap.current(payload);
    });
  }, []);

  // 冷启动兜底：bootstrap 完成后消费最近一次通知响应并执行跳转
  useEffect(() => {
    let cancelled = false;
    const consumeOnce = async () => {
      if (cancelled) {
        return;
      }
      const payload = await consumeLastRestNotificationResponse();
      if (!payload || cancelled) {
        return;
      }
      await handleRestNotificationTap.current(payload);
    };
    if (useWorkoutStore.getState().initialized) {
      void consumeOnce();
      return;
    }
    const unsubscribe = useWorkoutStore.subscribe((state) => {
      if (state.initialized) {
        unsubscribe();
        void consumeOnce();
      }
    });
    return () => {
      cancelled = true;
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, []);

  // 全 App 唯一一份回前台监听：统一对齐倒计时、记偏差日志并清理残留休息提醒；
  // 回到前台时先执行未活跃超时检查（Issue #4），避免长时间挂起的进行中训练日志继续残留。
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        return;
      }
      const before = useWorkoutStore.getState();
      const endTimestamp = before.restEndTimestampMs;
      const remainingBefore = before.remainingRestSeconds;
      tickRestTimer();
      void before.checkAndHandleInactivityTimeout().then((handled) => {
        if (handled && currentPathnameRef.current.startsWith('/workout/')) {
          router.replace('/(tabs)');
        }
      });
      const after = useWorkoutStore.getState();
      if (endTimestamp != null) {
        void logRestForegroundResync({
          restEndTimestampMs: endTimestamp,
          remainingBefore,
          remainingAfter: after.remainingRestSeconds,
        });
      }
      if (
        after.restEndTimestampMs == null ||
        after.restEndTimestampMs <= Date.now()
      ) {
        void dismissPresentedRestNotifications();
      }
    });
    return () => {
      subscription.remove();
    };
  }, [router, tickRestTimer]);

  return (
    <SafeAreaProvider>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
          animationTypeForReplace: 'pop',
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="workout/[id]" />
        <Stack.Screen name="workout/exercise/[sessionExerciseId]" />
        <Stack.Screen name="exercises" />
        <Stack.Screen name="plans/index" />
        <Stack.Screen name="plans/[id]" />
        <Stack.Screen name="stats/index" />
        <Stack.Screen name="stats/exercise/[id]" />
      </Stack>
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}
