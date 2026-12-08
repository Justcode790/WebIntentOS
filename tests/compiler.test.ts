import { describe, it, expect, beforeAll } from 'vitest';
import { bootstrapRegistry } from '@/lib/registry';
import { compilePlan } from '@/lib/compiler/compile';
import { extractBindings, resolveBindings } from '@/lib/compiler/bindings';
import { IntentOSError } from '@/types/errors';

const base = (steps: unknown[], extra: Record<string, unknown> = {}) => ({
  goal: 'test goal', steps, clarifications: [], confidence: 0.9, ...extra,
});
const step = (id: string, actionId: string, args: Record<string, unknown> = {}, dependsOn: string[] = []) => ({
  id, actionId, args, dependsOn, rationale: 'because',
});

describe('plan compiler rejects everything it cannot prove safe', () => {
  beforeAll(() => bootstrapRegistry());

  it('accepts a valid plan and topologically sorts it', () => {
    const r = compilePlan(base([
      step('s2', 'payment.diagnose_failure', { orderNumber: '4471' }, ['s1']),
      step('s1', 'order.get_details', { orderNumber: '4471' }),
    ]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.executionOrder).toEqual(['s1', 's2']);
    expect(r.plan.maxSideEffect).toBe('read');
  });

  it('computes maxSideEffect as the most dangerous step', () => {
    const r = compilePlan(base([
      step('s1', 'order.get_details', { orderNumber: '4471' }),
      step('s2', 'payment.refund', { orderNumber: '4471', amount: 10, reason: 'x' }, ['s1']),
    ]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.maxSideEffect).toBe('destructive');
  });

  it('rejects an action id that is not in the registry', () => {
    const r = compilePlan(base([step('s1', 'database.drop_all', {})]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues[0]!.code).toBe('UNKNOWN_ACTION');
  });

  it('rejects an action id that is not even shaped like one', () => {
    const r = compilePlan(base([step('s1', 'rm -rf /', {})]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues[0]!.code).toBe('SCHEMA_INVALID');
  });

  it('rejects arguments that violate the action input schema', () => {
    const r = compilePlan(base([
      step('s1', 'payment.refund', { orderNumber: '4471', amount: -500, reason: 'x' }),
    ]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.some((i) => i.code === 'ARGS_INVALID' && i.argPath === 'amount')).toBe(true);
  });

  it('detects a dependency cycle', () => {
    const r = compilePlan(base([
      step('s1', 'order.get_details', { orderNumber: '4471' }, ['s2']),
      step('s2', 'order.get_details', { orderNumber: '4471' }, ['s1']),
    ]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.some((i) => i.code === 'CYCLE')).toBe(true);
  });

  it('detects a three-step cycle', () => {
    const r = compilePlan(base([
      step('a', 'order.get_details', { orderNumber: '4471' }, ['c']),
      step('b', 'order.get_details', { orderNumber: '4471' }, ['a']),
      step('c', 'order.get_details', { orderNumber: '4471' }, ['b']),
    ]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.some((i) => i.code === 'CYCLE')).toBe(true);
  });

  it('rejects a dependency on a step that does not exist', () => {
    const r = compilePlan(base([step('s1', 'order.get_details', { orderNumber: '4471' }, ['ghost'])]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues[0]!.code).toBe('UNKNOWN_DEPENDENCY');
  });

  it('rejects duplicate step ids', () => {
    const r = compilePlan(base([
      step('s1', 'order.get_details', { orderNumber: '4471' }),
      step('s1', 'order.list', {}),
    ]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.some((i) => i.code === 'DUPLICATE_STEP_ID')).toBe(true);
  });

  it('rejects a binding whose source step is not a declared dependency', () => {
    const r = compilePlan(base([
      step('s1', 'report.generate', { kind: 'sales_summary', from: '2026-01-01', to: '2026-01-31' }),
      // reads s1 but does not depend on it -> a race, not a plan
      step('s2', 'report.export', { reportId: '{{s1.output.reportId}}', format: 'csv' }, []),
    ]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.some((i) => i.code === 'BINDING_NOT_A_DEPENDENCY')).toBe(true);
  });

  it('rejects a binding pointing at a step that is not in the plan', () => {
    const r = compilePlan(base([
      step('s1', 'report.export', { reportId: '{{sX.output.reportId}}', format: 'csv' }, []),
    ]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.some((i) => i.code === 'BINDING_UNKNOWN_STEP')).toBe(true);
  });

  it('rejects a malformed binding placeholder', () => {
    const r = compilePlan(base([
      step('s1', 'report.generate', { kind: 'sales_summary', from: '2026-01-01', to: '2026-01-31' }),
      step('s2', 'report.export', { reportId: '{{ s1.reportId }}', format: 'csv' }, ['s1']),
    ]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.some((i) => i.code === 'BINDING_MALFORMED')).toBe(true);
  });

  it('accepts a well-formed binding and defers its type check to runtime', () => {
    const r = compilePlan(base([
      step('s1', 'report.generate', { kind: 'sales_summary', from: '2026-01-01', to: '2026-01-31' }),
      step('s2', 'report.export', { reportId: '{{s1.output.reportId}}', format: 'csv' }, ['s1']),
    ]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.steps[1]!.bindings).toEqual([
      { argPath: 'reportId', sourceStepId: 's1', outputPath: 'reportId' },
    ]);
  });

  it('rejects an empty plan that asks nothing', () => {
    const r = compilePlan(base([]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues[0]!.code).toBe('EMPTY_PLAN');
  });

  it('accepts an empty plan that asks a clarifying question', () => {
    const r = compilePlan(base([], { clarifications: [{ question: 'which order?', options: [] }] }));
    expect(r.ok).toBe(true);
  });

  it('rejects a plan with more steps than the schema allows', () => {
    const many = Array.from({ length: 13 }, (_, i) => step(`s${i}`, 'order.list', {}));
    const r = compilePlan(base(many));
    expect(r.ok).toBe(false);
  });
});

describe('binding resolution', () => {
  it('extracts bindings from nested args', () => {
    const { bindings } = extractBindings({
      a: '{{s1.output.x}}',
      nested: { b: '{{s2.output.y.z}}' },
      arr: ['{{s3.output.w}}', 'plain'],
    });
    expect(bindings).toHaveLength(3);
    expect(bindings.map((b) => b.outputPath).sort()).toEqual(['w', 'x', 'y.z']);
  });

  it('resolves bindings from real upstream outputs', () => {
    const args = { reportId: '{{s1.output.reportId}}', format: 'csv' };
    const { bindings } = extractBindings(args);
    const resolved = resolveBindings(args, bindings, new Map([['s1', { reportId: 'abc123' }]]));
    expect(resolved).toEqual({ reportId: 'abc123', format: 'csv' });
  });

  it('throws rather than substituting undefined when the path is missing', () => {
    const args = { reportId: '{{s1.output.nope}}' };
    const { bindings } = extractBindings(args);
    expect(() => resolveBindings(args, bindings, new Map([['s1', { reportId: 'abc' }]]))).toThrow(IntentOSError);
  });

  it('throws when the source step produced no output at all', () => {
    const args = { reportId: '{{s1.output.reportId}}' };
    const { bindings } = extractBindings(args);
    expect(() => resolveBindings(args, bindings, new Map())).toThrow(IntentOSError);
  });
});
