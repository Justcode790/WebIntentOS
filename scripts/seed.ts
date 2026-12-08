/**
 * Resets and populates the development database.
 *   npm run seed
 *
 * Everything is synthetic and deterministic (fixed PRNG seed), including the
 * order #4471 scenario the three demo use cases rely on.
 */
import 'dotenv/config';
import { config as loadEnv } from 'dotenv';
loadEnv({ path: '.env.local', override: true });

import bcrypt from 'bcryptjs';
import mongoose, { Types } from 'mongoose';
import { connectDB, disconnectDB } from '../src/lib/db/connect';
import {
  ActionRun, ApprovalRequest, AuditEvent, Counter, GatewayEvent, Intent,
  Order, Payment, Product, Report, User, Workflow,
} from '../src/models';
import { CUSTOMER_NAMES, FAILURE_PROFILES, PRODUCT_CATALOG, makeRng } from './seed-data';
import { ensureIndexes } from './ensure-indexes';

const SEED = 20260205;
const rng = makeRng(SEED);
const PASSWORD = process.env.SEED_DEFAULT_PASSWORD || 'demo1234';

const DEMO_USERS = [
  { email: 'admin@intentos.dev', name: 'Asha Rajan', role: 'Admin' as const, refundLimit: Number.MAX_SAFE_INTEGER, canApproveOwnRequests: true },
  { email: 'manager@intentos.dev', name: 'Rohit Shenoy', role: 'Manager' as const, refundLimit: 200_000, canApproveOwnRequests: false },
  { email: 'support@intentos.dev', name: 'Neha Fernandes', role: 'SupportAgent' as const, refundLimit: 5_000, canApproveOwnRequests: false },
  { email: 'analyst@intentos.dev', name: 'Yusuf Khan', role: 'Analyst' as const, refundLimit: 0, canApproveOwnRequests: false },
];

function daysAgo(n: number, hour = 12, minute = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(hour, minute, rng.int(0, 59), 0);
  return d;
}
function plusMs(d: Date, ms: number): Date {
  return new Date(d.getTime() + ms);
}
function emailFor(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.invalid`;
}
function pad(n: number, w = 4): string {
  return String(n).padStart(w, '0');
}

async function wipe(): Promise<void> {
  await Promise.all([
    User.deleteMany({}), Product.deleteMany({}), Order.deleteMany({}), Payment.deleteMany({}),
    GatewayEvent.deleteMany({}), Report.deleteMany({}), Intent.deleteMany({}),
    Workflow.deleteMany({}), ActionRun.deleteMany({}), AuditEvent.deleteMany({}),
    ApprovalRequest.deleteMany({}), Counter.deleteMany({}),
  ]);
  // Drop stale indexes so schema changes between runs do not leave orphans.
  for (const name of Object.keys(mongoose.connection.collections)) {
    try {
      await mongoose.connection.collections[name]!.dropIndexes();
    } catch {
      /* collection may not exist yet */
    }
  }
}

async function seedUsers(): Promise<Map<string, Types.ObjectId>> {
  const hash = await bcrypt.hash(PASSWORD, 10);
  const docs = DEMO_USERS.map((u) => ({ ...u, passwordHash: hash, active: true, region: 'IN' }));
  const created = await User.insertMany(docs);
  const byRole = new Map<string, Types.ObjectId>();
  for (const u of created) byRole.set(u.role, u._id as unknown as Types.ObjectId);
  return byRole;
}

async function seedProducts() {
  const docs = PRODUCT_CATALOG.map((p) => ({
    sku: p.sku, name: p.name, category: p.category, brand: p.brand,
    price: p.price, costPrice: p.cost, rating: p.rating, ratingCount: p.ratingCount,
    stock: p.stock, reorderLevel: p.reorder, warehouse: rng.pick(['BLR-1', 'DEL-2', 'MUM-3']),
    active: true, attributes: p.attrs, unitsSold30d: rng.int(4, 420),
  }));
  return Product.insertMany(docs);
}

interface PaymentPlan {
  method: string;
  outcome: 'captured' | 'failed';
  failure?: (typeof FAILURE_PROFILES)[number];
}

/** Builds the full gateway event trail for one payment attempt. */
function buildEvents(
  paymentId: Types.ObjectId, paymentRef: string, orderNumber: string,
  amount: number, method: string, start: Date, outcome: 'captured' | 'failed',
  failure: (typeof FAILURE_PROFILES)[number] | undefined, seq: { n: number },
) {
  const ev: Record<string, unknown>[] = [];
  const push = (type: string, at: Date, code: string, message: string, payload: Record<string, unknown>, latencyMs: number) => {
    seq.n += 1;
    ev.push({
      eventId: `evt_${pad(seq.n, 7)}`, paymentId, paymentRef, orderNumber,
      type, occurredAt: at, code, message, payload, latencyMs,
    });
  };

  let t = start;
  push('payment.initiated', t, '', `Payment of INR ${amount} initiated via ${method}`,
    { amount, currency: 'INR', method }, rng.int(40, 120));

  t = plusMs(t, rng.int(600, 2400));
  push('risk.evaluated', t, 'RISK_OK',
    outcome === 'failed' && failure?.code === 'risk_blocked'
      ? 'Risk score above threshold; transaction flagged'
      : 'Risk score within acceptable range',
    { score: outcome === 'failed' && failure?.code === 'risk_blocked' ? rng.int(82, 97) : rng.int(3, 38), rules: ['velocity', 'geo', 'bin'] },
    rng.int(20, 90));

  if (method === 'card') {
    t = plusMs(t, rng.int(1200, 5000));
    const authOk = !(outcome === 'failed' && failure?.code === 'authentication_failed');
    push('payment.authenticated', t, authOk ? '3DS_Y' : '3DS_N',
      authOk ? '3-D Secure authentication successful' : '3-D Secure authentication was not completed',
      { version: '2.2.0', eci: authOk ? '05' : '07' }, rng.int(900, 3200));
  }

  if (outcome === 'captured') {
    t = plusMs(t, rng.int(500, 2000));
    push('payment.authorized', t, '00', 'Issuing bank authorised the transaction',
      { authCode: `A${rng.int(100000, 999999)}`, arn: `ARN${rng.int(10 ** 11, 10 ** 12 - 1)}` }, rng.int(300, 1400));
    t = plusMs(t, rng.int(400, 1800));
    push('payment.captured', t, '00', `Captured INR ${amount}`,
      { amount, currency: 'INR', settlementBatch: `BATCH-${rng.int(1000, 9999)}` }, rng.int(200, 900));
    t = plusMs(t, rng.int(2000, 9000));
    push('webhook.received', t, '', 'Capture webhook acknowledged by merchant',
      { deliveryAttempt: 1, httpStatus: 200 }, rng.int(60, 300));
  } else if (failure) {
    t = plusMs(t, rng.int(800, 6000));
    push('payment.failed', t, failure.gatewayCode, failure.message,
      {
        reasonCode: failure.code, gatewayCode: failure.gatewayCode,
        category: failure.category, remediation: failure.remediation,
        networkMessage: failure.message, retriable: ['bank_timeout', 'network_error', 'upi_collect_expired'].includes(failure.code),
      },
      rng.int(400, 2600));
    t = plusMs(t, rng.int(1500, 7000));
    push('webhook.received', t, '', 'Failure webhook acknowledged by merchant',
      { deliveryAttempt: 1, httpStatus: 200 }, rng.int(60, 300));
  }
  return ev;
}

async function seedOrdersAndPayments(products: Awaited<ReturnType<typeof seedProducts>>) {
  const orders: Record<string, unknown>[] = [];
  const payments: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const seq = { n: 0 };
  let payCounter = 0;

  const makeOrder = (
    orderNumber: string, placedAt: Date, itemCount: number,
    forcedProducts?: typeof products, forcedTotal?: number,
  ) => {
    const chosen = forcedProducts ?? Array.from({ length: itemCount }, () => rng.pick(products));
    const items = chosen.map((p) => {
      const quantity = rng.int(1, 2);
      return {
        productId: p._id, sku: p.sku, name: p.name, quantity,
        unitPrice: p.price, lineTotal: p.price * quantity,
      };
    });
    const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
    const shipping = subtotal > 20000 ? 0 : 149;
    const tax = Math.round(subtotal * 0.18);
    const total = forcedTotal ?? subtotal + shipping + tax;
    const customerName = rng.pick(CUSTOMER_NAMES);
    return {
      _id: new Types.ObjectId(), orderNumber, customerName,
      customerEmail: emailFor(customerName), items, subtotal, shipping, tax, total,
      currency: 'INR', channel: rng.weighted([['web', 6], ['mobile', 5], ['marketplace', 2]] as const),
      region: 'IN', placedAt, refundedAmount: 0, notes: '',
      status: 'confirmed' as string,
    };
  };

  const makePayment = (
    order: ReturnType<typeof makeOrder>, plan: PaymentPlan, initiatedAt: Date, attempt: number,
  ) => {
    payCounter += 1;
    const paymentId = new Types.ObjectId();
    const paymentRef = `pay_${pad(payCounter, 6)}`;
    const captured = plan.outcome === 'captured';
    const last4 = plan.method === 'card' ? String(rng.int(1000, 9999)) : '';
    const labels: Record<string, string> = {
      card: `${rng.pick(['HDFC', 'ICICI', 'SBI', 'Axis', 'Kotak'])} ${rng.pick(['Visa', 'Mastercard', 'RuPay'])}`,
      upi: `${rng.pick(['okhdfcbank', 'okaxis', 'ybl', 'paytm'])}`,
      netbanking: rng.pick(['HDFC Bank', 'ICICI Bank', 'State Bank of India']),
      wallet: rng.pick(['Paytm Wallet', 'PhonePe Wallet']),
      cod: 'Cash on delivery',
    };
    payments.push({
      _id: paymentId, paymentRef, orderId: order._id, orderNumber: order.orderNumber,
      amount: order.total, currency: 'INR', method: plan.method,
      instrumentLast4: last4, instrumentLabel: labels[plan.method] ?? '',
      status: captured ? 'captured' : 'failed', gateway: 'razorsim',
      gatewayPaymentId: `rzs_${rng.int(10 ** 9, 10 ** 10 - 1)}`,
      failureCode: captured ? null : plan.failure!.code,
      failureMessage: captured ? '' : plan.failure!.message,
      attemptCount: attempt, refundedAmount: 0, refunds: [],
      initiatedAt, settledAt: captured ? plusMs(initiatedAt, rng.int(4000, 20000)) : null,
    });
    events.push(...buildEvents(paymentId, paymentRef, order.orderNumber, order.total,
      plan.method, initiatedAt, plan.outcome, plan.failure, seq));
    return paymentId;
  };

  // ---------------------------------------------------------------------
  // THE DEMO ORDER: #4471
  //   total exactly INR 12,400
  //   attempt 1 -> FAILED (do_not_honour)   -> powers "why did #4471 fail?"
  //   attempt 2 -> CAPTURED                 -> powers the refund use case
  // ---------------------------------------------------------------------
  const demoPlacedAt = daysAgo(9, 19, 42);
  const demoProducts = [
    products.find((p) => p.sku === 'AUD-PULSE5')!,
    products.find((p) => p.sku === 'MOB-CHG65')!,
  ];
  const demoOrder = makeOrder('4471', demoPlacedAt, 2, demoProducts as typeof products, 12400);
  demoOrder.customerName = 'Ananya Rao';
  demoOrder.customerEmail = emailFor('Ananya Rao');
  demoOrder.status = 'delivered';
  demoOrder.items = [
    { productId: demoProducts[0]!._id, sku: 'AUD-PULSE5', name: demoProducts[0]!.name, quantity: 1, unitPrice: 12499, lineTotal: 12499 },
  ];
  demoOrder.subtotal = 10508;
  demoOrder.shipping = 0;
  demoOrder.tax = 1892;
  demoOrder.total = 12400;
  demoOrder.notes = 'Customer retried payment after the first attempt was declined by the issuing bank.';

  const doNotHonour = FAILURE_PROFILES.find((f) => f.code === 'do_not_honour')!;
  makePayment(demoOrder, { method: 'card', outcome: 'failed', failure: doNotHonour }, demoPlacedAt, 1);
  makePayment(demoOrder, { method: 'upi', outcome: 'captured' }, plusMs(demoPlacedAt, 11 * 60 * 1000), 2);
  orders.push(demoOrder);

  // --- A second explicitly-failed order so "today's failed payments" is never empty ---
  const todayFail = makeOrder('4512', daysAgo(0, 10, 15), 1);
  todayFail.status = 'pending';
  const upiExpired = FAILURE_PROFILES.find((f) => f.code === 'upi_collect_expired')!;
  makePayment(todayFail, { method: 'upi', outcome: 'failed', failure: upiExpired }, todayFail.placedAt as Date, 1);
  orders.push(todayFail);

  const todayFail2 = makeOrder('4513', daysAgo(0, 16, 5), 2);
  todayFail2.status = 'pending';
  const insufficient = FAILURE_PROFILES.find((f) => f.code === 'insufficient_funds')!;
  makePayment(todayFail2, { method: 'card', outcome: 'failed', failure: insufficient }, todayFail2.placedAt as Date, 1);
  orders.push(todayFail2);

  // --- Bulk orders spread across the last 95 days ---
  let orderNo = 4400;
  for (let i = 0; i < 36; i += 1) {
    orderNo += rng.int(1, 3);
    const num = String(orderNo);
    if (['4471', '4512', '4513'].includes(num)) continue;
    const ago = rng.int(1, 95);
    const placedAt = daysAgo(ago, rng.int(8, 22), rng.int(0, 59));
    const order = makeOrder(num, placedAt, rng.int(1, 3));

    const method = rng.weighted([['upi', 10], ['card', 8], ['netbanking', 3], ['wallet', 2], ['cod', 1]] as const);
    const failsFirst = rng.bool(0.3);

    if (failsFirst) {
      const eligible = FAILURE_PROFILES.filter((f) => f.methods.includes(method));
      const failure = rng.weighted(eligible.map((f) => [f, f.weight] as [typeof f, number]));
      makePayment(order, { method, outcome: 'failed', failure }, placedAt, 1);
      if (rng.bool(0.55)) {
        makePayment(order, { method: rng.pick(['upi', 'card']), outcome: 'captured' },
          plusMs(placedAt, rng.int(3, 40) * 60 * 1000), 2);
        order.status = rng.weighted([['delivered', 5], ['shipped', 3], ['confirmed', 2]] as const);
      } else {
        order.status = rng.weighted([['pending', 3], ['cancelled', 2]] as const);
      }
    } else {
      makePayment(order, { method, outcome: 'captured' }, placedAt, 1);
      order.status = ago > 12
        ? rng.weighted([['delivered', 8], ['refunded', 1], ['partially_refunded', 1]] as const)
        : rng.weighted([['shipped', 4], ['confirmed', 4], ['delivered', 3]] as const);
    }
    orders.push(order);
  }

  // Pre-existing refunds on a couple of historical orders, so refund analytics
  // are not empty before anyone runs a workflow.
  const refundable = orders.filter((o) => o.status === 'refunded' || o.status === 'partially_refunded');
  for (const o of refundable) {
    const pay = payments.find((p) => p.orderNumber === o.orderNumber && p.status === 'captured');
    if (!pay) {
      o.status = 'delivered';
      continue;
    }
    const full = o.status === 'refunded';
    const amount = full ? (o.total as number) : Math.round((o.total as number) * 0.4);
    pay.refundedAmount = amount;
    pay.status = full ? 'refunded' : 'partially_refunded';
    pay.refunds = [{
      refundId: `rfnd_seed_${pay.paymentRef}`, amount, reason: 'Customer returned item (seed data)',
      idempotencyKey: `seed:${pay.paymentRef}:1`, performedByUserId: null,
      performedByRole: 'Manager', status: 'succeeded', createdAt: plusMs(o.placedAt as Date, 86400000 * 3),
    }];
    o.refundedAmount = amount;
  }

  return { orders, payments, events };
}

/** Reusable so the test suite can build an isolated database of its own. */
export async function runSeed(opts: { quiet?: boolean } = {}): Promise<void> {
  const log = opts.quiet ? () => {} : console.log;
  log('→ connecting to', process.env.MONGODB_URI, 'db:', process.env.MONGODB_DB_NAME);
  await connectDB();
  log('→ wiping collections');
  await wipe();

  log('→ seeding users');
  const userIds = await seedUsers();

  log('→ seeding products');
  const products = await seedProducts();

  log('→ seeding orders, payments and gateway events');
  const { orders, payments, events } = await seedOrdersAndPayments(products);

  // Attribute the seeded refunds to the manager account.
  const managerId = userIds.get('Manager')!;
  for (const p of payments) {
    const refunds = p.refunds as { performedByUserId: unknown }[] | undefined;
    if (refunds?.length) for (const r of refunds) r.performedByUserId = managerId;
  }

  await Order.insertMany(orders);
  await Payment.insertMany(payments);
  await GatewayEvent.insertMany(events);

  await Counter.create({ _id: 'auditSequence', value: 0 });

  // wipe() dropped every index. Rebuild them here, because one of them
  // (Payment.uniq_refund_idempotency) is the storage-layer guard against a
  // duplicate refund, and NODE_ENV=production disables Mongoose autoIndex.
  log('→ rebuilding indexes');
  await ensureIndexes({ quiet: opts.quiet });

  const failedCount = payments.filter((p) => p.status === 'failed').length;
  if (opts.quiet) return;

  log('\n\u2713 Seed complete');
  console.table({
    users: await User.countDocuments(),
    products: await Product.countDocuments(),
    orders: await Order.countDocuments(),
    payments: await Payment.countDocuments(),
    'payments (failed)': failedCount,
    gatewayEvents: await GatewayEvent.countDocuments(),
  });
  log('\nDemo credentials (password: %s)', PASSWORD);
  for (const u of DEMO_USERS) {
    log(
      `  ${u.role.padEnd(13)} ${u.email.padEnd(26)} refund limit: ${
        u.refundLimit === Number.MAX_SAFE_INTEGER
          ? 'unlimited'
          : `INR ${u.refundLimit.toLocaleString('en-IN')}`
      }`,
    );
  }
  log(
    '\nDemo scenario: order #4471 \u2014 INR 12,400 \u2014 attempt 1 declined (do_not_honour), attempt 2 captured via UPI.',
  );
}

const invokedDirectly = (process.argv[1] ?? '').split(String.fromCharCode(92)).join('/').endsWith('scripts/seed.ts');
if (invokedDirectly) {
  runSeed()
    .then(() => disconnectDB())
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await disconnectDB();
      process.exit(1);
    });
}
