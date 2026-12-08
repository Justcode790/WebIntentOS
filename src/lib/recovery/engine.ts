import { Types } from 'mongoose';
import { connectDB } from '@/lib/db/connect';
import { ApprovalRequest, Workflow } from '@/models';
import type { CompiledStep } from '@/schemas/compiled';
import type { Principal } from '@/types/registry';
import type { IntentOSError } from '@/types/errors';
import type { RecoveryStrategy, Role } from '@/types/domain';
import { ROLES } from '@/types/domain';
import { publish } from '@/lib/executor/bus';

export interface RecoveryInput {
  error: IntentOSError;
  step: CompiledStep;
  attempt: number;
  maxAttempts: number;
  workflowId: string;
  principal: Principal;
  resolvedArgs?: Record<string, unknown>;
}

export interface RecoveryOutcome {
  strategy: RecoveryStrategy;
  detail: string;
  backoffMs?: number;
  repairedArgs?: Record<string, unknown>;
  approvalRequestId?: string;
}

const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Decides what to do about a failed step.
 *
 * The decision is made from the error's own taxonomy, not by string-matching a
 * message and not by asking an LLM. Two rules are absolute:
 *
 *   - A non-idempotent action is NEVER retried automatically, whatever the
 *     error says. Retrying a refund because the network looked flaky is how
 *     customers get paid twice.
 *   - Compensation is only attempted where the action defines a meaningful
 *     inverse; otherwise the workflow aborts and says so.
 */
export async function attemptRecovery(input: RecoveryInput): Promise<RecoveryOutcome> {
  const { error, step, attempt, maxAttempts } = input;
  const action = step.action;

  // --- Escalation: not a failure, a pause awaiting a human ---------------
  if (error.kind === 'APPROVAL_REQUIRED' || (error.kind === 'PERMISSION_DENIED' && error.details.escalation)) {
    const raw = error.details.escalation as
      | { permission: string; approverRoles: string[]; summary: string }
      | undefined;
    // The escalation travels through an error's `details` bag, so narrow the
    // approver roles back to the Role union before they reach the database.
    const escalation = raw
      ? { ...raw, approverRoles: raw.approverRoles.filter((r): r is Role => (ROLES as readonly string[]).includes(r)) }
      : undefined;

    if (escalation && input.principal.permissions.has('approval:request')) {
      const request = await createApprovalRequest(input, escalation);
      publish(input.workflowId, {
        type: 'approval.required',
        workflowId: input.workflowId,
        approvalRequestId: request,
        reason: error.userMessage,
        at: new Date().toISOString(),
      });
      return {
        strategy: 'request_approval',
        detail: `Raised approval request ${request} for ${escalation.approverRoles.join(' or ')}.`,
        approvalRequestId: request,
      };
    }

    // No escalation path: offer the permitted alternative instead.
    const alternative = error.details.alternative as
      | { description: string; actionId: string; args: Record<string, unknown> }
      | undefined;
    if (alternative) {
      publish(input.workflowId, {
        type: 'clarification.required',
        workflowId: input.workflowId,
        questions: [{ question: `${error.userMessage} ${alternative.description} Do that instead?`, options: ['Yes, do that', 'No, cancel'] }],
        at: new Date().toISOString(),
      });
      return { strategy: 'ask_user', detail: `Offered permitted alternative: ${alternative.description}` };
    }

    return { strategy: 'abort', detail: 'Denied with no escalation path and no permitted alternative.' };
  }

  // --- Hard rule: never auto-retry a non-idempotent operation -------------
  if (!action.idempotent && error.retryable) {
    return {
      strategy: 'abort',
      detail: `${action.id} is not idempotent, so an automatic retry was refused even though the error is retryable. A human must decide.`,
    };
  }

  // --- Transient, idempotent: retry with backoff --------------------------
  if (error.retryable && action.idempotent && attempt <= maxAttempts) {
    return {
      strategy: 'retry',
      detail: `Transient ${error.kind}; retrying (attempt ${attempt + 1} of ${maxAttempts + 1}).`,
      backoffMs: Math.min(2000, 250 * 2 ** (attempt - 1)),
    };
  }

  // --- Argument repair: deterministic coercions only ----------------------
  if (error.suggestedStrategy === 'repair_args' && input.resolvedArgs && attempt <= maxAttempts) {
    const repaired = repairArgs(input.resolvedArgs, step);
    if (repaired) {
      return { strategy: 'repair_args', detail: 'Coerced argument types and retried once.', repairedArgs: repaired };
    }
  }

  // --- Ambiguity or missing data: ask, do not guess -----------------------
  if (error.kind === 'NOT_FOUND' || error.kind === 'AMBIGUOUS_REFERENCE' || error.kind === 'PRECONDITION_FAILED') {
    publish(input.workflowId, {
      type: 'clarification.required',
      workflowId: input.workflowId,
      questions: [{ question: error.userMessage, options: [] }],
      at: new Date().toISOString(),
    });
    return { strategy: 'ask_user', detail: `Asked the user to clarify: ${error.userMessage}` };
  }

  if (error.kind === 'IDEMPOTENCY_REPLAY') {
    return { strategy: 'abort', detail: 'Operation already performed; stopping rather than repeating it.' };
  }

  if (error.suggestedStrategy === 'compensate' && action.compensate) {
    return { strategy: 'compensate', detail: 'Verification failed; the change will be undone.' };
  }

  if (error.suggestedStrategy === 'replan') {
    return { strategy: 'replan', detail: `Plan is not executable as written: ${error.message}` };
  }

  return { strategy: 'abort', detail: `Unrecoverable ${error.kind}: ${error.message}` };
}

/**
 * Deterministic repairs only: string/number coercion and trimming. There is
 * deliberately no LLM call here - letting a model rewrite the arguments of a
 * failed operation is how a 500-rupee refund becomes a 50,000-rupee one.
 */
function repairArgs(
  args: Record<string, unknown>,
  step: CompiledStep,
): Record<string, unknown> | null {
  const repaired: Record<string, unknown> = {};
  let changed = false;

  for (const [k, v] of Object.entries(args)) {
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (trimmed !== v) changed = true;
      const asNumber = Number(trimmed);
      if (trimmed !== '' && Number.isFinite(asNumber) && /^-?\d+(\.\d+)?$/.test(trimmed)) {
        const probe = step.action.input.safeParse({ ...args, [k]: asNumber });
        if (probe.success) {
          repaired[k] = asNumber;
          changed = true;
          continue;
        }
      }
      repaired[k] = trimmed;
      continue;
    }
    repaired[k] = v;
  }

  if (!changed) return null;
  return step.action.input.safeParse(repaired).success ? repaired : null;
}

async function createApprovalRequest(
  input: RecoveryInput,
  escalation: { permission: string; approverRoles: Role[]; summary: string },
): Promise<string> {
  await connectDB();

  // Reuse an open request for the same step rather than spamming approvers.
  const existing = await ApprovalRequest.findOne({
    workflowId: new Types.ObjectId(input.workflowId),
    stepId: input.step.id,
    status: 'pending',
  }).lean();
  if (existing) return String(existing._id);

  const doc = await ApprovalRequest.create({
    workflowId: new Types.ObjectId(input.workflowId),
    stepId: input.step.id,
    actionId: input.step.actionId,
    requestedByUserId: new Types.ObjectId(input.principal.userId),
    requestedByRole: input.principal.role,
    approverRoles: escalation.approverRoles,
    reason: input.error.userMessage,
    summary: escalation.summary,
    argsRedacted: input.resolvedArgs ?? input.step.rawArgs,
    status: 'pending',
    expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
  });

  await Workflow.updateOne(
    { _id: input.workflowId },
    { $set: { approvalRequestId: doc._id } },
  );

  return String(doc._id);
}
