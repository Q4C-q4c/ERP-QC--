import 'fake-indexeddb/auto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/schema';
import { DEFAULT_WAREHOUSE_ID, initializeBase } from '../src/db/seed';
import { partnerBalances, purchaseBillOutstanding, saleBillOutstanding } from '../src/domain/arap';
import { formatMoney } from '../src/domain/money';
import { computeIncomeStatement, computeTrialBalance } from '../src/domain/reports';
import { stockKey } from '../src/domain/stock';
import { ACCOUNT } from '../src/domain/voucher';
import { savePartner, saveProduct } from '../src/services/master-service';
import { paymentService } from '../src/services/payment-service';
import { purchaseService } from '../src/services/purchase-service';
import { salesService } from '../src/services/sales-service';
import { voucherService } from '../src/services/voucher-service';

interface Master {
  supplierId: string;
  customerId: string;
  productId: string;
  product2Id: string;
}

let m: Master;

async function seedMaster(): Promise<Master> {
  const supplier = await savePartner({ code: 'C-0001', name: 'A 五金厂', type: 'supplier', isActive: true });
  const customer = await savePartner({ code: 'C-0003', name: 'B 便利店', type: 'customer', isActive: true });
  const product = await saveProduct({
    code: 'P-0001',
    name: '六角螺栓 M8',
    unit: '个',
    purchasePrice: 250,
    salePrice: 500,
    isActive: true,
  });
  const product2 = await saveProduct({
    code: 'P-0002',
    name: '不锈钢螺母 M8',
    unit: '个',
    purchasePrice: 180,
    salePrice: 350,
    isActive: true,
  });
  if (!supplier.ok || !customer.ok || !product.ok || !product2.ok) {
    throw new Error('初始化基础资料失败');
  }
  return {
    supplierId: supplier.id,
    customerId: customer.id,
    productId: product.id,
    product2Id: product2.id,
  };
}

beforeEach(async () => {
  await db.open();
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear();
  });
  await initializeBase('测试账套');
  m = await seedMaster();
});

afterAll(() => {
  db.close();
});

async function savePurchaseDraft(opts: {
  qty: number;
  price: number;
  date?: string;
  productId?: string;
  supplierId?: string;
}): Promise<string> {
  const res = await purchaseService.saveDraft({
    date: opts.date ?? '2026-12-05',
    supplierId: opts.supplierId ?? m.supplierId,
    warehouseId: DEFAULT_WAREHOUSE_ID,
    operator: '测试员',
    items: [{ productId: opts.productId ?? m.productId, qty: opts.qty, price: opts.price }],
  });
  if (!res.ok) throw new Error(`保存采购草稿失败：${res.message}`);
  return res.id;
}

async function postPurchase(opts: { qty: number; price: number; date?: string; productId?: string }) {
  const billId = await savePurchaseDraft(opts);
  const res = await purchaseService.post(billId);
  if (!res.ok) throw new Error(`采购过账失败：${res.message}`);
  return { billId, ...res };
}

async function saveSalesDraft(opts: { qty: number; price: number; date?: string; productId?: string }): Promise<string> {
  const res = await salesService.saveDraft({
    date: opts.date ?? '2026-12-10',
    customerId: m.customerId,
    warehouseId: DEFAULT_WAREHOUSE_ID,
    operator: '测试员',
    items: [{ productId: opts.productId ?? m.productId, qty: opts.qty, price: opts.price }],
  });
  if (!res.ok) throw new Error(`保存销售草稿失败：${res.message}`);
  return res.id;
}

async function postSale(opts: { qty: number; price: number; date?: string; productId?: string }) {
  const billId = await saveSalesDraft(opts);
  const res = await salesService.post(billId);
  if (!res.ok) throw new Error(`销售过账失败：${res.message}`);
  return { billId, ...res };
}

async function getStock(productId = m.productId) {
  return db.stocks.get(stockKey(productId, DEFAULT_WAREHOUSE_ID));
}

describe('采购入库过账（AC-2 / AC-11）', () => {
  it('过账后单号、库存、流水、应付、凭证五处一致', async () => {
    const billId = await savePurchaseDraft({ qty: 10, price: 1000 });
    const billBefore = await db.purchaseBills.get(billId);
    expect(billBefore?.billNo).toBe('CG-202612-0001');
    expect(billBefore?.status).toBe('draft');

    const res = await purchaseService.post(billId);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.bill.status).toBe('posted');
    expect(res.bill.totalAmount).toBe(10000);
    expect(res.voucherNo).toBe('记-202612-0001');

    // 库存：10 个、金额 100.00 元、均价 10.0000
    expect(await getStock()).toMatchObject({ qty: 10, amount: 10000, avgCost: 100000 });

    // 流水：1 条采购入库，结存 10 个 / 100.00 元
    const ledgers = await db.stockLedgers.toArray();
    expect(ledgers).toHaveLength(1);
    expect(ledgers[0]).toMatchObject({
      bizType: 'purchase',
      bizNo: 'CG-202612-0001',
      inQty: 10,
      outQty: 0,
      amount: 10000,
      unitCost: 100000,
      balanceQty: 10,
      balanceAmount: 10000,
    });

    // 往来：A 五金厂应付 100.00 元
    const supplier = await db.partners.get(m.supplierId);
    const purchases = await db.purchaseBills.toArray();
    const payments = await db.paymentBills.toArray();
    if (!supplier) throw new Error('供应商不存在');
    expect(partnerBalances(supplier, [], purchases, payments).payable).toBe(10000);

    // 凭证：借 库存商品 100.00 / 贷 应付账款 100.00，借贷相等
    const vouchers = await db.vouchers.toArray();
    expect(vouchers).toHaveLength(1);
    const voucher = vouchers[0];
    expect(voucher.sourceType).toBe('purchase');
    expect(voucher.sourceId).toBe(billId);
    expect(voucher.debitTotal).toBe(10000);
    expect(voucher.creditTotal).toBe(10000);
    expect(voucher.lines.map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.INVENTORY, 'debit', 10000],
      [ACCOUNT.AP, 'credit', 10000],
    ]);
  });

  it('采购 3 个 × 0.10 元 → 金额 0.30 元，无浮点尾差（AC-11）', async () => {
    const { bill } = await postPurchase({ qty: 3, price: 10 });
    expect(bill.totalAmount).toBe(30);
    expect(formatMoney(bill.totalAmount)).toBe('0.30');
    expect(await getStock()).toMatchObject({ qty: 3, amount: 30, avgCost: 1000 });
    const voucher = (await db.vouchers.toArray())[0];
    expect(voucher.debitTotal).toBe(30);
    expect(formatMoney(voucher.debitTotal)).toBe('0.30');
  });

  it('同一期间单号递增：CG-202612-0001、CG-202612-0002', async () => {
    const first = await postPurchase({ qty: 1, price: 100 });
    const second = await postPurchase({ qty: 1, price: 100 });
    expect(first.bill.billNo).toBe('CG-202612-0001');
    expect(second.bill.billNo).toBe('CG-202612-0002');
  });

  it('重复过账返回 E-DUP-BILL，只生成一张凭证（幂等）', async () => {
    const billId = await savePurchaseDraft({ qty: 10, price: 1000 });
    const first = await purchaseService.post(billId);
    expect(first.ok).toBe(true);
    const second = await purchaseService.post(billId);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('E-DUP-BILL');
    expect(await db.vouchers.count()).toBe(1);
    expect(await db.stockLedgers.count()).toBe(1);
    expect((await getStock())?.qty).toBe(10);
  });
});

describe('销售出库、移动加权成本与库存拦截（AC-3 / AC-4）', () => {
  async function buyTwice() {
    await postPurchase({ qty: 10, price: 1000, date: '2026-12-05' });
    await postPurchase({ qty: 10, price: 1200, date: '2026-12-06' });
  }

  it('销售 5 个 × 20.00 元：收入与成本两张凭证，结存 15 个 165.00 元，应收 100.00 元', async () => {
    await buyTwice();
    expect(await getStock()).toMatchObject({ qty: 20, amount: 22000, avgCost: 110000 });

    const { billId, bill } = await postSale({ qty: 5, price: 2000, date: '2026-12-10' });
    expect(bill.billNo).toBe('XS-202612-0001');
    expect(bill.totalAmount).toBe(10000);
    expect(bill.totalCost).toBe(5500);
    expect(bill.items[0].avgCost).toBe(110000);
    expect(bill.items[0].costAmount).toBe(5500);

    // 库存：15 个、165.00 元、均价 11.00
    expect(await getStock()).toMatchObject({ qty: 15, amount: 16500, avgCost: 110000 });

    // 销售流水
    const saleLedgers = (await db.stockLedgers.toArray()).filter((l) => l.bizType === 'sale');
    expect(saleLedgers).toHaveLength(1);
    expect(saleLedgers[0]).toMatchObject({
      bizNo: 'XS-202612-0001',
      outQty: 5,
      unitCost: 110000,
      amount: -5500,
      balanceQty: 15,
      balanceAmount: 16500,
    });

    // 两张凭证：收入 + 成本
    const vouchers = await db.vouchers.toArray();
    expect(vouchers).toHaveLength(4); // 2 张采购凭证 + 2 张销售凭证
    const saleVouchers = vouchers.filter((v) => v.sourceId === billId);
    expect(saleVouchers).toHaveLength(2);
    const income = saleVouchers.find((v) => v.sourceType === 'sale-income');
    const cost = saleVouchers.find((v) => v.sourceType === 'sale-cost');
    expect(income?.lines.map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.AR, 'debit', 10000],
      [ACCOUNT.REVENUE, 'credit', 10000],
    ]);
    expect(cost?.lines.map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.COST, 'debit', 5500],
      [ACCOUNT.INVENTORY, 'credit', 5500],
    ]);

    // 应收 100.00 元
    const customer = await db.partners.get(m.customerId);
    const sales = await db.salesBills.toArray();
    if (!customer) throw new Error('客户不存在');
    expect(partnerBalances(customer, sales, await db.purchaseBills.toArray(), []).receivable).toBe(10000);
  });

  it('库存不足：库存 3 个出库 5 个被拦截，单据保持草稿，无流水无凭证（AC-4）', async () => {
    await postPurchase({ qty: 3, price: 1000 });
    const voucherCountBefore = await db.vouchers.count();
    const ledgerCountBefore = await db.stockLedgers.count();

    const billId = await saveSalesDraft({ qty: 5, price: 2000 });
    const res = await salesService.post(billId);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe('E-STOCK-NEG');
    expect(res.message).toBe('库存不足：六角螺栓 M8 当前库存 3，本次出库 5');

    const bill = await db.salesBills.get(billId);
    expect(bill?.status).toBe('draft');
    expect(bill?.voucherIds).toEqual([]);
    expect(await getStock()).toMatchObject({ qty: 3, amount: 3000, avgCost: 100000 });
    expect(await db.stockLedgers.count()).toBe(ledgerCountBefore);
    expect(await db.vouchers.count()).toBe(voucherCountBefore);
  });

  it('全部卖完：结存数量 0、结存金额 0.00，成本合计等于入库金额', async () => {
    await postPurchase({ qty: 3, price: 10 }); // 0.30 元
    const sale1 = await postSale({ qty: 1, price: 50 });
    expect(sale1.bill.totalCost).toBe(10);
    const sale2 = await postSale({ qty: 2, price: 50 });
    expect(sale2.bill.totalCost).toBe(20);
    expect(await getStock()).toMatchObject({ qty: 0, amount: 0, avgCost: 0 });
    const totalCost = (await db.salesBills.toArray()).reduce((s, b) => s + (b.totalCost ?? 0), 0);
    expect(totalCost).toBe(30);
  });

  it('小数数量 × 单价按分四舍五入，无浮点尾差', async () => {
    await postPurchase({ qty: 1, price: 100, date: '2026-12-05' });
    const { bill } = await postSale({ qty: 0.333, price: 300 });
    // 0.333 × 3.00 = 0.999 元 → 1.00 元
    expect(bill.totalAmount).toBe(100);
    // 成本：0.333 × 1.00 元 = 0.333 元 → 0.33 元
    expect(bill.totalCost).toBe(33);
    expect(await getStock()).toMatchObject({ qty: 0.667, amount: 67 });
  });

  it('重复过账返回 E-DUP-BILL，凭证不重复生成', async () => {
    await postPurchase({ qty: 10, price: 1000 });
    const billId = await saveSalesDraft({ qty: 2, price: 2000 });
    const first = await salesService.post(billId);
    expect(first.ok).toBe(true);
    const second = await salesService.post(billId);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('E-DUP-BILL');
    const saleVouchers = (await db.vouchers.toArray()).filter((v) => v.sourceId === billId);
    expect(saleVouchers).toHaveLength(2);
    expect(await getStock()).toMatchObject({ qty: 8, amount: 8000 });
  });
});

describe('作废与红字冲销（AC-6）', () => {
  it('作废已过账销售单：库存与应收恢复，生成负数红字凭证，毛利归零，重复作废被拒绝', async () => {
    await postPurchase({ qty: 10, price: 1000, date: '2026-12-05' });
    await postPurchase({ qty: 10, price: 1200, date: '2026-12-06' });
    const { billId } = await postSale({ qty: 5, price: 2000, date: '2026-12-10' });

    // 作废前：应收账款 100.00，凭证 4 张（2 采购 + 2 销售）
    expect(await db.vouchers.count()).toBe(4);

    const res = await salesService.void(billId, '客户退回，重新开单', '2026-12-15');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.bill.status).toBe('void');
    expect(res.bill.voidReason).toBe('客户退回，重新开单');
    expect(res.reverseVoucherIds).toHaveLength(2);

    // 库存恢复：20 个 / 220.00 元 / 均价 11.00
    expect(await getStock()).toMatchObject({ qty: 20, amount: 22000, avgCost: 110000 });

    // 应收回到 0
    const customer = await db.partners.get(m.customerId);
    if (!customer) throw new Error('客户不存在');
    expect(
      partnerBalances(customer, await db.salesBills.toArray(), await db.purchaseBills.toArray(), []).receivable
    ).toBe(0);

    // 新增 2 张红字凭证：金额为负，原凭证标记已冲销
    const vouchers = await db.vouchers.toArray();
    expect(vouchers).toHaveLength(6);
    const reverses = vouchers.filter((v) => v.isReverse && v.sourceId === billId);
    expect(reverses).toHaveLength(2);
    for (const rev of reverses) {
      expect(rev.sourceType).toBe('reverse');
      expect(rev.debitTotal).toBeLessThan(0);
      expect(rev.debitTotal).toBe(rev.creditTotal);
    }
    const originals = vouchers.filter((v) => v.sourceId === billId && !v.isReverse);
    expect(originals).toHaveLength(2);
    for (const orig of originals) expect(orig.isReversed).toBe(true);

    // 本月利润表：收入 0、成本 0、利润 0
    const allVouchers = await db.vouchers.toArray();
    const income = computeIncomeStatement(allVouchers, '2026-12-01', '2026-12-31');
    expect(income.revenue).toBe(0);
    expect(income.cost).toBe(0);
    expect(income.totalProfit).toBe(0);

    // 再次作废 → E-ALREADY-VOID
    const again = await salesService.void(billId, '重复操作');
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('E-ALREADY-VOID');
    expect(await db.vouchers.count()).toBe(6);
  });

  it('作废采购单：冲回库存与应付，生成负数红字凭证', async () => {
    const { billId } = await postPurchase({ qty: 10, price: 1000 });
    const res = await purchaseService.void(billId, '录错单价', '2026-12-08');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.bill.status).toBe('void');
    expect(await getStock()).toMatchObject({ qty: 0, amount: 0, avgCost: 0 });

    const supplier = await db.partners.get(m.supplierId);
    if (!supplier) throw new Error('供应商不存在');
    expect(
      partnerBalances(supplier, [], await db.purchaseBills.toArray(), []).payable
    ).toBe(0);

    const vouchers = await db.vouchers.toArray();
    expect(vouchers).toHaveLength(2);
    const rev = vouchers.find((v) => v.isReverse);
    expect(rev?.lines.map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.INVENTORY, 'debit', -10000],
      [ACCOUNT.AP, 'credit', -10000],
    ]);
    expect(vouchers.find((v) => !v.isReverse)?.isReversed).toBe(true);

    const again = await purchaseService.void(billId, '重复作废');
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('E-ALREADY-VOID');
  });

  it('采购单已部分卖出时作废被拦截（库存不足冲回）', async () => {
    const { billId } = await postPurchase({ qty: 10, price: 1000 });
    await postSale({ qty: 5, price: 2000 });
    const res = await purchaseService.void(billId, '尝试作废');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('E-STOCK-NEG');
    expect((await db.purchaseBills.get(billId))?.status).toBe('posted');
    expect(await getStock()).toMatchObject({ qty: 5, amount: 5000 });
  });

  it('作废原因为空时拒绝作废', async () => {
    const { billId } = await postPurchase({ qty: 1, price: 100 });
    const res = await purchaseService.void(billId, '   ');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('E-VALIDATION');
    expect((await db.purchaseBills.get(billId))?.status).toBe('posted');
  });
});

describe('收付款与核销（AC-5）', () => {
  async function saleReady() {
    await postPurchase({ qty: 10, price: 1000 });
    const sale = await postSale({ qty: 5, price: 2000, date: '2026-12-10' });
    return sale.billId;
  }

  it('收款 60.00 元核销销售单：未收 40.00 元、应收 40.00 元，生成收款凭证', async () => {
    const saleId = await saleReady();
    const res = await paymentService.post({
      type: 'receive',
      partnerId: m.customerId,
      date: '2026-12-12',
      amount: 6000,
      account: 'bank',
      allocations: [{ billId: saleId, amount: 6000 }],
      operator: '测试员',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.billNo).toBe('SK-202612-0001');

    const sale = await db.salesBills.get(saleId);
    const payments = await db.paymentBills.toArray();
    if (!sale) throw new Error('销售单不存在');
    expect(saleBillOutstanding(sale, payments)).toBe(4000);

    const customer = await db.partners.get(m.customerId);
    if (!customer) throw new Error('客户不存在');
    const balance = partnerBalances(customer, await db.salesBills.toArray(), [], payments);
    expect(balance.receivable).toBe(4000);
    expect(balance.receivedTotal).toBe(6000);

    const voucher = await db.vouchers.get(res.voucherId);
    expect(voucher?.sourceType).toBe('receipt');
    expect(voucher?.lines.map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.BANK, 'debit', 6000],
      [ACCOUNT.AR, 'credit', 6000],
    ]);
    expect(voucher?.debitTotal).toBe(voucher?.creditTotal);
  });

  it('超额核销返回 E-OVER-ALLOC；核销合计不等于金额或选错往来单位返回 E-VALIDATION', async () => {
    const saleId = await saleReady();

    const over = await paymentService.post({
      type: 'receive',
      partnerId: m.customerId,
      date: '2026-12-12',
      amount: 12000,
      account: 'bank',
      allocations: [{ billId: saleId, amount: 12000 }],
    });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.code).toBe('E-OVER-ALLOC');

    const mismatch = await paymentService.post({
      type: 'receive',
      partnerId: m.customerId,
      date: '2026-12-12',
      amount: 6000,
      account: 'bank',
      allocations: [{ billId: saleId, amount: 5000 }],
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.code).toBe('E-VALIDATION');

    const wrongPartner = await paymentService.post({
      type: 'receive',
      partnerId: m.supplierId,
      date: '2026-12-12',
      amount: 6000,
      account: 'bank',
      allocations: [{ billId: saleId, amount: 6000 }],
    });
    expect(wrongPartner.ok).toBe(false);
    if (!wrongPartner.ok) expect(wrongPartner.code).toBe('E-VALIDATION');

    const noAlloc = await paymentService.post({
      type: 'receive',
      partnerId: m.customerId,
      date: '2026-12-12',
      amount: 6000,
      account: 'bank',
      allocations: [],
    });
    expect(noAlloc.ok).toBe(false);
    if (!noAlloc.ok) expect(noAlloc.code).toBe('E-VALIDATION');

    expect(await db.paymentBills.count()).toBe(0);
  });

  it('付款核销采购单：借 应付账款 / 贷 银行存款；作废后余额恢复并生成红字凭证', async () => {
    const { billId } = await postPurchase({ qty: 10, price: 1000 });
    const pay = await paymentService.post({
      type: 'pay',
      partnerId: m.supplierId,
      date: '2026-12-12',
      amount: 4000,
      account: 'bank',
      allocations: [{ billId, amount: 4000 }],
    });
    expect(pay.ok).toBe(true);
    if (!pay.ok) return;
    expect(pay.billNo).toBe('FK-202612-0001');
    const voucher = await db.vouchers.get(pay.voucherId);
    expect(voucher?.lines.map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.AP, 'debit', 4000],
      [ACCOUNT.BANK, 'credit', 4000],
    ]);

    const purchase = await db.purchaseBills.get(billId);
    if (!purchase) throw new Error('采购单不存在');
    const payments = await db.paymentBills.toArray();
    expect(purchaseBillOutstanding(purchase, payments)).toBe(6000);

    // 作废付款单后应付恢复为 100.00
    const voided = await paymentService.void(pay.id, '重复付款', '2026-12-13');
    expect(voided.ok).toBe(true);
    const voucherAfter = await db.vouchers.get(pay.voucherId);
    expect(voucherAfter?.isReversed).toBe(true);
    const allVouchers = await db.vouchers.toArray();
    expect(allVouchers.filter((v) => v.isReverse)).toHaveLength(1);
    expect(purchaseBillOutstanding(purchase, await db.paymentBills.toArray())).toBe(10000);
    const supplier = await db.partners.get(m.supplierId);
    if (!supplier) throw new Error('供应商不存在');
    expect(
      partnerBalances(supplier, [], await db.purchaseBills.toArray(), await db.paymentBills.toArray()).payable
    ).toBe(10000);

    // 重复作废返回 E-ALREADY-VOID
    const again = await paymentService.void(pay.id, '重复作废');
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('E-ALREADY-VOID');
  });
});

describe('手工凭证与利润表（AC-7 / AC-8）', () => {
  it('借贷不平衡被拒绝并提示差额', async () => {
    const res = await voucherService.saveManual({
      date: '2026-12-20',
      summary: '支付本月水电费',
      lines: [
        { accountCode: ACCOUNT.ADMIN_EXPENSE, direction: 'debit', amount: 20000 },
        { accountCode: ACCOUNT.BANK, direction: 'credit', amount: 10000 },
      ],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('E-UNBALANCED');
      expect(res.message).toBe('借贷不平衡，差额 100.00 元');
    }
    expect(await db.vouchers.count()).toBe(0);
  });

  it('只录入一行分录或金额为 0 均被拒绝', async () => {
    const single = await voucherService.saveManual({
      date: '2026-12-20',
      summary: '只录借方',
      lines: [{ accountCode: ACCOUNT.ADMIN_EXPENSE, direction: 'debit', amount: 20000 }],
    });
    expect(single.ok).toBe(false);
    if (!single.ok) expect(single.message).toBe('至少需要两行分录（一借一贷）');

    const zeroLine = await voucherService.saveManual({
      date: '2026-12-20',
      summary: '金额为 0',
      lines: [
        { accountCode: ACCOUNT.ADMIN_EXPENSE, direction: 'debit', amount: 0 },
        { accountCode: ACCOUNT.BANK, direction: 'credit', amount: 0 },
      ],
    });
    expect(zeroLine.ok).toBe(false);
    if (!zeroLine.ok) expect(zeroLine.code).toBe('E-VALIDATION');
  });

  it('手工凭证保存成功并计入利润表「管理费用」', async () => {
    const res = await voucherService.saveManual({
      date: '2026-12-20',
      summary: '支付本月办公室水电费',
      lines: [
        { accountCode: ACCOUNT.ADMIN_EXPENSE, direction: 'debit', amount: 20000 },
        { accountCode: ACCOUNT.BANK, direction: 'credit', amount: 20000 },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.voucherNo).toBe('记-202612-0001');
    const voucher = await db.vouchers.get(res.id);
    expect(voucher?.sourceType).toBe('manual');
    expect(voucher?.debitTotal).toBe(20000);
    const report = computeIncomeStatement(await db.vouchers.toArray(), '2026-12-01', '2026-12-31');
    expect(report.expenseTotal).toBe(20000);
    expect(report.expenses.find((e) => e.code === ACCOUNT.ADMIN_EXPENSE)?.amount).toBe(20000);
  });

  it('完整链路：采购/销售/收款/费用 → 利润表与科目余额表口径一致（AC-8）', async () => {
    await postPurchase({ qty: 10, price: 1000, date: '2026-12-05' });
    await postPurchase({ qty: 10, price: 1200, date: '2026-12-06' });
    const sale = await postSale({ qty: 5, price: 2000, date: '2026-12-10' });
    const receipt = await paymentService.post({
      type: 'receive',
      partnerId: m.customerId,
      date: '2026-12-12',
      amount: 6000,
      account: 'bank',
      allocations: [{ billId: sale.billId, amount: 6000 }],
    });
    expect(receipt.ok).toBe(true);
    const manual = await voucherService.saveManual({
      date: '2026-12-20',
      summary: '支付本月办公室水电费',
      lines: [
        { accountCode: ACCOUNT.ADMIN_EXPENSE, direction: 'debit', amount: 20000 },
        { accountCode: ACCOUNT.BANK, direction: 'credit', amount: 20000 },
      ],
    });
    expect(manual.ok).toBe(true);

    const vouchers = await db.vouchers.toArray();
    const income = computeIncomeStatement(vouchers, '2026-12-01', '2026-12-31');
    expect(income.revenue).toBe(10000);
    expect(income.cost).toBe(5500);
    expect(income.expenseTotal).toBe(20000);
    expect(income.totalProfit).toBe(-15500);

    // 科目余额表与利润表同口径：收入 100.00、成本 55.00、管理费用 200.00
    const accounts = await db.accounts.toArray();
    const trial = computeTrialBalance(accounts, vouchers, '2026-12-01', '2026-12-31');
    const revRow = trial.find((r) => r.code === ACCOUNT.REVENUE);
    const costRow = trial.find((r) => r.code === ACCOUNT.COST);
    const expRow = trial.find((r) => r.code === ACCOUNT.ADMIN_EXPENSE);
    expect(revRow).toMatchObject({ credit: 10000, ending: 10000, endingDir: 'credit' });
    expect(costRow).toMatchObject({ debit: 5500, ending: 5500, endingDir: 'debit' });
    expect(expRow).toMatchObject({ debit: 20000, ending: 20000, endingDir: 'debit' });
    // 全部凭证借贷相等 → 余额表本期借贷合计相等
    const debitSum = trial.reduce((s, r) => s + r.debit, 0);
    const creditSum = trial.reduce((s, r) => s + r.credit, 0);
    expect(debitSum).toBe(creditSum);
    // 库存商品余额 = 库存结存金额 165.00
    expect(trial.find((r) => r.code === ACCOUNT.INVENTORY)?.ending).toBe(16500);
    expect((await getStock())?.amount).toBe(16500);
    // 应收账款 = 10000 − 6000 = 4000
    expect(trial.find((r) => r.code === ACCOUNT.AR)?.ending).toBe(4000);
    // 银行存款 = 6000 − 20000 = −14000（贷方余额 14000）
    expect(trial.find((r) => r.code === ACCOUNT.BANK)).toMatchObject({ ending: 14000, endingDir: 'credit' });
  });
});

describe('表单校验与跨期归属（AC-10 及边界）', () => {
  it('数量 0 / 负数 / 非数字 / 单价为负 / 空明细 / 未选供应商 均被拒绝', async () => {
    const base = {
      date: '2026-12-05',
      supplierId: m.supplierId,
      warehouseId: DEFAULT_WAREHOUSE_ID,
      operator: '测试员',
      items: [{ productId: m.productId, qty: 1, price: 100 }],
    };
    const cases: Array<[string, Parameters<typeof purchaseService.saveDraft>[0]]> = [
      ['数量为 0', { ...base, items: [{ productId: m.productId, qty: 0, price: 100 }] }],
      ['数量为负', { ...base, items: [{ productId: m.productId, qty: -1, price: 100 }] }],
      ['数量非数字', { ...base, items: [{ productId: m.productId, qty: Number.NaN, price: 100 }] }],
      ['单价为负', { ...base, items: [{ productId: m.productId, qty: 1, price: -1 }] }],
      ['单价非整数分', { ...base, items: [{ productId: m.productId, qty: 1, price: 1.5 }] }],
      ['无明细行', { ...base, items: [] }],
      ['未选供应商', { ...base, supplierId: '' }],
      ['未选商品', { ...base, items: [{ productId: '', qty: 1, price: 100 }] }],
    ];
    for (const [label, input] of cases) {
      const res = await purchaseService.saveDraft(input);
      expect(res.ok, label).toBe(false);
      if (!res.ok) expect(res.code, label).toBe('E-VALIDATION');
    }
    expect(await db.purchaseBills.count()).toBe(0);
  });

  it('商品名称 60 字通过、61 字被拒绝；往来单位名称 41 字被拒绝（AC-10）', async () => {
    const ok = await saveProduct({
      code: 'P-0060',
      name: '螺'.repeat(60),
      unit: '个',
      isActive: true,
    });
    expect(ok.ok).toBe(true);
    const tooLong = await saveProduct({
      code: 'P-0061',
      name: '螺'.repeat(61),
      unit: '个',
      isActive: true,
    });
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.message).toBe('商品名称不超过 60 字');

    const partnerTooLong = await savePartner({
      code: 'C-0061',
      name: '商'.repeat(41),
      type: 'customer',
      isActive: true,
    });
    expect(partnerTooLong.ok).toBe(false);
    if (!partnerTooLong.ok) expect(partnerTooLong.message).toBe('单位名称不超过 40 字');
  });

  it('商品编码重复被拒绝', async () => {
    const dup = await saveProduct({ code: 'P-0001', name: '重复编码', unit: '个', isActive: true });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.message).toContain('已存在');
  });

  it('客户不能作为供应商开采购单；供应商不能作为客户开销售单', async () => {
    const asSupplier = await purchaseService.saveDraft({
      date: '2026-12-05',
      supplierId: m.customerId,
      warehouseId: DEFAULT_WAREHOUSE_ID,
      items: [{ productId: m.productId, qty: 1, price: 100 }],
    });
    expect(asSupplier.ok).toBe(false);
    if (!asSupplier.ok) expect(asSupplier.message).toContain('是客户，不能作为供应商');

    const asCustomer = await salesService.saveDraft({
      date: '2026-12-05',
      customerId: m.supplierId,
      warehouseId: DEFAULT_WAREHOUSE_ID,
      items: [{ productId: m.productId, qty: 1, price: 100 }],
    });
    expect(asCustomer.ok).toBe(false);
    if (!asCustomer.ok) expect(asCustomer.message).toContain('是供应商，不能作为客户');
  });

  it('跨月开单：单号与凭证期间归属开单日期所在月份', async () => {
    await postPurchase({ qty: 10, price: 1000, date: '2026-11-25' });
    const { bill } = await postSale({ qty: 2, price: 2000, date: '2026-11-30' });
    expect(bill.billNo).toBe('XS-202611-0001');
    const saleVouchers = (await db.vouchers.toArray()).filter((v) => v.sourceId === bill.id);
    expect(saleVouchers).toHaveLength(2);
    for (const v of saleVouchers) {
      expect(v.period).toBe('2026-11');
      expect(v.voucherNo.startsWith('记-202611-')).toBe(true);
    }
    // 11 月利润：收入 40.00 − 成本 20.00 = 20.00；12 月不受影响
    const all = await db.vouchers.toArray();
    expect(computeIncomeStatement(all, '2026-11-01', '2026-11-30').totalProfit).toBe(2000);
    expect(computeIncomeStatement(all, '2026-12-01', '2026-12-31').totalProfit).toBe(0);
  });
});
