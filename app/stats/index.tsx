import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getDatabase } from '../../src/db/database';
import {
  getMonthlyCalendar,
  listExercisesWithPRSummary,
  type ExerciseWithPRSummary,
  type MonthlyCalendarDay,
} from '../../src/db/repositories/statsRepo';
import {
  formatMuscleGroupsCompact,
  type ExercisePRs,
} from '../../src/domain/stats';
import {
  filterAndSortExercisesForCurves,
  groupExercisesByMuscleGroup,
  shouldGroupExercisesByMuscle,
} from '../../src/domain/statsGrouping';
import type { MuscleGroup, TrackingType } from '../../src/types/domain';
import { BodyMuscleMap } from '../../src/ui/BodyMuscleMap';
import { ExerciseFilterBar } from '../../src/ui/ExerciseFilterBar';
import {
  EmptyState,
  Screen,
  SecondaryButton,
  TopBar,
} from '../../src/ui/components';
import {
  formatClock,
  formatKg,
  formatSessionDate,
  trackingTypeLabel,
  type MuscleFilter,
} from '../../src/ui/format';
import {
  getMuscleColor,
  isMuscleGroup,
  MUSCLE_COLOR_GROUPS,
} from '../../src/ui/muscleColors';
import { useResponsive } from '../../src/ui/responsive';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../../src/ui/theme';

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;

type StatsTab = 'calendar' | 'exercises';

const TABS: readonly { key: StatsTab; label: string }[] = [
  { key: 'calendar', label: '训练日历' },
  { key: 'exercises', label: '动作曲线' },
];

function toLocalDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseYearMonth(yearMonth: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  if (!match) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  return { year: Number(match[1]), month: Number(match[2]) };
}

function formatYearMonth(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function shiftYearMonth(yearMonth: string, deltaMonths: number): string {
  const { year, month } = parseYearMonth(yearMonth);
  const totalMonths = year * 12 + (month - 1) + deltaMonths;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
  return formatYearMonth(nextYear, nextMonth);
}

function prSummaryText(prs: ExercisePRs, trackingType: TrackingType): string {
  if (trackingType === 'duration') {
    if (prs.longestSet) {
      return `最长单组 ${formatClock(prs.longestSet.durationSeconds)} · ${formatSessionDate(
        prs.longestSet.localDate
      )}`;
    }
    if (prs.maxSessionDuration) {
      return `单次总时长 ${formatClock(
        prs.maxSessionDuration.totalDurationSeconds
      )} · ${formatSessionDate(prs.maxSessionDuration.localDate)}`;
    }
    return '暂无 PR · 完成正式组后生成';
  }

  if (trackingType === 'assist_reps') {
    if (prs.minAssist) {
      return `最小助力 ${formatKg(prs.minAssist.assistWeightKg)} kg · ${formatSessionDate(
        prs.minAssist.localDate
      )}`;
    }
    if (prs.maxReps) {
      return `单组最高次数 ${formatKg(prs.maxReps.reps)} 次 · ${formatSessionDate(
        prs.maxReps.localDate
      )}`;
    }
    return '暂无 PR · 完成正式组后生成';
  }

  if (prs.maxWeight) {
    return `最大重量 ${formatKg(prs.maxWeight.weightKg)} kg · ${formatSessionDate(
      prs.maxWeight.localDate
    )}`;
  }
  if (prs.maxVolume) {
    return `单次最大容量 ${formatKg(prs.maxVolume.volumeKg)} kg · ${formatSessionDate(
      prs.maxVolume.localDate
    )}`;
  }
  return '暂无 PR · 完成正式组后生成';
}

function ExerciseCurveCard({
  item,
  onPress,
}: {
  item: ExerciseWithPRSummary;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`查看${item.exercise.name}的动作曲线与 PR`}
      style={({ pressed }) => [styles.exerciseCard, pressed && styles.pressed]}
    >
      <View style={styles.exerciseText}>
        <Text style={styles.exerciseName} numberOfLines={1}>
          {item.exercise.name}
        </Text>
        <Text style={styles.exerciseMeta}>
          {item.exercise.muscleGroup} ·{' '}
          {trackingTypeLabel(item.exercise.trackingType)}
        </Text>
        <Text style={styles.exercisePr} numberOfLines={1}>
          {prSummaryText(item.prs, item.exercise.trackingType)}
        </Text>
      </View>
      <View style={styles.exerciseRight}>
        {item.exercise.isUnilateral ? (
          <View style={styles.unilateralPill}>
            <Text style={styles.unilateralPillLabel}>单侧动作</Text>
          </View>
        ) : null}
        <Text style={styles.chevron}>›</Text>
      </View>
    </Pressable>
  );
}

function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.errorCard}>
      <Text style={styles.errorText}>{message}</Text>
      <SecondaryButton label="重试" onPress={onRetry} />
    </View>
  );
}

function SummaryStat({
  label,
  value,
  unit,
}: {
  label: string;
  value: string;
  unit: string;
}) {
  return (
    <View style={styles.summaryStat}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue} numberOfLines={1}>
        {value}
        <Text style={styles.summaryUnit}> {unit}</Text>
      </Text>
    </View>
  );
}

/**
 * 统计页：训练日历（按月聚合 + 选中日期训练日志卡片）与动作曲线列表。
 * 页面只读本地 SQLite；断网、未登录、服务端停机时仍可完整使用。
 */
export function StatsScreenContent({
  embeddedInTabs = false,
}: {
  embeddedInTabs?: boolean;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { rf, rs, isCompact } = useResponsive();
  const monthNavSize = Math.max(MIN_TOUCH_SIZE, rs(48));
  const todayButtonMinWidth = Math.max(MIN_TOUCH_SIZE, rs(64));
  const dayCellMinHeight = Math.max(88, rs(94));
  const swatchSize = Math.max(22, rs(23));

  const [activeTab, setActiveTab] = useState<StatsTab>('calendar');
  const todayDate = useMemo(() => toLocalDateString(new Date()), []);
  const [visibleMonth, setVisibleMonth] = useState(() => todayDate.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState<string>(todayDate);
  const [refreshTick, setRefreshTick] = useState(0);
  const mountedRef = useRef(false);

  const [monthDays, setMonthDays] = useState<MonthlyCalendarDay[]>([]);
  const [monthLoading, setMonthLoading] = useState(true);
  const [monthError, setMonthError] = useState<string | null>(null);

  const [summaries, setSummaries] = useState<ExerciseWithPRSummary[]>([]);
  const [exercisesLoading, setExercisesLoading] = useState(true);
  const [exercisesError, setExercisesError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleFilter>('全部');
  const [onlyTrained, setOnlyTrained] = useState(true);
  const [expandedMuscleGroups, setExpandedMuscleGroups] = useState<
    Record<string, boolean>
  >({});

  // 从训练日志复盘或动作详情返回时刷新，首次聚焦不重复加载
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
    let cancelled = false;
    setMonthDays([]);
    setMonthLoading(true);
    setMonthError(null);
    void (async () => {
      try {
        const db = await getDatabase();
        const days = await getMonthlyCalendar(db, visibleMonth);
        if (!cancelled) {
          setMonthDays(days);
        }
      } catch {
        if (!cancelled) {
          setMonthError('读取训练日历失败，请稍后重试。');
        }
      } finally {
        if (!cancelled) {
          setMonthLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visibleMonth, refreshTick]);

  useEffect(() => {
    if (activeTab !== 'exercises') {
      return;
    }
    let cancelled = false;
    setExercisesLoading(true);
    setExercisesError(null);
    void (async () => {
      try {
        const db = await getDatabase();
        const items = await listExercisesWithPRSummary(db);
        if (!cancelled) {
          setSummaries(items);
        }
      } catch {
        if (!cancelled) {
          setExercisesError('读取动作统计失败，请稍后重试。');
        }
      } finally {
        if (!cancelled) {
          setExercisesLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, refreshTick]);

  const monthGrid = useMemo(() => {
    const { year, month } = parseYearMonth(visibleMonth);
    const daysInMonth = new Date(year, month, 0).getDate();
    const firstWeekday = new Date(year, month - 1, 1).getDay();
    const leadingBlank = (firstWeekday + 6) % 7;
    const cells: (string | null)[] = [];
    for (let index = 0; index < leadingBlank; index += 1) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push(`${formatYearMonth(year, month)}-${String(day).padStart(2, '0')}`);
    }
    while (cells.length % 7 !== 0) {
      cells.push(null);
    }
    return { year, month, cells };
  }, [visibleMonth]);

  const monthDayByDate = useMemo(() => {
    const map = new Map<string, MonthlyCalendarDay>();
    for (const day of monthDays) {
      map.set(day.localDate, day);
    }
    return map;
  }, [monthDays]);

  const monthSummary = useMemo(() => {
    let trainingDays = 0;
    let workingSets = 0;
    let volume = 0;
    for (const day of monthDays) {
      if (day.sessionCount > 0) {
        trainingDays += 1;
      }
      workingSets += day.workingSetCount;
      volume += day.totalVolumeKg;
    }
    return { trainingDays, workingSets, volume };
  }, [monthDays]);

  // 切换月份或月度数据刷新后，确保 selectedDate 指向当前月内最合理的日期（优先今天，否则最近一次训练日）
  useEffect(() => {
    if (monthLoading) {
      return;
    }
    const inVisibleMonth = selectedDate.startsWith(visibleMonth);
    if (inVisibleMonth) {
      return;
    }
    if (todayDate.startsWith(visibleMonth)) {
      setSelectedDate(todayDate);
      return;
    }
    const trainedDates = monthDays
      .filter((day) => day.sessionCount > 0)
      .map((day) => day.localDate)
      .sort();
    setSelectedDate(
      trainedDates.length > 0
        ? trainedDates[trainedDates.length - 1]
        : `${visibleMonth}-01`
    );
  }, [monthDays, monthLoading, selectedDate, todayDate, visibleMonth]);

  const selectedDaySummary = useMemo(
    () => monthDayByDate.get(selectedDate) ?? null,
    [monthDayByDate, selectedDate]
  );

  const selectedDayHasTraining = (selectedDaySummary?.sessionCount ?? 0) > 0;

  const selectedDayActiveGroups = useMemo(() => {
    if (!selectedDayHasTraining || !selectedDaySummary) {
      return [] as MuscleGroup[];
    }
    const active = new Set<MuscleGroup>();
    for (const raw of selectedDaySummary.mainMuscleGroups) {
      if (isMuscleGroup(raw)) {
        active.add(raw);
      }
    }
    return MUSCLE_COLOR_GROUPS.filter((group) => active.has(group));
  }, [selectedDayHasTraining, selectedDaySummary]);

  const selectedDateLabel = useMemo(() => {
    const month = Number(selectedDate.slice(5, 7));
    const day = Number(selectedDate.slice(8, 10));
    if (!Number.isFinite(month) || !Number.isFinite(day)) {
      return selectedDate;
    }
    return `${month}月${day}日`;
  }, [selectedDate]);

  const selectedMuscleGroup = muscleFilter === '全部' ? 'ALL' : muscleFilter;

  const filteredSummaries = useMemo(
    () =>
      filterAndSortExercisesForCurves(summaries, {
        onlyTrained,
        muscleGroup: selectedMuscleGroup,
        query,
      }),
    [onlyTrained, query, selectedMuscleGroup, summaries]
  );

  const groupedSummaries = useMemo(
    () => groupExercisesByMuscleGroup(filteredSummaries),
    [filteredSummaries]
  );

  const groupedMode = shouldGroupExercisesByMuscle(
    selectedMuscleGroup,
    query
  );

  const toggleMuscleGroup = useCallback((group: MuscleGroup) => {
    setExpandedMuscleGroups((previous) => ({
      ...previous,
      [group]: previous[group] !== true,
    }));
  }, []);

  const changeMonth = (deltaMonths: number) => {
    const nextMonth = shiftYearMonth(visibleMonth, deltaMonths);
    setVisibleMonth(nextMonth);
  };

  const goToday = () => {
    const today = toLocalDateString(new Date());
    setVisibleMonth(today.slice(0, 7));
  };

  const monthTitle = `${monthGrid.year}年${String(monthGrid.month).padStart(2, '0')}月`;
  const contentBottomPadding = Math.max(insets.bottom, spacing.xxl);

  return (
    <Screen>
      <TopBar
        title="统计"
        subtitle="训练日历 · 动作曲线与 PR"
        onBack={
          embeddedInTabs
            ? undefined
            : () => (router.canGoBack() ? router.back() : router.replace('/'))
        }
      />

      <View style={styles.tabsWrapper}>
        {TABS.map((tab) => {
          const selected = tab.key === activeTab;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setActiveTab(tab.key)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`切换到${tab.label}`}
              style={({ pressed }) => [
                styles.tabButton,
                selected && styles.tabButtonSelected,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[styles.tabLabel, selected && styles.tabLabelSelected]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {activeTab === 'calendar' ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: contentBottomPadding },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.monthBar, isCompact && styles.monthBarCompact]}>
            <Pressable
              onPress={() => changeMonth(-1)}
              accessibilityRole="button"
              accessibilityLabel="上一个月"
              style={({ pressed }) => [
                styles.monthNavButton,
                { width: monthNavSize, height: monthNavSize },
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={styles.monthNavGlyph}
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                ‹
              </Text>
            </Pressable>
            <Text
              style={[
                styles.monthTitle,
                { fontSize: rf(22), lineHeight: rf(28) },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.65}
              maxFontSizeMultiplier={1.2}
            >
              {monthTitle}
            </Text>
            <Pressable
              onPress={() => changeMonth(1)}
              accessibilityRole="button"
              accessibilityLabel="下一个月"
              style={({ pressed }) => [
                styles.monthNavButton,
                { width: monthNavSize, height: monthNavSize },
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={styles.monthNavGlyph}
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                ›
              </Text>
            </Pressable>
            <Pressable
              onPress={goToday}
              accessibilityRole="button"
              accessibilityLabel="回到今天"
              style={({ pressed }) => [
                styles.todayButton,
                {
                  minHeight: monthNavSize,
                  minWidth: todayButtonMinWidth,
                },
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={styles.todayLabel}
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.2}
              >
                今天
              </Text>
            </Pressable>
          </View>

          <View style={styles.summaryStrip}>
            <Text style={styles.summaryStripText} numberOfLines={1} adjustsFontSizeToFit>
              本月训练{' '}
              <Text style={styles.summaryStripValue}>{monthSummary.trainingDays}</Text>天 · 正式{' '}
              <Text style={styles.summaryStripValue}>{monthSummary.workingSets}</Text>组 · 容量{' '}
              <Text style={styles.summaryStripValue}>{formatKg(monthSummary.volume)}</Text>kg
            </Text>
          </View>

          <View style={styles.calendarCard}>
            <View style={styles.weekdayRow}>
              {WEEKDAY_LABELS.map((label) => (
                <Text
                  key={label}
                  style={[styles.weekdayLabel, { fontSize: rf(13) }]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  {label}
                </Text>
              ))}
            </View>
            {monthError ? (
              <ErrorCard message={monthError} onRetry={retry} />
            ) : monthLoading ? (
              <View style={styles.inlineLoading}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.loadingLabel}>正在读取训练日历…</Text>
              </View>
            ) : (
              <View style={styles.calendarGrid}>
                {monthGrid.cells.map((dateKey, index) => {
                  if (dateKey == null) {
                    return (
                      <View
                        key={`blank-${index}`}
                        style={styles.dayCellSlot}
                      />
                    );
                  }
                  const dayNumber = Number(dateKey.slice(8, 10));
                  const daySummary = monthDayByDate.get(dateKey);
                  const hasTraining = (daySummary?.sessionCount ?? 0) > 0;
                  const dayGroups = hasTraining
                    ? Array.from(
                        new Set(
                          (daySummary?.mainMuscleGroups ?? []).filter(
                            isMuscleGroup
                          )
                        )
                      )
                    : [];
                  const hasMoreGroups = dayGroups.length > 4;
                  const visibleGroups = hasMoreGroups
                    ? dayGroups.slice(0, 3)
                    : dayGroups;
                  const muscleSummary = formatMuscleGroupsCompact(dayGroups);
                  const isToday = dateKey === todayDate;
                  const isSelected = dateKey === selectedDate;
                  return (
                    <View
                      key={dateKey}
                      style={[
                        styles.dayCellSlot,
                        isCompact && styles.dayCellSlotCompact,
                      ]}
                    >
                      <Pressable
                        onPress={() => setSelectedDate(dateKey)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        accessibilityLabel={`${monthGrid.year}年${monthGrid.month}月${dayNumber}日${
                          hasTraining ? '，有训练' : ''
                        }${
                          muscleSummary ? `，主要训练部位：${muscleSummary}` : ''
                        }${isToday ? '，今天' : ''}${isSelected ? '，已选中' : ''}`}
                        accessibilityHint="点击切换下方当日训练肌群图示"
                        style={({ pressed }) => [
                          styles.dayCell,
                          { minHeight: dayCellMinHeight },
                          isCompact && styles.dayCellCompact,
                          hasTraining && styles.dayCellTraining,
                          isToday && styles.dayCellToday,
                          isSelected && styles.dayCellSelected,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.dayLabel,
                            { fontSize: rf(16), lineHeight: rf(19) },
                            hasTraining && styles.dayLabelTraining,
                          ]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.7}
                          maxFontSizeMultiplier={1.2}
                        >
                          {dayNumber}
                        </Text>
                        {hasTraining && dayGroups.length > 0 ? (
                          <View
                            style={[
                              styles.daySwatches,
                              isCompact && styles.daySwatchesCompact,
                            ]}
                          >
                            {visibleGroups.map((group) => {
                              const token = getMuscleColor(group);
                              return (
                                <View
                                  key={group}
                                  style={[
                                    styles.daySwatch,
                                    { minWidth: swatchSize, height: swatchSize },
                                    { backgroundColor: token.text },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.daySwatchLabel,
                                      {
                                        fontSize: rf(15),
                                        lineHeight: rf(18),
                                        fontWeight: '800',
                                      },
                                      { color: colors.surface },
                                    ]}
                                    numberOfLines={1}
                                    adjustsFontSizeToFit
                                    minimumFontScale={0.85}
                                    maxFontSizeMultiplier={1.2}
                                  >
                                    {token.shortLabel}
                                  </Text>
                                </View>
                              );
                            })}
                            {hasMoreGroups ? (
                              <View
                                style={[
                                  styles.daySwatch,
                                  { minWidth: swatchSize, height: swatchSize },
                                  styles.daySwatchMore,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.daySwatchLabel,
                                    {
                                      fontSize: rf(15),
                                      lineHeight: rf(18),
                                      fontWeight: '800',
                                    },
                                    styles.daySwatchMoreLabel,
                                  ]}
                                  numberOfLines={1}
                                  adjustsFontSizeToFit
                                  minimumFontScale={0.85}
                                  maxFontSizeMultiplier={1.2}
                                >
                                  +
                                </Text>
                              </View>
                            ) : null}
                          </View>
                        ) : null}
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          <BodyMuscleMap
            activeGroups={selectedDayActiveGroups}
            title={`${selectedDateLabel} 训练肌群`}
            subtitle={
              selectedDayHasTraining
                ? '仅展示所选日期练到的部位'
                : '当日暂无训练记录，点击其他有记录日期查看'
            }
          />
          {selectedDayHasTraining ? (
            <Pressable
              onPress={() => router.push(`/stats/day/${selectedDate}`)}
              accessibilityRole="button"
              accessibilityLabel={`查看${selectedDateLabel}训练详情复盘`}
              style={({ pressed }) => [
                styles.dayDetailButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.dayDetailButtonLabel}>
                查看 {selectedDateLabel} 训练详情 →
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
      ) : (
        <View style={styles.exercisesRoot}>
          <ExerciseFilterBar
            query={query}
            onQueryChange={setQuery}
            muscleGroup={muscleFilter}
            onMuscleGroupChange={setMuscleFilter}
          />
          <View style={styles.onlyTrainedRow}>
            <Pressable
              onPress={() => setOnlyTrained((value) => !value)}
              accessibilityRole="switch"
              accessibilityState={{ checked: onlyTrained }}
              accessibilityLabel="仅看已练过"
              style={({ pressed }) => [
                styles.onlyTrainedChip,
                onlyTrained && styles.onlyTrainedChipActive,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.onlyTrainedLabel,
                  onlyTrained && styles.onlyTrainedLabelActive,
                ]}
              >
                {onlyTrained ? '仅看已练过：开' : '仅看已练过：关'}
              </Text>
            </Pressable>
          </View>
          <View style={styles.countRow}>
            <Text style={styles.countLabel}>
              共 {filteredSummaries.length} 个动作
            </Text>
            <Text style={styles.countHint}>点击查看曲线与 PR</Text>
          </View>

          {exercisesError ? (
            <View style={styles.exercisesErrorWrap}>
              <ErrorCard message={exercisesError} onRetry={retry} />
            </View>
          ) : exercisesLoading && summaries.length === 0 ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.loadingLabel}>正在读取动作统计…</Text>
            </View>
          ) : (
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={[
                styles.exerciseListContent,
                { paddingBottom: contentBottomPadding },
              ]}
              keyboardShouldPersistTaps="handled"
            >
              {filteredSummaries.length === 0 ? (
                onlyTrained ? (
                  <EmptyState
                    title="暂无已练动作"
                    body="当前筛选下还没有练过的动作，可显示全部动作查看。"
                    action={
                      <SecondaryButton
                        label="显示全部动作"
                        onPress={() => setOnlyTrained(false)}
                      />
                    }
                  />
                ) : (
                  <EmptyState
                    title="没有匹配的动作"
                    body="换个关键词，或切换肌群筛选试试。"
                    action={
                      <SecondaryButton
                        label="清空筛选"
                        onPress={() => {
                          setQuery('');
                          setMuscleFilter('全部');
                        }}
                      />
                    }
                  />
                )
              ) : groupedMode ? (
                groupedSummaries.map((group) => {
                  const expanded =
                    expandedMuscleGroups[group.muscleGroup] === true;
                  const token = getMuscleColor(group.muscleGroup);
                  return (
                    <View
                      key={group.muscleGroup}
                      style={styles.muscleGroupSection}
                    >
                      <Pressable
                        onPress={() => toggleMuscleGroup(group.muscleGroup)}
                        accessibilityRole="button"
                        accessibilityState={{ expanded }}
                        accessibilityLabel={`${group.muscleGroup}，已练 ${group.trainedCount} / ${group.totalCount} 个动作`}
                        style={({ pressed }) => [
                          styles.muscleGroupHeader,
                          pressed && styles.pressed,
                        ]}
                      >
                        <View
                          style={[
                            styles.muscleGroupSwatch,
                            {
                              backgroundColor: token.bg,
                              borderColor: token.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.muscleGroupSwatchLabel,
                              { color: token.text },
                            ]}
                            numberOfLines={1}
                          >
                            {token.shortLabel}
                          </Text>
                        </View>
                        <View style={styles.muscleGroupText}>
                          <Text style={styles.muscleGroupName}>
                            {group.muscleGroup}
                          </Text>
                          <Text style={styles.muscleGroupMeta}>
                            已练 {group.trainedCount} / {group.totalCount}
                          </Text>
                        </View>
                        <Text style={styles.muscleGroupArrow}>
                          {expanded ? '▾' : '▸'}
                        </Text>
                      </Pressable>
                      {expanded
                        ? group.items.map((item) => (
                            <ExerciseCurveCard
                              key={item.exercise.id}
                              item={item}
                              onPress={() =>
                                router.push(
                                  `/stats/exercise/${item.exercise.id}`
                                )
                              }
                            />
                          ))
                        : null}
                    </View>
                  );
                })
              ) : (
                filteredSummaries.map((item) => (
                  <ExerciseCurveCard
                    key={item.exercise.id}
                    item={item}
                    onPress={() =>
                      router.push(`/stats/exercise/${item.exercise.id}`)
                    }
                  />
                ))
              )}
            </ScrollView>
          )}
        </View>
      )}

    </Screen>
  );
}

export default function StatsScreen() {
  return <StatsScreenContent />;
}

const styles = StyleSheet.create({
  tabsWrapper: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    padding: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabButtonSelected: {
    backgroundColor: colors.accent,
  },
  tabLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  tabLabelSelected: {
    color: colors.surface,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 2,
    paddingTop: spacing.xs,
    gap: spacing.sm,
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  monthBarCompact: {
    gap: spacing.xs,
  },
  monthNavButton: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthNavGlyph: {
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '800',
    color: colors.text,
  },
  monthTitle: {
    flex: 1,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  todayButton: {
    minHeight: 48,
    minWidth: 64,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  summaryStat: {
    flex: 1,
  },
  summaryLabel: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.text,
  },
  summaryValue: {
    marginTop: 2,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  summaryUnit: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textMuted,
  },
  summaryStrip: {
    marginHorizontal: spacing.xs,
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryStripText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  summaryStripValue: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  dayDetailButton: {
    marginHorizontal: spacing.xs,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayDetailButtonLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
  },
  calendarCard: {
    paddingHorizontal: 0,
    paddingVertical: spacing.xs,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    gap: spacing.xs,
  },
  weekdayRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  weekdayLabel: {
    width: '14.2857%',
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '800',
    color: colors.textMuted,
  },
  calendarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCellSlot: {
    width: '14.2857%',
    paddingVertical: 2,
    paddingHorizontal: 1,
  },
  dayCellSlotCompact: {
    paddingHorizontal: 0,
  },
  dayCell: {
    minHeight: 84,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 5,
    paddingHorizontal: 1,
    paddingBottom: 4,
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surface,
  },
  dayCellCompact: {
    paddingHorizontal: 0,
  },
  dayCellTraining: {
    backgroundColor: '#F5F5F0',
  },
  dayCellToday: {
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
  },
  dayCellSelected: {
    borderWidth: 2,
    borderColor: colors.accent,
  },
  dayLabel: {
    fontSize: 16,
    lineHeight: 19,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  dayLabelTraining: {
    color: colors.accent,
  },
  daySwatches: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 1,
  },
  daySwatchesCompact: {
    gap: 0,
  },
  daySwatch: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 0,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  daySwatchLabel: {
    fontSize: 15,
    lineHeight: 18,
    fontWeight: '800',
  },
  daySwatchMore: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.borderStrong,
  },
  daySwatchMoreLabel: {
    color: colors.textMuted,
  },
  inlineLoading: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xxl,
  },
  loadingLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textMuted,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  daySection: {
    gap: spacing.sm,
  },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  dayDateTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '800',
    color: colors.text,
  },
  dayCountLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  sessionList: {
    gap: spacing.md,
  },
  sessionCard: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    gap: spacing.md,
  },
  sessionCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sessionTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 19,
    lineHeight: 26,
    fontWeight: '800',
    color: colors.text,
  },
  sessionTags: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  sessionPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  sessionPillActive: {
    backgroundColor: colors.warmupSoft,
  },
  sessionPillAccent: {
    backgroundColor: colors.accentSoft,
  },
  sessionPillLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textMuted,
  },
  sessionPillLabelActive: {
    color: colors.warmup,
  },
  sessionPillLabelAccent: {
    color: colors.accent,
  },
  sessionMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.lg,
  },
  sessionMeta: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  sessionDuration: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  muscleTagsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  muscleTagsLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textMuted,
  },
  muscleTags: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  musclePill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  musclePillLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
  },
  reviewBar: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewHint: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.surface,
    textAlign: 'center',
  },
  exercisesRoot: {
    flex: 1,
  },
  countRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  countLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  countHint: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
  },
  onlyTrainedRow: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    flexDirection: 'row',
  },
  onlyTrainedChip: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlyTrainedChipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  onlyTrainedLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textMuted,
  },
  onlyTrainedLabelActive: {
    color: colors.accent,
  },
  muscleGroupSection: {
    gap: spacing.sm,
  },
  muscleGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  muscleGroupSwatch: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  muscleGroupSwatchLabel: {
    fontSize: 19,
    fontWeight: '800',
  },
  muscleGroupText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  muscleGroupName: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '800',
    color: colors.text,
  },
  muscleGroupMeta: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  muscleGroupArrow: {
    fontSize: 22,
    lineHeight: 26,
    fontWeight: '800',
    color: colors.textMuted,
  },
  exerciseListContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  exerciseCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 80,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  exerciseText: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  exerciseName: {
    fontSize: 18,
    lineHeight: 26,
    fontWeight: '800',
    color: colors.text,
  },
  exerciseMeta: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
    color: colors.textMuted,
  },
  exercisePr: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  exerciseRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  exercisesErrorWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  unilateralPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
  },
  unilateralPillLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.accent,
  },
  chevron: {
    fontSize: 26,
    fontWeight: '800',
    color: colors.textMuted,
  },
  errorCard: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  errorText: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.danger,
  },
  pressed: {
    opacity: 0.6,
  },
});
