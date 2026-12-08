import type { AIProvider } from './provider';
import { MockPlanner } from './mock';
import { OllamaPlanner } from './ollama';

export type ProviderName = 'mock' | 'ollama';

/**
 * Provider factory. `AI_PROVIDER=mock` is the default so the application is
 * fully functional on a fresh clone with no model, no key and no GPU.
 */
export function createProvider(name?: string): AIProvider {
  const chosen = (name ?? process.env.AI_PROVIDER ?? 'mock').toLowerCase();
  switch (chosen) {
    case 'ollama':
      return new OllamaPlanner();
    case 'mock':
    default:
      return new MockPlanner();
  }
}

let cached: AIProvider | null = null;
export function getProvider(): AIProvider {
  if (!cached) cached = createProvider();
  return cached;
}

/** Test seam. */
export function __setProvider(p: AIProvider | null): void {
  cached = p;
}

export type { AIProvider, PlanRequest, PlanResponse } from './provider';
export { MockPlanner } from './mock';
export { OllamaPlanner } from './ollama';
