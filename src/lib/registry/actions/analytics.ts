import { z } from 'zod';
import { Types } from 'mongoose';
import { defineAction } from '../define';
import { outputMatchesSchema, predicate, pass, fail } from '../predicates';
import { connectDB } from '@/lib/db/connect';
import { Order, Payment, Product, Report } from '@/models';
import { IntentOSError } from '@/types/errors';
import { formatINR } from '@/lib/utils';

/* ------------------------------------------------------------------ */
/* analytics.get_revenue                                               */
/* ------------------------------------------------------------------ */

const revenueInput = z.object({
  from: z.string().describe('ISO datetime, inclusive start of the window'),
  to: z.string().describe('ISO datetime, inclusive end of the window'),
  groupBy: z.enum(['day', 'week', 'category', 'channel']).default('day'),
  label: z.string().max(60).default('selected period'),
});

const revenueOutput = z.object({
  periodLabel: z.string(),
  from: z.string(), to: z.string(),
  totals: z.object({
    grossRevenue: z.number(), netRevenue: z.number(), refunded: z.number(),
    orderCount: z.number(), averageOrderValue: z.number(),
    failedPaymentCount: z.number(), failedPaymentValue: z.number(),
    paymentSuccessRate: z.number(),
  }),
  series: z.array(z.object({ bucket: z.string(), revenue: z.number(), orders: z.number() })),
  groupBy: z.string(),
});

export const analyticsGetRevenue = defineAction({
  id: 'analytics.get_revenue',
  version: 1,
  title: 'Get revenue analytics',
  description:
    'Aggregate revenue, order count, refunds and payment success rate over a date window, bucketed by day, week, category or channel. Use whenever the user asks how the business performed over a period.',
  examples: ['revenue last month', 'how did we do this week by category'],
  sideEffect: 'read',
  input: revenueInput,
  output: revenueOutput,
  permissions: ['analytics:read'],
  idempotent: true,
  maxRetries: 2,
  preconditions: [
    predicate<z.infer<typeof revenueInput>>('range_is_valid', 'The date range is well-formed.', ({ input }) => {
      const f = new Date(input.from); const t = new Date(input.to);
      if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) return fail('Dates could not be parsed.');
      return f <= t ? pass(`${f.toISOString()} → ${t.toISOString()}`) : fail('"from" is after "to".');
    }),
  ],
  postconditions: [
    outputMatchesSchema(revenueOutput),
    predicate<z.infer<typeof revenueInput>, z.infer<typeof revenueOutput>>(
      'series_sums_to_total',
      'The bucketed series adds up to the reported gross revenue.',
      ({ output }) => {
        if (!output) return fail('No output produced.');
        if (output.groupBy === 'category') return pass('Category buckets double-count multi-item orders by design.');
        const sum = Math.round(output.series.reduce((s, b) => s + b.revenue, 0));
        const total = Math.round(output.totals.grossRevenue);
        return Math.abs(sum - total) <= 1
          ? pass(`Series sums to ${formatINR(sum)}, matching the total.`)
          : fail(`Series sums to ${sum} but the total says ${total}.`);
      },
    ),
  ],
  async execute(input) {
    await connectDB();
    const from = new Date(input.from);
    const to = new Date(input.to);
    const paidStatuses = ['confirmed', 'shipped', 'delivered', 'partially_refunded', 'refunded'];
    const match = { placedAt: { $gte: from, $lte: to }, status: { $in: paidStatuses } };

    const [totalsAgg, failedAgg, allAttempts] = await Promise.all([
      Order.aggregate<{ gross: number; refunded: number; count: number }>([
        { $match: match },
        { $group: { _id: null, gross: { $sum: '$total' }, refunded: { $sum: '$refundedAmount' }, count: { $sum: 1 } } },
      ]),
      Payment.aggregate<{ count: number; value: number }>([
        { $match: { status: 'failed', initiatedAt: { $gte: from, $lte: to } } },
        { $group: { _id: null, count: { $sum: 1 }, value: { $sum: '$amount' } } },
      ]),
      Payment.countDocuments({ initiatedAt: { $gte: from, $lte: to } }),
    ]);

    const gross = totalsAgg[0]?.gross ?? 0;
    const refunded = totalsAgg[0]?.refunded ?? 0;
    const orderCount = totalsAgg[0]?.count ?? 0;
    const failedCount = failedAgg[0]?.count ?? 0;

    let series: { bucket: string; revenue: number; orders: number }[];
    if (input.groupBy === 'category') {
      const agg = await Order.aggregate<{ _id: string; revenue: number; orders: number }>([
        { $match: match },
        { $unwind: '$items' },
        { $lookup: { from: 'products', localField: 'items.productId', foreignField: '_id', as: 'p' } },
        { $unwind: '$p' },
        { $group: { _id: '$p.category', revenue: { $sum: '$items.lineTotal' }, orders: { $addToSet: '$_id' } } },
        { $project: { revenue: 1, orders: { $size: '$orders' } } },
        { $sort: { revenue: -1 } },
      ]);
      series = agg.map((a) => ({ bucket: a._id, revenue: a.revenue, orders: a.orders }));
    } else if (input.groupBy === 'channel') {
      const agg = await Order.aggregate<{ _id: string; revenue: number; orders: number }>([
        { $match: match },
        { $group: { _id: '$channel', revenue: { $sum: '$total' }, orders: { $sum: 1 } } },
        { $sort: { revenue: -1 } },
      ]);
      series = agg.map((a) => ({ bucket: a._id, revenue: a.revenue, orders: a.orders }));
    } else {
      const fmt = input.groupBy === 'week' ? '%G-W%V' : '%Y-%m-%d';
      const agg = await Order.aggregate<{ _id: string; revenue: number; orders: number }>([
        { $match: match },
        { $group: { _id: { $dateToString: { format: fmt, date: '$placedAt' } }, revenue: { $sum: '$total' }, orders: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]);
      series = agg.map((a) => ({ bucket: a._id, revenue: a.revenue, orders: a.orders }));
    }

    return {
      periodLabel: input.label,
      from: from.toISOString(), to: to.toISOString(),
      totals: {
        grossRevenue: gross,
        netRevenue: gross - refunded,
        refunded,
        orderCount,
        averageOrderValue: orderCount ? Math.round(gross / orderCount) : 0,
        failedPaymentCount: failedCount,
        failedPaymentValue: failedAgg[0]?.value ?? 0,
        paymentSuccessRate: allAttempts ? Math.round(((allAttempts - failedCount) / allAttempts) * 1000) / 10 : 0,
      },
      series,
      groupBy: input.groupBy,
    };
  },
  ui: {
    route: '/analytics',
    directive: (_i, output) => [
      { type: 'NAVIGATE' as const, route: '/analytics', reason: 'Showing revenue analytics' },
      { type: 'SHOW_COMPARISON' as const, title: `Revenue — ${output.periodLabel}`, payload: { kind: 'revenue', ...output } },
    ],
  },
  audit: {
    summarize: (_i, o) =>
      o ? `Revenue for ${o.periodLabel}: ${formatINR(o.totals.grossRevenue)} gross across ${o.totals.orderCount} orders.` : 'Revenue query.',
  },
});

/* ------------------------------------------------------------------ */
/* report.generate                                                     */
/* ------------------------------------------------------------------ */

const generateInput = z.object({
  kind: z.enum(['sales_summary', 'failed_payments', 'inventory_health', 'refund_activity']),
  from: z.string(), to: z.string(),
  periodLabel: z.string().max(60).default('selected period'),
  title: z.string().max(160).optional(),
});

const generateOutput = z.object({
  reportId: z.string(), reportCode: z.string(), title: z.string(), kind: z.string(),
  periodLabel: z.string(), from: z.string(), to: z.string(),
  metrics: z.record(z.string(), z.unknown()),
  series: z.array(z.record(z.string(), z.unknown())),
  rowCount: z.number(),
});

export const reportGenerate = defineAction({
  id: 'report.generate',
  version: 1,
  title: 'Generate a report',
  description:
    'Build and persist a report for a date window: sales summary, failed payments, inventory health or refund activity. The report is saved so it can be reopened or exported later.',
  examples: ['prepare a sales report using last month\'s data', 'generate a failed payments report for this week'],
  sideEffect: 'write',
  input: generateInput,
  output: generateOutput,
  permissions: ['report:generate'],
  idempotent: true,
  maxRetries: 1,
  preconditions: [
    predicate<z.infer<typeof generateInput>>('range_is_valid', 'The reporting window is well-formed.', ({ input }) => {
      const f = new Date(input.from); const t = new Date(input.to);
      if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) return fail('Dates could not be parsed.');
      return f <= t ? pass() : fail('"from" is after "to".');
    }),
  ],
  postconditions: [
    outputMatchesSchema(generateOutput),
    /** Verify the report is genuinely retrievable, not just returned in memory. */
    predicate<z.infer<typeof generateInput>, z.infer<typeof generateOutput>>(
      'report_persisted_and_readable',
      'The generated report can be read back from the database.',
      async ({ output }) => {
        if (!output) return fail('No output produced.');
        await connectDB();
        const doc = await Report.findById(output.reportId).lean();
        if (!doc) return fail(`Report ${output.reportId} was not found after generation.`);
        return doc.reportCode === output.reportCode
          ? pass(`Report ${doc.reportCode} persisted with ${output.rowCount} row(s).`)
          : fail('Persisted report code does not match.');
      },
    ),
  ],
  async execute(input, context) {
    await connectDB();
    const from = new Date(input.from);
    const to = new Date(input.to);

    let metrics: Record<string, unknown> = {};
    let series: Record<string, unknown>[] = [];
    let rowCount = 0;

    if (input.kind === 'sales_summary') {
      const agg = await Order.aggregate<{ _id: string; revenue: number; orders: number; refunded: number }>([
        { $match: { placedAt: { $gte: from, $lte: to }, status: { $in: ['confirmed', 'shipped', 'delivered', 'partially_refunded', 'refunded'] } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$placedAt' } }, revenue: { $sum: '$total' }, orders: { $sum: 1 }, refunded: { $sum: '$refundedAmount' } } },
        { $sort: { _id: 1 } },
      ]);
      series = agg.map((a) => ({ bucket: a._id, revenue: a.revenue, orders: a.orders, refunded: a.refunded }));
      const revenue = agg.reduce((s, a) => s + a.revenue, 0);
      const orders = agg.reduce((s, a) => s + a.orders, 0);
      const refunded = agg.reduce((s, a) => s + a.refunded, 0);
      metrics = { grossRevenue: revenue, netRevenue: revenue - refunded, refunded, orders, averageOrderValue: orders ? Math.round(revenue / orders) : 0 };
      rowCount = agg.length;
    } else if (input.kind === 'failed_payments') {
      const agg = await Payment.aggregate<{ _id: string | null; count: number; amount: number }>([
        { $match: { status: 'failed', initiatedAt: { $gte: from, $lte: to } } },
        { $group: { _id: '$failureCode', count: { $sum: 1 }, amount: { $sum: '$amount' } } },
        { $sort: { count: -1 } },
      ]);
      series = agg.map((a) => ({ bucket: a._id ?? 'unknown', count: a.count, amount: a.amount }));
      metrics = {
        failedCount: agg.reduce((s, a) => s + a.count, 0),
        failedValue: agg.reduce((s, a) => s + a.amount, 0),
        distinctCauses: agg.length,
        topCause: agg[0]?._id ?? null,
      };
      rowCount = agg.length;
    } else if (input.kind === 'inventory_health') {
      const docs = await Product.find({ active: true }).lean();
      const below = docs.filter((p) => p.stock < p.reorderLevel);
      series = docs
        .slice()
        .sort((a, b) => a.stock - b.stock)
        .slice(0, 20)
        .map((p) => ({ bucket: p.sku, stock: p.stock, reorderLevel: p.reorderLevel, name: p.name }));
      metrics = {
        skuCount: docs.length,
        belowReorder: below.length,
        outOfStock: docs.filter((p) => p.stock === 0).length,
        stockValueAtCost: docs.reduce((s, p) => s + p.stock * p.costPrice, 0),
      };
      rowCount = docs.length;
    } else {
      const agg = await Payment.aggregate<{ _id: string; count: number; amount: number }>([
        { $unwind: '$refunds' },
        { $match: { 'refunds.createdAt': { $gte: from, $lte: to } } },
        { $group: { _id: '$refunds.performedByRole', count: { $sum: 1 }, amount: { $sum: '$refunds.amount' } } },
        { $sort: { amount: -1 } },
      ]);
      series = agg.map((a) => ({ bucket: a._id, count: a.count, amount: a.amount }));
      metrics = {
        refundCount: agg.reduce((s, a) => s + a.count, 0),
        refundValue: agg.reduce((s, a) => s + a.amount, 0),
      };
      rowCount = agg.length;
    }

    const titles: Record<string, string> = {
      sales_summary: 'Sales summary', failed_payments: 'Failed payments',
      inventory_health: 'Inventory health', refund_activity: 'Refund activity',
    };
    const title = input.title ?? `${titles[input.kind]} — ${input.periodLabel}`;
    const reportCode = `RPT-${input.kind.toUpperCase().slice(0, 4)}-${Date.now().toString(36).toUpperCase()}`;

    if (context.dryRun) {
      return { reportId: 'dry-run', reportCode, title, kind: input.kind, periodLabel: input.periodLabel, from: from.toISOString(), to: to.toISOString(), metrics, series, rowCount };
    }

    const doc = await Report.create({
      reportCode, title, kind: input.kind,
      periodFrom: from, periodTo: to, periodLabel: input.periodLabel,
      generatedByUserId: new Types.ObjectId(context.principal.userId),
      workflowId: new Types.ObjectId(context.workflowId),
      metrics, series, rowCount,
    });

    return {
      reportId: String(doc._id), reportCode, title, kind: input.kind,
      periodLabel: input.periodLabel, from: from.toISOString(), to: to.toISOString(),
      metrics, series, rowCount,
    };
  },
  async compensate(_input, output) {
    if (output.reportId === 'dry-run') return;
    await connectDB();
    await Report.findByIdAndDelete(output.reportId);
  },
  ui: {
    route: '/reports',
    directive: (_i, output) => [
      { type: 'NAVIGATE' as const, route: `/reports?report=${output.reportId}`, reason: 'Opening the generated report' },
      { type: 'SHOW_REPORT' as const, reportId: output.reportId, title: output.title },
      { type: 'HIGHLIGHT' as const, target: `report-${output.reportId}`, label: 'New report', durationMs: 5000 },
    ],
  },
  audit: {
    summarize: (input, output) =>
      output ? `Generated ${input.kind} report ${output.reportCode} for ${output.periodLabel} (${output.rowCount} rows).` : `Generating ${input.kind} report.`,
  },
});

/* ------------------------------------------------------------------ */
/* report.export                                                       */
/* ------------------------------------------------------------------ */

const exportInput = z.object({
  reportId: z.string().min(1),
  format: z.enum(['csv', 'json']).default('csv'),
  includeCustomerDetail: z.boolean().default(false),
});

const exportOutput = z.object({
  reportId: z.string(), reportCode: z.string(), format: z.string(),
  filename: z.string(), byteLength: z.number(), rowCount: z.number(),
  /** Inline because this demo has no object store; truncated for very large reports. */
  content: z.string(),
  truncated: z.boolean(),
});

export const reportExport = defineAction({
  id: 'report.export',
  version: 1,
  title: 'Export a report',
  description:
    'Export an already-generated report as CSV or JSON. Requires the report id from report.generate. Exports containing customer-level detail are restricted to Admin.',
  examples: ['export that report as csv'],
  sideEffect: 'write',
  input: exportInput,
  output: exportOutput,
  permissions: ['report:export'],
  guards: [
    {
      name: 'customer_data_export',
      describe: () => 'Customer-level export rows are restricted to Admin.',
      evaluate: (input: z.infer<typeof exportInput>, principal) => {
        if (!input.includeCustomerDetail) return { allowed: true };
        if (principal.role === 'Admin') return { allowed: true };
        return {
          allowed: false,
          reason: 'Only an Admin may export customer-level detail. An aggregate export is available to you.',
          alternative: {
            description: 'Export the same report without customer-level rows.',
            actionId: 'report.export',
            args: { ...input, includeCustomerDetail: false },
          },
        };
      },
    },
  ],
  idempotent: true,
  maxRetries: 1,
  postconditions: [
    outputMatchesSchema(exportOutput),
    predicate<z.infer<typeof exportInput>, z.infer<typeof exportOutput>>(
      'export_marked_on_report',
      'The source report records that it was exported.',
      async ({ output }) => {
        if (!output) return fail('No output produced.');
        await connectDB();
        const doc = await Report.findById(output.reportId).lean();
        if (!doc) return fail('Report not found after export.');
        return doc.exportedAt
          ? pass(`Report marked exported as ${doc.exportFormat}.`)
          : fail('Report was not marked as exported.');
      },
    ),
  ],
  async execute(input, context) {
    await connectDB();
    const doc = await Report.findById(input.reportId).lean();
    if (!doc) {
      throw new IntentOSError({
        kind: 'NOT_FOUND',
        message: `Report ${input.reportId} not found`,
        userMessage: 'That report no longer exists. Generate it again first.',
        suggestedStrategy: 'replan',
      });
    }

    let content: string;
    if (input.format === 'json') {
      content = JSON.stringify({ reportCode: doc.reportCode, title: doc.title, periodLabel: doc.periodLabel, metrics: doc.metrics, series: doc.series }, null, 2);
    } else {
      const rows = (doc.series ?? []) as Record<string, unknown>[];
      const headers = rows.length ? Object.keys(rows[0]!) : ['bucket'];
      const esc = (v: unknown) => {
        const s = v === null || v === undefined ? '' : String(v);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      content = [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
    }

    const MAX = 200_000;
    const truncated = content.length > MAX;
    if (truncated) content = `${content.slice(0, MAX)}\n…truncated…`;

    if (!context.dryRun) {
      await Report.updateOne({ _id: doc._id }, { $set: { exportedAt: context.now, exportFormat: input.format } });
    }

    return {
      reportId: String(doc._id), reportCode: doc.reportCode, format: input.format,
      filename: `${doc.reportCode}.${input.format}`,
      byteLength: Buffer.byteLength(content, 'utf8'),
      rowCount: (doc.series ?? []).length,
      content, truncated,
    };
  },
  /**
   * Clearing the export marker is the meaningful inverse here: the exported
   * bytes were handed to the caller and cannot be recalled, but the record
   * that this report was exported can be - and the audit trail still shows
   * both the export and its compensation.
   */
  async compensate(_input, output) {
    await connectDB();
    await Report.updateOne(
      { _id: output.reportId },
      { $set: { exportedAt: null, exportFormat: null } },
    );
  },
  ui: {
    route: '/reports',
    directive: (_i, output) => ({
      type: 'SHOW_NOTIFICATION' as const,
      level: 'success' as const,
      message: `Exported ${output.reportCode} as ${output.format.toUpperCase()}`,
      description: `${output.rowCount} row(s), ${(output.byteLength / 1024).toFixed(1)} KB. Download it from the report view.`,
    }),
  },
  audit: {
    summarize: (input, output) =>
      output ? `Exported report ${output.reportCode} as ${output.format} (${output.rowCount} rows).` : `Exporting report ${input.reportId}.`,
  },
});
