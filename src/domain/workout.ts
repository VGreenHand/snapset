import type {
  ExerciseTrackingInfo,
  SetType,
  TrackingType,
  WorkoutSet,
} from '../types/domain';

/** 负重 / 助力步进（kg） */
export const WEIGHT_STEP_SMALL_KG = 2.5;
export const WEIGHT_STEP_LARGE_KG = 5;

/** 计时动作步进（秒） */
export const DURATION_STEP_SMALL_SECONDS = 15;
export const DURATION_STEP_LARGE_SECONDS = 30;

/** 热身组默认休息（秒），不触发正式组的长组间倒计时 */
export const WARMUP_REST_SECONDS = 60;

/** 正式组兜底休息（秒） */
export const DEFAULT_REST_SECONDS = 120;

/** `+30s` 的默认增量（秒），不设硬上限 */
export const REST_EXTEND_SECONDS = 30;

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * 负重 / 助力步进：一次点击生效 ±2.5 / ±5，减到 0 以下被拦截。
 */
export function stepWeight(current: number, delta: number): number {
  return Math.max(0, roundTo(current + delta, 1));
}

/**
 * 计时步进：一次点击生效 ±15 / ±30，减到 0 以下被拦截。
 */
export function stepDuration(current: number, delta: number): number {
  return Math.max(0, Math.round(current + delta));
}

/**
 * 一个训练组的总次数（用于总容量）。
 * 单侧动作：填了 repsLeft / repsRight 时返回两者之和，否则按 2 × reps 计双侧；
 * 双侧动作直接返回 reps。
 */
export function getSetTotalReps(
  set: Pick<WorkoutSet, 'reps' | 'repsLeft' | 'repsRight'>,
  isUnilateral: boolean
): number {
  if (!isUnilateral) {
    return set.reps ?? 0;
  }
  if (set.repsLeft != null || set.repsRight != null) {
    return (set.repsLeft ?? 0) + (set.repsRight ?? 0);
  }
  return 2 * (set.reps ?? 0);
}

/**
 * 单个训练组的容量（kg）。
 * 热身组、未完成、非负重 × 次数三种情况一律为 0。
 */
export function calculateSetVolume(
  set: Pick<
    WorkoutSet,
    'setType' | 'isCompleted' | 'weightKg' | 'reps' | 'repsLeft' | 'repsRight'
  >,
  exercise: ExerciseTrackingInfo
): number {
  if (set.setType === 'warmup' || !set.isCompleted) {
    return 0;
  }
  if (exercise.trackingType !== 'weight_reps') {
    return 0;
  }
  const totalReps = getSetTotalReps(set, exercise.isUnilateral);
  return roundTo((set.weightKg ?? 0) * totalReps, 2);
}

/** 统计输入：训练组 + 其所属动作的记录方式与单侧标记 */
export interface SessionStatsItem {
  set: WorkoutSet;
  exercise: ExerciseTrackingInfo;
}

export interface SessionStats {
  /** 正式组数（热身组不计） */
  normalSetCount: number;
  /** 热身组数 */
  warmupSetCount: number;
  /** 总容量 kg（热身组不计） */
  totalVolumeKg: number;
  /** 各动作最大负重（PR），键为动作 id；热身组不计 */
  maxWeightByExercise: Record<string, number>;
}

/**
 * 训练日志统计：热身组不计入正式组数、总容量与 PR；
 * 只统计未软删除的训练组，未完成的训练组同样不计入。
 */
export function calculateSessionStats(items: readonly SessionStatsItem[]): SessionStats {
  const stats: SessionStats = {
    normalSetCount: 0,
    warmupSetCount: 0,
    totalVolumeKg: 0,
    maxWeightByExercise: {},
  };

  for (const { set, exercise } of items) {
    if (set.deletedAt || !set.isCompleted) {
      continue;
    }
    if (set.setType === 'warmup') {
      stats.warmupSetCount += 1;
      continue;
    }
    stats.normalSetCount += 1;
    stats.totalVolumeKg += calculateSetVolume(set, exercise);

    if (!set.isCompleted || exercise.trackingType !== 'weight_reps' || set.weightKg == null) {
      continue;
    }
    const previous = stats.maxWeightByExercise[set.exerciseId];
    if (previous == null || set.weightKg > previous) {
      stats.maxWeightByExercise[set.exerciseId] = set.weightKg;
    }
  }

  stats.totalVolumeKg = roundTo(stats.totalVolumeKg, 2);
  return stats;
}

/**
 * 离开进行中训练页时是否应自动静默放弃：
 * 仅统计未软删除且已打勾完成的训练组；0 组完成（没有任何打勾的组）返回 true。
 */
export function shouldAutoDiscardWorkoutOnBack(
  sets: readonly Pick<WorkoutSet, 'deletedAt' | 'isCompleted'>[]
): boolean {
  return !sets.some((set) => set.deletedAt == null && set.isCompleted);
}

/** 重量向后跟进判定所需的最小组信息 */
export interface WeightFollowForwardSet {
  id: string;
  exerciseId: string;
  setIndex: number;
  setType: SetType;
  isCompleted: boolean;
  deletedAt: string | null;
  weightKg: number | null;
  assistWeightKg: number | null;
}

/** 一条待落盘的重量 / 助力同步补丁 */
export interface WeightFollowForwardUpdate {
  setId: string;
  patch: { weightKg: number } | { assistWeightKg: number };
}

export interface WeightFollowForwardInput {
  /** 刚完成打勾的训练组 */
  completedSet: WeightFollowForwardSet;
  /** 该动作的记录方式：负重 × 次数同步 weightKg，助力 × 次数同步 assistWeightKg */
  trackingType: TrackingType;
  /** 同一训练日志下的全部训练组（可含其他动作） */
  sets: readonly WeightFollowForwardSet[];
  /** 本次训练日志中用户手动改过重量 / 助力的训练组 id */
  manuallyEditedSetIds?: ReadonlySet<string>;
}

/**
 * 「正式组完成后重量向后跟进」纯判定（方案 A）：
 * - 仅正式组打勾完成时触发；热身组、计时动作、未完成 / 已软删除组不触发；
 * - 只同步给同训练日志、同动作、setIndex 更大的未完成正式组；
 * - 重量为空的后续组始终补齐；非空但本次会话未被用户手动改过的组也覆盖；
 * - 已完成组、已软删除组与用户手动改过的非空组保持原值；
 * - 助力 × 次数动作只读写 assistWeightKg，负重 × 次数动作只读写 weightKg。
 */
export function computeWeightFollowForwardUpdates(
  input: WeightFollowForwardInput
): WeightFollowForwardUpdate[] {
  const { completedSet, trackingType, sets } = input;
  if (
    completedSet.setType !== 'normal' ||
    !completedSet.isCompleted ||
    completedSet.deletedAt != null
  ) {
    return [];
  }
  if (trackingType === 'duration') {
    return [];
  }

  const isAssist = trackingType === 'assist_reps';
  const sourceWeight = isAssist
    ? completedSet.assistWeightKg
    : completedSet.weightKg;
  if (sourceWeight == null || !Number.isFinite(sourceWeight)) {
    return [];
  }

  const manuallyEdited = input.manuallyEditedSetIds ?? new Set<string>();
  const updates: WeightFollowForwardUpdate[] = [];
  const ordered = [...sets].sort(
    (left, right) => left.setIndex - right.setIndex
  );

  for (const set of ordered) {
    if (set.id === completedSet.id) {
      continue;
    }
    if (set.exerciseId !== completedSet.exerciseId) {
      continue;
    }
    if (set.deletedAt != null || set.setType !== 'normal' || set.isCompleted) {
      continue;
    }
    if (set.setIndex <= completedSet.setIndex) {
      continue;
    }

    const currentWeight = isAssist ? set.assistWeightKg : set.weightKg;
    // 非空且本次会话被用户手动改过：尊重用户填写的值；空值仍按需求补齐。
    if (currentWeight != null && manuallyEdited.has(set.id)) {
      continue;
    }
    if (currentWeight === sourceWeight) {
      continue;
    }

    updates.push({
      setId: set.id,
      patch: isAssist
        ? { assistWeightKg: sourceWeight }
        : { weightKg: sourceWeight },
    });
  }

  return updates;
}

export interface RestDurationOptions {
  /** 按动作覆盖的组间休息（秒） */
  exerciseDefaultRest?: number | null;
  /** 训练周类型的默认组间休息（秒） */
  weekTypeDefaultRest?: number | null;
}

/**
 * 组间休息时长（秒）：热身组恒为 60s；正式组四级优先级：
 * 当次目标覆盖（session_exercise.rest_seconds）→ 动作默认（exercise.default_rest_seconds）
 * → 训练周类型默认（week_type.default_rest_seconds）→ 120s。
 */
export function getRestDurationSeconds(
  setType: SetType,
  options: RestDurationOptions = {}
): number {
  if (setType === 'warmup') {
    return WARMUP_REST_SECONDS;
  }
  return options.exerciseDefaultRest ?? options.weekTypeDefaultRest ?? DEFAULT_REST_SECONDS;
}

/**
 * 倒计时剩余秒数：只信时间戳重算，不回放累计计时。
 * 时间戳缺失视为 0；已过期返回 0。
 */
export function computeRemainingRestSeconds(
  restEndTimestampMs: number | null | undefined,
  nowMs: number = Date.now()
): number {
  if (restEndTimestampMs == null) {
    return 0;
  }
  return Math.max(0, Math.ceil((restEndTimestampMs - nowMs) / 1000));
}

/**
 * 延长倒计时的结束时间戳：`+30s` 不设硬上限。
 * 若原结束时间已过去（或缺失），从 now 起算，避免负剩余时间吞掉增量。
 */
export function extendRestTimestamp(
  currentEndMs: number | null | undefined,
  addSeconds: number = REST_EXTEND_SECONDS,
  nowMs: number = Date.now()
): number {
  const base = Math.max(currentEndMs ?? nowMs, nowMs);
  return base + addSeconds * 1000;
}

/**
 * 在当前休息结束时间戳上增减 `deltaSeconds` 秒（不重置已流逝时间）：
 * - 正数在现有结束时间戳上叠加，负数在现有结束时间戳上扣减；
 * - 原结束时间缺失或已过期时以 now 为基准，避免把增量 / 扣减算进过期时间；
 * - 结果 `<= now` 返回 null，表示倒计时立即结束。
 */
export function adjustRestTimestamp(
  currentEndMs: number | null | undefined,
  deltaSeconds: number,
  nowMs: number = Date.now()
): number | null {
  const base = Math.max(currentEndMs ?? nowMs, nowMs);
  const nextEndMs = base + deltaSeconds * 1000;
  if (!Number.isFinite(nextEndMs) || nextEndMs <= nowMs) {
    return null;
  }
  return nextEndMs;
}

/**
 * 按「本轮已休息时间」重设倒计时时长（大屏预设连续计算）：
 * - 倒计时正在进行中（restStartTimestamp 非空）：从本轮开始时刻加新时长得到目标结束时间；
 *   若目标结束时间 `<= now`，说明已超过新目标，返回 null 表示立即结束倒计时；
 * - 未在倒计时（restStartTimestamp 为空）：按 now + 新时长起算。
 */
export function retargetRestTimestamp(
  restStartTimestamp: number | null,
  newDurationSeconds: number,
  now: number
): number | null {
  if (restStartTimestamp != null) {
    const targetEnd = restStartTimestamp + newDurationSeconds * 1000;
    if (!Number.isFinite(targetEnd) || targetEnd <= now) {
      return null;
    }
    return targetEnd;
  }
  return now + newDurationSeconds * 1000;
}
