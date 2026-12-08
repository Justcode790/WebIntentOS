import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';
import { GATEWAY_EVENT_TYPES } from '@/types/domain';

const gatewayEventSchema = new Schema(
  {
    eventId: { type: String, required: true, unique: true, index: true },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment', required: true, index: true },
    paymentRef: { type: String, required: true, index: true },
    orderNumber: { type: String, required: true, index: true },
    type: { type: String, enum: GATEWAY_EVENT_TYPES, required: true, index: true },
    occurredAt: { type: Date, required: true, index: true },
    /** Gateway's own code, e.g. "51" for insufficient funds. */
    code: { type: String, default: '' },
    message: { type: String, default: '' },
    /** Sanitised gateway payload. No card data. */
    payload: { type: Schema.Types.Mixed, default: {} },
    latencyMs: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'gatewayEvents' },
);

gatewayEventSchema.index({ paymentId: 1, occurredAt: 1 });

export type GatewayEventDoc = InferSchemaType<typeof gatewayEventSchema> & {
  _id: Types.ObjectId;
};
export const GatewayEvent: Model<GatewayEventDoc> =
  (models.GatewayEvent as Model<GatewayEventDoc>) ||
  model<GatewayEventDoc>('GatewayEvent', gatewayEventSchema);
