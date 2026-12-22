import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { SessionStats } from '../domain/workout';
import type { SessionReview } from '../db/repositories/sessionRepo';
import type { Exercise, WorkoutSet } from '../types/domain';
import {
  EmptyState,
  PrimaryButton,
  Screen,
  StatBlock,
  Tag,
  TopBar,
} from './components';
import {
  formatClock,
  formatKg,
  formatSessionDate,
  formatSessionDuration,
  trackingTypeLabel,
} from './format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

export interface HistoryExerciseGroup {
  exerciseId: string;
  exercise: Exercise | null;
  sets: WorkoutSet[];
}

/** 历史复盘里的次数文案：单侧动作区分每侧 / 左右分别填写 */
export function formatHistoryReps(
  set: Pick<WorkoutSet, 'reps' | 'repsLeft' | 'repsRight'>,
  isUnilateral: boolean
): string {
  if (isUnilateral && (set.repsLeft != null || set.repsRight != null)) {
    return `左 ${formatKg(set.repsLeft ?? 0)} / 右 ${formatKg(
      set.repsRight ?? 0
    )} 次`;
  }
  if (set.reps == null) {
    return '—';
  }
  return isUnilateral
    ? `${formatKg(set.reps)} 次/侧`
    : `${formatKg(set.reps)} 次`;
}

/** 历史复盘里的单个训练组展示：按记录方式区分重量 / 助力 / 计时 */
export function formatHistorySetValue(
  set: WorkoutSet,
  exercise: Exercise | null
): string {
  const trackingType = exercise?.trackingType ?? 'weight_reps';
  const isUnilateral = exercise?.isUnilateral ?? false;
  if (trackingType === 'duration') {
    return set.durationSeconds == null
      ? '时长待记录'
      : formatClock(set.durationSeconds);
  }
  const reps = formatHistoryReps(set, isUnilateral);
  if (trackingType === 'assist_reps') {
    const assist =
      set.assistWeightKg == null
        ? '助力待记录'
        : `助力 ${formatKg(set.assistWeightKg)} kg`;
    return `${assist} × ${reps}`;
  }
  const weight =
    set.weightKg == null
      ? '重量待记录'
      : set.weightKg === 0
        ? '自重'
        : `${formatKg(set.weightKg)} kg`;
  return `${weight} × ${reps}`;
}

/** 按动作聚合历史训练组：动作顺序优先取当日快照 position */
export function buildHistoryGroups(
  review: SessionReview
): HistoryExerciseGroup[] {
  const exerciseById = new Map(
    review.exercises.map((exercise) => [exercise.id, exercise])
  );
  const positionByExerciseId = new Map<string, number>();
  for (const sessionExercise of review.sessionExercises) {
    if (!positionByExerciseId.has(sessionExercise.exerciseId)) {
      positionByExerciseId.set(
        sessionExercise.exerciseId,
        sessionExercise.position
      );
    }
  }

  const setsByExerciseId = new Map<string, WorkoutSet[]>();
  for (const set of review.sets) {
    if (set.isCompleted !== true) {
      continue;
    }
    const list = setsByExerciseId.get(set.exerciseId);
    if (list) {
      list.push(set);
    } else {
      setsByExerciseId.set(set.exerciseId, [set]);
    }
  }

  return [...setsByExerciseId.entries()]
    .map(([exerciseId, sets]) => ({
      exerciseId,
      exercise: exerciseById.get(exerciseId) ?? null,
      sets: [...sets].sort(
        (left, right) =>
          left.setIndex - right.setIndex ||
          left.createdAt.localeCompare(right.createdAt)
      ),
      position:
        positionByExerciseId.get(exerciseId) ??
        1_000_000 + (sets[0]?.setIndex ?? 0),
    }))
    .sort(
      (left, right) =>
        left.position - right.position ||
        (left.exercise?.name ?? '').localeCompare(right.exercise?.name ?? '')
    );
}

export interface WorkoutHistoryReviewProps {
  routeId: string | undefined;
  history: SessionReview | null;
  historyLoading: boolean;
  historyLoadedId: string | null;
  historyError: string | null;
  historyStats: SessionStats | null;
  historyGroups: HistoryExerciseGroup[];
  historyWeekTypeName: string | null;
  deletingHistory: boolean;
  onBack: () => void;
  onRetry: () => void;
  onDeleteHistory: () => void;
}

/** 历史 / 已完成训练日志的只读复盘视图 */
export function WorkoutHistoryReview({
  routeId,
  history,
  historyLoading,
  historyLoadedId,
  historyError,
  historyStats,
  historyGroups,
  historyWeekTypeName,
  deletingHistory,
  onBack,
  onRetry,
  onDeleteHistory,
}: WorkoutHistoryReviewProps) {
  if (historyLoading || historyLoadedId !== routeId) {
    return (
      <Screen>
        <TopBar title="训练日志" subtitle="只读复盘" onBack={onBack} />
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在读取训练日志…</Text>
        </View>
      </Screen>
    );
  }

  if (historyError) {
    return (
      <Screen>
        <TopBar title="训练日志" subtitle="只读复盘" onBack={onBack} />
        <EmptyState
          title="读取失败"
          body={historyError}
          action={<PrimaryButton label="重试" onPress={onRetry} />}
        />
      </Screen>
    );
  }

  if (!history) {
    return (
      <Screen>
        <TopBar title="训练日志" subtitle="只读复盘" onBack={onBack} />
        <EmptyState
          title="没有找到这份训练日志"
          body="它可能已被删除，或链接已经失效。"
          action={<PrimaryButton label="返回" onPress={onBack} />}
        />
      </Screen>
    );
  }

  const session = history.session;
  return (
    <Screen>
      <TopBar
        title={session.title?.trim() || '训练日志'}
        subtitle={`${formatSessionDate(session.localDate)} · ${
          session.status === 'done' ? '已完成' : '历史训练日志'
        }`}
        onBack={onBack}
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.historyHeaderCard}>
          <View style={styles.historyTags}>
            <Tag label="只读复盘" tone="accent" />
            {session.status === 'done' ? (
              <Tag label="已完成" tone="done" />
            ) : null}
            {historyWeekTypeName ? (
              <Tag label={historyWeekTypeName} tone="accent" />
            ) : null}
            {session.planId ? <Tag label="训练计划" /> : null}
          </View>
          {session.note?.trim() ? (
            <Text style={styles.historyNote}>{session.note.trim()}</Text>
          ) : null}
        </View>

        <View style={styles.historySummaryCard}>
          <StatBlock
            label="总容量"
            value={formatKg(historyStats?.totalVolumeKg ?? 0)}
            unit="kg"
          />
          <View style={styles.statDivider} />
          <StatBlock
            label="完成正式组"
            value={String(historyStats?.normalSetCount ?? 0)}
            unit="组"
          />
          <View style={styles.statDivider} />
          <StatBlock
            label="时长"
            value={formatSessionDuration(session.startedAt, session.endedAt)}
          />
        </View>
        <Text style={styles.historyWarmupMeta}>
          {`热身组 ${historyStats?.warmupSetCount ?? 0} 组 · 不计入正式组与总容量`}
        </Text>

        <View style={styles.historyGroupList}>
          {historyGroups.length === 0 ? (
            <EmptyState
              title="这份训练日志还没有训练组"
              body="当时可能只开了训练日志，没有记录任何训练组。"
            />
          ) : (
            historyGroups.map((group) => {
              const exercise = group.exercise;
              const normalCount = group.sets.filter(
                (set) => set.setType === 'normal'
              ).length;
              const warmupCount = group.sets.length - normalCount;
              let normalNumber = 0;
              return (
                <View key={group.exerciseId} style={styles.historyGroupCard}>
                  <View style={styles.historyGroupHeader}>
                    <View style={styles.historyGroupText}>
                      <Text style={styles.historyExerciseName}>
                        {exercise?.name ?? '动作信息缺失'}
                      </Text>
                      <Text style={styles.historyExerciseMeta}>
                        {exercise
                          ? `${exercise.muscleGroup} · ${trackingTypeLabel(
                              exercise.trackingType
                            )}`
                          : '历史动作已不可用'}
                      </Text>
                    </View>
                    <View style={styles.historyGroupTags}>
                      {exercise?.isUnilateral ? (
                        <Tag label="单侧动作" tone="accent" />
                      ) : null}
                      <Tag label={`正式组 ${normalCount} 组`} />
                      {warmupCount > 0 ? (
                        <Tag label={`热身组 ${warmupCount} 组`} tone="warmup" />
                      ) : null}
                    </View>
                  </View>

                  <View style={styles.historySetList}>
                    {group.sets.map((set) => {
                      const isWarmup = set.setType === 'warmup';
                      if (!isWarmup) {
                        normalNumber += 1;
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
                            style={[
                              styles.historySetBadge,
                              isWarmup && styles.historySetBadgeWarmup,
                            ]}
                          >
                            <Text
                              style={[
                                styles.historySetBadgeLabel,
                                isWarmup && styles.historySetBadgeLabelWarmup,
                              ]}
                            >
                              {isWarmup ? 'W' : normalNumber}
                            </Text>
                          </View>
                          <View style={styles.historySetText}>
                            <Text
                              style={[
                                styles.historySetValue,
                                isWarmup && styles.historySetValueWarmup,
                              ]}
                            >
                              {formatHistorySetValue(set, exercise)}
                            </Text>
                            <Text style={styles.historySetMeta}>
                              {isWarmup
                                ? '热身组 · 不计入统计'
                                : `正式组${
                                    exercise?.isUnilateral ? ' · 单侧' : ''
                                  }`}
                            </Text>
                          </View>
                          <Tag
                            label={set.isCompleted ? '已完成' : '未完成'}
                            tone={set.isCompleted ? 'done' : 'neutral'}
                          />
                        </View>
                      );
                    })}
                  </View>
                </View>
              );
            })
          )}
        </View>

        <Pressable
          onPress={onDeleteHistory}
          disabled={deletingHistory}
          accessibilityRole="button"
          accessibilityLabel="删除训练日志"
          accessibilityState={{
            disabled: deletingHistory,
            busy: deletingHistory,
          }}
          style={({ pressed }) => [
            styles.deleteHistoryButton,
            pressed && !deletingHistory && styles.pressed,
            deletingHistory && styles.disabled,
          ]}
        >
          <Text style={styles.deleteHistoryLabel}>
            {deletingHistory ? '删除中…' : '删除训练日志'}
          </Text>
        </Pressable>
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
  },
  loadingLabel: {
    fontSize: 14,
    color: colors.textMuted,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  historyHeaderCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  historyTags: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  historyNote: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textMuted,
  },
  historySummaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  statDivider: {
    width: 1,
    height: 36,
    backgroundColor: colors.border,
    marginHorizontal: spacing.sm,
  },
  historyWarmupMeta: {
    marginTop: -spacing.sm,
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
  },
  historyGroupList: {
    gap: spacing.md,
  },
  historyGroupCard: {
    padding: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  historyGroupHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  historyGroupText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  historyExerciseName: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  historyExerciseMeta: {
    fontSize: 13,
    color: colors.textMuted,
  },
  historyGroupTags: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing.xs,
  },
  historySetList: {
    gap: spacing.xs,
  },
  historySetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.background,
  },
  historySetRowWarmup: {
    backgroundColor: colors.surfaceMuted,
  },
  historySetBadge: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historySetBadgeWarmup: {
    backgroundColor: colors.warmup,
  },
  historySetBadgeLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  historySetBadgeLabelWarmup: {
    color: colors.surface,
  },
  historySetText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  historySetValue: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  historySetValueWarmup: {
    color: colors.textMuted,
  },
  historySetMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textFaint,
  },
  deleteHistoryButton: {
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.lg,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteHistoryLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.danger,
  },
  pressed: {
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.5,
  },
});
