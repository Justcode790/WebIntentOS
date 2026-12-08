/**
 * Deterministic date resolution.
 *
 * The LLM is never asked what "last month" means. Relative expressions are
 * resolved here against a real clock, in the application's timezone, so the
 * same phrase always produces the same window and a model cannot hallucinate
 * a reporting period.
 */
export interface ResolvedRange {
  from: Date;
  to: Date;
  label: string;
  /** Which phrase in the utterance produced this range. */
  matched: string;
}

const TZ_OFFSET_MINUTES = 330; // Asia/Kolkata (IST, UTC+5:30)

function startOfDay(d: Date): Date {
  const local = new Date(d.getTime() + TZ_OFFSET_MINUTES * 60_000);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - TZ_OFFSET_MINUTES * 60_000);
}

function endOfDay(d: Date): Date {
  const local = new Date(d.getTime() + TZ_OFFSET_MINUTES * 60_000);
  local.setUTCHours(23, 59, 59, 999);
  return new Date(local.getTime() - TZ_OFFSET_MINUTES * 60_000);
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86_400_000);
}

/**
 * The calendar date an instant falls on in the application's timezone.
 *
 * A window that starts at IST midnight is 18:30 UTC the previous day, so
 * `toISOString()` would tell the user "last month" began on 31 October. This
 * is what the grounding notes show, so it must be the local date.
 */
export function localDateString(d: Date): string {
  return new Date(d.getTime() + TZ_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

interface Rule {
  pattern: RegExp;
  resolve: (now: Date, match: RegExpMatchArray) => { from: Date; to: Date; label: string };
}

const RULES: Rule[] = [
  {
    pattern: /\b(today|today's)\b/i,
    resolve: (now) => ({ from: startOfDay(now), to: endOfDay(now), label: 'today' }),
  },
  {
    pattern: /\byesterday\b/i,
    resolve: (now) => {
      const y = addDays(now, -1);
      return { from: startOfDay(y), to: endOfDay(y), label: 'yesterday' };
    },
  },
  {
    pattern: /\blast\s+month\b/i,
    resolve: (now) => {
      const local = new Date(now.getTime() + TZ_OFFSET_MINUTES * 60_000);
      const first = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1));
      const last = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 0));
      const label = first.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      return { from: startOfDay(first), to: endOfDay(last), label: `last month (${label})` };
    },
  },
  {
    pattern: /\bthis\s+month\b/i,
    resolve: (now) => {
      const local = new Date(now.getTime() + TZ_OFFSET_MINUTES * 60_000);
      const first = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1));
      const label = first.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      return { from: startOfDay(first), to: endOfDay(now), label: `this month (${label})` };
    },
  },
  {
    pattern: /\blast\s+week\b/i,
    resolve: (now) => {
      const local = new Date(now.getTime() + TZ_OFFSET_MINUTES * 60_000);
      const dow = local.getUTCDay() === 0 ? 7 : local.getUTCDay();
      const thisMonday = addDays(startOfDay(now), -(dow - 1));
      return { from: addDays(thisMonday, -7), to: endOfDay(addDays(thisMonday, -1)), label: 'last week' };
    },
  },
  {
    pattern: /\bthis\s+week\b/i,
    resolve: (now) => {
      const local = new Date(now.getTime() + TZ_OFFSET_MINUTES * 60_000);
      const dow = local.getUTCDay() === 0 ? 7 : local.getUTCDay();
      return { from: addDays(startOfDay(now), -(dow - 1)), to: endOfDay(now), label: 'this week' };
    },
  },
  {
    pattern: /\blast\s+(\d{1,3})\s+days?\b/i,
    resolve: (now, m) => {
      const n = Math.min(365, Number(m[1]));
      return { from: startOfDay(addDays(now, -(n - 1))), to: endOfDay(now), label: `last ${n} days` };
    },
  },
  {
    pattern: /\blast\s+quarter\b/i,
    resolve: (now) => {
      const local = new Date(now.getTime() + TZ_OFFSET_MINUTES * 60_000);
      const q = Math.floor(local.getUTCMonth() / 3);
      const startMonth = (q - 1) * 3;
      const first = new Date(Date.UTC(local.getUTCFullYear(), startMonth, 1));
      const last = new Date(Date.UTC(local.getUTCFullYear(), startMonth + 3, 0));
      return { from: startOfDay(first), to: endOfDay(last), label: 'last quarter' };
    },
  },
  {
    pattern: /\b(this\s+year|year\s+to\s+date|ytd)\b/i,
    resolve: (now) => {
      const local = new Date(now.getTime() + TZ_OFFSET_MINUTES * 60_000);
      const first = new Date(Date.UTC(local.getUTCFullYear(), 0, 1));
      return { from: startOfDay(first), to: endOfDay(now), label: 'this year' };
    },
  },
];

export function resolveDateRange(text: string, now: Date = new Date()): ResolvedRange | null {
  for (const rule of RULES) {
    const m = text.match(rule.pattern);
    if (m) {
      const { from, to, label } = rule.resolve(now, m);
      return { from, to, label, matched: m[0] };
    }
  }
  return null;
}

/** Fallback window when a question implies a period but names none. */
export function defaultRange(now: Date = new Date()): ResolvedRange {
  return {
    from: startOfDay(addDays(now, -29)),
    to: endOfDay(now),
    label: 'last 30 days',
    matched: '(default)',
  };
}
