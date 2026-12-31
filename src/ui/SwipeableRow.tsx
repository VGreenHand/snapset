import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { colors, MIN_TOUCH_SIZE } from './theme';

export interface SwipeAction {
  key: string;
  label: string;
  tone: 'accent' | 'danger';
  onPress: () => void;
  testID?: string;
}

export interface SwipeableRowProps {
  children: ReactNode;
  disabled?: boolean;
  actions: SwipeAction[];
  actionWidth?: number;
  borderRadius?: number;
}

const OPEN_THRESHOLD_PX = 32;
const DIRECTION_LOCK_PX = 8;

/**
 * 纯 RN 左滑容器（Animated + PanResponder，无额外原生依赖）：
 * - 左滑超过阈值吸附展开右侧操作栏；右滑、点击操作按钮或再次右滑收起；
 * - 仅横向位移占主导时抢占手势，保留 ScrollView 竖向滚动与 Android 边缘返回。
 */
export function SwipeableRow({
  children,
  disabled = false,
  actions,
  actionWidth = 72,
  borderRadius = 0,
}: SwipeableRowProps) {
  const maxSwipe = Math.max(0, actions.length * actionWidth);
  const translateX = useRef(new Animated.Value(0)).current;
  const isOpenRef = useRef(false);
  const startOffsetRef = useRef(0);
  const actionsOpacity =
    maxSwipe === 0
      ? 0
      : translateX.interpolate({
          inputRange: [-12, 0],
          outputRange: [1, 0],
          extrapolate: 'clamp',
        });

  useEffect(() => {
    if (disabled) {
      isOpenRef.current = false;
      translateX.setValue(0);
    }
  }, [disabled, translateX]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,
        onMoveShouldSetPanResponder: (_evt, gestureState) => {
          if (disabled || maxSwipe <= 0) {
            return false;
          }
          const { dx, dy } = gestureState;
          if (!isOpenRef.current && dx > 0) {
            return false;
          }
          return (
            Math.abs(dx) >= DIRECTION_LOCK_PX &&
            Math.abs(dx) > Math.abs(dy)
          );
        },
        onMoveShouldSetPanResponderCapture: () => false,
        onPanResponderGrant: () => {
          translateX.stopAnimation();
          startOffsetRef.current = isOpenRef.current ? -maxSwipe : 0;
        },
        onPanResponderMove: (_evt, gestureState) => {
          const next = startOffsetRef.current + gestureState.dx;
          const clamped = Math.max(-maxSwipe, Math.min(0, next));
          translateX.setValue(clamped);
        },
        onPanResponderRelease: (_evt, gestureState) => {
          const shouldOpen =
            gestureState.dx <= -OPEN_THRESHOLD_PX ||
            (isOpenRef.current && gestureState.dx < 24);
          isOpenRef.current = shouldOpen && maxSwipe > 0;
          Animated.spring(translateX, {
            toValue: isOpenRef.current ? -maxSwipe : 0,
            useNativeDriver: true,
            bounciness: 0,
            speed: 20,
          }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(translateX, {
            toValue: isOpenRef.current ? -maxSwipe : 0,
            useNativeDriver: true,
            bounciness: 0,
          }).start();
        },
        onPanResponderTerminationRequest: () => true,
      }),
    [disabled, maxSwipe, translateX]
  );

  if (disabled) {
    return <>{children}</>;
  }

  const closeRow = () => {
    isOpenRef.current = false;
    Animated.spring(translateX, {
      toValue: 0,
      useNativeDriver: true,
      bounciness: 0,
      speed: 20,
    }).start();
  };

  return (
    <View style={[styles.container, { borderRadius }]}>
      <Animated.View
        style={[
          styles.actionsBar,
          { width: maxSwipe, opacity: actionsOpacity },
        ]}
        testID="swipeable-actions"
      >
        {actions.map((action) => (
          <Pressable
            key={action.key}
            onPress={() => {
              closeRow();
              action.onPress();
            }}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            testID={action.testID}
            style={({ pressed }) => [
              styles.actionButton,
              { width: actionWidth },
              action.tone === 'accent'
                ? styles.actionAccent
                : styles.actionDanger,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={styles.actionLabel}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {action.label}
            </Text>
          </Pressable>
        ))}
      </Animated.View>
      <Animated.View
        style={{ transform: [{ translateX }] }}
        {...panResponder.panHandlers}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    overflow: 'hidden',
  },
  actionsBar: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    flexDirection: 'row',
  },
  actionButton: {
    minHeight: MIN_TOUCH_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionAccent: {
    backgroundColor: colors.accent,
  },
  actionDanger: {
    backgroundColor: colors.danger,
  },
  actionLabel: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.surface,
  },
  pressed: {
    opacity: 0.85,
  },
});
