/** Shared status → badge tone mappings so every page labels state identically. */
export type Tone = 'neutral' | 'brand' | 'ok' | 'warn' | 'danger' | 'info';

export const ORDER_TONE: Record<string, Tone> = {
  pending: 'warn', confirmed: 'info', shipped: 'brand', delivered: 'ok',
  cancelled: 'neutral', refunded: 'danger', partially_refunded: 'warn',
};

export const PAYMENT_TONE: Record<string, Tone> = {
  initiated: 'neutral', authorized: 'info', captured: 'ok', failed: 'danger',
  refunded: 'danger', partially_refunded: 'warn',
};

export const WORKFLOW_TONE: Record<string, Tone> = {
  CREATED: 'neutral', DRAFT: 'neutral', AWAITING_CONFIRMATION: 'warn',
  VALIDATING: 'info', RUNNING: 'info', WAITING_FOR_APPROVAL: 'warn',
  APPROVED: 'brand', COMPENSATING: 'warn', COMPENSATED: 'warn',
  COMPLETED: 'ok', SUCCEEDED: 'ok', FAILED: 'danger', CANCELLED: 'neutral',
  REJECTED: 'danger',
};

export const SIDE_EFFECT_TONE: Record<string, Tone> = {
  read: 'info', write: 'warn', destructive: 'danger',
};

export function stockTone(stock: number, reorderLevel: number): Tone {
  if (stock === 0) return 'danger';
  if (stock < reorderLevel) return 'warn';
  return 'ok';
}
