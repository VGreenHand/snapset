import type { SQLiteDatabase } from 'expo-sqlite';

import {
  rankMuscleGroups,
  type ExerciseHistoryRow,
  type ExercisePRs,
  type RepMaxWeightPR,
} from '../../domain/stats';
import type { Exercise, SessionStatus, SetType } from '../../types/domain';
import { mapExerciseRow, type ExerciseRow } from './exerciseRepo';

/**
 * 统计 / 训练日历 / 单动作历史与 PR 的 Repository 层。
 * - 总容量口径与 src/domain/workout.ts 的 calculateSetVolume / getSetTotalReps 严格一致：
 *   Σ(weight_kg × 次数)，单侧动作优先左右侧次数之和、未分侧时 2 × reps；
 *   热身组（set_type != 'normal'）、未完成组（is_completed != 1）、软删除组（deleted_at 非空）一律排除；
 * - 计时动作只累计 duration_seconds，助力 × 次数动作不混入负重容量；
 * - 训练日历按月聚合走单条 SQL GROUP BY s.local_date，严禁 N+1。
 */

export interface MonthlyCalendarDay {
  localDate: string;
  /** 当天未删除训练日志数（含进行中与已完成） */
  sessionCount: number;
  /** 当天正式组数（已完成、未软删除、非热身组） */
  workingSetCount: number;
  /** 当天总容量 kg（仅负重 × 次数正式组） */
  totalVolumeKg: number;
  /** 当天总计时秒数（仅计时正式组） */
  totalDurationSeconds: number;
  /** 当天训练计划名（空白开练回落「空白训练」），去重 */
  summaryTitles: string[];
  /** 当天主要训练部位：按正式组数降序去重；当日仅有已完成热身组时回退取已完成组涉及动作的肌群 */
  mainMuscleGroups: string[];
}

export interface DaySessionSummary {
  sessionId: string;
  /** 展示标题：计划名快照或「空白训练」 */
  title: string;
  /** 关联训练计划名；空白开练为 null */
  planName: string | null;
  weekTypeName: string;
  localDate: string;
  startedAt: string;
  endedAt: string | null;
  status: SessionStatus;
  workingSetCount: number;
  totalVolumeKg: number;
  totalDurationSeconds: number;
  /** 核心动作名列表：按快照 position 排序去重 */
  exerciseNames: string[];
  /** 该场训练主要训练部位：按正式组数降序去重；仅有已完成热身组时回退取已完成组涉及动作的肌群 */
  mainMuscleGroups: string[];
}

export interface ExerciseWithPRSummary {
  exercise: Exercise;
  prs: ExercisePRs;
  /** 历史正式组数（已完成、未软删除、非热身组） */
  workingSetCount: number;
  /** 最近一次有已完成训练组的本地日期；无记录为 null */
  lastTrainedLocalDate: string | null;
}

/** 正式组过滤条件：训练组未软删除、已完成、非热身组 */
const WORKING_SET_FILTER_SQL = `ws.deleted_at IS NULL AND ws.is_completed = 1 AND ws.set_type = 'normal'`;

/** 单组总次数 SQL：与 src/domain/workout.ts 的 getSetTotalReps 一致（单侧优先左右侧之和，否则 2 × reps） */
const SET_TOTAL_REPS_SQL = `(
  CASE WHEN e.is_unilateral = 1 THEN
    CASE WHEN ws.reps_left IS NOT NULL OR ws.reps_right IS NOT NULL
      THEN COALESCE(ws.reps_left, 0) + COALESCE(ws.reps_right, 0)
      ELSE 2 * COALESCE(ws.reps, 0)
    END
  ELSE COALESCE(ws.reps, 0)
  END
)`;

/** 单组容量 SQL：仅负重 × 次数计入，其余记录方式恒为 0（与 calculateSetVolume 一致，逐组保留 2 位小数） */
const SET_VOLUME_SQL = `CASE WHEN e.tracking_type = 'weight_reps'
  THEN ROUND(COALESCE(ws.weight_kg, 0) * ${SET_TOTAL_REPS_SQL}, 2)
  ELSE 0 END`;

/** 单组计时 SQL：仅计时动作计入，绝不混入容量 */
const SET_DURATION_SQL = `CASE WHEN e.tracking_type = 'duration'
  THEN COALESCE(ws.duration_seconds, 0)
  ELSE 0 END`;

/**
 * 单组「次数」口径 SQL（图表 / PR 用，单侧动作为每侧次数）：
 * 与 src/domain/stats.ts 的 getSetWorkingReps 完全一致：
 * 单侧动作且填了左右侧次数时优先取左右侧较大值，否则取 reps。
 */
const WORKING_REPS_SQL = `(
  CASE
    WHEN e.is_unilateral = 1 AND (ws.reps_left IS NOT NULL OR ws.reps_right IS NOT NULL)
      THEN MAX(COALESCE(ws.reps_left, 0), COALESCE(ws.reps_right, 0))
    WHEN ws.reps IS NOT NULL THEN ws.reps
    ELSE NULL
  END
)`;

/** 历史时间顺序 tie-break SQL：与 compareRowsChronologically 一致 */
const CHRONO_ORDER_SQL = `s.local_date ASC, COALESCE(s.started_at, '') ASC, s.id ASC, ws.set_index ASC, COALESCE(ws.created_at, '') ASC, ws.id ASC`;

interface ExerciseUsageSqlRow {
  exercise_id: string;
  working_set_count: number;
  last_trained_local_date: string | null;
}

interface SingleSetPRSqlRow {
  exercise_id: string;
  pr_kind: 'max_weight' | 'longest_set' | 'min_assist' | 'max_reps';
  weight_kg: number | null;
  working_reps: number | null;
  duration_seconds: number | null;
  assist_weight_kg: number | null;
  local_date: string;
}

interface SessionPRSqlRow {
  exercise_id: string;
  pr_kind: 'max_volume' | 'max_session_duration';
  session_id: string;
  local_date: string;
  metric_value: number;
}

interface RepMaxPRSqlRow {
  exercise_id: string;
  reps: number;
  weight_kg: number;
  local_date: string;
}

function emptyExercisePRs(): ExercisePRs {
  return {
    maxWeight: null,
    maxVolume: null,
    maxWeightByReps: [],
    longestSet: null,
    maxSessionDuration: null,
    minAssist: null,
    maxReps: null,
  };
}
interface MonthlyCalendarSqlRow {
  local_date: string;
  session_count: number;
  working_set_count: number;
  total_volume_kg: number | null;
  total_duration_seconds: number | null;
  summary_titles_raw: string | null;
  muscle_counts_raw: string | null;
}

function parseYearMonthRange(yearMonth: string): { start: string; endExclusive: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  if (!match) {
    throw new RangeError(`非法年月：${yearMonth}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`非法年月：${yearMonth}`);
  }
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    start: `${match[1]}-${match[2]}-01`,
    endExclusive: `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`,
  };
}

function parseSummaryTitles(raw: string | null | undefined): string[] {
  if (!raw) {
    return [];
  }
  const seen = new Set<string>();
  const titles: string[] = [];
  for (const part of raw.split('\u001f')) {
    const title = part.trim();
    if (title.length === 0 || seen.has(title)) {
      continue;
    }
    seen.add(title);
    titles.push(title);
  }
  return titles;
}

/** 解析 SQL 聚合出的「肌群:次数」串（CHAR(30) 分隔），返回频次条目交由 rankMuscleGroups 排序 */
function parseMuscleCounts(
  raw: string | null | undefined
): { muscleGroup: string; count: number }[] {
  if (!raw) {
    return [];
  }
  const totals = new Map<string, number>();
  for (const part of raw.split('\u001e')) {
    const separatorIndex = part.lastIndexOf(':');
    if (separatorIndex <= 0) {
      continue;
    }
    const muscleGroup = part.slice(0, separatorIndex).trim();
    const count = Number(part.slice(separatorIndex + 1));
    if (!muscleGroup || !Number.isFinite(count) || count <= 0) {
      continue;
    }
    totals.set(muscleGroup, (totals.get(muscleGroup) ?? 0) + count);
  }
  return Array.from(totals.entries()).map(([muscleGroup, count]) => ({
    muscleGroup,
    count,
  }));
}

/**
 * 训练日历月度聚合：单条 SQL 按训练日志 local_date 分组，一次返回该月每天的
 * 训练日志数、正式组数、总容量、总计时、计划名摘要与主要训练部位；
 * 主要训练部位按每场训练的正式组数聚合（去重、降序），若某场无已完成正式组
 * 则回退取该场已完成（is_completed = 1）且非软删除训练组涉及动作的肌群；
 * 未完成组不参与动作名与肌群统计；软删除会话与软删除训练组排除，
 * 已软删除动作的历史记录按「管后不毁前」口径完整保留，与组数 / 容量口径一致。
 * 无训练日志的日期不返回。
 */
export async function getMonthlyCalendar(
  db: SQLiteDatabase,
  yearMonth: string
): Promise<MonthlyCalendarDay[]> {
  const { start, endExclusive } = parseYearMonthRange(yearMonth);
  const rows = await db.getAllAsync<MonthlyCalendarSqlRow>(
    `WITH month_sessions AS (
       SELECT s.id AS id, s.local_date AS local_date, s.title AS title
       FROM workout_sessions s
       WHERE s.deleted_at IS NULL
         AND s.local_date >= ?
         AND s.local_date < ?
     ),
     working_session_muscle AS (
       SELECT
         ws.session_id AS session_id,
         ms.local_date AS local_date,
         e.muscle_group AS muscle_group,
         COUNT(ws.id) AS cnt
       FROM month_sessions ms
       JOIN workout_sets ws
         ON ws.session_id = ms.id
        AND ws.deleted_at IS NULL
        AND ws.is_completed = 1
        AND ws.set_type = 'normal'
       JOIN exercises e
         ON e.id = ws.exercise_id
       GROUP BY ws.session_id, ms.local_date, e.muscle_group
     ),
     fallback_session_muscle AS (
       SELECT
         ws.session_id AS session_id,
         ms.local_date AS local_date,
         e.muscle_group AS muscle_group,
         COUNT(ws.id) AS cnt
       FROM month_sessions ms
       JOIN workout_sets ws
         ON ws.session_id = ms.id
        AND ws.deleted_at IS NULL
        AND ws.is_completed = 1
       JOIN exercises e
         ON e.id = ws.exercise_id
       WHERE NOT EXISTS (
         SELECT 1 FROM working_session_muscle wsm WHERE wsm.session_id = ms.id
       )
       GROUP BY ws.session_id, ms.local_date, e.muscle_group
     ),
     session_muscle AS (
       SELECT session_id, local_date, muscle_group, cnt FROM working_session_muscle
       UNION ALL
       SELECT session_id, local_date, muscle_group, cnt FROM fallback_session_muscle
     ),
     day_muscle AS (
       SELECT local_date, muscle_group, SUM(cnt) AS cnt
       FROM session_muscle
       GROUP BY local_date, muscle_group
     )
     SELECT
       ms.local_date AS local_date,
       COUNT(DISTINCT ms.id) AS session_count,
       COUNT(ws.id) AS working_set_count,
       COALESCE(ROUND(SUM(${SET_VOLUME_SQL}), 2), 0) AS total_volume_kg,
       COALESCE(SUM(${SET_DURATION_SQL}), 0) AS total_duration_seconds,
       COALESCE((
         SELECT GROUP_CONCAT(
           COALESCE(NULLIF(TRIM(ms2.title), ''), '空白训练'),
           CHAR(31)
         )
         FROM month_sessions ms2
         WHERE ms2.local_date = ms.local_date
       ), '') AS summary_titles_raw,
       COALESCE((
         SELECT GROUP_CONCAT(dm.muscle_group || ':' || dm.cnt, CHAR(30))
         FROM day_muscle dm
         WHERE dm.local_date = ms.local_date
       ), '') AS muscle_counts_raw
     FROM month_sessions ms
     LEFT JOIN workout_sets ws
       ON ws.session_id = ms.id
      AND ${WORKING_SET_FILTER_SQL}
     LEFT JOIN exercises e ON e.id = ws.exercise_id
     GROUP BY ms.local_date
     ORDER BY ms.local_date ASC`,
    [start, endExclusive]
  );

  return rows.map((row) => ({
    localDate: row.local_date,
    sessionCount: Number(row.session_count ?? 0),
    workingSetCount: Number(row.working_set_count ?? 0),
    totalVolumeKg: Number(row.total_volume_kg ?? 0),
    totalDurationSeconds: Number(row.total_duration_seconds ?? 0),
    summaryTitles: parseSummaryTitles(row.summary_titles_raw),
    mainMuscleGroups: rankMuscleGroups(parseMuscleCounts(row.muscle_counts_raw)),
  }));
}

interface DaySessionSummarySqlRow {
  session_id: string;
  session_title: string | null;
  plan_name: string | null;
  week_type_name: string;
  local_date: string;
  started_at: string;
  ended_at: string | null;
  status: SessionStatus;
  working_set_count: number;
  total_volume_kg: number | null;
  total_duration_seconds: number | null;
}

interface SessionExerciseMuscleSqlRow {
  session_id: string;
  exercise_name: string;
  muscle_group: string | null;
  working_set_count: number | null;
  any_set_count: number | null;
}

/**
 * 指定日期下所有未删除训练日志的卡片数据：计划名、训练周类型名、正式组数、总容量、
 * 总计时、动作名列表与主要训练部位。固定两条查询（汇总 + 按动作分组的肌群统计），无 N+1。
 */
export async function getDaySessionSummaries(
  db: SQLiteDatabase,
  localDate: string
): Promise<DaySessionSummary[]> {
  const summaryRows = await db.getAllAsync<DaySessionSummarySqlRow>(
    `SELECT
       s.id AS session_id,
       s.title AS session_title,
       p.name AS plan_name,
       COALESCE(wt.name, '不分周') AS week_type_name,
       s.local_date AS local_date,
       s.started_at AS started_at,
       s.ended_at AS ended_at,
       s.status AS status,
       COUNT(ws.id) AS working_set_count,
       COALESCE(ROUND(SUM(${SET_VOLUME_SQL}), 2), 0) AS total_volume_kg,
       COALESCE(SUM(${SET_DURATION_SQL}), 0) AS total_duration_seconds
     FROM workout_sessions s
     LEFT JOIN plans p ON p.id = s.plan_id
     LEFT JOIN week_types wt ON wt.id = s.week_type_id
     LEFT JOIN workout_sets ws
       ON ws.session_id = s.id
      AND ${WORKING_SET_FILTER_SQL}
     LEFT JOIN exercises e ON e.id = ws.exercise_id
     WHERE s.local_date = ?
       AND s.deleted_at IS NULL
     GROUP BY s.id
     ORDER BY s.started_at ASC, s.created_at ASC, s.id ASC`,
    [localDate]
  );

  const nameRows = await db.getAllAsync<SessionExerciseMuscleSqlRow>(
    `SELECT
       s.id AS session_id,
       e.name AS exercise_name,
       e.muscle_group AS muscle_group,
       SUM(CASE WHEN ws.set_type = 'normal' AND ws.is_completed = 1 THEN 1 ELSE 0 END) AS working_set_count,
       COUNT(ws.id) AS any_set_count
     FROM workout_sessions s
     JOIN workout_sets ws
       ON ws.session_id = s.id
      AND ws.deleted_at IS NULL
      AND ws.is_completed = 1
     JOIN exercises e ON e.id = ws.exercise_id
     LEFT JOIN session_exercises se ON se.id = ws.session_exercise_id
     WHERE s.local_date = ?
       AND s.deleted_at IS NULL
     GROUP BY s.id, e.id
     ORDER BY s.id ASC,
              MIN(COALESCE(se.position, 100000 + ws.set_index)) ASC,
              e.name ASC`,
    [localDate]
  );

  const namesBySession = new Map<string, string[]>();
  const workingMuscleBySession = new Map<string, Map<string, number>>();
  const anyMuscleBySession = new Map<string, Map<string, number>>();
  const addMuscleCount = (
    target: Map<string, Map<string, number>>,
    sessionId: string,
    muscleGroup: string | null | undefined,
    count: number
  ) => {
    const group = muscleGroup?.trim();
    if (!group || !Number.isFinite(count) || count <= 0) {
      return;
    }
    let muscleCounts = target.get(sessionId);
    if (!muscleCounts) {
      muscleCounts = new Map<string, number>();
      target.set(sessionId, muscleCounts);
    }
    muscleCounts.set(group, (muscleCounts.get(group) ?? 0) + count);
  };
  for (const row of nameRows) {
    const list = namesBySession.get(row.session_id);
    if (list) {
      list.push(row.exercise_name);
    } else {
      namesBySession.set(row.session_id, [row.exercise_name]);
    }
    addMuscleCount(
      anyMuscleBySession,
      row.session_id,
      row.muscle_group,
      Number(row.any_set_count ?? 0)
    );
    addMuscleCount(
      workingMuscleBySession,
      row.session_id,
      row.muscle_group,
      Number(row.working_set_count ?? 0)
    );
  }

  return summaryRows.map((row) => {
    const planName = row.session_title?.trim() || row.plan_name?.trim() || null;
    const workingMuscle = workingMuscleBySession.get(row.session_id);
    const fallbackMuscle = anyMuscleBySession.get(row.session_id);
    const muscleCounts = Array.from(
      (workingMuscle && workingMuscle.size > 0
        ? workingMuscle
        : fallbackMuscle ?? new Map<string, number>()
      ).entries()
    ).map(([muscleGroup, count]) => ({ muscleGroup, count }));
    return {
      sessionId: row.session_id,
      title: planName ?? '空白训练',
      planName,
      weekTypeName: row.week_type_name ?? '不分周',
      localDate: row.local_date,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      status: row.status,
      workingSetCount: Number(row.working_set_count ?? 0),
      totalVolumeKg: Number(row.total_volume_kg ?? 0),
      totalDurationSeconds: Number(row.total_duration_seconds ?? 0),
      exerciseNames: namesBySession.get(row.session_id) ?? [],
      mainMuscleGroups: rankMuscleGroups(muscleCounts),
    };
  });
}

export interface ExerciseHistorySqlRow {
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
  local_date: string;
  week_type_id: string | null;
  week_type_code: string | null;
  week_type_name: string;
  session_title: string | null;
  session_started_at: string;
  session_ended_at: string | null;
}

const EXERCISE_HISTORY_COLUMNS_SQL = `
  ws.id AS id,
  ws.session_id AS session_id,
  ws.session_exercise_id AS session_exercise_id,
  ws.exercise_id AS exercise_id,
  ws.set_index AS set_index,
  ws.set_type AS set_type,
  ws.target_reps AS target_reps,
  ws.weight_kg AS weight_kg,
  ws.reps AS reps,
  ws.duration_seconds AS duration_seconds,
  ws.assist_weight_kg AS assist_weight_kg,
  ws.reps_left AS reps_left,
  ws.reps_right AS reps_right,
  ws.is_completed AS is_completed,
  ws.completed_at AS completed_at,
  ws.created_at AS created_at,
  ws.updated_at AS updated_at,
  ws.deleted_at AS deleted_at,
  ws.server_seq AS server_seq,
  s.local_date AS local_date,
  s.week_type_id AS week_type_id,
  wt.code AS week_type_code,
  COALESCE(wt.name, '不分周') AS week_type_name,
  s.title AS session_title,
  s.started_at AS session_started_at,
  s.ended_at AS session_ended_at
`;

export function mapExerciseHistoryRow(row: ExerciseHistorySqlRow): ExerciseHistoryRow {
  return {
    id: row.id,
    sessionId: row.session_id,
    sessionExerciseId: row.session_exercise_id,
    exerciseId: row.exercise_id,
    localDate: row.local_date,
    weekTypeId: row.week_type_id ?? null,
    weekTypeCode: row.week_type_code ?? null,
    weekTypeName: row.week_type_name ?? '不分周',
    sessionTitle: row.session_title,
    sessionStartedAt: row.session_started_at,
    sessionEndedAt: row.session_ended_at,
    setIndex: row.set_index,
    setType: row.set_type,
    targetReps: row.target_reps,
    weightKg: row.weight_kg,
    reps: row.reps,
    repsLeft: row.reps_left,
    repsRight: row.reps_right,
    durationSeconds: row.duration_seconds,
    assistWeightKg: row.assist_weight_kg,
    isCompleted: row.is_completed === 1,
    isWarmup: row.set_type === 'warmup',
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

/**
 * 指定动作在全部未删除训练日志中的已完成训练组（含热身组标记、训练日志 local_date 与训练周类型名），
 * 按时间升序排列；未完成组与软删除组不返回。
 */
export async function getExerciseHistoryRows(
  db: SQLiteDatabase,
  exerciseId: string
): Promise<ExerciseHistoryRow[]> {
  const rows = await db.getAllAsync<ExerciseHistorySqlRow>(
    `SELECT ${EXERCISE_HISTORY_COLUMNS_SQL}
     FROM workout_sets ws
     JOIN workout_sessions s ON s.id = ws.session_id
     LEFT JOIN week_types wt ON wt.id = s.week_type_id
     WHERE ws.exercise_id = ?
       AND ws.is_completed = 1
       AND ws.deleted_at IS NULL
       AND s.deleted_at IS NULL
     ORDER BY s.local_date ASC,
              s.started_at ASC,
              ws.set_index ASC,
              ws.created_at ASC,
              ws.id ASC`,
    [exerciseId]
  );
  return rows.map(mapExerciseHistoryRow);
}

/**
 * 所有未删除动作（含归档，归档仍参与历史曲线）及其最高 PR 摘要，用于统计页「动作曲线」列表。
 *
 * 单库逻辑冷热分层（热路径）：
 * - 不再拉取全库原始 workout_sets 到 JS 内存；
 * - 全部 PR 极值、正式组计数与最近训练日期均在 SQLite 侧通过聚合 / 窗口函数下推完成，
 *   只返回轻量摘要行（冷明细仅在单动作详情页调用 getExerciseHistoryRows 按需读取）。
 * - 极值与并列规则与 src/domain/stats.ts 的 computeExercisePRs 严格一致（并列取更早记录）。
 */
export async function listExercisesWithPRSummary(
  db: SQLiteDatabase
): Promise<ExerciseWithPRSummary[]> {
  const exerciseRows = await db.getAllAsync<ExerciseRow>(
    `SELECT * FROM exercises
     WHERE deleted_at IS NULL
     ORDER BY sort_order ASC, name ASC`
  );
  if (exerciseRows.length === 0) {
    return [];
  }

  // 1) 每个动作的正式组数与最近训练日期（最近日期沿用既定口径：含已完成热身组）
  const usageRows = await db.getAllAsync<ExerciseUsageSqlRow>(
    `SELECT
       ws.exercise_id AS exercise_id,
       SUM(CASE WHEN ws.set_type = 'normal' THEN 1 ELSE 0 END) AS working_set_count,
       MAX(s.local_date) AS last_trained_local_date
     FROM workout_sets ws
     JOIN workout_sessions s ON s.id = ws.session_id
     JOIN exercises e ON e.id = ws.exercise_id
     WHERE e.deleted_at IS NULL
       AND ws.is_completed = 1
       AND ws.deleted_at IS NULL
       AND s.deleted_at IS NULL
     GROUP BY ws.exercise_id`
  );

  // 2) 单组类 PR：maxWeight / longestSet / minAssist / maxReps
  const singleSetPRRows = await db.getAllAsync<SingleSetPRSqlRow>(
    `WITH working_sets AS (
       SELECT
         ws.exercise_id AS exercise_id,
         e.tracking_type AS tracking_type,
         ws.weight_kg AS weight_kg,
         ws.duration_seconds AS duration_seconds,
         ws.assist_weight_kg AS assist_weight_kg,
         ${WORKING_REPS_SQL} AS working_reps,
         s.local_date AS local_date,
         s.started_at AS started_at,
         s.id AS session_id,
         ws.set_index AS set_index,
         ws.created_at AS created_at,
         ws.id AS set_id
       FROM workout_sets ws
       JOIN workout_sessions s ON s.id = ws.session_id
       JOIN exercises e ON e.id = ws.exercise_id
       WHERE e.deleted_at IS NULL
         AND ${WORKING_SET_FILTER_SQL}
         AND s.deleted_at IS NULL
     ),
     ranked_max_weight AS (
       SELECT
         exercise_id, weight_kg, working_reps, duration_seconds, assist_weight_kg, local_date,
         ROW_NUMBER() OVER (
           PARTITION BY exercise_id
           ORDER BY weight_kg DESC, (working_reps IS NULL) ASC, working_reps DESC,
                    local_date ASC, COALESCE(started_at, '') ASC, session_id ASC,
                    set_index ASC, COALESCE(created_at, '') ASC, set_id ASC
         ) AS rn
       FROM working_sets
       WHERE tracking_type = 'weight_reps' AND weight_kg IS NOT NULL
     ),
     ranked_longest_set AS (
       SELECT
         exercise_id, weight_kg, working_reps, duration_seconds, assist_weight_kg, local_date,
         ROW_NUMBER() OVER (
           PARTITION BY exercise_id
           ORDER BY duration_seconds DESC,
                    local_date ASC, COALESCE(started_at, '') ASC, session_id ASC,
                    set_index ASC, COALESCE(created_at, '') ASC, set_id ASC
         ) AS rn
       FROM working_sets
       WHERE tracking_type = 'duration' AND duration_seconds IS NOT NULL
     ),
     ranked_min_assist AS (
       SELECT
         exercise_id, weight_kg, working_reps, duration_seconds, assist_weight_kg, local_date,
         ROW_NUMBER() OVER (
           PARTITION BY exercise_id
           ORDER BY assist_weight_kg ASC, (working_reps IS NULL) ASC, working_reps DESC,
                    local_date ASC, COALESCE(started_at, '') ASC, session_id ASC,
                    set_index ASC, COALESCE(created_at, '') ASC, set_id ASC
         ) AS rn
       FROM working_sets
       WHERE tracking_type = 'assist_reps' AND assist_weight_kg IS NOT NULL
     ),
     ranked_max_reps AS (
       SELECT
         exercise_id, weight_kg, working_reps, duration_seconds, assist_weight_kg, local_date,
         ROW_NUMBER() OVER (
           PARTITION BY exercise_id
           ORDER BY working_reps DESC, (assist_weight_kg IS NULL) ASC, assist_weight_kg ASC,
                    local_date ASC, COALESCE(started_at, '') ASC, session_id ASC,
                    set_index ASC, COALESCE(created_at, '') ASC, set_id ASC
         ) AS rn
       FROM working_sets
       WHERE tracking_type = 'assist_reps' AND working_reps IS NOT NULL
     )
     SELECT exercise_id, 'max_weight' AS pr_kind, weight_kg, working_reps, duration_seconds, assist_weight_kg, local_date
       FROM ranked_max_weight WHERE rn = 1
     UNION ALL
     SELECT exercise_id, 'longest_set' AS pr_kind, weight_kg, working_reps, duration_seconds, assist_weight_kg, local_date
       FROM ranked_longest_set WHERE rn = 1
     UNION ALL
     SELECT exercise_id, 'min_assist' AS pr_kind, weight_kg, working_reps, duration_seconds, assist_weight_kg, local_date
       FROM ranked_min_assist WHERE rn = 1
     UNION ALL
     SELECT exercise_id, 'max_reps' AS pr_kind, weight_kg, working_reps, duration_seconds, assist_weight_kg, local_date
       FROM ranked_max_reps WHERE rn = 1`
  );

  // 3) 会话聚合类 PR：maxVolume / maxSessionDuration
  const sessionPRRows = await db.getAllAsync<SessionPRSqlRow>(
    `WITH session_agg AS (
       SELECT
         ws.exercise_id AS exercise_id,
         e.tracking_type AS tracking_type,
         s.id AS session_id,
         s.local_date AS local_date,
         s.started_at AS started_at,
         ROUND(SUM(${SET_VOLUME_SQL}), 2) AS total_volume_kg,
         SUM(${SET_DURATION_SQL}) AS total_duration_seconds
       FROM workout_sets ws
       JOIN workout_sessions s ON s.id = ws.session_id
       JOIN exercises e ON e.id = ws.exercise_id
       WHERE e.deleted_at IS NULL
         AND ${WORKING_SET_FILTER_SQL}
         AND s.deleted_at IS NULL
         AND e.tracking_type IN ('weight_reps', 'duration')
       GROUP BY ws.exercise_id, e.tracking_type, s.id
     ),
     ranked_max_volume AS (
       SELECT
         exercise_id, session_id, local_date, total_volume_kg AS metric_value,
         ROW_NUMBER() OVER (
           PARTITION BY exercise_id
           ORDER BY total_volume_kg DESC, local_date ASC, COALESCE(started_at, '') ASC, session_id ASC
         ) AS rn
       FROM session_agg
       WHERE tracking_type = 'weight_reps'
     ),
     ranked_max_duration AS (
       SELECT
         exercise_id, session_id, local_date, total_duration_seconds AS metric_value,
         ROW_NUMBER() OVER (
           PARTITION BY exercise_id
           ORDER BY total_duration_seconds DESC, local_date ASC, COALESCE(started_at, '') ASC, session_id ASC
         ) AS rn
       FROM session_agg
       WHERE tracking_type = 'duration'
     )
     SELECT exercise_id, 'max_volume' AS pr_kind, session_id, local_date, metric_value
       FROM ranked_max_volume WHERE rn = 1
     UNION ALL
     SELECT exercise_id, 'max_session_duration' AS pr_kind, session_id, local_date, metric_value
       FROM ranked_max_duration WHERE rn = 1`
  );

  // 4) 同次数最大负重 PR：maxWeightByReps
  const repMaxRows = await db.getAllAsync<RepMaxPRSqlRow>(
    `WITH rep_sets AS (
       SELECT
         ws.exercise_id AS exercise_id,
         ${WORKING_REPS_SQL} AS working_reps,
         ws.weight_kg AS weight_kg,
         s.local_date AS local_date,
         ROW_NUMBER() OVER (
           PARTITION BY ws.exercise_id, ${WORKING_REPS_SQL}
           ORDER BY ws.weight_kg DESC, ${CHRONO_ORDER_SQL}
         ) AS rn
       FROM workout_sets ws
       JOIN workout_sessions s ON s.id = ws.session_id
       JOIN exercises e ON e.id = ws.exercise_id
       WHERE e.deleted_at IS NULL
         AND ${WORKING_SET_FILTER_SQL}
         AND s.deleted_at IS NULL
         AND e.tracking_type = 'weight_reps'
         AND ws.weight_kg IS NOT NULL
         AND ${WORKING_REPS_SQL} IS NOT NULL
     )
     SELECT exercise_id, working_reps AS reps, weight_kg, local_date
     FROM rep_sets
     WHERE rn = 1
     ORDER BY exercise_id ASC, working_reps ASC`
  );

  const usageByExercise = new Map<string, ExerciseUsageSqlRow>();
  for (const row of usageRows) {
    usageByExercise.set(row.exercise_id, row);
  }

  const prsByExercise = new Map<string, ExercisePRs>();
  const getOrCreatePRs = (exerciseId: string): ExercisePRs => {
    let prs = prsByExercise.get(exerciseId);
    if (!prs) {
      prs = emptyExercisePRs();
      prsByExercise.set(exerciseId, prs);
    }
    return prs;
  };

  for (const row of singleSetPRRows) {
    const prs = getOrCreatePRs(row.exercise_id);
    if (row.pr_kind === 'max_weight' && row.weight_kg != null) {
      prs.maxWeight = {
        weightKg: Number(row.weight_kg),
        reps: row.working_reps == null ? null : Number(row.working_reps),
        localDate: row.local_date,
      };
    } else if (row.pr_kind === 'longest_set' && row.duration_seconds != null) {
      prs.longestSet = {
        durationSeconds: Number(row.duration_seconds),
        localDate: row.local_date,
      };
    } else if (row.pr_kind === 'min_assist' && row.assist_weight_kg != null) {
      prs.minAssist = {
        assistWeightKg: Number(row.assist_weight_kg),
        reps: row.working_reps == null ? null : Number(row.working_reps),
        localDate: row.local_date,
      };
    } else if (row.pr_kind === 'max_reps' && row.working_reps != null) {
      prs.maxReps = {
        reps: Number(row.working_reps),
        assistWeightKg:
          row.assist_weight_kg == null ? null : Number(row.assist_weight_kg),
        localDate: row.local_date,
      };
    }
  }

  for (const row of sessionPRRows) {
    const prs = getOrCreatePRs(row.exercise_id);
    if (row.pr_kind === 'max_volume') {
      prs.maxVolume = {
        volumeKg: Number(row.metric_value ?? 0),
        sessionId: row.session_id,
        localDate: row.local_date,
      };
    } else if (row.pr_kind === 'max_session_duration') {
      prs.maxSessionDuration = {
        totalDurationSeconds: Number(row.metric_value ?? 0),
        sessionId: row.session_id,
        localDate: row.local_date,
      };
    }
  }

  const repMaxByExercise = new Map<string, RepMaxWeightPR[]>();
  for (const row of repMaxRows) {
    let list = repMaxByExercise.get(row.exercise_id);
    if (!list) {
      list = [];
      repMaxByExercise.set(row.exercise_id, list);
    }
    list.push({
      reps: Number(row.reps),
      weightKg: Number(row.weight_kg),
      localDate: row.local_date,
    });
  }
  for (const [exerciseId, list] of repMaxByExercise.entries()) {
    getOrCreatePRs(exerciseId).maxWeightByReps = list;
  }

  return exerciseRows.map((exerciseRow) => {
    const exercise = mapExerciseRow(exerciseRow);
    const usage = usageByExercise.get(exercise.id);
    return {
      exercise,
      prs: prsByExercise.get(exercise.id) ?? emptyExercisePRs(),
      workingSetCount: Number(usage?.working_set_count ?? 0),
      lastTrainedLocalDate: usage?.last_trained_local_date ?? null,
    };
  });
}
