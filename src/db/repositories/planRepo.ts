import type { SQLiteDatabase } from 'expo-sqlite';

import {
  DEFAULT_WEEK_TYPE_PRESETS,
  defaultTargetRepsFor,
  getWeekTypePreset,
} from '../../domain/plan';
import type {
  MuscleGroup,
  Plan,
  PlanDetail,
  PlanExercise,
  PlanExerciseItem,
  PlanExerciseTarget,
} from '../../types/domain';
import { getDatabase, runSerializedDbWrite, withTransactionAsync } from '../database';
import { newId, nowIso } from '../ids';
import { BUILTIN_WEEK_TYPES } from '../schema';
import { getExerciseById, listExercisesByIds } from './exerciseRepo';

export interface PlanRow {
  id: string;
  name: string;
  note: string | null;
  is_archived: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  server_seq: number;
}

export interface PlanExerciseRow {
  id: string;
  plan_id: string;
  exercise_id: string;
  position: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  server_seq: number;
}

export interface PlanExerciseTargetRow {
  id: string;
  plan_exercise_id: string;
  week_type_id: string;
  target_sets: number | null;
  target_reps: number | null;
  rest_seconds: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  server_seq: number;
}

export function mapPlanRow(row: PlanRow): Plan {
  return {
    id: row.id,
    name: row.name,
    note: row.note,
    isArchived: row.is_archived === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

export function mapPlanExerciseRow(row: PlanExerciseRow): PlanExercise {
  return {
    id: row.id,
    planId: row.plan_id,
    exerciseId: row.exercise_id,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

export function mapPlanExerciseTargetRow(row: PlanExerciseTargetRow): PlanExerciseTarget {
  return {
    id: row.id,
    planExerciseId: row.plan_exercise_id,
    weekTypeId: row.week_type_id,
    targetSets: row.target_sets,
    targetReps: row.target_reps,
    restSeconds: row.rest_seconds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

export interface ListPlansOptions {
  includeArchived?: boolean;
}

export interface CreatePlanInput {
  name: string;
  note?: string | null;
}

export interface PlanUpdate {
  name?: string;
  note?: string | null;
  isArchived?: boolean;
  sortOrder?: number;
}

export interface AddPlanExerciseInput {
  planId: string;
  exerciseId: string;
}

export interface UpsertPlanExerciseTargetInput {
  planExerciseId: string;
  weekTypeId: string;
  targetSets: number | null;
  targetReps: number | null;
  restSeconds: number | null;
}

const PLAN_UPDATE_COLUMNS: Record<keyof PlanUpdate, string> = {
  name: 'name',
  note: 'note',
  isArchived: 'is_archived',
  sortOrder: 'sort_order',
};

/** 写入初始正交目标的 4 个内置训练周类型（顺序固定，与 schema 种子一致） */
const BUILTIN_WEEK_TYPE_SEQUENCE: readonly string[] = [
  ...BUILTIN_WEEK_TYPES.map((weekType) => weekType.id),
];

/** 计划内容（动作清单 / 目标）变化时刷新 plans.updated_at，供进行中训练检测计划是否被修改 */
async function touchPlanUpdatedAt(
  database: SQLiteDatabase,
  planId: string,
  timestamp: string
): Promise<void> {
  await database.runAsync(
    'UPDATE plans SET updated_at = ? WHERE id = ? AND deleted_at IS NULL',
    [timestamp, planId]
  );
}

async function findPlanIdByPlanExercise(
  database: SQLiteDatabase,
  planExerciseId: string
): Promise<string | null> {
  const row = await database.getFirstAsync<{ plan_id: string }>(
    `SELECT plan_id FROM plan_exercises WHERE id = ?`,
    [planExerciseId]
  );
  return row?.plan_id ?? null;
}

/** 未软删除的训练计划；默认不含归档，按 is_archived / sort_order / created_at 升序 */
export async function listPlans(
  options: ListPlansOptions = {},
  db?: SQLiteDatabase
): Promise<Plan[]> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<PlanRow>(
    `SELECT * FROM plans
     WHERE deleted_at IS NULL AND (? = 1 OR is_archived = 0)
     ORDER BY is_archived ASC, sort_order ASC, created_at ASC`,
    [options.includeArchived ? 1 : 0]
  );
  return rows.map(mapPlanRow);
}

export async function getPlanById(
  id: string,
  db?: SQLiteDatabase
): Promise<Plan | null> {
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<PlanRow>(
    'SELECT * FROM plans WHERE id = ? AND deleted_at IS NULL',
    [id]
  );
  return row ? mapPlanRow(row) : null;
}

/**
 * 训练计划详情：计划本体 + 按 position 升序的动作条目。
 * 每个条目带按训练周类型 id 索引的未软删除正交目标；模板不存重量（ADR 0001:14）。
 */
export async function getPlanWithDetails(
  planId: string,
  db?: SQLiteDatabase
): Promise<PlanDetail | null> {
  const database = db ?? (await getDatabase());
  const plan = await getPlanById(planId, database);
  if (!plan) {
    return null;
  }

  const planExerciseRows = await database.getAllAsync<PlanExerciseRow>(
    `SELECT * FROM plan_exercises
     WHERE plan_id = ? AND deleted_at IS NULL
     ORDER BY position ASC, created_at ASC`,
    [planId]
  );
  if (planExerciseRows.length === 0) {
    return { plan, items: [] };
  }

  const targetRows = await database.getAllAsync<PlanExerciseTargetRow>(
    `SELECT t.* FROM plan_exercise_targets t
     JOIN plan_exercises pe ON pe.id = t.plan_exercise_id
     WHERE pe.plan_id = ? AND pe.deleted_at IS NULL AND t.deleted_at IS NULL`,
    [planId]
  );
  const targetsByPlanExercise = new Map<string, Record<string, PlanExerciseTarget>>();
  for (const row of targetRows) {
    const target = mapPlanExerciseTargetRow(row);
    let bucket = targetsByPlanExercise.get(target.planExerciseId);
    if (!bucket) {
      bucket = {};
      targetsByPlanExercise.set(target.planExerciseId, bucket);
    }
    bucket[target.weekTypeId] = target;
  }

  const exerciseIds = planExerciseRows.map((row) => row.exercise_id);
  const exerciseList = await listExercisesByIds(
    exerciseIds,
    { includeDeleted: false },
    database
  );
  const exerciseById = new Map(exerciseList.map((exercise) => [exercise.id, exercise]));

  const items: PlanExerciseItem[] = [];
  for (const row of planExerciseRows) {
    const planExercise = mapPlanExerciseRow(row);
    const exercise = exerciseById.get(planExercise.exerciseId);
    if (!exercise) {
      continue;
    }
    items.push({
      planExercise,
      exercise,
      targetsByWeekType: targetsByPlanExercise.get(planExercise.id) ?? {},
    });
  }

  return { plan, items };
}

export async function createPlan(
  input: CreatePlanInput,
  db?: SQLiteDatabase
): Promise<Plan> {
  const run = async (database: SQLiteDatabase): Promise<Plan> => {
    const timestamp = nowIso();
    const nextRow = await database.getFirstAsync<{ next_sort_order: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_sort_order
       FROM plans
       WHERE deleted_at IS NULL`
    );
    const plan: Plan = {
      id: newId(),
      name: input.name,
      note: input.note ?? null,
      isArchived: false,
      sortOrder: nextRow?.next_sort_order ?? 0,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
      serverSeq: 0,
    };
    await database.runAsync(
      `INSERT INTO plans (
         id, name, note, is_archived, sort_order,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, 0, ?, ?, ?, NULL, 0)`,
      [plan.id, plan.name, plan.note, plan.sortOrder, plan.createdAt, plan.updatedAt]
    );
    return plan;
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

export async function updatePlan(
  planId: string,
  patch: PlanUpdate,
  db?: SQLiteDatabase
): Promise<Plan | null> {
  const run = async (database: SQLiteDatabase): Promise<Plan | null> => {
    const assignments: string[] = [];
    const params: (string | number | null)[] = [];

    for (const key of Object.keys(patch) as (keyof PlanUpdate)[]) {
      const value = patch[key];
      if (value === undefined) {
        continue;
      }
      assignments.push(`${PLAN_UPDATE_COLUMNS[key]} = ?`);
      if (typeof value === 'boolean') {
        params.push(value ? 1 : 0);
      } else {
        params.push(value);
      }
    }

    if (assignments.length > 0) {
      assignments.push('updated_at = ?');
      params.push(nowIso(), planId);
      await database.runAsync(
        `UPDATE plans SET ${assignments.join(', ')} WHERE id = ? AND deleted_at IS NULL`,
        params
      );
    }

    return getPlanById(planId, database);
  };

  if (db) {
    return run(db);
  }
  return runSerializedDbWrite(run);
}

/** 软删除：只写墓碑，同步层仍可感知删除；同时软删除动作清单及其正交目标 */
export async function softDeletePlan(
  planId: string,
  db?: SQLiteDatabase
): Promise<void> {
  const run = async (database: SQLiteDatabase): Promise<void> => {
    const timestamp = nowIso();
    await database.runAsync(
      `UPDATE plans SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, planId]
    );
    await database.runAsync(
      `UPDATE plan_exercises
       SET deleted_at = ?, updated_at = ?
       WHERE plan_id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, planId]
    );
    await database.runAsync(
      `UPDATE plan_exercise_targets
       SET deleted_at = ?, updated_at = ?
       WHERE plan_exercise_id IN (
         SELECT id FROM plan_exercises WHERE plan_id = ? AND deleted_at IS NOT NULL
       )
       AND deleted_at IS NULL`,
      [timestamp, timestamp, planId]
    );
  };

  if (db) {
    await run(db);
    return;
  }
  await withTransactionAsync(run);
}

/**
 * 向训练计划追加动作条目（position = MAX + 1），
 * 并按该动作的 trackingType 为 4 个内置训练周类型写入默认正交目标。
 * 模板不存重量（ADR 0001:14）。
 */
export async function addPlanExercise(
  input: AddPlanExerciseInput,
  db?: SQLiteDatabase
): Promise<PlanExerciseItem> {
  const run = async (database: SQLiteDatabase): Promise<PlanExerciseItem> => {
    const exercise = await getExerciseById(input.exerciseId, database);
    if (!exercise) {
      throw new Error(`动作不存在：${input.exerciseId}`);
    }

    const nextRow = await database.getFirstAsync<{ next_position: number }>(
      `SELECT COALESCE(MAX(position), 0) + 1 AS next_position
       FROM plan_exercises
       WHERE plan_id = ? AND deleted_at IS NULL`,
      [input.planId]
    );
    const timestamp = nowIso();
    const planExercise: PlanExercise = {
      id: newId(),
      planId: input.planId,
      exerciseId: input.exerciseId,
      position: nextRow?.next_position ?? 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
      serverSeq: 0,
    };

    await database.runAsync(
      `INSERT INTO plan_exercises (
         id, plan_id, exercise_id, position,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, ?, NULL, 0)`,
      planExercise.id,
      planExercise.planId,
      planExercise.exerciseId,
      planExercise.position,
      planExercise.createdAt,
      planExercise.updatedAt
    );

    const activeWeekTypeRows = await database.getAllAsync<{ id: string }>(
      `SELECT id FROM week_types
       WHERE deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC`
    );
    const weekTypeIds =
      activeWeekTypeRows.length > 0
        ? activeWeekTypeRows.map((row) => row.id)
        : BUILTIN_WEEK_TYPE_SEQUENCE;

    const targetsByWeekType: Record<string, PlanExerciseTarget> = {};
    for (const weekTypeId of weekTypeIds) {
      const preset = DEFAULT_WEEK_TYPE_PRESETS[weekTypeId] ?? getWeekTypePreset(weekTypeId);
      const target: PlanExerciseTarget = {
        id: newId(),
        planExerciseId: planExercise.id,
        weekTypeId,
        targetSets: preset.targetSets,
        targetReps: defaultTargetRepsFor(weekTypeId, exercise.trackingType),
        restSeconds: preset.restSeconds,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
        serverSeq: 0,
      };
      await database.runAsync(
        `INSERT INTO plan_exercise_targets (
           id, plan_exercise_id, week_type_id, target_sets, target_reps, rest_seconds,
           created_at, updated_at, deleted_at, server_seq
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
        target.id,
        target.planExerciseId,
        target.weekTypeId,
        target.targetSets,
        target.targetReps,
        target.restSeconds,
        target.createdAt,
        target.updatedAt
      );
      targetsByWeekType[weekTypeId] = target;
    }

    await touchPlanUpdatedAt(database, input.planId, timestamp);
    return { planExercise, exercise, targetsByWeekType };
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

/**
 * 软删除训练计划动作条目及关联正交目标，并把剩余条目的 position 重排为 1..N。
 */
export async function removePlanExercise(
  planExerciseId: string,
  db?: SQLiteDatabase
): Promise<void> {
  const run = async (database: SQLiteDatabase): Promise<void> => {
    const row = await database.getFirstAsync<{ plan_id: string }>(
      `SELECT plan_id FROM plan_exercises WHERE id = ? AND deleted_at IS NULL`,
      [planExerciseId]
    );
    if (!row) {
      return;
    }

    const timestamp = nowIso();
    await database.runAsync(
      `UPDATE plan_exercises SET deleted_at = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, planExerciseId]
    );
    await database.runAsync(
      `UPDATE plan_exercise_targets SET deleted_at = ?, updated_at = ?
       WHERE plan_exercise_id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, planExerciseId]
    );

    const remaining = await database.getAllAsync<{ id: string }>(
      `SELECT id FROM plan_exercises
       WHERE plan_id = ? AND deleted_at IS NULL
       ORDER BY position ASC, created_at ASC`,
      [row.plan_id]
    );
    for (let index = 0; index < remaining.length; index += 1) {
      await database.runAsync(
        `UPDATE plan_exercises SET position = ?, updated_at = ? WHERE id = ?`,
        [index + 1, timestamp, remaining[index].id]
      );
    }
    await touchPlanUpdatedAt(database, row.plan_id, timestamp);
  };

  if (db) {
    await run(db);
    return;
  }
  await withTransactionAsync(run);
}

/** 按给定顺序把训练计划动作条目的 position 重写为 1..N（只处理属于该计划的条目） */
export async function reorderPlanExercises(
  planId: string,
  orderedPlanExerciseIds: readonly string[],
  db?: SQLiteDatabase
): Promise<void> {
  const run = async (database: SQLiteDatabase): Promise<void> => {
    const timestamp = nowIso();
    for (let index = 0; index < orderedPlanExerciseIds.length; index += 1) {
      await database.runAsync(
        `UPDATE plan_exercises SET position = ?, updated_at = ?
         WHERE id = ? AND plan_id = ? AND deleted_at IS NULL`,
        [index + 1, timestamp, orderedPlanExerciseIds[index], planId]
      );
    }
    await touchPlanUpdatedAt(database, planId, timestamp);
  };

  if (db) {
    await run(db);
    return;
  }
  await withTransactionAsync(run);
}

/**
 * 写入某个动作条目在某个训练周类型下的正交目标：
 * 若已有未软删除行则 UPDATE，否则 INSERT（唯一索引 ux_targets 保证每对只有一条未删除行）。
 */
export async function upsertPlanExerciseTarget(
  input: UpsertPlanExerciseTargetInput,
  db?: SQLiteDatabase
): Promise<PlanExerciseTarget> {
  const run = async (database: SQLiteDatabase): Promise<PlanExerciseTarget> => {
    const timestamp = nowIso();
    const existing = await database.getFirstAsync<PlanExerciseTargetRow>(
      `SELECT * FROM plan_exercise_targets
       WHERE plan_exercise_id = ? AND week_type_id = ? AND deleted_at IS NULL
       LIMIT 1`,
      [input.planExerciseId, input.weekTypeId]
    );

    if (existing) {
      await database.runAsync(
        `UPDATE plan_exercise_targets
         SET target_sets = ?, target_reps = ?, rest_seconds = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
        [input.targetSets, input.targetReps, input.restSeconds, timestamp, existing.id]
      );
      const updated = await database.getFirstAsync<PlanExerciseTargetRow>(
        'SELECT * FROM plan_exercise_targets WHERE id = ?',
        [existing.id]
      );
      if (updated) {
        const planId = await findPlanIdByPlanExercise(
          database,
          input.planExerciseId
        );
        if (planId) {
          await touchPlanUpdatedAt(database, planId, timestamp);
        }
        return mapPlanExerciseTargetRow(updated);
      }
    }

    const target: PlanExerciseTarget = {
      id: newId(),
      planExerciseId: input.planExerciseId,
      weekTypeId: input.weekTypeId,
      targetSets: input.targetSets,
      targetReps: input.targetReps,
      restSeconds: input.restSeconds,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
      serverSeq: 0,
    };
    await database.runAsync(
      `INSERT INTO plan_exercise_targets (
         id, plan_exercise_id, week_type_id, target_sets, target_reps, rest_seconds,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
      target.id,
      target.planExerciseId,
      target.weekTypeId,
      target.targetSets,
      target.targetReps,
      target.restSeconds,
      target.createdAt,
      target.updatedAt
    );
    const planId = await findPlanIdByPlanExercise(
      database,
      input.planExerciseId
    );
    if (planId) {
      await touchPlanUpdatedAt(database, planId, timestamp);
    }
    return target;
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

/** 计划列表页摘要条目（仅含动作 id / 名称 / 肌群，不查正交目标矩阵） */
export interface PlanExerciseSummaryItem {
  exerciseId: string;
  exerciseName: string;
  muscleGroup: MuscleGroup;
}

interface PlanExerciseSummarySqlRow {
  plan_id: string;
  exercise_id: string;
  exercise_name: string;
  muscle_group: MuscleGroup;
}

/**
 * 批量读取多个训练计划的动作名称与肌群摘要（按 plan_exercises.position 升序），
 * 单条 SQL 联表查询替代 N+1 逐计划 loadPlanDetail。
 */
export async function listPlanExerciseSummaries(
  planIds: readonly string[],
  db?: SQLiteDatabase
): Promise<Record<string, PlanExerciseSummaryItem[]>> {
  const uniqueIds = Array.from(
    new Set(planIds.map((id) => id.trim()).filter((id) => id.length > 0))
  );
  const result: Record<string, PlanExerciseSummaryItem[]> = {};
  for (const id of uniqueIds) {
    result[id] = [];
  }
  if (uniqueIds.length === 0) {
    return result;
  }

  const database = db ?? (await getDatabase());
  const CHUNK_SIZE = 500;
  for (let offset = 0; offset < uniqueIds.length; offset += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await database.getAllAsync<PlanExerciseSummarySqlRow>(
      `SELECT
         pe.plan_id AS plan_id,
         pe.exercise_id AS exercise_id,
         e.name AS exercise_name,
         e.muscle_group AS muscle_group
       FROM plan_exercises pe
       JOIN exercises e ON e.id = pe.exercise_id
       WHERE pe.deleted_at IS NULL
         AND e.deleted_at IS NULL
         AND pe.plan_id IN (${placeholders})
       ORDER BY pe.plan_id ASC, pe.position ASC, pe.created_at ASC, pe.id ASC`,
      chunk
    );
    for (const row of rows) {
      const list = result[row.plan_id];
      if (list) {
        list.push({
          exerciseId: row.exercise_id,
          exerciseName: row.exercise_name,
          muscleGroup: row.muscle_group,
        });
      }
    }
  }
  return result;
}
