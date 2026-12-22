import React, { useMemo, useState } from 'react';
import {
  Download,
  ExternalLink,
  IndianRupee,
  Loader2,
  Plus,
  RotateCcw,
  Search,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  buildWhatsappClickToChatUrl,
  fillWhatsappTemplate,
  formatDateDisplay,
  formatINR,
  getTodayISTClient,
} from '../../lib/format.ts';
import { generateReceiptPdf } from '../../lib/pdf.ts';
import type {
  AuthUser,
  DailyHandoverRecord,
  PaymentRecord,
  WhatsappTemplateRecord,
} from '../../lib/types.ts';
import { ApprovalStatusLabelView } from '../StatusText.tsx';
import { useToast } from '../ui/ToastProvider.tsx';

interface PaymentsViewProps {
  user: AuthUser;
  payments: PaymentRecord[];
  handovers: DailyHandoverRecord[];
  templates: WhatsappTemplateRecord[];
  loading: boolean;
  onAddPayment: () => void;
  onRefresh: () => void;
}

const PAGE_SIZE = 25;

export function PaymentsView({
  user,
  payments,
  handovers,
  templates,
  loading,
  onAddPayment,
  onRefresh,
}: PaymentsViewProps) {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<'history' | 'handovers'>('history');
  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState<'ALL' | 'CABLE' | 'INTERNET' | 'BOTH'>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [methodFilter, setMethodFilter] = useState<'ALL' | 'CASH' | 'UPI'>('ALL');
  const [page, setPage] = useState(1);

  // Reversal modal state
  const [reversingPayment, setReversingPayment] = useState<PaymentRecord | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [reversing, setReversing] = useState(false);

  // Daily Handover form state
  const [collectionDate, setCollectionDate] = useState(getTodayISTClient());
  const [cashCollected, setCashCollected] = useState('');
  const [upiCollected, setUpiCollected] = useState('');
  const [paymentCount, setPaymentCount] = useState('');
  const [handoverNotes, setHandoverNotes] = useState('');
  const [handoverError, setHandoverError] = useState<string | null>(null);
  const [handoverSaving, setHandoverSaving] = useState(false);

  const hasFilters =
    search.trim() !== '' ||
    serviceFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    methodFilter !== 'ALL';

  const resetFilters = () => {
    setSearch('');
    setServiceFilter('ALL');
    setStatusFilter('ALL');
    setMethodFilter('ALL');
    setPage(1);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (serviceFilter !== 'ALL' && p.serviceSelection !== serviceFilter) return false;
      if (statusFilter !== 'ALL' && p.approvalStatus !== statusFilter) return false;
      if (methodFilter !== 'ALL' && p.method !== methodFilter) return false;
      if (!q) return true;
      return (
        p.customerName.toLowerCase().includes(q) ||
        p.customerCode.toLowerCase().includes(q) ||
        p.receiptNumber.toLowerCase().includes(q)
      );
    });
  }, [payments, serviceFilter, statusFilter, methodFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const confirmTemplate = templates.find((t) => t.key === 'PAYMENT_CONFIRMATION');

  const handleReverseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingPayment) return;
    setReverseError(null);
    setReversing(true);
    try {
      await apiRequest(`/api/payments/${reversingPayment.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason.trim() }),
      });
      const recNo = reversingPayment.receiptNumber;
      setReversingPayment(null);
      setReverseReason('');
      showToast({
        title: 'Payment reversed',
        description: `Balance restored and audit entry logged for ${recNo}.`,
        variant: 'warning',
      });
      onRefresh();
    } catch (err) {
      setReverseError(err instanceof Error ? err.message : 'Failed to reverse payment.');
    } finally {
      setReversing(false);
    }
  };

  const handleSubmitHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    setHandoverError(null);
    setHandoverSaving(true);
    try {
      await apiRequest('/api/payments/handovers', {
        method: 'POST',
        body: JSON.stringify({
          collectionDate,
          cashCollected: Number(cashCollected || 0),
          upiCollected: Number(upiCollected || 0),
          paymentCount: Number(paymentCount || 0),
          notes: handoverNotes.trim() || undefined,
        }),
      });
      setCashCollected('');
      setUpiCollected('');
      setPaymentCount('');
      setHandoverNotes('');
      showToast({
        title: 'Daily handover submitted',
        description: `Saved for ${formatDateDisplay(collectionDate)}.`,
        variant: 'success',
      });
      onRefresh();
    } catch (err) {
      setHandoverError(err instanceof Error ? err.message : 'Failed to submit handover.');
    } finally {
      setHandoverSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 ${
              subTab === 'history' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Payment History
          </button>
          <button
            type="button"
            onClick={() => setSubTab('handovers')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 ${
              subTab === 'handovers' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Daily Collection Handovers
          </button>
        </div>

        <button
          type="button"
          onClick={onAddPayment}
          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#091836] text-white text-sm font-semibold rounded-xl hover:bg-[#0f2552] shadow-xs transition-all duration-150 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Add Payment
        </button>
      </div>

      {subTab === 'history' ? (
        <>
          <div className="bg-white border border-slate-200/90 rounded-xl p-4 flex flex-wrap items-center gap-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search customer, code, or receipt..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>

            <select
              value={serviceFilter}
              onChange={(e) => {
                setServiceFilter(e.target.value as 'ALL' | 'CABLE' | 'INTERNET' | 'BOTH');
                setPage(1);
              }}
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
            >
              <option value="ALL">All Services</option>
              <option value="CABLE">Cable TV Only</option>
              <option value="INTERNET">Internet Only</option>
              <option value="BOTH">Both Services</option>
            </select>

            <select
              value={methodFilter}
              onChange={(e) => {
                setMethodFilter(e.target.value as 'ALL' | 'CASH' | 'UPI');
                setPage(1);
              }}
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
            >
              <option value="ALL">Cash &amp; UPI</option>
              <option value="CASH">Cash</option>
              <option value="UPI">UPI</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="APPROVED">Approved</option>
              <option value="PENDING_APPROVAL">Pending Approval</option>
              <option value="REJECTED">Rejected</option>
              <option value="REVERSED">Reversed</option>
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>

          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="table-scroll overflow-x-auto max-h-[64vh]">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Date</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Receipt</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Customer</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Service</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Method</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap text-blue-800">Cable</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap text-emerald-800">Internet</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Total</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Prev Due</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Rem. Due</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Status</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && payments.length === 0 ? (
                    Array.from({ length: 7 }).map((_, i) => (
                      <tr key={i}>
                        {Array.from({ length: 12 }).map((__, j) => (
                          <td key={j} className="py-3 px-3.5">
                            <div className="h-3.5 bg-slate-100 rounded animate-pulse w-16" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : paged.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-12 px-4 text-center">
                        <IndianRupee className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                        <p className="text-sm font-semibold text-slate-800">No payments found</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {hasFilters
                            ? 'Try adjusting or clearing your payment filters.'
                            : 'Record your first customer payment to populate the ledger.'}
                        </p>
                        {hasFilters && (
                          <button
                            type="button"
                            onClick={resetFilters}
                            className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Reset Filters
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : (
                    paged.map((p) => {
                      const prevDue =
                        (p.cablePrevOutstanding ?? 0) + (p.internetPrevOutstanding ?? 0);
                      const remDue =
                        (p.cableRemainingOutstanding ?? 0) + (p.internetRemainingOutstanding ?? 0);
                      const waText = confirmTemplate
                        ? fillWhatsappTemplate(confirmTemplate.body, {
                            name: p.customerName,
                            code: p.customerCode,
                            amount: p.totalAmount,
                            date: formatDateDisplay(p.paymentDate),
                            receipt: p.receiptNumber,
                            pending: remDue,
                          })
                        : `Hello ${p.customerName}, received Rs.${p.totalAmount} (Receipt ${p.receiptNumber}).`;
                      const waUrl = buildWhatsappClickToChatUrl(p.customerMobile, waText).url;

                      return (
                        <tr key={p.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3.5 whitespace-nowrap text-xs">
                            {formatDateDisplay(p.paymentDate)}
                          </td>
                          <td className="py-2.5 px-3.5 font-mono text-xs whitespace-nowrap">
                            {p.receiptNumber}
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <span className="font-medium text-slate-900">{p.customerName}</span>{' '}
                            <span className="text-xs font-mono text-slate-500">({p.customerCode})</span>
                          </td>
                          <td className="py-2.5 px-3.5 text-xs font-medium whitespace-nowrap">
                            {p.serviceSelection}
                          </td>
                          <td className="py-2.5 px-3.5 text-xs whitespace-nowrap">
                            {p.method}
                            {p.method === 'UPI' && p.upiRecipient ? (
                              <span
                                className={`ml-1.5 font-semibold ${
                                  p.upiRecipient === 'BALAJI' ? 'text-blue-700' : 'text-emerald-700'
                                }`}
                              >
                                ({p.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'})
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-blue-800 whitespace-nowrap">
                            {p.cableAmount > 0 ? formatINR(p.cableAmount) : '—'}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                            {p.internetAmount > 0 ? formatINR(p.internetAmount) : '—'}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                            {formatINR(p.totalAmount)}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                            {p.approvalStatus === 'APPROVED' ? formatINR(prevDue) : '—'}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                            {p.approvalStatus === 'APPROVED' ? formatINR(remDue) : '—'}
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <ApprovalStatusLabelView
                              status={p.approvalStatus}
                              notSubmitted={p.approvalStatus === 'PENDING_APPROVAL' && !p.handoverId}
                            />
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <div className="inline-flex items-center gap-3 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  generateReceiptPdf(p);
                                  showToast({
                                    title: 'Receipt PDF downloaded',
                                    description: `Saved receipt ${p.receiptNumber}.`,
                                    variant: 'success',
                                  });
                                }}
                                className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Receipt
                              </button>
                              {p.approvalStatus === 'APPROVED' && (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  WhatsApp
                                </a>
                              )}
                              {user.role === 'OWNER' && p.approvalStatus === 'APPROVED' && (
                                <button
                                  type="button"
                                  onClick={() => setReversingPayment(p)}
                                  className="inline-flex items-center gap-1 text-rose-700 hover:underline font-medium"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Reverse
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <span>
                Showing {paged.length} of {filtered.length} transactions
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[34px] px-3 py-1.5 border border-slate-300 rounded-lg disabled:opacity-40 hover:bg-slate-50"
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
                  className="min-h-[34px] px-3 py-1.5 border border-slate-300 rounded-lg disabled:opacity-40 hover:bg-slate-50"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleSubmitHandover}
            className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4 h-fit shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
          >
            <h2 className="text-base font-semibold text-slate-900">Submit Daily Handover</h2>
            <p className="text-xs text-slate-500">
              Submit your daily Cash &amp; UPI collection totals for Owner review.
            </p>

            {handoverError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {handoverError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Collection Date *</label>
              <input
                type="date"
                required
                value={collectionDate}
                onChange={(e) => setCollectionDate(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Cash Collected (₹) *</label>
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  value={cashCollected}
                  onChange={(e) => setCashCollected(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">UPI Collected (₹) *</label>
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  value={upiCollected}
                  onChange={(e) => setUpiCollected(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Number of Payments *</label>
              <input
                type="number"
                required
                min="0"
                value={paymentCount}
                onChange={(e) => setPaymentCount(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
              <textarea
                rows={2}
                value={handoverNotes}
                onChange={(e) => setHandoverNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>

            <button
              type="submit"
              disabled={handoverSaving}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 py-2.5 text-sm font-semibold text-white bg-[#091836] rounded-xl hover:bg-[#0f2552] disabled:opacity-60"
            >
              {handoverSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              {handoverSaving ? 'Submitting...' : 'Submit Handover'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/40">
              <h2 className="text-sm font-semibold text-slate-900">Handover History</h2>
            </div>
            <div className="table-scroll overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-2.5 px-3.5 font-semibold">Date</th>
                    <th className="py-2.5 px-3.5 font-semibold">Worker</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Cash</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">UPI</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Total</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Count</th>
                    <th className="py-2.5 px-3.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {handovers.map((h) => (
                    <tr key={h.id}>
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        {formatDateDisplay(h.collectionDate)}
                      </td>
                      <td className="py-2.5 px-3.5 font-medium">{h.workerName}</td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                        {formatINR(h.cashCollected)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                        {formatINR(h.upiCollected)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-semibold tabular-nums">
                        {formatINR(h.totalCollected)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono">{h.paymentCount}</td>
                      <td className="py-2.5 px-3.5">
                        <ApprovalStatusLabelView status={h.status} />
                      </td>
                    </tr>
                  ))}
                  {handovers.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No daily handovers submitted yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Owner Payment Reversal Modal */}
      {reversingPayment && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reverse Confirmed Payment"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!reversing) {
              setReversingPayment(null);
              setReverseReason('');
              setReverseError(null);
            }
          }}
        >
          <form
            onSubmit={handleReverseSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xl cablenet-modal-enter"
          >
            <h3 className="text-base font-display font-semibold text-slate-900">
              Reverse Confirmed Payment ({reversingPayment.receiptNumber})
            </h3>
            <p className="text-xs text-slate-600">
              Confirmed payments are never deleted. Reversing restores the pending balance of{' '}
              <strong>{formatINR(reversingPayment.totalAmount)}</strong> on{' '}
              <strong>{reversingPayment.customerName}</strong> and records an audit entry.
            </p>
            {reverseError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {reverseError}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reason for Reversal *
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="e.g. Wrong customer selected / UPI bounced"
                className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={reversing}
                onClick={() => {
                  setReversingPayment(null);
                  setReverseReason('');
                  setReverseError(null);
                }}
                className="min-h-[40px] px-4 py-2 text-sm border border-slate-300 rounded-xl hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reversing}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-600 rounded-xl hover:bg-rose-700 disabled:opacity-60"
              >
                {reversing && <Loader2 className="w-4 h-4 animate-spin" />}
                {reversing ? 'Reversing...' : 'Confirm Reversal'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
