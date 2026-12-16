/**
 * 训练计划模板分享测试（真实内存 SQLite）：
 * 1. DoD #7 双干净环境一致性：导出不含重量字段，分别导入两个独立干净环境后与原计划完全一致；
 * 2. 白名单校验：含 weight_kg 字段、非 template kind、缺必填字段、半截 JSON 均被拒绝；
 * 3. 预览准确性：准确区分已存在动作 / 需新建动作、已存在训练周类型 / 需补建训练周类型。
 */
import {
  TEMPLATE_KIND,
  TEMPLATE_SCHEMA_VERSION,
  type PlanTemplateFile,
} from '../domain/templateShare';
import { createExercise } from '../db/repositories/exerciseRepo';
import {
  addPlanExercise,
  createPlan,
  getPlanWithDetails,
  upsertPlanExerciseTarget,
} from '../db/repositories/planRepo';
import {
  exportPlanTemplate,
  importPlanTemplate,
  parseAndValidateTemplate,
  previewTemplateImport,
} from '../db/repositories/templateShareRepo';
import { WEEK_TYPE_IDS } from '../db/schema';
import {
  SEED_EXERCISE_IDS,
  createSeededTestDb,
  testUuid,
  type SeededTestDb,
} from './helpers/nodeSqliteAdapter';

interface SnapshotTarget {
  weekTypeName: string;
  targetSets: number | null;
  targetReps: number | null;
  restSeconds: number | null;
}

interface SnapshotExercise {
  name: string;
  muscleGroup: string;
  trackingType: string;
  isUnilateral: boolean;
  defaultRestSeconds: number | null;
  targets: SnapshotTarget[];
}

interface PlanSnapshot {
  planName: string;
  note: string | null;
  exercises: SnapshotExercise[];
}

interface CustomWeekTypeInput {
  code: string;
  name: string;
  defaultRestSeconds: number;
  cyclePosition: number | null;
  sortOrder: number;
}

/** 递归收集任意层级中所有键名含 weight 的字段路径（大小写不敏感） */
function findForbiddenWeightKeys(
  value: unknown,
  path: string = '$',
  found: string[] = []
): string[] {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      findForbiddenWeightKeys(item, `${path}[${index}]`, found);
    });
    return found;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (/weight/i.test(key)) {
        found.push(`${path}.${key}`);
      }
      findForbiddenWeightKeys(child, `${path}.${key}`, found);
    }
  }
  return found;
}

/** 以训练周类型名称归一化计划快照，便于跨环境比较（导入后自定义周类型 id 会变化） */
async function snapshotPlan(db: SeededTestDb, planId: string): Promise<PlanSnapshot> {
  const detail = await getPlanWithDetails(planId, db);
  if (!detail) {
    throw new Error(`计划快照失败：计划不存在 ${planId}`);
  }
  const weekTypeRows = await db.getAllAsync<{ id: string; name: string }>(
    `SELECT id, name FROM week_types WHERE deleted_at IS NULL`
  );
  const weekTypeNameById = new Map(
    weekTypeRows.map((row) => [row.id, row.name] as const)
  );

  return {
    planName: detail.plan.name,
    note: detail.plan.note,
    exercises: detail.items.map((item) => ({
      name: item.exercise.name,
      muscleGroup: item.exercise.muscleGroup,
      trackingType: item.exercise.trackingType,
      isUnilateral: item.exercise.isUnilateral,
      defaultRestSeconds: item.exercise.defaultRestSeconds,
      targets: Object.values(item.targetsByWeekType)
        .map((target) => ({
          weekTypeName: weekTypeNameById.get(target.weekTypeId) ?? target.weekTypeId,
          targetSets: target.targetSets,
          targetReps: target.targetReps,
          restSeconds: target.restSeconds,
        }))
        .sort((left, right) =>
          left.weekTypeName > right.weekTypeName
            ? 1
            : left.weekTypeName < right.weekTypeName
              ? -1
              : 0
        ),
    })),
  };
}

/** 直接写入一个自定义训练周类型（当前仓储层没有创建周类型的接口） */
async function insertCustomWeekType(
  db: SeededTestDb,
  input: CustomWeekTypeInput
): Promise<string> {
  const id = testUuid();
  const timestamp = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO week_types (
       id, code, name, is_builtin, default_rest_seconds, cycle_position,
       sort_order, created_at, updated_at, deleted_at, server_seq
     ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, NULL, 0)`,
    [
      id,
      input.code,
      input.name,
      input.defaultRestSeconds,
      input.cyclePosition,
      input.sortOrder,
      timestamp,
      timestamp,
    ]
  );
  return id;
}

/** 白名单校验用例的最小合法模板 */
function buildValidTemplate(): PlanTemplateFile {
  return {
    kind: TEMPLATE_KIND,
    schema_version: TEMPLATE_SCHEMA_VERSION,
    exported_at: '2026-06-17T10:00:00.000Z',
    plan: {
      name: '白名单校验计划',
      note: null,
      exercises: [
        {
          name: '杠铃卧推',
          muscle_group: '胸',
          tracking_type: 'weight_reps',
          is_unilateral: false,
          default_rest_seconds: null,
          targets: [
            {
              week_type_name: '不分周',
              target_sets: 4,
              target_reps: 8,
              rest_seconds: 120,
            },
            {
              week_type_name: '力量周',
              target_sets: 5,
              target_reps: 5,
              rest_seconds: 180,
            },
          ],
        },
      ],
      week_types: [
        {
          code: 'plain',
          name: '不分周',
          default_rest_seconds: 120,
          cycle_position: null,
          sort_order: 0,
        },
        {
          code: 'strength',
          name: '力量周',
          default_rest_seconds: 180,
          cycle_position: 1,
          sort_order: 1,
        },
      ],
    },
  };
}

describe('DoD #7：模板导出导入双干净环境一致性', () => {
  it('多动作（含自定义动作 / 单侧动作 / 多种记录方式）+ 多周类型目标导入 B1 / B2 后与原计划完全一致', async () => {
    const dbA = await createSeededTestDb({ name: 'env-a.db' });
    const dbB1 = await createSeededTestDb({ name: 'env-b1.db' });
    const dbB2 = await createSeededTestDb({ name: 'env-b2.db' });
    try {
      // 环境 A：自定义动作（计时记录方式）+ 自定义训练周类型
      const customExercise = await createExercise(
        {
          name: '自定义爆发跳',
          muscleGroup: '全身',
          trackingType: 'duration',
          isUnilateral: false,
          defaultRestSeconds: 75,
        },
        dbA
      );
      const customWeekTypeId = await insertCustomWeekType(dbA, {
        code: 'custom_boost',
        name: '强化周',
        defaultRestSeconds: 150,
        cyclePosition: 4,
        sortOrder: 4,
      });

      const plan = await createPlan(
        { name: 'M5 模板分享一致性计划', note: '含自定义动作与多训练周类型目标' },
        dbA
      );

      // 动作顺序覆盖：负重、自定义计时、助力、单侧、计时
      const exerciseIds = [
        SEED_EXERCISE_IDS.benchPress,
        customExercise.id,
        SEED_EXERCISE_IDS.assistedPullUp,
        SEED_EXERCISE_IDS.oneArmDumbbellRow,
        SEED_EXERCISE_IDS.bulgarianSplitSquat,
        SEED_EXERCISE_IDS.plank,
      ];
      const addedItems: Array<Awaited<ReturnType<typeof addPlanExercise>>> = [];
      for (const exerciseId of exerciseIds) {
        addedItems.push(await addPlanExercise({ planId: plan.id, exerciseId }, dbA));
      }

      // 多周类型目标：4 个内置周类型 + 1 个自定义周类型，且每个动作数值各不相同
      for (let index = 0; index < addedItems.length; index += 1) {
        const planExerciseId = addedItems[index].planExercise.id;
        await upsertPlanExerciseTarget(
          {
            planExerciseId,
            weekTypeId: WEEK_TYPE_IDS.plain,
            targetSets: 3,
            targetReps: 10 + index,
            restSeconds: 120,
          },
          dbA
        );
        await upsertPlanExerciseTarget(
          {
            planExerciseId,
            weekTypeId: WEEK_TYPE_IDS.strength,
            targetSets: 5,
            targetReps: 5 + index,
            restSeconds: 180,
          },
          dbA
        );
        await upsertPlanExerciseTarget(
          {
            planExerciseId,
            weekTypeId: WEEK_TYPE_IDS.endurance,
            targetSets: 3,
            targetReps: 15 + index,
            restSeconds: 90,
          },
          dbA
        );
        await upsertPlanExerciseTarget(
          {
            planExerciseId,
            weekTypeId: WEEK_TYPE_IDS.deload,
            targetSets: 2,
            targetReps: 8 + index,
            restSeconds: 90,
          },
          dbA
        );
        await upsertPlanExerciseTarget(
          {
            planExerciseId,
            weekTypeId: customWeekTypeId,
            targetSets: 4,
            targetReps: 12 + index,
            restSeconds: 150,
          },
          dbA
        );
      }

      const exported = await exportPlanTemplate(dbA, plan.id);
      const templateText = JSON.stringify(exported);

      // 导出红线：递归检查对象键 + 序列化 JSON 文本，严禁 weight / weight_kg / assist_weight_kg 字段
      expect(exported.kind).toBe('template');
      expect(findForbiddenWeightKeys(exported)).toEqual([]);
      // 记录方式枚举值 weight_reps 是合法取值；去掉它后文本中不得残留任何 weight
      expect(templateText.replace(/weight_reps/g, '')).not.toMatch(/weight/i);
      expect(templateText).not.toMatch(/"(?:[^"]*weight[^"]*)"\s*:/i);
      for (const forbiddenKey of ['weight', 'weight_kg', 'assist_weight_kg']) {
        expect(templateText).not.toMatch(new RegExp(`"${forbiddenKey}"\\s*:`, 'i'));
      }

      // B1 / B2 导入前均为干净环境（无计划、无自定义动作）
      for (const cleanDb of [dbB1, dbB2]) {
        expect(
          await cleanDb.getAllAsync<{ id: string }>(
            `SELECT id FROM plans WHERE deleted_at IS NULL`
          )
        ).toEqual([]);
        expect(
          await cleanDb.getAllAsync<{ id: string }>(
            `SELECT id FROM exercises WHERE name = ? AND deleted_at IS NULL`,
            ['自定义爆发跳']
          )
        ).toEqual([]);
      }

      // 同一份 JSON 文本分别解析并导入两个独立干净环境
      const parsedB1 = parseAndValidateTemplate(templateText);
      const parsedB2 = parseAndValidateTemplate(templateText);
      expect(parsedB1).toEqual(parsedB2);
      const planIdB1 = await importPlanTemplate(dbB1, parsedB1);
      const planIdB2 = await importPlanTemplate(dbB2, parsedB2);

      const expected = await snapshotPlan(dbA, plan.id);
      const snapshotB1 = await snapshotPlan(dbB1, planIdB1);
      const snapshotB2 = await snapshotPlan(dbB2, planIdB2);

      // 计划名称、备注、动作清单与顺序、各周类型目标组次 / 次数 / 休息时长全部一致
      expect(snapshotB1).toEqual(expected);
      expect(snapshotB2).toEqual(expected);
      expect(snapshotB2).toEqual(snapshotB1);

      expect(snapshotB1.planName).toBe('M5 模板分享一致性计划');
      expect(snapshotB1.exercises.map((item) => item.name)).toEqual([
        '杠铃卧推',
        '自定义爆发跳',
        '助力引体向上',
        '单臂哑铃划船',
        '保加利亚分腿蹲',
        '平板支撑',
      ]);
      expect(snapshotB1.exercises[1]).toMatchObject({
        name: '自定义爆发跳',
        muscleGroup: '全身',
        trackingType: 'duration',
        isUnilateral: false,
        defaultRestSeconds: 75,
      });

      const firstExerciseTargetsB1 = new Map(
        snapshotB1.exercises[0].targets.map(
          (target) => [target.weekTypeName, target] as const
        )
      );
      expect(firstExerciseTargetsB1.get('不分周')).toMatchObject({
        targetSets: 3,
        targetReps: 10,
        restSeconds: 120,
      });
      expect(firstExerciseTargetsB1.get('力量周')).toMatchObject({
        targetSets: 5,
        targetReps: 5,
        restSeconds: 180,
      });
      expect(firstExerciseTargetsB1.get('强化周')).toMatchObject({
        targetSets: 4,
        targetReps: 12,
        restSeconds: 150,
      });
    } finally {
      dbA.close();
      dbB1.close();
      dbB2.close();
    }
  });
});

describe('白名单校验：parseAndValidateTemplate', () => {
  it('合法模板可解析并返回规范化副本', () => {
    const template = buildValidTemplate();
    expect(parseAndValidateTemplate(JSON.stringify(template))).toEqual(template);
  });

  it('含 weight_kg / assist_weight_kg / weight 字段的模板被拒绝（含嵌套层级）', () => {
    const base = buildValidTemplate();
    const firstExercise = base.plan.exercises[0];
    const firstTarget = firstExercise.targets[0];

    const withExerciseWeight = {
      ...base,
      plan: {
        ...base.plan,
        exercises: [{ ...firstExercise, weight_kg: 100 }],
      },
    };
    expect(() => parseAndValidateTemplate(JSON.stringify(withExerciseWeight))).toThrow(
      /重量字段/
    );
    expect(() => parseAndValidateTemplate(JSON.stringify(withExerciseWeight))).toThrow(
      /weight_kg/
    );

    const withTargetAssistWeight = {
      ...base,
      plan: {
        ...base.plan,
        exercises: [
          {
            ...firstExercise,
            targets: [{ ...firstTarget, assist_weight_kg: 20 }],
          },
        ],
      },
    };
    expect(() =>
      parseAndValidateTemplate(JSON.stringify(withTargetAssistWeight))
    ).toThrow(/assist_weight_kg/);

    const withTopLevelWeight = { ...base, weight: 60 };
    expect(() => parseAndValidateTemplate(JSON.stringify(withTopLevelWeight))).toThrow(
      /重量字段/
    );
  });

  it('非 template kind 的模板被拒绝', () => {
    const base = buildValidTemplate();
    expect(() =>
      parseAndValidateTemplate(JSON.stringify({ ...base, kind: 'full_backup' }))
    ).toThrow(/全量备份|kind 必须为 "template"/);
    expect(() =>
      parseAndValidateTemplate(JSON.stringify({ ...base, kind: 'not_template' }))
    ).toThrow(/kind 必须为 "template"/);
  });

  it('缺少必填字段的模板被拒绝', () => {
    const base = buildValidTemplate();
    const { exported_at: _exportedAt, ...withoutExportedAt } = base;
    expect(() => parseAndValidateTemplate(JSON.stringify(withoutExportedAt))).toThrow(
      /缺少必填字段：exported_at/
    );

    const { name: _planName, ...planWithoutName } = base.plan;
    expect(() =>
      parseAndValidateTemplate(JSON.stringify({ ...base, plan: planWithoutName }))
    ).toThrow(/缺少必填字段：name/);

    const firstExercise = base.plan.exercises[0];
    const { tracking_type: _trackingType, ...exerciseWithoutTrackingType } = firstExercise;
    expect(() =>
      parseAndValidateTemplate(
        JSON.stringify({
          ...base,
          plan: { ...base.plan, exercises: [exerciseWithoutTrackingType] },
        })
      )
    ).toThrow(/缺少必填字段：tracking_type/);

    const firstTarget = firstExercise.targets[0];
    const { week_type_name: _weekTypeName, ...targetWithoutWeekTypeName } = firstTarget;
    expect(() =>
      parseAndValidateTemplate(
        JSON.stringify({
          ...base,
          plan: {
            ...base.plan,
            exercises: [{ ...firstExercise, targets: [targetWithoutWeekTypeName] }],
          },
        })
      )
    ).toThrow(/缺少必填字段：week_type_name/);
  });

  it('半截 / 不完整的 JSON 被拒绝', () => {
    const validText = JSON.stringify(buildValidTemplate());
    expect(() =>
      parseAndValidateTemplate(validText.slice(0, Math.floor(validText.length / 2)))
    ).toThrow(/不是合法的 JSON/);
    expect(() => parseAndValidateTemplate(validText.slice(0, -3))).toThrow(
      /不是合法的 JSON/
    );
  });
});

describe('预览准确性：previewTemplateImport', () => {
  let db: SeededTestDb;

  beforeEach(async () => {
    db = await createSeededTestDb({ name: 'preview.db' });
  });

  afterEach(() => {
    db.close();
  });

  it('准确识别已存在动作 vs 需新建动作、已存在训练周类型 vs 需补建训练周类型', async () => {
    const template: PlanTemplateFile = {
      kind: TEMPLATE_KIND,
      schema_version: TEMPLATE_SCHEMA_VERSION,
      exported_at: '2026-06-17T10:00:00.000Z',
      plan: {
        name: '预览准确性计划',
        note: null,
        exercises: [
          {
            name: '杠铃卧推',
            muscle_group: '胸',
            tracking_type: 'weight_reps',
            is_unilateral: false,
            default_rest_seconds: null,
            targets: [],
          },
          {
            name: '平板支撑',
            muscle_group: '核心',
            tracking_type: 'duration',
            is_unilateral: false,
            default_rest_seconds: null,
            targets: [],
          },
          {
            // 同名但记录方式不同：按名称 + 记录方式匹配，应判为新动作
            name: '杠铃卧推',
            muscle_group: '胸',
            tracking_type: 'duration',
            is_unilateral: false,
            default_rest_seconds: 90,
            targets: [],
          },
          {
            name: '自定义弹力带划船',
            muscle_group: '背',
            tracking_type: 'weight_reps',
            is_unilateral: false,
            default_rest_seconds: 75,
            targets: [],
          },
        ],
        week_types: [
          {
            code: 'plain',
            name: '不分周',
            default_rest_seconds: 120,
            cycle_position: null,
            sort_order: 0,
          },
          {
            code: 'strength',
            name: '力量周',
            default_rest_seconds: 180,
            cycle_position: 1,
            sort_order: 1,
          },
          {
            code: 'custom_boost',
            name: '强化周',
            default_rest_seconds: 150,
            cycle_position: 4,
            sort_order: 4,
          },
        ],
      },
    };

    const preview = await previewTemplateImport(db, template);
    expect(preview.planName).toBe('预览准确性计划');
    expect(preview.exerciseCount).toBe(4);
    expect(preview.existingExerciseCount).toBe(2);
    expect(preview.newExercises).toEqual([
      {
        name: '杠铃卧推',
        muscle_group: '胸',
        tracking_type: 'duration',
        is_unilateral: false,
        default_rest_seconds: 90,
      },
      {
        name: '自定义弹力带划船',
        muscle_group: '背',
        tracking_type: 'weight_reps',
        is_unilateral: false,
        default_rest_seconds: 75,
      },
    ]);
    expect(preview.existingWeekTypeCount).toBe(2);
    expect(preview.newWeekTypes).toEqual([
      {
        code: 'custom_boost',
        name: '强化周',
        default_rest_seconds: 150,
        cycle_position: 4,
        sort_order: 4,
      },
    ]);

    // 预览只读：不创建任何计划或动作
    expect(
      await db.getAllAsync<{ id: string }>(`SELECT id FROM plans WHERE deleted_at IS NULL`)
    ).toEqual([]);

    // 导入后再次预览：全部已存在，无任何需新建项
    await importPlanTemplate(db, template);
    const previewAfterImport = await previewTemplateImport(db, template);
    expect(previewAfterImport.planName).toBe('预览准确性计划');
    expect(previewAfterImport.exerciseCount).toBe(4);
    expect(previewAfterImport.existingExerciseCount).toBe(4);
    expect(previewAfterImport.newExercises).toEqual([]);
    expect(previewAfterImport.existingWeekTypeCount).toBe(3);
    expect(previewAfterImport.newWeekTypes).toEqual([]);
  });
});
