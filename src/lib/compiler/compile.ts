import { planSchema, type Plan } from '@/schemas/plan';
import type { CompiledPlan, CompiledStep, CompileIssue, CompileResult } from '@/schemas/compiled';
import { getAction } from '@/lib/registry';
import { extractBindings } from './bindings';
import type { SideEffect } from '@/types/domain';

const SIDE_EFFECT_RANK: Record<SideEffect, number> = { read: 0, write: 1, destructive: 2 };

/**
 * The Plan Compiler. Everything the LLM produces passes through here before
 * it can be authorised or executed. It is the boundary between "a language
 * model said this" and "the system will consider doing this".
 *
 * It rejects, rather than repairs, anything it cannot prove safe:
 *   - plans that do not match the plan schema
 *   - action ids that are not in the registry
 *   - arguments that do not satisfy the action's own Zod input schema
 *   - duplicate step ids, unknown dependencies, dependency cycles
 *   - bindings pointing at steps that are not declared dependencies
 */
export function compilePlan(rawPlan: unknown): CompileResult {
  const parsed = planSchema.safeParse(rawPlan);
  if (!parsed.success) {
    return {
      ok: false,
      raw: null,
      issues: parsed.error.issues.map((i) => ({
        code: 'SCHEMA_INVALID' as const,
        message: `${i.path.join('.') || '(root)'}: ${i.message}`,
      })),
    };
  }

  const plan: Plan = parsed.data;
  const issues: CompileIssue[] = [];
  const warnings: CompileIssue[] = [];

  if (plan.steps.length === 0) {
    // An empty plan is legitimate only when the planner is asking a question.
    if (plan.clarifications.length === 0) {
      issues.push({ code: 'EMPTY_PLAN', message: 'The plan has no steps and asks no clarifying question.' });
    }
  }

  // --- Unique step ids -------------------------------------------------
  const seen = new Set<string>();
  for (const s of plan.steps) {
    if (seen.has(s.id)) {
      issues.push({ stepId: s.id, code: 'DUPLICATE_STEP_ID', message: `Step id "${s.id}" is used more than once.` });
    }
    seen.add(s.id);
  }

  // --- Resolve actions and validate arguments ---------------------------
  const compiled: CompiledStep[] = [];

  for (const s of plan.steps) {
    const action = getAction(s.actionId);
    if (!action) {
      issues.push({
        stepId: s.id,
        code: 'UNKNOWN_ACTION',
        message: `Action "${s.actionId}" is not in the registry.`,
      });
      continue;
    }

    const { bindings, malformed } = extractBindings(s.args);
    for (const m of malformed) {
      issues.push({
        stepId: s.id,
        argPath: m.argPath,
        code: 'BINDING_MALFORMED',
        message: `"${m.value}" is not a valid output reference. Expected {{stepId.output.field}}.`,
      });
    }

    /**
     * Arguments carrying a binding cannot be type-checked until the upstream
     * step has run, so they are replaced with a schema-shaped placeholder for
     * this pass. The executor re-validates the fully resolved args against the
     * same schema immediately before execute(), so nothing slips through.
     */
    const boundPaths = new Set(bindings.map((b) => b.argPath));
    const probe = stripBoundPaths(s.args, boundPaths);
    const argCheck = action.input.safeParse(probe);

    if (!argCheck.success) {
      const realIssues = argCheck.error.issues.filter((i) => !boundPaths.has(i.path.join('.')));
      for (const i of realIssues) {
        issues.push({
          stepId: s.id,
          argPath: i.path.join('.'),
          code: 'ARGS_INVALID',
          message: `${s.actionId} argument ${i.path.join('.') || '(root)'}: ${i.message}`,
        });
      }
    }

    compiled.push({
      id: s.id,
      actionId: s.actionId,
      action,
      rawArgs: s.args,
      bindings,
      dependsOn: s.dependsOn,
      rationale: s.rationale,
      sideEffect: action.sideEffect,
      requiredPermissions: [...action.permissions],
    });
  }

  const stepIds = new Set(compiled.map((s) => s.id));

  // --- Dependencies and bindings ---------------------------------------
  for (const s of compiled) {
    for (const dep of s.dependsOn) {
      if (!stepIds.has(dep)) {
        issues.push({
          stepId: s.id,
          code: 'UNKNOWN_DEPENDENCY',
          message: `Step "${s.id}" depends on "${dep}", which is not in the plan.`,
        });
      }
    }
    for (const b of s.bindings) {
      if (!stepIds.has(b.sourceStepId)) {
        issues.push({
          stepId: s.id,
          argPath: b.argPath,
          code: 'BINDING_UNKNOWN_STEP',
          message: `Argument "${b.argPath}" references step "${b.sourceStepId}", which is not in the plan.`,
        });
      } else if (!s.dependsOn.includes(b.sourceStepId)) {
        // Reading another step's output without depending on it is a race.
        issues.push({
          stepId: s.id,
          argPath: b.argPath,
          code: 'BINDING_NOT_A_DEPENDENCY',
          message: `Argument "${b.argPath}" reads from "${b.sourceStepId}" but "${s.id}" does not declare it as a dependency.`,
        });
      }
    }
  }

  // --- Topological sort, which also detects cycles -----------------------
  const order = topologicalOrder(compiled);
  if (!order.ok) {
    issues.push({
      code: 'CYCLE',
      message: `The plan contains a circular dependency: ${order.cycle.join(' → ')}.`,
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues, raw: plan.steps };
  }

  const maxSideEffect = compiled.reduce<SideEffect>(
    (acc, s) => (SIDE_EFFECT_RANK[s.sideEffect] > SIDE_EFFECT_RANK[acc] ? s.sideEffect : acc),
    'read',
  );

  if (plan.confidence < 0.4) {
    warnings.push({
      code: 'SCHEMA_INVALID',
      message: `Planner confidence is low (${plan.confidence.toFixed(2)}). Confirmation is recommended.`,
    });
  }

  const compiledPlan: CompiledPlan = {
    goal: plan.goal,
    steps: compiled,
    executionOrder: order.ok ? order.order : [],
    clarifications: plan.clarifications,
    confidence: plan.confidence,
    notes: plan.notes,
    maxSideEffect,
  };

  return { ok: true, plan: compiledPlan, warnings };
}

/** Kahn's algorithm. Returns the cycle members when one exists. */
function topologicalOrder(
  steps: CompiledStep[],
): { ok: true; order: string[] } | { ok: false; cycle: string[] } {
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const s of steps) {
    indegree.set(s.id, 0);
    dependents.set(s.id, []);
  }
  for (const s of steps) {
    for (const dep of s.dependsOn) {
      if (!indegree.has(dep)) continue;
      indegree.set(s.id, (indegree.get(s.id) ?? 0) + 1);
      dependents.get(dep)!.push(s.id);
    }
  }

  // Ties broken by the planner's own ordering, so execution reads naturally.
  const position = new Map(steps.map((s, i) => [s.id, i]));
  const ready = steps.filter((s) => indegree.get(s.id) === 0).map((s) => s.id);
  ready.sort((a, b) => position.get(a)! - position.get(b)!);

  const order: string[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    order.push(id);
    for (const d of dependents.get(id) ?? []) {
      const next = (indegree.get(d) ?? 0) - 1;
      indegree.set(d, next);
      if (next === 0) {
        ready.push(d);
        ready.sort((a, b) => position.get(a)! - position.get(b)!);
      }
    }
  }

  if (order.length !== steps.length) {
    const cycle = steps.filter((s) => !order.includes(s.id)).map((s) => s.id);
    return { ok: false, cycle };
  }
  return { ok: true, order };
}

/** Removes bound paths so the probe parse does not fail on `{{...}}` strings. */
function stripBoundPaths(
  args: Record<string, unknown>,
  boundPaths: Set<string>,
): Record<string, unknown> {
  if (boundPaths.size === 0) return args;
  const clone = structuredClone(args);
  for (const path of boundPaths) {
    const parts = path.split('.');
    let cursor: Record<string, unknown> | unknown[] = clone;
    let ok = true;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const key = parts[i]!;
      const next = Array.isArray(cursor)
        ? (cursor as unknown[])[Number(key)]
        : (cursor as Record<string, unknown>)[key];
      if (next === null || typeof next !== 'object') { ok = false; break; }
      cursor = next as Record<string, unknown> | unknown[];
    }
    if (!ok) continue;
    const last = parts[parts.length - 1]!;
    if (Array.isArray(cursor)) (cursor as unknown[]).splice(Number(last), 1);
    else delete (cursor as Record<string, unknown>)[last];
  }
  return clone;
}

export function summariseIssues(issues: CompileIssue[]): string {
  return issues.map((i) => (i.stepId ? `[${i.stepId}] ` : '') + i.message).join(' | ');
}
