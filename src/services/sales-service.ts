/**
 * 销售出库服务：唯一允许写销售单、库存、库存流水、销售凭证的地方。
 * 过账时按「移动加权平均」结转成本，库存不足直接拦截（不允许负库存）。
 * 过账生成两张凭证：收入凭证（应收 / 收入）与成本凭证（成本 / 库存商品）。
 */
import { db } from '../db/schema';
import { formatMoney, formatQty } from '../domain/money';
import {
  EMPTY_STOCK,
  stockKey,
  stockMoveIn,
  stockMoveOutByAvg,
  type StockSnapshot,
} from '../domain/stock';
import { buildSaleCostLines, buildSaleIncomeLines } from '../domain/voucher';
import type { SalesBill } from '../domain/types';
import { nowIso, todayStr } from '../utils/date';
import { newId } from '../utils/id';
import { checkOptionalText, LIMITS } from '../utils/validation';
import { type BillItemInput, normalizeBillHeader, normalizeBillItems } from './bill-common';
import { BizError, logAction, toFail, type Result } from './result';
import { nextNo } from './sequence';
import { reverseVouchers, writeVoucher } from './voucher-writer';

export interface SalesDraftInput {
  id?: string;
  date: string;
  customerId: string;
  warehouseId: string;
  remark?: string;
  operator?: string;
  items: BillItemInput[];
}

/** 保存销售出库单草稿（新建或更新） */
export async function saveDraft(
  input: SalesDraftInput
): Promise<Result<{ id: string; billNo: string }>> {
  try {
    const data = await db.transaction(
      'rw',
      [db.salesBills, db.partners, db.warehouses, db.products, db.sequences],
      async () => {
        const header = normalizeBillHeader(input);
        const { items, totalQty, totalAmount } = normalizeBillItems(input.items);

        if (!input.customerId) throw new BizError('E-VALIDATION', '请选择客户');
        const customer = await db.partners.get(input.customerId);
        if (!customer) throw new BizError('E-VALIDATION', '客户不存在，请先在往来单位中维护');
        if (customer.type === 'supplier') {
          throw new BizError('E-VALIDATION', `「${customer.name}」是供应商，不能作为客户；请先在往来单位中把类型改为客户或客户兼供应商`);
        }
        if (!input.warehouseId) throw new BizError('E-VALIDATION', '请选择出库仓库');
        const warehouse = await db.warehouses.get(input.warehouseId);
        if (!warehouse) throw new BizError('E-VALIDATION', '仓库不存在');

        for (let i = 0; i < items.length; i += 1) {
          const product = await db.products.get(items[i].productId);
          if (!product) throw new BizError('E-VALIDATION', `第 ${i + 1} 行商品不存在，请重新选择`);
        }

        if (input.id) {
          const existing = await db.salesBills.get(input.id);
          if (!existing) throw new BizError('E-VALIDATION', '单据不存在或已被清除');
          if (existing.status !== 'draft') {
            throw new BizError('E-VALIDATION', `单据 ${existing.billNo} 已${existing.status === 'posted' ? '过账' : '作废'}，不能修改`);
          }
          const updated: SalesBill = {
            ...existing,
            date: input.date,
            customerId: input.customerId,
            warehouseId: input.warehouseId,
            items: items.map((it) => ({ ...it })),
            totalQty,
            totalAmount,
            remark: header.remark,
            operator: header.operator,
          };
          await db.salesBills.put(updated);
          return { id: updated.id, billNo: updated.billNo };
        }

        const billNo = await nextNo('XS', input.date);
        const bill: SalesBill = {
          id: newId(),
          billNo,
          date: input.date,
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          items,
          totalQty,
          totalAmount,
          status: 'draft',
          voucherIds: [],
          remark: header.remark,
          operator: header.operator,
          createdAt: nowIso(),
        };
        await db.salesBills.add(bill);
        return { id: bill.id, billNo };
      }
    );
    return { ok: true, ...data };
  } catch (error) {
    return toFail(error, '保存销售单失败');
  }
}

/**
 * 销售过账（单事务）：
 *  1. 校验草稿状态（重复提交返回 E-DUP-BILL）；
 *  2. 逐行按当前移动加权平均单价结转成本；库存不足返回 E-STOCK-NEG 并整体回滚；
 *  3. 扣减库存、写库存流水（bizType=sale）；
 *  4. 生成收入凭证与成本凭证；
 *  5. 单据状态改为 posted，记录成本与凭证 id。
 */
export async function post(
  id: string
): Promise<Result<{ bill: SalesBill; voucherIds: string[]; voucherNos: string[] }>> {
  try {
    const data = await db.transaction(
      'rw',
      [db.salesBills, db.partners, db.products, db.stocks, db.stockLedgers, db.vouchers, db.sequences],
      async () => {
        const bill = await db.salesBills.get(id);
        if (!bill) throw new BizError('E-VALIDATION', '单据不存在，无法过账');
        if (bill.status === 'posted') {
          throw new BizError('E-DUP-BILL', `单据 ${bill.billNo} 已过账，请勿重复提交`);
        }
        if (bill.status === 'void') {
          throw new BizError('E-ALREADY-VOID', `单据 ${bill.billNo} 已作废，不能过账`);
        }

        const customer = await db.partners.get(bill.customerId);
        const customerName = customer?.name ?? '客户';
        const { items: normalized, totalQty, totalAmount } = normalizeBillItems(bill.items);
        const now = nowIso();
        const items: SalesBill['items'] = [];
        let totalCost = 0;

        for (let i = 0; i < normalized.length; i += 1) {
          const it = normalized[i];
          const product = await db.products.get(it.productId);
          if (!product) throw new BizError('E-VALIDATION', `第 ${i + 1} 行商品不存在，请重新选择商品`);
          const key = stockKey(it.productId, bill.warehouseId);
          const row = await db.stocks.get(key);
          const snapshot: StockSnapshot = row
            ? { qty: row.qty, avgCost: row.avgCost, amount: row.amount }
            : EMPTY_STOCK;
          const res = stockMoveOutByAvg(snapshot, it.qty);
          if (!res.ok) {
            throw new BizError(
              'E-STOCK-NEG',
              `库存不足：${product.name} 当前库存 ${formatQty(snapshot.qty)}，本次出库 ${formatQty(it.qty)}`
            );
          }
          // 成本单价取本次出库前的移动加权平均单价（1e-4 元），写入明细便于追溯与作废冲回
          items.push({ ...it, avgCost: snapshot.avgCost, costAmount: res.costAmount });
          totalCost += res.costAmount;

          await db.stocks.put({
            id: key,
            productId: it.productId,
            warehouseId: bill.warehouseId,
            ...res.next,
            updatedAt: now,
          });
          await db.stockLedgers.add({
            id: newId(),
            date: bill.date,
            productId: it.productId,
            warehouseId: bill.warehouseId,
            bizType: 'sale',
            bizNo: bill.billNo,
            inQty: 0,
            outQty: it.qty,
            unitCost: snapshot.avgCost,
            amount: -res.costAmount,
            balanceQty: res.next.qty,
            balanceAmount: res.next.amount,
            createdAt: now,
          });
        }

        const incomeVoucher = await writeVoucher({
          date: bill.date,
          summary: `销售出库 ${bill.billNo} · ${customerName}`,
          lines: buildSaleIncomeLines(totalAmount),
          sourceType: 'sale-income',
          sourceId: bill.id,
        });
        const costVoucher = await writeVoucher({
          date: bill.date,
          summary: `结转销售成本 ${bill.billNo}`,
          lines: buildSaleCostLines(totalCost),
          sourceType: 'sale-cost',
          sourceId: bill.id,
        });

        const updated: SalesBill = {
          ...bill,
          items,
          totalQty,
          totalAmount,
          totalCost,
          status: 'posted',
          voucherIds: [incomeVoucher.id, costVoucher.id],
          postedAt: now,
        };
        await db.salesBills.put(updated);
        return {
          bill: updated,
          voucherIds: [incomeVoucher.id, costVoucher.id],
          voucherNos: [incomeVoucher.voucherNo, costVoucher.voucherNo],
        };
      }
    );
    logAction(
      '销售过账',
      `${data.bill.billNo} 金额 ${formatMoney(data.bill.totalAmount)} 元，成本 ${formatMoney(data.bill.totalCost ?? 0)} 元，凭证 ${data.voucherNos.join('、')}`
    );
    return { ok: true, ...data };
  } catch (error) {
    return toFail(error, '销售单过账失败');
  }
}

/**
 * 销售单作废（单事务）：恢复库存（数量 + 成本金额）、写冲回流水、生成红字冲销凭证（收入 + 成本各一张）。
 * 红字凭证记在作废当日，原凭证标记 isReversed。
 */
export async function voidBill(
  id: string,
  reason: string,
  date?: string
): Promise<Result<{ bill: SalesBill; reverseVoucherIds: string[] }>> {
  try {
    const data = await db.transaction(
      'rw',
      [db.salesBills, db.products, db.stocks, db.stockLedgers, db.vouchers, db.sequences],
      async () => {
        const bill = await db.salesBills.get(id);
        if (!bill) throw new BizError('E-VALIDATION', '单据不存在');
        if (bill.status === 'void') {
          throw new BizError('E-ALREADY-VOID', `单据 ${bill.billNo} 已作废，请勿重复操作`);
        }
        if (bill.status !== 'posted') {
          throw new BizError('E-VALIDATION', '仅已过账的单据可以作废');
        }
        const voidReason = reason.trim();
        if (!voidReason) throw new BizError('E-VALIDATION', '请填写作废原因');
        const reasonError = checkOptionalText(voidReason, '作废原因', LIMITS.remark);
        if (reasonError) throw new BizError('E-VALIDATION', reasonError);

        const voidDate = date ?? todayStr();
        const now = nowIso();

        for (const it of bill.items) {
          const key = stockKey(it.productId, bill.warehouseId);
          const row = await db.stocks.get(key);
          const snapshot: StockSnapshot = row
            ? { qty: row.qty, avgCost: row.avgCost, amount: row.amount }
            : EMPTY_STOCK;
          // 按出库时结转的成本金额原样加回库存，并重算均价（相当于撤销这笔出库对均价的影响）
          const next = stockMoveIn(snapshot, it.qty, it.costAmount ?? 0);
          await db.stocks.put({
            id: key,
            productId: it.productId,
            warehouseId: bill.warehouseId,
            ...next,
            updatedAt: now,
          });
          await db.stockLedgers.add({
            id: newId(),
            date: voidDate,
            productId: it.productId,
            warehouseId: bill.warehouseId,
            bizType: 'void-sale',
            bizNo: bill.billNo,
            inQty: it.qty,
            outQty: 0,
            unitCost: it.avgCost ?? 0,
            amount: it.costAmount ?? 0,
            balanceQty: next.qty,
            balanceAmount: next.amount,
            createdAt: now,
          });
        }

        const reverses = await reverseVouchers(
          bill.id,
          bill.voucherIds,
          voidDate,
          `销售单 ${bill.billNo} 作废`
        );
        const updated: SalesBill = {
          ...bill,
          status: 'void',
          voidedAt: now,
          voidReason: voidReason,
          voucherIds: [...bill.voucherIds, ...reverses.map((v) => v.id)],
        };
        await db.salesBills.put(updated);
        return { bill: updated, reverseVoucherIds: reverses.map((v) => v.id) };
      }
    );
    logAction('销售作废', `${data.bill.billNo} 已作废，红字凭证 ${data.reverseVoucherIds.length} 张`);
    return { ok: true, ...data };
  } catch (error) {
    return toFail(error, '作废销售单失败');
  }
}

export const salesService = { saveDraft, post, void: voidBill };
