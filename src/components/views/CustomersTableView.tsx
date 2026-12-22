import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Plus,
  RotateCcw,
  Search,
  Tv,
  Users,
  Wifi,
} from 'lucide-react';
import { formatDateDisplay, formatINR } from '../../lib/format.ts';
import type { AuthUser, CustomerRecord } from '../../lib/types.ts';
import type { StatusChangeTarget } from '../modals/StatusChangeModal.tsx';
import { PaymentStatusLabelView, ReminderLabelView, ServiceStatusLabelView } from '../StatusText.tsx';

interface CustomersTableViewProps {
  mode: 'ALL' | 'CABLE' | 'INTERNET';
  user: AuthUser;
  customers: CustomerRecord[];
  loading: boolean;
  onAddCustomer: () => void;
  onSelectCustomer: (customerId: string) => void;
  onRecordPayment: (customerId: string) => void;
  onRequestStatusChange: (target: StatusChangeTarget) => void;
}

const PAGE_SIZE = 25;

export function CustomersTableView({
  mode,
  user,
  customers,
  loading,
  onAddCustomer,
  onSelectCustomer,
  onRecordPayment,
  onRequestStatusChange,
}: CustomersTableViewProps) {
  const [search, setSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState('ALL');
  const [serviceStatusFilter, setServiceStatusFilter] = useState<'ALL' | 'ACTIVE' | 'DEACTIVE'>('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [reminderFilter, setReminderFilter] = useState('ALL');
  const [sortField, setSortField] = useState<'code' | 'name' | 'outstanding'>('code');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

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

  const hasActiveFilters =
    search.trim() !== '' ||
    areaFilter !== 'ALL' ||
    serviceStatusFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    reminderFilter !== 'ALL';

  const resetFilters = () => {
    setSearch('');
    setAreaFilter('ALL');
    setServiceStatusFilter('ALL');
    setStatusFilter('ALL');
    setReminderFilter('ALL');
    setPage(1);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = baseList.filter((c) => {
      if (areaFilter !== 'ALL' && (c.area ?? '') !== areaFilter) return false;

      if (mode === 'CABLE' && c.cable) {
        if (serviceStatusFilter === 'ACTIVE' && !c.cable.isActive) return false;
        if (serviceStatusFilter === 'DEACTIVE' && c.cable.isActive) return false;
        if (statusFilter !== 'ALL' && c.cable.paymentStatus !== statusFilter) return false;
        if (reminderFilter === 'DUE_TOMORROW_29' && !c.cable.isDueTomorrow29) return false;
        else if (reminderFilter === 'DUE_TOMORROW_30' && !c.cable.isDueTomorrow30) return false;
        else if (
          reminderFilter === 'DUE_TOMORROW' &&
          !c.cable.isDueTomorrow29 &&
          !c.cable.isDueTomorrow30 &&
          c.cable.reminderStatus !== 'DUE_TOMORROW'
        )
          return false;
        else if (
          reminderFilter !== 'ALL' &&
          reminderFilter !== 'DUE_TOMORROW_29' &&
          reminderFilter !== 'DUE_TOMORROW_30' &&
          reminderFilter !== 'DUE_TOMORROW' &&
          c.cable.reminderStatus !== reminderFilter
        )
          return false;
      } else if (mode === 'INTERNET' && c.internet) {
        if (serviceStatusFilter === 'ACTIVE' && !c.internet.isActive) return false;
        if (serviceStatusFilter === 'DEACTIVE' && c.internet.isActive) return false;
        if (statusFilter !== 'ALL' && c.internet.paymentStatus !== statusFilter) return false;
        if (reminderFilter === 'DUE_TOMORROW_29' && !c.internet.isDueTomorrow29) return false;
        else if (reminderFilter === 'DUE_TOMORROW_30' && !c.internet.isDueTomorrow30) return false;
        else if (
          reminderFilter === 'DUE_TOMORROW' &&
          !c.internet.isDueTomorrow29 &&
          !c.internet.isDueTomorrow30 &&
          c.internet.reminderStatus !== 'DUE_TOMORROW'
        )
          return false;
        else if (
          reminderFilter !== 'ALL' &&
          reminderFilter !== 'DUE_TOMORROW_29' &&
          reminderFilter !== 'DUE_TOMORROW_30' &&
          reminderFilter !== 'DUE_TOMORROW' &&
          c.internet.reminderStatus !== reminderFilter
        )
          return false;
      } else if (mode === 'ALL') {
        const anyActive = (c.cable?.isActive ?? false) || (c.internet?.isActive ?? false);
        if (statusFilter === 'ACTIVE' && !anyActive) return false;
        if (statusFilter === 'DEACTIVE' && anyActive) return false;
        if (statusFilter === 'PENDING' && c.combinedOutstanding <= 0) return false;
        if (
          statusFilter === 'PAID' &&
          c.cable?.paymentStatus !== 'PAID' &&
          c.internet?.paymentStatus !== 'PAID'
        ) {
          return false;
        }
        if (
          statusFilter === 'OWNER_COVERED' &&
          c.cable?.paymentStatus !== 'OWNER_COVERED' &&
          c.internet?.paymentStatus !== 'OWNER_COVERED'
        ) {
          return false;
        }
        if (reminderFilter !== 'ALL') {
          const matchesSvc = (sub: typeof c.cable | typeof c.internet) => {
            if (!sub) return false;
            if (reminderFilter === 'DUE_TOMORROW_29') return Boolean(sub.isDueTomorrow29);
            if (reminderFilter === 'DUE_TOMORROW_30') return Boolean(sub.isDueTomorrow30);
            if (reminderFilter === 'DUE_TOMORROW') {
              return Boolean(
                sub.isDueTomorrow29 || sub.isDueTomorrow30 || sub.reminderStatus === 'DUE_TOMORROW',
              );
            }
            return sub.reminderStatus === reminderFilter;
          };
          if (!matchesSvc(c.cable) && !matchesSvc(c.internet)) return false;
        }
      }

      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        (c.mobile ?? '').toLowerCase().includes(q) ||
        (c.area ?? '').toLowerCase().includes(q) ||
        (c.cable?.stbNumber ?? '').toLowerCase().includes(q) ||
        (c.internet?.broadbandUsername ?? '').toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'code') {
        cmp = a.customerCode.localeCompare(b.customerCode);
      } else if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else {
        const aOut =
          mode === 'CABLE'
            ? (a.cable?.outstanding ?? 0)
            : mode === 'INTERNET'
              ? (a.internet?.outstanding ?? 0)
              : a.combinedOutstanding;
        const bOut =
          mode === 'CABLE'
            ? (b.cable?.outstanding ?? 0)
            : mode === 'INTERNET'
              ? (b.internet?.outstanding ?? 0)
              : b.combinedOutstanding;
        cmp = aOut - bOut;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return list;
  }, [
    baseList,
    areaFilter,
    serviceStatusFilter,
    statusFilter,
    reminderFilter,
    search,
    sortField,
    sortDir,
    mode,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const toggleSort = (field: 'code' | 'name' | 'outstanding') => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const renderSortIcon = (field: 'code' | 'name' | 'outstanding') => {
    if (sortField !== field) return <ArrowUpDown className="w-3 h-3 opacity-60" />;
    return sortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />;
  };

  const accentHeaderClass =
    mode === 'CABLE'
      ? 'bg-blue-50/95 border-b border-blue-200 text-blue-950'
      : mode === 'INTERNET'
        ? 'bg-emerald-50/95 border-b border-emerald-200 text-emerald-950'
        : 'bg-slate-50 border-b border-slate-200 text-slate-700';

  return (
    <div className="space-y-4">
      {mode !== 'ALL' && (
        <div
          className={`rounded-xl px-4 py-3 border flex items-center justify-between gap-3 ${
            mode === 'CABLE'
              ? 'bg-blue-50/70 border-blue-200/90 text-blue-950'
              : 'bg-emerald-50/70 border-emerald-200/90 text-emerald-950'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                mode === 'CABLE'
                  ? 'bg-blue-600 text-white'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              {mode === 'CABLE' ? <Tv className="w-4 h-4" /> : <Wifi className="w-4 h-4" />}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-display font-semibold truncate">
                {mode === 'CABLE' ? 'Cable TV Customers' : 'Internet Broadband Customers'}
              </p>
              <p className="text-xs opacity-80 truncate">
                {mode === 'CABLE'
                  ? 'Separate Cable TV billing, STB numbers, and service statuses'
                  : 'Separate Internet Broadband plans, usernames, and service statuses'}
              </p>
            </div>
          </div>
          <span className="font-mono text-xs font-semibold tabular-nums shrink-0">
            {filtered.length} records
          </span>
        </div>
      )}

      {/* Search, Filters & Sort Toolbar */}
      <div className="bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              aria-label="Search customers"
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, code, mobile, STB, username..."
              className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <select
            value={areaFilter}
            aria-label="Filter by area"
            onChange={(e) => {
              setAreaFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
          >
            <option value="ALL">All Areas</option>
            {areas.map((a) => (
              <option key={a} value={a}>
                Area: {a}
              </option>
            ))}
          </select>

          {mode === 'ALL' ? (
            <>
              <select
                value={statusFilter}
                aria-label="Filter by status"
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active Only</option>
                <option value="DEACTIVE">Deactive Only</option>
                <option value="PENDING">Pending Balance</option>
                <option value="PAID">Paid (Entry Recorded)</option>
                <option value="OWNER_COVERED">Owner Covered</option>
              </select>

              <select
                value={reminderFilter}
                aria-label="Filter by 29/30-day cycle"
                onChange={(e) => {
                  setReminderFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                <option value="ALL">All Cycles (29d/30d)</option>
                <option value="DUE_TOMORROW">Due Tomorrow (29d/30d)</option>
                <option value="DUE_TOMORROW_30">Due Tomorrow (30-Day)</option>
                <option value="DUE_TOMORROW_29">Due Tomorrow (29-Day)</option>
                <option value="DUE_TODAY">Due Today</option>
                <option value="DUE_WITHIN_3_DAYS">Due Within 3 Days</option>
                <option value="OVERDUE">Overdue</option>
              </select>
            </>
          ) : (
            <>
              <select
                value={serviceStatusFilter}
                aria-label="Filter by service status"
                onChange={(e) => {
                  setServiceStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'DEACTIVE');
                  setPage(1);
                }}
                className="min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                <option value="ALL">All Service Statuses</option>
                <option value="ACTIVE">Active Only</option>
                <option value="DEACTIVE">Deactive Only</option>
              </select>

              <select
                value={statusFilter}
                aria-label="Filter by payment status"
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                <option value="ALL">All Payment Statuses</option>
                <option value="PAID">Paid</option>
                <option value="UNPAID">Pending</option>
                <option value="PARTIALLY_PAID">Partially Paid</option>
                <option value="OVERDUE">Overdue</option>
                <option value="OWNER_COVERED">Owner Covered</option>
              </select>

              <select
                value={reminderFilter}
                aria-label="Filter by 29/30-day reminders"
                onChange={(e) => {
                  setReminderFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                <option value="ALL">All Cycles (29d/30d)</option>
                <option value="DUE_TOMORROW">Due Tomorrow (29d/30d)</option>
                <option value="DUE_TOMORROW_30">Due Tomorrow (30-Day)</option>
                <option value="DUE_TOMORROW_29">Due Tomorrow (29-Day)</option>
                <option value="DUE_TODAY">Due Today</option>
                <option value="DUE_WITHIN_3_DAYS">Due Within 3 Days</option>
                <option value="OVERDUE">Overdue</option>
              </select>
            </>
          )}

          <select
            aria-label="Sort customers"
            value={`${sortField}:${sortDir}`}
            onChange={(e) => {
              const [f, d] = e.target.value.split(':') as ['code' | 'name' | 'outstanding', 'asc' | 'desc'];
              setSortField(f);
              setSortDir(d);
            }}
            className="min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
          >
            <option value="code:asc">Sort: Code (A–Z)</option>
            <option value="code:desc">Sort: Code (Z–A)</option>
            <option value="name:asc">Sort: Name (A–Z)</option>
            <option value="outstanding:desc">Sort: Highest Due</option>
            <option value="outstanding:asc">Sort: Lowest Due</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onAddCustomer}
          className={`min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white rounded-xl transition-all active:scale-[0.99] whitespace-nowrap shrink-0 ${
            mode === 'CABLE'
              ? 'bg-blue-600 hover:bg-blue-700'
              : mode === 'INTERNET'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-[#091836] hover:bg-[#0f2552]'
          }`}
        >
          <Plus className="w-4 h-4" />
          Add Customer
        </button>
      </div>

      {/* Table Container with Sticky Header & Mobile Horizontal Scroll */}
      <div
        className={`bg-white rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)] border ${
          mode === 'CABLE'
            ? 'border-blue-200/90'
            : mode === 'INTERNET'
              ? 'border-emerald-200/90'
              : 'border-slate-200/90'
        }`}
      >
        <div className="table-scroll overflow-x-auto max-h-[65vh]">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead className={`sticky top-0 z-10 ${accentHeaderClass}`}>
              <tr>
                <th className="py-3 px-3.5 font-semibold whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('code')}
                    className="inline-flex items-center gap-1 hover:underline"
                  >
                    Code
                    {renderSortIcon('code')}
                  </button>
                </th>
                <th className="py-3 px-3.5 font-semibold whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 hover:underline"
                  >
                    Customer Name
                    {renderSortIcon('name')}
                  </button>
                </th>
                <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Mobile</th>
                <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Area</th>

                {mode === 'ALL' && (
                  <>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Services</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Cable Monthly</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Internet Monthly</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort('outstanding')}
                        className="inline-flex items-center gap-1 hover:underline"
                      >
                        Combined Pending
                        {renderSortIcon('outstanding')}
                      </button>
                    </th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Last Payment</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Service Status</th>
                  </>
                )}

                {mode === 'CABLE' && (
                  <>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">STB Number</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Conn. No</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Monthly Bill</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort('outstanding')}
                        className="inline-flex items-center gap-1 hover:underline"
                      >
                        Cable Outstanding
                        {renderSortIcon('outstanding')}
                      </button>
                    </th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Last Cable Paid</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Last Amt</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Next Due (30d)</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Customer Status</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Payment Status</th>
                  </>
                )}

                {mode === 'INTERNET' && (
                  <>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Username</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Plan / Speed</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Monthly Bill</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort('outstanding')}
                        className="inline-flex items-center gap-1 hover:underline"
                      >
                        Internet Outstanding
                        {renderSortIcon('outstanding')}
                      </button>
                    </th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Last Internet Paid</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Last Amt</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Next Due (30d)</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Customer Status</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Payment Status</th>
                  </>
                )}

                <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Actions</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {loading && baseList.length === 0 ? (
                Array.from({ length: 8 }).map((_, idx) => (
                  <tr key={idx}>
                    {Array.from({ length: mode === 'ALL' ? 11 : 14 }).map((__, cellIdx) => (
                      <td key={cellIdx} className="py-3 px-3.5">
                        <div className="h-3.5 bg-slate-100 rounded animate-pulse w-20" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : paged.length === 0 ? (
                <tr>
                  <td colSpan={14} className="py-14 px-4 text-center">
                    <div className="max-w-sm mx-auto flex flex-col items-center gap-2">
                      <span className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
                        <Users className="w-5 h-5" />
                      </span>
                      <p className="text-sm font-semibold text-slate-800">No matching customers found</p>
                      <p className="text-xs text-slate-500">
                        {hasActiveFilters
                          ? 'Try clearing your search or status filters to see all customer records.'
                          : 'Add a customer record to start tracking billing and payments.'}
                      </p>
                      {hasActiveFilters && (
                        <button
                          type="button"
                          onClick={resetFilters}
                          className="mt-1 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reset Filters
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                paged.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => onSelectCustomer(c.id)}
                    className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-3.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {c.customerCode}
                    </td>
                    <td className="py-3 px-3.5 font-medium text-slate-900 whitespace-nowrap">
                      {c.name}
                    </td>
                    <td className="py-3 px-3.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {c.mobile || '—'}
                    </td>
                    <td className="py-3 px-3.5 text-slate-600 whitespace-nowrap">
                      {c.area || '—'}
                    </td>

                    {mode === 'ALL' && (
                      <>
                        <td className="py-3 px-3.5 whitespace-nowrap text-xs font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            {c.cable && <span className="text-blue-700">Cable TV</span>}
                            {c.cable && c.internet && <span className="text-slate-400">·</span>}
                            {c.internet && <span className="text-emerald-700">Internet</span>}
                          </span>
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums whitespace-nowrap text-blue-800">
                          {c.cable ? formatINR(c.cable.monthlyCharge) : '—'}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums whitespace-nowrap text-emerald-800">
                          {c.internet ? formatINR(c.internet.monthlyCharge) : '—'}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                          {formatINR(c.combinedOutstanding)}
                        </td>
                        <td className="py-3 px-3.5 text-xs text-slate-600 whitespace-nowrap">
                          {formatDateDisplay(c.lastPaymentDate)}
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap text-xs">
                          <div className="flex items-center gap-2">
                            {c.cable && (
                              <span
                                className={
                                  c.cable.isActive
                                    ? 'font-semibold text-blue-700'
                                    : 'font-medium text-slate-500'
                                }
                              >
                                Cable: {c.cable.isActive ? 'Active' : 'Deactive'}
                              </span>
                            )}
                            {c.cable && c.internet && <span className="text-slate-300">·</span>}
                            {c.internet && (
                              <span
                                className={
                                  c.internet.isActive
                                    ? 'font-semibold text-emerald-700'
                                    : 'font-medium text-slate-500'
                                }
                              >
                                Net: {c.internet.isActive ? 'Active' : 'Deactive'}
                              </span>
                            )}
                          </div>
                        </td>
                      </>
                    )}

                    {mode === 'CABLE' && c.cable && (
                      <>
                        <td className="py-3 px-3.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {c.cable.stbNumber || '—'}
                        </td>
                        <td className="py-3 px-3.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {c.cable.connectionNumber || '—'}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums whitespace-nowrap text-blue-800">
                          {formatINR(c.cable.monthlyCharge)}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-blue-900">
                          <div>{formatINR(c.cable.outstanding)}</div>
                          {(c.cable.pendingApprovalAmount ?? 0) > 0 && (
                            <div className="text-[10px] font-sans font-medium text-amber-700">
                              -{formatINR(c.cable.pendingApprovalAmount)} awaiting approval
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3.5 text-xs text-slate-600 whitespace-nowrap">
                          {formatDateDisplay(c.cable.lastPaymentDate)}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                          {formatINR(c.cable.lastPaymentAmount)}
                        </td>
                        <td className="py-3 px-3.5 text-xs whitespace-nowrap">
                          <div className="flex flex-col">
                            <span>{formatDateDisplay(c.cable.nextDueDate)}</span>
                            <ReminderLabelView tag={c.cable.reminderStatus} />
                            {c.cable.cycleDay !== undefined && c.cable.cycleDay !== null && (
                              <span className="text-[10px] text-slate-500">
                                Day {c.cable.cycleDay}
                                {c.cable.isDueTomorrow29 ? ' · 29d Tomorrow' : ''}
                                {c.cable.isDueTomorrow30 ? ' · 30d Tomorrow' : ''}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <ServiceStatusLabelView isActive={c.cable.isActive} />
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <PaymentStatusLabelView status={c.cable.paymentStatus} />
                        </td>
                      </>
                    )}

                    {mode === 'INTERNET' && c.internet && (
                      <>
                        <td className="py-3 px-3.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {c.internet.broadbandUsername || '—'}
                        </td>
                        <td className="py-3 px-3.5 text-xs text-slate-600 whitespace-nowrap">
                          {[c.internet.planName, c.internet.speed].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums whitespace-nowrap text-emerald-800">
                          {formatINR(c.internet.monthlyCharge)}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-emerald-900">
                          <div>{formatINR(c.internet.outstanding)}</div>
                          {(c.internet.pendingApprovalAmount ?? 0) > 0 && (
                            <div className="text-[10px] font-sans font-medium text-amber-700">
                              -{formatINR(c.internet.pendingApprovalAmount)} awaiting approval
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3.5 text-xs text-slate-600 whitespace-nowrap">
                          {formatDateDisplay(c.internet.lastPaymentDate)}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                          {formatINR(c.internet.lastPaymentAmount)}
                        </td>
                        <td className="py-3 px-3.5 text-xs whitespace-nowrap">
                          <div className="flex flex-col">
                            <span>{formatDateDisplay(c.internet.nextDueDate)}</span>
                            <ReminderLabelView tag={c.internet.reminderStatus} />
                            {c.internet.cycleDay !== undefined && c.internet.cycleDay !== null && (
                              <span className="text-[10px] text-slate-500">
                                Day {c.internet.cycleDay}
                                {c.internet.isDueTomorrow29 ? ' · 29d Tomorrow' : ''}
                                {c.internet.isDueTomorrow30 ? ' · 30d Tomorrow' : ''}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <ServiceStatusLabelView isActive={c.internet.isActive} />
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <PaymentStatusLabelView status={c.internet.paymentStatus} />
                        </td>
                      </>
                    )}

                    <td
                      className="py-3 px-3.5 whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {user.role === 'OWNER' && mode === 'CABLE' && c.cable && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestStatusChange({
                              customer: c,
                              serviceType: 'CABLE',
                              targetActive: !c.cable!.isActive,
                            })
                          }
                          className={`text-xs font-semibold hover:underline mr-3 ${
                            c.cable.isActive ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {c.cable.isActive ? 'Deactivate' : 'Reactivate'}
                        </button>
                      )}
                      {user.role === 'OWNER' && mode === 'INTERNET' && c.internet && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestStatusChange({
                              customer: c,
                              serviceType: 'INTERNET',
                              targetActive: !c.internet!.isActive,
                            })
                          }
                          className={`text-xs font-semibold hover:underline mr-3 ${
                            c.internet.isActive ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {c.internet.isActive ? 'Deactivate' : 'Reactivate'}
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
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span>
            Showing {paged.length} of {filtered.length} records
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="min-h-[36px] px-3 py-1.5 border border-slate-300 rounded-lg disabled:opacity-40 hover:bg-slate-50 font-medium"
            >
              Previous
            </button>
            <span className="font-mono font-semibold text-slate-800">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="min-h-[36px] px-3 py-1.5 border border-slate-300 rounded-lg disabled:opacity-40 hover:bg-slate-50 font-medium"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
