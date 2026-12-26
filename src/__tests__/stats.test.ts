import {
  buildExerciseChartSeries,
  computeExercisePRs,
  formatMuscleGroupsCompact,
  rankMuscleGroups,
  type ExerciseHistoryRow,
} from '../domain/stats';
import { calculateSetVolume } from '../domain/workout';
import {
  getDaySessionSummaries,
  getMonthlyCalendar,
} from '../db/repositories/statsRepo';
import {
  createSeededTestDb,
  SEED_EXERCISE_IDS,
  testUuid,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

function makeHistoryRow(overrides: Partial<ExerciseHistoryRow> = {}): ExerciseHistoryRow {
  return {
    id: overrides.id ?? testUuid(),
    sessionId: overrides.sessionId ?? 'sess-1',
    sessionExerciseId: overrides.sessionExerciseId ?? 'se-1',
    exerciseId: overrides.exerciseId ?? SEED_EXERCISE_IDS.benchPress,
    localDate: overrides.localDate ?? '2026-12-10',
    weekTypeId: overrides.weekTypeId ?? null,
    weekTypeCode: overrides.weekTypeCode ?? null,
    weekTypeName: overrides.weekTypeName ?? '力量周',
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

describe('M3 统计与总容量算法（DoD #2）', () => {
  test('双侧负重动作容量手算对拍：80kg × 8次 = 640kg', () => {
    const vol = calculateSetVolume(
      { setType: 'normal', isCompleted: true, weightKg: 80, reps: 8, repsLeft: null, repsRight: null },
      { trackingType: 'weight_reps', isUnilateral: false }
    );
    expect(vol).toBe(640);
  });

  test('单侧动作容量按双侧计算：未分侧 20kg × 10次 × 2 = 400kg；分侧 20kg × (10+9) = 380kg', () => {
    const symmetricVol = calculateSetVolume(
      { setType: 'normal', isCompleted: true, weightKg: 20, reps: 10, repsLeft: null, repsRight: null },
      { trackingType: 'weight_reps', isUnilateral: true }
    );
    expect(symmetricVol).toBe(400);

    const splitVol = calculateSetVolume(
      { setType: 'normal', isCompleted: true, weightKg: 20, reps: 10, repsLeft: 10, repsRight: 9 },
      { trackingType: 'weight_reps', isUnilateral: true }
    );
    expect(splitVol).toBe(380);
  });

  test('热身组与未完成组容量恒为 0', () => {
    const warmupVol = calculateSetVolume(
      { setType: 'warmup', isCompleted: true, weightKg: 60, reps: 10, repsLeft: null, repsRight: null },
      { trackingType: 'weight_reps', isUnilateral: false }
    );
    expect(warmupVol).toBe(0);

    const incompleteVol = calculateSetVolume(
      { setType: 'normal', isCompleted: false, weightKg: 100, reps: 5, repsLeft: null, repsRight: null },
      { trackingType: 'weight_reps', isUnilateral: false }
    );
    expect(incompleteVol).toBe(0);
  });

  test('计时动作与助力动作不混入负重容量', () => {
    const durationVol = calculateSetVolume(
      { setType: 'normal', isCompleted: true, weightKg: 50, reps: 10, repsLeft: null, repsRight: null },
      { trackingType: 'duration', isUnilateral: false }
    );
    expect(durationVol).toBe(0);

    const assistVol = calculateSetVolume(
      { setType: 'normal', isCompleted: true, weightKg: 25, reps: 8, repsLeft: null, repsRight: null },
      { trackingType: 'assist_reps', isUnilateral: false }
    );
    expect(assistVol).toBe(0);
  });

  test('软删除组、热身组与未完成组在曲线聚合与 PR 计算中全部排除', () => {
    const rows: ExerciseHistoryRow[] = [
      makeHistoryRow({ id: 'w1', setType: 'warmup', isWarmup: true, weightKg: 200, reps: 12 }),
      makeHistoryRow({ id: 'd1', deletedAt: '2026-12-10T12:00:00.000Z', weightKg: 180, reps: 5 }),
      makeHistoryRow({ id: 'u1', isCompleted: false, weightKg: 150, reps: 5 }),
      makeHistoryRow({ id: 'n1', weightKg: 80, reps: 8, setIndex: 1 }),
      makeHistoryRow({ id: 'n2', weightKg: 85, reps: 6, setIndex: 2 }),
    ];

    const series = buildExerciseChartSeries(rows, 'weight_reps', false, 'all');
    expect(series).toHaveLength(1);
    expect(series[0].weight).toBe(85);
    expect(series[0].reps).toBe(8);
    expect(series[0].volume).toBe(80 * 8 + 85 * 6); // 640 + 510 = 1150
    expect(series[0].totalWorkingSets).toBe(2);

    const prs = computeExercisePRs(rows, 'weight_reps', false);
    expect(prs.maxWeight).toEqual({ weightKg: 85, reps: 6, localDate: '2026-12-10' });
    expect(prs.maxVolume).toEqual({ volumeKg: 1150, sessionId: 'sess-1', localDate: '2026-12-10' });
  });
});

describe('M3 单动作历史曲线与 PR 计算（DoD #3）', () => {
  test('负重 × 次数：重量 / 次数(MAX) / 容量三口径、时间范围过滤及同次数最大重量 PR', () => {
    const rows: ExerciseHistoryRow[] = [
      // 4 个月前（近 3 月范围应排除）
      makeHistoryRow({
        id: 'old-1',
        sessionId: 's-old',
        localDate: '2026-07-01',
        weightKg: 70,
        reps: 10,
      }),
      // 11 月 1 日
      makeHistoryRow({
        id: 'nov-1',
        sessionId: 's-nov',
        localDate: '2026-11-01',
        weightKg: 80,
        reps: 8,
        setIndex: 1,
      }),
      makeHistoryRow({
        id: 'nov-2',
        sessionId: 's-nov',
        localDate: '2026-11-01',
        weightKg: 90,
        reps: 5,
        setIndex: 2,
      }),
      // 12 月 10 日（同次数 8 次刷新至 85kg，5 次刷新至 95kg）
      makeHistoryRow({
        id: 'dec-1',
        sessionId: 's-dec',
        localDate: '2026-12-10',
        weightKg: 85,
        reps: 8,
        setIndex: 1,
      }),
      makeHistoryRow({
        id: 'dec-2',
        sessionId: 's-dec',
        localDate: '2026-12-10',
        weightKg: 95,
        reps: 5,
        setIndex: 2,
      }),
      makeHistoryRow({
        id: 'dec-3',
        sessionId: 's-dec',
        localDate: '2026-12-10',
        weightKg: 75,
        reps: 10,
        setIndex: 3,
      }),
    ];

    const allSeries = buildExerciseChartSeries(rows, 'weight_reps', false, 'all');
    expect(allSeries).toHaveLength(3);
    expect(allSeries[2]).toMatchObject({
      localDate: '2026-12-10',
      weight: 95,
      reps: 10, // MAX(reps)
      volume: 85 * 8 + 95 * 5 + 75 * 10, // 680 + 475 + 750 = 1905
      totalWorkingSets: 3,
      totalReps: 23,
    });

    const threeMonthSeries = buildExerciseChartSeries(rows, 'weight_reps', false, '3m');
    expect(threeMonthSeries.map((p) => p.localDate)).toEqual(['2026-11-01', '2026-12-10']);

    const prs = computeExercisePRs(rows, 'weight_reps', false);
    expect(prs.maxWeight).toEqual({ weightKg: 95, reps: 5, localDate: '2026-12-10' });
    expect(prs.maxVolume).toEqual({ volumeKg: 1905, sessionId: 's-dec', localDate: '2026-12-10' });
    expect(prs.maxWeightByReps).toEqual([
      { reps: 5, weightKg: 95, localDate: '2026-12-10' },
      { reps: 8, weightKg: 85, localDate: '2026-12-10' },
      { reps: 10, weightKg: 75, localDate: '2026-12-10' },
    ]);
  });

  test('计时动作与助力动作曲线与 PR 口径正确', () => {
    const durationRows: ExerciseHistoryRow[] = [
      makeHistoryRow({
        id: 'p1',
        sessionId: 's-p1',
        exerciseId: SEED_EXERCISE_IDS.plank,
        localDate: '2026-12-01',
        weightKg: null,
        reps: null,
        durationSeconds: 60,
        setIndex: 1,
      }),
      makeHistoryRow({
        id: 'p2',
        sessionId: 's-p1',
        exerciseId: SEED_EXERCISE_IDS.plank,
        localDate: '2026-12-01',
        weightKg: null,
        reps: null,
        durationSeconds: 75,
        setIndex: 2,
      }),
    ];

    const dSeries = buildExerciseChartSeries(durationRows, 'duration', false, 'all');
    expect(dSeries[0].maxDuration).toBe(75);
    expect(dSeries[0].totalDuration).toBe(135);
    expect(dSeries[0].volume).toBeNull();

    const dPrs = computeExercisePRs(durationRows, 'duration', false);
    expect(dPrs.longestSet).toEqual({ durationSeconds: 75, localDate: '2026-12-01' });
    expect(dPrs.maxSessionDuration).toEqual({
      totalDurationSeconds: 135,
      sessionId: 's-p1',
      localDate: '2026-12-01',
    });

    const assistRows: ExerciseHistoryRow[] = [
      makeHistoryRow({
        id: 'a1',
        sessionId: 's-a1',
        exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
        localDate: '2026-12-02',
        weightKg: null,
        assistWeightKg: 20,
        reps: 10,
        setIndex: 1,
      }),
      makeHistoryRow({
        id: 'a2',
        sessionId: 's-a1',
        exerciseId: SEED_EXERCISE_IDS.assistedPullUp,
        localDate: '2026-12-02',
        weightKg: null,
        assistWeightKg: 10,
        reps: 8,
        setIndex: 2,
      }),
    ];

    const aSeries = buildExerciseChartSeries(assistRows, 'assist_reps', false, 'all');
    expect(aSeries[0].minAssist).toBe(10);
    expect(aSeries[0].reps).toBe(10);
    expect(aSeries[0].volume).toBeNull();

    const aPrs = computeExercisePRs(assistRows, 'assist_reps', false);
    expect(aPrs.minAssist).toEqual({ assistWeightKg: 10, reps: 8, localDate: '2026-12-02' });
    expect(aPrs.maxReps).toEqual({ reps: 10, assistWeightKg: 20, localDate: '2026-12-02' });
  });
});

describe('训练日历主要训练部位聚合与紧凑文案', () => {
  test('rankMuscleGroups 去重合并计数、按频次降序并保证同频次确定性排序', () => {
    expect(
      rankMuscleGroups([
        { muscleGroup: '背', count: 2 },
        { muscleGroup: '胸', count: 1 },
        { muscleGroup: '胸', count: 2 },
        { muscleGroup: '肩', count: 0 },
        { muscleGroup: '  ', count: 9 },
      ])
    ).toEqual(['胸', '背']);

    // 同频次按 7 大肌群固定顺序（胸 → 背 → 肩 → 腿 → 手臂 → 核心 → 全身）打破平局
    expect(
      rankMuscleGroups([
        { muscleGroup: '肩', count: 2 },
        { muscleGroup: '背', count: 1 },
        { muscleGroup: '胸', count: 1 },
        { muscleGroup: '肩', count: 1 },
      ])
    ).toEqual(['肩', '胸', '背']);
  });

  test('formatMuscleGroupsCompact：单字简称、2 个「胸背」、超过 2 个「胸背+」并去重', () => {
    expect(formatMuscleGroupsCompact([])).toBe('');
    expect(formatMuscleGroupsCompact(['胸'])).toBe('胸');
    expect(formatMuscleGroupsCompact(['手臂'])).toBe('臂');
    expect(formatMuscleGroupsCompact(['核心'])).toBe('核');
    expect(formatMuscleGroupsCompact(['全身'])).toBe('全');
    expect(formatMuscleGroupsCompact(['胸', '背'])).toBe('胸背');
    expect(formatMuscleGroupsCompact(['胸', '背', '肩'])).toBe('胸背+');
    expect(formatMuscleGroupsCompact(['胸', '胸', '背', '肩'])).toBe('胸背+');
    expect(formatMuscleGroupsCompact(['手臂', '核心', '全身'])).toBe('臂核+');
  });
});

describe('M3 训练日历 SQLite 集成与 1 万组性能基准（DoD #1）', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(async () => {
    await db.closeAsync();
  });

  test('getMonthlyCalendar 与 getDaySessionSummaries 口径一致（热身/软删除排除、单侧×2、计时独立）', async () => {
    const s1 = testUuid();
    const se1 = testUuid();
    const se2 = testUuid();
    const se3 = testUuid();
    const now = '2026-12-15T10:00:00.000Z';

    await db.runAsync(
      `INSERT INTO workout_sessions (id, title, local_date, started_at, ended_at, status, created_at, updated_at)
       VALUES (?, '胸背日', '2026-12-15', ?, ?, 'done', ?, ?)`,
      [s1, now, now, now, now]
    );
    await db.runAsync(
      `INSERT INTO session_exercises (id, session_id, exercise_id, position, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?), (?, ?, ?, 1, ?, ?), (?, ?, ?, 2, ?, ?)`,
      [
        se1, s1, SEED_EXERCISE_IDS.benchPress, now, now,
        se2, s1, SEED_EXERCISE_IDS.oneArmDumbbellRow, now, now,
        se3, s1, SEED_EXERCISE_IDS.plank, now, now,
      ]
    );
    // 卧推正式组 80*8=640 + 卧推热身组(排除) + 单臂划船单侧 20*10*2=400 + 平板支撑 90s + 软删除组(排除)
    await db.runAsync(
      `INSERT INTO workout_sets
         (id, session_id, session_exercise_id, exercise_id, set_index, set_type, weight_kg, reps, duration_seconds, is_completed, created_at, updated_at, deleted_at)
       VALUES
         (?, ?, ?, ?, 1, 'normal', 80, 8, NULL, 1, ?, ?, NULL),
         (?, ?, ?, ?, 2, 'warmup', 60, 10, NULL, 1, ?, ?, NULL),
         (?, ?, ?, ?, 3, 'normal', 20, 10, NULL, 1, ?, ?, NULL),
         (?, ?, ?, ?, 4, 'normal', NULL, NULL, 90, 1, ?, ?, NULL),
         (?, ?, ?, ?, 5, 'normal', 100, 10, NULL, 1, ?, ?, ?)`,
      [
        testUuid(), s1, se1, SEED_EXERCISE_IDS.benchPress, now, now,
        testUuid(), s1, se1, SEED_EXERCISE_IDS.benchPress, now, now,
        testUuid(), s1, se2, SEED_EXERCISE_IDS.oneArmDumbbellRow, now, now,
        testUuid(), s1, se3, SEED_EXERCISE_IDS.plank, now, now,
        testUuid(), s1, se1, SEED_EXERCISE_IDS.benchPress, now, now, now,
      ]
    );

    const month = await getMonthlyCalendar(db, '2026-12');
    expect(month).toHaveLength(1);
    expect(month[0]).toMatchObject({
      localDate: '2026-12-15',
      sessionCount: 1,
      workingSetCount: 3,
      totalVolumeKg: 1040, // 640 + 400
      totalDurationSeconds: 90,
      summaryTitles: ['胸背日'],
      mainMuscleGroups: ['胸', '背', '核心'],
    });

    const dayCards = await getDaySessionSummaries(db, '2026-12-15');
    expect(dayCards).toHaveLength(1);
    expect(dayCards[0]).toMatchObject({
      sessionId: s1,
      title: '胸背日',
      workingSetCount: 3,
      totalVolumeKg: 1040,
      totalDurationSeconds: 90,
      exerciseNames: ['杠铃卧推', '单臂哑铃划船', '平板支撑'],
      mainMuscleGroups: ['胸', '背', '核心'],
    });
  });

  test('日历主要训练部位：按正式组频次降序、排除软删会话与组、保留已删动作历史，整场仅热身/未完成组时回退涉及动作肌群', async () => {
    const now = '2026-12-20T10:00:00.000Z';
    const sessionA = testUuid();
    const sessionB = testUuid();
    const sessionC = testUuid(); // 软删除会话
    const sessionD = testUuid();
    const deletedExerciseId = testUuid();

    await db.runAsync(
      `INSERT INTO exercises
         (id, name, muscle_group, tracking_type, is_unilateral, default_rest_seconds, is_archived, sort_order, created_at, updated_at, deleted_at)
       VALUES (?, '软删动作', '腿', 'weight_reps', 0, NULL, 0, 999, ?, ?, ?)`,
      [deletedExerciseId, now, now, now]
    );

    await db.runAsync(
      `INSERT INTO workout_sessions (id, title, local_date, started_at, ended_at, status, created_at, updated_at, deleted_at)
       VALUES
         (?, '正式组日 A', '2026-12-20', '2026-12-20T09:00:00.000Z', ?, 'done', ?, ?, NULL),
         (?, '仅热身日 B', '2026-12-20', '2026-12-20T10:00:00.000Z', ?, 'done', ?, ?, NULL),
         (?, '软删会话 C', '2026-12-20', '2026-12-20T08:00:00.000Z', ?, 'done', ?, ?, ?),
         (?, '仅热身日 D', '2026-12-21', '2026-12-21T09:00:00.000Z', ?, 'done', ?, ?, NULL)`,
      [
        sessionA, now, now, now,
        sessionB, now, now, now,
        sessionC, now, now, now, now,
        sessionD, now, now, now,
      ]
    );

    await db.runAsync(
      `INSERT INTO workout_sets
         (id, session_id, exercise_id, set_index, set_type, weight_kg, reps, is_completed, created_at, updated_at, deleted_at)
       VALUES
         (?, ?, ?, 1, 'normal', 80, 8, 1, ?, ?, NULL),
         (?, ?, ?, 2, 'normal', 80, 8, 1, ?, ?, NULL),
         (?, ?, ?, 3, 'normal', 60, 10, 1, ?, ?, NULL),
         (?, ?, ?, 4, 'warmup', 40, 10, 1, ?, ?, NULL),
         (?, ?, ?, 5, 'normal', 50, 8, 0, ?, ?, NULL),
         (?, ?, ?, 6, 'normal', 90, 5, 1, ?, ?, ?),
         (?, ?, ?, 7, 'normal', 0, 1, 1, ?, ?, NULL),
         (?, ?, ?, 1, 'warmup', 40, 10, 1, ?, ?, NULL),
         (?, ?, ?, 2, 'normal', 40, 8, 0, ?, ?, NULL),
         (?, ?, ?, 3, 'normal', 100, 5, 1, ?, ?, ?),
         (?, ?, ?, 1, 'normal', 80, 8, 1, ?, ?, NULL),
         (?, ?, ?, 1, 'warmup', 60, 10, 1, ?, ?, NULL)`,
      [
        testUuid(), sessionA, SEED_EXERCISE_IDS.benchPress, now, now,
        testUuid(), sessionA, SEED_EXERCISE_IDS.benchPress, now, now,
        testUuid(), sessionA, SEED_EXERCISE_IDS.barbellRow, now, now,
        testUuid(), sessionA, SEED_EXERCISE_IDS.benchPress, now, now,
        testUuid(), sessionA, SEED_EXERCISE_IDS.benchPress, now, now,
        testUuid(), sessionA, SEED_EXERCISE_IDS.barbellRow, now, now, now,
        testUuid(), sessionA, deletedExerciseId, now, now,
        testUuid(), sessionB, SEED_EXERCISE_IDS.overheadPress, now, now,
        testUuid(), sessionB, SEED_EXERCISE_IDS.overheadPress, now, now,
        testUuid(), sessionB, SEED_EXERCISE_IDS.barbellSquat, now, now, now,
        testUuid(), sessionC, SEED_EXERCISE_IDS.barbellSquat, now, now,
        testUuid(), sessionD, SEED_EXERCISE_IDS.barbellSquat, now, now,
      ]
    );

    const month = await getMonthlyCalendar(db, '2026-12');
    const day20 = month.find((item) => item.localDate === '2026-12-20');
    const day21 = month.find((item) => item.localDate === '2026-12-21');
    expect(day20?.sessionCount).toBe(2);
    // 胸 2 正式组、背 1 正式组、已删动作（腿）1 正式组；B 仅有已完成热身组（未完成组不计），回退取「肩」1 次；
    // 软删会话 / 软删组不计；已删动作历史保留（管后不毁前），数字与动作/肌群口径一致；同频次「背」→「肩」→「腿」
    expect(day20?.workingSetCount).toBe(4);
    expect(day20?.mainMuscleGroups).toEqual(['胸', '背', '肩', '腿']);
    expect(day21?.mainMuscleGroups).toEqual(['腿']);

    const day20Cards = await getDaySessionSummaries(db, '2026-12-20');
    expect(day20Cards.map((card) => card.sessionId)).toEqual([sessionA, sessionB]);
    const cardA = day20Cards.find((card) => card.sessionId === sessionA);
    expect(cardA?.workingSetCount).toBe(4);
    expect(cardA?.mainMuscleGroups).toEqual(['胸', '背', '腿']);
    expect(cardA?.exerciseNames).toContain('软删动作');
    expect(
      day20Cards.find((card) => card.sessionId === sessionB)?.mainMuscleGroups
    ).toEqual(['肩']);

    const day21Cards = await getDaySessionSummaries(db, '2026-12-21');
    expect(day21Cards).toHaveLength(1);
    expect(day21Cards[0].mainMuscleGroups).toEqual(['腿']);
  });

  test('仅有未完成组的动作不计入单日训练日志动作名与日历 / 单日回退肌群', async () => {
    const now = '2026-12-22T10:00:00.000Z';
    const mixedSession = testUuid();
    const incompleteOnlySession = testUuid();
    const seBench = testUuid();
    const seRow = testUuid();
    const seSquat = testUuid();

    await db.runAsync(
      `INSERT INTO workout_sessions (id, title, local_date, started_at, ended_at, status, created_at, updated_at)
       VALUES
         (?, '混合日', '2026-12-22', ?, ?, 'done', ?, ?),
         (?, '只有未完成组', '2026-12-22', ?, ?, 'done', ?, ?)`,
      [
        mixedSession, now, now, now, now,
        incompleteOnlySession, now, now, now, now,
      ]
    );
    await db.runAsync(
      `INSERT INTO session_exercises (id, session_id, exercise_id, position, created_at, updated_at)
       VALUES
         (?, ?, ?, 0, ?, ?),
         (?, ?, ?, 1, ?, ?),
         (?, ?, ?, 0, ?, ?)`,
      [
        seBench, mixedSession, SEED_EXERCISE_IDS.benchPress, now, now,
        seRow, mixedSession, SEED_EXERCISE_IDS.barbellRow, now, now,
        seSquat, incompleteOnlySession, SEED_EXERCISE_IDS.barbellSquat, now, now,
      ]
    );
    await db.runAsync(
      `INSERT INTO workout_sets
         (id, session_id, session_exercise_id, exercise_id, set_index, set_type, weight_kg, reps, is_completed, created_at, updated_at)
       VALUES
         (?, ?, ?, ?, 1, 'normal', 80, 8, 1, ?, ?),
         (?, ?, ?, ?, 2, 'normal', 80, 8, 0, ?, ?),
         (?, ?, ?, ?, 1, 'normal', 60, 8, 0, ?, ?),
         (?, ?, ?, ?, 1, 'normal', 100, 5, 0, ?, ?)`,
      [
        testUuid(), mixedSession, seBench, SEED_EXERCISE_IDS.benchPress, now, now,
        testUuid(), mixedSession, seBench, SEED_EXERCISE_IDS.benchPress, now, now,
        testUuid(), mixedSession, seRow, SEED_EXERCISE_IDS.barbellRow, now, now,
        testUuid(), incompleteOnlySession, seSquat, SEED_EXERCISE_IDS.barbellSquat, now, now,
      ]
    );

    const dayCards = await getDaySessionSummaries(db, '2026-12-22');
    const mixedCard = dayCards.find((card) => card.sessionId === mixedSession);
    expect(mixedCard?.exerciseNames).toEqual(['杠铃卧推']);
    expect(mixedCard?.mainMuscleGroups).toEqual(['胸']);
    const incompleteCard = dayCards.find(
      (card) => card.sessionId === incompleteOnlySession
    );
    expect(incompleteCard?.exerciseNames).toEqual([]);
    expect(incompleteCard?.mainMuscleGroups).toEqual([]);

    const month = await getMonthlyCalendar(db, '2026-12');
    const day22 = month.find((item) => item.localDate === '2026-12-22');
    expect(day22?.sessionCount).toBe(2);
    expect(day22?.workingSetCount).toBe(1);
    expect(day22?.mainMuscleGroups).toEqual(['胸']);
  });

  test('10,000 组数据集下训练日历切月查询 ≤ 200ms 且 EXPLAIN QUERY PLAN 命中索引', async () => {
    const TOTAL_SESSIONS = 200; // 分布 10 个月，每月 20 场，每场 50 组 = 10,000 组
    const SETS_PER_SESSION = 50;
    const now = '2026-12-15T10:00:00.000Z';

    await db.withTransactionAsync(async () => {
      for (let s = 0; s < TOTAL_SESSIONS; s += 1) {
        const month = (s % 10) + 1;
        const day = (Math.floor(s / 10) % 28) + 1;
        const localDate = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const sid = `bench-sess-${s}`;
        await db.runAsync(
          `INSERT INTO workout_sessions (id, title, local_date, started_at, ended_at, status, created_at, updated_at)
           VALUES (?, '性能测试日', ?, ?, ?, 'done', ?, ?)`,
          [sid, localDate, now, now, now, now]
        );
        for (let k = 0; k < SETS_PER_SESSION; k += 1) {
          await db.runAsync(
            `INSERT INTO workout_sets
               (id, session_id, exercise_id, set_index, set_type, weight_kg, reps, is_completed, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'normal', 80, 8, 1, ?, ?)`,
            [`bench-set-${s}-${k}`, sid, SEED_EXERCISE_IDS.benchPress, k + 1, now, now]
          );
        }
      }
    });

    const countRow = await db.getFirstAsync<{ c: number }>('SELECT COUNT(*) AS c FROM workout_sets');
    expect(countRow?.c).toBe(10000);

    const planRows = await db.getAllAsync<{ detail: string }>(
      `EXPLAIN QUERY PLAN
       SELECT s.local_date, COUNT(DISTINCT s.id), COUNT(ws.id)
       FROM workout_sessions s
       LEFT JOIN workout_sets ws
         ON ws.session_id = s.id AND ws.deleted_at IS NULL AND ws.is_completed = 1 AND ws.set_type = 'normal'
       LEFT JOIN exercises e ON e.id = ws.exercise_id
       WHERE s.deleted_at IS NULL AND s.local_date >= '2026-06-01' AND s.local_date < '2026-07-01'
       GROUP BY s.local_date
       ORDER BY s.local_date ASC`
    );
    const planText = planRows.map((r) => r.detail).join(' | ');
    expect(planText).toMatch(/USING (COVERING )?INDEX/i);

    const t0 = Date.now();
    const june = await getMonthlyCalendar(db, '2026-06');
    const elapsedMs = Date.now() - t0;

    expect(june.length).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThanOrEqual(200);
  });
});
