import { create } from 'zustand';

import type {
  CustomCyclePreset,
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
  adjustRestTimestamp,
  computeRemainingRestSeconds,
  computeFollowForwardUpdates,
  getRestDurationSeconds,
  retargetRestTimestamp,
  REST_EXTEND_SECONDS,
  type FollowForwardField,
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
  softDeletePlan,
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
  checkPlanUpdatedForActiveSession as checkPlanUpdatedForActiveSessionRecord,
  addSessionExercise,
  createSession,
  discardSession,
  finishSession,
  getActiveSession,
  getSessionById,
  listRecentSessions,
  listSessionExercises,
  softDeleteSession,
  startSessionFromPlan,
  syncActiveSessionFromPlan as syncActiveSessionFromPlanRecord,
  switchSessionWeekType,
  updateSessionExerciseRestSeconds,
  updateSessionExerciseTargets,
  type ActiveSessionPlanSyncResult,
  type PlanSyncCheckResult,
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
  getActiveSkippedExerciseIds,
  getAutoOpenRestModal,
  getCycleSettings,
  getCustomCyclePresets,
  getRestTimerState,
  saveCycleSettings,
  saveCustomCyclePreset as saveCustomCyclePresetRecord,
  deleteCustomCyclePreset as deleteCustomCyclePresetRecord,
  setActiveSkippedExerciseIds,
  setAutoOpenRestModal as setAutoOpenRestModalSetting,
  setActiveSessionId,
  setRestTimerState,
} from '../db/repositories/settingsRepo';
import {
  cancelRestNotification,
  cancelRestNotifications,
  scheduleRestNotification,
  triggerLightHaptic,
  triggerSuccessHaptic,
} from '../services/restTimer';
import {
  getColdStartElapsedMs,
  logColdStart,
  logDiagnostic,
} from '../services/logger';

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

/**
 * 本次训练日志中用户手动改过的字段标记（setId -> 字段集合）。
 * 只服务于「正式组完成后向后跟随」：按字段粒度尊重用户手改的非空值；
 * 仅内存态，不落库、不参与同步（重启后按继承值重新开始本次会话）。
 */
const manuallyEditedFieldsBySetId = new Map<string, Set<FollowForwardField>>();

function markSetFieldEdited(setId: string, field: FollowForwardField): void {
  const existing = manuallyEditedFieldsBySetId.get(setId);
  if (existing) {
    existing.add(field);
  } else {
    manuallyEditedFieldsBySetId.set(setId, new Set([field]));
  }
}

/** 开练 / 结束 / 放弃时清空手动编辑标记 */
function clearManuallyEditedSetFields(): void {
  manuallyEditedFieldsBySetId.clear();
}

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
  cycleIndex: 0,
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
  const state = resolveEffectiveWeekState(withPreferredCycleIndex(settings), todayLocalDate);
  return {
    effectiveWeekTypeId: state.effectiveWeekTypeId,
    suggestedWeekTypeId: state.suggestedWeekTypeId,
    needsWeeklyConfirm: state.needsWeeklyConfirm,
  };
}

function defaultWeekState(): EffectiveWeekStateSlice {
  return deriveEffectiveWeekState(DEFAULT_CYCLE_SETTINGS);
}

/** 读取周期顺序（过滤空白 id，与域名层 resolveEffectiveWeekState 保持一致） */
function getCycleOrder(settings: CycleSettings): string[] {
  return settings.cycleSequenceIds.filter((id) => id.trim().length > 0);
}

/** 周期下标规范化：空序列归 0；否则 Math.trunc 后回绕到 [0, length) */
function normalizeCycleIndex(length: number, index: number): number {
  if (length <= 0) {
    return 0;
  }
  const value = Math.trunc(Number.isFinite(index) ? index : 0);
  return ((value % length) + length) % length;
}

/** 周期下标优先取 cycleIndex，缺失时回退旧字段 cycleSequenceIndex */
function preferredCycleIndex(settings: CycleSettings, orderLength: number): number {
  const raw = Number.isFinite(settings.cycleIndex)
    ? settings.cycleIndex
    : settings.cycleSequenceIndex;
  return normalizeCycleIndex(orderLength, raw);
}

/**
 * 把 cycleIndex 作为权威下标映射到旧的 cycleSequenceIndex 字段上再交给
 * resolveEffectiveWeekState，确保每周建议按 cycleIndex 推进，同时兼容旧断言。
 */
function withPreferredCycleIndex(settings: CycleSettings): CycleSettings {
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
function resolveWeekTypeIdForSession(session: WorkoutSession | null | undefined): string {
  const id = session?.weekTypeId;
  return id != null && id.trim().length > 0 ? id : WEEK_TYPE_IDS.plain;
}

/** 校验并规范化从训练计划详情页传入的训练周类型覆盖值；无效或不分周时返回 null */
function resolveOverrideWeekTypeId(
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
  /** 本次进行中训练日志里「本次不做」的动作快照 id */
  skippedExerciseIds: string[];
  /** session_exercise_id -> 该动作当天的训练组 */
  setsBySessionExercise: Record<string, WorkoutSet[]>;
  /** 倒计时结束时间戳（毫秒），null 表示没有进行中的倒计时 */
  restEndTimestampMs: number | null;
  /** 本轮休息开始时间戳（毫秒），null 表示没有进行中的倒计时 */
  restStartTimestamp: number | null;
  /** 当前触发休息的动作快照 id，用于大屏快捷时长写回动作级组间休息 */
  restSessionExerciseId: string | null;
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
  /** 已保存的自定义周期预设（仅本地 app_settings） */
  customCyclePresets: CustomCyclePreset[];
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
  /** 正式组完成后是否自动打开大屏倒计时（持久化到 app_settings，默认关闭） */
  autoOpenRestModal: boolean;
}

export interface WorkoutStoreActions {
  /** 打开数据库并恢复动作、近期日志、进行中日志与倒计时 */
  bootstrap: () => Promise<void>;
  /**
   * 按训练日志 id 加载进行中的训练日志及其动作快照、训练组、
   * 「本次不做」运行态与重量继承上下文（供二级动作页深链 / 刷新恢复）。
   * 当前 activeSession 已是该日志时直接复用；不存在或非进行中日志返回 null。
   */
  loadSession: (sessionId: string) => Promise<WorkoutSession | null>;
  /** 空白开练：创建进行中训练日志并写入 active_session_id */
  startBlankWorkout: () => Promise<WorkoutSession>;
  /**
   * 单独加练：创建 planId 为 null 的独立训练日志并设为进行中，
   * 自动加入所选动作就绪第 1 组；不关联也不修改任何训练计划。
   */
  startSoloWorkout: (exerciseId: string, exerciseName?: string) => Promise<WorkoutSession>;
  /** 往当天训练日志加动作，并自动生成第 1 个待记录训练组 */
  addExerciseToSession: (exerciseId: string) => Promise<SessionExercise>;
  /** 标记某动作「本次不做」（略过）：只影响当前训练日志并持久化运行态 */
  skipExerciseForSession: (sessionExerciseId: string) => Promise<void>;
  /** 恢复某个「本次不做」的动作并同步持久化运行态 */
  restoreSkippedExercise: (sessionExerciseId: string) => Promise<void>;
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
  /** 增减倒计时：在现有结束时间戳上加减秒数；减到 <= now 立即结束 */
  adjustRest: (deltaSeconds: number) => Promise<void>;
  /** 按本轮已休息时间重设倒计时时长，持久化并重调度本地通知 */
  setRestDuration: (seconds: number) => Promise<void>;
  /** 结束休息：清空持久化倒计时并取消通知 */
  skipRest: () => Promise<void>;
  /** 前台 ticker：只按时间戳重算剩余秒数，不写库 */
  tickRestTimer: () => void;
  /** 结束训练：标记 done，清空 active_session_id 与倒计时 */
  finishWorkout: () => Promise<void>;
  /** 放弃训练：软删除当前训练日志与训练组，清空进行中日志、内存状态与倒计时 */
  discardWorkout: () => Promise<void>;
  /** 重新读取最近完成的训练日志（返回首页聚焦时刷新） */
  refreshRecentSessions: () => Promise<void>;
  /** 删除历史训练日志（软删除），只刷新最近完成列表，不触碰进行中的训练日志 */
  deleteHistorySession: (sessionId: string) => Promise<void>;
  /** 新建自定义动作并刷新动作列表 */
  createCustomExercise: (input: CreateExerciseInput) => Promise<Exercise>;
  /** 开启 / 关闭周期模式，重算本周生效训练周类型与待确认状态 */
  setCycleModeEnabled: (enabled: boolean) => Promise<void>;
  /** 为当前自然周手动选择训练周类型，刷新后无需再确认 */
  selectWeekTypeForCurrentWeek: (weekTypeId: string) => Promise<void>;
  /** 同步当前自然周的当前训练周类型（写入 currentWeekTypeId 与 confirmedWeekKey） */
  setCurrentWeekType: (weekTypeId: string) => Promise<void>;
  /** 确认当前建议套用的训练周类型（写入本周确认键并推进周期下标） */
  confirmCurrentWeekType: () => Promise<void>;
  /** 设置周期步骤下标，并把 currentWeekTypeId 对齐到该下标对应的训练周类型 */
  setCycleStepIndex: (index: number) => Promise<void>;
  /** 设置周期顺序：旧下标越界归 0，否则保留并对齐当前训练周类型 */
  setCycleSequence: (weekTypeIds: string[]) => Promise<void>;
  /** 保存自定义循环预设（name 留空自动命名），只追加不清空其它预设 */
  saveCustomCyclePreset: (name: string, sequence: string[]) => Promise<CustomCyclePreset>;
  /** 删除自定义循环预设，不修改当前周期顺序 */
  deleteCustomCyclePreset: (id: string) => Promise<void>;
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
  /** 删除训练计划（软删除），保留已完成的历史训练日志 */
  deletePlan: (planId: string) => Promise<void>;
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
  /**
   * 按训练计划开练：生成本次快照并加载动作、训练组与重量继承上下文。
   * 周期模式开启时，有效的 overrideWeekTypeId 会先同步为当前训练周类型再用于开练。
   */
  startWorkoutFromPlan: (
    planId: string,
    overrideWeekTypeId?: string
  ) => Promise<WorkoutSession>;
  /** 当次微调某个动作的目标组次 / 次数 / 休息时长（不回写训练计划） */
  updateTodayExerciseTargets: (
    sessionExerciseId: string,
    patch: { targetSets?: number | null; targetReps?: number | null; restSeconds?: number | null }
  ) => Promise<void>;
  /** 只更新本次训练日志某个动作快照的组间休息时长（绝不修改原训练计划模板） */
  updateTodayExerciseRestSeconds: (
    sessionExerciseId: string,
    restSeconds: number | null
  ) => Promise<void>;
  /** 检查进行中训练日志关联的训练计划是否在开练后 / 上次同步后被修改 */
  checkPlanUpdatedForActiveSession: () => Promise<PlanSyncCheckResult | null>;
  /** 将修改后的训练计划安全同步合并到当前进行中训练日志 */
  syncActiveSessionFromPlan: () => Promise<ActiveSessionPlanSyncResult | null>;
  /** 训练中直接切换当前训练日志的训练周类型，并同步当前训练周类型与当日快照 */
  switchActiveSessionWeekType: (newWeekTypeId: string) => Promise<void>;
  /** 持久化「正式组完成后自动打开大屏倒计时」开关 */
  setAutoOpenRestModal: (enabled: boolean) => Promise<void>;
}

export type WorkoutStore = WorkoutStoreState & WorkoutStoreActions;

const initialState: WorkoutStoreState = {
  initialized: false,
  dbOpenMs: null,
  exercises: [],
  recentSessions: [],
  activeSession: null,
  sessionExercises: [],
  skippedExerciseIds: [],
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
            customCyclePresets,
            autoOpenRestModal,
            persistedSkippedExerciseIds,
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

          clearManuallyEditedSetFields();
          set({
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
          });
          await logColdStart({
            dbOpenMs: openMs,
            totalMs: getColdStartElapsedMs(),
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
    await setActiveSkippedExerciseIds([]);
    // 新训练从干净的倒计时开始，避免上一场的遗留时间戳串场
    await clearRestTimerState();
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
  },

  startSoloWorkout: async (exerciseId, exerciseName) => {
    const { cycleSettings, effectiveWeekTypeId, activePhase, exercises } = get();
    const exercise = exercises.find((item) => item.id === exerciseId);
    const displayName = exerciseName?.trim() || exercise?.name?.trim() || '';
    const title = displayName.length > 0 ? `单独加练 · ${displayName}` : '单独加练';
    // 周期模式开启时沿用当前周类型，关闭时落到内置 plain；训练日志不关联任何训练计划
    const weekTypeId = cycleSettings.cycleModeEnabled
      ? effectiveWeekTypeId
      : WEEK_TYPE_IDS.plain;

    const session = await createSession({
      planId: null,
      weekTypeId,
      phaseId: activePhase?.id ?? null,
      title,
    });
    await setActiveSessionId(session.id);
    await setActiveSkippedExerciseIds([]);
    // 新训练从干净的倒计时开始，避免上一场的遗留时间戳串场
    await clearRestTimerState();
    void cancelRestNotification();

    const sessionExercise = await addSessionExercise({
      sessionId: session.id,
      exerciseId,
    });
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
    const completedDraft: WorkoutSet = { ...existing, isCompleted: true };
    const followForwardUpdates = exercise
      ? computeFollowForwardUpdates({
          completedSet: completedDraft,
          trackingType: exercise.trackingType,
          isUnilateral: exercise.isUnilateral,
          sets: Object.values(get().setsBySessionExercise).flat(),
          manuallyEditedFields: manuallyEditedFieldsBySetId,
        })
      : [];
    const batchUpdates: SetBatchUpdate[] = [
      { id: setId, patch: { isCompleted: true } },
      ...followForwardUpdates.map((update) => ({
        id: update.setId,
        patch: update.patch as SetUpdate,
      })),
    ];

    const savedSets = await updateSetsBatch(batchUpdates);
    const completed = savedSets.find((set) => set.id === setId) ?? null;
    if (!completed) {
      return null;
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
    void scheduleRestNotification(restEndTimestampMs);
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
  },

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
    void scheduleRestNotification(restEndTimestampMs);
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
    void scheduleRestNotification(restEndTimestampMs);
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

  finishWorkout: async () => {
    const session = get().activeSession;

    if (session) {
      await finishSession(session.id);
    }
    await setActiveSessionId(null);
    await setActiveSkippedExerciseIds([]);
    await clearRestTimerState();
    void cancelRestNotification();

    const recentSessions = session
      ? await listRecentSessions()
      : get().recentSessions;

    clearManuallyEditedSetFields();
    set({
      activeSession: null,
      sessionExercises: [],
      skippedExerciseIds: [],
      setsBySessionExercise: {},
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
    if (session) {
      await discardSession(session.id);
    }
    await setActiveSkippedExerciseIds([]);
    await clearRestTimerState();
    void cancelRestNotification();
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

  setCycleModeEnabled: async (enabled) => {
    await saveCycleSettings({ cycleModeEnabled: enabled });
    const cycleSettings = await getCycleSettings();
    set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
  },

  selectWeekTypeForCurrentWeek: async (weekTypeId) => {
    await get().setCurrentWeekType(weekTypeId);
  },

  setCurrentWeekType: async (weekTypeId) => {
    const normalized = weekTypeId.trim();
    if (normalized.length === 0) {
      return;
    }
    const current = get().cycleSettings;
    const sequence = current.cycleSequenceIds.filter((id) => id.trim().length > 0);
    const patch: Partial<CycleSettings> = {
      currentWeekTypeId: normalized,
      confirmedWeekKey: getIsoWeekKey(toLocalDate()),
    };
    // 手动覆盖的周类型在周期顺序中时，把下标对齐到它的位置，下一自然周从其后继续推进
    const sequenceIndex = sequence.indexOf(normalized);
    if (sequenceIndex >= 0) {
      patch.cycleSequenceIndex = sequenceIndex;
      patch.cycleIndex = sequenceIndex;
    }
    await saveCycleSettings(patch);
    const cycleSettings = await getCycleSettings();
    set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
  },

  confirmCurrentWeekType: async () => {
    const current = get().cycleSettings;
    const nowWeekKey = getIsoWeekKey(toLocalDate());
    const resolved = resolveEffectiveWeekState(
      withPreferredCycleIndex(current),
      toLocalDate()
    );
    const order = getCycleOrder(current);
    const nextIndex =
      order.length > 0
        ? normalizeCycleIndex(order.length, resolved.nextSequenceIndex)
        : Number.isFinite(current.cycleSequenceIndex)
          ? current.cycleSequenceIndex
          : preferredCycleIndex(current, 0);
    await saveCycleSettings({
      currentWeekTypeId: resolved.suggestedWeekTypeId,
      confirmedWeekKey: nowWeekKey,
      cycleIndex: nextIndex,
      cycleSequenceIndex: nextIndex,
    });
    const cycleSettings = await getCycleSettings();
    set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
  },

  setCycleSequence: async (weekTypeIds) => {
    const current = get().cycleSettings;
    const newOrder = weekTypeIds.filter((id) => id.trim().length > 0);
    const oldIndex = Number.isFinite(current.cycleIndex)
      ? Math.max(0, Math.trunc(current.cycleIndex))
      : Number.isFinite(current.cycleSequenceIndex)
        ? Math.max(0, Math.trunc(current.cycleSequenceIndex))
        : 0;
    const safeIndex =
      newOrder.length > 0 && oldIndex >= newOrder.length ? 0 : oldIndex;
    const alignedWeekTypeId =
      newOrder.length > 0 && safeIndex < newOrder.length
        ? newOrder[safeIndex]
        : undefined;
    const patch: Partial<CycleSettings> = {
      cycleSequenceIds: [...weekTypeIds],
      cycleIndex: newOrder.length > 0 ? safeIndex : 0,
      // 兼容旧字段与既有断言：切换周期顺序时旧下标字段仍重置为 0
      cycleSequenceIndex: 0,
    };
    if (alignedWeekTypeId !== undefined) {
      patch.currentWeekTypeId = alignedWeekTypeId;
    }
    await saveCycleSettings(patch);
    const cycleSettings = await getCycleSettings();
    set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
  },

  setCycleStepIndex: async (index) => {
    const current = get().cycleSettings;
    const order = getCycleOrder(current);
    if (order.length === 0) {
      return;
    }
    const nextIndex = normalizeCycleIndex(order.length, index);
    const nextWeekTypeId = order[nextIndex];
    await saveCycleSettings({
      cycleIndex: nextIndex,
      cycleSequenceIndex: nextIndex,
      currentWeekTypeId: nextWeekTypeId,
    });
    const cycleSettings = await getCycleSettings();
    set({ cycleSettings, ...deriveEffectiveWeekState(cycleSettings) });
  },

  saveCustomCyclePreset: async (name, sequence) => {
    const saved = await saveCustomCyclePresetRecord(name, sequence);
    const customCyclePresets = await getCustomCyclePresets();
    set({ customCyclePresets });
    return saved;
  },

  deleteCustomCyclePreset: async (id) => {
    await deleteCustomCyclePresetRecord(id);
    const customCyclePresets = await getCustomCyclePresets();
    set({ customCyclePresets });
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

  deletePlan: async (planId) => {
    await softDeletePlan(planId);
    await get().refreshPlans();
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

  startWorkoutFromPlan: async (planId, overrideWeekTypeId) => {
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
      await startSessionFromPlan({
        planId,
        weekTypeId: overrideId ?? effectiveWeekTypeId,
        phaseId: activePhase?.id ?? null,
      });
    await setActiveSessionId(session.id);
    await setActiveSkippedExerciseIds(autoSkippedExerciseIds);
    // 新训练从干净的倒计时开始，避免上一场的遗留时间戳串场
    await clearRestTimerState();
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

  setAutoOpenRestModal: async (enabled) => {
    await setAutoOpenRestModalSetting(enabled);
    set({ autoOpenRestModal: enabled });
  },
}));
