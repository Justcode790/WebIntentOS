import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootstrapRegistry } from '@/lib/registry';
import { connectDB, disconnectDB } from '@/lib/db/connect';
import { planIntent } from '@/lib/planner/orchestrator';
import { runWorkflow, decideApproval } from '@/lib/planner/run';
import { ApprovalRequest, Payment, User, Workflow } from '@/models';
import { verifyAuditChain } from '@/lib/audit/engine';
import { buildPrincipal } from '@/lib/auth/principal';
import type { Principal } from '@/types/registry';
import type { Role } from '@/types/domain';

async function realPrincipal(role: Role): Promise<Principal> {
  const user = await User.findOne({ role }).lean();
  return buildPrincipal({
    userId: String(user!._id), email: user!.email, name: user!.name, role,
    refundLimit: user!.refundLimit, canApproveOwnRequests: user!.canApproveOwnRequests,
  });
}

describe('end-to-end intent pipeline', () => {
  beforeAll(async () => {
    bootstrapRegistry();
    await connectDB();
  });
  afterAll(async () => disconnectDB());

  /* ---------------- Use Case B: payment diagnosis ------------------- */
  it('diagnoses order #4471 end to end and drives the UI', async () => {
    const principal = await realPrincipal('SupportAgent');
    const outcome = await planIntent({ rawText: 'Why did order #4471 fail?', principal });

    expect(outcome.status).toBe('ready');
    if (outcome.status !== 'ready') return;

    expect(outcome.steps.map((s) => s.actionId)).toEqual([
      'order.get_details',
      'payment.diagnose_failure',
    ]);
    expect(outcome.maxSideEffect).toBe('read');
    expect(outcome.requiresConfirmation).toBe(false);
    expect(outcome.steps.every((s) => s.decision === 'allow')).toBe(true);

    const result = await runWorkflow({ workflowId: outcome.workflowId, principal });
    expect(result.state).toBe('COMPLETED');
    expect(result.completedSteps).toBe(2);

    const diagnosis = result.outputs.get('s2') as { failureCode: string; recovered: boolean };
    expect(diagnosis.failureCode).toBe('do_not_honour');
    expect(diagnosis.recovered).toBe(true);

    // The workflow must have produced real UI directives, not just text.
    const saved = await Workflow.findById(outcome.workflowId).lean();
    const types = (saved!.directives as { directive: { type: string } }[]).map((d) => d.directive.type);
    expect(types).toContain('NAVIGATE');
    expect(types).toContain('OPEN_DRAWER');
    expect(types).toContain('HIGHLIGHT');
    expect(types).toContain('SHOW_DIAGNOSIS');

    // Every step must carry a passed verification record.
    for (const step of saved!.steps) {
      expect(step.state).toBe('SUCCEEDED');
      expect(step.verification?.passed).toBe(true);
    }
  });

  /* ---------------- Use Case C: permission-controlled refund -------- */
  it('denies a SupportAgent the 12,400 refund and escalates it (Use Case C)', async () => {
    const support = await realPrincipal('SupportAgent');
    expect(support.attributes.refundLimit).toBe(5000);

    const outcome = await planIntent({
      rawText: 'Refund ₹12,400 for order #4471',
      principal: support,
    });
    expect(outcome.status).toBe('ready');
    if (outcome.status !== 'ready') return;

    const refundStep = outcome.steps.find((s) => s.actionId === 'payment.refund')!;
    expect(refundStep.sideEffect).toBe('destructive');
    expect(outcome.requiresConfirmation).toBe(true);

    // Plan-time authorisation must escalate, not silently allow.
    expect(refundStep.decision).toBe('escalate');
    expect(refundStep.decisionReason).toMatch(/exceeds your refund limit/i);
    expect(outcome.needsApproval).toBe(true);

    // Executing anyway must stop at the refund and raise an approval request.
    const result = await runWorkflow({ workflowId: outcome.workflowId, principal: support });
    expect(result.state).toBe('WAITING_FOR_APPROVAL');

    const request = await ApprovalRequest.findOne({ workflowId: outcome.workflowId }).lean();
    expect(request).toBeTruthy();
    expect(request!.status).toBe('pending');
    expect(request!.approverRoles).toContain('Manager');

    // No money moved.
    const payment = await Payment.findOne({ orderNumber: '4471', status: { $in: ['captured', 'partially_refunded'] } }).lean();
    expect(payment!.refunds.filter((r) => r.workflowId)).toHaveLength(0);

    // The agent cannot approve their own request.
    await expect(
      decideApproval({ approvalRequestId: String(request!._id), principal: support, decision: 'approved' }),
    ).rejects.toMatchObject({ kind: 'PERMISSION_DENIED' });

    // An Analyst cannot approve it either.
    const analyst = await realPrincipal('Analyst');
    await expect(
      decideApproval({ approvalRequestId: String(request!._id), principal: analyst, decision: 'approved' }),
    ).rejects.toMatchObject({ kind: 'PERMISSION_DENIED' });

    // A Manager can, and then the refund actually executes and verifies.
    const manager = await realPrincipal('Manager');
    const decision = await decideApproval({
      approvalRequestId: String(request!._id), principal: manager,
      decision: 'approved', note: 'Verified with the customer.',
    });
    expect(decision.status).toBe('approved');

    const resumed = await runWorkflow({ workflowId: outcome.workflowId, principal: support });
    expect(resumed.state).toBe('COMPLETED');

    const after = await Payment.findOne({ paymentRef: payment!.paymentRef }).lean();
    expect(after!.refundedAmount).toBe(12400);
    expect(after!.status).toBe('refunded');
    expect(after!.refunds.some((r) => r.amount === 12400)).toBe(true);

    // The money that moved is traceable to the human decision that allowed it.
    const executed = after!.refunds.find((r) => r.amount === 12400)!;
    expect(String(executed.approvalRequestId)).toBe(String(request!._id));
    expect(executed.performedByRole).toBe('SupportAgent');

    // And the step that paused is recorded as a pause, not a failure.
    const finished = await Workflow.findById(outcome.workflowId).lean();
    expect(finished!.steps.every((st) => st.state === 'SUCCEEDED')).toBe(true);
  });

  it('prevents a duplicate refund when the same workflow is replayed', async () => {
    const support = await realPrincipal('SupportAgent');
    const payment = await Payment.findOne({ orderNumber: '4471', refundedAmount: { $gt: 0 } }).lean();
    const before = payment!.refundedAmount;

    const workflow = await Workflow.findOne({ rawText: /Refund/i, state: 'COMPLETED' }).lean();
    // A finished workflow must refuse to run again at all.
    await expect(
      runWorkflow({ workflowId: String(workflow!._id), principal: support }),
    ).rejects.toMatchObject({ kind: 'CONFLICT' });

    const after = await Payment.findOne({ paymentRef: payment!.paymentRef }).lean();
    expect(after!.refundedAmount).toBe(before);
  });

  it('lets a Manager refund within their own limit without approval', async () => {
    const manager = await realPrincipal('Manager');
    const target = await Payment.findOne({
      status: 'captured', refundedAmount: 0, amount: { $gte: 2000, $lte: 60000 },
    }).lean();

    const outcome = await planIntent({
      rawText: `Refund ₹1500 for order #${target!.orderNumber}`,
      principal: manager,
    });
    expect(outcome.status).toBe('ready');
    if (outcome.status !== 'ready') return;

    const refundStep = outcome.steps.find((s) => s.actionId === 'payment.refund')!;
    expect(refundStep.decision).toBe('allow');

    const result = await runWorkflow({ workflowId: outcome.workflowId, principal: manager });
    expect(result.state).toBe('COMPLETED');

    const after = await Payment.findOne({ paymentRef: target!.paymentRef }).lean();
    expect(after!.refundedAmount).toBe(1500);
    expect(after!.status).toBe('partially_refunded');
  });

  /* ---------------- Use Case A: product comparison ------------------ */
  it('compares three selected products (Use Case A)', async () => {
    const principal = await realPrincipal('Analyst');
    const outcome = await planIntent({
      rawText: 'Compare these three products based on price, rating and stock availability',
      principal,
      context: { route: '/products', selectedSkus: ['AUD-NC700', 'AUD-PULSE5', 'AUD-STUDIO3'] },
    });

    expect(outcome.status).toBe('ready');
    if (outcome.status !== 'ready') return;
    expect(outcome.steps[0]!.actionId).toBe('product.compare');
    expect(outcome.groundingNotes.join(' ')).toMatch(/selected products/i);

    const result = await runWorkflow({ workflowId: outcome.workflowId, principal });
    expect(result.state).toBe('COMPLETED');
    const comparison = result.outputs.get('s1') as { products: unknown[]; rows: unknown[] };
    expect(comparison.products).toHaveLength(3);
    expect(comparison.rows).toHaveLength(3);
  });

  it('asks which products to compare when none are selected', async () => {
    const principal = await realPrincipal('Analyst');
    const outcome = await planIntent({
      rawText: 'Compare these three products',
      principal,
      context: { route: '/products' },
    });
    expect(outcome.status).toBe('needs_clarification');
    if (outcome.status !== 'needs_clarification') return;
    expect(outcome.questions[0]!.question).toMatch(/which/i);
  });

  /* ---------------- Reporting --------------------------------------- */
  it('generates a report from last month\'s data with a grounded date range', async () => {
    const principal = await realPrincipal('Analyst');
    const outcome = await planIntent({
      rawText: "Prepare a sales report using last month's data",
      principal,
    });
    expect(outcome.status).toBe('ready');
    if (outcome.status !== 'ready') return;

    expect(outcome.steps[0]!.actionId).toBe('report.generate');
    expect(outcome.groundingNotes.join(' ')).toMatch(/last month/i);
    const args = outcome.steps[0]!.args as { from: string; to: string; kind: string };
    expect(args.kind).toBe('sales_summary');
    expect(new Date(args.from).getTime()).toBeLessThan(new Date(args.to).getTime());

    const result = await runWorkflow({ workflowId: outcome.workflowId, principal });
    expect(result.state).toBe('COMPLETED');
  });

  /* ---------------- Permission denial without escalation ------------- */
  it('refuses to plan a stock change for an Analyst', async () => {
    const analyst = await realPrincipal('Analyst');
    const outcome = await planIntent({
      rawText: 'Add 50 units of stock for AUD-BUDS2',
      principal: analyst,
    });
    // The planner catalogue excludes inventory.update_stock for an Analyst,
    // so the request is refused with an explanation rather than attempted.
    expect(outcome.status).toBe('needs_clarification');
    if (outcome.status !== 'needs_clarification') return;
    expect(outcome.questions[0]!.question).toMatch(/cannot run|Analyst/i);
  });

  /* ---------------- Audit ------------------------------------------- */
  it('records a verifiable, tamper-evident audit chain', async () => {
    const verification = await verifyAuditChain();
    expect(verification.valid).toBe(true);
    expect(verification.checked).toBeGreaterThan(20);
    expect(verification.firstBrokenSequence).toBeNull();

    const types = new Set(verification.events.map((e) => e.type));
    expect(types).toContain('intent.received');
    expect(types).toContain('plan.compiled');
    expect(types).toContain('permission.evaluated');
    expect(types).toContain('action.succeeded');
    expect(types).toContain('verification.passed');
    expect(types).toContain('approval.decided');
  });
});
