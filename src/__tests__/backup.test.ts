import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import {
  clearAllDataForRestoreTest,
  exportFullBackup,
  importFullBackup,
  parseAndValidateBackup,
  previewBackupImport,
} from '../db/repositories/backupRepo';
import {
  createSeededTestDb,
  SEED_EXERCISE_IDS,
  testUuid,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

describe('M3 JSON 全量备份与恢复（DoD #4 / #5 / #6）', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb();
  });

  afterEach(async () => {
    await db.closeAsync();
  });

  async function seedRichDataset(targetDb: SeededTestDb): Promise<void> {
    const now = '2026-12-15T10:00:00.000Z';
    const wtRow = await targetDb.getFirstAsync<{ id: string }>(
      `SELECT id FROM week_types WHERE code = 'strength'`
    );
    const wtId = wtRow?.id ?? 'wt-strength';
    if (!wtRow) {
      await targetDb.runAsync(
        `INSERT INTO week_types (id, code, name, default_rest_seconds, sort_order, created_at, updated_at)
         VALUES (?, 'strength', '力量周', 180, 1, ?, ?)`,
        [wtId, now, now]
      );
    }
    const planId = 'plan-push';
    const peId = 'pe-1';
    const petId = 'pet-1';
    const phaseId = 'phase-bulk';
    const sessId = 'sess-rich-1';
    const seId = 'se-rich-1';
    await targetDb.runAsync(
      `INSERT INTO plans (id, name, note, sort_order, is_archived, created_at, updated_at)
       VALUES (?, '推日', '胸肩三头', 0, 0, ?, ?)`,
      [planId, now, now]
    );
    await targetDb.runAsync(
      `INSERT INTO plan_exercises (id, plan_id, exercise_id, position, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
      [peId, planId, SEED_EXERCISE_IDS.benchPress, now, now]
    );
    await targetDb.runAsync(
      `INSERT INTO plan_exercise_targets (id, plan_exercise_id, week_type_id, target_sets, target_reps, created_at, updated_at)
       VALUES (?, ?, ?, 4, 6, ?, ?)`,
      [petId, peId, wtId, now, now]
    );
    await targetDb.runAsync(
      `INSERT INTO training_phases (id, name, kind, started_at, created_at, updated_at)
       VALUES (?, '冬季增肌', 'bodybuilding', '2026-11-01T00:00:00.000Z', ?, ?)`,
      [phaseId, now, now]
    );
    await targetDb.runAsync(
      `INSERT INTO workout_sessions (id, plan_id, week_type_id, phase_id, title, local_date, started_at, ended_at, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, '推日', '2026-12-15', ?, ?, 'done', ?, ?)`,
      [sessId, planId, wtId, phaseId, now, now, now, now]
    );
    await targetDb.runAsync(
      `INSERT INTO session_exercises (id, session_id, exercise_id, position, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
      [seId, sessId, SEED_EXERCISE_IDS.benchPress, now, now]
    );
    await targetDb.runAsync(
      `INSERT INTO workout_sets
         (id, session_id, session_exercise_id, exercise_id, set_index, set_type, target_reps, weight_kg, reps, is_completed, created_at, updated_at, deleted_at)
       VALUES
         ('set-w1', ?, ?, ?, 1, 'warmup', 10, 50, 10, 1, ?, ?, NULL),
         ('set-n1', ?, ?, ?, 2, 'normal', 6, 90, 6, 1, ?, ?, NULL),
         ('set-del', ?, ?, ?, 3, 'normal', 6, 95, 5, 1, ?, ?, ?)`,
      [
        sessId, seId, SEED_EXERCISE_IDS.benchPress, now, now,
        sessId, seId, SEED_EXERCISE_IDS.benchPress, now, now,
        sessId, seId, SEED_EXERCISE_IDS.benchPress, now, now, now,
      ]
    );
    await targetDb.runAsync(
      `INSERT OR REPLACE INTO app_settings (key, value) VALUES
         ('cycle_mode_enabled', '1'),
         ('auth_token', 'secret-must-not-export'),
         ('invite_code', 'invite-must-not-export')`
    );
  }

  test('导出含 schema_version 与 exported_at，且绝不导出敏感设置键', async () => {
    await seedRichDataset(db);
    const exported = await exportFullBackup(db);

    expect(exported.kind).toBe('full_backup');
    expect(exported.schema_version).toBe(CURRENT_SCHEMA_VERSION);
    expect(typeof exported.exported_at).toBe('string');
    expect(Number.isNaN(Date.parse(exported.exported_at))).toBe(false);

    const settingKeys = exported.tables.app_settings.map((r) => r.key);
    expect(settingKeys).toContain('cycle_mode_enabled');
    expect(settingKeys).not.toContain('auth_token');
    expect(settingKeys).not.toContain('invite_code');
    expect(JSON.stringify(exported)).not.toContain('secret-must-not-export');
    expect(JSON.stringify(exported)).not.toContain('invite-must-not-export');
  });

  test('导出 → 清库 → 导入 → 再导出，记录数与字段值完全一致（DoD #5）', async () => {
    await seedRichDataset(db);
    const firstExport = await exportFullBackup(db);
    const serialized = JSON.stringify(firstExport);

    await clearAllDataForRestoreTest(db);
    const emptyExport = await exportFullBackup(db);
    expect(emptyExport.tables.workout_sets).toHaveLength(0);
    expect(emptyExport.tables.exercises).toHaveLength(0);

    const parsed = parseAndValidateBackup(serialized);
    const preview = await previewBackupImport(db, parsed);
    expect(preview.totalInsert).toBeGreaterThan(0);

    const importRes = await importFullBackup(db, parsed);
    expect(importRes.inserted).toBe(preview.totalInsert);

    const secondExport = await exportFullBackup(db);
    expect(secondExport.schema_version).toBe(firstExport.schema_version);
    expect(secondExport.tables).toEqual(firstExport.tables);
  });

  test('LWW 合并且已软删除记录绝不复活', async () => {
    await seedRichDataset(db);
    const backup = await exportFullBackup(db);

    // 本地把 set-n1 软删除且更新时间为 T+1
    await db.runAsync(
      `UPDATE workout_sets SET deleted_at = '2026-12-16T08:00:00.000Z', updated_at = '2026-12-16T08:00:00.000Z' WHERE id = 'set-n1'`
    );

    // 构造一个时间戳更新更晚但未删除的导入行（尝试复活本地已删记录）
    const mutated = JSON.parse(JSON.stringify(backup)) as typeof backup;
    const setN1 = mutated.tables.workout_sets.find((r) => r.id === 'set-n1');
    expect(setN1).toBeDefined();
    if (setN1) {
      setN1.weight_kg = 120;
      setN1.deleted_at = null;
      setN1.updated_at = '2026-12-17T08:00:00.000Z';
    }
    // 同时把 plans.note 正常用更新时间戳覆盖
    const planRow = mutated.tables.plans.find((r) => r.id === 'plan-push');
    if (planRow) {
      planRow.note = '更新后的备注';
      planRow.updated_at = '2026-12-16T09:00:00.000Z';
    }

    await importFullBackup(db, mutated);

    const afterSet = await db.getFirstAsync<{ deleted_at: string | null; weight_kg: number }>(
      `SELECT deleted_at, weight_kg FROM workout_sets WHERE id = 'set-n1'`
    );
    expect(afterSet?.deleted_at).not.toBeNull();
    expect(afterSet?.weight_kg).toBe(90);

    const afterPlan = await db.getFirstAsync<{ note: string | null }>(
      `SELECT note FROM plans WHERE id = 'plan-push'`
    );
    expect(afterPlan?.note).toBe('更新后的备注');
  });

  test('非法 / 半截 JSON 与事务中途约束失败均整体回滚，本地数据零变化（DoD #6）', async () => {
    await seedRichDataset(db);
    const beforeSnapshot = (await exportFullBackup(db)).tables;

    // 用例 1：半截损坏 JSON
    await expect(importFullBackup(db, '{"kind":"full_backup","schema_version":')).rejects.toThrow();
    expect((await exportFullBackup(db)).tables).toEqual(beforeSnapshot);

    // 用例 2：不支持的 schema_version
    const badVersion = await exportFullBackup(db);
    badVersion.schema_version = CURRENT_SCHEMA_VERSION + 99;
    await expect(importFullBackup(db, badVersion)).rejects.toThrow();
    expect((await exportFullBackup(db)).tables).toEqual(beforeSnapshot);

    // 用例 3：事务中途外键违约（先插入新计划，再在 workout_sets 引用不存在的 session_id 触发 FK 失败）
    const fkBroken = await exportFullBackup(db);
    const now = '2026-12-16T10:00:00.000Z';
    fkBroken.tables.plans.push({
      id: 'plan-should-rollback',
      name: '应被回滚的计划',
      note: null,
      sort_order: 99,
      is_archived: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      server_seq: 0,
    });
    fkBroken.tables.workout_sets.push({
      id: 'set-fk-broken',
      session_id: 'non-existent-session-id',
      session_exercise_id: null,
      exercise_id: SEED_EXERCISE_IDS.benchPress,
      set_index: 1,
      set_type: 'normal',
      target_reps: 8,
      weight_kg: 80,
      reps: 8,
      reps_left: null,
      reps_right: null,
      duration_seconds: null,
      assist_weight_kg: null,
      is_completed: 1,
      completed_at: now,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      server_seq: 0,
    });

    await expect(importFullBackup(db, fkBroken)).rejects.toThrow();
    expect((await exportFullBackup(db)).tables).toEqual(beforeSnapshot);
  });

  test('10,000 组备份导入性能基准 ≤ 5s（DoD #4）', async () => {
    const base = await exportFullBackup(db);
    const now = '2026-12-15T10:00:00.000Z';

    const sessId = testUuid();
    base.tables.workout_sessions.push({
      id: sessId,
      plan_id: null,
      week_type_id: null,
      phase_id: null,
      title: '1万组压测',
      local_date: '2026-12-15',
      started_at: now,
      ended_at: now,
      status: 'done',
      created_at: now,
      updated_at: now,
      deleted_at: null,
      server_seq: 0,
    });

    for (let i = 0; i < 10000; i += 1) {
      base.tables.workout_sets.push({
        id: `bulk-set-${i}`,
        session_id: sessId,
        session_exercise_id: null,
        exercise_id: SEED_EXERCISE_IDS.benchPress,
        set_index: i + 1,
        set_type: 'normal',
        target_reps: 8,
        weight_kg: 80,
        reps: 8,
        reps_left: null,
        reps_right: null,
        duration_seconds: null,
        assist_weight_kg: null,
        is_completed: 1,
        completed_at: now,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        server_seq: 0,
      });
    }

    await clearAllDataForRestoreTest(db);

    const t0 = Date.now();
    const res = await importFullBackup(db, base);
    const elapsedMs = Date.now() - t0;

    expect(res.inserted).toBeGreaterThanOrEqual(10000);
    // 串行基线（npm run test:perf / SNAPSET_STRICT_PERF=1）保持 5s 严限，多核并发下放宽至 15s 防误报
    const maxAllowedMs = process.env.SNAPSET_STRICT_PERF === '1' ? 5000 : 15000;
    expect(elapsedMs).toBeLessThanOrEqual(maxAllowedMs);

    const countRow = await db.getFirstAsync<{ c: number }>('SELECT COUNT(*) AS c FROM workout_sets');
    expect(countRow?.c).toBe(10000);
  });
});
