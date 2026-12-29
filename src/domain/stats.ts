import type { SetType, TrackingType } from '../types/domain';
import { calculateSetVolume, getSetTotalReps } from './workout';

/**
 * 统计、训练日历与 PR 的纯函数领域逻辑：不依赖 IO、数据库或 React Native，可在 Node 环境直接单测。
 * 口径与 docs/PLAN.md §4.4 及 src/domain/workout.ts 保持一致：
 * - 正式组 = `setType === 'normal'` 且已完成且未软删除；热身组、未完成组、软删除组一律排除；
 * - 总容量 = Σ(`weight_kg` × 次数)，单侧动作按双侧计（优先左右侧次数之和，未分侧时 2 × reps）；
 * - 计时动作只统计 `durationSeconds`，助力动作只比较 `assistWeightKg`，均不混入负重容量。
 */

/** 单动作历史曲线时间范围：近 1 个月 / 近 3 个月 / 近 1 年 / 全部 */
export type ChartRange = '1m' | '3m' | '1y' | 'all';

/** 时间范围选项（界面顺序） */
export const CHART_RANGES: readonly ChartRange[] = ['1m', '3m', '1y', 'all'];

/** 时间范围对应的回溯月数；null 表示不限制 */
const RANGE_MONTHS: Record<ChartRange, number | null> = {
  '1m': 1,
  '3m': 3,
  '1y': 12,
  all: null,
};

/** 肌群排序的确定性次序（与 7 大肌群筛选条一致），同频次时按此顺序排 */
const MUSCLE_GROUP_ORDER: readonly string[] = [
  '胸',
  '背',
  '肩',
  '腿',
  '手臂',
  '核心',
  '全身',
];
const MUSCLE_GROUP_ORDER_INDEX = new Map(
  MUSCLE_GROUP_ORDER.map((group, index) => [group, index])
);

/** 主要训练部位聚合输入：肌群 + 权重（正式组数 / 出现频次） */
export interface MuscleGroupFrequency {
  muscleGroup: string;
  count: number;
}

/**
 * 把肌群频次汇总为主要训练部位列表：
 * - 同名肌群合并计数，去除空名与零 / 负计数；
 * - 按计数降序；计数相同时按 7 大肌群固定顺序，未知肌群按名称码点升序，保证确定性；
 * - 同一肌群只出现一次。
 */
export function rankMuscleGroups(
  frequencies: readonly MuscleGroupFrequency[]
): string[] {
  const totals = new Map<string, number>();
  for (const entry of frequencies) {
    const name = entry.muscleGroup?.trim();
    if (!name || !Number.isFinite(entry.count) || entry.count <= 0) {
      continue;
    }
    totals.set(name, (totals.get(name) ?? 0) + entry.count);
  }
  return Array.from(totals.entries())
    .sort(([leftGroup, leftCount], [rightGroup, rightCount]) => {
      if (rightCount !== leftCount) {
        return rightCount - leftCount;
      }
      const leftOrder = MUSCLE_GROUP_ORDER_INDEX.get(leftGroup);
      const rightOrder = MUSCLE_GROUP_ORDER_INDEX.get(rightGroup);
      if (leftOrder != null && rightOrder != null && leftOrder !== rightOrder) {
        return leftOrder - rightOrder;
      }
      if (leftOrder != null && rightOrder == null) {
        return -1;
      }
      if (leftOrder == null && rightOrder != null) {
        return 1;
      }
      return leftGroup < rightGroup ? -1 : leftGroup > rightGroup ? 1 : 0;
    })
    .map(([group]) => group);
}

/** 训练日历格子里最多完整展示的主要训练部位数量，超出时用「+」收束 */
export const CALENDAR_MUSCLE_GROUP_PREVIEW_LIMIT = 2;

/** 7 大肌群的单字简称映射：日历格子里用单字紧凑展示 */
export const MUSCLE_GROUP_SHORT_LABELS: Readonly<Record<string, string>> = {
  胸: '胸',
  背: '背',
  肩: '肩',
  腿: '腿',
  手臂: '臂',
  核心: '核',
  全身: '全',
};

/** 单个肌群名称转单字简称；未知肌群回落到首个字符，空名返回空串 */
export function formatMuscleGroupShortLabel(muscleGroup: string): string {
  const name = muscleGroup?.trim() ?? '';
  if (!name) {
    return '';
  }
  return MUSCLE_GROUP_SHORT_LABELS[name] ?? Array.from(name)[0] ?? '';
}

/**
 * 训练日历格子的紧凑主要训练部位文案：
 * - 无部位为空串；
 * - 肌群先转单字简称：胸 / 背 / 肩 / 腿 / 臂 / 核 / 全；
 * - 1 个显示「胸」（或「臂」「核」「全」），2 个显示「胸背」（不加中间点）；
 * - 超过 2 个只取前 2 个并追加「+」，如「胸背+」；
 * 输入先去重（保留首次出现顺序），避免重复撑宽 7 列格子。
 */
export function formatMuscleGroupsCompact(
  muscleGroups: readonly string[]
): string {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of muscleGroups) {
    const name = raw?.trim();
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    unique.push(name);
  }
  if (unique.length === 0) {
    return '';
  }
  const shortLabels = unique
    .map((group) => formatMuscleGroupShortLabel(group))
    .filter((label) => label.length > 0);
  if (shortLabels.length === 0) {
    return '';
  }
  if (shortLabels.length === 1) {
    return shortLabels[0];
  }
  if (shortLabels.length <= CALENDAR_MUSCLE_GROUP_PREVIEW_LIMIT) {
    return shortLabels.join('');
  }
  return `${shortLabels.slice(0, CALENDAR_MUSCLE_GROUP_PREVIEW_LIMIT).join('')}+`;
}

/**
 * 单动作历史行：训练组字段 + 所属训练日志的日期 / 训练周类型 / 标题。
 * 仓库层 `getExerciseHistoryRows` 与 `listExercisesWithPRSummary` 返回该形状；
 * `isWarmup` 为热身组标记（保留在历史时间线中供灰标展示，统计与 PR 计算一律排除）。
 */
export interface ExerciseHistoryRow {
  /** 训练组 id */
  id: string;
  sessionId: string;
  sessionExerciseId: string | null;
  exerciseId: string;
  /** 训练日志本地日期 YYYY-MM-DD */
  localDate: string;
  /** 训练周类型 id；周期模式关闭或未关联时为 null */
  weekTypeId: string | null;
  /** 训练周类型编码（plain / strength / endurance / deload 或自定义）；未关联时为 null */
  weekTypeCode: string | null;
  /** 训练周类型名称；无记录时回落「不分周」 */
  weekTypeName: string;
  sessionTitle: string | null;
  sessionStartedAt: string;
  sessionEndedAt: string | null;
  setIndex: number;
  setType: SetType;
  targetReps: number | null;
  weightKg: number | null;
  reps: number | null;
  repsLeft: number | null;
  repsRight: number | null;
  durationSeconds: number | null;
  assistWeightKg: number | null;
  isCompleted: boolean;
  /** 热身组标记（`setType === 'warmup'` 的显式布尔镜像） */
  isWarmup: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  serverSeq: number;
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function asFiniteNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isDeletedRow(row: Pick<ExerciseHistoryRow, 'deletedAt'>): boolean {
  return row.deletedAt != null;
}

/** 已完成且未软删除（含热身组） */
function isActiveCompletedRow(row: ExerciseHistoryRow): boolean {
  return !isDeletedRow(row) && row.isCompleted !== false;
}

function isWarmupRow(row: Pick<ExerciseHistoryRow, 'isWarmup' | 'setType'>): boolean {
  return row.isWarmup === true || row.setType === 'warmup';
}

/** 统计口径的正式组：已完成、未软删除、非热身组 */
function isWorkingRow(row: ExerciseHistoryRow): boolean {
  return isActiveCompletedRow(row) && !isWarmupRow(row);
}

/**
 * 单组「次数」口径（图表 / PR 用，单侧动作为每侧次数）：
 * 单侧动作且填了左右侧次数时优先取左右侧较大值（自愈未同步 reps 的历史数据），
 * 否则回落到 reps。
 */
function getSetWorkingReps(
  row: Pick<ExerciseHistoryRow, 'reps' | 'repsLeft' | 'repsRight'>,
  isUnilateral: boolean
): number | null {
  if (isUnilateral) {
    const left = asFiniteNumber(row.repsLeft);
    const right = asFiniteNumber(row.repsRight);
    if (left != null || right != null) {
      return Math.max(left ?? 0, right ?? 0);
    }
  }
  return asFiniteNumber(row.reps);
}

/** 单组总次数（容量口径）：与 src/domain/workout.ts 的 getSetTotalReps 完全一致 */
function getSetTotalRepsForRow(
  row: Pick<ExerciseHistoryRow, 'reps' | 'repsLeft' | 'repsRight'>,
  isUnilateral: boolean
): number {
  return getSetTotalReps(
    { reps: row.reps, repsLeft: row.repsLeft, repsRight: row.repsRight },
    isUnilateral
  );
}

function compareRowsChronologically(a: ExerciseHistoryRow, b: ExerciseHistoryRow): number {
  return (
    a.localDate.localeCompare(b.localDate) ||
    (a.sessionStartedAt ?? '').localeCompare(b.sessionStartedAt ?? '') ||
    a.sessionId.localeCompare(b.sessionId) ||
    a.setIndex - b.setIndex ||
    (a.createdAt ?? '').localeCompare(b.createdAt ?? '') ||
    a.id.localeCompare(b.id)
  );
}

function parseLocalDate(localDate: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  if (!match) {
    return null;
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/** 把 YYYY-MM-DD 平移 deltaMonths 个月；月末溢出时夹到目标月最后一天 */
function shiftLocalDateMonths(localDate: string, deltaMonths: number): string {
  const parts = parseLocalDate(localDate);
  if (!parts) {
    return localDate;
  }
  const totalMonths = parts.year * 12 + (parts.month - 1) + deltaMonths;
  const year = Math.floor(totalMonths / 12);
  const month = (((totalMonths % 12) + 12) % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(parts.day, lastDay);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 单动作历史曲线节点：三种记录方式共用同一形状，非当前记录方式的字段为 null */
export interface ExerciseChartPoint {
  localDate: string;
  /** 当日训练周类型名称；同一天多场不同周类型时以「 / 」连接 */
  weekTypeName: string;
  /** 当日正式组数（不含热身组） */
  totalWorkingSets: number;
  /** 当日正式组总次数（单侧动作按左右侧总次数，与容量口径一致） */
  totalReps: number;
  /** 负重 × 次数：当日正式组最大负重 MAX(weight_kg) */
  weight: number | null;
  /** 负重 × 次数 / 助力 × 次数：当日正式组单组最高次数 MAX(reps) */
  reps: number | null;
  /** 负重 × 次数：当日正式组总容量 */
  volume: number | null;
  /** 计时：当日正式组最长单组时长 MAX(duration_seconds) */
  maxDuration: number | null;
  /** 计时：当日正式组总时长 SUM(duration_seconds) */
  totalDuration: number | null;
  /** 助力 × 次数：当日正式组最小助力 MIN(assist_weight_kg) */
  minAssist: number | null;
}

/**
 * 单动作历史曲线按天聚合：
 * - 时间范围以数据中最近一次有效正式组的日期为锚点回溯（避免长期没练时曲线空白），
 *   只保留锚点当天与回溯窗口内的日期；
 * - 同一天的多个训练组 / 多场训练日志合并为一个节点，排除热身组、未完成组与软删除组；
 * - 返回按 localDate 升序排列的节点，便于直接绘制折线图。
 */
export function buildExerciseChartSeries(
  rows: readonly ExerciseHistoryRow[],
  trackingType: TrackingType,
  isUnilateral: boolean,
  range: ChartRange = 'all'
): ExerciseChartPoint[] {
  const workingRows = rows.filter(isWorkingRow).sort(compareRowsChronologically);
  if (workingRows.length === 0) {
    return [];
  }

  const anchorLocalDate = workingRows[workingRows.length - 1].localDate;
  const months = RANGE_MONTHS[range] ?? null;
  const cutoffLocalDate =
    months == null ? null : shiftLocalDateMonths(anchorLocalDate, -months);

  const groups = new Map<string, ExerciseHistoryRow[]>();
  for (const row of workingRows) {
    if (cutoffLocalDate != null && row.localDate < cutoffLocalDate) {
      continue;
    }
    const existing = groups.get(row.localDate);
    if (existing) {
      existing.push(row);
    } else {
      groups.set(row.localDate, [row]);
    }
  }

  const points: ExerciseChartPoint[] = [];
  for (const [localDate, dayRows] of Array.from(groups.entries())) {
    points.push(aggregateChartDay(localDate, dayRows, trackingType, isUnilateral));
  }
  return points;
}

function aggregateChartDay(
  localDate: string,
  dayRows: readonly ExerciseHistoryRow[],
  trackingType: TrackingType,
  isUnilateral: boolean
): ExerciseChartPoint {
  const weekTypeNames: string[] = [];
  for (const row of dayRows) {
    const name = row.weekTypeName?.trim() || '不分周';
    if (!weekTypeNames.includes(name)) {
      weekTypeNames.push(name);
    }
  }

  const totalWorkingSets = dayRows.length;
  const totalReps =
    trackingType === 'duration'
      ? 0
      : roundTo(
          dayRows.reduce(
            (sum, row) => sum + getSetTotalRepsForRow(row, isUnilateral),
            0
          ),
          2
        );

  const point: ExerciseChartPoint = {
    localDate,
    weekTypeName: weekTypeNames.join(' / '),
    totalWorkingSets,
    totalReps,
    weight: null,
    reps: null,
    volume: null,
    maxDuration: null,
    totalDuration: null,
    minAssist: null,
  };

  if (trackingType === 'duration') {
    let maxDuration: number | null = null;
    let totalDuration = 0;
    for (const row of dayRows) {
      const duration = asFiniteNumber(row.durationSeconds);
      if (duration == null) {
        continue;
      }
      totalDuration += duration;
      if (maxDuration == null || duration > maxDuration) {
        maxDuration = duration;
      }
    }
    point.maxDuration = maxDuration;
    point.totalDuration = totalDuration;
    return point;
  }

  if (trackingType === 'assist_reps') {
    let minAssist: number | null = null;
    let maxReps: number | null = null;
    for (const row of dayRows) {
      const assist = asFiniteNumber(row.assistWeightKg);
      if (assist != null && (minAssist == null || assist < minAssist)) {
        minAssist = assist;
      }
      const reps = getSetWorkingReps(row, isUnilateral);
      if (reps != null && (maxReps == null || reps > maxReps)) {
        maxReps = reps;
      }
    }
    point.minAssist = minAssist;
    point.reps = maxReps;
    return point;
  }

  let maxWeight: number | null = null;
  let maxReps: number | null = null;
  let volume = 0;
  for (const row of dayRows) {
    const weight = asFiniteNumber(row.weightKg);
    if (weight != null && (maxWeight == null || weight > maxWeight)) {
      maxWeight = weight;
    }
    const reps = getSetWorkingReps(row, isUnilateral);
    if (reps != null && (maxReps == null || reps > maxReps)) {
      maxReps = reps;
    }
    volume += calculateSetVolume(
      {
        setType: 'normal',
        isCompleted: true,
        weightKg: row.weightKg,
        reps: row.reps,
        repsLeft: row.repsLeft,
        repsRight: row.repsRight,
      },
      { trackingType: 'weight_reps', isUnilateral }
    );
  }
  point.weight = maxWeight;
  point.reps = maxReps;
  point.volume = roundTo(volume, 2);
  return point;
}

/* -------------------------------------------------------------------------------------------------
 * 单动作趋势图按训练周类型分色：纯函数实现（术语见 GLOSSARY.md「训练周类型」）
 * ----------------------------------------------------------------------------------------------- */

/** 分色筛选「全部」的哨兵键：与真实的训练周类型 key（`strength` / `plain` 等）互不冲突 */
export const ALL_WEEK_TYPES_KEY = 'all';

/** 未关联训练周类型（未开启周期模式 / 旧数据）时使用的兜底 key */
export const PLAIN_WEEK_TYPE_KEY = 'plain';

/** 未关联训练周类型时的展示名 */
export const PLAIN_WEEK_TYPE_NAME = '不分周';

/** 内置训练周类型固定高对比色（力量 / 耐力 / 减载 / 不分周·空） */
const WEEK_TYPE_FIXED_COLORS: Readonly<Record<string, string>> = {
  strength: '#2563EB',
  endurance: '#10B981',
  deload: '#F59E0B',
  plain: '#64748B',
};

/** 自定义训练周类型的高对比调色板（按出现顺序分配；超出后按稳定哈希取模） */
export const WEEK_TYPE_CUSTOM_PALETTE: readonly string[] = [
  '#8B5CF6',
  '#EC4899',
  '#06B6D4',
  '#EF4444',
  '#14B8A6',
];

/**
 * 训练周类型对应的图表颜色：
 * - 内置 `strength` / `endurance` / `deload` / `plain`（含空 / `null`）使用固定高对比色；
 * - 自定义周类型传 bindings 时按出现顺序分配调色板颜色（同一 key 稳定不变）；
 * - 未传 bindings 时按 key 的稳定哈希从调色板取色，同样确定性、不随调用顺序变化。
 */
export function getWeekTypeChartColor(
  weekTypeKey: string | null | undefined,
  bindings?: ReadonlyMap<string, string>
): string {
  const key = normalizeWeekTypeKey(weekTypeKey);
  const fixed = WEEK_TYPE_FIXED_COLORS[key];
  if (fixed != null) {
    return fixed;
  }
  const bound = bindings?.get(key);
  if (bound != null && bound.length > 0) {
    return bound;
  }
  return WEEK_TYPE_CUSTOM_PALETTE[stableStringHash(key) % WEEK_TYPE_CUSTOM_PALETTE.length];
}

/** 训练周类型唯一键：优先训练周类型编码（或 id），缺省回落「plain」（不分周） */
export function normalizeWeekTypeKey(weekTypeKey: string | null | undefined): string {
  const trimmed = weekTypeKey?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : PLAIN_WEEK_TYPE_KEY;
}

function translateWeekTypeRow(row: ExerciseHistoryRow): string {
  return row.weekTypeCode?.trim() || row.weekTypeId?.trim() || PLAIN_WEEK_TYPE_KEY;
}

function translateWeekTypeName(row: ExerciseHistoryRow): string {
  return row.weekTypeName?.trim() || PLAIN_WEEK_TYPE_NAME;
}

/** 稳定哈希（FNV-1a 32 位）：同一字符串永远得到同一颜色 */
function stableStringHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** 多系列趋势图中的单个数据点：`xIndex` 对应共享横轴 `xLabels` 的下标 */
export interface WeekTypeChartPoint {
  /** 共享横轴位置（升序去重后的日期序列下标） */
  xIndex: number;
  /** 训练日志本地日期 YYYY-MM-DD */
  date: string;
  /** 横轴标签（通常同 date，沿用现有日期标签风格） */
  label: string;
  /** 指标值（读值后过滤掉 null / 非有限值） */
  value: number;
  /** 该点所属训练周类型名称 */
  weekTypeName: string;
  /** 该点聚合的正式组数 */
  totalWorkingSets: number;
  /** 该点聚合的正式组总次数（单侧按左右侧总次数，与容量口径一致） */
  totalReps: number;
}

/** 图表中的训练周类型元数据（筛选芯片 / 图例共用） */
export interface WeekTypeChartMeta {
  /** 筛选与系列唯一键（默认等于训练周类型编码，缺省 plain） */
  key: string;
  /** 训练周类型 id；未关联时为 null */
  id: string | null;
  /** 训练周类型编码；未关联时为 null */
  code: string | null;
  /** 训练周类型名称 */
  name: string;
  /** 高对比色 */
  color: string;
  /** 该周类型在图表数据中的聚合点数 */
  count: number;
}

/** 单色系列：仅连接该训练周类型内部的点，绝不跨周类型连线 */
export interface WeekTypeChartSeries {
  key: string;
  name: string;
  color: string;
  points: WeekTypeChartPoint[];
}

/** 多训练周类型趋势图数据 */
export interface ExerciseWeekTypeChartData {
  /** 升序去重后的横轴日期标签序列 */
  xLabels: string[];
  /** 出现的训练周类型（含颜色、点数） */
  weekTypes: WeekTypeChartMeta[];
  /** 按训练周类型拆分的系列（顺序与 weekTypes 一致） */
  series: WeekTypeChartSeries[];
}

function pickDayMetric(
  point: ExerciseChartPoint,
  metric: ChartMetricKey
): number | null {
  switch (metric) {
    case 'weight':
      return point.weight;
    case 'reps':
      return point.reps;
    case 'volume':
      return point.volume;
    case 'longestDuration':
      return point.maxDuration;
    case 'totalDuration':
      return point.totalDuration;
    case 'minAssist':
      return point.minAssist;
    default:
      return null;
  }
}

/** 多系列趋势图指标口径（与单动作详情页口径芯片一一对应） */
export type ChartMetricKey =
  | 'weight'
  | 'reps'
  | 'volume'
  | 'longestDuration'
  | 'totalDuration'
  | 'minAssist';

export interface BuildExerciseWeekTypeChartOptions {
  /** 指标口径，默认 weight */
  metric?: ChartMetricKey;
  /** 训练周类型筛选：默认 / 'all' 表示全部，其余按 key 只保留该周类型系列 */
  selectedWeekTypeKey?: string | null;
}

/**
 * 构造按训练周类型分色的单动作趋势图数据（纯函数）：
 * - 只保留锚点回溯窗口内的正式组（排除热身组、未完成组与软删除组），锚点沿用
 *   `buildExerciseChartSeries` 的“最近一次有效正式组日期”口径；
 * - 按 `(localDate, weekTypeKey)` 分组聚合，同一天若有不同训练周类型的记录，分别作为
 *   同一 `xIndex` 下的不同颜色点归入各自系列，绝不合并成一个点；
 * - 横轴 `xLabels` 取升序去重后的日期序列；
 * - 同一天同一周类型的多个训练组合并为一个点（读数口径与单点聚合一致）；
 * - 指标读数不可用（null / 非有限值）的日期不会产生点，但仍保留在 `xLabels` 中保持共享横轴；
 * - 返回的 `weekTypes` / `series` 只包含当前筛选下仍可见的训练周类型；每个系列只含该周类型
 *   内部的点，前端据此分色独立连线，互不跨周类型连接。
 */
export function buildExerciseWeekTypeChartData(
  rows: readonly ExerciseHistoryRow[],
  trackingType: TrackingType,
  isUnilateral: boolean,
  range: ChartRange = 'all',
  options: BuildExerciseWeekTypeChartOptions = {}
): ExerciseWeekTypeChartData {
  const metric: ChartMetricKey = options.metric ?? 'weight';
  const selectedKey = normalizeSelectedWeekTypeKey(options.selectedWeekTypeKey);
  const empty: ExerciseWeekTypeChartData = { xLabels: [], weekTypes: [], series: [] };

  const workingRows = rows.filter(isWorkingRow).sort(compareRowsChronologically);
  if (workingRows.length === 0) {
    return empty;
  }

  const anchorLocalDate = workingRows[workingRows.length - 1].localDate;
  const months = RANGE_MONTHS[range] ?? null;
  const cutoffLocalDate =
    months == null ? null : shiftLocalDateMonths(anchorLocalDate, -months);

  const dayDateSet = new Set<string>();
  const dayRowsByDate = new Map<string, ExerciseHistoryRow[]>();
  for (const row of workingRows) {
    if (cutoffLocalDate != null && row.localDate < cutoffLocalDate) {
      continue;
    }
    dayDateSet.add(row.localDate);
    const bucket = dayRowsByDate.get(row.localDate);
    if (bucket) {
      bucket.push(row);
    } else {
      dayRowsByDate.set(row.localDate, [row]);
    }
  }
  const xLabels = Array.from(dayDateSet).sort();
  if (xLabels.length === 0) {
    return empty;
  }
  const xIndexByDate = new Map<string, number>();
  xLabels.forEach((date, index) => {
    xIndexByDate.set(date, index);
  });

  // 先按 (localDate, weekTypeKey) 聚合当日该周类型的训练组
  interface AggregatedEntry {
    date: string;
    weekTypeKey: string;
    weekTypeName: string;
    weekTypeId: string | null;
    weekTypeCode: string | null;
    point: ExerciseChartPoint;
  }
  const entries: AggregatedEntry[] = [];
  for (const [localDate, dayRows] of Array.from(dayRowsByDate.entries())) {
    const rowsByWeekType = new Map<string, ExerciseHistoryRow[]>();
    for (const row of dayRows) {
      const key = translateWeekTypeRow(row);
      const bucket = rowsByWeekType.get(key);
      if (bucket) {
        bucket.push(row);
      } else {
        rowsByWeekType.set(key, [row]);
      }
    }
    for (const [weekTypeKey, bucketRows] of Array.from(rowsByWeekType.entries())) {
      const first = bucketRows[0];
      entries.push({
        date: localDate,
        weekTypeKey,
        weekTypeName: translateWeekTypeName(first),
        weekTypeId: first.weekTypeId ?? null,
        weekTypeCode: first.weekTypeCode ?? null,
        point: aggregateChartDay(localDate, bucketRows, trackingType, isUnilateral),
      });
    }
  }

  // 确定出现的训练周类型顺序：按首次出现日期升序（同日按本地名称 / key 保证确定性）
  const orderedWeekTypeKeys: string[] = [];
  const knownWeekTypeKeys = new Set<string>();
  for (const entry of entries) {
    if (knownWeekTypeKeys.has(entry.weekTypeKey)) {
      continue;
    }
    knownWeekTypeKeys.add(entry.weekTypeKey);
    orderedWeekTypeKeys.push(entry.weekTypeKey);
  }

  // 自定义周类型按出现顺序分配调色板颜色，保证同一图表内颜色稳定且互不重复
  const customBindings = new Map<string, string>();
  let customCursor = 0;
  for (const weekTypeKey of orderedWeekTypeKeys) {
    if (WEEK_TYPE_FIXED_COLORS[weekTypeKey] != null) {
      continue;
    }
    customBindings.set(
      weekTypeKey,
      WEEK_TYPE_CUSTOM_PALETTE[customCursor % WEEK_TYPE_CUSTOM_PALETTE.length]
    );
    customCursor += 1;
  }

  const metaByKey = new Map<
    string,
    { key: string; id: string | null; code: string | null; name: string; color: string }
  >();
  for (const entry of entries) {
    if (!metaByKey.has(entry.weekTypeKey)) {
      metaByKey.set(entry.weekTypeKey, {
        key: entry.weekTypeKey,
        id: entry.weekTypeId,
        code: entry.weekTypeCode,
        name: entry.weekTypeName,
        color: getWeekTypeChartColor(entry.weekTypeKey, customBindings),
      });
    }
  }

  const pointsByKey = new Map<string, WeekTypeChartPoint[]>();
  for (const entry of entries) {
    const value = pickDayMetric(entry.point, metric);
    if (value == null || !Number.isFinite(value)) {
      continue;
    }
    const xIndex = xIndexByDate.get(entry.date);
    if (xIndex == null) {
      continue;
    }
    const list = pointsByKey.get(entry.weekTypeKey);
    const point: WeekTypeChartPoint = {
      xIndex,
      date: entry.date,
      label: entry.date,
      value,
      weekTypeName: entry.weekTypeName,
      totalWorkingSets: entry.point.totalWorkingSets,
      totalReps: entry.point.totalReps,
    };
    if (list) {
      list.push(point);
    } else {
      pointsByKey.set(entry.weekTypeKey, [point]);
    }
  }
  for (const list of Array.from(pointsByKey.values())) {
    list.sort((left, right) => left.xIndex - right.xIndex || left.value - right.value);
  }

  const visibleKeys = orderedWeekTypeKeys.filter((key) => {
    if (selectedKey != null && key !== selectedKey) {
      return false;
    }
    return (pointsByKey.get(key)?.length ?? 0) > 0;
  });

  const weekTypes: WeekTypeChartMeta[] = [];
  const series: WeekTypeChartSeries[] = [];
  for (const key of visibleKeys) {
    const meta = metaByKey.get(key);
    const points = pointsByKey.get(key);
    if (!meta || !points) {
      continue;
    }
    weekTypes.push({ ...meta, count: points.length });
    series.push({ key: meta.key, name: meta.name, color: meta.color, points });
  }

  return { xLabels, weekTypes, series };
}

/**
 * 归一化传入的筛选键：空 / 缺省 / 'all' 视为「全部」，返回 null；
 * 非法类型或空白返回 `'all'`（由调用方回退逻辑再判定）。
 */
export function normalizeSelectedWeekTypeKey(
  key: string | null | undefined
): string | null {
  if (key == null) {
    return null;
  }
  const trimmed = key.trim();
  if (trimmed.length === 0 || trimmed === ALL_WEEK_TYPES_KEY) {
    return null;
  }
  return trimmed;
}

/**
 * 判断某个已选训练周类型键在当前时间范围的图表数据中是否仍然存在：
 * 不存在时（例如切换时间范围后该周类型没有记录）回退到「全部」。
 */
export function resolveSelectedWeekTypeKey(
  selectedKey: string | null | undefined,
  weekTypes: readonly WeekTypeChartMeta[]
): string {
  const normalized = normalizeSelectedWeekTypeKey(selectedKey);
  if (normalized == null) {
    return ALL_WEEK_TYPES_KEY;
  }
  return weekTypes.some((weekType) => weekType.key === normalized)
    ? normalized
    : ALL_WEEK_TYPES_KEY;
}

/**
 * 当前时间范围是否需要在详情页展示「训练周类型」筛选行：
 * 出现超过 1 个训练周类型才展示；仅单一周类型（含未开启周期模式的 plain）时隐藏，
 * 趋势图自动退化为简洁单线。
 */
export function shouldShowWeekTypeFilter(
  weekTypes: readonly WeekTypeChartMeta[]
): boolean {
  return weekTypes.length > 1;
}

/** 最大重量 PR（含对应 reps 与日期） */
export interface MaxWeightPR {
  weightKg: number;
  reps: number | null;
  localDate: string;
}

/** 单次（单场训练日志）最大容量 PR */
export interface MaxVolumePR {
  volumeKg: number;
  sessionId: string;
  localDate: string;
}

/** 同次数最大重量 PR 条目 */
export interface RepMaxWeightPR {
  reps: number;
  weightKg: number;
  localDate: string;
}

/** 最长单组时长 PR */
export interface DurationPR {
  durationSeconds: number;
  localDate: string;
}

/** 单次（单场训练日志）总时长 PR */
export interface SessionDurationPR {
  totalDurationSeconds: number;
  sessionId: string;
  localDate: string;
}

/** 最小助力 PR（助力越小越强） */
export interface MinAssistPR {
  assistWeightKg: number;
  reps: number | null;
  localDate: string;
}

/** 单组最高次数 PR */
export interface MaxRepsPR {
  reps: number;
  assistWeightKg: number | null;
  localDate: string;
}

/**
 * 单动作 PR 汇总：一次返回三种记录方式各自适用的字段，不适用的字段为 null / 空数组。
 * 所有 PR 一律排除热身组、未完成组和软删除组；破纪录日期取首次达成该成绩的日期。
 */
export interface ExercisePRs {
  maxWeight: MaxWeightPR | null;
  maxVolume: MaxVolumePR | null;
  maxWeightByReps: RepMaxWeightPR[];
  longestSet: DurationPR | null;
  maxSessionDuration: SessionDurationPR | null;
  minAssist: MinAssistPR | null;
  maxReps: MaxRepsPR | null;
}

/**
 * 单动作 PR 计算：
 * - 负重 × 次数：最大重量 PR、单次最大容量 PR（按训练日志汇总总容量）、同次数最大重量 PR 列表
 *   （按 reps 升序去重，记录该次数下的最大 weight_kg 与首次达成日期）；
 * - 计时：最长单组时长 PR、单次总时长 PR；
 * - 助力 × 次数：最小助力 PR、单组最高次数 PR；
 * 同成绩并列时保留更早达成的日期；同最大重量 / 同最小助力并列时优先对应次数更高的一组。
 */
export function computeExercisePRs(
  rows: readonly ExerciseHistoryRow[],
  trackingType: TrackingType,
  isUnilateral: boolean
): ExercisePRs {
  const workingRows = rows.filter(isWorkingRow).sort(compareRowsChronologically);
  const prs: ExercisePRs = {
    maxWeight: null,
    maxVolume: null,
    maxWeightByReps: [],
    longestSet: null,
    maxSessionDuration: null,
    minAssist: null,
    maxReps: null,
  };

  if (trackingType === 'duration') {
    computeDurationPRs(workingRows, prs);
    return prs;
  }

  if (trackingType === 'assist_reps') {
    computeAssistPRs(workingRows, isUnilateral, prs);
    return prs;
  }

  computeWeightRepsPRs(workingRows, isUnilateral, prs);
  return prs;
}

function computeWeightRepsPRs(
  workingRows: readonly ExerciseHistoryRow[],
  isUnilateral: boolean,
  prs: ExercisePRs
): void {
  const repMaxMap = new Map<number, RepMaxWeightPR>();
  const sessionVolumes = new Map<string, { sessionId: string; localDate: string; volume: number }>();

  for (const row of workingRows) {
    const weight = asFiniteNumber(row.weightKg);
    const reps = getSetWorkingReps(row, isUnilateral);

    if (weight != null) {
      if (
        prs.maxWeight == null ||
        weight > prs.maxWeight.weightKg ||
        (weight === prs.maxWeight.weightKg &&
          reps != null &&
          (prs.maxWeight.reps == null || reps > prs.maxWeight.reps))
      ) {
        prs.maxWeight = { weightKg: weight, reps, localDate: row.localDate };
      }

      if (reps != null) {
        const existing = repMaxMap.get(reps);
        if (existing == null || weight > existing.weightKg) {
          repMaxMap.set(reps, { reps, weightKg: weight, localDate: row.localDate });
        }
      }
    }

    const volume = calculateSetVolume(
      {
        setType: 'normal',
        isCompleted: true,
        weightKg: row.weightKg,
        reps: row.reps,
        repsLeft: row.repsLeft,
        repsRight: row.repsRight,
      },
      { trackingType: 'weight_reps', isUnilateral }
    );
    const sessionEntry = sessionVolumes.get(row.sessionId);
    if (sessionEntry) {
      sessionEntry.volume += volume;
    } else {
      sessionVolumes.set(row.sessionId, {
        sessionId: row.sessionId,
        localDate: row.localDate,
        volume,
      });
    }
  }

  for (const entry of Array.from(sessionVolumes.values())) {
    const volumeKg = roundTo(entry.volume, 2);
    if (prs.maxVolume == null || volumeKg > prs.maxVolume.volumeKg) {
      prs.maxVolume = {
        volumeKg,
        sessionId: entry.sessionId,
        localDate: entry.localDate,
      };
    }
  }

  prs.maxWeightByReps = Array.from(repMaxMap.values()).sort(
    (left, right) => left.reps - right.reps
  );
}

function computeDurationPRs(
  workingRows: readonly ExerciseHistoryRow[],
  prs: ExercisePRs
): void {
  const sessionDurations = new Map<
    string,
    { sessionId: string; localDate: string; totalDuration: number }
  >();

  for (const row of workingRows) {
    const duration = asFiniteNumber(row.durationSeconds);
    if (duration != null) {
      if (prs.longestSet == null || duration > prs.longestSet.durationSeconds) {
        prs.longestSet = { durationSeconds: duration, localDate: row.localDate };
      }
    }

    const add = duration ?? 0;
    const sessionEntry = sessionDurations.get(row.sessionId);
    if (sessionEntry) {
      sessionEntry.totalDuration += add;
    } else {
      sessionDurations.set(row.sessionId, {
        sessionId: row.sessionId,
        localDate: row.localDate,
        totalDuration: add,
      });
    }
  }

  for (const entry of Array.from(sessionDurations.values())) {
    if (
      prs.maxSessionDuration == null ||
      entry.totalDuration > prs.maxSessionDuration.totalDurationSeconds
    ) {
      prs.maxSessionDuration = {
        totalDurationSeconds: entry.totalDuration,
        sessionId: entry.sessionId,
        localDate: entry.localDate,
      };
    }
  }
}

function computeAssistPRs(
  workingRows: readonly ExerciseHistoryRow[],
  isUnilateral: boolean,
  prs: ExercisePRs
): void {
  for (const row of workingRows) {
    const assist = asFiniteNumber(row.assistWeightKg);
    const reps = getSetWorkingReps(row, isUnilateral);

    if (assist != null) {
      if (
        prs.minAssist == null ||
        assist < prs.minAssist.assistWeightKg ||
        (assist === prs.minAssist.assistWeightKg &&
          reps != null &&
          (prs.minAssist.reps == null || reps > prs.minAssist.reps))
      ) {
        prs.minAssist = { assistWeightKg: assist, reps, localDate: row.localDate };
      }
    }

    if (reps != null) {
      if (
        prs.maxReps == null ||
        reps > prs.maxReps.reps ||
        (reps === prs.maxReps.reps &&
          assist != null &&
          (prs.maxReps.assistWeightKg == null || assist < prs.maxReps.assistWeightKg))
      ) {
        prs.maxReps = { reps, assistWeightKg: assist, localDate: row.localDate };
      }
    }
  }
}

/** 详情页时间线中的单个训练组（保留热身组并标记 isWarmup 供灰标展示） */
export interface ExerciseHistoryTimelineSet {
  id: string;
  setIndex: number;
  setType: SetType;
  isWarmup: boolean;
  weightKg: number | null;
  reps: number | null;
  repsLeft: number | null;
  repsRight: number | null;
  durationSeconds: number | null;
  assistWeightKg: number | null;
  isCompleted: boolean;
  completedAt: string | null;
}

/** 按训练日志分组后的历史记录（详情页下方时间线） */
export interface ExerciseHistorySessionGroup {
  sessionId: string;
  localDate: string;
  weekTypeName: string;
  sessionTitle: string | null;
  startedAt: string;
  endedAt: string | null;
  /** 该动作在本场训练日志内的全部已完成训练组（含热身组），按 setIndex 升序 */
  sets: ExerciseHistoryTimelineSet[];
  workingSetCount: number;
  warmupSetCount: number;
}

/**
 * 把单动作历史行按训练日志分组，供详情页时间线展示：
 * - 保留热身组并设置 `isWarmup: true`（灰标展示），排除未完成组与软删除组；
 * - 每组内部按 setIndex / createdAt 升序排列；
 * - 分组按训练时间倒序（最近一次在前），日期取自训练日志的 localDate。
 */
export function groupExerciseHistoryBySession(
  rows: readonly ExerciseHistoryRow[]
): ExerciseHistorySessionGroup[] {
  const groups = new Map<string, ExerciseHistoryRow[]>();
  for (const row of rows) {
    if (!isActiveCompletedRow(row)) {
      continue;
    }
    const existing = groups.get(row.sessionId);
    if (existing) {
      existing.push(row);
    } else {
      groups.set(row.sessionId, [row]);
    }
  }

  const result: ExerciseHistorySessionGroup[] = [];
  for (const sessionRows of Array.from(groups.values())) {
    const first = sessionRows[0];
    const sortedRows = [...sessionRows].sort(
      (left, right) =>
        left.setIndex - right.setIndex ||
        (left.createdAt ?? '').localeCompare(right.createdAt ?? '') ||
        left.id.localeCompare(right.id)
    );
    const sets: ExerciseHistoryTimelineSet[] = sortedRows.map((row) => ({
      id: row.id,
      setIndex: row.setIndex,
      setType: row.setType,
      isWarmup: isWarmupRow(row),
      weightKg: row.weightKg,
      reps: row.reps,
      repsLeft: row.repsLeft,
      repsRight: row.repsRight,
      durationSeconds: row.durationSeconds,
      assistWeightKg: row.assistWeightKg,
      isCompleted: row.isCompleted,
      completedAt: row.completedAt,
    }));
    const warmupSetCount = sets.filter((set) => set.isWarmup).length;

    result.push({
      sessionId: first.sessionId,
      localDate: first.localDate,
      weekTypeName: first.weekTypeName?.trim() || '不分周',
      sessionTitle: first.sessionTitle,
      startedAt: first.sessionStartedAt,
      endedAt: first.sessionEndedAt,
      sets,
      workingSetCount: sets.length - warmupSetCount,
      warmupSetCount,
    });
  }

  return result.sort(
    (left, right) =>
      right.localDate.localeCompare(left.localDate) ||
      right.startedAt.localeCompare(left.startedAt) ||
      left.sessionId.localeCompare(right.sessionId)
  );
}
