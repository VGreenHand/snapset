import type { SQLiteDatabase } from 'expo-sqlite';

import type { CustomCyclePreset, CycleSettings } from '../../types/domain';
import { getDatabase, withTransactionAsync } from '../database';
import { newId } from '../ids';
import { WEEK_TYPE_IDS } from '../schema';

declare module '../../types/domain' {
  interface CycleSettings {
    /** 周期顺序中的当前步骤下标（仅本地 app_settings.cycle_index） */
    cycleIndex: number;
  }
}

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
  cycleIndex: 'cycle_index',
  customCyclePresets: 'custom_cycle_presets',
  activePhaseId: 'active_phase_id',
  activeSessionId: 'active_session_id',
  /** 进行中训练日志里「本次不做」的动作快照 id（仅本地运行态，不参与导出） */
  ACTIVE_SKIPPED_EXERCISE_IDS: 'active_skipped_exercise_ids',
  /** 进行中训练日志里用户手动临时加入的动作快照 id（仅本地运行态，不参与导出） */
  ACTIVE_ADHOC_EXERCISE_IDS: 'active_adhoc_exercise_ids',
  restEndTimestamp: 'rest_end_timestamp',
  restStartTimestamp: 'rest_start_timestamp',
  restSessionId: 'rest_session_id',
  restSessionExerciseId: 'rest_session_exercise_id',
  autoOpenRestModal: 'auto_open_rest_modal',
  /** 进行中训练日志上次从训练计划同步的标记（仅本地运行态，不参与导出） */
  planSyncState: 'plan_sync_state',
  /** 未活跃超时自动结束训练阈值（分钟，0 表示关闭；默认 120） */
  inactivityTimeoutMinutes: 'inactivity_timeout_minutes',
} as const;

export type SettingKey = (typeof SETTING_KEYS)[keyof typeof SETTING_KEYS];

export interface RestTimerState {
  /** 倒计时结束时间戳（毫秒）；空表示没有进行中的倒计时 */
  restEndTimestamp: number | null;
  /** 本轮休息开始时间戳（毫秒）；preset 重设时长时据此按已休息时间连续计算 */
  restStartTimestamp?: number | null;
  /** 倒计时归属的训练日志 */
  restSessionId: string | null;
  /** 当前触发休息的动作快照 id，用于大屏快捷时长写回动作级组间休息 */
  restSessionExerciseId?: string | null;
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
    'SELECT key, value FROM app_settings WHERE key IN (?, ?, ?, ?)',
    [
      SETTING_KEYS.restEndTimestamp,
      SETTING_KEYS.restStartTimestamp,
      SETTING_KEYS.restSessionId,
      SETTING_KEYS.restSessionExerciseId,
    ]
  );
  const values = new Map(rows.map((row) => [row.key, row.value]));
  return {
    restEndTimestamp: parseTimestamp(values.get(SETTING_KEYS.restEndTimestamp)),
    restStartTimestamp: parseTimestamp(values.get(SETTING_KEYS.restStartTimestamp)),
    restSessionId: values.get(SETTING_KEYS.restSessionId) ?? null,
    restSessionExerciseId:
      values.get(SETTING_KEYS.restSessionExerciseId) ?? null,
  };
}

/** 同事务写入结束时间戳、本轮开始时间戳与归属日志，避免只恢复一半 */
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

    if (state.restStartTimestamp == null) {
      await removeSetting(tx, SETTING_KEYS.restStartTimestamp);
    } else {
      await writeSetting(
        tx,
        SETTING_KEYS.restStartTimestamp,
        String(state.restStartTimestamp)
      );
    }

    if (state.restSessionId == null) {
      await removeSetting(tx, SETTING_KEYS.restSessionId);
    } else {
      await writeSetting(tx, SETTING_KEYS.restSessionId, state.restSessionId);
    }

    if (state.restSessionExerciseId == null) {
      await removeSetting(tx, SETTING_KEYS.restSessionExerciseId);
    } else {
      await writeSetting(
        tx,
        SETTING_KEYS.restSessionExerciseId,
        state.restSessionExerciseId
      );
    }
  };

  if (db) {
    await apply(db);
    return;
  }
  await withTransactionAsync(apply);
}

/** 结束休息 / 到点 / 离开训练时清空倒计时运行态 */
export async function clearRestTimerState(db?: SQLiteDatabase): Promise<void> {
  const apply = async (tx: SQLiteDatabase): Promise<void> => {
    await removeSetting(tx, SETTING_KEYS.restEndTimestamp);
    await removeSetting(tx, SETTING_KEYS.restStartTimestamp);
    await removeSetting(tx, SETTING_KEYS.restSessionId);
    await removeSetting(tx, SETTING_KEYS.restSessionExerciseId);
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

/** 解析 active_skipped_exercise_ids：仅接受 JSON 字符串数组，非法内容回落空数组 */
function parseSkippedExerciseIds(raw: string | null | undefined): string[] {
  if (raw == null) {
    return [];
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item): item is string => typeof item === 'string' && item.length > 0
    );
  } catch {
    return [];
  }
}

/** 读取进行中训练日志的「本次不做」动作快照 id 列表 */
export async function getActiveSkippedExerciseIds(
  db?: SQLiteDatabase
): Promise<string[]> {
  const raw = await getSetting(
    SETTING_KEYS.ACTIVE_SKIPPED_EXERCISE_IDS,
    db
  );
  return parseSkippedExerciseIds(raw);
}

/** 持久化进行中训练日志的「本次不做」动作快照 id 列表；空列表时删除该键 */
export async function setActiveSkippedExerciseIds(
  ids: readonly string[],
  db?: SQLiteDatabase
): Promise<void> {
  const normalized = Array.from(
    new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))
  );
  if (normalized.length === 0) {
    await deleteSetting(SETTING_KEYS.ACTIVE_SKIPPED_EXERCISE_IDS, db);
    return;
  }
  await setSetting(
    SETTING_KEYS.ACTIVE_SKIPPED_EXERCISE_IDS,
    JSON.stringify(normalized),
    db
  );
}

/** 读取进行中训练日志里用户手动临时加入的动作快照 id 列表 */
export async function getActiveAdhocExerciseIds(
  db?: SQLiteDatabase
): Promise<string[]> {
  const raw = await getSetting(SETTING_KEYS.ACTIVE_ADHOC_EXERCISE_IDS, db);
  return parseSkippedExerciseIds(raw);
}

/** 持久化进行中训练日志里用户手动临时加入的动作快照 id 列表；空列表时删除该键 */
export async function setActiveAdhocExerciseIds(
  ids: readonly string[],
  db?: SQLiteDatabase
): Promise<void> {
  const normalized = Array.from(
    new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))
  );
  if (normalized.length === 0) {
    await deleteSetting(SETTING_KEYS.ACTIVE_ADHOC_EXERCISE_IDS, db);
    return;
  }
  await setSetting(
    SETTING_KEYS.ACTIVE_ADHOC_EXERCISE_IDS,
    JSON.stringify(normalized),
    db
  );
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

/** 读取 cycle_index：非法 / 负数归 0，非负整数化；配置了周期顺序时越界按长度取模 */
function parseCycleIndex(
  value: string | null | undefined,
  orderLength: number
): number {
  if (value == null || value.trim() === '') {
    return 0;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  const truncated = Math.trunc(parsed);
  if (truncated < 0) {
    return 0;
  }
  if (orderLength > 0 && truncated >= orderLength) {
    return truncated % orderLength;
  }
  return truncated;
}

/**
 * 一次性读取周期模式运行态（ADR 0001:12-13）：
 * 仅来自本地 app_settings，不参与同步，也不回写训练计划模板。
 * 默认值：关闭周期模式、当前周类型 = 内置 plain、未确认过任何自然周、空周期顺序、下标 0。
 */
export async function getCycleSettings(db?: SQLiteDatabase): Promise<CycleSettings> {
  const database = db ?? (await getDatabase());
  const rows = await database.getAllAsync<{ key: string; value: string | null }>(
    `SELECT key, value FROM app_settings WHERE key IN (?, ?, ?, ?, ?, ?)`,
    [
      SETTING_KEYS.cycleModeEnabled,
      SETTING_KEYS.currentWeekTypeId,
      SETTING_KEYS.weekTypeConfirmedWeek,
      SETTING_KEYS.cycleSequence,
      SETTING_KEYS.cycleSequenceIndex,
      SETTING_KEYS.cycleIndex,
    ]
  );
  const values = new Map(rows.map((row) => [row.key, row.value]));

  const rawWeekTypeId = values.get(SETTING_KEYS.currentWeekTypeId);
  const rawConfirmedWeek = values.get(SETTING_KEYS.weekTypeConfirmedWeek);
  const cycleSequenceIds = parseCsvIds(values.get(SETTING_KEYS.cycleSequence));
  const rawCycleIndex = values.get(SETTING_KEYS.cycleIndex);
  // 旧库仅有 cycle_sequence_index 时以其作为初始值，保持升级前后一致
  const rawLegacyIndex = values.get(SETTING_KEYS.cycleSequenceIndex);

  return {
    cycleModeEnabled: parseBooleanFlag(values.get(SETTING_KEYS.cycleModeEnabled)),
    currentWeekTypeId:
      rawWeekTypeId != null && rawWeekTypeId.trim() !== ''
        ? rawWeekTypeId
        : WEEK_TYPE_IDS.plain,
    confirmedWeekKey:
      rawConfirmedWeek != null && rawConfirmedWeek.trim() !== '' ? rawConfirmedWeek : null,
    cycleSequenceIds,
    cycleSequenceIndex: parseSequenceIndex(values.get(SETTING_KEYS.cycleSequenceIndex)),
    cycleIndex: parseCycleIndex(
      rawCycleIndex !== undefined ? rawCycleIndex : rawLegacyIndex,
      cycleSequenceIds.filter((id) => id.trim().length > 0).length
    ),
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
    if (patch.cycleIndex !== undefined) {
      const normalized = Number.isFinite(patch.cycleIndex)
        ? Math.max(0, Math.trunc(patch.cycleIndex))
        : 0;
      await writeSetting(tx, SETTING_KEYS.cycleIndex, String(normalized));
    }
  };

  if (db) {
    await apply(db);
    return;
  }
  await withTransactionAsync(apply);
}

/** 解析 app_settings.custom_cycle_presets：非法 JSON 或字段不完整时静默忽略 */
function parseCustomCyclePresets(raw: string | null | undefined): CustomCyclePreset[] {
  if (raw == null || raw.trim() === '') {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const presets: CustomCyclePreset[] = [];
    for (const item of parsed) {
      if (item == null || typeof item !== 'object') {
        continue;
      }
      const record = item as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id.trim() : '';
      const name = typeof record.name === 'string' ? record.name.trim() : '';
      const sequence = Array.isArray(record.sequence)
        ? record.sequence
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0)
        : [];
      if (id.length > 0 && name.length > 0 && sequence.length > 0) {
        presets.push({ id, name, sequence });
      }
    }
    return presets;
  } catch {
    return [];
  }
}

/** 读取已保存的自定义周期预设（仅本地 app_settings，不参与同步） */
export async function getCustomCyclePresets(
  db?: SQLiteDatabase
): Promise<CustomCyclePreset[]> {
  const raw = await getSetting(SETTING_KEYS.customCyclePresets, db);
  return parseCustomCyclePresets(raw);
}

/** 覆盖写入自定义周期预设列表 */
export async function saveCustomCyclePresets(
  presets: readonly CustomCyclePreset[],
  db?: SQLiteDatabase
): Promise<void> {
  await setSetting(SETTING_KEYS.customCyclePresets, JSON.stringify(presets), db);
}

/**
 * 追加一个自定义周期预设并立即持久化。
 * name 留空时按已有数量自动命名（如「自定义循环 2」）；sequence 为空时拒绝保存。
 */
export async function saveCustomCyclePreset(
  name: string,
  sequence: readonly string[],
  db?: SQLiteDatabase
): Promise<CustomCyclePreset> {
  const cleanedSequence = sequence
    .map((weekTypeId) => weekTypeId.trim())
    .filter((weekTypeId) => weekTypeId.length > 0);
  if (cleanedSequence.length === 0) {
    throw new Error('自定义循环不能为空');
  }

  const run = async (database: SQLiteDatabase): Promise<CustomCyclePreset> => {
    const existing = await getCustomCyclePresets(database);
    const trimmedName = name.trim();
    let resolvedName = trimmedName;
    if (resolvedName.length === 0) {
      const usedNames = new Set(existing.map((preset) => preset.name));
      let index = existing.length + 1;
      resolvedName = `自定义循环 ${index}`;
      while (usedNames.has(resolvedName)) {
        index += 1;
        resolvedName = `自定义循环 ${index}`;
      }
    }
    const preset: CustomCyclePreset = {
      id: newId(),
      name: resolvedName,
      sequence: cleanedSequence,
    };
    await saveCustomCyclePresets([...existing, preset], database);
    return preset;
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
}

/** 删除指定自定义周期预设；返回是否命中并持久化新列表 */
export async function deleteCustomCyclePreset(
  id: string,
  db?: SQLiteDatabase
): Promise<boolean> {
  const run = async (database: SQLiteDatabase): Promise<boolean> => {
    const existing = await getCustomCyclePresets(database);
    const next = existing.filter((preset) => preset.id !== id);
    if (next.length === existing.length) {
      return false;
    }
    await saveCustomCyclePresets(next, database);
    return true;
  };

  if (db) {
    return run(db);
  }
  return withTransactionAsync(run);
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

/**
 * 正式组完成后是否自动打开大屏倒计时；默认关闭（'0'）。
 * 首次读取时若键不存在会补写 '0'，保证持久化配置有明确默认值。
 */
export async function getAutoOpenRestModal(db?: SQLiteDatabase): Promise<boolean> {
  const raw = await getSetting(SETTING_KEYS.autoOpenRestModal, db);
  if (raw == null) {
    await setSetting(SETTING_KEYS.autoOpenRestModal, '0', db);
    return false;
  }
  return parseBooleanFlag(raw);
}

/** 持久化正式组完成后自动打开大屏倒计时的开关（'1' 开启 / '0' 关闭） */
export async function setAutoOpenRestModal(
  enabled: boolean,
  db?: SQLiteDatabase
): Promise<void> {
  await setSetting(SETTING_KEYS.autoOpenRestModal, enabled ? '1' : '0', db);
}

/**
 * 未活跃超时自动结束训练阈值的合法档位（分钟）。
 * `0` 表示关闭自动结束；默认档位 120 分钟。
 */
export const INACTIVITY_TIMEOUT_MINUTE_OPTIONS = [0, 60, 90, 120, 180] as const;

export type InactivityTimeoutMinutes = (typeof INACTIVITY_TIMEOUT_MINUTE_OPTIONS)[number];

/** 未活跃超时默认阈值（分钟）：120 分钟 */
export const DEFAULT_INACTIVITY_TIMEOUT_MINUTES: InactivityTimeoutMinutes = 120;

/** 把任意数值归一化到合法档位；非法值回落到默认 120 分钟 */
export function normalizeInactivityTimeoutMinutes(value: unknown): InactivityTimeoutMinutes {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) {
    return DEFAULT_INACTIVITY_TIMEOUT_MINUTES;
  }
  const truncated = Math.trunc(parsed);
  return (INACTIVITY_TIMEOUT_MINUTE_OPTIONS as readonly number[]).includes(truncated)
    ? (truncated as InactivityTimeoutMinutes)
    : DEFAULT_INACTIVITY_TIMEOUT_MINUTES;
}

/**
 * 读取未活跃超时自动结束训练阈值（分钟）；默认 120，0 表示关闭。
 * 首次读取时若键不存在会补写默认值，保证持久化配置有明确默认值；
 * 非法 / 越界档位回落到 120。
 */
export async function getInactivityTimeoutMinutes(
  db?: SQLiteDatabase
): Promise<InactivityTimeoutMinutes> {
  const raw = await getSetting(SETTING_KEYS.inactivityTimeoutMinutes, db);
  if (raw == null || raw.trim() === '') {
    await setSetting(
      SETTING_KEYS.inactivityTimeoutMinutes,
      String(DEFAULT_INACTIVITY_TIMEOUT_MINUTES),
      db
    );
    return DEFAULT_INACTIVITY_TIMEOUT_MINUTES;
  }
  return normalizeInactivityTimeoutMinutes(raw);
}

/** 持久化未活跃超时自动结束训练阈值（分钟）；非法值归一化到合法档位 */
export async function setInactivityTimeoutMinutes(
  minutes: number,
  db?: SQLiteDatabase
): Promise<InactivityTimeoutMinutes> {
  const normalized = normalizeInactivityTimeoutMinutes(minutes);
  await setSetting(
    SETTING_KEYS.inactivityTimeoutMinutes,
    String(normalized),
    db
  );
  return normalized;
}
