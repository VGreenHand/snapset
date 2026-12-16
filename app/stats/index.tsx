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
  getDaySessionSummaries,
  getMonthlyCalendar,
  listExercisesWithPRSummary,
  type DaySessionSummary,
  type ExerciseWithPRSummary,
  type MonthlyCalendarDay,
} from '../../src/db/repositories/statsRepo';
import type { ExercisePRs } from '../../src/domain/stats';
import type { TrackingType } from '../../src/types/domain';
import { ExerciseFilterBar } from '../../src/ui/ExerciseFilterBar';
import {
  EmptyState,
  Screen,
  SecondaryButton,
  SectionTitle,
  StatBlock,
  Tag,
  TopBar,
} from '../../src/ui/components';
import {
  formatClock,
  formatKg,
  formatSessionDate,
  trackingTypeLabel,
  type MuscleFilter,
} from '../../src/ui/format';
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

function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.errorCard}>
      <Text style={styles.errorText}>{message}</Text>
      <SecondaryButton label="重试" onPress={onRetry} />
    </View>
  );
}

/**
 * 统计页：训练日历（按月聚合 + 选中日期训练日志卡片）与动作曲线列表。
 * 页面只读本地 SQLite；断网、未登录、服务端停机时仍可完整使用。
 */
export default function StatsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [activeTab, setActiveTab] = useState<StatsTab>('calendar');
  const todayDate = useMemo(() => toLocalDateString(new Date()), []);
  const [visibleMonth, setVisibleMonth] = useState(() => todayDate.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState(todayDate);
  const [refreshTick, setRefreshTick] = useState(0);
  const mountedRef = useRef(false);

  const [monthDays, setMonthDays] = useState<MonthlyCalendarDay[]>([]);
  const [monthLoading, setMonthLoading] = useState(true);
  const [monthError, setMonthError] = useState<string | null>(null);

  const [daySessions, setDaySessions] = useState<DaySessionSummary[]>([]);
  const [dayLoading, setDayLoading] = useState(true);
  const [dayError, setDayError] = useState<string | null>(null);

  const [summaries, setSummaries] = useState<ExerciseWithPRSummary[]>([]);
  const [exercisesLoading, setExercisesLoading] = useState(true);
  const [exercisesError, setExercisesError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleFilter>('全部');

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
    let cancelled = false;
    setDaySessions([]);
    setDayLoading(true);
    setDayError(null);
    void (async () => {
      try {
        const db = await getDatabase();
        const sessions = await getDaySessionSummaries(db, selectedDate);
        if (!cancelled) {
          setDaySessions(sessions);
        }
      } catch {
        if (!cancelled) {
          setDayError('读取当日训练日志失败，请稍后重试。');
        }
      } finally {
        if (!cancelled) {
          setDayLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedDate, refreshTick]);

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

  const filteredSummaries = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return summaries.filter(({ exercise }) => {
      if (muscleFilter !== '全部' && exercise.muscleGroup !== muscleFilter) {
        return false;
      }
      if (keyword.length === 0) {
        return true;
      }
      return exercise.name.toLowerCase().includes(keyword);
    });
  }, [muscleFilter, query, summaries]);

  const changeMonth = (deltaMonths: number) => {
    const nextMonth = shiftYearMonth(visibleMonth, deltaMonths);
    setVisibleMonth(nextMonth);
    const today = toLocalDateString(new Date());
    if (today.startsWith(nextMonth)) {
      setSelectedDate(today);
    } else {
      setSelectedDate(`${nextMonth}-01`);
    }
  };

  const goToday = () => {
    const today = toLocalDateString(new Date());
    setVisibleMonth(today.slice(0, 7));
    setSelectedDate(today);
  };

  const monthTitle = `${monthGrid.year}年${String(monthGrid.month).padStart(2, '0')}月`;
  const contentBottomPadding = Math.max(insets.bottom, spacing.xxl);

  return (
    <Screen>
      <TopBar
        title="统计"
        subtitle="训练日历 · 动作曲线与 PR"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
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
          <View style={styles.monthBar}>
            <Pressable
              onPress={() => changeMonth(-1)}
              accessibilityRole="button"
              accessibilityLabel="上一个月"
              style={({ pressed }) => [styles.monthNavButton, pressed && styles.pressed]}
            >
              <Text style={styles.monthNavGlyph}>‹</Text>
            </Pressable>
            <Text style={styles.monthTitle}>{monthTitle}</Text>
            <Pressable
              onPress={() => changeMonth(1)}
              accessibilityRole="button"
              accessibilityLabel="下一个月"
              style={({ pressed }) => [styles.monthNavButton, pressed && styles.pressed]}
            >
              <Text style={styles.monthNavGlyph}>›</Text>
            </Pressable>
            <Pressable
              onPress={goToday}
              accessibilityRole="button"
              accessibilityLabel="回到今天"
              style={({ pressed }) => [styles.todayButton, pressed && styles.pressed]}
            >
              <Text style={styles.todayLabel}>今天</Text>
            </Pressable>
          </View>

          <View style={styles.summaryCard}>
            <StatBlock
              label="训练天数"
              value={String(monthSummary.trainingDays)}
              unit="天"
            />
            <StatBlock
              label="正式组数"
              value={String(monthSummary.workingSets)}
              unit="组"
            />
            <StatBlock
              label="总容量"
              value={formatKg(monthSummary.volume)}
              unit="kg"
            />
          </View>

          <View style={styles.calendarCard}>
            <View style={styles.weekdayRow}>
              {WEEKDAY_LABELS.map((label) => (
                <Text key={label} style={styles.weekdayLabel}>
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
                  const hasTraining =
                    (monthDayByDate.get(dateKey)?.sessionCount ?? 0) > 0;
                  const isToday = dateKey === todayDate;
                  const isSelected = dateKey === selectedDate;
                  return (
                    <View key={dateKey} style={styles.dayCellSlot}>
                      <Pressable
                        onPress={() => setSelectedDate(dateKey)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        accessibilityLabel={`${monthGrid.year}年${monthGrid.month}月${dayNumber}日${
                          hasTraining ? '，有训练' : ''
                        }${isToday ? '，今天' : ''}${isSelected ? '，已选中' : ''}`}
                        style={({ pressed }) => [
                          styles.dayCell,
                          hasTraining && styles.dayCellTraining,
                          isToday && styles.dayCellToday,
                          isSelected && styles.dayCellSelected,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.dayLabel,
                            hasTraining && styles.dayLabelTraining,
                            isSelected && styles.dayLabelSelected,
                          ]}
                        >
                          {dayNumber}
                        </Text>
                        {hasTraining ? (
                          <View
                            style={[
                              styles.dayDot,
                              isSelected && styles.dayDotSelected,
                            ]}
                          />
                        ) : (
                          <View style={styles.dayDotPlaceholder} />
                        )}
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          <View style={styles.daySection}>
            <SectionTitle
              right={
                <Text style={styles.dayCountLabel}>
                  {dayLoading ? '…' : `${daySessions.length} 场`}
                </Text>
              }
            >
              {formatSessionDate(selectedDate)}
            </SectionTitle>

            {dayError ? (
              <ErrorCard message={dayError} onRetry={retry} />
            ) : dayLoading ? (
              <View style={styles.inlineLoading}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.loadingLabel}>正在读取训练日志…</Text>
              </View>
            ) : daySessions.length === 0 ? (
              <EmptyState
                title="这一天没有训练日志"
                body="点日历上的绿点日期，或切换月份查看其他训练。"
              />
            ) : (
              <View style={styles.sessionList}>
                {daySessions.map((session) => (
                  <Pressable
                    key={session.sessionId}
                    onPress={() => router.push(`/workout/${session.sessionId}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`复盘训练日志：${session.title}`}
                    style={({ pressed }) => [
                      styles.sessionCard,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.sessionCardHeader}>
                      <Text style={styles.sessionTitle} numberOfLines={1}>
                        {session.title}
                      </Text>
                      <View style={styles.sessionTags}>
                        {session.status === 'active' ? (
                          <Tag label="进行中" tone="warmup" />
                        ) : null}
                        <Tag label={session.weekTypeName} tone="accent" />
                      </View>
                    </View>
                    <View style={styles.sessionMetaRow}>
                      <Text style={styles.sessionMeta}>
                        正式组 {session.workingSetCount} 组
                      </Text>
                      <Text style={styles.sessionMeta}>
                        总容量 {formatKg(session.totalVolumeKg)} kg
                      </Text>
                    </View>
                    {session.totalDurationSeconds > 0 ? (
                      <Text style={styles.sessionDuration}>
                        总时长 {formatClock(session.totalDurationSeconds)}
                      </Text>
                    ) : null}
                    {session.exerciseNames.length > 0 ? (
                      <View style={styles.exerciseTags}>
                        {session.exerciseNames.map((name, index) => (
                          <Tag
                            key={`${session.sessionId}-${name}-${index}`}
                            label={name}
                          />
                        ))}
                      </View>
                    ) : null}
                    <Text style={styles.reviewHint}>点击卡片复盘 →</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        </ScrollView>
      ) : (
        <View style={styles.exercisesRoot}>
          <ExerciseFilterBar
            query={query}
            onQueryChange={setQuery}
            muscleGroup={muscleFilter}
            onMuscleGroupChange={setMuscleFilter}
          />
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
              ) : (
                filteredSummaries.map((item) => (
                  <Pressable
                    key={item.exercise.id}
                    onPress={() =>
                      router.push(`/stats/exercise/${item.exercise.id}`)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`查看${item.exercise.name}的动作曲线与 PR`}
                    style={({ pressed }) => [
                      styles.exerciseCard,
                      pressed && styles.pressed,
                    ]}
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
                        <Tag label="单侧动作" tone="accent" />
                      ) : null}
                      <Text style={styles.chevron}>›</Text>
                    </View>
                  </Pressable>
                ))
              )}
            </ScrollView>
          )}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  tabsWrapper: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    padding: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabButton: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabButtonSelected: {
    backgroundColor: colors.accent,
  },
  tabLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textMuted,
  },
  tabLabelSelected: {
    color: colors.surface,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.lg,
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  monthNavButton: {
    width: MIN_TOUCH_SIZE,
    height: MIN_TOUCH_SIZE,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthNavGlyph: {
    fontSize: 24,
    lineHeight: 28,
    fontWeight: '600',
    color: colors.text,
  },
  monthTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  todayButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 56,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.accent,
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  calendarCard: {
    padding: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  weekdayRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  weekdayLabel: {
    width: '14.2857%',
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
  },
  calendarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCellSlot: {
    width: '14.2857%',
    padding: 2,
  },
  dayCell: {
    minHeight: 46,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surface,
  },
  dayCellTraining: {
    backgroundColor: colors.accentSoft,
  },
  dayCellToday: {
    borderWidth: 1.5,
    borderColor: colors.accent,
  },
  dayCellSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  dayLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  dayLabelTraining: {
    fontWeight: '800',
    color: colors.accent,
  },
  dayLabelSelected: {
    color: colors.surface,
  },
  dayDot: {
    width: 5,
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  dayDotSelected: {
    backgroundColor: colors.surface,
  },
  dayDotPlaceholder: {
    width: 5,
    height: 5,
  },
  inlineLoading: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xxl,
  },
  loadingLabel: {
    fontSize: 14,
    color: colors.textMuted,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  daySection: {
    gap: spacing.xs,
  },
  dayCountLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  sessionList: {
    gap: spacing.sm,
  },
  sessionCard: {
    padding: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  sessionCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sessionTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
  },
  sessionTags: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  sessionMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  sessionMeta: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  sessionDuration: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  exerciseTags: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  reviewHint: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
    textAlign: 'right',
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
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  countHint: {
    fontSize: 12,
    color: colors.textFaint,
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
    minHeight: 68,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  exerciseText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  exerciseName: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  exerciseMeta: {
    fontSize: 13,
    color: colors.textMuted,
  },
  exercisePr: {
    fontSize: 12,
    fontWeight: '700',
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
  chevron: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.textFaint,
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
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.danger,
  },
  pressed: {
    opacity: 0.6,
  },
});
