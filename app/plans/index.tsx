import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
import type { CustomCyclePreset, Plan, PlanDetail } from '../../src/types/domain';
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
import {
  measureCurrentlyFocusedInput,
  scrollFieldIntoView,
} from '../../src/ui/keyboardAvoidance';
import { getMuscleColor } from '../../src/ui/muscleColors';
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

/** 时间轴与追加按钮使用的单字简称 */
const CYCLE_WEEK_TYPE_SHORT_LABELS: Record<string, string> = {
  [WEEK_TYPE_IDS.strength]: '力',
  [WEEK_TYPE_IDS.endurance]: '耐',
  [WEEK_TYPE_IDS.deload]: '减',
};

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

function cycleWeekTypeShortLabel(weekTypeId: string): string {
  return CYCLE_WEEK_TYPE_SHORT_LABELS[weekTypeId] ?? cycleWeekTypeLabel(weekTypeId);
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

/** 等宽大卡：本周训练周类型 / 训练阶段共用，含禁用态防连点 */
function ChoiceCard({
  label,
  selected,
  disabled,
  busy = false,
  minHeight,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  busy?: boolean;
  minHeight: number;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const inactive = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: inactive, busy }}
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [
        styles.optionCard,
        { minHeight },
        selected && styles.optionCardSelected,
        pressed && !inactive && styles.pressed,
        inactive && styles.disabled,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={selected ? colors.surface : colors.text} />
      ) : (
        <Text
          style={[styles.optionCardLabel, selected && styles.optionCardLabelSelected]}
          numberOfLines={1}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/** 大号单选预设卡片：自定义预设右侧自带删除热区 */
function RadioCard({
  label,
  selected,
  disabled,
  onPress,
  onDelete,
  accessibilityLabel,
  deleteAccessibilityLabel,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
  onDelete?: () => void;
  accessibilityLabel?: string;
  deleteAccessibilityLabel?: string;
}) {
  return (
    <View
      style={[
        styles.presetCard,
        selected && styles.presetCardSelected,
        disabled && styles.disabled,
      ]}
    >
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityState={{ selected, disabled }}
        accessibilityLabel={accessibilityLabel ?? label}
        style={({ pressed }) => [
          styles.presetSelectArea,
          pressed && !disabled && styles.pressed,
        ]}
      >
        <Text
          style={[
            styles.presetRadioGlyph,
            selected && styles.presetRadioGlyphSelected,
          ]}
        >
          {selected ? '●' : '○'}
        </Text>
        <Text
          style={[styles.presetLabel, selected && styles.presetLabelSelected]}
          numberOfLines={2}
        >
          {label}
        </Text>
      </Pressable>
      {onDelete ? (
        <Pressable
          onPress={onDelete}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={deleteAccessibilityLabel ?? `删除${label}`}
          accessibilityState={{ disabled }}
          style={({ pressed }) => [
            styles.presetDeleteButton,
            pressed && !disabled && styles.pressed,
          ]}
        >
          <Text style={styles.presetDeleteLabel}>删除</Text>
        </Pressable>
      ) : null}
    </View>
  );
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
  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [configBusy, setConfigBusy] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [selectedCycleIndex, setSelectedCycleIndex] = useState<number | null>(null);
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
  const showUnsavedCustomChip = cycleOrderPreset === 'custom' && selectedSavedPresetId == null;
  const selectedWeekTypeId = useMemo(() => {
    const known = CYCLE_WEEK_TYPE_OPTIONS.some((item) => item.id === effectiveWeekTypeId);
    return known ? effectiveWeekTypeId : WEEK_TYPE_IDS.strength;
  }, [effectiveWeekTypeId]);
  const phaseChoice = phaseChoiceFromKind(activePhase?.kind);
  const phaseLabel = PHASE_OPTIONS.find((option) => option.key === phaseChoice)?.label ?? '未设置';

  useEffect(() => {
    if (selectedCycleIndex == null) {
      return;
    }
    if (customSequenceIds.length === 0) {
      setSelectedCycleIndex(null);
      return;
    }
    if (selectedCycleIndex >= customSequenceIds.length) {
      setSelectedCycleIndex(customSequenceIds.length - 1);
    }
  }, [customSequenceIds.length, selectedCycleIndex]);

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

  const handleOpenSettings = () => {
    setSelectedCycleIndex(null);
    setSettingsVisible(true);
  };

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
    void runConfigAction(`cycleStep:remove:${index}`, async () => {
      await setCycleSequence(next);
      setSelectedCycleIndex((prev) => {
        if (prev == null) {
          return null;
        }
        if (next.length === 0) {
          return null;
        }
        if (prev === index) {
          return Math.min(index, next.length - 1);
        }
        return prev > index ? prev - 1 : prev;
      });
    });
  };

  const handleMoveCycleStep = (delta: -1 | 1) => {
    if (selectedCycleIndex == null) {
      return;
    }
    const target = selectedCycleIndex + delta;
    if (target < 0 || target >= customSequenceIds.length) {
      return;
    }
    const next = [...customSequenceIds];
    const moved = next[selectedCycleIndex];
    next[selectedCycleIndex] = next[target];
    next[target] = moved;
    const nextSelected = target;
    void runConfigAction(`cycleStep:move:${selectedCycleIndex}`, async () => {
      await setCycleSequence(next);
      setSelectedCycleIndex(nextSelected);
    });
  };

  const handleSwitchSelectedCycleStep = () => {
    if (selectedCycleIndex == null) {
      return;
    }
    const currentId = customSequenceIds[selectedCycleIndex];
    const optionIndex = CYCLE_WEEK_TYPE_OPTIONS.findIndex((item) => item.id === currentId);
    const nextOption =
      CYCLE_WEEK_TYPE_OPTIONS[(optionIndex + 1) % CYCLE_WEEK_TYPE_OPTIONS.length];
    const next = customSequenceIds.map((id, index) =>
      index === selectedCycleIndex ? nextOption.id : id
    );
    void runConfigAction(`cycleStep:switch:${selectedCycleIndex}`, async () => {
      await setCycleSequence(next);
    });
  };

  const handleClearCycleSteps = () => {
    if (customSequenceIds.length === 0) {
      return;
    }
    void runConfigAction('cycleStep:clear', () => setCycleSequence([]));
  };

  const confirmClearCycleSteps = () => {
    if (configBusy != null || customSequenceIds.length === 0) {
      return;
    }
    Alert.alert(
      '清空循环',
      '确定清空当前循环顺序吗？已保存的自定义预设不会被删除。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '清空',
          style: 'destructive',
          onPress: () => handleClearCycleSteps(),
        },
      ]
    );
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

  const confirmDeletePreset = (preset: CustomCyclePreset) => {
    if (configBusy != null) {
      return;
    }
    Alert.alert(
      '删除自定义预设',
      `确定删除预设「${preset.name}」吗？当前循环顺序不会被修改。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => handleDeletePreset(preset),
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
            onPress={handleOpenSettings}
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

      <SheetModal
        visible={settingsVisible}
        title="周期设置"
        onClose={() => setSettingsVisible(false)}
        footer={
          <PrimaryButton
            label="完成"
            onPress={() => setSettingsVisible(false)}
            accessibilityLabel="完成周期设置"
          />
        }
      >
        <ScrollView
          style={styles.settingsScroll}
          contentContainerStyle={styles.settingsContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <View style={styles.settingBlock}>
            <Text style={styles.settingTitle}>周期模式</Text>
            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={styles.switchTitle}>开启周期模式</Text>
                <Text style={styles.settingHint}>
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
          </View>

          {cycleModeEnabled ? (
            <>
              <View style={styles.settingBlock}>
                <Text style={styles.settingTitle}>本周训练周类型</Text>
                <View style={styles.equalCardsRow}>
                  {CYCLE_WEEK_TYPE_OPTIONS.map((option) => (
                    <ChoiceCard
                      key={option.id}
                      label={option.label}
                      minHeight={56}
                      selected={selectedWeekTypeId === option.id}
                      disabled={configBusy != null}
                      busy={configBusy === `weekType:${option.id}`}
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
              </View>

              <View style={styles.settingBlock}>
                <Text style={styles.settingTitle}>循环顺序</Text>
                <View style={styles.presetList}>
                  {CYCLE_ORDER_OPTIONS.map((option) => (
                    <RadioCard
                      key={option.key}
                      label={option.label}
                      selected={cycleOrderPreset === option.key}
                      disabled={configBusy != null}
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
                    return (
                      <RadioCard
                        key={preset.id}
                        label={preset.name}
                        selected={selected}
                        disabled={configBusy != null}
                        accessibilityLabel={`周期顺序：${preset.name}`}
                        onPress={() => {
                          if (selected) {
                            return;
                          }
                          // 仅切换当前周期顺序，已保存的自定义预设列表保持不变
                          void runConfigAction(`cyclePreset:${preset.id}`, () =>
                            setCycleSequence([...preset.sequence])
                          );
                        }}
                        onDelete={() => confirmDeletePreset(preset)}
                        deleteAccessibilityLabel={`删除自定义预设：${preset.name}`}
                      />
                    );
                  })}
                  {showUnsavedCustomChip ? (
                    <View
                      style={styles.unsavedPresetCard}
                      accessibilityLabel="周期顺序：自定义循环（未保存）"
                    >
                      <Text style={styles.presetRadioGlyphSelected}>●</Text>
                      <Text style={[styles.presetLabel, styles.presetLabelSelected]}>
                        自定义循环（未保存）
                      </Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.timelineLabel}>循环时间轴</Text>
                {customSequenceIds.length === 0 ? (
                  <Text style={styles.settingHint}>还没有循环步骤，点下方按钮追加</Text>
                ) : (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.timelineRow}
                  >
                    {customSequenceIds.map((weekTypeId, index) => {
                      const selected = selectedCycleIndex === index;
                      const isCurrentWeek = index === safeCycleIndex;
                      return (
                        <View
                          key={`${weekTypeId}-${index}`}
                          style={styles.timelineItem}
                        >
                          <Pressable
                            onPress={() => setSelectedCycleIndex(index)}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            accessibilityLabel={`第${index + 1}周 ${cycleWeekTypeLabel(
                              weekTypeId
                            )}${isCurrentWeek ? '（本周）' : ''}`}
                            style={({ pressed }) => [
                              styles.timelinePill,
                              selected && styles.timelinePillSelected,
                              isCurrentWeek && styles.timelinePillCurrent,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text
                              style={[
                                styles.timelinePillLabel,
                                selected && styles.timelinePillLabelSelected,
                              ]}
                            >
                              第{index + 1}周 {cycleWeekTypeShortLabel(weekTypeId)}
                            </Text>
                            {isCurrentWeek ? (
                              <Text
                                style={[
                                  styles.timelineCurrentBadge,
                                  selected && styles.timelineCurrentBadgeSelected,
                                ]}
                              >
                                本周
                              </Text>
                            ) : null}
                          </Pressable>
                          {index < customSequenceIds.length - 1 ? (
                            <Text style={styles.timelineArrow}>→</Text>
                          ) : null}
                        </View>
                      );
                    })}
                    <Text style={styles.timelineLoop}>↻ 循环</Text>
                  </ScrollView>
                )}

                {selectedCycleIndex != null &&
                selectedCycleIndex < customSequenceIds.length ? (
                  <View style={styles.timelineActionBar}>
                    <Text style={styles.timelineActionTitle}>
                      第{selectedCycleIndex + 1}周 ·{' '}
                      {cycleWeekTypeLabel(customSequenceIds[selectedCycleIndex])}
                    </Text>
                    <View style={styles.timelineActionRow}>
                      <Pressable
                        onPress={handleSwitchSelectedCycleStep}
                        disabled={configBusy != null}
                        accessibilityRole="button"
                        accessibilityLabel="切换所选周的周类型"
                        accessibilityState={{ disabled: configBusy != null }}
                        style={({ pressed }) => [
                          styles.timelineActionButton,
                          configBusy != null && styles.disabled,
                          pressed && configBusy == null && styles.pressed,
                        ]}
                      >
                        <Text style={styles.timelineActionLabel}>切换类型</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => handleMoveCycleStep(-1)}
                        disabled={configBusy != null || selectedCycleIndex === 0}
                        accessibilityRole="button"
                        accessibilityLabel="前移所选周"
                        accessibilityState={{
                          disabled: configBusy != null || selectedCycleIndex === 0,
                        }}
                        style={({ pressed }) => [
                          styles.timelineActionButton,
                          (configBusy != null || selectedCycleIndex === 0) &&
                            styles.disabled,
                          pressed &&
                            configBusy == null &&
                            selectedCycleIndex !== 0 &&
                            styles.pressed,
                        ]}
                      >
                        <Text style={styles.timelineActionLabel}>← 前移</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => handleMoveCycleStep(1)}
                        disabled={
                          configBusy != null ||
                          selectedCycleIndex === customSequenceIds.length - 1
                        }
                        accessibilityRole="button"
                        accessibilityLabel="后移所选周"
                        accessibilityState={{
                          disabled:
                            configBusy != null ||
                            selectedCycleIndex === customSequenceIds.length - 1,
                        }}
                        style={({ pressed }) => [
                          styles.timelineActionButton,
                          (configBusy != null ||
                            selectedCycleIndex === customSequenceIds.length - 1) &&
                            styles.disabled,
                          pressed &&
                            configBusy == null &&
                            selectedCycleIndex !== customSequenceIds.length - 1 &&
                            styles.pressed,
                        ]}
                      >
                        <Text style={styles.timelineActionLabel}>后移 →</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => handleRemoveCycleStep(selectedCycleIndex)}
                        disabled={configBusy != null}
                        accessibilityRole="button"
                        accessibilityLabel="移除所选周"
                        accessibilityState={{ disabled: configBusy != null }}
                        style={({ pressed }) => [
                          styles.timelineActionButton,
                          styles.timelineActionButtonDanger,
                          configBusy != null && styles.disabled,
                          pressed && configBusy == null && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.timelineActionLabel,
                            styles.timelineActionLabelDanger,
                          ]}
                        >
                          移除本周
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                <View style={styles.appendRow}>
                  {CYCLE_WEEK_TYPE_OPTIONS.map((option) => (
                    <Pressable
                      key={`add-${option.id}`}
                      onPress={() => handleAppendCycleStep(option.id)}
                      disabled={configBusy != null}
                      accessibilityRole="button"
                      accessibilityLabel={`追加${option.label}`}
                      accessibilityState={{ disabled: configBusy != null }}
                      style={({ pressed }) => [
                        styles.appendButton,
                        configBusy != null && styles.disabled,
                        pressed && configBusy == null && styles.pressed,
                      ]}
                    >
                      <Text style={styles.appendButtonLabel}>
                        + {cycleWeekTypeShortLabel(option.id)}
                      </Text>
                    </Pressable>
                  ))}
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
                    accessibilityLabel="存为预设"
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
                    <Text style={styles.savePresetButtonLabel}>存为预设</Text>
                  </Pressable>
                </View>

                <Pressable
                  onPress={confirmClearCycleSteps}
                  disabled={configBusy != null || customSequenceIds.length === 0}
                  accessibilityRole="button"
                  accessibilityLabel="清空循环"
                  accessibilityState={{
                    disabled: configBusy != null || customSequenceIds.length === 0,
                  }}
                  style={({ pressed }) => [
                    styles.clearCycleButton,
                    (configBusy != null || customSequenceIds.length === 0) &&
                      styles.disabled,
                    pressed &&
                      configBusy == null &&
                      customSequenceIds.length > 0 &&
                      styles.pressed,
                  ]}
                >
                  <Text style={styles.clearCycleButtonLabel}>清空循环</Text>
                </Pressable>
              </View>
            </>
          ) : null}

          <View style={styles.settingBlock}>
            <Text style={styles.settingTitle}>训练阶段</Text>
            <View style={styles.equalCardsRow}>
              {PHASE_OPTIONS.map((option) => (
                <ChoiceCard
                  key={option.key}
                  label={option.label}
                  minHeight={52}
                  selected={phaseChoice === option.key}
                  disabled={configBusy != null}
                  busy={configBusy === `phase:${option.key}`}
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
            <Text style={styles.settingHint}>
              仅影响渐进提示文案，与训练周类型相互独立
            </Text>
          </View>
        </ScrollView>
      </SheetModal>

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
  settingsScroll: {
    maxHeight: 500,
  },
  settingsContent: {
    gap: spacing.lg,
    paddingBottom: spacing.md,
  },
  settingBlock: {
    gap: spacing.sm,
  },
  settingTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  settingHint: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textMuted,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  switchText: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  switchTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
  },
  equalCardsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  optionCard: {
    flex: 1,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionCardSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  optionCardLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  optionCardLabelSelected: {
    color: colors.surface,
  },
  presetList: {
    gap: spacing.sm,
  },
  presetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  presetCardSelected: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  presetSelectArea: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 56,
    paddingHorizontal: spacing.md,
  },
  presetRadioGlyph: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.textMuted,
  },
  presetRadioGlyphSelected: {
    color: colors.accent,
  },
  presetLabel: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  presetLabelSelected: {
    color: colors.accent,
  },
  presetDeleteButton: {
    alignSelf: 'stretch',
    minWidth: 64,
    minHeight: 56,
    paddingHorizontal: spacing.sm,
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetDeleteLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.danger,
  },
  unsavedPresetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 56,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  timelineLabel: {
    marginTop: spacing.xs,
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  timelineItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  timelinePill: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  timelinePillSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  timelinePillCurrent: {
    borderColor: colors.accent,
  },
  timelinePillLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  timelinePillLabelSelected: {
    color: colors.surface,
  },
  timelineCurrentBadge: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '800',
    color: colors.accent,
  },
  timelineCurrentBadgeSelected: {
    color: colors.surface,
  },
  timelineArrow: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textMuted,
  },
  timelineLoop: {
    marginLeft: spacing.xs,
    fontSize: 15,
    fontWeight: '800',
    color: colors.accent,
  },
  timelineActionBar: {
    gap: spacing.sm,
    marginTop: spacing.xs,
    padding: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  timelineActionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  timelineActionRow: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  timelineActionButton: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineActionButtonDanger: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerSoft,
  },
  timelineActionLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  timelineActionLabelDanger: {
    color: colors.danger,
  },
  appendRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  appendButton: {
    flex: 1,
    minHeight: 52,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appendButtonLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.accent,
  },
  savePresetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  presetNameInput: {
    flex: 1,
    minWidth: 0,
  },
  savePresetButton: {
    minHeight: 52,
    minWidth: 104,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savePresetButtonLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.surface,
  },
  clearCycleButton: {
    minHeight: 50,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearCycleButtonLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.danger,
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
