import { z } from 'zod';
import { uiDirectiveSchema } from './ui-directive';
import { STEP_STATES, WORKFLOW_STATES } from './domain';

/**
 * The SSE envelope. One channel carries workflow lifecycle, per-step progress,
 * UI directives and terminal results, so the client needs a single subscription.
 */
export const workflowEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('workflow.state'),
    workflowId: z.string(),
    state: z.enum(WORKFLOW_STATES),
    at: z.string(),
    note: z.string().optional(),
  }),
  z.object({
    type: z.literal('step.state'),
    workflowId: z.string(),
    stepId: z.string(),
    actionId: z.string(),
    state: z.enum(STEP_STATES),
    at: z.string(),
    attempt: z.number().int().min(1).default(1),
    durationMs: z.number().int().optional(),
    summary: z.string().optional(),
    error: z
      .object({ kind: z.string(), message: z.string(), details: z.record(z.string(), z.unknown()) })
      .optional(),
    verification: z
      .object({ passed: z.boolean(), checks: z.array(z.object({ name: z.string(), passed: z.boolean(), detail: z.string().optional() })) })
      .optional(),
  }),
  z.object({
    type: z.literal('ui.directive'),
    workflowId: z.string(),
    stepId: z.string().optional(),
    directive: uiDirectiveSchema,
    at: z.string(),
  }),
  z.object({
    type: z.literal('recovery.attempt'),
    workflowId: z.string(),
    stepId: z.string(),
    strategy: z.string(),
    attempt: z.number().int(),
    detail: z.string(),
    at: z.string(),
  }),
  z.object({
    type: z.literal('approval.required'),
    workflowId: z.string(),
    approvalRequestId: z.string(),
    reason: z.string(),
    at: z.string(),
  }),
  z.object({
    type: z.literal('clarification.required'),
    workflowId: z.string(),
    questions: z.array(z.object({ question: z.string(), options: z.array(z.string()) })),
    at: z.string(),
  }),
  z.object({
    type: z.literal('workflow.done'),
    workflowId: z.string(),
    state: z.enum(WORKFLOW_STATES),
    summary: z.string(),
    at: z.string(),
  }),
  z.object({ type: z.literal('heartbeat'), at: z.string() }),
]);

export type WorkflowEvent = z.infer<typeof workflowEventSchema>;
