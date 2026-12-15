import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';

import { WEEK_TYPE_IDS } from '../../src/db/schema';
import type { SelectablePhaseKind } from '../../src/db/repositories/cycleRepo';
import { useWorkoutStore } from '../../src/store/workoutStore';
import type { Plan } from '../../src/types/domain';
import {
  EmptyState,
  PrimaryButton,
  Screen,
  SectionTitle,
  SheetModal,
  Tag,
  TopBar,
} from '../../src/ui/components';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../../src/ui/theme';

/** 周期顺序预设：不自动推进 vs 力→耐→力→耐→减（ADR 0001:13） */
type CycleOrderPreset = 'none' | 'strength-endurance-strength-endurance-deload';

const CYCLE_ORDER_OPTIONS: readonly { key: CycleOrderPreset; label: string }[] = [
  { key: 'none', label: '不自动推进' },
  { key: 'strength-endurance-strength-endurance-deload', label: '力→耐→力→耐→减' },
];

const CYCLE_ORDER_SEQUENCE_IDS: Record<CycleOrderPreset, readonly string[]> = {
  none: [],
  'strength-endurance-strength-endurance-deload': [
    WEEK_TYPE_IDS.strength,
    WEEK_TYPE_IDS.endurance,
    WEEK_TYPE_IDS.strength,
    WEEK_TYPE_IDS.endurance,
    WEEK_TYPE_IDS.deload,
  ],
};

/** 开启周期模式后可选的训练周类型（不含内置 plain） */
const CYCLE_WEEK_TYPE_OPTIONS: readonly { id: string; label: string }[] = [
  { id: WEEK_TYPE_IDS.strength, label: '力量周' },
  { id: WEEK_TYPE_IDS.endurance, label: '耐力周' },
  { id: WEEK_TYPE_IDS.deload, label: '减载周' },
];

/** 训练阶段三态：未设置 / 增肌期 / 减脂期（null 表示清空） */
type PhaseChoice = SelectablePhaseKind | 'none';

const PHASE_OPTIONS: readonly { key: PhaseChoice; label: string }[] = [
  { key: 'none', label: '未设置' },
  { key: 'bodybuilding', label: '增肌期' },
  { key: 'cutting', label: '减脂期' },
];

function phaseChoiceFromKind(kind: string | null | undefined): PhaseChoice {
  if (kind === 'bodybuilding' || kind === 'cutting') {
    return kind;
  }
  return 'none';
}

function cycleOrderPresetFromSequence(sequenceIds: readonly string[]): CycleOrderPreset {
  const cleaned = sequenceIds.filter((id) => id.trim().length > 0);
  if (cleaned.length === 0) {
    return 'none';
  }
  const preset = CYCLE_ORDER_SEQUENCE_IDS['strength-endurance-strength-endurance-deload'];
  if (cleaned.length === preset.length && cleaned.every((id, index) => id === preset[index])) {
    return 'strength-endurance-strength-endurance-deload';
  }
  return 'none';
}

/** 单选芯片：大命中区，选中态与 ChipRow 一致 */
function ChoiceChip({
  label,
  selected,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipSelected,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.chipLabel, selected && styles.chipLabelSelected]}>{label}</Text>
    </Pressable>
  );
}

/**
 * 训练计划列表 + 周期模式与训练阶段配置。
 * 所有配置与计划数据都来自本地 SQLite，断网、未登录时完整可用。
 */
export default function PlansIndexScreen() {
  const router = useRouter();

  const initialized = useWorkoutStore((state) => state.initialized);
  const activeSession = useWorkoutStore((state) => state.activeSession);
  const plans = useWorkoutStore((state) => state.plans);
  const archivedPlans = useWorkoutStore((state) => state.archivedPlans);
  const cycleSettings = useWorkoutStore((state) => state.cycleSettings);
  const effectiveWeekTypeId = useWorkoutStore((state) => state.effectiveWeekTypeId);
  const activePhase = useWorkoutStore((state) => state.activePhase);

  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const refreshPlans = useWorkoutStore((state) => state.refreshPlans);
  const createNewPlan = useWorkoutStore((state) => state.createNewPlan);
  const archivePlan = useWorkoutStore((state) => state.archivePlan);
  const startWorkoutFromPlan = useWorkoutStore((state) => state.startWorkoutFromPlan);
  const setCycleModeEnabled = useWorkoutStore((state) => state.setCycleModeEnabled);
  const selectWeekTypeForCurrentWeek = useWorkoutStore(
    (state) => state.selectWeekTypeForCurrentWeek
  );
  const setCycleSequence = useWorkoutStore((state) => state.setCycleSequence);
  const setTrainingPhaseKind = useWorkoutStore((state) => state.setTrainingPhaseKind);

  const [createVisible, setCreateVisible] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [configBusy, setConfigBusy] = useState<string | null>(null);
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [startingPlanId, setStartingPlanId] = useState<string | null>(null);
  const [archivingPlanId, setArchivingPlanId] = useState<string | null>(null);

  useEffect(() => {
    void bootstrap().then(() => refreshPlans());
  }, [bootstrap, refreshPlans]);

  const cycleModeEnabled = cycleSettings.cycleModeEnabled;
  const cycleOrderPreset = useMemo(
    () => cycleOrderPresetFromSequence(cycleSettings.cycleSequenceIds),
    [cycleSettings.cycleSequenceIds]
  );
  const selectedWeekTypeId = useMemo(() => {
    const known = CYCLE_WEEK_TYPE_OPTIONS.some((item) => item.id === effectiveWeekTypeId);
    return known ? effectiveWeekTypeId : WEEK_TYPE_IDS.strength;
  }, [effectiveWeekTypeId]);
  const phaseChoice = phaseChoiceFromKind(activePhase?.kind);

  const handleOpenCreate = () => {
    setNewName('');
    setNewNote('');
    setCreateError(null);
    setCreateVisible(true);
  };

  const handleCreatePlan = async () => {
    const name = newName.trim();
    if (name.length === 0) {
      setCreateError('请先填写训练计划名称。');
      return;
    }
    if (creating) {
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const note = newNote.trim();
      const plan = await createNewPlan(name, note.length > 0 ? note : null);
      setCreateVisible(false);
      router.push(`/plans/${plan.id}`);
    } catch {
      setCreateError('新建训练计划失败，请稍后重试。');
    } finally {
      setCreating(false);
    }
  };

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

  const runConfigAction = async (key: string, action: () => Promise<void>) => {
    if (configBusy) {
      return;
    }
    setConfigBusy(key);
    try {
      await action();
    } catch {
      Alert.alert('设置保存失败', '请稍后重试。');
    } finally {
      setConfigBusy(null);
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

  const activePlans = plans.filter((plan) => !plan.isArchived);

  return (
    <Screen>
      <TopBar
        title="训练计划"
        subtitle="训练计划不存重量 · 开练时按同次数历史带出"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        right={
          <Pressable
            onPress={handleOpenCreate}
            accessibilityRole="button"
            accessibilityLabel="新建训练计划"
            style={({ pressed }) => [styles.newButton, pressed && styles.pressed]}
          >
            <Text style={styles.newButtonLabel}>+ 新建</Text>
          </Pressable>
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={styles.card}>
          <SectionTitle>周期与阶段</SectionTitle>

          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={styles.rowTitle}>周期模式</Text>
              <Text style={styles.rowHint}>
                开启后按力量周 / 耐力周 / 减载周分别预设组次
              </Text>
            </View>
            <Switch
              value={cycleModeEnabled}
              onValueChange={(value) => {
                void runConfigAction('cycleMode', () => setCycleModeEnabled(value));
              }}
              disabled={configBusy != null}
              accessibilityLabel="周期模式"
              trackColor={{ false: colors.borderStrong, true: colors.accent }}
              thumbColor={colors.surface}
            />
          </View>

          {cycleModeEnabled ? (
            <View style={styles.section}>
              <Text style={styles.fieldLabel}>本周训练周类型</Text>
              <View style={styles.chipGroup}>
                {CYCLE_WEEK_TYPE_OPTIONS.map((option) => (
                  <ChoiceChip
                    key={option.id}
                    label={option.label}
                    selected={selectedWeekTypeId === option.id}
                    accessibilityLabel={`本周训练周类型：${option.label}`}
                    onPress={() => {
                      if (selectedWeekTypeId === option.id) {
                        return;
                      }
                      void runConfigAction(`weekType:${option.id}`, () =>
                        selectWeekTypeForCurrentWeek(option.id)
                      );
                    }}
                  />
                ))}
              </View>

              <Text style={[styles.fieldLabel, styles.fieldLabelSpaced]}>周期顺序</Text>
              <View style={styles.chipGroup}>
                {CYCLE_ORDER_OPTIONS.map((option) => (
                  <ChoiceChip
                    key={option.key}
                    label={option.label}
                    selected={cycleOrderPreset === option.key}
                    accessibilityLabel={`周期顺序：${option.label}`}
                    onPress={() => {
                      if (cycleOrderPreset === option.key) {
                        return;
                      }
                      void runConfigAction(`cycleOrder:${option.key}`, () =>
                        setCycleSequence([...CYCLE_ORDER_SEQUENCE_IDS[option.key]])
                      );
                    }}
                  />
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.divider} />

          <Text style={styles.fieldLabel}>训练阶段</Text>
          <View style={styles.chipGroup}>
            {PHASE_OPTIONS.map((option) => (
              <ChoiceChip
                key={option.key}
                label={option.label}
                selected={phaseChoice === option.key}
                accessibilityLabel={`训练阶段：${option.label}`}
                onPress={() => {
                  if (phaseChoice === option.key) {
                    return;
                  }
                  const kind: SelectablePhaseKind | null =
                    option.key === 'none' ? null : option.key;
                  void runConfigAction(`phase:${option.key}`, async () => {
                    await setTrainingPhaseKind(kind);
                  });
                }}
              />
            ))}
          </View>
          <Text style={styles.rowHint}>仅影响渐进提示文案，与训练周类型相互独立</Text>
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
                const busy = starting || archiving;
                const note = plan.note?.trim();
                return (
                  <Pressable
                    key={plan.id}
                    onPress={() => router.push(`/plans/${plan.id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`编辑训练计划：${plan.name}`}
                    style={({ pressed }) => [
                      styles.planCard,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.planText}>
                      <Text style={styles.planName} numberOfLines={1}>
                        {plan.name}
                      </Text>
                      {note ? (
                        <Text style={styles.planNote} numberOfLines={2}>
                          {note}
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.planActions}>
                      <Pressable
                        onPress={() => handleStartWorkout(plan)}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel={`按${plan.name}开练`}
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
                          <Text style={styles.startButtonLabel}>开练</Text>
                        )}
                      </Pressable>
                      <Pressable
                        onPress={() => void handleArchive(plan, true)}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel={`归档${plan.name}`}
                        accessibilityState={{ disabled: busy }}
                        style={({ pressed }) => [
                          styles.archiveButton,
                          pressed && !busy && styles.pressed,
                          busy && styles.disabled,
                        ]}
                      >
                        <Text style={styles.archiveButtonLabel}>
                          {archiving ? '…' : '归档'}
                        </Text>
                      </Pressable>
                    </View>
                  </Pressable>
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
                        disabled={archivingPlanId === plan.id}
                        accessibilityRole="button"
                        accessibilityLabel={`恢复${plan.name}`}
                        style={({ pressed }) => [
                          styles.restoreButton,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.restoreButtonLabel}>恢复</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>

      <SheetModal
        visible={createVisible}
        title="新建训练计划"
        onClose={() => setCreateVisible(false)}
        footer={
          <PrimaryButton
            label="创建"
            loading={creating}
            onPress={() => void handleCreatePlan()}
            accessibilityLabel="创建训练计划"
          />
        }
      >
        <View style={styles.sheetForm}>
          <Text style={styles.fieldLabel}>计划名称</Text>
          <TextInput
            value={newName}
            onChangeText={setNewName}
            placeholder="如：胸肩日"
            placeholderTextColor={colors.textFaint}
            maxLength={40}
            accessibilityLabel="训练计划名称"
            style={styles.input}
          />
          <Text style={[styles.fieldLabel, styles.fieldLabelSpaced]}>备注（可选）</Text>
          <TextInput
            value={newNote}
            onChangeText={setNewNote}
            placeholder="如：周一 / 周四"
            placeholderTextColor={colors.textFaint}
            maxLength={80}
            accessibilityLabel="训练计划备注"
            style={styles.input}
          />
          {createError ? <Text style={styles.errorText}>{createError}</Text> : null}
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
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  card: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  switchText: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  rowHint: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
    color: colors.textMuted,
  },
  section: {
    gap: spacing.md,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  fieldLabelSpaced: {
    marginTop: spacing.xs,
  },
  chipGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  chipLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
  },
  chipLabelSelected: {
    color: colors.surface,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.xs,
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
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  planNote: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textMuted,
  },
  planActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  startButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 64,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startButtonLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.surface,
  },
  archiveButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 56,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  archiveButtonLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
  },
  archivedBlock: {
    gap: spacing.sm,
  },
  archivedToggle: {
    minHeight: MIN_TOUCH_SIZE,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  archivedToggleLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textMuted,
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
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 64,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  restoreButtonLabel: {
    fontSize: 14,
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
