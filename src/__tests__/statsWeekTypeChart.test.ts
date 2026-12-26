import {
  ALL_WEEK_TYPES_KEY,
  buildExerciseWeekTypeChartData,
  getWeekTypeChartColor,
  normalizeSelectedWeekTypeKey,
  normalizeWeekTypeKey,
  resolveSelectedWeekTypeKey,
  shouldShowWeekTypeFilter,
  WEEK_TYPE_CUSTOM_PALETTE,
  type ExerciseHistoryRow,
} from '../domain/stats';
import {
  getExerciseHistoryRows,
  type ExerciseHistorySqlRow,
} from '../db/repositories/statsRepo';
import { WEEK_TYPE_IDS } from '../db/schema';
import {
  createSeededTestDb,
  SEED_EXERCISE_IDS,
  testUuid,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

function makeHistoryRow(
  overrides: Partial<ExerciseHistoryRow> = {}
): ExerciseHistoryRow {
  const weekTypeName = overrides.weekTypeName ?? '力量周';
  return {
    id: overrides.id ?? testUuid(),
    sessionId: overrides.sessionId ?? 'sess-1',
    sessionExerciseId: overrides.sessionExerciseId ?? 'se-1',
    exerciseId: overrides.exerciseId ?? SEED_EXERCISE_IDS.benchPress,
    localDate: overrides.localDate ?? '2026-12-10',
    weekTypeId:
      overrides.weekTypeId !== undefined
        ? overrides.weekTypeId
        : WEEK_TYPE_IDS.strength,
    weekTypeCode:
      overrides.weekTypeCode !== undefined
        ? overrides.weekTypeCode
        : 'strength',
    weekTypeName,
    sessionTitle: overrides.sessionTitle ?? '胸肩日',
    sessionStartedAt: overrides.sessionStartedAt ?? '2026-12-10T10:00:00.000Z',
    sessionEndedAt: overrides.sessionEndedAt ?? '2026-12-10T11:00:00.000Z',
    setIndex: overrides.setIndex ?? 1,
    setType: overrides.setType ?? 'normal',
    targetReps: overrides.targetReps ?? 8,
    weightKg: overrides.weightKg ?? 80,
    reps: overrides.reps ?? 8,
    repsLeft: overrides.repsLeft ?? null,
    repsRight: overrides.repsRight ?? null,
    durationSeconds: overrides.durationSeconds ?? null,
    assistWeightKg: overrides.assistWeightKg ?? null,
    isCompleted: overrides.isCompleted ?? true,
    isWarmup: overrides.isWarmup ?? (overrides.setType === 'warmup'),
    completedAt: overrides.completedAt ?? '2026-12-10T10:05:00.000Z',
    createdAt: overrides.createdAt ?? '2026-12-10T10:05:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-10T10:05:00.000Z',
    deletedAt: overrides.deletedAt ?? null,
    serverSeq: overrides.serverSeq ?? 0,
  };
}

function strengthRow(overrides: Partial<ExerciseHistoryRow> = {}): ExerciseHistoryRow {
  return makeHistoryRow({
    weekTypeId: WEEK_TYPE_IDS.strength,
    weekTypeCode: 'strength',
    weekTypeName: '力量周',
    ...overrides,
  });
}

function enduranceRow(overrides: Partial<ExerciseHistoryRow> = {}): ExerciseHistoryRow {
  return makeHistoryRow({
    weekTypeId: WEEK_TYPE_IDS.endurance,
    weekTypeCode: 'endurance',
    weekTypeName: '耐力周',
    weightKg: 40,
    reps: 15,
    targetReps: 15,
    ...overrides,
  });
}

function deloadRow(overrides: Partial<ExerciseHistoryRow> = {}): ExerciseHistoryRow {
  return makeHistoryRow({
    weekTypeId: WEEK_TYPE_IDS.deload,
    weekTypeCode: 'deload',
    weekTypeName: '减载周',
    weightKg: 60,
    reps: 8,
    ...overrides,
  });
}

function plainRow(overrides: Partial<ExerciseHistoryRow> = {}): ExerciseHistoryRow {
  return makeHistoryRow({
    weekTypeId: WEEK_TYPE_IDS.plain,
    weekTypeCode: 'plain',
    weekTypeName: '不分周',
    ...overrides,
  });
}

describe('训练周类型图表配色（getWeekTypeChartColor / normalizeWeekTypeKey）', () => {
  test('内置周类型与空 / null 使用固定高对比色：力量蓝、耐力绿、减载橙、不分周灰', () => {
    expect(getWeekTypeChartColor('strength')).toBe('#2563EB');
    expect(getWeekTypeChartColor('endurance')).toBe('#10B981');
    expect(getWeekTypeChartColor('deload')).toBe('#F59E0B');
    expect(getWeekTypeChartColor('plain')).toBe('#64748B');
    expect(getWeekTypeChartColor(null)).toBe('#64748B');
    expect(getWeekTypeChartColor(undefined)).toBe('#64748B');
    expect(getWeekTypeChartColor('')).toBe('#64748B');
    expect(getWeekTypeChartColor('   ')).toBe('#64748B');
  });

  test('自定义周类型：传 bindings 时按绑定顺序分配调色板，未传时按稳定哈希确定性取色', () => {
    const bindings = new Map<string, string>([
      ['custom-a', WEEK_TYPE_CUSTOM_PALETTE[0]],
      ['custom-b', WEEK_TYPE_CUSTOM_PALETTE[1]],
    ]);
    expect(getWeekTypeChartColor('custom-a', bindings)).toBe('#8B5CF6');
    expect(getWeekTypeChartColor('custom-b', bindings)).toBe('#EC4899');
    // 内置键不被自定义绑定覆盖
    expect(getWeekTypeChartColor('strength', new Map([['strength', '#000000']]))).toBe(
      '#2563EB'
    );

    // 稳定：多次调用 / 不同调用顺序结果一致，且落在调色板内
    const first = getWeekTypeChartColor('custom-x');
    const second = getWeekTypeChartColor('custom-x');
    expect(first).toBe(second);
    expect(WEEK_TYPE_CUSTOM_PALETTE).toContain(first);
    expect(getWeekTypeChartColor('custom-y')).not.toBe('#2563EB');
  });

  test('normalizeWeekTypeKey：编码优先，空 / null 回落 plain', () => {
    expect(normalizeWeekTypeKey('strength')).toBe('strength');
    expect(normalizeWeekTypeKey(' custom ')).toBe('custom');
    expect(normalizeWeekTypeKey(null)).toBe('plain');
    expect(normalizeWeekTypeKey(undefined)).toBe('plain');
    expect(normalizeWeekTypeKey('')).toBe('plain');
  });

  test('normalizeSelectedWeekTypeKey：all / 空 / null 归一为 null（全部）', () => {
    expect(normalizeSelectedWeekTypeKey(ALL_WEEK_TYPES_KEY)).toBeNull();
    expect(normalizeSelectedWeekTypeKey(null)).toBeNull();
    expect(normalizeSelectedWeekTypeKey(undefined)).toBeNull();
    expect(normalizeSelectedWeekTypeKey('  ')).toBeNull();
    expect(normalizeSelectedWeekTypeKey('strength')).toBe('strength');
  });
});

describe('buildExerciseWeekTypeChartData：按训练周类型拆分系列', () => {
  test('力量周 80kg 与耐力周 40kg 拆成两条独立系列，绝不跨周类型连线', () => {
    const rows: ExerciseHistoryRow[] = [
      strengthRow({ id: 's1', sessionId: 'sess-s', localDate: '2026-12-01', weightKg: 80 }),
      enduranceRow({ id: 'e1', sessionId: 'sess-e', localDate: '2026-12-08', weightKg: 40 }),
      strengthRow({ id: 's2', sessionId: 'sess-s2', localDate: '2026-12-15', weightKg: 85 }),
      enduranceRow({ id: 'e2', sessionId: 'sess-e2', localDate: '2026-12-22', weightKg: 45 }),
    ];

    const data = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all');

    expect(data.xLabels).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
    ]);
    expect(data.weekTypes.map((item) => item.key)).toEqual(['strength', 'endurance']);
    expect(data.weekTypes.map((item) => item.name)).toEqual(['力量周', '耐力周']);
    expect(data.weekTypes.map((item) => item.color)).toEqual(['#2563EB', '#10B981']);
    expect(data.weekTypes.map((item) => item.count)).toEqual([2, 2]);

    expect(data.series).toHaveLength(2);
    const strengthSeries = data.series.find((item) => item.key === 'strength');
    const enduranceSeries = data.series.find((item) => item.key === 'endurance');
    expect(strengthSeries?.name).toBe('力量周');
    expect(strengthSeries?.color).toBe('#2563EB');
    expect(enduranceSeries?.name).toBe('耐力周');
    expect(enduranceSeries?.color).toBe('#10B981');

    // 力量周系列只含 80 / 85，耐力周系列只含 40 / 45：绝不混入另一周类型的点
    expect(strengthSeries?.points.map((point) => point.value)).toEqual([80, 85]);
    expect(strengthSeries?.points.map((point) => point.xIndex)).toEqual([0, 2]);
    expect(strengthSeries?.points.map((point) => point.date)).toEqual([
      '2026-12-01',
      '2026-12-15',
    ]);
    expect(enduranceSeries?.points.map((point) => point.value)).toEqual([40, 45]);
    expect(enduranceSeries?.points.map((point) => point.xIndex)).toEqual([1, 3]);
    expect(enduranceSeries?.points.map((point) => point.date)).toEqual([
      '2026-12-08',
      '2026-12-22',
    ]);

    // 每个点都带所属周类型名称，供点击选中提示使用
    for (const point of strengthSeries?.points ?? []) {
      expect(point.weekTypeName).toBe('力量周');
      expect(point.label).toBe(point.date);
    }

    // 不跨周类型连线：两条系列的点在 xIndex 上完全互斥
    const strengthX = (strengthSeries?.points ?? []).map((point) => point.xIndex);
    const enduranceX = (enduranceSeries?.points ?? []).map((point) => point.xIndex);
    expect(strengthX.some((x) => enduranceX.includes(x))).toBe(false);
  });

  test('单点周类型安全渲染数据：只含 1 个点、无 NaN，系列仍独立存在', () => {
    const rows: ExerciseHistoryRow[] = [
      strengthRow({ id: 's1', localDate: '2026-12-01', weightKg: 80 }),
      strengthRow({ id: 's2', localDate: '2026-12-15', weightKg: 85 }),
      deloadRow({ id: 'd1', localDate: '2026-12-10', weightKg: 60 }),
    ];

    const data = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all');
    expect(data.weekTypes.map((item) => item.key)).toEqual(['strength', 'deload']);
    const deloadSeries = data.series.find((item) => item.key === 'deload');
    expect(deloadSeries?.color).toBe('#F59E0B');
    expect(deloadSeries?.points).toHaveLength(1);
    const onlyPoint = deloadSeries?.points[0];
    expect(onlyPoint).toMatchObject({
      xIndex: 1,
      date: '2026-12-10',
      value: 60,
      weekTypeName: '减载周',
    });
    expect(Number.isFinite(onlyPoint?.value)).toBe(true);
    expect(Number.isFinite(onlyPoint?.xIndex)).toBe(true);
    expect(onlyPoint?.xIndex).toBeGreaterThanOrEqual(0);
    expect(onlyPoint?.xIndex).toBeLessThan(data.xLabels.length);

    // 单点周类型不产生 NaN 坐标（LineChart 对单点系列跳过折线、仅画圆点）
    const values = data.series.flatMap((series) => series.points.map((point) => point.value));
    expect(values.every((value) => Number.isFinite(value))).toBe(true);
  });

  test('同日两场不同周类型：拆为同一 xIndex 下的两点，分别归入各自系列', () => {
    const rows: ExerciseHistoryRow[] = [
      makeHistoryRow({
        id: 'm1',
        sessionId: 'sess-strength',
        localDate: '2026-12-10',
        sessionStartedAt: '2026-12-10T09:00:00.000Z',
        weekTypeId: WEEK_TYPE_IDS.strength,
        weekTypeCode: 'strength',
        weekTypeName: '力量周',
        weightKg: 80,
        reps: 8,
      }),
      makeHistoryRow({
        id: 'm2',
        sessionId: 'sess-endurance',
        localDate: '2026-12-10',
        sessionStartedAt: '2026-12-10T18:00:00.000Z',
        weekTypeId: WEEK_TYPE_IDS.endurance,
        weekTypeCode: 'endurance',
        weekTypeName: '耐力周',
        weightKg: 40,
        reps: 15,
      }),
    ];

    const data = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all');
    // 横轴按日期升序去重：同日合并为一个日期标签
    expect(data.xLabels).toEqual(['2026-12-10']);
    expect(data.series).toHaveLength(2);

    const strengthPoint = data.series.find((s) => s.key === 'strength')?.points[0];
    const endurancePoint = data.series.find((s) => s.key === 'endurance')?.points[0];
    expect(strengthPoint).toMatchObject({
      xIndex: 0,
      date: '2026-12-10',
      value: 80,
      weekTypeName: '力量周',
      totalWorkingSets: 1,
    });
    expect(endurancePoint).toMatchObject({
      xIndex: 0,
      date: '2026-12-10',
      value: 40,
      weekTypeName: '耐力周',
      totalWorkingSets: 1,
    });
    // 两点共享同一个 xIndex，但不合并成一个点
    expect(strengthPoint?.xIndex).toBe(endurancePoint?.xIndex);
    expect(strengthPoint).not.toBe(endurancePoint);
  });

  test('同日多场同周类型合并为一个点（组数与次数累加），不同周类型仍分属不同系列', () => {
    const rows: ExerciseHistoryRow[] = [
      strengthRow({ id: 'a1', sessionId: 'sa', localDate: '2026-12-10', weightKg: 80, reps: 8 }),
      strengthRow({
        id: 'a2',
        sessionId: 'sa',
        localDate: '2026-12-10',
        weightKg: 90,
        reps: 5,
        setIndex: 2,
      }),
      enduranceRow({ id: 'b1', sessionId: 'sb', localDate: '2026-12-10', weightKg: 40, reps: 15 }),
    ];

    const data = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all');
    const strengthSeries = data.series.find((s) => s.key === 'strength');
    expect(strengthSeries?.points).toHaveLength(1);
    expect(strengthSeries?.points[0]).toMatchObject({
      xIndex: 0,
      value: 90,
      totalWorkingSets: 2,
      totalReps: 13,
    });
    const enduranceSeries = data.series.find((s) => s.key === 'endurance');
    expect(enduranceSeries?.points[0]).toMatchObject({ value: 40, totalWorkingSets: 1 });
  });

  test('按单周类型筛选：只保留该周类型系列与元数据', () => {
    const rows: ExerciseHistoryRow[] = [
      strengthRow({ id: 's1', localDate: '2026-12-01', weightKg: 80 }),
      enduranceRow({ id: 'e1', localDate: '2026-12-08', weightKg: 40 }),
      strengthRow({ id: 's2', localDate: '2026-12-15', weightKg: 85 }),
    ];

    const data = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all', {
      selectedWeekTypeKey: 'endurance',
    });

    expect(data.weekTypes).toHaveLength(1);
    expect(data.weekTypes[0]).toMatchObject({
      key: 'endurance',
      name: '耐力周',
      color: '#10B981',
      count: 1,
    });
    expect(data.series).toHaveLength(1);
    expect(data.series[0].key).toBe('endurance');
    expect(data.series[0].points.map((point) => point.value)).toEqual([40]);
    // 共享横轴仍保留完整日期序列，xIndex 保持稳定
    expect(data.xLabels).toEqual(['2026-12-01', '2026-12-08', '2026-12-15']);
    expect(data.series[0].points[0].xIndex).toBe(1);
  });

  test('全部显示（selectedWeekTypeKey = all / 未传）返回所有系列', () => {
    const rows: ExerciseHistoryRow[] = [
      strengthRow({ id: 's1', localDate: '2026-12-01', weightKg: 80 }),
      enduranceRow({ id: 'e1', localDate: '2026-12-08', weightKg: 40 }),
    ];

    const implicit = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all');
    const explicit = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all', {
      selectedWeekTypeKey: ALL_WEEK_TYPES_KEY,
    });
    expect(implicit.series.map((s) => s.key)).toEqual(['strength', 'endurance']);
    expect(explicit.series.map((s) => s.key)).toEqual(['strength', 'endurance']);
    expect(explicit.weekTypes).toHaveLength(2);
  });

  test('仅单一周类型（或未开启周期模式的 plain）退化为单一系列且隐藏筛选', () => {
    const singleTypeRows: ExerciseHistoryRow[] = [
      strengthRow({ id: 's1', localDate: '2026-12-01', weightKg: 80 }),
      strengthRow({ id: 's2', localDate: '2026-12-08', weightKg: 82 }),
      strengthRow({ id: 's3', localDate: '2026-12-15', weightKg: 85 }),
    ];
    const singleData = buildExerciseWeekTypeChartData(singleTypeRows, 'weight_reps', false, 'all');
    expect(singleData.series).toHaveLength(1);
    expect(singleData.series[0].key).toBe('strength');
    expect(singleData.weekTypes).toHaveLength(1);
    expect(shouldShowWeekTypeFilter(singleData.weekTypes)).toBe(false);

    // 未开启周期模式：weekTypeId / weekTypeCode 为 null、名称为「不分周」
    const plainRows: ExerciseHistoryRow[] = [
      makeHistoryRow({
        id: 'p1',
        localDate: '2026-12-01',
        weekTypeId: null,
        weekTypeCode: null,
        weekTypeName: '不分周',
        weightKg: 70,
      }),
      makeHistoryRow({
        id: 'p2',
        localDate: '2026-12-08',
        weekTypeId: null,
        weekTypeCode: null,
        weekTypeName: '不分周',
        weightKg: 72,
      }),
    ];
    const plainData = buildExerciseWeekTypeChartData(plainRows, 'weight_reps', false, 'all');
    expect(plainData.series).toHaveLength(1);
    expect(plainData.series[0].key).toBe('plain');
    expect(plainData.series[0].color).toBe('#64748B');
    expect(plainData.weekTypes[0]).toMatchObject({
      key: 'plain',
      id: null,
      code: null,
      name: '不分周',
      color: '#64748B',
    });
    expect(shouldShowWeekTypeFilter(plainData.weekTypes)).toBe(false);

    // 多个周类型时才展示筛选行
    const multiData = buildExerciseWeekTypeChartData(
      [
        strengthRow({ id: 's1', localDate: '2026-12-01', weightKg: 80 }),
        plainRow({ id: 'p1', localDate: '2026-12-08', weightKg: 70 }),
      ],
      'weight_reps',
      false,
      'all'
    );
    expect(shouldShowWeekTypeFilter(multiData.weekTypes)).toBe(true);
    expect(multiData.weekTypes).toHaveLength(2);
  });

  test('切换时间范围后选中的周类型不存在时回退到「全部」', () => {
    const rows: ExerciseHistoryRow[] = [
      enduranceRow({ id: 'e0', localDate: '2026-07-01', weightKg: 38 }),
      strengthRow({ id: 's1', localDate: '2026-11-01', weightKg: 80 }),
      strengthRow({ id: 's2', localDate: '2026-12-10', weightKg: 85 }),
    ];

    // 全部范围：耐力周与力量周都在
    const allData = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all', {
      selectedWeekTypeKey: 'endurance',
    });
    expect(allData.weekTypes.map((w) => w.key)).toEqual(['endurance']);

    // 近 3 月只有力量周：选中的 endurance 不存在 → 回退到 all
    const threeMonth = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, '3m');
    expect(threeMonth.weekTypes.map((w) => w.key)).toEqual(['strength']);
    expect(resolveSelectedWeekTypeKey('endurance', threeMonth.weekTypes)).toBe(
      ALL_WEEK_TYPES_KEY
    );
    expect(resolveSelectedWeekTypeKey('strength', threeMonth.weekTypes)).toBe('strength');
    expect(resolveSelectedWeekTypeKey(ALL_WEEK_TYPES_KEY, threeMonth.weekTypes)).toBe(
      ALL_WEEK_TYPES_KEY
    );
    expect(resolveSelectedWeekTypeKey(null, threeMonth.weekTypes)).toBe(ALL_WEEK_TYPES_KEY);

    // 按选中键筛选时找不到该周类型 → 空系列，不崩溃
    const empty = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, '3m', {
      selectedWeekTypeKey: 'endurance',
    });
    expect(empty.series).toEqual([]);
    expect(empty.weekTypes).toEqual([]);
    expect(empty.xLabels).toEqual(['2026-11-01', '2026-12-10']);
  });

  test('指标口径切换：volume / reps / 计时 / 助力均按周类型输出对应值', () => {
    const rows: ExerciseHistoryRow[] = [
      strengthRow({ id: 's1', localDate: '2026-12-01', weightKg: 80, reps: 8 }),
      enduranceRow({ id: 'e1', localDate: '2026-12-08', weightKg: 40, reps: 15 }),
    ];

    const volume = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all', {
      metric: 'volume',
    });
    expect(volume.series.find((s) => s.key === 'strength')?.points[0].value).toBe(640);
    expect(volume.series.find((s) => s.key === 'endurance')?.points[0].value).toBe(600);

    const reps = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all', {
      metric: 'reps',
    });
    expect(reps.series.find((s) => s.key === 'strength')?.points[0].value).toBe(8);
    expect(reps.series.find((s) => s.key === 'endurance')?.points[0].value).toBe(15);

    // 度量不可用的周类型不产生点，也不出现在 weekTypes / series 中
    const noWeightRows: ExerciseHistoryRow[] = [
      strengthRow({ id: 's1', localDate: '2026-12-01', weightKg: null, reps: null, durationSeconds: 60 }),
    ];
    const duration = buildExerciseWeekTypeChartData(
      noWeightRows,
      'duration',
      false,
      'all',
      { metric: 'longestDuration' }
    );
    expect(duration.series[0].points[0].value).toBe(60);
  });

  test('热身组、未完成组与软删除组不参与周类型拆分', () => {
    const rows: ExerciseHistoryRow[] = [
      strengthRow({ id: 'w1', localDate: '2026-12-01', setType: 'warmup', isWarmup: true, weekTypeName: '力量周' }),
      enduranceRow({ id: 'u1', localDate: '2026-12-02', isCompleted: false }),
      deloadRow({ id: 'd1', localDate: '2026-12-03', deletedAt: '2026-12-03T12:00:00.000Z' }),
      strengthRow({ id: 's1', localDate: '2026-12-04', weightKg: 80 }),
    ];

    const data = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all');
    expect(data.weekTypes.map((w) => w.key)).toEqual(['strength']);
    expect(data.series).toHaveLength(1);
    expect(data.series[0].points.map((p) => p.date)).toEqual(['2026-12-04']);
  });

  test('自定义周类型按出现顺序分配调色板颜色且同一图表内互不重复', () => {
    const rows: ExerciseHistoryRow[] = [
      makeHistoryRow({
        id: 'c1',
        localDate: '2026-12-01',
        weekTypeId: 'custom-1',
        weekTypeCode: 'hypertrophy',
        weekTypeName: '增肌周',
        weightKg: 70,
      }),
      makeHistoryRow({
        id: 'c2',
        localDate: '2026-12-08',
        weekTypeId: 'custom-2',
        weekTypeCode: 'peak',
        weekTypeName: '峰值周',
        weightKg: 95,
      }),
      strengthRow({ id: 's1', localDate: '2026-12-15', weightKg: 80 }),
    ];

    const data = buildExerciseWeekTypeChartData(rows, 'weight_reps', false, 'all');
    const colors = Object.fromEntries(data.weekTypes.map((w) => [w.key, w.color]));
    expect(colors.hypertrophy).toBe(WEEK_TYPE_CUSTOM_PALETTE[0]);
    expect(colors.peak).toBe(WEEK_TYPE_CUSTOM_PALETTE[1]);
    expect(colors.strength).toBe('#2563EB');
    expect(new Set(Object.values(colors)).size).toBe(3);
  });
});

describe('statsRepo.getExerciseHistoryRows：训练周类型 id / 编码补齐', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(async () => {
    await db.closeAsync();
  });

  test('返回 weekTypeId 与 weekTypeCode（strength / endurance），weekTypeName 保持兼容', async () => {
    const now = '2026-12-15T10:00:00.000Z';
    const strengthSession = testUuid();
    const enduranceSession = testUuid();

    await db.runAsync(
      `INSERT INTO workout_sessions
         (id, title, week_type_id, local_date, started_at, ended_at, status, created_at, updated_at)
       VALUES
         (?, '力量日', ?, '2026-12-15', ?, ?, 'done', ?, ?),
         (?, '耐力日', ?, '2026-12-16', ?, ?, 'done', ?, ?)`,
      strengthSession, WEEK_TYPE_IDS.strength, now, now, now, now,
      enduranceSession, WEEK_TYPE_IDS.endurance, now, now, now, now
    );
    await db.runAsync(
      `INSERT INTO workout_sets
         (id, session_id, exercise_id, set_index, set_type, weight_kg, reps, is_completed, created_at, updated_at)
       VALUES
         (?, ?, ?, 1, 'normal', 80, 8, 1, ?, ?),
         (?, ?, ?, 1, 'normal', 40, 15, 1, ?, ?)`,
      testUuid(), strengthSession, SEED_EXERCISE_IDS.benchPress, now, now,
      testUuid(), enduranceSession, SEED_EXERCISE_IDS.benchPress, now, now
    );

    const history = await getExerciseHistoryRows(db, SEED_EXERCISE_IDS.benchPress);
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      localDate: '2026-12-15',
      weekTypeId: WEEK_TYPE_IDS.strength,
      weekTypeCode: 'strength',
      weekTypeName: '力量周',
      weightKg: 80,
    });
    expect(history[1]).toMatchObject({
      localDate: '2026-12-16',
      weekTypeId: WEEK_TYPE_IDS.endurance,
      weekTypeCode: 'endurance',
      weekTypeName: '耐力周',
      weightKg: 40,
    });

    // 端到端：仓库行直接喂给分色趋势图数据，得到两条独立系列
    const data = buildExerciseWeekTypeChartData(history, 'weight_reps', false, 'all');
    expect(data.series.map((s) => s.key)).toEqual(['strength', 'endurance']);
    expect(data.series[0].points.map((p) => p.value)).toEqual([80]);
    expect(data.series[1].points.map((p) => p.value)).toEqual([40]);
    expect(data.xLabels).toEqual(['2026-12-15', '2026-12-16']);
  });

  test('week_type_id 为空时回落到 plain 且不崩溃', async () => {
    const now = '2026-12-15T10:00:00.000Z';
    const plainSession = testUuid();
    await db.runAsync(
      `INSERT INTO workout_sessions
         (id, title, local_date, started_at, ended_at, status, created_at, updated_at)
       VALUES (?, '空白训练', '2026-12-15', ?, ?, 'done', ?, ?)`,
      plainSession, now, now, now, now
    );
    await db.runAsync(
      `INSERT INTO workout_sets
         (id, session_id, exercise_id, set_index, set_type, weight_kg, reps, is_completed, created_at, updated_at)
       VALUES (?, ?, ?, 1, 'normal', 60, 10, 1, ?, ?)`,
      testUuid(), plainSession, SEED_EXERCISE_IDS.benchPress, now, now
    );

    const history = await getExerciseHistoryRows(db, SEED_EXERCISE_IDS.benchPress);
    expect(history).toHaveLength(1);
    expect(history[0].weekTypeId).toBeNull();
    expect(history[0].weekTypeCode).toBeNull();
    expect(history[0].weekTypeName).toBe('不分周');

    const data = buildExerciseWeekTypeChartData(history, 'weight_reps', false, 'all');
    expect(data.series).toHaveLength(1);
    expect(data.series[0].key).toBe('plain');
    expect(data.series[0].color).toBe('#64748B');
  });

  test('ExerciseHistorySqlRow 类型包含 week_type_id / week_type_code 列', () => {
    const sample: ExerciseHistorySqlRow = {
      id: 'ws-1',
      session_id: 's-1',
      session_exercise_id: null,
      exercise_id: SEED_EXERCISE_IDS.benchPress,
      set_index: 1,
      set_type: 'normal',
      target_reps: 8,
      weight_kg: 80,
      reps: 8,
      duration_seconds: null,
      assist_weight_kg: null,
      reps_left: null,
      reps_right: null,
      is_completed: 1,
      completed_at: null,
      created_at: '2026-12-15T10:05:00.000Z',
      updated_at: '2026-12-15T10:05:00.000Z',
      deleted_at: null,
      server_seq: 0,
      local_date: '2026-12-15',
      week_type_id: WEEK_TYPE_IDS.strength,
      week_type_code: 'strength',
      week_type_name: '力量周',
      session_title: '力量日',
      session_started_at: '2026-12-15T10:00:00.000Z',
      session_ended_at: null,
    };
    expect(sample.week_type_id).toBe(WEEK_TYPE_IDS.strength);
    expect(sample.week_type_code).toBe('strength');
  });
});
