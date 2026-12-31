/**
 * 库存与移动加权平均成本（纯函数）。
 *
 * 为什么用移动加权平均：
 *  - 小微商贸 SKU 少、批次管理弱，移动加权平均只需「结存数量 + 结存金额 + 均价」三个数；
 *  - 每次采购入库后：均价 = 结存金额 ÷ 结存数量（保留 4 位小数，单位 1e-4 元）；
 *  - 每次销售出库按当前均价结转成本，出库不改变均价；
 *  - 全部卖完时把结存金额与尾差一次性结转，保证「数量 0 → 金额 0.00」。
 */
import { divRound, qtyToMilli, milliToQty } from './money';

export interface StockSnapshot {
  /** 结存数量（最多 3 位小数） */
  qty: number;
  /** 移动加权平均单价，单位 1e-4 元 */
  avgCost: number;
  /** 结存金额，单位：分 */
  amount: number;
}

export type MoveOutResult =
  | { ok: true; next: StockSnapshot; costAmount: number }
  | { ok: false; reason: 'insufficient' | 'amount-short' };

/**
 * 由结存金额与数量推导均价（1e-4 元）。
 * 推导：均价(元) = 金额(分)/100 ÷ 数量，再 ×10000 得 1e-4 元；
 *      以千分之一数量为单位，即 金额 × 100000 ÷ qtyMilli。
 */
export function avgCostFromAmount(amountCents: number, qty: number): number {
  const qtyMilli = qtyToMilli(qty);
  if (qtyMilli <= 0) return 0;
  return divRound(amountCents * 100000, qtyMilli);
}

/**
 * 按均价结转出库成本（分）。
 * 推导：成本(分) = 数量 × 均价(1e-4 元) ÷ 10000 × 100 = qtyMilli × avgCost ÷ 100000。
 */
export function costOfQty(qty: number, avgCost: number): number {
  return divRound(qtyToMilli(qty) * avgCost, 100000);
}

/** 采购入库 / 其他入库：数量与金额同时增加，随后重算均价 */
export function stockMoveIn(
  stock: StockSnapshot,
  inQty: number,
  inAmount: number
): StockSnapshot {
  const newQtyMilli = qtyToMilli(stock.qty) + qtyToMilli(inQty);
  const newAmount = stock.amount + inAmount;
  const newQty = milliToQty(newQtyMilli);
  return {
    qty: newQty,
    avgCost: newQtyMilli > 0 ? avgCostFromAmount(newAmount, newQty) : 0,
    amount: newQtyMilli > 0 ? newAmount : 0,
  };
}

/**
 * 按当前均价出库（销售出库）。
 * 库存不足直接拒绝（不允许负库存）；若本次出库后数量归零，则把剩余金额全部结转为成本，
 * 这样「卖完 → 结存金额 0.00」，不会留几分钱尾差。
 */
export function stockMoveOutByAvg(stock: StockSnapshot, outQty: number): MoveOutResult {
  const stockMilli = qtyToMilli(stock.qty);
  const outMilli = qtyToMilli(outQty);
  if (outMilli > stockMilli) return { ok: false, reason: 'insufficient' };
  const newQtyMilli = stockMilli - outMilli;
  if (newQtyMilli === 0) {
    return {
      ok: true,
      next: { qty: 0, avgCost: 0, amount: 0 },
      costAmount: stock.amount,
    };
  }
  const costAmount = costOfQty(outQty, stock.avgCost);
  const newAmount = stock.amount - costAmount;
  const newQty = milliToQty(newQtyMilli);
  return {
    ok: true,
    next: {
      qty: newQty,
      // 出库不改变单位成本，仅按剩余金额重算四舍五入后的均价，保证 金额 ≈ 数量 × 均价
      avgCost: avgCostFromAmount(newAmount, newQty),
      amount: newAmount,
    },
    costAmount,
  };
}

/**
 * 按指定金额出库或冲回（采购单作废时按原入库金额冲减库存）。
 * 数量或金额任一项不足以冲减都拒绝，防止出现负库存或负金额。
 */
export function stockMoveOutAtAmount(
  stock: StockSnapshot,
  outQty: number,
  outAmount: number
): MoveOutResult {
  const stockMilli = qtyToMilli(stock.qty);
  const outMilli = qtyToMilli(outQty);
  if (outMilli > stockMilli) return { ok: false, reason: 'insufficient' };
  if (outAmount > stock.amount) return { ok: false, reason: 'amount-short' };
  const newQtyMilli = stockMilli - outMilli;
  const newAmount = stock.amount - outAmount;
  const newQty = milliToQty(newQtyMilli);
  return {
    ok: true,
    next: {
      qty: newQty,
      avgCost: newQtyMilli > 0 ? avgCostFromAmount(newAmount, newQty) : 0,
      amount: newQtyMilli > 0 ? newAmount : 0,
    },
    costAmount: outAmount,
  };
}

/** 库存余额主键 */
export function stockKey(productId: string, warehouseId: string): string {
  return `${productId}|${warehouseId}`;
}

/** 空库存快照 */
export const EMPTY_STOCK: StockSnapshot = { qty: 0, avgCost: 0, amount: 0 };
