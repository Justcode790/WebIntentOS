import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ShieldCheck, Workflow as WorkflowIcon } from 'lucide-react';
import { getPrincipal } from '@/auth';
import { getWorkflows } from '@/lib/data/queries';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/misc';
import { ApprovalCard, type ApprovalRow } from '@/components/workflows/approval-card';
import { ResumeWorkflowButton } from '@/components/workflows/resume-button';
import { formatDateTime, relativeTime } from '@/lib/utils';
import { SIDE_EFFECT_TONE, WORKFLOW_TONE } from '@/lib/ui/tones';

export const dynamic = 'force-dynamic';

export default async function WorkflowsPage() {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  const { items, approvals, canDecide } = await getWorkflows(principal);

  return (
    <>
      <PageHeader
        icon={<WorkflowIcon />}
        title="Workflows"
        description="Every intent you have run, the plan it compiled to, and what the executor actually did. Approvals that need a decision appear first."
      />

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-warn" /> Pending approvals
            {approvals.length > 0 ? <Badge tone="warn">{approvals.length}</Badge> : null}
          </CardTitle>
          <CardDescription>
            {canDecide
              ? `As ${principal.role} you can decide requests addressed to your role. You cannot approve your own.`
              : 'Requests you raised that are waiting on an approver.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {approvals.length === 0 ? (
            <p className="py-4 text-center text-xs text-fg-subtle">Nothing waiting on a decision.</p>
          ) : (
            (approvals as unknown as ApprovalRow[]).map((a) => (
              <ApprovalCard
                key={a._id}
                approval={a}
                // Separation of duties: the decide buttons are hidden for a
                // request you raised yourself. `decideApproval` refuses it
                // server-side regardless - this only avoids a pointless click.
                canDecide={canDecide && a.requestedByUserId !== principal.userId}
              />
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>History</CardTitle>
          <CardDescription>Your last {items.length} workflow{items.length === 1 ? '' : 's'}.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {items.length === 0 ? (
            <EmptyState
              icon={<WorkflowIcon />}
              title="No workflows yet"
              description="Press ⌘K / Ctrl+K and describe what you want done."
            />
          ) : (
            items.map((w) => {
              const done = w.steps.filter((s) => s.state === 'SUCCEEDED').length;
              return (
                <Link
                  key={String(w._id)}
                  href={`/workflows/${String(w._id)}`}
                  className="block rounded-lg border border-border bg-surface px-4 py-3 transition-colors hover:border-border-hi hover:bg-surface-hi/50"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-fg">{w.goal}</p>
                      <p className="mt-1 text-[11px] text-fg-subtle">
                        {done}/{w.steps.length} step{w.steps.length === 1 ? '' : 's'} succeeded ·{' '}
                        {formatDateTime(w.createdAt)} · {relativeTime(w.createdAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {w.state === 'APPROVED' ? <ResumeWorkflowButton workflowId={String(w._id)} /> : null}
                      <Badge tone={SIDE_EFFECT_TONE[w.maxSideEffect] ?? 'neutral'}>{w.maxSideEffect}</Badge>
                      <Badge tone={WORKFLOW_TONE[w.state] ?? 'neutral'}>{w.state.replaceAll('_', ' ').toLowerCase()}</Badge>
                    </div>
                  </div>
                </Link>
              );
            })
          )}
        </CardContent>
      </Card>
    </>
  );
}
