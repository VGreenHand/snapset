import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { evaluateProgressionHint } from '../domain/plan';
import type {
  Exercise,
  ExerciseInheritanceContext,
  SessionExercise,
  TrainingPhaseKind,
  WorkoutSet,
} from '../types/domain';
import { SetRow, type WorkoutSetPatch } from './SetRow';
import { NumberField, Tag } from './components';
import { RestDurationPicker } from './RestDurationPicker';
import { trackingTypeLabel } from './format';
import { useResponsive } from './responsive';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

const EMPTY_SETS: readonly WorkoutSet[] = [];

/** 当次目标微调补丁：只写当日快照，不回写训练计划模板 */
export type ExerciseTargetPatch = {
  targetSets?: number | null;
  targetReps?: number | null;
  restSeconds?: number | null;
};

/** 当前组里已填的最大负重（含未完成组，使减脂期调低重量时能实时提示） */
function pickCurrentWorkingWeightKg(
  sets: readonly WorkoutSet[],
  exercise: Exercise
): number | null {
  if (exercise.trackingType === 'duration') {
    return null;
  }
  const isAssist = exercise.trackingType === 'assist_reps';
  let weighted: number | null = null;
  let fallback: number | null = null;
  for (const set of sets) {
    if (set.deletedAt || set.setType !== 'normal') {
      continue;
    }
    const value = isAssist ? set.assistWeightKg : set.weightKg;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      continue;
    }
    // 已完成的正式组优先，保证与渐进提示口径一致；没有已完成组时回落到已填的最大值
    if (set.isCompleted) {
      weighted = weighted == null ? value : Math.max(weighted, value);
    } else {
      fallback = fallback == null ? value : Math.max(fallback, value);
    }
  }
  return weighted ?? fallback;
}

/** 动作卡片：动作名、肌群、记录方式、单侧标记、上次执行 / 渐进提示与当次目标 */
export function ExerciseCard({
  sessionExercise,
  exercise,
  sets,
  addingSet,
  onAddSet,
  onPatchSet,
  onToggleWarmup,
  onCompleteSet,
  onUncompleteSet,
  onDeleteSet,
  onFieldFocus,
  inheritanceContext,
  activePhaseKind = null,
  onUpdateTargets,
  onSkip,
  collapsed = false,
  onToggleCollapsed,
  readOnly = false,
}: {
  sessionExercise: SessionExercise;
  exercise: Exercise;
  sets: readonly WorkoutSet[] | undefined;
  addingSet: boolean;
  onAddSet: () => void;
  onPatchSet: (setId: string, patch: WorkoutSetPatch) => void | Promise<void>;
  onToggleWarmup: (setId: string) => void;
  onCompleteSet: (setId: string) => void;
  /** 取消完成某一组（已完成组展开编辑态使用） */
  onUncompleteSet?: (setId: string) => void;
  onDeleteSet: (setId: string) => void;
  /** 输入框聚焦时上报屏幕 Y 坐标，供训练页滚动避让键盘 */
  onFieldFocus?: (windowY: number | null) => void;
  inheritanceContext?: ExerciseInheritanceContext;
  activePhaseKind?: TrainingPhaseKind | null;
  onUpdateTargets?: (patch: ExerciseTargetPatch) => void;
  /** 本次不做：仅在本次进行中会话内折叠到底部，绝不修改原训练计划 */
  onSkip?: () => void;
  /** 手风琴折叠态：收起为紧凑大摘要卡；默认展开 */
  collapsed?: boolean;
  /** 点击卡片头部展开 / 收起（支持同时展开多张做超级组） */
  onToggleCollapsed?: () => void;
  /** 只读复盘：训练组只展示简洁摘要，不提供删除 / 完成按钮 */
  readOnly?: boolean;
}) {
  const visibleSets = sets ?? EMPTY_SETS;
  const { rf } = useResponsive();
  const hasCompletedSet = visibleSets.some(
    (set) => !set.deletedAt && set.isCompleted
  );
  const canSkip = typeof onSkip === 'function' && !hasCompletedSet;
  // 正式组进度：热身组不计入；动态展示序号按当前卡片内剩余未删正式组从 1 编排
  const normalSets = visibleSets.filter(
    (set) => !set.deletedAt && set.setType === 'normal'
  );
  const completedNormalCount = normalSets.filter((set) => set.isCompleted).length;
  const progressTotal = Math.max(
    sessionExercise.targetSets ?? 0,
    normalSets.length
  );
  const allNormalCompleted =
    normalSets.length > 0 &&
    normalSets.every((set) => set.isCompleted) &&
    (sessionExercise.targetSets == null ||
      completedNormalCount >= sessionExercise.targetSets);
  const progressLabel = allNormalCompleted
    ? `已完成 ${completedNormalCount}/${progressTotal} ✓`
    : completedNormalCount > 0
      ? `进行中 ${completedNormalCount}/${progressTotal}`
      : `未开始 ${completedNormalCount}/${progressTotal}`;
  const displayIndexBySetId = new Map<string, number>();
  normalSets.forEach((set, index) => {
    displayIndexBySetId.set(set.id, index + 1);
  });

  // 当天临时目标微调：默认收起；外部目标变化时同步草稿
  const [editingTargets, setEditingTargets] = useState(false);
  const [draftSets, setDraftSets] = useState<number | null>(sessionExercise.targetSets);
  const [draftReps, setDraftReps] = useState<number | null>(sessionExercise.targetReps);
  const [draftRestSeconds, setDraftRestSeconds] = useState<number | null>(
    sessionExercise.restSeconds
  );

  useEffect(() => {
    if (!editingTargets) {
      setDraftSets(sessionExercise.targetSets);
      setDraftReps(sessionExercise.targetReps);
      setDraftRestSeconds(sessionExercise.restSeconds);
    }
  }, [
    editingTargets,
    sessionExercise.targetSets,
    sessionExercise.targetReps,
    sessionExercise.restSeconds,
  ]);

  const currentWorkingWeightKg = pickCurrentWorkingWeightKg(visibleSets, exercise);
  const progressionHint = evaluateProgressionHint({
    completedAsPlanned: inheritanceContext?.completedAsPlanned ?? false,
    phaseKind: activePhaseKind ?? null,
    trackingType: exercise.trackingType,
    lastWorkingWeightKg: inheritanceContext?.lastWorkingWeightKg,
    previousSessionWeightKg: inheritanceContext?.previousSessionWeightKg,
    currentWorkingWeightKg,
  });

  const lastPerformanceText = inheritanceContext?.lastPerformanceText ?? null;
  const hasInheritedWeight =
    inheritanceContext?.inheritedWeightKg != null ||
    inheritanceContext?.inheritedAssistWeightKg != null;
  const otherWeekTypeHint = hasInheritedWeight
    ? null
    : inheritanceContext?.otherWeekTypeHint ?? null;

  const targetRepsLabel = exercise.trackingType === 'duration' ? '目标秒数' : '目标次数';
  const targetSummary =
    sessionExercise.targetSets != null && sessionExercise.targetReps != null
      ? `目标 ${sessionExercise.targetSets}×${sessionExercise.targetReps}${
          exercise.trackingType === 'duration' ? '秒' : ''
        }`
      : sessionExercise.targetSets != null
        ? `目标 ${sessionExercise.targetSets} 组`
        : sessionExercise.targetReps != null
          ? `目标 ${sessionExercise.targetReps}${exercise.trackingType === 'duration' ? '秒' : '次'}`
          : '设当天目标';
  const targetSummaryWithRest =
    sessionExercise.restSeconds != null
      ? `${targetSummary} · 休息 ${sessionExercise.restSeconds}秒`
      : targetSummary;

  const closeTargets = () => {
    setEditingTargets(false);
    setDraftSets(sessionExercise.targetSets);
    setDraftReps(sessionExercise.targetReps);
    setDraftRestSeconds(sessionExercise.restSeconds);
  };

  const applyTargets = () => {
    onUpdateTargets?.({
      targetSets: draftSets == null ? null : Math.round(draftSets),
      targetReps: draftReps == null ? null : Math.round(draftReps),
      restSeconds:
        draftRestSeconds == null || draftRestSeconds <= 0
          ? null
          : Math.round(draftRestSeconds),
    });
    setEditingTargets(false);
  };

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Pressable
          onPress={onToggleCollapsed}
          disabled={!onToggleCollapsed}
          accessibilityRole="button"
          accessibilityLabel={`${collapsed ? '展开' : '收起'}${exercise.name}，${progressLabel}`}
          accessibilityState={{ expanded: !collapsed }}
          style={({ pressed }) => [
            styles.headerToggle,
            pressed && onToggleCollapsed != null && styles.pressed,
          ]}
        >
          <View style={styles.headerText}>
            <Text
              style={[styles.name, { fontSize: rf(19) }]}
              numberOfLines={2}
              maxFontSizeMultiplier={1.2}
            >
              {exercise.name}
            </Text>
            <Text
              style={[styles.meta, { fontSize: rf(13) }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {exercise.muscleGroup} · {trackingTypeLabel(exercise.trackingType)}
            </Text>
          </View>
          <View style={styles.tags}>
            {exercise.isUnilateral ? <Tag label="单侧" tone="accent" /> : null}
            <Tag
              label={progressLabel}
              tone={
                allNormalCompleted
                  ? 'done'
                  : completedNormalCount > 0
                    ? 'accent'
                    : 'neutral'
              }
            />
            {onToggleCollapsed ? (
              <Text style={styles.collapseGlyph} maxFontSizeMultiplier={1.2}>
                {collapsed ? '▸' : '▾'}
              </Text>
            ) : null}
          </View>
        </Pressable>
        {canSkip ? (
          <Pressable
            onPress={onSkip}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`本次不做：${exercise.name}`}
            style={({ pressed }) => [
              styles.skipButton,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={styles.skipButtonLabel}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              本次不做
            </Text>
          </Pressable>
        ) : null}
      </View>

      {collapsed ? (
        <Pressable
          onPress={onToggleCollapsed}
          disabled={!onToggleCollapsed}
          accessibilityRole="button"
          accessibilityLabel={`展开${exercise.name}详细训练组`}
          style={({ pressed }) => [
            styles.collapsedSummary,
            pressed && onToggleCollapsed != null && styles.pressed,
          ]}
        >
          <Text
            style={styles.lastPerformance}
            numberOfLines={2}
            maxFontSizeMultiplier={1.2}
          >
            {lastPerformanceText ?? '暂无上次记录'}
          </Text>
        </Pressable>
      ) : (
        <>
      {lastPerformanceText || progressionHint || otherWeekTypeHint ? (
        <View style={styles.contextRow}>
          {lastPerformanceText ? (
            <Text style={styles.lastPerformance}>{lastPerformanceText}</Text>
          ) : null}
          {progressionHint ? (
            <View style={styles.hintTag}>
              <Text style={styles.hintTagLabel}>{progressionHint}</Text>
            </View>
          ) : null}
          {otherWeekTypeHint ? (
            <Text style={styles.otherWeekHint}>{otherWeekTypeHint}</Text>
          ) : null}
        </View>
      ) : null}

      {onUpdateTargets ? (
        <View style={styles.targetBlock}>
          <View style={styles.targetRow}>
            <Pressable
              onPress={() => setEditingTargets((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel={
                sessionExercise.targetSets != null || sessionExercise.targetReps != null
                  ? `调整当天目标：${targetSummary}`
                  : `为${exercise.name}设当天目标`
              }
              accessibilityState={{ expanded: editingTargets }}
              style={({ pressed }) => [
                styles.targetButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.targetButtonLabel}>{targetSummaryWithRest}</Text>
            </Pressable>
          </View>
          {editingTargets ? (
            <View style={styles.targetEditor}>
              <View style={styles.targetField}>
                <Text style={styles.targetFieldLabel}>目标组数</Text>
                <NumberField
                  value={draftSets}
                  placeholder="—"
                  accessibilityLabel={`${exercise.name} 当天目标组数`}
                  integerOnly
                  onValueChange={setDraftSets}
                  onFocus={onFieldFocus}
                />
              </View>
              <View style={styles.targetField}>
                <Text style={styles.targetFieldLabel}>{targetRepsLabel}</Text>
                <NumberField
                  value={draftReps}
                  placeholder="—"
                  accessibilityLabel={`${exercise.name} ${targetRepsLabel}`}
                  integerOnly
                  onValueChange={setDraftReps}
                  onFocus={onFieldFocus}
                />
              </View>
              <View style={styles.targetField}>
                <Text style={styles.targetFieldLabel}>组间休息</Text>
                <RestDurationPicker
                  value={draftRestSeconds}
                  placeholder="未设置"
                  accessibilityLabel={`${exercise.name} 组间休息`}
                  onValueChange={setDraftRestSeconds}
                  testID={`exercise-rest-${sessionExercise.id}`}
                  style={styles.targetRestPicker}
                />
              </View>
              <View style={styles.targetActions}>
                <Pressable
                  onPress={closeTargets}
                  accessibilityRole="button"
                  accessibilityLabel="取消调整当天目标"
                  style={({ pressed }) => [
                    styles.targetCancelButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.targetCancelLabel}>取消</Text>
                </Pressable>
                <Pressable
                  onPress={applyTargets}
                  accessibilityRole="button"
                  accessibilityLabel="应用当天目标"
                  style={({ pressed }) => [
                    styles.targetApplyButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.targetApplyLabel}>应用</Text>
                </Pressable>
              </View>
              <Text style={styles.targetHint}>仅改本次，不修改原训练计划</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.sets}>
        {visibleSets.map((set) => (
          <SetRow
            key={set.id}
            set={set}
            exercise={exercise}
            displayIndex={displayIndexBySetId.get(set.id) ?? set.setIndex}
            onPatch={(patch) => onPatchSet(set.id, patch)}
            onToggleWarmup={() => onToggleWarmup(set.id)}
            onComplete={() => onCompleteSet(set.id)}
            onUncomplete={
              onUncompleteSet ? () => onUncompleteSet(set.id) : undefined
            }
            onDelete={() => onDeleteSet(set.id)}
            onFieldFocus={onFieldFocus}
            readOnly={readOnly}
          />
        ))}
      </View>

      <Pressable
        onPress={onAddSet}
        disabled={addingSet}
        accessibilityRole="button"
        accessibilityLabel={`为${exercise.name}添加一组`}
        style={({ pressed }) => [
          styles.addSetButton,
          pressed && !addingSet && styles.pressed,
          addingSet && styles.disabled,
        ]}
      >
        {addingSet ? (
          <ActivityIndicator color={colors.textMuted} />
        ) : (
          <Text style={styles.addSetLabel}>+ 添加一组</Text>
        )}
      </Pressable>

      {visibleSets.length === 0 ? (
        <Text style={styles.hint}>本动作还没有训练组，点上方按钮开始记录。</Text>
      ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  headerToggle: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.text,
  },
  meta: {
    marginTop: 2,
    fontSize: 13,
    color: colors.textMuted,
  },
  tags: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
  headerActions: {
    alignItems: 'flex-end',
    gap: spacing.xs,
    flexShrink: 0,
    maxWidth: '52%',
  },
  collapseGlyph: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textMuted,
  },
  collapsedSummary: {
    paddingVertical: spacing.xs,
    minHeight: MIN_TOUCH_SIZE,
    justifyContent: 'center',
  },
  skipButton: {
    minHeight: 32,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipButtonLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
  },
  contextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  lastPerformance: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  hintTag: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.warmupSoft,
    borderWidth: 1,
    borderColor: colors.warmupBorder,
  },
  hintTagLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.warmup,
  },
  otherWeekHint: {
    fontSize: 12,
    color: colors.textFaint,
  },
  targetBlock: {
    gap: spacing.sm,
  },
  targetRow: {
    flexDirection: 'row',
  },
  targetButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetButtonLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  targetEditor: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  targetField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  targetFieldLabel: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  targetRestPicker: {
    minWidth: 96,
    flexShrink: 0,
  },
  targetActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  targetCancelButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetCancelLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
  },
  targetApplyButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetApplyLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.surface,
  },
  targetHint: {
    fontSize: 12,
    color: colors.textMuted,
  },
  sets: {
    gap: spacing.sm,
  },
  addSetButton: {
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  addSetLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  hint: {
    fontSize: 12,
    color: colors.textMuted,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});

export { EMPTY_SETS };
