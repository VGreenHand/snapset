import {
  exportFullBackup,
  importFullBackup,
  parseAndValidateBackup,
  previewBackupImport,
} from '../db/repositories/backupRepo';
import { queryOtherWeekTypeHint } from '../db/repositories/inheritanceRepo';
import {
  addPlanExercise,
  createPlan,
  getPlanWithDetails,
  removePlanExercise,
  upsertPlanExerciseTarget,
} from '../db/repositories/planRepo';
import {
  createSession,
  discardSession,
  softDeleteSession,
  startSessionFromPlan,
  switchSessionWeekType,
  syncActiveSessionFromPlan,
} from '../db/repositories/sessionRepo';
import { setActiveAdhocExerciseIds } from '../db/repositories/settingsRepo';
import { WEEK_TYPE_IDS } from '../db/schema';
import {
  APP_SETTINGS_EXPORT_WHITELIST,
  LEGACY_IGNORED_APP_SETTING_KEYS,
} from '../domain/backup';
import { computeFollowForwardUpdates } from '../domain/workout';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  testUuid,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

describe('Batch 1：并发事务串行化与日志隔离', () => {
  let strictDb: SeededTestDb;

  beforeEach(async () => {
    jest.resetModules();
    strictDb = await createSeededTestDb({ strictNoNestedTransactions: true });
    jest.doMock('expo-sqlite', () => ({
      openDatabaseAsync: jest.fn(async () => strictDb),
    }));
  });

  afterEach(async () => {
    const { closeDatabase } =
      require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.dontMock('expo-sqlite');
    strictDb.close();
  });

  it('strictNoNestedTransactions 下并发 10 个事务 + logDiagnostic 零冲突且全部落盘', async () => {
    const { withTransactionAsync } =
      require('../db/database') as typeof import('../db/database');
    const { logDiagnostic, countDiagnosticLogs } =
      require('../services/logger') as typeof import('../services/logger');

    const tasks: Promise<unknown>[] = [];
    for (let i = 0; i < 10; i += 1) {
      tasks.push(
        withTransactionAsync(async (db) => {
          // 刻意制造异步让出点，若无串行队列则必然重叠并触发 SQLITE_ERROR
          await Promise.resolve();
          await db.runAsync(
            'INSERT INTO app_settings (key, value) VALUES (?, ?)',
            [`tx_item_${i}`, String(i)]
          );
        })
      );
      tasks.push(logDiagnostic('concurrent_probe', { index: i }));
    }

    await expect(Promise.all(tasks)).resolves.toBeDefined();

    const settings = await strictDb.getAllAsync<{ key: string }>(
      "SELECT key FROM app_settings WHERE key LIKE 'tx_item_%'"
    );
    expect(settings).toHaveLength(10);
    expect(await countDiagnosticLogs(strictDb)).toBe(10);
  });

  it('P0-3 回归：strictNoNestedTransactions 下 8 处写库路径与 logDiagnostic 混合并发零冲突且全部落盘', async () => {
    const { importPlanTemplate } =
      require('../db/repositories/templateShareRepo') as typeof import('../db/repositories/templateShareRepo');
    const { createExercise: createExerciseProd, updateExercise: updateExerciseProd } =
      require('../db/repositories/exerciseRepo') as typeof import('../db/repositories/exerciseRepo');
    const { createPlan: createPlanProd, updatePlan: updatePlanProd } =
      require('../db/repositories/planRepo') as typeof import('../db/repositories/planRepo');
    const { setActiveTrainingPhaseKind } =
      require('../db/repositories/cycleRepo') as typeof import('../db/repositories/cycleRepo');
    const { createSession: createSessionProd } =
      require('../db/repositories/sessionRepo') as typeof import('../db/repositories/sessionRepo');
    const { saveCustomCyclePreset, getCustomCyclePresets } =
      require('../db/repositories/settingsRepo') as typeof import('../db/repositories/settingsRepo');
    const { clearDiagnosticLogs, logDiagnostic } =
      require('../services/logger') as typeof import('../services/logger');

    const basePlan = await createPlanProd({ name: '并发待改名计划' });
    const baseEx = await createExerciseProd({
      name: '并发待改名动作',
      muscleGroup: '胸',
      trackingType: 'weight_reps',
    });

    const template = {
      kind: 'template' as const,
      schema_version: 1 as const,
      exported_at: '2026-12-29T00:00:00.000Z',
      plan: {
        name: '并发导入计划',
        note: null,
        week_types: [
          {
            code: 'plain',
            name: '不分周',
            default_rest_seconds: 120,
            cycle_position: null,
            sort_order: 0,
          },
        ],
        exercises: [
          {
            name: '杠铃卧推',
            muscle_group: '胸' as const,
            tracking_type: 'weight_reps' as const,
            is_unilateral: false,
            default_rest_seconds: 120,
            targets: [
              {
                week_type_name: '不分周',
                target_sets: 3,
                target_reps: 8,
                rest_seconds: 120,
              },
            ],
          },
        ],
      },
    };

    await expect(
      Promise.all([
        importPlanTemplate(undefined, template),
        createExerciseProd({
          name: '并发新建动作',
          muscleGroup: '背',
          trackingType: 'weight_reps',
        }),
        updateExerciseProd(baseEx.id, { name: '并发已改名动作' }),
        updatePlanProd(basePlan.id, { name: '并发已改名计划' }),
        setActiveTrainingPhaseKind('bodybuilding'),
        createSessionProd({ title: '并发空开练' }),
        saveCustomCyclePreset('并发循环', [WEEK_TYPE_IDS.strength, WEEK_TYPE_IDS.endurance]),
        saveCustomCyclePreset('并发循环2', [WEEK_TYPE_IDS.deload]),
        clearDiagnosticLogs(),
        logDiagnostic('concurrent_p03_1', { ok: true }),
        logDiagnostic('concurrent_p03_2', { ok: true }),
      ])
    ).resolves.toBeDefined();

    const presets = await getCustomCyclePresets(strictDb);
    expect(presets).toHaveLength(2);
    const updatedPlan = await strictDb.getFirstAsync<{ name: string }>(
      'SELECT name FROM plans WHERE id = ?',
      [basePlan.id]
    );
    expect(updatedPlan?.name).toBe('并发已改名计划');
  });
});

describe('Batch 1：restTimer 队列串行化与 200ms 合并防抖', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 22, 10, 0, 0));
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.dontMock('expo-notifications');
    jest.dontMock('expo-haptics');
    jest.dontMock('../services/logger');
  });

  function loadRestTimerWithMock() {
    const events: string[] = [];
    const scheduledCalls: unknown[] = [];
    let releaseFirstGetAll: (() => void) | null = null;
    const mockNotifications = {
      AndroidImportance: { MAX: 5 },
      AndroidNotificationVisibility: { PUBLIC: 1 },
      IosAuthorizationStatus: { PROVISIONAL: 3 },
      SchedulableTriggerInputTypes: { DATE: 'date' },
      setNotificationHandler: jest.fn(),
      addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
      getPermissionsAsync: jest.fn(async () => ({
        granted: true,
        status: 'granted',
        canAskAgain: true,
      })),
      requestPermissionsAsync: jest.fn(async () => ({
        granted: true,
        status: 'granted',
        canAskAgain: true,
      })),
      setNotificationChannelAsync: jest.fn(async () => null),
      getAllScheduledNotificationsAsync: jest.fn(async () => {
        events.push('getAll:start');
        if (releaseFirstGetAll == null) {
          await new Promise<void>((resolve) => {
            releaseFirstGetAll = resolve;
          });
        }
        events.push('getAll:end');
        return [];
      }),
      cancelScheduledNotificationAsync: jest.fn(async (id: string) => {
        events.push(`cancel:${id}`);
      }),
      scheduleNotificationAsync: jest.fn(async (req: unknown) => {
        events.push('schedule');
        scheduledCalls.push(req);
        return `notif-${scheduledCalls.length}`;
      }),
      getPresentedNotificationsAsync: jest.fn(async () => []),
      dismissNotificationAsync: jest.fn(async () => undefined),
    };
    jest.doMock('expo-notifications', () => mockNotifications);
    jest.doMock('expo-haptics', () => ({
      ImpactFeedbackStyle: { Light: 'light' },
      NotificationFeedbackType: { Success: 'success' },
      impactAsync: jest.fn(async () => undefined),
      notificationAsync: jest.fn(async () => undefined),
    }));
    jest.doMock('../services/logger', () => ({
      logDiagnostic: jest.fn(async () => undefined),
      logColdStart: jest.fn(async () => undefined),
      getColdStartElapsedMs: jest.fn(() => 0),
    }));
    const restTimer =
      require('../services/restTimer') as typeof import('../services/restTimer');
    return {
      restTimer,
      mockNotifications,
      events,
      scheduledCalls,
      releaseFirst: () => releaseFirstGetAll?.(),
    };
  }

  it('cancelRestNotifications 与 scheduleRestNotification 严格串行，不互相打乱', async () => {
    const { restTimer, events, releaseFirst } = loadRestTimerWithMock();
    const now = Date.now();

    const pCancel = restTimer.cancelRestNotifications();
    const pSchedule = restTimer.scheduleRestNotification(now + 120_000);

    // 取消尚未结束前，新调度不得抢先执行
    await Promise.resolve();
    expect(events).toEqual(['getAll:start']);

    releaseFirst();
    await Promise.all([pCancel, pSchedule]);

    // 先完整结束第一次 cancel，再开始 schedule 的内部 cancel -> schedule
    expect(events).toEqual([
      'getAll:start',
      'getAll:end',
      'getAll:start',
      'getAll:end',
      'schedule',
    ]);
  });

  it('连续 5 次 debounceMs:200 仅触发 1 次闹钟调度（取最后目标时间），中途 cancel 会撤销待发防抖', async () => {
    const { restTimer, mockNotifications, scheduledCalls } = loadRestTimerWithMock();
    mockNotifications.getAllScheduledNotificationsAsync.mockImplementation(
      async () => []
    );
    const now = Date.now();

    const p1 = restTimer.scheduleRestNotification(now + 120_000, { debounceMs: 200 });
    const p2 = restTimer.scheduleRestNotification(now + 150_000, { debounceMs: 200 });
    const p3 = restTimer.scheduleRestNotification(now + 180_000, { debounceMs: 200 });
    const p4 = restTimer.scheduleRestNotification(now + 210_000, { debounceMs: 200 });
    const p5 = restTimer.scheduleRestNotification(now + 240_000, { debounceMs: 200 });

    jest.advanceTimersByTime(199);
    await Promise.resolve();
    expect(scheduledCalls).toHaveLength(0);

    jest.advanceTimersByTime(1);
    await Promise.all([p1, p2, p3, p4, p5]);

    expect(scheduledCalls).toHaveLength(1);
    const req = scheduledCalls[0] as { trigger: { date: number } };
    expect(req.trigger.date).toBe(now + 240_000);

    // 中途 cancelRestNotifications 取消待触发防抖
    const pendingDebounced = restTimer.scheduleRestNotification(now + 300_000, {
      debounceMs: 200,
    });
    await restTimer.cancelRestNotifications();
    jest.advanceTimersByTime(250);
    await pendingDebounced;
    expect(scheduledCalls).toHaveLength(1);
  });
});

describe('Batch 1：workoutStore 防重、原子化、临时动作标记与无闪烁重载', () => {
  let seeded: SeededTestDb;

  beforeEach(async () => {
    jest.resetModules();
    seeded = await createSeededTestDb({ strictNoNestedTransactions: true });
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
  });

  afterEach(async () => {
    const { closeDatabase } =
      require('../db/database') as typeof import('../db/database');
    await closeDatabase();
    jest.dontMock('expo-sqlite');
    jest.dontMock('../services/restTimer');
    seeded.close();
  });

  it('并发连点 startSoloWorkout 只建一份进行中会话；completeSet 并发防重且 finishWorkout 清空继承上下文', async () => {
    const { useWorkoutStore } =
      require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();

    const [s1, s2] = await Promise.all([
      useWorkoutStore.getState().startSoloWorkout(SEED_EXERCISE_IDS.benchPress, '杠铃卧推'),
      useWorkoutStore.getState().startSoloWorkout(SEED_EXERCISE_IDS.barbellSquat, '杠铃深蹲'),
    ]);
    expect(s1.id).toBe(s2.id);

    const activeRows = await seeded.getAllAsync<{ id: string }>(
      "SELECT id FROM workout_sessions WHERE status = 'active' AND deleted_at IS NULL"
    );
    expect(activeRows).toHaveLength(1);

    const se = useWorkoutStore.getState().sessionExercises[0];
    const firstSet = useWorkoutStore.getState().setsBySessionExercise[se.id][0];
    await useWorkoutStore.getState().updateSetFields(firstSet.id, { weightKg: 80, reps: 5 });

    const [c1, c2] = await Promise.all([
      useWorkoutStore.getState().completeSet(firstSet.id),
      useWorkoutStore.getState().completeSet(firstSet.id),
    ]);
    expect(c1?.isCompleted).toBe(true);
    expect(c2).toBeNull();

    // 调整时长时传 debounceMs: 200
    const restTimer = require('../services/restTimer') as {
      scheduleRestNotification: jest.Mock;
    };
    restTimer.scheduleRestNotification.mockClear();
    await useWorkoutStore.getState().adjustRest(30);
    expect(restTimer.scheduleRestNotification).toHaveBeenCalledWith(
      expect.any(Number),
      {
        debounceMs: 200,
        sessionId: expect.any(String),
        sessionExerciseId: expect.any(String),
      }
    );

    await useWorkoutStore.getState().finishWorkout();
    expect(useWorkoutStore.getState().inheritanceBySessionExercise).toEqual({});
    expect(useWorkoutStore.getState().activeSession).toBeNull();
  });

  it('reloadFromDatabase 刷新最新数据而不重置 initialized 或写假冷启动日志', async () => {
    const { useWorkoutStore } =
      require('../store/workoutStore') as typeof import('../store/workoutStore');
    await useWorkoutStore.getState().bootstrap();

    const coldStartBefore = await seeded.getFirstAsync<{ c: number }>(
      "SELECT COUNT(*) AS c FROM diagnostic_logs WHERE event = 'app_cold_start'"
    );

    const now = '2026-12-22T10:00:00.000Z';
    const newPlanId = testUuid();
    await seeded.runAsync(
      `INSERT INTO plans (id, name, note, is_archived, sort_order, created_at, updated_at)
       VALUES (?, '重载校验计划', NULL, 0, 9, ?, ?)`,
      [newPlanId, now, now]
    );

    await useWorkoutStore.getState().reloadFromDatabase();
    expect(useWorkoutStore.getState().initialized).toBe(true);
    expect(useWorkoutStore.getState().plans.some((p) => p.id === newPlanId)).toBe(true);

    const coldStartAfter = await seeded.getFirstAsync<{ c: number }>(
      "SELECT COUNT(*) AS c FROM diagnostic_logs WHERE event = 'app_cold_start'"
    );
    expect(coldStartAfter?.c).toBe(coldStartBefore?.c);
  });
});

describe('Batch 1：备份运行态剥离、向下兼容与跨设备唯一键冲突合并', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(async () => {
    await db.closeAsync();
  });

  it('导出剥离运行态键，且含旧运行态键的历史备份可平滑导入并被忽略', async () => {
    for (const runtimeKey of [
      'active_session_id',
      'rest_end_timestamp',
      'rest_start_timestamp',
      'rest_session_id',
    ]) {
      expect(APP_SETTINGS_EXPORT_WHITELIST).not.toContain(runtimeKey);
      expect(LEGACY_IGNORED_APP_SETTING_KEYS).toContain(runtimeKey);
    }

    await db.runAsync(
      `INSERT OR REPLACE INTO app_settings (key, value) VALUES
         ('active_session_id', 'running-session-id'),
         ('rest_end_timestamp', '9999999999999'),
         ('rest_start_timestamp', '9999999990000'),
         ('rest_session_id', 'running-session-id'),
         ('cycle_mode_enabled', '1')`
    );

    const exported = await exportFullBackup(db);
    const exportedKeys = exported.tables.app_settings.map((r) => r.key);
    expect(exportedKeys).toContain('cycle_mode_enabled');
    expect(exportedKeys).not.toContain('active_session_id');
    expect(exportedKeys).not.toContain('rest_end_timestamp');
    expect(exportedKeys).not.toContain('rest_start_timestamp');
    expect(exportedKeys).not.toContain('rest_session_id');

    // 构造一份旧版备份（含已过期运行态键）
    const legacy = JSON.parse(JSON.stringify(exported)) as typeof exported;
    legacy.tables.app_settings.push(
      { key: 'active_session_id', value: 'stale-active-id' },
      { key: 'rest_end_timestamp', value: '1899999999999' },
      { key: 'rest_session_exercise_id', value: 'stale-se-id' },
      { key: 'active_adhoc_exercise_ids', value: '["stale-adhoc"]' }
    );
    const parsed = parseAndValidateBackup(JSON.stringify(legacy));
    const parsedKeys = parsed.tables.app_settings.map((r) => r.key);
    expect(parsedKeys).toEqual(['cycle_mode_enabled']);
  });

  it('跨设备同 code 的 week_types 与同活跃唯一对的 plan_exercise_targets 按 LWW 无错合并', async () => {
    const tOld = '2026-12-20T10:00:00.000Z';
    const tNew = '2026-12-22T10:00:00.000Z';

    const plan = await createPlan({ name: '推日' }, db);
    const added = await addPlanExercise(
      { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.benchPress },
      db
    );
    // 确保本地有一个旧的 strength 目标
    const localTarget = await upsertPlanExerciseTarget(
      {
        planExerciseId: added.planExercise.id,
        weekTypeId: WEEK_TYPE_IDS.strength,
        targetSets: 4,
        targetReps: 5,
        restSeconds: 180,
      },
      db
    );
    await db.runAsync(
      'UPDATE plan_exercise_targets SET updated_at = ? WHERE id = ?',
      [tOld, localTarget.id]
    );

    const payload = await exportFullBackup(db);
    // 模拟另一台设备：
    // 1) 自定义周类型同 code = 'hypertrophy'，但不同 UUID 且更新时间更新
    const localCustomWtId = testUuid();
    const remoteCustomWtId = testUuid();
    await db.runAsync(
      `INSERT INTO week_types (id, code, name, is_builtin, default_rest_seconds, sort_order, created_at, updated_at)
       VALUES (?, 'hypertrophy', '肌肥大周-本地', 0, 120, 10, ?, ?)`,
      [localCustomWtId, tOld, tOld]
    );
    payload.tables.week_types.push({
      id: remoteCustomWtId,
      code: 'hypertrophy',
      name: '肌肥大周-远端更新',
      is_builtin: 0,
      default_rest_seconds: 150,
      cycle_position: null,
      sort_order: 10,
      created_at: tOld,
      updated_at: tNew,
      deleted_at: null,
      server_seq: 0,
    });
    // 2) 同 (plan_exercise_id, strength) 但不同 UUID 且更新时间更新的 target
    const remoteNewerTargetId = testUuid();
    payload.tables.plan_exercise_targets = payload.tables.plan_exercise_targets.filter(
      (r) => r.id !== localTarget.id
    );
    payload.tables.plan_exercise_targets.push({
      id: remoteNewerTargetId,
      plan_exercise_id: added.planExercise.id,
      week_type_id: WEEK_TYPE_IDS.strength,
      target_sets: 6,
      target_reps: 4,
      rest_seconds: 210,
      created_at: tOld,
      updated_at: tNew,
      deleted_at: null,
      server_seq: 0,
    });
    // 3) 引用远端 custom week_type id 的 target（验证 weekTypeIdRemap 生效、外键完整）
    const remoteCustomTargetId = testUuid();
    payload.tables.plan_exercise_targets.push({
      id: remoteCustomTargetId,
      plan_exercise_id: added.planExercise.id,
      week_type_id: remoteCustomWtId,
      target_sets: 3,
      target_reps: 12,
      rest_seconds: 90,
      created_at: tNew,
      updated_at: tNew,
      deleted_at: null,
      server_seq: 0,
    });
    // 4) app_settings 引用远端 custom week_type id
    const idx = payload.tables.app_settings.findIndex(
      (r) => r.key === 'current_week_type_id'
    );
    if (idx >= 0) {
      payload.tables.app_settings[idx] = {
        key: 'current_week_type_id',
        value: remoteCustomWtId,
      };
    } else {
      payload.tables.app_settings.push({
        key: 'current_week_type_id',
        value: remoteCustomWtId,
      });
    }

    const preview = await previewBackupImport(db, payload);
    const result = await importFullBackup(db, payload);
    expect(result.inserted).toBe(preview.totalInsert);
    expect(result.updated).toBe(preview.totalUpdate);
    expect(result.skipped).toBe(preview.totalSkip);

    const wtRow = await db.getFirstAsync<{ id: string; name: string; default_rest_seconds: number }>(
      "SELECT id, name, default_rest_seconds FROM week_types WHERE code = 'hypertrophy'"
    );
    expect(wtRow?.id).toBe(localCustomWtId);
    expect(wtRow?.name).toBe('肌肥大周-远端更新');
    expect(wtRow?.default_rest_seconds).toBe(150);

    const oldTargetRow = await db.getFirstAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM plan_exercise_targets WHERE id = ?',
      [localTarget.id]
    );
    expect(oldTargetRow?.deleted_at).not.toBeNull();

    const activeStrengthTarget = await db.getFirstAsync<{ id: string; target_sets: number }>(
      `SELECT id, target_sets FROM plan_exercise_targets
       WHERE plan_exercise_id = ? AND week_type_id = ? AND deleted_at IS NULL`,
      [added.planExercise.id, WEEK_TYPE_IDS.strength]
    );
    expect(activeStrengthTarget?.id).toBe(remoteNewerTargetId);
    expect(activeStrengthTarget?.target_sets).toBe(6);

    const remappedTarget = await db.getFirstAsync<{ week_type_id: string }>(
      'SELECT week_type_id FROM plan_exercise_targets WHERE id = ?',
      [remoteCustomTargetId]
    );
    expect(remappedTarget?.week_type_id).toBe(localCustomWtId);

    const settingRow = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM app_settings WHERE key = 'current_week_type_id'"
    );
    expect(settingRow?.value).toBe(localCustomWtId);
  });
});

describe('Batch 1：训练快照语义保护、重复动作隔离与孤儿清理', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(async () => {
    await db.closeAsync();
  });

  it('switchSessionWeekType 与 syncActiveSessionFromPlan 保留临时加练动作，且不改写原训练计划', async () => {
    const plan = await createPlan({ name: '胸日' }, db);
    const planBench = await addPlanExercise(
      { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.benchPress },
      db
    );
    const planRow = await addPlanExercise(
      { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.barbellRow },
      db
    );

    const started = await startSessionFromPlan(
      { planId: plan.id, weekTypeId: WEEK_TYPE_IDS.strength },
      db
    );

    // 模拟训练中临时手加计划外动作「杠铃弯举」（0 组完成）
    const now = '2026-12-22T10:05:00.000Z';
    const adhocSeId = testUuid();
    const adhocSetId = testUuid();
    await db.runAsync(
      `INSERT INTO session_exercises (id, session_id, exercise_id, position, target_sets, target_reps, rest_seconds, created_at, updated_at)
       VALUES (?, ?, ?, 99, 3, 12, 90, ?, ?)`,
      [adhocSeId, started.session.id, SEED_EXERCISE_IDS.barbellCurl, now, now]
    );
    await db.runAsync(
      `INSERT INTO workout_sets (id, session_id, session_exercise_id, exercise_id, set_index, set_type, target_reps, weight_kg, reps, is_completed, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, 'normal', 12, 20, 12, 0, ?, ?)`,
      [adhocSetId, started.session.id, adhocSeId, SEED_EXERCISE_IDS.barbellCurl, now, now]
    );
    await setActiveAdhocExerciseIds([adhocSeId], db);

    // 1) 切换训练周类型：临时动作及其未完成组完整保留
    await switchSessionWeekType(started.session.id, WEEK_TYPE_IDS.endurance, db);
    const afterSwitchSe = await db.getFirstAsync<{ deleted_at: string | null; target_sets: number }>(
      'SELECT deleted_at, target_sets FROM session_exercises WHERE id = ?',
      [adhocSeId]
    );
    const afterSwitchSet = await db.getFirstAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM workout_sets WHERE id = ?',
      [adhocSetId]
    );
    expect(afterSwitchSe?.deleted_at).toBeNull();
    expect(afterSwitchSe?.target_sets).toBe(3);
    expect(afterSwitchSet?.deleted_at).toBeNull();

    // 2) 从计划中删除「杠铃划船」后执行同步计划：计划已删动作（0组）被软删，但临时手加动作完整保留
    await removePlanExercise(planRow.planExercise.id, db);
    await syncActiveSessionFromPlan(started.session.id, db);

    const afterSyncAdhoc = await db.getFirstAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM session_exercises WHERE id = ?',
      [adhocSeId]
    );
    const afterSyncRemoved = await db.getFirstAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM session_exercises WHERE session_id = ? AND exercise_id = ?',
      [started.session.id, SEED_EXERCISE_IDS.barbellRow]
    );
    expect(afterSyncAdhoc?.deleted_at).toBeNull();
    expect(afterSyncRemoved?.deleted_at).not.toBeNull();

    // 原训练计划中不含临时手加的「杠铃弯举」
    const planDetail = await getPlanWithDetails(plan.id, db);
    expect(planDetail?.items.map((item) => item.exercise.id)).toEqual([
      planBench.exercise.id,
    ]);
  });

  it('computeFollowForwardUpdates 按 sessionExerciseId 隔离同会话重复动作', () => {
    const updates = computeFollowForwardUpdates({
      completedSet: {
        id: 'a-1',
        sessionExerciseId: 'se-a',
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        setIndex: 1,
        setType: 'normal',
        isCompleted: true,
        deletedAt: null,
        weightKg: 80,
        assistWeightKg: null,
        reps: 8,
      },
      trackingType: 'weight_reps',
      sets: [
        {
          id: 'a-2',
          sessionExerciseId: 'se-a',
          exerciseId: SEED_EXERCISE_IDS.benchPress,
          setIndex: 2,
          setType: 'normal',
          isCompleted: false,
          deletedAt: null,
          weightKg: 60,
          assistWeightKg: null,
          reps: 8,
        },
        {
          id: 'b-1',
          sessionExerciseId: 'se-b',
          exerciseId: SEED_EXERCISE_IDS.benchPress,
          setIndex: 2,
          setType: 'normal',
          isCompleted: false,
          deletedAt: null,
          weightKg: 40,
          assistWeightKg: null,
          reps: 12,
        },
      ],
    });
    expect(updates).toEqual([
      { setId: 'a-2', patch: { weightKg: 80 } },
    ]);
  });

  it('discardSession 与 softDeleteSession 级联软删 session_exercises', async () => {
    const plan = await createPlan({ name: '拉日' }, db);
    await addPlanExercise({ planId: plan.id, exerciseId: SEED_EXERCISE_IDS.pullUp }, db);

    const sDiscard = await startSessionFromPlan(
      { planId: plan.id, weekTypeId: WEEK_TYPE_IDS.plain },
      db
    );
    await discardSession(sDiscard.session.id, db);
    const discardRemaining = await db.getFirstAsync<{ c: number }>(
      'SELECT COUNT(*) AS c FROM session_exercises WHERE session_id = ? AND deleted_at IS NULL',
      [sDiscard.session.id]
    );
    expect(discardRemaining?.c).toBe(0);

    const sDelete = await startSessionFromPlan(
      { planId: plan.id, weekTypeId: WEEK_TYPE_IDS.plain },
      db
    );
    await softDeleteSession(sDelete.session.id, db);
    const deleteRemaining = await db.getFirstAsync<{ c: number }>(
      'SELECT COUNT(*) AS c FROM session_exercises WHERE session_id = ? AND deleted_at IS NULL',
      [sDelete.session.id]
    );
    expect(deleteRemaining?.c).toBe(0);
  });

  it('queryOtherWeekTypeHint 支持显式传入 exerciseId 返回灰字参考', async () => {
    const session = await createSession(
      { weekTypeId: WEEK_TYPE_IDS.strength, localDate: '2026-12-20' },
      db
    );
    const now = '2026-12-20T10:00:00.000Z';
    await db.runAsync(
      "UPDATE workout_sessions SET status = 'done', ended_at = ? WHERE id = ?",
      [now, session.id]
    );
    await db.runAsync(
      `INSERT INTO workout_sets (id, session_id, exercise_id, set_index, set_type, weight_kg, reps, is_completed, completed_at, created_at, updated_at)
       VALUES (?, ?, ?, 1, 'normal', 90, 5, 1, ?, ?, ?)`,
      [testUuid(), session.id, SEED_EXERCISE_IDS.benchPress, now, now, now]
    );

    const hint = await queryOtherWeekTypeHint(
      {
        exerciseId: SEED_EXERCISE_IDS.benchPress,
        exercise: { trackingType: 'weight_reps', isUnilateral: false },
        weekTypeId: WEEK_TYPE_IDS.endurance,
      },
      db
    );
    expect(hint).toBe('其他周类型最近：力量周 5次 @ 90kg');
  });

  it('addPlanExercise 为已存在的自定义训练周类型一并写入默认正交目标', async () => {
    const now = '2026-12-22T10:00:00.000Z';
    const customWtId = testUuid();
    await db.runAsync(
      `INSERT INTO week_types (id, code, name, is_builtin, default_rest_seconds, sort_order, created_at, updated_at)
       VALUES (?, 'custom_peak', '巅峰周', 0, 180, 99, ?, ?)`,
      [customWtId, now, now]
    );
    const plan = await createPlan({ name: '腿日' }, db);
    const added = await addPlanExercise(
      { planId: plan.id, exerciseId: SEED_EXERCISE_IDS.barbellSquat },
      db
    );
    expect(added.targetsByWeekType[customWtId]).toBeDefined();
    expect(added.targetsByWeekType[customWtId].targetSets).toBe(3);
    expect(added.targetsByWeekType[customWtId].targetReps).toBe(10);
  });
});
