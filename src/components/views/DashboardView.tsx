import React, { useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  CheckSquare,
  ChevronRight,
  FileSpreadsheet,
  IndianRupee,
  Plus,
  Search,
  Send,
  Tv,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { formatDateDisplay, formatDateTimeIST, formatINR } from '../../lib/format.ts';
import type {
  AuthUser,
  CustomerRecord,
  DailyHandoverRecord,
  DashboardResponse,
  PendingCustomersSummary,
} from '../../lib/types.ts';
import type { NavTab } from '../Layout.tsx';
import type { StatusChangeTarget } from '../modals/StatusChangeModal.tsx';
import { PaymentStatusLabelView, ServiceStatusLabelView } from '../StatusText.tsx';
import { TodayCollectionPanel } from '../TodayCollectionPanel.tsx';

export type DashboardStatusCardFilter =
  | 'ALL_PENDING'
  | 'CABLE_PAID'
  | 'CABLE_DEACTIVE'
  | 'INTERNET_PAID'
  | 'INTERNET_DEACTIVE';

interface DashboardViewProps {
  user: AuthUser;
  data: DashboardResponse | null;
  pendingSummary?: PendingCustomersSummary | null;
  customers: CustomerRecord[];
  pendingHandovers?: DailyHandoverRecord[];
  loading: boolean;
  showImportPrompt: boolean;
  onReviewImport: () => void;
  onAddCustomer: () => void;
  onAddPayment: () => void;
  onSelectCustomer: (customerId: string) => void;
  onRecordPayment: (customerId: string) => void;
  onRequestStatusChange: (target: StatusChangeTarget) => void;
  onNavigate: (tab: NavTab) => void;
}

export function DashboardView({
  user,
  data,
  pendingSummary = null,
  customers,
  pendingHandovers = [],
  loading,
  showImportPrompt,
  onReviewImport,
  onAddCustomer,
  onAddPayment,
  onSelectCustomer,
  onRecordPayment,
  onRequestStatusChange,
  onNavigate,
}: DashboardViewProps) {
  const summary = data?.summary;
  const [selectedCard, setSelectedCard] = useState<DashboardStatusCardFilter | null>(null);
  const [listSearch, setListSearch] = useState('');
  const [listArea, setListArea] = useState('ALL');
  const isSkeleton = loading && !summary;

  const monthLabel = useMemo(() => {
    if (!summary?.currentMonth) return 'This Month';
    const [y, m] = summary.currentMonth.split('-').map(Number);
    if (!y || !m) return summary.currentMonth;
    return new Date(y, m - 1, 1).toLocaleDateString('en-IN', {
      month: 'short',
      year: 'numeric',
    });
  }, [summary?.currentMonth]);

  const toggleCard = (card: DashboardStatusCardFilter) => {
    setSelectedCard((prev) => (prev === card ? null : card));
    setListSearch('');
    setListArea('ALL');
  };

  const baseCardCustomers = useMemo(() => {
    if (!selectedCard) return [];
    switch (selectedCard) {
      case 'ALL_PENDING':
        return customers.filter((c) => c.combinedOutstanding > 0);
      case 'CABLE_PAID':
        return customers.filter(
          (c) => c.cable !== null && c.cable.isActive && c.cable.paymentStatus === 'PAID',
        );
      case 'CABLE_DEACTIVE':
        return customers.filter((c) => c.cable !== null && !c.cable.isActive);
      case 'INTERNET_PAID':
        return customers.filter(
          (c) => c.internet !== null && c.internet.isActive && c.internet.paymentStatus === 'PAID',
        );
      case 'INTERNET_DEACTIVE':
        return customers.filter((c) => c.internet !== null && !c.internet.isActive);
    }
  }, [customers, selectedCard]);

  const cardAreas = useMemo(() => {
    const set = new Set<string>();
    for (const c of baseCardCustomers) {
      if (c.area) set.add(c.area);
    }
    return Array.from(set).sort();
  }, [baseCardCustomers]);

  const filteredCardCustomers = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return baseCardCustomers.filter((c) => {
      if (listArea !== 'ALL' && (c.area ?? '') !== listArea) return false;
      if (!q) return true;
      return (
        c.customerCode.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        (c.mobile ?? '').toLowerCase().includes(q) ||
        (c.area ?? '').toLowerCase().includes(q) ||
        (c.cable?.stbNumber ?? '').toLowerCase().includes(q) ||
        (c.internet?.broadbandUsername ?? '').toLowerCase().includes(q)
      );
    });
  }, [baseCardCustomers, listArea, listSearch]);

  const cardTitle =
    selectedCard === 'ALL_PENDING'
      ? 'Customers with Pending Balance'
      : selectedCard === 'CABLE_PAID'
        ? 'Cable TV – Paid Customers'
        : selectedCard === 'CABLE_DEACTIVE'
          ? 'Cable TV – Deactive Customers'
          : selectedCard === 'INTERNET_PAID'
            ? 'Internet – Paid Customers'
            : selectedCard === 'INTERNET_DEACTIVE'
              ? 'Internet – Deactive Customers'
              : '';

  const isPendingDrilldown = selectedCard === 'ALL_PENDING';
  const isCableDrilldown = selectedCard === 'CABLE_PAID' || selectedCard === 'CABLE_DEACTIVE';
  const isInternetDrilldown = selectedCard === 'INTERNET_PAID' || selectedCard === 'INTERNET_DEACTIVE';

  return (
    <div className="space-y-6">
      {user.role === 'OWNER' && pendingHandovers.length > 0 && (
        <div className="bg-gradient-to-r from-[#eef6ff] via-[#f4f9ff] to-[#e7f2ff] border border-blue-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[0_4px_16px_rgba(37,99,235,0.08)]">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-full bg-gradient-to-br from-[#38bdf8] to-[#0d6efd] text-white flex items-center justify-center shrink-0 shadow-sm">
              <Bell className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-display font-extrabold text-[#0b234d]">
                Daily Collection Approval
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                {pendingHandovers.length === 1
                  ? `${formatDateDisplay(pendingHandovers[0].collectionDate)} • Submitted by ${pendingHandovers[0].workerName} · ${pendingHandovers[0].paymentCount} payments · ${formatINR(pendingHandovers[0].totalCollected)} (Pending)`
                  : `${pendingHandovers.length} consolidated daily collection batches pending approval — no individual customer alerts.`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('approvals')}
            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-5 py-2 bg-[#0d6efd] text-white text-xs sm:text-sm font-bold rounded-full hover:bg-[#0a58ca] transition-colors whitespace-nowrap shrink-0 shadow-xs"
          >
            Open Approval Screen
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {showImportPrompt && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <FileSpreadsheet className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-blue-950">
                Uploaded Cable TV &amp; Internet Datasets Ready to Import
              </h2>
              <p className="text-xs text-blue-800 mt-1">
                Review the preview of your uploaded Cable and Internet customer sheets and save them into your permanent PostgreSQL database.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onReviewImport}
            className="min-h-[40px] px-4 py-2 bg-blue-600 text-white text-xs font-semibold rounded-xl hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            Preview &amp; Import Customers
          </button>
        </div>
      )}

      {/* Row 1: 4 Important Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between transition-shadow hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)]">
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Customers (Separate Services)</p>
              <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                <Users className="w-3.5 h-3.5" />
              </span>
            </div>
            {isSkeleton ? (
              <div className="h-8 w-24 bg-slate-200 rounded animate-pulse mt-2" />
            ) : (
              <p className="text-2xl font-display font-bold text-slate-900 mt-1.5 font-mono tabular-nums">
                {!summary ? '—' : summary.totalCustomers.toLocaleString('en-IN')}
              </p>
            )}
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('cable')}
              className="w-full flex items-center justify-between text-blue-700 hover:underline"
            >
              <span>Cable TV Active</span>
              <span className="font-mono font-semibold tabular-nums">
                {isSkeleton || !summary
                  ? '—'
                  : `${summary.cableActiveCustomers.toLocaleString('en-IN')} / ${summary.cableTotalCustomers.toLocaleString('en-IN')}`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('internet')}
              className="w-full flex items-center justify-between text-emerald-700 hover:underline"
            >
              <span>Internet Active</span>
              <span className="font-mono font-semibold tabular-nums">
                {isSkeleton || !summary
                  ? '—'
                  : `${summary.internetActiveCustomers.toLocaleString('en-IN')} / ${summary.internetTotalCustomers.toLocaleString('en-IN')}`}
              </span>
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between transition-shadow hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)]">
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Today&apos;s Collection</p>
              {summary && (
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {summary.todaysPaymentCount} {summary.todaysPaymentCount === 1 ? 'payment' : 'payments'}
                </span>
              )}
            </div>
            {isSkeleton ? (
              <div className="h-8 w-28 bg-slate-200 rounded animate-pulse mt-2" />
            ) : (
              <p className="text-2xl font-display font-bold text-emerald-700 mt-1.5 font-mono tabular-nums">
                {!summary ? '—' : formatINR(summary.todaysCollection)}
              </p>
            )}
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1 text-xs">
            <div className="flex items-center justify-between text-blue-800">
              <span>Cable TV Today</span>
              <span className="font-mono font-semibold tabular-nums">
                {isSkeleton || !summary ? '—' : formatINR(summary.todaysCableCollection)}
              </span>
            </div>
            <div className="flex items-center justify-between text-emerald-800">
              <span>Internet Today</span>
              <span className="font-mono font-semibold tabular-nums">
                {isSkeleton || !summary ? '—' : formatINR(summary.todaysInternetCollection)}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <span>Cash / UPI Today</span>
              <span className="font-mono tabular-nums">
                {isSkeleton || !summary
                  ? '—'
                  : `${formatINR(summary.todaysCashCollection)} / ${formatINR(summary.todaysUpiCollection)}`}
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
        </div>

        <button
          type="button"
          onClick={() => onNavigate('pending')}
          className="text-left bg-white rounded-xl p-5 flex flex-col justify-between border border-rose-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-rose-400 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-rose-700">Pending Customers</p>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 text-[11px] font-bold font-mono tabular-nums shrink-0">
                {pendingSummary
                  ? `${pendingSummary.totalPendingCustomers} due`
                  : summary?.totalPendingCustomers !== undefined
                    ? `${summary.totalPendingCustomers} due`
                    : '—'}
              </span>
            </div>
            {isSkeleton ? (
              <div className="h-8 w-28 bg-slate-200 rounded animate-pulse mt-2" />
            ) : (
              <p className="text-2xl font-display font-bold text-rose-700 mt-1.5 font-mono tabular-nums">
                {pendingSummary
                  ? formatINR(pendingSummary.totalOutstanding)
                  : !summary
                    ? '—'
                    : formatINR(summary.totalPendingAmount)}
              </p>
            )}
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-blue-800">
              <span>
                Cable Pending
                {pendingSummary
                  ? ` (${pendingSummary.cablePendingCustomers})`
                  : summary?.cablePendingCustomers !== undefined
                    ? ` (${summary.cablePendingCustomers})`
                    : ''}
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {isSkeleton
                  ? '—'
                  : pendingSummary
                    ? formatINR(pendingSummary.cablePendingAmount)
                    : !summary
                      ? '—'
                      : formatINR(summary.cablePendingAmount)}
              </span>
            </div>
            <div className="flex items-center justify-between text-emerald-800">
              <span>
                Internet Pending
                {pendingSummary
                  ? ` (${pendingSummary.internetPendingCustomers})`
                  : summary?.internetPendingCustomers !== undefined
                    ? ` (${summary.internetPendingCustomers})`
                    : ''}
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {isSkeleton
                  ? '—'
                  : pendingSummary
                    ? formatINR(pendingSummary.internetPendingAmount)
                    : !summary
                      ? '—'
                      : formatINR(summary.internetPendingAmount)}
              </span>
            </div>
            <div className="flex items-center justify-between text-rose-700 font-semibold pt-1">
              <span>Open Pending Customers</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </div>
          </div>
        </button>

        {user.role === 'OWNER' ? (
          <button
            type="button"
            onClick={() => onNavigate('approvals')}
            className="text-left bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between hover:border-amber-300 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500">Owner Approvals Pending</p>
                <span className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                  <CheckSquare className="w-3.5 h-3.5" />
                </span>
              </div>
              {isSkeleton ? (
                <div className="h-8 w-16 bg-slate-200 rounded animate-pulse mt-2" />
              ) : (
                <p className="text-2xl font-display font-bold text-amber-700 mt-1.5 font-mono tabular-nums">
                  {!summary
                    ? '—'
                    : summary.pendingHandoversCount.toLocaleString('en-IN')}
                </p>
              )}
              {summary && (
                <p className="text-xs text-slate-600 mt-1 font-mono tabular-nums">
                  {summary.pendingHandoversCount}{' '}
                  {summary.pendingHandoversCount === 1
                    ? 'daily collection awaiting approval'
                    : 'daily collections awaiting approval'}
                </p>
              )}
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
              <span>Review &amp; approve batch</span>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </div>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate('handover')}
            className="text-left bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between hover:border-blue-300 transition-colors"
          >
            <div>
              <p className="text-xs font-medium text-slate-500">My Today&apos;s Submission</p>
              <p className="text-2xl font-display font-bold text-blue-700 mt-1.5 font-mono tabular-nums">
                {isSkeleton || !summary
                  ? '—'
                  : formatINR(summary.workerTodayStats.totalCollected)}
              </p>
              {summary && (
                <p className="text-xs text-slate-600 mt-1 font-mono tabular-nums">
                  {summary.workerTodayStats.totalCount} entries ·{' '}
                  {summary.workerTodayStats.latestHandoverStatus
                    ? `Handover: ${summary.workerTodayStats.latestHandoverStatus}`
                    : 'Not submitted yet'}
                </p>
              )}
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-blue-700 font-medium">
              <span>Submit Today&apos;s Collection</span>
              <ChevronRight className="w-4 h-4 text-blue-500" />
            </div>
          </button>
        )}
      </div>

      {/* Monthly Total vs Collected Breakdown (Cable TV, Internet, Combined) */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-display font-semibold text-slate-900">
            Monthly Total &amp; Collection ({monthLabel})
          </h2>
          <span className="text-xs text-slate-500">Collected / Monthly Billed Total</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(() => {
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

            return (
              <>
                <div className="bg-white border border-blue-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-800">
                        <Tv className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        Cable TV — {monthLabel}
                      </span>
                      {!isSkeleton && summary && (
                        <span className="text-[11px] font-mono font-semibold text-blue-700 tabular-nums">
                          {cablePct}% collected
                        </span>
                      )}
                    </div>
                    {isSkeleton ? (
                      <div className="h-7 w-40 bg-blue-100 rounded animate-pulse mt-2.5" />
                    ) : (
                      <p className="mt-2 font-mono tabular-nums flex flex-wrap items-baseline gap-1.5">
                        <span className="text-xl font-display font-bold text-blue-950">
                          {!summary ? '—' : formatINR(cableCollected)}
                        </span>
                        <span className="text-sm font-semibold text-slate-500">
                          / {!summary ? '—' : formatINR(cableTotal)}
                        </span>
                      </p>
                    )}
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
                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600">
                      Pending:{' '}
                      <span className="font-mono font-semibold text-rose-700 tabular-nums">
                        {isSkeleton || !summary ? '—' : formatINR(summary.cablePendingAmount)}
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
                      {!isSkeleton && summary && (
                        <span className="text-[11px] font-mono font-semibold text-emerald-700 tabular-nums">
                          {internetPct}% collected
                        </span>
                      )}
                    </div>
                    {isSkeleton ? (
                      <div className="h-7 w-40 bg-emerald-100 rounded animate-pulse mt-2.5" />
                    ) : (
                      <p className="mt-2 font-mono tabular-nums flex flex-wrap items-baseline gap-1.5">
                        <span className="text-xl font-display font-bold text-emerald-950">
                          {!summary ? '—' : formatINR(internetCollected)}
                        </span>
                        <span className="text-sm font-semibold text-slate-500">
                          / {!summary ? '—' : formatINR(internetTotal)}
                        </span>
                      </p>
                    )}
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
                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600">
                      Pending:{' '}
                      <span className="font-mono font-semibold text-rose-700 tabular-nums">
                        {isSkeleton || !summary ? '—' : formatINR(summary.internetPendingAmount)}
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
                      {!isSkeleton && summary && (
                        <span className="text-[11px] font-mono font-semibold text-slate-700 tabular-nums">
                          {combinedPct}% collected
                        </span>
                      )}
                    </div>
                    {isSkeleton ? (
                      <div className="h-7 w-40 bg-slate-200 rounded animate-pulse mt-2.5" />
                    ) : (
                      <p className="mt-2 font-mono tabular-nums flex flex-wrap items-baseline gap-1.5">
                        <span className="text-xl font-display font-bold text-slate-900">
                          {!summary ? '—' : formatINR(combinedCollected)}
                        </span>
                        <span className="text-sm font-semibold text-slate-500">
                          / {!summary ? '—' : formatINR(combinedTotal)}
                        </span>
                      </p>
                    )}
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
                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600">
                      Pending:{' '}
                      <span className="font-mono font-semibold text-rose-700 tabular-nums">
                        {isSkeleton || !summary ? '—' : formatINR(summary.totalPendingAmount)}
                      </span>
                    </span>
                    {combinedPendingApproval > 0 && (
                      <span className="text-[11px] font-mono font-medium text-amber-700 tabular-nums">
                        +{formatINR(combinedPendingApproval)} awaiting approval
                      </span>
                    )}
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      </div>

      {/* Row 2: 4 Clickable Paid & Deactive Status Cards */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-display font-semibold text-slate-900">
            Cable TV &amp; Internet Status Summary
          </h2>
          <span className="text-xs text-slate-500">Click any card to view customer list</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => toggleCard('CABLE_PAID')}
            className={`text-left bg-white rounded-xl p-5 border shadow-[0_1px_3px_rgba(15,23,42,0.04)] active:scale-[0.99] transition-all ${
              selectedCard === 'CABLE_PAID'
                ? 'border-blue-600 ring-2 ring-blue-600/20'
                : 'border-blue-200/90 hover:border-blue-400 hover:shadow-[0_4px_12px_rgba(37,99,235,0.08)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-blue-800">
              <span className="inline-flex items-center gap-1.5">
                <Tv className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                Cable TV – Paid Customers
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            </div>
            {isSkeleton ? (
              <div className="h-7 w-16 bg-blue-100 rounded animate-pulse mt-2.5" />
            ) : (
              <p className="text-2xl font-display font-bold text-blue-950 mt-2 font-mono tabular-nums">
                {!summary ? '—' : summary.cablePaidCustomers.toLocaleString('en-IN')}
              </p>
            )}
            <p className="text-xs text-slate-500 mt-1">
              Active Cable TV paid via payment entry
            </p>
          </button>

          <button
            type="button"
            onClick={() => toggleCard('CABLE_DEACTIVE')}
            className={`text-left bg-white rounded-xl p-5 border shadow-[0_1px_3px_rgba(15,23,42,0.04)] active:scale-[0.99] transition-all ${
              selectedCard === 'CABLE_DEACTIVE'
                ? 'border-slate-900 ring-2 ring-slate-900/15'
                : 'border-slate-200/90 hover:border-slate-400 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <Tv className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                Cable TV – Deactive Customers
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </div>
            {isSkeleton ? (
              <div className="h-7 w-16 bg-slate-200 rounded animate-pulse mt-2.5" />
            ) : (
              <p className="text-2xl font-display font-bold text-slate-900 mt-2 font-mono tabular-nums">
                {!summary ? '—' : summary.cableDeactiveCustomers.toLocaleString('en-IN')}
              </p>
            )}
            <p className="text-xs text-slate-500 mt-1">
              Deactivated Cable TV connections
            </p>
          </button>

          <button
            type="button"
            onClick={() => toggleCard('INTERNET_PAID')}
            className={`text-left bg-white rounded-xl p-5 border shadow-[0_1px_3px_rgba(15,23,42,0.04)] active:scale-[0.99] transition-all ${
              selectedCard === 'INTERNET_PAID'
                ? 'border-emerald-600 ring-2 ring-emerald-600/20'
                : 'border-emerald-200/90 hover:border-emerald-400 hover:shadow-[0_4px_12px_rgba(5,150,105,0.08)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-emerald-800">
              <span className="inline-flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                Internet – Paid Customers
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            </div>
            {isSkeleton ? (
              <div className="h-7 w-16 bg-emerald-100 rounded animate-pulse mt-2.5" />
            ) : (
              <p className="text-2xl font-display font-bold text-emerald-950 mt-2 font-mono tabular-nums">
                {!summary ? '—' : summary.internetPaidCustomers.toLocaleString('en-IN')}
              </p>
            )}
            <p className="text-xs text-slate-500 mt-1">
              Active Internet paid via payment entry
            </p>
          </button>

          <button
            type="button"
            onClick={() => toggleCard('INTERNET_DEACTIVE')}
            className={`text-left bg-white rounded-xl p-5 border shadow-[0_1px_3px_rgba(15,23,42,0.04)] active:scale-[0.99] transition-all ${
              selectedCard === 'INTERNET_DEACTIVE'
                ? 'border-slate-900 ring-2 ring-slate-900/15'
                : 'border-slate-200/90 hover:border-slate-400 hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                Internet – Deactive Customers
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </div>
            {isSkeleton ? (
              <div className="h-7 w-16 bg-slate-200 rounded animate-pulse mt-2.5" />
            ) : (
              <p className="text-2xl font-display font-bold text-slate-900 mt-2 font-mono tabular-nums">
                {!summary ? '—' : summary.internetDeactiveCustomers.toLocaleString('en-IN')}
              </p>
            )}
            <p className="text-xs text-slate-500 mt-1">
              Deactivated Internet connections
            </p>
          </button>
        </div>
      </div>

      {/* Clicked Status Card Searchable Table */}
      {selectedCard && (
        <section className="bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl overflow-hidden cablenet-page-enter">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {cardTitle} ({filteredCardCustomers.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isPendingDrilldown
                  ? 'All active and past-due customers with current pending balance. Balances reduce immediately as customers pay or workers submit payment entries.'
                  : selectedCard.endsWith('DEACTIVE')
                    ? 'Deactive services are excluded from active counts and future billing, while previous balances and history are preserved.'
                    : 'Only customers with a recorded payment entry are marked Paid.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onNavigate(
                    isPendingDrilldown
                      ? 'customers'
                      : isCableDrilldown
                        ? 'cable'
                        : 'internet',
                  )
                }
                className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                Open{' '}
                {isPendingDrilldown
                  ? 'All Customers'
                  : isCableDrilldown
                    ? 'Cable TV'
                    : 'Internet'}{' '}
                Tab
              </button>
              <button
                type="button"
                onClick={() => setSelectedCard(null)}
                className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg"
              >
                <X className="w-3.5 h-3.5" />
                Close
              </button>
            </div>
          </div>

          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Search code, name, mobile, area..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {cardAreas.length > 0 && (
              <select
                value={listArea}
                onChange={(e) => setListArea(e.target.value)}
                className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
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

          <div className="table-scroll overflow-x-auto max-h-[55vh]">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead
                className={`sticky top-0 z-10 border-b ${
                  isCableDrilldown
                    ? 'bg-blue-50/90 border-blue-200 text-blue-950'
                    : isInternetDrilldown
                      ? 'bg-emerald-50/90 border-emerald-200 text-emerald-950'
                      : 'bg-rose-50/90 border-rose-200 text-rose-950'
                }`}
              >
                <tr>
                  <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Customer Code</th>
                  <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Customer Name</th>
                  <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Mobile Number</th>
                  <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Area</th>
                  <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Service</th>
                  <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">
                    Monthly Bill
                  </th>
                  <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">
                    Pending Balance
                  </th>
                  <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Customer Status</th>
                  <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Payment Status</th>
                  <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCardCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-slate-500">
                      No customers match this category.
                    </td>
                  </tr>
                ) : (
                  filteredCardCustomers.map((c) => {
                    if (isPendingDrilldown) {
                      const monthlyTotal =
                        (c.cable?.monthlyCharge ?? 0) + (c.internet?.monthlyCharge ?? 0);
                      const primaryStatus =
                        c.cable && c.cable.outstanding > 0
                          ? c.cable.paymentStatus
                          : c.internet?.paymentStatus ?? 'UNPAID';
                      return (
                        <tr
                          key={`${selectedCard}-${c.id}`}
                          onClick={() => onSelectCustomer(c.id)}
                          className="hover:bg-slate-50 cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-3.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                            {c.customerCode}
                          </td>
                          <td className="py-2.5 px-3.5 font-medium text-slate-900 whitespace-nowrap">
                            {c.name}
                          </td>
                          <td className="py-2.5 px-3.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                            {c.mobile || '—'}
                          </td>
                          <td className="py-2.5 px-3.5 text-slate-600 whitespace-nowrap">
                            {c.area || '—'}
                          </td>
                          <td className="py-2.5 px-3.5 text-xs font-medium whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              {c.cable && c.cable.outstanding > 0 && (
                                <span className="text-blue-700">
                                  Cable ({formatINR(c.cable.outstanding)})
                                </span>
                              )}
                              {c.cable &&
                                c.cable.outstanding > 0 &&
                                c.internet &&
                                c.internet.outstanding > 0 && (
                                  <span className="text-slate-400">·</span>
                                )}
                              {c.internet && c.internet.outstanding > 0 && (
                                <span className="text-emerald-700">
                                  Net ({formatINR(c.internet.outstanding)})
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatINR(monthlyTotal)}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-rose-700 tabular-nums whitespace-nowrap">
                            {formatINR(c.combinedOutstanding)}
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <ServiceStatusLabelView isActive={c.isActive} />
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <PaymentStatusLabelView status={primaryStatus} />
                          </td>
                          <td
                            className="py-2.5 px-3.5 whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => onRecordPayment(c.id)}
                              className="text-xs font-semibold text-blue-700 hover:underline mr-3"
                            >
                              Pay
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectCustomer(c.id)}
                              className="text-xs font-medium text-slate-600 hover:underline"
                            >
                              Profile
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    const serviceType = isCableDrilldown ? 'CABLE' : 'INTERNET';
                    const sub = isCableDrilldown ? c.cable! : c.internet!;
                    return (
                      <tr
                        key={`${selectedCard}-${c.id}`}
                        onClick={() => onSelectCustomer(c.id)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-3.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {c.customerCode}
                        </td>
                        <td className="py-2.5 px-3.5 font-medium text-slate-900 whitespace-nowrap">
                          {c.name}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {c.mobile || '—'}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-600 whitespace-nowrap">
                          {c.area || '—'}
                        </td>
                        <td
                          className={`py-2.5 px-3.5 font-medium text-xs whitespace-nowrap ${
                            isCableDrilldown ? 'text-blue-700' : 'text-emerald-700'
                          }`}
                        >
                          {isCableDrilldown ? 'Cable TV' : 'Internet Broadband'}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatINR(sub.monthlyCharge)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                          {formatINR(sub.outstanding)}
                        </td>
                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <ServiceStatusLabelView isActive={sub.isActive} />
                        </td>
                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <PaymentStatusLabelView status={sub.paymentStatus} />
                        </td>
                        <td
                          className="py-2.5 px-3.5 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {user.role === 'OWNER' && (
                            <button
                              type="button"
                              onClick={() =>
                                onRequestStatusChange({
                                  customer: c,
                                  serviceType,
                                  targetActive: !sub.isActive,
                                })
                              }
                              className={`text-xs font-semibold hover:underline mr-3 ${
                                sub.isActive ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {sub.isActive ? 'Deactivate' : 'Reactivate'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRecordPayment(c.id)}
                            className="text-xs font-semibold text-blue-700 hover:underline mr-3"
                          >
                            Pay
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectCustomer(c.id)}
                            className="text-xs font-medium text-slate-600 hover:underline"
                          >
                            Profile
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 4 Frequently Used Shortcut Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={onAddCustomer}
          className="min-h-[48px] flex items-center justify-center gap-2.5 px-4 py-3 bg-[#091836] text-white text-sm font-semibold rounded-xl shadow-xs hover:bg-[#0f2552] active:scale-[0.99] transition-all"
        >
          <Plus className="w-4 h-4 shrink-0" />
          Add Customer
        </button>

        <button
          type="button"
          onClick={onAddPayment}
          className="min-h-[48px] flex items-center justify-center gap-2.5 px-4 py-3 bg-blue-600 text-white text-sm font-semibold rounded-xl shadow-xs hover:bg-blue-700 active:scale-[0.99] transition-all"
        >
          <IndianRupee className="w-4 h-4 shrink-0" />
          Add Payment
        </button>

        <button
          type="button"
          onClick={() => onNavigate('customers')}
          className="min-h-[48px] flex items-center justify-center gap-2.5 px-4 py-3 bg-white text-slate-800 border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] text-sm font-semibold rounded-xl hover:bg-slate-50 active:scale-[0.99] transition-all"
        >
          <Users className="w-4 h-4 shrink-0" />
          View Customers
        </button>

        {user.role === 'OWNER' ? (
          <button
            type="button"
            onClick={() => onNavigate('approvals')}
            className="min-h-[48px] flex items-center justify-center gap-2.5 px-4 py-3 bg-white text-slate-800 border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] text-sm font-semibold rounded-xl hover:bg-slate-50 active:scale-[0.99] transition-all"
          >
            <CheckSquare className="w-4 h-4 shrink-0" />
            Pending Approvals
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate('handover')}
            className="min-h-[48px] flex items-center justify-center gap-2.5 px-4 py-3 bg-emerald-600 text-white text-sm font-semibold rounded-xl shadow-xs hover:bg-emerald-700 active:scale-[0.99] transition-all"
          >
            <Send className="w-4 h-4 shrink-0" />
            Submit Daily Collection
          </button>
        )}
      </div>

      {/* Consolidated Today's Collection (Accessible to both Worker & Owner) */}
      <TodayCollectionPanel user={user} refreshKey={data?.summary.todaysPaymentCount ?? 0} compactDefault />

      {/* Recent Payment & Account Activity */}
      <section className="bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <h2 className="text-sm font-display font-semibold text-slate-900">Recent Activity</h2>
          <button
            type="button"
            onClick={() => onNavigate('payments')}
            className="text-xs font-semibold text-blue-700 hover:underline"
          >
            View Payment Ledger
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {isSkeleton ? (
            <div className="p-5 space-y-3">
              {[1, 2, 3, 4].map((row) => (
                <div key={row} className="flex items-center justify-between gap-4">
                  <div className="h-3.5 w-2/3 bg-slate-100 rounded animate-pulse" />
                  <div className="h-3 w-24 bg-slate-100 rounded animate-pulse" />
                </div>
              ))}
            </div>
          ) : !data || data.recentActivity.length === 0 ? (
            <div className="py-10 px-6 text-center">
              <span className="w-10 h-10 rounded-xl bg-slate-100 text-slate-400 inline-flex items-center justify-center mb-2">
                <Activity className="w-5 h-5" />
              </span>
              <p className="text-sm font-semibold text-slate-800">No recent activity yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Import your customer sheets in Settings or record your first customer payment.
              </p>
            </div>
          ) : (
            data.recentActivity.map((item) => (
              <div
                key={item.id}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-sm hover:bg-slate-50/70 transition-colors"
              >
                <span className="text-slate-800">{item.summary}</span>
                <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                  {item.actorName} · {formatDateTimeIST(item.createdAt)}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
