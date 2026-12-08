import { z } from 'zod';
import { defineAction } from '../define';
import { outputMatchesSchema, predicate, pass, fail } from '../predicates';
import { connectDB } from '@/lib/db/connect';
import { Order, Payment } from '@/models';
import { ORDER_STATUSES } from '@/types/domain';
import { IntentOSError } from '@/types/errors';
import { escapeRegex } from './product';

const orderItemSchema = z.object({
  sku: z.string(), name: z.string(), quantity: z.number(), unitPrice: z.number(), lineTotal: z.number(),
});

const orderPaymentSchema = z.object({
  paymentRef: z.string(),
  method: z.string(),
  status: z.string(),
  amount: z.number(),
  failureCode: z.string().nullable(),
  failureMessage: z.string(),
  attemptCount: z.number(),
  refundedAmount: z.number(),
  initiatedAt: z.string(),
  instrumentLabel: z.string(),
});

const orderDetailSchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  customerName: z.string(),
  /** Masked. The full address is never surfaced to the workflow layer. */
  customerEmailMasked: z.string(),
  status: z.string(),
  items: z.array(orderItemSchema),
  subtotal: z.number(), shipping: z.number(), tax: z.number(), total: z.number(),
  refundedAmount: z.number(),
  refundableAmount: z.number(),
  placedAt: z.string(),
  channel: z.string(),
  notes: z.string(),
  payments: z.array(orderPaymentSchema),
  hasFailedPayment: z.boolean(),
  capturedPaymentRef: z.string().nullable(),
});

const getDetailsInput = z.object({
  orderNumber: z.string().min(1).max(32).describe('The order number as the user says it, e.g. "4471"'),
});

export const orderGetDetails = defineAction({
  id: 'order.get_details',
  version: 1,
  title: 'Get order details',
  description:
    'Load one order by its order number, including its line items, totals, refund state and every payment attempt against it. This is the usual first step for anything about a specific order.',
  examples: ['show me order 4471', 'what is in order #4512'],
  sideEffect: 'read',
  input: getDetailsInput,
  output: orderDetailSchema,
  permissions: ['order:read', 'payment:read'],
  idempotent: true,
  maxRetries: 2,
  postconditions: [
    outputMatchesSchema(orderDetailSchema),
    predicate<z.infer<typeof getDetailsInput>, z.infer<typeof orderDetailSchema>>(
      'order_number_matches_request',
      'The order returned is the order that was asked for.',
      ({ input, output }) =>
        output && normaliseOrderNumber(output.orderNumber) === normaliseOrderNumber(input.orderNumber)
          ? pass(`Returned order #${output.orderNumber}.`)
          : fail('The returned order does not match the requested order number.'),
    ),
  ],
  async execute(input) {
    await connectDB();
    const num = normaliseOrderNumber(input.orderNumber);
    const order = await Order.findOne({ orderNumber: num }).lean();
    if (!order) {
      throw new IntentOSError({
        kind: 'NOT_FOUND',
        message: `Order ${num} not found`,
        userMessage: `No order #${num} exists.`,
        details: { orderNumber: num },
        suggestedStrategy: 'ask_user',
      });
    }
    const payments = await Payment.find({ orderId: order._id }).sort({ initiatedAt: 1 }).lean();
    const captured = payments.find((p) => ['captured', 'partially_refunded', 'refunded'].includes(p.status));

    return {
      id: String(order._id),
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      customerEmailMasked: maskEmail(order.customerEmail),
      status: order.status,
      items: order.items.map((i) => ({
        sku: i.sku, name: i.name, quantity: i.quantity, unitPrice: i.unitPrice, lineTotal: i.lineTotal,
      })),
      subtotal: order.subtotal, shipping: order.shipping, tax: order.tax, total: order.total,
      refundedAmount: order.refundedAmount,
      refundableAmount: Math.max(0, (captured?.amount ?? 0) - (captured?.refundedAmount ?? 0)),
      placedAt: new Date(order.placedAt).toISOString(),
      channel: order.channel,
      notes: order.notes,
      payments: payments.map((p) => ({
        paymentRef: p.paymentRef, method: p.method, status: p.status, amount: p.amount,
        failureCode: p.failureCode ?? null, failureMessage: p.failureMessage,
        attemptCount: p.attemptCount, refundedAmount: p.refundedAmount,
        initiatedAt: new Date(p.initiatedAt).toISOString(),
        instrumentLabel: p.instrumentLabel + (p.instrumentLast4 ? ` ••${p.instrumentLast4}` : ''),
      })),
      hasFailedPayment: payments.some((p) => p.status === 'failed'),
      capturedPaymentRef: captured?.paymentRef ?? null,
    };
  },
  ui: {
    route: '/orders',
    directive: (_input, output) => [
      { type: 'NAVIGATE' as const, route: `/orders?order=${output.orderNumber}`, reason: 'Opening the order' },
      { type: 'OPEN_DRAWER' as const, entity: 'order' as const, entityId: output.orderNumber },
      { type: 'HIGHLIGHT' as const, target: `order-${output.orderNumber}`, label: `Order #${output.orderNumber}`, durationMs: 4200 },
    ],
  },
  audit: {
    summarize: (input, output) =>
      `Read order #${input.orderNumber}` + (output ? ` (${output.status}, ₹${output.total})` : ''),
    redactInputKeys: [],
  },
});

const listInput = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  customerName: z.string().max(80).optional(),
  from: z.string().optional().describe('ISO date, inclusive lower bound on placedAt'),
  to: z.string().optional().describe('ISO date, inclusive upper bound on placedAt'),
  minTotal: z.number().min(0).optional(),
  hasFailedPayment: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).default(20),
});

const listOutput = z.object({
  orders: z.array(
    z.object({
      id: z.string(), orderNumber: z.string(), customerName: z.string(), status: z.string(),
      total: z.number(), placedAt: z.string(), itemCount: z.number(), refundedAmount: z.number(),
    }),
  ),
  total: z.number(),
  appliedFilters: z.record(z.string(), z.unknown()),
});

export const orderList = defineAction({
  id: 'order.list',
  version: 1,
  title: 'List orders',
  description:
    'List orders filtered by status, customer, date range or value. Use for questions about sets of orders ("cancelled orders this month", "orders over 50000"), not for one specific order.',
  examples: ['show cancelled orders from last month', 'orders above 50000 this week'],
  sideEffect: 'read',
  input: listInput,
  output: listOutput,
  permissions: ['order:read'],
  idempotent: true,
  maxRetries: 2,
  postconditions: [outputMatchesSchema(listOutput)],
  async execute(input) {
    await connectDB();
    const filter: Record<string, unknown> = {};
    if (input.status) filter.status = input.status;
    if (input.customerName) filter.customerName = new RegExp(escapeRegex(input.customerName), 'i');
    if (input.minTotal !== undefined) filter.total = { $gte: input.minTotal };
    if (input.from || input.to) {
      filter.placedAt = {
        ...(input.from ? { $gte: new Date(input.from) } : {}),
        ...(input.to ? { $lte: new Date(input.to) } : {}),
      };
    }
    if (input.hasFailedPayment) {
      const failed = await Payment.distinct('orderId', { status: 'failed' });
      filter._id = { $in: failed };
    }

    const [docs, total] = await Promise.all([
      Order.find(filter).sort({ placedAt: -1 }).limit(input.limit).lean(),
      Order.countDocuments(filter),
    ]);

    return {
      orders: docs.map((o) => ({
        id: String(o._id), orderNumber: o.orderNumber, customerName: o.customerName,
        status: o.status, total: o.total, placedAt: new Date(o.placedAt).toISOString(),
        itemCount: o.items.length, refundedAmount: o.refundedAmount,
      })),
      total,
      appliedFilters: Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
    };
  },
  ui: {
    route: '/orders',
    directive: (input, output) => [
      { type: 'NAVIGATE' as const, route: '/orders', reason: 'Showing the matching orders' },
      {
        type: 'UPDATE_FILTERS' as const,
        scope: 'orders' as const,
        filters: {
          status: input.status ?? null,
          customerName: input.customerName ?? null,
          from: input.from ?? null,
          to: input.to ?? null,
          minTotal: input.minTotal ?? null,
          hasFailedPayment: input.hasFailedPayment ?? null,
          matchedOrders: output.orders.map((o) => o.orderNumber).join(','),
        },
      },
    ],
  },
  audit: {
    summarize: (_input, output) => `Listed orders → ${output?.total ?? 0} match(es).`,
  },
});

export function normaliseOrderNumber(raw: string): string {
  return raw.trim().replace(/^#/, '').replace(/^order\s*/i, '').trim();
}

function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  const head = local.slice(0, 2);
  return `${head}${'*'.repeat(Math.max(1, local.length - 2))}@${domain}`;
}
