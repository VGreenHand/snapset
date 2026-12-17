import {
  DEFAULT_REST_SECONDS,
  DURATION_STEP_LARGE_SECONDS,
  DURATION_STEP_SMALL_SECONDS,
  REST_EXTEND_SECONDS,
  WARMUP_REST_SECONDS,
  WEIGHT_STEP_LARGE_KG,
  WEIGHT_STEP_SMALL_KG,
  adjustRestTimestamp,
  calculateSessionStats,
  calculateSetVolume,
  computeRemainingRestSeconds,
  extendRestTimestamp,
  findNextUncompletedSetForExercise,
  getRestDurationSeconds,
  getSetTotalReps,
  retargetRestTimestamp,
  stepDuration,
  stepWeight,
  type SessionStatsItem,
} from '../domain/workout';
import type { ExerciseTrackingInfo, TrackingType, WorkoutSet } from '../types/domain';

const TIMESTAMP = '2026-01-01T00:00:00.000Z';

function makeSet(overrides: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    id: 'set-1',
    sessionId: 'session-1',
    sessionExerciseId: 'session-exercise-1',
    exerciseId: 'exercise-1',
    setIndex: 1,
    setType: 'normal',
    targetReps: null,
    weightKg: null,
    reps: null,
    durationSeconds: null,
    assistWeightKg: null,
    repsLeft: null,
    repsRight: null,
    isCompleted: true,
    completedAt: TIMESTAMP,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    deletedAt: null,
    serverSeq: 0,
    ...overrides,
  };
}

function makeExercise(
  trackingType: TrackingType,
  isUnilateral = false
): ExerciseTrackingInfo {
  return { trackingType, isUnilateral };
}

function item(
  set: WorkoutSet,
  exercise: ExerciseTrackingInfo = makeExercise('weight_reps')
): SessionStatsItem {
  return { set, exercise };
}

describe('记录方式 weight_reps（负重 × 次数）', () => {
  it('容量 = 负重 × 次数，并计入正式组数', () => {
    const set = makeSet({ weightKg: 60, reps: 8 });
    expect(calculateSetVolume(set, makeExercise('weight_reps'))).toBe(480);

    const stats = calculateSessionStats([item(set)]);
    expect(stats.normalSetCount).toBe(1);
    expect(stats.totalVolumeKg).toBe(480);
    expect(stats.maxWeightByExercise).toEqual({ 'exercise-1': 60 });
  });

  it('未完成的训练组容量为 0，也不计入 PR', () => {
    const set = makeSet({ weightKg: 100, reps: 5, isCompleted: false });
    expect(calculateSetVolume(set, makeExercise('weight_reps'))).toBe(0);

    const stats = calculateSessionStats([item(set)]);
    expect(stats.normalSetCount).toBe(0);
    expect(stats.warmupSetCount).toBe(0);
    expect(stats.totalVolumeKg).toBe(0);
    expect(stats.maxWeightByExercise).toEqual({});
  });

  it('同动作多次训练取最大负重作为 PR', () => {
    const stats = calculateSessionStats([
      item(makeSet({ id: 'a', weightKg: 60, reps: 8 })),
      item(makeSet({ id: 'b', weightKg: 80, reps: 5 })),
      item(makeSet({ id: 'c', weightKg: 70, reps: 6 })),
    ]);
    expect(stats.maxWeightByExercise['exercise-1']).toBe(80);
    expect(stats.normalSetCount).toBe(3);
    expect(stats.totalVolumeKg).toBe(480 + 400 + 420);
  });

  it('软删除的训练组完全不计入统计', () => {
    const stats = calculateSessionStats([
      item(makeSet({ weightKg: 60, reps: 8, deletedAt: TIMESTAMP })),
    ]);
    expect(stats.normalSetCount).toBe(0);
    expect(stats.totalVolumeKg).toBe(0);
    expect(stats.maxWeightByExercise).toEqual({});
  });
});

describe('记录方式 duration（计时）', () => {
  it('计时组只记录时长，容量恒为 0，且不写入 PR', () => {
    const set = makeSet({
      durationSeconds: 90,
      weightKg: null,
      reps: null,
      isCompleted: true,
    });
    const exercise = makeExercise('duration');

    expect(calculateSetVolume(set, exercise)).toBe(0);

    const stats = calculateSessionStats([item(set, exercise)]);
    expect(stats.normalSetCount).toBe(1);
    expect(stats.warmupSetCount).toBe(0);
    expect(stats.totalVolumeKg).toBe(0);
    expect(stats.maxWeightByExercise).toEqual({});
  });

  it('计时组即使误带负重与次数也不产生容量', () => {
    const set = makeSet({ durationSeconds: 60, weightKg: 20, reps: 10 });
    expect(calculateSetVolume(set, makeExercise('duration'))).toBe(0);
  });
});

describe('记录方式 assist_reps（助力 × 次数）', () => {
  it('助力组容量恒为 0，助力重量不写入 PR', () => {
    const set = makeSet({ assistWeightKg: 30, reps: 6, weightKg: null });
    const exercise = makeExercise('assist_reps');

    expect(calculateSetVolume(set, exercise)).toBe(0);

    const stats = calculateSessionStats([item(set, exercise)]);
    expect(stats.normalSetCount).toBe(1);
    expect(stats.totalVolumeKg).toBe(0);
    expect(stats.maxWeightByExercise).toEqual({});
  });

  it('助力组不会因为 reps 被当作负重容量计算', () => {
    const set = makeSet({ assistWeightKg: 30, reps: 10, weightKg: 30 });
    expect(calculateSetVolume(set, makeExercise('assist_reps'))).toBe(0);
  });
});

describe('单侧动作次数与容量', () => {
  it('左右分别填 repsLeft / repsRight 时按两者之和入库计算', () => {
    const set = makeSet({ weightKg: 20, repsLeft: 8, repsRight: 10 });
    const exercise = makeExercise('weight_reps', true);

    expect(getSetTotalReps(set, true)).toBe(18);
    expect(calculateSetVolume(set, exercise)).toBe(20 * 18);

    const stats = calculateSessionStats([item(set, exercise)]);
    expect(stats.totalVolumeKg).toBe(360);
  });

  it('仅填 reps 时按双侧 2 × reps 计算总容量', () => {
    const set = makeSet({ weightKg: 20, reps: 10 });
    const exercise = makeExercise('weight_reps', true);

    expect(getSetTotalReps(set, true)).toBe(20);
    expect(calculateSetVolume(set, exercise)).toBe(400);
  });

  it('只填了一侧时另一侧按 0 计，缺失值不抛错', () => {
    const set = makeSet({ weightKg: 20, repsLeft: 9, repsRight: null });
    expect(getSetTotalReps(set, true)).toBe(9);
    expect(calculateSetVolume(set, makeExercise('weight_reps', true))).toBe(180);
  });

  it('双侧动作忽略 repsLeft / repsRight，只取 reps', () => {
    const set = makeSet({ weightKg: 20, reps: 10, repsLeft: 8, repsRight: 10 });
    expect(getSetTotalReps(set, false)).toBe(10);
    expect(calculateSetVolume(set, makeExercise('weight_reps', false))).toBe(200);
  });
});

describe('步进 clamp：负重 / 助力 ±2.5 / ±5，计时 ±15s / ±30s', () => {
  it('负重步进常量为 2.5 / 5 kg，计时步进常量为 15 / 30 s', () => {
    expect(WEIGHT_STEP_SMALL_KG).toBe(2.5);
    expect(WEIGHT_STEP_LARGE_KG).toBe(5);
    expect(DURATION_STEP_SMALL_SECONDS).toBe(15);
    expect(DURATION_STEP_LARGE_SECONDS).toBe(30);
  });

  it('一次点击生效 ±2.5 / ±5（负重与助力共用 stepWeight）', () => {
    expect(stepWeight(60, WEIGHT_STEP_SMALL_KG)).toBe(62.5);
    expect(stepWeight(60, WEIGHT_STEP_LARGE_KG)).toBe(65);
    expect(stepWeight(60, -WEIGHT_STEP_SMALL_KG)).toBe(57.5);
    expect(stepWeight(60, -WEIGHT_STEP_LARGE_KG)).toBe(55);
    // 助力重量同一步进函数
    expect(stepWeight(30, WEIGHT_STEP_SMALL_KG)).toBe(32.5);
    expect(stepWeight(30, -WEIGHT_STEP_LARGE_KG)).toBe(25);
  });

  it('负重 / 助力减到 0 以下被拦截为 0', () => {
    expect(stepWeight(2.5, -WEIGHT_STEP_LARGE_KG)).toBe(0);
    expect(stepWeight(1, -WEIGHT_STEP_SMALL_KG)).toBe(0);
    expect(stepWeight(0, -WEIGHT_STEP_LARGE_KG)).toBe(0);
    expect(stepWeight(-10, -WEIGHT_STEP_SMALL_KG)).toBe(0);
  });

  it('负重步进保留一位小数，不出现浮点噪音', () => {
    expect(stepWeight(97.5, WEIGHT_STEP_SMALL_KG)).toBe(100);
    expect(stepWeight(0.1 + 0.2, WEIGHT_STEP_SMALL_KG)).toBe(2.8);
  });

  it('一次点击生效 ±15s / ±30s 计时步进', () => {
    expect(stepDuration(60, DURATION_STEP_SMALL_SECONDS)).toBe(75);
    expect(stepDuration(60, DURATION_STEP_LARGE_SECONDS)).toBe(90);
    expect(stepDuration(60, -DURATION_STEP_SMALL_SECONDS)).toBe(45);
    expect(stepDuration(60, -DURATION_STEP_LARGE_SECONDS)).toBe(30);
  });

  it('计时减到 0 以下被拦截为 0', () => {
    expect(stepDuration(10, -DURATION_STEP_LARGE_SECONDS)).toBe(0);
    expect(stepDuration(15, -DURATION_STEP_LARGE_SECONDS)).toBe(0);
    expect(stepDuration(0, -DURATION_STEP_SMALL_SECONDS)).toBe(0);
    expect(stepDuration(-5, -DURATION_STEP_SMALL_SECONDS)).toBe(0);
  });
});

describe('热身组隔离（warmup）', () => {
  const warmup = makeSet({ id: 'warmup-1', setType: 'warmup', weightKg: 100, reps: 10 });
  const normal = makeSet({ id: 'normal-1', setType: 'normal', weightKg: 60, reps: 8 });

  it('热身组不计入正式组数', () => {
    const stats = calculateSessionStats([item(warmup), item(normal)]);
    expect(stats.normalSetCount).toBe(1);
    expect(stats.warmupSetCount).toBe(1);
  });

  it('热身组不计入总容量', () => {
    const stats = calculateSessionStats([item(warmup), item(normal)]);
    expect(stats.totalVolumeKg).toBe(60 * 8);
    expect(calculateSetVolume(warmup, makeExercise('weight_reps'))).toBe(0);
  });

  it('热身组不计入 PR（maxWeightByExercise）', () => {
    const stats = calculateSessionStats([item(warmup), item(normal)]);
    expect(stats.maxWeightByExercise).toEqual({ 'exercise-1': 60 });
  });

  it('热身组不触发长组间倒计时，固定 60s 而非 120s', () => {
    expect(WARMUP_REST_SECONDS).toBe(60);
    expect(DEFAULT_REST_SECONDS).toBe(120);
    expect(getRestDurationSeconds('warmup')).toBe(60);
    // 即使动作 / 训练周类型配置了更长的休息，热身组仍为 60s
    expect(
      getRestDurationSeconds('warmup', { exerciseDefaultRest: 180, weekTypeDefaultRest: 240 })
    ).toBe(60);
    expect(
      getRestDurationSeconds('normal', { exerciseDefaultRest: 180, weekTypeDefaultRest: 240 })
    ).toBe(180);
  });

  it('只有热身组时统计为零容量零 PR，但热身组数保留', () => {
    const stats = calculateSessionStats([item(warmup)]);
    expect(stats).toEqual({
      normalSetCount: 0,
      warmupSetCount: 1,
      totalVolumeKg: 0,
      maxWeightByExercise: {},
    });
  });
});

describe('组间倒计时：restEndTimestamp 恢复与 +30s 无硬上限', () => {
  it('按结束时间戳重算剩余秒数，不依赖累计计时', () => {
    const now = 1_700_000_000_000;
    expect(computeRemainingRestSeconds(now + 90_000, now)).toBe(90);
    expect(computeRemainingRestSeconds(now + 500, now)).toBe(1);
    expect(computeRemainingRestSeconds(now, now)).toBe(0);
  });

  it('已过期或缺失时间戳的剩余时间归零', () => {
    const now = 1_700_000_000_000;
    expect(computeRemainingRestSeconds(now - 1, now)).toBe(0);
    expect(computeRemainingRestSeconds(now - 600_000, now)).toBe(0);
    expect(computeRemainingRestSeconds(null, now)).toBe(0);
    expect(computeRemainingRestSeconds(undefined, now)).toBe(0);
  });

  it('+30s 在原有结束时间上追加，不设硬上限', () => {
    const now = 1_700_000_000_000;
    expect(REST_EXTEND_SECONDS).toBe(30);
    expect(extendRestTimestamp(now + 60_000, undefined, now)).toBe(now + 90_000);

    let end = now + 60_000;
    for (let i = 0; i < 10; i += 1) {
      end = extendRestTimestamp(end, undefined, now);
    }
    // 追加 10 次 = +300s，没有上限截断
    expect(end).toBe(now + 360_000);
    expect(computeRemainingRestSeconds(end, now)).toBe(360);
  });

  it('原结束时间已过期时从 now 起算，避免负剩余吞掉增量', () => {
    const now = 1_700_000_000_000;
    expect(extendRestTimestamp(now - 10_000, undefined, now)).toBe(now + 30_000);
    expect(extendRestTimestamp(null, undefined, now)).toBe(now + 30_000);
    expect(extendRestTimestamp(undefined, 45, now)).toBe(now + 45_000);
  });

  it('adjustRestTimestamp 在现有结束时间戳上正向叠加 / 负向扣减，不重置已流逝时间', () => {
    const now = 1_700_000_000_000;
    // 已流逝 15s：原结束时间为 now + 45s，+30s 应变成 now + 75s
    expect(adjustRestTimestamp(now + 45_000, 30, now)).toBe(now + 75_000);
    // 已流逝 15s：原结束时间为 now + 45s，-30s 应变成 now + 15s
    expect(adjustRestTimestamp(now + 45_000, -30, now)).toBe(now + 15_000);
    // 连续加减按现有时间戳累计
    expect(adjustRestTimestamp(now + 15_000, -10, now)).toBe(now + 5_000);
    // 缺失或已过期时以 now 为基准
    expect(adjustRestTimestamp(null, 30, now)).toBe(now + 30_000);
    expect(adjustRestTimestamp(now - 5_000, 30, now)).toBe(now + 30_000);
  });

  it('adjustRestTimestamp 扣减到 <= now 返回 null 表示倒计时立即结束', () => {
    const now = 1_700_000_000_000;
    expect(adjustRestTimestamp(now + 20_000, -30, now)).toBeNull();
    expect(adjustRestTimestamp(now + 10_000, -10, now)).toBeNull();
    expect(adjustRestTimestamp(now - 1_000, -10, now)).toBeNull();
    expect(adjustRestTimestamp(null, -30, now)).toBeNull();
  });
});

describe('大屏倒计时预设按本轮已休息时间连续计算（retargetRestTimestamp）', () => {
  const now = 1_700_000_000_000;

  it('1 分钟倒计时已休息 30s 后点 5 分钟：目标结束时间按开始时刻计算，剩余 270s（4:30）', () => {
    const restStart = now - 30_000;
    const targetEnd = retargetRestTimestamp(restStart, 300, now);
    expect(targetEnd).toBe(restStart + 300_000);
    expect(targetEnd).toBe(now + 270_000);
    expect(computeRemainingRestSeconds(targetEnd, now)).toBe(270);
  });

  it('已休息 90s 后点 1 分钟：目标结束时间已过，返回 null 立即结束倒计时', () => {
    expect(retargetRestTimestamp(now - 90_000, 60, now)).toBeNull();
  });

  it('新目标恰好等于已休息时间时返回 null（<= now 立即结束）', () => {
    expect(retargetRestTimestamp(now - 60_000, 60, now)).toBeNull();
    expect(retargetRestTimestamp(now - 120_000, 60, now)).toBeNull();
  });

  it('未在倒计时（restStartTimestamp 为 null）时按 now + 新时长起算', () => {
    expect(retargetRestTimestamp(null, 120, now)).toBe(now + 120_000);
    expect(retargetRestTimestamp(null, 300, now)).toBe(now + 300_000);
  });
});

describe('大屏下一组严格限定在当前刚练动作（findNextUncompletedSetForExercise）', () => {
  const pullup = {
    id: 'se-pullup',
    sets: [
      makeSet({
        id: 'pullup-1',
        sessionExerciseId: 'se-pullup',
        exerciseId: 'ex-pullup',
        setIndex: 1,
        isCompleted: false,
      }),
      makeSet({
        id: 'pullup-2',
        sessionExerciseId: 'se-pullup',
        exerciseId: 'ex-pullup',
        setIndex: 2,
        isCompleted: false,
      }),
    ],
  };
  const rowSet1Completed = makeSet({
    id: 'row-1',
    sessionExerciseId: 'se-row',
    exerciseId: 'ex-row',
    setIndex: 1,
    isCompleted: true,
  });
  const rowSet2Uncompleted = makeSet({
    id: 'row-2',
    sessionExerciseId: 'se-row',
    exerciseId: 'ex-row',
    setIndex: 2,
    isCompleted: false,
  });
  const rowSet3Uncompleted = makeSet({
    id: 'row-3',
    sessionExerciseId: 'se-row',
    exerciseId: 'ex-row',
    setIndex: 3,
    isCompleted: false,
  });

  it('动作 1「引体向上」未做、刚完成动作 2「潘德雷划船」第 1 组 → 返回潘德雷划船第 2 组', () => {
    const row = {
      id: 'se-row',
      sets: [rowSet1Completed, rowSet2Uncompleted, rowSet3Uncompleted],
    };
    const next = findNextUncompletedSetForExercise(
      [pullup, row],
      'se-row'
    );
    expect(next?.id).toBe('row-2');
    expect(next?.sessionExerciseId).toBe('se-row');
  });

  it('「潘德雷划船」全部组完成后返回 null，绝不返回「引体向上」', () => {
    const row = {
      id: 'se-row',
      sets: [
        rowSet1Completed,
        { ...rowSet2Uncompleted, isCompleted: true },
        { ...rowSet3Uncompleted, isCompleted: true },
      ],
    };
    const next = findNextUncompletedSetForExercise(
      [pullup, row],
      'se-row'
    );
    expect(next).toBeNull();
  });

  it('restSessionExerciseId 为空、对应动作不存在或已被略过时返回 null', () => {
    const row = {
      id: 'se-row',
      sets: [rowSet1Completed, rowSet2Uncompleted],
    };
    expect(findNextUncompletedSetForExercise([pullup, row], null)).toBeNull();
    expect(findNextUncompletedSetForExercise([pullup, row], undefined)).toBeNull();
    expect(findNextUncompletedSetForExercise([pullup, row], '')).toBeNull();
    expect(
      findNextUncompletedSetForExercise([pullup, row], 'se-missing')
    ).toBeNull();
    expect(
      findNextUncompletedSetForExercise([pullup, row], 'se-row', ['se-row'])
    ).toBeNull();
    expect(
      findNextUncompletedSetForExercise(
        [pullup, row],
        'se-row',
        new Set(['se-row'])
      )
    ).toBeNull();
  });

  it('忽略已软删除组并按 setIndex 排序取第一条未完成组', () => {
    const row = {
      id: 'se-row',
      sets: [
        { ...rowSet3Uncompleted, setIndex: 3 },
        {
          ...rowSet2Uncompleted,
          id: 'row-deleted',
          setIndex: 2,
          deletedAt: TIMESTAMP,
        },
        { ...rowSet1Completed, setIndex: 1 },
        { ...rowSet2Uncompleted, setIndex: 2 },
      ],
    };
    const next = findNextUncompletedSetForExercise([pullup, row], 'se-row');
    expect(next?.id).toBe('row-2');
    expect(next?.setIndex).toBe(2);
  });
});
