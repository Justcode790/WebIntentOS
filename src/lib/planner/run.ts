import { Types } from 'mongoose';
import { connectDB } from '@/lib/db/connect';
import { ApprovalRequest, Workflow } from '@/models';
import { compilePlan, summariseIssues } from '@/lib/compiler/compile';
import { executeWorkflow, setWorkflowState, type ExecutionSummary } from '@/lib/executor/engine';
import { recordAuditEvent } from '@/lib/audit/engine';
import { IntentOSError } from '@/types/errors';
import type { Principal } from '@/types/registry';

/**
 * Re-hydrates a persisted workflow and executes it.
 *
 * The plan is recompiled from the stored steps rather than trusted as-is:
 * the registry may have changed between planning and confirmation, and the
 * compiler is the only thing allowed to decide a plan is executable.
 */
export async function runWorkflow(opts: {
  workflowId: string;
  principal: Principal;
  dryRun?: boolean;
}): Promise<ExecutionSummary> {
  await connectDB();

  const workflow = await Workflow.findById(opts.workflowId).lean();
  if (!workflow) {
    throw new IntentOSError({
      kind: 'NOT_FOUND',
      message: `Workflow ${opts.workflowId} not found`,
      userMessage: 'That workflow no longer exists.',
    });
  }

  // A workflow belongs to the user who created it.
  if (String(workflow.userId) !== opts.principal.userId) {
    throw new IntentOSError({
      kind: 'PERMISSION_DENIED',
      message: 'Workflow belongs to another user',
      userMessage: 'You can only run workflows you created.',
    });
  }

  const terminal = ['COMPLETED', 'FAILED', 'CANCELLED', 'COMPENSATED'];
  if (terminal.includes(workflow.state)) {
    throw new IntentOSError({
      kind: 'CONFLICT',
      message: `Workflow is already ${workflow.state}`,
      userMessage: `This workflow has already finished (${workflow.state.toLowerCase()}).`,
    });
  }

  await setWorkflowState(opts.workflowId, 'VALIDATING', 'Recompiling the plan before execution');

  const recompiled = compilePlan({
    goal: workflow.goal,
    steps: workflow.steps.map((s) => ({
      id: s.id, actionId: s.actionId, args: s.rawArgs ?? {},
      dependsOn: s.dependsOn ?? [], rationale: s.rationale || 'Stored step',
    })),
    clarifications: [],
    confidence: workflow.confidence,
  });

  if (!recompiled.ok) {
    const reason = summariseIssues(recompiled.issues);
    await setWorkflowState(opts.workflowId, 'FAILED', `Plan no longer compiles: ${reason}`);
    await recordAuditEvent({
      type: 'plan.rejected',
      summary: `Stored plan failed recompilation at execution time: ${reason}`,
      userId: opts.principal.userId, userRole: opts.principal.role, workflowId: opts.workflowId,
      payload: { issues: recompiled.issues },
    });
    throw new IntentOSError({
      kind: 'PLAN_INVALID',
      message: reason,
      userMessage: 'This plan is no longer valid and was not run.',
      details: { issues: recompiled.issues },
    });
  }

  // Which escalated steps now have a granted approval?
  const approvals = await ApprovalRequest.find({
    workflowId: new Types.ObjectId(opts.workflowId),
    status: 'approved',
  }).lean();
  const approvedStepIds = new Map(approvals.map((a) => [a.stepId, String(a._id)] as const));

  await Workflow.updateOne({ _id: opts.workflowId }, { $set: { confirmedAt: new Date() } });
  await recordAuditEvent({
    type: 'workflow.confirmed',
    summary: `User confirmed execution of: ${workflow.goal}`,
    userId: opts.principal.userId, userRole: opts.principal.role, workflowId: opts.workflowId,
    payload: { approvedSteps: [...approvedStepIds.keys()], dryRun: Boolean(opts.dryRun) },
  });

  return executeWorkflow({
    workflowId: opts.workflowId,
    plan: recompiled.plan,
    principal: opts.principal,
    dryRun: opts.dryRun,
    approvedStepIds,
  });
}

/** Approve or reject an escalated step. Approvers may not approve themselves. */
export async function decideApproval(opts: {
  approvalRequestId: string;
  principal: Principal;
  decision: 'approved' | 'rejected';
  note?: string;
}): Promise<{ workflowId: string; status: string }> {
  await connectDB();

  const request = await ApprovalRequest.findById(opts.approvalRequestId).lean();
  if (!request) {
    throw new IntentOSError({ kind: 'NOT_FOUND', message: 'Approval request not found' });
  }
  if (request.status !== 'pending') {
    throw new IntentOSError({
      kind: 'CONFLICT',
      message: `Approval already ${request.status}`,
      userMessage: `This request was already ${request.status}.`,
    });
  }
  if (new Date(request.expiresAt) < new Date()) {
    await ApprovalRequest.updateOne({ _id: request._id }, { $set: { status: 'expired' } });
    throw new IntentOSError({
      kind: 'CONFLICT', message: 'Approval request expired',
      userMessage: 'This approval request has expired. Ask for it again.',
    });
  }

  // RBAC: only the designated approver roles may decide.
  if (!request.approverRoles.includes(opts.principal.role)) {
    throw new IntentOSError({
      kind: 'PERMISSION_DENIED',
      message: `Role ${opts.principal.role} is not an approver for this request`,
      userMessage: `Only a ${request.approverRoles.join(' or ')} can decide this request.`,
    });
  }
  if (!opts.principal.permissions.has('approval:decide')) {
    throw new IntentOSError({
      kind: 'PERMISSION_DENIED',
      message: 'Missing approval:decide',
      userMessage: 'Your role cannot approve elevated operations.',
    });
  }

  // Separation of duties: you cannot approve your own request.
  if (
    String(request.requestedByUserId) === opts.principal.userId &&
    !opts.principal.attributes.canApproveOwnRequests
  ) {
    throw new IntentOSError({
      kind: 'PERMISSION_DENIED',
      message: 'Self-approval refused',
      userMessage: 'You cannot approve your own request. Someone else must decide it.',
    });
  }

  // Atomic: two approvers clicking at once cannot both decide.
  const updated = await ApprovalRequest.findOneAndUpdate(
    { _id: request._id, status: 'pending' },
    {
      $set: {
        status: opts.decision,
        decidedByUserId: new Types.ObjectId(opts.principal.userId),
        decidedAt: new Date(),
        decisionNote: opts.note ?? '',
      },
    },
    { returnDocument: 'after' },
  ).lean();

  if (!updated) {
    throw new IntentOSError({
      kind: 'CONFLICT', message: 'Another approver decided first',
      userMessage: 'Someone else decided this request a moment ago.',
    });
  }

  await recordAuditEvent({
    type: 'approval.decided',
    summary: `${opts.principal.name} (${opts.principal.role}) ${opts.decision} the request: ${request.summary}`,
    userId: opts.principal.userId, userRole: opts.principal.role,
    workflowId: String(request.workflowId), stepId: request.stepId, actionId: request.actionId,
    payload: { decision: opts.decision, requestedByRole: request.requestedByRole, note: opts.note ?? '' },
  });

  const workflowId = String(request.workflowId);
  if (opts.decision === 'approved') {
    await setWorkflowState(workflowId, 'APPROVED', 'Approved — ready to resume');
  } else {
    await setWorkflowState(workflowId, 'CANCELLED', `Rejected by ${opts.principal.name}`);
    await recordAuditEvent({
      type: 'workflow.cancelled',
      summary: `Workflow cancelled: approval rejected.`,
      userId: opts.principal.userId, userRole: opts.principal.role, workflowId,
    });
  }

  return { workflowId, status: opts.decision };
}
