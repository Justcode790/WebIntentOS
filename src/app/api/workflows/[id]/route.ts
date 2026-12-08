import { route } from '@/lib/api/handler';
import { Workflow } from '@/models';
import { getAction } from '@/lib/registry';
import { isObjectId } from '@/lib/db/ids';
import { IntentOSError } from '@/types/errors';

/**
 * A snapshot of a workflow, shaped like the console's own timeline.
 *
 * This is what lets a browser that was refreshed mid-execution rejoin: the
 * console rebuilds the plan and the step states from here, then resubscribes
 * to the SSE stream, which replays anything that happened in between. The
 * workflow itself never depended on the browser — it runs server-side.
 */
export const GET = route(
  async ({ principal, params }) => {
    if (!isObjectId(params.id)) {
      throw new IntentOSError({ kind: 'VALIDATION', message: 'Invalid workflow id' });
    }

    const workflow = await Workflow.findById(params.id).lean();
    if (!workflow) {
      throw new IntentOSError({
        kind: 'NOT_FOUND',
        message: 'Workflow not found',
        userMessage: 'That workflow no longer exists.',
      });
    }
    // A workflow is only visible to the user who created it.
    if (String(workflow.userId) !== principal.userId) {
      throw new IntentOSError({
        kind: 'PERMISSION_DENIED',
        message: 'Workflow belongs to another user',
        userMessage: 'You can only view workflows you created.',
      });
    }

    const decisions = new Map(workflow.permissionDecisions.map((d) => [d.stepId, d]));

    return {
      workflowId: String(workflow._id),
      goal: workflow.goal,
      state: workflow.state,
      summary: workflow.summary,
      maxSideEffect: workflow.maxSideEffect,
      requiresConfirmation: workflow.requiresConfirmation,
      confidence: workflow.confidence,
      planner: workflow.planner ?? {},
      needsApproval: Boolean(workflow.approvalRequestId),
      approvalRequestId: workflow.approvalRequestId ? String(workflow.approvalRequestId) : null,
      steps: workflow.steps.map((s) => {
        const d = decisions.get(s.id);
        return {
          id: s.id,
          actionId: s.actionId,
          title: s.title || getAction(s.actionId)?.title || s.actionId,
          rationale: s.rationale,
          sideEffect: s.sideEffect,
          dependsOn: s.dependsOn ?? [],
          args: (s.resolvedArgs ?? s.rawArgs ?? {}) as Record<string, unknown>,
          requiredPermissions: d?.requiredPermissions ?? [],
          decision: d?.decision ?? 'allow',
          decisionReason: d?.reason ?? '',
          bindings: [] as { argPath: string; sourceStepId: string; outputPath: string }[],
          state: s.state,
          attempt: s.attempt,
          durationMs: s.durationMs,
          summary: s.summary,
          verification: s.verification
            ? { passed: s.verification.passed, checks: s.verification.checks }
            : undefined,
          recoveries: (s.recoveryAttempts ?? []).map((r) => ({
            strategy: r.strategy, detail: r.detail, attempt: r.attempt,
          })),
        };
      }),
      /** Replayed by the console so the page it drove you to is restored. */
      directives: workflow.directives,
    };
  },
  { permissions: ['workflow:read'], rateLimit: { limit: 60, windowMs: 60_000 } },
);
