import type { Principal, PrincipalAttributes } from '@/types/registry';
import type { Role } from '@/types/domain';
import { permissionsForRole, ROLE_ATTRIBUTE_DEFAULTS } from '@/lib/permissions/matrix';

export interface PrincipalSource {
  userId: string;
  email: string;
  name: string;
  role: Role;
  refundLimit?: number;
  canApproveOwnRequests?: boolean;
  region?: string;
}

/**
 * Builds the server-side Principal. Permissions are always derived from the
 * role via the matrix - they are never read from the session token, so a forged
 * or stale token cannot widen what a user may do.
 */
export function buildPrincipal(src: PrincipalSource): Principal {
  const defaults = ROLE_ATTRIBUTE_DEFAULTS[src.role];
  const attributes: PrincipalAttributes = {
    refundLimit: src.refundLimit ?? defaults.refundLimit,
    canApproveOwnRequests: src.canApproveOwnRequests ?? defaults.canApproveOwnRequests,
    region: src.region ?? 'IN',
  };
  return {
    userId: src.userId,
    email: src.email,
    name: src.name,
    role: src.role,
    permissions: permissionsForRole(src.role),
    attributes,
  };
}
