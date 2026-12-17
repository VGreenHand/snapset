import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  DURATION_STEP_LARGE_SECONDS,
  DURATION_STEP_SMALL_SECONDS,
  WEIGHT_STEP_LARGE_KG,
  WEIGHT_STEP_SMALL_KG,
  stepDuration,
  stepWeight,
} from '../domain/workout';
import type { SetUpdate } from '../db/repositories/setRepo';
import { useWorkoutStore } from '../store/workoutStore';
import type { Exercise, SessionExercise, WorkoutSet } from '../types/domain';
import { formatClock, formatKg } from './format';
import { useResponsive } from './responsive';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

/** 一行紧凑常用档：1:00 / 1:30 / 2:00 / 3:00（秒） */
export const REST_TIMER_PRESET_SECONDS = [60, 90, 120, 180] as const;

/** 预设按钮文案：1:00 / 1:30 / 2:00 / 3:00 */
function formatPresetSeconds(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

const EMPTY_SKIPPED_IDS: readonly string[] = [];

export interface RestTimerModalProps {
  visible: boolean;
  onClose: () => void;
  /** 本次进行中会话里「本次不做」而折叠的动作快照 id，计算下一组时排除 */
  skippedSessionExerciseIds?: readonly string[];
}

interface NextSetInfo {
  sessionExercise: SessionExercise;
  exercise: Exercise;
  set: WorkoutSet;
  displayIndex: number;
  totalSets: number;
}

/** 查找当前训练中下一个未完成组（排除本次不做的动作与已软删除 / 已完成组） */
function findNextSet(input: {
  sessionExercises: readonly SessionExercise[];
  setsBySessionExercise: Record<string, WorkoutSet[]>;
  exercises: readonly Exercise[];
  skippedSessionExerciseIds: readonly string[];
}): NextSetInfo | null {
  const exerciseById = new Map(input.exercises.map((exercise) => [exercise.id, exercise]));
  const skippedIds = new Set(input.skippedSessionExerciseIds);
  for (const sessionExercise of input.sessionExercises) {
    if (skippedIds.has(sessionExercise.id)) {
      continue;
    }
    const exercise = exerciseById.get(sessionExercise.exerciseId);
    if (!exercise) {
      continue;
    }
    const visibleSets = (input.setsBySessionExercise[sessionExercise.id] ?? [])
      .filter((set) => !set.deletedAt)
      .sort(
        (left, right) =>
          left.setIndex - right.setIndex ||
          left.createdAt.localeCompare(right.createdAt)
      );
    if (visibleSets.length === 0) {
      continue;
    }
    const nextSet = visibleSets.find((set) => !set.isCompleted);
    if (!nextSet) {
      continue;
    }
    const normalSets = visibleSets.filter((set) => set.setType === 'normal');
    const normalIndex = normalSets.findIndex((set) => set.id === nextSet.id);
    const totalSets = Math.max(sessionExercise.targetSets ?? 0, normalSets.length);
    return {
      sessionExercise,
      exercise,
      set: nextSet,
      displayIndex:
        normalIndex >= 0 ? normalIndex + 1 : Math.max(1, normalSets.length + 1),
      totalSets:
        normalIndex >= 0 ? Math.max(totalSets, normalIndex + 1) : totalSets,
    };
  }
  return null;
}

function formatNextSetLabel(info: NextSetInfo): string {
  if (info.set.setType === 'warmup') {
    return '热身组';
  }
  const total = Math.max(info.totalSets, info.displayIndex);
  return `第 ${info.displayIndex}/${total} 组`;
}

function formatNextWeight(set: WorkoutSet, trackingType: Exercise['trackingType']): string {
  if (trackingType === 'assist_reps') {
    return set.assistWeightKg == null ? '—' : `${formatKg(set.assistWeightKg)} kg`;
  }
  if (set.weightKg == null) {
    return '—';
  }
  return set.weightKg === 0 ? '自重' : `${formatKg(set.weightKg)} kg`;
}

function getNextReps(set: WorkoutSet, exercise: Exercise): number {
  if (exercise.isUnilateral) {
    return set.repsLeft ?? set.repsRight ?? set.reps ?? set.targetReps ?? 0;
  }
  return set.reps ?? set.targetReps ?? 0;
}

function formatNextReps(set: WorkoutSet, exercise: Exercise): string {
  if (exercise.isUnilateral) {
    const left = set.repsLeft ?? set.reps ?? set.targetReps;
    const right = set.repsRight ?? set.reps ?? set.targetReps;
    if (left == null && right == null) {
      return '— 次/侧';
    }
    return `${left ?? 0}/${right ?? 0} 次/侧`;
  }
  const reps = set.reps ?? set.targetReps;
  return reps == null ? '— 次' : `${reps} 次`;
}

interface QuickAdjustAction {
  key: string;
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}

function QuickAdjustRow({
  label,
  value,
  actions,
}: {
  label: string;
  value: string;
  actions: readonly QuickAdjustAction[];
}) {
  const { rf } = useResponsive();
  return (
    <View style={styles.quickGroup}>
      <View style={styles.quickHeader}>
        <Text
          style={[styles.quickLabel, { fontSize: rf(13) }]}
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
        >
          {label}
        </Text>
        <Text
          style={[styles.quickValue, { fontSize: rf(17) }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          maxFontSizeMultiplier={1.2}
        >
          {value}
        </Text>
      </View>
      <View style={styles.quickActionsRow}>
        {actions.map((action) => (
          <Pressable
            key={action.key}
            onPress={action.onPress}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel}
            style={({ pressed }) => [
              styles.quickButton,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[styles.quickButtonLabel, { fontSize: rf(15) }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              maxFontSizeMultiplier={1.2}
            >
              {action.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/**
 * 大屏组间休息倒计时弹窗：
 * - 顶部轻量开关「正式组自动大屏」，控制正式组完成后是否自动打开本弹窗；
 * - 超大号 mm:ss 剩余时间，字号按屏幕宽度缩放并自动收缩防溢出；
 * - 下一组快捷卡片：展示下一个未完成组的动作、组序号与预设重量 / 次数 / 助力 / 时长，
 *   支持单手微调并用「完成下一组」直接落盘打勾、开启新一轮倒计时；
 * - [-30s] [+30s] [结束休息] 在现有结束时间戳上加减 / 立即清空，不重置已流逝时间；
 * - 一行紧凑常用档 1:00 / 1:30 / 2:00 / 3:00。
 */
export function RestTimerModal({
  visible,
  onClose,
  skippedSessionExerciseIds = EMPTY_SKIPPED_IDS,
}: RestTimerModalProps) {
  const insets = useSafeAreaInsets();
  const { rf } = useResponsive();
  const remainingRestSeconds = useWorkoutStore((state) => state.remainingRestSeconds);
  const adjustRest = useWorkoutStore((state) => state.adjustRest);
  const extendRest = useWorkoutStore((state) => state.extendRest);
  const skipRest = useWorkoutStore((state) => state.skipRest);
  const setRestDuration = useWorkoutStore((state) => state.setRestDuration);
  const sessionExercises = useWorkoutStore((state) => state.sessionExercises);
  const setsBySessionExercise = useWorkoutStore(
    (state) => state.setsBySessionExercise
  );
  const exercises = useWorkoutStore((state) => state.exercises);
  const updateSetFields = useWorkoutStore((state) => state.updateSetFields);
  const completeSet = useWorkoutStore((state) => state.completeSet);
  const autoOpenRestModal = useWorkoutStore((state) => state.autoOpenRestModal);
  const setAutoOpenRestModal = useWorkoutStore(
    (state) => state.setAutoOpenRestModal
  );
  const [completing, setCompleting] = useState(false);

  const nextSet = useMemo(
    () =>
      findNextSet({
        sessionExercises,
        setsBySessionExercise,
        exercises,
        skippedSessionExerciseIds,
      }),
    [exercises, sessionExercises, setsBySessionExercise, skippedSessionExerciseIds]
  );

  useEffect(() => {
    if (visible && remainingRestSeconds <= 0) {
      onClose();
    }
  }, [visible, remainingRestSeconds, onClose]);

  const handleEndRest = () => {
    void skipRest()
      .catch(() => undefined)
      .finally(() => onClose());
  };

  const applySetPatch = (patch: SetUpdate) => {
    if (!nextSet) {
      return;
    }
    void updateSetFields(nextSet.set.id, patch).catch(() => undefined);
  };

  const handleWeightStep = (delta: number) => {
    if (!nextSet) {
      return;
    }
    if (nextSet.exercise.trackingType === 'weight_reps') {
      applySetPatch({
        weightKg: stepWeight(nextSet.set.weightKg ?? 0, delta),
      });
    } else if (nextSet.exercise.trackingType === 'assist_reps') {
      applySetPatch({
        assistWeightKg: stepWeight(nextSet.set.assistWeightKg ?? 0, delta),
      });
    }
  };

  const handleRepsStep = (delta: number) => {
    if (!nextSet) {
      return;
    }
    const currentReps = getNextReps(nextSet.set, nextSet.exercise);
    const nextReps = Math.max(0, Math.round(currentReps + delta));
    if (nextSet.exercise.isUnilateral) {
      // 单侧动作同步调整左右次数，保持两侧一致
      applySetPatch({ reps: nextReps, repsLeft: nextReps, repsRight: nextReps });
    } else {
      applySetPatch({ reps: nextReps });
    }
  };

  const handleDurationStep = (delta: number) => {
    if (!nextSet) {
      return;
    }
    const current = nextSet.set.durationSeconds ?? nextSet.set.targetReps ?? 0;
    applySetPatch({ durationSeconds: stepDuration(current, delta) });
  };

  const handleCompleteNext = () => {
    if (!nextSet || completing) {
      return;
    }
    setCompleting(true);
    void completeSet(nextSet.set.id)
      .catch(() => undefined)
      .finally(() => setCompleting(false));
  };

  const weightActions: readonly QuickAdjustAction[] = [
    {
      key: 'weight-minus-large',
      label: '−5',
      accessibilityLabel: '减轻 5 公斤',
      onPress: () => handleWeightStep(-WEIGHT_STEP_LARGE_KG),
    },
    {
      key: 'weight-minus-small',
      label: '−2.5',
      accessibilityLabel: '减轻 2.5 公斤',
      onPress: () => handleWeightStep(-WEIGHT_STEP_SMALL_KG),
    },
    {
      key: 'weight-plus-small',
      label: '+2.5',
      accessibilityLabel: '增加 2.5 公斤',
      onPress: () => handleWeightStep(WEIGHT_STEP_SMALL_KG),
    },
    {
      key: 'weight-plus-large',
      label: '+5',
      accessibilityLabel: '增加 5 公斤',
      onPress: () => handleWeightStep(WEIGHT_STEP_LARGE_KG),
    },
  ];

  const repsActions: readonly QuickAdjustAction[] = [
    {
      key: 'reps-minus-one',
      label: '−1',
      accessibilityLabel: '减少 1 次',
      onPress: () => handleRepsStep(-1),
    },
    {
      key: 'reps-plus-one',
      label: '+1',
      accessibilityLabel: '增加 1 次',
      onPress: () => handleRepsStep(1),
    },
  ];

  const durationActions: readonly QuickAdjustAction[] = [
    {
      key: 'duration-minus-large',
      label: '−30s',
      accessibilityLabel: '减少 30 秒',
      onPress: () => handleDurationStep(-DURATION_STEP_LARGE_SECONDS),
    },
    {
      key: 'duration-minus-small',
      label: '−15s',
      accessibilityLabel: '减少 15 秒',
      onPress: () => handleDurationStep(-DURATION_STEP_SMALL_SECONDS),
    },
    {
      key: 'duration-plus-small',
      label: '+15s',
      accessibilityLabel: '增加 15 秒',
      onPress: () => handleDurationStep(DURATION_STEP_SMALL_SECONDS),
    },
    {
      key: 'duration-plus-large',
      label: '+30s',
      accessibilityLabel: '增加 30 秒',
      onPress: () => handleDurationStep(DURATION_STEP_LARGE_SECONDS),
    },
  ];

  const handleToggleAutoOpen = (value: boolean) => {
    void setAutoOpenRestModal(value).catch(() => undefined);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.panel,
            {
              paddingTop: Math.max(insets.top, spacing.lg),
              paddingBottom: Math.max(insets.bottom, spacing.lg),
            },
          ]}
        >
          <View style={styles.header}>
            <Text style={styles.title} maxFontSizeMultiplier={1.2}>
              组间休息
            </Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="关闭大屏倒计时"
              style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
            >
              <Text style={styles.closeGlyph}>×</Text>
            </Pressable>
          </View>

          <View style={styles.autoRow}>
            <Text
              style={styles.autoLabel}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              正式组自动大屏
            </Text>
            <Switch
              value={autoOpenRestModal}
              onValueChange={handleToggleAutoOpen}
              accessibilityLabel="正式组自动大屏"
              trackColor={{ false: colors.borderStrong, true: colors.accent }}
              thumbColor={colors.surface}
            />
          </View>

          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.clockArea}>
              <Text
                style={[styles.clock, { fontSize: rf(88) }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.45}
                maxFontSizeMultiplier={1.1}
                accessibilityLabel={`剩余 ${formatClock(remainingRestSeconds)}`}
              >
                {formatClock(remainingRestSeconds)}
              </Text>
            </View>

            <View style={styles.nextCard}>
              <View style={styles.nextCardHeader}>
                <Text
                  style={styles.nextCardTitle}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  下一组
                </Text>
                {nextSet ? (
                  <View style={styles.nextSetBadge}>
                    <Text
                      style={styles.nextSetBadgeLabel}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.2}
                    >
                      {formatNextSetLabel(nextSet)}
                    </Text>
                  </View>
                ) : null}
              </View>

              {nextSet ? (
                <>
                  <Text
                    style={styles.nextExerciseName}
                    numberOfLines={2}
                    maxFontSizeMultiplier={1.2}
                  >
                    {nextSet.exercise.name}
                  </Text>

                  {nextSet.exercise.trackingType === 'weight_reps' ||
                  nextSet.exercise.trackingType === 'assist_reps' ? (
                    <QuickAdjustRow
                      label={
                        nextSet.exercise.trackingType === 'assist_reps'
                          ? '助力'
                          : '负重'
                      }
                      value={formatNextWeight(
                        nextSet.set,
                        nextSet.exercise.trackingType
                      )}
                      actions={weightActions}
                    />
                  ) : null}

                  {nextSet.exercise.trackingType !== 'duration' ? (
                    <QuickAdjustRow
                      label={
                        nextSet.exercise.isUnilateral ? '次数（每侧）' : '次数'
                      }
                      value={formatNextReps(nextSet.set, nextSet.exercise)}
                      actions={repsActions}
                    />
                  ) : (
                    <QuickAdjustRow
                      label="时长"
                      value={formatClock(
                        nextSet.set.durationSeconds ??
                          nextSet.set.targetReps ??
                          0
                      )}
                      actions={durationActions}
                    />
                  )}

                  <Pressable
                    onPress={handleCompleteNext}
                    disabled={completing}
                    accessibilityRole="button"
                    accessibilityLabel="完成下一组"
                    accessibilityState={{
                      disabled: completing,
                      busy: completing,
                    }}
                    style={({ pressed }) => [
                      styles.nextCompleteButton,
                      pressed && !completing && styles.pressed,
                      completing && styles.disabled,
                    ]}
                  >
                    {completing ? (
                      <ActivityIndicator color={colors.surface} />
                    ) : (
                      <Text
                        style={styles.nextCompleteLabel}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        maxFontSizeMultiplier={1.2}
                      >
                        完成下一组
                      </Text>
                    )}
                  </Pressable>
                </>
              ) : (
                <View style={styles.nextEmpty}>
                  <Text
                    style={styles.nextEmptyText}
                    numberOfLines={2}
                    maxFontSizeMultiplier={1.2}
                  >
                    本场预设组已全部完成
                  </Text>
                  <Pressable
                    onPress={onClose}
                    accessibilityRole="button"
                    accessibilityLabel="关闭"
                    style={({ pressed }) => [
                      styles.nextCloseButton,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={styles.nextCloseLabel}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      maxFontSizeMultiplier={1.2}
                    >
                      关闭
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>

            <View style={styles.adjustRow}>
              <Pressable
                onPress={() => void adjustRest(-30)}
                accessibilityRole="button"
                accessibilityLabel="减少 30 秒休息"
                style={({ pressed }) => [styles.adjustButton, pressed && styles.pressed]}
              >
                <Text
                  style={styles.adjustButtonLabel}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.2}
                >
                  -30s
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void extendRest()}
                accessibilityRole="button"
                accessibilityLabel="延长休息 30 秒"
                style={({ pressed }) => [styles.adjustButton, pressed && styles.pressed]}
              >
                <Text
                  style={styles.adjustButtonLabel}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.2}
                >
                  +30s
                </Text>
              </Pressable>
              <Pressable
                onPress={handleEndRest}
                accessibilityRole="button"
                accessibilityLabel="结束休息"
                style={({ pressed }) => [
                  styles.adjustButton,
                  styles.endRestButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[styles.adjustButtonLabel, styles.endRestButtonLabel]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  maxFontSizeMultiplier={1.2}
                >
                  结束休息
                </Text>
              </Pressable>
            </View>

            <Text
              style={styles.presetsLabel}
              maxFontSizeMultiplier={1.2}
            >
              快捷时长
            </Text>
            <View style={styles.presetRow}>
              {REST_TIMER_PRESET_SECONDS.map((seconds) => {
                const label = formatPresetSeconds(seconds);
                return (
                  <Pressable
                    key={seconds}
                    onPress={() => void setRestDuration(seconds)}
                    accessibilityRole="button"
                    accessibilityLabel={`设为 ${label}`}
                    style={({ pressed }) => [
                      styles.presetButton,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={styles.presetButtonLabel}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      maxFontSizeMultiplier={1.2}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.background,
  },
  panel: {
    flex: 1,
    paddingHorizontal: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  closeButton: {
    width: MIN_TOUCH_SIZE,
    height: MIN_TOUCH_SIZE,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeGlyph: {
    fontSize: 24,
    lineHeight: 26,
    fontWeight: '600',
    color: colors.textMuted,
  },
  autoRow: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  autoLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  body: {
    flex: 1,
  },
  bodyContent: {
    flexGrow: 1,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.lg,
  },
  clockArea: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 120,
    paddingVertical: spacing.sm,
  },
  clock: {
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  nextCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    gap: spacing.sm,
  },
  nextCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  nextCardTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textMuted,
    letterSpacing: 0.4,
  },
  nextSetBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
  },
  nextSetBadgeLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  nextExerciseName: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.text,
  },
  quickGroup: {
    gap: spacing.xs,
  },
  quickHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  quickLabel: {
    flexShrink: 0,
    fontWeight: '700',
    color: colors.textMuted,
  },
  quickValue: {
    flex: 1,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  quickActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  quickButton: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  quickButtonLabel: {
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  nextCompleteButton: {
    minHeight: 52,
    marginTop: spacing.xs,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  nextCompleteLabel: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.surface,
  },
  nextEmpty: {
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  nextEmptyText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  nextCloseButton: {
    minHeight: MIN_TOUCH_SIZE,
    alignSelf: 'stretch',
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextCloseLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  adjustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  adjustButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  adjustButtonLabel: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  endRestButton: {
    backgroundColor: colors.rest,
    borderColor: colors.rest,
  },
  endRestButtonLabel: {
    color: colors.surface,
  },
  presetsLabel: {
    marginBottom: -spacing.sm,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  presetRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  presetButton: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  presetButtonLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
