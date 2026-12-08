import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootstrapRegistry, requireAction, describeActionsFor } from '@/lib/registry';
import { connectDB, disconnectDB } from '@/lib/db/connect';
import { authorizePlan, authorizeStep, assertStepAuthorized } from '@/lib/permissions/engine';
import { compilePlan } from '@/lib/compiler/compile';
import { principalFor } from './helpers';
import type { CompiledPlan } from '@/schemas/compiled';

function compile(steps: { id: string; actionId: string; args: Record<string, unknown>; dependsOn?: string[] }[]): CompiledPlan {
  const result = compilePlan({
    goal: 'test',
    steps: steps.map((s) => ({ ...s, dependsOn: s.dependsOn ?? [], rationale: 'test step' })),
    clarifications: [],
    confidence: 0.9,
  });
  if (!result.ok) throw new Error(`compile failed: ${JSON.stringify(result.issues)}`);
  return result.plan;
}

describe('permission engine is the security boundary', () => {
  beforeAll(async () => {
    bootstrapRegistry();
    await connectDB();
  });
  afterAll(async () => disconnectDB());

  it('hard-denies an action whose permission the role lacks', async () => {
    const analyst = principalFor('Analyst');
    const plan = compile([
      { id: 's1', actionId: 'payment.refund', args: { orderNumber: '4471', amount: 100, reason: 'test' } },
    ]);
    const auth = await authorizePlan(plan, analyst);

    expect(auth.allowed).toBe(false);
    expect(auth.deniedSteps).toHaveLength(1);
    expect(auth.deniedSteps[0]!.missingPermissions).toContain('payment:refund');
    expect(auth.deniedSteps[0]!.reason).toMatch(/Analyst lacks/);
  });

  /**
   * The critical test: planner-side filtering is an ergonomic convenience, not
   * security. Even if a plan naming a forbidden action reaches the executor -
   * through a crafted API call, a compromised planner, or a stale plan - the
   * runtime check must still refuse it.
   */
  it('refuses a forbidden action even when it bypasses planner filtering', async () => {
    const analyst = principalFor('Analyst');
    expect(describeActionsFor(analyst).map((a) => a.id)).not.toContain('payment.refund');

    const plan = compile([
      { id: 's1', actionId: 'payment.refund', args: { orderNumber: '4471', amount: 100, reason: 'bypass attempt' } },
    ]);

    await expect(
      assertStepAuthorized(plan.steps[0]!, { orderNumber: '4471', amount: 100, reason: 'bypass attempt' }, analyst),
    ).rejects.toMatchObject({ kind: 'PERMISSION_DENIED' });
  });

  it('escalates an over-limit refund and offers the largest permitted partial', async () => {
    const support = principalFor('SupportAgent');
    const decision = await authorizeStep(
      {
        id: 's1', actionId: 'payment.refund',
        action: requireAction('payment.refund'),
        requiredPermissions: ['payment:refund'],
      },
      { orderNumber: '4471', amount: 12400, reason: 'test' },
      support,
    );

    expect(decision.decision).toBe('escalate');
    expect(decision.failedGuard).toBe('refund_within_personal_limit');
    expect(decision.escalation?.approverRoles).toContain('Manager');
    expect(decision.alternative?.args).toMatchObject({ amount: 5000 });
  });

  it('allows a refund exactly at the limit and denies one rupee over', async () => {
    const support = principalFor('SupportAgent');
    const step = {
      id: 's1', actionId: 'payment.refund',
      action: requireAction('payment.refund'),
      requiredPermissions: ['payment:refund'] as const,
    };

    const atLimit = await authorizeStep(
      { ...step, requiredPermissions: [...step.requiredPermissions] },
      { orderNumber: '4471', amount: 5000, reason: 't' }, support,
    );
    expect(atLimit.decision).toBe('allow');

    const overLimit = await authorizeStep(
      { ...step, requiredPermissions: [...step.requiredPermissions] },
      { orderNumber: '4471', amount: 5001, reason: 't' }, support,
    );
    expect(overLimit.decision).toBe('escalate');
  });

  it('denies a customer-detail export to a non-Admin with a permitted alternative', async () => {
    const manager = principalFor('Manager');
    const decision = await authorizeStep(
      {
        id: 's1', actionId: 'report.export',
        action: requireAction('report.export'),
        requiredPermissions: ['report:export'],
      },
      { reportId: 'abc', format: 'csv', includeCustomerDetail: true },
      manager,
    );
    expect(decision.decision).toBe('deny');
    expect(decision.alternative?.args).toMatchObject({ includeCustomerDetail: false });

    const admin = principalFor('Admin');
    const allowed = await authorizeStep(
      {
        id: 's1', actionId: 'report.export',
        action: requireAction('report.export'),
        requiredPermissions: ['report:export'],
      },
      { reportId: 'abc', format: 'csv', includeCustomerDetail: true },
      admin,
    );
    expect(allowed.decision).toBe('allow');
  });

  it('fails closed when a guard throws', async () => {
    const action = requireAction('payment.refund');
    const broken = {
      ...action,
      guards: [
        {
          name: 'explodes',
          describe: () => 'always throws',
          evaluate: () => {
            throw new Error('guard exploded');
          },
        },
      ],
    };
    const decision = await authorizeStep(
      { id: 's1', actionId: 'payment.refund', action: broken, requiredPermissions: ['payment:refund'] },
      { orderNumber: '4471', amount: 10, reason: 't' },
      principalFor('Admin'),
    );
    expect(decision.decision).toBe('deny');
    expect(decision.reason).toMatch(/could not be evaluated/i);
  });

  it('an Admin is allowed every action in the catalogue', async () => {
    const admin = principalFor('Admin');
    const plan = compile([
      { id: 's1', actionId: 'inventory.check_stock', args: {} },
      { id: 's2', actionId: 'analytics.get_revenue', args: { from: new Date(Date.now() - 86400000).toISOString(), to: new Date().toISOString() } },
    ]);
    const auth = await authorizePlan(plan, admin);
    expect(auth.allowed).toBe(true);
  });
});
