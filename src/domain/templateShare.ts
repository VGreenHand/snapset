import { BUILTIN_WEEK_TYPES } from '../db/schema';
import type { MuscleGroup, TrackingType } from '../types/domain';
import {
  MUSCLE_GROUP_VALUES,
  TRACKING_TYPE_VALUES,
  isPlainObject,
} from './backup';

/**
 * 训练计划模板分享的纯领域逻辑：格式类型、严格白名单校验与重量字段禁令。
 *
 * ADR 0001 红线：训练计划模板严禁包含任何重量字段或个人训练记录。
 * 模板只携带：计划名称 / 备注、按计划内顺序排列的动作清单（名称 / 肌群 / 记录方式 / 是否单侧 /
 * 动作默认休息）、各训练周类型的目标组次与默认休息时长，以及训练周类型本身的基础定义。
 */

export const TEMPLATE_KIND = 'template' as const;
export const TEMPLATE_SCHEMA_VERSION = 1 as const;
export const DEFAULT_TEMPLATE_WEEK_TYPE_REST_SECONDS = 120;

/** 计划内动作在某训练周类型下的目标组次与默认休息时长（无任何重量字段） */
export interface PlanTemplateTarget {
  week_type_name: string;
  target_sets: number | null;
  target_reps: number | null;
  rest_seconds: number | null;
}

/** 计划内单个动作条目（名称 / 肌群 / 记录方式 / 是否单侧） */
export interface PlanTemplateExercise {
  name: string;
  muscle_group: MuscleGroup;
  tracking_type: TrackingType;
  is_unilateral: boolean;
  default_rest_seconds: number | null;
  targets: PlanTemplateTarget[];
}

/** 模板携带的训练周类型定义（按名称与本地匹配） */
export interface PlanTemplateWeekType {
  /** 内置周类型编码；自定义周类型允许为空，由导入方生成唯一编码 */
  code: string | null;
  name: string;
  default_rest_seconds: number;
  cycle_position: number | null;
  sort_order: number;
}

/** 分享的单个训练计划（不含重量、不含任何个人训练记录） */
export interface PlanTemplatePlan {
  name: string;
  note: string | null;
  exercises: PlanTemplateExercise[];
  week_types: PlanTemplateWeekType[];
}

export interface PlanTemplateFile {
  kind: typeof TEMPLATE_KIND;
  schema_version: typeof TEMPLATE_SCHEMA_VERSION;
  exported_at: string;
  plan: PlanTemplatePlan;
}

function describeJsonError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 判断字段名是否属于禁止出现的重量字段（大小写不敏感，覆盖 weight / weight_kg / assist_weight_kg 等） */
export function isForbiddenTemplateFieldName(key: string): boolean {
  return /weight/i.test(key);
}

/** 递归扫描任意层级对象键，发现任何重量字段立即返回其字段名 */
function findForbiddenWeightKey(value: unknown, seen: WeakSet<object>): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findForbiddenWeightKey(item, seen);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (!isPlainObject(value)) {
    return null;
  }
  if (seen.has(value)) {
    return null;
  }
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (isForbiddenTemplateFieldName(key)) {
      return key;
    }
    const found = findForbiddenWeightKey(value[key], seen);
    if (found) {
      return found;
    }
  }
  return null;
}

function assertAllowedKeys(
  record: Record<string, unknown>,
  allowedKeys: readonly string[],
  context: string
): void {
  for (const key of Object.keys(record)) {
    if (!allowedKeys.includes(key)) {
      throw new Error(`${context}包含不允许的字段：${key}`);
    }
  }
}

function requireField(
  record: Record<string, unknown>,
  field: string,
  context: string
): unknown {
  if (!Object.prototype.hasOwnProperty.call(record, field)) {
    throw new Error(`${context}缺少必填字段：${field}`);
  }
  return record[field];
}

function requireNonEmptyString(value: unknown, context: string, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${context}的 ${field} 必须是非空字符串`);
  }
  return value.trim();
}

function parseOptionalNote(value: unknown, context: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new Error(`${context}的 note 必须是字符串或 null`);
  }
  return value;
}

function parseNullableNonNegativeInteger(
  value: unknown,
  context: string,
  field: string
): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${context}的 ${field} 必须是非负整数或 null`);
  }
  return value;
}

function parseNonNegativeInteger(
  value: unknown,
  context: string,
  field: string
): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${context}的 ${field} 必须是非负整数`);
  }
  return value;
}

function parseUnilateralFlag(value: unknown, context: string): boolean {
  if (value === true || value === 1) {
    return true;
  }
  if (value === false || value === 0) {
    return false;
  }
  throw new Error(`${context}的 is_unilateral 必须是布尔值`);
}

function parseMuscleGroup(value: unknown, context: string): MuscleGroup {
  if (
    typeof value !== 'string' ||
    !(MUSCLE_GROUP_VALUES as readonly string[]).includes(value)
  ) {
    throw new Error(
      `${context}的 muscle_group 取值非法（允许：${MUSCLE_GROUP_VALUES.join(' / ')}）`
    );
  }
  return value as MuscleGroup;
}

function parseTrackingType(value: unknown, context: string): TrackingType {
  if (
    typeof value !== 'string' ||
    !(TRACKING_TYPE_VALUES as readonly string[]).includes(value)
  ) {
    throw new Error(
      `${context}的 tracking_type 取值非法（允许：${TRACKING_TYPE_VALUES.join(' / ')}）`
    );
  }
  return value as TrackingType;
}

function parseTemplateTarget(raw: unknown, context: string): PlanTemplateTarget {
  if (!isPlainObject(raw)) {
    throw new Error(`${context}必须是对象`);
  }
  assertAllowedKeys(
    raw,
    ['week_type_name', 'target_sets', 'target_reps', 'rest_seconds'],
    context
  );
  const weekTypeName = requireNonEmptyString(
    requireField(raw, 'week_type_name', context),
    context,
    'week_type_name'
  );
  return {
    week_type_name: weekTypeName,
    target_sets: parseNullableNonNegativeInteger(raw.target_sets, context, 'target_sets'),
    target_reps: parseNullableNonNegativeInteger(raw.target_reps, context, 'target_reps'),
    rest_seconds: parseNullableNonNegativeInteger(raw.rest_seconds, context, 'rest_seconds'),
  };
}

function parseTemplateExercise(raw: unknown, index: number): PlanTemplateExercise {
  const context = `训练计划模板第 ${index + 1} 个动作`;
  if (!isPlainObject(raw)) {
    throw new Error(`${context}必须是对象`);
  }
  assertAllowedKeys(
    raw,
    [
      'name',
      'muscle_group',
      'tracking_type',
      'is_unilateral',
      'default_rest_seconds',
      'targets',
    ],
    context
  );

  const name = requireNonEmptyString(
    requireField(raw, 'name', context),
    context,
    'name'
  );
  const muscleGroup = parseMuscleGroup(
    requireField(raw, 'muscle_group', context),
    context
  );
  const trackingType = parseTrackingType(
    requireField(raw, 'tracking_type', context),
    context
  );
  const isUnilateral = parseUnilateralFlag(
    requireField(raw, 'is_unilateral', context),
    context
  );
  const defaultRestSeconds = parseNullableNonNegativeInteger(
    raw.default_rest_seconds,
    context,
    'default_rest_seconds'
  );

  const rawTargets = requireField(raw, 'targets', context);
  if (!Array.isArray(rawTargets)) {
    throw new Error(`${context}的 targets 必须是数组`);
  }
  const targets: PlanTemplateTarget[] = [];
  const seenWeekTypeNames = new Set<string>();
  for (let targetIndex = 0; targetIndex < rawTargets.length; targetIndex += 1) {
    const target = parseTemplateTarget(
      rawTargets[targetIndex],
      `${context}的第 ${targetIndex + 1} 个训练周类型目标`
    );
    const key = target.week_type_name.trim();
    if (seenWeekTypeNames.has(key)) {
      throw new Error(`${context}存在重复的训练周类型目标：${target.week_type_name}`);
    }
    seenWeekTypeNames.add(key);
    targets.push(target);
  }

  return {
    name,
    muscle_group: muscleGroup,
    tracking_type: trackingType,
    is_unilateral: isUnilateral,
    default_rest_seconds: defaultRestSeconds,
    targets,
  };
}

function parseTemplateWeekType(raw: unknown, index: number): PlanTemplateWeekType {
  const context = `训练计划模板第 ${index + 1} 个训练周类型`;
  if (!isPlainObject(raw)) {
    throw new Error(`${context}必须是对象`);
  }
  assertAllowedKeys(
    raw,
    ['code', 'name', 'default_rest_seconds', 'cycle_position', 'sort_order'],
    context
  );

  const name = requireNonEmptyString(
    requireField(raw, 'name', context),
    context,
    'name'
  );
  let code: string | null = null;
  if (raw.code !== undefined && raw.code !== null) {
    code = requireNonEmptyString(raw.code, context, 'code');
  }
  const defaultRestSeconds =
    raw.default_rest_seconds === undefined
      ? DEFAULT_TEMPLATE_WEEK_TYPE_REST_SECONDS
      : parseNonNegativeInteger(raw.default_rest_seconds, context, 'default_rest_seconds');
  const cyclePosition = parseNullableNonNegativeInteger(
    raw.cycle_position,
    context,
    'cycle_position'
  );
  const sortOrder =
    raw.sort_order === undefined
      ? index
      : parseNonNegativeInteger(raw.sort_order, context, 'sort_order');
  return {
    code,
    name,
    default_rest_seconds: defaultRestSeconds,
    cycle_position: cyclePosition,
    sort_order: sortOrder,
  };
}

function findBuiltinWeekTypeByName(name: string) {
  return BUILTIN_WEEK_TYPES.find((weekType) => weekType.name === name);
}

/**
 * 校验已解析的模板对象并返回规范化副本（不触碰数据库）。
 * - 任意层级出现 weight / weight_kg / assist_weight_kg 等字段直接抛出中文错误；
 * - 所有对象严格白名单校验，未知字段 / 缺失必填字段直接抛出中文错误；
 * - targets 引用了未在 week_types 中声明的训练周类型时，按内置名称自动补齐定义，
 *   非内置名称按默认休息 120s 补齐定义（code 留空由导入方生成唯一编码）。
 */
export function validateTemplatePayload(raw: unknown): PlanTemplateFile {
  const forbiddenField = findForbiddenWeightKey(raw, new WeakSet<object>());
  if (forbiddenField) {
    throw new Error(
      `模板文件不得包含重量字段「${forbiddenField}」：训练计划模板严禁保存任何重量字段或个人训练记录（ADR 0001）`
    );
  }

  if (!isPlainObject(raw)) {
    throw new Error('模板文件顶层必须是 JSON 对象');
  }
  const topContext = '模板文件';
  assertAllowedKeys(raw, ['kind', 'schema_version', 'exported_at', 'plan'], topContext);

  const kind = requireField(raw, 'kind', topContext);
  if (kind !== TEMPLATE_KIND) {
    if (kind === 'full_backup') {
      throw new Error('这是 JSON 全量备份文件，请使用全量备份导入功能');
    }
    throw new Error(`模板文件 kind 必须为 "template"，当前为：${String(kind)}`);
  }

  const schemaVersion = requireField(raw, 'schema_version', topContext);
  if (schemaVersion !== TEMPLATE_SCHEMA_VERSION) {
    throw new Error(
      `模板文件 schema_version 不受支持：${String(schemaVersion)}（仅支持 ${TEMPLATE_SCHEMA_VERSION}）`
    );
  }

  const exportedAt = requireNonEmptyString(
    requireField(raw, 'exported_at', topContext),
    topContext,
    'exported_at'
  );
  if (Number.isNaN(Date.parse(exportedAt))) {
    throw new Error('模板文件的 exported_at 不是合法的 ISO 时间字符串');
  }

  const rawPlan = requireField(raw, 'plan', topContext);
  if (!isPlainObject(rawPlan)) {
    throw new Error('模板文件的 plan 必须是对象');
  }
  const planContext = '训练计划模板 plan';
  assertAllowedKeys(
    rawPlan,
    ['name', 'note', 'exercises', 'week_types'],
    planContext
  );

  const planName = requireNonEmptyString(
    requireField(rawPlan, 'name', planContext),
    planContext,
    'name'
  );
  const planNote = parseOptionalNote(rawPlan.note, planContext);

  const rawExercises = requireField(rawPlan, 'exercises', planContext);
  if (!Array.isArray(rawExercises)) {
    throw new Error('训练计划模板 plan.exercises 必须是数组');
  }
  const exercises: PlanTemplateExercise[] = [];
  for (let index = 0; index < rawExercises.length; index += 1) {
    exercises.push(parseTemplateExercise(rawExercises[index], index));
  }

  let rawWeekTypes: unknown = rawPlan.week_types;
  if (rawWeekTypes === undefined) {
    rawWeekTypes = [];
  }
  if (!Array.isArray(rawWeekTypes)) {
    throw new Error('训练计划模板 plan.week_types 必须是数组');
  }
  const weekTypes: PlanTemplateWeekType[] = [];
  const weekTypeNames = new Set<string>();
  const weekTypeCodes = new Set<string>();
  for (let index = 0; index < rawWeekTypes.length; index += 1) {
    const weekType = parseTemplateWeekType(rawWeekTypes[index], index);
    const nameKey = weekType.name.trim();
    if (weekTypeNames.has(nameKey)) {
      throw new Error(`训练计划模板存在重复的训练周类型：${weekType.name}`);
    }
    weekTypeNames.add(nameKey);
    if (weekType.code != null) {
      if (weekTypeCodes.has(weekType.code)) {
        throw new Error(`训练计划模板存在重复的训练周类型编码：${weekType.code}`);
      }
      weekTypeCodes.add(weekType.code);
    }
    weekTypes.push(weekType);
  }

  // 为 targets 中引用但未声明的周类型补齐定义，保证模板自包含、可导入
  let nextSortOrder =
    weekTypes.reduce((max, weekType) => Math.max(max, weekType.sort_order), -1) + 1;
  const referencedNames: string[] = [];
  for (const exercise of exercises) {
    for (const target of exercise.targets) {
      if (!referencedNames.includes(target.week_type_name)) {
        referencedNames.push(target.week_type_name);
      }
    }
  }
  for (const weekTypeName of referencedNames) {
    if (weekTypeNames.has(weekTypeName)) {
      continue;
    }
    const builtin = findBuiltinWeekTypeByName(weekTypeName);
    if (builtin) {
      weekTypes.push({
        code: builtin.code,
        name: builtin.name,
        default_rest_seconds: builtin.defaultRestSeconds,
        cycle_position: builtin.cyclePosition,
        sort_order: builtin.sortOrder,
      });
    } else {
      weekTypes.push({
        code: null,
        name: weekTypeName,
        default_rest_seconds: DEFAULT_TEMPLATE_WEEK_TYPE_REST_SECONDS,
        cycle_position: null,
        sort_order: nextSortOrder,
      });
      nextSortOrder += 1;
    }
    weekTypeNames.add(weekTypeName);
  }

  return {
    kind: TEMPLATE_KIND,
    schema_version: TEMPLATE_SCHEMA_VERSION,
    exported_at: exportedAt,
    plan: {
      name: planName,
      note: planNote,
      exercises,
      week_types: weekTypes,
    },
  };
}

/**
 * 解析并严格校验模板 JSON 文本：非法 / 半截 JSON、非 template、版本不符、
 * 含重量字段或缺失必填字段时抛出中文 Error，绝不触碰数据库。
 */
export function parseAndValidateTemplate(rawText: string): PlanTemplateFile {
  if (typeof rawText !== 'string' || rawText.replace(/^\uFEFF/, '').trim() === '') {
    throw new Error('模板文件内容为空，无法解析');
  }
  const normalizedText = rawText.replace(/^\uFEFF/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(normalizedText);
  } catch (error) {
    throw new Error(
      `模板文件不是合法的 JSON（可能内容不完整或已损坏）：${describeJsonError(error)}`
    );
  }
  return validateTemplatePayload(parsed);
}
