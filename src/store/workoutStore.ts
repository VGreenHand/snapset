import { create } from 'zustand';

import type {
  CycleSettings,
  Exercise,
  ExerciseInheritanceContext,
  Plan,
  PlanDetail,
  SessionExercise,
  SetType,
  TrainingPhase,
  WeekType,
  WorkoutSession,
  WorkoutSet,
} from '../types/domain';
import {
  computeRemainingRestSeconds,
  extendRestTimestamp,
  getRestDurationSeconds,
  REST_EXTEND_SECONDS,
} from '../domain/workout';
import { getIsoWeekKey, resolveEffectiveWeekState } from '../domain/plan';
import { getDatabase } from '../db/database';
import { toLocalDate } from '../db/ids';
import { WEEK_TYPE_IDS } from '../db/schema';
import {
  createExercise,
  listExercises,
  type CreateExerciseInput,
} from '../db/repositories/exerciseRepo';
import {
  addPlanExercise,
  createPlan,
  getPlanWithDetails,
  listPlans,
  removePlanExercise,
  reorderPlanExercises,
  updatePlan,
  upsertPlanExerciseTarget,
} from '../db/repositories/planRepo';
import {
  getActiveTrainingPhase,
  listWeekTypes,
  setActiveTrainingPhaseKind,
  type SelectablePhaseKind,
} from '../db/repositories/cycleRepo';
import { getExerciseSessionContext } from '../db/repositories/inheritanceRepo';
import {
  addSessionExercise,
  createSession,
  finishSession,
  getActiveSession,
  listRecentSessions,
  listSessionExercises,
  startSessionFromPlan,
  updateSessionExerciseTargets,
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
  getCycleSettings,
  getRestTimerState,
  saveCycleSettings,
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

/** 周期模式运行态默认值：关闭、当前周类型 = 内置 plain、未确认过任何自然周、空周期顺序、下标 0 */
const DEFAULT_CYCLE_SETTINGS: CycleSettings = {
  cycleModeEnabled: false,
  currentWeekTypeId: WEEK_TYPE_IDS.plain,
  confirmedWeekKey: null,
  cycleSequenceIds: [],
  cycleSequenceIndex: 0,
};

/** 周类型/阶段选择结果：由 resolveEffectiveWeekState + 当天本地日期派生 */
interface EffectiveWeekStateSlice {
  effectiveWeekTypeId: string;
  suggestedWeekTypeId: string;
  needsWeeklyConfirm: boolean;
}

/** 由周期设置与当天本地日期推导生效训练周类型状态（ADR 0001:12-13） */
function deriveEffectiveWeekState(
  settings: CycleSettings,
  todayLocalDate: string = toLocalDate()
): EffectiveWeekStateSlice {
  const state = resolveEffectiveWeekState(settings, todayLocalDate);
  return {
    effectiveWeekTypeId: state.effectiveWeekTypeId,
    suggestedWeekTypeId: state.suggestedWeekTypeId,
    needsWeeklyConfirm: state.needsWeeklyConfirm,
  };
}

function defaultWeekState(): EffectiveWeekStateSlice {
  return deriveEffectiveWeekState(DEFAULT_CYCLE_SETTINGS);
}

/** 周期序列下标校验：落到 [0, length) 范围，空序列保持原值 */
function normalizeSequenceIndex(sequence: readonly string[], index: number): number {
  if (sequence.length === 0) {
    return index;
  }
  const value = Math.floor(Number.isFinite(index) ? index : 0);
  return ((value % sequence.length) + sequence.length) % sequence.length;
}

/** 取训练日志实际套用的训练周类型 id；未记录时回落到内置 plain */
function resolveWeekTypeIdForSession(session: WorkoutSession | null | undefined): string {
  const id = session?.weekTypeId;
  return id != null && id.trim().length > 0 ? id : WEEK_TYPE_IDS.plain;
}

/**
 * 加载单个动作的训练组继承上下文（ADR 0001:16）：
 * 同 (动作, 训练周类型) + 同目标次数，排除进行中的训练日志本身。
 * 找不到动作本体时返回 null（不查库）。
 */
async function loadExerciseInheritanceContext(input: {
  sessionExercise: SessionExercise;
  session: WorkoutSession | null;
  exercises: readonly Exercise[];
  excludeSessionId?: string | null;
}): Promise<ExerciseInheritanceContext | null> {
  const { sessionExercise, session, exercises } = input;
  const exercise = exercises.find((item) => item.id === sessionExercise.exerciseId);
  if (!exercise) {
    return null;
  }
  const excludeSessionId =
    input.excludeSessionId !== undefined ? input.excludeSessionId : session?.id ?? null;
  return getExerciseSessionContext({
    exerciseId: exercise.id,
    exercise,
    weekTypeId: resolveWeekTypeIdForSession(session),
    targetReps: sessionExercise.targetReps,
    excludeSessionId: excludeSessionId ?? undefined,
  });
}

/** 并行加载一次训练日志下每个动作的重量继承上下文 */
async function loadInheritanceBySessionExercise(input: {
  session: WorkoutSession | null;
  sessionExercises: readonly SessionExercise[];
  exercises: readonly Exercise[];
  excludeSessionId?: string | null;
}): Promise<Record<string, ExerciseInheritanceContext>> {
  const { session, sessionExercises, exercises } = input;
  const excludeSessionId =
    input.excludeSessionId !== undefined ? input.excludeSessionId : session?.id ?? null;
  const entries = await Promise.all(
    sessionExercises.map(async (sessionExercise) => {
      const context = await loadExerciseInheritanceContext({
        sessionExercise,
        session,
        exercises,
        excludeSessionId,
      });
      return [sessionExercise.id, context] as const;
    })
  );
  const result: Record<string, ExerciseInheritanceContext> = {};
  for (const [sessionExerciseId, context] of entries) {
    if (context) {
      result[sessionExerciseId] = context;
    }
  }
  return result;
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
  /** 使用中的训练计划（不含归档） */
  plans: Plan[];
  /** 已归档的训练计划 */
  archivedPlans: Plan[];
  /** 训练周类型（按 sort_order 升序） */
  weekTypes: WeekType[];
  /** 周期模式运行态（仅本地 app_settings） */
  cycleSettings: CycleSettings;
  /** 本周生效的训练周类型 id */
  effectiveWeekTypeId: string;
  /** 本周建议套用的训练周类型 id */
  suggestedWeekTypeId: string;
  /** 本周是否待确认训练周类型 */
  needsWeeklyConfirm: boolean;
  /** 当前生效的训练阶段；未设置时为 null */
  activePhase: TrainingPhase | null;
  /** session_exercise_id -> 该动作开练时的重量继承上下文 */
  inheritanceBySessionExercise: Record<string, ExerciseInheritanceContext>;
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
  /** 开启 / 关闭周期模式，重算本周生效训练周类型与待确认状态 */
  setCycleModeEnabled: (enabled: boolean) => Promise<void>;
  /** 为当前自然周手动选择训练周类型，刷新后无需再确认 */
  selectWeekTypeForCurrentWeek: (weekTypeId: string) => Promise<void>;
  /** 确认当前建议套用的训练周类型（写入本周确认键并推进周期下标） */
  confirmCurrentWeekType: () => Promise<void>;
  /** 设置周期顺序并重置下标，重算本周生效训练周类型 */
  setCycleSequence: (weekTypeIds: string[]) => Promise<void>;
  /** 切换训练阶段（增肌期 / 减脂期 / 清空） */
  setTrainingPhaseKind: (kind: SelectablePhaseKind | null) => Promise<TrainingPhase | null>;
  /** 刷新训练计划列表（含归档拆分） */
  refreshPlans: () => Promise<void>;
  /** 新建训练计划 */
  createNewPlan: (name: string, note?: string | null) => Promise<Plan>;
  /** 修改训练计划名称 / 说明 */
  updatePlanInfo: (
    planId: string,
    patch: { name?: string; note?: string | null }
  ) => Promise<Plan | null>;
  /** 归档 / 取消归档训练计划 */
  archivePlan: (planId: string, isArchived: boolean) => Promise<Plan | null>;
  /** 读取训练计划详情（计划 + 动作条目 + 按训练周类型的正交目标） */
  loadPlanDetail: (planId: string) => Promise<PlanDetail | null>;
  /** 向训练计划追加动作条目（并写入内置训练周类型的默认正交目标） */
  addExerciseToPlan: (planId: string, exerciseId: string) => Promise<void>;
  /** 从训练计划移除动作条目 */
  removeExerciseFromPlan: (planExerciseId: string) => Promise<void>;
  /** 重排训练计划动作条目顺序 */
  reorderExercisesInPlan: (
    planId: string,
    orderedPlanExerciseIds: readonly string[]
  ) => Promise<void>;
  /** 写入动作条目在某个训练周类型下的正交目标 */
  savePlanTarget: (input: {
    planExerciseId: string;
    weekTypeId: string;
    targetSets: number | null;
    targetReps: number | null;
    restSeconds: number | null;
  }) => Promise<void>;
  /** 按训练计划开练：生成本次快照并加载动作、训练组与重量继承上下文 */
  startWorkoutFromPlan: (planId: string) => Promise<WorkoutSession>;
  /** 当次微调某个动作的目标组次 / 次数 / 休息时长（不回写训练计划） */
  updateTodayExerciseTargets: (
    sessionExerciseId: string,
    patch: { targetSets?: number | null; targetReps?: number | null; restSeconds?: number | null }
  ) => Promise<void>;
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
  plans: [],
  archivedPlans: [],
  weekTypes: [],
  cycleSettings: DEFAULT_CYCLE_SETTINGS,
  effectiveWeekTypeId: WEEK_TYPE_IDS.plain,
  suggestedWeekTypeId: WEEK_TYPE_IDS.plain,
  needsWeeklyConfirm: false,
  activePhase: null,
  inheritanceBySessionExercise: {},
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

          const [
            sessionExercises,
            sets,
            restTimer,
            allPlans,
            weekTypes,
            cycleSettings,
            activePhase,
          ] = await Promise.all([
            activeSession
              ? listSessionExercises(activeSession.id)
              : Promise.resolve<SessionExercise[]>([]),
            activeSession
              ? listSetsBySession(activeSession.id)
              : Promise.resolve<WorkoutSet[]>([]),
            getRestTimerState(),
            listPlans({ includeArchived: true }),
            listWeekTypes(),
            getCycleSettings(),
            getActiveTrainingPhase(),
          ]);

          const inheritanceBySessionExercise = activeSession
            ? await loadInheritanceBySessionExercise({
                session: activeSession,
                sessionExercises,
                exercises,
              })
            : {};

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
            plans: allPlans.filter((plan) => !plan.isArchived),
            archivedPlans: allPlans.filter((plan) => plan.isArchived),
            weekTypes,
            cycleSettings,
            ...deriveEffectiveWeekState(cycleSettings),
            activePhase,
            inheritanceBySessionExercise,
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

    const session = await createSession({
      weekTypeId: get().effectiveWeekTypeId,
      phaseId: get().activePhase?.id ?? null,
    });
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
      inheritanceBySessionExercise: {},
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

  setCycleModeEnabled: async (enabled) => {
    await saveCycleSettings({ cycleModeEnabled: enabled });
    const cycleSettings = await getCycleSettings();
    set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
  },

  selectWeekTypeForCurrentWeek: async (weekTypeId) => {
    const current = get().cycleSettings;
    const sequence = current.cycleSequenceIds.filter((id) => id.trim().length > 0);
    const patch: Partial<CycleSettings> = {
      currentWeekTypeId: weekTypeId,
      confirmedWeekKey: getIsoWeekKey(toLocalDate()),
    };
    // 手动覆盖的周类型在周期顺序中时，把下标对齐到它的位置，下一自然周从其后继续推进
    const sequenceIndex = sequence.indexOf(weekTypeId);
    if (sequenceIndex >= 0) {
      patch.cycleSequenceIndex = sequenceIndex;
    }
    await saveCycleSettings(patch);
    const cycleSettings = await getCycleSettings();
    set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
  },

  confirmCurrentWeekType: async () => {
    const current = get().cycleSettings;
    const nowWeekKey = getIsoWeekKey(toLocalDate());
    const resolved = resolveEffectiveWeekState(current, toLocalDate());
    const sequence = current.cycleSequenceIds.filter((id) => id.trim().length > 0);
    const nextSequenceIndex =
      sequence.length > 0
        ? normalizeSequenceIndex(sequence, resolved.nextSequenceIndex)
        : current.cycleSequenceIndex;
    await saveCycleSettings({
      currentWeekTypeId: resolved.suggestedWeekTypeId,
      confirmedWeekKey: nowWeekKey,
      cycleSequenceIndex: nextSequenceIndex,
    });
    const cycleSettings = await getCycleSettings();
    set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
  },

  setCycleSequence: async (weekTypeIds) => {
    await saveCycleSettings({
      cycleSequenceIds: [...weekTypeIds],
      cycleSequenceIndex: 0,
    });
    const cycleSettings = await getCycleSettings();
    set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
  },

  setTrainingPhaseKind: async (kind) => {
    const activePhase = await setActiveTrainingPhaseKind(kind);
    set({ activePhase });
    return activePhase;
  },

  refreshPlans: async () => {
    const allPlans = await listPlans({ includeArchived: true });
    set({
      plans: allPlans.filter((plan) => !plan.isArchived),
      archivedPlans: allPlans.filter((plan) => plan.isArchived),
    });
  },

  createNewPlan: async (name, note) => {
    const plan = await createPlan({ name, note: note ?? null });
    await get().refreshPlans();
    return plan;
  },

  updatePlanInfo: async (planId, patch) => {
    const updated = await updatePlan(planId, patch);
    await get().refreshPlans();
    return updated;
  },

  archivePlan: async (planId, isArchived) => {
    const updated = await updatePlan(planId, { isArchived });
    await get().refreshPlans();
    return updated;
  },

  loadPlanDetail: async (planId) => getPlanWithDetails(planId),

  addExerciseToPlan: async (planId, exerciseId) => {
    await addPlanExercise({ planId, exerciseId });
    await get().refreshPlans();
  },

  removeExerciseFromPlan: async (planExerciseId) => {
    await removePlanExercise(planExerciseId);
  },

  reorderExercisesInPlan: async (planId, orderedPlanExerciseIds) => {
    await reorderPlanExercises(planId, orderedPlanExerciseIds);
  },

  savePlanTarget: async (input) => {
    await upsertPlanExerciseTarget(input);
  },

  startWorkoutFromPlan: async (planId) => {
    // 周期模式开启且新自然周尚未确认时先自动确认当前生效的周类型（持久化 confirmedWeekKey），
    // 避免用户未点确认条直接开练导致确认条滞留且周类型不一致。
    const currentSettings = get().cycleSettings;
    if (currentSettings.cycleModeEnabled && get().needsWeeklyConfirm) {
      const nowWeekKey = getIsoWeekKey(toLocalDate());
      const resolved = resolveEffectiveWeekState(currentSettings, toLocalDate());
      const sequence = currentSettings.cycleSequenceIds.filter((id) => id.trim().length > 0);
      const nextSequenceIndex =
        sequence.length > 0
          ? normalizeSequenceIndex(sequence, resolved.nextSequenceIndex)
          : currentSettings.cycleSequenceIndex;
      await saveCycleSettings({
        currentWeekTypeId: resolved.suggestedWeekTypeId,
        confirmedWeekKey: nowWeekKey,
        cycleSequenceIndex: nextSequenceIndex,
      });
      const cycleSettings = await getCycleSettings();
      set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
    }

    const { effectiveWeekTypeId, activePhase } = get();
    const { session, sessionExercises, sets } = await startSessionFromPlan({
      planId,
      weekTypeId: effectiveWeekTypeId,
      phaseId: activePhase?.id ?? null,
    });
    await setActiveSessionId(session.id);
    // 新训练从干净的倒计时开始，避免上一场的遗留时间戳串场
    await clearRestTimerState();
    void cancelRestNotification();

    const inheritanceBySessionExercise = await loadInheritanceBySessionExercise({
      session,
      sessionExercises,
      exercises: get().exercises,
      excludeSessionId: session.id,
    });

    set({
      activeSession: session,
      sessionExercises,
      setsBySessionExercise: groupSetsBySessionExercise(sets),
      restEndTimestampMs: null,
      remainingRestSeconds: 0,
      inheritanceBySessionExercise,
    });
    return session;
  },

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
}));
