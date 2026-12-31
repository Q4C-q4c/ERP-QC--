/**
 * 手工凭证服务：借贷必须平衡，否则返回 E-UNBALANCED 并给出差额。
 * 科目必须来自预置科目表，金额为整数分且大于 0。
 */
import { db } from '../db/schema';
import { validateVoucherLines } from '../domain/voucher';
import type { Direction, VoucherLine } from '../domain/types';
import { isValidDateStr } from '../utils/date';
import { LIMITS } from '../utils/validation';
import { BizError, logAction, toFail, type Result } from './result';
import { writeVoucher } from './voucher-writer';

export interface ManualLineInput {
  accountCode: string;
  direction: Direction;
  /** 单位：分，必须为 > 0 的整数 */
  amount: number;
}

export interface ManualVoucherInput {
  date: string;
  summary: string;
  lines: ManualLineInput[];
}

export async function saveManual(
  input: ManualVoucherInput
): Promise<Result<{ id: string; voucherNo: string }>> {
  try {
    const data = await db.transaction(
      'rw',
      [db.vouchers, db.accounts, db.sequences],
      async () => {
        if (!isValidDateStr(input.date)) throw new BizError('E-VALIDATION', '请选择有效的凭证日期');
        const summary = input.summary.trim();
        if (!summary) throw new BizError('E-VALIDATION', '请填写摘要');
        if (summary.length > LIMITS.voucherSummary) {
          throw new BizError('E-VALIDATION', `摘要不超过 ${LIMITS.voucherSummary} 字`);
        }
        const lines = input.lines ?? [];
        if (lines.length < 2) throw new BizError('E-VALIDATION', '至少需要两行分录（一借一贷）');

        const accounts = await db.accounts.toArray();
        const accountMap = new Map(accounts.map((a) => [a.code, a]));
        const voucherLines: VoucherLine[] = [];
        for (let i = 0; i < lines.length; i += 1) {
          const l = lines[i];
          const row = i + 1;
          if (!l.accountCode) throw new BizError('E-VALIDATION', `第 ${row} 行未选择科目`);
          const account = accountMap.get(l.accountCode);
          if (!account) throw new BizError('E-VALIDATION', `第 ${row} 行科目不存在`);
          if (l.direction !== 'debit' && l.direction !== 'credit') {
            throw new BizError('E-VALIDATION', `第 ${row} 行请填写借方或贷方金额`);
          }
          if (!Number.isInteger(l.amount) || l.amount <= 0) {
            throw new BizError('E-VALIDATION', `第 ${row} 行金额必须大于 0，且最多 2 位小数`);
          }
          voucherLines.push({
            accountCode: account.code,
            accountName: account.name,
            direction: l.direction,
            amount: l.amount,
          });
        }

        const check = validateVoucherLines(voucherLines);
        if (!check.ok) {
          const code = check.message.includes('借贷不平衡') ? 'E-UNBALANCED' : 'E-VALIDATION';
          throw new BizError(code, check.message);
        }

        const voucher = await writeVoucher({
          date: input.date,
          summary,
          lines: voucherLines,
          sourceType: 'manual',
        });
        return { id: voucher.id, voucherNo: voucher.voucherNo };
      }
    );
    logAction('手工凭证保存', `${data.voucherNo}（${input.summary}）`);
    return { ok: true, ...data };
  } catch (error) {
    return toFail(error, '保存手工凭证失败');
  }
}

export const voucherService = { saveManual };
