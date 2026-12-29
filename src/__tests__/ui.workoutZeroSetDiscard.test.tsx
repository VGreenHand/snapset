import {
  makeExercise,
  makeSession,
  makeSessionExercise,
  makeWorkoutSet,
  resetWorkoutStore,
} from './helpers/uiTestHelper';

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert } from 'react-native';

const mockRouter = {
  back: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
  canGoBack: jest.fn(() => true),
};

let capturedPreventRemove: {
  enabled: boolean;
  callback: (payload: { repeat: () => void }) => void;
} | null = null;
const mockDisablePreventRemove = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ id: 'sess-1' }),
  useFocusEffect: (cb: () => void | (() => void)) => {
    const ReactMod = require('react');
    ReactMod.useEffect(() => cb(), []);
  },
  usePreventRemove: (
    enabled: boolean,
    callback: (payload: { repeat: () => void }) => void
  ) => {
    capturedPreventRemove = { enabled, callback };
    return mockDisablePreventRemove;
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

jest.mock('../db/repositories/sessionRepo', () => ({
  getSessionReview: jest.fn(async () => null),
}));

import WorkoutSessionScreen from '../../app/workout/[id]';
import { getSessionReview } from '../db/repositories/sessionRepo';
import { useWorkoutStore } from '../store/workoutStore';

describe('UI 回归：workout/[id] 0 组返回自动静默放弃训练', () => {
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

  const setupStore = (isCompleted: boolean) => {
    const discardWorkout = jest.fn(async () => {
      useWorkoutStore.setState({
        activeSession: null,
        sessionExercises: [],
        setsBySessionExercise: {},
      });
    });
    resetWorkoutStore({
      initialized: true,
      activeSession: session,
      exercises: [exercise],
      sessionExercises: [se],
      setsBySessionExercise: {
        'se-1': [
          makeWorkoutSet({
            id: 'set-1',
            isCompleted,
            completedAt: isCompleted ? '2026-12-22T08:05:00.000Z' : null,
          }),
        ],
      },
      bootstrap: jest.fn(async () => undefined),
      loadSession: jest.fn(async () => null),
      discardWorkout,
      finishWorkout: jest.fn(async () => undefined),
      checkPlanUpdatedForActiveSession: jest.fn(async () => null),
      syncActiveSessionFromPlan: jest.fn(async () => null),
      tickRestTimer: jest.fn(),
      setRestDuration: jest.fn(async () => undefined),
      extendRest: jest.fn(async () => undefined),
      adjustRest: jest.fn(async () => undefined),
      skipRest: jest.fn(async () => undefined),
      addExerciseToSession: jest.fn(),
      createCustomExercise: jest.fn(),
      switchActiveSessionWeekType: jest.fn(async () => undefined),
      skipExerciseForSession: jest.fn(async () => undefined),
      restoreSkippedExercise: jest.fn(async () => undefined),
      startBlankWorkout: jest.fn(),
      deleteHistorySession: jest.fn(async () => undefined),
    });
    return { discardActiveWorkout: discardWorkout };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    capturedPreventRemove = null;
  });

  it('0 组完成时点击顶部返回：静默调用 discardActiveWorkout、不弹 Alert 并返回上一页', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    const { discardActiveWorkout } = setupStore(false);

    const screen = await render(<WorkoutSessionScreen />);

    // 系统拦截开关处于开启态
    expect(capturedPreventRemove?.enabled).toBe(true);

    await fireEvent.press(screen.getByLabelText('返回'));

    await waitFor(() => {
      expect(discardActiveWorkout).toHaveBeenCalledTimes(1);
      expect(mockDisablePreventRemove).toHaveBeenCalled();
      expect(mockRouter.back).toHaveBeenCalledTimes(1);
    });
    expect(getSessionReview).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('0 组完成时触发系统手势/物理返回（usePreventRemove）：静默放弃并 repeat 原导航', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    const { discardActiveWorkout } = setupStore(false);
    const repeat = jest.fn();

    await render(<WorkoutSessionScreen />);
    expect(capturedPreventRemove?.enabled).toBe(true);

    await act(async () => {
      capturedPreventRemove?.callback({ repeat });
    });

    await waitFor(() => {
      expect(discardActiveWorkout).toHaveBeenCalledTimes(1);
      expect(repeat).toHaveBeenCalledTimes(1);
    });
    expect(getSessionReview).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('已有至少 1 组完成时返回：保留进行中训练，不静默放弃且不启用返回拦截', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    const { discardActiveWorkout } = setupStore(true);

    const screen = await render(<WorkoutSessionScreen />);

    expect(capturedPreventRemove?.enabled).toBe(false);

    await fireEvent.press(screen.getByLabelText('返回'));

    expect(discardActiveWorkout).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(useWorkoutStore.getState().activeSession?.id).toBe('sess-1');
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    alertSpy.mockRestore();
  });
});
