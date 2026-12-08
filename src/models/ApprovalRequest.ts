import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';
import { APPROVAL_STATUSES, ROLES } from '@/types/domain';

const approvalRequestSchema = new Schema(
  {
    workflowId: { type: Schema.Types.ObjectId, ref: 'Workflow', required: true, index: true },
    stepId: { type: String, required: true },
    actionId: { type: String, required: true },
    requestedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    requestedByRole: { type: String, required: true },
    /** Only these roles may decide. Enforced server-side. */
    approverRoles: { type: [String], enum: ROLES, required: true },
    reason: { type: String, required: true },
    summary: { type: String, required: true },
    /** Redacted copy of the args the approver is authorising. */
    argsRedacted: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: APPROVAL_STATUSES, default: 'pending', index: true },
    decidedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: '' },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true, collection: 'approvalRequests' },
);

export type ApprovalRequestDoc = InferSchemaType<typeof approvalRequestSchema> & {
  _id: Types.ObjectId;
};
export const ApprovalRequest: Model<ApprovalRequestDoc> =
  (models.ApprovalRequest as Model<ApprovalRequestDoc>) ||
  model<ApprovalRequestDoc>('ApprovalRequest', approvalRequestSchema);
