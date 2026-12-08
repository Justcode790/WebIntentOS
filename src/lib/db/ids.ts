import { Types } from 'mongoose';
import { IntentOSError } from '@/types/errors';

/** Never pass an unvalidated string into a Mongo query. */
export function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && Types.ObjectId.isValid(value) && String(new Types.ObjectId(value)) === value;
}

export function toObjectId(value: unknown, field = 'id'): Types.ObjectId {
  if (!isObjectId(value)) {
    throw new IntentOSError({
      kind: 'VALIDATION',
      message: `${field} is not a valid ObjectId`,
      userMessage: `The provided ${field} is not valid.`,
      details: { field },
    });
  }
  return new Types.ObjectId(value);
}

/** Deterministic, collision-resistant idempotency key for a workflow step. */
export function idempotencyKeyFor(workflowId: string, stepId: string, actionId: string): string {
  return `${workflowId}:${stepId}:${actionId}`;
}
