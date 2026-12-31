import type { ReactNode } from 'react';
import type { BillStatus } from '../domain/types';
import { BILL_STATUS_LABEL } from '../utils/labels';

/** 单据状态标签：颜色 + 文字双通道，不只依赖颜色区分 */
export function BillStatusTag({ status }: { status: BillStatus }) {
  const tone = status === 'posted' ? 'status-posted' : status === 'void' ? 'status-void' : 'status-draft';
  return <span className={`status-tag ${tone}`}>{BILL_STATUS_LABEL[status]}</span>;
}

type Tone = 'info' | 'warn' | 'draft' | 'posted' | 'void';

/** 通用文字标签（带圆点） */
export function TextTag({ tone = 'info', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`status-tag status-${tone}`}>{children}</span>;
}
