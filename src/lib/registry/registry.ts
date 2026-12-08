import { z } from 'zod';
import type { AnyActionDef, ActionDescriptor, Principal } from '@/types/registry';
import { IntentOSError } from '@/types/errors';
import type { SideEffect } from '@/types/domain';

/**
 * The Action Registry: the single source of truth for everything IntentOS can
 * do. The LLM planner can only name ids that exist here, the compiler validates
 * arguments against the schemas here, the permission engine reads requirements
 * from here, and the executor runs only the functions registered here.
 *
 * There is deliberately no escape hatch: no `eval`, no raw query action, no
 * passthrough. Extending the system means adding an entry to this map.
 */
const registry = new Map<string, AnyActionDef>();

export function registerAction(action: AnyActionDef): void {
  if (registry.has(action.id)) {
    const existing = registry.get(action.id)!;
    // Hot reload in dev re-evaluates modules; replacing is correct there.
    if (existing.version === action.version && process.env.NODE_ENV === 'production') {
      throw new Error(`Duplicate action id registered: ${action.id}`);
    }
  }
  registry.set(action.id, action);
}

export function registerAll(actions: AnyActionDef[]): void {
  for (const a of actions) registerAction(a);
}

export function getAction(id: string): AnyActionDef | undefined {
  return registry.get(id);
}

export function requireAction(id: string): AnyActionDef {
  const action = registry.get(id);
  if (!action) {
    throw new IntentOSError({
      kind: 'UNKNOWN_ACTION',
      message: `Action "${id}" is not registered`,
      details: { actionId: id, known: listActionIds() },
    });
  }
  return action;
}

export function listActions(): AnyActionDef[] {
  return [...registry.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function listActionIds(): string[] {
  return listActions().map((a) => a.id);
}

export function registrySize(): number {
  return registry.size;
}

/**
 * Converts a registered action into the reduced shape the planner sees.
 * Note what is absent: execute, compensate, guards, postconditions, database
 * access. The model is given a vocabulary, not capability.
 */
export function describeAction(action: AnyActionDef): ActionDescriptor {
  let inputSchema: Record<string, unknown>;
  try {
    inputSchema = z.toJSONSchema(action.input, { io: 'input' }) as Record<string, unknown>;
  } catch {
    inputSchema = { type: 'object' };
  }
  return {
    id: action.id,
    title: action.title,
    description: action.description,
    sideEffect: action.sideEffect,
    examples: action.examples,
    inputSchema,
  };
}

/**
 * Planner-visible catalogue, filtered by what the principal may actually do.
 *
 * This is an ergonomic and token-saving measure ONLY. It reduces the chance of
 * the planner proposing something that will be refused; it is never relied on
 * as a security boundary. The permission engine re-checks every step at plan
 * time and the executor re-checks again immediately before each execute().
 */
export function describeActionsFor(principal: Principal): ActionDescriptor[] {
  return listActions()
    .filter((a) => a.permissions.every((p) => principal.permissions.has(p)))
    .map(describeAction);
}

export function actionsBySideEffect(effect: SideEffect): AnyActionDef[] {
  return listActions().filter((a) => a.sideEffect === effect);
}

/** Test seam: clears the map so a suite can register fixtures in isolation. */
export function __resetRegistry(): void {
  registry.clear();
}
