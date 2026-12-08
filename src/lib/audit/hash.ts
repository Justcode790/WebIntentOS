import { createHash } from 'node:crypto';

export const GENESIS_HASH = 'GENESIS';

/**
 * Canonical JSON: object keys sorted recursively so the same logical payload
 * always produces the same preimage, regardless of insertion order. Without
 * this, a re-serialisation could change the hash and falsely report tampering.
 */
export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
  }
  return 'null';
}

/**
 * Normalises a payload to exactly the form MongoDB will hand back on read.
 *
 * Without this the chain cannot be verified: `{ a: undefined }` canonicalises
 * to `{"a":null}` in memory, but Mongo drops the key entirely, so recomputing
 * the hash from the stored document produces a different digest and every
 * event would look tampered with. Dates are flattened to ISO strings for the
 * same reason.
 */
export function normalizeForAudit(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : normalizeForAudit(v)));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue; // Mongo would drop it; drop it here too.
      out[k] = normalizeForAudit(v);
    }
    return out;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  return value;
}

export interface HashPreimage {
  sequence: number;
  type: string;
  at: string;
  userId: string;
  workflowId: string;
  stepId: string;
  actionId: string;
  summary: string;
  payload: unknown;
}

/** hash = SHA256(previousHash + canonical(payload)) */
export function computeEventHash(preimage: HashPreimage, previousHash: string): string {
  return createHash('sha256')
    .update(previousHash)
    .update('\u0000')
    .update(canonicalize(preimage))
    .digest('hex');
}
