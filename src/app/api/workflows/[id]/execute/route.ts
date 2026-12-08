import { z } from 'zod';
import { route } from '@/lib/api/handler';
import { runWorkflow } from '@/lib/planner/run';
import { isObjectId } from '@/lib/db/ids';
import { IntentOSError } from '@/types/errors';

const bodySchema = z.object({ dryRun: z.boolean().default(false) });

/**
 * Executes a confirmed workflow. Permissions are re-checked per step inside
 * the executor, so holding `workflow:read` here is only the outer gate.
 */
export const POST = route(
  async ({ principal, body, params }) => {
    if (!isObjectId(params.id)) {
      throw new IntentOSError({ kind: 'VALIDATION', message: 'Invalid workflow id' });
    }
    const result = await runWorkflow({
      workflowId: params.id,
      principal,
      dryRun: body.dryRun,
    });
    return {
      state: result.state,
      summary: result.summary,
      completedSteps: result.completedSteps,
      failedStepId: result.failedStepId,
    };
  },
  { schema: bodySchema, rateLimit: { limit: 20, windowMs: 60_000 } },
);
