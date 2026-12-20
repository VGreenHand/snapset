import { Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  CalendarIcon,
  PlanIcon,
  PlayIcon,
  UserIcon,
} from '../../src/ui/Icons';
import { useResponsive } from '../../src/ui/responsive';
import { colors, MIN_TOUCH_SIZE, radius } from '../../src/ui/theme';

function TabIconBadge({
  focused,
  children,
}: {
  focused: boolean;
  children: React.ReactNode;
}) {
  return (
    <View style={[styles.iconBadge, focused && styles.iconBadgeFocused]}>
      {children}
    </View>
  );
}

/**
 * 底部 4 Tab 分类导航：开练 / 计划 / 日历 / 我的。
 * 进入训练日志页与二级动作记录页（位于 (tabs) 之外）时自动隐藏，保持单手记组沉浸体验。
 */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { rf } = useResponsive();
  const tabBarHeight = Math.max(MIN_TOUCH_SIZE + 18, 66) + insets.bottom;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          height: tabBarHeight,
          paddingTop: 8,
          paddingBottom: Math.max(insets.bottom, 6),
          backgroundColor: colors.surface,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          shadowColor: '#161614',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.05,
          shadowRadius: 8,
          elevation: 6,
        },
        tabBarLabelStyle: {
          fontSize: rf(12),
          fontWeight: '700',
          marginTop: 2,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: '开练',
          tabBarAccessibilityLabel: '开练页',
          tabBarIcon: ({ focused }) => (
            <TabIconBadge focused={focused}>
              <PlayIcon size={22} color={focused ? colors.accent : colors.textMuted} />
            </TabIconBadge>
          ),
        }}
      />
      <Tabs.Screen
        name="plans"
        options={{
          title: '计划',
          tabBarAccessibilityLabel: '训练计划页',
          tabBarIcon: ({ focused }) => (
            <TabIconBadge focused={focused}>
              <PlanIcon size={22} color={focused ? colors.accent : colors.textMuted} />
            </TabIconBadge>
          ),
        }}
      />
      <Tabs.Screen
        name="stats"
        options={{
          title: '日历',
          tabBarAccessibilityLabel: '训练日历与统计页',
          tabBarIcon: ({ focused }) => (
            <TabIconBadge focused={focused}>
              <CalendarIcon size={22} color={focused ? colors.accent : colors.textMuted} />
            </TabIconBadge>
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: '我的',
          tabBarAccessibilityLabel: '动作库与备份页',
          tabBarIcon: ({ focused }) => (
            <TabIconBadge focused={focused}>
              <UserIcon size={22} color={focused ? colors.accent : colors.textMuted} />
            </TabIconBadge>
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconBadge: {
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadgeFocused: {
    backgroundColor: colors.accentSoft,
  },
});
