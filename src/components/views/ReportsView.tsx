import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronDown, ChevronRight, Download, Eye, FileText, Loader2, Search, X } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  formatDateDisplay,
  formatINR,
  getCurrentMonthISTClient,
  getTodayISTClient,
} from '../../lib/format.ts';
import {
  generateCollectionsPdf,
  generateCustomersPdf,
  generateCustomerStatementPdf,
  generatePaymentHistoryPdf,
  generateServiceDuesPdf,
} from '../../lib/pdf.ts';
import type {
  CustomerRecord,
  DailyCollectionSummaryRecord,
  DailyHandoverRecord,
  MonthlyBillRecord,
  PaymentRecord,
} from '../../lib/types.ts';
import { CollectionTrendCharts } from '../reports/CollectionTrendCharts.tsx';
import { ApprovalStatusLabelView } from '../StatusText.tsx';
import { useToast } from '../ui/ToastProvider.tsx';

interface ReportPreviewData {
  title: string;
  subtitle: string;
  columns: string[];
  rows: string[][];
  summaryItems: Array<{ label: string; value: string }>;
  onDownload: () => void;
  downloadLabel: string;
}

function formatPaymentMode(method: string, upiRecipient?: string | null): string {
  if (method !== 'UPI') return method;
  if (upiRecipient === 'BALAJI') return 'UPI (Balaji)';
  if (upiRecipient === 'NITHEESH') return 'UPI (Nitheesh)';
  return 'UPI';
}

interface ReportsViewProps {
  customers: CustomerRecord[];
  bills: MonthlyBillRecord[];
  payments: PaymentRecord[];
  handovers: DailyHandoverRecord[];
}

export function ReportsView({
  customers,
  bills,
  payments,
  handovers,
}: ReportsViewProps) {
  const { showToast } = useToast();
  const [dailyDate, setDailyDate] = useState(getTodayISTClient());
  const [monthlyMonth, setMonthlyMonth] = useState(getCurrentMonthISTClient());
  const [showAllMonths, setShowAllMonths] = useState(false);
  const [summaries, setSummaries] = useState<DailyCollectionSummaryRecord[]>([]);
  const [loadingSummaries, setLoadingSummaries] = useState(false);
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});
  const [statementCustomerId, setStatementCustomerId] = useState('');
  const [loadingStatement, setLoadingStatement] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ReportPreviewData | null>(null);
  const [previewSearch, setPreviewSearch] = useState('');

  const loadDailySummaries = useCallback(async () => {
    setLoadingSummaries(true);
    try {
      const qs = showAllMonths ? '' : `?month=${encodeURIComponent(monthlyMonth)}`;
      const res = await apiRequest<{ summaries: DailyCollectionSummaryRecord[] }>(
        `/api/payments/daily-summaries${qs}`,
      );
      setSummaries(res.summaries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load day-by-day summaries.');
    } finally {
      setLoadingSummaries(false);
    }
  }, [monthlyMonth, showAllMonths]);

  useEffect(() => {
    loadDailySummaries();
  }, [loadDailySummaries, payments.length, handovers.length]);

  const toggleDate = (dateStr: string) => {
    setExpandedDates((prev) => ({ ...prev, [dateStr]: !prev[dateStr] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    for (const s of summaries) next[s.collectionDate] = true;
    setExpandedDates(next);
  };

  const collapseAll = () => {
    setExpandedDates({});
  };

  const totals = useMemo(() => {
    return summaries.reduce(
      (acc, s) => ({
        cable: acc.cable + s.cableAmount,
        internet: acc.internet + s.internetAmount,
        cash: acc.cash + s.cashAmount,
        upi: acc.upi + s.upiAmount,
        total: acc.total + s.totalAmount,
        count: acc.count + s.paymentCount,
      }),
      { cable: 0, internet: 0, cash: 0, upi: 0, total: 0, count: 0 },
    );
  }, [summaries]);

  const handleDownloadStatement = async () => {
    if (!statementCustomerId) return;
    setError(null);
    setLoadingStatement(true);
    try {
      const res = await apiRequest<{
        customer: Parameters<typeof generateCustomerStatementPdf>[0];
      }>(`/api/customers/${statementCustomerId}`);
      generateCustomerStatementPdf(res.customer);
      showToast({
        title: 'Account statement downloaded',
        description: `PDF generated for ${res.customer.name}.`,
        variant: 'success',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate account statement.');
    } finally {
      setLoadingStatement(false);
    }
  };

  const openCustomersPreview = () => {
    const totalCablePending = customers.reduce((s, c) => s + Math.max(0, c.cable?.outstanding ?? 0), 0);
    const totalNetPending = customers.reduce((s, c) => s + Math.max(0, c.internet?.outstanding ?? 0), 0);
    setPreviewSearch('');
    setPreview({
      title: 'Customer Details Report',
      subtitle: `${customers.length} unique customers`,
      columns: ['Code', 'Name', 'Mobile', 'Area', 'Cable', 'Internet', 'Cable Due', 'Internet Due', 'Total Due'],
      rows: customers.map((c) => [
        c.customerCode,
        c.name,
        c.mobile || '—',
        c.area || '—',
        c.cable ? (c.cable.isActive ? 'Active' : 'Deactive') : '—',
        c.internet ? (c.internet.isActive ? 'Active' : 'Deactive') : '—',
        c.cable ? formatINR(c.cable.outstanding) : '—',
        c.internet ? formatINR(c.internet.outstanding) : '—',
        formatINR(c.combinedOutstanding),
      ]),
      summaryItems: [
        { label: 'Total Customers', value: String(customers.length) },
        { label: 'Cable Pending', value: formatINR(totalCablePending) },
        { label: 'Internet Pending', value: formatINR(totalNetPending) },
        { label: 'Combined Pending', value: formatINR(totalCablePending + totalNetPending) },
      ],
      downloadLabel: 'Download PDF',
      onDownload: () => {
        generateCustomersPdf(customers);
        showToast({ title: 'Customer directory PDF downloaded', variant: 'success' });
      },
    });
  };

  const openServiceDuesPreview = (service: 'CABLE' | 'INTERNET') => {
    const isCable = service === 'CABLE';
    const subs = customers.filter((c) => (isCable ? Boolean(c.cable) : Boolean(c.internet)));
    const totalBill = subs.reduce(
      (s, c) => s + ((isCable ? c.cable?.monthlyCharge : c.internet?.monthlyCharge) ?? 0),
      0,
    );
    const totalDue = subs.reduce(
      (s, c) => s + Math.max(0, (isCable ? c.cable?.outstanding : c.internet?.outstanding) ?? 0),
      0,
    );
    setPreviewSearch('');
    setPreview({
      title: isCable ? 'Cable TV Billing & Pending Dues' : 'Internet Broadband Billing & Dues',
      subtitle: `${subs.length} subscribers`,
      columns: isCable
        ? ['Code', 'Customer', 'Area', 'STB No', 'Monthly Bill', 'Pending Due', 'Last Paid', 'Service', 'Status']
        : ['Code', 'Customer', 'Area', 'Username / Plan', 'Monthly Bill', 'Pending Due', 'Last Paid', 'Service', 'Status'],
      rows: subs.map((c) => {
        const sub = isCable ? c.cable! : c.internet!;
        return [
          c.customerCode,
          c.name,
          c.area || '—',
          isCable
            ? c.cable!.stbNumber || '—'
            : [c.internet!.broadbandUsername, c.internet!.planName].filter(Boolean).join(' / ') || '—',
          formatINR(sub.monthlyCharge),
          formatINR(sub.outstanding),
          formatDateDisplay(sub.lastPaymentDate),
          sub.isActive ? 'Active' : 'Deactive',
          sub.paymentStatus === 'UNPAID'
            ? 'Pending'
            : sub.paymentStatus === 'OWNER_COVERED'
              ? 'Owner Covered'
              : sub.paymentStatus.replace(/_/g, ' '),
        ];
      }),
      summaryItems: [
        { label: 'Subscribers', value: String(subs.length) },
        { label: 'Total Monthly Bill', value: formatINR(totalBill) },
        { label: 'Total Pending Due', value: formatINR(totalDue) },
      ],
      downloadLabel: isCable ? 'Download Cable PDF' : 'Download Internet PDF',
      onDownload: () => {
        generateServiceDuesPdf(service, customers, bills);
        showToast({
          title: isCable ? 'Cable TV dues PDF downloaded' : 'Internet Broadband dues PDF downloaded',
          variant: 'success',
        });
      },
    });
  };

  const openCollectionsPreview = (scope: 'DAILY' | 'MONTHLY', period: string) => {
    const filteredPayments = payments.filter((p) =>
      scope === 'DAILY' ? p.paymentDate === period : p.paymentDate.startsWith(period),
    );
    const filteredHandovers = handovers.filter((h) =>
      scope === 'DAILY' ? h.collectionDate === period : h.collectionDate.startsWith(period),
    );
    const activePayments = filteredPayments.filter(
      (p) => p.approvalStatus !== 'REJECTED' && p.approvalStatus !== 'REVERSED',
    );
    const cableSum = activePayments.reduce((s, p) => s + p.cableAmount, 0);
    const netSum = activePayments.reduce((s, p) => s + p.internetAmount, 0);
    const cashSum = activePayments
      .filter((p) => p.method === 'CASH')
      .reduce((s, p) => s + p.totalAmount, 0);
    const upiSum = activePayments
      .filter((p) => p.method === 'UPI')
      .reduce((s, p) => s + p.totalAmount, 0);
    const balajiSum = activePayments
      .filter((p) => p.method === 'UPI' && p.upiRecipient === 'BALAJI')
      .reduce((s, p) => s + p.totalAmount, 0);
    const nitheeshSum = activePayments
      .filter((p) => p.method === 'UPI' && p.upiRecipient === 'NITHEESH')
      .reduce((s, p) => s + p.totalAmount, 0);

    setPreviewSearch('');
    setPreview({
      title:
        scope === 'DAILY'
          ? `Daily Collections Report (${formatDateDisplay(period)})`
          : `Monthly Collections Report (${period})`,
      subtitle: `${filteredPayments.length} payment entries`,
      columns: ['Date', 'Receipt', 'Customer', 'Service', 'Mode', 'Cable', 'Internet', 'Total', 'Status', 'Entered By'],
      rows: filteredPayments.map((p) => [
        formatDateDisplay(p.paymentDate),
        p.receiptNumber,
        `${p.customerName} (${p.customerCode})`,
        p.serviceSelection,
        formatPaymentMode(p.method, p.upiRecipient),
        p.cableAmount > 0 ? formatINR(p.cableAmount) : '—',
        p.internetAmount > 0 ? formatINR(p.internetAmount) : '—',
        formatINR(p.totalAmount),
        p.approvalStatus.replace(/_/g, ' '),
        p.enteredByName,
      ]),
      summaryItems: [
        { label: 'Total Collected', value: formatINR(cableSum + netSum) },
        { label: 'Cable / Internet', value: `${formatINR(cableSum)} / ${formatINR(netSum)}` },
        { label: 'Cash / UPI', value: `${formatINR(cashSum)} / ${formatINR(upiSum)}` },
        { label: 'UPI (Balaji / Nitheesh)', value: `${formatINR(balajiSum)} / ${formatINR(nitheeshSum)}` },
      ],
      downloadLabel: scope === 'DAILY' ? 'Download Daily PDF' : 'Download Monthly PDF',
      onDownload: () => {
        generateCollectionsPdf(scope, period, filteredPayments, filteredHandovers);
        showToast({
          title:
            scope === 'DAILY'
              ? 'Daily collections PDF downloaded'
              : 'Monthly collections PDF downloaded',
          variant: 'success',
        });
      },
    });
  };

  const openPaymentHistoryPreview = () => {
    const active = payments.filter(
      (p) => p.approvalStatus !== 'REJECTED' && p.approvalStatus !== 'REVERSED',
    );
    const totalAmt = active.reduce((s, p) => s + p.totalAmount, 0);
    const cableAmt = active.reduce((s, p) => s + p.cableAmount, 0);
    const netAmt = active.reduce((s, p) => s + p.internetAmount, 0);
    setPreviewSearch('');
    setPreview({
      title: 'Payment History Report',
      subtitle: `${payments.length} total transactions`,
      columns: ['Date', 'Receipt', 'Customer', 'Service', 'Mode', 'UPI Ref', 'Cable', 'Internet', 'Total', 'Status'],
      rows: payments.map((p) => [
        formatDateDisplay(p.paymentDate),
        p.receiptNumber,
        `${p.customerName} (${p.customerCode})`,
        p.serviceSelection,
        formatPaymentMode(p.method, p.upiRecipient),
        p.upiReference || '—',
        p.cableAmount > 0 ? formatINR(p.cableAmount) : '—',
        p.internetAmount > 0 ? formatINR(p.internetAmount) : '—',
        formatINR(p.totalAmount),
        p.approvalStatus.replace(/_/g, ' '),
      ]),
      summaryItems: [
        { label: 'Entries', value: String(payments.length) },
        { label: 'Cable Total', value: formatINR(cableAmt) },
        { label: 'Internet Total', value: formatINR(netAmt) },
        { label: 'Grand Total', value: formatINR(totalAmt) },
      ],
      downloadLabel: 'Download History PDF',
      onDownload: () => {
        generatePaymentHistoryPdf(payments);
        showToast({ title: 'Payment history PDF downloaded', variant: 'success' });
      },
    });
  };

  const handleViewStatement = async () => {
    if (!statementCustomerId) return;
    setError(null);
    setLoadingStatement(true);
    try {
      const res = await apiRequest<{
        customer: Omit<Parameters<typeof generateCustomerStatementPdf>[0], 'payments'> & {
          payments: Array<
            Parameters<typeof generateCustomerStatementPdf>[0]['payments'][number] & {
              upiRecipient?: string | null;
              cableAmount?: number;
              internetAmount?: number;
            }
          >;
        };
      }>(`/api/customers/${statementCustomerId}`);
      const c = res.customer;
      const totalDue =
        Math.max(0, c.cableSubscription?.outstanding ?? 0) +
        Math.max(0, c.internetSubscription?.outstanding ?? 0);
      setPreviewSearch('');
      setPreview({
        title: `Account Statement · ${c.name} (${c.customerCode})`,
        subtitle: `${c.area || 'No area'} · ${c.mobile || 'No mobile'}`,
        columns: ['Date', 'Receipt', 'Service', 'Mode', 'Cable', 'Internet', 'Total', 'Status'],
        rows: c.payments.map((p) => [
          formatDateDisplay(p.paymentDate),
          p.receiptNumber,
          p.serviceSelection,
          formatPaymentMode(p.method, p.upiRecipient),
          (p.cableAmount ?? 0) > 0 ? formatINR(p.cableAmount ?? 0) : '—',
          (p.internetAmount ?? 0) > 0 ? formatINR(p.internetAmount ?? 0) : '—',
          formatINR(p.totalAmount),
          p.approvalStatus.replace(/_/g, ' '),
        ]),
        summaryItems: [
          {
            label: 'Cable Pending',
            value: c.cableSubscription ? formatINR(c.cableSubscription.outstanding) : '—',
          },
          {
            label: 'Internet Pending',
            value: c.internetSubscription ? formatINR(c.internetSubscription.outstanding) : '—',
          },
          { label: 'Total Pending', value: formatINR(totalDue) },
          { label: 'Payments', value: String(c.payments.length) },
        ],
        downloadLabel: 'Download Account Statement',
        onDownload: () => {
          generateCustomerStatementPdf(c);
          showToast({
            title: 'Account statement downloaded',
            description: `PDF generated for ${c.name}.`,
            variant: 'success',
          });
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load account statement.');
    } finally {
      setLoadingStatement(false);
    }
  };

  const filteredPreviewRows = useMemo(() => {
    if (!preview) return [];
    const q = previewSearch.trim().toLowerCase();
    if (!q) return preview.rows;
    return preview.rows.filter((r) => r.some((cell) => cell.toLowerCase().includes(q)));
  }, [preview, previewSearch]);

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* Visual Collection Analytics & Monthly Trends */}
      <CollectionTrendCharts
        summaries={summaries}
        bills={bills}
        payments={payments}
        selectedMonth={monthlyMonth}
        showAllMonths={showAllMonths}
      />

      {/* Day-by-Day Stored Report & Monthly Date-Grouped View */}
      <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/40 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-display font-semibold text-slate-900">
              Day-by-Day &amp; Monthly Collections Report (Stored by Date)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Daily totals are permanently stored by date in PostgreSQL. Click any date to expand that day&apos;s customer collections list and handover records.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!showAllMonths && (
              <div className="flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-slate-500" />
                <input
                  type="month"
                  value={monthlyMonth}
                  onChange={(e) => setMonthlyMonth(e.target.value)}
                  className="min-h-[36px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowAllMonths((v) => !v)}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                showAllMonths
                  ? 'bg-[#091836] text-white border-[#091836]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {showAllMonths ? 'Showing All Dates' : 'View All Dates'}
            </button>

            {summaries.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={expandAll}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Expand All
                </button>
                <button
                  type="button"
                  onClick={collapseAll}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Collapse
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                generateCollectionsPdf(
                  'MONTHLY',
                  showAllMonths ? 'All-Dates' : monthlyMonth,
                  showAllMonths
                    ? payments
                    : payments.filter((p) => p.paymentDate.startsWith(monthlyMonth)),
                  showAllMonths
                    ? handovers
                    : handovers.filter((h) => h.collectionDate.startsWith(monthlyMonth)),
                );
                showToast({
                  title: 'Monthly collections PDF downloaded',
                  variant: 'success',
                });
              }}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#091836] rounded-lg hover:bg-[#0f2552] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Monthly PDF (By Date)
            </button>
          </div>
        </div>

        {/* Summary Strip */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <span className="text-slate-500 block">Days Stored</span>
            <span className="font-mono font-bold text-slate-900 text-sm tabular-nums">
              {summaries.length}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">Approved Payments</span>
            <span className="font-mono font-bold text-slate-900 text-sm tabular-nums">
              {totals.count}
            </span>
          </div>
          <div>
            <span className="text-blue-700 block">Cable TV Total</span>
            <span className="font-mono font-bold text-blue-900 text-sm tabular-nums">
              {formatINR(totals.cable)}
            </span>
          </div>
          <div>
            <span className="text-emerald-700 block">Internet Total</span>
            <span className="font-mono font-bold text-emerald-900 text-sm tabular-nums">
              {formatINR(totals.internet)}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">Cash / UPI</span>
            <span className="font-mono font-semibold text-slate-800 text-sm tabular-nums">
              {formatINR(totals.cash)} / {formatINR(totals.upi)}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">Period Total</span>
            <span className="font-mono font-bold text-slate-900 text-sm tabular-nums">
              {formatINR(totals.total)}
            </span>
          </div>
        </div>

        <div className="table-scroll overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="py-3 px-3.5 font-semibold w-8"></th>
                <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Date</th>
                <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Payments</th>
                <th className="py-3 px-3.5 font-semibold text-right text-blue-800 whitespace-nowrap">
                  Cable TV
                </th>
                <th className="py-3 px-3.5 font-semibold text-right text-emerald-800 whitespace-nowrap">
                  Internet
                </th>
                <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Cash</th>
                <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">UPI</th>
                <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Day Total</th>
                <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Handovers</th>
                <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loadingSummaries && summaries.length === 0 ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    {Array.from({ length: 10 }).map((__, j) => (
                      <td key={j} className="py-3 px-3.5">
                        <div className="h-3.5 bg-slate-100 rounded animate-pulse w-16" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : summaries.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 px-4 text-center">
                    <Calendar className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-slate-800">
                      No stored collections for {showAllMonths ? 'any date' : monthlyMonth}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Switch to another month or click View All Dates to inspect past records.
                    </p>
                  </td>
                </tr>
              ) : (
                summaries.map((s) => {
                  const isOpen = Boolean(expandedDates[s.collectionDate]);
                  return (
                    <React.Fragment key={s.id}>
                      <tr
                        onClick={() => toggleDate(s.collectionDate)}
                        className={`cursor-pointer transition-colors ${
                          isOpen ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-3 px-3.5 text-slate-500">
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </td>
                        <td className="py-3 px-3.5 font-medium text-slate-900 whitespace-nowrap">
                          {formatDateDisplay(s.collectionDate)}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums">
                          {s.paymentCount}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums text-blue-800">
                          {formatINR(s.cableAmount)}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums text-emerald-800">
                          {formatINR(s.internetAmount)}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums">
                          {formatINR(s.cashAmount)}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono tabular-nums">
                          {formatINR(s.upiAmount)}
                        </td>
                        <td className="py-3 px-3.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatINR(s.totalAmount)}
                        </td>
                        <td className="py-3 px-3.5 text-xs whitespace-nowrap">
                          {s.acceptedHandoverCount > 0 || s.pendingHandoverCount > 0 ? (
                            <span className="font-mono text-slate-700">
                              {s.acceptedHandoverCount} accepted
                              {s.pendingHandoverCount > 0 ? ` · ${s.pendingHandoverCount} pending` : ''}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td
                          className="py-3 px-3.5 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-3 text-xs">
                            <button
                              type="button"
                              onClick={() => toggleDate(s.collectionDate)}
                              className="text-blue-700 font-semibold hover:underline"
                            >
                              {isOpen ? 'Hide List' : 'View List'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                generateCollectionsPdf(
                                  'DAILY',
                                  s.collectionDate,
                                  payments.filter((p) => p.paymentDate === s.collectionDate),
                                  handovers.filter((h) => h.collectionDate === s.collectionDate),
                                );
                                showToast({
                                  title: 'Daily collection PDF downloaded',
                                  description: formatDateDisplay(s.collectionDate),
                                  variant: 'success',
                                });
                              }}
                              className="inline-flex items-center gap-1 text-slate-700 hover:underline font-medium"
                            >
                              <Download className="w-3.5 h-3.5" />
                              PDF
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr>
                          <td colSpan={10} className="bg-slate-50/70 px-6 py-4 border-t border-slate-200">
                            <div className="space-y-4">
                              <div>
                                <h4 className="text-xs font-semibold text-slate-900 mb-2">
                                  Collections List for {formatDateDisplay(s.collectionDate)} (
                                  {s.payments.length})
                                </h4>
                                {s.payments.length === 0 ? (
                                  <p className="text-xs text-slate-500">
                                    No approved customer payments recorded on this date.
                                  </p>
                                ) : (
                                  <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
                                    <table className="w-full text-left border-collapse text-xs">
                                      <thead className="bg-slate-100 border-b border-slate-200 text-slate-700">
                                        <tr>
                                          <th className="py-2 px-3 font-semibold">Receipt</th>
                                          <th className="py-2 px-3 font-semibold">Customer</th>
                                          <th className="py-2 px-3 font-semibold">Area</th>
                                          <th className="py-2 px-3 font-semibold">Service</th>
                                          <th className="py-2 px-3 font-semibold">Mode</th>
                                          <th className="py-2 px-3 font-semibold text-right text-blue-800">
                                            Cable
                                          </th>
                                          <th className="py-2 px-3 font-semibold text-right text-emerald-800">
                                            Internet
                                          </th>
                                          <th className="py-2 px-3 font-semibold text-right">Total</th>
                                          <th className="py-2 px-3 font-semibold">Entered By</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {s.payments.map((p) => (
                                          <tr key={p.id}>
                                            <td className="py-2 px-3 font-mono">{p.receiptNumber}</td>
                                            <td className="py-2 px-3 font-medium text-slate-900">
                                              {p.customerName}{' '}
                                              <span className="font-mono text-slate-500">
                                                ({p.customerCode})
                                              </span>
                                            </td>
                                            <td className="py-2 px-3 text-slate-600">
                                              {p.customerArea || '—'}
                                            </td>
                                            <td className="py-2 px-3">{p.serviceSelection}</td>
                                            <td className="py-2 px-3 whitespace-nowrap">
                                              {formatPaymentMode(
                                                p.method,
                                                payments.find((pay) => pay.id === p.id)?.upiRecipient,
                                              )}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums text-blue-800">
                                              {p.cableAmount > 0 ? formatINR(p.cableAmount) : '—'}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-800">
                                              {p.internetAmount > 0 ? formatINR(p.internetAmount) : '—'}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                                              {formatINR(p.totalAmount)}
                                            </td>
                                            <td className="py-2 px-3 text-slate-600">
                                              {p.enteredByName}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>

                              {s.handovers.length > 0 && (
                                <div>
                                  <h4 className="text-xs font-semibold text-slate-900 mb-2">
                                    Worker Daily Submissions on {formatDateDisplay(s.collectionDate)}
                                  </h4>
                                  <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
                                    <table className="w-full text-left border-collapse text-xs">
                                      <thead className="bg-slate-100 border-b border-slate-200 text-slate-700">
                                        <tr>
                                          <th className="py-2 px-3 font-semibold">Worker</th>
                                          <th className="py-2 px-3 font-semibold text-right">Cash</th>
                                          <th className="py-2 px-3 font-semibold text-right">UPI</th>
                                          <th className="py-2 px-3 font-semibold text-right">Total</th>
                                          <th className="py-2 px-3 font-semibold text-right">Count</th>
                                          <th className="py-2 px-3 font-semibold">Status</th>
                                          <th className="py-2 px-3 font-semibold">Notes</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {s.handovers.map((h) => (
                                          <tr key={h.id}>
                                            <td className="py-2 px-3 font-medium">{h.workerName}</td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                                              {formatINR(h.cashCollected)}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                                              {formatINR(h.upiCollected)}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                                              {formatINR(h.totalCollected)}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono">
                                              {h.paymentCount}
                                            </td>
                                            <td className="py-2 px-3">
                                              <ApprovalStatusLabelView status={h.status} />
                                            </td>
                                            <td className="py-2 px-3 text-slate-500">
                                              {h.notes || '—'}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div>
        <h2 className="text-base font-display font-semibold text-slate-900">Reports (View &amp; Download)</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Preview any report right here on screen for quick testing/checking, or download as PDF from live PostgreSQL records.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* 1. Customer Details */}
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] transition-all duration-150">
          <div>
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <FileText className="w-4 h-4 text-slate-600" />
              Customer Details
            </div>
            <p className="text-xs text-slate-500 mt-1.5">
              Complete directory of all {customers.length} unique customers with services and combined pending dues.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={openCustomersPreview}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-xl hover:bg-slate-200 transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
              View
            </button>
            <button
              type="button"
              onClick={() => {
                generateCustomersPdf(customers);
                showToast({ title: 'Customer directory PDF downloaded', variant: 'success' });
              }}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#091836] rounded-xl hover:bg-[#0f2552] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>
          </div>
        </div>

        {/* 2. Cable TV Billing & Pending Dues */}
        <div className="bg-white border border-blue-200/90 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(37,99,235,0.08)] transition-all duration-150">
          <div>
            <div className="flex items-center gap-2 text-blue-900 font-semibold text-sm">
              <FileText className="w-4 h-4 text-blue-600" />
              Cable TV Billing &amp; Pending Dues
            </div>
            <p className="text-xs text-slate-500 mt-1.5">
              Separate Cable TV subscribers, STB numbers, unpaid invoices, and pending balances.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => openServiceDuesPreview('CABLE')}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100 transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
              View
            </button>
            <button
              type="button"
              onClick={() => {
                generateServiceDuesPdf('CABLE', customers, bills);
                showToast({ title: 'Cable TV dues PDF downloaded', variant: 'success' });
              }}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
          </div>
        </div>

        {/* 3. Internet Broadband Billing & Pending Dues */}
        <div className="bg-white border border-emerald-200/90 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(5,150,105,0.08)] transition-all duration-150">
          <div>
            <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
              <FileText className="w-4 h-4 text-emerald-600" />
              Internet Broadband Billing &amp; Dues
            </div>
            <p className="text-xs text-slate-500 mt-1.5">
              Separate Internet subscribers, plans, unpaid invoices, and pending balances.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => openServiceDuesPreview('INTERNET')}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100 transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
              View
            </button>
            <button
              type="button"
              onClick={() => {
                generateServiceDuesPdf('INTERNET', customers, bills);
                showToast({ title: 'Internet Broadband dues PDF downloaded', variant: 'success' });
              }}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
          </div>
        </div>

        {/* 4. Daily Collections */}
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] transition-all duration-150">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <FileText className="w-4 h-4 text-slate-600" />
              Daily Collections Report
            </div>
            <input
              type="date"
              value={dailyDate}
              onChange={(e) => setDailyDate(e.target.value)}
              className="w-full min-h-[38px] px-3 py-2 text-xs border border-slate-300 rounded-xl"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => openCollectionsPreview('DAILY', dailyDate)}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-xl hover:bg-slate-200 transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
              View
            </button>
            <button
              type="button"
              onClick={() => {
                generateCollectionsPdf(
                  'DAILY',
                  dailyDate,
                  payments.filter((p) => p.paymentDate === dailyDate),
                  handovers.filter((h) => h.collectionDate === dailyDate),
                );
                showToast({ title: 'Daily collections PDF downloaded', variant: 'success' });
              }}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#091836] rounded-xl hover:bg-[#0f2552] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
          </div>
        </div>

        {/* 5. Monthly Collections */}
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] transition-all duration-150">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <FileText className="w-4 h-4 text-slate-600" />
              Monthly Collections Report (By Date)
            </div>
            <input
              type="month"
              value={monthlyMonth}
              onChange={(e) => setMonthlyMonth(e.target.value)}
              className="w-full min-h-[38px] px-3 py-2 text-xs border border-slate-300 rounded-xl"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => openCollectionsPreview('MONTHLY', monthlyMonth)}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-xl hover:bg-slate-200 transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
              View
            </button>
            <button
              type="button"
              onClick={() => {
                generateCollectionsPdf(
                  'MONTHLY',
                  monthlyMonth,
                  payments.filter((p) => p.paymentDate.startsWith(monthlyMonth)),
                  handovers.filter((h) => h.collectionDate.startsWith(monthlyMonth)),
                );
                showToast({ title: 'Monthly collections PDF downloaded', variant: 'success' });
              }}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#091836] rounded-xl hover:bg-[#0f2552] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
          </div>
        </div>

        {/* 6. Payment History */}
        <div className="bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] transition-all duration-150">
          <div>
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <FileText className="w-4 h-4 text-slate-600" />
              Payment History Report
            </div>
            <p className="text-xs text-slate-500 mt-1.5">
              Full transaction log ({payments.length} entries) with Cable/Internet split, Balaji/Nitheesh UPI, and approval statuses.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={openPaymentHistoryPreview}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-xl hover:bg-slate-200 transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
              View
            </button>
            <button
              type="button"
              onClick={() => {
                generatePaymentHistoryPdf(payments);
                showToast({ title: 'Payment history PDF downloaded', variant: 'success' });
              }}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#091836] rounded-xl hover:bg-[#0f2552] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
          </div>
        </div>
      </div>

      {/* 7. Customer Account Statement */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="flex-1 max-w-md space-y-2">
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <FileText className="w-4 h-4 text-slate-600" />
            Customer Account Statement
          </div>
          <select
            value={statementCustomerId}
            onChange={(e) => setStatementCustomerId(e.target.value)}
            className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
          >
            <option value="">-- Choose a Customer --</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.customerCode} · {c.name} {c.area ? `(${c.area})` : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!statementCustomerId || loadingStatement}
            onClick={handleViewStatement}
            className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-xl hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            View Statement
          </button>
          <button
            type="button"
            disabled={!statementCustomerId || loadingStatement}
            onClick={handleDownloadStatement}
            className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#091836] rounded-xl hover:bg-[#0f2552] disabled:opacity-50 whitespace-nowrap"
          >
            {loadingStatement ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            {loadingStatement ? 'Preparing...' : 'Download PDF'}
          </button>
        </div>
      </div>

      {/* In-App Report Preview Modal */}
      {preview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={preview.title}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
          onClick={() => setPreview(null)}
        >
          <div
            className="w-full max-w-6xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#091836] text-white flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold">{preview.title}</h3>
                <p className="text-xs text-slate-300 mt-0.5">{preview.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                aria-label="Close report preview"
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {preview.summaryItems.length > 0 && (
              <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                {preview.summaryItems.map((item) => (
                  <div key={item.label} className="bg-white border border-slate-200 rounded-lg px-3 py-2">
                    <div className="text-slate-500">{item.label}</div>
                    <div className="font-mono font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-white">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={previewSearch}
                  onChange={(e) => setPreviewSearch(e.target.value)}
                  placeholder="Filter rows in preview..."
                  className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <span className="text-xs text-slate-500 font-mono">
                Showing {filteredPreviewRows.length} of {preview.rows.length} rows
              </span>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700 z-10">
                  <tr>
                    {preview.columns.map((col) => (
                      <th key={col} className="py-2.5 px-3 font-semibold whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPreviewRows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      {row.map((cell, cellIdx) => (
                        <td key={cellIdx} className="py-2 px-3 whitespace-nowrap text-slate-800">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {filteredPreviewRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={preview.columns.length}
                        className="py-10 text-center text-slate-500"
                      >
                        No matching rows found in this report.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
              >
                Close
              </button>
              <button
                type="button"
                onClick={preview.onDownload}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#091836] rounded-lg hover:bg-[#112a57]"
              >
                <Download className="w-3.5 h-3.5" />
                {preview.downloadLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
