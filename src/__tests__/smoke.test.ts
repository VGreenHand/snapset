import { calculateSessionStats, getRestDurationSeconds } from '../domain/workout';
import { EXERCISE_SEED_COUNT } from '../db/seedExercises';
import { TEMPLATE_TABLE_NAMES, V1_TABLE_NAMES } from '../db/schema';

/**
 * 冒烟测试：不渲染 React Native 视图（不引入 @testing-library/react-native），
 * 只校验首屏依赖的核心领域函数与 schema/种子契约可用。
 */
describe('核心模块 smoke', () => {
  it('空训练日志统计为零值', () => {
    expect(calculateSessionStats([])).toEqual({
      normalSetCount: 0,
      warmupSetCount: 0,
      totalVolumeKg: 0,
      maxWeightByExercise: {},
    });
  });

  it('热身组默认休息 60s，正式组兜底 120s', () => {
    expect(getRestDurationSeconds('warmup')).toBe(60);
    expect(getRestDurationSeconds('normal')).toBe(120);
  });

  it('内置种子与 v1 schema 契约在线', () => {
    expect(EXERCISE_SEED_COUNT).toBe(35);
    expect(V1_TABLE_NAMES).toHaveLength(11);
    expect(TEMPLATE_TABLE_NAMES).toHaveLength(3);
  });
});
