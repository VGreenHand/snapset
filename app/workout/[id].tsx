import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  calculateSessionStats,
  type SessionStatsItem,
} from '../../src/domain/workout';
import { WEEK_TYPE_IDS } from '../../src/db/schema';
import { useWorkoutStore } from '../../src/store/workoutStore';
import type { Exercise } from '../../src/types/domain';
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
  trackingTypeLabel,
  type MuscleFilter,
} from '../../src/ui/format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../../src/ui/theme';

/**
 * 当前训练日志：顶部实时统计 + 动作卡片 + 固定「添加动作」入口，
 * 倒计时进行中时在底部浮出 mm:ss / +30s / 跳过。
 */
export default function WorkoutScreen() {
  const params = useLocalSearchParams();
  const rawId = params.id;
  const routeId = typeof rawId === 'string' ? rawId : rawId?.[0];
  const router = useRouter();
  const insets = useSafeAreaInsets();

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
  const discardWorkout = useWorkoutStore((state) => state.discardWorkout);
  const extendRest = useWorkoutStore((state) => state.extendRest);
  const adjustRest = useWorkoutStore((state) => state.adjustRest);
  const skipRest = useWorkoutStore((state) => state.skipRest);
  const tickRestTimer = useWorkoutStore((state) => state.tickRestTimer);
  const updateTodayExerciseTargets = useWorkoutStore(
    (state) => state.updateTodayExerciseTargets
  );
  const switchActiveSessionWeekType = useWorkoutStore(
    (state) => state.switchActiveSessionWeekType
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
  const createAttemptedRef = useRef(false);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // 恢复场景：路由参数与库里的进行中日志不一致时，对齐到真正的进行中日志
  useEffect(() => {
    if (!initialized || !activeSession || !routeId) {
      return;
    }
    if (activeSession.id !== routeId) {
      router.replace(`/workout/${activeSession.id}`);
    }
  }, [initialized, activeSession, routeId, router]);

  // 打开弹层时重置筛选，避免上次的条件残留
  useEffect(() => {
    if (pickerVisible) {
      setQuery('');
      setMuscleFilter('全部');
      setPickerError(null);
    }
  }, [pickerVisible]);

  const restActive = remainingRestSeconds > 0;

  // 倒计时结束 / 跳过 / 结束后关闭大屏弹窗，避免停留在 00:00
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
      tickRestTimer();
    }, [tickRestTimer])
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        tickRestTimer();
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
      await discardWorkout();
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

  if (!activeSession) {
    return (
      <Screen>
        <TopBar
          title="训练"
          subtitle="没有进行中的训练日志"
          onBack={() => router.replace('/')}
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
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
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
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {sessionExercises.length === 0 ? (
          <EmptyState
            title="今天的训练还是空的"
            body="点下方「+ 添加动作」，选一个动作开始记第一组。"
          />
        ) : (
          sessionExercises.map((sessionExercise) => {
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
                onCompleteSet={(setId) => {
                  void completeSet(setId).catch(() => undefined);
                }}
                onDeleteSet={(setId) => {
                  void deleteSet(setId).catch(() => undefined);
                }}
                inheritanceContext={inheritanceBySessionExercise[sessionExercise.id]}
                activePhaseKind={activePhase?.kind ?? null}
                onUpdateTargets={(patch) => {
                  void updateTodayExerciseTargets(sessionExercise.id, patch).catch(
                    () => undefined
                  );
                }}
              />
            );
          })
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
              <Text style={styles.restLabel}>组间休息</Text>
              <Text style={styles.restClock}>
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
              <Text style={styles.restActionLabel}>-30s</Text>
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
              <Text style={styles.restActionLabel}>+30s</Text>
            </Pressable>
            <Pressable
              onPress={() => void skipRest()}
              accessibilityRole="button"
              accessibilityLabel="跳过休息"
              style={({ pressed }) => [
                styles.restAction,
                styles.restActionMuted,
                pressed && styles.restActionPressed,
              ]}
            >
              <Text style={[styles.restActionLabel, styles.restActionLabelMuted]}>
                跳过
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
              <Text style={[styles.restActionLabel, styles.restScreenLabel]}>大屏</Text>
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
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 48,
    paddingHorizontal: spacing.sm,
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
