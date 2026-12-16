import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';

import { WEEK_TYPE_IDS } from '../src/db/schema';
import { useWorkoutStore } from '../src/store/workoutStore';
import type { Exercise, Plan, WeekType } from '../src/types/domain';
import { ExerciseFilterBar } from '../src/ui/ExerciseFilterBar';
import {
  EmptyState,
  PrimaryButton,
  Screen,
  SectionTitle,
  SheetModal,
  Tag,
  TopBar,
} from '../src/ui/components';
import {
  filterExercises,
  formatSessionDate,
  formatSessionDuration,
  trackingTypeLabel,
  type MuscleFilter,
} from '../src/ui/format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../src/ui/theme';

/** 训练阶段分类 → 默认名称（GLOSSARY.md:43-45）；无 kind 时回落到记录名称 */
const PHASE_LABELS: Record<string, string> = {
  bodybuilding: '增肌期',
  cutting: '减脂期',
};

/** 首页训练周类型直切分段：力量周 / 耐力周 / 减载周 */
const HOME_CYCLE_WEEK_TYPES: readonly { id: string; label: string }[] = [
  { id: WEEK_TYPE_IDS.strength, label: '力量周' },
  { id: WEEK_TYPE_IDS.endurance, label: '耐力周' },
  { id: WEEK_TYPE_IDS.deload, label: '减载周' },
];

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

/**
 * 首页：周期状态条、新周确认条、训练计划快捷开练、恢复进行中的训练日志与最近完成。
 * 所有数据来自本地 SQLite，启动不依赖网络。
 */
export default function IndexScreen() {
  const router = useRouter();

  const initialized = useWorkoutStore((state) => state.initialized);
  const dbOpenMs = useWorkoutStore((state) => state.dbOpenMs);
  const exercises = useWorkoutStore((state) => state.exercises);
  const activeSession = useWorkoutStore((state) => state.activeSession);
  const recentSessions = useWorkoutStore((state) => state.recentSessions);
  const plans = useWorkoutStore((state) => state.plans);
  const weekTypes = useWorkoutStore((state) => state.weekTypes);
  const cycleSettings = useWorkoutStore((state) => state.cycleSettings);
  const effectiveWeekTypeId = useWorkoutStore((state) => state.effectiveWeekTypeId);
  const suggestedWeekTypeId = useWorkoutStore((state) => state.suggestedWeekTypeId);
  const needsWeeklyConfirm = useWorkoutStore((state) => state.needsWeeklyConfirm);
  const activePhase = useWorkoutStore((state) => state.activePhase);
  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const refreshRecentSessions = useWorkoutStore(
    (state) => state.refreshRecentSessions
  );
  const startBlankWorkout = useWorkoutStore((state) => state.startBlankWorkout);
  const startSoloWorkout = useWorkoutStore((state) => state.startSoloWorkout);
  const startWorkoutFromPlan = useWorkoutStore((state) => state.startWorkoutFromPlan);
  const confirmCurrentWeekType = useWorkoutStore((state) => state.confirmCurrentWeekType);
  const setCurrentWeekType = useWorkoutStore((state) => state.setCurrentWeekType);

  const [starting, setStarting] = useState(false);
  const [startingPlanId, setStartingPlanId] = useState<string | null>(null);
  const [soloPickerVisible, setSoloPickerVisible] = useState(false);
  const [soloQuery, setSoloQuery] = useState('');
  const [soloMuscleFilter, setSoloMuscleFilter] = useState<MuscleFilter>('全部');
  const [startingSoloExerciseId, setStartingSoloExerciseId] = useState<string | null>(null);
  const [confirmingWeek, setConfirmingWeek] = useState(false);
  const [switchingWeekType, setSwitchingWeekType] = useState<string | null>(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // 从历史训练日志复盘（含删除）返回时刷新「最近完成」，首次聚焦由 bootstrap 负责
  const focusedOnceRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!focusedOnceRef.current) {
        focusedOnceRef.current = true;
        return;
      }
      void refreshRecentSessions();
    }, [refreshRecentSessions])
  );

  const filteredSoloExercises = useMemo(
    () => filterExercises(exercises, soloQuery, soloMuscleFilter),
    [exercises, soloMuscleFilter, soloQuery]
  );

  const handleStart = async () => {
    if (starting) {
      return;
    }
    if (activeSession) {
      router.push(`/workout/${activeSession.id}`);
      return;
    }

    setStarting(true);
    try {
      const session = await startBlankWorkout();
      router.push(`/workout/${session.id}`);
    } catch {
      Alert.alert('无法开始训练', '本地数据库尚未就绪，请稍后重试。');
    } finally {
      setStarting(false);
    }
  };

  const handleStartFromPlan = (plan: Plan) => {
    if (startingPlanId) {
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

  const handleOpenSoloPicker = () => {
    if (starting || startingSoloExerciseId) {
      return;
    }
    if (activeSession) {
      Alert.alert('已有进行中的训练', '请先继续或完成当前训练，再单独加练。', [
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
    if (starting || startingSoloExerciseId) {
      return;
    }
    setStartingSoloExerciseId(exercise.id);
    void (async () => {
      try {
        const session = await startSoloWorkout(exercise.id, exercise.name);
        setSoloPickerVisible(false);
        router.push(`/workout/${session.id}`);
      } catch {
        Alert.alert('无法开始训练', '单独加练开练失败，请稍后重试。');
      } finally {
        setStartingSoloExerciseId(null);
      }
    })();
  };

  const handleSoloBlank = () => {
    if (starting || startingSoloExerciseId) {
      return;
    }
    setSoloPickerVisible(false);
    void handleStart();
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

  const handleSwitchWeekType = async (weekTypeId: string) => {
    if (switchingWeekType) {
      return;
    }
    if (effectiveWeekTypeId === weekTypeId && !needsWeeklyConfirm) {
      return;
    }
    setSwitchingWeekType(weekTypeId);
    try {
      // setCurrentWeekType 同步写入 currentWeekTypeId 与 confirmedWeekKey：
      // 新周待确认状态下点选分段也一并完成本周确认
      await setCurrentWeekType(weekTypeId);
    } catch {
      Alert.alert('操作失败', '切换本周训练周类型失败，请稍后重试。');
    } finally {
      setSwitchingWeekType(null);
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
  const phaseLabel = activePhase
    ? resolvePhaseLabel(activePhase.name, activePhase.kind)
    : '';
  const showStatusBar = cycleModeEnabled || activePhase != null;
  const showWeeklyConfirm = cycleModeEnabled && needsWeeklyConfirm;

  return (
    <Screen>
      <TopBar
        title="训练"
        subtitle="本地优先 · 单手记组"
        right={
          <View style={styles.topActions}>
            <Pressable
              onPress={() => router.push('/plans')}
              accessibilityRole="button"
              accessibilityLabel="打开训练计划"
              style={({ pressed }) => [
                styles.libraryButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.libraryLabel}>训练计划</Text>
            </Pressable>
            <Pressable
              onPress={() => router.push('/exercises')}
              accessibilityRole="button"
              accessibilityLabel="打开动作库"
              style={({ pressed }) => [
                styles.libraryButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.libraryLabel}>动作库</Text>
            </Pressable>
          </View>
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {showStatusBar ? (
          <View style={styles.statusBar}>
            <Pressable
              onPress={() => router.push('/plans')}
              accessibilityRole="button"
              accessibilityLabel={`当前训练周类型：${effectiveWeekTypeName}${
                phaseLabel ? `，训练阶段：${phaseLabel}` : ''
              }，点击调整`}
              style={({ pressed }) => [styles.statusHeader, pressed && styles.pressed]}
            >
              <View style={styles.statusText}>
                <Text style={styles.statusTitle}>{effectiveWeekTypeName}</Text>
                {phaseLabel ? (
                  <Text style={styles.statusPhase}>{phaseLabel}</Text>
                ) : null}
              </View>
              <Text style={styles.statusAction}>调整 →</Text>
            </Pressable>
            {cycleModeEnabled ? (
              <View style={styles.weekSwitchRow}>
                {HOME_CYCLE_WEEK_TYPES.map((option) => {
                  const label =
                    weekTypes.find((item) => item.id === option.id)?.name ?? option.label;
                  const selected = effectiveWeekTypeId === option.id;
                  const busy = switchingWeekType === option.id;
                  const disabled = switchingWeekType != null;
                  return (
                    <Pressable
                      key={option.id}
                      onPress={() => void handleSwitchWeekType(option.id)}
                      disabled={disabled}
                      accessibilityRole="button"
                      accessibilityLabel={`切换本周为${label}`}
                      accessibilityState={{ selected, disabled, busy }}
                      style={({ pressed }) => [
                        styles.weekSwitchButton,
                        selected && styles.weekSwitchButtonSelected,
                        pressed && !disabled && styles.pressed,
                        disabled && !busy && styles.disabled,
                      ]}
                    >
                      {busy ? (
                        <ActivityIndicator
                          color={selected ? colors.surface : colors.text}
                        />
                      ) : (
                        <Text
                          style={[
                            styles.weekSwitchLabel,
                            selected && styles.weekSwitchLabelSelected,
                          ]}
                        >
                          {label}
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>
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

        {activeSession ? (
          <View style={styles.activeCard}>
            <View style={styles.activeHeader}>
              <Tag label="进行中" tone="accent" />
              <Text style={styles.activeDate}>
                {formatSessionDate(activeSession.localDate)}
              </Text>
            </View>
            <Text style={styles.activeTitle}>
              {activeSession.title?.trim() || '今天的训练'}
            </Text>
            <Text style={styles.activeHint}>
              已记录的训练组都在本地，随时可以接着记。
            </Text>
            <Pressable
              onPress={() => router.push(`/workout/${activeSession.id}`)}
              accessibilityRole="button"
              accessibilityLabel="继续当前训练"
              style={({ pressed }) => [
                styles.resumeButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.resumeLabel}>继续训练 →</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.entryRow}>
          <Pressable
            onPress={() => router.push('/plans')}
            accessibilityRole="button"
            accessibilityLabel="进入训练计划"
            style={({ pressed }) => [styles.entryCard, pressed && styles.pressed]}
          >
            <Text style={styles.entryTitle}>训练计划</Text>
            <Text style={styles.entryHint}>
              {cycleModeEnabled ? `当前 ${effectiveWeekTypeName}` : '按计划快捷开练'}
            </Text>
            <Text style={styles.entryAction}>管理 / 开练 →</Text>
          </Pressable>
          <Pressable
            onPress={handleOpenSoloPicker}
            disabled={starting || startingSoloExerciseId != null}
            accessibilityRole="button"
            accessibilityLabel="单独加练"
            accessibilityState={{
              disabled: starting || startingSoloExerciseId != null,
            }}
            style={({ pressed }) => [
              styles.entryCard,
              styles.entryCardSolo,
              pressed && !starting && startingSoloExerciseId == null && styles.pressed,
              (starting || startingSoloExerciseId != null) && styles.disabled,
            ]}
          >
            <Text style={styles.entryTitle}>单独加练</Text>
            <Text style={styles.entryHint}>选动作 1 步开练</Text>
            <Text style={[styles.entryAction, styles.entryActionAccent]}>
              {startingSoloExerciseId ? '开练中…' : '选择动作 →'}
            </Text>
          </Pressable>
        </View>
        <View style={styles.entryRow}>
          <Pressable
            onPress={() => router.push('/stats')}
            accessibilityRole="button"
            accessibilityLabel="进入统计"
            style={({ pressed }) => [styles.entryCard, pressed && styles.pressed]}
          >
            <Text style={styles.entryTitle}>统计</Text>
            <Text style={styles.entryHint}>训练日历 · 动作历史曲线与 PR</Text>
            <Text style={styles.entryAction}>查看 →</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push('/settings/data')}
            accessibilityRole="button"
            accessibilityLabel="进入数据与备份"
            style={({ pressed }) => [styles.entryCard, pressed && styles.pressed]}
          >
            <Text style={styles.entryTitle}>数据备份</Text>
            <Text style={styles.entryHint}>导出 / 导入 JSON 全量备份</Text>
            <Text style={styles.entryAction}>管理 →</Text>
          </Pressable>
        </View>

        <View style={styles.section}>
          <SectionTitle
            right={
              plans.length > 0 ? (
                <Pressable
                  onPress={() => router.push('/plans')}
                  accessibilityRole="button"
                  accessibilityLabel="管理训练计划"
                  style={({ pressed }) => [styles.manageButton, pressed && styles.pressed]}
                >
                  <Text style={styles.manageLabel}>管理</Text>
                </Pressable>
              ) : null
            }
          >
            训练计划
          </SectionTitle>
          {plans.length === 0 ? (
            <Pressable
              onPress={() => router.push('/plans')}
              accessibilityRole="button"
              accessibilityLabel="创建训练计划"
              style={({ pressed }) => [styles.createPlanRow, pressed && styles.pressed]}
            >
              <Text style={styles.createPlanLabel}>创建训练计划 →</Text>
            </Pressable>
          ) : (
            <View style={styles.planList}>
              {plans.map((plan) => {
                const startingPlan = startingPlanId === plan.id;
                const busy = startingPlan || startingPlanId != null;
                const note = plan.note?.trim();
                return (
                  <Pressable
                    key={plan.id}
                    onPress={() => router.push(`/plans/${plan.id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`进入训练计划：${plan.name}`}
                    style={({ pressed }) => [styles.planCard, pressed && styles.pressed]}
                  >
                    <View style={styles.planText}>
                      <Text style={styles.planName} numberOfLines={1}>
                        {plan.name}
                      </Text>
                      {note ? (
                        <Text style={styles.planNote} numberOfLines={1}>
                          {note}
                        </Text>
                      ) : null}
                    </View>
                    <Pressable
                      onPress={() => handleStartFromPlan(plan)}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={`按${plan.name}开练`}
                      accessibilityState={{ disabled: busy, busy: startingPlan }}
                      style={({ pressed }) => [
                        styles.startPlanButton,
                        pressed && !busy && styles.pressed,
                        busy && styles.disabled,
                      ]}
                    >
                      {startingPlan ? (
                        <ActivityIndicator color={colors.surface} />
                      ) : (
                        <Text style={styles.startPlanLabel}>开练</Text>
                      )}
                    </Pressable>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        <PrimaryButton
          label={activeSession ? '继续训练' : '开始空白训练'}
          loading={starting}
          onPress={() => void handleStart()}
          accessibilityLabel={activeSession ? '继续训练' : '开始空白训练'}
        />

        <View style={styles.section}>
          <SectionTitle>最近完成</SectionTitle>
          {recentSessions.length === 0 ? (
            <EmptyState
              title="还没有已完成的训练"
              body="完成第一次训练后，记录会出现在这里。"
            />
          ) : (
            <View style={styles.sessionList}>
              {recentSessions.map((session) => (
                <Pressable
                  key={session.id}
                  onPress={() => router.push(`/workout/${session.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`复盘训练日志：${
                    session.title?.trim() || '训练日志'
                  }`}
                  style={({ pressed }) => [styles.sessionCard, pressed && styles.pressed]}
                >
                  <View style={styles.sessionHeader}>
                    <Text style={styles.sessionDate}>
                      {formatSessionDate(session.localDate)}
                    </Text>
                    <Tag label="已完成" tone="done" />
                  </View>
                  <Text style={styles.sessionTitle} numberOfLines={1}>
                    {session.title?.trim() || '训练日志'}
                  </Text>
                  <View style={styles.sessionFooter}>
                    <Text style={styles.sessionMeta}>
                      {formatSessionDuration(session.startedAt, session.endedAt)}
                    </Text>
                    <Text style={styles.sessionAction}>复盘 →</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          )}
        </View>

        <Text style={styles.footerNote}>
          断网、未登录也能完整记组；数据只保存在本机{dbOpenMs != null ? `（本地库 ${dbOpenMs}ms）` : ''}。
        </Text>
      </ScrollView>

      <SheetModal
        visible={soloPickerVisible}
        title="选择单独加练动作"
        onClose={() => {
          if (startingSoloExerciseId == null) {
            setSoloPickerVisible(false);
          }
        }}
      >
        <Pressable
          onPress={handleSoloBlank}
          disabled={starting || startingSoloExerciseId != null}
          accessibilityRole="button"
          accessibilityLabel="直接空白开练"
          style={({ pressed }) => [
            styles.soloBlankRow,
            pressed && styles.pressed,
            (starting || startingSoloExerciseId != null) && styles.disabled,
          ]}
        >
          <View style={styles.soloBlankText}>
            <Text style={styles.soloBlankTitle}>直接空白开练</Text>
            <Text style={styles.soloBlankHint}>不关联训练计划，进训练页后再添加动作</Text>
          </View>
          <Text style={styles.soloBlankGlyph}>→</Text>
        </Pressable>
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
              const disabled = starting || startingSoloExerciseId != null;
              return (
                <Pressable
                  key={exercise.id}
                  onPress={() => handleSelectSoloExercise(exercise)}
                  disabled={disabled}
                  accessibilityRole="button"
                  accessibilityLabel={`单独加练${exercise.name}`}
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
    fontSize: 14,
    color: colors.textMuted,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  libraryButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 64,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  libraryLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  statusBar: {
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  statusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_SIZE,
  },
  statusText: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minWidth: 0,
  },
  statusTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  statusPhase: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.accent,
  },
  statusAction: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  weekSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  weekSwitchButton: {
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
  weekSwitchButtonSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  weekSwitchLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textMuted,
  },
  weekSwitchLabelSelected: {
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
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.text,
  },
  weeklyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  weeklyConfirmButton: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weeklyConfirmLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.surface,
  },
  weeklySwitchButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 72,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weeklySwitchLabel: {
    fontSize: 14,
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
  activeCard: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  activeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  activeDate: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  activeTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.text,
  },
  activeHint: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.textMuted,
  },
  resumeButton: {
    minHeight: MIN_TOUCH_SIZE,
    marginTop: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resumeLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
  },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.md,
  },
  entryCard: {
    flex: 1,
    minWidth: 0,
    minHeight: 104,
    padding: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  entryCardSolo: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  entryTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
  },
  entryHint: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.textMuted,
  },
  entryAction: {
    marginTop: 'auto',
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  entryActionAccent: {
    color: colors.accent,
  },
  section: {
    gap: spacing.md,
  },
  manageButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manageLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  createPlanRow: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createPlanLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.accent,
  },
  planList: {
    gap: spacing.sm,
  },
  planCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  planText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  planName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  planNote: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textMuted,
  },
  startPlanButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 64,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startPlanLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.surface,
  },
  soloBlankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 60,
    marginBottom: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
  },
  soloBlankText: {
    flex: 1,
    minWidth: 0,
  },
  soloBlankTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  soloBlankHint: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textMuted,
  },
  soloBlankGlyph: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.accent,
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
    minHeight: 60,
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
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  soloPickerMeta: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textMuted,
  },
  soloPickerGlyph: {
    width: MIN_TOUCH_SIZE,
    textAlign: 'center',
    fontSize: 24,
    fontWeight: '700',
    color: colors.accent,
  },
  sessionList: {
    gap: spacing.sm,
  },
  sessionCard: {
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  sessionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sessionDate: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  sessionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  sessionMeta: {
    fontSize: 13,
    color: colors.textMuted,
  },
  sessionFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  sessionAction: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.accent,
  },
  footerNote: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.textFaint,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
