import { describe, it, expect, beforeAll } from 'vitest';
import { bootstrapRegistry, listActions, requireAction, describeActionsFor, getAction } from '@/lib/registry';
import { IntentOSError } from '@/types/errors';
import { principalFor } from './helpers';

/**
 * Registry integrity. These tests need no database and no LLM - they assert
 * that the catalogue itself is well-formed, which is what everything
 * downstream (planner, compiler, permission engine) depends on.
 */
describe('action registry', () => {
  beforeAll(() => bootstrapRegistry());

  it('registers the full catalogue', () => {
    expect(listActions().length).toBeGreaterThanOrEqual(12);
  });

  it('every action has a unique id in resource.verb form', () => {
    const ids = listActions().map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z_]+\.[a-z_]+$/);
  });

  it('every action declares at least one postcondition', () => {
    for (const a of listActions()) {
      expect(a.postconditions.length, `${a.id} has no postcondition`).toBeGreaterThan(0);
    }
  });

  it('every action declares at least one permission', () => {
    for (const a of listActions()) {
      expect(a.permissions.length, `${a.id} requires no permission`).toBeGreaterThan(0);
    }
  });

  it('no financial or destructive action is marked auto-retryable', () => {
    for (const a of listActions()) {
      if (a.sideEffect === 'destructive') {
        expect(a.idempotent, `${a.id} is destructive but marked idempotent`).toBe(false);
        expect(a.maxRetries ?? 0, `${a.id} allows automatic retries`).toBe(0);
      }
    }
  });

  it('every write or destructive action can be compensated', () => {
    for (const a of listActions()) {
      if (a.sideEffect !== 'read') {
        expect(typeof a.compensate, `${a.id} has no compensation`).toBe('function');
      }
    }
  });

  it('rejects unknown action ids rather than guessing', () => {
    expect(() => requireAction('order.delete_everything')).toThrow(IntentOSError);
    try {
      requireAction('shell.exec');
    } catch (e) {
      expect((e as IntentOSError).kind).toBe('UNKNOWN_ACTION');
    }
    expect(getAction('eval.javascript')).toBeUndefined();
  });

  it('exposes only id, description, side effect and input schema to the planner', () => {
    const descriptors = describeActionsFor(principalFor('Admin'));
    for (const d of descriptors) {
      expect(Object.keys(d).sort()).toEqual(
        ['description', 'examples', 'id', 'inputSchema', 'sideEffect', 'title'].filter((k) =>
          k === 'examples' ? 'examples' in d : true,
        ).sort(),
      );
      expect(JSON.stringify(d)).not.toMatch(/execute|compensate|mongoose|collection/i);
    }
  });

  it('filters the planner catalogue by role', () => {
    const analyst = describeActionsFor(principalFor('Analyst')).map((a) => a.id);
    const support = describeActionsFor(principalFor('SupportAgent')).map((a) => a.id);
    const admin = describeActionsFor(principalFor('Admin')).map((a) => a.id);

    expect(analyst).not.toContain('payment.refund');
    expect(analyst).not.toContain('inventory.update_stock');
    expect(analyst).toContain('analytics.get_revenue');

    expect(support).toContain('payment.refund');
    expect(support).not.toContain('analytics.get_revenue');

    expect(admin).toContain('payment.refund');
    expect(admin).toContain('analytics.get_revenue');
  });
});
