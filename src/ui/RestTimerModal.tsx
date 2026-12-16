import { useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useWorkoutStore } from '../store/workoutStore';
import { formatClock } from './format';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

/** 1–5 分钟半分钟步进的 9 个倒计时预设（秒） */
export const REST_TIMER_PRESET_SECONDS = [
  60, 90, 120, 150, 180, 210, 240, 270, 300,
] as const;

/** 预设按钮文案：1:00 / 1:30 / … / 5:00 */
function formatPresetSeconds(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

/**
 * 大屏组间休息倒计时弹窗：
 * - 超大号 mm:ss 剩余时间；
 * - [-30s] [+30s] [跳过] 在现有结束时间戳上加减 / 立即清空，不重置已流逝时间；
 * - 1:00–5:00 共 9 个半分钟步进预设，点击后按本轮已休息时间连续计算剩余时长；
 * - 右上角关闭按钮返回训练页。
 */
export function RestTimerModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const remainingRestSeconds = useWorkoutStore((state) => state.remainingRestSeconds);
  const adjustRest = useWorkoutStore((state) => state.adjustRest);
  const extendRest = useWorkoutStore((state) => state.extendRest);
  const skipRest = useWorkoutStore((state) => state.skipRest);
  const setRestDuration = useWorkoutStore((state) => state.setRestDuration);

  useEffect(() => {
    if (visible && remainingRestSeconds <= 0) {
      onClose();
    }
  }, [visible, remainingRestSeconds, onClose]);

  const handleSkip = () => {
    void skipRest()
      .catch(() => undefined)
      .finally(() => onClose());
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.panel,
            {
              paddingTop: Math.max(insets.top, spacing.lg),
              paddingBottom: Math.max(insets.bottom, spacing.lg),
            },
          ]}
        >
          <View style={styles.header}>
            <Text style={styles.title}>组间休息</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="关闭大屏倒计时"
              style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
            >
              <Text style={styles.closeGlyph}>×</Text>
            </Pressable>
          </View>

          <View style={styles.clockArea}>
            <Text
              style={styles.clock}
              accessibilityLabel={`剩余 ${formatClock(remainingRestSeconds)}`}
            >
              {formatClock(remainingRestSeconds)}
            </Text>
          </View>

          <View style={styles.adjustRow}>
            <Pressable
              onPress={() => void adjustRest(-30)}
              accessibilityRole="button"
              accessibilityLabel="减少 30 秒休息"
              style={({ pressed }) => [styles.adjustButton, pressed && styles.pressed]}
            >
              <Text style={styles.adjustButtonLabel}>-30s</Text>
            </Pressable>
            <Pressable
              onPress={() => void extendRest()}
              accessibilityRole="button"
              accessibilityLabel="延长休息 30 秒"
              style={({ pressed }) => [styles.adjustButton, pressed && styles.pressed]}
            >
              <Text style={styles.adjustButtonLabel}>+30s</Text>
            </Pressable>
            <Pressable
              onPress={handleSkip}
              accessibilityRole="button"
              accessibilityLabel="跳过休息"
              style={({ pressed }) => [
                styles.adjustButton,
                styles.skipButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.adjustButtonLabel, styles.skipButtonLabel]}>跳过</Text>
            </Pressable>
          </View>

          <Text style={styles.presetsLabel}>快捷时长</Text>
          <View style={styles.presetGrid}>
            {REST_TIMER_PRESET_SECONDS.map((seconds) => {
              const label = formatPresetSeconds(seconds);
              return (
                <Pressable
                  key={seconds}
                  onPress={() => void setRestDuration(seconds)}
                  accessibilityRole="button"
                  accessibilityLabel={`设为 ${label}`}
                  style={({ pressed }) => [
                    styles.presetButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.presetButtonLabel}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.background,
  },
  panel: {
    flex: 1,
    paddingHorizontal: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  closeButton: {
    width: MIN_TOUCH_SIZE,
    height: MIN_TOUCH_SIZE,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeGlyph: {
    fontSize: 24,
    lineHeight: 26,
    fontWeight: '600',
    color: colors.textMuted,
  },
  clockArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 140,
  },
  clock: {
    fontSize: 88,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  adjustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  adjustButton: {
    flex: 1,
    minHeight: 56,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  adjustButtonLabel: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  skipButton: {
    backgroundColor: colors.rest,
    borderColor: colors.rest,
  },
  skipButtonLabel: {
    color: colors.surface,
  },
  presetsLabel: {
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textMuted,
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  presetButton: {
    flexBasis: '30%',
    flexGrow: 1,
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetButtonLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.6,
  },
});
