import { useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

/** 预设组间休息时长（秒）：1:00 ~ 5:00，每 30 秒一档，共 9 档 */
export const REST_DURATION_OPTIONS = [
  60, 90, 120, 150, 180, 210, 240, 270, 300,
] as const;

export type RestDurationOption = (typeof REST_DURATION_OPTIONS)[number];

const OPTION_HEIGHT = 52;
const VISIBLE_OPTION_COUNT = 5;
const WHEEL_HEIGHT = OPTION_HEIGHT * VISIBLE_OPTION_COUNT;
const WHEEL_EDGE_PADDING =
  ((VISIBLE_OPTION_COUNT - 1) / 2) * OPTION_HEIGHT;
const DEFAULT_OPTION_SECONDS: number = 120;

/**
 * 休息时长展示格式化：m:ss（如 60 → 1:00、90 → 1:30、45 → 0:45）。
 * 非法或负数按 0 处理。
 */
export function formatRestDurationLabel(seconds: number): string {
  const safe =
    typeof seconds === 'number' && Number.isFinite(seconds)
      ? Math.max(0, Math.round(seconds))
      : 0;
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

/** 找到与当前秒数最接近的预设档位；空值 / 非法值回落到 2:00 */
export function findNearestRestDurationOption(
  seconds: number | null | undefined
): number {
  if (seconds == null || !Number.isFinite(seconds)) {
    return DEFAULT_OPTION_SECONDS;
  }
  let nearest: number = REST_DURATION_OPTIONS[0];
  let bestDistance = Math.abs(seconds - nearest);
  for (const option of REST_DURATION_OPTIONS) {
    const distance = Math.abs(seconds - option);
    if (distance < bestDistance) {
      nearest = option;
      bestDistance = distance;
    }
  }
  return nearest;
}

function optionIndexFor(seconds: number): number {
  const index = REST_DURATION_OPTIONS.findIndex((option) => option === seconds);
  return index >= 0 ? index : 0;
}

export interface RestDurationPickerProps {
  value: number | null;
  onValueChange: (seconds: number) => void;
  accessibilityLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * 休息时长滚动选择器：触发按钮展示当前时长 + ▾，点击打开底部滚轮弹层。
 * - 弹层基于 FlatList + snapToInterval 居中高亮，支持点选 / 滑动切换；
 * - 打开时若当前值不在 9 档内，自动吸附到最近档位；
 * - 使用独立 Modal 承载，避免与外层长列表抢滚动手势。
 */
export function RestDurationPicker({
  value,
  onValueChange,
  accessibilityLabel,
  placeholder = '未设置',
  disabled = false,
  style,
  testID,
}: RestDurationPickerProps) {
  const [modalVisible, setModalVisible] = useState(false);
  const [draftSeconds, setDraftSeconds] = useState<number>(
    findNearestRestDurationOption(value)
  );
  const listRef = useRef<FlatList<number>>(null);

  const displayValue =
    value == null || !Number.isFinite(value)
      ? placeholder
      : formatRestDurationLabel(value);

  const openPicker = () => {
    if (disabled) {
      return;
    }
    setDraftSeconds(findNearestRestDurationOption(value));
    setModalVisible(true);
  };

  const closePicker = () => {
    setModalVisible(false);
  };

  const confirmSelection = () => {
    onValueChange(draftSeconds);
    setModalVisible(false);
  };

  const selectIndex = (index: number) => {
    const clamped = Math.min(
      REST_DURATION_OPTIONS.length - 1,
      Math.max(0, index)
    );
    const seconds = REST_DURATION_OPTIONS[clamped];
    setDraftSeconds(seconds);
    listRef.current?.scrollToOffset({
      offset: clamped * OPTION_HEIGHT,
      animated: true,
    });
  };

  const handleWheelScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    const offsetY = event.nativeEvent.contentOffset.y;
    const index = Math.min(
      REST_DURATION_OPTIONS.length - 1,
      Math.max(0, Math.round(offsetY / OPTION_HEIGHT))
    );
    const seconds = REST_DURATION_OPTIONS[index];
    setDraftSeconds((previous) => (previous === seconds ? previous : seconds));
  };

  const handleWheelEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    const offsetY = event.nativeEvent.contentOffset.y;
    const index = Math.min(
      REST_DURATION_OPTIONS.length - 1,
      Math.max(0, Math.round(offsetY / OPTION_HEIGHT))
    );
    const seconds = REST_DURATION_OPTIONS[index];
    setDraftSeconds(seconds);
    listRef.current?.scrollToOffset({
      offset: index * OPTION_HEIGHT,
      animated: true,
    });
  };

  const triggerAccessibilityLabel = accessibilityLabel
    ? `${accessibilityLabel}，当前 ${displayValue}`
    : `休息时长，当前 ${displayValue}`;

  return (
    <>
      <Pressable
        onPress={openPicker}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={triggerAccessibilityLabel}
        accessibilityState={{ disabled }}
        testID={testID}
        style={({ pressed }) => [
          styles.trigger,
          disabled && styles.disabled,
          pressed && !disabled && styles.pressed,
          style,
        ]}
      >
        <Text
          style={styles.triggerLabel}
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
        >
          {displayValue}
        </Text>
        <Text style={styles.triggerGlyph} maxFontSizeMultiplier={1.2}>
          ▾
        </Text>
      </Pressable>

      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={closePicker}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.backdrop}
            onPress={closePicker}
            accessibilityRole="button"
            accessibilityLabel="取消选择休息时长"
          />
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} maxFontSizeMultiplier={1.2}>
                组间休息
              </Text>
              <Text
                style={styles.sheetValue}
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                {formatRestDurationLabel(draftSeconds)}
              </Text>
            </View>

            <View style={styles.wheelWrap}>
              {modalVisible ? (
                <FlatList
                  ref={listRef}
                  data={REST_DURATION_OPTIONS}
                  keyExtractor={(item) => String(item)}
                  renderItem={({ item, index }) => {
                    const selected = item === draftSeconds;
                    return (
                      <Pressable
                        onPress={() => selectIndex(index)}
                        accessibilityRole="button"
                        accessibilityLabel={`休息 ${formatRestDurationLabel(item)}`}
                        accessibilityState={{ selected }}
                        style={({ pressed }) => [
                          styles.optionRow,
                          selected && styles.optionRowSelected,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.optionLabel,
                            selected && styles.optionLabelSelected,
                          ]}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.2}
                        >
                          {formatRestDurationLabel(item)}
                        </Text>
                      </Pressable>
                    );
                  }}
                  getItemLayout={(_data, index) => ({
                    length: OPTION_HEIGHT,
                    offset: OPTION_HEIGHT * index,
                    index,
                  })}
                  initialScrollIndex={optionIndexFor(draftSeconds)}
                  showsVerticalScrollIndicator={false}
                  snapToInterval={OPTION_HEIGHT}
                  snapToAlignment="start"
                  decelerationRate="fast"
                  disableIntervalMomentum
                  contentContainerStyle={{
                    paddingVertical: WHEEL_EDGE_PADDING,
                  }}
                  onScroll={handleWheelScroll}
                  onMomentumScrollEnd={handleWheelEnd}
                  scrollEventThrottle={16}
                  keyboardShouldPersistTaps="handled"
                  testID="rest-duration-wheel"
                />
              ) : null}
              <View
                pointerEvents="none"
                style={[
                  styles.wheelHighlight,
                  {
                    top:
                      ((VISIBLE_OPTION_COUNT - 1) / 2) * OPTION_HEIGHT,
                  },
                ]}
              />
            </View>

            <View style={styles.actions}>
              <Pressable
                onPress={closePicker}
                accessibilityRole="button"
                accessibilityLabel="取消"
                testID="rest-duration-cancel"
                style={({ pressed }) => [
                  styles.cancelButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.cancelLabel} maxFontSizeMultiplier={1.2}>
                  取消
                </Text>
              </Pressable>
              <Pressable
                onPress={confirmSelection}
                accessibilityRole="button"
                accessibilityLabel="确定"
                testID="rest-duration-confirm"
                style={({ pressed }) => [
                  styles.confirmButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.confirmLabel} maxFontSizeMultiplier={1.2}>
                  确定
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 88,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  triggerLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  triggerGlyph: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textMuted,
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.overlay,
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xl,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  sheetValue: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  wheelWrap: {
    height: WHEEL_HEIGHT,
    borderRadius: radius.lg,
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  wheelHighlight: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: OPTION_HEIGHT,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  optionRow: {
    height: OPTION_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  optionRowSelected: {
    backgroundColor: 'transparent',
  },
  optionLabel: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  optionLabelSelected: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.accent,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.md,
  },
  cancelButton: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textMuted,
  },
  confirmButton: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.surface,
  },
  pressed: {
    opacity: 0.6,
  },
  disabled: {
    opacity: 0.5,
  },
});
