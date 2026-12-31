/** 采购单与销售单共用的表头 / 明细校验与归一化 */
import { lineAmount, milliToQty, qtyToMilli } from '../domain/money';
import { isValidDateStr } from '../utils/date';
import { checkOptionalText, checkRequiredText, isValidPriceCents, isValidQty, LIMITS } from '../utils/validation';
import { BizError } from './result';

export interface BillItemInput {
  productId: string;
  qty: number;
  price: number;
}

export interface NormalizedItem {
  productId: string;
  qty: number;
  price: number;
  amount: number;
}

export interface NormalizedItems {
  items: NormalizedItem[];
  totalQty: number;
  totalAmount: number;
}

/** 校验明细行并重新计算行金额、合计数量与合计金额（不信任前端传入的金额） */
export function normalizeBillItems(items: BillItemInput[]): NormalizedItems {
  if (!Array.isArray(items) || items.length === 0) {
    throw new BizError('E-VALIDATION', '请至少添加一行明细');
  }
  items.forEach((it, index) => {
    const row = index + 1;
    if (!it || !it.productId) throw new BizError('E-VALIDATION', `第 ${row} 行未选择商品`);
    if (!isValidQty(it.qty)) {
      throw new BizError('E-VALIDATION', `第 ${row} 行数量必须大于 0，且最多 3 位小数`);
    }
    if (!isValidPriceCents(it.price)) {
      throw new BizError('E-VALIDATION', `第 ${row} 行单价须为非负金额，且最多 2 位小数`);
    }
  });

  let totalMilli = 0;
  let totalAmount = 0;
  const list: NormalizedItem[] = items.map((it) => {
    const amount = lineAmount(it.qty, it.price);
    totalMilli += qtyToMilli(it.qty);
    totalAmount += amount;
    return { productId: it.productId, qty: it.qty, price: it.price, amount };
  });
  return { items: list, totalQty: milliToQty(totalMilli), totalAmount };
}

/** 校验并归一化表头（日期、备注、操作员） */
export function normalizeBillHeader(input: {
  date: string;
  remark?: string;
  operator?: string;
}): { remark: string; operator: string } {
  if (!isValidDateStr(input.date)) {
    throw new BizError('E-VALIDATION', '请选择有效的单据日期');
  }
  const remark = (input.remark ?? '').trim();
  const remarkError = checkOptionalText(remark, '备注', LIMITS.billRemark);
  if (remarkError) throw new BizError('E-VALIDATION', remarkError);

  const operator = (input.operator ?? '').trim() || '操作员';
  const operatorError = checkRequiredText(operator, '操作员', LIMITS.operator);
  if (operatorError) throw new BizError('E-VALIDATION', operatorError);

  return { remark, operator };
}
