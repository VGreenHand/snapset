import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SetUpdate } from '../db/repositories/setRepo';
import { useWorkoutStore } from '../store/workoutStore';
import type { Exercise, SessionExercise, WorkoutSet } from '../types/domain';
import { NumberField } from './components';
import { formatClock } from './format';
import { formatRestDurationLabel } from './RestDurationPicker';
import {
  measureCurrentlyFocusedInput,
  scrollFieldIntoView,
} from './keyboardAvoidance';
import { useResponsive } from './responsive';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

/** 快捷休息时长档位（秒）：1:00 ~ 5:00，每 30 秒一档，共 9 档 */
export const REST_TIMER_PRESET_SECONDS = [
  60, 90, 120, 150, 180, 210, 240, 270, 300,
] as const;

const EMPTY_SKIPPED_IDS: readonly string[] = [];
const BODY_KEYBOARD_EXTRA_PADDING = 160;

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

/**
 * 大屏组间休息倒计时弹窗：
 * - 顶部轻量开关「正式组自动大屏」，控制正式组完成后是否自动打开本弹窗；
 * - 超大号 mm:ss 剩余时间，字号按屏幕宽度缩放并自动收缩防溢出；
 * - 下一组快捷卡片：展示下一个未完成组的动作、组序号，并用并排自填输入框
 *   直接修改负重 / 助力 kg、次数 / 单侧左右次数、时长秒，点「完成下一组」落盘打勾；
 * - 自填区由 KeyboardAvoidingView + ScrollView 承载，聚焦时滚动到可视区中上部；
 * - [-30s] [+30s] [结束休息] 在现有结束时间戳上加减 / 立即清空，不重置已流逝时间；
 * - 横向可滚动快捷时长胶囊条 1:00 ~ 5:00（半分钟间隔）并高亮当前档位。
 */
export function RestTimerModal({
  visible,
  onClose,
  skippedSessionExerciseIds = EMPTY_SKIPPED_IDS,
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
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const bodyScrollRef = useRef<ScrollViewInstance>(null);
  const bodyScrollOffsetRef = useRef(0);
  const keyboardHeightRef = useRef(0);
  const lastFocusedWindowYRef = useRef<number | null>(null);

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

  // 监听键盘弹出 / 收起：追加底部留白，并把聚焦输入框滚入可视区中上部
  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', (event) => {
      const height = event.endCoordinates.height;
      keyboardHeightRef.current = height;
      setKeyboardHeight(height);
      measureCurrentlyFocusedInput((windowY) => {
        if (windowY != null) {
          lastFocusedWindowYRef.current = windowY;
        }
        const targetY = windowY ?? lastFocusedWindowYRef.current;
        scrollFieldIntoView({
          scrollRef: bodyScrollRef,
          offsetY: bodyScrollOffsetRef.current,
          windowY: targetY,
          keyboardHeight: height,
          topRatio: 0.35,
        });
      });
    });
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      keyboardHeightRef.current = 0;
      setKeyboardHeight(0);
      lastFocusedWindowYRef.current = null;
    });
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  const handleFieldFocus = useCallback((windowY: number | null) => {
    lastFocusedWindowYRef.current = windowY;
    scrollFieldIntoView({
      scrollRef: bodyScrollRef,
      offsetY: bodyScrollOffsetRef.current,
      windowY,
      keyboardHeight: keyboardHeightRef.current,
      topRatio: 0.35,
    });
  }, []);

  const handleBodyScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      bodyScrollOffsetRef.current = event.nativeEvent.contentOffset.y;
    },
    []
  );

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

  const handleWeightChange = (value: number | null) => {
    if (!nextSet) {
      return;
    }
    if (nextSet.exercise.trackingType === 'assist_reps') {
      applySetPatch({ assistWeightKg: value });
    } else {
      applySetPatch({ weightKg: value });
    }
  };

  const handleRepsChange = (value: number | null) => {
    applySetPatch({ reps: value });
  };

  const handleRepsLeftChange = (value: number | null) => {
    applySetPatch({ repsLeft: value });
  };

  const handleRepsRightChange = (value: number | null) => {
    applySetPatch({ repsRight: value });
  };

  const handleDurationChange = (value: number | null) => {
    applySetPatch({ durationSeconds: value });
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

  const handleToggleAutoOpen = (value: boolean) => {
    void setAutoOpenRestModal(value).catch(() => undefined);
  };

  const currentPresetSeconds = useMemo(() => {
    if (restStartTimestamp != null && restEndTimestampMs != null) {
      return Math.round((restEndTimestampMs - restStartTimestamp) / 1000);
    }
    return remainingRestSeconds;
  }, [remainingRestSeconds, restEndTimestampMs, restStartTimestamp]);

  const bodyBottomPadding =
    spacing.md +
    (keyboardHeight > 0
      ? keyboardHeight + BODY_KEYBOARD_EXTRA_PADDING + insets.bottom
      : 0);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.backdrop}
      >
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
            ref={bodyScrollRef}
            style={styles.body}
            contentContainerStyle={[
              styles.bodyContent,
              { paddingBottom: bodyBottomPadding },
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            scrollEventThrottle={16}
            onScroll={handleBodyScroll}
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
                    <View style={styles.nextFieldsRow}>
                      <View style={styles.nextField}>
                        <Text
                          style={styles.nextFieldLabel}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.2}
                        >
                          {nextSet.exercise.trackingType === 'assist_reps'
                            ? '助力（kg）'
                            : '负重（kg）'}
                        </Text>
                        <NumberField
                          value={
                            nextSet.exercise.trackingType === 'assist_reps'
                              ? nextSet.set.assistWeightKg
                              : nextSet.set.weightKg
                          }
                          onValueChange={handleWeightChange}
                          accessibilityLabel={
                            nextSet.exercise.trackingType === 'assist_reps'
                              ? '下一组助力（公斤）'
                              : '下一组负重（公斤）'
                          }
                          placeholder="0"
                          suffix="kg"
                          testID="rest-next-weight"
                          onFocus={handleFieldFocus}
                          inputStyle={styles.nextFieldInput}
                          style={styles.nextNumberField}
                        />
                      </View>
                      {nextSet.exercise.isUnilateral ? (
                        <>
                          <View style={styles.nextField}>
                            <Text
                              style={styles.nextFieldLabel}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.2}
                            >
                              左（次）
                            </Text>
                            <NumberField
                              value={
                                nextSet.set.repsLeft ??
                                nextSet.set.reps ??
                                nextSet.set.targetReps
                              }
                              onValueChange={handleRepsLeftChange}
                              accessibilityLabel="下一组左侧次数"
                              placeholder="0"
                              suffix="次"
                              integerOnly
                              testID="rest-next-reps-left"
                              onFocus={handleFieldFocus}
                              inputStyle={styles.nextFieldInput}
                              style={styles.nextNumberField}
                            />
                          </View>
                          <View style={styles.nextField}>
                            <Text
                              style={styles.nextFieldLabel}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.2}
                            >
                              右（次）
                            </Text>
                            <NumberField
                              value={
                                nextSet.set.repsRight ??
                                nextSet.set.reps ??
                                nextSet.set.targetReps
                              }
                              onValueChange={handleRepsRightChange}
                              accessibilityLabel="下一组右侧次数"
                              placeholder="0"
                              suffix="次"
                              integerOnly
                              testID="rest-next-reps-right"
                              onFocus={handleFieldFocus}
                              inputStyle={styles.nextFieldInput}
                              style={styles.nextNumberField}
                            />
                          </View>
                        </>
                      ) : (
                        <View style={styles.nextField}>
                          <Text
                            style={styles.nextFieldLabel}
                            numberOfLines={1}
                            maxFontSizeMultiplier={1.2}
                          >
                            次数
                          </Text>
                          <NumberField
                            value={nextSet.set.reps ?? nextSet.set.targetReps}
                            onValueChange={handleRepsChange}
                            accessibilityLabel="下一组次数"
                            placeholder="0"
                            suffix="次"
                            integerOnly
                            testID="rest-next-reps"
                            onFocus={handleFieldFocus}
                            inputStyle={styles.nextFieldInput}
                            style={styles.nextNumberField}
                          />
                        </View>
                      )}
                    </View>
                  ) : (
                    <View style={styles.nextFieldsRow}>
                      <View style={styles.nextField}>
                        <Text
                          style={styles.nextFieldLabel}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.2}
                        >
                          时长（秒）
                        </Text>
                        <NumberField
                          value={
                            nextSet.set.durationSeconds ?? nextSet.set.targetReps
                          }
                          onValueChange={handleDurationChange}
                          accessibilityLabel="下一组时长（秒）"
                          placeholder="0"
                          suffix="秒"
                          integerOnly
                          testID="rest-next-duration"
                          onFocus={handleFieldFocus}
                          inputStyle={styles.nextFieldInput}
                          style={styles.nextNumberField}
                        />
                      </View>
                    </View>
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
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.presetRow}
              keyboardShouldPersistTaps="handled"
            >
              {REST_TIMER_PRESET_SECONDS.map((seconds) => {
                const label = formatRestDurationLabel(seconds);
                const selected = currentPresetSeconds === seconds;
                return (
                  <Pressable
                    key={seconds}
                    onPress={() => void setRestDuration(seconds)}
                    accessibilityRole="button"
                    accessibilityLabel={`设为 ${label}`}
                    accessibilityState={{ selected }}
                    testID={`rest-preset-${seconds}`}
                    style={({ pressed }) => [
                      styles.presetButton,
                      selected && styles.presetButtonSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.presetButtonLabel,
                        selected && styles.presetButtonLabelSelected,
                      ]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      maxFontSizeMultiplier={1.2}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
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
  nextFieldsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  nextField: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  nextFieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
  },
  nextNumberField: {
    minWidth: 0,
    width: '100%',
    minHeight: 52,
  },
  nextFieldInput: {
    fontSize: 20,
    fontWeight: '800',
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
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  presetButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 64,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetButtonSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  presetButtonLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  presetButtonLabelSelected: {
    color: colors.surface,
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
