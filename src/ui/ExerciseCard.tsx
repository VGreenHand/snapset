import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Exercise, SessionExercise, WorkoutSet } from '../types/domain';
import { SetRow, type WorkoutSetPatch } from './SetRow';
import { Tag } from './components';
import { trackingTypeLabel } from './format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

const EMPTY_SETS: readonly WorkoutSet[] = [];

/** 动作卡片：动作名、肌群、记录方式、单侧标记与当天全部训练组 */
export function ExerciseCard({
  sessionExercise,
  exercise,
  sets,
  addingSet,
  onAddSet,
  onPatchSet,
  onToggleWarmup,
  onCompleteSet,
}: {
  sessionExercise: SessionExercise;
  exercise: Exercise;
  sets: readonly WorkoutSet[] | undefined;
  addingSet: boolean;
  onAddSet: () => void;
  onPatchSet: (setId: string, patch: WorkoutSetPatch) => void;
  onToggleWarmup: (setId: string) => void;
  onCompleteSet: (setId: string) => void;
}) {
  const visibleSets = sets ?? EMPTY_SETS;
  const completedCount = visibleSets.filter((set) => set.isCompleted).length;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.name}>{exercise.name}</Text>
          <Text style={styles.meta}>
            {exercise.muscleGroup} · {trackingTypeLabel(exercise.trackingType)}
          </Text>
        </View>
        <View style={styles.tags}>
          {exercise.isUnilateral ? <Tag label="单侧" tone="accent" /> : null}
          <Tag label={`${completedCount}/${visibleSets.length} 完成`} />
        </View>
      </View>

      <View style={styles.sets}>
        {visibleSets.map((set) => (
          <SetRow
            key={set.id}
            set={set}
            exercise={exercise}
            onPatch={(patch) => onPatchSet(set.id, patch)}
            onToggleWarmup={() => onToggleWarmup(set.id)}
            onComplete={() => onCompleteSet(set.id)}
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
