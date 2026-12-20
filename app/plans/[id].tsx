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
  type TextInputInstance,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { exportPlanTemplate } from '../../src/db/repositories/templateShareRepo';
import { WEEK_TYPE_IDS } from '../../src/db/schema';
import { useWorkoutStore } from '../../src/store/workoutStore';
import type {
  MuscleGroup,
  PlanDetail,
  PlanExerciseItem,
  TrackingType,
} from '../../src/types/domain';
import { ExerciseFilterBar } from '../../src/ui/ExerciseFilterBar';
import { RestDurationPicker } from '../../src/ui/RestDurationPicker';
import {
  measureCurrentlyFocusedInput,
  scrollFieldIntoView,
} from '../../src/ui/keyboardAvoidance';
import {
  ChipRow,
  EmptyState,
  PrimaryButton,
  Screen,
  SecondaryButton,
  SheetModal,
  Tag,
  TopBar,
} from '../../src/ui/components';
import {
  filterExercises,
  MUSCLE_GROUPS,
  trackingTypeLabel,
  type MuscleFilter,
} from '../../src/ui/format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '../../src/ui/theme';

/** 周期模式开启时可切换的训练周类型（不含内置 plain） */
const CYCLE_WEEK_TYPES: readonly { id: string; label: string }[] = [
  { id: WEEK_TYPE_IDS.strength, label: '力量周' },
  { id: WEEK_TYPE_IDS.endurance, label: '耐力周' },
  { id: WEEK_TYPE_IDS.deload, label: '减载周' },
];

const TRACKING_OPTIONS: readonly TrackingType[] = [
  'weight_reps',
  'duration',
  'assist_reps',
];

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 目标组数 / 目标次数(秒数) / 休息秒数的合并快照 */
interface TargetValues {
  targetSets: number | null;
  targetReps: number | null;
  restSeconds: number | null;
}

function targetValuesFromItem(item: PlanExerciseItem, weekTypeId: string): TargetValues {
  const target = item.targetsByWeekType[weekTypeId];
  return {
    targetSets: target?.targetSets ?? null,
    targetReps: target?.targetReps ?? null,
    restSeconds: target?.restSeconds ?? null,
  };
}

/** 动作卡标签：肌群 / 记录方式 / 单侧，大字高对比 */
function ItemTag({ label, accent = false }: { label: string; accent?: boolean }) {
  return (
    <View style={[styles.itemTagBadge, accent && styles.itemTagBadgeAccent]}>
      <Text style={[styles.itemTagText, accent && styles.itemTagTextAccent]}>{label}</Text>
    </View>
  );
}

/** 适老化大号数字输入：保留输入草稿，失焦后对齐最新外部值 */
function PlanTargetField({
  value,
  onValueChange,
  accessibilityLabel,
  onFocus,
}: {
  value: number | null;
  onValueChange: (value: number | null) => void;
  accessibilityLabel: string;
  /** 聚焦时上报输入框屏幕 Y 坐标，供页面滚动避让键盘 */
  onFocus?: (windowY: number | null) => void;
}) {
  const [focused, setFocused] = useState(false);
  const focusedRef = useRef(false);
  const inputRef = useRef<TextInputInstance>(null);
  const [draft, setDraft] = useState(value == null ? '' : String(value));
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value == null ? '' : String(value));
    }
  }, [value]);

  return (
    <View style={[styles.targetFieldBox, focused && styles.targetFieldFocused]}>
      <TextInput
        ref={inputRef}
        value={draft}
        onChangeText={(text) => {
          const cleaned = text.replace(/[^\d]/g, '');
          setDraft(cleaned);
          if (cleaned.trim() === '') {
            onValueChange(null);
            return;
          }
          const parsed = Number(cleaned);
          onValueChange(Number.isFinite(parsed) ? Math.round(parsed) : null);
        }}
        onFocus={() => {
          focusedRef.current = true;
          setFocused(true);
          if (onFocus) {
            const input = inputRef.current;
            if (input && typeof input.measureInWindow === 'function') {
              input.measureInWindow((_x: number, y: number) => onFocus(y));
            } else {
              onFocus(null);
            }
          }
        }}
        onBlur={() => {
          focusedRef.current = false;
          setFocused(false);
          const latest = valueRef.current;
          setDraft(latest == null ? '' : String(latest));
        }}
        keyboardType="number-pad"
        inputMode="numeric"
        selectTextOnFocus
        placeholder="—"
        placeholderTextColor={colors.textFaint}
        accessibilityLabel={accessibilityLabel}
        style={styles.targetFieldInput}
      />
    </View>
  );
}

function buildTemplateFileName(planId: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `snapset-template-${planId.slice(0, 8)}-${stamp}.json`;
}

/**
 * 训练计划详情：一份共享动作清单 + 按训练周类型正交的目标组数 / 次数（秒数）/ 休息秒。
 * 训练计划模板不存任何重量字段；重量在开练时按同次数历史自动带出（ADR 0001:14-16）。
 */
export default function PlanDetailScreen() {
  const params = useLocalSearchParams();
  const rawId = params.id;
  const planId = typeof rawId === 'string' ? rawId : rawId?.[0];
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const initialized = useWorkoutStore((state) => state.initialized);
  const exercises = useWorkoutStore((state) => state.exercises);
  const weekTypes = useWorkoutStore((state) => state.weekTypes);
  const cycleSettings = useWorkoutStore((state) => state.cycleSettings);
  const effectiveWeekTypeId = useWorkoutStore((state) => state.effectiveWeekTypeId);
  const activeSession = useWorkoutStore((state) => state.activeSession);

  const bootstrap = useWorkoutStore((state) => state.bootstrap);
  const loadPlanDetail = useWorkoutStore((state) => state.loadPlanDetail);
  const updatePlanInfo = useWorkoutStore((state) => state.updatePlanInfo);
  const archivePlan = useWorkoutStore((state) => state.archivePlan);
  const deletePlan = useWorkoutStore((state) => state.deletePlan);
  const createCustomExercise = useWorkoutStore((state) => state.createCustomExercise);
  const addExerciseToPlan = useWorkoutStore((state) => state.addExerciseToPlan);
  const removeExerciseFromPlan = useWorkoutStore((state) => state.removeExerciseFromPlan);
  const reorderExercisesInPlan = useWorkoutStore((state) => state.reorderExercisesInPlan);
  const savePlanTarget = useWorkoutStore((state) => state.savePlanTarget);
  const startWorkoutFromPlan = useWorkoutStore((state) => state.startWorkoutFromPlan);
  const setCurrentWeekType = useWorkoutStore((state) => state.setCurrentWeekType);

  const [detail, setDetail] = useState<PlanDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const detailRef = useRef<PlanDetail | null>(null);
  detailRef.current = detail;
  const [pendingTargets, setPendingTargets] = useState<Record<string, TargetValues>>({});
  const pendingTargetsRef = useRef<Record<string, TargetValues>>({});
  const targetSaveChainsRef = useRef<Record<string, Promise<void>>>({});

  const [selectedWeekTypeId, setSelectedWeekTypeId] = useState<string>(WEEK_TYPE_IDS.plain);

  const [pickerVisible, setPickerVisible] = useState(false);
  const [query, setQuery] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleFilter>('全部');
  const [addingExerciseId, setAddingExerciseId] = useState<string | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [pickerMode, setPickerMode] = useState<'list' | 'create'>('list');
  const [newExerciseName, setNewExerciseName] = useState('');
  const [newExerciseMuscleGroup, setNewExerciseMuscleGroup] =
    useState<MuscleGroup>('胸');
  const [newExerciseTrackingType, setNewExerciseTrackingType] =
    useState<TrackingType>('weight_reps');
  const [newExerciseUnilateral, setNewExerciseUnilateral] = useState(false);
  const [creatingExercise, setCreatingExercise] = useState(false);

  const [renameVisible, setRenameVisible] = useState(false);
  const [renameName, setRenameName] = useState('');
  const [renameNote, setRenameNote] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [itemBusyKey, setItemBusyKey] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollOffsetRef = useRef(0);
  const keyboardHeightRef = useRef(0);
  const lastFocusedWindowYRef = useRef<number | null>(null);
  const anyModalOpenRef = useRef(false);

  const [shareVisible, setShareVisible] = useState(false);
  const [shareBusy, setShareBusy] = useState<'file' | 'clipboard' | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  const refresh = useCallback(
    async (targetPlanId: string) => {
      try {
        const loadedDetail = await loadPlanDetail(targetPlanId);
        setDetail(loadedDetail);
        setLoadError(loadedDetail ? null : '训练计划不存在或已删除。');
      } catch {
        setLoadError('读取训练计划失败，请稍后重试。');
      } finally {
        setLoaded(true);
      }
    },
    [loadPlanDetail]
  );

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const anyModalOpen = pickerVisible || renameVisible || shareVisible;
  useEffect(() => {
    anyModalOpenRef.current = anyModalOpen;
    if (anyModalOpen) {
      keyboardHeightRef.current = 0;
      setKeyboardHeight(0);
      lastFocusedWindowYRef.current = null;
    }
  }, [anyModalOpen]);

  // 监听键盘弹出 / 收起：仅在无弹层打开时为计划详情滚动区追加底部留白，并把输入框滚入可视区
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

  const handleFieldFocus = useCallback((windowY: number | null) => {
    if (anyModalOpenRef.current) {
      return;
    }
    lastFocusedWindowYRef.current = windowY;
    // 键盘尚未弹出时仅记录位置，等待 keyboardDidShow 统一滚动一次，避免二次叠加滑过头
    if (keyboardHeightRef.current <= 0) {
      return;
    }
    scrollFieldIntoView({
      scrollRef,
      offsetY: scrollOffsetRef.current,
      windowY,
      keyboardHeight: keyboardHeightRef.current,
      topRatio: 0.25,
    });
  }, []);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
    },
    []
  );

  useEffect(() => {
    if (!planId) {
      setLoaded(true);
      setLoadError('缺少训练计划编号。');
      return;
    }
    void refresh(planId);
  }, [planId, refresh]);

  // 从开练页返回时重新读取，避免看到过期数据
  useFocusEffect(
    useCallback(() => {
      if (planId) {
        void refresh(planId);
      }
    }, [planId, refresh])
  );

  // 周期模式关闭：统一编辑 plain（不分周）；开启：默认选中本周生效的训练周类型
  const cycleModeEnabled = cycleSettings.cycleModeEnabled;
  const weekTypeSelectionAppliedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!cycleModeEnabled) {
      if (selectedWeekTypeId !== WEEK_TYPE_IDS.plain) {
        setSelectedWeekTypeId(WEEK_TYPE_IDS.plain);
      }
      weekTypeSelectionAppliedRef.current = null;
      return;
    }
    if (weekTypeSelectionAppliedRef.current === effectiveWeekTypeId) {
      return;
    }
    const known = CYCLE_WEEK_TYPES.some((item) => item.id === effectiveWeekTypeId);
    setSelectedWeekTypeId(known ? effectiveWeekTypeId : WEEK_TYPE_IDS.strength);
    weekTypeSelectionAppliedRef.current = effectiveWeekTypeId;
  }, [cycleModeEnabled, effectiveWeekTypeId, selectedWeekTypeId]);

  const activeWeekTypeId = cycleModeEnabled ? selectedWeekTypeId : WEEK_TYPE_IDS.plain;
  const selectedWeekTypeLabel = cycleModeEnabled
    ? weekTypes.find((item) => item.id === selectedWeekTypeId)?.name ??
      CYCLE_WEEK_TYPES.find((item) => item.id === selectedWeekTypeId)?.label ??
      null
    : null;
  const startButtonLabel = selectedWeekTypeLabel
    ? `开始训练（${selectedWeekTypeLabel}）`
    : '开始训练';

  useEffect(() => {
    if (pickerVisible) {
      setQuery('');
      setMuscleFilter('全部');
      setPickerError(null);
      setPickerMode('list');
      setNewExerciseName('');
      setNewExerciseMuscleGroup('胸');
      setNewExerciseTrackingType('weight_reps');
      setNewExerciseUnilateral(false);
      setCreatingExercise(false);
    }
  }, [pickerVisible]);

  const items = useMemo(() => {
    if (!detail) {
      return [];
    }
    return [...detail.items].sort(
      (a, b) => a.planExercise.position - b.planExercise.position
    );
  }, [detail]);

  const addedExerciseIds = useMemo(
    () => new Set(items.map((item) => item.exercise.id)),
    [items]
  );

  const filteredExercises = useMemo(
    () => filterExercises(exercises, query, muscleFilter),
    [exercises, muscleFilter, query]
  );

  const showFailure = (message: string) => Alert.alert('操作失败', message);

  const handleSelectWeekType = (weekTypeId: string) => {
    if (!cycleModeEnabled) {
      return;
    }
    // 切换训练周类型前先收起键盘，失焦后数字输入按最新目标值对齐显示
    Keyboard.dismiss();
    setSelectedWeekTypeId(weekTypeId);
    weekTypeSelectionAppliedRef.current = weekTypeId;
    // 详情页切换与计划列表页 / 首页共用同一份全局当前训练周类型，切完立刻生效
    void setCurrentWeekType(weekTypeId).catch(() => {
      showFailure('切换训练周类型失败，请重试。');
    });
  };

  const handleTargetChange = (
    item: PlanExerciseItem,
    patch: { targetSets?: number | null; targetReps?: number | null; restSeconds?: number | null }
  ) => {
    if (!planId) {
      return;
    }
    const weekTypeId = activeWeekTypeId;
    const planExerciseId = item.planExercise.id;
    const key = `${planExerciseId}:${weekTypeId}`;
    const latestItem = detailRef.current?.items.find(
      (candidate) => candidate.planExercise.id === planExerciseId
    );
    const base =
      pendingTargetsRef.current[key] ??
      targetValuesFromItem(latestItem ?? item, weekTypeId);
    const next: TargetValues = {
      targetSets: patch.targetSets !== undefined ? patch.targetSets : base.targetSets,
      targetReps: patch.targetReps !== undefined ? patch.targetReps : base.targetReps,
      restSeconds: patch.restSeconds !== undefined ? patch.restSeconds : base.restSeconds,
    };
    pendingTargetsRef.current = { ...pendingTargetsRef.current, [key]: next };
    setPendingTargets(pendingTargetsRef.current);

    const runSave = async () => {
      try {
        await savePlanTarget({
          planExerciseId,
          weekTypeId,
          targetSets: next.targetSets,
          targetReps: next.targetReps,
          restSeconds: next.restSeconds,
        });
      } catch {
        showFailure('保存目标失败，请重试。');
      }
      await refresh(planId);
      const latest = pendingTargetsRef.current[key];
      if (
        latest &&
        latest.targetSets === next.targetSets &&
        latest.targetReps === next.targetReps &&
        latest.restSeconds === next.restSeconds
      ) {
        const copy = { ...pendingTargetsRef.current };
        delete copy[key];
        pendingTargetsRef.current = copy;
        setPendingTargets(copy);
      }
    };
    const previous = targetSaveChainsRef.current[key] ?? Promise.resolve();
    targetSaveChainsRef.current[key] = previous.then(runSave, runSave);
  };

  const handleRemove = (item: PlanExerciseItem) => {
    if (!planId) {
      return;
    }
    Alert.alert('移除动作', `确定从训练计划中移除「${item.exercise.name}」吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '移除',
        style: 'destructive',
        onPress: () => {
          setItemBusyKey(item.planExercise.id);
          void (async () => {
            try {
              await removeExerciseFromPlan(item.planExercise.id);
            } catch {
              showFailure('移除动作失败，请重试。');
            } finally {
              await refresh(planId);
              setItemBusyKey(null);
            }
          })();
        },
      },
    ]);
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    if (!planId) {
      return;
    }
    const target = index + delta;
    if (target < 0 || target >= items.length) {
      return;
    }
    const orderedIds = items.map((item) => item.planExercise.id);
    const [moved] = orderedIds.splice(index, 1);
    orderedIds.splice(target, 0, moved);
    setItemBusyKey('reorder');
    void (async () => {
      try {
        await reorderExercisesInPlan(planId, orderedIds);
      } catch {
        showFailure('调整顺序失败，请重试。');
      } finally {
        await refresh(planId);
        setItemBusyKey(null);
      }
    })();
  };

  const handleAddExercise = async (exerciseId: string) => {
    if (!planId || addingExerciseId) {
      return;
    }
    setAddingExerciseId(exerciseId);
    setPickerError(null);
    try {
      await addExerciseToPlan(planId, exerciseId);
      setPickerVisible(false);
    } catch {
      setPickerError('添加动作失败，请重试。');
    } finally {
      await refresh(planId);
      setAddingExerciseId(null);
    }
  };

  const openCreateExerciseForm = () => {
    setNewExerciseName(query.trim());
    setNewExerciseMuscleGroup('胸');
    setNewExerciseTrackingType('weight_reps');
    setNewExerciseUnilateral(false);
    setPickerError(null);
    setPickerMode('create');
  };

  const backToPickerList = () => {
    setPickerError(null);
    setPickerMode('list');
  };

  const handleCreateExerciseAndAdd = async () => {
    if (!planId || creatingExercise || addingExerciseId) {
      return;
    }
    const name = newExerciseName.trim();
    if (name.length === 0) {
      setPickerError('请输入动作名称。');
      return;
    }
    if (exercises.some((exercise) => exercise.name === name)) {
      setPickerError('已有同名动作，请换一个名称。');
      return;
    }
    setCreatingExercise(true);
    setPickerError(null);
    try {
      const exercise = await createCustomExercise({
        name,
        muscleGroup: newExerciseMuscleGroup,
        trackingType: newExerciseTrackingType,
        isUnilateral:
          newExerciseTrackingType === 'duration' ? false : newExerciseUnilateral,
      });
      await addExerciseToPlan(planId, exercise.id);
      setPickerVisible(false);
    } catch {
      setPickerError('保存并加入训练计划失败，请重试。');
    } finally {
      await refresh(planId);
      setCreatingExercise(false);
    }
  };

  const handleOpenRename = () => {
    if (!detail) {
      return;
    }
    setRenameName(detail.plan.name);
    setRenameNote(detail.plan.note ?? '');
    setRenameError(null);
    setRenameVisible(true);
  };

  const handleRename = async () => {
    if (!planId || renaming) {
      return;
    }
    const name = renameName.trim();
    if (name.length === 0) {
      setRenameError('请先填写训练计划名称。');
      return;
    }
    setRenaming(true);
    setRenameError(null);
    try {
      const note = renameNote.trim();
      await updatePlanInfo(planId, { name, note: note.length > 0 ? note : null });
      setRenameVisible(false);
      await refresh(planId);
    } catch {
      setRenameError('保存失败，请稍后重试。');
    } finally {
      setRenaming(false);
    }
  };

  const performArchiveToggle = async (nextArchived: boolean) => {
    if (!planId || !detail || archiving) {
      return;
    }
    setArchiving(true);
    try {
      await archivePlan(planId, nextArchived);
      await refresh(planId);
    } catch {
      showFailure('归档 / 恢复失败，请重试。');
    } finally {
      setArchiving(false);
    }
  };

  const handleArchiveToggle = () => {
    if (!planId || !detail || archiving) {
      return;
    }
    if (detail.plan.isArchived) {
      // 取消归档可直接执行
      void performArchiveToggle(false);
      return;
    }
    Alert.alert(
      '归档训练计划',
      `确定归档「${detail.plan.name}」吗？归档后仍可在「已归档」中恢复。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '归档',
          style: 'destructive',
          onPress: () => void performArchiveToggle(true),
        },
      ]
    );
  };

  const handleBack = () => {
    // 先收起键盘，让数字输入失焦并按最新目标值对齐显示
    Keyboard.dismiss();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/plans');
    }
  };

  const performDelete = async () => {
    if (!planId || deleting) {
      return;
    }
    setDeleting(true);
    try {
      await deletePlan(planId);
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/plans');
      }
    } catch {
      showFailure('删除训练计划失败，请重试。');
    } finally {
      setDeleting(false);
    }
  };

  const handleDelete = () => {
    if (!planId || deleting) {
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
          onPress: () => void performDelete(),
        },
      ]
    );
  };

  const handleSave = () => {
    Keyboard.dismiss();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/plans');
    }
  };

  const handleOpenShare = () => {
    setShareError(null);
    setShareBusy(null);
    setShareVisible(true);
  };

  const handleShareTemplateFile = async () => {
    if (!planId || shareBusy != null) {
      return;
    }
    setShareBusy('file');
    setShareError(null);
    try {
      const template = await exportPlanTemplate(undefined, planId);
      const json = JSON.stringify(template, null, 2);
      const file = new File(Paths.cache, buildTemplateFileName(planId));
      file.create({ overwrite: true, intermediates: true });
      await file.write(json);
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error('当前设备不支持系统分享，无法调起保存。');
      }
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/json',
        dialogTitle: '分享训练计划模板',
        UTI: 'public.json',
      });
      setShareVisible(false);
    } catch (error) {
      setShareError(describeError(error));
    } finally {
      setShareBusy(null);
    }
  };

  const handleCopyTemplateJson = async () => {
    if (!planId || shareBusy != null) {
      return;
    }
    setShareBusy('clipboard');
    setShareError(null);
    try {
      const template = await exportPlanTemplate(undefined, planId);
      const json = JSON.stringify(template, null, 2);
      await Clipboard.setStringAsync(json);
      setShareVisible(false);
      Alert.alert('已复制模板', '训练计划模板 JSON 文本已复制到剪贴板。');
    } catch (error) {
      setShareError(describeError(error));
    } finally {
      setShareBusy(null);
    }
  };

  const handleStartWorkout = async () => {
    if (!planId || starting) {
      return;
    }
    if (activeSession) {
      // 已有进行中的训练日志：不新建第二份，提示后可跳转到当前训练
      Alert.alert('已有进行中的训练日志', '同一时间只能有一份进行中的训练日志。', [
        { text: '取消', style: 'cancel' },
        {
          text: '继续训练',
          onPress: () => router.push(`/workout/${activeSession.id}`),
        },
      ]);
      return;
    }
    setStarting(true);
    try {
      const session = await startWorkoutFromPlan(
        planId,
        cycleModeEnabled ? selectedWeekTypeId : undefined
      );
      router.push(`/workout/${session.id}`);
    } catch {
      Alert.alert('无法开始训练', '按此训练计划开练失败，请稍后重试。');
    } finally {
      setStarting(false);
    }
  };

  if (!initialized || !loaded) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>正在读取训练计划…</Text>
        </View>
      </Screen>
    );
  }

  if (!detail) {
    return (
      <Screen>
        <TopBar
          title="训练计划"
          onBack={handleBack}
        />
        <EmptyState
          title="找不到这个训练计划"
          body={loadError ?? '它可能已被删除。'}
          action={
            <PrimaryButton
              label="返回训练计划列表"
              onPress={() =>
                router.canGoBack() ? router.back() : router.replace('/plans')
              }
            />
          }
        />
      </Screen>
    );
  }

  const { plan } = detail;

  return (
    <Screen>
      <TopBar
        title={plan.name}
        subtitle={plan.isArchived ? '已归档' : plan.note?.trim() || '模板不存重量'}
        onBack={handleBack}
      />

      <View style={styles.actionBar}>
        <View style={styles.actionBarHeader}>
          <Text style={styles.autoSaveHint}>修改自动保存</Text>
          <Pressable
            onPress={handleSave}
            accessibilityRole="button"
            accessibilityLabel="完成并返回训练计划列表"
            style={({ pressed }) => [styles.saveButton, pressed && styles.pressed]}
          >
            <Text style={styles.saveButtonLabel}>完成</Text>
          </Pressable>
        </View>
        <View style={styles.actionBarChips}>
          <Pressable
            onPress={handleOpenRename}
            accessibilityRole="button"
            accessibilityLabel="改名"
            style={({ pressed }) => [styles.topBarChip, pressed && styles.pressed]}
          >
            <Text style={styles.topBarChipLabel}>改名</Text>
          </Pressable>
          <Pressable
            onPress={handleArchiveToggle}
            disabled={archiving || deleting}
            accessibilityRole="button"
            accessibilityLabel={plan.isArchived ? '恢复训练计划' : '归档训练计划'}
            accessibilityState={{ disabled: archiving || deleting, busy: archiving }}
            style={({ pressed }) => [
              styles.topBarChip,
              plan.isArchived && styles.topBarChipAccent,
              pressed && !archiving && !deleting && styles.pressed,
              (archiving || deleting) && styles.disabled,
            ]}
          >
            <Text
              style={[
                styles.topBarChipLabel,
                plan.isArchived && styles.topBarChipLabelAccent,
              ]}
            >
              {plan.isArchived ? '恢复' : '归档'}
            </Text>
          </Pressable>
          <Pressable
            onPress={handleDelete}
            disabled={deleting}
            accessibilityRole="button"
            accessibilityLabel="删除训练计划"
            accessibilityState={{ disabled: deleting, busy: deleting }}
            style={({ pressed }) => [
              styles.topBarChip,
              styles.topBarChipDanger,
              pressed && !deleting && styles.pressed,
              deleting && styles.disabled,
            ]}
          >
            <Text style={[styles.topBarChipLabel, styles.topBarChipLabelDanger]}>
              {deleting ? '…' : '删除'}
            </Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          keyboardHeight > 0 && {
            paddingBottom:
              spacing.xl + keyboardHeight + insets.bottom + 120,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        scrollEventThrottle={16}
        onScroll={handleScroll}
      >
        <Pressable
          onPress={handleOpenShare}
          accessibilityRole="button"
          accessibilityLabel="分享训练计划模板"
          style={({ pressed }) => [styles.shareEntry, pressed && styles.pressed]}
        >
          <View style={styles.shareEntryText}>
            <Text style={styles.shareEntryTitle}>分享模板</Text>
            <Text style={styles.shareEntryHint}>
              仅动作清单与目标组次 · 不含重量与个人训练记录
            </Text>
          </View>
          <Text style={styles.shareEntryGlyph}>→</Text>
        </Pressable>

        <View style={styles.weekTypeCard}>
          {cycleModeEnabled ? (
            <>
              <Text style={styles.fieldLabel}>训练周类型</Text>
              <View style={styles.segmentRow}>
                {CYCLE_WEEK_TYPES.map((option) => {
                  const selected = activeWeekTypeId === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      onPress={() => handleSelectWeekType(option.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`切换为${option.label}`}
                      style={({ pressed }) => [
                        styles.segment,
                        selected && styles.segmentSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.segmentLabel,
                          selected && styles.segmentLabelSelected,
                        ]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.weekTypeHint}>
                所有训练周类型共享同一份动作清单；模板不存重量，开练时按同次数历史继承
              </Text>
            </>
          ) : (
            <View style={styles.plainModeBanner}>
              <Text style={styles.plainModeBannerText}>
                常规模式（不分周）· 以下为默认目标组次
              </Text>
            </View>
          )}
        </View>

        {items.length === 0 ? (
          <EmptyState
            title="这份训练计划还没有动作"
            body="点下方「+ 添加动作」，把常练的动作加进清单。"
          />
        ) : (
          <View style={styles.itemList}>
            {items.map((item, index) => {
              const targetKey = `${item.planExercise.id}:${activeWeekTypeId}`;
              const target =
                pendingTargets[targetKey] ??
                targetValuesFromItem(item, activeWeekTypeId);
              const isDuration = item.exercise.trackingType === 'duration';
              const busy =
                itemBusyKey === item.planExercise.id || itemBusyKey === 'reorder';
              return (
                <View key={item.planExercise.id} style={styles.itemCard}>
                  <View style={styles.itemTitleBlock}>
                    <Text style={styles.itemName} numberOfLines={2}>
                      {item.exercise.name}
                    </Text>
                    <View style={styles.itemTags}>
                      <ItemTag label={item.exercise.muscleGroup} />
                      <ItemTag label={trackingTypeLabel(item.exercise.trackingType)} />
                      {item.exercise.isUnilateral ? <ItemTag label="单侧" accent /> : null}
                    </View>
                  </View>

                  <View style={styles.itemActions}>
                    <Pressable
                      onPress={() => handleMove(index, -1)}
                      disabled={busy || index === 0}
                      accessibilityRole="button"
                      accessibilityLabel={`上移${item.exercise.name}`}
                      accessibilityState={{ disabled: busy || index === 0 }}
                      style={({ pressed }) => [
                        styles.actionButton,
                        (busy || index === 0) && styles.disabled,
                        pressed && !busy && index !== 0 && styles.pressed,
                      ]}
                    >
                      <Text style={styles.actionButtonLabel}>↑ 上移</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => handleMove(index, 1)}
                      disabled={busy || index === items.length - 1}
                      accessibilityRole="button"
                      accessibilityLabel={`下移${item.exercise.name}`}
                      accessibilityState={{
                        disabled: busy || index === items.length - 1,
                      }}
                      style={({ pressed }) => [
                        styles.actionButton,
                        (busy || index === items.length - 1) && styles.disabled,
                        pressed &&
                          !busy &&
                          index !== items.length - 1 &&
                          styles.pressed,
                      ]}
                    >
                      <Text style={styles.actionButtonLabel}>↓ 下移</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => handleRemove(item)}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={`移除${item.exercise.name}`}
                      accessibilityState={{ disabled: busy }}
                      style={({ pressed }) => [
                        styles.actionButton,
                        styles.removeButton,
                        busy && styles.disabled,
                        pressed && !busy && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.actionButtonLabel, styles.removeButtonLabel]}>
                        {itemBusyKey === item.planExercise.id ? '…' : '移除'}
                      </Text>
                    </Pressable>
                  </View>

                  <View style={styles.targetRow}>
                    <View style={styles.targetCell}>
                      <Text style={styles.targetLabel}>目标组数</Text>
                      <PlanTargetField
                        value={target.targetSets}
                        accessibilityLabel={`${item.exercise.name} 目标组数`}
                        onValueChange={(value) =>
                          handleTargetChange(item, { targetSets: value })
                        }
                        onFocus={handleFieldFocus}
                      />
                    </View>
                    <View style={styles.targetCell}>
                      <Text style={styles.targetLabel}>
                        {isDuration ? '目标秒数' : '目标次数'}
                      </Text>
                      <PlanTargetField
                        value={target.targetReps}
                        accessibilityLabel={`${item.exercise.name} ${
                          isDuration ? '目标秒数' : '目标次数'
                        }`}
                        onValueChange={(value) =>
                          handleTargetChange(item, { targetReps: value })
                        }
                        onFocus={handleFieldFocus}
                      />
                    </View>
                    <View style={styles.targetCell}>
                      <Text style={styles.targetLabel}>组间休息</Text>
                      <RestDurationPicker
                        value={target.restSeconds}
                        placeholder="未设置"
                        accessibilityLabel={`${item.exercise.name} 组间休息`}
                        onValueChange={(seconds) =>
                          handleTargetChange(item, { restSeconds: seconds })
                        }
                        testID={`plan-rest-${item.planExercise.id}`}
                        style={styles.restPickerTrigger}
                      />
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      <View
        style={[
          styles.bottomBar,
          { paddingBottom: Math.max(insets.bottom, spacing.md) },
        ]}
      >
        <Pressable
          onPress={() => setPickerVisible(true)}
          accessibilityRole="button"
          accessibilityLabel="添加动作"
          style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
        >
          <Text style={styles.addButtonLabel}>+ 添加动作</Text>
        </Pressable>
        <PrimaryButton
          label="开始训练"
          loading={starting}
          onPress={() => void handleStartWorkout()}
          accessibilityLabel={startButtonLabel}
          style={styles.bottomBarPrimary}
        />
      </View>

      <SheetModal
        visible={pickerVisible}
        title={pickerMode === 'create' ? '新建自定义动作' : '添加动作'}
        onClose={() => setPickerVisible(false)}
        footer={
          pickerMode === 'create' ? (
            <View style={styles.formFooter}>
              <SecondaryButton
                label="返回列表"
                onPress={backToPickerList}
                accessibilityLabel="返回动作选择"
                style={styles.footerButton}
              />
              <PrimaryButton
                label="保存并加入计划"
                loading={creatingExercise}
                disabled={newExerciseName.trim().length === 0}
                onPress={() => void handleCreateExerciseAndAdd()}
                accessibilityLabel="保存并加入训练计划"
                style={styles.footerButton}
              />
            </View>
          ) : undefined
        }
      >
        {pickerMode === 'create' ? (
          <ScrollView
            style={styles.formScroll}
            contentContainerStyle={styles.form}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.formLabel}>动作名称</Text>
            <TextInput
              value={newExerciseName}
              onChangeText={setNewExerciseName}
              placeholder="例如：绳索面拉"
              placeholderTextColor={colors.textFaint}
              maxLength={30}
              autoFocus
              accessibilityLabel="动作名称"
              style={styles.input}
            />

            <Text style={styles.formLabel}>肌群</Text>
            <ChipRow
              options={MUSCLE_GROUPS}
              value={newExerciseMuscleGroup}
              onChange={setNewExerciseMuscleGroup}
            />

            <Text style={styles.formLabel}>记录方式</Text>
            <View style={styles.trackingRow}>
              {TRACKING_OPTIONS.map((option) => {
                const selected = option === newExerciseTrackingType;
                return (
                  <Pressable
                    key={option}
                    onPress={() => {
                      setNewExerciseTrackingType(option);
                      if (option === 'duration') {
                        setNewExerciseUnilateral(false);
                      }
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`记录方式：${trackingTypeLabel(option)}`}
                    style={({ pressed }) => [
                      styles.trackingOption,
                      selected && styles.trackingOptionSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.trackingLabel,
                        selected && styles.trackingLabelSelected,
                      ]}
                    >
                      {trackingTypeLabel(option)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {newExerciseTrackingType !== 'duration' ? (
              <View style={styles.switchRow}>
                <View style={styles.switchText}>
                  <Text style={styles.switchLabel}>单侧动作</Text>
                  <Text style={styles.switchHint}>
                    一个训练组包含左右两侧，次数记每侧次数。
                  </Text>
                </View>
                <Switch
                  value={newExerciseUnilateral}
                  onValueChange={setNewExerciseUnilateral}
                  trackColor={{ false: colors.border, true: colors.accent }}
                  thumbColor={colors.surface}
                  accessibilityLabel="单侧动作"
                />
              </View>
            ) : null}

            {pickerError ? <Text style={styles.errorText}>{pickerError}</Text> : null}
          </ScrollView>
        ) : (
          <>
            <Pressable
              onPress={openCreateExerciseForm}
              accessibilityRole="button"
              accessibilityLabel="新建自定义动作"
              style={({ pressed }) => [
                styles.createExerciseButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.createExerciseButtonLabel}>+ 新建动作</Text>
            </Pressable>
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
                  action={
                    <SecondaryButton
                      label="+ 新建动作"
                      onPress={openCreateExerciseForm}
                      accessibilityLabel="新建自定义动作"
                    />
                  }
                />
              ) : (
                filteredExercises.map((exercise) => {
                  const added = addedExerciseIds.has(exercise.id);
                  const busy = addingExerciseId === exercise.id;
                  return (
                    <Pressable
                      key={exercise.id}
                      onPress={() => void handleAddExercise(exercise.id)}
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
          </>
        )}
      </SheetModal>

      <SheetModal
        visible={renameVisible}
        title="修改训练计划"
        onClose={() => setRenameVisible(false)}
        footer={
          <PrimaryButton
            label="保存"
            loading={renaming}
            onPress={() => void handleRename()}
            accessibilityLabel="保存训练计划名称与备注"
          />
        }
      >
        <View style={styles.sheetForm}>
          <Text style={styles.fieldLabel}>计划名称</Text>
          <TextInput
            value={renameName}
            onChangeText={setRenameName}
            placeholder="如：胸肩日"
            placeholderTextColor={colors.textFaint}
            maxLength={40}
            accessibilityLabel="训练计划名称"
            style={styles.input}
          />
          <Text style={[styles.fieldLabel, styles.fieldLabelSpaced]}>备注（可选）</Text>
          <TextInput
            value={renameNote}
            onChangeText={setRenameNote}
            placeholder="如：周一 / 周四"
            placeholderTextColor={colors.textFaint}
            maxLength={80}
            accessibilityLabel="训练计划备注"
            style={styles.input}
          />
          {renameError ? <Text style={styles.errorText}>{renameError}</Text> : null}
        </View>
      </SheetModal>

      <SheetModal
        visible={shareVisible}
        title="分享训练计划模板"
        onClose={() => {
          if (shareBusy == null) {
            setShareVisible(false);
          }
        }}
      >
        <View style={styles.shareSheet}>
          <Text style={styles.sharePlanName}>{plan.name}</Text>
          <View style={styles.shareNotice}>
            <Text style={styles.shareNoticeText}>
              仅包含动作清单与目标组次，不含任何重量与个人训练记录
            </Text>
          </View>
          <PrimaryButton
            label="分享模板文件"
            loading={shareBusy === 'file'}
            disabled={shareBusy != null}
            onPress={() => void handleShareTemplateFile()}
            accessibilityLabel="分享模板文件"
          />
          <SecondaryButton
            label="复制模板 JSON 文本"
            loading={shareBusy === 'clipboard'}
            disabled={shareBusy != null}
            onPress={() => void handleCopyTemplateJson()}
            accessibilityLabel="复制模板 JSON 文本"
          />
          {shareError ? <Text style={styles.errorText}>{shareError}</Text> : null}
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
  actionBar: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  actionBarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  autoSaveHint: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: colors.textMuted,
  },
  actionBarChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  topBarChip: {
    minHeight: 48,
    minWidth: 64,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBarChipAccent: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentSoft,
  },
  topBarChipDanger: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerSoft,
  },
  topBarChipLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  topBarChipLabelAccent: {
    color: colors.accent,
  },
  topBarChipLabelDanger: {
    color: colors.danger,
  },
  saveButton: {
    minHeight: 48,
    minWidth: 88,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveButtonLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.surface,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    gap: spacing.lg,
  },
  weekTypeCard: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  fieldLabelSpaced: {
    marginTop: spacing.xs,
  },
  segmentRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  segment: {
    flex: 1,
    minHeight: 52,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  segmentSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  segmentLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  segmentLabelSelected: {
    color: colors.surface,
  },
  weekTypeHint: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.text,
  },
  plainModeBanner: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plainModeBannerText: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '800',
    color: colors.surface,
    textAlign: 'center',
  },
  shareEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 68,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
  },
  shareEntryText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  shareEntryTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  shareEntryHint: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
    color: colors.text,
  },
  shareEntryGlyph: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.accent,
  },
  itemList: {
    gap: spacing.md,
  },
  itemCard: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.md,
  },
  itemTitleBlock: {
    gap: spacing.sm,
  },
  itemName: {
    fontSize: 20,
    fontWeight: '800',
    lineHeight: 26,
    color: colors.text,
  },
  itemTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  itemTagBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  itemTagBadgeAccent: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentSoft,
  },
  itemTagText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  itemTagTextAccent: {
    color: colors.accent,
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  actionButton: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  removeButton: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerSoft,
  },
  removeButtonLabel: {
    color: colors.danger,
  },
  targetRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  targetCell: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  restPickerTrigger: {
    minWidth: 0,
    width: '100%',
    minHeight: 56,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.borderStrong,
  },
  targetLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  targetFieldBox: {
    minHeight: 56,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetFieldFocused: {
    borderColor: colors.accent,
  },
  targetFieldInput: {
    width: '100%',
    minHeight: 52,
    paddingVertical: 0,
    fontSize: 20,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  bottomBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.background,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
  },
  addButton: {
    flex: 1,
    minHeight: 56,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonLabel: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
  },
  bottomBarPrimary: {
    flex: 1,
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
  createExerciseButton: {
    minHeight: MIN_TOUCH_SIZE,
    marginBottom: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createExerciseButtonLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.accent,
  },
  formScroll: {
    maxHeight: 460,
  },
  form: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  formLabel: {
    marginTop: spacing.sm,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  trackingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  trackingOption: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackingOptionSelected: {
    backgroundColor: colors.text,
    borderColor: colors.text,
  },
  trackingLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
  },
  trackingLabelSelected: {
    color: colors.surface,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  switchText: {
    flex: 1,
    minWidth: 0,
  },
  switchLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  switchHint: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textMuted,
  },
  formFooter: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  footerButton: {
    flex: 1,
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
    marginTop: spacing.sm,
    fontSize: 13,
    fontWeight: '600',
    color: colors.danger,
  },
  shareSheet: {
    gap: spacing.sm,
  },
  sharePlanName: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
  },
  shareNotice: {
    marginBottom: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.warmupSoft,
    borderWidth: 1,
    borderColor: colors.warmupBorder,
  },
  shareNoticeText: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    color: colors.warmup,
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
