import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Button, DatePicker, Input, Select, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ArrowLeftOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { db } from '../../db/schema';
import { formatMoney, parseYuanToCents } from '../../domain/money';
import type { Account, Direction } from '../../domain/types';
import { voucherService } from '../../services/voucher-service';
import { EmptyState } from '../../components/empty-state';
import { FormField } from '../../components/form-field';
import { MoneyInput } from '../../components/num-input';
import { PageHeader } from '../../components/page-header';
import { todayStr } from '../../utils/date';
import { newId } from '../../utils/id';
import { checkRequiredText, LIMITS } from '../../utils/validation';

interface ManualRow {
  key: string;
  accountCode?: string;
  debitRaw: string;
  creditRaw: string;
}

interface ManualRowView extends ManualRow {
  index: number;
  inUse: boolean;
  debit: number;
  credit: number;
  debitError: string | null;
  creditError: string | null;
  accountError: string | null;
  rowError: string | null;
}

function emptyRow(): ManualRow {
  return { key: newId(), accountCode: undefined, debitRaw: '', creditRaw: '' };
}

/** 解析单侧金额：留空视为 0，填写则必须是非负、最多 2 位小数 */
function parseSide(raw: string): { value: number; error: string | null } {
  if (raw.trim() === '') return { value: 0, error: null };
  if (raw.trim().startsWith('-')) return { value: 0, error: '金额不能为负数' };
  const cents = parseYuanToCents(raw);
  if (cents === null) return { value: 0, error: '金额须为数字，最多 2 位小数' };
  return { value: cents, error: null };
}

export default function ManualVoucherPage() {
  const navigate = useNavigate();
  const { message } = App.useApp();

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [date, setDate] = useState(todayStr());
  const [summary, setSummary] = useState('');
  const [rows, setRows] = useState<ManualRow[]>([emptyRow(), emptyRow()]);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    void (async () => {
      const list = await db.accounts.toArray();
      list.sort((a, b) => (a.code < b.code ? -1 : 1));
      setAccounts(list);
    })();
  }, []);

  const accountOptions = useMemo(
    () => accounts.map((a) => ({ value: a.code, label: `${a.code} ${a.name}` })),
    [accounts]
  );

  const rowViews = useMemo<ManualRowView[]>(
    () =>
      rows.map((row, index) => {
        const inUse = Boolean(row.accountCode) || row.debitRaw.trim() !== '' || row.creditRaw.trim() !== '';
        const debit = parseSide(row.debitRaw);
        const credit = parseSide(row.creditRaw);
        const debitError = debit.error;
        const creditError = credit.error;
        let rowError: string | null = null;
        const accountError = !row.accountCode && (submitted || inUse) ? '请选择科目' : null;
        if (!debitError && !creditError) {
          if (debit.value > 0 && credit.value > 0) {
            rowError = '同一行只能填写借方或贷方金额';
          } else if (inUse && debit.value === 0 && credit.value === 0 && (submitted || Boolean(row.accountCode))) {
            rowError = '请填写借方或贷方金额';
          } else if (submitted && !inUse) {
            rowError = '空分录行：请填写或删除该行';
          }
        }
        return {
          ...row,
          index,
          inUse,
          debit: debit.value,
          credit: credit.value,
          debitError,
          creditError,
          accountError,
          rowError,
        };
      }),
    [rows, submitted]
  );

  const totals = useMemo(() => {
    let debitTotal = 0;
    let creditTotal = 0;
    for (const r of rowViews) {
      if (r.rowError || r.debitError || r.creditError) continue;
      debitTotal += r.debit;
      creditTotal += r.credit;
    }
    return { debitTotal, creditTotal, diff: debitTotal - creditTotal };
  }, [rowViews]);

  const summaryError = useMemo(() => {
    if (!submitted) return summary.trim() && summary.trim().length > LIMITS.voucherSummary ? `摘要不超过 ${LIMITS.voucherSummary} 字` : null;
    return checkRequiredText(summary, '摘要', LIMITS.voucherSummary);
  }, [summary, submitted]);

  const updateRow = (key: string, patch: Partial<ManualRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const addRow = () => setRows((prev) => [...prev, emptyRow()]);
  const removeRow = (key: string) => setRows((prev) => prev.filter((r) => r.key !== key));

  const handleSave = async () => {
    if (busyRef.current) return;
    setSubmitted(true);
    const summaryMsg = checkRequiredText(summary, '摘要', LIMITS.voucherSummary);
    if (summaryMsg) {
      message.error(summaryMsg);
      return;
    }
    const active = rowViews.filter((r) => r.inUse);
    // 先检查金额格式与「同一行既借又贷」等格式错误
    for (const r of rowViews) {
      if (r.debitError || r.creditError) {
        message.error(`第 ${r.index + 1} 行：${r.debitError ?? r.creditError}`);
        return;
      }
      if (r.rowError === '同一行只能填写借方或贷方金额') {
        message.error(`第 ${r.index + 1} 行：${r.rowError}`);
        return;
      }
      if (r.inUse && !r.accountCode) {
        message.error(`第 ${r.index + 1} 行：请选择科目`);
        return;
      }
    }
    // 借贷不平衡优先给出差额提示（即使还有未填金额的行，也先说明差额）
    if (totals.diff !== 0) {
      message.error(`借贷不平衡，差额 ${formatMoney(Math.abs(totals.diff))} 元`);
      return;
    }
    if (totals.debitTotal === 0 || active.length < 2) {
      message.error('至少需要两行分录（一借一贷），请补全分录');
      return;
    }
    for (const r of rowViews) {
      if (r.rowError) {
        message.error(`第 ${r.index + 1} 行：${r.rowError}`);
        return;
      }
      if (!r.inUse) {
        message.error(`第 ${r.index + 1} 行为空分录行，请填写或删除`);
        return;
      }
    }
    const lines = rowViews.map((r) => {
      const direction: Direction = r.debit > 0 ? 'debit' : 'credit';
      return {
        accountCode: r.accountCode ?? '',
        direction,
        amount: direction === 'debit' ? r.debit : r.credit,
      };
    });

    busyRef.current = true;
    setSaving(true);
    try {
      const result = await voucherService.saveManual({ date, summary, lines });
      if (!result.ok) {
        message.error(result.message, 5);
        return;
      }
      message.success(`凭证已保存：${result.voucherNo}`);
      navigate('/vouchers');
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const handleBack = () => {
    if (rows.some((r) => r.accountCode || r.debitRaw || r.creditRaw) || summary.trim()) {
      if (!window.confirm('当前手工凭证尚未保存，确定离开吗？')) return;
    }
    navigate('/vouchers');
  };

  const columns: ColumnsType<ManualRowView> = [
    {
      title: '会计科目',
      key: 'account',
      width: 280,
      render: (_value, record) => (
        <>
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="搜索科目编码 / 名称"
            value={record.accountCode}
            options={accountOptions}
            onChange={(value: string) => updateRow(record.key, { accountCode: value })}
            status={record.accountError ? 'error' : undefined}
            style={{ width: '100%' }}
            aria-label={`第 ${record.index + 1} 行科目`}
          />
          {record.accountError ? <div className="field-error">{record.accountError}</div> : null}
        </>
      ),
    },
    {
      title: '借方金额（元）',
      key: 'debit',
      render: (_value, record) => (
        <>
          <MoneyInput
            value={record.debitRaw}
            onChange={(value) => updateRow(record.key, { debitRaw: value })}
            error={record.debitError}
            size="small"
            placeholder="0.00"
            ariaLabel={`第 ${record.index + 1} 行借方金额`}
          />
          {record.debitError ? <div className="field-error">{record.debitError}</div> : null}
        </>
      ),
    },
    {
      title: '贷方金额（元）',
      key: 'credit',
      render: (_value, record) => (
        <>
          <MoneyInput
            value={record.creditRaw}
            onChange={(value) => updateRow(record.key, { creditRaw: value })}
            error={record.creditError}
            size="small"
            placeholder="0.00"
            ariaLabel={`第 ${record.index + 1} 行贷方金额`}
          />
          {record.creditError ? <div className="field-error">{record.creditError}</div> : null}
        </>
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 64,
      align: 'center',
      render: (_value, record) => (
        <Button
          type="text"
          danger
          size="small"
          icon={<DeleteOutlined />}
          onClick={() => removeRow(record.key)}
          aria-label={`删除第 ${record.index + 1} 行分录`}
        />
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="手工录入凭证"
        description="适用于计提费用、银行手续费等没有业务单据的记账；借贷合计必须相等才能保存"
        extra={
          <Button icon={<ArrowLeftOutlined />} onClick={handleBack}>
            返回凭证列表
          </Button>
        }
      />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-pad">
          <div className="bill-head-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
            <FormField label="凭证日期" required>
              <DatePicker
                value={date ? dayjs(date) : null}
                format="YYYY-MM-DD"
                allowClear={false}
                style={{ width: '100%' }}
                onChange={(value) => {
                  if (value) setDate(value.format('YYYY-MM-DD'));
                }}
              />
            </FormField>
            <FormField label="摘要" required error={summaryError} hint={`${summary.length}/${LIMITS.voucherSummary}`} className="span-2">
              <Input
                value={summary}
                placeholder="如：支付本月办公室水电费"
                status={summaryError ? 'error' : undefined}
                onChange={(e) => setSummary(e.target.value)}
              />
            </FormField>
          </div>
        </div>
      </div>

      <div className="card table-card">
        <div className="card-head">
          <div>
            <h3 className="card-title">分录明细</h3>
            <div className="card-sub">每行选择科目后，只在借方或贷方其中一栏填写金额</div>
          </div>
          <Button icon={<PlusOutlined />} onClick={addRow}>
            添加分录行
          </Button>
        </div>
        <Table<ManualRowView>
          className="items-table"
          rowKey="key"
          columns={columns}
          dataSource={rowViews}
          pagination={false}
          size="small"
          bordered
          locale={{
            emptyText: (
              <EmptyState
                title="还没有分录行"
                description="点击「添加分录行」添加至少一借一贷两行分录。"
              />
            ),
          }}
        />
        <div className="voucher-lines-foot">
          <span>
            借方合计<strong>{formatMoney(totals.debitTotal)}</strong>
          </span>
          <span>
            贷方合计<strong>{formatMoney(totals.creditTotal)}</strong>
          </span>
          {totals.debitTotal === 0 && totals.creditTotal === 0 ? (
            <span className="muted">请输入借贷金额</span>
          ) : totals.diff === 0 ? (
            <span className="status-tag status-posted">借贷平衡</span>
          ) : (
            <span className="neg">
              借贷不平衡，差额 <strong style={{ color: 'inherit' }}>{formatMoney(Math.abs(totals.diff))}</strong> 元
            </span>
          )}
        </div>
        <div className="bill-footer">
          <span className="cell-hint" style={{ marginTop: 0 }}>
            保存后自动生成凭证号（记-YYYYMM-NNNN），并计入科目余额表与利润表。
          </span>
          <div className="page-actions">
            <Button onClick={handleBack} disabled={saving}>
              取消
            </Button>
            <Button type="primary" onClick={handleSave} loading={saving}>
              {saving ? '保存中…' : '保存凭证'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
