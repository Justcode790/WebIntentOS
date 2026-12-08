import { route } from '@/lib/api/handler';
import { verifyAuditChain } from '@/lib/audit/engine';

/** Recomputes the whole hash chain and reports where (if anywhere) it breaks. */
export const GET = route(
  async ({ request }) => {
    const workflowId = new URL(request.url).searchParams.get('workflowId') ?? undefined;
    return verifyAuditChain({ workflowId, limit: 500 });
  },
  { permissions: ['audit:read'], rateLimit: { limit: 20, windowMs: 60_000 } },
);
