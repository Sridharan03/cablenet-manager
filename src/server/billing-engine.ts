import {
  ApprovalStatus,
  BillStatus,
  HandoverStatus,
  PaymentMethod,
  Prisma,
  PrismaClient,
  ServiceType,
} from '@prisma/client';
import {
  addDaysToDate,
  formatDateIST,
  getCurrentMonthIST,
  getMonthDueDateIST,
  getTodayIST,
  parseISTDateToUTC,
} from './time.ts';

type TxClient = Prisma.TransactionClient | PrismaClient;

export function toNum(val: Prisma.Decimal | number | string | null | undefined): number {
  if (val === null || val === undefined) return 0;
  return Number(val);
}

export function roundMoney(val: number): number {
  return Math.round(val * 100) / 100;
}

export function computeBillStatus(totalAmount: number, paidAmount: number, dueDate: Date, todayIST?: string): BillStatus {
  const remaining = roundMoney(totalAmount - paidAmount);
  if (remaining <= 0) {
    return BillStatus.PAID;
  }
  const today = todayIST ?? getTodayIST();
  const dueStr = getTodayIST(dueDate);
  if (dueStr < today) {
    return BillStatus.OVERDUE;
  }
  if (paidAmount > 0) {
    return BillStatus.PARTIALLY_PAID;
  }
  return BillStatus.UNPAID;
}

export async function getServiceOutstanding(
  tx: TxClient,
  customerId: string,
  serviceType: ServiceType,
): Promise<number> {
  const bills = await tx.monthlyBill.findMany({
    where: {
      customerId,
      serviceType,
    },
    select: {
      totalAmount: true,
      paidAmount: true,
    },
  });

  const billDue = bills.reduce(
    (sum, b) => sum + Math.max(0, roundMoney(toNum(b.totalAmount) - toNum(b.paidAmount))),
    0,
  );

  // Unallocated advance credits from overpayments (approved payments only)
  const advanceAllocs = await tx.paymentAllocation.findMany({
    where: {
      billId: null,
      serviceType,
      payment: {
        customerId,
        approvalStatus: ApprovalStatus.APPROVED,
      },
    },
    select: {
      amount: true,
    },
  });

  const advanceCredit = advanceAllocs.reduce((sum, a) => sum + toNum(a.amount), 0);
  return roundMoney(billDue - advanceCredit);
}

export async function applyAdvanceCreditsToBill(
  tx: TxClient,
  billId: string,
  customerId: string,
  serviceType: ServiceType,
): Promise<void> {
  const bill = await tx.monthlyBill.findUnique({ where: { id: billId } });
  if (!bill) return;

  let needed = roundMoney(toNum(bill.totalAmount) - toNum(bill.paidAmount));
  if (needed <= 0) return;

  const advanceAllocs = await tx.paymentAllocation.findMany({
    where: {
      billId: null,
      serviceType,
      payment: {
        customerId,
        approvalStatus: ApprovalStatus.APPROVED,
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  for (const adv of advanceAllocs) {
    if (needed <= 0) break;
    const avail = toNum(adv.amount);
    if (avail <= 0) continue;

    const applyAmt = roundMoney(Math.min(needed, avail));
    const remainingAdv = roundMoney(avail - applyAmt);

    if (remainingAdv > 0) {
      await tx.paymentAllocation.update({
        where: { id: adv.id },
        data: { amount: remainingAdv },
      });
      await tx.paymentAllocation.create({
        data: {
          paymentId: adv.paymentId,
          billId: bill.id,
          serviceType,
          amount: applyAmt,
        },
      });
    } else {
      await tx.paymentAllocation.update({
        where: { id: adv.id },
        data: { billId: bill.id },
      });
    }

    const updatedPaid = roundMoney(toNum(bill.paidAmount) + applyAmt);
    bill.paidAmount = new Prisma.Decimal(updatedPaid);
    needed = roundMoney(needed - applyAmt);
  }

  const finalPaid = toNum(bill.paidAmount);
  const newStatus = computeBillStatus(toNum(bill.totalAmount), finalPaid, bill.dueDate);
  await tx.monthlyBill.update({
    where: { id: bill.id },
    data: {
      paidAmount: finalPaid,
      status: newStatus,
    },
  });
}

export async function ensureCurrentMonthBills(
  tx: TxClient,
  options?: { customerId?: string },
): Promise<void> {
  const billingMonth = getCurrentMonthIST();
  const dueDateObj = getMonthDueDateIST(billingMonth, 31);
  const todayIST = getTodayIST();
  const customerId = options?.customerId;

  const [existingBills, activeCableSubs, activeInternetSubs, advanceAllocs] = await Promise.all([
    tx.monthlyBill.findMany({
      where: {
        billingMonth,
        ...(customerId ? { customerId } : {}),
      },
      select: { customerId: true, serviceType: true },
    }),
    tx.cableSubscription.findMany({
      where: {
        isActive: true,
        monthlyCharge: { gt: 0 },
        customer: {
          isActive: true,
          ...(customerId ? { id: customerId } : {}),
        },
      },
      select: { customerId: true, monthlyCharge: true },
    }),
    tx.internetSubscription.findMany({
      where: {
        isActive: true,
        monthlyCharge: { gt: 0 },
        customer: {
          isActive: true,
          ...(customerId ? { id: customerId } : {}),
        },
      },
      select: { customerId: true, monthlyCharge: true },
    }),
    tx.paymentAllocation.findMany({
      where: {
        billId: null,
        payment: {
          approvalStatus: ApprovalStatus.APPROVED,
          ...(customerId ? { customerId } : {}),
        },
      },
      select: {
        serviceType: true,
        payment: { select: { customerId: true } },
      },
    }),
  ]);

  const existingKeys = new Set(existingBills.map((b) => `${b.customerId}:${b.serviceType}`));
  const toCreate: Prisma.MonthlyBillCreateManyInput[] = [];

  for (const sub of activeCableSubs) {
    const charge = toNum(sub.monthlyCharge);
    if (charge <= 0) continue;
    const key = `${sub.customerId}:${ServiceType.CABLE}`;
    if (existingKeys.has(key)) continue;
    toCreate.push({
      customerId: sub.customerId,
      serviceType: ServiceType.CABLE,
      billingMonth,
      baseAmount: charge,
      adjustmentAmount: 0,
      totalAmount: charge,
      paidAmount: 0,
      dueDate: dueDateObj,
      status: computeBillStatus(charge, 0, dueDateObj, todayIST),
    });
  }

  for (const sub of activeInternetSubs) {
    const charge = toNum(sub.monthlyCharge);
    if (charge <= 0) continue;
    const key = `${sub.customerId}:${ServiceType.INTERNET}`;
    if (existingKeys.has(key)) continue;
    toCreate.push({
      customerId: sub.customerId,
      serviceType: ServiceType.INTERNET,
      billingMonth,
      baseAmount: charge,
      adjustmentAmount: 0,
      totalAmount: charge,
      paidAmount: 0,
      dueDate: dueDateObj,
      status: computeBillStatus(charge, 0, dueDateObj, todayIST),
    });
  }

  if (toCreate.length === 0) return;

  await tx.monthlyBill.createMany({
    data: toCreate,
    skipDuplicates: true,
  });

  if (advanceAllocs.length > 0) {
    const createdKeys = new Set(toCreate.map((b) => `${b.customerId}:${b.serviceType}`));
    const advPairs = new Set<string>();
    for (const a of advanceAllocs) {
      const pair = `${a.payment.customerId}:${a.serviceType}`;
      if (createdKeys.has(pair)) advPairs.add(pair);
    }

    if (advPairs.size > 0) {
      const targetBills = await tx.monthlyBill.findMany({
        where: {
          billingMonth,
          customerId: { in: Array.from(advPairs).map((p) => p.split(':')[0]) },
        },
        select: { id: true, customerId: true, serviceType: true },
      });

      for (const bill of targetBills) {
        if (advPairs.has(`${bill.customerId}:${bill.serviceType}`)) {
          await applyAdvanceCreditsToBill(tx, bill.id, bill.customerId, bill.serviceType);
        }
      }
    }
  }
}

async function allocateServiceAmountFIFO(
  tx: TxClient,
  paymentId: string,
  customerId: string,
  serviceType: ServiceType,
  amountToAllocate: number,
  todayIST: string,
): Promise<void> {
  if (amountToAllocate <= 0) return;

  let remaining = roundMoney(amountToAllocate);

  const unpaidBills = await tx.monthlyBill.findMany({
    where: {
      customerId,
      serviceType,
      status: {
        in: [BillStatus.UNPAID, BillStatus.PARTIALLY_PAID, BillStatus.OVERDUE],
      },
    },
    orderBy: { billingMonth: 'asc' },
  });

  for (const bill of unpaidBills) {
    if (remaining <= 0) break;
    const total = toNum(bill.totalAmount);
    const paid = toNum(bill.paidAmount);
    const due = roundMoney(total - paid);
    if (due <= 0) continue;

    const alloc = roundMoney(Math.min(remaining, due));
    const newPaid = roundMoney(paid + alloc);
    const newStatus = computeBillStatus(total, newPaid, bill.dueDate, todayIST);

    await tx.monthlyBill.update({
      where: { id: bill.id },
      data: {
        paidAmount: newPaid,
        status: newStatus,
      },
    });

    await tx.paymentAllocation.create({
      data: {
        paymentId,
        billId: bill.id,
        serviceType,
        amount: alloc,
      },
    });

    remaining = roundMoney(remaining - alloc);
  }

  // Any overpayment remains as an unallocated advance credit (billId = null)
  if (remaining > 0) {
    await tx.paymentAllocation.create({
      data: {
        paymentId,
        billId: null,
        serviceType,
        amount: remaining,
      },
    });
  }
}

export async function approveAndAllocatePayment(
  tx: TxClient,
  paymentId: string,
  reviewerId: string,
): Promise<void> {
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    include: {
      customer: {
        include: {
          cableSubscription: true,
          internetSubscription: true,
        },
      },
    },
  });

  if (!payment) {
    throw new Error('Payment not found.');
  }
  if (payment.approvalStatus === ApprovalStatus.APPROVED) {
    throw new Error('Payment is already approved.');
  }
  if (payment.approvalStatus === ApprovalStatus.REVERSED) {
    throw new Error('Reversed payments cannot be approved.');
  }

  const cableAmt = toNum(payment.cableAmount);
  const internetAmt = toNum(payment.internetAmount);
  const todayIST = getTodayIST();

  const cablePrev = await getServiceOutstanding(tx, payment.customerId, ServiceType.CABLE);
  const internetPrev = await getServiceOutstanding(tx, payment.customerId, ServiceType.INTERNET);

  if (cableAmt > 0) {
    await allocateServiceAmountFIFO(
      tx,
      payment.id,
      payment.customerId,
      ServiceType.CABLE,
      cableAmt,
      todayIST,
    );

    if (payment.customer.cableSubscription) {
      await tx.cableSubscription.update({
        where: { customerId: payment.customerId },
        data: {
          lastPaymentDate: payment.paymentDate,
          lastPaymentAmount: cableAmt,
          nextDueDate: addDaysToDate(payment.paymentDate, 30),
        },
      });
    }
  }

  if (internetAmt > 0) {
    await allocateServiceAmountFIFO(
      tx,
      payment.id,
      payment.customerId,
      ServiceType.INTERNET,
      internetAmt,
      todayIST,
    );

    if (payment.customer.internetSubscription) {
      await tx.internetSubscription.update({
        where: { customerId: payment.customerId },
        data: {
          lastPaymentDate: payment.paymentDate,
          lastPaymentAmount: internetAmt,
          nextDueDate: addDaysToDate(payment.paymentDate, 30),
        },
      });
    }
  }

  const cableRemaining = await getServiceOutstanding(tx, payment.customerId, ServiceType.CABLE);
  const internetRemaining = await getServiceOutstanding(tx, payment.customerId, ServiceType.INTERNET);

  await tx.payment.update({
    where: { id: payment.id },
    data: {
      approvalStatus: ApprovalStatus.APPROVED,
      reviewedById: reviewerId,
      reviewedAt: new Date(),
      rejectionReason: null,
      cablePrevOutstanding: cablePrev,
      cableRemainingOutstanding: cableRemaining,
      internetPrevOutstanding: internetPrev,
      internetRemainingOutstanding: internetRemaining,
    },
  });

  await syncDailyCollectionSummary(tx, formatDateIST(payment.paymentDate));

  await tx.auditLog.create({
    data: {
      actorId: reviewerId,
      action: 'PAYMENT_APPROVED',
      entityType: 'Payment',
      entityId: payment.id,
      summary: `Approved payment ${payment.receiptNumber} of ₹${toNum(payment.totalAmount)} for ${payment.customer.name} (${payment.customer.customerCode})`,
      details: {
        receiptNumber: payment.receiptNumber,
        cableAmount: cableAmt,
        internetAmount: internetAmt,
        cableRemaining,
        internetRemaining,
      },
    },
  });
}

export async function reverseApprovedPayment(
  tx: TxClient,
  paymentId: string,
  actorId: string,
  reason: string,
): Promise<void> {
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    include: {
      customer: true,
      allocations: true,
    },
  });

  if (!payment) {
    throw new Error('Payment not found.');
  }
  if (payment.approvalStatus !== ApprovalStatus.APPROVED) {
    throw new Error('Only approved payments can be reversed.');
  }

  const todayIST = getTodayIST();

  // Undo each bill allocation
  for (const alloc of payment.allocations) {
    if (alloc.billId) {
      const bill = await tx.monthlyBill.findUnique({ where: { id: alloc.billId } });
      if (bill) {
        const newPaid = Math.max(0, roundMoney(toNum(bill.paidAmount) - toNum(alloc.amount)));
        const newStatus = computeBillStatus(toNum(bill.totalAmount), newPaid, bill.dueDate, todayIST);
        await tx.monthlyBill.update({
          where: { id: bill.id },
          data: {
            paidAmount: newPaid,
            status: newStatus,
          },
        });
      }
    }
  }

  // Delete allocations for this reversed payment so advance credits don't stay active
  await tx.paymentAllocation.deleteMany({
    where: { paymentId: payment.id },
  });

  await tx.payment.update({
    where: { id: payment.id },
    data: {
      approvalStatus: ApprovalStatus.REVERSED,
      reversalReason: reason,
      reviewedById: actorId,
      reviewedAt: new Date(),
    },
  });

  // Recalculate lastPaymentDate / lastPaymentAmount / nextDueDate for Cable & Internet
  if (toNum(payment.cableAmount) > 0) {
    const latestCable = await tx.payment.findFirst({
      where: {
        customerId: payment.customerId,
        approvalStatus: ApprovalStatus.APPROVED,
        cableAmount: { gt: 0 },
      },
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
    });

    await tx.cableSubscription.updateMany({
      where: { customerId: payment.customerId },
      data: latestCable
        ? {
            lastPaymentDate: latestCable.paymentDate,
            lastPaymentAmount: latestCable.cableAmount,
            nextDueDate: addDaysToDate(latestCable.paymentDate, 30),
          }
        : {
            lastPaymentDate: null,
            lastPaymentAmount: null,
          },
    });
  }

  if (toNum(payment.internetAmount) > 0) {
    const latestInternet = await tx.payment.findFirst({
      where: {
        customerId: payment.customerId,
        approvalStatus: ApprovalStatus.APPROVED,
        internetAmount: { gt: 0 },
      },
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
    });

    await tx.internetSubscription.updateMany({
      where: { customerId: payment.customerId },
      data: latestInternet
        ? {
            lastPaymentDate: latestInternet.paymentDate,
            lastPaymentAmount: latestInternet.internetAmount,
            nextDueDate: addDaysToDate(latestInternet.paymentDate, 30),
          }
        : {
            lastPaymentDate: null,
            lastPaymentAmount: null,
          },
    });
  }

  await syncDailyCollectionSummary(tx, formatDateIST(payment.paymentDate));

  await tx.auditLog.create({
    data: {
      actorId,
      action: 'PAYMENT_REVERSED',
      entityType: 'Payment',
      entityId: payment.id,
      summary: `Reversed payment ${payment.receiptNumber} (₹${toNum(payment.totalAmount)}) for ${payment.customer.name}. Reason: ${reason}`,
      details: {
        receiptNumber: payment.receiptNumber,
        reason,
      },
    },
  });
}

export async function syncDailyCollectionSummary(
  tx: TxClient,
  collectionDate: string,
): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(collectionDate)) return;

  const dayStart = parseISTDateToUTC(collectionDate, false);
  const dayEnd = parseISTDateToUTC(collectionDate, true);

  const [approvedPayments, handovers] = await Promise.all([
    tx.payment.findMany({
      where: {
        approvalStatus: ApprovalStatus.APPROVED,
        paymentDate: { gte: dayStart, lte: dayEnd },
      },
      select: {
        cableAmount: true,
        internetAmount: true,
        totalAmount: true,
        method: true,
      },
    }),
    tx.dailyHandover.findMany({
      where: { collectionDate },
      select: { status: true },
    }),
  ]);

  let cableAmount = 0;
  let internetAmount = 0;
  let cashAmount = 0;
  let upiAmount = 0;
  let totalAmount = 0;

  for (const p of approvedPayments) {
    const cable = toNum(p.cableAmount);
    const internet = toNum(p.internetAmount);
    const total = toNum(p.totalAmount);
    cableAmount = roundMoney(cableAmount + cable);
    internetAmount = roundMoney(internetAmount + internet);
    totalAmount = roundMoney(totalAmount + total);
    if (p.method === PaymentMethod.CASH) {
      cashAmount = roundMoney(cashAmount + total);
    } else {
      upiAmount = roundMoney(upiAmount + total);
    }
  }

  const paymentCount = approvedPayments.length;
  const acceptedHandoverCount = handovers.filter((h) => h.status === HandoverStatus.ACCEPTED).length;
  const pendingHandoverCount = handovers.filter((h) => h.status === HandoverStatus.PENDING).length;

  await tx.dailyCollectionSummary.upsert({
    where: { collectionDate },
    update: {
      cableAmount,
      internetAmount,
      cashAmount,
      upiAmount,
      totalAmount,
      paymentCount,
      acceptedHandoverCount,
      pendingHandoverCount,
      lastSyncedAt: new Date(),
    },
    create: {
      collectionDate,
      cableAmount,
      internetAmount,
      cashAmount,
      upiAmount,
      totalAmount,
      paymentCount,
      acceptedHandoverCount,
      pendingHandoverCount,
      lastSyncedAt: new Date(),
    },
  });
}

export async function backfillDailyCollectionSummaries(prisma: PrismaClient): Promise<void> {
  const [approvedDates, handoverDates, existingRows] = await Promise.all([
    prisma.payment.findMany({
      where: { approvalStatus: ApprovalStatus.APPROVED },
      select: { paymentDate: true },
    }),
    prisma.dailyHandover.findMany({
      select: { collectionDate: true },
    }),
    prisma.dailyCollectionSummary.findMany({
      select: { collectionDate: true },
    }),
  ]);

  const existingSet = new Set(existingRows.map((r) => r.collectionDate));
  const missingDates = new Set<string>();

  for (const p of approvedDates) {
    const d = formatDateIST(p.paymentDate);
    if (d && !existingSet.has(d)) missingDates.add(d);
  }
  for (const h of handoverDates) {
    if (h.collectionDate && !existingSet.has(h.collectionDate)) {
      missingDates.add(h.collectionDate);
    }
  }

  for (const dateStr of missingDates) {
    await syncDailyCollectionSummary(prisma, dateStr);
  }
}

export async function generateNextCustomerCode(tx: TxClient): Promise<string> {
  const customers = await tx.customer.findMany({
    select: { customerCode: true },
  });
  let maxNum = 0;
  for (const c of customers) {
    const m = /^CN-(\d+)$/i.exec(c.customerCode.trim());
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `CN-${String(maxNum + 1).padStart(4, '0')}`;
}

export async function generateNextReceiptNumber(tx: TxClient): Promise<string> {
  const todayCompact = getTodayIST().replace(/-/g, '').slice(0, 6); // YYYYMM
  const prefix = `RCP-${todayCompact}-`;
  const existing = await tx.payment.findMany({
    where: {
      receiptNumber: { startsWith: prefix },
    },
    select: { receiptNumber: true },
  });
  let maxSeq = 0;
  for (const p of existing) {
    const seqStr = p.receiptNumber.slice(prefix.length);
    const seq = Number(seqStr);
    if (!Number.isNaN(seq) && seq > maxSeq) maxSeq = seq;
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}
