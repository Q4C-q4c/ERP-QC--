import { describe, expect, it } from 'vitest';
import {
  allocatedToBill,
  partnerBalances,
  purchaseBillOutstanding,
  saleBillOutstanding,
} from '../src/domain/arap';
import type { Partner, PaymentBill, PurchaseBill, SalesBill } from '../src/domain/types';

const partner: Partner = {
  id: 'p-1',
  code: 'C-0001',
  name: 'B 便利店',
  type: 'both',
  openingReceivable: 2000,
  openingPayable: 3000,
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
};

function sales(partial: Partial<SalesBill> & Pick<SalesBill, 'id' | 'totalAmount' | 'status'>): SalesBill {
  return {
    billNo: `XS-${partial.id}`,
    date: '2026-12-10',
    customerId: 'p-1',
    warehouseId: 'wh-main',
    items: [],
    totalQty: 1,
    totalCost: 0,
    voucherIds: [],
    operator: '测试',
    createdAt: '2026-12-10T00:00:00Z',
    ...partial,
  };
}

function purchase(partial: Partial<PurchaseBill> & Pick<PurchaseBill, 'id' | 'totalAmount' | 'status'>): PurchaseBill {
  return {
    billNo: `CG-${partial.id}`,
    date: '2026-12-10',
    supplierId: 'p-1',
    warehouseId: 'wh-main',
    items: [],
    totalQty: 1,
    voucherIds: [],
    operator: '测试',
    createdAt: '2026-12-10T00:00:00Z',
    ...partial,
  };
}

function payment(partial: Partial<PaymentBill> & Pick<PaymentBill, 'id' | 'type' | 'amount' | 'status' | 'allocations'>): PaymentBill {
  return {
    billNo: `SK-${partial.id}`,
    date: '2026-12-20',
    partnerId: 'p-1',
    account: 'bank',
    voucherId: 'v-1',
    createdAt: '2026-12-20T00:00:00Z',
    operator: '测试',
    ...partial,
  };
}

describe('应收应付与核销', () => {
  const salesBills = [
    sales({ id: 's1', totalAmount: 10000, status: 'posted', totalCost: 5500 }),
    sales({ id: 's2', totalAmount: 3000, status: 'posted', totalCost: 1500 }),
    sales({ id: 's3', totalAmount: 9000, status: 'draft' }),
    sales({ id: 's4', totalAmount: 5000, status: 'void' }),
  ];
  const purchaseBills = [
    purchase({ id: 'p1', totalAmount: 12000, status: 'posted' }),
    purchase({ id: 'p2', totalAmount: 2000, status: 'void' }),
  ];
  const payments: PaymentBill[] = [
    payment({
      id: 'pay1',
      type: 'receive',
      amount: 6000,
      status: 'posted',
      allocations: [{ billId: 's1', billNo: 'XS-s1', amount: 6000 }],
    }),
    payment({
      id: 'pay2',
      type: 'receive',
      amount: 1000,
      status: 'void',
      allocations: [{ billId: 's1', billNo: 'XS-s1', amount: 1000 }],
    }),
    payment({
      id: 'pay3',
      type: 'pay',
      amount: 5000,
      status: 'posted',
      allocations: [{ billId: 'p1', billNo: 'CG-p1', amount: 5000 }],
    }),
  ];

  it('单据被核销金额只统计已过账的收付款单', () => {
    expect(allocatedToBill('s1', payments)).toBe(6000);
    expect(allocatedToBill('p1', payments)).toBe(5000);
    expect(allocatedToBill('unknown', payments)).toBe(0);
  });

  it('单据未收 / 未付金额 = 单据金额 − 已核销金额；草稿与作废单不可核销', () => {
    expect(saleBillOutstanding(salesBills[0], payments)).toBe(4000);
    expect(saleBillOutstanding(salesBills[1], payments)).toBe(3000);
    expect(saleBillOutstanding(salesBills[2], payments)).toBe(0);
    expect(saleBillOutstanding(salesBills[3], payments)).toBe(0);
    expect(purchaseBillOutstanding(purchaseBills[0], payments)).toBe(7000);
    expect(purchaseBillOutstanding(purchaseBills[1], payments)).toBe(0);
  });

  it('往来余额 = 期初 + 已过账单据 − 已过账收付款', () => {
    const balance = partnerBalances(partner, salesBills, purchaseBills, payments);
    // 应收 = 2000 期初 + (10000 + 3000) − 6000 = 9000
    expect(balance.receivable).toBe(9000);
    // 应付 = 3000 期初 + 12000 − 5000 = 10000
    expect(balance.payable).toBe(10000);
    expect(balance.salesTotal).toBe(13000);
    expect(balance.salesCost).toBe(7000);
    expect(balance.receivedTotal).toBe(6000);
    expect(balance.purchaseTotal).toBe(12000);
    expect(balance.paidTotal).toBe(5000);
  });

  it('只统计属于该往来单位的单据', () => {
    const other: Partner = { ...partner, id: 'p-2', openingReceivable: 0, openingPayable: 0 };
    const balance = partnerBalances(other, salesBills, purchaseBills, payments);
    expect(balance).toEqual({
      receivable: 0,
      payable: 0,
      salesTotal: 0,
      salesCost: 0,
      receivedTotal: 0,
      purchaseTotal: 0,
      paidTotal: 0,
    });
  });
});
