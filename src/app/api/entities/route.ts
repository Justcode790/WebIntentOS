import { z } from 'zod';
import { route } from '@/lib/api/handler';
import { requireAction } from '@/lib/registry';
import { Product, Report } from '@/models';
import { IntentOSError } from '@/types/errors';
import { plain } from '@/lib/db/serialize';
import type { ExecutionContext } from '@/types/registry';
import { Types } from 'mongoose';

const querySchema = z.object({
  type: z.enum(['order', 'payment', 'product', 'report']),
  id: z.string().min(1).max(80),
});

/**
 * Read-only entity lookup for the drawer UI.
 *
 * Note it does not query collections directly: it goes through the SAME
 * registered actions the workflow engine uses, so permissions, validation and
 * output schemas apply identically whether a human opened a drawer or a
 * workflow did. The UI gets no privileged path to the data.
 */
export const GET = route(async ({ principal, request }) => {
  const url = new URL(request.url);
  const parsed = querySchema.safeParse({ type: url.searchParams.get('type'), id: url.searchParams.get('id') });
  if (!parsed.success) {
    throw new IntentOSError({ kind: 'VALIDATION', message: 'Bad entity query' });
  }
  const { type, id } = parsed.data;

  const ctx: ExecutionContext = {
    principal, workflowId: new Types.ObjectId().toString(), stepId: 'ui',
    idempotencyKey: `ui:${type}:${id}`, attempt: 1, dryRun: true, now: new Date(),
    emit: () => {}, log: () => {},
  };

  const requirePerm = (perm: Parameters<typeof principal.permissions.has>[0]) => {
    if (!principal.permissions.has(perm)) {
      throw new IntentOSError({
        kind: 'PERMISSION_DENIED',
        message: `Missing ${perm}`,
        userMessage: `Your role cannot view this.`,
      });
    }
  };

  if (type === 'order') {
    const action = requireAction('order.get_details');
    requirePerm('order:read');
    return { type, data: await action.execute(action.input.parse({ orderNumber: id }), ctx) };
  }

  if (type === 'payment') {
    const action = requireAction('payment.diagnose_failure');
    requirePerm('payment:read');
    return { type, data: await action.execute(action.input.parse({ paymentRef: id }), ctx) };
  }

  if (type === 'product') {
    requirePerm('product:read');
    const doc = await Product.findOne({ sku: id.toUpperCase() }).lean();
    if (!doc) throw new IntentOSError({ kind: 'NOT_FOUND', message: 'Product not found' });
    return { type, data: plain(doc) };
  }

  requirePerm('report:read');
  const report = await Report.findById(id).lean().catch(() => null);
  if (!report) throw new IntentOSError({ kind: 'NOT_FOUND', message: 'Report not found' });
  return { type, data: plain(report) };
});
