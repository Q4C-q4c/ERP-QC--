/**
 * 表单与业务校验的公共规则（唯一出口）。
 * 页面在输入时即时校验，服务层落库前再校验一次，双重兜底。
 */
import { parseQty, parseYuanToCents, qtyToMilli } from '../domain/money';

/** 文本长度上限（超长阻止保存并提示） */
export const LIMITS = {
  productCode: 32,
  productName: 60,
  productSpec: 40,
  unit: 10,
  category: 20,
  partnerCode: 32,
  partnerName: 40,
  contact: 20,
  phone: 30,
  address: 100,
  remark: 200,
  billRemark: 200,
  voucherSummary: 60,
  operator: 20,
  accountName: 40,
  billNo: 32,
} as const;

/** 必填文本校验：返回中文错误信息，通过返回 null */
export function checkRequiredText(value: string, label: string, max: number): string | null {
  const s = value.trim();
  if (!s) return `请输入${label}`;
  if (s.length > max) return `${label}不超过 ${max} 字`;
  return null;
}

/** 选填文本校验：仅检查长度 */
export function checkOptionalText(value: string, label: string, max: number): string | null {
  if (value.trim().length > max) return `${label}不超过 ${max} 字`;
  return null;
}

export interface FieldParse {
  /** 解析成功时的数值；失败为 null */
  value: number | null;
  /** 中文错误提示；通过为 null */
  error: string | null;
}

/** 数量输入校验：必填、> 0、最多 3 位小数 */
export function checkQtyInput(raw: string): FieldParse {
  const s = raw.trim();
  if (!s) return { value: null, error: '请输入数量' };
  const qty = parseQty(s);
  if (qty === null) return { value: null, error: '数量须为数字，最多 3 位小数' };
  if (qty <= 0) return { value: null, error: '数量必须大于 0' };
  return { value: qty, error: null };
}

/** 选填的非负数量（如安全库存），空值视为 0 */
export function checkOptionalQtyInput(raw: string): FieldParse {
  const s = raw.trim();
  if (!s) return { value: 0, error: null };
  const qty = parseQty(s);
  if (qty === null) return { value: null, error: '须为数字，最多 3 位小数' };
  return { value: qty, error: null };
}

/** 单价输入校验：必填、≥ 0、最多 2 位小数 */
export function checkPriceInput(raw: string): FieldParse {
  const s = raw.trim();
  if (!s) return { value: null, error: '请输入单价' };
  if (s.startsWith('-')) return { value: null, error: '单价不能为负数' };
  const cents = parseYuanToCents(s);
  if (cents === null) return { value: null, error: '单价须为非负数字，最多 2 位小数' };
  return { value: cents, error: null };
}

/** 选填的非负金额（如期初应收、参考进价），空值视为 0 */
export function checkOptionalPriceInput(raw: string): FieldParse {
  const s = raw.trim();
  if (!s) return { value: 0, error: null };
  if (s.startsWith('-')) return { value: null, error: '金额不能为负数' };
  const cents = parseYuanToCents(s);
  if (cents === null) return { value: null, error: '金额须为非负数字，最多 2 位小数' };
  return { value: cents, error: null };
}

/** 服务层数值守卫：数量 > 0 且最多 3 位小数 */
export function isValidQty(n: number): boolean {
  if (!Number.isFinite(n) || n <= 0) return false;
  const milli = qtyToMilli(n);
  return Math.abs(milli - n * 1000) < 1e-6;
}

/** 服务层数值守卫：单价 / 金额为 ≥ 0 的整数分 */
export function isValidPriceCents(n: number): boolean {
  return Number.isInteger(n) && n >= 0;
}

/** 非负整数分（如期初余额） */
export function isValidAmountCents(n: number): boolean {
  return Number.isInteger(n) && n >= 0;
}
