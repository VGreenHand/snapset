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

import MoreTabScreen from '../../app/(tabs)/more';
import ExerciseRecordScreen from '../../app/workout/exercise/[sessionExerciseId]';
import { useWorkoutStore } from '../store/workoutStore';

describe('UI 回归：自动大屏倒计时开关与完成组触发行为', () => {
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

  function setupStore(autoOpenRestModal: boolean, includeWarmupFirst = false) {
    const sets = includeWarmupFirst
      ? [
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
        ]
      : [
          makeWorkoutSet({
            id: 'set-1',
            setIndex: 1,
            setType: 'normal',
            weightKg: 60,
            reps: 8,
            isCompleted: false,
          }),
          makeWorkoutSet({
            id: 'set-2',
            setIndex: 2,
            setType: 'normal',
            weightKg: 60,
            reps: 8,
            isCompleted: false,
          }),
        ];

    const setAutoOpenRestModalMock = jest.fn(async (enabled: boolean) => {
      useWorkoutStore.setState({ autoOpenRestModal: enabled });
    });

    const completeSetMock = jest.fn(async (setId: string) => {
      const current =
        useWorkoutStore.getState().setsBySessionExercise['se-1'] ?? [];
      let completedItem: ReturnType<typeof makeWorkoutSet> | null = null;
      const updated = current.map((item) => {
        if (item.id === setId) {
          completedItem = {
            ...item,
            isCompleted: true,
            completedAt: '2026-12-23T02:00:00.000Z',
          };
          return completedItem;
        }
        return item;
      });
      const isNormal = completedItem != null && (completedItem as ReturnType<typeof makeWorkoutSet>).setType !== 'warmup';
      const now = Date.now();
      useWorkoutStore.setState({
        setsBySessionExercise: {
          ...useWorkoutStore.getState().setsBySessionExercise,
          'se-1': updated,
        },
        ...(isNormal
          ? {
              restStartTimestamp: now,
              restEndTimestampMs: now + 90_000,
              remainingRestSeconds: 90,
            }
          : {}),
      });
      return completedItem;
    });

    resetWorkoutStore({
      initialized: true,
      exercises: [exercise],
      activeSession: session,
      sessionExercises: [se],
      setsBySessionExercise: { 'se-1': sets },
      autoOpenRestModal,
      setAutoOpenRestModal: setAutoOpenRestModalMock,
      completeSet: completeSetMock,
    });

    return { setAutoOpenRestModalMock, completeSetMock };
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('开关关闭时，完成正式训练组不自动弹出大屏倒计时', async () => {
    setupStore(false);
    const screen = await render(<ExerciseRecordScreen />);

    await fireEvent.press(screen.getByLabelText('完成此组'));

    await waitFor(() => {
      expect(useWorkoutStore.getState().remainingRestSeconds).toBe(90);
    });
    expect(screen.queryByLabelText('关闭大屏倒计时')).toBeNull();
  });

  it('开关开启时，完成正式训练组自动弹出大屏，且可在大屏内直接关闭开关', async () => {
    const { setAutoOpenRestModalMock } = setupStore(true);
    const screen = await render(<ExerciseRecordScreen />);

    await fireEvent.press(screen.getByLabelText('完成此组'));

    const closeBtn = await screen.findByLabelText('关闭大屏倒计时');
    expect(closeBtn).toBeTruthy();

    const modalSwitch = screen.getByTestId('rest-modal-auto-open-switch');
    expect(modalSwitch.props.value).toBe(true);

    await fireEvent(modalSwitch, 'valueChange', false);
    expect(setAutoOpenRestModalMock).toHaveBeenCalledWith(false);
    expect(useWorkoutStore.getState().autoOpenRestModal).toBe(false);
  });

  it('开关开启时，完成热身组不自动弹出大屏倒计时', async () => {
    setupStore(true, true);
    const screen = await render(<ExerciseRecordScreen />);

    await fireEvent.press(screen.getByLabelText('完成此组'));

    await waitFor(() => {
      const sets = useWorkoutStore.getState().setsBySessionExercise['se-1'] ?? [];
      expect(sets[0]?.isCompleted).toBe(true);
    });
    expect(screen.queryByLabelText('关闭大屏倒计时')).toBeNull();
  });

  it('「我的」页面开关与 Store 状态双向同步', async () => {
    const { setAutoOpenRestModalMock } = setupStore(false);
    const screen = await render(<MoreTabScreen />);

    const moreSwitch = screen.getByTestId('more-auto-open-rest-switch');
    expect(moreSwitch.props.value).toBe(false);

    await fireEvent(moreSwitch, 'valueChange', true);
    expect(setAutoOpenRestModalMock).toHaveBeenCalledWith(true);
    expect(useWorkoutStore.getState().autoOpenRestModal).toBe(true);
  });
});
