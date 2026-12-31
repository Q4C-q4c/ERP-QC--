/**
 * 种子数据与初始化：
 *  - 预置 14 个会计科目、1 个主仓库、1 条账套记录；
 *  - 「从零开始」只建账套 + 科目 + 仓库（商品与往来为空，便于直接体验空状态）；
 *  - 「载入演示数据」在基础资料之上，经真实过账服务生成 2 笔采购 + 2 笔销售 + 1 笔收款。
 */
import type { Account, Company, Partner, Product, Warehouse } from '../domain/types';
import { addDays, currentPeriod, nowIso, todayStr } from '../utils/date';
import { newId } from '../utils/id';
import { db } from './schema';
import { purchaseService } from '../services/purchase-service';
import { salesService } from '../services/sales-service';
import { paymentService } from '../services/payment-service';
import type { Fail, Result } from '../services/result';

export const DEFAULT_COMPANY_ID = 'default';
export const DEFAULT_WAREHOUSE_ID = 'wh-main';

/** 预置 14 个科目（与 domain/voucher.ts 的科目编码一致） */
export const PRESET_ACCOUNTS: Account[] = [
  { code: '1001', name: '库存现金', category: '资产', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '1002', name: '银行存款', category: '资产', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '1122', name: '应收账款', category: '资产', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '1405', name: '库存商品', category: '资产', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '2202', name: '应付账款', category: '负债', direction: 'credit', isLeaf: true, isSystem: true },
  { code: '2203', name: '预收账款', category: '负债', direction: 'credit', isLeaf: true, isSystem: true },
  { code: '2221', name: '应交税费', category: '负债', direction: 'credit', isLeaf: true, isSystem: true },
  { code: '3001', name: '实收资本', category: '权益', direction: 'credit', isLeaf: true, isSystem: true },
  { code: '3103', name: '本年利润', category: '权益', direction: 'credit', isLeaf: true, isSystem: true },
  { code: '3104', name: '利润分配', category: '权益', direction: 'credit', isLeaf: true, isSystem: true },
  { code: '6001', name: '主营业务收入', category: '收入', direction: 'credit', isLeaf: true, isSystem: true },
  { code: '6401', name: '主营业务成本', category: '费用', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '6602', name: '管理费用', category: '费用', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '6603', name: '财务费用', category: '费用', direction: 'debit', isLeaf: true, isSystem: true },
];

export const DEFAULT_WAREHOUSE: Warehouse = {
  id: DEFAULT_WAREHOUSE_ID,
  name: '主仓库',
  isDefault: true,
};

/** 示例商品（6 条）：仅载入演示数据时写入 */
export const SAMPLE_PRODUCTS: Array<Omit<Product, 'id' | 'isActive' | 'createdAt'>> = [
  { code: 'P-0001', name: '六角螺栓 M8', spec: 'M8×30', unit: '个', category: '紧固件', purchasePrice: 250, salePrice: 500, safetyStock: 50 },
  { code: 'P-0002', name: '不锈钢螺母 M8', spec: 'M8', unit: '个', category: '紧固件', purchasePrice: 180, salePrice: 350, safetyStock: 50 },
  { code: 'P-0003', name: '三角带 A-1200', spec: 'A-1200', unit: '条', category: '传动件', purchasePrice: 800, salePrice: 1500, safetyStock: 10 },
  { code: 'P-0004', name: '深沟球轴承 6204', spec: '6204-2RS', unit: '个', category: '轴承', purchasePrice: 1800, salePrice: 3000, safetyStock: 10 },
  { code: 'P-0005', name: '电焊条 J422 φ3.2', spec: '5kg/包', unit: '包', category: '焊接材料', purchasePrice: 2800, salePrice: 4500, safetyStock: 5 },
  { code: 'P-0006', name: '切割片 105mm', spec: '105×1.2×16', unit: '片', category: '磨具', purchasePrice: 120, salePrice: 250, safetyStock: 100 },
];

/** 示例往来单位（4 条）：仅载入演示数据时写入 */
export const SAMPLE_PARTNERS: Array<Omit<Partner, 'id' | 'isActive' | 'createdAt'>> = [
  { code: 'C-0001', name: 'A 五金厂', type: 'supplier', contact: '王经理', phone: '13800000001' },
  { code: 'C-0002', name: '永固建材', type: 'supplier', contact: '李经理', phone: '13800000002' },
  { code: 'C-0003', name: 'B 便利店', type: 'customer', contact: '张老板', phone: '13800000003' },
  { code: 'C-0004', name: '鑫源便利店', type: 'customer', contact: '刘老板', phone: '13800000004' },
];

export async function getCompany(): Promise<Company | undefined> {
  return db.companies.get(DEFAULT_COMPANY_ID);
}

/**
 * 初始化账套基础数据（幂等）：账套记录 + 预置科目 + 主仓库。
 * 不写入商品、往来单位与任何单据。
 */
export async function initializeBase(companyName = '演示账套'): Promise<Company> {
  return db.transaction('rw', [db.companies, db.accounts, db.warehouses], async () => {
    let company = await db.companies.get(DEFAULT_COMPANY_ID);
    if (!company) {
      company = {
        id: DEFAULT_COMPANY_ID,
        name: companyName,
        taxEnabled: false,
        taxRate: 13,
        startDate: `${currentPeriod()}-01`,
        initialized: true,
      };
      await db.companies.put(company);
    }
    for (const account of PRESET_ACCOUNTS) {
      const exists = await db.accounts.get(account.code);
      if (!exists) await db.accounts.put({ ...account });
    }
    const warehouse = await db.warehouses.get(DEFAULT_WAREHOUSE_ID);
    if (!warehouse) await db.warehouses.put({ ...DEFAULT_WAREHOUSE });
    return company;
  });
}

/** 写入示例商品与往来单位（按编码幂等），返回编码 → id 映射 */
async function ensureSampleMasterData(): Promise<{
  products: Map<string, string>;
  partners: Map<string, string>;
}> {
  const products = new Map<string, string>();
  const partners = new Map<string, string>();
  await db.transaction('rw', [db.products, db.partners], async () => {
    for (const sample of SAMPLE_PRODUCTS) {
      let row = await db.products.where('code').equals(sample.code).first();
      if (!row) {
        const id = newId();
        row = { ...sample, id, isActive: true, createdAt: nowIso() };
        await db.products.add(row);
      }
      products.set(sample.code, row.id);
    }
    for (const sample of SAMPLE_PARTNERS) {
      let row = await db.partners.where('code').equals(sample.code).first();
      if (!row) {
        const id = newId();
        row = { ...sample, id, isActive: true, openingReceivable: 0, openingPayable: 0, createdAt: nowIso() };
        await db.partners.add(row);
      }
      partners.set(sample.code, row.id);
    }
  });
  return { products, partners };
}

/** 演示单日期：取「今天往前 n 天」，若跨月则收拢到当月 1 日，保证当月看板有数据 */
function demoDate(daysAgo: number): string {
  const candidate = addDays(todayStr(), -daysAgo);
  const period = currentPeriod();
  if (candidate.slice(0, 7) !== period) return `${period}-01`;
  return candidate;
}

/**
 * 载入演示数据：2 笔采购入库、2 笔销售出库、1 笔收款（均为真实过账，带凭证与流水）。
 * 已存在任何采购/销售单时拒绝，避免重复灌数。
 */
export async function loadDemoData(): Promise<Result<{ purchases: number; sales: number; receipts: number }>> {
  await initializeBase();
  const existingPurchase = await db.purchaseBills.count();
  const existingSales = await db.salesBills.count();
  if (existingPurchase > 0 || existingSales > 0) {
    return {
      ok: false,
      code: 'E-VALIDATION',
      message: '当前账套已有业务单据，为避免重复不再载入演示数据；如需重新体验请先在设置页清空业务数据',
    };
  }
  const { products, partners } = await ensureSampleMasterData();
  const p = (code: string): string => products.get(code) ?? '';
  const supplierA = partners.get('C-0001') ?? '';
  const supplierB = partners.get('C-0002') ?? '';
  const customerB = partners.get('C-0003') ?? '';
  const customerX = partners.get('C-0004') ?? '';
  const warehouseId = DEFAULT_WAREHOUSE_ID;

  const steps: Array<() => Promise<Result<object>>> = [
    async () => {
      const draft = await purchaseService.saveDraft({
        date: demoDate(4),
        supplierId: supplierA,
        warehouseId,
        operator: '演示数据',
        remark: '演示采购：紧固件补货',
        items: [
          { productId: p('P-0001'), qty: 100, price: 250 },
          { productId: p('P-0002'), qty: 80, price: 180 },
        ],
      });
      if (!draft.ok) return draft;
      return purchaseService.post(draft.id);
    },
    async () => {
      const draft = await purchaseService.saveDraft({
        date: demoDate(3),
        supplierId: supplierB,
        warehouseId,
        operator: '演示数据',
        remark: '演示采购：轴承与切割片',
        items: [
          { productId: p('P-0004'), qty: 30, price: 1800 },
          { productId: p('P-0006'), qty: 200, price: 120 },
        ],
      });
      if (!draft.ok) return draft;
      return purchaseService.post(draft.id);
    },
    async () => {
      const draft = await salesService.saveDraft({
        date: demoDate(2),
        customerId: customerB,
        warehouseId,
        operator: '演示数据',
        remark: '演示销售：便利店补货',
        items: [
          { productId: p('P-0001'), qty: 30, price: 500 },
          { productId: p('P-0002'), qty: 20, price: 350 },
        ],
      });
      if (!draft.ok) return draft;
      return salesService.post(draft.id);
    },
    async () => {
      const draft = await salesService.saveDraft({
        date: demoDate(1),
        customerId: customerX,
        warehouseId,
        operator: '演示数据',
        remark: '演示销售：轴承与切割片',
        items: [
          { productId: p('P-0004'), qty: 8, price: 3000 },
          { productId: p('P-0006'), qty: 60, price: 250 },
        ],
      });
      if (!draft.ok) return draft;
      return salesService.post(draft.id);
    },
    async () => {
      // 找到 B 便利店最早的一张已过账销售单，收款 100 元核销到该单
      const sales = await db.salesBills.where('customerId').equals(customerB).toArray();
      const target = sales.filter((b) => b.status === 'posted').sort((a, b) => a.billNo.localeCompare(b.billNo))[0];
      if (!target) return { ok: false, code: 'E-VALIDATION', message: '未找到可核销的销售单' } satisfies Fail;
      return paymentService.post({
        type: 'receive',
        partnerId: customerB,
        date: demoDate(0),
        amount: 10000,
        account: 'bank',
        operator: '演示数据',
        remark: '演示收款：收回部分货款',
        allocations: [{ billId: target.id, amount: 10000 }],
      });
    },
  ];

  for (const step of steps) {
    const result = await step();
    if (!result.ok) return { ok: false, code: result.code, message: `载入演示数据失败：${result.message}` };
  }
  return { ok: true, purchases: 2, sales: 2, receipts: 1 };
}

/** 清空业务数据：删除单据、库存、流水、凭证、序列，保留账套 / 科目 / 商品 / 往来 / 仓库 */
export async function clearBusinessData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.purchaseBills, db.salesBills, db.stocks, db.stockLedgers, db.paymentBills, db.vouchers, db.sequences],
    async () => {
      await Promise.all([
        db.purchaseBills.clear(),
        db.salesBills.clear(),
        db.stocks.clear(),
        db.stockLedgers.clear(),
        db.paymentBills.clear(),
        db.vouchers.clear(),
        db.sequences.clear(),
      ]);
    }
  );
}

/** 重置出厂：清空全部 12 张表后重新初始化账套基础数据（商品与往来为空） */
export async function resetFactory(): Promise<Company> {
  await db.transaction(
    'rw',
    [
      db.companies,
      db.accounts,
      db.products,
      db.partners,
      db.warehouses,
      db.purchaseBills,
      db.salesBills,
      db.stocks,
      db.stockLedgers,
      db.paymentBills,
      db.vouchers,
      db.sequences,
    ],
    async () => {
      await Promise.all([
        db.companies.clear(),
        db.accounts.clear(),
        db.products.clear(),
        db.partners.clear(),
        db.warehouses.clear(),
        db.purchaseBills.clear(),
        db.salesBills.clear(),
        db.stocks.clear(),
        db.stockLedgers.clear(),
        db.paymentBills.clear(),
        db.vouchers.clear(),
        db.sequences.clear(),
      ]);
    }
  );
  return initializeBase();
}
