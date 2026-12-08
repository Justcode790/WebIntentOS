import { Types } from 'mongoose';
import { connectDB } from '@/lib/db/connect';
import { AuditEvent, Counter, type AuditEventType } from '@/models';
import { redact } from '@/types/errors';
import { GENESIS_HASH, computeEventHash, normalizeForAudit, type HashPreimage } from './hash';

export interface AuditInput {
  type: AuditEventType;
  summary: string;
  userId?: string;
  userRole?: string;
  workflowId?: string;
  intentId?: string;
  stepId?: string;
  actionId?: string;
  payload?: Record<string, unknown>;
}

/**
 * Append-only, hash-chained audit log.
 *
 * Writes are serialised through an atomic counter so two concurrent workflows
 * cannot claim the same sequence number, and each event's hash commits to the
 * previous event's hash - changing or deleting any historical event breaks
 * every hash after it, which `verifyAuditChain` detects.
 */
export async function recordAuditEvent(input: AuditInput): Promise<{ sequence: number; hash: string }> {
  await connectDB();

  const counter = await Counter.findOneAndUpdate(
    { _id: 'auditSequence' },
    { $inc: { value: 1 } },
    { returnDocument: 'after', upsert: true },
  ).lean();
  const sequence = counter!.value;

  const previous =
    sequence === 1
      ? null
      : await AuditEvent.findOne({ sequence: sequence - 1 }).select('hash').lean();
  const previousHash = previous?.hash ?? GENESIS_HASH;

  const at = new Date();
  // Normalise first (Dates -> ISO strings, undefined keys dropped) so redact
  // only ever walks plain JSON, then hash and store the exact same value - the
  // stored document and the hash preimage must be byte-identical for the chain
  // to verify later.
  const payload = redact(
    normalizeForAudit(input.payload ?? {}) as Record<string, unknown>,
  );

  const preimage: HashPreimage = {
    sequence,
    type: input.type,
    at: at.toISOString(),
    userId: input.userId ?? '',
    workflowId: input.workflowId ?? '',
    stepId: input.stepId ?? '',
    actionId: input.actionId ?? '',
    summary: input.summary,
    payload,
  };
  const hash = computeEventHash(preimage, previousHash);

  await AuditEvent.create({
    sequence,
    type: input.type,
    at,
    userId: input.userId ? new Types.ObjectId(input.userId) : undefined,
    userRole: input.userRole ?? '',
    workflowId: input.workflowId ? new Types.ObjectId(input.workflowId) : undefined,
    intentId: input.intentId ? new Types.ObjectId(input.intentId) : undefined,
    stepId: input.stepId ?? '',
    actionId: input.actionId ?? '',
    summary: input.summary,
    payload,
    previousHash,
    hash,
  });

  return { sequence, hash };
}

export interface ChainVerification {
  valid: boolean;
  checked: number;
  firstBrokenSequence: number | null;
  reason: string | null;
  /** Per-event results, for the audit UI. */
  events: { sequence: number; type: string; at: string; summary: string; ok: boolean; issue?: string }[];
}

/**
 * Recomputes every hash from the genesis event forward. Detects three distinct
 * kinds of tampering: a mutated payload (hash mismatch), a broken link
 * (previousHash does not match the prior event), and a deleted event (gap in
 * the sequence).
 */
export async function verifyAuditChain(
  opts: { workflowId?: string; limit?: number } = {},
): Promise<ChainVerification> {
  await connectDB();

  // Verification must always run over the full chain: a per-workflow slice
  // cannot prove linkage. The workflowId filter only narrows what is reported.
  const all = await AuditEvent.find({}).sort({ sequence: 1 }).lean();

  const events: ChainVerification['events'] = [];
  let firstBroken: number | null = null;
  let reason: string | null = null;
  let expectedPrevious = GENESIS_HASH;
  let expectedSequence = 1;

  for (const e of all) {
    let ok = true;
    let issue: string | undefined;

    if (e.sequence !== expectedSequence) {
      ok = false;
      issue = `Sequence gap: expected ${expectedSequence}, found ${e.sequence}. An event was deleted.`;
    } else if (e.previousHash !== expectedPrevious) {
      ok = false;
      issue = `Broken link: previousHash does not match event ${e.sequence - 1}.`;
    } else {
      const recomputed = computeEventHash(
        {
          sequence: e.sequence,
          type: e.type,
          at: new Date(e.at).toISOString(),
          userId: e.userId ? String(e.userId) : '',
          workflowId: e.workflowId ? String(e.workflowId) : '',
          stepId: e.stepId ?? '',
          actionId: e.actionId ?? '',
          summary: e.summary,
          payload: normalizeForAudit(e.payload ?? {}),
        },
        e.previousHash,
      );
      if (recomputed !== e.hash) {
        ok = false;
        issue = 'Hash mismatch: this event\'s contents were modified after it was written.';
      }
    }

    if (!ok && firstBroken === null) {
      firstBroken = e.sequence;
      reason = issue ?? 'Unknown integrity failure.';
    }

    const include = !opts.workflowId || String(e.workflowId ?? '') === opts.workflowId;
    if (include) {
      events.push({
        sequence: e.sequence,
        type: e.type,
        at: new Date(e.at).toISOString(),
        summary: e.summary,
        ok,
        issue,
      });
    }

    expectedPrevious = e.hash;
    expectedSequence = e.sequence + 1;
  }

  return {
    valid: firstBroken === null,
    checked: all.length,
    firstBrokenSequence: firstBroken,
    reason,
    events: opts.limit ? events.slice(-opts.limit) : events,
  };
}

/** Fire-and-forget audit write; never let logging break the workflow. */
export function recordAuditEventSafe(input: AuditInput): void {
  void recordAuditEvent(input).catch((err) => {
    console.error('[audit] failed to record event', input.type, err);
  });
}
