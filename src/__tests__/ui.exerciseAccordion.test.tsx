import {
  makeExercise,
  makeSession,
  makeSessionExercise,
  makeWorkoutSet,
  resetWorkoutStore,
} from './helpers/uiTestHelper';

import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';

const mockRouter = {
  back: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
  canGoBack: jest.fn(() => true),
};

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({
    sessionExerciseId: 'se-1',
    sessionId: 'sess-1',
  }),
  useFocusEffect: (cb: () => void | (() => void)) => {
    const ReactMod = require('react');
    ReactMod.useEffect(() => cb(), []);
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success' },
}));

jest.mock('../services/restTimer', () => ({
  scheduleRestNotification: jest.fn(async () => null),
  cancelRestNotifications: jest.fn(async () => undefined),
  dismissPresentedRestNotifications: jest.fn(async () => undefined),
  installNotificationHandler: jest.fn(),
  installNotificationResponseListener: jest.fn(() => () => undefined),
}));

import ExerciseRecordScreen from '../../app/workout/exercise/[sessionExerciseId]';
import { useWorkoutStore } from '../store/workoutStore';

describe('UI 回归：动作记录页手风琴展开与完成自动切下一组', () => {
  const exercise = makeExercise({
    id: 'ex-bench',
    name: '杠铃卧推',
    muscleGroup: '胸',
    trackingType: 'weight_reps',
  });
  const session = makeSession({ id: 'sess-1', status: 'active' });
  const se = makeSessionExercise({
    id: 'se-1',
    sessionId: 'sess-1',
    exerciseId: 'ex-bench',
    position: 0,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    const initialSets = [
      makeWorkoutSet({
        id: 'set-w',
        setIndex: 1,
        setType: 'warmup',
        weightKg: 40,
        reps: 10,
        isCompleted: false,
      }),
      makeWorkoutSet({
        id: 'set-1',
        setIndex: 2,
        setType: 'normal',
        weightKg: 60,
        reps: 8,
        isCompleted: false,
      }),
      makeWorkoutSet({
        id: 'set-2',
        setIndex: 3,
        setType: 'normal',
        weightKg: 60,
        reps: 8,
        isCompleted: false,
      }),
    ];

    const completeSetMock = jest.fn(async (setId: string) => {
      const current = useWorkoutStore.getState().setsBySessionExercise['se-1'] ?? [];
      let completedItem = null;
      const updated = current.map((item) => {
        if (item.id === setId) {
          completedItem = {
            ...item,
            isCompleted: true,
            completedAt: '2026-12-22T08:10:00.000Z',
          };
          return completedItem;
        }
        return item;
      });
      useWorkoutStore.setState({
        setsBySessionExercise: {
          ...useWorkoutStore.getState().setsBySessionExercise,
          'se-1': updated,
        },
      });
      return completedItem;
    });

    resetWorkoutStore({
      initialized: true,
      activeSession: session,
      exercises: [exercise],
      sessionExercises: [se],
      setsBySessionExercise: { 'se-1': initialSets },
      bootstrap: jest.fn(async () => undefined),
      loadSession: jest.fn(async () => null),
      completeSet: completeSetMock,
      updateSetFields: jest.fn(async () => null),
      toggleSetWarmup: jest.fn(async () => null),
      deleteSet: jest.fn(async () => true),
      addSet: jest.fn(),
      updateTodayExerciseTargets: jest.fn(async () => undefined),
      extendRest: jest.fn(async () => undefined),
      adjustRest: jest.fn(async () => undefined),
      skipRest: jest.fn(async () => undefined),
      setRestDuration: jest.fn(async () => undefined),
      tickRestTimer: jest.fn(),
    });
  });

  it('首次默认展开首个未完成组，点折叠行互斥切换，点完成自动推进至下一组直至全完成收起', async () => {
    const screen = await render(<ExerciseRecordScreen />);

    // 首次进入：自动展开第 1 个未完成组（热身组 set-w），其他两组保持折叠
    expect(screen.getByTestId('set-weight-set-w')).toBeTruthy();
    expect(screen.queryByTestId('set-weight-set-1')).toBeNull();
    expect(screen.queryByTestId('set-weight-set-2')).toBeNull();

    // 手风琴互斥：点击折叠的「第 2 组」展开它，同时热身组收起
    await fireEvent.press(screen.getByLabelText(/展开第 2 组/));
    expect(screen.queryByTestId('set-weight-set-w')).toBeNull();
    expect(screen.queryByTestId('set-weight-set-1')).toBeNull();
    expect(screen.getByTestId('set-weight-set-2')).toBeTruthy();

    // 切回热身组并点底部唯一主按钮「完成此组」→ 热身组完成，自动展开正式第 1 组（set-1）
    await fireEvent.press(screen.getByLabelText(/展开热身组/));
    expect(screen.getByTestId('set-weight-set-w')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('完成此组'));

    await waitFor(() => {
      expect(useWorkoutStore.getState().completeSet).toHaveBeenCalledWith('set-w');
      expect(screen.queryByTestId('set-weight-set-w')).toBeNull();
      expect(screen.getByTestId('set-weight-set-1')).toBeTruthy();
      expect(screen.queryByTestId('set-weight-set-2')).toBeNull();
    });

    // 再完成第 1 组 → 自动推进到第 2 组（set-2）
    await fireEvent.press(screen.getByLabelText('完成此组'));

    await waitFor(() => {
      expect(screen.queryByTestId('set-weight-set-1')).toBeNull();
      expect(screen.getByTestId('set-weight-set-2')).toBeTruthy();
    });

    // 完成最后一组 → 全部折叠收起，底部主按钮切为「返回动作清单」
    await fireEvent.press(screen.getByLabelText('完成此组'));

    await waitFor(() => {
      expect(screen.queryByTestId('set-weight-set-2')).toBeNull();
      expect(screen.getByLabelText('返回动作清单')).toBeTruthy();
    });

    // 点击「返回动作清单」触发返回
    await fireEvent.press(screen.getByLabelText('返回动作清单'));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });
});
