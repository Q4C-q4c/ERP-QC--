import { describe, expect, it } from 'vitest';
import {
  centsToInput,
  centsToYuan,
  divRound,
  formatAvgCost,
  formatMoney,
  formatPercent,
  formatQty,
  formatYuan,
  lineAmount,
  parseQty,
  parseYuanToCents,
  qtyToMilli,
  yuanToCents,
} from '../src/domain/money';

describe('金额：元 ↔ 分 转换与格式化', () => {
  it('把两位小数的元字符串精确解析为分', () => {
    expect(parseYuanToCents('10.00')).toBe(1000);
    expect(parseYuanToCents('0.10')).toBe(10);
    expect(parseYuanToCents('0.1')).toBe(10);
    expect(parseYuanToCents('12.5')).toBe(1250);
    expect(parseYuanToCents(' 2.50 ')).toBe(250);
    expect(parseYuanToCents('0')).toBe(0);
    expect(parseYuanToCents('1234.56')).toBe(123456);
  });

  it('拒绝非法金额输入', () => {
    expect(parseYuanToCents('')).toBeNull();
    expect(parseYuanToCents('abc')).toBeNull();
    expect(parseYuanToCents('1.999')).toBeNull();
    expect(parseYuanToCents('-1')).toBeNull();
    expect(parseYuanToCents('1,000')).toBeNull();
    expect(parseYuanToCents('1.2.3')).toBeNull();
  });

  it('0.10 元 × 3 = 0.30 元，不出现浮点尾差', () => {
    const price = parseYuanToCents('0.10');
    expect(price).toBe(10);
    const amount = lineAmount(3, price ?? 0);
    expect(amount).toBe(30);
    expect(formatMoney(amount)).toBe('0.30');
  });

  it('元数值转分不产生浮点误差（10.1 → 1010）', () => {
    expect(yuanToCents(10.1)).toBe(1010);
    expect(yuanToCents(0.07)).toBe(7);
    expect(centsToYuan(1234)).toBe(12.34);
  });

  it('格式化金额：固定两位小数、千分位、负数', () => {
    expect(formatMoney(123456)).toBe('1,234.56');
    expect(formatMoney(-5)).toBe('-0.05');
    expect(formatMoney(123456789)).toBe('1,234,567.89');
    expect(formatYuan(123456)).toBe('¥1,234.56');
    expect(formatYuan(-123456)).toBe('-¥1,234.56');
    expect(formatYuan(0)).toBe('¥0.00');
    expect(centsToInput(30)).toBe('0.30');
    expect(centsToInput(123456)).toBe('1234.56');
    expect(centsToInput(undefined)).toBe('');
  });
});

describe('整数除法四舍五入', () => {
  it('正数与负数均按远离零方向四舍五入', () => {
    expect(divRound(5, 2)).toBe(3);
    expect(divRound(-5, 2)).toBe(-3);
    expect(divRound(1, 3)).toBe(0);
    expect(divRound(2, 3)).toBe(1);
    expect(() => divRound(1, 0)).toThrow();
  });

  it('数量 × 单价的行金额四舍五入到分', () => {
    // 0.333 个 × 0.10 元 = 0.0333 元 → 0.03 元
    expect(lineAmount(0.333, 10)).toBe(3);
    // 0.333 个 × 1.00 元 = 0.333 元 → 0.33 元
    expect(lineAmount(0.333, 100)).toBe(33);
    // 0.5 个 × 0.01 元 = 0.005 元 → 四舍五入为 0.01 元
    expect(lineAmount(0.5, 1)).toBe(1);
  });
});

describe('数量与均价格式化', () => {
  it('解析数量：最多 3 位小数、非负', () => {
    expect(parseQty('0.125')).toBe(0.125);
    expect(parseQty('15')).toBe(15);
    expect(parseQty('0')).toBe(0);
    expect(parseQty('1.2345')).toBeNull();
    expect(parseQty('-1')).toBeNull();
    expect(parseQty('abc')).toBeNull();
    expect(parseQty('')).toBeNull();
  });

  it('qtyToMilli 把 0.1 + 0.2 这类小数转为整数千分位', () => {
    expect(qtyToMilli(0.1 + 0.2)).toBe(300);
    expect(qtyToMilli(1.005)).toBe(1005);
  });

  it('数量展示去掉多余尾随 0', () => {
    expect(formatQty(3)).toBe('3');
    expect(formatQty(2.5)).toBe('2.5');
    expect(formatQty(0.125)).toBe('0.125');
    expect(formatQty(1000)).toBe('1,000');
  });

  it('均价（1e-4 元）与百分比展示', () => {
    expect(formatAvgCost(110000)).toBe('11.0000');
    expect(formatAvgCost(33)).toBe('0.0033');
    expect(formatPercent(0.452)).toBe('45.2%');
    expect(formatPercent(0)).toBe('0.0%');
  });
});
