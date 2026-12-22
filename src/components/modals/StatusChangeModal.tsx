import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw, Tv, Wifi, X } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import type { CustomerRecord } from '../../lib/types.ts';

export interface StatusChangeTarget {
  customer: CustomerRecord;
  serviceType: 'CABLE' | 'INTERNET';
  targetActive: boolean;
}

interface StatusChangeModalProps {
  target: StatusChangeTarget;
  onClose: () => void;
  onCompleted: () => void;
}

export function StatusChangeModal({ target, onClose, onCompleted }: StatusChangeModalProps) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const serviceName = target.serviceType === 'CABLE' ? 'Cable TV' : 'Internet Broadband';
  const prevLabel = target.targetActive ? 'Deactive' : 'Active';
  const nextLabel = target.targetActive ? 'Active' : 'Deactive';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [submitting, onClose]);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/api/customers/${target.customer.id}/service-status`, {
        method: 'PATCH',
        body: JSON.stringify({
          serviceType: target.serviceType,
          isActive: target.targetActive,
          reason: reason.trim() || null,
        }),
      });
      onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update service status.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Confirm Service Status Change"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden cablenet-modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2">
            {target.serviceType === 'CABLE' ? (
              <Tv className="w-4 h-4 text-blue-600 shrink-0" />
            ) : (
              <Wifi className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <h2 className="text-base font-display font-semibold text-slate-900">
              {target.targetActive ? `Reactivate ${serviceName}` : `Deactivate ${serviceName}`}
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleConfirm} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {error}
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Customer</span>
              <span className="font-semibold text-slate-900">
                {target.customer.name} ({target.customer.customerCode})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Service</span>
              <span
                className={`font-semibold ${
                  target.serviceType === 'CABLE' ? 'text-blue-700' : 'text-emerald-700'
                }`}
              >
                {serviceName}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Status Change</span>
              <span className="font-semibold text-slate-900">
                {prevLabel} → {nextLabel}
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            {target.targetActive ? (
              <RefreshCw className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            )}
            <span>
              {target.targetActive
                ? `Confirm reactivating ${serviceName} for this customer? Previous billing and payment history will be preserved, and any other service status will not be changed.`
                : `Confirm deactivating ${serviceName} for this customer? Any other service, unpaid balance, and payment history will remain preserved.`}
            </span>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Reason / Note (Optional)
            </label>
            <input
              type="text"
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                target.targetActive
                  ? 'e.g. Customer requested reconnection'
                  : 'e.g. Customer requested temporary disconnection'
              }
              className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50 disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl disabled:opacity-60 transition-all active:scale-[0.99] ${
                target.targetActive
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-[#091836] hover:bg-[#0f2552]'
              }`}
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {submitting
                ? 'Saving...'
                : target.targetActive
                  ? 'Confirm Reactivation'
                  : 'Confirm Deactivation'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
