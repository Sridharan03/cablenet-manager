import { Router } from 'express';
import { z } from 'zod';
import { ApprovalStatus, BillStatus, ServiceType } from '@prisma/client';
import { requireAuth, requireOwner, type AuthedRequest } from '../auth.ts';
import {
  applyAdvanceCreditsToBill,
  computeBillStatus,
  ensureCurrentMonthBills,
  roundMoney,
  toNum,
} from '../billing-engine.ts';
import { classifyPrismaError, getPrisma } from '../prisma.ts';
import {
  formatDateIST,
  getMonthDueDateIST,
  getTodayIST,
  parseISTDateToUTC,
} from '../time.ts';

const router = Router();

router.get('/', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureCurrentMonthBills(prisma);
    const { serviceType, billingMonth, status, customerId } = req.query;

    const where: Record<string, unknown> = {};
    if (serviceType === 'CABLE' || serviceType === 'INTERNET') {
      where.serviceType = serviceType;
    }
    if (typeof billingMonth === 'string' && billingMonth) {
      where.billingMonth = billingMonth;
    }
    if (
      status === 'PAID' ||
      status === 'UNPAID' ||
      status === 'PARTIALLY_PAID' ||
      status === 'OVERDUE'
    ) {
      where.status = status;
    }
    if (typeof customerId === 'string' && customerId) {
      where.customerId = customerId;
    }

    const bills = await prisma.monthlyBill.findMany({
      where,
      orderBy: [{ billingMonth: 'desc' }, { customer: { customerCode: 'asc' } }],
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            name: true,
            mobile: true,
            area: true,
          },
        },
        adjustments: {
          orderBy: { createdAt: 'desc' },
          include: { adjustedBy: { select: { name: true } } },
        },
      },
    });

    const todayIST = getTodayIST();

    res.json({
      bills: bills.map((b) => {
        const total = toNum(b.totalAmount);
        const paid = toNum(b.paidAmount);
        const liveStatus = computeBillStatus(total, paid, b.dueDate, todayIST);
        return {
          id: b.id,
          customerId: b.customerId,
          customerCode: b.customer.customerCode,
          customerName: b.customer.name,
          customerMobile: b.customer.mobile,
          customerArea: b.customer.area,
          serviceType: b.serviceType,
          billingMonth: b.billingMonth,
          baseAmount: toNum(b.baseAmount),
          adjustmentAmount: toNum(b.adjustmentAmount),
          totalAmount: total,
          paidAmount: paid,
          balanceAmount: Math.max(0, roundMoney(total - paid)),
          dueDate: formatDateIST(b.dueDate),
          status: liveStatus,
          notes: b.notes,
          adjustments: b.adjustments.map((adj) => ({
            id: adj.id,
            amount: toNum(adj.amount),
            reason: adj.reason,
            adjustedByName: adj.adjustedBy.name,
            createdAt: adj.createdAt,
          })),
        };
      }),
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const generateBillsSchema = z.object({
  billingMonth: z.string().regex(/^\d{4}-\d{2}$/, 'Billing month must be YYYY-MM'),
  serviceType: z.enum(['CABLE', 'INTERNET', 'BOTH']),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  customerId: z.string().optional(),
});

router.post('/generate', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = generateBillsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bill generation input.' });
    return;
  }

  const { billingMonth, serviceType, dueDate, customerId } = parsed.data;
  const dueDateObj = dueDate ? parseISTDateToUTC(dueDate, true) : getMonthDueDateIST(billingMonth, 10);
  const todayIST = getTodayIST();

  try {
    const prisma = getPrisma();
    const summary = await prisma.$transaction(async (tx) => {
      let cableCreated = 0;
      let cableSkipped = 0;
      let internetCreated = 0;
      let internetSkipped = 0;

      // Refresh overdue flags on existing unpaid bills first (never resets balances)
      const openBills = await tx.monthlyBill.findMany({
        where: {
          status: { in: [BillStatus.UNPAID, BillStatus.PARTIALLY_PAID] },
        },
      });
      for (const ob of openBills) {
        const computed = computeBillStatus(toNum(ob.totalAmount), toNum(ob.paidAmount), ob.dueDate, todayIST);
        if (computed !== ob.status) {
          await tx.monthlyBill.update({ where: { id: ob.id }, data: { status: computed } });
        }
      }

      if (serviceType === 'CABLE' || serviceType === 'BOTH') {
        const subs = await tx.cableSubscription.findMany({
          where: {
            isActive: true,
            customer: {
              isActive: true,
              ...(customerId ? { id: customerId } : {}),
            },
          },
        });

        for (const sub of subs) {
          const charge = sub.monthlyCharge !== null ? toNum(sub.monthlyCharge) : 0;
          if (charge <= 0) {
            cableSkipped++;
            continue;
          }

          const exists = await tx.monthlyBill.findUnique({
            where: {
              customerId_serviceType_billingMonth: {
                customerId: sub.customerId,
                serviceType: ServiceType.CABLE,
                billingMonth,
              },
            },
          });

          if (exists) {
            cableSkipped++;
            continue;
          }

          const bill = await tx.monthlyBill.create({
            data: {
              customerId: sub.customerId,
              serviceType: ServiceType.CABLE,
              billingMonth,
              baseAmount: charge,
              adjustmentAmount: 0,
              totalAmount: charge,
              paidAmount: 0,
              dueDate: dueDateObj,
              status: computeBillStatus(charge, 0, dueDateObj, todayIST),
            },
          });

          await applyAdvanceCreditsToBill(tx, bill.id, sub.customerId, ServiceType.CABLE);
          cableCreated++;
        }
      }

      if (serviceType === 'INTERNET' || serviceType === 'BOTH') {
        const subs = await tx.internetSubscription.findMany({
          where: {
            isActive: true,
            customer: {
              isActive: true,
              ...(customerId ? { id: customerId } : {}),
            },
          },
        });

        for (const sub of subs) {
          const charge = sub.monthlyCharge !== null ? toNum(sub.monthlyCharge) : 0;
          if (charge <= 0) {
            internetSkipped++;
            continue;
          }

          const exists = await tx.monthlyBill.findUnique({
            where: {
              customerId_serviceType_billingMonth: {
                customerId: sub.customerId,
                serviceType: ServiceType.INTERNET,
                billingMonth,
              },
            },
          });

          if (exists) {
            internetSkipped++;
            continue;
          }

          const bill = await tx.monthlyBill.create({
            data: {
              customerId: sub.customerId,
              serviceType: ServiceType.INTERNET,
              billingMonth,
              baseAmount: charge,
              adjustmentAmount: 0,
              totalAmount: charge,
              paidAmount: 0,
              dueDate: dueDateObj,
              status: computeBillStatus(charge, 0, dueDateObj, todayIST),
            },
          });

          await applyAdvanceCreditsToBill(tx, bill.id, sub.customerId, ServiceType.INTERNET);
          internetCreated++;
        }
      }

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'MONTHLY_BILLS_GENERATED',
          entityType: 'MonthlyBill',
          entityId: billingMonth,
          summary: `Generated ${billingMonth} bills (${serviceType}): Cable +${cableCreated} (skipped ${cableSkipped}), Internet +${internetCreated} (skipped ${internetSkipped}).`,
          details: { billingMonth, serviceType, cableCreated, cableSkipped, internetCreated, internetSkipped },
        },
      });

      return { cableCreated, cableSkipped, internetCreated, internetSkipped };
    });

    res.status(201).json(summary);
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const adjustBillSchema = z.object({
  amount: z.number().refine((n) => n !== 0, 'Adjustment amount cannot be zero'),
  reason: z.string().trim().min(3, 'Adjustment reason is required').max(300),
});

router.post('/:id/adjust', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = adjustBillSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid adjustment.' });
    return;
  }

  const billId = String(req.params.id);

  try {
    const prisma = getPrisma();
    const updatedBill = await prisma.$transaction(async (tx) => {
      const bill = await tx.monthlyBill.findUnique({
        where: { id: billId },
        include: { customer: true },
      });
      if (!bill) throw new Error('NOT_FOUND');

      const newAdj = roundMoney(toNum(bill.adjustmentAmount) + parsed.data.amount);
      const newTotal = roundMoney(toNum(bill.baseAmount) + newAdj);
      if (newTotal < 0) {
        throw new Error('NEGATIVE_TOTAL');
      }

      const paid = toNum(bill.paidAmount);
      const newStatus = computeBillStatus(newTotal, paid, bill.dueDate);

      await tx.billAdjustment.create({
        data: {
          billId: bill.id,
          customerId: bill.customerId,
          serviceType: bill.serviceType,
          amount: parsed.data.amount,
          reason: parsed.data.reason,
          adjustedById: req.authUser!.id,
        },
      });

      const saved = await tx.monthlyBill.update({
        where: { id: bill.id },
        data: {
          adjustmentAmount: newAdj,
          totalAmount: newTotal,
          status: newStatus,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'BILL_ADJUSTED',
          entityType: 'MonthlyBill',
          entityId: bill.id,
          summary: `Adjusted ${bill.billingMonth} ${bill.serviceType} bill for ${bill.customer.name} by ₹${parsed.data.amount}. Reason: ${parsed.data.reason}`,
        },
      });

      return saved;
    });

    res.json({
      bill: {
        ...updatedBill,
        baseAmount: toNum(updatedBill.baseAmount),
        adjustmentAmount: toNum(updatedBill.adjustmentAmount),
        totalAmount: toNum(updatedBill.totalAmount),
        paidAmount: toNum(updatedBill.paidAmount),
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Bill not found.' });
      return;
    }
    if (err instanceof Error && err.message === 'NEGATIVE_TOTAL') {
      res.status(400).json({ error: 'Bill total cannot be negative after adjustment.' });
      return;
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.get('/closings', requireAuth, async (_req, res) => {
  try {
    const prisma = getPrisma();
    const closings = await prisma.monthlyClosing.findMany({
      orderBy: { closingMonth: 'desc' },
      include: { closedBy: { select: { name: true } } },
    });

    res.json({
      closings: closings.map((c) => ({
        ...c,
        totalBilledCable: toNum(c.totalBilledCable),
        totalBilledInternet: toNum(c.totalBilledInternet),
        totalCollectedCable: toNum(c.totalCollectedCable),
        totalCollectedInternet: toNum(c.totalCollectedInternet),
        totalPendingCable: toNum(c.totalPendingCable),
        totalPendingInternet: toNum(c.totalPendingInternet),
        closedByName: c.closedBy.name,
      })),
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const closeMonthSchema = z.object({
  closingMonth: z.string().regex(/^\d{4}-\d{2}$/),
  notes: z.string().trim().max(500).optional(),
});

router.post('/closings', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = closeMonthSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid closing month.' });
    return;
  }

  const { closingMonth, notes } = parsed.data;
  const monthStart = parseISTDateToUTC(`${closingMonth}-01`, false);
  const [yr, mo] = closingMonth.split('-').map(Number);
  const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const monthEnd = parseISTDateToUTC(`${closingMonth}-${String(lastDay).padStart(2, '0')}`, true);

  try {
    const prisma = getPrisma();
    const closing = await prisma.$transaction(async (tx) => {
      const existing = await tx.monthlyClosing.findUnique({ where: { closingMonth } });
      if (existing) throw new Error('ALREADY_CLOSED');

      const [monthBills, allBills, monthPayments] = await Promise.all([
        tx.monthlyBill.findMany({ where: { billingMonth: closingMonth } }),
        tx.monthlyBill.findMany(),
        tx.payment.findMany({
          where: {
            approvalStatus: ApprovalStatus.APPROVED,
            paymentDate: { gte: monthStart, lte: monthEnd },
          },
        }),
      ]);

      const totalBilledCable = roundMoney(
        monthBills
          .filter((b) => b.serviceType === ServiceType.CABLE)
          .reduce((s, b) => s + toNum(b.totalAmount), 0),
      );
      const totalBilledInternet = roundMoney(
        monthBills
          .filter((b) => b.serviceType === ServiceType.INTERNET)
          .reduce((s, b) => s + toNum(b.totalAmount), 0),
      );

      const totalCollectedCable = roundMoney(
        monthPayments.reduce((s, p) => s + toNum(p.cableAmount), 0),
      );
      const totalCollectedInternet = roundMoney(
        monthPayments.reduce((s, p) => s + toNum(p.internetAmount), 0),
      );

      const totalPendingCable = roundMoney(
        allBills
          .filter((b) => b.serviceType === ServiceType.CABLE)
          .reduce((s, b) => s + Math.max(0, toNum(b.totalAmount) - toNum(b.paidAmount)), 0),
      );
      const totalPendingInternet = roundMoney(
        allBills
          .filter((b) => b.serviceType === ServiceType.INTERNET)
          .reduce((s, b) => s + Math.max(0, toNum(b.totalAmount) - toNum(b.paidAmount)), 0),
      );

      const record = await tx.monthlyClosing.create({
        data: {
          closingMonth,
          totalBilledCable,
          totalBilledInternet,
          totalCollectedCable,
          totalCollectedInternet,
          totalPendingCable,
          totalPendingInternet,
          closedById: req.authUser!.id,
          notes: notes || null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'MONTH_CLOSED',
          entityType: 'MonthlyClosing',
          entityId: record.id,
          summary: `Closed month ${closingMonth}: Cable pending ₹${totalPendingCable}, Internet pending ₹${totalPendingInternet}.`,
        },
      });

      return record;
    });

    res.status(201).json({ closing });
  } catch (err) {
    if (err instanceof Error && err.message === 'ALREADY_CLOSED') {
      res.status(409).json({ error: `Month ${closingMonth} is already closed.` });
      return;
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

export default router;
