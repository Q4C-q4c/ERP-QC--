/**
 * 报表口径（纯函数）。
 *
 * 科目余额表：
 *  - 期初余额 = 起始日前全部凭证的「借方 − 贷方」净额，按科目余额方向展示；
 *  - 本期借方/贷方 = 区间内凭证的发生额合计（红字负数直接抵减）；
 *  - 期末余额 = 期初 + 本期借方 − 本期贷方。
 * 利润表：
 *  - 营业收入 = 6001 主营业务收入 贷方发生额 − 借方发生额；
 *  - 营业成本 = 6401 主营业务成本 借方发生额 − 贷方发生额；
 *  - 期间费用 = 6602 管理费用 + 6603 财务费用 的借方净额；
 *  - 利润总额 = 营业收入 − 营业成本 − 期间费用。
 * 看板：
 *  - 销售额/采购额只统计「已过账」单据（作废单不计），成本取销售单过账时写入的移动加权平均成本；
 *  - 应收/应付余额按往来单位口径（含期初），与「资金与往来」页面一致。
 */
import { partnerBalances } from './arap';
import { ACCOUNT } from './voucher';
import type {
  Account,
  Direction,
  Partner,
  PaymentBill,
  PurchaseBill,
  SalesBill,
  Stock,
  Voucher,
} from './types';

/** 日期所属期间 YYYY-MM */
export function periodOf(date: string): string {
  return date.slice(0, 7);
}

/** 某期间的自然起止日期（含首尾） */
export function monthRange(period: string): { from: string; to: string } {
  const [yStr, mStr] = period.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: `${period}-01`,
    to: `${period}-${String(lastDay).padStart(2, '0')}`,
  };
}

/** 期间偏移：shiftMonth('2026-01', -1) → '2025-12' */
export function shiftMonth(period: string, delta: number): string {
  const [yStr, mStr] = period.split('-');
  const total = Number(yStr) * 12 + (Number(mStr) - 1) + delta;
  const year = Math.floor(total / 12);
  const month = (total % 12 + 12) % 12 + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

export interface TrialBalanceRow {
  code: string;
  name: string;
  category: string;
  /** 科目余额方向 */
  direction: Direction;
  opening: number;
  openingDir: Direction | 'flat';
  debit: number;
  credit: number;
  ending: number;
  endingDir: Direction | 'flat';
}

function signedBalance(signed: number, direction: Direction): { amount: number; dir: Direction | 'flat' } {
  if (signed === 0) return { amount: 0, dir: 'flat' };
  const natural = direction === 'debit' ? signed : -signed;
  if (natural > 0) return { amount: natural, dir: direction };
  return { amount: -natural, dir: direction === 'debit' ? 'credit' : 'debit' };
}

/** 科目余额表：只返回有期初、发生额或期末余额的科目 */
export function computeTrialBalance(
  accounts: Account[],
  vouchers: Voucher[],
  from: string,
  to: string
): TrialBalanceRow[] {
  const rows: TrialBalanceRow[] = [];
  for (const acc of accounts) {
    let openingSigned = 0;
    let debit = 0;
    let credit = 0;
    for (const v of vouchers) {
      for (const l of v.lines) {
        if (l.accountCode !== acc.code) continue;
        const signed = l.direction === 'debit' ? l.amount : -l.amount;
        if (v.date < from) openingSigned += signed;
        else if (v.date <= to) {
          if (l.direction === 'debit') debit += l.amount;
          else credit += l.amount;
        }
      }
    }
    const endingSigned = openingSigned + debit - credit;
    if (openingSigned === 0 && debit === 0 && credit === 0 && endingSigned === 0) continue;
    const opening = signedBalance(openingSigned, acc.direction);
    const ending = signedBalance(endingSigned, acc.direction);
    rows.push({
      code: acc.code,
      name: acc.name,
      category: acc.category,
      direction: acc.direction,
      opening: opening.amount,
      openingDir: opening.dir,
      debit,
      credit,
      ending: ending.amount,
      endingDir: ending.dir,
    });
  }
  return rows;
}

export interface IncomeStatement {
  from: string;
  to: string;
  revenue: number;
  cost: number;
  grossProfit: number;
  expenses: { code: string; name: string; amount: number }[];
  expenseTotal: number;
  totalProfit: number;
}

function netDebit(vouchers: Voucher[], accountCode: string, from: string, to: string): number {
  let total = 0;
  for (const v of vouchers) {
    if (v.date < from || v.date > to) continue;
    for (const l of v.lines) {
      if (l.accountCode !== accountCode) continue;
      total += l.direction === 'debit' ? l.amount : -l.amount;
    }
  }
  return total === 0 ? 0 : total;
}

const EXPENSE_ACCOUNTS: { code: string; name: string }[] = [
  { code: ACCOUNT.ADMIN_EXPENSE, name: '管理费用' },
  { code: ACCOUNT.FINANCE_EXPENSE, name: '财务费用' },
];

/** 把 -0 归一为 0，避免报表出现「-0」或 Object.is 比较异常 */
function nz(value: number): number {
  return value === 0 ? 0 : value;
}

/** 利润表（单期区间） */
export function computeIncomeStatement(
  vouchers: Voucher[],
  from: string,
  to: string
): IncomeStatement {
  // 收入类科目余额在贷方：贷方 − 借方
  const revenue = nz(-netDebit(vouchers, ACCOUNT.REVENUE, from, to));
  const cost = nz(netDebit(vouchers, ACCOUNT.COST, from, to));
  const expenses = EXPENSE_ACCOUNTS.map((e) => ({
    code: e.code,
    name: e.name,
    amount: nz(netDebit(vouchers, e.code, from, to)),
  }));
  const expenseTotal = nz(expenses.reduce((sum, e) => sum + e.amount, 0));
  const grossProfit = nz(revenue - cost);
  return {
    from,
    to,
    revenue,
    cost,
    grossProfit,
    expenses,
    expenseTotal,
    totalProfit: nz(grossProfit - expenseTotal),
  };
}

export interface TrendPoint {
  month: string;
  label: string;
  sales: number;
  purchase: number;
}

export interface DashboardMetrics {
  period: string;
  /** 本月销售额（已过账销售单合计） */
  salesAmount: number;
  /** 本月采购额（已过账采购单合计） */
  purchaseAmount: number;
  /** 本月销售成本（已过账销售单结转成本合计） */
  salesCost: number;
  /** 本月毛利 = 销售额 − 销售成本 */
  grossProfit: number;
  /** 毛利率（0–1），无销售额时为 0 */
  grossMargin: number;
  /** 库存总额（全部结存金额合计） */
  inventoryAmount: number;
  /** 有结存的商品数（不同计量单位不可相加，因此只统计 SKU 数） */
  activeSkuCount: number;
  receivableTotal: number;
  payableTotal: number;
  /** 本月已过账单据数（采购 + 销售） */
  billCount: number;
  trend: TrendPoint[];
}

/** 经营看板指标 */
export function computeDashboard(
  period: string,
  salesBills: SalesBill[],
  purchaseBills: PurchaseBill[],
  stocks: Stock[],
  partners: Partner[],
  payments: PaymentBill[]
): DashboardMetrics {
  const { from, to } = monthRange(period);
  let salesAmount = 0;
  let salesCost = 0;
  let purchaseAmount = 0;
  let billCount = 0;

  for (const b of salesBills) {
    if (b.status !== 'posted') continue;
    if (b.date >= from && b.date <= to) {
      salesAmount += b.totalAmount;
      salesCost += b.totalCost ?? 0;
      billCount += 1;
    }
  }
  for (const b of purchaseBills) {
    if (b.status !== 'posted') continue;
    if (b.date >= from && b.date <= to) {
      purchaseAmount += b.totalAmount;
      billCount += 1;
    }
  }

  const inventoryAmount = stocks.reduce((sum, s) => sum + s.amount, 0);
  const activeSkuCount = stocks.filter((s) => s.qty > 0).length;

  let receivableTotal = 0;
  let payableTotal = 0;
  for (const p of partners) {
    const bal = partnerBalances(p, salesBills, purchaseBills, payments);
    receivableTotal += bal.receivable;
    payableTotal += bal.payable;
  }

  const trend: TrendPoint[] = [];
  for (let i = 5; i >= 0; i -= 1) {
    const month = shiftMonth(period, -i);
    let sales = 0;
    let purchase = 0;
    for (const b of salesBills) {
      if (b.status === 'posted' && periodOf(b.date) === month) sales += b.totalAmount;
    }
    for (const b of purchaseBills) {
      if (b.status === 'posted' && periodOf(b.date) === month) purchase += b.totalAmount;
    }
    trend.push({ month, label: `${Number(month.slice(5, 7))}月`, sales, purchase });
  }

  const grossProfit = nz(salesAmount - salesCost);
  return {
    period,
    salesAmount: nz(salesAmount),
    purchaseAmount: nz(purchaseAmount),
    salesCost: nz(salesCost),
    grossProfit,
    grossMargin: salesAmount > 0 ? grossProfit / salesAmount : 0,
    inventoryAmount: nz(inventoryAmount),
    activeSkuCount,
    receivableTotal: nz(receivableTotal),
    payableTotal: nz(payableTotal),
    billCount,
    trend,
  };
}
