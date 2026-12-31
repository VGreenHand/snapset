import { create } from 'zustand';

import type { WorkoutSession, WorkoutSet } from '../types/domain';
import {
  computeRemainingRestSeconds,
  computeFollowForwardUpdates,
  DEFAULT_INACTIVITY_TIMEOUT_MINUTES,
  evaluateSessionInactivityTimeout,
  getRestDurationSeconds,
} from '../domain/workout';
import { getDatabase, withTransactionAsync } from '../db/database';
import { WEEK_TYPE_IDS } from '../db/schema';
import { createExercise, listExercises } from '../db/repositories/exerciseRepo';
import {
  addSessionExercise,
  countCompletedSets,
  createSession,
  discardSession,
  finishSession,
  getLastCompletedSetTimestamp,
  getSessionById,
  listRecentSessions,
  listSessionExercises,
  softDeleteSession,
} from '../db/repositories/sessionRepo';
import {
  addSet as addSetRecord,
  deleteSet as deleteSetRecord,
  listSetsBySession,
  toggleSetWarmup as toggleSetWarmupRecord,
  updateSet,
  updateSetsBatch,
  type SetBatchUpdate,
  type SetUpdate,
} from '../db/repositories/setRepo';
import {
  clearRestTimerState,
  getActiveAdhocExerciseIds,
  getActiveSkippedExerciseIds,
  getRestTimerState,
  normalizeInactivityTimeoutMinutes,
  setActiveAdhocExerciseIds,
  setActiveSkippedExerciseIds,
  setActiveSessionId,
  setInactivityTimeoutMinutes as setInactivityTimeoutMinutesSetting,
  setRestTimerState,
} from '../db/repositories/settingsRepo';
import {
  cancelRestNotification,
  cancelRestNotifications,
  getExactAlarmPermissionState,
  scheduleRestNotification,
  triggerSuccessHaptic,
} from '../services/restTimer';
import {
  getColdStartElapsedMs,
  logColdStart,
  logDiagnostic,
} from '../services/logger';
import {
  clearManuallyEditedSetFields,
  DEFAULT_CYCLE_SETTINGS,
  findSet,
  groupSetsBySessionExercise,
  loadExerciseInheritanceContext,
  loadInheritanceBySessionExercise,
  manuallyEditedFieldsBySetId,
  markSetFieldEdited,
  readStoreSnapshotFromDatabase,
  removeSet,
  upsertSet,
} from './workoutStoreHelpers';
import type {
  WorkoutStore,
  WorkoutStoreActions,
  WorkoutStoreState,
} from './workoutStoreTypes';
import { createRestTimerSlice } from './slices/restTimerSlice';
import { createCycleAndPlanSlice } from './slices/cycleAndPlanSlice';
import { createPlanSessionSyncSlice } from './slices/planSessionSyncSlice';

export type { WorkoutStore, WorkoutStoreActions, WorkoutStoreState };

/**
 * 训练记录会话 Store（Zustand）。
 *
 * 两条硬约束：
 * - 每次记组 / 改组都先走 Repository 事务落盘，成功后才回写内存，保证强杀不丢（docs/PLAN.md §4.2）；
 * - 倒计时唯一事实是 `app_settings.rest_end_timestamp`，内存里的剩余秒数只由时间戳重算，
 *   不做累计计时，因此退后台 / 重启都能对齐（ADR 0002）。
 */

/** `bootstrap()` 去重，避免 React 重复挂载时并发打开数据库 */
let bootstrapPromise: Promise<void> | null = null;
/** 开练动作 in-flight 防重锁，防止连点并发建出多份进行中训练日志（三入口共享） */
let startingWorkoutPromise: Promise<WorkoutSession> | null = null;
/** 单组完成 in-flight 防重锁，避免同一组并发重复提交 */
const completingSetIds = new Set<string>();

const initialState: WorkoutStoreState = {
  initialized: false,
  dbOpenMs: null,
  exercises: [],
  recentSessions: [],
  activeSession: null,
  sessionExercises: [],
  skippedExerciseIds: [],
  inactivityTimeoutMinutes: DEFAULT_INACTIVITY_TIMEOUT_MINUTES,
  lastAutoFinishNotice: null,
  setsBySessionExercise: {},
  restEndTimestampMs: null,
  restStartTimestamp: null,
  restSessionExerciseId: null,
  remainingRestSeconds: 0,
  plans: [],
  archivedPlans: [],
  weekTypes: [],
  cycleSettings: DEFAULT_CYCLE_SETTINGS,
  customCyclePresets: [],
  effectiveWeekTypeId: WEEK_TYPE_IDS.plain,
  suggestedWeekTypeId: WEEK_TYPE_IDS.plain,
  needsWeeklyConfirm: false,
  activePhase: null,
  inheritanceBySessionExercise: {},
  autoOpenRestModal: false,
};

export const useWorkoutStore = create<WorkoutStore>()((set, get) => {
  const runExclusiveWorkoutStart = async (
    taskFactory: () => Promise<WorkoutSession>
  ): Promise<WorkoutSession> => {
    const existing = get().activeSession;
    if (existing) {
      return existing;
    }
    if (startingWorkoutPromise) {
      return startingWorkoutPromise;
    }
    const task = taskFactory();
    startingWorkoutPromise = task;
    try {
      return await task;
    } finally {
      if (startingWorkoutPromise === task) {
        startingWorkoutPromise = null;
      }
    }
  };

  return {
    ...initialState,

    bootstrap: () => {
      if (get().initialized) {
        return Promise.resolve();
      }
      if (!bootstrapPromise) {
        bootstrapPromise = (async () => {
          const startedAt = Date.now();
          try {
            // dbOpenMs 只量「打开 + 迁移 + 首次种子」这段，用于冷启动指标
            await getDatabase();
            const openMs = Date.now() - startedAt;
            console.info('[snapset:perf] dbOpenMs=' + openMs);
            set({ dbOpenMs: openMs });

            const snapshot = await readStoreSnapshotFromDatabase();
            clearManuallyEditedSetFields();
            set(snapshot);
            const exactAlarmPermission =
              typeof getExactAlarmPermissionState === 'function'
                ? await getExactAlarmPermissionState()
                : 'unknown';
            await logColdStart({
              dbOpenMs: openMs,
              totalMs: getColdStartElapsedMs(),
              exactAlarmPermission,
            });
            // 冷启动兜底：先检查进行中训练日志是否已超过未活跃阈值（Issue #4），
            // 再让冷启动通知响应路由读取最新 activeSession（Issue #2）。
            await get().checkAndHandleInactivityTimeout();
          } catch (error) {
            // 打不开库不应让首屏白屏：保留空状态，由 UI 走重试入口
            console.warn('[workoutStore] bootstrap 失败', error);
          } finally {
            set({ initialized: true });
          }
        })().finally(() => {
          bootstrapPromise = null;
        });
      }
      return bootstrapPromise;
    },

    reloadFromDatabase: async () => {
      await getDatabase();
      const snapshot = await readStoreSnapshotFromDatabase();
      clearManuallyEditedSetFields();
      set({ ...snapshot, initialized: true });
      if (
        snapshot.restEndTimestampMs == null ||
        snapshot.restEndTimestampMs <= Date.now()
      ) {
        void cancelRestNotification(
          snapshot.restEndTimestampMs != null
            ? { restEndTimestampMs: snapshot.restEndTimestampMs }
            : undefined
        );
      }
    },

    loadSession: async (sessionId) => {
      const current = get().activeSession;
      if (current?.id === sessionId) {
        return current;
      }
      const session = await getSessionById(sessionId);
      if (
        !session ||
        session.deletedAt != null ||
        session.status !== 'active'
      ) {
        return null;
      }

      const currentExercises = get().exercises;
      const [
        exercises,
        sessionExercises,
        sets,
        restTimer,
        persistedSkippedExerciseIds,
      ] = await Promise.all([
        currentExercises.length > 0
          ? Promise.resolve(currentExercises)
          : listExercises(),
        listSessionExercises(session.id),
        listSetsBySession(session.id),
        getRestTimerState(),
        getActiveSkippedExerciseIds(),
      ]);

      const inheritanceBySessionExercise = await loadInheritanceBySessionExercise({
        session,
        sessionExercises,
        exercises,
      });
      const activeSessionExerciseIds = new Set(
        sessionExercises.map((exercise) => exercise.id)
      );
      const skippedExerciseIds = persistedSkippedExerciseIds.filter((id) =>
        activeSessionExerciseIds.has(id)
      );

      clearManuallyEditedSetFields();
      set({
        exercises,
        activeSession: session,
        sessionExercises,
        skippedExerciseIds,
        setsBySessionExercise: groupSetsBySessionExercise(sets),
        restEndTimestampMs: restTimer.restEndTimestamp,
        restStartTimestamp: restTimer.restStartTimestamp ?? null,
        restSessionExerciseId: restTimer.restSessionExerciseId ?? null,
        remainingRestSeconds: computeRemainingRestSeconds(
          restTimer.restEndTimestamp
        ),
        inheritanceBySessionExercise,
      });
      return session;
    },

    startBlankWorkout: () =>
      runExclusiveWorkoutStart(async () => {
        const session = await withTransactionAsync(async (db) => {
          const created = await createSession(
            {
              weekTypeId: get().effectiveWeekTypeId,
              phaseId: get().activePhase?.id ?? null,
            },
            db
          );
          await setActiveSessionId(created.id, db);
          await setActiveSkippedExerciseIds([], db);
          await setActiveAdhocExerciseIds([], db);
          // 新训练从干净的倒计时开始，避免上一场的遗留时间戳串场
          await clearRestTimerState(db);
          return created;
        });
        void cancelRestNotification();
        clearManuallyEditedSetFields();

        set({
          activeSession: session,
          sessionExercises: [],
          skippedExerciseIds: [],
          setsBySessionExercise: {},
          restEndTimestampMs: null,
          restStartTimestamp: null,
          restSessionExerciseId: null,
          remainingRestSeconds: 0,
          inheritanceBySessionExercise: {},
        });
        await logDiagnostic('workout_started', {
          mode: 'blank',
          sessionId: session.id,
          weekTypeId: session.weekTypeId,
        });
        return session;
      }),

    startSoloWorkout: (exerciseId, exerciseName) =>
      runExclusiveWorkoutStart(async () => {
        const { cycleSettings, effectiveWeekTypeId, activePhase, exercises } = get();
        const exercise = exercises.find((item) => item.id === exerciseId);
        const displayName = exerciseName?.trim() || exercise?.name?.trim() || '';
        const title = displayName.length > 0 ? `单独加练 · ${displayName}` : '单独加练';
        // 周期模式开启时沿用当前周类型，关闭时落到内置 plain；训练日志不关联任何训练计划
        const weekTypeId = cycleSettings.cycleModeEnabled
          ? effectiveWeekTypeId
          : WEEK_TYPE_IDS.plain;

        const { session, sessionExercise, firstSet } = await withTransactionAsync(
          async (db) => {
            const createdSession = await createSession(
              {
                planId: null,
                weekTypeId,
                phaseId: activePhase?.id ?? null,
                title,
              },
              db
            );
            await setActiveSessionId(createdSession.id, db);
            await setActiveSkippedExerciseIds([], db);
            await setActiveAdhocExerciseIds([], db);
            // 新训练从干净的倒计时开始，避免上一场的遗留时间戳串场
            await clearRestTimerState(db);

            const createdSessionExercise = await addSessionExercise(
              {
                sessionId: createdSession.id,
                exerciseId,
              },
              db
            );
            const createdFirstSet = await addSetRecord(
              {
                sessionId: createdSession.id,
                sessionExerciseId: createdSessionExercise.id,
                exerciseId,
                setType: 'normal',
                targetReps: createdSessionExercise.targetReps,
              },
              db
            );
            return {
              session: createdSession,
              sessionExercise: createdSessionExercise,
              firstSet: createdFirstSet,
            };
          }
        );
        void cancelRestNotification();

        const inheritanceContext = await loadExerciseInheritanceContext({
          sessionExercise,
          session,
          exercises: get().exercises,
          excludeSessionId: session.id,
        });

        clearManuallyEditedSetFields();
        set({
          activeSession: session,
          sessionExercises: [sessionExercise],
          skippedExerciseIds: [],
          setsBySessionExercise: { [sessionExercise.id]: [firstSet] },
          restEndTimestampMs: null,
          restStartTimestamp: null,
          restSessionExerciseId: null,
          remainingRestSeconds: 0,
          inheritanceBySessionExercise: inheritanceContext
            ? { [sessionExercise.id]: inheritanceContext }
            : {},
        });
        await logDiagnostic('workout_started', {
          mode: 'solo',
          sessionId: session.id,
          exerciseId,
          weekTypeId: session.weekTypeId,
        });
        return session;
      }),

    addExerciseToSession: async (exerciseId) => {
      const session = get().activeSession;
      if (!session) {
        throw new Error('没有进行中的训练日志');
      }

      const { sessionExercise, firstSet } = await withTransactionAsync(
        async (db) => {
          const createdSessionExercise = await addSessionExercise(
            {
              sessionId: session.id,
              exerciseId,
            },
            db
          );

          // 第 1 组就绪：只建待记录组，不预填重量 / 次数
          const createdFirstSet = await addSetRecord(
            {
              sessionId: session.id,
              sessionExerciseId: createdSessionExercise.id,
              exerciseId,
              setType: 'normal',
              targetReps: createdSessionExercise.targetReps,
            },
            db
          );

          // 标记为本次训练手动临时加入的动作，防止同步计划时被误删
          const existingAdhocIds = await getActiveAdhocExerciseIds(db);
          await setActiveAdhocExerciseIds(
            [...existingAdhocIds, createdSessionExercise.id],
            db
          );
          return {
            sessionExercise: createdSessionExercise,
            firstSet: createdFirstSet,
          };
        }
      );

      const inheritanceContext = await loadExerciseInheritanceContext({
        sessionExercise,
        session,
        exercises: get().exercises,
        excludeSessionId: session.id,
      });

      set((state) => ({
        sessionExercises: [...state.sessionExercises, sessionExercise],
        setsBySessionExercise: {
          ...state.setsBySessionExercise,
          [sessionExercise.id]: [firstSet],
        },
        inheritanceBySessionExercise: inheritanceContext
          ? {
              ...state.inheritanceBySessionExercise,
              [sessionExercise.id]: inheritanceContext,
            }
          : state.inheritanceBySessionExercise,
      }));
      return sessionExercise;
    },

    skipExerciseForSession: async (sessionExerciseId) => {
      const state = get();
      if (!state.activeSession) {
        return;
      }
      if (!state.sessionExercises.some((item) => item.id === sessionExerciseId)) {
        return;
      }
      if (state.skippedExerciseIds.includes(sessionExerciseId)) {
        return;
      }
      const nextSkipped = [...state.skippedExerciseIds, sessionExerciseId];
      set({ skippedExerciseIds: nextSkipped });
      await setActiveSkippedExerciseIds(nextSkipped);
    },

    restoreSkippedExercise: async (sessionExerciseId) => {
      const state = get();
      if (!state.skippedExerciseIds.includes(sessionExerciseId)) {
        return;
      }
      const nextSkipped = state.skippedExerciseIds.filter(
        (id) => id !== sessionExerciseId
      );
      set({ skippedExerciseIds: nextSkipped });
      await setActiveSkippedExerciseIds(nextSkipped);
    },

    addSet: async (sessionExerciseId, exerciseId, setType = 'normal') => {
      const session = get().activeSession;
      if (!session) {
        throw new Error('没有进行中的训练日志');
      }

      const sessionExercise = get().sessionExercises.find(
        (item) => item.id === sessionExerciseId
      );
      const targetReps = sessionExercise?.targetReps ?? null;

      let inheritedFields: {
        weightKg?: number | null;
        assistWeightKg?: number | null;
        durationSeconds?: number | null;
        reps?: number | null;
        repsLeft?: number | null;
        repsRight?: number | null;
      } = {};
      if (setType === 'normal') {
        const normalSets = (get().setsBySessionExercise[sessionExerciseId] ?? [])
          .filter((item) => !item.deletedAt && item.setType === 'normal')
          .sort(
            (left, right) =>
              left.setIndex - right.setIndex ||
              left.createdAt.localeCompare(right.createdAt)
          );
        const lastCompletedNormal = normalSets.filter(
          (item) => item.isCompleted
        );
        const prevSet =
          lastCompletedNormal[lastCompletedNormal.length - 1] ??
          normalSets[normalSets.length - 1];

        if (prevSet) {
          inheritedFields = {
            weightKg: prevSet.weightKg ?? null,
            assistWeightKg: prevSet.assistWeightKg ?? null,
            durationSeconds: prevSet.durationSeconds ?? null,
          };
          if (targetReps == null) {
            // 自由训练 / 无计划动作：连同实际次数与左右侧次数一起继承（保留 0）
            inheritedFields.reps = prevSet.reps ?? null;
            inheritedFields.repsLeft = prevSet.repsLeft ?? null;
            inheritedFields.repsRight = prevSet.repsRight ?? null;
          } else {
            // 有计划动作：次数口径与 buildPrefilledSet 保持一致，不把目标次数改歪
            const exercise = get().exercises.find(
              (item) => item.id === exerciseId
            );
            const isDuration = exercise?.trackingType === 'duration';
            const isUnilateral = exercise?.isUnilateral ?? false;
            inheritedFields.reps = isDuration ? null : targetReps;
            inheritedFields.repsLeft =
              !isDuration && isUnilateral ? targetReps : null;
            inheritedFields.repsRight =
              !isDuration && isUnilateral ? targetReps : null;
            if (isDuration) {
              inheritedFields.durationSeconds =
                prevSet.durationSeconds ?? targetReps;
            }
          }
        }
      }

      const created = await addSetRecord({
        sessionId: session.id,
        sessionExerciseId,
        exerciseId,
        setType,
        targetReps,
        ...inheritedFields,
      });

      set((state) => ({
        setsBySessionExercise: {
          ...state.setsBySessionExercise,
          [sessionExerciseId]: [
            ...(state.setsBySessionExercise[sessionExerciseId] ?? []),
            created,
          ],
        },
      }));
      return created;
    },

    updateSetFields: async (setId, patch) => {
      const existing = findSet(get().setsBySessionExercise, setId);
      const exercise = existing
        ? get().exercises.find((item) => item.id === existing.exerciseId)
        : undefined;
      let effectivePatch = patch;
      if (
        existing &&
        exercise?.isUnilateral &&
        exercise.trackingType !== 'duration' &&
        patch.reps === undefined &&
        (patch.repsLeft !== undefined || patch.repsRight !== undefined)
      ) {
        const nextLeft =
          patch.repsLeft !== undefined ? patch.repsLeft : existing.repsLeft;
        const nextRight =
          patch.repsRight !== undefined ? patch.repsRight : existing.repsRight;
        const derivedReps =
          nextLeft != null || nextRight != null
            ? Math.max(nextLeft ?? 0, nextRight ?? 0)
            : null;
        effectivePatch = { ...patch, reps: derivedReps };
      }

      const updated = await updateSet(setId, effectivePatch);
      if (updated) {
        // 按字段粒度记录手改：后续正式组完成时只覆盖未被手改过的字段（空值仍补齐）。
        if (patch.weightKg !== undefined || patch.assistWeightKg !== undefined) {
          markSetFieldEdited(setId, 'weight');
        }
        if (
          patch.reps !== undefined ||
          patch.repsLeft !== undefined ||
          patch.repsRight !== undefined
        ) {
          markSetFieldEdited(setId, 'reps');
        }
        if (patch.durationSeconds !== undefined) {
          markSetFieldEdited(setId, 'duration');
        }
        set((state) => ({
          setsBySessionExercise: upsertSet(state.setsBySessionExercise, updated),
        }));
      }
      return updated;
    },

    toggleSetWarmup: async (setId) => {
      const updated = await toggleSetWarmupRecord(setId);
      if (updated) {
        set((state) => ({
          setsBySessionExercise: upsertSet(state.setsBySessionExercise, updated),
        }));
      }
      return updated;
    },

    deleteSet: async (setId) => {
      const deleted = await deleteSetRecord(setId);
      if (deleted) {
        set((state) => ({
          setsBySessionExercise: removeSet(state.setsBySessionExercise, setId),
        }));
      }
      return deleted;
    },

    completeSet: async (setId) => {
      if (completingSetIds.has(setId)) {
        return null;
      }
      completingSetIds.add(setId);
      try {
        const session = get().activeSession;
        if (!session) {
          return null;
        }

        const existing = findSet(get().setsBySessionExercise, setId);
        if (!existing) {
          return null;
        }
        if (existing.isCompleted) {
          // 重复点击不重复起倒计时、不重复续组
          return existing;
        }

        const exercise = get().exercises.find(
          (item) => item.id === existing.exerciseId
        );

        // 当前组完成 + 同动作后续正式组字段级跟随先做纯函数判定，再合并进单次 SQLite 事务，
        // 避免多次事务往返拖慢倒计时起跳。
        // 仅正式组触发跟随；绝不改写 targetReps；用户手动改过的非空字段保留原值。
        const allSessionSets = Object.values(get().setsBySessionExercise).flat();
        const setById = new Map(allSessionSets.map((item) => [item.id, item]));
        const completedDraft: WorkoutSet = { ...existing, isCompleted: true };
        const followForwardUpdates = exercise
          ? computeFollowForwardUpdates({
              completedSet: completedDraft,
              trackingType: exercise.trackingType,
              isUnilateral: exercise.isUnilateral,
              sets: allSessionSets,
              manuallyEditedFields: manuallyEditedFieldsBySetId,
            })
          : [];
        const selfPatch: SetUpdate = { isCompleted: true };
        if (
          exercise?.isUnilateral &&
          exercise.trackingType !== 'duration' &&
          (existing.repsLeft != null || existing.repsRight != null)
        ) {
          const selfDerivedReps = Math.max(
            existing.repsLeft ?? 0,
            existing.repsRight ?? 0
          );
          if (existing.reps !== selfDerivedReps) {
            selfPatch.reps = selfDerivedReps;
          }
        }
        const batchUpdates: SetBatchUpdate[] = [
          { id: setId, patch: selfPatch },
          ...followForwardUpdates.map((update) => {
            const patch: SetUpdate = { ...(update.patch as SetUpdate) };
            if (
              exercise?.isUnilateral &&
              exercise.trackingType !== 'duration' &&
              patch.reps === undefined &&
              (patch.repsLeft !== undefined || patch.repsRight !== undefined)
            ) {
              const targetSet = setById.get(update.setId);
              const nextLeft =
                patch.repsLeft !== undefined
                  ? patch.repsLeft
                  : targetSet?.repsLeft ?? null;
              const nextRight =
                patch.repsRight !== undefined
                  ? patch.repsRight
                  : targetSet?.repsRight ?? null;
              patch.reps =
                nextLeft != null || nextRight != null
                  ? Math.max(nextLeft ?? 0, nextRight ?? 0)
                  : null;
            }
            return {
              id: update.setId,
              patch,
            };
          }),
        ];

        const savedSets = await updateSetsBatch(batchUpdates);
        const completed = savedSets.find((set) => set.id === setId) ?? null;
        if (!completed) {
          return null;
        }
        // 异步落盘期间若训练已结束或放弃，立即中止后续倒计时、通知调度与续组，防止幽灵倒计时或抛错
        if (get().activeSession?.id !== session.id) {
          return completed;
        }
        const syncedSets = savedSets.filter((set) => set.id !== setId);
        const syncedIds = new Set(syncedSets.map((set) => set.id));
        const followedFieldCount = followForwardUpdates
          .filter((update) => syncedIds.has(update.setId))
          .reduce((count, update) => count + Object.keys(update.patch).length, 0);

        set((state) => {
          let next = state.setsBySessionExercise;
          for (const saved of savedSets) {
            next = upsertSet(next, saved);
          }
          return { setsBySessionExercise: next };
        });

        // 完成反馈：通知能力不可用时内部静默降级，不阻塞记组
        void triggerSuccessHaptic();

        const sessionExercise = get().sessionExercises.find(
          (item) => item.id === completed.sessionExerciseId
        );
        const sessionWeekType = get().weekTypes.find(
          (item) => item.id === session.weekTypeId
        );
        const restSeconds = getRestDurationSeconds(completed.setType, {
          exerciseDefaultRest:
            sessionExercise?.restSeconds ?? exercise?.defaultRestSeconds ?? null,
          weekTypeDefaultRest: sessionWeekType?.defaultRestSeconds ?? null,
        });
        const restStartTimestamp = Date.now();
        const restEndTimestampMs = restStartTimestamp + restSeconds * 1000;

        // 尽快更新内存态并发起通知调度；倒计时状态落盘并行进行
        set({
          restStartTimestamp,
          restEndTimestampMs,
          restSessionExerciseId: completed.sessionExerciseId ?? null,
          remainingRestSeconds: computeRemainingRestSeconds(restEndTimestampMs),
        });
        void scheduleRestNotification(restEndTimestampMs, {
          sessionId: session.id,
          sessionExerciseId: completed.sessionExerciseId ?? null,
        });
        await setRestTimerState({
          restEndTimestamp: restEndTimestampMs,
          restStartTimestamp,
          restSessionId: session.id,
          restSessionExerciseId: completed.sessionExerciseId ?? null,
        });
        await logDiagnostic('set_completed', {
          sessionId: session.id,
          setId: completed.id,
          sessionExerciseId: completed.sessionExerciseId,
          exerciseId: completed.exerciseId,
          setType: completed.setType,
          trackingType: exercise?.trackingType ?? null,
          isUnilateral: exercise?.isUnilateral ?? false,
          restSeconds,
          followedFieldCount,
        });

        // 落盘与写日志期间若训练已结束或切换，清理残留倒计时与通知并跳过续组
        if (get().activeSession?.id !== session.id) {
          if (get().restEndTimestampMs === restEndTimestampMs) {
            set({
              restEndTimestampMs: null,
              restStartTimestamp: null,
              restSessionExerciseId: null,
              remainingRestSeconds: 0,
            });
          }
          await clearRestTimerState();
          void cancelRestNotification({ restEndTimestampMs });
          return completed;
        }

        // 该动作已无未完成组时，按目标组数决定是否自动追加下一组正式组：
        // 空白开练（无 targetSets）始终续组；有计划目标时仅当未删正式组数不足才补组，
        // 达到目标后不再自动追加空组（加练由用户手动点「+ 添加一组」）。
        const sessionExerciseId = completed.sessionExerciseId;
        if (sessionExerciseId) {
          const sets = (get().setsBySessionExercise[sessionExerciseId] ?? []).filter(
            (item) => !item.deletedAt
          );
          if (!sets.some((item) => !item.isCompleted)) {
            const targetSets = sessionExercise?.targetSets ?? null;
            const normalSetCount = sets.filter((item) => item.setType === 'normal').length;
            const withinTarget = targetSets == null || normalSetCount < targetSets;
            if (withinTarget) {
              await get().addSet(sessionExerciseId, completed.exerciseId, 'normal');
            }
          }
        }

        return completed;
      } finally {
        completingSetIds.delete(setId);
      }
    },

    finishWorkout: async () => {
      const session = get().activeSession;

      // 手动点击「完成训练」时若该训练日志已超过未活跃阈值，按最后一组完成时间截断 ended_at，
      // 避免把长时间空窗算进本次训练时长（Issue #4）。
      let endedAtOverride: string | undefined;
      if (session) {
        const [lastCompletedAt, completedSetCount] = await Promise.all([
          getLastCompletedSetTimestamp(session.id),
          countCompletedSets(session.id),
        ]);
        const verdict = evaluateSessionInactivityTimeout({
          startedAt: session.startedAt,
          lastCompletedAt,
          completedSetCount,
          nowMs: Date.now(),
          timeoutMinutes: get().inactivityTimeoutMinutes,
        });
        if (verdict.timedOut && verdict.action === 'finish') {
          endedAtOverride = verdict.endedAt;
        }
      }

      const prevRestEndMs = get().restEndTimestampMs;
      await withTransactionAsync(async (db) => {
        if (session) {
          await finishSession(session.id, endedAtOverride, db);
        }
        await setActiveSessionId(null, db);
        await setActiveSkippedExerciseIds([], db);
        await setActiveAdhocExerciseIds([], db);
        await clearRestTimerState(db);
      });
      void cancelRestNotification(
        prevRestEndMs != null ? { restEndTimestampMs: prevRestEndMs } : undefined
      );

      const recentSessions = session
        ? await listRecentSessions()
        : get().recentSessions;

      clearManuallyEditedSetFields();
      set({
        activeSession: null,
        sessionExercises: [],
        skippedExerciseIds: [],
        setsBySessionExercise: {},
        inheritanceBySessionExercise: {},
        restEndTimestampMs: null,
        restStartTimestamp: null,
        restSessionExerciseId: null,
        remainingRestSeconds: 0,
        recentSessions,
      });
      await logDiagnostic('workout_finished', {
        sessionId: session?.id ?? null,
        planId: session?.planId ?? null,
      });
    },

    discardWorkout: async () => {
      const session = get().activeSession;
      const prevRestEndMs = get().restEndTimestampMs;
      await withTransactionAsync(async (db) => {
        if (session) {
          await discardSession(session.id, db);
        }
        await setActiveSkippedExerciseIds([], db);
        await setActiveAdhocExerciseIds([], db);
        await clearRestTimerState(db);
      });
      void cancelRestNotification(
        prevRestEndMs != null ? { restEndTimestampMs: prevRestEndMs } : undefined
      );
      clearManuallyEditedSetFields();
      set({
        activeSession: null,
        sessionExercises: [],
        skippedExerciseIds: [],
        setsBySessionExercise: {},
        inheritanceBySessionExercise: {},
        restEndTimestampMs: null,
        restStartTimestamp: null,
        restSessionExerciseId: null,
        remainingRestSeconds: 0,
      });
      await logDiagnostic('workout_discarded', {
        sessionId: session?.id ?? null,
      });
    },

    setInactivityTimeoutMinutes: async (minutes) => {
      const normalized = normalizeInactivityTimeoutMinutes(minutes);
      await setInactivityTimeoutMinutesSetting(normalized);
      set({ inactivityTimeoutMinutes: normalized });
    },

    clearAutoFinishNotice: () => {
      set({ lastAutoFinishNotice: null });
    },

    checkAndHandleInactivityTimeout: async (nowMs) => {
      const session = get().activeSession;
      if (!session) {
        return false;
      }
      const timeoutMinutes = get().inactivityTimeoutMinutes;
      if (timeoutMinutes <= 0) {
        return false;
      }

      let lastCompletedAt: string | null;
      let completedSetCount: number;
      try {
        [lastCompletedAt, completedSetCount] = await Promise.all([
          getLastCompletedSetTimestamp(session.id),
          countCompletedSets(session.id),
        ]);
      } catch {
        return false;
      }

      const verdict = evaluateSessionInactivityTimeout({
        startedAt: session.startedAt,
        lastCompletedAt,
        completedSetCount,
        nowMs: nowMs ?? Date.now(),
        timeoutMinutes,
      });
      if (!verdict.timedOut) {
        return false;
      }

      const sessionId = session.id;
      const title = session.title?.trim() || '本次训练';
      const discarded = verdict.action === 'discard';

      const prevRestEndMs = get().restEndTimestampMs;
      try {
        await withTransactionAsync(async (db) => {
          if (discarded) {
            await discardSession(sessionId, db);
          } else {
            await finishSession(sessionId, verdict.endedAt, db);
          }
          await setActiveSessionId(null, db);
          await setActiveSkippedExerciseIds([], db);
          await setActiveAdhocExerciseIds([], db);
          await clearRestTimerState(db);
        });
      } catch {
        // 自动结单失败时保持原状，下次前台 / 冷启动再重试
        return false;
      }

      void cancelRestNotifications(
        prevRestEndMs != null ? { restEndTimestampMs: prevRestEndMs } : undefined
      );
      clearManuallyEditedSetFields();

      let recentSessions = get().recentSessions;
      let exercises = get().exercises;
      try {
        const [nextSessions, nextExercises] = await Promise.all([
          listRecentSessions(),
          exercises.length > 0 ? Promise.resolve(exercises) : listExercises(),
        ]);
        recentSessions = nextSessions;
        exercises = nextExercises;
      } catch {
        // 历史统计刷新失败不阻塞结单
      }

      set({
        exercises,
        activeSession: null,
        sessionExercises: [],
        skippedExerciseIds: [],
        setsBySessionExercise: {},
        inheritanceBySessionExercise: {},
        restEndTimestampMs: null,
        restStartTimestamp: null,
        restSessionExerciseId: null,
        remainingRestSeconds: 0,
        recentSessions,
        lastAutoFinishNotice: {
          sessionId,
          title,
          endedAt: discarded ? null : verdict.endedAt,
          discarded,
        },
      });
      await logDiagnostic('workout_auto_ended', {
        sessionId,
        reason: 'inactivity_timeout',
        action: verdict.action,
        timeoutMinutes,
        lastCompletedAt,
        completedSetCount,
        endedAt: discarded ? null : verdict.endedAt,
      });
      return true;
    },

    refreshRecentSessions: async () => {
      const recentSessions = await listRecentSessions();
      set({ recentSessions });
    },

    deleteHistorySession: async (sessionId) => {
      // 只允许删除历史训练日志；进行中的会话绝不能从复盘入口删除。
      if (get().activeSession?.id === sessionId) {
        return;
      }
      await softDeleteSession(sessionId);
      const recentSessions = await listRecentSessions();
      set({ recentSessions });
    },

    createCustomExercise: async (input) => {
      const exercise = await createExercise(input);
      const exercises = await listExercises();
      set({ exercises });
      return exercise;
    },

    ...createRestTimerSlice(set, get),
    ...createCycleAndPlanSlice(set, get),
    ...createPlanSessionSyncSlice(set, get, { runExclusiveWorkoutStart }),
  };
});
