import { useCallback, useEffect, useRef, useState } from 'react';
import { App, Button, DatePicker, Input, Switch } from 'antd';
import dayjs from 'dayjs';
import { db, TABLE_NAMES, type TableName } from '../../db/schema';
import { clearBusinessData, loadDemoData, resetFactory } from '../../db/seed';
import { updateCompanyInfo } from '../../services/master-service';
import { downloadBackup, importBackup, validateBackup } from '../../utils/backup';
import { isValidDateStr } from '../../utils/date';
import { PageHeader } from '../../components/page-header';
import { FormField } from '../../components/form-field';
import { useAppStore } from '../../store/app-store';
import { checkOptionalText, checkRequiredText, LIMITS } from '../../utils/validation';

export default function SettingsPage() {
  const { message, modal } = App.useApp();
  const company = useAppStore((s) => s.company);
  const setCompany = useAppStore((s) => s.setCompany);

  const [name, setName] = useState(company?.name ?? '');
  const [taxNo, setTaxNo] = useState(company?.taxNo ?? '');
  const [startDate, setStartDate] = useState(company?.startDate ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [savingCompany, setSavingCompany] = useState(false);

  const [counts, setCounts] = useState<Record<TableName, number>>(() => {
    const init = {} as Record<TableName, number>;
    for (const t of TABLE_NAMES) init[t] = 0;
    return init;
  });
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [clearing, setClearing] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadCounts = useCallback(async () => {
    const next = {} as Record<TableName, number>;
    for (const t of TABLE_NAMES) next[t] = await db.table(t).count();
    setCounts(next);
  }, []);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  useEffect(() => {
    if (company) {
      setName(company.name);
      setTaxNo(company.taxNo ?? '');
      setStartDate(company.startDate);
    }
  }, [company]);

  const nameError = submitted
    ? checkRequiredText(name, '企业名称', LIMITS.productName)
    : name.trim().length > LIMITS.productName
      ? `企业名称不超过 ${LIMITS.productName} 字`
      : null;
  const taxError = checkOptionalText(taxNo, '税号', LIMITS.partnerCode);
  const dateError = submitted && !isValidDateStr(startDate) ? '请选择有效的建账日期' : null;

  const handleSaveCompany = async () => {
    setSubmitted(true);
    if (
      checkRequiredText(name, '企业名称', LIMITS.productName) ||
      checkOptionalText(taxNo, '税号', LIMITS.partnerCode) ||
      !isValidDateStr(startDate)
    ) {
      message.error('请先修正标红的内容');
      return;
    }
    setSavingCompany(true);
    try {
      const result = await updateCompanyInfo({ name, taxNo, startDate });
      if (!result.ok) {
        message.error(result.message);
        return;
      }
      setCompany(result.company);
      message.success('账套信息已保存');
    } finally {
      setSavingCompany(false);
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const { filename, counts: exported } = await downloadBackup();
      const total = TABLE_NAMES.reduce((sum, t) => sum + exported[t], 0);
      message.success(`已导出 ${filename}（共 ${total} 条记录），请妥善保管备份文件`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      message.error(`导出失败：${detail}`);
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let parsed: unknown;
    try {
      const text = await file.text();
      parsed = JSON.parse(text) as unknown;
    } catch {
      message.error('备份文件不是有效的 JSON，请确认文件未被修改或损坏');
      return;
    }
    const checked = validateBackup(parsed);
    if (!checked.ok) {
      message.error(`备份文件校验失败：${checked.message}`);
      return;
    }
    const { backup } = checked;
    const total = TABLE_NAMES.reduce((sum, t) => sum + backup.tables[t].length, 0);
    const voucherCount = backup.tables.vouchers.length;
    modal.confirm({
      title: '导入备份将覆盖当前全部数据',
      content: (
        <div style={{ fontSize: 13, lineHeight: 1.8 }}>
          <div>文件名：{file.name}</div>
          <div>导出时间：{backup.exportedAt}</div>
          <div>包含记录：共 {total} 条（凭证 {voucherCount} 张）</div>
          <div style={{ color: '#B45309', marginTop: 6 }}>
            导入后会整库替换当前账套的商品、往来、单据、库存与凭证，且不可撤销，确定继续吗？
          </div>
        </div>
      ),
      okText: '确认导入',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setImporting(true);
        try {
          const result = await importBackup(backup);
          if (!result.ok) {
            message.error(result.message);
            return;
          }
          message.success('备份导入成功，正在刷新页面…');
          window.setTimeout(() => window.location.reload(), 500);
        } finally {
          setImporting(false);
        }
      },
    });
  };

  const handleLoadDemo = async () => {
    if (demoLoading) return;
    setDemoLoading(true);
    try {
      const result = await loadDemoData();
      if (!result.ok) {
        message.error(result.message);
        return;
      }
      message.success('演示数据已载入（2 笔采购、2 笔销售、1 笔收款），正在刷新…');
      window.setTimeout(() => window.location.reload(), 500);
    } finally {
      setDemoLoading(false);
    }
  };

  const handleClearBusiness = () => {
    modal.confirm({
      title: '清空业务数据',
      content:
        '将删除全部采购单、销售单、收付款单、库存结存、库存流水、凭证与单号序列；商品、往来单位、账套与科目会保留。此操作不可恢复，确定继续吗？',
      okText: '确认清空',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setClearing(true);
        try {
          await clearBusinessData();
          message.success('业务数据已清空，正在刷新…');
          window.setTimeout(() => window.location.reload(), 500);
        } finally {
          setClearing(false);
        }
      },
    });
  };

  const handleResetFactory = () => {
    modal.confirm({
      title: '重置出厂',
      content:
        '将清空全部数据（含商品、往来单位、单据、库存、凭证），并重新初始化账套（仅保留预置科目、主仓库与账套信息）。此操作不可恢复，确定继续吗？',
      okText: '确认重置',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setClearing(true);
        try {
          const fresh = await resetFactory();
          setCompany(fresh);
          message.success('已重置为出厂状态，正在刷新…');
          window.setTimeout(() => window.location.reload(), 500);
        } finally {
          setClearing(false);
        }
      },
    });
  };

  const totalRecords = TABLE_NAMES.reduce((sum, t) => sum + counts[t], 0);

  const statItems: { key: TableName; label: string }[] = [
    { key: 'products', label: '商品' },
    { key: 'partners', label: '往来单位' },
    { key: 'purchaseBills', label: '采购单' },
    { key: 'salesBills', label: '销售单' },
    { key: 'paymentBills', label: '收付款单' },
    { key: 'vouchers', label: '凭证' },
    { key: 'stockLedgers', label: '库存流水' },
    { key: 'stocks', label: '库存结存' },
  ];

  return (
    <div>
      <PageHeader title="设置" description="账套信息、数据统计、备份与恢复、演示数据与重置" />

      <div className="card settings-section">
        <div className="section-head">
          <h2 className="card-title">账套信息</h2>
          <div className="card-sub">用于报表抬头与账套标识；单机单用户，不设登录与权限控制</div>
        </div>
        <div className="section-body">
          <div className="form-grid">
            <FormField label="企业名称" required error={nameError} hint={`${name.length}/${LIMITS.productName}`}>
              <Input
                value={name}
                status={nameError ? 'error' : undefined}
                onChange={(e) => setName(e.target.value)}
                placeholder="如 演示账套"
              />
            </FormField>
            <FormField label="税号" error={taxError}>
              <Input
                value={taxNo}
                status={taxError ? 'error' : undefined}
                onChange={(e) => setTaxNo(e.target.value)}
                placeholder="选填，统一社会信用代码"
              />
            </FormField>
            <FormField label="建账日期" required error={dateError}>
              <DatePicker
                value={isValidDateStr(startDate) ? dayjs(startDate) : null}
                format="YYYY-MM-DD"
                allowClear={false}
                style={{ width: '100%' }}
                onChange={(value) => {
                  if (value) setStartDate(value.format('YYYY-MM-DD'));
                }}
              />
            </FormField>
            <FormField label="增值税价税分离" hint="当前版本按价税合计核算（不含税分离），该开关为后续版本预留">
              <Switch checked={false} disabled />
            </FormField>
          </div>
          <div style={{ marginTop: 16 }}>
            <Button type="primary" onClick={handleSaveCompany} loading={savingCompany}>
              保存账套信息
            </Button>
          </div>
        </div>
      </div>

      <div className="card settings-section">
        <div className="section-head">
          <h2 className="card-title">数据统计</h2>
          <div className="card-sub">
            当前本地数据库共 {TABLE_NAMES.length} 张表、{totalRecords} 条记录
          </div>
        </div>
        <div className="section-body">
          <div className="stat-grid">
            {statItems.map((item) => (
              <div className="stat-cell" key={item.key}>
                <div className="stat-cell-label">{item.label}</div>
                <div className="stat-cell-value">{counts[item.key]}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card settings-section">
        <div className="section-head">
          <h2 className="card-title">数据管理</h2>
          <div className="card-sub">全部数据只保存在当前浏览器；换电脑或重装系统前请先导出备份</div>
        </div>
        <div className="section-body">
          <div className="action-row">
            <div>
              <div className="action-title">导出备份</div>
              <div className="action-desc">
                将全部 12 张表导出为一个 JSON 文件（文件名 qc-backup-时间.json）。备份含经营数据，请自行妥善保管。
              </div>
            </div>
            <Button onClick={handleExport} loading={exporting}>
              导出备份
            </Button>
          </div>

          <div className="action-row">
            <div>
              <div className="action-title">导入备份</div>
              <div className="action-desc">
                选择此前导出的 JSON 备份文件。系统先校验版本与数据表是否齐全，校验通过后在单个事务内整库替换；校验或写入失败不会改动现有数据。
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <Button loading={importing} onClick={() => fileInputRef.current?.click()}>
              选择备份文件…
            </Button>
          </div>

          <div className="action-row">
            <div>
              <div className="action-title">载入演示数据</div>
              <div className="action-desc">
                写入 6 个示例商品、4 家往来单位，并经真实过账流程生成 2 笔采购、2 笔销售、1 笔收款与对应凭证，方便直接查看看板与报表。仅当账套内没有任何采购单与销售单时可用。
              </div>
            </div>
            <Button onClick={handleLoadDemo} loading={demoLoading}>
              载入演示数据
            </Button>
          </div>

          <div className="action-row">
            <div>
              <div className="action-title">清空业务数据</div>
              <div className="action-desc">
                删除全部单据、库存、流水、凭证与单号序列，保留商品、往来单位、账套与预置科目，适合正式启用前清理演示数据。
              </div>
            </div>
            <Button danger onClick={handleClearBusiness} loading={clearing}>
              清空业务数据
            </Button>
          </div>

          <div className="action-row">
            <div>
              <div className="action-title">重置出厂</div>
              <div className="action-desc">
                清空全部 12 张表并重新初始化账套（仅保留预置科目、主仓库与账套信息），商品与往来也会被清空，不可恢复。
              </div>
            </div>
            <Button danger onClick={handleResetFactory} loading={clearing}>
              重置出厂
            </Button>
          </div>
        </div>
      </div>

      <div className="card settings-section">
        <div className="section-head">
          <h2 className="card-title">使用说明</h2>
        </div>
        <div className="section-body">
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#475569', lineHeight: 1.9 }}>
            <li>数据存储位置：本机浏览器的本地数据库（IndexedDB），不联网、不上传、不埋点；清理浏览器站点数据会连同账套一起清除，请定期导出备份。</li>
            <li>单机单用户：不设登录与权限控制；制单人通过单据上的「操作员」文本记录。</li>
            <li>金额口径：所有金额内部以整数「分」存储与运算，展示统一保留两位小数；当前按价税合计核算（不含税分离）。</li>
            <li>成本方法：固定为移动加权平均；销售出库按当前均价结转成本，全部卖完时结存金额归零，不留尾差。</li>
            <li>作废规则：单据不物理删除，作废时冲回库存与往来，并生成负数红字凭证，原凭证标记为已冲销，全程可追溯。</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
