import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { WEEK_TYPE_IDS } from '../../src/db/schema';
import { useWorkoutStore } from '../../src/store/workoutStore';
import type { PlanDetail, PlanExerciseItem } from '../../src/types/domain';
import { ExerciseFilterBar } from '../../src/ui/ExerciseFilterBar';
import {
  EmptyState,
  NumberField,
  PrimaryButton,
  Screen,
  SheetModal,
  Tag,
  TopBar,
} from '../../src/ui/components';
import { filterExercises, trackingTypeLabel, type MuscleFilter } from '../../src/ui/format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../../src/ui/theme';

/** 周期模式开启时可切换的训练周类型（不含内置 plain） */
const CYCLE_WEEK_TYPES: readonly { id: string; label: string }[] = [
  { id: WEEK_TYPE_IDS.strength, label: '力量周' },
  { id: WEEK_TYPE_IDS.endurance, label: '耐力周' },
  { id: WEEK_TYPE_IDS.deload, label: '减载周' },
];

/**
 * 训练计划详情：一份共享动作清单 + 按训练周类型正交的目标组数 / 次数（秒数）/ 休息秒。
 * 训练计划模板不存任何重量字段；重量在开练时按同次数历史自动带出（ADR 0001:14-16）。
 */
export default function PlanDetailScreen() {
  const params = useLocalSearchParams();
  const rawId = params.id;
  const planId = typeof rawId === 'string' ? rawId : rawId?.[0];
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const initialized = useWorkoutStore((state) => state.initialized);
  const exercises = useWorkoutStore((state) => state.exercises);
  const cycleSettings = useWorkoutStore((state) => state.cycleSettings);
  const effectiveWeekTypeId = useWorkoutStore((state) => state.effectiveWeekTypeId);
  const activeSession = useWorkoutStore((state) => state.activeSession);

  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const loadPlanDetail = useWorkoutStore((state) => state.loadPlanDetail);
  const updatePlanInfo = useWorkoutStore((state) => state.updatePlanInfo);
  const archivePlan = useWorkoutStore((state) => state.archivePlan);
  const addExerciseToPlan = useWorkoutStore((state) => state.addExerciseToPlan);
  const removeExerciseFromPlan = useWorkoutStore((state) => state.removeExerciseFromPlan);
  const reorderExercisesInPlan = useWorkoutStore((state) => state.reorderExercisesInPlan);
  const savePlanTarget = useWorkoutStore((state) => state.savePlanTarget);
  const startWorkoutFromPlan = useWorkoutStore((state) => state.startWorkoutFromPlan);

  const [detail, setDetail] = useState<PlanDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedWeekTypeId, setSelectedWeekTypeId] = useState<string>(WEEK_TYPE_IDS.plain);

  const [pickerVisible, setPickerVisible] = useState(false);
  const [query, setQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleFilter>('全部');
  const [addingExerciseId, setAddingExerciseId] = useState<string | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);

  const [renameVisible, setRenameVisible] = useState(false);
  const [renameName, setRenameName] = useState('');
  const [renameNote, setRenameNote] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [itemBusyKey, setItemBusyKey] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [starting, setStarting] = useState(false);

  const refresh = useCallback(
    async (targetPlanId: string) => {
      try {
        const loadedDetail = await loadPlanDetail(targetPlanId);
        setDetail(loadedDetail);
        setLoadError(loadedDetail ? null : '训练计划不存在或已删除。');
      } catch {
        setLoadError('读取训练计划失败，请稍后重试。');
      } finally {
        setLoaded(true);
      }
    },
    [loadPlanDetail]
  );

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!planId) {
      setLoaded(true);
      setLoadError('缺少训练计划编号。');
      return;
    }
    void refresh(planId);
  }, [planId, refresh]);

  // 从开练页返回时重新读取，避免看到过期数据
  useFocusEffect(
    useCallback(() => {
      if (planId) {
        void refresh(planId);
      }
    }, [planId, refresh])
  );

  // 周期模式关闭：统一编辑 plain（不分周）；开启：默认选中本周生效的训练周类型
  const cycleModeEnabled = cycleSettings.cycleModeEnabled;
  const weekTypeSelectionAppliedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!cycleModeEnabled) {
      if (selectedWeekTypeId !== WEEK_TYPE_IDS.plain) {
        setSelectedWeekTypeId(WEEK_TYPE_IDS.plain);
      }
      weekTypeSelectionAppliedRef.current = null;
      return;
    }
    if (weekTypeSelectionAppliedRef.current === effectiveWeekTypeId) {
      return;
    }
    const known = CYCLE_WEEK_TYPES.some((item) => item.id === effectiveWeekTypeId);
    setSelectedWeekTypeId(known ? effectiveWeekTypeId : WEEK_TYPE_IDS.strength);
    weekTypeSelectionAppliedRef.current = effectiveWeekTypeId;
  }, [cycleModeEnabled, effectiveWeekTypeId, selectedWeekTypeId]);

  const activeWeekTypeId = cycleModeEnabled ? selectedWeekTypeId : WEEK_TYPE_IDS.plain;

  useEffect(() => {
    if (pickerVisible) {
      setQuery('');
      setMuscleFilter('全部');
      setPickerError(null);
    }
  }, [pickerVisible]);

  const items = useMemo(() => {
    if (!detail) {
      return [];
    }
    return [...detail.items].sort(
      (a, b) => a.planExercise.position - b.planExercise.position
    );
  }, [detail]);

  const addedExerciseIds = useMemo(
    () => new Set(items.map((item) => item.exercise.id)),
    [items]
  );

  const filteredExercises = useMemo(
    () => filterExercises(exercises, query, muscleFilter),
    [exercises, muscleFilter, query]
  );

  const showFailure = (message: string) => Alert.alert('操作失败', message);

  const handleTargetChange = (
    item: PlanExerciseItem,
    patch: { targetSets?: number | null; targetReps?: number | null; restSeconds?: number | null }
  ) => {
    if (!planId) {
      return;
    }
    const target = item.targetsByWeekType[activeWeekTypeId];
    const next = {
      targetSets: patch.targetSets !== undefined ? patch.targetSets : target?.targetSets ?? null,
      targetReps: patch.targetReps !== undefined ? patch.targetReps : target?.targetReps ?? null,
      restSeconds:
        patch.restSeconds !== undefined ? patch.restSeconds : target?.restSeconds ?? null,
    };
    void (async () => {
      try {
        await savePlanTarget({
          planExerciseId: item.planExercise.id,
          weekTypeId: activeWeekTypeId,
          targetSets: next.targetSets,
          targetReps: next.targetReps,
          restSeconds: next.restSeconds,
        });
      } catch {
        showFailure('保存目标失败，请重试。');
      }
      await refresh(planId);
    })();
  };

  const handleRemove = (item: PlanExerciseItem) => {
    if (!planId) {
      return;
    }
    Alert.alert('移除动作', `确定从训练计划中移除「${item.exercise.name}」吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '移除',
        style: 'destructive',
        onPress: () => {
          setItemBusyKey(item.planExercise.id);
          void (async () => {
            try {
              await removeExerciseFromPlan(item.planExercise.id);
            } catch {
              showFailure('移除动作失败，请重试。');
            } finally {
              await refresh(planId);
              setItemBusyKey(null);
            }
          })();
        },
      },
    ]);
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    if (!planId) {
      return;
    }
    const target = index + delta;
    if (target < 0 || target >= items.length) {
      return;
    }
    const orderedIds = items.map((item) => item.planExercise.id);
    const [moved] = orderedIds.splice(index, 1);
    orderedIds.splice(target, 0, moved);
    setItemBusyKey('reorder');
    void (async () => {
      try {
        await reorderExercisesInPlan(planId, orderedIds);
      } catch {
        showFailure('调整顺序失败，请重试。');
      } finally {
        await refresh(planId);
        setItemBusyKey(null);
      }
    })();
  };

  const handleAddExercise = async (exerciseId: string) => {
    if (!planId || addingExerciseId) {
      return;
    }
    setAddingExerciseId(exerciseId);
    setPickerError(null);
    try {
      await addExerciseToPlan(planId, exerciseId);
      setPickerVisible(false);
    } catch {
      setPickerError('添加动作失败，请重试。');
    } finally {
      await refresh(planId);
      setAddingExerciseId(null);
    }
  };

  const handleOpenRename = () => {
    if (!detail) {
      return;
    }
    setRenameName(detail.plan.name);
    setRenameNote(detail.plan.note ?? '');
    setRenameError(null);
    setRenameVisible(true);
  };

  const handleRename = async () => {
    if (!planId || renaming) {
      return;
    }
    const name = renameName.trim();
    if (name.length === 0) {
      setRenameError('请先填写训练计划名称。');
      return;
    }
    setRenaming(true);
    setRenameError(null);
    try {
      const note = renameNote.trim();
      await updatePlanInfo(planId, { name, note: note.length > 0 ? note : null });
      setRenameVisible(false);
      await refresh(planId);
    } catch {
      setRenameError('保存失败，请稍后重试。');
    } finally {
      setRenaming(false);
    }
  };

  const handleArchiveToggle = async () => {
    if (!planId || !detail || archiving) {
      return;
    }
    setArchiving(true);
    try {
      await archivePlan(planId, !detail.plan.isArchived);
      await refresh(planId);
    } catch {
      showFailure('归档 / 恢复失败，请重试。');
    } finally {
      setArchiving(false);
    }
  };

  const handleStartWorkout = async () => {
    if (!planId || starting) {
      return;
    }
    if (activeSession) {
      // 已有进行中的训练日志：不新建第二份，提示后可跳转到当前训练
      Alert.alert('已有进行中的训练日志', '同一时间只能有一份进行中的训练日志。', [
        { text: '取消', style: 'cancel' },
        {
          text: '继续训练',
          onPress: () => router.push(`/workout/${activeSession.id}`),
        },
      ]);
      return;
    }
    setStarting(true);
    try {
      const session = await startWorkoutFromPlan(planId);
      router.push(`/workout/${session.id}`);
    } catch {
      Alert.alert('无法开始训练', '按此训练计划开练失败，请稍后重试。');
    } finally {
      setStarting(false);
    }
  };

  if (!initialized || !loaded) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在读取训练计划…</Text>
        </View>
      </Screen>
    );
  }

  if (!detail) {
    return (
      <Screen>
        <TopBar
          title="训练计划"
          onBack={() => (router.canGoBack() ? router.back() : router.replace('/plans'))}
        />
        <EmptyState
          title="找不到这个训练计划"
          body={loadError ?? '它可能已被删除。'}
          action={
            <PrimaryButton
              label="返回训练计划列表"
              onPress={() => router.replace('/plans')}
            />
          }
        />
      </Screen>
    );
  }

  const { plan } = detail;

  return (
    <Screen>
      <TopBar
        title={plan.name}
        subtitle={plan.isArchived ? '已归档' : plan.note?.trim() || '模板不存重量'}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/plans'))}
        right={
          <View style={styles.topBarActions}>
            <Pressable
              onPress={handleOpenRename}
              accessibilityRole="button"
              accessibilityLabel="改名"
              style={({ pressed }) => [styles.topBarChip, pressed && styles.pressed]}
            >
              <Text style={styles.topBarChipLabel}>改名</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleArchiveToggle()}
              disabled={archiving}
              accessibilityRole="button"
              accessibilityLabel={plan.isArchived ? '恢复训练计划' : '归档训练计划'}
              accessibilityState={{ disabled: archiving, busy: archiving }}
              style={({ pressed }) => [
                styles.topBarChip,
                plan.isArchived && styles.topBarChipAccent,
                pressed && !archiving && styles.pressed,
                archiving && styles.disabled,
              ]}
            >
              <Text
                style={[
                  styles.topBarChipLabel,
                  plan.isArchived && styles.topBarChipLabelAccent,
                ]}
              >
                {plan.isArchived ? '恢复' : '归档'}
              </Text>
            </Pressable>
          </View>
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={styles.weekTypeCard}>
          {cycleModeEnabled ? (
            <>
              <Text style={styles.fieldLabel}>训练周类型</Text>
              <View style={styles.segmentRow}>
                {CYCLE_WEEK_TYPES.map((option) => {
                  const selected = activeWeekTypeId === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      onPress={() => setSelectedWeekTypeId(option.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`编辑${option.label}目标`}
                      style={({ pressed }) => [
                        styles.segment,
                        selected && styles.segmentSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.segmentLabel,
                          selected && styles.segmentLabelSelected,
                        ]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.weekTypeHint}>
                所有训练周类型共享同一份动作清单；模板不存重量，开练时按同次数历史继承
              </Text>
            </>
          ) : (
            <Text style={styles.weekTypeHint}>
              当前未开启周期模式，编辑通用目标组次；重量开练时按同次数历史自动带出
            </Text>
          )}
        </View>

        {items.length === 0 ? (
          <EmptyState
            title="这份训练计划还没有动作"
            body="点下方「+ 添加动作」，把常练的动作加进清单。"
          />
        ) : (
          <View style={styles.itemList}>
            {items.map((item, index) => {
              const target = item.targetsByWeekType[activeWeekTypeId];
              const isDuration = item.exercise.trackingType === 'duration';
              const busy =
                itemBusyKey === item.planExercise.id || itemBusyKey === 'reorder';
              const moveBusy = itemBusyKey === 'reorder';
              return (
                <View key={item.planExercise.id} style={styles.itemCard}>
                  <View style={styles.itemHeader}>
                    <View style={styles.itemTitleBlock}>
                      <Text style={styles.itemName} numberOfLines={2}>
                        {item.exercise.name}
                      </Text>
                      <View style={styles.itemTags}>
                        <Tag label={item.exercise.muscleGroup} />
                        <Tag label={trackingTypeLabel(item.exercise.trackingType)} />
                        {item.exercise.isUnilateral ? <Tag label="单侧" tone="accent" /> : null}
                      </View>
                    </View>
                    <View style={styles.itemActions}>
                      <Pressable
                        onPress={() => handleMove(index, -1)}
                        disabled={busy || index === 0}
                        accessibilityRole="button"
                        accessibilityLabel={`上移${item.exercise.name}`}
                        accessibilityState={{ disabled: busy || index === 0 }}
                        style={({ pressed }) => [
                          styles.iconButton,
                          (busy || index === 0) && styles.disabled,
                          pressed && !busy && index !== 0 && styles.pressed,
                        ]}
                      >
                        <Text style={styles.iconButtonLabel}>↑</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => handleMove(index, 1)}
                        disabled={busy || index === items.length - 1}
                        accessibilityRole="button"
                        accessibilityLabel={`下移${item.exercise.name}`}
                        accessibilityState={{
                          disabled: busy || index === items.length - 1,
                        }}
                        style={({ pressed }) => [
                          styles.iconButton,
                          (busy || index === items.length - 1) && styles.disabled,
                          pressed &&
                            !busy &&
                            index !== items.length - 1 &&
                            styles.pressed,
                        ]}
                      >
                        <Text style={styles.iconButtonLabel}>↓</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => handleRemove(item)}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel={`移除${item.exercise.name}`}
                        accessibilityState={{ disabled: busy }}
                        style={({ pressed }) => [
                          styles.iconButton,
                          styles.removeButton,
                          busy && styles.disabled,
                          pressed && !busy && styles.pressed,
                        ]}
                      >
                        <Text style={styles.removeButtonLabel}>
                          {itemBusyKey === item.planExercise.id ? '…' : '×'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.targetRow}>
                    <View style={styles.targetCell}>
                      <Text style={styles.targetLabel}>目标组数</Text>
                      <NumberField
                        value={target?.targetSets ?? null}
                        placeholder="—"
                        accessibilityLabel={`${item.exercise.name} 目标组数`}
                        onValueChange={(value) =>
                          handleTargetChange(item, {
                            targetSets: value == null ? null : Math.round(value),
                          })
                        }
                        style={styles.targetField}
                      />
                    </View>
                    <View style={styles.targetCell}>
                      <Text style={styles.targetLabel}>
                        {isDuration ? '目标秒数' : '目标次数'}
                      </Text>
                      <NumberField
                        value={target?.targetReps ?? null}
                        placeholder="—"
                        accessibilityLabel={`${item.exercise.name} ${
                          isDuration ? '目标秒数' : '目标次数'
                        }`}
                        onValueChange={(value) =>
                          handleTargetChange(item, {
                            targetReps: value == null ? null : Math.round(value),
                          })
                        }
                        style={styles.targetField}
                      />
                    </View>
                    <View style={styles.targetCell}>
                      <Text style={styles.targetLabel}>休息(秒)</Text>
                      <NumberField
                        value={target?.restSeconds ?? null}
                        placeholder="—"
                        accessibilityLabel={`${item.exercise.name} 休息秒数`}
                        onValueChange={(value) =>
                          handleTargetChange(item, {
                            restSeconds: value == null ? null : Math.round(value),
                          })
                        }
                        style={styles.targetField}
                      />
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      <View
        style={[
          styles.bottomBar,
          { paddingBottom: Math.max(insets.bottom, spacing.md) },
        ]}
      >
        <Pressable
          onPress={() => setPickerVisible(true)}
          accessibilityRole="button"
          accessibilityLabel="添加动作"
          style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
        >
          <Text style={styles.addButtonLabel}>+ 添加动作</Text>
        </Pressable>
        <PrimaryButton
          label="按此计划开练"
          loading={starting}
          onPress={() => void handleStartWorkout()}
          accessibilityLabel="按此训练计划开练"
        />
      </View>

      <SheetModal
        visible={pickerVisible}
        title="添加动作"
        onClose={() => setPickerVisible(false)}
      >
        <ExerciseFilterBar
          query={query}
          onQueryChange={setQuery}
          muscleGroup={muscleFilter}
          onMuscleGroupChange={setMuscleFilter}
        />
        {pickerError ? <Text style={styles.errorText}>{pickerError}</Text> : null}
        <ScrollView
          style={styles.pickerList}
          contentContainerStyle={styles.pickerListContent}
          keyboardShouldPersistTaps="handled"
        >
          {filteredExercises.length === 0 ? (
            <EmptyState
              title="没有匹配的动作"
              body="换个关键词，或切换肌群筛选试试。"
            />
          ) : (
            filteredExercises.map((exercise) => {
              const added = addedExerciseIds.has(exercise.id);
              const busy = addingExerciseId === exercise.id;
              return (
                <Pressable
                  key={exercise.id}
                  onPress={() => void handleAddExercise(exercise.id)}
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
                      {exercise.muscleGroup} · {trackingTypeLabel(exercise.trackingType)}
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
      </SheetModal>

      <SheetModal
        visible={renameVisible}
        title="修改训练计划"
        onClose={() => setRenameVisible(false)}
        footer={
          <PrimaryButton
            label="保存"
            loading={renaming}
            onPress={() => void handleRename()}
            accessibilityLabel="保存训练计划名称与备注"
          />
        }
      >
        <View style={styles.sheetForm}>
          <Text style={styles.fieldLabel}>计划名称</Text>
          <TextInput
            value={renameName}
            onChangeText={setRenameName}
            placeholder="如：胸肩日"
            placeholderTextColor={colors.textFaint}
            maxLength={40}
            accessibilityLabel="训练计划名称"
            style={styles.input}
          />
          <Text style={[styles.fieldLabel, styles.fieldLabelSpaced]}>备注（可选）</Text>
          <TextInput
            value={renameNote}
            onChangeText={setRenameNote}
            placeholder="如：周一 / 周四"
            placeholderTextColor={colors.textFaint}
            maxLength={80}
            accessibilityLabel="训练计划备注"
            style={styles.input}
          />
          {renameError ? <Text style={styles.errorText}>{renameError}</Text> : null}
        </View>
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
  topBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  topBarChip: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 56,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBarChipAccent: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentSoft,
  },
  topBarChipLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  topBarChipLabelAccent: {
    color: colors.accent,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    gap: spacing.lg,
  },
  weekTypeCard: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  fieldLabelSpaced: {
    marginTop: spacing.xs,
  },
  segmentRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  segment: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  segmentSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  segmentLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textMuted,
  },
  segmentLabelSelected: {
    color: colors.surface,
  },
  weekTypeHint: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
  },
  itemList: {
    gap: spacing.md,
  },
  itemCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.md,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  itemTitleBlock: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  itemName: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  itemTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  iconButton: {
    width: MIN_TOUCH_SIZE,
    height: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButtonLabel: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  removeButton: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerSoft,
  },
  removeButtonLabel: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.danger,
  },
  targetRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  targetCell: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  targetLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
  },
  targetField: {
    minWidth: 0,
    alignSelf: 'stretch',
  },
  bottomBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.background,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
  },
  addButton: {
    minHeight: 56,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  pickerList: {
    maxHeight: 420,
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
  sheetForm: {
    gap: spacing.sm,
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
  disabled: {
    opacity: 0.5,
  },
});
