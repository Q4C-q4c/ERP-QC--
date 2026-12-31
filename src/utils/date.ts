/** 日期工具（统一出口，页面不自行拼日期字符串） */
import dayjs from 'dayjs';

/** 今天 YYYY-MM-DD */
export function todayStr(): string {
  return dayjs().format('YYYY-MM-DD');
}

/** 当前 ISO 时间戳（记录创建时间） */
export function nowIso(): string {
  return dayjs().toISOString();
}

/** 当前期间 YYYY-MM */
export function currentPeriod(): string {
  return dayjs().format('YYYY-MM');
}

/** 日期加减天数，返回 YYYY-MM-DD */
export function addDays(date: string, days: number): string {
  return dayjs(date).add(days, 'day').format('YYYY-MM-DD');
}

/** 某期间的第一天 YYYY-MM-DD */
export function firstDayOfPeriod(period: string): string {
  return `${period}-01`;
}

/** 用于文件名的时间戳 YYYYMMDD-HHmmss */
export function fileTimestamp(): string {
  return dayjs().format('YYYYMMDD-HHmmss');
}

/** 判断字符串是否为合法的 YYYY-MM-DD 日期 */
export function isValidDateStr(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).format('YYYY-MM-DD') === value;
}

/** 期间偏移，例如 shiftPeriod('2026-01', -1) → '2025-12' */
export function shiftPeriod(period: string, delta: number): string {
  return dayjs(`${period}-01`).add(delta, 'month').format('YYYY-MM');
}
