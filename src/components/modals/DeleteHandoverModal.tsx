import React, { useEffect, useState } from 'react';
import { Loader2, Trash2, Undo2, AlertTriangle } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { formatDateDisplay, formatINR } from '../../lib/format.ts';
import { useToast } from '../ui/ToastProvider.tsx';

export interface DeleteHandoverTarget {
  id: string;
  collectionDate: string;
  workerName: string;
  status: 'DRAFT' | 'PENDING' | 'ACCEPTED' | 'REJECTED';
  paymentCount: number;
  totalCollected: number;
}

interface DeleteHandoverModalProps {
  target: DeleteHandoverTarget | null;
  onClose: () => void;
  onDeleted: () => Promise<void> | void;
}

export function DeleteHandoverModal({
  target,
  onClose,
  onDeleted,
}: DeleteHandoverModalProps) {
  const { showToast } = useToast();
  const [deletePayments, setDeletePayments] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setDeletePayments(false);
      setError(null);
      setBusy(false);
    }
  }, [target]);

  if (!target) return null;

  const isDraft = target.status === 'DRAFT';

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        deletedPaymentsCount: number;
        unlinkedPaymentsCount: number;
      }>(`/api/payments/handovers/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        body: JSON.stringify({ deletePayments: isDraft ? false : deletePayments }),
      });

      const detail = isDraft
        ? `Draft for ${formatDateDisplay(target.collectionDate)} removed.`
        : deletePayments
          ? `Removed approval and ${res.deletedPaymentsCount} unapproved test ${
              res.deletedPaymentsCount === 1 ? 'payment' : 'payments'
            }.`
          : `Approval removed. ${res.unlinkedPaymentsCount} ${
              res.unlinkedPaymentsCount === 1 ? 'payment' : 'payments'
            } returned to Today's Collection.`;

      showToast({
        title: isDraft ? 'Draft deleted' : 'Sent approval deleted',
        description: detail,
        variant: 'info',
      });
      await onDeleted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete approval.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Delete Sent Approval"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4 shadow-2xl cablenet-modal-enter"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
            <Trash2 className="w-5 h-5 text-rose-600" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-display font-bold text-slate-900">
              {isDraft ? 'Delete Draft Handover?' : 'Delete Sent Approval?'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {target.workerName} · {formatDateDisplay(target.collectionDate)} ·{' '}
              <span className="font-mono font-semibold text-slate-700">
                {target.paymentCount} {target.paymentCount === 1 ? 'entry' : 'entries'} ({formatINR(target.totalCollected)})
              </span>
            </p>
          </div>
        </div>

        {!isDraft && (
          <div className="space-y-2.5">
            <label
              className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                !deletePayments
                  ? 'border-blue-400 bg-blue-50/70 ring-1 ring-blue-300/60'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="delete-mode"
                checked={!deletePayments}
                onChange={() => setDeletePayments(false)}
                className="mt-1 accent-blue-600"
              />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Undo2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  Keep payments in Today&apos;s Collection
                </p>
                <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                  Deletes only the sent approval batch and returns its entries to Today&apos;s Collection so you can fix and resend.
                </p>
              </div>
            </label>

            <label
              className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                deletePayments
                  ? 'border-rose-400 bg-rose-50/70 ring-1 ring-rose-300/60'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="delete-mode"
                checked={deletePayments}
                onChange={() => setDeletePayments(true)}
                className="mt-1 accent-rose-600"
              />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-rose-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  Delete approval AND test payments
                </p>
                <p className="text-[11px] sm:text-xs text-rose-800/85 mt-0.5">
                  Removes the sent approval batch and permanently deletes its unapproved/rejected test payment entries. Approved payments and customer bills are never touched.
                </p>
              </div>
            </label>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
            {error}
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[42px] px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            {isDraft
              ? 'Delete Draft'
              : deletePayments
                ? 'Delete Approval & Payments'
                : 'Delete Sent Approval'}
          </button>
        </div>
      </div>
    </div>
  );
}
