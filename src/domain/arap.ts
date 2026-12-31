/**
 * 应收应付与核销规则（纯函数）。
 *
 * 口径：
 *  - 应收余额 = 期初应收 + 已过账销售单合计 − 已过账收款单合计（按往来单位汇总）；
 *  - 应付余额 = 期初应付 + 已过账采购单合计 − 已过账付款单合计；
 *  - 作废单据（status=void）与作废收付款单不计入；红字凭证只影响总账与报表，不重复影响往来余额，
 *    避免「单据状态 + 冲销凭证」两头各算一次。
 *  - 单据未收/未付金额 = 单据金额 − 所有已过账收付款单中核销到该单据的金额。
 */
import type { Partner, PaymentBill, PurchaseBill, SalesBill } from './types';

/** 单据被核销的累计金额（只看已过账的收付款单） */
export function allocatedToBill(billId: string, payments: PaymentBill[]): number {
  let total = 0;
  for (const p of payments) {
    if (p.status !== 'posted') continue;
    for (const a of p.allocations) {
      if (a.billId === billId) total += a.amount;
    }
  }
  return total;
}

/** 销售单未收金额（分）；未过账单据不可核销，直接返回 0 */
export function saleBillOutstanding(bill: SalesBill, payments: PaymentBill[]): number {
  if (bill.status !== 'posted') return 0;
  return bill.totalAmount - allocatedToBill(bill.id, payments);
}

/** 采购单未付金额（分）；未过账单据不可核销，直接返回 0 */
export function purchaseBillOutstanding(bill: PurchaseBill, payments: PaymentBill[]): number {
  if (bill.status !== 'posted') return 0;
  return bill.totalAmount - allocatedToBill(bill.id, payments);
}

export interface PartnerBalance {
  /** 应收余额（分），正数表示客户欠我方 */
  receivable: number;
  /** 应付余额（分），正数表示我方欠供应商 */
  payable: number;
  /** 已过账销售合计 */
  salesTotal: number;
  /** 已过账销售成本合计 */
  salesCost: number;
  /** 已过账收款合计 */
  receivedTotal: number;
  /** 已过账采购合计 */
  purchaseTotal: number;
  /** 已过账付款合计 */
  paidTotal: number;
}

export function partnerBalances(
  partner: Partner,
  salesBills: SalesBill[],
  purchaseBills: PurchaseBill[],
  payments: PaymentBill[]
): PartnerBalance {
  let salesTotal = 0;
  let salesCost = 0;
  let purchaseTotal = 0;
  let receivedTotal = 0;
  let paidTotal = 0;

  for (const b of salesBills) {
    if (b.status !== 'posted' || b.customerId !== partner.id) continue;
    salesTotal += b.totalAmount;
    salesCost += b.totalCost ?? 0;
  }
  for (const b of purchaseBills) {
    if (b.status !== 'posted' || b.supplierId !== partner.id) continue;
    purchaseTotal += b.totalAmount;
  }
  for (const p of payments) {
    if (p.status !== 'posted' || p.partnerId !== partner.id) continue;
    if (p.type === 'receive') receivedTotal += p.amount;
    else paidTotal += p.amount;
  }

  return {
    receivable: (partner.openingReceivable ?? 0) + salesTotal - receivedTotal,
    payable: (partner.openingPayable ?? 0) + purchaseTotal - paidTotal,
    salesTotal,
    salesCost,
    receivedTotal,
    purchaseTotal,
    paidTotal,
  };
}
