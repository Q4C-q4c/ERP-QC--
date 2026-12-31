/**
 * 采购入库单 / 销售出库单共用的单据编辑器。
 * 负责表单展示、行内校验与调用服务层；所有金额与成本计算都来自 domain/ 与服务返回值。
 * 状态说明：draft 可编辑（保存草稿 / 过账）；posted 只读（可作废）；void 只读。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, App, Button, DatePicker, Input, Modal, Select, Skeleton, Table, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ArrowLeftOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { db } from '../db/schema';
import type {
  BillStatus,
  Partner,
  Product,
  PurchaseBill,
  SalesBill,
  Stock,
  Warehouse,
} from '../domain/types';
import {
  centsToInput,
  formatMoney,
  formatQty,
  lineAmount,
  milliToQty,
  qtyToInput,
  qtyToMilli,
} from '../domain/money';
import { stockKey } from '../domain/stock';
import { purchaseService } from '../services/purchase-service';
import { salesService } from '../services/sales-service';
import { useAppStore } from '../store/app-store';
import { todayStr } from '../utils/date';
import { newId } from '../utils/id';
import { checkPriceInput, checkQtyInput, LIMITS, type FieldParse } from '../utils/validation';
import { EmptyState } from './empty-state';
import { FormField } from './form-field';
import { MoneyInput, QtyInput } from './num-input';
import { PageHeader } from './page-header';
import { BillStatusTag } from './status-tag';

export type BillKind = 'purchase' | 'sales';

const OPERATOR_KEY = 'kis-lite:operator';

interface EditRow {
  key: string;
  productId?: string;
  qtyRaw: string;
  priceRaw: string;
}

interface RowView extends EditRow {
  index: number;
  product?: Product;
  qtyCheck: FieldParse;
  priceCheck: FieldParse;
  qtyError: string | null;
  priceError: string | null;
  productError: string | null;
  amount: number | null;
  stockQty: number;
  overStock: boolean;
  valid: boolean;
}

interface BillMeta {
  postedAt?: string;
  voidedAt?: string;
  voidReason?: string;
  totalCost?: number;
}

function emptyRow(): EditRow {
  return { key: newId(), productId: undefined, qtyRaw: '', priceRaw: '' };
}

function loadOperator(): string {
  try {
    return localStorage.getItem(OPERATOR_KEY) ?? '操作员';
  } catch {
    return '操作员';
  }
}

function saveOperator(name: string): void {
  try {
    localStorage.setItem(OPERATOR_KEY, name.trim());
  } catch {
    // 忽略本地存储写入失败
  }
}

export function BillEditor({ kind }: { kind: BillKind }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const setStoreDirty = useAppStore((s) => s.setDirty);

  const listPath = kind === 'purchase' ? '/purchases' : '/sales';
  const docName = kind === 'purchase' ? '采购入库单' : '销售出库单';
  const partnerLabel = kind === 'purchase' ? '供应商' : '客户';

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);
  const [voiding, setVoiding] = useState(false);

  const [billId, setBillId] = useState<string | undefined>(undefined);
  const [billNo, setBillNo] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<BillStatus>('draft');
  const [meta, setMeta] = useState<BillMeta>({});

  const [date, setDate] = useState(todayStr());
  const [partnerId, setPartnerId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [remark, setRemark] = useState('');
  const [operator, setOperator] = useState(loadOperator);
  const [rows, setRows] = useState<EditRow[]>([emptyRow()]);
  const [showErrors, setShowErrors] = useState(false);
  const [dirty, setDirty] = useState(false);

  const [products, setProducts] = useState<Product[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [stocks, setStocks] = useState<Record<string, Stock>>({});

  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);

  // 同步互斥锁：快速双击「过账」时只允许一次提交
  const busyRef = useRef(false);

  const applyBill = (bill: PurchaseBill | SalesBill) => {
    setBillId(bill.id);
    setBillNo(bill.billNo);
    setStatus(bill.status);
    setDate(bill.date);
    setWarehouseId(bill.warehouseId);
    setRemark(bill.remark ?? '');
    setOperator(bill.operator || '操作员');
    setPartnerId('supplierId' in bill ? bill.supplierId : bill.customerId);
    setRows(
      bill.items.map((it) => ({
        key: newId(),
        productId: it.productId,
        qtyRaw: qtyToInput(it.qty),
        priceRaw: centsToInput(it.price),
      }))
    );
    setMeta({
      postedAt: bill.postedAt,
      voidedAt: bill.voidedAt,
      voidReason: bill.voidReason,
      totalCost: 'totalCost' in bill ? bill.totalCost : undefined,
    });
    setShowErrors(false);
  };

  const reloadBill = async (targetId: string): Promise<void> => {
    const bill = kind === 'purchase' ? await db.purchaseBills.get(targetId) : await db.salesBills.get(targetId);
    if (bill) applyBill(bill);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    void (async () => {
      const [productList, partnerList, warehouseList, stockList] = await Promise.all([
        db.products.toArray(),
        db.partners.toArray(),
        db.warehouses.toArray(),
        db.stocks.toArray(),
      ]);
      if (cancelled) return;
      setProducts(productList);
      setPartners(partnerList);
      setWarehouses(warehouseList);
      const stockMap: Record<string, Stock> = {};
      for (const s of stockList) stockMap[s.id] = s;
      setStocks(stockMap);

      if (id) {
        const bill = kind === 'purchase' ? await db.purchaseBills.get(id) : await db.salesBills.get(id);
        if (cancelled) return;
        if (!bill) {
          setNotFound(true);
          setLoading(false);
          return;
        }
        applyBill(bill);
      } else {
        const defaultWarehouse = warehouseList.find((w) => w.isDefault)?.id ?? warehouseList[0]?.id ?? '';
        setBillId(undefined);
        setBillNo(undefined);
        setStatus('draft');
        setMeta({});
        setDate(todayStr());
        setPartnerId('');
        setWarehouseId(defaultWarehouse);
        setRemark('');
        setOperator(loadOperator());
        setRows([emptyRow()]);
        setShowErrors(false);
      }
      setDirty(false);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, kind]);

  // 离开页面时清除全局未保存标记
  useEffect(
    () => () => {
      setStoreDirty(false);
    },
    [setStoreDirty]
  );

  // 刷新 / 关闭标签页前提示未保存
  useEffect(() => {
    if (!dirty) return undefined;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const markDirty = () => {
    if (status !== 'draft') return;
    setDirty(true);
    setStoreDirty(true);
  };

  const readOnly = status !== 'draft';

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const rowViews: RowView[] = useMemo(
    () =>
      rows.map((row, index) => {
        const product = row.productId ? productMap.get(row.productId) : undefined;
        const qtyCheck = checkQtyInput(row.qtyRaw);
        const priceCheck = checkPriceInput(row.priceRaw);
        const isEmptyRow = !row.productId && row.qtyRaw.trim() === '' && row.priceRaw.trim() === '';
        const qtyError = row.qtyRaw.trim() === '' ? (showErrors ? '请输入数量' : null) : qtyCheck.error;
        const priceError = row.priceRaw.trim() === '' ? (showErrors ? '请输入单价' : null) : priceCheck.error;
        const productError = row.productId
          ? null
          : showErrors
            ? isEmptyRow
              ? '空明细行：请选择商品或删除该行'
              : '请选择商品'
            : null;
        const amount =
          qtyCheck.value !== null && qtyCheck.value > 0 && priceCheck.value !== null
            ? lineAmount(qtyCheck.value, priceCheck.value)
            : null;
        const stockQty = product ? (stocks[stockKey(product.id, warehouseId)]?.qty ?? 0) : 0;
        const overStock =
          kind === 'sales' && Boolean(product) && qtyCheck.value !== null && qtyCheck.value > stockQty;
        const valid =
          Boolean(row.productId) && qtyCheck.error === null && priceCheck.error === null;
        return {
          ...row,
          index,
          product,
          qtyCheck,
          priceCheck,
          qtyError,
          priceError,
          productError,
          amount,
          stockQty,
          overStock,
          valid,
        };
      }),
    [rows, productMap, stocks, warehouseId, kind, showErrors]
  );

  const totals = useMemo(() => {
    let qtyMilli = 0;
    let amount = 0;
    for (const r of rowViews) {
      if (r.qtyCheck.value !== null && r.qtyCheck.value > 0) qtyMilli += qtyToMilli(r.qtyCheck.value);
      if (r.amount !== null) amount += r.amount;
    }
    return { totalQty: milliToQty(qtyMilli), totalAmount: amount };
  }, [rowViews]);

  const partnerError = !partnerId && showErrors ? `请选择${partnerLabel}` : null;
  const remarkError =
    remark.trim().length > LIMITS.billRemark ? `备注不超过 ${LIMITS.billRemark} 字` : null;
  const operatorError =
    operator.trim().length > LIMITS.operator ? `操作员不超过 ${LIMITS.operator} 字` : null;

  const invalidReason = useMemo(() => {
    if (!partnerId) return `请先选择${partnerLabel}`;
    if (!warehouseId) return '请选择仓库';
    if (!date) return '请选择单据日期';
    if (rows.length === 0) return '请至少添加一行明细';
    const badRow = rowViews.findIndex((r) => !r.valid);
    if (badRow >= 0) return `第 ${badRow + 1} 行明细未填写完整或格式有误`;
    if (remarkError) return remarkError;
    if (operatorError) return operatorError;
    return null;
  }, [partnerId, partnerLabel, warehouseId, date, rows.length, rowViews, remarkError, operatorError]);

  /** 校验表单并展开所有行内错误提示；返回是否可提交 */
  const validateForm = (): boolean => {
    setShowErrors(true);
    if (!partnerId) {
      message.error(`请选择${partnerLabel}`);
      return false;
    }
    if (!warehouseId) {
      message.error('请选择仓库');
      return false;
    }
    if (rows.length === 0) {
      message.error('请至少添加一行明细');
      return false;
    }
    if (rowViews.some((r) => !r.valid)) {
      message.error('存在未填写完整或格式有误的明细行，请查看标红提示');
      return false;
    }
    if (remarkError) {
      message.error(remarkError);
      return false;
    }
    if (operatorError) {
      message.error(operatorError);
      return false;
    }
    return true;
  };

  const partnerOptions = useMemo(
    () =>
      partners
        .filter((p) => {
          const typeOk = kind === 'purchase' ? p.type !== 'customer' : p.type !== 'supplier';
          const usable = p.isActive || p.id === partnerId;
          return typeOk && usable;
        })
        .map((p) => ({ value: p.id, label: `${p.code} ${p.name}` })),
    [partners, kind, partnerId]
  );

  const productOptions = useMemo(() => {
    const usedIds = new Set(rows.map((r) => r.productId).filter((v): v is string => Boolean(v)));
    return products
      .filter((p) => p.isActive || usedIds.has(p.id))
      .map((p) => ({
        value: p.id,
        label: `${p.code} ${p.name}${p.spec ? ` · ${p.spec}` : ''}`,
      }));
  }, [products, rows]);

  const warehouseOptions = useMemo(
    () => warehouses.map((w) => ({ value: w.id, label: w.name })),
    [warehouses]
  );

  const updateRow = (key: string, patch: Partial<EditRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    markDirty();
  };

  const handleProductChange = (key: string, productId: string | undefined) => {
    const product = productId ? productMap.get(productId) : undefined;
    const refPrice = product ? (kind === 'purchase' ? product.purchasePrice : product.salePrice) : undefined;
    updateRow(key, {
      productId,
      priceRaw: refPrice !== undefined ? centsToInput(refPrice) : '',
    });
  };

  const addRow = () => {
    setRows((prev) => [...prev, emptyRow()]);
    markDirty();
  };

  const removeRow = (key: string) => {
    setRows((prev) => prev.filter((r) => r.key !== key));
    markDirty();
  };

  const buildItems = () =>
    rows.map((r) => {
      const qtyCheck = checkQtyInput(r.qtyRaw);
      const priceCheck = checkPriceInput(r.priceRaw);
      return {
        productId: r.productId ?? '',
        qty: qtyCheck.value ?? 0,
        price: priceCheck.value ?? 0,
      };
    });

  const persistDraft = async (): Promise<
    { ok: true; id: string; billNo: string } | { ok: false; message: string }
  > => {
    const items = buildItems();
    const result =
      kind === 'purchase'
        ? await purchaseService.saveDraft({
            id: billId,
            date,
            supplierId: partnerId,
            warehouseId,
            remark,
            operator,
            items,
          })
        : await salesService.saveDraft({
            id: billId,
            date,
            customerId: partnerId,
            warehouseId,
            remark,
            operator,
            items,
          });
    if (!result.ok) return { ok: false, message: result.message };
    return { ok: true, id: result.id, billNo: result.billNo };
  };

  const handleSaveDraft = async () => {
    if (busyRef.current) return;
    if (!validateForm()) return;
    busyRef.current = true;
    setSaving(true);
    try {
      const result = await persistDraft();
      if (!result.ok) {
        message.error(result.message);
        return;
      }
      saveOperator(operator);
      setDirty(false);
      setStoreDirty(false);
      message.success(`草稿已保存：${result.billNo}`);
      if (!billId) {
        navigate(`${listPath}/${result.id}`, { replace: true });
      } else {
        await reloadBill(result.id);
      }
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const handlePost = async () => {
    if (busyRef.current) return;
    if (!validateForm()) return;
    busyRef.current = true;
    setPosting(true);
    try {
      let targetId = billId;
      // 新单或内容有改动时先保存草稿，保证过账的是最新内容
      if (!targetId || dirty) {
        const saved = await persistDraft();
        if (!saved.ok) {
          message.error(saved.message);
          return;
        }
        targetId = saved.id;
      }

      const postResult =
        kind === 'purchase'
          ? await purchaseService.post(targetId)
          : await salesService.post(targetId);

      if (!postResult.ok) {
        // 过账失败：新单已保存为草稿，跳到单据地址保持草稿状态；已有单据刷新为最新草稿内容
        setDirty(false);
        setStoreDirty(false);
        if (!billId) {
          navigate(`${listPath}/${targetId}`, { replace: true });
        } else {
          await reloadBill(targetId);
        }
        if (postResult.code === 'E-STOCK-NEG') {
          modal.error({
            title: '库存不足，无法过账',
            content: (
              <div>
                <div>{postResult.message}</div>
                <div className="cell-hint" style={{ marginTop: 8 }}>
                  单据已保留为草稿，库存未发生变化。请减少出库数量，或先采购入库后再过账。
                </div>
              </div>
            ),
            okText: '知道了',
          });
        } else {
          message.error(postResult.message);
        }
        return;
      }

      saveOperator(operator);
      setDirty(false);
      setStoreDirty(false);
      const voucherNos = 'voucherNos' in postResult ? postResult.voucherNos : [postResult.voucherNo];
      const voucherText = `凭证 ${voucherNos.join('、')}`;
      message.success(`过账成功：${postResult.bill.billNo}，已生成${voucherText}`);
      if (!billId) {
        navigate(`${listPath}/${targetId}`, { replace: true });
      } else {
        await reloadBill(targetId);
      }
    } finally {
      busyRef.current = false;
      setPosting(false);
    }
  };

  const handleBack = () => {
    if (dirty) {
      modal.confirm({
        title: '放弃未保存的修改？',
        content: '当前单据有未保存的修改，离开后将丢失。',
        okText: '放弃并离开',
        cancelText: '继续编辑',
        okButtonProps: { danger: true },
        onOk: () => {
          setDirty(false);
          setStoreDirty(false);
          navigate(listPath);
        },
      });
      return;
    }
    navigate(listPath);
  };

  const handleVoid = async () => {
    if (!billId || busyRef.current) return;
    const reason = voidReason.trim();
    if (!reason) {
      setVoidError('请填写作废原因');
      return;
    }
    if (reason.length > LIMITS.remark) {
      setVoidError(`作废原因不超过 ${LIMITS.remark} 字`);
      return;
    }
    busyRef.current = true;
    setVoiding(true);
    setVoidError(null);
    try {
      const result =
        kind === 'purchase'
          ? await purchaseService.void(billId, reason)
          : await salesService.void(billId, reason);
      if (!result.ok) {
        setVoidError(result.message);
        return;
      }
      message.success(`已作废 ${result.bill.billNo}，红字冲销凭证已生成`);
      setVoidOpen(false);
      setVoidReason('');
      await reloadBill(billId);
    } finally {
      busyRef.current = false;
      setVoiding(false);
    }
  };

  const columns: ColumnsType<RowView> = [
    {
      title: '商品',
      key: 'product',
      width: 300,
      render: (_value, record) => (
        <>
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="搜索商品编码 / 名称"
            value={record.productId}
            options={productOptions}
            onChange={(value: string) => handleProductChange(record.key, value)}
            disabled={readOnly}
            status={record.productError ? 'error' : undefined}
            style={{ width: '100%' }}
            notFoundContent="没有匹配的商品，请先到商品管理新增"
            aria-label={`第 ${record.index + 1} 行商品`}
          />
          {record.productError ? <div className="field-error">{record.productError}</div> : null}
        </>
      ),
    },
    {
      title: '规格 / 单位',
      key: 'spec',
      width: 120,
      render: (_value, record) =>
        record.product ? (
          <div className="cell-hint" style={{ marginTop: 6 }}>
            {record.product.spec || '—'} / {record.product.unit}
          </div>
        ) : (
          <span className="muted">—</span>
        ),
    },
    ...(kind === 'sales'
      ? [
          {
            title: '当前库存',
            key: 'stock',
            width: 100,
            align: 'right' as const,
            render: (_value: unknown, record: RowView) =>
              record.product ? (
                <>
                  <div className="amount-cell">{formatQty(record.stockQty)}</div>
                  {record.overStock ? <div className="cell-hint warn">超出当前库存</div> : null}
                </>
              ) : (
                <span className="muted">—</span>
              ),
          },
        ]
      : []),
    {
      title: '数量',
      key: 'qty',
      width: 130,
      render: (_value, record) => (
        <>
          <QtyInput
            value={record.qtyRaw}
            onChange={(value) => updateRow(record.key, { qtyRaw: value })}
            error={record.qtyError}
            disabled={readOnly}
            size="small"
            placeholder="0"
            ariaLabel={`第 ${record.index + 1} 行数量`}
          />
          {record.qtyError ? <div className="field-error">{record.qtyError}</div> : null}
        </>
      ),
    },
    {
      title: '单价（元）',
      key: 'price',
      width: 130,
      render: (_value, record) => (
        <>
          <MoneyInput
            value={record.priceRaw}
            onChange={(value) => updateRow(record.key, { priceRaw: value })}
            error={record.priceError}
            disabled={readOnly}
            size="small"
            placeholder="0.00"
            ariaLabel={`第 ${record.index + 1} 行单价`}
          />
          {record.priceError ? <div className="field-error">{record.priceError}</div> : null}
        </>
      ),
    },
    {
      title: '金额（元）',
      key: 'amount',
      width: 120,
      align: 'right' as const,
      render: (_value, record) =>
        record.amount !== null ? (
          <div className="amount-cell">{formatMoney(record.amount)}</div>
        ) : (
          <div className="amount-cell muted">—</div>
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: 60,
      align: 'center' as const,
      render: (_value, record) => (
        <Button
          type="text"
          danger
          size="small"
          icon={<DeleteOutlined />}
          disabled={readOnly}
          onClick={() => removeRow(record.key)}
          aria-label={`删除第 ${record.index + 1} 行`}
        />
      ),
    },
  ];

  if (loading) {
    return (
      <div className="card card-pad">
        <Skeleton active paragraph={{ rows: 8 }} />
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="card">
        <EmptyState
          title="单据不存在"
          description="该单据可能已被清空或重置，请返回列表查看现有单据。"
          action={
            <Button type="primary" onClick={() => navigate(listPath)}>
              返回列表
            </Button>
          }
        />
      </div>
    );
  }

  const postedGrossProfit =
    kind === 'sales' && meta.totalCost !== undefined ? totals.totalAmount - meta.totalCost : null;

  return (
    <div>
      <PageHeader
        title={
          <span>
            {docName} <span className="muted" style={{ fontWeight: 400 }}>{billNo ?? '（未保存）'}</span>
          </span>
        }
        description={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <BillStatusTag status={status} />
            <span>
              {status === 'draft'
                ? '草稿状态可修改，过账后自动更新库存、往来并生成凭证'
                : status === 'posted'
                  ? `已于 ${meta.postedAt ? dayjs(meta.postedAt).format('YYYY-MM-DD HH:mm') : '—'} 过账，自动凭证已生成`
                  : '已作废，库存与往来已冲回，红字凭证已生成'}
            </span>
          </span>
        }
        extra={
          <>
            <Button icon={<ArrowLeftOutlined />} onClick={handleBack}>
              返回列表
            </Button>
            {status === 'posted' ? (
              <Button danger onClick={() => setVoidOpen(true)}>
                作废
              </Button>
            ) : null}
          </>
        }
      />

      {status === 'void' ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message={`单据已作废${meta.voidedAt ? `（${dayjs(meta.voidedAt).format('YYYY-MM-DD HH:mm')}）` : ''}`}
          description={`作废原因：${meta.voidReason || '未填写'}。库存与往来余额已冲回，原凭证已标记为已冲销。`}
        />
      ) : null}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-pad">
          <div className="bill-head-grid">
            <FormField label={partnerLabel} required error={partnerError}>
              <Select
                showSearch
                optionFilterProp="label"
                placeholder={`请选择${partnerLabel}`}
                value={partnerId || undefined}
                options={partnerOptions}
                onChange={(value: string) => {
                  setPartnerId(value);
                  markDirty();
                }}
                disabled={readOnly}
                status={partnerError ? 'error' : undefined}
                notFoundContent={`暂无可用${partnerLabel}，请先到往来单位新增`}
              />
            </FormField>
            <FormField label="单据日期" required>
              <DatePicker
                value={date ? dayjs(date) : null}
                format="YYYY-MM-DD"
                allowClear={false}
                disabled={readOnly}
                style={{ width: '100%' }}
                onChange={(value) => {
                  if (value) {
                    setDate(value.format('YYYY-MM-DD'));
                    markDirty();
                  }
                }}
              />
            </FormField>
            <FormField label="仓库" required>
              <Select
                value={warehouseId || undefined}
                options={warehouseOptions}
                onChange={(value: string) => {
                  setWarehouseId(value);
                  markDirty();
                }}
                disabled={readOnly}
              />
            </FormField>
            <FormField label="操作员" error={operatorError}>
              <Input
                value={operator}
                disabled={readOnly}
                maxLength={LIMITS.operator + 10}
                onChange={(e) => {
                  setOperator(e.target.value);
                  markDirty();
                }}
                placeholder="制单人姓名"
              />
            </FormField>
            <FormField
              label="备注"
              className="span-2"
              error={remarkError}
              hint={`${remark.length}/${LIMITS.billRemark}`}
            >
              <Input
                value={remark}
                disabled={readOnly}
                onChange={(e) => {
                  setRemark(e.target.value);
                  markDirty();
                }}
                placeholder="选填，如批次、送货单号等"
              />
            </FormField>
          </div>
        </div>
      </div>

      <div className="card table-card">
        <div className="card-head">
          <div>
            <h3 className="card-title">商品明细</h3>
            <div className="card-sub">
              {kind === 'sales'
                ? '过账时按移动加权平均结转成本，库存不足会整单拦截'
                : '过账后按单价增加库存金额并重算移动加权平均单价'}
            </div>
          </div>
          {!readOnly ? (
            <Button icon={<PlusOutlined />} onClick={addRow}>
              添加明细行
            </Button>
          ) : null}
        </div>
        <Table<RowView>
          className="items-table"
          columns={columns}
          dataSource={rowViews}
          pagination={false}
          size="small"
          bordered
          locale={{
            emptyText: (
              <EmptyState
                title="还没有明细行"
                description="点击右上角「添加明细行」开始录入商品。"
              />
            ),
          }}
        />
        <div className="bill-footer">
          <div className="bill-totals">
            <span>
              <span className="bill-total-label">合计数量</span>
              <span className="bill-total-value">{formatQty(totals.totalQty)}</span>
            </span>
            <span>
              <span className="bill-total-label">合计金额</span>
              <span className="bill-total-value">{formatMoney(totals.totalAmount)}</span>
            </span>
            {kind === 'sales' && status === 'posted' && meta.totalCost !== undefined ? (
              <>
                <span>
                  <span className="bill-total-label">成本合计</span>
                  <span className="bill-total-value">{formatMoney(meta.totalCost)}</span>
                </span>
                <span>
                  <span className="bill-total-label">毛利</span>
                  <span className={`bill-total-value${(postedGrossProfit ?? 0) < 0 ? ' neg' : ''}`}>
                    {formatMoney(postedGrossProfit ?? 0)}
                  </span>
                </span>
              </>
            ) : null}
          </div>
          {!readOnly ? (
            <div className="page-actions">
              <Button onClick={handleSaveDraft} loading={saving} disabled={posting}>
                保存草稿
              </Button>
              <Tooltip title={invalidReason ?? ''}>
                <span>
                  <Button
                    type="primary"
                    onClick={handlePost}
                    loading={posting}
                    disabled={Boolean(invalidReason) || saving}
                  >
                    {posting ? '过账中…' : '过账'}
                  </Button>
                </span>
              </Tooltip>
            </div>
          ) : null}
        </div>
      </div>

      <Modal
        title={`作废${docName}`}
        open={voidOpen}
        onCancel={() => {
          if (voiding) return;
          setVoidOpen(false);
          setVoidError(null);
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
          placeholder="例如：录错单价，重新开单"
          status={voidError ? 'error' : undefined}
          aria-label="作废原因"
        />
        {voidError ? <div className="field-error" style={{ marginTop: 6 }}>{voidError}</div> : null}
      </Modal>
    </div>
  );
}
