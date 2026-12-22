const IST_TIMEZONE = 'Asia/Kolkata';

export function getISTParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');

  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') === 24 ? 0 : get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

export function getTodayIST(date: Date = new Date()): string {
  const { year, month, day } = getISTParts(date);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getCurrentMonthIST(date: Date = new Date()): string {
  const { year, month } = getISTParts(date);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

export function parseISTDateToUTC(yyyyMmDd: string, endOfDay = false): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyyMmDd.trim());
  if (!match) {
    throw new Error(`Invalid date format: ${yyyyMmDd}`);
  }
  const suffix = endOfDay ? 'T23:59:59.999+05:30' : 'T00:00:00.000+05:30';
  return new Date(`${match[1]}-${match[2]}-${match[3]}${suffix}`);
}

export function getMonthDueDateIST(yyyyMm: string, dueDay = 10): Date {
  const match = /^(\d{4})-(\d{2})$/.exec(yyyyMm.trim());
  if (!match) {
    throw new Error(`Invalid billing month format: ${yyyyMm}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const clampedDay = Math.min(Math.max(dueDay, 1), lastDay);
  return new Date(
    `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}T23:59:59.999+05:30`,
  );
}

export function addDaysToDate(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function formatDateIST(date: Date | string | null | undefined): string {
  if (!date) return '';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '';
  return getTodayIST(d);
}

export function diffDaysIST(targetDate: Date, baseDate: Date = new Date()): number {
  const targetStr = getTodayIST(targetDate);
  const baseStr = getTodayIST(baseDate);
  const t = new Date(`${targetStr}T00:00:00Z`).getTime();
  const b = new Date(`${baseStr}T00:00:00Z`).getTime();
  return Math.round((t - b) / (1000 * 60 * 60 * 24));
}
