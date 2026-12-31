/**
 * 凭证分录规则（纯函数）。
 *
 * 记账规则表（与 README 规则表保持一致，改动必须三处同步：本文件注释、README、单测）：
 *  采购入库过账   借 库存商品 1405（价税合计） / 贷 应付账款 2202
 *  销售出库过账   收入凭证：借 应收账款 1122 / 贷 主营业务收入 6001
 *                 成本凭证：借 主营业务成本 6401 / 贷 库存商品 1405（移动加权平均成本）
 *  登记收款       借 库存现金 1001 或 银行存款 1002 / 贷 应收账款 1122
 *  登记付款       借 应付账款 2202 / 贷 库存现金 1001 或 银行存款 1002
 *  单据作废       按原凭证逐行取负生成红字冲销凭证（方向不变、金额为负），原凭证标记已冲销
 *  手工凭证       借贷合计必须相等，否则拒绝保存
 *
 * 为什么红字用「负数」而不是反方向：
 *  - 报表按「方向净额」汇总（收入 = 贷方 − 借方），负数冲销能直接抵减发生额；
 *  - 凭证详情一眼看出是原分录的红字冲回，便于与源单核对。
 */
import { formatMoney } from './money';
import type { Direction, FundAccount, VoucherLine } from './types';

export const ACCOUNT = {
  CASH: '1001',
  BANK: '1002',
  AR: '1122',
  INVENTORY: '1405',
  AP: '2202',
  ADVANCE: '2203',
  TAX_PAYABLE: '2221',
  CAPITAL: '3001',
  PROFIT_YEAR: '3103',
  PROFIT_DISTRIBUTION: '3104',
  REVENUE: '6001',
  COST: '6401',
  ADMIN_EXPENSE: '6602',
  FINANCE_EXPENSE: '6603',
} as const;

/** 预置科目名称（与 db/seed.ts 中预置科目一致） */
export const ACCOUNT_NAMES: Record<string, string> = {
  [ACCOUNT.CASH]: '库存现金',
  [ACCOUNT.BANK]: '银行存款',
  [ACCOUNT.AR]: '应收账款',
  [ACCOUNT.INVENTORY]: '库存商品',
  [ACCOUNT.AP]: '应付账款',
  [ACCOUNT.ADVANCE]: '预收账款',
  [ACCOUNT.TAX_PAYABLE]: '应交税费',
  [ACCOUNT.CAPITAL]: '实收资本',
  [ACCOUNT.PROFIT_YEAR]: '本年利润',
  [ACCOUNT.PROFIT_DISTRIBUTION]: '利润分配',
  [ACCOUNT.REVENUE]: '主营业务收入',
  [ACCOUNT.COST]: '主营业务成本',
  [ACCOUNT.ADMIN_EXPENSE]: '管理费用',
  [ACCOUNT.FINANCE_EXPENSE]: '财务费用',
};

function line(
  accountCode: string,
  direction: Direction,
  amount: number,
  summary?: string
): VoucherLine {
  return {
    accountCode,
    accountName: ACCOUNT_NAMES[accountCode] ?? accountCode,
    direction,
    amount,
    ...(summary ? { summary } : {}),
  };
}

/** 采购入库凭证分录：借 库存商品 / 贷 应付账款 */
export function buildPurchaseLines(totalCents: number): VoucherLine[] {
  return [
    line(ACCOUNT.INVENTORY, 'debit', totalCents, '采购入库'),
    line(ACCOUNT.AP, 'credit', totalCents, '采购入库'),
  ];
}

/** 销售出库——收入凭证分录：借 应收账款 / 贷 主营业务收入 */
export function buildSaleIncomeLines(totalCents: number): VoucherLine[] {
  return [
    line(ACCOUNT.AR, 'debit', totalCents, '销售出库'),
    line(ACCOUNT.REVENUE, 'credit', totalCents, '销售出库'),
  ];
}

/** 销售出库——成本凭证分录：借 主营业务成本 / 贷 库存商品 */
export function buildSaleCostLines(costCents: number): VoucherLine[] {
  return [
    line(ACCOUNT.COST, 'debit', costCents, '结转销售成本'),
    line(ACCOUNT.INVENTORY, 'credit', costCents, '结转销售成本'),
  ];
}

/** 收付款单对应的资金科目：库存现金 1001 / 银行存款 1002 */
export function fundAccountCode(account: FundAccount): string {
  return account === 'cash' ? ACCOUNT.CASH : ACCOUNT.BANK;
}

/** 收款凭证分录：借 库存现金/银行存款 / 贷 应收账款 */
export function buildReceiptLines(amountCents: number, account: FundAccount): VoucherLine[] {
  return [
    line(fundAccountCode(account), 'debit', amountCents, '收到货款'),
    line(ACCOUNT.AR, 'credit', amountCents, '收到货款'),
  ];
}

/** 付款凭证分录：借 应付账款 / 贷 库存现金/银行存款 */
export function buildPaymentLines(amountCents: number, account: FundAccount): VoucherLine[] {
  return [
    line(ACCOUNT.AP, 'debit', amountCents, '支付货款'),
    line(fundAccountCode(account), 'credit', amountCents, '支付货款'),
  ];
}

/** 红字冲销：方向不变、金额取负 */
export function reverseLines(lines: VoucherLine[]): VoucherLine[] {
  return lines.map((l) => ({ ...l, amount: -l.amount }));
}

export interface VoucherTotals {
  debitTotal: number;
  creditTotal: number;
  /** 借方合计 − 贷方合计；正数表示借方多，负数表示贷方多 */
  diff: number;
}

/** 汇总借贷合计 */
export function summarizeLines(lines: VoucherLine[]): VoucherTotals {
  let debitTotal = 0;
  let creditTotal = 0;
  for (const l of lines) {
    if (l.direction === 'debit') debitTotal += l.amount;
    else creditTotal += l.amount;
  }
  return { debitTotal, creditTotal, diff: debitTotal - creditTotal };
}

/**
 * 校验一组分录是否可入账。
 * 手工凭证与过账凭证共用同一规则：至少两行、每行科目存在、借贷合计相等。
 */
export function validateVoucherLines(
  lines: VoucherLine[]
): { ok: true } | { ok: false; message: string } {
  if (lines.length < 2) return { ok: false, message: '至少需要两行分录' };
  for (const l of lines) {
    if (!l.accountCode) return { ok: false, message: '分录科目不能为空' };
    if (!Number.isInteger(l.amount)) return { ok: false, message: '分录金额必须为整数分' };
  }
  const { diff } = summarizeLines(lines);
  if (diff !== 0) {
    return { ok: false, message: `借贷不平衡，差额 ${formatMoney(Math.abs(diff))} 元` };
  }
  return { ok: true };
}

/**
 * 分配核销金额时按「单据未收/未付金额」封顶的辅助：把金额分摊到多张单据。
 * 仅用于演示数据与自动分配，不直接写库。
 */
export function splitAmountByCap(amountCents: number, caps: number[]): number[] {
  const result: number[] = [];
  let remaining = amountCents;
  for (const cap of caps) {
    const take = Math.min(Math.max(cap, 0), remaining);
    result.push(take);
    remaining -= take;
  }
  return result;
}
