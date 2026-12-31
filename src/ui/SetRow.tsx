import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Exercise, WorkoutSet } from '../types/domain';
import { formatClock, formatKg } from './format';
import { NumberField, Tag } from './components';
import { useResponsive } from './responsive';
import { colors, MIN_TOUCH_SIZE, radius, shadows, spacing } from './theme';

export type WorkoutSetPatch = Partial<
  Pick<
    WorkoutSet,
    'weightKg' | 'reps' | 'repsLeft' | 'repsRight' | 'durationSeconds' | 'assistWeightKg'
  >
>;

export type ExerciseWeightMode = 'weighted' | 'bodyweight';

function MetricField({
  value,
  onValueChange,
  suffix,
  accessibilityLabel,
  integerOnly = false,
  testID,
  onFocus,
}: {
  value: number | null;
  onValueChange: (value: number | null) => void;
  suffix?: string;
  accessibilityLabel: string;
  integerOnly?: boolean;
  testID?: string;
  onFocus?: (windowY: number | null) => void;
}) {
  return (
    <View style={styles.metricField}>
      <NumberField
        value={value}
        onValueChange={onValueChange}
        placeholder="0"
        suffix={suffix}
        accessibilityLabel={accessibilityLabel}
        integerOnly={integerOnly}
        testID={testID}
        onFocus={onFocus}
        inputStyle={styles.metricFieldInput}
        style={styles.metricFieldBox}
      />
    </View>
  );
}

/**
 * 一个训练组：
 * - 未完成组默认展开：顶行左侧保留 × 删除 + 组序号 / 热身切换标签 + 组名，
 *   中间为并排自填数字输入，正下方通栏大按钮「✓ 完成本组」；
 * - 已完成组默认自动折叠为紧凑单行摘要（不显示 × 删除），点击展开可编辑 / 取消完成 / 收起；
 * - 历史只读复盘（readOnly）仅展示简洁摘要，不提供删除与完成按钮。
 * 数字输入每次变更都交给父级落盘（persist-first）。
 */
export function SetRow({
  set,
  exercise,
  displayIndex,
  onPatch,
  onToggleWarmup,
  onComplete,
  onUncomplete,
  onDelete,
  onFieldFocus,
  readOnly = false,
  expanded: expandedProp,
  onToggleExpanded,
  hideCompleteButton = false,
  onTimerStartedAtChange,
  exerciseWeightMode,
}: {
  set: WorkoutSet;
  exercise: Exercise;
  /** 当前卡片内剩余未删正式组的动态序号（从 1 开始；热身组仍显示 W） */
  displayIndex: number;
  onPatch: (patch: WorkoutSetPatch) => void | Promise<void>;
  onToggleWarmup: () => void;
  onComplete: () => void;
  /** 取消完成（仅已完成组展开编辑态可用） */
  onUncomplete?: () => void;
  onDelete: () => void;
  /** 输入框聚焦时上报屏幕 Y 坐标，供训练页滚动避让键盘 */
  onFieldFocus?: (windowY: number | null) => void;
  /** 只读复盘：仅展示简洁摘要，不展示删除 / 完成按钮 */
  readOnly?: boolean;
  /** 受控展开态：传入时由父级单手风琴控制，同一时间最多展开一组 */
  expanded?: boolean;
  /** 点击折叠行 / 展开行头部切换展开态（受控时由父级切换） */
  onToggleExpanded?: () => void;
  /** 隐藏组卡片内部的完成 / 取消完成按钮（供二级页底部唯一「完成此组」按钮使用） */
  hideCompleteButton?: boolean;
  /** 计时开始 / 停止时上报时间戳，供父级底部主按钮结算时长 */
  onTimerStartedAtChange?: (startedAt: number | null) => void;
  /** 动作级负重 / 自重模式：传入后隐藏组内切换并按该模式显示，未传入时保留组内切换 */
  exerciseWeightMode?: ExerciseWeightMode;
}) {
  const isWarmup = set.setType === 'warmup';
  const { rf } = useResponsive();
  const isControlled = expandedProp !== undefined;
  const [timerStartedAt, setTimerStartedAt] = useState<number | null>(null);
  const [timerNow, setTimerNow] = useState(() => Date.now());
  // 非受控模式保留旧行为：未完成组默认展开，已完成组自动折叠；
  // 受控模式完全由父级的 expanded / onToggleExpanded 决定。
  const [internalExpanded, setInternalExpanded] = useState<boolean>(() =>
    readOnly ? false : !set.isCompleted
  );
  const isExpanded = readOnly
    ? false
    : isControlled
      ? Boolean(expandedProp)
      : internalExpanded;

  useEffect(() => {
    if (!readOnly && !isControlled) {
      setInternalExpanded(!set.isCompleted);
    }
  }, [isControlled, readOnly, set.isCompleted]);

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

  // 自重 / 负重本地态：仅由用户切换或初始负重为 0 时决定，负重态临时清成 0 不跳走；
  // 外部更新（如第 1 组完成后自动跟随到第 2 组）同步刷新开关状态。
  const [isBodyweight, setIsBodyweight] = useState(set.weightKg === 0);
  const prevWeightKgRef = useRef<number | null>(set.weightKg);

  useEffect(() => {
    const prev = prevWeightKgRef.current;
    if (prev === set.weightKg) {
      return;
    }
    prevWeightKgRef.current = set.weightKg;
    if (set.weightKg != null && set.weightKg > 0) {
      setIsBodyweight(false);
    } else if (set.weightKg === 0 && (!isExpanded || prev == null)) {
      setIsBodyweight(true);
    }
  }, [isExpanded, set.weightKg]);

  const handleCompletePress = () => {
    if (readOnly || set.isCompleted) {
      return;
    }
    if (timerStartedAt == null) {
      onComplete();
      return;
    }
    const elapsed = Math.max(1, Math.round((Date.now() - timerStartedAt) / 1000));
    setTimerStartedAt(null);
    onTimerStartedAtChange?.(null);
    setTimerNow(Date.now());
    // 先写回已流逝秒数，再触发完成，避免计时动作结算与打勾落盘竞争
    void Promise.resolve(onPatch({ durationSeconds: elapsed }))
      .catch(() => undefined)
      .finally(() => onComplete());
  };

  const handleUncompletePress = () => {
    if (readOnly || !set.isCompleted) {
      return;
    }
    onUncomplete?.();
  };

  const handleTimerPress = () => {
    if (timerStartedAt == null) {
      const startedAt = Date.now();
      setTimerNow(startedAt);
      setTimerStartedAt(startedAt);
      onTimerStartedAtChange?.(startedAt);
      return;
    }
    const elapsed = Math.max(1, Math.round((Date.now() - timerStartedAt) / 1000));
    setTimerStartedAt(null);
    onTimerStartedAtChange?.(null);
    setTimerNow(Date.now());
    onPatch({ durationSeconds: elapsed });
  };

  // 展开态收起或组被外部标记完成时停止内部计时，避免后台继续走表；
  // 未完成组收起时先把已流逝秒数写回，已完成组由完成动作自行结算。
  useEffect(() => {
    if (timerStartedAt == null) {
      return;
    }
    if (isExpanded && !set.isCompleted) {
      return;
    }
    const elapsed = Math.max(1, Math.round((Date.now() - timerStartedAt) / 1000));
    setTimerStartedAt(null);
    setTimerNow(Date.now());
    onTimerStartedAtChange?.(null);
    if (!set.isCompleted) {
      void Promise.resolve(onPatch({ durationSeconds: elapsed })).catch(
        () => undefined
      );
    }
  }, [
    isExpanded,
    onPatch,
    onTimerStartedAtChange,
    set.isCompleted,
    timerStartedAt,
  ]);

  const handleToggleExpanded = () => {
    if (readOnly) {
      return;
    }
    if (onToggleExpanded) {
      onToggleExpanded();
      return;
    }
    if (!isControlled) {
      setInternalExpanded((previous) => !previous);
    }
  };

  const buildActualSummary = (): string => {
    if (exercise.trackingType === 'duration') {
      return set.durationSeconds == null
        ? '时长待记录'
        : formatClock(set.durationSeconds);
    }
    const repsText = exercise.isUnilateral
      ? set.repsLeft != null || set.repsRight != null
        ? `左 ${set.repsLeft ?? 0} / 右 ${set.repsRight ?? 0} 次`
        : set.reps != null
          ? `${set.reps} 次/侧`
          : '次数待记录'
      : set.reps != null
        ? `${set.reps} 次`
        : '次数待记录';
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
  };

  const actualSummary = buildActualSummary();

  const repsFields = exercise.isUnilateral ? (
    <>
      <View style={styles.sideMetricField}>
        <Text style={styles.inlineFieldLabel} maxFontSizeMultiplier={1.2}>
          左
        </Text>
        <MetricField
          value={set.repsLeft}
          onValueChange={(reps) => onPatch({ repsLeft: reps })}
          suffix="次"
          accessibilityLabel="左侧次数"
          integerOnly
          testID={`set-reps-left-${set.id}`}
          onFocus={onFieldFocus}
        />
      </View>
      <View style={styles.sideMetricField}>
        <Text style={styles.inlineFieldLabel} maxFontSizeMultiplier={1.2}>
          右
        </Text>
        <MetricField
          value={set.repsRight}
          onValueChange={(reps) => onPatch({ repsRight: reps })}
          suffix="次"
          accessibilityLabel="右侧次数"
          integerOnly
          testID={`set-reps-right-${set.id}`}
          onFocus={onFieldFocus}
        />
      </View>
    </>
  ) : (
    <MetricField
      value={set.reps}
      onValueChange={(reps) => onPatch({ reps })}
      suffix="次"
      accessibilityLabel="次数"
      integerOnly
      testID={`set-reps-${set.id}`}
      onFocus={onFieldFocus}
    />
  );

  if (readOnly) {
    return (
      <View
        testID={`set-row-readonly-${set.id}`}
        style={[
          styles.card,
          styles.cardCollapsed,
          isWarmup && styles.cardWarmup,
          set.isCompleted && styles.cardDone,
        ]}
      >
        <View style={styles.collapsedRow}>
          <View style={[styles.badge, isWarmup && styles.badgeWarmup]}>
            <Text
              style={[styles.badgeLabel, isWarmup && styles.badgeLabelWarmup]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {isWarmup ? 'W' : displayIndex}
            </Text>
          </View>
          <View style={styles.collapsedText}>
            <Text
              style={styles.collapsedTitle}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {setDisplayName}
            </Text>
            <Text
              style={styles.collapsedSummary}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {actualSummary}
            </Text>
          </View>
          <Tag
            label={set.isCompleted ? '已完成' : '未完成'}
            tone={set.isCompleted ? 'done' : 'neutral'}
          />
        </View>
      </View>
    );
  }

  if (!isExpanded) {
    return (
      <Pressable
        onPress={handleToggleExpanded}
        accessibilityRole="button"
        accessibilityLabel={`展开${setDisplayName}，${actualSummary}，${
          set.isCompleted ? '已完成' : '未完成'
        }`}
        accessibilityState={{ expanded: false }}
        testID={`set-collapsed-${set.id}`}
        style={({ pressed }) => [
          styles.card,
          styles.cardCollapsed,
          isWarmup && styles.cardWarmup,
          set.isCompleted && styles.cardDone,
          pressed && styles.pressed,
        ]}
      >
        <View style={styles.collapsedRow}>
          <View style={[styles.badge, isWarmup && styles.badgeWarmup]}>
            <Text
              style={[styles.badgeLabel, isWarmup && styles.badgeLabelWarmup]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {isWarmup ? 'W' : displayIndex}
            </Text>
          </View>
          <View style={styles.collapsedText}>
            <Text
              style={styles.collapsedTitle}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {setDisplayName}
            </Text>
            <Text
              style={styles.collapsedSummary}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {actualSummary}
            </Text>
          </View>
          <Tag
            label={set.isCompleted ? '✓ 已完成' : '未完成'}
            tone={set.isCompleted ? 'done' : 'neutral'}
          />
          <Text style={styles.expandGlyph} maxFontSizeMultiplier={1.2}>
            ▾
          </Text>
        </View>
      </Pressable>
    );
  }

  return (
    <View
      testID={`set-row-${set.id}`}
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
            testID={`set-delete-${set.id}`}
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
        <Pressable
          onPress={isControlled || set.isCompleted ? handleToggleExpanded : undefined}
          disabled={!isControlled && !set.isCompleted}
          accessibilityRole={isControlled || set.isCompleted ? 'button' : undefined}
          accessibilityLabel={
            isControlled || set.isCompleted ? `收起${setDisplayName}` : setDisplayName
          }
          accessibilityState={
            isControlled || set.isCompleted
              ? { disabled: false, expanded: true }
              : undefined
          }
          style={styles.headerText}
        >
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
              目标 {set.targetReps} {exercise.trackingType === 'duration' ? '秒' : '次'}
            </Text>
          ) : null}
        </Pressable>
        {set.isCompleted ? <Tag label="已完成" tone="done" /> : null}
      </View>

      {exercise.trackingType === 'weight_reps' ? (
        <View style={styles.controlGroup}>
          {exerciseWeightMode === undefined ? (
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
          ) : null}
          <View style={styles.metricFieldsRow}>
            {(exerciseWeightMode !== undefined
              ? exerciseWeightMode === 'bodyweight'
              : isBodyweight) ? (
              <View style={styles.bodyweightBox}>
                <Text
                  style={styles.bodyweightLabel}
                  maxFontSizeMultiplier={1.2}
                >
                  {exerciseWeightMode === undefined ? '自重（无需负重）' : '自重'}
                </Text>
              </View>
            ) : (
              <>
                <MetricField
                  value={set.weightKg}
                  onValueChange={(value) => onPatch({ weightKg: value })}
                  suffix="kg"
                  accessibilityLabel="负重（公斤）"
                  testID={`set-weight-${set.id}`}
                  onFocus={onFieldFocus}
                />
                <Text
                  style={styles.metricOperator}
                  maxFontSizeMultiplier={1.2}
                >
                  ×
                </Text>
              </>
            )}
            {repsFields}
          </View>
        </View>
      ) : null}

      {exercise.trackingType === 'assist_reps' ? (
        <View style={styles.controlGroup}>
          <View style={styles.metricFieldsRow}>
            <Text style={styles.inlineFieldLabel} maxFontSizeMultiplier={1.2}>
              助力
            </Text>
            <MetricField
              value={set.assistWeightKg}
              onValueChange={(value) => onPatch({ assistWeightKg: value })}
              suffix="kg"
              accessibilityLabel="助力（公斤）"
              testID={`set-assist-${set.id}`}
              onFocus={onFieldFocus}
            />
            <Text style={styles.metricOperator} maxFontSizeMultiplier={1.2}>
              ×
            </Text>
            {repsFields}
          </View>
        </View>
      ) : null}

      {exercise.trackingType === 'duration' ? (
        <View style={styles.controlGroup}>
          <View style={styles.metricFieldsRow}>
            <MetricField
              value={liveSeconds ?? set.durationSeconds}
              onValueChange={(value) => onPatch({ durationSeconds: value })}
              suffix="秒"
              accessibilityLabel="时长（秒）"
              integerOnly
              testID={`set-duration-${set.id}`}
              onFocus={onFieldFocus}
            />
            <Pressable
              onPress={handleTimerPress}
              accessibilityRole="button"
              accessibilityLabel={
                timerStartedAt == null ? '开始计时' : '暂停计时'
              }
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
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                {timerStartedAt == null
                  ? '开始计时'
                  : `暂停计时 · ${formatClock(durationSeconds)}`}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {hideCompleteButton ? null : (
        <Pressable
          onPress={set.isCompleted ? handleUncompletePress : handleCompletePress}
          disabled={set.isCompleted && !onUncomplete}
          accessibilityRole="button"
          accessibilityLabel={set.isCompleted ? '取消完成这一组' : '完成这一组'}
          accessibilityState={{
            disabled: set.isCompleted && !onUncomplete,
          }}
          testID={`set-complete-${set.id}`}
          style={({ pressed }) => [
            styles.completeButton,
            set.isCompleted && styles.completeButtonUndo,
            pressed && !(set.isCompleted && !onUncomplete) && styles.pressed,
            set.isCompleted && !onUncomplete && styles.disabled,
          ]}
        >
          <Text
            style={[
              styles.completeButtonLabel,
              set.isCompleted && styles.completeButtonLabelUndo,
            ]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
          >
            {set.isCompleted ? '取消完成' : '✓ 完成本组'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.accent,
    backgroundColor: colors.surface,
    padding: spacing.md,
    gap: spacing.md,
    ...shadows.card,
  },
  cardCollapsed: {
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingVertical: spacing.sm,
    minHeight: MIN_TOUCH_SIZE,
    justifyContent: 'center',
    shadowOpacity: 0.02,
    elevation: 0,
  },
  cardWarmup: {
    borderColor: colors.warmupBorder,
    backgroundColor: colors.warmupSoft,
  },
  cardDone: {
    borderWidth: 1,
    borderColor: colors.doneSoft,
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
  collapsedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minWidth: 0,
  },
  collapsedText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  collapsedTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  collapsedSummary: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  expandGlyph: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textMuted,
  },
  controlGroup: {
    gap: spacing.sm,
  },
  weightModeSwitch: {
    alignSelf: 'flex-start',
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
  bodyweightBox: {
    flex: 1,
    minWidth: 0,
    minHeight: 50,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyweightLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textMuted,
    textAlign: 'center',
  },
  metricFieldsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  metricField: {
    flex: 1,
    minWidth: 0,
  },
  sideMetricField: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  inlineFieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
    flexShrink: 0,
  },
  metricOperator: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textMuted,
    flexShrink: 0,
  },
  metricFieldBox: {
    minWidth: 0,
    width: '100%',
    minHeight: 50,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSubtle,
    borderColor: colors.border,
  },
  metricFieldInput: {
    fontSize: 20,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  timerButton: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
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
  completeButton: {
    minHeight: 56,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  completeButtonUndo: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  completeButtonLabel: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.surface,
  },
  completeButtonLabelUndo: {
    color: colors.text,
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
