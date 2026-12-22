import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Tv,
  Wifi,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { formatDateShort, formatINR, getTodayISTClient } from '../../lib/format.ts';
import { generateIdempotencyKey } from '../../lib/offline-queue.ts';
import type { AuthUser, CustomerRecord, UpiRecipient } from '../../lib/types.ts';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';

interface PaymentFormModalProps {
  user: AuthUser;
  customers: CustomerRecord[];
  initialCustomerId?: string;
  onClose: () => void;
  onSaved: () => void;
}

interface QueuedPaymentItem {
  id: string;
  idempotencyKey: string;
  customerId: string;
  customerName: string;
  customerCode: string;
  method: 'CASH' | 'UPI';
  upiRecipient: UpiRecipient | null;
  upiReference: string;
  serviceSelection: 'CABLE' | 'INTERNET' | 'BOTH';
  cableAmount: number;
  internetAmount: number;
  totalAmount: number;
  paymentDate: string;
  notes: string;
}

export function PaymentFormModal({
  user,
  customers,
  initialCustomerId,
  onClose,
  onSaved,
}: PaymentFormModalProps) {
  const initialDate = getTodayISTClient();
  const [search, setSearch] = useState('');
  const [customerId, setCustomerId] = useState(initialCustomerId ?? '');
  const [method, setMethod] = useState<'CASH' | 'UPI'>('CASH');
  const [upiRecipient, setUpiRecipient] = useState<UpiRecipient | null>(null);
  const [paymentDate, setPaymentDate] = useState(initialDate);
  const [upiReference, setUpiReference] = useState('');
  const [notes, setNotes] = useState('');

  // Multi-customer "Next, Next, Submit All" queue
  const [queue, setQueue] = useState<QueuedPaymentItem[]>([]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) ?? null,
    [customers, customerId],
  );

  const hasCable = Boolean(selectedCustomer?.cable);
  const hasInternet = Boolean(selectedCustomer?.internet);

  const [serviceSelection, setServiceSelection] = useState<'CABLE' | 'INTERNET' | 'BOTH'>(() => {
    const cust = customers.find((c) => c.id === initialCustomerId);
    if (cust?.cable && cust?.internet) return 'BOTH';
    if (cust?.internet) return 'INTERNET';
    return 'CABLE';
  });

  const [cableAmount, setCableAmount] = useState(() => {
    const cust = customers.find((c) => c.id === initialCustomerId);
    if (!cust?.cable) return '';
    return cust.cable.outstanding > 0
      ? String(cust.cable.outstanding)
      : cust.cable.monthlyCharge
        ? String(cust.cable.monthlyCharge)
        : '';
  });
  const [internetAmount, setInternetAmount] = useState(() => {
    const cust = customers.find((c) => c.id === initialCustomerId);
    if (!cust?.internet) return '';
    return cust.internet.outstanding > 0
      ? String(cust.internet.outstanding)
      : cust.internet.monthlyCharge
        ? String(cust.internet.monthlyCharge)
        : '';
  });

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const isDirty = useMemo(() => {
    return (
      queue.length > 0 ||
      customerId !== (initialCustomerId ?? '') ||
      method !== 'CASH' ||
      upiRecipient !== null ||
      paymentDate !== initialDate ||
      upiReference.trim() !== '' ||
      notes.trim() !== '' ||
      (customerId !== '' && (cableAmount !== '' || internetAmount !== ''))
    );
  }, [
    queue.length,
    customerId,
    initialCustomerId,
    method,
    upiRecipient,
    paymentDate,
    initialDate,
    upiReference,
    notes,
    cableAmount,
    internetAmount,
  ]);

  const requestClose = useCallback(() => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  }, [saving, isDirty, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmDiscardOpen && !confirmSubmitOpen) {
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDiscardOpen, confirmSubmitOpen, requestClose]);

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

  const queuedCustomerIds = useMemo(() => new Set(queue.map((q) => q.customerId)), [queue]);

  const handleSelectCustomer = (newId: string) => {
    setCustomerId(newId);
    setError(null);
    const cust = customers.find((c) => c.id === newId);
    if (!cust) return;
    if (cust.cable && cust.internet) {
      setServiceSelection('BOTH');
      setCableAmount(
        cust.cable.outstanding > 0
          ? String(cust.cable.outstanding)
          : cust.cable.monthlyCharge
            ? String(cust.cable.monthlyCharge)
            : '',
      );
      setInternetAmount(
        cust.internet.outstanding > 0
          ? String(cust.internet.outstanding)
          : cust.internet.monthlyCharge
            ? String(cust.internet.monthlyCharge)
            : '',
      );
    } else if (cust.cable) {
      setServiceSelection('CABLE');
      setCableAmount(
        cust.cable.outstanding > 0
          ? String(cust.cable.outstanding)
          : cust.cable.monthlyCharge
            ? String(cust.cable.monthlyCharge)
            : '',
      );
      setInternetAmount('');
    } else if (cust.internet) {
      setServiceSelection('INTERNET');
      setCableAmount('');
      setInternetAmount(
        cust.internet.outstanding > 0
          ? String(cust.internet.outstanding)
          : cust.internet.monthlyCharge
            ? String(cust.internet.monthlyCharge)
            : '',
      );
    }
  };

  const cAmt = serviceSelection === 'INTERNET' ? 0 : Number(cableAmount || 0);
  const iAmt = serviceSelection === 'CABLE' ? 0 : Number(internetAmount || 0);
  const totalAmount = Math.round((cAmt + iAmt) * 100) / 100;

  const queueTotals = useMemo(() => {
    const cableRows = queue.filter((q) => q.cableAmount > 0);
    const internetRows = queue.filter((q) => q.internetAmount > 0);
    const cableTotal = Math.round(cableRows.reduce((s, q) => s + q.cableAmount, 0) * 100) / 100;
    const internetTotal = Math.round(internetRows.reduce((s, q) => s + q.internetAmount, 0) * 100) / 100;
    const cashTotal = Math.round(queue.filter((q) => q.method === 'CASH').reduce((s, q) => s + q.totalAmount, 0) * 100) / 100;
    const upiTotal = Math.round(queue.filter((q) => q.method === 'UPI').reduce((s, q) => s + q.totalAmount, 0) * 100) / 100;
    return {
      cableRows,
      internetRows,
      cableTotal,
      internetTotal,
      cashTotal,
      upiTotal,
      total: Math.round((cashTotal + upiTotal) * 100) / 100,
    };
  }, [queue]);

  const validateCurrentEntry = (): QueuedPaymentItem | null => {
    if (!selectedCustomer) {
      setError('Please select a customer.');
      return null;
    }
    if (totalAmount <= 0) {
      setError('Total payment amount must be greater than ₹0.');
      return null;
    }
    if (serviceSelection === 'BOTH' && (cAmt <= 0 || iAmt <= 0)) {
      setError('Please enter valid Cable TV and Internet amounts for Both services.');
      return null;
    }
    if (method === 'UPI' && !upiRecipient) {
      setError('Please select whose UPI received this payment (Balaji or Nitheesh).');
      return null;
    }
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      idempotencyKey: generateIdempotencyKey('pay'),
      customerId: selectedCustomer.id,
      customerName: selectedCustomer.name,
      customerCode: selectedCustomer.customerCode,
      method,
      upiRecipient: method === 'UPI' ? upiRecipient : null,
      upiReference: method === 'UPI' ? upiReference.trim() : '',
      serviceSelection,
      cableAmount: cAmt,
      internetAmount: iAmt,
      totalAmount,
      paymentDate,
      notes: notes.trim(),
    };
  };

  const resetCurrentFields = () => {
    setCustomerId('');
    setSearch('');
    setCableAmount('');
    setInternetAmount('');
    setUpiReference('');
    setNotes('');
    setError(null);
  };

  const handleAddAndNext = () => {
    setError(null);
    const item = validateCurrentEntry();
    if (!item) return;
    setQueue((prev) => [...prev, item]);
    resetCurrentFields();
  };

  const handleRemoveQueued = (id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const handlePreSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (selectedCustomer) {
      const item = validateCurrentEntry();
      if (!item) return;
      setQueue((prev) => [...prev, item]);
      resetCurrentFields();
      setConfirmSubmitOpen(true);
      return;
    }
    if (queue.length === 0) {
      setError('Please select a customer and add at least one payment.');
      return;
    }
    setConfirmSubmitOpen(true);
  };

  const handleConfirmSaveAll = async () => {
    if (queue.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const byDate = new Map<string, { cash: number; count: number }>();

      for (const item of queue) {
        await apiRequest('/api/payments', {
          method: 'POST',
          body: JSON.stringify({
            customerId: item.customerId,
            method: item.method,
            serviceSelection: item.serviceSelection,
            cableAmount: item.cableAmount,
            internetAmount: item.internetAmount,
            totalAmount: item.totalAmount,
            paymentDate: item.paymentDate,
            upiReference: item.method === 'UPI' && item.upiReference ? item.upiReference : undefined,
            upiRecipient: item.method === 'UPI' ? item.upiRecipient : null,
            idempotencyKey: item.idempotencyKey,
            notes: item.notes || undefined,
          }),
        });
        const prev = byDate.get(item.paymentDate) ?? { cash: 0, count: 0 };
        byDate.set(item.paymentDate, {
          cash: Math.round((prev.cash + (item.method === 'CASH' ? item.totalAmount : 0)) * 100) / 100,
          count: prev.count + 1,
        });
      }

      // If a Worker ever uses this modal, bundle all added payments into 1 single Daily Collection Approval per date
      if (user.role === 'WORKER') {
        for (const [dateStr, info] of byDate.entries()) {
          await apiRequest('/api/payments/handovers', {
            method: 'POST',
            body: JSON.stringify({
              collectionDate: dateStr,
              actualCashHanded: info.cash,
              mode: 'SUBMITTED',
              idempotencyKey: `modal-batch-${user.id}-${dateStr}-${info.count}-${Date.now()}`,
            }),
          });
        }
      }

      setConfirmSubmitOpen(false);
      onSaved();
    } catch (err) {
      setConfirmSubmitOpen(false);
      setError(err instanceof Error ? err.message : 'Failed to save payments.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Record Collection"
        className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
        onClick={requestClose}
      >
        <div
          className="w-full max-w-2xl bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden cablenet-modal-enter"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
            <div>
              <h2 className="text-base sm:text-lg font-display font-semibold text-slate-900">
                Add Payments (One by One → Submit Together)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {user.role === 'WORKER'
                  ? 'Add each customer using Next, then send 1 single Daily Collection Approval to the Owner.'
                  : 'Add one or multiple customers to the list and save them all together.'}
              </p>
            </div>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close payment modal"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/60"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handlePreSubmit} className="p-5 sm:p-6 space-y-4 max-h-[82vh] overflow-y-auto">
            {/* Queued Daily Collection Summary List */}
            {queue.length > 0 && (
              <div className="rounded-xl border border-[#091836]/20 bg-slate-50 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      Collection List ({queue.length} {queue.length === 1 ? 'payment' : 'payments'})
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Cable: <strong className="text-blue-800">{formatINR(queueTotals.cableTotal)}</strong> · Internet:{' '}
                      <strong className="text-emerald-800">{formatINR(queueTotals.internetTotal)}</strong> · Cash:{' '}
                      <strong>{formatINR(queueTotals.cashTotal)}</strong> · UPI:{' '}
                      <strong>{formatINR(queueTotals.upiTotal)}</strong>
                    </p>
                  </div>
                  <span className="font-mono text-lg font-extrabold text-[#091836] tabular-nums">
                    {formatINR(queueTotals.total)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {queueTotals.cableRows.length > 0 && (
                    <div className="rounded-lg border border-blue-200 bg-white overflow-hidden">
                      <div className="px-2.5 py-1.5 bg-blue-50 border-b border-blue-200 flex items-center justify-between font-bold text-blue-950">
                        <span className="inline-flex items-center gap-1">
                          <Tv className="w-3 h-3 text-blue-600" />
                          Cable Customers
                        </span>
                        <span className="font-mono">{formatINR(queueTotals.cableTotal)}</span>
                      </div>
                      <div className="divide-y divide-blue-50 max-h-32 overflow-y-auto">
                        {queueTotals.cableRows.map((item) => (
                          <div key={`qc-${item.id}`} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-medium text-slate-900 truncate block">{item.customerName}</span>
                              <span className="text-[10px] text-slate-500">{formatDateShort(item.paymentDate)}</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono font-bold text-blue-800">{formatINR(item.cableAmount)}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveQueued(item.id)}
                                className="text-slate-400 hover:text-rose-600"
                                aria-label={`Remove ${item.customerName}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {queueTotals.internetRows.length > 0 && (
                    <div className="rounded-lg border border-emerald-200 bg-white overflow-hidden">
                      <div className="px-2.5 py-1.5 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between font-bold text-emerald-950">
                        <span className="inline-flex items-center gap-1">
                          <Wifi className="w-3 h-3 text-emerald-600" />
                          Internet Customers
                        </span>
                        <span className="font-mono">{formatINR(queueTotals.internetTotal)}</span>
                      </div>
                      <div className="divide-y divide-emerald-50 max-h-32 overflow-y-auto">
                        {queueTotals.internetRows.map((item) => (
                          <div key={`qi-${item.id}`} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-medium text-slate-900 truncate block">{item.customerName}</span>
                              <span className="text-[10px] text-slate-500">{formatDateShort(item.paymentDate)}</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono font-bold text-emerald-800">{formatINR(item.internetAmount)}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveQueued(item.id)}
                                className="text-slate-400 hover:text-rose-600"
                                aria-label={`Remove ${item.customerName}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {error && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-800">
                {error}
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">
                  {queue.length > 0 ? 'Add Next Customer' : 'Customer *'}
                </label>
                {selectedCustomer && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerId('');
                      setCableAmount('');
                      setInternetAmount('');
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Change Customer
                  </button>
                )}
              </div>

              {!selectedCustomer ? (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search by name, CN-code, mobile, area, or STB..."
                      className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                  <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
                    {filteredCustomers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleSelectCustomer(c.id)}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-blue-50/70 active:bg-blue-100/70 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {c.name}{' '}
                            <span className="font-mono text-xs font-normal text-slate-500">
                              ({c.customerCode})
                            </span>
                            {queuedCustomerIds.has(c.id) && (
                              <span className="ml-2 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                Added
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {c.mobile || 'No mobile'} · {c.area || 'No area'}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="block text-[10px] text-slate-500">Pending</span>
                          <span
                            className={`font-mono text-xs font-bold tabular-nums ${
                              c.combinedOutstanding > 0 ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatINR(c.combinedOutstanding)}
                          </span>
                        </div>
                      </button>
                    ))}
                    {filteredCustomers.length === 0 && (
                      <p className="p-4 text-center text-xs text-slate-500">
                        No matching customers found.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-blue-50/50 border border-blue-200 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {selectedCustomer.name}{' '}
                        <span className="font-mono text-xs font-normal text-slate-500">
                          ({selectedCustomer.customerCode})
                        </span>
                      </p>
                      <p className="text-xs text-slate-600 truncate">
                        {selectedCustomer.mobile || 'No mobile'} · {selectedCustomer.area || 'No area'}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="block text-[10px] text-slate-500">Pending</span>
                    <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {formatINR(selectedCustomer.combinedOutstanding)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {selectedCustomer && (
              <>
                <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <div className={hasCable ? 'text-blue-900' : 'text-slate-400'}>
                    <p className="font-semibold">Cable TV</p>
                    <p className="text-[11px] text-slate-600 mt-0.5 font-mono tabular-nums">
                      Monthly Bill: {hasCable ? formatINR(selectedCustomer.cable!.monthlyCharge) : '—'}
                    </p>
                    <p className="text-sm font-mono font-semibold mt-0.5 tabular-nums">
                      Pending: {hasCable ? formatINR(selectedCustomer.cable!.outstanding) : 'Not Subscribed'}
                    </p>
                  </div>
                  <div className={hasInternet ? 'text-emerald-900' : 'text-slate-400'}>
                    <p className="font-semibold">Internet Broadband</p>
                    <p className="text-[11px] text-slate-600 mt-0.5 font-mono tabular-nums">
                      Monthly Bill: {hasInternet ? formatINR(selectedCustomer.internet!.monthlyCharge) : '—'}
                    </p>
                    <p className="text-sm font-mono font-semibold mt-0.5 tabular-nums">
                      Pending: {hasInternet ? formatINR(selectedCustomer.internet!.outstanding) : 'Not Subscribed'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method *</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['CASH', 'UPI'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMethod(m)}
                          className={`min-h-[42px] py-2 text-sm font-semibold rounded-xl border transition-colors ${
                            method === m
                              ? 'bg-[#091836] text-white border-[#091836]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Payment Date *</label>
                    <input
                      type="date"
                      required
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Service Selection *</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={!hasCable}
                      onClick={() => setServiceSelection('CABLE')}
                      className={`min-h-[40px] py-2 px-2 text-xs font-semibold rounded-xl border transition-colors disabled:opacity-40 ${
                        serviceSelection === 'CABLE'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
                      }`}
                    >
                      Cable TV
                    </button>
                    <button
                      type="button"
                      disabled={!hasInternet}
                      onClick={() => setServiceSelection('INTERNET')}
                      className={`min-h-[40px] py-2 px-2 text-xs font-semibold rounded-xl border transition-colors disabled:opacity-40 ${
                        serviceSelection === 'INTERNET'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                      }`}
                    >
                      Internet
                    </button>
                    <button
                      type="button"
                      disabled={!hasCable || !hasInternet}
                      onClick={() => setServiceSelection('BOTH')}
                      className={`min-h-[40px] py-2 px-2 text-xs font-semibold rounded-xl border transition-colors disabled:opacity-40 ${
                        serviceSelection === 'BOTH'
                          ? 'bg-[#091836] text-white border-[#091836]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      Both
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(serviceSelection === 'CABLE' || serviceSelection === 'BOTH') && (
                    <div>
                      <label className="block text-xs font-medium text-blue-800 mb-1">
                        Cable TV Amount (₹) *
                      </label>
                      <input
                        type="number"
                        required
                        min="1"
                        step="0.01"
                        value={cableAmount}
                        onChange={(e) => setCableAmount(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 text-sm font-mono border border-blue-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  )}

                  {(serviceSelection === 'INTERNET' || serviceSelection === 'BOTH') && (
                    <div>
                      <label className="block text-xs font-medium text-emerald-800 mb-1">
                        Internet Broadband Amount (₹) *
                      </label>
                      <input
                        type="number"
                        required
                        min="1"
                        step="0.01"
                        value={internetAmount}
                        onChange={(e) => setInternetAmount(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 text-sm font-mono border border-emerald-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                  )}
                </div>

                {method === 'UPI' && (
                  <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        UPI Received By (Select Account) *
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setUpiRecipient('BALAJI')}
                          className={`min-h-[42px] py-2 text-sm font-semibold rounded-xl border transition-colors ${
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
                          className={`min-h-[42px] py-2 text-sm font-semibold rounded-xl border transition-colors ${
                            upiRecipient === 'NITHEESH'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50'
                          }`}
                        >
                          Nitheesh
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        UPI Reference / UTR (Optional)
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        value={upiReference}
                        onChange={(e) => setUpiReference(e.target.value)}
                        placeholder="e.g. 429183920184"
                        className="w-full min-h-[42px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl bg-white"
                      />
                    </div>
                  </div>
                )}

                <div className="p-3.5 rounded-xl bg-slate-100 flex items-center justify-between">
                  <div>
                    <span className="text-sm font-medium text-slate-700">This Customer Amount</span>
                    {serviceSelection === 'BOTH' && (
                      <p className="text-[11px] text-slate-500 mt-0.5 font-mono">
                        Cable {formatINR(cAmt)} + Internet {formatINR(iAmt)}
                      </p>
                    )}
                  </div>
                  <span className="text-lg font-mono font-bold text-slate-900 tabular-nums">
                    {formatINR(totalAmount)}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Remarks / Notes (Optional)</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Payment note or remarks"
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
              </>
            )}

            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={requestClose}
                className="min-h-[42px] px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50"
              >
                Cancel
              </button>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                {selectedCustomer && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleAddAndNext}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-[#091836] bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100 disabled:opacity-60"
                  >
                    <Plus className="w-4 h-4" />
                    Add &amp; Next Customer
                  </button>
                )}

                <button
                  type="submit"
                  disabled={saving || (!selectedCustomer && queue.length === 0)}
                  className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#091836] rounded-xl hover:bg-[#0f2552] disabled:opacity-60 transition-all active:scale-[0.99]"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  {queue.length > 0 && !selectedCustomer
                    ? user.role === 'WORKER'
                      ? `Submit Daily Approval (${queue.length} · ${formatINR(queueTotals.total)})`
                      : `Save All (${queue.length} · ${formatINR(queueTotals.total)})`
                    : queue.length > 0
                      ? user.role === 'WORKER'
                        ? `Add & Submit All (${queue.length + 1})`
                        : `Add & Save All (${queue.length + 1})`
                      : user.role === 'WORKER'
                        ? 'Review & Submit'
                        : 'Save Payment'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <ConfirmDialog
        open={confirmSubmitOpen}
        title={user.role === 'WORKER' ? 'Daily Collection Approval' : `Save ${queue.length} ${queue.length === 1 ? 'Payment' : 'Payments'}?`}
        description={
          user.role === 'WORKER'
            ? `Send all ${queue.length} customers together as 1 single Daily Collection Approval to the Owner.`
            : `Confirm recording ${queue.length} ${queue.length === 1 ? 'payment' : 'payments'} totaling ${formatINR(queueTotals.total)}.`
        }
        confirmLabel={user.role === 'WORKER' ? 'Send 1 Approval' : 'Save All Payments'}
        variant="success"
        busy={saving}
        onConfirm={handleConfirmSaveAll}
        onCancel={() => setConfirmSubmitOpen(false)}
      >
        <div className="space-y-2.5 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-blue-50 border border-blue-200 p-2.5">
              <span className="text-blue-700 block">Cable Total</span>
              <span className="font-mono font-bold text-blue-950">{formatINR(queueTotals.cableTotal)}</span>
            </div>
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5">
              <span className="text-emerald-700 block">Internet Total</span>
              <span className="font-mono font-bold text-emerald-950">{formatINR(queueTotals.internetTotal)}</span>
            </div>
          </div>

          {queueTotals.cableRows.length > 0 && (
            <div className="rounded-lg border border-blue-200 overflow-hidden">
              <div className="px-2.5 py-1 bg-blue-50 font-bold text-blue-950">Cable Customers</div>
              <div className="divide-y divide-blue-50 max-h-28 overflow-y-auto">
                {queueTotals.cableRows.map((item) => (
                  <div key={`cc-${item.id}`} className="px-2.5 py-1 flex justify-between gap-2">
                    <span className="truncate">{item.customerName}</span>
                    <span className="font-mono font-semibold text-blue-800 shrink-0">
                      {formatINR(item.cableAmount)} · {formatDateShort(item.paymentDate)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {queueTotals.internetRows.length > 0 && (
            <div className="rounded-lg border border-emerald-200 overflow-hidden">
              <div className="px-2.5 py-1 bg-emerald-50 font-bold text-emerald-950">Internet Customers</div>
              <div className="divide-y divide-emerald-50 max-h-28 overflow-y-auto">
                {queueTotals.internetRows.map((item) => (
                  <div key={`ci-${item.id}`} className="px-2.5 py-1 flex justify-between gap-2">
                    <span className="truncate">{item.customerName}</span>
                    <span className="font-mono font-semibold text-emerald-800 shrink-0">
                      {formatINR(item.internetAmount)} · {formatDateShort(item.paymentDate)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 flex flex-wrap justify-between gap-2">
            <span>Total payments: <strong>{queue.length}</strong></span>
            <span>Cash: <strong className="font-mono">{formatINR(queueTotals.cashTotal)}</strong></span>
            <span>UPI: <strong className="font-mono">{formatINR(queueTotals.upiTotal)}</strong></span>
          </div>
          <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
            <span>Total Collection</span>
            <span className="font-mono">{formatINR(queueTotals.total)}</span>
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Discard payment list?"
        description={`You have ${queue.length > 0 ? `${queue.length} queued payment(s)` : 'unsaved payment details'} that have not been submitted yet.`}
        confirmLabel="Discard"
        cancelLabel="Continue Editing"
        variant="warning"
        onConfirm={onClose}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </>
  );
}
