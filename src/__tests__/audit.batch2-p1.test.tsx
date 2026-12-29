import {
  makeExercise,
  makeSession,
  resetWorkoutStore,
} from './helpers/uiTestHelper';

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';

const mockRouter = {
  back: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
  canGoBack: jest.fn(() => true),
};

const mockLocalSearchParams = jest.fn(() => ({ id: 'plan-1' }));

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockLocalSearchParams(),
  useFocusEffect: (cb: () => void | (() => void)) => {
    const ReactMod = require('react');
    ReactMod.useEffect(() => cb(), [cb]);
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('expo-clipboard', () => ({
  getStringAsync: jest.fn(async () => ''),
  setStringAsync: jest.fn(async () => undefined),
}));

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
}));

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(async () => false),
  shareAsync: jest.fn(async () => undefined),
}));

jest.mock('expo-file-system', () => ({
  File: class MockFile {
    uri = 'file:///mock.json';
    exists = true;
    create() {}
    async write() {}
    async text() {
      return '';
    }
  },
  Paths: { cache: 'file:///cache', document: 'file:///doc' },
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

jest.mock('react-native-body-highlighter', () => {
  const ReactMod = require('react');
  const { View } = require('react-native');
  return function MockBody() {
    return ReactMod.createElement(View, { testID: 'mock-body-highlighter' });
  };
});

const mockImportPlanTemplate = jest.fn(
  async (..._args: unknown[]) => 'new-plan-id'
);
const mockPreviewTemplateImport = jest.fn(async (..._args: unknown[]) => ({
  planName: '推拉模板',
  exerciseCount: 1,
  existingExerciseCount: 1,
  newExercises: [],
  existingWeekTypeCount: 1,
  newWeekTypes: [],
}));
const mockParseAndValidateTemplate = jest.fn((raw: string) => JSON.parse(raw));

jest.mock('../db/repositories/templateShareRepo', () => ({
  exportPlanTemplate: jest.fn(),
  importPlanTemplate: (...args: unknown[]) => mockImportPlanTemplate(...args),
  parseAndValidateTemplate: (raw: string) => mockParseAndValidateTemplate(raw),
  previewTemplateImport: (...args: unknown[]) => mockPreviewTemplateImport(...args),
}));

jest.mock('../db/database', () => ({
  getDatabase: jest.fn(async () => ({})),
}));

jest.mock('../db/repositories/statsRepo', () => ({
  getMonthlyCalendar: jest.fn(async () => []),
  listExercisesWithPRSummary: jest.fn(async () => []),
  getExerciseByIdIncludingDeleted: jest.fn(async () => null),
  getExerciseHistoryRows: jest.fn(async () => []),
}));

import PlanDetailScreen from '../../app/plans/[id]';
import ExerciseStatsScreen from '../../app/stats/exercise/[id]';
import { StatsScreenContent } from '../../app/stats/index';
import { ImportTemplateSheet } from '../ui/plans/ImportTemplateSheet';
import { useWorkoutStore } from '../store/workoutStore';

describe('第二批 P1 UI 回归测试（P1-2 / P1-4 / P1-6）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouter.canGoBack.mockReturnValue(true);
    mockLocalSearchParams.mockReturnValue({ id: 'plan-1' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('P1-2 回归：ImportTemplateSheet 确认导入后静默调用 reloadFromDatabase，不重置 initialized 也不调 bootstrap', async () => {
    const reloadFromDatabase = jest.fn(async () => undefined);
    const bootstrap = jest.fn(async () => undefined);
    const initializedHistory: boolean[] = [];
    const unsubscribe = useWorkoutStore.subscribe((state) => {
      initializedHistory.push(state.initialized);
    });

    resetWorkoutStore({
      initialized: true,
      reloadFromDatabase,
      bootstrap,
    });

    const onClose = jest.fn();
    const onImported = jest.fn();
    const screen = await render(
      <ImportTemplateSheet visible onClose={onClose} onImported={onImported} />
    );

    const templateJson = JSON.stringify({
      kind: 'template',
      schema_version: 1,
      exported_at: '2026-12-29T00:00:00.000Z',
      plan: {
        name: '推拉模板',
        note: null,
        week_types: [],
        exercises: [],
      },
    });
    await fireEvent.changeText(
      screen.getByLabelText('训练计划模板 JSON 文本'),
      templateJson
    );
    await fireEvent.press(screen.getByLabelText('解析并预览训练计划模板'));

    await waitFor(() => {
      expect(screen.getByLabelText('确认导入训练计划模板')).toBeTruthy();
    });

    await fireEvent.press(screen.getByLabelText('确认导入训练计划模板'));

    await waitFor(() => {
      expect(mockImportPlanTemplate).toHaveBeenCalledTimes(1);
      expect(reloadFromDatabase).toHaveBeenCalledTimes(1);
      expect(onImported).toHaveBeenCalledWith('new-plan-id');
    });

    unsubscribe();
    expect(bootstrap).not.toHaveBeenCalled();
    expect(initializedHistory).not.toContain(false);
    expect(useWorkoutStore.getState().initialized).toBe(true);
  });

  it('P1-4 回归：PlanDetailScreen 首进只查一次库；修改目标后立刻开练会等待目标写入完成', async () => {
    const exercise = makeExercise({
      id: 'ex-bench',
      name: '杠铃卧推',
      muscleGroup: '胸',
      trackingType: 'weight_reps',
    });
    const planDetail = {
      plan: {
        id: 'plan-1',
        name: '推日',
        note: null,
        isArchived: false,
        sortOrder: 0,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
        deletedAt: null,
        serverSeq: 0,
      },
      items: [
        {
          planExercise: {
            id: 'pe-1',
            planId: 'plan-1',
            exerciseId: 'ex-bench',
            position: 0,
            createdAt: '2026-12-20T00:00:00.000Z',
            updatedAt: '2026-12-20T00:00:00.000Z',
            deletedAt: null,
            serverSeq: 0,
          },
          exercise,
          targetsByWeekType: {
            '00000000-0000-4000-8000-000000000000': {
              id: 't-1',
              planExerciseId: 'pe-1',
              weekTypeId: '00000000-0000-4000-8000-000000000000',
              targetSets: 3,
              targetReps: 8,
              restSeconds: 120,
              createdAt: '2026-12-20T00:00:00.000Z',
              updatedAt: '2026-12-20T00:00:00.000Z',
              deletedAt: null,
              serverSeq: 0,
            },
          },
        },
      ],
    };

    const callOrder: string[] = [];
    let releaseSave!: () => void;
    const loadPlanDetail = jest.fn(async () => planDetail);
    const savePlanTarget = jest.fn(async () => {
      callOrder.push('save:start');
      await new Promise<void>((resolve) => {
        releaseSave = () => {
          callOrder.push('save:end');
          resolve();
        };
      });
    });
    const startWorkoutFromPlan = jest.fn(async () => {
      callOrder.push('startWorkout');
      return makeSession({ id: 'sess-new', planId: 'plan-1' });
    });

    resetWorkoutStore({
      initialized: true,
      exercises: [exercise],
      loadPlanDetail,
      savePlanTarget,
      startWorkoutFromPlan,
      bootstrap: jest.fn(async () => undefined),
    });

    const screen = await render(<PlanDetailScreen />);

    await waitFor(() => {
      expect(screen.getByLabelText('杠铃卧推 目标组数')).toBeTruthy();
    });
    // 首次挂载只触发 1 次 loadPlanDetail，不重复查库
    expect(loadPlanDetail).toHaveBeenCalledTimes(1);

    // 改组数后立刻点开始训练
    await fireEvent.changeText(screen.getByLabelText('杠铃卧推 目标组数'), '5');
    await fireEvent.press(screen.getByLabelText('开始训练'));

    await waitFor(() => {
      expect(savePlanTarget).toHaveBeenCalledTimes(1);
    });
    // 保存未完成前不得抢先开练
    expect(startWorkoutFromPlan).not.toHaveBeenCalled();

    await act(async () => {
      releaseSave();
    });

    await waitFor(() => {
      expect(startWorkoutFromPlan).toHaveBeenCalledTimes(1);
    });
    expect(callOrder).toEqual(['save:start', 'save:end', 'startWorkout']);
  });

  it('P1-6 回归：日历页跨零点点击「今天」刷新到新一天；单动作详情无栈返回兜底到 /(tabs)/stats', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 29, 23, 59, 0));

    const statsScreen = await render(<StatsScreenContent />);
    await waitFor(() => {
      expect(statsScreen.getByText('12月29日 训练肌群')).toBeTruthy();
    });

    // 跨过零点到 12 月 30 日后点「今天」
    jest.setSystemTime(new Date(2026, 11, 30, 0, 5, 0));
    await fireEvent.press(statsScreen.getByLabelText('回到今天'));
    await waitFor(() => {
      expect(statsScreen.getByText('12月30日 训练肌群')).toBeTruthy();
    });

    jest.useRealTimers();

    // ExerciseStatsScreen 无返回栈时兜底跳转到 /(tabs)/stats
    mockRouter.canGoBack.mockReturnValue(false);
    mockLocalSearchParams.mockReturnValue({ id: 'missing-ex' });
    const detailScreen = await render(<ExerciseStatsScreen />);
    await waitFor(() => {
      expect(detailScreen.getByLabelText('返回')).toBeTruthy();
    });
    await fireEvent.press(detailScreen.getByLabelText('返回'));
    expect(mockRouter.replace).toHaveBeenCalledWith('/(tabs)/stats');
  });
});
