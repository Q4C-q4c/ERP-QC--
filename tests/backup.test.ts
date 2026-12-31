import 'fake-indexeddb/auto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db, TABLE_NAMES } from '../src/db/schema';
import { initializeBase } from '../src/db/seed';
import { saveProduct } from '../src/services/master-service';
import { buildBackup, importBackup, validateBackup } from '../src/utils/backup';

beforeEach(async () => {
  await db.open();
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear();
  });
  await initializeBase('备份测试账套');
});

afterAll(() => {
  db.close();
});

describe('备份校验与恢复', () => {
  it('备份包含全部 12 张表，校验通过后可整库恢复', async () => {
    const product = await saveProduct({ code: 'P-0001', name: '六角螺栓 M8', unit: '个', isActive: true });
    if (!product.ok) throw new Error(product.message);
    expect(await db.products.count()).toBe(1);
    await db.products.add({
      id: 'extra-product',
      code: 'P-9999',
      name: '备份前新增的商品',
      unit: '个',
      isActive: true,
      createdAt: '2026-12-21T00:00:00.000Z',
    });

    const backup = await buildBackup();
    expect(backup.version).toBe(1);
    for (const name of TABLE_NAMES) expect(Array.isArray(backup.tables[name])).toBe(true);
    expect(backup.tables.products).toHaveLength(2);
    expect(validateBackup(JSON.parse(JSON.stringify(backup))).ok).toBe(true);

    // 备份之后又新增一个商品，再导入备份 → 回到备份时点
    await db.products.add({
      id: 'after-backup',
      code: 'P-8888',
      name: '备份后新增的商品',
      unit: '个',
      isActive: true,
      createdAt: '2026-12-22T00:00:00.000Z',
    });
    expect(await db.products.count()).toBe(3);

    const result = await importBackup(JSON.parse(JSON.stringify(backup)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.counts.products).toBe(2);
    expect(await db.products.count()).toBe(2);
    expect(await db.products.get('extra-product')).toBeTruthy();
    expect(await db.products.get('after-backup')).toBeUndefined();
    expect((await db.companies.get('default'))?.name).toBe('备份测试账套');
  });

  it('拒绝版本不符、缺少数据表或记录格式错误的备份，且不改动现有数据', async () => {
    const before = await db.products.count();
    expect(validateBackup(null).ok).toBe(false);
    expect(validateBackup({ version: 2, exportedAt: '', tables: {} }).ok).toBe(false);
    expect(validateBackup({ version: 1, exportedAt: '', tables: {} }).ok).toBe(false);

    const good = await buildBackup();
    const missingTable = { ...good, tables: { ...good.tables, vouchers: undefined } };
    const res1 = await importBackup(missingTable);
    expect(res1.ok).toBe(false);

    const badRow = { ...good, tables: { ...good.tables, products: ['not-an-object'] } };
    const res2 = await importBackup(badRow);
    expect(res2.ok).toBe(false);

    expect(await db.products.count()).toBe(before);
    expect(await db.accounts.count()).toBeGreaterThan(0);
  });
});
