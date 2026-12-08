import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  AlertTriangle, ArrowUpRight, Boxes, IndianRupee, LayoutDashboard, ShieldCheck, ShoppingCart, Workflow as WorkflowIcon,
} from 'lucide-react';
import { getPrincipal } from '@/auth';
import { getDashboard } from '@/lib/data/queries';
import { PageHeader, StatTile } from '@/components/layout/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { EmptyState } from '@/components/ui/misc';
import { Highlightable } from '@/components/layout/driver-surfaces';
import { RevenueTrend } from '@/components/charts/trend-chart';
import { formatINR, formatDate, relativeTime } from '@/lib/utils';
import { ORDER_TONE, PAYMENT_TONE, WORKFLOW_TONE } from '@/lib/ui/tones';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  const d = await getDashboard(principal);

  return (
    <>
      <PageHeader
        icon={<LayoutDashboard />}
        title={`Good to see you, ${principal.name.split(' ')[0]}`}
        description="Last 30 days across orders, payments and inventory. Press ⌘K / Ctrl+K and describe what you need — the console plans it, shows you the plan, then drives these screens."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Net revenue"
          value={formatINR(d.net, { compact: true })}
          hint={`${formatINR(d.gross, { compact: true })} gross · ${formatINR(d.refunded, { compact: true })} refunded`}
          tone="brand"
        />
        <StatTile label="Orders" value={d.orderCount} hint="Placed in the last 30 days" />
        <StatTile
          label="Payment success"
          value={`${d.successRate}%`}
          hint={`${d.failedCount} failed attempts`}
          tone={d.successRate >= 90 ? 'ok' : d.successRate >= 80 ? 'warn' : 'danger'}
        />
        <StatTile
          label="Below reorder level"
          value={d.lowStock}
          hint="Active SKUs needing a restock"
          tone={d.lowStock > 0 ? 'warn' : 'ok'}
        />
      </div>

      {d.pendingApprovals > 0 ? (
        <Link href="/workflows" className="mt-4 block">
          <div className="flex items-center gap-3 rounded-lg border border-warn/40 bg-warn-dim/30 px-4 py-3 text-sm transition-colors hover:bg-warn-dim/50">
            <ShieldCheck className="size-4 shrink-0 text-warn" />
            <span className="text-fg">
              <strong className="font-semibold">{d.pendingApprovals}</strong> request
              {d.pendingApprovals === 1 ? '' : 's'} awaiting your approval
            </span>
            <ArrowUpRight className="ml-auto size-4 text-fg-subtle" />
          </div>
        </Link>
      ) : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><IndianRupee className="size-4 text-brand-hi" /> Revenue trend</CardTitle>
            <CardDescription>Daily net of refunds, orders that reached confirmed or beyond.</CardDescription>
          </CardHeader>
          <CardContent>
            {d.series.length > 0 ? (
              <RevenueTrend data={d.series} />
            ) : (
              <EmptyState title="No revenue in this window" description="Seed the database with npm run seed." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><WorkflowIcon className="size-4 text-brand-hi" /> Your recent workflows</CardTitle>
            <CardDescription>Every intent you ran, with its outcome.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {d.recentWorkflows.length === 0 ? (
              <p className="py-6 text-center text-xs text-fg-subtle">
                Nothing yet. Press ⌘K and try “why did order #4471 fail?”
              </p>
            ) : (
              d.recentWorkflows.map((w) => (
                <Link
                  key={w.id}
                  href={`/workflows/${w.id}`}
                  className="block rounded-md border border-border bg-bg-subtle px-3 py-2.5 transition-colors hover:border-border-hi hover:bg-surface-hi/60"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="line-clamp-2 text-xs leading-relaxed text-fg">{w.goal}</p>
                    <Badge tone={WORKFLOW_TONE[w.state] ?? 'neutral'}>{w.state.replaceAll('_', ' ').toLowerCase()}</Badge>
                  </div>
                  <p className="mt-1.5 text-[11px] text-fg-subtle">
                    {w.steps} step{w.steps === 1 ? '' : 's'} · {w.maxSideEffect} · {relativeTime(w.createdAt)}
                  </p>
                </Link>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShoppingCart className="size-4 text-brand-hi" /> Latest orders</CardTitle>
            <CardDescription>
              <Link href="/orders" className="text-brand-hi hover:underline">Open the orders workspace →</Link>
            </CardDescription>
          </CardHeader>
          <CardContent className="px-0 pb-1">
            <Table>
              <THead>
                <TR>
                  <TH>Order</TH><TH>Customer</TH><TH className="text-right">Total</TH><TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {d.recentOrders.map((o) => (
                  <TR key={String(o._id)}>
                    <TD>
                      <Highlightable id={`order-${o.orderNumber}`} className="inline-block rounded">
                        <Link href={`/orders?q=${o.orderNumber}`} className="font-mono text-xs text-fg hover:text-brand-hi">
                          #{o.orderNumber}
                        </Link>
                      </Highlightable>
                    </TD>
                    <TD className="text-xs">{o.customerName}</TD>
                    <TD className="text-right font-mono text-xs tabular-nums">{formatINR(o.total)}</TD>
                    <TD><Badge tone={ORDER_TONE[o.status] ?? 'neutral'}>{o.status.replaceAll('_', ' ')}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><AlertTriangle className="size-4 text-danger" /> Recent payment failures</CardTitle>
            <CardDescription>
              Ask the console “why did order #{d.recentFailures[0]?.orderNumber ?? '4471'} fail?” to diagnose one.
            </CardDescription>
          </CardHeader>
          <CardContent className="px-0 pb-1">
            {d.recentFailures.length === 0 ? (
              <div className="px-5 pb-4">
                <EmptyState icon={<Boxes />} title="No failures recorded" />
              </div>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Payment</TH><TH>Order</TH><TH>Reason</TH><TH className="text-right">Amount</TH>
                  </TR>
                </THead>
                <TBody>
                  {d.recentFailures.map((p) => (
                    <TR key={String(p._id)}>
                      <TD>
                        <Link href={`/payments?q=${p.paymentRef}`} className="font-mono text-[11px] text-fg hover:text-brand-hi">
                          {p.paymentRef}
                        </Link>
                        <p className="text-[10px] text-fg-subtle">{formatDate(p.initiatedAt)}</p>
                      </TD>
                      <TD className="font-mono text-xs">#{p.orderNumber}</TD>
                      <TD>
                        <Badge tone={PAYMENT_TONE[p.status] ?? 'neutral'}>{p.failureCode ?? 'unknown'}</Badge>
                      </TD>
                      <TD className="text-right font-mono text-xs tabular-nums">{formatINR(p.amount)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
