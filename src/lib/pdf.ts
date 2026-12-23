import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDateDisplay, getTodayISTClient } from './format.ts';
import type {
  CustomerRecord,
  DailyHandoverRecord,
  MonthlyBillRecord,
  PaymentRecord,
} from './types.ts';

function moneyText(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '-';
  return `Rs. ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function modeText(method: string, upiRecipient?: string | null): string {
  if (method !== 'UPI') return method;
  if (upiRecipient === 'BALAJI') return 'UPI (Balaji)';
  if (upiRecipient === 'NITHEESH') return 'UPI (Nitheesh)';
  return 'UPI';
}

export function generateReceiptPdf(payment: PaymentRecord): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });

  doc.setFontSize(18);
  doc.setTextColor(6, 19, 47);
  doc.text('PALACE CABLE', 40, 48);

  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text('Cable TV & Wi-Fi Broadband Payment Receipt', 40, 66);
  doc.text('Support WhatsApp: 8907358175', 40, 80);

  doc.setDrawColor(226, 232, 240);
  doc.line(40, 96, 555, 96);

  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(`Receipt No: ${payment.receiptNumber}`, 40, 118);
  doc.text(`Payment Date: ${formatDateDisplay(payment.paymentDate)}`, 360, 118);
  doc.text(`Status: ${payment.approvalStatus.replace('_', ' ')}`, 40, 136);
  doc.text(`Payment Mode: ${modeText(payment.method, payment.upiRecipient)}`, 360, 136);

  doc.text(`Customer: ${payment.customerName} (${payment.customerCode})`, 40, 162);
  doc.text(`Mobile: ${payment.customerMobile || '-'}   Area: ${payment.customerArea || '-'}`, 40, 180);

  const rows: string[][] = [];
  if (payment.cableAmount > 0) {
    rows.push([
      'Cable TV Service',
      moneyText(payment.cablePrevOutstanding),
      moneyText(payment.cableAmount),
      moneyText(payment.cableRemainingOutstanding),
    ]);
  }
  if (payment.internetAmount > 0) {
    rows.push([
      'Internet Broadband',
      moneyText(payment.internetPrevOutstanding),
      moneyText(payment.internetAmount),
      moneyText(payment.internetRemainingOutstanding),
    ]);
  }
  rows.push(['Total Paid', '-', moneyText(payment.totalAmount), '-']);

  autoTable(doc, {
    startY: 204,
    head: [['Service', 'Previous Due', 'Amount Paid', 'Remaining Due']],
    body: rows,
    theme: 'grid',
    headStyles: { fillColor: [6, 19, 47], textColor: 255 },
    styles: { fontSize: 10, cellPadding: 8 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 320;
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`Collected By: ${payment.enteredByName} | Reviewed By: ${payment.reviewedByName || 'Pending'}`, 40, finalY + 28);
  if (payment.notes) {
    doc.text(`Notes: ${payment.notes}`, 40, finalY + 44);
  }
  doc.text(`Generated on ${formatDateDisplay(getTodayISTClient())} (Asia/Kolkata)`, 40, finalY + 64);

  doc.save(`Receipt-${payment.receiptNumber}.pdf`);
}

export function generateCustomersPdf(customers: CustomerRecord[]): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(15);
  doc.text('Palace Cable - Customer Directory', 40, 40);
  doc.setFontSize(9);
  doc.text(`Generated: ${formatDateDisplay(getTodayISTClient())} | Total Customers: ${customers.length}`, 40, 56);

  autoTable(doc, {
    startY: 70,
    head: [['Code', 'Name', 'Mobile', 'Area', 'Services', 'Cable Fee', 'Internet Fee', 'Pending', 'Service Status']],
    body: customers.map((c) => {
      const statusParts = [
        c.cable ? `Cable: ${c.cable.isActive ? 'Active' : 'Deactive'}` : null,
        c.internet ? `Net: ${c.internet.isActive ? 'Active' : 'Deactive'}` : null,
      ].filter(Boolean);
      return [
        c.customerCode,
        c.name,
        c.mobile || '-',
        c.area || '-',
        c.services.join(' + '),
        c.cable ? moneyText(c.cable.monthlyCharge) : '-',
        c.internet ? moneyText(c.internet.monthlyCharge) : '-',
        moneyText(c.combinedOutstanding),
        statusParts.join(' | ') || (c.isActive ? 'Active' : 'Deactive'),
      ];
    }),
    styles: { fontSize: 8, cellPadding: 5 },
    headStyles: { fillColor: [6, 19, 47] },
  });

  doc.save(`Palace-Cable-Customers-${getTodayISTClient()}.pdf`);
}

export function generateServiceDuesPdf(
  service: 'CABLE' | 'INTERNET',
  customers: CustomerRecord[],
  bills: MonthlyBillRecord[],
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const title = service === 'CABLE' ? 'Cable TV Billing & Pending Dues Report' : 'Internet Broadband Billing & Pending Dues Report';
  doc.setFontSize(15);
  doc.text(`Palace Cable - ${title}`, 40, 40);
  doc.setFontSize(9);
  doc.text(`Generated: ${formatDateDisplay(getTodayISTClient())}`, 40, 56);

  const filtered = customers.filter((c) => (service === 'CABLE' ? c.cable : c.internet));
  autoTable(doc, {
    startY: 70,
    head: [
      service === 'CABLE'
        ? ['Code', 'Customer', 'Mobile', 'Area', 'STB No', 'Monthly', 'Outstanding', 'Last Paid', 'Service Status', 'Payment Status']
        : ['Code', 'Customer', 'Mobile', 'Area', 'Plan / ID', 'Monthly', 'Outstanding', 'Last Paid', 'Service Status', 'Payment Status'],
    ],
    body: filtered.map((c) => {
      const sub = service === 'CABLE' ? c.cable! : c.internet!;
      const identifier =
        service === 'CABLE'
          ? c.cable?.stbNumber || '-'
          : [c.internet?.broadbandUsername, c.internet?.planName].filter(Boolean).join(' / ') || '-';
      return [
        c.customerCode,
        c.name,
        c.mobile || '-',
        c.area || '-',
        identifier,
        moneyText(sub.monthlyCharge),
        moneyText(sub.outstanding),
        sub.lastPaymentDate ? `${formatDateDisplay(sub.lastPaymentDate)} (${moneyText(sub.lastPaymentAmount)})` : '-',
        sub.isActive ? 'Active' : 'Deactive',
        sub.paymentStatus,
      ];
    }),
    styles: { fontSize: 8, cellPadding: 5 },
    headStyles: { fillColor: service === 'CABLE' ? [7, 87, 217] : [22, 163, 74] },
  });

  const serviceBills = bills.filter((b) => b.serviceType === service && b.balanceAmount > 0);
  if (serviceBills.length > 0) {
    const startY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) + 24;
    doc.setFontSize(11);
    doc.text(`Unpaid / Partially Paid Monthly Invoices (${serviceBills.length})`, 40, startY);
    autoTable(doc, {
      startY: startY + 10,
      head: [['Month', 'Code', 'Customer', 'Total Bill', 'Paid', 'Pending', 'Due Date', 'Status']],
      body: serviceBills.map((b) => [
        b.billingMonth,
        b.customerCode,
        b.customerName,
        moneyText(b.totalAmount),
        moneyText(b.paidAmount),
        moneyText(b.balanceAmount),
        formatDateDisplay(b.dueDate),
        b.status,
      ]),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [6, 19, 47] },
    });
  }

  doc.save(`Palace-Cable-${service}-Dues-${getTodayISTClient()}.pdf`);
}

export function generateCollectionsPdf(
  mode: 'DAILY' | 'MONTHLY',
  label: string,
  payments: PaymentRecord[],
  handovers: DailyHandoverRecord[] = [],
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(15);
  doc.text(`Palace Cable - ${mode === 'DAILY' ? 'Daily' : 'Monthly'} Collections Report (${label})`, 40, 40);

  const approved = payments.filter((p) => p.approvalStatus === 'APPROVED');
  const totalCash = approved.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.totalAmount, 0);
  const totalUpi = approved.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.totalAmount, 0);
  const totalCable = approved.reduce((s, p) => s + p.cableAmount, 0);
  const totalInternet = approved.reduce((s, p) => s + p.internetAmount, 0);

  doc.setFontSize(10);
  doc.text(
    `Approved Total: ${moneyText(totalCash + totalUpi)}  |  Payments: ${approved.length}  |  Cash: ${moneyText(totalCash)}  |  UPI: ${moneyText(totalUpi)}  |  Cable: ${moneyText(totalCable)}  |  Internet: ${moneyText(totalInternet)}`,
    40,
    58,
  );

  if (mode === 'MONTHLY') {
    // Group approved payments day by day
    const dateGroups = new Map<string, PaymentRecord[]>();
    for (const p of approved) {
      const arr = dateGroups.get(p.paymentDate) ?? [];
      arr.push(p);
      dateGroups.set(p.paymentDate, arr);
    }
    const sortedDates = Array.from(dateGroups.keys()).sort();

    const daySummaryRows = sortedDates.map((d) => {
      const list = dateGroups.get(d)!;
      const dCable = list.reduce((s, p) => s + p.cableAmount, 0);
      const dInternet = list.reduce((s, p) => s + p.internetAmount, 0);
      const dCash = list.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.totalAmount, 0);
      const dUpi = list.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.totalAmount, 0);
      const dTotal = dCash + dUpi;
      const dayHandovers = handovers.filter((h) => h.collectionDate === d);
      const handoverText =
        dayHandovers.length > 0
          ? dayHandovers.map((h) => `${h.workerName}: ${h.status}`).join(', ')
          : '-';
      return [
        formatDateDisplay(d),
        String(list.length),
        moneyText(dCable),
        moneyText(dInternet),
        moneyText(dCash),
        moneyText(dUpi),
        moneyText(dTotal),
        handoverText,
      ];
    });

    daySummaryRows.push([
      'MONTH TOTAL',
      String(approved.length),
      moneyText(totalCable),
      moneyText(totalInternet),
      moneyText(totalCash),
      moneyText(totalUpi),
      moneyText(totalCash + totalUpi),
      '-',
    ]);

    doc.setFontSize(11);
    doc.text('Day-by-Day Stored Collections Summary', 40, 80);

    autoTable(doc, {
      startY: 90,
      head: [['Date', 'Payments', 'Cable TV', 'Internet', 'Cash', 'UPI', 'Day Total', 'Handovers']],
      body: daySummaryRows,
      styles: { fontSize: 8.5, cellPadding: 5 },
      headStyles: { fillColor: [6, 19, 47] },
    });

    // Date-by-date collections lists below summary
    for (const d of sortedDates) {
      const list = dateGroups.get(d)!;
      const dTotal = list.reduce((s, p) => s + p.totalAmount, 0);
      const dCash = list.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.totalAmount, 0);
      const dUpi = list.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.totalAmount, 0);

      let nextY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) + 22;
      if (nextY > 480) {
        doc.addPage();
        nextY = 44;
      }

      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `${formatDateDisplay(d)} — ${list.length} Collections | Day Total: ${moneyText(dTotal)} (Cash: ${moneyText(dCash)} | UPI: ${moneyText(dUpi)})`,
        40,
        nextY,
      );

      autoTable(doc, {
        startY: nextY + 8,
        head: [['Receipt', 'Code', 'Customer', 'Area', 'Service', 'Cable', 'Internet', 'Total', 'Mode', 'Entered By']],
        body: list.map((p) => [
          p.receiptNumber,
          p.customerCode,
          p.customerName,
          p.customerArea || '-',
          p.serviceSelection,
          moneyText(p.cableAmount),
          moneyText(p.internetAmount),
          moneyText(p.totalAmount),
          modeText(p.method, p.upiRecipient),
          p.enteredByName,
        ]),
        styles: { fontSize: 8, cellPadding: 4 },
        headStyles: { fillColor: [7, 87, 217] },
      });
    }

    doc.save(`Palace-Cable-Monthly-Collections-${label}.pdf`);
    return;
  }

  autoTable(doc, {
    startY: 74,
    head: [['Date', 'Receipt', 'Code', 'Customer', 'Service', 'Cable', 'Internet', 'Total', 'Mode', 'Entered By']],
    body: approved.map((p) => [
      formatDateDisplay(p.paymentDate),
      p.receiptNumber,
      p.customerCode,
      p.customerName,
      p.serviceSelection,
      moneyText(p.cableAmount),
      moneyText(p.internetAmount),
      moneyText(p.totalAmount),
      modeText(p.method, p.upiRecipient),
      p.enteredByName,
    ]),
    styles: { fontSize: 8, cellPadding: 5 },
    headStyles: { fillColor: [6, 19, 47] },
  });

  if (handovers.length > 0) {
    const startY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) + 24;
    doc.setFontSize(11);
    doc.text('Daily Worker Handovers', 40, startY);
    autoTable(doc, {
      startY: startY + 10,
      head: [['Date', 'Worker', 'Cash', 'UPI', 'Total', 'Count', 'Status', 'Notes']],
      body: handovers.map((h) => [
        formatDateDisplay(h.collectionDate),
        h.workerName,
        moneyText(h.cashCollected),
        moneyText(h.upiCollected),
        moneyText(h.totalCollected),
        String(h.paymentCount),
        h.status,
        h.notes || '-',
      ]),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [7, 87, 217] },
    });
  }

  doc.save(`Palace-Cable-${mode}-Collections-${label}.pdf`);
}

export function generatePaymentHistoryPdf(payments: PaymentRecord[]): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(15);
  doc.text('Palace Cable - Payment History Report', 40, 40);
  doc.setFontSize(9);
  doc.text(`Generated: ${formatDateDisplay(getTodayISTClient())} | Records: ${payments.length}`, 40, 56);

  autoTable(doc, {
    startY: 70,
    head: [['Date', 'Receipt', 'Code', 'Customer', 'Service', 'Method', 'Cable', 'Internet', 'Total', 'Status']],
    body: payments.map((p) => [
      formatDateDisplay(p.paymentDate),
      p.receiptNumber,
      p.customerCode,
      p.customerName,
      p.serviceSelection,
      modeText(p.method, p.upiRecipient),
      moneyText(p.cableAmount),
      moneyText(p.internetAmount),
      moneyText(p.totalAmount),
      p.approvalStatus,
    ]),
    styles: { fontSize: 8, cellPadding: 5 },
    headStyles: { fillColor: [6, 19, 47] },
  });

  doc.save(`Palace-Cable-Payment-History-${getTodayISTClient()}.pdf`);
}

export function generateCustomerStatementPdf(detail: {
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
}): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  doc.setFontSize(16);
  doc.setTextColor(6, 19, 47);
  doc.text('PALACE CABLE - ACCOUNT STATEMENT', 40, 44);
  doc.setFontSize(10);
  doc.text(`Customer: ${detail.name} (${detail.customerCode})`, 40, 66);
  doc.text(`Mobile: ${detail.mobile || '-'}   Area: ${detail.area || '-'}`, 40, 82);

  let y = 104;
  if (detail.cableSubscription) {
    doc.text(
      `Cable TV (STB: ${detail.cableSubscription.stbNumber || '-'}) | Monthly: ${moneyText(detail.cableSubscription.monthlyCharge)} | Pending: ${moneyText(detail.cableSubscription.outstanding)}`,
      40,
      y,
    );
    y += 16;
  }
  if (detail.internetSubscription) {
    doc.text(
      `Internet (${detail.internetSubscription.planName || detail.internetSubscription.broadbandUsername || 'Broadband'}) | Monthly: ${moneyText(detail.internetSubscription.monthlyCharge)} | Pending: ${moneyText(detail.internetSubscription.outstanding)}`,
      40,
      y,
    );
    y += 16;
  }

  autoTable(doc, {
    startY: y + 10,
    head: [['Month', 'Service', 'Billed', 'Paid', 'Pending', 'Status']],
    body: detail.monthlyBills.map((b) => [
      b.billingMonth,
      b.serviceType,
      moneyText(b.totalAmount),
      moneyText(b.paidAmount),
      moneyText(Math.max(0, b.totalAmount - b.paidAmount)),
      b.status,
    ]),
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [6, 19, 47] },
  });

  const nextY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 60) + 24;
  doc.setFontSize(11);
  doc.text('Payment History', 40, nextY);

  autoTable(doc, {
    startY: nextY + 10,
    head: [['Date', 'Receipt', 'Service', 'Method', 'Amount', 'Status']],
    body: detail.payments.map((p) => [
      formatDateDisplay(p.paymentDate),
      p.receiptNumber,
      p.serviceSelection,
      p.method,
      moneyText(p.totalAmount),
      p.approvalStatus,
    ]),
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [7, 87, 217] },
  });

  doc.save(`Statement-${detail.customerCode}-${getTodayISTClient()}.pdf`);
}
