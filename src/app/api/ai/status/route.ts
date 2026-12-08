import { route } from '@/lib/api/handler';
import { getProvider } from '@/lib/ai';
import { registrySize } from '@/lib/registry';

export const GET = route(async () => {
  const provider = getProvider();
  const available = await provider.isAvailable();
  return {
    provider: provider.name,
    model: provider.model,
    available,
    registeredActions: registrySize(),
    fallbackEnabled: process.env.AI_FALLBACK_TO_MOCK !== 'false',
    ollamaUrl: provider.name === 'ollama' ? process.env.OLLAMA_BASE_URL : null,
  };
});
