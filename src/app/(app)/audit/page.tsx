import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ScrollText } from 'lucide-react';
import { getPrincipal } from '@/auth';
import { getAuditEvents } from '@/lib/data/queries';
import { PageHeader, StatTile } from '@/components/layout/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/misc';
import { FilterToolbar } from '@/components/layout/filter-toolbar';
import { ChainVerifier } from '@/components/audit/chain-verifier';
import { formatDateTime } from '@/lib/utils';

export const dynamic = 'force-dynamic';

const TYPE_TONE = (type: string): 'ok' | 'danger' | 'warn' | 'info' | 'neutral' | 'brand' => {
  if (type.endsWith('.failed') || type.endsWith('.denied') || type.endsWith('.rejected')) return 'danger';
  if (type.endsWith('.succeeded') || type.endsWith('.passed') || type.endsWith('.completed')) return 'ok';
  if (type.startsWith('approval') || type.startsWith('recovery') || type.startsWith('compensation')) return 'warn';
  if (type.startsWith('permission')) return 'brand';
  return 'info';
};

export default async function AuditPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  if (!principal.permissions.has('audit:read')) {
    return (
      <EmptyState
        icon={<ScrollText />}
        title="The audit log is not available to your role"
        description={`${principal.role} does not hold audit:read. The check runs server-side, so the page cannot be reached by URL either.`}
      />
    );
  }

  const sp = await searchParams;
  const flat = Object.fromEntries(
    Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  ) as Record<string, string | undefined>;
  const { items, types, total } = await getAuditEvents(principal, flat);

  return (
    <>
      <PageHeader
        icon={<ScrollText />}
        title="Audit log"
        description="Append-only and hash-chained: every record carries a SHA-256 over its own canonical JSON plus the previous record's hash, with a global sequence so deletions show up too."
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <StatTile label="Events in view" value={items.length} hint={`${total} match the filter`} />
        <StatTile label="Latest sequence" value={items[0]?.sequence ?? 0} />
        <StatTile label="Distinct event types" value={types.length} />
      </div>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Integrity</CardTitle>
          <CardDescription>
            Recomputes the chain over the stored documents. Mutating, reordering or deleting a record all break it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChainVerifier workflowId={flat.workflowId} />
        </CardContent>
      </Card>

      <div className="mb-4">
        <FilterToolbar
          fields={[
            { key: 'type', label: 'Event type', kind: 'select', options: types.map((t) => ({ value: t, label: t })) },
            { key: 'workflowId', label: 'Workflow id', kind: 'text', placeholder: 'Filter by workflow id' },
          ]}
        />
      </div>

      <Card>
        <CardContent className="space-y-1.5 py-3">
          {items.length === 0 ? (
            <EmptyState icon={<ScrollText />} title="No audit events match this filter" />
          ) : (
            items.map((e) => (
              <div key={String(e._id)} className="rounded-md border border-border bg-bg-subtle px-3 py-2">
                <div className="flex flex-wrap items-start gap-2">
                  <span className="w-14 shrink-0 font-mono text-[11px] text-fg-subtle">#{e.sequence}</span>
                  <Badge tone={TYPE_TONE(e.type)} className="shrink-0">{e.type}</Badge>
                  <span className="min-w-0 flex-1 text-xs text-fg-muted">{e.summary}</span>
                  <span className="shrink-0 text-[11px] text-fg-subtle">{formatDateTime(e.at)}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-14 text-[10px] text-fg-subtle">
                  {e.userRole ? <span>role {e.userRole}</span> : null}
                  {e.actionId ? <span className="font-mono">{e.actionId}</span> : null}
                  {e.stepId ? <span className="font-mono">step {e.stepId}</span> : null}
                  {e.workflowId ? (
                    <Link href={`/workflows/${String(e.workflowId)}`} className="text-brand-hi hover:underline">
                      workflow {String(e.workflowId).slice(-6)}
                    </Link>
                  ) : null}
                  <span className="font-mono" title={`previous ${e.previousHash}`}>hash {e.hash.slice(0, 12)}…</span>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </>
  );
}
