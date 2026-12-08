import type { z } from 'zod';
import type { ActionDef } from '@/types/registry';

/**
 * Identity helper that preserves the Zod generics so `execute` receives a fully
 * inferred input type and must return the declared output type. Without it,
 * action authors would have to annotate both sides by hand and drift is easy.
 */
export function defineAction<TInput extends z.ZodTypeAny, TOutput extends z.ZodTypeAny>(
  def: ActionDef<TInput, TOutput>,
): ActionDef<TInput, TOutput> {
  return def;
}
