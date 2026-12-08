import { Types } from 'mongoose';
import { z } from 'zod';
import { connectDB } from '@/lib/db/connect';
import { ActionRun, ApprovalRequest, Workflow } from '@/models';
import { publish } from './bus';
import { resolveBindings } from '@/lib/compiler/bindings';
import { assertStepAuthorized } from '@/lib/permissions/engine';
import { recordAuditEvent } from '@/lib/audit/engine';
import { idempotencyKeyFor } from '@/lib/db/ids';
import { IntentOSError, toIntentOSError } from '@/types/errors';
import { uiDirectiveSchema, type UIDirective } from '@/types/ui-directive';
import type { CompiledPlan, CompiledStep } from '@/schemas/compiled';
import type { ExecutionContext, Principal, PredicateResult } from '@/types/registry';
import type { StepState, WorkflowState } from '@/types/domain';
import { attemptRecovery, type RecoveryOutcome } from '@/lib/recovery/engine';

export interface ExecuteOptions {
  workflowId: string;
  plan: CompiledPlan;
  principal: Principal;
  dryRun?: boolean;
  /** Step ids whose escalation has a recorded approval. */
  /** stepId → the id of the approval request that unblocked it. */
  approvedStepIds?: Map<string, string>;
  signal?: AbortSignal;
}

export interface ExecutionSummary {
  state: WorkflowState;
  summary: string;
  completedSteps: number;
  failedStepId: string | null;
  outputs: Map<string, unknown>;
}

interface StepRecord {
  step: CompiledStep;
  state: StepState;
  output?: unknown;
  resolvedArgs?: Record<string, unknown>;
  error?: IntentOSError;
  verification?: { passed: boolean; checks: { name: string; passed: boolean; detail?: string }[] };
  /** Every rung of the recovery ladder this step climbed, for the audit UI. */
  recoveryAttempts?: { strategy: string; attempt: number; detail: string; succeeded: boolean; at: Date }[];
  attempt: number;
  durationMs: number;
}

/**
 * The workflow execution engine.
 *
 * Executes the compiled DAG in topological order. For every step it:
 *   1. checks that its dependencies succeeded
 *   2. resolves `{{step.output.path}}` bindings from real upstream outputs
 *   3. re-validates the resolved arguments against the action's input schema
 *   4. RE-CHECKS AUTHORISATION with those resolved arguments
 *   5. evaluates preconditions against live system state
 *   6. executes the registered function
 *   7. validates the returned value against the action's output schema
 *   8. verifies postconditions by re-reading state - the return value alone
 *      is never accepted as proof the change happened
 *   9. emits the action's UI directives
 *  10. records an audit event and an ActionRun row
 *
 * On failure it hands control to the recovery engine, and if the workflow
 * cannot continue it compensates the steps that already succeeded, newest first.
 */
export async function executeWorkflow(opts: ExecuteOptions): Promise<ExecutionSummary> {
  const { workflowId, plan, principal } = opts;
  await connectDB();

  const outputs = new Map<string, unknown>();
  const records = new Map<string, StepRecord>();
  const succeeded: StepRecord[] = [];
  const directiveLog: { stepId: string; directive: UIDirective }[] = [];

  await setWorkflowState(workflowId, 'EXECUTING', 'Execution started');
  await Workflow.updateOne({ _id: workflowId }, { $set: { startedAt: new Date() } });
  await recordAuditEvent({
    type: 'workflow.started',
    summary: `Workflow started: ${plan.goal}`,
    userId: principal.userId, userRole: principal.role, workflowId,
    payload: { stepCount: plan.steps.length, maxSideEffect: plan.maxSideEffect, dryRun: Boolean(opts.dryRun) },
  });

  let failedStepId: string | null = null;

  for (const stepId of plan.executionOrder) {
    if (opts.signal?.aborted) {
      failedStepId = stepId;
      break;
    }

    const step = plan.steps.find((s) => s.id === stepId)!;

    // --- 1. dependencies ------------------------------------------------
    const blocked = step.dependsOn.find((d) => records.get(d)?.state !== 'SUCCEEDED');
    if (blocked) {
      const rec: StepRecord = { step, state: 'SKIPPED', attempt: 0, durationMs: 0 };
      records.set(stepId, rec);
      await persistStep(workflowId, rec);
      emitStepState(workflowId, rec, `Skipped: depends on ${blocked}, which did not succeed.`);
      continue;
    }

    const result = await runStepWithRecovery(step, {
      workflowId, principal, outputs, plan,
      dryRun: Boolean(opts.dryRun),
      approved: opts.approvedStepIds?.has(step.id) ?? false,
      approvalRequestId: opts.approvedStepIds?.get(step.id),
      signal: opts.signal,
      onDirective: (d) => directiveLog.push({ stepId: step.id, directive: d }),
    });

    records.set(stepId, result);
    await persistStep(workflowId, result);

    if (result.state === 'SUCCEEDED') {
      outputs.set(stepId, result.output);
      succeeded.push(result);
    } else {
      failedStepId = stepId;
      break;
    }
  }

  // --- Terminal state -----------------------------------------------------
  if (failedStepId) {
    const failed = records.get(failedStepId);
    const err = failed?.error;

    // Approval and clarification are pauses, not failures: the workflow waits.
    if (err?.kind === 'APPROVAL_REQUIRED' || failed?.state === 'WAITING_FOR_APPROVAL') {
      const summary = err?.userMessage ?? 'This step is waiting for an approver.';
      await setWorkflowState(workflowId, 'WAITING_FOR_APPROVAL', summary);
      await finishWorkflow(workflowId, 'WAITING_FOR_APPROVAL', summary, directiveLog);
      return { state: 'WAITING_FOR_APPROVAL', summary, completedSteps: succeeded.length, failedStepId, outputs };
    }

    // Compensate what already ran, newest first.
    if (succeeded.some((r) => r.step.sideEffect !== 'read')) {
      await setWorkflowState(workflowId, 'COMPENSATING', 'Undoing completed changes');
      await compensateAll(succeeded, { workflowId, principal, dryRun: Boolean(opts.dryRun) });
      await setWorkflowState(workflowId, 'COMPENSATED', 'Completed changes were undone');
    }

    const summary =
      err?.userMessage ?? `Step ${failedStepId} failed and the workflow was stopped.`;
    await setWorkflowState(workflowId, 'FAILED', summary);
    await recordAuditEvent({
      type: 'workflow.failed',
      summary: `Workflow failed at ${failedStepId}: ${err?.message ?? 'unknown error'}`,
      userId: principal.userId, userRole: principal.role, workflowId, stepId: failedStepId,
      payload: { kind: err?.kind, details: err?.details ?? {} },
    });
    await finishWorkflow(workflowId, 'FAILED', summary, directiveLog);
    return { state: 'FAILED', summary, completedSteps: succeeded.length, failedStepId, outputs };
  }

  const summary = buildSummary(plan, records);
  await setWorkflowState(workflowId, 'COMPLETED', summary);
  await recordAuditEvent({
    type: 'workflow.completed',
    summary: `Workflow completed: ${plan.goal}`,
    userId: principal.userId, userRole: principal.role, workflowId,
    payload: { steps: plan.steps.length, verified: true },
  });
  await finishWorkflow(workflowId, 'COMPLETED', summary, directiveLog);

  return { state: 'COMPLETED', summary, completedSteps: succeeded.length, failedStepId: null, outputs };
}

/* ------------------------------------------------------------------ */
/* One step, with the recovery ladder wrapped around it                */
/* ------------------------------------------------------------------ */

interface StepRunOpts {
  workflowId: string;
  principal: Principal;
  outputs: Map<string, unknown>;
  plan: CompiledPlan;
  dryRun: boolean;
  approved: boolean;
  approvalRequestId?: string;
  signal?: AbortSignal;
  onDirective: (d: UIDirective) => void;
}

async function runStepWithRecovery(step: CompiledStep, o: StepRunOpts): Promise<StepRecord> {
  const maxAttempts = 1 + (step.action.maxRetries ?? 0);
  let attempt = 0;
  let lastError: IntentOSError | undefined;
  let argOverride: Record<string, unknown> | undefined;
  const recoveryAttempts: NonNullable<StepRecord['recoveryAttempts']> = [];

  while (attempt < maxAttempts + 1) {
    attempt += 1;
    try {
      const ok = await runStepOnce(step, o, attempt, argOverride);
      // The step ran: whatever rung of the ladder got us here worked.
      const last = recoveryAttempts[recoveryAttempts.length - 1];
      if (last) last.succeeded = true;
      return { ...ok, recoveryAttempts };
    } catch (err) {
      lastError = toIntentOSError(err);

      const recovery: RecoveryOutcome = await attemptRecovery({
        error: lastError,
        step,
        attempt,
        maxAttempts,
        workflowId: o.workflowId,
        principal: o.principal,
        resolvedArgs: argOverride,
      });

      // Recorded as unsuccessful; flipped to true only if a later attempt of
      // this step actually returns. A retry that fails again stays false.
      recoveryAttempts.push({
        strategy: recovery.strategy,
        attempt,
        detail: recovery.detail,
        succeeded: false,
        at: new Date(),
      });
      publish(o.workflowId, {
        type: 'recovery.attempt',
        workflowId: o.workflowId,
        stepId: step.id,
        strategy: recovery.strategy,
        attempt,
        detail: recovery.detail,
        at: new Date().toISOString(),
      });
      await recordAuditEvent({
        type: 'recovery.attempted',
        summary: `Recovery for ${step.id} (${step.actionId}): ${recovery.strategy} — ${recovery.detail}`,
        userId: o.principal.userId, userRole: o.principal.role,
        workflowId: o.workflowId, stepId: step.id, actionId: step.actionId,
        payload: { strategy: recovery.strategy, attempt, errorKind: lastError.kind },
      });

      if (recovery.strategy === 'retry' && attempt <= maxAttempts) {
        await delay(recovery.backoffMs ?? 250 * attempt);
        continue;
      }
      if (recovery.strategy === 'repair_args' && recovery.repairedArgs && attempt <= maxAttempts) {
        argOverride = recovery.repairedArgs;
        continue;
      }
      break;
    }
  }

  return {
    step,
    // Waiting on a human is a pause, not a failure. Recording it as
    // WAITING_FOR_APPROVAL is what lets the owner resume the workflow once an
    // approver decides, instead of having to start it again from scratch.
    state: lastError?.kind === 'APPROVAL_REQUIRED' ? 'WAITING_FOR_APPROVAL' : 'FAILED',
    attempt,
    durationMs: 0,
    error: lastError,
    recoveryAttempts,
  };
}

async function runStepOnce(
  step: CompiledStep,
  o: StepRunOpts,
  attempt: number,
  argOverride?: Record<string, unknown>,
): Promise<StepRecord> {
  const started = Date.now();
  const action = step.action;

  emitStepState(o.workflowId, { step, state: 'RUNNING', attempt, durationMs: 0 });
  await recordAuditEvent({
    type: 'action.started',
    summary: `Started ${step.id}: ${action.title}`,
    userId: o.principal.userId, userRole: o.principal.role,
    workflowId: o.workflowId, stepId: step.id, actionId: action.id,
    payload: { attempt, sideEffect: action.sideEffect },
  });

  // --- 2 & 3. resolve bindings, re-validate arguments -------------------
  const merged = argOverride ?? resolveBindings(step.rawArgs, step.bindings, o.outputs);
  let input: unknown;
  try {
    input = action.input.parse(merged);
  } catch (err) {
    throw new IntentOSError({
      kind: 'VALIDATION',
      message: `Resolved arguments for ${step.id} failed ${action.id}'s input schema`,
      userMessage: 'The data passed between steps did not fit the next operation.',
      details: { issues: err instanceof z.ZodError ? err.issues : [] },
      suggestedStrategy: 'repair_args',
      cause: err,
    });
  }

  // --- 4. re-check authorisation with the RESOLVED arguments -------------
  const decision = await assertStepAuthorized(step, input, o.principal, { approvalGranted: o.approved });
  await recordAuditEvent({
    type: 'permission.evaluated',
    summary: `Runtime authorisation for ${step.id}: ${decision.decision} — ${decision.reason}`,
    userId: o.principal.userId, userRole: o.principal.role,
    workflowId: o.workflowId, stepId: step.id, actionId: action.id,
    payload: { decision: decision.decision, required: decision.requiredPermissions, approvalGranted: o.approved },
  });

  const idempotencyKey = idempotencyKeyFor(o.workflowId, step.id, action.id);
  const emitted: UIDirective[] = [];
  const logs: string[] = [];

  const context: ExecutionContext = {
    principal: o.principal,
    workflowId: o.workflowId,
    stepId: step.id,
    idempotencyKey,
    attempt,
    dryRun: o.dryRun,
    approvalRequestId: o.approvalRequestId,
    now: new Date(),
    emit: (d) => emitted.push(d),
    log: (m, data) => logs.push(data ? `${m} ${JSON.stringify(data)}` : m),
    signal: o.signal,
  };

  // --- 5. preconditions --------------------------------------------------
  for (const p of action.preconditions ?? []) {
    const r = await p.check({ input, context });
    if (!r.passed) {
      throw new IntentOSError({
        kind: 'PRECONDITION_FAILED',
        message: `Precondition "${p.name}" failed for ${step.id}: ${r.detail ?? ''}`,
        userMessage: r.detail ?? `The system was not ready for: ${action.title}.`,
        details: { precondition: p.name, stepId: step.id },
        suggestedStrategy: 'ask_user',
      });
    }
  }

  // --- 6 & 7. execute, validate output -----------------------------------
  const rawOutput = await action.execute(input, context);
  let output: unknown;
  try {
    output = action.output.parse(rawOutput);
  } catch (err) {
    throw new IntentOSError({
      kind: 'POSTCONDITION_FAILED',
      message: `${action.id} returned a value that does not match its own output schema`,
      userMessage: 'The operation returned an unexpected result and was not trusted.',
      details: { issues: err instanceof z.ZodError ? err.issues : [] },
      suggestedStrategy: 'compensate',
      cause: err,
    });
  }

  // --- 8. STATE VERIFICATION ---------------------------------------------
  emitStepState(o.workflowId, { step, state: 'VERIFYING', attempt, durationMs: Date.now() - started });
  const checks: { name: string; passed: boolean; detail?: string }[] = [];
  for (const p of action.postconditions) {
    const r: PredicateResult = await p.check({ input, output, context });
    checks.push({ name: p.name, passed: r.passed, detail: r.detail });
  }
  const verification = { passed: checks.every((c) => c.passed), checks };

  await recordAuditEvent({
    type: verification.passed ? 'verification.passed' : 'verification.failed',
    summary: verification.passed
      ? `Verified ${step.id}: ${checks.length} check(s) passed.`
      : `Verification FAILED for ${step.id}: ${checks.filter((c) => !c.passed).map((c) => c.name).join(', ')}`,
    userId: o.principal.userId, userRole: o.principal.role,
    workflowId: o.workflowId, stepId: step.id, actionId: action.id,
    payload: { checks },
  });

  if (!verification.passed) {
    const failedCheck = checks.find((c) => !c.passed)!;
    // The action claimed success but the world does not agree. Compensate it.
    if (action.compensate && !o.dryRun) {
      try {
        await action.compensate(input, output, context);
        await recordAuditEvent({
          type: 'compensation.executed',
          summary: `Compensated ${step.id} after failed verification.`,
          userId: o.principal.userId, userRole: o.principal.role,
          workflowId: o.workflowId, stepId: step.id, actionId: action.id,
        });
      } catch (err) {
        console.error('[executor] compensation after failed verification threw', err);
      }
    }
    throw new IntentOSError({
      kind: 'POSTCONDITION_FAILED',
      message: `Verification failed for ${step.id}: ${failedCheck.name} — ${failedCheck.detail ?? ''}`,
      userMessage: `The operation reported success but could not be verified: ${failedCheck.detail ?? failedCheck.name}`,
      details: { stepId: step.id, checks },
      suggestedStrategy: 'abort',
    });
  }

  // --- 9. UI directives ---------------------------------------------------
  const produced = action.ui?.directive ? action.ui.directive(input, output) : [];
  const directives = [...emitted, ...(Array.isArray(produced) ? produced : [produced])];
  for (const d of directives) {
    const parsed = uiDirectiveSchema.safeParse(d);
    if (!parsed.success) {
      console.warn(`[executor] ${action.id} produced an invalid UI directive; dropped.`, parsed.error.issues[0]);
      continue;
    }
    o.onDirective(parsed.data);
    publish(o.workflowId, {
      type: 'ui.directive',
      workflowId: o.workflowId,
      stepId: step.id,
      directive: parsed.data,
      at: new Date().toISOString(),
    });
  }

  const durationMs = Date.now() - started;
  const summary = action.audit.summarize(input, output);

  // --- 10. persistence and audit ------------------------------------------
  await ActionRun.create({
    workflowId: new Types.ObjectId(o.workflowId),
    stepId: step.id, actionId: action.id, actionVersion: action.version,
    userId: new Types.ObjectId(o.principal.userId), userRole: o.principal.role,
    attempt, idempotencyKey, state: 'SUCCEEDED',
    argsRedacted: redactArgs(input, action.audit.redactInputKeys),
    outputSummary: summary,
    verificationPassed: true, verificationChecks: checks,
    durationMs, dryRun: o.dryRun,
    startedAt: new Date(started), finishedAt: new Date(),
  });
  await recordAuditEvent({
    type: 'action.succeeded',
    summary,
    userId: o.principal.userId, userRole: o.principal.role,
    workflowId: o.workflowId, stepId: step.id, actionId: action.id,
    payload: { durationMs, attempt, logs, verification: { passed: true, checkCount: checks.length } },
  });

  const record: StepRecord = {
    step, state: 'SUCCEEDED', output,
    resolvedArgs: input as Record<string, unknown>,
    verification, attempt, durationMs,
  };
  emitStepState(o.workflowId, record, summary);
  return record;
}

/* ------------------------------------------------------------------ */
/* Compensation                                                        */
/* ------------------------------------------------------------------ */

async function compensateAll(
  succeeded: StepRecord[],
  o: { workflowId: string; principal: Principal; dryRun: boolean },
): Promise<void> {
  for (const rec of [...succeeded].reverse()) {
    const action = rec.step.action;
    if (!action.compensate || action.sideEffect === 'read') continue;
    try {
      await action.compensate(rec.resolvedArgs, rec.output, {
        principal: o.principal, workflowId: o.workflowId, stepId: rec.step.id,
        idempotencyKey: idempotencyKeyFor(o.workflowId, rec.step.id, action.id),
        attempt: 1, dryRun: o.dryRun, now: new Date(),
        emit: () => {}, log: () => {},
      });
      await Workflow.updateOne(
        { _id: o.workflowId, 'steps.id': rec.step.id },
        { $set: { 'steps.$.compensated': true, 'steps.$.state': 'COMPENSATED' } },
      );
      await recordAuditEvent({
        type: 'compensation.executed',
        summary: `Compensated ${rec.step.id} (${action.id}).`,
        userId: o.principal.userId, userRole: o.principal.role,
        workflowId: o.workflowId, stepId: rec.step.id, actionId: action.id,
      });
      publish(o.workflowId, {
        type: 'step.state', workflowId: o.workflowId, stepId: rec.step.id,
        actionId: action.id, state: 'COMPENSATED', at: new Date().toISOString(),
        attempt: rec.attempt, summary: 'Change undone by compensation.',
      });
    } catch (err) {
      console.error(`[executor] compensation for ${rec.step.id} failed`, err);
      await recordAuditEvent({
        type: 'action.failed',
        summary: `Compensation for ${rec.step.id} FAILED — manual intervention may be required.`,
        userId: o.principal.userId, userRole: o.principal.role,
        workflowId: o.workflowId, stepId: rec.step.id, actionId: action.id,
        payload: { error: err instanceof Error ? err.message : String(err) },
      });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Persistence helpers                                                 */
/* ------------------------------------------------------------------ */

export async function setWorkflowState(
  workflowId: string,
  state: WorkflowState,
  note?: string,
): Promise<void> {
  await Workflow.updateOne({ _id: workflowId }, { $set: { state } });
  publish(workflowId, {
    type: 'workflow.state', workflowId, state, at: new Date().toISOString(), note,
  });
}

async function finishWorkflow(
  workflowId: string,
  state: WorkflowState,
  summary: string,
  directives: { stepId: string; directive: UIDirective }[],
): Promise<void> {
  await Workflow.updateOne(
    { _id: workflowId },
    { $set: { summary, finishedAt: new Date(), directives } },
  );
  publish(workflowId, {
    type: 'workflow.done', workflowId, state, summary, at: new Date().toISOString(),
  });
}

async function persistStep(workflowId: string, rec: StepRecord): Promise<void> {
  await Workflow.updateOne(
    { _id: workflowId, 'steps.id': rec.step.id },
    {
      $set: {
        'steps.$.state': rec.state,
        'steps.$.attempt': rec.attempt,
        'steps.$.durationMs': rec.durationMs,
        'steps.$.finishedAt': new Date(),
        'steps.$.resolvedArgs': rec.resolvedArgs
          ? redactArgs(rec.resolvedArgs, rec.step.action.audit.redactInputKeys)
          : null,
        'steps.$.output': rec.output ?? null,
        'steps.$.verification': rec.verification ?? null,
        'steps.$.recoveryAttempts': rec.recoveryAttempts ?? [],
        'steps.$.error': rec.error ? rec.error.toClient() : null,
        'steps.$.summary': rec.error
          ? rec.error.userMessage
          : rec.output
            ? rec.step.action.audit.summarize(rec.resolvedArgs, rec.output)
            : '',
      },
    },
  );
}

function emitStepState(workflowId: string, rec: Omit<StepRecord, 'output'>, summary?: string): void {
  publish(workflowId, {
    type: 'step.state',
    workflowId,
    stepId: rec.step.id,
    actionId: rec.step.actionId,
    state: rec.state,
    at: new Date().toISOString(),
    attempt: rec.attempt || 1,
    durationMs: rec.durationMs,
    summary,
    error: rec.error
      ? { kind: rec.error.kind, message: rec.error.userMessage, details: rec.error.details }
      : undefined,
    verification: rec.verification,
  });
}

function redactArgs(args: unknown, keys?: string[]): unknown {
  if (!args || typeof args !== 'object' || !keys?.length) return args;
  const clone = { ...(args as Record<string, unknown>) };
  for (const k of keys) if (k in clone) clone[k] = '[redacted]';
  return clone;
}

function buildSummary(plan: CompiledPlan, records: Map<string, StepRecord>): string {
  const ok = [...records.values()].filter((r) => r.state === 'SUCCEEDED');
  const verified = ok.filter((r) => r.verification?.passed).length;
  return `${plan.goal} — ${ok.length} step(s) completed, ${verified} verified against live state.`;
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export { ApprovalRequest };
