import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  IndianRupee,
  MessageCircle,
  Phone,
  RotateCcw,
  Search,
  Send,
  Tv,
  UserCheck,
  Users,
  Wifi,
} from 'lucide-react';
import {
  buildWhatsappClickToChatUrl,
  formatDateDisplay,
  formatINR,
  getTodayISTClient,
} from '../../lib/format.ts';
import type { CustomerRecord, PaymentRecord, PaymentStatusLabel } from '../../lib/types.ts';
import { PaymentStatusLabelView, ServiceStatusLabelView } from '../StatusText.tsx';
import type { WorkerCustomerMode } from './WorkerHomeView.tsx';

type CustomerFilter =
  | 'ALL'
  | 'ACTIVE'
  | 'DEACTIVE'
  | 'PAID'
  | 'UNPAID'
  | 'PARTIALLY_PAID'
  | 'DUE_TOMORROW_29'
  | 'DUE_TOMORROW_30';

interface WorkerCustomersViewProps {
  mode: WorkerCustomerMode;
  customers: CustomerRecord[];
  payments?: PaymentRecord[];
  loading: boolean;
  onChangeMode: (mode: WorkerCustomerMode) => void;
  onCollectPayment: (customerId: string) => void;
  onSelectCustomer: (customerId: string) => void;
  onOpenTodayCollection?: () => void;
}

function matchesPaymentStatus(
  c: CustomerRecord,
  mode: 'ALL' | 'CABLE' | 'INTERNET',
  target: PaymentStatusLabel,
): boolean {
  const checkCable = mode === 'ALL' || mode === 'CABLE';
  const checkInternet = mode === 'ALL' || mode === 'INTERNET';

  const cableMatch =
    checkCable &&
    c.cable &&
    (target === 'UNPAID'
      ? c.cable.paymentStatus === 'UNPAID' || c.cable.paymentStatus === 'OVERDUE'
      : c.cable.isActive && c.cable.paymentStatus === target);

  const internetMatch =
    checkInternet &&
    c.internet &&
    (target === 'UNPAID'
      ? c.internet.paymentStatus === 'UNPAID' || c.internet.paymentStatus === 'OVERDUE'
      : c.internet.isActive && c.internet.paymentStatus === target);

  return Boolean(cableMatch || internetMatch);
}

export function WorkerCustomersView({
  mode,
  customers,
  payments = [],
  loading,
  onChangeMode,
  onCollectPayment,
  onSelectCustomer,
  onOpenTodayCollection,
}: WorkerCustomersViewProps) {
  const [search, setSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState('ALL');
  const [filter, setFilter] = useState<CustomerFilter>('ALL');

  const todayStr = getTodayISTClient();
  const unsubmittedBatch = useMemo(() => {
    const rows = payments.filter(
      (p) =>
        p.paymentDate === todayStr &&
        !p.handoverId &&
        (p.approvalStatus === 'PENDING_APPROVAL' || p.approvalStatus === 'CORRECTION_REQUESTED'),
    );
    let cableTotal = 0;
    let internetTotal = 0;
    let total = 0;
    const customerIds = new Set<string>();
    for (const r of rows) {
      cableTotal += r.cableAmount;
      internetTotal += r.internetAmount;
      total += r.totalAmount;
      customerIds.add(r.customerId);
    }
    return {
      count: rows.length,
      cableTotal: Math.round(cableTotal * 100) / 100,
      internetTotal: Math.round(internetTotal * 100) / 100,
      total: Math.round(total * 100) / 100,
      customerIds,
    };
  }, [payments, todayStr]);

  const baseList = useMemo(() => {
    if (mode === 'CABLE') return customers.filter((c) => Boolean(c.cable));
    if (mode === 'INTERNET') return customers.filter((c) => Boolean(c.internet));
    return customers;
  }, [customers, mode]);

  const areas = useMemo(() => {
    const set = new Set<string>();
    for (const c of baseList) {
      if (c.area) set.add(c.area);
    }
    return Array.from(set).sort();
  }, [baseList]);

  const hasFilters = search.trim() !== '' || areaFilter !== 'ALL' || filter !== 'ALL';

  const resetFilters = () => {
    setSearch('');
    setAreaFilter('ALL');
    setFilter('ALL');
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return baseList.filter((c) => {
      if (areaFilter !== 'ALL' && (c.area ?? '') !== areaFilter) return false;

      if (q) {
        const matchesQuery =
          c.name.toLowerCase().includes(q) ||
          c.customerCode.toLowerCase().includes(q) ||
          (c.mobile ?? '').toLowerCase().includes(q) ||
          (c.alternateMobile ?? '').toLowerCase().includes(q) ||
          (c.area ?? '').toLowerCase().includes(q) ||
          (c.cable?.stbNumber ?? '').toLowerCase().includes(q) ||
          (c.internet?.broadbandUsername ?? '').toLowerCase().includes(q);
        if (!matchesQuery) return false;
      }

      switch (filter) {
        case 'ACTIVE':
          if (mode === 'CABLE') return Boolean(c.cable?.isActive);
          if (mode === 'INTERNET') return Boolean(c.internet?.isActive);
          return Boolean(c.cable?.isActive || c.internet?.isActive);
        case 'DEACTIVE':
          if (mode === 'CABLE') return Boolean(c.cable && !c.cable.isActive);
          if (mode === 'INTERNET') return Boolean(c.internet && !c.internet.isActive);
          return Boolean((c.cable && !c.cable.isActive) || (c.internet && !c.internet.isActive));
        case 'PAID':
          return matchesPaymentStatus(c, mode, 'PAID');
        case 'UNPAID':
          return matchesPaymentStatus(c, mode, 'UNPAID');
        case 'PARTIALLY_PAID':
          return matchesPaymentStatus(c, mode, 'PARTIALLY_PAID');
        case 'DUE_TOMORROW_29':
          if (mode === 'CABLE') return Boolean(c.cable?.isDueTomorrow29);
          if (mode === 'INTERNET') return Boolean(c.internet?.isDueTomorrow29);
          return Boolean(c.cable?.isDueTomorrow29 || c.internet?.isDueTomorrow29);
        case 'DUE_TOMORROW_30':
          if (mode === 'CABLE') return Boolean(c.cable?.isDueTomorrow30);
          if (mode === 'INTERNET') return Boolean(c.internet?.isDueTomorrow30);
          return Boolean(c.cable?.isDueTomorrow30 || c.internet?.isDueTomorrow30);
        default:
          return true;
      }
    });
  }, [baseList, areaFilter, search, filter, mode]);

  const filterOptions: Array<{ id: CustomerFilter; label: string }> = [
    { id: 'ALL', label: mode === 'ALL' ? 'All Customers' : 'All in Service' },
    { id: 'ACTIVE', label: 'Active' },
    { id: 'DEACTIVE', label: 'Deactive' },
    { id: 'PAID', label: 'Paid' },
    { id: 'UNPAID', label: 'Pending' },
    { id: 'PARTIALLY_PAID', label: 'Partially Paid' },
    { id: 'DUE_TOMORROW_30', label: 'Due Tomorrow (30d)' },
    { id: 'DUE_TOMORROW_29', label: 'Due Tomorrow (29d)' },
  ];

  return (
    <div className="space-y-4 max-w-5xl mx-auto">
      {/* Live Daily Collection Batch Banner (Single Approval) */}
      {unsubmittedBatch.count > 0 && (
        <div className="sticky top-2 z-20 rounded-2xl bg-[#091836] text-white p-3.5 sm:px-5 shadow-lg border border-blue-400/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-bold">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                {unsubmittedBatch.count} {unsubmittedBatch.count === 1 ? 'customer' : 'customers'} added to today&apos;s list
              </span>
              <span className="font-mono text-sm font-extrabold text-emerald-300 tabular-nums">
                {formatINR(unsubmittedBatch.total)}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Cable: {formatINR(unsubmittedBatch.cableTotal)} · Internet: {formatINR(unsubmittedBatch.internetTotal)} · Added to Today&apos;s Collection — add next customer, then submit 1 approval to Owner.
            </p>
          </div>
          {onOpenTodayCollection && (
            <button
              type="button"
              onClick={onOpenTodayCollection}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs sm:text-sm font-bold shrink-0 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              Review &amp; Submit Total (1 Approval)
            </button>
          )}
        </div>
      )}

      {/* Separate Service Switcher (Inside All Customers: All Customers / Cable TV / Internet) */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-1.5 grid grid-cols-3 gap-1.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <button
          type="button"
          onClick={() => onChangeMode('ALL')}
          className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all duration-150 ${
            mode === 'ALL'
              ? 'bg-[#091836] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span className="truncate">All Customers</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeMode('CABLE')}
          className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all duration-150 ${
            mode === 'CABLE'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-blue-800 hover:bg-blue-50'
          }`}
        >
          <Tv className="w-4 h-4 shrink-0" />
          <span className="truncate">Cable TV</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeMode('INTERNET')}
          className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all duration-150 ${
            mode === 'INTERNET'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-emerald-800 hover:bg-emerald-50'
          }`}
        >
          <Wifi className="w-4 h-4 shrink-0" />
          <span className="truncate">Internet</span>
        </button>
      </div>

      {/* Search & Filters */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-3.5 space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Customer Name, Mobile Number, or Code..."
              className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-slate-400"
            />
          </div>

          {areas.length > 0 && (
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="min-h-[46px] px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
            >
              <option value="ALL">All Areas</option>
              {areas.map((a) => (
                <option key={a} value={a}>
                  Area: {a}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {filterOptions.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  active
                    ? 'bg-[#091836] text-white border-[#091836]'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            Showing <span className="font-mono font-semibold text-slate-800">{filtered.length}</span> of{' '}
            <span className="font-mono font-semibold text-slate-800">{baseList.length}</span>{' '}
            {mode === 'CABLE'
              ? 'Cable TV customers'
              : mode === 'INTERNET'
                ? 'Internet Broadband customers'
                : 'customers'}
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Customer Cards */}
      {loading && customers.length === 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-56 rounded-xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl py-12 px-4 text-center space-y-2">
          <Users className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">No customers match your search or filter</p>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear Search &amp; Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filtered.map((c) => {
            const displayOutstanding =
              mode === 'CABLE'
                ? (c.cable?.outstanding ?? 0)
                : mode === 'INTERNET'
                  ? (c.internet?.outstanding ?? 0)
                  : c.combinedOutstanding;

            const waMsg = `Hello ${c.name} (${c.customerCode}), your current Palace Cable pending balance is ${formatINR(
              displayOutstanding,
            )}. Please contact us for assistance.`;
            const wa = buildWhatsappClickToChatUrl(c.mobile, waMsg);

            const showCable = mode === 'ALL' || mode === 'CABLE';
            const showInternet = mode === 'ALL' || mode === 'INTERNET';

            return (
              <article
                key={c.id}
                className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:border-slate-300 transition-colors"
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-semibold text-slate-500">
                        {c.customerCode}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-xs text-slate-600 truncate">
                        {c.address || c.area || 'No area set'}
                      </span>
                      {unsubmittedBatch.customerIds.has(c.id) && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          In Today&apos;s List
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900 mt-0.5 truncate">{c.name}</h3>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-600">
                      <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      {c.mobile ? (
                        <a
                          href={`tel:${c.mobile}`}
                          className="font-mono font-medium text-blue-700 hover:underline"
                        >
                          {c.mobile}
                        </a>
                      ) : (
                        <span className="text-slate-400">No mobile number</span>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="block text-[11px] font-medium text-slate-500">
                      {mode === 'CABLE'
                        ? 'Cable Pending'
                        : mode === 'INTERNET'
                          ? 'Internet Pending'
                          : 'Total Pending'}
                    </span>
                    <span
                      className={`font-mono text-base font-bold tabular-nums ${
                        displayOutstanding > 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatINR(displayOutstanding)}
                    </span>
                  </div>
                </div>

                {/* Separate Service Details */}
                <div
                  className={`grid grid-cols-1 ${
                    mode === 'ALL' ? 'sm:grid-cols-2' : ''
                  } gap-2.5`}
                >
                  {showCable && (
                    <div
                      className={`rounded-lg border p-3 ${
                        c.cable
                          ? c.cable.isActive
                            ? 'bg-blue-50/40 border-blue-200'
                            : 'bg-slate-100 border-slate-300'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                          <Tv className="w-3.5 h-3.5 text-blue-600" />
                          Cable TV
                          {c.cable?.stbNumber ? ` · STB ${c.cable.stbNumber}` : ''}
                        </span>
                        {c.cable ? (
                          <ServiceStatusLabelView isActive={c.cable.isActive} />
                        ) : (
                          <span className="text-[11px] text-slate-400">Not Subscribed</span>
                        )}
                      </div>

                      {c.cable && (
                        <div className="mt-2 space-y-1 text-xs">
                          {!c.cable.isActive && (
                            <p className="text-[11px] font-semibold text-rose-700">
                              Deactive Service (Owner manages activation)
                            </p>
                          )}
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">Payment</span>
                            <PaymentStatusLabelView status={c.cable.paymentStatus} />
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">Monthly Bill</span>
                            <span className="font-mono font-medium text-slate-900 tabular-nums">
                              {formatINR(c.cable.monthlyCharge)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">Outstanding</span>
                            <span className="font-mono font-bold text-slate-900 tabular-nums">
                              {formatINR(c.cable.outstanding)}
                            </span>
                          </div>
                          {(c.cable.pendingApprovalAmount ?? 0) > 0 && (
                            <p className="text-[11px] font-medium text-amber-700">
                              Reduced by {formatINR(c.cable.pendingApprovalAmount)} (awaiting owner approval)
                            </p>
                          )}
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">Last Paid</span>
                            <span className="font-mono text-slate-700">
                              {formatDateDisplay(c.cable.lastPaymentDate)}
                            </span>
                          </div>
                          {c.cable.cycleDay !== undefined && c.cable.cycleDay !== null && (
                            <div className="flex items-center justify-between">
                              <span className="text-slate-500">Cycle</span>
                              <span
                                className={`font-medium ${
                                  c.cable.isDueTomorrow29 || c.cable.isDueTomorrow30
                                    ? 'text-blue-700 font-semibold'
                                    : 'text-slate-700'
                                }`}
                              >
                                Day {c.cable.cycleDay}
                                {c.cable.isDueTomorrow29 ? ' · Due Tomorrow (29d)' : ''}
                                {c.cable.isDueTomorrow30 ? ' · Due Tomorrow (30d)' : ''}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {showInternet && (
                    <div
                      className={`rounded-lg border p-3 ${
                        c.internet
                          ? c.internet.isActive
                            ? 'bg-emerald-50/40 border-emerald-200'
                            : 'bg-slate-100 border-slate-300'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                          <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                          Internet
                          {c.internet?.broadbandUsername ? ` · ${c.internet.broadbandUsername}` : ''}
                        </span>
                        {c.internet ? (
                          <ServiceStatusLabelView isActive={c.internet.isActive} />
                        ) : (
                          <span className="text-[11px] text-slate-400">Not Subscribed</span>
                        )}
                      </div>

                      {c.internet && (
                        <div className="mt-2 space-y-1 text-xs">
                          {!c.internet.isActive && (
                            <p className="text-[11px] font-semibold text-rose-700">
                              Deactive Service (Owner manages activation)
                            </p>
                          )}
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">Payment</span>
                            <PaymentStatusLabelView status={c.internet.paymentStatus} />
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">Monthly Bill</span>
                            <span className="font-mono font-medium text-slate-900 tabular-nums">
                              {formatINR(c.internet.monthlyCharge)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">Outstanding</span>
                            <span className="font-mono font-bold text-slate-900 tabular-nums">
                              {formatINR(c.internet.outstanding)}
                            </span>
                          </div>
                          {(c.internet.pendingApprovalAmount ?? 0) > 0 && (
                            <p className="text-[11px] font-medium text-amber-700">
                              Reduced by {formatINR(c.internet.pendingApprovalAmount)} (awaiting owner approval)
                            </p>
                          )}
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500">Last Paid</span>
                            <span className="font-mono text-slate-700">
                              {formatDateDisplay(c.internet.lastPaymentDate)}
                            </span>
                          </div>
                          {c.internet.cycleDay !== undefined && c.internet.cycleDay !== null && (
                            <div className="flex items-center justify-between">
                              <span className="text-slate-500">Cycle</span>
                              <span
                                className={`font-medium ${
                                  c.internet.isDueTomorrow29 || c.internet.isDueTomorrow30
                                    ? 'text-emerald-700 font-semibold'
                                    : 'text-slate-700'
                                }`}
                              >
                                Day {c.internet.cycleDay}
                                {c.internet.isDueTomorrow29 ? ' · Due Tomorrow (29d)' : ''}
                                {c.internet.isDueTomorrow30 ? ' · Due Tomorrow (30d)' : ''}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Actions (Strict Worker Permissions: Collect, View Profile, WhatsApp only) */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onCollectPayment(c.id)}
                    className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-white text-xs font-semibold active:scale-[0.99] transition-all duration-150 ${
                      unsubmittedBatch.customerIds.has(c.id)
                        ? 'bg-blue-700 hover:bg-blue-800'
                        : 'bg-[#091836] hover:bg-[#0f2552]'
                    }`}
                  >
                    <IndianRupee className="w-3.5 h-3.5" />
                    {unsubmittedBatch.customerIds.has(c.id) ? 'Add Another Entry' : 'Add to Collection'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectCustomer(c.id)}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 active:scale-[0.99] transition-all duration-150"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Profile
                  </button>
                  <a
                    href={wa.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open in WhatsApp"
                    aria-label={`Message ${c.name} on WhatsApp`}
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 active:scale-[0.99] transition-all duration-150"
                  >
                    <MessageCircle className="w-4 h-4" />
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
