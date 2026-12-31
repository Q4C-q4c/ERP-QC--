import { describe, expect, it } from 'vitest';
import {
  ACCOUNT,
  buildPaymentLines,
  buildPurchaseLines,
  buildReceiptLines,
  buildSaleCostLines,
  buildSaleIncomeLines,
  reverseLines,
  splitAmountByCap,
  summarizeLines,
  validateVoucherLines,
} from '../src/domain/voucher';

describe('凭证分录规则', () => {
  it('采购入库：借 库存商品 / 贷 应付账款', () => {
    const lines = buildPurchaseLines(10000);
    expect(lines.map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.INVENTORY, 'debit', 10000],
      [ACCOUNT.AP, 'credit', 10000],
    ]);
    expect(summarizeLines(lines)).toEqual({ debitTotal: 10000, creditTotal: 10000, diff: 0 });
  });

  it('销售出库：收入凭证 借 应收 / 贷 收入；成本凭证 借 成本 / 贷 库存商品', () => {
    expect(buildSaleIncomeLines(10000).map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.AR, 'debit', 10000],
      [ACCOUNT.REVENUE, 'credit', 10000],
    ]);
    expect(buildSaleCostLines(5500).map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.COST, 'debit', 5500],
      [ACCOUNT.INVENTORY, 'credit', 5500],
    ]);
  });

  it('收款：借 银行存款/库存现金 / 贷 应收账款；付款：借 应付账款 / 贷 银行存款/库存现金', () => {
    expect(buildReceiptLines(6000, 'bank').map((l) => [l.accountCode, l.direction])).toEqual([
      [ACCOUNT.BANK, 'debit'],
      [ACCOUNT.AR, 'credit'],
    ]);
    expect(buildReceiptLines(6000, 'cash').map((l) => [l.accountCode, l.direction])).toEqual([
      [ACCOUNT.CASH, 'debit'],
      [ACCOUNT.AR, 'credit'],
    ]);
    expect(buildPaymentLines(6000, 'bank').map((l) => [l.accountCode, l.direction])).toEqual([
      [ACCOUNT.AP, 'debit'],
      [ACCOUNT.BANK, 'credit'],
    ]);
  });

  it('红字冲销：方向不变、金额取负，且冲销后仍借贷平衡', () => {
    const reversed = reverseLines(buildPurchaseLines(10000));
    expect(reversed.map((l) => [l.accountCode, l.direction, l.amount])).toEqual([
      [ACCOUNT.INVENTORY, 'debit', -10000],
      [ACCOUNT.AP, 'credit', -10000],
    ]);
    expect(summarizeLines(reversed)).toEqual({ debitTotal: -10000, creditTotal: -10000, diff: 0 });
    expect(validateVoucherLines(reversed)).toEqual({ ok: true });
  });

  it('借贷不平衡时给出差额提示（借 200.00、贷 0 → 差额 200.00 元）', () => {
    const lines = [
      { accountCode: ACCOUNT.ADMIN_EXPENSE, accountName: '管理费用', direction: 'debit' as const, amount: 20000 },
      { accountCode: ACCOUNT.BANK, accountName: '银行存款', direction: 'credit' as const, amount: 0 },
    ];
    expect(validateVoucherLines(lines)).toEqual({ ok: false, message: '借贷不平衡，差额 200.00 元' });
  });

  it('至少两行分录且科目不能为空', () => {
    expect(validateVoucherLines([])).toEqual({ ok: false, message: '至少需要两行分录' });
    const single = [{ accountCode: ACCOUNT.CASH, accountName: '库存现金', direction: 'debit' as const, amount: 100 }];
    expect(validateVoucherLines(single).ok).toBe(false);
    const missingCode = [
      { accountCode: '', accountName: '', direction: 'debit' as const, amount: 100 },
      { accountCode: ACCOUNT.BANK, accountName: '银行存款', direction: 'credit' as const, amount: 100 },
    ];
    expect(validateVoucherLines(missingCode)).toEqual({ ok: false, message: '分录科目不能为空' });
  });

  it('按单据未收金额封顶分配核销金额', () => {
    expect(splitAmountByCap(10000, [6000, 8000])).toEqual([6000, 4000]);
    expect(splitAmountByCap(5000, [3000, 8000])).toEqual([3000, 2000]);
  });
});
