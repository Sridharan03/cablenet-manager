import { ApiError, apiRequest } from './api.ts';
import type { OfflineQueuedPayment } from './types.ts';

function storageKey(userId: string): string {
  return `cablenet_worker_offline_queue_${userId}`;
}

export function generateIdempotencyKey(prefix = 'pay'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

export function loadOfflineQueue(userId: string): OfflineQueuedPayment[] {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueuedPayment[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(userId: string, queue: OfflineQueuedPayment[]): void {
  try {
    if (queue.length === 0) {
      window.localStorage.removeItem(storageKey(userId));
    } else {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(queue));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function enqueueOfflinePayment(
  userId: string,
  item: OfflineQueuedPayment,
): OfflineQueuedPayment[] {
  const existing = loadOfflineQueue(userId);
  const deduped = existing.some((q) => q.idempotencyKey === item.idempotencyKey)
    ? existing
    : [item, ...existing];
  saveOfflineQueue(userId, deduped);
  return deduped;
}

export function removeOfflinePayment(
  userId: string,
  idempotencyKey: string,
): OfflineQueuedPayment[] {
  const next = loadOfflineQueue(userId).filter((q) => q.idempotencyKey !== idempotencyKey);
  saveOfflineQueue(userId, next);
  return next;
}

export async function syncOfflineQueue(userId: string): Promise<{
  syncedCount: number;
  remaining: OfflineQueuedPayment[];
  lastError: string | null;
}> {
  const queue = loadOfflineQueue(userId);
  if (queue.length === 0) {
    return { syncedCount: 0, remaining: [], lastError: null };
  }

  let syncedCount = 0;
  let lastError: string | null = null;
  const remaining: OfflineQueuedPayment[] = [];

  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i];
    try {
      await apiRequest('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: item.customerId,
          method: item.method,
          serviceSelection: item.serviceSelection,
          cableAmount: item.cableAmount,
          internetAmount: item.internetAmount,
          totalAmount: item.totalAmount,
          paymentDate: item.paymentDate,
          upiReference: item.upiReference || undefined,
          upiRecipient: item.upiRecipient || undefined,
          idempotencyKey: item.idempotencyKey,
          notes: item.notes || undefined,
        }),
      });
      syncedCount += 1;
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408) {
        const msg = err.message || 'Validation failed while syncing.';
        lastError = msg;
        remaining.push({ ...item, lastError: msg });
      } else {
        const msg = err instanceof Error ? err.message : 'Network unavailable.';
        lastError = msg;
        remaining.push({ ...item, lastError: msg }, ...queue.slice(i + 1));
        break;
      }
    }
  }

  saveOfflineQueue(userId, remaining);
  return { syncedCount, remaining, lastError };
}
