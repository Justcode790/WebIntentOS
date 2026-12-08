import { connectDB } from '@/lib/db/connect';
import { Order, Payment, Product } from '@/models';
import { localDateString, resolveDateRange, type ResolvedRange } from './dates';

/**
 * Entity grounding.
 *
 * Resolves what the user is pointing at BEFORE any plan is generated, using
 * real database lookups and the UI context the client supplies (which page
 * they are on, what they have selected). The planner receives only concrete,
 * verified identifiers - it is never in a position to invent an order number
 * or guess which product "this one" means.
 *
 * Anything that cannot be resolved confidently becomes a clarification
 * question rather than an assumption.
 */

export interface ClientContext {
  route?: string;
  /** Entity the user currently has open. */
  focusedEntity?: { type: 'order' | 'payment' | 'product' | 'report'; id: string };
  /** Multi-select on a list page, e.g. three ticked products. */
  selectedSkus?: string[];
  selectedOrderNumbers?: string[];
  /** Most recent entities the user looked at this session. */
  recentOrderNumbers?: string[];
}

export interface GroundedEntities {
  orderNumbers: string[];
  paymentRefs: string[];
  skus: string[];
  amounts: number[];
  timeRange: ResolvedRange | null;
  /** Catalogue terms recognised in the text (category/brand). */
  categories: string[];
  brands: string[];
}

export interface GroundingResult {
  entities: GroundedEntities;
  notes: string[];
  /** Blocking questions: the plan cannot be built until these are answered. */
  clarifications: { question: string; options: string[] }[];
}

const ORDER_PATTERNS = [
  /\border\s*#?\s*(\d{3,8})\b/gi,
  /#(\d{3,8})\b/g,
];
const PAYMENT_PATTERN = /\b(pay_[a-z0-9]{3,20})\b/gi;
const SKU_PATTERN = /\b([A-Z]{3}-[A-Z0-9]{2,10})\b/g;
const AMOUNT_PATTERNS = [
  /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/gi,
  /\b([\d,]{3,})\s*(?:rupees|rs)\b/gi,
];

const DEMONSTRATIVE = /\b(this|that|these|those|it|the one|the same)\b/i;
const PLURAL_DEMONSTRATIVE = /\b(these|those|both|all three|these three|the three)\b/i;

export async function groundIntent(
  rawText: string,
  context: ClientContext = {},
  now: Date = new Date(),
): Promise<GroundingResult> {
  await connectDB();

  const text = rawText.trim();
  const notes: string[] = [];
  const clarifications: { question: string; options: string[] }[] = [];

  // --- Explicit identifiers in the text ---------------------------------
  const orderNumbers = new Set<string>();
  for (const p of ORDER_PATTERNS) {
    for (const m of text.matchAll(p)) if (m[1]) orderNumbers.add(m[1]);
  }
  const paymentRefs = new Set<string>(
    [...text.matchAll(PAYMENT_PATTERN)].map((m) => m[1]!.toLowerCase()),
  );
  const skus = new Set<string>([...text.toUpperCase().matchAll(SKU_PATTERN)].map((m) => m[1]!));

  const amounts: number[] = [];
  for (const p of AMOUNT_PATTERNS) {
    for (const m of text.matchAll(p)) {
      const n = Number(m[1]!.replace(/,/g, ''));
      if (Number.isFinite(n) && n > 0) amounts.push(n);
    }
  }
  // A bare number introduced by a price qualifier, e.g. "under 20000".
  if (amounts.length === 0) {
    for (const m of text.matchAll(
      /\b(?:under|below|less than|upto|up to|cheaper than|within|over|above|more than)\s+(?:rs\.?|inr|₹)?\s*(\d[\d,]{2,9})(?:\.\d{1,2})?\b/gi,
    )) {
      const n = Number(m[1]!.replace(/,/g, ''));
      if (Number.isFinite(n) && n > 0 && !orderNumbers.has(m[1]!)) amounts.push(n);
    }
  }
  // A bare large number with no currency marker, e.g. "refund 12400".
  if (amounts.length === 0 && /\brefund\b/i.test(text)) {
    for (const m of text.matchAll(/\b(\d{3,8})(?:\.\d{1,2})?\b/g)) {
      const n = Number(m[1]);
      if (!orderNumbers.has(m[1]!) && n >= 100) amounts.push(n);
    }
  }

  // --- Demonstratives resolved from UI context ---------------------------
  if (orderNumbers.size === 0 && paymentRefs.size === 0 && DEMONSTRATIVE.test(text)) {
    if (context.focusedEntity?.type === 'order') {
      orderNumbers.add(context.focusedEntity.id);
      notes.push(`"${matchedWord(text, DEMONSTRATIVE)}" resolved to the order you have open (#${context.focusedEntity.id}).`);
    } else if (context.focusedEntity?.type === 'payment') {
      paymentRefs.add(context.focusedEntity.id);
      notes.push(`Resolved to the payment you have open (${context.focusedEntity.id}).`);
    } else if (context.selectedOrderNumbers?.length === 1) {
      orderNumbers.add(context.selectedOrderNumbers[0]!);
      notes.push(`Resolved to your selected order #${context.selectedOrderNumbers[0]}.`);
    } else if (context.recentOrderNumbers?.length === 1) {
      orderNumbers.add(context.recentOrderNumbers[0]!);
      notes.push(`Resolved to the order you last opened (#${context.recentOrderNumbers[0]}).`);
    } else if (/\border|refund|payment|fail/i.test(text)) {
      clarifications.push({
        question: 'Which order do you mean?',
        options: (context.recentOrderNumbers ?? context.selectedOrderNumbers ?? []).slice(0, 5).map((o) => `#${o}`),
      });
      notes.push('A demonstrative referred to an order, but nothing was open or selected.');
    }
  }

  // --- "these three products" -------------------------------------------
  if (skus.size === 0 && PLURAL_DEMONSTRATIVE.test(text) && /\bproducts?|items?\b/i.test(text)) {
    const selected = context.selectedSkus ?? [];
    if (selected.length >= 2) {
      for (const s of selected) skus.add(s.toUpperCase());
      notes.push(`"${matchedWord(text, PLURAL_DEMONSTRATIVE)}" resolved to your ${selected.length} selected products.`);
    } else {
      const requested = /\bthree\b/i.test(text) ? 3 : /\btwo\b|\bboth\b/i.test(text) ? 2 : 2;
      clarifications.push({
        question: `Which ${requested} products should I compare? Select them on the Products page, or name them.`,
        options: [],
      });
      notes.push('A plural demonstrative referred to products, but none were selected.');
    }
  }

  // --- Product names mentioned in prose ----------------------------------
  if (skus.size === 0) {
    const named = await matchProductsByName(text);
    for (const p of named) skus.add(p.sku);
    if (named.length) notes.push(`Matched product name(s): ${named.map((p) => p.name).join(', ')}.`);
  }

  // --- Verify every explicit identifier actually exists -------------------
  const verifiedOrders: string[] = [];
  for (const num of orderNumbers) {
    const exists = await Order.exists({ orderNumber: num });
    if (exists) verifiedOrders.push(num);
    else {
      clarifications.push({ question: `There is no order #${num}. Did you mean a different one?`, options: [] });
      notes.push(`Order #${num} does not exist; refusing to plan against it.`);
    }
  }

  const verifiedPayments: string[] = [];
  for (const ref of paymentRefs) {
    const exists = await Payment.exists({ paymentRef: ref });
    if (exists) verifiedPayments.push(ref);
    else notes.push(`Payment ${ref} does not exist.`);
  }

  const verifiedSkus: string[] = [];
  for (const sku of skus) {
    const exists = await Product.exists({ sku });
    if (exists) verifiedSkus.push(sku);
    else notes.push(`SKU ${sku} is not in the catalogue.`);
  }

  // --- Dates --------------------------------------------------------------
  const timeRange = resolveDateRange(text, now);
  if (timeRange) {
    notes.push(
      `"${timeRange.matched}" resolved to ${localDateString(timeRange.from)} → ${localDateString(timeRange.to)} (IST).`,
    );
  }

  // --- Catalogue vocabulary -----------------------------------------------
  const [categories, brands] = await Promise.all([
    matchVocabulary(text, 'category'),
    matchVocabulary(text, 'brand'),
  ]);

  return {
    entities: {
      orderNumbers: verifiedOrders,
      paymentRefs: verifiedPayments,
      skus: verifiedSkus,
      amounts,
      timeRange,
      categories,
      brands,
    },
    notes,
    clarifications,
  };
}

async function matchProductsByName(text: string): Promise<{ sku: string; name: string }[]> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  if (words.length === 0) return [];

  const products = await Product.find({ active: true }).select('sku name brand').lean();
  const scored = products
    .map((p) => {
      const haystack = `${p.name} ${p.brand}`.toLowerCase();
      const score = words.filter((w) => haystack.includes(w)).length;
      return { sku: p.sku, name: p.name, score };
    })
    .filter((p) => p.score >= 2)
    .sort((a, b) => b.score - a.score);

  // Only confident matches; a single weak keyword is not grounds for action.
  return scored.slice(0, 4).filter((p) => p.score === scored[0]!.score);
}

async function matchVocabulary(text: string, field: 'category' | 'brand'): Promise<string[]> {
  const values = (await Product.distinct(field)) as string[];
  const lower = text.toLowerCase();
  return values.filter((v) => lower.includes(v.toLowerCase()));
}

function matchedWord(text: string, re: RegExp): string {
  return text.match(re)?.[0] ?? 'it';
}
