import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Plus, RefreshCw, Send } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { formatDateDisplay, formatINR, getTodayISTClient } from '../../lib/format.ts';
import type { AuthUser, DailyHandoverRecord, PaymentRecord } from '../../lib/types.ts';
import { ApprovalStatusLabelView } from '../StatusText.tsx';

interface DailySubmissionViewProps {
  user: AuthUser;
  payments: PaymentRecord[];
  handovers: DailyHandoverRecord[];
  onAddPayment: () => void;
  onRefresh: () => void;
}

export function DailySubmissionView({
  user,
  payments,
  handovers,
  onAddPayment,
  onRefresh,
}: DailySubmissionViewProps) {
  const [collectionDate, setCollectionDate] = useState(getTodayISTClient());
  const [cashCollected, setCashCollected] = useState('');
  const [upiCollected, setUpiCollected] = useState('');
  const [paymentCount, setPaymentCount] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Filter payments entered by this worker for the selected collectionDate
  const myDayPayments = useMemo(() => {
    return payments.filter(
      (p) =>
        p.paymentDate === collectionDate &&
        p.enteredByName.toLowerCase() === user.name.toLowerCase() &&
        p.approvalStatus !== 'REJECTED' &&
        p.approvalStatus !== 'REVERSED',
    );
  }, [payments, collectionDate, user.name]);

  const dayStats = useMemo(() => {
    let cash = 0;
    let upi = 0;
    let cable = 0;
    let internet = 0;
    let approved = 0;
    let pending = 0;

    for (const p of myDayPayments) {
      if (p.method === 'CASH') cash += p.totalAmount;
      else upi += p.totalAmount;
      cable += p.cableAmount;
      internet += p.internetAmount;
      if (p.approvalStatus === 'APPROVED') approved++;
      else pending++;
    }

    return {
      cash: Math.round(cash * 100) / 100,
      upi: Math.round(upi * 100) / 100,
      total: Math.round((cash + upi) * 100) / 100,
      cable: Math.round(cable * 100) / 100,
      internet: Math.round(internet * 100) / 100,
      count: myDayPayments.length,
      approved,
      pending,
    };
  }, [myDayPayments]);

  const fillFromEntries = () => {
    setCashCollected(String(dayStats.cash));
    setUpiCollected(String(dayStats.upi));
    setPaymentCount(String(dayStats.count));
  };

  useEffect(() => {
    fillFromEntries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionDate, dayStats.cash, dayStats.upi, dayStats.count]);

  const myHandovers = useMemo(
    () => handovers.filter((h) => h.workerId === user.id || user.role === 'OWNER'),
    [handovers, user.id, user.role],
  );

  const selectedDateHandover = myHandovers.find((h) => h.collectionDate === collectionDate) ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      await apiRequest('/api/payments/handovers', {
        method: 'POST',
        body: JSON.stringify({
          collectionDate,
          cashCollected: Number(cashCollected || 0),
          upiCollected: Number(upiCollected || 0),
          paymentCount: Number(paymentCount || 0),
          notes: notes.trim() || undefined,
        }),
      });
      setNotes('');
      setSuccess(
        `Daily collection for ${formatDateDisplay(collectionDate)} submitted to Owner for approval.`,
      );
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit daily collection.');
    } finally {
      setSaving(false);
    }
  };

  const formTotal =
    Math.round((Number(cashCollected || 0) + Number(upiCollected || 0)) * 100) / 100;

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Daily Collection Submission to Owner
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Review today&apos;s Cable TV and Internet collections entered by you and submit Cash &amp; UPI totals to the Owner for approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-slate-500" />
            <input
              type="date"
              value={collectionDate}
              onChange={(e) => setCollectionDate(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <button
            type="button"
            onClick={onAddPayment}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Payment
          </button>
        </div>
      </div>

      {/* Summary Cards for Selected Date */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">
            My Collection ({formatDateDisplay(collectionDate)})
          </p>
          <p className="text-2xl font-display font-bold text-slate-900 mt-1.5 font-mono tabular-nums">
            {formatINR(dayStats.total)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {dayStats.count} entries ({dayStats.approved} approved, {dayStats.pending} pending)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Cash vs UPI Split</p>
          <div className="mt-2 space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-600">Cash Collected</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {formatINR(dayStats.cash)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-600">UPI Collected</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {formatINR(dayStats.upi)}
              </span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Cable TV vs Internet</p>
          <div className="mt-2 space-y-1 text-xs">
            <div className="flex items-center justify-between text-blue-800">
              <span>Cable TV</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatINR(dayStats.cable)}
              </span>
            </div>
            <div className="flex items-center justify-between text-emerald-800">
              <span>Internet Broadband</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatINR(dayStats.internet)}
              </span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
          <p className="text-xs font-medium text-slate-500">Owner Approval Status</p>
          {selectedDateHandover ? (
            <div className="mt-2 space-y-1">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                {selectedDateHandover.status === 'ACCEPTED' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <Clock className="w-4 h-4 text-amber-600" />
                )}
                <ApprovalStatusLabelView status={selectedDateHandover.status} />
              </div>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                Submitted: {formatINR(selectedDateHandover.totalCollected)}
              </p>
            </div>
          ) : (
            <p className="text-xs text-amber-700 font-medium mt-2">
              Not yet submitted to Owner for {formatDateDisplay(collectionDate)}.
            </p>
          )}
        </div>
      </div>

      {/* Main Submission Form + Selected Date Entries */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">Submit Daily Handover</h3>
            <button
              type="button"
              onClick={fillFromEntries}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
            >
              <RefreshCw className="w-3 h-3" />
              Auto-fill
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {error}
            </div>
          )}
          {success && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {success}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Collection Date *
            </label>
            <input
              type="date"
              required
              value={collectionDate}
              onChange={(e) => setCollectionDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Cash Collected (₹) *
              </label>
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={cashCollected}
                onChange={(e) => setCashCollected(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                UPI Collected (₹) *
              </label>
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={upiCollected}
                onChange={(e) => setUpiCollected(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Number of Payments *
            </label>
            <input
              type="number"
              required
              min="0"
              value={paymentCount}
              onChange={(e) => setPaymentCount(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-600">Total Handover Amount</span>
            <span className="text-sm font-mono font-bold text-slate-900 tabular-nums">
              {formatINR(formTotal)}
            </span>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Notes for Owner (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any cash/UPI remarks for today's handover..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            {saving ? 'Submitting to Owner...' : 'Submit Daily Collection to Owner'}
          </button>
        </form>

        {/* Right Side: Selected Day Entries + Submission History */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Collections Entered on {formatDateDisplay(collectionDate)} ({myDayPayments.length})
              </h3>
              <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
                {formatINR(dayStats.total)}
              </span>
            </div>
            <div className="overflow-x-auto max-h-[300px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-2.5 px-3.5 font-semibold">Receipt</th>
                    <th className="py-2.5 px-3.5 font-semibold">Customer</th>
                    <th className="py-2.5 px-3.5 font-semibold">Service</th>
                    <th className="py-2.5 px-3.5 font-semibold">Mode</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right text-blue-800">Cable</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right text-emerald-800">Internet</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Total</th>
                    <th className="py-2.5 px-3.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myDayPayments.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3.5 font-mono">{p.receiptNumber}</td>
                      <td className="py-2 px-3.5 font-medium text-slate-900">
                        {p.customerName}{' '}
                        <span className="text-slate-500 font-mono">({p.customerCode})</span>
                      </td>
                      <td className="py-2 px-3.5">{p.serviceSelection}</td>
                      <td className="py-2 px-3.5">{p.method}</td>
                      <td className="py-2 px-3.5 text-right font-mono tabular-nums text-blue-800">
                        {p.cableAmount > 0 ? formatINR(p.cableAmount) : '—'}
                      </td>
                      <td className="py-2 px-3.5 text-right font-mono tabular-nums text-emerald-800">
                        {p.internetAmount > 0 ? formatINR(p.internetAmount) : '—'}
                      </td>
                      <td className="py-2 px-3.5 text-right font-mono font-semibold tabular-nums">
                        {formatINR(p.totalAmount)}
                      </td>
                      <td className="py-2 px-3.5">
                        <ApprovalStatusLabelView status={p.approvalStatus} />
                      </td>
                    </tr>
                  ))}
                  {myDayPayments.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No payment entries recorded by you on {formatDateDisplay(collectionDate)}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Daily Handover Submissions History
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-2.5 px-3.5 font-semibold">Date</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Cash</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">UPI</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Total</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Count</th>
                    <th className="py-2.5 px-3.5 font-semibold">Owner Status</th>
                    <th className="py-2.5 px-3.5 font-semibold">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myHandovers.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        {formatDateDisplay(h.collectionDate)}
                      </td>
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
                      <td className="py-2.5 px-3.5 text-xs text-slate-500 max-w-xs truncate">
                        {h.reviewNotes || h.notes || '—'}
                      </td>
                    </tr>
                  ))}
                  {myHandovers.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No daily collection submissions recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
