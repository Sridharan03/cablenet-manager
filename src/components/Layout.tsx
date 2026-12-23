import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CalendarCheck,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileText,
  HandCoins,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Settings,
  Sparkles,
  Tv,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { formatDateLong, formatINR } from '../lib/format.ts';
import type { AuthUser, DailyHandoverRecord } from '../lib/types.ts';
import { PalaceCableLogo } from './PalaceCableLogo.tsx';

export type NavTab =
  | 'dashboard'
  | 'today'
  | 'customers'
  | 'pending'
  | 'collect'
  | 'entries'
  | 'handover'
  | 'cable'
  | 'internet'
  | 'payments'
  | 'approvals'
  | 'reports'
  | 'settings';

export interface NavItem {
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const OWNER_NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'customers', label: 'All Customers', shortLabel: 'Customers', icon: Users },
  { id: 'pending', label: 'Pending Customers', shortLabel: 'Pending', icon: AlertCircle },
  { id: 'cable', label: 'Cable TV', shortLabel: 'Cable TV', icon: Tv },
  { id: 'internet', label: 'Internet', shortLabel: 'Internet', icon: Wifi },
  { id: 'payments', label: 'Payments', shortLabel: 'Payments', icon: IndianRupee },
  { id: 'approvals', label: 'Approvals', shortLabel: 'Approvals', icon: CheckSquare },
  { id: 'reports', label: 'Reports', shortLabel: 'Reports', icon: FileText },
  { id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: Settings },
];

export const WORKER_NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Worker Home', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'today', label: "Today's Collection", shortLabel: "Today's", icon: CalendarCheck },
  { id: 'customers', label: 'All Customers', shortLabel: 'Customers', icon: Users },
  { id: 'pending', label: 'Pending Customers', shortLabel: 'Pending', icon: AlertCircle },
  { id: 'handover', label: 'Daily Handover', shortLabel: 'Handover', icon: HandCoins },
];

interface LayoutProps {
  user: AuthUser;
  activeTab: NavTab;
  pendingApprovalCount?: number;
  pendingHandovers?: DailyHandoverRecord[];
  isOnline?: boolean;
  offlineQueueCount?: number;
  onSelectTab: (tab: NavTab) => void;
  onOpenAssistant?: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export function Layout({
  user,
  activeTab,
  pendingApprovalCount = 0,
  pendingHandovers = [],
  isOnline = true,
  offlineQueueCount = 0,
  onSelectTab,
  onOpenAssistant,
  onLogout,
  children,
}: LayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [notifOpen]);

  const isWorker = user.role === 'WORKER';
  const navItems = isWorker ? WORKER_NAV_ITEMS : OWNER_NAV_ITEMS;
  const activeItem = navItems.find((n) => n.id === activeTab) ?? navItems[0];
  const mobilePrimary = navItems.length <= 5 ? navItems : navItems.slice(0, 4);
  const mobileMore = navItems.length <= 5 ? [] : navItems.slice(4);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Deep Navy Collapsible Sidebar */}
      <aside
        aria-label="Primary Navigation"
        className={`hidden lg:flex flex-col bg-[#06132F] text-slate-200 border-r border-[#0757D9]/25 shadow-[2px_0_16px_rgba(6,19,47,0.2)] shrink-0 transition-[width] duration-150 ${
          collapsed ? 'w-[76px]' : 'w-[254px]'
        }`}
      >
        <div
          className={`h-16 border-b border-white/10 flex items-center gap-2 ${
            collapsed ? 'px-2 justify-center flex-col h-auto py-3 gap-2' : 'px-3.5 justify-between'
          }`}
        >
          <button
            type="button"
            onClick={() => onSelectTab('dashboard')}
            title="Go to Dashboard"
            aria-label="Palace Cable — Go to Dashboard"
            className="flex items-center gap-2.5 min-w-0 rounded-xl p-1 hover:bg-white/5 transition-colors text-left"
          >
            <PalaceCableLogo
              size={collapsed ? 'mark' : 'sidebar'}
              surface="dark"
            />
            {!collapsed && (
              <div className="min-w-0">
                <span className="font-display font-bold text-white text-sm tracking-tight whitespace-nowrap truncate block">
                  Palace Cable
                </span>
                <span className="text-[11px] font-medium text-[#7ddfff] block">
                  {user.role === 'OWNER' ? 'Owner Console' : 'Worker App'}
                </span>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-2 rounded-lg text-slate-300 hover:bg-white/10 hover:text-[#00D4FF] transition-colors shrink-0"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const activeColors =
              item.id === 'cable'
                ? 'bg-[#0757D9] text-white shadow-[0_2px_12px_rgba(7,87,217,0.45)] border border-[#078BFF]/60'
                : item.id === 'internet'
                  ? 'bg-emerald-600 text-white shadow-[0_2px_10px_rgba(5,150,105,0.35)] border border-emerald-500/60'
                  : 'bg-gradient-to-r from-[#0757D9] to-[#078BFF] text-white shadow-[0_2px_12px_rgba(7,139,255,0.35)] border border-[#00D4FF]/40';

            const showBadge =
              (item.id === 'approvals' || (isWorker && item.id === 'today')) &&
              pendingApprovalCount > 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                title={collapsed ? item.label : undefined}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-sm font-medium transition-all duration-150 whitespace-nowrap ${
                  isActive
                    ? activeColors
                    : 'text-slate-300 hover:bg-white/10 hover:text-white border border-transparent'
                } ${collapsed ? 'justify-center px-2' : ''}`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive
                        ? ''
                        : item.id === 'cable'
                          ? 'text-blue-400'
                          : item.id === 'internet'
                            ? 'text-emerald-400'
                            : 'text-slate-400'
                    }`}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!collapsed && showBadge && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums px-1.5 py-0.5 rounded-md ${
                      isActive ? 'bg-amber-400 text-slate-950' : 'bg-amber-400/20 text-amber-300'
                    }`}
                  >
                    {pendingApprovalCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/10">
          {!collapsed && (
            <div className="px-2.5 pb-2.5 text-xs text-slate-400 truncate">
              {user.name} · {user.role === 'OWNER' ? 'Owner' : 'Worker'}
            </div>
          )}
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            className={`w-full min-h-[42px] flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium text-slate-300 hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap ${
              collapsed ? 'justify-center px-2' : ''
            }`}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col pb-20 lg:pb-0">
        {/* Clean Top Bar (Compact 56px mobile height) */}
        <header className="h-14 lg:h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200/90 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onSelectTab('dashboard')}
              title="Go to Dashboard"
              aria-label="Palace Cable — Go to Dashboard"
              className="inline-flex items-center gap-2 rounded-xl pr-1.5 py-0.5 hover:bg-slate-100/80 transition-colors shrink-0"
            >
              <PalaceCableLogo size="header" surface="light" />
              <span className="hidden sm:inline font-display text-xs font-bold tracking-tight text-[#06132F] whitespace-nowrap">
                Palace Cable
              </span>
            </button>
            <span aria-hidden="true" className="hidden sm:block h-5 w-px bg-slate-200 shrink-0" />
            <h1 className="text-sm sm:text-lg font-display font-semibold text-[#06132F] truncate">
              {activeItem.label}
            </h1>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 whitespace-nowrap shrink-0">
                <WifiOff className="w-3.5 h-3.5 text-amber-700" />
                Offline{offlineQueueCount > 0 ? ` (${offlineQueueCount})` : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {onOpenAssistant && (
              <button
                type="button"
                onClick={onOpenAssistant}
                aria-label="Open AI Assistant"
                className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-gradient-to-r from-[#06132F] via-[#0757D9] to-[#078BFF] text-white text-xs font-bold shadow-xs hover:brightness-110 transition-all whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#7ddfff] shrink-0" />
                <span className="hidden sm:inline">AI Assistant</span>
              </button>
            )}
            {user.role === 'OWNER' && (
              <div ref={notifRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  aria-label={`Notifications (${pendingHandovers.length} pending)`}
                  className="relative w-9 h-9 rounded-full border border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-300 flex items-center justify-center text-slate-700 hover:text-blue-700 transition-colors"
                >
                  <Bell className="w-4 h-4" />
                  {pendingHandovers.length > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                      {pendingHandovers.length}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl bg-white border border-blue-200/90 shadow-[0_14px_38px_rgba(15,23,42,0.16)] overflow-hidden z-50">
                    <div className="px-4 py-3 bg-[#eef6ff] border-b border-blue-100 flex items-center justify-between">
                      <span className="text-sm font-extrabold text-[#0b234d]">Notifications</span>
                      <span className="text-[11px] font-bold text-blue-700">
                        {pendingHandovers.length} Pending
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                      {pendingHandovers.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500">
                          No pending Daily Collection Approval notifications.
                        </div>
                      ) : (
                        pendingHandovers.map((h) => (
                          <button
                            key={`notif-${h.id}`}
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              onSelectTab('approvals');
                            }}
                            className="w-full p-3.5 text-left hover:bg-blue-50/60 transition-colors flex items-start gap-3"
                          >
                            <span className="w-9 h-9 rounded-full bg-gradient-to-br from-[#38bdf8] to-[#0d6efd] text-white flex items-center justify-center shrink-0 mt-0.5">
                              <CalendarCheck className="w-4 h-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-extrabold text-[#0b234d] truncate">
                                  Daily Collection Approval
                                </span>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#ffe494] text-[#4d3400] shrink-0">
                                  Pending
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-600 mt-0.5 truncate">
                                {formatDateLong(h.collectionDate)} • {h.workerName}
                              </p>
                              <p className="text-xs font-mono font-bold text-[#0d6efd] mt-1">
                                {formatINR(h.totalCollected)} · {h.paymentCount} payments
                              </p>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
            <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">
              {user.name} · {user.role === 'OWNER' ? 'Owner Console' : 'Worker'}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="lg:hidden min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          <div key={activeTab} className="cablenet-page-enter">
            {children}
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-2px_10px_rgba(15,23,42,0.04)] z-30 px-1 py-1 grid grid-cols-5 gap-1 h-16"
      >
        {mobilePrimary.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const showDotCount = isWorker && item.id === 'today' && pendingApprovalCount > 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setMobileMoreOpen(false);
              }}
              className={`min-h-[44px] relative flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition-colors ${
                isActive ? 'text-blue-700 bg-blue-50/90 font-semibold' : 'text-slate-600'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-full px-1">{item.shortLabel}</span>
              {showDotCount && (
                <span className="absolute top-1 right-2 font-mono text-[10px] font-bold text-amber-700">
                  {pendingApprovalCount}
                </span>
              )}
            </button>
          );
        })}

        {mobileMore.length > 0 && (
          <button
            type="button"
            onClick={() => setMobileMoreOpen((v) => !v)}
            className={`min-h-[44px] relative flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition-colors ${
              mobileMore.some((m) => m.id === activeTab) || mobileMoreOpen
                ? 'text-blue-700 bg-blue-50/90 font-semibold'
                : 'text-slate-600'
            }`}
          >
            <MoreHorizontal className="w-4 h-4 shrink-0" />
            <span>More</span>
            {isWorker && pendingApprovalCount > 0 && (
              <span className="absolute top-1 right-2 font-mono text-[10px] font-bold text-amber-700">
                {pendingApprovalCount}
              </span>
            )}
          </button>
        )}
      </nav>

      {/* Mobile More Navigation Sheet */}
      {mobileMore.length > 0 && mobileMoreOpen && (
        <div className="lg:hidden fixed inset-0 z-40 bg-slate-900/45 backdrop-blur-[2px] flex items-end">
          <div className="w-full bg-white rounded-t-2xl p-4 pb-6 border-t border-slate-200 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <span className="font-semibold text-slate-900 text-sm">More Sections</span>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {mobileMore.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                const showBadge =
                  (item.id === 'approvals' || (isWorker && item.id === 'today')) &&
                  pendingApprovalCount > 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className={`min-h-[48px] flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {showBadge && (
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        ({pendingApprovalCount})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
