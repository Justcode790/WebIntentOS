import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { connectDB, disconnectDB } from '@/lib/db/connect';
import { AuditEvent } from '@/models';
import { recordAuditEvent, verifyAuditChain } from '@/lib/audit/engine';
import { canonicalize, computeEventHash, GENESIS_HASH } from '@/lib/audit/hash';
import { Types } from 'mongoose';

describe('audit chain is tamper-evident', () => {
  beforeAll(async () => connectDB());
  afterAll(async () => disconnectDB());

  it('canonicalises objects independently of key order', () => {
    expect(canonicalize({ b: 1, a: 2 })).toBe(canonicalize({ a: 2, b: 1 }));
    expect(canonicalize({ a: [1, { y: 1, x: 2 }] })).toBe(canonicalize({ a: [1, { x: 2, y: 1 }] }));
  });

  it('produces a different hash for a different previousHash', () => {
    const preimage = {
      sequence: 1, type: 't', at: '2026-01-01T00:00:00.000Z',
      userId: 'u', workflowId: 'w', stepId: 's', actionId: 'a',
      summary: 'x', payload: { k: 1 },
    };
    expect(computeEventHash(preimage, GENESIS_HASH)).not.toBe(computeEventHash(preimage, 'other'));
  });

  it('verifies a chain written through the engine', async () => {
    const userId = new Types.ObjectId().toString();
    for (let i = 0; i < 3; i += 1) {
      await recordAuditEvent({
        type: 'action.succeeded',
        summary: `chain test ${i}`,
        userId,
        payload: { i, maybeUndefined: undefined, when: new Date('2026-01-01') },
      });
    }
    const v = await verifyAuditChain();
    expect(v.valid).toBe(true);
  });

  it('detects a mutated payload', async () => {
    const before = await verifyAuditChain();
    expect(before.valid).toBe(true);

    const target = await AuditEvent.findOne({}).sort({ sequence: -1 }).lean();
    // Simulate an attacker editing history directly in the database.
    await AuditEvent.updateOne({ _id: target!._id }, { $set: { summary: 'nothing to see here' } });

    const after = await verifyAuditChain();
    expect(after.valid).toBe(false);
    expect(after.firstBrokenSequence).toBe(target!.sequence);
    expect(after.reason).toMatch(/modified/i);

    await AuditEvent.updateOne({ _id: target!._id }, { $set: { summary: target!.summary } });
    expect((await verifyAuditChain()).valid).toBe(true);
  });

  it('detects a deleted event', async () => {
    const all = await AuditEvent.find({}).sort({ sequence: 1 }).lean();
    const victim = all[Math.floor(all.length / 2)]!;
    await AuditEvent.deleteOne({ _id: victim._id });

    const v = await verifyAuditChain();
    expect(v.valid).toBe(false);
    // A deleted event shows up as a sequence gap at the NEXT event.
    expect(v.firstBrokenSequence).toBe(victim.sequence + 1);
    expect(v.reason).toMatch(/deleted|gap/i);

    // Restore so later test files see a clean chain.
    await AuditEvent.create(victim);
    expect((await verifyAuditChain()).valid).toBe(true);
  });
});
