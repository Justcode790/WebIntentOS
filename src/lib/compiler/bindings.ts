import { BINDING_PATTERN } from '@/schemas/plan';
import type { ArgBinding } from '@/schemas/compiled';
import { IntentOSError } from '@/types/errors';

/** Walks an args object and collects every `{{stepId.output.path}}` placeholder. */
export function extractBindings(
  args: Record<string, unknown>,
): { bindings: ArgBinding[]; malformed: { argPath: string; value: string }[] } {
  const bindings: ArgBinding[] = [];
  const malformed: { argPath: string; value: string }[] = [];

  const walk = (value: unknown, path: string[]): void => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed.startsWith('{{')) return;
      const m = BINDING_PATTERN.exec(trimmed);
      if (!m) {
        malformed.push({ argPath: path.join('.'), value: trimmed });
        return;
      }
      bindings.push({
        argPath: path.join('.'),
        sourceStepId: m[1]!,
        // Drop the leading dot from `.a.b`.
        outputPath: m[2]!.slice(1),
      });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, [...path, String(i)]));
      return;
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(v, [...path, k]);
    }
  };

  walk(args, []);
  return { bindings, malformed };
}

export function getByPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    if (Array.isArray(acc)) {
      const idx = Number(key);
      return Number.isInteger(idx) ? acc[idx] : undefined;
    }
    if (typeof acc === 'object') return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

function setByPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  let cursor: Record<string, unknown> | unknown[] = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    const next = Array.isArray(cursor)
      ? (cursor as unknown[])[Number(key)]
      : (cursor as Record<string, unknown>)[key];
    if (next === null || typeof next !== 'object') return;
    cursor = next as Record<string, unknown> | unknown[];
  }
  const last = parts[parts.length - 1]!;
  if (Array.isArray(cursor)) (cursor as unknown[])[Number(last)] = value;
  else (cursor as Record<string, unknown>)[last] = value;
}

/**
 * Resolves bindings against completed step outputs. Runs inside the trusted
 * executor only - intermediate outputs are never sent back to the LLM, so
 * customer data flows between steps without ever entering a prompt.
 */
export function resolveBindings(
  rawArgs: Record<string, unknown>,
  bindings: ArgBinding[],
  outputs: Map<string, unknown>,
): Record<string, unknown> {
  const resolved = structuredClone(rawArgs);

  for (const b of bindings) {
    if (!outputs.has(b.sourceStepId)) {
      throw new IntentOSError({
        kind: 'BINDING_UNRESOLVED',
        message: `Step ${b.sourceStepId} produced no output to bind from`,
        details: { binding: b },
        suggestedStrategy: 'replan',
      });
    }
    const value = getByPath(outputs.get(b.sourceStepId), b.outputPath);
    if (value === undefined) {
      throw new IntentOSError({
        kind: 'BINDING_UNRESOLVED',
        message: `Path "${b.outputPath}" is not present in the output of step ${b.sourceStepId}`,
        userMessage: 'A step expected data that an earlier step did not produce.',
        details: { binding: b },
        suggestedStrategy: 'replan',
      });
    }
    setByPath(resolved, b.argPath, value);
  }

  return resolved;
}
