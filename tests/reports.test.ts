import { describe, expect, it } from 'vitest';
import { ACCOUNT, ACCOUNT_NAMES } from '../src/domain/voucher';
import {
  computeDashboard,
  computeIncomeStatement,
  computeTrialBalance,
  monthRange,
  periodOf,
  shiftMonth,
} from '../src/domain/reports';
import type {
  Account,
  Direction,
  Partner,
  PaymentBill,
  PurchaseBill,
  SalesBill,
  Stock,
  Voucher,
  VoucherLine,
} from '../src/domain/types';

const ACCOUNTS: Account[] = [
  { code: '1001', name: '库存现金', category: '资产', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '1002', name: '银行存款', category: '资产', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '1122', name: '应收账款', category: '资产', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '1405', name: '库存商品', category: '资产', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '2202', name: '应付账款', category: '负债', direction: 'credit', isLeaf: true, isSystem: true },
  { code: '6001', name: '主营业务收入', category: '收入', direction: 'credit', isLeaf: true, isSystem: true },
  { code: '6401', name: '主营业务成本', category: '费用', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '6602', name: '管理费用', category: '费用', direction: 'debit', isLeaf: true, isSystem: true },
  { code: '6603', name: '财务费用', category: '费用', direction: 'debit', isLeaf: true, isSystem: true },
];

let seq = 0;
function makeVoucher(
  date: string,
  entries: Array<[string, Direction, number]>,
  extra: Partial<Voucher> = {}
): Voucher {
  seq += 1;
  const lines: VoucherLine[] = entries.map(([code, direction, amount]) => ({
    accountCode: code,
    accountName: ACCOUNT_NAMES[code] ?? code,
    direction,
    amount,
  }));
  const debitTotal = lines.filter((l) => l.direction === 'debit').reduce((s, l) => s + l.amount, 0);
  const creditTotal = lines.filter((l) => l.direction === 'credit').reduce((s, l) => s + l.amount, 0);
  return {
    id: `v-${seq}`,
    voucherNo: `记-${periodOf(date).replace('-', '')}-${String(seq).padStart(4, '0')}`,
    date,
    period: periodOf(date),
    summary: '测试凭证',
    lines,
    debitTotal,
    creditTotal,
    status: 'posted',
    sourceType: 'manual',
    isReverse: false,
    createdAt: `${date}T08:00:00.000Z`,
    ...extra,
  };
}

describe('期间工具', () => {
  it('期间偏移跨年正确', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-06', -5)).toBe('2026-01');
  });

  it('月范围处理闰年与大月', () => {
    expect(monthRange('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});

describe('利润表口径', () => {
  const vouchers: Voucher[] = [
    // 销售 100.00：收入 100.00 + 应收 100.00
    makeVoucher('2026-12-10', [
      [ACCOUNT.AR, 'debit', 10000],
      [ACCOUNT.REVENUE, 'credit', 10000],
    ]),
    // 结转成本 55.00
    makeVoucher('2026-12-10', [
      [ACCOUNT.COST, 'debit', 5500],
      [ACCOUNT.INVENTORY, 'credit', 5500],
    ]),
    // 手工费用：管理费用 200.00
    makeVoucher('2026-12-20', [
      [ACCOUNT.ADMIN_EXPENSE, 'debit', 20000],
      [ACCOUNT.BANK, 'credit', 20000],
    ]),
  ];

  it('营业收入 100.00、营业成本 55.00、期间费用 200.00、利润总额 -155.00（AC-8）', () => {
    const report = computeIncomeStatement(vouchers, '2026-12-01', '2026-12-31');
    expect(report.revenue).toBe(10000);
    expect(report.cost).toBe(5500);
    expect(report.grossProfit).toBe(4500);
    expect(report.expenses).toEqual([
      { code: ACCOUNT.ADMIN_EXPENSE, name: '管理费用', amount: 20000 },
      { code: ACCOUNT.FINANCE_EXPENSE, name: '财务费用', amount: 0 },
    ]);
    expect(report.expenseTotal).toBe(20000);
    expect(report.totalProfit).toBe(-15500);
    expect(report.totalProfit).toBe(report.revenue - report.cost - report.expenseTotal);
  });

  it('红字冲销凭证以负数直接抵减本期发生额', () => {
    const reverse = makeVoucher(
      '2026-12-25',
      [
        [ACCOUNT.AR, 'debit', -10000],
        [ACCOUNT.REVENUE, 'credit', -10000],
      ],
      { isReverse: true, sourceType: 'reverse' }
    );
    const report = computeIncomeStatement([...vouchers, reverse], '2026-12-01', '2026-12-31');
    expect(report.revenue).toBe(0);
    expect(report.cost).toBe(5500);
    expect(report.totalProfit).toBe(-25500);
  });

  it('按日期区间过滤，区间外凭证不计入', () => {
    const nov = makeVoucher('2026-11-30', [
      [ACCOUNT.AR, 'debit', 8000],
      [ACCOUNT.REVENUE, 'credit', 8000],
    ]);
    const dec = computeIncomeStatement([...vouchers, nov], '2026-12-01', '2026-12-31');
    expect(dec.revenue).toBe(10000);
    const all = computeIncomeStatement([...vouchers, nov], '2026-11-01', '2026-12-31');
    expect(all.revenue).toBe(18000);
  });
});

describe('科目余额表', () => {
  const novBank = makeVoucher('2026-11-15', [
    [ACCOUNT.BANK, 'debit', 5000],
    [ACCOUNT.CAPITAL, 'credit', 5000],
  ]);
  const decVouchers: Voucher[] = [
    makeVoucher('2026-12-05', [
      [ACCOUNT.AR, 'debit', 10000],
      [ACCOUNT.REVENUE, 'credit', 10000],
    ]),
    makeVoucher('2026-12-06', [
      [ACCOUNT.COST, 'debit', 5500],
      [ACCOUNT.INVENTORY, 'credit', 5500],
    ]),
    makeVoucher('2026-12-20', [
      [ACCOUNT.ADMIN_EXPENSE, 'debit', 20000],
      [ACCOUNT.BANK, 'credit', 20000],
    ]),
  ];

  it('期初余额取起始日前全部凭证净额，期末 = 期初 + 借 − 贷', () => {
    const rows = computeTrialBalance(ACCOUNTS, [novBank, ...decVouchers], '2026-12-01', '2026-12-31');
    const bank = rows.find((r) => r.code === ACCOUNT.BANK);
    // 期初：11 月借 50.00；本期贷 200.00 → 期末贷 150.00
    expect(bank).toMatchObject({
      opening: 5000,
      openingDir: 'debit',
      debit: 0,
      credit: 20000,
      ending: 15000,
      endingDir: 'credit',
    });
    const revenue = rows.find((r) => r.code === ACCOUNT.REVENUE);
    expect(revenue).toMatchObject({ opening: 0, openingDir: 'flat', credit: 10000, ending: 10000, endingDir: 'credit' });
    const cost = rows.find((r) => r.code === ACCOUNT.COST);
    expect(cost).toMatchObject({ debit: 5500, ending: 5500, endingDir: 'debit' });
  });

  it('只返回有期初、发生额或期末余额的科目', () => {
    const rows = computeTrialBalance(ACCOUNTS, decVouchers, '2026-12-01', '2026-12-31');
    const codes = rows.map((r) => r.code).sort();
    expect(codes).toEqual(['1002', '1122', '1405', '6001', '6401', '6602'].sort());
    expect(codes).not.toContain('1001');
    expect(codes).not.toContain('6603');
  });

  it('全部凭证借贷平衡时，科目余额表本期借方合计 = 本期贷方合计', () => {
    const rows = computeTrialBalance(ACCOUNTS, [novBank, ...decVouchers], '2026-12-01', '2026-12-31');
    const debit = rows.reduce((s, r) => s + r.debit, 0);
    const credit = rows.reduce((s, r) => s + r.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(35500);
  });
});

describe('经营看板指标', () => {
  const partnerA: Partner = { id: 'p-a', code: 'C-0001', name: '客户 A', type: 'customer', isActive: true, createdAt: '2026-01-01T00:00:00Z' };
  const partnerS: Partner = { id: 'p-s', code: 'C-0002', name: '供应商 S', type: 'supplier', isActive: true, createdAt: '2026-01-01T00:00:00Z' };

  function sale(partial: Partial<SalesBill> & Pick<SalesBill, 'id' | 'date' | 'totalAmount' | 'status'>): SalesBill {
    return {
      billNo: `XS-${partial.id}`,
      customerId: partnerA.id,
      warehouseId: 'wh-main',
      items: [],
      totalQty: 1,
      totalCost: Math.round(partial.totalAmount * 0.6),
      voucherIds: [],
      operator: '测试',
      createdAt: `${partial.date}T09:00:00.000Z`,
      ...partial,
    };
  }
  function purchase(partial: Partial<PurchaseBill> & Pick<PurchaseBill, 'id' | 'date' | 'totalAmount' | 'status'>): PurchaseBill {
    return {
      billNo: `CG-${partial.id}`,
      supplierId: partnerS.id,
      warehouseId: 'wh-main',
      items: [],
      totalQty: 1,
      voucherIds: [],
      operator: '测试',
      createdAt: `${partial.date}T09:00:00.000Z`,
      ...partial,
    };
  }

  const salesBills: SalesBill[] = [
    sale({ id: '1', date: '2026-12-10', totalAmount: 10000, status: 'posted' }),
    sale({ id: '2', date: '2026-12-11', totalAmount: 20000, status: 'posted' }),
    sale({ id: '3', date: '2026-12-12', totalAmount: 9000, status: 'draft' }),
    sale({ id: '4', date: '2026-12-13', totalAmount: 7000, status: 'void' }),
    sale({ id: '5', date: '2026-11-20', totalAmount: 5000, status: 'posted' }),
    sale({ id: '6', date: '2026-06-20', totalAmount: 3000, status: 'posted' }),
  ];
  const purchaseBills: PurchaseBill[] = [
    purchase({ id: 'p1', date: '2026-12-02', totalAmount: 12000, status: 'posted' }),
    purchase({ id: 'p2', date: '2026-12-03', totalAmount: 8000, status: 'void' }),
    purchase({ id: 'p3', date: '2026-11-02', totalAmount: 4000, status: 'posted' }),
  ];
  const stocks: Stock[] = [
    { id: 's1', productId: 'prod-1', warehouseId: 'wh-main', qty: 10, avgCost: 100000, amount: 10000, updatedAt: '2026-12-01T00:00:00Z' },
    { id: 's2', productId: 'prod-2', warehouseId: 'wh-main', qty: 0, avgCost: 0, amount: 0, updatedAt: '2026-12-01T00:00:00Z' },
  ];
  const payments: PaymentBill[] = [
    {
      id: 'pay-1',
      billNo: 'SK-202612-0001',
      date: '2026-12-20',
      type: 'receive',
      partnerId: partnerA.id,
      amount: 6000,
      account: 'bank',
      allocations: [{ billId: '1', billNo: 'XS-1', amount: 6000 }],
      status: 'posted',
      voucherId: 'v-1',
      createdAt: '2026-12-20T09:00:00.000Z',
      operator: '测试',
    },
  ];

  it('本月销售额/采购额/毛利/库存/往来与 6 个月趋势', () => {
    const m = computeDashboard('2026-12', salesBills, purchaseBills, stocks, [partnerA, partnerS], payments);
    expect(m.salesAmount).toBe(30000);
    expect(m.salesCost).toBe(12000 + 6000);
    expect(m.grossProfit).toBe(12000);
    expect(m.grossMargin).toBeCloseTo(0.4, 6);
    expect(m.purchaseAmount).toBe(12000);
    expect(m.inventoryAmount).toBe(10000);
    expect(m.activeSkuCount).toBe(1);
    // 应收 = 累计已过账销售 38000 − 收款 6000；应付 = 累计已过账采购 16000
    expect(m.receivableTotal).toBe(32000);
    expect(m.payableTotal).toBe(16000);

    expect(m.trend.map((t) => t.month)).toEqual([
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(m.trend.map((t) => t.label)).toEqual(['7月', '8月', '9月', '10月', '11月', '12月']);
    expect(m.trend[4]).toMatchObject({ month: '2026-11', sales: 5000, purchase: 4000 });
    expect(m.trend[5]).toMatchObject({ month: '2026-12', sales: 30000, purchase: 12000 });
    // 无数据月份显示 0
    expect(m.trend[0]).toMatchObject({ month: '2026-07', sales: 0, purchase: 0 });
  });

  it('无销售额时毛利率为 0，不出现除零', () => {
    const m = computeDashboard('2026-09', salesBills, purchaseBills, stocks, [partnerA, partnerS], payments);
    expect(m.salesAmount).toBe(0);
    expect(m.grossMargin).toBe(0);
  });
});
