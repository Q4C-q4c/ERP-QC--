/**
 * 备份与恢复：单个 JSON 文件 { version, exportedAt, tables: { 每张表全部行 } }。
 * 导入时先完整校验 version 与 12 张表齐全，校验通过后才在单事务内整库替换；
 * 校验失败或写入失败时不改动现有数据（事务回滚）。
 */
import { db, TABLE_NAMES, type TableName } from '../db/schema';
import { fileTimestamp } from './date';

export interface BackupFile {
  version: 1;
  exportedAt: string;
  tables: Record<TableName, unknown[]>;
}

export type ValidationResult =
  | { ok: true; backup: BackupFile }
  | { ok: false; message: string };

export async function buildBackup(): Promise<BackupFile> {
  const tables = {} as Record<TableName, unknown[]>;
  for (const name of TABLE_NAMES) {
    tables[name] = await db.table(name).toArray();
  }
  return { version: 1, exportedAt: new Date().toISOString(), tables };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 校验备份文件结构（不接触数据库） */
export function validateBackup(input: unknown): ValidationResult {
  if (!isPlainObject(input)) return { ok: false, message: '备份文件不是有效的 JSON 对象' };
  if (input.version !== 1) return { ok: false, message: '备份文件版本不受支持（需要 version = 1）' };
  const tables = input.tables;
  if (!isPlainObject(tables)) return { ok: false, message: '备份文件缺少 tables 数据' };
  for (const name of TABLE_NAMES) {
    const rows = tables[name];
    if (!Array.isArray(rows)) return { ok: false, message: `备份文件缺少数据表：${name}` };
    for (const row of rows) {
      if (!isPlainObject(row)) return { ok: false, message: `数据表 ${name} 中存在无效记录` };
    }
  }
  const normalized = {} as Record<TableName, unknown[]>;
  for (const name of TABLE_NAMES) normalized[name] = tables[name] as unknown[];
  return {
    ok: true,
    backup: {
      version: 1,
      exportedAt: typeof input.exportedAt === 'string' ? input.exportedAt : new Date().toISOString(),
      tables: normalized,
    },
  };
}

/** 生成备份 JSON 文本并触发浏览器下载，返回文件名 */
export async function downloadBackup(): Promise<{ filename: string; counts: Record<TableName, number> }> {
  const backup = await buildBackup();
  const filename = `qc-backup-${fileTimestamp()}.json`;
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  const counts = {} as Record<TableName, number>;
  for (const name of TABLE_NAMES) counts[name] = backup.tables[name].length;
  return { filename, counts };
}

/** 导入备份（整库事务替换）；失败时现有数据保持不变 */
export async function importBackup(input: unknown): Promise<{ ok: true; counts: Record<TableName, number> } | { ok: false; message: string }> {
  const checked = validateBackup(input);
  if (!checked.ok) return checked;
  const { backup } = checked;
  try {
    await db.transaction('rw', db.tables, async () => {
      for (const name of TABLE_NAMES) {
        const table = db.table(name);
        await table.clear();
        const rows = backup.tables[name];
        if (rows.length > 0) await table.bulkAdd(rows);
      }
    });
    const counts = {} as Record<TableName, number>;
    for (const name of TABLE_NAMES) counts[name] = backup.tables[name].length;
    return { ok: true, counts };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('[QC] 导入备份失败：', error);
    return { ok: false, message: `导入失败，数据已回滚（${detail}）` };
  }
}
