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
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';

import { WEEK_TYPE_IDS } from '../../src/db/schema';
import type { SelectablePhaseKind } from '../../src/db/repositories/cycleRepo';
import {
  importPlanTemplate,
  parseAndValidateTemplate,
  previewTemplateImport,
  type PlanTemplateFile,
  type TemplateImportPreview,
} from '../../src/db/repositories/templateShareRepo';
import { useWorkoutStore } from '../../src/store/workoutStore';
import type { CustomCyclePreset, Plan } from '../../src/types/domain';
import {
  EmptyState,
  PrimaryButton,
  Screen,
  SecondaryButton,
  SectionTitle,
  SheetModal,
  Tag,
  TopBar,
} from '../../src/ui/components';
import { trackingTypeLabel } from '../../src/ui/format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../../src/ui/theme';

/** 周期顺序：不自动推进 / 力→耐→力→耐→减 快捷预设，或用户自定义循环（ADR 0001:13） */
type ClickableCycleOrderPreset = 'none' | 'strength-endurance-strength-endurance-deload';
type CycleOrderPreset = ClickableCycleOrderPreset | 'custom';

const CYCLE_ORDER_OPTIONS: readonly { key: ClickableCycleOrderPreset; label: string }[] = [
  { key: 'none', label: '不自动推进' },
  { key: 'strength-endurance-strength-endurance-deload', label: '力→耐→力→耐→减' },
];

const CYCLE_ORDER_SEQUENCE_IDS: Record<ClickableCycleOrderPreset, readonly string[]> = {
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
  return 'custom';
}

function cycleWeekTypeLabel(weekTypeId: string): string {
  return (
    CYCLE_WEEK_TYPE_OPTIONS.find((item) => item.id === weekTypeId)?.label ?? weekTypeId
  );
}

function sameCycleSequence(left: readonly string[], right: readonly string[]): boolean {
  const leftIds = left.filter((id) => id.trim().length > 0);
  const rightIds = right.filter((id) => id.trim().length > 0);
  return (
    leftIds.length === rightIds.length &&
    leftIds.every((id, index) => id === rightIds[index])
  );
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
  const customCyclePresets = useWorkoutStore((state) => state.customCyclePresets);
  const effectiveWeekTypeId = useWorkoutStore((state) => state.effectiveWeekTypeId);
  const activePhase = useWorkoutStore((state) => state.activePhase);

  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const refreshPlans = useWorkoutStore((state) => state.refreshPlans);
  const createNewPlan = useWorkoutStore((state) => state.createNewPlan);
  const archivePlan = useWorkoutStore((state) => state.archivePlan);
  const deletePlan = useWorkoutStore((state) => state.deletePlan);
  const startWorkoutFromPlan = useWorkoutStore((state) => state.startWorkoutFromPlan);
  const setCycleModeEnabled = useWorkoutStore((state) => state.setCycleModeEnabled);
  const selectWeekTypeForCurrentWeek = useWorkoutStore(
    (state) => state.selectWeekTypeForCurrentWeek
  );
  const setCycleSequence = useWorkoutStore((state) => state.setCycleSequence);
  const saveCustomCyclePreset = useWorkoutStore((state) => state.saveCustomCyclePreset);
  const deleteCustomCyclePreset = useWorkoutStore((state) => state.deleteCustomCyclePreset);
  const setTrainingPhaseKind = useWorkoutStore((state) => state.setTrainingPhaseKind);

  const [createVisible, setCreateVisible] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [configBusy, setConfigBusy] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [startingPlanId, setStartingPlanId] = useState<string | null>(null);
  const [archivingPlanId, setArchivingPlanId] = useState<string | null>(null);
  const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null);

  const [importVisible, setImportVisible] = useState(false);
  const [importStage, setImportStage] = useState<'input' | 'preview'>('input');
  const [importText, setImportText] = useState('');
  const [importTemplate, setImportTemplate] = useState<PlanTemplateFile | null>(null);
  const [importPreview, setImportPreview] = useState<TemplateImportPreview | null>(null);
  const [importPlanName, setImportPlanName] = useState('');
  const [importBusy, setImportBusy] = useState<
    'file' | 'parse' | 'clipboard' | 'confirm' | null
  >(null);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    void bootstrap().then(() => refreshPlans());
  }, [bootstrap, refreshPlans]);

  const cycleModeEnabled = cycleSettings.cycleModeEnabled;
  const customSequenceIds = useMemo(
    () => cycleSettings.cycleSequenceIds.filter((id) => id.trim().length > 0),
    [cycleSettings.cycleSequenceIds]
  );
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
  const showUnsavedCustomChip = cycleOrderPreset === 'custom' && selectedSavedPresetId == null;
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

  const applyTemplateText = async (text: string) => {
    const template = parseAndValidateTemplate(text);
    const preview = await previewTemplateImport(undefined, template);
    setImportTemplate(template);
    setImportPreview(preview);
    setImportPlanName(template.plan.name);
    setImportStage('preview');
  };

  const handleOpenImport = () => {
    setImportStage('input');
    setImportText('');
    setImportTemplate(null);
    setImportPreview(null);
    setImportPlanName('');
    setImportBusy(null);
    setImportError(null);
    setImportVisible(true);
  };

  const handlePickTemplateFile = async () => {
    if (importBusy != null) {
      return;
    }
    setImportBusy('file');
    setImportError(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/plain', 'application/octet-stream'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || picked.assets.length === 0) {
        return;
      }
      const file = new File(picked.assets[0].uri);
      if (!file.exists) {
        throw new Error('无法读取所选模板文件，请重新选择。');
      }
      const text = await file.text();
      await applyTemplateText(text);
    } catch (error) {
      setImportError(describeError(error));
    } finally {
      setImportBusy(null);
    }
  };

  const handleParsePastedTemplate = async () => {
    if (importBusy != null) {
      return;
    }
    if (importText.trim().length === 0) {
      setImportError('请先粘贴训练计划模板 JSON 文本。');
      return;
    }
    setImportBusy('parse');
    setImportError(null);
    try {
      await applyTemplateText(importText);
    } catch (error) {
      setImportError(describeError(error));
    } finally {
      setImportBusy(null);
    }
  };

  const handlePasteFromClipboard = async () => {
    if (importBusy != null) {
      return;
    }
    setImportBusy('clipboard');
    setImportError(null);
    try {
      const text = await Clipboard.getStringAsync();
      if (text.trim().length === 0) {
        setImportError('剪贴板里没有可用的训练计划模板 JSON 文本。');
        return;
      }
      setImportText(text);
    } catch (error) {
      setImportError(describeError(error));
    } finally {
      setImportBusy(null);
    }
  };

  const handleConfirmTemplateImport = async () => {
    if (!importTemplate || importBusy != null) {
      return;
    }
    const name = importPlanName.trim();
    if (name.length === 0) {
      setImportError('请先填写训练计划名称。');
      return;
    }
    setImportBusy('confirm');
    setImportError(null);
    try {
      const newPlanId = await importPlanTemplate(undefined, importTemplate, name);
      useWorkoutStore.setState({ initialized: false });
      await useWorkoutStore.getState().bootstrap();
      setImportVisible(false);
      router.push(`/plans/${newPlanId}`);
    } catch (error) {
      setImportError(describeError(error));
    } finally {
      setImportBusy(null);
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

  const handleAppendCycleStep = (weekTypeId: string) => {
    void runConfigAction(`cycleStep:add:${weekTypeId}`, () =>
      setCycleSequence([...customSequenceIds, weekTypeId])
    );
  };

  const handleRemoveCycleStep = (index: number) => {
    const next = customSequenceIds.filter((_, itemIndex) => itemIndex !== index);
    void runConfigAction(`cycleStep:remove:${index}`, () => setCycleSequence(next));
  };

  const handleClearCycleSteps = () => {
    if (customSequenceIds.length === 0) {
      return;
    }
    void runConfigAction('cycleStep:clear', () => setCycleSequence([]));
  };

  const handleSavePreset = () => {
    if (customSequenceIds.length === 0) {
      return;
    }
    void runConfigAction('cyclePreset:save', async () => {
      await saveCustomCyclePreset(presetName, [...customSequenceIds]);
      setPresetName('');
    });
  };

  const handleDeletePreset = (preset: CustomCyclePreset) => {
    void runConfigAction(`cyclePreset:delete:${preset.id}`, async () => {
      await deleteCustomCyclePreset(preset.id);
    });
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
          <View style={styles.topBarActions}>
            <Pressable
              onPress={handleOpenImport}
              accessibilityRole="button"
              accessibilityLabel="导入训练计划模板"
              style={({ pressed }) => [styles.importButton, pressed && styles.pressed]}
            >
              <Text style={styles.importButtonLabel}>导入模板</Text>
            </Pressable>
            <Pressable
              onPress={handleOpenCreate}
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
                {customCyclePresets.map((preset) => {
                  const selected = sameCycleSequence(customSequenceIds, preset.sequence);
                  const busy = configBusy != null;
                  return (
                    <View
                      key={preset.id}
                      style={[
                        styles.chip,
                        styles.savedPresetChip,
                        selected && styles.chipSelected,
                      ]}
                    >
                      <Pressable
                        onPress={() => {
                          if (selected) {
                            return;
                          }
                          // 仅切换当前周期顺序，已保存的自定义预设列表保持不变
                          void runConfigAction(`cyclePreset:${preset.id}`, () =>
                            setCycleSequence([...preset.sequence])
                          );
                        }}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityState={{ selected, disabled: busy }}
                        accessibilityLabel={`周期顺序：${preset.name}`}
                        style={({ pressed }) => [
                          styles.savedPresetSelect,
                          pressed && !busy && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipLabel,
                            selected && styles.chipLabelSelected,
                          ]}
                        >
                          {preset.name}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => handleDeletePreset(preset)}
                        disabled={busy}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`删除自定义预设：${preset.name}`}
                        accessibilityState={{ disabled: busy }}
                        style={({ pressed }) => [
                          styles.savedPresetDelete,
                          pressed && !busy && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.savedPresetDeleteGlyph,
                            selected && styles.chipLabelSelected,
                          ]}
                        >
                          ×
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
                {showUnsavedCustomChip ? (
                  <View
                    accessibilityLabel="周期顺序：自定义循环（未保存）"
                    accessibilityState={{ selected: true }}
                    style={[styles.chip, styles.chipSelected]}
                  >
                    <Text style={[styles.chipLabel, styles.chipLabelSelected]}>
                      自定义循环
                    </Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.customSequenceBlock}>
                <Text style={styles.fieldLabel}>自定义循环编辑</Text>
                <Text style={styles.rowHint}>
                  点步骤可删除，点下方按钮追加；每次增删立即生效，可保存为预设
                </Text>
                {customSequenceIds.length === 0 ? (
                  <Text style={styles.sequenceEmpty}>还没有步骤，点下方按钮追加</Text>
                ) : (
                  <View style={styles.chipGroup}>
                    {customSequenceIds.map((weekTypeId, index) => (
                      <Pressable
                        key={`${weekTypeId}-${index}`}
                        onPress={() => handleRemoveCycleStep(index)}
                        disabled={configBusy != null}
                        accessibilityRole="button"
                        accessibilityLabel={`删除第 ${index + 1} 步${cycleWeekTypeLabel(weekTypeId)}`}
                        accessibilityState={{ disabled: configBusy != null }}
                        style={({ pressed }) => [
                          styles.sequenceStep,
                          pressed && configBusy == null && styles.pressed,
                          configBusy != null && styles.disabled,
                        ]}
                      >
                        <Text style={styles.sequenceStepLabel}>
                          {index + 1}.{cycleWeekTypeLabel(weekTypeId)} ×
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                <View style={styles.chipGroup}>
                  {CYCLE_WEEK_TYPE_OPTIONS.map((option) => (
                    <Pressable
                      key={`add-${option.id}`}
                      onPress={() => handleAppendCycleStep(option.id)}
                      disabled={configBusy != null}
                      accessibilityRole="button"
                      accessibilityLabel={`追加${option.label}`}
                      accessibilityState={{ disabled: configBusy != null }}
                      style={({ pressed }) => [
                        styles.appendChip,
                        pressed && configBusy == null && styles.pressed,
                        configBusy != null && styles.disabled,
                      ]}
                    >
                      <Text style={styles.appendChipLabel}>+ {option.label}</Text>
                    </Pressable>
                  ))}
                  <Pressable
                    onPress={handleClearCycleSteps}
                    disabled={configBusy != null || customSequenceIds.length === 0}
                    accessibilityRole="button"
                    accessibilityLabel="清空自定义循环"
                    accessibilityState={{
                      disabled: configBusy != null || customSequenceIds.length === 0,
                    }}
                    style={({ pressed }) => [
                      styles.clearChip,
                      (configBusy != null || customSequenceIds.length === 0) &&
                        styles.disabled,
                      pressed &&
                        configBusy == null &&
                        customSequenceIds.length > 0 &&
                        styles.pressed,
                    ]}
                  >
                    <Text style={styles.clearChipLabel}>清空</Text>
                  </Pressable>
                </View>
                <View style={styles.savePresetRow}>
                  <TextInput
                    value={presetName}
                    onChangeText={setPresetName}
                    placeholder="预设名称（留空自动命名）"
                    placeholderTextColor={colors.textFaint}
                    maxLength={30}
                    accessibilityLabel="自定义循环预设名称"
                    style={[styles.input, styles.presetNameInput]}
                  />
                  <Pressable
                    onPress={handleSavePreset}
                    disabled={configBusy != null || customSequenceIds.length === 0}
                    accessibilityRole="button"
                    accessibilityLabel="保存为预设"
                    accessibilityState={{
                      disabled: configBusy != null || customSequenceIds.length === 0,
                    }}
                    style={({ pressed }) => [
                      styles.savePresetButton,
                      (configBusy != null || customSequenceIds.length === 0) &&
                        styles.disabled,
                      pressed &&
                        configBusy == null &&
                        customSequenceIds.length > 0 &&
                        styles.pressed,
                    ]}
                  >
                    <Text style={styles.savePresetButtonLabel}>保存为预设</Text>
                  </Pressable>
                </View>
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
                const deleting = deletingPlanId === plan.id;
                const busy = starting || archiving || deleting;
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
                        onPress={() => confirmArchive(plan)}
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
                      <Pressable
                        onPress={() => confirmDelete(plan)}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel={`删除${plan.name}`}
                        accessibilityState={{ disabled: busy }}
                        style={({ pressed }) => [
                          styles.deleteButton,
                          pressed && !busy && styles.pressed,
                          busy && styles.disabled,
                        ]}
                      >
                        <Text style={styles.deleteButtonLabel}>
                          {deleting ? '…' : '删除'}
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

      <SheetModal
        visible={importVisible}
        title={importStage === 'preview' ? '导入预览' : '导入训练计划模板'}
        onClose={() => {
          if (importBusy == null) {
            setImportVisible(false);
          }
        }}
        footer={
          importStage === 'preview' ? (
            <View style={styles.formFooter}>
              <SecondaryButton
                label="返回"
                disabled={importBusy != null}
                onPress={() => {
                  setImportError(null);
                  setImportStage('input');
                }}
                style={styles.footerButton}
                accessibilityLabel="返回模板输入"
              />
              <PrimaryButton
                label="确认导入"
                loading={importBusy === 'confirm'}
                disabled={importBusy != null}
                onPress={() => void handleConfirmTemplateImport()}
                style={styles.footerButton}
                accessibilityLabel="确认导入训练计划模板"
              />
            </View>
          ) : (
            <PrimaryButton
              label="解析并预览"
              loading={importBusy === 'parse'}
              disabled={importBusy != null}
              onPress={() => void handleParsePastedTemplate()}
              accessibilityLabel="解析并预览训练计划模板"
            />
          )
        }
      >
        {importStage === 'preview' && importTemplate && importPreview ? (
          <ScrollView
            style={styles.importScroll}
            contentContainerStyle={styles.importPreviewContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <Text style={styles.fieldLabel}>计划名称（可修改）</Text>
            <TextInput
              value={importPlanName}
              onChangeText={setImportPlanName}
              placeholder="训练计划名称"
              placeholderTextColor={colors.textFaint}
              maxLength={40}
              accessibilityLabel="导入后的训练计划名称"
              style={styles.input}
            />

            <Text style={[styles.fieldLabel, styles.fieldLabelSpaced]}>
              动作顺序清单（{importTemplate.plan.exercises.length} 个）
            </Text>
            <View style={styles.importExerciseList}>
              {importTemplate.plan.exercises.length === 0 ? (
                <Text style={styles.importEmptyText}>模板中没有动作条目</Text>
              ) : (
                importTemplate.plan.exercises.map((exercise, index) => (
                  <View
                    key={`${exercise.name}-${index}`}
                    style={styles.importExerciseRow}
                  >
                    <Text style={styles.importExerciseIndex}>{index + 1}.</Text>
                    <View style={styles.importExerciseText}>
                      <Text style={styles.importExerciseName}>{exercise.name}</Text>
                      <Text style={styles.importExerciseMeta}>
                        {exercise.muscle_group} ·{' '}
                        {trackingTypeLabel(exercise.tracking_type)}
                        {exercise.is_unilateral ? ' · 单侧' : ''}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </View>

            <View style={styles.importSummaryCard}>
              <View style={styles.importSummaryRow}>
                <Text style={styles.importSummaryLabel}>将自动新建动作</Text>
                <Text style={styles.importSummaryValue}>
                  {importPreview.newExercises.length} 个
                </Text>
              </View>
              {importPreview.newExercises.length > 0 ? (
                <Text style={styles.importSummaryDetail}>
                  {importPreview.newExercises.map((item) => item.name).join('、')}
                </Text>
              ) : null}
              <View style={styles.importSummaryDivider} />
              <View style={styles.importSummaryRow}>
                <Text style={styles.importSummaryLabel}>训练周类型</Text>
                <Text style={styles.importSummaryValue}>
                  {importTemplate.plan.week_types.length > 0
                    ? importTemplate.plan.week_types.map((item) => item.name).join(' / ')
                    : '未声明'}
                </Text>
              </View>
              <View style={styles.importSummaryRow}>
                <Text style={styles.importSummaryLabel}>将自动新建训练周类型</Text>
                <Text style={styles.importSummaryValue}>
                  {importPreview.newWeekTypes.length} 个
                </Text>
              </View>
              {importPreview.newWeekTypes.length > 0 ? (
                <Text style={styles.importSummaryDetail}>
                  {importPreview.newWeekTypes.map((item) => item.name).join('、')}
                </Text>
              ) : null}
              <Text style={styles.importSummaryNote}>
                已存在 {importPreview.existingExerciseCount} 个动作、
                {importPreview.existingWeekTypeCount} 个训练周类型将直接复用
              </Text>
            </View>

            {importError ? <Text style={styles.errorText}>{importError}</Text> : null}
          </ScrollView>
        ) : (
          <View style={styles.importInputBlock}>
            <Text style={styles.importHint}>
              选择导出的训练计划模板 .json 文件，或粘贴模板 JSON 文本。模板仅含动作清单与目标组次，不含任何重量。
            </Text>
            <PrimaryButton
              label="选择模板文件"
              loading={importBusy === 'file'}
              disabled={importBusy != null}
              onPress={() => void handlePickTemplateFile()}
              accessibilityLabel="选择模板文件"
            />
            <Text style={[styles.fieldLabel, styles.fieldLabelSpaced]}>
              或粘贴 JSON 文本
            </Text>
            <TextInput
              value={importText}
              onChangeText={setImportText}
              placeholder="在此粘贴训练计划模板 JSON 文本"
              placeholderTextColor={colors.textFaint}
              multiline
              textAlignVertical="top"
              accessibilityLabel="训练计划模板 JSON 文本"
              style={styles.importTextArea}
            />
            <SecondaryButton
              label="从剪贴板粘贴"
              loading={importBusy === 'clipboard'}
              disabled={importBusy != null}
              onPress={() => void handlePasteFromClipboard()}
              accessibilityLabel="从剪贴板粘贴模板 JSON 文本"
            />
            {importError ? <Text style={styles.errorText}>{importError}</Text> : null}
          </View>
        )}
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
  customSequenceBlock: {
    gap: spacing.sm,
  },
  sequenceEmpty: {
    fontSize: 13,
    color: colors.textMuted,
  },
  sequenceStep: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sequenceStepLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  appendChip: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appendChipLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.accent,
  },
  clearChip: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearChipLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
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
  savedPresetChip: {
    paddingHorizontal: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  savedPresetSelect: {
    minHeight: MIN_TOUCH_SIZE,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savedPresetDelete: {
    minHeight: MIN_TOUCH_SIZE,
    paddingLeft: spacing.xs,
    paddingRight: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savedPresetDeleteGlyph: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textMuted,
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
  savePresetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  presetNameInput: {
    flex: 1,
    minWidth: 0,
  },
  savePresetButton: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savePresetButtonLabel: {
    fontSize: 14,
    fontWeight: '700',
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
  deleteButton: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 56,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.danger,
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
  formFooter: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  footerButton: {
    flex: 1,
  },
  importInputBlock: {
    gap: spacing.sm,
  },
  importHint: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.textMuted,
  },
  importTextArea: {
    minHeight: 140,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text,
  },
  importScroll: {
    maxHeight: 480,
  },
  importPreviewContent: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  importExerciseList: {
    gap: spacing.sm,
  },
  importExerciseRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  importExerciseIndex: {
    minWidth: 22,
    fontSize: 14,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  importExerciseText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  importExerciseName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  importExerciseMeta: {
    fontSize: 12,
    color: colors.textMuted,
  },
  importEmptyText: {
    fontSize: 13,
    color: colors.textMuted,
  },
  importSummaryCard: {
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  importSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  importSummaryLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  importSummaryValue: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'right',
  },
  importSummaryDetail: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
  },
  importSummaryDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.xs,
  },
  importSummaryNote: {
    marginTop: spacing.xs,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
