import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, DatePicker, Empty, Segmented, Table, Tabs } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import { db } from '../../db/schema';
import { formatMoney } from '../../domain/money';
import {
  computeIncomeStatement,
  computeTrialBalance,
  monthRange,
  type TrialBalanceRow,
} from '../../domain/reports';
import type { Account, Stock, Voucher } from '../../domain/types';
import { PageHeader } from '../../components/page-header';
import { useAppStore } from '../../store/app-store';

type PeriodMode = 'month' | 'range';

interface IncomeRow {
  key: string;
  label: string;
  current: number;
  ytd: number;
  rowType?: 'total' | 'profit' | 'sub';
}

interface TrialRow extends TrialBalanceRow {
  key: string;
  isTotal?: boolean;
}

function Money({ value }: { value: number }) {
  return <span className={`num${value < 0 ? ' neg' : ''}`}>{formatMoney(value)}</span>;
}

function withDirection(dir: TrialBalanceRow['openingDir'], amount: number) {
  if (dir === 'flat') return <span className="muted">平</span>;
  return (
    <span className="num">
      <span className="muted" style={{ marginRight: 6 }}>{dir === 'debit' ? '借' : '贷'}</span>
      {formatMoney(amount)}
    </span>
  );
}

export default function ReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'balance' ? 'balance' : 'income';
  const company = useAppStore((s) => s.company);
  const period = useAppStore((s) => s.currentPeriod);

  const [mode, setMode] = useState<PeriodMode>('month');
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [loading, setLoading] = useState(true);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [stocks, setStocks] = useState<Stock[]>([]);

  const load = useCallback(async () => {
    const [voucherRows, accountRows, stockRows] = await Promise.all([
      db.vouchers.toArray(),
      db.accounts.toArray(),
      db.stocks.toArray(),
    ]);
    voucherRows.sort((a, b) => (a.voucherNo < b.voucherNo ? -1 : 1));
    accountRows.sort((a, b) => (a.code < b.code ? -1 : 1));
    setVouchers(voucherRows);
    setAccounts(accountRows);
    setStocks(stockRows);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const monthR = useMemo(() => monthRange(period), [period]);

  const from = mode === 'month' ? monthR.from : range?.[0]?.format('YYYY-MM-DD') ?? '';
  const to = mode === 'month' ? monthR.to : range?.[1]?.format('YYYY-MM-DD') ?? '';
  const rangeReady = Boolean(from && to);
  const rangeInvalid = rangeReady && from > to;

  const income = useMemo(
    () => (rangeReady && !rangeInvalid ? computeIncomeStatement(vouchers, from, to) : null),
    [vouchers, from, to, rangeReady, rangeInvalid]
  );

  const ytdIncome = useMemo(() => {
    if (!rangeReady || rangeInvalid) return null;
    const year = from.slice(0, 4);
    const jan1 = `${year}-01-01`;
    const ytdFrom =
      company && company.startDate > jan1 && company.startDate.slice(0, 4) === year
        ? company.startDate
        : jan1;
    return computeIncomeStatement(vouchers, ytdFrom, to);
  }, [vouchers, from, to, rangeReady, rangeInvalid, company]);

  const trialRows = useMemo<TrialRow[]>(() => {
    if (!rangeReady || rangeInvalid) return [];
    const rows = computeTrialBalance(accounts, vouchers, from, to);
    const totalDebit = rows.reduce((sum, r) => sum + r.debit, 0);
    const totalCredit = rows.reduce((sum, r) => sum + r.credit, 0);
    const mapped: TrialRow[] = rows.map((r) => ({ ...r, key: r.code }));
    if (rows.length > 0) {
      mapped.push({
        key: '__total__',
        code: '',
        name: '合计',
        category: '',
        direction: 'debit',
        opening: 0,
        openingDir: 'flat',
        debit: totalDebit,
        credit: totalCredit,
        ending: 0,
        endingDir: 'flat',
        isTotal: true,
      });
    }
    return mapped;
  }, [accounts, vouchers, from, to, rangeReady, rangeInvalid]);

  const anomalies = useMemo(() => {
    const list: string[] = [];
    const unbalanced = vouchers.filter((v) => v.debitTotal !== v.creditTotal);
    if (unbalanced.length > 0) {
      list.push(`发现 ${unbalanced.length} 张凭证借贷不相等：${unbalanced.map((v) => v.voucherNo).join('、')}`);
    }
    const negativeStocks = stocks.filter((s) => s.qty < 0);
    if (negativeStocks.length > 0) {
      list.push(`发现 ${negativeStocks.length} 条库存结存数量为负，请到库存页核对`);
    }
    return list;
  }, [vouchers, stocks]);

  const incomeRows = useMemo<IncomeRow[]>(() => {
    if (!income || !ytdIncome) return [];
    return [
      { key: 'revenue', label: '一、营业收入', current: income.revenue, ytd: ytdIncome.revenue },
      { key: 'cost', label: '减：营业成本', current: income.cost, ytd: ytdIncome.cost },
      {
        key: 'gross',
        label: '二、毛利（营业收入 − 营业成本）',
        current: income.grossProfit,
        ytd: ytdIncome.grossProfit,
        rowType: 'total',
      },
      {
        key: 'expense',
        label: '减：期间费用',
        current: income.expenseTotal,
        ytd: ytdIncome.expenseTotal,
      },
      ...income.expenses.map((exp, idx) => ({
        key: `exp-${exp.code}`,
        label: `其中：${exp.name}`,
        current: exp.amount,
        ytd: ytdIncome.expenses[idx]?.amount ?? 0,
        rowType: 'sub' as const,
      })),
      {
        key: 'profit',
        label: '三、利润总额',
        current: income.totalProfit,
        ytd: ytdIncome.totalProfit,
        rowType: 'profit',
      },
    ];
  }, [income, ytdIncome]);

  const incomeColumns: ColumnsType<IncomeRow> = [
    {
      title: '项目',
      dataIndex: 'label',
      render: (value: string) => <span>{value}</span>,
    },
    {
      title: '本期金额（元）',
      dataIndex: 'current',
      width: 180,
      align: 'right',
      render: (value: number) => <Money value={value} />,
    },
    {
      title: '本年累计（元）',
      dataIndex: 'ytd',
      width: 180,
      align: 'right',
      render: (value: number) => <Money value={value} />,
    },
  ];

  const trialColumns: ColumnsType<TrialRow> = [
    {
      title: '科目编码',
      dataIndex: 'code',
      width: 92,
      render: (value: string) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</span>,
    },
    { title: '科目名称', dataIndex: 'name', width: 160 },
    { title: '类别', dataIndex: 'category', width: 72 },
    {
      title: '期初余额',
      key: 'opening',
      width: 140,
      align: 'right',
      render: (_value, record) =>
        record.isTotal ? null : withDirection(record.openingDir, record.opening),
    },
    {
      title: '本期借方',
      dataIndex: 'debit',
      width: 130,
      align: 'right',
      render: (value: number) => <span className="num">{formatMoney(value)}</span>,
    },
    {
      title: '本期贷方',
      dataIndex: 'credit',
      width: 130,
      align: 'right',
      render: (value: number) => <span className="num">{formatMoney(value)}</span>,
    },
    {
      title: '期末余额',
      key: 'ending',
      width: 140,
      align: 'right',
      render: (_value, record) =>
        record.isTotal ? null : withDirection(record.endingDir, record.ending),
    },
  ];

  const voucherCountInRange = useMemo(
    () =>
      rangeReady && !rangeInvalid
        ? vouchers.filter((v) => v.date >= from && v.date <= to).length
        : 0,
    [vouchers, from, to, rangeReady, rangeInvalid]
  );

  return (
    <div>
      <PageHeader
        title="报表"
        description="利润表与科目余额表均由总账凭证实时汇总（含红字冲销），口径与凭证、科目余额一致"
      />

      {anomalies.length > 0 ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="对账异常提示"
          description={
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {anomalies.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          }
        />
      ) : null}

      <div className="card toolbar">
        <span className="period-label">查询期间</span>
        <Segmented<PeriodMode>
          value={mode}
          onChange={(value) => setMode(value)}
          options={[
            { value: 'month', label: '按月（跟随顶部期间）' },
            { value: 'range', label: '自定义区间' },
          ]}
        />
        {mode === 'month' ? (
          <span style={{ fontSize: 13, color: '#1F2937', fontVariantNumeric: 'tabular-nums' }}>
            {from} 至 {to}
          </span>
        ) : (
          <DatePicker.RangePicker
            value={range}
            onChange={(values) => {
              if (!values) setRange(null);
              else setRange([values[0], values[1]]);
            }}
            allowEmpty={[true, true]}
          />
        )}
        <div className="toolbar-spacer" />
        <span className="muted" style={{ fontSize: 13 }}>
          区间内凭证 {voucherCountInRange} 张
        </span>
      </div>

      {!rangeReady ? (
        <div className="card">
          <Empty description="请选择完整的开始日期与结束日期后查看报表" />
        </div>
      ) : rangeInvalid ? (
        <Alert type="warning" showIcon message="开始日期不能晚于结束日期，请重新选择查询区间。" />
      ) : (
        <div className="card">
          <Tabs
            activeKey={tab}
            onChange={(key) => {
              const next = new URLSearchParams(searchParams);
              if (key === 'income') next.delete('tab');
              else next.set('tab', key);
              setSearchParams(next, { replace: true });
            }}
            tabBarStyle={{ padding: '0 16px', marginBottom: 0 }}
            items={[
              {
                key: 'income',
                label: '利润表',
                children: (
                  <div className="report-sheet">
                    <div className="report-head">
                      <div className="report-company">{company?.name ?? '当前账套'}</div>
                      <div className="report-title">利 润 表</div>
                      <div className="report-period">
                        {from} 至 {to} · 金额单位：元
                      </div>
                    </div>
                    <Table<IncomeRow>
                      rowKey="key"
                      loading={loading}
                      columns={incomeColumns}
                      dataSource={incomeRows}
                      pagination={false}
                      size="middle"
                      bordered
                      rowClassName={(record) =>
                        record.rowType === 'profit'
                          ? 'report-row-profit'
                          : record.rowType === 'total'
                            ? 'report-row-total'
                            : record.rowType === 'sub'
                              ? 'report-row-sub'
                              : ''
                      }
                    />
                    <div className="report-note">
                      口径说明：营业收入 = 主营业务收入贷方净额；营业成本 = 主营业务成本借方净额；期间费用 =
                      管理费用 + 财务费用；利润总额 = 营业收入 − 营业成本 − 期间费用。红字冲销凭证以负数直接抵减本期发生额；本年累计从 {from.slice(0, 4)} 年起算。
                    </div>
                  </div>
                ),
              },
              {
                key: 'balance',
                label: '科目余额表',
                children: (
                  <div className="report-sheet">
                    <div className="report-head">
                      <div className="report-company">{company?.name ?? '当前账套'}</div>
                      <div className="report-title">科 目 余 额 表</div>
                      <div className="report-period">
                        {from} 至 {to} · 金额单位：元
                      </div>
                    </div>
                    <Table<TrialRow>
                      rowKey="key"
                      loading={loading}
                      columns={trialColumns}
                      dataSource={trialRows}
                      pagination={false}
                      size="middle"
                      bordered
                      rowClassName={(record) => (record.isTotal ? 'total-row' : '')}
                      locale={{
                        emptyText: (
                          <Empty description="该期间内没有凭证发生额，也没有期初余额" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                        ),
                      }}
                    />
                    <div className="report-note">
                      口径说明：期初余额为起始日之前全部凭证的借贷净额；期末余额 = 期初 + 本期借方 − 本期贷方；余额方向按科目属性展示（资产 / 费用类为借方，负债 / 权益 / 收入类为贷方），负数余额自动显示为反方向。
                    </div>
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
