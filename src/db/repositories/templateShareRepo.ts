import type { SQLiteDatabase } from 'expo-sqlite';

import {
  TEMPLATE_KIND,
  TEMPLATE_SCHEMA_VERSION,
  validateTemplatePayload,
  type PlanTemplateExercise,
  type PlanTemplateFile,
  type PlanTemplateTarget,
  type PlanTemplateWeekType,
} from '../../domain/templateShare';
import type { MuscleGroup, TrackingType } from '../../types/domain';
import { getDatabase, withTransactionAsync } from '../database';
import { newId, nowIso } from '../ids';
import { BUILTIN_WEEK_TYPES } from '../schema';

export { parseAndValidateTemplate } from '../../domain/templateShare';
export { validateTemplatePayload };
export type { PlanTemplatePlan } from '../../domain/templateShare';
export type {
  PlanTemplateFile,
  PlanTemplateExercise,
  PlanTemplateTarget,
  PlanTemplateWeekType,
};

/**
 * 训练计划模板分享 Repository：
 * - 导出：计划名称 / 备注、按计划内 position 顺序的动作清单（名称 / 肌群 / 记录方式 / 是否单侧）、
 *   各训练周类型下的目标组次与默认休息时长；严禁任何重量字段与个人训练记录（ADR 0001）；
 * - 预览：对比本地未删除动作（名称 + 记录方式）与训练周类型（名称），返回将自动新建清单；
 * - 导入：单事务补建缺失动作与周类型、创建新计划及动作清单 / 正交目标，返回新 planId。
 */

interface PlanExportRow {
  id: string;
  name: string;
  note: string | null;
}

interface PlanExerciseExportRow {
  plan_exercise_id: string;
  exercise_id: string;
  position: number;
  exercise_name: string;
  muscle_group: MuscleGroup;
  tracking_type: TrackingType;
  is_unilateral: number;
  default_rest_seconds: number | null;
}

interface TargetExportRow {
  plan_exercise_id: string;
  target_sets: number | null;
  target_reps: number | null;
  rest_seconds: number | null;
  week_type_code: string;
  week_type_name: string;
  week_type_default_rest_seconds: number;
  week_type_cycle_position: number | null;
  week_type_sort_order: number;
}

/**
 * 导出单个训练计划模板。
 * 动作清单按 plan_exercises.position 升序（并列按 created_at / id）；目标只取未删除行，
 * 训练周类型按 sort_order / name 排序；全程不读取任何重量或个人训练记录列。
 */
export async function exportPlanTemplate(
  db: SQLiteDatabase | undefined,
  planId: string
): Promise<PlanTemplateFile> {
  const database = db ?? (await getDatabase());

  const plan = await database.getFirstAsync<PlanExportRow>(
    `SELECT id, name, note FROM plans WHERE id = ? AND deleted_at IS NULL`,
    [planId]
  );
  if (!plan) {
    throw new Error(`训练计划不存在或已删除：${planId}`);
  }

  const exerciseRows = await database.getAllAsync<PlanExerciseExportRow>(
    `SELECT
       pe.id AS plan_exercise_id,
       pe.exercise_id AS exercise_id,
       pe.position AS position,
       e.name AS exercise_name,
       e.muscle_group AS muscle_group,
       e.tracking_type AS tracking_type,
       e.is_unilateral AS is_unilateral,
       e.default_rest_seconds AS default_rest_seconds
     FROM plan_exercises pe
     JOIN exercises e ON e.id = pe.exercise_id AND e.deleted_at IS NULL
     WHERE pe.plan_id = ? AND pe.deleted_at IS NULL
     ORDER BY pe.position ASC, pe.created_at ASC, pe.id ASC`,
    [planId]
  );

  const targetRows = await database.getAllAsync<TargetExportRow>(
    `SELECT
       t.plan_exercise_id AS plan_exercise_id,
       t.target_sets AS target_sets,
       t.target_reps AS target_reps,
       t.rest_seconds AS rest_seconds,
       wt.code AS week_type_code,
       wt.name AS week_type_name,
       wt.default_rest_seconds AS week_type_default_rest_seconds,
       wt.cycle_position AS week_type_cycle_position,
       wt.sort_order AS week_type_sort_order
     FROM plan_exercise_targets t
     JOIN plan_exercises pe ON pe.id = t.plan_exercise_id AND pe.deleted_at IS NULL
     JOIN week_types wt ON wt.id = t.week_type_id AND wt.deleted_at IS NULL
     WHERE pe.plan_id = ? AND t.deleted_at IS NULL
     ORDER BY wt.sort_order ASC, wt.name ASC, t.created_at ASC, t.id ASC`,
    [planId]
  );

  const targetsByPlanExercise = new Map<string, PlanTemplateTarget[]>();
  const weekTypesByName = new Map<string, PlanTemplateWeekType>();

  for (const row of targetRows) {
    const target: PlanTemplateTarget = {
      week_type_name: row.week_type_name,
      target_sets: row.target_sets,
      target_reps: row.target_reps,
      rest_seconds: row.rest_seconds,
    };
    const bucket = targetsByPlanExercise.get(row.plan_exercise_id);
    if (bucket) {
      bucket.push(target);
    } else {
      targetsByPlanExercise.set(row.plan_exercise_id, [target]);
    }

    if (!weekTypesByName.has(row.week_type_name)) {
      weekTypesByName.set(row.week_type_name, {
        code: row.week_type_code,
        name: row.week_type_name,
        default_rest_seconds: row.week_type_default_rest_seconds,
        cycle_position: row.week_type_cycle_position,
        sort_order: row.week_type_sort_order,
      });
    }
  }

  const exercises: PlanTemplateExercise[] = exerciseRows.map((row) => ({
    name: row.exercise_name,
    muscle_group: row.muscle_group,
    tracking_type: row.tracking_type,
    is_unilateral: row.is_unilateral === 1,
    default_rest_seconds: row.default_rest_seconds,
    targets: targetsByPlanExercise.get(row.plan_exercise_id) ?? [],
  }));

  return {
    kind: TEMPLATE_KIND,
    schema_version: TEMPLATE_SCHEMA_VERSION,
    exported_at: nowIso(),
    plan: {
      name: plan.name,
      note: plan.note,
      exercises,
      week_types: Array.from(weekTypesByName.values()),
    },
  };
}

export interface TemplateExercisePreviewItem {
  name: string;
  muscle_group: MuscleGroup;
  tracking_type: TrackingType;
  is_unilateral: boolean;
  default_rest_seconds: number | null;
}

export interface TemplateWeekTypePreviewItem {
  code: string | null;
  name: string;
  default_rest_seconds: number;
  cycle_position: number | null;
  sort_order: number;
}

export interface TemplateImportPreview {
  planName: string;
  /** 模板中的动作总数（按清单条目计数） */
  exerciseCount: number;
  /** 将自动新建的动作（按名称 + 记录方式去重） */
  newExercises: TemplateExercisePreviewItem[];
  /** 将自动新建的训练周类型（按名称去重） */
  newWeekTypes: TemplateWeekTypePreviewItem[];
  /** 模板条目中本地已存在的动作数（按名称 + 记录方式匹配） */
  existingExerciseCount: number;
  /** 模板定义的周类型中本地已存在的数量（按名称匹配） */
  existingWeekTypeCount: number;
}

function exerciseMatchKey(name: string, trackingType: string): string {
  return `${name.trim()}\u0000${trackingType}`;
}

/**
 * 预览模板导入：对比本地未删除动作（名称 + 记录方式）与未删除训练周类型（名称），
 * 返回将自动新建的动作清单、周类型清单、动作总数与计划名。
 */
export async function previewTemplateImport(
  db: SQLiteDatabase | undefined,
  template: unknown
): Promise<TemplateImportPreview> {
  const normalized = validateTemplatePayload(template);
  const database = db ?? (await getDatabase());

  const localExerciseRows = await database.getAllAsync<{
    name: string;
    tracking_type: TrackingType;
  }>(`SELECT name, tracking_type FROM exercises WHERE deleted_at IS NULL`);
  const localExerciseKeys = new Set<string>();
  for (const row of localExerciseRows) {
    localExerciseKeys.add(exerciseMatchKey(row.name, row.tracking_type));
  }

  const newExercises: TemplateExercisePreviewItem[] = [];
  const newExerciseKeys = new Set<string>();
  let existingExerciseCount = 0;
  for (const exercise of normalized.plan.exercises) {
    const key = exerciseMatchKey(exercise.name, exercise.tracking_type);
    if (localExerciseKeys.has(key)) {
      existingExerciseCount += 1;
      continue;
    }
    if (newExerciseKeys.has(key)) {
      continue;
    }
    newExerciseKeys.add(key);
    newExercises.push({
      name: exercise.name,
      muscle_group: exercise.muscle_group,
      tracking_type: exercise.tracking_type,
      is_unilateral: exercise.is_unilateral,
      default_rest_seconds: exercise.default_rest_seconds,
    });
  }

  const localWeekTypeRows = await database.getAllAsync<{ name: string }>(
    `SELECT name FROM week_types WHERE deleted_at IS NULL`
  );
  const localWeekTypeNames = new Set<string>(
    localWeekTypeRows.map((row) => row.name.trim())
  );
  const newWeekTypes: TemplateWeekTypePreviewItem[] = [];
  const newWeekTypeNames = new Set<string>();
  let existingWeekTypeCount = 0;
  for (const weekType of normalized.plan.week_types) {
    const nameKey = weekType.name.trim();
    if (localWeekTypeNames.has(nameKey)) {
      existingWeekTypeCount += 1;
      continue;
    }
    if (newWeekTypeNames.has(nameKey)) {
      continue;
    }
    newWeekTypeNames.add(nameKey);
    newWeekTypes.push({
      code: weekType.code,
      name: weekType.name,
      default_rest_seconds: weekType.default_rest_seconds,
      cycle_position: weekType.cycle_position,
      sort_order: weekType.sort_order,
    });
  }

  return {
    planName: normalized.plan.name,
    exerciseCount: normalized.plan.exercises.length,
    newExercises,
    newWeekTypes,
    existingExerciseCount,
    existingWeekTypeCount,
  };
}

/**
 * 事务导入训练计划模板：
 * - 单事务内按名称 + 记录方式复用或用模板字段补建缺失动作；
 * - 按名称复用或补建缺失训练周类型（自带内置周类型时优先复用固定 id / code；编码冲突时生成唯一编码）；
 * - 新建训练计划，按模板顺序写入 plan_exercises 与各周类型 plan_exercise_targets；
 * - 任何异常整体回滚；返回新 planId。
 */
export async function importPlanTemplate(
  db: SQLiteDatabase | undefined,
  template: unknown,
  overridePlanName?: string
): Promise<string> {
  const normalized = validateTemplatePayload(template);
  const overridden =
    typeof overridePlanName === 'string' && overridePlanName.trim() !== ''
      ? overridePlanName.trim()
      : null;
  const planName = overridden ?? normalized.plan.name;
  const run = async (database: SQLiteDatabase): Promise<string> => {
    const timestamp = nowIso();

    const localExerciseRows = await database.getAllAsync<{
      id: string;
      name: string;
      tracking_type: TrackingType;
    }>(
      `SELECT id, name, tracking_type FROM exercises
       WHERE deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC, id ASC`
    );
    const exerciseIdByKey = new Map<string, string>();
    const usedExerciseIds = new Set<string>();
    for (const row of localExerciseRows) {
      usedExerciseIds.add(row.id);
      const key = exerciseMatchKey(row.name, row.tracking_type);
      if (!exerciseIdByKey.has(key)) {
        exerciseIdByKey.set(key, row.id);
      }
    }

    const nextExerciseSortRow = await database.getFirstAsync<{ next_order: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order
       FROM exercises WHERE deleted_at IS NULL`
    );
    let nextExerciseSortOrder = nextExerciseSortRow?.next_order ?? 0;

    // 所有周类型（含软删除）用于主键 / 唯一 code 冲突检测；未删除行用于按名称复用
    const allWeekTypeRows = await database.getAllAsync<{
      id: string;
      code: string;
      name: string;
      deleted_at: string | null;
    }>(`SELECT id, code, name, deleted_at FROM week_types ORDER BY sort_order ASC, id ASC`);
    const weekTypeIdByName = new Map<string, string>();
    const usedWeekTypeIds = new Set<string>();
    const usedWeekTypeCodes = new Set<string>();
    for (const row of allWeekTypeRows) {
      usedWeekTypeIds.add(row.id);
      usedWeekTypeCodes.add(row.code);
      if (row.deleted_at == null) {
        const key = row.name.trim();
        if (!weekTypeIdByName.has(key)) {
          weekTypeIdByName.set(key, row.id);
        }
      }
    }

    for (const weekType of normalized.plan.week_types) {
      const nameKey = weekType.name.trim();
      if (weekTypeIdByName.has(nameKey)) {
        continue;
      }

      const builtin =
        BUILTIN_WEEK_TYPES.find(
          (candidate) =>
            (weekType.code != null && candidate.code === weekType.code) ||
            candidate.name === weekType.name
        ) ?? null;

      const desiredCode = (
        weekType.code ??
        builtin?.code ??
        `tpl_${newId()}`
      ).trim();
      let code = desiredCode.length > 0 ? desiredCode : `tpl_${newId()}`;
      let id: string;
      let isBuiltin = 0;

      const canUseBuiltin =
        builtin != null &&
        (weekType.code == null || weekType.code === builtin.code) &&
        !usedWeekTypeIds.has(builtin.id) &&
        !usedWeekTypeCodes.has(builtin.code);

      if (canUseBuiltin && builtin) {
        id = builtin.id;
        code = builtin.code;
        isBuiltin = 1;
      } else {
        id = newId();
        while (usedWeekTypeIds.has(id)) {
          id = newId();
        }
        if (usedWeekTypeCodes.has(code)) {
          const baseCode = code;
          let attempt = 1;
          code = `${baseCode}_${attempt}`;
          while (usedWeekTypeCodes.has(code)) {
            attempt += 1;
            code = `${baseCode}_${attempt}`;
          }
        }
      }

      await database.runAsync(
        `INSERT INTO week_types (
           id, code, name, is_builtin, default_rest_seconds, cycle_position,
           sort_order, created_at, updated_at, deleted_at, server_seq
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
        [
          id,
          code,
          weekType.name,
          isBuiltin,
          weekType.default_rest_seconds,
          weekType.cycle_position,
          weekType.sort_order,
          timestamp,
          timestamp,
        ]
      );
      usedWeekTypeIds.add(id);
      usedWeekTypeCodes.add(code);
      weekTypeIdByName.set(nameKey, id);
    }

    const nextPlanSortRow = await database.getFirstAsync<{ next_order: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order
       FROM plans WHERE deleted_at IS NULL`
    );
    const planId = newId();
    await database.runAsync(
      `INSERT INTO plans (
         id, name, note, is_archived, sort_order,
         created_at, updated_at, deleted_at, server_seq
       ) VALUES (?, ?, ?, 0, ?, ?, ?, NULL, 0)`,
      [
        planId,
        planName,
        normalized.plan.note,
        nextPlanSortRow?.next_order ?? 0,
        timestamp,
        timestamp,
      ]
    );

    for (let index = 0; index < normalized.plan.exercises.length; index += 1) {
      const exercise = normalized.plan.exercises[index];
      const exerciseKey = exerciseMatchKey(exercise.name, exercise.tracking_type);
      let exerciseId = exerciseIdByKey.get(exerciseKey);

      if (!exerciseId) {
        exerciseId = newId();
        while (usedExerciseIds.has(exerciseId)) {
          exerciseId = newId();
        }
        usedExerciseIds.add(exerciseId);
        const sortOrder = nextExerciseSortOrder;
        nextExerciseSortOrder += 1;
        await database.runAsync(
          `INSERT INTO exercises (
             id, name, muscle_group, tracking_type, is_unilateral, default_rest_seconds,
             is_archived, sort_order, created_at, updated_at, deleted_at, server_seq
           ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, 0)`,
          [
            exerciseId,
            exercise.name,
            exercise.muscle_group,
            exercise.tracking_type,
            exercise.is_unilateral ? 1 : 0,
            exercise.default_rest_seconds,
            sortOrder,
            timestamp,
            timestamp,
          ]
        );
        exerciseIdByKey.set(exerciseKey, exerciseId);
      }

      const planExerciseId = newId();
      await database.runAsync(
        `INSERT INTO plan_exercises (
           id, plan_id, exercise_id, position,
           created_at, updated_at, deleted_at, server_seq
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, 0)`,
        [planExerciseId, planId, exerciseId, index + 1, timestamp, timestamp]
      );

      for (const target of exercise.targets) {
        const weekTypeId = weekTypeIdByName.get(target.week_type_name.trim());
        if (!weekTypeId) {
          throw new Error(`训练周类型不存在，无法写入目标：${target.week_type_name}`);
        }
        const targetId = newId();
        await database.runAsync(
          `INSERT INTO plan_exercise_targets (
             id, plan_exercise_id, week_type_id, target_sets, target_reps, rest_seconds,
             created_at, updated_at, deleted_at, server_seq
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
          [
            targetId,
            planExerciseId,
            weekTypeId,
            target.target_sets,
            target.target_reps,
            target.rest_seconds,
            timestamp,
            timestamp,
          ]
        );
      }
    }

    return planId;
  };

  let newPlanId = '';
  if (db) {
    await db.withTransactionAsync(async () => {
      newPlanId = await run(db);
    });
  } else {
    newPlanId = await withTransactionAsync(run);
  }

  if (!newPlanId) {
    throw new Error('模板导入事务未产生新训练计划');
  }
  return newPlanId;
}
