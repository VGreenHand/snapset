import { getSetById } from '../db/repositories/setRepo';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

interface RestTimerMock {
  cancelRestNotification: jest.Mock;
  cancelRestNotifications: jest.Mock;
  scheduleRestNotification: jest.Mock;
  triggerLightHaptic: jest.Mock;
  triggerSuccessHaptic: jest.Mock;
}

describe('workoutStore：单事务 completeSet 与前台归零取消通知', () => {
  let seeded: SeededTestDb;

  beforeEach(async () => {
    jest.resetModules();
    seeded = await createSeededTestDb();
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => seeded),
    }));
    jest.doMock('../services/restTimer', () => ({
      cancelRestNotification: jest.fn(async () => undefined),
      cancelRestNotifications: jest.fn(async () => undefined),
      scheduleRestNotification: jest.fn(async () => undefined),
      triggerLightHaptic: jest.fn(async () => undefined),
      triggerSuccessHaptic: jest.fn(async () => undefined),
    }));
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 6, 1, 10, 0, 0));
  });

  afterEach(async () => {
    const { closeDatabase } =
      require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.useRealTimers();
    jest.dontMock('expo-sqlite');
    jest.dontMock('../services/restTimer');
    seeded.close();
  });

  async function bootStoreAndStartBlank() {
    const { useWorkoutStore } =
      require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();
    await useWorkoutStore.getState().startBlankWorkout();
    return useWorkoutStore;
  }

  it('completeSet 把当前组完成与同动作后续正式组跟随更新合并进单次 SQLite 事务', async () => {
    const store = await bootStoreAndStartBlank();
    const sessionExercise = await store
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.benchPress);
    await store
      .getState()
      .addSet(sessionExercise.id, SEED_EXERCISE_IDS.benchPress, 'normal');
    await store
      .getState()
      .addSet(sessionExercise.id, SEED_EXERCISE_IDS.benchPress, 'normal');
    const sets = store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(sets).toHaveLength(3);

    await store
      .getState()
      .updateSetFields(sets[0].id, { weightKg: 60, reps: 8 });

    const transactionStatements: string[][] = [];
    let activeStatements: string[] | null = null;
    const originalWithTransaction = seeded.withTransactionAsync.bind(seeded);
    const originalRunAsync = seeded.runAsync.bind(seeded);
    jest
      .spyOn(seeded, 'withTransactionAsync')
      .mockImplementation(async (task) => {
        const statements: string[] = [];
        transactionStatements.push(statements);
        const previous = activeStatements;
        activeStatements = statements;
        try {
          return await originalWithTransaction(task);
        } finally {
          activeStatements = previous;
        }
      });
    jest
      .spyOn(seeded, 'runAsync')
      .mockImplementation(async (source: string, ...params: unknown[]) => {
        if (activeStatements) {
          activeStatements.push(source);
        }
        return originalRunAsync(source, ...params);
      });

    const startedAt = Date.now();
    await store.getState().completeSet(sets[0].id);

    jest.restoreAllMocks();

    const setUpdateTransactions = transactionStatements.filter((statements) =>
      statements.some((sql) => sql.includes('UPDATE workout_sets'))
    );
    expect(setUpdateTransactions).toHaveLength(1);
    expect(
      setUpdateTransactions[0].filter((sql) =>
        sql.includes('UPDATE workout_sets')
      )
    ).toHaveLength(3);

    const after = store.getState().setsBySessionExercise[sessionExercise.id] ?? [];
    expect(after.map((set) => set.isCompleted)).toEqual([true, false, false]);
    expect(after.map((set) => set.weightKg)).toEqual([60, 60, 60]);
    expect(after.map((set) => set.reps)).toEqual([8, 8, 8]);
    for (const set of after) {
      const persisted = await getSetById(set.id, seeded);
      expect(persisted?.weightKg).toBe(60);
      expect(persisted?.reps).toBe(8);
    }

    const restTimer = require('../services/restTimer') as RestTimerMock;
    expect(restTimer.scheduleRestNotification).toHaveBeenCalledWith(
      startedAt + 120_000,
      {
        sessionId: expect.any(String),
        sessionExerciseId: sessionExercise.id,
      }
    );
    expect(store.getState().restEndTimestampMs).toBe(startedAt + 120_000);
  });

  it('前台 tickRestTimer 自然归零后触发完成震动并主动取消已调度通知', async () => {
    const store = await bootStoreAndStartBlank();
    const sessionExercise = await store
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.benchPress);
    const firstSet =
      store.getState().setsBySessionExercise[sessionExercise.id]?.[0];
    expect(firstSet).toBeDefined();

    const restTimer = require('../services/restTimer') as RestTimerMock;
    await store.getState().completeSet(firstSet!.id);
    expect(store.getState().restEndTimestampMs).not.toBeNull();
    expect(restTimer.scheduleRestNotification).toHaveBeenCalledTimes(1);

    restTimer.cancelRestNotifications.mockClear();
    restTimer.triggerSuccessHaptic.mockClear();

    jest.advanceTimersByTime(121_000);
    store.getState().tickRestTimer();

    const state = store.getState();
    expect(state.restEndTimestampMs).toBeNull();
    expect(state.restStartTimestamp).toBeNull();
    expect(state.remainingRestSeconds).toBe(0);
    expect(restTimer.triggerSuccessHaptic).toHaveBeenCalledTimes(1);
    expect(restTimer.cancelRestNotifications).toHaveBeenCalledTimes(1);
  });

  it('P0-4 回归：completeSet 落盘期间并发 finishWorkout，不写幽灵倒计时、不调度通知、不抛错', async () => {
    const store = await bootStoreAndStartBlank();
    const sessionExercise = await store
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.benchPress);
    const firstSet =
      store.getState().setsBySessionExercise[sessionExercise.id]?.[0];
    expect(firstSet).toBeDefined();

    const setRepo = require('../db/repositories/setRepo') as typeof import('../db/repositories/setRepo');
    const settingsRepo = require('../db/repositories/settingsRepo') as typeof import('../db/repositories/settingsRepo');
    const restTimer = require('../services/restTimer') as RestTimerMock;

    let releaseBatch!: (rows: Awaited<ReturnType<typeof setRepo.updateSetsBatch>>) => void;
    const originalUpdateSetsBatch = setRepo.updateSetsBatch;
    const batchSpy = jest
      .spyOn(setRepo, 'updateSetsBatch')
      .mockImplementationOnce(async (updates) => {
        const result = await originalUpdateSetsBatch(updates);
        await new Promise<void>((resolve) => {
          const prev = releaseBatch;
          void prev;
          releaseBatch = () => resolve();
        });
        return result;
      });

    restTimer.scheduleRestNotification.mockClear();

    const completePromise = store.getState().completeSet(firstSet!.id);
    // 让 completeSet 执行到 await updateSetsBatch 挂起
    await Promise.resolve();
    await Promise.resolve();

    // 趁 completeSet 尚未落盘返回时立刻结束训练
    await store.getState().finishWorkout();
    expect(store.getState().activeSession).toBeNull();
    expect(store.getState().restEndTimestampMs).toBeNull();

    // 放行落盘结果，completeSet 应检测会话已结束并立即收手
    releaseBatch([]);
    const completed = await completePromise;
    batchSpy.mockRestore();

    expect(completed).not.toBeNull();
    expect(store.getState().activeSession).toBeNull();
    expect(store.getState().restEndTimestampMs).toBeNull();
    expect(store.getState().remainingRestSeconds).toBe(0);
    expect(restTimer.scheduleRestNotification).not.toHaveBeenCalled();

    const persistedTimer = await settingsRepo.getRestTimerState(seeded);
    expect(persistedTimer.restEndTimestamp).toBeNull();
  });

  it('P0-4 回归：completeSet 落盘期间并发 discardWorkout，不写幽灵倒计时、不调度通知、不抛错', async () => {
    const store = await bootStoreAndStartBlank();
    const sessionExercise = await store
      .getState()
      .addExerciseToSession(SEED_EXERCISE_IDS.benchPress);
    const firstSet =
      store.getState().setsBySessionExercise[sessionExercise.id]?.[0];
    expect(firstSet).toBeDefined();

    const setRepo = require('../db/repositories/setRepo') as typeof import('../db/repositories/setRepo');
    const settingsRepo = require('../db/repositories/settingsRepo') as typeof import('../db/repositories/settingsRepo');
    const restTimer = require('../services/restTimer') as RestTimerMock;

    let releaseBatch!: () => void;
    const originalUpdateSetsBatch = setRepo.updateSetsBatch;
    const batchSpy = jest
      .spyOn(setRepo, 'updateSetsBatch')
      .mockImplementationOnce(async (updates) => {
        const result = await originalUpdateSetsBatch(updates);
        await new Promise<void>((resolve) => {
          releaseBatch = resolve;
        });
        return result;
      });

    restTimer.scheduleRestNotification.mockClear();

    const completePromise = store.getState().completeSet(firstSet!.id);
    await Promise.resolve();
    await Promise.resolve();

    await store.getState().discardWorkout();
    expect(store.getState().activeSession).toBeNull();

    releaseBatch();
    await expect(completePromise).resolves.not.toThrow();

    batchSpy.mockRestore();
    expect(store.getState().activeSession).toBeNull();
    expect(store.getState().restEndTimestampMs).toBeNull();
    expect(restTimer.scheduleRestNotification).not.toHaveBeenCalled();

    const persistedTimer = await settingsRepo.getRestTimerState(seeded);
    expect(persistedTimer.restEndTimestamp).toBeNull();
  });
});
