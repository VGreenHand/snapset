import type { SQLiteDatabase } from 'expo-sqlite';

import type {
  Exercise,
  PlanExerciseItem,
  SessionExercise,
  SessionStatus,
  WorkoutSession,
  WorkoutSet,
} from '../../types/domain';
import { getDatabase, runSerializedDbWrite, withTransactionAsync } from '../database';
import { newId, nowIso, toLocalDate } from '../ids';
import { WEEK_TYPE_IDS } from '../schema';
import { getWeekTypeById } from './cycleRepo';
import {
  getExerciseById,
  listExercisesByIds,
} from './exerciseRepo';
import { queryInheritedWeight } from './inheritanceRepo';
import { getPlanWithDetails } from './planRepo';
import {
  addSet,
  listSetsBySession,
  mapWorkoutSetRow,
  type WorkoutSetRow,
} from './setRepo';
import {
  clearRestTimerState,
  getActiveAdhocExerciseIds,
  getActivePhaseId,
  getSetting,
  setActiveSessionId,
  setSetting,
  SETTING_KEYS,
} from './settingsRepo';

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
  const run = async (database: SQLiteDatabase): Promise<WorkoutSession> => {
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
  };

  if (db) {
    return run(db);
  }
  return runSerializedDbWrite(run);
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

/** 历史训练日志只读复盘所需的数据快照 */
export interface SessionReview {
  session: WorkoutSession;
  sessionExercises: SessionExercise[];
  /** 该训练日志下未软删除的训练组 */
  sets: WorkoutSet[];
  /** 训练组 / 动作快照引用的动作信息（含已归档动作，便于历史复盘展示名称） */
  exercises: Exercise[];
}

/**
 * 按 id 读取任一份训练日志的只读复盘数据：训练日志本体 + 未软删除的动作快照与训练组。
 * 不要求 status='active'，也不读写 app_settings.active_session_id，因此查看历史不会干扰
 * 正在进行的训练日志；训练日志不存在或已软删除时返回 null。
 */
export async function getSessionReview(
  id: string,
  db?: SQLiteDatabase
): Promise<SessionReview | null> {
  const database = db ?? (await getDatabase());
  const sessionRow = await database.getFirstAsync<SessionRow>(
    'SELECT * FROM workout_sessions WHERE id = ? AND deleted_at IS NULL',
    [id]
  );
  if (!sessionRow) {
    return null;
  }

  const [sessionExercises, sets] = await Promise.all([
    listSessionExercises(id, database),
    listSetsBySession(id, database),
  ]);

  const exerciseIds: string[] = [];
  const seenExerciseIds = new Set<string>();
  for (const sessionExercise of sessionExercises) {
    if (seenExerciseIds.has(sessionExercise.exerciseId)) {
      continue;
    }
    seenExerciseIds.add(sessionExercise.exerciseId);
    exerciseIds.push(sessionExercise.exerciseId);
  }
  for (const set of sets) {
    if (seenExerciseIds.has(set.exerciseId)) {
      continue;
    }
    seenExerciseIds.add(set.exerciseId);
    exerciseIds.push(set.exerciseId);
  }

  // 历史日志可能引用已归档 / 已软删除的动作，复盘仍应展示当时的动作名称。
  const fetchedExercises = await listExercisesByIds(
    exerciseIds,
    { includeDeleted: true },
    database
  );
  const exerciseById = new Map(
    fetchedExercises.map((exercise) => [exercise.id, exercise])
  );
  const exercises: Exercise[] = [];
  for (const exerciseId of exerciseIds) {
    const exercise = exerciseById.get(exerciseId);
    if (exercise) {
      exercises.push(exercise);
    }
  }

  return {
    session: mapSessionRow(sessionRow),
    sessionExercises,
    sets,
    exercises,
  };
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

/**
 * 读取某训练日志中未软删除且已完成（`is_completed = 1`）的训练组里最晚的一组的
 * `completed_at`，作为「未活跃超时」判定的持久化基准时间戳。
 *
 * 注意 workout_sets 通过 `session_exercise_id` 关联 `session_exercises.session_id`，
 * 同时 workout_sets 自身也有 `session_id` 列（历史兼容），两者任一命中同一会话即可；
 * 这里按 COALESCE 把训练组归属解析到同一训练日志：
 *   - 优先使用 workout_sets.session_id；
 *   - 若为空则回落到其所属 session_exercises.session_id。
 * 无已完成组、或已完成组的 completed_at 全为空时返回 null。
 */
export async function getLastCompletedSetTimestamp(
  sessionId: string,
  db?: SQLiteDatabase
): Promise<string | null> {
  if (!sessionId) {
    return null;
  }
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<{ last_completed_at: string | null }>(
    `SELECT MAX(ws.completed_at) AS last_completed_at
     FROM workout_sets ws
     LEFT JOIN session_exercises se
       ON se.id = ws.session_exercise_id
     WHERE ws.deleted_at IS NULL
       AND ws.is_completed = 1
       AND (ws.session_id = ? OR se.session_id = ?)`,
    [sessionId, sessionId]
  );
  const value = row?.last_completed_at ?? null;
  return value != null && value.trim() !== '' ? value : null;
}

/** 读取某训练日志已完成（未软删除且 is_completed = 1）的训练组数量；0 表示空会话 */
export async function countCompletedSets(
  sessionId: string,
  db?: SQLiteDatabase
): Promise<number> {
  if (!sessionId) {
    return 0;
  }
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count
     FROM workout_sets ws
     LEFT JOIN session_exercises se
       ON se.id = ws.session_exercise_id
     WHERE ws.deleted_at IS NULL
       AND ws.is_completed = 1
       AND (ws.session_id = ? OR se.session_id = ?)`,
    [sessionId, sessionId]
  );
  return row?.count ?? 0;
}

export async function finishSession(
  id: string,
  endedAt: string = nowIso(),
  db?: SQLiteDatabase
): Promise<WorkoutSession | null> {
  const run = async (database: SQLiteDatabase): Promise<WorkoutSession | null> => {
    const timestamp = nowIso();
    await database.runAsync(
      `UPDATE workout_sessions
       SET status = 'done', ended_at = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [endedAt, timestamp, id]
    );

    // 完成训练自动清理（单事务内）：
    // 1) 软删除该会话全部未完成预填组（is_completed = 0），保留已完成组；
    await database.runAsync(
      `UPDATE workout_sets
       SET deleted_at = ?, updated_at = ?
       WHERE session_id = ? AND is_completed = 0 AND deleted_at IS NULL`,
      [timestamp, timestamp, id]
    );
    // 2) 软删除该会话中 0 组已完成的预设动作快照，避免未练动作进入历史复盘、日历与渐进提示。
    await database.runAsync(
      `UPDATE session_exercises
       SET deleted_at = ?, updated_at = ?
       WHERE session_id = ? AND deleted_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM workout_sets ws
           WHERE ws.session_exercise_id = session_exercises.id
             AND ws.session_id = session_exercises.session_id
             AND ws.is_completed = 1
             AND ws.deleted_at IS NULL
         )`,
      [timestamp, timestamp, id]
    );
    return getSessionById(id, database);
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

/**
 * 随时放弃训练：事务内软删除训练日志及其训练组，并清空进行中日志与倒计时运行态，
 * 确保不产生垃圾训练日志、不残留在历史查询中。
 */
export async function discardSession(
  sessionId: string,
  db?: SQLiteDatabase
): Promise<void> {
  const run = async (database: SQLiteDatabase): Promise<void> => {
    const timestamp = nowIso();
    await database.runAsync(
      `UPDATE workout_sessions
       SET deleted_at = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, sessionId]
    );
    await database.runAsync(
      `UPDATE workout_sets
       SET deleted_at = ?, updated_at = ?
       WHERE session_id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, sessionId]
    );
    await database.runAsync(
      `UPDATE session_exercises
       SET deleted_at = ?, updated_at = ?
       WHERE session_id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, sessionId]
    );
    await setActiveSessionId(null, database);
    await clearRestTimerState(database);
  };

  if (db) {
    await run(db);
    return;
  }
  await withTransactionAsync(run);
}

/**
 * 删除历史训练日志：单事务内同时软删除 workout_sessions 与该会话下的 workout_sets，
 * 统一写入 deleted_at / updated_at；不触碰其他训练日志（含进行中的会话），
 * 也不清空 active_session_id 或倒计时运行态。
 */
export async function softDeleteSession(
  sessionId: string,
  db?: SQLiteDatabase
): Promise<void> {
  const run = async (database: SQLiteDatabase): Promise<void> => {
    const timestamp = nowIso();
    await database.runAsync(
      `UPDATE workout_sessions
       SET deleted_at = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, sessionId]
    );
    await database.runAsync(
      `UPDATE workout_sets
       SET deleted_at = ?, updated_at = ?
       WHERE session_id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, sessionId]
    );
    await database.runAsync(
      `UPDATE session_exercises
       SET deleted_at = ?, updated_at = ?
       WHERE session_id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, sessionId]
    );
  };

  if (db) {
    await run(db);
    return;
  }
  await withTransactionAsync(run);
}

/**
 * 历史复盘追加动作：单事务内按当前最大 position 追加动作快照（不设置目标），
 * 并立即补入 1 组已完成的正式组，完成时间优先取训练结束时间。
 */
export async function addHistorySessionExercise(
  sessionId: string,
  exerciseId: string,
  db?: SQLiteDatabase
): Promise<{ sessionExerciseId: string; initialSetId: string }> {
  const run = async (
    database: SQLiteDatabase
  ): Promise<{ sessionExerciseId: string; initialSetId: string }> => {
    const now = nowIso();
    const orderRow = await database.getFirstAsync<{ next_order: number }>(
      `SELECT COALESCE(MAX(position), 0) + 1 AS next_order
       FROM session_exercises
       WHERE session_id = ? AND deleted_at IS NULL`,
      [sessionId]
    );
    const nextOrder = orderRow?.next_order ?? 1;
    const session = await database.getFirstAsync<{
      ended_at: string | null;
      started_at: string;
    }>(
      `SELECT ended_at, started_at
       FROM workout_sessions
       WHERE id = ? AND deleted_at IS NULL`,
      [sessionId]
    );

    const sessionExerciseId = newId();
    await database.runAsync(
      `INSERT INTO session_exercises (
         id, session_id, exercise_id, position, target_sets, target_reps, rest_seconds,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, NULL, 0)`,
      [sessionExerciseId, sessionId, exerciseId, nextOrder, now, now]
    );

    const createdSet = await addSet(
      {
        sessionId,
        sessionExerciseId,
        exerciseId,
        setType: 'normal',
        isCompleted: true,
        completedAt: session?.ended_at ?? session?.started_at ?? now,
      },
      database
    );

    return { sessionExerciseId, initialSetId: createdSet.id };
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

/**
 * 历史复盘移除动作：单事务内软删除动作快照，并级联软删除其下未删除的训练组。
 */
export async function softDeleteHistorySessionExercise(
  sessionExerciseId: string,
  db?: SQLiteDatabase
): Promise<void> {
  const run = async (database: SQLiteDatabase): Promise<void> => {
    const timestamp = nowIso();
    await database.runAsync(
      `UPDATE session_exercises
       SET deleted_at = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, sessionExerciseId]
    );
    await database.runAsync(
      `UPDATE workout_sets
       SET deleted_at = ?, updated_at = ?
       WHERE session_exercise_id = ? AND deleted_at IS NULL`,
      [timestamp, timestamp, sessionExerciseId]
    );
  };

  if (db) {
    await run(db);
    return;
  }
  await withTransactionAsync(run);
}

/**
 * 训练中直接切换训练周类型（事务内执行）：
 * - 更新训练日志的 week_type_id；
 * - 关联训练计划时，按新训练周类型读取计划目标（无该周类型目标回落不分周），
 *   更新每个动作快照的 target_sets / target_reps / rest_seconds；
 * - 保留已完成的正式组与全部热身组不动；软删除当前未完成正式组后，按新目标组数
 *   减去已完成正式组数重新补齐，并按新训练周类型 + 新目标次数重新继承重量 / 助力。
 */
export async function switchSessionWeekType(
  sessionId: string,
  newWeekTypeId: string,
  db?: SQLiteDatabase
): Promise<WorkoutSession | null> {
  const run = async (database: SQLiteDatabase): Promise<WorkoutSession | null> => {
    const sessionRow = await database.getFirstAsync<SessionRow>(
      'SELECT * FROM workout_sessions WHERE id = ? AND deleted_at IS NULL',
      [sessionId]
    );
    if (!sessionRow) {
      return null;
    }

    const timestamp = nowIso();
    await database.runAsync(
      `UPDATE workout_sessions
       SET week_type_id = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [newWeekTypeId, timestamp, sessionId]
    );

    if (sessionRow.plan_id) {
      const detail = await getPlanWithDetails(sessionRow.plan_id, database);
      const targetByExerciseId = new Map<
        string,
        { targetSets: number | null; targetReps: number | null; restSeconds: number | null }
      >();
      for (const item of detail?.items ?? []) {
        if (targetByExerciseId.has(item.exercise.id)) {
          continue;
        }
        const target =
          item.targetsByWeekType[newWeekTypeId] ??
          item.targetsByWeekType[WEEK_TYPE_IDS.plain];
        targetByExerciseId.set(item.exercise.id, {
          targetSets: target?.targetSets ?? null,
          targetReps: target?.targetReps ?? null,
          restSeconds: target?.restSeconds ?? null,
        });
      }

      const sessionExerciseRows = await database.getAllAsync<SessionExerciseRow>(
        `SELECT * FROM session_exercises
         WHERE session_id = ? AND deleted_at IS NULL
         ORDER BY position ASC`,
        [sessionId]
      );

      for (const sessionExercise of sessionExerciseRows) {
        // 训练中临时添加的计划外动作保持原样，不清空目标也不软删未完成组
        if (!targetByExerciseId.has(sessionExercise.exercise_id)) {
          continue;
        }
        const target = targetByExerciseId.get(sessionExercise.exercise_id);
        const targetSets = target?.targetSets ?? null;
        const targetReps = target?.targetReps ?? null;
        const restSeconds = target?.restSeconds ?? null;

        await database.runAsync(
          `UPDATE session_exercises
           SET target_sets = ?, target_reps = ?, rest_seconds = ?, updated_at = ?
           WHERE id = ? AND deleted_at IS NULL`,
          [targetSets, targetReps, restSeconds, timestamp, sessionExercise.id]
        );

        const completedNormalRow = await database.getFirstAsync<{ count: number }>(
          `SELECT COUNT(*) AS count FROM workout_sets
           WHERE session_exercise_id = ?
             AND set_type = 'normal'
             AND is_completed = 1
             AND deleted_at IS NULL`,
          [sessionExercise.id]
        );
        const completedNormalCount = completedNormalRow?.count ?? 0;

        // 只软删除未完成的正式组；已完成正式组与热身组保留不动
        await database.runAsync(
          `UPDATE workout_sets
           SET deleted_at = ?, updated_at = ?
           WHERE session_exercise_id = ?
             AND set_type = 'normal'
             AND is_completed = 0
             AND deleted_at IS NULL`,
          [timestamp, timestamp, sessionExercise.id]
        );

        const missingNormalCount = Math.max(0, (targetSets ?? 0) - completedNormalCount);
        if (missingNormalCount > 0) {
          const exercise = await getExerciseById(
            sessionExercise.exercise_id,
            database
          );
          const isUnilateral = exercise?.isUnilateral ?? false;
          const trackingType = exercise?.trackingType ?? 'weight_reps';
          const inherited = await queryInheritedWeight(
            {
              exerciseId: sessionExercise.exercise_id,
              isUnilateral,
              weekTypeId: newWeekTypeId,
              targetReps,
              excludeSessionId: sessionId,
            },
            database
          );
          const lastSetIndexRow = await database.getFirstAsync<{ last_index: number }>(
            `SELECT COALESCE(MAX(set_index), 0) AS last_index
             FROM workout_sets
             WHERE session_id = ? AND exercise_id = ?`,
            [sessionId, sessionExercise.exercise_id]
          );
          let setCursor = lastSetIndexRow?.last_index ?? 0;
          for (let index = 0; index < missingNormalCount; index += 1) {
            const set = buildPrefilledSet({
              sessionId,
              sessionExerciseId: sessionExercise.id,
              exerciseId: sessionExercise.exercise_id,
              setIndex: setCursor + 1,
              setType: 'normal',
              targetReps,
              trackingType,
              isUnilateral,
              inheritedWeightKg: inherited.weightKg,
              inheritedAssistWeightKg: inherited.assistWeightKg,
              timestamp,
            });
            await insertWorkoutSet(database, set);
            setCursor += 1;
          }
        }
      }
    }

    const updatedRow = await database.getFirstAsync<SessionRow>(
      'SELECT * FROM workout_sessions WHERE id = ?',
      [sessionId]
    );
    return updatedRow ? mapSessionRow(updatedRow) : null;
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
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

/** 当天快照：开练时从训练计划 + 训练周类型写入，位置默认追加到末尾；传入 db 时复用调用方事务 */
export async function addSessionExercise(
  input: AddSessionExerciseInput,
  db?: SQLiteDatabase
): Promise<SessionExercise> {
  const run = async (database: SQLiteDatabase): Promise<SessionExercise> => {
    const timestamp = nowIso();
    let position = input.position;
    if (position == null) {
      const row = await database.getFirstAsync<{ next_position: number }>(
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

    await database.runAsync(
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
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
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

export interface SessionExerciseTargetPatch {
  targetSets?: number | null;
  targetReps?: number | null;
  restSeconds?: number | null;
}

/**
 * 训练中临时调整某个动作的目标组次 / 次数 / 休息时长：只写当日快照
 * `session_exercises` 与该项下未完成正式组的 `target_reps`，绝不修改
 * `plans` / `plan_exercise_targets`（ADR 0001:15）。
 * - 若目标组数增大超过当前正式组行数，自动补齐空白未完成正式组（沿用已继承的重量 / 助力）；
 * - 若目标组数改小且当前未删除正式组数 `normalCount > targetSets`，按 `set_index DESC`
 *   软删除最多 `normalCount - targetSets` 条未完成正式组；已完成组与热身组绝不删除。
 */
export async function updateSessionExerciseTargets(
  sessionExerciseId: string,
  patch: SessionExerciseTargetPatch,
  db?: SQLiteDatabase
): Promise<SessionExercise | null> {
  const run = async (database: SQLiteDatabase): Promise<SessionExercise | null> => {
    const row = await database.getFirstAsync<SessionExerciseRow>(
      'SELECT * FROM session_exercises WHERE id = ? AND deleted_at IS NULL',
      [sessionExerciseId]
    );
    if (!row) {
      return null;
    }

    const timestamp = nowIso();
    const targetSets = patch.targetSets !== undefined ? patch.targetSets : row.target_sets;
    const targetReps = patch.targetReps !== undefined ? patch.targetReps : row.target_reps;
    const restSeconds = patch.restSeconds !== undefined ? patch.restSeconds : row.rest_seconds;

    await database.runAsync(
      `UPDATE session_exercises
       SET target_sets = ?, target_reps = ?, rest_seconds = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [targetSets, targetReps, restSeconds, timestamp, sessionExerciseId]
    );

    if (patch.targetReps !== undefined) {
      await database.runAsync(
        `UPDATE workout_sets
         SET target_reps = ?, updated_at = ?
         WHERE session_exercise_id = ?
           AND set_type = 'normal'
           AND is_completed = 0
           AND deleted_at IS NULL`,
        [targetReps, timestamp, sessionExerciseId]
      );
    }

    if (patch.targetSets !== undefined && targetSets != null && targetSets > 0) {
      const normalCountRow = await database.getFirstAsync<{ count: number }>(
        `SELECT COUNT(*) AS count FROM workout_sets
         WHERE session_exercise_id = ? AND set_type = 'normal' AND deleted_at IS NULL`,
        [sessionExerciseId]
      );
      let normalCount = normalCountRow?.count ?? 0;
      if (normalCount > targetSets) {
        // 改小目标组数：只裁剪未完成的正式组（按 set_index 从大到小取末尾多余的），
        // 已完成组与热身组保留不动；最多删 normalCount - targetSets 条。
        const excessRows = await database.getAllAsync<{ id: string }>(
          `SELECT id FROM workout_sets
           WHERE session_exercise_id = ?
             AND set_type = 'normal'
             AND is_completed = 0
             AND deleted_at IS NULL
           ORDER BY set_index DESC
           LIMIT ?`,
          [sessionExerciseId, normalCount - targetSets]
        );
        for (const row of excessRows) {
          await database.runAsync(
            `UPDATE workout_sets
             SET deleted_at = ?, updated_at = ?
             WHERE id = ? AND deleted_at IS NULL`,
            [timestamp, timestamp, row.id]
          );
        }
      } else if (normalCount < targetSets) {
        const exercise = await getExerciseById(row.exercise_id, database);
        const isUnilateral = exercise?.isUnilateral ?? false;
        const trackingType = exercise?.trackingType ?? 'weight_reps';

        // 补齐组沿用该项已有正式组上带入的继承重量 / 助力，缺失时再查历史继承
        const templateSetRow = await database.getFirstAsync<WorkoutSetRow>(
          `SELECT * FROM workout_sets
           WHERE session_exercise_id = ? AND set_type = 'normal' AND deleted_at IS NULL
           ORDER BY is_completed ASC, set_index DESC LIMIT 1`,
          [sessionExerciseId]
        );
        const templateSet = templateSetRow ? mapWorkoutSetRow(templateSetRow) : null;
        const inherited = await queryInheritedWeight(
          {
            exerciseId: row.exercise_id,
            isUnilateral,
            weekTypeId: await resolveSessionWeekTypeId(row.session_id, database),
            targetReps,
          },
          database
        );

        const lastSetIndexRow = await database.getFirstAsync<{ last_index: number }>(
          `SELECT COALESCE(MAX(set_index), 0) AS last_index
           FROM workout_sets
           WHERE session_id = ? AND exercise_id = ? AND deleted_at IS NULL`,
          [row.session_id, row.exercise_id]
        );
        let setCursor = lastSetIndexRow?.last_index ?? 0;

        while (normalCount < targetSets) {
          const set = buildPrefilledSet({
            sessionId: row.session_id,
            sessionExerciseId,
            exerciseId: row.exercise_id,
            setIndex: setCursor + 1,
            setType: 'normal',
            targetReps,
            trackingType,
            isUnilateral,
            inheritedWeightKg: templateSet?.weightKg ?? inherited.weightKg,
            inheritedAssistWeightKg: templateSet?.assistWeightKg ?? inherited.assistWeightKg,
            timestamp,
          });
          await insertWorkoutSet(database, set);
          normalCount += 1;
          setCursor += 1;
        }
      }
    }

    const updated = await database.getFirstAsync<SessionExerciseRow>(
      'SELECT * FROM session_exercises WHERE id = ?',
      [sessionExerciseId]
    );
    return updated ? mapSessionExerciseRow(updated) : null;
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

/**
 * 只更新本次训练日志某个动作快照的组间休息时长（session_exercises.rest_seconds），
 * 绝不修改训练计划模板（plans / plan_exercises / plan_exercise_targets）。
 */
export async function updateSessionExerciseRestSeconds(
  sessionExerciseId: string,
  restSeconds: number | null,
  db?: SQLiteDatabase
): Promise<SessionExercise | null> {
  const normalized =
    restSeconds == null || !Number.isFinite(restSeconds) || restSeconds <= 0
      ? null
      : Math.max(1, Math.round(restSeconds));
  const run = async (database: SQLiteDatabase): Promise<SessionExercise | null> => {
    const row = await database.getFirstAsync<SessionExerciseRow>(
      'SELECT * FROM session_exercises WHERE id = ? AND deleted_at IS NULL',
      [sessionExerciseId]
    );
    if (!row) {
      return null;
    }
    const timestamp = nowIso();
    await database.runAsync(
      `UPDATE session_exercises
       SET rest_seconds = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
      [normalized, timestamp, sessionExerciseId]
    );
    const updated = await database.getFirstAsync<SessionExerciseRow>(
      'SELECT * FROM session_exercises WHERE id = ?',
      [sessionExerciseId]
    );
    return updated ? mapSessionExerciseRow(updated) : null;
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

/** 进行中训练日志与关联训练计划的同步检查结果 */
export interface PlanSyncCheckResult {
  sessionId: string;
  planId: string;
  planUpdatedAt: string;
  /** 比较基线：max(会话 created_at, 上次同步时间) */
  baselineAt: string;
  needsSync: boolean;
}

interface PlanSyncMarker {
  sessionId: string;
  syncedPlanUpdatedAt: string;
}

function parsePlanSyncMarker(raw: string | null | undefined): PlanSyncMarker | null {
  if (raw == null || raw.trim() === '') {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed == null || typeof parsed !== 'object') {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const sessionId = typeof record.sessionId === 'string' ? record.sessionId : '';
    const syncedPlanUpdatedAt =
      typeof record.syncedPlanUpdatedAt === 'string'
        ? record.syncedPlanUpdatedAt
        : '';
    if (sessionId.length === 0 || syncedPlanUpdatedAt.length === 0) {
      return null;
    }
    return { sessionId, syncedPlanUpdatedAt };
  } catch {
    return null;
  }
}

function isTimestampLater(candidate: string, baseline: string): boolean {
  const candidateMs = Date.parse(candidate);
  const baselineMs = Date.parse(baseline);
  if (Number.isFinite(candidateMs) && Number.isFinite(baselineMs)) {
    return candidateMs > baselineMs;
  }
  return candidate > baseline;
}

function pickLaterTimestamp(left: string, right: string): string {
  return isTimestampLater(right, left) ? right : left;
}

async function findActiveSessionRowForSync(
  database: SQLiteDatabase,
  sessionId?: string
): Promise<SessionRow | null> {
  if (sessionId) {
    return database.getFirstAsync<SessionRow>(
      `SELECT * FROM workout_sessions
       WHERE id = ? AND status = 'active' AND deleted_at IS NULL`,
      [sessionId]
    );
  }
  return database.getFirstAsync<SessionRow>(
    `SELECT * FROM workout_sessions
     WHERE status = 'active' AND deleted_at IS NULL
     ORDER BY started_at DESC LIMIT 1`
  );
}

/**
 * 检查进行中训练日志关联的训练计划是否在开练后（或上次同步后）被修改。
 * 不传 sessionId 时取当前进行中会话；无关联计划 / 会话不存在 / 计划已删除时返回 null。
 */
export async function checkPlanUpdatedForActiveSession(
  sessionId?: string,
  db?: SQLiteDatabase
): Promise<PlanSyncCheckResult | null> {
  const database = db ?? (await getDatabase());
  const sessionRow = await findActiveSessionRowForSync(database, sessionId);
  if (!sessionRow || !sessionRow.plan_id) {
    return null;
  }
  const detail = await getPlanWithDetails(sessionRow.plan_id, database);
  if (!detail) {
    return null;
  }

  const marker = parsePlanSyncMarker(
    await getSetting(SETTING_KEYS.planSyncState, database)
  );
  let baselineAt = sessionRow.created_at;
  if (marker && marker.sessionId === sessionRow.id) {
    baselineAt = pickLaterTimestamp(baselineAt, marker.syncedPlanUpdatedAt);
  }
  const planUpdatedAt = detail.plan.updatedAt;
  return {
    sessionId: sessionRow.id,
    planId: detail.plan.id,
    planUpdatedAt,
    baselineAt,
    needsSync: isTimestampLater(planUpdatedAt, baselineAt),
  };
}

export interface ActiveSessionPlanSyncSummary {
  addedExercises: number;
  updatedExercises: number;
  removedExercises: number;
  addedSets: number;
  removedSets: number;
}

export interface ActiveSessionPlanSyncResult {
  session: WorkoutSession;
  sessionExercises: SessionExercise[];
  sets: WorkoutSet[];
  summary: ActiveSessionPlanSyncSummary;
  planUpdatedAt: string;
}

/**
 * 将进行中训练日志与修改后的训练计划安全合并（单事务）：
 * (a) 所有已完成组 100% 保留不动；
 * (b) 计划新增动作自动追加到末尾，按当前训练周类型生成预设组并做同次数重量继承；
 * (c) 已有动作更新 target_sets / target_reps / rest_seconds，仅增补或软删未完成正式组匹配新目标；
 * (d) 计划已删动作若 0 组完成则软删移除，已有完成组则保留。
 * 完成后写入本次同步标记；原训练计划模板不被本函数修改。
 */
export async function syncActiveSessionFromPlan(
  sessionId?: string,
  db?: SQLiteDatabase
): Promise<ActiveSessionPlanSyncResult | null> {
  const run = async (
    database: SQLiteDatabase
  ): Promise<ActiveSessionPlanSyncResult | null> => {
    const sessionRow = await findActiveSessionRowForSync(database, sessionId);
    if (!sessionRow || !sessionRow.plan_id) {
      return null;
    }
    const detail = await getPlanWithDetails(sessionRow.plan_id, database);
    if (!detail) {
      return null;
    }

    const timestamp = nowIso();
    const weekTypeId = sessionRow.week_type_id ?? WEEK_TYPE_IDS.plain;
    const summary: ActiveSessionPlanSyncSummary = {
      addedExercises: 0,
      updatedExercises: 0,
      removedExercises: 0,
      addedSets: 0,
      removedSets: 0,
    };

    const activeSessionExerciseRows = await database.getAllAsync<SessionExerciseRow>(
      `SELECT * FROM session_exercises
       WHERE session_id = ? AND deleted_at IS NULL
       ORDER BY position ASC, created_at ASC`,
      [sessionRow.id]
    );

    // 按 exercise_id 配对，兼容同一计划中重复动作条目
    const planItemQueueByExerciseId = new Map<string, PlanExerciseItem[]>();
    for (const item of detail.items) {
      const queue = planItemQueueByExerciseId.get(item.exercise.id) ?? [];
      queue.push(item);
      planItemQueueByExerciseId.set(item.exercise.id, queue);
    }

    const pairedSessionExerciseIds = new Set<string>();
    const pairedPlanItemIds = new Set<string>();
    let positionCursor = activeSessionExerciseRows.reduce(
      (max, row) => Math.max(max, row.position),
      0
    );
    let anySessionContentChanged = false;

    for (const sessionExercise of activeSessionExerciseRows) {
      const queue = planItemQueueByExerciseId.get(sessionExercise.exercise_id);
      const item = queue && queue.length > 0 ? queue.shift() : undefined;
      if (!item) {
        continue;
      }
      pairedSessionExerciseIds.add(sessionExercise.id);
      pairedPlanItemIds.add(item.planExercise.id);

      const target =
        item.targetsByWeekType[weekTypeId] ??
        item.targetsByWeekType[WEEK_TYPE_IDS.plain];
      const targetSets = target?.targetSets ?? null;
      const targetReps = target?.targetReps ?? null;
      const restSeconds = target?.restSeconds ?? null;
      let changed = false;

      if (
        sessionExercise.target_sets !== targetSets ||
        sessionExercise.target_reps !== targetReps ||
        sessionExercise.rest_seconds !== restSeconds
      ) {
        await database.runAsync(
          `UPDATE session_exercises
           SET target_sets = ?, target_reps = ?, rest_seconds = ?, updated_at = ?
           WHERE id = ? AND deleted_at IS NULL`,
          [targetSets, targetReps, restSeconds, timestamp, sessionExercise.id]
        );
        changed = true;
      }

      if (sessionExercise.target_reps !== targetReps) {
        // 只同步未完成正式组的目标次数；已完成组 100% 保留不动
        await database.runAsync(
          `UPDATE workout_sets
           SET target_reps = ?, updated_at = ?
           WHERE session_exercise_id = ?
             AND set_type = 'normal'
             AND is_completed = 0
             AND deleted_at IS NULL`,
          [targetReps, timestamp, sessionExercise.id]
        );
        changed = true;
      }

      if (targetSets != null && targetSets > 0) {
        const normalCountRow = await database.getFirstAsync<{ count: number }>(
          `SELECT COUNT(*) AS count FROM workout_sets
           WHERE session_exercise_id = ?
             AND set_type = 'normal'
             AND deleted_at IS NULL`,
          [sessionExercise.id]
        );
        let normalCount = normalCountRow?.count ?? 0;

        if (normalCount > targetSets) {
          const excessRows = await database.getAllAsync<{ id: string }>(
            `SELECT id FROM workout_sets
             WHERE session_exercise_id = ?
               AND set_type = 'normal'
               AND is_completed = 0
               AND deleted_at IS NULL
             ORDER BY set_index DESC
             LIMIT ?`,
            [sessionExercise.id, normalCount - targetSets]
          );
          for (const row of excessRows) {
            await database.runAsync(
              `UPDATE workout_sets
               SET deleted_at = ?, updated_at = ?
               WHERE id = ? AND deleted_at IS NULL`,
              [timestamp, timestamp, row.id]
            );
            summary.removedSets += 1;
            changed = true;
          }
        } else if (normalCount < targetSets) {
          const exercise =
            item.exercise ??
            (await getExerciseById(sessionExercise.exercise_id, database));
          const isUnilateral = exercise?.isUnilateral ?? false;
          const trackingType = exercise?.trackingType ?? 'weight_reps';
          const templateSetRow = await database.getFirstAsync<WorkoutSetRow>(
            `SELECT * FROM workout_sets
             WHERE session_exercise_id = ?
               AND set_type = 'normal'
               AND deleted_at IS NULL
             ORDER BY is_completed ASC, set_index DESC
             LIMIT 1`,
            [sessionExercise.id]
          );
          const templateSet = templateSetRow
            ? mapWorkoutSetRow(templateSetRow)
            : null;
          const inherited = await queryInheritedWeight(
            {
              exerciseId: sessionExercise.exercise_id,
              isUnilateral,
              weekTypeId,
              targetReps,
              excludeSessionId: sessionRow.id,
            },
            database
          );
          const lastSetIndexRow = await database.getFirstAsync<{
            last_index: number;
          }>(
            `SELECT COALESCE(MAX(set_index), 0) AS last_index
             FROM workout_sets
             WHERE session_id = ? AND exercise_id = ?`,
            [sessionRow.id, sessionExercise.exercise_id]
          );
          let setCursor = lastSetIndexRow?.last_index ?? 0;
          while (normalCount < targetSets) {
            const set = buildPrefilledSet({
              sessionId: sessionRow.id,
              sessionExerciseId: sessionExercise.id,
              exerciseId: sessionExercise.exercise_id,
              setIndex: setCursor + 1,
              setType: 'normal',
              targetReps,
              trackingType,
              isUnilateral,
              inheritedWeightKg:
                templateSet?.weightKg ?? inherited.weightKg,
              inheritedAssistWeightKg:
                templateSet?.assistWeightKg ?? inherited.assistWeightKg,
              timestamp,
            });
            await insertWorkoutSet(database, set);
            normalCount += 1;
            setCursor += 1;
            summary.addedSets += 1;
            changed = true;
          }
        }
      }

      if (changed) {
        summary.updatedExercises += 1;
        anySessionContentChanged = true;
      }
    }

    // (b) 计划新增动作：按计划顺序追加到末尾
    for (const item of detail.items) {
      if (pairedPlanItemIds.has(item.planExercise.id)) {
        continue;
      }
      const target =
        item.targetsByWeekType[weekTypeId] ??
        item.targetsByWeekType[WEEK_TYPE_IDS.plain];
      const targetSets = target?.targetSets ?? null;
      const targetReps = target?.targetReps ?? null;
      const restSeconds = target?.restSeconds ?? null;
      positionCursor += 1;
      const sessionExercise: SessionExercise = {
        id: newId(),
        sessionId: sessionRow.id,
        exerciseId: item.exercise.id,
        position: positionCursor,
        targetSets,
        targetReps,
        restSeconds,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
        serverSeq: 0,
      };
      await database.runAsync(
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
      summary.addedExercises += 1;
      anySessionContentChanged = true;

      const inherited = await queryInheritedWeight(
        {
          exerciseId: item.exercise.id,
          isUnilateral: item.exercise.isUnilateral,
          weekTypeId,
          targetReps,
          excludeSessionId: sessionRow.id,
        },
        database
      );
      const setCount = targetSets != null && targetSets > 0 ? targetSets : 0;
      for (let setIndex = 1; setIndex <= setCount; setIndex += 1) {
        const set = buildPrefilledSet({
          sessionId: sessionRow.id,
          sessionExerciseId: sessionExercise.id,
          exerciseId: item.exercise.id,
          setIndex,
          setType: 'normal',
          targetReps,
          trackingType: item.exercise.trackingType,
          isUnilateral: item.exercise.isUnilateral,
          inheritedWeightKg: inherited.weightKg,
          inheritedAssistWeightKg: inherited.assistWeightKg,
          timestamp,
        });
        await insertWorkoutSet(database, set);
        summary.addedSets += 1;
      }
    }

    // (d) 计划已删动作：跳过用户手动临时加的动作；其余若 0 组完成则软删移除，已有完成组则保留
    const adhocExerciseIdSet = new Set(
      await getActiveAdhocExerciseIds(database)
    );
    for (const sessionExercise of activeSessionExerciseRows) {
      if (pairedSessionExerciseIds.has(sessionExercise.id)) {
        continue;
      }
      if (adhocExerciseIdSet.has(sessionExercise.id)) {
        continue;
      }
      const completedRow = await database.getFirstAsync<{ count: number }>(
        `SELECT COUNT(*) AS count FROM workout_sets
         WHERE session_exercise_id = ?
           AND is_completed = 1
           AND deleted_at IS NULL`,
        [sessionExercise.id]
      );
      if ((completedRow?.count ?? 0) > 0) {
        continue;
      }
      await database.runAsync(
        `UPDATE session_exercises
         SET deleted_at = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
        [timestamp, timestamp, sessionExercise.id]
      );
      await database.runAsync(
        `UPDATE workout_sets
         SET deleted_at = ?, updated_at = ?
         WHERE session_exercise_id = ? AND deleted_at IS NULL`,
        [timestamp, timestamp, sessionExercise.id]
      );
      summary.removedExercises += 1;
      anySessionContentChanged = true;
    }

    if (anySessionContentChanged) {
      await database.runAsync(
        `UPDATE workout_sessions SET updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
        [timestamp, sessionRow.id]
      );
    }

    await setSetting(
      SETTING_KEYS.planSyncState,
      JSON.stringify({
        sessionId: sessionRow.id,
        syncedPlanUpdatedAt: detail.plan.updatedAt,
      }),
      database
    );

    const updatedSessionRow = await database.getFirstAsync<SessionRow>(
      'SELECT * FROM workout_sessions WHERE id = ?',
      [sessionRow.id]
    );
    if (!updatedSessionRow) {
      return null;
    }
    const [sessionExercises, sets] = await Promise.all([
      listSessionExercises(sessionRow.id, database),
      listSetsBySession(sessionRow.id, database),
    ]);
    return {
      session: mapSessionRow(updatedSessionRow),
      sessionExercises,
      sets,
      summary,
      planUpdatedAt: detail.plan.updatedAt,
    };
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

export interface StartSessionFromPlanInput {
  planId: string;
  weekTypeId: string;
  phaseId?: string | null;
  localDate?: string;
}

export interface StartSessionFromPlanResult {
  session: WorkoutSession;
  sessionExercises: SessionExercise[];
  sets: WorkoutSet[];
  /** 本次自动折叠进「本次不做」的动作快照 id（上次训练 0 组完成且已后置） */
  autoSkippedExerciseIds: string[];
}

interface LastCompletedExerciseCountRow {
  exercise_id: string;
  completed_count: number;
}

/**
 * 读取同一训练计划最近一次已完成训练日志中，各动作快照的已完成训练组数量，
 * 按 (plan_id, week_type_id) 查询同一训练计划与同一训练周类型最近一次已完成训练日志，
 * 返回「上次未练（0 组完成）」的动作 id 集合。
 *
 * 周期记忆隔离：力量周、耐力周、减载周互不串场；首次进入某周类型默认全激活；
 * 若某周上次未练动作本次点击恢复并练完，下次该周自动重新激活；绝不修改模板（ADR 0001）。
 * 边界保护：只有当该次历史训练日志中至少有 1 个动作完成了至少 1 组，且确实存在
 * 0 组完成的动作时才返回非空集合；全部 0 组时返回空集合，避免把今日动作清单清空。
 * 注意：完成训练时会软删除 0 组动作的当日快照，因此这里必须包含已软删除的
 * session_exercises 行，才能识别出上次未练的动作。
 */
async function findLastUnworkedExerciseIdsForPlan(
  planId: string,
  weekTypeId: string,
  database: SQLiteDatabase
): Promise<Set<string>> {
  const lastSessionRow = await database.getFirstAsync<{ id: string }>(
    `SELECT id FROM workout_sessions
     WHERE plan_id = ?
       AND COALESCE(week_type_id, ?) = ?
       AND status = 'done'
       AND deleted_at IS NULL
     ORDER BY COALESCE(ended_at, started_at) DESC, started_at DESC
     LIMIT 1`,
    [planId, WEEK_TYPE_IDS.plain, weekTypeId]
  );
  if (!lastSessionRow) {
    return new Set();
  }

  const rows = await database.getAllAsync<LastCompletedExerciseCountRow>(
    `SELECT se.exercise_id AS exercise_id,
            COUNT(ws.id) AS completed_count
     FROM session_exercises se
     LEFT JOIN workout_sets ws
       ON ws.session_exercise_id = se.id
      AND ws.is_completed = 1
      AND ws.deleted_at IS NULL
     WHERE se.session_id = ?
     GROUP BY se.id, se.exercise_id`,
    [lastSessionRow.id]
  );

  let hasAnyCompleted = false;
  const unworkedExerciseIds = new Set<string>();
  const workedExerciseIds = new Set<string>();
  for (const row of rows) {
    if ((row.completed_count ?? 0) > 0) {
      hasAnyCompleted = true;
      workedExerciseIds.add(row.exercise_id);
    } else {
      unworkedExerciseIds.add(row.exercise_id);
    }
  }
  if (!hasAnyCompleted || unworkedExerciseIds.size === 0) {
    return new Set();
  }
  for (const workedExerciseId of workedExerciseIds) {
    unworkedExerciseIds.delete(workedExerciseId);
  }
  return unworkedExerciseIds;
}

function buildPrefilledSet(input: {
  sessionId: string;
  sessionExerciseId: string;
  exerciseId: string;
  setIndex: number;
  setType: 'normal';
  targetReps: number | null;
  trackingType: 'weight_reps' | 'duration' | 'assist_reps';
  isUnilateral: boolean;
  inheritedWeightKg: number | null;
  inheritedAssistWeightKg: number | null;
  timestamp: string;
}): WorkoutSet {
  return {
    id: newId(),
    sessionId: input.sessionId,
    sessionExerciseId: input.sessionExerciseId,
    exerciseId: input.exerciseId,
    setIndex: input.setIndex,
    setType: input.setType,
    targetReps: input.targetReps,
    weightKg: input.inheritedWeightKg,
    reps: input.trackingType === 'duration' ? null : input.targetReps,
    durationSeconds: input.trackingType === 'duration' ? input.targetReps : null,
    assistWeightKg: input.inheritedAssistWeightKg,
    repsLeft:
      input.trackingType === 'duration'
        ? null
        : input.isUnilateral
          ? input.targetReps
          : null,
    repsRight:
      input.trackingType === 'duration'
        ? null
        : input.isUnilateral
          ? input.targetReps
          : null,
    isCompleted: false,
    completedAt: null,
    createdAt: input.timestamp,
    updatedAt: input.timestamp,
    deletedAt: null,
    serverSeq: 0,
  };
}

async function insertWorkoutSet(database: SQLiteDatabase, set: WorkoutSet): Promise<void> {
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
}

/** 读取训练日志实际套用的训练周类型；为空时回落到内置 plain */
async function resolveSessionWeekTypeId(
  sessionId: string,
  db: SQLiteDatabase
): Promise<string> {
  const row = await db.getFirstAsync<{ week_type_id: string | null }>(
    'SELECT week_type_id FROM workout_sessions WHERE id = ?',
    [sessionId]
  );
  return row?.week_type_id ?? WEEK_TYPE_IDS.plain;
}

/**
 * 按训练计划开练（ADR 0001:15）：单事务内读取训练计划详情与训练周类型，
 * 创建训练日志、按 position 顺序插入当日动作快照，并按「同 (动作, 训练周类型) + 同目标次数」
 * 继承历史重量，为每个动作生成 targetSets 条预填组次的未完成正式组。
 * 所有读取都复用同一连接，不再开启嵌套事务。
 */
export async function startSessionFromPlan(
  input: StartSessionFromPlanInput,
  db?: SQLiteDatabase
): Promise<StartSessionFromPlanResult> {
  const run = async (database: SQLiteDatabase): Promise<StartSessionFromPlanResult> => {
    const detail = await getPlanWithDetails(input.planId, database);
    if (!detail) {
      throw new Error(`训练计划不存在：${input.planId}`);
    }

    const weekType = await getWeekTypeById(input.weekTypeId, database);
    if (!weekType) {
      throw new Error(`训练周类型不存在：${input.weekTypeId}`);
    }

    const phaseId =
      input.phaseId !== undefined ? input.phaseId : await getActivePhaseId(database);
    const timestamp = nowIso();
    const session: WorkoutSession = {
      id: newId(),
      planId: detail.plan.id,
      weekTypeId: weekType.id,
      phaseId: phaseId ?? null,
      title: detail.plan.name,
      status: 'active',
      localDate: input.localDate ?? toLocalDate(),
      startedAt: timestamp,
      endedAt: null,
      note: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
      serverSeq: 0,
    };

    await database.runAsync(
      `INSERT INTO workout_sessions (
         id, plan_id, week_type_id, phase_id, title, status, local_date,
         started_at, ended_at, note, created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL, 0)`,
      [
        session.id,
        session.planId,
        session.weekTypeId,
        session.phaseId,
        session.title,
        session.status,
        session.localDate,
        session.startedAt,
        session.createdAt,
        session.updatedAt,
      ]
    );

    // 按 (plan_id, week_type_id) 隔离周期记忆：仅参考同一周类型上次未练的动作，
    // 后置并标记自动折叠；只影响本次 session_exercises，绝不修改模板（ADR 0001）。
    const lastUnworkedExerciseIds = await findLastUnworkedExerciseIdsForPlan(
      detail.plan.id,
      weekType.id,
      database
    );
    const orderedItems =
      lastUnworkedExerciseIds.size > 0
        ? [
            ...detail.items.filter(
              (item) => !lastUnworkedExerciseIds.has(item.exercise.id)
            ),
            ...detail.items.filter((item) =>
              lastUnworkedExerciseIds.has(item.exercise.id)
            ),
          ]
        : detail.items;

    const sessionExercises: SessionExercise[] = [];
    const sets: WorkoutSet[] = [];
    const autoSkippedExerciseIds: string[] = [];

    for (let index = 0; index < orderedItems.length; index += 1) {
      const item = orderedItems[index];
      const target =
        item.targetsByWeekType[weekType.id] ?? item.targetsByWeekType[WEEK_TYPE_IDS.plain];
      const targetSets = target?.targetSets ?? null;
      const targetReps = target?.targetReps ?? null;
      // 只写训练计划目标里的覆盖值；未设置时留 null，由 workoutStore 按
      // 「当次目标覆盖 → 动作默认 → 训练周类型默认 → 120s」四级优先级回退，
      // 不把 weekType.defaultRestSeconds 提前烤死进当日快照。
      const restSeconds = target?.restSeconds ?? null;

      const sessionExercise: SessionExercise = {
        id: newId(),
        sessionId: session.id,
        exerciseId: item.exercise.id,
        position: index + 1,
        targetSets,
        targetReps,
        restSeconds,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
        serverSeq: 0,
      };
      await database.runAsync(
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
      sessionExercises.push(sessionExercise);
      if (lastUnworkedExerciseIds.has(item.exercise.id)) {
        autoSkippedExerciseIds.push(sessionExercise.id);
      }

      const inherited = await queryInheritedWeight(
        {
          exerciseId: item.exercise.id,
          isUnilateral: item.exercise.isUnilateral,
          weekTypeId: weekType.id,
          targetReps,
          excludeSessionId: session.id,
        },
        database
      );

      const setCount = targetSets != null && targetSets > 0 ? targetSets : 0;
      for (let setIndex = 1; setIndex <= setCount; setIndex += 1) {
        const set = buildPrefilledSet({
          sessionId: session.id,
          sessionExerciseId: sessionExercise.id,
          exerciseId: item.exercise.id,
          setIndex,
          setType: 'normal',
          targetReps,
          trackingType: item.exercise.trackingType,
          isUnilateral: item.exercise.isUnilateral,
          inheritedWeightKg: inherited.weightKg,
          inheritedAssistWeightKg: inherited.assistWeightKg,
          timestamp,
        });
        await insertWorkoutSet(database, set);
        sets.push(set);
      }
    }

    return { session, sessionExercises, sets, autoSkippedExerciseIds };
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}
