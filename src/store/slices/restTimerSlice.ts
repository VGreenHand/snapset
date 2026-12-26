import {
  adjustRestTimestamp,
  computeRemainingRestSeconds,
  retargetRestTimestamp,
  REST_EXTEND_SECONDS,
} from '../../domain/workout';
import {
  clearRestTimerState,
  setRestTimerState,
} from '../../db/repositories/settingsRepo';
import {
  cancelRestNotification,
  cancelRestNotifications,
  scheduleRestNotification,
  triggerLightHaptic,
  triggerSuccessHaptic,
} from '../../services/restTimer';
import { logDiagnostic } from '../../services/logger';
import { REST_NOTIFICATION_DEBOUNCE_MS } from '../workoutStoreHelpers';
import type {
  WorkoutStoreActions,
  WorkoutStoreGet,
  WorkoutStoreSet,
} from '../workoutStoreTypes';

type RestTimerSliceActions = Pick<
  WorkoutStoreActions,
  'extendRest' | 'adjustRest' | 'setRestDuration' | 'skipRest' | 'tickRestTimer'
>;

export function createRestTimerSlice(
  set: WorkoutStoreSet,
  get: WorkoutStoreGet
): RestTimerSliceActions {
  return {
    extendRest: async (addSeconds = REST_EXTEND_SECONDS) => {
      await get().adjustRest(addSeconds);
    },

    adjustRest: async (deltaSeconds) => {
      const nowMs = Date.now();
      const restEndTimestampMs = adjustRestTimestamp(
        get().restEndTimestampMs,
        deltaSeconds,
        nowMs
      );

      if (restEndTimestampMs === null) {
        await clearRestTimerState();
        set({
          restEndTimestampMs: null,
          restStartTimestamp: null,
          restSessionExerciseId: null,
          remainingRestSeconds: 0,
        });
        void cancelRestNotification();
        void triggerLightHaptic();
        await logDiagnostic('rest_adjust', {
          deltaSeconds,
          cleared: true,
        });
        return;
      }

      const sessionId = get().activeSession?.id ?? null;
      const restStartTimestamp = get().restStartTimestamp;
      const restSessionExerciseId = get().restSessionExerciseId;
      await setRestTimerState({
        restEndTimestamp: restEndTimestampMs,
        restStartTimestamp,
        restSessionId: sessionId,
        restSessionExerciseId,
      });
      set({
        restEndTimestampMs,
        remainingRestSeconds: computeRemainingRestSeconds(
          restEndTimestampMs,
          nowMs
        ),
      });

      void triggerLightHaptic();
      void scheduleRestNotification(restEndTimestampMs, {
        debounceMs: REST_NOTIFICATION_DEBOUNCE_MS,
        sessionId,
        sessionExerciseId: restSessionExerciseId,
      });
      await logDiagnostic('rest_adjust', {
        deltaSeconds,
        restEndTimestampMs,
        restSessionExerciseId,
        cleared: false,
      });
    },

    setRestDuration: async (seconds) => {
      if (!Number.isFinite(seconds)) {
        return;
      }
      if (seconds <= 0) {
        await clearRestTimerState();
        set({
          restEndTimestampMs: null,
          restStartTimestamp: null,
          restSessionExerciseId: null,
          remainingRestSeconds: 0,
        });
        void cancelRestNotification();
        void triggerLightHaptic();
        await logDiagnostic('rest_duration_set', { seconds, cleared: true });
        return;
      }
      const normalizedSeconds = Math.max(1, Math.round(seconds));
      // 大屏快捷时长同步写回当前触发休息的动作快照，使同动作后续组跟随。
      const triggerSessionExerciseId = get().restSessionExerciseId;
      if (triggerSessionExerciseId) {
        await get().updateTodayExerciseRestSeconds(
          triggerSessionExerciseId,
          normalizedSeconds
        );
      }
      const nowMs = Date.now();
      const restStartTimestamp = get().restStartTimestamp;
      const restEndTimestampMs = retargetRestTimestamp(
        restStartTimestamp,
        normalizedSeconds,
        nowMs
      );
      if (restEndTimestampMs === null) {
        await clearRestTimerState();
        set({
          restEndTimestampMs: null,
          restStartTimestamp: null,
          restSessionExerciseId: null,
          remainingRestSeconds: 0,
        });
        void cancelRestNotification();
        void triggerLightHaptic();
        await logDiagnostic('rest_duration_set', {
          seconds: normalizedSeconds,
          restSessionExerciseId: triggerSessionExerciseId,
          cleared: true,
        });
        return;
      }
      const sessionId = get().activeSession?.id ?? null;
      await setRestTimerState({
        restEndTimestamp: restEndTimestampMs,
        restStartTimestamp,
        restSessionId: sessionId,
        restSessionExerciseId: triggerSessionExerciseId,
      });
      set({
        restEndTimestampMs,
        remainingRestSeconds: computeRemainingRestSeconds(restEndTimestampMs, nowMs),
      });
      void triggerLightHaptic();
      void scheduleRestNotification(restEndTimestampMs, {
        debounceMs: REST_NOTIFICATION_DEBOUNCE_MS,
        sessionId,
        sessionExerciseId: triggerSessionExerciseId,
      });
      await logDiagnostic('rest_duration_set', {
        seconds: normalizedSeconds,
        restEndTimestampMs,
        restSessionExerciseId: triggerSessionExerciseId,
        cleared: false,
      });
    },

    skipRest: async () => {
      await clearRestTimerState();
      set({
        restEndTimestampMs: null,
        restStartTimestamp: null,
        restSessionExerciseId: null,
        remainingRestSeconds: 0,
      });
      void triggerLightHaptic();
      void cancelRestNotification();
      await logDiagnostic('rest_ended', { reason: 'manual' });
    },

    tickRestTimer: () => {
      const currentEndMs = get().restEndTimestampMs;
      if (currentEndMs == null) {
        return;
      }
      const remainingRestSeconds = computeRemainingRestSeconds(currentEndMs);
      if (remainingRestSeconds === 0) {
        set({
          restEndTimestampMs: null,
          restStartTimestamp: null,
          restSessionExerciseId: null,
          remainingRestSeconds: 0,
        });
        void clearRestTimerState();
        void triggerSuccessHaptic();
        // 前台自然归零后主动取消已调度的系统通知，避免迟到的通知补响
        void cancelRestNotifications();
        void logDiagnostic('rest_ended', { reason: 'timer_elapsed' });
        return;
      }
      if (remainingRestSeconds !== get().remainingRestSeconds) {
        set({ remainingRestSeconds });
      }
    },
  };
}
