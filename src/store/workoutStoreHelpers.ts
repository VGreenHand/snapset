import type {
  CycleSettings,
  Exercise,
  ExerciseInheritanceContext,
  SessionExercise,
  WeekType,
  WorkoutSession,
  WorkoutSet,
} from '../types/domain';
import {
  computeRemainingRestSeconds,
  type FollowForwardField,
} from '../domain/workout';
import { resolveEffectiveWeekState } from '../domain/plan';
import { toLocalDate } from '../db/ids';
import { WEEK_TYPE_IDS } from '../db/schema';
import { listExercises } from '../db/repositories/exerciseRepo';
import { listPlans } from '../db/repositories/planRepo';
import { getActiveTrainingPhase, listWeekTypes } from '../db/repositories/cycleRepo';
import { getExerciseSessionContext } from '../db/repositories/inheritanceRepo';
import {
  getActiveSession,
  listRecentSessions,
  listSessionExercises,
} from '../db/repositories/sessionRepo';
import { listSetsBySession } from '../db/repositories/setRepo';
import {
  getActiveSkippedExerciseIds,
  getAutoOpenRestModal,
  getCycleSettings,
  getCustomCyclePresets,
  getInactivityTimeoutMinutes,
  getRestTimerState,
} from '../db/repositories/settingsRepo';
import type { WorkoutStoreState } from './workoutStoreTypes';

/** 连点 +30s / -30s 时合并系统闹钟重调度的防抖窗口（毫秒） */
export const REST_NOTIFICATION_DEBOUNCE_MS = 200;

export async function readStoreSnapshotFromDatabase(): Promise<
  Omit<WorkoutStoreState, 'initialized' | 'dbOpenMs'>
> {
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
    customCyclePresets,
    autoOpenRestModal,
    persistedSkippedExerciseIds,
    inactivityTimeoutMinutes,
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
    getCustomCyclePresets(),
    getAutoOpenRestModal(),
    getActiveSkippedExerciseIds(),
    getInactivityTimeoutMinutes(),
  ]);

  const inheritanceBySessionExercise = activeSession
    ? await loadInheritanceBySessionExercise({
        session: activeSession,
        sessionExercises,
        exercises,
      })
    : {};

  const activeSessionExerciseIds = new Set(
    sessionExercises.map((exercise) => exercise.id)
  );
  const skippedExerciseIds = activeSession
    ? persistedSkippedExerciseIds.filter((id) =>
        activeSessionExerciseIds.has(id)
      )
    : [];

  return {
    exercises,
    recentSessions,
    activeSession,
    sessionExercises,
    skippedExerciseIds,
    setsBySessionExercise: groupSetsBySessionExercise(sets),
    restEndTimestampMs: restTimer.restEndTimestamp,
    restStartTimestamp: restTimer.restStartTimestamp ?? null,
    restSessionExerciseId: restTimer.restSessionExerciseId ?? null,
    remainingRestSeconds: computeRemainingRestSeconds(
      restTimer.restEndTimestamp
    ),
    plans: allPlans.filter((plan) => !plan.isArchived),
    archivedPlans: allPlans.filter((plan) => plan.isArchived),
    weekTypes,
    cycleSettings,
    customCyclePresets,
    ...deriveEffectiveWeekState(cycleSettings),
    activePhase,
    inheritanceBySessionExercise,
    autoOpenRestModal,
    inactivityTimeoutMinutes,
    lastAutoFinishNotice: null,
  };
}

/**
 * 本次训练日志中用户手动改过的字段标记（setId -> 字段集合）。
 * 只服务于「正式组完成后向后跟随」：按字段粒度尊重用户手改的非空值；
 * 仅内存态，不落库、不参与同步（重启后按继承值重新开始本次会话）。
 */
export const manuallyEditedFieldsBySetId = new Map<string, Set<FollowForwardField>>();

export function markSetFieldEdited(setId: string, field: FollowForwardField): void {
  const existing = manuallyEditedFieldsBySetId.get(setId);
  if (existing) {
    existing.add(field);
  } else {
    manuallyEditedFieldsBySetId.set(setId, new Set([field]));
  }
}

/** 开练 / 结束 / 放弃时清空手动编辑标记 */
export function clearManuallyEditedSetFields(): void {
  manuallyEditedFieldsBySetId.clear();
}

export function findSet(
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
export function upsertSet(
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

export function removeSet(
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
export function groupSetsBySessionExercise(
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
export const DEFAULT_CYCLE_SETTINGS: CycleSettings = {
  cycleModeEnabled: false,
  currentWeekTypeId: WEEK_TYPE_IDS.plain,
  confirmedWeekKey: null,
  cycleSequenceIds: [],
  cycleSequenceIndex: 0,
  cycleIndex: 0,
};

/** 周类型/阶段选择结果：由 resolveEffectiveWeekState + 当天本地日期派生 */
export interface EffectiveWeekStateSlice {
  effectiveWeekTypeId: string;
  suggestedWeekTypeId: string;
  needsWeeklyConfirm: boolean;
}

/** 由周期设置与当天本地日期推导生效训练周类型状态（ADR 0001:12-13） */
export function deriveEffectiveWeekState(
  settings: CycleSettings,
  todayLocalDate: string = toLocalDate()
): EffectiveWeekStateSlice {
  const state = resolveEffectiveWeekState(withPreferredCycleIndex(settings), todayLocalDate);
  return {
    effectiveWeekTypeId: state.effectiveWeekTypeId,
    suggestedWeekTypeId: state.suggestedWeekTypeId,
    needsWeeklyConfirm: state.needsWeeklyConfirm,
  };
}

/** 读取周期顺序（过滤空白 id，与域名层 resolveEffectiveWeekState 保持一致） */
export function getCycleOrder(settings: CycleSettings): string[] {
  return settings.cycleSequenceIds.filter((id) => id.trim().length > 0);
}

/** 周期下标规范化：空序列归 0；否则 Math.trunc 后回绕到 [0, length) */
export function normalizeCycleIndex(length: number, index: number): number {
  if (length <= 0) {
    return 0;
  }
  const value = Math.trunc(Number.isFinite(index) ? index : 0);
  return ((value % length) + length) % length;
}

/** 周期下标优先取 cycleIndex，缺失时回退旧字段 cycleSequenceIndex */
export function preferredCycleIndex(settings: CycleSettings, orderLength: number): number {
  const raw = Number.isFinite(settings.cycleIndex)
    ? settings.cycleIndex
    : settings.cycleSequenceIndex;
  return normalizeCycleIndex(orderLength, raw);
}

/**
 * 把 cycleIndex 作为权威下标映射到旧的 cycleSequenceIndex 字段上再交给
 * resolveEffectiveWeekState，确保每周建议按 cycleIndex 推进，同时兼容旧断言。
 */
export function withPreferredCycleIndex(settings: CycleSettings): CycleSettings {
  const order = getCycleOrder(settings);
  if (order.length === 0) {
    return settings;
  }
  return {
    ...settings,
    cycleSequenceIndex: preferredCycleIndex(settings, order.length),
  };
}

/** 取训练日志实际套用的训练周类型 id；未记录时回落到内置 plain */
export function resolveWeekTypeIdForSession(session: WorkoutSession | null | undefined): string {
  const id = session?.weekTypeId;
  return id != null && id.trim().length > 0 ? id : WEEK_TYPE_IDS.plain;
}

/** 校验并规范化从训练计划详情页传入的训练周类型覆盖值；无效或不分周时返回 null */
export function resolveOverrideWeekTypeId(
  overrideWeekTypeId: string | undefined,
  weekTypes: readonly WeekType[]
): string | null {
  if (typeof overrideWeekTypeId !== 'string') {
    return null;
  }
  const normalized = overrideWeekTypeId.trim();
  if (normalized.length === 0 || normalized === WEEK_TYPE_IDS.plain) {
    return null;
  }
  if (weekTypes.length > 0) {
    return weekTypes.some((item) => item.id === normalized) ? normalized : null;
  }
  const builtinCycleIds: readonly string[] = [
    WEEK_TYPE_IDS.strength,
    WEEK_TYPE_IDS.endurance,
    WEEK_TYPE_IDS.deload,
  ];
  return builtinCycleIds.includes(normalized) ? normalized : null;
}

/**
 * 加载单个动作的训练组继承上下文（ADR 0001:16）：
 * 同 (动作, 训练周类型) + 同目标次数，排除进行中的训练日志本身。
 * 找不到动作本体时返回 null（不查库）。
 */
export async function loadExerciseInheritanceContext(input: {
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
export async function loadInheritanceBySessionExercise(input: {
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
