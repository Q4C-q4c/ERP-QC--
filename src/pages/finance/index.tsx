import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { App, Button, Input, Modal, Table, Tabs } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { db } from '../../db/schema';
import {
  partnerBalances,
  purchaseBillOutstanding,
  saleBillOutstanding,
  type PartnerBalance,
} from '../../domain/arap';
import { formatMoney, formatQty } from '../../domain/money';
import type {
  Partner,
  PartnerType,
  PaymentBill,
  PaymentType,
  PurchaseBill,
  SalesBill,
} from '../../domain/types';
import { paymentService } from '../../services/payment-service';
import { EmptyState } from '../../components/empty-state';
import { PageHeader } from '../../components/page-header';
import { PaymentModal } from '../../components/payment-modal';
import { TextTag } from '../../components/status-tag';
import { FUND_ACCOUNT_LABEL, PARTNER_TYPE_LABEL, PAYMENT_TYPE_LABEL } from '../../utils/labels';
import { LIMITS } from '../../utils/validation';

interface ArapRow {
  partner: Partner;
  balance: PartnerBalance;
}

interface PaymentRow extends PaymentBill {
  partnerName: string;
}

export default function FinancePage() {
  const { message } = App.useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'payments' ? 'payments' : 'arap';

  const [loading, setLoading] = useState(true);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [salesBills, setSalesBills] = useState<SalesBill[]>([]);
  const [purchaseBills, setPurchaseBills] = useState<PurchaseBill[]>([]);
  const [payments, setPayments] = useState<PaymentBill[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalType, setModalType] = useState<PaymentType>('receive');
  const [modalPartnerId, setModalPartnerId] = useState<string | undefined>(undefined);

  const [voidTarget, setVoidTarget] = useState<PaymentRow | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);

  const load = useCallback(async () => {
    const [partnerRows, sales, purchases, paymentRows] = await Promise.all([
      db.partners.toArray(),
      db.salesBills.toArray(),
      db.purchaseBills.toArray(),
      db.paymentBills.toArray(),
    ]);
    setPartners(partnerRows);
    setSalesBills(sales);
    setPurchaseBills(purchases);
    setPayments(paymentRows);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const partnerName = useMemo(() => new Map(partners.map((p) => [p.id, p.name])), [partners]);

  const arapRows = useMemo<ArapRow[]>(
    () =>
      partners
        .map((partner) => ({
          partner,
          balance: partnerBalances(partner, salesBills, purchaseBills, payments),
        }))
        .sort((a, b) => (a.partner.code < b.partner.code ? -1 : 1)),
    [partners, salesBills, purchaseBills, payments]
  );

  const arapTotals = useMemo(
    () =>
      arapRows.reduce(
        (acc, row) => ({
          receivable: acc.receivable + row.balance.receivable,
          payable: acc.payable + row.balance.payable,
        }),
        { receivable: 0, payable: 0 }
      ),
    [arapRows]
  );

  const paymentRows = useMemo<PaymentRow[]>(
    () =>
      payments
        .map((p) => ({ ...p, partnerName: partnerName.get(p.partnerId) ?? '—' }))
        .sort((a, b) => (a.billNo < b.billNo ? 1 : -1)),
    [payments, partnerName]
  );

  const paymentTotals = useMemo(() => {
    let received = 0;
    let paid = 0;
    for (const p of payments) {
      if (p.status !== 'posted') continue;
      if (p.type === 'receive') received += p.amount;
      else paid += p.amount;
    }
    return { received, paid };
  }, [payments]);

  const openPaymentModal = (type: PaymentType, partnerId?: string) => {
    setModalType(type);
    setModalPartnerId(partnerId);
    setModalOpen(true);
  };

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
      const result = await paymentService.void(voidTarget.id, reason);
      if (!result.ok) {
        setVoidError(result.message);
        return;
      }
      message.success(`已作废 ${voidTarget.billNo}，往来余额已恢复，红字凭证已生成`);
      setVoidTarget(null);
      await load();
    } finally {
      setVoiding(false);
    }
  };

  const arapColumns: ColumnsType<ArapRow> = [
    {
      title: '往来单位',
      key: 'name',
      width: 190,
      render: (_value, record) => (
        <span>
          <span className="muted" style={{ marginRight: 6 }}>{record.partner.code}</span>
          {record.partner.name}
        </span>
      ),
    },
    {
      title: '类型',
      key: 'type',
      width: 124,
      render: (_value, record) => {
        const type: PartnerType = record.partner.type;
        return (
          <TextTag tone={type === 'customer' ? 'info' : type === 'supplier' ? 'warn' : 'draft'}>
            {PARTNER_TYPE_LABEL[type]}
          </TextTag>
        );
      },
    },
    {
      title: '应收余额',
      key: 'receivable',
      width: 110,
      align: 'right',
      render: (_value, record) => (
        <span className={`num num-strong${record.balance.receivable < 0 ? ' neg' : ''}`}>
          {formatMoney(record.balance.receivable)}
        </span>
      ),
    },
    {
      title: '应付余额',
      key: 'payable',
      width: 110,
      align: 'right',
      render: (_value, record) => (
        <span className={`num num-strong${record.balance.payable < 0 ? ' neg' : ''}`}>
          {formatMoney(record.balance.payable)}
        </span>
      ),
    },
    {
      title: '累计销售',
      key: 'sales',
      width: 110,
      align: 'right',
      render: (_value, record) => <span className="num">{formatMoney(record.balance.salesTotal)}</span>,
    },
    {
      title: '已收款',
      key: 'received',
      width: 110,
      align: 'right',
      render: (_value, record) => <span className="num">{formatMoney(record.balance.receivedTotal)}</span>,
    },
    {
      title: '累计采购',
      key: 'purchase',
      width: 110,
      align: 'right',
      render: (_value, record) => <span className="num">{formatMoney(record.balance.purchaseTotal)}</span>,
    },
    {
      title: '已付款',
      key: 'paid',
      width: 110,
      align: 'right',
      render: (_value, record) => <span className="num">{formatMoney(record.balance.paidTotal)}</span>,
    },
    {
      title: '操作',
      key: 'action',
      width: 178,
      render: (_value, record) => (
        <>
          <Button
            type="link"
            size="small"
            style={{ padding: 0, whiteSpace: 'nowrap' }}
            onClick={() => openPaymentModal('receive', record.partner.id)}
          >
            登记收款
          </Button>
          <Button
            type="link"
            size="small"
            style={{ padding: 0, marginLeft: 12, whiteSpace: 'nowrap' }}
            onClick={() => openPaymentModal('pay', record.partner.id)}
          >
            登记付款
          </Button>
        </>
      ),
    },
  ];

  const paymentColumns: ColumnsType<PaymentRow> = [
    {
      title: '单号',
      dataIndex: 'billNo',
      width: 160,
      render: (value: string) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</span>,
    },
    {
      title: '日期',
      dataIndex: 'date',
      width: 118,
      render: (value: string) => <span className="nowrap">{value}</span>,
    },
    {
      title: '类型',
      dataIndex: 'type',
      width: 76,
      render: (value: PaymentType) => (
        <TextTag tone={value === 'receive' ? 'info' : 'warn'}>{PAYMENT_TYPE_LABEL[value]}</TextTag>
      ),
    },
    { title: '往来单位', dataIndex: 'partnerName', width: 150, ellipsis: true },
    {
      title: '金额（元）',
      dataIndex: 'amount',
      width: 120,
      align: 'right',
      render: (value: number) => <span className="num num-strong">{formatMoney(value)}</span>,
    },
    {
      title: '资金账户',
      dataIndex: 'account',
      width: 96,
      render: (value: PaymentBill['account']) => FUND_ACCOUNT_LABEL[value],
    },
    {
      title: '核销单据',
      key: 'allocations',
      ellipsis: true,
      render: (_value, record) => (
        <span className="muted">
          {record.allocations.map((a) => `${a.billNo}（${formatMoney(a.amount)}）`).join('、')}
        </span>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 88,
      render: (value: PaymentBill['status']) =>
        value === 'posted' ? (
          <span className="status-tag status-posted">已过账</span>
        ) : (
          <span className="status-tag status-void">已作废</span>
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: 72,
      render: (_value, record) =>
        record.status === 'posted' ? (
          <Button
            type="link"
            size="small"
            danger
            style={{ padding: 0 }}
            onClick={() => {
              setVoidTarget(record);
              setVoidReason('');
              setVoidError(null);
            }}
          >
            作废
          </Button>
        ) : (
          <span className="muted">—</span>
        ),
    },
  ];

  const openBillsOfPartner = (partnerId: string) => {
    const openSales = salesBills
      .filter((b) => b.status === 'posted' && b.customerId === partnerId)
      .map((b) => ({ bill: b, outstanding: saleBillOutstanding(b, payments) }))
      .filter((x) => x.outstanding > 0);
    const openPurchases = purchaseBills
      .filter((b) => b.status === 'posted' && b.supplierId === partnerId)
      .map((b) => ({ bill: b, outstanding: purchaseBillOutstanding(b, payments) }))
      .filter((x) => x.outstanding > 0);

    if (openSales.length === 0 && openPurchases.length === 0) {
      return <span className="muted">该单位没有未结清的销售单或采购单。</span>;
    }
    return (
      <div style={{ padding: '4px 0' }}>
        {openSales.length > 0 ? (
          <>
            <div className="cell-hint" style={{ marginBottom: 4 }}>未收销售单</div>
            <Table
              size="small"
              rowKey={(r) => r.bill.id}
              pagination={false}
              dataSource={openSales}
              style={{ marginBottom: 8 }}
              columns={[
                {
                  title: '单号',
                  width: 160,
                  render: (_v, r) => <Link to={`/sales/${r.bill.id}`}>{r.bill.billNo}</Link>,
                },
                { title: '日期', width: 100, render: (_v, r) => r.bill.date },
                {
                  title: '单据金额',
                  align: 'right',
                  render: (_v, r) => <span className="num">{formatMoney(r.bill.totalAmount)}</span>,
                },
                {
                  title: '数量',
                  align: 'right',
                  render: (_v, r) => <span className="num">{formatQty(r.bill.totalQty)}</span>,
                },
                {
                  title: '未收金额',
                  align: 'right',
                  render: (_v, r) => <span className="num num-strong neg">{formatMoney(r.outstanding)}</span>,
                },
              ]}
            />
          </>
        ) : null}
        {openPurchases.length > 0 ? (
          <>
            <div className="cell-hint" style={{ marginBottom: 4 }}>未付采购单</div>
            <Table
              size="small"
              rowKey={(r) => r.bill.id}
              pagination={false}
              dataSource={openPurchases}
              columns={[
                {
                  title: '单号',
                  width: 160,
                  render: (_v, r) => <Link to={`/purchases/${r.bill.id}`}>{r.bill.billNo}</Link>,
                },
                { title: '日期', width: 100, render: (_v, r) => r.bill.date },
                {
                  title: '单据金额',
                  align: 'right',
                  render: (_v, r) => <span className="num">{formatMoney(r.bill.totalAmount)}</span>,
                },
                {
                  title: '数量',
                  align: 'right',
                  render: (_v, r) => <span className="num">{formatQty(r.bill.totalQty)}</span>,
                },
                {
                  title: '未付金额',
                  align: 'right',
                  render: (_v, r) => <span className="num num-strong neg">{formatMoney(r.outstanding)}</span>,
                },
              ]}
            />
          </>
        ) : null}
      </div>
    );
  };

  return (
    <div>
      <PageHeader
        title="资金与往来"
        description="查看每个往来单位的应收应付余额与未核销单据，登记收款 / 付款并核销到具体单据"
        extra={
          <>
            <Button onClick={() => openPaymentModal('receive')}>登记收款</Button>
            <Button type="primary" onClick={() => openPaymentModal('pay')}>
              登记付款
            </Button>
          </>
        }
      />

      <div className="card">
        <Tabs
          activeKey={tab}
          onChange={(key) => {
            const next = new URLSearchParams(searchParams);
            if (key === 'arap') next.delete('tab');
            else next.set('tab', key);
            setSearchParams(next, { replace: true });
          }}
          tabBarStyle={{ padding: '0 16px', marginBottom: 0 }}
          items={[
            {
              key: 'arap',
              label: '应收应付',
              children: (
                <>
                  <div className="summary-bar" style={{ borderBottom: '1px solid #E5E7EB', marginBottom: 0 }}>
                    <span className="summary-item">
                      往来单位<strong>{arapRows.length}</strong>家
                    </span>
                    <span className="summary-item">
                      应收余额合计<strong>¥{formatMoney(arapTotals.receivable)}</strong>
                    </span>
                    <span className="summary-item">
                      应付余额合计<strong>¥{formatMoney(arapTotals.payable)}</strong>
                    </span>
                    <span className="muted" style={{ marginLeft: 'auto' }}>
                      应收 = 期初应收 + 已过账销售 − 已过账收款；应付同理。展开行可查看未核销单据
                    </span>
                  </div>
                  <Table<ArapRow>
                    rowKey={(r) => r.partner.id}
                    loading={loading}
                    columns={arapColumns}
                    dataSource={arapRows}
                    scroll={{ x: 1100 }}
                    expandable={{
                      expandedRowRender: (record) => openBillsOfPartner(record.partner.id),
                    }}
                    pagination={{
                      defaultPageSize: 20,
                      showSizeChanger: true,
                      pageSizeOptions: ['20', '50', '100'],
                      showTotal: (total) => `共 ${total} 条`,
                    }}
                    locale={{
                      emptyText: (
                        <EmptyState
                          title="还没有往来单位"
                          description="请先到「往来单位」新增客户与供应商，再回来查看应收应付。"
                        />
                      ),
                    }}
                  />
                </>
              ),
            },
            {
              key: 'payments',
              label: '收付款',
              children: (
                <>
                  <div className="summary-bar" style={{ borderBottom: '1px solid #E5E7EB', marginBottom: 0 }}>
                    <span className="summary-item">
                      收付款单<strong>{paymentRows.length}</strong>张
                    </span>
                    <span className="summary-item">
                      已过账收款<strong>¥{formatMoney(paymentTotals.received)}</strong>
                    </span>
                    <span className="summary-item">
                      已过账付款<strong>¥{formatMoney(paymentTotals.paid)}</strong>
                    </span>
                  </div>
                  {!loading && paymentRows.length === 0 ? (
                    <EmptyState
                      title="还没有收付款记录"
                      description="收到客户货款或支付供应商货款后，在这里登记并核销到具体单据，系统会自动生成凭证。"
                      action={
                        <>
                          <Button onClick={() => openPaymentModal('receive')}>登记收款</Button>
                          <Button type="primary" onClick={() => openPaymentModal('pay')}>
                            登记付款
                          </Button>
                        </>
                      }
                    />
                  ) : (
                    <Table<PaymentRow>
                      rowKey="id"
                      loading={loading}
                      columns={paymentColumns}
                      dataSource={paymentRows}
                      scroll={{ x: 1000 }}
                      rowClassName={(record) => (record.status === 'void' ? 'row-void' : '')}
                      pagination={{
                        defaultPageSize: 20,
                        showSizeChanger: true,
                        pageSizeOptions: ['20', '50', '100'],
                        showTotal: (total) => `共 ${total} 条`,
                      }}
                    />
                  )}
                </>
              ),
            },
          ]}
        />
      </div>

      <PaymentModal
        open={modalOpen}
        defaultType={modalType}
        defaultPartnerId={modalPartnerId}
        onClose={() => setModalOpen(false)}
        onSuccess={(info) => {
          setModalOpen(false);
          message.success(
            `已登记${PAYMENT_TYPE_LABEL[info.type]} ${info.billNo}，凭证 ${info.voucherNo} 已生成`
          );
          void load();
        }}
      />

      <Modal
        title={voidTarget ? `作废收付款单 ${voidTarget.billNo}` : '作废收付款单'}
        open={Boolean(voidTarget)}
        onCancel={() => {
          if (!voiding) setVoidTarget(null);
        }}
        onOk={handleVoid}
        okText={voiding ? '作废中…' : '确认作废'}
        cancelText="取消"
        okButtonProps={{ danger: true, loading: voiding }}
        destroyOnClose
      >
        <div style={{ marginBottom: 10, fontSize: 13, color: '#475569', lineHeight: 1.7 }}>
          作废后该笔收付款不再计入往来余额（核销自动解除），并生成红字冲销凭证。此操作不可撤销，请填写作废原因：
        </div>
        <Input.TextArea
          value={voidReason}
          onChange={(e) => {
            setVoidReason(e.target.value);
            setVoidError(null);
          }}
          rows={3}
          placeholder="例如：重复登记"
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
