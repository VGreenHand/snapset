import { WEEK_TYPE_IDS } from '../db/schema';
import type {
  CycleSettings,
  ExerciseTrackingInfo,
  PlanExerciseTarget,
  ProgressionHintText,
  TrainingPhaseKind,
  TrackingType,
  WorkoutSet,
} from '../types/domain';

/**
 * 训练计划 × 训练周类型正交矩阵的纯函数领域逻辑：不依赖 IO 与 React Native，可在 Node 环境直接单测。
 * 术语以 GLOSSARY.md 为准；模板不存重量、重量只从历史按同次数继承（ADR 0001:14-17）。
 */

/** 自然周键格式：YYYY-Www（周一为起点，ISO-8601 周编号） */
export type IsoWeekKey = string;

const DAY_MS = 86_400_000;
const THURSDAY = 4;

/** 单个训练组对「上次」与「按计划完成」判定所需的最小字段 */
export type SetCompletionInfo = Pick<
  WorkoutSet,
  'setType' | 'isCompleted' | 'deletedAt' | 'reps' | 'repsLeft' | 'repsRight' | 'durationSeconds'
>;

/** 单个训练组对「上次实际执行情况」所需的最小字段 */
export type SetPerformanceInfo = Pick<
  WorkoutSet,
  'setType' | 'isCompleted' | 'deletedAt' | 'weightKg' | 'reps' | 'durationSeconds' | 'assistWeightKg'
> & {
  repsLeft?: number | null;
  repsRight?: number | null;
};

/**
 * 按 YYYY-MM-DD 本地日期计算周一为起点的 ISO 自然周键（如 '2026-W51'）。
 * 算法：取该周周四所在年份作为周所属年，周四所属年的 1 月 1 日起的周序即 ISO 周号。
 * 格式非法或日期不存在（如 2026-02-30）时抛出 RangeError，避免静默算出错误周键。
 */
export function getIsoWeekKey(localDate: string): IsoWeekKey {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  if (!match) {
    throw new RangeError(`非法本地日期：${localDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new RangeError(`非法本地日期：${localDate}`);
  }

  // 周一 = 1 … 周日 = 7；ISO 周以周一开始
  const dayOfWeek = date.getUTCDay() || 7;
  // 该周的周四决定周所属的年份（跨年边界：12-29 可能属下周，01-01 可能属上周）
  const thursday = new Date(date.getTime() + (THURSDAY - dayOfWeek) * DAY_MS);
  const thursdayYear = thursday.getUTCFullYear();

  // 该年的第一个周四是第 1 周的周四（不是 1 月 1 日）：2021-01-01 属 2020-W53、2027-01-01 属 2026-W53
  const jan1 = new Date(Date.UTC(thursdayYear, 0, 1));
  const jan1DayOfWeek = jan1.getUTCDay() || 7;
  const firstThursday = new Date(
    jan1.getTime() + ((THURSDAY - jan1DayOfWeek + 7) % 7) * DAY_MS
  );
  const weekNumber = Math.floor((thursday.getTime() - firstThursday.getTime()) / (7 * DAY_MS)) + 1;

  return `${thursdayYear}-W${String(weekNumber).padStart(2, '0')}`;
}

/** resolveEffectiveWeekState 的结果：当前套用的训练周类型与是否需要每周确认 */
export interface EffectiveWeekState {
  effectiveWeekTypeId: string;
  needsWeeklyConfirm: boolean;
  /** 建议套用的训练周类型（关闭周期模式时恒为 plain） */
  suggestedWeekTypeId: string;
  /** 周期序列的下一个下标；未配置周期顺序时保持不变 */
  nextSequenceIndex: number;
}

/** 周期模式下，只有非 plain 的当前周类型才能作为「沿用上周」的兜底 */
function nonPlainWeekTypeId(currentWeekTypeId: string | null | undefined): string | null {
  if (!currentWeekTypeId || currentWeekTypeId === WEEK_TYPE_IDS.plain) {
    return null;
  }
  return currentWeekTypeId;
}

/**
 * 同一自然周沿用已确认周类型时，把周期下标对齐到该周类型在周期顺序中的位置（存在多个时取
 * 下标之后最近的匹配）。手动覆盖周类型后，下一自然周从覆盖值的下一个位置继续推进，
 * 而不是仍按覆盖前的旧下标推进（ADR 0001:13「仍可手动覆盖」）。
 */
function alignedSequenceIndex(
  sequence: readonly string[],
  currentIndex: number,
  weekTypeId: string
): number {
  if (sequence.length === 0) {
    return currentIndex;
  }
  if (sequence[currentIndex] === weekTypeId) {
    return currentIndex;
  }
  for (let offset = 1; offset <= sequence.length; offset += 1) {
    const candidate = (currentIndex + offset) % sequence.length;
    if (sequence[candidate] === weekTypeId) {
      return candidate;
    }
  }
  return currentIndex;
}

/**
 * 解析本周生效的训练周类型（ADR 0001:12-13）：
 * - 周期模式关闭：一律落到内置 plain（不分周），无需每周确认；
 * - 周期模式开启：
 *   - 首次开启（confirmedWeekKey === null）：取周期序列首位，否则取非 plain 的当前周类型，否则 strength，需确认；
 *   - 同一自然周（confirmedWeekKey === nowWeekKey）：沿用 currentWeekTypeId（plain 或空时兜底 strength），无需确认；
 *   - 进入新自然周：配置周期顺序时自动推进到下一个周类型，否则默认沿用上周（非 plain 才算沿用）；
 *     两种情况都需确认（提醒用户确认，允许手动覆盖）。
 */
export function resolveEffectiveWeekState(
  settings: CycleSettings,
  todayLocalDate: string
): EffectiveWeekState {
  if (!settings.cycleModeEnabled) {
    return {
      effectiveWeekTypeId: WEEK_TYPE_IDS.plain,
      needsWeeklyConfirm: false,
      suggestedWeekTypeId: WEEK_TYPE_IDS.plain,
      nextSequenceIndex: settings.cycleSequenceIndex,
    };
  }

  const nowWeekKey = getIsoWeekKey(todayLocalDate);
  const sequence = settings.cycleSequenceIds.filter((id) => id.trim().length > 0);

  // 首次开启：确认键为空，不沿用关闭周期前遗留的 plain 当前值
  if (settings.confirmedWeekKey === null) {
    const suggested = sequence[0] ?? nonPlainWeekTypeId(settings.currentWeekTypeId) ?? WEEK_TYPE_IDS.strength;
    const nextSequenceIndex =
      sequence.length > 0 && suggested === sequence[0] ? 0 : settings.cycleSequenceIndex;
    return {
      effectiveWeekTypeId: suggested,
      needsWeeklyConfirm: true,
      suggestedWeekTypeId: suggested,
      nextSequenceIndex,
    };
  }

  // 同一自然周：沿用已确认的当前周类型
  if (settings.confirmedWeekKey === nowWeekKey) {
    const effective =
      settings.currentWeekTypeId.trim().length > 0 && settings.currentWeekTypeId !== WEEK_TYPE_IDS.plain
        ? settings.currentWeekTypeId
        : WEEK_TYPE_IDS.strength;
    return {
      effectiveWeekTypeId: effective,
      needsWeeklyConfirm: false,
      suggestedWeekTypeId: effective,
      // 手动覆盖同一周也按覆盖后的周类型对齐周期下标，避免覆盖后的下一周从旧下标推进
      nextSequenceIndex: alignedSequenceIndex(sequence, settings.cycleSequenceIndex, effective),
    };
  }

  // 进入新自然周
  if (sequence.length > 0) {
    const nextSequenceIndex =
      (((settings.cycleSequenceIndex + 1) % sequence.length) + sequence.length) % sequence.length;
    const suggested = sequence[nextSequenceIndex] ?? WEEK_TYPE_IDS.strength;
    return {
      effectiveWeekTypeId: suggested,
      needsWeeklyConfirm: true,
      suggestedWeekTypeId: suggested,
      nextSequenceIndex,
    };
  }

  // 未配置周期顺序：默认沿用上周，仍提醒确认
  const suggested = nonPlainWeekTypeId(settings.currentWeekTypeId) ?? WEEK_TYPE_IDS.strength;
  return {
    effectiveWeekTypeId: suggested,
    needsWeeklyConfirm: true,
    suggestedWeekTypeId: suggested,
    nextSequenceIndex: settings.cycleSequenceIndex,
  };
}

/** isSessionCompletedAsPlanned 的输入：一条训练日志快照里的单个动作及其训练组 */
export interface SessionCompletionInput {
  targetSets: number | null;
  targetReps: number | null;
  /** 该动作在最近一次已完成训练日志里的全部训练组（含热身组，由本函数过滤） */
  normalSets: readonly SetCompletionInfo[];
  trackingType: ExerciseTrackingInfo['trackingType'];
  isUnilateral: boolean;
}

function isPositiveTarget(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * 单个训练组是否达到目标：计时动作看 durationSeconds，单侧动作填了左右次数则两侧都要达标，
 * 其余看 reps（单侧动作未分侧填写时 reps 即每侧次数）。
 */
function setReachesTarget(
  set: SetCompletionInfo,
  req: number,
  trackingType: ExerciseTrackingInfo['trackingType'],
  isUnilateral: boolean
): boolean {
  if (trackingType === 'duration') {
    return typeof set.durationSeconds === 'number' && set.durationSeconds >= req;
  }
  if (isUnilateral && (set.repsLeft != null || set.repsRight != null)) {
    return (
      typeof set.repsLeft === 'number' &&
      typeof set.repsRight === 'number' &&
      set.repsLeft >= req &&
      set.repsRight >= req
    );
  }
  return typeof set.reps === 'number' && set.reps >= req;
}

/**
 * 上次是否「全部正式组按计划次数完成」（ADR 0001:17、docs/PLAN.md:379）：
 * - 目标组数 / 目标次数为空或 <= 0 直接判否；
 * - 只统计未软删除、已完成、`setType === 'normal'` 的正式组（热身组排除），数量必须严格等于目标组数；
 * - 每组都达标：计时动作看 `durationSeconds >= targetReps`；单侧动作填了 `repsLeft` 或 `repsRight`
 *   时要求两侧均 `>= targetReps`，否则看 `reps >= targetReps`；双侧动作看 `reps >= targetReps`。
 */
export function isSessionCompletedAsPlanned(input: SessionCompletionInput): boolean {
  const { targetSets, targetReps, normalSets, trackingType, isUnilateral } = input;
  if (!isPositiveTarget(targetSets) || !isPositiveTarget(targetReps)) {
    return false;
  }

  const completedNormalSets = normalSets.filter(
    (set) => !set.deletedAt && set.isCompleted && set.setType === 'normal'
  );
  if (completedNormalSets.length !== targetSets) {
    return false;
  }

  return completedNormalSets.every((set) =>
    setReachesTarget(set, targetReps, trackingType, isUnilateral)
  );
}

/** evaluateProgressionHint 的输入：只看上次是否按计划完成 + 训练阶段 + 最近两次负重 */
export interface ProgressionHintInput {
  completedAsPlanned: boolean;
  phaseKind: TrainingPhaseKind | null;
  /** 记录方式；缺省按负重 × 次数处理 */
  trackingType?: TrackingType;
  /** 上一次正式组负重（负重类）或助力重量（助力类） */
  lastWorkingWeightKg?: number | null;
  /** 再上一次的对应重量 */
  previousSessionWeightKg?: number | null;
  /** 本次已填的对应重量（助力类为助力重量） */
  currentWorkingWeightKg?: number | null;
}

/**
 * 渐进提示文案（ADR 0001:17、docs/PLAN.md:380），按记录方式区分：
 * - 上次未全部按计划完成：不提示（null）；
 * - 负重 × 次数：增肌期「可尝试加重」；减脂期当前负重低于上次或上次低于再上次 →「掉重量」，
 *   否则「保持住了」；其余「上次全部完成」；
 * - 助力 × 次数：增肌期「可尝试减助力」；减脂期比较助力重量，本次 / 上次助力变大（即掉力量）
 *   →「助力增加」，否则「保持住了」；其余「上次全部完成」；
 * - 计时：增肌期「可尝试延长时间」；减脂期「保持住了」；其余「上次全部完成」。
 */
export function evaluateProgressionHint(
  input: ProgressionHintInput
): ProgressionHintText | null {
  const {
    completedAsPlanned,
    phaseKind,
    trackingType = 'weight_reps',
    lastWorkingWeightKg,
    previousSessionWeightKg,
    currentWorkingWeightKg,
  } = input;
  if (!completedAsPlanned) {
    return null;
  }

  const currentBelowLast =
    typeof currentWorkingWeightKg === 'number' &&
    typeof lastWorkingWeightKg === 'number' &&
    currentWorkingWeightKg < lastWorkingWeightKg;
  const lastBelowPrevious =
    typeof lastWorkingWeightKg === 'number' &&
    typeof previousSessionWeightKg === 'number' &&
    lastWorkingWeightKg < previousSessionWeightKg;
  const currentAboveLast =
    typeof currentWorkingWeightKg === 'number' &&
    typeof lastWorkingWeightKg === 'number' &&
    currentWorkingWeightKg > lastWorkingWeightKg;
  const lastAbovePrevious =
    typeof lastWorkingWeightKg === 'number' &&
    typeof previousSessionWeightKg === 'number' &&
    lastWorkingWeightKg > previousSessionWeightKg;

  if (trackingType === 'assist_reps') {
    if (phaseKind === 'bodybuilding') {
      return '可尝试减助力';
    }
    if (phaseKind === 'cutting') {
      // 助力重量变大 = 力量下降
      return currentAboveLast || lastAbovePrevious ? '助力增加' : '保持住了';
    }
    return '上次全部完成';
  }

  if (trackingType === 'duration') {
    if (phaseKind === 'bodybuilding') {
      return '可尝试延长时间';
    }
    if (phaseKind === 'cutting') {
      return '保持住了';
    }
    return '上次全部完成';
  }

  if (phaseKind === 'bodybuilding') {
    return '可尝试加重';
  }
  if (phaseKind === 'cutting') {
    return currentBelowLast || lastBelowPrevious ? '掉重量' : '保持住了';
  }
  return '上次全部完成';
}

/**
 * formatLastPerformance 的输入：记录方式；单侧动作传入 isUnilateral 时在次数后标注「(每侧)」。
 * 作为结构类型，也兼容 `getExerciseSessionContext({ exercise })` 传入的 `{ trackingType, isUnilateral }`。
 */
export type LastPerformanceExercise = Pick<ExerciseTrackingInfo, 'trackingType'> &
  Partial<Pick<ExerciseTrackingInfo, 'isUnilateral'>>;

function allEqual(values: readonly number[]): boolean {
  return values.every((value) => value === values[0]);
}

function groupCountLabel(count: number): string {
  return `${count}组`;
}

/** 负重 / 助力组里最高重量对应的次数（同最高重量取最大次数） */
function repsAtMaxWeight(
  sets: readonly { weight: number; reps: number | null }[]
): { maxWeight: number; repsAtMax: number | null } {
  let maxWeight = -Infinity;
  let repsAtMax: number | null = null;
  for (const entry of sets) {
    if (entry.weight > maxWeight) {
      maxWeight = entry.weight;
      repsAtMax = entry.reps;
    } else if (entry.weight === maxWeight) {
      const { reps } = entry;
      if (reps != null && (repsAtMax == null || reps > repsAtMax)) {
        repsAtMax = reps;
      }
    }
  }
  return { maxWeight, repsAtMax };
}

/**
 * 动作旁灰字「上次实际执行情况」（ADR 0001:16）：
 * - 只统计未软删除、已完成、`setType === 'normal'` 的正式组；无则返回 null；
 * - 负重 × 次数：组次与重量完全一致时 `上次：3×3 @ 90kg`，
 *   所有组负重均为 0（自重）时 `上次：3×10 · 自重`（次数不一致时 `上次：3组 · 自重（最高 10次）`，
 *   最高次数为 0 时省略最高次数），不显示 `@ 0kg`；
 *   其余不一致场景 `上次：4组（最高 90kg × 3）`；
 * - 助力 × 次数：一致时 `上次：3×6 @ 助力10kg`，否则同样按最高重量汇总；
 * - 计时：一致时 `上次：3×60s`，否则 `上次：4组（最长 60s）`；
 * - 单侧动作在次数后标注 `(每侧)`：`上次：3×8(每侧) @ 20kg`；
 * - 所有组重量都缺失时省略 `@ 重量` 段，不显示 `@ 0kg`；次数不一致时汇总最高次数
 *   `上次：3组（最高 10次）`（最高次数为 0 时仅给组数）。
 * 不一致场景的汇总文案只提最高重量与对应次数，不出现任何额外表述。
 */
export function formatLastPerformance(
  normalSets: readonly SetPerformanceInfo[],
  exercise: LastPerformanceExercise
): string | null {
  const completedSets = normalSets.filter(
    (set) => !set.deletedAt && set.isCompleted && set.setType === 'normal'
  );
  if (completedSets.length === 0) {
    return null;
  }
  const count = completedSets.length;
  const unilateralSuffix = exercise.isUnilateral ? '(每侧)' : '';

  if (exercise.trackingType === 'duration') {
    const durations = completedSets.map((set) => set.durationSeconds ?? 0);
    if (allEqual(durations)) {
      return `上次：${count}×${durations[0]}s`;
    }
    return `上次：${groupCountLabel(count)}（最长 ${Math.max(...durations)}s）`;
  }

  const isAssist = exercise.trackingType === 'assist_reps';
  const weights = completedSets.map((set) =>
    isAssist ? set.assistWeightKg ?? null : set.weightKg ?? null
  );
  const hasWeight = weights.some((weight) => weight != null);
  const repsList = completedSets.map((set) => {
    if (
      exercise.isUnilateral &&
      (set.repsLeft != null || set.repsRight != null)
    ) {
      return Math.max(set.repsLeft ?? 0, set.repsRight ?? 0);
    }
    return set.reps ?? 0;
  });

  if (!hasWeight) {
    if (allEqual(repsList)) {
      return `上次：${count}×${repsList[0]}${unilateralSuffix}`;
    }
    const maxReps = Math.max(...repsList);
    if (maxReps > 0) {
      return `上次：${groupCountLabel(count)}（最高 ${maxReps}次${unilateralSuffix}）`;
    }
    return `上次：${groupCountLabel(count)}`;
  }

  const numericWeights = weights.map((weight) => weight ?? 0);
  const isBodyweight =
    !isAssist && numericWeights.every((weight) => weight === 0);
  if (isBodyweight) {
    if (allEqual(repsList)) {
      return `上次：${count}×${repsList[0]}${unilateralSuffix} · 自重`;
    }
    const maxReps = Math.max(...repsList);
    if (maxReps > 0) {
      return `上次：${groupCountLabel(count)} · 自重（最高 ${maxReps}次${unilateralSuffix}）`;
    }
    return `上次：${groupCountLabel(count)} · 自重`;
  }

  const weightLabel = isAssist ? `助力${numericWeights[0]}kg` : `${numericWeights[0]}kg`;
  if (numericWeights.every((weight) => weight === numericWeights[0]) && allEqual(repsList)) {
    return `上次：${count}×${repsList[0]}${unilateralSuffix} @ ${weightLabel}`;
  }

  const { maxWeight, repsAtMax } = repsAtMaxWeight(
    completedSets.map((set, index) => ({
      weight: numericWeights[index],
      reps: repsList[index],
    }))
  );
  const maxLabel = isAssist ? `助力${maxWeight}kg` : `${maxWeight}kg`;
  const repsPart = repsAtMax == null ? '' : ` × ${repsAtMax}`;
  return `上次：${groupCountLabel(count)}（最高 ${maxLabel}${repsPart}）`;
}

/** 训练周类型 id → 该周类型下动作的默认正交目标 */
export type WeekTypeTargetPresets = Record<string, PlanExerciseTargetPreset>;

/** 新建训练计划动作条目时应写入 `plan_exercise_targets` 的默认正交目标 */
export interface PlanExerciseTargetPreset {
  targetSets: number;
  targetReps: number;
  restSeconds: number;
  /** 计时动作的默认目标时长（秒），对应记录方式为 duration 的动作 */
  durationTargetSeconds: number;
}

/**
 * 内置训练周类型的默认正交目标（按 WEEK_TYPE_IDS 索引）：
 * 不分周 3×10 / 120s、力量周 5×5 / 180s、耐力周 4×12 / 90s、减载周 3×8 / 90s；
 * 计时动作目标时长分别为 60 / 45 / 60 / 30 秒。训练计划模板不存重量（ADR 0001:14）。
 */
export const DEFAULT_WEEK_TYPE_PRESETS: WeekTypeTargetPresets = {
  [WEEK_TYPE_IDS.plain]: {
    targetSets: 3,
    targetReps: 10,
    restSeconds: 120,
    durationTargetSeconds: 60,
  },
  [WEEK_TYPE_IDS.strength]: {
    targetSets: 5,
    targetReps: 5,
    restSeconds: 180,
    durationTargetSeconds: 45,
  },
  [WEEK_TYPE_IDS.endurance]: {
    targetSets: 4,
    targetReps: 12,
    restSeconds: 90,
    durationTargetSeconds: 60,
  },
  [WEEK_TYPE_IDS.deload]: {
    targetSets: 3,
    targetReps: 8,
    restSeconds: 90,
    durationTargetSeconds: 30,
  },
};

/** 取某训练周类型的默认正交目标；未配置的自定义周类型回落到不分周 */
export function getWeekTypePreset(weekTypeId: string): PlanExerciseTargetPreset {
  return DEFAULT_WEEK_TYPE_PRESETS[weekTypeId] ?? DEFAULT_WEEK_TYPE_PRESETS[WEEK_TYPE_IDS.plain];
}

/** 按记录方式取默认目标次数：计时动作取默认目标时长（秒），其余取目标次数 */
export function defaultTargetRepsFor(
  weekTypeId: string,
  trackingType: ExerciseTrackingInfo['trackingType']
): number {
  const preset = getWeekTypePreset(weekTypeId);
  return trackingType === 'duration' ? preset.durationTargetSeconds : preset.targetReps;
}

/** 训练计划详情条目里的正交目标索引：键为训练周类型 id（与 PlanExerciseItem.targetsByWeekType 同形） */
export type PlanExerciseTargetLookup = Record<string, PlanExerciseTarget>;

/** 当前动作里已填的最大负重（优先已完成正式组；无已完成组时回落未完成组，使减脂期调低重量时能实时提示） */
export function pickCurrentWorkingWeightKg(
  sets: readonly WorkoutSet[],
  exercise: ExerciseTrackingInfo
): number | null {
  if (exercise.trackingType === 'duration') {
    return null;
  }
  const isAssist = exercise.trackingType === 'assist_reps';
  let weighted: number | null = null;
  let fallback: number | null = null;
  for (const set of sets) {
    if (set.deletedAt || set.setType !== 'normal') {
      continue;
    }
    const value = isAssist ? set.assistWeightKg : set.weightKg;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      continue;
    }
    if (set.isCompleted) {
      weighted = weighted == null ? value : Math.max(weighted, value);
    } else {
      fallback = fallback == null ? value : Math.max(fallback, value);
    }
  }
  return weighted ?? fallback;
}
