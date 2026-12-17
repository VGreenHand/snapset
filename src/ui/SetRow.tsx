import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { stepDuration, stepWeight } from '../domain/workout';
import type { Exercise, WorkoutSet } from '../types/domain';
import { formatClock } from './format';
import { NumberField, Stepper, Tag } from './components';
import { useResponsive } from './responsive';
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
  displayIndex,
  onPatch,
  onToggleWarmup,
  onComplete,
  onDelete,
}: {
  set: WorkoutSet;
  exercise: Exercise;
  /** 当前卡片内剩余未删正式组的动态序号（从 1 开始；热身组仍显示 W） */
  displayIndex: number;
  onPatch: (patch: WorkoutSetPatch) => void | Promise<void>;
  onToggleWarmup: () => void;
  onComplete: () => void;
  onDelete: () => void;
}) {
  const isWarmup = set.setType === 'warmup';
  const { isCompact, rf } = useResponsive();
  const [timerStartedAt, setTimerStartedAt] = useState<number | null>(null);
  const [timerNow, setTimerNow] = useState(() => Date.now());

  const setDisplayName = isWarmup ? '热身组' : `第 ${displayIndex} 组`;

  const handleDelete = () => {
    if (!set.isCompleted) {
      onDelete();
      return;
    }
    Alert.alert('删除训练组', `确定删除已完成的${setDisplayName}吗？`, [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: onDelete },
    ]);
  };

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
  const targetUnit = exercise.trackingType === 'duration' ? '秒' : '次';
  // 自重 / 负重本地态：仅由用户切换或初始负重为 0 时决定，负重态临时清成 0 不跳走
  const [isBodyweight, setIsBodyweight] = useState(set.weightKg === 0);

  const handleCompletePress = () => {
    if (set.isCompleted) {
      return;
    }
    if (timerStartedAt == null) {
      onComplete();
      return;
    }
    const elapsed = Math.max(1, Math.round((Date.now() - timerStartedAt) / 1000));
    setTimerStartedAt(null);
    setTimerNow(Date.now());
    // 先写回已流逝秒数，再触发完成，避免计时动作结算与打勾落盘竞争
    void Promise.resolve(onPatch({ durationSeconds: elapsed }))
      .catch(() => undefined)
      .finally(() => onComplete());
  };

  return (
    <View
      style={[
        styles.card,
        isWarmup && styles.cardWarmup,
        set.isCompleted && styles.cardDone,
      ]}
    >
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Pressable
            onPress={handleDelete}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={`删除${setDisplayName}`}
            style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}
          >
            <Text style={styles.deleteGlyph}>×</Text>
          </Pressable>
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
            <Text
              style={[styles.badgeLabel, isWarmup && styles.badgeLabelWarmup]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {isWarmup ? 'W' : displayIndex}
            </Text>
          </Pressable>
        </View>
        <View style={styles.headerText}>
          <Text
            style={[styles.title, { fontSize: rf(15) }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
          >
            {setDisplayName}
          </Text>
          {set.targetReps != null ? (
            <Text
              style={[styles.targetHint, { fontSize: rf(12) }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              目标 {set.targetReps} {targetUnit}
            </Text>
          ) : null}
        </View>
        {set.isCompleted ? <Tag label="已完成" tone="done" /> : null}
        <Pressable
          onPress={handleCompletePress}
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
          <View style={styles.weightHeader}>
            <View style={styles.weightModeSwitch}>
              <Pressable
                onPress={() => {
                  setIsBodyweight(true);
                  void onPatch({ weightKg: 0 });
                }}
                accessibilityRole="button"
                accessibilityLabel="自重"
                accessibilityState={{ selected: isBodyweight }}
                style={({ pressed }) => [
                  styles.weightModeOption,
                  isBodyweight && styles.weightModeOptionSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.weightModeLabel,
                    isBodyweight && styles.weightModeLabelSelected,
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  自重
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setIsBodyweight(false)}
                accessibilityRole="button"
                accessibilityLabel="负重"
                accessibilityState={{ selected: !isBodyweight }}
                style={({ pressed }) => [
                  styles.weightModeOption,
                  !isBodyweight && styles.weightModeOptionSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.weightModeLabel,
                    !isBodyweight && styles.weightModeLabelSelected,
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  负重
                </Text>
              </Pressable>
            </View>
            {!isBodyweight ? (
              <Text style={styles.metricHint}>
                {exercise.isUnilateral ? 'kg · 每侧次数' : 'kg'}
              </Text>
            ) : null}
          </View>
          {isBodyweight ? (
            <Text style={styles.bodyweightHint}>自重（无需负重）</Text>
          ) : (
            <View style={styles.weightControl}>
              <View style={styles.metricHeader}>
                <Text style={styles.metricLabel}>负重</Text>
              </View>
              <Stepper
                value={weightKg}
                onValueChange={(value) => onPatch({ weightKg: Math.max(0, value) })}
                accessibilityLabel="负重（公斤）"
                steps={WEIGHT_STEPS}
                onStep={(delta) => onPatch({ weightKg: stepWeight(weightKg, delta) })}
              />
            </View>
          )}
        </View>
      ) : null}

      {exercise.trackingType === 'assist_reps' ? (
        <View style={styles.controlGroup}>
          <View style={styles.metricHeader}>
            <Text style={styles.metricLabel}>助力</Text>
            <Text style={styles.metricHint}>kg</Text>
          </View>
          <Stepper
            value={assistWeightKg}
            onValueChange={(value) => onPatch({ assistWeightKg: Math.max(0, value) })}
            accessibilityLabel="助力（公斤）"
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
        <View style={[styles.repsRow, isCompact && styles.repsRowCompact]}>
          <Text
            style={styles.metricLabel}
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
          >
            {exercise.isUnilateral ? '次数（每侧）' : '次数'}
          </Text>
          {exercise.isUnilateral ? (
            <View style={styles.sideFields}>
              <View style={styles.sideField}>
                <Text
                  style={styles.sideLabel}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  左
                </Text>
                <NumberField
                  value={set.repsLeft}
                  onValueChange={(reps) => onPatch({ repsLeft: reps })}
                  accessibilityLabel="左侧次数"
                  placeholder="0"
                  suffix="次"
                  style={styles.repsField}
                />
              </View>
              <View style={styles.sideField}>
                <Text
                  style={styles.sideLabel}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  右
                </Text>
                <NumberField
                  value={set.repsRight}
                  onValueChange={(reps) => onPatch({ repsRight: reps })}
                  accessibilityLabel="右侧次数"
                  placeholder="0"
                  suffix="次"
                  style={styles.repsField}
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
              style={styles.repsField}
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
  deleteButton: {
    width: MIN_TOUCH_SIZE,
    height: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteGlyph: {
    fontSize: 20,
    lineHeight: 22,
    fontWeight: '800',
    color: colors.danger,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minWidth: 0,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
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
    width: 48,
    height: 48,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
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
  weightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  weightModeSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  weightModeOption: {
    minHeight: 32,
    minWidth: 52,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weightModeOptionSelected: {
    backgroundColor: colors.text,
  },
  weightModeLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  weightModeLabelSelected: {
    color: colors.surface,
  },
  bodyweightHint: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  weightControl: {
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
  repsRowCompact: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  sideFields: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sideField: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  repsField: {
    flex: 1,
    minWidth: 0,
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
