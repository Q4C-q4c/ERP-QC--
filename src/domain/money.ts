/**
 * 金额与数量的唯一出口：分 ↔ 元转换、四舍五入、格式化。
 * 为什么这样做：浮点数直接做金额加减会出现 0.1 + 0.2 = 0.30000000000000004，
 * 因此内部一律用整数「分」存储与运算，仅在输入解析与展示层做字符串转换。
 */

/** 金额上限：9,999,999,999.99 元（约 100 亿），保证乘以 100 后仍在安全整数范围内 */
const MAX_CENTS = 9_999_999_999_99;

/** 整数除法的四舍五入（远离零方向），避免依赖浮点 toFixed 的舍入差异 */
export function divRound(numerator: number, denominator: number): number {
  if (denominator === 0) throw new Error('除数不能为 0');
  const negative = numerator < 0 !== denominator < 0;
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  const result = Math.floor((n * 2 + d) / (2 * d));
  return negative ? -result : result;
}

/**
 * 把用户输入的「元」字符串解析为整数「分」。
 * 只接受非负、最多两位小数的写法；解析失败返回 null（由调用方给出中文提示）。
 */
export function parseYuanToCents(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) return null;
  const [intPart, decPart = ''] = s.split('.');
  const cents = Number(intPart) * 100 + Number((decPart + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return null;
  return cents;
}

/** 分 → 元（数值）。仅用于展示与图表，不参与金额运算 */
export function centsToYuan(cents: number): number {
  return Math.round(cents) / 100;
}

/** 元（数值）→ 分。先转成两位小数字符串再解析，避免 10.1 * 100 = 1009.9999… */
export function yuanToCents(yuan: number): number {
  const safe = Number.isFinite(yuan) ? yuan : 0;
  const rounded = Math.round((safe + Number.EPSILON) * 100) / 100;
  return parseYuanToCents(rounded.toFixed(2)) ?? 0;
}

/** 千分位整数格式化（不依赖 Intl，保证离线环境一致） */
function groupThousands(intStr: string): string {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 分 → "1,234.56"（固定两位小数，不含货币符号） */
export function formatMoney(cents: number): string {
  const rounded = Math.round(cents);
  const negative = rounded < 0;
  const abs = Math.abs(rounded);
  const intPart = Math.floor(abs / 100);
  const decPart = abs % 100;
  const text = `${groupThousands(String(intPart))}.${String(decPart).padStart(2, '0')}`;
  return negative ? `-${text}` : text;
}

/** 分 → "¥1,234.56"；负数显示为 "-¥1,234.56" */
export function formatYuan(cents: number): string {
  const rounded = Math.round(cents);
  return rounded < 0 ? `-¥${formatMoney(Math.abs(rounded))}` : `¥${formatMoney(rounded)}`;
}

/** 分 → "1,234.56"（用于输入框回填，无千分位、无符号） */
export function centsToInput(cents: number | undefined | null): string {
  if (cents === undefined || cents === null) return '';
  const rounded = Math.round(cents);
  const negative = rounded < 0;
  const abs = Math.abs(rounded);
  return `${negative ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * 把用户输入的「数量」解析为数值（最多 3 位小数，非负）。
 * 解析失败返回 null；是否允许 0 由调用方按业务判断（出库、入库数量必须 > 0）。
 */
export function parseQty(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(s)) return null;
  const value = Number(s);
  if (!Number.isFinite(value)) return null;
  return value;
}

/** 数量 → 千分之一单位的整数（避免 0.1 + 0.2 这类浮点误差） */
export function qtyToMilli(qty: number): number {
  return Math.round(qty * 1000);
}

/** 千分之一单位整数 → 数量 */
export function milliToQty(milli: number): number {
  return milli / 1000;
}

/** 数量展示：去掉多余的尾随 0，最多 3 位小数（如 3、2.5、0.125） */
export function formatQty(qty: number): string {
  const milli = qtyToMilli(qty);
  const negative = milli < 0;
  const abs = Math.abs(milli);
  const intPart = Math.floor(abs / 1000);
  const frac = String(abs % 1000).padStart(3, '0').replace(/0+$/, '');
  const text = frac ? `${groupThousands(String(intPart))}.${frac}` : groupThousands(String(intPart));
  return negative ? `-${text}` : text;
}

/** 数量输入框回填 */
export function qtyToInput(qty: number | undefined | null): string {
  if (qty === undefined || qty === null) return '';
  return formatQty(qty).replace(/,/g, '');
}

/**
 * 行金额 = 数量 × 单价。
 * 数量按千分之一单位、单价按分做整数乘法，再四舍五入到分。
 */
export function lineAmount(qty: number, priceCents: number): number {
  return divRound(qtyToMilli(qty) * priceCents, 1000);
}

/** 均价（1e-4 元）展示为元的文本，如 110000 → "11.0000" */
export function formatAvgCost(avgCost: number): string {
  const negative = avgCost < 0;
  const abs = Math.abs(Math.round(avgCost));
  const intPart = Math.floor(abs / 10000);
  const frac = String(abs % 10000).padStart(4, '0');
  return `${negative ? '-' : ''}${groupThousands(String(intPart))}.${frac}`;
}

/** 空白金额输入：未填写时视为 0，直接返回 0 分 */
export function parseYuanOrZero(input: string): number | null {
  if (input.trim() === '') return 0;
  return parseYuanToCents(input);
}

/** 比率（0–1）→ 百分比文本，如 0.452 → "45.2%"；仅用于展示 */
export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '0.0%';
  return `${(Math.round(ratio * 1000) / 10).toFixed(1)}%`;
}
