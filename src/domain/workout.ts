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

    if (exercise.trackingType !== 'weight_reps' || set.weightKg == null) {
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
 * 未活跃超时默认阈值（分钟）：120 分钟。
 * 支持在「我的 → 训练偏好」配置 关闭 / 60 / 90 / 120 / 180 分钟，0 表示关闭。
 */
export const DEFAULT_INACTIVITY_TIMEOUT_MINUTES = 120;

/** 未活跃自动结束训练判定输入 */
export interface SessionInactivityTimeoutInput {
  /** 训练日志开始时间（ISO 字符串）；无已完成组时作为基准 */
  startedAt: string;
  /** 最后一组已完成训练组的完成时间（ISO 字符串）；有已完成组时作为基准 */
  lastCompletedAt: string | null;
  /** 该训练日志已完成（未软删除且 is_completed = 1）的训练组数量 */
  completedSetCount: number;
  /** 当前时间戳（毫秒） */
  nowMs: number;
  /** 未活跃阈值（分钟）；<= 0 表示关闭 */
  timeoutMinutes: number;
}

/** 未活跃自动结束判定结果 */
export type SessionInactivityTimeoutVerdict =
  | { timedOut: false }
  | {
      timedOut: true;
      /** finish：已有已完成组，按最后一组完成时间截断 ended_at 自动完成；discard：0 组，自动放弃空会话 */
      action: 'finish';
      /** 截断后的结束时间（ISO 字符串），保证 >= startedAt */
      endedAt: string;
    }
  | { timedOut: true; action: 'discard' };

/**
 * 未活跃超时纯判定（Issue #4）：
 * - `timeoutMinutes <= 0` 表示关闭，直接判定未超时；
 * - 基准时间 `refIso = lastCompletedAt ?? startedAt`；
 * - 当 `nowMs - Date.parse(refIso) > timeoutMinutes * 60_000` 视为超时：
 *   - `completedSetCount > 0` → 按最后一组完成时间截断 `endedAt`（确保 `endedAt >= startedAt`）
 *     自动落盘完成训练；
 *   - `completedSetCount === 0` → 自动放弃空会话。
 * 其余情况判定未超时。
 */
export function evaluateSessionInactivityTimeout(
  input: SessionInactivityTimeoutInput
): SessionInactivityTimeoutVerdict {
  const { timeoutMinutes, completedSetCount, nowMs } = input;
  if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
    return { timedOut: false };
  }

  const refIso =
    input.lastCompletedAt != null && input.lastCompletedAt.trim() !== ''
      ? input.lastCompletedAt
      : input.startedAt;
  const refMs = Date.parse(refIso);
  if (!Number.isFinite(refMs)) {
    return { timedOut: false };
  }
  if (nowMs - refMs <= timeoutMinutes * 60_000) {
    return { timedOut: false };
  }

  if (completedSetCount > 0) {
    const startedMs = Date.parse(input.startedAt);
    const endedMs =
      Number.isFinite(startedMs) && refMs < startedMs ? startedMs : refMs;
    return {
      timedOut: true,
      action: 'finish',
      endedAt: new Date(endedMs).toISOString(),
    };
  }
  return { timedOut: true, action: 'discard' };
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

/** 训练完成前统计未完成组所需的最小动作快照 */
export interface StartedExerciseSets {
  /** session_exercises.id（当日快照动作 id） */
  id: string;
  sets: readonly {
    isCompleted?: boolean;
    deletedAt?: string | null;
  }[];
}

/**
 * 统计「已开始但仍有未完成组」的动作里未完成组的数量：
 * - 已略过的动作不计入；
 * - 全程 0 组完成的动作（未做动作）不计入；
 * - 仅统计已至少完成 1 组、但仍存在未完成组的动作，且只累计该动作的未完成组数。
 */
export function countUncompletedSetsInStartedExercises(
  exercises: readonly StartedExerciseSets[],
  skippedIds?: readonly string[] | ReadonlySet<string>
): number {
  let uncompletedCount = 0;
  for (const exercise of exercises) {
    if (isSkippedExerciseId(skippedIds, exercise.id)) {
      continue;
    }
    const visibleSets = exercise.sets.filter((set) => set.deletedAt == null);
    const hasCompletedSet = visibleSets.some((set) => set.isCompleted === true);
    if (!hasCompletedSet) {
      continue;
    }
    uncompletedCount += visibleSets.filter(
      (set) => set.isCompleted !== true
    ).length;
  }
  return uncompletedCount;
}

/** 完成训练前弹窗判定所需的输入（StartedExerciseSets 基础上补充目标组数） */
export interface BlockingUncompletedExerciseSets extends StartedExerciseSets {
  /** 目标正式组数；null 表示自由训练 / 无计划动作 */
  targetSets?: number | null;
  /** 动作快照软删除时间；非空跳过 */
  deletedAt?: string | null;
}

/**
 * 统计「完成训练」前需要弹窗提醒的未完成组数量（方案 2A）：
 * - 已软删除快照、已略过（skippedIds）的动作不计入；
 * - 自由训练 / 无计划动作（targetSets == null）且已有至少 1 组完成时，自动续出的占位未完成组不计入；
 * - 其余情况（有计划目标 targetSets != null 的未完成组，或无计划动作但 0 组完成的未完成组）正常计入。
 */
export function countBlockingUncompletedSets(
  exercises: readonly BlockingUncompletedExerciseSets[],
  skippedIds?: readonly string[] | ReadonlySet<string>
): number {
  let uncompletedCount = 0;
  for (const exercise of exercises) {
    if (
      exercise.deletedAt != null ||
      isSkippedExerciseId(skippedIds, exercise.id)
    ) {
      continue;
    }
    const visibleSets = exercise.sets.filter((set) => set.deletedAt == null);
    if (exercise.targetSets == null) {
      const hasCompletedSet = visibleSets.some(
        (set) => set.isCompleted === true
      );
      if (hasCompletedSet) {
        continue;
      }
    }
    uncompletedCount += visibleSets.filter(
      (set) => set.isCompleted !== true
    ).length;
  }
  return uncompletedCount;
}

/** 重量向后跟进判定所需的最小组信息 */
export interface WeightFollowForwardSet {
  id: string;
  sessionExerciseId?: string | null;
  exerciseId: string;
  setIndex: number;
  setType: SetType;
  isCompleted: boolean;
  deletedAt: string | null;
  weightKg: number | null;
  assistWeightKg: number | null;
  /** 实际次数；单侧动作每侧次数 */
  reps?: number | null;
  repsLeft?: number | null;
  repsRight?: number | null;
  /** 计时动作实际时长（秒） */
  durationSeconds?: number | null;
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

/** 向后跟随的字段粒度手改标记：weight 同时覆盖 weightKg / assistWeightKg */
export type FollowForwardField = 'weight' | 'reps' | 'duration';

/** 字段级向后跟随补丁（绝不包含 targetReps，严格保持目标次数不变，ADR 0001） */
export interface FollowForwardPatch {
  weightKg?: number;
  assistWeightKg?: number;
  reps?: number;
  repsLeft?: number;
  repsRight?: number;
  durationSeconds?: number;
}

export interface FollowForwardUpdate {
  setId: string;
  patch: FollowForwardPatch;
}

export interface FollowForwardInput {
  /** 刚完成打勾的训练组 */
  completedSet: WeightFollowForwardSet;
  /** 该动作的记录方式 */
  trackingType: TrackingType;
  /** 同一训练日志下的全部训练组（可含其他动作） */
  sets: readonly WeightFollowForwardSet[];
  /** 是否单侧动作：单侧时同步 repsLeft / repsRight */
  isUnilateral?: boolean;
  /** 按字段粒度记录的手改标记（setId -> 手改过的字段集合） */
  manuallyEditedFields?: ReadonlyMap<string, ReadonlySet<FollowForwardField>>;
  /** 兼容旧调用：整组字段都视为被用户手改 */
  manuallyEditedSetIds?: ReadonlySet<string>;
}

function isFieldManuallyEdited(
  input: FollowForwardInput,
  setId: string,
  field: FollowForwardField
): boolean {
  if (input.manuallyEditedFields?.get(setId)?.has(field)) {
    return true;
  }
  return input.manuallyEditedSetIds?.has(setId) ?? false;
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
  const updates: WeightFollowForwardUpdate[] = [];
  for (const update of computeFollowForwardUpdates({
    completedSet: input.completedSet,
    trackingType: input.trackingType,
    sets: input.sets,
    manuallyEditedSetIds: input.manuallyEditedSetIds,
  })) {
    if (input.trackingType === 'assist_reps') {
      if (update.patch.assistWeightKg !== undefined) {
        updates.push({
          setId: update.setId,
          patch: { assistWeightKg: update.patch.assistWeightKg },
        });
      }
    } else if (input.trackingType === 'weight_reps') {
      if (update.patch.weightKg !== undefined) {
        updates.push({
          setId: update.setId,
          patch: { weightKg: update.patch.weightKg },
        });
      }
    }
  }
  return updates;
}

function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 「正式组完成后向后跟随」字段级纯判定：
 * - 仅正式组打勾完成时触发；热身组、未完成 / 已软删除组不触发；
 * - 仅同步同训练日志、同动作、setIndex 更大的未完成正式组；
 * - 负重 × 次数同步 weightKg，助力 × 次数同步 assistWeightKg；
 * - 负重 / 助力动作同步实际填写的 reps；单侧动作同步 repsLeft / repsRight；
 * - 计时动作同步 durationSeconds；
 * - 目标次数 targetReps 永不写入（ADR 0001）；
 * - 手改标记按字段粒度生效：非空且该字段被用户手改过则保留，空值仍补齐。
 */
export function computeFollowForwardUpdates(
  input: FollowForwardInput
): FollowForwardUpdate[] {
  const { completedSet, trackingType, sets } = input;
  if (
    completedSet.setType !== 'normal' ||
    !completedSet.isCompleted ||
    completedSet.deletedAt != null
  ) {
    return [];
  }

  const isAssist = trackingType === 'assist_reps';
  const isDuration = trackingType === 'duration';
  const sourceWeight = isDuration
    ? null
    : isAssist
      ? completedSet.assistWeightKg
      : completedSet.weightKg;
  const sourceDuration = isDuration ? completedSet.durationSeconds : null;
  const sourceReps = isDuration ? null : completedSet.reps;
  const sourceRepsLeft = isDuration
    ? null
    : completedSet.repsLeft ?? completedSet.reps ?? null;
  const sourceRepsRight = isDuration
    ? null
    : completedSet.repsRight ?? completedSet.reps ?? null;
  const isUnilateral = input.isUnilateral === true;

  const hasWeightSource = isFiniteNumber(sourceWeight);
  const hasDurationSource = isFiniteNumber(sourceDuration);
  const hasRepsSource = !isDuration && isFiniteNumber(sourceReps);
  const hasLeftSource =
    !isDuration && isUnilateral && isFiniteNumber(sourceRepsLeft);
  const hasRightSource =
    !isDuration && isUnilateral && isFiniteNumber(sourceRepsRight);

  if (
    !hasWeightSource &&
    !hasDurationSource &&
    !hasRepsSource &&
    !hasLeftSource &&
    !hasRightSource
  ) {
    return [];
  }

  const updates: FollowForwardUpdate[] = [];
  const ordered = [...sets].sort(
    (left, right) => left.setIndex - right.setIndex
  );

  for (const set of ordered) {
    if (set.id === completedSet.id) {
      continue;
    }
    if (
      completedSet.sessionExerciseId != null &&
      set.sessionExerciseId != null
    ) {
      if (set.sessionExerciseId !== completedSet.sessionExerciseId) {
        continue;
      }
    } else if (set.exerciseId !== completedSet.exerciseId) {
      continue;
    }
    if (set.deletedAt != null || set.setType !== 'normal' || set.isCompleted) {
      continue;
    }
    if (set.setIndex <= completedSet.setIndex) {
      continue;
    }

    const patch: FollowForwardPatch = {};

    if (hasWeightSource) {
      const currentWeight = isAssist ? set.assistWeightKg : set.weightKg;
      const weightManual = isFieldManuallyEdited(input, set.id, 'weight');
      if (
        (currentWeight == null || !weightManual) &&
        currentWeight !== sourceWeight
      ) {
        if (isAssist) {
          patch.assistWeightKg = sourceWeight;
        } else {
          patch.weightKg = sourceWeight;
        }
      }
    }

    if (hasDurationSource) {
      const currentDuration = set.durationSeconds;
      const durationManual = isFieldManuallyEdited(input, set.id, 'duration');
      if (
        (currentDuration == null || !durationManual) &&
        currentDuration !== sourceDuration
      ) {
        patch.durationSeconds = sourceDuration;
      }
    }

    if (!isDuration) {
      const repsManual = isFieldManuallyEdited(input, set.id, 'reps');
      if (isUnilateral) {
        if (hasLeftSource) {
          const currentLeft = set.repsLeft;
          if (
            (currentLeft == null || !repsManual) &&
            currentLeft !== sourceRepsLeft
          ) {
            patch.repsLeft = sourceRepsLeft;
          }
        }
        if (hasRightSource) {
          const currentRight = set.repsRight;
          if (
            (currentRight == null || !repsManual) &&
            currentRight !== sourceRepsRight
          ) {
            patch.repsRight = sourceRepsRight;
          }
        }
      } else if (hasRepsSource) {
        const currentReps = set.reps;
        if (
          (currentReps == null || !repsManual) &&
          currentReps !== sourceReps
        ) {
          patch.reps = sourceReps;
        }
      }
    }

    if (Object.keys(patch).length > 0) {
      updates.push({ setId: set.id, patch });
    }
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

/** 大屏「下一组」判定所需的最小训练组形状（WorkoutSet 直接满足） */
export interface RestNextSetCandidate {
  setIndex?: number;
  createdAt?: string;
  isCompleted?: boolean;
  /** 兼容别名：与 isCompleted 任一为 true 即视为已完成 */
  completed?: boolean;
  deletedAt?: string | null;
}

/** 大屏「下一组」判定输入：当日快照动作 id + 其训练组列表 */
export interface RestExerciseWithSets<
  T extends RestNextSetCandidate = RestNextSetCandidate,
> {
  /** session_exercises.id（当日快照动作 id） */
  id: string;
  sets: readonly T[];
}

function isSkippedExerciseId(
  skippedIds: readonly string[] | ReadonlySet<string> | undefined,
  restSessionExerciseId: string
): boolean {
  if (!skippedIds) {
    return false;
  }
  if (typeof (skippedIds as ReadonlySet<string>).has === 'function') {
    return (skippedIds as ReadonlySet<string>).has(restSessionExerciseId);
  }
  return (skippedIds as readonly string[]).includes(restSessionExerciseId);
}

/**
 * 大屏「下一组」严格只看当前刚练动作：
 * - restSessionExerciseId 为空、对应动作不存在或已被略过时返回 null；
 * - 仅在 restSessionExerciseId 对应动作内按 setIndex / createdAt 排序后
 *   查找第一条未完成组；
 * - 该动作所有组都已完成时返回 null，绝不跨动作回退到其他动作。
 */
export function findNextUncompletedSetForExercise<T extends RestNextSetCandidate>(
  exercises: readonly RestExerciseWithSets<T>[],
  restSessionExerciseId: string | null | undefined,
  skippedIds?: readonly string[] | ReadonlySet<string>
): T | null {
  if (!restSessionExerciseId) {
    return null;
  }
  if (isSkippedExerciseId(skippedIds, restSessionExerciseId)) {
    return null;
  }
  const target = exercises.find(
    (exercise) => exercise.id === restSessionExerciseId
  );
  if (!target) {
    return null;
  }
  const visibleSets = target.sets
    .filter((set) => set.deletedAt == null)
    .sort(
      (left, right) =>
        (left.setIndex ?? 0) - (right.setIndex ?? 0) ||
        (left.createdAt ?? '').localeCompare(right.createdAt ?? '')
    );
  return (
    visibleSets.find(
      (set) => set.isCompleted !== true && set.completed !== true
    ) ?? null
  );
}
