import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, DatePicker, Input, Select, Table, Tabs } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import { SearchOutlined } from '@ant-design/icons';
import { db } from '../../db/schema';
import { formatAvgCost, formatMoney, formatQty } from '../../domain/money';
import { costOfQty } from '../../domain/stock';
import type { Product, Stock, StockLedger, Warehouse } from '../../domain/types';
import { EmptyState } from '../../components/empty-state';
import { PageHeader } from '../../components/page-header';
import { BIZ_TYPE_LABEL } from '../../utils/labels';

interface BalanceRow {
  key: string;
  code: string;
  name: string;
  spec: string;
  unit: string;
  warehouseName: string;
  qty: number;
  avgCost: number;
  amount: number;
  safetyStock: number;
}

interface LedgerRow extends StockLedger {
  productName: string;
  productCode: string;
  unit: string;
}

export default function InventoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'ledger' ? 'ledger' : 'balance';

  const [loading, setLoading] = useState(true);
  const [stocks, setStocks] = useState<Stock[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [ledgers, setLedgers] = useState<StockLedger[]>([]);

  const [keyword, setKeyword] = useState('');
  const [ledgerProductId, setLedgerProductId] = useState<string | undefined>(undefined);
  const [dateRange, setDateRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);

  const load = useCallback(async () => {
    const [stockRows, productRows, warehouseRows, ledgerRows] = await Promise.all([
      db.stocks.toArray(),
      db.products.toArray(),
      db.warehouses.toArray(),
      db.stockLedgers.toArray(),
    ]);
    setStocks(stockRows);
    setProducts(productRows);
    setWarehouses(warehouseRows);
    setLedgers(ledgerRows);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const warehouseMap = useMemo(() => new Map(warehouses.map((w) => [w.id, w])), [warehouses]);

  const balanceRows = useMemo<BalanceRow[]>(() => {
    const list = stocks
      .filter((s) => s.qty !== 0 || s.amount !== 0)
      .map((s) => {
        const product = productMap.get(s.productId);
        return {
          key: s.id,
          code: product?.code ?? '—',
          name: product?.name ?? '未知商品',
          spec: product?.spec ?? '',
          unit: product?.unit ?? '',
          warehouseName: warehouseMap.get(s.warehouseId)?.name ?? '—',
          qty: s.qty,
          avgCost: s.avgCost,
          amount: s.amount,
          safetyStock: product?.safetyStock ?? 0,
        };
      })
      .sort((a, b) => (a.code < b.code ? -1 : 1));
    const kw = keyword.trim().toLowerCase();
    if (!kw) return list;
    return list.filter(
      (r) => r.code.toLowerCase().includes(kw) || r.name.toLowerCase().includes(kw)
    );
  }, [stocks, productMap, warehouseMap, keyword]);

  const balanceTotal = useMemo(
    () => balanceRows.reduce((sum, r) => sum + r.amount, 0),
    [balanceRows]
  );

  /** 对账兜底：库存为负，或结存金额与「数量 × 均价」相差超过 1 分 */
  const anomalies = useMemo(() => {
    const list: string[] = [];
    for (const s of stocks) {
      const product = productMap.get(s.productId);
      const label = product ? `${product.code} ${product.name}` : s.productId;
      if (s.qty < 0) list.push(`${label} 结存数量为负（${formatQty(s.qty)}）`);
      else {
        const expected = costOfQty(s.qty, s.avgCost);
        if (Math.abs(expected - s.amount) > 1) {
          list.push(
            `${label} 结存金额 ${formatMoney(s.amount)} 与 数量×均价 ${formatMoney(expected)} 相差超过 0.01 元`
          );
        }
      }
    }
    return list;
  }, [stocks, productMap]);

  const ledgerRows = useMemo<LedgerRow[]>(() => {
    const from = dateRange?.[0]?.format('YYYY-MM-DD');
    const to = dateRange?.[1]?.format('YYYY-MM-DD');
    return ledgers
      .filter((l) => {
        if (ledgerProductId && l.productId !== ledgerProductId) return false;
        if (from && l.date < from) return false;
        if (to && l.date > to) return false;
        return true;
      })
      .map((l) => {
        const product = productMap.get(l.productId);
        return {
          ...l,
          productName: product?.name ?? '未知商品',
          productCode: product?.code ?? '—',
          unit: product?.unit ?? '',
        };
      })
      .sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return a.createdAt < b.createdAt ? 1 : -1;
      });
  }, [ledgers, ledgerProductId, dateRange, productMap]);

  const balanceColumns: ColumnsType<BalanceRow> = [
    { title: '商品编码', dataIndex: 'code', width: 110 },
    { title: '商品名称', dataIndex: 'name', ellipsis: true },
    {
      title: '规格',
      dataIndex: 'spec',
      width: 130,
      ellipsis: true,
      render: (value: string) => value || <span className="muted">—</span>,
    },
    { title: '单位', dataIndex: 'unit', width: 64 },
    { title: '仓库', dataIndex: 'warehouseName', width: 90 },
    {
      title: '结存数量',
      dataIndex: 'qty',
      width: 110,
      align: 'right',
      render: (value: number, record) => (
        <>
          <span className={`num${value < 0 ? ' neg' : ''}`}>{formatQty(value)}</span>
          {record.safetyStock > 0 && value < record.safetyStock ? (
            <div className="cell-hint warn">低于安全库存 {formatQty(record.safetyStock)}</div>
          ) : null}
        </>
      ),
    },
    {
      title: '移动加权均价',
      dataIndex: 'avgCost',
      width: 120,
      align: 'right',
      render: (value: number) => <span className="num">{formatAvgCost(value)}</span>,
    },
    {
      title: '结存金额（元）',
      dataIndex: 'amount',
      width: 130,
      align: 'right',
      render: (value: number) => (
        <span className={`num num-strong${value < 0 ? ' neg' : ''}`}>{formatMoney(value)}</span>
      ),
    },
  ];

  const ledgerColumns: ColumnsType<LedgerRow> = [
    {
      title: '日期',
      dataIndex: 'date',
      width: 110,
      render: (value: string) => <span className="nowrap">{value}</span>,
    },
    {
      title: '业务类型',
      dataIndex: 'bizType',
      width: 110,
      render: (value: StockLedger['bizType']) => BIZ_TYPE_LABEL[value],
    },
    {
      title: '关联单号',
      dataIndex: 'bizNo',
      width: 160,
      render: (value: string) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</span>,
    },
    {
      title: '商品',
      key: 'product',
      ellipsis: true,
      render: (_value, record) => (
        <span>
          <span className="muted" style={{ marginRight: 6 }}>{record.productCode}</span>
          {record.productName}
        </span>
      ),
    },
    {
      title: '入库数量',
      dataIndex: 'inQty',
      width: 96,
      align: 'right',
      render: (value: number) => (value > 0 ? <span className="num">{formatQty(value)}</span> : <span className="muted">—</span>),
    },
    {
      title: '出库数量',
      dataIndex: 'outQty',
      width: 96,
      align: 'right',
      render: (value: number) => (value > 0 ? <span className="num">{formatQty(value)}</span> : <span className="muted">—</span>),
    },
    {
      title: '成本单价',
      dataIndex: 'unitCost',
      width: 104,
      align: 'right',
      render: (value: number) => <span className="num">{formatAvgCost(value)}</span>,
    },
    {
      title: '金额（元）',
      dataIndex: 'amount',
      width: 116,
      align: 'right',
      render: (value: number) => (
        <span className={`num${value < 0 ? ' neg' : ''}`}>{formatMoney(value)}</span>
      ),
    },
    {
      title: '结存数量',
      dataIndex: 'balanceQty',
      width: 96,
      align: 'right',
      render: (value: number) => <span className="num">{formatQty(value)}</span>,
    },
    {
      title: '结存金额(元)',
      dataIndex: 'balanceAmount',
      width: 120,
      align: 'right',
      render: (value: number) => <span className="num">{formatMoney(value)}</span>,
    },
  ];

  const productOptions = useMemo(
    () => products.map((p) => ({ value: p.id, label: `${p.code} ${p.name}` })),
    [products]
  );

  return (
    <div>
      <PageHeader
        title="库存"
        description="库存余额按移动加权平均计价；库存流水记录每一笔出入库后的结存数量与金额，可追溯到单据"
      />

      {anomalies.length > 0 ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="库存对账异常，请核对以下商品"
          description={
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {anomalies.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          }
        />
      ) : null}

      <div className="card">
        <Tabs
          activeKey={tab}
          onChange={(key) => {
            const next = new URLSearchParams(searchParams);
            if (key === 'balance') next.delete('tab');
            else next.set('tab', key);
            setSearchParams(next, { replace: true });
          }}
          tabBarStyle={{ padding: '0 16px', marginBottom: 0 }}
          items={[
            {
              key: 'balance',
              label: '库存余额',
              children: (
                <>
                  <div className="toolbar" style={{ borderBottom: '1px solid #E5E7EB', marginBottom: 0 }}>
                    <Input
                      allowClear
                      prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
                      placeholder="搜索商品编码 / 名称"
                      value={keyword}
                      style={{ width: 280 }}
                      onChange={(e) => setKeyword(e.target.value)}
                    />
                    <div className="toolbar-spacer" />
                    <span className="summary-item" style={{ fontSize: 13, color: '#64748B' }}>
                      共 <strong style={{ color: '#0F172A' }}>{balanceRows.length}</strong> 个结存商品 ·
                      结存金额合计{' '}
                      <strong style={{ color: '#0F172A', fontVariantNumeric: 'tabular-nums' }}>
                        ¥{formatMoney(balanceTotal)}
                      </strong>
                    </span>
                  </div>
                  <Table<BalanceRow>
                    rowKey="key"
                    loading={loading}
                    columns={balanceColumns}
                    dataSource={balanceRows}
                    pagination={{
                      defaultPageSize: 20,
                      showSizeChanger: true,
                      pageSizeOptions: ['20', '50', '100'],
                      showTotal: (total) => `共 ${total} 条`,
                    }}
                    locale={{
                      emptyText: (
                        <EmptyState
                          title="暂无库存结存"
                          description="采购入库单过账后，这里会显示商品的结存数量、移动加权均价与结存金额。"
                        />
                      ),
                    }}
                  />
                </>
              ),
            },
            {
              key: 'ledger',
              label: '库存流水',
              children: (
                <>
                  <div className="toolbar" style={{ borderBottom: '1px solid #E5E7EB', marginBottom: 0 }}>
                    <Select
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      placeholder="全部商品"
                      style={{ width: 240 }}
                      value={ledgerProductId}
                      onChange={(value: string | undefined) => setLedgerProductId(value)}
                      options={productOptions}
                    />
                    <DatePicker.RangePicker
                      value={dateRange}
                      onChange={(values) => {
                        if (!values) setDateRange(null);
                        else setDateRange([values[0], values[1]]);
                      }}
                      allowEmpty={[true, true]}
                    />
                    <div className="toolbar-spacer" />
                    <span style={{ fontSize: 13, color: '#64748B' }}>
                      共 <strong style={{ color: '#0F172A' }}>{ledgerRows.length}</strong> 条流水
                    </span>
                  </div>
                  <Table<LedgerRow>
                    rowKey="id"
                    loading={loading}
                    columns={ledgerColumns}
                    dataSource={ledgerRows}
                    scroll={{ x: 1120 }}
                    pagination={{
                      defaultPageSize: 20,
                      showSizeChanger: true,
                      pageSizeOptions: ['20', '50', '100'],
                      showTotal: (total) => `共 ${total} 条`,
                    }}
                    locale={{
                      emptyText: (
                        <EmptyState
                          title="暂无库存流水"
                          description="采购入库或销售出库过账后，这里会逐笔记录出入库数量、成本与结存。"
                        />
                      ),
                    }}
                  />
                </>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
