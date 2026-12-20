import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  CalendarIcon,
  PlanIcon,
  PlayIcon,
  UserIcon,
} from '../../src/ui/Icons';
import { useResponsive } from '../../src/ui/responsive';
import { colors, MIN_TOUCH_SIZE } from '../../src/ui/theme';

/**
 * 底部 4 Tab 分类导航：开练 / 计划 / 日历 / 我的。
 * 进入训练日志页与二级动作记录页（位于 (tabs) 之外）时自动隐藏，保持单手记组沉浸体验。
 */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { rf } = useResponsive();
  const tabBarHeight = Math.max(MIN_TOUCH_SIZE + 12, 60) + insets.bottom;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          height: tabBarHeight,
          paddingTop: 6,
          paddingBottom: Math.max(insets.bottom, 6),
          backgroundColor: colors.surface,
          borderTopWidth: 1,
          borderTopColor: colors.border,
        },
        tabBarLabelStyle: {
          fontSize: rf(12),
          fontWeight: '700',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: '开练',
          tabBarAccessibilityLabel: '开练页',
          tabBarIcon: ({ focused }) => (
            <PlayIcon size={24} color={focused ? colors.accent : colors.textMuted} />
          ),
        }}
      />
      <Tabs.Screen
        name="plans"
        options={{
          title: '计划',
          tabBarAccessibilityLabel: '训练计划页',
          tabBarIcon: ({ focused }) => (
            <PlanIcon size={24} color={focused ? colors.accent : colors.textMuted} />
          ),
        }}
      />
      <Tabs.Screen
        name="stats"
        options={{
          title: '日历',
          tabBarAccessibilityLabel: '训练日历与统计页',
          tabBarIcon: ({ focused }) => (
            <CalendarIcon size={24} color={focused ? colors.accent : colors.textMuted} />
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: '我的',
          tabBarAccessibilityLabel: '动作库与备份页',
          tabBarIcon: ({ focused }) => (
            <UserIcon size={24} color={focused ? colors.accent : colors.textMuted} />
          ),
        }}
      />
    </Tabs>
  );
}
