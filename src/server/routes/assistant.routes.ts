import { Router } from 'express';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { ApprovalStatus, HandoverStatus, PaymentMethod, ServiceType, UserRole } from '@prisma/client';
import { requireAuth, type AuthedRequest } from '../auth.ts';
import {
  ensureCurrentMonthBills,
  roundMoney,
  toNum,
} from '../billing-engine.ts';
import {
  formatDateIST,
  getCurrentMonthIST,
  getTodayIST,
  parseISTDateToUTC,
} from '../time.ts';
import { classifyPrismaError, getPrisma } from '../prisma.ts';

const router = Router();

const BUSINESS_WHATSAPP_LABEL = '8907358175';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function gatherOperationalSnapshot(user: NonNullable<AuthedRequest['authUser']>, queryText?: string) {
  const prisma = getPrisma();
  await ensureCurrentMonthBills(prisma);

  const isOwner = user.role === UserRole.OWNER;
  const todayStr = getTodayIST();
  const todayStart = parseISTDateToUTC(todayStr, false);
  const todayEnd = parseISTDateToUTC(todayStr, true);
  const currentMonth = getCurrentMonthIST();
  const monthStart = parseISTDateToUTC(`${currentMonth}-01`, false);
  const [yr, mo] = currentMonth.split('-').map(Number);
  const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const monthEnd = parseISTDateToUTC(`${currentMonth}-${String(lastDay).padStart(2, '0')}`, true);

  const customerWhere = isOwner
    ? {}
    : { OR: [{ assignedWorkerId: user.id }, { assignedWorkerId: null }] };

  const [customers, advanceAllocs, recentPayments, handovers, monthBills] = await Promise.all([
    prisma.customer.findMany({
      where: customerWhere,
      orderBy: { customerCode: 'asc' },
      include: {
        cableSubscription: true,
        internetSubscription: true,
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
      where: { billId: null, payment: { approvalStatus: ApprovalStatus.APPROVED } },
      select: { serviceType: true, amount: true, payment: { select: { customerId: true } } },
    }),
    prisma.payment.findMany({
      where: {
        customer: customerWhere,
        paymentDate: { gte: new Date(todayStart.getTime() - 45 * 86400000), lte: todayEnd },
      },
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
      include: {
        customer: { select: { id: true, customerCode: true, name: true, mobile: true, area: true } },
        enteredBy: { select: { name: true, role: true } },
      },
    }),
    prisma.dailyHandover.findMany({
      where: isOwner ? {} : { workerId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { worker: { select: { name: true } } },
    }),
    prisma.monthlyBill.findMany({
      where: { billingMonth: currentMonth, customer: customerWhere },
      select: {
        customerId: true,
        serviceType: true,
        totalAmount: true,
        paidAmount: true,
        status: true,
      },
    }),
  ]);

  const advMap = new Map<string, number>();
  for (const a of advanceAllocs) {
    const key = `${a.payment.customerId}:${a.serviceType}`;
    advMap.set(key, roundMoney((advMap.get(key) ?? 0) + toNum(a.amount)));
  }

  // Evaluate customer balances & issues
  const enriched = customers.map((c) => {
    const cableBillDue = c.monthlyBills
      .filter((b) => b.serviceType === ServiceType.CABLE)
      .reduce((s, b) => roundMoney(s + Math.max(0, toNum(b.totalAmount) - toNum(b.paidAmount))), 0);
    const internetBillDue = c.monthlyBills
      .filter((b) => b.serviceType === ServiceType.INTERNET)
      .reduce((s, b) => roundMoney(s + Math.max(0, toNum(b.totalAmount) - toNum(b.paidAmount))), 0);

    const cableAdv = advMap.get(`${c.id}:CABLE`) ?? 0;
    const internetAdv = advMap.get(`${c.id}:INTERNET`) ?? 0;
    const cableOutstanding = c.cableSubscription ? Math.max(0, roundMoney(cableBillDue - cableAdv)) : 0;
    const internetOutstanding = c.internetSubscription
      ? Math.max(0, roundMoney(internetBillDue - internetAdv))
      : 0;
    const totalOutstanding = roundMoney(cableOutstanding + internetOutstanding);

    const overdueMonths = c.monthlyBills
      .filter((b) => {
        const due = Math.max(0, roundMoney(toNum(b.totalAmount) - toNum(b.paidAmount)));
        return due > 0 && (b.status === 'OVERDUE' || (b.dueDate && b.dueDate < todayStart));
      })
      .map((b) => `${b.serviceType}:${b.billingMonth}`);

    const unpaidMonths = c.monthlyBills
      .filter((b) => roundMoney(toNum(b.totalAmount) - toNum(b.paidAmount)) > 0)
      .map((b) => `${b.serviceType}:${b.billingMonth}`);

    const dueSoon =
      (c.cableSubscription?.isActive &&
        cableOutstanding > 0 &&
        c.cableSubscription.nextDueDate &&
        c.cableSubscription.nextDueDate <= new Date(todayStart.getTime() + 3 * 86400000)) ||
      (c.internetSubscription?.isActive &&
        internetOutstanding > 0 &&
        c.internetSubscription.nextDueDate &&
        c.internetSubscription.nextDueDate <= new Date(todayStart.getTime() + 3 * 86400000));

    return {
      id: c.id,
      customerCode: c.customerCode,
      name: c.name,
      mobile: c.mobile,
      area: c.area,
      hasCable: Boolean(c.cableSubscription),
      cableActive: Boolean(c.cableSubscription?.isActive),
      cableCharge: c.cableSubscription?.monthlyCharge !== null && c.cableSubscription?.monthlyCharge !== undefined
        ? toNum(c.cableSubscription.monthlyCharge)
        : null,
      cableStb: c.cableSubscription?.stbNumber ?? null,
      cableOutstanding,
      hasInternet: Boolean(c.internetSubscription),
      internetActive: Boolean(c.internetSubscription?.isActive),
      internetCharge:
        c.internetSubscription?.monthlyCharge !== null && c.internetSubscription?.monthlyCharge !== undefined
          ? toNum(c.internetSubscription.monthlyCharge)
          : null,
      internetUsername: c.internetSubscription?.broadbandUsername ?? null,
      internetOutstanding,
      totalOutstanding,
      overdueMonths,
      unpaidMonths,
      dueSoon,
    };
  });

  // Duplicate customers detector
  const byMobile = new Map<string, typeof enriched>();
  const byStb = new Map<string, typeof enriched>();
  const byNameArea = new Map<string, typeof enriched>();
  for (const c of enriched) {
    const mob = c.mobile?.replace(/\D/g, '') ?? '';
    if (mob.length >= 10) {
      const k = mob.slice(-10);
      byMobile.set(k, [...(byMobile.get(k) ?? []), c]);
    }
    if (c.cableStb) {
      const k = c.cableStb.trim().toLowerCase();
      if (k) byStb.set(k, [...(byStb.get(k) ?? []), c]);
    }
    const na = `${normalizeName(c.name)}|${normalizeName(c.area ?? '')}`;
    if (normalizeName(c.name).length >= 3) {
      byNameArea.set(na, [...(byNameArea.get(na) ?? []), c]);
    }
  }

  const duplicateCustomerGroups: Array<{ reason: string; customers: Array<{ id: string; code: string; name: string; mobile: string | null }> }> = [];
  for (const [k, list] of byMobile) {
    if (list.length > 1) {
      duplicateCustomerGroups.push({
        reason: `Same mobile (${k})`,
        customers: list.map((c) => ({ id: c.id, code: c.customerCode, name: c.name, mobile: c.mobile })),
      });
    }
  }
  for (const [k, list] of byStb) {
    if (list.length > 1) {
      duplicateCustomerGroups.push({
        reason: `Same STB (${k.toUpperCase()})`,
        customers: list.map((c) => ({ id: c.id, code: c.customerCode, name: c.name, mobile: c.mobile })),
      });
    }
  }
  for (const [, list] of byNameArea) {
    if (list.length > 1) {
      duplicateCustomerGroups.push({
        reason: `Matching name & area (${list[0].name})`,
        customers: list.map((c) => ({ id: c.id, code: c.customerCode, name: c.name, mobile: c.mobile })),
      });
    }
  }

  // Missing customer info
  const missingInfoCustomers = enriched
    .map((c) => {
      const missing: string[] = [];
      if (!c.mobile) missing.push('mobile');
      if (!c.area) missing.push('area');
      if (c.hasCable && (c.cableCharge === null || c.cableCharge <= 0)) missing.push('cable monthly charge');
      if (c.hasCable && !c.cableStb) missing.push('STB number');
      if (c.hasInternet && (c.internetCharge === null || c.internetCharge <= 0)) missing.push('internet monthly charge');
      return missing.length > 0
        ? { id: c.id, customerCode: c.customerCode, name: c.name, missing }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Billing discrepancies
  const billingDiscrepancies: Array<{ customerId: string; customerCode: string; name: string; issue: string }> = [];
  for (const c of customers) {
    for (const b of c.monthlyBills) {
      const total = toNum(b.totalAmount);
      const paid = toNum(b.paidAmount);
      if (paid > total + 0.01) {
        billingDiscrepancies.push({
          customerId: c.id,
          customerCode: c.customerCode,
          name: c.name,
          issue: `${b.serviceType} ${b.billingMonth}: Paid ₹${paid} exceeds billed ₹${total}`,
        });
      }
      if (b.billingMonth === currentMonth) {
        const sub = b.serviceType === ServiceType.CABLE ? c.cableSubscription : c.internetSubscription;
        const charge = sub?.monthlyCharge !== null && sub?.monthlyCharge !== undefined ? toNum(sub.monthlyCharge) : null;
        if (charge !== null && Math.abs(total - charge) > 0.01) {
          billingDiscrepancies.push({
            customerId: c.id,
            customerCode: c.customerCode,
            name: c.name,
            issue: `${b.serviceType} ${b.billingMonth}: Bill ₹${total} differs from monthly fee ₹${charge}`,
          });
        }
        if (sub && !sub.isActive && total - paid > 0.01) {
          billingDiscrepancies.push({
            customerId: c.id,
            customerCode: c.customerCode,
            name: c.name,
            issue: `${b.serviceType} ${b.billingMonth}: Deactivated service still has unpaid balance ₹${roundMoney(total - paid)}`,
          });
        }
      }
    }
  }

  // Payments analysis
  const validTodayPayments = recentPayments.filter(
    (p) =>
      formatDateIST(p.paymentDate) === todayStr &&
      p.approvalStatus !== ApprovalStatus.REJECTED &&
      p.approvalStatus !== ApprovalStatus.REVERSED,
  );
  const todaysCable = roundMoney(validTodayPayments.reduce((s, p) => s + toNum(p.cableAmount), 0));
  const todaysInternet = roundMoney(validTodayPayments.reduce((s, p) => s + toNum(p.internetAmount), 0));
  const todaysCash = roundMoney(
    validTodayPayments.filter((p) => p.method === PaymentMethod.CASH).reduce((s, p) => s + toNum(p.totalAmount), 0),
  );
  const todaysUpi = roundMoney(
    validTodayPayments.filter((p) => p.method === PaymentMethod.UPI).reduce((s, p) => s + toNum(p.totalAmount), 0),
  );

  // Duplicate payments detector (same customer, date, totalAmount, non-rejected/non-reversed)
  const payKeyMap = new Map<string, typeof recentPayments>();
  for (const p of recentPayments) {
    if (p.approvalStatus === ApprovalStatus.REJECTED || p.approvalStatus === ApprovalStatus.REVERSED) continue;
    const key = `${p.customerId}|${formatDateIST(p.paymentDate)}|${roundMoney(toNum(p.totalAmount))}`;
    payKeyMap.set(key, [...(payKeyMap.get(key) ?? []), p]);
  }
  const duplicatePayments = Array.from(payKeyMap.values())
    .filter((list) => list.length > 1)
    .map((list) => ({
      customerCode: list[0].customer.customerCode,
      customerName: list[0].customer.name,
      date: formatDateIST(list[0].paymentDate),
      amount: roundMoney(toNum(list[0].totalAmount)),
      count: list.length,
      receipts: list.map((p) => p.receiptNumber),
    }));

  const failedOrFlaggedPayments = recentPayments
    .filter(
      (p) =>
        p.approvalStatus === ApprovalStatus.REJECTED ||
        p.approvalStatus === ApprovalStatus.REVERSED ||
        p.approvalStatus === ApprovalStatus.CORRECTION_REQUESTED,
    )
    .slice(0, 20)
    .map((p) => ({
      receiptNumber: p.receiptNumber,
      customerName: p.customer.name,
      customerCode: p.customer.customerCode,
      amount: toNum(p.totalAmount),
      status: p.approvalStatus,
      date: formatDateIST(p.paymentDate),
      reason: p.rejectionReason || p.reversalReason || p.correctionNote || 'No reason noted',
    }));

  // Monthly totals
  const monthApprovedPayments = recentPayments.filter(
    (p) =>
      p.approvalStatus === ApprovalStatus.APPROVED &&
      p.paymentDate >= monthStart &&
      p.paymentDate <= monthEnd,
  );
  const monthPendingPayments = recentPayments.filter(
    (p) =>
      (p.approvalStatus === ApprovalStatus.PENDING_APPROVAL ||
        p.approvalStatus === ApprovalStatus.CORRECTION_REQUESTED) &&
      p.paymentDate >= monthStart &&
      p.paymentDate <= monthEnd,
  );

  const monthBilledCable = roundMoney(
    monthBills.filter((b) => b.serviceType === ServiceType.CABLE).reduce((s, b) => s + toNum(b.totalAmount), 0),
  );
  const monthBilledInternet = roundMoney(
    monthBills.filter((b) => b.serviceType === ServiceType.INTERNET).reduce((s, b) => s + toNum(b.totalAmount), 0),
  );
  const monthCollectedCable = roundMoney(monthApprovedPayments.reduce((s, p) => s + toNum(p.cableAmount), 0));
  const monthCollectedInternet = roundMoney(monthApprovedPayments.reduce((s, p) => s + toNum(p.internetAmount), 0));
  const monthPendingApprovalTotal = roundMoney(monthPendingPayments.reduce((s, p) => s + toNum(p.totalAmount), 0));

  // Daily trends (last 14 days approved + pending)
  const trendMap = new Map<string, { date: string; total: number; cable: number; internet: number; count: number }>();
  for (const p of recentPayments) {
    if (p.approvalStatus === ApprovalStatus.REJECTED || p.approvalStatus === ApprovalStatus.REVERSED) continue;
    const d = formatDateIST(p.paymentDate);
    const cur = trendMap.get(d) ?? { date: d, total: 0, cable: 0, internet: 0, count: 0 };
    cur.total = roundMoney(cur.total + toNum(p.totalAmount));
    cur.cable = roundMoney(cur.cable + toNum(p.cableAmount));
    cur.internet = roundMoney(cur.internet + toNum(p.internetAmount));
    cur.count += 1;
    trendMap.set(d, cur);
  }
  const dailyTrends = Array.from(trendMap.values())
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 14);

  const unpaidCustomers = enriched
    .filter((c) => c.totalOutstanding > 0)
    .sort((a, b) => b.totalOutstanding - a.totalOutstanding);
  const overdueCustomers = unpaidCustomers.filter((c) => c.overdueMonths.length > 0);
  const dueForReminders = unpaidCustomers.filter((c) => c.dueSoon || c.overdueMonths.length > 0);

  const cablePendingTotal = roundMoney(enriched.reduce((s, c) => s + c.cableOutstanding, 0));
  const internetPendingTotal = roundMoney(enriched.reduce((s, c) => s + c.internetOutstanding, 0));

  // Matched customers if the user asked about someone specific
  let matchedCustomers: typeof enriched = [];
  if (queryText && queryText.trim().length >= 2) {
    const q = queryText.toLowerCase();
    const tokens = q.split(/\s+/).filter((t) => t.length >= 2 && !['the', 'and', 'for', 'show', 'find', 'check', 'explain', 'balance', 'bill', 'whatsapp', 'message', 'reminder', 'customer'].includes(t));
    matchedCustomers = enriched
      .filter((c) => {
        const hay = `${c.customerCode} ${c.name} ${c.mobile ?? ''} ${c.area ?? ''} ${c.cableStb ?? ''} ${c.internetUsername ?? ''}`.toLowerCase();
        return tokens.some((t) => hay.includes(t));
      })
      .slice(0, 10);
  }

  // Owner-only system monitoring (DB health, backups, suspicious changes)
  let systemHealth: {
    dbConnected: boolean;
    latestBackup: { type: string; status: string; createdAt: string; customerCount: number; paymentCount: number } | null;
    recentErrors: Array<{ message: string; checkedAt: string }>;
    suspiciousChanges: Array<{ action: string; summary: string; actorName: string; createdAt: string }>;
  } | null = null;

  if (isOwner) {
    const [latestBackup, recentErrors, suspiciousLogs] = await Promise.all([
      prisma.databaseBackup.findFirst({ orderBy: { createdAt: 'desc' } }),
      prisma.systemHealthCheck.findMany({
        where: { status: { not: 'CONNECTED' } },
        orderBy: { checkedAt: 'desc' },
        take: 10,
        select: { message: true, checkedAt: true },
      }),
      prisma.auditLog.findMany({
        where: {
          OR: [
            { action: { contains: 'DELETE' } },
            { action: { contains: 'REVERS' } },
            { action: { contains: 'REJECT' } },
            { action: { contains: 'DEACTIVAT' } },
            { action: { contains: 'ADJUST' } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 15,
        include: { actor: { select: { name: true } } },
      }),
    ]);

    systemHealth = {
      dbConnected: true,
      latestBackup: latestBackup
        ? {
            type: latestBackup.backupType,
            status: latestBackup.status,
            createdAt: latestBackup.createdAt.toISOString(),
            customerCount: latestBackup.customerCount,
            paymentCount: latestBackup.paymentCount,
          }
        : null,
      recentErrors: recentErrors.map((e) => ({
        message: e.message || 'Database check warning',
        checkedAt: e.checkedAt.toISOString(),
      })),
      suspiciousChanges: suspiciousLogs.map((l) => ({
        action: l.action,
        summary: l.summary,
        actorName: l.actor?.name ?? 'System',
        createdAt: l.createdAt.toISOString(),
      })),
    };
  }

  return {
    todayStr,
    currentMonth,
    businessWhatsapp: BUSINESS_WHATSAPP_LABEL,
    totals: {
      totalCustomers: enriched.length,
      cableCustomers: enriched.filter((c) => c.hasCable).length,
      cableActive: enriched.filter((c) => c.cableActive).length,
      internetCustomers: enriched.filter((c) => c.hasInternet).length,
      internetActive: enriched.filter((c) => c.internetActive).length,
      unpaidCustomersCount: unpaidCustomers.length,
      overdueCustomersCount: overdueCustomers.length,
      cablePendingTotal,
      internetPendingTotal,
      combinedPendingTotal: roundMoney(cablePendingTotal + internetPendingTotal),
      todaysTotal: roundMoney(todaysCash + todaysUpi),
      todaysCable,
      todaysInternet,
      todaysCash,
      todaysUpi,
      todaysPaymentCount: validTodayPayments.length,
      pendingHandoversCount: handovers.filter((h) => h.status === HandoverStatus.PENDING).length,
      monthBilledCable,
      monthBilledInternet,
      monthBilledTotal: roundMoney(monthBilledCable + monthBilledInternet),
      monthCollectedCable,
      monthCollectedInternet,
      monthCollectedTotal: roundMoney(monthCollectedCable + monthCollectedInternet),
      monthPendingApprovalTotal,
    },
    duplicateCustomerGroups,
    missingInfoCustomers,
    billingDiscrepancies,
    duplicatePayments,
    failedOrFlaggedPayments,
    pendingHandovers: handovers
      .filter((h) => h.status === HandoverStatus.PENDING)
      .map((h) => ({
        id: h.id,
        workerName: h.worker.name,
        collectionDate: h.collectionDate,
        totalCollected: roundMoney(toNum(h.cashCollected) + toNum(h.upiCollected)),
        paymentCount: h.paymentCount,
      })),
    unpaidTop20: unpaidCustomers.slice(0, 20),
    overdueTop20: overdueCustomers.slice(0, 20),
    dueForReminders: dueForReminders.slice(0, 20),
    dailyTrends,
    matchedCustomers,
    systemHealth,
  };
}

// Fast pure-DB diagnostic summary for clickable cards/actions
router.get('/insights', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const snap = await gatherOperationalSnapshot(req.authUser!);
    res.json(snap);
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const askSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  category: z.string().trim().max(80).optional(),
  customerId: z.string().trim().max(100).optional(),
});

router.post('/ask', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid question or select an assistant option.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured. Please check your GEMINI_API_KEY in Settings > Secrets.',
      code: 'GEMINI_KEY_MISSING',
    });
    return;
  }

  try {
    const { message, category, customerId } = parsed.data;
    const snap = await gatherOperationalSnapshot(req.authUser!, message);

    let focusedCustomer: Record<string, unknown> | null = null;
    if (customerId) {
      const prisma = getPrisma();
      const c = await prisma.customer.findUnique({
        where: { id: customerId },
        include: {
          cableSubscription: true,
          internetSubscription: true,
          monthlyBills: { orderBy: { billingMonth: 'desc' }, take: 12 },
          payments: { orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }], take: 12 },
        },
      });
      if (c) {
        focusedCustomer = {
          id: c.id,
          code: c.customerCode,
          name: c.name,
          mobile: c.mobile,
          area: c.area,
          cable: c.cableSubscription
            ? {
                isActive: c.cableSubscription.isActive,
                monthlyCharge: toNum(c.cableSubscription.monthlyCharge),
                stbNumber: c.cableSubscription.stbNumber,
                nextDueDate: formatDateIST(c.cableSubscription.nextDueDate),
              }
            : null,
          internet: c.internetSubscription
            ? {
                isActive: c.internetSubscription.isActive,
                monthlyCharge: toNum(c.internetSubscription.monthlyCharge),
                planName: c.internetSubscription.planName,
                nextDueDate: formatDateIST(c.internetSubscription.nextDueDate),
              }
            : null,
          bills: c.monthlyBills.map((b) => ({
            service: b.serviceType,
            month: b.billingMonth,
            billed: toNum(b.totalAmount),
            paid: toNum(b.paidAmount),
            due: Math.max(0, roundMoney(toNum(b.totalAmount) - toNum(b.paidAmount))),
            status: b.status,
          })),
          payments: c.payments.map((p) => ({
            receipt: p.receiptNumber,
            date: formatDateIST(p.paymentDate),
            amount: toNum(p.totalAmount),
            cable: toNum(p.cableAmount),
            internet: toNum(p.internetAmount),
            method: p.method,
            status: p.approvalStatus,
          })),
        };
      }
    }

    const contextData = {
      role: req.authUser!.role,
      userName: req.authUser!.name,
      category: category || 'general',
      date: snap.todayStr,
      month: snap.currentMonth,
      businessWhatsapp: snap.businessWhatsapp,
      totals: snap.totals,
      duplicateCustomerGroups: snap.duplicateCustomerGroups.slice(0, 15),
      missingInfoCustomers: snap.missingInfoCustomers.slice(0, 20),
      billingDiscrepancies: snap.billingDiscrepancies.slice(0, 20),
      duplicatePayments: snap.duplicatePayments.slice(0, 15),
      failedOrFlaggedPayments: snap.failedOrFlaggedPayments.slice(0, 15),
      pendingHandovers: snap.pendingHandovers,
      highestPendingCustomers: snap.unpaidTop20.slice(0, 12).map((c) => ({
        code: c.customerCode,
        name: c.name,
        mobile: c.mobile,
        area: c.area,
        cableDue: c.cableOutstanding,
        internetDue: c.internetOutstanding,
        totalDue: c.totalOutstanding,
        overdueMonths: c.overdueMonths,
      })),
      overdueCustomersCount: snap.overdueTop20.length,
      dueForReminders: snap.dueForReminders.slice(0, 10).map((c) => ({
        code: c.customerCode,
        name: c.name,
        mobile: c.mobile,
        cableDue: c.cableOutstanding,
        internetDue: c.internetOutstanding,
        totalDue: c.totalOutstanding,
      })),
      dailyTrendsLast14Days: snap.dailyTrends,
      matchedCustomers: snap.matchedCustomers.map((c) => ({
        code: c.customerCode,
        name: c.name,
        mobile: c.mobile,
        area: c.area,
        cableActive: c.cableActive,
        cableCharge: c.cableCharge,
        cableDue: c.cableOutstanding,
        internetActive: c.internetActive,
        internetCharge: c.internetCharge,
        internetDue: c.internetOutstanding,
        totalDue: c.totalOutstanding,
        unpaidMonths: c.unpaidMonths,
      })),
      focusedCustomer,
      systemHealth: snap.systemHealth,
    };

    const systemInstruction = `You are the Cablenet Manager AI Assistant for a Cable TV & Internet Broadband business in India.
Strict rules:
- Use ONLY the live PostgreSQL data provided below. NEVER invent customer names, amounts, dates, or receipt numbers.
- Format Indian Rupees cleanly (e.g., ₹1,250).
- Be crisp, clear, well-structured with short bullet points and headings when helpful. Avoid bloated paragraphs.
- Respect user role (${req.authUser!.role}):
  - If role is WORKER, do NOT suggest or expose Owner-only actions (adding/editing/deactivating customers, approving batches, deleting records, viewing backups or audit logs).
  - Never claim to have automatically modified the database or sent a WhatsApp message. Always note that WhatsApp messages open for manual review/sending via business number ${snap.businessWhatsapp}.
- If explaining why monthly totals differ, clearly distinguish: Monthly Billed Total vs Approved Confirmed Collected vs Awaiting Approval vs Carried-Forward Total Pending Balance (which includes unpaid prior months minus approved advance credits).`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: `LIVE DATABASE SNAPSHOT:\n${JSON.stringify(contextData)}\n\nUSER REQUEST:\n${message}`,
      store: false,
    });

    const reply =
      interaction.output_text?.trim() ||
      'No response text was returned. Please try asking again.';

    res.json({
      reply,
      suggestedCustomers:
        snap.matchedCustomers.length > 0
          ? snap.matchedCustomers.slice(0, 6).map((c) => ({
              id: c.id,
              customerCode: c.customerCode,
              name: c.name,
              mobile: c.mobile,
              totalOutstanding: c.totalOutstanding,
              cableOutstanding: c.cableOutstanding,
              internetOutstanding: c.internetOutstanding,
            }))
          : snap.unpaidTop20.slice(0, 5).map((c) => ({
              id: c.id,
              customerCode: c.customerCode,
              name: c.name,
              mobile: c.mobile,
              totalOutstanding: c.totalOutstanding,
              cableOutstanding: c.cableOutstanding,
              internetOutstanding: c.internetOutstanding,
            })),
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : 'Unable to reach Gemini AI service.';
    const lower = rawMsg.toLowerCase();
    let status = 500;
    let userMsg = rawMsg;

    if (lower.includes('api_key') || lower.includes('permission_denied') || lower.includes('403')) {
      status = 403;
      userMsg = 'Gemini API key issue. Please check your API key in Settings > Secrets.';
    } else if (lower.includes('resource_exhausted') || lower.includes('429')) {
      status = 429;
      userMsg = 'AI rate limit or quota reached. Please try again shortly or check Settings > Secrets.';
    }

    res.status(status).json({ error: userMsg, code: 'GEMINI_ERROR' });
  }
});

export default router;
