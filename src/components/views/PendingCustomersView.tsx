import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  IndianRupee,
  MessageCircle,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  Tv,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  buildWhatsappClickToChatUrl,
  fillWhatsappTemplate,
  formatDateDisplay,
  formatDateShort,
  formatINR,
  getTodayISTClient,
} from '../../lib/format.ts';
import type {
  AuthUser,
  PendingCustomersResponse,
  PendingServiceCustomerRow,
  WhatsappReminderRecord,
  WhatsappTemplateRecord,
} from '../../lib/types.ts';
import { useToast } from '../ui/ToastProvider.tsx';

type ServiceFilter = 'ALL' | 'CABLE' | 'INTERNET' | 'BOTH';
type DueFilter = 'ALL' | 'OVERDUE' | 'PARTIAL';
type ReminderFilter = 'ALL' | 'NEEDS_REMINDER' | 'REMINDED';
type MinAmountFilter = '0' | '500' | '1000' | '2000';
type SortOption = 'HIGHEST' | 'LOWEST' | 'MONTHS' | 'NAME' | 'CODE';

function formatRemindedBadge(remindedAt: string): string {
  const remindedDateIST = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(remindedAt));
  if (remindedDateIST === getTodayISTClient()) {
    return 'Reminded today';
  }
  return `Reminded ${formatDateShort(remindedDateIST)}`;
}

interface PendingCustomersViewProps {
  user: AuthUser;
  data: PendingCustomersResponse | null;
  templates: WhatsappTemplateRecord[];
  loading: boolean;
  onRefresh: () => void;
  onSelectCustomer: (customerId: string) => void;
  onCollectPayment: (customerId: string) => void;
}

function formatMonthShort(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', {
    month: 'short',
    year: '2-digit',
  });
}

function buildReminderMessage(
  row: PendingServiceCustomerRow,
  templates: WhatsappTemplateRecord[],
): string {
  const serviceLabel = row.serviceType === 'CABLE' ? 'Cable TV' : 'Internet Broadband';
  const monthsLabel =
    row.pendingMonths.length > 0
      ? row.pendingMonths.map(formatMonthShort).join(', ')
      : `${row.pendingMonthsCount} month(s)`;

  const tpl =
    templates.find((t) =>
      row.hasOverdue ? t.key === 'overdue_reminder' : t.key === 'payment_reminder',
    ) ?? templates.find((t) => t.key === 'payment_reminder');

  if (tpl?.body) {
    return fillWhatsappTemplate(tpl.body, {
      name: row.name,
      customerName: row.name,
      code: row.customerCode,
      customerCode: row.customerCode,
      service: serviceLabel,
      amount: formatINR(row.outstanding),
      pendingAmount: formatINR(row.outstanding),
      dueDate: row.nextDueDate ? formatDateDisplay(row.nextDueDate) : 'Immediately',
      months: monthsLabel,
    });
  }

  return `Hello ${row.name} (${row.customerCode}), your pending ${serviceLabel} bill is ${formatINR(
    row.outstanding,
  )} (${monthsLabel}).${
    row.lastPaymentDate
      ? ` Last payment: ${formatINR(row.lastPaymentAmount)} on ${formatDateDisplay(row.lastPaymentDate)}.`
      : ''
  } Kindly arrange payment at your earliest convenience. Thank you!`;
}

function StatusTag({ row }: { row: PendingServiceCustomerRow }) {
  if (row.paymentStatus === 'OVERDUE') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap">
        Overdue
      </span>
    );
  }
  if (row.paymentStatus === 'PARTIALLY_PAID') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
        Partial Paid
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">
      Unpaid
    </span>
  );
}

export function PendingCustomersView({
  user,
  data,
  templates,
  loading,
  onRefresh,
  onSelectCustomer,
  onCollectPayment,
}: PendingCustomersViewProps) {
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState<ServiceFilter>('ALL');
  const [dueFilter, setDueFilter] = useState<DueFilter>('ALL');
  const [reminderFilter, setReminderFilter] = useState<ReminderFilter>('ALL');
  const [minAmount, setMinAmount] = useState<MinAmountFilter>('0');
  const [sortBy, setSortBy] = useState<SortOption>('HIGHEST');
  const [remindersMap, setRemindersMap] = useState<Record<string, WhatsappReminderRecord>>({});
  const [busyReminderKey, setBusyReminderKey] = useState<string | null>(null);

  const loadReminders = useCallback(async () => {
    try {
      const res = await apiRequest<{ reminders: WhatsappReminderRecord[] }>('/api/whatsapp/reminders');
      const next: Record<string, WhatsappReminderRecord> = {};
      for (const r of res.reminders) {
        next[`${r.customerId}:${r.serviceType}`] = r;
      }
      setRemindersMap(next);
    } catch {
      // keep existing UI usable if reminder log lookup fails
    }
  }, []);

  useEffect(() => {
    loadReminders();
  }, [loadReminders]);

  const getReminder = useCallback(
    (customerId: string, serviceType: 'CABLE' | 'INTERNET'): WhatsappReminderRecord | null => {
      return remindersMap[`${customerId}:${serviceType}`] ?? remindersMap[`${customerId}:BOTH`] ?? null;
    },
    [remindersMap],
  );

  const handleRefreshAll = useCallback(() => {
    onRefresh();
    loadReminders();
  }, [onRefresh, loadReminders]);

  const handleMarkReminded = useCallback(
    async (row: PendingServiceCustomerRow, silent = false) => {
      const key = `${row.customerId}:${row.serviceType}`;
      const prev = remindersMap[key];
      const optimistic: WhatsappReminderRecord = {
        customerId: row.customerId,
        serviceType: row.serviceType,
        remindedAt: new Date().toISOString(),
        remindedByName: user.name,
        amount: row.outstanding,
      };
      setRemindersMap((curr) => ({ ...curr, [key]: optimistic }));
      setBusyReminderKey(key);
      try {
        const res = await apiRequest<{ reminder: WhatsappReminderRecord }>('/api/whatsapp/reminders', {
          method: 'POST',
          body: JSON.stringify({
            customerId: row.customerId,
            serviceType: row.serviceType,
            amount: row.outstanding,
          }),
        });
        setRemindersMap((curr) => ({ ...curr, [key]: res.reminder }));
        if (!silent) {
          showToast({
            title: 'Marked reminded',
            description: `${row.name} (${row.serviceType === 'CABLE' ? 'Cable TV' : 'Internet'}) added to reminded list.`,
            variant: 'success',
          });
        }
      } catch (err) {
        setRemindersMap((curr) => {
          const copy = { ...curr };
          if (prev) copy[key] = prev;
          else delete copy[key];
          return copy;
        });
        showToast({
          title: 'Could not save reminder',
          description: err instanceof Error ? err.message : 'Please try again.',
          variant: 'error',
        });
      } finally {
        setBusyReminderKey(null);
      }
    },
    [remindersMap, showToast, user.name],
  );

  const handleClearReminder = useCallback(
    async (row: PendingServiceCustomerRow) => {
      const key = `${row.customerId}:${row.serviceType}`;
      const bothKey = `${row.customerId}:BOTH`;
      const prevSpecific = remindersMap[key];
      const prevBoth = remindersMap[bothKey];
      const targetService = prevSpecific ? row.serviceType : prevBoth ? 'BOTH' : row.serviceType;

      setRemindersMap((curr) => {
        const copy = { ...curr };
        delete copy[`${row.customerId}:${targetService}`];
        return copy;
      });
      setBusyReminderKey(key);
      try {
        await apiRequest(
          `/api/whatsapp/reminders/${row.customerId}?serviceType=${targetService}`,
          { method: 'DELETE' },
        );
        showToast({
          title: 'Reminder cleared',
          description: `${row.name} moved back to Needs Reminder.`,
          variant: 'info',
        });
      } catch (err) {
        setRemindersMap((curr) => {
          const copy = { ...curr };
          if (prevSpecific) copy[key] = prevSpecific;
          if (prevBoth) copy[bothKey] = prevBoth;
          return copy;
        });
        showToast({
          title: 'Could not undo reminder',
          description: err instanceof Error ? err.message : 'Please try again.',
          variant: 'error',
        });
      } finally {
        setBusyReminderKey(null);
      }
    },
    [remindersMap, showToast],
  );

  const hasActiveFilters =
    search.trim() !== '' ||
    serviceFilter !== 'ALL' ||
    dueFilter !== 'ALL' ||
    reminderFilter !== 'ALL' ||
    minAmount !== '0' ||
    sortBy !== 'HIGHEST';

  const resetFilters = () => {
    setSearch('');
    setServiceFilter('ALL');
    setDueFilter('ALL');
    setReminderFilter('ALL');
    setMinAmount('0');
    setSortBy('HIGHEST');
  };

  const applyFilters = useCallback(
    (rows: PendingServiceCustomerRow[], ignoreReminder = false) => {
      const q = search.trim().toLowerCase();
      const min = Number(minAmount) || 0;

      const filtered = rows.filter((r) => {
        if (serviceFilter === 'BOTH' && !r.hasBothPending) return false;
        if (dueFilter === 'OVERDUE' && !r.hasOverdue) return false;
        if (dueFilter === 'PARTIAL' && !r.hasPartial) return false;
        if (min > 0 && r.outstanding < min) return false;
        if (!ignoreReminder && reminderFilter !== 'ALL') {
          const hasRem = Boolean(getReminder(r.customerId, r.serviceType));
          if (reminderFilter === 'REMINDED' && !hasRem) return false;
          if (reminderFilter === 'NEEDS_REMINDER' && hasRem) return false;
        }
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          r.customerCode.toLowerCase().includes(q) ||
          (r.mobile ?? '').toLowerCase().includes(q) ||
          (r.area ?? '').toLowerCase().includes(q)
        );
      });

      filtered.sort((a, b) => {
        switch (sortBy) {
          case 'LOWEST':
            return a.outstanding - b.outstanding || a.customerCode.localeCompare(b.customerCode);
          case 'MONTHS':
            return (
              b.pendingMonthsCount - a.pendingMonthsCount ||
              b.outstanding - a.outstanding
            );
          case 'NAME':
            return a.name.localeCompare(b.name);
          case 'CODE':
            return a.customerCode.localeCompare(b.customerCode);
          case 'HIGHEST':
          default:
            return b.outstanding - a.outstanding || a.customerCode.localeCompare(b.customerCode);
        }
      });

      return filtered;
    },
    [search, serviceFilter, dueFilter, minAmount, reminderFilter, sortBy, getReminder],
  );

  const baseQueueCounts = useMemo(() => {
    const cableBase = serviceFilter === 'INTERNET' ? [] : applyFilters(data?.cablePending ?? [], true);
    const internetBase = serviceFilter === 'CABLE' ? [] : applyFilters(data?.internetPending ?? [], true);
    const combined = [...cableBase, ...internetBase];
    let reminded = 0;
    for (const r of combined) {
      if (getReminder(r.customerId, r.serviceType)) reminded++;
    }
    return {
      total: combined.length,
      reminded,
      needsReminder: combined.length - reminded,
    };
  }, [data?.cablePending, data?.internetPending, serviceFilter, applyFilters, getReminder]);

  const cableRows = useMemo(
    () => (serviceFilter === 'INTERNET' ? [] : applyFilters(data?.cablePending ?? [])),
    [data?.cablePending, serviceFilter, applyFilters],
  );

  const internetRows = useMemo(
    () => (serviceFilter === 'CABLE' ? [] : applyFilters(data?.internetPending ?? [])),
    [data?.internetPending, serviceFilter, applyFilters],
  );

  const cableSubtotal = useMemo(
    () => cableRows.reduce((s, r) => s + r.outstanding, 0),
    [cableRows],
  );
  const internetSubtotal = useMemo(
    () => internetRows.reduce((s, r) => s + r.outstanding, 0),
    [internetRows],
  );

  const summary = data?.summary;
  const isSkeleton = loading && !data;

  const showCableSection = serviceFilter === 'ALL' || serviceFilter === 'CABLE' || serviceFilter === 'BOTH';
  const showInternetSection = serviceFilter === 'ALL' || serviceFilter === 'INTERNET' || serviceFilter === 'BOTH';

  const renderSection = (
    serviceType: 'CABLE' | 'INTERNET',
    rows: PendingServiceCustomerRow[],
    subtotal: number,
  ) => {
    const isCable = serviceType === 'CABLE';
    const Icon = isCable ? Tv : Wifi;
    const headerBg = isCable
      ? 'bg-gradient-to-r from-[#0d6efd] to-[#084fc7]'
      : 'bg-gradient-to-r from-[#0b9e56] to-[#077d42]';
    const borderColor = isCable ? 'border-blue-200/90' : 'border-emerald-200/90';
    const amountColor = isCable ? 'text-blue-900' : 'text-emerald-900';
    const chipBg = isCable
      ? 'bg-blue-50 text-blue-800 border-blue-100'
      : 'bg-emerald-50 text-emerald-800 border-emerald-100';
    const hoverBg = isCable ? 'hover:bg-blue-50/40' : 'hover:bg-emerald-50/40';
    const title = isCable ? 'Cable Pending Customers' : 'Internet Pending Customers';
    const outstandingLabel = isCable ? 'Total Cable Outstanding' : 'Total Internet Outstanding';

    return (
      <section
        className={`bg-white border ${borderColor} rounded-2xl overflow-hidden shadow-[0_2px_10px_rgba(15,23,42,0.05)]`}
      >
        {/* Colored Service Header */}
        <div
          className={`${headerBg} px-4 sm:px-5 py-3.5 text-white flex flex-wrap items-center justify-between gap-3`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4 text-white" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-display font-bold leading-tight truncate">
                {title}
              </h2>
              <p className="text-[11px] text-white/85">
                {rows.length} {rows.length === 1 ? 'customer' : 'customers'} with pending balance
              </p>
            </div>
          </div>

          <div className="text-right">
            <p className="text-[10px] uppercase tracking-wider text-white/80 font-semibold">
              {outstandingLabel}
            </p>
            <p className="text-base sm:text-lg font-mono font-extrabold tabular-nums">
              {formatINR(subtotal)}
            </p>
          </div>
        </div>

        {isSkeleton ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="py-10 px-4 text-center text-sm text-slate-500">
            {hasActiveFilters
              ? `No ${isCable ? 'Cable TV' : 'Internet'} pending customers match your current filters.`
              : `All ${isCable ? 'Cable TV' : 'Internet'} balances are cleared!`}
          </div>
        ) : (
          <>
            {/* Desktop Scrollable Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[920px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    <th className="py-3 px-4">Code</th>
                    <th className="py-3 px-4">Customer Name</th>
                    <th className="py-3 px-4">Mobile</th>
                    <th className="py-3 px-4">Area</th>
                    <th className="py-3 px-4">Pending Months</th>
                    <th className="py-3 px-4 text-right">Monthly Bill</th>
                    <th className="py-3 px-4 text-right">{isCable ? 'Cable Pending' : 'Internet Pending'}</th>
                    <th className="py-3 px-4">Last Payment</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {rows.map((row) => {
                    const reminder = getReminder(row.customerId, row.serviceType);
                    const isBusy = busyReminderKey === `${row.customerId}:${row.serviceType}`;
                    const waUrl = buildWhatsappClickToChatUrl(
                      row.mobile,
                      buildReminderMessage(row, templates),
                    ).url;

                    return (
                      <tr
                        key={`${serviceType}-${row.customerId}`}
                        onClick={() => onSelectCustomer(row.customerId)}
                        className={`${hoverBg} cursor-pointer transition-colors align-top`}
                      >
                        <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-600 whitespace-nowrap">
                          {row.customerCode}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-900">{row.name}</span>
                            <StatusTag row={row} />
                            {row.hasBothPending && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 whitespace-nowrap">
                                Both Due
                              </span>
                            )}
                            {reminder && (
                              <span
                                onClick={(e) => e.stopPropagation()}
                                title={`Reminded by ${reminder.remindedByName}`}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                {formatRemindedBadge(reminder.remindedAt)}
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleClearReminder(row)}
                                  aria-label={`Undo reminded status for ${row.name}`}
                                  title="Undo reminded status"
                                  className="ml-0.5 rounded hover:bg-emerald-200/70 p-0.5 text-emerald-800 disabled:opacity-50"
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              </span>
                            )}
                          </div>
                          {row.pendingApprovalAmount > 0 && (
                            <p className="text-[11px] font-medium text-amber-700 mt-0.5">
                              {formatINR(row.pendingApprovalAmount)} awaiting Owner approval
                            </p>
                          )}
                          {!row.isActive && (
                            <p className="text-[11px] font-medium text-slate-500 mt-0.5">
                              Service currently deactivated
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {row.mobile ? (
                            <a
                              href={`tel:${row.mobile}`}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 font-mono text-xs font-medium text-blue-700 hover:underline"
                            >
                              <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                              {row.mobile}
                            </a>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 max-w-[140px] truncate">
                          {row.area || '—'}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1 flex-wrap max-w-[190px]">
                            <span className="text-xs font-bold text-slate-800 mr-0.5">
                              {row.pendingMonthsCount} {row.pendingMonthsCount === 1 ? 'mo' : 'mos'}:
                            </span>
                            {row.pendingMonths.slice(0, 3).map((m) => (
                              <span
                                key={m}
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${chipBg}`}
                              >
                                {formatMonthShort(m)}
                              </span>
                            ))}
                            {row.pendingMonths.length > 3 && (
                              <span className="text-[10px] font-semibold text-slate-500">
                                +{row.pendingMonths.length - 3} more
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                          {formatINR(row.monthlyBill)}
                        </td>
                        <td className={`py-3.5 px-4 text-right font-mono font-extrabold tabular-nums whitespace-nowrap ${amountColor}`}>
                          {formatINR(row.outstanding)}
                          {row.paidOnPendingBills > 0 && (
                            <span className="block text-[10px] font-medium text-amber-700">
                              Paid {formatINR(row.paidOnPendingBills)} partial
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {row.lastPaymentDate ? (
                            <div>
                              <p className="font-medium text-slate-800">
                                {formatDateDisplay(row.lastPaymentDate)}
                              </p>
                              <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                                {row.lastPaymentAmount !== null ? formatINR(row.lastPaymentAmount) : '—'}
                              </p>
                            </div>
                          ) : (
                            <span className="text-slate-400">No payment yet</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div
                            className="inline-flex items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => handleMarkReminded(row)}
                              title={reminder ? 'Resend WhatsApp reminder' : 'Send WhatsApp reminder & mark reminded'}
                              className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors ${
                                reminder
                                  ? 'border-emerald-300 bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              }`}
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </a>
                            {!reminder && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleMarkReminded(row)}
                                title="Mark reminded without opening WhatsApp"
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-emerald-700 transition-colors disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onCollectPayment(row.customerId)}
                              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#091836] text-white text-xs font-semibold hover:bg-[#132c5f] transition-colors"
                            >
                              Collect
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100">
              {rows.map((row) => {
                const reminder = getReminder(row.customerId, row.serviceType);
                const isBusy = busyReminderKey === `${row.customerId}:${row.serviceType}`;
                const waUrl = buildWhatsappClickToChatUrl(
                  row.mobile,
                  buildReminderMessage(row, templates),
                ).url;

                return (
                  <div
                    key={`${serviceType}-m-${row.customerId}`}
                    onClick={() => onSelectCustomer(row.customerId)}
                    className={`p-4 space-y-2.5 cursor-pointer ${hoverBg} transition-colors`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-xs font-semibold text-slate-500">
                            {row.customerCode}
                          </span>
                          <StatusTag row={row} />
                          {row.hasBothPending && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              Both Due
                            </span>
                          )}
                          {reminder && (
                            <span
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
                            >
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              {formatRemindedBadge(reminder.remindedAt)}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleClearReminder(row)}
                                aria-label={`Undo reminded status for ${row.name}`}
                                className="ml-0.5 rounded hover:bg-emerald-200/70 p-0.5 text-emerald-800 disabled:opacity-50"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-slate-900 mt-0.5 truncate">
                          {row.name}
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {row.mobile || 'No mobile'} · {row.area || 'No area'}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className={`text-base font-mono font-extrabold tabular-nums ${amountColor}`}>
                          {formatINR(row.outstanding)}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          Bill {formatINR(row.monthlyBill)}/mo
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                      <span className="font-semibold text-slate-700">
                        {row.pendingMonthsCount} pending {row.pendingMonthsCount === 1 ? 'month' : 'months'}:
                      </span>
                      {row.pendingMonths.slice(0, 3).map((m) => (
                        <span
                          key={m}
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${chipBg}`}
                        >
                          {formatMonthShort(m)}
                        </span>
                      ))}
                      {row.pendingMonths.length > 3 && (
                        <span className="text-[10px] text-slate-500 font-semibold">
                          +{row.pendingMonths.length - 3} more
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                      <span>
                        Last paid:{' '}
                        {row.lastPaymentDate
                          ? `${formatDateDisplay(row.lastPaymentDate)} (${
                              row.lastPaymentAmount !== null
                                ? formatINR(row.lastPaymentAmount)
                                : '—'
                            })`
                          : 'No payment yet'}
                      </span>
                      {row.pendingApprovalAmount > 0 && (
                        <span className="font-semibold text-amber-700">
                          {formatINR(row.pendingApprovalAmount)} awaiting approval
                        </span>
                      )}
                    </div>

                    <div
                      className="flex flex-wrap gap-2 pt-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => handleMarkReminded(row)}
                        className={`flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold ${
                          reminder
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        {reminder ? 'Remind Again' : 'WhatsApp Remind'}
                      </a>
                      {!reminder && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleMarkReminded(row)}
                          title="Mark reminded"
                          aria-label={`Mark ${row.name} as reminded`}
                          className="min-h-[40px] px-3 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onCollectPayment(row.customerId)}
                        className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#091836] text-white text-xs font-semibold hover:bg-[#132c5f]"
                      >
                        <IndianRupee className="w-3.5 h-3.5" />
                        Collect Payment
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-display font-bold text-slate-900">
            Pending Customers
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {user.role === 'OWNER'
              ? 'Monitor all customers with confirmed unpaid balances across Cable TV and Internet Broadband.'
              : 'Follow up with customers having confirmed pending dues and collect payments.'}{' '}
            Only approved payments reduce pending balances.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefreshAll}
          disabled={loading}
          className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* 4 Summary KPI Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-[0_1px_4px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Pending Customers</p>
            <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <Users className="w-3.5 h-3.5" />
            </span>
          </div>
          <p className="text-2xl font-display font-extrabold text-slate-900 mt-1.5 font-mono tabular-nums">
            {isSkeleton || !summary ? '—' : summary.totalPendingCustomers.toLocaleString('en-IN')}
          </p>
          {summary && (
            <p className="text-[11px] text-slate-500 mt-1">
              {summary.overdueCustomers} overdue · {summary.partialCustomers} partial
              {summary.bothPendingCustomers > 0 ? ` · ${summary.bothPendingCustomers} both` : ''}
            </p>
          )}
        </div>

        <div className="bg-white border border-rose-200/90 rounded-2xl p-4 sm:p-5 shadow-[0_1px_4px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-rose-700">Total Outstanding</p>
            <span className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <AlertCircle className="w-3.5 h-3.5" />
            </span>
          </div>
          <p className="text-2xl font-display font-extrabold text-rose-700 mt-1.5 font-mono tabular-nums">
            {isSkeleton || !summary ? '—' : formatINR(summary.totalOutstanding)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Carried forward until approved payment</p>
        </div>

        <button
          type="button"
          onClick={() => setServiceFilter((prev) => (prev === 'CABLE' ? 'ALL' : 'CABLE'))}
          className={`text-left bg-white rounded-2xl p-4 sm:p-5 border shadow-[0_1px_4px_rgba(15,23,42,0.04)] transition-all ${
            serviceFilter === 'CABLE'
              ? 'border-blue-600 ring-2 ring-blue-600/15'
              : 'border-blue-200/90 hover:border-blue-400'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-blue-800">Cable Pending</p>
            <span className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Tv className="w-3.5 h-3.5" />
            </span>
          </div>
          <p className="text-2xl font-display font-extrabold text-blue-900 mt-1.5 font-mono tabular-nums">
            {isSkeleton || !summary ? '—' : formatINR(summary.cablePendingAmount)}
          </p>
          <p className="text-[11px] text-blue-700 mt-1">
            {isSkeleton || !summary ? '—' : `${summary.cablePendingCustomers} Cable customers`}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setServiceFilter((prev) => (prev === 'INTERNET' ? 'ALL' : 'INTERNET'))}
          className={`text-left bg-white rounded-2xl p-4 sm:p-5 border shadow-[0_1px_4px_rgba(15,23,42,0.04)] transition-all ${
            serviceFilter === 'INTERNET'
              ? 'border-emerald-600 ring-2 ring-emerald-600/15'
              : 'border-emerald-200/90 hover:border-emerald-400'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-emerald-800">Internet Pending</p>
            <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <Wifi className="w-3.5 h-3.5" />
            </span>
          </div>
          <p className="text-2xl font-display font-extrabold text-emerald-900 mt-1.5 font-mono tabular-nums">
            {isSkeleton || !summary ? '—' : formatINR(summary.internetPendingAmount)}
          </p>
          <p className="text-[11px] text-emerald-700 mt-1">
            {isSkeleton || !summary ? '—' : `${summary.internetPendingCustomers} Internet customers`}
          </p>
        </button>
      </div>

      {/* Filters & Search */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5 sm:p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-3">
        <div className="flex flex-col lg:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by customer name, code, mobile or area..."
              className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-400"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <select
              aria-label="Filter by service"
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value as ServiceFilter)}
              className="min-h-[42px] px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-xl bg-white text-slate-800"
            >
              <option value="ALL">All Services</option>
              <option value="CABLE">Cable Only</option>
              <option value="INTERNET">Internet Only</option>
              <option value="BOTH">Both Pending</option>
            </select>

            <select
              aria-label="Filter by due status"
              value={dueFilter}
              onChange={(e) => setDueFilter(e.target.value as DueFilter)}
              className="min-h-[42px] px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-xl bg-white text-slate-800"
            >
              <option value="ALL">All Pending</option>
              <option value="OVERDUE">Overdue Only</option>
              <option value="PARTIAL">Partial Payments</option>
            </select>

            <select
              aria-label="Filter by minimum pending amount"
              value={minAmount}
              onChange={(e) => setMinAmount(e.target.value as MinAmountFilter)}
              className="min-h-[42px] px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-xl bg-white text-slate-800"
            >
              <option value="0">Any Amount (&gt; ₹0)</option>
              <option value="500">₹500+ Due</option>
              <option value="1000">₹1,000+ Due</option>
              <option value="2000">₹2,000+ Due</option>
            </select>

            <select
              aria-label="Sort pending customers"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="min-h-[42px] px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-xl bg-white text-slate-800"
            >
              <option value="HIGHEST">Sort: Highest Pending</option>
              <option value="LOWEST">Sort: Lowest Pending</option>
              <option value="MONTHS">Sort: Most Months</option>
              <option value="NAME">Sort: Name (A–Z)</option>
              <option value="CODE">Sort: Code</option>
            </select>
          </div>
        </div>

        {/* WhatsApp Reminder Queue Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="WhatsApp reminder queue">
            <button
              type="button"
              onClick={() => setReminderFilter('ALL')}
              className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                reminderFilter === 'ALL'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              All Pending ({baseQueueCounts.total})
            </button>
            <button
              type="button"
              onClick={() => setReminderFilter('NEEDS_REMINDER')}
              className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                reminderFilter === 'NEEDS_REMINDER'
                  ? 'bg-amber-500 text-slate-950 border-amber-500'
                  : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              }`}
            >
              Needs Reminder ({baseQueueCounts.needsReminder})
            </button>
            <button
              type="button"
              onClick={() => setReminderFilter('REMINDED')}
              className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                reminderFilter === 'REMINDED'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
              }`}
            >
              Reminded ({baseQueueCounts.reminded})
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span className="hidden sm:inline">
              Tapping WhatsApp opens the chat and marks the customer reminded.
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Filters
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Separate Cable & Internet Lists */}
      <div className="space-y-5">
        {showCableSection && renderSection('CABLE', cableRows, cableSubtotal)}
        {showInternetSection && renderSection('INTERNET', internetRows, internetSubtotal)}
      </div>
    </div>
  );
}
