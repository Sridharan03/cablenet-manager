export const BUSINESS_WHATSAPP_NUMBER = '8907358175';

let activeBusinessWhatsappNumber = BUSINESS_WHATSAPP_NUMBER;

export function getBusinessWhatsappNumber(): string {
  return activeBusinessWhatsappNumber || BUSINESS_WHATSAPP_NUMBER;
}

export function setActiveBusinessWhatsappNumber(value: string | null | undefined): void {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10) {
    activeBusinessWhatsappNumber = digits;
  } else if (digits.length === 12 && digits.startsWith('91')) {
    activeBusinessWhatsappNumber = digits.slice(2);
  }
}

export function formatINR(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function formatDateDisplay(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (match) {
    const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateLong(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (match) {
    const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatDateShort(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (match) {
    const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
    });
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
  });
}

export function formatDateTimeIST(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTimeIST(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Deterministic idempotency key for a specific batch of unsubmitted payment IDs.
 * Double-clicks on the same batch return the same key (preventing duplicates),
 * while a fresh corrected batch after a rejection gets a new key automatically.
 */
export function buildBatchIdempotencyKey(
  prefix: string,
  userId: string,
  collectionDate: string,
  paymentIds: string[],
  actualCashHanded: number,
): string {
  const sorted = [...paymentIds].sort().join(',');
  let hash = 2166136261;
  const raw = `${sorted}|${actualCashHanded}`;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `${prefix}-${userId.slice(-8)}-${collectionDate}-${paymentIds.length}-${hex}`;
}

export function getTodayISTClient(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getCurrentMonthISTClient(): string {
  return getTodayISTClient().slice(0, 7);
}

export function normalizeIndianWhatsappDigits(mobile: string | null | undefined): string | null {
  if (!mobile) return null;
  const digits = mobile.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return null;
}

export function buildWhatsappClickToChatUrl(mobile: string | null | undefined, message: string): {
  url: string;
  targetPhoneLabel: string;
} {
  const customerWa = normalizeIndianWhatsappDigits(mobile);
  const businessWa = getBusinessWhatsappNumber();
  const target = customerWa || `91${businessWa}`;
  const label = customerWa ? mobile! : `${businessWa} (Business)`;
  return {
    url: `https://wa.me/${target}?text=${encodeURIComponent(message)}`,
    targetPhoneLabel: label,
  };
}

export function fillWhatsappTemplate(
  templateBody: string,
  vars: Record<string, string | number | null | undefined>,
): string {
  let output = templateBody;
  for (const [k, v] of Object.entries(vars)) {
    output = output.replaceAll(`{${k}}`, String(v ?? '—'));
  }
  return output;
}
