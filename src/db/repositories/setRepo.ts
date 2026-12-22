import type { SQLiteDatabase } from 'expo-sqlite';

import type { SetType, WorkoutSet } from '../../types/domain';
import { getDatabase, withTransactionAsync } from '../database';
import { newId, nowIso } from '../ids';

export interface WorkoutSetRow {
  id: string;
  session_id: string;
  session_exercise_id: string | null;
  exercise_id: string;
  set_index: number;
  set_type: SetType;
  target_reps: number | null;
  weight_kg: number | null;
  reps: number | null;
  duration_seconds: number | null;
  assist_weight_kg: number | null;
  reps_left: number | null;
  reps_right: number | null;
  is_completed: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  server_seq: number;
}

export function mapWorkoutSetRow(row: WorkoutSetRow): WorkoutSet {
  return {
    id: row.id,
    sessionId: row.session_id,
    sessionExerciseId: row.session_exercise_id,
    exerciseId: row.exercise_id,
    setIndex: row.set_index,
    setType: row.set_type,
    targetReps: row.target_reps,
    weightKg: row.weight_kg,
    reps: row.reps,
    durationSeconds: row.duration_seconds,
    assistWeightKg: row.assist_weight_kg,
    repsLeft: row.reps_left,
    repsRight: row.reps_right,
    isCompleted: row.is_completed === 1,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

export interface AddSetInput {
  sessionId: string;
  sessionExerciseId?: string | null;
  exerciseId: string;
  /** 省略时按「同一训练日志 + 同一动作」自动追加到末尾 */
  setIndex?: number;
  setType?: SetType;
  targetReps?: number | null;
  weightKg?: number | null;
  reps?: number | null;
  durationSeconds?: number | null;
  assistWeightKg?: number | null;
  repsLeft?: number | null;
  repsRight?: number | null;
  isCompleted?: boolean;
  completedAt?: string | null;
}

export interface SetUpdate {
  setIndex?: number;
  setType?: SetType;
  targetReps?: number | null;
  weightKg?: number | null;
  reps?: number | null;
  durationSeconds?: number | null;
  assistWeightKg?: number | null;
  repsLeft?: number | null;
  repsRight?: number | null;
  isCompleted?: boolean;
  completedAt?: string | null;
}

const SET_UPDATE_COLUMNS: Record<keyof SetUpdate, string> = {
  setIndex: 'set_index',
  setType: 'set_type',
  targetReps: 'target_reps',
  weightKg: 'weight_kg',
  reps: 'reps',
  durationSeconds: 'duration_seconds',
  assistWeightKg: 'assist_weight_kg',
  repsLeft: 'reps_left',
  repsRight: 'reps_right',
  isCompleted: 'is_completed',
  completedAt: 'completed_at',
};

/**
 * 记一组：事务内立即落盘，提交后才返回，保证强杀不丢。
 * setIndex 省略时按「同一训练日志 + 同一动作」取 MAX + 1。
 * 传入 db 时直接复用调用方事务，不再重入 withTransactionAsync。
 */
export async function addSet(
  input: AddSetInput,
  db?: SQLiteDatabase
): Promise<WorkoutSet> {
  const run = async (database: SQLiteDatabase): Promise<WorkoutSet> => {
    const timestamp = nowIso();
    const isCompleted = input.isCompleted ?? false;

    let setIndex = input.setIndex;
    if (setIndex == null) {
      const row = await database.getFirstAsync<{ next_index: number }>(
        `SELECT COALESCE(MAX(set_index), 0) + 1 AS next_index
         FROM workout_sets
         WHERE session_id = ? AND exercise_id = ? AND deleted_at IS NULL`,
        [input.sessionId, input.exerciseId]
      );
      setIndex = row?.next_index ?? 1;
    }

    const set: WorkoutSet = {
      id: newId(),
      sessionId: input.sessionId,
      sessionExerciseId: input.sessionExerciseId ?? null,
      exerciseId: input.exerciseId,
      setIndex,
      setType: input.setType ?? 'normal',
      targetReps: input.targetReps ?? null,
      weightKg: input.weightKg ?? null,
      reps: input.reps ?? null,
      durationSeconds: input.durationSeconds ?? null,
      assistWeightKg: input.assistWeightKg ?? null,
      repsLeft: input.repsLeft ?? null,
      repsRight: input.repsRight ?? null,
      isCompleted,
      completedAt: input.completedAt ?? (isCompleted ? timestamp : null),
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
      serverSeq: 0,
    };

    await database.runAsync(
      `INSERT INTO workout_sets (
         id, session_id, session_exercise_id, exercise_id, set_index, set_type,
         target_reps, weight_kg, reps, duration_seconds, assist_weight_kg,
         reps_left, reps_right, is_completed, completed_at,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
      [
        set.id,
        set.sessionId,
        set.sessionExerciseId,
        set.exerciseId,
        set.setIndex,
        set.setType,
        set.targetReps,
        set.weightKg,
        set.reps,
        set.durationSeconds,
        set.assistWeightKg,
        set.repsLeft,
        set.repsRight,
        set.isCompleted ? 1 : 0,
        set.completedAt,
        set.createdAt,
        set.updatedAt,
      ]
    );

    return set;
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

export async function getSetById(
  id: string,
  db?: SQLiteDatabase
): Promise<WorkoutSet | null> {
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<WorkoutSetRow>(
    'SELECT * FROM workout_sets WHERE id = ? AND deleted_at IS NULL',
    [id]
  );
  return row ? mapWorkoutSetRow(row) : null;
}

/** 在既有事务内应用单条局部更新；isCompleted 切换时自动维护 completed_at，并始终刷新 updated_at */
async function applySetUpdate(
  db: SQLiteDatabase,
  id: string,
  patch: SetUpdate
): Promise<WorkoutSet | null> {
  const timestamp = nowIso();
  const assignments: string[] = [];
  const params: (string | number | null)[] = [];

  for (const key of Object.keys(patch) as (keyof SetUpdate)[]) {
    const value = patch[key];
    if (value === undefined) {
      continue;
    }
    assignments.push(`${SET_UPDATE_COLUMNS[key]} = ?`);
    if (typeof value === 'boolean') {
      params.push(value ? 1 : 0);
    } else {
      params.push(value);
    }
  }

  if (patch.isCompleted !== undefined && patch.completedAt === undefined) {
    assignments.push('completed_at = ?');
    params.push(patch.isCompleted ? timestamp : null);
  }

  assignments.push('updated_at = ?');
  params.push(timestamp, id);

  const result = await db.runAsync(
    `UPDATE workout_sets SET ${assignments.join(', ')}
     WHERE id = ? AND deleted_at IS NULL`,
    params
  );
  if (result.changes === 0) {
    return null;
  }
  return getSetById(id, db);
}

/** 局部更新；isCompleted 切换时自动维护 completed_at，并始终刷新 updated_at */
export async function updateSet(id: string, patch: SetUpdate): Promise<WorkoutSet | null> {
  return withTransactionAsync((db) => applySetUpdate(db, id, patch));
}

export interface SetBatchUpdate {
  id: string;
  patch: SetUpdate;
}

/**
 * 单事务批量局部更新：把当前组完成与同动作后续组跟随更新合并进同一次 SQLite 事务，
 * 任一语句失败整体回滚；返回成功更新的训练组（已软删除 / 不存在的行会被跳过）。
 */
export async function updateSetsBatch(
  updates: readonly SetBatchUpdate[]
): Promise<WorkoutSet[]> {
  if (updates.length === 0) {
    return [];
  }
  return withTransactionAsync(async (db) => {
    const saved: WorkoutSet[] = [];
    for (const update of updates) {
      const updated = await applySetUpdate(db, update.id, update.patch);
      if (updated) {
        saved.push(updated);
      }
    }
    return saved;
  });
}

/** 打勾 / 取消打勾；打勾同时写入 completed_at */
export async function toggleSetCompleted(id: string): Promise<WorkoutSet | null> {
  return withTransactionAsync(async (db) => {
    const row = await db.getFirstAsync<WorkoutSetRow>(
      'SELECT * FROM workout_sets WHERE id = ? AND deleted_at IS NULL',
      [id]
    );
    if (!row) {
      return null;
    }

    const nextCompleted = row.is_completed !== 1;
    const timestamp = nowIso();
    await db.runAsync(
      `UPDATE workout_sets
       SET is_completed = ?, completed_at = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [nextCompleted ? 1 : 0, nextCompleted ? timestamp : null, timestamp, id]
    );
    return getSetById(id, db);
  });
}

/** 正式组 / 热身组（W）互切 */
export async function toggleSetWarmup(id: string): Promise<WorkoutSet | null> {
  return withTransactionAsync(async (db) => {
    const row = await db.getFirstAsync<WorkoutSetRow>(
      'SELECT * FROM workout_sets WHERE id = ? AND deleted_at IS NULL',
      [id]
    );
    if (!row) {
      return null;
    }

    const nextType: SetType = row.set_type === 'warmup' ? 'normal' : 'warmup';
    const timestamp = nowIso();
    await db.runAsync(
      `UPDATE workout_sets
       SET set_type = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [nextType, timestamp, id]
    );
    return getSetById(id, db);
  });
}

/** 软删除：只写墓碑，同步层仍可感知删除；返回是否命中未删除行 */
export async function deleteSet(id: string): Promise<boolean> {
  return withTransactionAsync(async (db) => {
    const timestamp = nowIso();
    const result = await db.runAsync(
      `UPDATE workout_sets
       SET deleted_at = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, id]
    );
    return result.changes > 0;
  });
}

export async function listSetsBySession(
  sessionId: string,
  db?: SQLiteDatabase
): Promise<WorkoutSet[]> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<WorkoutSetRow>(
    `SELECT * FROM workout_sets
     WHERE session_id = ? AND deleted_at IS NULL
     ORDER BY exercise_id ASC, set_index ASC, created_at ASC`,
    [sessionId]
  );
  return rows.map(mapWorkoutSetRow);
}

export async function listSetsBySessionExercise(
  sessionExerciseId: string,
  db?: SQLiteDatabase
): Promise<WorkoutSet[]> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<WorkoutSetRow>(
    `SELECT * FROM workout_sets
     WHERE session_exercise_id = ? AND deleted_at IS NULL
     ORDER BY set_index ASC, created_at ASC`,
    [sessionExerciseId]
  );
  return rows.map(mapWorkoutSetRow);
}
