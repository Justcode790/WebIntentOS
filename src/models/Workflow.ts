import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';
import { SIDE_EFFECTS, STEP_STATES, WORKFLOW_STATES } from '@/types/domain';

const permissionDecisionSchema = new Schema(
  {
    stepId: { type: String, required: true },
    actionId: { type: String, required: true },
    decision: { type: String, enum: ['allow', 'deny', 'escalate'], required: true },
    requiredPermissions: { type: [String], default: [] },
    missingPermissions: { type: [String], default: [] },
    failedGuard: { type: String, default: '' },
    reason: { type: String, default: '' },
    decidedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const workflowStepSchema = new Schema(
  {
    id: { type: String, required: true },
    actionId: { type: String, required: true },
    actionVersion: { type: Number, default: 1 },
    title: { type: String, default: '' },
    rationale: { type: String, default: '' },
    sideEffect: { type: String, enum: SIDE_EFFECTS, required: true },
    dependsOn: { type: [String], default: [] },
    /** Args before binding resolution, bindings still as `{{...}}`. */
    rawArgs: { type: Schema.Types.Mixed, default: {} },
    /** Args after resolution. Redacted per the action's audit config. */
    resolvedArgs: { type: Schema.Types.Mixed, default: null },
    state: { type: String, enum: STEP_STATES, default: 'PENDING', index: true },
    attempt: { type: Number, default: 0 },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    durationMs: { type: Number, default: 0 },
    /** Kept server-side for binding resolution; never streamed wholesale. */
    output: { type: Schema.Types.Mixed, default: null },
    summary: { type: String, default: '' },
    verification: {
      type: new Schema(
        {
          passed: { type: Boolean, default: false },
          checks: {
            type: [
              new Schema(
                { name: String, passed: Boolean, detail: String },
                { _id: false },
              ),
            ],
            default: [],
          },
        },
        { _id: false },
      ),
      default: null,
    },
    error: { type: Schema.Types.Mixed, default: null },
    recoveryAttempts: {
      type: [
        new Schema(
          {
            strategy: { type: String, required: true },
            attempt: { type: Number, required: true },
            detail: { type: String, default: '' },
            succeeded: { type: Boolean, default: false },
            at: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    compensated: { type: Boolean, default: false },
  },
  { _id: false },
);

const workflowSchema = new Schema(
  {
    intentId: { type: Schema.Types.ObjectId, ref: 'Intent', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userRole: { type: String, required: true },
    goal: { type: String, required: true },
    rawText: { type: String, required: true },
    state: { type: String, enum: WORKFLOW_STATES, default: 'CREATED', index: true },
    steps: { type: [workflowStepSchema], default: [] },
    executionOrder: { type: [String], default: [] },
    maxSideEffect: { type: String, enum: SIDE_EFFECTS, default: 'read' },
    requiresConfirmation: { type: Boolean, default: false },
    confirmedAt: { type: Date, default: null },
    permissionDecisions: { type: [permissionDecisionSchema], default: [] },
    clarifications: { type: [Schema.Types.Mixed], default: [] },
    approvalRequestId: { type: Schema.Types.ObjectId, ref: 'ApprovalRequest', default: null },
    confidence: { type: Number, default: 0 },
    planner: {
      type: new Schema(
        { provider: String, model: String, latencyMs: Number, fellBackToMock: Boolean },
        { _id: false },
      ),
      default: {},
    },
    /** Replayable directive log, so a refreshed browser can catch up. */
    directives: { type: [Schema.Types.Mixed], default: [] },
    summary: { type: String, default: '' },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'workflows' },
);

workflowSchema.index({ userId: 1, createdAt: -1 });
workflowSchema.index({ state: 1, createdAt: -1 });

export type WorkflowDoc = InferSchemaType<typeof workflowSchema> & { _id: Types.ObjectId };
export const Workflow: Model<WorkflowDoc> =
  (models.Workflow as Model<WorkflowDoc>) || model<WorkflowDoc>('Workflow', workflowSchema);
