import { Pressable, StyleSheet, Text, View } from 'react-native';

import { evaluateProgressionHint } from '../domain/plan';
import type {
  Exercise,
  ExerciseInheritanceContext,
  SessionExercise,
  TrainingPhaseKind,
  WorkoutSet,
} from '../types/domain';
import { Tag } from './components';
import { trackingTypeLabel } from './format';
import { useResponsive } from './responsive';
import { colors, radius, shadows, spacing } from './theme';

const EMPTY_SETS: readonly WorkoutSet[] = [];

/** 当前训练组里已填的最大负重（含未完成组，使减脂期调低重量时能实时提示） */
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
    if (set.isCompleted) {
      weighted = weighted == null ? value : Math.max(weighted, value);
    } else {
      fallback = fallback == null ? value : Math.max(fallback, value);
    }
  }
  return weighted ?? fallback;
}

/**
 * 一级今日动作清单卡片：只展示动作摘要，不原地展开训练组。
 * 整卡点击进入二级动作记录页；右侧提供「本次不做」与进入箭头。
 */
export function ExerciseSummaryCard({
  sessionExercise,
  exercise,
  sets,
  inheritanceContext,
  activePhaseKind = null,
  onPress,
  onSkip,
}: {
  sessionExercise: SessionExercise;
  exercise: Exercise;
  sets: readonly WorkoutSet[] | undefined;
  inheritanceContext?: ExerciseInheritanceContext;
  activePhaseKind?: TrainingPhaseKind | null;
  onPress: () => void;
  onSkip?: () => void;
}) {
  const visibleSets = sets ?? EMPTY_SETS;
  const { rf } = useResponsive();
  const hasCompletedSet = visibleSets.some(
    (set) => !set.deletedAt && set.isCompleted
  );
  const canSkip = typeof onSkip === 'function' && !hasCompletedSet;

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

  const statusAccentColor = allNormalCompleted
    ? colors.done
    : completedNormalCount > 0
      ? colors.accent
      : colors.borderStrong;
  const progressShort = allNormalCompleted
    ? `✓ ${completedNormalCount}/${progressTotal}`
    : `${completedNormalCount}/${progressTotal}`;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`进入${exercise.name}，${progressLabel}`}
      testID={`exercise-summary-${sessionExercise.id}`}
      style={({ pressed }) => [
        styles.card,
        allNormalCompleted && styles.cardCompleted,
        pressed && styles.pressed,
      ]}
    >
      <View
        style={[styles.statusRail, { backgroundColor: statusAccentColor }]}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <View style={styles.cardBody}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text
            style={[styles.name, allNormalCompleted && styles.nameCompleted, { fontSize: rf(18) }]}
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
          <View style={styles.tags}>
            {exercise.isUnilateral ? <Tag label="单侧动作" tone="accent" /> : null}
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
          </View>
        </View>
        <View style={styles.right}>
          <View
            style={[
              styles.progressPill,
              allNormalCompleted && styles.progressPillDone,
              !allNormalCompleted && completedNormalCount > 0 && styles.progressPillActive,
            ]}
          >
            <Text
              style={[
                styles.progressPillText,
                allNormalCompleted && styles.progressPillTextDone,
                !allNormalCompleted && completedNormalCount > 0 && styles.progressPillTextActive,
              ]}
              maxFontSizeMultiplier={1.2}
            >
              {progressShort}
            </Text>
          </View>
          {canSkip ? (
            <Pressable
              onPress={(event) => {
                event.stopPropagation?.();
                onSkip?.();
              }}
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
      </View>

      <View style={styles.contextRow}>
        <Text
          style={styles.lastPerformance}
          numberOfLines={2}
          maxFontSizeMultiplier={1.2}
        >
          {lastPerformanceText ?? '暂无上次记录'}
        </Text>
        {progressionHint ? (
          <View style={styles.hintTag}>
            <Text style={styles.hintTagLabel}>{progressionHint}</Text>
          </View>
        ) : null}
        {otherWeekTypeHint ? (
          <Text style={styles.otherWeekHint}>{otherWeekTypeHint}</Text>
        ) : null}
      </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    overflow: 'hidden',
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderLight,
    ...shadows.card,
  },
  cardCompleted: {
    backgroundColor: colors.surfaceSubtle,
  },
  statusRail: {
    width: 4,
    flexShrink: 0,
  },
  cardBody: {
    flex: 1,
    minWidth: 0,
    padding: spacing.md,
    gap: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  name: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  nameCompleted: {
    color: colors.textMuted,
  },
  meta: {
    marginTop: 2,
    fontSize: 13,
    color: colors.textMuted,
  },
  tags: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  right: {
    alignItems: 'flex-end',
    gap: spacing.xs,
    flexShrink: 0,
  },
  progressPill: {
    minWidth: 48,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressPillActive: {
    backgroundColor: colors.accentSoft,
  },
  progressPillDone: {
    backgroundColor: colors.doneSoft,
  },
  progressPillText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  progressPillTextActive: {
    color: colors.accent,
  },
  progressPillTextDone: {
    color: colors.done,
  },
  skipButton: {
    minHeight: 32,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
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
  pressed: {
    opacity: 0.6,
  },
});
