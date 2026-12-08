import { redirect } from 'next/navigation';
import { CreditCard } from 'lucide-react';
import { getPrincipal } from '@/auth';
import { getPayments } from '@/lib/data/queries';
import { PageHeader, StatTile } from '@/components/layout/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { EmptyState } from '@/components/ui/misc';
import { Highlightable } from '@/components/layout/driver-surfaces';
import { FilterBridge } from '@/components/layout/filter-bridge';
import { FilterToolbar } from '@/components/layout/filter-toolbar';
import { OpenEntityButton } from '@/components/layout/entity-drawer';
import { formatINR, formatDateTime } from '@/lib/utils';
import { PAYMENT_TONE } from '@/lib/ui/tones';
import { PAYMENT_METHODS, PAYMENT_STATUSES } from '@/types/domain';
import { FAILURE_PROFILES } from '@/lib/domain/failure-catalog';

export const dynamic = 'force-dynamic';

const FILTER_KEYS = ['q', 'status', 'method', 'failureCode', 'from', 'to'] as const;

export default async function PaymentsPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  const sp = await searchParams;
  const flat = Object.fromEntries(
    Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  ) as Record<string, string | undefined>;

  const { items, breakdown } = await getPayments(principal, flat);
  const failedTotal = breakdown.reduce((sum, b) => sum + b.count, 0);

  return (
    <>
      <PageHeader
        icon={<CreditCard />}
        title="Payments"
        description="Every gateway attempt, with the reason it failed. The diagnosis workflow reads this page's data through registered actions only."
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Failed attempts" value={failedTotal} tone={failedTotal > 0 ? 'danger' : 'ok'} hint="All time" />
        {breakdown.slice(0, 3).map((b) => (
          <StatTile
            key={b.code}
            label={b.code.replaceAll('_', ' ')}
            value={b.count}
            tone="warn"
            hint={FAILURE_PROFILES.find((f) => f.code === b.code)?.category ?? 'uncategorised'}
          />
        ))}
      </div>

      <div className="mb-4 space-y-3">
        <FilterToolbar
          fields={[
            { key: 'q', label: 'Search', kind: 'text', placeholder: 'Payment ref or order number' },
            { key: 'status', label: 'Status', kind: 'select', options: PAYMENT_STATUSES.map((s) => ({ value: s, label: s.replaceAll('_', ' ') })) },
            { key: 'method', label: 'Method', kind: 'select', options: PAYMENT_METHODS.map((m) => ({ value: m, label: m })) },
            { key: 'failureCode', label: 'Failure', kind: 'select', options: FAILURE_PROFILES.map((f) => ({ value: f.code, label: f.code.replaceAll('_', ' ') })) },
          ]}
        />
        <FilterBridge scope="payments" keys={FILTER_KEYS} />
      </div>

      <Card>
        <CardHeader className="pb-0">
          <CardTitle>Attempts</CardTitle>
          <CardDescription>Newest first, capped at 60 rows.</CardDescription>
        </CardHeader>
        <CardContent className="px-0 py-1">
          {items.length === 0 ? (
            <div className="p-5">
              <EmptyState icon={<CreditCard />} title="No payment attempts match these filters" />
            </div>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Payment</TH><TH>Order</TH><TH>Method</TH><TH className="text-right">Amount</TH>
                  <TH>Status</TH><TH>Failure</TH><TH>Attempted</TH><TH />
                </TR>
              </THead>
              <TBody>
                {items.map((p) => (
                  <TR key={String(p._id)}>
                    <TD>
                      <Highlightable id={`payment-${p.paymentRef}`} className="inline-block rounded px-1">
                        <span className="font-mono text-[11px] text-fg">{p.paymentRef}</span>
                      </Highlightable>
                    </TD>
                    <TD>
                      <Highlightable id={`order-${p.orderNumber}`} className="inline-block rounded px-1">
                        <span className="font-mono text-xs">#{p.orderNumber}</span>
                      </Highlightable>
                    </TD>
                    <TD className="text-xs">
                      {p.method}
                      {p.instrumentLabel ? <span className="block text-[10px] text-fg-subtle">{p.instrumentLabel}</span> : null}
                    </TD>
                    <TD className="text-right font-mono text-xs tabular-nums text-fg">
                      {formatINR(p.amount)}
                      {p.refundedAmount > 0 ? (
                        <span className="block text-[10px] text-danger">−{formatINR(p.refundedAmount)} refunded</span>
                      ) : null}
                    </TD>
                    <TD><Badge tone={PAYMENT_TONE[p.status] ?? 'neutral'}>{p.status.replaceAll('_', ' ')}</Badge></TD>
                    <TD className="max-w-56">
                      {p.failureCode ? (
                        <>
                          <Badge tone="danger">{p.failureCode.replaceAll('_', ' ')}</Badge>
                          <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-fg-subtle">{p.failureMessage}</p>
                        </>
                      ) : (
                        <span className="text-xs text-fg-subtle">—</span>
                      )}
                    </TD>
                    <TD className="whitespace-nowrap text-[11px] text-fg-subtle">{formatDateTime(p.initiatedAt)}</TD>
                    <TD className="text-right">
                      <OpenEntityButton kind="payment" id={p.paymentRef} label="Diagnose" />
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
