import React, { useState } from 'react';
import {
  Bell,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  HandCoins,
  Loader2,
  Lock,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  formatDateDisplay,
  formatDateTimeIST,
  formatINR,
  getCurrentMonthISTClient,
  getTodayISTClient,
} from '../../lib/format.ts';
import type {
  AuthUser,
  DailyHandoverRecord,
  MonthlyBillRecord,
  MonthlyClosingRecord,
  PaymentRecord,
} from '../../lib/types.ts';
import { DailyCollectionApprovalCard } from '../DailyCollectionApprovalCard.tsx';
import { DeleteHandoverModal } from '../modals/DeleteHandoverModal.tsx';
import { ApprovalStatusLabelView, PaymentStatusLabelView } from '../StatusText.tsx';
import { TodayCollectionPanel } from '../TodayCollectionPanel.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { useToast } from '../ui/ToastProvider.tsx';

function formatPaymentMode(method: string, upiRecipient?: string | null): string {
  if (method !== 'UPI') return method;
  if (upiRecipient === 'BALAJI') return 'UPI (Balaji)';
  if (upiRecipient === 'NITHEESH') return 'UPI (Nitheesh)';
  return 'UPI';
}

function getNextMonthAndDue(currentMonth: string): { month: string; dueDate: string } {
  const [yStr, mStr] = currentMonth.split('-');
  let y = Number(yStr);
  let m = Number(mStr) + 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  const month = `${y}-${String(m).padStart(2, '0')}`;
  return { month, dueDate: `${month}-10` };
}

interface ApprovalsViewProps {
  user: AuthUser;
  payments: PaymentRecord[];
  handovers: DailyHandoverRecord[];
  bills: MonthlyBillRecord[];
  closings: MonthlyClosingRecord[];
  onRefresh: () => void;
}

export function ApprovalsView({
  user,
  payments,
  handovers,
  bills,
  closings,
  onRefresh,
}: ApprovalsViewProps) {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<'handovers' | 'payments' | 'billing'>('handovers');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Record<string, boolean>>({});

  // Confirm dialog for Approve Entire Daily Collection
  const [confirmHandoverAction, setConfirmHandoverAction] = useState<{
    handover: DailyHandoverRecord;
    decision: 'ACCEPTED' | 'REJECTED';
  } | null>(null);

  // Reject entire daily collection modal (mandatory reason)
  const [rejectingHandover, setRejectingHandover] = useState<DailyHandoverRecord | null>(null);
  const [rejectHandoverReason, setRejectHandoverReason] = useState('');
  const [deletingHandover, setDeletingHandover] = useState<DailyHandoverRecord | null>(null);
  const [cleanupConfirmOpen, setCleanupConfirmOpen] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);

  // Monthly Billing form
  const [billingMonth, setBillingMonth] = useState(getCurrentMonthISTClient());
  const [billingService, setBillingService] = useState<'BOTH' | 'CABLE' | 'INTERNET'>('BOTH');
  const [dueDate, setDueDate] = useState(() => `${getCurrentMonthISTClient()}-10`);
  const [generatingBills, setGeneratingBills] = useState(false);

  // Bill filter
  const [billMonthFilter, setBillMonthFilter] = useState('ALL');
  const [billServiceFilter, setBillServiceFilter] = useState<'ALL' | 'CABLE' | 'INTERNET'>('ALL');

  // Monthly closing
  const [closingMonth, setClosingMonth] = useState(getCurrentMonthISTClient());
  const [closingNotes, setClosingNotes] = useState('');
  const [closingBusy, setClosingBusy] = useState(false);

  const pendingPayments = payments.filter(
    (p) =>
      p.approvalStatus === 'PENDING_APPROVAL' || p.approvalStatus === 'CORRECTION_REQUESTED',
  );
  const recentReviewedPayments = payments
    .filter(
      (p) =>
        p.approvalStatus === 'APPROVED' ||
        p.approvalStatus === 'REJECTED' ||
        p.approvalStatus === 'REVERSED',
    )
    .slice()
    .sort((a, b) => {
      const aTime = new Date(a.reviewedAt || a.createdAt).getTime();
      const bTime = new Date(b.reviewedAt || b.createdAt).getTime();
      return bTime - aTime;
    })
    .slice(0, 25);
  const pendingHandovers = handovers.filter((h) => h.status === 'PENDING');
  const rejectedHandovers = handovers.filter((h) => h.status === 'REJECTED');
  const draftHandovers = handovers.filter((h) => h.status === 'DRAFT');
  const rejectedOrPendingPayments = payments.filter(
    (p) =>
      p.approvalStatus === 'PENDING_APPROVAL' ||
      p.approvalStatus === 'CORRECTION_REQUESTED' ||
      p.approvalStatus === 'REJECTED',
  );
  const hasTestItemsToClear =
    pendingHandovers.length > 0 ||
    rejectedHandovers.length > 0 ||
    draftHandovers.length > 0 ||
    rejectedOrPendingPayments.length > 0;
  const reviewedHandovers = handovers
    .filter((h) => h.status === 'ACCEPTED' || h.status === 'REJECTED')
    .slice()
    .sort((a, b) => {
      const aTime = new Date(a.reviewedAt || a.createdAt).getTime();
      const bTime = new Date(b.reviewedAt || b.createdAt).getTime();
      return bTime - aTime;
    });
  const todayStr = getTodayISTClient();
  const todaysApproved = payments.filter(
    (p) => p.approvalStatus === 'APPROVED' && p.paymentDate === todayStr,
  );
  const todaysApprovedTotal = todaysApproved.reduce((s, p) => s + p.totalAmount, 0);
  const isOwner = user.role === 'OWNER';

  const handleCleanupTestApprovals = async () => {
    setActionError(null);
    setCleaningUp(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        deletedHandovers: number;
        deletedPayments: number;
      }>('/api/payments/cleanup-test-approvals', { method: 'POST' });
      setCleanupConfirmOpen(false);
      showToast({
        title: 'Pending & rejected test approvals cleared',
        description: `Removed ${res.deletedHandovers} approval batch(es) and ${res.deletedPayments} unapproved/rejected payment entry(ies). All approved customer history is untouched.`,
        variant: 'success',
      });
      onRefresh();
    } catch (err) {
      setCleanupConfirmOpen(false);
      setActionError(err instanceof Error ? err.message : 'Unable to clear pending and rejected approvals.');
    } finally {
      setCleaningUp(false);
    }
  };

  const toggleHistoryExpand = (id: string) => {
    setExpandedHistoryIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const executeReviewHandover = async (
    handover: DailyHandoverRecord,
    decision: 'ACCEPTED' | 'REJECTED',
    reviewNotes?: string,
  ) => {
    setActionError(null);
    setBusyId(handover.id);
    try {
      const res = await apiRequest<{
        ok: boolean;
        approvedCount?: number;
        rejectedCount?: number;
      }>(`/api/payments/handovers/${handover.id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          reviewNotes: reviewNotes?.trim() || undefined,
        }),
      });
      setConfirmHandoverAction(null);
      setRejectingHandover(null);
      setRejectHandoverReason('');
      showToast({
        title:
          decision === 'ACCEPTED'
            ? 'Entire daily collection approved'
            : 'Entire daily collection rejected',
        description:
          decision === 'ACCEPTED'
            ? `${handover.workerName} · ${formatDateDisplay(handover.collectionDate)} (${res.approvedCount ?? handover.paymentCount} payments applied to customer balances)`
            : `${handover.workerName} · ${formatDateDisplay(handover.collectionDate)} (${res.rejectedCount ?? handover.paymentCount} payments rejected; balances unchanged)`,
        variant: decision === 'ACCEPTED' ? 'success' : 'warning',
      });
      onRefresh();
    } catch (err) {
      setConfirmHandoverAction(null);
      setActionError(err instanceof Error ? err.message : 'Review failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectHandoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingHandover) return;
    await executeReviewHandover(rejectingHandover, 'REJECTED', rejectHandoverReason);
  };

  const handleGenerateBills = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setGeneratingBills(true);
    try {
      const res = await apiRequest<{
        cableCreated: number;
        cableSkipped: number;
        internetCreated: number;
        internetSkipped: number;
      }>('/api/bills/generate', {
        method: 'POST',
        body: JSON.stringify({
          billingMonth,
          serviceType: billingService,
          dueDate,
        }),
      });
      showToast({
        title: `Generated ${billingMonth} monthly bills`,
        description: `Cable +${res.cableCreated}, Internet +${res.internetCreated}. Previous unpaid balances preserved.`,
        variant: 'success',
      });
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to generate bills.');
    } finally {
      setGeneratingBills(false);
    }
  };

  const handleCloseMonth = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setClosingBusy(true);
    try {
      await apiRequest('/api/bills/closings', {
        method: 'POST',
        body: JSON.stringify({
          closingMonth,
          notes: closingNotes.trim() || undefined,
        }),
      });
      setClosingNotes('');
      showToast({
        title: 'Monthly closing saved',
        description: `Permanent closing snapshot recorded for ${closingMonth}.`,
        variant: 'success',
      });
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to close month.');
    } finally {
      setClosingBusy(false);
    }
  };

  const filteredBills = bills.filter((b) => {
    if (billMonthFilter !== 'ALL' && b.billingMonth !== billMonthFilter) return false;
    if (billServiceFilter !== 'ALL' && b.serviceType !== billServiceFilter) return false;
    return true;
  });

  const availableMonths = Array.from(new Set(bills.map((b) => b.billingMonth))).sort().reverse();

  return (
    <div className="space-y-4">
      {isOwner && pendingHandovers.length > 0 && (
        <div className="bg-blue-50/90 border border-blue-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </span>
            <div>
              <p className="text-sm font-extrabold text-[#0b234d]">
                Daily Collection Approval
              </p>
              <p className="text-xs text-slate-600 mt-0.5">
                {pendingHandovers.length === 1
                  ? `1 consolidated notification from ${pendingHandovers[0].workerName} (${pendingHandovers[0].paymentCount} payments · ${formatINR(pendingHandovers[0].totalCollected)}).`
                  : `${pendingHandovers.length} consolidated daily collection notifications awaiting review.`}
              </p>
            </div>
          </div>
          {subTab !== 'handovers' && (
            <button
              type="button"
              onClick={() => setSubTab('handovers')}
              className="min-h-[38px] px-4 py-1.5 rounded-full bg-[#0d6efd] text-white text-xs font-bold hover:bg-[#0a58ca]"
            >
              Open Approval Screen
            </button>
          )}
        </div>
      )}

      <TodayCollectionPanel user={user} refreshKey={payments.length} compactDefault />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <p className="text-xs font-medium text-slate-500">Today&apos;s Approved Collection</p>
          <p className="text-xl font-display font-bold text-emerald-700 mt-1 font-mono tabular-nums tracking-tight">
            {formatINR(todaysApprovedTotal)}
          </p>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            {todaysApproved.length} approved entries today
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSubTab('handovers')}
          className={`text-left bg-white border rounded-xl p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 ${
            subTab === 'handovers' ? 'border-amber-400 ring-2 ring-amber-500/15' : 'border-slate-200/90 hover:border-amber-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Daily Collections Awaiting Approval</p>
          <p className="text-xl font-display font-bold text-amber-700 mt-1 font-mono tabular-nums tracking-tight">
            {pendingHandovers.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">One approval per submitted worker day</p>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('payments')}
          className={`text-left bg-white border rounded-xl p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.06)] active:scale-[0.99] transition-all duration-150 ${
            subTab === 'payments' ? 'border-blue-400 ring-2 ring-blue-500/15' : 'border-slate-200/90 hover:border-blue-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Individual Payment Records</p>
          <p className="text-xl font-display font-bold text-blue-700 mt-1 font-mono tabular-nums tracking-tight">
            {recentReviewedPayments.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">View individual ledger entries &amp; history</p>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-xl w-full sm:w-fit">
          <button
            type="button"
            onClick={() => setSubTab('handovers')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 ${
              subTab === 'handovers' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Daily Collection Approvals ({pendingHandovers.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('payments')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 ${
              subTab === 'payments' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Payment Records
          </button>
          <button
            type="button"
            onClick={() => setSubTab('billing')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 ${
              subTab === 'billing' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Monthly Billing &amp; Closing
          </button>
        </div>

        {isOwner && hasTestItemsToClear && (
          <button
            type="button"
            onClick={() => setCleanupConfirmOpen(true)}
            disabled={cleaningUp}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold transition-colors disabled:opacity-60"
          >
            {cleaningUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            Clear Pending &amp; Rejected ({pendingHandovers.length + rejectedHandovers.length + draftHandovers.length})
          </button>
        )}
      </div>

      {actionError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-800">
          {actionError}
        </div>
      )}

      {/* Payment Records (Read-only Ledger — approvals happen in Daily Collection Approvals) */}
      {subTab === 'payments' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/40 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Queued Entries Waiting in Daily Batches ({pendingPayments.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Individual customers are never sent separately — approve them together under{' '}
                  <button
                    type="button"
                    onClick={() => setSubTab('handovers')}
                    className="font-semibold text-blue-700 hover:underline"
                  >
                    Daily Collection Approvals
                  </button>
                  .
                </p>
              </div>
              <span className="text-xs font-medium text-slate-500">
                Read-only ledger view
              </span>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {pendingPayments.map((p) => (
                <div key={p.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">
                        {p.customerName}{' '}
                        <span className="font-mono text-xs font-normal text-slate-500">
                          ({p.customerCode})
                        </span>
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {formatDateDisplay(p.paymentDate)} · {formatPaymentMode(p.method, p.upiRecipient)} · By {p.enteredByName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-400 mt-0.5">{p.receiptNumber}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                        {formatINR(p.totalAmount)}
                      </p>
                      <ApprovalStatusLabelView
                        status={p.approvalStatus}
                        notSubmitted={p.approvalStatus === 'PENDING_APPROVAL' && !p.handoverId}
                      />
                    </div>
                  </div>

                  {(p.cableAmount > 0 || p.internetAmount > 0) && (
                    <div className="flex items-center gap-4 text-xs bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
                      {p.cableAmount > 0 && (
                        <span className="text-blue-800 font-mono">Cable: {formatINR(p.cableAmount)}</span>
                      )}
                      {p.internetAmount > 0 && (
                        <span className="text-emerald-800 font-mono">
                          Internet: {formatINR(p.internetAmount)}
                        </span>
                      )}
                    </div>
                  )}

                  {p.correctionNote && (
                    <p className="text-xs text-blue-700">Correction note: {p.correctionNote}</p>
                  )}

                  <p className="text-[11px] font-medium text-slate-500">
                    {p.handoverId
                      ? 'Included in a submitted Daily Collection Approval'
                      : "Still in worker's Today's Collection list (not submitted yet)"}
                  </p>
                </div>
              ))}
              {pendingPayments.length === 0 && (
                <div className="py-12 px-4 text-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-slate-800">All caught up</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    No payments are awaiting approval right now.
                  </p>
                </div>
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block table-scroll overflow-x-auto max-h-[60vh]">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-3 px-3.5 font-semibold">Date</th>
                    <th className="py-3 px-3.5 font-semibold">Receipt</th>
                    <th className="py-3 px-3.5 font-semibold">Customer</th>
                    <th className="py-3 px-3.5 font-semibold">Entered By</th>
                    <th className="py-3 px-3.5 font-semibold">Method</th>
                    <th className="py-3 px-3.5 font-semibold text-right text-blue-800">Cable</th>
                    <th className="py-3 px-3.5 font-semibold text-right text-emerald-800">Internet</th>
                    <th className="py-3 px-3.5 font-semibold text-right">Total</th>
                    <th className="py-3 px-3.5 font-semibold">Status</th>
                    <th className="py-3 px-3.5 font-semibold">Batch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingPayments.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        {formatDateDisplay(p.paymentDate)}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono text-xs">{p.receiptNumber}</td>
                      <td className="py-2.5 px-3.5">
                        <div>
                          <span className="font-medium text-slate-900">{p.customerName}</span>{' '}
                          <span className="text-xs font-mono text-slate-500">({p.customerCode})</span>
                        </div>
                        {p.correctionNote && (
                          <div className="text-xs text-blue-700 mt-0.5">
                            Correction note: {p.correctionNote}
                          </div>
                        )}
                        {p.upiReference && (
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            UPI Ref: {p.upiReference}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-700">{p.enteredByName}</td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap font-medium">
                        {formatPaymentMode(p.method, p.upiRecipient)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-blue-800">
                        {p.cableAmount > 0 ? formatINR(p.cableAmount) : '—'}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-emerald-800">
                        {p.internetAmount > 0 ? formatINR(p.internetAmount) : '—'}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-semibold tabular-nums">
                        {formatINR(p.totalAmount)}
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <ApprovalStatusLabelView
                          status={p.approvalStatus}
                          notSubmitted={p.approvalStatus === 'PENDING_APPROVAL' && !p.handoverId}
                        />
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap text-xs text-slate-600">
                        {p.handoverId ? 'Submitted in Batch' : "Worker's Draft List"}
                      </td>
                    </tr>
                  ))}
                  {pendingPayments.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-500">
                        <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
                        <p className="text-sm font-semibold text-slate-800">All caught up</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          No payments are awaiting approval right now.
                        </p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recent Approvals (shown directly underneath current approvals) */}
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/40 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Recent Approvals ({recentReviewedPayments.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Latest approved, rejected, or reversed payment decisions
                </p>
              </div>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {recentReviewedPayments.map((p) => (
                <div key={`recent-m-${p.id}`} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">
                        {p.customerName}{' '}
                        <span className="font-mono text-xs font-normal text-slate-500">
                          ({p.customerCode})
                        </span>
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {formatDateDisplay(p.paymentDate)} · {formatPaymentMode(p.method, p.upiRecipient)} · By {p.enteredByName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-400 mt-0.5">
                        {p.receiptNumber}
                        {p.reviewedAt ? ` · Reviewed ${formatDateTimeIST(p.reviewedAt)}` : ''}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {formatINR(p.totalAmount)}
                      </p>
                      <ApprovalStatusLabelView status={p.approvalStatus} />
                    </div>
                  </div>
                  {(p.rejectionReason || p.reversalReason) && (
                    <p className="text-xs text-rose-700">
                      Reason: {p.rejectionReason || p.reversalReason}
                    </p>
                  )}
                </div>
              ))}
              {recentReviewedPayments.length === 0 && (
                <div className="py-10 px-4 text-center text-xs text-slate-500">
                  No recent approval decisions yet.
                </div>
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block table-scroll overflow-x-auto max-h-[50vh]">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-2.5 px-3.5 font-semibold">Date</th>
                    <th className="py-2.5 px-3.5 font-semibold">Receipt</th>
                    <th className="py-2.5 px-3.5 font-semibold">Customer</th>
                    <th className="py-2.5 px-3.5 font-semibold">Entered By</th>
                    <th className="py-2.5 px-3.5 font-semibold">Method</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right text-blue-800">Cable</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right text-emerald-800">Internet</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Total</th>
                    <th className="py-2.5 px-3.5 font-semibold">Status</th>
                    <th className="py-2.5 px-3.5 font-semibold">Reviewed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentReviewedPayments.map((p) => (
                    <tr key={`recent-${p.id}`} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        {formatDateDisplay(p.paymentDate)}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono text-xs">{p.receiptNumber}</td>
                      <td className="py-2.5 px-3.5">
                        <div>
                          <span className="font-medium text-slate-900">{p.customerName}</span>{' '}
                          <span className="text-xs font-mono text-slate-500">({p.customerCode})</span>
                        </div>
                        {(p.rejectionReason || p.reversalReason) && (
                          <div className="text-xs text-rose-700 mt-0.5">
                            Reason: {p.rejectionReason || p.reversalReason}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-700">{p.enteredByName}</td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap font-medium">
                        {formatPaymentMode(p.method, p.upiRecipient)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-blue-800">
                        {p.cableAmount > 0 ? formatINR(p.cableAmount) : '—'}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-emerald-800">
                        {p.internetAmount > 0 ? formatINR(p.internetAmount) : '—'}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-semibold tabular-nums">
                        {formatINR(p.totalAmount)}
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <ApprovalStatusLabelView status={p.approvalStatus} />
                      </td>
                      <td className="py-2.5 px-3.5 text-xs text-slate-600 whitespace-nowrap">
                        <div>{p.reviewedByName || '—'}</div>
                        {p.reviewedAt && (
                          <div className="text-[11px] text-slate-400">
                            {formatDateTimeIST(p.reviewedAt)}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {recentReviewedPayments.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-xs text-slate-500">
                        No recent approval decisions yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Consolidated Daily Collection Approvals & Recent Approvals History */}
      {subTab === 'handovers' && (
        <div className="space-y-6">
          {/* Current Pending Daily Collection Approval Cards (Exact Reference Design) */}
          {pendingHandovers.length > 0 ? (
            <div className="space-y-6">
              {pendingHandovers.map((h) => (
                <DailyCollectionApprovalCard
                  key={h.id}
                  handover={h}
                  isOwner={isOwner}
                  busy={busyId === h.id}
                  onApprove={(target) =>
                    setConfirmHandoverAction({ handover: target, decision: 'ACCEPTED' })
                  }
                  onReject={(target) => {
                    setRejectingHandover(target);
                    setRejectHandoverReason('');
                  }}
                  onDelete={(target) => setDeletingHandover(target)}
                />
              ))}
            </div>
          ) : (
            <div className="bg-white border border-blue-200/80 rounded-[28px] py-14 px-6 text-center shadow-[0_8px_28px_rgba(37,99,235,0.06)]">
              <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto mb-2.5" />
              <p className="text-base font-display font-bold text-[#0b234d]">All caught up</p>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                No Daily Collection Approval batches are awaiting review right now.
              </p>
            </div>
          )}

          {/* Recent Approvals (Daily Submission & Approval History directly underneath current approvals) */}
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/40 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Daily Collection History ({reviewedHandovers.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Permanent history of approved daily collection submissions (rejected test batches can be cleared safely)
                </p>
              </div>
              {isOwner && hasTestItemsToClear && (
                <button
                  type="button"
                  onClick={() => setCleanupConfirmOpen(true)}
                  disabled={cleaningUp}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear All Pending &amp; Rejected
                </button>
              )}
            </div>

            {reviewedHandovers.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-500">
                <HandCoins className="w-7 h-7 text-slate-300 mx-auto mb-1.5" />
                No reviewed daily collection submissions yet.
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Date</th>
                        <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Worker</th>
                        <th className="py-2.5 px-3 font-semibold text-right text-blue-800 whitespace-nowrap">Cable</th>
                        <th className="py-2.5 px-3 font-semibold text-right text-emerald-800 whitespace-nowrap">Internet</th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Cash</th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">UPI</th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Grand Total</th>
                        <th className="py-2.5 px-3 font-semibold text-center whitespace-nowrap">Payments</th>
                        <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status</th>
                        <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Approval Date</th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">List</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reviewedHandovers.map((h) => {
                        const isOpen = Boolean(expandedHistoryIds[h.id]);
                        const batchPayments = h.payments ?? [];
                        const cableList = batchPayments.filter((p) => p.cableAmount > 0);
                        const internetList = batchPayments.filter((p) => p.internetAmount > 0);
                        const cableTotal =
                          h.cableTotal ?? cableList.reduce((s, p) => s + p.cableAmount, 0);
                        const internetTotal =
                          h.internetTotal ?? internetList.reduce((s, p) => s + p.internetAmount, 0);
                        return (
                          <React.Fragment key={`hist-row-${h.id}`}>
                            <tr className="hover:bg-slate-50/80">
                              <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                                {formatDateDisplay(h.collectionDate)}
                              </td>
                              <td className="py-2.5 px-3 text-slate-800 whitespace-nowrap">
                                {h.workerName}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-800 whitespace-nowrap">
                                {formatINR(cableTotal)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                                {formatINR(internetTotal)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {formatINR(h.cashCollected)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {formatINR(h.upiCollected)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                                {formatINR(h.totalCollected)}
                              </td>
                              <td className="py-2.5 px-3 text-center font-mono text-slate-700">
                                {h.paymentCount}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <ApprovalStatusLabelView status={h.status} context="HANDOVER" />
                              </td>
                              <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                                <div>{h.reviewedAt ? formatDateDisplay(h.reviewedAt) : '—'}</div>
                                {h.reviewedByName && (
                                  <div className="text-[11px] text-slate-400">
                                    By {h.reviewedByName}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => toggleHistoryExpand(h.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                  >
                                    {isOpen ? (
                                      <>
                                        <ChevronUp className="w-3.5 h-3.5" />
                                        Hide
                                      </>
                                    ) : (
                                      <>
                                        <ChevronDown className="w-3.5 h-3.5" />
                                        View
                                      </>
                                    )}
                                  </button>
                                  {h.status === 'REJECTED' && (
                                    <button
                                      type="button"
                                      onClick={() => setDeletingHandover(h)}
                                      title="Delete rejected approval"
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="bg-blue-50/30">
                                <td colSpan={11} className="p-4">
                                  <DailyCollectionApprovalCard
                                    handover={h}
                                    isOwner={false}
                                    onDelete={
                                      h.status === 'REJECTED'
                                        ? (target) => setDeletingHandover(target)
                                        : undefined
                                    }
                                  />
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="lg:hidden divide-y divide-slate-100">
                  {reviewedHandovers.map((h) => {
                    const isOpen = Boolean(expandedHistoryIds[h.id]);
                    const batchPayments = h.payments ?? [];
                    const cableList = batchPayments.filter((p) => p.cableAmount > 0);
                    const internetList = batchPayments.filter((p) => p.internetAmount > 0);
                    const cableTotal =
                      h.cableTotal ?? cableList.reduce((s, p) => s + p.cableAmount, 0);
                    const internetTotal =
                      h.internetTotal ?? internetList.reduce((s, p) => s + p.internetAmount, 0);

                    return (
                      <div key={`hist-m-${h.id}`} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-slate-900">
                                {h.workerName} · {formatDateDisplay(h.collectionDate)}
                              </span>
                              <ApprovalStatusLabelView status={h.status} context="HANDOVER" />
                            </div>
                            <p className="text-xs text-slate-500">
                              {h.paymentCount} payments · Cable {formatINR(cableTotal)} · Internet{' '}
                              {formatINR(internetTotal)} · Cash {formatINR(h.cashCollected)} · UPI{' '}
                              {formatINR(h.upiCollected)}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {h.reviewedByName ? `Approved/Reviewed by ${h.reviewedByName}` : 'Reviewed'}
                              {h.reviewedAt ? ` · ${formatDateTimeIST(h.reviewedAt)}` : ''}
                            </p>
                            {h.reviewNotes && (
                              <p className="text-xs text-slate-700 font-medium">
                                Note: {h.reviewNotes}
                              </p>
                            )}
                          </div>
                          <span className="font-mono text-base font-bold text-slate-900 tabular-nums shrink-0">
                            {formatINR(h.totalCollected)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleHistoryExpand(h.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {isOpen ? (
                              <>
                                <ChevronUp className="w-3.5 h-3.5" />
                                Hide List
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-3.5 h-3.5" />
                                View List
                              </>
                            )}
                          </button>
                          {h.status === 'REJECTED' && (
                            <button
                              type="button"
                              onClick={() => setDeletingHandover(h)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                        {isOpen && (
                          <div className="pt-2">
                            <DailyCollectionApprovalCard
                              handover={h}
                              isOwner={false}
                              onDelete={
                                h.status === 'REJECTED'
                                  ? (target) => setDeletingHandover(target)
                                  : undefined
                              }
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Monthly Billing & Closing */}
      {subTab === 'billing' && (
        <div className="space-y-6">
          {isOwner && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <form
                onSubmit={handleGenerateBills}
                className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
              >
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-blue-600" />
                  <h3 className="text-sm font-semibold text-slate-900">Generate Monthly Bills</h3>
                </div>
                <p className="text-xs text-slate-500">
                  Creates bills for active subscriptions without resetting, deleting, or changing any customer&apos;s updated monthly bill amount. Generating next month&apos;s bills safely adds next month&apos;s charge on top of unpaid pending balances.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = getNextMonthAndDue(getCurrentMonthISTClient());
                      setBillingMonth(next.month);
                      setDueDate(next.dueDate);
                    }}
                    className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
                  >
                    Prepare Next Month ({getNextMonthAndDue(getCurrentMonthISTClient()).month})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const curr = getCurrentMonthISTClient();
                      setBillingMonth(curr);
                      setDueDate(`${curr}-10`);
                    }}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200"
                  >
                    Current Month ({getCurrentMonthISTClient()})
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Month</label>
                    <input
                      type="month"
                      required
                      value={billingMonth}
                      onChange={(e) => setBillingMonth(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Service</label>
                    <select
                      value={billingService}
                      onChange={(e) =>
                        setBillingService(e.target.value as 'BOTH' | 'CABLE' | 'INTERNET')
                      }
                      className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                    >
                      <option value="BOTH">Cable &amp; Internet</option>
                      <option value="CABLE">Cable TV Only</option>
                      <option value="INTERNET">Internet Only</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                    <input
                      type="date"
                      required
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={generatingBills}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#091836] rounded-xl hover:bg-[#0f2552] disabled:opacity-60"
                >
                  {generatingBills && <Loader2 className="w-4 h-4 animate-spin" />}
                  {generatingBills ? 'Generating...' : 'Generate Bills'}
                </button>
              </form>

              <form
                onSubmit={handleCloseMonth}
                className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
              >
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-slate-700" />
                  <h3 className="text-sm font-semibold text-slate-900">Record Monthly Closing</h3>
                </div>
                <p className="text-xs text-slate-500">
                  Saves permanent monthly billed, collected, and carried-forward pending totals into PostgreSQL.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Closing Month</label>
                    <input
                      type="month"
                      required
                      value={closingMonth}
                      onChange={(e) => setClosingMonth(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                    <input
                      type="text"
                      value={closingNotes}
                      onChange={(e) => setClosingNotes(e.target.value)}
                      placeholder="Optional closing remarks"
                      className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={closingBusy}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-900 border border-slate-300 rounded-xl hover:bg-slate-50 disabled:opacity-60"
                >
                  {closingBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {closingBusy ? 'Saving Closing...' : 'Save Monthly Closing'}
                </button>
              </form>
            </div>
          )}

          {/* Monthly Bills Ledger */}
          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/40 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-slate-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Monthly Billing Ledger ({filteredBills.length})
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={billMonthFilter}
                  onChange={(e) => setBillMonthFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ALL">All Months</option>
                  {availableMonths.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <select
                  value={billServiceFilter}
                  onChange={(e) =>
                    setBillServiceFilter(e.target.value as 'ALL' | 'CABLE' | 'INTERNET')
                  }
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ALL">All Services</option>
                  <option value="CABLE">Cable TV</option>
                  <option value="INTERNET">Internet</option>
                </select>
              </div>
            </div>

            <div className="table-scroll overflow-x-auto max-h-[50vh]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-2.5 px-3.5 font-semibold">Month</th>
                    <th className="py-2.5 px-3.5 font-semibold">Code</th>
                    <th className="py-2.5 px-3.5 font-semibold">Customer</th>
                    <th className="py-2.5 px-3.5 font-semibold">Service</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Billed</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Paid</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Pending</th>
                    <th className="py-2.5 px-3.5 font-semibold">Due Date</th>
                    <th className="py-2.5 px-3.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredBills.slice(0, 100).map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3.5 font-mono">{b.billingMonth}</td>
                      <td className="py-2.5 px-3.5 font-mono text-slate-600">{b.customerCode}</td>
                      <td className="py-2.5 px-3.5 font-medium text-slate-900">{b.customerName}</td>
                      <td
                        className={`py-2.5 px-3.5 font-semibold ${
                          b.serviceType === 'CABLE' ? 'text-blue-700' : 'text-emerald-700'
                        }`}
                      >
                        {b.serviceType === 'CABLE' ? 'Cable TV' : 'Internet'}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                        {formatINR(b.totalAmount)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                        {formatINR(b.paidAmount)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-semibold tabular-nums">
                        {formatINR(b.balanceAmount)}
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap">{formatDateDisplay(b.dueDate)}</td>
                      <td className="py-2.5 px-3.5">
                        <PaymentStatusLabelView status={b.status} />
                      </td>
                    </tr>
                  ))}
                  {filteredBills.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        No monthly bills generated yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Monthly Closing History */}
          {closings.length > 0 && (
            <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/40">
                <h3 className="text-sm font-semibold text-slate-900">Monthly Closing Records</h3>
              </div>
              <div className="table-scroll overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                    <tr>
                      <th className="py-2.5 px-3.5 font-semibold">Month</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right text-blue-800">Cable Billed</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right text-blue-800">Cable Collected</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right text-blue-800">Cable Pending</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right text-emerald-800">Internet Billed</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right text-emerald-800">Internet Collected</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right text-emerald-800">Internet Pending</th>
                      <th className="py-2.5 px-3.5 font-semibold">Closed By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {closings.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 px-3.5 font-mono font-semibold">{c.closingMonth}</td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                          {formatINR(c.totalBilledCable)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                          {formatINR(c.totalCollectedCable)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                          {formatINR(c.totalPendingCable)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                          {formatINR(c.totalBilledInternet)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                          {formatINR(c.totalCollectedInternet)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                          {formatINR(c.totalPendingInternet)}
                        </td>
                        <td className="py-2.5 px-3.5">{c.closedByName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Confirm Approve Entire Daily Collection Dialog */}
      <ConfirmDialog
        open={Boolean(confirmHandoverAction)}
        title="Approve Entire Daily Collection?"
        description={
          confirmHandoverAction
            ? `Approve all ${confirmHandoverAction.handover.paymentCount} payments (${formatINR(confirmHandoverAction.handover.totalCollected)}) submitted by ${confirmHandoverAction.handover.workerName} for ${formatDateDisplay(confirmHandoverAction.handover.collectionDate)}? All linked customer balances will be updated together in one action.`
            : ''
        }
        confirmLabel="Approve Entire Collection"
        variant="success"
        busy={Boolean(
          confirmHandoverAction && busyId === confirmHandoverAction.handover.id,
        )}
        onCancel={() => setConfirmHandoverAction(null)}
        onConfirm={() => {
          if (confirmHandoverAction) {
            executeReviewHandover(
              confirmHandoverAction.handover,
              confirmHandoverAction.decision,
            );
          }
        }}
      >
        {confirmHandoverAction && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-blue-700">Cable Total</span>
              <span className="font-mono font-semibold text-blue-900">
                {formatINR(confirmHandoverAction.handover.cableTotal ?? 0)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-emerald-700">Internet Total</span>
              <span className="font-mono font-semibold text-emerald-900">
                {formatINR(confirmHandoverAction.handover.internetTotal ?? 0)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Cash (Expected / Actual)</span>
              <span className="font-mono font-semibold">
                {formatINR(confirmHandoverAction.handover.cashCollected)} /{' '}
                {formatINR(
                  confirmHandoverAction.handover.actualCashHanded !== null
                    ? confirmHandoverAction.handover.actualCashHanded
                    : confirmHandoverAction.handover.cashCollected,
                )}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">UPI Collected</span>
              <span className="font-mono font-semibold">
                {formatINR(confirmHandoverAction.handover.upiCollected)}
              </span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
              <span>Overall Total ({confirmHandoverAction.handover.paymentCount})</span>
              <span className="font-mono">
                {formatINR(confirmHandoverAction.handover.totalCollected)}
              </span>
            </div>
          </div>
        )}
      </ConfirmDialog>

      {/* Reject Entire Daily Collection Modal */}
      {rejectingHandover && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reject Daily Collection"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (busyId !== rejectingHandover.id) {
              setRejectingHandover(null);
              setRejectHandoverReason('');
            }
          }}
        >
          <form
            onSubmit={handleRejectHandoverSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xl cablenet-modal-enter"
          >
            <div>
              <h3 className="text-base font-display font-semibold text-slate-900">
                Reject Entire Daily Collection?
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                {rejectingHandover.workerName} · {formatDateDisplay(rejectingHandover.collectionDate)} ·{' '}
                {rejectingHandover.paymentCount} payments ({formatINR(rejectingHandover.totalCollected)}). Confirmed customer balances will not be modified.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reason for Rejection *
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={rejectHandoverReason}
                onChange={(e) => setRejectHandoverReason(e.target.value)}
                placeholder="e.g. Cash mismatch / verify customer amounts"
                className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busyId === rejectingHandover.id}
                onClick={() => {
                  setRejectingHandover(null);
                  setRejectHandoverReason('');
                }}
                className="min-h-[40px] px-4 py-2 text-sm border border-slate-300 rounded-xl hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === rejectingHandover.id}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-600 rounded-xl hover:bg-rose-700 disabled:opacity-60"
              >
                {busyId === rejectingHandover.id && <Loader2 className="w-4 h-4 animate-spin" />}
                Reject Daily Collection
              </button>
            </div>
          </form>
        </div>
      )}

      <DeleteHandoverModal
        target={deletingHandover}
        onClose={() => setDeletingHandover(null)}
        onDeleted={onRefresh}
      />
      <ConfirmDialog
        open={cleanupConfirmOpen}
        title="Clear all pending & rejected approvals?"
        description={`This will permanently remove ${pendingHandovers.length} pending batch(es), ${rejectedHandovers.length} rejected batch(es), ${draftHandovers.length} draft(s), and ${rejectedOrPendingPayments.length} pending/rejected payment entry(ies). All Approved customer payments, Accepted daily collection history, customer records, and billing balances will remain untouched.`}
        confirmLabel={cleaningUp ? 'Clearing...' : 'Clear Pending & Rejected'}
        cancelLabel="Cancel"
        variant="danger"
        busy={cleaningUp}
        onCancel={() => setCleanupConfirmOpen(false)}
        onConfirm={handleCleanupTestApprovals}
      />
    </div>
  );
}
