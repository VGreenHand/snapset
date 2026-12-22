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

import type {
  Exercise,
  MuscleGroup,
  TrackingType,
} from '../types/domain';
import { ExerciseFilterBar } from './ExerciseFilterBar';
import {
  ChipRow,
  EmptyState,
  PrimaryButton,
  SecondaryButton,
  SheetModal,
  Tag,
} from './components';
import {
  filterExercises,
  MUSCLE_GROUPS,
  trackingTypeLabel,
  type MuscleFilter,
} from './format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

const TRACKING_OPTIONS: readonly TrackingType[] = [
  'weight_reps',
  'duration',
  'assist_reps',
];

export interface CreateExerciseInput {
  name: string;
  muscleGroup: MuscleGroup;
  trackingType: TrackingType;
  isUnilateral: boolean;
}

export interface ExercisePickerSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  exercises: readonly Exercise[];
  addedExerciseIds: ReadonlySet<string>;
  addingExerciseId: string | null;
  pickerError: string | null;
  onAddExercise: (exerciseId: string) => void;
  allowCreate?: boolean;
  onCreateExercise?: (input: CreateExerciseInput) => Promise<boolean | void>;
  creating?: boolean;
}

/**
 * 动作选择底部弹层：计划页与训练页共用的双模式（list | create）选择器。
 * 搜索词、肌群筛选、模式与新建表单字段全部封装在组件内部，visible 切换时自动重置。
 */
export function ExercisePickerSheet({
  visible,
  onClose,
  title = '添加动作',
  exercises,
  addedExerciseIds,
  addingExerciseId,
  pickerError,
  onAddExercise,
  allowCreate = false,
  onCreateExercise,
  creating = false,
}: ExercisePickerSheetProps) {
  const [query, setQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleFilter>('全部');
  const [pickerMode, setPickerMode] = useState<'list' | 'create'>('list');
  const [newExerciseName, setNewExerciseName] = useState('');
  const [newExerciseMuscleGroup, setNewExerciseMuscleGroup] =
    useState<MuscleGroup>('胸');
  const [newExerciseTrackingType, setNewExerciseTrackingType] =
    useState<TrackingType>('weight_reps');
  const [newExerciseUnilateral, setNewExerciseUnilateral] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const canCreate = allowCreate && onCreateExercise != null;

  // visible 切换为 true/false 时重置所有内部状态，避免上次条件残留
  useEffect(() => {
    setQuery('');
    setMuscleFilter('全部');
    setPickerMode('list');
    setNewExerciseName('');
    setNewExerciseMuscleGroup('胸');
    setNewExerciseTrackingType('weight_reps');
    setNewExerciseUnilateral(false);
    setLocalError(null);
  }, [visible]);

  const filteredExercises = useMemo(
    () => filterExercises(exercises, query, muscleFilter),
    [exercises, muscleFilter, query]
  );

  const errorMessage = localError ?? pickerError;

  const openCreateExerciseForm = () => {
    if (!canCreate) {
      return;
    }
    setNewExerciseName(query.trim());
    setNewExerciseMuscleGroup('胸');
    setNewExerciseTrackingType('weight_reps');
    setNewExerciseUnilateral(false);
    setLocalError(null);
    setPickerMode('create');
  };

  const backToPickerList = () => {
    setLocalError(null);
    setPickerMode('list');
  };

  const handleCreateExercise = async () => {
    if (!onCreateExercise || creating) {
      return;
    }
    const name = newExerciseName.trim();
    if (name.length === 0) {
      setLocalError('请输入动作名称。');
      return;
    }
    if (exercises.some((exercise) => exercise.name === name)) {
      setLocalError('已有同名动作，请换一个名称。');
      return;
    }
    setLocalError(null);
    const result = await onCreateExercise({
      name,
      muscleGroup: newExerciseMuscleGroup,
      trackingType: newExerciseTrackingType,
      isUnilateral:
        newExerciseTrackingType === 'duration' ? false : newExerciseUnilateral,
    });
    if (result !== false) {
      onClose();
    }
  };

  const showingCreate = canCreate && pickerMode === 'create';

  return (
    <SheetModal
      visible={visible}
      title={showingCreate ? '新建自定义动作' : title}
      onClose={onClose}
      footer={
        showingCreate ? (
          <View style={styles.formFooter}>
            <SecondaryButton
              label="返回列表"
              onPress={backToPickerList}
              accessibilityLabel="返回动作选择"
              style={styles.footerButton}
            />
            <PrimaryButton
              label="保存并添加"
              loading={creating}
              disabled={newExerciseName.trim().length === 0}
              onPress={() => void handleCreateExercise()}
              accessibilityLabel="保存并添加动作"
              style={styles.footerButton}
            />
          </View>
        ) : undefined
      }
    >
      {showingCreate ? (
        <ScrollView
          style={styles.formScroll}
          contentContainerStyle={styles.form}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.formLabel}>动作名称</Text>
          <TextInput
            value={newExerciseName}
            onChangeText={setNewExerciseName}
            placeholder="例如：绳索面拉"
            placeholderTextColor={colors.textFaint}
            maxLength={30}
            autoFocus
            accessibilityLabel="动作名称"
            style={styles.input}
          />

          <Text style={styles.formLabel}>肌群</Text>
          <ChipRow
            options={MUSCLE_GROUPS}
            value={newExerciseMuscleGroup}
            onChange={setNewExerciseMuscleGroup}
          />

          <Text style={styles.formLabel}>记录方式</Text>
          <View style={styles.trackingRow}>
            {TRACKING_OPTIONS.map((option) => {
              const selected = option === newExerciseTrackingType;
              return (
                <Pressable
                  key={option}
                  onPress={() => {
                    setNewExerciseTrackingType(option);
                    if (option === 'duration') {
                      setNewExerciseUnilateral(false);
                    }
                  }}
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

          {newExerciseTrackingType !== 'duration' ? (
            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={styles.switchLabel}>单侧动作</Text>
                <Text style={styles.switchHint}>
                  一个训练组包含左右两侧，次数记每侧次数。
                </Text>
              </View>
              <Switch
                value={newExerciseUnilateral}
                onValueChange={setNewExerciseUnilateral}
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor={colors.surface}
                accessibilityLabel="单侧动作"
              />
            </View>
          ) : null}

          {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
        </ScrollView>
      ) : (
        <>
          {canCreate ? (
            <Pressable
              onPress={openCreateExerciseForm}
              accessibilityRole="button"
              accessibilityLabel="新建自定义动作"
              style={({ pressed }) => [
                styles.createExerciseButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.createExerciseButtonLabel}>+ 新建动作</Text>
            </Pressable>
          ) : null}
          <ExerciseFilterBar
            query={query}
            onQueryChange={setQuery}
            muscleGroup={muscleFilter}
            onMuscleGroupChange={setMuscleFilter}
          />
          {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
          <ScrollView
            style={styles.pickerList}
            contentContainerStyle={styles.pickerListContent}
            keyboardShouldPersistTaps="handled"
          >
            {filteredExercises.length === 0 ? (
              <EmptyState
                title="没有匹配的动作"
                body="换个关键词，或切换肌群筛选试试。"
                action={
                  canCreate ? (
                    <SecondaryButton
                      label="+ 新建动作"
                      onPress={openCreateExerciseForm}
                      accessibilityLabel="新建自定义动作"
                    />
                  ) : undefined
                }
              />
            ) : (
              filteredExercises.map((exercise) => {
                const added = addedExerciseIds.has(exercise.id);
                const busy = addingExerciseId === exercise.id;
                return (
                  <Pressable
                    key={exercise.id}
                    onPress={() => {
                      setLocalError(null);
                      onAddExercise(exercise.id);
                    }}
                    disabled={added || addingExerciseId != null}
                    accessibilityRole="button"
                    accessibilityLabel={
                      added ? `${exercise.name}，已添加` : `添加${exercise.name}`
                    }
                    accessibilityState={{ disabled: added }}
                    style={({ pressed }) => [
                      styles.pickerRow,
                      pressed && !added && styles.pressed,
                      added && styles.pickerRowAdded,
                    ]}
                  >
                    <View style={styles.pickerRowText}>
                      <Text style={styles.pickerName}>{exercise.name}</Text>
                      <Text style={styles.pickerMeta}>
                        {exercise.muscleGroup} ·{' '}
                        {trackingTypeLabel(exercise.trackingType)}
                        {exercise.isUnilateral ? ' · 单侧' : ''}
                      </Text>
                    </View>
                    {busy ? (
                      <ActivityIndicator color={colors.accent} />
                    ) : added ? (
                      <Tag label="已添加" tone="accent" />
                    ) : (
                      <Text style={styles.pickerAddGlyph}>＋</Text>
                    )}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </>
      )}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  pickerList: {
    maxHeight: 420,
    minHeight: 320,
  },
  pickerListContent: {
    paddingBottom: spacing.sm,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 60,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  pickerRowAdded: {
    opacity: 0.55,
  },
  pickerRowText: {
    flex: 1,
    minWidth: 0,
  },
  pickerName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  pickerMeta: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textMuted,
  },
  pickerAddGlyph: {
    width: MIN_TOUCH_SIZE,
    textAlign: 'center',
    fontSize: 24,
    fontWeight: '700',
    color: colors.accent,
  },
  createExerciseButton: {
    minHeight: MIN_TOUCH_SIZE,
    marginBottom: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createExerciseButtonLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.accent,
  },
  formScroll: {
    maxHeight: 460,
  },
  form: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  formLabel: {
    marginTop: spacing.sm,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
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
  formFooter: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  footerButton: {
    flex: 1,
  },
  input: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    fontSize: 16,
    color: colors.text,
  },
  errorText: {
    marginTop: spacing.sm,
    fontSize: 13,
    fontWeight: '600',
    color: colors.danger,
  },
  pressed: {
    opacity: 0.6,
  },
});
