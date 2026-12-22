import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckSquare,
  ChevronRight,
  Clock,
  HandCoins,
  IndianRupee,
  RefreshCw,
  Search,
  Tv,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { formatDateTimeIST, formatINR, getTodayISTClient } from '../../lib/format.ts';
import type {
  AuthUser,
  CustomerRecord,
  DashboardResponse,
  OfflineQueuedPayment,
  PaymentRecord,
  PendingCustomersSummary,
} from '../../lib/types.ts';
import {
  ApprovalStatusLabelView,
  PaymentStatusLabelView,
  ServiceStatusLabelView,
} from '../StatusText.tsx';
import { TodayCollectionPanel } from '../TodayCollectionPanel.tsx';

export type WorkerTab = 'dashboard' | 'today' | 'customers' | 'pending' | 'collect' | 'entries' | 'handover';
export type WorkerCustomerMode = 'ALL' | 'CABLE' | 'INTERNET';

type StatusCardKey =
  | 'CABLE_PAID'
  | 'CABLE_DEACTIVE'
  | 'INTERNET_PAID'
  | 'INTERNET_DEACTIVE';

interface WorkerHomeViewProps {
  user: AuthUser;
  data: DashboardResponse | null;
  pendingSummary?: PendingCustomersSummary | null;
  customers: CustomerRecord[];
  payments: PaymentRecord[];
  offlineQueue: OfflineQueuedPayment[];
  isOnline: boolean;
  syncingOffline: boolean;
  loading: boolean;
  onSyncOffline: () => void;
  onCollectForCustomer: (customerId: string) => void;
  onSelectCustomer: (customerId: string) => void;
  onOpenCustomers: (mode: WorkerCustomerMode) => void;
  onNavigate: (tab: WorkerTab) => void;
}

export function WorkerHomeView({
  user,
  data,
  pendingSummary = null,
  customers,
  payments,
  offlineQueue,
  isOnline,
  syncingOffline,
  loading,
  onSyncOffline,
  onCollectForCustomer,
  onSelectCustomer,
  onOpenCustomers,
  onNavigate,
}: WorkerHomeViewProps) {
  const [selectedCard, setSelectedCard] = useState<StatusCardKey | null>(null);
  const [listSearch, setListSearch] = useState('');
  const [listArea, setListArea] = useState('ALL');

  const summary = data?.summary;

  const monthLabel = useMemo(() => {
    if (!summary?.currentMonth) return 'This Month';
    const [y, m] = summary.currentMonth.split('-').map(Number);
    if (!y || !m) return summary.currentMonth;
    return new Date(y, m - 1, 1).toLocaleDateString('en-IN', {
      month: 'short',
      year: 'numeric',
    });
  }, [summary?.currentMonth]);

  const cardCustomers = useMemo(() => {
    if (!selectedCard) return [];
    switch (selectedCard) {
      case 'CABLE_PAID':
        return customers.filter(
          (c) => c.cable && c.cable.isActive && c.cable.paymentStatus === 'PAID',
        );
      case 'CABLE_DEACTIVE':
        return customers.filter((c) => c.cable && !c.cable.isActive);
      case 'INTERNET_PAID':
        return customers.filter(
          (c) => c.internet && c.internet.isActive && c.internet.paymentStatus === 'PAID',
        );
      case 'INTERNET_DEACTIVE':
        return customers.filter((c) => c.internet && !c.internet.isActive);
    }
  }, [customers, selectedCard]);

  const cardAreas = useMemo(() => {
    const set = new Set<string>();
    for (const c of cardCustomers) {
      if (c.area) set.add(c.area);
    }
    return Array.from(set).sort();
  }, [cardCustomers]);

  const filteredCardCustomers = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return cardCustomers.filter((c) => {
      if (listArea !== 'ALL' && (c.area ?? '') !== listArea) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        (c.mobile ?? '').toLowerCase().includes(q) ||
        (c.area ?? '').toLowerCase().includes(q)
      );
    });
  }, [cardCustomers, listSearch, listArea]);

  const toggleCard = (key: StatusCardKey) => {
    setSelectedCard((prev) => (prev === key ? null : key));
    setListSearch('');
    setListArea('ALL');
  };

  if (loading && !data) {
    return (
      <div className="space-y-5 w-full">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-36 rounded-xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-32 rounded-xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const todayDate = summary?.todayDate || getTodayISTClient();
  const stats = summary?.workerTodayStats ?? {
    totalCollected: 0,
    cashAmount: 0,
    upiAmount: 0,
    customersVisitedToday: 0,
    pendingCount: 0,
    latestHandoverStatus: null,
  };

  const todayPayments = payments.filter((p) => p.paymentDate === todayDate).slice(0, 8);
  const pendingReviewCount = payments.filter(
    (p) => p.approvalStatus === 'PENDING_APPROVAL' || p.approvalStatus === 'CORRECTION_REQUESTED',
  ).length;

  const handoverStatusLabel =
    stats.latestHandoverStatus === 'ACCEPTED'
      ? 'Accepted by Owner'
      : stats.latestHandoverStatus === 'PENDING'
        ? 'Submitted for Review'
        : stats.latestHandoverStatus === 'DRAFT'
          ? 'Saved as Draft'
          : stats.latestHandoverStatus === 'REJECTED'
            ? 'Needs Resubmission'
            : 'Not Submitted Today';

  const cardTitle =
    selectedCard === 'CABLE_PAID'
      ? 'Cable TV – Paid Customers'
      : selectedCard === 'CABLE_DEACTIVE'
        ? 'Cable TV – Deactive Customers'
        : selectedCard === 'INTERNET_PAID'
          ? 'Internet – Paid Customers'
          : selectedCard === 'INTERNET_DEACTIVE'
            ? 'Internet – Deactive Customers'
            : '';

  const isCableDrilldown =
    selectedCard === 'CABLE_PAID' || selectedCard === 'CABLE_DEACTIVE';

  const cableTotal = summary?.monthCableTotal ?? 0;
  const cableCollected = summary?.monthCableCollection ?? 0;
  const cablePendingApproval = summary?.monthCablePendingApproval ?? 0;
  const cablePct = cableTotal > 0 ? Math.min(100, Math.round((cableCollected / cableTotal) * 100)) : 0;

  const internetTotal = summary?.monthInternetTotal ?? 0;
  const internetCollected = summary?.monthInternetCollection ?? 0;
  const internetPendingApproval = summary?.monthInternetPendingApproval ?? 0;
  const internetPct =
    internetTotal > 0 ? Math.min(100, Math.round((internetCollected / internetTotal) * 100)) : 0;

  const combinedTotal = summary?.monthTotalBilled ?? 0;
  const combinedCollected = summary?.monthCollection ?? 0;
  const combinedPendingApproval = summary?.monthPendingApprovalCollection ?? 0;
  const combinedPct =
    combinedTotal > 0 ? Math.min(100, Math.round((combinedCollected / combinedTotal) * 100)) : 0;

  const displayCablePending = pendingSummary?.cablePendingAmount ?? summary?.cablePendingAmount ?? 0;
  const displayInternetPending =
    pendingSummary?.internetPendingAmount ?? summary?.internetPendingAmount ?? 0;
  const displayTotalPending = pendingSummary?.totalOutstanding ?? summary?.totalPendingAmount ?? 0;
  const displayCablePendingCount =
    pendingSummary?.cablePendingCustomers ?? summary?.cablePendingCustomers;
  const displayInternetPendingCount =
    pendingSummary?.internetPendingCustomers ?? summary?.internetPendingCustomers;
  const displayTotalPendingCount =
    pendingSummary?.totalPendingCustomers ?? summary?.totalPendingCustomers;

  const awaitingSubmissions = summary?.pendingHandoversCount ?? 0;
  const unsubmittedTodayCount = payments.filter(
    (p) =>
      p.paymentDate === todayDate &&
      !p.handoverId &&
      (p.approvalStatus === 'PENDING_APPROVAL' || p.approvalStatus === 'CORRECTION_REQUESTED'),
  ).length;

  return (
    <div className="space-y-6 w-full">
      {/* Offline Retry Queue Banner */}
      {offlineQueue.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-amber-900">
                {offlineQueue.length} Offline {offlineQueue.length === 1 ? 'Entry' : 'Entries'} Waiting to Sync
              </p>
              <p className="text-[11px] text-amber-800 mt-0.5">
                Queued Offline — Not Approved until synced and reviewed by Owner.
              </p>
            </div>
          </div>
          {isOnline && (
            <button
              type="button"
              onClick={onSyncOffline}
              disabled={syncingOffline}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-900 text-white text-xs font-semibold hover:bg-amber-800 disabled:opacity-60 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingOffline ? 'animate-spin' : ''}`} />
              {syncingOffline ? 'Syncing...' : 'Sync Now'}
            </button>
          )}
        </div>
      )}

      {/* Row 1: 4 Summary KPI Cards (Matching Owner Dashboard) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between transition-shadow hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)]">
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Customers (Separate Services)</p>
              <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                <Users className="w-3.5 h-3.5" />
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenCustomers('ALL')}
              className="text-left block text-2xl font-display font-bold text-slate-900 mt-1.5 font-mono tabular-nums hover:text-blue-700 transition-colors"
            >
              {!summary ? '—' : summary.totalCustomers.toLocaleString('en-IN')}
            </button>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
            <button
              type="button"
              onClick={() => onOpenCustomers('CABLE')}
              className="w-full flex items-center justify-between text-blue-700 hover:underline"
            >
              <span>Cable TV Active</span>
              <span className="font-mono font-semibold tabular-nums">
                {!summary
                  ? '—'
                  : `${summary.cableActiveCustomers.toLocaleString('en-IN')} / ${summary.cableTotalCustomers.toLocaleString('en-IN')}`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onOpenCustomers('INTERNET')}
              className="w-full flex items-center justify-between text-emerald-700 hover:underline"
            >
              <span>Internet Active</span>
              <span className="font-mono font-semibold tabular-nums">
                {!summary
                  ? '—'
                  : `${summary.internetActiveCustomers.toLocaleString('en-IN')} / ${summary.internetTotalCustomers.toLocaleString('en-IN')}`}
              </span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('today')}
          className="text-left bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between transition-shadow hover:border-emerald-300 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)]"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Today&apos;s Collection</p>
              {summary && (
                <span className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap">
                  {summary.todaysApprovedCount ?? 0} approved
                </span>
              )}
            </div>
            <p className="text-2xl font-display font-bold text-emerald-700 mt-1.5 font-mono tabular-nums">
              {!summary ? '—' : formatINR(summary.todaysCollection)}
            </p>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1 text-xs">
            <div className="flex items-center justify-between text-blue-800">
              <span>Cable TV Today</span>
              <span className="font-mono font-semibold tabular-nums">
                {!summary ? '—' : formatINR(summary.todaysCableCollection)}
              </span>
            </div>
            <div className="flex items-center justify-between text-emerald-800">
              <span>Internet Today</span>
              <span className="font-mono font-semibold tabular-nums">
                {!summary ? '—' : formatINR(summary.todaysInternetCollection)}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <span>Cash / UPI Today</span>
              <span className="font-mono tabular-nums">
                {!summary
                  ? '—'
                  : `${formatINR(summary.todaysCashCollection)} / ${formatINR(summary.todaysUpiCollection)}`}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-slate-600 pt-1">
              <span className="leading-tight">This Month Collected</span>
              <span className="font-mono font-semibold text-slate-800 tabular-nums text-right leading-tight">
                {!summary
                  ? '—'
                  : `${formatINR(combinedCollected)} / ${formatINR(combinedTotal)}`}
              </span>
            </div>
            {summary && (summary.todaysPendingApprovalCollection ?? 0) > 0 && (
              <div className="flex items-center justify-between text-amber-700 pt-1">
                <span>Awaiting batch approval</span>
                <span className="font-mono font-medium tabular-nums">
                  {formatINR(summary.todaysPendingApprovalCollection ?? 0)}
                </span>
              </div>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pending')}
          className="text-left bg-white border border-slate-200/90 hover:border-rose-400 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between active:scale-[0.99] transition-all hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)]"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Total Pending Balance</p>
              <span className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <IndianRupee className="w-3.5 h-3.5" />
              </span>
            </div>
            <p className="text-2xl font-display font-bold text-rose-700 mt-1.5 font-mono tabular-nums">
              {!summary ? '—' : formatINR(displayTotalPending)}
            </p>
            {displayTotalPendingCount !== undefined && (
              <p className="text-[11px] font-medium text-slate-500 mt-1">
                {displayTotalPendingCount} pending {displayTotalPendingCount === 1 ? 'customer' : 'customers'}
              </p>
            )}
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-blue-800">
              <span>
                Cable Pending
                {displayCablePendingCount !== undefined ? ` (${displayCablePendingCount})` : ''}
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {!summary ? '—' : formatINR(displayCablePending)}
              </span>
            </div>
            <div className="flex items-center justify-between text-emerald-800">
              <span>
                Internet Pending
                {displayInternetPendingCount !== undefined ? ` (${displayInternetPendingCount})` : ''}
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {!summary ? '—' : formatINR(displayInternetPending)}
              </span>
            </div>
            <div className="flex items-center justify-between text-rose-700 font-semibold pt-1">
              <span>Open Pending Customers</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('handover')}
          className="text-left bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between hover:border-amber-300 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Owner Approvals Pending</p>
              <span className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <CheckSquare className="w-3.5 h-3.5" />
              </span>
            </div>
            <p className="text-2xl font-display font-bold text-amber-700 mt-1.5 font-mono tabular-nums">
              {!summary ? '—' : awaitingSubmissions.toLocaleString('en-IN')}
            </p>
            {summary && (
              <p className="text-xs text-slate-600 mt-1 font-mono tabular-nums">
                {awaitingSubmissions}{' '}
                {awaitingSubmissions === 1
                  ? 'daily collection submitted'
                  : 'daily collections submitted'}
                {unsubmittedTodayCount > 0
                  ? ` · ${unsubmittedTodayCount} not sent yet`
                  : ''}
              </p>
            )}
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span>View submitted collections</span>
            <ChevronRight className="w-4 h-4 text-slate-400" />
          </div>
        </button>
      </div>

      {/* Row 2: Monthly Total & Collection (Cable TV, Internet, Combined) */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-display font-semibold text-slate-900">
            Monthly Total &amp; Collection ({monthLabel})
          </h2>
          <span className="text-xs text-slate-500">Collected / Monthly Billed Total</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white border border-blue-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-800">
                  <Tv className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  Cable TV — {monthLabel}
                </span>
                {summary && (
                  <span className="text-[11px] font-mono font-semibold text-blue-700 tabular-nums whitespace-nowrap">
                    {cablePct}% collected
                  </span>
                )}
              </div>
              <p className="mt-2 font-mono tabular-nums flex flex-wrap items-baseline gap-1.5">
                <span className="text-xl font-display font-bold text-blue-950">
                  {!summary ? '—' : formatINR(cableCollected)}
                </span>
                <span className="text-sm font-semibold text-slate-500">
                  / {!summary ? '—' : formatINR(cableTotal)}
                </span>
              </p>
              <div className="mt-2.5">
                <svg
                  className="w-full h-1.5 rounded-full overflow-hidden block"
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <rect x="0" y="0" width="100" height="6" className="fill-blue-100" />
                  <rect x="0" y="0" width={cablePct} height="6" className="fill-blue-600" />
                </svg>
              </div>
            </div>
            <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600">
                Pending:{' '}
                <span className="font-mono font-semibold text-rose-700 tabular-nums">
                  {!summary ? '—' : formatINR(displayCablePending)}
                </span>
              </span>
              {cablePendingApproval > 0 && (
                <span className="text-[11px] font-mono font-medium text-amber-700 tabular-nums">
                  +{formatINR(cablePendingApproval)} awaiting approval
                </span>
              )}
            </div>
          </div>

          <div className="bg-white border border-emerald-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800">
                  <Wifi className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Internet — {monthLabel}
                </span>
                {summary && (
                  <span className="text-[11px] font-mono font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                    {internetPct}% collected
                  </span>
                )}
              </div>
              <p className="mt-2 font-mono tabular-nums flex flex-wrap items-baseline gap-1.5">
                <span className="text-xl font-display font-bold text-emerald-950">
                  {!summary ? '—' : formatINR(internetCollected)}
                </span>
                <span className="text-sm font-semibold text-slate-500">
                  / {!summary ? '—' : formatINR(internetTotal)}
                </span>
              </p>
              <div className="mt-2.5">
                <svg
                  className="w-full h-1.5 rounded-full overflow-hidden block"
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <rect x="0" y="0" width="100" height="6" className="fill-emerald-100" />
                  <rect x="0" y="0" width={internetPct} height="6" className="fill-emerald-600" />
                </svg>
              </div>
            </div>
            <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600">
                Pending:{' '}
                <span className="font-mono font-semibold text-rose-700 tabular-nums">
                  {!summary ? '—' : formatINR(displayInternetPending)}
                </span>
              </span>
              {internetPendingApproval > 0 && (
                <span className="text-[11px] font-mono font-medium text-amber-700 tabular-nums">
                  +{formatINR(internetPendingApproval)} awaiting approval
                </span>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <IndianRupee className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  Combined Monthly Total
                </span>
                {summary && (
                  <span className="text-[11px] font-mono font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                    {combinedPct}% collected
                  </span>
                )}
              </div>
              <p className="mt-2 font-mono tabular-nums flex flex-wrap items-baseline gap-1.5">
                <span className="text-xl font-display font-bold text-slate-900">
                  {!summary ? '—' : formatINR(combinedCollected)}
                </span>
                <span className="text-sm font-semibold text-slate-500">
                  / {!summary ? '—' : formatINR(combinedTotal)}
                </span>
              </p>
              <div className="mt-2.5">
                <svg
                  className="w-full h-1.5 rounded-full overflow-hidden block"
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <rect x="0" y="0" width="100" height="6" className="fill-slate-100" />
                  <rect x="0" y="0" width={combinedPct} height="6" className="fill-slate-900" />
                </svg>
              </div>
            </div>
            <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600">
                Pending:{' '}
                <span className="font-mono font-semibold text-rose-700 tabular-nums">
                  {!summary ? '—' : formatINR(displayTotalPending)}
                </span>
              </span>
              {combinedPendingApproval > 0 && (
                <span className="text-[11px] font-mono font-medium text-amber-700 tabular-nums">
                  +{formatINR(combinedPendingApproval)} awaiting approval
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Cable TV & Internet Status Summary Section */}
      <section aria-label="Cable TV and Internet Status Summary" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-display font-semibold text-slate-900">
            Cable TV &amp; Internet Status Summary
          </h2>
          <span className="text-xs text-slate-500">Tap any card to view customers</span>
        </div>

        {/* 4 Clickable Paid & Deactive Status Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => toggleCard('CABLE_PAID')}
            className={`text-left bg-white rounded-xl p-4 border shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 ${
              selectedCard === 'CABLE_PAID'
                ? 'border-blue-600 ring-2 ring-blue-600/20'
                : 'border-blue-200/90 hover:border-blue-400'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 text-xs font-medium text-blue-800">
              <span className="inline-flex items-center gap-1.5 truncate">
                <span className="w-6 h-6 rounded-md bg-blue-50 flex items-center justify-center shrink-0">
                  <Tv className="w-3.5 h-3.5 text-blue-600" />
                </span>
                <span className="truncate">Cable TV – Paid</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            </div>
            <p className="text-xl sm:text-2xl font-display font-bold text-blue-950 mt-2 font-mono tabular-nums tracking-tight">
              {!summary ? '—' : summary.cablePaidCustomers.toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Active &amp; Paid accounts</p>
          </button>

          <button
            type="button"
            onClick={() => toggleCard('CABLE_DEACTIVE')}
            className={`text-left bg-white rounded-xl p-4 border shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 ${
              selectedCard === 'CABLE_DEACTIVE'
                ? 'border-slate-900 ring-2 ring-slate-900/15'
                : 'border-slate-200/90 hover:border-slate-400'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 text-xs font-medium text-slate-700">
              <span className="inline-flex items-center gap-1.5 truncate">
                <span className="w-6 h-6 rounded-md bg-slate-100 flex items-center justify-center shrink-0">
                  <Tv className="w-3.5 h-3.5 text-slate-500" />
                </span>
                <span className="truncate">Cable TV – Deactive</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </div>
            <p className="text-xl sm:text-2xl font-display font-bold text-slate-900 mt-2 font-mono tabular-nums tracking-tight">
              {!summary ? '—' : summary.cableDeactiveCustomers.toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Deactivated Cable connections</p>
          </button>

          <button
            type="button"
            onClick={() => toggleCard('INTERNET_PAID')}
            className={`text-left bg-white rounded-xl p-4 border shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 ${
              selectedCard === 'INTERNET_PAID'
                ? 'border-emerald-600 ring-2 ring-emerald-600/20'
                : 'border-emerald-200/90 hover:border-emerald-400'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 text-xs font-medium text-emerald-800">
              <span className="inline-flex items-center gap-1.5 truncate">
                <span className="w-6 h-6 rounded-md bg-emerald-50 flex items-center justify-center shrink-0">
                  <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                </span>
                <span className="truncate">Internet – Paid</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            </div>
            <p className="text-xl sm:text-2xl font-display font-bold text-emerald-950 mt-2 font-mono tabular-nums tracking-tight">
              {!summary ? '—' : summary.internetPaidCustomers.toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Active &amp; Paid accounts</p>
          </button>

          <button
            type="button"
            onClick={() => toggleCard('INTERNET_DEACTIVE')}
            className={`text-left bg-white rounded-xl p-4 border shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 ${
              selectedCard === 'INTERNET_DEACTIVE'
                ? 'border-slate-900 ring-2 ring-slate-900/15'
                : 'border-slate-200/90 hover:border-slate-400'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 text-xs font-medium text-slate-700">
              <span className="inline-flex items-center gap-1.5 truncate">
                <span className="w-6 h-6 rounded-md bg-slate-100 flex items-center justify-center shrink-0">
                  <Wifi className="w-3.5 h-3.5 text-slate-500" />
                </span>
                <span className="truncate">Internet – Deactive</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </div>
            <p className="text-xl sm:text-2xl font-display font-bold text-slate-900 mt-2 font-mono tabular-nums tracking-tight">
              {!summary ? '—' : summary.internetDeactiveCustomers.toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Deactivated Internet connections</p>
          </button>
        </div>

        {/* Clicked Status Card Searchable List */}
        {selectedCard && (
          <div className="mt-3 bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_2px_8px_rgba(15,23,42,0.05)] cablenet-page-enter">
            <div className="px-4 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {cardTitle} ({filteredCardCustomers.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedCard.endsWith('DEACTIVE')
                    ? 'Deactive services require Owner approval to reactivate.'
                    : 'Paid reflects current payment cycle separately from service status.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenCustomers(isCableDrilldown ? 'CABLE' : 'INTERNET')}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  Open {isCableDrilldown ? 'Cable TV' : 'Internet'} List
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCard(null)}
                  className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg"
                >
                  <X className="w-3.5 h-3.5" />
                  Close
                </button>
              </div>
            </div>

            <div className="p-3 border-b border-slate-100 flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={listSearch}
                  onChange={(e) => setListSearch(e.target.value)}
                  placeholder="Search code, name, mobile, area..."
                  className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:border-slate-400"
                />
              </div>

              {cardAreas.length > 0 && (
                <select
                  value={listArea}
                  onChange={(e) => setListArea(e.target.value)}
                  className="min-h-[42px] px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="ALL">All Areas</option>
                  {cardAreas.map((a) => (
                    <option key={a} value={a}>
                      Area: {a}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
              {filteredCardCustomers.length === 0 ? (
                <div className="py-8 px-4 text-center text-sm text-slate-500">
                  No customers match this category.
                </div>
              ) : (
                filteredCardCustomers.map((c) => {
                  const sub = isCableDrilldown ? c.cable! : c.internet!;
                  return (
                    <div
                      key={`${selectedCard}-${c.id}`}
                      className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-semibold text-slate-500">
                            {c.customerCode}
                          </span>
                          <span className="text-sm font-bold text-slate-900 truncate">
                            {c.name}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600">
                          {c.mobile || 'No mobile'} · {c.area || 'No area'} ·{' '}
                          <span
                            className={`font-semibold ${
                              isCableDrilldown ? 'text-blue-700' : 'text-emerald-700'
                            }`}
                          >
                            {isCableDrilldown ? 'Cable TV' : 'Internet Broadband'}
                          </span>
                        </p>
                        <div className="flex items-center gap-3 flex-wrap text-xs">
                          <ServiceStatusLabelView isActive={sub.isActive} />
                          <PaymentStatusLabelView status={sub.paymentStatus} />
                          <span className="font-mono text-slate-700 tabular-nums">
                            Bill: {formatINR(sub.monthlyCharge)}
                          </span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            Due: {formatINR(sub.outstanding)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onCollectForCustomer(c.id)}
                          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#091836] text-white text-xs font-semibold hover:bg-[#0f2552]"
                        >
                          Collect
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectCustomer(c.id)}
                          className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
                        >
                          Profile
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </section>

      {/* Quick Actions */}
      <section aria-label="Quick Actions" className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('today')}
          className="col-span-2 min-h-[68px] p-4 rounded-xl bg-gradient-to-r from-[#091836] to-[#132c5f] text-white shadow-[0_4px_14px_rgba(9,24,54,0.2)] hover:shadow-[0_6px_18px_rgba(9,24,54,0.25)] active:scale-[0.99] transition-all duration-150 flex items-center justify-between gap-3 text-left"
        >
          <div className="min-w-0">
            <span className="block text-sm sm:text-base font-bold">
              Today&apos;s Collection (Add One by One &amp; Submit)
            </span>
            <span className="block text-xs text-slate-300 mt-0.5">
              Add payments customer by customer, then submit all totally to Owner for approval
            </span>
          </div>
          <span className="w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
            <ArrowRight className="w-4 h-4 text-emerald-300" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenCustomers('ALL')}
          className="min-h-[84px] p-4 rounded-xl bg-white border border-slate-200/90 text-slate-900 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-slate-300 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 flex flex-col justify-between text-left"
        >
          <div className="flex items-center justify-between w-full">
            <span className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center">
              <Users className="w-4 h-4 text-blue-600" />
            </span>
            <ArrowRight className="w-4 h-4 text-slate-400" />
          </div>
          <span className="mt-3 text-sm sm:text-base font-semibold">All Customers</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pending')}
          className="min-h-[84px] p-4 rounded-xl bg-white border border-slate-200/90 text-slate-900 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-rose-300 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 flex flex-col justify-between text-left"
        >
          <div className="flex items-center justify-between w-full">
            <span className="w-8 h-8 rounded-lg bg-rose-50 flex items-center justify-center">
              <AlertCircle className="w-4 h-4 text-rose-600" />
            </span>
            {displayTotalPendingCount !== undefined && (
              <span className="font-mono text-xs font-semibold tabular-nums text-rose-700">
                {displayTotalPendingCount} due
              </span>
            )}
          </div>
          <span className="mt-3 text-sm sm:text-base font-semibold">Pending Customers</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('entries')}
          className="min-h-[84px] p-4 rounded-xl bg-white border border-slate-200/90 text-slate-900 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-slate-300 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 flex flex-col justify-between text-left"
        >
          <div className="flex items-center justify-between w-full">
            <span className="w-8 h-8 rounded-lg bg-amber-50 flex items-center justify-center">
              <Clock className="w-4 h-4 text-amber-600" />
            </span>
            {pendingReviewCount > 0 && (
              <span className="font-mono text-xs font-semibold tabular-nums text-amber-700">
                {pendingReviewCount} pending
              </span>
            )}
          </div>
          <span className="mt-3 text-sm sm:text-base font-semibold">Pending Entries</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('handover')}
          className="min-h-[84px] p-4 rounded-xl bg-white border border-slate-200/90 text-slate-900 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-slate-300 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 flex flex-col justify-between text-left"
        >
          <div className="flex items-center justify-between w-full">
            <span className="w-8 h-8 rounded-lg bg-emerald-50 flex items-center justify-center">
              <HandCoins className="w-4 h-4 text-emerald-600" />
            </span>
            <ArrowRight className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-3">
            <span className="block text-sm sm:text-base font-semibold">Daily Handover</span>
            <span className="block text-[11px] text-slate-500 truncate">{handoverStatusLabel}</span>
          </div>
        </button>
      </section>

      {/* Consolidated Today's Collection (Cable & Internet lists + Single Approval Message) */}
      <TodayCollectionPanel user={user} refreshKey={payments.length} compactDefault />

      {/* Today's Recent Payment Entries */}
      <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/40 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-display font-semibold text-slate-900">Today&apos;s Recent Payment Entries</h2>
            <p className="text-xs text-slate-500">{todayDate}</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('entries')}
            className="text-xs font-semibold text-blue-700 hover:underline px-2 py-1"
          >
            View All Entries
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {offlineQueue.map((item) => (
            <div
              key={item.idempotencyKey}
              className="p-4 bg-amber-50/50 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {item.customerName}{' '}
                  <span className="font-mono text-xs font-normal text-slate-500">
                    ({item.customerCode})
                  </span>
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  {item.serviceSelection === 'BOTH'
                    ? 'Cable & Internet'
                    : item.serviceSelection === 'CABLE'
                      ? 'Cable TV'
                      : 'Internet'}{' '}
                  · {item.method} · Queued Offline
                </p>
                <p className="text-[11px] font-semibold text-amber-800 mt-1">
                  Queued Offline — Not Approved
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                  {formatINR(item.totalAmount)}
                </p>
              </div>
            </div>
          ))}

          {todayPayments.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onNavigate('entries')}
              className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {p.customerName}{' '}
                  <span className="font-mono text-xs font-normal text-slate-500">
                    ({p.customerCode})
                  </span>
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {p.serviceSelection === 'BOTH'
                    ? 'Cable & Internet'
                    : p.serviceSelection === 'CABLE'
                      ? 'Cable TV'
                      : 'Internet'}{' '}
                  · {p.method === 'UPI' && p.upiRecipient ? `UPI (${p.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'})` : p.method} · {formatDateTimeIST(p.createdAt)}
                </p>
                <div className="mt-1">
                  <ApprovalStatusLabelView
                    status={p.approvalStatus}
                    notSubmitted={p.approvalStatus === 'PENDING_APPROVAL' && !p.handoverId}
                  />
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                  {formatINR(p.totalAmount)}
                </p>
                <p className="text-[11px] font-mono text-slate-500 mt-0.5">{p.receiptNumber}</p>
              </div>
            </button>
          ))}

          {todayPayments.length === 0 && offlineQueue.length === 0 && (
            <div className="py-10 px-4 text-center">
              <IndianRupee className="w-7 h-7 text-slate-300 mx-auto mb-1.5" />
              <p className="text-sm font-semibold text-slate-800">No collections recorded today</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Tap <strong>Today&apos;s Collection</strong> above to record your first entry.
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
