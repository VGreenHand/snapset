import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  evaluateProgressionHint,
  pickCurrentWorkingWeightKg,
} from '../../../src/domain/plan';
import { findNextUncompletedSetForExercise } from '../../../src/domain/workout';
import { useWorkoutStore } from '../../../src/store/workoutStore';
import type { Exercise, WorkoutSet } from '../../../src/types/domain';
import { RestCountdownBar } from '../../../src/ui/RestCountdownBar';
import { RestDurationPicker } from '../../../src/ui/RestDurationPicker';
import { RestTimerModal } from '../../../src/ui/RestTimerModal';
import {
  SetRow,
  type ExerciseWeightMode,
  type WorkoutSetPatch,
} from '../../../src/ui/SetRow';
import {
  EmptyState,
  NumberField,
  PrimaryButton,
  Screen,
  Tag,
  TopBar,
} from '../../../src/ui/components';
import { trackingTypeLabel } from '../../../src/ui/format';
import {
  colors,
  MIN_TOUCH_SIZE,
  radius,
  shadows,
  spacing,
} from '../../../src/ui/theme';

/** 当前动作内未删除的训练组，按组序号与创建时间排序 */
function visibleSortedSets(
  raw: readonly WorkoutSet[] | undefined
): WorkoutSet[] {
  return (raw ?? [])
    .filter((set) => !set.deletedAt)
    .sort(
      (left, right) =>
        left.setIndex - right.setIndex ||
        left.createdAt.localeCompare(right.createdAt)
    );
}

/** 按当前未删除正式组的重量记录推导初始负重 / 自重模式 */
function deriveInitialExerciseWeightMode(
  sets: readonly WorkoutSet[]
): ExerciseWeightMode {
  const normalSets = sets.filter(
    (set) => !set.deletedAt && set.setType === 'normal'
  );
  if (normalSets.some((set) => set.weightKg != null && set.weightKg > 0)) {
    return 'weighted';
  }
  const weightRecordedSets = normalSets.filter(
    (set) => set.weightKg != null
  );
  if (
    weightRecordedSets.length > 0 &&
    weightRecordedSets.every((set) => set.weightKg === 0)
  ) {
    return 'bodyweight';
  }
  return 'weighted';
}

/**
 * 二级动作记录页：
 * - 顶部栏展示动作名、肌群 / 记录方式、单侧与进度标签、上次参考 / 渐进提示与当次目标快捷调整；
 * - 中部训练组列表同一时间最多展开一组，默认展开首个未完成组；
 * - 底部固定唯一通栏主按钮：完成此组 / 收起此组 / 展开下一组 / 返回动作清单，
 *   倒计时进行中时上方复用组间休息倒计时条，手动点开大屏纯看表弹窗。
 */
export default function SessionExerciseScreen() {
  const params = useLocalSearchParams<{
    sessionExerciseId?: string;
    sessionId?: string;
  }>();
  const rawSessionExerciseId = params.sessionExerciseId as
    | string
    | string[]
    | undefined;
  const rawSessionId = params.sessionId as string | string[] | undefined;
  const routeSessionExerciseId = Array.isArray(rawSessionExerciseId)
    ? rawSessionExerciseId[0]
    : rawSessionExerciseId;
  const routeSessionId = Array.isArray(rawSessionId)
    ? rawSessionId[0]
    : rawSessionId;
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const initialized = useWorkoutStore((state) => state.initialized);
  const activeSession = useWorkoutStore((state) => state.activeSession);
  const exercises = useWorkoutStore((state) => state.exercises);
  const sessionExercises = useWorkoutStore((state) => state.sessionExercises);
  const setsBySessionExercise = useWorkoutStore(
    (state) => state.setsBySessionExercise
  );
  const inheritanceBySessionExercise = useWorkoutStore(
    (state) => state.inheritanceBySessionExercise
  );
  const activePhase = useWorkoutStore((state) => state.activePhase);
  const skippedExerciseIds = useWorkoutStore(
    (state) => state.skippedExerciseIds
  );
  const remainingRestSeconds = useWorkoutStore(
    (state) => state.remainingRestSeconds
  );
  const restSessionExerciseId = useWorkoutStore(
    (state) => state.restSessionExerciseId
  );

  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const loadSession = useWorkoutStore((state) => state.loadSession);
  const addSet = useWorkoutStore((state) => state.addSet);
  const updateSetFields = useWorkoutStore((state) => state.updateSetFields);
  const toggleSetWarmup = useWorkoutStore((state) => state.toggleSetWarmup);
  const deleteSet = useWorkoutStore((state) => state.deleteSet);
  const completeSet = useWorkoutStore((state) => state.completeSet);
  const updateTodayExerciseTargets = useWorkoutStore(
    (state) => state.updateTodayExerciseTargets
  );
  const extendRest = useWorkoutStore((state) => state.extendRest);
  const adjustRest = useWorkoutStore((state) => state.adjustRest);
  const skipRest = useWorkoutStore((state) => state.skipRest);
  const setRestDuration = useWorkoutStore((state) => state.setRestDuration);
  const tickRestTimer = useWorkoutStore((state) => state.tickRestTimer);

  const [expandedSetId, setExpandedSetId] = useState<string | null>(null);
  const [activeTimer, setActiveTimer] = useState<{
    setId: string;
    startedAt: number;
  } | null>(null);
  const [completing, setCompleting] = useState(false);
  const [addingSet, setAddingSet] = useState(false);
  const [restModalVisible, setRestModalVisible] = useState(false);
  const [resolvedSessionId, setResolvedSessionId] = useState<string | null>(
    null
  );
  const [editingTargets, setEditingTargets] = useState(false);
  const [draftSets, setDraftSets] = useState<number | null>(null);
  const [draftReps, setDraftReps] = useState<number | null>(null);
  const [draftRestSeconds, setDraftRestSeconds] = useState<number | null>(null);

  const completingRef = useRef(false);
  const addingSetRef = useRef(false);
  const requestedSessionIdRef = useRef<string | null>(null);
  const expandedInitExerciseIdRef = useRef<string | null>(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // 深链或刷新进入时，路由 sessionId 与当前进行中训练日志不一致则按 id 恢复
  useEffect(() => {
    if (!initialized || !routeSessionId) {
      return;
    }
    if (activeSession?.id === routeSessionId) {
      return;
    }
    if (requestedSessionIdRef.current === routeSessionId) {
      return;
    }
    requestedSessionIdRef.current = routeSessionId;
    void loadSession(routeSessionId)
      .catch(() => null)
      .finally(() => {
        setResolvedSessionId(routeSessionId);
      });
  }, [activeSession?.id, initialized, loadSession, routeSessionId]);

  const waitingForSession =
    initialized &&
    routeSessionId != null &&
    activeSession?.id !== routeSessionId &&
    resolvedSessionId !== routeSessionId;

  const goBackToSession = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    if (activeSession?.id) {
      router.replace(`/workout/${activeSession.id}`);
      return;
    }
    router.replace('/(tabs)');
  }, [activeSession?.id, router]);

  const exerciseById = useMemo(() => {
    const map = new Map<string, Exercise>();
    for (const exercise of exercises) {
      map.set(exercise.id, exercise);
    }
    return map;
  }, [exercises]);

  const sessionExercise = useMemo(() => {
    if (!activeSession || !routeSessionExerciseId) {
      return null;
    }
    return (
      sessionExercises.find(
        (item) =>
          item.id === routeSessionExerciseId &&
          item.sessionId === activeSession.id
      ) ?? null
    );
  }, [activeSession, routeSessionExerciseId, sessionExercises]);

  const exercise = sessionExercise
    ? exerciseById.get(sessionExercise.exerciseId) ?? null
    : null;
  const sessionExerciseId = sessionExercise?.id ?? null;

  const sortedVisibleSets = useMemo(
    () =>
      visibleSortedSets(
        sessionExerciseId
          ? setsBySessionExercise[sessionExerciseId]
          : undefined
      ),
    [sessionExerciseId, setsBySessionExercise]
  );

  const [exerciseWeightMode, setExerciseWeightMode] =
    useState<ExerciseWeightMode>(() =>
      deriveInitialExerciseWeightMode(sortedVisibleSets)
    );
  const weightModeInitExerciseIdRef = useRef<string | null>(sessionExerciseId);

  // 首次进入或切换动作时按正式组推导一次，后续用户切换不被组内输入覆盖
  useEffect(() => {
    if (
      !sessionExerciseId ||
      weightModeInitExerciseIdRef.current === sessionExerciseId
    ) {
      return;
    }
    weightModeInitExerciseIdRef.current = sessionExerciseId;
    setExerciseWeightMode(deriveInitialExerciseWeightMode(sortedVisibleSets));
  }, [sessionExerciseId, sortedVisibleSets]);

  const firstUncompletedSetId = useMemo(
    () => sortedVisibleSets.find((set) => !set.isCompleted)?.id ?? null,
    [sortedVisibleSets]
  );

  // 首次进入或切换动作时默认展开首个未完成组；全完成则收起
  useEffect(() => {
    if (!sessionExerciseId || !exercise) {
      return;
    }
    if (expandedInitExerciseIdRef.current === sessionExerciseId) {
      return;
    }
    expandedInitExerciseIdRef.current = sessionExerciseId;
    setExpandedSetId(firstUncompletedSetId);
    setActiveTimer(null);
  }, [exercise, firstUncompletedSetId, sessionExerciseId]);

  // 切换动作时关闭目标编辑并同步草稿
  useEffect(() => {
    setEditingTargets(false);
  }, [sessionExerciseId]);

  useEffect(() => {
    if (editingTargets) {
      return;
    }
    setDraftSets(sessionExercise?.targetSets ?? null);
    setDraftReps(sessionExercise?.targetReps ?? null);
    setDraftRestSeconds(sessionExercise?.restSeconds ?? null);
  }, [
    editingTargets,
    sessionExercise?.restSeconds,
    sessionExercise?.targetReps,
    sessionExercise?.targetSets,
  ]);

  const restActive = remainingRestSeconds > 0;

  // 倒计时结束 / 结束休息后关闭大屏弹窗，避免停留在 00:00
  useEffect(() => {
    if (!restActive && restModalVisible) {
      setRestModalVisible(false);
    }
  }, [restActive, restModalVisible]);

  // 倒计时 ticker 与 AppState 回前台监听已收口至 RootLayout 全局唯一实例；
  // 页面重新聚焦时仅做轻量时间戳对齐，不重复记 rest_foreground_resync 日志。
  useFocusEffect(
    useCallback(() => {
      tickRestTimer();
    }, [tickRestTimer])
  );

  // 大屏「下一组」严格限定在当前动作内
  const nextSet = useMemo(() => {
    if (!sessionExercise) {
      return null;
    }
    return findNextUncompletedSetForExercise(
      [
        {
          id: sessionExercise.id,
          sets: setsBySessionExercise[sessionExercise.id] ?? [],
        },
      ],
      restSessionExerciseId,
      skippedExerciseIds
    );
  }, [
    restSessionExerciseId,
    sessionExercise,
    setsBySessionExercise,
    skippedExerciseIds,
  ]);

  const allExercisesCompleted = useMemo(() => {
    const skippedSet = new Set(skippedExerciseIds);
    const activeItems = sessionExercises.filter(
      (item) => !skippedSet.has(item.id)
    );
    if (activeItems.length === 0) {
      return false;
    }
    return activeItems.every((item) => {
      const visible = (setsBySessionExercise[item.id] ?? []).filter(
        (set) => !set.deletedAt
      );
      return visible.length > 0 && visible.every((set) => set.isCompleted);
    });
  }, [sessionExercises, setsBySessionExercise, skippedExerciseIds]);

  const handleToggleSetExpanded = useCallback((setId: string) => {
    setExpandedSetId((current) => (current === setId ? null : setId));
    setActiveTimer(null);
  }, []);

  const handleTimerStartedAtChange = useCallback(
    (setId: string, startedAt: number | null) => {
      setActiveTimer((current) => {
        if (startedAt == null) {
          return current && current.setId === setId ? null : current;
        }
        return { setId, startedAt };
      });
    },
    []
  );

  const handlePatchSet = useCallback(
    (setId: string, patch: WorkoutSetPatch) => {
      void updateSetFields(setId, patch).catch(() => undefined);
    },
    [updateSetFields]
  );

  const handleExerciseWeightModeChange = (mode: ExerciseWeightMode) => {
    setExerciseWeightMode(mode);
    const targets = sortedVisibleSets.filter(
      (item) =>
        !item.isCompleted &&
        (mode === 'bodyweight' || item.weightKg === 0)
    );
    void Promise.all(
      targets.map((item) =>
        Promise.resolve(
          updateSetFields(item.id, {
            weightKg: mode === 'bodyweight' ? 0 : null,
          })
        ).catch(() => undefined)
      )
    );
  };

  const handleToggleWarmup = useCallback(
    (setId: string) => {
      void toggleSetWarmup(setId).catch(() => undefined);
    },
    [toggleSetWarmup]
  );

  const handleAddSet = async () => {
    if (!sessionExercise || addingSetRef.current) {
      return;
    }
    addingSetRef.current = true;
    setAddingSet(true);
    try {
      const created = await addSet(
        sessionExercise.id,
        sessionExercise.exerciseId,
        'normal'
      );
      if (exercise?.trackingType === 'weight_reps') {
        if (exerciseWeightMode === 'bodyweight' && created.weightKg !== 0) {
          await updateSetFields(created.id, { weightKg: 0 }).catch(
            () => undefined
          );
        } else if (exerciseWeightMode === 'weighted' && created.weightKg === 0) {
          await updateSetFields(created.id, { weightKg: null }).catch(
            () => undefined
          );
        }
      }
      setExpandedSetId(created.id);
      setActiveTimer(null);
    } catch {
      // 添加失败保持现状，不阻塞记录
    } finally {
      addingSetRef.current = false;
      setAddingSet(false);
    }
  };

  const handleDeleteSet = async (setId: string) => {
    if (!sessionExerciseId) {
      return;
    }
    const wasExpanded = expandedSetId === setId;
    try {
      const deleted = await deleteSet(setId);
      if (!deleted) {
        return;
      }
      if (wasExpanded) {
        const latest = visibleSortedSets(
          useWorkoutStore.getState().setsBySessionExercise[sessionExerciseId]
        );
        setExpandedSetId(latest.find((set) => !set.isCompleted)?.id ?? null);
        setActiveTimer(null);
      }
    } catch {
      // 删除失败保持现状
    }
  };

  const handleCompleteSet = async (setId: string) => {
    if (!sessionExerciseId || completingRef.current) {
      return;
    }
    completingRef.current = true;
    setCompleting(true);
    try {
      if (activeTimer?.setId === setId) {
        const elapsed = Math.max(
          1,
          Math.round((Date.now() - activeTimer.startedAt) / 1000)
        );
        setActiveTimer(null);
        await updateSetFields(setId, { durationSeconds: elapsed });
      }
      const completed = await completeSet(setId);
      if (!completed) {
        return;
      }
      const latestState = useWorkoutStore.getState();
      const latest = visibleSortedSets(
        latestState.setsBySessionExercise[sessionExerciseId]
      );
      const nextUncompleted = latest.find((set) => !set.isCompleted) ?? null;
      setExpandedSetId(nextUncompleted?.id ?? null);
      setActiveTimer(null);
      if (
        completed.setType !== 'warmup' &&
        latestState.autoOpenRestModal &&
        latestState.restEndTimestampMs != null &&
        latestState.remainingRestSeconds > 0
      ) {
        setRestModalVisible(true);
      }
    } catch {
      // 完成失败保持当前展开，方便重试
    } finally {
      completingRef.current = false;
      setCompleting(false);
    }
  };

  if (!initialized || waitingForSession) {
    return (
      <Screen>
        <TopBar title="动作记录" onBack={goBackToSession} />
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在恢复训练日志…</Text>
        </View>
      </Screen>
    );
  }

  if (!sessionExercise || !exercise) {
    return (
      <Screen>
        <TopBar title="动作记录" onBack={goBackToSession} />
        <EmptyState
          title="没有找到这个动作"
          body="它可能已不在当前训练日志中，请返回动作清单重新选择。"
          action={
            <PrimaryButton
              label="返回动作清单"
              onPress={goBackToSession}
            />
          }
        />
      </Screen>
    );
  }

  const normalSets = sortedVisibleSets.filter(
    (set) => set.setType === 'normal'
  );
  const completedNormalCount = normalSets.filter(
    (set) => set.isCompleted
  ).length;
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

  const inheritanceContext = inheritanceBySessionExercise[sessionExercise.id];
  const activePhaseKind = activePhase?.kind ?? null;
  const currentWorkingWeightKg = pickCurrentWorkingWeightKg(
    sortedVisibleSets,
    exercise
  );
  const progressionHint = evaluateProgressionHint({
    completedAsPlanned: inheritanceContext?.completedAsPlanned ?? false,
    phaseKind: activePhaseKind,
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

  const targetRepsLabel =
    exercise.trackingType === 'duration' ? '目标秒数' : '目标次数';
  const targetSummary =
    sessionExercise.targetSets != null && sessionExercise.targetReps != null
      ? `目标 ${sessionExercise.targetSets}×${sessionExercise.targetReps}${
          exercise.trackingType === 'duration' ? '秒' : ''
        }`
      : sessionExercise.targetSets != null
        ? `目标 ${sessionExercise.targetSets} 组`
        : sessionExercise.targetReps != null
          ? `目标 ${sessionExercise.targetReps}${
              exercise.trackingType === 'duration' ? '秒' : '次'
            }`
          : '设当天目标';
  const targetSummaryWithRest =
    sessionExercise.restSeconds != null
      ? `${targetSummary} · 休息 ${sessionExercise.restSeconds}秒`
      : targetSummary;

  const expandedSet =
    sortedVisibleSets.find((set) => set.id === expandedSetId) ?? null;

  let primaryLabel: string;
  if (expandedSet && !expandedSet.isCompleted) {
    primaryLabel = '完成此组';
  } else if (expandedSet && expandedSet.isCompleted) {
    primaryLabel = '收起此组';
  } else if (firstUncompletedSetId != null) {
    primaryLabel = '展开下一组';
  } else {
    primaryLabel = '返回动作清单';
  }

  const handlePrimaryPress = () => {
    if (!expandedSet) {
      if (firstUncompletedSetId) {
        setExpandedSetId(firstUncompletedSetId);
      } else {
        goBackToSession();
      }
      return;
    }
    if (!expandedSet.isCompleted) {
      void handleCompleteSet(expandedSet.id);
      return;
    }
    setExpandedSetId(null);
    setActiveTimer(null);
  };

  const closeTargets = () => {
    setEditingTargets(false);
    setDraftSets(sessionExercise.targetSets);
    setDraftReps(sessionExercise.targetReps);
    setDraftRestSeconds(sessionExercise.restSeconds);
  };

  const applyTargets = () => {
    void updateTodayExerciseTargets(sessionExercise.id, {
      targetSets: draftSets == null ? null : Math.round(draftSets),
      targetReps: draftReps == null ? null : Math.round(draftReps),
      restSeconds:
        draftRestSeconds == null || draftRestSeconds <= 0
          ? null
          : Math.round(draftRestSeconds),
    }).catch(() => undefined);
    setEditingTargets(false);
  };

  return (
    <Screen>
      <TopBar
        title={exercise.name}
        subtitle={`${exercise.muscleGroup} · ${trackingTypeLabel(
          exercise.trackingType
        )}`}
        onBack={goBackToSession}
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.headerCard}>
          <View style={styles.tagRow}>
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
          </View>

          {lastPerformanceText ||
          progressionHint ||
          otherWeekTypeHint ? (
            <View style={styles.contextRow}>
              {lastPerformanceText ? (
                <Text style={styles.lastPerformance}>
                  {lastPerformanceText}
                </Text>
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

          <View style={styles.targetBlock}>
            <View style={styles.targetRow}>
              <Pressable
                onPress={() => setEditingTargets((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel={
                  sessionExercise.targetSets != null ||
                  sessionExercise.targetReps != null
                    ? `调整当天目标：${targetSummary}`
                    : `为${exercise.name}设当天目标`
                }
                accessibilityState={{ expanded: editingTargets }}
                style={({ pressed }) => [
                  styles.targetButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.targetButtonLabel}>
                  {targetSummaryWithRest}
                </Text>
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
                  />
                </View>
                <View style={styles.targetField}>
                  <Text style={styles.targetFieldLabel}>
                    {targetRepsLabel}
                  </Text>
                  <NumberField
                    value={draftReps}
                    placeholder="—"
                    accessibilityLabel={`${exercise.name} ${targetRepsLabel}`}
                    integerOnly
                    onValueChange={setDraftReps}
                  />
                </View>
                <View style={styles.targetField}>
                  <Text style={styles.targetFieldLabel}>组间休息</Text>
                  <RestDurationPicker
                    value={draftRestSeconds}
                    placeholder="未设置"
                    accessibilityLabel={`${exercise.name} 组间休息`}
                    onValueChange={(seconds) => setDraftRestSeconds(seconds)}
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
                <Text style={styles.targetHint}>
                  仅改本次，不修改原训练计划
                </Text>
              </View>
            ) : null}
          </View>

          {exercise.trackingType === 'weight_reps' ? (
            <View style={styles.weightModeSwitch}>
              <Pressable
                onPress={() => handleExerciseWeightModeChange('weighted')}
                accessibilityRole="button"
                accessibilityLabel="负重"
                accessibilityState={{
                  selected: exerciseWeightMode === 'weighted',
                }}
                testID="exercise-weight-mode-weighted"
                style={({ pressed }) => [
                  styles.weightModeOption,
                  exerciseWeightMode === 'weighted' &&
                    styles.weightModeOptionSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.weightModeLabel,
                    exerciseWeightMode === 'weighted' &&
                      styles.weightModeLabelSelected,
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  负重
                </Text>
              </Pressable>
              <Pressable
                onPress={() => handleExerciseWeightModeChange('bodyweight')}
                accessibilityRole="button"
                accessibilityLabel="自重"
                accessibilityState={{
                  selected: exerciseWeightMode === 'bodyweight',
                }}
                testID="exercise-weight-mode-bodyweight"
                style={({ pressed }) => [
                  styles.weightModeOption,
                  exerciseWeightMode === 'bodyweight' &&
                    styles.weightModeOptionSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.weightModeLabel,
                    exerciseWeightMode === 'bodyweight' &&
                      styles.weightModeLabelSelected,
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  自重
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        <View style={styles.sets}>
          {sortedVisibleSets.map((set) => (
            <SetRow
              key={set.id}
              set={set}
              exercise={exercise}
              displayIndex={
                displayIndexBySetId.get(set.id) ?? set.setIndex
              }
              onPatch={(patch) => handlePatchSet(set.id, patch)}
              onToggleWarmup={() => handleToggleWarmup(set.id)}
              onComplete={() => void handleCompleteSet(set.id)}
              onDelete={() => void handleDeleteSet(set.id)}
              expanded={expandedSetId === set.id}
              onToggleExpanded={() => handleToggleSetExpanded(set.id)}
              hideCompleteButton
              exerciseWeightMode={
                exercise.trackingType === 'weight_reps'
                  ? exerciseWeightMode
                  : undefined
              }
              onTimerStartedAtChange={(startedAt) =>
                handleTimerStartedAtChange(set.id, startedAt)
              }
            />
          ))}
          {sortedVisibleSets.length === 0 ? (
            <Text style={styles.emptySetsHint}>
              本动作还没有训练组，点下方「+ 添加一组」开始记录。
            </Text>
          ) : null}
        </View>

        <Pressable
          onPress={() => void handleAddSet()}
          disabled={addingSet}
          accessibilityRole="button"
          accessibilityLabel={`为${exercise.name}添加一组`}
          accessibilityState={{ disabled: addingSet, busy: addingSet }}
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
      </ScrollView>

      <View
        style={[
          styles.bottomBar,
          { paddingBottom: Math.max(insets.bottom, spacing.md) },
        ]}
      >
        {restActive ? (
          <RestCountdownBar
            remainingSeconds={remainingRestSeconds}
            onOpenModal={() => setRestModalVisible(true)}
            onAdjust={(deltaSeconds) => {
              void adjustRest(deltaSeconds);
            }}
            onExtend={() => {
              void extendRest();
            }}
            onEndRest={() => {
              void skipRest();
            }}
          />
        ) : null}

        <PrimaryButton
          label={primaryLabel}
          onPress={handlePrimaryPress}
          loading={completing}
          accessibilityLabel={primaryLabel}
          style={styles.primaryAction}
        />
      </View>

      <RestTimerModal
        visible={restModalVisible}
        onClose={() => setRestModalVisible(false)}
        onReturnToExerciseList={() => {
          setRestModalVisible(false);
          goBackToSession();
        }}
        allExercisesCompleted={allExercisesCompleted}
        nextSet={nextSet}
        onSelectDuration={(seconds) => {
          void setRestDuration(seconds).catch(() => undefined);
        }}
      />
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    gap: spacing.lg,
  },
  headerCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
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
    minHeight: 36,
    minWidth: 64,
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
  sets: {
    gap: spacing.sm,
  },
  emptySetsHint: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    textAlign: 'center',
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
  bottomBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderLight,
    shadowColor: '#161614',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 6,
  },
  primaryAction: {
    minHeight: 56,
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
