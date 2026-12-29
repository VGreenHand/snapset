import type { SQLiteDatabase } from 'expo-sqlite';
import { Dimensions, Platform } from 'react-native';

import { getDatabase, runSerializedDbWrite } from '../db/database';
import { nowIso } from '../db/ids';
import { getAppReleaseVersion } from './appVersion';

/**
 * 本地诊断日志（仅用于排查重启 / 倒计时 / 计划同步等问题）：
 * - 落盘 SQLite `diagnostic_logs`，自动滚动保留最新 800 条；
 * - 仅本地使用，绝不进入 backup.ts 的业务备份白名单；
 * - 所有写入均严格脱敏，绝不记录口令、邀请码等敏感内容；
 * - 任何日志失败都静默吞掉，绝不影响记组与训练主流程。
 */

export const DIAGNOSTIC_LOG_MAX_ROWS = 800;
export const DIAGNOSTIC_LOG_COPY_LIMIT = 150;
export const DIAGNOSTIC_LOG_TABLE = 'diagnostic_logs';

const PROCESS_STARTED_AT_MS = Date.now();
const REDACTED = '[REDACTED]';
const MAX_STRING_LENGTH = 600;
const MAX_DETAIL_LENGTH = 2400;

/** 敏感字段名模式：命中即整体脱敏 */
const SENSITIVE_KEY_PATTERN =
  /(pass(word|wd|phrase)?|pwd|secret|token|invite|邀请码|口令|密码|credential|authorization|cookie)/i;

/** 文本中形如「password: xxx」/「邀请码=xxx」的敏感片段脱敏 */
const SENSITIVE_TEXT_PATTERNS: readonly RegExp[] = [
  /((?:password|passwd|pwd|passphrase|secret|token|invite[_-]?code)\s*[:=：]\s*)([^\s,;，；]+)/gi,
  /((?:邀请码|口令|密码)\s*[:=：]?\s*)([^\s,;，；]+)/gi,
];

export type DiagnosticLogLevel = 'info' | 'warn' | 'error';

export interface DiagnosticLogEntry {
  id: number;
  createdAt: string;
  level: DiagnosticLogLevel;
  event: string;
  message: string | null;
  detail: string | null;
}

interface DiagnosticLogRow {
  id: number;
  created_at: string;
  level: DiagnosticLogLevel;
  event: string;
  message: string | null;
  detail: string | null;
}

export interface DiagnosticEnvironmentHeader {
  platform: string;
  osVersion: string;
  screenWidthDp: number;
  screenHeightDp: number;
  fontScale: number;
  appVersion: string | null;
  exactAlarmPermission: string;
}

/** 进程内冷启动起点（毫秒），用于冷启动耗时埋点 */
export function getProcessStartedAtMs(): number {
  return PROCESS_STARTED_AT_MS;
}

export function getColdStartElapsedMs(nowMs: number = Date.now()): number {
  return Math.max(0, nowMs - PROCESS_STARTED_AT_MS);
}

function sanitizeString(value: string, maxLength: number = MAX_STRING_LENGTH): string {
  let next = value;
  for (const pattern of SENSITIVE_TEXT_PATTERNS) {
    next = next.replace(pattern, (_match, prefix: string) => `${prefix}${REDACTED}`);
  }
  if (next.length > maxLength) {
    next = `${next.slice(0, maxLength)}…`;
  }
  return next;
}

/** 递归脱敏任意诊断详情：敏感键整项替换，字符串内敏感片段替换并截断 */
export function sanitizeDiagnosticValue(value: unknown, depth: number = 0): unknown {
  if (value == null) {
    return value;
  }
  if (typeof value === 'string') {
    return sanitizeString(value);
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (depth >= 3) {
    return '[Object]';
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, 20)
      .map((item) => sanitizeDiagnosticValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const sanitized: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = REDACTED;
      } else {
        sanitized[key] = sanitizeDiagnosticValue(entry, depth + 1);
      }
    }
    return sanitized;
  }
  return sanitizeString(String(value));
}

/**
 * 写入一条本地诊断日志：失败静默，不抛错；写入后滚动裁剪到最新 800 条。
 */
export async function logDiagnostic(
  event: string,
  detail?: Record<string, unknown> | string | null,
  level: DiagnosticLogLevel = 'info',
  db?: SQLiteDatabase
): Promise<void> {
  try {
    const createdAt = nowIso();
    const safeEvent = sanitizeString(event, 80);
    const safeLevel: DiagnosticLogLevel =
      level === 'warn' || level === 'error' ? level : 'info';

    let message: string | null = null;
    let detailText: string | null = null;
    if (typeof detail === 'string') {
      message = sanitizeString(detail);
    } else if (detail != null) {
      const serialized = JSON.stringify(sanitizeDiagnosticValue(detail));
      detailText = sanitizeString(serialized ?? 'null', MAX_DETAIL_LENGTH);
    }

    const writeRows = async (database: SQLiteDatabase): Promise<void> => {
      await database.runAsync(
        `INSERT INTO ${DIAGNOSTIC_LOG_TABLE} (created_at, level, event, message, detail)
         VALUES (?, ?, ?, ?, ?)`,
        [createdAt, safeLevel, safeEvent, message, detailText]
      );
      await database.runAsync(
        `DELETE FROM ${DIAGNOSTIC_LOG_TABLE}
         WHERE id NOT IN (
           SELECT id FROM ${DIAGNOSTIC_LOG_TABLE} ORDER BY id DESC LIMIT ?
         )`,
        [DIAGNOSTIC_LOG_MAX_ROWS]
      );
    };

    // 生产单例连接走串行写队列，防止日志写入插队钻入主流程事务或造成乱序穿插；
    // 测试显式传入 db 时直接复用传入连接，不破坏既有单测。
    if (db) {
      await writeRows(db);
    } else {
      await runSerializedDbWrite(writeRows);
    }
  } catch {
    // 诊断日志绝不能影响记组 / 训练主流程
  }
}

function mapDiagnosticRow(row: DiagnosticLogRow): DiagnosticLogEntry {
  return {
    id: row.id,
    createdAt: row.created_at,
    level: row.level,
    event: row.event,
    message: row.message,
    detail: row.detail,
  };
}

/** 读取最近日志（最新在前）；limit 夹在 1..800 */
export async function listDiagnosticLogs(
  limit: number = 200,
  db?: SQLiteDatabase
): Promise<DiagnosticLogEntry[]> {
  const database = db ?? (await getDatabase());
  const safeLimit = Math.min(
    Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 200)),
    DIAGNOSTIC_LOG_MAX_ROWS
  );
  const rows = await database.getAllAsync<DiagnosticLogRow>(
    `SELECT id, created_at, level, event, message, detail
     FROM ${DIAGNOSTIC_LOG_TABLE}
     ORDER BY id DESC
     LIMIT ?`,
    [safeLimit]
  );
  return rows.map(mapDiagnosticRow);
}

export async function countDiagnosticLogs(db?: SQLiteDatabase): Promise<number> {
  const database = db ?? (await getDatabase());
  const row = await database.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM ${DIAGNOSTIC_LOG_TABLE}`
  );
  return row?.count ?? 0;
}

export async function clearDiagnosticLogs(db?: SQLiteDatabase): Promise<void> {
  const run = async (database: SQLiteDatabase): Promise<void> => {
    await database.runAsync(`DELETE FROM ${DIAGNOSTIC_LOG_TABLE}`);
  };
  if (db) {
    await run(db);
    return;
  }
  await runSerializedDbWrite(run);
}

/**
 * 冷启动环境头：平台 / 系统版本 / 屏幕宽高 dp / fontScale / App 发版版本 / 精确闹钟权限。
 * exactAlarmPermission 由调用方探测后传入；未传或空值时回退 'unknown'，
 * 避免 logger 反向静态引用 restTimer 造成循环依赖。
 */
export function collectEnvironmentHeader(options?: {
  exactAlarmPermission?: string;
}): DiagnosticEnvironmentHeader {
  let width = 0;
  let height = 0;
  let fontScale = 1;
  try {
    const window = Dimensions.get('window');
    width = Math.round(window.width);
    height = Math.round(window.height);
    fontScale = Number.isFinite(window.fontScale) ? window.fontScale : 1;
  } catch {
    // 环境不可用时使用安全默认值
  }
  const exactAlarmPermission = options?.exactAlarmPermission?.trim();
  return {
    platform: Platform.OS,
    osVersion: String(Platform.Version ?? ''),
    screenWidthDp: width,
    screenHeightDp: height,
    fontScale,
    appVersion: getAppReleaseVersion(),
    exactAlarmPermission: exactAlarmPermission || 'unknown',
  };
}

/** 冷启动埋点：环境头 + 数据库打开耗时 + 进程启动到当前耗时 */
export async function logColdStart(input: {
  dbOpenMs: number | null;
  totalMs?: number;
  exactAlarmPermission?: string;
  db?: SQLiteDatabase;
}): Promise<void> {
  await logDiagnostic(
    'app_cold_start',
    {
      dbOpenMs: input.dbOpenMs,
      coldStartMs: input.totalMs ?? getColdStartElapsedMs(),
      ...collectEnvironmentHeader({
        exactAlarmPermission: input.exactAlarmPermission,
      }),
    },
    'info',
    input.db
  );
}

/** 全局未捕获错误埋点（消息 / 堆栈严格脱敏并截断） */
export async function logUncaughtError(
  error: unknown,
  context: string = 'global'
): Promise<void> {
  let name = 'Error';
  let message = '';
  let stack = '';
  if (error instanceof Error) {
    name = error.name || 'Error';
    message = error.message || '';
    stack = error.stack ?? '';
  } else {
    message = String(error);
  }
  await logDiagnostic(
    'uncaught_error',
    {
      context: sanitizeString(context, 80),
      name: sanitizeString(name, 80),
      message: sanitizeString(message, 400),
      stack: sanitizeString(stack, 1200),
    },
    'error'
  );
}

function formatLogLine(entry: DiagnosticLogEntry): string {
  const parts = [`[${entry.createdAt}]`, `[${entry.level}]`, entry.event];
  if (entry.message) {
    parts.push(entry.message);
  }
  if (entry.detail) {
    parts.push(entry.detail);
  }
  return parts.join(' ');
}

export interface BuildDiagnosticLogTextOptions {
  limit?: number;
  exactAlarmPermission?: string;
}

/**
 * 生成可复制的诊断日志文本（最新在前，默认最多 800 条，limit 夹在 1..800）。
 * 兼容旧版直接传数字 limit 的调用签名。
 */
export async function buildDiagnosticLogText(
  limitOrOptions:
    | number
    | BuildDiagnosticLogTextOptions = DIAGNOSTIC_LOG_MAX_ROWS,
  db?: SQLiteDatabase
): Promise<string> {
  const options: BuildDiagnosticLogTextOptions =
    typeof limitOrOptions === 'number'
      ? { limit: limitOrOptions }
      : limitOrOptions ?? {};
  const rawLimit = options.limit ?? DIAGNOSTIC_LOG_MAX_ROWS;
  const safeLimit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(1, Math.trunc(rawLimit)), DIAGNOSTIC_LOG_MAX_ROWS)
    : DIAGNOSTIC_LOG_MAX_ROWS;
  const entries = await listDiagnosticLogs(safeLimit, db);
  const header = [
    '# Snapset 诊断日志',
    `导出时间: ${nowIso()}`,
    'order: newest-first（最新在前）',
    `条数: ${entries.length}/${DIAGNOSTIC_LOG_MAX_ROWS}（导出上限 ${safeLimit}）`,
    `环境: ${JSON.stringify(
      collectEnvironmentHeader({
        exactAlarmPermission: options.exactAlarmPermission,
      })
    )}`,
  ];
  return [...header, ...entries.map(formatLogLine)].join('\n');
}
