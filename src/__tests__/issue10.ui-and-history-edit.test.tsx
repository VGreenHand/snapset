import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';

import {
  makeExercise,
  makeSession,
  makeSessionExercise,
  makeWorkoutSet,
  resetWorkoutStore,
} from './helpers/uiTestHelper';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type NodeSqliteDatabaseAdapter,
} from './helpers/nodeSqliteAdapter';
import type { SessionReview } from '../db/repositories/sessionRepo';
import type { DaySessionSummary } from '../db/repositories/statsRepo';
import type { Exercise, WorkoutSet } from '../types/domain';
import { withTransactionAsync } from '../db/database';
import {
  addHistorySessionExercise,
  getSessionReview,
  softDeleteHistorySessionExercise,
} from '../db/repositories/sessionRepo';
import { SwipeableRow } from '../ui/SwipeableRow';
import {
  WorkoutHistoryReview,
  buildHistoryGroups,
} from '../ui/WorkoutHistoryReview';
import { radius } from '../ui/theme';
import DayStatsScreen from '../../app/stats/day/[date]';

const DATE = '2026-12-22';

const mockRouter = {
  back: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
  canGoBack: jest.fn(() => true),
};

let mockParams: Record<string, string> = { date: DATE };
let mockDaySummaries: DaySessionSummary[] = [];
let mockSqliteDb: NodeSqliteDatabaseAdapter | null = null;
const mockGetDaySessionSummaries = jest.fn();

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
  DATABASE_NAME: 'snapset.db',
  getDatabase: jest.fn(async () => mockSqliteDb ?? {}),
  withTransactionAsync: jest.fn(
    async (task: (db: unknown) => Promise<unknown>) => {
      const database = mockSqliteDb;
      if (!database) {
        throw new Error('测试数据库尚未初始化');
      }
      let result: unknown;
      await database.withTransactionAsync(async () => {
        result = await task(database);
      });
      return result;
    }
  ),
  runSerializedDbWrite: jest.fn(
    async (task: (db: unknown) => Promise<unknown>) => {
      const database = mockSqliteDb;
      if (!database) {
        throw new Error('测试数据库尚未初始化');
      }
      return task(database);
    }
  ),
  closeDatabase: jest.fn(async () => undefined),
}));

jest.mock('../db/repositories/statsRepo', () => ({
  getDaySessionSummaries: (...args: unknown[]) =>
    mockGetDaySessionSummaries(...args),
}));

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
    exercise?: Exercise;
    extraExercises?: Exercise[];
    sets?: WorkoutSet[];
    sessionExerciseId?: string;
  } = {}
): SessionReview {
  const session = makeSession({
    id: 'sess-done',
    status: 'done',
    localDate: DATE,
    startedAt: `${DATE}T08:00:00.000Z`,
    endedAt: `${DATE}T09:00:00.000Z`,
    note: null,
  });
  const exercise =
    overrides.exercise ??
    makeExercise({
      id: 'ex-bench',
      name: '杠铃卧推',
      trackingType: 'weight_reps',
    });
  const sessionExerciseId = overrides.sessionExerciseId ?? 'se-1';
  const sessionExercise = makeSessionExercise({
    id: sessionExerciseId,
    sessionId: session.id,
    exerciseId: exercise.id,
    position: 1,
  });
  const sets = overrides.sets ?? [
    makeWorkoutSet({
      id: 'set-1',
      sessionId: session.id,
      sessionExerciseId,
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
    exercises: [exercise, ...(overrides.extraExercises ?? [])],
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
    totalVolumeKg: 0,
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

describe('Issue #10：圆角/按压态、历史手风琴与动作级负重、增删与持久化', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { date: DATE };
    mockSqliteDb = null;
    mockRouter.canGoBack.mockReturnValue(true);
    mockDaySummaries = [
      makeDaySummary({ sessionId: 'sess-done', title: '胸肩日', status: 'done' }),
    ];
    mockGetDaySessionSummaries.mockImplementation(async () => mockDaySummaries);
    resetWorkoutStore({
      initialized: true,
      activeSession: null,
      bootstrap: jest.fn(async () => undefined),
    });
  });

  describe('1. SwipeableRow borderRadius 与 DayStatsScreen 按压态', () => {
    it('SwipeableRow 将 borderRadius 传递到外层容器，缺省回落为 0', async () => {
      const actions = [
        {
          key: 'edit',
          label: '编辑',
          tone: 'accent' as const,
          onPress: jest.fn(),
          testID: 'swipe-action-edit',
        },
      ];
      const screen = await render(
        <SwipeableRow borderRadius={24} actions={actions}>
          <Text>左滑卡片内容</Text>
        </SwipeableRow>
      );
      const hasContainerWithRadius = (
        node: ReturnType<typeof screen.toJSON>,
        value: number
      ): boolean => {
        if (!node || typeof node === 'string') return false;
        if (Array.isArray(node)) {
          return node.some((child) => hasContainerWithRadius(child, value));
        }
        const flat = StyleSheet.flatten(node.props?.style);
        if (flat?.overflow === 'hidden' && flat?.borderRadius === value) {
          return true;
        }
        return (node.children ?? []).some((child) =>
          hasContainerWithRadius(child as ReturnType<typeof screen.toJSON>, value)
        );
      };

      expect(hasContainerWithRadius(screen.toJSON(), 24)).toBe(true);

      await screen.rerender(
        <SwipeableRow actions={actions}>
          <Text>左滑卡片内容</Text>
        </SwipeableRow>
      );
      expect(hasContainerWithRadius(screen.toJSON(), 0)).toBe(true);
    });

    it('DayStatsScreen 给 SwipeableRow 传 radius.xl，卡片按压态不降透明度', async () => {
      const screen = await render(<DayStatsScreen />);
      await screen.findByTestId('swipe-edit-sess-done');

      const hasRadiusXl = (
        node: ReturnType<typeof screen.toJSON>
      ): boolean => {
        if (!node || typeof node === 'string') return false;
        if (Array.isArray(node)) {
          return node.some((child) => hasRadiusXl(child));
        }
        const flat = StyleSheet.flatten(node.props?.style);
        if (flat?.overflow === 'hidden' && flat?.borderRadius === radius.xl) {
          return true;
        }
        return (node.children ?? []).some((child) =>
          hasRadiusXl(child as ReturnType<typeof screen.toJSON>)
        );
      };
      expect(hasRadiusXl(screen.toJSON())).toBe(true);

      const card = screen.getByLabelText('查看复盘：胸肩日');
      expect(StyleSheet.flatten(card.props.style)?.opacity ?? 1).toBe(1);
      await fireEvent(card, 'pressIn');
      const pressedFlat = StyleSheet.flatten(card.props.style);
      expect(pressedFlat?.opacity ?? 1).toBe(1);
    });
  });

  describe('2. WorkoutHistoryReview 编辑态单组手风琴', () => {
    it('默认全折叠 → 点第 1 组展开第 1 组 → 点第 2 组收起第 1 组并展开第 2 组', async () => {
      const review = makeReview({
        sets: [
          makeWorkoutSet({
            id: 'set-1',
            sessionId: 'sess-done',
            sessionExerciseId: 'se-1',
            exerciseId: 'ex-bench',
            setIndex: 1,
            weightKg: 60,
            reps: 8,
            isCompleted: true,
          }),
          makeWorkoutSet({
            id: 'set-2',
            sessionId: 'sess-done',
            sessionExerciseId: 'se-1',
            exerciseId: 'ex-bench',
            setIndex: 2,
            weightKg: 80,
            reps: 5,
            isCompleted: true,
          }),
        ],
      });
      const screen = await renderHistoryReview(review, { editing: true });

      // 默认全部折叠：渲染紧凑摘要行（序号、数值摘要、「编辑」提示）
      expect(screen.getByTestId('history-edit-collapsed-set-1')).toBeTruthy();
      expect(screen.getByTestId('history-edit-collapsed-set-2')).toBeTruthy();
      expect(screen.queryByTestId('history-edit-set-set-1')).toBeNull();
      expect(screen.queryByTestId('history-edit-set-set-2')).toBeNull();
      expect(screen.queryByTestId('history-weight-set-1')).toBeNull();
      expect(screen.getByText('60 kg × 8 次')).toBeTruthy();
      expect(screen.getByText('80 kg × 5 次')).toBeTruthy();

      // 点击第 1 组 → 仅展开第 1 组
      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-1'));
      expect(screen.getByTestId('history-edit-set-set-1')).toBeTruthy();
      expect(screen.queryByTestId('history-edit-set-set-2')).toBeNull();
      expect(screen.queryByTestId('history-edit-collapsed-set-1')).toBeNull();

      const firstEditor = screen.getByTestId('history-edit-set-set-1');
      // 紧凑单行 kg × 次：输入框带 kg / 次 后缀与乘号，无上方重复标签、无组内自重切换
      expect(within(firstEditor).getByText('kg')).toBeTruthy();
      expect(within(firstEditor).getByText('次')).toBeTruthy();
      expect(within(firstEditor).getByText('×')).toBeTruthy();
      expect(within(firstEditor).queryByText('负重')).toBeNull();
      expect(within(firstEditor).queryByText('次数')).toBeNull();
      expect(within(firstEditor).getByTestId('history-warmup-set-1')).toBeTruthy();
      expect(within(firstEditor).getByTestId('history-delete-set-1')).toBeTruthy();
      expect(within(firstEditor).getByText('收起')).toBeTruthy();

      // 点击第 2 组 → 自动收起第 1 组并展开第 2 组
      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-2'));
      expect(screen.queryByTestId('history-edit-set-set-1')).toBeNull();
      expect(screen.queryByTestId('history-weight-set-1')).toBeNull();
      expect(screen.getByTestId('history-edit-collapsed-set-1')).toBeTruthy();
      expect(screen.getByTestId('history-edit-set-set-2')).toBeTruthy();
      expect(screen.getByTestId('history-weight-set-2')).toBeTruthy();

      // 点击「收起」→ 全部折叠
      await fireEvent.press(screen.getByTestId('history-collapse-set-2'));
      expect(screen.queryByTestId('history-edit-set-set-2')).toBeNull();
      expect(screen.getByTestId('history-edit-collapsed-set-2')).toBeTruthy();
    });
  });

  describe('3. 历史编辑态动作级「负重 / 自重」切换', () => {
    it('切自重批量置 0、切负重仅将 weightKg === 0 组置 null，并保留本地切换态', async () => {
      const buildSetsReview = (firstWeight: number, secondWeight: number) =>
        makeReview({
          sets: [
            makeWorkoutSet({
              id: 'set-1',
              sessionId: 'sess-done',
              sessionExerciseId: 'se-1',
              exerciseId: 'ex-bench',
              setIndex: 1,
              weightKg: firstWeight,
              reps: 10,
              isCompleted: true,
            }),
            makeWorkoutSet({
              id: 'set-2',
              sessionId: 'sess-done',
              sessionExerciseId: 'se-1',
              exerciseId: 'ex-bench',
              setIndex: 2,
              weightKg: secondWeight,
              reps: 8,
              isCompleted: true,
            }),
          ],
        });

      const onBatchUpdateHistorySets = jest.fn();
      const onUpdateHistorySet = jest.fn();
      const screen = await renderHistoryReview(buildSetsReview(50, 60), {
        editing: true,
        onBatchUpdateHistorySets,
        onUpdateHistorySet,
      });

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

      // 模拟部分组已落盘为 0、部分组外部仍为 40：本地切换状态保持自重不被推导覆盖
      await screen.rerender(
        buildReviewElement(buildSetsReview(0, 40), {
          editing: true,
          onBatchUpdateHistorySets,
          onUpdateHistorySet,
        })
      );
      expect(
        screen.getByTestId('history-exercise-mode-bodyweight-se-1').props
          .accessibilityState?.selected
      ).toBe(true);

      await fireEvent.press(
        screen.getByTestId('history-exercise-mode-weighted-se-1')
      );
      expect(onBatchUpdateHistorySets).toHaveBeenCalledTimes(2);
      expect(onBatchUpdateHistorySets).toHaveBeenLastCalledWith(['set-1'], {
        weightKg: null,
      });
    });

    it('全部组重量为 0 时初始推导为自重态，且不传批量回调时回退逐条更新', async () => {
      const review = makeReview({
        sets: [
          makeWorkoutSet({
            id: 'set-1',
            sessionId: 'sess-done',
            sessionExerciseId: 'se-1',
            exerciseId: 'ex-bench',
            weightKg: 0,
            reps: 12,
            isCompleted: true,
          }),
        ],
      });
      const onUpdateHistorySet = jest.fn();
      const screen = await renderHistoryReview(review, {
        editing: true,
        onUpdateHistorySet,
      });

      expect(
        screen.getByTestId('history-exercise-mode-bodyweight-se-1').props
          .accessibilityState?.selected
      ).toBe(true);

      await fireEvent.press(
        screen.getByTestId('history-exercise-mode-bodyweight-se-1')
      );
      expect(onUpdateHistorySet).toHaveBeenCalledWith('set-1', { weightKg: 0 });

      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-1'));
      expect(screen.queryByTestId('history-weight-set-1')).toBeNull();
      expect(
        within(screen.getByTestId('history-edit-set-set-1')).getByText('自重')
      ).toBeTruthy();
      expect(screen.getByTestId('history-reps-set-1')).toBeTruthy();
    });
  });

  describe('4. sessionRepo 历史动作追加与软删事务', () => {
    beforeEach(async () => {
      mockSqliteDb = await createSeededTestDb();
    });

    afterEach(() => {
      mockSqliteDb?.close();
      mockSqliteDb = null;
    });

    async function insertDoneSession(
      db: NodeSqliteDatabaseAdapter,
      sessionId: string
    ): Promise<void> {
      const startedAt = `${DATE}T08:00:00.000Z`;
      const endedAt = `${DATE}T09:00:00.000Z`;
      await db.runAsync(
        `INSERT INTO workout_sessions (
           id, plan_id, week_type_id, phase_id, title, status, local_date,
           started_at, ended_at, note, created_at, updated_at, deleted_at, server_seq
         ) VALUES (?, NULL, NULL, NULL, '胸背训练', 'done', ?, ?, ?, NULL, ?, ?, NULL, 0)`,
        [sessionId, DATE, startedAt, endedAt, startedAt, endedAt]
      );
    }

    async function insertSnapshotWithSets(
      db: NodeSqliteDatabaseAdapter,
      input: {
        id: string;
        sessionId: string;
        exerciseId: string;
        position: number;
        setIds: string[];
      }
    ): Promise<void> {
      const now = `${DATE}T08:05:00.000Z`;
      await db.runAsync(
        `INSERT INTO session_exercises (
           id, session_id, exercise_id, position, target_sets, target_reps, rest_seconds,
           created_at, updated_at, deleted_at, server_seq
         ) VALUES (?, ?, ?, ?, 3, 8, 90, ?, ?, NULL, 0)`,
        [input.id, input.sessionId, input.exerciseId, input.position, now, now]
      );
      for (let index = 0; index < input.setIds.length; index += 1) {
        await db.runAsync(
          `INSERT INTO workout_sets (
             id, session_id, session_exercise_id, exercise_id, set_index, set_type,
             target_reps, weight_kg, reps, duration_seconds, assist_weight_kg,
             reps_left, reps_right, is_completed, completed_at,
             created_at, updated_at, deleted_at, server_seq
           ) VALUES (?, ?, ?, ?, ?, 'normal', 8, 50, 8, NULL, NULL, NULL, NULL, 1, ?, ?, ?, NULL, 0)`,
          [
            input.setIds[index],
            input.sessionId,
            input.id,
            input.exerciseId,
            index + 1,
            now,
            now,
            now,
          ]
        );
      }
    }

    it('addHistorySessionExercise 事务内追加动作与 1 组已完成正式组并持久化，写入失败整体回滚', async () => {
      const db = mockSqliteDb;
      if (!db) {
        throw new Error('测试数据库未初始化');
      }
      const sessionId = 'sess-tx-add';
      await insertDoneSession(db, sessionId);
      await insertSnapshotWithSets(db, {
        id: 'se-old-1',
        sessionId,
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        position: 1,
        setIds: ['set-old-1'],
      });
      await insertSnapshotWithSets(db, {
        id: 'se-old-4',
        sessionId,
        exerciseId: SEED_EXERCISE_IDS.barbellRow,
        position: 4,
        setIds: ['set-old-2', 'set-old-3'],
      });

      const mockTx = withTransactionAsync as unknown as jest.Mock;
      mockTx.mockClear();

      const added = await addHistorySessionExercise(
        sessionId,
        SEED_EXERCISE_IDS.plank
      );

      expect(mockTx).toHaveBeenCalledTimes(1);
      expect(db.transactionDepth()).toBe(0);
      expect(added.sessionExerciseId).toEqual(expect.any(String));
      expect(added.initialSetId).toEqual(expect.any(String));

      const snapshotRow = await db.getFirstAsync<{
        position: number;
        target_sets: number | null;
        deleted_at: string | null;
      }>(
        'SELECT position, target_sets, deleted_at FROM session_exercises WHERE id = ?',
        [added.sessionExerciseId]
      );
      expect(snapshotRow).toEqual({
        position: 5,
        target_sets: null,
        deleted_at: null,
      });

      const setRow = await db.getFirstAsync<{
        session_exercise_id: string | null;
        set_type: string;
        is_completed: number;
        completed_at: string | null;
        deleted_at: string | null;
      }>(
        `SELECT session_exercise_id, set_type, is_completed, completed_at, deleted_at
         FROM workout_sets WHERE id = ?`,
        [added.initialSetId]
      );
      expect(setRow).toEqual({
        session_exercise_id: added.sessionExerciseId,
        set_type: 'normal',
        is_completed: 1,
        completed_at: `${DATE}T09:00:00.000Z`,
        deleted_at: null,
      });

      // 通过仓储读取复盘确认提交后可持久读到
      const review = await getSessionReview(sessionId);
      expect(review?.sessionExercises.map((item) => item.id)).toContain(
        added.sessionExerciseId
      );
      expect(review?.sets.map((item) => item.id)).toContain(added.initialSetId);

      // 制造训练组写入失败，验证同事务内的动作快照 INSERT 一并回滚
      const countRowBefore = await db.getFirstAsync<{ count: number }>(
        'SELECT COUNT(*) AS count FROM session_exercises WHERE session_id = ?',
        [sessionId]
      );
      await db.execAsync(`
        CREATE TRIGGER fail_history_add_set
        BEFORE INSERT ON workout_sets
        WHEN NEW.exercise_id = '${SEED_EXERCISE_IDS.dumbbellPress}'
        BEGIN
          SELECT RAISE(ABORT, 'forced history set insert failure');
        END;
      `);
      try {
        await expect(
          addHistorySessionExercise(
            sessionId,
            SEED_EXERCISE_IDS.dumbbellPress
          )
        ).rejects.toThrow(/forced history set insert failure/);
      } finally {
        await db.execAsync('DROP TRIGGER fail_history_add_set');
      }

      const countRowAfter = await db.getFirstAsync<{ count: number }>(
        'SELECT COUNT(*) AS count FROM session_exercises WHERE session_id = ?',
        [sessionId]
      );
      expect(countRowAfter?.count).toBe(countRowBefore?.count);
      expect(db.transactionDepth()).toBe(0);
    });

    it('softDeleteHistorySessionExercise 事务软删动作快照并级联软删其全部训练组', async () => {
      const db = mockSqliteDb;
      if (!db) {
        throw new Error('测试数据库未初始化');
      }
      const sessionId = 'sess-tx-del';
      await insertDoneSession(db, sessionId);
      await insertSnapshotWithSets(db, {
        id: 'se-target',
        sessionId,
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        position: 1,
        setIds: ['set-t-1', 'set-t-2'],
      });
      await insertSnapshotWithSets(db, {
        id: 'se-other',
        sessionId,
        exerciseId: SEED_EXERCISE_IDS.latPulldown,
        position: 2,
        setIds: ['set-o-1'],
      });

      const mockTx = withTransactionAsync as unknown as jest.Mock;
      mockTx.mockClear();

      await softDeleteHistorySessionExercise('se-target');

      expect(mockTx).toHaveBeenCalledTimes(1);
      expect(db.transactionDepth()).toBe(0);

      // 软删而非物理删除：原始行仍在表中，deleted_at 已写入
      const targetRows = await db.getAllAsync<{
        id: string;
        deleted_at: string | null;
      }>(
        `SELECT id, deleted_at FROM workout_sets
         WHERE session_exercise_id = ? ORDER BY id ASC`,
        ['se-target']
      );
      expect(targetRows.map((row) => row.id)).toEqual(['set-t-1', 'set-t-2']);
      for (const row of targetRows) {
        expect(typeof row.deleted_at).toBe('string');
        expect(row.deleted_at).not.toBeNull();
      }

      const targetSnapshot = await db.getFirstAsync<{
        deleted_at: string | null;
      }>('SELECT deleted_at FROM session_exercises WHERE id = ?', ['se-target']);
      expect(targetSnapshot?.deleted_at).not.toBeNull();

      const otherSnapshot = await db.getFirstAsync<{
        deleted_at: string | null;
      }>('SELECT deleted_at FROM session_exercises WHERE id = ?', ['se-other']);
      expect(otherSnapshot?.deleted_at).toBeNull();
      const otherSet = await db.getFirstAsync<{ deleted_at: string | null }>(
        'SELECT deleted_at FROM workout_sets WHERE id = ?',
        ['set-o-1']
      );
      expect(otherSet?.deleted_at).toBeNull();

      // 级联结果在复盘查询中同步生效：被删动作与其训练组不再出现，其他动作不受影响
      const review = await getSessionReview(sessionId);
      expect(review?.sessionExercises.map((item) => item.id)).toEqual([
        'se-other',
      ]);
      expect(review?.sets.map((item) => item.id)).toEqual(['set-o-1']);
    });
  });

  describe('5. WorkoutHistoryReview 删除动作与添加动作', () => {
    it('点击「删除动作」回调 sessionExerciseId 与动作名；「+ 添加动作」选择后回调、关闭选择器并自动展开新组', async () => {
      const bench = makeExercise({
        id: 'ex-bench',
        name: '杠铃卧推',
        trackingType: 'weight_reps',
      });
      const squat = makeExercise({
        id: 'ex-squat',
        name: '杠铃深蹲',
        trackingType: 'weight_reps',
        muscleGroup: '腿',
      });
      const baseReview = makeReview({
        exercise: bench,
        extraExercises: [squat],
      });

      const onDeleteHistoryExercise = jest.fn();
      let resolveAdd: ((value: string | void) => void) | undefined;
      const onAddHistoryExercise = jest.fn(
        () =>
          new Promise<string | void>((resolve) => {
            resolveAdd = resolve;
          })
      );

      const extraProps: Partial<
        React.ComponentProps<typeof WorkoutHistoryReview>
      > = {
        editing: true,
        onDeleteHistoryExercise,
        onAddHistoryExercise,
      };
      const screen = await renderHistoryReview(baseReview, extraProps);

      // 「删除动作」回调参数
      await fireEvent.press(
        screen.getByTestId('history-delete-exercise-se-1')
      );
      expect(onDeleteHistoryExercise).toHaveBeenCalledTimes(1);
      expect(onDeleteHistoryExercise).toHaveBeenCalledWith(
        'se-1',
        '杠铃卧推'
      );

      // 先展开原有第 1 组，验证添加新动作后手风琴切换至新组
      await fireEvent.press(screen.getByTestId('history-edit-collapsed-set-1'));
      expect(screen.getByTestId('history-edit-set-set-1')).toBeTruthy();

      // 打开动作选择器
      expect(screen.queryByLabelText('添加杠铃深蹲')).toBeNull();
      await fireEvent.press(screen.getByTestId('history-add-exercise'));
      expect(screen.getByLabelText('添加杠铃深蹲')).toBeTruthy();

      // 选择动作触发 onAddHistoryExercise
      await fireEvent.press(screen.getByLabelText('添加杠铃深蹲'));
      expect(onAddHistoryExercise).toHaveBeenCalledTimes(1);
      expect(onAddHistoryExercise).toHaveBeenCalledWith('ex-squat');

      // 模拟父层在 Promise 返回前已刷新复盘数据：新组在拿到 setId 前保持折叠
      const addedSet = makeWorkoutSet({
        id: 'set-picker-new',
        sessionId: baseReview.session.id,
        sessionExerciseId: 'se-2',
        exerciseId: squat.id,
        setIndex: 1,
        weightKg: null,
        reps: null,
        isCompleted: true,
      });
      const addedSessionExercise = makeSessionExercise({
        id: 'se-2',
        sessionId: baseReview.session.id,
        exerciseId: squat.id,
        position: 2,
      });
      const refreshedReview: SessionReview = {
        ...baseReview,
        sessionExercises: [
          ...baseReview.sessionExercises,
          addedSessionExercise,
        ],
        sets: [...baseReview.sets, addedSet],
      };
      await screen.rerender(buildReviewElement(refreshedReview, extraProps));
      expect(screen.queryByTestId('history-edit-set-set-picker-new')).toBeNull();

      // 返回 newSetId 后关闭选择器并自动展开新组
      await act(async () => {
        resolveAdd?.('set-picker-new');
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(screen.queryByLabelText('添加杠铃深蹲')).toBeNull();
        expect(screen.getByTestId('history-edit-set-set-picker-new')).toBeTruthy();
      });
      expect(screen.queryByTestId('history-edit-set-set-1')).toBeNull();
      expect(screen.getByTestId('history-edit-collapsed-set-1')).toBeTruthy();

      // 未传 onDeleteHistoryExercise 或 group.sessionExerciseId 不存在时不渲染「删除动作」
      await screen.rerender(
        buildReviewElement(baseReview, {
          editing: true,
          historyGroups: [
            {
              exerciseId: bench.id,
              exercise: bench,
              sets: baseReview.sets,
            },
          ],
          onAddHistoryExercise,
        })
      );
      expect(screen.queryByTestId('history-delete-exercise-se-1')).toBeNull();
      expect(
        screen.queryByTestId('history-delete-exercise-ex-bench')
      ).toBeNull();
      // group.sessionExerciseId 缺省时 groupKey 回落到 exerciseId
      expect(
        screen.getByTestId('history-exercise-mode-weighted-ex-bench')
      ).toBeTruthy();
    });
  });
});
