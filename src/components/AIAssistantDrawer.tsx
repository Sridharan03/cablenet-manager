import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Download,
  IndianRupee,
  Loader2,
  MessageCircle,
  Search,
  Send,
  Sparkles,
  Tv,
  Users,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  BUSINESS_WHATSAPP_NUMBER,
  buildWhatsappClickToChatUrl,
  formatDateDisplay,
  formatDateTimeIST,
  formatINR,
  getCurrentMonthISTClient,
  getTodayISTClient,
} from '../lib/format.ts';
import {
  generateCollectionsPdf,
  generateCustomerStatementPdf,
  generateCustomersPdf,
  generateServiceDuesPdf,
} from '../lib/pdf.ts';
import type {
  AuthUser,
  CustomerRecord,
  DailyHandoverRecord,
  MonthlyBillRecord,
  PaymentRecord,
} from '../lib/types.ts';
import type { NavTab } from './Layout.tsx';
import type { StatusChangeTarget } from './modals/StatusChangeModal.tsx';

interface AssistantInsights {
  todayStr: string;
  currentMonth: string;
  businessWhatsapp: string;
  totals: {
    totalCustomers: number;
    cableCustomers: number;
    cableActive: number;
    internetCustomers: number;
    internetActive: number;
    unpaidCustomersCount: number;
    overdueCustomersCount: number;
    cablePendingTotal: number;
    internetPendingTotal: number;
    combinedPendingTotal: number;
    todaysTotal: number;
    todaysCable: number;
    todaysInternet: number;
    todaysCash: number;
    todaysUpi: number;
    todaysPaymentCount: number;
    pendingHandoversCount: number;
    monthBilledCable: number;
    monthBilledInternet: number;
    monthBilledTotal: number;
    monthCollectedCable: number;
    monthCollectedInternet: number;
    monthCollectedTotal: number;
    monthPendingApprovalTotal: number;
  };
  duplicateCustomerGroups: Array<{
    reason: string;
    customers: Array<{ id: string; code: string; name: string; mobile: string | null }>;
  }>;
  missingInfoCustomers: Array<{
    id: string;
    customerCode: string;
    name: string;
    missing: string[];
  }>;
  billingDiscrepancies: Array<{
    customerId: string;
    customerCode: string;
    name: string;
    issue: string;
  }>;
  duplicatePayments: Array<{
    customerCode: string;
    customerName: string;
    date: string;
    amount: number;
    count: number;
    receipts: string[];
  }>;
  failedOrFlaggedPayments: Array<{
    receiptNumber: string;
    customerName: string;
    customerCode: string;
    amount: number;
    status: string;
    date: string;
    reason: string;
  }>;
  pendingHandovers: Array<{
    id: string;
    workerName: string;
    collectionDate: string;
    totalCollected: number;
    paymentCount: number;
  }>;
  unpaidTop20: Array<{
    id: string;
    customerCode: string;
    name: string;
    mobile: string | null;
    area: string | null;
    cableOutstanding: number;
    internetOutstanding: number;
    totalOutstanding: number;
    overdueMonths: string[];
  }>;
  overdueTop20: Array<{
    id: string;
    customerCode: string;
    name: string;
    mobile: string | null;
    area: string | null;
    cableOutstanding: number;
    internetOutstanding: number;
    totalOutstanding: number;
    overdueMonths: string[];
  }>;
  dueForReminders: Array<{
    id: string;
    customerCode: string;
    name: string;
    mobile: string | null;
    cableOutstanding: number;
    internetOutstanding: number;
    totalOutstanding: number;
  }>;
  dailyTrends: Array<{
    date: string;
    total: number;
    cable: number;
    internet: number;
    count: number;
  }>;
  systemHealth: {
    dbConnected: boolean;
    latestBackup: {
      type: string;
      status: string;
      createdAt: string;
      customerCount: number;
      paymentCount: number;
    } | null;
    recentErrors: Array<{ message: string; checkedAt: string }>;
    suspiciousChanges: Array<{
      action: string;
      summary: string;
      actorName: string;
      createdAt: string;
    }>;
  } | null;
}

interface SuggestedCustomer {
  id: string;
  customerCode: string;
  name: string;
  mobile: string | null;
  totalOutstanding: number;
  cableOutstanding: number;
  internetOutstanding: number;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  suggestedCustomers?: SuggestedCustomer[];
}

type CategoryId =
  | 'menu'
  | 'customers'
  | 'billing'
  | 'payments'
  | 'reports'
  | 'whatsapp'
  | 'system'
  | 'search_picker'
  | 'pdf_hub'
  | 'whatsapp_hub'
  | 'structured_view'
  | 'chat';

type PickerPurpose = 'profile' | 'edit' | 'status' | 'balance' | 'statement' | 'wa_reminder' | 'wa_confirm';

interface StructuredResult {
  title: string;
  subtitle?: string;
  kind:
    | 'dup_customers'
    | 'missing_info'
    | 'discrepancies'
    | 'dup_payments'
    | 'failed_payments'
    | 'overdue'
    | 'highest_pending'
    | 'reminders'
    | 'db_health'
    | 'backup'
    | 'errors'
    | 'suspicious';
}

interface AIAssistantDrawerProps {
  open: boolean;
  user: AuthUser;
  customers: CustomerRecord[];
  payments: PaymentRecord[];
  bills: MonthlyBillRecord[];
  handovers: DailyHandoverRecord[];
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onSelectCustomer: (customerId: string) => void;
  onAddCustomer: () => void;
  onEditCustomer: (customer: CustomerRecord) => void;
  onRequestStatusChange: (target: StatusChangeTarget) => void;
}

function renderFormattedText(text: string) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-slate-800">
      {lines.map((raw, idx) => {
        const line = raw.trim();
        if (!line) return <div key={idx} className="h-1" />;

        const renderInline = (content: string) => {
          const parts = content.split(/(\*\*[^*]+\*\*)/g);
          return parts.map((p, i) =>
            p.startsWith('**') && p.endsWith('**') ? (
              <strong key={i} className="font-semibold text-slate-950">
                {p.slice(2, -2)}
              </strong>
            ) : (
              <React.Fragment key={i}>{p}</React.Fragment>
            ),
          );
        };

        if (line.startsWith('### ') || line.startsWith('## ') || line.startsWith('# ')) {
          return (
            <h4 key={idx} className="text-xs font-extrabold uppercase tracking-wide text-[#0b234d] pt-1.5">
              {renderInline(line.replace(/^#+\s*/, ''))}
            </h4>
          );
        }

        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
              <span className="flex-1">{renderInline(line.slice(2))}</span>
            </div>
          );
        }

        return <p key={idx}>{renderInline(line)}</p>;
      })}
    </div>
  );
}

export function AIAssistantDrawer({
  open,
  user,
  customers,
  payments,
  bills,
  handovers,
  onClose,
  onNavigate,
  onSelectCustomer,
  onAddCustomer,
  onEditCustomer,
  onRequestStatusChange,
}: AIAssistantDrawerProps) {
  const isOwner = user.role === 'OWNER';
  const [view, setView] = useState<CategoryId>('menu');
  const [insights, setInsights] = useState<AssistantInsights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [asking, setAsking] = useState(false);

  const [pickerPurpose, setPickerPurpose] = useState<PickerPurpose>('profile');
  const [pickerQuery, setPickerQuery] = useState('');
  const [structured, setStructured] = useState<StructuredResult | null>(null);
  const [waCustomer, setWaCustomer] = useState<CustomerRecord | null>(null);
  const [waText, setWaText] = useState('');
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);

  const loadInsights = useCallback(async () => {
    setInsightsLoading(true);
    setInsightsError(null);
    try {
      const data = await apiRequest<AssistantInsights>('/api/assistant/insights');
      setInsights(data);
    } catch (err) {
      setInsightsError(err instanceof Error ? err.message : 'Unable to load live data.');
    } finally {
      setInsightsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      loadInsights();
    }
  }, [open, loadInsights]);

  const askAI = useCallback(
    async (prompt: string, category?: string, customerId?: string) => {
      const trimmed = prompt.trim();
      if (!trimmed || asking) return;
      setView('chat');
      const userMsgId = `u-${Date.now()}`;
      setMessages((prev) => [...prev, { id: userMsgId, role: 'user', text: trimmed }]);
      setInput('');
      setAsking(true);
      try {
        const res = await apiRequest<{ reply: string; suggestedCustomers?: SuggestedCustomer[] }>(
          '/api/assistant/ask',
          {
            method: 'POST',
            body: JSON.stringify({ message: trimmed, category, customerId }),
          },
        );
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: res.reply,
            suggestedCustomers: res.suggestedCustomers,
          },
        ]);
      } catch (err) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'error',
            text: err instanceof Error ? err.message : 'Unable to reach AI Assistant.',
          },
        ]);
      } finally {
        setAsking(false);
      }
    },
    [asking],
  );

  const openPicker = (purpose: PickerPurpose) => {
    setPickerPurpose(purpose);
    setPickerQuery('');
    setView('search_picker');
  };

  const openStructured = (result: StructuredResult) => {
    setStructured(result);
    setView('structured_view');
    if (!insights) {
      loadInsights();
    }
  };

  const handleDownloadStatement = async (customer: CustomerRecord) => {
    setPdfBusyId(customer.id);
    try {
      const detail = await apiRequest<{
        customerCode: string;
        name: string;
        mobile: string | null;
        area: string | null;
        cableSubscription: { stbNumber: string | null; monthlyCharge: number | null; outstanding: number } | null;
        internetSubscription: { broadbandUsername: string | null; planName: string | null; monthlyCharge: number | null; outstanding: number } | null;
        monthlyBills: Array<{
          serviceType: string;
          billingMonth: string;
          totalAmount: number;
          paidAmount: number;
          status: string;
        }>;
        payments: Array<{
          receiptNumber: string;
          paymentDate: string;
          serviceSelection: string;
          method: string;
          totalAmount: number;
          approvalStatus: string;
        }>;
      }>(`/api/customers/${customer.id}`);
      generateCustomerStatementPdf(detail);
    } finally {
      setPdfBusyId(null);
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const list = !q
      ? customers
      : customers.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.customerCode.toLowerCase().includes(q) ||
            (c.mobile ?? '').toLowerCase().includes(q) ||
            (c.area ?? '').toLowerCase().includes(q) ||
            (c.cable?.stbNumber ?? '').toLowerCase().includes(q) ||
            (c.internet?.broadbandUsername ?? '').toLowerCase().includes(q),
        );
    return list.slice(0, 25);
  }, [customers, pickerQuery]);

  const handlePickCustomer = (c: CustomerRecord) => {
    switch (pickerPurpose) {
      case 'profile':
        onClose();
        onSelectCustomer(c.id);
        break;
      case 'edit':
        if (isOwner) {
          onClose();
          onEditCustomer(c);
        }
        break;
      case 'status':
        if (isOwner) {
          const svc: 'CABLE' | 'INTERNET' = c.cable ? 'CABLE' : 'INTERNET';
          const isActive = svc === 'CABLE' ? Boolean(c.cable?.isActive) : Boolean(c.internet?.isActive);
          onClose();
          onRequestStatusChange({ customer: c, serviceType: svc, targetActive: !isActive });
        }
        break;
      case 'balance':
        askAI(
          `Explain the exact balance, unpaid months, and recent approved/pending payments for ${c.name} (${c.customerCode}).`,
          'billing',
          c.id,
        );
        break;
      case 'statement':
        handleDownloadStatement(c);
        break;
      case 'wa_reminder': {
        setWaCustomer(c);
        const parts: string[] = [];
        if (c.cable && c.cable.outstanding > 0) parts.push(`Cable TV: ${formatINR(c.cable.outstanding)}`);
        if (c.internet && c.internet.outstanding > 0)
          parts.push(`Internet: ${formatINR(c.internet.outstanding)}`);
        const breakdown = parts.length > 0 ? ` (${parts.join(', ')})` : '';
        setWaText(
          `Hello ${c.name} (${c.customerCode}), your pending balance is ${formatINR(
            c.combinedOutstanding,
          )}${breakdown}. Kindly arrange payment at your earliest convenience. Support WhatsApp: ${BUSINESS_WHATSAPP_NUMBER}. Thank you!`,
        );
        setView('whatsapp_hub');
        break;
      }
      case 'wa_confirm': {
        setWaCustomer(c);
        const lastPay = payments.find((p) => p.customerId === c.id);
        setWaText(
          lastPay
            ? `Hello ${c.name} (${c.customerCode}), thank you! We received your payment of ${formatINR(
                lastPay.totalAmount,
              )} on ${formatDateDisplay(lastPay.paymentDate)} (Receipt: ${lastPay.receiptNumber}). Remaining balance: ${formatINR(
                c.combinedOutstanding,
              )}. Support: ${BUSINESS_WHATSAPP_NUMBER}.`
            : `Hello ${c.name} (${c.customerCode}), thank you for your recent payment. Your current pending balance is ${formatINR(
                c.combinedOutstanding,
              )}. Support: ${BUSINESS_WHATSAPP_NUMBER}.`,
        );
        setView('whatsapp_hub');
        break;
      }
    }
  };

  if (!open) return null;

  const pickerTitles: Record<PickerPurpose, string> = {
    profile: 'Search Customer Profile',
    edit: 'Select Customer to Update',
    status: 'Activate / Deactivate Service',
    balance: 'Explain Customer Balance',
    statement: 'Download Customer PDF Statement',
    wa_reminder: 'Prepare Payment Reminder',
    wa_confirm: 'Prepare Payment Confirmation',
  };

  const categories = [
    {
      id: 'customers' as CategoryId,
      title: '1. Customer Management',
      subtitle: 'Search, profiles, duplicates & service controls',
      icon: Users,
      tone: 'bg-blue-50 text-blue-700 border-blue-200',
    },
    {
      id: 'billing' as CategoryId,
      title: '2. Billing and Pending Dues',
      subtitle: 'Unpaid, overdue, balances & discrepancies',
      icon: IndianRupee,
      tone: 'bg-rose-50 text-rose-700 border-rose-200',
    },
    {
      id: 'payments' as CategoryId,
      title: '3. Payment and Collection',
      subtitle: "Today's total, Cash/UPI, approvals & duplicates",
      icon: Wallet,
      tone: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    },
    {
      id: 'reports' as CategoryId,
      title: '4. Reports & Business Analysis',
      subtitle: 'Monthly summaries, trends, comparisons & PDFs',
      icon: BarChart3,
      tone: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    },
    {
      id: 'whatsapp' as CategoryId,
      title: '5. WhatsApp Assistance',
      subtitle: 'Draft reminders & open WhatsApp manually',
      icon: MessageCircle,
      tone: 'bg-green-50 text-green-700 border-green-200',
    },
    {
      id: 'system' as CategoryId,
      title: '6. System Monitoring',
      subtitle: 'DB health, failed payments, backups & audits',
      icon: Activity,
      tone: 'bg-amber-50 text-amber-800 border-amber-200',
    },
  ];

  const OptionButton = ({
    label,
    desc,
    onClick,
    badge,
    disabled,
  }: {
    label: string;
    desc?: string;
    onClick: () => void;
    badge?: string;
    disabled?: boolean;
  }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="w-full text-left p-3.5 rounded-xl bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50/40 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-between gap-3"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-semibold text-slate-900">{label}</span>
          {badge && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600">
              {badge}
            </span>
          )}
        </div>
        {desc && <p className="text-xs text-slate-500 mt-0.5">{desc}</p>}
      </div>
      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px]">
      <div
        className="flex-1"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        aria-label="AI Assistant"
        className="relative w-full max-w-lg bg-slate-50 h-full shadow-2xl border-l border-slate-200 flex flex-col"
      >
        {/* Top Header */}
        <div className="px-4 py-3.5 bg-gradient-to-r from-[#091836] to-[#122e66] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {view !== 'menu' && (
              <button
                type="button"
                onClick={() => setView('menu')}
                aria-label="Back to AI Assistant menu"
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shadow-sm shrink-0">
              <Sparkles className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-display font-bold truncate leading-tight">
                AI Assistant
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {user.role === 'OWNER' ? 'Owner Mode' : 'Worker Mode'} · Live PostgreSQL Insights
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Assistant"
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {view === 'menu' && (
            <>
              <div className="p-3.5 rounded-xl bg-white border border-blue-100 shadow-xs">
                <p className="text-xs font-semibold text-[#0b234d]">
                  Click any category below or ask a question directly
                </p>
                {insights && (
                  <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <p className="text-[10px] text-slate-500 font-medium">Today</p>
                      <p className="text-xs font-mono font-bold text-emerald-700">
                        {formatINR(insights.totals.todaysTotal)}
                      </p>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <p className="text-[10px] text-slate-500 font-medium">Pending</p>
                      <p className="text-xs font-mono font-bold text-rose-700">
                        {formatINR(insights.totals.combinedPendingTotal)}
                      </p>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <p className="text-[10px] text-slate-500 font-medium">Unpaid</p>
                      <p className="text-xs font-mono font-bold text-slate-900">
                        {insights.totals.unpaidCustomersCount}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                {categories.map((cat) => {
                  const Icon = cat.icon;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setView(cat.id)}
                      className="w-full text-left p-3.5 rounded-2xl bg-white border border-slate-200/90 hover:border-blue-300 hover:shadow-sm transition-all flex items-center gap-3"
                    >
                      <span
                        className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${cat.tone}`}
                      >
                        <Icon className="w-5 h-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-slate-900">{cat.title}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{cat.subtitle}</p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>
                  );
                })}
              </div>

              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setView('chat')}
                  className="w-full py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-bold hover:bg-blue-100"
                >
                  Return to Current Chat ({messages.length})
                </button>
              )}
            </>
          )}

          {view === 'customers' && (
            <div className="space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-900">1. Customer Management</h3>
              <OptionButton
                label="Search customers by name, number or code"
                desc="Instant search across all customer records"
                onClick={() => openPicker('profile')}
              />
              <OptionButton
                label="View complete customer profiles"
                desc="Billing history, pending invoices & payments"
                onClick={() => openPicker('profile')}
              />
              <OptionButton
                label="Add new customer"
                desc={isOwner ? 'Open the new customer form' : 'Owner access required'}
                badge={isOwner ? undefined : 'Owner Only'}
                disabled={!isOwner}
                onClick={() => {
                  onClose();
                  onAddCustomer();
                }}
              />
              <OptionButton
                label="Update customer details"
                desc={isOwner ? 'Pick a customer to edit profile & plans' : 'Owner access required'}
                badge={isOwner ? undefined : 'Owner Only'}
                disabled={!isOwner}
                onClick={() => openPicker('edit')}
              />
              <OptionButton
                label="Activate or deactivate services with confirmation"
                desc={isOwner ? 'Toggle Cable TV or Internet status safely' : 'Owner access required'}
                badge={isOwner ? undefined : 'Owner Only'}
                disabled={!isOwner}
                onClick={() => openPicker('status')}
              />
              <OptionButton
                label="Find duplicate customer records"
                desc="Detect matching mobile, STB number or name/area"
                badge={
                  insights ? `${insights.duplicateCustomerGroups.length} found` : undefined
                }
                onClick={() =>
                  openStructured({
                    title: 'Duplicate Customer Records',
                    subtitle: 'Detected by matching mobile, STB number, or name + area',
                    kind: 'dup_customers',
                  })
                }
              />
            </div>
          )}

          {view === 'billing' && (
            <div className="space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-900">2. Billing and Pending Dues</h3>
              <OptionButton
                label="Show all unpaid customers"
                desc="Open the full Pending Customers page"
                badge={insights ? `${insights.totals.unpaidCustomersCount} unpaid` : undefined}
                onClick={() => {
                  onClose();
                  onNavigate('pending');
                }}
              />
              <OptionButton
                label="Calculate Cable and Internet outstanding amounts"
                desc="Live confirmed dues breakdown with AI explanation"
                onClick={() =>
                  askAI(
                    'Calculate and break down current Cable TV and Internet Broadband outstanding amounts, including pending customer counts and combined total.',
                    'billing',
                  )
                }
              />
              <OptionButton
                label="Find customers with overdue bills"
                desc="View all customers with overdue invoices"
                badge={insights ? `${insights.totals.overdueCustomersCount} overdue` : undefined}
                onClick={() =>
                  openStructured({
                    title: 'Overdue Customers',
                    subtitle: 'Customers with unpaid past-due bills',
                    kind: 'overdue',
                  })
                }
              />
              <OptionButton
                label="Explain individual customer balances"
                desc="Pick any customer for an AI-explained ledger breakdown"
                onClick={() => openPicker('balance')}
              />
              <OptionButton
                label="Show monthly billing and collection summaries"
                desc="Current month billed vs confirmed collected vs awaiting approval"
                onClick={() =>
                  askAI(
                    'Give me a concise monthly billing and collection summary comparing Cable TV, Internet Broadband, and combined totals.',
                    'billing',
                  )
                }
              />
              <OptionButton
                label="Identify billing discrepancies"
                desc="Check overpaid bills, fee mismatches & inactive unpaid bills"
                badge={
                  insights ? `${insights.billingDiscrepancies.length} flags` : undefined
                }
                onClick={() =>
                  openStructured({
                    title: 'Billing Discrepancies',
                    subtitle: 'Automatic check across bills and active subscription rates',
                    kind: 'discrepancies',
                  })
                }
              />
            </div>
          )}

          {view === 'payments' && (
            <div className="space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-900">
                3. Payment and Collection Management
              </h3>
              <OptionButton
                label="Show today's collection"
                desc="Live total for today with Cable, Internet, Cash & UPI"
                badge={insights ? formatINR(insights.totals.todaysTotal) : undefined}
                onClick={() =>
                  askAI(
                    "Show today's collection summary with total amount, payment count, Cable TV, Internet, Cash, and UPI.",
                    'payments',
                  )
                }
              />
              <OptionButton
                label="Display Cable and Internet collections separately"
                desc="Separate today & this month totals per service"
                onClick={() =>
                  askAI(
                    'Display Cable TV and Internet Broadband collections separately for today and the current month.',
                    'payments',
                  )
                }
              />
              <OptionButton
                label="Show Cash and UPI totals"
                desc="Today's Cash vs UPI payment breakdown"
                onClick={() =>
                  askAI(
                    "Show today's Cash and UPI totals separately along with the combined collection total.",
                    'payments',
                  )
                }
              />
              <OptionButton
                label="Find pending payment approvals"
                desc={
                  isOwner
                    ? 'Open the consolidated Daily Collection Approval screen'
                    : 'View your submitted daily collections awaiting approval'
                }
                badge={
                  insights ? `${insights.totals.pendingHandoversCount} batches` : undefined
                }
                onClick={() => {
                  onClose();
                  onNavigate(isOwner ? 'approvals' : 'handover');
                }}
              />
              <OptionButton
                label="Prepare daily collection summaries"
                desc="Generate a clean ready-to-share daily collection message"
                onClick={() =>
                  askAI(
                    "Prepare a clean, formatted daily collection summary message for today including date, total collection, Cable total, Internet total, Cash total, UPI total, and pending batches.",
                    'payments',
                  )
                }
              />
              <OptionButton
                label="Identify duplicate payment entries"
                desc="Spot same customer + same amount + same date entries"
                badge={insights ? `${insights.duplicatePayments.length} found` : undefined}
                onClick={() =>
                  openStructured({
                    title: 'Duplicate Payment Entries',
                    subtitle: 'Potential duplicate entries (same customer, date, and amount)',
                    kind: 'dup_payments',
                  })
                }
              />
            </div>
          )}

          {view === 'reports' && (
            <div className="space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-900">
                4. Reports and Business Analysis
              </h3>
              <OptionButton
                label="Generate monthly performance summaries"
                desc="AI executive summary for the current month"
                onClick={() =>
                  askAI(
                    'Generate a concise monthly performance summary covering collection percentage, Cable TV vs Internet performance, pending dues, and key recommendations.',
                    'reports',
                  )
                }
              />
              <OptionButton
                label="Compare Cable and Internet revenue"
                desc="Side-by-side revenue, collection rate & pending comparison"
                onClick={() =>
                  askAI(
                    'Compare Cable TV vs Internet Broadband revenue, billed amounts, collected amounts, pending balances, and active customer counts.',
                    'reports',
                  )
                }
              />
              <OptionButton
                label="Find the highest pending customers"
                desc="Top unpaid accounts sorted by highest balance"
                onClick={() =>
                  openStructured({
                    title: 'Highest Pending Customers',
                    subtitle: 'Sorted from highest confirmed pending balance',
                    kind: 'highest_pending',
                  })
                }
              />
              <OptionButton
                label="Show daily collection trends"
                desc="Analyze daily collections over the last 14 days"
                onClick={() =>
                  askAI(
                    'Summarize the daily collection trends from the last 14 days, highlighting strongest and weakest days.',
                    'reports',
                  )
                }
              />
              <OptionButton
                label="Generate customer statements and PDF reports"
                desc="Download Customer Statement, Collections & Dues PDFs"
                onClick={() => setView('pdf_hub')}
              />
              <OptionButton
                label="Explain why monthly totals differ"
                desc="Clarify Billed vs Approved vs Pending Approval vs Carried Forward"
                onClick={() =>
                  askAI(
                    'Explain clearly why the monthly billed total, monthly confirmed collected total, awaiting approval total, and total pending balance differ right now using the exact current numbers.',
                    'reports',
                  )
                }
              />
            </div>
          )}

          {view === 'whatsapp' && (
            <div className="space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-900">5. WhatsApp Assistance</h3>
              <div className="p-3 rounded-xl bg-green-50 border border-green-200 text-xs text-green-900">
                Manual sending workflow preserved via business WhatsApp number{' '}
                <strong className="font-mono">{BUSINESS_WHATSAPP_NUMBER}</strong>. Messages always open in WhatsApp for review before sending.
              </div>
              <OptionButton
                label="Prepare payment reminder messages"
                desc="Pick a customer to draft & open a reminder in WhatsApp"
                onClick={() => openPicker('wa_reminder')}
              />
              <OptionButton
                label="Prepare payment confirmation messages"
                desc="Pick a customer to draft a payment receipt confirmation"
                onClick={() => openPicker('wa_confirm')}
              />
              <OptionButton
                label="Find customers due for reminders"
                desc="Overdue and due-soon customers with 1-click WhatsApp links"
                badge={insights ? `${insights.dueForReminders.length} due` : undefined}
                onClick={() =>
                  openStructured({
                    title: 'Customers Due for Reminders',
                    subtitle: 'Overdue or due within 3 days — click WhatsApp to review & send',
                    kind: 'reminders',
                  })
                }
              />
              <OptionButton
                label="Open WhatsApp with prefilled customer messages"
                desc="Select customer, edit message, and launch WhatsApp manually"
                onClick={() => openPicker('wa_reminder')}
              />
            </div>
          )}

          {view === 'system' && (
            <div className="space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-900">6. System Monitoring</h3>
              <OptionButton
                label="Check database connectivity"
                desc="Verify live PostgreSQL connection & record counts"
                onClick={() =>
                  openStructured({
                    title: 'Database Connectivity',
                    subtitle: 'Live PostgreSQL health status',
                    kind: 'db_health',
                  })
                }
              />
              <OptionButton
                label="Monitor failed payment operations"
                desc="View rejected, reversed & correction-requested entries"
                badge={
                  insights ? `${insights.failedOrFlaggedPayments.length} flagged` : undefined
                }
                onClick={() =>
                  openStructured({
                    title: 'Failed / Flagged Payment Operations',
                    subtitle: 'Rejected, reversed, or correction-requested payments',
                    kind: 'failed_payments',
                  })
                }
              />
              <OptionButton
                label="Find application errors"
                desc={isOwner ? 'Inspect database health check error logs' : 'Owner access required'}
                badge={isOwner ? undefined : 'Owner Only'}
                disabled={!isOwner}
                onClick={() =>
                  openStructured({
                    title: 'Application & DB Error Logs',
                    subtitle: 'Recent non-connected health checks',
                    kind: 'errors',
                  })
                }
              />
              <OptionButton
                label="Check backup status"
                desc={isOwner ? 'View latest verified PostgreSQL backup snapshot' : 'Owner access required'}
                badge={isOwner ? undefined : 'Owner Only'}
                disabled={!isOwner}
                onClick={() =>
                  openStructured({
                    title: 'Backup Status',
                    subtitle: 'Latest verified database snapshot',
                    kind: 'backup',
                  })
                }
              />
              <OptionButton
                label="Identify missing customer information"
                desc="Missing mobile numbers, areas, monthly fees or STB numbers"
                badge={
                  insights ? `${insights.missingInfoCustomers.length} records` : undefined
                }
                onClick={() =>
                  openStructured({
                    title: 'Missing Customer Information',
                    subtitle: 'Records needing mobile, area, fee, or STB updates',
                    kind: 'missing_info',
                  })
                }
              />
              <OptionButton
                label="Report suspicious changes"
                desc={isOwner ? 'Audit log for deletions, reversals & deactivations' : 'Owner access required'}
                badge={isOwner ? undefined : 'Owner Only'}
                disabled={!isOwner}
                onClick={() =>
                  openStructured({
                    title: 'Sensitive / Suspicious Changes',
                    subtitle: 'Recent deletions, reversals, rejections, adjustments & deactivations',
                    kind: 'suspicious',
                  })
                }
              />
            </div>
          )}

          {view === 'pdf_hub' && (
            <div className="space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-900">PDF Reports & Statements</h3>
              <OptionButton
                label="Customer Statement PDF"
                desc="Pick any customer to download full billing & payment statement"
                onClick={() => openPicker('statement')}
              />
              <OptionButton
                label="Today's Collections PDF"
                desc="Download approved daily collection report"
                onClick={() => {
                  const today = getTodayISTClient();
                  generateCollectionsPdf(
                    'DAILY',
                    today,
                    payments.filter((p) => p.paymentDate === today),
                    handovers.filter((h) => h.collectionDate === today),
                  );
                }}
              />
              <OptionButton
                label="Monthly Collections PDF"
                desc="Day-by-day summary for current month"
                onClick={() => {
                  const month = getCurrentMonthISTClient();
                  generateCollectionsPdf(
                    'MONTHLY',
                    month,
                    payments.filter((p) => p.paymentDate.startsWith(month)),
                    handovers.filter((h) => h.collectionDate.startsWith(month)),
                  );
                }}
              />
              <OptionButton
                label="Cable TV Dues PDF"
                desc="All Cable TV subscriptions and unpaid invoices"
                onClick={() => generateServiceDuesPdf('CABLE', customers, bills)}
              />
              <OptionButton
                label="Internet Broadband Dues PDF"
                desc="All Internet subscriptions and unpaid invoices"
                onClick={() => generateServiceDuesPdf('INTERNET', customers, bills)}
              />
              <OptionButton
                label="Complete Customer Directory PDF"
                desc="Download full customer list with service statuses"
                onClick={() => generateCustomersPdf(customers)}
              />
            </div>
          )}

          {view === 'search_picker' && (
            <div className="space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">{pickerTitles[pickerPurpose]}</h3>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  autoFocus
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Type name, code, mobile, STB or area..."
                  className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-blue-400"
                />
              </div>

              <div className="space-y-2">
                {filteredCustomers.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">No matching customers found.</p>
                ) : (
                  filteredCustomers.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      disabled={pdfBusyId === c.id}
                      onClick={() => handlePickCustomer(c)}
                      className="w-full text-left p-3 rounded-xl bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50/40 transition-colors flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-500">
                            {c.customerCode}
                          </span>
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {c.name}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5 truncate">
                          {c.mobile || 'No mobile'} · {c.area || 'No area'}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        {pdfBusyId === c.id ? (
                          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                        ) : (
                          <>
                            <p className="text-xs font-mono font-bold text-rose-700">
                              {formatINR(c.combinedOutstanding)}
                            </p>
                            {pickerPurpose === 'statement' && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-700">
                                <Download className="w-3 h-3" /> PDF
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {view === 'whatsapp_hub' && waCustomer && (
            <div className="space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">Prefilled WhatsApp Message</h3>
              <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900">{waCustomer.name}</p>
                    <p className="text-xs text-slate-500">
                      {waCustomer.customerCode} · {waCustomer.mobile || `Business fallback: ${BUSINESS_WHATSAPP_NUMBER}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openPicker('wa_reminder')}
                    className="text-xs font-semibold text-blue-700 hover:underline"
                  >
                    Change
                  </button>
                </div>

                <textarea
                  rows={5}
                  value={waText}
                  onChange={(e) => setWaText(e.target.value)}
                  className="w-full p-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-green-400"
                />

                <div className="flex flex-col sm:flex-row gap-2">
                  <a
                    href={buildWhatsappClickToChatUrl(waCustomer.mobile, waText).url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 transition-colors"
                  >
                    <MessageCircle className="w-4 h-4" />
                    Open WhatsApp (Manual Send)
                  </a>
                  <button
                    type="button"
                    onClick={() =>
                      askAI(
                        `Improve this WhatsApp message for ${waCustomer.name} (${waCustomer.customerCode}) so it is polite, concise, and clear. Keep business WhatsApp number ${BUSINESS_WHATSAPP_NUMBER}: ${waText}`,
                        'whatsapp',
                        waCustomer.id,
                      )
                    }
                    className="min-h-[42px] px-3.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-bold hover:bg-blue-100"
                  >
                    Polish with AI
                  </button>
                </div>
              </div>
            </div>
          )}

          {view === 'structured_view' && structured && (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">{structured.title}</h3>
                  {structured.subtitle && (
                    <p className="text-xs text-slate-500 mt-0.5">{structured.subtitle}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    askAI(
                      `Analyze and summarize the following report from my database: ${structured.title}. Provide clear actionable next steps.`,
                      structured.kind,
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-bold hover:bg-blue-700 shrink-0 inline-flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3" /> Ask AI
                </button>
              </div>

              {insightsLoading && !insights ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" /> Checking PostgreSQL...
                </div>
              ) : insightsError ? (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {insightsError}
                </div>
              ) : insights ? (
                <div className="space-y-2">
                  {structured.kind === 'dup_customers' &&
                    (insights.duplicateCustomerGroups.length === 0 ? (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" /> No duplicate customer records detected.
                      </div>
                    ) : (
                      insights.duplicateCustomerGroups.map((g, i) => (
                        <div key={i} className="p-3 rounded-xl bg-white border border-amber-200 space-y-1.5">
                          <p className="text-xs font-bold text-amber-800">{g.reason}</p>
                          <div className="space-y-1">
                            {g.customers.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onSelectCustomer(c.id);
                                }}
                                className="w-full text-left px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-blue-50 text-xs flex items-center justify-between"
                              >
                                <span className="font-medium text-slate-900">
                                  {c.code} · {c.name}
                                </span>
                                <span className="font-mono text-slate-500">{c.mobile || '—'}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))
                    ))}

                  {structured.kind === 'missing_info' &&
                    (insights.missingInfoCustomers.length === 0 ? (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" /> All customer records have complete details.
                      </div>
                    ) : (
                      insights.missingInfoCustomers.slice(0, 30).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectCustomer(c.id);
                          }}
                          className="w-full text-left p-3 rounded-xl bg-white border border-slate-200 hover:border-blue-300"
                        >
                          <p className="text-xs font-bold text-slate-900">
                            {c.customerCode} · {c.name}
                          </p>
                          <p className="text-[11px] text-amber-700 mt-0.5">
                            Missing: {c.missing.join(', ')}
                          </p>
                        </button>
                      ))
                    ))}

                  {structured.kind === 'discrepancies' &&
                    (insights.billingDiscrepancies.length === 0 ? (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" /> No billing discrepancies found.
                      </div>
                    ) : (
                      insights.billingDiscrepancies.slice(0, 30).map((d, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectCustomer(d.customerId);
                          }}
                          className="w-full text-left p-3 rounded-xl bg-white border border-rose-200 hover:bg-rose-50/40"
                        >
                          <p className="text-xs font-bold text-slate-900">
                            {d.customerCode} · {d.name}
                          </p>
                          <p className="text-[11px] text-rose-700 mt-0.5">{d.issue}</p>
                        </button>
                      ))
                    ))}

                  {structured.kind === 'dup_payments' &&
                    (insights.duplicatePayments.length === 0 ? (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" /> No duplicate payment entries found.
                      </div>
                    ) : (
                      insights.duplicatePayments.map((d, i) => (
                        <div key={i} className="p-3 rounded-xl bg-white border border-amber-200 text-xs space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900">
                              {d.customerCode} · {d.customerName}
                            </span>
                            <span className="font-mono font-bold text-rose-700">
                              {formatINR(d.amount)} × {d.count}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            Date: {formatDateDisplay(d.date)} · Receipts: {d.receipts.join(', ')}
                          </p>
                        </div>
                      ))
                    ))}

                  {structured.kind === 'failed_payments' &&
                    (insights.failedOrFlaggedPayments.length === 0 ? (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" /> No rejected, reversed, or flagged payments.
                      </div>
                    ) : (
                      insights.failedOrFlaggedPayments.map((p, i) => (
                        <div key={i} className="p-3 rounded-xl bg-white border border-rose-200 text-xs space-y-0.5">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900">
                              {p.customerCode} · {p.customerName}
                            </span>
                            <span className="font-mono font-bold text-rose-700">
                              {formatINR(p.amount)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            {p.receiptNumber} · {formatDateDisplay(p.date)} · {p.status.replace('_', ' ')}
                          </p>
                          <p className="text-[11px] text-rose-700">Reason: {p.reason}</p>
                        </div>
                      ))
                    ))}

                  {(structured.kind === 'overdue' || structured.kind === 'highest_pending') &&
                    (structured.kind === 'overdue' ? insights.overdueTop20 : insights.unpaidTop20).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectCustomer(c.id);
                        }}
                        className="w-full text-left p-3 rounded-xl bg-white border border-slate-200 hover:border-blue-300 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 truncate">
                            {c.customerCode} · {c.name}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {c.cableOutstanding > 0 && (
                              <span className="text-blue-700 font-medium mr-2">
                                Cable: {formatINR(c.cableOutstanding)}
                              </span>
                            )}
                            {c.internetOutstanding > 0 && (
                              <span className="text-emerald-700 font-medium">
                                Net: {formatINR(c.internetOutstanding)}
                              </span>
                            )}
                          </p>
                        </div>
                        <span className="font-mono text-sm font-extrabold text-rose-700 shrink-0">
                          {formatINR(c.totalOutstanding)}
                        </span>
                      </button>
                    ))}

                  {structured.kind === 'reminders' &&
                    (insights.dueForReminders.length === 0 ? (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" /> No customers currently due for reminders.
                      </div>
                    ) : (
                      insights.dueForReminders.map((c) => {
                        const msg = `Hello ${c.name} (${c.customerCode}), your pending balance is ${formatINR(
                          c.totalOutstanding,
                        )}. Kindly arrange payment at your earliest convenience. Support WhatsApp: ${BUSINESS_WHATSAPP_NUMBER}.`;
                        return (
                          <div
                            key={c.id}
                            className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onSelectCustomer(c.id);
                              }}
                              className="text-left min-w-0"
                            >
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {c.customerCode} · {c.name}
                              </p>
                              <p className="text-[11px] text-rose-700 font-mono font-semibold">
                                Due: {formatINR(c.totalOutstanding)}
                              </p>
                            </button>
                            <a
                              href={buildWhatsappClickToChatUrl(c.mobile, msg).url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold hover:bg-emerald-100 shrink-0 inline-flex items-center gap-1"
                            >
                              <MessageCircle className="w-3 h-3" /> Send
                            </a>
                          </div>
                        );
                      })
                    ))}

                  {structured.kind === 'db_health' && (
                    <div className="p-4 rounded-xl bg-white border border-emerald-200 space-y-2 text-xs">
                      <div className="flex items-center gap-2 font-bold text-emerald-800">
                        <CheckCircle2 className="w-4 h-4" /> Connected to PostgreSQL
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div className="p-2 rounded-lg bg-slate-50">
                          <span className="text-slate-500 block">Customers</span>
                          <span className="font-mono font-bold text-slate-900">
                            {insights.totals.totalCustomers}
                          </span>
                        </div>
                        <div className="p-2 rounded-lg bg-slate-50">
                          <span className="text-slate-500 block">Active Cable / Net</span>
                          <span className="font-mono font-bold text-slate-900 inline-flex items-center gap-1">
                            <Tv className="w-3 h-3 text-blue-600" />
                            {insights.totals.cableActive} / <Wifi className="w-3 h-3 text-emerald-600" />
                            {insights.totals.internetActive}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {structured.kind === 'backup' && insights.systemHealth && (
                    <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-2 text-xs">
                      {insights.systemHealth.latestBackup ? (
                        <>
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900">Latest Backup</span>
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold text-[10px]">
                              {insights.systemHealth.latestBackup.status}
                            </span>
                          </div>
                          <p className="text-slate-600">
                            {insights.systemHealth.latestBackup.type} ·{' '}
                            {formatDateTimeIST(insights.systemHealth.latestBackup.createdAt)}
                          </p>
                          <p className="font-mono text-slate-700">
                            {insights.systemHealth.latestBackup.customerCount} customers ·{' '}
                            {insights.systemHealth.latestBackup.paymentCount} payments
                          </p>
                        </>
                      ) : (
                        <p className="text-amber-700 font-medium">No backup snapshot recorded yet.</p>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigate('settings');
                        }}
                        className="mt-2 w-full py-2 rounded-lg bg-[#091836] text-white text-xs font-bold hover:bg-[#132c5f]"
                      >
                        Open System Backups in Settings
                      </button>
                    </div>
                  )}

                  {structured.kind === 'errors' && insights.systemHealth && (
                    insights.systemHealth.recentErrors.length === 0 ? (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" /> No database or health check errors recorded.
                      </div>
                    ) : (
                      insights.systemHealth.recentErrors.map((e, i) => (
                        <div key={i} className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs">
                          <p className="font-bold text-rose-800 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5" /> Error
                          </p>
                          <p className="text-rose-900 mt-1">{e.message}</p>
                          <p className="text-[10px] text-rose-600 mt-0.5">{formatDateTimeIST(e.checkedAt)}</p>
                        </div>
                      ))
                    )
                  )}

                  {structured.kind === 'suspicious' && insights.systemHealth && (
                    insights.systemHealth.suspiciousChanges.length === 0 ? (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" /> No recent sensitive deletions, reversals, or adjustments.
                      </div>
                    ) : (
                      insights.systemHealth.suspiciousChanges.map((l, i) => (
                        <div key={i} className="p-3 rounded-xl bg-white border border-amber-200 text-xs space-y-0.5">
                          <p className="font-bold text-amber-800">{l.action}</p>
                          <p className="text-slate-800">{l.summary}</p>
                          <p className="text-[10px] text-slate-500">
                            By {l.actorName} · {formatDateTimeIST(l.createdAt)}
                          </p>
                        </div>
                      ))
                    )
                  )}
                </div>
              ) : null}
            </div>
          )}

          {view === 'chat' && (
            <div className="space-y-3">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={
                    m.role === 'user'
                      ? 'ml-8 p-3 rounded-2xl rounded-tr-sm bg-[#0d6efd] text-white text-[13px] font-medium'
                      : m.role === 'error'
                        ? 'mr-6 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800'
                        : 'mr-4 p-3.5 rounded-2xl rounded-tl-sm bg-white border border-slate-200 shadow-xs space-y-2.5'
                  }
                >
                  {m.role === 'assistant' ? renderFormattedText(m.text) : m.text}
                  {m.suggestedCustomers && m.suggestedCustomers.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                      {m.suggestedCustomers.map((sc) => (
                        <button
                          key={sc.id}
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectCustomer(sc.id);
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-[11px] font-semibold text-slate-800"
                        >
                          {sc.customerCode} · {sc.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {asking && (
                <div className="mr-8 p-3.5 rounded-2xl bg-white border border-slate-200 flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  Analyzing live database with Gemini...
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Prompt Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            askAI(input);
          }}
          className="p-3 bg-white border-t border-slate-200 flex items-center gap-2 shrink-0"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about customers, dues, collections, PDFs..."
            className="flex-1 min-h-[42px] px-3.5 py-2 text-sm border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-400"
          />
          <button
            type="submit"
            disabled={asking || !input.trim()}
            aria-label="Send message to AI Assistant"
            className="w-[42px] h-[42px] rounded-xl bg-[#0d6efd] text-white flex items-center justify-center hover:bg-[#0a58ca] disabled:opacity-50 transition-colors shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </aside>
    </div>
  );
}
