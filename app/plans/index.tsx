import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { WEEK_TYPE_IDS } from '../../src/db/schema';
import { useWorkoutStore } from '../../src/store/workoutStore';
import type { Plan, PlanDetail } from '../../src/types/domain';
import {
  EmptyState,
  Screen,
  SectionTitle,
  Tag,
  TopBar,
} from '../../src/ui/components';
import {
  measureCurrentlyFocusedInput,
  scrollFieldIntoView,
} from '../../src/ui/keyboardAvoidance';
import { getMuscleColor } from '../../src/ui/muscleColors';
import { CreatePlanSheet } from '../../src/ui/plans/CreatePlanSheet';
import {
  CYCLE_WEEK_TYPE_OPTIONS,
  CycleSettingsSheet,
  PHASE_OPTIONS,
  cycleOrderPresetFromSequence,
  cycleWeekTypeLabel,
  cycleWeekTypeShortLabel,
  phaseChoiceFromKind,
  sameCycleSequence,
} from '../../src/ui/plans/CycleSettingsSheet';
import { ImportTemplateSheet } from '../../src/ui/plans/ImportTemplateSheet';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../../src/ui/theme';

const MAX_PREVIEW_EXERCISES = 5;

/** 动作名称清单：超过 5 个展示前 5 个 + 等 N 个动作 */
function formatPlanExercisePreview(names: readonly string[]): string {
  if (names.length === 0) {
    return '';
  }
  if (names.length <= MAX_PREVIEW_EXERCISES) {
    return names.join(' · ');
  }
  return `${names.slice(0, MAX_PREVIEW_EXERCISES).join(' · ')} 等 ${names.length} 个动作`;
}

/**
 * 训练计划列表 + 周期模式与训练阶段配置。
 * 所有配置与计划数据都来自本地 SQLite，断网、未登录时完整可用。
 */
export function PlansIndexScreenContent({
  embeddedInTabs = false,
}: {
  embeddedInTabs?: boolean;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const initialized = useWorkoutStore((state) => state.initialized);
  const activeSession = useWorkoutStore((state) => state.activeSession);
  const plans = useWorkoutStore((state) => state.plans);
  const archivedPlans = useWorkoutStore((state) => state.archivedPlans);
  const cycleSettings = useWorkoutStore((state) => state.cycleSettings);
  const customCyclePresets = useWorkoutStore((state) => state.customCyclePresets);
  const effectiveWeekTypeId = useWorkoutStore((state) => state.effectiveWeekTypeId);
  const activePhase = useWorkoutStore((state) => state.activePhase);

  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const refreshPlans = useWorkoutStore((state) => state.refreshPlans);
  const createNewPlan = useWorkoutStore((state) => state.createNewPlan);
  const archivePlan = useWorkoutStore((state) => state.archivePlan);
  const deletePlan = useWorkoutStore((state) => state.deletePlan);
  const startWorkoutFromPlan = useWorkoutStore((state) => state.startWorkoutFromPlan);
  const loadPlanDetail = useWorkoutStore((state) => state.loadPlanDetail);
  const setCycleModeEnabled = useWorkoutStore((state) => state.setCycleModeEnabled);
  const selectWeekTypeForCurrentWeek = useWorkoutStore(
    (state) => state.selectWeekTypeForCurrentWeek
  );
  const setCycleSequence = useWorkoutStore((state) => state.setCycleSequence);
  const saveCustomCyclePreset = useWorkoutStore((state) => state.saveCustomCyclePreset);
  const deleteCustomCyclePreset = useWorkoutStore((state) => state.deleteCustomCyclePreset);
  const setTrainingPhaseKind = useWorkoutStore((state) => state.setTrainingPhaseKind);

  const [createVisible, setCreateVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [importVisible, setImportVisible] = useState(false);
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [startingPlanId, setStartingPlanId] = useState<string | null>(null);
  const [archivingPlanId, setArchivingPlanId] = useState<string | null>(null);
  const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null);
  const [planDetails, setPlanDetails] = useState<Record<string, PlanDetail>>({});
  const [detailRefreshTick, setDetailRefreshTick] = useState(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const focusLoadedRef = useRef(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollOffsetRef = useRef(0);
  const keyboardHeightRef = useRef(0);
  const lastFocusedWindowYRef = useRef<number | null>(null);
  const anyModalOpenRef = useRef(false);

  useEffect(() => {
    void bootstrap().then(() => refreshPlans());
  }, [bootstrap, refreshPlans]);

  const anyModalOpen = settingsVisible || createVisible || importVisible;
  useEffect(() => {
    anyModalOpenRef.current = anyModalOpen;
    if (anyModalOpen) {
      keyboardHeightRef.current = 0;
      setKeyboardHeight(0);
      lastFocusedWindowYRef.current = null;
    }
  }, [anyModalOpen]);

  // 监听键盘弹出 / 收起：仅在无弹层打开时为背景滚动区追加底部留白，避免弹层输入时背景乱滑
  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', (event) => {
      if (anyModalOpenRef.current) {
        return;
      }
      const height = event.endCoordinates.height;
      keyboardHeightRef.current = height;
      setKeyboardHeight(height);
      measureCurrentlyFocusedInput((windowY) => {
        if (anyModalOpenRef.current) {
          return;
        }
        if (windowY != null) {
          lastFocusedWindowYRef.current = windowY;
        }
        scrollFieldIntoView({
          scrollRef,
          offsetY: scrollOffsetRef.current,
          windowY: windowY ?? lastFocusedWindowYRef.current,
          keyboardHeight: height,
          topRatio: 0.25,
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

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
    },
    []
  );

  // 从详情页返回时重新读取各计划的动作名称与肌群摘要
  useFocusEffect(
    useCallback(() => {
      if (!focusLoadedRef.current) {
        focusLoadedRef.current = true;
        return;
      }
      setDetailRefreshTick((tick) => tick + 1);
    }, [])
  );

  useEffect(() => {
    let cancelled = false;
    const activeIds = plans
      .filter((plan) => !plan.isArchived)
      .map((plan) => plan.id);
    if (activeIds.length === 0) {
      setPlanDetails({});
      return;
    }
    void (async () => {
      const loaded = await Promise.all(
        activeIds.map(async (planId) => {
          try {
            const detail = await loadPlanDetail(planId);
            return { planId, detail };
          } catch {
            return { planId, detail: null };
          }
        })
      );
      if (cancelled) {
        return;
      }
      const next: Record<string, PlanDetail> = {};
      for (const entry of loaded) {
        if (entry.detail) {
          next[entry.planId] = entry.detail;
        }
      }
      setPlanDetails(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [detailRefreshTick, loadPlanDetail, plans]);

  const cycleModeEnabled = cycleSettings.cycleModeEnabled;
  const customSequenceIds = useMemo(
    () => cycleSettings.cycleSequenceIds.filter((id) => id.trim().length > 0),
    [cycleSettings.cycleSequenceIds]
  );
  const rawCycleIndex = Number.isFinite(cycleSettings.cycleIndex)
    ? Math.trunc(cycleSettings.cycleIndex)
    : 0;
  const safeCycleIndex =
    customSequenceIds.length > 0
      ? ((rawCycleIndex % customSequenceIds.length) + customSequenceIds.length) %
        customSequenceIds.length
      : 0;
  const activeCycleWeekTypeId =
    customSequenceIds[safeCycleIndex] ?? cycleSettings.currentWeekTypeId;
  const cycleOrderPreset = useMemo(
    () => cycleOrderPresetFromSequence(customSequenceIds),
    [customSequenceIds]
  );
  const selectedSavedPresetId = useMemo(
    () =>
      customCyclePresets.find((preset) =>
        sameCycleSequence(customSequenceIds, preset.sequence)
      )?.id ?? null,
    [customCyclePresets, customSequenceIds]
  );
  const showUnsavedCustomChip =
    cycleOrderPreset === 'custom' && selectedSavedPresetId == null;
  const selectedWeekTypeId = useMemo(() => {
    const known = CYCLE_WEEK_TYPE_OPTIONS.some(
      (item) => item.id === effectiveWeekTypeId
    );
    return known ? effectiveWeekTypeId : WEEK_TYPE_IDS.strength;
  }, [effectiveWeekTypeId]);
  const phaseChoice = phaseChoiceFromKind(activePhase?.kind);
  const phaseLabel =
    PHASE_OPTIONS.find((option) => option.key === phaseChoice)?.label ?? '未设置';

  const cycleSummaryTitle = cycleModeEnabled
    ? customSequenceIds.length > 0
      ? `第 ${safeCycleIndex + 1}/${customSequenceIds.length} 周 · ${cycleWeekTypeLabel(
          activeCycleWeekTypeId
        )}`
      : `${cycleWeekTypeLabel(selectedWeekTypeId)} · ${phaseLabel}`
    : '常规模式 · 不分周';
  const cyclePreviewText = cycleModeEnabled
    ? customSequenceIds.length > 0
      ? `${customSequenceIds.map(cycleWeekTypeShortLabel).join(' → ')} ↻`
      : '未设置循环顺序，按周手动选择'
    : phaseChoice === 'none'
      ? '点「周期设置」开启周期模式或设置训练阶段'
      : `训练阶段：${phaseLabel}`;

  const handleStartWorkout = (plan: Plan) => {
    if (startingPlanId) {
      return;
    }
    if (activeSession) {
      // 已有进行中的训练日志：不新建也不覆盖，提示后可直接继续
      Alert.alert('已有进行中的训练日志', '同一时间只能有一份进行中的训练日志。', [
        { text: '取消', style: 'cancel' },
        {
          text: '继续训练',
          onPress: () => router.push(`/workout/${activeSession.id}`),
        },
      ]);
      return;
    }
    setStartingPlanId(plan.id);
    void (async () => {
      try {
        const session = await startWorkoutFromPlan(plan.id);
        router.push(`/workout/${session.id}`);
      } catch {
        Alert.alert('无法开始训练', '按此训练计划开练失败，请稍后重试。');
      } finally {
        setStartingPlanId(null);
      }
    })();
  };

  const handleArchive = async (plan: Plan, isArchived: boolean) => {
    if (archivingPlanId) {
      return;
    }
    setArchivingPlanId(plan.id);
    try {
      await archivePlan(plan.id, isArchived);
    } catch {
      Alert.alert('操作失败', isArchived ? '归档失败，请重试。' : '恢复失败，请重试。');
    } finally {
      setArchivingPlanId(null);
    }
  };

  const confirmArchive = (plan: Plan) => {
    if (archivingPlanId) {
      return;
    }
    Alert.alert(
      '归档训练计划',
      `确定归档「${plan.name}」吗？归档后仍可在「已归档」中恢复。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '归档',
          style: 'destructive',
          onPress: () => void handleArchive(plan, true),
        },
      ]
    );
  };

  const handleDelete = async (plan: Plan) => {
    if (deletingPlanId) {
      return;
    }
    setDeletingPlanId(plan.id);
    try {
      await deletePlan(plan.id);
    } catch {
      Alert.alert('操作失败', '删除失败，请重试。');
    } finally {
      setDeletingPlanId(null);
    }
  };

  const confirmDelete = (plan: Plan) => {
    if (deletingPlanId) {
      return;
    }
    Alert.alert(
      '删除训练计划',
      '删除后该训练计划将从列表移除，但已完成的历史训练日志会完整保留。确定删除？',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => void handleDelete(plan),
        },
      ]
    );
  };

  if (!initialized) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在打开本地训练日志…</Text>
        </View>
      </Screen>
    );
  }

  const activePlans = plans.filter((plan) => !plan.isArchived);

  return (
    <Screen>
      <TopBar
        title="训练计划"
        subtitle="训练计划不存重量 · 开练时按同次数历史带出"
        onBack={
          embeddedInTabs
            ? undefined
            : () => (router.canGoBack() ? router.back() : router.replace('/'))
        }
        right={
          <View style={styles.topBarActions}>
            <Pressable
              onPress={() => setImportVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="导入训练计划模板"
              style={({ pressed }) => [styles.importButton, pressed && styles.pressed]}
            >
              <Text style={styles.importButtonLabel}>导入模板</Text>
            </Pressable>
            <Pressable
              onPress={() => setCreateVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="新建训练计划"
              style={({ pressed }) => [styles.newButton, pressed && styles.pressed]}
            >
              <Text style={styles.newButtonLabel}>+ 新建</Text>
            </Pressable>
          </View>
        }
      />

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          keyboardHeight > 0 && {
            paddingBottom:
              spacing.xxl + keyboardHeight + insets.bottom + 96,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        scrollEventThrottle={16}
        onScroll={handleScroll}
      >
        <View style={styles.summaryCard}>
          <View style={styles.summaryText}>
            <Text style={styles.summaryEyebrow}>周期模式 · 训练阶段</Text>
            <Text style={styles.summaryTitle} numberOfLines={2}>
              {cycleSummaryTitle}
            </Text>
            <Text style={styles.summaryPreview} numberOfLines={2}>
              {cyclePreviewText}
            </Text>
          </View>
          <Pressable
            onPress={() => setSettingsVisible(true)}
            accessibilityRole="button"
            accessibilityLabel="打开周期设置"
            style={({ pressed }) => [styles.settingsButton, pressed && styles.pressed]}
          >
            <Text style={styles.settingsButtonLabel}>周期设置</Text>
          </Pressable>
        </View>

        <View style={styles.section}>
          <SectionTitle>训练计划</SectionTitle>
          {activePlans.length === 0 ? (
            <EmptyState
              title="还没有训练计划"
              body="点右上角「+ 新建」创建一个，把常练的动作和目标组次存成模板。"
            />
          ) : (
            <View style={styles.planList}>
              {activePlans.map((plan) => {
                const starting = startingPlanId === plan.id;
                const archiving = archivingPlanId === plan.id;
                const deleting = deletingPlanId === plan.id;
                const busy = starting || archiving || deleting;
                const note = plan.note?.trim();
                const detail = planDetails[plan.id];
                const summaryItems =
                  detail?.plan.id === plan.id ? detail.items : [];
                const summaryMuscleGroups = Array.from(
                  new Set(summaryItems.map((item) => item.exercise.muscleGroup))
                );
                const summaryExercisePreview = formatPlanExercisePreview(
                  summaryItems.map((item) => item.exercise.name)
                );
                return (
                  <View key={plan.id} style={styles.planCard}>
                    <View style={styles.planHeader}>
                      <Text style={styles.planName} numberOfLines={2}>
                        {plan.name}
                      </Text>
                      {note ? (
                        <Text style={styles.planNote} numberOfLines={2}>
                          {note}
                        </Text>
                      ) : null}
                    </View>
                    {detail ? (
                      summaryItems.length > 0 ? (
                        <View style={styles.planSummary}>
                          <View style={styles.muscleTagRow}>
                            {summaryMuscleGroups.map((group) => {
                              const token = getMuscleColor(group);
                              return (
                                <View
                                  key={group}
                                  style={[
                                    styles.muscleTag,
                                    {
                                      backgroundColor: token.bg,
                                      borderColor: token.border,
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.muscleTagText,
                                      { color: token.text },
                                    ]}
                                  >
                                    {group}
                                  </Text>
                                </View>
                              );
                            })}
                          </View>
                          <Text style={styles.planExercisePreview}>
                            {summaryExercisePreview}
                          </Text>
                        </View>
                      ) : (
                        <Text style={styles.planExerciseEmpty}>
                          暂无动作 · 进入编辑添加动作
                        </Text>
                      )
                    ) : null}
                    <View style={styles.planPrimaryActions}>
                      <Pressable
                        onPress={() => handleStartWorkout(plan)}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel={`按${plan.name}开始训练`}
                        accessibilityState={{ disabled: busy, busy: starting }}
                        style={({ pressed }) => [
                          styles.startButton,
                          pressed && !busy && styles.pressed,
                          busy && styles.disabled,
                        ]}
                      >
                        {starting ? (
                          <ActivityIndicator color={colors.surface} />
                        ) : (
                          <Text style={styles.startButtonLabel}>开始训练</Text>
                        )}
                      </Pressable>
                      <Pressable
                        onPress={() => router.push(`/plans/${plan.id}`)}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel={`编辑训练计划：${plan.name}`}
                        accessibilityState={{ disabled: busy }}
                        style={({ pressed }) => [
                          styles.editButton,
                          pressed && !busy && styles.pressed,
                          busy && styles.disabled,
                        ]}
                      >
                        <Text style={styles.editButtonLabel}>编辑计划</Text>
                      </Pressable>
                    </View>
                    <View style={styles.planSecondaryActions}>
                      <Pressable
                        onPress={() => confirmArchive(plan)}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel={`归档${plan.name}`}
                        accessibilityState={{ disabled: busy }}
                        style={({ pressed }) => [
                          styles.archiveButton,
                          styles.planSecondaryButton,
                          pressed && !busy && styles.pressed,
                          busy && styles.disabled,
                        ]}
                      >
                        <Text style={styles.archiveButtonLabel}>
                          {archiving ? '…' : '归档'}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => confirmDelete(plan)}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel={`删除${plan.name}`}
                        accessibilityState={{ disabled: busy }}
                        style={({ pressed }) => [
                          styles.deleteButton,
                          styles.planSecondaryButton,
                          pressed && !busy && styles.pressed,
                          busy && styles.disabled,
                        ]}
                      >
                        <Text style={styles.deleteButtonLabel}>
                          {deleting ? '…' : '删除'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {archivedPlans.length > 0 ? (
            <View style={styles.archivedBlock}>
              <Pressable
                onPress={() => setArchivedExpanded((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel={`已归档 ${archivedPlans.length} 个训练计划`}
                accessibilityState={{ expanded: archivedExpanded }}
                style={({ pressed }) => [styles.archivedToggle, pressed && styles.pressed]}
              >
                <Text style={styles.archivedToggleLabel}>
                  已归档（{archivedPlans.length}）{archivedExpanded ? ' ▾' : ' ▸'}
                </Text>
              </Pressable>
              {archivedExpanded ? (
                <View style={styles.planList}>
                  {archivedPlans.map((plan) => (
                    <View key={plan.id} style={styles.archivedCard}>
                      <View style={styles.planText}>
                        <Text style={styles.planName} numberOfLines={1}>
                          {plan.name}
                        </Text>
                        <View style={styles.archivedTagRow}>
                          <Tag label="已归档" />
                        </View>
                      </View>
                      <Pressable
                        onPress={() => void handleArchive(plan, false)}
                        disabled={
                          archivingPlanId === plan.id || deletingPlanId === plan.id
                        }
                        accessibilityRole="button"
                        accessibilityLabel={`恢复${plan.name}`}
                        style={({ pressed }) => [
                          styles.restoreButton,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.restoreButtonLabel}>恢复</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => confirmDelete(plan)}
                        disabled={
                          archivingPlanId === plan.id || deletingPlanId === plan.id
                        }
                        accessibilityRole="button"
                        accessibilityLabel={`删除${plan.name}`}
                        accessibilityState={{
                          disabled:
                            archivingPlanId === plan.id || deletingPlanId === plan.id,
                        }}
                        style={({ pressed }) => [
                          styles.deleteButton,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.deleteButtonLabel}>
                          {deletingPlanId === plan.id ? '…' : '删除'}
                        </Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>

      <CycleSettingsSheet
        visible={settingsVisible}
        onClose={() => setSettingsVisible(false)}
        cycleModeEnabled={cycleModeEnabled}
        customSequenceIds={customSequenceIds}
        safeCycleIndex={safeCycleIndex}
        selectedWeekTypeId={selectedWeekTypeId}
        cycleOrderPreset={cycleOrderPreset}
        showUnsavedCustomChip={showUnsavedCustomChip}
        customCyclePresets={customCyclePresets}
        phaseChoice={phaseChoice}
        setCycleModeEnabled={setCycleModeEnabled}
        selectWeekTypeForCurrentWeek={selectWeekTypeForCurrentWeek}
        setCycleSequence={setCycleSequence}
        saveCustomCyclePreset={saveCustomCyclePreset}
        deleteCustomCyclePreset={deleteCustomCyclePreset}
        setTrainingPhaseKind={setTrainingPhaseKind}
      />

      <CreatePlanSheet
        visible={createVisible}
        onClose={() => setCreateVisible(false)}
        onCreate={async (name, note) => {
          const plan = await createNewPlan(name, note);
          return plan.id;
        }}
        onCreated={(planId) => router.push(`/plans/${planId}`)}
      />

      <ImportTemplateSheet
        visible={importVisible}
        onClose={() => setImportVisible(false)}
        onImported={(planId) => router.push(`/plans/${planId}`)}
      />
    </Screen>
  );
}

export default function PlansIndexScreen() {
  return <PlansIndexScreenContent />;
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
  newButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 76,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newButtonLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.surface,
  },
  topBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  importButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importButtonLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  summaryText: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  summaryEyebrow: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textMuted,
  },
  summaryTitle: {
    fontSize: 20,
    fontWeight: '800',
    lineHeight: 26,
    color: colors.text,
  },
  summaryPreview: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 21,
    color: colors.text,
  },
  settingsButton: {
    minHeight: 50,
    minWidth: 108,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsButtonLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.surface,
  },
  section: {
    gap: spacing.md,
  },
  planList: {
    gap: spacing.sm,
  },
  planCard: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  planHeader: {
    gap: spacing.xs,
  },
  planText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  planName: {
    fontSize: 20,
    fontWeight: '800',
    lineHeight: 26,
    color: colors.text,
  },
  planNote: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
    color: colors.text,
  },
  planSummary: {
    gap: spacing.xs,
  },
  muscleTagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  muscleTag: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  muscleTagText: {
    fontSize: 14,
    fontWeight: '800',
  },
  planExercisePreview: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.text,
  },
  planExerciseEmpty: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textMuted,
  },
  planPrimaryActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  planSecondaryActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  planSecondaryButton: {
    flex: 1,
  },
  startButton: {
    flex: 1,
    minHeight: 52,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startButtonLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.surface,
  },
  editButton: {
    flex: 1,
    minHeight: 52,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editButtonLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  archiveButton: {
    minHeight: 48,
    minWidth: 72,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  archiveButtonLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  deleteButton: {
    minHeight: 48,
    minWidth: 72,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.danger,
  },
  archivedBlock: {
    gap: spacing.sm,
  },
  archivedToggle: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  archivedToggleLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  archivedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  archivedTagRow: {
    marginTop: spacing.xs,
    flexDirection: 'row',
  },
  restoreButton: {
    minHeight: 48,
    minWidth: 72,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  restoreButtonLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
