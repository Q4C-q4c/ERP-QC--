/**
 * 领域实体类型定义。
 * 约定：
 *  - 所有金额字段单位为「分」（整数）；
 *  - 均价 avgCost 单位为「万分之一元」（1e-4 元）的整数；
 *  - 数量最多 3 位小数；
 *  - 日期为 YYYY-MM-DD，时间为 ISO 字符串。
 */

export type AccountCategory = '资产' | '负债' | '权益' | '收入' | '费用';
export type Direction = 'debit' | 'credit';
export type PartnerType = 'customer' | 'supplier' | 'both';
export type BillStatus = 'draft' | 'posted' | 'void';
export type BizType =
  | 'purchase'
  | 'sale'
  | 'opening'
  | 'adjust'
  | 'void-purchase'
  | 'void-sale';
export type PaymentType = 'receive' | 'pay';
export type FundAccount = 'cash' | 'bank';
export type VoucherSourceType =
  | 'purchase'
  | 'sale-income'
  | 'sale-cost'
  | 'receipt'
  | 'payment'
  | 'manual'
  | 'reverse';

export interface Company {
  id: string;
  name: string;
  taxNo?: string;
  taxEnabled: boolean;
  taxRate: number;
  startDate: string;
  initialized: boolean;
}

export interface Account {
  code: string;
  name: string;
  category: AccountCategory;
  direction: Direction;
  parentCode?: string;
  isLeaf: boolean;
  isSystem: boolean;
}

export interface Product {
  id: string;
  code: string;
  name: string;
  spec?: string;
  unit: string;
  category?: string;
  purchasePrice?: number;
  salePrice?: number;
  safetyStock?: number;
  isActive: boolean;
  remark?: string;
  createdAt: string;
}

export interface Partner {
  id: string;
  code: string;
  name: string;
  type: PartnerType;
  contact?: string;
  phone?: string;
  address?: string;
  openingReceivable?: number;
  openingPayable?: number;
  isActive: boolean;
  remark?: string;
  createdAt: string;
}

export interface Warehouse {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface PurchaseBillItem {
  productId: string;
  qty: number;
  /** 采购单价，单位：分/单位 */
  price: number;
  /** 行金额，单位：分 */
  amount: number;
}

export interface PurchaseBill {
  id: string;
  billNo: string;
  date: string;
  supplierId: string;
  warehouseId: string;
  items: PurchaseBillItem[];
  totalQty: number;
  totalAmount: number;
  status: BillStatus;
  voucherIds: string[];
  remark?: string;
  operator: string;
  createdAt: string;
  postedAt?: string;
  voidedAt?: string;
  voidReason?: string;
}

export interface SalesBillItem {
  productId: string;
  qty: number;
  /** 销售单价，单位：分/单位 */
  price: number;
  /** 行金额（售价 × 数量），单位：分 */
  amount: number;
  /** 出库成本单价（1e-4 元），过账时按移动加权平均写入 */
  avgCost?: number;
  /** 行成本金额，单位：分 */
  costAmount?: number;
}

export interface SalesBill {
  id: string;
  billNo: string;
  date: string;
  customerId: string;
  warehouseId: string;
  items: SalesBillItem[];
  totalQty: number;
  totalAmount: number;
  totalCost?: number;
  status: BillStatus;
  voucherIds: string[];
  remark?: string;
  operator: string;
  createdAt: string;
  postedAt?: string;
  voidedAt?: string;
  voidReason?: string;
}

export interface Stock {
  /** 主键：`${productId}|${warehouseId}` */
  id: string;
  productId: string;
  warehouseId: string;
  qty: number;
  avgCost: number;
  amount: number;
  updatedAt: string;
}

export interface StockLedger {
  id: string;
  date: string;
  productId: string;
  warehouseId: string;
  bizType: BizType;
  bizNo: string;
  inQty: number;
  outQty: number;
  unitCost: number;
  amount: number;
  balanceQty: number;
  balanceAmount: number;
  createdAt: string;
}

export interface PaymentAllocation {
  billId: string;
  billNo: string;
  amount: number;
}

export interface PaymentBill {
  id: string;
  billNo: string;
  date: string;
  type: PaymentType;
  partnerId: string;
  amount: number;
  account: FundAccount;
  allocations: PaymentAllocation[];
  status: 'posted' | 'void';
  voucherId: string;
  remark?: string;
  createdAt: string;
  voidedAt?: string;
  voidReason?: string;
  operator: string;
}

export interface VoucherLine {
  accountCode: string;
  accountName: string;
  direction: Direction;
  /** 单位：分；红字冲销时为负数 */
  amount: number;
  summary?: string;
}

export interface Voucher {
  id: string;
  voucherNo: string;
  date: string;
  period: string;
  summary: string;
  lines: VoucherLine[];
  debitTotal: number;
  creditTotal: number;
  status: 'posted';
  sourceType: VoucherSourceType;
  sourceId?: string;
  isReverse: boolean;
  /** 若本凭证是红字冲销凭证，指向被冲销的原凭证 */
  reversedVoucherId?: string;
  /** 原凭证是否已被红字冲销 */
  isReversed?: boolean;
  createdAt: string;
}

export interface Sequence {
  /** 主键：`${prefix}|${period}`，period 为 YYYYMM */
  id: string;
  prefix: string;
  period: string;
  current: number;
}
