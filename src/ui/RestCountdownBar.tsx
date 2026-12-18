import { Pressable, StyleSheet, Text, View } from 'react-native';

import { formatClock } from './format';
import { useResponsive } from './responsive';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from './theme';

/**
 * 固定底部的组间休息倒计时条：
 * 展示剩余时间，支持打开大屏倒计时、-30s / +30s 调整与结束休息。
 * 一级动作清单页与二级动作记录页共用同一套交互与无障碍标签。
 */
export function RestCountdownBar({
  remainingSeconds,
  onOpenModal,
  onAdjust,
  onExtend,
  onEndRest,
}: {
  remainingSeconds: number;
  onOpenModal: () => void;
  onAdjust: (deltaSeconds: number) => void;
  onExtend: () => void;
  onEndRest: () => void;
}) {
  const { rf } = useResponsive();
  return (
    <View style={styles.restBar}>
      <Pressable
        onPress={onOpenModal}
        accessibilityRole="button"
        accessibilityLabel="组间休息剩余时间，点击打开大屏倒计时"
        style={({ pressed }) => [
          styles.restText,
          pressed && styles.restActionPressed,
        ]}
      >
        <Text
          style={styles.restLabel}
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
        >
          组间休息
        </Text>
        <Text
          style={[styles.restClock, { fontSize: rf(24) }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.65}
          maxFontSizeMultiplier={1.2}
        >
          {formatClock(remainingSeconds)}
        </Text>
      </Pressable>
      <Pressable
        onPress={() => onAdjust(-30)}
        accessibilityRole="button"
        accessibilityLabel="减少 30 秒休息"
        style={({ pressed }) => [
          styles.restAction,
          pressed && styles.restActionPressed,
        ]}
      >
        <Text
          style={styles.restActionLabel}
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.2}
        >
          -30s
        </Text>
      </Pressable>
      <Pressable
        onPress={onExtend}
        accessibilityRole="button"
        accessibilityLabel="延长休息 30 秒"
        style={({ pressed }) => [
          styles.restAction,
          pressed && styles.restActionPressed,
        ]}
      >
        <Text
          style={styles.restActionLabel}
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.2}
        >
          +30s
        </Text>
      </Pressable>
      <Pressable
        onPress={onEndRest}
        accessibilityRole="button"
        accessibilityLabel="结束休息"
        style={({ pressed }) => [
          styles.restAction,
          styles.restActionMuted,
          pressed && styles.restActionPressed,
        ]}
      >
        <Text
          style={[styles.restActionLabel, styles.restActionLabelMuted]}
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.2}
        >
          结束
        </Text>
      </Pressable>
      <Pressable
        onPress={onOpenModal}
        accessibilityRole="button"
        accessibilityLabel="打开大屏倒计时"
        style={({ pressed }) => [
          styles.restAction,
          styles.restScreenButton,
          pressed && styles.restActionPressed,
        ]}
      >
        <Text
          style={[styles.restActionLabel, styles.restScreenLabel]}
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.2}
        >
          大屏
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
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
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    minWidth: 0,
    paddingHorizontal: spacing.xs,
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
});
