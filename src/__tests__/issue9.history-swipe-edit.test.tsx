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
const mockAddHistorySessionExercise = jest.fn();
const mockSoftDeleteHistorySessionExercise = jest.fn();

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
  addHistorySessionExercise: (...args: unknown[]) =>
    mockAddHistorySessionExercise(...args),
  softDeleteHistorySessionExercise: (...args: unknown[]) =>
    mockSoftDeleteHistorySessionExercise(...args),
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

function buildReviewElement(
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
  return (
    <WorkoutHistoryReview
      routeId={review.session.id}
      history={review}
      historyLoading={false}
      historyLoadedId={review.session.id}
      historyError={null}
      historyStats={stats}
      historyGroups={buildHistoryGroups(review)}
      exercises={review.exercises}
      historyWeekTypeName={null}
      deletingHistory={false}
      onBack={jest.fn()}
      onRetry={jest.fn()}
      onDeleteHistory={jest.fn()}
      {...extraProps}
    />
  );
}

function renderHistoryReview(
  review: SessionReview,
  extraProps: Partial<React.ComponentProps<typeof WorkoutHistoryReview>> = {}
) {
  return render(buildReviewElement(review, extraProps));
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
    mockAddHistorySessionExercise.mockResolvedValue({
      sessionExerciseId: 'se-history-new',
      initialSetId: 'set-history-new',
    });
    mockSoftDeleteHistorySessionExercise.mockResolvedValue(undefined);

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
    it('只读切换编辑；编辑态默认全折叠、手风琴互斥展开/收起、进出编辑态重置展开组', async () => {
      const review = makeReview({
        sets: [
          makeWorkoutSet({
            id: 'set-1',
            setIndex: 1,
            weightKg: 60,
            reps: 8,
            isCompleted: true,
          }),
          makeWorkoutSet({
            id: 'set-2',
            setIndex: 2,
            weightKg: 65,
            reps: 6,
            isCompleted: true,
          }),
        ],
      });
      const onToggleEditing = jest.fn();

      const screen = await renderHistoryReview(review, {
        editing: false,
        onToggleEditing,
      });

      expect(screen.getByText('只读复盘')).toBeTruthy();
      expect(screen.queryByTestId('history-edit-collapsed-set-1')).toBeNull();
      expect(screen.queryByTestId('history-weight-set-1')).toBeNull();
      await fireEvent.press(screen.getByTestId('history-edit-toggle'));
      expect(onToggleEditing).toHaveBeenCalledTimes(1);

      await screen.rerender(
        buildReviewElement(review, { editing: true, onToggleEditing })
      );

      expect(screen.getByText('完成')).toBeTruthy();
      expect(screen.queryByText('✓ 完成本组')).toBeNull();
      // 默认全部折叠：显示紧凑摘要、数值摘要与「编辑」提示，不渲染输入框
      expect(screen.getByTestId('history-edit-collapsed-set-1')).toBeTruthy();
      expect(screen.getByTestId('history-edit-collapsed-set-2')).toBeTruthy();
      expect(screen.getByText('60 kg × 8 次')).toBeTruthy();
      expect(screen.getAllByText('编辑')).toHaveLength(2);
      expect(screen.queryByTestId('history-edit-set-set-1')).toBeNull();
      expect(screen.queryByTestId('history-weight-set-1')).toBeNull();

      // 点击第 1 组展开
      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-1'));
      expect(screen.getByTestId('history-edit-set-set-1')).toBeTruthy();
      expect(screen.getByTestId('history-weight-set-1')).toBeTruthy();
      expect(screen.queryByTestId('history-edit-set-set-2')).toBeNull();

      // 点击第 2 组自动收起第 1 组并展开第 2 组
      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-2'));
      expect(screen.queryByTestId('history-edit-set-set-1')).toBeNull();
      expect(screen.queryByTestId('history-weight-set-1')).toBeNull();
      expect(screen.getByTestId('history-edit-set-set-2')).toBeTruthy();
      expect(screen.getByTestId('history-weight-set-2')).toBeTruthy();

      // 「收起」按钮收起当前组
      await fireEvent.press(screen.getByTestId('history-collapse-set-2'));
      expect(screen.queryByTestId('history-edit-set-set-2')).toBeNull();
      expect(screen.getByTestId('history-edit-collapsed-set-2')).toBeTruthy();

      // 退出再进入编辑态时 expandedSetId 重置为 null
      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-1'));
      expect(screen.getByTestId('history-edit-set-set-1')).toBeTruthy();
      await screen.rerender(
        buildReviewElement(review, { editing: false, onToggleEditing })
      );
      await screen.rerender(
        buildReviewElement(review, { editing: true, onToggleEditing })
      );
      expect(screen.queryByTestId('history-edit-set-set-1')).toBeNull();
      expect(screen.getByTestId('history-edit-collapsed-set-1')).toBeTruthy();
    });

    it('展开组修改重量/次数/热身切换、删除回调正确；补加一组返回新 setId 后自动展开新组', async () => {
      const baseReview = makeReview();
      const onUpdateHistorySet = jest.fn();
      const onDeleteHistorySet = jest.fn();
      let resolveAdd: ((setId: string) => void) | undefined;
      const onAddHistorySet = jest.fn(
        () =>
          new Promise<string>((resolve) => {
            resolveAdd = resolve;
          })
      );

      const screen = await renderHistoryReview(baseReview, {
        editing: true,
        onUpdateHistorySet,
        onAddHistorySet,
        onDeleteHistorySet,
      });

      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-1'));
      // 组内不再渲染「自重 / 负重」切换按钮，也不显示「✓ 完成本组」
      expect(screen.queryByTestId('history-bodyweight-set-1')).toBeNull();
      expect(screen.queryByTestId('history-weighted-set-1')).toBeNull();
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

      const addedSet = makeWorkoutSet({
        id: 'set-added-1',
        setIndex: 2,
        weightKg: 60,
        reps: 8,
        isCompleted: true,
      });
      const refreshedReview: SessionReview = {
        ...baseReview,
        sets: [...baseReview.sets, addedSet],
      };
      await screen.rerender(
        buildReviewElement(refreshedReview, {
          editing: true,
          onUpdateHistorySet,
          onAddHistorySet,
          onDeleteHistorySet,
        })
      );
      await act(async () => {
        resolveAdd?.('set-added-1');
        await Promise.resolve();
      });

      expect(screen.getByTestId('history-edit-set-set-added-1')).toBeTruthy();
      expect(screen.queryByTestId('history-edit-set-set-1')).toBeNull();

      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-1'));
      await fireEvent.press(screen.getByTestId('history-delete-set-1'));
      expect(onDeleteHistorySet).toHaveBeenCalledWith('set-1');
    });

    it('动作级「负重 / 自重」分段切换批量更新、保留本地切换状态并支持逐组回退', async () => {
      const buildWeightReview = (weights: [number, number]) =>
        makeReview({
          sets: [
            makeWorkoutSet({
              id: 'set-1',
              setIndex: 1,
              weightKg: weights[0],
              reps: 10,
              isCompleted: true,
            }),
            makeWorkoutSet({
              id: 'set-2',
              setIndex: 2,
              weightKg: weights[1],
              reps: 8,
              isCompleted: true,
            }),
          ],
        });

      const initialReview = buildWeightReview([60, 0]);
      const onBatchUpdateHistorySets = jest.fn();
      const onUpdateHistorySet = jest.fn();
      const screen = await renderHistoryReview(initialReview, {
        editing: true,
        onBatchUpdateHistorySets,
        onUpdateHistorySet,
      });

      // 任一组重量 > 0 → 初始为负重态
      expect(
        screen.getByTestId('history-exercise-mode-weighted-se-1').props
          .accessibilityState?.selected
      ).toBe(true);

      await fireEvent.press(
        screen.getByTestId('history-exercise-mode-bodyweight-se-1')
      );
      expect(onBatchUpdateHistorySets).toHaveBeenCalledTimes(1);
      expect(onBatchUpdateHistorySets).toHaveBeenCalledWith(
        ['set-1', 'set-2'],
        { weightKg: 0 }
      );
      expect(onUpdateHistorySet).not.toHaveBeenCalled();

      // 外部重量刷新不覆盖用户本地切换：即便部分组仍非 0，仍保持自重选中态
      await screen.rerender(
        buildReviewElement(buildWeightReview([0, 30]), {
          editing: true,
          onBatchUpdateHistorySets,
          onUpdateHistorySet,
        })
      );
      expect(
        screen.getByTestId('history-exercise-mode-bodyweight-se-1').props
          .accessibilityState?.selected
      ).toBe(true);

      // 自重模式下展开组显示「自重」与次数输入，不显示重量输入框
      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-1'));
      expect(screen.queryByTestId('history-weight-set-1')).toBeNull();
      expect(screen.getByTestId('history-reps-set-1')).toBeTruthy();
      expect(screen.getByTestId('history-exercise-mode-bodyweight-se-1')).toBeTruthy();

      // 切回负重：仅对 weightKg === 0 的组更新 weightKg: null
      await fireEvent.press(
        screen.getByTestId('history-exercise-mode-weighted-se-1')
      );
      expect(onBatchUpdateHistorySets).toHaveBeenLastCalledWith(['set-1'], {
        weightKg: null,
      });
      await fireEvent.press(screen.getByTestId('history-collapse-set-1'));

      // 未传 onBatchUpdateHistorySets 时回退逐条调用 onUpdateHistorySet
      await screen.unmount();
      const fallbackBatchMissingReview = buildWeightReview([0, 0]);
      const fallbackUpdate = jest.fn();
      const fallbackScreen = await renderHistoryReview(
        fallbackBatchMissingReview,
        {
          editing: true,
          onUpdateHistorySet: fallbackUpdate,
        }
      );
      expect(
        fallbackScreen.getByTestId('history-exercise-mode-bodyweight-se-1').props
          .accessibilityState?.selected
      ).toBe(true);

      await fireEvent.press(
        fallbackScreen.getByTestId('history-exercise-mode-weighted-se-1')
      );
      expect(fallbackUpdate).toHaveBeenCalledTimes(2);
      expect(fallbackUpdate).toHaveBeenCalledWith('set-1', { weightKg: null });
      expect(fallbackUpdate).toHaveBeenCalledWith('set-2', { weightKg: null });

      fallbackUpdate.mockClear();
      await fireEvent.press(
        fallbackScreen.getByTestId('history-exercise-mode-bodyweight-se-1')
      );
      expect(fallbackUpdate).toHaveBeenCalledTimes(2);
      expect(fallbackUpdate).toHaveBeenCalledWith('set-1', { weightKg: 0 });
      expect(fallbackUpdate).toHaveBeenCalledWith('set-2', { weightKg: 0 });
    });

    it('单侧动作展开后显示紧凑左右次数输入并在自重/负重模式下均回调', async () => {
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

      expect(screen.queryByTestId('history-reps-left-set-uni')).toBeNull();
      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-uni'));
      expect(screen.getByTestId('history-weight-set-uni')).toBeTruthy();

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

      await fireEvent.press(
        screen.getByTestId('history-exercise-mode-bodyweight-se-1')
      );
      expect(screen.queryByTestId('history-weight-set-uni')).toBeNull();
      expect(screen.getByTestId('history-reps-left-set-uni')).toBeTruthy();
    });

    it('计时与助力动作展开后显示紧凑时长/助力输入并回调，且不显示负重切换', async () => {
      const plank = makeExercise({
        id: 'ex-plank',
        name: '平板支撑',
        trackingType: 'duration',
      });
      const durationReview = makeReview({
        exercise: plank,
        sets: [
          makeWorkoutSet({
            id: 'set-dur',
            exerciseId: plank.id,
            durationSeconds: 60,
            weightKg: null,
            reps: null,
            isCompleted: true,
          }),
        ],
      });
      const onUpdateHistorySet = jest.fn();
      const durationScreen = await renderHistoryReview(durationReview, {
        editing: true,
        onUpdateHistorySet,
      });
      expect(
        durationScreen.queryByTestId('history-exercise-mode-weighted-se-1')
      ).toBeNull();
      await fireEvent.press(
        durationScreen.getByTestId('history-edit-collapsed-set-dur')
      );
      expect(durationScreen.queryByTestId('history-weight-set-dur')).toBeNull();
      await fireEvent.changeText(
        durationScreen.getByTestId('history-duration-set-dur'),
        '90'
      );
      expect(onUpdateHistorySet).toHaveBeenCalledWith('set-dur', {
        durationSeconds: 90,
      });
      await durationScreen.unmount();

      const assistExercise = makeExercise({
        id: 'ex-assist',
        name: '助力引体向上',
        trackingType: 'assist_reps',
      });
      const assistReview = makeReview({
        exercise: assistExercise,
        sets: [
          makeWorkoutSet({
            id: 'set-assist',
            exerciseId: assistExercise.id,
            assistWeightKg: 20,
            reps: 10,
            isCompleted: true,
          }),
        ],
      });
      const assistScreen = await renderHistoryReview(assistReview, {
        editing: true,
        onUpdateHistorySet,
      });
      expect(
        assistScreen.queryByTestId('history-exercise-mode-weighted-se-1')
      ).toBeNull();
      await fireEvent.press(
        assistScreen.getByTestId('history-edit-collapsed-set-assist')
      );
      expect(assistScreen.getByTestId('history-reps-set-assist')).toBeTruthy();
      expect(assistScreen.queryByTestId('history-weight-set-assist')).toBeNull();
      await fireEvent.changeText(
        assistScreen.getByTestId('history-assist-set-assist'),
        '25'
      );
      expect(onUpdateHistorySet).toHaveBeenCalledWith('set-assist', {
        assistWeightKg: 25,
      });
    });
  });

  describe('WorkoutScreen 历史轻量编辑持久化', () => {
    it('路由 edit=1 默认进入编辑态且折叠单组，展开改重量落盘并重新加载复盘，删单组二次确认后落盘刷新', async () => {
      mockParams = { id: 'sess-done', edit: '1' };
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

      const screen = await render(<WorkoutScreen />);

      await screen.findByTestId('history-edit-collapsed-set-1');
      expect(screen.getByText('完成')).toBeTruthy();
      expect(screen.queryByTestId('history-weight-set-1')).toBeNull();

      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-1'));
      await screen.findByTestId('history-weight-set-1');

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

      // 父层刷新复盘数据但 editing 未变化，当前展开组保持展开
      expect(screen.getByTestId('history-edit-set-set-1')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('history-delete-set-1'));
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
        expect(screen.queryByTestId('history-edit-collapsed-set-1')).toBeNull();
      });

      alertSpy.mockRestore();
    });

    it('补加一组继承最后一组正式组重量直接落盘并自动展开新组', async () => {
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
        const editors = screen.getAllByTestId(/^history-edit-set-/);
        expect(editors).toHaveLength(1);
        const editorTestId = String(editors[0]?.props.testID ?? '');
        const newSetId = editorTestId.replace('history-edit-set-', '');
        expect(newSetId.startsWith('set-new-')).toBe(true);
        expect(screen.getByTestId(`history-weight-${newSetId}`).props.value).toBe(
          '60'
        );
      });
      // 同一时间最多展开一组：原第 1 组自动收起为折叠摘要
      expect(screen.queryByTestId('history-edit-set-set-1')).toBeNull();
      expect(screen.getByTestId('history-edit-collapsed-set-1')).toBeTruthy();
    });
  });
});
