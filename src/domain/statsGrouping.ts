import type { ExerciseWithPRSummary } from '../db/repositories/statsRepo';
import type { MuscleGroup } from '../types/domain';

/**
 * 动作曲线列表的纯函数筛选、排序与肌群分组逻辑：不依赖 IO、数据库或 React Native，
 * 可在 Node 环境直接单测。
 */

/** 动作曲线肌群筛选：`'ALL'` 表示不限肌群 */
export type CurveMuscleGroupFilter = MuscleGroup | 'ALL';

/** 7 大肌群规范顺序（与筛选条、肌群配色一致） */
const MUSCLE_GROUP_ORDER: readonly MuscleGroup[] = [
  '胸',
  '背',
  '肩',
  '腿',
  '手臂',
  '核心',
  '全身',
];

export interface FilterAndSortExercisesForCurvesOptions {
  onlyTrained: boolean;
  muscleGroup: CurveMuscleGroupFilter;
  query: string;
}

export interface MuscleGroupExerciseGroup {
  muscleGroup: MuscleGroup;
  items: ExerciseWithPRSummary[];
  /** 组内已练过的动作数（正式组数 > 0） */
  trainedCount: number;
  /** 组内动作总数 */
  totalCount: number;
}

function compareExercisesForCurves(
  left: ExerciseWithPRSummary,
  right: ExerciseWithPRSummary
): number {
  const leftTrained = left.workingSetCount > 0;
  const rightTrained = right.workingSetCount > 0;
  if (leftTrained !== rightTrained) {
    return leftTrained ? -1 : 1;
  }

  const leftDate = left.lastTrainedLocalDate;
  const rightDate = right.lastTrainedLocalDate;
  if (leftDate !== rightDate) {
    if (leftDate == null) {
      return 1;
    }
    if (rightDate == null) {
      return -1;
    }
    const dateOrder = rightDate.localeCompare(leftDate);
    if (dateOrder !== 0) {
      return dateOrder;
    }
  }

  if (left.workingSetCount !== right.workingSetCount) {
    return right.workingSetCount - left.workingSetCount;
  }

  const leftName = left.exercise.name;
  const rightName = right.exercise.name;
  return leftName < rightName ? -1 : leftName > rightName ? 1 : 0;
}

/**
 * 按「仅看已练过」、肌群与关键词过滤动作曲线条目，并按
 * 已练优先 → 最近训练日期降序（空值排后）→ 正式组数降序 → 动作名称升序 排序。
 */
export function filterAndSortExercisesForCurves(
  items: readonly ExerciseWithPRSummary[],
  options: FilterAndSortExercisesForCurvesOptions
): ExerciseWithPRSummary[] {
  const { onlyTrained, muscleGroup, query } = options;
  const keyword = query.trim().toLowerCase();

  return items
    .filter((item) => {
      if (onlyTrained && item.workingSetCount <= 0) {
        return false;
      }
      if (muscleGroup !== 'ALL' && item.exercise.muscleGroup !== muscleGroup) {
        return false;
      }
      if (keyword.length === 0) {
        return true;
      }
      const name = item.exercise.name.toLowerCase();
      const group = item.exercise.muscleGroup.toLowerCase();
      return name.includes(keyword) || group.includes(keyword);
    })
    .sort(compareExercisesForCurves);
}

/**
 * 按 7 大肌群规范顺序分组，省略空分组；组内保持输入顺序。
 */
export function groupExercisesByMuscleGroup(
  items: readonly ExerciseWithPRSummary[]
): MuscleGroupExerciseGroup[] {
  const buckets = new Map<MuscleGroup, ExerciseWithPRSummary[]>();
  for (const item of items) {
    const group = item.exercise.muscleGroup;
    const bucket = buckets.get(group);
    if (bucket) {
      bucket.push(item);
    } else {
      buckets.set(group, [item]);
    }
  }

  const groups: MuscleGroupExerciseGroup[] = [];
  for (const muscleGroup of MUSCLE_GROUP_ORDER) {
    const groupItems = buckets.get(muscleGroup);
    if (!groupItems || groupItems.length === 0) {
      continue;
    }
    groups.push({
      muscleGroup,
      items: groupItems,
      trainedCount: groupItems.filter((item) => item.workingSetCount > 0).length,
      totalCount: groupItems.length,
    });
  }
  return groups;
}

/**
 * 仅在未选具体肌群且无搜索词时启用 7 大肌群分组折叠；否则平铺展示。
 */
export function shouldGroupExercisesByMuscle(
  muscleGroup: CurveMuscleGroupFilter,
  query: string
): boolean {
  return muscleGroup === 'ALL' && query.trim() === '';
}
