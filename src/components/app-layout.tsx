/**
 * 应用骨架：深色侧栏（可折叠 / 窄屏抽屉）+ 白色顶栏（期间选择、账套名、导出备份）+ 内容区。
 */
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { App, Button, DatePicker, Drawer, Tooltip } from 'antd';
import {
  AppstoreOutlined,
  BarChartOutlined,
  DashboardOutlined,
  DownloadOutlined,
  FileTextOutlined,
  InboxOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  SettingOutlined,
  ShopOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { downloadBackup } from '../utils/backup';
import { useAppStore } from '../store/app-store';
import { ErrorBoundary } from './error-boundary';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
}

interface NavGroup {
  label?: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    items: [{ to: '/dashboard', label: '工作台', icon: <DashboardOutlined /> }],
  },
  {
    label: '基础资料',
    items: [
      { to: '/products', label: '商品管理', icon: <AppstoreOutlined /> },
      { to: '/partners', label: '往来单位', icon: <TeamOutlined /> },
    ],
  },
  {
    label: '进销存',
    items: [
      { to: '/purchases', label: '采购管理', icon: <ShoppingCartOutlined /> },
      { to: '/sales', label: '销售管理', icon: <ShopOutlined /> },
      { to: '/inventory', label: '库存', icon: <InboxOutlined /> },
    ],
  },
  {
    label: '财务',
    items: [
      { to: '/finance', label: '资金与往来', icon: <WalletOutlined /> },
      { to: '/vouchers', label: '凭证', icon: <FileTextOutlined /> },
      { to: '/reports', label: '报表', icon: <BarChartOutlined /> },
    ],
  },
  {
    label: '系统',
    items: [{ to: '/settings', label: '设置', icon: <SettingOutlined /> }],
  },
];

export function AppLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { message, modal } = App.useApp();

  const company = useAppStore((s) => s.company);
  const period = useAppStore((s) => s.currentPeriod);
  const setPeriod = useAppStore((s) => s.setCurrentPeriod);
  const collapsedPref = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const dirty = useAppStore((s) => s.dirty);
  const setDirty = useAppStore((s) => s.setDirty);

  const [width, setWidth] = useState<number>(() => (typeof window === 'undefined' ? 1440 : window.innerWidth));
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const narrow = width < 1024;
  // 1024–1279 自动折叠为图标栏；≥1280 使用用户偏好
  const autoCollapse = width >= 1024 && width < 1280;
  const collapsed = autoCollapse || collapsedPref;

  const handleQuickExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const { filename } = await downloadBackup();
      message.success(`已导出备份 ${filename}，请妥善保管`);
    } catch (error) {
      message.error(`导出失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExporting(false);
    }
  };

  const handleNavClick = (event: React.MouseEvent<HTMLAnchorElement>, to: string) => {
    if (dirty && location.pathname !== to) {
      event.preventDefault();
      modal.confirm({
        title: '当前单据有未保存的修改',
        content: '离开后未保存的修改将丢失，确定离开吗？',
        okText: '放弃并离开',
        cancelText: '继续编辑',
        okButtonProps: { danger: true },
        onOk: () => {
          setDirty(false);
          setMobileNavOpen(false);
          navigate(to);
        },
      });
      return;
    }
    setMobileNavOpen(false);
  };

  const renderNav = () => (
    <nav className="side-nav" aria-label="主导航">
      {NAV_GROUPS.map((group, groupIndex) => (
        <div key={group.label ?? `group-${groupIndex}`}>
          {group.label ? <div className="nav-group-label">{group.label}</div> : null}
          {group.items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
              onClick={(event) => handleNavClick(event, item.to)}
              title={collapsed && !narrow ? item.label : undefined}
            >
              {item.icon}
              <span className="nav-text">{item.label}</span>
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );

  const brand = (
    <div className="brand">
      <div className="brand-mark" aria-hidden="true">Q</div>
      {!(collapsed && !narrow) ? (
        <div className="brand-text">
          <span className="brand-name">QC</span>
          <span className="brand-sub">轻量进销存 · 简易财务</span>
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="app-shell">
      {!narrow ? (
        <aside className={`sidebar${collapsed ? ' collapsed' : ''}`} aria-label="侧边导航">
          {brand}
          {renderNav()}
          <div className="sidebar-foot">{collapsed ? 'v1.0' : 'v1.0 · 本地离线运行'}</div>
        </aside>
      ) : (
        <Drawer
          placement="left"
          width={232}
          open={mobileNavOpen}
          onClose={() => setMobileNavOpen(false)}
          styles={{ body: { padding: 0, background: '#0F1E3D' }, header: { display: 'none' } }}
          closable={false}
        >
          {brand}
          {renderNav()}
        </Drawer>
      )}

      <div className="main-col">
        <header className="topbar">
          <div className="topbar-left">
            {narrow ? (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setMobileNavOpen(true)}
                aria-label="打开导航菜单"
              >
                <MenuOutlined />
              </button>
            ) : (
              <button
                type="button"
                className="icon-btn"
                onClick={toggleSidebar}
                disabled={autoCollapse}
                title={autoCollapse ? '窗口较窄时自动折叠' : collapsed ? '展开侧栏' : '折叠侧栏'}
                aria-label={collapsed ? '展开侧栏' : '折叠侧栏'}
                style={autoCollapse ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
              >
                {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              </button>
            )}
            <span className="topbar-divider" aria-hidden="true" />
            <span className="period-label">会计期间</span>
            <DatePicker
              picker="month"
              value={dayjs(period)}
              format="YYYY-MM"
              allowClear={false}
              size="small"
              style={{ width: 112 }}
              onChange={(value) => {
                if (value) setPeriod(value.format('YYYY-MM'));
              }}
              aria-label="选择会计期间"
            />
          </div>

          <div className="topbar-right">
            <Tooltip title={company?.name ?? ''}>
              <span className="company-chip">
                <ShopOutlined />
                <span>{company?.name ?? '未命名账套'}</span>
              </span>
            </Tooltip>
            <span className="topbar-divider" aria-hidden="true" />
            <Button
              type="text"
              size="small"
              icon={<DownloadOutlined />}
              loading={exporting}
              onClick={() => void handleQuickExport()}
            >
              导出备份
            </Button>
          </div>
        </header>

        <main className="content">
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
