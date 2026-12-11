import type { SQLiteDatabase } from 'expo-sqlite';

import { getDatabase, withTransactionAsync } from '../database';

/**
 * app_settings 的键：仅本地运行态，不参与同步。
 * 与 docs/PLAN.md §3 的注释保持一一对应。
 */
export const SETTING_KEYS = {
  cycleModeEnabled: 'cycle_mode_enabled',
  currentWeekTypeId: 'current_week_type_id',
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
