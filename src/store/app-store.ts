/**
 * 全局 UI 状态（Zustand）：只保存当前账套、当前期间、侧栏折叠与「单据未保存」标记。
 * 业务数据永远以 IndexedDB 为准，不放进 store，避免刷新后状态与库不一致。
 * localStorage 仅保存侧栏折叠这一项界面偏好。
 */
import { create } from 'zustand';
import type { Company } from '../domain/types';
import { currentPeriod } from '../utils/date';

const UI_PREF_KEY = 'kis-lite:ui';

interface UiPref {
  sidebarCollapsed: boolean;
}

function loadUiPref(): UiPref {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(UI_PREF_KEY);
    if (!raw) return { sidebarCollapsed: false };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'sidebarCollapsed' in parsed) {
      return { sidebarCollapsed: Boolean((parsed as { sidebarCollapsed?: unknown }).sidebarCollapsed) };
    }
  } catch {
    // 忽略损坏的本地偏好，使用默认值
  }
  return { sidebarCollapsed: false };
}

function saveUiPref(pref: UiPref): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(UI_PREF_KEY, JSON.stringify(pref));
    }
  } catch {
    // 隐私模式下写入失败不影响使用
  }
}

interface AppState {
  company: Company | null;
  /** 当前查询期间 YYYY-MM（影响工作台与利润表） */
  currentPeriod: string;
  sidebarCollapsed: boolean;
  /** 单据编辑页是否存在未保存修改（用于离开前确认） */
  dirty: boolean;
  setCompany: (company: Company | null) => void;
  setCurrentPeriod: (period: string) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  setDirty: (dirty: boolean) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  company: null,
  currentPeriod: currentPeriod(),
  sidebarCollapsed: loadUiPref().sidebarCollapsed,
  dirty: false,
  setCompany: (company) => set({ company }),
  setCurrentPeriod: (period) => set({ currentPeriod: period }),
  setSidebarCollapsed: (collapsed) => {
    saveUiPref({ sidebarCollapsed: collapsed });
    set({ sidebarCollapsed: collapsed });
  },
  toggleSidebar: () => {
    const next = !get().sidebarCollapsed;
    saveUiPref({ sidebarCollapsed: next });
    set({ sidebarCollapsed: next });
  },
  setDirty: (dirty) => set({ dirty }),
}));
