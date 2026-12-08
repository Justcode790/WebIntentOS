import { redirect } from 'next/navigation';
import { BarChart3 } from 'lucide-react';
import { getPrincipal } from '@/auth';
import { getAnalytics } from '@/lib/data/queries';
import { PageHeader, StatTile } from '@/components/layout/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/misc';
import { CategoryBars, ChannelBars, OrdersTrend, RevenueTrend } from '@/components/charts/trend-chart';
import { formatINR } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function AnalyticsPage() {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  if (!principal.permissions.has('analytics:read')) {
    return (
      <EmptyState
        icon={<BarChart3 />}
        title="Analytics is not available to your role"
        description={`${principal.role} does not hold the analytics:read permission. The page is blocked server-side, not just hidden from the sidebar.`}
      />
    );
  }

  const a = await getAnalytics(principal);
  const revenue = a.daily.reduce((s, d) => s + d.revenue, 0);
  const orders = a.daily.reduce((s, d) => s + d.orders, 0);
  const lostToFailures = a.failureMix.reduce((s, f) => s + f.amount, 0);

  return (
    <>
      <PageHeader
        icon={<BarChart3 />}
        title="Analytics"
        description="Last 90 days. Ask the console for “revenue last month by category” and it will compute the same numbers through the analytics action, then show its working."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Revenue (90d)" value={formatINR(revenue, { compact: true })} tone="brand" />
        <StatTile label="Orders (90d)" value={orders} />
        <StatTile
          label="Average order value"
          value={orders ? formatINR(Math.round(revenue / orders)) : '—'}
        />
        <StatTile
          label="Value in failed attempts"
          value={formatINR(lostToFailures, { compact: true })}
          tone="danger"
          hint="Gross amount of attempts the gateway declined"
        />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Revenue</CardTitle>
            <CardDescription>Daily, net of refunds.</CardDescription>
          </CardHeader>
          <CardContent>
            {a.daily.length ? <RevenueTrend data={a.daily} height={260} /> : <EmptyState title="No data in this window" />}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Order volume</CardTitle>
            <CardDescription>Daily count.</CardDescription>
          </CardHeader>
          <CardContent>
            {a.daily.length ? <OrdersTrend data={a.daily} height={260} /> : <EmptyState title="No data" />}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Revenue by category</CardTitle>
            <CardDescription>Line totals attributed to the product&apos;s category.</CardDescription>
          </CardHeader>
          <CardContent>
            {a.byCategory.length ? <CategoryBars data={a.byCategory} /> : <EmptyState title="No category data" />}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Revenue by channel</CardTitle>
            <CardDescription>Web, mobile and marketplace.</CardDescription>
          </CardHeader>
          <CardContent>
            {a.byChannel.length ? <ChannelBars data={a.byChannel} height={260} /> : <EmptyState title="No channel data" />}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Failure mix</CardTitle>
          <CardDescription>Which gateway declines are actually costing you orders.</CardDescription>
        </CardHeader>
        <CardContent>
          {a.failureMix.length ? (
            <CategoryBars data={a.failureMix} valueKey="count" money={false} height={240} />
          ) : (
            <EmptyState title="No failures in the last 90 days" />
          )}
        </CardContent>
      </Card>
    </>
  );
}
