import { useEffect, useState } from 'react';
import { Button, Descriptions, Drawer, Spin, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useNavigate } from 'react-router-dom';
import { db } from '../db/schema';
import { formatMoney } from '../domain/money';
import type { Voucher, VoucherLine } from '../domain/types';
import { VOUCHER_SOURCE_LABEL } from '../utils/labels';

interface VoucherDrawerProps {
  /** 要查看的凭证 id；null 表示关闭 */
  voucherId: string | null;
  onClose: () => void;
}

type LineRow = VoucherLine & { key: string };

function amountCell(amount: number) {
  return <span className={`num${amount < 0 ? ' neg' : ''}`}>{formatMoney(amount)}</span>;
}

/** 凭证详情抽屉：分录表 + 借贷合计 + 源单 / 原凭证跳转 */
export function VoucherDrawer({ voucherId, onClose }: VoucherDrawerProps) {
  const navigate = useNavigate();
  const [viewId, setViewId] = useState<string | null>(voucherId);
  const [voucher, setVoucher] = useState<Voucher | null>(null);
  const [original, setOriginal] = useState<Voucher | null>(null);
  const [reverse, setReverse] = useState<Voucher | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setViewId(voucherId);
  }, [voucherId]);

  useEffect(() => {
    let cancelled = false;
    if (!viewId) {
      setVoucher(null);
      return undefined;
    }
    setLoading(true);
    void (async () => {
      const current = await db.vouchers.get(viewId);
      let orig: Voucher | undefined;
      let rev: Voucher | undefined;
      if (current?.reversedVoucherId) orig = await db.vouchers.get(current.reversedVoucherId);
      if (current?.isReversed) {
        rev = await db.vouchers.filter((v) => v.reversedVoucherId === current.id).first();
      }
      if (cancelled) return;
      setVoucher(current ?? null);
      setOriginal(orig ?? null);
      setReverse(rev ?? null);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [viewId]);

  const columns: ColumnsType<LineRow> = [
    {
      title: '摘要',
      dataIndex: 'summary',
      width: 170,
      ellipsis: true,
      render: (_value, record) => record.summary || voucher?.summary || '—',
    },
    {
      title: '会计科目',
      key: 'account',
      render: (_value, record) => (
        <span>
          <span className="muted" style={{ marginRight: 6, fontVariantNumeric: 'tabular-nums' }}>
            {record.accountCode}
          </span>
          {record.accountName}
        </span>
      ),
    },
    {
      title: '借方金额',
      key: 'debit',
      width: 130,
      align: 'right',
      render: (_value, record) =>
        record.direction === 'debit' ? amountCell(record.amount) : <span className="muted">—</span>,
    },
    {
      title: '贷方金额',
      key: 'credit',
      width: 130,
      align: 'right',
      render: (_value, record) =>
        record.direction === 'credit' ? amountCell(record.amount) : <span className="muted">—</span>,
    },
  ];

  const close = () => {
    setViewId(null);
    onClose();
  };

  const goSource = () => {
    if (!voucher?.sourceType || !voucher.sourceId) return;
    if (voucher.sourceType === 'purchase') navigate(`/purchases/${voucher.sourceId}`);
    else if (voucher.sourceType === 'sale-income' || voucher.sourceType === 'sale-cost') {
      navigate(`/sales/${voucher.sourceId}`);
    } else if (voucher.sourceType === 'receipt' || voucher.sourceType === 'payment') {
      navigate('/finance?tab=payments');
    }
    close();
  };

  const statusTag = voucher ? (
    voucher.isReverse ? (
      <span className="status-tag status-void">红字冲销</span>
    ) : voucher.isReversed ? (
      <span className="status-tag status-draft">已冲销</span>
    ) : (
      <span className="status-tag status-posted">正常</span>
    )
  ) : null;

  const sourceLabel =
    voucher && (voucher.sourceType === 'purchase' || voucher.sourceType === 'sale-income' || voucher.sourceType === 'sale-cost' || voucher.sourceType === 'receipt' || voucher.sourceType === 'payment');

  return (
    <Drawer
      title={voucher ? `凭证详情 · ${voucher.voucherNo}` : '凭证详情'}
      width={720}
      open={Boolean(voucherId)}
      onClose={close}
      destroyOnClose
      extra={statusTag}
    >
      {loading ? (
        <div style={{ padding: 40, textAlign: 'center' }}>
          <Spin />
        </div>
      ) : !voucher ? (
        <div className="empty-state">
          <div className="empty-title">未找到该凭证</div>
          <div className="empty-desc">凭证可能已被清空或重置，请返回凭证列表刷新。</div>
        </div>
      ) : (
        <>
          <Descriptions column={2} size="small" bordered={false} labelStyle={{ width: 84, color: '#64748B' }}>
            <Descriptions.Item label="凭证号">{voucher.voucherNo}</Descriptions.Item>
            <Descriptions.Item label="凭证日期">{voucher.date}</Descriptions.Item>
            <Descriptions.Item label="所属期间">{voucher.period}</Descriptions.Item>
            <Descriptions.Item label="来源类型">{VOUCHER_SOURCE_LABEL[voucher.sourceType]}</Descriptions.Item>
            <Descriptions.Item label="摘要" span={2}>
              {voucher.summary}
            </Descriptions.Item>
          </Descriptions>
          <Table<LineRow>
            style={{ marginTop: 16 }}
            columns={columns}
            dataSource={voucher.lines.map((line, index) => ({ ...line, key: `${voucher.id}-${index}` }))}
            pagination={false}
            size="small"
            bordered
          />
          <div className="voucher-lines-foot" style={{ marginTop: 12, border: '1px solid #E5E7EB', borderRadius: 6 }}>
            <span>
              借方合计<strong>{formatMoney(voucher.debitTotal)}</strong>
            </span>
            <span>
              贷方合计<strong>{formatMoney(voucher.creditTotal)}</strong>
            </span>
            {voucher.debitTotal === voucher.creditTotal ? (
              <span className="status-tag status-posted">借贷平衡</span>
            ) : (
              <span className="status-tag status-void">借贷不平衡</span>
            )}
          </div>
          <div style={{ marginTop: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {sourceLabel && voucher.sourceId ? (
              <Button onClick={goSource}>查看源单</Button>
            ) : null}
            {voucher.reversedVoucherId && original ? (
              <Button onClick={() => setViewId(original.id)}>查看原凭证 {original.voucherNo}</Button>
            ) : null}
            {voucher.isReversed && reverse ? (
              <Button danger onClick={() => setViewId(reverse.id)}>
                查看红字凭证 {reverse.voucherNo}
              </Button>
            ) : null}
          </div>
        </>
      )}
    </Drawer>
  );
}
