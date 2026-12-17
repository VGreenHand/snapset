import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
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
import {
  useFocusEffect,
  useLocalSearchParams,
  usePreventRemove,
  useRouter,
} from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  calculateSessionStats,
  findNextUncompletedSetForExercise,
  shouldAutoDiscardWorkoutOnBack,
  type SessionStatsItem,
} from '../../src/domain/workout';
import {
  getSessionReview,
  type PlanSyncCheckResult,
  type SessionReview,
} from '../../src/db/repositories/sessionRepo';
import { WEEK_TYPE_IDS } from '../../src/db/schema';
import { useWorkoutStore } from '../../src/store/workoutStore';
import { logRestForegroundResync } from '../../src/services/restTimer';
import type { Exercise, SessionExercise, WorkoutSet } from '../../src/types/domain';
import { ExerciseCard } from '../../src/ui/ExerciseCard';
import { ExerciseFilterBar } from '../../src/ui/ExerciseFilterBar';
import { RestTimerModal } from '../../src/ui/RestTimerModal';
import {
  EmptyState,
  PrimaryButton,
  Screen,
  SheetModal,
  StatBlock,
  Tag,
  TopBar,
} from '../../src/ui/components';
import {
  filterExercises,
  formatClock,
  formatKg,
  formatSessionDate,
  formatSessionDuration,
  trackingTypeLabel,
  type MuscleFilter,
} from '../../src/ui/format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../../src/ui/theme';
import {
  measureCurrentlyFocusedInput,
  scrollFieldIntoView,
} from '../../src/ui/keyboardAvoidance';
import { useResponsive } from '../../src/ui/responsive';

interface HistoryExerciseGroup {
  exerciseId: string;
  exercise: Exercise | null;
  sets: WorkoutSet[];
}

/** 历史复盘里的次数文案：单侧动作区分每侧 / 左右分别填写 */
function formatHistoryReps(
  set: Pick<WorkoutSet, 'reps' | 'repsLeft' | 'repsRight'>,
  isUnilateral: boolean
): string {
  if (isUnilateral && (set.repsLeft != null || set.repsRight != null)) {
    return `左 ${formatKg(set.repsLeft ?? 0)} / 右 ${formatKg(
      set.repsRight ?? 0
    )} 次`;
  }
  if (set.reps == null) {
    return '—';
  }
  return isUnilateral
    ? `${formatKg(set.reps)} 次/侧`
    : `${formatKg(set.reps)} 次`;
}

/** 历史复盘里的单个训练组展示：按记录方式区分重量 / 助力 / 计时 */
function formatHistorySetValue(set: WorkoutSet, exercise: Exercise | null): string {
  const trackingType = exercise?.trackingType ?? 'weight_reps';
  const isUnilateral = exercise?.isUnilateral ?? false;
  if (trackingType === 'duration') {
    return set.durationSeconds == null
      ? '时长待记录'
      : formatClock(set.durationSeconds);
  }
  const reps = formatHistoryReps(set, isUnilateral);
  if (trackingType === 'assist_reps') {
    const assist =
      set.assistWeightKg == null
        ? '助力待记录'
        : `助力 ${formatKg(set.assistWeightKg)} kg`;
    return `${assist} × ${reps}`;
  }
  const weight =
    set.weightKg == null
      ? '重量待记录'
      : set.weightKg === 0
        ? '自重'
        : `${formatKg(set.weightKg)} kg`;
  return `${weight} × ${reps}`;
}

/** 按动作聚合历史训练组：动作顺序优先取当日快照 position */
function buildHistoryGroups(review: SessionReview): HistoryExerciseGroup[] {
  const exerciseById = new Map(
    review.exercises.map((exercise) => [exercise.id, exercise])
  );
  const positionByExerciseId = new Map<string, number>();
  for (const sessionExercise of review.sessionExercises) {
    if (!positionByExerciseId.has(sessionExercise.exerciseId)) {
      positionByExerciseId.set(
        sessionExercise.exerciseId,
        sessionExercise.position
      );
    }
  }

  const setsByExerciseId = new Map<string, WorkoutSet[]>();
  for (const set of review.sets) {
    const list = setsByExerciseId.get(set.exerciseId);
    if (list) {
      list.push(set);
    } else {
      setsByExerciseId.set(set.exerciseId, [set]);
    }
  }

  return [...setsByExerciseId.entries()]
    .map(([exerciseId, sets]) => ({
      exerciseId,
      exercise: exerciseById.get(exerciseId) ?? null,
      sets: [...sets].sort(
        (left, right) =>
          left.setIndex - right.setIndex ||
          left.createdAt.localeCompare(right.createdAt)
      ),
      position:
        positionByExerciseId.get(exerciseId) ??
        1_000_000 + (sets[0]?.setIndex ?? 0),
    }))
    .sort(
      (left, right) =>
        left.position - right.position ||
        (left.exercise?.name ?? '').localeCompare(right.exercise?.name ?? '')
    );
}

/** 动作的全部正式组是否都已完成（目标组数未达到时不算全部完成） */
function isAllNormalSetsCompleted(
  sessionExercise: SessionExercise,
  sets: readonly WorkoutSet[] | undefined
): boolean {
  const normalSets = (sets ?? []).filter(
    (set) => !set.deletedAt && set.setType === 'normal'
  );
  if (normalSets.length === 0) {
    return false;
  }
  if (!normalSets.every((set) => set.isCompleted)) {
    return false;
  }
  if (sessionExercise.targetSets == null) {
    return true;
  }
  return normalSets.length >= sessionExercise.targetSets;
}

/**
 * 训练日志页：路由 id 与进行中的训练日志一致时展示可记录视图；
 * 其他 id 展示历史 / 已完成训练日志的只读复盘，不读写进行中的会话状态。
 */
export default function WorkoutScreen() {
  const params = useLocalSearchParams();
  const rawId = params.id;
  const routeId = typeof rawId === 'string' ? rawId : rawId?.[0];
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { rf } = useResponsive();

  const initialized = useWorkoutStore((state) => state.initialized);
  const activeSession = useWorkoutStore((state) => state.activeSession);
  const exercises = useWorkoutStore((state) => state.exercises);
  const sessionExercises = useWorkoutStore((state) => state.sessionExercises);
  const setsBySessionExercise = useWorkoutStore(
    (state) => state.setsBySessionExercise
  );
  const remainingRestSeconds = useWorkoutStore(
    (state) => state.remainingRestSeconds
  );
  const restSessionExerciseId = useWorkoutStore(
    (state) => state.restSessionExerciseId
  );
  const weekTypes = useWorkoutStore((state) => state.weekTypes);
  const cycleSettings = useWorkoutStore((state) => state.cycleSettings);
  const activePhase = useWorkoutStore((state) => state.activePhase);
  const inheritanceBySessionExercise = useWorkoutStore(
    (state) => state.inheritanceBySessionExercise
  );

  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const startBlankWorkout = useWorkoutStore((state) => state.startBlankWorkout);
  const addExerciseToSession = useWorkoutStore(
    (state) => state.addExerciseToSession
  );
  const addSet = useWorkoutStore((state) => state.addSet);
  const updateSetFields = useWorkoutStore((state) => state.updateSetFields);
  const toggleSetWarmup = useWorkoutStore((state) => state.toggleSetWarmup);
  const deleteSet = useWorkoutStore((state) => state.deleteSet);
  const completeSet = useWorkoutStore((state) => state.completeSet);
  const finishWorkout = useWorkoutStore((state) => state.finishWorkout);
  const discardActiveWorkout = useWorkoutStore(
    (state) => state.discardWorkout
  );
  const extendRest = useWorkoutStore((state) => state.extendRest);
  const adjustRest = useWorkoutStore((state) => state.adjustRest);
  const skipRest = useWorkoutStore((state) => state.skipRest);
  const setRestDuration = useWorkoutStore((state) => state.setRestDuration);
  const tickRestTimer = useWorkoutStore((state) => state.tickRestTimer);
  const updateTodayExerciseTargets = useWorkoutStore(
    (state) => state.updateTodayExerciseTargets
  );
  const updateTodayExerciseRestSeconds = useWorkoutStore(
    (state) => state.updateTodayExerciseRestSeconds
  );
  const checkPlanUpdatedForActiveSession = useWorkoutStore(
    (state) => state.checkPlanUpdatedForActiveSession
  );
  const syncActiveSessionFromPlan = useWorkoutStore(
    (state) => state.syncActiveSessionFromPlan
  );
  const switchActiveSessionWeekType = useWorkoutStore(
    (state) => state.switchActiveSessionWeekType
  );
  const deleteHistorySession = useWorkoutStore(
    (state) => state.deleteHistorySession
  );

  const [pickerVisible, setPickerVisible] = useState(false);
  const [query, setQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleFilter>('全部');
  const [addingExerciseId, setAddingExerciseId] = useState<string | null>(null);
  const [addingSetId, setAddingSetId] = useState<string | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [switchingWeekType, setSwitchingWeekType] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [restModalVisible, setRestModalVisible] = useState(false);
  const [skippedExerciseIds, setSkippedExerciseIds] = useState<string[]>([]);
  const [expandedExerciseIds, setExpandedExerciseIds] = useState<string[]>([]);
  const [planSyncCheck, setPlanSyncCheck] = useState<PlanSyncCheckResult | null>(null);
  const [planSyncDismissedKey, setPlanSyncDismissedKey] = useState<string | null>(null);
  const [syncingPlan, setSyncingPlan] = useState(false);
  const [history, setHistory] = useState<SessionReview | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyLoadedId, setHistoryLoadedId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyRefreshTick, setHistoryRefreshTick] = useState(0);
  const [deletingHistory, setDeletingHistory] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const createAttemptedRef = useRef(false);
  const bypassAutoDiscardRef = useRef(false);
  const autoDiscardingRef = useRef(false);
  const accordionSessionIdRef = useRef<string | null>(null);
  const prevAllCompletedRef = useRef<Set<string>>(new Set());
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollOffsetRef = useRef(0);
  const keyboardHeightRef = useRef(0);
  const lastFocusedWindowYRef = useRef<number | null>(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // 监听键盘弹出 / 收起：为训练组滚动区动态追加底部留白，并把当前输入框滚入可视区中上部
  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', (event) => {
      const height = event.endCoordinates.height;
      keyboardHeightRef.current = height;
      setKeyboardHeight(height);
      measureCurrentlyFocusedInput((windowY) => {
        if (windowY != null) {
          lastFocusedWindowYRef.current = windowY;
        }
        scrollFieldIntoView({
          scrollRef,
          offsetY: scrollOffsetRef.current,
          windowY: windowY ?? lastFocusedWindowYRef.current,
          keyboardHeight: height,
          topRatio: 0.3,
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

  const handleFieldFocus = useCallback((windowY: number | null) => {
    lastFocusedWindowYRef.current = windowY;
    scrollFieldIntoView({
      scrollRef,
      offsetY: scrollOffsetRef.current,
      windowY,
      keyboardHeight: keyboardHeightRef.current,
      topRatio: 0.3,
    });
  }, []);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
    },
    []
  );

  // 「本次不做」只属于当前进行中的训练日志；切换训练日志时清空折叠状态
  useEffect(() => {
    setSkippedExerciseIds([]);
  }, [activeSession?.id]);

  // 路由 id 不是进行中的训练日志时，按 id 读取历史 / 已完成日志的只读复盘，
  // 绝不清空或覆盖 activeSession。
  const historyMode =
    initialized && routeId != null && activeSession?.id !== routeId;

  const activeWorkoutView =
    initialized && !historyMode && activeSession != null;
  const activeWorkoutSets = useMemo(
    () =>
      activeWorkoutView && activeSession
        ? Object.values(setsBySessionExercise)
            .flat()
            .filter((set) => set.sessionId === activeSession.id)
        : [],
    [activeSession, activeWorkoutView, setsBySessionExercise]
  );

  useEffect(() => {
    if (!initialized || !historyMode || !routeId) {
      setHistoryLoading(false);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    setHistory(null);
    setHistoryLoadedId(null);
    void (async () => {
      try {
        const review = await getSessionReview(routeId);
        if (!cancelled) {
          setHistory(review);
          setHistoryLoadedId(routeId);
        }
      } catch {
        if (!cancelled) {
          setHistoryError('读取训练日志失败，请稍后重试。');
          setHistoryLoadedId(routeId);
        }
      } finally {
        if (!cancelled) {
          setHistoryLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [historyMode, historyRefreshTick, initialized, routeId]);

  const goBack = useCallback(
    () => (router.canGoBack() ? router.back() : router.replace('/')),
    [router]
  );

  // 进行中训练态拦截系统物理 / 手势返回：0 组打勾完成时静默放弃再离开。
  // expo-router 58 已移除 beforeRemove 事件，改用 usePreventRemove 的 repeat 继续原导航动作。
  const shouldInterceptBack =
    activeWorkoutView &&
    !bypassAutoDiscardRef.current &&
    shouldAutoDiscardWorkoutOnBack(activeWorkoutSets);
  const disablePreventRemove = usePreventRemove(
    shouldInterceptBack,
    ({ repeat }) => {
      if (autoDiscardingRef.current) {
        return;
      }
      autoDiscardingRef.current = true;
      void (async () => {
        try {
          await discardActiveWorkout();
        } catch {
          // 静默放弃失败仍不阻塞返回
        } finally {
          autoDiscardingRef.current = false;
          bypassAutoDiscardRef.current = true;
          repeat();
        }
      })();
    }
  );

  const handleActiveBack = useCallback(() => {
    if (autoDiscardingRef.current) {
      return;
    }
    if (!shouldAutoDiscardWorkoutOnBack(activeWorkoutSets)) {
      bypassAutoDiscardRef.current = true;
      disablePreventRemove();
      goBack();
      return;
    }
    autoDiscardingRef.current = true;
    void (async () => {
      try {
        await discardActiveWorkout();
      } catch {
        // 静默放弃失败仍不阻塞返回
      } finally {
        autoDiscardingRef.current = false;
        bypassAutoDiscardRef.current = true;
        disablePreventRemove();
        goBack();
      }
    })();
  }, [
    activeWorkoutSets,
    disablePreventRemove,
    discardActiveWorkout,
    goBack,
  ]);

  // 打开弹层时重置筛选，避免上次的条件残留
  useEffect(() => {
    if (pickerVisible) {
      setQuery('');
      setMuscleFilter('全部');
      setPickerError(null);
    }
  }, [pickerVisible]);

  const restActive = remainingRestSeconds > 0;

  // 倒计时结束 / 结束休息后关闭大屏弹窗，避免停留在 00:00
  useEffect(() => {
    if (!restActive && restModalVisible) {
      setRestModalVisible(false);
    }
  }, [restActive, restModalVisible]);

  // 前台 ticker：每 1s 只按时间戳重算，不写库
  useEffect(() => {
    if (!restActive) {
      return;
    }
    const interval = setInterval(() => tickRestTimer(), 1000);
    return () => clearInterval(interval);
  }, [restActive, tickRestTimer]);

  // 回到前台 / 重新聚焦时按时间戳对齐，避免后台期间显示冻结
  useFocusEffect(
    useCallback(() => {
      const before = useWorkoutStore.getState();
      const endTimestamp = before.restEndTimestampMs;
      const remainingBefore = before.remainingRestSeconds;
      tickRestTimer();
      if (endTimestamp != null) {
        const after = useWorkoutStore.getState();
        void logRestForegroundResync({
          restEndTimestampMs: endTimestamp,
          remainingBefore,
          remainingAfter: after.remainingRestSeconds,
        });
      }
    }, [tickRestTimer])
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        const before = useWorkoutStore.getState();
        const endTimestamp = before.restEndTimestampMs;
        const remainingBefore = before.remainingRestSeconds;
        tickRestTimer();
        if (endTimestamp != null) {
          const after = useWorkoutStore.getState();
          void logRestForegroundResync({
            restEndTimestampMs: endTimestamp,
            remainingBefore,
            remainingAfter: after.remainingRestSeconds,
          });
        }
      }
    });
    return () => subscription.remove();
  }, [tickRestTimer]);

  const exerciseById = useMemo(() => {
    const map = new Map<string, Exercise>();
    for (const exercise of exercises) {
      map.set(exercise.id, exercise);
    }
    return map;
  }, [exercises]);

  const stats = useMemo(() => {
    const items: SessionStatsItem[] = [];
    for (const sessionExercise of sessionExercises) {
      const exercise = exerciseById.get(sessionExercise.exerciseId);
      if (!exercise) {
        continue;
      }
      const sets = setsBySessionExercise[sessionExercise.id] ?? [];
      for (const set of sets) {
        items.push({
          set,
          exercise: {
            trackingType: exercise.trackingType,
            isUnilateral: exercise.isUnilateral,
          },
        });
      }
    }
    return calculateSessionStats(items);
  }, [exerciseById, sessionExercises, setsBySessionExercise]);

  const completedSetCount = useMemo(() => {
    let count = 0;
    for (const sets of Object.values(setsBySessionExercise)) {
      for (const set of sets) {
        if (!set.deletedAt && set.isCompleted) {
          count += 1;
        }
      }
    }
    return count;
  }, [setsBySessionExercise]);

  const historyGroups = useMemo(
    () => (history ? buildHistoryGroups(history) : []),
    [history]
  );

  const historyStats = useMemo(() => {
    if (!history) {
      return null;
    }
    const exerciseById = new Map(
      history.exercises.map((exercise) => [exercise.id, exercise])
    );
    const items: SessionStatsItem[] = [];
    for (const set of history.sets) {
      const exercise = exerciseById.get(set.exerciseId);
      if (!exercise) {
        continue;
      }
      items.push({
        set,
        exercise: {
          trackingType: exercise.trackingType,
          isUnilateral: exercise.isUnilateral,
        },
      });
    }
    return calculateSessionStats(items);
  }, [history]);

  const historyWeekTypeName = useMemo(() => {
    const weekTypeId = history?.session.weekTypeId;
    if (!weekTypeId || weekTypeId === WEEK_TYPE_IDS.plain) {
      return null;
    }
    return weekTypes.find((weekType) => weekType.id === weekTypeId)?.name ?? null;
  }, [history, weekTypes]);

  const weekSwitchOptions = useMemo(
    () =>
      [
        { id: WEEK_TYPE_IDS.strength, fallbackLabel: '力量周' },
        { id: WEEK_TYPE_IDS.endurance, fallbackLabel: '耐力周' },
        { id: WEEK_TYPE_IDS.deload, fallbackLabel: '减载周' },
      ].map((option) => ({
        id: option.id,
        label:
          weekTypes.find((weekType) => weekType.id === option.id)?.name ??
          option.fallbackLabel,
      })),
    [weekTypes]
  );

  const filteredExercises = useMemo(
    () => filterExercises(exercises, query, muscleFilter),
    [exercises, muscleFilter, query]
  );

  const addedExerciseIds = useMemo(
    () => new Set(sessionExercises.map((item) => item.exerciseId)),
    [sessionExercises]
  );

  const skippedIdSet = useMemo(
    () => new Set(skippedExerciseIds),
    [skippedExerciseIds]
  );
  const expandedIdSet = useMemo(
    () => new Set(expandedExerciseIds),
    [expandedExerciseIds]
  );
  const visibleSessionExercises = useMemo(
    () => sessionExercises.filter((item) => !skippedIdSet.has(item.id)),
    [sessionExercises, skippedIdSet]
  );
  // 大屏「下一组」严格限定在当前刚练动作内，绝不跨动作回退到其他动作
  const nextSet = useMemo(() => {
    const exercisesWithSets = sessionExercises.map((sessionExercise) => ({
      id: sessionExercise.id,
      sets: setsBySessionExercise[sessionExercise.id] ?? [],
    }));
    return findNextUncompletedSetForExercise(
      exercisesWithSets,
      restSessionExerciseId,
      skippedExerciseIds
    );
  }, [
    sessionExercises,
    setsBySessionExercise,
    restSessionExerciseId,
    skippedExerciseIds,
  ]);
  const skippedSessionExercises = useMemo(
    () => sessionExercises.filter((item) => skippedIdSet.has(item.id)),
    [sessionExercises, skippedIdSet]
  );

  // 手风琴：默认只展开当前动作（首个未全部完成正式组的动作）；
  // 某动作全部正式组刚完成时自动收起并展开下一个未完成动作；支持手动多张同时展开做超级组。
  useEffect(() => {
    const sessionId = activeSession?.id ?? null;
    if (!sessionId) {
      accordionSessionIdRef.current = null;
      prevAllCompletedRef.current = new Set();
      setExpandedExerciseIds([]);
      return;
    }
    const allCompleted = new Set<string>();
    for (const sessionExercise of sessionExercises) {
      if (
        isAllNormalSetsCompleted(
          sessionExercise,
          setsBySessionExercise[sessionExercise.id]
        )
      ) {
        allCompleted.add(sessionExercise.id);
      }
    }
    if (accordionSessionIdRef.current !== sessionId) {
      accordionSessionIdRef.current = sessionId;
      prevAllCompletedRef.current = allCompleted;
      const firstIncomplete = sessionExercises.find(
        (sessionExercise) => !allCompleted.has(sessionExercise.id)
      );
      setExpandedExerciseIds(firstIncomplete ? [firstIncomplete.id] : []);
      return;
    }
    const newlyCompleted = [...allCompleted].filter(
      (id) => !prevAllCompletedRef.current.has(id)
    );
    prevAllCompletedRef.current = allCompleted;
    if (newlyCompleted.length === 0) {
      return;
    }
    const visibleOrderedIds = sessionExercises
      .filter((item) => !skippedIdSet.has(item.id))
      .map((item) => item.id);
    const nextIncompleteId =
      visibleOrderedIds.find((id) => !allCompleted.has(id)) ?? null;
    setExpandedExerciseIds((previous) => {
      const next = new Set(previous);
      for (const id of newlyCompleted) {
        next.delete(id);
      }
      if (nextIncompleteId) {
        next.add(nextIncompleteId);
      }
      return [...next];
    });
  }, [activeSession?.id, sessionExercises, setsBySessionExercise, skippedIdSet]);

  // 进行中训练关联了训练计划时，聚焦页面检查原计划是否在开练 / 上次同步后被修改
  useFocusEffect(
    useCallback(() => {
      const sessionId = activeSession?.id;
      if (!initialized || !sessionId || activeSession?.planId == null) {
        setPlanSyncCheck(null);
        return;
      }
      let cancelled = false;
      void checkPlanUpdatedForActiveSession()
        .then((status) => {
          if (!cancelled) {
            setPlanSyncCheck(status);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setPlanSyncCheck(null);
          }
        });
      return () => {
        cancelled = true;
      };
    }, [
      activeSession?.id,
      activeSession?.planId,
      checkPlanUpdatedForActiveSession,
      initialized,
    ])
  );

  const handleToggleExercise = useCallback((sessionExerciseId: string) => {
    setExpandedExerciseIds((previous) =>
      previous.includes(sessionExerciseId)
        ? previous.filter((id) => id !== sessionExerciseId)
        : [...previous, sessionExerciseId]
    );
  }, []);

  const handleSkipExercise = useCallback((sessionExerciseId: string) => {
    setSkippedExerciseIds((previous) =>
      previous.includes(sessionExerciseId)
        ? previous
        : [...previous, sessionExerciseId]
    );
    setExpandedExerciseIds((previous) =>
      previous.filter((id) => id !== sessionExerciseId)
    );
  }, []);

  const handleRestoreExercise = useCallback((sessionExerciseId: string) => {
    setSkippedExerciseIds((previous) =>
      previous.filter((id) => id !== sessionExerciseId)
    );
  }, []);

  const handleCompleteSet = useCallback(
    (setId: string) => {
      const storeState = useWorkoutStore.getState();
      const targetSet = Object.values(storeState.setsBySessionExercise)
        .flat()
        .find((set) => set.id === setId);
      const wasUncompletedNormal =
        targetSet != null &&
        !targetSet.isCompleted &&
        targetSet.deletedAt == null &&
        targetSet.setType === 'normal';
      void completeSet(setId)
        .then((completed) => {
          if (!completed || !wasUncompletedNormal) {
            return;
          }
          const latest = useWorkoutStore.getState();
          const latestExercisesWithSets = latest.sessionExercises.map(
            (sessionExercise) => ({
              id: sessionExercise.id,
              sets: latest.setsBySessionExercise[sessionExercise.id] ?? [],
            })
          );
          const latestNextSet = findNextUncompletedSetForExercise(
            latestExercisesWithSets,
            latest.restSessionExerciseId,
            skippedExerciseIds
          );
          // 当前动作已无剩余未完成组时留在训练页挑选下一个动作，不自动弹出大屏
          if (
            latest.autoOpenRestModal &&
            latest.restEndTimestampMs != null &&
            latestNextSet != null
          ) {
            setRestModalVisible(true);
          }
        })
        .catch(() => undefined);
    },
    [completeSet, skippedExerciseIds]
  );

  const handleCreateSession = async () => {
    if (creatingSession || createAttemptedRef.current) {
      return;
    }
    createAttemptedRef.current = true;
    setCreatingSession(true);
    try {
      const session = await startBlankWorkout();
      router.replace(`/workout/${session.id}`);
    } catch {
      Alert.alert('无法开始训练', '本地数据库尚未就绪，请稍后重试。');
    } finally {
      createAttemptedRef.current = false;
      setCreatingSession(false);
    }
  };

  const handleAddExercise = async (exercise: Exercise) => {
    if (addingExerciseId) {
      return;
    }
    setAddingExerciseId(exercise.id);
    setPickerError(null);
    try {
      await addExerciseToSession(exercise.id);
      setPickerVisible(false);
    } catch {
      setPickerError('添加动作失败，请重试。');
    } finally {
      setAddingExerciseId(null);
    }
  };

  const performFinish = async () => {
    if (finishing) {
      return;
    }
    setFinishing(true);
    try {
      await finishWorkout();
      bypassAutoDiscardRef.current = true;
      disablePreventRemove();
      router.replace('/');
    } catch {
      Alert.alert('操作失败', '结束训练失败，请重试。');
    } finally {
      setFinishing(false);
    }
  };

  const performDiscard = async () => {
    if (discarding) {
      return;
    }
    setDiscarding(true);
    try {
      await discardActiveWorkout();
      bypassAutoDiscardRef.current = true;
      disablePreventRemove();
      router.replace('/');
    } catch {
      Alert.alert('操作失败', '放弃训练失败，请重试。');
    } finally {
      setDiscarding(false);
    }
  };

  const handleDiscard = () => {
    if (discarding || finishing) {
      return;
    }
    Alert.alert('放弃训练', '确定放弃本次训练？本次记录不会保存到历史日志。', [
      { text: '取消', style: 'cancel' },
      { text: '放弃', style: 'destructive', onPress: () => void performDiscard() },
    ]);
  };

  const handleFinish = () => {
    if (finishing) {
      return;
    }
    const allSets = Object.values(setsBySessionExercise)
      .flat()
      .filter((set) => !set.deletedAt);
    const completedCount = allSets.filter((set) => set.isCompleted).length;
    const uncompletedCount = allSets.filter((set) => !set.isCompleted).length;

    if (completedCount === 0) {
      Alert.alert('完成训练', '当前尚未完成任何一组，确定结束训练吗？', [
        { text: '继续训练', style: 'cancel' },
        { text: '放弃训练', style: 'destructive', onPress: () => void performDiscard() },
        { text: '仍要保存', onPress: () => void performFinish() },
      ]);
      return;
    }
    if (uncompletedCount > 0) {
      Alert.alert('完成训练', `还有 ${uncompletedCount} 组未完成，确定现在结束训练吗？`, [
        { text: '取消', style: 'cancel' },
        { text: '完成', onPress: () => void performFinish() },
      ]);
      return;
    }
    void performFinish();
  };

  const performDeleteHistory = async () => {
    if (!routeId || deletingHistory) {
      return;
    }
    setDeletingHistory(true);
    try {
      await deleteHistorySession(routeId);
      goBack();
    } catch {
      Alert.alert('操作失败', '删除训练日志失败，请稍后重试。');
    } finally {
      setDeletingHistory(false);
    }
  };

  const handleDeleteHistory = () => {
    if (deletingHistory) {
      return;
    }
    Alert.alert(
      '删除训练日志',
      '删除后这份训练日志及其训练组将从历史、训练日历与动作曲线中移除，且无法恢复。确定删除？',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => void performDeleteHistory(),
        },
      ]
    );
  };

  const performSwitchWeekType = async (weekTypeId: string) => {
    if (switchingWeekType) {
      return;
    }
    setSwitchingWeekType(weekTypeId);
    try {
      await switchActiveSessionWeekType(weekTypeId);
    } catch {
      Alert.alert('切换失败', '切换训练周类型失败，请重试。');
    } finally {
      setSwitchingWeekType(null);
    }
  };

  const handleSwitchWeekType = (weekTypeId: string, label: string) => {
    if (switchingWeekType || !activeSession) {
      return;
    }
    if (activeSession.weekTypeId === weekTypeId) {
      return;
    }
    if (completedSetCount === 0) {
      void performSwitchWeekType(weekTypeId);
      return;
    }
    Alert.alert(
      '切换训练周类型',
      `已完成的组会保留，未完成组将按「${label}」重新生成目标与历史重量，确定切换？`,
      [
        { text: '取消', style: 'cancel' },
        { text: '切换', onPress: () => void performSwitchWeekType(weekTypeId) },
      ]
    );
  };

  const planSyncBannerKey =
    planSyncCheck?.needsSync === true
      ? `${planSyncCheck.sessionId}:${planSyncCheck.planUpdatedAt}`
      : null;
  const showPlanSyncBanner =
    planSyncBannerKey != null && planSyncDismissedKey !== planSyncBannerKey;

  const handleSyncPlan = async () => {
    if (syncingPlan) {
      return;
    }
    setSyncingPlan(true);
    try {
      const result = await syncActiveSessionFromPlan();
      if (!result) {
        return;
      }
      setPlanSyncCheck((previous) =>
        previous
          ? {
              ...previous,
              needsSync: false,
              planUpdatedAt: result.planUpdatedAt,
            }
          : null
      );
      setPlanSyncDismissedKey(null);
      const latest = useWorkoutStore.getState();
      setExpandedExerciseIds((previous) => {
        if (previous.length > 0) {
          return previous;
        }
        const firstIncomplete = latest.sessionExercises.find(
          (sessionExercise) =>
            !isAllNormalSetsCompleted(
              sessionExercise,
              latest.setsBySessionExercise[sessionExercise.id]
            )
        );
        return firstIncomplete ? [firstIncomplete.id] : previous;
      });
    } catch {
      Alert.alert('同步失败', '无法把训练计划同步到本次训练，请稍后重试。');
    } finally {
      setSyncingPlan(false);
    }
  };

  if (!initialized) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在恢复训练日志…</Text>
        </View>
      </Screen>
    );
  }

  if (historyMode) {
    if (historyLoading || historyLoadedId !== routeId) {
      return (
        <Screen>
          <TopBar title="训练日志" subtitle="只读复盘" onBack={goBack} />
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.loadingLabel}>正在读取训练日志…</Text>
          </View>
        </Screen>
      );
    }

    if (historyError) {
      return (
        <Screen>
          <TopBar title="训练日志" subtitle="只读复盘" onBack={goBack} />
          <EmptyState
            title="读取失败"
            body={historyError}
            action={
              <PrimaryButton
                label="重试"
                onPress={() => setHistoryRefreshTick((tick) => tick + 1)}
              />
            }
          />
        </Screen>
      );
    }

    if (!history) {
      return (
        <Screen>
          <TopBar title="训练日志" subtitle="只读复盘" onBack={goBack} />
          <EmptyState
            title="没有找到这份训练日志"
            body="它可能已被删除，或链接已经失效。"
            action={<PrimaryButton label="返回" onPress={goBack} />}
          />
        </Screen>
      );
    }

    const session = history.session;
    return (
      <Screen>
        <TopBar
          title={session.title?.trim() || '训练日志'}
          subtitle={`${formatSessionDate(session.localDate)} · ${
            session.status === 'done' ? '已完成' : '历史训练日志'
          }`}
          onBack={goBack}
        />
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.historyHeaderCard}>
            <View style={styles.historyTags}>
              <Tag label="只读复盘" tone="accent" />
              {session.status === 'done' ? (
                <Tag label="已完成" tone="done" />
              ) : null}
              {historyWeekTypeName ? (
                <Tag label={historyWeekTypeName} tone="accent" />
              ) : null}
              {session.planId ? <Tag label="训练计划" /> : null}
            </View>
            {session.note?.trim() ? (
              <Text style={styles.historyNote}>{session.note.trim()}</Text>
            ) : null}
          </View>

          <View style={styles.historySummaryCard}>
            <StatBlock
              label="总容量"
              value={formatKg(historyStats?.totalVolumeKg ?? 0)}
              unit="kg"
            />
            <View style={styles.statDivider} />
            <StatBlock
              label="完成正式组"
              value={String(historyStats?.normalSetCount ?? 0)}
              unit="组"
            />
            <View style={styles.statDivider} />
            <StatBlock
              label="时长"
              value={formatSessionDuration(session.startedAt, session.endedAt)}
            />
          </View>
          <Text style={styles.historyWarmupMeta}>
            {`热身组 ${historyStats?.warmupSetCount ?? 0} 组 · 不计入正式组与总容量`}
          </Text>

          <View style={styles.historyGroupList}>
            {historyGroups.length === 0 ? (
              <EmptyState
                title="这份训练日志还没有训练组"
                body="当时可能只开了训练日志，没有记录任何训练组。"
              />
            ) : (
              historyGroups.map((group) => {
                const exercise = group.exercise;
                const normalCount = group.sets.filter(
                  (set) => set.setType === 'normal'
                ).length;
                const warmupCount = group.sets.length - normalCount;
                let normalNumber = 0;
                return (
                  <View key={group.exerciseId} style={styles.historyGroupCard}>
                    <View style={styles.historyGroupHeader}>
                      <View style={styles.historyGroupText}>
                        <Text style={styles.historyExerciseName}>
                          {exercise?.name ?? '动作信息缺失'}
                        </Text>
                        <Text style={styles.historyExerciseMeta}>
                          {exercise
                            ? `${exercise.muscleGroup} · ${trackingTypeLabel(
                                exercise.trackingType
                              )}`
                            : '历史动作已不可用'}
                        </Text>
                      </View>
                      <View style={styles.historyGroupTags}>
                        {exercise?.isUnilateral ? (
                          <Tag label="单侧动作" tone="accent" />
                        ) : null}
                        <Tag label={`正式组 ${normalCount} 组`} />
                        {warmupCount > 0 ? (
                          <Tag label={`热身组 ${warmupCount} 组`} tone="warmup" />
                        ) : null}
                      </View>
                    </View>

                    <View style={styles.historySetList}>
                      {group.sets.map((set) => {
                        const isWarmup = set.setType === 'warmup';
                        if (!isWarmup) {
                          normalNumber += 1;
                        }
                        return (
                          <View
                            key={set.id}
                            style={[
                              styles.historySetRow,
                              isWarmup && styles.historySetRowWarmup,
                            ]}
                          >
                            <View
                              style={[
                                styles.historySetBadge,
                                isWarmup && styles.historySetBadgeWarmup,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.historySetBadgeLabel,
                                  isWarmup && styles.historySetBadgeLabelWarmup,
                                ]}
                              >
                                {isWarmup ? 'W' : normalNumber}
                              </Text>
                            </View>
                            <View style={styles.historySetText}>
                              <Text
                                style={[
                                  styles.historySetValue,
                                  isWarmup && styles.historySetValueWarmup,
                                ]}
                              >
                                {formatHistorySetValue(set, exercise)}
                              </Text>
                              <Text style={styles.historySetMeta}>
                                {isWarmup
                                  ? '热身组 · 不计入统计'
                                  : `正式组${
                                      exercise?.isUnilateral ? ' · 单侧' : ''
                                    }`}
                              </Text>
                            </View>
                            <Tag
                              label={set.isCompleted ? '已完成' : '未完成'}
                              tone={set.isCompleted ? 'done' : 'neutral'}
                            />
                          </View>
                        );
                      })}
                    </View>
                  </View>
                );
              })
            )}
          </View>

          <Pressable
            onPress={handleDeleteHistory}
            disabled={deletingHistory}
            accessibilityRole="button"
            accessibilityLabel="删除训练日志"
            accessibilityState={{ disabled: deletingHistory, busy: deletingHistory }}
            style={({ pressed }) => [
              styles.deleteHistoryButton,
              pressed && !deletingHistory && styles.pressed,
              deletingHistory && styles.disabled,
            ]}
          >
            <Text style={styles.deleteHistoryLabel}>
              {deletingHistory ? '删除中…' : '删除训练日志'}
            </Text>
          </Pressable>
        </ScrollView>
      </Screen>
    );
  }

  if (!activeSession) {
    return (
      <Screen>
        <TopBar
          title="训练"
          subtitle="没有进行中的训练日志"
          onBack={goBack}
        />
        <EmptyState
          title="还没有开始今天的训练"
          body="空白开练后会立即写入本地数据库，断网也能完整记录。"
          action={
            <PrimaryButton
              label="开始空白训练"
              loading={creatingSession}
              onPress={() => void handleCreateSession()}
            />
          }
        />
      </Screen>
    );
  }

  // 顶部副标题：日期 · 状态，关联非 plain 训练周类型或设置了训练阶段时追加名称
  const subtitleParts: string[] = [
    formatSessionDate(activeSession.localDate),
    '进行中',
  ];
  if (activeSession.weekTypeId && activeSession.weekTypeId !== WEEK_TYPE_IDS.plain) {
    const weekType = weekTypes.find((item) => item.id === activeSession.weekTypeId);
    if (weekType) {
      subtitleParts.push(weekType.name);
    }
  }
  if (activePhase) {
    subtitleParts.push(activePhase.name);
  }
  const sessionSubtitle = subtitleParts.join(' · ');

  return (
    <Screen>
      <TopBar
        title={activeSession.title?.trim() || '训练日志'}
        subtitle={sessionSubtitle}
        onBack={handleActiveBack}
        right={
          <View style={styles.topActions}>
            <Pressable
              onPress={handleDiscard}
              disabled={discarding || finishing}
              accessibilityRole="button"
              accessibilityLabel="放弃训练"
              accessibilityState={{ disabled: discarding || finishing, busy: discarding }}
              style={({ pressed }) => [
                styles.discardButton,
                pressed && !discarding && !finishing && styles.pressed,
                (discarding || finishing) && styles.disabled,
              ]}
            >
              <Text style={styles.discardLabel}>
                {discarding ? '放弃中…' : '放弃'}
              </Text>
            </Pressable>
            <Pressable
              onPress={handleFinish}
              disabled={finishing || discarding}
              accessibilityRole="button"
              accessibilityLabel="完成训练"
              accessibilityState={{ disabled: finishing || discarding, busy: finishing }}
              style={({ pressed }) => [
                styles.finishButton,
                pressed && !finishing && !discarding && styles.pressed,
                (finishing || discarding) && styles.disabled,
              ]}
            >
              <Text style={styles.finishLabel}>
                {finishing ? '结束中…' : '完成训练'}
              </Text>
            </Pressable>
          </View>
        }
      />

      {showPlanSyncBanner ? (
        <View style={styles.planSyncBanner}>
          <Text
            style={styles.planSyncText}
            numberOfLines={2}
            maxFontSizeMultiplier={1.2}
          >
            训练计划已修改 ·
          </Text>
          <Pressable
            onPress={() => void handleSyncPlan()}
            disabled={syncingPlan}
            accessibilityRole="button"
            accessibilityLabel="同步到本次训练"
            accessibilityState={{ disabled: syncingPlan, busy: syncingPlan }}
            style={({ pressed }) => [
              styles.planSyncAction,
              pressed && !syncingPlan && styles.pressed,
              syncingPlan && styles.disabled,
            ]}
          >
            <Text
              style={styles.planSyncActionLabel}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {syncingPlan ? '同步中…' : '同步到本次训练'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setPlanSyncDismissedKey(planSyncBannerKey)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="关闭训练计划修改提示"
            style={({ pressed }) => [
              styles.planSyncCloseButton,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.planSyncCloseGlyph} maxFontSizeMultiplier={1.2}>
              ×
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.statsRow}>
        <StatBlock label="正式组" value={`${stats.normalSetCount}`} unit="组" />
        <View style={styles.statDivider} />
        <StatBlock
          label="总容量"
          value={formatKg(stats.totalVolumeKg)}
          unit="kg"
        />
      </View>

      {cycleSettings.cycleModeEnabled ? (
        <View style={styles.weekSwitchRow}>
          {weekSwitchOptions.map((option) => {
            const selected = activeSession.weekTypeId === option.id;
            const busy = switchingWeekType === option.id;
            const disabled =
              switchingWeekType != null || finishing || discarding;
            return (
              <Pressable
                key={option.id}
                onPress={() => handleSwitchWeekType(option.id, option.label)}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={`切换为${option.label}`}
                accessibilityState={{ selected, disabled }}
                style={({ pressed }) => [
                  styles.weekSwitchButton,
                  selected && styles.weekSwitchButtonActive,
                  pressed && !disabled && styles.pressed,
                  disabled && styles.disabled,
                ]}
              >
                <Text
                  style={[
                    styles.weekSwitchLabel,
                    selected && styles.weekSwitchLabelActive,
                  ]}
                >
                  {busy ? '切换中…' : option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          keyboardHeight > 0 && {
            paddingBottom:
              spacing.xl + keyboardHeight + insets.bottom + 180,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        scrollEventThrottle={16}
        onScroll={handleScroll}
      >
        {sessionExercises.length === 0 ? (
          <EmptyState
            title="今天的训练还是空的"
            body="点下方「+ 添加动作」，选一个动作开始记第一组。"
          />
        ) : (
          <>
            {visibleSessionExercises.map((sessionExercise) => {
              const exercise = exerciseById.get(sessionExercise.exerciseId);
              if (!exercise) {
                return null;
              }
              return (
                <ExerciseCard
                  key={sessionExercise.id}
                  sessionExercise={sessionExercise}
                  exercise={exercise}
                  sets={setsBySessionExercise[sessionExercise.id]}
                  addingSet={addingSetId === sessionExercise.id}
                  onAddSet={() => {
                    setAddingSetId(sessionExercise.id);
                    void addSet(sessionExercise.id, exercise.id)
                      .catch(() => undefined)
                      .finally(() => setAddingSetId(null));
                  }}
                  onPatchSet={async (setId, patch) => {
                    await updateSetFields(setId, patch).catch(() => undefined);
                  }}
                  onToggleWarmup={(setId) => {
                    void toggleSetWarmup(setId).catch(() => undefined);
                  }}
                  onCompleteSet={handleCompleteSet}
                  onUncompleteSet={(setId) => {
                    void updateSetFields(setId, { isCompleted: false }).catch(
                      () => undefined
                    );
                  }}
                  onDeleteSet={(setId) => {
                    void deleteSet(setId).catch(() => undefined);
                  }}
                  onFieldFocus={handleFieldFocus}
                  inheritanceContext={inheritanceBySessionExercise[sessionExercise.id]}
                  activePhaseKind={activePhase?.kind ?? null}
                  onUpdateTargets={(patch) => {
                    void (async () => {
                      try {
                        if (patch.restSeconds !== undefined) {
                          await updateTodayExerciseRestSeconds(
                            sessionExercise.id,
                            patch.restSeconds
                          );
                        }
                        if (
                          patch.targetSets !== undefined ||
                          patch.targetReps !== undefined
                        ) {
                          await updateTodayExerciseTargets(sessionExercise.id, {
                            targetSets: patch.targetSets,
                            targetReps: patch.targetReps,
                          });
                        }
                      } catch {
                        // 当次目标更新失败保持静默，不阻塞记组
                      }
                    })();
                  }}
                  onSkip={() => handleSkipExercise(sessionExercise.id)}
                  collapsed={!expandedIdSet.has(sessionExercise.id)}
                  onToggleCollapsed={() =>
                    handleToggleExercise(sessionExercise.id)
                  }
                />
              );
            })}

            {skippedSessionExercises.length > 0 ? (
              <View style={styles.skippedSection}>
                <Text
                  style={styles.skippedTitle}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                >
                  已略过动作（{skippedSessionExercises.length}）
                </Text>
                {skippedSessionExercises.map((sessionExercise) => {
                  const exercise = exerciseById.get(sessionExercise.exerciseId);
                  return (
                    <View key={sessionExercise.id} style={styles.skippedRow}>
                      <View style={styles.skippedRowText}>
                        <Text
                          style={styles.skippedName}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.2}
                        >
                          {exercise?.name ?? '动作'}
                        </Text>
                        <Text
                          style={styles.skippedMeta}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.2}
                        >
                          本次不做 · 不影响原训练计划
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => handleRestoreExercise(sessionExercise.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`恢复${exercise?.name ?? '动作'}`}
                        style={({ pressed }) => [
                          styles.skippedRestoreButton,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={styles.skippedRestoreLabel}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.2}
                        >
                          恢复
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      <View
        style={[
          styles.bottomBar,
          { paddingBottom: Math.max(insets.bottom, spacing.md) },
        ]}
      >
        {restActive ? (
          <View style={styles.restBar}>
            <Pressable
              onPress={() => setRestModalVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="组间休息剩余时间，点击打开大屏倒计时"
              style={({ pressed }) => [styles.restText, pressed && styles.restActionPressed]}
            >
              <Text
                style={styles.restLabel}
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                组间休息
              </Text>
              <Text
                style={[styles.restClock, { fontSize: rf(24) }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.65}
                maxFontSizeMultiplier={1.2}
              >
                {formatClock(remainingRestSeconds)}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void adjustRest(-30)}
              accessibilityRole="button"
              accessibilityLabel="减少 30 秒休息"
              style={({ pressed }) => [
                styles.restAction,
                pressed && styles.restActionPressed,
              ]}
            >
              <Text
                style={styles.restActionLabel}
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.2}
              >
                -30s
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void extendRest()}
              accessibilityRole="button"
              accessibilityLabel="延长休息 30 秒"
              style={({ pressed }) => [
                styles.restAction,
                pressed && styles.restActionPressed,
              ]}
            >
              <Text
                style={styles.restActionLabel}
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.2}
              >
                +30s
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void skipRest()}
              accessibilityRole="button"
              accessibilityLabel="结束休息"
              style={({ pressed }) => [
                styles.restAction,
                styles.restActionMuted,
                pressed && styles.restActionPressed,
              ]}
            >
              <Text
                style={[styles.restActionLabel, styles.restActionLabelMuted]}
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.2}
              >
                结束
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setRestModalVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="打开大屏倒计时"
              style={({ pressed }) => [
                styles.restAction,
                styles.restScreenButton,
                pressed && styles.restActionPressed,
              ]}
            >
              <Text
                style={[styles.restActionLabel, styles.restScreenLabel]}
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.2}
              >
                大屏
              </Text>
            </Pressable>
          </View>
        ) : null}

        <PrimaryButton
          label="+ 添加动作"
          onPress={() => setPickerVisible(true)}
          accessibilityLabel="添加动作"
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
                  onPress={() => void handleAddExercise(exercise)}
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
      </SheetModal>

      <RestTimerModal
        visible={restModalVisible}
        onClose={() => setRestModalVisible(false)}
        skippedSessionExerciseIds={skippedExerciseIds}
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
  historyHeaderCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  historyTags: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  historyNote: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textMuted,
  },
  historySummaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  historyWarmupMeta: {
    marginTop: -spacing.sm,
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
  },
  historyGroupList: {
    gap: spacing.md,
  },
  historyGroupCard: {
    padding: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  historyGroupHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  historyGroupText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  historyExerciseName: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  historyExerciseMeta: {
    fontSize: 13,
    color: colors.textMuted,
  },
  historyGroupTags: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing.xs,
  },
  historySetList: {
    gap: spacing.xs,
  },
  historySetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.background,
  },
  historySetRowWarmup: {
    backgroundColor: colors.surfaceMuted,
  },
  historySetBadge: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historySetBadgeWarmup: {
    backgroundColor: colors.warmup,
  },
  historySetBadgeLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  historySetBadgeLabelWarmup: {
    color: colors.surface,
  },
  historySetText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  historySetValue: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  historySetValueWarmup: {
    color: colors.textMuted,
  },
  historySetMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textFaint,
  },
  deleteHistoryButton: {
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.lg,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteHistoryLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.danger,
  },
  finishButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 88,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  finishLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.surface,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  discardButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  discardLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.danger,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  planSyncBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.warmupSoft,
    borderWidth: 1,
    borderColor: colors.warmupBorder,
  },
  planSyncText: {
    flexShrink: 0,
    fontSize: 13,
    fontWeight: '700',
    color: colors.warmup,
  },
  planSyncAction: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planSyncActionLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.surface,
  },
  planSyncCloseButton: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  planSyncCloseGlyph: {
    fontSize: 20,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.warmup,
  },
  weekSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
  },
  weekSwitchButton: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekSwitchButtonActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  weekSwitchLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textMuted,
  },
  weekSwitchLabelActive: {
    color: colors.accent,
  },
  statDivider: {
    width: 1,
    alignSelf: 'stretch',
    marginHorizontal: spacing.lg,
    backgroundColor: colors.border,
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
  bottomBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.background,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  restBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.rest,
  },
  restText: {
    flex: 1,
    minWidth: 0,
    paddingLeft: spacing.xs,
    minHeight: MIN_TOUCH_SIZE,
    justifyContent: 'center',
  },
  restLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: colors.restMuted,
  },
  restClock: {
    marginTop: 1,
    fontSize: 24,
    fontWeight: '800',
    color: colors.surface,
    fontVariant: ['tabular-nums'],
  },
  restAction: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 0,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  restScreenButton: {
    backgroundColor: colors.accentSoft,
  },
  restScreenLabel: {
    color: colors.accent,
  },
  restActionMuted: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.restMuted,
  },
  restActionPressed: {
    opacity: 0.65,
  },
  restActionLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  restActionLabelMuted: {
    color: colors.surface,
    fontWeight: '600',
  },
  skippedSection: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  skippedTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textMuted,
  },
  skippedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  skippedRowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  skippedName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textMuted,
  },
  skippedMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textFaint,
  },
  skippedRestoreButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  skippedRestoreLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.accent,
  },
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
