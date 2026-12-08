import { z } from 'zod';
import { route } from '@/lib/api/handler';
import { planIntent } from '@/lib/planner/orchestrator';

const bodySchema = z.object({
  text: z.string().min(1).max(600),
  context: z
    .object({
      route: z.string().max(200).optional(),
      focusedEntity: z
        .object({
          type: z.enum(['order', 'payment', 'product', 'report']),
          id: z.string().max(80),
        })
        .optional(),
      selectedSkus: z.array(z.string().max(40)).max(10).optional(),
      selectedOrderNumbers: z.array(z.string().max(40)).max(10).optional(),
      recentOrderNumbers: z.array(z.string().max(40)).max(10).optional(),
    })
    .optional(),
});

/**
 * Pipeline steps 1-6. Produces a plan preview; executes nothing.
 * Rate limited because each call may invoke a local LLM.
 */
export const POST = route(
  async ({ principal, body }) => planIntent({ rawText: body.text, principal, context: body.context }),
  { schema: bodySchema, rateLimit: { limit: 30, windowMs: 60_000 } },
);
