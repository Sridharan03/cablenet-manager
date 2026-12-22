import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Edit3, HandCoins, Loader2, Save, Send, Trash2, Tv, Wifi, WifiOff } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { formatDateDisplay, formatDateTimeIST, formatINR, getTodayISTClient } from '../../lib/format.ts';
import { generateIdempotencyKey } from '../../lib/offline-queue.ts';
import type {
  AuthUser,
  DailyHandoverRecord,
  OfflineQueuedPayment,
  PaymentRecord,
} from '../../lib/types.ts';
import { DailyCollectionApprovalCard } from '../DailyCollectionApprovalCard.tsx';
import { DeleteHandoverModal } from '../modals/DeleteHandoverModal.tsx';
import { ApprovalStatusLabelView } from '../StatusText.tsx';
import { TodayCollectionPanel } from '../TodayCollectionPanel.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { useToast } from '../ui/ToastProvider.tsx';

interface WorkerHandoverViewProps {
  user: AuthUser;
  payments: PaymentRecord[];
  handovers: DailyHandoverRecord[];
  offlineQueue: OfflineQueuedPayment[];
  isOnline: boolean;
  onRefresh: () => Promise<void> | void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function WorkerHandoverView({
  user,
  payments,
  handovers,
  offlineQueue,
  isOnline,
  onRefresh,
  onDirtyChange,
}: WorkerHandoverViewProps) {
  const { showToast } = useToast();
  const [collectionDate, setCollectionDate] = useState(getTodayISTClient());
  const [actualCashHanded, setActualCashHanded] = useState('');
  const [notes, setNotes] = useState('');
  const [baselineCash, setBaselineCash] = useState('');
  const [baselineNotes, setBaselineNotes] = useState('');
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey('hnd'));
  const [submittingMode, setSubmittingMode] = useState<'DRAFT' | 'SUBMITTED' | null>(null);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [deletingHandover, setDeletingHandover] = useState<DailyHandoverRecord | null>(null);

  const dayPayments = useMemo(
    () =>
      payments.filter(
        (p) =>
          p.paymentDate === collectionDate &&
          p.approvalStatus !== 'REJECTED' &&
          p.approvalStatus !== 'REVERSED',
      ),
    [payments, collectionDate],
  );

  const unsubmittedPayments = useMemo(
    () =>
      dayPayments.filter(
        (p) =>
          !p.handoverId &&
          (p.approvalStatus === 'PENDING_APPROVAL' || p.approvalStatus === 'CORRECTION_REQUESTED'),
      ),
    [dayPayments],
  );

  const expectedCash = useMemo(
    () =>
      Math.round(
        unsubmittedPayments
          .filter((p) => p.method === 'CASH')
          .reduce((acc, p) => acc + p.totalAmount, 0) * 100,
      ) / 100,
    [unsubmittedPayments],
  );

  const expectedUpi = useMemo(
    () =>
      Math.round(
        unsubmittedPayments
          .filter((p) => p.method === 'UPI')
          .reduce((acc, p) => acc + p.totalAmount, 0) * 100,
      ) / 100,
    [unsubmittedPayments],
  );

  const totalCollected = Math.round((expectedCash + expectedUpi) * 100) / 100;

  const existingDraftForDate = useMemo(
    () =>
      handovers.find((h) => h.collectionDate === collectionDate && h.status === 'DRAFT') ?? null,
    [handovers, collectionDate],
  );

  const offlineForDate = useMemo(
    () => offlineQueue.filter((q) => q.paymentDate === collectionDate),
    [offlineQueue, collectionDate],
  );

  useEffect(() => {
    if (existingDraftForDate) {
      const nextCash =
        existingDraftForDate.actualCashHanded !== null
          ? String(existingDraftForDate.actualCashHanded)
          : String(expectedCash);
      const nextNotes = existingDraftForDate.notes || '';
      setEditingDraftId(existingDraftForDate.id);
      setActualCashHanded(nextCash);
      setNotes(nextNotes);
      setBaselineCash(nextCash);
      setBaselineNotes(nextNotes);
    } else {
      const nextCash = String(expectedCash);
      setEditingDraftId(null);
      setActualCashHanded(nextCash);
      setNotes('');
      setBaselineCash(nextCash);
      setBaselineNotes('');
    }
    setIdempotencyKey(generateIdempotencyKey('hnd'));
    setError(null);
    setSuccess(null);
  }, [collectionDate, existingDraftForDate?.id, expectedCash]);

  useEffect(() => {
    const isDirty = actualCashHanded !== baselineCash || notes !== baselineNotes;
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [actualCashHanded, baselineCash, notes, baselineNotes, onDirtyChange]);

  const parsedActualCash = actualCashHanded === '' ? 0 : Math.max(0, Number(actualCashHanded) || 0);
  const cashDifference = Math.round((parsedActualCash - expectedCash) * 100) / 100;

  const submitHandover = async (mode: 'DRAFT' | 'SUBMITTED') => {
    if (!isOnline) {
      setError('Internet connection is required to save or submit Daily Handover to the Owner.');
      setConfirmSubmitOpen(false);
      return;
    }
    setSubmittingMode(mode);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest('/api/payments/handovers', {
        method: 'POST',
        body: JSON.stringify({
          collectionDate,
          cashCollected: mode === 'DRAFT' ? expectedCash : undefined,
          upiCollected: mode === 'DRAFT' ? expectedUpi : undefined,
          actualCashHanded: parsedActualCash,
          paymentCount: mode === 'DRAFT' ? unsubmittedPayments.length : undefined,
          mode,
          draftId: editingDraftId || undefined,
          idempotencyKey,
          notes: notes.trim() || undefined,
        }),
      });
      await onRefresh();
      setIdempotencyKey(generateIdempotencyKey('hnd'));
      setConfirmSubmitOpen(false);
      setBaselineCash(actualCashHanded);
      setBaselineNotes(notes);
      if (mode === 'SUBMITTED') {
        setEditingDraftId(null);
        setSuccess('Daily handover submitted permanently to the Owner for acceptance.');
        showToast({
          title: 'Daily handover submitted',
          description: `Submitted for ${formatDateDisplay(collectionDate)}.`,
          variant: 'success',
        });
      } else {
        setSuccess('Handover saved as Draft. You can edit and submit it anytime.');
        showToast({
          title: 'Handover draft saved',
          description: `Draft updated for ${formatDateDisplay(collectionDate)}.`,
          variant: 'info',
        });
      }
    } catch (err) {
      setConfirmSubmitOpen(false);
      setError(err instanceof Error ? err.message : 'Unable to save daily handover.');
    } finally {
      setSubmittingMode(null);
    }
  };

  return (
    <>
      <div className="max-w-5xl mx-auto space-y-5">
        <TodayCollectionPanel
          user={user}
          refreshKey={payments.length}
          onHandoverSubmitted={onRefresh}
        />

        {/* Date Selector + 4 Summary Cards */}
        <div className="bg-white border border-slate-200/90 rounded-xl p-4 sm:p-5 space-y-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-display font-bold text-slate-900">Daily Handover Summary</h2>
              <p className="text-xs text-slate-500">
                Compare your system Cash &amp; UPI entries with actual cash before submitting to Owner.
              </p>
            </div>
            <input
              type="date"
              value={collectionDate}
              onChange={(e) => setCollectionDate(e.target.value)}
              className="min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
            />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-xs text-slate-500">Unsubmitted Cash</span>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {formatINR(expectedCash)}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-xs text-slate-500">Unsubmitted UPI</span>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {formatINR(expectedUpi)}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-xs text-slate-500">Unsubmitted Entries</span>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {unsubmittedPayments.length}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#091836] text-white">
              <span className="text-xs text-slate-300">Ready to Submit</span>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums">
                {formatINR(totalCollected)}
              </p>
            </div>
          </div>

          {offlineForDate.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2 text-xs text-amber-900">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                You still have <strong>{offlineForDate.length}</strong> offline queued entries for{' '}
                {formatDateDisplay(collectionDate)}. Sync them before final handover so totals match.
              </span>
            </div>
          )}
        </div>

        {/* Handover Submission Form */}
        <div className="bg-white border border-slate-200/90 rounded-xl p-4 sm:p-5 space-y-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HandCoins className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-bold text-slate-900">
                {editingDraftId ? 'Update Draft / Submit Handover' : 'Cash Verification & Handover'}
              </h3>
            </div>
            {existingDraftForDate && (
              <span className="text-xs font-semibold text-blue-700">Draft loaded</span>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              {error}
            </div>
          )}
          {success && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{success}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Actual Cash Handed Over (₹)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={actualCashHanded}
                onChange={(e) => setActualCashHanded(e.target.value)}
                className="w-full min-h-[48px] px-3.5 py-2.5 text-base font-mono font-semibold border border-slate-300 rounded-xl bg-white"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-center">
              <span className="text-xs text-slate-500">Cash Difference (Actual − System Cash)</span>
              <p
                className={`mt-1 font-mono text-base font-bold tabular-nums ${
                  cashDifference === 0
                    ? 'text-emerald-700'
                    : cashDifference < 0
                      ? 'text-rose-700'
                      : 'text-amber-700'
                }`}
              >
                {cashDifference === 0
                  ? '₹0 · Exact Match'
                  : cashDifference < 0
                    ? `${formatINR(cashDifference)} · Short`
                    : `+${formatINR(cashDifference)} · Excess`}
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Handover Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Cash handed to office in evening; ₹200 short note or coin details"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl bg-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              disabled={submittingMode !== null}
              onClick={() => submitHandover('DRAFT')}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 active:scale-[0.99] transition-all duration-150 disabled:opacity-50"
            >
              {submittingMode === 'DRAFT' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {submittingMode === 'DRAFT' ? 'Saving Draft...' : 'Save as Draft'}
            </button>
            <button
              type="button"
              disabled={submittingMode !== null || unsubmittedPayments.length === 0}
              onClick={() => {
                if (!isOnline) {
                  setError('Internet connection is required to submit Daily Handover to the Owner.');
                  return;
                }
                setConfirmSubmitOpen(true);
              }}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#091836] text-white text-sm font-semibold hover:bg-[#0f2552] active:scale-[0.99] transition-all duration-150 disabled:opacity-50"
            >
              {submittingMode === 'SUBMITTED' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              {submittingMode === 'SUBMITTED'
                ? 'Submitting...'
                : unsubmittedPayments.length === 0
                  ? 'No Unsubmitted Entries'
                  : "Submit Today's Total Collection to Owner"}
            </button>
          </div>
        </div>

        {/* Handover History */}
        <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/40">
            <h3 className="text-sm font-bold text-slate-900">Handover History</h3>
          </div>

          <div className="divide-y divide-slate-100">
            {handovers.map((h) => {
              const isExpanded = expandedHistoryId === h.id;
              const cableRows = (h.payments ?? []).filter((p) => p.cableAmount > 0);
              const internetRows = (h.payments ?? []).filter((p) => p.internetAmount > 0);
              const hasList = cableRows.length > 0 || internetRows.length > 0;
              return (
                <div key={h.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        {formatDateDisplay(h.collectionDate)}{' '}
                        <span className="font-mono text-xs font-normal text-slate-500">
                          · {h.paymentCount} entries
                        </span>
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <ApprovalStatusLabelView status={h.status} context="HANDOVER" />
                        {h.reviewedAt && (
                          <span className="text-[11px] text-slate-500">
                            {h.status === 'ACCEPTED' ? 'Approved' : 'Reviewed'}: {formatDateTimeIST(h.reviewedAt)}
                            {h.reviewedByName ? ` · ${h.reviewedByName}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="block font-mono text-base font-bold text-slate-900 tabular-nums">
                        {formatINR(h.totalCollected)}
                      </span>
                      <div className="mt-1 flex items-center justify-end gap-2">
                        {hasList && (
                          <button
                            type="button"
                            onClick={() => setExpandedHistoryId(isExpanded ? null : h.id)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-900"
                          >
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            {isExpanded ? 'Hide List' : 'View List'}
                          </button>
                        )}
                        {h.status === 'DRAFT' && (
                          <button
                            type="button"
                            onClick={() => {
                              const cashStr =
                                h.actualCashHanded !== null
                                  ? String(h.actualCashHanded)
                                  : String(h.cashCollected);
                              const nStr = h.notes || '';
                              setCollectionDate(h.collectionDate);
                              setEditingDraftId(h.id);
                              setActualCashHanded(cashStr);
                              setNotes(nStr);
                              setBaselineCash(cashStr);
                              setBaselineNotes(nStr);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                          >
                            <Edit3 className="w-3 h-3" />
                            Edit Draft
                          </button>
                        )}
                        {h.status !== 'ACCEPTED' && (
                          <button
                            type="button"
                            onClick={() => setDeletingHandover(h)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 hover:text-rose-800 hover:underline"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1 text-xs bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                    <div>
                      <span className="text-blue-700 block">Cable</span>
                      <span className="font-mono font-semibold text-blue-900 tabular-nums">
                        {formatINR(h.cableTotal ?? 0)}
                      </span>
                    </div>
                    <div>
                      <span className="text-emerald-700 block">Internet</span>
                      <span className="font-mono font-semibold text-emerald-900 tabular-nums">
                        {formatINR(h.internetTotal ?? 0)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">System Cash</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(h.cashCollected)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Actual Cash</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {h.actualCashHanded !== null ? formatINR(h.actualCashHanded) : formatINR(h.cashCollected)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">UPI</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(h.upiCollected)}
                      </span>
                    </div>
                  </div>

                  {h.cashDifference !== null && h.cashDifference !== 0 && (
                    <p
                      className={`text-xs font-mono font-semibold ${
                        h.cashDifference < 0 ? 'text-rose-700' : 'text-amber-700'
                      }`}
                    >
                      Cash Difference: {h.cashDifference > 0 ? '+' : ''}
                      {formatINR(h.cashDifference)}
                    </p>
                  )}

                  {isExpanded && hasList && (
                    <div className="pt-2">
                      <DailyCollectionApprovalCard
                        handover={h}
                        isOwner={false}
                        onDelete={
                          h.status !== 'ACCEPTED' ? (target) => setDeletingHandover(target) : undefined
                        }
                      />
                    </div>
                  )}

                  {h.notes && (
                    <pre className="whitespace-pre-wrap break-words text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg p-2.5 font-sans max-h-40 overflow-y-auto">
                      {h.notes}
                    </pre>
                  )}
                  {h.reviewNotes && (
                    <p className="text-xs text-slate-700 font-medium">
                      Owner Review: {h.reviewNotes}
                    </p>
                  )}
                </div>
              );
            })}

            {handovers.length === 0 && (
              <div className="py-10 px-4 text-center text-sm text-slate-500">
                <HandCoins className="w-8 h-8 text-slate-300 mx-auto mb-1.5" />
                No daily handovers saved or submitted yet.
              </div>
            )}
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirmSubmitOpen}
        title="Submit Daily Handover to Owner?"
        description={`Confirm submitting your daily collection handover for ${formatDateDisplay(collectionDate)}.`}
        confirmLabel="Submit to Owner"
        variant="primary"
        busy={submittingMode === 'SUBMITTED'}
        onCancel={() => setConfirmSubmitOpen(false)}
        onConfirm={() => submitHandover('SUBMITTED')}
      >
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-xs">
          <div className="flex justify-between">
            <span className="text-slate-500">System Cash</span>
            <span className="font-mono font-semibold text-slate-900">{formatINR(expectedCash)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Actual Cash Handed</span>
            <span className="font-mono font-semibold text-slate-900">{formatINR(parsedActualCash)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Cash Difference</span>
            <span
              className={`font-mono font-semibold ${
                cashDifference === 0
                  ? 'text-emerald-700'
                  : cashDifference < 0
                    ? 'text-rose-700'
                    : 'text-amber-700'
              }`}
            >
              {cashDifference > 0 ? `+${formatINR(cashDifference)}` : formatINR(cashDifference)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">UPI Collected</span>
            <span className="font-mono font-semibold text-slate-900">{formatINR(expectedUpi)}</span>
          </div>
          <div className="flex justify-between border-t border-slate-200 pt-1.5 font-bold text-slate-900">
            <span>Total ({unsubmittedPayments.length} entries)</span>
            <span className="font-mono">{formatINR(totalCollected)}</span>
          </div>
        </div>
      </ConfirmDialog>

      <DeleteHandoverModal
        target={deletingHandover}
        onClose={() => setDeletingHandover(null)}
        onDeleted={onRefresh}
      />
    </>
  );
}
