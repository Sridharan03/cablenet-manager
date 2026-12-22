import { Router } from 'express';
import { z } from 'zod';
import {
  ApprovalStatus,
  HandoverStatus,
  PaymentMethod,
  ServiceSelection,
  UserRole,
} from '@prisma/client';
import { requireAuth, requireOwner, type AuthedRequest } from '../auth.ts';
import {
  approveAndAllocatePayment,
  backfillDailyCollectionSummaries,
  generateNextReceiptNumber,
  reverseApprovedPayment,
  roundMoney,
  syncDailyCollectionSummary,
  toNum,
} from '../billing-engine.ts';
import { classifyPrismaError, ensureAdditiveSchema, getPrisma } from '../prisma.ts';
import { formatDateIST, getTodayIST, parseISTDateToUTC } from '../time.ts';

const router = Router();

router.get('/', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);
    const { approvalStatus, serviceSelection, method, customerId, dateFrom, dateTo } = req.query;

    const where: Record<string, unknown> = {};
    if (
      approvalStatus === 'PENDING_APPROVAL' ||
      approvalStatus === 'APPROVED' ||
      approvalStatus === 'REJECTED' ||
      approvalStatus === 'REVERSED' ||
      approvalStatus === 'CORRECTION_REQUESTED'
    ) {
      where.approvalStatus = approvalStatus;
    }
    if (req.authUser!.role === UserRole.WORKER) {
      where.enteredById = req.authUser!.id;
    }
    if (serviceSelection === 'CABLE' || serviceSelection === 'INTERNET' || serviceSelection === 'BOTH') {
      where.serviceSelection = serviceSelection;
    }
    if (method === 'CASH' || method === 'UPI') {
      where.method = method;
    }
    if (typeof customerId === 'string' && customerId) {
      where.customerId = customerId;
    }
    if (typeof dateFrom === 'string' && dateFrom) {
      where.paymentDate = {
        ...(where.paymentDate as object),
        gte: parseISTDateToUTC(dateFrom, false),
      };
    }
    if (typeof dateTo === 'string' && dateTo) {
      where.paymentDate = {
        ...(where.paymentDate as object),
        lte: parseISTDateToUTC(dateTo, true),
      };
    }

    const payments = await prisma.payment.findMany({
      where,
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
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
        enteredBy: { select: { id: true, name: true, role: true } },
        reviewedBy: { select: { id: true, name: true } },
        allocations: {
          include: {
            bill: { select: { billingMonth: true, serviceType: true } },
          },
        },
      },
    });

    res.json({
      payments: payments.map((p) => ({
        id: p.id,
        receiptNumber: p.receiptNumber,
        customerId: p.customerId,
        customerCode: p.customer.customerCode,
        customerName: p.customer.name,
        customerMobile: p.customer.mobile,
        customerArea: p.customer.area,
        totalAmount: toNum(p.totalAmount),
        cableAmount: toNum(p.cableAmount),
        internetAmount: toNum(p.internetAmount),
        method: p.method,
        serviceSelection: p.serviceSelection,
        paymentDate: formatDateIST(p.paymentDate),
        upiReference: p.upiReference,
        upiRecipient: (p.upiRecipient === 'BALAJI' || p.upiRecipient === 'NITHEESH') ? p.upiRecipient : null,
        idempotencyKey: p.idempotencyKey,
        approvalStatus: p.approvalStatus,
        enteredByName: p.enteredBy.name,
        enteredByRole: p.enteredBy.role,
        reviewedByName: p.reviewedBy?.name ?? null,
        reviewedAt: p.reviewedAt,
        rejectionReason: p.rejectionReason,
        reversalReason: p.reversalReason,
        correctionNote: p.correctionNote,
        correctionRequestedAt: p.correctionRequestedAt,
        cablePrevOutstanding:
          p.cablePrevOutstanding !== null ? toNum(p.cablePrevOutstanding) : null,
        cableRemainingOutstanding:
          p.cableRemainingOutstanding !== null ? toNum(p.cableRemainingOutstanding) : null,
        internetPrevOutstanding:
          p.internetPrevOutstanding !== null ? toNum(p.internetPrevOutstanding) : null,
        internetRemainingOutstanding:
          p.internetRemainingOutstanding !== null ? toNum(p.internetRemainingOutstanding) : null,
        notes: p.notes,
        handoverId: p.handoverId ?? null,
        createdAt: p.createdAt,
        allocations: p.allocations.map((a) => ({
          id: a.id,
          serviceType: a.serviceType,
          billingMonth: a.bill?.billingMonth ?? 'ADVANCE_CREDIT',
          amount: toNum(a.amount),
        })),
      })),
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const createPaymentSchema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  method: z.enum(['CASH', 'UPI']),
  serviceSelection: z.enum(['CABLE', 'INTERNET', 'BOTH']),
  cableAmount: z.number().min(0),
  internetAmount: z.number().min(0),
  totalAmount: z.number().positive('Payment amount must be greater than ₹0'),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  upiReference: z.string().trim().max(80).optional(),
  upiRecipient: z.enum(['BALAJI', 'NITHEESH']).optional().nullable(),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
  notes: z.string().trim().max(400).optional(),
  autoApprove: z.boolean().optional(),
});

router.post('/', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = createPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment details.' });
    return;
  }

  const d = parsed.data;
  const cableAmt = d.serviceSelection === 'INTERNET' ? 0 : roundMoney(d.cableAmount);
  const internetAmt = d.serviceSelection === 'CABLE' ? 0 : roundMoney(d.internetAmount);
  const totalAmt = roundMoney(d.totalAmount);

  if (Math.abs(roundMoney(cableAmt + internetAmt) - totalAmt) > 0.01) {
    res.status(400).json({
      error: 'Cable TV allocation + Internet Broadband allocation must equal the total payment amount.',
    });
    return;
  }

  if (d.serviceSelection === 'CABLE' && cableAmt <= 0) {
    res.status(400).json({ error: 'Cable TV amount must be greater than zero.' });
    return;
  }
  if (d.serviceSelection === 'INTERNET' && internetAmt <= 0) {
    res.status(400).json({ error: 'Internet amount must be greater than zero.' });
    return;
  }
  if (d.serviceSelection === 'BOTH' && (cableAmt <= 0 || internetAmt <= 0)) {
    res.status(400).json({
      error: 'Both Cable TV and Internet Broadband amounts must be greater than zero when paying for Both.',
    });
    return;
  }

  const paymentDateStr = d.paymentDate || getTodayIST();
  const paymentDateObj = parseISTDateToUTC(paymentDateStr);
  const isOwner = req.authUser!.role === UserRole.OWNER;
  const shouldApproveNow = isOwner && (d.autoApprove ?? true);

  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);

    if (d.idempotencyKey) {
      const existingByKey = await prisma.payment.findUnique({
        where: { idempotencyKey: d.idempotencyKey },
      });
      if (existingByKey) {
        if (!isOwner && existingByKey.enteredById !== req.authUser!.id) {
          res.status(409).json({ error: 'Duplicate submission key conflict.' });
          return;
        }
        res.status(200).json({
          duplicatePrevented: true,
          payment: {
            ...existingByKey,
            totalAmount: toNum(existingByKey.totalAmount),
            cableAmount: toNum(existingByKey.cableAmount),
            internetAmount: toNum(existingByKey.internetAmount),
            paymentDate: formatDateIST(existingByKey.paymentDate),
          },
        });
        return;
      }
    }

    const payment = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({
        where: { id: d.customerId },
        include: { cableSubscription: true, internetSubscription: true },
      });
      if (!customer) throw new Error('CUSTOMER_NOT_FOUND');

      if (cableAmt > 0 && !customer.cableSubscription) {
        throw new Error('NO_CABLE_SUB');
      }
      if (internetAmt > 0 && !customer.internetSubscription) {
        throw new Error('NO_INTERNET_SUB');
      }

      const receiptNumber = await generateNextReceiptNumber(tx);

      const created = await tx.payment.create({
        data: {
          receiptNumber,
          customerId: customer.id,
          totalAmount: totalAmt,
          cableAmount: cableAmt,
          internetAmount: internetAmt,
          method: d.method as PaymentMethod,
          serviceSelection: d.serviceSelection as ServiceSelection,
          paymentDate: paymentDateObj,
          upiReference: d.method === 'UPI' ? d.upiReference || null : null,
          upiRecipient: d.method === 'UPI' ? d.upiRecipient || null : null,
          idempotencyKey: d.idempotencyKey || null,
          approvalStatus: ApprovalStatus.PENDING_APPROVAL,
          enteredById: req.authUser!.id,
          notes: d.notes || null,
        },
      });

      const upiLabel =
        d.method === 'UPI' && d.upiRecipient
          ? ` (${d.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'})`
          : '';

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'PAYMENT_ENTERED',
          entityType: 'Payment',
          entityId: created.id,
          summary: `${req.authUser!.name} added ${d.method}${upiLabel} payment ${receiptNumber} of ₹${totalAmt} for ${customer.name} (${customer.customerCode})${shouldApproveNow ? '' : " to Today's Collection"}.`,
        },
      });

      if (shouldApproveNow) {
        await approveAndAllocatePayment(tx, created.id, req.authUser!.id);
      }

      return await tx.payment.findUnique({ where: { id: created.id } });
    });

    res.status(201).json({
      payment: payment
        ? {
            ...payment,
            totalAmount: toNum(payment.totalAmount),
            cableAmount: toNum(payment.cableAmount),
            internetAmount: toNum(payment.internetAmount),
            paymentDate: formatDateIST(payment.paymentDate),
          }
        : null,
    });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'CUSTOMER_NOT_FOUND') {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }
      if (err.message === 'NO_CABLE_SUB') {
        res.status(400).json({ error: 'This customer does not have a Cable TV subscription.' });
        return;
      }
      if (err.message === 'NO_INTERNET_SUB') {
        res.status(400).json({ error: 'This customer does not have an Internet Broadband subscription.' });
        return;
      }
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.post('/:id/approve', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const paymentId = String(req.params.id);
  try {
    const prisma = getPrisma();
    await prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findUnique({
        where: { id: paymentId },
        select: { handoverId: true },
      });
      if (!existing) throw new Error('Payment not found.');
      if (existing.handoverId) {
        throw new Error(
          'This payment belongs to a Daily Collection Approval batch. Please approve the entire daily collection batch together.',
        );
      }
      await approveAndAllocatePayment(tx, paymentId, req.authUser!.id);
    });
    res.json({ ok: true });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('not found') ||
        err.message.includes('already') ||
        err.message.includes('Reversed') ||
        err.message.includes('Daily Collection Approval batch'))
    ) {
      res.status(400).json({ error: err.message });
      return;
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const reasonSchema = z.object({
  reason: z.string().trim().min(3, 'Please provide a reason (at least 3 characters)').max(300),
});

router.post('/:id/reject', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = reasonSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Rejection reason is required.' });
    return;
  }

  const paymentId = String(req.params.id);

  try {
    const prisma = getPrisma();
    await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { customer: true },
      });
      if (!payment) throw new Error('NOT_FOUND');
      if (payment.handoverId) {
        throw new Error('BELONGS_TO_BATCH');
      }
      if (
        payment.approvalStatus !== ApprovalStatus.PENDING_APPROVAL &&
        payment.approvalStatus !== ApprovalStatus.CORRECTION_REQUESTED
      ) {
        throw new Error('ONLY_PENDING');
      }

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          approvalStatus: ApprovalStatus.REJECTED,
          rejectionReason: parsed.data.reason,
          reviewedById: req.authUser!.id,
          reviewedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'PAYMENT_REJECTED',
          entityType: 'Payment',
          entityId: payment.id,
          summary: `Rejected payment ${payment.receiptNumber} for ${payment.customer.name}. Reason: ${parsed.data.reason}`,
        },
      });
    });

    res.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Payment not found.' });
      return;
    }
    if (err instanceof Error && err.message === 'BELONGS_TO_BATCH') {
      res.status(400).json({
        error:
          'This payment belongs to a Daily Collection Approval batch. Please reject the entire daily collection batch together.',
      });
      return;
    }
    if (err instanceof Error && err.message === 'ONLY_PENDING') {
      res.status(400).json({ error: 'Only pending payments can be rejected.' });
      return;
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.post('/:id/reverse', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = reasonSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reversal reason is required.' });
    return;
  }

  const paymentId = String(req.params.id);

  try {
    const prisma = getPrisma();
    await prisma.$transaction(async (tx) => {
      await reverseApprovedPayment(tx, paymentId, req.authUser!.id, parsed.data.reason);
    });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && (err.message.includes('not found') || err.message.includes('Only approved'))) {
      res.status(400).json({ error: err.message });
      return;
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const correctionSchema = z.object({
  note: z.string().trim().min(3, 'Please describe the correction needed (min 3 characters)').max(400),
});

router.post('/:id/request-correction', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = correctionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Correction note is required.' });
    return;
  }

  const paymentId = String(req.params.id);

  try {
    const prisma = getPrisma();
    await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { customer: true },
      });
      if (!payment) throw new Error('NOT_FOUND');
      if (req.authUser!.role === UserRole.WORKER && payment.enteredById !== req.authUser!.id) {
        throw new Error('FORBIDDEN');
      }
      if (payment.approvalStatus === ApprovalStatus.REVERSED) {
        throw new Error('REVERSED_CANNOT_CORRECT');
      }

      // Submitted/approved entries are never silently altered; log an audited correction note for Owner review
      const isSubmittedOrApproved =
        payment.approvalStatus === ApprovalStatus.APPROVED || Boolean(payment.handoverId);
      const shouldTransitionStatus = !isSubmittedOrApproved;

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          ...(shouldTransitionStatus ? { approvalStatus: ApprovalStatus.CORRECTION_REQUESTED } : {}),
          correctionNote: parsed.data.note,
          correctionRequestedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'PAYMENT_CORRECTION_REQUESTED',
          entityType: 'Payment',
          entityId: payment.id,
          summary: `${req.authUser!.name} requested a correction for ${payment.receiptNumber} (${payment.customer.name}): ${parsed.data.note}`,
          details: {
            receiptNumber: payment.receiptNumber,
            previousStatus: payment.approvalStatus,
            note: parsed.data.note,
          },
        },
      });
    });

    res.json({ ok: true });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Payment not found.' });
        return;
      }
      if (err.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'You can only request corrections on your own entries.' });
        return;
      }
      if (err.message === 'REVERSED_CANNOT_CORRECT') {
        res.status(400).json({ error: 'Reversed payments cannot be modified.' });
        return;
      }
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const updatePaymentSchema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  method: z.enum(['CASH', 'UPI']),
  serviceSelection: z.enum(['CABLE', 'INTERNET', 'BOTH']),
  cableAmount: z.number().min(0),
  internetAmount: z.number().min(0),
  totalAmount: z.number().positive('Payment amount must be greater than ₹0'),
  upiReference: z.string().trim().max(80).optional().nullable(),
  upiRecipient: z.enum(['BALAJI', 'NITHEESH']).optional().nullable(),
  notes: z.string().trim().max(400).optional().nullable(),
});

// Edit an UNSUBMITTED payment entry directly (no Owner approval required)
router.patch('/:id', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = updatePaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment details.' });
    return;
  }

  const paymentId = String(req.params.id);
  const d = parsed.data;
  const cableAmt = d.serviceSelection === 'INTERNET' ? 0 : roundMoney(d.cableAmount);
  const internetAmt = d.serviceSelection === 'CABLE' ? 0 : roundMoney(d.internetAmount);
  const totalAmt = roundMoney(d.totalAmount);

  if (Math.abs(roundMoney(cableAmt + internetAmt) - totalAmt) > 0.01) {
    res.status(400).json({
      error: 'Cable TV allocation + Internet Broadband allocation must equal the total payment amount.',
    });
    return;
  }
  if (d.serviceSelection === 'CABLE' && cableAmt <= 0) {
    res.status(400).json({ error: 'Cable TV amount must be greater than zero.' });
    return;
  }
  if (d.serviceSelection === 'INTERNET' && internetAmt <= 0) {
    res.status(400).json({ error: 'Internet amount must be greater than zero.' });
    return;
  }
  if (d.serviceSelection === 'BOTH' && (cableAmt <= 0 || internetAmt <= 0)) {
    res.status(400).json({
      error: 'Both Cable TV and Internet Broadband amounts must be greater than zero when paying for Both.',
    });
    return;
  }
  if (d.method === 'UPI' && !d.upiRecipient) {
    res.status(400).json({ error: 'Please select whose UPI received this payment (Balaji or Nitheesh).' });
    return;
  }

  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findUnique({
        where: { id: paymentId },
        include: {
          customer: { select: { name: true, customerCode: true } },
          allocations: { select: { id: true }, take: 1 },
        },
      });
      if (!existing) throw new Error('NOT_FOUND');
      if (req.authUser!.role === UserRole.WORKER && existing.enteredById !== req.authUser!.id) {
        throw new Error('FORBIDDEN');
      }
      if (existing.handoverId) {
        throw new Error('ALREADY_SUBMITTED');
      }
      if (
        existing.approvalStatus !== ApprovalStatus.PENDING_APPROVAL &&
        existing.approvalStatus !== ApprovalStatus.CORRECTION_REQUESTED
      ) {
        throw new Error('LOCKED_STATUS');
      }
      if (existing.allocations.length > 0) {
        throw new Error('ALREADY_ALLOCATED');
      }

      const nextCustomer = await tx.customer.findUnique({
        where: { id: d.customerId },
        include: { cableSubscription: true, internetSubscription: true },
      });
      if (!nextCustomer) throw new Error('CUSTOMER_NOT_FOUND');
      if (cableAmt > 0 && !nextCustomer.cableSubscription) throw new Error('NO_CABLE_SUB');
      if (internetAmt > 0 && !nextCustomer.internetSubscription) throw new Error('NO_INTERNET_SUB');

      const saved = await tx.payment.update({
        where: { id: existing.id },
        data: {
          customerId: nextCustomer.id,
          method: d.method as PaymentMethod,
          serviceSelection: d.serviceSelection as ServiceSelection,
          cableAmount: cableAmt,
          internetAmount: internetAmt,
          totalAmount: totalAmt,
          upiReference: d.method === 'UPI' ? d.upiReference?.trim() || null : null,
          upiRecipient: d.method === 'UPI' ? d.upiRecipient || null : null,
          notes: d.notes?.trim() || null,
        },
      });

      const dateStr = formatDateIST(existing.paymentDate);
      await syncDailyCollectionSummary(tx, dateStr);

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'PAYMENT_EDITED_BEFORE_SUBMIT',
          entityType: 'Payment',
          entityId: existing.id,
          summary: `${req.authUser!.name} edited unsubmitted entry ${existing.receiptNumber}: ${existing.customer.name} (₹${toNum(existing.totalAmount)}) → ${nextCustomer.name} (₹${totalAmt}, ${d.method}).`,
          details: {
            receiptNumber: existing.receiptNumber,
            previousCustomerName: existing.customer.name,
            previousAmount: toNum(existing.totalAmount),
            previousMethod: existing.method,
            nextCustomerName: nextCustomer.name,
            nextAmount: totalAmt,
            nextMethod: d.method,
            nextServiceSelection: d.serviceSelection,
          },
        },
      });

      return saved;
    });

    res.json({
      payment: {
        ...updated,
        totalAmount: toNum(updated.totalAmount),
        cableAmount: toNum(updated.cableAmount),
        internetAmount: toNum(updated.internetAmount),
        paymentDate: formatDateIST(updated.paymentDate),
      },
    });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Payment entry not found.' });
        return;
      }
      if (err.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'You can only edit your own unsubmitted entries.' });
        return;
      }
      if (err.message === 'ALREADY_SUBMITTED') {
        res.status(400).json({
          error: 'This entry is already submitted in a Daily Collection Approval batch and cannot be edited.',
        });
        return;
      }
      if (err.message === 'LOCKED_STATUS' || err.message === 'ALREADY_ALLOCATED') {
        res.status(400).json({
          error: 'Only unsubmitted draft entries can be edited directly without Owner approval.',
        });
        return;
      }
      if (err.message === 'CUSTOMER_NOT_FOUND') {
        res.status(404).json({ error: 'Selected customer not found.' });
        return;
      }
      if (err.message === 'NO_CABLE_SUB') {
        res.status(400).json({ error: 'This customer does not have a Cable TV subscription.' });
        return;
      }
      if (err.message === 'NO_INTERNET_SUB') {
        res.status(400).json({ error: 'This customer does not have an Internet Broadband subscription.' });
        return;
      }
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// Undo / delete an UNSUBMITTED payment entry directly (no Owner approval required)
router.delete('/:id', requireAuth, async (req: AuthedRequest, res) => {
  const paymentId = String(req.params.id);

  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);

    const removed = await prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findUnique({
        where: { id: paymentId },
        include: {
          customer: { select: { name: true, customerCode: true } },
          allocations: { select: { id: true }, take: 1 },
        },
      });
      if (!existing) throw new Error('NOT_FOUND');
      if (req.authUser!.role === UserRole.WORKER && existing.enteredById !== req.authUser!.id) {
        throw new Error('FORBIDDEN');
      }
      if (existing.handoverId) {
        throw new Error('ALREADY_SUBMITTED');
      }
      if (
        existing.approvalStatus !== ApprovalStatus.PENDING_APPROVAL &&
        existing.approvalStatus !== ApprovalStatus.CORRECTION_REQUESTED
      ) {
        throw new Error('LOCKED_STATUS');
      }
      if (existing.allocations.length > 0) {
        throw new Error('ALREADY_ALLOCATED');
      }

      const deleted = await tx.payment.deleteMany({
        where: {
          id: existing.id,
          handoverId: null,
          approvalStatus: {
            in: [ApprovalStatus.PENDING_APPROVAL, ApprovalStatus.CORRECTION_REQUESTED],
          },
        },
      });
      if (deleted.count === 0) {
        throw new Error('ALREADY_SUBMITTED');
      }

      const dateStr = formatDateIST(existing.paymentDate);
      await syncDailyCollectionSummary(tx, dateStr);

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'PAYMENT_UNDONE_BEFORE_SUBMIT',
          entityType: 'Payment',
          entityId: existing.id,
          summary: `${req.authUser!.name} undid unsubmitted entry ${existing.receiptNumber} (${existing.customer.name}, ₹${toNum(existing.totalAmount)}, ${existing.method}) from Today's Collection.`,
          details: {
            receiptNumber: existing.receiptNumber,
            customerCode: existing.customer.customerCode,
            customerName: existing.customer.name,
            totalAmount: toNum(existing.totalAmount),
            method: existing.method,
            paymentDate: dateStr,
          },
        },
      });

      return {
        receiptNumber: existing.receiptNumber,
        customerName: existing.customer.name,
        totalAmount: toNum(existing.totalAmount),
      };
    });

    res.json({ ok: true, removed });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Payment entry not found.' });
        return;
      }
      if (err.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'You can only undo your own unsubmitted entries.' });
        return;
      }
      if (err.message === 'ALREADY_SUBMITTED') {
        res.status(400).json({
          error: 'This entry is already submitted in a Daily Collection Approval batch. Delete the sent approval batch first if needed.',
        });
        return;
      }
      if (err.message === 'LOCKED_STATUS' || err.message === 'ALREADY_ALLOCATED') {
        res.status(400).json({
          error: 'Only unsubmitted draft entries can be undone directly without Owner approval.',
        });
        return;
      }
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// Daily Collection Handovers (Consolidated Daily Collection Approval Batches)
router.get('/handovers', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);
    const where =
      req.authUser!.role === UserRole.WORKER
        ? { workerId: req.authUser!.id }
        : { status: { not: HandoverStatus.DRAFT } };
    const handovers = await prisma.dailyHandover.findMany({
      where,
      orderBy: [{ collectionDate: 'desc' }, { createdAt: 'desc' }],
      include: {
        worker: { select: { id: true, name: true, username: true } },
        reviewedBy: { select: { name: true } },
        payments: {
          orderBy: [{ createdAt: 'asc' }],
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
          },
        },
      },
    });

    const mapped = await Promise.all(
      handovers.map(async (h) => {
        let batchPayments = h.payments;
        // Backwards-compatibility preview for legacy pending handovers submitted before handoverId linking
        if (batchPayments.length === 0 && h.status === HandoverStatus.PENDING && h.paymentCount > 0) {
          const dayStart = parseISTDateToUTC(h.collectionDate, false);
          const dayEnd = parseISTDateToUTC(h.collectionDate, true);
          batchPayments = await prisma.payment.findMany({
            where: {
              enteredById: h.workerId,
              paymentDate: { gte: dayStart, lte: dayEnd },
              handoverId: null,
              approvalStatus: {
                in: [ApprovalStatus.PENDING_APPROVAL, ApprovalStatus.CORRECTION_REQUESTED],
              },
            },
            orderBy: [{ createdAt: 'asc' }],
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
            },
          });
        }

        let cableTotal = 0;
        let internetTotal = 0;
        let balajiUpiTotal = 0;
        let nitheeshUpiTotal = 0;
        let unspecifiedUpiTotal = 0;

        const serializedPayments = batchPayments.map((p) => {
          const cAmt = toNum(p.cableAmount);
          const iAmt = toNum(p.internetAmount);
          const total = toNum(p.totalAmount);
          const upiRec: 'BALAJI' | 'NITHEESH' | null =
            p.upiRecipient === 'BALAJI' || p.upiRecipient === 'NITHEESH' ? p.upiRecipient : null;

          cableTotal = roundMoney(cableTotal + cAmt);
          internetTotal = roundMoney(internetTotal + iAmt);
          if (p.method === PaymentMethod.UPI) {
            if (upiRec === 'BALAJI') balajiUpiTotal = roundMoney(balajiUpiTotal + total);
            else if (upiRec === 'NITHEESH') nitheeshUpiTotal = roundMoney(nitheeshUpiTotal + total);
            else unspecifiedUpiTotal = roundMoney(unspecifiedUpiTotal + total);
          }

          return {
            paymentId: p.id,
            receiptNumber: p.receiptNumber,
            customerId: p.customerId,
            customerCode: p.customer.customerCode,
            customerName: p.customer.name,
            customerMobile: p.customer.mobile,
            customerArea: p.customer.area,
            serviceSelection: p.serviceSelection,
            cableAmount: cAmt,
            internetAmount: iAmt,
            totalAmount: total,
            method: p.method,
            upiRecipient: upiRec,
            upiReference: p.upiReference,
            paymentDate: formatDateIST(p.paymentDate),
            approvalStatus: p.approvalStatus,
            createdAt: p.createdAt.toISOString(),
          };
        });

        const cashCollected = toNum(h.cashCollected);
        const upiCollected = toNum(h.upiCollected);

        return {
          id: h.id,
          workerId: h.workerId,
          workerName: h.worker.name,
          collectionDate: h.collectionDate,
          cashCollected,
          upiCollected,
          actualCashHanded: h.actualCashHanded !== null ? toNum(h.actualCashHanded) : null,
          cashDifference: h.cashDifference !== null ? toNum(h.cashDifference) : null,
          totalCollected: roundMoney(cashCollected + upiCollected),
          paymentCount: h.paymentCount,
          notes: h.notes,
          status: h.status,
          reviewedByName: h.reviewedBy?.name ?? null,
          reviewedAt: h.reviewedAt,
          reviewNotes: h.reviewNotes,
          createdAt: h.createdAt,
          cableTotal,
          internetTotal,
          balajiUpiTotal,
          nitheeshUpiTotal,
          unspecifiedUpiTotal,
          payments: serializedPayments,
        };
      }),
    );

    res.json({ handovers: mapped });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const handoverSchema = z.object({
  collectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cashCollected: z.number().min(0).optional(),
  upiCollected: z.number().min(0).optional(),
  actualCashHanded: z.number().min(0).optional().nullable(),
  paymentCount: z.number().int().min(0).optional(),
  mode: z.enum(['DRAFT', 'SUBMITTED']).optional(),
  draftId: z.string().optional(),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
  notes: z.string().trim().max(4000).optional(),
});

router.post('/handovers', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = handoverSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid handover details.' });
    return;
  }

  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);
    const d = parsed.data;

    if (d.idempotencyKey) {
      const existingByKey = await prisma.dailyHandover.findUnique({
        where: { idempotencyKey: d.idempotencyKey },
      });
      if (existingByKey) {
        if (req.authUser!.role === UserRole.WORKER && existingByKey.workerId !== req.authUser!.id) {
          res.status(409).json({ error: 'Duplicate submission key conflict.' });
          return;
        }
        res.status(200).json({ handover: existingByKey, duplicatePrevented: true });
        return;
      }
    }

    const targetStatus = d.mode === 'DRAFT' ? HandoverStatus.DRAFT : HandoverStatus.PENDING;
    const dayStart = parseISTDateToUTC(d.collectionDate, false);
    const dayEnd = parseISTDateToUTC(d.collectionDate, true);

    const handover = await prisma.$transaction(async (tx) => {
      let computedCash = roundMoney(d.cashCollected ?? 0);
      let computedUpi = roundMoney(d.upiCollected ?? 0);
      let computedCount = d.paymentCount ?? 0;
      let computedCable = 0;
      let computedInternet = 0;
      let balajiUpi = 0;
      let nitheeshUpi = 0;
      let unsubmittedIds: string[] = [];
      let notesToSave = d.notes || null;

      if (targetStatus === HandoverStatus.PENDING) {
        // Server-authoritatively gather unsubmitted pending payments for this worker & date
        const unsubmitted = await tx.payment.findMany({
          where: {
            enteredById: req.authUser!.id,
            paymentDate: { gte: dayStart, lte: dayEnd },
            handoverId: null,
            approvalStatus: {
              in: [ApprovalStatus.PENDING_APPROVAL, ApprovalStatus.CORRECTION_REQUESTED],
            },
          },
          orderBy: [{ createdAt: 'asc' }],
          include: {
            customer: {
              select: {
                customerCode: true,
                name: true,
              },
            },
          },
        });

        if (unsubmitted.length === 0) {
          const existingSameDay = await tx.dailyHandover.findFirst({
            where: {
              workerId: req.authUser!.id,
              collectionDate: d.collectionDate,
              status: { in: [HandoverStatus.PENDING, HandoverStatus.ACCEPTED] },
            },
            orderBy: { createdAt: 'desc' },
          });
          if (existingSameDay?.status === HandoverStatus.PENDING) {
            throw new Error('ALREADY_SUBMITTED_PENDING');
          }
          if (existingSameDay?.status === HandoverStatus.ACCEPTED) {
            throw new Error('ALREADY_APPROVED_TODAY');
          }
          throw new Error('NO_UNSUBMITTED_PAYMENTS');
        }

        computedCash = 0;
        computedUpi = 0;
        computedCable = 0;
        computedInternet = 0;
        balajiUpi = 0;
        nitheeshUpi = 0;
        unsubmittedIds = unsubmitted.map((p) => p.id);
        computedCount = unsubmitted.length;

        const cableLines: string[] = [];
        const netLines: string[] = [];

        for (const p of unsubmitted) {
          const total = toNum(p.totalAmount);
          const cAmt = toNum(p.cableAmount);
          const iAmt = toNum(p.internetAmount);
          if (p.method === PaymentMethod.CASH) {
            computedCash = roundMoney(computedCash + total);
          } else {
            computedUpi = roundMoney(computedUpi + total);
            if (p.upiRecipient === 'BALAJI') balajiUpi = roundMoney(balajiUpi + total);
            else if (p.upiRecipient === 'NITHEESH') nitheeshUpi = roundMoney(nitheeshUpi + total);
          }
          const modeTxt =
            p.method === PaymentMethod.UPI
              ? p.upiRecipient
                ? `UPI-${p.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'}`
                : 'UPI'
              : 'Cash';
          const pDate = formatDateIST(p.paymentDate);
          if (cAmt > 0) {
            computedCable = roundMoney(computedCable + cAmt);
            cableLines.push(
              `${cableLines.length + 1}. ${p.customer.name} (${p.customer.customerCode}) | ₹${cAmt} | ${pDate} | ${modeTxt}`,
            );
          }
          if (iAmt > 0) {
            computedInternet = roundMoney(computedInternet + iAmt);
            netLines.push(
              `${netLines.length + 1}. ${p.customer.name} (${p.customer.customerCode}) | ₹${iAmt} | ${pDate} | ${modeTxt}`,
            );
          }
        }

        const totalAll = roundMoney(computedCash + computedUpi);
        const autoSummaryLines = [
          `Daily Collection (${d.collectionDate}) — ${req.authUser!.name}`,
          `Total: ₹${totalAll} | Cable: ₹${computedCable} | Internet: ₹${computedInternet}`,
          `Cash: ₹${computedCash} | UPI: ₹${computedUpi} (Balaji: ₹${balajiUpi}, Nitheesh: ₹${nitheeshUpi})`,
          `Payments: ${computedCount}`,
          '',
          `Cable Customers (${cableLines.length}):`,
          ...(cableLines.length > 0 ? cableLines : ['None']),
          '',
          `Internet Customers (${netLines.length}):`,
          ...(netLines.length > 0 ? netLines : ['None']),
        ];
        if (d.notes && d.notes.trim() && !d.notes.includes('Cable Customers (')) {
          autoSummaryLines.push('', `Remarks: ${d.notes.trim()}`);
        }
        notesToSave = autoSummaryLines.join('\n').slice(0, 3900);
      }

      const actualCash =
        d.actualCashHanded !== undefined && d.actualCashHanded !== null
          ? roundMoney(d.actualCashHanded)
          : computedCash;
      const cashDifference = roundMoney(actualCash - computedCash);

      let saved;
      if (d.draftId) {
        const existingDraft = await tx.dailyHandover.findUnique({ where: { id: d.draftId } });
        if (!existingDraft) throw new Error('DRAFT_NOT_FOUND');
        if (existingDraft.workerId !== req.authUser!.id || existingDraft.status !== HandoverStatus.DRAFT) {
          throw new Error('DRAFT_CANNOT_EDIT');
        }
        saved = await tx.dailyHandover.update({
          where: { id: d.draftId },
          data: {
            collectionDate: d.collectionDate,
            cashCollected: computedCash,
            upiCollected: computedUpi,
            actualCashHanded: actualCash,
            cashDifference,
            paymentCount: computedCount,
            notes: notesToSave,
            status: targetStatus,
            ...(d.idempotencyKey ? { idempotencyKey: d.idempotencyKey } : {}),
          },
        });
      } else {
        saved = await tx.dailyHandover.create({
          data: {
            workerId: req.authUser!.id,
            collectionDate: d.collectionDate,
            cashCollected: computedCash,
            upiCollected: computedUpi,
            actualCashHanded: actualCash,
            cashDifference,
            paymentCount: computedCount,
            idempotencyKey: d.idempotencyKey || null,
            notes: notesToSave,
            status: targetStatus,
          },
        });
      }

      if (targetStatus === HandoverStatus.PENDING && unsubmittedIds.length > 0) {
        const linked = await tx.payment.updateMany({
          where: {
            id: { in: unsubmittedIds },
            handoverId: null,
          },
          data: {
            handoverId: saved.id,
          },
        });
        if (linked.count !== unsubmittedIds.length) {
          throw new Error('CONCURRENT_SUBMISSION_CONFLICT');
        }
        await syncDailyCollectionSummary(tx, d.collectionDate);
      }

      if (targetStatus === HandoverStatus.PENDING) {
        const existingNotif = await tx.auditLog.findFirst({
          where: {
            action: 'DAILY_COLLECTION_NOTIFICATION',
            entityType: 'DailyHandover',
            entityId: saved.id,
          },
        });
        if (!existingNotif) {
          await tx.auditLog.create({
            data: {
              actorId: req.authUser!.id,
              action: 'DAILY_COLLECTION_NOTIFICATION',
              entityType: 'DailyHandover',
              entityId: saved.id,
              summary: `Daily Collection Approval — ${d.collectionDate} • Submitted by ${req.authUser!.name}: ₹${roundMoney(computedCash + computedUpi)} (Cable ₹${computedCable}, Internet ₹${computedInternet}, Cash ₹${computedCash}, UPI ₹${computedUpi}, ${computedCount} payments).`,
              details: {
                title: 'Daily Collection Approval',
                collectionDate: d.collectionDate,
                workerName: req.authUser!.name,
                grandTotal: roundMoney(computedCash + computedUpi),
                cableTotal: computedCable,
                internetTotal: computedInternet,
                cashCollected: computedCash,
                upiCollected: computedUpi,
                paymentCount: computedCount,
              },
            },
          });
        }
      }

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: targetStatus === HandoverStatus.DRAFT ? 'HANDOVER_DRAFT_SAVED' : 'HANDOVER_SUBMITTED',
          entityType: 'DailyHandover',
          entityId: saved.id,
          summary: `${req.authUser!.name} ${
            targetStatus === HandoverStatus.DRAFT ? 'saved draft' : 'submitted consolidated daily collection'
          } for ${d.collectionDate}: Total ₹${roundMoney(computedCash + computedUpi)} (Cable ₹${computedCable}, Internet ₹${computedInternet}, Cash ₹${computedCash}, UPI ₹${computedUpi}, ${computedCount} payments).`,
          details: {
            collectionDate: d.collectionDate,
            cableTotal: computedCable,
            internetTotal: computedInternet,
            cashCollected: computedCash,
            upiCollected: computedUpi,
            actualCashHanded: actualCash,
            paymentCount: computedCount,
          },
        },
      });

      return saved;
    });

    res.status(201).json({ handover });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'DRAFT_NOT_FOUND' || err.message === 'DRAFT_CANNOT_EDIT') {
        res.status(400).json({ error: 'Only your own draft handover can be updated.' });
        return;
      }
      if (err.message === 'ALREADY_SUBMITTED_PENDING') {
        res.status(409).json({
          error:
            "Today's collection has already been submitted and is awaiting Owner approval. Add new payments before submitting again.",
        });
        return;
      }
      if (err.message === 'ALREADY_APPROVED_TODAY') {
        res.status(409).json({
          error:
            "Today's collection has already been approved by the Owner. No new unsubmitted payments to send.",
        });
        return;
      }
      if (err.message === 'NO_UNSUBMITTED_PAYMENTS') {
        res.status(400).json({
          error: 'No unsubmitted payments recorded for this date yet. Add customer payments first.',
        });
        return;
      }
      if (err.message === 'CONCURRENT_SUBMISSION_CONFLICT') {
        res.status(409).json({
          error: 'Some payments were already submitted in another request. Please refresh and try again.',
        });
        return;
      }
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const reviewHandoverSchema = z
  .object({
    decision: z.enum(['ACCEPTED', 'REJECTED']),
    reviewNotes: z.string().trim().max(400).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.decision === 'REJECTED' && (!val.reviewNotes || val.reviewNotes.trim().length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A rejection reason (at least 3 characters) is required when rejecting a daily collection.',
        path: ['reviewNotes'],
      });
    }
  });

router.post('/handovers/:id/review', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = reviewHandoverSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review decision.' });
    return;
  }

  const handoverId = String(req.params.id);

  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);

    const outcome = await prisma.$transaction(async (tx) => {
      // Atomic status guard ensures no double-approval or double-crediting on concurrent clicks
      const claimed = await tx.dailyHandover.updateMany({
        where: { id: handoverId, status: HandoverStatus.PENDING },
        data: {
          status: parsed.data.decision as HandoverStatus,
          reviewedById: req.authUser!.id,
          reviewedAt: new Date(),
          reviewNotes: parsed.data.reviewNotes || null,
        },
      });

      if (claimed.count === 0) {
        const existing = await tx.dailyHandover.findUnique({ where: { id: handoverId } });
        if (!existing) throw new Error('NOT_FOUND');
        throw new Error('ALREADY_REVIEWED');
      }

      const handover = await tx.dailyHandover.findUnique({
        where: { id: handoverId },
        include: { worker: true },
      });
      if (!handover) throw new Error('NOT_FOUND');

      let batchPayments = await tx.payment.findMany({
        where: { handoverId: handover.id },
        orderBy: [{ createdAt: 'asc' }],
      });

      // Safe backwards-compatibility for legacy pending handovers created before handoverId linking
      if (batchPayments.length === 0 && handover.paymentCount > 0) {
        const dayStart = parseISTDateToUTC(handover.collectionDate, false);
        const dayEnd = parseISTDateToUTC(handover.collectionDate, true);
        const legacyUnlinked = await tx.payment.findMany({
          where: {
            enteredById: handover.workerId,
            paymentDate: { gte: dayStart, lte: dayEnd },
            handoverId: null,
            approvalStatus: {
              in: [ApprovalStatus.PENDING_APPROVAL, ApprovalStatus.CORRECTION_REQUESTED],
            },
          },
          orderBy: [{ createdAt: 'asc' }],
        });
        if (legacyUnlinked.length > 0) {
          await tx.payment.updateMany({
            where: {
              id: { in: legacyUnlinked.map((p) => p.id) },
              handoverId: null,
            },
            data: { handoverId: handover.id },
          });
          batchPayments = legacyUnlinked;
        }
      }

      const reviewable = batchPayments.filter(
        (p) =>
          p.approvalStatus === ApprovalStatus.PENDING_APPROVAL ||
          p.approvalStatus === ApprovalStatus.CORRECTION_REQUESTED,
      );

      let approvedCount = 0;
      let rejectedCount = 0;
      let totalProcessed = 0;

      if (parsed.data.decision === 'ACCEPTED') {
        for (const p of reviewable) {
          await approveAndAllocatePayment(tx, p.id, req.authUser!.id);
          approvedCount += 1;
          totalProcessed = roundMoney(totalProcessed + toNum(p.totalAmount));
        }
      } else {
        const reason =
          parsed.data.reviewNotes?.trim() || 'Rejected by Owner in daily collection review.';
        if (reviewable.length > 0) {
          await tx.payment.updateMany({
            where: {
              id: { in: reviewable.map((p) => p.id) },
              approvalStatus: {
                in: [ApprovalStatus.PENDING_APPROVAL, ApprovalStatus.CORRECTION_REQUESTED],
              },
            },
            data: {
              approvalStatus: ApprovalStatus.REJECTED,
              rejectionReason: reason,
              reviewedById: req.authUser!.id,
              reviewedAt: new Date(),
            },
          });
          rejectedCount = reviewable.length;
          totalProcessed = reviewable.reduce((s, p) => roundMoney(s + toNum(p.totalAmount)), 0);
        }
      }

      await syncDailyCollectionSummary(tx, handover.collectionDate);

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: `HANDOVER_${parsed.data.decision}`,
          entityType: 'DailyHandover',
          entityId: handover.id,
          summary: `${parsed.data.decision === 'ACCEPTED' ? 'Approved' : 'Rejected'} entire daily collection from ${handover.worker.name} for ${handover.collectionDate} (${reviewable.length} payments, ₹${roundMoney(toNum(handover.cashCollected) + toNum(handover.upiCollected))}).${
            parsed.data.reviewNotes ? ` Note: ${parsed.data.reviewNotes}` : ''
          }`,
          details: {
            collectionDate: handover.collectionDate,
            decision: parsed.data.decision,
            approvedCount,
            rejectedCount,
            totalProcessed,
          },
        },
      });

      return {
        approvedCount,
        rejectedCount,
        totalProcessed,
        collectionDate: handover.collectionDate,
      };
    });

    res.json({ ok: true, ...outcome });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Daily collection submission not found.' });
      return;
    }
    if (err instanceof Error && err.message === 'ALREADY_REVIEWED') {
      res.status(409).json({
        error: 'This daily collection submission has already been reviewed.',
      });
      return;
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const deleteHandoverSchema = z.object({
  deletePayments: z.boolean().optional(),
});

// Delete a sent/rejected/draft Daily Collection Approval (Owner: any non-approved batch; Worker: own non-approved batch).
// Never deletes ACCEPTED handovers or any APPROVED/REVERSED payment records.
router.delete('/handovers/:id', requireAuth, async (req: AuthedRequest, res) => {
  const handoverId = String(req.params.id || '').trim();
  if (!handoverId) {
    res.status(400).json({ error: 'Approval ID is required.' });
    return;
  }

  const parsedBody = deleteHandoverSchema.safeParse(req.body ?? {});
  if (!parsedBody.success) {
    res.status(400).json({ error: 'Invalid delete request.' });
    return;
  }

  const deletePayments =
    typeof parsedBody.data.deletePayments === 'boolean'
      ? parsedBody.data.deletePayments
      : req.query.deletePayments === 'true';

  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);

    const outcome = await prisma.$transaction(async (tx) => {
      const handover = await tx.dailyHandover.findUnique({
        where: { id: handoverId },
        include: { worker: { select: { name: true } } },
      });
      if (!handover) {
        throw new Error('NOT_FOUND');
      }

      if (req.authUser!.role === UserRole.WORKER && handover.workerId !== req.authUser!.id) {
        throw new Error('FORBIDDEN');
      }

      if (handover.status === HandoverStatus.ACCEPTED) {
        throw new Error('CANNOT_DELETE_APPROVED');
      }

      const protectedCount = await tx.payment.count({
        where: {
          handoverId: handover.id,
          approvalStatus: { in: [ApprovalStatus.APPROVED, ApprovalStatus.REVERSED] },
        },
      });
      if (protectedCount > 0) {
        throw new Error('HAS_APPROVED_PAYMENTS');
      }

      const linkedPayments = await tx.payment.findMany({
        where: { handoverId: handover.id },
        select: { id: true },
      });
      const linkedIds = linkedPayments.map((p) => p.id);

      let deletedPaymentsCount = 0;
      let unlinkedPaymentsCount = 0;

      if (deletePayments) {
        if (linkedIds.length > 0) {
          const allocCount = await tx.paymentAllocation.count({
            where: { paymentId: { in: linkedIds } },
          });
          if (allocCount > 0) {
            throw new Error('HAS_ALLOCATIONS');
          }

          const deleted = await tx.payment.deleteMany({
            where: {
              handoverId: handover.id,
              approvalStatus: {
                in: [
                  ApprovalStatus.PENDING_APPROVAL,
                  ApprovalStatus.CORRECTION_REQUESTED,
                  ApprovalStatus.REJECTED,
                ],
              },
            },
          });
          deletedPaymentsCount = deleted.count;
        }
      } else if (linkedIds.length > 0) {
        const unlinked = await tx.payment.updateMany({
          where: {
            handoverId: handover.id,
            approvalStatus: {
              in: [
                ApprovalStatus.PENDING_APPROVAL,
                ApprovalStatus.CORRECTION_REQUESTED,
                ApprovalStatus.REJECTED,
              ],
            },
          },
          data: {
            handoverId: null,
            ...(handover.status === HandoverStatus.REJECTED
              ? {
                  approvalStatus: ApprovalStatus.PENDING_APPROVAL,
                  rejectionReason: null,
                  reviewedById: null,
                  reviewedAt: null,
                }
              : {}),
          },
        });
        unlinkedPaymentsCount = unlinked.count;
      }

      // Remove the single consolidated notification tied to this batch
      await tx.auditLog.deleteMany({
        where: {
          action: 'DAILY_COLLECTION_NOTIFICATION',
          entityType: 'DailyHandover',
          entityId: handover.id,
        },
      });

      await tx.dailyHandover.delete({ where: { id: handover.id } });

      await syncDailyCollectionSummary(tx, handover.collectionDate);

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'HANDOVER_DELETED',
          entityType: 'DailyHandover',
          entityId: handover.id,
          summary: `${req.authUser!.name} (${req.authUser!.role}) deleted ${handover.status} daily collection approval from ${handover.worker.name} for ${handover.collectionDate} (₹${roundMoney(toNum(handover.cashCollected) + toNum(handover.upiCollected))}, ${deletePayments ? `${deletedPaymentsCount} unapproved test payments deleted` : `${unlinkedPaymentsCount} payments returned to Today's Collection`}).`,
          details: {
            collectionDate: handover.collectionDate,
            workerName: handover.worker.name,
            previousStatus: handover.status,
            deletePayments,
            deletedPaymentsCount,
            unlinkedPaymentsCount,
          },
        },
      });

      return {
        collectionDate: handover.collectionDate,
        deletedPaymentsCount,
        unlinkedPaymentsCount,
      };
    });

    res.json({ ok: true, ...outcome });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Daily collection approval not found.' });
        return;
      }
      if (err.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'You can only delete your own sent approvals.' });
        return;
      }
      if (err.message === 'CANNOT_DELETE_APPROVED') {
        res.status(400).json({
          error: 'Approved daily collections cannot be deleted to protect customer balances and history.',
        });
        return;
      }
      if (err.message === 'HAS_APPROVED_PAYMENTS' || err.message === 'HAS_ALLOCATIONS') {
        res.status(400).json({
          error: 'This approval contains confirmed/allocated payments and cannot be deleted.',
        });
        return;
      }
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// Owner-only: Remove ALL pending, draft, and rejected test approvals and unapproved payments
// Strictly preserves all ACCEPTED handovers, APPROVED payments, REVERSED payments, and customer bills/balances.
router.post('/cleanup-test-approvals', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);

    const outcome = await prisma.$transaction(async (tx) => {
      // 1. Find all non-accepted handovers (DRAFT, PENDING, REJECTED)
      const candidateHandovers = await tx.dailyHandover.findMany({
        where: {
          status: {
            in: [HandoverStatus.DRAFT, HandoverStatus.PENDING, HandoverStatus.REJECTED],
          },
        },
        select: { id: true, collectionDate: true, status: true },
      });

      // Double-safety guard: skip any handover that happens to reference APPROVED or REVERSED payments
      const protectedHandoverRows =
        candidateHandovers.length > 0
          ? await tx.payment.findMany({
              where: {
                handoverId: { in: candidateHandovers.map((h) => h.id) },
                approvalStatus: { in: [ApprovalStatus.APPROVED, ApprovalStatus.REVERSED] },
              },
              select: { handoverId: true },
            })
          : [];
      const protectedHandoverIds = new Set(
        protectedHandoverRows.map((p) => p.handoverId).filter((id): id is string => Boolean(id)),
      );

      const deletableHandovers = candidateHandovers.filter((h) => !protectedHandoverIds.has(h.id));
      const deletableHandoverIds = deletableHandovers.map((h) => h.id);

      // 2. Find all unapproved / rejected payments (never APPROVED or REVERSED)
      const candidatePayments = await tx.payment.findMany({
        where: {
          approvalStatus: {
            in: [
              ApprovalStatus.PENDING_APPROVAL,
              ApprovalStatus.CORRECTION_REQUESTED,
              ApprovalStatus.REJECTED,
            ],
          },
        },
        select: { id: true, paymentDate: true },
      });

      // Double-safety guard: never delete any payment that has PaymentAllocation rows
      const allocatedPaymentRows =
        candidatePayments.length > 0
          ? await tx.paymentAllocation.findMany({
              where: { paymentId: { in: candidatePayments.map((p) => p.id) } },
              select: { paymentId: true },
            })
          : [];
      const allocatedPaymentIds = new Set(allocatedPaymentRows.map((a) => a.paymentId));
      const deletablePayments = candidatePayments.filter((p) => !allocatedPaymentIds.has(p.id));
      const deletablePaymentIds = deletablePayments.map((p) => p.id);

      const affectedDates = new Set<string>();
      for (const h of deletableHandovers) {
        if (h.collectionDate) affectedDates.add(h.collectionDate);
      }
      for (const p of deletablePayments) {
        affectedDates.add(formatDateIST(p.paymentDate));
      }

      // 3. Delete unapproved/rejected test payments first
      let deletedPayments = 0;
      if (deletablePaymentIds.length > 0) {
        const payRes = await tx.payment.deleteMany({
          where: {
            id: { in: deletablePaymentIds },
            approvalStatus: {
              in: [
                ApprovalStatus.PENDING_APPROVAL,
                ApprovalStatus.CORRECTION_REQUESTED,
                ApprovalStatus.REJECTED,
              ],
            },
          },
        });
        deletedPayments = payRes.count;
      }

      // 4. Delete notifications tied to those handovers & delete the handovers
      let deletedHandovers = 0;
      if (deletableHandoverIds.length > 0) {
        await tx.auditLog.deleteMany({
          where: {
            action: 'DAILY_COLLECTION_NOTIFICATION',
            entityType: 'DailyHandover',
            entityId: { in: deletableHandoverIds },
          },
        });
        const handRes = await tx.dailyHandover.deleteMany({
          where: {
            id: { in: deletableHandoverIds },
            status: {
              in: [HandoverStatus.DRAFT, HandoverStatus.PENDING, HandoverStatus.REJECTED],
            },
          },
        });
        deletedHandovers = handRes.count;
      }

      // 5. Re-sync DailyCollectionSummary for every affected date
      for (const dateStr of affectedDates) {
        await syncDailyCollectionSummary(tx, dateStr);
      }

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'TEST_APPROVALS_CLEANED',
          entityType: 'DailyHandover',
          entityId: 'bulk-cleanup',
          summary: `${req.authUser!.name} cleared ${deletedHandovers} pending/rejected approval batch(es) and ${deletedPayments} unapproved/rejected payment entry(ies). All approved history preserved.`,
          details: {
            deletedHandovers,
            deletedPayments,
            skippedProtectedHandovers: protectedHandoverIds.size,
            skippedAllocatedPayments: allocatedPaymentIds.size,
            affectedDates: Array.from(affectedDates),
          },
        },
      });

      return {
        deletedHandovers,
        deletedPayments,
        affectedDates: Array.from(affectedDates),
      };
    });

    res.json({ ok: true, ...outcome });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// Consolidated Daily Collection Approval Notifications (EXACTLY ONE notification per submitted daily batch)
router.get('/notifications', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);
    const where =
      req.authUser!.role === UserRole.WORKER
        ? { workerId: req.authUser!.id, status: { not: HandoverStatus.DRAFT } }
        : { status: { not: HandoverStatus.DRAFT } };

    const handovers = await prisma.dailyHandover.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      take: 30,
      include: {
        worker: { select: { name: true } },
        reviewedBy: { select: { name: true } },
        payments: {
          orderBy: [{ createdAt: 'asc' }],
          include: {
            customer: {
              select: {
                customerCode: true,
                name: true,
                mobile: true,
              },
            },
          },
        },
      },
    });

    const notifications = handovers.map((h) => {
      let cableTotal = 0;
      let internetTotal = 0;
      const cableCustomers: Array<{
        paymentId: string;
        customerName: string;
        customerCode: string;
        customerMobile: string | null;
        amount: number;
        paymentDate: string;
        method: 'CASH' | 'UPI';
        upiRecipient: 'BALAJI' | 'NITHEESH' | null;
        createdAt: string;
      }> = [];
      const internetCustomers: typeof cableCustomers = [];

      for (const p of h.payments) {
        const cAmt = toNum(p.cableAmount);
        const iAmt = toNum(p.internetAmount);
        const upiRec: 'BALAJI' | 'NITHEESH' | null =
          p.upiRecipient === 'BALAJI' || p.upiRecipient === 'NITHEESH' ? p.upiRecipient : null;
        const pDate = formatDateIST(p.paymentDate);

        if (cAmt > 0) {
          cableTotal = roundMoney(cableTotal + cAmt);
          cableCustomers.push({
            paymentId: p.id,
            customerName: p.customer.name,
            customerCode: p.customer.customerCode,
            customerMobile: p.customer.mobile,
            amount: cAmt,
            paymentDate: pDate,
            method: p.method,
            upiRecipient: upiRec,
            createdAt: p.createdAt.toISOString(),
          });
        }
        if (iAmt > 0) {
          internetTotal = roundMoney(internetTotal + iAmt);
          internetCustomers.push({
            paymentId: p.id,
            customerName: p.customer.name,
            customerCode: p.customer.customerCode,
            customerMobile: p.customer.mobile,
            amount: iAmt,
            paymentDate: pDate,
            method: p.method,
            upiRecipient: upiRec,
            createdAt: p.createdAt.toISOString(),
          });
        }
      }

      const cashTotal = toNum(h.cashCollected);
      const upiTotal = toNum(h.upiCollected);

      return {
        id: h.id,
        handoverId: h.id,
        title: 'Daily Collection Approval' as const,
        status: h.status as 'PENDING' | 'ACCEPTED' | 'REJECTED',
        collectionDate: h.collectionDate,
        workerName: h.worker.name,
        grandTotal: roundMoney(cashTotal + upiTotal),
        cableTotal,
        internetTotal,
        cashTotal,
        upiTotal,
        paymentCount: h.paymentCount,
        createdAt: h.createdAt.toISOString(),
        reviewedAt: h.reviewedAt ? h.reviewedAt.toISOString() : null,
        reviewedByName: h.reviewedBy?.name ?? null,
        reviewNotes: h.reviewNotes,
        cableCustomers,
        internetCustomers,
      };
    });

    res.json({
      unreadCount: notifications.filter((n) => n.status === 'PENDING').length,
      notifications,
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// Consolidated Today's Collection (accessible to BOTH Workers and Owners)
router.get('/today-collection', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);

    const dateParam =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getTodayIST();

    const dayStart = parseISTDateToUTC(dateParam, false);
    const dayEnd = parseISTDateToUTC(dateParam, true);

    const isWorker = req.authUser!.role === UserRole.WORKER;

    const [payments, rejectedCount, latestHandover] = await Promise.all([
      prisma.payment.findMany({
        where: {
          paymentDate: { gte: dayStart, lte: dayEnd },
          ...(isWorker ? { enteredById: req.authUser!.id } : {}),
          approvalStatus: {
            in: [
              ApprovalStatus.PENDING_APPROVAL,
              ApprovalStatus.CORRECTION_REQUESTED,
              ApprovalStatus.APPROVED,
            ],
          },
        },
        orderBy: [{ createdAt: 'asc' }],
        include: {
          customer: {
            select: {
              id: true,
              customerCode: true,
              name: true,
              mobile: true,
              area: true,
              cableSubscription: { select: { monthlyCharge: true } },
              internetSubscription: { select: { monthlyCharge: true } },
            },
          },
          enteredBy: { select: { id: true, name: true, role: true } },
        },
      }),
      prisma.payment.count({
        where: {
          paymentDate: { gte: dayStart, lte: dayEnd },
          approvalStatus: ApprovalStatus.REJECTED,
          ...(isWorker ? { enteredById: req.authUser!.id } : {}),
        },
      }),
      prisma.dailyHandover.findFirst({
        where: {
          collectionDate: dateParam,
          status: { not: HandoverStatus.DRAFT },
          ...(isWorker ? { workerId: req.authUser!.id } : {}),
        },
        orderBy: { createdAt: 'desc' },
        include: { worker: { select: { name: true } } },
      }),
    ]);

    const cableCustomers: Array<{
      paymentId: string;
      receiptNumber: string;
      customerId: string;
      customerCode: string;
      customerName: string;
      customerMobile: string | null;
      customerArea: string | null;
      monthlyBill: number;
      amount: number;
      totalPaymentAmount: number;
      method: 'CASH' | 'UPI';
      upiRecipient: 'BALAJI' | 'NITHEESH' | null;
      upiReference: string | null;
      approvalStatus: ApprovalStatus;
      paymentDate: string;
      enteredByName: string;
      enteredByRole: UserRole;
      handoverId: string | null;
      createdAt: string;
    }> = [];

    const internetCustomers: typeof cableCustomers = [];

    let consolidatedTotal = 0;
    let cableTotal = 0;
    let internetTotal = 0;
    let cableBillTotal = 0;
    let internetBillTotal = 0;
    let cashTotal = 0;
    let upiTotal = 0;
    let balajiUpiTotal = 0;
    let nitheeshUpiTotal = 0;
    let unspecifiedUpiTotal = 0;
    let approvedTotal = 0;
    let pendingApprovalTotal = 0;
    let pendingCount = 0;
    let unsubmittedCount = 0;
    let unsubmittedTotal = 0;
    let unsubmittedCableTotal = 0;
    let unsubmittedInternetTotal = 0;
    let unsubmittedCashTotal = 0;
    let unsubmittedUpiTotal = 0;
    let submittedPendingCount = 0;
    let submittedPendingTotal = 0;
    const unsubmittedPaymentIds: string[] = [];

    for (const p of payments) {
      const cAmt = toNum(p.cableAmount);
      const iAmt = toNum(p.internetAmount);
      const total = toNum(p.totalAmount);
      const upiRec: 'BALAJI' | 'NITHEESH' | null =
        p.upiRecipient === 'BALAJI' || p.upiRecipient === 'NITHEESH' ? p.upiRecipient : null;
      const pDateStr = formatDateIST(p.paymentDate);

      consolidatedTotal = roundMoney(consolidatedTotal + total);
      if (p.method === PaymentMethod.CASH) {
        cashTotal = roundMoney(cashTotal + total);
      } else {
        upiTotal = roundMoney(upiTotal + total);
        if (upiRec === 'BALAJI') balajiUpiTotal = roundMoney(balajiUpiTotal + total);
        else if (upiRec === 'NITHEESH') nitheeshUpiTotal = roundMoney(nitheeshUpiTotal + total);
        else unspecifiedUpiTotal = roundMoney(unspecifiedUpiTotal + total);
      }

      if (p.approvalStatus === ApprovalStatus.APPROVED) {
        approvedTotal = roundMoney(approvedTotal + total);
      } else {
        pendingApprovalTotal = roundMoney(pendingApprovalTotal + total);
        pendingCount++;

        const belongsToCaller = !isWorker || p.enteredBy.id === req.authUser!.id;
        if (!p.handoverId && belongsToCaller) {
          unsubmittedCount++;
          unsubmittedPaymentIds.push(p.id);
          unsubmittedTotal = roundMoney(unsubmittedTotal + total);
          unsubmittedCableTotal = roundMoney(unsubmittedCableTotal + cAmt);
          unsubmittedInternetTotal = roundMoney(unsubmittedInternetTotal + iAmt);
          if (p.method === PaymentMethod.CASH) {
            unsubmittedCashTotal = roundMoney(unsubmittedCashTotal + total);
          } else {
            unsubmittedUpiTotal = roundMoney(unsubmittedUpiTotal + total);
          }
        } else if (p.handoverId && belongsToCaller) {
          submittedPendingCount++;
          submittedPendingTotal = roundMoney(submittedPendingTotal + total);
        }
      }

      if (cAmt > 0) {
        const monthlyBill = toNum(p.customer.cableSubscription?.monthlyCharge);
        cableTotal = roundMoney(cableTotal + cAmt);
        cableBillTotal = roundMoney(cableBillTotal + monthlyBill);
        cableCustomers.push({
          paymentId: p.id,
          receiptNumber: p.receiptNumber,
          customerId: p.customerId,
          customerCode: p.customer.customerCode,
          customerName: p.customer.name,
          customerMobile: p.customer.mobile,
          customerArea: p.customer.area,
          monthlyBill,
          amount: cAmt,
          totalPaymentAmount: total,
          method: p.method,
          upiRecipient: upiRec,
          upiReference: p.upiReference,
          approvalStatus: p.approvalStatus,
          paymentDate: pDateStr,
          enteredByName: p.enteredBy.name,
          enteredByRole: p.enteredBy.role,
          handoverId: p.handoverId ?? null,
          createdAt: p.createdAt.toISOString(),
        });
      }

      if (iAmt > 0) {
        const monthlyBill = toNum(p.customer.internetSubscription?.monthlyCharge);
        internetTotal = roundMoney(internetTotal + iAmt);
        internetBillTotal = roundMoney(internetBillTotal + monthlyBill);
        internetCustomers.push({
          paymentId: p.id,
          receiptNumber: p.receiptNumber,
          customerId: p.customerId,
          customerCode: p.customer.customerCode,
          customerName: p.customer.name,
          customerMobile: p.customer.mobile,
          customerArea: p.customer.area,
          monthlyBill,
          amount: iAmt,
          totalPaymentAmount: total,
          method: p.method,
          upiRecipient: upiRec,
          upiReference: p.upiReference,
          approvalStatus: p.approvalStatus,
          paymentDate: pDateStr,
          enteredByName: p.enteredBy.name,
          enteredByRole: p.enteredBy.role,
          handoverId: p.handoverId ?? null,
          createdAt: p.createdAt.toISOString(),
        });
      }
    }

    const totalBillAmount = roundMoney(cableBillTotal + internetBillTotal);
    const fmt = (n: number) => `₹${Math.round(n * 100) / 100}`;
    const upiLine = (c: { method: string; upiRecipient: 'BALAJI' | 'NITHEESH' | null }) =>
      c.method === 'UPI'
        ? c.upiRecipient
          ? `UPI - ${c.upiRecipient === 'BALAJI' ? 'Balaji' : 'Nitheesh'}`
          : 'UPI'
        : 'Cash';

    const lines: string[] = [
      `*CableNet Manager - Daily Collection Approval*`,
      `Date: ${dateParam}`,
      `Consolidated Total Collected: ${fmt(consolidatedTotal)}`,
      `Total Bill Amount: ${fmt(totalBillAmount)}`,
      `Cash: ${fmt(cashTotal)} | UPI: ${fmt(upiTotal)}` +
        (upiTotal > 0
          ? ` (Balaji: ${fmt(balajiUpiTotal)}, Nitheesh: ${fmt(nitheeshUpiTotal)}${
              unspecifiedUpiTotal > 0 ? `, Other: ${fmt(unspecifiedUpiTotal)}` : ''
            })`
          : ''),
      `Payments: ${payments.length} (Unsubmitted: ${unsubmittedCount}, Awaiting Owner Batch Approval: ${submittedPendingCount})`,
      '',
      `*Cable Customers (${cableCustomers.length}) — ${fmt(cableTotal)}*`,
    ];

    if (cableCustomers.length === 0) {
      lines.push('None');
    } else {
      cableCustomers.forEach((c, i) => {
        lines.push(
          `${i + 1}. ${c.customerName} (${c.customerCode}) | ${c.paymentDate} | Paid: ${fmt(c.amount)} | ${upiLine(c)}`,
        );
      });
    }

    lines.push('');
    lines.push(`*Internet Customers (${internetCustomers.length}) — ${fmt(internetTotal)}*`);
    if (internetCustomers.length === 0) {
      lines.push('None');
    } else {
      internetCustomers.forEach((c, i) => {
        lines.push(
          `${i + 1}. ${c.customerName} (${c.customerCode}) | ${c.paymentDate} | Paid: ${fmt(c.amount)} | ${upiLine(c)}`,
        );
      });
    }

    lines.push('');
    lines.push(`Please verify and approve this consolidated collection of ${fmt(consolidatedTotal)}.`);

    res.json({
      date: dateParam,
      consolidatedTotal,
      totalBillAmount,
      cableTotal,
      internetTotal,
      cableBillTotal,
      internetBillTotal,
      cashTotal,
      upiTotal,
      balajiUpiTotal,
      nitheeshUpiTotal,
      unspecifiedUpiTotal,
      paymentCount: payments.length,
      approvedTotal,
      pendingApprovalTotal,
      pendingCount,
      unsubmittedCount,
      unsubmittedTotal,
      unsubmittedCableTotal,
      unsubmittedInternetTotal,
      unsubmittedCashTotal,
      unsubmittedUpiTotal,
      submittedPendingCount,
      submittedPendingTotal,
      unsubmittedPaymentIds,
      rejectedCount,
      cableCustomers,
      internetCustomers,
      approvalMessage: lines.join('\n'),
      latestHandover: latestHandover
        ? {
            id: latestHandover.id,
            workerName: latestHandover.worker.name,
            status: latestHandover.status as 'DRAFT' | 'PENDING' | 'ACCEPTED' | 'REJECTED',
            totalCollected: roundMoney(
              toNum(latestHandover.cashCollected) + toNum(latestHandover.upiCollected),
            ),
            paymentCount: latestHandover.paymentCount,
            createdAt: latestHandover.createdAt.toISOString(),
          }
        : null,
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// Stored Day-by-Day Collection Summaries (accessible to Owners and Workers, scoped by role)
router.get('/daily-summaries', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await ensureAdditiveSchema(prisma);
    await backfillDailyCollectionSummaries(prisma);

    const monthParam = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
      ? req.query.month
      : null;

    const whereSummary = monthParam
      ? { collectionDate: { startsWith: `${monthParam}-` } }
      : undefined;

    const [summaries, handovers, approvedPayments] = await Promise.all([
      prisma.dailyCollectionSummary.findMany({
        where: whereSummary,
        orderBy: { collectionDate: 'desc' },
      }),
      prisma.dailyHandover.findMany({
        where: {
          ...(monthParam ? { collectionDate: { startsWith: `${monthParam}-` } } : {}),
          ...(req.authUser!.role === UserRole.WORKER ? { workerId: req.authUser!.id } : {}),
        },
        orderBy: [{ collectionDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          worker: { select: { id: true, name: true, username: true } },
          reviewedBy: { select: { name: true } },
        },
      }),
      prisma.payment.findMany({
        where: {
          approvalStatus: ApprovalStatus.APPROVED,
          ...(monthParam
            ? {
                paymentDate: {
                  gte: parseISTDateToUTC(`${monthParam}-01`, false),
                  lte: (() => {
                    const [yr, mo] = monthParam.split('-').map(Number);
                    const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
                    return parseISTDateToUTC(`${monthParam}-${String(lastDay).padStart(2, '0')}`, true);
                  })(),
                },
              }
            : {}),
          ...(req.authUser!.role === UserRole.WORKER
            ? {
                OR: [
                  { enteredById: req.authUser!.id },
                  { customer: { assignedWorkerId: req.authUser!.id } },
                  { customer: { assignedWorkerId: null } },
                ],
              }
            : {}),
        },
        orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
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
          enteredBy: { select: { name: true, role: true } },
        },
      }),
    ]);

    const paymentsByDate = new Map<string, Array<{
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
    }>>();

    for (const p of approvedPayments) {
      const dateStr = formatDateIST(p.paymentDate);
      const list = paymentsByDate.get(dateStr) ?? [];
      list.push({
        id: p.id,
        receiptNumber: p.receiptNumber,
        customerId: p.customerId,
        customerCode: p.customer.customerCode,
        customerName: p.customer.name,
        customerArea: p.customer.area,
        serviceSelection: p.serviceSelection,
        method: p.method,
        cableAmount: toNum(p.cableAmount),
        internetAmount: toNum(p.internetAmount),
        totalAmount: toNum(p.totalAmount),
        enteredByName: p.enteredBy.name,
        enteredByRole: p.enteredBy.role,
      });
      paymentsByDate.set(dateStr, list);
    }

    const handoversByDate = new Map<string, Array<{
      id: string;
      workerName: string;
      cashCollected: number;
      upiCollected: number;
      totalCollected: number;
      paymentCount: number;
      status: string;
      reviewedByName: string | null;
      notes: string | null;
    }>>();

    for (const h of handovers) {
      const list = handoversByDate.get(h.collectionDate) ?? [];
      list.push({
        id: h.id,
        workerName: h.worker.name,
        cashCollected: toNum(h.cashCollected),
        upiCollected: toNum(h.upiCollected),
        totalCollected: roundMoney(toNum(h.cashCollected) + toNum(h.upiCollected)),
        paymentCount: h.paymentCount,
        status: h.status,
        reviewedByName: h.reviewedBy?.name ?? null,
        notes: h.notes,
      });
      handoversByDate.set(h.collectionDate, list);
    }

    res.json({
      summaries: summaries.map((s) => ({
        id: s.id,
        collectionDate: s.collectionDate,
        cableAmount: toNum(s.cableAmount),
        internetAmount: toNum(s.internetAmount),
        cashAmount: toNum(s.cashAmount),
        upiAmount: toNum(s.upiAmount),
        totalAmount: toNum(s.totalAmount),
        paymentCount: s.paymentCount,
        acceptedHandoverCount: s.acceptedHandoverCount,
        pendingHandoverCount: s.pendingHandoverCount,
        lastSyncedAt: s.lastSyncedAt,
        payments: paymentsByDate.get(s.collectionDate) ?? [],
        handovers: handoversByDate.get(s.collectionDate) ?? [],
      })),
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

export default router;
