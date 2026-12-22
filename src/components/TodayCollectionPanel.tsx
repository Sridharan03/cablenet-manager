import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  MessageCircle,
  RefreshCw,
  Send,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  buildBatchIdempotencyKey,
  buildWhatsappClickToChatUrl,
  formatDateLong,
  formatINR,
} from '../lib/format.ts';
import type { AuthUser, TodayCollectionResponse } from '../lib/types.ts';
import {
  DailyCollectionApprovalCard,
  buildHandoverFromTodayCollection,
} from './DailyCollectionApprovalCard.tsx';
import { useToast } from './ui/ToastProvider.tsx';

interface TodayCollectionPanelProps {
  user: AuthUser;
  refreshKey?: number;
  compactDefault?: boolean;
  onHandoverSubmitted?: () => Promise<void> | void;
}

function getTodayIST(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function TodayCollectionPanel({
  user,
  refreshKey = 0,
  compactDefault = false,
  onHandoverSubmitted,
}: TodayCollectionPanelProps) {
  const { showToast } = useToast();
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIST());
  const [data, setData] = useState<TodayCollectionResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sendingHandover, setSendingHandover] = useState(false);
  const [expanded, setExpanded] = useState(!compactDefault);
  const [showMessageBox, setShowMessageBox] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<TodayCollectionResponse>(
        `/api/payments/today-collection?date=${encodeURIComponent(selectedDate)}`,
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load collection summary.');
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshKey]);

  const handleCopyMessage = async () => {
    if (!data?.approvalMessage) return;
    try {
      await navigator.clipboard.writeText(data.approvalMessage);
      setCopied(true);
      showToast({
        title: 'Approval message copied',
        description: 'Ready to paste into WhatsApp or send to Owner.',
        variant: 'success',
      });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setShowMessageBox(true);
      showToast({
        title: 'Copy manually from preview',
        description: 'Clipboard permission was blocked in this browser.',
        variant: 'info',
      });
    }
  };

  const handleSendConsolidatedToOwner = async () => {
    if (!data || data.unsubmittedCount === 0 || sendingHandover) return;
    setSendingHandover(true);
    try {
      const paymentIds =
        data.unsubmittedPaymentIds && data.unsubmittedPaymentIds.length > 0
          ? data.unsubmittedPaymentIds
          : [
              ...new Set([
                ...data.cableCustomers
                  .filter((c) => !c.handoverId && c.approvalStatus !== 'APPROVED')
                  .map((c) => c.paymentId),
                ...data.internetCustomers
                  .filter((c) => !c.handoverId && c.approvalStatus !== 'APPROVED')
                  .map((c) => c.paymentId),
              ]),
            ];
      const idempotencyKey = buildBatchIdempotencyKey(
        'consolidated',
        user.id,
        selectedDate,
        paymentIds,
        data.unsubmittedCashTotal,
      );
      await apiRequest('/api/payments/handovers', {
        method: 'POST',
        body: JSON.stringify({
          collectionDate: selectedDate,
          actualCashHanded: data.unsubmittedCashTotal,
          mode: 'SUBMITTED',
          idempotencyKey,
        }),
      });
      showToast({
        title: "Today's collection submitted",
        description: `${formatINR(data.unsubmittedTotal)} (${data.unsubmittedCount} entries) sent to Owner in one approval.`,
        variant: 'success',
      });
      await loadData();
      if (onHandoverSubmitted) {
        await onHandoverSubmitted();
      }
    } catch (err) {
      showToast({
        title: 'Could not submit summary',
        description: err instanceof Error ? err.message : 'Please try again.',
        variant: 'error',
      });
    } finally {
      setSendingHandover(false);
    }
  };

  const whatsappUrl = data?.approvalMessage
    ? buildWhatsappClickToChatUrl(null, data.approvalMessage).url
    : null;

  const statusTone: 'pending' | 'approved' | 'rejected' | 'draft' = data?.latestHandover
    ? data.latestHandover.status === 'ACCEPTED'
      ? 'approved'
      : data.latestHandover.status === 'REJECTED'
        ? 'rejected'
        : 'pending'
    : 'pending';

  const statusLabel = data?.latestHandover
    ? data.latestHandover.status === 'ACCEPTED'
      ? 'Approved'
      : data.latestHandover.status === 'REJECTED'
        ? 'Rejected'
        : 'Pending'
    : (data?.unsubmittedCount ?? 0) > 0
      ? 'Pending Submit'
      : 'Today';

  const headerControls = (
    <div className="flex flex-wrap items-center gap-2">
      <label className="inline-flex items-center gap-1.5 bg-white border border-blue-200 rounded-full px-3 py-1.5 text-xs text-[#0b234d] shadow-xs">
        <Calendar className="w-3.5 h-3.5 text-[#0d6efd]" />
        <input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="bg-transparent text-[#0b234d] text-xs font-semibold focus:outline-none"
          aria-label="Collection date"
        />
      </label>
      <button
        type="button"
        onClick={loadData}
        disabled={loading}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-blue-50 border border-blue-200 text-xs font-semibold text-[#0b234d] shadow-xs transition-colors disabled:opacity-60"
        aria-label="Refresh today's collection"
      >
        <RefreshCw className={`w-3.5 h-3.5 text-[#0d6efd] ${loading ? 'animate-spin' : ''}`} />
        <span className="hidden sm:inline">Refresh</span>
      </button>
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white hover:bg-blue-50 border border-blue-200 text-xs font-semibold text-[#0b234d] shadow-xs transition-colors"
      >
        {expanded ? (
          <>
            <ChevronUp className="w-3.5 h-3.5 text-[#0d6efd]" />
            <span>Hide</span>
          </>
        ) : (
          <>
            <ChevronDown className="w-3.5 h-3.5 text-[#0d6efd]" />
            <span>View List</span>
          </>
        )}
      </button>
    </div>
  );

  // Compact collapsed bar matching the sky-blue card aesthetic
  if (!expanded) {
    return (
      <section className="rounded-[24px] bg-gradient-to-r from-[#eef6ff] via-[#f6faff] to-[#eef6ff] border border-blue-200/80 shadow-[0_8px_24px_rgba(37,99,235,0.08)] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-base sm:text-lg font-display font-extrabold text-[#0b234d]">
            Daily Collection Approval
          </p>
          <p className="text-xs sm:text-sm text-[#2c4a7c] mt-0.5 tabular-nums">
            {formatDateLong(selectedDate)} · Total{' '}
            <strong className="font-mono text-[#0a2149]">
              {loading && !data ? '—' : formatINR(data?.consolidatedTotal ?? 0)}
            </strong>{' '}
            · Cable {formatINR(data?.cableTotal ?? 0)} · Internet{' '}
            {formatINR(data?.internetTotal ?? 0)} · {data?.paymentCount ?? 0} payments
          </p>
        </div>
        {headerControls}
      </section>
    );
  }

  return (
    <div className="space-y-3">
      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {data ? (
        <DailyCollectionApprovalCard
          handover={buildHandoverFromTodayCollection(
            data,
            data.latestHandover?.workerName || user.name,
            data.latestHandover?.status ?? 'PENDING',
          )}
          isOwner={false}
          showEmptyTables
          hideReviewedFooter
          statusToneOverride={statusTone}
          statusLabelOverride={statusLabel}
          subtitleOverride={`${formatDateLong(selectedDate)} • ${
            data.latestHandover
              ? `Submitted by ${data.latestHandover.workerName}`
              : user.role === 'WORKER'
                ? `Collected by ${user.name}`
                : 'Consolidated Today’s Collection'
          }`}
          headerControls={headerControls}
          footerSlot={
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {user.role === 'WORKER' && (
                  <button
                    type="button"
                    onClick={handleSendConsolidatedToOwner}
                    disabled={sendingHandover || data.unsubmittedCount === 0}
                    className="min-h-[50px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-[#0d9448] hover:bg-[#0b7e3d] text-white text-sm font-bold shadow-[0_6px_18px_rgba(13,148,72,0.25)] disabled:opacity-50 transition-colors"
                  >
                    <Send className="w-4 h-4" />
                    {sendingHandover
                      ? 'Submitting...'
                      : data.unsubmittedCount === 0
                        ? data.submittedPendingCount > 0
                          ? 'Already Submitted'
                          : 'No Unsubmitted Entries'
                        : "Submit Today's Total Collection to Owner"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowMessageBox((prev) => !prev)}
                  className="min-h-[44px] px-4 py-2 rounded-full bg-white border border-blue-200 text-xs font-bold text-[#0b234d] hover:bg-blue-50 shadow-xs"
                >
                  {showMessageBox ? 'Hide Message' : 'Preview Message'}
                </button>
                <button
                  type="button"
                  onClick={handleCopyMessage}
                  disabled={!data.approvalMessage}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white border border-blue-200 text-xs font-bold text-[#0b234d] hover:bg-blue-50 disabled:opacity-50 shadow-xs"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                {whatsappUrl && (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1e3c72] text-white text-xs font-bold hover:bg-[#152d57] transition-colors shadow-xs"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    WhatsApp
                  </a>
                )}
              </div>

              {showMessageBox && data.approvalMessage && (
                <pre className="whitespace-pre-wrap break-words rounded-2xl bg-slate-50 border border-blue-100 p-4 text-xs text-slate-800 font-mono max-h-64 overflow-y-auto">
                  {data.approvalMessage}
                </pre>
              )}
            </div>
          }
        />
      ) : (
        <div className="rounded-[28px] bg-white border border-blue-200/80 p-8 text-center text-sm text-slate-500 shadow-xs">
          {loading ? 'Loading Daily Collection Approval...' : 'No data available for this date.'}
        </div>
      )}
    </div>
  );
}
