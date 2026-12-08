'use client';

import * as React from 'react';
import { ChevronDown, FileText, Download } from 'lucide-react';
import { useUIDriver } from '@/stores/ui-driver';
import { Highlightable } from '@/components/layout/driver-surfaces';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/misc';
import { cn, formatDateTime, formatINR } from '@/lib/utils';

export interface ReportRow {
  _id: string;
  reportCode: string;
  title: string;
  kind: string;
  periodLabel: string;
  periodFrom: string;
  periodTo: string;
  rowCount: number;
  metrics: Record<string, unknown>;
  series: Record<string, unknown>[];
  exportedAt: string | null;
  exportFormat: 'csv' | 'json' | null;
  createdAt: string;
}

const KIND_LABEL: Record<string, string> = {
  sales_summary: 'Sales summary',
  failed_payments: 'Failed payments',
  inventory_health: 'Inventory health',
  refund_activity: 'Refund activity',
};

const MONEY_HINTS = ['revenue', 'amount', 'total', 'refunded', 'value', 'aov'];

/** `averageOrderValue` / `gross_revenue` → "average order value". */
function humanise(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .toLowerCase();
}

function renderMetric(key: string, value: unknown): string {
  if (typeof value === 'number') {
    const isMoney = MONEY_HINTS.some((hint) => key.toLowerCase().includes(hint));
    return isMoney ? formatINR(value) : value.toLocaleString('en-IN');
  }
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * A `SHOW_REPORT` directive sets the active report id in the driver store; this
 * list expands and scrolls to that report so a generated report becomes visible
 * without the user hunting for it.
 */
export function ReportList({ reports }: { reports: ReportRow[] }) {
  const activeReportId = useUIDriver((s) => s.activeReportId);
  // A SHOW_REPORT directive wins until the user clicks something themselves;
  // `clickedFor` records which directive the manual choice was made against, so
  // a *new* directive takes over again. Derived, so no setState in an effect.
  const [clicked, setClicked] = React.useState<{ id: string | null; against: string | null } | null>(null);
  const open =
    activeReportId && clicked?.against !== activeReportId
      ? activeReportId
      : clicked
        ? clicked.id
        : (reports[0]?._id ?? null);

  React.useEffect(() => {
    if (!activeReportId) return;
    document
      .querySelector(`[data-io-id="report-${activeReportId}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeReportId]);

  return (
    <div className="space-y-3">
      {reports.map((r) => {
        const expanded = open === r._id;
        return (
          <Highlightable key={r._id} id={`report-${r._id}`} className="rounded-lg">
            <div
              className={cn(
                'rounded-lg border bg-surface transition-colors',
                expanded ? 'border-border-hi' : 'border-border',
              )}
            >
              <button
                type="button"
                className="flex w-full items-start gap-3 px-4 py-3 text-left"
                onClick={() => setClicked({ id: expanded ? null : r._id, against: activeReportId })}
                aria-expanded={expanded}
              >
                <FileText className="mt-0.5 size-4 shrink-0 text-brand-hi" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-fg">{r.title}</p>
                    <Badge tone="info">{KIND_LABEL[r.kind] ?? r.kind}</Badge>
                    {r.exportedAt ? <Badge tone="ok"><Download /> {r.exportFormat}</Badge> : null}
                  </div>
                  <p className="mt-1 text-[11px] text-fg-subtle">
                    <span className="font-mono">{r.reportCode}</span> · {r.periodLabel} · {r.rowCount} row
                    {r.rowCount === 1 ? '' : 's'} · generated {formatDateTime(r.createdAt)}
                  </p>
                </div>
                <ChevronDown className={cn('mt-0.5 size-4 shrink-0 text-fg-subtle transition-transform', expanded && 'rotate-180')} />
              </button>

              {expanded ? (
                <div className="px-4 pb-4">
                  <Separator className="mb-3" />
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {Object.entries(r.metrics).map(([key, value]) => (
                      <div key={key} className="rounded-md border border-border bg-bg-subtle px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                          {humanise(key)}
                        </p>
                        <p className="mt-1 text-sm font-medium tabular-nums text-fg">{renderMetric(key, value)}</p>
                      </div>
                    ))}
                  </div>

                  {r.series.length > 0 ? (
                    <div className="mt-3 overflow-x-auto rounded-md border border-border">
                      <table className="w-full text-xs">
                        <thead className="bg-bg-subtle">
                          <tr>
                            {Object.keys(r.series[0] ?? {}).map((col) => (
                              <th key={col} className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                                {humanise(col)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {r.series.slice(0, 12).map((row, i) => (
                            <tr key={i} className="border-t border-border/70">
                              {Object.entries(row).map(([col, value]) => (
                                <td key={col} className="px-3 py-1.5 tabular-nums text-fg-muted">
                                  {renderMetric(col, value)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {r.series.length > 12 ? (
                        <p className="border-t border-border bg-bg-subtle px-3 py-1.5 text-[10px] text-fg-subtle">
                          {r.series.length - 12} more row{r.series.length - 12 === 1 ? '' : 's'} — export the report to see them all.
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  <p className="mt-3 text-[11px] text-fg-subtle">
                    Exporting is a registered action. Ask the console to “export report {r.reportCode} as csv” —
                    customer-level exports are Admin-only and will be refused for other roles.
                  </p>
                </div>
              ) : null}
            </div>
          </Highlightable>
        );
      })}
    </div>
  );
}
