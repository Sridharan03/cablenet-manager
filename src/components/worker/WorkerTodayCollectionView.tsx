import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  IndianRupee,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Trash2,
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
  TodayCollectionCustomerEntry,
  TodayCollectionResponse,
  UpiRecipient,
} from '../../lib/types.ts';
import {
  DailyCollectionApprovalCard,
  buildHandoverFromTodayCollection,
} from '../DailyCollectionApprovalCard.tsx';
import { DeleteHandoverModal, type DeleteHandoverTarget } from '../modals/DeleteHandoverModal.tsx';
import { ServiceStatusLabelView } from '../StatusText.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { useToast } from '../ui/ToastProvider.tsx';
import { WorkerEntriesView } from './WorkerEntriesView.tsx';

export type TodayCollectionSection = 'collection' | 'entries';

interface WorkerTodayCollectionViewProps {
  user: AuthUser;
  customers: CustomerRecord[];
  payments: PaymentRecord[];
  offlineQueue: OfflineQueuedPayment[];
  isOnline: boolean;
  syncingOffline?: boolean;
  initialSection?: TodayCollectionSection;
  onSectionConsumed?: () => void;
  onSyncOffline?: () => void;
  onQueuedOffline: (queue: OfflineQueuedPayment[]) => void;
  onSavedOnline: () => Promise<void> | void;
  onDirtyChange?: (dirty: boolean) => void;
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

function modeLabel(entry: TodayCollectionCustomerEntry): string {
  if (entry.method === 'UPI') {
    if (entry.upiRecipient === 'BALAJI') return 'UPI (Balaji)';
    if (entry.upiRecipient === 'NITHEESH') return 'UPI (Nitheesh)';
    return 'UPI';
  }
  return 'Cash';
}

function statusPill(
  status: TodayCollectionCustomerEntry['approvalStatus'],
  handoverId?: string | null,
) {
  switch (status) {
    case 'APPROVED':
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
          Approved
        </span>
      );
    case 'CORRECTION_REQUESTED':
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
          Correction
        </span>
      );
    default:
      if (handoverId) {
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
            Submitted
          </span>
        );
      }
      return (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
          Unsubmitted
        </span>
      );
  }
}

export function WorkerTodayCollectionView({
  user,
  customers,
  payments,
  offlineQueue,
  isOnline,
  syncingOffline = false,
  initialSection,
  onSectionConsumed,
  onSyncOffline,
  onQueuedOffline,
  onSavedOnline,
  onDirtyChange,
}: WorkerTodayCollectionViewProps) {
  const { showToast } = useToast();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [activeSection, setActiveSection] = useState<TodayCollectionSection>(
    initialSection ?? 'collection',
  );
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayISTClient());
  const [summaryData, setSummaryData] = useState<TodayCollectionResponse | null>(null);
  const [loadingSummary, setLoadingSummary] = useState<boolean>(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSection) {
      setActiveSection(initialSection);
      onSectionConsumed?.();
    }
  }, [initialSection, onSectionConsumed]);

  // One-by-one quick entry state
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [serviceSelection, setServiceSelection] = useState<'CABLE' | 'INTERNET' | 'BOTH'>('CABLE');
  const [cableAmount, setCableAmount] = useState('');
  const [internetAmount, setInternetAmount] = useState('');
  const [method, setMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [upiRecipient, setUpiRecipient] = useState<UpiRecipient | null>(null);
  const [upiReference, setUpiReference] = useState('');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey('tcol'));
  const [addingEntry, setAddingEntry] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [lastAdded, setLastAdded] = useState<{
    paymentId?: string;
    idempotencyKey?: string;
    customerId: string;
    name: string;
    code: string;
    amount: number;
    methodText: string;
    offline: boolean;
  } | null>(null);
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [editingReceipt, setEditingReceipt] = useState<string | null>(null);
  const [busyPaymentId, setBusyPaymentId] = useState<string | null>(null);
  const [confirmUndoTarget, setConfirmUndoTarget] = useState<{
    paymentId: string;
    customerName: string;
    customerCode: string;
    amount: number;
    methodText: string;
  } | null>(null);

  // Final submission state
  const [actualCashHanded, setActualCashHanded] = useState<string>('');
  const [actualCashTouched, setActualCashTouched] = useState<boolean>(false);
  const [finalNotes, setFinalNotes] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submittingAll, setSubmittingAll] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedBanner, setSubmittedBanner] = useState<string | null>(null);
  const [deletingTarget, setDeletingTarget] = useState<DeleteHandoverTarget | null>(null);

  const loadSummary = useCallback(async () => {
    setLoadingSummary(true);
    setSummaryError(null);
    try {
      const res = await apiRequest<TodayCollectionResponse>(
        `/api/payments/today-collection?date=${encodeURIComponent(selectedDate)}`,
      );
      setSummaryData(res);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : "Unable to load today's collection.");
    } finally {
      setLoadingSummary(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, payments.length]);

  useEffect(() => {
    onDirtyChange?.(Boolean(selectedId));
    return () => {
      onDirtyChange?.(false);
    };
  }, [selectedId, onDirtyChange]);

  const offlineForDate = useMemo(
    () => offlineQueue.filter((q) => q.paymentDate === selectedDate),
    [offlineQueue, selectedDate],
  );

  // Keep Actual Cash in sync with unsubmitted batch Cash until worker edits it manually
  useEffect(() => {
    if (!actualCashTouched) {
      setActualCashHanded(String(summaryData?.unsubmittedCashTotal ?? 0));
    }
  }, [summaryData?.unsubmittedCashTotal, actualCashTouched]);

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
        (c.cable?.stbNumber ?? '').toLowerCase().includes(q) ||
        (c.internet?.broadbandUsername ?? '').toLowerCase().includes(q),
    );
  }, [customers, search]);

  const selectCustomer = (c: CustomerRecord) => {
    setSelectedId(c.id);
    if (editingPaymentId) {
      // Keep current amounts/method if switching a wrongly selected customer, unless new customer lacks the selected service
      let nextSel = serviceSelection;
      if (nextSel === 'BOTH' && (!c.cable || !c.internet)) {
        nextSel = c.cable ? 'CABLE' : 'INTERNET';
      } else if (nextSel === 'CABLE' && !c.cable) {
        nextSel = 'INTERNET';
      } else if (nextSel === 'INTERNET' && !c.internet) {
        nextSel = 'CABLE';
      }
      setServiceSelection(nextSel);
      if (nextSel === 'INTERNET') setCableAmount('0');
      if (nextSel === 'CABLE') setInternetAmount('0');
      setEntryError(null);
      return;
    }
    const sel = defaultSelectionForCustomer(c);
    setServiceSelection(sel);

    const suggestedCable =
      c.cable && c.cable.outstanding > 0 ? c.cable.outstanding : (c.cable?.monthlyCharge ?? 0);
    const suggestedInternet =
      c.internet && c.internet.outstanding > 0
        ? c.internet.outstanding
        : (c.internet?.monthlyCharge ?? 0);

    setCableAmount(sel === 'INTERNET' ? '0' : suggestedCable > 0 ? String(suggestedCable) : '');
    setInternetAmount(sel === 'CABLE' ? '0' : suggestedInternet > 0 ? String(suggestedInternet) : '');
    setMethod('CASH');
    setUpiRecipient(null);
    setUpiReference('');
    setNotes('');
    setIdempotencyKey(generateIdempotencyKey('tcol'));
    setEntryError(null);
  };

  const clearSelectedCustomer = (keepEditing = false) => {
    setSelectedId('');
    setSearch('');
    if (!keepEditing) {
      setEditingPaymentId(null);
      setEditingReceipt(null);
      setCableAmount('');
      setInternetAmount('');
      setMethod('CASH');
      setUpiRecipient(null);
      setUpiReference('');
      setNotes('');
    }
    setEntryError(null);
    setIdempotencyKey(generateIdempotencyKey('tcol'));
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
  };

  const startEditPayment = (
    p: {
      paymentId: string;
      receiptNumber?: string;
      customerId: string;
      serviceSelection: 'CABLE' | 'INTERNET' | 'BOTH';
      cableAmount: number;
      internetAmount: number;
      method: 'CASH' | 'UPI';
      upiRecipient?: UpiRecipient | null;
      upiReference?: string | null;
      notes?: string | null;
    },
  ) => {
    setEditingPaymentId(p.paymentId);
    setEditingReceipt(p.receiptNumber || null);
    setSelectedId(p.customerId);
    setServiceSelection(p.serviceSelection);
    setCableAmount(p.cableAmount > 0 ? String(p.cableAmount) : '0');
    setInternetAmount(p.internetAmount > 0 ? String(p.internetAmount) : '0');
    setMethod(p.method);
    setUpiRecipient(p.method === 'UPI' ? (p.upiRecipient ?? null) : null);
    setUpiReference(p.upiReference || '');
    setNotes(p.notes || '');
    setEntryError(null);
    setSubmittedBanner(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleUndoPaymentDirect = async (paymentId: string, customerName: string, amount: number) => {
    if (!isOnline) {
      setEntryError('Connect to internet to undo a saved entry.');
      return;
    }
    setBusyPaymentId(paymentId);
    setEntryError(null);
    try {
      await apiRequest(`/api/payments/${paymentId}`, { method: 'DELETE' });
      if (editingPaymentId === paymentId) {
        clearSelectedCustomer(false);
      }
      if (lastAdded?.paymentId === paymentId) {
        setLastAdded(null);
      }
      setConfirmUndoTarget(null);
      showToast({
        title: 'Entry undone',
        description: `Removed ${customerName} (${formatINR(amount)}) from Today's Collection.`,
        variant: 'info',
      });
      await onSavedOnline();
      await loadSummary();
    } catch (err) {
      setConfirmUndoTarget(null);
      setEntryError(err instanceof Error ? err.message : 'Unable to undo this entry.');
    } finally {
      setBusyPaymentId(null);
    }
  };

  const handleRemoveOfflineItem = (key: string, customerName: string) => {
    const nextQueue = removeOfflinePayment(user.id, key);
    onQueuedOffline(nextQueue);
    if (lastAdded?.idempotencyKey === key) {
      setLastAdded(null);
    }
    showToast({
      title: 'Offline entry removed',
      description: `Removed ${customerName} from offline queue.`,
      variant: 'info',
    });
  };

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

  const handleAddEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) {
      setEntryError('Please search and select a customer first.');
      return;
    }
    if (totalAmount <= 0) {
      setEntryError('Collected amount must be greater than ₹0.');
      return;
    }
    if (serviceSelection === 'BOTH' && (parsedCable <= 0 || parsedInternet <= 0)) {
      setEntryError('Enter amounts greater than ₹0 for both Cable TV and Internet.');
      return;
    }
    if (method === 'UPI' && !upiRecipient) {
      setEntryError('Please select whose UPI received this payment (Balaji or Nitheesh).');
      return;
    }

    setAddingEntry(true);
    setEntryError(null);
    setSubmittedBanner(null);

    const payload = {
      customerId: selectedCustomer.id,
      method,
      serviceSelection,
      cableAmount: parsedCable,
      internetAmount: parsedInternet,
      totalAmount,
      paymentDate: selectedDate,
      upiReference: method === 'UPI' ? upiReference.trim() || undefined : undefined,
      upiRecipient: method === 'UPI' ? upiRecipient : null,
      idempotencyKey,
      notes: notes.trim() || undefined,
    };

    const methodText =
      method === 'UPI' && upiRecipient
        ? `UPI (${upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'})`
        : method;

    const queueOffline = () => {
      const nextQueue = enqueueOfflinePayment(user.id, {
        ...payload,
        customerCode: selectedCustomer.customerCode,
        customerName: selectedCustomer.name,
        queuedAt: new Date().toISOString(),
      });
      onQueuedOffline(nextQueue);
      setLastAdded({
        idempotencyKey: payload.idempotencyKey,
        customerId: selectedCustomer.id,
        name: selectedCustomer.name,
        code: selectedCustomer.customerCode,
        amount: totalAmount,
        methodText,
        offline: true,
      });
      showToast({
        title: 'Added to offline queue',
        description: `${selectedCustomer.name} · ${formatINR(totalAmount)} (${methodText}).`,
        variant: 'warning',
      });
      clearSelectedCustomer();
    };

    if (editingPaymentId) {
      if (!isOnline) {
        setEntryError('Connect to internet to save changes to a recorded entry.');
        setAddingEntry(false);
        return;
      }
      try {
        await apiRequest(`/api/payments/${editingPaymentId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            customerId: selectedCustomer.id,
            method,
            serviceSelection,
            cableAmount: parsedCable,
            internetAmount: parsedInternet,
            totalAmount,
            upiReference: method === 'UPI' ? upiReference.trim() || null : null,
            upiRecipient: method === 'UPI' ? upiRecipient : null,
            notes: notes.trim() || null,
          }),
        });
        const savedId = editingPaymentId;
        setLastAdded({
          paymentId: savedId,
          customerId: selectedCustomer.id,
          name: selectedCustomer.name,
          code: selectedCustomer.customerCode,
          amount: totalAmount,
          methodText,
          offline: false,
        });
        showToast({
          title: 'Entry updated',
          description: `Updated ${selectedCustomer.name} · ${formatINR(totalAmount)} (${methodText}).`,
          variant: 'success',
        });
        clearSelectedCustomer(false);
        await onSavedOnline();
        await loadSummary();
      } catch (err) {
        setEntryError(err instanceof Error ? err.message : 'Could not update this entry.');
      } finally {
        setAddingEntry(false);
      }
      return;
    }

    if (!isOnline) {
      queueOffline();
      setAddingEntry(false);
      return;
    }

    try {
      const res = await apiRequest<{ payment: PaymentRecord }>('/api/payments', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setLastAdded({
        paymentId: res.payment?.id,
        customerId: selectedCustomer.id,
        name: selectedCustomer.name,
        code: selectedCustomer.customerCode,
        amount: totalAmount,
        methodText,
        offline: false,
      });
      showToast({
        title: "Added to today's collection",
        description: `${selectedCustomer.name} · ${formatINR(totalAmount)} (${methodText}). Ready for next customer.`,
        variant: 'success',
      });
      clearSelectedCustomer();
      await onSavedOnline();
      await loadSummary();
    } catch (err) {
      if (err instanceof TypeError) {
        queueOffline();
      } else {
        setEntryError(err instanceof Error ? err.message : "Could not add payment to today's collection.");
      }
    } finally {
      setAddingEntry(false);
    }
  };

  const parsedActualCash = Math.max(0, Number(actualCashHanded) || 0);
  const unsubmittedCount = summaryData?.unsubmittedCount ?? 0;
  const unsubmittedTotal = summaryData?.unsubmittedTotal ?? 0;
  const unsubmittedCash = summaryData?.unsubmittedCashTotal ?? 0;
  const unsubmittedUpi = summaryData?.unsubmittedUpiTotal ?? 0;
  const unsubmittedCable = summaryData?.unsubmittedCableTotal ?? 0;
  const unsubmittedInternet = summaryData?.unsubmittedInternetTotal ?? 0;
  const submittedPendingCount = summaryData?.submittedPendingCount ?? 0;
  const submittedPendingTotal = summaryData?.submittedPendingTotal ?? 0;
  const cashDifference = Math.round((parsedActualCash - unsubmittedCash) * 100) / 100;

  const handleCopyMessage = async () => {
    if (!summaryData?.approvalMessage) return;
    try {
      await navigator.clipboard.writeText(summaryData.approvalMessage);
      setCopied(true);
      showToast({
        title: 'Collection summary copied',
        description: 'Ready to paste into WhatsApp or send to Owner.',
        variant: 'success',
      });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast({
        title: 'Unable to copy automatically',
        description: 'Please check browser clipboard permissions.',
        variant: 'info',
      });
    }
  };

  const handleSubmitAllToOwner = async () => {
    if (!summaryData || unsubmittedCount === 0 || submittingAll) return;
    if (!isOnline) {
      setConfirmSubmitOpen(false);
      setSubmitError('Internet connection is required to submit Today’s Collection to Owner.');
      return;
    }

    setSubmittingAll(true);
    setSubmitError(null);
    setSubmittedBanner(null);

    try {
      const paymentIds =
        summaryData.unsubmittedPaymentIds && summaryData.unsubmittedPaymentIds.length > 0
          ? summaryData.unsubmittedPaymentIds
          : [
              ...new Set([
                ...summaryData.cableCustomers
                  .filter((c) => !c.handoverId && c.approvalStatus !== 'APPROVED')
                  .map((c) => c.paymentId),
                ...summaryData.internetCustomers
                  .filter((c) => !c.handoverId && c.approvalStatus !== 'APPROVED')
                  .map((c) => c.paymentId),
              ]),
            ];
      const idempotencyKeySubmit = buildBatchIdempotencyKey(
        'today-final',
        user.id,
        selectedDate,
        paymentIds,
        parsedActualCash,
      );

      await apiRequest('/api/payments/handovers', {
        method: 'POST',
        body: JSON.stringify({
          collectionDate: selectedDate,
          actualCashHanded: parsedActualCash,
          mode: 'SUBMITTED',
          idempotencyKey: idempotencyKeySubmit,
          notes: finalNotes.trim() || undefined,
        }),
      });

      setConfirmSubmitOpen(false);
      setSubmittedBanner(
        `Submitted ${unsubmittedCount} ${unsubmittedCount === 1 ? 'entry' : 'entries'} (${formatINR(unsubmittedTotal)}) for ${formatDateDisplay(selectedDate)} as one daily collection approval to Owner.`,
      );
      setFinalNotes('');
      setActualCashTouched(false);
      showToast({
        title: "Today's collection submitted",
        description: `${formatINR(unsubmittedTotal)} (${unsubmittedCount} entries) sent to Owner in one approval.`,
        variant: 'success',
      });
      await loadSummary();
      await onSavedOnline();
    } catch (err) {
      setConfirmSubmitOpen(false);
      setSubmitError(err instanceof Error ? err.message : 'Unable to submit today’s collection.');
    } finally {
      setSubmittingAll(false);
    }
  };

  const whatsappUrl = summaryData?.approvalMessage
    ? buildWhatsappClickToChatUrl(null, summaryData.approvalMessage).url
    : null;

  const handoverStatus = summaryData?.latestHandover?.status ?? null;
  const handoverBadgeLabel =
    unsubmittedCount > 0 && submittedPendingCount > 0
      ? `${unsubmittedCount} New · Ready to Submit`
      : handoverStatus === 'ACCEPTED' && unsubmittedCount === 0
        ? 'Approved by Owner'
        : submittedPendingCount > 0 && unsubmittedCount === 0
          ? 'Already Submitted · Awaiting Approval'
          : handoverStatus === 'REJECTED' && unsubmittedCount === 0
            ? 'Rejected · Check Entries'
            : unsubmittedCount > 0
              ? `${unsubmittedCount} Ready to Submit`
              : 'Collecting Entries';

  const submitButtonLabel = submittingAll
    ? 'Submitting to Owner...'
    : unsubmittedCount === 0
      ? submittedPendingCount > 0
        ? 'Already Submitted · Awaiting Owner Approval'
        : handoverStatus === 'ACCEPTED' && (summaryData?.paymentCount ?? 0) > 0
          ? 'Approved by Owner'
          : "Submit Today's Total Collection to Owner"
      : submittedPendingCount > 0 || handoverStatus === 'ACCEPTED'
        ? `Submit Today's Total Collection to Owner (${unsubmittedCount} new · ${formatINR(unsubmittedTotal)})`
        : `Submit Today's Total Collection to Owner (${formatINR(unsubmittedTotal)})`;

  const pendingEntriesBadgeCount = useMemo(
    () =>
      payments.filter(
        (p) =>
          p.approvalStatus === 'PENDING_APPROVAL' ||
          p.approvalStatus === 'CORRECTION_REQUESTED',
      ).length + offlineQueue.length,
    [payments, offlineQueue.length],
  );

  const handleRefreshSection = async () => {
    await Promise.all([loadSummary(), Promise.resolve(onSavedOnline())]);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* Slim Top Toolbar (Date + Refresh) */}
      <section className="rounded-2xl bg-gradient-to-r from-[#eef6ff] via-[#f6faff] to-[#eef6ff] border border-blue-200/80 px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div>
          <h2 className="text-base sm:text-lg font-display font-extrabold text-[#0b234d] tracking-tight">
            {activeSection === 'collection' ? "Today's Collection" : 'Pending Entries'}
          </h2>
          <p className="text-xs text-[#2c4a7c] mt-0.5">
            {activeSection === 'collection'
              ? 'Add customers one by one below — the Daily Collection Approval card updates live as you add.'
              : 'Track unsubmitted entries, batches awaiting Owner approval, corrections, and history.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {activeSection === 'collection' && (
            <label className="inline-flex items-center gap-1.5 bg-white border border-blue-200 rounded-xl px-3 py-2 text-xs text-[#0b234d] shadow-xs">
              <Calendar className="w-3.5 h-3.5 text-[#0d6efd]" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  setSelectedDate(e.target.value);
                  setActualCashTouched(false);
                  setSubmittedBanner(null);
                  setSubmitError(null);
                }}
                aria-label="Collection date"
                className="bg-transparent text-[#0b234d] text-xs font-semibold focus:outline-none"
              />
            </label>
          )}
          <button
            type="button"
            onClick={handleRefreshSection}
            disabled={loadingSummary}
            aria-label="Refresh today's collection"
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-blue-50 border border-blue-200 text-xs font-semibold text-[#0b234d] shadow-xs disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#0d6efd] ${loadingSummary ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </section>

      {/* Switch Bar: Today's Collection | Pending Entries */}
      <div
        role="tablist"
        aria-label="Collection sections"
        className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-white border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'collection'}
          onClick={() => setActiveSection('collection')}
          className={`min-h-[44px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all ${
            activeSection === 'collection'
              ? 'bg-[#091836] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <CalendarCheck className="w-4 h-4 shrink-0" />
          <span className="truncate">Today&apos;s Collection</span>
          {(summaryData?.paymentCount ?? 0) + offlineForDate.length > 0 && (
            <span
              className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded-md tabular-nums ${
                activeSection === 'collection'
                  ? 'bg-white/20 text-white'
                  : 'bg-blue-50 text-blue-700'
              }`}
            >
              {(summaryData?.paymentCount ?? 0) + offlineForDate.length}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'entries'}
          onClick={() => setActiveSection('entries')}
          className={`min-h-[44px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all ${
            activeSection === 'entries'
              ? 'bg-[#091836] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Clock className="w-4 h-4 shrink-0" />
          <span className="truncate">Pending Entries</span>
          {pendingEntriesBadgeCount > 0 && (
            <span
              className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded-md tabular-nums ${
                activeSection === 'entries'
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {pendingEntriesBadgeCount}
            </span>
          )}
        </button>
      </div>

      {activeSection === 'entries' ? (
        <WorkerEntriesView
          payments={payments}
          offlineQueue={offlineQueue}
          isOnline={isOnline}
          syncingOffline={syncingOffline}
          loading={loadingSummary && payments.length === 0}
          onSyncOffline={onSyncOffline ?? (() => undefined)}
          onRefresh={handleRefreshSection}
        />
      ) : (
        <>

      {!isOnline && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
          <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong>Offline Mode:</strong> Entries you add now will be safely saved on this phone and synced automatically when online. Connect to the internet to send the final total to the Owner.
          </div>
        </div>
      )}

      {summaryError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {summaryError}
        </div>
      )}

      {submittedBanner && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex items-start gap-2.5">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold">Collection submitted to Owner!</p>
            <p className="text-xs text-emerald-800">{submittedBanner}</p>
          </div>
        </div>
      )}

      {/* ONE-BY-ONE ENTRY FORM */}
      <form
        onSubmit={handleAddEntry}
        className="bg-white border border-slate-200/90 rounded-2xl shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden"
      >
        <div
          className={`px-4 sm:px-5 py-3.5 border-b flex items-center justify-between gap-2 ${
            editingPaymentId
              ? 'bg-blue-50 border-blue-200'
              : 'bg-slate-50/70 border-slate-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <span
              className={`w-7 h-7 rounded-lg text-white flex items-center justify-center ${
                editingPaymentId ? 'bg-blue-600' : 'bg-[#091836]'
              }`}
            >
              {editingPaymentId ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-4 h-4" />}
            </span>
            <div>
              <h3 className="text-sm font-display font-bold text-slate-900">
                {editingPaymentId
                  ? `Editing Entry${editingReceipt ? ` (${editingReceipt})` : ''}`
                  : `Add Collection Entry (#${(summaryData?.paymentCount ?? 0) + offlineForDate.length + 1})`}
              </h3>
              <p className="text-[11px] text-slate-600">
                {editingPaymentId
                  ? 'Fix customer, service, amount, or Cash/UPI — no Owner permission needed'
                  : 'Pick a customer, enter Cash or UPI (Balaji / Nitheesh), and add one by one'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {selectedCustomer && (
              <button
                type="button"
                onClick={() => clearSelectedCustomer(Boolean(editingPaymentId))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100"
              >
                <X className="w-3.5 h-3.5" />
                {editingPaymentId ? 'Change Customer' : 'Change'}
              </button>
            )}
            {editingPaymentId && (
              <button
                type="button"
                onClick={() => clearSelectedCustomer(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-700 bg-white border border-rose-200 hover:bg-rose-50"
              >
                Cancel Edit
              </button>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {lastAdded && !selectedCustomer && !editingPaymentId && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="truncate">
                  <strong>Added:</strong> {lastAdded.name} ({lastAdded.code}) ·{' '}
                  <strong className="font-mono">{formatINR(lastAdded.amount)}</strong> · {lastAdded.methodText}
                  {lastAdded.offline ? ' (Offline queued)' : ''}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {lastAdded.offline && lastAdded.idempotencyKey ? (
                  <button
                    type="button"
                    onClick={() => handleRemoveOfflineItem(lastAdded.idempotencyKey!, lastAdded.name)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 font-semibold hover:bg-rose-50"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    Undo
                  </button>
                ) : (
                  lastAdded.paymentId && (
                    <>
                      <button
                        type="button"
                        disabled={busyPaymentId === lastAdded.paymentId}
                        onClick={() => {
                          const found = payments.find((row) => row.id === lastAdded.paymentId);
                          if (found) {
                            startEditPayment({
                              paymentId: found.id,
                              receiptNumber: found.receiptNumber,
                              customerId: found.customerId,
                              serviceSelection: found.serviceSelection,
                              cableAmount: found.cableAmount,
                              internetAmount: found.internetAmount,
                              method: found.method,
                              upiRecipient: found.upiRecipient,
                              upiReference: found.upiReference,
                              notes: found.notes,
                            });
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-blue-700 font-semibold hover:bg-blue-50 disabled:opacity-50"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={busyPaymentId === lastAdded.paymentId}
                        onClick={() =>
                          handleUndoPaymentDirect(
                            lastAdded.paymentId!,
                            lastAdded.name,
                            lastAdded.amount,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 font-semibold hover:bg-rose-50 disabled:opacity-50"
                      >
                        {busyPaymentId === lastAdded.paymentId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Undo2 className="w-3.5 h-3.5" />
                        )}
                        Undo
                      </button>
                    </>
                  )
                )}
                <button
                  type="button"
                  onClick={() => setLastAdded(null)}
                  className="text-emerald-700 hover:text-emerald-900 p-1"
                  aria-label="Dismiss added notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {entryError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              {entryError}
            </div>
          )}

          {/* Step 1: Select Customer */}
          {!selectedCustomer ? (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search Customer Name, Mobile Number, Code, Area or STB..."
                  className="w-full min-h-[48px] pl-10 pr-4 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:bg-white focus:border-[#091836] focus:ring-2 focus:ring-[#091836]/10"
                />
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {filteredCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => selectCustomer(c)}
                    className="w-full px-3.5 py-3 text-left flex items-center justify-between gap-3 hover:bg-blue-50/50 active:bg-blue-50 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {c.name}{' '}
                        <span className="font-mono text-xs font-normal text-slate-500">
                          ({c.customerCode})
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 truncate mt-0.5">
                        {[
                          c.mobile,
                          c.area,
                          c.cable ? 'Cable TV' : null,
                          c.internet ? 'Internet' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`block font-mono text-xs font-bold tabular-nums ${
                          c.combinedOutstanding > 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatINR(c.combinedOutstanding)}
                      </span>
                      <span className="text-[10px] text-slate-500">Pending</span>
                    </div>
                  </button>
                ))}
                {filteredCustomers.length === 0 && (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No customers match &ldquo;{search}&rdquo;. Try name, code, mobile, or area.
                  </div>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                Showing {filteredCustomers.length} of {customers.length} customers
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Selected customer summary */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-bold text-slate-900">
                      {selectedCustomer.name}{' '}
                      <span className="font-mono text-xs font-normal text-slate-500">
                        ({selectedCustomer.customerCode})
                      </span>
                    </p>
                    <p className="text-xs text-slate-600">
                      {[selectedCustomer.mobile, selectedCustomer.area].filter(Boolean).join(' · ') ||
                        'No mobile/area recorded'}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] uppercase tracking-wide font-semibold text-slate-500 block">
                      Total Pending
                    </span>
                    <span className="font-mono text-base font-bold text-rose-700 tabular-nums">
                      {formatINR(selectedCustomer.combinedOutstanding)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {selectedCustomer.cable && (
                    <div className="rounded-lg bg-white border border-blue-200 p-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1 font-semibold text-blue-900">
                          <Tv className="w-3.5 h-3.5 text-blue-600" />
                          Cable TV
                        </span>
                        <ServiceStatusLabelView isActive={selectedCustomer.cable.isActive} />
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Monthly: {formatINR(selectedCustomer.cable.monthlyCharge)}</span>
                        <span className="font-mono font-bold text-blue-800">
                          Due: {formatINR(selectedCustomer.cable.outstanding)}
                        </span>
                      </div>
                    </div>
                  )}
                  {selectedCustomer.internet && (
                    <div className="rounded-lg bg-white border border-emerald-200 p-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-900">
                          <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                          Internet
                        </span>
                        <ServiceStatusLabelView isActive={selectedCustomer.internet.isActive} />
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Monthly: {formatINR(selectedCustomer.internet.monthlyCharge)}</span>
                        <span className="font-mono font-bold text-emerald-800">
                          Due: {formatINR(selectedCustomer.internet.outstanding)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {selectedIncludesDeactive && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span>
                      Note: A selected service is currently <strong>Deactive</strong>. Recording a payment will not reactivate it automatically.
                    </span>
                  </div>
                )}
              </div>

              {/* Service Selector */}
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700">Service</span>
                <div className="grid grid-cols-3 gap-2">
                  {hasCable && (
                    <button
                      type="button"
                      onClick={() => handleServiceSelect('CABLE')}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                        serviceSelection === 'CABLE'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-50'
                      }`}
                    >
                      <Tv className="w-3.5 h-3.5" />
                      Cable TV
                    </button>
                  )}
                  {hasInternet && (
                    <button
                      type="button"
                      onClick={() => handleServiceSelect('INTERNET')}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                        serviceSelection === 'INTERNET'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50'
                      }`}
                    >
                      <Wifi className="w-3.5 h-3.5" />
                      Internet
                    </button>
                  )}
                  {hasCable && hasInternet && (
                    <button
                      type="button"
                      onClick={() => handleServiceSelect('BOTH')}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                        serviceSelection === 'BOTH'
                          ? 'bg-[#091836] text-white border-[#091836]'
                          : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      Both
                    </button>
                  )}
                </div>
              </div>

              {/* Amount Inputs */}
              <div className={`grid grid-cols-1 ${serviceSelection === 'BOTH' ? 'sm:grid-cols-2' : ''} gap-3`}>
                {(serviceSelection === 'CABLE' || serviceSelection === 'BOTH') && (
                  <div>
                    <label className="block text-xs font-semibold text-blue-900 mb-1">
                      Cable TV Amount (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      required
                      value={cableAmount}
                      onChange={(e) => setCableAmount(e.target.value)}
                      placeholder="0"
                      className="w-full min-h-[48px] px-3.5 py-2.5 text-base font-mono font-bold border border-blue-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                )}
                {(serviceSelection === 'INTERNET' || serviceSelection === 'BOTH') && (
                  <div>
                    <label className="block text-xs font-semibold text-emerald-900 mb-1">
                      Internet Amount (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      required
                      value={internetAmount}
                      onChange={(e) => setInternetAmount(e.target.value)}
                      placeholder="0"
                      className="w-full min-h-[48px] px-3.5 py-2.5 text-base font-mono font-bold border border-emerald-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>
                )}
              </div>

              {/* Payment Method + Balaji/Nitheesh UPI selection */}
              <div className="space-y-2.5">
                <span className="block text-xs font-semibold text-slate-700">Payment Method</span>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setMethod('CASH')}
                    className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                      method === 'CASH'
                        ? 'bg-[#091836] text-white border-[#091836]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Banknote className="w-4 h-4" />
                    Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => setMethod('UPI')}
                    className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                      method === 'UPI'
                        ? 'bg-[#091836] text-white border-[#091836]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Smartphone className="w-4 h-4" />
                    UPI
                  </button>
                </div>

                {method === 'UPI' && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <span className="block text-xs font-semibold text-slate-700">
                      Select UPI Account (Sent To) *
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setUpiRecipient('BALAJI')}
                        className={`min-h-[46px] px-3 py-2 rounded-xl border text-sm font-semibold transition-colors ${
                          upiRecipient === 'BALAJI'
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-50'
                        }`}
                      >
                        Balaji
                      </button>
                      <button
                        type="button"
                        onClick={() => setUpiRecipient('NITHEESH')}
                        className={`min-h-[46px] px-3 py-2 rounded-xl border text-sm font-semibold transition-colors ${
                          upiRecipient === 'NITHEESH'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50'
                        }`}
                      >
                        Nitheesh
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Optional Ref & Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {method === 'UPI' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      UPI Reference / UTR (Optional)
                    </label>
                    <input
                      type="text"
                      value={upiReference}
                      onChange={(e) => setUpiReference(e.target.value)}
                      placeholder="e.g. 432198765432"
                      className="w-full min-h-[42px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                )}
                <div className={method === 'UPI' ? '' : 'sm:col-span-2'}>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Remarks (Optional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Collected at shop / home"
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  />
                </div>
              </div>

              {/* Add to Today's Collection button */}
              <button
                type="submit"
                disabled={addingEntry || totalAmount <= 0}
                className={`w-full min-h-[52px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-white text-sm sm:text-base font-bold active:scale-[0.99] transition-all disabled:opacity-50 shadow-xs ${
                  editingPaymentId
                    ? 'bg-blue-600 hover:bg-blue-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {addingEntry ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : editingPaymentId ? (
                  <Pencil className="w-4 h-4" />
                ) : (
                  <IndianRupee className="w-4 h-4" />
                )}
                {addingEntry
                  ? editingPaymentId
                    ? 'Saving Changes...'
                    : 'Adding Entry...'
                  : editingPaymentId
                    ? `Save Changes (${formatINR(totalAmount)})`
                    : isOnline
                      ? `Add to Today's Collection (${formatINR(totalAmount)})`
                      : `Save Offline to Today's Collection (${formatINR(totalAmount)})`}
              </button>
            </div>
          )}
        </div>
      </form>

      {/* Offline queued entries banner (if any) */}
      {offlineForDate.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 overflow-hidden shadow-xs">
          <div className="px-4 py-2.5 bg-amber-100/70 border-b border-amber-200 text-xs font-bold text-amber-900">
            Offline Queued on Phone ({offlineForDate.length}) — Will sync automatically when online
          </div>
          <div className="divide-y divide-amber-200/70">
            {offlineForDate.map((item) => (
              <div key={item.idempotencyKey} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{item.customerName}</span>{' '}
                  <span className="font-mono text-slate-500">({item.customerCode})</span>
                  <div className="text-slate-600">
                    {item.serviceSelection} · {item.method}
                    {item.method === 'UPI' && item.upiRecipient
                      ? ` (${item.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'})`
                      : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {formatINR(item.totalAmount)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveOfflineItem(item.idempotencyKey, item.customerName)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white border border-rose-300 text-rose-700 text-[11px] font-semibold hover:bg-rose-50"
                  >
                    <Undo2 className="w-3 h-3" />
                    Undo
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* EXACT SAME Daily Collection Approval Card (Live preview while adding & after submitting) */}
      {summaryData && (
        <DailyCollectionApprovalCard
          handover={buildHandoverFromTodayCollection(
            summaryData,
            user.name,
            unsubmittedCount > 0
              ? 'DRAFT'
              : handoverStatus === 'ACCEPTED'
                ? 'ACCEPTED'
                : handoverStatus === 'REJECTED'
                  ? 'REJECTED'
                  : 'PENDING',
          )}
          isOwner={false}
          showEmptyTables
          hideReviewedFooter
          busyPaymentId={busyPaymentId}
          onEditPayment={(p) => {
            const found = payments.find((row) => row.id === p.paymentId);
            startEditPayment({
              paymentId: p.paymentId,
              receiptNumber: p.receiptNumber,
              customerId: p.customerId,
              serviceSelection: found?.serviceSelection ?? p.serviceSelection,
              cableAmount: found?.cableAmount ?? p.cableAmount,
              internetAmount: found?.internetAmount ?? p.internetAmount,
              method: found?.method ?? p.method,
              upiRecipient: found?.upiRecipient ?? p.upiRecipient,
              upiReference: found?.upiReference ?? p.upiReference,
              notes: found?.notes ?? p.notes ?? null,
            });
          }}
          onUndoPayment={(p) => {
            const modeTxt =
              p.method === 'UPI' && p.upiRecipient
                ? `UPI (${p.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'})`
                : p.method;
            setConfirmUndoTarget({
              paymentId: p.paymentId,
              customerName: p.customerName,
              customerCode: p.customerCode,
              amount: p.totalAmount,
              methodText: modeTxt,
            });
          }}
          statusLabelOverride={handoverBadgeLabel}
          statusToneOverride={
            unsubmittedCount > 0
              ? 'pending'
              : handoverStatus === 'ACCEPTED'
                ? 'approved'
                : handoverStatus === 'REJECTED'
                  ? 'rejected'
                  : 'pending'
          }
          subtitleOverride={`${formatDateDisplay(selectedDate)} • ${
            unsubmittedCount > 0
              ? `Adding entries by ${user.name} (Preview of what Owner receives)`
              : `Submitted by ${summaryData.latestHandover?.workerName || user.name}`
          }`}
          footerSlot={
            <div className="space-y-4 pt-1">
              {handoverStatus === 'REJECTED' && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2.5">
                  <span className="flex-1 min-w-[200px]">
                    <strong>Previous submission rejected by Owner.</strong> Original rejected records are preserved for audit. Add corrected entries above or delete this rejected batch to test again.
                  </span>
                  {summaryData.latestHandover && summaryData.latestHandover.status === 'REJECTED' && (
                    <button
                      type="button"
                      onClick={() =>
                        setDeletingTarget({
                          ...summaryData.latestHandover!,
                          paymentCount: summaryData.latestHandover!.paymentCount ?? 0,
                          collectionDate: selectedDate,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 font-semibold hover:bg-rose-100 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Rejected Approval
                    </button>
                  )}
                </div>
              )}

              {(submittedPendingCount > 0 || (handoverStatus === 'ACCEPTED' && summaryData.paymentCount > 0)) && (
                <div
                  className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                    submittedPendingCount > 0
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>
                      {submittedPendingCount > 0
                        ? `Already submitted ${submittedPendingCount} ${submittedPendingCount === 1 ? 'entry' : 'entries'} (${formatINR(submittedPendingTotal)}) — awaiting Owner approval.`
                        : `Today's submitted collection is approved by Owner.`}
                    </span>
                    {unsubmittedCount > 0 && (
                      <span className="font-semibold">
                        {unsubmittedCount} new {unsubmittedCount === 1 ? 'entry' : 'entries'} ready ({formatINR(unsubmittedTotal)})
                      </span>
                    )}
                  </div>
                  {summaryData.latestHandover && summaryData.latestHandover.status === 'PENDING' && (
                    <button
                      type="button"
                      onClick={() =>
                        setDeletingTarget({
                          ...summaryData.latestHandover!,
                          paymentCount: summaryData.latestHandover!.paymentCount ?? 0,
                          collectionDate: selectedDate,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 font-semibold hover:bg-rose-50 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Sent Approval
                    </button>
                  )}
                </div>
              )}

              {unsubmittedCount > 0 && (
                <div className="rounded-2xl bg-slate-50/90 border border-slate-200/90 p-3.5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                        onChange={(e) => {
                          setActualCashTouched(true);
                          setActualCashHanded(e.target.value);
                        }}
                        className="w-full min-h-[44px] px-3.5 py-2 text-base font-mono font-bold border border-slate-300 rounded-xl bg-white"
                      />
                    </div>
                    <div className="p-3 rounded-xl bg-white border border-slate-200 flex flex-col justify-center">
                      <span className="text-[11px] text-slate-500">Cash Difference (Actual − System Cash)</span>
                      <p
                        className={`font-mono text-sm font-bold tabular-nums mt-0.5 ${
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
                      Final Remarks for Owner (Optional)
                    </label>
                    <input
                      type="text"
                      value={finalNotes}
                      onChange={(e) => setFinalNotes(e.target.value)}
                      placeholder="e.g. All today's entries completed, cash handed to office"
                      className="w-full min-h-[42px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                </div>
              )}

              {submitError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
                  {submitError}
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 max-w-3xl mx-auto">
                <button
                  type="button"
                  disabled={submittingAll || unsubmittedCount === 0}
                  onClick={() => {
                    setSubmitError(null);
                    if (!isOnline) {
                      setSubmitError("Connect to internet to submit Today's Collection to Owner.");
                      return;
                    }
                    setConfirmSubmitOpen(true);
                  }}
                  className="flex-1 min-h-[54px] inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-full bg-[#0d9448] hover:bg-[#0b7e3d] active:scale-[0.99] text-white text-sm sm:text-base font-bold shadow-[0_8px_20px_rgba(13,148,72,0.28)] transition-all disabled:opacity-50"
                >
                  {submittingAll ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Send className="w-5 h-5" />
                  )}
                  {submitButtonLabel}
                </button>

                <div className="flex items-center justify-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleCopyMessage}
                    disabled={!summaryData.approvalMessage}
                    className="min-h-[54px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-white border border-blue-200 text-xs font-bold text-[#0b234d] hover:bg-blue-50 disabled:opacity-50 shadow-xs"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  {whatsappUrl && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[54px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-[#1e3c72] text-white text-xs font-bold hover:bg-[#152d57] transition-colors shadow-xs"
                    >
                      <MessageCircle className="w-4 h-4" />
                      WhatsApp
                    </a>
                  )}
                </div>
              </div>
            </div>
          }
        />
      )}
        </>
      )}

      <ConfirmDialog
        open={confirmSubmitOpen}
        title="Submit Today's Collection to Owner?"
        description={`Confirm submitting ${unsubmittedCount} unsubmitted ${unsubmittedCount === 1 ? 'entry' : 'entries'} for ${formatDateDisplay(selectedDate)} as ONE daily approval notification to the Owner.`}
        confirmLabel="Submit Today's Collection"
        variant="primary"
        busy={submittingAll}
        onCancel={() => setConfirmSubmitOpen(false)}
        onConfirm={handleSubmitAllToOwner}
      >
        {summaryData && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-blue-700">Cable Total (Batch)</span>
              <span className="font-mono font-semibold text-blue-900">
                {formatINR(unsubmittedCable)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-emerald-700">Internet Total (Batch)</span>
              <span className="font-mono font-semibold text-emerald-900">
                {formatINR(unsubmittedInternet)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Cash (System / Actual)</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatINR(unsubmittedCash)} / {formatINR(parsedActualCash)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">UPI (Batch)</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatINR(unsubmittedUpi)}
              </span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
              <span>Batch Total ({unsubmittedCount} entries)</span>
              <span className="font-mono">{formatINR(unsubmittedTotal)}</span>
            </div>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(confirmUndoTarget)}
        title="Undo This Entry?"
        description={
          confirmUndoTarget
            ? `Remove ${confirmUndoTarget.customerName} (${confirmUndoTarget.customerCode}) · ${formatINR(confirmUndoTarget.amount)} (${confirmUndoTarget.methodText}) from Today's Collection? No Owner permission is needed because this batch has not been submitted yet.`
            : ''
        }
        confirmLabel="Undo Entry"
        variant="danger"
        busy={Boolean(confirmUndoTarget && busyPaymentId === confirmUndoTarget.paymentId)}
        onCancel={() => setConfirmUndoTarget(null)}
        onConfirm={() => {
          if (confirmUndoTarget) {
            handleUndoPaymentDirect(
              confirmUndoTarget.paymentId,
              confirmUndoTarget.customerName,
              confirmUndoTarget.amount,
            );
          }
        }}
      />

      <DeleteHandoverModal
        target={deletingTarget}
        onClose={() => setDeletingTarget(null)}
        onDeleted={async () => {
          await loadSummary();
          await onSavedOnline();
        }}
      />
    </div>
  );
}
