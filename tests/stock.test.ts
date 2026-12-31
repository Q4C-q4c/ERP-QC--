import { describe, expect, it } from 'vitest';
import {
  avgCostFromAmount,
  costOfQty,
  EMPTY_STOCK,
  stockMoveIn,
  stockMoveOutAtAmount,
  stockMoveOutByAvg,
  type StockSnapshot,
} from '../src/domain/stock';

describe('移动加权平均成本', () => {
  it('首次入库：10 个 × 10.00 元 → 金额 100.00、均价 10.0000', () => {
    const s = stockMoveIn(EMPTY_STOCK, 10, 10000);
    expect(s).toEqual({ qty: 10, avgCost: 100000, amount: 10000 });
  });

  it('再次入库 10 个 × 12.00 元 → 均价 11.00，结存 20 个 220.00 元', () => {
    const first = stockMoveIn(EMPTY_STOCK, 10, 10000);
    const second = stockMoveIn(first, 10, 12000);
    expect(second.qty).toBe(20);
    expect(second.amount).toBe(22000);
    expect(second.avgCost).toBe(110000);
    expect(avgCostFromAmount(22000, 20)).toBe(110000);
  });

  it('销售 5 个：按均价结转成本 55.00，结存 15 个 165.00 元', () => {
    const stock: StockSnapshot = { qty: 20, avgCost: 110000, amount: 22000 };
    const res = stockMoveOutByAvg(stock, 5);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.costAmount).toBe(5500);
    expect(res.next).toEqual({ qty: 15, avgCost: 110000, amount: 16500 });
  });

  it('全部卖完：结存数量 0 且结存金额必须为 0.00（尾差全部结转）', () => {
    const afterBuy = stockMoveIn(stockMoveIn(EMPTY_STOCK, 10, 10000), 10, 12000);
    const firstSale = stockMoveOutByAvg(afterBuy, 5);
    expect(firstSale.ok).toBe(true);
    if (!firstSale.ok) return;
    // 作废场景下再加回剩余；这里直接继续卖完剩余 15 个
    const rest = stockMoveOutByAvg(firstSale.next, 15);
    expect(rest.ok).toBe(true);
    if (!rest.ok) return;
    expect(rest.costAmount).toBe(16500);
    expect(rest.next).toEqual({ qty: 0, avgCost: 0, amount: 0 });
  });

  it('存在除不尽单价时，卖完仍把剩余金额全部结转为成本', () => {
    // 3 个共 10.00 元 → 均价 3.3333 元；每次卖 1 个，成本 3.33 / 3.34 / 3.33 元，合计 10.00 元
    let stock = stockMoveIn(EMPTY_STOCK, 3, 1000);
    expect(stock.avgCost).toBe(33333);
    let totalCost = 0;
    for (let i = 0; i < 3; i += 1) {
      const res = stockMoveOutByAvg(stock, 1);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      totalCost += res.costAmount;
      stock = res.next;
    }
    expect(totalCost).toBe(1000);
    expect(stock).toEqual({ qty: 0, avgCost: 0, amount: 0 });
  });

  it('小数数量出库：0.333 个按均价结转，结存金额与数量×均价吻合', () => {
    const stock: StockSnapshot = { qty: 1, avgCost: 1000000, amount: 10000 };
    const res = stockMoveOutByAvg(stock, 0.333);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.costAmount).toBe(3330);
    expect(res.next.qty).toBe(0.667);
    expect(res.next.amount).toBe(6670);
    // 6670 分 ÷ 0.667 个 = 100.00 元/个
    expect(res.next.avgCost).toBe(1000000);
    expect(costOfQty(res.next.qty, res.next.avgCost)).toBe(6670);
  });

  it('库存不足：库存 3 出库 5 被拒绝，不产生新结存', () => {
    const stock: StockSnapshot = { qty: 3, avgCost: 100000, amount: 3000 };
    const res = stockMoveOutByAvg(stock, 5);
    expect(res).toEqual({ ok: false, reason: 'insufficient' });
  });

  it('按指定金额冲回（采购作废）：数量或金额不足都拒绝', () => {
    const stock: StockSnapshot = { qty: 20, avgCost: 110000, amount: 22000 };
    const ok = stockMoveOutAtAmount(stock, 10, 12000);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.next).toEqual({ qty: 10, avgCost: 100000, amount: 10000 });
    expect(stockMoveOutAtAmount(stock, 25, 10000)).toEqual({ ok: false, reason: 'insufficient' });
    expect(stockMoveOutAtAmount(stock, 5, 30000)).toEqual({ ok: false, reason: 'amount-short' });
  });

  it('多次入库的均价与精度：金额 × 100000 ÷ 数量(千分位)', () => {
    expect(avgCostFromAmount(30, 3)).toBe(1000);
    expect(avgCostFromAmount(10001, 3)).toBe(333367);
    expect(avgCostFromAmount(100, 0)).toBe(0);
  });
});
