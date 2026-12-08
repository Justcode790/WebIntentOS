import { Types } from 'mongoose';
import { connectDB } from '@/lib/db/connect';
import { Intent, Workflow } from '@/models';
import { groundIntent, type ClientContext } from '@/lib/grounding/entities';
import { getProvider } from '@/lib/ai';
import { compilePlan, summariseIssues } from '@/lib/compiler/compile';
import { authorizePlan, type AuthorizationResult } from '@/lib/permissions/engine';
import { describeActionsFor } from '@/lib/registry';
import { recordAuditEvent } from '@/lib/audit/engine';
import type { Principal } from '@/types/registry';
import type { CompiledPlan } from '@/schemas/compiled';
import type { Clarification } from '@/schemas/plan';

export interface PlanPreviewStep {
  id: string;
  actionId: string;
  title: string;
  rationale: string;
  sideEffect: 'read' | 'write' | 'destructive';
  dependsOn: string[];
  args: Record<string, unknown>;
  requiredPermissions: string[];
  decision: 'allow' | 'deny' | 'escalate';
  decisionReason: string;
  /** Bound args display as "from step s1" rather than a raw placeholder. */
  bindings: { argPath: string; sourceStepId: string; outputPath: string }[];
}

export type PlanOutcome =
  | {
      status: 'ready';
      workflowId: string;
      intentId: string;
      goal: string;
      steps: PlanPreviewStep[];
      maxSideEffect: 'read' | 'write' | 'destructive';
      requiresConfirmation: boolean;
      needsApproval: boolean;
      confidence: number;
      groundingNotes: string[];
      planner: { provider: string; model: string; latencyMs: number; fellBackToMock: boolean };
    }
  | {
      status: 'needs_clarification';
      intentId: string;
      questions: Clarification[];
      groundingNotes: string[];
      goal: string;
    }
  | {
      status: 'rejected';
      intentId: string;
      reason: string;
      issues: string[];
      groundingNotes: string[];
    };

export interface PlanIntentInput {
  rawText: string;
  principal: Principal;
  context?: ClientContext;
  now?: Date;
}

/**
 * Runs pipeline steps 1-6: ground, understand, plan, compile, authorise,
 * and persist a workflow in AWAITING_CONFIRMATION (or ready to auto-run).
 *
 * Nothing executes here. The returned preview is what the user confirms.
 */
export async function planIntent(input: PlanIntentInput): Promise<PlanOutcome> {
  await connectDB();
  const now = input.now ?? new Date();
  const { principal } = input;

  // ---- Step 1: grounding ------------------------------------------------
  const grounding = await groundIntent(input.rawText, input.context ?? {}, now);

  const intentDoc = await Intent.create({
    userId: new Types.ObjectId(principal.userId),
    userRole: principal.role,
    rawText: input.rawText,
    clientContext: input.context ?? {},
    groundedEntities: serialiseEntities(grounding.entities),
    groundingNotes: grounding.notes,
    provider: getProvider().name,
    model: getProvider().model,
    status: 'grounded',
  });
  const intentId = String(intentDoc._id);

  await recordAuditEvent({
    type: 'intent.received',
    summary: `Intent received: "${input.rawText}"`,
    userId: principal.userId, userRole: principal.role, intentId,
    payload: { route: input.context?.route ?? null },
  });
  await recordAuditEvent({
    type: 'intent.grounded',
    summary: `Grounded: ${grounding.notes.length ? grounding.notes.join(' ') : 'no references to resolve'}`,
    userId: principal.userId, userRole: principal.role, intentId,
    payload: { entities: serialiseEntities(grounding.entities) },
  });

  // Grounding could not resolve a reference: ask, never assume.
  if (grounding.clarifications.length > 0) {
    await Intent.updateOne({ _id: intentDoc._id }, { $set: { status: 'needs_clarification' } });
    return {
      status: 'needs_clarification',
      intentId,
      questions: grounding.clarifications.map((c) => ({ ...c, options: c.options })),
      groundingNotes: grounding.notes,
      goal: 'Resolve what the request refers to',
    };
  }

  // ---- Steps 2 & 3: understanding and planning ---------------------------
  const provider = getProvider();
  const catalogue = describeActionsFor(principal);
  const planned = await provider.generatePlan({
    rawText: input.rawText,
    entities: grounding.entities,
    catalogue,
    role: principal.role,
    now,
  });

  await Intent.updateOne(
    { _id: intentDoc._id },
    {
      $set: {
        structuredIntent: planned.intent,
        provider: planned.provider,
        model: planned.model,
        latencyMs: planned.latencyMs,
      },
    },
  );

  // Planner asked a question instead of producing steps.
  if (planned.plan.steps.length === 0 && planned.plan.clarifications.length > 0) {
    await Intent.updateOne({ _id: intentDoc._id }, { $set: { status: 'needs_clarification' } });
    await recordAuditEvent({
      type: 'plan.generated',
      summary: `Planner asked for clarification: ${planned.plan.clarifications[0]?.question ?? ''}`,
      userId: principal.userId, userRole: principal.role, intentId,
      payload: { confidence: planned.plan.confidence },
    });
    return {
      status: 'needs_clarification',
      intentId,
      questions: planned.plan.clarifications,
      groundingNotes: grounding.notes,
      goal: planned.plan.goal,
    };
  }

  await recordAuditEvent({
    type: 'plan.generated',
    summary: `Plan generated by ${planned.provider}: ${planned.plan.steps.length} step(s) — ${planned.plan.goal}`,
    userId: principal.userId, userRole: principal.role, intentId,
    payload: {
      provider: planned.provider, model: planned.model, confidence: planned.plan.confidence,
      actionIds: planned.plan.steps.map((s) => s.actionId),
      fellBackToMock: planned.fellBackToMock,
    },
  });

  // ---- Step 4: compile ---------------------------------------------------
  const compiled = compilePlan(planned.plan);
  if (!compiled.ok) {
    const reason = summariseIssues(compiled.issues);
    await Intent.updateOne({ _id: intentDoc._id }, { $set: { status: 'rejected', rejectionReason: reason } });
    await recordAuditEvent({
      type: 'plan.rejected',
      summary: `Plan rejected by the compiler: ${reason}`,
      userId: principal.userId, userRole: principal.role, intentId,
      payload: { issues: compiled.issues },
    });
    return {
      status: 'rejected',
      intentId,
      reason: 'The generated plan did not pass validation, so nothing was run.',
      issues: compiled.issues.map((i) => (i.stepId ? `[${i.stepId}] ${i.message}` : i.message)),
      groundingNotes: grounding.notes,
    };
  }

  await recordAuditEvent({
    type: 'plan.compiled',
    summary: `Plan compiled: ${compiled.plan.steps.length} step(s), execution order ${compiled.plan.executionOrder.join(' → ')}`,
    userId: principal.userId, userRole: principal.role, intentId,
    payload: { maxSideEffect: compiled.plan.maxSideEffect, warnings: compiled.warnings },
  });

  // ---- Step 5: permission engine -----------------------------------------
  const authorization: AuthorizationResult = await authorizePlan(compiled.plan, principal);

  for (const d of authorization.decisions) {
    await recordAuditEvent({
      type: d.decision === 'deny' ? 'permission.denied' : 'permission.evaluated',
      summary: `Plan-time authorisation for ${d.stepId} (${d.actionId}): ${d.decision} — ${d.reason}`,
      userId: principal.userId, userRole: principal.role, intentId,
      stepId: d.stepId, actionId: d.actionId,
      payload: {
        decision: d.decision, required: d.requiredPermissions,
        missing: d.missingPermissions, failedGuard: d.failedGuard ?? null,
        alternative: d.alternative ?? null,
      },
    });
  }

  // ---- Step 6: persist the workflow for preview ---------------------------
  const requiresConfirmation = compiled.plan.maxSideEffect !== 'read' || compiled.plan.confidence < 0.5;

  const workflow = await Workflow.create({
    intentId: intentDoc._id,
    userId: new Types.ObjectId(principal.userId),
    userRole: principal.role,
    goal: compiled.plan.goal,
    rawText: input.rawText,
    state: requiresConfirmation ? 'AWAITING_CONFIRMATION' : 'VALIDATING',
    steps: compiled.plan.steps.map((s) => ({
      id: s.id, actionId: s.actionId, actionVersion: s.action.version,
      title: s.action.title, rationale: s.rationale, sideEffect: s.sideEffect,
      dependsOn: s.dependsOn, rawArgs: s.rawArgs, state: 'PENDING',
    })),
    executionOrder: compiled.plan.executionOrder,
    maxSideEffect: compiled.plan.maxSideEffect,
    requiresConfirmation,
    permissionDecisions: authorization.decisions.map((d) => ({
      stepId: d.stepId, actionId: d.actionId, decision: d.decision,
      requiredPermissions: d.requiredPermissions, missingPermissions: d.missingPermissions,
      failedGuard: d.failedGuard ?? '', reason: d.reason,
    })),
    clarifications: compiled.plan.clarifications,
    confidence: compiled.plan.confidence,
    planner: {
      provider: planned.provider, model: planned.model,
      latencyMs: planned.latencyMs, fellBackToMock: planned.fellBackToMock,
    },
  });

  await Intent.updateOne(
    { _id: intentDoc._id },
    { $set: { status: 'planned', workflowId: workflow._id } },
  );

  return {
    status: 'ready',
    workflowId: String(workflow._id),
    intentId,
    goal: compiled.plan.goal,
    steps: buildPreview(compiled.plan, authorization),
    maxSideEffect: compiled.plan.maxSideEffect,
    requiresConfirmation,
    needsApproval: authorization.needsApproval,
    confidence: compiled.plan.confidence,
    groundingNotes: grounding.notes,
    planner: {
      provider: planned.provider, model: planned.model,
      latencyMs: planned.latencyMs, fellBackToMock: planned.fellBackToMock,
    },
  };
}

function buildPreview(plan: CompiledPlan, auth: AuthorizationResult): PlanPreviewStep[] {
  const byStep = new Map(auth.decisions.map((d) => [d.stepId, d]));
  return plan.steps.map((s) => {
    const d = byStep.get(s.id);
    return {
      id: s.id,
      actionId: s.actionId,
      title: s.action.title,
      rationale: s.rationale,
      sideEffect: s.sideEffect,
      dependsOn: s.dependsOn,
      args: s.rawArgs,
      requiredPermissions: s.requiredPermissions,
      decision: d?.decision ?? 'allow',
      decisionReason: d?.reason ?? '',
      bindings: s.bindings,
    };
  });
}

function serialiseEntities(e: Awaited<ReturnType<typeof groundIntent>>['entities']) {
  return {
    ...e,
    timeRange: e.timeRange
      ? { from: e.timeRange.from.toISOString(), to: e.timeRange.to.toISOString(), label: e.timeRange.label }
      : null,
  };
}
