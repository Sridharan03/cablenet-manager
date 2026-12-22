import React from 'react';
import { AlertCircle, CheckCircle2, Clock, MinusCircle, UserCheck, XCircle } from 'lucide-react';
import type { PaymentStatusLabel, ReminderTag } from '../lib/types.ts';

export function ServiceStatusLabelView({ isActive }: { isActive: boolean }) {
  if (isActive) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Active
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 whitespace-nowrap">
      <MinusCircle className="w-3.5 h-3.5 shrink-0" />
      Deactive
    </span>
  );
}

export function PaymentStatusLabelView({ status }: { status: PaymentStatusLabel }) {
  switch (status) {
    case 'PAID':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Paid
        </span>
      );
    case 'PARTIALLY_PAID':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Partially Paid
        </span>
      );
    case 'OVERDUE':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          Overdue
        </span>
      );
    case 'OWNER_COVERED':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 whitespace-nowrap">
          <UserCheck className="w-3.5 h-3.5 shrink-0" />
          Owner Covered
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Pending
        </span>
      );
  }
}

export function ReminderLabelView({ tag }: { tag: ReminderTag }) {
  if (tag === 'OVERDUE') {
    return <span className="text-xs font-semibold text-rose-700 whitespace-nowrap">Overdue</span>;
  }
  if (tag === 'DUE_TODAY') {
    return <span className="text-xs font-semibold text-amber-700 whitespace-nowrap">Due Today</span>;
  }
  if (tag === 'DUE_TOMORROW') {
    return <span className="text-xs font-semibold text-blue-700 whitespace-nowrap">Due Tomorrow</span>;
  }
  if (tag === 'DUE_WITHIN_3_DAYS') {
    return <span className="text-xs font-semibold text-amber-600 whitespace-nowrap">Due in 3 Days</span>;
  }
  if (tag === 'INACTIVE') {
    return <span className="text-xs text-slate-400 whitespace-nowrap">Deactive</span>;
  }
  if (tag === 'UP_TO_DATE') {
    return <span className="text-xs text-emerald-700 whitespace-nowrap">On Schedule</span>;
  }
  return <span className="text-xs text-slate-400 whitespace-nowrap">Not Set</span>;
}

export function ApprovalStatusLabelView({
  status,
  context = 'PAYMENT',
  notSubmitted = false,
}: {
  status:
    | 'PENDING_APPROVAL'
    | 'APPROVED'
    | 'REJECTED'
    | 'REVERSED'
    | 'CORRECTION_REQUESTED'
    | 'DRAFT'
    | 'PENDING'
    | 'ACCEPTED';
  context?: 'PAYMENT' | 'HANDOVER';
  notSubmitted?: boolean;
}) {
  if (status === 'APPROVED' || status === 'ACCEPTED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        {status === 'ACCEPTED' ? 'Accepted' : 'Approved'}
      </span>
    );
  }
  if (status === 'DRAFT') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        Draft
      </span>
    );
  }
  if (status === 'CORRECTION_REQUESTED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        Correction Requested
      </span>
    );
  }
  if (status === 'PENDING_APPROVAL' || status === 'PENDING') {
    if (status === 'PENDING_APPROVAL' && notSubmitted) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Not Sent Yet
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        {context === 'HANDOVER' ? 'Submitted' : 'Pending Approval'}
      </span>
    );
  }
  if (status === 'REVERSED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 whitespace-nowrap">
        <MinusCircle className="w-3.5 h-3.5 shrink-0" />
        Reversed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 whitespace-nowrap">
      <XCircle className="w-3.5 h-3.5 shrink-0" />
      Rejected
    </span>
  );
}
