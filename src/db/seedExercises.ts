import type { SQLiteDatabase } from 'expo-sqlite';

import type { MuscleGroup, TrackingType } from '../types/domain';

/** 内置动作种子；用户审阅增删后仍以本常量为准 */
export interface ExerciseSeed {
  id: string;
  name: string;
  muscleGroup: MuscleGroup;
  trackingType: TrackingType;
  isUnilateral: boolean;
  defaultRestSeconds: number | null;
  sortOrder: number;
}

const SEED_UUID_PREFIX = '5eed0000-0000-4000-8000-';

function seedId(index: number): string {
  return `${SEED_UUID_PREFIX}${String(index).padStart(12, '0')}`;
}

function seed(
  index: number,
  name: string,
  muscleGroup: MuscleGroup,
  trackingType: TrackingType,
  isUnilateral = false
): ExerciseSeed {
  return {
    id: seedId(index),
    name,
    muscleGroup,
    trackingType,
    isUnilateral,
    defaultRestSeconds: null,
    sortOrder: index - 1,
  };
}

/**
 * 35 个常见中文动作：覆盖 7 大肌群、三种记录方式，单侧动作 6 个。
 * 负重类不预置重量，重量只从历史按同次数继承（ADR 0001:23）。
 */
export const EXERCISE_SEEDS: readonly ExerciseSeed[] = [
  // 胸
  seed(1, '杠铃卧推', '胸', 'weight_reps'),
  seed(2, '哑铃卧推', '胸', 'weight_reps'),
  seed(3, '上斜哑铃卧推', '胸', 'weight_reps'),
  seed(4, '双杠臂屈伸', '胸', 'weight_reps'),
  seed(5, '俯卧撑', '胸', 'weight_reps'),
  // 背
  seed(6, '引体向上', '背', 'weight_reps'),
  seed(7, '高位下拉', '背', 'weight_reps'),
  seed(8, '杠铃划船', '背', 'weight_reps'),
  seed(9, '单臂哑铃划船', '背', 'weight_reps', true),
  seed(10, '助力引体向上', '背', 'assist_reps'),
  // 肩
  seed(11, '杠铃推举', '肩', 'weight_reps'),
  seed(12, '哑铃侧平举', '肩', 'weight_reps'),
  seed(13, '单臂哑铃推举', '肩', 'weight_reps', true),
  seed(14, '俯身哑铃飞鸟', '肩', 'weight_reps'),
  seed(15, '面拉', '肩', 'weight_reps'),
  // 腿
  seed(16, '杠铃深蹲', '腿', 'weight_reps'),
  seed(17, '腿举', '腿', 'weight_reps'),
  seed(18, '罗马尼亚硬拉', '腿', 'weight_reps'),
  seed(19, '保加利亚分腿蹲', '腿', 'weight_reps', true),
  seed(20, '助力深蹲', '腿', 'assist_reps'),
  // 手臂
  seed(21, '杠铃弯举', '手臂', 'weight_reps'),
  seed(22, '哑铃交替弯举', '手臂', 'weight_reps', true),
  seed(23, '绳索下压', '手臂', 'weight_reps'),
  seed(24, '窄距卧推', '手臂', 'weight_reps'),
  seed(25, '单臂哑铃颈后臂屈伸', '手臂', 'weight_reps', true),
  // 核心
  seed(26, '平板支撑', '核心', 'duration'),
  seed(27, '侧平板支撑', '核心', 'duration', true),
  seed(28, '卷腹', '核心', 'weight_reps'),
  seed(29, '悬垂举腿', '核心', 'weight_reps'),
  seed(30, '健腹轮', '核心', 'weight_reps'),
  // 全身
  seed(31, '壶铃摆动', '全身', 'weight_reps'),
  seed(32, '农夫行走', '全身', 'duration'),
  seed(33, '波比跳', '全身', 'duration'),
  seed(34, '划船机', '全身', 'duration'),
  seed(35, '助力双杠臂屈伸', '全身', 'assist_reps'),
];

export const EXERCISE_SEED_COUNT = EXERCISE_SEEDS.length;

const INSERT_SEED_SQL = `
INSERT OR IGNORE INTO exercises (
  id, name, muscle_group, tracking_type, is_unilateral, default_rest_seconds,
  is_archived, sort_order, created_at, updated_at, deleted_at, server_seq
) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, 0)
`;

/**
 * 幂等写入内置动作：已存在的 id 不覆盖，用户改名 / 归档 / 软删除都不会被复活。
 * @returns 本次真正插入的行数
 */
export async function ensureSeedExercises(
  db: Pick<SQLiteDatabase, 'runAsync' | 'withTransactionAsync'>,
  timestamp: string = new Date().toISOString()
): Promise<number> {
  let inserted = 0;
  await db.withTransactionAsync(async () => {
    for (const item of EXERCISE_SEEDS) {
      const result = await db.runAsync(INSERT_SEED_SQL, [
        item.id,
        item.name,
        item.muscleGroup,
        item.trackingType,
        item.isUnilateral ? 1 : 0,
        item.defaultRestSeconds,
        item.sortOrder,
        timestamp,
        timestamp,
      ]);
      inserted += result.changes;
    }
  });
  return inserted;
}
