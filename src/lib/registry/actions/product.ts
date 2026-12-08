import { z } from 'zod';
import { defineAction } from '../define';
import { fail, outputMatchesSchema, pass, predicate, returnedAtLeast } from '../predicates';
import { connectDB } from '@/lib/db/connect';
import { Product } from '@/models';
import { plain } from '@/lib/db/serialize';
import { IntentOSError } from '@/types/errors';

const productSummarySchema = z.object({
  id: z.string(),
  sku: z.string(),
  name: z.string(),
  category: z.string(),
  brand: z.string(),
  price: z.number(),
  rating: z.number(),
  ratingCount: z.number(),
  stock: z.number(),
  reorderLevel: z.number(),
  belowReorder: z.boolean(),
  attributes: z.record(z.string(), z.string()).default({}),
});

const searchInput = z.object({
  query: z.string().max(160).optional().describe('Free text matched against name, brand and SKU'),
  category: z.string().max(60).optional(),
  brand: z.string().max(60).optional(),
  minPrice: z.number().min(0).optional(),
  maxPrice: z.number().min(0).optional(),
  minRating: z.number().min(0).max(5).optional(),
  inStockOnly: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).default(12),
});

const searchOutput = z.object({
  products: z.array(productSummarySchema),
  /**
   * The matched SKUs on their own, so a later step can bind to
   * `{{step.output.skus}}`. Without it a plan could only compare products the
   * user named literally, and the planner would have to invent SKUs - which it
   * must never do.
   */
  skus: z.array(z.string()),
  total: z.number(),
  appliedFilters: z.record(z.string(), z.unknown()),
});

export const productSearch = defineAction({
  id: 'product.search',
  version: 1,
  title: 'Search products',
  description:
    'Find products in the catalogue by free text, category, brand, price band, rating or stock availability. Use this first whenever the user names products loosely ("the SonicWave headphones", "cheap earbuds") so later steps can work with concrete SKUs.',
  examples: ['show me headphones under 20000', 'which Kinetic products are low on stock'],
  sideEffect: 'read',
  input: searchInput,
  output: searchOutput,
  permissions: ['product:read'],
  idempotent: true,
  maxRetries: 2,
  postconditions: [outputMatchesSchema(searchOutput)],
  async execute(input) {
    await connectDB();
    const filter: Record<string, unknown> = { active: true };
    if (input.category) filter.category = new RegExp(`^${escapeRegex(input.category)}$`, 'i');
    if (input.brand) filter.brand = new RegExp(`^${escapeRegex(input.brand)}$`, 'i');
    if (input.minRating !== undefined) filter.rating = { $gte: input.minRating };
    if (input.inStockOnly) filter.stock = { $gt: 0 };
    if (input.minPrice !== undefined || input.maxPrice !== undefined) {
      filter.price = {
        ...(input.minPrice !== undefined ? { $gte: input.minPrice } : {}),
        ...(input.maxPrice !== undefined ? { $lte: input.maxPrice } : {}),
      };
    }
    if (input.query) {
      /**
       * Matched term by term rather than as one literal string: "wireless
       * headphones" should find a product whose name carries both words in
       * either order, and should not fail just because the catalogue spells it
       * "Pulse 5 Wireless Headphones". Terms are AND-ed, each may match any of
       * name / brand / sku / category.
       */
      const terms = input.query
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 3)
        .slice(0, 6);
      const clauses = (terms.length ? terms : [input.query]).map((term) => {
        const rx = new RegExp(escapeRegex(term), 'i');
        return { $or: [{ name: rx }, { brand: rx }, { sku: rx }, { category: rx }] };
      });
      filter.$and = clauses;
    }

    const [docs, total] = await Promise.all([
      Product.find(filter).sort({ rating: -1, unitsSold30d: -1 }).limit(input.limit).lean(),
      Product.countDocuments(filter),
    ]);

    return {
      products: docs.map(toSummary),
      skus: docs.map((d) => d.sku),
      total,
      appliedFilters: plain(input) as Record<string, unknown>,
    };
  },
  ui: {
    route: '/products',
    directive: (input, output) => ({
      type: 'UPDATE_FILTERS' as const,
      scope: 'products' as const,
      filters: {
        q: input.query ?? null,
        category: input.category ?? null,
        brand: input.brand ?? null,
        minPrice: input.minPrice ?? null,
        maxPrice: input.maxPrice ?? null,
        inStockOnly: input.inStockOnly ?? null,
        matchedSkus: output.products.map((p) => p.sku).join(','),
      },
    }),
  },
  audit: {
    summarize: (input, output) =>
      `Searched products (${JSON.stringify(stripUndefined(input))}) → ${output?.total ?? 0} match(es).`,
  },
});

const compareInput = z.object({
  skus: z
    .array(z.string().min(2).max(32))
    .min(2)
    .max(4)
    .describe('Exactly the SKUs to compare, 2 to 4 of them'),
  attributes: z
    .array(z.enum(['price', 'rating', 'stock', 'value', 'availability']))
    .min(1)
    .default(['price', 'rating', 'stock']),
});

const comparisonCellSchema = z.object({
  sku: z.string(),
  value: z.union([z.number(), z.string()]),
  display: z.string(),
  isBest: z.boolean(),
});

const compareOutput = z.object({
  title: z.string(),
  products: z.array(productSummarySchema),
  rows: z.array(
    z.object({
      attribute: z.string(),
      label: z.string(),
      /** Whether a higher or lower raw value is better, for the winner badge. */
      better: z.enum(['higher', 'lower']),
      cells: z.array(comparisonCellSchema),
    }),
  ),
  chartData: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
  verdict: z.string(),
});

export const productCompare = defineAction({
  id: 'product.compare',
  version: 1,
  title: 'Compare products',
  description:
    'Build a side-by-side comparison of 2 to 4 products by SKU across price, rating, stock and value. Requires concrete SKUs, so run product.search first if the user referred to products by description rather than SKU.',
  examples: ['compare these three products', 'which of these two is better value'],
  sideEffect: 'read',
  input: compareInput,
  output: compareOutput,
  permissions: ['product:read'],
  idempotent: true,
  maxRetries: 2,
  preconditions: [
    predicate('skus_are_distinct', 'The SKUs to compare must be distinct.', ({ input }) => {
      const skus = (input as z.infer<typeof compareInput>).skus.map((s) => s.toUpperCase());
      return new Set(skus).size === skus.length
        ? pass()
        : fail('The same SKU was listed more than once.');
    }),
  ],
  postconditions: [
    outputMatchesSchema(compareOutput),
    returnedAtLeast(2, (o: z.infer<typeof compareOutput>) => o.products),
    predicate<z.infer<typeof compareInput>, z.infer<typeof compareOutput>>(
      'all_requested_skus_present',
      'Every requested SKU appears in the comparison.',
      ({ input, output }) => {
        if (!output) return fail('No output produced.');
        const got = new Set(output.products.map((p) => p.sku.toUpperCase()));
        const missing = input.skus.map((s) => s.toUpperCase()).filter((s) => !got.has(s));
        return missing.length === 0
          ? pass(`All ${input.skus.length} SKUs compared.`)
          : fail(`Missing from comparison: ${missing.join(', ')}`);
      },
    ),
  ],
  async execute(input) {
    await connectDB();
    const wanted = input.skus.map((s) => s.toUpperCase());
    const docs = await Product.find({ sku: { $in: wanted } }).lean();

    if (docs.length !== wanted.length) {
      const found = new Set(docs.map((d) => d.sku));
      throw new IntentOSError({
        kind: 'NOT_FOUND',
        message: `Products not found: ${wanted.filter((s) => !found.has(s)).join(', ')}`,
        userMessage: `I could not find these SKUs: ${wanted.filter((s) => !found.has(s)).join(', ')}.`,
        details: { missing: wanted.filter((s) => !found.has(s)) },
        suggestedStrategy: 'ask_user',
      });
    }

    const products = docs.map(toSummary);
    const metrics: Record<string, { label: string; better: 'higher' | 'lower'; get: (p: typeof products[number]) => number; fmt: (n: number) => string }> = {
      price: { label: 'Price', better: 'lower', get: (p) => p.price, fmt: (n) => `₹${n.toLocaleString('en-IN')}` },
      rating: { label: 'Customer rating', better: 'higher', get: (p) => p.rating, fmt: (n) => `${n.toFixed(1)} / 5` },
      stock: { label: 'Units in stock', better: 'higher', get: (p) => p.stock, fmt: (n) => `${n} units` },
      value: { label: 'Rating per ₹1,000', better: 'higher', get: (p) => (p.rating / p.price) * 1000, fmt: (n) => n.toFixed(3) },
      availability: { label: 'Stock headroom vs reorder level', better: 'higher', get: (p) => p.stock - p.reorderLevel, fmt: (n) => (n >= 0 ? `+${n}` : `${n}`) },
    };

    const rows = input.attributes.map((attr) => {
      const m = metrics[attr]!;
      const values = products.map((p) => m.get(p));
      const best = m.better === 'higher' ? Math.max(...values) : Math.min(...values);
      return {
        attribute: attr,
        label: m.label,
        better: m.better,
        cells: products.map((p) => {
          const v = m.get(p);
          return { sku: p.sku, value: Number(v.toFixed(4)), display: m.fmt(v), isBest: v === best };
        }),
      };
    });

    // Normalised 0-100 chart series so attributes with different units are comparable.
    const chartData = input.attributes.map((attr) => {
      const m = metrics[attr]!;
      const values = products.map((p) => m.get(p));
      const min = Math.min(...values);
      const max = Math.max(...values);
      const span = max - min || 1;
      const row: Record<string, string | number> = { attribute: m.label };
      products.forEach((p, i) => {
        const raw = values[i]!;
        const norm = ((raw - min) / span) * 100;
        row[p.sku] = Math.round(m.better === 'higher' ? norm : 100 - norm);
      });
      return row;
    });

    const wins = new Map<string, number>();
    for (const row of rows) for (const c of row.cells) if (c.isBest) wins.set(c.sku, (wins.get(c.sku) ?? 0) + 1);
    const ranked = [...wins.entries()].sort((a, b) => b[1] - a[1]);
    const leader = ranked[0];
    const leadProduct = products.find((p) => p.sku === leader?.[0]);
    const verdict = leader
      ? `${leadProduct?.name ?? leader[0]} leads on ${leader[1]} of ${rows.length} compared attributes.` +
        (ranked[1] && ranked[1][1] === leader[1] ? ' The comparison is close — no single product wins outright.' : '')
      : 'No clear leader across the compared attributes.';

    return {
      title: `Comparison: ${products.map((p) => p.name).join(' vs ')}`,
      products,
      rows,
      chartData,
      verdict,
    };
  },
  ui: {
    route: '/products',
    directive: (_input, output) => [
      { type: 'NAVIGATE' as const, route: '/products', reason: 'Showing the product comparison' },
      { type: 'SHOW_COMPARISON' as const, title: output.title, payload: output },
    ],
  },
  audit: {
    summarize: (input, output) =>
      `Compared ${input.skus.join(', ')} across ${input.attributes.join(', ')}.` +
      (output ? ` Verdict: ${output.verdict}` : ''),
  },
});

function toSummary(d: {
  _id: unknown; sku: string; name: string; category: string; brand: string;
  price: number; rating: number; ratingCount: number; stock: number; reorderLevel: number;
  attributes?: Map<string, string> | Record<string, string>;
}) {
  const attrs =
    d.attributes instanceof Map ? Object.fromEntries(d.attributes) : (d.attributes ?? {});
  return {
    id: String(d._id), sku: d.sku, name: d.name, category: d.category, brand: d.brand,
    price: d.price, rating: d.rating, ratingCount: d.ratingCount, stock: d.stock,
    reorderLevel: d.reorderLevel, belowReorder: d.stock < d.reorderLevel,
    attributes: attrs as Record<string, string>,
  };
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function stripUndefined(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}
