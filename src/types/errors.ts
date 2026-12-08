/**
 * A single error taxonomy used across registry, compiler, permission engine
 * and executor. The `retryable` and `strategy` fields are what the Recovery
 * Engine dispatches on - errors carry their own recovery hint so recovery
 * never has to string-match a message.
 */
import type { RecoveryStrategy } from './domain';

export type ErrorKind =
  | 'VALIDATION'
  | 'UNKNOWN_ACTION'
  | 'PLAN_INVALID'
  | 'PLAN_CYCLE'
  | 'BINDING_UNRESOLVED'
  | 'PERMISSION_DENIED'
  | 'APPROVAL_REQUIRED'
  | 'PRECONDITION_FAILED'
  | 'POSTCONDITION_FAILED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'IDEMPOTENCY_REPLAY'
  | 'AMBIGUOUS_REFERENCE'
  | 'UPSTREAM_TIMEOUT'
  | 'PROVIDER_ERROR'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export interface IntentOSErrorOptions {
  kind: ErrorKind;
  message: string;
  /** Safe to show the end user. Never contains internals. */
  userMessage?: string;
  details?: Record<string, unknown>;
  retryable?: boolean;
  suggestedStrategy?: RecoveryStrategy;
  cause?: unknown;
}

export class IntentOSError extends Error {
  readonly kind: ErrorKind;
  readonly userMessage: string;
  readonly details: Record<string, unknown>;
  readonly retryable: boolean;
  readonly suggestedStrategy: RecoveryStrategy;

  constructor(opts: IntentOSErrorOptions) {
    super(opts.message, { cause: opts.cause });
    this.name = 'IntentOSError';
    this.kind = opts.kind;
    this.userMessage = opts.userMessage ?? DEFAULT_USER_MESSAGE[opts.kind];
    this.details = opts.details ?? {};
    this.retryable = opts.retryable ?? DEFAULT_RETRYABLE[opts.kind];
    this.suggestedStrategy = opts.suggestedStrategy ?? DEFAULT_STRATEGY[opts.kind];
  }

  /** Shape sent to the browser. Deliberately omits stack and cause. */
  toClient(): { kind: ErrorKind; message: string; details: Record<string, unknown> } {
    return { kind: this.kind, message: this.userMessage, details: redact(this.details) };
  }
}

const DEFAULT_USER_MESSAGE: Record<ErrorKind, string> = {
  VALIDATION: 'The request was not in a valid shape.',
  UNKNOWN_ACTION: 'The plan referenced an operation this system does not support.',
  PLAN_INVALID: 'The generated plan could not be compiled.',
  PLAN_CYCLE: 'The generated plan contained a circular dependency.',
  BINDING_UNRESOLVED: 'A step referenced output that was never produced.',
  PERMISSION_DENIED: 'Your role does not permit this operation.',
  APPROVAL_REQUIRED: 'This operation needs approval before it can run.',
  PRECONDITION_FAILED: 'The system was not in a state where this operation could run.',
  POSTCONDITION_FAILED: 'The operation reported success but the change could not be verified.',
  NOT_FOUND: 'The referenced record could not be found.',
  CONFLICT: 'Another change to this record happened first. Please retry.',
  IDEMPOTENCY_REPLAY: 'This operation was already performed.',
  AMBIGUOUS_REFERENCE: 'The request referred to something that could mean several records.',
  UPSTREAM_TIMEOUT: 'A dependency took too long to respond.',
  PROVIDER_ERROR: 'The AI provider could not be reached.',
  RATE_LIMITED: 'Too many requests. Please slow down.',
  INTERNAL: 'Something went wrong on our side.',
};

const DEFAULT_RETRYABLE: Record<ErrorKind, boolean> = {
  VALIDATION: false,
  UNKNOWN_ACTION: false,
  PLAN_INVALID: false,
  PLAN_CYCLE: false,
  BINDING_UNRESOLVED: false,
  PERMISSION_DENIED: false,
  APPROVAL_REQUIRED: false,
  PRECONDITION_FAILED: false,
  POSTCONDITION_FAILED: false,
  NOT_FOUND: false,
  CONFLICT: true,
  IDEMPOTENCY_REPLAY: false,
  AMBIGUOUS_REFERENCE: false,
  UPSTREAM_TIMEOUT: true,
  PROVIDER_ERROR: true,
  RATE_LIMITED: true,
  INTERNAL: false,
};

const DEFAULT_STRATEGY: Record<ErrorKind, RecoveryStrategy> = {
  VALIDATION: 'repair_args',
  UNKNOWN_ACTION: 'replan',
  PLAN_INVALID: 'replan',
  PLAN_CYCLE: 'replan',
  BINDING_UNRESOLVED: 'replan',
  PERMISSION_DENIED: 'request_approval',
  APPROVAL_REQUIRED: 'request_approval',
  PRECONDITION_FAILED: 'replan',
  POSTCONDITION_FAILED: 'compensate',
  NOT_FOUND: 'ask_user',
  CONFLICT: 'retry',
  IDEMPOTENCY_REPLAY: 'abort',
  AMBIGUOUS_REFERENCE: 'ask_user',
  UPSTREAM_TIMEOUT: 'retry',
  PROVIDER_ERROR: 'retry',
  RATE_LIMITED: 'retry',
  INTERNAL: 'abort',
};

const SENSITIVE_KEYS = /password|secret|token|authorization|cvv|cardnumber|pan|apikey/i;

export function redact(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = SENSITIVE_KEYS.test(k) ? '[redacted]' : redactValue(v);
  }
  return out;
}

/**
 * Recurses into arrays and plain objects only. Dates, ObjectIds and other
 * class instances are passed through untouched - treating them as records
 * would flatten them to `{}` and silently destroy the value.
 */
function redactValue(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof Date) return v;
  if (Array.isArray(v)) return v.map(redactValue);
  const proto = Object.getPrototypeOf(v) as unknown;
  if (proto !== Object.prototype && proto !== null) return v;
  return redact(v as Record<string, unknown>);
}

export function toIntentOSError(e: unknown, fallbackKind: ErrorKind = 'INTERNAL'): IntentOSError {
  if (e instanceof IntentOSError) return e;
  const message = e instanceof Error ? e.message : String(e);
  return new IntentOSError({ kind: fallbackKind, message, cause: e });
}
