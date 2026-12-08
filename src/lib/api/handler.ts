import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePrincipal } from '@/auth';
import { bootstrapRegistry } from '@/lib/registry';
import { connectDB } from '@/lib/db/connect';
import { IntentOSError, toIntentOSError } from '@/types/errors';
import type { Principal } from '@/types/registry';
import type { Permission } from '@/types/domain';

const STATUS_BY_KIND: Record<string, number> = {
  VALIDATION: 400,
  PLAN_INVALID: 422,
  PLAN_CYCLE: 422,
  UNKNOWN_ACTION: 422,
  BINDING_UNRESOLVED: 422,
  PERMISSION_DENIED: 403,
  APPROVAL_REQUIRED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  IDEMPOTENCY_REPLAY: 409,
  AMBIGUOUS_REFERENCE: 409,
  PRECONDITION_FAILED: 422,
  POSTCONDITION_FAILED: 500,
  RATE_LIMITED: 429,
  UPSTREAM_TIMEOUT: 504,
  PROVIDER_ERROR: 502,
  INTERNAL: 500,
};

export interface RouteContext<TBody> {
  principal: Principal;
  body: TBody;
  request: Request;
  params: Record<string, string>;
}

interface RouteOptions<TSchema extends z.ZodTypeAny> {
  /** Body schema. Omit for GET/DELETE. */
  schema?: TSchema;
  /** Permissions the caller must hold before the handler runs. */
  permissions?: Permission[];
  /** Per-user requests allowed in `windowMs`. */
  rateLimit?: { limit: number; windowMs: number };
}

/**
 * Wraps every route handler with the same guarantees:
 *   - an authenticated Principal derived server-side (never from the client)
 *   - a coarse permission gate before any work happens
 *   - Zod-validated request bodies
 *   - in-memory per-user rate limiting on sensitive endpoints
 *   - a single error shape that never leaks stack traces or internals
 */
export function route<TSchema extends z.ZodTypeAny = z.ZodTypeAny>(
  handler: (ctx: RouteContext<z.infer<TSchema>>) => Promise<unknown>,
  options: RouteOptions<TSchema> = {},
) {
  return async (
    request: Request,
    context?: { params: Promise<Record<string, string>> },
  ): Promise<Response> => {
    try {
      bootstrapRegistry();
      await connectDB();

      const principal = await requirePrincipal();

      for (const p of options.permissions ?? []) {
        if (!principal.permissions.has(p)) {
          throw new IntentOSError({
            kind: 'PERMISSION_DENIED',
            message: `Missing ${p}`,
            userMessage: `Your role (${principal.role}) cannot access this.`,
          });
        }
      }

      if (options.rateLimit) {
        enforceRateLimit(principal.userId, request, options.rateLimit);
      }

      let body = undefined as z.infer<TSchema>;
      if (options.schema) {
        const raw = await readJson(request);
        const parsed = options.schema.safeParse(raw);
        if (!parsed.success) {
          throw new IntentOSError({
            kind: 'VALIDATION',
            message: 'Request body failed validation',
            userMessage: 'That request was not in a valid shape.',
            details: {
              issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
            },
          });
        }
        body = parsed.data as z.infer<TSchema>;
      }

      const params = context?.params ? await context.params : {};
      const result = await handler({ principal, body, request, params });
      return NextResponse.json(result ?? { ok: true });
    } catch (err) {
      const e = toIntentOSError(err);
      if (e.kind === 'INTERNAL') {
        // Log the real error server-side; the client never sees it.
        console.error('[api] unhandled error', err);
      }
      return NextResponse.json({ error: e.toClient() }, { status: STATUS_BY_KIND[e.kind] ?? 500 });
    }
  };
}

async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new IntentOSError({
      kind: 'VALIDATION',
      message: 'Body was not valid JSON',
      userMessage: 'That request could not be read.',
    });
  }
}

/* ------------------------------------------------------------------ */
/* Rate limiting                                                       */
/* ------------------------------------------------------------------ */

declare global {
  var __intentosRate: Map<string, { count: number; resetAt: number }> | undefined;
}
const buckets = globalThis.__intentosRate ?? new Map();
globalThis.__intentosRate = buckets;

/**
 * Fixed-window counter keyed by user and route. In-memory by design: this
 * deployment is a single Node process, and the alternative (Redis) would add a
 * paid dependency for a protection that is a safety net, not a security
 * boundary - authorisation is enforced per action regardless.
 */
function enforceRateLimit(
  userId: string,
  request: Request,
  cfg: { limit: number; windowMs: number },
): void {
  const key = `${userId}:${new URL(request.url).pathname}`;
  const now = Date.now();
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + cfg.windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > cfg.limit) {
    throw new IntentOSError({
      kind: 'RATE_LIMITED',
      message: `Rate limit exceeded for ${key}`,
      userMessage: `Too many requests. Try again in ${Math.ceil((bucket.resetAt - now) / 1000)}s.`,
      details: { retryAfterMs: bucket.resetAt - now },
    });
  }
}
