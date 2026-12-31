import type { SQLiteDatabase } from 'expo-sqlite';

import {
  formatLastPerformance,
  isSessionCompletedAsPlanned,
  type SetCompletionInfo,
} from '../../domain/plan';
import type {
  Exercise,
  ExerciseInheritanceContext,
  ExerciseTrackingInfo,
  WorkoutSet,
} from '../../types/domain';
import { getDatabase } from '../database';
import { WEEK_TYPE_IDS } from '../schema';
import { mapWorkoutSetRow, type WorkoutSetRow } from './setRepo';

/** 继承与「其他训练周类型提示」需要的动作信息 */
export type InheritanceExercise = Pick<
  ExerciseTrackingInfo,
  'trackingType' | 'isUnilateral'
>;

/** 同次数重量继承查询的入参 */
export interface QueryInheritedWeightInput {
  exerciseId: string;
  isUnilateral: boolean;
  weekTypeId: string;
  targetReps: number | null;
  excludeSessionId?: string;
}

export interface InheritedWeightResult {
  /** 最近一场同目标次数已完成正式组的最大负重；无记录为 null */
  weightKg: number | null;
  /** 助力 × 次数动作的继承助力重量；无记录为 null */
  assistWeightKg: number | null;
}

/** 其他训练周类型灰字提示查询的入参 */
export interface QueryOtherWeekTypeHintInput {
  exerciseId?: string;
  exercise: InheritanceExercise;
  weekTypeId: string;
  excludeSessionId?: string;
}

/** 开练时单动作重量继承上下文的入参 */
export interface ExerciseInheritanceContextInput extends QueryOtherWeekTypeHintInput {
  exerciseId?: string;
  targetReps: number | null;
}

interface InheritedWeightRow {
  weight_kg: number | null;
  assist_weight_kg: number | null;
}

interface InheritedSessionRow {
  session_id: string;
}

interface OtherWeekTypeSessionRow {
  session_id: string;
  week_type_name: string | null;
}

interface OtherWeekTypeSetRow extends WorkoutSetRow {
  session_target_reps: number | null;
}

interface SessionExerciseContextRow {
  id: string;
  session_id: string;
  target_sets: number | null;
  target_reps: number | null;
  session_ended_at: string | null;
  session_started_at: string;
}

/** 最近 2 次已完成训练日志里的动作快照与训练组 */
interface RecentSessionExerciseBlock {
  sessionId: string;
  targetSets: number | null;
  targetReps: number | null;
  sets: WorkoutSet[];
}

/** 非计时动作的负重：负重 × 次数取 weight_kg，助力 × 次数取 assist_weight_kg */
function workingWeightOfSet(
  set: WorkoutSet,
  trackingType: ExerciseTrackingInfo['trackingType']
): number | null {
  if (trackingType === 'duration') {
    return null;
  }
  return trackingType === 'assist_reps' ? set.assistWeightKg : set.weightKg;
}

function isCompletedNormalSet(set: WorkoutSet): boolean {
  return !set.deletedAt && set.isCompleted && set.setType === 'normal';
}

/** 一组内「最高负重」：历史摘要用最高重量；计时动作恒为空 */
function maxWeightOfCompletedNormal(
  sets: readonly WorkoutSet[],
  trackingType: ExerciseTrackingInfo['trackingType']
): number | null {
  let max: number | null = null;
  for (const set of sets) {
    if (!isCompletedNormalSet(set)) {
      continue;
    }
    const weight = workingWeightOfSet(set, trackingType);
    if (weight != null && (max == null || weight > max)) {
      max = weight;
    }
  }
  return max;
}

/**
 * 同次数重量继承（ADR 0001:16，方案 A 同场最大重量继承）：
 * 在已完成的训练日志里，先定位同一 (动作, 训练周类型) 下最近一场包含「同目标次数」已完成正式组的训练日志，
 * 再在该场内取 MAX(weight_kg)（负重取最大，含 0 自重）与 MIN(assist_weight_kg)（助力取最小）。
 * 正式组 = set_type='normal'、is_completed=1、未软删除；训练周类型为空按内置 plain 处理；
 * 单侧动作优先按左右侧次数匹配（两侧都等于目标次数），未分侧填写时回落到 reps。
 * targetReps 为空时直接返回空结果，不查库。
 */
export async function queryInheritedWeight(
  input: QueryInheritedWeightInput,
  db?: SQLiteDatabase
): Promise<InheritedWeightResult> {
  if (input.targetReps == null) {
    return { weightKg: null, assistWeightKg: null };
  }

  const database = db ?? (await getDatabase());
  const repsParams: (string | number)[] = [];
  let repsClause: string;
  if (input.isUnilateral) {
    repsClause = `(
      ((ws.reps_left IS NOT NULL OR ws.reps_right IS NOT NULL)
        AND ws.reps_left = ? AND ws.reps_right = ?)
      OR (ws.reps_left IS NULL AND ws.reps_right IS NULL AND ws.reps = ?)
    )`;
    repsParams.push(input.targetReps, input.targetReps, input.targetReps);
  } else {
    repsClause = 'ws.reps = ?';
    repsParams.push(input.targetReps);
  }

  let excludeClause = '';
  if (input.excludeSessionId != null) {
    excludeClause = ' AND s.id != ?';
  }

  const sessionParams: (string | number)[] = [
    input.exerciseId,
    WEEK_TYPE_IDS.plain,
    input.weekTypeId,
    ...repsParams,
  ];
  if (input.excludeSessionId != null) {
    sessionParams.push(input.excludeSessionId);
  }

  const sessionRow = await database.getFirstAsync<InheritedSessionRow>(
    `SELECT s.id AS session_id
     FROM workout_sets ws
     JOIN workout_sessions s ON s.id = ws.session_id
     WHERE ws.exercise_id = ?
       AND ws.set_type = 'normal'
       AND ws.is_completed = 1
       AND ws.deleted_at IS NULL
       AND s.status = 'done'
       AND s.deleted_at IS NULL
       AND COALESCE(s.week_type_id, ?) = ?
       AND ${repsClause}${excludeClause}
     ORDER BY COALESCE(s.ended_at, s.started_at) DESC, ws.completed_at DESC, ws.updated_at DESC
     LIMIT 1`,
    sessionParams
  );

  if (!sessionRow) {
    return { weightKg: null, assistWeightKg: null };
  }

  const aggregateRows = await database.getAllAsync<InheritedWeightRow>(
    `SELECT MAX(ws.weight_kg) AS weight_kg,
            MIN(ws.assist_weight_kg) AS assist_weight_kg
     FROM workout_sets ws
     WHERE ws.session_id = ?
       AND ws.exercise_id = ?
       AND ws.set_type = 'normal'
       AND ws.is_completed = 1
       AND ws.deleted_at IS NULL
       AND ${repsClause}`,
    [sessionRow.session_id, input.exerciseId, ...repsParams]
  );

  const row = aggregateRows[0];
  if (!row) {
    return { weightKg: null, assistWeightKg: null };
  }
  return {
    weightKg: row.weight_kg ?? null,
    assistWeightKg: row.assist_weight_kg ?? null,
  };
}

interface RepresentativeCandidate {
  set: WorkoutSet;
  sessionTargetReps: number | null;
  order: number;
}

/** 从最近一场已完成训练日志的已完成正式组中选出代表组（优先达标组，避免尾组力竭拉低参考） */
function pickRepresentativeSet(
  rows: readonly OtherWeekTypeSetRow[],
  trackingType: ExerciseTrackingInfo['trackingType'],
  isUnilateral: boolean
): WorkoutSet {
  const candidates: RepresentativeCandidate[] = rows.map((row, order) => ({
    set: mapWorkoutSetRow(row),
    sessionTargetReps: row.session_target_reps,
    order,
  }));

  if (trackingType === 'duration') {
    return candidates.reduce((best, item) => {
      const bestDuration = best.set.durationSeconds ?? -Infinity;
      const duration = item.set.durationSeconds ?? -Infinity;
      return duration >= bestDuration ? item : best;
    }).set;
  }

  const effectiveRepsOf = (item: RepresentativeCandidate): number | null => {
    const { set } = item;
    return isUnilateral && (set.repsLeft != null || set.repsRight != null)
      ? Math.max(set.repsLeft ?? 0, set.repsRight ?? 0)
      : set.reps;
  };

  const reachesTarget = (item: RepresentativeCandidate): boolean => {
    const { set, sessionTargetReps } = item;
    const target = set.targetReps ?? sessionTargetReps;
    if (target == null || target <= 0) {
      return false;
    }
    if (isUnilateral && set.repsLeft != null && set.repsRight != null) {
      return set.repsLeft >= target && set.repsRight >= target;
    }
    const reps = effectiveRepsOf(item);
    return reps != null && reps >= target;
  };

  const metTargets = candidates.filter(reachesTarget);
  const pool = metTargets.length > 0 ? metTargets : candidates;

  return pool.reduce((best, item) => {
    if (trackingType === 'assist_reps') {
      const bestAssist = best.set.assistWeightKg ?? Infinity;
      const assist = item.set.assistWeightKg ?? Infinity;
      if (assist !== bestAssist) {
        return assist < bestAssist ? item : best;
      }
    } else {
      const bestWeight = best.set.weightKg ?? -Infinity;
      const weight = item.set.weightKg ?? -Infinity;
      if (weight !== bestWeight) {
        return weight > bestWeight ? item : best;
      }
    }
    const bestReps = effectiveRepsOf(best) ?? -Infinity;
    const reps = effectiveRepsOf(item) ?? -Infinity;
    if (reps !== bestReps) {
      return reps > bestReps ? item : best;
    }
    return item.order > best.order ? item : best;
  }).set;
}

/**
 * 其他训练周类型最近记录的灰字提示（ADR 0001:16）：
 * 先定位 `COALESCE(s.week_type_id, plain) != ?` 最近一场已完成训练日志，再从该场全部已完成
 * 正式组中选代表组（优先达标组，再按强度 / 最高次数择优，避免尾组力竭拉低参考），格式化返回
 * `其他周类型最近：力量周 5次 @ 80kg`（助力 / 计时对应文案）；负重 × 次数且负重为 0
 * 时返回 `其他周类型最近：力量周 5次 · 自重`，不显示 `@ 0kg`；无记录返回 null。
 */
export async function queryOtherWeekTypeHint(
  input: QueryOtherWeekTypeHintInput,
  db?: SQLiteDatabase
): Promise<string | null> {
  const database = db ?? (await getDatabase());
  const exerciseId =
    input.exerciseId ?? (input.exercise as Partial<Pick<Exercise, 'id'>>).id;
  if (!exerciseId) {
    return null;
  }

  const params: (string | number)[] = [exerciseId, WEEK_TYPE_IDS.plain, input.weekTypeId];
  let excludeClause = '';
  if (input.excludeSessionId != null) {
    excludeClause = ' AND s.id != ?';
    params.push(input.excludeSessionId);
  }

  const sessionRow = await database.getFirstAsync<OtherWeekTypeSessionRow>(
    `SELECT s.id AS session_id, wt.name AS week_type_name
     FROM workout_sets ws
     JOIN workout_sessions s ON s.id = ws.session_id
     LEFT JOIN week_types wt ON wt.id = s.week_type_id
     WHERE ws.exercise_id = ?
       AND ws.set_type = 'normal'
       AND ws.is_completed = 1
       AND ws.deleted_at IS NULL
       AND s.status = 'done'
       AND s.deleted_at IS NULL
       AND COALESCE(s.week_type_id, ?) != ?${excludeClause}
     ORDER BY COALESCE(s.ended_at, s.started_at) DESC, ws.completed_at DESC, ws.updated_at DESC
     LIMIT 1`,
    params
  );

  if (!sessionRow) {
    return null;
  }

  const rows = await database.getAllAsync<OtherWeekTypeSetRow>(
    `SELECT ws.*, se.target_reps AS session_target_reps
     FROM workout_sets ws
     LEFT JOIN session_exercises se ON se.id = ws.session_exercise_id
     WHERE ws.session_id = ?
       AND ws.exercise_id = ?
       AND ws.set_type = 'normal'
       AND ws.is_completed = 1
       AND ws.deleted_at IS NULL
     ORDER BY ws.set_index ASC, ws.completed_at ASC`,
    [sessionRow.session_id, exerciseId]
  );
  if (rows.length === 0) {
    return null;
  }

  const { trackingType, isUnilateral } = input.exercise;
  const set = pickRepresentativeSet(rows, trackingType, isUnilateral);
  const weekTypeName = sessionRow.week_type_name ?? '不分周';

  if (input.exercise.trackingType === 'duration') {
    return `其他周类型最近：${weekTypeName} ${set.durationSeconds ?? 0}s`;
  }

  const isAssist = input.exercise.trackingType === 'assist_reps';
  const weight = isAssist ? set.assistWeightKg : set.weightKg;
  const effectiveReps =
    input.exercise.isUnilateral &&
    (set.repsLeft != null || set.repsRight != null)
      ? Math.max(set.repsLeft ?? 0, set.repsRight ?? 0)
      : set.reps;
  const repsPart = effectiveReps == null ? '' : `${effectiveReps}次 `;
  if (!isAssist && weight === 0) {
    return `其他周类型最近：${weekTypeName} ${repsPart}· 自重`;
  }
  const weightPart = weight == null ? '空' : `${weight}kg`;
  const weightLabel = isAssist ? `助力${weightPart}` : weightPart;
  return `其他周类型最近：${weekTypeName} ${repsPart}@ ${weightLabel}`;
}

async function loadRecentSessionExercises(
  database: SQLiteDatabase,
  exerciseId: string,
  weekTypeId: string,
  excludeSessionId?: string
): Promise<RecentSessionExerciseBlock[]> {
  const params: (string | number)[] = [exerciseId, WEEK_TYPE_IDS.plain, weekTypeId];
  let excludeClause = '';
  if (excludeSessionId != null) {
    excludeClause = ' AND s.id != ?';
    params.push(excludeSessionId);
  }

  const rows = await database.getAllAsync<SessionExerciseContextRow>(
    `SELECT se.id, se.session_id, se.target_sets, se.target_reps,
            s.ended_at AS session_ended_at,
            s.started_at AS session_started_at
     FROM session_exercises se
     JOIN workout_sessions s ON s.id = se.session_id
     WHERE se.exercise_id = ?
       AND se.deleted_at IS NULL
       AND s.status = 'done'
       AND s.deleted_at IS NULL
       AND EXISTS (
         SELECT 1 FROM workout_sets ws
         WHERE ws.session_exercise_id = se.id
           AND ws.session_id = se.session_id
           AND ws.deleted_at IS NULL
           AND ws.is_completed = 1
       )
       AND COALESCE(s.week_type_id, ?) = ?${excludeClause}
     ORDER BY s.started_at DESC, s.ended_at DESC
     LIMIT 2`,
    params
  );

  const blocks: RecentSessionExerciseBlock[] = [];
  for (const row of rows) {
    const setRows = await database.getAllAsync<WorkoutSetRow>(
      `SELECT * FROM workout_sets
       WHERE session_exercise_id = ? AND deleted_at IS NULL
       ORDER BY set_index ASC, created_at ASC`,
      [row.id]
    );
    blocks.push({
      sessionId: row.session_id,
      targetSets: row.target_sets,
      targetReps: row.target_reps,
      sets: setRows.map(mapWorkoutSetRow),
    });
  }
  return blocks;
}

function toCompletionInfo(set: WorkoutSet): SetCompletionInfo {
  return {
    setType: set.setType,
    isCompleted: set.isCompleted,
    deletedAt: set.deletedAt,
    reps: set.reps,
    repsLeft: set.repsLeft,
    repsRight: set.repsRight,
    durationSeconds: set.durationSeconds,
  };
}

/**
 * 开练时单动作的重量继承上下文：
 * 1. queryInheritedWeight 取同 (动作, 训练周类型) + 同目标次数的最近重量；
 * 2. 两者皆空时才查 queryOtherWeekTypeHint；
 * 3. 查同 (动作, 训练周类型) 最近 2 次已完成训练日志的动作快照与训练组，
 *    结合 src/domain/plan.ts 计算上次实际执行文案、是否按计划完成与最近两次负重。
 */
export async function getExerciseSessionContext(
  input: ExerciseInheritanceContextInput,
  db?: SQLiteDatabase
): Promise<ExerciseInheritanceContext> {
  const database = db ?? (await getDatabase());
  const exerciseId = input.exerciseId ?? (input.exercise as Partial<Pick<Exercise, 'id'>>).id ?? '';

  const inherited = await queryInheritedWeight(
    {
      exerciseId,
      isUnilateral: input.exercise.isUnilateral,
      weekTypeId: input.weekTypeId,
      targetReps: input.targetReps,
      excludeSessionId: input.excludeSessionId,
    },
    database
  );

  let otherWeekTypeHint: string | null = null;
  if (inherited.weightKg == null && inherited.assistWeightKg == null) {
    otherWeekTypeHint = await queryOtherWeekTypeHint(
      { ...input, exerciseId },
      database
    );
  }

  const blocks = await loadRecentSessionExercises(
    database,
    exerciseId,
    input.weekTypeId,
    input.excludeSessionId
  );

  let lastPerformanceText: string | null = null;
  for (const block of blocks) {
    const text = formatLastPerformance(block.sets, {
      trackingType: input.exercise.trackingType,
      isUnilateral: input.exercise.isUnilateral,
    });
    if (text != null) {
      lastPerformanceText = text;
      break;
    }
  }

  const latestBlock = blocks[0];
  let completedAsPlanned = false;
  let lastWorkingWeightKg: number | null = null;
  if (latestBlock) {
    completedAsPlanned = isSessionCompletedAsPlanned({
      targetSets: latestBlock.targetSets,
      targetReps: latestBlock.targetReps,
      normalSets: latestBlock.sets.map(toCompletionInfo),
      trackingType: input.exercise.trackingType,
      isUnilateral: input.exercise.isUnilateral,
    });
    lastWorkingWeightKg = maxWeightOfCompletedNormal(latestBlock.sets, input.exercise.trackingType);
  }
  const previousSessionWeightKg = blocks[1]
    ? maxWeightOfCompletedNormal(blocks[1].sets, input.exercise.trackingType)
    : null;

  return {
    exerciseId,
    weekTypeId: input.weekTypeId,
    targetReps: input.targetReps,
    trackingType: input.exercise.trackingType,
    inheritedWeightKg: inherited.weightKg,
    inheritedAssistWeightKg: inherited.assistWeightKg,
    otherWeekTypeHint,
    lastPerformanceText,
    completedAsPlanned,
    lastWorkingWeightKg,
    previousSessionWeightKg,
  };
}
