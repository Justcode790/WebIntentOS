import type { ActionDescriptor } from '@/types/registry';
import type { GroundedEntities } from '@/lib/grounding/entities';
import type { Plan, StructuredIntent } from '@/schemas/plan';

export interface PlanRequest {
  rawText: string;
  entities: GroundedEntities;
  /** Only the actions this user is permitted to run. */
  catalogue: ActionDescriptor[];
  role: string;
  now: Date;
}

export interface PlanResponse {
  intent: StructuredIntent;
  plan: Plan;
  provider: string;
  model: string;
  latencyMs: number;
  /** True when a configured LLM failed and the mock planner answered instead. */
  fellBackToMock: boolean;
  /** Raw model text, kept for the audit trail when debugging a bad plan. */
  rawResponse?: string;
}

/**
 * Every provider implements this. The application depends on the interface,
 * not on Ollama - swapping in a hosted model later means adding one file.
 */
export interface AIProvider {
  readonly name: string;
  readonly model: string;
  /** Cheap liveness check used by the settings page. */
  isAvailable(): Promise<boolean>;
  generatePlan(request: PlanRequest): Promise<PlanResponse>;
}
