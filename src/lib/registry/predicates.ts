import { z } from 'zod';
import type { Predicate, PredicateResult } from '@/types/registry';

/** Builds a predicate from a plain async check. */
export function predicate<I, O = unknown>(
  name: string,
  describe: string,
  check: Predicate<I, O>['check'],
): Predicate<I, O> {
  return { name, describe, check };
}

export const pass = (detail?: string): PredicateResult => ({ passed: true, detail });
export const fail = (detail: string): PredicateResult => ({ passed: false, detail });

/**
 * A postcondition every read action can use: the output must parse against the
 * action's own output schema. Cheap, but it catches an action that silently
 * returned a partially-built object.
 */
export function outputMatchesSchema<I, O>(schema: z.ZodTypeAny): Predicate<I, O> {
  return predicate<I, O>(
    'output_matches_schema',
    'The returned payload conforms to the declared output schema.',
    ({ output }) => {
      const result = schema.safeParse(output);
      return result.success
        ? pass('Output schema validated.')
        : fail(`Output did not match schema: ${result.error.issues[0]?.message ?? 'unknown'}`);
    },
  );
}

/** Postcondition helper: a non-empty result set was returned. */
export function returnedAtLeast<I, O>(
  count: number,
  selector: (output: O) => unknown[],
): Predicate<I, O> {
  return predicate<I, O>(
    'returned_at_least',
    `At least ${count} record(s) were returned.`,
    ({ output }) => {
      const arr = output === undefined ? [] : selector(output as O);
      return arr.length >= count
        ? pass(`${arr.length} record(s) returned.`)
        : fail(`Expected at least ${count}, got ${arr.length}.`);
    },
  );
}
