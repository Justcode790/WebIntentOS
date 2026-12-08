'use client';
import { useEffect, useState } from 'react';
import { PackageSearch } from 'lucide-react';
import { Dialog, SheetContent } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Separator, Skeleton } from '@/components/ui/misc';
import { Highlightable } from '@/components/layout/driver-surfaces';
import { useUIDriver, type DrawerState } from '@/stores/ui-driver';
import { Button } from '@/components/ui/button';
import { cn, formatDateTime, formatINR } from '@/lib/utils';

/**
 * Opened by an `OPEN_DRAWER` directive (or by a user click). It fetches
 * through the same registered actions the executor uses, so the UI has no
 * privileged read path into the database.
 */
export function EntityDrawer({ drawer, onClose }: { drawer: DrawerState; onClose: () => void }) {
  // The result is tagged with the entity it belongs to, so "loading" is derived
  // rather than set synchronously at the top of the effect: a drawer that
  // switches entity shows the spinner because the stored result is now stale.
  const [result, setResult] = useState<{ key: string; data?: Record<string, unknown>; error?: string } | null>(null);
  const key = `${drawer.entity}:${drawer.entityId}`;

  useEffect(() => {
    let cancelled = false;
    const type = drawer.entity === 'gatewayEvent' ? 'payment' : drawer.entity;
    fetch(`/api/entities?type=${type}&id=${encodeURIComponent(drawer.entityId)}`)
      .then(async (r) => {
        const body = await r.json();
        if (cancelled) return;
        if (!r.ok) setResult({ key, error: body?.error?.userMessage ?? body?.error?.message ?? 'Could not load.' });
        else setResult({ key, data: body.data });
      })
      .catch(() => {
        if (!cancelled) setResult({ key, error: 'Could not load.' });
      });
    return () => { cancelled = true; };
  }, [drawer.entity, drawer.entityId, key]);

  const state = result?.key === key
    ? { loading: false, data: result.data, error: result.error }
    : { loading: true, data: undefined, error: undefined };

  const titles: Record<string, string> = {
    order: `Order #${drawer.entityId}`,
    payment: `Payment ${drawer.entityId}`,
    product: `Product ${drawer.entityId}`,
    report: 'Report',
    gatewayEvent: `Payment ${drawer.entityId}`,
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <SheetContent>
        <header className="border-b border-border px-5 py-4">
          <h2 className="text-sm font-semibold text-fg">{titles[drawer.entity]}</h2>
          <p className="text-[11px] text-fg-subtle">Opened by IntentOS</p>
        </header>

        <div className="flex-1 overflow-y-auto p-5">
          {state.loading ? (
            <div className="space-y-3">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : state.error ? (
            <p className="flex items-center gap-2 text-xs text-danger"><PackageSearch className="size-4" /> {state.error}</p>
          ) : drawer.entity === 'order' ? (
            <OrderBody data={state.data as never} />
          ) : drawer.entity === 'payment' || drawer.entity === 'gatewayEvent' ? (
            <PaymentBody data={state.data as never} />
          ) : (
            <pre className="overflow-x-auto rounded-md border border-border bg-bg-subtle p-3 font-mono text-[11px] leading-relaxed text-fg-muted">
              {JSON.stringify(state.data, null, 2)}
            </pre>
          )}
        </div>
      </SheetContent>
    </Dialog>
  );
}

interface OrderData {
  orderNumber: string; customerName: string; customerEmailMasked: string; status: string;
  total: number; subtotal: number; tax: number; shipping: number;
  refundedAmount: number; refundableAmount: number; placedAt: string; channel: string; notes: string;
  items: { sku: string; name: string; quantity: number; unitPrice: number; lineTotal: number }[];
  payments: { paymentRef: string; method: string; status: string; amount: number; failureCode: string | null; failureMessage: string; initiatedAt: string; instrumentLabel: string; refundedAmount: number }[];
}

function OrderBody({ data }: { data: OrderData }) {
  const tone = (s: string) =>
    s === 'delivered' ? 'ok' : s === 'cancelled' ? 'danger' : s.includes('refund') ? 'warn' : 'info';

  return (
    <Highlightable id={`order-${data.orderNumber}`} className="space-y-5">
      <section className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={tone(data.status) as never}>{data.status.replace('_', ' ')}</Badge>
          <Badge tone="neutral">{data.channel}</Badge>
          <span className="ml-auto text-lg font-semibold tabular text-fg">{formatINR(data.total)}</span>
        </div>
        <dl className="space-y-1 text-xs">
          <Row label="Customer" value={data.customerName} />
          <Row label="Email" value={data.customerEmailMasked} mono />
          <Row label="Placed" value={formatDateTime(data.placedAt)} />
          {data.refundedAmount > 0 ? <Row label="Refunded" value={formatINR(data.refundedAmount)} /> : null}
          <Row label="Still refundable" value={formatINR(data.refundableAmount)} />
        </dl>
        {data.notes ? <p className="rounded-md border border-border bg-bg-subtle px-3 py-2 text-[11px] leading-relaxed text-fg-muted">{data.notes}</p> : null}
      </section>

      <Separator />

      <section>
        <p className="mb-2 text-[11px] font-medium tracking-wide text-fg-subtle uppercase">Items</p>
        <ul className="space-y-1.5">
          {data.items.map((i) => (
            <li key={i.sku} className="flex items-start justify-between gap-3 rounded-md border border-border bg-bg-subtle px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-xs text-fg">{i.name}</p>
                <p className="font-mono text-[10px] text-fg-subtle">{i.sku} × {i.quantity}</p>
              </div>
              <span className="shrink-0 text-xs tabular text-fg-muted">{formatINR(i.lineTotal)}</span>
            </li>
          ))}
        </ul>
      </section>

      <Separator />

      <section>
        <p className="mb-2 text-[11px] font-medium tracking-wide text-fg-subtle uppercase">
          Payment attempts ({data.payments.length})
        </p>
        <ul className="space-y-2">
          {data.payments.map((p) => (
            <li key={p.paymentRef} className="rounded-md border border-border bg-bg-subtle px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-[11px] text-fg">{p.paymentRef}</code>
                <Badge tone={p.status === 'failed' ? 'danger' : p.status === 'captured' ? 'ok' : 'warn'}>{p.status}</Badge>
                <Badge tone="neutral">{p.method}</Badge>
                <span className="ml-auto text-xs tabular text-fg-muted">{formatINR(p.amount)}</span>
              </div>
              {p.instrumentLabel ? <p className="mt-1 text-[10px] text-fg-subtle">{p.instrumentLabel}</p> : null}
              {p.failureCode ? (
                <p className="mt-1.5 rounded bg-danger-dim/30 px-2 py-1 text-[11px] text-danger">
                  <code className="font-mono">{p.failureCode}</code> — {p.failureMessage}
                </p>
              ) : null}
              {p.refundedAmount > 0 ? (
                <p className="mt-1.5 text-[11px] text-warn">Refunded {formatINR(p.refundedAmount)}</p>
              ) : null}
              <p className="mt-1 text-[10px] text-fg-subtle">{formatDateTime(p.initiatedAt)}</p>
            </li>
          ))}
        </ul>
      </section>
    </Highlightable>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-fg-subtle">{label}</dt>
      <dd className={mono ? 'font-mono text-fg-muted' : 'text-fg-muted'}>{value}</dd>
    </div>
  );
}

/**
 * Lets a human open the same drawer an `OPEN_DRAWER` directive opens, so the
 * manual path and the agent-driven path share one code path and one renderer.
 */
export function OpenEntityButton({
  kind, id, label = 'Inspect',
}: { kind: DrawerState['entity']; id: string; label?: string }) {
  const openDrawer = useUIDriver((s) => s.openDrawer);
  return (
    <Button variant="ghost" size="sm" onClick={() => openDrawer({ entity: kind, entityId: id })}>
      <PackageSearch className="size-3.5" /> {label}
    </Button>
  );
}

interface PaymentData {
  orderNumber: string; diagnosed: boolean; failedPaymentRef: string | null;
  failureCode: string | null; headline: string; explanation: string;
  categoryLabel: string; responsibleParty: string; remediation: string;
  retriable: boolean; amount: number; method: string; instrumentLabel: string;
  recovered: boolean; recoveredPaymentRef: string | null; recoveryNote: string;
  failureEventId: string | null;
  timeline: { eventId: string; type: string; occurredAt: string; message: string; isFailurePoint: boolean }[];
}

/**
 * Reads the output of `payment.diagnose_failure` - the same registered action
 * the diagnosis workflow runs - so clicking a row and asking the console a
 * question give the user the same explanation, drawn from the failure
 * catalogue rather than composed on the spot.
 */
function PaymentBody({ data }: { data: PaymentData }) {
  if (!data?.orderNumber) return null;

  return (
    <div className="space-y-5">
      <section
        className={cn(
          'rounded-lg border px-4 py-3',
          data.diagnosed ? 'border-danger/30 bg-danger-dim/15' : 'border-ok/30 bg-ok-dim/15',
        )}
      >
        <p className="text-sm font-medium text-fg">{data.headline}</p>
        <p className="mt-1.5 text-xs leading-relaxed text-fg-muted">{data.explanation}</p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {data.failureCode ? <Badge tone="danger">{data.failureCode.replaceAll('_', ' ')}</Badge> : null}
          {data.categoryLabel ? <Badge tone="neutral">{data.categoryLabel}</Badge> : null}
          <Badge tone="neutral">{formatINR(data.amount)} via {data.method}</Badge>
          {data.instrumentLabel ? <Badge tone="neutral">{data.instrumentLabel}</Badge> : null}
          {data.recovered ? <Badge tone="ok">recovered by retry</Badge> : null}
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-md border border-border bg-bg-subtle px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Who owns the fix</p>
          <p className="mt-1 text-xs text-fg">{data.responsibleParty}</p>
        </div>
        <div className="rounded-md border border-border bg-bg-subtle px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Retry safe?</p>
          <p className={cn('mt-1 text-xs', data.retriable ? 'text-ok' : 'text-warn')}>
            {data.retriable ? 'Yes — the same instrument may succeed' : 'No — retrying will decline again'}
          </p>
        </div>
      </section>

      {data.remediation ? (
        <section className="rounded-md border border-border bg-bg-subtle px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Recommended action</p>
          <p className="mt-1 text-xs leading-relaxed text-fg-muted">{data.remediation}</p>
        </section>
      ) : null}

      {data.recovered && data.recoveryNote ? (
        <p className="rounded-md border border-ok/30 bg-ok-dim/15 px-3 py-2 text-xs text-fg-muted">{data.recoveryNote}</p>
      ) : null}

      <section>
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
          Gateway event trail{data.failedPaymentRef ? ` — ${data.failedPaymentRef}` : ''}
        </p>
        <ol className="space-y-1.5">
          {data.timeline.map((e) => (
            <li key={e.eventId}>
              <Highlightable
                id={`gateway-event-${e.eventId}`}
                className={cn(
                  'rounded-md border px-3 py-2',
                  e.isFailurePoint ? 'border-danger/40 bg-danger-dim/20' : 'border-border bg-bg-subtle',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className={cn('font-mono text-[11px]', e.isFailurePoint ? 'text-danger' : 'text-fg')}>
                    {e.type}
                  </span>
                  <span className="shrink-0 text-[10px] text-fg-subtle">{formatDateTime(e.occurredAt)}</span>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-fg-muted">{e.message}</p>
              </Highlightable>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
