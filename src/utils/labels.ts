/**
 * 枚举值 → 中文标签的唯一出口（页面、导出、日志共用，避免各写各的）。
 */
import type {
  AccountCategory,
  BizType,
  BillStatus,
  Direction,
  FundAccount,
  PartnerType,
  PaymentType,
  VoucherSourceType,
} from '../domain/types';

export const PARTNER_TYPE_LABEL: Record<PartnerType, string> = {
  customer: '客户',
  supplier: '供应商',
  both: '客户兼供应商',
};

export const BILL_STATUS_LABEL: Record<BillStatus, string> = {
  draft: '草稿',
  posted: '已过账',
  void: '已作废',
};

export const VOUCHER_SOURCE_LABEL: Record<VoucherSourceType, string> = {
  purchase: '采购入库',
  'sale-income': '销售收入',
  'sale-cost': '销售成本',
  receipt: '收款',
  payment: '付款',
  manual: '手工凭证',
  reverse: '红字冲销',
};

export const BIZ_TYPE_LABEL: Record<BizType, string> = {
  purchase: '采购入库',
  sale: '销售出库',
  opening: '期初建账',
  adjust: '库存调整',
  'void-purchase': '采购作废冲回',
  'void-sale': '销售作废冲回',
};

export const FUND_ACCOUNT_LABEL: Record<FundAccount, string> = {
  cash: '库存现金',
  bank: '银行存款',
};

export const PAYMENT_TYPE_LABEL: Record<PaymentType, string> = {
  receive: '收款',
  pay: '付款',
};

export const ACCOUNT_CATEGORY_LABEL: Record<AccountCategory, string> = {
  资产: '资产',
  负债: '负债',
  权益: '权益',
  收入: '收入',
  费用: '费用',
};

export const DIRECTION_LABEL: Record<Direction, string> = {
  debit: '借',
  credit: '贷',
};
