import type { SQLiteDatabase } from 'expo-sqlite';

import type { Exercise, MuscleGroup, TrackingType } from '../../types/domain';
import { getDatabase } from '../database';
import { newId, nowIso } from '../ids';

export interface ExerciseRow {
  id: string;
  name: string;
  muscle_group: MuscleGroup;
  tracking_type: TrackingType;
  is_unilateral: number;
  default_rest_seconds: number | null;
  is_archived: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  server_seq: number;
}

export function mapExerciseRow(row: ExerciseRow): Exercise {
  return {
    id: row.id,
    name: row.name,
    muscleGroup: row.muscle_group,
    trackingType: row.tracking_type,
    isUnilateral: row.is_unilateral === 1,
    defaultRestSeconds: row.default_rest_seconds,
    isArchived: row.is_archived === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

export interface CreateExerciseInput {
  name: string;
  muscleGroup: MuscleGroup;
  trackingType: TrackingType;
  isUnilateral?: boolean;
  defaultRestSeconds?: number | null;
  sortOrder?: number;
}

export interface ExerciseUpdate {
  name?: string;
  muscleGroup?: MuscleGroup;
  trackingType?: TrackingType;
  isUnilateral?: boolean;
  defaultRestSeconds?: number | null;
  isArchived?: boolean;
  sortOrder?: number;
}

const UPDATE_COLUMNS: Record<keyof ExerciseUpdate, string> = {
  name: 'name',
  muscleGroup: 'muscle_group',
  trackingType: 'tracking_type',
  isUnilateral: 'is_unilateral',
  defaultRestSeconds: 'default_rest_seconds',
  isArchived: 'is_archived',
  sortOrder: 'sort_order',
};

export async function listExercises(
  options: { includeArchived?: boolean } = {},
  db?: SQLiteDatabase
): Promise<Exercise[]> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<ExerciseRow>(
    `SELECT * FROM exercises
     WHERE deleted_at IS NULL AND (? = 1 OR is_archived = 0)
     ORDER BY sort_order ASC, name ASC`,
    [options.includeArchived ? 1 : 0]
  );
  return rows.map(mapExerciseRow);
}

export async function getExerciseById(
  id: string,
  db?: SQLiteDatabase
): Promise<Exercise | null> {
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<ExerciseRow>(
    'SELECT * FROM exercises WHERE id = ? AND deleted_at IS NULL',
    [id]
  );
  return row ? mapExerciseRow(row) : null;
}

export async function createExercise(
  input: CreateExerciseInput,
  db?: SQLiteDatabase
): Promise<Exercise> {
  const database = db ?? (await getDatabase());
  const timestamp = nowIso();
  const exercise: Exercise = {
    id: newId(),
    name: input.name,
    muscleGroup: input.muscleGroup,
    trackingType: input.trackingType,
    isUnilateral: input.isUnilateral ?? false,
    defaultRestSeconds: input.defaultRestSeconds ?? null,
    isArchived: false,
    sortOrder: input.sortOrder ?? 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
    serverSeq: 0,
  };

  await database.runAsync(
    `INSERT INTO exercises (
       id, name, muscle_group, tracking_type, is_unilateral, default_rest_seconds,
       is_archived, sort_order, created_at, updated_at, deleted_at, server_seq
     ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, 0)`,
    [
      exercise.id,
      exercise.name,
      exercise.muscleGroup,
      exercise.trackingType,
      exercise.isUnilateral ? 1 : 0,
      exercise.defaultRestSeconds,
      exercise.sortOrder,
      exercise.createdAt,
      exercise.updatedAt,
    ]
  );

  return exercise;
}

export async function updateExercise(
  id: string,
  patch: ExerciseUpdate,
  db?: SQLiteDatabase
): Promise<Exercise | null> {
  const database = db ?? (await getDatabase());
  const assignments: string[] = [];
  const params: (string | number | null)[] = [];

  for (const key of Object.keys(patch) as (keyof ExerciseUpdate)[]) {
    const value = patch[key];
    if (value === undefined) {
      continue;
    }
    assignments.push(`${UPDATE_COLUMNS[key]} = ?`);
    if (typeof value === 'boolean') {
      params.push(value ? 1 : 0);
    } else {
      params.push(value);
    }
  }

  if (assignments.length > 0) {
    assignments.push('updated_at = ?');
    params.push(nowIso(), id);
    await database.runAsync(
      `UPDATE exercises SET ${assignments.join(', ')} WHERE id = ? AND deleted_at IS NULL`,
      params
    );
  }

  return getExerciseById(id, database);
}

export async function archiveExercise(
  id: string,
  isArchived: boolean = true,
  db?: SQLiteDatabase
): Promise<Exercise | null> {
  return updateExercise(id, { isArchived }, db);
}

/** 软删除：只写墓碑，历史曲线仍保留该动作 */
export async function softDeleteExercise(
  id: string,
  db?: SQLiteDatabase
): Promise<void> {
  const database = db ?? (await getDatabase());
  const timestamp = nowIso();
  await database.runAsync(
    'UPDATE exercises SET deleted_at = ?, updated_at = ? WHERE id = ?',
    [timestamp, timestamp, id]
  );
}
