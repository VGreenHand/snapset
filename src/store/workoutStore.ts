import { create } from 'zustand';

import type {
  Exercise,
  SessionExercise,
  SetType,
  WorkoutSession,
  WorkoutSet,
} from '../types/domain';
import {
  computeRemainingRestSeconds,
  extendRestTimestamp,
  getRestDurationSeconds,
  REST_EXTEND_SECONDS,
} from '../domain/workout';
import { getDatabase } from '../db/database';
import {
  createExercise,
  listExercises,
  type CreateExerciseInput,
} from '../db/repositories/exerciseRepo';
import {
  addSessionExercise,
  createSession,
  finishSession,
  getActiveSession,
  listRecentSessions,
  listSessionExercises,
} from '../db/repositories/sessionRepo';
import {
  addSet as addSetRecord,
  deleteSet as deleteSetRecord,
  listSetsBySession,
  toggleSetWarmup as toggleSetWarmupRecord,
  updateSet,
  type SetUpdate,
} from '../db/repositories/setRepo';
import {
  clearRestTimerState,
  getRestTimerState,
  setActiveSessionId,
  setRestTimerState,
} from '../db/repositories/settingsRepo';
import {
  cancelRestNotification,
  scheduleRestNotification,
  triggerLightHaptic,
  triggerSuccessHaptic,
} from '../services/restTimer';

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

function findSet(
  setsBySessionExercise: Record<string, WorkoutSet[]>,
  setId: string
): WorkoutSet | null {
  for (const sets of Object.values(setsBySessionExercise)) {
    const found = sets.find((set) => set.id === setId);
    if (found) {
      return found;
    }
  }
  return null;
}

/** 把落盘后的训练组写回所属动作的缓存列表；找不到归属时挂到它的 sessionExerciseId 下 */
function upsertSet(
  setsBySessionExercise: Record<string, WorkoutSet[]>,
  updated: WorkoutSet
): Record<string, WorkoutSet[]> {
  const next: Record<string, WorkoutSet[]> = { ...setsBySessionExercise };

  for (const [key, sets] of Object.entries(next)) {
    if (sets.some((set) => set.id === updated.id)) {
      next[key] = sets.map((set) => (set.id === updated.id ? updated : set));
      return next;
    }
  }

  const key = updated.sessionExerciseId;
  if (key) {
    next[key] = [...(next[key] ?? []), updated];
  }
  return next;
}

function removeSet(
  setsBySessionExercise: Record<string, WorkoutSet[]>,
  setId: string
): Record<string, WorkoutSet[]> {
  const next: Record<string, WorkoutSet[]> = {};
  for (const [key, sets] of Object.entries(setsBySessionExercise)) {
    const remaining = sets.filter((set) => set.id !== setId);
    if (remaining.length > 0) {
      next[key] = remaining;
    }
  }
  return next;
}

/** 把「一次训练日志下的全部训练组」按 session_exercise_id 分组 */
function groupSetsBySessionExercise(
  sets: readonly WorkoutSet[]
): Record<string, WorkoutSet[]> {
  const grouped: Record<string, WorkoutSet[]> = {};
  for (const set of sets) {
    const key = set.sessionExerciseId;
    if (!key) {
      continue;
    }
    const list = grouped[key] ?? [];
    list.push(set);
    grouped[key] = list;
  }
  return grouped;
}

export interface WorkoutStoreState {
  /** bootstrap 是否已跑完（成功或失败都置 true，首屏不无限等） */
  initialized: boolean;
  /** 打开数据库（含迁移 / 首次种子）耗时，毫秒 */
  dbOpenMs: number | null;
  exercises: Exercise[];
  recentSessions: WorkoutSession[];
  activeSession: WorkoutSession | null;
  sessionExercises: SessionExercise[];
  /** session_exercise_id -> 该动作当天的训练组 */
  setsBySessionExercise: Record<string, WorkoutSet[]>;
  /** 倒计时结束时间戳（毫秒），null 表示没有进行中的倒计时 */
  restEndTimestampMs: number | null;
  /** 由 restEndTimestampMs 与当前时间重算出的剩余秒数 */
  remainingRestSeconds: number;
}

export interface WorkoutStoreActions {
  /** 打开数据库并恢复动作、近期日志、进行中日志与倒计时 */
  bootstrap: () => Promise<void>;
  /** 空白开练：创建进行中训练日志并写入 active_session_id */
  startBlankWorkout: () => Promise<WorkoutSession>;
  /** 往当天训练日志加动作，并自动生成第 1 个待记录训练组 */
  addExerciseToSession: (exerciseId: string) => Promise<SessionExercise>;
  /** 追加训练组；默认正式组 */
  addSet: (
    sessionExerciseId: string,
    exerciseId: string,
    setType?: SetType
  ) => Promise<WorkoutSet>;
  /** 局部更新训练组字段（重量 / 次数 / 时长 / 助力等） */
  updateSetFields: (setId: string, patch: SetUpdate) => Promise<WorkoutSet | null>;
  /** 正式组 / 热身组互切 */
  toggleSetWarmup: (setId: string) => Promise<WorkoutSet | null>;
  /** 软删除训练组 */
  deleteSet: (setId: string) => Promise<boolean>;
  /** 完成一组：落盘打勾、震动、启动倒计时，并在无未完成组时自动续一组 */
  completeSet: (setId: string) => Promise<WorkoutSet | null>;
  /** 延长倒计时，默认 +30s，不设硬上限 */
  extendRest: (addSeconds?: number) => Promise<void>;
  /** 跳过休息：清空持久化倒计时并取消通知 */
  skipRest: () => Promise<void>;
  /** 前台 ticker：只按时间戳重算剩余秒数，不写库 */
  tickRestTimer: () => void;
  /** 结束训练：标记 done，清空 active_session_id 与倒计时 */
  finishWorkout: () => Promise<void>;
  /** 新建自定义动作并刷新动作列表 */
  createCustomExercise: (input: CreateExerciseInput) => Promise<Exercise>;
}

export type WorkoutStore = WorkoutStoreState & WorkoutStoreActions;

const initialState: WorkoutStoreState = {
  initialized: false,
  dbOpenMs: null,
  exercises: [],
  recentSessions: [],
  activeSession: null,
  sessionExercises: [],
  setsBySessionExercise: {},
  restEndTimestampMs: null,
  remainingRestSeconds: 0,
};

export const useWorkoutStore = create<WorkoutStore>()((set, get) => ({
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

          const [exercises, recentSessions, activeSession] = await Promise.all([
            listExercises(),
            listRecentSessions(),
            getActiveSession(),
          ]);

          const [sessionExercises, sets, restTimer] = await Promise.all([
            activeSession
              ? listSessionExercises(activeSession.id)
              : Promise.resolve<SessionExercise[]>([]),
            activeSession
              ? listSetsBySession(activeSession.id)
              : Promise.resolve<WorkoutSet[]>([]),
            getRestTimerState(),
          ]);

          set({
            exercises,
            recentSessions,
            activeSession,
            sessionExercises,
            setsBySessionExercise: groupSetsBySessionExercise(sets),
            restEndTimestampMs: restTimer.restEndTimestamp,
            remainingRestSeconds: computeRemainingRestSeconds(
              restTimer.restEndTimestamp
            ),
          });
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

  startBlankWorkout: async () => {
    const existing = get().activeSession;
    if (existing) {
      return existing;
    }

    const session = await createSession();
    await setActiveSessionId(session.id);
    // 新训练从干净的倒计时开始，避免上一场的遗留时间戳串场
    await clearRestTimerState();
    void cancelRestNotification();

    set({
      activeSession: session,
      sessionExercises: [],
      setsBySessionExercise: {},
      restEndTimestampMs: null,
      remainingRestSeconds: 0,
    });
    return session;
  },

  addExerciseToSession: async (exerciseId) => {
    const session = get().activeSession;
    if (!session) {
      throw new Error('没有进行中的训练日志');
    }

    const sessionExercise = await addSessionExercise({
      sessionId: session.id,
      exerciseId,
    });

    // 第 1 组就绪：只建待记录组，不预填重量 / 次数
    const firstSet = await addSetRecord({
      sessionId: session.id,
      sessionExerciseId: sessionExercise.id,
      exerciseId,
      setType: 'normal',
      targetReps: sessionExercise.targetReps,
    });

    set((state) => ({
      sessionExercises: [...state.sessionExercises, sessionExercise],
      setsBySessionExercise: {
        ...state.setsBySessionExercise,
        [sessionExercise.id]: [firstSet],
      },
    }));
    return sessionExercise;
  },

  addSet: async (sessionExerciseId, exerciseId, setType = 'normal') => {
    const session = get().activeSession;
    if (!session) {
      throw new Error('没有进行中的训练日志');
    }

    const sessionExercise = get().sessionExercises.find(
      (item) => item.id === sessionExerciseId
    );

    const created = await addSetRecord({
      sessionId: session.id,
      sessionExerciseId,
      exerciseId,
      setType,
      targetReps: sessionExercise?.targetReps ?? null,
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
    const updated = await updateSet(setId, patch);
    if (updated) {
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

    const completed = await updateSet(setId, { isCompleted: true });
    if (!completed) {
      return null;
    }

    set((state) => ({
      setsBySessionExercise: upsertSet(state.setsBySessionExercise, completed),
    }));

    // 完成反馈：通知能力不可用时内部静默降级，不阻塞记组
    void triggerSuccessHaptic();

    const exercise = get().exercises.find(
      (item) => item.id === completed.exerciseId
    );
    const restSeconds = getRestDurationSeconds(completed.setType, {
      exerciseDefaultRest: exercise?.defaultRestSeconds ?? null,
    });
    const restEndTimestampMs = Date.now() + restSeconds * 1000;

    await setRestTimerState({
      restEndTimestamp: restEndTimestampMs,
      restSessionId: session.id,
    });
    set({
      restEndTimestampMs,
      remainingRestSeconds: computeRemainingRestSeconds(restEndTimestampMs),
    });
    void scheduleRestNotification(restEndTimestampMs);

    // 该动作已无未完成组时，自动追加下一组就绪
    const sessionExerciseId = completed.sessionExerciseId;
    if (sessionExerciseId) {
      const sets = get().setsBySessionExercise[sessionExerciseId] ?? [];
      if (!sets.some((item) => !item.isCompleted)) {
        await get().addSet(sessionExerciseId, completed.exerciseId);
      }
    }

    return completed;
  },

  extendRest: async (addSeconds = REST_EXTEND_SECONDS) => {
    const nowMs = Date.now();
    const restEndTimestampMs = extendRestTimestamp(
      get().restEndTimestampMs,
      addSeconds,
      nowMs
    );
    const sessionId = get().activeSession?.id ?? null;

    await setRestTimerState({
      restEndTimestamp: restEndTimestampMs,
      restSessionId: sessionId,
    });
    set({
      restEndTimestampMs,
      remainingRestSeconds: computeRemainingRestSeconds(
        restEndTimestampMs,
        nowMs
      ),
    });

    void triggerLightHaptic();
    void scheduleRestNotification(restEndTimestampMs);
  },

  skipRest: async () => {
    await clearRestTimerState();
    set({ restEndTimestampMs: null, remainingRestSeconds: 0 });
    void triggerLightHaptic();
    void cancelRestNotification();
  },

  tickRestTimer: () => {
    const currentEndMs = get().restEndTimestampMs;
    if (currentEndMs == null) {
      return;
    }
    const remainingRestSeconds = computeRemainingRestSeconds(currentEndMs);
    if (remainingRestSeconds === 0) {
      set({ restEndTimestampMs: null, remainingRestSeconds: 0 });
      void clearRestTimerState();
      void triggerSuccessHaptic();
      return;
    }
    if (remainingRestSeconds !== get().remainingRestSeconds) {
      set({ remainingRestSeconds });
    }
  },

  finishWorkout: async () => {
    const session = get().activeSession;

    if (session) {
      await finishSession(session.id);
    }
    await setActiveSessionId(null);
    await clearRestTimerState();
    void cancelRestNotification();

    const recentSessions = session
      ? await listRecentSessions()
      : get().recentSessions;

    set({
      activeSession: null,
      sessionExercises: [],
      setsBySessionExercise: {},
      restEndTimestampMs: null,
      remainingRestSeconds: 0,
      recentSessions,
    });
  },

  createCustomExercise: async (input) => {
    const exercise = await createExercise(input);
    const exercises = await listExercises();
    set({ exercises });
    return exercise;
  },
}));
