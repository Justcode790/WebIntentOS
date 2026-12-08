import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';
import { GATEWAY_FAILURE_CODES, PAYMENT_METHODS, PAYMENT_STATUSES } from '@/types/domain';

const refundSchema = new Schema(
  {
    refundId: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    reason: { type: String, default: '' },
    /** Prevents a replayed workflow step from refunding twice. */
    idempotencyKey: { type: String, required: true },
    performedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    performedByRole: { type: String, required: true },
    approvalRequestId: { type: Schema.Types.ObjectId, ref: 'ApprovalRequest' },
    workflowId: { type: Schema.Types.ObjectId, ref: 'Workflow' },
    status: { type: String, enum: ['succeeded', 'reversed'], default: 'succeeded' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const paymentSchema = new Schema(
  {
    paymentRef: { type: String, required: true, unique: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true, index: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    method: { type: String, enum: PAYMENT_METHODS, required: true, index: true },
    /** Last 4 digits only. No PAN, no CVV, ever. */
    instrumentLast4: { type: String, default: '' },
    instrumentLabel: { type: String, default: '' },
    status: { type: String, enum: PAYMENT_STATUSES, required: true, index: true },
    gateway: { type: String, default: 'razorsim' },
    gatewayPaymentId: { type: String, required: true },
    failureCode: { type: String, enum: [...GATEWAY_FAILURE_CODES, null], default: null },
    failureMessage: { type: String, default: '' },
    attemptCount: { type: Number, default: 1, min: 1 },
    refundedAmount: { type: Number, default: 0, min: 0 },
    refunds: { type: [refundSchema], default: [] },
    initiatedAt: { type: Date, required: true, index: true },
    settledAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'payments' },
);

paymentSchema.index({ status: 1, initiatedAt: -1 });
/** Enforces refund idempotency at the storage layer, not just in code. */
paymentSchema.index(
  { 'refunds.idempotencyKey': 1 },
  { unique: true, sparse: true, name: 'uniq_refund_idempotency' },
);

export type PaymentDoc = InferSchemaType<typeof paymentSchema> & { _id: Types.ObjectId };
export const Payment: Model<PaymentDoc> =
  (models.Payment as Model<PaymentDoc>) || model<PaymentDoc>('Payment', paymentSchema);
