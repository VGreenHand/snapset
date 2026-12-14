import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { stepDuration, stepWeight } from '../domain/workout';
import type { Exercise, WorkoutSet } from '../types/domain';
import { formatClock, formatKg } from './format';
import { NumberField, Stepper, Tag } from './components';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

export type WorkoutSetPatch = Partial<
  Pick<
    WorkoutSet,
    'weightKg' | 'reps' | 'repsLeft' | 'repsRight' | 'durationSeconds' | 'assistWeightKg'
  >
>;

const WEIGHT_STEPS = [
  { label: '−5', delta: -5, accessibilityLabel: '减少 5 公斤' },
  { label: '−2.5', delta: -2.5, accessibilityLabel: '减少 2.5 公斤' },
  { label: '+2.5', delta: 2.5, accessibilityLabel: '增加 2.5 公斤' },
  { label: '+5', delta: 5, accessibilityLabel: '增加 5 公斤' },
] as const;

const DURATION_STEPS = [
  { label: '−30s', delta: -30, accessibilityLabel: '减少 30 秒' },
  { label: '−15s', delta: -15, accessibilityLabel: '减少 15 秒' },
  { label: '+15s', delta: 15, accessibilityLabel: '增加 15 秒' },
  { label: '+30s', delta: 30, accessibilityLabel: '增加 30 秒' },
] as const;

/**
 * 一个训练组：序号 / W 徽章切换热身组，按记录方式渲染步进与输入，右侧一键打勾。
 * 数字输入每次变更都交给父级落盘（persist-first）。
 */
export function SetRow({
  set,
  exercise,
  onPatch,
  onToggleWarmup,
  onComplete,
}: {
  set: WorkoutSet;
  exercise: Exercise;
  onPatch: (patch: WorkoutSetPatch) => void;
  onToggleWarmup: () => void;
  onComplete: () => void;
}) {
  const isWarmup = set.setType === 'warmup';
  const [timerStartedAt, setTimerStartedAt] = useState<number | null>(null);
  const [timerNow, setTimerNow] = useState(() => Date.now());

  useEffect(() => {
    if (timerStartedAt == null) {
      return;
    }
    const interval = setInterval(() => setTimerNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [timerStartedAt]);

  const liveSeconds =
    timerStartedAt == null
      ? null
      : Math.max(0, Math.round((timerNow - timerStartedAt) / 1000));
  const durationSeconds = liveSeconds ?? set.durationSeconds ?? 0;

  const weightKg = set.weightKg ?? 0;
  const assistWeightKg = set.assistWeightKg ?? 0;

  return (
    <View
      style={[
        styles.card,
        isWarmup && styles.cardWarmup,
        set.isCompleted && styles.cardDone,
      ]}
    >
      <View style={styles.header}>
        <Pressable
          onPress={onToggleWarmup}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={isWarmup ? '切换为正式组' : '切换为热身组'}
          accessibilityState={{ selected: isWarmup }}
          style={({ pressed }) => [
            styles.badge,
            isWarmup && styles.badgeWarmup,
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.badgeLabel, isWarmup && styles.badgeLabelWarmup]}>
            {isWarmup ? 'W' : set.setIndex}
          </Text>
        </Pressable>
        <View style={styles.headerText}>
          <Text style={styles.title}>{isWarmup ? '热身组' : `第 ${set.setIndex} 组`}</Text>
          {set.targetReps != null ? (
            <Text style={styles.targetHint}>目标 {set.targetReps} 次</Text>
          ) : null}
        </View>
        {set.isCompleted ? <Tag label="已完成" tone="done" /> : null}
        <Pressable
          onPress={onComplete}
          disabled={set.isCompleted}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={set.isCompleted ? '这一组已完成' : '完成这一组'}
          accessibilityState={{ disabled: set.isCompleted }}
          style={({ pressed }) => [
            styles.checkButton,
            set.isCompleted && styles.checkButtonDone,
            pressed && !set.isCompleted && styles.pressed,
          ]}
        >
          <Text style={[styles.checkGlyph, set.isCompleted && styles.checkGlyphDone]}>✓</Text>
        </Pressable>
      </View>

      {exercise.trackingType === 'weight_reps' ? (
        <View style={styles.controlGroup}>
          <View style={styles.metricHeader}>
            <Text style={styles.metricLabel}>负重</Text>
            {exercise.isUnilateral ? <Text style={styles.metricHint}>每侧次数</Text> : null}
          </View>
          <Stepper
            valueLabel={`${formatKg(weightKg)} kg`}
            steps={WEIGHT_STEPS}
            onStep={(delta) => onPatch({ weightKg: stepWeight(weightKg, delta) })}
          />
        </View>
      ) : null}

      {exercise.trackingType === 'assist_reps' ? (
        <View style={styles.controlGroup}>
          <View style={styles.metricHeader}>
            <Text style={styles.metricLabel}>助力</Text>
            <Text style={styles.metricHint}>kg</Text>
          </View>
          <Stepper
            valueLabel={`${formatKg(assistWeightKg)} kg`}
            steps={WEIGHT_STEPS}
            onStep={(delta) =>
              onPatch({ assistWeightKg: stepWeight(assistWeightKg, delta) })
            }
          />
        </View>
      ) : null}

      {exercise.trackingType === 'duration' ? (
        <View style={styles.controlGroup}>
          <View style={styles.metricHeader}>
            <Text style={styles.metricLabel}>时长</Text>
            <Text style={styles.metricHint}>{formatClock(durationSeconds)}</Text>
          </View>
          <Stepper
            valueLabel={formatClock(durationSeconds)}
            steps={DURATION_STEPS}
            onStep={(delta) =>
              onPatch({ durationSeconds: stepDuration(durationSeconds, delta) })
            }
          />
          <Pressable
            onPress={() => {
              if (timerStartedAt == null) {
                setTimerNow(Date.now());
                setTimerStartedAt(Date.now());
                return;
              }
              const elapsed = Math.max(
                1,
                Math.round((Date.now() - timerStartedAt) / 1000)
              );
              setTimerStartedAt(null);
              onPatch({ durationSeconds: elapsed });
            }}
            accessibilityRole="button"
            accessibilityLabel={timerStartedAt == null ? '开始计时' : '结束计时'}
            style={({ pressed }) => [
              styles.timerButton,
              timerStartedAt != null && styles.timerButtonRunning,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[
                styles.timerButtonLabel,
                timerStartedAt != null && styles.timerButtonLabelRunning,
              ]}
            >
              {timerStartedAt == null ? '开始计时' : '结束计时'}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {exercise.trackingType !== 'duration' ? (
        <View style={styles.repsRow}>
          <Text style={styles.metricLabel}>
            {exercise.isUnilateral ? '次数（每侧）' : '次数'}
          </Text>
          {exercise.isUnilateral ? (
            <View style={styles.sideFields}>
              <View style={styles.sideField}>
                <Text style={styles.sideLabel}>左</Text>
                <NumberField
                  value={set.repsLeft}
                  onValueChange={(reps) => onPatch({ repsLeft: reps })}
                  accessibilityLabel="左侧次数"
                  placeholder="0"
                  suffix="次"
                />
              </View>
              <View style={styles.sideField}>
                <Text style={styles.sideLabel}>右</Text>
                <NumberField
                  value={set.repsRight}
                  onValueChange={(reps) => onPatch({ repsRight: reps })}
                  accessibilityLabel="右侧次数"
                  placeholder="0"
                  suffix="次"
                />
              </View>
            </View>
          ) : (
            <NumberField
              value={set.reps}
              onValueChange={(reps) => onPatch({ reps })}
              accessibilityLabel="次数"
              placeholder="0"
              suffix="次"
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.md,
    gap: spacing.md,
  },
  cardWarmup: {
    borderColor: colors.warmupBorder,
    backgroundColor: colors.warmupSoft,
  },
  cardDone: {
    borderColor: colors.done,
    backgroundColor: colors.doneSoft,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  badge: {
    width: MIN_TOUCH_SIZE,
    height: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeWarmup: {
    backgroundColor: colors.warmup,
    borderColor: colors.warmup,
  },
  badgeLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  badgeLabelWarmup: {
    color: colors.surface,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  targetHint: {
    marginTop: 1,
    fontSize: 12,
    color: colors.textMuted,
  },
  checkButton: {
    width: 52,
    height: 52,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkButtonDone: {
    borderColor: colors.done,
    backgroundColor: colors.done,
  },
  checkGlyph: {
    fontSize: 26,
    lineHeight: 30,
    fontWeight: '800',
    color: colors.textFaint,
  },
  checkGlyphDone: {
    color: colors.surface,
  },
  controlGroup: {
    gap: spacing.sm,
  },
  metricHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metricLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  metricHint: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textFaint,
  },
  timerButton: {
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timerButtonRunning: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  timerButtonLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  timerButtonLabelRunning: {
    color: colors.surface,
  },
  repsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  sideFields: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  sideField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  sideLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  pressed: {
    opacity: 0.6,
  },
});
