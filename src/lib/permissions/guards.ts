import type { Guard } from '@/types/registry';
import { REFUND_APPROVER_ROLES } from './matrix';
import { formatINR } from '@/lib/utils';

interface RefundArgs {
  orderNumber?: string;
  amount?: number;
  reason?: string;
}

/**
 * ABAC: a refund may not exceed the principal's personal ceiling.
 * Over the ceiling this does NOT simply deny - it escalates, and offers the
 * largest permitted partial refund as an alternative the user can take now.
 */
export const refundWithinLimitGuard: Guard<RefundArgs> = {
  name: 'refund_within_personal_limit',
  describe: (input, principal) =>
    `Refund of ${formatINR(Number(input.amount ?? 0))} must not exceed your limit of ${formatINR(
      principal.attributes.refundLimit,
    )}.`,
  evaluate: (input, principal) => {
    const amount = Number(input.amount ?? 0);
    const limit = principal.attributes.refundLimit;

    if (!Number.isFinite(amount) || amount <= 0) {
      return { allowed: false, reason: 'Refund amount must be a positive number.' };
    }
    if (amount <= limit) return { allowed: true };

    const alternative =
      limit > 0
        ? {
            description: `Issue a partial refund of ${formatINR(limit)} now, which is within your limit.`,
            actionId: 'payment.refund',
            args: { ...input, amount: limit },
          }
        : undefined;

    return {
      allowed: false,
      reason:
        `${formatINR(amount)} exceeds your refund limit of ${formatINR(limit)} as a ${principal.role}. ` +
        `This needs approval from a ${REFUND_APPROVER_ROLES.join(' or ')}.`,
      escalation: {
        permission: 'payment:refund:elevated',
        approverRoles: [...REFUND_APPROVER_ROLES],
        summary: `${principal.name} (${principal.role}) requests a refund of ${formatINR(
          amount,
        )} on order #${input.orderNumber ?? 'unknown'}.`,
      },
      alternative,
    };
  },
};

interface StockArgs {
  sku?: string;
  delta?: number;
}

/** Large stock swings need a manager; a typo should not wipe a warehouse. */
export const stockAdjustmentMagnitudeGuard: Guard<StockArgs> = {
  name: 'stock_adjustment_magnitude',
  describe: (input) =>
    `Stock adjustments larger than 500 units (requested ${Math.abs(
      Number(input.delta ?? 0),
    )}) require elevated rights.`,
  evaluate: (input, principal) => {
    const delta = Math.abs(Number(input.delta ?? 0));
    if (delta <= 500) return { allowed: true };
    if (principal.role === 'Admin' || principal.role === 'Manager') return { allowed: true };
    return {
      allowed: false,
      reason: `An adjustment of ${delta} units is above the 500-unit threshold for your role.`,
      escalation: {
        permission: 'inventory:write',
        approverRoles: ['Manager', 'Admin'],
        summary: `${principal.name} requests a stock change of ${delta} units on ${input.sku}.`,
      },
    };
  },
};

interface ExportArgs {
  includeCustomerDetail?: boolean;
}

/** Privacy: only Admin may export a report containing customer-level rows. */
export const customerDataExportGuard: Guard<ExportArgs> = {
  name: 'customer_data_export',
  describe: () => 'Exports containing customer-level rows are restricted to Admin.',
  evaluate: (input, principal) => {
    if (!input.includeCustomerDetail) return { allowed: true };
    if (principal.role === 'Admin') return { allowed: true };
    return {
      allowed: false,
      reason: 'Only an Admin may export customer-level detail. Aggregate exports are available to you.',
      alternative: {
        description: 'Export the same report without customer-level rows.',
        actionId: 'report.export',
        args: { ...input, includeCustomerDetail: false },
      },
    };
  },
};
