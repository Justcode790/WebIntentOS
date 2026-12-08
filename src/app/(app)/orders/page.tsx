import { redirect } from 'next/navigation';
import { ShoppingCart } from 'lucide-react';
import { getPrincipal } from '@/auth';
import { getOrders } from '@/lib/data/queries';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { EmptyState } from '@/components/ui/misc';
import { Highlightable } from '@/components/layout/driver-surfaces';
import { FilterBridge } from '@/components/layout/filter-bridge';
import { FilterToolbar } from '@/components/layout/filter-toolbar';
import { OpenEntityButton } from '@/components/layout/entity-drawer';
import { formatINR, formatDate } from '@/lib/utils';
import { ORDER_TONE } from '@/lib/ui/tones';
import { ORDER_STATUSES } from '@/types/domain';

export const dynamic = 'force-dynamic';

const FILTER_KEYS = ['q', 'status', 'from', 'to'] as const;

export default async function OrdersPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  const sp = await searchParams;
  const flat = Object.fromEntries(
    Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  ) as Record<string, string | undefined>;

  const { items, total } = await getOrders(principal, flat);

  return (
    <>
      <PageHeader
        icon={<ShoppingCart />}
        title="Orders"
        description={`${total} order${total === 1 ? '' : 's'} match the current view. Ask “why did order #4471 fail?” and the console will land on the row, open it and explain.`}
      />

      <div className="mb-4 space-y-3">
        <FilterToolbar
          fields={[
            { key: 'q', label: 'Search', kind: 'text', placeholder: 'Order number or customer' },
            { key: 'status', label: 'Status', kind: 'select', options: ORDER_STATUSES.map((s) => ({ value: s, label: s.replaceAll('_', ' ') })) },
          ]}
        />
        <FilterBridge scope="orders" keys={FILTER_KEYS} />
      </div>

      <Card>
        <CardContent className="px-0 py-1">
          {items.length === 0 ? (
            <div className="p-5">
              <EmptyState icon={<ShoppingCart />} title="No orders match these filters" />
            </div>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Order</TH><TH>Customer</TH><TH>Placed</TH><TH>Items</TH>
                  <TH className="text-right">Total</TH><TH className="text-right">Refunded</TH><TH>Status</TH><TH />
                </TR>
              </THead>
              <TBody>
                {items.map((o) => (
                  <TR key={String(o._id)}>
                    <TD>
                      <Highlightable id={`order-${o.orderNumber}`} className="inline-block rounded px-1">
                        <span className="font-mono text-xs font-medium text-fg">#{o.orderNumber}</span>
                      </Highlightable>
                    </TD>
                    <TD className="text-xs">{o.customerName}</TD>
                    <TD className="text-xs text-fg-subtle">{formatDate(o.placedAt)}</TD>
                    <TD className="text-xs">{o.items.length}</TD>
                    <TD className="text-right font-mono text-xs tabular-nums text-fg">{formatINR(o.total)}</TD>
                    <TD className="text-right font-mono text-xs tabular-nums">
                      {o.refundedAmount > 0 ? <span className="text-danger">{formatINR(o.refundedAmount)}</span> : <span className="text-fg-subtle">—</span>}
                    </TD>
                    <TD><Badge tone={ORDER_TONE[o.status] ?? 'neutral'}>{o.status.replaceAll('_', ' ')}</Badge></TD>
                    <TD className="text-right">
                      <OpenEntityButton kind="order" id={o.orderNumber} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
