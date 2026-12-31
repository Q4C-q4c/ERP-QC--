/**
 * 单号 / 凭证号序列：按「前缀 + 期间（YYYYMM）」自增，必须在事务内调用。
 * 例如 CG-202612-0001、XS-202612-0001、SK-202612-0001、记-202612-0001。
 */
import { db } from '../db/schema';

export async function nextNo(prefix: string, date: string): Promise<string> {
  const period = date.slice(0, 7).replace('-', '');
  const id = `${prefix}|${period}`;
  const seq = await db.sequences.get(id);
  const next = (seq?.current ?? 0) + 1;
  await db.sequences.put({ id, prefix, period, current: next });
  return `${prefix}-${period}-${String(next).padStart(4, '0')}`;
}
