/**
 * 领域模型（camelCase）与 SQLite 列（snake_case）一一对应。
 * SQLite 的 INTEGER 0/1 在这里映射为 boolean，REAL 对应 number，TEXT 时间戳对应 ISO-8601 字符串。
 * 术语以 GLOSSARY.md 为准：`动作`、`记录方式`、`单侧动作`、`训练组`、`热身组`、
 * `训练计划`、`训练周类型`、`训练阶段`、`训练日志`。
 */

/** 记录方式：负重 × 次数 / 计时 / 助力 × 次数 */
export type TrackingType = 'weight_reps' | 'duration' | 'assist_reps';

/** 肌群分类 */
export type MuscleGroup = '胸' | '背' | '肩' | '腿' | '手臂' | '核心' | '全身';

/** 训练组类型：正式组 / 热身组 */
export type SetType = 'normal' | 'warmup';

/** 训练日志状态：进行中 / 已完成 */
export type SessionStatus = 'active' | 'done';

/** 内置训练周类型编码 */
export type WeekTypeCode = 'plain' | 'strength' | 'endurance' | 'deload';

/** 训练阶段分类 */
export type TrainingPhaseKind = 'bodybuilding' | 'cutting' | 'custom';

/** 需同步实体的公共列 */
export interface SyncableEntity {
  /** UUID v4，客户端生成 */
  id: string;
  /** ISO-8601 UTC */
  createdAt: string;
  /** ISO-8601 UTC，LWW 比较键 */
  updatedAt: string;
  /** 软删除时间戳，非空即已删除 */
  deletedAt: string | null;
  /** 服务端分配序号，本地写入为 0 */
  serverSeq: number;
}

/** 动作：不含教学媒体 */
export interface Exercise extends SyncableEntity {
  name: string;
  muscleGroup: MuscleGroup;
  /** 记录方式 */
  trackingType: TrackingType;
  /** 单侧动作：一个训练组包含左右两侧，次数记每侧次数 */
  isUnilateral: boolean;
  /** 按动作覆盖组间休息，空则跟随训练周类型 */
  defaultRestSeconds: number | null;
  /** 归档仍参与历史曲线，区别于软删除 */
  isArchived: boolean;
  sortOrder: number;
}

/** 训练计划：模板不存重量 */
export interface Plan extends SyncableEntity {
  name: string;
  note: string | null;
  /** 归档仍参与历史曲线，区别于软删除 */
  isArchived: boolean;
  sortOrder: number;
}

/** 训练周类型 */
export interface WeekType extends SyncableEntity {
  code: WeekTypeCode;
  name: string;
  isBuiltin: boolean;
  defaultRestSeconds: number;
  cyclePosition: number | null;
  sortOrder: number;
}

/** 训练计划的动作清单：一份清单，所有训练周类型共享 */
export interface PlanExercise extends SyncableEntity {
  planId: string;
  exerciseId: string;
  position: number;
}

/** 正交预设：同一动作在每个训练周类型下各一套目标组次与休息时长 */
export interface PlanExerciseTarget extends SyncableEntity {
  planExerciseId: string;
  weekTypeId: string;
  /** 目标正式组数（不含热身组） */
  targetSets: number | null;
  /** 目标次数；单侧动作为每侧次数 */
  targetReps: number | null;
  restSeconds: number | null;
}

/** 训练计划详情中的单个动作条目：动作本体 + 按训练周类型索引的正交目标 */
export interface PlanExerciseItem {
  planExercise: PlanExercise;
  exercise: Exercise;
  /** 键为训练周类型 id；训练计划模板不存重量（ADR 0001:14） */
  targetsByWeekType: Record<string, PlanExerciseTarget>;
}

/** 训练计划详情：计划本体 + 按 position 排序的动作条目 */
export interface PlanDetail {
  plan: Plan;
  items: PlanExerciseItem[];
}

/** 周期模式运行态：仅本地 app_settings，不参与同步，也不回写训练计划模板 */
export interface CycleSettings {
  cycleModeEnabled: boolean;
  currentWeekTypeId: string;
  /** 已确认的训练周类型所归属的自然周键（YYYY-Www）；null 表示尚未确认过 */
  confirmedWeekKey: string | null;
  /** 可选周期顺序（训练周类型 id 列表）；空表示不自动推进 */
  cycleSequenceIds: string[];
  cycleSequenceIndex: number;
}

/** 自定义周期预设：仅本地 app_settings，不参与同步；sequence 为训练周类型 id 有序列表 */
export interface CustomCyclePreset {
  id: string;
  name: string;
  sequence: string[];
}

/** 渐进提示文案（受训练阶段影响，ADR 0001:17） */
export type ProgressionHintText =
  | '可尝试加重'
  | '可尝试减助力'
  | '可尝试延长时间'
  | '保持住了'
  | '掉重量'
  | '助力增加'
  | '上次全部完成';

/** 开练时单个动作的重量继承上下文：同 (动作, 训练周类型) + 同目标次数 */
export interface ExerciseInheritanceContext {
  exerciseId: string;
  weekTypeId: string;
  targetReps: number | null;
  /** 动作的记录方式：渐进提示按记录方式区分文案（助力 / 计时 / 负重） */
  trackingType: TrackingType;
  /** 同目标次数历史正式组的最近重量；无记录为 null */
  inheritedWeightKg: number | null;
  /** 助力 × 次数动作的继承助力重量；无记录为 null */
  inheritedAssistWeightKg: number | null;
  /** 其他训练周类型最近记录的灰字提示；无记录为 null */
  otherWeekTypeHint: string | null;
  /** 动作旁「上次：3×3 @ 90kg」；无记录为 null */
  lastPerformanceText: string | null;
  /** 上次是否全部正式组按计划次数完成 */
  completedAsPlanned: boolean;
  lastWorkingWeightKg: number | null;
  previousSessionWeightKg: number | null;
}

/** 训练阶段：与训练周类型相互独立 */
export interface TrainingPhase extends SyncableEntity {
  name: string;
  kind: TrainingPhaseKind | null;
  startedAt: string | null;
  endedAt: string | null;
}

/** 训练日志 */
export interface WorkoutSession extends SyncableEntity {
  /** 空 = 空白开练 */
  planId: string | null;
  weekTypeId: string | null;
  phaseId: string | null;
  title: string | null;
  status: SessionStatus;
  /** 本地日期 YYYY-MM-DD，训练日历分组键 */
  localDate: string;
  startedAt: string;
  endedAt: string | null;
  note: string | null;
}

/** 当日快照：开练时从训练计划 + 训练周类型生成，当天改动不回写模板 */
export interface SessionExercise extends SyncableEntity {
  sessionId: string;
  exerciseId: string;
  position: number;
  targetSets: number | null;
  targetReps: number | null;
  restSeconds: number | null;
}

/** 训练组：同时存目标次数与实际执行 */
export interface WorkoutSet extends SyncableEntity {
  sessionId: string;
  sessionExerciseId: string | null;
  exerciseId: string;
  /** 该动作内的序号 */
  setIndex: number;
  setType: SetType;
  targetReps: number | null;
  /** 负重；哑铃为单只重量 */
  weightKg: number | null;
  /** 实际次数；单侧动作为每侧次数 */
  reps: number | null;
  /** 记录方式 = 计时 */
  durationSeconds: number | null;
  /** 记录方式 = 助力 × 次数 */
  assistWeightKg: number | null;
  /** 可选：左右侧不一致时分别记录 */
  repsLeft: number | null;
  repsRight: number | null;
  isCompleted: boolean;
  completedAt: string | null;
}

/** 统计口径需要的最小动作信息 */
export type ExerciseTrackingInfo = Pick<Exercise, 'trackingType' | 'isUnilateral'>;
