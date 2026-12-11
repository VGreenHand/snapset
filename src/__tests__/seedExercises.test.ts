import {
  EXERCISE_SEED_COUNT,
  EXERCISE_SEEDS,
  ensureSeedExercises,
  type ExerciseSeed,
} from '../db/seedExercises';
import type { MuscleGroup, TrackingType } from '../types/domain';

/** 7 大肌群（与 schema.ts 的 muscle_group 注释一致） */
const MUSCLE_GROUPS: readonly MuscleGroup[] = ['胸', '背', '肩', '腿', '手臂', '核心', '全身'];

/** GLOSSARY.md `_Avoid_` 列出的禁用同义词 */
const AVOID_TERMS: readonly string[] = [
  '动作类型',
  '单边动作',
  '小节',
  '回合',
  '试举组',
  '预备组',
  '课程表',
  '打卡',
  '笔记',
];

const CHINESE_NAME_PATTERN = /^[\u4e00-\u9fff]+$/;

function groupByMuscle(): Map<string, ExerciseSeed[]> {
  const grouped = new Map<string, ExerciseSeed[]>();
  for (const exercise of EXERCISE_SEEDS) {
    const bucket = grouped.get(exercise.muscleGroup);
    if (bucket) {
      bucket.push(exercise);
    } else {
      grouped.set(exercise.muscleGroup, [exercise]);
    }
  }
  return grouped;
}

function countByTrackingType(trackingType: TrackingType): number {
  return EXERCISE_SEEDS.filter((exercise) => exercise.trackingType === trackingType).length;
}

describe('内置动作种子契约', () => {
  it('动作数量在 30~40 之间，目标 35', () => {
    expect(EXERCISE_SEED_COUNT).toBe(35);
    expect(EXERCISE_SEED_COUNT).toBeGreaterThanOrEqual(30);
    expect(EXERCISE_SEED_COUNT).toBeLessThanOrEqual(40);
    expect(EXERCISE_SEEDS).toHaveLength(EXERCISE_SEED_COUNT);
  });

  it('覆盖 7 大肌群，每个肌群至少 1 个动作', () => {
    const grouped = groupByMuscle();
    expect([...grouped.keys()].sort()).toEqual([...MUSCLE_GROUPS].sort());
    for (const muscleGroup of MUSCLE_GROUPS) {
      expect(grouped.get(muscleGroup)?.length ?? 0).toBeGreaterThanOrEqual(1);
    }
  });

  it('三种记录方式各 >= 3 个', () => {
    expect(countByTrackingType('weight_reps')).toBeGreaterThanOrEqual(3);
    expect(countByTrackingType('duration')).toBeGreaterThanOrEqual(3);
    expect(countByTrackingType('assist_reps')).toBeGreaterThanOrEqual(3);
  });

  it('单侧动作 >= 5 个', () => {
    const unilateral = EXERCISE_SEEDS.filter((exercise) => exercise.isUnilateral);
    expect(unilateral.length).toBeGreaterThanOrEqual(5);
  });

  it('全部为中文名，不含拉丁字母 / 数字 / 标点', () => {
    for (const exercise of EXERCISE_SEEDS) {
      expect(exercise.name).toMatch(CHINESE_NAME_PATTERN);
      expect(exercise.name).not.toMatch(/[A-Za-z0-9\s]/);
    }
  });

  it('名称不含 GLOSSARY.md _Avoid_ 禁用词', () => {
    for (const exercise of EXERCISE_SEEDS) {
      for (const term of AVOID_TERMS) {
        expect(exercise.name).not.toContain(term);
      }
    }
    // 整个种子（含 id / 肌群 / 记录方式）也不得出现禁用词
    const serialized = JSON.stringify(EXERCISE_SEEDS);
    for (const term of AVOID_TERMS) {
      expect(serialized).not.toContain(term);
    }
  });

  it('id 唯一且稳定，sortOrder 从 0 递增连续', () => {
    const ids = EXERCISE_SEEDS.map((exercise) => exercise.id);
    expect(new Set(ids).size).toBe(EXERCISE_SEEDS.length);
    expect(ids.every((id) => id.startsWith('5eed0000-0000-4000-8000-'))).toBe(true);

    const sortOrders = EXERCISE_SEEDS.map((exercise) => exercise.sortOrder);
    expect(sortOrders).toEqual(EXERCISE_SEEDS.map((_exercise, index) => index));
  });

  it('负重类种子不预置重量，休息覆盖留空跟随训练周类型', () => {
    for (const exercise of EXERCISE_SEEDS) {
      expect(exercise.defaultRestSeconds).toBeNull();
      expect(exercise).not.toHaveProperty('weightKg');
      expect(exercise).not.toHaveProperty('weight');
    }
  });

  it('ensureSeedExercises 幂等写入全部种子并返回插入行数', async () => {
    const runAsync = jest.fn(async (_source: string, _params: unknown[]) => ({
      changes: 1,
      lastInsertRowId: 0,
    }));
    const withTransactionAsync = jest.fn(async (task: () => Promise<void>) => {
      await task();
    });
    const db = { runAsync, withTransactionAsync } as unknown as Parameters<
      typeof ensureSeedExercises
    >[0];

    await expect(ensureSeedExercises(db, '2026-01-01T00:00:00.000Z')).resolves.toBe(
      EXERCISE_SEED_COUNT
    );
    expect(runAsync).toHaveBeenCalledTimes(EXERCISE_SEED_COUNT);
    expect(withTransactionAsync).toHaveBeenCalledTimes(1);
    // 参数顺序：id, name, muscle_group, tracking_type, is_unilateral, default_rest, sort_order, ...
    expect(runAsync.mock.calls[0]?.[1]).toEqual([
      EXERCISE_SEEDS[0]?.id,
      EXERCISE_SEEDS[0]?.name,
      EXERCISE_SEEDS[0]?.muscleGroup,
      EXERCISE_SEEDS[0]?.trackingType,
      0,
      null,
      0,
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ]);
  });
});
