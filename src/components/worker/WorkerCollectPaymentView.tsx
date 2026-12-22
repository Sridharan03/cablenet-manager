import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Tv,
  Undo2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  buildBatchIdempotencyKey,
  buildWhatsappClickToChatUrl,
  formatDateDisplay,
  formatDateLong,
  formatDateShort,
  formatINR,
  formatTimeIST,
  getTodayISTClient,
} from '../../lib/format.ts';
import {
  enqueueOfflinePayment,
  generateIdempotencyKey,
  removeOfflinePayment,
} from '../../lib/offline-queue.ts';
import type {
  AuthUser,
  CustomerRecord,
  OfflineQueuedPayment,
  PaymentRecord,
  UpiRecipient,
} from '../../lib/types.ts';
import {
  DailyCollectionApprovalCard,
  buildHandoverFromPayments,
} from '../DailyCollectionApprovalCard.tsx';
import { ServiceStatusLabelView } from '../StatusText.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { useToast } from '../ui/ToastProvider.tsx';
import type { WorkerTab } from './WorkerHomeView.tsx';

interface WorkerCollectPaymentViewProps {
  user: AuthUser;
  customers: CustomerRecord[];
  payments?: PaymentRecord[];
  initialCustomerId?: string;
  isOnline: boolean;
  onQueuedOffline: (queue: OfflineQueuedPayment[]) => void;
  onSavedOnline: () => Promise<void> | void;
  onNavigate: (tab: WorkerTab) => void;
  onClearInitialCustomer: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

interface SubmissionReceipt {
  mode: 'ONLINE' | 'OFFLINE';
  paymentId?: string;
  idempotencyKey?: string;
  receiptNumber: string;
  customerName: string;
  customerCode: string;
  customerMobile: string | null;
  serviceSelection: 'CABLE' | 'INTERNET' | 'BOTH';
  method: 'CASH' | 'UPI';
  cableAmount: number;
  internetAmount: number;
  totalAmount: number;
  paymentDate: string;
  upiReference: string;
  upiRecipient: UpiRecipient | null;
}

function defaultSelectionForCustomer(c: CustomerRecord): 'CABLE' | 'INTERNET' | 'BOTH' {
  if (c.cable && c.internet) {
    if (c.cable.outstanding > 0 && c.internet.outstanding > 0) return 'BOTH';
    if (c.cable.outstanding > 0) return 'CABLE';
    if (c.internet.outstanding > 0) return 'INTERNET';
    if (c.cable.isActive && c.internet.isActive) return 'BOTH';
    if (c.cable.isActive) return 'CABLE';
    if (c.internet.isActive) return 'INTERNET';
    return 'BOTH';
  }
  return c.cable ? 'CABLE' : 'INTERNET';
}

export function WorkerCollectPaymentView({
  user,
  customers,
  payments = [],
  initialCustomerId,
  isOnline,
  onQueuedOffline,
  onSavedOnline,
  onNavigate,
  onClearInitialCustomer,
  onDirtyChange,
}: WorkerCollectPaymentViewProps) {
  const { showToast } = useToast();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(initialCustomerId || '');
  const [serviceSelection, setServiceSelection] = useState<'CABLE' | 'INTERNET' | 'BOTH'>('CABLE');
  const [cableAmount, setCableAmount] = useState('');
  const [internetAmount, setInternetAmount] = useState('');
  const [method, setMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [upiRecipient, setUpiRecipient] = useState<UpiRecipient | null>(null);
  const [upiReference, setUpiReference] = useState('');
  const [notes, setNotes] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayISTClient());
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey('pay'));

  const [submitting, setSubmitting] = useState(false);
  const [submittingBatch, setSubmittingBatch] = useState(false);
  const [confirmBatchOpen, setConfirmBatchOpen] = useState(false);
  const [batchSubmittedMsg, setBatchSubmittedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastAdded, setLastAdded] = useState<SubmissionReceipt | null>(null);
  const [undoingLast, setUndoingLast] = useState(false);

  const unsubmittedBatch = useMemo(() => {
    const rows = payments.filter(
      (p) =>
        p.paymentDate === paymentDate &&
        !p.handoverId &&
        (p.approvalStatus === 'PENDING_APPROVAL' || p.approvalStatus === 'CORRECTION_REQUESTED'),
    );
    const cableRows = rows.filter((p) => p.cableAmount > 0);
    const internetRows = rows.filter((p) => p.internetAmount > 0);
    const cableTotal = Math.round(cableRows.reduce((s, p) => s + p.cableAmount, 0) * 100) / 100;
    const internetTotal = Math.round(internetRows.reduce((s, p) => s + p.internetAmount, 0) * 100) / 100;
    const cashTotal = Math.round(rows.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.totalAmount, 0) * 100) / 100;
    const upiTotal = Math.round(rows.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.totalAmount, 0) * 100) / 100;
    const customerIds = new Set(rows.map((p) => p.customerId));
    return {
      rows,
      cableRows,
      internetRows,
      customerIds,
      count: rows.length,
      cableTotal,
      internetTotal,
      cashTotal,
      upiTotal,
      total: Math.round((cashTotal + upiTotal) * 100) / 100,
    };
  }, [payments, paymentDate]);

  const handleSubmitBatchToOwner = async () => {
    if (unsubmittedBatch.count === 0 || submittingBatch) return;
    if (!isOnline) {
      setConfirmBatchOpen(false);
      setError("Connect to internet to submit Today's Collection to Owner.");
      return;
    }
    setSubmittingBatch(true);
    setError(null);
    try {
      const key = buildBatchIdempotencyKey(
        'collect-batch',
        user.id,
        paymentDate,
        unsubmittedBatch.rows.map((p) => p.id),
        unsubmittedBatch.cashTotal,
      );
      await apiRequest('/api/payments/handovers', {
        method: 'POST',
        body: JSON.stringify({
          collectionDate: paymentDate,
          actualCashHanded: unsubmittedBatch.cashTotal,
          mode: 'SUBMITTED',
          idempotencyKey: key,
        }),
      });
      setConfirmBatchOpen(false);
      setBatchSubmittedMsg(
        `Sent 1 Daily Collection Approval (${unsubmittedBatch.count} payments · ${formatINR(unsubmittedBatch.total)}) to Owner.`,
      );
      showToast({
        title: 'Daily Collection sent to Owner',
        description: `${unsubmittedBatch.count} payments (${formatINR(unsubmittedBatch.total)}) sent as 1 approval.`,
        variant: 'success',
      });
      await onSavedOnline();
      setLastAdded(null);
    } catch (err) {
      setConfirmBatchOpen(false);
      setError(err instanceof Error ? err.message : 'Unable to submit Daily Collection.');
    } finally {
      setSubmittingBatch(false);
    }
  };

  useEffect(() => {
    if (initialCustomerId) {
      setSelectedId(initialCustomerId);
      setBatchSubmittedMsg(null);
    }
  }, [initialCustomerId]);

  useEffect(() => {
    onDirtyChange?.(Boolean(selectedId));
    return () => {
      onDirtyChange?.(false);
    };
  }, [selectedId, onDirtyChange]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedId) ?? null,
    [customers, selectedId],
  );

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        (c.mobile ?? '').toLowerCase().includes(q) ||
        (c.area ?? '').toLowerCase().includes(q) ||
        (c.cable?.stbNumber ?? '').toLowerCase().includes(q),
    );
  }, [customers, search]);

  useEffect(() => {
    if (!selectedCustomer) return;
    const sel = defaultSelectionForCustomer(selectedCustomer);
    setServiceSelection(sel);

    const suggestedCable =
      selectedCustomer.cable && selectedCustomer.cable.outstanding > 0
        ? selectedCustomer.cable.outstanding
        : (selectedCustomer.cable?.monthlyCharge ?? 0);
    const suggestedInternet =
      selectedCustomer.internet && selectedCustomer.internet.outstanding > 0
        ? selectedCustomer.internet.outstanding
        : (selectedCustomer.internet?.monthlyCharge ?? 0);

    setCableAmount(sel === 'INTERNET' ? '0' : suggestedCable > 0 ? String(suggestedCable) : '');
    setInternetAmount(sel === 'CABLE' ? '0' : suggestedInternet > 0 ? String(suggestedInternet) : '');
    setIdempotencyKey(generateIdempotencyKey('pay'));
    setError(null);
  }, [selectedCustomer?.id]);

  const parsedCable = serviceSelection === 'INTERNET' ? 0 : Math.max(0, Number(cableAmount) || 0);
  const parsedInternet =
    serviceSelection === 'CABLE' ? 0 : Math.max(0, Number(internetAmount) || 0);
  const totalAmount = Math.round((parsedCable + parsedInternet) * 100) / 100;

  const hasCable = Boolean(selectedCustomer?.cable);
  const hasInternet = Boolean(selectedCustomer?.internet);

  const selectedIncludesDeactive =
    (serviceSelection === 'CABLE' && selectedCustomer?.cable && !selectedCustomer.cable.isActive) ||
    (serviceSelection === 'INTERNET' &&
      selectedCustomer?.internet &&
      !selectedCustomer.internet.isActive) ||
    (serviceSelection === 'BOTH' &&
      ((selectedCustomer?.cable && !selectedCustomer.cable.isActive) ||
        (selectedCustomer?.internet && !selectedCustomer.internet.isActive)));

  const handleServiceSelect = (next: 'CABLE' | 'INTERNET' | 'BOTH') => {
    setServiceSelection(next);
    if (!selectedCustomer) return;
    if (next === 'CABLE') {
      const amt =
        selectedCustomer.cable && selectedCustomer.cable.outstanding > 0
          ? selectedCustomer.cable.outstanding
          : (selectedCustomer.cable?.monthlyCharge ?? 0);
      setCableAmount(amt > 0 ? String(amt) : '');
      setInternetAmount('0');
    } else if (next === 'INTERNET') {
      const amt =
        selectedCustomer.internet && selectedCustomer.internet.outstanding > 0
          ? selectedCustomer.internet.outstanding
          : (selectedCustomer.internet?.monthlyCharge ?? 0);
      setCableAmount('0');
      setInternetAmount(amt > 0 ? String(amt) : '');
    } else {
      const cAmt =
        selectedCustomer.cable && selectedCustomer.cable.outstanding > 0
          ? selectedCustomer.cable.outstanding
          : (selectedCustomer.cable?.monthlyCharge ?? 0);
      const iAmt =
        selectedCustomer.internet && selectedCustomer.internet.outstanding > 0
          ? selectedCustomer.internet.outstanding
          : (selectedCustomer.internet?.monthlyCharge ?? 0);
      setCableAmount(cAmt > 0 ? String(cAmt) : '');
      setInternetAmount(iAmt > 0 ? String(iAmt) : '');
    }
  };

  const resetFormForNext = (focusSearch = true, clearLastAdded = false) => {
    setSelectedId('');
    setSearch('');
    setCableAmount('');
    setInternetAmount('');
    setMethod('CASH');
    setUpiRecipient(null);
    setUpiReference('');
    setNotes('');
    setIdempotencyKey(generateIdempotencyKey('pay'));
    setError(null);
    if (clearLastAdded) setLastAdded(null);
    onClearInitialCustomer();
    if (focusSearch) {
      setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  };

  const handleAddAndNext = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!selectedCustomer) {
      setError('Step 1: Please search and select a customer.');
      return;
    }
    if (totalAmount <= 0) {
      setError('Step 4: Collected amount must be greater than ₹0.');
      return;
    }
    if (serviceSelection === 'BOTH' && (parsedCable <= 0 || parsedInternet <= 0)) {
      setError('When paying for Both, enter amounts greater than ₹0 for both Cable TV and Internet.');
      return;
    }
    if (method === 'UPI' && !upiRecipient) {
      setError('Step 5: Please select whose UPI received this payment (Balaji or Nitheesh).');
      return;
    }

    setSubmitting(true);
    setError(null);
    setBatchSubmittedMsg(null);

    const payload = {
      customerId: selectedCustomer.id,
      method,
      serviceSelection,
      cableAmount: parsedCable,
      internetAmount: parsedInternet,
      totalAmount,
      paymentDate,
      upiReference: method === 'UPI' ? upiReference.trim() || undefined : undefined,
      upiRecipient: method === 'UPI' ? upiRecipient : null,
      idempotencyKey,
      notes: notes.trim() || undefined,
    };

    const capturedCustomer = selectedCustomer;
    const capturedService = serviceSelection;
    const capturedMethod = method;
    const capturedCable = parsedCable;
    const capturedInternet = parsedInternet;
    const capturedTotal = totalAmount;
    const capturedDate = paymentDate;
    const capturedUpiRef = method === 'UPI' ? upiReference.trim() : '';
    const capturedUpiRecipient = method === 'UPI' ? upiRecipient : null;

    const queueOffline = () => {
      const nextQueue = enqueueOfflinePayment(user.id, {
        ...payload,
        customerCode: capturedCustomer.customerCode,
        customerName: capturedCustomer.name,
        queuedAt: new Date().toISOString(),
      });
      onQueuedOffline(nextQueue);
      setLastAdded({
        mode: 'OFFLINE',
        idempotencyKey: payload.idempotencyKey,
        receiptNumber: 'QUEUED OFFLINE',
        customerName: capturedCustomer.name,
        customerCode: capturedCustomer.customerCode,
        customerMobile: capturedCustomer.mobile,
        serviceSelection: capturedService,
        method: capturedMethod,
        cableAmount: capturedCable,
        internetAmount: capturedInternet,
        totalAmount: capturedTotal,
        paymentDate: capturedDate,
        upiReference: capturedUpiRef,
        upiRecipient: capturedUpiRecipient,
      });
      showToast({
        title: 'Saved to offline queue',
        description: `${formatINR(capturedTotal)} queued for ${capturedCustomer.name}. Ready for next customer.`,
        variant: 'warning',
      });
      resetFormForNext(true, false);
    };

    if (!isOnline) {
      queueOffline();
      setSubmitting(false);
      return;
    }

    try {
      const res = await apiRequest<{ payment: PaymentRecord }>('/api/payments', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setLastAdded({
        mode: 'ONLINE',
        paymentId: res.payment?.id,
        receiptNumber: res.payment?.receiptNumber || 'ADDED',
        customerName: capturedCustomer.name,
        customerCode: capturedCustomer.customerCode,
        customerMobile: capturedCustomer.mobile,
        serviceSelection: capturedService,
        method: capturedMethod,
        cableAmount: capturedCable,
        internetAmount: capturedInternet,
        totalAmount: capturedTotal,
        paymentDate: capturedDate,
        upiReference: capturedUpiRef,
        upiRecipient: capturedUpiRecipient,
      });
      showToast({
        title: "Added to Today's Collection",
        description: `${capturedCustomer.name} · ${formatINR(capturedTotal)}. Add next customer or submit all as 1 approval.`,
        variant: 'success',
      });
      resetFormForNext(true, false);
      await onSavedOnline();
    } catch (err) {
      if (err instanceof TypeError) {
        queueOffline();
      } else {
        setError(err instanceof Error ? err.message : "Unable to add payment to Today's Collection.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndoLastAdded = async () => {
    if (!lastAdded || undoingLast) return;
    if (lastAdded.mode === 'OFFLINE' && lastAdded.idempotencyKey) {
      const nextQueue = removeOfflinePayment(user.id, lastAdded.idempotencyKey);
      onQueuedOffline(nextQueue);
      showToast({
        title: 'Offline entry undone',
        description: `Removed ${lastAdded.customerName} (${formatINR(lastAdded.totalAmount)}).`,
        variant: 'info',
      });
      setLastAdded(null);
      return;
    }
    if (!lastAdded.paymentId) return;
    setUndoingLast(true);
    setError(null);
    try {
      await apiRequest(`/api/payments/${lastAdded.paymentId}`, { method: 'DELETE' });
      showToast({
        title: 'Entry undone',
        description: `Removed ${lastAdded.customerName} (${formatINR(lastAdded.totalAmount)}) from Today's Collection.`,
        variant: 'info',
      });
      setLastAdded(null);
      await onSavedOnline();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to undo this entry.');
    } finally {
      setUndoingLast(false);
    }
  };

  const methodDisplay = (m: 'CASH' | 'UPI', recipient?: UpiRecipient | null) => {
    if (m === 'UPI') {
      if (recipient === 'BALAJI') return 'UPI (Balaji)';
      if (recipient === 'NITHEESH') return 'UPI (Nitheesh)';
      return 'UPI';
    }
    return 'Cash';
  };

  const lastAddedWa = lastAdded
    ? buildWhatsappClickToChatUrl(
        lastAdded.customerMobile,
        `Payment Received (Pending Owner Verification): ${formatINR(lastAdded.totalAmount)} via ${methodDisplay(
          lastAdded.method,
          lastAdded.upiRecipient,
        )} for ${lastAdded.customerName} (${lastAdded.customerCode}). Reference: ${lastAdded.receiptNumber}.`,
      )
    : null;

  return (
    <>
      <form onSubmit={handleAddAndNext} className="max-w-2xl mx-auto space-y-4">
        {batchSubmittedMsg && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{batchSubmittedMsg}</span>
          </div>
        )}

        {unsubmittedBatch.count > 0 && (
          <div className="p-3.5 rounded-2xl bg-gradient-to-r from-[#eef6ff] to-[#dfeeff] border border-blue-200/90 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="text-xs text-[#0b234d]">
              <p className="font-extrabold">
                {unsubmittedBatch.count} added in Daily Collection Approval ·{' '}
                <span className="font-mono text-[#0d6efd]">{formatINR(unsubmittedBatch.total)}</span>
              </p>
              <p className="text-[#2c4a7c] text-[11px]">
                Cable {formatINR(unsubmittedBatch.cableTotal)} · Internet {formatINR(unsubmittedBatch.internetTotal)} · Cash {formatINR(unsubmittedBatch.cashTotal)} · UPI {formatINR(unsubmittedBatch.upiTotal)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmBatchOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0d9448] hover:bg-[#0b7e3d] text-xs font-bold text-white shadow-xs shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Submit All (1 Approval)
            </button>
          </div>
        )}

        {lastAdded && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-3 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                {lastAdded.mode === 'ONLINE' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <WifiOff className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-bold text-emerald-950">
                    {lastAdded.mode === 'ONLINE'
                      ? "Added to Today's Collection — No Approval Sent Yet"
                      : 'Saved to Offline Queue'}
                  </p>
                  <p className="text-xs text-emerald-900 mt-0.5">
                    <strong>{lastAdded.customerName}</strong> ({lastAdded.customerCode}) ·{' '}
                    <strong className="font-mono">{formatINR(lastAdded.totalAmount)}</strong> ·{' '}
                    {methodDisplay(lastAdded.method, lastAdded.upiRecipient)}
                    {lastAdded.receiptNumber ? ` · Ref: ${lastAdded.receiptNumber}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLastAdded(null)}
                aria-label="Dismiss added notice"
                className="text-emerald-700 hover:text-emerald-900 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setLastAdded(null);
                  resetFormForNext(true, true);
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#091836] text-white text-xs font-semibold hover:bg-[#0f2552]"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Next Customer
              </button>
              <button
                type="button"
                onClick={() => {
                  resetFormForNext(false, true);
                  onNavigate('customers');
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to All Customers
              </button>
              {(lastAdded.paymentId || lastAdded.idempotencyKey) && (
                <button
                  type="button"
                  disabled={undoingLast}
                  onClick={handleUndoLastAdded}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-300 bg-white text-rose-700 text-xs font-semibold hover:bg-rose-50 disabled:opacity-50"
                >
                  {undoingLast ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Undo2 className="w-3.5 h-3.5" />
                  )}
                  Undo Wrong Entry
                </button>
              )}
              {lastAddedWa && (
                <a
                  href={lastAddedWa.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-300 bg-white text-emerald-800 text-xs font-semibold hover:bg-emerald-100"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  WhatsApp Info
                </a>
              )}
            </div>
          </div>
        )}

        {!isOnline && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2.5 text-xs text-amber-900">
            <WifiOff className="w-4 h-4 shrink-0 text-amber-700" />
            <span>
              You are offline. Entries you submit now are safely queued on this phone and synced automatically when online.
            </span>
          </div>
        )}

        {error && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
            {error}
          </div>
        )}

        {/* STEP 1: Search & Select Customer */}
        <section className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Step 1 · Select Customer
            </span>
            {selectedCustomer && (
              <button
                type="button"
                onClick={() => {
                  setSelectedId('');
                  onClearInitialCustomer();
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
              >
                <RefreshCw className="w-3 h-3" />
                Change Customer
              </button>
            )}
          </div>

          {!selectedCustomer ? (
            <>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search Name, Mobile Number, or Code..."
                  className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-slate-400"
                />
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {filteredCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    className="w-full p-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 active:bg-slate-100 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate flex items-center gap-1.5">
                        <span className="truncate">{c.name}</span>
                        <span className="font-mono text-xs font-normal text-slate-500 shrink-0">
                          ({c.customerCode})
                        </span>
                        {unsubmittedBatch.customerIds.has(c.id) && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                            In List
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        {c.mobile || 'No mobile'} · {c.area || 'No area'}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="block text-[11px] text-slate-500">Pending</span>
                      <span
                        className={`font-mono text-sm font-bold tabular-nums ${
                          c.combinedOutstanding > 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatINR(c.combinedOutstanding)}
                      </span>
                    </div>
                  </button>
                ))}
                {filteredCustomers.length === 0 && (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No matching customers found.
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">
                  {selectedCustomer.name}{' '}
                  <span className="font-mono text-xs font-normal text-slate-500">
                    ({selectedCustomer.customerCode})
                  </span>
                </p>
                <p className="text-xs text-slate-600 mt-0.5 truncate">
                  {selectedCustomer.mobile || 'No mobile'} · {selectedCustomer.area || 'No area'}
                </p>
              </div>
              <div className="text-right shrink-0">
                <span className="block text-[11px] text-slate-500">Total Pending</span>
                <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                  {formatINR(selectedCustomer.combinedOutstanding)}
                </span>
              </div>
            </div>
          )}
        </section>

        {selectedCustomer && (
          <>
            {/* STEP 2: Account Details (Monthly Bill, Outstanding & Previous Payment) */}
            <section className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
              <span className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                Step 2 · Customer Service &amp; Monthly Bill Details
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {selectedCustomer.cable && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-blue-900">
                        <Tv className="w-3.5 h-3.5 text-blue-600" />
                        Cable TV
                      </span>
                      <ServiceStatusLabelView isActive={selectedCustomer.cable.isActive} />
                    </div>
                    <div className="flex justify-between pt-1">
                      <span className="text-slate-600">Monthly Bill</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(selectedCustomer.cable.monthlyCharge)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Cable Outstanding</span>
                      <span className="font-mono font-bold text-blue-800 tabular-nums">
                        {formatINR(selectedCustomer.cable.outstanding)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Last Payment</span>
                      <span className="font-mono text-slate-700 tabular-nums">
                        {selectedCustomer.cable.lastPaymentDate
                          ? `${formatDateDisplay(selectedCustomer.cable.lastPaymentDate)} (${formatINR(
                              selectedCustomer.cable.lastPaymentAmount,
                            )})`
                          : '—'}
                      </span>
                    </div>
                  </div>
                )}

                {selectedCustomer.internet && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                        <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                        Internet Broadband
                      </span>
                      <ServiceStatusLabelView isActive={selectedCustomer.internet.isActive} />
                    </div>
                    <div className="flex justify-between pt-1">
                      <span className="text-slate-600">Monthly Bill</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(selectedCustomer.internet.monthlyCharge)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Internet Outstanding</span>
                      <span className="font-mono font-bold text-emerald-800 tabular-nums">
                        {formatINR(selectedCustomer.internet.outstanding)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Last Payment</span>
                      <span className="font-mono text-slate-700 tabular-nums">
                        {selectedCustomer.internet.lastPaymentDate
                          ? `${formatDateDisplay(
                              selectedCustomer.internet.lastPaymentDate,
                            )} (${formatINR(selectedCustomer.internet.lastPaymentAmount)})`
                          : '—'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* STEP 3: Select Service */}
            <section className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
              <span className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                Step 3 · Select Service
              </span>

              <div className="grid grid-cols-3 gap-2">
                {hasCable && (
                  <button
                    type="button"
                    onClick={() => handleServiceSelect('CABLE')}
                    className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                      serviceSelection === 'CABLE'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Cable TV
                  </button>
                )}
                {hasInternet && (
                  <button
                    type="button"
                    onClick={() => handleServiceSelect('INTERNET')}
                    className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                      serviceSelection === 'INTERNET'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Internet
                  </button>
                )}
                {hasCable && hasInternet && (
                  <button
                    type="button"
                    onClick={() => handleServiceSelect('BOTH')}
                    className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                      serviceSelection === 'BOTH'
                        ? 'bg-[#091836] text-white border-[#091836]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Both
                  </button>
                )}
              </div>

              {selectedIncludesDeactive && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Note: The selected service is currently <strong>Deactive</strong>. Recording a payment will not reactivate the service automatically (Owner approval is required).
                  </span>
                </div>
              )}
            </section>

            {/* STEP 4: Enter Amount Collected */}
            <section className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Step 4 · Enter Amount Collected (₹)
                </span>
                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                  Total: {formatINR(totalAmount)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(serviceSelection === 'CABLE' || serviceSelection === 'BOTH') && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-blue-900">
                        Cable TV Amount (₹)
                      </label>
                      {selectedCustomer.cable?.monthlyCharge ? (
                        <button
                          type="button"
                          onClick={() =>
                            setCableAmount(String(selectedCustomer.cable?.monthlyCharge ?? 0))
                          }
                          className="text-[11px] font-medium text-blue-700 hover:underline"
                        >
                          Use Monthly ({formatINR(selectedCustomer.cable.monthlyCharge)})
                        </button>
                      ) : null}
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      required
                      value={cableAmount}
                      onChange={(e) => setCableAmount(e.target.value)}
                      placeholder="Enter Cable ₹"
                      className="w-full min-h-[48px] px-3.5 py-2.5 text-base font-mono font-semibold border border-slate-300 rounded-xl bg-white focus:outline-none focus:border-blue-600"
                    />
                  </div>
                )}

                {(serviceSelection === 'INTERNET' || serviceSelection === 'BOTH') && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-emerald-900">
                        Internet Broadband Amount (₹)
                      </label>
                      {selectedCustomer.internet?.monthlyCharge ? (
                        <button
                          type="button"
                          onClick={() =>
                            setInternetAmount(String(selectedCustomer.internet?.monthlyCharge ?? 0))
                          }
                          className="text-[11px] font-medium text-emerald-700 hover:underline"
                        >
                          Use Monthly ({formatINR(selectedCustomer.internet.monthlyCharge)})
                        </button>
                      ) : null}
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      required
                      value={internetAmount}
                      onChange={(e) => setInternetAmount(e.target.value)}
                      placeholder="Enter Internet ₹"
                      className="w-full min-h-[48px] px-3.5 py-2.5 text-base font-mono font-semibold border border-slate-300 rounded-xl bg-white focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                )}
              </div>
            </section>

            {/* STEP 5: Payment Method */}
            <section className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
              <span className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                Step 5 · Payment Method
              </span>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMethod('CASH')}
                  className={`min-h-[52px] px-4 py-3 rounded-xl border text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all duration-150 active:scale-[0.99] ${
                    method === 'CASH'
                      ? 'bg-[#091836] text-white border-[#091836] shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Banknote className="w-4 h-4" />
                  Cash
                </button>
                <button
                  type="button"
                  onClick={() => setMethod('UPI')}
                  className={`min-h-[52px] px-4 py-3 rounded-xl border text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all duration-150 active:scale-[0.99] ${
                    method === 'UPI'
                      ? 'bg-[#091836] text-white border-[#091836] shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Smartphone className="w-4 h-4" />
                  UPI
                </button>
              </div>

              {method === 'UPI' && (
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <span className="block text-xs font-semibold text-slate-700">
                    Select UPI Account (Sent To) *
                  </span>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setUpiRecipient('BALAJI')}
                      className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-semibold transition-all duration-150 ${
                        upiRecipient === 'BALAJI'
                          ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                          : 'bg-blue-50/40 text-blue-800 border-blue-200 hover:bg-blue-50'
                      }`}
                    >
                      Balaji
                    </button>
                    <button
                      type="button"
                      onClick={() => setUpiRecipient('NITHEESH')}
                      className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-semibold transition-all duration-150 ${
                        upiRecipient === 'NITHEESH'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-emerald-50/40 text-emerald-800 border-emerald-200 hover:bg-emerald-50'
                      }`}
                    >
                      Nitheesh
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* STEP 6: Optional UPI Reference & Remarks */}
            <section className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
              <span className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                Step 6 · Reference &amp; Remarks (Optional)
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Collection Date
                  </label>
                  <input
                    type="date"
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  />
                </div>

                {method === 'UPI' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      UPI Reference / UTR No (Optional)
                    </label>
                    <input
                      type="text"
                      value={upiReference}
                      onChange={(e) => setUpiReference(e.target.value)}
                      placeholder="e.g. 432198765432"
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Remarks / Notes (Optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Collected from family member"
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                />
              </div>
            </section>

            {/* STEP 7: Payment Summary & Confirmation */}
            <section className="bg-white border border-slate-200/90 rounded-xl p-4 space-y-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
              <span className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                Step 7 · Summary &amp; Confirm
              </span>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">Customer</span>
                  <span className="font-semibold text-slate-900">
                    {selectedCustomer.name} ({selectedCustomer.customerCode})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Service &amp; Method</span>
                  <span className="font-semibold text-slate-900">
                    {serviceSelection === 'BOTH'
                      ? 'Cable & Internet'
                      : serviceSelection === 'CABLE'
                        ? 'Cable TV'
                        : 'Internet Broadband'}{' '}
                    · {method}
                    {method === 'UPI' && upiRecipient
                      ? ` (${upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'})`
                      : ''}
                  </span>
                </div>
                {parsedCable > 0 && (
                  <div className="flex justify-between">
                    <span className="text-blue-700">Cable TV Allocation</span>
                    <span className="font-mono font-semibold text-blue-800">
                      {formatINR(parsedCable)}
                    </span>
                  </div>
                )}
                {parsedInternet > 0 && (
                  <div className="flex justify-between">
                    <span className="text-emerald-700">Internet Allocation</span>
                    <span className="font-mono font-semibold text-emerald-800">
                      {formatINR(parsedInternet)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-slate-200 text-sm">
                  <span className="font-bold text-slate-900">Total Collected</span>
                  <span className="font-mono font-bold text-slate-900">{formatINR(totalAmount)}</span>
                </div>
                <p className="text-[11px] text-amber-800 pt-1">
                  No separate approval is sent for this customer. It is added to Today&apos;s Collection so you can add the next customer, then submit all together as 1 approval to the Owner.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2.5">
                <button
                  type="submit"
                  disabled={submitting || totalAmount <= 0}
                  className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 active:scale-[0.99] transition-all duration-150 disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  {submitting
                    ? 'Adding to Collection...'
                    : isOnline
                      ? `Add & Next Customer (${formatINR(totalAmount)})`
                      : `Save Offline & Next Customer (${formatINR(totalAmount)})`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetFormForNext(false, false);
                    onNavigate('customers');
                  }}
                  className="min-h-[52px] inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50"
                >
                  <ArrowLeft className="w-4 h-4" />
                  All Customers
                </button>
              </div>
            </section>
          </>
        )}
      </form>

      {/* EXACT SAME Daily Collection Approval Card (Live preview as Worker adds multiple customers) */}
      {unsubmittedBatch.count > 0 && (
        <div className="max-w-5xl mx-auto mt-6">
          <DailyCollectionApprovalCard
            handover={buildHandoverFromPayments(unsubmittedBatch.rows, paymentDate, user.name, 'DRAFT')}
            isOwner={false}
            showEmptyTables
            hideReviewedFooter
            statusLabelOverride="Pending Submit"
            statusToneOverride="pending"
            subtitleOverride={`${formatDateLong(paymentDate)} • Added by ${user.name} (Preview of what Owner receives)`}
            footerSlot={
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 max-w-2xl mx-auto pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmBatchOpen(true)}
                  disabled={submittingBatch}
                  className="flex-1 min-h-[54px] inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-full bg-[#0d9448] hover:bg-[#0b7e3d] active:scale-[0.99] text-white text-sm sm:text-base font-bold shadow-[0_8px_20px_rgba(13,148,72,0.28)] transition-all disabled:opacity-50"
                >
                  {submittingBatch ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Send className="w-5 h-5" />
                  )}
                  Submit Daily Collection ({formatINR(unsubmittedBatch.total)})
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('today')}
                  className="min-h-[54px] px-5 py-3 rounded-full border border-blue-200 bg-white text-[#0b234d] text-xs sm:text-sm font-bold hover:bg-blue-50 shadow-xs"
                >
                  Open Today&apos;s Collection
                </button>
              </div>
            }
          />
        </div>
      )}

      <ConfirmDialog
        open={confirmBatchOpen}
        title="Daily Collection Approval"
        description={`Send all ${unsubmittedBatch.count} added payments for ${formatDateLong(paymentDate)} to the Owner as 1 single approval?`}
        confirmLabel="Send 1 Approval to Owner"
        variant="success"
        busy={submittingBatch}
        onCancel={() => setConfirmBatchOpen(false)}
        onConfirm={handleSubmitBatchToOwner}
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-blue-50 border border-blue-200 p-2.5">
              <span className="text-blue-700 block">Cable Total</span>
              <span className="font-mono font-bold text-blue-950">{formatINR(unsubmittedBatch.cableTotal)}</span>
            </div>
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5">
              <span className="text-emerald-700 block">Internet Total</span>
              <span className="font-mono font-bold text-emerald-950">{formatINR(unsubmittedBatch.internetTotal)}</span>
            </div>
          </div>
          {unsubmittedBatch.cableRows.length > 0 && (
            <div className="rounded-lg border border-blue-200 overflow-hidden">
              <div className="px-2.5 py-1.5 bg-blue-50 font-bold text-blue-950">Cable Customers</div>
              <div className="divide-y divide-blue-50 max-h-28 overflow-y-auto">
                {unsubmittedBatch.cableRows.map((p) => (
                  <div key={`bc-${p.id}`} className="px-2.5 py-1 flex justify-between gap-2">
                    <span className="truncate">{p.customerName}</span>
                    <span className="font-mono font-semibold text-blue-800 shrink-0">
                      {formatINR(p.cableAmount)} · {formatDateShort(p.paymentDate)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {unsubmittedBatch.internetRows.length > 0 && (
            <div className="rounded-lg border border-emerald-200 overflow-hidden">
              <div className="px-2.5 py-1.5 bg-emerald-50 font-bold text-emerald-950">Internet Customers</div>
              <div className="divide-y divide-emerald-50 max-h-28 overflow-y-auto">
                {unsubmittedBatch.internetRows.map((p) => (
                  <div key={`bi-${p.id}`} className="px-2.5 py-1 flex justify-between gap-2">
                    <span className="truncate">{p.customerName}</span>
                    <span className="font-mono font-semibold text-emerald-800 shrink-0">
                      {formatINR(p.internetAmount)} · {formatDateShort(p.paymentDate)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 flex flex-wrap justify-between gap-2">
            <span>Total payments: <strong>{unsubmittedBatch.count}</strong></span>
            <span>Cash: <strong className="font-mono">{formatINR(unsubmittedBatch.cashTotal)}</strong></span>
            <span>UPI: <strong className="font-mono">{formatINR(unsubmittedBatch.upiTotal)}</strong></span>
          </div>
        </div>
      </ConfirmDialog>
    </>
  );
}
