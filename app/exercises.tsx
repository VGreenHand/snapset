import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EXERCISE_SEEDS } from '../src/db/seedExercises';
import { useWorkoutStore } from '../src/store/workoutStore';
import type { MuscleGroup, TrackingType } from '../src/types/domain';
import { ExerciseFilterBar } from '../src/ui/ExerciseFilterBar';
import {
  ChipRow,
  EmptyState,
  PrimaryButton,
  Screen,
  SecondaryButton,
  SheetModal,
  Tag,
  TopBar,
} from '../src/ui/components';
import {
  filterExercises,
  MUSCLE_GROUPS,
  trackingTypeLabel,
  type MuscleFilter,
} from '../src/ui/format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../src/ui/theme';

const TRACKING_OPTIONS: readonly TrackingType[] = [
  'weight_reps',
  'duration',
  'assist_reps',
];

/** 动作库：内置 35 个 + 自定义动作，支持搜索、7 大肌群筛选与新建。 */
export default function ExercisesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const initialized = useWorkoutStore((state) => state.initialized);
  const exercises = useWorkoutStore((state) => state.exercises);
  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const createCustomExercise = useWorkoutStore(
    (state) => state.createCustomExercise
  );

  const [query, setQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleFilter>('全部');

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [muscleGroup, setMuscleGroup] = useState<MuscleGroup>('胸');
  const [trackingType, setTrackingType] =
    useState<TrackingType>('weight_reps');
  const [isUnilateral, setIsUnilateral] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const seedIds = useMemo(
    () => new Set(EXERCISE_SEEDS.map((exercise) => exercise.id)),
    []
  );

  const customCount = useMemo(
    () => exercises.filter((exercise) => !seedIds.has(exercise.id)).length,
    [exercises, seedIds]
  );

  const filteredExercises = useMemo(
    () => filterExercises(exercises, query, muscleFilter),
    [exercises, muscleFilter, query]
  );

  const openCreate = () => {
    setName('');
    setMuscleGroup('胸');
    setTrackingType('weight_reps');
    setIsUnilateral(false);
    setFormError(null);
    setCreating(true);
  };

  const handleSave = async () => {
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setFormError('请输入动作名称。');
      return;
    }
    if (exercises.some((exercise) => exercise.name === trimmedName)) {
      setFormError('已有同名动作，请换一个名称。');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await createCustomExercise({
        name: trimmedName,
        muscleGroup,
        trackingType,
        isUnilateral,
      });
      setCreating(false);
      setQuery('');
      setMuscleFilter('全部');
    } catch {
      setFormError('保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  };

  if (!initialized) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在读取动作库…</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <TopBar
        title="动作库"
        subtitle={`内置 ${Math.max(0, exercises.length - customCount)} 个 · 自定义 ${customCount} 个`}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      />

      <ExerciseFilterBar
        query={query}
        onQueryChange={setQuery}
        muscleGroup={muscleFilter}
        onMuscleGroupChange={setMuscleFilter}
      />

      <View style={styles.countRow}>
        <Text style={styles.countLabel}>共 {filteredExercises.length} 个动作</Text>
        <Text style={styles.countHint}>点下方按钮新建动作</Text>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
      >
        {filteredExercises.length === 0 ? (
          <EmptyState
            title="没有匹配的动作"
            body="换个关键词，或切换肌群筛选试试。"
            action={
              <SecondaryButton
                label="清空筛选"
                onPress={() => {
                  setQuery('');
                  setMuscleFilter('全部');
                }}
              />
            }
          />
        ) : (
          filteredExercises.map((exercise) => (
            <View key={exercise.id} style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.name}>{exercise.name}</Text>
                <Text style={styles.meta}>
                  {exercise.muscleGroup} ·{' '}
                  {trackingTypeLabel(exercise.trackingType)}
                </Text>
              </View>
              <View style={styles.rowActions}>
                <View style={styles.tags}>
                  {exercise.isUnilateral ? (
                    <Tag label="单侧" tone="accent" />
                  ) : null}
                  {!seedIds.has(exercise.id) ? <Tag label="自定义" /> : null}
                </View>
                <Pressable
                  onPress={() => router.push(`/stats/exercise/${exercise.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`查看${exercise.name}的历史曲线与 PR`}
                  style={({ pressed }) => [
                    styles.historyButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.historyButtonLabel}>历史曲线 / PR</Text>
                </Pressable>
              </View>
            </View>
          ))
        )}
      </ScrollView>

      <View
        style={[
          styles.bottomBar,
          { paddingBottom: Math.max(insets.bottom, spacing.md) },
        ]}
      >
        <PrimaryButton
          label="+ 新建动作"
          onPress={openCreate}
          accessibilityLabel="新建动作"
        />
      </View>

      <SheetModal
        visible={creating}
        title="新建动作"
        onClose={() => setCreating(false)}
        footer={
          <View style={styles.formFooter}>
            <SecondaryButton
              label="取消"
              onPress={() => setCreating(false)}
              style={styles.footerButton}
            />
            <PrimaryButton
              label="保存动作"
              onPress={() => void handleSave()}
              loading={saving}
              disabled={name.trim().length === 0}
              style={styles.footerButton}
            />
          </View>
        }
      >
        <ScrollView
          style={styles.formScroll}
          contentContainerStyle={styles.form}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.fieldLabel}>名称</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="例如：绳索面拉"
            placeholderTextColor={colors.textFaint}
            maxLength={30}
            autoFocus
            accessibilityLabel="动作名称"
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>肌群</Text>
          <ChipRow
            options={MUSCLE_GROUPS}
            value={muscleGroup}
            onChange={setMuscleGroup}
          />

          <Text style={styles.fieldLabel}>记录方式</Text>
          <View style={styles.trackingRow}>
            {TRACKING_OPTIONS.map((option) => {
              const selected = option === trackingType;
              return (
                <Pressable
                  key={option}
                  onPress={() => setTrackingType(option)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`记录方式：${trackingTypeLabel(option)}`}
                  style={({ pressed }) => [
                    styles.trackingOption,
                    selected && styles.trackingOptionSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.trackingLabel,
                      selected && styles.trackingLabelSelected,
                    ]}
                  >
                    {trackingTypeLabel(option)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={styles.switchLabel}>单侧动作</Text>
              <Text style={styles.switchHint}>
                一个训练组包含左右两侧，次数记每侧次数。
              </Text>
            </View>
            <Switch
              value={isUnilateral}
              onValueChange={setIsUnilateral}
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor={colors.surface}
              accessibilityLabel="单侧动作"
            />
          </View>

          {formError ? <Text style={styles.errorText}>{formError}</Text> : null}
        </ScrollView>
      </SheetModal>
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
  countRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  countLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  countHint: {
    fontSize: 12,
    color: colors.textFaint,
  },
  scroll: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    fontSize: 17,
    fontWeight: '700',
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
  },
  rowActions: {
    alignItems: 'flex-end',
    gap: spacing.xs,
  },
  historyButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyButtonLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
  bottomBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    backgroundColor: colors.background,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  formScroll: {
    maxHeight: 460,
  },
  form: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  fieldLabel: {
    marginTop: spacing.sm,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  input: {
    minHeight: 52,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    fontSize: 17,
    fontWeight: '600',
    color: colors.text,
  },
  trackingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  trackingOption: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackingOptionSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  trackingLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
  },
  trackingLabelSelected: {
    color: colors.surface,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  switchText: {
    flex: 1,
    minWidth: 0,
  },
  switchLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  switchHint: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textMuted,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.danger,
  },
  formFooter: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  footerButton: {
    flex: 1,
  },
  pressed: {
    opacity: 0.6,
  },
});
