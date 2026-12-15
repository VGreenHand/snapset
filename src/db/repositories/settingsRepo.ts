import type { SQLiteDatabase } from 'expo-sqlite';

import type { CycleSettings } from '../../types/domain';
import { getDatabase, withTransactionAsync } from '../database';
import { WEEK_TYPE_IDS } from '../schema';

/**
 * app_settings 的键：仅本地运行态，不参与同步。
 * 与 docs/PLAN.md §3 的注释保持一一对应。
 */
export const SETTING_KEYS = {
  cycleModeEnabled: 'cycle_mode_enabled',
  currentWeekTypeId: 'current_week_type_id',
  weekTypeConfirmedWeek: 'week_type_confirmed_week',
  cycleSequence: 'cycle_sequence',
  cycleSequenceIndex: 'cycle_sequence_index',
  activePhaseId: 'active_phase_id',
  activeSessionId: 'active_session_id',
  restEndTimestamp: 'rest_end_timestamp',
  restSessionId: 'rest_session_id',
} as const;

export type SettingKey = (typeof SETTING_KEYS)[keyof typeof SETTING_KEYS];

export interface RestTimerState {
  /** 倒计时结束时间戳（毫秒）；空表示没有进行中的倒计时 */
  restEndTimestamp: number | null;
  /** 倒计时归属的训练日志 */
  restSessionId: string | null;
}

async function writeSetting(
  db: SQLiteDatabase,
  key: string,
  value: string
): Promise<void> {
  await db.runAsync('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [
    key,
    value,
  ]);
}

async function removeSetting(db: SQLiteDatabase, key: string): Promise<void> {
  await db.runAsync('DELETE FROM app_settings WHERE key = ?', [key]);
}

export async function getSetting(
  key: string,
  db?: SQLiteDatabase
): Promise<string | null> {
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<{ value: string | null }>(
    'SELECT value FROM app_settings WHERE key = ?',
    [key]
  );
  return row?.value ?? null;
}

export async function setSetting(
  key: string,
  value: string,
  db?: SQLiteDatabase
): Promise<void> {
  if (db) {
    await writeSetting(db, key, value);
    return;
  }
  await withTransactionAsync((tx) => writeSetting(tx, key, value));
}

export async function deleteSetting(
  key: string,
  db?: SQLiteDatabase
): Promise<void> {
  if (db) {
    await removeSetting(db, key);
    return;
  }
  await withTransactionAsync((tx) => removeSetting(tx, key));
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (value == null || value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** 一次性读取倒计时运行态，重启后据此重算剩余秒数（ADR 0002） */
export async function getRestTimerState(
  db?: SQLiteDatabase
): Promise<RestTimerState> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<{ key: string; value: string | null }>(
    'SELECT key, value FROM app_settings WHERE key IN (?, ?)',
    [SETTING_KEYS.restEndTimestamp, SETTING_KEYS.restSessionId]
  );
  const values = new Map(rows.map((row) => [row.key, row.value]));
  return {
    restEndTimestamp: parseTimestamp(values.get(SETTING_KEYS.restEndTimestamp)),
    restSessionId: values.get(SETTING_KEYS.restSessionId) ?? null,
  };
}

/** 同事务写入结束时间戳与归属日志，避免只恢复一半 */
export async function setRestTimerState(
  state: RestTimerState,
  db?: SQLiteDatabase
): Promise<void> {
  const apply = async (tx: SQLiteDatabase): Promise<void> => {
    if (state.restEndTimestamp == null) {
      await removeSetting(tx, SETTING_KEYS.restEndTimestamp);
    } else {
      await writeSetting(tx, SETTING_KEYS.restEndTimestamp, String(state.restEndTimestamp));
    }

    if (state.restSessionId == null) {
      await removeSetting(tx, SETTING_KEYS.restSessionId);
    } else {
      await writeSetting(tx, SETTING_KEYS.restSessionId, state.restSessionId);
    }
  };

  if (db) {
    await apply(db);
    return;
  }
  await withTransactionAsync(apply);
}

/** 跳过 / 到点 / 离开训练时清空倒计时运行态 */
export async function clearRestTimerState(db?: SQLiteDatabase): Promise<void> {
  const apply = async (tx: SQLiteDatabase): Promise<void> => {
    await removeSetting(tx, SETTING_KEYS.restEndTimestamp);
    await removeSetting(tx, SETTING_KEYS.restSessionId);
  };

  if (db) {
    await apply(db);
    return;
  }
  await withTransactionAsync(apply);
}

export async function getActiveSessionId(
  db?: SQLiteDatabase
): Promise<string | null> {
  return getSetting(SETTING_KEYS.activeSessionId, db);
}

export async function setActiveSessionId(
  sessionId: string | null,
  db?: SQLiteDatabase
): Promise<void> {
  if (sessionId == null) {
    await deleteSetting(SETTING_KEYS.activeSessionId, db);
    return;
  }
  await setSetting(SETTING_KEYS.activeSessionId, sessionId, db);
}

/** 周期模式下当前套用的训练周类型；关闭周期模式时为空 */
export async function getCurrentWeekTypeId(
  db?: SQLiteDatabase
): Promise<string | null> {
  return getSetting(SETTING_KEYS.currentWeekTypeId, db);
}

export async function setCurrentWeekTypeId(
  weekTypeId: string | null,
  db?: SQLiteDatabase
): Promise<void> {
  if (weekTypeId == null) {
    await deleteSetting(SETTING_KEYS.currentWeekTypeId, db);
    return;
  }
  await setSetting(SETTING_KEYS.currentWeekTypeId, weekTypeId, db);
}

function parseBooleanFlag(value: string | null | undefined): boolean {
  return value === '1' || value === 'true';
}

function parseCsvIds(value: string | null | undefined): string[] {
  if (value == null) {
    return [];
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return [];
  }
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => (typeof item === 'string' ? item : String(item)))
          .filter((item) => item.length > 0);
      }
    } catch {
      // 非 JSON 时按逗号分隔回退
    }
  }
  return trimmed
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseSequenceIndex(value: string | null | undefined): number {
  if (value == null || value.trim() === '') {
    return 0;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
}

/**
 * 一次性读取周期模式运行态（ADR 0001:12-13）：
 * 仅来自本地 app_settings，不参与同步，也不回写训练计划模板。
 * 默认值：关闭周期模式、当前周类型 = 内置 plain、未确认过任何自然周、空周期顺序、下标 0。
 */
export async function getCycleSettings(db?: SQLiteDatabase): Promise<CycleSettings> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<{ key: string; value: string | null }>(
    `SELECT key, value FROM app_settings WHERE key IN (?, ?, ?, ?, ?)`,
    [
      SETTING_KEYS.cycleModeEnabled,
      SETTING_KEYS.currentWeekTypeId,
      SETTING_KEYS.weekTypeConfirmedWeek,
      SETTING_KEYS.cycleSequence,
      SETTING_KEYS.cycleSequenceIndex,
    ]
  );
  const values = new Map(rows.map((row) => [row.key, row.value]));

  const rawWeekTypeId = values.get(SETTING_KEYS.currentWeekTypeId);
  const rawConfirmedWeek = values.get(SETTING_KEYS.weekTypeConfirmedWeek);

  return {
    cycleModeEnabled: parseBooleanFlag(values.get(SETTING_KEYS.cycleModeEnabled)),
    currentWeekTypeId:
      rawWeekTypeId != null && rawWeekTypeId.trim() !== ''
        ? rawWeekTypeId
        : WEEK_TYPE_IDS.plain,
    confirmedWeekKey:
      rawConfirmedWeek != null && rawConfirmedWeek.trim() !== '' ? rawConfirmedWeek : null,
    cycleSequenceIds: parseCsvIds(values.get(SETTING_KEYS.cycleSequence)),
    cycleSequenceIndex: parseSequenceIndex(values.get(SETTING_KEYS.cycleSequenceIndex)),
  };
}

/** 仅在 patch 中指定且发生变化的键才写入；未传入 db 时整体包在一个事务里 */
export async function saveCycleSettings(
  patch: Partial<CycleSettings>,
  db?: SQLiteDatabase
): Promise<void> {
  const apply = async (tx: SQLiteDatabase): Promise<void> => {
    if (patch.cycleModeEnabled !== undefined) {
      await writeSetting(tx, SETTING_KEYS.cycleModeEnabled, patch.cycleModeEnabled ? '1' : '0');
    }
    if (patch.currentWeekTypeId !== undefined) {
      await writeSetting(tx, SETTING_KEYS.currentWeekTypeId, patch.currentWeekTypeId);
    }
    if (patch.confirmedWeekKey !== undefined) {
      if (patch.confirmedWeekKey == null) {
        await removeSetting(tx, SETTING_KEYS.weekTypeConfirmedWeek);
      } else {
        await writeSetting(tx, SETTING_KEYS.weekTypeConfirmedWeek, patch.confirmedWeekKey);
      }
    }
    if (patch.cycleSequenceIds !== undefined) {
      await writeSetting(tx, SETTING_KEYS.cycleSequence, JSON.stringify(patch.cycleSequenceIds));
    }
    if (patch.cycleSequenceIndex !== undefined) {
      await writeSetting(
        tx,
        SETTING_KEYS.cycleSequenceIndex,
        String(patch.cycleSequenceIndex)
      );
    }
  };

  if (db) {
    await apply(db);
    return;
  }
  await withTransactionAsync(apply);
}

/** 当前生效的训练阶段 id；未设置时为空 */
export async function getActivePhaseId(db?: SQLiteDatabase): Promise<string | null> {
  const value = await getSetting(SETTING_KEYS.activePhaseId, db);
  return value != null && value.trim() !== '' ? value : null;
}

export async function setActivePhaseId(
  phaseId: string | null,
  db?: SQLiteDatabase
): Promise<void> {
  if (phaseId == null) {
    await deleteSetting(SETTING_KEYS.activePhaseId, db);
    return;
  }
  await setSetting(SETTING_KEYS.activePhaseId, phaseId, db);
}
