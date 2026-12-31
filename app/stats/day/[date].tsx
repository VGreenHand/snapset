import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getDatabase } from '../../../src/db/database';
import { softDeleteSession } from '../../../src/db/repositories/sessionRepo';
import {
  getDaySessionSummaries,
  type DaySessionSummary,
} from '../../../src/db/repositories/statsRepo';
import { SwipeableRow } from '../../../src/ui/SwipeableRow';
import {
  EmptyState,
  Screen,
  SecondaryButton,
  TopBar,
} from '../../../src/ui/components';
import {
  formatClock,
  formatKg,
  formatSessionDate,
} from '../../../src/ui/format';
import { getMuscleColor, isMuscleGroup } from '../../../src/ui/muscleColors';
import { colors, radius, spacing } from '../../../src/ui/theme';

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
 * 单日训练记录页：展示指定日期的全部训练场次摘要，点击卡片进入只读复盘页。
 * 页面只读本地 SQLite，每次聚焦刷新当天记录。
 */
export default function DayStatsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ date?: string | string[] }>();
  const date = useMemo(() => {
    const raw = params.date;
    return Array.isArray(raw) ? raw[0] ?? '' : raw ?? '';
  }, [params.date]);

  const [sessions, setSessions] = useState<DaySessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const goBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/stats');
    }
  }, [router]);

  useFocusEffect(
    useCallback(() => {
      // reloadTick 用于用户点击「重试」时主动触发重新读取
      void reloadTick;
      let cancelled = false;
      setLoading(true);
      setError(null);
      void (async () => {
        try {
          const db = await getDatabase();
          const items = await getDaySessionSummaries(db, date);
          if (!cancelled) {
            setSessions(items);
          }
        } catch {
          if (!cancelled) {
            setSessions([]);
            setError('读取当日训练记录失败，请稍后重试。');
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
    }, [date, reloadTick])
  );

  const daySummary = useMemo(() => {
    let workingSets = 0;
    let volume = 0;
    for (const session of sessions) {
      workingSets += session.workingSetCount;
      volume += session.totalVolumeKg;
    }
    return {
      sessionCount: sessions.length,
      workingSets,
      volume,
    };
  }, [sessions]);

  const retry = useCallback(() => {
    setReloadTick((tick) => tick + 1);
  }, []);

  const confirmDeleteSession = useCallback((sessionId: string) => {
    Alert.alert(
      '删除训练日志',
      '删除后该场训练记录将从统计与历史中移除，确定删除吗？',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认删除',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await softDeleteSession(sessionId);
                setReloadTick((tick) => tick + 1);
              } catch {
                Alert.alert('操作失败', '删除训练日志失败，请稍后重试。');
              }
            })();
          },
        },
      ]
    );
  }, []);

  const contentBottomPadding = Math.max(insets.bottom, spacing.xxl);
  const formattedDate = formatSessionDate(date);

  return (
    <Screen>
      <TopBar
        title={`${formattedDate} · 当日训练记录`}
        onBack={goBack}
      />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在读取当日训练记录…</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <EmptyState
            title="读取失败"
            body={error}
            action={<SecondaryButton label="重试" onPress={retry} />}
          />
        </View>
      ) : sessions.length === 0 ? (
        <View style={styles.center}>
          <EmptyState
            title="这一天还没有训练记录"
            body="返回训练日历，选择有训练记录的日期查看复盘。"
            action={<SecondaryButton label="返回统计" onPress={goBack} />}
          />
        </View>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: contentBottomPadding },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.summaryCard}>
            <SummaryStat
              label="训练场次"
              value={String(daySummary.sessionCount)}
              unit="场"
            />
            <SummaryStat
              label="正式组总数"
              value={String(daySummary.workingSets)}
              unit="组"
            />
            <SummaryStat
              label="总容量"
              value={formatKg(daySummary.volume)}
              unit="kg"
            />
          </View>

          <Text style={styles.swipeHint}>左滑单场记录可快捷编辑或删除</Text>

          <View style={styles.sessionList}>
            {sessions.map((session, index) => {
              const muscleGroups = Array.from(
                new Set(session.mainMuscleGroups.filter(isMuscleGroup))
              );
              const title = session.planName?.trim() || '自由训练';
              const isActive = session.status === 'active';
              return (
                <SwipeableRow
                  key={session.sessionId}
                  disabled={isActive}
                  borderRadius={radius.xl}
                  actions={[
                    {
                      key: 'edit',
                      label: '编辑',
                      tone: 'accent',
                      testID: `swipe-edit-${session.sessionId}`,
                      onPress: () =>
                        router.push(`/workout/${session.sessionId}?edit=1`),
                    },
                    {
                      key: 'delete',
                      label: '删除',
                      tone: 'danger',
                      testID: `swipe-delete-${session.sessionId}`,
                      onPress: () => confirmDeleteSession(session.sessionId),
                    },
                  ]}
                >
                  <Pressable
                    onPress={() => router.push(`/workout/${session.sessionId}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`查看复盘：${title}`}
                    style={({ pressed }) => [
                      styles.sessionCard,
                      pressed && styles.pressed,
                    ]}
                  >
                  <View style={styles.sessionHeader}>
                    <Text style={styles.sessionIndex}>第 {index + 1} 场</Text>
                    {session.status === 'active' ? (
                      <View style={[styles.sessionPill, styles.sessionPillActive]}>
                        <Text
                          style={[
                            styles.sessionPillLabel,
                            styles.sessionPillLabelActive,
                          ]}
                        >
                          进行中
                        </Text>
                      </View>
                    ) : null}
                    <View style={[styles.sessionPill, styles.sessionPillAccent]}>
                      <Text
                        style={[
                          styles.sessionPillLabel,
                          styles.sessionPillLabelAccent,
                        ]}
                      >
                        {session.weekTypeName}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.sessionTitle} numberOfLines={2}>
                    {title}
                  </Text>

                  {muscleGroups.length > 0 ? (
                    <View style={styles.muscleRow}>
                      {muscleGroups.map((group) => {
                        const token = getMuscleColor(group);
                        return (
                          <View
                            key={group}
                            style={[
                              styles.muscleBlock,
                              {
                                backgroundColor: token.bg,
                                borderColor: token.border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.muscleBlockLabel,
                                { color: token.text },
                              ]}
                            >
                              {group}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  ) : null}

                  <View style={styles.sessionMetaRow}>
                    <Text style={styles.sessionMeta}>
                      正式组 {session.workingSetCount} 组
                    </Text>
                    <Text style={styles.sessionMeta}>
                      总容量 {formatKg(session.totalVolumeKg)} kg
                    </Text>
                    <Text style={styles.sessionMeta}>
                      时长{' '}
                      {session.totalDurationSeconds > 0
                        ? formatClock(session.totalDurationSeconds)
                        : '—'}
                    </Text>
                  </View>

                  {session.exerciseNames.length > 0 ? (
                    <Text style={styles.sessionExercises} numberOfLines={2}>
                      {session.exerciseNames.join(' · ')}
                    </Text>
                  ) : null}

                  <Text style={styles.reviewHint}>点击查看复盘 →</Text>
                  </Pressable>
                </SwipeableRow>
              );
            })}
          </View>
        </ScrollView>
      )}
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
    fontSize: 16,
    fontWeight: '600',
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
  sessionList: {
    gap: spacing.md,
  },
  swipeHint: {
    marginBottom: -spacing.sm,
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
  },
  sessionCard: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    gap: spacing.sm,
  },
  sessionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  sessionIndex: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '800',
    color: colors.textMuted,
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
  sessionTitle: {
    fontSize: 24,
    lineHeight: 32,
    fontWeight: '800',
    color: colors.text,
  },
  muscleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  muscleBlock: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  muscleBlockLabel: {
    fontSize: 15,
    fontWeight: '800',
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
  sessionExercises: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textMuted,
  },
  reviewHint: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '800',
    color: colors.accent,
  },
  pressed: {
    backgroundColor: colors.surfaceMuted,
  },
});
