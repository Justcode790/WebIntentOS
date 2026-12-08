import { z } from 'zod';
import { route } from '@/lib/api/handler';
import { decideApproval } from '@/lib/planner/run';
import { isObjectId } from '@/lib/db/ids';
import { IntentOSError } from '@/types/errors';

const bodySchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(400).optional(),
});

/**
 * Approver-only. `decideApproval` enforces the approver role, the
 * separation-of-duties rule and atomicity against concurrent approvers.
 */
export const POST = route(
  async ({ principal, body, params }) => {
    if (!isObjectId(params.id)) {
      throw new IntentOSError({ kind: 'VALIDATION', message: 'Invalid approval id' });
    }
    return decideApproval({
      approvalRequestId: params.id,
      principal,
      decision: body.decision,
      note: body.note,
    });
  },
  { schema: bodySchema, permissions: ['approval:decide'], rateLimit: { limit: 30, windowMs: 60_000 } },
);
