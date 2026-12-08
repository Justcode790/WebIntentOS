import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';
import { ORDER_STATUSES } from '@/types/domain';

const orderItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    sku: { type: String, required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    /** Human-facing reference used in natural language, e.g. "4471". */
    orderNumber: { type: String, required: true, unique: true, index: true },
    customerName: { type: String, required: true },
    /** Synthetic only. Masked in audit records. */
    customerEmail: { type: String, required: true },
    items: { type: [orderItemSchema], required: true, validate: (v: unknown[]) => v.length > 0 },
    subtotal: { type: Number, required: true, min: 0 },
    shipping: { type: Number, required: true, min: 0, default: 0 },
    tax: { type: Number, required: true, min: 0, default: 0 },
    total: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: ORDER_STATUSES, required: true, index: true },
    channel: { type: String, enum: ['web', 'mobile', 'marketplace'], default: 'web' },
    region: { type: String, default: 'IN' },
    placedAt: { type: Date, required: true, index: true },
    /** Running total of money returned. Guarded by atomic conditional updates. */
    refundedAmount: { type: Number, required: true, default: 0, min: 0 },
    notes: { type: String, default: '' },
  },
  { timestamps: true, collection: 'orders' },
);

orderSchema.index({ status: 1, placedAt: -1 });

export type OrderDoc = InferSchemaType<typeof orderSchema> & { _id: Types.ObjectId };
export const Order: Model<OrderDoc> =
  (models.Order as Model<OrderDoc>) || model<OrderDoc>('Order', orderSchema);
