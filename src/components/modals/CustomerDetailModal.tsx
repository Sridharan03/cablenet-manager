import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  History,
  IndianRupee,
  Layers,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Receipt,
  Tv,
  Wifi,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  buildWhatsappClickToChatUrl,
  fillWhatsappTemplate,
  formatDateDisplay,
  formatDateTimeIST,
  formatINR,
  getCurrentMonthISTClient,
  getTodayISTClient,
} from '../../lib/format.ts';
import { generateCustomerStatementPdf, generateReceiptPdf } from '../../lib/pdf.ts';
import type {
  AuthUser,
  PaymentRecord,
  PaymentStatusLabel,
  ServiceStatusHistoryEntry,
  WhatsappTemplateRecord,
} from '../../lib/types.ts';
import {
  ApprovalStatusLabelView,
  PaymentStatusLabelView,
  ServiceStatusLabelView,
} from '../StatusText.tsx';
import { useToast } from '../ui/ToastProvider.tsx';

interface CustomerDetailPayload {
  customer: {
    id: string;
    customerCode: string;
    name: string;
    mobile: string | null;
    alternateMobile: string | null;
    area: string | null;
    address: string | null;
    registrationDate: string;
    isActive: boolean;
    assignedWorker: { id: string; name: string } | null;
    notes: string | null;
    cableSubscription: {
      stbNumber: string | null;
      connectionNumber: string | null;
      monthlyCharge: number | null;
      isActive: boolean;
      lastPaymentDate: string;
      lastPaymentAmount: number | null;
      nextDueDate: string;
      outstanding: number;
      pendingApprovalAmount?: number;
      cycleDay?: number | null;
      isDueTomorrow29?: boolean;
      isDueTomorrow30?: boolean;
      dueDate29?: string;
      dueDate30?: string;
      notes: string | null;
    } | null;
    internetSubscription: {
      broadbandUsername: string | null;
      planName: string | null;
      speed: string | null;
      monthlyCharge: number | null;
      isActive: boolean;
      lastPaymentDate: string;
      lastPaymentAmount: number | null;
      nextDueDate: string;
      outstanding: number;
      pendingApprovalAmount?: number;
      cycleDay?: number | null;
      isDueTomorrow29?: boolean;
      isDueTomorrow30?: boolean;
      dueDate29?: string;
      dueDate30?: string;
      notes: string | null;
    } | null;
    monthlyBills: Array<{
      id: string;
      serviceType: 'CABLE' | 'INTERNET';
      billingMonth: string;
      baseAmount: number;
      adjustmentAmount: number;
      totalAmount: number;
      paidAmount: number;
      dueDate: string;
      status: string;
      adjustments: Array<{
        id: string;
        amount: number;
        reason: string;
        adjustedBy: { name: string };
        createdAt: string;
      }>;
    }>;
    payments: PaymentRecord[];
    statusHistory: ServiceStatusHistoryEntry[];
  };
}

interface CustomerDetailModalProps {
  customerId: string;
  user: AuthUser;
  templates: WhatsappTemplateRecord[];
  refreshVersion?: number;
  onClose: () => void;
  onEditCustomer: () => void;
  onRecordPayment: () => void;
  onRequestStatusChange: (serviceType: 'CABLE' | 'INTERNET', targetActive: boolean) => void;
  onUpdated: () => void;
}

export function CustomerDetailModal({
  customerId,
  user,
  templates,
  refreshVersion = 0,
  onClose,
  onEditCustomer,
  onRecordPayment,
  onRequestStatusChange,
  onUpdated,
}: CustomerDetailModalProps) {
  const { showToast } = useToast();
  const [data, setData] = useState<CustomerDetailPayload['customer'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profileTab, setProfileTab] = useState<'OVERVIEW' | 'CABLE' | 'INTERNET'>('OVERVIEW');
  const [activeSubTab, setActiveSubTab] = useState<'bills' | 'payments' | 'history' | 'whatsapp'>('bills');

  // Bill Adjustment inline form
  const [adjustingBillId, setAdjustingBillId] = useState<string | null>(null);
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjSubmitting, setAdjSubmitting] = useState(false);

  // WhatsApp manual message composer
  const [selectedTplKey, setSelectedTplKey] = useState('PAYMENT_REMINDER');
  const [waMessage, setWaMessage] = useState('');
  const [copiedBill, setCopiedBill] = useState(false);

  const buildItemizedBillText = (customer: CustomerDetailPayload['customer']): string => {
    const cable = customer.cableSubscription;
    const internet = customer.internetSubscription;
    const cableOut = Math.max(0, cable?.outstanding ?? 0);
    const internetOut = Math.max(0, internet?.outstanding ?? 0);
    const totalPending = cableOut + internetOut;
    const todayFormatted = formatDateDisplay(getTodayISTClient());
    const monthLabel = getCurrentMonthISTClient();

    const lines: string[] = [
      'Palace Cable - Monthly Bill',
      `Date: ${todayFormatted} | Billing Month: ${monthLabel}`,
      `Customer: ${customer.name} (${customer.customerCode})`,
    ];
    if (customer.area) {
      lines.push(`Area: ${customer.area}`);
    }
    lines.push('');

    if (cable) {
      lines.push(`Cable TV (${cable.isActive ? 'Active' : 'Deactive'})`);
      lines.push(`- Monthly Bill: ${formatINR(cable.monthlyCharge)}`);
      lines.push(`- Pending Amount: ${formatINR(cableOut)}`);
      if (cable.nextDueDate) {
        lines.push(`- Next Due Date: ${formatDateDisplay(cable.nextDueDate)}`);
      }
      lines.push('');
    }
    if (internet) {
      lines.push(`Internet Broadband (${internet.isActive ? 'Active' : 'Deactive'})`);
      lines.push(`- Monthly Bill: ${formatINR(internet.monthlyCharge)}`);
      lines.push(`- Pending Amount: ${formatINR(internetOut)}`);
      if (internet.nextDueDate) {
        lines.push(`- Next Due Date: ${formatDateDisplay(internet.nextDueDate)}`);
      }
      lines.push('');
    }

    lines.push(`Total Pending Amount: ${formatINR(totalPending)}`);
    lines.push('Payment Mode: Cash / UPI (Balaji or Nitheesh)');
    lines.push('Thank you for choosing Palace Cable!');
    return lines.join('\n');
  };

  const serviceFilter: 'ALL' | 'CABLE' | 'INTERNET' =
    profileTab === 'CABLE' ? 'CABLE' : profileTab === 'INTERNET' ? 'INTERNET' : 'ALL';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<CustomerDetailPayload>(`/api/customers/${customerId}`);
      setData(res.customer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customer details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [customerId, refreshVersion]);

  useEffect(() => {
    if (!data) return;
    if (selectedTplKey === '__ITEMIZED_BILL__') {
      setWaMessage(buildItemizedBillText(data));
      return;
    }

    const tpl = templates.find((t) => t.key === selectedTplKey) ?? templates[0];
    if (!tpl) {
      setWaMessage(buildItemizedBillText(data));
      return;
    }

    const cableOut = data.cableSubscription?.outstanding ?? 0;
    const internetOut = data.internetSubscription?.outstanding ?? 0;
    const totalPending = Math.max(0, cableOut) + Math.max(0, internetOut);
    const serviceLabel = [
      data.cableSubscription ? 'Cable TV' : null,
      data.internetSubscription ? 'Internet Broadband' : null,
    ]
      .filter(Boolean)
      .join(' & ');

    const latestApproved = data.payments.find((p) => p.approvalStatus === 'APPROVED');
    const dueDate =
      data.cableSubscription?.nextDueDate || data.internetSubscription?.nextDueDate || '—';
    const monthlySum =
      (data.cableSubscription?.monthlyCharge ?? 0) +
      (data.internetSubscription?.monthlyCharge ?? 0);

    setWaMessage(
      fillWhatsappTemplate(tpl.body, {
        name: data.name,
        code: data.customerCode,
        service: serviceLabel || 'Palace Cable',
        pending: totalPending,
        amount: latestApproved?.totalAmount ?? totalPending,
        receipt: latestApproved?.receiptNumber ?? '—',
        date: latestApproved ? formatDateDisplay(latestApproved.paymentDate) : '—',
        dueDate: dueDate !== '—' ? formatDateDisplay(dueDate) : '—',
        monthlyCharge: monthlySum,
      }),
    );
  }, [data, selectedTplKey, templates]);

  const handleAdjustBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingBillId) return;
    setAdjSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/api/bills/${adjustingBillId}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(adjAmount),
          reason: adjReason.trim(),
        }),
      });
      setAdjustingBillId(null);
      setAdjAmount('');
      setAdjReason('');
      showToast({
        title: 'Bill adjustment saved',
        description: 'Monthly bill ledger updated and audited.',
        variant: 'success',
      });
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to adjust bill.');
    } finally {
      setAdjSubmitting(false);
    }
  };

  const quickWhatsapp = data ? buildWhatsappClickToChatUrl(data.mobile, waMessage) : null;

  const filteredBills = data
    ? data.monthlyBills.filter((b) => serviceFilter === 'ALL' || b.serviceType === serviceFilter)
    : [];

  const filteredPayments = data
    ? data.payments.filter((p) => {
        if (serviceFilter === 'ALL') return true;
        if (serviceFilter === 'CABLE') return p.cableAmount > 0 || p.serviceSelection === 'CABLE';
        return p.internetAmount > 0 || p.serviceSelection === 'INTERNET';
      })
    : [];

  const filteredStatusHistory = data
    ? data.statusHistory.filter((h) => serviceFilter === 'ALL' || h.serviceType === serviceFilter)
    : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Customer Profile"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[92dvh] flex flex-col bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden cablenet-modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Profile Header */}
        <div className="shrink-0 px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50/60 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-display font-bold text-slate-900 truncate">
                {data ? data.name : 'Customer Profile'}
              </h2>
              {data && (
                <>
                  <span className="px-2 py-0.5 text-xs font-mono font-semibold bg-slate-200/80 text-slate-800 rounded-md">
                    {data.customerCode}
                  </span>
                  <ServiceStatusLabelView isActive={data.isActive} />
                </>
              )}
            </div>
            {data ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 mt-1.5">
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  <span className="font-mono">{data.mobile || 'No mobile'}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  <span>{data.area || data.address || 'Area not set'}</span>
                </span>
                {data.assignedWorker && (
                  <span className="text-slate-500">
                    Assigned: <strong className="text-slate-700">{data.assignedWorker.name}</strong>
                  </span>
                )}
              </div>
            ) : (
              <div className="h-3.5 w-48 bg-slate-200 rounded animate-pulse mt-2" />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {data && (
              <>
                {quickWhatsapp && (
                  <a
                    href={quickWhatsapp.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open WhatsApp Click-to-Chat"
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    WhatsApp
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    generateCustomerStatementPdf(data);
                    showToast({
                      title: 'Statement downloaded',
                      description: `PDF ledger saved for ${data.customerCode}.`,
                      variant: 'success',
                    });
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  Statement PDF
                </button>
                {user.role === 'OWNER' && (
                  <button
                    type="button"
                    onClick={onEditCustomer}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  onClick={onRecordPayment}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#091836] rounded-lg hover:bg-[#0f2552] transition-colors"
                >
                  <IndianRupee className="w-3.5 h-3.5" />
                  Add Payment
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close customer profile"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/60"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 p-4 sm:p-6 overflow-y-auto space-y-5">
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-800">
              {error}
            </div>
          )}

          {loading || !data ? (
            <div className="space-y-5 py-2">
              <div className="flex gap-2">
                <div className="h-9 w-28 bg-slate-200 rounded-lg animate-pulse" />
                <div className="h-9 w-28 bg-slate-200 rounded-lg animate-pulse" />
                <div className="h-9 w-36 bg-slate-200 rounded-lg animate-pulse" />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="h-44 rounded-xl bg-slate-100 border border-slate-200 animate-pulse" />
                <div className="h-44 rounded-xl bg-slate-100 border border-slate-200 animate-pulse" />
              </div>
              <div className="h-48 rounded-xl bg-slate-100 border border-slate-200 animate-pulse" />
            </div>
          ) : (
            <>
              {/* Separate Cable TV & Internet Profile Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Service Profile Tabs"
                  className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200/70"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={profileTab === 'OVERVIEW'}
                    onClick={() => setProfileTab('OVERVIEW')}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                      profileTab === 'OVERVIEW'
                        ? 'bg-[#091836] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Overview
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={profileTab === 'CABLE'}
                    onClick={() => setProfileTab('CABLE')}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                      profileTab === 'CABLE'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-blue-800 hover:bg-blue-50'
                    }`}
                  >
                    <Tv className="w-3.5 h-3.5" />
                    Cable TV
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={profileTab === 'INTERNET'}
                    onClick={() => setProfileTab('INTERNET')}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                      profileTab === 'INTERNET'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-emerald-800 hover:bg-emerald-50'
                    }`}
                  >
                    <Wifi className="w-3.5 h-3.5" />
                    Internet Broadband
                  </button>
                </div>

                {data.address && (
                  <p className="text-xs text-slate-500 truncate max-w-full sm:max-w-sm">
                    Address: <span className="text-slate-700">{data.address}</span>
                  </p>
                )}
              </div>

              {/* Separate Service Detail Cards */}
              <div
                className={`grid grid-cols-1 gap-4 ${
                  profileTab === 'OVERVIEW' ? 'md:grid-cols-2' : 'grid-cols-1'
                }`}
              >
                {(profileTab === 'OVERVIEW' || profileTab === 'CABLE') && (
                  <div className="border border-blue-200 rounded-xl p-4 sm:p-5 bg-blue-50/35 shadow-[0_1px_2px_rgba(37,99,235,0.05)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-sm font-display font-semibold text-blue-950">
                        <span className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center">
                          <Tv className="w-3.5 h-3.5" />
                        </span>
                        Cable TV Service
                      </span>
                      <div className="flex items-center gap-2.5">
                        {data.cableSubscription ? (
                          <ServiceStatusLabelView isActive={data.cableSubscription.isActive} />
                        ) : (
                          <span className="text-xs font-medium text-slate-500">Not Subscribed</span>
                        )}
                        {user.role === 'OWNER' && data.cableSubscription && (
                          <button
                            type="button"
                            onClick={() =>
                              onRequestStatusChange('CABLE', !data.cableSubscription!.isActive)
                            }
                            className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-lg border bg-white transition-colors ${
                              data.cableSubscription.isActive
                                ? 'text-amber-700 border-amber-300 hover:bg-amber-50'
                                : 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'
                            }`}
                          >
                            {data.cableSubscription.isActive ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                      </div>
                    </div>

                    {data.cableSubscription ? (
                      <div className="mt-4 space-y-3">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="rounded-lg bg-white border border-blue-100 p-3">
                            <p className="text-[11px] font-medium text-slate-500">Monthly Bill</p>
                            <p className="text-base font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                              {formatINR(data.cableSubscription.monthlyCharge)}
                            </p>
                          </div>
                          <div className="rounded-lg bg-white border border-blue-100 p-3">
                            <p className="text-[11px] font-medium text-slate-500">Outstanding</p>
                            <p className="text-base font-mono font-bold text-blue-700 tabular-nums mt-0.5">
                              {formatINR(data.cableSubscription.outstanding)}
                            </p>
                            {(data.cableSubscription.pendingApprovalAmount ?? 0) > 0 && (
                              <p className="text-[10px] font-medium text-amber-700 mt-0.5">
                                -{formatINR(data.cableSubscription.pendingApprovalAmount)} awaiting approval
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-y-2 text-xs pt-1">
                          <div className="text-slate-500">STB / Connection No</div>
                          <div className="font-mono text-slate-900 text-right">
                            {[
                              data.cableSubscription.stbNumber,
                              data.cableSubscription.connectionNumber,
                            ]
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </div>
                          <div className="text-slate-500">Last Payment</div>
                          <div className="font-mono text-slate-700 text-right tabular-nums">
                            {data.cableSubscription.lastPaymentDate
                              ? `${formatDateDisplay(data.cableSubscription.lastPaymentDate)} (${formatINR(data.cableSubscription.lastPaymentAmount)})`
                              : '—'}
                          </div>
                          <div className="text-slate-500">Next Due (30d / 29d)</div>
                          <div className="text-slate-700 text-right font-medium">
                            <div>{formatDateDisplay(data.cableSubscription.nextDueDate)}</div>
                            {(data.cableSubscription.cycleDay !== undefined &&
                              data.cableSubscription.cycleDay !== null) && (
                              <div className="text-[11px] text-slate-500 font-normal">
                                Cycle Day {data.cableSubscription.cycleDay}
                                {data.cableSubscription.isDueTomorrow29 && ' · Due Tomorrow (29d)'}
                                {data.cableSubscription.isDueTomorrow30 && ' · Due Tomorrow (30d)'}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-4 text-xs text-slate-500">
                        No Cable TV subscription is linked to this customer account.
                      </p>
                    )}
                  </div>
                )}

                {(profileTab === 'OVERVIEW' || profileTab === 'INTERNET') && (
                  <div className="border border-emerald-200 rounded-xl p-4 sm:p-5 bg-emerald-50/35 shadow-[0_1px_2px_rgba(5,150,105,0.05)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-sm font-display font-semibold text-emerald-950">
                        <span className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
                          <Wifi className="w-3.5 h-3.5" />
                        </span>
                        Internet Broadband Service
                      </span>
                      <div className="flex items-center gap-2.5">
                        {data.internetSubscription ? (
                          <ServiceStatusLabelView isActive={data.internetSubscription.isActive} />
                        ) : (
                          <span className="text-xs font-medium text-slate-500">Not Subscribed</span>
                        )}
                        {user.role === 'OWNER' && data.internetSubscription && (
                          <button
                            type="button"
                            onClick={() =>
                              onRequestStatusChange('INTERNET', !data.internetSubscription!.isActive)
                            }
                            className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-lg border bg-white transition-colors ${
                              data.internetSubscription.isActive
                                ? 'text-amber-700 border-amber-300 hover:bg-amber-50'
                                : 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'
                            }`}
                          >
                            {data.internetSubscription.isActive ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                      </div>
                    </div>

                    {data.internetSubscription ? (
                      <div className="mt-4 space-y-3">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="rounded-lg bg-white border border-emerald-100 p-3">
                            <p className="text-[11px] font-medium text-slate-500">Monthly Bill</p>
                            <p className="text-base font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                              {formatINR(data.internetSubscription.monthlyCharge)}
                            </p>
                          </div>
                          <div className="rounded-lg bg-white border border-emerald-100 p-3">
                            <p className="text-[11px] font-medium text-slate-500">Outstanding</p>
                            <p className="text-base font-mono font-bold text-emerald-700 tabular-nums mt-0.5">
                              {formatINR(data.internetSubscription.outstanding)}
                            </p>
                            {(data.internetSubscription.pendingApprovalAmount ?? 0) > 0 && (
                              <p className="text-[10px] font-medium text-amber-700 mt-0.5">
                                -{formatINR(data.internetSubscription.pendingApprovalAmount)} awaiting approval
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-y-2 text-xs pt-1">
                          <div className="text-slate-500">Username / Plan</div>
                          <div className="font-mono text-slate-900 text-right">
                            {[
                              data.internetSubscription.broadbandUsername,
                              data.internetSubscription.planName,
                              data.internetSubscription.speed,
                            ]
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </div>
                          <div className="text-slate-500">Last Payment</div>
                          <div className="font-mono text-slate-700 text-right tabular-nums">
                            {data.internetSubscription.lastPaymentDate
                              ? `${formatDateDisplay(data.internetSubscription.lastPaymentDate)} (${formatINR(data.internetSubscription.lastPaymentAmount)})`
                              : '—'}
                          </div>
                          <div className="text-slate-500">Next Due (30d / 29d)</div>
                          <div className="text-slate-700 text-right font-medium">
                            <div>{formatDateDisplay(data.internetSubscription.nextDueDate)}</div>
                            {(data.internetSubscription.cycleDay !== undefined &&
                              data.internetSubscription.cycleDay !== null) && (
                              <div className="text-[11px] text-slate-500 font-normal">
                                Cycle Day {data.internetSubscription.cycleDay}
                                {data.internetSubscription.isDueTomorrow29 && ' · Due Tomorrow (29d)'}
                                {data.internetSubscription.isDueTomorrow30 && ' · Due Tomorrow (30d)'}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-4 text-xs text-slate-500">
                        No Internet Broadband subscription is linked to this customer account.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Sub-navigation Tabs for Billing, Payments, Status Audit & WhatsApp */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('bills')}
                    className={`min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 ${
                      activeSubTab === 'bills'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    Billing History ({filteredBills.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('payments')}
                    className={`min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 ${
                      activeSubTab === 'payments'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <IndianRupee className="w-3.5 h-3.5" />
                    Payment History ({filteredPayments.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('history')}
                    className={`min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 ${
                      activeSubTab === 'history'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <History className="w-3.5 h-3.5" />
                    Status History ({filteredStatusHistory.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('whatsapp')}
                    className={`min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 ${
                      activeSubTab === 'whatsapp'
                        ? 'bg-white text-emerald-800 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    WhatsApp Composer
                  </button>
                </div>

                {profileTab !== 'OVERVIEW' && activeSubTab !== 'whatsapp' && (
                  <span
                    className={`text-xs font-semibold ${
                      profileTab === 'CABLE' ? 'text-blue-700' : 'text-emerald-700'
                    }`}
                  >
                    Filtered to {profileTab === 'CABLE' ? 'Cable TV' : 'Internet Broadband'}
                  </span>
                )}
              </div>

              {/* Monthly Bills Tab */}
              {activeSubTab === 'bills' && (
                <div className="space-y-4">
                  {adjustingBillId && user.role === 'OWNER' && (
                    <form
                      onSubmit={handleAdjustBill}
                      className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-900">
                          Manual Bill Adjustment (Audited)
                        </span>
                        <button
                          type="button"
                          onClick={() => setAdjustingBillId(null)}
                          className="text-xs text-slate-500 hover:text-slate-900"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input
                          type="number"
                          step="0.01"
                          required
                          value={adjAmount}
                          onChange={(e) => setAdjAmount(e.target.value)}
                          placeholder="Amount (+ or - e.g. -50)"
                          className="px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                        />
                        <input
                          type="text"
                          required
                          value={adjReason}
                          onChange={(e) => setAdjReason(e.target.value)}
                          placeholder="Adjustment reason"
                          className="sm:col-span-2 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={adjSubmitting}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#091836] rounded-lg hover:bg-[#0f2552] disabled:opacity-60"
                      >
                        {adjSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        {adjSubmitting ? 'Saving...' : 'Apply Adjustment'}
                      </button>
                    </form>
                  )}

                  <div className="table-scroll overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                        <tr>
                          <th className="py-2.5 px-3 font-semibold">Month</th>
                          <th className="py-2.5 px-3 font-semibold">Service</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Base</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Adj.</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Total</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Paid</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Pending</th>
                          <th className="py-2.5 px-3 font-semibold">Status</th>
                          {user.role === 'OWNER' && <th className="py-2.5 px-3 font-semibold">Action</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredBills.map((b) => (
                          <tr key={b.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3 font-mono">{b.billingMonth}</td>
                            <td
                              className={`py-2.5 px-3 font-semibold ${
                                b.serviceType === 'CABLE' ? 'text-blue-700' : 'text-emerald-700'
                              }`}
                            >
                              {b.serviceType === 'CABLE' ? 'Cable TV' : 'Internet'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {formatINR(b.baseAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {formatINR(b.adjustmentAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                              {formatINR(b.totalAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {formatINR(b.paidAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                              {formatINR(Math.max(0, b.totalAmount - b.paidAmount))}
                            </td>
                            <td className="py-2.5 px-3 font-medium">
                              <PaymentStatusLabelView status={b.status as PaymentStatusLabel} />
                            </td>
                            {user.role === 'OWNER' && (
                              <td className="py-2.5 px-3">
                                <button
                                  type="button"
                                  onClick={() => setAdjustingBillId(b.id)}
                                  className="text-blue-700 hover:underline font-medium"
                                >
                                  Adjust
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                        {filteredBills.length === 0 && (
                          <tr>
                            <td colSpan={9} className="py-10 text-center text-slate-500">
                              <Receipt className="w-6 h-6 text-slate-300 mx-auto mb-1.5" />
                              No monthly bills found for this view.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Payment History Tab */}
              {activeSubTab === 'payments' && (
                <div className="table-scroll overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Date</th>
                        <th className="py-2.5 px-3 font-semibold">Receipt</th>
                        <th className="py-2.5 px-3 font-semibold">Service</th>
                        <th className="py-2.5 px-3 font-semibold">Method</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Prev Due</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Rem. Due</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-3 font-semibold">Receipt PDF</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPayments.map((p) => {
                        const prevDue =
                          (p.cablePrevOutstanding ?? 0) + (p.internetPrevOutstanding ?? 0);
                        const remDue =
                          (p.cableRemainingOutstanding ?? 0) +
                          (p.internetRemainingOutstanding ?? 0);
                        return (
                          <tr key={p.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {formatDateDisplay(p.paymentDate)}
                            </td>
                            <td className="py-2.5 px-3 font-mono">{p.receiptNumber}</td>
                            <td className="py-2.5 px-3 font-medium">{p.serviceSelection}</td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {p.method === 'UPI' && p.upiRecipient
                                ? `UPI (${p.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'})`
                                : p.method}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                              {formatINR(p.totalAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {p.approvalStatus === 'APPROVED' ? formatINR(prevDue) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {p.approvalStatus === 'APPROVED' ? formatINR(remDue) : '—'}
                            </td>
                            <td className="py-2.5 px-3">
                              <ApprovalStatusLabelView
                                status={p.approvalStatus}
                                notSubmitted={p.approvalStatus === 'PENDING_APPROVAL' && !p.handoverId}
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <button
                                type="button"
                                onClick={() => {
                                  generateReceiptPdf({
                                    ...p,
                                    customerCode: data.customerCode,
                                    customerName: data.name,
                                    customerMobile: data.mobile,
                                    customerArea: data.area,
                                    enteredByName:
                                      (p as unknown as { enteredBy?: { name: string } }).enteredBy?.name ??
                                      p.enteredByName ??
                                      'Staff',
                                    reviewedByName:
                                      (p as unknown as { reviewedBy?: { name: string } }).reviewedBy?.name ??
                                      p.reviewedByName ??
                                      null,
                                  });
                                  showToast({
                                    title: 'Receipt PDF generated',
                                    description: `Downloaded receipt ${p.receiptNumber}.`,
                                    variant: 'success',
                                  });
                                }}
                                className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                              >
                                <Download className="w-3.5 h-3.5" />
                                PDF
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredPayments.length === 0 && (
                        <tr>
                          <td colSpan={9} className="py-10 text-center text-slate-500">
                            <IndianRupee className="w-6 h-6 text-slate-300 mx-auto mb-1.5" />
                            No payments recorded for this view yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Service Status Change History Tab */}
              {activeSubTab === 'history' && (
                <div className="table-scroll overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Date &amp; Time</th>
                        <th className="py-2.5 px-3 font-semibold">Service</th>
                        <th className="py-2.5 px-3 font-semibold">Previous Status</th>
                        <th className="py-2.5 px-3 font-semibold">New Status</th>
                        <th className="py-2.5 px-3 font-semibold">Changed By</th>
                        <th className="py-2.5 px-3 font-semibold">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredStatusHistory.map((h) => (
                        <tr key={h.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 whitespace-nowrap font-mono text-slate-700">
                            {formatDateTimeIST(h.changedAt)}
                          </td>
                          <td
                            className={`py-2.5 px-3 font-semibold ${
                              h.serviceType === 'CABLE' ? 'text-blue-700' : 'text-emerald-700'
                            }`}
                          >
                            {h.serviceType === 'CABLE' ? 'Cable TV' : 'Internet'}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-600">
                            {h.previousStatus === 'ACTIVE' ? 'Active' : 'Deactive'}
                          </td>
                          <td className="py-2.5 px-3 font-semibold">
                            <span
                              className={
                                h.newStatus === 'ACTIVE' ? 'text-emerald-700' : 'text-slate-700'
                              }
                            >
                              {h.newStatus === 'ACTIVE' ? 'Active' : 'Deactive'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-800">{h.changedByName}</td>
                          <td className="py-2.5 px-3 text-slate-600">{h.reason || '—'}</td>
                        </tr>
                      ))}
                      {filteredStatusHistory.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-slate-500">
                            <History className="w-6 h-6 text-slate-300 mx-auto mb-1.5" />
                            No service status changes recorded for this view yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Manual WhatsApp Click-to-Chat Tab */}
              {activeSubTab === 'whatsapp' && (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                    Manual Click-to-Chat only. Generate an itemized bill or pick a template below, review or edit, then copy or open WhatsApp to send manually.
                  </div>

                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Choose Message Template
                      </label>
                      <select
                        value={selectedTplKey}
                        onChange={(e) => setSelectedTplKey(e.target.value)}
                        className="w-full sm:w-80 min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                      >
                        <option value="__ITEMIZED_BILL__">Itemized Monthly Bill (Cable + Internet)</option>
                        {templates.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (!data) return;
                        setSelectedTplKey('__ITEMIZED_BILL__');
                        setWaMessage(buildItemizedBillText(data));
                        showToast({
                          title: 'Itemized bill generated',
                          description: 'Ready to copy or send via WhatsApp.',
                          variant: 'success',
                        });
                      }}
                      className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 bg-[#091836] text-white text-xs font-semibold rounded-xl hover:bg-[#112a57] transition-colors"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      Generate Bill for WhatsApp
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Message Preview (Editable before opening WhatsApp)
                    </label>
                    <textarea
                      rows={8}
                      value={waMessage}
                      onChange={(e) => setWaMessage(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl font-mono"
                    />
                  </div>

                  {quickWhatsapp && (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs text-slate-500">
                        Recipient: <strong>{quickWhatsapp.targetPhoneLabel}</strong>
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(waMessage);
                              setCopiedBill(true);
                              showToast({
                                title: 'Bill message copied',
                                variant: 'success',
                              });
                              setTimeout(() => setCopiedBill(false), 2000);
                            } catch {
                              showToast({
                                title: 'Select text to copy',
                                variant: 'info',
                              });
                            }
                          }}
                          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 text-slate-800 text-sm font-semibold rounded-xl hover:bg-slate-50 transition-colors"
                        >
                          {copiedBill ? (
                            <Check className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                          {copiedBill ? 'Copied' : 'Copy Bill'}
                        </button>
                        <a
                          href={quickWhatsapp.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-xl hover:bg-emerald-700 transition-colors"
                        >
                          <ExternalLink className="w-4 h-4" />
                          Open in WhatsApp
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
