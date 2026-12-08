import 'server-only';
import { connectDB } from '@/lib/db/connect';
import {
  ApprovalRequest, AuditEvent, GatewayEvent, Order, Payment, Product, Report, Workflow,
} from '@/models';
import { plain } from '@/lib/db/serialize';
import type { Principal } from '@/types/registry';
import { Types } from 'mongoose';

/**
 * Read models for the page shells.
 *
 * Every function takes a Principal and checks the permission it needs, so a
 * page cannot accidentally render data the viewer may not see. Writes never
 * happen here - they only ever go through registered actions.
 */
function assertCan(principal: Principal, permission: Parameters<Principal['permissions']['has']>[0]): void {
  if (!principal.permissions.has(permission)) {
    throw new Error(`Forbidden: missing ${permission}`);
  }
}

export async function getDashboard(principal: Principal) {
  assertCan(principal, 'order:read');
  await connectDB();

  const now = new Date();
  const from = new Date(now.getTime() - 29 * 86_400_000);
  const paid = ['confirmed', 'shipped', 'delivered', 'partially_refunded', 'refunded'];

  const [revenueAgg, orderCount, failedCount, attemptCount, lowStock, recentOrders, recentFailures, series, pendingApprovals, recentWorkflows] =
    await Promise.all([
      Order.aggregate<{ gross: number; refunded: number }>([
        { $match: { placedAt: { $gte: from }, status: { $in: paid } } },
        { $group: { _id: null, gross: { $sum: '$total' }, refunded: { $sum: '$refundedAmount' } } },
      ]),
      Order.countDocuments({ placedAt: { $gte: from } }),
      Payment.countDocuments({ status: 'failed', initiatedAt: { $gte: from } }),
      Payment.countDocuments({ initiatedAt: { $gte: from } }),
      Product.countDocuments({ active: true, $expr: { $lt: ['$stock', '$reorderLevel'] } }),
      Order.find({}).sort({ placedAt: -1 }).limit(8).lean(),
      Payment.find({ status: 'failed' }).sort({ initiatedAt: -1 }).limit(6).lean(),
      Order.aggregate<{ _id: string; revenue: number; orders: number }>([
        { $match: { placedAt: { $gte: from }, status: { $in: paid } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$placedAt' } }, revenue: { $sum: '$total' }, orders: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      principal.permissions.has('approval:decide')
        ? ApprovalRequest.countDocuments({ status: 'pending', approverRoles: principal.role })
        : Promise.resolve(0),
      Workflow.find({ userId: new Types.ObjectId(principal.userId) }).sort({ createdAt: -1 }).limit(5).lean(),
    ]);

  const gross = revenueAgg[0]?.gross ?? 0;
  const refunded = revenueAgg[0]?.refunded ?? 0;

  return plain({
    gross, refunded, net: gross - refunded, orderCount, failedCount,
    successRate: attemptCount ? Math.round(((attemptCount - failedCount) / attemptCount) * 1000) / 10 : 0,
    lowStock, pendingApprovals,
    series: series.map((s) => ({ bucket: s._id, revenue: s.revenue, orders: s.orders })),
    recentOrders, recentFailures,
    recentWorkflows: recentWorkflows.map((w) => ({
      id: String(w._id), goal: w.goal, state: w.state, createdAt: w.createdAt,
      steps: w.steps.length, maxSideEffect: w.maxSideEffect,
    })),
  });
}

export async function getProducts(principal: Principal, q: Record<string, string | undefined>) {
  assertCan(principal, 'product:read');
  await connectDB();
  const filter: Record<string, unknown> = { active: true };
  if (q.category) filter.category = q.category;
  if (q.brand) filter.brand = q.brand;
  if (q.q) {
    const rx = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { brand: rx }, { sku: rx }];
  }
  if (q.maxPrice) filter.price = { $lte: Number(q.maxPrice) };
  const [items, categories, brands] = await Promise.all([
    Product.find(filter).sort({ category: 1, price: 1 }).limit(80).lean(),
    Product.distinct('category'),
    Product.distinct('brand'),
  ]);
  return plain({ items, categories: categories as string[], brands: brands as string[] });
}

export async function getOrders(principal: Principal, q: Record<string, string | undefined>) {
  assertCan(principal, 'order:read');
  await connectDB();
  const filter: Record<string, unknown> = {};
  if (q.status) filter.status = q.status;
  if (q.q) filter.$or = [{ orderNumber: q.q }, { customerName: new RegExp(q.q, 'i') }];
  const items = await Order.find(filter).sort({ placedAt: -1 }).limit(60).lean();
  return plain({ items, total: await Order.countDocuments(filter) });
}

export async function getPayments(principal: Principal, q: Record<string, string | undefined>) {
  assertCan(principal, 'payment:read');
  await connectDB();
  const filter: Record<string, unknown> = {};
  if (q.status) filter.status = q.status;
  if (q.method) filter.method = q.method;
  if (q.failureCode) filter.failureCode = q.failureCode;
  if (q.q) filter.$or = [{ paymentRef: q.q }, { orderNumber: q.q }];
  const [items, breakdown] = await Promise.all([
    Payment.find(filter).sort({ initiatedAt: -1 }).limit(60).lean(),
    Payment.aggregate<{ _id: string | null; count: number }>([
      { $match: { status: 'failed' } },
      { $group: { _id: '$failureCode', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
  ]);
  return plain({ items, breakdown: breakdown.map((b) => ({ code: b._id ?? 'unknown', count: b.count })) });
}

export async function getPaymentTimeline(principal: Principal, paymentRef: string) {
  assertCan(principal, 'payment:read');
  await connectDB();
  const payment = await Payment.findOne({ paymentRef }).lean();
  if (!payment) return null;
  const events = await GatewayEvent.find({ paymentId: payment._id }).sort({ occurredAt: 1 }).lean();
  return plain({ payment, events });
}

export async function getInventory(principal: Principal, q: Record<string, string | undefined>) {
  assertCan(principal, 'inventory:read');
  await connectDB();
  const filter: Record<string, unknown> = { active: true };
  if (q.category) filter.category = q.category;
  if (q.belowReorderOnly === 'true') filter.$expr = { $lt: ['$stock', '$reorderLevel'] };
  const items = await Product.find(filter).sort({ stock: 1 }).limit(80).lean();
  const below = await Product.countDocuments({ active: true, $expr: { $lt: ['$stock', '$reorderLevel'] } });
  return plain({ items, belowReorderCount: below, categories: (await Product.distinct('category')) as string[] });
}

export async function getAnalytics(principal: Principal) {
  assertCan(principal, 'analytics:read');
  await connectDB();
  const from = new Date(Date.now() - 89 * 86_400_000);
  const paid = ['confirmed', 'shipped', 'delivered', 'partially_refunded', 'refunded'];

  const [daily, byCategory, byChannel, failureMix] = await Promise.all([
    Order.aggregate<{ _id: string; revenue: number; orders: number }>([
      { $match: { placedAt: { $gte: from }, status: { $in: paid } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$placedAt' } }, revenue: { $sum: '$total' }, orders: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    Order.aggregate<{ _id: string; revenue: number }>([
      { $match: { placedAt: { $gte: from }, status: { $in: paid } } },
      { $unwind: '$items' },
      { $lookup: { from: 'products', localField: 'items.productId', foreignField: '_id', as: 'p' } },
      { $unwind: '$p' },
      { $group: { _id: '$p.category', revenue: { $sum: '$items.lineTotal' } } },
      { $sort: { revenue: -1 } },
    ]),
    Order.aggregate<{ _id: string; revenue: number; orders: number }>([
      { $match: { placedAt: { $gte: from }, status: { $in: paid } } },
      { $group: { _id: '$channel', revenue: { $sum: '$total' }, orders: { $sum: 1 } } },
    ]),
    Payment.aggregate<{ _id: string | null; count: number; amount: number }>([
      { $match: { status: 'failed', initiatedAt: { $gte: from } } },
      { $group: { _id: '$failureCode', count: { $sum: 1 }, amount: { $sum: '$amount' } } },
      { $sort: { count: -1 } },
    ]),
  ]);

  return plain({
    daily: daily.map((d) => ({ bucket: d._id, revenue: d.revenue, orders: d.orders })),
    byCategory: byCategory.map((c) => ({ bucket: c._id, revenue: c.revenue })),
    byChannel: byChannel.map((c) => ({ bucket: c._id, revenue: c.revenue, orders: c.orders })),
    failureMix: failureMix.map((f) => ({ bucket: f._id ?? 'unknown', count: f.count, amount: f.amount })),
  });
}

export async function getReports(principal: Principal) {
  assertCan(principal, 'report:read');
  await connectDB();
  const items = await Report.find({}).sort({ createdAt: -1 }).limit(40).lean();
  return plain({ items });
}

export async function getWorkflows(principal: Principal) {
  assertCan(principal, 'workflow:read');
  await connectDB();
  const [items, approvals] = await Promise.all([
    Workflow.find({ userId: new Types.ObjectId(principal.userId) }).sort({ createdAt: -1 }).limit(40).lean(),
    principal.permissions.has('approval:decide')
      ? ApprovalRequest.find({ status: 'pending', approverRoles: principal.role }).sort({ createdAt: -1 }).lean()
      : ApprovalRequest.find({ requestedByUserId: new Types.ObjectId(principal.userId), status: 'pending' }).lean(),
  ]);
  return plain({ items, approvals, canDecide: principal.permissions.has('approval:decide') });
}

export async function getWorkflowDetail(principal: Principal, id: string) {
  assertCan(principal, 'workflow:read');
  await connectDB();
  if (!Types.ObjectId.isValid(id)) return null;
  const workflow = await Workflow.findById(id).lean();
  if (!workflow) return null;
  if (String(workflow.userId) !== principal.userId && !principal.permissions.has('audit:read')) return null;
  const events = await AuditEvent.find({ workflowId: workflow._id }).sort({ sequence: 1 }).lean();
  return plain({ workflow, events });
}

export async function getAuditEvents(principal: Principal, q: Record<string, string | undefined>) {
  assertCan(principal, 'audit:read');
  await connectDB();
  const filter: Record<string, unknown> = {};
  if (q.type) filter.type = q.type;
  if (q.workflowId && Types.ObjectId.isValid(q.workflowId)) filter.workflowId = new Types.ObjectId(q.workflowId);
  const [items, types] = await Promise.all([
    AuditEvent.find(filter).sort({ sequence: -1 }).limit(120).lean(),
    AuditEvent.distinct('type'),
  ]);
  return plain({ items, types: types as string[], total: await AuditEvent.countDocuments(filter) });
}
