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
import type { CreateExerciseInput } from '../db/repositories/exerciseRepo';
import type { SelectablePhaseKind } from '../db/repositories/cycleRepo';
import type {
  ActiveSessionPlanSyncResult,
  PlanSyncCheckResult,
} from '../db/repositories/sessionRepo';
import type { SetUpdate } from '../db/repositories/setRepo';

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
  /**
   * 未活跃超时自动结束训练阈值（分钟，0 表示关闭；默认 120；仅本地 app_settings）。
   * 进行中训练日志超过该时长没有任何已完成训练组时，自动完成或放弃。
   */
  inactivityTimeoutMinutes: number;
  /**
   * 最近一次自动结束训练后、首页展示的可关闭轻提示内容；为 null 表示无提示。
   * `discarded` 为 true 表示 0 组空会话被自动放弃；`endedAt` 为自动完成时截断的结束时间。
   */
  lastAutoFinishNotice: {
    sessionId: string;
    title: string;
    endedAt: string | null;
    discarded: boolean;
  } | null;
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
   * 静默从 SQLite 全量重载 Store（供导入备份后刷新内存状态）：
   * 不重置 initialized、不写虚假的 app_cold_start 日志；无有效进行中倒计时时同步取消系统通知。
   */
  reloadFromDatabase: () => Promise<void>;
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
  /** 持久化未活跃超时自动结束训练阈值（分钟，0 表示关闭）并同步内存状态 */
  setInactivityTimeoutMinutes: (minutes: number) => Promise<void>;
  /** 关闭首页「上次训练已自动结束」轻提示 */
  clearAutoFinishNotice: () => void;
  /**
   * 检查并处理进行中训练日志的未活跃超时：
   * - 超过阈值且有已完成组 → 按最后一组完成时间截断 ended_at 自动落盘完成；
   * - 超过阈值且 0 组已完成 → 自动放弃空会话；
   * - 未超时 / 未开启 / 无进行中训练日志 → 返回 false。
   * 超时结单时同步清理残留倒计时与通知，刷新 store 快照并写入首页轻提示。
   */
  checkAndHandleInactivityTimeout: (nowMs?: number) => Promise<boolean>;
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

export type WorkoutStoreSet = (
  partial:
    | WorkoutStore
    | Partial<WorkoutStore>
    | ((state: WorkoutStore) => WorkoutStore | Partial<WorkoutStore>),
  replace?: false
) => void;

export type WorkoutStoreGet = () => WorkoutStore;
