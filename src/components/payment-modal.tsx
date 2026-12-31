/**
 * 登记收款 / 付款弹窗：选择往来单位与金额，勾选要核销的单据并分配核销金额。
 * 提交按钮带同步互斥锁 + loading，连续点击只会生成一张收付款单。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Checkbox, DatePicker, Input, Modal, Segmented, Select, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { db } from '../db/schema';
import { purchaseBillOutstanding, saleBillOutstanding } from '../domain/arap';
import { centsToInput, formatMoney, parseYuanToCents } from '../domain/money';
import type {
  FundAccount,
  Partner,
  PaymentBill,
  PaymentType,
  PurchaseBill,
  SalesBill,
} from '../domain/types';
import { paymentService } from '../services/payment-service';
import { todayStr } from '../utils/date';
import { FUND_ACCOUNT_LABEL, PAYMENT_TYPE_LABEL } from '../utils/labels';
import { checkOptionalText, checkPriceInput, LIMITS } from '../utils/validation';
import { FormField } from './form-field';
import { MoneyInput } from './num-input';

interface PaymentModalProps {
  open: boolean;
  defaultType: PaymentType;
  defaultPartnerId?: string;
  onClose: () => void;
  onSuccess: (info: { billNo: string; voucherNo: string; type: PaymentType }) => void;
}

interface OpenBill {
  id: string;
  billNo: string;
  date: string;
  totalAmount: number;
  outstanding: number;
}

function parsePositiveAmount(raw: string): number | null {
  const cents = parseYuanToCents(raw);
  if (cents === null || cents <= 0) return null;
  return cents;
}

function loadOperatorName(): string {
  try {
    return localStorage.getItem('kis-lite:operator') ?? '操作员';
  } catch {
    return '操作员';
  }
}

/** 按顺序把金额分配到已勾选的单据上（不超过各单据未收/未付金额） */
function distribute(
  amountCents: number,
  checkedIds: Set<string>,
  bills: OpenBill[]
): Record<string, string> {
  const next: Record<string, string> = {};
  let remaining = amountCents;
  for (const bill of bills) {
    if (!checkedIds.has(bill.id)) continue;
    const take = Math.min(remaining, bill.outstanding);
    if (take > 0) {
      next[bill.id] = centsToInput(take);
      remaining -= take;
    }
  }
  return next;
}

export function PaymentModal({ open, defaultType, defaultPartnerId, onClose, onSuccess }: PaymentModalProps) {
  const { message } = App.useApp();
  const [type, setType] = useState<PaymentType>(defaultType);
  const [partnerId, setPartnerId] = useState<string>(defaultPartnerId ?? '');
  const [date, setDate] = useState<string>(todayStr());
  const [amountRaw, setAmountRaw] = useState('');
  const [account, setAccount] = useState<FundAccount>('bank');
  const [remark, setRemark] = useState('');
  const [operator, setOperator] = useState(loadOperatorName);
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [partners, setPartners] = useState<Partner[]>([]);
  const [salesBills, setSalesBills] = useState<SalesBill[]>([]);
  const [purchaseBills, setPurchaseBills] = useState<PurchaseBill[]>([]);
  const [payments, setPayments] = useState<PaymentBill[]>([]);
  const [loading, setLoading] = useState(false);

  const busyRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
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

  // 每次打开时重置表单并刷新数据
  useEffect(() => {
    if (!open) return;
    setType(defaultType);
    setPartnerId(defaultPartnerId ?? '');
    setDate(todayStr());
    setAmountRaw('');
    setAccount('bank');
    setRemark('');
    setOperator(loadOperatorName());
    setAllocations({});
    setSubmitted(false);
    void load();
  }, [open, defaultType, defaultPartnerId, load]);

  const partnerOptions = useMemo(
    () =>
      partners
        .filter((p) => {
          const typeOk = type === 'receive' ? p.type !== 'supplier' : p.type !== 'customer';
          return typeOk && (p.isActive || p.id === partnerId);
        })
        .map((p) => ({ value: p.id, label: `${p.code} ${p.name}` })),
    [partners, type, partnerId]
  );

  const openBills = useMemo<OpenBill[]>(() => {
    if (!partnerId) return [];
    if (type === 'receive') {
      return salesBills
        .filter((b) => b.status === 'posted' && b.customerId === partnerId)
        .map((b) => ({
          id: b.id,
          billNo: b.billNo,
          date: b.date,
          totalAmount: b.totalAmount,
          outstanding: saleBillOutstanding(b, payments),
        }))
        .filter((b) => b.outstanding > 0)
        .sort((a, b) => (a.billNo < b.billNo ? -1 : 1));
    }
    return purchaseBills
      .filter((b) => b.status === 'posted' && b.supplierId === partnerId)
      .map((b) => ({
        id: b.id,
        billNo: b.billNo,
        date: b.date,
        totalAmount: b.totalAmount,
        outstanding: purchaseBillOutstanding(b, payments),
      }))
      .filter((b) => b.outstanding > 0)
      .sort((a, b) => (a.billNo < b.billNo ? -1 : 1));
  }, [partnerId, type, salesBills, purchaseBills, payments]);

  const openBillMap = useMemo(() => new Map(openBills.map((b) => [b.id, b])), [openBills]);

  const amountCheck = checkPriceInput(amountRaw);
  const amountCents = amountCheck.value;
  const amountError =
    amountRaw.trim() === ''
      ? submitted
        ? '请输入金额'
        : null
      : (amountCheck.error ?? (amountCents === 0 ? '金额必须大于 0' : null));

  const checkedIds = useMemo(() => Object.keys(allocations), [allocations]);

  const allocState = useMemo(() => {
    let total = 0;
    const billErrors: Record<string, string> = {};
    for (const billId of checkedIds) {
      const bill = openBillMap.get(billId);
      if (!bill) continue;
      const raw = allocations[billId] ?? '';
      const check = checkPriceInput(raw);
      if (raw.trim() === '') {
        billErrors[billId] = '请输入核销金额';
      } else if (check.error) {
        billErrors[billId] = check.error;
      } else if (check.value === 0) {
        billErrors[billId] = '核销金额必须大于 0';
      } else if (check.value !== null && check.value > bill.outstanding) {
        billErrors[billId] = `不能超过未${type === 'receive' ? '收' : '付'}金额 ${formatMoney(bill.outstanding)}`;
      } else if (check.value !== null) {
        total += check.value;
      }
    }
    const diff = (amountCents ?? 0) - total;
    let error: string | null = null;
    if (submitted && checkedIds.length === 0) error = '请至少勾选一张要核销的单据';
    else {
      const firstBillError = Object.values(billErrors)[0];
      if (firstBillError) error = firstBillError;
      else if (checkedIds.length > 0 && amountCents !== null && amountCents > 0 && diff !== 0) {
        error =
          diff > 0
            ? `核销合计 ${formatMoney(total)} 元，比${PAYMENT_TYPE_LABEL[type]}金额少 ${formatMoney(diff)} 元，请调整核销金额`
            : `核销合计 ${formatMoney(total)} 元，超过${PAYMENT_TYPE_LABEL[type]}金额 ${formatMoney(-diff)} 元，请调整核销金额`;
      }
    }
    return { total, diff, billErrors, error };
  }, [checkedIds, allocations, openBillMap, amountCents, type, submitted]);

  const remarkError = checkOptionalText(remark, '备注', LIMITS.remark);
  const operatorError = checkOptionalText(operator, '操作员', LIMITS.operator);

  const handleAmountChange = (value: string) => {
    setAmountRaw(value);
    const cents = parsePositiveAmount(value);
    if (cents !== null) {
      setAllocations((prev) => distribute(cents, new Set(Object.keys(prev)), openBills));
    }
  };

  const handleTypeChange = (value: PaymentType) => {
    setType(value);
    setPartnerId('');
    setAllocations({});
  };

  const handlePartnerChange = (value: string) => {
    setPartnerId(value);
    setAllocations({});
  };

  const toggleBill = (billId: string, checked: boolean) => {
    const bill = openBillMap.get(billId);
    if (!bill) return;
    const next = { ...allocations };
    if (!checked) {
      delete next[billId];
      setAllocations(next);
      return;
    }
    const validAmount = parsePositiveAmount(amountRaw);
    const allocatedOthers = Object.entries(next).reduce((sum, [, raw]) => {
      const check = checkPriceInput(raw);
      return sum + (check.value ?? 0);
    }, 0);
    if (validAmount === null) {
      // 尚未填写金额：默认核销该单全部未收/未付金额，并回填金额
      next[billId] = centsToInput(bill.outstanding);
      const total = Object.values(next).reduce((sum, raw) => sum + (checkPriceInput(raw).value ?? 0), 0);
      setAmountRaw(centsToInput(total));
    } else {
      const remaining = validAmount - allocatedOthers;
      const take = Math.max(0, Math.min(bill.outstanding, remaining));
      next[billId] = centsToInput(take);
    }
    setAllocations(next);
  };

  const handleAllocationChange = (billId: string, raw: string) => {
    setAllocations((prev) => ({ ...prev, [billId]: raw }));
  };

  const handleSubmit = async () => {
    if (busyRef.current) return;
    setSubmitted(true);
    if (!partnerId) {
      message.error(`请选择${type === 'receive' ? '客户' : '供应商'}`);
      return;
    }
    if (amountRaw.trim() === '') {
      message.error('请输入金额');
      return;
    }
    if (amountError || amountCents === null || amountCents <= 0) {
      message.error(amountError ?? '请输入正确的金额');
      return;
    }
    if (checkedIds.length === 0) {
      message.error('请至少勾选一张要核销的单据');
      return;
    }
    if (allocState.error) {
      message.error(allocState.error);
      return;
    }
    if (remarkError) {
      message.error(remarkError);
      return;
    }
    if (operatorError) {
      message.error(operatorError);
      return;
    }
    const allocationPayload = checkedIds.map((billId) => ({
      billId,
      amount: checkPriceInput(allocations[billId] ?? '').value ?? 0,
    }));

    busyRef.current = true;
    setSubmitting(true);
    try {
      const result = await paymentService.post({
        type,
        partnerId,
        date,
        amount: amountCents,
        account,
        allocations: allocationPayload,
        remark,
        operator,
      });
      if (!result.ok) {
        message.error(result.message);
        return;
      }
      onSuccess({ billNo: result.billNo, voucherNo: result.voucherNo, type });
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const columns: ColumnsType<OpenBill> = [
    {
      title: '',
      key: 'check',
      width: 40,
      render: (_value, record) => (
        <Checkbox
          checked={checkedIds.includes(record.id)}
          onChange={(e) => toggleBill(record.id, e.target.checked)}
          aria-label={`核销 ${record.billNo}`}
        />
      ),
    },
    { title: '单号', dataIndex: 'billNo', width: 150 },
    { title: '日期', dataIndex: 'date', width: 100 },
    {
      title: '单据金额',
      dataIndex: 'totalAmount',
      width: 100,
      align: 'right',
      render: (value: number) => <span className="num">{formatMoney(value)}</span>,
    },
    {
      title: type === 'receive' ? '未收金额' : '未付金额',
      dataIndex: 'outstanding',
      width: 100,
      align: 'right',
      render: (value: number) => <span className="num num-strong">{formatMoney(value)}</span>,
    },
    {
      title: '本次核销金额（元）',
      key: 'alloc',
      width: 150,
      render: (_value, record) => {
        const checked = checkedIds.includes(record.id);
        return (
          <>
            <MoneyInput
              value={allocations[record.id] ?? ''}
              onChange={(raw) => handleAllocationChange(record.id, raw)}
              disabled={!checked || submitting}
              error={allocState.billErrors[record.id] ?? null}
              size="small"
              placeholder={checked ? '0.00' : '勾选后填写'}
              ariaLabel={`${record.billNo} 核销金额`}
            />
            {checked && allocState.billErrors[record.id] ? (
              <div className="field-error">{allocState.billErrors[record.id]}</div>
            ) : null}
          </>
        );
      },
    },
  ];

  return (
    <Modal
      title={`登记${PAYMENT_TYPE_LABEL[type]}`}
      open={open}
      width={780}
      onOk={handleSubmit}
      onCancel={() => {
        if (!submitting) onClose();
      }}
      okText={submitting ? '提交中…' : `确认${PAYMENT_TYPE_LABEL[type]}`}
      cancelText="取消"
      confirmLoading={submitting}
      destroyOnClose
    >
      <div style={{ marginTop: 8, marginBottom: 14 }}>
        <Segmented<PaymentType>
          block
          value={type}
          onChange={handleTypeChange}
          options={[
            { value: 'receive', label: '收款（客户还货款）' },
            { value: 'pay', label: '付款（付供应商货款）' },
          ]}
        />
      </div>
      <div className="form-grid">
        <FormField
          label={type === 'receive' ? '客户' : '供应商'}
          required
          error={submitted && !partnerId ? `请选择${type === 'receive' ? '客户' : '供应商'}` : null}
        >
          <Select
            showSearch
            optionFilterProp="label"
            placeholder={type === 'receive' ? '选择客户' : '选择供应商'}
            value={partnerId || undefined}
            options={partnerOptions}
            onChange={handlePartnerChange}
            status={submitted && !partnerId ? 'error' : undefined}
            notFoundContent="没有符合条件的往来单位"
          />
        </FormField>
        <FormField label="日期" required>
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
        <FormField label={`${PAYMENT_TYPE_LABEL[type]}金额（元）`} required error={amountError}>
          <MoneyInput
            value={amountRaw}
            onChange={handleAmountChange}
            error={amountError}
            placeholder="0.00"
            disabled={submitting}
            ariaLabel="收付款金额"
          />
        </FormField>
        <FormField label="资金账户" required hint="收款记入借方，付款记入贷方">
          <Select
            value={account}
            onChange={(value: FundAccount) => setAccount(value)}
            options={[
              { value: 'bank', label: FUND_ACCOUNT_LABEL.bank },
              { value: 'cash', label: FUND_ACCOUNT_LABEL.cash },
            ]}
          />
        </FormField>
        <FormField label="备注" error={remarkError} hint={`${remark.length}/${LIMITS.remark}`} className="span-2">
          <Input
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            placeholder="选填，如转账流水号"
            disabled={submitting}
          />
        </FormField>
        <FormField label="操作员" error={operatorError}>
          <Input value={operator} onChange={(e) => setOperator(e.target.value)} disabled={submitting} />
        </FormField>
        <div />
      </div>

      <div style={{ marginTop: 16 }}>
        <div className="card-title" style={{ fontSize: 14, marginBottom: 4 }}>
          核销单据
        </div>
        <div className="cell-hint" style={{ marginBottom: 8 }}>
          {type === 'receive'
            ? '勾选该客户已过账的销售单，填写本次收回的金额（合计须等于收款金额）'
            : '勾选该供应商已过账的采购单，填写本次支付的金额（合计须等于付款金额）'}
        </div>
        {!partnerId ? (
          <div className="cell-hint">请先选择{type === 'receive' ? '客户' : '供应商'}，再勾选要核销的单据。</div>
        ) : openBills.length === 0 && !loading ? (
          <div className="cell-hint">
            该单位暂无未{type === 'receive' ? '收' : '付'}的已过账单据，无法核销。
          </div>
        ) : (
          <Table<OpenBill>
            className="items-table"
            rowKey="id"
            loading={loading}
            columns={columns}
            dataSource={openBills}
            pagination={false}
            size="small"
            bordered
          />
        )}
        {checkedIds.length > 0 ? (
          <div className="voucher-lines-foot" style={{ marginTop: 10, border: '1px solid #E5E7EB', borderRadius: 6 }}>
            <span>
              核销合计<strong>{formatMoney(allocState.total)}</strong>
            </span>
            <span>
              {PAYMENT_TYPE_LABEL[type]}金额<strong>{formatMoney(amountCents ?? 0)}</strong>
            </span>
            <span className={allocState.diff !== 0 ? 'neg' : ''}>
              差额<strong style={{ color: 'inherit' }}>{formatMoney(allocState.diff)}</strong>
            </span>
          </div>
        ) : null}
        {allocState.error ? (
          <div className="field-error" role="alert" style={{ marginTop: 8 }}>
            {allocState.error}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
