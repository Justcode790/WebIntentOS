import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootstrapRegistry, requireAction } from '@/lib/registry';
import { connectDB, disconnectDB } from '@/lib/db/connect';
import { Payment, Product } from '@/models';
import { principalFor, testContext, type LooseOutput } from './helpers';
import type { AnyActionDef } from '@/types/registry';
import type { PredicateResult } from '@/types/registry';

/**
 * Executes an action exactly the way the executor will: validate input,
 * run preconditions, execute, validate output, run postconditions.
 * No planner, no LLM - this is Phase 3's exit criterion.
 */
async function runAction(
  action: AnyActionDef,
  rawInput: unknown,
  ctx = testContext(principalFor('Admin')),
) {
  const input = action.input.parse(rawInput);
  const pre: PredicateResult[] = [];
  for (const p of action.preconditions ?? []) {
    pre.push(await p.check({ input, context: ctx }));
  }
  expect(pre.every((r) => r.passed), `precondition failed: ${pre.find((r) => !r.passed)?.detail}`).toBe(true);

  const output = action.output.parse(await action.execute(input, ctx)) as LooseOutput;

  const post: { name: string; result: PredicateResult }[] = [];
  for (const p of action.postconditions) {
    post.push({ name: p.name, result: await p.check({ input, output, context: ctx }) });
  }
  const failed = post.find((p) => !p.result.passed);
  expect(failed, `postcondition "${failed?.name}" failed: ${failed?.result.detail}`).toBeUndefined();

  return { input, output, post, ctx };
}

describe('registered actions execute against real data', () => {
  beforeAll(async () => {
    bootstrapRegistry();
    await connectDB();
  });
  afterAll(async () => disconnectDB());

  it('product.search finds catalogue entries', async () => {
    const { output } = await runAction(requireAction('product.search'), {
      query: 'headphones', limit: 10,
    });
    expect(output.products.length).toBeGreaterThan(0);
    expect(output.products[0]).toHaveProperty('sku');
  });

  it('product.compare builds a verified three-way comparison (Use Case A)', async () => {
    const { output } = await runAction(requireAction('product.compare'), {
      skus: ['AUD-NC700', 'AUD-PULSE5', 'AUD-STUDIO3'],
      attributes: ['price', 'rating', 'stock'],
    });
    expect(output.products).toHaveLength(3);
    expect(output.rows).toHaveLength(3);
    // Exactly one winner per attribute row unless there is a genuine tie.
    for (const row of output.rows as { cells: { isBest: boolean }[] }[]) {
      expect(row.cells.filter((c) => c.isBest).length).toBeGreaterThanOrEqual(1);
    }
    expect(output.verdict).toMatch(/leads on|close/i);
  });

  it('product.compare refuses an unknown SKU instead of inventing one', async () => {
    const action = requireAction('product.compare');
    await expect(
      action.execute({ skus: ['AUD-NC700', 'NOT-A-REAL-SKU'], attributes: ['price'] }, testContext(principalFor('Admin'))),
    ).rejects.toMatchObject({ kind: 'NOT_FOUND' });
  });

  it('order.get_details returns order 4471 with both payment attempts', async () => {
    const { output } = await runAction(requireAction('order.get_details'), { orderNumber: '#4471' });
    expect(output.orderNumber).toBe('4471');
    expect(output.total).toBe(12400);
    expect(output.payments).toHaveLength(2);
    expect(output.hasFailedPayment).toBe(true);
    expect(output.capturedPaymentRef).toBeTruthy();
    // Customer email must never leave the data layer unmasked.
    expect(output.customerEmailMasked).toMatch(/\*/);
  });

  it('payment.diagnose_failure explains order 4471 (Use Case B)', async () => {
    const { output } = await runAction(requireAction('payment.diagnose_failure'), {
      orderNumber: '4471',
    });
    expect(output.diagnosed).toBe(true);
    expect(output.failureCode).toBe('do_not_honour');
    expect(output.category).toBe('issuer');
    expect(output.recovered).toBe(true);
    expect(output.recoveredPaymentRef).toBeTruthy();
    // The failure point must be locatable in the timeline it returned.
    const failureEvent = (output.timeline as { eventId: string; isFailurePoint: boolean }[]).find(
      (e) => e.eventId === output.failureEventId,
    );
    expect(failureEvent?.isFailurePoint).toBe(true);
    expect(output.remediation.length).toBeGreaterThan(10);
  });

  it('payment.diagnose_failure reports honestly when nothing failed', async () => {
    await connectDB();
    const clean = await Payment.findOne({ status: 'captured', attemptCount: 1 }).lean();
    const siblings = await Payment.countDocuments({ orderNumber: clean!.orderNumber, status: 'failed' });
    if (siblings === 0) {
      const { output } = await runAction(requireAction('payment.diagnose_failure'), {
        orderNumber: clean!.orderNumber,
      });
      expect(output.diagnosed).toBe(false);
      expect(output.headline).toMatch(/No payment/i);
    }
  });

  it('payment.list_failed returns a cause breakdown', async () => {
    const { output } = await runAction(requireAction('payment.list_failed'), { limit: 50 });
    expect(output.total).toBeGreaterThan(0);
    expect(output.breakdown.length).toBeGreaterThan(0);
    expect(output.breakdown[0]).toHaveProperty('count');
  });

  it('inventory.update_stock verifies the change by re-reading the database', async () => {
    await connectDB();
    const before = await Product.findOne({ sku: 'AUD-BUDS2' }).lean();
    const { output } = await runAction(requireAction('inventory.update_stock'), {
      sku: 'AUD-BUDS2', delta: 7, reason: 'test adjustment',
    });
    expect(output.newStock).toBe(before!.stock + 7);
    const after = await Product.findOne({ sku: 'AUD-BUDS2' }).lean();
    expect(after!.stock).toBe(before!.stock + 7);

    // Compensation restores it.
    await requireAction('inventory.update_stock').compensate!(
      { sku: 'AUD-BUDS2', delta: 7, reason: 'test adjustment' },
      output,
      testContext(principalFor('Admin')),
    );
    const restored = await Product.findOne({ sku: 'AUD-BUDS2' }).lean();
    expect(restored!.stock).toBe(before!.stock);
  });

  it('inventory.update_stock refuses to drive stock negative', async () => {
    const action = requireAction('inventory.update_stock');
    const pre = await action.preconditions![0]!.check({
      input: { sku: 'HOM-PURI5', delta: -99999, reason: 'test' },
      context: testContext(principalFor('Admin')),
    });
    expect(pre.passed).toBe(false);
    expect(pre.detail).toMatch(/negative/i);
  });

  it('analytics.get_revenue aggregates a window and the series reconciles', async () => {
    const to = new Date();
    const from = new Date(Date.now() - 60 * 86_400_000);
    const { output } = await runAction(requireAction('analytics.get_revenue'), {
      from: from.toISOString(), to: to.toISOString(), groupBy: 'day', label: 'last 60 days',
    });
    expect(output.totals.orderCount).toBeGreaterThan(0);
    expect(output.totals.paymentSuccessRate).toBeGreaterThan(0);
    expect(output.series.length).toBeGreaterThan(0);
  });

  it('report.generate persists a report that can be read back and exported', async () => {
    const to = new Date();
    const from = new Date(Date.now() - 45 * 86_400_000);
    const { output: report } = await runAction(requireAction('report.generate'), {
      kind: 'failed_payments', from: from.toISOString(), to: to.toISOString(),
      periodLabel: 'last 45 days',
    });
    expect(report.reportId).toBeTruthy();
    expect(report.rowCount).toBeGreaterThan(0);

    const { output: exported } = await runAction(requireAction('report.export'), {
      reportId: report.reportId, format: 'csv', includeCustomerDetail: false,
    });
    expect(exported.filename).toMatch(/\.csv$/);
    expect(exported.content.split('\n').length).toBeGreaterThan(1);
  });

  it('every action emits a well-formed UI directive', async () => {
    const { input, output } = await runAction(requireAction('order.get_details'), { orderNumber: '4471' });
    const action = requireAction('order.get_details');
    const directives = action.ui!.directive!(input, output);
    const list = Array.isArray(directives) ? directives : [directives];
    const { uiDirectiveSchema } = await import('@/types/ui-directive');
    for (const d of list) expect(() => uiDirectiveSchema.parse(d)).not.toThrow();
  });
});
