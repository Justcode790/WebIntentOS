import { z } from 'zod';

/**
 * UI directives are the mechanism by which an executed action drives the real
 * application interface. They are produced by the trusted executor (never by
 * the LLM), streamed over SSE, and applied by the Zustand UI-driver store.
 *
 * Every directive is Zod-validated on the client before it is applied, so a
 * malformed or hostile payload cannot push the UI somewhere arbitrary.
 */

/** Routes the directive engine is allowed to navigate to. Closed set by design. */
export const NAVIGABLE_ROUTES = [
  '/dashboard',
  '/products',
  '/orders',
  '/payments',
  '/inventory',
  '/analytics',
  '/reports',
  '/workflows',
  '/audit',
  '/settings',
] as const;

const routeSchema = z
  .string()
  .refine(
    (r) => NAVIGABLE_ROUTES.some((base) => r === base || r.startsWith(`${base}/`) || r.startsWith(`${base}?`)),
    { message: 'route is outside the allowed navigation set' },
  );

export const uiDirectiveSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('NAVIGATE'),
    route: routeSchema,
    reason: z.string().max(200).optional(),
  }),
  z.object({
    type: z.literal('HIGHLIGHT'),
    /** Stable data-io-id attribute on the target element. */
    target: z.string().min(1).max(120),
    label: z.string().max(120).optional(),
    durationMs: z.number().int().min(500).max(20_000).default(4200),
  }),
  z.object({
    type: z.literal('OPEN_DRAWER'),
    entity: z.enum(['order', 'payment', 'product', 'gatewayEvent', 'report']),
    entityId: z.string().min(1).max(120),
    tab: z.string().max(40).optional(),
  }),
  z.object({
    type: z.literal('CLOSE_DRAWER'),
  }),
  z.object({
    type: z.literal('UPDATE_FILTERS'),
    scope: z.enum(['products', 'orders', 'payments', 'inventory', 'reports']),
    filters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  }),
  z.object({
    type: z.literal('SHOW_COMPARISON'),
    title: z.string().max(160),
    /** Rendered by the comparison surface; shape validated by the consumer. */
    payload: z.unknown(),
  }),
  z.object({
    type: z.literal('SHOW_REPORT'),
    reportId: z.string().min(1),
    title: z.string().max(160),
  }),
  z.object({
    type: z.literal('SHOW_DIAGNOSIS'),
    title: z.string().max(160),
    payload: z.unknown(),
  }),
  z.object({
    type: z.literal('SHOW_NOTIFICATION'),
    level: z.enum(['info', 'success', 'warning', 'error']).default('info'),
    message: z.string().max(400),
    description: z.string().max(600).optional(),
  }),
  z.object({
    type: z.literal('SET_BANNER'),
    level: z.enum(['info', 'success', 'warning', 'error']),
    message: z.string().max(400),
  }),
]);

export type UIDirective = z.infer<typeof uiDirectiveSchema>;
export type UIDirectiveType = UIDirective['type'];

/** Directives that move the user. Used to pace playback so the UI is followable. */
export const NAVIGATIONAL_DIRECTIVES: ReadonlySet<UIDirectiveType> = new Set([
  'NAVIGATE',
  'OPEN_DRAWER',
  'SHOW_COMPARISON',
  'SHOW_REPORT',
  'SHOW_DIAGNOSIS',
]);
