/**
 * 采购入库服务：唯一允许写采购单、库存、库存流水、采购凭证的地方。
 * 过账 / 作废 / 保存草稿都在单个 Dexie 事务内完成，任一步失败整体回滚。
 */
import { db } from '../db/schema';
import { formatMoney, formatQty } from '../domain/money';
import { stockKey, stockMoveIn, stockMoveOutAtAmount, avgCostFromAmount, EMPTY_STOCK } from '../domain/stock';
import type { StockSnapshot } from '../domain/stock';
import { ACCOUNT_NAMES, buildPurchaseLines } from '../domain/voucher';
import type { PurchaseBill } from '../domain/types';
import { nowIso, todayStr } from '../utils/date';
import { newId } from '../utils/id';
import { checkOptionalText, LIMITS } from '../utils/validation';
import { type BillItemInput, normalizeBillHeader, normalizeBillItems } from './bill-common';
import { BizError, logAction, toFail, type Result } from './result';
import { nextNo } from './sequence';
import { reverseVouchers, writeVoucher } from './voucher-writer';

export interface PurchaseDraftInput {
  /** 传入 id 表示更新已有草稿；不传表示新建 */
  id?: string;
  date: string;
  supplierId: string;
  warehouseId: string;
  remark?: string;
  operator?: string;
  items: BillItemInput[];
}

/** 保存采购入库单草稿（新建或更新），返回单据 id 与单号 */
export async function saveDraft(
  input: PurchaseDraftInput
): Promise<Result<{ id: string; billNo: string }>> {
  try {
    const data = await db.transaction(
      'rw',
      [db.purchaseBills, db.partners, db.warehouses, db.products, db.sequences],
      async () => {
        const header = normalizeBillHeader(input);
        const { items, totalQty, totalAmount } = normalizeBillItems(input.items);

        if (!input.supplierId) throw new BizError('E-VALIDATION', '请选择供应商');
        const supplier = await db.partners.get(input.supplierId);
        if (!supplier) throw new BizError('E-VALIDATION', '供应商不存在，请先在往来单位中维护');
        if (supplier.type === 'customer') {
          throw new BizError('E-VALIDATION', `「${supplier.name}」是客户，不能作为供应商；请先在往来单位中把类型改为供应商或客户兼供应商`);
        }
        if (!input.warehouseId) throw new BizError('E-VALIDATION', '请选择入库仓库');
        const warehouse = await db.warehouses.get(input.warehouseId);
        if (!warehouse) throw new BizError('E-VALIDATION', '仓库不存在');

        for (const it of items) {
          const product = await db.products.get(it.productId);
          if (!product) throw new BizError('E-VALIDATION', `第 ${items.indexOf(it) + 1} 行商品不存在，请重新选择`);
        }

        if (input.id) {
          const existing = await db.purchaseBills.get(input.id);
          if (!existing) throw new BizError('E-VALIDATION', '单据不存在或已被清除');
          if (existing.status !== 'draft') {
            throw new BizError('E-VALIDATION', `单据 ${existing.billNo} 已${existing.status === 'posted' ? '过账' : '作废'}，不能修改`);
          }
          const updated: PurchaseBill = {
            ...existing,
            date: input.date,
            supplierId: input.supplierId,
            warehouseId: input.warehouseId,
            items,
            totalQty,
            totalAmount,
            remark: header.remark,
            operator: header.operator,
          };
          await db.purchaseBills.put(updated);
          return { id: updated.id, billNo: updated.billNo };
        }

        const billNo = await nextNo('CG', input.date);
        const bill: PurchaseBill = {
          id: newId(),
          billNo,
          date: input.date,
          supplierId: input.supplierId,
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
        await db.purchaseBills.add(bill);
        return { id: bill.id, billNo };
      }
    );
    return { ok: true, ...data };
  } catch (error) {
    return toFail(error, '保存采购单失败');
  }
}

/**
 * 采购过账（单事务）：
 *  1. 校验草稿状态（已过账返回 E-DUP-BILL，保证重复提交幂等）；
 *  2. 逐行增加库存、写库存流水（bizType=purchase）；
 *  3. 生成采购凭证：借 库存商品 / 贷 应付账款；
 *  4. 单据状态改为 posted 并记录凭证 id。
 */
export async function post(
  id: string
): Promise<Result<{ bill: PurchaseBill; voucherId: string; voucherNo: string }>> {
  try {
    const data = await db.transaction(
      'rw',
      [db.purchaseBills, db.products, db.stocks, db.stockLedgers, db.vouchers, db.sequences],
      async () => {
        const bill = await db.purchaseBills.get(id);
        if (!bill) throw new BizError('E-VALIDATION', '单据不存在，无法过账');
        if (bill.status === 'posted') {
          throw new BizError('E-DUP-BILL', `单据 ${bill.billNo} 已过账，请勿重复提交`);
        }
        if (bill.status === 'void') {
          throw new BizError('E-ALREADY-VOID', `单据 ${bill.billNo} 已作废，不能过账`);
        }

        const { items, totalQty, totalAmount } = normalizeBillItems(bill.items);
        const now = nowIso();

        for (const it of items) {
          const product = await db.products.get(it.productId);
          if (!product) throw new BizError('E-VALIDATION', '明细中的商品不存在，请重新选择商品');
          const key = stockKey(it.productId, bill.warehouseId);
          const row = await db.stocks.get(key);
          const snapshot: StockSnapshot = row
            ? { qty: row.qty, avgCost: row.avgCost, amount: row.amount }
            : EMPTY_STOCK;
          const next = stockMoveIn(snapshot, it.qty, it.amount);
          await db.stocks.put({
            id: key,
            productId: it.productId,
            warehouseId: bill.warehouseId,
            ...next,
            updatedAt: now,
          });
          await db.stockLedgers.add({
            id: newId(),
            date: bill.date,
            productId: it.productId,
            warehouseId: bill.warehouseId,
            bizType: 'purchase',
            bizNo: bill.billNo,
            inQty: it.qty,
            outQty: 0,
            // 入库单位成本（1e-4 元）= 行金额 ÷ 数量
            unitCost: avgCostFromAmount(it.amount, it.qty),
            amount: it.amount,
            balanceQty: next.qty,
            balanceAmount: next.amount,
            createdAt: now,
          });
        }

        const voucher = await writeVoucher({
          date: bill.date,
          summary: `采购入库 ${bill.billNo}`,
          lines: buildPurchaseLines(totalAmount),
          sourceType: 'purchase',
          sourceId: bill.id,
        });

        const updated: PurchaseBill = {
          ...bill,
          items,
          totalQty,
          totalAmount,
          status: 'posted',
          voucherIds: [voucher.id],
          postedAt: now,
        };
        await db.purchaseBills.put(updated);
        return { bill: updated, voucherId: voucher.id, voucherNo: voucher.voucherNo };
      }
    );
    logAction(
      '采购过账',
      `${data.bill.billNo} 金额 ${formatMoney(data.bill.totalAmount)} 元，凭证 ${data.voucherNo}（${ACCOUNT_NAMES['1405']} / ${ACCOUNT_NAMES['2202']}）`
    );
    return { ok: true, ...data };
  } catch (error) {
    return toFail(error, '采购单过账失败');
  }
}

/**
 * 采购单作废（单事务）：按原入库数量与金额冲减库存，写冲回流水，生成红字凭证。
 * 若该批货已卖出导致库存不足，则拒绝作废并提示先处理销售单。
 */
export async function voidBill(
  id: string,
  reason: string,
  date?: string
): Promise<Result<{ bill: PurchaseBill; reverseVoucherIds: string[] }>> {
  try {
    const data = await db.transaction(
      'rw',
      [db.purchaseBills, db.products, db.stocks, db.stockLedgers, db.vouchers, db.sequences],
      async () => {
        const bill = await db.purchaseBills.get(id);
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
          const product = await db.products.get(it.productId);
          const productName = product?.name ?? it.productId;
          const key = stockKey(it.productId, bill.warehouseId);
          const row = await db.stocks.get(key);
          const snapshot: StockSnapshot = row
            ? { qty: row.qty, avgCost: row.avgCost, amount: row.amount }
            : EMPTY_STOCK;
          const res = stockMoveOutAtAmount(snapshot, it.qty, it.amount);
          if (!res.ok) {
            if (res.reason === 'insufficient') {
              throw new BizError(
                'E-STOCK-NEG',
                `库存不足：${productName} 当前库存 ${formatQty(snapshot.qty)}，冲回需要 ${formatQty(it.qty)}，请先处理已销售出库的部分`
              );
            }
            throw new BizError(
              'E-STOCK-NEG',
              `库存金额不足：${productName} 当前结存金额 ${formatMoney(snapshot.amount)} 元，冲回需要 ${formatMoney(it.amount)} 元，请先处理相关出库单`
            );
          }
          await db.stocks.put({
            id: key,
            productId: it.productId,
            warehouseId: bill.warehouseId,
            ...res.next,
            updatedAt: now,
          });
          await db.stockLedgers.add({
            id: newId(),
            date: voidDate,
            productId: it.productId,
            warehouseId: bill.warehouseId,
            bizType: 'void-purchase',
            bizNo: bill.billNo,
            inQty: 0,
            outQty: it.qty,
            unitCost: avgCostFromAmount(it.amount, it.qty),
            amount: -it.amount,
            balanceQty: res.next.qty,
            balanceAmount: res.next.amount,
            createdAt: now,
          });
        }

        const reverses = await reverseVouchers(
          bill.id,
          bill.voucherIds,
          voidDate,
          `采购单 ${bill.billNo} 作废`
        );
        const updated: PurchaseBill = {
          ...bill,
          status: 'void',
          voidedAt: now,
          voidReason: voidReason,
          voucherIds: [...bill.voucherIds, ...reverses.map((v) => v.id)],
        };
        await db.purchaseBills.put(updated);
        return { bill: updated, reverseVoucherIds: reverses.map((v) => v.id) };
      }
    );
    logAction('采购作废', `${data.bill.billNo} 已作废，红字凭证 ${data.reverseVoucherIds.length} 张`);
    return { ok: true, ...data };
  } catch (error) {
    return toFail(error, '作废采购单失败');
  }
}

export const purchaseService = { saveDraft, post, void: voidBill };
