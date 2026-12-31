import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { App, Button, Drawer, Input, Modal, Select, Switch, Table, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { db } from '../../db/schema';
import {
  partnerBalances,
  purchaseBillOutstanding,
  saleBillOutstanding,
} from '../../domain/arap';
import { centsToInput, formatMoney } from '../../domain/money';
import type {
  Partner,
  PartnerType,
  PaymentBill,
  PurchaseBill,
  SalesBill,
} from '../../domain/types';
import { savePartner, setPartnerActive } from '../../services/master-service';
import { EmptyState } from '../../components/empty-state';
import { FormField } from '../../components/form-field';
import { MoneyInput } from '../../components/num-input';
import { PageHeader } from '../../components/page-header';
import { TextTag } from '../../components/status-tag';
import { FUND_ACCOUNT_LABEL, PARTNER_TYPE_LABEL, PAYMENT_TYPE_LABEL } from '../../utils/labels';
import {
  checkOptionalPriceInput,
  checkOptionalText,
  checkRequiredText,
  LIMITS,
} from '../../utils/validation';

interface PartnerForm {
  id?: string;
  code: string;
  name: string;
  type: PartnerType;
  contact: string;
  phone: string;
  address: string;
  openingReceivable: string;
  openingPayable: string;
  remark: string;
  isActive: boolean;
}

const EMPTY_FORM: PartnerForm = {
  code: '',
  name: '',
  type: 'customer',
  contact: '',
  phone: '',
  address: '',
  openingReceivable: '',
  openingPayable: '',
  remark: '',
  isActive: true,
};

type PartnerFormErrors = Partial<Record<keyof PartnerForm, string>>;

function toForm(partner: Partner): PartnerForm {
  return {
    id: partner.id,
    code: partner.code,
    name: partner.name,
    type: partner.type,
    contact: partner.contact ?? '',
    phone: partner.phone ?? '',
    address: partner.address ?? '',
    openingReceivable: partner.openingReceivable ? centsToInput(partner.openingReceivable) : '',
    openingPayable: partner.openingPayable ? centsToInput(partner.openingPayable) : '',
    remark: partner.remark ?? '',
    isActive: partner.isActive,
  };
}

function validatePartnerForm(form: PartnerForm, showRequired: boolean, all: Partner[]): PartnerFormErrors {
  const errors: PartnerFormErrors = {};
  const codeMsg = checkRequiredText(form.code, '单位编码', LIMITS.partnerCode);
  if (codeMsg && (showRequired || form.code.trim() !== '')) errors.code = codeMsg;
  else if (form.code.trim()) {
    const dup = all.find(
      (p) => p.code.toLowerCase() === form.code.trim().toLowerCase() && p.id !== form.id
    );
    if (dup) errors.code = `单位编码已存在（${dup.name}），请更换`;
  }
  const nameMsg = checkRequiredText(form.name, '单位名称', LIMITS.partnerName);
  if (nameMsg && (showRequired || form.name.trim() !== '')) errors.name = nameMsg;
  const contactMsg = checkOptionalText(form.contact, '联系人', LIMITS.contact);
  if (contactMsg) errors.contact = contactMsg;
  const phoneMsg = checkOptionalText(form.phone, '联系电话', LIMITS.phone);
  if (phoneMsg) errors.phone = phoneMsg;
  const addressMsg = checkOptionalText(form.address, '地址', LIMITS.address);
  if (addressMsg) errors.address = addressMsg;
  const remarkMsg = checkOptionalText(form.remark, '备注', LIMITS.remark);
  if (remarkMsg) errors.remark = remarkMsg;
  const recvMsg = checkOptionalPriceInput(form.openingReceivable);
  if (recvMsg.error) errors.openingReceivable = recvMsg.error;
  const payMsg = checkOptionalPriceInput(form.openingPayable);
  if (payMsg.error) errors.openingPayable = payMsg.error;
  return errors;
}

export default function PartnersPage() {
  const { message } = App.useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') ?? '';
  const typeFilter = searchParams.get('type') ?? '';
  const pageParam = Number(searchParams.get('page') ?? '1');
  const page = Number.isFinite(pageParam) && pageParam >= 1 ? Math.floor(pageParam) : 1;
  const sizeParam = Number(searchParams.get('size') ?? '20');
  const size = [20, 50, 100].includes(sizeParam) ? sizeParam : 20;

  const [loading, setLoading] = useState(true);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [salesBills, setSalesBills] = useState<SalesBill[]>([]);
  const [purchaseBills, setPurchaseBills] = useState<PurchaseBill[]>([]);
  const [payments, setPayments] = useState<PaymentBill[]>([]);
  const [keyword, setKeyword] = useState(q);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<PartnerForm>(EMPTY_FORM);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [partnerRows, sales, purchases, paymentRows] = await Promise.all([
      db.partners.toArray(),
      db.salesBills.toArray(),
      db.purchaseBills.toArray(),
      db.paymentBills.toArray(),
    ]);
    partnerRows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    setPartners(partnerRows);
    setSalesBills(sales);
    setPurchaseBills(purchases);
    setPayments(paymentRows);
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

  const balances = useMemo(() => {
    const map = new Map<string, ReturnType<typeof partnerBalances>>();
    for (const p of partners) {
      map.set(p.id, partnerBalances(p, salesBills, purchaseBills, payments));
    }
    return map;
  }, [partners, salesBills, purchaseBills, payments]);

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return partners.filter((p) => {
      if (typeFilter === 'customer') {
        if (p.type === 'supplier') return false;
      } else if (typeFilter === 'supplier') {
        if (p.type === 'customer') return false;
      } else if (typeFilter && p.type !== typeFilter) {
        return false;
      }
      if (!kw) return true;
      return (
        p.code.toLowerCase().includes(kw) ||
        p.name.toLowerCase().includes(kw) ||
        (p.contact ?? '').toLowerCase().includes(kw) ||
        (p.phone ?? '').includes(kw)
      );
    });
  }, [partners, q, typeFilter]);

  const totals = useMemo(() => {
    let receivable = 0;
    let payable = 0;
    for (const b of balances.values()) {
      receivable += b.receivable;
      payable += b.payable;
    }
    return { receivable, payable };
  }, [balances]);

  const errors = useMemo(() => validatePartnerForm(form, submitted, partners), [form, submitted, partners]);
  const hasErrors = Object.keys(errors).length > 0;

  const openCreate = () => {
    setForm({ ...EMPTY_FORM });
    setSubmitted(false);
    setModalOpen(true);
  };

  const openEdit = (partner: Partner) => {
    setForm(toForm(partner));
    setSubmitted(false);
    setModalOpen(true);
  };

  const patchForm = (patch: Partial<PartnerForm>) => setForm((prev) => ({ ...prev, ...patch }));

  const handleSubmit = async () => {
    if (saving) return;
    setSubmitted(true);
    if (Object.keys(validatePartnerForm(form, true, partners)).length > 0) {
      message.error('请先修正标红的内容');
      return;
    }
    setSaving(true);
    try {
      const recv = checkOptionalPriceInput(form.openingReceivable);
      const pay = checkOptionalPriceInput(form.openingPayable);
      const result = await savePartner({
        id: form.id,
        code: form.code,
        name: form.name,
        type: form.type,
        contact: form.contact,
        phone: form.phone,
        address: form.address,
        openingReceivable: recv.value ?? 0,
        openingPayable: pay.value ?? 0,
        remark: form.remark,
        isActive: form.isActive,
      });
      if (!result.ok) {
        message.error(result.message);
        return;
      }
      message.success(form.id ? '往来单位已更新' : '往来单位已保存');
      setModalOpen(false);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (partner: Partner, active: boolean) => {
    setTogglingId(partner.id);
    try {
      const result = await setPartnerActive(partner.id, active);
      if (!result.ok) {
        message.error(result.message);
        return;
      }
      message.success(active ? `已启用「${partner.name}」` : `已停用「${partner.name}」`);
      await load();
    } finally {
      setTogglingId(null);
    }
  };

  const columns: ColumnsType<Partner> = [
    {
      title: '单位编码',
      dataIndex: 'code',
      width: 100,
      render: (value: string) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</span>,
    },
    {
      title: '单位名称',
      dataIndex: 'name',
      ellipsis: true,
      render: (value: string, record) => (
        <Tooltip title={record.address ? `${value}（地址：${record.address}）` : value}>
          <span>{value}</span>
        </Tooltip>
      ),
    },
    {
      title: '类型',
      dataIndex: 'type',
      width: 120,
      render: (value: PartnerType) => (
        <TextTag tone={value === 'customer' ? 'info' : value === 'supplier' ? 'warn' : 'draft'}>
          {PARTNER_TYPE_LABEL[value]}
        </TextTag>
      ),
    },
    {
      title: '联系人',
      dataIndex: 'contact',
      width: 100,
      render: (value: string | undefined) => value || <span className="muted">—</span>,
    },
    {
      title: '联系电话',
      dataIndex: 'phone',
      width: 130,
      render: (value: string | undefined) =>
        value ? <span style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</span> : <span className="muted">—</span>,
    },
    {
      title: '应收余额',
      key: 'receivable',
      width: 110,
      align: 'right',
      render: (_value, record) => {
        const value = balances.get(record.id)?.receivable ?? 0;
        return <span className={`num${value !== 0 ? ' num-strong' : ''}`}>{formatMoney(value)}</span>;
      },
    },
    {
      title: '应付余额',
      key: 'payable',
      width: 110,
      align: 'right',
      render: (_value, record) => {
        const value = balances.get(record.id)?.payable ?? 0;
        return <span className={`num${value !== 0 ? ' num-strong' : ''}`}>{formatMoney(value)}</span>;
      },
    },
    {
      title: '状态',
      key: 'active',
      width: 76,
      render: (_value, record) => (
        <Switch
          size="small"
          checked={record.isActive}
          loading={togglingId === record.id}
          onChange={(checked) => void handleToggle(record, checked)}
          aria-label={record.isActive ? `停用 ${record.name}` : `启用 ${record.name}`}
        />
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 110,
      render: (_value, record) => (
        <>
          <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setDetailId(record.id)}>
            对账
          </Button>
          <Button type="link" size="small" style={{ padding: 0, marginLeft: 8 }} onClick={() => openEdit(record)}>
            编辑
          </Button>
        </>
      ),
    },
  ];

  const detailPartner = detailId ? partners.find((p) => p.id === detailId) ?? null : null;
  const detailBalance = detailPartner ? balances.get(detailPartner.id) : undefined;
  const detailSales = useMemo(() => {
    if (!detailPartner) return [];
    return salesBills
      .filter((b) => b.status === 'posted' && b.customerId === detailPartner.id)
      .map((b) => ({ bill: b, outstanding: saleBillOutstanding(b, payments) }))
      .sort((a, b) => (a.bill.date < b.bill.date ? 1 : -1));
  }, [detailPartner, salesBills, payments]);
  const detailPurchases = useMemo(() => {
    if (!detailPartner) return [];
    return purchaseBills
      .filter((b) => b.status === 'posted' && b.supplierId === detailPartner.id)
      .map((b) => ({ bill: b, outstanding: purchaseBillOutstanding(b, payments) }))
      .sort((a, b) => (a.bill.date < b.bill.date ? 1 : -1));
  }, [detailPartner, purchaseBills, payments]);
  const detailPayments = useMemo(() => {
    if (!detailPartner) return [];
    return payments
      .filter((p) => p.partnerId === detailPartner.id)
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [detailPartner, payments]);

  return (
    <div>
      <PageHeader
        title="往来单位"
        description="维护客户与供应商档案、期初应收应付；余额由已过账单据与收付款记录实时计算"
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            新增往来单位
          </Button>
        }
      />

      <div className="card toolbar">
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
          placeholder="搜索编码 / 名称 / 联系人 / 电话"
          value={keyword}
          style={{ width: 300 }}
          onChange={(e) => {
            setKeyword(e.target.value);
            if (e.target.value === '') updateParams({ q: null, page: null });
          }}
          onPressEnter={() => updateParams({ q: keyword.trim() || null, page: null })}
        />
        <Button onClick={() => updateParams({ q: keyword.trim() || null, page: null })}>搜索</Button>
        <Select
          value={typeFilter}
          style={{ width: 160 }}
          onChange={(value: string) => updateParams({ type: value || null, page: null })}
          options={[
            { value: '', label: '全部类型' },
            { value: 'customer', label: '客户（含兼营）' },
            { value: 'supplier', label: '供应商（含兼营）' },
            { value: 'both', label: '客户兼供应商' },
          ]}
        />
      </div>

      <div className="card summary-bar">
        <span className="summary-item">
          共<strong>{filtered.length}</strong>家往来单位
        </span>
        <span className="summary-item">
          应收合计<strong>¥{formatMoney(totals.receivable)}</strong>
        </span>
        <span className="summary-item">
          应付合计<strong>¥{formatMoney(totals.payable)}</strong>
        </span>
      </div>

      <div className="card table-card">
        {!loading && partners.length === 0 ? (
          <EmptyState
            title="还没有往来单位"
            description="录入供应商与客户后，才能开采购单和销售单；有期初欠款可在档案里填写期初应收 / 应付。"
            action={
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                新增往来单位
              </Button>
            }
          />
        ) : (
          <Table<Partner>
            rowKey="id"
            loading={loading}
            columns={columns}
            dataSource={filtered}
            locale={{
              emptyText: (
                <EmptyState
                  title="没有符合条件的往来单位"
                  description="换一个关键词或类型试试。"
                  action={
                    <Button onClick={() => updateParams({ q: null, type: null, page: null })}>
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
        title={form.id ? '编辑往来单位' : '新增往来单位'}
        open={modalOpen}
        width={680}
        onOk={handleSubmit}
        onCancel={() => {
          if (!saving) setModalOpen(false);
        }}
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        destroyOnClose
      >
        <div className="form-grid" style={{ marginTop: 8 }}>
          <FormField label="单位编码" required error={errors.code}>
            <Input
              value={form.code}
              placeholder="如 C-0001"
              status={errors.code ? 'error' : undefined}
              onChange={(e) => patchForm({ code: e.target.value })}
            />
          </FormField>
          <FormField label="单位名称" required error={errors.name} hint={`${form.name.length}/${LIMITS.partnerName}`}>
            <Input
              value={form.name}
              placeholder="如 A 五金厂"
              status={errors.name ? 'error' : undefined}
              onChange={(e) => patchForm({ name: e.target.value })}
            />
          </FormField>
          <FormField label="单位类型" required>
            <Select
              value={form.type}
              onChange={(value: PartnerType) => patchForm({ type: value })}
              options={[
                { value: 'customer', label: '客户' },
                { value: 'supplier', label: '供应商' },
                { value: 'both', label: '客户兼供应商' },
              ]}
            />
          </FormField>
          <FormField label="联系人" error={errors.contact}>
            <Input
              value={form.contact}
              placeholder="选填"
              status={errors.contact ? 'error' : undefined}
              onChange={(e) => patchForm({ contact: e.target.value })}
            />
          </FormField>
          <FormField label="联系电话" error={errors.phone}>
            <Input
              value={form.phone}
              placeholder="选填"
              status={errors.phone ? 'error' : undefined}
              onChange={(e) => patchForm({ phone: e.target.value })}
            />
          </FormField>
          <FormField label="地址" error={errors.address}>
            <Input
              value={form.address}
              placeholder="选填"
              status={errors.address ? 'error' : undefined}
              onChange={(e) => patchForm({ address: e.target.value })}
            />
          </FormField>
          <FormField label="期初应收（元）" error={errors.openingReceivable} hint="建账前客户已欠款项">
            <MoneyInput
              value={form.openingReceivable}
              placeholder="0.00"
              error={errors.openingReceivable}
              onChange={(value) => patchForm({ openingReceivable: value })}
              ariaLabel="期初应收"
            />
          </FormField>
          <FormField label="期初应付（元）" error={errors.openingPayable} hint="建账前我方已欠供应商款项">
            <MoneyInput
              value={form.openingPayable}
              placeholder="0.00"
              error={errors.openingPayable}
              onChange={(value) => patchForm({ openingPayable: value })}
              ariaLabel="期初应付"
            />
          </FormField>
          <FormField label="备注" error={errors.remark} hint={`${form.remark.length}/${LIMITS.remark}`} className="span-2">
            <Input.TextArea
              value={form.remark}
              rows={2}
              placeholder="选填，最多 200 字"
              status={errors.remark ? 'error' : undefined}
              onChange={(e) => patchForm({ remark: e.target.value })}
            />
          </FormField>
          <FormField label="启用状态" className="span-2" hint="停用后开单时不再出现在下拉列表，历史单据不受影响">
            <Switch
              checked={form.isActive}
              checkedChildren="启用"
              unCheckedChildren="停用"
              onChange={(checked) => patchForm({ isActive: checked })}
            />
          </FormField>
        </div>
        {submitted && hasErrors ? (
          <div className="field-error" style={{ marginTop: 12 }}>
            表单存在标红项，请修正后再保存。
          </div>
        ) : null}
      </Modal>

      <Drawer
        title={detailPartner ? `对账明细 · ${detailPartner.name}` : '对账明细'}
        width={760}
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        destroyOnClose
      >
        {detailPartner && detailBalance ? (
          <>
            <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12, marginBottom: 16 }}>
              <div className="kpi-card" style={{ padding: '12px 14px' }}>
                <div className="kpi-label">应收余额</div>
                <div className="kpi-value" style={{ fontSize: 20 }}>¥{formatMoney(detailBalance.receivable)}</div>
              </div>
              <div className="kpi-card" style={{ padding: '12px 14px' }}>
                <div className="kpi-label">应付余额</div>
                <div className="kpi-value" style={{ fontSize: 20 }}>¥{formatMoney(detailBalance.payable)}</div>
              </div>
              <div className="kpi-card" style={{ padding: '12px 14px' }}>
                <div className="kpi-label">累计销售</div>
                <div className="kpi-value" style={{ fontSize: 20 }}>¥{formatMoney(detailBalance.salesTotal)}</div>
              </div>
              <div className="kpi-card" style={{ padding: '12px 14px' }}>
                <div className="kpi-label">累计采购</div>
                <div className="kpi-value" style={{ fontSize: 20 }}>¥{formatMoney(detailBalance.purchaseTotal)}</div>
              </div>
            </div>

            <h3 className="card-title" style={{ marginBottom: 8 }}>销售单（未收金额）</h3>
            {detailSales.length === 0 ? (
              <div className="cell-hint" style={{ marginBottom: 16 }}>暂无已过账销售单。</div>
            ) : (
              <Table
                style={{ marginBottom: 16 }}
                size="small"
                rowKey={(r) => r.bill.id}
                pagination={false}
                dataSource={detailSales}
                columns={[
                  {
                    title: '单号',
                    dataIndex: ['bill', 'billNo'],
                    render: (_v, r) => <Link to={`/sales/${r.bill.id}`}>{r.bill.billNo}</Link>,
                  },
                  { title: '日期', dataIndex: ['bill', 'date'] },
                  {
                    title: '单据金额',
                    align: 'right',
                    render: (_v, r) => <span className="num">{formatMoney(r.bill.totalAmount)}</span>,
                  },
                  {
                    title: '已收',
                    align: 'right',
                    render: (_v, r) => (
                      <span className="num">{formatMoney(r.bill.totalAmount - r.outstanding)}</span>
                    ),
                  },
                  {
                    title: '未收',
                    align: 'right',
                    render: (_v, r) => (
                      <span className={`num num-strong${r.outstanding > 0 ? ' neg' : ''}`}>
                        {formatMoney(r.outstanding)}
                      </span>
                    ),
                  },
                ]}
              />
            )}

            <h3 className="card-title" style={{ marginBottom: 8 }}>采购单（未付金额）</h3>
            {detailPurchases.length === 0 ? (
              <div className="cell-hint" style={{ marginBottom: 16 }}>暂无已过账采购单。</div>
            ) : (
              <Table
                style={{ marginBottom: 16 }}
                size="small"
                rowKey={(r) => r.bill.id}
                pagination={false}
                dataSource={detailPurchases}
                columns={[
                  {
                    title: '单号',
                    dataIndex: ['bill', 'billNo'],
                    render: (_v, r) => <Link to={`/purchases/${r.bill.id}`}>{r.bill.billNo}</Link>,
                  },
                  { title: '日期', dataIndex: ['bill', 'date'] },
                  {
                    title: '单据金额',
                    align: 'right',
                    render: (_v, r) => <span className="num">{formatMoney(r.bill.totalAmount)}</span>,
                  },
                  {
                    title: '已付',
                    align: 'right',
                    render: (_v, r) => (
                      <span className="num">{formatMoney(r.bill.totalAmount - r.outstanding)}</span>
                    ),
                  },
                  {
                    title: '未付',
                    align: 'right',
                    render: (_v, r) => (
                      <span className={`num num-strong${r.outstanding > 0 ? ' neg' : ''}`}>
                        {formatMoney(r.outstanding)}
                      </span>
                    ),
                  },
                ]}
              />
            )}

            <h3 className="card-title" style={{ marginBottom: 8 }}>收付款记录</h3>
            {detailPayments.length === 0 ? (
              <div className="cell-hint">暂无收付款记录。</div>
            ) : (
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={detailPayments}
                columns={[
                  { title: '单号', dataIndex: 'billNo' },
                  { title: '日期', dataIndex: 'date' },
                  {
                    title: '类型',
                    dataIndex: 'type',
                    render: (value: PaymentBill['type']) => PAYMENT_TYPE_LABEL[value],
                  },
                  {
                    title: '资金账户',
                    dataIndex: 'account',
                    render: (value: PaymentBill['account']) => FUND_ACCOUNT_LABEL[value],
                  },
                  {
                    title: '金额',
                    dataIndex: 'amount',
                    align: 'right',
                    render: (value: number) => <span className="num">{formatMoney(value)}</span>,
                  },
                  {
                    title: '状态',
                    dataIndex: 'status',
                    render: (value: PaymentBill['status']) =>
                      value === 'posted' ? (
                        <span className="status-tag status-posted">已过账</span>
                      ) : (
                        <span className="status-tag status-void">已作废</span>
                      ),
                  },
                ]}
              />
            )}
          </>
        ) : null}
      </Drawer>
    </div>
  );
}
