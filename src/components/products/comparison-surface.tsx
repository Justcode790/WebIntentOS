'use client';
import { useMemo } from 'react';
import {
  ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, Radar, Legend, Tooltip as RTooltip,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
} from 'recharts';
import { Trophy, X } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { cn, formatINR } from '@/lib/utils';

const SERIES_COLORS = ['var(--color-brand)', 'var(--color-ok)', 'var(--color-warn)', 'var(--color-info)'];

interface RevenuePayload {
  totals?: Record<string, number>;
  series?: { bucket: string; revenue: number; orders: number }[];
  periodLabel?: string;
  groupBy?: string;
}

interface ComparisonPayload {
  title: string;
  products: { sku: string; name: string; brand: string; price: number; rating: number; stock: number; belowReorder: boolean; attributes: Record<string, string> }[];
  rows: { attribute: string; label: string; better: 'higher' | 'lower'; cells: { sku: string; value: number | string; display: string; isBest: boolean }[] }[];
  chartData: Record<string, string | number>[];
  verdict: string;
  kind?: string;
}

/**
 * The surface a `SHOW_COMPARISON` directive opens. It is a real application
 * view rendered from the action's verified output - not a message describing
 * what the user should go and look at.
 */
export function ComparisonSurface({ title, payload, onClose }: { title: string; payload: unknown; onClose: () => void }) {
  const data = payload as ComparisonPayload & RevenuePayload;

  // analytics.get_revenue reuses this surface with a different payload shape.
  if (data?.kind === 'revenue') return <RevenueSurface title={title} data={data} onClose={onClose} />;
  if (!data?.products) return null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[6vh] w-[min(68rem,calc(100vw-2rem))] p-0">
        <DialogTitle className="border-b border-border px-5 py-4 text-sm font-semibold">{title}</DialogTitle>

        <div className="max-h-[76vh] space-y-5 overflow-y-auto p-5">
          <p className="flex items-start gap-2 rounded-md border border-brand/30 bg-brand-dim/20 px-3.5 py-2.5 text-sm text-brand-hi">
            <Trophy className="mt-0.5 size-4 shrink-0" />
            {data.verdict}
          </p>

          <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
            <div className="rounded-lg border border-border bg-bg-subtle p-4">
              <p className="mb-3 text-xs font-medium text-fg-muted">Attribute comparison</p>
              <Table>
                <THead>
                  <TR className="hover:bg-transparent">
                    <TH>Attribute</TH>
                    {data.products.map((p) => (
                      <TH key={p.sku} className="text-right">
                        <span className="block text-fg">{p.brand}</span>
                        <span className="block font-mono text-[10px] normal-case">{p.sku}</span>
                      </TH>
                    ))}
                  </TR>
                </THead>
                <TBody>
                  {data.rows.map((row) => (
                    <TR key={row.attribute}>
                      <TD className="text-fg">
                        {row.label}
                        <span className="ml-1 text-[10px] text-fg-subtle">({row.better} is better)</span>
                      </TD>
                      {row.cells.map((cell) => (
                        <TD key={cell.sku} className="text-right tabular">
                          <span className={cn('inline-flex items-center gap-1 rounded px-1.5 py-0.5',
                            cell.isBest && 'bg-ok-dim/40 font-semibold text-ok')}>
                            {cell.isBest ? <Trophy className="size-3" /> : null}
                            {cell.display}
                          </span>
                        </TD>
                      ))}
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>

            <div className="rounded-lg border border-border bg-bg-subtle p-4">
              <p className="mb-1 text-xs font-medium text-fg-muted">Normalised profile</p>
              <p className="mb-3 text-[10px] leading-relaxed text-fg-subtle">
                Each axis is rescaled 0–100 within this comparison so attributes with different units
                can be read together. Further out is better.
              </p>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={data.chartData} outerRadius="72%">
                    <PolarGrid stroke="var(--color-border)" />
                    <PolarAngleAxis dataKey="attribute" tick={{ fill: 'var(--color-fg-subtle)', fontSize: 10 }} />
                    {data.products.map((p, i) => (
                      <Radar
                        key={p.sku} name={p.sku} dataKey={p.sku}
                        stroke={SERIES_COLORS[i % SERIES_COLORS.length]}
                        fill={SERIES_COLORS[i % SERIES_COLORS.length]} fillOpacity={0.16} strokeWidth={2}
                      />
                    ))}
                    <Legend wrapperStyle={{ fontSize: 10, color: 'var(--color-fg-subtle)' }} />
                    <RTooltip contentStyle={tooltipStyle} />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.products.map((p, i) => (
              <div key={p.sku} className="rounded-lg border border-border bg-bg-subtle p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-fg">{p.name}</p>
                    <p className="font-mono text-[10px] text-fg-subtle">{p.sku}</p>
                  </div>
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />
                </div>
                <p className="mt-2 text-lg font-semibold tabular text-fg">{formatINR(p.price)}</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge tone="neutral">★ {p.rating.toFixed(1)}</Badge>
                  <Badge tone={p.belowReorder ? 'danger' : p.stock > 0 ? 'ok' : 'danger'}>{p.stock} in stock</Badge>
                </div>
                <dl className="mt-2.5 space-y-0.5">
                  {Object.entries(p.attributes ?? {}).slice(0, 5).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2 text-[11px]">
                      <dt className="text-fg-subtle capitalize">{k.replace(/([A-Z])/g, ' $1')}</dt>
                      <dd className="text-fg-muted">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </div>

        <div className="flex justify-end border-t border-border px-5 py-3">
          <Button size="sm" variant="ghost" onClick={onClose}><X /> Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const tooltipStyle = {
  background: 'var(--color-surface)',
  border: '1px solid var(--color-border-hi)',
  borderRadius: 8,
  fontSize: 11,
  color: 'var(--color-fg)',
  boxShadow: '0 8px 24px oklch(0 0 0 / 0.18)',
};

function RevenueSurface({
  title, data, onClose,
}: {
  title: string;
  data: RevenuePayload;
  onClose: () => void;
}) {
  const cards = useMemo(() => {
    const totals = data.totals ?? {};
    return [
      { label: 'Gross revenue', value: formatINR(totals.grossRevenue ?? 0, { compact: true }) },
      { label: 'Net of refunds', value: formatINR(totals.netRevenue ?? 0, { compact: true }) },
      { label: 'Orders', value: String(totals.orderCount ?? 0) },
      { label: 'Avg order value', value: formatINR(totals.averageOrderValue ?? 0, { compact: true }) },
      { label: 'Payment success', value: `${totals.paymentSuccessRate ?? 0}%` },
      { label: 'Failed payments', value: String(totals.failedPaymentCount ?? 0) },
    ];
  }, [data.totals]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[8vh] w-[min(60rem,calc(100vw-2rem))] p-0">
        <DialogTitle className="border-b border-border px-5 py-4 text-sm font-semibold">{title}</DialogTitle>
        <div className="max-h-[70vh] space-y-5 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {cards.map((c) => (
              <div key={c.label} className="rounded-lg border border-border bg-bg-subtle px-3 py-2.5">
                <p className="text-[10px] tracking-wide text-fg-subtle uppercase">{c.label}</p>
                <p className="mt-1 text-base font-semibold tabular text-fg">{c.value}</p>
              </div>
            ))}
          </div>
          <div className="h-72 rounded-lg border border-border bg-bg-subtle p-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.series ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                <XAxis dataKey="bucket" tick={{ fill: 'var(--color-fg-subtle)', fontSize: 10 }} />
                <YAxis tick={{ fill: 'var(--color-fg-subtle)', fontSize: 10 }} tickFormatter={(v: number) => formatINR(Number(v), { compact: true })} />
                <RTooltip contentStyle={tooltipStyle} formatter={(v) => formatINR(Number(v))} />
                <Bar dataKey="revenue" fill="var(--color-brand)" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="flex justify-end border-t border-border px-5 py-3">
          <Button size="sm" variant="ghost" onClick={onClose}><X /> Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
