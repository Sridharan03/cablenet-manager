export type UserRole = 'OWNER' | 'WORKER';

export interface AuthUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  phone: string | null;
}

export interface AuthStatusResponse {
  dbReady: boolean;
  dbCode: string;
  dbMessage: string;
  hasOwner: boolean;
  user: AuthUser | null;
}

export interface DashboardResponse {
  summary: {
    totalCustomers: number;
    activeCustomers: number;
    cableTotalCustomers: number;
    cableActiveCustomers: number;
    cablePaidCustomers: number;
    cableDeactiveCustomers: number;
    internetTotalCustomers: number;
    internetActiveCustomers: number;
    internetPaidCustomers: number;
    internetDeactiveCustomers: number;
    todaysCollection: number;
    todaysCableCollection: number;
    todaysInternetCollection: number;
    todaysCashCollection: number;
    todaysUpiCollection: number;
    todaysPaymentCount: number;
    todaysApprovedCollection?: number;
    todaysPendingApprovalCollection?: number;
    todaysApprovedCount?: number;
    todaysPendingCount?: number;
    currentMonth?: string;
    monthTotalBilled?: number;
    monthCableTotal?: number;
    monthInternetTotal?: number;
    monthCollection: number;
    monthCableCollection: number;
    monthInternetCollection: number;
    monthPendingApprovalCollection?: number;
    monthCablePendingApproval?: number;
    monthInternetPendingApproval?: number;
    totalPendingAmount: number;
    totalPendingCustomers?: number;
    cablePendingAmount: number;
    internetPendingAmount: number;
    cablePendingCustomers?: number;
    internetPendingCustomers?: number;
    paymentsAwaitingApproval: number;
    pendingHandoversCount: number;
    todayDate: string;
    workerTodayStats: {
      totalCollected: number;
      cableAmount: number;
      internetAmount: number;
      cashAmount: number;
      upiAmount: number;
      totalCount: number;
      approvedCount: number;
      pendingCount: number;
      customersVisitedToday: number;
      latestHandoverStatus: 'DRAFT' | 'PENDING' | 'ACCEPTED' | 'REJECTED' | null;
      submittedTotal: number;
    };
  };
  recentActivity: Array<{
    id: string;
    action: string;
    entityType: string;
    summary: string;
    actorName: string;
    createdAt: string;
  }>;
}

export interface ServiceStatusHistoryEntry {
  id: string;
  serviceType: 'CABLE' | 'INTERNET';
  previousStatus: string;
  newStatus: string;
  reason: string | null;
  changedByName: string;
  changedByRole: UserRole;
  changedAt: string;
}

export type UpiRecipient = 'BALAJI' | 'NITHEESH';
export type PaymentStatusLabel = 'PAID' | 'UNPAID' | 'PARTIALLY_PAID' | 'OVERDUE' | 'OWNER_COVERED';
export type ReminderTag =
  | 'OVERDUE'
  | 'DUE_TODAY'
  | 'DUE_TOMORROW'
  | 'DUE_WITHIN_3_DAYS'
  | 'UP_TO_DATE'
  | 'INACTIVE'
  | 'NOT_SET';

export interface CableSubView {
  id: string;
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
  daysUntilDue?: number | null;
  isDueTomorrow29?: boolean;
  isDueTomorrow30?: boolean;
  dueDate29?: string;
  dueDate30?: string;
  paymentStatus: PaymentStatusLabel;
  reminderStatus: ReminderTag;
  notes: string | null;
}

export interface InternetSubView {
  id: string;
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
  daysUntilDue?: number | null;
  isDueTomorrow29?: boolean;
  isDueTomorrow30?: boolean;
  dueDate29?: string;
  dueDate30?: string;
  paymentStatus: PaymentStatusLabel;
  reminderStatus: ReminderTag;
  notes: string | null;
}

export interface CustomerRecord {
  id: string;
  customerCode: string;
  name: string;
  mobile: string | null;
  alternateMobile: string | null;
  area: string | null;
  address: string | null;
  registrationDate: string;
  isActive: boolean;
  assignedWorkerId: string | null;
  assignedWorkerName: string | null;
  notes: string | null;
  services: Array<'CABLE' | 'INTERNET'>;
  cable: CableSubView | null;
  internet: InternetSubView | null;
  combinedOutstanding: number;
  lastPaymentDate: string | null;
}

export interface PendingServiceCustomerRow {
  customerId: string;
  customerCode: string;
  name: string;
  mobile: string | null;
  area: string | null;
  isActive: boolean;
  serviceType: 'CABLE' | 'INTERNET';
  hasBothPending: boolean;
  pendingMonthsCount: number;
  pendingMonths: string[];
  monthlyBill: number;
  outstanding: number;
  totalCombinedOutstanding: number;
  pendingApprovalAmount: number;
  paidOnPendingBills: number;
  paymentStatus: 'OVERDUE' | 'PARTIALLY_PAID' | 'UNPAID';
  hasOverdue: boolean;
  hasPartial: boolean;
  lastPaymentDate: string | null;
  lastPaymentAmount: number | null;
  nextDueDate: string | null;
}

export interface PendingCustomersSummary {
  totalPendingCustomers: number;
  totalOutstanding: number;
  cablePendingCustomers: number;
  cablePendingAmount: number;
  internetPendingCustomers: number;
  internetPendingAmount: number;
  bothPendingCustomers: number;
  overdueCustomers: number;
  partialCustomers: number;
}

export interface PendingCustomersResponse {
  summary: PendingCustomersSummary;
  cablePending: PendingServiceCustomerRow[];
  internetPending: PendingServiceCustomerRow[];
}

export interface PaymentRecord {
  id: string;
  receiptNumber: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  customerMobile: string | null;
  customerArea: string | null;
  totalAmount: number;
  cableAmount: number;
  internetAmount: number;
  method: 'CASH' | 'UPI';
  serviceSelection: 'CABLE' | 'INTERNET' | 'BOTH';
  paymentDate: string;
  upiReference: string | null;
  upiRecipient?: UpiRecipient | null;
  idempotencyKey: string | null;
  approvalStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'REVERSED' | 'CORRECTION_REQUESTED';
  enteredByName: string;
  enteredByRole: UserRole;
  reviewedByName: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  reversalReason: string | null;
  correctionNote: string | null;
  correctionRequestedAt: string | null;
  cablePrevOutstanding: number | null;
  cableRemainingOutstanding: number | null;
  internetPrevOutstanding: number | null;
  internetRemainingOutstanding: number | null;
  notes: string | null;
  handoverId?: string | null;
  createdAt: string;
  allocations: Array<{
    id: string;
    serviceType: 'CABLE' | 'INTERNET';
    billingMonth: string;
    amount: number;
  }>;
}

export interface MonthlyBillRecord {
  id: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  customerMobile: string | null;
  customerArea: string | null;
  serviceType: 'CABLE' | 'INTERNET';
  billingMonth: string;
  baseAmount: number;
  adjustmentAmount: number;
  totalAmount: number;
  paidAmount: number;
  balanceAmount: number;
  dueDate: string;
  status: 'PAID' | 'UNPAID' | 'PARTIALLY_PAID' | 'OVERDUE';
  notes: string | null;
  adjustments: Array<{
    id: string;
    amount: number;
    reason: string;
    adjustedByName: string;
    createdAt: string;
  }>;
}

export interface DailyHandoverRecord {
  id: string;
  workerId: string;
  workerName: string;
  collectionDate: string;
  cashCollected: number;
  upiCollected: number;
  actualCashHanded: number | null;
  cashDifference: number | null;
  totalCollected: number;
  paymentCount: number;
  notes: string | null;
  status: 'DRAFT' | 'PENDING' | 'ACCEPTED' | 'REJECTED';
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  createdAt: string;
  cableTotal?: number;
  internetTotal?: number;
  balajiUpiTotal?: number;
  nitheeshUpiTotal?: number;
  unspecifiedUpiTotal?: number;
  payments?: Array<{
    paymentId: string;
    receiptNumber: string;
    customerId: string;
    customerCode: string;
    customerName: string;
    customerMobile?: string | null;
    customerArea: string | null;
    serviceSelection: 'CABLE' | 'INTERNET' | 'BOTH';
    cableAmount: number;
    internetAmount: number;
    totalAmount: number;
    method: 'CASH' | 'UPI';
    upiRecipient: UpiRecipient | null;
    upiReference: string | null;
    paymentDate: string;
    approvalStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'REVERSED' | 'CORRECTION_REQUESTED';
    handoverId?: string | null;
    notes?: string | null;
    createdAt?: string;
  }>;
}

export interface DailyCollectionNotification {
  id: string;
  handoverId: string;
  title: 'Daily Collection Approval';
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  collectionDate: string;
  workerName: string;
  grandTotal: number;
  cableTotal: number;
  internetTotal: number;
  cashTotal: number;
  upiTotal: number;
  paymentCount: number;
  createdAt: string;
  reviewedAt: string | null;
  reviewedByName: string | null;
  reviewNotes: string | null;
  cableCustomers: Array<{
    paymentId: string;
    customerName: string;
    customerCode: string;
    customerMobile: string | null;
    amount: number;
    paymentDate: string;
    method: 'CASH' | 'UPI';
    upiRecipient: UpiRecipient | null;
    createdAt: string;
  }>;
  internetCustomers: Array<{
    paymentId: string;
    customerName: string;
    customerCode: string;
    customerMobile: string | null;
    amount: number;
    paymentDate: string;
    method: 'CASH' | 'UPI';
    upiRecipient: UpiRecipient | null;
    createdAt: string;
  }>;
}

export interface OfflineQueuedPayment {
  idempotencyKey: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  method: 'CASH' | 'UPI';
  serviceSelection: 'CABLE' | 'INTERNET' | 'BOTH';
  cableAmount: number;
  internetAmount: number;
  totalAmount: number;
  paymentDate: string;
  upiReference?: string;
  upiRecipient?: UpiRecipient | null;
  notes?: string;
  queuedAt: string;
  lastError?: string;
}

export interface TodayCollectionCustomerEntry {
  paymentId: string;
  receiptNumber: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  customerMobile?: string | null;
  customerArea: string | null;
  monthlyBill: number;
  amount: number;
  totalPaymentAmount: number;
  method: 'CASH' | 'UPI';
  upiRecipient: UpiRecipient | null;
  upiReference: string | null;
  approvalStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'REVERSED' | 'CORRECTION_REQUESTED';
  paymentDate: string;
  enteredByName: string;
  enteredByRole: UserRole;
  handoverId?: string | null;
  createdAt: string;
}

export interface TodayCollectionResponse {
  date: string;
  consolidatedTotal: number;
  totalBillAmount: number;
  cableTotal: number;
  internetTotal: number;
  cableBillTotal: number;
  internetBillTotal: number;
  cashTotal: number;
  upiTotal: number;
  balajiUpiTotal: number;
  nitheeshUpiTotal: number;
  unspecifiedUpiTotal: number;
  paymentCount: number;
  approvedTotal: number;
  pendingApprovalTotal: number;
  pendingCount: number;
  unsubmittedCount: number;
  unsubmittedTotal: number;
  unsubmittedCableTotal: number;
  unsubmittedInternetTotal: number;
  unsubmittedCashTotal: number;
  unsubmittedUpiTotal: number;
  submittedPendingCount: number;
  submittedPendingTotal: number;
  unsubmittedPaymentIds?: string[];
  rejectedCount: number;
  cableCustomers: TodayCollectionCustomerEntry[];
  internetCustomers: TodayCollectionCustomerEntry[];
  approvalMessage: string;
  latestHandover: {
    id: string;
    workerName: string;
    status: 'DRAFT' | 'PENDING' | 'ACCEPTED' | 'REJECTED';
    totalCollected: number;
    paymentCount?: number;
    createdAt: string;
  } | null;
}

export interface DailyCollectionSummaryRecord {
  id: string;
  collectionDate: string;
  cableAmount: number;
  internetAmount: number;
  cashAmount: number;
  upiAmount: number;
  totalAmount: number;
  paymentCount: number;
  acceptedHandoverCount: number;
  pendingHandoverCount: number;
  lastSyncedAt: string;
  payments: Array<{
    id: string;
    receiptNumber: string;
    customerId: string;
    customerCode: string;
    customerName: string;
    customerArea: string | null;
    serviceSelection: string;
    method: string;
    cableAmount: number;
    internetAmount: number;
    totalAmount: number;
    enteredByName: string;
    enteredByRole: string;
  }>;
  handovers: Array<{
    id: string;
    workerName: string;
    cashCollected: number;
    upiCollected: number;
    totalCollected: number;
    paymentCount: number;
    status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
    reviewedByName: string | null;
    notes: string | null;
  }>;
}

export interface MonthlyClosingRecord {
  id: string;
  closingMonth: string;
  totalBilledCable: number;
  totalBilledInternet: number;
  totalCollectedCable: number;
  totalCollectedInternet: number;
  totalPendingCable: number;
  totalPendingInternet: number;
  closedByName: string;
  notes: string | null;
  closedAt: string;
}

export interface WhatsappTemplateRecord {
  id: string;
  key: string;
  title: string;
  body: string;
  updatedAt: string;
}

export interface ImportPreviewItem {
  tempId: string;
  proposedCode: string;
  name: string;
  mobile: string | null;
  area: string | null;
  cable: {
    rowIndex: number;
    rawName: string;
    cleanName: string;
    area: string | null;
    stbNumber: string | null;
    phone: string | null;
    monthlyCharge: number | null;
    isActive: boolean;
    initialPaidNote: boolean;
    warnings: string[];
    errors: string[];
  } | null;
  internet: {
    rowIndex: number;
    rawName: string;
    cleanName: string;
    monthlyCharge: number | null;
    isActive: boolean;
    initialPaidNote: boolean;
    warnings: string[];
    errors: string[];
  } | null;
  matchType: 'MERGED_CABLE_INTERNET' | 'CABLE_ONLY' | 'INTERNET_ONLY';
  matchReason: string | null;
  duplicateWarning: string | null;
  existingCustomerCode: string | null;
  warnings: string[];
  errors: string[];
  include: boolean;
}

export interface SystemStatusResponse {
  connectionStatus: 'CONNECTED' | 'ERROR';
  customerCount: number;
  paymentCount: number;
  billCount: number;
  latestSuccessfulCheck: string | null;
  latestVerifiedBackup: {
    id: string;
    backupType: 'AUTOMATIC' | 'MANUAL';
    status: 'VERIFIED' | 'FAILED';
    customerCount: number;
    paymentCount: number;
    billCount: number;
    notes: string | null;
    createdAt: string;
  } | null;
  recentErrors: Array<{
    id: string;
    message: string;
    checkedAt: string;
  }>;
  backups: Array<{
    id: string;
    backupType: 'AUTOMATIC' | 'MANUAL';
    status: 'VERIFIED' | 'FAILED';
    customerCount: number;
    paymentCount: number;
    billCount: number;
    notes: string | null;
    createdByName: string;
    createdAt: string;
  }>;
}

export interface WhatsappReminderRecord {
  customerId: string;
  serviceType: 'CABLE' | 'INTERNET' | 'BOTH';
  remindedAt: string;
  remindedByName: string;
  amount?: number | null;
}
