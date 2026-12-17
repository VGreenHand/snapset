import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';

import { WEEK_TYPE_IDS } from '../src/db/schema';
import { useWorkoutStore } from '../src/store/workoutStore';
import type { Exercise, Plan, PlanDetail, WeekType } from '../src/types/domain';
import { ExerciseFilterBar } from '../src/ui/ExerciseFilterBar';
import {
  EmptyState,
  Screen,
  SheetModal,
} from '../src/ui/components';
import {
  BackupIcon,
  CalendarIcon,
  DumbbellIcon,
  PlanIcon,
  PlayIcon,
  PlusIcon,
} from '../src/ui/Icons';
import {
  filterExercises,
  trackingTypeLabel,
  type MuscleFilter,
} from '../src/ui/format';
import { getMuscleColor } from '../src/ui/muscleColors';
import { useResponsive } from '../src/ui/responsive';
import { colors, radius, spacing } from '../src/ui/theme';

/** 训练阶段分类 → 默认名称（GLOSSARY.md:43-45）；无 kind 时回落到记录名称 */
const PHASE_LABELS: Record<string, string> = {
  bodybuilding: '增肌期',
  cutting: '减脂期',
};

/** 首页周期模式快捷控制的三类训练周类型（不含内置 plain） */
const HOME_WEEK_TYPE_OPTIONS: readonly { id: string; label: string }[] = [
  { id: WEEK_TYPE_IDS.strength, label: '力量周' },
  { id: WEEK_TYPE_IDS.endurance, label: '耐力周' },
  { id: WEEK_TYPE_IDS.deload, label: '减载周' },
];

const MAX_PREVIEW_EXERCISES = 5;

/** 动作名称清单：超过 5 个展示前 5 个 + 等 N 个动作 */
function formatExercisePreview(names: readonly string[]): string {
  if (names.length === 0) {
    return '';
  }
  if (names.length <= MAX_PREVIEW_EXERCISES) {
    return names.join(' · ');
  }
  return `${names.slice(0, MAX_PREVIEW_EXERCISES).join(' · ')} 等 ${names.length} 个动作`;
}

function resolvePhaseLabel(name: string | null | undefined, kind: string | null | undefined): string {
  if (kind && PHASE_LABELS[kind]) {
    return PHASE_LABELS[kind];
  }
  return name ?? '';
}

/** 训练周类型名称：「力量周」「耐力周」「减载周」，未知周类型回落到「不分周」 */
function resolveWeekTypeName(weekTypes: readonly WeekType[], weekTypeId: string): string {
  const found = weekTypes.find((item) => item.id === weekTypeId);
  return found?.name ?? '不分周';
}

/** 训练周类型简称（去掉尾部「周」）：「第1周·力量」用 */
function resolveWeekTypeShortName(weekTypes: readonly WeekType[], weekTypeId: string): string {
  return resolveWeekTypeName(weekTypes, weekTypeId).replace(/周$/, '');
}

/**
 * 首页：适老化大字高对比主界面。
 * 顶部为精简抬头与当前训练周类型 / 训练阶段胶囊；
 * 进行中训练置顶通栏续练；视觉重心为开练大卡（训练计划 Hero）；
 * 底部 2×2 大瓷贴宫格承载训练计划、训练日历、动作库、数据备份入口。
 * 所有数据来自本地 SQLite，启动不依赖网络。
 */
export default function IndexScreen() {
  const router = useRouter();
  const { rf, rs, isCompact } = useResponsive();

  const initialized = useWorkoutStore((state) => state.initialized);
  const dbOpenMs = useWorkoutStore((state) => state.dbOpenMs);
  const exercises = useWorkoutStore((state) => state.exercises);
  const activeSession = useWorkoutStore((state) => state.activeSession);
  const sessionExercises = useWorkoutStore((state) => state.sessionExercises);
  const skippedExerciseIds = useWorkoutStore((state) => state.skippedExerciseIds);
  const setsBySessionExercise = useWorkoutStore((state) => state.setsBySessionExercise);
  const plans = useWorkoutStore((state) => state.plans);
  const weekTypes = useWorkoutStore((state) => state.weekTypes);
  const cycleSettings = useWorkoutStore((state) => state.cycleSettings);
  const effectiveWeekTypeId = useWorkoutStore((state) => state.effectiveWeekTypeId);
  const suggestedWeekTypeId = useWorkoutStore((state) => state.suggestedWeekTypeId);
  const needsWeeklyConfirm = useWorkoutStore((state) => state.needsWeeklyConfirm);
  const activePhase = useWorkoutStore((state) => state.activePhase);
  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const startSoloWorkout = useWorkoutStore((state) => state.startSoloWorkout);
  const startWorkoutFromPlan = useWorkoutStore((state) => state.startWorkoutFromPlan);
  const setCycleModeEnabled = useWorkoutStore((state) => state.setCycleModeEnabled);
  const selectWeekTypeForCurrentWeek = useWorkoutStore(
    (state) => state.selectWeekTypeForCurrentWeek
  );
  const setCycleStepIndex = useWorkoutStore((state) => state.setCycleStepIndex);
  const confirmCurrentWeekType = useWorkoutStore((state) => state.confirmCurrentWeekType);
  const loadPlanDetail = useWorkoutStore((state) => state.loadPlanDetail);

  const [isStartingWorkout, setIsStartingWorkout] = useState(false);
  const startingWorkoutRef = useRef(false);
  const [startingPlanId, setStartingPlanId] = useState<string | null>(null);
  const [soloPickerVisible, setSoloPickerVisible] = useState(false);
  const [soloQuery, setSoloQuery] = useState('');
  const [soloMuscleFilter, setSoloMuscleFilter] = useState<MuscleFilter>('全部');
  const [startingSoloExerciseId, setStartingSoloExerciseId] = useState<string | null>(null);
  const [cycleBusy, setCycleBusy] = useState(false);
  const cycleBusyRef = useRef(false);
  const [weekTypeBusyId, setWeekTypeBusyId] = useState<string | null>(null);
  const weekTypeBusyRef = useRef(false);
  const [cycleStepBusyIndex, setCycleStepBusyIndex] = useState<number | null>(null);
  const cycleStepBusyRef = useRef(false);
  const [confirmingWeek, setConfirmingWeek] = useState(false);
  const [heroPlanId, setHeroPlanId] = useState<string | null>(null);
  const [heroDetail, setHeroDetail] = useState<PlanDetail | null>(null);
  const [heroDetailLoading, setHeroDetailLoading] = useState(false);
  const [detailFocusTick, setDetailFocusTick] = useState(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // 从训练计划页返回时刷新 Hero 卡的动作数与部位简介
  useFocusEffect(
    useCallback(() => {
      if (!mountedRef.current) {
        mountedRef.current = true;
        return;
      }
      setDetailFocusTick((tick) => tick + 1);
    }, [])
  );

  const heroPlan = useMemo<Plan | null>(() => {
    if (plans.length === 0) {
      return null;
    }
    return plans.find((plan) => plan.id === heroPlanId) ?? plans[0];
  }, [heroPlanId, plans]);

  useEffect(() => {
    let cancelled = false;
    if (!heroPlan) {
      setHeroDetail(null);
      setHeroDetailLoading(false);
      return;
    }
    setHeroDetailLoading(true);
    void (async () => {
      try {
        const detail = await loadPlanDetail(heroPlan.id);
        if (!cancelled) {
          setHeroDetail(detail);
        }
      } catch {
        if (!cancelled) {
          setHeroDetail(null);
        }
      } finally {
        if (!cancelled) {
          setHeroDetailLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [detailFocusTick, heroPlan, loadPlanDetail]);

  const filteredSoloExercises = useMemo(
    () => filterExercises(exercises, soloQuery, soloMuscleFilter),
    [exercises, soloMuscleFilter, soloQuery]
  );

  const activeCompletedSetCount = useMemo(() => {
    if (!activeSession) {
      return 0;
    }
    return Object.values(setsBySessionExercise).reduce(
      (total, sets) => total + sets.filter((set) => set.isCompleted).length,
      0
    );
  }, [activeSession, setsBySessionExercise]);

  const handleStartFromPlan = (plan: Plan) => {
    if (startingWorkoutRef.current) {
      return;
    }
    if (activeSession) {
      Alert.alert('已有进行中的训练', '请先继续或完成当前训练，再按训练计划开练。', [
        { text: '取消', style: 'cancel' },
        {
          text: '继续训练',
          onPress: () => router.push(`/workout/${activeSession.id}`),
        },
      ]);
      return;
    }
    startingWorkoutRef.current = true;
    setIsStartingWorkout(true);
    setStartingPlanId(plan.id);
    void (async () => {
      try {
        const session = await startWorkoutFromPlan(plan.id);
        router.push(`/workout/${session.id}`);
      } catch {
        Alert.alert('无法开始训练', '按此训练计划开练失败，请稍后重试。');
      } finally {
        startingWorkoutRef.current = false;
        setIsStartingWorkout(false);
        setStartingPlanId(null);
      }
    })();
  };

  const handleOpenSoloPicker = () => {
    if (startingWorkoutRef.current || isStartingWorkout) {
      return;
    }
    if (activeSession) {
      Alert.alert('已有进行中的训练', '请先继续或完成当前训练，再自由开练。', [
        { text: '取消', style: 'cancel' },
        {
          text: '继续训练',
          onPress: () => router.push(`/workout/${activeSession.id}`),
        },
      ]);
      return;
    }
    setSoloQuery('');
    setSoloMuscleFilter('全部');
    setSoloPickerVisible(true);
  };

  const handleSelectSoloExercise = (exercise: Exercise) => {
    if (startingWorkoutRef.current) {
      return;
    }
    if (activeSession) {
      setSoloPickerVisible(false);
      Alert.alert('已有进行中的训练', '请先继续或完成当前训练，再自由开练。', [
        { text: '取消', style: 'cancel' },
        {
          text: '继续训练',
          onPress: () => router.push(`/workout/${activeSession.id}`),
        },
      ]);
      return;
    }
    startingWorkoutRef.current = true;
    setIsStartingWorkout(true);
    setStartingSoloExerciseId(exercise.id);
    void (async () => {
      try {
        const session = await startSoloWorkout(exercise.id, exercise.name);
        setSoloPickerVisible(false);
        router.push(`/workout/${session.id}`);
      } catch {
        Alert.alert('无法开始训练', '自由开练失败，请稍后重试。');
      } finally {
        startingWorkoutRef.current = false;
        setIsStartingWorkout(false);
        setStartingSoloExerciseId(null);
      }
    })();
  };

  const handleToggleCycleMode = (value: boolean) => {
    if (cycleBusyRef.current) {
      return;
    }
    cycleBusyRef.current = true;
    setCycleBusy(true);
    void (async () => {
      try {
        await setCycleModeEnabled(value);
      } catch {
        Alert.alert('操作失败', '切换周期模式失败，请稍后重试。');
      } finally {
        cycleBusyRef.current = false;
        setCycleBusy(false);
      }
    })();
  };

  const handleSelectWeekType = (weekTypeId: string) => {
    if (weekTypeBusyRef.current || cycleBusyRef.current) {
      return;
    }
    if (effectiveWeekTypeId === weekTypeId) {
      return;
    }
    weekTypeBusyRef.current = true;
    setWeekTypeBusyId(weekTypeId);
    void (async () => {
      try {
        await selectWeekTypeForCurrentWeek(weekTypeId);
      } catch {
        Alert.alert('操作失败', '切换训练周类型失败，请稍后重试。');
      } finally {
        weekTypeBusyRef.current = false;
        setWeekTypeBusyId(null);
      }
    })();
  };

  const handleSelectCycleStep = (index: number) => {
    if (cycleStepBusyRef.current || cycleBusyRef.current) {
      return;
    }
    cycleStepBusyRef.current = true;
    setCycleStepBusyIndex(index);
    void (async () => {
      try {
        await setCycleStepIndex(index);
      } catch {
        Alert.alert('操作失败', '切换训练周期周次失败，请稍后重试。');
      } finally {
        cycleStepBusyRef.current = false;
        setCycleStepBusyIndex(null);
      }
    })();
  };

  const handleConfirmWeek = async () => {
    if (confirmingWeek) {
      return;
    }
    setConfirmingWeek(true);
    try {
      await confirmCurrentWeekType();
    } catch {
      Alert.alert('操作失败', '确认本周训练周类型失败，请稍后重试。');
    } finally {
      setConfirmingWeek(false);
    }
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

  const cycleModeEnabled = cycleSettings.cycleModeEnabled;
  const effectiveWeekTypeName = resolveWeekTypeName(weekTypes, effectiveWeekTypeId);
  const suggestedWeekTypeName = resolveWeekTypeName(weekTypes, suggestedWeekTypeId);
  const cycleOrder = cycleSettings.cycleSequenceIds.filter((id) => id.trim().length > 0);
  const rawCycleIndex = Number.isFinite(cycleSettings.cycleIndex)
    ? Math.trunc(cycleSettings.cycleIndex)
    : 0;
  const safeCycleIndex =
    cycleOrder.length > 0
      ? ((rawCycleIndex % cycleOrder.length) + cycleOrder.length) % cycleOrder.length
      : 0;
  const currentCycleWeekTypeId =
    cycleOrder[safeCycleIndex] ?? cycleSettings.currentWeekTypeId;
  const currentCycleWeekTypeName = resolveWeekTypeName(weekTypes, currentCycleWeekTypeId);
  const cycleProgressLabel =
    cycleOrder.length > 0
      ? `第 ${safeCycleIndex + 1}/${cycleOrder.length} 周 · ${currentCycleWeekTypeName}`
      : '';
  const phaseLabel = activePhase
    ? resolvePhaseLabel(activePhase.name, activePhase.kind)
    : '';
  const showStatusPill = cycleModeEnabled || activePhase != null;
  const statusPillLabel = cycleModeEnabled
    ? phaseLabel
      ? `${cycleProgressLabel || effectiveWeekTypeName} · ${phaseLabel}`
      : cycleProgressLabel || effectiveWeekTypeName
    : phaseLabel;
  const showWeeklyConfirm = cycleModeEnabled && needsWeeklyConfirm;
  const heroItems =
    heroPlan && heroDetail?.plan.id === heroPlan.id ? heroDetail.items : [];
  const heroMuscleGroups = Array.from(
    new Set(heroItems.map((item) => item.exercise.muscleGroup))
  );
  const heroExercisePreview = formatExercisePreview(
    heroItems.map((item) => item.exercise.name)
  );
  const heroMetaText = heroPlan
    ? heroDetailLoading && heroItems.length === 0
      ? '正在读取训练计划…'
      : heroItems.length > 0
        ? `${heroItems.length} 个动作${
            heroMuscleGroups.length > 0 ? ` · ${heroMuscleGroups.join(' / ')}` : ''
          }`
        : '暂无动作 · 进入训练计划添加动作'
    : '';
  const heroPlanBusy = heroPlan != null && startingPlanId === heroPlan.id;
  const weekTypeBusy = weekTypeBusyId != null || cycleBusy;
  const cycleStepBusy = cycleStepBusyIndex != null || cycleBusy;
  const activeTitle = activeSession?.title?.trim() || '今天的训练';
  const skippedExerciseIdSet = new Set(skippedExerciseIds);
  const activeActionCount = sessionExercises.filter(
    (item) => !skippedExerciseIdSet.has(item.id)
  ).length;
  const activeMetaText = `${
    activeActionCount > 0 ? `${activeActionCount} 个动作 · ` : ''
  }已练 ${activeCompletedSetCount} 组`;

  return (
    <Screen>
      <View style={[styles.header, isCompact && styles.headerCompact]}>
        <Text
          style={[
            styles.headerTitle,
            { fontSize: rf(28), lineHeight: rf(34) },
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          maxFontSizeMultiplier={1.2}
        >
          训练
        </Text>
        {showStatusPill ? (
          <Pressable
            onPress={() => router.push('/plans')}
            accessibilityRole="button"
            accessibilityLabel={`当前训练周类型：${effectiveWeekTypeName}${
              phaseLabel ? `，训练阶段：${phaseLabel}` : ''
            }，点击调整`}
            style={({ pressed }) => [
              styles.statusPill,
              { paddingHorizontal: rs(16) },
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[styles.statusPillLabel, { fontSize: rf(16) }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.65}
              maxFontSizeMultiplier={1.2}
            >
              {statusPillLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.cycleBar}>
          <View style={styles.cycleRow}>
            <Text style={styles.cycleModeLabel}>周期模式</Text>
            <View style={styles.cycleControls}>
              <View style={[styles.cycleSwitchWrap, cycleBusy && styles.disabled]}>
                <Switch
                  value={cycleModeEnabled}
                  onValueChange={handleToggleCycleMode}
                  disabled={cycleBusy}
                  accessibilityLabel="周期模式"
                  trackColor={{ false: colors.borderStrong, true: colors.accent }}
                  thumbColor={colors.surface}
                  style={styles.cycleSwitch}
                />
              </View>
              <Pressable
                onPress={() => router.push('/plans')}
                accessibilityRole="button"
                accessibilityLabel="编排训练计划"
                style={({ pressed }) => [
                  styles.cyclePlanButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.cyclePlanButtonLabel}>编排 →</Text>
              </Pressable>
            </View>
          </View>
          {cycleModeEnabled && cycleOrder.length > 0 ? (
            <>
              <Text style={styles.cycleProgressLabel}>{cycleProgressLabel}</Text>
              <View style={styles.cycleStepRow}>
                {cycleOrder.map((weekTypeId, index) => {
                  const selected = index === safeCycleIndex;
                  const busy = cycleStepBusyIndex === index;
                  const shortName = resolveWeekTypeShortName(weekTypes, weekTypeId);
                  const fullName = resolveWeekTypeName(weekTypes, weekTypeId);
                  return (
                    <Pressable
                      key={`${weekTypeId}-${index}`}
                      onPress={() => handleSelectCycleStep(index)}
                      disabled={cycleStepBusy}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: cycleStepBusy, busy }}
                      accessibilityLabel={`切换到第${index + 1}周：${fullName}${
                        selected ? '（本周）' : ''
                      }`}
                      style={({ pressed }) => [
                        styles.cycleStepButton,
                        selected && styles.cycleStepButtonSelected,
                        pressed && !cycleStepBusy && styles.pressed,
                        cycleStepBusy && !selected && styles.disabled,
                      ]}
                    >
                      {busy ? (
                        <ActivityIndicator
                          color={selected ? colors.surface : colors.text}
                        />
                      ) : (
                        <Text
                          style={[
                            styles.cycleStepButtonLabel,
                            selected && styles.cycleStepButtonLabelSelected,
                          ]}
                          numberOfLines={1}
                        >
                          第{index + 1}周·{shortName}
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : cycleModeEnabled ? (
            <View style={styles.weekTypeRow}>
              {HOME_WEEK_TYPE_OPTIONS.map((option) => {
                const selected = effectiveWeekTypeId === option.id;
                const busy = weekTypeBusyId === option.id;
                return (
                  <Pressable
                    key={option.id}
                    onPress={() => handleSelectWeekType(option.id)}
                    disabled={weekTypeBusy}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: weekTypeBusy, busy }}
                    accessibilityLabel={`切换当前训练周类型：${option.label}`}
                    style={({ pressed }) => [
                      styles.weekTypeButton,
                      selected && styles.weekTypeButtonSelected,
                      pressed && !weekTypeBusy && styles.pressed,
                      weekTypeBusy && !selected && styles.disabled,
                    ]}
                  >
                    {busy ? (
                      <ActivityIndicator color={selected ? colors.surface : colors.text} />
                    ) : (
                      <Text
                        style={[
                          styles.weekTypeButtonLabel,
                          selected && styles.weekTypeButtonLabelSelected,
                        ]}
                        numberOfLines={1}
                      >
                        {option.label}
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>

        {activeSession ? (
          <Pressable
            onPress={() => router.push(`/workout/${activeSession.id}`)}
            accessibilityRole="button"
            accessibilityLabel={`继续当前训练：${activeTitle}，${activeMetaText}`}
            style={({ pressed }) => [styles.resumeButton, pressed && styles.pressed]}
          >
            <PlayIcon size={26} color={colors.surface} strokeWidth={2.4} />
            <View style={styles.resumeText}>
              <Text style={styles.resumeLabel}>继续当前训练</Text>
              <Text style={styles.resumeMeta} numberOfLines={1}>
                {activeTitle} · {activeMetaText}
              </Text>
            </View>
            <Text style={styles.resumeGlyph}>→</Text>
          </Pressable>
        ) : null}

        {showWeeklyConfirm ? (
          <View style={styles.weeklyBar}>
            <Text style={styles.weeklyText}>
              新的一周：本周训练周类型为『{suggestedWeekTypeName}』
            </Text>
            <View style={styles.weeklyActions}>
              <Pressable
                onPress={() => void handleConfirmWeek()}
                disabled={confirmingWeek}
                accessibilityRole="button"
                accessibilityLabel="确认本周训练周类型"
                accessibilityState={{ disabled: confirmingWeek, busy: confirmingWeek }}
                style={({ pressed }) => [
                  styles.weeklyConfirmButton,
                  pressed && !confirmingWeek && styles.pressed,
                  confirmingWeek && styles.disabled,
                ]}
              >
                {confirmingWeek ? (
                  <ActivityIndicator color={colors.surface} />
                ) : (
                  <Text style={styles.weeklyConfirmLabel}>确认本周</Text>
                )}
              </Pressable>
              <Pressable
                onPress={() => router.push('/plans')}
                accessibilityRole="button"
                accessibilityLabel="切换本周训练周类型"
                style={({ pressed }) => [
                  styles.weeklySwitchButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.weeklySwitchLabel}>切换</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {heroPlan ? (
          <View style={styles.heroCard}>
            <View style={styles.heroTopRow}>
              <View style={styles.heroIconBadge}>
                <DumbbellIcon size={28} color={colors.accent} />
              </View>
              <Text style={styles.heroEyebrow}>推荐训练计划</Text>
            </View>
            <Text style={styles.heroTitle} numberOfLines={2}>
              {heroPlan.name}
            </Text>
            <Text style={styles.heroMeta}>{heroMetaText}</Text>
            {heroMuscleGroups.length > 0 ? (
              <View style={styles.heroMuscleRow}>
                {heroMuscleGroups.map((group) => {
                  const token = getMuscleColor(group);
                  return (
                    <View
                      key={group}
                      style={[
                        styles.heroMusclePill,
                        { backgroundColor: token.bg, borderColor: token.border },
                      ]}
                    >
                      <Text style={[styles.heroMusclePillText, { color: token.text }]}>
                        {group}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : null}
            {heroExercisePreview.length > 0 ? (
              <Text style={styles.heroExerciseList}>{heroExercisePreview}</Text>
            ) : null}
            <Pressable
              onPress={() => handleStartFromPlan(heroPlan)}
              disabled={isStartingWorkout}
              accessibilityRole="button"
              accessibilityLabel={`开始训练：${heroPlan.name}${
                cycleModeEnabled ? `（${effectiveWeekTypeName}）` : ''
              }`}
              accessibilityState={{ disabled: isStartingWorkout, busy: heroPlanBusy }}
              style={({ pressed }) => [
                styles.heroStartButton,
                pressed && !isStartingWorkout && styles.pressed,
                isStartingWorkout && !heroPlanBusy && styles.disabled,
              ]}
            >
              {heroPlanBusy ? (
                <ActivityIndicator color={colors.surface} />
              ) : (
                <Text style={styles.heroStartLabel}>
                  {cycleModeEnabled
                    ? `开始训练（${effectiveWeekTypeName}）`
                    : '开始训练'}
                </Text>
              )}
            </Pressable>
            {plans.length > 1 ? (
              <View style={styles.planSwitchBlock}>
                <Text style={styles.planSwitchLabel}>切换其他训练计划</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.planSwitchRow}
                  keyboardShouldPersistTaps="handled"
                >
                  {plans.map((plan) => {
                    const selected = heroPlan.id === plan.id;
                    return (
                      <Pressable
                        key={plan.id}
                        onPress={() => setHeroPlanId(plan.id)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`选择训练计划：${plan.name}`}
                        style={({ pressed }) => [
                          styles.planChip,
                          selected && styles.planChipSelected,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.planChipLabel,
                            selected && styles.planChipLabelSelected,
                          ]}
                          numberOfLines={1}
                        >
                          {plan.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.heroCard}>
            <View style={styles.heroTopRow}>
              <View style={styles.heroIconBadge}>
                <PlanIcon size={30} color={colors.accent} />
              </View>
              <Text style={styles.heroEyebrow}>开始第一次训练</Text>
            </View>
            <Text style={styles.heroTitle}>还没有训练计划</Text>
            <Text style={styles.heroMeta}>
              创建一个训练计划，一键带出动作与目标组次；也可以直接自由开练。
            </Text>
            <Pressable
              onPress={() => router.push('/plans')}
              accessibilityRole="button"
              accessibilityLabel="创建训练计划"
              style={({ pressed }) => [styles.heroStartButton, pressed && styles.pressed]}
            >
              <Text style={styles.heroStartLabel}>创建训练计划</Text>
            </Pressable>
          </View>
        )}

        <Pressable
          onPress={handleOpenSoloPicker}
          disabled={isStartingWorkout}
          accessibilityRole="button"
          accessibilityLabel="自由开练"
          accessibilityState={{
            disabled: isStartingWorkout,
            busy: startingSoloExerciseId != null,
          }}
          style={({ pressed }) => [
            styles.freeButton,
            pressed && !isStartingWorkout && styles.pressed,
            isStartingWorkout && styles.disabled,
          ]}
        >
          {startingSoloExerciseId != null ? (
            <ActivityIndicator color={colors.surface} />
          ) : (
            <PlusIcon size={26} color={colors.surface} strokeWidth={2.6} />
          )}
          <View style={styles.freeButtonText}>
            <Text style={styles.freeButtonLabel}>
              {startingSoloExerciseId != null ? '开练中…' : '自由开练'}
            </Text>
            <Text style={styles.freeButtonSub}>
              选动作即刻开始，训练中可随时加动作
            </Text>
          </View>
          <Text style={styles.freeButtonGlyph}>→</Text>
        </Pressable>

        <View style={styles.grid}>
          <View style={styles.gridRow}>
            <Pressable
              onPress={() => router.push('/plans')}
              accessibilityRole="button"
              accessibilityLabel="进入训练计划：管理与切换"
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
            >
              <PlanIcon size={30} color={colors.accent} />
              <Text style={styles.tileTitle}>训练计划</Text>
              <Text style={styles.tileSubtitle}>管理与切换</Text>
            </Pressable>
            <Pressable
              onPress={() => router.push('/stats')}
              accessibilityRole="button"
              accessibilityLabel="进入训练日历：部位与复盘"
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
            >
              <CalendarIcon size={30} color={colors.accent} />
              <Text style={styles.tileTitle}>训练日历</Text>
              <Text style={styles.tileSubtitle}>部位与复盘</Text>
            </Pressable>
          </View>
          <View style={styles.gridRow}>
            <Pressable
              onPress={() => router.push('/exercises')}
              accessibilityRole="button"
              accessibilityLabel="进入动作库：动作与曲线"
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
            >
              <DumbbellIcon size={30} color={colors.accent} />
              <Text style={styles.tileTitle}>动作库</Text>
              <Text style={styles.tileSubtitle}>动作与曲线</Text>
            </Pressable>
            <Pressable
              onPress={() => router.push('/settings/data')}
              accessibilityRole="button"
              accessibilityLabel="进入数据备份：JSON 导出导入"
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
            >
              <BackupIcon size={30} color={colors.accent} />
              <Text style={styles.tileTitle}>数据备份</Text>
              <Text style={styles.tileSubtitle}>JSON 导出导入</Text>
            </Pressable>
          </View>
        </View>

        <Text style={styles.footerNote}>
          本地优先 · 断网也能完整记组
          {dbOpenMs != null ? ` · 本地库 ${dbOpenMs}ms` : ''}
        </Text>
      </ScrollView>

      <SheetModal
        visible={soloPickerVisible}
        title="选择自由开练动作"
        onClose={() => {
          if (startingSoloExerciseId == null && !startingWorkoutRef.current) {
            setSoloPickerVisible(false);
          }
        }}
      >
        <ExerciseFilterBar
          query={soloQuery}
          onQueryChange={setSoloQuery}
          muscleGroup={soloMuscleFilter}
          onMuscleGroupChange={setSoloMuscleFilter}
        />
        <ScrollView
          style={styles.soloPickerList}
          contentContainerStyle={styles.soloPickerListContent}
          keyboardShouldPersistTaps="handled"
        >
          {filteredSoloExercises.length === 0 ? (
            <EmptyState
              title="没有匹配的动作"
              body="换个关键词，或切换肌群筛选试试。"
            />
          ) : (
            filteredSoloExercises.map((exercise) => {
              const busy = startingSoloExerciseId === exercise.id;
              const disabled = isStartingWorkout;
              return (
                <Pressable
                  key={exercise.id}
                  onPress={() => handleSelectSoloExercise(exercise)}
                  disabled={disabled}
                  accessibilityRole="button"
                  accessibilityLabel={`自由开练：${exercise.name}`}
                  accessibilityState={{ disabled }}
                  style={({ pressed }) => [
                    styles.soloPickerRow,
                    pressed && !disabled && styles.pressed,
                    disabled && !busy && styles.disabled,
                  ]}
                >
                  <View style={styles.soloPickerRowText}>
                    <Text style={styles.soloPickerName}>{exercise.name}</Text>
                    <Text style={styles.soloPickerMeta}>
                      {exercise.muscleGroup} · {trackingTypeLabel(exercise.trackingType)}
                      {exercise.isUnilateral ? ' · 单侧' : ''}
                    </Text>
                  </View>
                  {busy ? (
                    <ActivityIndicator color={colors.accent} />
                  ) : (
                    <Text style={styles.soloPickerGlyph}>＋</Text>
                  )}
                </Pressable>
              );
            })
          )}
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
    fontSize: 16,
    fontWeight: '600',
    color: colors.textMuted,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  headerCompact: {
    gap: spacing.sm,
  },
  headerTitle: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '800',
    color: colors.text,
  },
  statusPill: {
    minHeight: 48,
    maxWidth: '70%',
    flexShrink: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusPillLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.surface,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  resumeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 72,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.accent,
    borderWidth: 1,
    borderColor: colors.accentPressed,
  },
  resumeText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  resumeLabel: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '800',
    color: colors.surface,
  },
  resumeMeta: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.surface,
  },
  resumeGlyph: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.surface,
  },
  weeklyBar: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
  },
  weeklyText: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '800',
    color: colors.text,
  },
  weeklyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  weeklyConfirmButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weeklyConfirmLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.surface,
  },
  weeklySwitchButton: {
    minHeight: 48,
    minWidth: 80,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weeklySwitchLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  cycleBar: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
  },
  cycleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    minHeight: 48,
  },
  cycleModeLabel: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
  },
  cycleControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  cycleSwitchWrap: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  cycleSwitch: {
    transform: [{ scaleX: 1.15 }, { scaleY: 1.15 }],
  },
  cyclePlanButton: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cyclePlanButtonLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  weekTypeRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.sm,
  },
  cycleProgressLabel: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '800',
    color: colors.text,
  },
  cycleStepRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  cycleStepButton: {
    minHeight: 46,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cycleStepButtonSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  cycleStepButtonLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  cycleStepButtonLabelSelected: {
    color: colors.surface,
  },
  weekTypeButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekTypeButtonSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  weekTypeButtonLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  weekTypeButtonLabelSelected: {
    color: colors.surface,
  },
  heroCard: {
    padding: 18,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.accent,
    gap: spacing.sm,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  heroIconBadge: {
    width: 48,
    height: 48,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroEyebrow: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
    letterSpacing: 0.4,
  },
  heroTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
    color: colors.text,
  },
  heroMeta: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: colors.text,
  },
  heroMuscleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  heroMusclePill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  heroMusclePillText: {
    fontSize: 14,
    fontWeight: '800',
  },
  heroExerciseList: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.text,
  },
  heroStartButton: {
    minHeight: 60,
    marginTop: spacing.xs,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  heroStartLabel: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.surface,
  },
  planSwitchBlock: {
    marginTop: spacing.xs,
    gap: spacing.xs,
  },
  planSwitchLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  planSwitchRow: {
    gap: spacing.sm,
    paddingRight: spacing.xs,
  },
  planChip: {
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planChipSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  planChipLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  planChipLabelSelected: {
    color: colors.surface,
  },
  freeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    minHeight: 56,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    borderWidth: 1.5,
    borderColor: colors.accentPressed,
  },
  freeButtonText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  freeButtonLabel: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.surface,
  },
  freeButtonSub: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
    color: colors.surface,
  },
  freeButtonGlyph: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.surface,
  },
  grid: {
    gap: spacing.md,
  },
  gridRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.md,
  },
  tile: {
    flex: 1,
    minWidth: 0,
    minHeight: 116,
    padding: spacing.md,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    justifyContent: 'center',
    gap: spacing.xs,
  },
  tileTitle: {
    fontSize: 19,
    lineHeight: 25,
    fontWeight: '800',
    color: colors.text,
  },
  tileSubtitle: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.textMuted,
  },
  footerNote: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textMuted,
    textAlign: 'center',
  },
  soloPickerList: {
    maxHeight: 420,
    minHeight: 280,
  },
  soloPickerListContent: {
    paddingBottom: spacing.sm,
  },
  soloPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  soloPickerRowText: {
    flex: 1,
    minWidth: 0,
  },
  soloPickerName: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  soloPickerMeta: {
    marginTop: 2,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textMuted,
  },
  soloPickerGlyph: {
    width: 48,
    textAlign: 'center',
    fontSize: 26,
    fontWeight: '700',
    color: colors.accent,
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
