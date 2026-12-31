import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { App, Button, Skeleton } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { db } from '../../db/schema';
import { loadDemoData } from '../../db/seed';
import { formatMoney, formatPercent } from '../../domain/money';
import { computeDashboard } from '../../domain/reports';
import type {
  BillStatus,
  Partner,
  PaymentBill,
  PurchaseBill,
  SalesBill,
  Stock,
} from '../../domain/types';
import { PageHeader } from '../../components/page-header';
import { TrendChart } from '../../components/trend-chart';
import { TextTag } from '../../components/status-tag';
import { useAppStore } from '../../store/app-store';

interface RecentBill {
  key: string;
  no: string;
  kindLabel: string;
  partnerName: string;
  amount: number;
  status: BillStatus;
  date: string;
  path: string;
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const company = useAppStore((s) => s.company);
  const period = useAppStore((s) => s.currentPeriod);

  const [loading, setLoading] = useState(true);
  const [demoLoading, setDemoLoading] = useState(false);
  const [salesBills, setSalesBills] = useState<SalesBill[]>([]);
  const [purchaseBills, setPurchaseBills] = useState<PurchaseBill[]>([]);
  const [stocks, setStocks] = useState<Stock[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [payments, setPayments] = useState<PaymentBill[]>([]);

  const load = useCallback(async () => {
    const [sales, purchases, stockRows, partnerRows, paymentRows] = await Promise.all([
      db.salesBills.toArray(),
      db.purchaseBills.toArray(),
      db.stocks.toArray(),
      db.partners.toArray(),
      db.paymentBills.toArray(),
    ]);
    setSalesBills(sales);
    setPurchaseBills(purchases);
    setStocks(stockRows);
    setPartners(partnerRows);
    setPayments(paymentRows);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = useMemo(
    () => computeDashboard(period, salesBills, purchaseBills, stocks, partners, payments),
    [period, salesBills, purchaseBills, stocks, partners, payments]
  );

  const recent = useMemo<RecentBill[]>(() => {
    const partnerName = new Map(partners.map((p) => [p.id, p.name]));
    const salesRows = salesBills.map((b) => ({
      key: b.id,
      no: b.billNo,
      kindLabel: '销售出库',
      partnerName: partnerName.get(b.customerId) ?? '—',
      amount: b.totalAmount,
      status: b.status,
      date: b.date,
      path: `/sales/${b.id}`,
      createdAt: b.createdAt,
    }));
    const purchaseRows = purchaseBills.map((b) => ({
      key: b.id,
      no: b.billNo,
      kindLabel: '采购入库',
      partnerName: partnerName.get(b.supplierId) ?? '—',
      amount: b.totalAmount,
      status: b.status,
      date: b.date,
      path: `/purchases/${b.id}`,
      createdAt: b.createdAt,
    }));
    return [...salesRows, ...purchaseRows]
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, 5)
      .map((r) => ({
        key: r.key,
        no: r.no,
        kindLabel: r.kindLabel,
        partnerName: r.partnerName,
        amount: r.amount,
        status: r.status,
        date: r.date,
        path: r.path,
      }));
  }, [salesBills, purchaseBills, partners]);

  const hasNoBills = salesBills.length === 0 && purchaseBills.length === 0;

  const handleLoadDemo = async () => {
    if (demoLoading) return;
    setDemoLoading(true);
    try {
      const result = await loadDemoData();
      if (!result.ok) {
        message.error(result.message);
        return;
      }
      message.success('演示数据已载入：2 笔采购、2 笔销售、1 笔收款');
      await load();
    } finally {
      setDemoLoading(false);
    }
  };

  if (loading) {
    return (
      <div>
        <PageHeader title="工作台" description="本月经营概览" />
        <div className="card card-pad">
          <Skeleton active paragraph={{ rows: 6 }} />
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="工作台"
        description={`${company?.name ?? '当前账套'} · ${period} 经营概览（金额均为价税合计口径）`}
        extra={
          <>
            <Button icon={<PlusOutlined />} onClick={() => navigate('/purchases/new')}>
              新建采购单
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/sales/new')}>
              新建销售单
            </Button>
          </>
        }
      />

      {hasNoBills ? (
        <div className="guide-banner">
          <div>
            <div className="guide-banner-title">还没有单据，去录一张销售单试试</div>
            <div className="guide-banner-desc">
              先到「商品管理」与「往来单位」建好档案，再录采购入库与销售出库；系统会自动结转成本、更新往来并生成凭证。
            </div>
          </div>
          <div className="page-actions">
            <Button onClick={() => navigate('/products')}>去建商品</Button>
            <Button onClick={() => navigate('/purchases/new')}>新建采购单</Button>
            <Button type="primary" onClick={() => navigate('/sales/new')}>
              新建销售单
            </Button>
            <Button loading={demoLoading} onClick={handleLoadDemo}>
              载入演示数据
            </Button>
          </div>
        </div>
      ) : null}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">本月销售额</div>
          <div className="kpi-value">¥{formatMoney(metrics.salesAmount)}</div>
          <div className="kpi-sub">{period} 已过账销售出库单合计</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">本月采购额</div>
          <div className="kpi-value">¥{formatMoney(metrics.purchaseAmount)}</div>
          <div className="kpi-sub">{period} 已过账采购入库单合计</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">本月毛利</div>
          <div className={`kpi-value${metrics.grossProfit < 0 ? ' neg' : ''}`}>
            ¥{formatMoney(metrics.grossProfit)}
          </div>
          <div className={`kpi-sub${metrics.grossMargin < 0 ? ' neg' : ''}`}>
            毛利率 {formatPercent(metrics.grossMargin)} · 成本 ¥{formatMoney(metrics.salesCost)}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">库存总额</div>
          <div className="kpi-value">¥{formatMoney(metrics.inventoryAmount)}</div>
          <div className="kpi-sub">有结存商品 {metrics.activeSkuCount} 个 · 移动加权平均</div>
        </div>
      </div>

      <div className="dash-grid">
        <div className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">近 6 个月销售与采购趋势</h2>
              <div className="card-sub">截至 {period}，仅统计已过账单据</div>
            </div>
          </div>
          <TrendChart data={metrics.trend} />
        </div>

        <div className="dash-side">
          <div className="card">
            <div className="card-head">
              <h2 className="card-title">往来款余额</h2>
              <Link to="/finance" style={{ fontSize: 13 }}>
                查看明细
              </Link>
            </div>
            <div className="arap-pair">
              <Link className="arap-item" to="/finance">
                <div className="arap-item-label">应收余额（客户欠款）</div>
                <div className="arap-item-value">¥{formatMoney(metrics.receivableTotal)}</div>
              </Link>
              <Link className="arap-item" to="/finance?tab=arap">
                <div className="arap-item-label">应付余额（欠供应商）</div>
                <div className="arap-item-value">¥{formatMoney(metrics.payableTotal)}</div>
              </Link>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2 className="card-title">最近单据</h2>
              <TextTag tone="info">最近 5 张</TextTag>
            </div>
            {recent.length === 0 ? (
              <div className="empty-state" style={{ padding: '28px 16px' }}>
                <div className="empty-title" style={{ fontSize: 14 }}>暂无单据</div>
                <div className="empty-desc">新建一张采购或销售单后，这里会出现快捷入口。</div>
              </div>
            ) : (
              <ul className="recent-list">
                {recent.map((item) => (
                  <li key={item.key}>
                    <Link className="recent-item" to={item.path}>
                      <div className="recent-main">
                        <div className="recent-no">{item.no}</div>
                        <div className="recent-sub">
                          {item.kindLabel} · {item.partnerName} · {item.date}
                        </div>
                      </div>
                      <div className="recent-right">
                        <span className="num num-strong">¥{formatMoney(item.amount)}</span>
                        <span
                          className={`status-tag ${
                            item.status === 'posted'
                              ? 'status-posted'
                              : item.status === 'void'
                                ? 'status-void'
                                : 'status-draft'
                          }`}
                        >
                          {item.status === 'posted' ? '已过账' : item.status === 'void' ? '已作废' : '草稿'}
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
