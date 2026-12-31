/**
 * 收付款与核销服务（单事务）：
 *  - 收款：核销客户的销售单 → 生成「借 库存现金/银行存款 / 贷 应收账款」凭证；
 *  - 付款：核销供应商的采购单 → 生成「借 应付账款 / 贷 库存现金/银行存款」凭证；
 *  - 校验每张单据的核销金额不超过未收/未付金额，合计必须等于收付款金额。
 * 往来余额由单据状态实时计算（见 domain/arap.ts），收付款单作废后自动恢复。
 */
import { db } from '../db/schema';
import { formatMoney } from '../domain/money';
import {
  purchaseBillOutstanding,
  saleBillOutstanding,
} from '../domain/arap';
import {
  buildPaymentLines,
  buildReceiptLines,
} from '../domain/voucher';
import type { FundAccount, PaymentBill, PaymentType } from '../domain/types';
import { isValidDateStr, nowIso, todayStr } from '../utils/date';
import { newId } from '../utils/id';
import { checkOptionalText, checkRequiredText, LIMITS } from '../utils/validation';
import { BizError, logAction, toFail, type Result } from './result';
import { nextNo } from './sequence';
import { reverseVouchers, writeVoucher } from './voucher-writer';

export interface PaymentAllocationInput {
  billId: string;
  amount: number;
}

export interface PaymentDraftInput {
  type: PaymentType;
  partnerId: string;
  date: string;
  amount: number;
  account: FundAccount;
  allocations: PaymentAllocationInput[];
  remark?: string;
  operator?: string;
}

/** 登记收款 / 付款并核销单据；成功后单据直接为已过账状态 */
export async function post(
  input: PaymentDraftInput
): Promise<Result<{ id: string; billNo: string; voucherId: string; voucherNo: string }>> {
  try {
    const data = await db.transaction(
      'rw',
      [db.paymentBills, db.salesBills, db.purchaseBills, db.vouchers, db.sequences, db.partners],
      async () => {
        if (input.type !== 'receive' && input.type !== 'pay') {
          throw new BizError('E-VALIDATION', '请选择收款或付款');
        }
        if (!isValidDateStr(input.date)) throw new BizError('E-VALIDATION', '请选择有效的日期');
        const partner = await db.partners.get(input.partnerId);
        if (!partner) throw new BizError('E-VALIDATION', '请选择往来单位');
        if (!Number.isInteger(input.amount) || input.amount <= 0) {
          throw new BizError('E-VALIDATION', '收付款金额必须大于 0，且最多 2 位小数');
        }
        if (input.account !== 'cash' && input.account !== 'bank') {
          throw new BizError('E-VALIDATION', '请选择资金账户');
        }
        const remark = (input.remark ?? '').trim();
        const remarkError = checkOptionalText(remark, '备注', LIMITS.remark);
        if (remarkError) throw new BizError('E-VALIDATION', remarkError);
        const operator = (input.operator ?? '').trim() || '操作员';
        const operatorError = checkRequiredText(operator, '操作员', LIMITS.operator);
        if (operatorError) throw new BizError('E-VALIDATION', operatorError);

        const allocations = input.allocations ?? [];
        if (allocations.length === 0) {
          throw new BizError('E-VALIDATION', '请至少勾选一张要核销的单据');
        }
        const seen = new Set<string>();
        let allocSum = 0;
        for (const a of allocations) {
          if (!a.billId) throw new BizError('E-VALIDATION', '核销单据不能为空');
          if (seen.has(a.billId)) throw new BizError('E-VALIDATION', '同一张单据不能重复核销');
          seen.add(a.billId);
          if (!Number.isInteger(a.amount) || a.amount <= 0) {
            throw new BizError('E-VALIDATION', '核销金额必须大于 0，且最多 2 位小数');
          }
          allocSum += a.amount;
        }
        if (allocSum !== input.amount) {
          throw new BizError(
            'E-VALIDATION',
            `核销合计 ${formatMoney(allocSum)} 元与${input.type === 'receive' ? '收款' : '付款'}金额 ${formatMoney(input.amount)} 元不一致，请调整核销明细`
          );
        }

        const payments = await db.paymentBills.toArray();
        const billNoMap = new Map<string, string>();

        for (const a of allocations) {
          if (input.type === 'receive') {
            const bill = await db.salesBills.get(a.billId);
            if (!bill) throw new BizError('E-VALIDATION', '被核销的销售单不存在');
            if (bill.status !== 'posted') {
              throw new BizError('E-VALIDATION', `只能核销已过账的销售单：${bill.billNo}`);
            }
            if (bill.customerId !== input.partnerId) {
              throw new BizError('E-VALIDATION', `单据 ${bill.billNo} 不属于所选客户`);
            }
            const outstanding = saleBillOutstanding(bill, payments);
            if (a.amount > outstanding) {
              throw new BizError(
                'E-OVER-ALLOC',
                `核销金额超过单据未收金额：${bill.billNo} 未收 ${formatMoney(outstanding)} 元，本次核销 ${formatMoney(a.amount)} 元`
              );
            }
            billNoMap.set(bill.id, bill.billNo);
          } else {
            const bill = await db.purchaseBills.get(a.billId);
            if (!bill) throw new BizError('E-VALIDATION', '被核销的采购单不存在');
            if (bill.status !== 'posted') {
              throw new BizError('E-VALIDATION', `只能核销已过账的采购单：${bill.billNo}`);
            }
            if (bill.supplierId !== input.partnerId) {
              throw new BizError('E-VALIDATION', `单据 ${bill.billNo} 不属于所选供应商`);
            }
            const outstanding = purchaseBillOutstanding(bill, payments);
            if (a.amount > outstanding) {
              throw new BizError(
                'E-OVER-ALLOC',
                `核销金额超过单据未付金额：${bill.billNo} 未付 ${formatMoney(outstanding)} 元，本次核销 ${formatMoney(a.amount)} 元`
              );
            }
            billNoMap.set(bill.id, bill.billNo);
          }
        }

        const isReceive = input.type === 'receive';
        const billNo = await nextNo(isReceive ? 'SK' : 'FK', input.date);
        const id = newId();
        const now = nowIso();

        const voucher = await writeVoucher({
          date: input.date,
          summary: isReceive ? `收到货款 ${billNo} · ${partner.name}` : `支付货款 ${billNo} · ${partner.name}`,
          lines: isReceive
            ? buildReceiptLines(input.amount, input.account)
            : buildPaymentLines(input.amount, input.account),
          sourceType: isReceive ? 'receipt' : 'payment',
          sourceId: id,
        });

        const bill: PaymentBill = {
          id,
          billNo,
          date: input.date,
          type: input.type,
          partnerId: input.partnerId,
          amount: input.amount,
          account: input.account,
          allocations: allocations.map((a) => ({
            billId: a.billId,
            billNo: billNoMap.get(a.billId) ?? '',
            amount: a.amount,
          })),
          status: 'posted',
          voucherId: voucher.id,
          remark: remark,
          createdAt: now,
          operator,
        };
        await db.paymentBills.add(bill);
        return { id, billNo, voucherId: voucher.id, voucherNo: voucher.voucherNo };
      }
    );
    logAction(
      '收付款登记',
      `${data.billNo} ${formatMoney(input.amount)} 元已核销 ${input.allocations.length} 张单据，凭证 ${data.voucherNo}`
    );
    return { ok: true, ...data };
  } catch (error) {
    return toFail(error, '登记收付款失败');
  }
}

/** 作废收付款单：生成红字凭证，往来余额自动恢复（核销记录不再计入） */
export async function voidBill(
  id: string,
  reason: string,
  date?: string
): Promise<Result<{ bill: PaymentBill; reverseVoucherId: string | null }>> {
  try {
    const data = await db.transaction(
      'rw',
      [db.paymentBills, db.vouchers, db.sequences],
      async () => {
        const bill = await db.paymentBills.get(id);
        if (!bill) throw new BizError('E-VALIDATION', '单据不存在');
        if (bill.status === 'void') {
          throw new BizError('E-ALREADY-VOID', `单据 ${bill.billNo} 已作废，请勿重复操作`);
        }
        const voidReason = reason.trim();
        if (!voidReason) throw new BizError('E-VALIDATION', '请填写作废原因');
        const reasonError = checkOptionalText(voidReason, '作废原因', LIMITS.remark);
        if (reasonError) throw new BizError('E-VALIDATION', reasonError);

        const reverses = await reverseVouchers(
          bill.id,
          [bill.voucherId],
          date ?? todayStr(),
          `${bill.type === 'receive' ? '收款单' : '付款单'} ${bill.billNo} 作废`
        );
        const updated: PaymentBill = {
          ...bill,
          status: 'void',
          voidedAt: nowIso(),
          voidReason: voidReason,
        };
        await db.paymentBills.put(updated);
        return { bill: updated, reverseVoucherId: reverses[0]?.id ?? null };
      }
    );
    logAction('收付款作废', `${data.bill.billNo} 已作废`);
    return { ok: true, ...data };
  } catch (error) {
    return toFail(error, '作废收付款单失败');
  }
}

export const paymentService = { post, void: voidBill };
