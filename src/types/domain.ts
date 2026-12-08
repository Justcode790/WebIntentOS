/**
 * Core domain vocabulary for IntentOS.
 * Everything that crosses a trust boundary is re-validated with Zod at the edge;
 * these types are the compile-time half of that contract.
 */

export const ROLES = ['Admin', 'Manager', 'SupportAgent', 'Analyst'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Permission strings are `resource:verb`. They are referenced by Action
 * definitions and resolved against a role -> permission matrix at runtime.
 */
export const PERMISSIONS = [
  'product:read',
  'product:write',
  'order:read',
  'order:write',
  'payment:read',
  'payment:refund',
  'payment:refund:elevated',
  'inventory:read',
  'inventory:write',
  'analytics:read',
  'report:read',
  'report:generate',
  'report:export',
  'approval:request',
  'approval:decide',
  'audit:read',
  'workflow:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ORDER_STATUSES = [
  'pending',
  'confirmed',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
  'partially_refunded',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'pending',
  'authorized',
  'captured',
  'failed',
  'refunded',
  'partially_refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_METHODS = ['card', 'upi', 'netbanking', 'wallet', 'cod'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Gateway failure codes we model. Drives the diagnosis action's explanations. */
export const GATEWAY_FAILURE_CODES = [
  'insufficient_funds',
  'card_expired',
  'do_not_honour',
  'invalid_cvv',
  'risk_blocked',
  'bank_timeout',
  'upi_collect_expired',
  'limit_exceeded',
  'network_error',
  'authentication_failed',
] as const;
export type GatewayFailureCode = (typeof GATEWAY_FAILURE_CODES)[number];

export const GATEWAY_EVENT_TYPES = [
  'payment.initiated',
  'payment.authenticated',
  'payment.authorized',
  'payment.captured',
  'payment.failed',
  'payment.refund.initiated',
  'payment.refund.succeeded',
  'risk.evaluated',
  'webhook.received',
] as const;
export type GatewayEventType = (typeof GATEWAY_EVENT_TYPES)[number];

/** How much damage an action can do. Drives the confirmation policy. */
export const SIDE_EFFECTS = ['read', 'write', 'destructive'] as const;
export type SideEffect = (typeof SIDE_EFFECTS)[number];

export const WORKFLOW_STATES = [
  'CREATED',
  'VALIDATING',
  'AWAITING_CONFIRMATION',
  'WAITING_FOR_APPROVAL',
  'APPROVED',
  'EXECUTING',
  'VERIFYING',
  'COMPLETED',
  'FAILED',
  'COMPENSATING',
  'COMPENSATED',
  'CANCELLED',
] as const;
export type WorkflowState = (typeof WORKFLOW_STATES)[number];

export const STEP_STATES = [
  'PENDING',
  'BLOCKED',
  'RUNNING',
  'VERIFYING',
  'SUCCEEDED',
  'FAILED',
  'SKIPPED',
  'COMPENSATED',
  /** Blocked on a human decision. A pause, not a failure: the step is
   *  re-runnable once an approver decides, and the workflow is resumable. */
  'WAITING_FOR_APPROVAL',
] as const;
export type StepState = (typeof STEP_STATES)[number];

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'expired'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const RECOVERY_STRATEGIES = [
  'retry',
  'repair_args',
  'replan',
  'ask_user',
  'compensate',
  'request_approval',
  'abort',
] as const;
export type RecoveryStrategy = (typeof RECOVERY_STRATEGIES)[number];
