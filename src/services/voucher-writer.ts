/**
 * 凭证写入器：所有自动凭证与红字冲销凭证都经此处落库（必须在事务内调用）。
 * 单号序列为「记-YYYYMM-NNNN」，期间取凭证日期所在月份（跨月开单时期间归属正确）。
 */
import { db } from '../db/schema';
import { reverseLines, summarizeLines, validateVoucherLines } from '../domain/voucher';
import type { Voucher, VoucherLine, VoucherSourceType } from '../domain/types';
import { nowIso } from '../utils/date';
import { newId } from '../utils/id';
import { BizError } from './result';
import { nextNo } from './sequence';

export interface NewVoucherInput {
  date: string;
  summary: string;
  lines: VoucherLine[];
  sourceType: VoucherSourceType;
  sourceId?: string;
  isReverse?: boolean;
  reversedVoucherId?: string;
}

export async function writeVoucher(input: NewVoucherInput): Promise<Voucher> {
  const check = validateVoucherLines(input.lines);
  if (!check.ok) throw new BizError('E-UNBALANCED', check.message);
  const totals = summarizeLines(input.lines);
  if (totals.debitTotal !== totals.creditTotal) {
    throw new BizError('E-UNBALANCED', '借贷不平衡，凭证未保存');
  }
  const voucherNo = await nextNo('记', input.date);
  const voucher: Voucher = {
    id: newId(),
    voucherNo,
    date: input.date,
    period: input.date.slice(0, 7),
    summary: input.summary,
    lines: input.lines,
    debitTotal: totals.debitTotal,
    creditTotal: totals.creditTotal,
    status: 'posted',
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    isReverse: input.isReverse ?? false,
    reversedVoucherId: input.reversedVoucherId,
    createdAt: nowIso(),
  };
  await db.vouchers.add(voucher);
  return voucher;
}

/**
 * 为已过账单据生成红字冲销凭证：逐张原凭证生成一张等额负数凭证，并把原凭证标记为已冲销。
 * 同一张原凭证只允许冲销一次（isReversed 兜底，防止重复作废导致重复冲回）。
 */
export async function reverseVouchers(
  billId: string,
  voucherIds: string[],
  date: string,
  reasonText: string
): Promise<Voucher[]> {
  const created: Voucher[] = [];
  for (const voucherId of voucherIds) {
    const original = await db.vouchers.get(voucherId);
    if (!original) throw new BizError('E-DB', '原凭证不存在，无法生成红字冲销凭证');
    // 已经被冲销过的凭证跳过（重复作废由单据状态先行拦截，这里是第二道防线）
    if (original.isReversed) continue;
    const reverse = await writeVoucher({
      date,
      summary: `红字冲销 ${original.voucherNo}（${reasonText}）`,
      lines: reverseLines(original.lines),
      sourceType: 'reverse',
      sourceId: billId,
      isReverse: true,
      reversedVoucherId: original.id,
    });
    await db.vouchers.update(original.id, { isReversed: true });
    created.push(reverse);
  }
  return created;
}
