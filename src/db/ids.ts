import { randomUUID } from 'expo-crypto';

/** 客户端生成的 UUID v4，跨设备稳定 */
export function newId(): string {
  return randomUUID();
}

/** ISO-8601 UTC 时间戳 */
export function nowIso(): string {
  return new Date().toISOString();
}

/** 本地日期 YYYY-MM-DD，训练日历分组键 */
export function toLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
