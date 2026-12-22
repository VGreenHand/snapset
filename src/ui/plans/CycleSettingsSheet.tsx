import { useEffect, useState } from 'react';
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

import { WEEK_TYPE_IDS } from '../../db/schema';
import type { SelectablePhaseKind } from '../../db/repositories/cycleRepo';
import type { CustomCyclePreset } from '../../types/domain';
import { PrimaryButton, SheetModal } from '../components';
import { colors, radius, spacing } from '../theme';

/** 周期顺序：不自动推进 / 力→耐→力→耐→减 快捷预设，或用户自定义循环（ADR 0001:13） */
export type ClickableCycleOrderPreset =
  | 'none'
  | 'strength-endurance-strength-endurance-deload';
export type CycleOrderPreset = ClickableCycleOrderPreset | 'custom';

export const CYCLE_ORDER_OPTIONS: readonly {
  key: ClickableCycleOrderPreset;
  label: string;
}[] = [
  { key: 'none', label: '不自动推进' },
  {
    key: 'strength-endurance-strength-endurance-deload',
    label: '力→耐→力→耐→减',
  },
];

export const CYCLE_ORDER_SEQUENCE_IDS: Record<
  ClickableCycleOrderPreset,
  readonly string[]
> = {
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
export const CYCLE_WEEK_TYPE_OPTIONS: readonly { id: string; label: string }[] = [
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
export type PhaseChoice = SelectablePhaseKind | 'none';

export const PHASE_OPTIONS: readonly { key: PhaseChoice; label: string }[] = [
  { key: 'none', label: '未设置' },
  { key: 'bodybuilding', label: '增肌期' },
  { key: 'cutting', label: '减脂期' },
];

export function phaseChoiceFromKind(
  kind: string | null | undefined
): PhaseChoice {
  if (kind === 'bodybuilding' || kind === 'cutting') {
    return kind;
  }
  return 'none';
}

export function cycleOrderPresetFromSequence(
  sequenceIds: readonly string[]
): CycleOrderPreset {
  const cleaned = sequenceIds.filter((id) => id.trim().length > 0);
  if (cleaned.length === 0) {
    return 'none';
  }
  const preset =
    CYCLE_ORDER_SEQUENCE_IDS['strength-endurance-strength-endurance-deload'];
  if (
    cleaned.length === preset.length &&
    cleaned.every((id, index) => id === preset[index])
  ) {
    return 'strength-endurance-strength-endurance-deload';
  }
  return 'custom';
}

export function cycleWeekTypeLabel(weekTypeId: string): string {
  return (
    CYCLE_WEEK_TYPE_OPTIONS.find((item) => item.id === weekTypeId)?.label ??
    weekTypeId
  );
}

export function cycleWeekTypeShortLabel(weekTypeId: string): string {
  return (
    CYCLE_WEEK_TYPE_SHORT_LABELS[weekTypeId] ?? cycleWeekTypeLabel(weekTypeId)
  );
}

export function sameCycleSequence(
  left: readonly string[],
  right: readonly string[]
): boolean {
  const leftIds = left.filter((id) => id.trim().length > 0);
  const rightIds = right.filter((id) => id.trim().length > 0);
  return (
    leftIds.length === rightIds.length &&
    leftIds.every((id, index) => id === rightIds[index])
  );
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
          style={[
            styles.optionCardLabel,
            selected && styles.optionCardLabelSelected,
          ]}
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

export interface CycleSettingsSheetProps {
  visible: boolean;
  onClose: () => void;
  cycleModeEnabled: boolean;
  customSequenceIds: string[];
  safeCycleIndex: number;
  selectedWeekTypeId: string;
  cycleOrderPreset: CycleOrderPreset;
  showUnsavedCustomChip: boolean;
  customCyclePresets: CustomCyclePreset[];
  phaseChoice: PhaseChoice;
  setCycleModeEnabled: (enabled: boolean) => Promise<void>;
  selectWeekTypeForCurrentWeek: (weekTypeId: string) => Promise<void>;
  setCycleSequence: (weekTypeIds: string[]) => Promise<void>;
  saveCustomCyclePreset: (
    name: string,
    sequence: string[]
  ) => Promise<CustomCyclePreset>;
  deleteCustomCyclePreset: (id: string) => Promise<void>;
  setTrainingPhaseKind: (
    kind: SelectablePhaseKind | null
  ) => Promise<unknown>;
}

/** 周期模式、循环顺序预设与训练阶段配置底部弹层 */
export function CycleSettingsSheet({
  visible,
  onClose,
  cycleModeEnabled,
  customSequenceIds,
  safeCycleIndex,
  selectedWeekTypeId,
  cycleOrderPreset,
  showUnsavedCustomChip,
  customCyclePresets,
  phaseChoice,
  setCycleModeEnabled,
  selectWeekTypeForCurrentWeek,
  setCycleSequence,
  saveCustomCyclePreset,
  deleteCustomCyclePreset,
  setTrainingPhaseKind,
}: CycleSettingsSheetProps) {
  const [configBusy, setConfigBusy] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [selectedCycleIndex, setSelectedCycleIndex] = useState<number | null>(
    null
  );

  useEffect(() => {
    if (visible) {
      setSelectedCycleIndex(null);
    }
  }, [visible]);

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
    const optionIndex = CYCLE_WEEK_TYPE_OPTIONS.findIndex(
      (item) => item.id === currentId
    );
    const nextOption =
      CYCLE_WEEK_TYPE_OPTIONS[
        (optionIndex + 1) % CYCLE_WEEK_TYPE_OPTIONS.length
      ];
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

  return (
    <SheetModal
      visible={visible}
      title="周期设置"
      onClose={onClose}
      footer={
        <PrimaryButton
          label="完成"
          onPress={onClose}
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
                void runConfigAction('cycleMode', () =>
                  setCycleModeEnabled(value)
                );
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
                        setCycleSequence([
                          ...CYCLE_ORDER_SEQUENCE_IDS[option.key],
                        ])
                      );
                    }}
                  />
                ))}
                {customCyclePresets.map((preset) => {
                  const selected = sameCycleSequence(
                    customSequenceIds,
                    preset.sequence
                  );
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
                        void runConfigAction(
                          `cyclePreset:${preset.id}`,
                          () => setCycleSequence([...preset.sequence])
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
                    <Text
                      style={[styles.presetLabel, styles.presetLabelSelected]}
                    >
                      自定义循环（未保存）
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text style={styles.timelineLabel}>循环时间轴</Text>
              {customSequenceIds.length === 0 ? (
                <Text style={styles.settingHint}>
                  还没有循环步骤，点下方按钮追加
                </Text>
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
                        disabled:
                          configBusy != null || selectedCycleIndex === 0,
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
                  disabled={
                    configBusy != null || customSequenceIds.length === 0
                  }
                  accessibilityRole="button"
                  accessibilityLabel="存为预设"
                  accessibilityState={{
                    disabled:
                      configBusy != null || customSequenceIds.length === 0,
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
                  disabled:
                    configBusy != null || customSequenceIds.length === 0,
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
  );
}

const styles = StyleSheet.create({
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
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
