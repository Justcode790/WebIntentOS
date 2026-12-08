/**
 * Builds every index the schemas declare, against whatever MONGODB_URI points at.
 *
 *   npm run db:indexes
 *
 * This is not optional in a deployment. `connectDB` sets Mongoose's
 * `autoIndex: false` when NODE_ENV=production - the right call, because a web
 * server should not quietly rebuild indexes on boot - which means nothing
 * creates them unless this script does.
 *
 * One of them carries a correctness guarantee rather than just speed:
 * Payment's `uniq_refund_idempotency` is a unique sparse index on
 * `refunds.idempotencyKey`, and it is the storage-layer half of the
 * duplicate-refund defence. The action code checks for a replay too, but two
 * concurrent retries of the same step can both pass that check; only the
 * unique index can reject the second write. Deploying without it would leave
 * the application looking correct while a race could pay a refund twice.
 */
import 'dotenv/config';
import { config as loadEnv } from 'dotenv';
loadEnv({ path: '.env.local', override: true });

import type { Model } from 'mongoose';
import { connectDB, disconnectDB } from '../src/lib/db/connect';
import {
  ActionRun, ApprovalRequest, AuditEvent, Counter, GatewayEvent, Intent,
  Order, Payment, Product, Report, User, Workflow,
} from '../src/models';

/** Every model, so adding one to `src/models` and forgetting it here is visible. */
const MODELS: Model<never>[] = [
  User, Product, Order, Payment, GatewayEvent, Report,
  Intent, Workflow, ActionRun, AuditEvent, ApprovalRequest, Counter,
] as unknown as Model<never>[];

/** Indexes whose absence is a correctness problem, not a performance one. */
const CRITICAL: { model: string; index: string; why: string }[] = [
  {
    model: 'Payment',
    index: 'uniq_refund_idempotency',
    why: 'rejects a duplicate refund when two retries race',
  },
  { model: 'AuditEvent', index: 'sequence_1', why: 'keeps the audit chain gap-free' },
  { model: 'Order', index: 'orderNumber_1', why: 'order numbers must be unique' },
  { model: 'Payment', index: 'paymentRef_1', why: 'payment refs must be unique' },
  { model: 'User', index: 'email_1', why: 'one account per email address' },
];

export async function ensureIndexes(opts: { quiet?: boolean } = {}): Promise<void> {
  const log = opts.quiet ? () => {} : (...a: unknown[]) => console.log(...(a as []));

  await connectDB();

  for (const model of MODELS) {
    // syncIndexes creates what is declared and drops what is not, so a schema
    // change does not leave an orphaned index behind.
    const dropped = await model.syncIndexes();
    const built = await model.listIndexes();
    log(
      `  ${model.modelName.padEnd(16)} ${String(built.length).padStart(2)} index(es)` +
        (dropped.length ? `  (dropped ${dropped.join(', ')})` : ''),
    );
  }

  // Verify rather than trust: a unique index silently fails to build if the
  // data already violates it, and syncIndexes would surface that as a throw -
  // but a partially-seeded database is worth checking explicitly.
  const byModel = new Map(MODELS.map((m) => [m.modelName, m]));
  const missing: string[] = [];
  for (const expected of CRITICAL) {
    const model = byModel.get(expected.model);
    if (!model) {
      missing.push(`${expected.model} (model not registered)`);
      continue;
    }
    const names = (await model.listIndexes()).map((i: { name: string }) => i.name);
    if (!names.includes(expected.index)) {
      missing.push(`${expected.model}.${expected.index} - ${expected.why}`);
    }
  }

  if (missing.length) {
    throw new Error(
      'Required indexes are missing after syncIndexes:\n  ' + missing.join('\n  '),
    );
  }

  log(`\n✓ All ${CRITICAL.length} correctness-critical indexes present.`);
}

const invokedDirectly = (process.argv[1] ?? '')
  .split(String.fromCharCode(92))
  .join('/')
  .endsWith('scripts/ensure-indexes.ts');

if (invokedDirectly) {
  console.log('Syncing indexes...');
  ensureIndexes()
    .then(() => disconnectDB())
    .catch(async (err) => {
      console.error('\nIndex sync failed:', err instanceof Error ? err.message : err);
      await disconnectDB();
      process.exit(1);
    });
}
