import { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useWorkoutStore } from '../store/workoutStore';
import type { Exercise, SessionExercise, WorkoutSet } from '../types/domain';
import { formatClock, formatKg } from './format';
import {
  REST_DURATION_OPTIONS,
  RestDurationPicker,
  formatRestDurationLabel,
} from './RestDurationPicker';
import { useResponsive } from './responsive';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

/** 快捷休息时长档位（秒）：与 RestDurationPicker 共用 1:00 ~ 5:00，每 30 秒一档 */
export const REST_TIMER_PRESET_SECONDS = REST_DURATION_OPTIONS;

export interface RestTimerModalProps {
  visible: boolean;
  onClose: () => void;
  /** 点击「返回选择下一个动作 / 返回完成训练」时的回调；未传则回退到 onClose */
  onReturnToExerciseList?: () => void;
  /** 当前训练日志中所有非跳过动作是否已全部完成 */
  allExercisesCompleted?: boolean;
  /** 训练页按当前刚练动作严格计算出的下一组；null 表示当前动作已完成 */
  nextSet?: WorkoutSet | null;
  /** 快捷时长滚轮确认后的回调 */
  onSelectDuration?: (seconds: number) => void;
}

interface NextSetInfo {
  sessionExercise: SessionExercise;
  exercise: Exercise;
  set: WorkoutSet;
  displayIndex: number;
  totalSets: number;
}

/** 用训练页传入的下一组补齐动作名、组序号与总组数，供大屏只读预告展示 */
function buildNextSetInfo(input: {
  nextSet: WorkoutSet | null;
  sessionExercises: readonly SessionExercise[];
  setsBySessionExercise: Record<string, WorkoutSet[]>;
  exercises: readonly Exercise[];
}): NextSetInfo | null {
  const { nextSet } = input;
  if (!nextSet || !nextSet.sessionExerciseId) {
    return null;
  }
  const sessionExercise = input.sessionExercises.find(
    (item) => item.id === nextSet.sessionExerciseId
  );
  if (!sessionExercise) {
    return null;
  }
  const exercise = input.exercises.find(
    (item) => item.id === nextSet.exerciseId
  );
  if (!exercise) {
    return null;
  }
  const visibleSets = (input.setsBySessionExercise[sessionExercise.id] ?? [])
    .filter((set) => !set.deletedAt)
    .sort(
      (left, right) =>
        left.setIndex - right.setIndex ||
        left.createdAt.localeCompare(right.createdAt)
    );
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

function formatNextSetLabel(info: NextSetInfo): string {
  if (info.set.setType === 'warmup') {
    return '热身组';
  }
  const total = Math.max(info.totalSets, info.displayIndex);
  return `第 ${info.displayIndex}/${total} 组`;
}

/** 只读下一组预告：动作目标 / 预填的重量 × 次数或时长 */
function formatNextSetTarget(info: NextSetInfo): string {
  const { exercise, set } = info;
  if (exercise.trackingType === 'duration') {
    const seconds = set.durationSeconds ?? set.targetReps;
    return seconds == null ? '时长待记录' : `${seconds} 秒`;
  }
  const repsText = (() => {
    if (
      exercise.isUnilateral &&
      (set.repsLeft != null || set.repsRight != null)
    ) {
      return `左 ${set.repsLeft ?? 0} / 右 ${set.repsRight ?? 0} 次`;
    }
    const reps = set.reps ?? set.targetReps;
    if (reps == null) {
      return '次数待记录';
    }
    return exercise.isUnilateral ? `${reps} 次/侧` : `${reps} 次`;
  })();
  if (exercise.trackingType === 'assist_reps') {
    const assist =
      set.assistWeightKg == null
        ? '助力待记录'
        : `助力 ${formatKg(set.assistWeightKg)} kg`;
    return `${assist} × ${repsText}`;
  }
  const weight =
    set.weightKg == null
      ? '重量待记录'
      : set.weightKg === 0
        ? '自重'
        : `${formatKg(set.weightKg)} kg`;
  return `${weight} × ${repsText}`;
}

/**
 * 大屏组间休息倒计时弹窗（手动点开的纯看表工具）：
 * - 超大号 mm:ss 剩余时间，字号按屏幕宽度缩放并自动收缩防溢出；
 * - 只读下一组预告卡片：动作名、组序号与目标 / 预填的重量 × 次数或时长，无输入框与提交按钮；
 * - [-30s] [+30s] [结束休息] 在现有结束时间戳上加减 / 立即清空，不重置已流逝时间；
 * - 紧凑入口「快捷时长」弹出底部竖向滚轮选择器（内嵌覆盖层，避免 Android 嵌套 Modal）；
 * - 下一组严格限定当前刚练动作：动作已完成时不展示其他动作卡片，只提示返回训练页。
 */
export function RestTimerModal({
  visible,
  onClose,
  onReturnToExerciseList,
  allExercisesCompleted = false,
  nextSet: nextSetProp = null,
  onSelectDuration,
}: RestTimerModalProps) {
  const insets = useSafeAreaInsets();
  const { rf } = useResponsive();
  const remainingRestSeconds = useWorkoutStore((state) => state.remainingRestSeconds);
  const restEndTimestampMs = useWorkoutStore((state) => state.restEndTimestampMs);
  const restStartTimestamp = useWorkoutStore((state) => state.restStartTimestamp);
  const adjustRest = useWorkoutStore((state) => state.adjustRest);
  const extendRest = useWorkoutStore((state) => state.extendRest);
  const skipRest = useWorkoutStore((state) => state.skipRest);
  const setRestDuration = useWorkoutStore((state) => state.setRestDuration);
  const autoOpenRestModal = useWorkoutStore((state) => state.autoOpenRestModal);
  const setAutoOpenRestModal = useWorkoutStore(
    (state) => state.setAutoOpenRestModal
  );
  const sessionExercises = useWorkoutStore((state) => state.sessionExercises);
  const setsBySessionExercise = useWorkoutStore(
    (state) => state.setsBySessionExercise
  );
  const exercises = useWorkoutStore((state) => state.exercises);
  const [durationPickerVisible, setDurationPickerVisible] = useState(false);

  const nextSet = useMemo(
    () =>
      buildNextSetInfo({
        nextSet: nextSetProp,
        sessionExercises,
        setsBySessionExercise,
        exercises,
      }),
    [exercises, nextSetProp, sessionExercises, setsBySessionExercise]
  );

  useEffect(() => {
    if (visible && remainingRestSeconds <= 0) {
      onClose();
    }
  }, [visible, remainingRestSeconds, onClose]);

  useEffect(() => {
    if (!visible) {
      setDurationPickerVisible(false);
    }
  }, [visible]);

  const handleEndRest = () => {
    void skipRest()
      .catch(() => undefined)
      .finally(() => onClose());
  };

  const handleReturnToExerciseList = () => {
    if (onReturnToExerciseList) {
      onReturnToExerciseList();
      return;
    }
    onClose();
  };

  const handleSelectDuration = (seconds: number) => {
    if (onSelectDuration) {
      onSelectDuration(seconds);
      return;
    }
    void setRestDuration(seconds).catch(() => undefined);
  };

  const currentPresetSeconds = useMemo(() => {
    if (restStartTimestamp != null && restEndTimestampMs != null) {
      return Math.round((restEndTimestampMs - restStartTimestamp) / 1000);
    }
    return remainingRestSeconds;
  }, [remainingRestSeconds, restEndTimestampMs, restStartTimestamp]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (durationPickerVisible) {
          setDurationPickerVisible(false);
          return;
        }
        onClose();
      }}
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
                  <Text
                    style={styles.nextTargetValue}
                    numberOfLines={2}
                    maxFontSizeMultiplier={1.2}
                  >
                    {formatNextSetTarget(nextSet)}
                  </Text>
                </>
              ) : (
                <View style={styles.nextEmpty}>
                  <Text
                    style={styles.nextEmptyText}
                    numberOfLines={2}
                    maxFontSizeMultiplier={1.2}
                  >
                    {allExercisesCompleted ? '本轮动作已全部完成' : '当前动作已完成'}
                  </Text>
                  <Pressable
                    onPress={handleReturnToExerciseList}
                    accessibilityRole="button"
                    accessibilityLabel={
                      allExercisesCompleted ? '返回完成训练' : '返回选择下一个动作'
                    }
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
                      {allExercisesCompleted ? '返回完成训练' : '返回选择下一个动作'}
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

            <Pressable
              onPress={() => setDurationPickerVisible(true)}
              accessibilityRole="button"
              accessibilityLabel={`快捷时长，当前 ${formatRestDurationLabel(
                currentPresetSeconds
              )}`}
              accessibilityState={{ expanded: durationPickerVisible }}
              testID="rest-duration-trigger"
              style={({ pressed }) => [
                styles.durationTrigger,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={styles.durationTriggerLabel}
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                快捷时长
              </Text>
              <Text
                style={styles.durationTriggerValue}
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                {formatRestDurationLabel(currentPresetSeconds)}
              </Text>
              <Text style={styles.durationTriggerGlyph} maxFontSizeMultiplier={1.2}>
                ▾
              </Text>
            </Pressable>

            <View style={styles.autoOpenRow}>
              <Text
                style={styles.autoOpenLabel}
                numberOfLines={2}
                maxFontSizeMultiplier={1.2}
              >
                完成后自动弹出大屏
              </Text>
              <Switch
                value={autoOpenRestModal}
                onValueChange={(enabled) => {
                  void setAutoOpenRestModal(enabled).catch(() => undefined);
                }}
                accessibilityLabel="完成后自动弹出大屏"
                testID="rest-modal-auto-open-switch"
                trackColor={{ false: colors.borderStrong, true: colors.accent }}
                thumbColor={colors.surface}
              />
            </View>
          </ScrollView>
        </View>
        <RestDurationPicker
          inline
          hideTrigger
          visible={durationPickerVisible}
          onVisibleChange={setDurationPickerVisible}
          value={currentPresetSeconds}
          accessibilityLabel="快捷时长"
          onValueChange={handleSelectDuration}
          testID="rest-duration-picker"
        />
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
  nextTargetValue: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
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
  durationTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    gap: spacing.sm,
  },
  durationTriggerLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  durationTriggerValue: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  durationTriggerGlyph: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textMuted,
  },
  autoOpenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    gap: spacing.md,
  },
  autoOpenLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
  },
  pressed: {
    opacity: 0.6,
  },
});
