import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { App, Button, Input, Modal, Select, Switch, Table, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { db } from '../../db/schema';
import { formatMoney, formatQty, centsToInput, qtyToInput } from '../../domain/money';
import type { Product, Stock } from '../../domain/types';
import { saveProduct, setProductActive } from '../../services/master-service';
import { PageHeader } from '../../components/page-header';
import { EmptyState } from '../../components/empty-state';
import { FormField } from '../../components/form-field';
import { MoneyInput, QtyInput } from '../../components/num-input';
import {
  checkOptionalPriceInput,
  checkOptionalQtyInput,
  checkOptionalText,
  checkRequiredText,
  LIMITS,
} from '../../utils/validation';

interface ProductForm {
  id?: string;
  code: string;
  name: string;
  spec: string;
  unit: string;
  category: string;
  purchasePrice: string;
  salePrice: string;
  safetyStock: string;
  remark: string;
  isActive: boolean;
}

const EMPTY_FORM: ProductForm = {
  code: '',
  name: '',
  spec: '',
  unit: '个',
  category: '',
  purchasePrice: '',
  salePrice: '',
  safetyStock: '',
  remark: '',
  isActive: true,
};

type FormErrors = Partial<Record<keyof ProductForm, string>>;

function toForm(product: Product): ProductForm {
  const cents = (v: number | undefined) => (v === undefined ? '' : centsToInput(v));
  return {
    id: product.id,
    code: product.code,
    name: product.name,
    spec: product.spec ?? '',
    unit: product.unit,
    category: product.category ?? '',
    purchasePrice: cents(product.purchasePrice),
    salePrice: cents(product.salePrice),
    safetyStock: product.safetyStock ? qtyToInput(product.safetyStock) : '',
    remark: product.remark ?? '',
    isActive: product.isActive,
  };
}

/** 校验商品表单；showRequired 为 false 时未填写的必填项暂不标红（避免一打开就满屏红字） */
function validateProductForm(form: ProductForm, showRequired: boolean, allProducts: Product[]): FormErrors {
  const errors: FormErrors = {};
  const required = (raw: string, label: string, max: number) => {
    const msg = checkRequiredText(raw, label, max);
    if (!msg) return null;
    return raw.trim() === '' && !showRequired ? null : msg;
  };
  const codeError = required(form.code, '商品编码', LIMITS.productCode);
  if (codeError) errors.code = codeError;
  else if (form.code.trim()) {
    const dup = allProducts.find(
      (p) => p.code.toLowerCase() === form.code.trim().toLowerCase() && p.id !== form.id
    );
    if (dup) errors.code = `商品编码已存在（${dup.name}），请更换`;
  }
  const nameError = required(form.name, '商品名称', LIMITS.productName);
  if (nameError) errors.name = nameError;
  const unitError = required(form.unit, '计量单位', LIMITS.unit);
  if (unitError) errors.unit = unitError;

  const specError = checkOptionalText(form.spec, '规格', LIMITS.productSpec);
  if (specError) errors.spec = specError;
  const categoryError = checkOptionalText(form.category, '分类', LIMITS.category);
  if (categoryError) errors.category = categoryError;
  const remarkError = checkOptionalText(form.remark, '备注', LIMITS.remark);
  if (remarkError) errors.remark = remarkError;

  const purchaseCheck = checkOptionalPriceInput(form.purchasePrice);
  if (purchaseCheck.error) errors.purchasePrice = purchaseCheck.error;
  const saleCheck = checkOptionalPriceInput(form.salePrice);
  if (saleCheck.error) errors.salePrice = saleCheck.error;
  const stockCheck = checkOptionalQtyInput(form.safetyStock);
  if (stockCheck.error) errors.safetyStock = stockCheck.error;
  return errors;
}

export default function ProductsPage() {
  const { message } = App.useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') ?? '';
  const category = searchParams.get('category') ?? '';
  const pageParam = Number(searchParams.get('page') ?? '1');
  const page = Number.isFinite(pageParam) && pageParam >= 1 ? Math.floor(pageParam) : 1;
  const sizeParam = Number(searchParams.get('size') ?? '20');
  const size = [20, 50, 100].includes(sizeParam) ? sizeParam : 20;

  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<Product[]>([]);
  const [stocks, setStocks] = useState<Stock[]>([]);
  const [keyword, setKeyword] = useState(q);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [productRows, stockRows] = await Promise.all([db.products.toArray(), db.stocks.toArray()]);
    productRows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    setProducts(productRows);
    setStocks(stockRows);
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

  const stockByProduct = useMemo(() => {
    const map = new Map<string, { qty: number; amount: number }>();
    for (const s of stocks) {
      const prev = map.get(s.productId) ?? { qty: 0, amount: 0 };
      map.set(s.productId, { qty: prev.qty + s.qty, amount: prev.amount + s.amount });
    }
    return map;
  }, [stocks]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter((c): c is string => Boolean(c)))).sort(),
    [products]
  );

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return products.filter((p) => {
      if (category === '__none__') {
        if (p.category) return false;
      } else if (category && p.category !== category) {
        return false;
      }
      if (!kw) return true;
      return (
        p.code.toLowerCase().includes(kw) ||
        p.name.toLowerCase().includes(kw) ||
        (p.spec ?? '').toLowerCase().includes(kw)
      );
    });
  }, [products, q, category]);

  const lowStockCount = useMemo(
    () =>
      products.filter((p) => {
        if (!p.isActive || !p.safetyStock) return false;
        const stockQty = stockByProduct.get(p.id)?.qty ?? 0;
        return stockQty < p.safetyStock;
      }).length,
    [products, stockByProduct]
  );

  const errors = useMemo(
    () => validateProductForm(form, submitted, products),
    [form, submitted, products]
  );
  const hasErrors = Object.keys(errors).length > 0;

  const openCreate = () => {
    setForm({ ...EMPTY_FORM });
    setSubmitted(false);
    setModalOpen(true);
  };

  const openEdit = (product: Product) => {
    setForm(toForm(product));
    setSubmitted(false);
    setModalOpen(true);
  };

  const patchForm = (patch: Partial<ProductForm>) => setForm((prev) => ({ ...prev, ...patch }));

  const handleSubmit = async () => {
    if (saving) return;
    setSubmitted(true);
    const currentErrors = validateProductForm(form, true, products);
    if (Object.keys(currentErrors).length > 0) {
      message.error('请先修正标红的内容');
      return;
    }
    const purchase = checkOptionalPriceInput(form.purchasePrice);
    const sale = checkOptionalPriceInput(form.salePrice);
    const safety = checkOptionalQtyInput(form.safetyStock);
    setSaving(true);
    try {
      const result = await saveProduct({
        id: form.id,
        code: form.code,
        name: form.name,
        spec: form.spec,
        unit: form.unit,
        category: form.category,
        purchasePrice: form.purchasePrice.trim() === '' ? undefined : (purchase.value ?? 0),
        salePrice: form.salePrice.trim() === '' ? undefined : (sale.value ?? 0),
        safetyStock: safety.value ?? 0,
        remark: form.remark,
        isActive: form.isActive,
      });
      if (!result.ok) {
        message.error(result.message);
        return;
      }
      message.success(form.id ? '商品已更新' : '商品已保存');
      setModalOpen(false);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (product: Product, active: boolean) => {
    setTogglingId(product.id);
    try {
      const result = await setProductActive(product.id, active);
      if (!result.ok) {
        message.error(result.message);
        return;
      }
      message.success(active ? `已启用「${product.name}」` : `已停用「${product.name}」`);
      await load();
    } finally {
      setTogglingId(null);
    }
  };

  const columns: ColumnsType<Product> = [
    {
      title: '商品编码',
      dataIndex: 'code',
      width: 110,
      render: (value: string) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</span>,
    },
    {
      title: '商品名称',
      dataIndex: 'name',
      ellipsis: true,
      render: (value: string, record) => (
        <Tooltip title={record.remark ? `${value}（备注：${record.remark}）` : value}>
          <span>{value}</span>
        </Tooltip>
      ),
    },
    {
      title: '规格',
      dataIndex: 'spec',
      width: 140,
      ellipsis: true,
      render: (value: string | undefined) => value || <span className="muted">—</span>,
    },
    {
      title: '单位',
      dataIndex: 'unit',
      width: 64,
    },
    {
      title: '分类',
      dataIndex: 'category',
      width: 100,
      ellipsis: true,
      render: (value: string | undefined) => value || <span className="muted">未分类</span>,
    },
    {
      title: '参考进价',
      dataIndex: 'purchasePrice',
      width: 100,
      align: 'right',
      render: (value: number | undefined) =>
        value === undefined ? <span className="muted">—</span> : <span className="num">{formatMoney(value)}</span>,
    },
    {
      title: '参考售价',
      dataIndex: 'salePrice',
      width: 100,
      align: 'right',
      render: (value: number | undefined) =>
        value === undefined ? <span className="muted">—</span> : <span className="num">{formatMoney(value)}</span>,
    },
    {
      title: '当前库存',
      key: 'stock',
      width: 120,
      align: 'right',
      render: (_value, record) => {
        const qty = stockByProduct.get(record.id)?.qty ?? 0;
        const low = Boolean(record.safetyStock) && qty < (record.safetyStock ?? 0);
        return (
          <>
            <span className="num">{formatQty(qty)}</span>
            {low ? <div className="cell-hint warn">低于安全库存</div> : null}
          </>
        );
      },
    },
    {
      title: '状态',
      key: 'active',
      width: 84,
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
      width: 72,
      render: (_value, record) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openEdit(record)}>
          编辑
        </Button>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="商品管理"
        description="维护商品编码、名称、计量单位与参考价；停用后不影响历史单据，仅不可再选用于新单据"
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            新增商品
          </Button>
        }
      />

      <div className="card toolbar">
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: '#94A3B8' }} />}
          placeholder="搜索商品编码 / 名称 / 规格"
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
          value={category || ''}
          style={{ width: 160 }}
          onChange={(value: string) => updateParams({ category: value || null, page: null })}
          options={[
            { value: '', label: '全部分类' },
            ...categories.map((c) => ({ value: c, label: c })),
            { value: '__none__', label: '未分类' },
          ]}
        />
      </div>

      <div className="card summary-bar">
        <span className="summary-item">
          共<strong>{filtered.length}</strong>个商品
        </span>
        <span className="summary-item">
          启用<strong>{products.filter((p) => p.isActive).length}</strong>个
        </span>
        <span className={`summary-item${lowStockCount > 0 ? ' danger' : ''}`}>
          低于安全库存<strong>{lowStockCount}</strong>个
        </span>
      </div>

      <div className="card table-card">
        {!loading && products.length === 0 ? (
          <EmptyState
            title="还没有商品档案"
            description="先建好商品，才能录采购单和销售单。商品编码在账套内唯一，例如 P-0001。"
            action={
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                新增商品
              </Button>
            }
          />
        ) : (
          <Table<Product>
            rowKey="id"
            loading={loading}
            columns={columns}
            dataSource={filtered}
            locale={{
              emptyText: (
                <EmptyState
                  title="没有符合条件的商品"
                  description="换一个关键词或分类试试。"
                  action={
                    <Button onClick={() => updateParams({ q: null, category: null, page: null })}>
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
        title={form.id ? '编辑商品' : '新增商品'}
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
          <FormField label="商品编码" required error={errors.code}>
            <Input
              value={form.code}
              placeholder="如 P-0001"
              status={errors.code ? 'error' : undefined}
              onChange={(e) => patchForm({ code: e.target.value })}
            />
          </FormField>
          <FormField label="商品名称" required error={errors.name} hint={`${form.name.length}/${LIMITS.productName}`}>
            <Input
              value={form.name}
              placeholder="如 六角螺栓 M8"
              status={errors.name ? 'error' : undefined}
              onChange={(e) => patchForm({ name: e.target.value })}
            />
          </FormField>
          <FormField label="规格" error={errors.spec}>
            <Input
              value={form.spec}
              placeholder="如 M8×30"
              status={errors.spec ? 'error' : undefined}
              onChange={(e) => patchForm({ spec: e.target.value })}
            />
          </FormField>
          <FormField label="计量单位" required error={errors.unit}>
            <Input
              value={form.unit}
              placeholder="个 / 箱 / 条"
              status={errors.unit ? 'error' : undefined}
              onChange={(e) => patchForm({ unit: e.target.value })}
            />
          </FormField>
          <FormField label="商品分类" error={errors.category}>
            <Input
              value={form.category}
              placeholder="如 紧固件（选填）"
              status={errors.category ? 'error' : undefined}
              onChange={(e) => patchForm({ category: e.target.value })}
            />
          </FormField>
          <FormField label="安全库存" error={errors.safetyStock} hint="低于该数量时列表会提示补货">
            <QtyInput
              value={form.safetyStock}
              placeholder="0"
              error={errors.safetyStock}
              onChange={(value) => patchForm({ safetyStock: value })}
              ariaLabel="安全库存"
            />
          </FormField>
          <FormField label="参考进价（元）" error={errors.purchasePrice}>
            <MoneyInput
              value={form.purchasePrice}
              placeholder="0.00"
              error={errors.purchasePrice}
              onChange={(value) => patchForm({ purchasePrice: value })}
              ariaLabel="参考进价"
            />
          </FormField>
          <FormField label="参考售价（元）" error={errors.salePrice}>
            <MoneyInput
              value={form.salePrice}
              placeholder="0.00"
              error={errors.salePrice}
              onChange={(value) => patchForm({ salePrice: value })}
              ariaLabel="参考售价"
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
          <FormField label="启用状态" className="span-2" hint="停用后新单据不可选择该商品，历史单据不受影响">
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
    </div>
  );
}
