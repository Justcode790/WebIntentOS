import type { AIProvider, PlanRequest, PlanResponse } from './provider';
import type { Plan, PlanStep, StructuredIntent } from '@/schemas/plan';
import { defaultRange } from '@/lib/grounding/dates';

/**
 * The deterministic planner.
 *
 * This is NOT a stub. It is a real rule-based intent classifier that produces
 * valid, executable plans for the system's whole action catalogue, and it is
 * the default provider so the application is fully usable with no LLM, no API
 * key and no GPU.
 *
 * It also serves two engineering purposes:
 *   - every test can assert on planning without a model in the loop
 *   - when a configured LLM is unreachable or returns an unusable plan, the
 *     system degrades to this rather than failing the user's request
 *
 * Crucially it goes through exactly the same compiler, permission engine and
 * executor as an LLM plan. Nothing downstream knows or cares which produced it.
 */
export class MockPlanner implements AIProvider {
  readonly name = 'mock';
  readonly model = 'rule-based-v1';

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async generatePlan(req: PlanRequest): Promise<PlanResponse> {
    const started = Date.now();
    const { plan, intent } = buildDeterministicPlan(req);
    return {
      intent,
      plan,
      provider: this.name,
      model: this.model,
      latencyMs: Date.now() - started,
      fellBackToMock: false,
    };
  }
}

type Matcher = {
  name: string;
  test: (text: string, req: PlanRequest) => boolean;
  build: (req: PlanRequest) => { steps: PlanStep[]; goal: string; confidence: number; clarifications?: Plan['clarifications'] };
};

const has = (ids: string[], id: string) => ids.includes(id);

/** Which columns a comparison should show, read from the user's own words. */
function comparisonAttributes(text: string): string[] {
  const attributes: string[] = [];
  if (/\bprice|cost|cheap|expensive|value\b/i.test(text)) attributes.push('price');
  if (/\brating|review|rated|quality\b/i.test(text)) attributes.push('rating');
  if (/\bstock|availab|inventory\b/i.test(text)) attributes.push('stock');
  if (/\bvalue for money|best value\b/i.test(text)) attributes.push('value');
  return attributes.length ? attributes : ['price', 'rating', 'stock'];
}

/**
 * Pulls the product phrase out of a comparison request: the words between the
 * comparison verb and the first qualifier ("under", "by", "based on"...).
 * Deliberately dumb and deterministic - it only ever produces a search string,
 * never an identifier.
 */
function searchPhrase(text: string): string {
  const m = /\b(?:compare|versus|vs\.?|difference between)\b(.*)$/i.exec(text);
  let rest = (m?.[1] ?? '').trim();
  rest = rest.split(/\b(?:under|below|less than|upto|up to|cheaper than|within|by|based on|with respect to|in terms of|for me)\b/i)[0] ?? '';
  rest = rest
    .replace(/\b(the|top|best|first|a|an|these|those|three|two|four|3|2|4)\b/gi, ' ')
    .replace(/[^a-z0-9\s-]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Keep the head noun. Qualifiers like "wireless" narrow a catalogue search
  // far more than a shopper means them to, and the comparison step needs at
  // least two candidates to have anything to say.
  return rest.split(' ').filter(Boolean).slice(-1).join(' ');
}

/** "top 3" / "three" → 3, clamped to what product.compare accepts. */
function requestedCount(text: string): number {
  const digits = /\btop\s+(\d)\b|\b(\d)\s+(?:products|items|options|models)\b/i.exec(text);
  const words: Record<string, number> = { two: 2, three: 3, four: 4 };
  const word = /\b(two|three|four)\b/i.exec(text);
  const n = digits ? Number(digits[1] ?? digits[2]) : word ? words[word[1]!.toLowerCase()]! : 3;
  return Math.min(4, Math.max(2, n));
}


const MATCHERS: Matcher[] = [
  /* ---------------- Use Case B: diagnose a payment failure ------------- */
  {
    name: 'diagnose_payment_failure',
    test: (t, r) =>
      /\b(why|what went wrong|reason|cause|diagnos)\b/i.test(t) &&
      /\b(fail|failed|declin|error|reject|not go through|didn'?t work)\b/i.test(t) &&
      (r.entities.orderNumbers.length > 0 || r.entities.paymentRefs.length > 0),
    build: (r) => {
      const orderNumber = r.entities.orderNumbers[0];
      const paymentRef = r.entities.paymentRefs[0];
      const steps: PlanStep[] = [];
      if (orderNumber) {
        steps.push({
          id: 's1', actionId: 'order.get_details', args: { orderNumber },
          dependsOn: [], rationale: 'Load the order so its payment attempts and totals are on screen.',
        });
        steps.push({
          id: 's2', actionId: 'payment.diagnose_failure', args: { orderNumber },
          dependsOn: ['s1'], rationale: 'Walk the gateway event trail and identify the exact decline reason.',
        });
      } else {
        steps.push({
          id: 's1', actionId: 'payment.diagnose_failure', args: { paymentRef },
          dependsOn: [], rationale: 'Diagnose the named payment directly.',
        });
      }
      return {
        steps,
        goal: `Diagnose the payment failure on ${orderNumber ? `order #${orderNumber}` : paymentRef}`,
        confidence: 0.94,
      };
    },
  },

  /* ---------------- Use Case C: refund --------------------------------- */
  {
    name: 'refund_payment',
    test: (t, r) => /\brefund|money back|reverse the (payment|charge)\b/i.test(t) && r.entities.orderNumbers.length > 0,
    build: (r) => {
      const orderNumber = r.entities.orderNumbers[0]!;
      // "refund order #4471 in full" outranks any figure elsewhere in the
      // sentence: the amount is then bound to what step 1 actually read, so the
      // planner never invents a money value.
      const wantsFullBalance = /\b(in full|full refund|full amount|entire|whole amount|all of it|completely)\b/i.test(r.rawText);
      const explicitAmount = wantsFullBalance ? undefined : r.entities.amounts[0];
      const steps: PlanStep[] = [
        {
          id: 's1', actionId: 'order.get_details', args: { orderNumber },
          dependsOn: [], rationale: 'Confirm the order exists and find its refundable balance before touching money.',
        },
      ];
      steps.push({
        id: 's2',
        actionId: 'payment.refund',
        args: {
          orderNumber,
          // With no stated amount, bind to the refundable balance the first
          // step actually read. The amount is never guessed.
          amount: explicitAmount ?? '{{s1.output.refundableAmount}}',
          reason: 'Customer request via IntentOS',
        },
        dependsOn: ['s1'],
        rationale: explicitAmount
          ? `Refund the requested ₹${explicitAmount.toLocaleString('en-IN')} against the captured payment.`
          : 'Refund the full remaining refundable balance read from the order.',
      });
      return {
        steps,
        goal: `Refund ${explicitAmount ? `₹${explicitAmount.toLocaleString('en-IN')}` : 'the remaining balance'} on order #${orderNumber}`,
        confidence: explicitAmount ? 0.92 : 0.78,
      };
    },
  },

  /* ---------------- Use Case A: compare products ----------------------- */
  {
    name: 'compare_products',
    test: (t, r) => /\bcompare|versus|\bvs\b|which (one|is better)|difference between\b/i.test(t) && r.entities.skus.length >= 2,
    build: (r) => {
      const attrs = comparisonAttributes(r.rawText);
      return {
        steps: [
          {
            id: 's1', actionId: 'product.compare',
            args: { skus: r.entities.skus.slice(0, 4), attributes: attrs },
            dependsOn: [],
            rationale: `Build a side-by-side comparison across ${attrs.join(', ')}.`,
          },
        ],
        goal: `Compare ${r.entities.skus.length} products on ${attrs.join(', ')}`,
        confidence: 0.93,
      };
    },
  },
  {
    name: 'compare_products_by_search',
    // Fires when the user wants a comparison but named no SKUs: "compare the
    // top 3 wireless headphones under 20000". The plan searches first and binds
    // the comparison to the SKUs that search actually returned, so no product
    // identifier is ever invented by the planner.
    test: (t, r) => /\b(compare|versus|\bvs\b|difference between|which (one|is better))\b/i.test(t) && r.entities.skus.length < 2,
    build: (r) => {
      const attrs = comparisonAttributes(r.rawText);
      const phrase = r.entities.categories[0] ?? r.entities.brands[0] ?? searchPhrase(r.rawText);
      const limit = requestedCount(r.rawText);
      const maxPrice = /\b(under|below|less than|upto|up to|cheaper than|within)\b/i.test(r.rawText)
        ? r.entities.amounts[0]
        : undefined;
      return {
        steps: [
          {
            id: 's1',
            actionId: 'product.search',
            args: {
              query: phrase || undefined,
              category: r.entities.categories[0],
              brand: r.entities.brands[0],
              maxPrice,
              inStockOnly: false,
              limit,
            },
            dependsOn: [],
            rationale: `Find the ${limit} best-rated matches for "${phrase || r.entities.categories[0] || 'the request'}" before comparing anything.`,
          },
          {
            id: 's2',
            actionId: 'product.compare',
            // Bound, not guessed: the comparison runs on exactly the SKUs the
            // search step read out of the database.
            args: { skus: '{{s1.output.skus}}', attributes: attrs },
            dependsOn: ['s1'],
            rationale: `Compare those products side by side across ${attrs.join(', ')}.`,
          },
        ],
        goal: `Compare the top ${limit} ${phrase || r.entities.categories[0] || 'matching products'}${maxPrice ? ` under ₹${maxPrice.toLocaleString('en-IN')}` : ''}`,
        confidence: 0.82,
      };
    },
  },

  /* ---------------- Failed payment volume ------------------------------ */
  {
    name: 'list_failed_payments',
    test: (t) => /\bfail(ed|ing|ures?)\b/i.test(t) && /\b(payment|transaction|charge)s?\b/i.test(t) && !/\bwhy\b/i.test(t),
    build: (r) => {
      const range = r.entities.timeRange ?? defaultRange(r.now);
      return {
        steps: [
          {
            id: 's1', actionId: 'payment.list_failed',
            args: { from: range.from.toISOString(), to: range.to.toISOString(), limit: 50 },
            dependsOn: [], rationale: `List failed payments for ${range.label} with a breakdown by cause.`,
          },
        ],
        goal: `Failed payments for ${range.label}`,
        confidence: 0.9,
      };
    },
  },

  /* ---------------- Reports -------------------------------------------- */
  {
    name: 'generate_report',
    test: (t) => /\b(report|summary|prepare|generate|produce)\b/i.test(t) && !/\bcompare\b/i.test(t),
    build: (r) => {
      const range = r.entities.timeRange ?? defaultRange(r.now);
      const kind = /\bfail|declin\b/i.test(r.rawText)
        ? 'failed_payments'
        : /\binventory|stock\b/i.test(r.rawText)
          ? 'inventory_health'
          : /\brefund\b/i.test(r.rawText)
            ? 'refund_activity'
            : 'sales_summary';
      const steps: PlanStep[] = [
        {
          id: 's1', actionId: 'report.generate',
          args: { kind, from: range.from.toISOString(), to: range.to.toISOString(), periodLabel: range.label },
          dependsOn: [], rationale: `Build a ${kind.replace('_', ' ')} report over ${range.label}.`,
        },
      ];
      if (/\bexport|csv|download\b/i.test(r.rawText)) {
        steps.push({
          id: 's2', actionId: 'report.export',
          args: { reportId: '{{s1.output.reportId}}', format: /\bjson\b/i.test(r.rawText) ? 'json' : 'csv', includeCustomerDetail: false },
          dependsOn: ['s1'], rationale: 'Export the report that was just generated.',
        });
      }
      return { steps, goal: `Generate a ${kind.replace('_', ' ')} report for ${range.label}`, confidence: 0.88 };
    },
  },

  /* ---------------- Revenue / analytics -------------------------------- */
  {
    name: 'revenue_analytics',
    test: (t) => /\b(revenue|sales|turnover|how did we do|performance|aov|average order)\b/i.test(t),
    build: (r) => {
      const range = r.entities.timeRange ?? defaultRange(r.now);
      const groupBy = /\bcategor/i.test(r.rawText) ? 'category' : /\bchannel\b/i.test(r.rawText) ? 'channel' : /\bweek/i.test(r.rawText) ? 'week' : 'day';
      return {
        steps: [
          {
            id: 's1', actionId: 'analytics.get_revenue',
            args: { from: range.from.toISOString(), to: range.to.toISOString(), groupBy, label: range.label },
            dependsOn: [], rationale: `Aggregate revenue for ${range.label}, grouped by ${groupBy}.`,
          },
        ],
        goal: `Revenue for ${range.label} by ${groupBy}`,
        confidence: 0.9,
      };
    },
  },

  /* ---------------- Inventory ------------------------------------------ */
  {
    name: 'adjust_stock',
    test: (t, r) => /\b(add|increase|reduce|decrease|set|adjust)\b/i.test(t) && /\bstock|units|inventory\b/i.test(t) && r.entities.skus.length > 0,
    build: (r) => {
      const sku = r.entities.skus[0]!;
      const m = r.rawText.match(/\b(\d{1,5})\s*(?:units?|pcs?|items?)?\b/i);
      const magnitude = m ? Number(m[1]) : 0;
      const negative = /\b(reduce|decrease|remove|subtract|take)\b/i.test(r.rawText);
      const delta = negative ? -magnitude : magnitude;
      return {
        steps: [
          {
            id: 's1', actionId: 'inventory.update_stock',
            args: { sku, delta, reason: 'Adjustment requested via IntentOS' },
            dependsOn: [], rationale: `Apply a ${delta >= 0 ? '+' : ''}${delta} unit adjustment to ${sku}.`,
          },
        ],
        goal: `Adjust ${sku} stock by ${delta >= 0 ? '+' : ''}${delta}`,
        confidence: magnitude > 0 ? 0.85 : 0.35,
        clarifications: magnitude > 0 ? [] : [{ question: `How many units should I adjust ${sku} by?`, options: [] }],
      };
    },
  },
  {
    name: 'check_stock',
    test: (t) => /\bstock|inventory|low on|running out|reorder|out of stock\b/i.test(t),
    build: (r) => ({
      steps: [
        {
          id: 's1', actionId: 'inventory.check_stock',
          args: {
            skus: r.entities.skus.length ? r.entities.skus : undefined,
            category: r.entities.categories[0],
            belowReorderOnly: /\blow|below|running out|reorder|short\b/i.test(r.rawText),
            limit: 25,
          },
          dependsOn: [], rationale: 'Read current stock levels and flag anything below its reorder point.',
        },
      ],
      goal: 'Check stock levels',
      confidence: 0.86,
    }),
  },

  /* ---------------- Orders --------------------------------------------- */
  {
    name: 'order_details',
    test: (t, r) => r.entities.orderNumbers.length > 0 && /\b(show|open|get|detail|look|find|what.?s in|view)\b/i.test(t),
    build: (r) => ({
      steps: [
        {
          id: 's1', actionId: 'order.get_details', args: { orderNumber: r.entities.orderNumbers[0] },
          dependsOn: [], rationale: 'Open the requested order.',
        },
      ],
      goal: `Open order #${r.entities.orderNumbers[0]}`,
      confidence: 0.95,
    }),
  },
  {
    name: 'list_orders',
    test: (t) => /\border(s)?\b/i.test(t),
    build: (r) => {
      const range = r.entities.timeRange;
      const status = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled', 'refunded']
        .find((s) => new RegExp(`\\b${s}\\b`, 'i').test(r.rawText));
      return {
        steps: [
          {
            id: 's1', actionId: 'order.list',
            args: {
              status,
              from: range?.from.toISOString(), to: range?.to.toISOString(),
              hasFailedPayment: /\bfail/i.test(r.rawText) || undefined,
              limit: 25,
            },
            dependsOn: [], rationale: 'List the matching orders.',
          },
        ],
        goal: `List ${status ?? ''} orders${range ? ` for ${range.label}` : ''}`.replace(/\s+/g, ' ').trim(),
        confidence: 0.82,
      };
    },
  },

  /* ---------------- Product search ------------------------------------- */
  {
    name: 'search_products',
    test: (t) => /\b(product|item|catalog|headphone|laptop|phone|find|search|show me)\b/i.test(t),
    build: (r) => {
      const priceMatch = r.rawText.match(/\bunder\s*(?:₹|rs\.?|inr)?\s*([\d,]+)/i);
      return {
        steps: [
          {
            id: 's1', actionId: 'product.search',
            args: {
              query: extractQuery(r.rawText),
              category: r.entities.categories[0],
              brand: r.entities.brands[0],
              maxPrice: priceMatch ? Number(priceMatch[1]!.replace(/,/g, '')) : undefined,
              inStockOnly: /\bin stock|available\b/i.test(r.rawText) || undefined,
              limit: 12,
            },
            dependsOn: [], rationale: 'Search the catalogue for matching products.',
          },
        ],
        goal: 'Search the product catalogue',
        confidence: 0.75,
      };
    },
  },
];

function buildDeterministicPlan(req: PlanRequest): { plan: Plan; intent: StructuredIntent } {
  const text = req.rawText;
  const available = req.catalogue.map((a) => a.id);

  for (const matcher of MATCHERS) {
    if (!matcher.test(text, req)) continue;

    const built = matcher.build(req);
    // Respect the permission-filtered catalogue: if the user cannot run an
    // action, do not propose it. (The permission engine still re-checks.)
    const usable = built.steps.every((s) => has(available, s.actionId));
    if (!usable) {
      const blocked = built.steps.find((s) => !has(available, s.actionId))!;
      return {
        intent: {
          intent: matcher.name,
          entities: req.entities as unknown as Record<string, unknown>,
          timeRange: null,
          confidence: built.confidence,
        },
        plan: {
          goal: built.goal,
          steps: [],
          clarifications: [
            {
              question: `Your role (${req.role}) cannot run "${blocked.actionId}", which this request needs. Ask a Manager or Admin to run it.`,
              options: [],
            },
          ],
          confidence: built.confidence,
          notes: `Blocked: ${blocked.actionId} is outside the ${req.role} catalogue.`,
        },
      };
    }

    return {
      intent: {
        intent: matcher.name,
        entities: {
          orderNumbers: req.entities.orderNumbers,
          paymentRefs: req.entities.paymentRefs,
          skus: req.entities.skus,
          amounts: req.entities.amounts,
        },
        timeRange: req.entities.timeRange
          ? {
              from: req.entities.timeRange.from.toISOString(),
              to: req.entities.timeRange.to.toISOString(),
              label: req.entities.timeRange.label,
            }
          : null,
        confidence: built.confidence,
      },
      plan: {
        goal: built.goal,
        steps: built.steps,
        clarifications: built.clarifications ?? [],
        confidence: built.confidence,
        notes: `Matched rule "${matcher.name}".`,
      },
    };
  }

  // Nothing matched: ask rather than guess.
  return {
    intent: { intent: 'unknown', entities: {}, timeRange: null, confidence: 0.1 },
    plan: {
      goal: 'Understand what the user is asking for',
      steps: [],
      clarifications: [
        {
          question: "I could not map that to an operation I can perform. What would you like to do?",
          options: [
            'Diagnose a failed payment',
            'Compare products',
            'Check stock levels',
            'Generate a report',
          ],
        },
      ],
      confidence: 0.1,
      notes: 'No rule matched the utterance.',
    },
  };
}

const STOPWORDS = new Set([
  'show', 'me', 'the', 'a', 'an', 'find', 'search', 'for', 'all', 'please',
  'list', 'get', 'what', 'which', 'products', 'product', 'items', 'under', 'with',
]);

function extractQuery(text: string): string | undefined {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  return words.length ? words.slice(0, 3).join(' ') : undefined;
}
