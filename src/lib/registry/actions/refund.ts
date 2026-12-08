import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { defineAction } from '../define';
import { outputMatchesSchema, predicate, pass, fail } from '../predicates';
import { connectDB } from '@/lib/db/connect';
import { GatewayEvent, Order, Payment } from '@/models';
import { IntentOSError } from '@/types/errors';
import { normaliseOrderNumber } from './order';
import { refundWithinLimitGuard } from '@/lib/permissions/guards';
import { formatINR } from '@/lib/utils';

const refundInput = z.object({
  orderNumber: z.string().min(1).max(32).describe('Order number to refund against'),
  amount: z.number().positive().max(10_000_000).describe('Refund amount in rupees'),
  reason: z.string().min(1).max(300).default('Customer request'),
});

const refundOutput = z.object({
  refundId: z.string(),
  paymentRef: z.string(),
  orderNumber: z.string(),
  amount: z.number(),
  /** Payment-level totals AFTER the refund. */
  totalRefunded: z.number(),
  remainingRefundable: z.number(),
  paymentStatus: z.string(),
  orderStatus: z.string(),
  replayed: z.boolean(),
  message: z.string(),
});

/**
 * The only action in the system that moves money.
 *
 * Safety properties, in order of importance:
 *  1. Authorisation is re-checked by the executor immediately before this runs,
 *     with fully resolved arguments (see assertStepAuthorized).
 *  2. The ABAC guard escalates over-limit refunds to an approval instead of
 *     silently failing, and offers the largest permitted partial as an alternative.
 *  3. The write is a single atomic conditional update. Two concurrent refunds
 *     cannot both consume the same remaining refundable balance, because the
 *     $expr filter is evaluated by the server as part of the update.
 *  4. The idempotency key is part of that filter, so a replayed workflow step
 *     is detected rather than duplicated.
 *  5. `idempotent: false` and `maxRetries: 0` keep the recovery engine from
 *     ever retrying this automatically.
 */
export const paymentRefund = defineAction({
  id: 'payment.refund',
  version: 1,
  title: 'Refund a payment',
  description:
    'Issue a refund of a specific amount against the captured payment on an order. Only works where a payment was actually captured, and never refunds more than the remaining refundable balance. Refunds above the requesting user\'s limit require manager approval.',
  examples: ['refund 12400 for this order', 'refund order 4471 in full'],
  sideEffect: 'destructive',
  input: refundInput,
  output: refundOutput,
  permissions: ['payment:refund'],
  guards: [refundWithinLimitGuard],
  idempotent: false,
  maxRetries: 0,

  preconditions: [
    predicate<z.infer<typeof refundInput>>(
      'captured_payment_exists',
      'The order has a captured payment that can be refunded.',
      async ({ input }) => {
        await connectDB();
        const payment = await findRefundablePayment(input.orderNumber);
        return payment
          ? pass(`Payment ${payment.paymentRef} is refundable.`)
          : fail(`Order #${normaliseOrderNumber(input.orderNumber)} has no captured payment to refund.`);
      },
    ),
    predicate<z.infer<typeof refundInput>>(
      'amount_within_refundable_balance',
      'The requested amount does not exceed what is left to refund.',
      async ({ input }) => {
        await connectDB();
        const payment = await findRefundablePayment(input.orderNumber);
        if (!payment) return fail('No refundable payment.');
        const remaining = payment.amount - payment.refundedAmount;
        return input.amount <= remaining
          ? pass(`${formatINR(input.amount)} is within the remaining ${formatINR(remaining)}.`)
          : fail(
              `${formatINR(input.amount)} exceeds the remaining refundable balance of ${formatINR(remaining)}.`,
            );
      },
    ),
  ],

  postconditions: [
    outputMatchesSchema(refundOutput),
    /**
     * The real state verification: re-read the payment from the database and
     * prove the refund is actually recorded there. The action's return value is
     * never taken as evidence that the write happened.
     */
    predicate<z.infer<typeof refundInput>, z.infer<typeof refundOutput>>(
      'refund_persisted_in_database',
      'Re-reading the payment shows the refund recorded with the expected amount.',
      async ({ output }) => {
        if (!output) return fail('No output produced.');
        await connectDB();
        const payment = await Payment.findOne({ paymentRef: output.paymentRef }).lean();
        if (!payment) return fail(`Payment ${output.paymentRef} disappeared after the write.`);

        const entry = payment.refunds.find((r) => r.refundId === output.refundId);
        if (!entry) return fail(`Refund ${output.refundId} is not present on the payment document.`);
        if (entry.amount !== output.amount) {
          return fail(`Stored refund is ${entry.amount}, expected ${output.amount}.`);
        }
        if (payment.refundedAmount !== output.totalRefunded) {
          return fail(
            `Payment refundedAmount is ${payment.refundedAmount}, expected ${output.totalRefunded}.`,
          );
        }
        return pass(
          `Verified: ${formatINR(entry.amount)} recorded on ${output.paymentRef}; total refunded now ${formatINR(payment.refundedAmount)}.`,
        );
      },
    ),
    /** Verify the order aggregate was kept consistent with the payment. */
    predicate<z.infer<typeof refundInput>, z.infer<typeof refundOutput>>(
      'order_totals_consistent',
      'The order\'s refunded total matches the sum of its payment refunds.',
      async ({ output }) => {
        if (!output) return fail('No output produced.');
        await connectDB();
        const order = await Order.findOne({ orderNumber: output.orderNumber }).lean();
        if (!order) return fail('Order disappeared after the write.');
        const payments = await Payment.find({ orderId: order._id }).lean();
        const sum = payments.reduce((s, p) => s + p.refundedAmount, 0);
        return order.refundedAmount === sum
          ? pass(`Order refunded total ${formatINR(sum)} matches its payments.`)
          : fail(`Order says ${order.refundedAmount} but payments sum to ${sum}.`);
      },
    ),
  ],

  async execute(input, context) {
    await connectDB();
    const orderNumber = normaliseOrderNumber(input.orderNumber);
    const amount = Math.round(input.amount * 100) / 100;

    const payment = await findRefundablePayment(orderNumber);
    if (!payment) {
      throw new IntentOSError({
        kind: 'PRECONDITION_FAILED',
        message: `No captured payment on order ${orderNumber}`,
        userMessage: `Order #${orderNumber} has no captured payment, so there is nothing to refund.`,
        details: { orderNumber },
        suggestedStrategy: 'ask_user',
      });
    }

    // --- Replay detection: has this exact step already refunded? ---
    const existing = payment.refunds.find((r) => r.idempotencyKey === context.idempotencyKey);
    if (existing) {
      context.log('Idempotency key already present — returning the original result without re-charging.', {
        refundId: existing.refundId,
      });
      const order = await Order.findOne({ orderNumber }).lean();
      return {
        refundId: existing.refundId,
        paymentRef: payment.paymentRef,
        orderNumber,
        amount: existing.amount,
        totalRefunded: payment.refundedAmount,
        remainingRefundable: payment.amount - payment.refundedAmount,
        paymentStatus: payment.status,
        orderStatus: order?.status ?? 'unknown',
        replayed: true,
        message: `This refund was already issued (${existing.refundId}). No second refund was created.`,
      };
    }

    if (context.dryRun) {
      return {
        refundId: 'dry-run', paymentRef: payment.paymentRef, orderNumber, amount,
        totalRefunded: payment.refundedAmount + amount,
        remainingRefundable: payment.amount - payment.refundedAmount - amount,
        paymentStatus: 'simulated', orderStatus: 'simulated', replayed: false,
        message: 'Dry run — no money moved.',
      };
    }

    const refundId = `rfnd_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const refundDoc = {
      refundId,
      amount,
      reason: input.reason,
      idempotencyKey: context.idempotencyKey,
      performedByUserId: new Types.ObjectId(context.principal.userId),
      performedByRole: context.principal.role,
      // Present when a guard escalated this refund and an approver granted it.
      approvalRequestId: context.approvalRequestId
        ? new Types.ObjectId(context.approvalRequestId)
        : undefined,
      workflowId: new Types.ObjectId(context.workflowId),
      status: 'succeeded' as const,
      createdAt: context.now,
    };

    /**
     * Atomic conditional update. The $expr filter is evaluated server-side
     * against the document's *current* values, so a concurrent refund that
     * consumed the balance first will cause this update to match nothing
     * rather than overdraw.
     */
    const updated = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        status: { $in: ['captured', 'partially_refunded'] },
        'refunds.idempotencyKey': { $ne: context.idempotencyKey },
        $expr: { $lte: [{ $add: ['$refundedAmount', amount] }, '$amount'] },
      },
      [
        {
          $set: {
            refundedAmount: { $add: ['$refundedAmount', amount] },
            refunds: { $concatArrays: ['$refunds', [refundDoc]] },
          },
        },
        {
          $set: {
            status: {
              $cond: [{ $gte: ['$refundedAmount', '$amount'] }, 'refunded', 'partially_refunded'],
            },
          },
        },
      ],
      // Mongoose 9 requires an explicit opt-in for aggregation-pipeline updates.
      { returnDocument: 'after', updatePipeline: true },
    ).lean();

    if (!updated) {
      // Work out which guard rejected it so the user gets a real reason.
      const fresh = await Payment.findById(payment._id).lean();
      const remaining = fresh ? fresh.amount - fresh.refundedAmount : 0;
      if (fresh?.refunds.some((r) => r.idempotencyKey === context.idempotencyKey)) {
        throw new IntentOSError({
          kind: 'IDEMPOTENCY_REPLAY',
          message: 'Refund already applied under this idempotency key',
          userMessage: 'This refund has already been issued.',
          suggestedStrategy: 'abort',
        });
      }
      throw new IntentOSError({
        kind: 'CONFLICT',
        message: `Refund of ${amount} would exceed remaining balance ${remaining}`,
        userMessage:
          `The refund could not be applied — only ${formatINR(remaining)} is still refundable on this payment. ` +
          'Another refund may have been issued at the same time.',
        details: { remaining, requested: amount },
        retryable: false,
        suggestedStrategy: 'ask_user',
      });
    }

    // Keep the order aggregate consistent. Separate document, so it is a second
    // atomic update rather than a transaction (standalone mongod has no
    // replica set); the `order_totals_consistent` postcondition proves it landed.
    const orderTotals = await Payment.aggregate<{ _id: null; sum: number }>([
      { $match: { orderId: updated.orderId } },
      { $group: { _id: null, sum: { $sum: '$refundedAmount' } } },
    ]);
    const totalOnOrder = orderTotals[0]?.sum ?? amount;
    const order = await Order.findOneAndUpdate(
      { _id: updated.orderId },
      [
        { $set: { refundedAmount: totalOnOrder } },
        {
          $set: {
            status: {
              $cond: [{ $gte: [totalOnOrder, '$total'] }, 'refunded', 'partially_refunded'],
            },
          },
        },
      ],
      { returnDocument: 'after', updatePipeline: true },
    ).lean();

    await GatewayEvent.create({
      eventId: `evt_rfnd_${refundId}`,
      paymentId: updated._id,
      paymentRef: updated.paymentRef,
      orderNumber,
      type: 'payment.refund.succeeded',
      occurredAt: context.now,
      code: '00',
      message: `Refund of ${formatINR(amount)} processed`,
      payload: {
        refundId, amount, reason: input.reason,
        initiatedBy: context.principal.role, workflowId: context.workflowId,
      },
      latencyMs: 0,
    });

    context.log(`Refunded ${formatINR(amount)} on ${updated.paymentRef}`, { refundId });

    return {
      refundId,
      paymentRef: updated.paymentRef,
      orderNumber,
      amount,
      totalRefunded: updated.refundedAmount,
      remainingRefundable: updated.amount - updated.refundedAmount,
      paymentStatus: updated.status,
      orderStatus: order?.status ?? 'unknown',
      replayed: false,
      message: `Refunded ${formatINR(amount)} against ${updated.paymentRef}. ${formatINR(
        updated.amount - updated.refundedAmount,
      )} remains refundable.`,
    };
  },

  /**
   * Compensation, not rollback. The refund row is preserved and marked
   * `reversed` so the audit trail still shows that money moved and was then
   * returned - a true delete would hide a real financial event.
   */
  async compensate(input, output, context) {
    if (output.replayed || output.refundId === 'dry-run') return;
    await connectDB();

    const reverted = await Payment.findOneAndUpdate(
      { paymentRef: output.paymentRef, 'refunds.refundId': output.refundId, 'refunds.status': 'succeeded' },
      {
        $inc: { refundedAmount: -output.amount },
        $set: { 'refunds.$.status': 'reversed' },
      },
      { returnDocument: 'after' },
    ).lean();

    if (!reverted) {
      context.log('Compensation found nothing to reverse; refund may already be reversed.');
      return;
    }

    await Payment.updateOne(
      { _id: reverted._id },
      [{ $set: { status: { $cond: [{ $gt: ['$refundedAmount', 0] }, 'partially_refunded', 'captured'] } } }],
      { updatePipeline: true },
    );

    const totals = await Payment.aggregate<{ _id: null; sum: number }>([
      { $match: { orderId: reverted.orderId } },
      { $group: { _id: null, sum: { $sum: '$refundedAmount' } } },
    ]);
    const sum = totals[0]?.sum ?? 0;
    await Order.updateOne(
      { _id: reverted.orderId },
      [
        { $set: { refundedAmount: sum } },
        {
          $set: {
            status: {
              $cond: [
                { $gte: [sum, '$total'] },
                'refunded',
                { $cond: [{ $gt: [sum, 0] }, 'partially_refunded', 'delivered'] },
              ],
            },
          },
        },
      ],
      { updatePipeline: true },
    );

    await GatewayEvent.create({
      eventId: `evt_rvrs_${output.refundId}`,
      paymentId: reverted._id,
      paymentRef: reverted.paymentRef,
      orderNumber: output.orderNumber,
      type: 'payment.refund.initiated',
      occurredAt: new Date(),
      code: 'REVERSED',
      message: `Refund ${output.refundId} reversed by compensation`,
      payload: { refundId: output.refundId, amount: output.amount, workflowId: context.workflowId },
      latencyMs: 0,
    });

    context.log(`Compensated refund ${output.refundId} on ${output.paymentRef}`);
  },

  ui: {
    route: '/payments',
    directive: (_input, output) => [
      { type: 'NAVIGATE' as const, route: `/payments?payment=${output.paymentRef}`, reason: 'Showing the refunded payment' },
      { type: 'OPEN_DRAWER' as const, entity: 'payment' as const, entityId: output.paymentRef, tab: 'refunds' },
      { type: 'HIGHLIGHT' as const, target: `refund-${output.refundId}`, label: 'New refund', durationMs: 6000 },
      {
        type: 'SHOW_NOTIFICATION' as const,
        level: output.replayed ? ('warning' as const) : ('success' as const),
        message: output.message,
      },
    ],
  },

  audit: {
    summarize: (input, output) =>
      output
        ? `Refunded ${formatINR(output.amount)} on ${output.paymentRef} (order #${output.orderNumber}); total refunded ${formatINR(output.totalRefunded)}.`
        : `Attempted refund of ${formatINR(input.amount)} on order #${input.orderNumber}.`,
  },
});

async function findRefundablePayment(orderNumberRaw: string) {
  const orderNumber = normaliseOrderNumber(orderNumberRaw);
  const order = await Order.findOne({ orderNumber }).lean();
  if (!order) return null;
  return Payment.findOne({
    orderId: order._id,
    status: { $in: ['captured', 'partially_refunded'] },
  })
    .sort({ initiatedAt: -1 })
    .lean();
}
