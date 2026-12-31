/**
 * Dexie 数据库定义：单库 kis-lite-db，每个实体一张表，共 12 张表。
 * 为什么用 IndexedDB 而不是 localStorage：
 *  - ERP 是「单据 + 库存流水 + 凭证」的多表关联结构，数据可达数万行；
 *  - localStorage 只有约 5MB 且没有事务，无法保证多表写入的原子性。
 * 本文件只管表结构、索引与版本升级，不写业务规则；业务规则在 domain/ 与 services/。
 */
import Dexie, { type Table } from 'dexie';
import type {
  Account,
  Company,
  Partner,
  PaymentBill,
  Product,
  PurchaseBill,
  SalesBill,
  Sequence,
  Stock,
  StockLedger,
  Voucher,
  Warehouse,
} from '../domain/types';

export const DB_NAME = 'kis-lite-db';

export class KisLiteDB extends Dexie {
  companies!: Table<Company, string>;
  accounts!: Table<Account, string>;
  products!: Table<Product, string>;
  partners!: Table<Partner, string>;
  warehouses!: Table<Warehouse, string>;
  purchaseBills!: Table<PurchaseBill, string>;
  salesBills!: Table<SalesBill, string>;
  stocks!: Table<Stock, string>;
  stockLedgers!: Table<StockLedger, string>;
  paymentBills!: Table<PaymentBill, string>;
  vouchers!: Table<Voucher, string>;
  sequences!: Table<Sequence, string>;

  constructor() {
    super(DB_NAME);
    // version(1) 初始结构；后续字段变更必须升版本并写 upgrade 迁移，禁止删库重建
    this.version(1).stores({
      companies: 'id',
      accounts: 'code',
      // 注意：布尔值不能作为 IndexedDB 索引键，isActive 不建索引
      products: 'id, &code, name, category',
      partners: 'id, &code, name, type',
      warehouses: 'id',
      purchaseBills: 'id, &billNo, date, supplierId, status',
      salesBills: 'id, &billNo, date, customerId, status',
      stocks: 'id, productId, warehouseId',
      stockLedgers: 'id, productId, date, bizNo, warehouseId',
      paymentBills: 'id, &billNo, date, partnerId, type, status',
      vouchers: 'id, &voucherNo, period, date, sourceType, sourceId',
      sequences: 'id, prefix, period',
    });
  }
}

export const db = new KisLiteDB();

let openPromise: Promise<void> | null = null;

/**
 * 打开数据库（并发调用共享同一个 Promise，避免 StrictMode 下重复 open）。
 * 失败时关闭并重置，便于用户点击「重试」时重新尝试。
 */
export function ensureDbOpen(): Promise<void> {
  if (db.isOpen()) return Promise.resolve();
  if (!openPromise) {
    openPromise = db
      .open()
      .then(() => undefined)
      .catch((error: unknown) => {
        openPromise = null;
        try {
          db.close();
        } catch {
          // 忽略关闭异常
        }
        throw error;
      });
  }
  return openPromise;
}

/** 备份 / 导入涉及的全部表名（顺序固定，便于校验与阅读） */
export const TABLE_NAMES = [
  'companies',
  'accounts',
  'products',
  'partners',
  'warehouses',
  'purchaseBills',
  'salesBills',
  'stocks',
  'stockLedgers',
  'paymentBills',
  'vouchers',
  'sequences',
] as const;

export type TableName = (typeof TABLE_NAMES)[number];
