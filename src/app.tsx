/**
 * 应用入口组件：主题令牌（AntD ConfigProvider）+ 中文语言包 + HashRouter + 启动闸门。
 * 启动闸门负责：探测 IndexedDB 是否可用 → 首次运行引导 → 进入主界面。
 */
import { useCallback, useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { App as AntdApp, Button, ConfigProvider, Spin } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import type { ThemeConfig } from 'antd';
import { DatabaseOutlined, ReloadOutlined, RocketOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { db, ensureDbOpen } from './db/schema';
import { DEFAULT_COMPANY_ID, initializeBase, loadDemoData } from './db/seed';
import { useAppStore } from './store/app-store';
import { AppLayout } from './components/app-layout';
import { EmptyState } from './components/empty-state';
import { ErrorBoundary } from './components/error-boundary';
import DashboardPage from './pages/dashboard';
import ProductsPage from './pages/products';
import PartnersPage from './pages/partners';
import PurchasesPage from './pages/purchases';
import PurchaseEditPage from './pages/purchases/edit';
import SalesPage from './pages/sales';
import SalesEditPage from './pages/sales/edit';
import InventoryPage from './pages/inventory';
import FinancePage from './pages/finance';
import VouchersPage from './pages/vouchers';
import ManualVoucherPage from './pages/vouchers/new';
import ReportsPage from './pages/reports';
import SettingsPage from './pages/settings';

/** 与 styles/global.css 中的设计令牌保持一致；圆角统一 6px，主色 #2563EB */
const appTheme: ThemeConfig = {
  token: {
    colorPrimary: '#2563eb',
    colorInfo: '#2563eb',
    colorSuccess: '#16a34a',
    colorWarning: '#d97706',
    colorError: '#dc2626',
    colorTextBase: '#1f2937',
    colorBgLayout: '#f3f5f8',
    colorBorder: '#e5e7eb',
    colorBorderSecondary: '#eef1f5',
    borderRadius: 6,
    fontSize: 14,
    controlHeight: 34,
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', 'Segoe UI', sans-serif",
  },
  components: {
    Button: { primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none', fontWeight: 500 },
    Table: {
      headerBg: '#f8fafc',
      headerColor: '#475569',
      headerSplitColor: 'transparent',
      cellPaddingBlockSM: 8,
      cellPaddingInlineSM: 10,
    },
    Modal: { titleFontSize: 16 },
    Drawer: { paddingLG: 20 },
    Tabs: { horizontalItemPadding: '12px 4px', horizontalItemGutter: 24 },
    Tooltip: { colorBgSpotlight: '#1f2937' },
  },
};

type GateStatus = 'loading' | 'db-error' | 'welcome' | 'ready';

function Gate() {
  const [status, setStatus] = useState<GateStatus>('loading');
  const setCompany = useAppStore((s) => s.setCompany);

  const boot = useCallback(async () => {
    setStatus('loading');
    try {
      if (typeof indexedDB === 'undefined') {
        throw new Error('当前浏览器不支持 IndexedDB');
      }
      await ensureDbOpen();
      const company = await db.companies.get(DEFAULT_COMPANY_ID);
      if (!company) {
        setStatus('welcome');
        return;
      }
      setCompany(company);
      setStatus('ready');
    } catch (error) {
      console.error('[QC] 打开本地数据库失败：', error);
      setStatus('db-error');
    }
  }, [setCompany]);

  useEffect(() => {
    void boot();
  }, [boot]);

  if (status === 'loading') {
    return (
      <div className="gate-screen">
        <div style={{ textAlign: 'center' }}>
          <Spin size="large" />
          <div style={{ marginTop: 12, fontSize: 13, color: '#64748B' }}>正在打开本地账套…</div>
        </div>
      </div>
    );
  }

  if (status === 'db-error') {
    return (
      <div className="gate-screen">
        <div className="error-card" role="alert">
          <div className="error-icon" aria-hidden="true">
            <DatabaseOutlined />
          </div>
          <h1 className="error-title">无法访问本地存储</h1>
          <p className="error-desc">
            浏览器禁用了本地存储，请使用 Chrome / Edge 普通窗口（非无痕模式）打开，或检查浏览器的隐私与站点数据设置后重试。
          </p>
          <Button type="primary" icon={<ReloadOutlined />} onClick={() => void boot()}>
            重试
          </Button>
        </div>
      </div>
    );
  }

  if (status === 'welcome') {
    return <WelcomeGate onDone={() => setStatus('ready')} />;
  }

  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/products" element={<ProductsPage />} />
        <Route path="/partners" element={<PartnersPage />} />
        <Route path="/purchases" element={<PurchasesPage />} />
        <Route path="/purchases/new" element={<PurchaseEditPage />} />
        <Route path="/purchases/:id" element={<PurchaseEditPage />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route path="/sales/new" element={<SalesEditPage />} />
        <Route path="/sales/:id" element={<SalesEditPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/finance" element={<FinancePage />} />
        <Route path="/vouchers" element={<VouchersPage />} />
        <Route path="/vouchers/new" element={<ManualVoucherPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

/** 首次运行引导：从零开始 / 载入演示数据 */
function WelcomeGate({ onDone }: { onDone: () => void }) {
  const { message } = AntdApp.useApp();
  const setCompany = useAppStore((s) => s.setCompany);
  const [busy, setBusy] = useState<'zero' | 'demo' | null>(null);

  const start = async (withDemo: boolean) => {
    if (busy) return;
    setBusy(withDemo ? 'demo' : 'zero');
    try {
      const company = await initializeBase();
      if (withDemo) {
        const result = await loadDemoData();
        if (!result.ok) {
          message.error(result.message, 6);
        } else {
          message.success('演示数据已载入：2 笔采购、2 笔销售、1 笔收款');
        }
      }
      setCompany(company);
      onDone();
    } catch (error) {
      console.error('[QC] 初始化账套失败：', error);
      message.error(`初始化失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="gate-screen">
      <div className="gate-card">
        <div className="gate-brand">
          <div className="brand-mark" aria-hidden="true">Q</div>
          <div>
            <div style={{ fontWeight: 600, fontSize: 15, color: '#0F172A' }}>QC</div>
            <div style={{ fontSize: 12, color: '#64748B' }}>轻量进销存与简易财务系统</div>
          </div>
        </div>
        <h1 className="gate-title">欢迎使用 QC</h1>
        <p className="gate-desc">
          为 2–20 人的贸易、零售、小型加工企业准备的轻量 ERP：采购入库、销售出库、库存与移动加权成本、往来核销、自动凭证、利润表与经营看板，一台电脑、一个浏览器即可离线使用。
        </p>
        <div className="gate-choices">
          <button type="button" className="gate-choice" disabled={Boolean(busy)} onClick={() => void start(true)}>
            <div className="gate-choice-title">
              <ThunderboltOutlined style={{ color: '#2563EB' }} />
              载入演示数据
              {busy === 'demo' ? <span className="muted" style={{ fontSize: 12 }}>正在生成…</span> : null}
            </div>
            <div className="gate-choice-desc">
              预置 6 个商品与 4 家往来单位，并自动生成 2 笔采购、2 笔销售、1 笔收款及对应凭证与流水，立刻看到看板与报表。
            </div>
          </button>
          <button type="button" className="gate-choice" disabled={Boolean(busy)} onClick={() => void start(false)}>
            <div className="gate-choice-title">
              <RocketOutlined style={{ color: '#2563EB' }} />
              从零开始
              {busy === 'zero' ? <span className="muted" style={{ fontSize: 12 }}>正在初始化…</span> : null}
            </div>
            <div className="gate-choice-desc">
              只创建空账套、14 个预置科目与主仓库。你自己录入商品、往来单位与单据，适合正式启用。
            </div>
          </button>
        </div>
        <div className="gate-foot">
          数据只保存在本机浏览器的本地数据库（IndexedDB）中，不联网、不上传。之后可在「设置」中导出 / 导入 JSON 备份，或随时载入演示数据。
          <br />
          单机单用户 · 不设登录与权限 · 金额以整数「分」存储，固定两位小数展示。
        </div>
      </div>
    </div>
  );
}

function NotFound() {
  const navigate = useNavigate();
  return (
    <div className="card">
      <EmptyState
        title="页面不存在"
        description="链接可能已失效或输入有误，请从左侧导航进入对应模块。"
        action={
          <Button type="primary" onClick={() => navigate('/dashboard')}>
            回到工作台
          </Button>
        }
      />
    </div>
  );
}

export default function App() {
  /**
   * 本地启动器的在线心跳：页面打开期间保持一条到本机服务的 SSE 连接，
   * 页面关闭后服务据此在约 5 秒内自动退出。仅用于本地预览服务，
   * 不参与任何业务逻辑；开发模式下接口不存在会立即静默关闭，无重试。
   */
  useEffect(() => {
    if (typeof EventSource === 'undefined' || !/^https?:$/.test(window.location.protocol)) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource('/__qc/hb');
      es.onerror = () => {
        try {
          es?.close();
        } catch {
          /* 忽略 */
        }
      };
    } catch {
      es = null;
    }
    return () => {
      try {
        es?.close();
      } catch {
        /* 忽略 */
      }
    };
  }, []);

  return (
    <ConfigProvider locale={zhCN} theme={appTheme}>
      <AntdApp>
        <HashRouter>
          <ErrorBoundary>
            <Gate />
          </ErrorBoundary>
        </HashRouter>
      </AntdApp>
    </ConfigProvider>
  );
}
