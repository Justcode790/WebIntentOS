import type { AnyActionDef } from '@/types/registry';
import type { Clarification, PlanStep } from './plan';
import type { Permission, SideEffect } from '@/types/domain';

/** One binding found inside a step's args, located so the executor can fill it. */
export interface ArgBinding {
  /** Dot path inside the step's args object, e.g. `filters.customerId`. */
  argPath: string;
  sourceStepId: string;
  /** Dot path inside the source step's output. */
  outputPath: string;
}

export interface CompiledStep {
  id: string;
  actionId: string;
  action: AnyActionDef;
  /** Raw args with bindings still as `{{...}}` placeholders. */
  rawArgs: Record<string, unknown>;
  bindings: ArgBinding[];
  dependsOn: string[];
  rationale: string;
  sideEffect: SideEffect;
  requiredPermissions: Permission[];
}

export interface CompiledPlan {
  goal: string;
  steps: CompiledStep[];
  /** Topologically sorted step ids. */
  executionOrder: string[];
  clarifications: Clarification[];
  confidence: number;
  notes?: string;
  /** Highest side effect across all steps - drives the confirmation policy. */
  maxSideEffect: SideEffect;
}

export interface CompileIssue {
  stepId?: string;
  argPath?: string;
  code:
    | 'SCHEMA_INVALID'
    | 'UNKNOWN_ACTION'
    | 'ARGS_INVALID'
    | 'UNKNOWN_DEPENDENCY'
    | 'CYCLE'
    | 'DUPLICATE_STEP_ID'
    | 'BINDING_UNKNOWN_STEP'
    | 'BINDING_NOT_A_DEPENDENCY'
    | 'BINDING_MALFORMED'
    | 'EMPTY_PLAN'
    | 'TOO_MANY_STEPS';
  message: string;
}

export type CompileResult =
  | { ok: true; plan: CompiledPlan; warnings: CompileIssue[] }
  | { ok: false; issues: CompileIssue[]; raw: PlanStep[] | null };
