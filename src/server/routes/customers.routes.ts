import { Router } from 'express';
import { z } from 'zod';
import { ApprovalStatus, HandoverStatus, PaymentMethod, ServiceType, UserRole } from '@prisma/client';
import { requireAuth, requireOwner, type AuthedRequest } from '../auth.ts';
import {
  ensureCurrentMonthBills,
  generateNextCustomerCode,
  getServiceOutstanding,
  roundMoney,
  toNum,
} from '../billing-engine.ts';
import { classifyPrismaError, ensureAdditiveSchema, getPrisma } from '../prisma.ts';
import {
  addDaysToDate,
  getCurrentMonthIST,
  getTodayIST,
  diffDaysIST,
  formatDateIST,
  parseISTDateToUTC,
} from '../time.ts';

const router = Router();

function computeCycleMetrics(
  lastPaymentDate: Date | null | undefined,
  nextDueDate: Date | null | undefined,
  isActive: boolean,
) {
  const cycleDay = lastPaymentDate ? Math.max(0, -diffDaysIST(lastPaymentDate)) : null;
  const daysUntilDue = nextDueDate ? diffDaysIST(nextDueDate) : null;
  const dueDate29 = lastPaymentDate ? formatDateIST(addDaysToDate(lastPaymentDate, 29)) : '';
  const dueDate30 = lastPaymentDate
    ? formatDateIST(addDaysToDate(lastPaymentDate, 30))
    : formatDateIST(nextDueDate);

  const isDueTomorrow29 = Boolean(
    isActive && lastPaymentDate && diffDaysIST(addDaysToDate(lastPaymentDate, 29)) === 1,
  );
  const isDueTomorrow30 = Boolean(
    isActive &&
      ((nextDueDate && diffDaysIST(nextDueDate) === 1) ||
        (lastPaymentDate && diffDaysIST(addDaysToDate(lastPaymentDate, 30)) === 1)),
  );

  return { cycleDay, daysUntilDue, dueDate29, dueDate30, isDueTomorrow29, isDueTomorrow30 };
}

function computeReminderTag(
  nextDueDate: Date | null | undefined,
  isActive: boolean,
  outstanding: number,
  isDueTomorrow29 = false,
): 'OVERDUE' | 'DUE_TODAY' | 'DUE_TOMORROW' | 'DUE_WITHIN_3_DAYS' | 'UP_TO_DATE' | 'INACTIVE' | 'NOT_SET' {
  if (!isActive) return 'INACTIVE';
  if (!nextDueDate) {
    if (isDueTomorrow29) return 'DUE_TOMORROW';
    return outstanding > 0 ? 'OVERDUE' : 'NOT_SET';
  }
  const diff = diffDaysIST(nextDueDate);
  if (diff < 0) return 'OVERDUE';
  if (diff === 0) return 'DUE_TODAY';
  if (diff === 1 || isDueTomorrow29) return 'DUE_TOMORROW';
  if (diff <= 3) return 'DUE_WITHIN_3_DAYS';
  return 'UP_TO_DATE';
}

function computeServicePaymentStatus(options: {
  outstanding: number;
  billedDue: number;
  hasBills: boolean;
  totalBilled: number;
  paidOnBills: number;
  hasOverdueBill: boolean;
  hasPartialBill: boolean;
  hasApprovedPayment: boolean;
  pendingApprovalAmt: number;
  hasInitialPaidNote: boolean;
  nextDueDate: Date | null | undefined;
}): 'PAID' | 'UNPAID' | 'PARTIALLY_PAID' | 'OVERDUE' | 'OWNER_COVERED' {
  const {
    outstanding,
    billedDue,
    hasBills,
    totalBilled,
    paidOnBills,
    hasOverdueBill,
    hasPartialBill,
    hasApprovedPayment,
    pendingApprovalAmt,
    hasInitialPaidNote,
    nextDueDate,
  } = options;

  if (outstanding > 0) {
    if (hasOverdueBill || (nextDueDate && diffDaysIST(nextDueDate) < 0 && billedDue > 0)) {
      return 'OVERDUE';
    }
    if (hasPartialBill || pendingApprovalAmt > 0 || paidOnBills > 0) {
      return 'PARTIALLY_PAID';
    }
    return 'UNPAID';
  }

  // Only actual recorded payment entries (approved or awaiting approval) mark a customer as Paid
  if (
    hasApprovedPayment ||
    pendingApprovalAmt > 0 ||
    (hasBills && totalBilled > 0 && paidOnBills > 0)
  ) {
    if (!hasBills && nextDueDate && diffDaysIST(nextDueDate) < 0) {
      return 'OVERDUE';
    }
    return 'PAID';
  }

  // Relatives / friends marked Paid on the initial import sheet remain Owner Covered (never marked Paid in monthly billing)
  if (hasInitialPaidNote) {
    return 'OWNER_COVERED';
  }

  return 'UNPAID';
}

function hasPaidSheetNote(notes: string | null | undefined): boolean {
  if (!notes) return false;
  return notes.toLowerCase().includes('initial sheet status: paid');
}

async function fetchEnrichedCustomers(
  prisma: ReturnType<typeof getPrisma>,
  user: NonNullable<AuthedRequest['authUser']>,
  options?: { skipEnsureBills?: boolean },
) {
  const isWorker = user.role === UserRole.WORKER;

  if (!options?.skipEnsureBills) {
    await ensureCurrentMonthBills(prisma);
  }

  const [customers, advanceAllocs, pendingPayments] = await Promise.all([
    prisma.customer.findMany({
      where: isWorker
        ? { OR: [{ assignedWorkerId: user.id }, { assignedWorkerId: null }] }
        : undefined,
      orderBy: { customerCode: 'asc' },
      include: {
        assignedWorker: { select: { id: true, name: true, username: true } },
        cableSubscription: true,
        internetSubscription: true,
        monthlyBills: {
          select: {
            serviceType: true,
            totalAmount: true,
            paidAmount: true,
            status: true,
          },
        },
        payments: {
          where: { approvalStatus: ApprovalStatus.APPROVED },
          orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
          take: 1,
          select: { paymentDate: true, totalAmount: true },
        },
      },
    }),
    prisma.paymentAllocation.findMany({
      where: {
        billId: null,
        payment: { approvalStatus: ApprovalStatus.APPROVED },
      },
      select: {
        serviceType: true,
        amount: true,
        payment: { select: { customerId: true } },
      },
    }),
    prisma.payment.findMany({
      where: {
        approvalStatus: {
          in: [ApprovalStatus.PENDING_APPROVAL, ApprovalStatus.CORRECTION_REQUESTED],
        },
      },
      select: {
        customerId: true,
        cableAmount: true,
        internetAmount: true,
      },
    }),
  ]);

  const advMap = new Map<string, number>();
  for (const a of advanceAllocs) {
    const key = `${a.payment.customerId}:${a.serviceType}`;
    advMap.set(key, roundMoney((advMap.get(key) ?? 0) + toNum(a.amount)));
  }

  const pendingEntryMap = new Map<string, number>();
  for (const p of pendingPayments) {
    const cAmt = toNum(p.cableAmount);
    const iAmt = toNum(p.internetAmount);
    if (cAmt > 0) {
      const key = `${p.customerId}:CABLE`;
      pendingEntryMap.set(key, roundMoney((pendingEntryMap.get(key) ?? 0) + cAmt));
    }
    if (iAmt > 0) {
      const key = `${p.customerId}:INTERNET`;
      pendingEntryMap.set(key, roundMoney((pendingEntryMap.get(key) ?? 0) + iAmt));
    }
  }

  return customers.map((c) => {
    let cableBillDue = 0;
    let cableTotalBilled = 0;
    let cablePaidOnBills = 0;
    let cableBillsCount = 0;
    let cableHasOverdue = false;
    let cableHasPartial = false;

    let internetBillDue = 0;
    let internetTotalBilled = 0;
    let internetPaidOnBills = 0;
    let internetBillsCount = 0;
    let internetHasOverdue = false;
    let internetHasPartial = false;

    for (const b of c.monthlyBills) {
      const total = toNum(b.totalAmount);
      const paid = toNum(b.paidAmount);
      const due = Math.max(0, roundMoney(total - paid));
      if (b.serviceType === ServiceType.CABLE) {
        cableBillsCount++;
        cableTotalBilled = roundMoney(cableTotalBilled + total);
        cablePaidOnBills = roundMoney(cablePaidOnBills + paid);
        cableBillDue = roundMoney(cableBillDue + due);
        if (b.status === 'OVERDUE') cableHasOverdue = true;
        if (b.status === 'PARTIALLY_PAID') cableHasPartial = true;
      } else {
        internetBillsCount++;
        internetTotalBilled = roundMoney(internetTotalBilled + total);
        internetPaidOnBills = roundMoney(internetPaidOnBills + paid);
        internetBillDue = roundMoney(internetBillDue + due);
        if (b.status === 'OVERDUE') internetHasOverdue = true;
        if (b.status === 'PARTIALLY_PAID') internetHasPartial = true;
      }
    }

    const cableAdv = advMap.get(`${c.id}:CABLE`) ?? 0;
    const internetAdv = advMap.get(`${c.id}:INTERNET`) ?? 0;
    const cablePendingEntry = pendingEntryMap.get(`${c.id}:CABLE`) ?? 0;
    const internetPendingEntry = pendingEntryMap.get(`${c.id}:INTERNET`) ?? 0;

    const cableBilledDue = roundMoney(cableBillDue - cableAdv);
    const internetBilledDue = roundMoney(internetBillDue - internetAdv);

    const cableOutstanding = roundMoney(cableBilledDue - cablePendingEntry);
    const internetOutstanding = roundMoney(internetBilledDue - internetPendingEntry);
    const combinedOutstanding = roundMoney(
      Math.max(0, cableOutstanding) + Math.max(0, internetOutstanding),
    );

    const cableCycle = c.cableSubscription
      ? computeCycleMetrics(
          c.cableSubscription.lastPaymentDate,
          c.cableSubscription.nextDueDate,
          c.cableSubscription.isActive,
        )
      : null;

    const cableSub = c.cableSubscription
      ? {
          id: c.cableSubscription.id,
          stbNumber: c.cableSubscription.stbNumber,
          connectionNumber: c.cableSubscription.connectionNumber,
          monthlyCharge:
            c.cableSubscription.monthlyCharge !== null ? toNum(c.cableSubscription.monthlyCharge) : null,
          isActive: c.cableSubscription.isActive,
          lastPaymentDate: formatDateIST(c.cableSubscription.lastPaymentDate),
          lastPaymentAmount:
            c.cableSubscription.lastPaymentAmount !== null
              ? toNum(c.cableSubscription.lastPaymentAmount)
              : null,
          nextDueDate: formatDateIST(c.cableSubscription.nextDueDate),
          outstanding: cableOutstanding,
          pendingApprovalAmount: cablePendingEntry,
          ...cableCycle,
          paymentStatus: computeServicePaymentStatus({
            outstanding: cableOutstanding,
            billedDue: cableBilledDue,
            hasBills: cableBillsCount > 0,
            totalBilled: cableTotalBilled,
            paidOnBills: cablePaidOnBills,
            hasOverdueBill: cableHasOverdue,
            hasPartialBill: cableHasPartial,
            hasApprovedPayment: Boolean(c.cableSubscription.lastPaymentDate) || cableAdv > 0,
            pendingApprovalAmt: cablePendingEntry,
            hasInitialPaidNote: hasPaidSheetNote(c.cableSubscription.notes),
            nextDueDate: c.cableSubscription.nextDueDate,
          }),
          reminderStatus: computeReminderTag(
            c.cableSubscription.nextDueDate,
            c.cableSubscription.isActive,
            cableOutstanding,
            cableCycle?.isDueTomorrow29 ?? false,
          ),
          notes: c.cableSubscription.notes,
        }
      : null;

    const internetCycle = c.internetSubscription
      ? computeCycleMetrics(
          c.internetSubscription.lastPaymentDate,
          c.internetSubscription.nextDueDate,
          c.internetSubscription.isActive,
        )
      : null;

    const internetSub = c.internetSubscription
      ? {
          id: c.internetSubscription.id,
          broadbandUsername: c.internetSubscription.broadbandUsername,
          planName: c.internetSubscription.planName,
          speed: c.internetSubscription.speed,
          monthlyCharge:
            c.internetSubscription.monthlyCharge !== null
              ? toNum(c.internetSubscription.monthlyCharge)
              : null,
          isActive: c.internetSubscription.isActive,
          lastPaymentDate: formatDateIST(c.internetSubscription.lastPaymentDate),
          lastPaymentAmount:
            c.internetSubscription.lastPaymentAmount !== null
              ? toNum(c.internetSubscription.lastPaymentAmount)
              : null,
          nextDueDate: formatDateIST(c.internetSubscription.nextDueDate),
          outstanding: internetOutstanding,
          pendingApprovalAmount: internetPendingEntry,
          ...internetCycle,
          paymentStatus: computeServicePaymentStatus({
            outstanding: internetOutstanding,
            billedDue: internetBilledDue,
            hasBills: internetBillsCount > 0,
            totalBilled: internetTotalBilled,
            paidOnBills: internetPaidOnBills,
            hasOverdueBill: internetHasOverdue,
            hasPartialBill: internetHasPartial,
            hasApprovedPayment: Boolean(c.internetSubscription.lastPaymentDate) || internetAdv > 0,
            pendingApprovalAmt: internetPendingEntry,
            hasInitialPaidNote: hasPaidSheetNote(c.internetSubscription.notes),
            nextDueDate: c.internetSubscription.nextDueDate,
          }),
          reminderStatus: computeReminderTag(
            c.internetSubscription.nextDueDate,
            c.internetSubscription.isActive,
            internetOutstanding,
            internetCycle?.isDueTomorrow29 ?? false,
          ),
          notes: c.internetSubscription.notes,
        }
      : null;

    return {
      id: c.id,
      customerCode: c.customerCode,
      name: c.name,
      mobile: c.mobile,
      alternateMobile: c.alternateMobile,
      area: c.area,
      address: c.address,
      registrationDate: formatDateIST(c.registrationDate),
      isActive: c.isActive,
      assignedWorkerId: c.assignedWorkerId,
      assignedWorkerName: c.assignedWorker?.name ?? null,
      notes: c.notes,
      services: [
        ...(cableSub ? ['CABLE'] : []),
        ...(internetSub ? ['INTERNET'] : []),
      ] as Array<'CABLE' | 'INTERNET'>,
      cable: cableSub,
      internet: internetSub,
      combinedOutstanding,
      lastPaymentDate: c.payments[0] ? formatDateIST(c.payments[0].paymentDate) : null,
    };
  });
}

router.get('/dashboard', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureCurrentMonthBills(prisma);
    const todayStr = getTodayIST();
    const todayStart = parseISTDateToUTC(todayStr, false);
    const todayEnd = parseISTDateToUTC(todayStr, true);
    const currentMonth = getCurrentMonthIST();
    const monthStart = parseISTDateToUTC(`${currentMonth}-01`, false);
    const [yr, mo] = currentMonth.split('-').map(Number);
    const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    const monthEnd = parseISTDateToUTC(`${currentMonth}-${String(lastDay).padStart(2, '0')}`, true);

    const customerWhere =
      req.authUser!.role === UserRole.WORKER
        ? { OR: [{ assignedWorkerId: req.authUser!.id }, { assignedWorkerId: null }] }
        : {};

    const [
      enrichedCustomers,
      todaysConsolidatedPayments,
      monthApprovedPayments,
      monthBills,
      monthPendingPayments,
      pendingApprovalsCount,
      pendingHandoversCount,
      userTodaysPayments,
      userTodaysHandovers,
      recentAuditLogs,
    ] = await Promise.all([
      fetchEnrichedCustomers(prisma, req.authUser!, { skipEnsureBills: true }),
      prisma.payment.findMany({
        where: {
          approvalStatus: {
            in: [
              ApprovalStatus.APPROVED,
              ApprovalStatus.PENDING_APPROVAL,
              ApprovalStatus.CORRECTION_REQUESTED,
            ],
          },
          paymentDate: { gte: todayStart, lte: todayEnd },
          ...(req.authUser!.role === UserRole.WORKER ? { enteredById: req.authUser!.id } : {}),
        },
        select: {
          totalAmount: true,
          cableAmount: true,
          internetAmount: true,
          method: true,
          approvalStatus: true,
        },
      }),
      prisma.payment.findMany({
        where: {
          approvalStatus: ApprovalStatus.APPROVED,
          paymentDate: { gte: monthStart, lte: monthEnd },
          customer: customerWhere,
        },
        select: { totalAmount: true, cableAmount: true, internetAmount: true },
      }),
      prisma.monthlyBill.findMany({
        where: {
          billingMonth: currentMonth,
          customer: customerWhere,
        },
        select: { serviceType: true, totalAmount: true, paidAmount: true },
      }),
      prisma.payment.findMany({
        where: {
          approvalStatus: {
            in: [ApprovalStatus.PENDING_APPROVAL, ApprovalStatus.CORRECTION_REQUESTED],
          },
          paymentDate: { gte: monthStart, lte: monthEnd },
          customer: customerWhere,
        },
        select: { totalAmount: true, cableAmount: true, internetAmount: true },
      }),
      prisma.payment.count({
        where: {
          approvalStatus: ApprovalStatus.PENDING_APPROVAL,
          handoverId: { not: null },
          customer: customerWhere,
        },
      }),
      prisma.dailyHandover.count({
        where: {
          status: HandoverStatus.PENDING,
          ...(req.authUser!.role === UserRole.WORKER ? { workerId: req.authUser!.id } : {}),
        },
      }),
      prisma.payment.findMany({
        where: {
          enteredById: req.authUser!.id,
          paymentDate: { gte: todayStart, lte: todayEnd },
          approvalStatus: {
            in: [
              ApprovalStatus.APPROVED,
              ApprovalStatus.PENDING_APPROVAL,
              ApprovalStatus.CORRECTION_REQUESTED,
            ],
          },
        },
        select: {
          customerId: true,
          totalAmount: true,
          cableAmount: true,
          internetAmount: true,
          method: true,
          approvalStatus: true,
        },
      }),
      prisma.dailyHandover.findMany({
        where: {
          workerId: req.authUser!.id,
          collectionDate: todayStr,
          status: { not: HandoverStatus.DRAFT },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          cashCollected: true,
          upiCollected: true,
          paymentCount: true,
          status: true,
        },
      }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: {
          actor: { select: { name: true, role: true } },
        },
      }),
    ]);

    const totalCustomers = enrichedCustomers.length;
    const activeCustomers = enrichedCustomers.filter(
      (c) => (c.cable?.isActive ?? false) || (c.internet?.isActive ?? false),
    ).length;

    const cableSubs = enrichedCustomers.filter((c) => c.cable !== null);
    const cableTotalCustomers = cableSubs.length;
    const cableActiveCustomers = cableSubs.filter((c) => c.cable!.isActive).length;
    const cablePaidCustomers = cableSubs.filter(
      (c) => c.cable!.isActive && c.cable!.paymentStatus === 'PAID',
    ).length;
    const cableDeactiveCustomers = cableSubs.filter((c) => !c.cable!.isActive).length;

    const internetSubs = enrichedCustomers.filter((c) => c.internet !== null);
    const internetTotalCustomers = internetSubs.length;
    const internetActiveCustomers = internetSubs.filter((c) => c.internet!.isActive).length;
    const internetPaidCustomers = internetSubs.filter(
      (c) => c.internet!.isActive && c.internet!.paymentStatus === 'PAID',
    ).length;
    const internetDeactiveCustomers = internetSubs.filter((c) => !c.internet!.isActive).length;

    const todaysApprovedOnly = todaysConsolidatedPayments.filter(
      (p) => p.approvalStatus === ApprovalStatus.APPROVED,
    );
    const todaysPendingOnly = todaysConsolidatedPayments.filter(
      (p) => p.approvalStatus !== ApprovalStatus.APPROVED,
    );

    const todaysCollection = roundMoney(
      todaysConsolidatedPayments.reduce((s, p) => s + toNum(p.totalAmount), 0),
    );
    const todaysCableCollection = roundMoney(
      todaysConsolidatedPayments.reduce((s, p) => s + toNum(p.cableAmount), 0),
    );
    const todaysInternetCollection = roundMoney(
      todaysConsolidatedPayments.reduce((s, p) => s + toNum(p.internetAmount), 0),
    );
    const todaysCashCollection = roundMoney(
      todaysConsolidatedPayments
        .filter((p) => p.method === PaymentMethod.CASH)
        .reduce((s, p) => s + toNum(p.totalAmount), 0),
    );
    const todaysUpiCollection = roundMoney(
      todaysConsolidatedPayments
        .filter((p) => p.method === PaymentMethod.UPI)
        .reduce((s, p) => s + toNum(p.totalAmount), 0),
    );
    const todaysApprovedCollection = roundMoney(
      todaysApprovedOnly.reduce((s, p) => s + toNum(p.totalAmount), 0),
    );
    const todaysPendingApprovalCollection = roundMoney(
      todaysPendingOnly.reduce((s, p) => s + toNum(p.totalAmount), 0),
    );

    const monthCollection = roundMoney(
      monthApprovedPayments.reduce((s, p) => s + toNum(p.totalAmount), 0),
    );
    const monthCableCollection = roundMoney(
      monthApprovedPayments.reduce((s, p) => s + toNum(p.cableAmount), 0),
    );
    const monthInternetCollection = roundMoney(
      monthApprovedPayments.reduce((s, p) => s + toNum(p.internetAmount), 0),
    );

    const monthCableTotal = roundMoney(
      monthBills
        .filter((b) => b.serviceType === ServiceType.CABLE)
        .reduce((s, b) => s + toNum(b.totalAmount), 0),
    );
    const monthInternetTotal = roundMoney(
      monthBills
        .filter((b) => b.serviceType === ServiceType.INTERNET)
        .reduce((s, b) => s + toNum(b.totalAmount), 0),
    );
    const monthTotalBilled = roundMoney(monthCableTotal + monthInternetTotal);

    const monthPendingApprovalCollection = roundMoney(
      monthPendingPayments.reduce((s, p) => s + toNum(p.totalAmount), 0),
    );
    const monthCablePendingApproval = roundMoney(
      monthPendingPayments.reduce((s, p) => s + toNum(p.cableAmount), 0),
    );
    const monthInternetPendingApproval = roundMoney(
      monthPendingPayments.reduce((s, p) => s + toNum(p.internetAmount), 0),
    );

    const cablePendingAmount = roundMoney(
      cableSubs.reduce((s, c) => s + Math.max(0, c.cable!.outstanding), 0),
    );
    const cablePendingCustomers = cableSubs.filter((c) => c.cable!.outstanding > 0).length;
    const internetPendingAmount = roundMoney(
      internetSubs.reduce((s, c) => s + Math.max(0, c.internet!.outstanding), 0),
    );
    const internetPendingCustomers = internetSubs.filter((c) => c.internet!.outstanding > 0).length;
    const totalPendingCustomers = enrichedCustomers.filter(
      (c) => (c.cable?.outstanding ?? 0) > 0 || (c.internet?.outstanding ?? 0) > 0,
    ).length;
    const totalPendingAmount = roundMoney(cablePendingAmount + internetPendingAmount);

    const userTodayCash = roundMoney(
      userTodaysPayments
        .filter((p) => p.method === PaymentMethod.CASH)
        .reduce((s, p) => s + toNum(p.totalAmount), 0),
    );
    const userTodayUpi = roundMoney(
      userTodaysPayments
        .filter((p) => p.method === PaymentMethod.UPI)
        .reduce((s, p) => s + toNum(p.totalAmount), 0),
    );
    const userTodayTotal = roundMoney(userTodayCash + userTodayUpi);
    const userTodayCable = roundMoney(
      userTodaysPayments.reduce((s, p) => s + toNum(p.cableAmount), 0),
    );
    const userTodayInternet = roundMoney(
      userTodaysPayments.reduce((s, p) => s + toNum(p.internetAmount), 0),
    );

    res.json({
      summary: {
        totalCustomers,
        activeCustomers,
        cableTotalCustomers,
        cableActiveCustomers,
        cablePaidCustomers,
        cableDeactiveCustomers,
        internetTotalCustomers,
        internetActiveCustomers,
        internetPaidCustomers,
        internetDeactiveCustomers,
        todaysCollection,
        todaysCableCollection,
        todaysInternetCollection,
        todaysCashCollection,
        todaysUpiCollection,
        todaysPaymentCount: todaysConsolidatedPayments.length,
        todaysApprovedCollection,
        todaysPendingApprovalCollection,
        todaysApprovedCount: todaysApprovedOnly.length,
        todaysPendingCount: todaysPendingOnly.length,
        currentMonth,
        monthTotalBilled,
        monthCableTotal,
        monthInternetTotal,
        monthCollection,
        monthCableCollection,
        monthInternetCollection,
        monthPendingApprovalCollection,
        monthCablePendingApproval,
        monthInternetPendingApproval,
        totalPendingAmount,
        totalPendingCustomers,
        cablePendingAmount,
        internetPendingAmount,
        cablePendingCustomers,
        internetPendingCustomers,
        paymentsAwaitingApproval: pendingApprovalsCount,
        pendingHandoversCount,
        todayDate: todayStr,
        workerTodayStats: {
          totalCollected: userTodayTotal,
          cableAmount: userTodayCable,
          internetAmount: userTodayInternet,
          cashAmount: userTodayCash,
          upiAmount: userTodayUpi,
          totalCount: userTodaysPayments.length,
          approvedCount: userTodaysPayments.filter(
            (p) => p.approvalStatus === ApprovalStatus.APPROVED,
          ).length,
          pendingCount: userTodaysPayments.filter(
            (p) =>
              p.approvalStatus === ApprovalStatus.PENDING_APPROVAL ||
              p.approvalStatus === ApprovalStatus.CORRECTION_REQUESTED,
          ).length,
          customersVisitedToday: new Set(userTodaysPayments.map((p) => p.customerId)).size,
          latestHandoverStatus: userTodaysHandovers[0]?.status ?? null,
          submittedTotal: userTodaysHandovers.reduce(
            (s, h) => roundMoney(s + toNum(h.cashCollected) + toNum(h.upiCollected)),
            0,
          ),
        },
      },
      recentActivity: recentAuditLogs.map((log) => ({
        id: log.id,
        action: log.action,
        entityType: log.entityType,
        summary: log.summary,
        actorName: log.actor?.name ?? 'System',
        createdAt: log.createdAt,
      })),
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.get('/', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    const enriched = await fetchEnrichedCustomers(prisma, req.authUser!);
    res.json({ customers: enriched });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.get('/pending', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureCurrentMonthBills(prisma);
    const todayStr = getTodayIST();
    const todayStart = parseISTDateToUTC(todayStr, false);

    const customerWhere =
      req.authUser!.role === UserRole.WORKER
        ? { OR: [{ assignedWorkerId: req.authUser!.id }, { assignedWorkerId: null }] }
        : {};

    const [customers, advanceAllocs, pendingPayments, approvedPayments] = await Promise.all([
      prisma.customer.findMany({
        where: customerWhere,
        orderBy: { customerCode: 'asc' },
        select: {
          id: true,
          customerCode: true,
          name: true,
          mobile: true,
          area: true,
          cableSubscription: {
            select: {
              monthlyCharge: true,
              isActive: true,
              lastPaymentDate: true,
              lastPaymentAmount: true,
              nextDueDate: true,
            },
          },
          internetSubscription: {
            select: {
              monthlyCharge: true,
              isActive: true,
              lastPaymentDate: true,
              lastPaymentAmount: true,
              nextDueDate: true,
            },
          },
          monthlyBills: {
            orderBy: { billingMonth: 'asc' },
            select: {
              serviceType: true,
              billingMonth: true,
              totalAmount: true,
              paidAmount: true,
              status: true,
              dueDate: true,
            },
          },
        },
      }),
      prisma.paymentAllocation.findMany({
        where: {
          billId: null,
          payment: { approvalStatus: ApprovalStatus.APPROVED },
        },
        select: {
          serviceType: true,
          amount: true,
          payment: { select: { customerId: true } },
        },
      }),
      prisma.payment.findMany({
        where: {
          approvalStatus: {
            in: [ApprovalStatus.PENDING_APPROVAL, ApprovalStatus.CORRECTION_REQUESTED],
          },
        },
        select: {
          customerId: true,
          cableAmount: true,
          internetAmount: true,
        },
      }),
      prisma.payment.findMany({
        where: {
          approvalStatus: ApprovalStatus.APPROVED,
          customer: customerWhere,
        },
        orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
        select: {
          customerId: true,
          paymentDate: true,
          cableAmount: true,
          internetAmount: true,
        },
      }),
    ]);

    const advMap = new Map<string, number>();
    for (const a of advanceAllocs) {
      const key = `${a.payment.customerId}:${a.serviceType}`;
      advMap.set(key, roundMoney((advMap.get(key) ?? 0) + toNum(a.amount)));
    }

    const unapprovedMap = new Map<string, number>();
    for (const p of pendingPayments) {
      const cAmt = toNum(p.cableAmount);
      const iAmt = toNum(p.internetAmount);
      if (cAmt > 0) {
        const key = `${p.customerId}:CABLE`;
        unapprovedMap.set(key, roundMoney((unapprovedMap.get(key) ?? 0) + cAmt));
      }
      if (iAmt > 0) {
        const key = `${p.customerId}:INTERNET`;
        unapprovedMap.set(key, roundMoney((unapprovedMap.get(key) ?? 0) + iAmt));
      }
    }

    const lastApprovedMap = new Map<string, { date: string; amount: number }>();
    for (const p of approvedPayments) {
      const cAmt = toNum(p.cableAmount);
      const iAmt = toNum(p.internetAmount);
      const pDate = formatDateIST(p.paymentDate);
      if (cAmt > 0 && !lastApprovedMap.has(`${p.customerId}:CABLE`)) {
        lastApprovedMap.set(`${p.customerId}:CABLE`, { date: pDate, amount: cAmt });
      }
      if (iAmt > 0 && !lastApprovedMap.has(`${p.customerId}:INTERNET`)) {
        lastApprovedMap.set(`${p.customerId}:INTERNET`, { date: pDate, amount: iAmt });
      }
    }

    interface PendingRowDraft {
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

    const cablePending: PendingRowDraft[] = [];
    const internetPending: PendingRowDraft[] = [];
    const pendingCustomerIds = new Set<string>();
    const overdueCustomerIds = new Set<string>();
    const partialCustomerIds = new Set<string>();
    let bothPendingCustomers = 0;

    for (const c of customers) {
      const evaluateService = (serviceType: 'CABLE' | 'INTERNET') => {
        const sub = serviceType === 'CABLE' ? c.cableSubscription : c.internetSubscription;
        if (!sub) return null;

        let billDue = 0;
        let paidOnPendingBills = 0;
        let hasOverdue = false;
        let hasPartial = false;
        const pendingMonths: string[] = [];

        for (const b of c.monthlyBills) {
          if (b.serviceType !== serviceType) continue;
          const total = toNum(b.totalAmount);
          const paid = toNum(b.paidAmount);
          const due = Math.max(0, roundMoney(total - paid));
          if (due > 0) {
            billDue = roundMoney(billDue + due);
            pendingMonths.push(b.billingMonth);
            if (paid > 0) {
              paidOnPendingBills = roundMoney(paidOnPendingBills + paid);
              hasPartial = true;
            }
            if (b.status === 'PARTIALLY_PAID') {
              hasPartial = true;
            }
            if (b.status === 'OVERDUE' || (b.dueDate && b.dueDate < todayStart)) {
              hasOverdue = true;
            }
          }
        }

        const adv = advMap.get(`${c.id}:${serviceType}`) ?? 0;
        const outstanding = Math.max(0, roundMoney(billDue - adv));
        if (outstanding <= 0) return null;

        if (sub.nextDueDate && sub.nextDueDate < todayStart) {
          hasOverdue = true;
        }

        const lastApproved = lastApprovedMap.get(`${c.id}:${serviceType}`);
        const fallbackDate = sub.lastPaymentDate ? formatDateIST(sub.lastPaymentDate) : null;
        const fallbackAmount =
          sub.lastPaymentAmount !== null ? toNum(sub.lastPaymentAmount) : null;

        const paymentStatus: 'OVERDUE' | 'PARTIALLY_PAID' | 'UNPAID' = hasOverdue
          ? 'OVERDUE'
          : hasPartial
            ? 'PARTIALLY_PAID'
            : 'UNPAID';

        return {
          customerId: c.id,
          customerCode: c.customerCode,
          name: c.name,
          mobile: c.mobile,
          area: c.area,
          isActive: sub.isActive,
          serviceType,
          hasBothPending: false,
          pendingMonthsCount: pendingMonths.length,
          pendingMonths,
          monthlyBill: sub.monthlyCharge !== null ? toNum(sub.monthlyCharge) : 0,
          outstanding,
          totalCombinedOutstanding: outstanding,
          pendingApprovalAmount: unapprovedMap.get(`${c.id}:${serviceType}`) ?? 0,
          paidOnPendingBills,
          paymentStatus,
          hasOverdue,
          hasPartial,
          lastPaymentDate: lastApproved?.date ?? fallbackDate,
          lastPaymentAmount: lastApproved?.amount ?? fallbackAmount,
          nextDueDate: sub.nextDueDate ? formatDateIST(sub.nextDueDate) : null,
        };
      };

      const cableRow = evaluateService('CABLE');
      const internetRow = evaluateService('INTERNET');

      if (!cableRow && !internetRow) continue;

      pendingCustomerIds.add(c.id);
      const both = Boolean(cableRow && internetRow);
      if (both) bothPendingCustomers++;

      const combined = roundMoney((cableRow?.outstanding ?? 0) + (internetRow?.outstanding ?? 0));

      if (cableRow) {
        cableRow.hasBothPending = both;
        cableRow.totalCombinedOutstanding = combined;
        cablePending.push(cableRow);
        if (cableRow.hasOverdue) overdueCustomerIds.add(c.id);
        if (cableRow.hasPartial) partialCustomerIds.add(c.id);
      }

      if (internetRow) {
        internetRow.hasBothPending = both;
        internetRow.totalCombinedOutstanding = combined;
        internetPending.push(internetRow);
        if (internetRow.hasOverdue) overdueCustomerIds.add(c.id);
        if (internetRow.hasPartial) partialCustomerIds.add(c.id);
      }
    }

    cablePending.sort((a, b) => b.outstanding - a.outstanding || a.customerCode.localeCompare(b.customerCode));
    internetPending.sort((a, b) => b.outstanding - a.outstanding || a.customerCode.localeCompare(b.customerCode));

    const cablePendingAmount = roundMoney(cablePending.reduce((s, r) => s + r.outstanding, 0));
    const internetPendingAmount = roundMoney(internetPending.reduce((s, r) => s + r.outstanding, 0));

    res.json({
      summary: {
        totalPendingCustomers: pendingCustomerIds.size,
        totalOutstanding: roundMoney(cablePendingAmount + internetPendingAmount),
        cablePendingCustomers: cablePending.length,
        cablePendingAmount,
        internetPendingCustomers: internetPending.length,
        internetPendingAmount,
        bothPendingCustomers,
        overdueCustomers: overdueCustomerIds.size,
        partialCustomers: partialCustomerIds.size,
      },
      cablePending,
      internetPending,
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.get('/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);
    const id = String(req.params.id);

    await ensureCurrentMonthBills(prisma, { customerId: id });

    const customer = await prisma.customer.findUnique({
      where: { id },
      include: {
        assignedWorker: { select: { id: true, name: true, username: true } },
        cableSubscription: true,
        internetSubscription: true,
        monthlyBills: {
          orderBy: [{ billingMonth: 'desc' }, { serviceType: 'asc' }],
          include: {
            adjustments: {
              orderBy: { createdAt: 'desc' },
              include: { adjustedBy: { select: { name: true } } },
            },
          },
        },
        payments: {
          orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
          include: {
            enteredBy: { select: { name: true, role: true } },
            reviewedBy: { select: { name: true } },
            allocations: {
              include: {
                bill: { select: { billingMonth: true, serviceType: true } },
              },
            },
          },
        },
      },
    });

    if (!customer) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    if (
      req.authUser!.role === UserRole.WORKER &&
      customer.assignedWorkerId &&
      customer.assignedWorkerId !== req.authUser!.id
    ) {
      res.status(403).json({ error: 'You do not have access to this customer record.' });
      return;
    }

    const [cableBilledOut, internetBilledOut, statusHistory] = await prisma.$transaction(
      async (tx) => {
        const [cableOut, internetOut, logs] = await Promise.all([
          getServiceOutstanding(tx, customer.id, ServiceType.CABLE),
          getServiceOutstanding(tx, customer.id, ServiceType.INTERNET),
          tx.auditLog.findMany({
            where: {
              entityType: 'Customer',
              entityId: customer.id,
              action: 'SERVICE_STATUS_CHANGED',
            },
            orderBy: { createdAt: 'desc' },
            take: 50,
            include: {
              actor: { select: { name: true, role: true } },
            },
          }),
        ]);
        return [cableOut, internetOut, logs];
      },
    );

    const openWorkerPayments = customer.payments.filter(
      (p) =>
        p.approvalStatus === ApprovalStatus.PENDING_APPROVAL ||
        p.approvalStatus === ApprovalStatus.CORRECTION_REQUESTED,
    );
    const pendingCableAmt = roundMoney(
      openWorkerPayments.reduce((s, p) => s + toNum(p.cableAmount), 0),
    );
    const pendingInternetAmt = roundMoney(
      openWorkerPayments.reduce((s, p) => s + toNum(p.internetAmount), 0),
    );
    const cableOutstanding = roundMoney(cableBilledOut - pendingCableAmt);
    const internetOutstanding = roundMoney(internetBilledOut - pendingInternetAmt);

    res.json({
      customer: {
        ...customer,
        registrationDate: formatDateIST(customer.registrationDate),
        cableSubscription: customer.cableSubscription
          ? {
              ...customer.cableSubscription,
              monthlyCharge:
                customer.cableSubscription.monthlyCharge !== null
                  ? toNum(customer.cableSubscription.monthlyCharge)
                  : null,
              lastPaymentDate: formatDateIST(customer.cableSubscription.lastPaymentDate),
              lastPaymentAmount:
                customer.cableSubscription.lastPaymentAmount !== null
                  ? toNum(customer.cableSubscription.lastPaymentAmount)
                  : null,
              nextDueDate: formatDateIST(customer.cableSubscription.nextDueDate),
              outstanding: cableOutstanding,
              pendingApprovalAmount: pendingCableAmt,
            }
          : null,
        internetSubscription: customer.internetSubscription
          ? {
              ...customer.internetSubscription,
              monthlyCharge:
                customer.internetSubscription.monthlyCharge !== null
                  ? toNum(customer.internetSubscription.monthlyCharge)
                  : null,
              lastPaymentDate: formatDateIST(customer.internetSubscription.lastPaymentDate),
              lastPaymentAmount:
                customer.internetSubscription.lastPaymentAmount !== null
                  ? toNum(customer.internetSubscription.lastPaymentAmount)
                  : null,
              nextDueDate: formatDateIST(customer.internetSubscription.nextDueDate),
              outstanding: internetOutstanding,
              pendingApprovalAmount: pendingInternetAmt,
            }
          : null,
        monthlyBills: customer.monthlyBills.map((b) => ({
          ...b,
          baseAmount: toNum(b.baseAmount),
          adjustmentAmount: toNum(b.adjustmentAmount),
          totalAmount: toNum(b.totalAmount),
          paidAmount: toNum(b.paidAmount),
          dueDate: formatDateIST(b.dueDate),
          adjustments: b.adjustments.map((adj) => ({
            ...adj,
            amount: toNum(adj.amount),
          })),
        })),
        payments: customer.payments.map((p) => ({
          ...p,
          totalAmount: toNum(p.totalAmount),
          cableAmount: toNum(p.cableAmount),
          internetAmount: toNum(p.internetAmount),
          paymentDate: formatDateIST(p.paymentDate),
          upiRecipient: (p.upiRecipient === 'BALAJI' || p.upiRecipient === 'NITHEESH') ? p.upiRecipient : null,
          cablePrevOutstanding:
            p.cablePrevOutstanding !== null ? toNum(p.cablePrevOutstanding) : null,
          cableRemainingOutstanding:
            p.cableRemainingOutstanding !== null ? toNum(p.cableRemainingOutstanding) : null,
          internetPrevOutstanding:
            p.internetPrevOutstanding !== null ? toNum(p.internetPrevOutstanding) : null,
          internetRemainingOutstanding:
            p.internetRemainingOutstanding !== null ? toNum(p.internetRemainingOutstanding) : null,
          allocations: p.allocations.map((a) => ({
            ...a,
            amount: toNum(a.amount),
          })),
        })),
        statusHistory: statusHistory.map((log) => {
          const det = (log.details ?? {}) as {
            serviceType?: string;
            previousStatus?: string;
            newStatus?: string;
            reason?: string | null;
          };
          return {
            id: log.id,
            serviceType: (det.serviceType === 'INTERNET' ? 'INTERNET' : 'CABLE') as
              | 'CABLE'
              | 'INTERNET',
            previousStatus: det.previousStatus ?? 'UNKNOWN',
            newStatus: det.newStatus ?? 'UNKNOWN',
            reason: det.reason ?? null,
            changedByName: log.actor?.name ?? 'System',
            changedByRole: log.actor?.role ?? 'OWNER',
            changedAt: log.createdAt,
          };
        }),
      },
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const customerSchema = z.object({
  name: z.string().trim().min(1, 'Customer name is required').max(150),
  mobile: z.string().trim().max(20).optional().nullable(),
  alternateMobile: z.string().trim().max(20).optional().nullable(),
  area: z.string().trim().max(100).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  registrationDate: z.string().trim().optional(),
  isActive: z.boolean().optional(),
  assignedWorkerId: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  cable: z
    .object({
      enabled: z.boolean(),
      stbNumber: z.string().trim().max(80).optional().nullable(),
      connectionNumber: z.string().trim().max(80).optional().nullable(),
      monthlyCharge: z.number().min(0).optional().nullable(),
      isActive: z.boolean().optional(),
      nextDueDate: z.string().trim().optional().nullable(),
      notes: z.string().trim().max(300).optional().nullable(),
    })
    .optional(),
  internet: z
    .object({
      enabled: z.boolean(),
      broadbandUsername: z.string().trim().max(80).optional().nullable(),
      planName: z.string().trim().max(80).optional().nullable(),
      speed: z.string().trim().max(40).optional().nullable(),
      monthlyCharge: z.number().min(0).optional().nullable(),
      isActive: z.boolean().optional(),
      nextDueDate: z.string().trim().optional().nullable(),
      notes: z.string().trim().max(300).optional().nullable(),
    })
    .optional(),
});

router.post('/', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = customerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid customer data.' });
    return;
  }

  const d = parsed.data;
  if (!d.cable?.enabled && !d.internet?.enabled) {
    res.status(400).json({ error: 'Please enable at least Cable TV or Internet Broadband service.' });
    return;
  }

  try {
    const prisma = getPrisma();
    const created = await prisma.$transaction(async (tx) => {
      const code = await generateNextCustomerCode(tx);
      const regDate = d.registrationDate ? parseISTDateToUTC(d.registrationDate) : new Date();

      const customer = await tx.customer.create({
        data: {
          customerCode: code,
          name: d.name,
          mobile: d.mobile || null,
          alternateMobile: d.alternateMobile || null,
          area: d.area || null,
          address: d.address || null,
          registrationDate: regDate,
          isActive: d.isActive ?? true,
          assignedWorkerId: d.assignedWorkerId || null,
          notes: d.notes || null,
        },
      });

      if (d.cable?.enabled) {
        await tx.cableSubscription.create({
          data: {
            customerId: customer.id,
            stbNumber: d.cable.stbNumber || null,
            connectionNumber: d.cable.connectionNumber || null,
            monthlyCharge:
              d.cable.monthlyCharge !== undefined && d.cable.monthlyCharge !== null
                ? d.cable.monthlyCharge
                : null,
            isActive: d.cable.isActive ?? true,
            nextDueDate: d.cable.nextDueDate ? parseISTDateToUTC(d.cable.nextDueDate) : null,
            notes: d.cable.notes || null,
          },
        });
      }

      if (d.internet?.enabled) {
        await tx.internetSubscription.create({
          data: {
            customerId: customer.id,
            broadbandUsername: d.internet.broadbandUsername || null,
            planName: d.internet.planName || null,
            speed: d.internet.speed || null,
            monthlyCharge:
              d.internet.monthlyCharge !== undefined && d.internet.monthlyCharge !== null
                ? d.internet.monthlyCharge
                : null,
            isActive: d.internet.isActive ?? true,
            nextDueDate: d.internet.nextDueDate ? parseISTDateToUTC(d.internet.nextDueDate) : null,
            notes: d.internet.notes || null,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'CUSTOMER_CREATED',
          entityType: 'Customer',
          entityId: customer.id,
          summary: `Added customer ${customer.name} (${customer.customerCode}).`,
        },
      });

      await ensureCurrentMonthBills(tx, { customerId: customer.id });

      return customer;
    });

    res.status(201).json({ customer: created });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.patch('/:id', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = customerSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid customer update.' });
    return;
  }

  const customerId = String(req.params.id);
  const d = parsed.data;

  try {
    const prisma = getPrisma();
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.customer.findUnique({
        where: { id: customerId },
        include: { cableSubscription: true, internetSubscription: true },
      });

      if (!existing) {
        throw new Error('NOT_FOUND');
      }

      const customer = await tx.customer.update({
        where: { id: customerId },
        data: {
          ...(d.name !== undefined ? { name: d.name } : {}),
          ...(d.mobile !== undefined ? { mobile: d.mobile || null } : {}),
          ...(d.alternateMobile !== undefined ? { alternateMobile: d.alternateMobile || null } : {}),
          ...(d.area !== undefined ? { area: d.area || null } : {}),
          ...(d.address !== undefined ? { address: d.address || null } : {}),
          ...(d.registrationDate ? { registrationDate: parseISTDateToUTC(d.registrationDate) } : {}),
          ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
          ...(d.assignedWorkerId !== undefined ? { assignedWorkerId: d.assignedWorkerId || null } : {}),
          ...(d.notes !== undefined ? { notes: d.notes || null } : {}),
        },
      });

      let finalCableActive = existing.cableSubscription?.isActive ?? false;
      let finalInternetActive = existing.internetSubscription?.isActive ?? false;

      if (d.cable) {
        if (d.cable.enabled) {
          const prevCableActive = existing.cableSubscription?.isActive ?? true;
          const nextCableActive =
            d.cable.isActive !== undefined ? d.cable.isActive : prevCableActive;
          finalCableActive = nextCableActive;

          await tx.cableSubscription.upsert({
            where: { customerId: customer.id },
            create: {
              customerId: customer.id,
              stbNumber: d.cable.stbNumber || null,
              connectionNumber: d.cable.connectionNumber || null,
              monthlyCharge: d.cable.monthlyCharge ?? null,
              isActive: nextCableActive,
              nextDueDate: d.cable.nextDueDate ? parseISTDateToUTC(d.cable.nextDueDate) : null,
              notes: d.cable.notes || null,
            },
            update: {
              stbNumber: d.cable.stbNumber !== undefined ? d.cable.stbNumber || null : undefined,
              connectionNumber:
                d.cable.connectionNumber !== undefined ? d.cable.connectionNumber || null : undefined,
              monthlyCharge: d.cable.monthlyCharge !== undefined ? d.cable.monthlyCharge : undefined,
              isActive: d.cable.isActive !== undefined ? d.cable.isActive : undefined,
              nextDueDate:
                d.cable.nextDueDate !== undefined
                  ? d.cable.nextDueDate
                    ? parseISTDateToUTC(d.cable.nextDueDate)
                    : null
                  : undefined,
              notes: d.cable.notes !== undefined ? d.cable.notes || null : undefined,
            },
          });

          if (existing.cableSubscription && existing.cableSubscription.isActive !== nextCableActive) {
            await tx.auditLog.create({
              data: {
                actorId: req.authUser!.id,
                action: 'SERVICE_STATUS_CHANGED',
                entityType: 'Customer',
                entityId: customer.id,
                summary: `Changed Cable TV status for ${customer.name} (${customer.customerCode}) from ${
                  prevCableActive ? 'Active' : 'Deactive'
                } to ${nextCableActive ? 'Active' : 'Deactive'}.`,
                details: {
                  serviceType: 'CABLE',
                  previousStatus: prevCableActive ? 'ACTIVE' : 'DEACTIVE',
                  newStatus: nextCableActive ? 'ACTIVE' : 'DEACTIVE',
                  reason: 'Updated via customer edit form',
                },
              },
            });
          }
        } else if (existing.cableSubscription) {
          finalCableActive = false;
          await tx.cableSubscription.update({
            where: { customerId: customer.id },
            data: { isActive: false },
          });
          if (existing.cableSubscription.isActive) {
            await tx.auditLog.create({
              data: {
                actorId: req.authUser!.id,
                action: 'SERVICE_STATUS_CHANGED',
                entityType: 'Customer',
                entityId: customer.id,
                summary: `Changed Cable TV status for ${customer.name} (${customer.customerCode}) from Active to Deactive.`,
                details: {
                  serviceType: 'CABLE',
                  previousStatus: 'ACTIVE',
                  newStatus: 'DEACTIVE',
                  reason: 'Updated via customer edit form',
                },
              },
            });
          }
        }
      }

      if (d.internet) {
        if (d.internet.enabled) {
          const prevInternetActive = existing.internetSubscription?.isActive ?? true;
          const nextInternetActive =
            d.internet.isActive !== undefined ? d.internet.isActive : prevInternetActive;
          finalInternetActive = nextInternetActive;

          await tx.internetSubscription.upsert({
            where: { customerId: customer.id },
            create: {
              customerId: customer.id,
              broadbandUsername: d.internet.broadbandUsername || null,
              planName: d.internet.planName || null,
              speed: d.internet.speed || null,
              monthlyCharge: d.internet.monthlyCharge ?? null,
              isActive: nextInternetActive,
              nextDueDate: d.internet.nextDueDate ? parseISTDateToUTC(d.internet.nextDueDate) : null,
              notes: d.internet.notes || null,
            },
            update: {
              broadbandUsername:
                d.internet.broadbandUsername !== undefined
                  ? d.internet.broadbandUsername || null
                  : undefined,
              planName: d.internet.planName !== undefined ? d.internet.planName || null : undefined,
              speed: d.internet.speed !== undefined ? d.internet.speed || null : undefined,
              monthlyCharge:
                d.internet.monthlyCharge !== undefined ? d.internet.monthlyCharge : undefined,
              isActive: d.internet.isActive !== undefined ? d.internet.isActive : undefined,
              nextDueDate:
                d.internet.nextDueDate !== undefined
                  ? d.internet.nextDueDate
                    ? parseISTDateToUTC(d.internet.nextDueDate)
                    : null
                  : undefined,
              notes: d.internet.notes !== undefined ? d.internet.notes || null : undefined,
            },
          });

          if (
            existing.internetSubscription &&
            existing.internetSubscription.isActive !== nextInternetActive
          ) {
            await tx.auditLog.create({
              data: {
                actorId: req.authUser!.id,
                action: 'SERVICE_STATUS_CHANGED',
                entityType: 'Customer',
                entityId: customer.id,
                summary: `Changed Internet Broadband status for ${customer.name} (${customer.customerCode}) from ${
                  prevInternetActive ? 'Active' : 'Deactive'
                } to ${nextInternetActive ? 'Active' : 'Deactive'}.`,
                details: {
                  serviceType: 'INTERNET',
                  previousStatus: prevInternetActive ? 'ACTIVE' : 'DEACTIVE',
                  newStatus: nextInternetActive ? 'ACTIVE' : 'DEACTIVE',
                  reason: 'Updated via customer edit form',
                },
              },
            });
          }
        } else if (existing.internetSubscription) {
          finalInternetActive = false;
          await tx.internetSubscription.update({
            where: { customerId: customer.id },
            data: { isActive: false },
          });
          if (existing.internetSubscription.isActive) {
            await tx.auditLog.create({
              data: {
                actorId: req.authUser!.id,
                action: 'SERVICE_STATUS_CHANGED',
                entityType: 'Customer',
                entityId: customer.id,
                summary: `Changed Internet Broadband status for ${customer.name} (${customer.customerCode}) from Active to Deactive.`,
                details: {
                  serviceType: 'INTERNET',
                  previousStatus: 'ACTIVE',
                  newStatus: 'DEACTIVE',
                  reason: 'Updated via customer edit form',
                },
              },
            });
          }
        }
      }

      if (d.cable || d.internet) {
        await tx.customer.update({
          where: { id: customer.id },
          data: { isActive: finalCableActive || finalInternetActive },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'CUSTOMER_UPDATED',
          entityType: 'Customer',
          entityId: customer.id,
          summary: `Updated customer ${customer.name} (${customer.customerCode}).`,
        },
      });

      await ensureCurrentMonthBills(tx, { customerId: customer.id });

      return customer;
    });

    res.json({ customer: updated });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const serviceStatusSchema = z.object({
  serviceType: z.enum(['CABLE', 'INTERNET']),
  isActive: z.boolean(),
  reason: z.string().trim().max(300).optional().nullable(),
});

router.patch('/:id/service-status', requireAuth, async (req: AuthedRequest, res) => {
  if (req.authUser!.role !== UserRole.OWNER) {
    res.status(403).json({ error: 'Only the Owner can change customer service status.' });
    return;
  }

  const parsed = serviceStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid service status update.' });
    return;
  }

  const customerId = String(req.params.id);
  const { serviceType, isActive, reason } = parsed.data;

  try {
    const prisma = getPrisma();
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.customer.findUnique({
        where: { id: customerId },
        include: { cableSubscription: true, internetSubscription: true },
      });

      if (!existing) {
        throw new Error('NOT_FOUND');
      }

      if (serviceType === 'CABLE') {
        if (!existing.cableSubscription) {
          throw new Error('NO_SERVICE');
        }
        const prevActive = existing.cableSubscription.isActive;
        if (prevActive === isActive) {
          return {
            unchanged: true,
            previousStatus: prevActive ? 'ACTIVE' : 'DEACTIVE',
            newStatus: isActive ? 'ACTIVE' : 'DEACTIVE',
          };
        }

        // Update ONLY Cable TV status; never touch Internet status, bills, or payments
        await tx.cableSubscription.update({
          where: { customerId },
          data: { isActive },
        });

        const internetActive = existing.internetSubscription?.isActive ?? false;
        await tx.customer.update({
          where: { id: customerId },
          data: { isActive: isActive || internetActive },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.authUser!.id,
            action: 'SERVICE_STATUS_CHANGED',
            entityType: 'Customer',
            entityId: customerId,
            summary: `Changed Cable TV status for ${existing.name} (${existing.customerCode}) from ${
              prevActive ? 'Active' : 'Deactive'
            } to ${isActive ? 'Active' : 'Deactive'}.${reason ? ` Note: ${reason}` : ''}`,
            details: {
              serviceType: 'CABLE',
              previousStatus: prevActive ? 'ACTIVE' : 'DEACTIVE',
              newStatus: isActive ? 'ACTIVE' : 'DEACTIVE',
              reason: reason || null,
            },
          },
        });

        if (isActive) {
          await ensureCurrentMonthBills(tx, { customerId });
        }

        return {
          unchanged: false,
          previousStatus: prevActive ? 'ACTIVE' : 'DEACTIVE',
          newStatus: isActive ? 'ACTIVE' : 'DEACTIVE',
        };
      } else {
        if (!existing.internetSubscription) {
          throw new Error('NO_SERVICE');
        }
        const prevActive = existing.internetSubscription.isActive;
        if (prevActive === isActive) {
          return {
            unchanged: true,
            previousStatus: prevActive ? 'ACTIVE' : 'DEACTIVE',
            newStatus: isActive ? 'ACTIVE' : 'DEACTIVE',
          };
        }

        // Update ONLY Internet status; never touch Cable TV status, bills, or payments
        await tx.internetSubscription.update({
          where: { customerId },
          data: { isActive },
        });

        const cableActive = existing.cableSubscription?.isActive ?? false;
        await tx.customer.update({
          where: { id: customerId },
          data: { isActive: cableActive || isActive },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.authUser!.id,
            action: 'SERVICE_STATUS_CHANGED',
            entityType: 'Customer',
            entityId: customerId,
            summary: `Changed Internet Broadband status for ${existing.name} (${existing.customerCode}) from ${
              prevActive ? 'Active' : 'Deactive'
            } to ${isActive ? 'Active' : 'Deactive'}.${reason ? ` Note: ${reason}` : ''}`,
            details: {
              serviceType: 'INTERNET',
              previousStatus: prevActive ? 'ACTIVE' : 'DEACTIVE',
              newStatus: isActive ? 'ACTIVE' : 'DEACTIVE',
              reason: reason || null,
            },
          },
        });

        if (isActive) {
          await ensureCurrentMonthBills(tx, { customerId });
        }

        return {
          unchanged: false,
          previousStatus: prevActive ? 'ACTIVE' : 'DEACTIVE',
          newStatus: isActive ? 'ACTIVE' : 'DEACTIVE',
        };
      }
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    if (err instanceof Error && err.message === 'NO_SERVICE') {
      res.status(400).json({ error: `Customer does not have a ${serviceType} subscription.` });
      return;
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

export default router;
