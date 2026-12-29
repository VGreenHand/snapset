import type { SQLiteDatabase } from 'expo-sqlite';

import type {
  TrainingPhase,
  TrainingPhaseKind,
  WeekType,
  WeekTypeCode,
} from '../../types/domain';
import { getDatabase, withTransactionAsync } from '../database';
import { newId, nowIso } from '../ids';
import { getActivePhaseId, setActivePhaseId } from './settingsRepo';

export interface WeekTypeRow {
  id: string;
  code: WeekTypeCode;
  name: string;
  is_builtin: number;
  default_rest_seconds: number;
  cycle_position: number | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  server_seq: number;
}

export interface TrainingPhaseRow {
  id: string;
  name: string;
  kind: TrainingPhaseKind | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  server_seq: number;
}

export function mapWeekTypeRow(row: WeekTypeRow): WeekType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isBuiltin: row.is_builtin === 1,
    defaultRestSeconds: row.default_rest_seconds,
    cyclePosition: row.cycle_position,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

export function mapTrainingPhaseRow(row: TrainingPhaseRow): TrainingPhase {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    serverSeq: row.server_seq,
  };
}

/** 可切换的训练阶段分类（增肌期 / 减脂期）；与训练周类型相互独立（ADR 0001:17） */
export type SelectablePhaseKind = 'bodybuilding' | 'cutting';

/** 训练阶段分类 → 默认名称（GLOSSARY.md:43-45） */
export const PHASE_NAMES_BY_KIND: Record<SelectablePhaseKind, string> = {
  bodybuilding: '增肌期',
  cutting: '减脂期',
};

/** 未软删除的训练周类型，按 sort_order 升序 */
export async function listWeekTypes(db?: SQLiteDatabase): Promise<WeekType[]> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<WeekTypeRow>(
    `SELECT * FROM week_types
     WHERE deleted_at IS NULL
     ORDER BY sort_order ASC, created_at ASC`,
  );
  return rows.map(mapWeekTypeRow);
}

export async function getWeekTypeById(
  id: string,
  db?: SQLiteDatabase
): Promise<WeekType | null> {
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<WeekTypeRow>(
    'SELECT * FROM week_types WHERE id = ? AND deleted_at IS NULL',
    [id]
  );
  return row ? mapWeekTypeRow(row) : null;
}

/** 未软删除的训练阶段（增肌 / 减脂 / 自定义） */
export async function listTrainingPhases(db?: SQLiteDatabase): Promise<TrainingPhase[]> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<TrainingPhaseRow>(
    `SELECT * FROM training_phases
     WHERE deleted_at IS NULL
     ORDER BY created_at ASC, id ASC`,
  );
  return rows.map(mapTrainingPhaseRow);
}

export async function getTrainingPhaseById(
  id: string,
  db?: SQLiteDatabase
): Promise<TrainingPhase | null> {
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<TrainingPhaseRow>(
    'SELECT * FROM training_phases WHERE id = ? AND deleted_at IS NULL',
    [id]
  );
  return row ? mapTrainingPhaseRow(row) : null;
}

/** 当前生效的训练阶段：按 app_settings.active_phase_id 查；未设置或已软删除时返回 null */
export async function getActiveTrainingPhase(
  db?: SQLiteDatabase
): Promise<TrainingPhase | null> {
  const database = db ?? (await getDatabase());
  const phaseId = await getActivePhaseId(database);
  if (phaseId == null) {
    return null;
  }
  return getTrainingPhaseById(phaseId, database);
}

/**
 * 切换训练阶段：
 * - kind === null：清空 active_phase_id，返回 null；
 * - kind 为 'bodybuilding' / 'cutting'：复用同 kind 的未软删除训练阶段（无则按默认名称新建），
 *   写入 active_phase_id 并返回该训练阶段。
 * 传入 db 时直接使用该连接，不再开启嵌套事务。
 */
export async function setActiveTrainingPhaseKind(
  kind: SelectablePhaseKind | null,
  db?: SQLiteDatabase
): Promise<TrainingPhase | null> {
  const run = async (database: SQLiteDatabase): Promise<TrainingPhase | null> => {
    if (kind === null) {
      await setActivePhaseId(null, database);
      return null;
    }

    let row = await database.getFirstAsync<TrainingPhaseRow>(
      `SELECT * FROM training_phases
       WHERE kind = ? AND deleted_at IS NULL
       ORDER BY created_at ASC, id ASC
       LIMIT 1`,
      [kind]
    );

    if (!row) {
      const timestamp = nowIso();
      const phase: TrainingPhase = {
        id: newId(),
        name: PHASE_NAMES_BY_KIND[kind],
        kind,
        startedAt: null,
        endedAt: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
        serverSeq: 0,
      };
      await database.runAsync(
        `INSERT INTO training_phases (
           id, name, kind, started_at, ended_at,
           created_at, updated_at, deleted_at, server_seq
         ) VALUES (?, ?, ?, NULL, NULL, ?, ?, NULL, 0)`,
        [phase.id, phase.name, phase.kind, phase.createdAt, phase.updatedAt]
      );
      row = await database.getFirstAsync<TrainingPhaseRow>(
        'SELECT * FROM training_phases WHERE id = ?',
        [phase.id]
      );
    }

    if (!row) {
      return null;
    }
    const phase = mapTrainingPhaseRow(row);
    await setActivePhaseId(phase.id, database);
    return phase;
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}
