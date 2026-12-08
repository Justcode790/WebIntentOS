import type { CompiledPlan, CompiledStep } from '@/schemas/compiled';
import type { Permission, Role } from '@/types/domain';
import type { Guard, GuardOutcome, Principal } from '@/types/registry';
import { IntentOSError } from '@/types/errors';
import { PERMISSION_LABELS } from './matrix';

export type Decision = 'allow' | 'deny' | 'escalate';

export interface StepDecision {
  stepId: string;
  actionId: string;
  decision: Decision;
  requiredPermissions: Permission[];
  missingPermissions: Permission[];
  failedGuard?: string;
  reason: string;
  escalation?: {
    permission: Permission;
    approverRoles: Role[];
    summary: string;
  };
  alternative?: { description: string; actionId: string; args: Record<string, unknown> };
}

export interface AuthorizationResult {
  /** True only if every step is `allow`. */
  allowed: boolean;
  /** True if nothing is outright denied but something needs approval. */
  needsApproval: boolean;
  decisions: StepDecision[];
  deniedSteps: StepDecision[];
  escalatedSteps: StepDecision[];
}

function missing(principal: Principal, required: readonly Permission[]): Permission[] {
  return required.filter((p) => !principal.permissions.has(p));
}

/**
 * Evaluates one step. RBAC first (cheap, no I/O), then ABAC guards against the
 * resolved arguments. Guards may deny outright, escalate to an approval, or
 * offer a permitted alternative.
 */
export async function authorizeStep(
  step: Pick<CompiledStep, 'id' | 'actionId' | 'action' | 'requiredPermissions'>,
  resolvedArgs: unknown,
  principal: Principal,
): Promise<StepDecision> {
  const required = step.requiredPermissions;
  const missingPerms = missing(principal, required);

  if (missingPerms.length > 0) {
    return {
      stepId: step.id,
      actionId: step.actionId,
      decision: 'deny',
      requiredPermissions: [...required],
      missingPermissions: missingPerms,
      reason:
        `Role ${principal.role} lacks: ` +
        missingPerms.map((p) => PERMISSION_LABELS[p] ?? p).join(', '),
    };
  }

  const guards = (step.action.guards ?? []) as Guard<unknown>[];
  for (const guard of guards) {
    let outcome: GuardOutcome;
    try {
      outcome = await guard.evaluate(resolvedArgs, principal);
    } catch (err) {
      // A guard that cannot evaluate must fail closed.
      return {
        stepId: step.id,
        actionId: step.actionId,
        decision: 'deny',
        requiredPermissions: [...required],
        missingPermissions: [],
        failedGuard: guard.name,
        reason: `Guard "${guard.name}" could not be evaluated, so the operation was blocked. ${
          err instanceof Error ? err.message : ''
        }`.trim(),
      };
    }

    if (!outcome.allowed) {
      const canEscalate =
        outcome.escalation !== undefined &&
        principal.permissions.has('approval:request');

      return {
        stepId: step.id,
        actionId: step.actionId,
        decision: canEscalate ? 'escalate' : 'deny',
        requiredPermissions: [...required],
        missingPermissions: [],
        failedGuard: guard.name,
        reason: outcome.reason,
        escalation: outcome.escalation,
        alternative: outcome.alternative,
      };
    }
  }

  return {
    stepId: step.id,
    actionId: step.actionId,
    decision: 'allow',
    requiredPermissions: [...required],
    missingPermissions: [],
    reason: 'All required permissions held and all guards passed.',
  };
}

/**
 * Plan-time authorization: evaluates every step before anything executes.
 * Arguments that depend on an upstream step's output cannot be fully known
 * here, so guards receive the raw args and the executor re-checks with the
 * resolved args immediately before execute(). Both checks must pass.
 */
export async function authorizePlan(
  plan: CompiledPlan,
  principal: Principal,
): Promise<AuthorizationResult> {
  const decisions: StepDecision[] = [];
  for (const step of plan.steps) {
    decisions.push(await authorizeStep(step, step.rawArgs, principal));
  }
  const deniedSteps = decisions.filter((d) => d.decision === 'deny');
  const escalatedSteps = decisions.filter((d) => d.decision === 'escalate');
  return {
    allowed: deniedSteps.length === 0 && escalatedSteps.length === 0,
    needsApproval: deniedSteps.length === 0 && escalatedSteps.length > 0,
    decisions,
    deniedSteps,
    escalatedSteps,
  };
}

/**
 * Run-time re-check. Called by the executor immediately before execute(), with
 * fully resolved arguments. Defence in depth: plan-time filtering and plan-time
 * authorization are both treated as advisory, never as the security boundary.
 */
export async function assertStepAuthorized(
  step: Pick<CompiledStep, 'id' | 'actionId' | 'action' | 'requiredPermissions'>,
  resolvedArgs: unknown,
  principal: Principal,
  opts: { approvalGranted?: boolean } = {},
): Promise<StepDecision> {
  const decision = await authorizeStep(step, resolvedArgs, principal);

  if (decision.decision === 'allow') return decision;

  // An escalated step may proceed only when a real, recorded approval exists.
  if (decision.decision === 'escalate' && opts.approvalGranted) return decision;

  throw new IntentOSError({
    kind: decision.decision === 'escalate' ? 'APPROVAL_REQUIRED' : 'PERMISSION_DENIED',
    message: `Step ${step.id} (${step.actionId}) not authorized: ${decision.reason}`,
    userMessage: decision.reason,
    details: {
      stepId: step.id,
      actionId: step.actionId,
      missingPermissions: decision.missingPermissions,
      failedGuard: decision.failedGuard ?? null,
      alternative: decision.alternative ?? null,
      escalation: decision.escalation ?? null,
    },
    suggestedStrategy: decision.decision === 'escalate' ? 'request_approval' : 'ask_user',
  });
}

/** Convenience check used inside action implementations. */
export function assertPermission(principal: Principal, permission: Permission): void {
  if (!principal.permissions.has(permission)) {
    throw new IntentOSError({
      kind: 'PERMISSION_DENIED',
      message: `Missing permission ${permission}`,
      userMessage: `Your role (${principal.role}) cannot: ${PERMISSION_LABELS[permission] ?? permission}.`,
      details: { permission },
    });
  }
}
