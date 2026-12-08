import { planSchema, structuredIntentSchema, type Plan } from '@/schemas/plan';
import { IntentOSError } from '@/types/errors';
import type { AIProvider, PlanRequest, PlanResponse } from './provider';
import { MockPlanner } from './mock';

/**
 * Local LLM provider via Ollama. Free, runs on the developer's own machine,
 * no API key. The model name is configurable because hardware varies - a
 * 7B instruct model is a reasonable default, but nothing assumes it.
 *
 * The model's only job is to emit JSON matching the plan schema. It receives
 * the permitted action catalogue and the already-grounded entities, and it
 * gets no database access, no tool execution and no say in permissions.
 */
export class OllamaPlanner implements AIProvider {
  readonly name = 'ollama';
  readonly model: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fallback: MockPlanner | null;

  constructor(opts: { baseUrl?: string; model?: string; timeoutMs?: number; fallbackToMock?: boolean } = {}) {
    this.baseUrl = (opts.baseUrl ?? process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
    this.model = opts.model ?? process.env.OLLAMA_MODEL ?? 'qwen2.5:7b-instruct';
    this.timeoutMs = opts.timeoutMs ?? Number(process.env.OLLAMA_TIMEOUT_MS ?? 60_000);
    this.fallback = (opts.fallbackToMock ?? process.env.AI_FALLBACK_TO_MOCK !== 'false')
      ? new MockPlanner()
      : null;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) return false;
      const body = (await res.json()) as { models?: { name: string }[] };
      return (body.models ?? []).some((m) => m.name === this.model || m.name.startsWith(this.model.split(':')[0]!));
    } catch {
      return false;
    }
  }

  async generatePlan(req: PlanRequest): Promise<PlanResponse> {
    const started = Date.now();
    try {
      const raw = await this.callModel(req);
      const parsed = this.parsePlan(raw);
      return {
        intent: parsed.intent,
        plan: parsed.plan,
        provider: this.name,
        model: this.model,
        latencyMs: Date.now() - started,
        fellBackToMock: false,
        rawResponse: raw.slice(0, 4000),
      };
    } catch (err) {
      if (!this.fallback) {
        throw new IntentOSError({
          kind: 'PROVIDER_ERROR',
          message: `Ollama planning failed: ${err instanceof Error ? err.message : String(err)}`,
          userMessage: 'The local model could not produce a usable plan.',
          cause: err,
        });
      }
      // Degrade to the deterministic planner rather than failing the request.
      const mock = await this.fallback.generatePlan(req);
      return {
        ...mock,
        provider: `${this.name}→mock`,
        model: `${this.model} (unavailable)`,
        latencyMs: Date.now() - started,
        fellBackToMock: true,
        rawResponse: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async callModel(req: PlanRequest): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify({
        model: this.model,
        stream: false,
        format: 'json',
        // Reasoning models (qwen3, deepseek-r1) otherwise spend the whole token
        // budget in a <think> block and never reach the JSON. Ignored by models
        // that have no thinking mode.
        think: false,
        options: { temperature: 0.1, num_predict: 1200 },
        messages: [
          { role: 'system', content: buildSystemPrompt(req) },
          { role: 'user', content: buildUserPrompt(req) },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`Ollama returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const body = (await res.json()) as { message?: { content?: string } };
    const content = body.message?.content;
    if (!content) throw new Error('Ollama returned an empty message');
    return content;
  }

  private parsePlan(raw: string): { plan: Plan; intent: ReturnType<typeof structuredIntentSchema.parse> } {
    const json = extractJson(raw);
    const candidate = JSON.parse(json) as Record<string, unknown>;

    const plan = planSchema.safeParse({
      goal: typeof candidate.goal === 'string' ? candidate.goal.slice(0, 300) : candidate.goal,
      steps: clampProse(candidate.steps),
      clarifications: candidate.clarifications ?? [],
      confidence: typeof candidate.confidence === 'number' ? candidate.confidence : 0.5,
      notes: typeof candidate.notes === 'string' ? candidate.notes : undefined,
    });
    if (!plan.success) {
      throw new Error(`Model plan failed schema validation: ${plan.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    }

    const intent = structuredIntentSchema.parse({
      intent: typeof candidate.intent === 'string' ? candidate.intent : 'unknown',
      entities: (candidate.entities as Record<string, unknown>) ?? {},
      timeRange: (candidate.timeRange as never) ?? null,
      confidence: plan.data.confidence,
    });

    return { plan: plan.data, intent };
  }
}

function buildSystemPrompt(req: PlanRequest): string {
  const catalogue = req.catalogue
    .map(
      (a) =>
        `- ${a.id} [${a.sideEffect}] ${a.title}: ${a.description}\n  input schema: ${JSON.stringify(a.inputSchema)}`,
    )
    .join('\n');

  return `You are the workflow planner inside IntentOS, an operations console.

Your ONLY output is a JSON object describing a plan. You never execute anything,
you never access a database, and you never decide whether a user is permitted to
do something - a separate permission engine does that and will reject you.

You may only use these action ids. Using any other id makes the plan invalid:

${catalogue}

Output exactly this JSON shape:
{
  "intent": "<short snake_case label>",
  "goal": "<one sentence describing what the user wants>",
  "steps": [
    {
      "id": "s1",
      "actionId": "<one of the ids above>",
      "args": { ...matching that action's input schema... },
      "dependsOn": [],
      "rationale": "<why this step exists>"
    }
  ],
  "clarifications": [ { "question": "...", "options": ["..."] } ],
  "confidence": 0.0-1.0
}

Rules:
1. Use ONLY the action ids listed above.
2. Arguments must satisfy that action's input schema exactly.
3. To pass a value from an earlier step, write the string "{{s1.output.fieldName}}"
   and list "s1" in dependsOn. Never invent a value you were not given.
4. Never invent order numbers, SKUs, payment references or amounts. Use only the
   grounded entities supplied in the user message.
5. If a required identifier is missing, return an empty steps array and ask for it
   in clarifications.
6. Prefer the shortest correct plan. Maximum 12 steps.
7. Never guess an amount of money. If no amount was stated, bind it from a prior
   step's output instead.

Return JSON only. No prose, no markdown fences.`;
}

function buildUserPrompt(req: PlanRequest): string {
  const e = req.entities;
  return `User (role: ${req.role}) said:
"${req.rawText}"

Grounded entities already verified against the database — use these, do not invent others:
- order numbers: ${e.orderNumbers.length ? e.orderNumbers.join(', ') : '(none)'}
- payment refs: ${e.paymentRefs.length ? e.paymentRefs.join(', ') : '(none)'}
- product SKUs: ${e.skus.length ? e.skus.join(', ') : '(none)'}
- amounts mentioned: ${e.amounts.length ? e.amounts.join(', ') : '(none)'}
- categories: ${e.categories.join(', ') || '(none)'}
- brands: ${e.brands.join(', ') || '(none)'}
- resolved time range: ${e.timeRange ? `${e.timeRange.from.toISOString()} to ${e.timeRange.to.toISOString()} (${e.timeRange.label})` : '(none)'}

Current time: ${req.now.toISOString()}

Produce the plan JSON now.`;
}

/**
 * Trims the model's free-text fields to the lengths the plan schema allows.
 *
 * `rationale` is explanation shown next to a step - it is never executed and
 * never feeds a permission decision - so a chatty model writing 600 characters
 * where 400 are allowed is a formatting miss, not an unsafe plan. Truncating it
 * keeps an otherwise valid plan usable. Everything that does matter (action
 * ids, argument types, step graph) is still validated strictly and untouched
 * here.
 */
function clampProse(steps: unknown): unknown {
  if (!Array.isArray(steps)) return steps ?? [];
  return steps.map((step) => {
    if (typeof step !== 'object' || step === null) return step;
    const s = step as Record<string, unknown>;
    if (typeof s.rationale !== 'string' || s.rationale.length <= 400) return s;
    return { ...s, rationale: `${s.rationale.slice(0, 397)}...` };
  });
}

/** Models sometimes wrap JSON in prose or fences despite instructions. */
function extractJson(raw: string): string {
  // A reasoning model that ignores `think: false` emits its scratchpad first.
  // Drop it, including an unclosed block from a truncated response.
  const trimmed = raw
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/^[\s\S]*?<\/think>/, '')
    .trim();
  if (trimmed.startsWith('{')) return trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced?.[1]) return fenced[1].trim();
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) return trimmed.slice(first, last + 1);
  throw new Error('No JSON object found in model response');
}
