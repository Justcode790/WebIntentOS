import type { Permission, Role } from '@/types/domain';

/**
 * The role -> permission matrix. This is the RBAC half of the permission engine.
 * It is deliberately a plain data structure: no AI, no inference, no network
 * call decides what a role may do.
 */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  Admin: [
    'product:read', 'product:write',
    'order:read', 'order:write',
    'payment:read', 'payment:refund', 'payment:refund:elevated',
    'inventory:read', 'inventory:write',
    'analytics:read',
    'report:read', 'report:generate', 'report:export',
    'approval:request', 'approval:decide',
    'audit:read', 'workflow:read',
  ],
  Manager: [
    'product:read', 'product:write',
    'order:read', 'order:write',
    'payment:read', 'payment:refund', 'payment:refund:elevated',
    'inventory:read', 'inventory:write',
    'analytics:read',
    'report:read', 'report:generate', 'report:export',
    'approval:request', 'approval:decide',
    'audit:read', 'workflow:read',
  ],
  SupportAgent: [
    'product:read',
    'order:read', 'order:write',
    'payment:read', 'payment:refund',
    'inventory:read',
    'report:read',
    'approval:request',
    'workflow:read',
  ],
  Analyst: [
    'product:read',
    'order:read',
    'payment:read',
    'inventory:read',
    'analytics:read',
    'report:read', 'report:generate', 'report:export',
    'workflow:read',
  ],
};

/** ABAC attribute defaults per role. Individual users may override in the DB. */
export const ROLE_ATTRIBUTE_DEFAULTS: Record<
  Role,
  { refundLimit: number; canApproveOwnRequests: boolean }
> = {
  Admin: { refundLimit: Number.MAX_SAFE_INTEGER, canApproveOwnRequests: true },
  Manager: { refundLimit: 200_000, canApproveOwnRequests: false },
  SupportAgent: { refundLimit: 5_000, canApproveOwnRequests: false },
  Analyst: { refundLimit: 0, canApproveOwnRequests: false },
};

/** Roles permitted to decide an elevated refund approval. */
export const REFUND_APPROVER_ROLES: readonly Role[] = ['Manager', 'Admin'];

export function permissionsForRole(role: Role): ReadonlySet<Permission> {
  return new Set(ROLE_PERMISSIONS[role]);
}

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Human-readable descriptions used in denial messages and the UI. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  'product:read': 'View products',
  'product:write': 'Modify products',
  'order:read': 'View orders',
  'order:write': 'Modify orders',
  'payment:read': 'View payments',
  'payment:refund': 'Issue refunds within your limit',
  'payment:refund:elevated': 'Issue refunds above the standard limit',
  'inventory:read': 'View inventory',
  'inventory:write': 'Adjust stock levels',
  'analytics:read': 'View analytics',
  'report:read': 'View reports',
  'report:generate': 'Generate reports',
  'report:export': 'Export reports',
  'approval:request': 'Request approval for elevated operations',
  'approval:decide': 'Approve or reject elevated operations',
  'audit:read': 'Read the audit trail',
  'workflow:read': 'View workflow history',
};
