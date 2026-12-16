import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { colors } from '../src/ui/theme';

/**
 * M1 路由：首页 / 当前训练日志 / 动作库。
 * 页面自带顶部栏，Stack 不再重复渲染系统 header。
 */
export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
          animationTypeForReplace: 'pop',
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="workout/[id]" />
        <Stack.Screen name="exercises" />
        <Stack.Screen name="plans/index" />
        <Stack.Screen name="plans/[id]" />
        <Stack.Screen name="stats/index" />
        <Stack.Screen name="stats/exercise/[id]" />
      </Stack>
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}
