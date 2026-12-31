import React from 'react';
import { Alert, Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import {
  makeExercise,
  makeSession,
  makeSessionExercise,
  makeWorkoutSet,
  resetWorkoutStore,
} from './helpers/uiTestHelper';
import type { SessionReview } from '../db/repositories/sessionRepo';
import type { DaySessionSummary } from '../db/repositories/statsRepo';
import type { AddSetInput, SetUpdate } from '../db/repositories/setRepo';
import type { WorkoutSet } from '../types/domain';

const mockRouter = {
  back: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
  canGoBack: jest.fn(() => true),
};

let mockParams: Record<string, string> = { date: '2026-12-22' };
let mockDaySummaries: DaySessionSummary[] = [];
let mockReview: SessionReview | null = null;

const mockGetDaySessionSummaries = jest.fn();
const mockSoftDeleteSession = jest.fn();
const mockGetSessionReview = jest.fn();
const mockUpdateSet = jest.fn();
const mockAddSet = jest.fn();
const mockDeleteSet = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (cb: () => void | (() => void)) => {
    const ReactMod = require('react');
    ReactMod.useEffect(() => cb(), [cb]);
  },
  usePreventRemove: jest.fn(() => jest.fn()),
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
  cancelRestNotification: jest.fn(async () => undefined),
  cancelRestNotifications: jest.fn(async () => undefined),
  dismissPresentedRestNotifications: jest.fn(async () => undefined),
  triggerSuccessHaptic: jest.fn(async () => undefined),
  installNotificationHandler: jest.fn(),
  installNotificationResponseListener: jest.fn(() => () => undefined),
}));

jest.mock('../services/logger', () => ({
  getColdStartElapsedMs: jest.fn(() => 0),
  logColdStart: jest.fn(),
  logDiagnostic: jest.fn(),
}));

jest.mock('../db/database', () => ({
  getDatabase: jest.fn(async () => ({})),
  runSerializedDbWrite: jest.fn(async (task: (db: unknown) => unknown) =>
    task({})
  ),
  withTransactionAsync: jest.fn(async (task: (db: unknown) => unknown) =>
    task({})
  ),
}));

jest.mock('../db/repositories/statsRepo', () => ({
  getDaySessionSummaries: (...args: unknown[]) =>
    mockGetDaySessionSummaries(...args),
}));

jest.mock('../db/repositories/sessionRepo', () => ({
  getSessionReview: (...args: unknown[]) => mockGetSessionReview(...args),
  softDeleteSession: (...args: unknown[]) => mockSoftDeleteSession(...args),
}));

jest.mock('../db/repositories/setRepo', () => ({
  addSet: (input: AddSetInput) => mockAddSet(input),
  updateSet: (setId: string, patch: SetUpdate) => mockUpdateSet(setId, patch),
  deleteSet: (setId: string) => mockDeleteSet(setId),
  toggleSetWarmup: jest.fn(async () => null),
  updateSetsBatch: jest.fn(async () => []),
}));

import { SwipeableRow } from '../ui/SwipeableRow';
import {
  WorkoutHistoryReview,
  buildHistoryGroups,
} from '../ui/WorkoutHistoryReview';
import DayStatsScreen from '../../app/stats/day/[date]';
import WorkoutScreen from '../../app/workout/[id]';

const DATE = '2026-12-22';

function makeDaySummary(
  overrides: Partial<DaySessionSummary> = {}
): DaySessionSummary {
  return {
    sessionId: overrides.sessionId ?? 'sess-done',
    title: overrides.title ?? '胸肩日',
    planName: overrides.planName === undefined ? '胸肩日' : overrides.planName,
    weekTypeName: overrides.weekTypeName ?? '力量周',
    localDate: overrides.localDate ?? DATE,
    startedAt: overrides.startedAt ?? `${DATE}T08:00:00.000Z`,
    endedAt:
      overrides.endedAt === undefined ? `${DATE}T09:00:00.000Z` : overrides.endedAt,
    status: overrides.status ?? 'done',
    workingSetCount: overrides.workingSetCount ?? 3,
    totalVolumeKg: overrides.totalVolumeKg ?? 1800,
    totalDurationSeconds: overrides.totalDurationSeconds ?? 3600,
    exerciseNames: overrides.exerciseNames ?? ['杠铃卧推'],
    mainMuscleGroups: overrides.mainMuscleGroups ?? ['胸'],
  };
}

function makeReview(
  overrides: {
    sessionStatus?: 'active' | 'done';
    exercise?: ReturnType<typeof makeExercise>;
    sets?: WorkoutSet[];
  } = {}
): SessionReview {
  const session = makeSession({
    id: 'sess-done',
    status: overrides.sessionStatus ?? 'done',
    localDate: DATE,
    startedAt: `${DATE}T08:00:00.000Z`,
    endedAt:
      (overrides.sessionStatus ?? 'done') === 'done'
        ? `${DATE}T09:00:00.000Z`
        : null,
    note: null,
  });
  const exercise =
    overrides.exercise ??
    makeExercise({
      id: 'ex-bench',
      name: '杠铃卧推',
      trackingType: 'weight_reps',
    });
  const sessionExercise = makeSessionExercise({
    id: 'se-1',
    sessionId: session.id,
    exerciseId: exercise.id,
    position: 0,
  });
  const sets = overrides.sets ?? [
    makeWorkoutSet({
      id: 'set-1',
      sessionId: session.id,
      sessionExerciseId: sessionExercise.id,
      exerciseId: exercise.id,
      setIndex: 1,
      weightKg: 60,
      reps: 8,
      isCompleted: true,
      completedAt: `${DATE}T08:05:00.000Z`,
    }),
  ];
  return {
    session,
    sessionExercises: [sessionExercise],
    sets,
    exercises: [exercise],
  };
}

function renderHistoryReview(
  review: SessionReview,
  extraProps: Partial<React.ComponentProps<typeof WorkoutHistoryReview>> = {}
) {
  const stats = {
    normalSetCount: review.sets.filter(
      (set) => set.setType === 'normal' && set.isCompleted
    ).length,
    warmupSetCount: review.sets.filter((set) => set.setType === 'warmup').length,
    totalVolumeKg: review.sets.reduce(
      (sum, set) =>
        set.setType === 'normal' && set.isCompleted
          ? sum + (set.weightKg ?? 0) * (set.reps ?? 0)
          : sum,
      0
    ),
    maxWeightByExercise: {},
  };
  return render(
    <WorkoutHistoryReview
      routeId={review.session.id}
      history={review}
      historyLoading={false}
      historyLoadedId={review.session.id}
      historyError={null}
      historyStats={stats}
      historyGroups={buildHistoryGroups(review)}
      historyWeekTypeName={null}
      deletingHistory={false}
      onBack={jest.fn()}
      onRetry={jest.fn()}
      onDeleteHistory={jest.fn()}
      {...extraProps}
    />
  );
}

describe('Issue #9 Part 2：左滑快捷操作与历史轻量编辑', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { date: DATE };
    mockRouter.canGoBack.mockReturnValue(true);

    mockDaySummaries = [
      makeDaySummary({ sessionId: 'sess-done', planName: '胸肩日', status: 'done' }),
      makeDaySummary({
        sessionId: 'sess-active',
        planName: '进行中训练',
        status: 'active',
        endedAt: null,
      }),
    ];
    mockGetDaySessionSummaries.mockImplementation(async () => mockDaySummaries);
    mockSoftDeleteSession.mockImplementation(async () => undefined);

    mockReview = makeReview();
    mockGetSessionReview.mockImplementation(async () =>
      mockReview
        ? {
            ...mockReview,
            session: { ...mockReview.session },
            sets: mockReview.sets.map((set) => ({ ...set })),
          }
        : null
    );
    mockUpdateSet.mockImplementation(
      async (setId: string, patch: SetUpdate) => {
        if (!mockReview) {
          return null;
        }
        let updated: WorkoutSet | null = null;
        mockReview = {
          ...mockReview,
          sets: mockReview.sets.map((set) => {
            if (set.id !== setId) {
              return set;
            }
            updated = { ...set, ...patch };
            return updated;
          }),
        };
        return updated;
      }
    );
    mockAddSet.mockImplementation(async (input: AddSetInput) => {
      const created = makeWorkoutSet({
        id: `set-new-${Date.now()}`,
        sessionId: input.sessionId,
        sessionExerciseId: input.sessionExerciseId ?? null,
        exerciseId: input.exerciseId,
        setType: input.setType ?? 'normal',
        weightKg: input.weightKg ?? null,
        reps: input.reps ?? null,
        repsLeft: input.repsLeft ?? null,
        repsRight: input.repsRight ?? null,
        durationSeconds: input.durationSeconds ?? null,
        assistWeightKg: input.assistWeightKg ?? null,
        isCompleted: input.isCompleted ?? false,
        completedAt: input.completedAt ?? null,
      });
      if (mockReview) {
        mockReview = { ...mockReview, sets: [...mockReview.sets, created] };
      }
      return created;
    });
    mockDeleteSet.mockImplementation(async (setId: string) => {
      if (mockReview) {
        mockReview = {
          ...mockReview,
          sets: mockReview.sets.filter((set) => set.id !== setId),
        };
      }
      return true;
    });

    resetWorkoutStore({
      initialized: true,
      activeSession: null,
      bootstrap: jest.fn(async () => undefined),
      tickRestTimer: jest.fn(),
      checkPlanUpdatedForActiveSession: jest.fn(async () => null),
      deleteHistorySession: jest.fn(async () => undefined),
    });
  });

  describe('SwipeableRow', () => {
    it('默认渲染 children 与操作按钮，点击操作按钮触发回调并收起', async () => {
      const onEdit = jest.fn();
      const screen = await render(
        <SwipeableRow
          actions={[
            {
              key: 'edit',
              label: '编辑',
              tone: 'accent',
              onPress: onEdit,
              testID: 'action-edit',
            },
          ]}
        >
          <Text>单场训练摘要</Text>
        </SwipeableRow>
      );
      expect(screen.getByText('单场训练摘要')).toBeTruthy();
      expect(screen.getByTestId('action-edit')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('action-edit'));
      expect(onEdit).toHaveBeenCalledTimes(1);
    });

    it('disabled 为 true 时直接渲染 children，不渲染操作按钮', async () => {
      const onDelete = jest.fn();
      const screen = await render(
        <SwipeableRow
          disabled
          actions={[
            {
              key: 'delete',
              label: '删除',
              tone: 'danger',
              onPress: onDelete,
              testID: 'action-delete-disabled',
            },
          ]}
        >
          <Text>进行中场次摘要</Text>
        </SwipeableRow>
      );
      expect(screen.getByText('进行中场次摘要')).toBeTruthy();
      expect(screen.queryByTestId('action-delete-disabled')).toBeNull();
      expect(screen.queryByTestId('swipeable-actions')).toBeNull();
      expect(onDelete).not.toHaveBeenCalled();
    });
  });

  describe('DayStatsScreen 左滑「编辑 / 删除」', () => {
    it('已完成场次点编辑跳转 ?edit=1，点删除二次确认后软删并刷新', async () => {
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      const screen = await render(<DayStatsScreen />);

      await screen.findByTestId('swipe-edit-sess-done');
      await fireEvent.press(screen.getByTestId('swipe-edit-sess-done'));
      expect(mockRouter.push).toHaveBeenCalledWith('/workout/sess-done?edit=1');

      // 进行中场次不露出编辑 / 删除按钮
      expect(screen.queryByTestId('swipe-edit-sess-active')).toBeNull();
      expect(screen.queryByTestId('swipe-delete-sess-active')).toBeNull();

      const beforeCalls = mockGetDaySessionSummaries.mock.calls.length;
      await fireEvent.press(screen.getByTestId('swipe-delete-sess-done'));
      expect(alertSpy).toHaveBeenCalledWith(
        '删除训练日志',
        '删除后该场训练记录将从统计与历史中移除，确定删除吗？',
        expect.any(Array)
      );

      const buttons = alertSpy.mock.calls[0]?.[2] ?? [];
      const confirmButton = buttons.find((item) => item.text === '确认删除');
      expect(confirmButton).toBeTruthy();
      await act(async () => {
        confirmButton?.onPress?.();
      });

      await waitFor(() => {
        expect(mockSoftDeleteSession).toHaveBeenCalledWith('sess-done');
      });
      await waitFor(() => {
        expect(mockGetDaySessionSummaries.mock.calls.length).toBeGreaterThan(
          beforeCalls
        );
      });
      alertSpy.mockRestore();
    });
  });

  describe('WorkoutHistoryReview 编辑态', () => {
    it('只读态点「编辑」触发切换；编辑态修改重量/自重/次数、热身切换、补加与删除回调正确', async () => {
      const review = makeReview();
      const onToggleEditing = jest.fn();
      const onUpdateHistorySet = jest.fn();
      const onAddHistorySet = jest.fn();
      const onDeleteHistorySet = jest.fn();

      const screen = await renderHistoryReview(review, {
        editing: false,
        onToggleEditing,
      });

      expect(screen.getByText('只读复盘')).toBeTruthy();
      expect(screen.queryByTestId('history-weight-set-1')).toBeNull();
      await fireEvent.press(screen.getByTestId('history-edit-toggle'));
      expect(onToggleEditing).toHaveBeenCalledTimes(1);

      await screen.rerender(
        <WorkoutHistoryReview
          routeId={review.session.id}
          history={review}
          historyLoading={false}
          historyLoadedId={review.session.id}
          historyError={null}
          historyStats={null}
          historyGroups={buildHistoryGroups(review)}
          historyWeekTypeName={null}
          deletingHistory={false}
          onBack={jest.fn()}
          onRetry={jest.fn()}
          onDeleteHistory={jest.fn()}
          editing
          onToggleEditing={onToggleEditing}
          onUpdateHistorySet={onUpdateHistorySet}
          onAddHistorySet={onAddHistorySet}
          onDeleteHistorySet={onDeleteHistorySet}
        />
      );

      expect(screen.getByText('完成')).toBeTruthy();
      expect(screen.queryByText('✓ 完成本组')).toBeNull();

      await fireEvent.changeText(
        screen.getByTestId('history-weight-set-1'),
        '82.5'
      );
      expect(onUpdateHistorySet).toHaveBeenCalledWith('set-1', {
        weightKg: 82.5,
      });

      await fireEvent.changeText(screen.getByTestId('history-reps-set-1'), '10');
      expect(onUpdateHistorySet).toHaveBeenCalledWith('set-1', { reps: 10 });

      await fireEvent.press(screen.getByTestId('history-bodyweight-set-1'));
      expect(onUpdateHistorySet).toHaveBeenCalledWith('set-1', { weightKg: 0 });

      await fireEvent.press(screen.getByTestId('history-warmup-set-1'));
      expect(onUpdateHistorySet).toHaveBeenCalledWith('set-1', {
        setType: 'warmup',
      });

      await fireEvent.press(screen.getByTestId('history-add-set-ex-bench'));
      expect(onAddHistorySet).toHaveBeenCalledWith(
        'se-1',
        'ex-bench',
        expect.objectContaining({ id: 'set-1', weightKg: 60, reps: 8 })
      );

      await fireEvent.press(screen.getByTestId('history-delete-set-set-1'));
      expect(onDeleteHistorySet).toHaveBeenCalledWith('set-1');
    });

    it('单侧动作在编辑态显示左右次数输入并分别回调', async () => {
      const unilateralExercise = makeExercise({
        id: 'ex-row',
        name: '单臂哑铃划船',
        trackingType: 'weight_reps',
        isUnilateral: true,
      });
      const review = makeReview({
        exercise: unilateralExercise,
        sets: [
          makeWorkoutSet({
            id: 'set-uni',
            sessionExerciseId: 'se-1',
            exerciseId: unilateralExercise.id,
            weightKg: 25,
            reps: 10,
            repsLeft: 10,
            repsRight: 9,
            isCompleted: true,
          }),
        ],
      });
      const onUpdateHistorySet = jest.fn();
      const screen = await renderHistoryReview(review, {
        editing: true,
        onUpdateHistorySet,
      });

      await fireEvent.changeText(
        screen.getByTestId('history-reps-left-set-uni'),
        '12'
      );
      expect(onUpdateHistorySet).toHaveBeenCalledWith('set-uni', {
        repsLeft: 12,
      });
      await fireEvent.changeText(
        screen.getByTestId('history-reps-right-set-uni'),
        '11'
      );
      expect(onUpdateHistorySet).toHaveBeenCalledWith('set-uni', {
        repsRight: 11,
      });
    });
  });

  describe('WorkoutScreen 历史轻量编辑持久化', () => {
    it('路由 edit=1 默认进入编辑态，改重量落盘并重新加载复盘，删单组二次确认后落盘刷新', async () => {
      mockParams = { id: 'sess-done', edit: '1' };
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

      const screen = await render(<WorkoutScreen />);

      await screen.findByTestId('history-weight-set-1');
      expect(screen.getByText('完成')).toBeTruthy();

      await fireEvent.changeText(
        screen.getByTestId('history-weight-set-1'),
        '100'
      );
      await waitFor(() => {
        expect(mockUpdateSet).toHaveBeenCalledWith('set-1', { weightKg: 100 });
      });
      await waitFor(() => {
        expect(mockGetSessionReview.mock.calls.length).toBeGreaterThanOrEqual(2);
      });

      await fireEvent.press(screen.getByTestId('history-delete-set-set-1'));
      expect(alertSpy).toHaveBeenCalledWith(
        '删除训练组',
        '确定删除这一组记录吗？',
        expect.any(Array)
      );
      const lastCall = alertSpy.mock.calls[alertSpy.mock.calls.length - 1];
      const deleteButton = (lastCall?.[2] ?? []).find(
        (item) => item.text === '删除'
      );
      expect(deleteButton).toBeTruthy();
      await act(async () => {
        deleteButton?.onPress?.();
      });
      await waitFor(() => {
        expect(mockDeleteSet).toHaveBeenCalledWith('set-1');
      });
      await waitFor(() => {
        expect(screen.queryByTestId('history-edit-set-set-1')).toBeNull();
      });

      alertSpy.mockRestore();
    });

    it('补加一组继承最后一组正式组重量并直接落盘', async () => {
      mockParams = { id: 'sess-done', edit: '1' };
      const screen = await render(<WorkoutScreen />);

      await screen.findByTestId('history-add-set-ex-bench');
      await fireEvent.press(screen.getByTestId('history-add-set-ex-bench'));

      await waitFor(() => {
        expect(mockAddSet).toHaveBeenCalledWith(
          expect.objectContaining({
            sessionId: 'sess-done',
            sessionExerciseId: 'se-1',
            exerciseId: 'ex-bench',
            setType: 'normal',
            isCompleted: true,
            completedAt: `${DATE}T09:00:00.000Z`,
            weightKg: 60,
            reps: 8,
          })
        );
      });
      await waitFor(() => {
        expect(screen.getAllByTestId(/^history-edit-set-/).length).toBe(2);
      });
    });
  });
});
