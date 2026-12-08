import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';

export const AUDIT_EVENT_TYPES = [
  'intent.received',
  'intent.grounded',
  'plan.generated',
  'plan.compiled',
  'plan.rejected',
  'permission.evaluated',
  'permission.denied',
  'approval.requested',
  'approval.decided',
  'workflow.confirmed',
  'workflow.started',
  'action.started',
  'action.succeeded',
  'action.failed',
  'verification.passed',
  'verification.failed',
  'recovery.attempted',
  'compensation.executed',
  'workflow.completed',
  'workflow.failed',
  'workflow.cancelled',
] as const;
export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

/**
 * Append-only, hash-chained. `sequence` is a global monotonic counter so the
 * verifier can detect deletion as well as mutation.
 */
const auditEventSchema = new Schema(
  {
    sequence: { type: Number, required: true, unique: true, index: true },
    type: { type: String, enum: AUDIT_EVENT_TYPES, required: true, index: true },
    at: { type: Date, required: true, default: Date.now, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    userRole: { type: String, default: '' },
    workflowId: { type: Schema.Types.ObjectId, ref: 'Workflow', index: true },
    intentId: { type: Schema.Types.ObjectId, ref: 'Intent' },
    stepId: { type: String, default: '' },
    actionId: { type: String, default: '' },
    summary: { type: String, required: true },
    /** Redacted before write. Part of the hash preimage. */
    payload: { type: Schema.Types.Mixed, default: {} },
    previousHash: { type: String, required: true },
    hash: { type: String, required: true, index: true },
  },
  {
    collection: 'auditEvents',
    timestamps: false,
    // `minimize` would strip empty objects from the payload, so the stored
    // document would no longer match the bytes that were hashed.
    minimize: false,
  },
);

auditEventSchema.index({ workflowId: 1, sequence: 1 });

export type AuditEventDoc = InferSchemaType<typeof auditEventSchema> & {
  _id: Types.ObjectId;
};
export const AuditEvent: Model<AuditEventDoc> =
  (models.AuditEvent as Model<AuditEventDoc>) ||
  model<AuditEventDoc>('AuditEvent', auditEventSchema);
