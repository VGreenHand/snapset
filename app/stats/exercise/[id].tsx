import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getDatabase } from '../../../src/db/database';
import { getExerciseByIdIncludingDeleted } from '../../../src/db/repositories/exerciseRepo';
import { getExerciseHistoryRows } from '../../../src/db/repositories/statsRepo';
import {
  buildExerciseChartSeries,
  computeExercisePRs,
  groupExerciseHistoryBySession,
  type ChartRange,
  type ExerciseChartPoint,
  type ExerciseHistoryRow,
  type ExerciseHistorySessionGroup,
  type ExerciseHistoryTimelineSet,
  type ExercisePRs,
} from '../../../src/domain/stats';
import type { Exercise, TrackingType } from '../../../src/types/domain';
import { LineChart } from '../../../src/ui/LineChart';
import {
  ChipRow,
  EmptyState,
  Screen,
  SecondaryButton,
  SectionTitle,
  StatBlock,
  Tag,
  TopBar,
} from '../../../src/ui/components';
import {
  formatClock,
  formatKg,
  formatSessionDate,
  trackingTypeLabel,
} from '../../../src/ui/format';
import { colors, radius, spacing } from '../../../src/ui/theme';

type ChartMetricKey =
  | 'weight'
  | 'reps'
  | 'volume'
  | 'longestDuration'
  | 'totalDuration'
  | 'minAssist';

interface MetricOption {
  key: ChartMetricKey;
  label: string;
}

const WEIGHT_REPS_METRICS: readonly MetricOption[] = [
  { key: 'weight', label: '重量' },
  { key: 'reps', label: '次数' },
  { key: 'volume', label: '容量' },
];

const DURATION_METRICS: readonly MetricOption[] = [
  { key: 'longestDuration', label: '最长时长' },
  { key: 'totalDuration', label: '总时长' },
];

const ASSIST_METRICS: readonly MetricOption[] = [
  { key: 'minAssist', label: '最小助力' },
  { key: 'reps', label: '次数' },
];

const RANGE_OPTIONS: readonly { key: ChartRange; label: string }[] = [
  { key: '1m', label: '近1月' },
  { key: '3m', label: '近3月' },
  { key: '1y', label: '近1年' },
  { key: 'all', label: '全部' },
];

const RANGE_LABELS: string[] = RANGE_OPTIONS.map((option) => option.label);

function metricOptionsFor(trackingType: TrackingType): readonly MetricOption[] {
  if (trackingType === 'duration') {
    return DURATION_METRICS;
  }
  if (trackingType === 'assist_reps') {
    return ASSIST_METRICS;
  }
  return WEIGHT_REPS_METRICS;
}

function readChartMetric(
  point: ExerciseChartPoint,
  key: ChartMetricKey
): number | null {
  switch (key) {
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

function formatMetricValue(key: ChartMetricKey, value: number): string {
  if (key === 'longestDuration' || key === 'totalDuration') {
    return formatClock(value);
  }
  if (key === 'reps') {
    return `${formatKg(value)} 次`;
  }
  return `${formatKg(value)} kg`;
}

function formatMetricAxis(key: ChartMetricKey, value: number): string {
  if (key === 'longestDuration' || key === 'totalDuration') {
    return formatClock(value);
  }
  return formatKg(value);
}

function formatSetReps(
  set: ExerciseHistoryTimelineSet,
  isUnilateral: boolean
): string {
  if (isUnilateral && (set.repsLeft != null || set.repsRight != null)) {
    return `${formatKg(set.repsLeft ?? 0)}/${formatKg(set.repsRight ?? 0)} 次`;
  }
  if (set.reps == null) {
    return '—';
  }
  return isUnilateral
    ? `${formatKg(set.reps)} 次(每侧)`
    : `${formatKg(set.reps)} 次`;
}

function formatSetValue(
  set: ExerciseHistoryTimelineSet,
  exercise: Exercise
): string {
  if (exercise.trackingType === 'duration') {
    return set.durationSeconds == null ? '—' : formatClock(set.durationSeconds);
  }
  if (exercise.trackingType === 'assist_reps') {
    const assist =
      set.assistWeightKg == null ? '—' : `${formatKg(set.assistWeightKg)} kg`;
    return `助力 ${assist} × ${formatSetReps(set, exercise.isUnilateral)}`;
  }
  const weight =
    set.weightKg == null
      ? '—'
      : set.weightKg > 0
        ? `${formatKg(set.weightKg)} kg`
        : '自重';
  return `${weight} × ${formatSetReps(set, exercise.isUnilateral)}`;
}

function PrStatCard({
  label,
  value,
  unit,
  date,
  detail,
}: {
  label: string;
  value: string;
  unit?: string;
  date: string | null;
  detail?: string | null;
}) {
  return (
    <View style={styles.prStatCard}>
      <StatBlock label={label} value={value} unit={unit} />
      <Text style={styles.prDate}>{date ? `${date} 达成` : '暂无记录'}</Text>
      {detail ? <Text style={styles.prDetail}>{detail}</Text> : null}
    </View>
  );
}

function PRSummarySection({
  exercise,
  prs,
}: {
  exercise: Exercise;
  prs: ExercisePRs;
}) {
  if (exercise.trackingType === 'duration') {
    const longest = prs.longestSet;
    const session = prs.maxSessionDuration;
    return (
      <View style={styles.section}>
        <SectionTitle>PR 摘要</SectionTitle>
        <View style={styles.prRow}>
          <PrStatCard
            label="最长单组时长 PR"
            value={longest ? formatClock(longest.durationSeconds) : '—'}
            date={longest?.localDate ?? null}
          />
          <PrStatCard
            label="单次总时长 PR"
            value={
              session ? formatClock(session.totalDurationSeconds) : '—'
            }
            date={session?.localDate ?? null}
          />
        </View>
      </View>
    );
  }

  if (exercise.trackingType === 'assist_reps') {
    const minAssist = prs.minAssist;
    const maxReps = prs.maxReps;
    return (
      <View style={styles.section}>
        <SectionTitle>PR 摘要</SectionTitle>
        <View style={styles.prRow}>
          <PrStatCard
            label="最小助力 PR"
            value={minAssist ? formatKg(minAssist.assistWeightKg) : '—'}
            unit={minAssist ? 'kg' : undefined}
            date={minAssist?.localDate ?? null}
            detail={
              minAssist?.reps != null
                ? `${formatKg(minAssist.reps)} 次`
                : null
            }
          />
          <PrStatCard
            label="单组最高次数 PR"
            value={maxReps ? formatKg(maxReps.reps) : '—'}
            unit={maxReps ? '次' : undefined}
            date={maxReps?.localDate ?? null}
            detail={
              maxReps?.assistWeightKg != null
                ? `助力 ${formatKg(maxReps.assistWeightKg)} kg`
                : null
            }
          />
        </View>
      </View>
    );
  }

  const maxWeight = prs.maxWeight;
  const maxVolume = prs.maxVolume;
  return (
    <View style={styles.section}>
      <SectionTitle>PR 摘要</SectionTitle>
      <View style={styles.prRow}>
        <PrStatCard
          label="最大重量 PR"
          value={maxWeight ? formatKg(maxWeight.weightKg) : '—'}
          unit={maxWeight ? 'kg' : undefined}
          date={maxWeight?.localDate ?? null}
          detail={maxWeight?.reps != null ? `${formatKg(maxWeight.reps)} 次` : null}
        />
        <PrStatCard
          label="单次最大容量 PR"
          value={maxVolume ? formatKg(maxVolume.volumeKg) : '—'}
          unit={maxVolume ? 'kg' : undefined}
          date={maxVolume?.localDate ?? null}
        />
      </View>
      <Text style={styles.prChipsTitle}>同次数最大重量 PR</Text>
      {prs.maxWeightByReps.length === 0 ? (
        <Text style={styles.emptyHint}>暂无同次数最大重量 PR。</Text>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.prChipsRow}
        >
          {prs.maxWeightByReps.map((item) => (
            <View key={item.reps} style={styles.prChip}>
              <Text style={styles.prChipText}>
                {`${item.reps}次 ${formatKg(item.weightKg)}kg`}
              </Text>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function HistorySessionCard({
  group,
  exercise,
}: {
  group: ExerciseHistorySessionGroup;
  exercise: Exercise;
}) {
  let workingNumber = 0;
  return (
    <View style={styles.historyCard}>
      <View style={styles.historyHeader}>
        <View style={styles.historyHeaderText}>
          <Text style={styles.historyDate}>{formatSessionDate(group.localDate)}</Text>
          {group.sessionTitle?.trim() ? (
            <Text style={styles.historyTitle} numberOfLines={1}>
              {group.sessionTitle.trim()}
            </Text>
          ) : null}
        </View>
        <Tag label={group.weekTypeName} tone="accent" />
      </View>
      <Text style={styles.historyMeta}>
        {`正式组 ${group.workingSetCount} 组${
          group.warmupSetCount > 0
            ? ` · 热身组 ${group.warmupSetCount} 组（不计入统计）`
            : ''
        }`}
      </Text>
      <View style={styles.historySets}>
        {group.sets.map((set) => {
          const isWarmup = set.isWarmup;
          let displayNumber: number | null = null;
          if (!isWarmup) {
            workingNumber += 1;
            displayNumber = workingNumber;
          }
          return (
            <View
              key={set.id}
              style={[
                styles.historySetRow,
                isWarmup && styles.historySetRowWarmup,
              ]}
            >
              <View
                style={[styles.setBadge, isWarmup && styles.setBadgeWarmup]}
              >
                <Text
                  style={[
                    styles.setBadgeLabel,
                    isWarmup && styles.setBadgeLabelWarmup,
                  ]}
                >
                  {isWarmup ? 'W' : displayNumber}
                </Text>
              </View>
              <View style={styles.historySetText}>
                <Text
                  style={[
                    styles.historySetValue,
                    isWarmup && styles.historySetValueWarmup,
                  ]}
                >
                  {formatSetValue(set, exercise)}
                </Text>
                {isWarmup ? (
                  <Text style={styles.warmupNote}>热身组 · 不计入统计</Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/**
 * 单动作详情：PR 摘要、可切口径 / 时间范围的趋势曲线与历史记录时间线。
 * 所有统计口径由 src/domain/stats.ts 的纯函数计算，热身组保留在时间线中但不计入统计。
 */
export default function ExerciseStatsScreen() {
  const params = useLocalSearchParams();
  const rawId = params.id;
  const routeId = typeof rawId === 'string' ? rawId : rawId?.[0];
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [exercise, setExercise] = useState<Exercise | null>(null);
  const [rows, setRows] = useState<ExerciseHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const mountedRef = useRef(false);

  const [metricKey, setMetricKey] = useState<ChartMetricKey>('weight');
  const [range, setRange] = useState<ChartRange>('3m');
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!mountedRef.current) {
        mountedRef.current = true;
        return;
      }
      setRefreshTick((tick) => tick + 1);
    }, [])
  );

  const retry = useCallback(() => {
    setRefreshTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    if (!routeId) {
      setExercise(null);
      setRows([]);
      setLoading(false);
      setNotFound(true);
      setError(null);
      return;
    }
    const exerciseId = routeId;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotFound(false);
    void (async () => {
      try {
        const db = await getDatabase();
        const [foundExercise, history] = await Promise.all([
          getExerciseByIdIncludingDeleted(exerciseId, db),
          getExerciseHistoryRows(db, exerciseId),
        ]);
        if (cancelled) {
          return;
        }
        if (!foundExercise) {
          setExercise(null);
          setRows([]);
          setNotFound(true);
        } else {
          setExercise(foundExercise);
          setRows(history);
          setNotFound(false);
        }
      } catch {
        if (!cancelled) {
          setError('读取动作历史失败，请稍后重试。');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [routeId, refreshTick]);

  const metricOptions = useMemo(
    () =>
      exercise ? metricOptionsFor(exercise.trackingType) : WEIGHT_REPS_METRICS,
    [exercise]
  );
  const activeMetricKey = useMemo<ChartMetricKey>(() => {
    if (metricOptions.some((option) => option.key === metricKey)) {
      return metricKey;
    }
    return metricOptions[0]?.key ?? 'weight';
  }, [metricKey, metricOptions]);
  const activeMetric =
    metricOptions.find((option) => option.key === activeMetricKey) ??
    metricOptions[0];
  const metricLabels = useMemo(
    () => metricOptions.map((option) => option.label),
    [metricOptions]
  );
  const rangeLabel =
    RANGE_OPTIONS.find((option) => option.key === range)?.label ?? '近3月';

  const prs = useMemo<ExercisePRs | null>(
    () =>
      exercise
        ? computeExercisePRs(rows, exercise.trackingType, exercise.isUnilateral)
        : null,
    [exercise, rows]
  );

  const chartSeries = useMemo(
    () =>
      exercise
        ? buildExerciseChartSeries(
            rows,
            exercise.trackingType,
            exercise.isUnilateral,
            range
          )
        : [],
    [exercise, range, rows]
  );

  interface DisplayPoint {
    chartPoint: ExerciseChartPoint;
    value: number;
  }

  const displayPoints = useMemo<DisplayPoint[]>(() => {
    if (!exercise) {
      return [];
    }
    const result: DisplayPoint[] = [];
    for (const point of chartSeries) {
      const value = readChartMetric(point, activeMetricKey);
      if (value != null && Number.isFinite(value)) {
        result.push({ chartPoint: point, value });
      }
    }
    return result;
  }, [activeMetricKey, chartSeries, exercise]);

  useEffect(() => {
    setSelectedIndex(displayPoints.length > 0 ? displayPoints.length - 1 : null);
  }, [displayPoints]);

  const chartPoints = useMemo(
    () =>
      displayPoints.map((item) => ({
        label: item.chartPoint.localDate,
        value: item.value,
      })),
    [displayPoints]
  );

  const timeline = useMemo(() => groupExerciseHistoryBySession(rows), [rows]);

  const selectedPoint =
    selectedIndex != null &&
    selectedIndex >= 0 &&
    selectedIndex < displayPoints.length
      ? displayPoints[selectedIndex]
      : null;

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (loading) {
    return (
      <Screen>
        <TopBar title="动作曲线" onBack={goBack} />
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在读取动作历史…</Text>
        </View>
      </Screen>
    );
  }

  if (error && !exercise) {
    return (
      <Screen>
        <TopBar title="动作曲线" onBack={goBack} />
        <View style={styles.center}>
          <EmptyState
            title="读取失败"
            body={error}
            action={<SecondaryButton label="重试" onPress={retry} />}
          />
        </View>
      </Screen>
    );
  }

  if (notFound || !exercise) {
    return (
      <Screen>
        <TopBar title="动作详情" onBack={goBack} />
        <View style={styles.center}>
          <EmptyState
            title="没有找到这个动作"
            body="动作可能已被删除，返回动作曲线列表重新选择。"
            action={
              <SecondaryButton
                label="返回统计"
                onPress={() =>
                  router.canGoBack() ? router.back() : router.replace('/stats')
                }
              />
            }
          />
        </View>
      </Screen>
    );
  }

  const contentBottomPadding = Math.max(insets.bottom, spacing.xxl);

  return (
    <Screen>
      <TopBar
        title={exercise.name}
        subtitle="动作曲线与 PR"
        onBack={goBack}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: contentBottomPadding },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.headerCard}>
          <View style={styles.headerTags}>
            <Tag label={exercise.muscleGroup} />
            <Tag
              label={trackingTypeLabel(exercise.trackingType)}
              tone="accent"
            />
            {exercise.isUnilateral ? (
              <Tag label="单侧动作" tone="accent" />
            ) : null}
            {exercise.isArchived ? <Tag label="已归档" tone="warmup" /> : null}
            {exercise.deletedAt != null ? <Tag label="已删除" tone="neutral" /> : null}
          </View>
        </View>

        {prs ? <PRSummarySection exercise={exercise} prs={prs} /> : null}

        <View style={styles.section}>
          <SectionTitle>趋势曲线</SectionTitle>
          <Text style={styles.controlLabel}>口径</Text>
          <ChipRow
            options={metricLabels}
            value={activeMetric.label}
            onChange={(label) => {
              const found = metricOptions.find((option) => option.label === label);
              if (found) {
                setMetricKey(found.key);
              }
            }}
          />
          <Text style={styles.controlLabel}>时间范围</Text>
          <ChipRow
            options={RANGE_LABELS}
            value={rangeLabel}
            onChange={(label) => {
              const found = RANGE_OPTIONS.find((option) => option.label === label);
              if (found) {
                setRange(found.key);
              }
            }}
          />

          <View style={styles.chartCard}>
            <Text style={styles.chartTitle}>{`${activeMetric.label}趋势`}</Text>

            {selectedPoint ? (
              <View style={styles.detailCard}>
                <Text style={styles.detailTitle}>选中数据点</Text>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>日期</Text>
                  <Text style={styles.detailValue}>
                    {selectedPoint.chartPoint.localDate}
                  </Text>
                </View>
                <Text style={styles.detailSub}>
                  {formatSessionDate(selectedPoint.chartPoint.localDate)}
                </Text>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>指标值</Text>
                  <Text style={styles.detailStrong}>
                    {`${activeMetric.label} ${formatMetricValue(
                      activeMetricKey,
                      selectedPoint.value
                    )}`}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>当日总正式组数</Text>
                  <Text style={styles.detailValue}>
                    {`${selectedPoint.chartPoint.totalWorkingSets} 组`}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>当日总次数</Text>
                  <Text style={styles.detailValue}>
                    {`${formatKg(selectedPoint.chartPoint.totalReps)} 次`}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>所属训练周类型</Text>
                  <Tag
                    label={
                      selectedPoint.chartPoint.weekTypeName?.trim() || '不分周'
                    }
                    tone="accent"
                  />
                </View>
              </View>
            ) : (
              <Text style={styles.chartHint}>
                点击折线图上的圆点查看当日详情。
              </Text>
            )}

            <LineChart
              points={chartPoints}
              selectedIndex={selectedIndex}
              onSelectPoint={setSelectedIndex}
              formatValue={(value) =>
                formatMetricValue(activeMetricKey, value)
              }
              formatYAxis={(value) => formatMetricAxis(activeMetricKey, value)}
              emptyTitle="暂无趋势数据"
              emptyBody="当前口径与时间范围内没有正式组记录。"
              singlePointNote="仅 1 个数据点"
            />
          </View>
        </View>

        <View style={styles.section}>
          <SectionTitle
            right={
              <Text style={styles.historyCount}>
                {`${timeline.length} 场训练日志`}
              </Text>
            }
          >
            历史记录
          </SectionTitle>
          {timeline.length === 0 ? (
            <EmptyState
              title="还没有该动作的训练记录"
              body="完成训练并记录正式组或热身组后，这里会按日期倒序展示。"
            />
          ) : (
            <View style={styles.historyList}>
              {timeline.map((group) => (
                <HistorySessionCard
                  key={group.sessionId}
                  group={group}
                  exercise={exercise}
                />
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
  },
  loadingLabel: {
    fontSize: 14,
    color: colors.textMuted,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.lg,
  },
  headerCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  headerTags: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  section: {
    gap: spacing.sm,
  },
  prRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.sm,
  },
  prStatCard: {
    flex: 1,
    minWidth: 0,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  prDate: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  prDetail: {
    fontSize: 12,
    color: colors.textFaint,
    fontVariant: ['tabular-nums'],
  },
  prChipsTitle: {
    marginTop: spacing.xs,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  prChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  prChip: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prChipText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  emptyHint: {
    fontSize: 13,
    color: colors.textFaint,
  },
  controlLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
    letterSpacing: 0.4,
  },
  chartCard: {
    padding: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  chartTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  detailCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  detailTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.accent,
    letterSpacing: 0.4,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    minHeight: 24,
  },
  detailLabel: {
    fontSize: 13,
    color: colors.textMuted,
  },
  detailValue: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  detailStrong: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  detailSub: {
    fontSize: 12,
    color: colors.textMuted,
  },
  chartHint: {
    fontSize: 12,
    color: colors.textMuted,
  },
  historyCount: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  historyList: {
    gap: spacing.sm,
  },
  historyCard: {
    padding: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  historyHeaderText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  historyDate: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  historyTitle: {
    fontSize: 13,
    color: colors.textMuted,
  },
  historyMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  historySets: {
    gap: spacing.xs,
  },
  historySetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.background,
  },
  historySetRowWarmup: {
    backgroundColor: colors.surfaceMuted,
  },
  setBadge: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  setBadgeWarmup: {
    backgroundColor: colors.border,
  },
  setBadgeLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  setBadgeLabelWarmup: {
    color: colors.textMuted,
  },
  historySetText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  historySetValue: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  historySetValueWarmup: {
    color: colors.textMuted,
  },
  warmupNote: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textFaint,
  },
});
