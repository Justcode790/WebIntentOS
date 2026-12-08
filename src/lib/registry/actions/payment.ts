import { z } from 'zod';
import { defineAction } from '../define';
import { outputMatchesSchema, predicate, pass, fail } from '../predicates';
import { connectDB } from '@/lib/db/connect';
import { GatewayEvent, Order, Payment } from '@/models';
import { IntentOSError } from '@/types/errors';
import { normaliseOrderNumber } from './order';
import { CATEGORY_LABELS, OWNER_LABELS, failureProfile } from '@/lib/domain/failure-catalog';
import { formatINR } from '@/lib/utils';
import { randomUUID } from 'node:crypto';

/* ------------------------------------------------------------------ */
/* payment.list_failed                                                 */
/* ------------------------------------------------------------------ */

const listFailedInput = z.object({
  from: z.string().optional().describe('ISO datetime, inclusive lower bound'),
  to: z.string().optional().describe('ISO datetime, inclusive upper bound'),
  method: z.enum(['card', 'upi', 'netbanking', 'wallet', 'cod']).optional(),
  failureCode: z.string().max(40).optional(),
  limit: z.number().int().min(1).max(100).default(25),
});

const listFailedOutput = z.object({
  payments: z.array(
    z.object({
      paymentRef: z.string(), orderNumber: z.string(), amount: z.number(), method: z.string(),
      failureCode: z.string().nullable(), failureMessage: z.string(),
      initiatedAt: z.string(), recoveredByLaterAttempt: z.boolean(),
    }),
  ),
  total: z.number(),
  /** Failure-code histogram, so the UI can chart the dominant cause. */
  breakdown: z.array(z.object({ code: z.string(), label: z.string(), count: z.number(), amount: z.number() })),
  periodLabel: z.string(),
});

export const paymentListFailed = defineAction({
  id: 'payment.list_failed',
  version: 1,
  title: 'List failed payments',
  description:
    'List payments that failed, optionally within a date range or for one method or failure code, with a breakdown of the dominant causes. Use for questions about failure volume ("what failed today", "how many UPI declines last week"), not for diagnosing one specific order.',
  examples: ["today's failed transactions", 'failed card payments last month'],
  sideEffect: 'read',
  input: listFailedInput,
  output: listFailedOutput,
  permissions: ['payment:read'],
  idempotent: true,
  maxRetries: 2,
  postconditions: [outputMatchesSchema(listFailedOutput)],
  async execute(input) {
    await connectDB();
    const filter: Record<string, unknown> = { status: 'failed' };
    if (input.method) filter.method = input.method;
    if (input.failureCode) filter.failureCode = input.failureCode;
    if (input.from || input.to) {
      filter.initiatedAt = {
        ...(input.from ? { $gte: new Date(input.from) } : {}),
        ...(input.to ? { $lte: new Date(input.to) } : {}),
      };
    }

    const [docs, total] = await Promise.all([
      Payment.find(filter).sort({ initiatedAt: -1 }).limit(input.limit).lean(),
      Payment.countDocuments(filter),
    ]);

    // Did a later attempt on the same order succeed? Turns a scary list into a
    // real triage list.
    const orderIds = [...new Set(docs.map((d) => String(d.orderId)))];
    const recovered = new Set(
      (await Payment.find({ orderId: { $in: orderIds }, status: { $in: ['captured', 'partially_refunded', 'refunded'] } })
        .select('orderId')
        .lean()).map((p) => String(p.orderId)),
    );

    const agg = await Payment.aggregate<{ _id: string | null; count: number; amount: number }>([
      { $match: filter },
      { $group: { _id: '$failureCode', count: { $sum: 1 }, amount: { $sum: '$amount' } } },
      { $sort: { count: -1 } },
    ]);

    return {
      payments: docs.map((p) => ({
        paymentRef: p.paymentRef, orderNumber: p.orderNumber, amount: p.amount, method: p.method,
        failureCode: p.failureCode ?? null, failureMessage: p.failureMessage,
        initiatedAt: new Date(p.initiatedAt).toISOString(),
        recoveredByLaterAttempt: recovered.has(String(p.orderId)),
      })),
      total,
      breakdown: agg.map((a) => ({
        code: a._id ?? 'unknown',
        label: failureProfile(a._id)?.message ?? 'Unknown failure',
        count: a.count,
        amount: a.amount,
      })),
      periodLabel: periodLabel(input.from, input.to),
    };
  },
  ui: {
    route: '/payments',
    directive: (input, output) => [
      { type: 'NAVIGATE' as const, route: '/payments', reason: 'Showing failed payments' },
      {
        type: 'UPDATE_FILTERS' as const,
        scope: 'payments' as const,
        filters: {
          status: 'failed', method: input.method ?? null, failureCode: input.failureCode ?? null,
          from: input.from ?? null, to: input.to ?? null,
          matchedRefs: output.payments.map((p) => p.paymentRef).join(','),
        },
      },
    ],
  },
  audit: {
    summarize: (_i, o) => `Listed failed payments → ${o?.total ?? 0} in ${o?.periodLabel ?? 'all time'}.`,
  },
});

/* ------------------------------------------------------------------ */
/* payment.diagnose_failure  — Use Case B                              */
/* ------------------------------------------------------------------ */

const diagnoseInput = z.object({
  orderNumber: z.string().min(1).max(32).optional(),
  paymentRef: z.string().min(1).max(40).optional(),
}).refine((v) => Boolean(v.orderNumber || v.paymentRef), {
  message: 'Provide either orderNumber or paymentRef',
});

const timelineEventSchema = z.object({
  eventId: z.string(), type: z.string(), occurredAt: z.string(),
  code: z.string(), message: z.string(), latencyMs: z.number(),
  isFailurePoint: z.boolean(),
  payload: z.record(z.string(), z.unknown()),
});

const diagnoseOutput = z.object({
  orderNumber: z.string(),
  diagnosed: z.boolean(),
  failedPaymentRef: z.string().nullable(),
  failureCode: z.string().nullable(),
  headline: z.string(),
  explanation: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
  responsibleParty: z.string(),
  remediation: z.string(),
  retriable: z.boolean(),
  amount: z.number(),
  method: z.string(),
  instrumentLabel: z.string(),
  /** Did a later attempt on the same order succeed? */
  recovered: z.boolean(),
  recoveredPaymentRef: z.string().nullable(),
  recoveryNote: z.string(),
  timeline: z.array(timelineEventSchema),
  failureEventId: z.string().nullable(),
});

export const paymentDiagnoseFailure = defineAction({
  id: 'payment.diagnose_failure',
  version: 1,
  title: 'Diagnose a payment failure',
  description:
    'Explain why a payment failed for a given order: finds the failed attempt, walks its gateway event trail, identifies the exact decline reason and says what should be done about it. This is the right action for "why did order X fail".',
  examples: ['why did order #4471 fail', 'what went wrong with payment pay_000001'],
  sideEffect: 'read',
  input: diagnoseInput,
  output: diagnoseOutput,
  permissions: ['payment:read', 'order:read'],
  idempotent: true,
  maxRetries: 2,
  postconditions: [
    outputMatchesSchema(diagnoseOutput),
    predicate<z.infer<typeof diagnoseInput>, z.infer<typeof diagnoseOutput>>(
      'failure_point_located_in_timeline',
      'The identified failure event actually exists in the retrieved gateway timeline.',
      ({ output }) => {
        if (!output) return fail('No output produced.');
        if (!output.diagnosed) return pass('No failed payment to locate — reported as such.');
        const found = output.timeline.some((e) => e.eventId === output.failureEventId && e.isFailurePoint);
        return found
          ? pass(`Failure located at event ${output.failureEventId}.`)
          : fail('The reported failure event is not present in the timeline.');
      },
    ),
    predicate<z.infer<typeof diagnoseInput>, z.infer<typeof diagnoseOutput>>(
      'explanation_is_grounded',
      'The explanation cites a failure code that exists in the failure catalogue.',
      ({ output }) => {
        if (!output?.diagnosed) return pass('Nothing to ground.');
        return failureProfile(output.failureCode)
          ? pass(`Grounded in catalogue entry "${output.failureCode}".`)
          : fail(`Failure code "${output.failureCode}" is not in the catalogue.`);
      },
    ),
  ],
  async execute(input) {
    await connectDB();

    let payments;
    let orderNumber: string;

    if (input.paymentRef) {
      const p = await Payment.findOne({ paymentRef: input.paymentRef }).lean();
      if (!p) {
        throw new IntentOSError({
          kind: 'NOT_FOUND', message: `Payment ${input.paymentRef} not found`,
          userMessage: `No payment ${input.paymentRef} exists.`, suggestedStrategy: 'ask_user',
        });
      }
      orderNumber = p.orderNumber;
      payments = await Payment.find({ orderNumber }).sort({ initiatedAt: 1 }).lean();
    } else {
      orderNumber = normaliseOrderNumber(input.orderNumber!);
      const order = await Order.findOne({ orderNumber }).lean();
      if (!order) {
        throw new IntentOSError({
          kind: 'NOT_FOUND', message: `Order ${orderNumber} not found`,
          userMessage: `No order #${orderNumber} exists.`,
          details: { orderNumber }, suggestedStrategy: 'ask_user',
        });
      }
      payments = await Payment.find({ orderId: order._id }).sort({ initiatedAt: 1 }).lean();
    }

    const failed = [...payments].reverse().find((p) => p.status === 'failed');

    if (!failed) {
      return {
        orderNumber, diagnosed: false, failedPaymentRef: null, failureCode: null,
        headline: `No payment on order #${orderNumber} failed.`,
        explanation: `All ${payments.length} payment attempt(s) on this order completed without a gateway decline.`,
        category: 'none', categoryLabel: 'No failure', responsibleParty: '-',
        remediation: 'No action required.', retriable: false,
        amount: 0, method: '-', instrumentLabel: '-',
        recovered: false, recoveredPaymentRef: null, recoveryNote: '',
        timeline: [], failureEventId: null,
      };
    }

    const events = await GatewayEvent.find({ paymentId: failed._id }).sort({ occurredAt: 1 }).lean();
    const failureEvent = events.find((e) => e.type === 'payment.failed');
    const profile = failureProfile(failed.failureCode);

    const laterSuccess = payments.find(
      (p) => ['captured', 'partially_refunded', 'refunded'].includes(p.status) &&
             new Date(p.initiatedAt) > new Date(failed.initiatedAt),
    );

    const instrument = failed.instrumentLabel + (failed.instrumentLast4 ? ` ••${failed.instrumentLast4}` : '');
    const headline = profile
      ? `${CATEGORY_LABELS[profile.category]}: ${profile.message}`
      : `Payment ${failed.paymentRef} failed with code ${failed.failureCode ?? 'unknown'}.`;

    const explanation = [
      `Attempt ${failed.attemptCount} on order #${orderNumber} (${formatINR(failed.amount)} via ${failed.method}${instrument ? `, ${instrument}` : ''}) was declined.`,
      failureEvent
        ? `The gateway returned code ${failureEvent.code} at ${new Date(failureEvent.occurredAt).toISOString()}: "${failureEvent.message}".`
        : `The payment is marked failed but no gateway failure event was recorded.`,
      profile
        ? `This is a ${CATEGORY_LABELS[profile.category].toLowerCase()} — ${OWNER_LABELS[profile.owner].toLowerCase()} owns the fix.`
        : '',
      laterSuccess
        ? `The customer retried and payment ${laterSuccess.paymentRef} (${laterSuccess.method}) captured successfully, so the order was paid.`
        : `No later attempt on this order succeeded, so the order remains unpaid.`,
    ].filter(Boolean).join(' ');

    return {
      orderNumber,
      diagnosed: true,
      failedPaymentRef: failed.paymentRef,
      failureCode: failed.failureCode ?? null,
      headline,
      explanation,
      category: profile?.category ?? 'unknown',
      categoryLabel: profile ? CATEGORY_LABELS[profile.category] : 'Unknown',
      responsibleParty: profile ? OWNER_LABELS[profile.owner] : 'Unknown',
      remediation: profile?.remediation ?? 'No catalogued remediation for this failure code.',
      retriable: profile?.retriable ?? false,
      amount: failed.amount,
      method: failed.method,
      instrumentLabel: instrument,
      recovered: Boolean(laterSuccess),
      recoveredPaymentRef: laterSuccess?.paymentRef ?? null,
      recoveryNote: laterSuccess
        ? `Recovered by ${laterSuccess.paymentRef} via ${laterSuccess.method}.`
        : 'Not recovered.',
      timeline: events.map((e) => ({
        eventId: e.eventId, type: e.type, occurredAt: new Date(e.occurredAt).toISOString(),
        code: e.code, message: e.message, latencyMs: e.latencyMs,
        isFailurePoint: e.type === 'payment.failed',
        payload: (e.payload ?? {}) as Record<string, unknown>,
      })),
      failureEventId: failureEvent?.eventId ?? null,
    };
  },
  ui: {
    route: '/payments',
    directive: (_input, output) => {
      if (!output.diagnosed) {
        return { type: 'SHOW_NOTIFICATION' as const, level: 'info' as const, message: output.headline };
      }
      return [
        { type: 'NAVIGATE' as const, route: `/payments?payment=${output.failedPaymentRef}`, reason: 'Opening the failed payment' },
        { type: 'OPEN_DRAWER' as const, entity: 'payment' as const, entityId: output.failedPaymentRef!, tab: 'timeline' },
        { type: 'HIGHLIGHT' as const, target: `gateway-event-${output.failureEventId}`, label: 'Failure point', durationMs: 6000 },
        { type: 'SHOW_DIAGNOSIS' as const, title: `Why order #${output.orderNumber} failed`, payload: output },
      ];
    },
  },
  audit: {
    summarize: (input, output) =>
      output?.diagnosed
        ? `Diagnosed order #${output.orderNumber}: ${output.failureCode} on ${output.failedPaymentRef}.`
        : `Diagnosed order #${input.orderNumber ?? input.paymentRef}: no failure found.`,
  },
});

function periodLabel(from?: string, to?: string): string {
  if (!from && !to) return 'all time';
  const f = from ? new Date(from).toISOString().slice(0, 10) : '…';
  const t = to ? new Date(to).toISOString().slice(0, 10) : '…';
  return `${f} to ${t}`;
}

export { randomUUID };
