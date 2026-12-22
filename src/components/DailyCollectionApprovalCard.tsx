import React from 'react';
import {
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  Pencil,
  Phone,
  Trash2,
  Tv,
  Undo2,
  User,
  Users,
  Wallet,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import {
  formatDateLong,
  formatDateShort,
  formatDateTimeIST,
  formatINR,
  formatTimeIST,
} from '../lib/format.ts';
import type {
  DailyHandoverRecord,
  PaymentRecord,
  TodayCollectionResponse,
} from '../lib/types.ts';

function formatMethodLabel(method: string, upiRecipient?: string | null): string {
  if (method !== 'UPI') return 'Cash';
  if (upiRecipient === 'BALAJI') return 'UPI · Balaji';
  if (upiRecipient === 'NITHEESH') return 'UPI · Nitheesh';
  return 'UPI';
}

export function buildHandoverFromTodayCollection(
  data: TodayCollectionResponse,
  workerName: string,
  status: 'DRAFT' | 'PENDING' | 'ACCEPTED' | 'REJECTED' = 'PENDING',
  handoverId?: string,
): DailyHandoverRecord {
  const byPaymentId = new Map<
    string,
    NonNullable<DailyHandoverRecord['payments']>[number]
  >();

  for (const c of data.cableCustomers) {
    byPaymentId.set(c.paymentId, {
      paymentId: c.paymentId,
      receiptNumber: c.receiptNumber,
      customerId: c.customerId,
      customerCode: c.customerCode,
      customerName: c.customerName,
      customerMobile: c.customerMobile ?? null,
      customerArea: c.customerArea ?? null,
      method: c.method,
      upiRecipient: c.upiRecipient ?? null,
      upiReference: c.upiReference ?? null,
      serviceSelection: 'CABLE',
      cableAmount: c.amount,
      internetAmount: 0,
      totalAmount: c.totalPaymentAmount,
      paymentDate: c.paymentDate,
      approvalStatus: c.approvalStatus,
      handoverId: c.handoverId ?? null,
      createdAt: c.createdAt,
    });
  }

  for (const i of data.internetCustomers) {
    const existing = byPaymentId.get(i.paymentId);
    if (existing) {
      existing.internetAmount = i.amount;
      existing.serviceSelection = 'BOTH';
    } else {
      byPaymentId.set(i.paymentId, {
        paymentId: i.paymentId,
        receiptNumber: i.receiptNumber,
        customerId: i.customerId,
        customerCode: i.customerCode,
        customerName: i.customerName,
        customerMobile: i.customerMobile ?? null,
        customerArea: i.customerArea ?? null,
        method: i.method,
        upiRecipient: i.upiRecipient ?? null,
        upiReference: i.upiReference ?? null,
        serviceSelection: 'INTERNET',
        cableAmount: 0,
        internetAmount: i.amount,
        totalAmount: i.totalPaymentAmount,
        paymentDate: i.paymentDate,
        approvalStatus: i.approvalStatus,
        handoverId: i.handoverId ?? null,
        createdAt: i.createdAt,
      });
    }
  }

  const payments = Array.from(byPaymentId.values()).sort(
    (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
  );

  return {
    id: handoverId || data.latestHandover?.id || `preview-${data.date}`,
    workerId: '',
    workerName: data.latestHandover?.workerName || workerName,
    collectionDate: data.date,
    cashCollected: data.cashTotal,
    upiCollected: data.upiTotal,
    actualCashHanded: data.cashTotal,
    cashDifference: 0,
    totalCollected: data.consolidatedTotal,
    cableTotal: data.cableTotal,
    internetTotal: data.internetTotal,
    balajiUpiTotal: data.balajiUpiTotal,
    nitheeshUpiTotal: data.nitheeshUpiTotal,
    paymentCount: data.paymentCount,
    status,
    notes: null,
    reviewedByName: null,
    reviewedAt: null,
    reviewNotes: null,
    createdAt: data.latestHandover?.createdAt || new Date().toISOString(),
    payments,
  };
}

export function buildHandoverFromPayments(
  rows: PaymentRecord[],
  collectionDate: string,
  workerName: string,
  status: 'DRAFT' | 'PENDING' | 'ACCEPTED' | 'REJECTED' = 'DRAFT',
): DailyHandoverRecord {
  const cableTotal =
    Math.round(rows.reduce((s, p) => s + (p.cableAmount || 0), 0) * 100) / 100;
  const internetTotal =
    Math.round(rows.reduce((s, p) => s + (p.internetAmount || 0), 0) * 100) / 100;
  const cashCollected =
    Math.round(
      rows
        .filter((p) => p.method === 'CASH')
        .reduce((s, p) => s + p.totalAmount, 0) * 100,
    ) / 100;
  const upiCollected =
    Math.round(
      rows
        .filter((p) => p.method === 'UPI')
        .reduce((s, p) => s + p.totalAmount, 0) * 100,
    ) / 100;
  const balajiUpiTotal =
    Math.round(
      rows
        .filter((p) => p.method === 'UPI' && p.upiRecipient === 'BALAJI')
        .reduce((s, p) => s + p.totalAmount, 0) * 100,
    ) / 100;
  const nitheeshUpiTotal =
    Math.round(
      rows
        .filter((p) => p.method === 'UPI' && p.upiRecipient === 'NITHEESH')
        .reduce((s, p) => s + p.totalAmount, 0) * 100,
    ) / 100;

  return {
    id: `batch-preview-${collectionDate}`,
    workerId: '',
    workerName,
    collectionDate,
    cashCollected,
    upiCollected,
    actualCashHanded: cashCollected,
    cashDifference: 0,
    totalCollected: Math.round((cashCollected + upiCollected) * 100) / 100,
    cableTotal,
    internetTotal,
    balajiUpiTotal,
    nitheeshUpiTotal,
    paymentCount: rows.length,
    status,
    notes: null,
    reviewedByName: null,
    reviewedAt: null,
    reviewNotes: null,
    createdAt: new Date().toISOString(),
    payments: rows.map((p) => ({
      paymentId: p.id,
      receiptNumber: p.receiptNumber,
      customerId: p.customerId,
      customerCode: p.customerCode,
      customerName: p.customerName,
      customerMobile: p.customerMobile ?? null,
      customerArea: null,
      method: p.method,
      upiRecipient: p.upiRecipient ?? null,
      upiReference: p.upiReference ?? null,
      serviceSelection: p.serviceSelection,
      cableAmount: p.cableAmount,
      internetAmount: p.internetAmount,
      totalAmount: p.totalAmount,
      paymentDate: p.paymentDate,
      approvalStatus: p.approvalStatus,
      handoverId: p.handoverId ?? null,
      notes: p.notes ?? null,
      createdAt: p.createdAt,
    })),
  };
}

function MoneyBagIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M23 14c-1.8-2.6-2.4-5-.9-6.6 1.5-1.5 4.8-.6 6.8.7 1.3.8 2.1.8 3.1.8s1.8 0 3.1-.8c2-1.3 5.3-2.2 6.8-.7 1.5 1.6.9 4-.9 6.6L38 18H26l-3-4Z"
        fill="currentColor"
      />
      <rect x="23" y="18" width="18" height="4.5" rx="2.25" fill="currentColor" opacity="0.88" />
      <path
        d="M25 23.5h14c7.5 4.2 13 12.2 13 21.5 0 8.8-5.9 13-20 13S12 53.8 12 45c0-9.3 5.5-17.3 13-21.5Z"
        fill="currentColor"
      />
      <path
        d="M26.5 32.5h11m-11 4.5h11m-8.5-4.5c2.7 0 4.5 1.8 4.5 4.5s-1.8 4.5-4.5 4.5H27l6.8 6.5"
        stroke="#e0efff"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function UpiEmblem({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      <path d="M18.5 5 8 29h6.8L25.3 5h-6.8Z" fill="#0f766e" />
      <path d="M23.2 8.5 14.5 29h6.5l8.7-20.5h-6.5Z" fill="#f97316" />
      <path d="M14.5 29 21 15l3.2 14h-9.7Z" fill="#2563eb" opacity="0.22" />
    </svg>
  );
}

interface DailyCollectionApprovalCardProps {
  handover: DailyHandoverRecord;
  isOwner: boolean;
  busy?: boolean;
  titleOverride?: string;
  subtitleOverride?: string;
  statusLabelOverride?: string;
  statusToneOverride?: 'pending' | 'approved' | 'rejected' | 'draft';
  showEmptyTables?: boolean;
  hideReviewedFooter?: boolean;
  headerControls?: React.ReactNode;
  footerSlot?: React.ReactNode;
  onApprove?: (handover: DailyHandoverRecord) => void;
  onReject?: (handover: DailyHandoverRecord) => void;
  onDelete?: (handover: DailyHandoverRecord) => void;
  onEditPayment?: (payment: NonNullable<DailyHandoverRecord['payments']>[number]) => void;
  onUndoPayment?: (payment: NonNullable<DailyHandoverRecord['payments']>[number]) => void;
  busyPaymentId?: string | null;
}

export function DailyCollectionApprovalCard({
  handover,
  isOwner,
  busy = false,
  titleOverride,
  subtitleOverride,
  statusLabelOverride,
  statusToneOverride,
  showEmptyTables = false,
  hideReviewedFooter = false,
  headerControls,
  footerSlot,
  onApprove,
  onReject,
  onDelete,
  onEditPayment,
  onUndoPayment,
  busyPaymentId = null,
}: DailyCollectionApprovalCardProps) {
  const showRowActions = Boolean(onEditPayment || onUndoPayment);
  const canModifyPayment = (p: NonNullable<DailyHandoverRecord['payments']>[number]) =>
    !p.handoverId &&
    (p.approvalStatus === 'PENDING_APPROVAL' || p.approvalStatus === 'CORRECTION_REQUESTED');
  const batchPayments = handover.payments ?? [];
  const cableList = batchPayments.filter((p) => p.cableAmount > 0);
  const internetList = batchPayments.filter((p) => p.internetAmount > 0);

  const cableTotal =
    handover.cableTotal !== undefined
      ? handover.cableTotal
      : cableList.reduce((s, p) => s + p.cableAmount, 0);
  const internetTotal =
    handover.internetTotal !== undefined
      ? handover.internetTotal
      : internetList.reduce((s, p) => s + p.internetAmount, 0);
  const balajiUpi = handover.balajiUpiTotal ?? 0;
  const nitheeshUpi = handover.nitheeshUpiTotal ?? 0;
  const actualCash =
    handover.actualCashHanded !== null ? handover.actualCashHanded : handover.cashCollected;
  const cashDiff = handover.cashDifference ?? 0;

  const isPending = handover.status === 'PENDING';
  const isApproved = handover.status === 'ACCEPTED';
  const isRejected = handover.status === 'REJECTED';
  const isDraft = handover.status === 'DRAFT';

  const statusTone =
    statusToneOverride ??
    (isPending ? 'pending' : isApproved ? 'approved' : isRejected ? 'rejected' : 'draft');

  const statusLabel =
    statusLabelOverride ??
    (isPending ? 'Pending' : isApproved ? 'Approved' : isRejected ? 'Rejected' : 'Draft');

  return (
    <article className="relative rounded-[28px] bg-white border border-blue-200/80 shadow-[0_12px_36px_rgba(37,99,235,0.10)] overflow-hidden">
      {/* Subtle decorative sky-blue wave header wash matching reference */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-[#eef6ff] via-[#f6faff] to-white" />
      <svg
        viewBox="0 0 1200 140"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 w-full h-36 opacity-55"
      >
        <path
          d="M0,105 C260,150 520,25 820,85 C980,118 1110,95 1200,60 L1200,0 L0,0 Z"
          fill="#dcebff"
        />
      </svg>

      <div className="relative p-5 sm:p-7 space-y-5">
        {/* Header Row */}
        <header className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-gradient-to-br from-[#38bdf8] via-[#1d78f2] to-[#0a4ec4] shadow-[0_8px_20px_rgba(29,120,242,0.32)] flex items-center justify-center shrink-0 ring-4 ring-white/80">
              <CalendarCheck className="w-7 h-7 sm:w-8 sm:h-8 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xl sm:text-3xl font-display font-extrabold text-[#0b234d] tracking-tight leading-tight">
                {titleOverride || 'Daily Collection Approval'}
              </h3>
              <p className="mt-1 inline-flex items-center flex-wrap gap-1.5 text-sm sm:text-base font-medium text-[#2c4a7c]">
                <User className="w-4 h-4 text-[#1d78f2] shrink-0" />
                {subtitleOverride ? (
                  <span>{subtitleOverride}</span>
                ) : (
                  <span>
                    {formatDateLong(handover.collectionDate)} • Submitted by{' '}
                    <strong className="font-semibold text-[#0b234d]">{handover.workerName}</strong>
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Right Header Controls + Status Pill */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {headerControls}
            <span
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-bold border shadow-xs shrink-0 ${
                statusTone === 'pending'
                  ? 'bg-[#ffe494] text-[#4d3400] border-[#f4c95d]'
                  : statusTone === 'approved'
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : statusTone === 'draft'
                      ? 'bg-sky-100 text-sky-900 border-sky-300'
                      : 'bg-rose-100 text-rose-900 border-rose-300'
              }`}
            >
              {statusTone === 'pending' || statusTone === 'draft' ? (
                <Clock className="w-4 h-4" />
              ) : statusTone === 'approved' ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <XCircle className="w-4 h-4" />
              )}
              {statusLabel}
            </span>
          </div>
        </header>

        {/* Grand Total Collection Hero Banner */}
        <div className="relative rounded-2xl bg-gradient-to-r from-[#cfe6ff] via-[#e2f0ff] to-[#cfe5ff] border border-blue-200/80 px-5 py-4 sm:py-5 overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]">
          <svg
            viewBox="0 0 240 120"
            aria-hidden="true"
            className="pointer-events-none hidden sm:block absolute right-0 bottom-0 h-full w-48 opacity-40"
          >
            <path d="M120 120 C165 85 190 55 240 30 L240 120 Z" fill="#9bc7ff" />
            <path d="M160 120 C190 95 212 72 240 55 L240 120 Z" fill="#6aaaff" />
          </svg>
          <div className="relative flex items-center justify-center gap-4 sm:gap-6">
            <MoneyBagIcon className="w-12 h-12 sm:w-16 sm:h-16 text-[#102d62] shrink-0" />
            <span className="h-12 sm:h-14 w-px bg-blue-300/90 shrink-0" aria-hidden="true" />
            <div className="text-center sm:text-left">
              <p className="font-mono text-3xl sm:text-5xl font-extrabold text-[#0a2149] tabular-nums tracking-tight leading-none">
                {formatINR(handover.totalCollected)}
              </p>
              <p className="mt-1.5 text-sm sm:text-base font-bold text-[#193664]">
                Total Collection
              </p>
            </div>
          </div>
        </div>

        {/* Cable Total & Internet Total Tiles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
          <div className="rounded-2xl bg-gradient-to-r from-[#eef6ff] to-[#dfeeff] border border-blue-200/80 px-5 py-4 flex items-center gap-4 shadow-[0_1px_4px_rgba(37,99,235,0.06)]">
            <span className="w-12 h-12 rounded-xl bg-white/75 border border-blue-200/80 flex items-center justify-center shrink-0">
              <Tv className="w-7 h-7 text-[#0e6ffd]" />
            </span>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-[#16386c]">Cable Total</p>
              <p className="font-mono text-2xl sm:text-3xl font-extrabold text-[#0a2149] tabular-nums tracking-tight leading-tight mt-0.5">
                {formatINR(cableTotal)}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-r from-[#ecfcf2] to-[#dbf7e6] border border-emerald-200/80 px-5 py-4 flex items-center gap-4 shadow-[0_1px_4px_rgba(16,185,129,0.07)]">
            <span className="w-12 h-12 rounded-xl bg-white/75 border border-emerald-200/80 flex items-center justify-center shrink-0">
              <Wifi className="w-7 h-7 text-[#10a84d]" />
            </span>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-[#0e4a28]">Internet Total</p>
              <p className="font-mono text-2xl sm:text-3xl font-extrabold text-[#0a2149] tabular-nums tracking-tight leading-tight mt-0.5">
                {formatINR(internetTotal)}
              </p>
            </div>
          </div>
        </div>

        {/* Two Separate Full Customer Tables */}
        {batchPayments.length > 0 || showEmptyTables ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
            {/* Cable Customers Table */}
            <div className="rounded-2xl border border-blue-200/90 overflow-hidden bg-white shadow-[0_3px_12px_rgba(37,99,235,0.07)] flex flex-col">
              <div className="px-4 py-3 bg-gradient-to-r from-[#0e6ffd] via-[#1a79f8] to-[#0a54c6] text-white flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-base font-bold tracking-tight">
                  <Tv className="w-5 h-5 shrink-0" />
                  Cable Customers
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/20 text-xs font-bold tabular-nums">
                  {cableList.length}
                </span>
              </div>

              {cableList.length === 0 ? (
                <p className="p-6 text-center text-xs sm:text-sm text-slate-500">
                  No Cable TV customers in this collection yet.
                </p>
              ) : (
                <div className="overflow-x-auto flex-1">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="bg-[#e8f2ff] border-b border-blue-100 text-[#0b234d]">
                        <th className="py-2.5 px-3.5 font-bold">
                          Customer{' '}
                          <span className="block text-[10px] font-medium text-blue-800/75">
                            Name · Code · Mobile
                          </span>
                        </th>
                        <th className="py-2.5 px-3 font-bold text-right">
                          Amount{' '}
                          <span className="block text-[10px] font-medium text-blue-800/75">
                            Collected · Method
                          </span>
                        </th>
                        <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                          Date{' '}
                          <span className="block text-[10px] font-medium text-blue-800/75">
                            Payment Date
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-blue-100/70">
                      {cableList.map((p, idx) => (
                        <tr
                          key={`dc-c-${handover.id}-${p.paymentId}`}
                          className={idx % 2 === 1 ? 'bg-blue-50/35' : 'bg-white'}
                        >
                          <td className="py-2.5 px-3.5 align-top">
                            <p className="font-bold text-[#0b234d] leading-snug">{p.customerName}</p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                              <span className="font-mono font-semibold text-blue-800">
                                {p.customerCode}
                              </span>
                              {p.customerMobile ? (
                                <span className="inline-flex items-center gap-1 font-mono text-slate-600">
                                  <Phone className="w-2.5 h-2.5 text-slate-400" />
                                  {p.customerMobile}
                                </span>
                              ) : (
                                <span className="text-slate-400">No mobile</span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right align-top whitespace-nowrap">
                            <p className="font-mono font-extrabold text-[#0b234d] tabular-nums">
                              {formatINR(p.cableAmount)}
                            </p>
                            <p className="mt-0.5 text-[11px] font-semibold text-blue-700">
                              {formatMethodLabel(p.method, p.upiRecipient)}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 text-right align-top whitespace-nowrap text-slate-700">
                            <p className="font-semibold text-xs sm:text-sm">
                              {formatDateShort(p.paymentDate)}
                            </p>
                            {p.createdAt && (
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                {formatTimeIST(p.createdAt)}
                              </p>
                            )}
                            {showRowActions && canModifyPayment(p) && (
                              <div className="mt-1.5 inline-flex items-center gap-1 justify-end">
                                {onEditPayment && (
                                  <button
                                    type="button"
                                    disabled={busyPaymentId === p.paymentId}
                                    onClick={() => onEditPayment(p)}
                                    title="Edit customer or amount"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Edit
                                  </button>
                                )}
                                {onUndoPayment && (
                                  <button
                                    type="button"
                                    disabled={busyPaymentId === p.paymentId}
                                    onClick={() => onUndoPayment(p)}
                                    title="Undo / remove this entry"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    {busyPaymentId === p.paymentId ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Undo2 className="w-3 h-3" />
                                    )}
                                    Undo
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Internet Customers Table */}
            <div className="rounded-2xl border border-emerald-200/90 overflow-hidden bg-white shadow-[0_3px_12px_rgba(16,185,129,0.07)] flex flex-col">
              <div className="px-4 py-3 bg-gradient-to-r from-[#10a84d] via-[#1ab859] to-[#0a863c] text-white flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-base font-bold tracking-tight">
                  <Wifi className="w-5 h-5 shrink-0" />
                  Internet Customers
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/20 text-xs font-bold tabular-nums">
                  {internetList.length}
                </span>
              </div>

              {internetList.length === 0 ? (
                <p className="p-6 text-center text-xs sm:text-sm text-slate-500">
                  No Internet Broadband customers in this collection yet.
                </p>
              ) : (
                <div className="overflow-x-auto flex-1">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="bg-[#e6f8ee] border-b border-emerald-100 text-[#0b234d]">
                        <th className="py-2.5 px-3.5 font-bold">
                          Customer{' '}
                          <span className="block text-[10px] font-medium text-emerald-800/75">
                            Name · Code · Mobile
                          </span>
                        </th>
                        <th className="py-2.5 px-3 font-bold text-right">
                          Amount{' '}
                          <span className="block text-[10px] font-medium text-emerald-800/75">
                            Collected · Method
                          </span>
                        </th>
                        <th className="py-2.5 px-3 font-bold text-right whitespace-nowrap">
                          Date{' '}
                          <span className="block text-[10px] font-medium text-emerald-800/75">
                            Payment Date
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-emerald-100/70">
                      {internetList.map((p, idx) => (
                        <tr
                          key={`dc-i-${handover.id}-${p.paymentId}`}
                          className={idx % 2 === 1 ? 'bg-emerald-50/35' : 'bg-white'}
                        >
                          <td className="py-2.5 px-3.5 align-top">
                            <p className="font-bold text-[#0b234d] leading-snug">{p.customerName}</p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                              <span className="font-mono font-semibold text-emerald-800">
                                {p.customerCode}
                              </span>
                              {p.customerMobile ? (
                                <span className="inline-flex items-center gap-1 font-mono text-slate-600">
                                  <Phone className="w-2.5 h-2.5 text-slate-400" />
                                  {p.customerMobile}
                                </span>
                              ) : (
                                <span className="text-slate-400">No mobile</span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right align-top whitespace-nowrap">
                            <p className="font-mono font-extrabold text-[#0b234d] tabular-nums">
                              {formatINR(p.internetAmount)}
                            </p>
                            <p className="mt-0.5 text-[11px] font-semibold text-emerald-700">
                              {formatMethodLabel(p.method, p.upiRecipient)}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 text-right align-top whitespace-nowrap text-slate-700">
                            <p className="font-semibold text-xs sm:text-sm">
                              {formatDateShort(p.paymentDate)}
                            </p>
                            {p.createdAt && (
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                {formatTimeIST(p.createdAt)}
                              </p>
                            )}
                            {showRowActions && canModifyPayment(p) && (
                              <div className="mt-1.5 inline-flex items-center gap-1 justify-end">
                                {onEditPayment && (
                                  <button
                                    type="button"
                                    disabled={busyPaymentId === p.paymentId}
                                    onClick={() => onEditPayment(p)}
                                    title="Edit customer or amount"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Edit
                                  </button>
                                )}
                                {onUndoPayment && (
                                  <button
                                    type="button"
                                    disabled={busyPaymentId === p.paymentId}
                                    onClick={() => onUndoPayment(p)}
                                    title="Undo / remove this entry"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    {busyPaymentId === p.paymentId ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Undo2 className="w-3 h-3" />
                                    )}
                                    Undo
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : (
          handover.notes && (
            <pre className="whitespace-pre-wrap break-words rounded-2xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-700 font-mono">
              {handover.notes}
            </pre>
          )
        )}

        {/* Bottom Collection Summary Strip (Cash | UPI | Total Payments) */}
        <div className="rounded-2xl bg-[#eef5ff] border border-blue-200/75 px-5 py-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3 w-full sm:w-auto justify-center sm:justify-start">
            <span className="w-11 h-11 rounded-xl bg-white border border-indigo-100 flex items-center justify-center shrink-0 shadow-xs">
              <Wallet className="w-6 h-6 text-[#6c47ff]" />
            </span>
            <div>
              <p className="text-xs font-bold text-slate-600">Cash</p>
              <p className="font-mono text-xl sm:text-2xl font-extrabold text-[#0a2149] tabular-nums leading-tight">
                {formatINR(handover.cashCollected)}
              </p>
              {(actualCash !== handover.cashCollected || cashDiff !== 0) && (
                <p
                  className={`text-[11px] font-mono font-semibold mt-0.5 ${
                    cashDiff < 0 ? 'text-rose-700' : 'text-amber-700'
                  }`}
                >
                  Handed: {formatINR(actualCash)} ({cashDiff > 0 ? '+' : ''}
                  {formatINR(cashDiff)})
                </p>
              )}
            </div>
          </div>

          <span className="hidden sm:block w-px h-11 bg-blue-200/90" aria-hidden="true" />

          <div className="flex items-center gap-3 w-full sm:w-auto justify-center sm:justify-start">
            <span className="w-11 h-11 rounded-xl bg-white border border-blue-100 flex items-center justify-center shrink-0 shadow-xs">
              <UpiEmblem className="w-7 h-7" />
            </span>
            <div>
              <p className="text-xs font-bold text-slate-600">UPI</p>
              <p className="font-mono text-xl sm:text-2xl font-extrabold text-[#0a2149] tabular-nums leading-tight">
                {formatINR(handover.upiCollected)}
              </p>
              {(balajiUpi > 0 || nitheeshUpi > 0) && (
                <p className="text-[11px] font-medium text-slate-600 mt-0.5">
                  Balaji: {formatINR(balajiUpi)} · Nitheesh: {formatINR(nitheeshUpi)}
                </p>
              )}
            </div>
          </div>

          <span className="hidden sm:block w-px h-11 bg-blue-200/90" aria-hidden="true" />

          <div className="w-full sm:w-auto flex justify-center">
            <span className="inline-flex items-center gap-2.5 px-6 py-3 rounded-full bg-[#1e3c72] text-white text-sm sm:text-base font-bold shadow-[0_6px_16px_rgba(30,60,114,0.24)] tabular-nums">
              <Users className="w-5 h-5 text-blue-100 shrink-0" />
              Total Payments: {handover.paymentCount}
            </span>
          </div>
        </div>

        {/* Custom Footer Slot (used by Worker live batch / submit controls & TodayCollectionPanel) */}
        {footerSlot}

        {/* Bottom Action Buttons (Owner only, Pending batches) */}
        {isOwner && isPending && onApprove && onReject && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-5 max-w-2xl mx-auto pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => onApprove(handover)}
              className="min-h-[54px] inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-full bg-[#0d9448] hover:bg-[#0b7e3d] active:scale-[0.99] text-white text-sm sm:text-base font-bold shadow-[0_8px_20px_rgba(13,148,72,0.28)] transition-all disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Check className="w-5 h-5 stroke-[2.75]" />
              )}
              Approve Daily Collection
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onReject(handover)}
              className="min-h-[54px] inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-full bg-[#e53935] hover:bg-[#cb2d2a] active:scale-[0.99] text-white text-sm sm:text-base font-bold shadow-[0_8px_20px_rgba(229,57,53,0.26)] transition-all disabled:opacity-50"
            >
              <X className="w-5 h-5 stroke-[2.75]" />
              Reject Daily Collection
            </button>
          </div>
        )}

        {/* Delete Sent Approval option (testing / mis-sent cleanup — never shown on Approved batches) */}
        {onDelete && !isApproved && isPending && !footerSlot && (
          <div className="flex justify-center pt-0.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => onDelete(handover)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Sent Approval
            </button>
          </div>
        )}

        {/* Reviewed Batch Footer */}
        {!hideReviewedFooter && !isPending && !isDraft && (
          <div
            className={`rounded-2xl px-4 py-3 text-xs sm:text-sm font-medium flex flex-wrap items-center justify-between gap-2 border ${
              isApproved
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                {isApproved ? 'Approved' : 'Rejected'}
                {handover.reviewedByName ? ` by ${handover.reviewedByName}` : ''}
                {handover.reviewedAt ? ` on ${formatDateTimeIST(handover.reviewedAt)}` : ''}
              </span>
              {handover.reviewNotes && (
                <span className="font-semibold">Note: {handover.reviewNotes}</span>
              )}
            </div>
            {onDelete && !isApproved && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onDelete(handover)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-rose-700 bg-white hover:bg-rose-100 border border-rose-300 transition-colors disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Approval
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
