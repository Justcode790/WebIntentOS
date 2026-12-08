import type { z } from 'zod';
import type { Permission, Role, SideEffect } from './domain';
import type { UIDirective } from './ui-directive';

/**
 * ExecutionContext is the only channel through which an action can reach the
 * outside world. It carries the authenticated principal (never taken from the
 * client), the workflow identity, an idempotency key for sensitive writes, and
 * a structured logger that feeds the audit engine.
 */
export interface Principal {
  userId: string;
  email: string;
  name: string;
  role: Role;
  permissions: ReadonlySet<Permission>;
  /** ABAC attributes: per-user refund ceiling, team, region, etc. */
  attributes: PrincipalAttributes;
}

export interface PrincipalAttributes {
  refundLimit: number;
  canApproveOwnRequests: boolean;
  region?: string;
}

export interface ExecutionContext {
  principal: Principal;
  workflowId: string;
  stepId: string;
  /** Deterministic per (workflow, step). Sensitive writes must honour it. */
  idempotencyKey: string;
  attempt: number;
  /** True when the executor is simulating; actions must not mutate. */
  dryRun: boolean;
  /**
   * Set only when this step was unblocked by a granted approval. Actions that
   * move money record it, so every escalated write is traceable to the human
   * decision that authorised it.
   */
  approvalRequestId?: string;
  now: Date;
  /** Emits a UI directive mid-execution (rare; most actions use ui.directive). */
  emit: (directive: UIDirective) => void;
  log: (message: string, data?: Record<string, unknown>) => void;
  signal?: AbortSignal;
}

/**
 * A guard is a deterministic ABAC check evaluated against the resolved input.
 * Guards run in the permission engine (plan-time) AND again inside the executor
 * immediately before execute() - never only once.
 */
export interface Guard<I> {
  name: string;
  /** Human-readable explanation used in denial messages and the audit trail. */
  describe: (input: I, principal: Principal) => string;
  evaluate: (
    input: I,
    principal: Principal,
  ) => GuardOutcome | Promise<GuardOutcome>;
}

export type GuardOutcome =
  | { allowed: true }
  | {
      allowed: false;
      reason: string;
      /** When set, the operation is not forbidden - it needs approval. */
      escalation?: {
        permission: Permission;
        /** Roles that may approve this. */
        approverRoles: Role[];
        summary: string;
      };
      /** A permitted alternative the recovery engine can offer the user. */
      alternative?: { description: string; actionId: string; args: Record<string, unknown> };
    };

/**
 * Predicates verify system state. Preconditions run before execute();
 * postconditions re-read state afterwards and are the core of Step 8
 * (state verification) - an action's return value is never trusted on its own.
 */
export interface Predicate<I = unknown, O = unknown> {
  name: string;
  describe: string;
  check: (args: {
    input: I;
    output?: O;
    context: ExecutionContext;
  }) => Promise<PredicateResult> | PredicateResult;
}

export interface PredicateResult {
  passed: boolean;
  detail?: string;
}

export interface ActionUIBinding<I, O> {
  /** Static route hint shown in the plan preview. */
  route?: string;
  /** Produces the directive(s) emitted once the step verifies successfully. */
  directive?: (input: I, output: O) => UIDirective | UIDirective[];
}

/**
 * The single source of truth for every operation IntentOS can perform.
 * The LLM only ever sees `id`, `description`, `inputJsonSchema` and
 * `sideEffect` - never the execute function, never the database.
 */
export interface ActionDef<
  TInput extends z.ZodTypeAny = z.ZodTypeAny,
  TOutput extends z.ZodTypeAny = z.ZodTypeAny,
> {
  id: string;
  version: number;
  title: string;
  /** Written for the planner LLM: says when to use it, not how it works. */
  description: string;
  /** Natural-language examples that improve planner grounding. */
  examples?: string[];

  sideEffect: SideEffect;
  input: TInput;
  output: TOutput;

  /** All must be held by the principal. Checked at plan time and run time. */
  permissions: Permission[];
  guards?: Guard<z.infer<TInput>>[];

  preconditions?: Predicate<z.infer<TInput>>[];
  /** Required: every action must be able to prove it did what it claimed. */
  postconditions: Predicate<z.infer<TInput>, z.infer<TOutput>>[];

  /** Safe to retry automatically? False for financial writes. */
  idempotent: boolean;
  /** Max automatic retries the recovery engine may attempt. */
  maxRetries?: number;

  execute: (input: z.infer<TInput>, context: ExecutionContext) => Promise<z.infer<TOutput>>;

  /** Undo a completed action. Compensation, not a database rollback. */
  compensate?: (
    input: z.infer<TInput>,
    output: z.infer<TOutput>,
    context: ExecutionContext,
  ) => Promise<void>;

  ui?: ActionUIBinding<z.infer<TInput>, z.infer<TOutput>>;

  audit: {
    /** Short, PII-free sentence recorded in the audit trail. */
    summarize: (input: z.infer<TInput>, output?: z.infer<TOutput>) => string;
    /** Input keys that must never be persisted. */
    redactInputKeys?: string[];
  };
}

/** Erased form used by the registry map, compiler and executor. */
export type AnyActionDef = ActionDef<z.ZodTypeAny, z.ZodTypeAny>;

/** What the planner is allowed to see. */
export interface ActionDescriptor {
  id: string;
  title: string;
  description: string;
  sideEffect: SideEffect;
  examples?: string[];
  inputSchema: Record<string, unknown>;
}
