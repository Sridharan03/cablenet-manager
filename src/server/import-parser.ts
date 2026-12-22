import * as XLSX from 'xlsx';
import Papa from 'papaparse';

export interface ParsedCableRow {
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
}

export interface ParsedInternetRow {
  rowIndex: number;
  rawName: string;
  cleanName: string;
  monthlyCharge: number | null;
  isActive: boolean;
  initialPaidNote: boolean;
  warnings: string[];
  errors: string[];
}

export interface ImportCustomerPreview {
  tempId: string;
  proposedCode: string;
  name: string;
  mobile: string | null;
  area: string | null;
  cable: ParsedCableRow | null;
  internet: ParsedInternetRow | null;
  matchType: 'MERGED_CABLE_INTERNET' | 'CABLE_ONLY' | 'INTERNET_ONLY';
  matchReason: string | null;
  duplicateWarning: string | null;
  existingCustomerCode: string | null;
  warnings: string[];
  errors: string[];
  include: boolean;
}

function normalizeNameForMatch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\([^)]*$/g, ' ')
    .replace(/\b(1|2|upstair|am|akka|sir|madam|mech|eb|lic|adv|pc|operator)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function strictNameForMatch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\([^)]*$/g, ' ')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function parseSheetToRows(buffer: Buffer, filename: string): string[][] {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) return [];
    const sheet = wb.Sheets[firstSheetName];
    return XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '' }) as string[][];
  }

  const text = buffer.toString('utf8');
  const parsed = Papa.parse<string[]>(text, {
    skipEmptyLines: false,
  });
  return parsed.data || [];
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const normalized = headers.map((h) => String(h || '').trim().toLowerCase());
  for (const cand of candidates) {
    const idx = normalized.findIndex((h) => h === cand || h.includes(cand));
    if (idx !== -1) return idx;
  }
  return -1;
}

function cleanPhone(raw: string | undefined): { phone: string | null; warning: string | null } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { phone: null, warning: null };
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) {
    return { phone: digits, warning: null };
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return { phone: digits.slice(2), warning: null };
  }
  return {
    phone: digits || trimmed,
    warning: `Phone number "${trimmed}" has ${digits.length} digits (expected 10 digits).`,
  };
}

function parseAmountField(raw: string | undefined): {
  amount: number | null;
  isActive: boolean;
  initialPaidNote: boolean;
  warning: string | null;
} {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return {
      amount: null,
      isActive: true,
      initialPaidNote: false,
      warning: 'Monthly amount is blank (kept as blank, not treated as ₹0).',
    };
  }
  const lower = trimmed.toLowerCase();
  if (lower === 'da' || lower === 'deactive' || lower === 'inactive' || lower === 'deactivated') {
    return {
      amount: null,
      isActive: false,
      initialPaidNote: false,
      warning: null,
    };
  }
  if (lower === 'paid') {
    return {
      amount: null,
      isActive: true,
      initialPaidNote: true,
      warning: 'Sheet says "Paid" (owner-covered); not marked as paid in monthly billing until a payment entry is recorded.',
    };
  }
  const numeric = Number(trimmed.replace(/[₹,\s]/g, ''));
  if (!Number.isFinite(numeric) || numeric < 0) {
    return {
      amount: null,
      isActive: true,
      initialPaidNote: false,
      warning: `Unrecognized amount value "${trimmed}".`,
    };
  }
  return {
    amount: numeric,
    isActive: true,
    initialPaidNote: false,
    warning: null,
  };
}

export function parseCableSheet(buffer: Buffer, filename: string): ParsedCableRow[] {
  const rows = parseSheetToRows(buffer, filename);
  if (rows.length === 0) return [];

  const headerRow = rows[0] || [];
  let nameIdx = findColumnIndex(headerRow, ['customer', 'name']);
  let boxIdx = findColumnIndex(headerRow, ['box no', 'box', 'stb', 'set top box']);
  let phoneIdx = findColumnIndex(headerRow, ['phone', 'mobile', 'contact']);
  let amountIdx = findColumnIndex(headerRow, ['monthly amount', 'amount', 'monthly', 'bill', 'charge']);
  let areaIdx = findColumnIndex(headerRow, ['area', 'address']);

  // Fallback positional mapping if headers are non-standard
  const hasHeader = nameIdx !== -1;
  if (!hasHeader) {
    nameIdx = 0;
    boxIdx = 1;
    phoneIdx = 2;
    amountIdx = 3;
  }

  const startIndex = hasHeader ? 1 : 0;
  let currentArea: string | null = null;
  const results: ParsedCableRow[] = [];

  for (let i = startIndex; i < rows.length; i++) {
    const row = rows[i] || [];
    const rawCustomer = String(row[nameIdx] ?? '').trim();
    const rawBox = boxIdx >= 0 ? String(row[boxIdx] ?? '').trim() : '';
    const rawPhone = phoneIdx >= 0 ? String(row[phoneIdx] ?? '').trim() : '';
    const rawAmount = amountIdx >= 0 ? String(row[amountIdx] ?? '').trim() : '';
    const rawArea = areaIdx >= 0 ? String(row[areaIdx] ?? '').trim() : '';

    if (!rawCustomer && !rawBox && !rawPhone && !rawAmount) {
      continue;
    }

    // Area section divider detection (e.g. "SPN,,,", "AKS,,,", "NN,,,")
    if (rawCustomer && !rawBox && !rawPhone && !rawAmount && /^[A-Z0-9]{2,6}$/.test(rawCustomer)) {
      currentArea = rawCustomer;
      continue;
    }

    const warnings: string[] = [];
    const errors: string[] = [];

    if (!rawCustomer) {
      errors.push('Missing customer name.');
    }

    let stbNumber: string | null = rawBox || null;
    if (stbNumber) {
      if (stbNumber.startsWith('/')) {
        warnings.push(`Box No "${stbNumber}" starts with "/" — verify STB number.`);
      }
      if (/e\+\d+/i.test(stbNumber)) {
        warnings.push(`Box No "${stbNumber}" was formatted in Excel scientific notation — verify full STB number.`);
      }
    } else {
      warnings.push('Missing Box / STB Number.');
    }

    const phoneRes = cleanPhone(rawPhone);
    if (phoneRes.warning) warnings.push(phoneRes.warning);

    const amtRes = parseAmountField(rawAmount);
    if (amtRes.warning) warnings.push(amtRes.warning);

    results.push({
      rowIndex: i + 1,
      rawName: rawCustomer,
      cleanName: rawCustomer,
      area: rawArea || currentArea,
      stbNumber,
      phone: phoneRes.phone,
      monthlyCharge: amtRes.amount,
      isActive: amtRes.isActive,
      initialPaidNote: amtRes.initialPaidNote,
      warnings,
      errors,
    });
  }

  return results;
}

export function parseInternetSheet(buffer: Buffer, filename: string): ParsedInternetRow[] {
  const rows = parseSheetToRows(buffer, filename);
  if (rows.length === 0) return [];

  const headerRow = rows[0] || [];
  let nameIdx = findColumnIndex(headerRow, ['customer', 'name']);
  let amountIdx = findColumnIndex(headerRow, ['amount', 'monthly amount', 'monthly', 'bill', 'charge']);

  const hasHeader = nameIdx !== -1;
  if (!hasHeader) {
    nameIdx = 0;
    amountIdx = 1;
  }

  const startIndex = hasHeader ? 1 : 0;
  const results: ParsedInternetRow[] = [];

  for (let i = startIndex; i < rows.length; i++) {
    const row = rows[i] || [];
    const rawCustomer = String(row[nameIdx] ?? '').trim();
    const rawAmount = amountIdx >= 0 ? String(row[amountIdx] ?? '').trim() : '';

    if (!rawCustomer && !rawAmount) {
      continue;
    }

    const warnings: string[] = [];
    const errors: string[] = [];

    if (!rawCustomer) {
      errors.push('Missing customer name.');
    }

    const amtRes = parseAmountField(rawAmount);
    if (amtRes.warning) warnings.push(amtRes.warning);

    results.push({
      rowIndex: i + 1,
      rawName: rawCustomer,
      cleanName: rawCustomer,
      monthlyCharge: amtRes.amount,
      isActive: amtRes.isActive,
      initialPaidNote: amtRes.initialPaidNote,
      warnings,
      errors,
    });
  }

  return results;
}

export function buildImportPreview(
  cableRows: ParsedCableRow[],
  internetRows: ParsedInternetRow[],
  existingCustomers: Array<{
    customerCode: string;
    name: string;
    mobile: string | null;
    cableStbNumber: string | null;
  }>,
  startingCodeNumber: number,
): ImportCustomerPreview[] {
  const previews: ImportCustomerPreview[] = [];
  const usedInternetIndices = new Set<number>();
  const cableToInternetMatch = new Map<number, { internetIdx: number; reason: string }>();

  // Pass 1: Exact case-insensitive match across ALL rows first
  cableRows.forEach((cRow, cIdx) => {
    const matchedIdx = internetRows.findIndex(
      (iRow, iIdx) =>
        !usedInternetIndices.has(iIdx) &&
        iRow.cleanName.toLowerCase() === cRow.cleanName.toLowerCase(),
    );
    if (matchedIdx !== -1) {
      usedInternetIndices.add(matchedIdx);
      cableToInternetMatch.set(cIdx, {
        internetIdx: matchedIdx,
        reason: `Exact name match with Internet row #${internetRows[matchedIdx].rowIndex}`,
      });
    }
  });

  // Pass 2: Match ignoring parenthetical remarks (e.g. "Pal simon(Muthuirulan)" <-> "Pal simon")
  cableRows.forEach((cRow, cIdx) => {
    if (cableToInternetMatch.has(cIdx)) return;
    const strictCable = strictNameForMatch(cRow.cleanName);
    if (!strictCable) return;
    const matchedIdx = internetRows.findIndex(
      (iRow, iIdx) =>
        !usedInternetIndices.has(iIdx) &&
        strictNameForMatch(iRow.cleanName) === strictCable,
    );
    if (matchedIdx !== -1) {
      usedInternetIndices.add(matchedIdx);
      cableToInternetMatch.set(cIdx, {
        internetIdx: matchedIdx,
        reason: `Matched "${cRow.cleanName}" with Internet "${internetRows[matchedIdx].cleanName}"`,
      });
    }
  });

  // Pass 3: Normalized & minor spelling match (e.g. "Sam France" <-> "Samu France")
  cableRows.forEach((cRow, cIdx) => {
    if (cableToInternetMatch.has(cIdx)) return;
    const normCable = normalizeNameForMatch(cRow.cleanName);
    if (normCable.length < 4) return;
    const matchedIdx = internetRows.findIndex((iRow, iIdx) => {
      if (usedInternetIndices.has(iIdx)) return false;
      const normInt = normalizeNameForMatch(iRow.cleanName);
      if (normInt === normCable) return true;
      // Single-character difference for >= 8 char names (e.g. samfrance vs samufrance)
      if (Math.abs(normInt.length - normCable.length) === 1 && Math.min(normInt.length, normCable.length) >= 8) {
        const longer = normInt.length > normCable.length ? normInt : normCable;
        const shorter = normInt.length > normCable.length ? normCable : normInt;
        for (let k = 0; k < longer.length; k++) {
          if (longer.slice(0, k) + longer.slice(k + 1) === shorter) return true;
        }
      }
      return false;
    });
    if (matchedIdx !== -1) {
      usedInternetIndices.add(matchedIdx);
      cableToInternetMatch.set(cIdx, {
        internetIdx: matchedIdx,
        reason: `Similar name match "${cRow.cleanName}" ↔ "${internetRows[matchedIdx].cleanName}"`,
      });
    }
  });

  // Track duplicates inside cableRows
  const seenStb = new Map<string, number>();
  const seenCableName = new Map<string, number>();

  for (const cRow of cableRows) {
    if (cRow.stbNumber) {
      const key = cRow.stbNumber.toLowerCase();
      seenStb.set(key, (seenStb.get(key) ?? 0) + 1);
    }
    const nameKey = cRow.cleanName.toLowerCase();
    seenCableName.set(nameKey, (seenCableName.get(nameKey) ?? 0) + 1);
  }

  let codeCounter = startingCodeNumber;

  cableRows.forEach((cRow, cIdx) => {
    const matchInfo = cableToInternetMatch.get(cIdx);
    const matchedInternet = matchInfo ? internetRows[matchInfo.internetIdx] : null;
    const matchReason = matchInfo ? matchInfo.reason : null;

    let duplicateWarning: string | null = null;
    if (cRow.stbNumber && (seenStb.get(cRow.stbNumber.toLowerCase()) ?? 0) > 1) {
      duplicateWarning = `Box No "${cRow.stbNumber}" appears multiple times in Cable sheet.`;
    } else if ((seenCableName.get(cRow.cleanName.toLowerCase()) ?? 0) > 1) {
      duplicateWarning = `Name "${cRow.cleanName}" appears multiple times in Cable sheet (distinct Box No).`;
    }

    const existingMatch = existingCustomers.find(
      (ex) =>
        (cRow.stbNumber &&
          ex.cableStbNumber &&
          ex.cableStbNumber.toLowerCase() === cRow.stbNumber.toLowerCase() &&
          ex.name.toLowerCase() === cRow.cleanName.toLowerCase()) ||
        (!cRow.stbNumber &&
          ex.name.toLowerCase() === cRow.cleanName.toLowerCase() &&
          (ex.mobile ?? '') === (cRow.phone ?? '')),
    );

    const warnings = [...cRow.warnings, ...(matchedInternet?.warnings ?? [])];
    if (duplicateWarning) warnings.push(duplicateWarning);
    if (existingMatch) {
      warnings.push(`Matches existing customer ${existingMatch.customerCode} (${existingMatch.name}).`);
    }

    const errors = [...cRow.errors, ...(matchedInternet?.errors ?? [])];

    const proposedCode = existingMatch
      ? existingMatch.customerCode
      : `CN-${String(codeCounter++).padStart(4, '0')}`;

    previews.push({
      tempId: `cable-${cRow.rowIndex}`,
      proposedCode,
      name: cRow.cleanName,
      mobile: cRow.phone,
      area: cRow.area,
      cable: cRow,
      internet: matchedInternet,
      matchType: matchedInternet ? 'MERGED_CABLE_INTERNET' : 'CABLE_ONLY',
      matchReason,
      duplicateWarning,
      existingCustomerCode: existingMatch?.customerCode ?? null,
      warnings,
      errors,
      include: errors.length === 0 && !existingMatch,
    });
  });

  // Remaining Internet-only customers
  internetRows.forEach((iRow, idx) => {
    if (usedInternetIndices.has(idx)) return;

    const existingMatch = existingCustomers.find(
      (ex) => ex.name.toLowerCase() === iRow.cleanName.toLowerCase(),
    );

    const warnings = [...iRow.warnings];
    if (existingMatch) {
      warnings.push(`Matches existing customer ${existingMatch.customerCode} (${existingMatch.name}).`);
    }

    const proposedCode = existingMatch
      ? existingMatch.customerCode
      : `CN-${String(codeCounter++).padStart(4, '0')}`;

    previews.push({
      tempId: `internet-${iRow.rowIndex}`,
      proposedCode,
      name: iRow.cleanName,
      mobile: null,
      area: null,
      cable: null,
      internet: iRow,
      matchType: 'INTERNET_ONLY',
      matchReason: null,
      duplicateWarning: null,
      existingCustomerCode: existingMatch?.customerCode ?? null,
      warnings,
      errors: [...iRow.errors],
      include: iRow.errors.length === 0 && !existingMatch,
    });
  });

  return previews;
}

export async function fetchGoogleSheetCsv(sheetUrl: string): Promise<{ buffer: Buffer; filename: string }> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(sheetUrl.trim());
  } catch {
    throw new Error('Invalid URL provided.');
  }

  if (parsedUrl.protocol !== 'https:') {
    throw new Error('Only HTTPS Google Sheets URLs are allowed.');
  }

  if (parsedUrl.hostname !== 'docs.google.com') {
    throw new Error('Only docs.google.com spreadsheet links are supported.');
  }

  const sheetIdMatch = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(parsedUrl.pathname);
  if (!sheetIdMatch) {
    throw new Error('Could not find a valid Google Sheets ID in that URL.');
  }

  const gidMatch = /[?&#]gid=(\d+)/.exec(sheetUrl);
  const gid = gidMatch ? gidMatch[1] : '0';
  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetIdMatch[1]}/export?format=csv&gid=${gid}`;

  const resp = await fetch(exportUrl, {
    headers: { 'User-Agent': 'CablenetManager/1.0' },
  });

  if (!resp.ok) {
    throw new Error(
      `Failed to download Google Sheet (HTTP ${resp.status}). Ensure the sheet sharing setting is "Anyone with the link can view".`,
    );
  }

  const arrayBuf = await resp.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    filename: `google_sheet_${sheetIdMatch[1]}.csv`,
  };
}
