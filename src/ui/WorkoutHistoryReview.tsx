import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { SessionStats } from '../domain/workout';
import type { CreateExerciseInput } from '../db/repositories/exerciseRepo';
import type { SessionReview } from '../db/repositories/sessionRepo';
import type { SetUpdate } from '../db/repositories/setRepo';
import type { Exercise, WorkoutSet } from '../types/domain';
import {
  EmptyState,
  NumberField,
  PrimaryButton,
  Screen,
  StatBlock,
  Tag,
  TopBar,
} from './components';
import { ExercisePickerSheet } from './ExercisePickerSheet';
import {
  formatClock,
  formatKg,
  formatSessionDate,
  formatSessionDuration,
  trackingTypeLabel,
} from './format';
import type { ExerciseWeightMode } from './SetRow';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

export interface HistoryExerciseGroup {
  exerciseId: string;
  exercise: Exercise | null;
  sets: WorkoutSet[];
  sessionExerciseId?: string | null;
}

const NO_ADDED_EXERCISE_IDS: ReadonlySet<string> = new Set<string>();

/** 历史复盘里的次数文案：单侧动作区分每侧 / 左右分别填写 */
export function formatHistoryReps(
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
export function formatHistorySetValue(
  set: WorkoutSet,
  exercise: Exercise | null
): string {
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
export function buildHistoryGroups(
  review: SessionReview
): HistoryExerciseGroup[] {
  const exerciseById = new Map(
    review.exercises.map((exercise) => [exercise.id, exercise])
  );
  const positionByExerciseId = new Map<string, number>();
  const sessionExerciseIdByExerciseId = new Map<string, string>();
  for (const sessionExercise of review.sessionExercises) {
    if (!positionByExerciseId.has(sessionExercise.exerciseId)) {
      positionByExerciseId.set(
        sessionExercise.exerciseId,
        sessionExercise.position
      );
    }
    if (!sessionExerciseIdByExerciseId.has(sessionExercise.exerciseId)) {
      sessionExerciseIdByExerciseId.set(
        sessionExercise.exerciseId,
        sessionExercise.id
      );
    }
  }

  const setsByExerciseId = new Map<string, WorkoutSet[]>();
  for (const set of review.sets) {
    if (set.isCompleted !== true) {
      continue;
    }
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
      sessionExerciseId:
        sessionExerciseIdByExerciseId.get(exerciseId) ??
        sets[0]?.sessionExerciseId ??
        undefined,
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

export interface WorkoutHistoryReviewProps {
  routeId: string | undefined;
  history: SessionReview | null;
  historyLoading: boolean;
  historyLoadedId: string | null;
  historyError: string | null;
  historyStats: SessionStats | null;
  historyGroups: HistoryExerciseGroup[];
  historyWeekTypeName: string | null;
  deletingHistory: boolean;
  onBack: () => void;
  onRetry: () => void;
  onDeleteHistory: () => void;
  editing?: boolean;
  onToggleEditing?: () => void;
  exercises?: Exercise[];
  onCreateExercise?: (input: CreateExerciseInput) => Promise<Exercise>;
  onUpdateHistorySet?: (
    setId: string,
    patch: SetUpdate
  ) => void | Promise<void>;
  onAddHistorySet?: (
    sessionExerciseId: string,
    exerciseId: string,
    templateSet: WorkoutSet | undefined
  ) => void | Promise<string | void>;
  onDeleteHistorySet?: (setId: string) => void;
  onBatchUpdateHistorySets?: (
    setIds: string[],
    patch: SetUpdate
  ) => void | Promise<void>;
  onAddHistoryExercise?: (exerciseId: string) => Promise<string | void>;
  onDeleteHistoryExercise?: (
    sessionExerciseId: string,
    exerciseName: string
  ) => void;
}

/** 按动作各组重量推导初始「负重 / 自重」模式 */
export function deriveHistoryExerciseWeightMode(
  sets: readonly WorkoutSet[]
): ExerciseWeightMode {
  if (sets.some((set) => set.weightKg != null && set.weightKg > 0)) {
    return 'weighted';
  }
  if (sets.length > 0 && sets.every((set) => set.weightKg === 0)) {
    return 'bodyweight';
  }
  return 'weighted';
}

/** 紧凑数值输入：不在输入框上方重复渲染文字标签，单位通过 suffix 展示 */
function HistoryMetricField({
  value,
  onValueChange,
  suffix,
  accessibilityLabel,
  integerOnly = false,
  testID,
}: {
  value: number | null;
  onValueChange: (value: number | null) => void;
  suffix?: string;
  accessibilityLabel: string;
  integerOnly?: boolean;
  testID?: string;
}) {
  return (
    <View style={styles.historyMetricField}>
      <NumberField
        value={value}
        onValueChange={onValueChange}
        placeholder="0"
        suffix={suffix}
        accessibilityLabel={accessibilityLabel}
        integerOnly={integerOnly}
        testID={testID}
        style={styles.historyNumberFieldBox}
        inputStyle={styles.historyNumberFieldInput}
      />
    </View>
  );
}

/** 历史轻量编辑态的紧凑单组内联编辑器：顶行操作 + 单行 kg × 次 输入 */
function HistorySetEditRow({
  set,
  exercise,
  displayIndex,
  weightMode,
  onUpdate,
  onDelete,
  onCollapse,
}: {
  set: WorkoutSet;
  exercise: Exercise | null;
  displayIndex: number;
  weightMode: ExerciseWeightMode;
  onUpdate: (patch: SetUpdate) => void;
  onDelete: () => void;
  onCollapse: () => void;
}) {
  const isWarmup = set.setType === 'warmup';
  const trackingType = exercise?.trackingType ?? 'weight_reps';
  const isUnilateral = exercise?.isUnilateral ?? false;
  const isBodyweight = weightMode === 'bodyweight';

  const repsFields = isUnilateral ? (
    <>
      <View style={styles.historySideMetricField}>
        <Text style={styles.historyInlineFieldLabel} maxFontSizeMultiplier={1.2}>
          左
        </Text>
        <HistoryMetricField
          value={set.repsLeft}
          onValueChange={(repsLeft) => onUpdate({ repsLeft })}
          suffix="次"
          accessibilityLabel="左侧次数"
          integerOnly
          testID={`history-reps-left-${set.id}`}
        />
      </View>
      <View style={styles.historySideMetricField}>
        <Text style={styles.historyInlineFieldLabel} maxFontSizeMultiplier={1.2}>
          右
        </Text>
        <HistoryMetricField
          value={set.repsRight}
          onValueChange={(repsRight) => onUpdate({ repsRight })}
          suffix="次"
          accessibilityLabel="右侧次数"
          integerOnly
          testID={`history-reps-right-${set.id}`}
        />
      </View>
    </>
  ) : (
    <HistoryMetricField
      value={set.reps}
      onValueChange={(reps) => onUpdate({ reps })}
      suffix="次"
      accessibilityLabel="次数"
      integerOnly
      testID={`history-reps-${set.id}`}
    />
  );

  return (
    <View
      testID={`history-edit-set-${set.id}`}
      style={[
        styles.historyEditRow,
        isWarmup && styles.historyEditRowWarmup,
      ]}
    >
      <View style={styles.historyEditTopRow}>
        <Pressable
          onPress={() =>
            onUpdate({ setType: isWarmup ? 'normal' : 'warmup' })
          }
          accessibilityRole="button"
          accessibilityLabel={isWarmup ? '切换为正式组' : '切换为热身组'}
          accessibilityState={{ selected: isWarmup }}
          testID={`history-warmup-${set.id}`}
          style={({ pressed }) => [
            styles.historyEditWarmupButton,
            isWarmup && styles.historyEditWarmupButtonActive,
            pressed && styles.pressed,
          ]}
        >
          <Text
            style={[
              styles.historyEditWarmupLabel,
              isWarmup && styles.historyEditWarmupLabelActive,
            ]}
          >
            {isWarmup ? 'W' : displayIndex}
          </Text>
        </Pressable>
        <Text style={styles.historyEditTitle} numberOfLines={1}>
          {isWarmup ? '热身组' : `正式组 ${displayIndex}`}
        </Text>
        <Pressable
          onPress={onDelete}
          accessibilityRole="button"
          accessibilityLabel="删除训练组"
          testID={`history-delete-${set.id}`}
          style={({ pressed }) => [
            styles.historyEditDeleteButton,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.historyEditDeleteLabel}>删除</Text>
        </Pressable>
        <Pressable
          onPress={onCollapse}
          accessibilityRole="button"
          accessibilityLabel="收起"
          testID={`history-collapse-${set.id}`}
          style={({ pressed }) => [
            styles.historyEditCollapseButton,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.historyEditCollapseLabel}>收起</Text>
        </Pressable>
      </View>

      {trackingType === 'weight_reps' ? (
        <View style={styles.historyEditFieldsRow}>
          {isBodyweight ? (
            <View style={styles.historyBodyweightBox}>
              <Text style={styles.historyBodyweightLabel}>自重</Text>
            </View>
          ) : (
            <>
              <HistoryMetricField
                value={set.weightKg}
                onValueChange={(weightKg) => onUpdate({ weightKg })}
                suffix="kg"
                accessibilityLabel="负重（公斤）"
                testID={`history-weight-${set.id}`}
              />
              <Text
                style={styles.historyMetricOperator}
                maxFontSizeMultiplier={1.2}
              >
                ×
              </Text>
            </>
          )}
          {repsFields}
        </View>
      ) : null}

      {trackingType === 'assist_reps' ? (
        <View style={styles.historyEditFieldsRow}>
          <Text style={styles.historyInlineFieldLabel} maxFontSizeMultiplier={1.2}>
            助力
          </Text>
          <HistoryMetricField
            value={set.assistWeightKg}
            onValueChange={(assistWeightKg) => onUpdate({ assistWeightKg })}
            suffix="kg"
            accessibilityLabel="助力（公斤）"
            testID={`history-assist-${set.id}`}
          />
          <Text
            style={styles.historyMetricOperator}
            maxFontSizeMultiplier={1.2}
          >
            ×
          </Text>
          {repsFields}
        </View>
      ) : null}

      {trackingType === 'duration' ? (
        <View style={styles.historyEditFieldsRow}>
          <HistoryMetricField
            value={set.durationSeconds}
            onValueChange={(durationSeconds) => onUpdate({ durationSeconds })}
            suffix="秒"
            accessibilityLabel="时长（秒）"
            integerOnly
            testID={`history-duration-${set.id}`}
          />
        </View>
      ) : null}
    </View>
  );
}

/** 历史 / 已完成训练日志的复盘视图（默认只读，可按需开启轻量编辑） */
export function WorkoutHistoryReview({
  routeId,
  history,
  historyLoading,
  historyLoadedId,
  historyError,
  historyStats,
  historyGroups,
  historyWeekTypeName,
  deletingHistory,
  onBack,
  onRetry,
  onDeleteHistory,
  editing = false,
  onToggleEditing,
  exercises,
  onUpdateHistorySet,
  onAddHistorySet,
  onDeleteHistorySet,
  onBatchUpdateHistorySets,
  onAddHistoryExercise,
  onDeleteHistoryExercise,
}: WorkoutHistoryReviewProps) {
  const [expandedSetId, setExpandedSetId] = useState<string | null>(null);
  const [weightModes, setWeightModes] = useState<
    Record<string, ExerciseWeightMode>
  >({});
  const [pickerVisible, setPickerVisible] = useState(false);
  const [addingExerciseId, setAddingExerciseId] = useState<string | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);

  // 进入 / 退出编辑态时重置手风琴与动作级负重模式本地切换状态
  useEffect(() => {
    setExpandedSetId(null);
    setWeightModes({});
    setPickerVisible(false);
    setPickerError(null);
  }, [editing]);

  if (historyLoading || historyLoadedId !== routeId) {
    return (
      <Screen>
        <TopBar title="训练日志" subtitle="只读复盘" onBack={onBack} />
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
        <TopBar title="训练日志" subtitle="只读复盘" onBack={onBack} />
        <EmptyState
          title="读取失败"
          body={historyError}
          action={<PrimaryButton label="重试" onPress={onRetry} />}
        />
      </Screen>
    );
  }

  if (!history) {
    return (
      <Screen>
        <TopBar title="训练日志" subtitle="只读复盘" onBack={onBack} />
        <EmptyState
          title="没有找到这份训练日志"
          body="它可能已被删除，或链接已经失效。"
          action={<PrimaryButton label="返回" onPress={onBack} />}
        />
      </Screen>
    );
  }

  const session = history.session;
  const isEditing = editing && session.status === 'done';

  const handleExerciseWeightModeChange = (
    group: HistoryExerciseGroup,
    groupKey: string,
    mode: ExerciseWeightMode
  ) => {
    setWeightModes((previous) => ({ ...previous, [groupKey]: mode }));
    if (mode === 'bodyweight') {
      const setIds = group.sets.map((item) => item.id);
      if (onBatchUpdateHistorySets) {
        void onBatchUpdateHistorySets(setIds, { weightKg: 0 });
      } else {
        for (const setId of setIds) {
          void onUpdateHistorySet?.(setId, { weightKg: 0 });
        }
      }
      return;
    }

    const zeroIds = group.sets
      .filter((item) => item.weightKg === 0)
      .map((item) => item.id);
    if (zeroIds.length === 0) {
      return;
    }
    if (onBatchUpdateHistorySets) {
      void onBatchUpdateHistorySets(zeroIds, { weightKg: null });
    } else {
      for (const setId of zeroIds) {
        void onUpdateHistorySet?.(setId, { weightKg: null });
      }
    }
  };

  const handleAddHistorySetPress = (group: HistoryExerciseGroup) => {
    if (!onAddHistorySet) {
      return;
    }
    const normalSets = group.sets.filter((item) => item.setType === 'normal');
    const templateSet =
      normalSets[normalSets.length - 1] ??
      group.sets[group.sets.length - 1];
    const sessionExerciseId =
      group.sessionExerciseId ??
      history.sessionExercises.find(
        (item) => item.exerciseId === group.exerciseId
      )?.id ??
      group.sets[0]?.sessionExerciseId ??
      '';
    void (async () => {
      const newSetId = await onAddHistorySet(
        sessionExerciseId,
        group.exerciseId,
        templateSet
      );
      if (typeof newSetId === 'string' && newSetId.length > 0) {
        setExpandedSetId(newSetId);
      }
    })();
  };

  const handlePickExercise = (exerciseId: string) => {
    if (!onAddHistoryExercise || addingExerciseId != null) {
      return;
    }
    setAddingExerciseId(exerciseId);
    setPickerError(null);
    void (async () => {
      try {
        const newSetId = await onAddHistoryExercise(exerciseId);
        setPickerVisible(false);
        if (typeof newSetId === 'string' && newSetId.length > 0) {
          setExpandedSetId(newSetId);
        }
      } catch {
        setPickerError('添加动作失败，请稍后重试。');
      } finally {
        setAddingExerciseId(null);
      }
    })();
  };

  return (
    <Screen>
      <TopBar
        title={session.title?.trim() || '训练日志'}
        subtitle={`${formatSessionDate(session.localDate)} · ${
          session.status === 'done' ? '已完成' : '历史训练日志'
        }`}
        onBack={onBack}
        right={
          session.status === 'done' && onToggleEditing ? (
            <Pressable
              onPress={onToggleEditing}
              accessibilityRole="button"
              accessibilityLabel={isEditing ? '完成' : '编辑'}
              testID="history-edit-toggle"
              style={({ pressed }) => [
                styles.historyEditToggle,
                isEditing && styles.historyEditToggleActive,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.historyEditToggleLabel,
                  isEditing && styles.historyEditToggleLabelActive,
                ]}
              >
                {isEditing ? '完成' : '编辑'}
              </Text>
            </Pressable>
          ) : undefined
        }
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.historyHeaderCard}>
          <View style={styles.historyTags}>
            <Tag label={isEditing ? '轻量编辑' : '只读复盘'} tone="accent" />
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
              const exerciseName = exercise?.name ?? '动作信息缺失';
              const groupKey = group.sessionExerciseId ?? group.exerciseId;
              const groupSessionExerciseId = group.sessionExerciseId;
              const weightMode =
                weightModes[groupKey] ??
                deriveHistoryExerciseWeightMode(group.sets);
              const showWeightModeSwitch =
                isEditing &&
                (exercise?.trackingType ?? 'weight_reps') === 'weight_reps';
              const showDeleteExercise =
                isEditing &&
                groupSessionExerciseId != null &&
                groupSessionExerciseId !== '' &&
                onDeleteHistoryExercise != null;
              const normalCount = group.sets.filter(
                (set) => set.setType === 'normal'
              ).length;
              const warmupCount = group.sets.length - normalCount;
              let normalNumber = 0;
              return (
                <View key={groupKey} style={styles.historyGroupCard}>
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

                  {showWeightModeSwitch || showDeleteExercise ? (
                    <View style={styles.historyGroupEditBar}>
                      {showWeightModeSwitch ? (
                        <View style={styles.historyModeSwitch}>
                          <Pressable
                            onPress={() =>
                              handleExerciseWeightModeChange(
                                group,
                                groupKey,
                                'weighted'
                              )
                            }
                            accessibilityRole="button"
                            accessibilityLabel="负重"
                            accessibilityState={{
                              selected: weightMode === 'weighted',
                            }}
                            testID={`history-exercise-mode-weighted-${groupKey}`}
                            style={({ pressed }) => [
                              styles.historyModeOption,
                              weightMode === 'weighted' &&
                                styles.historyModeOptionSelected,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text
                              style={[
                                styles.historyModeOptionLabel,
                                weightMode === 'weighted' &&
                                  styles.historyModeOptionLabelSelected,
                              ]}
                            >
                              负重
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() =>
                              handleExerciseWeightModeChange(
                                group,
                                groupKey,
                                'bodyweight'
                              )
                            }
                            accessibilityRole="button"
                            accessibilityLabel="自重"
                            accessibilityState={{
                              selected: weightMode === 'bodyweight',
                            }}
                            testID={`history-exercise-mode-bodyweight-${groupKey}`}
                            style={({ pressed }) => [
                              styles.historyModeOption,
                              weightMode === 'bodyweight' &&
                                styles.historyModeOptionSelected,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text
                              style={[
                                styles.historyModeOptionLabel,
                                weightMode === 'bodyweight' &&
                                  styles.historyModeOptionLabelSelected,
                              ]}
                            >
                              自重
                            </Text>
                          </Pressable>
                        </View>
                      ) : (
                        <View />
                      )}
                      {showDeleteExercise &&
                      groupSessionExerciseId != null &&
                      onDeleteHistoryExercise ? (
                        <Pressable
                          onPress={() =>
                            onDeleteHistoryExercise(
                              groupSessionExerciseId,
                              exerciseName
                            )
                          }
                          accessibilityRole="button"
                          accessibilityLabel="删除动作"
                          testID={`history-delete-exercise-${groupSessionExerciseId}`}
                          style={({ pressed }) => [
                            styles.historyDeleteExerciseButton,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.historyDeleteExerciseLabel}>
                            删除动作
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}

                  <View style={styles.historySetList}>
                    {group.sets.map((set) => {
                      const isWarmup = set.setType === 'warmup';
                      if (!isWarmup) {
                        normalNumber += 1;
                      }
                      if (isEditing) {
                        const editDisplayIndex = isWarmup ? 0 : normalNumber;
                        if (expandedSetId === set.id) {
                          return (
                            <HistorySetEditRow
                              key={set.id}
                              set={set}
                              exercise={exercise}
                              displayIndex={editDisplayIndex}
                              weightMode={weightMode}
                              onUpdate={(patch) => {
                                void onUpdateHistorySet?.(set.id, patch);
                              }}
                              onDelete={() => {
                                onDeleteHistorySet?.(set.id);
                                setExpandedSetId((previous) =>
                                  previous === set.id ? null : previous
                                );
                              }}
                              onCollapse={() => setExpandedSetId(null)}
                            />
                          );
                        }
                        return (
                          <Pressable
                            key={set.id}
                            onPress={() =>
                              setExpandedSetId((previous) =>
                                previous === set.id ? null : set.id
                              )
                            }
                            accessibilityRole="button"
                            accessibilityLabel={`编辑${
                              isWarmup
                                ? '热身组'
                                : `正式组 ${editDisplayIndex}`
                            }，${formatHistorySetValue(set, exercise)}`}
                            accessibilityState={{ expanded: false }}
                            testID={`history-edit-collapsed-${set.id}`}
                            style={({ pressed }) => [
                              styles.historySetRow,
                              isWarmup && styles.historySetRowWarmup,
                              pressed && styles.pressed,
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
                                {isWarmup ? 'W' : editDisplayIndex}
                              </Text>
                            </View>
                            <View style={styles.historySetText}>
                              <Text
                                style={[
                                  styles.historySetValue,
                                  isWarmup && styles.historySetValueWarmup,
                                ]}
                                numberOfLines={1}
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
                            <Text style={styles.historyCollapsedEditHint}>
                              编辑
                            </Text>
                          </Pressable>
                        );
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
                  {isEditing ? (
                    <Pressable
                      onPress={() => handleAddHistorySetPress(group)}
                      accessibilityRole="button"
                      accessibilityLabel="+ 补加一组"
                      testID={`history-add-set-${group.exerciseId}`}
                      style={({ pressed }) => [
                        styles.historyAddSetButton,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.historyAddSetLabel}>+ 补加一组</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })
          )}
        </View>

        {isEditing && onAddHistoryExercise ? (
          <Pressable
            onPress={() => {
              setPickerError(null);
              setPickerVisible(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="添加动作"
            testID="history-add-exercise"
            style={({ pressed }) => [
              styles.historyAddSetButton,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.historyAddSetLabel}>+ 添加动作</Text>
          </Pressable>
        ) : null}

        <Pressable
          onPress={onDeleteHistory}
          disabled={deletingHistory}
          accessibilityRole="button"
          accessibilityLabel="删除训练日志"
          accessibilityState={{
            disabled: deletingHistory,
            busy: deletingHistory,
          }}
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

      {onAddHistoryExercise ? (
        <ExercisePickerSheet
          visible={isEditing && pickerVisible}
          onClose={() => setPickerVisible(false)}
          title="添加动作"
          exercises={exercises ?? []}
          addedExerciseIds={NO_ADDED_EXERCISE_IDS}
          addingExerciseId={addingExerciseId}
          pickerError={pickerError}
          onAddExercise={handlePickExercise}
        />
      ) : null}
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
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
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
  statDivider: {
    width: 1,
    height: 36,
    backgroundColor: colors.border,
    marginHorizontal: spacing.sm,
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
  historyCollapsedEditHint: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
  historyGroupEditBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  historyModeSwitch: {
    flexDirection: 'row',
    padding: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  historyModeOption: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 64,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyModeOptionSelected: {
    backgroundColor: colors.text,
  },
  historyModeOptionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  historyModeOptionLabelSelected: {
    color: colors.surface,
  },
  historyDeleteExerciseButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    justifyContent: 'center',
  },
  historyDeleteExerciseLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.danger,
  },
  historyEditToggle: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 64,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyEditToggleActive: {
    backgroundColor: colors.accent,
  },
  historyEditToggleLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.accent,
  },
  historyEditToggleLabelActive: {
    color: colors.surface,
  },
  historyEditRow: {
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    gap: spacing.sm,
  },
  historyEditRowWarmup: {
    borderColor: colors.warmupBorder,
    backgroundColor: colors.warmupSoft,
  },
  historyEditTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  historyEditWarmupButton: {
    minWidth: MIN_TOUCH_SIZE,
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyEditWarmupButtonActive: {
    backgroundColor: colors.warmup,
    borderColor: colors.warmup,
  },
  historyEditWarmupLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  historyEditWarmupLabelActive: {
    color: colors.surface,
  },
  historyEditTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  historyEditDeleteButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyEditDeleteLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.danger,
  },
  historyEditCollapseButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyEditCollapseLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  historyEditFieldsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  historyMetricField: {
    flex: 1,
    minWidth: 0,
  },
  historySideMetricField: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  historyInlineFieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
    flexShrink: 0,
  },
  historyMetricOperator: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textMuted,
    flexShrink: 0,
  },
  historyNumberFieldBox: {
    minWidth: 0,
    width: '100%',
    backgroundColor: colors.surface,
  },
  historyNumberFieldInput: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  historyBodyweightBox: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyBodyweightLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textMuted,
  },
  historyAddSetButton: {
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyAddSetLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.accent,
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
  pressed: {
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.5,
  },
});
