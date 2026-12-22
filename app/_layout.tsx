import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { logUncaughtError } from '../src/services/logger';
import {
  dismissPresentedRestNotifications,
  logRestForegroundResync,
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
 * M1 路由：首页 / 当前训练日志 / 动作库。
 * 页面自带顶部栏，Stack 不再重复渲染系统 header。
 */
export default function RootLayout() {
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

  // 全 App 唯一一份回前台监听：统一对齐倒计时、记偏差日志并清理残留休息提醒
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        return;
      }
      const before = useWorkoutStore.getState();
      const endTimestamp = before.restEndTimestampMs;
      const remainingBefore = before.remainingRestSeconds;
      tickRestTimer();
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
  }, [tickRestTimer]);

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
