import { z } from 'zod';
import { defineAction } from '../define';
import { outputMatchesSchema, predicate, pass, fail } from '../predicates';
import { connectDB } from '@/lib/db/connect';
import { Product } from '@/models';
import { IntentOSError } from '@/types/errors';
import { stockAdjustmentMagnitudeGuard } from '@/lib/permissions/guards';

const checkInput = z.object({
  skus: z.array(z.string().min(2).max(32)).max(20).optional(),
  category: z.string().max(60).optional(),
  belowReorderOnly: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(25),
});

const stockRowSchema = z.object({
  sku: z.string(), name: z.string(), category: z.string(), warehouse: z.string(),
  stock: z.number(), reorderLevel: z.number(), headroom: z.number(),
  belowReorder: z.boolean(), unitsSold30d: z.number(),
  daysOfCoverRemaining: z.number().nullable(),
});

const checkOutput = z.object({
  items: z.array(stockRowSchema),
  total: z.number(),
  belowReorderCount: z.number(),
  summary: z.string(),
});

export const inventoryCheckStock = defineAction({
  id: 'inventory.check_stock',
  version: 1,
  title: 'Check stock levels',
  description:
    'Report current stock for specific SKUs, a category, or everything below its reorder level, including an estimated days-of-cover based on 30-day sales velocity.',
  examples: ['what is low on stock', 'stock level for AUD-NC700'],
  sideEffect: 'read',
  input: checkInput,
  output: checkOutput,
  permissions: ['inventory:read'],
  idempotent: true,
  maxRetries: 2,
  postconditions: [outputMatchesSchema(checkOutput)],
  async execute(input) {
    await connectDB();
    const filter: Record<string, unknown> = { active: true };
    if (input.skus?.length) filter.sku = { $in: input.skus.map((s) => s.toUpperCase()) };
    if (input.category) filter.category = input.category;
    if (input.belowReorderOnly) filter.$expr = { $lt: ['$stock', '$reorderLevel'] };

    const [docs, total, belowCount] = await Promise.all([
      Product.find(filter).sort({ stock: 1 }).limit(input.limit).lean(),
      Product.countDocuments(filter),
      Product.countDocuments({ active: true, $expr: { $lt: ['$stock', '$reorderLevel'] } }),
    ]);

    const items = docs.map((p) => {
      const perDay = p.unitsSold30d / 30;
      return {
        sku: p.sku, name: p.name, category: p.category, warehouse: p.warehouse,
        stock: p.stock, reorderLevel: p.reorderLevel, headroom: p.stock - p.reorderLevel,
        belowReorder: p.stock < p.reorderLevel, unitsSold30d: p.unitsSold30d,
        daysOfCoverRemaining: perDay > 0 ? Math.round((p.stock / perDay) * 10) / 10 : null,
      };
    });

    return {
      items, total, belowReorderCount: belowCount,
      summary: `${items.length} SKU(s) shown; ${items.filter((i) => i.belowReorder).length} below reorder level (${belowCount} catalogue-wide).`,
    };
  },
  ui: {
    route: '/inventory',
    directive: (input, output) => [
      { type: 'NAVIGATE' as const, route: '/inventory', reason: 'Showing stock levels' },
      {
        type: 'UPDATE_FILTERS' as const, scope: 'inventory' as const,
        filters: {
          category: input.category ?? null,
          belowReorderOnly: input.belowReorderOnly,
          matchedSkus: output.items.map((i) => i.sku).join(','),
        },
      },
    ],
  },
  audit: { summarize: (_i, o) => `Checked stock → ${o?.summary ?? 'no result'}` },
});

const updateInput = z.object({
  sku: z.string().min(2).max(32),
  delta: z.number().int().describe('Signed change in units, e.g. -5 or +120'),
  reason: z.string().min(1).max(200).default('Manual adjustment'),
});

const updateOutput = z.object({
  sku: z.string(), name: z.string(),
  previousStock: z.number(), newStock: z.number(), delta: z.number(),
  belowReorder: z.boolean(), message: z.string(),
});

export const inventoryUpdateStock = defineAction({
  id: 'inventory.update_stock',
  version: 1,
  title: 'Adjust stock level',
  description:
    'Apply a signed adjustment to a SKU\'s stock (negative to decrease, positive to increase). Stock can never be driven below zero.',
  examples: ['add 50 units of AUD-PULSE5', 'reduce CMP-MON27 stock by 3'],
  sideEffect: 'write',
  input: updateInput,
  output: updateOutput,
  permissions: ['inventory:write'],
  guards: [stockAdjustmentMagnitudeGuard],
  idempotent: false,
  maxRetries: 0,
  preconditions: [
    predicate<z.infer<typeof updateInput>>(
      'sku_exists_and_adjustment_is_legal',
      'The SKU exists and the adjustment would not drive stock negative.',
      async ({ input }) => {
        await connectDB();
        const p = await Product.findOne({ sku: input.sku.toUpperCase() }).lean();
        if (!p) return fail(`SKU ${input.sku} does not exist.`);
        if (input.delta === 0) return fail('A zero adjustment does nothing.');
        return p.stock + input.delta >= 0
          ? pass(`${p.stock} + ${input.delta} = ${p.stock + input.delta}`)
          : fail(`Stock is ${p.stock}; an adjustment of ${input.delta} would make it negative.`);
      },
    ),
  ],
  postconditions: [
    outputMatchesSchema(updateOutput),
    /**
     * The textbook verification case: re-read the product and confirm the
     * persisted stock equals previousStock + delta. The executor does not take
     * the action's word for it.
     */
    predicate<z.infer<typeof updateInput>, z.infer<typeof updateOutput>>(
      'stock_matches_expected_value',
      'Re-reading the product shows exactly the expected new stock level.',
      async ({ output }) => {
        if (!output) return fail('No output produced.');
        await connectDB();
        const p = await Product.findOne({ sku: output.sku }).lean();
        if (!p) return fail(`Product ${output.sku} disappeared after the write.`);
        const expected = output.previousStock + output.delta;
        return p.stock === expected
          ? pass(`Stock verified at ${p.stock} (was ${output.previousStock}, delta ${output.delta}).`)
          : fail(`Expected stock ${expected} but the database holds ${p.stock}.`);
      },
    ),
  ],
  async execute(input, context) {
    await connectDB();
    const sku = input.sku.toUpperCase();

    if (context.dryRun) {
      const p = await Product.findOne({ sku }).lean();
      if (!p) throw notFound(sku);
      return {
        sku, name: p.name, previousStock: p.stock, newStock: p.stock + input.delta,
        delta: input.delta, belowReorder: p.stock + input.delta < p.reorderLevel,
        message: 'Dry run — stock unchanged.',
      };
    }

    // Atomic and guarded: the $expr prevents a concurrent decrement from
    // driving stock below zero between the precondition and this write.
    const updated = await Product.findOneAndUpdate(
      { sku, $expr: { $gte: [{ $add: ['$stock', input.delta] }, 0] } },
      { $inc: { stock: input.delta } },
      { returnDocument: 'after' },
    ).lean();

    if (!updated) {
      const exists = await Product.exists({ sku });
      if (!exists) throw notFound(sku);
      throw new IntentOSError({
        kind: 'CONFLICT',
        message: `Adjustment of ${input.delta} would drive ${sku} below zero`,
        userMessage: `Stock for ${sku} changed while this ran; the adjustment would have made it negative.`,
        details: { sku, delta: input.delta },
        suggestedStrategy: 'ask_user',
      });
    }

    context.log(`Adjusted ${sku} by ${input.delta} → ${updated.stock}`, { reason: input.reason });

    return {
      sku, name: updated.name,
      previousStock: updated.stock - input.delta,
      newStock: updated.stock,
      delta: input.delta,
      belowReorder: updated.stock < updated.reorderLevel,
      message: `${sku} stock moved from ${updated.stock - input.delta} to ${updated.stock}.`,
    };
  },
  async compensate(_input, output) {
    await connectDB();
    await Product.updateOne({ sku: output.sku }, { $inc: { stock: -output.delta } });
  },
  ui: {
    route: '/inventory',
    directive: (_i, output) => [
      { type: 'NAVIGATE' as const, route: '/inventory', reason: 'Showing the adjusted SKU' },
      { type: 'HIGHLIGHT' as const, target: `sku-${output.sku}`, label: `${output.delta > 0 ? '+' : ''}${output.delta} units`, durationMs: 6000 },
      {
        type: 'SHOW_NOTIFICATION' as const,
        level: output.belowReorder ? ('warning' as const) : ('success' as const),
        message: output.message,
        description: output.belowReorder ? `${output.sku} is now below its reorder level.` : undefined,
      },
    ],
  },
  audit: {
    summarize: (input, output) =>
      output
        ? `Stock ${input.sku}: ${output.previousStock} → ${output.newStock} (${input.reason}).`
        : `Attempted stock change ${input.delta} on ${input.sku}.`,
  },
});

function notFound(sku: string): IntentOSError {
  return new IntentOSError({
    kind: 'NOT_FOUND',
    message: `SKU ${sku} not found`,
    userMessage: `There is no product with SKU ${sku}.`,
    details: { sku },
    suggestedStrategy: 'ask_user',
  });
}
