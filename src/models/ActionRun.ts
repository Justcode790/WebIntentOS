import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';
import { STEP_STATES } from '@/types/domain';

/**
 * One row per attempted execution of a registered action. Separate from the
 * workflow document so a retry history is preserved even when the workflow's
 * embedded step is overwritten by its latest attempt.
 */
const actionRunSchema = new Schema(
  {
    workflowId: { type: Schema.Types.ObjectId, ref: 'Workflow', required: true, index: true },
    stepId: { type: String, required: true },
    actionId: { type: String, required: true, index: true },
    actionVersion: { type: Number, default: 1 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userRole: { type: String, required: true },
    attempt: { type: Number, required: true, default: 1 },
    idempotencyKey: { type: String, required: true, index: true },
    state: { type: String, enum: STEP_STATES, required: true },
    argsRedacted: { type: Schema.Types.Mixed, default: {} },
    outputSummary: { type: String, default: '' },
    verificationPassed: { type: Boolean, default: null },
    verificationChecks: { type: [Schema.Types.Mixed], default: [] },
    error: { type: Schema.Types.Mixed, default: null },
    durationMs: { type: Number, default: 0 },
    dryRun: { type: Boolean, default: false },
    startedAt: { type: Date, default: Date.now },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'actionRuns' },
);

actionRunSchema.index({ workflowId: 1, stepId: 1, attempt: 1 });

export type ActionRunDoc = InferSchemaType<typeof actionRunSchema> & { _id: Types.ObjectId };
export const ActionRun: Model<ActionRunDoc> =
  (models.ActionRun as Model<ActionRunDoc>) || model<ActionRunDoc>('ActionRun', actionRunSchema);
