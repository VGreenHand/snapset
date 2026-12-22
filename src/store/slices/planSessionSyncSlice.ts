import type { WorkoutSession } from '../../types/domain';
import { getIsoWeekKey, resolveEffectiveWeekState } from '../../domain/plan';
import { withTransactionAsync } from '../../db/database';
import { toLocalDate } from '../../db/ids';
import {
  checkPlanUpdatedForActiveSession as checkPlanUpdatedForActiveSessionRecord,
  listSessionExercises,
  startSessionFromPlan,
  syncActiveSessionFromPlan as syncActiveSessionFromPlanRecord,
  switchSessionWeekType,
  updateSessionExerciseRestSeconds,
  updateSessionExerciseTargets,
} from '../../db/repositories/sessionRepo';
import { listSetsBySession } from '../../db/repositories/setRepo';
import {
  clearRestTimerState,
  getCycleSettings,
  saveCycleSettings,
  setActiveAdhocExerciseIds,
  setActiveSessionId,
  setActiveSkippedExerciseIds,
} from '../../db/repositories/settingsRepo';
import { cancelRestNotification } from '../../services/restTimer';
import { logDiagnostic } from '../../services/logger';
import {
  clearManuallyEditedSetFields,
  deriveEffectiveWeekState,
  getCycleOrder,
  groupSetsBySessionExercise,
  loadExerciseInheritanceContext,
  loadInheritanceBySessionExercise,
  normalizeCycleIndex,
  preferredCycleIndex,
  resolveOverrideWeekTypeId,
  withPreferredCycleIndex,
} from '../workoutStoreHelpers';
import type {
  WorkoutStoreActions,
  WorkoutStoreGet,
  WorkoutStoreSet,
} from '../workoutStoreTypes';

type PlanSessionSyncSliceActions = Pick<
  WorkoutStoreActions,
  | 'startWorkoutFromPlan'
  | 'updateTodayExerciseTargets'
  | 'updateTodayExerciseRestSeconds'
  | 'checkPlanUpdatedForActiveSession'
  | 'syncActiveSessionFromPlan'
  | 'switchActiveSessionWeekType'
>;

export interface PlanSessionSyncSliceDeps {
  /** 共享开练 in-flight 互斥锁（与 startBlankWorkout / startSoloWorkout 共用同一把锁） */
  runExclusiveWorkoutStart: (
    taskFactory: () => Promise<WorkoutSession>
  ) => Promise<WorkoutSession>;
}

export function createPlanSessionSyncSlice(
  set: WorkoutStoreSet,
  get: WorkoutStoreGet,
  deps: PlanSessionSyncSliceDeps
): PlanSessionSyncSliceActions {
  return {
    startWorkoutFromPlan: async (planId, overrideWeekTypeId) =>
      deps.runExclusiveWorkoutStart(async () => {
        // 周期模式开启且新自然周尚未确认时先自动确认当前生效的周类型（持久化 confirmedWeekKey），
        // 避免用户未点确认条直接开练导致确认条滞留且周类型不一致。
        const currentSettings = get().cycleSettings;
        const overrideId = currentSettings.cycleModeEnabled
          ? resolveOverrideWeekTypeId(overrideWeekTypeId, get().weekTypes)
          : null;

        if (overrideId) {
          // 详情页选中的训练周类型与全局当前周类型完全同步后再开练
          await get().setCurrentWeekType(overrideId);
        } else if (currentSettings.cycleModeEnabled && get().needsWeeklyConfirm) {
          const nowWeekKey = getIsoWeekKey(toLocalDate());
          const resolved = resolveEffectiveWeekState(
            withPreferredCycleIndex(currentSettings),
            toLocalDate()
          );
          const order = getCycleOrder(currentSettings);
          const nextIndex =
            order.length > 0
              ? normalizeCycleIndex(order.length, resolved.nextSequenceIndex)
              : Number.isFinite(currentSettings.cycleSequenceIndex)
                ? currentSettings.cycleSequenceIndex
                : preferredCycleIndex(currentSettings, 0);
          await saveCycleSettings({
            currentWeekTypeId: resolved.suggestedWeekTypeId,
            confirmedWeekKey: nowWeekKey,
            cycleIndex: nextIndex,
            cycleSequenceIndex: nextIndex,
          });
          const cycleSettings = await getCycleSettings();
          set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
        }

        const { effectiveWeekTypeId, activePhase } = get();
        const { session, sessionExercises, sets, autoSkippedExerciseIds } =
          await withTransactionAsync(async (db) => {
            const started = await startSessionFromPlan(
              {
                planId,
                weekTypeId: overrideId ?? effectiveWeekTypeId,
                phaseId: activePhase?.id ?? null,
              },
              db
            );
            await setActiveSessionId(started.session.id, db);
            await setActiveSkippedExerciseIds(started.autoSkippedExerciseIds, db);
            await setActiveAdhocExerciseIds([], db);
            // 新训练从干净的倒计时开始，避免上一场的遗留时间戳串场
            await clearRestTimerState(db);
            return started;
          });
        void cancelRestNotification();

        const inheritanceBySessionExercise = await loadInheritanceBySessionExercise({
          session,
          sessionExercises,
          exercises: get().exercises,
          excludeSessionId: session.id,
        });

        clearManuallyEditedSetFields();
        set({
          activeSession: session,
          sessionExercises,
          skippedExerciseIds: autoSkippedExerciseIds,
          setsBySessionExercise: groupSetsBySessionExercise(sets),
          restEndTimestampMs: null,
          restStartTimestamp: null,
          restSessionExerciseId: null,
          remainingRestSeconds: 0,
          inheritanceBySessionExercise,
        });
        await logDiagnostic('workout_started', {
          mode: 'plan',
          sessionId: session.id,
          planId: session.planId,
          weekTypeId: session.weekTypeId,
          exerciseCount: sessionExercises.length,
          setCount: sets.length,
        });
        return session;
      }),

    updateTodayExerciseTargets: async (sessionExerciseId, patch) => {
      const session = get().activeSession;
      if (!session) {
        throw new Error('没有进行中的训练日志');
      }
      const updated = await updateSessionExerciseTargets(sessionExerciseId, patch);
      if (!updated) {
        return;
      }

      const [sessionExercises, sets] = await Promise.all([
        listSessionExercises(session.id),
        listSetsBySession(session.id),
      ]);
      const inheritanceContext = await loadExerciseInheritanceContext({
        sessionExercise: updated,
        session,
        exercises: get().exercises,
        excludeSessionId: session.id,
      });

      set((state) => ({
        sessionExercises,
        setsBySessionExercise: groupSetsBySessionExercise(sets),
        inheritanceBySessionExercise: inheritanceContext
          ? {
              ...state.inheritanceBySessionExercise,
              [sessionExerciseId]: inheritanceContext,
            }
          : state.inheritanceBySessionExercise,
      }));
    },

    updateTodayExerciseRestSeconds: async (sessionExerciseId, restSeconds) => {
      const session = get().activeSession;
      if (!session) {
        return;
      }
      const belongsToActiveSession = get().sessionExercises.some(
        (item) => item.id === sessionExerciseId
      );
      if (!belongsToActiveSession) {
        return;
      }
      const updated = await updateSessionExerciseRestSeconds(
        sessionExerciseId,
        restSeconds
      );
      if (!updated) {
        return;
      }
      set((state) => ({
        sessionExercises: state.sessionExercises.map((item) =>
          item.id === sessionExerciseId ? updated : item
        ),
      }));
      await logDiagnostic('rest_override_updated', {
        sessionId: session.id,
        sessionExerciseId,
        restSeconds: updated.restSeconds,
      });
    },

    checkPlanUpdatedForActiveSession: async () => {
      const session = get().activeSession;
      if (!session) {
        return null;
      }
      try {
        return await checkPlanUpdatedForActiveSessionRecord(session.id);
      } catch (error) {
        await logDiagnostic(
          'plan_sync_check_failed',
          {
            sessionId: session.id,
            error: error instanceof Error ? error.message : String(error),
          },
          'warn'
        );
        return null;
      }
    },

    syncActiveSessionFromPlan: async () => {
      const session = get().activeSession;
      if (!session) {
        return null;
      }
      const result = await syncActiveSessionFromPlanRecord(session.id);
      if (!result) {
        await logDiagnostic(
          'plan_sync_skipped',
          { sessionId: session.id, planId: session.planId },
          'warn'
        );
        return null;
      }
      const inheritanceBySessionExercise = await loadInheritanceBySessionExercise({
        session: result.session,
        sessionExercises: result.sessionExercises,
        exercises: get().exercises,
        excludeSessionId: result.session.id,
      });
      const currentRestExerciseId = get().restSessionExerciseId;
      const nextRestExerciseId =
        currentRestExerciseId &&
        result.sessionExercises.some((item) => item.id === currentRestExerciseId)
          ? currentRestExerciseId
          : null;
      const validSessionExerciseIds = new Set(
        result.sessionExercises.map((item) => item.id)
      );
      const currentSkippedIds = get().skippedExerciseIds;
      const nextSkippedIds = currentSkippedIds.filter((id) =>
        validSessionExerciseIds.has(id)
      );
      set({
        activeSession: result.session,
        sessionExercises: result.sessionExercises,
        skippedExerciseIds: nextSkippedIds,
        setsBySessionExercise: groupSetsBySessionExercise(result.sets),
        inheritanceBySessionExercise,
        restSessionExerciseId: nextRestExerciseId,
      });
      if (nextSkippedIds.length !== currentSkippedIds.length) {
        await setActiveSkippedExerciseIds(nextSkippedIds);
      }
      await logDiagnostic('plan_synced', {
        sessionId: session.id,
        planId: session.planId,
        planUpdatedAt: result.planUpdatedAt,
        summary: result.summary,
      });
      return result;
    },

    switchActiveSessionWeekType: async (newWeekTypeId) => {
      const session = get().activeSession;
      if (!session) {
        throw new Error('没有进行中的训练日志');
      }
      const updated = await switchSessionWeekType(session.id, newWeekTypeId);
      if (!updated) {
        throw new Error(`训练日志不存在：${session.id}`);
      }
      await get().setCurrentWeekType(newWeekTypeId);

      const [sessionExercises, sets] = await Promise.all([
        listSessionExercises(session.id),
        listSetsBySession(session.id),
      ]);
      const inheritanceBySessionExercise = await loadInheritanceBySessionExercise({
        session: updated,
        sessionExercises,
        exercises: get().exercises,
        excludeSessionId: session.id,
      });

      set({
        activeSession: updated,
        sessionExercises,
        setsBySessionExercise: groupSetsBySessionExercise(sets),
        inheritanceBySessionExercise,
      });
    },
  };
}
