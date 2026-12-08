import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';

/** The raw user utterance plus what grounding and understanding made of it. */
const intentSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userRole: { type: String, required: true },
    rawText: { type: String, required: true, maxlength: 1000 },
    /** Page/selection context the client supplied; grounding uses it. */
    clientContext: { type: Schema.Types.Mixed, default: {} },
    structuredIntent: { type: Schema.Types.Mixed, default: null },
    groundedEntities: { type: Schema.Types.Mixed, default: {} },
    groundingNotes: { type: [String], default: [] },
    provider: { type: String, required: true },
    model: { type: String, default: '' },
    latencyMs: { type: Number, default: 0 },
    workflowId: { type: Schema.Types.ObjectId, ref: 'Workflow', index: true },
    status: {
      type: String,
      enum: ['grounded', 'planned', 'rejected', 'needs_clarification'],
      default: 'grounded',
      index: true,
    },
    rejectionReason: { type: String, default: '' },
  },
  { timestamps: true, collection: 'intents' },
);

export type IntentDoc = InferSchemaType<typeof intentSchema> & { _id: Types.ObjectId };
export const Intent: Model<IntentDoc> =
  (models.Intent as Model<IntentDoc>) || model<IntentDoc>('Intent', intentSchema);
