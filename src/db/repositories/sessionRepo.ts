import type { SQLiteDatabase } from 'expo-sqlite';

import type { SessionExercise, SessionStatus, WorkoutSession } from '../../types/domain';
import { getDatabase, withTransactionAsync } from '../database';
import { newId, nowIso, toLocalDate } from '../ids';

export interface SessionRow {
  id: string;
  plan_id: string | null;
  week_type_id: string | null;
  phase_id: string | null;
  title: string | null;
  status: SessionStatus;
  local_date: string;
  started_at: string;
  ended_at: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  server_seq: number;
}

export interface SessionExerciseRow {
  id: string;
  session_id: string;
  exercise_id: string;
  position: number;
  target_sets: number | null;
  target_reps: number | null;
  rest_seconds: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  server_seq: number;
}

export function mapSessionRow(row: SessionRow): WorkoutSession {
  return {
    id: row.id,
    planId: row.plan_id,
    weekTypeId: row.week_type_id,
    phaseId: row.phase_id,
    title: row.title,
    status: row.status,
    localDate: row.local_date,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

export function mapSessionExerciseRow(row: SessionExerciseRow): SessionExercise {
  return {
    id: row.id,
    sessionId: row.session_id,
    exerciseId: row.exercise_id,
    position: row.position,
    targetSets: row.target_sets,
    targetReps: row.target_reps,
    restSeconds: row.rest_seconds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

export interface CreateSessionInput {
  planId?: string | null;
  weekTypeId?: string | null;
  phaseId?: string | null;
  title?: string | null;
  localDate?: string;
  startedAt?: string;
  note?: string | null;
}

export interface AddSessionExerciseInput {
  sessionId: string;
  exerciseId: string;
  position?: number;
  targetSets?: number | null;
  targetReps?: number | null;
  restSeconds?: number | null;
}

/** 开练：生成进行中的训练日志；planId 为空即空白开练 */
export async function createSession(
  input: CreateSessionInput = {},
  db?: SQLiteDatabase
): Promise<WorkoutSession> {
  const database = db ?? (await getDatabase());
  const timestamp = nowIso();
  const session: WorkoutSession = {
    id: newId(),
    planId: input.planId ?? null,
    weekTypeId: input.weekTypeId ?? null,
    phaseId: input.phaseId ?? null,
    title: input.title ?? null,
    status: 'active',
    localDate: input.localDate ?? toLocalDate(),
    startedAt: input.startedAt ?? timestamp,
    endedAt: null,
    note: input.note ?? null,
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
    serverSeq: 0,
  };

  await database.runAsync(
    `INSERT INTO workout_sessions (
       id, plan_id, week_type_id, phase_id, title, status, local_date,
       started_at, ended_at, note, created_at, updated_at, deleted_at, server_seq
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, 0)`,
    [
      session.id,
      session.planId,
      session.weekTypeId,
      session.phaseId,
      session.title,
      session.status,
      session.localDate,
      session.startedAt,
      session.note,
      session.createdAt,
      session.updatedAt,
    ]
  );

  return session;
}

export async function getSessionById(
  id: string,
  db?: SQLiteDatabase
): Promise<WorkoutSession | null> {
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<SessionRow>(
    'SELECT * FROM workout_sessions WHERE id = ? AND deleted_at IS NULL',
    [id]
  );
  return row ? mapSessionRow(row) : null;
}

/** 当前进行中的训练日志（重启后恢复入口） */
export async function getActiveSession(
  db?: SQLiteDatabase
): Promise<WorkoutSession | null> {
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<SessionRow>(
    `SELECT * FROM workout_sessions
     WHERE status = 'active' AND deleted_at IS NULL
     ORDER BY started_at DESC LIMIT 1`
  );
  return row ? mapSessionRow(row) : null;
}

/** 近期已完成的训练日志（最近在前），用于首页/恢复后的历史入口 */
export async function listRecentSessions(
  limit: number = 10,
  db?: SQLiteDatabase
): Promise<WorkoutSession[]> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<SessionRow>(
    `SELECT * FROM workout_sessions
     WHERE status = 'done' AND deleted_at IS NULL
     ORDER BY started_at DESC
     LIMIT ?`,
    [limit]
  );
  return rows.map(mapSessionRow);
}

export async function finishSession(
  id: string,
  endedAt: string = nowIso(),
  db?: SQLiteDatabase
): Promise<WorkoutSession | null> {
  const database = db ?? (await getDatabase());
  await database.runAsync(
    `UPDATE workout_sessions
     SET status = 'done', ended_at = ?, updated_at = ?
     WHERE id = ? AND deleted_at IS NULL`,
    [endedAt, nowIso(), id]
  );
  return getSessionById(id, database);
}

export async function listSessionsByDate(
  localDate: string,
  db?: SQLiteDatabase
): Promise<WorkoutSession[]> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<SessionRow>(
    `SELECT * FROM workout_sessions
     WHERE local_date = ? AND deleted_at IS NULL
     ORDER BY started_at ASC`,
    [localDate]
  );
  return rows.map(mapSessionRow);
}

/** 当天快照：开练时从训练计划 + 训练周类型写入，位置默认追加到末尾 */
export async function addSessionExercise(
  input: AddSessionExerciseInput
): Promise<SessionExercise> {
  return withTransactionAsync(async (db) => {
    const timestamp = nowIso();
    let position = input.position;
    if (position == null) {
      const row = await db.getFirstAsync<{ next_position: number }>(
        `SELECT COALESCE(MAX(position), 0) + 1 AS next_position
         FROM session_exercises
         WHERE session_id = ? AND deleted_at IS NULL`,
        [input.sessionId]
      );
      position = row?.next_position ?? 1;
    }

    const sessionExercise: SessionExercise = {
      id: newId(),
      sessionId: input.sessionId,
      exerciseId: input.exerciseId,
      position,
      targetSets: input.targetSets ?? null,
      targetReps: input.targetReps ?? null,
      restSeconds: input.restSeconds ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
      serverSeq: 0,
    };

    await db.runAsync(
      `INSERT INTO session_exercises (
         id, session_id, exercise_id, position, target_sets, target_reps, rest_seconds,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
      [
        sessionExercise.id,
        sessionExercise.sessionId,
        sessionExercise.exerciseId,
        sessionExercise.position,
        sessionExercise.targetSets,
        sessionExercise.targetReps,
        sessionExercise.restSeconds,
        sessionExercise.createdAt,
        sessionExercise.updatedAt,
      ]
    );

    return sessionExercise;
  });
}

export async function listSessionExercises(
  sessionId: string,
  db?: SQLiteDatabase
): Promise<SessionExercise[]> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<SessionExerciseRow>(
    `SELECT * FROM session_exercises
     WHERE session_id = ? AND deleted_at IS NULL
     ORDER BY position ASC`,
    [sessionId]
  );
  return rows.map(mapSessionExerciseRow);
}
