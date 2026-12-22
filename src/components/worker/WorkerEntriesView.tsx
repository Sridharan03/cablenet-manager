import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Clock,
  Edit3,
  Loader2,
  RefreshCw,
  Undo2,
  WifiOff,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { formatDateDisplay, formatDateTimeIST, formatINR } from '../../lib/format.ts';
import type { OfflineQueuedPayment, PaymentRecord } from '../../lib/types.ts';
import { ApprovalStatusLabelView } from '../StatusText.tsx';
import { useToast } from '../ui/ToastProvider.tsx';

type EntryFilter =
  | 'ALL'
  | 'NOT_SUBMITTED'
  | 'AWAITING_OWNER'
  | 'APPROVED'
  | 'REJECTED'
  | 'CORRECTION_REQUESTED';

interface WorkerEntriesViewProps {
  payments: PaymentRecord[];
  offlineQueue: OfflineQueuedPayment[];
  isOnline: boolean;
  syncingOffline: boolean;
  loading: boolean;
  onSyncOffline: () => void;
  onRefresh: () => Promise<void> | void;
}

export function WorkerEntriesView({
  payments,
  offlineQueue,
  isOnline,
  syncingOffline,
  loading,
  onSyncOffline,
  onRefresh,
}: WorkerEntriesViewProps) {
  const { showToast } = useToast();
  const [filter, setFilter] = useState<EntryFilter>('ALL');
  const [selectedEntry, setSelectedEntry] = useState<PaymentRecord | null>(null);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionNote, setCorrectionNote] = useState('');
  const [submittingCorrection, setSubmittingCorrection] = useState(false);
  const [undoingEntry, setUndoingEntry] = useState(false);
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const [correctionSuccess, setCorrectionSuccess] = useState<string | null>(null);

  const counts = useMemo(() => {
    const map = {
      ALL: payments.length,
      NOT_SUBMITTED: 0,
      AWAITING_OWNER: 0,
      APPROVED: 0,
      REJECTED: 0,
      CORRECTION_REQUESTED: 0,
    };
    for (const p of payments) {
      if (p.approvalStatus === 'PENDING_APPROVAL') {
        if (p.handoverId) map.AWAITING_OWNER += 1;
        else map.NOT_SUBMITTED += 1;
      } else if (p.approvalStatus === 'APPROVED') map.APPROVED += 1;
      else if (p.approvalStatus === 'REJECTED') map.REJECTED += 1;
      else if (p.approvalStatus === 'CORRECTION_REQUESTED') map.CORRECTION_REQUESTED += 1;
    }
    return map;
  }, [payments]);

  const filtered = useMemo(() => {
    if (filter === 'ALL') return payments;
    if (filter === 'NOT_SUBMITTED') {
      return payments.filter((p) => p.approvalStatus === 'PENDING_APPROVAL' && !p.handoverId);
    }
    if (filter === 'AWAITING_OWNER') {
      return payments.filter((p) => p.approvalStatus === 'PENDING_APPROVAL' && Boolean(p.handoverId));
    }
    return payments.filter((p) => p.approvalStatus === filter);
  }, [payments, filter]);

  const handleOpenEntry = (entry: PaymentRecord) => {
    setSelectedEntry(entry);
    setCorrectionOpen(false);
    setCorrectionNote(entry.correctionNote || '');
    setCorrectionError(null);
    setCorrectionSuccess(null);
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEntry) return;
    setSubmittingCorrection(true);
    setCorrectionError(null);
    setCorrectionSuccess(null);
    try {
      await apiRequest(`/api/payments/${selectedEntry.id}/request-correction`, {
        method: 'POST',
        body: JSON.stringify({ note: correctionNote.trim() }),
      });
      await onRefresh();
      setCorrectionSuccess('Correction request logged for Owner review. Original entry history preserved.');
      setCorrectionOpen(false);
      showToast({
        title: 'Correction request sent',
        description: 'Owner will review your note.',
        variant: 'info',
      });
      setSelectedEntry((prev) =>
        prev
          ? {
              ...prev,
              approvalStatus:
                prev.approvalStatus === 'APPROVED' ? 'APPROVED' : 'CORRECTION_REQUESTED',
              correctionNote: correctionNote.trim(),
              correctionRequestedAt: new Date().toISOString(),
            }
          : null,
      );
    } catch (err) {
      setCorrectionError(
        err instanceof Error ? err.message : 'Unable to submit correction request.',
      );
    } finally {
      setSubmittingCorrection(false);
    }
  };

  const handleUndoUnsubmitted = async () => {
    if (!selectedEntry || undoingEntry) return;
    setUndoingEntry(true);
    setCorrectionError(null);
    setCorrectionSuccess(null);
    try {
      await apiRequest(`/api/payments/${selectedEntry.id}`, { method: 'DELETE' });
      const removedName = selectedEntry.customerName;
      const removedAmt = selectedEntry.totalAmount;
      setSelectedEntry(null);
      showToast({
        title: 'Entry undone',
        description: `Removed ${removedName} (${formatINR(removedAmt)}) from Today's Collection.`,
        variant: 'info',
      });
      await onRefresh();
    } catch (err) {
      setCorrectionError(err instanceof Error ? err.message : 'Unable to undo this entry.');
    } finally {
      setUndoingEntry(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      {/* Offline Queued Entries */}
      {offlineQueue.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl overflow-hidden">
          <div className="p-3.5 border-b border-amber-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
              <div>
                <p className="text-xs font-bold text-amber-900">
                  Queued Offline ({offlineQueue.length}) — Not Approved
                </p>
                <p className="text-[11px] text-amber-800">
                  Waiting for internet connection to save to server database.
                </p>
              </div>
            </div>
            {isOnline && (
              <button
                type="button"
                onClick={onSyncOffline}
                disabled={syncingOffline}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 text-white text-xs font-semibold hover:bg-amber-800 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingOffline ? 'animate-spin' : ''}`} />
                {syncingOffline ? 'Syncing...' : 'Sync Now'}
              </button>
            )}
          </div>
          <div className="divide-y divide-amber-200">
            {offlineQueue.map((item) => (
              <div key={item.idempotencyKey} className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {item.customerName} ({item.customerCode})
                  </p>
                  <p className="text-xs text-slate-700 mt-0.5">
                    {item.serviceSelection === 'BOTH'
                      ? 'Cable & Internet'
                      : item.serviceSelection === 'CABLE'
                        ? 'Cable TV'
                        : 'Internet'}{' '}
                    · {item.method} · Queued {formatDateTimeIST(item.queuedAt)}
                  </p>
                  {item.lastError && (
                    <p className="text-[11px] font-medium text-rose-700 mt-0.5">{item.lastError}</p>
                  )}
                </div>
                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                  {formatINR(item.totalAmount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-1.5 flex items-center gap-1.5 overflow-x-auto shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        {(
          [
            { id: 'ALL', label: `All (${counts.ALL})` },
            { id: 'NOT_SUBMITTED', label: `Not Sent Yet (${counts.NOT_SUBMITTED})` },
            { id: 'AWAITING_OWNER', label: `Awaiting Owner (${counts.AWAITING_OWNER})` },
            { id: 'APPROVED', label: `Approved (${counts.APPROVED})` },
            { id: 'CORRECTION_REQUESTED', label: `Correction Requested (${counts.CORRECTION_REQUESTED})` },
            { id: 'REJECTED', label: `Rejected (${counts.REJECTED})` },
          ] as Array<{ id: EntryFilter; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-all duration-150 ${
              filter === tab.id
                ? 'bg-[#091836] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Entries List */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden divide-y divide-slate-100 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        {loading && payments.length === 0 ? (
          <div className="p-4 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-16 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-1.5">
            <Clock className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-800">No entries in this status</p>
            <p className="text-xs text-slate-500">Switch filters above to view other submissions.</p>
          </div>
        ) : (
          filtered.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => handleOpenEntry(p)}
              className="w-full p-4 flex items-start justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-slate-900 truncate">
                    {p.customerName}
                  </span>
                  <span className="font-mono text-xs text-slate-500">({p.customerCode})</span>
                </div>
                <p className="text-xs text-slate-600">
                  {p.serviceSelection === 'BOTH'
                    ? 'Cable & Internet'
                    : p.serviceSelection === 'CABLE'
                      ? 'Cable TV'
                      : 'Internet Broadband'}{' '}
                  · {p.method}
                  {p.method === 'UPI' && p.upiRecipient
                    ? ` (${p.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'})`
                    : ''}{' '}
                  · {formatDateTimeIST(p.createdAt)}
                </p>
                <div className="pt-0.5 flex items-center gap-2 flex-wrap">
                  <ApprovalStatusLabelView
                    status={p.approvalStatus}
                    notSubmitted={p.approvalStatus === 'PENDING_APPROVAL' && !p.handoverId}
                  />
                  {p.approvalStatus === 'PENDING_APPROVAL' && (
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border ${
                        p.handoverId
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-blue-50 text-blue-700 border-blue-200'
                      }`}
                    >
                      {p.handoverId
                        ? 'Submitted in Daily Batch'
                        : "In Today's Collection (No Alert Sent)"}
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-slate-400">{p.receiptNumber}</span>
                </div>
                {p.rejectionReason && (
                  <p className="text-xs text-rose-700 pt-0.5">Reason: {p.rejectionReason}</p>
                )}
                {p.correctionNote && (
                  <p className="text-xs text-blue-700 pt-0.5">Correction note: {p.correctionNote}</p>
                )}
              </div>

              <div className="text-right shrink-0">
                <span className="block font-mono text-base font-bold text-slate-900 tabular-nums">
                  {formatINR(p.totalAmount)}
                </span>
                <span className="block text-[11px] text-blue-700 font-medium mt-1">
                  Tap for details
                </span>
              </div>
            </button>
          ))
        )}
      </div>

      {/* Entry Detail & Request Correction Modal */}
      {selectedEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Payment Entry Details"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSelectedEntry(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 max-h-[90vh] overflow-y-auto shadow-2xl cablenet-modal-enter"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
              <div className="min-w-0">
                <h3 className="text-base font-display font-bold text-slate-900 truncate">
                  {selectedEntry.customerName} ({selectedEntry.customerCode})
                </h3>
                <p className="font-mono text-xs text-slate-500">{selectedEntry.receiptNumber}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                aria-label="Close entry details"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/60"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {correctionSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800">
                  {correctionSuccess}
                </div>
              )}
              {correctionError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
                  {correctionError}
                </div>
              )}

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Approval Status</span>
                  <ApprovalStatusLabelView
                    status={selectedEntry.approvalStatus}
                    notSubmitted={
                      selectedEntry.approvalStatus === 'PENDING_APPROVAL' &&
                      !selectedEntry.handoverId
                    }
                  />
                </div>
                {selectedEntry.approvalStatus === 'PENDING_APPROVAL' && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Batch Status</span>
                    <span className={`font-semibold ${selectedEntry.handoverId ? 'text-amber-700' : 'text-blue-700'}`}>
                      {selectedEntry.handoverId
                        ? 'Submitted in Daily Collection'
                        : "Not Sent Yet — Submit Today's Collection together"}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">Collection Date</span>
                  <span className="font-medium text-slate-900">
                    {formatDateDisplay(selectedEntry.paymentDate)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Submitted Time</span>
                  <span className="font-mono text-slate-800">
                    {formatDateTimeIST(selectedEntry.createdAt)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Service</span>
                  <span className="font-semibold text-slate-900">
                    {selectedEntry.serviceSelection === 'BOTH'
                      ? 'Cable & Internet'
                      : selectedEntry.serviceSelection === 'CABLE'
                        ? 'Cable TV'
                        : 'Internet Broadband'}
                  </span>
                </div>
                {selectedEntry.cableAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-blue-700">Cable TV Amount</span>
                    <span className="font-mono font-semibold text-blue-800">
                      {formatINR(selectedEntry.cableAmount)}
                    </span>
                  </div>
                )}
                {selectedEntry.internetAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-emerald-700">Internet Amount</span>
                    <span className="font-mono font-semibold text-emerald-800">
                      {formatINR(selectedEntry.internetAmount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-slate-200 text-sm">
                  <span className="font-bold text-slate-900">
                    Total ({selectedEntry.method}
                    {selectedEntry.method === 'UPI' && selectedEntry.upiRecipient
                      ? ` · ${selectedEntry.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'}`
                      : ''}
                    )
                  </span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatINR(selectedEntry.totalAmount)}
                  </span>
                </div>
                {selectedEntry.upiReference && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">UPI Reference</span>
                    <span className="font-mono text-slate-900">{selectedEntry.upiReference}</span>
                  </div>
                )}
                {selectedEntry.notes && (
                  <div className="pt-1 text-slate-700">Remarks: {selectedEntry.notes}</div>
                )}
              </div>

              {selectedEntry.rejectionReason && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold block">Owner Rejection Reason</span>
                    <span>{selectedEntry.rejectionReason}</span>
                  </div>
                </div>
              )}

              {selectedEntry.correctionNote && (
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
                  <span className="font-semibold block">Correction Request Note</span>
                  <span>{selectedEntry.correctionNote}</span>
                </div>
              )}

              {selectedEntry.approvalStatus !== 'REVERSED' && !correctionOpen && (
                selectedEntry.approvalStatus === 'PENDING_APPROVAL' && !selectedEntry.handoverId ? (
                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={undoingEntry}
                      onClick={handleUndoUnsubmitted}
                      className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-rose-300 bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100 disabled:opacity-50"
                    >
                      {undoingEntry ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Undo2 className="w-3.5 h-3.5" />
                      )}
                      {undoingEntry ? 'Removing...' : 'Undo / Remove Entry (No Owner Permission Needed)'}
                    </button>
                    <p className="text-[11px] text-center text-slate-500">
                      To change customer or amount, undo here or edit directly in <strong>Today&apos;s Collection</strong>.
                    </p>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCorrectionOpen(true)}
                    className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Request Correction from Owner
                  </button>
                )
              )}

              {correctionOpen && (
                <form onSubmit={handleSubmitCorrection} className="space-y-3 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Describe the correction needed (Original record &amp; audit trail stay preserved)
                    </label>
                    <textarea
                      rows={3}
                      required
                      minLength={3}
                      value={correctionNote}
                      onChange={(e) => setCorrectionNote(e.target.value)}
                      placeholder="e.g. Entered ₹500 instead of ₹450, or wrong customer selected"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCorrectionOpen(false)}
                      className="flex-1 min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submittingCorrection}
                      className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[#091836] text-white text-xs font-semibold hover:bg-[#0f2552] disabled:opacity-50"
                    >
                      {submittingCorrection && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {submittingCorrection ? 'Sending...' : 'Submit Correction Request'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
