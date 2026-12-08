import { z } from 'zod';

/**
 * The plan is the ONLY thing the LLM is allowed to produce. It is a data
 * structure, not code: a DAG of registry action ids with arguments. It is
 * schema-validated here, then compiled (action ids + per-action arg schemas +
 * cycle detection + binding resolution) before anything is authorised or run.
 */

/** `{{stepId.output.path.to.field}}` - resolved inside the trusted executor. */
export const BINDING_PATTERN = /^\{\{\s*([A-Za-z0-9_-]+)\.output((?:\.[A-Za-z0-9_$[\]-]+)+)\s*\}\}$/;

export const stepIdSchema = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z0-9_-]+$/, 'step id must be alphanumeric');

export const planStepSchema = z.object({
  id: stepIdSchema,
  actionId: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z_]+\.[a-z_]+$/, 'actionId must look like `resource.verb`'),
  args: z.record(z.string(), z.unknown()).default({}),
  dependsOn: z.array(stepIdSchema).max(8).default([]),
  rationale: z.string().min(1).max(400),
});

export const clarificationSchema = z.object({
  question: z.string().min(1).max(300),
  /** Concrete choices where possible, so the user clicks instead of typing. */
  options: z.array(z.string().max(160)).max(8).default([]),
  /** Which arg of which step this answer fills in. */
  fills: z.object({ stepId: stepIdSchema, argPath: z.string().max(80) }).optional(),
});

export const planSchema = z.object({
  goal: z.string().min(1).max(300),
  steps: z.array(planStepSchema).min(0).max(12),
  clarifications: z.array(clarificationSchema).max(5).default([]),
  confidence: z.number().min(0).max(1),
  /** Planner's own note; shown in the preview, never used for control flow. */
  notes: z.string().max(600).optional(),
});

export type PlanStep = z.infer<typeof planStepSchema>;
export type Clarification = z.infer<typeof clarificationSchema>;
export type Plan = z.infer<typeof planSchema>;

/** Structured intent produced by Step 2 (intent understanding). */
export const structuredIntentSchema = z.object({
  intent: z.string().min(1).max(64),
  entities: z.record(z.string(), z.unknown()).default({}),
  timeRange: z
    .object({ from: z.string(), to: z.string(), label: z.string() })
    .nullable()
    .default(null),
  confidence: z.number().min(0).max(1),
});

export type StructuredIntent = z.infer<typeof structuredIntentSchema>;
