import {
  filterAndSortExercisesForCurves,
  groupExercisesByMuscleGroup,
  shouldGroupExercisesByMuscle,
} from '../domain/statsGrouping';
import type { ExercisePRs } from '../domain/stats';
import type { ExerciseWithPRSummary } from '../db/repositories/statsRepo';
import type { MuscleGroup, TrackingType } from '../types/domain';

const EMPTY_PRS: ExercisePRs = {
  maxWeight: null,
  maxVolume: null,
  maxWeightByReps: [],
  longestSet: null,
  maxSessionDuration: null,
  minAssist: null,
  maxReps: null,
};

function makeItem(input: {
  name: string;
  muscleGroup?: MuscleGroup;
  trackingType?: TrackingType;
  workingSetCount?: number;
  lastTrainedLocalDate?: string | null;
}): ExerciseWithPRSummary {
  const id = `exercise-${input.name}`;
  return {
    exercise: {
      id,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
      serverSeq: 0,
      name: input.name,
      muscleGroup: input.muscleGroup ?? '胸',
      trackingType: input.trackingType ?? 'weight_reps',
      isUnilateral: false,
      defaultRestSeconds: null,
      isArchived: false,
      sortOrder: 0,
    },
    prs: EMPTY_PRS,
    workingSetCount: input.workingSetCount ?? 0,
    lastTrainedLocalDate: input.lastTrainedLocalDate ?? null,
  };
}

function names(items: ExerciseWithPRSummary[]): string[] {
  return items.map((item) => item.exercise.name);
}

describe('动作曲线筛选与排序（statsGrouping）', () => {
  test('onlyTrained 为 true 时仅保留 workingSetCount > 0 的动作，false 时保留全部', () => {
    const items = [
      makeItem({ name: '卧推', workingSetCount: 6, lastTrainedLocalDate: '2026-06-01' }),
      makeItem({ name: '深蹲', workingSetCount: 0 }),
      makeItem({ name: '硬拉', workingSetCount: 2, lastTrainedLocalDate: '2026-05-01' }),
    ];

    expect(
      names(
        filterAndSortExercisesForCurves(items, {
          onlyTrained: true,
          muscleGroup: 'ALL',
          query: '',
        })
      )
    ).toEqual(['卧推', '硬拉']);

    expect(
      names(
        filterAndSortExercisesForCurves(items, {
          onlyTrained: false,
          muscleGroup: 'ALL',
          query: '',
        })
      )
    ).toEqual(['卧推', '硬拉', '深蹲']);
  });

  test('按肌群过滤，并按大小写不敏感关键词匹配动作名称或肌群', () => {
    const items = [
      makeItem({ name: 'Bench Press', muscleGroup: '胸', workingSetCount: 3, lastTrainedLocalDate: '2026-06-01' }),
      makeItem({ name: 'Barbell Row', muscleGroup: '背', workingSetCount: 3, lastTrainedLocalDate: '2026-06-01' }),
      makeItem({ name: '平板支撑', muscleGroup: '核心', workingSetCount: 3, lastTrainedLocalDate: '2026-06-01' }),
    ];

    expect(
      names(
        filterAndSortExercisesForCurves(items, {
          onlyTrained: false,
          muscleGroup: '背',
          query: '',
        })
      )
    ).toEqual(['Barbell Row']);

    expect(
      names(
        filterAndSortExercisesForCurves(items, {
          onlyTrained: false,
          muscleGroup: 'ALL',
          query: '  bench ',
        })
      )
    ).toEqual(['Bench Press']);

    expect(
      names(
        filterAndSortExercisesForCurves(items, {
          onlyTrained: false,
          muscleGroup: 'ALL',
          query: '核心',
        })
      )
    ).toEqual(['平板支撑']);
  });

  test('排序：已练优先 → 最近训练日期降序（空值排后）→ 正式组数降序 → 动作名称升序', () => {
    const items = [
      makeItem({ name: 'B', workingSetCount: 0 }),
      makeItem({ name: 'C', workingSetCount: 0 }),
      makeItem({ name: 'A', workingSetCount: 0 }),
      makeItem({ name: '旧-少', workingSetCount: 2, lastTrainedLocalDate: '2026-05-01' }),
      makeItem({ name: '新-少', workingSetCount: 2, lastTrainedLocalDate: '2026-06-10' }),
      makeItem({ name: '新-多', workingSetCount: 8, lastTrainedLocalDate: '2026-06-10' }),
      makeItem({ name: '有日期但未练', workingSetCount: 0, lastTrainedLocalDate: '2026-04-01' }),
    ];

    expect(
      names(
        filterAndSortExercisesForCurves(items, {
          onlyTrained: false,
          muscleGroup: 'ALL',
          query: '',
        })
      )
    ).toEqual([
      '新-多',
      '新-少',
      '旧-少',
      '有日期但未练',
      'A',
      'B',
      'C',
    ]);
  });
});

describe('动作曲线 7 大肌群分组（statsGrouping）', () => {
  test('按胸 / 背 / 肩 / 腿 / 手臂 / 核心 / 全身规范顺序分组并省略空分组', () => {
    const items = [
      makeItem({ name: '卷腹', muscleGroup: '核心', workingSetCount: 2, lastTrainedLocalDate: '2026-06-01' }),
      makeItem({ name: '深蹲', muscleGroup: '腿', workingSetCount: 0 }),
      makeItem({ name: '卧推', muscleGroup: '胸', workingSetCount: 4, lastTrainedLocalDate: '2026-06-02' }),
      makeItem({ name: '推举', muscleGroup: '胸', workingSetCount: 0 }),
      makeItem({ name: '硬拉', muscleGroup: '全身', workingSetCount: 1, lastTrainedLocalDate: '2026-05-01' }),
      makeItem({ name: '弯举', muscleGroup: '手臂', workingSetCount: 3, lastTrainedLocalDate: '2026-06-01' }),
      makeItem({ name: '侧平举', muscleGroup: '肩', workingSetCount: 3, lastTrainedLocalDate: '2026-06-01' }),
    ];

    const groups = groupExercisesByMuscleGroup(items);

    expect(groups.map((group) => group.muscleGroup)).toEqual([
      '胸',
      '肩',
      '腿',
      '手臂',
      '核心',
      '全身',
    ]);
    expect(groups[0]).toMatchObject({
      muscleGroup: '胸',
      trainedCount: 1,
      totalCount: 2,
    });
    expect(names(groups[0].items)).toEqual(['卧推', '推举']);
    expect(groups[1]).toMatchObject({
      muscleGroup: '肩',
      trainedCount: 1,
      totalCount: 1,
    });
    expect(groups[2]).toMatchObject({
      muscleGroup: '腿',
      trainedCount: 0,
      totalCount: 1,
    });
    expect(groups[5]).toMatchObject({
      muscleGroup: '全身',
      trainedCount: 1,
      totalCount: 1,
    });
  });

  test('空输入返回空分组列表', () => {
    expect(groupExercisesByMuscleGroup([])).toEqual([]);
  });
});

describe('动作曲线平铺 / 分组判定（statsGrouping）', () => {
  test('仅当肌群为 ALL 且搜索词为空（含纯空白）时启用分组', () => {
    expect(shouldGroupExercisesByMuscle('ALL', '')).toBe(true);
    expect(shouldGroupExercisesByMuscle('ALL', '   ')).toBe(true);
    expect(shouldGroupExercisesByMuscle('ALL', '卧推')).toBe(false);
    expect(shouldGroupExercisesByMuscle('胸', '')).toBe(false);
    expect(shouldGroupExercisesByMuscle('背', '划船')).toBe(false);
  });
});
