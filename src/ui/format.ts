import type { Exercise, MuscleGroup, TrackingType } from '../types/domain';

/**
 * 仅依赖纯函数的展示格式化与筛选逻辑，供 Expo Router 页面与 Jest 单测共用。
 * 不引入 React Native，保证 Node 环境可直接测试。
 */

/** 7 大肌群，顺序与筛选条一致 */
export const MUSCLE_GROUPS: readonly MuscleGroup[] = [
  '胸',
  '背',
  '肩',
  '腿',
  '手臂',
  '核心',
  '全身',
];

export type MuscleFilter = '全部' | MuscleGroup;

/** 筛选条：「全部」+ 7 大肌群 */
export const MUSCLE_FILTERS: readonly MuscleFilter[] = ['全部', ...MUSCLE_GROUPS];

/** 记录方式的界面文案（不得写成「动作类型」） */
export const TRACKING_TYPE_LABELS: Record<TrackingType, string> = {
  weight_reps: '负重 × 次数',
  duration: '计时',
  assist_reps: '助力 × 次数',
};

export function trackingTypeLabel(trackingType: TrackingType): string {
  return TRACKING_TYPE_LABELS[trackingType] ?? '负重 × 次数';
}

/** kg 数值：整数不带小数点，最多一位小数，并加千分位 */
export function formatKg(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const rounded = Math.round(safe * 10) / 10;
  const fixed = Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1);
  const [whole, fraction] = fixed.split('.');
  const sign = whole.startsWith('-') ? '-' : '';
  const digits = sign ? whole.slice(1) : whole;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${sign}${grouped}.${fraction}` : `${sign}${grouped}`;
}

/** 重量或自重文案：weightKg === 0 返回「自重」，其余带 kg 单位 */
export function formatWeightOrBodyweight(
  weightKg: number,
  compact: boolean = false
): string {
  if (weightKg === 0) {
    return '自重';
  }
  return compact ? `${formatKg(weightKg)}kg` : `${formatKg(weightKg)} kg`;
}

const DEFAULT_MAX_PREVIEW_EXERCISES = 5;

/** 动作名称清单摘要：超过上限展示前 N 个 + 等 M 个动作 */
export function formatExercisePreview(
  names: readonly string[],
  maxCount: number = DEFAULT_MAX_PREVIEW_EXERCISES
): string {
  if (names.length === 0) {
    return '';
  }
  if (names.length <= maxCount) {
    return names.join(' · ');
  }
  return `${names.slice(0, maxCount).join(' · ')} 等 ${names.length} 个动作`;
}

/** mm:ss；剩余倒计时与手动计时共用 */
export function formatClock(totalSeconds: number | null | undefined): string {
  const safe =
    typeof totalSeconds === 'number' && Number.isFinite(totalSeconds)
      ? Math.max(0, Math.ceil(totalSeconds))
      : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

/** 本地日期 YYYY-MM-DD → 「12月11日 周五」；格式异常时原样返回 */
export function formatSessionDate(localDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  if (!match) {
    return localDate;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  const weekday = WEEKDAYS[date.getDay()] ?? '';
  return `${month}月${day}日 ${weekday}`;
}

/** 训练日志时长：开始到结束；未结束时返回「进行中」 */
export function formatSessionDuration(startedAt: string, endedAt: string | null): string {
  if (!endedAt) {
    return '进行中';
  }
  const diffMs = Date.parse(endedAt) - Date.parse(startedAt);
  if (!Number.isFinite(diffMs) || diffMs < 0) {
    return '—';
  }
  const totalMinutes = Math.round(diffMs / 60_000);
  if (totalMinutes < 1) {
    return '< 1 分钟';
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`;
  }
  return `${totalMinutes} 分钟`;
}

/** 按名称关键词 + 肌群筛选动作；「全部」不过滤肌群 */
export function filterExercises<T extends Pick<Exercise, 'name' | 'muscleGroup'>>(
  exercises: readonly T[],
  query: string,
  muscleGroup: MuscleFilter
): T[] {
  const keyword = query.trim().toLowerCase();
  return exercises.filter((exercise) => {
    if (muscleGroup !== '全部' && exercise.muscleGroup !== muscleGroup) {
      return false;
    }
    if (keyword.length === 0) {
      return true;
    }
    return exercise.name.toLowerCase().includes(keyword);
  });
}
