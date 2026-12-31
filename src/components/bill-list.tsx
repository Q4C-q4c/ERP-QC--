/**
 * 采购单 / 销售单列表页（共用）：筛选条 → 汇总条 → 表格。
 * 筛选、分页写入 URL query，刷新后可还原。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { App, Button, Input, Modal, Select, Table, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { db } from '../db/schema';
import { formatMoney, formatQty } from '../domain/money';
import type {
  BillStatus,
  Partner,
  PurchaseBill,
  SalesBill,
} from '../domain/types';
import { purchaseService } from '../services/purchase-service';
import { salesService } from '../services/sales-service';
import { LIMITS } from '../utils/validation';
import { EmptyState } from './empty-state';
import { PageHeader } from './page-header';
import { BillStatusTag } from './status-tag';

interface BillRow {
  id: string;
  billNo: string;
  date: string;
  partnerName: string;
  totalQty: number;
  totalAmount: number;
  status: BillStatus;
  remark?: string;
}

export function BillList({ kind }: { kind: 'purchase' | 'sales' }) {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') ?? '';
  const statusFilter = searchParams.get('status') ?? '';
  const pageParam = Number(searchParams.get('page') ?? '1');
  const page = Number.isFinite(pageParam) && pageParam >= 1 ? Math.floor(pageParam) : 1;
  const sizeParam = Number(searchParams.get('size') ?? '20');
  const size = [20, 50, 100].includes(sizeParam) ? sizeParam : 20;

  const isPurchase = kind === 'purchase';
  const basePath = isPurchase ? '/purchases' : '/sales';
  const docName = isPurchase ? '采购入库单' : '销售出库单';
  const partnerTitle = isPurchase ? '供应商' : '客户';

  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<BillRow[]>([]);
  const [keyword, setKeyword] = useState(q);
  const [voidTarget, setVoidTarget] = useState<BillRow | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);

  const load = useCallback(async () => {
    const [purchases, sales, partners] = await Promise.all([
      db.purchaseBills.toArray(),
      db.salesBills.toArray(),
      db.partners.toArray(),
    ]);
    const partnerName = new Map(partners.map((p: Partner) => [p.id, p.name]));
    const mapped: BillRow[] = isPurchase
      ? (purchases as PurchaseBill[]).map((b) => ({
          id: b.id,
          billNo: b.billNo,
          date: b.date,
          partnerName: partnerName.get(b.supplierId) ?? '—',
          totalQty: b.totalQty,
          totalAmount: b.totalAmount,
          status: b.status,
          remark: b.remark,
        }))
      : (sales as SalesBill[]).map((b) => ({
          id: b.id,
          billNo: b.billNo,
          date: b.date,
          partnerName: partnerName.get(b.customerId) ?? '—',
          totalQty: b.totalQty,
          totalAmount: b.totalAmount,
          status: b.status,
          remark: b.remark,
        }));
    mapped.sort((a, b) => (a.billNo < b.billNo ? 1 : -1));
    setRows(mapped);
    setLoading(false);
  }, [isPurchase]);

  useEffect(() => {
    setLoading(true);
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
    return rows.filter((r) => {
      if (statusFilter && r.status !== statusFilter) return false;
      if (!kw) return true;
      return r.billNo.toLowerCase().includes(kw) || r.partnerName.toLowerCase().includes(kw);
    });
  }, [rows, q, statusFilter]);

  const summary = useMemo(() => {
    let postedAmount = 0;
    let postedCount = 0;
    let draftCount = 0;
    let voidCount = 0;
    for (const r of filtered) {
      if (r.status === 'posted') {
        postedAmount += r.totalAmount;
        postedCount += 1;
      } else if (r.status === 'draft') draftCount += 1;
      else voidCount += 1;
    }
    return { postedAmount, postedCount, draftCount, voidCount };
  }, [filtered]);

  const handleVoid = async () => {
    if (!voidTarget || voiding) return;
    const reason = voidReason.trim();
    if (!reason) {
      setVoidError('请填写作废原因');
      return;
    }
    if (reason.length > LIMITS.remark) {
      setVoidError(`作废原因不超过 ${LIMITS.remark} 字`);
      return;
    }
    setVoiding(true);
    try {
      const result = isPurchase
        ? await purchaseService.void(voidTarget.id, reason)
        : await salesService.void(voidTarget.id, reason);
      if (!result.ok) {
        setVoidError(result.message);
        return;
      }
      message.success(`已作废 ${voidTarget.billNo}，红字冲销凭证已生成`);
      setVoidTarget(null);
      setVoidReason('');
      await load();
    } finally {
      setVoiding(false);
    }
  };

  const columns: ColumnsType<BillRow> = [
    {
      title: '单号',
      dataIndex: 'billNo',
      width: 170,
      render: (value: string, record) => (
        <Button
          type="link"
          size="small"
          style={{ padding: 0, fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}
          onClick={() => navigate(`${basePath}/${record.id}`)}
        >
          {value}
        </Button>
      ),
    },
    {
      title: '日期',
      dataIndex: 'date',
      width: 118,
      render: (value: string) => <span className="nowrap">{value}</span>,
    },
    {
      title: partnerTitle,
      dataIndex: 'partnerName',
      ellipsis: true,
      render: (value: string, record) => (
        <Tooltip title={record.remark ? `备注：${record.remark}` : value}>
          <span>{value}</span>
        </Tooltip>
      ),
    },
    {
      title: '数量合计',
      dataIndex: 'totalQty',
      width: 100,
      align: 'right',
      render: (value: number) => <span className="num">{formatQty(value)}</span>,
    },
    {
      title: '金额（元）',
      dataIndex: 'totalAmount',
      width: 130,
      align: 'right',
      render: (value: number) => <span className="num num-strong">{formatMoney(value)}</span>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 96,
      render: (value: BillStatus) => <BillStatusTag status={value} />,
    },
    {
      title: '操作',
      key: 'action',
      width: 130,
      render: (_value, record) => (
        <>
          <Button
            type="link"
            size="small"
            style={{ padding: 0 }}
            onClick={() => navigate(`${basePath}/${record.id}`)}
          >
            {record.status === 'draft' ? '继续编辑' : '查看'}
          </Button>
          {record.status === 'posted' ? (
            <Button
              type="link"
              size="small"
              danger
              style={{ padding: 0, marginLeft: 10 }}
              onClick={() => {
                setVoidTarget(record);
                setVoidReason('');
                setVoidError(null);
              }}
            >
              作废
            </Button>
          ) : null}
        </>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={isPurchase ? '采购管理' : '销售管理'}
        description={
          isPurchase
            ? '采购入库单：过账后增加库存与应付账款，并自动生成采购凭证'
            : '销售出库单：过账时按移动加权平均结转成本，库存不足会整单拦截'
        }
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate(`${basePath}/new`)}>
            {isPurchase ? '新建采购单' : '新建销售单'}
          </Button>
        }
      />

      <div className="card toolbar">
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
          placeholder={`搜索单号 / ${partnerTitle}`}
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
          value={statusFilter}
          style={{ width: 140 }}
          onChange={(value: string) => updateParams({ status: value || null, page: null })}
          options={[
            { value: '', label: '全部状态' },
            { value: 'draft', label: '草稿' },
            { value: 'posted', label: '已过账' },
            { value: 'void', label: '已作废' },
          ]}
        />
      </div>

      <div className="card summary-bar">
        <span className="summary-item">
          共<strong>{filtered.length}</strong>张单据
        </span>
        <span className="summary-item">
          已过账<strong>{summary.postedCount}</strong>张 · 金额<strong>¥{formatMoney(summary.postedAmount)}</strong>
        </span>
        <span className="summary-item">
          草稿<strong>{summary.draftCount}</strong>张
        </span>
        <span className="summary-item">
          已作废<strong>{summary.voidCount}</strong>张
        </span>
      </div>

      <div className="card table-card">
        {!loading && rows.length === 0 ? (
          <EmptyState
            title={`还没有${docName}`}
            description={
              isPurchase
                ? '新建一张采购入库单，过账后库存与应付账款会自动增加，并生成采购凭证。'
                : '新建一张销售出库单，过账后自动结转成本、增加应收账款，并生成收入与成本两张凭证。'
            }
            action={
              <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate(`${basePath}/new`)}>
                {isPurchase ? '新建采购单' : '新建销售单'}
              </Button>
            }
          />
        ) : (
          <Table<BillRow>
            rowKey="id"
            loading={loading}
            columns={columns}
            dataSource={filtered}
            rowClassName={(record) =>
              `${record.status === 'void' ? 'row-void ' : ''}row-clickable`
            }
            onRow={(record) => ({
              onClick: (event) => {
                const target = event.target as HTMLElement;
                if (target.closest('button, a')) return;
                navigate(`${basePath}/${record.id}`);
              },
            })}
            locale={{
              emptyText: (
                <EmptyState
                  title="没有符合条件的单据"
                  description="换一个关键词或状态试试。"
                  action={
                    <Button onClick={() => updateParams({ q: null, status: null, page: null })}>
                      清空筛选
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
        )}
      </div>

      <Modal
        title={voidTarget ? `作废${docName} ${voidTarget.billNo}` : `作废${docName}`}
        open={Boolean(voidTarget)}
        onCancel={() => {
          if (voiding) return;
          setVoidTarget(null);
        }}
        onOk={handleVoid}
        okText={voiding ? '作废中…' : '确认作废'}
        cancelText="取消"
        okButtonProps={{ danger: true, loading: voiding }}
        destroyOnClose
      >
        <div style={{ marginBottom: 10, fontSize: 13, color: '#475569', lineHeight: 1.7 }}>
          作废后将冲回库存与往来余额，并生成金额为负的红字冲销凭证，原凭证标记为已冲销。此操作不可撤销，请填写作废原因：
        </div>
        <Input.TextArea
          value={voidReason}
          onChange={(e) => {
            setVoidReason(e.target.value);
            setVoidError(null);
          }}
          rows={3}
          placeholder="例如：金额录入错误，重新开单"
          status={voidError ? 'error' : undefined}
          aria-label="作废原因"
        />
        {voidError ? (
          <div className="field-error" style={{ marginTop: 6 }}>
            {voidError}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
