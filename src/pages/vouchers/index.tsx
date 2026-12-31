import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Input, Select, Table, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { db } from '../../db/schema';
import { formatMoney } from '../../domain/money';
import type { Voucher, VoucherSourceType } from '../../domain/types';
import { EmptyState } from '../../components/empty-state';
import { PageHeader } from '../../components/page-header';
import { VoucherDrawer } from '../../components/voucher-drawer';
import { VOUCHER_SOURCE_LABEL } from '../../utils/labels';

export default function VouchersPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') ?? '';
  const sourceFilter = searchParams.get('sourceType') ?? '';
  const pageParam = Number(searchParams.get('page') ?? '1');
  const page = Number.isFinite(pageParam) && pageParam >= 1 ? Math.floor(pageParam) : 1;
  const sizeParam = Number(searchParams.get('size') ?? '20');
  const size = [20, 50, 100].includes(sizeParam) ? sizeParam : 20;

  const [loading, setLoading] = useState(true);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [keyword, setKeyword] = useState(q);
  const [viewId, setViewId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const rows = await db.vouchers.toArray();
    rows.sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return a.voucherNo < b.voucherNo ? 1 : -1;
    });
    setVouchers(rows);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setKeyword(q);
  }, [q]);

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace: true });
  };

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return vouchers.filter((v) => {
      if (sourceFilter && v.sourceType !== sourceFilter) return false;
      if (!kw) return true;
      return v.voucherNo.toLowerCase().includes(kw) || v.summary.toLowerCase().includes(kw);
    });
  }, [vouchers, q, sourceFilter]);

  const totals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    let unbalanced = 0;
    for (const v of filtered) {
      debit += v.debitTotal;
      credit += v.creditTotal;
      if (v.debitTotal !== v.creditTotal) unbalanced += 1;
    }
    return { debit, credit, unbalanced };
  }, [filtered]);

  const columns: ColumnsType<Voucher> = [
    {
      title: '凭证号',
      dataIndex: 'voucherNo',
      width: 160,
      render: (value: string, record) => (
        <Button
          type="link"
          size="small"
          style={{ padding: 0, fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}
          onClick={() => setViewId(record.id)}
        >
          {value}
        </Button>
      ),
    },
    {
      title: '日期',
      dataIndex: 'date',
      width: 116,
      render: (value: string) => <span className="nowrap">{value}</span>,
    },
    {
      title: '摘要',
      dataIndex: 'summary',
      ellipsis: true,
      render: (value: string) => <Tooltip title={value}>{value}</Tooltip>,
    },
    {
      title: '来源',
      dataIndex: 'sourceType',
      width: 100,
      render: (value: VoucherSourceType) => VOUCHER_SOURCE_LABEL[value],
    },
    {
      title: '金额（元）',
      dataIndex: 'debitTotal',
      width: 130,
      align: 'right',
      render: (value: number, record) => (
        <span className={`num${value !== record.creditTotal ? ' neg' : ''}`}>{formatMoney(value)}</span>
      ),
    },
    {
      title: '状态',
      key: 'status',
      width: 100,
      render: (_value, record) =>
        record.isReverse ? (
          <span className="status-tag status-void">红字冲销</span>
        ) : record.isReversed ? (
          <span className="status-tag status-draft">已冲销</span>
        ) : (
          <span className="status-tag status-posted">正常</span>
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: 72,
      render: (_value, record) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setViewId(record.id)}>
          查看
        </Button>
      ),
    },
  ];

  const sourceOptions = [
    { value: '', label: '全部来源' },
    ...(Object.keys(VOUCHER_SOURCE_LABEL) as VoucherSourceType[]).map((key) => ({
      value: key,
      label: VOUCHER_SOURCE_LABEL[key],
    })),
  ];

  return (
    <div>
      <PageHeader
        title="凭证"
        description="所有业务单据过账时自动生成记账凭证，支持手工录入；借贷必须平衡，可追溯到源单"
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/vouchers/new')}>
            手工录入凭证
          </Button>
        }
      />

      <div className="card toolbar">
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
          placeholder="搜索凭证号 / 摘要"
          value={keyword}
          style={{ width: 280 }}
          onChange={(e) => {
            setKeyword(e.target.value);
            if (e.target.value === '') updateParams({ q: null, page: null });
          }}
          onPressEnter={() => updateParams({ q: keyword.trim() || null, page: null })}
        />
        <Button onClick={() => updateParams({ q: keyword.trim() || null, page: null })}>搜索</Button>
        <Select
          value={sourceFilter}
          style={{ width: 150 }}
          onChange={(value: string) => updateParams({ sourceType: value || null, page: null })}
          options={sourceOptions}
        />
      </div>

      <div className="card summary-bar">
        <span className="summary-item">
          共<strong>{filtered.length}</strong>张凭证
        </span>
        <span className="summary-item">
          借方合计<strong>¥{formatMoney(totals.debit)}</strong>
        </span>
        <span className={`summary-item${totals.unbalanced > 0 ? ' danger' : ''}`}>
          贷方合计<strong>¥{formatMoney(totals.credit)}</strong>
        </span>
        {totals.unbalanced > 0 ? (
          <span className="summary-item danger">
            发现<strong>{totals.unbalanced}</strong>张借贷不平衡
          </span>
        ) : (
          <span className="summary-item">
            <span className="status-tag status-posted">借贷平衡</span>
          </span>
        )}
      </div>

      <div className="card table-card">
        <Table<Voucher>
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={filtered}
          rowClassName={(record) => (record.isReverse ? 'row-void row-clickable' : 'row-clickable')}
          onRow={(record) => ({
            onClick: (event) => {
              const target = event.target as HTMLElement;
              if (target.closest('button, a')) return;
              setViewId(record.id);
            },
          })}
          locale={{
            emptyText: (
              <EmptyState
                title="还没有凭证"
                description="采购入库、销售出库、收付款过账后会自动生成凭证；也可以手工录入一张费用凭证。"
                action={
                  <Button type="primary" onClick={() => navigate('/vouchers/new')}>
                    手工录入凭证
                  </Button>
                }
              />
            ),
          }}
          pagination={{
            current: page,
            pageSize: size,
            total: filtered.length,
            showSizeChanger: true,
            pageSizeOptions: ['20', '50', '100'],
            showTotal: (total) => `共 ${total} 条`,
            onChange: (nextPage, nextSize) =>
              updateParams({ page: String(nextPage), size: String(nextSize) }),
          }}
        />
      </div>

      <VoucherDrawer voucherId={viewId} onClose={() => setViewId(null)} />
    </div>
  );
}
