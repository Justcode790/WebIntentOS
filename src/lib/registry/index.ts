import { registerAll } from './registry';
import type { AnyActionDef } from '@/types/registry';
import { productSearch, productCompare } from './actions/product';
import { orderGetDetails, orderList } from './actions/order';
import { paymentListFailed, paymentDiagnoseFailure } from './actions/payment';
import { paymentRefund } from './actions/refund';
import { inventoryCheckStock, inventoryUpdateStock } from './actions/inventory';
import { analyticsGetRevenue, reportGenerate, reportExport } from './actions/analytics';

/**
 * The complete action catalogue. Adding a capability to IntentOS means adding
 * an entry here - no other part of the system needs to change: the planner
 * sees it automatically, the compiler validates it automatically, the
 * permission engine enforces it automatically, and the audit trail records it
 * automatically.
 */
export const ALL_ACTIONS: AnyActionDef[] = [
  productSearch,
  productCompare,
  orderGetDetails,
  orderList,
  paymentListFailed,
  paymentDiagnoseFailure,
  paymentRefund,
  inventoryCheckStock,
  inventoryUpdateStock,
  analyticsGetRevenue,
  reportGenerate,
  reportExport,
] as unknown as AnyActionDef[];

let bootstrapped = false;

/** Idempotent: safe to call from every route handler and from tests. */
export function bootstrapRegistry(): void {
  if (bootstrapped) return;
  registerAll(ALL_ACTIONS);
  bootstrapped = true;
}

// Register on import so anything that touches the registry gets a populated one.
bootstrapRegistry();

export * from './registry';
export { defineAction } from './define';
