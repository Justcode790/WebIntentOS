import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  ArrowLeft, CircleCheck, CircleX, Clock, GitBranch, Link2, RotateCcw, ShieldCheck, Sparkles, Undo2,
} from 'lucide-react';
import { getPrincipal } from '@/auth';
import { getWorkflowDetail } from '@/lib/data/queries';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/misc';
import { formatDateTime, relativeTime } from '@/lib/utils';
import { SIDE_EFFECT_TONE, WORKFLOW_TONE } from '@/lib/ui/tones';

export const dynamic = 'force-dynamic';

const STEP_TONE: Record<string, 'neutral' | 'ok' | 'warn' | 'danger' | 'info' | 'brand'> = {
  PENDING: 'neutral', BLOCKED: 'neutral', RUNNING: 'info', VERIFYING: 'info',
  SUCCEEDED: 'ok', FAILED: 'danger', SKIPPED: 'neutral',
  WAITING_FOR_APPROVAL: 'warn', COMPENSATED: 'warn',
};

const DECISION_TONE: Record<string, 'ok' | 'danger' | 'warn'> = {
  allow: 'ok', deny: 'danger', escalate: 'warn',
};

export default async function WorkflowDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const principal = await getPrincipal();
  if (!principal) redirect('/login');
  const { id } = await params;
  const detail = await getWorkflowDetail(principal, id);
  if (!detail) notFound();
  const { workflow: w, events } = detail;

  return (
    <>
      <Link href="/workflows" className="mb-4 inline-flex items-center gap-1.5 text-xs text-fg-subtle hover:text-fg">
        <ArrowLeft className="size-3.5" /> All workflows
      </Link>

      <PageHeader
        icon={<GitBranch />}
        title={w.goal}
        description={`“${w.rawText}” · planned by ${w.planner?.provider ?? 'unknown'}${
          w.planner?.model ? ` (${w.planner.model})` : ''
        }${w.planner?.fellBackToMock ? ' — fell back to the deterministic planner' : ''}`}
        actions={
          <>
            <Badge tone={SIDE_EFFECT_TONE[w.maxSideEffect] ?? 'neutral'}>{w.maxSideEffect}</Badge>
            <Badge tone={WORKFLOW_TONE[w.state] ?? 'neutral'}>{w.state.replaceAll('_', ' ').toLowerCase()}</Badge>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Plan and execution</CardTitle>
              <CardDescription>
                Execution order: {w.executionOrder.join(' → ') || 'not compiled'}. Each step was re-authorised with its
                resolved arguments immediately before it ran.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {w.steps.map((s, i) => (
                <div key={s.id} className="rounded-lg border border-border bg-bg-subtle p-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-fg">
                        <span className="mr-2 font-mono text-[11px] text-fg-subtle">{i + 1}.</span>
                        {s.title || s.actionId}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-fg-subtle">
                        {s.actionId} v{s.actionVersion} · step {s.id}
                        {s.dependsOn.length > 0 ? (
                          <span className="ml-1 inline-flex items-center gap-1">
                            <Link2 className="size-3" /> depends on {s.dependsOn.join(', ')}
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge tone={SIDE_EFFECT_TONE[s.sideEffect] ?? 'neutral'}>{s.sideEffect}</Badge>
                      <Badge tone={STEP_TONE[s.state] ?? 'neutral'}>{s.state.replaceAll('_', ' ').toLowerCase()}</Badge>
                    </div>
                  </div>

                  {s.rationale ? <p className="mt-2 text-xs leading-relaxed text-fg-muted">{s.rationale}</p> : null}

                  {s.resolvedArgs || s.rawArgs ? (
                    <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-bg px-3 py-2 text-[10.5px] leading-relaxed text-fg-subtle">
                      {JSON.stringify(s.resolvedArgs ?? s.rawArgs, null, 2)}
                    </pre>
                  ) : null}

                  {s.summary ? (
                    <p className="mt-2 flex items-start gap-1.5 text-xs text-fg">
                      <Sparkles className="mt-0.5 size-3 shrink-0 text-brand-hi" /> {s.summary}
                    </p>
                  ) : null}

                  {s.verification ? (
                    <div className="mt-2 space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                        State verification {s.verification.passed ? '(passed)' : '(failed)'}
                      </p>
                      {s.verification.checks.map((c) => (
                        <p key={c.name} className="flex items-start gap-1.5 text-[11px]">
                          {c.passed ? (
                            <CircleCheck className="mt-0.5 size-3 shrink-0 text-ok" />
                          ) : (
                            <CircleX className="mt-0.5 size-3 shrink-0 text-danger" />
                          )}
                          <span className="font-mono text-fg-muted">{c.name}</span>
                          {c.detail ? <span className="text-fg-subtle">— {c.detail}</span> : null}
                        </p>
                      ))}
                    </div>
                  ) : null}

                  {s.recoveryAttempts.length > 0 ? (
                    <div className="mt-2 space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Recovery</p>
                      {s.recoveryAttempts.map((r, ri) => (
                        <p key={ri} className="flex items-start gap-1.5 text-[11px] text-fg-muted">
                          <RotateCcw className="mt-0.5 size-3 shrink-0 text-warn" />
                          <span className="font-mono">{r.strategy}</span> attempt {r.attempt} —{' '}
                          {r.succeeded ? 'recovered' : 'did not recover'}
                          {r.detail ? <span className="text-fg-subtle"> · {r.detail}</span> : null}
                        </p>
                      ))}
                    </div>
                  ) : null}

                  {s.compensated ? (
                    <p className="mt-2 flex items-center gap-1.5 text-[11px] text-warn">
                      <Undo2 className="size-3" /> This step was compensated — its effect was reversed by an inverse action.
                    </p>
                  ) : null}

                  {s.error ? (
                    <pre className="mt-2 overflow-x-auto rounded-md border border-danger/40 bg-danger-dim/20 px-3 py-2 text-[10.5px] leading-relaxed text-danger">
                      {JSON.stringify(s.error, null, 2)}
                    </pre>
                  ) : null}

                  {s.durationMs > 0 ? (
                    <p className="mt-2 flex items-center gap-1.5 text-[10px] text-fg-subtle">
                      <Clock className="size-3" /> {s.durationMs} ms
                      {s.attempt > 1 ? ` · ${s.attempt} attempts` : ''}
                    </p>
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>

          {events.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Audit trail</CardTitle>
                <CardDescription>
                  Hash-chained records for this workflow. Verify the whole chain from the{' '}
                  <Link href={`/audit?workflowId=${String(w._id)}`} className="text-brand-hi hover:underline">audit log</Link>.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {events.map((e) => (
                  <div key={String(e._id)} className="flex items-start gap-2 text-[11px]">
                    <span className="w-12 shrink-0 font-mono text-fg-subtle">#{e.sequence}</span>
                    <Badge tone="neutral" className="shrink-0">{e.type}</Badge>
                    <span className="min-w-0 flex-1 text-fg-muted">{e.summary}</span>
                    <span className="shrink-0 text-fg-subtle">{relativeTime(e.at)}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4 text-brand-hi" /> Permission decisions</CardTitle>
              <CardDescription>Taken by deterministic application code, never by the model.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {w.permissionDecisions.length === 0 ? (
                <p className="text-xs text-fg-subtle">No decisions recorded.</p>
              ) : (
                w.permissionDecisions.map((d, i) => (
                  <div key={`${d.stepId}-${i}`} className="rounded-md border border-border bg-bg-subtle px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-fg">{d.actionId}</span>
                      <Badge tone={DECISION_TONE[d.decision] ?? 'neutral'}>{d.decision}</Badge>
                    </div>
                    {d.reason ? <p className="mt-1 text-[11px] leading-relaxed text-fg-muted">{d.reason}</p> : null}
                    {d.missingPermissions.length > 0 ? (
                      <p className="mt-1 text-[10px] text-danger">missing: {d.missingPermissions.join(', ')}</p>
                    ) : null}
                    {d.failedGuard ? <p className="mt-1 text-[10px] text-warn">guard: {d.failedGuard}</p> : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Metadata</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-[11px]">
              {[
                ['Workflow id', String(w._id)],
                ['Requested by', `${principal.name} (${w.userRole})`],
                ['Confidence', `${Math.round(w.confidence * 100)}%`],
                ['Needed confirmation', w.requiresConfirmation ? 'yes' : 'no'],
                ['Confirmed at', w.confirmedAt ? formatDateTime(w.confirmedAt) : '—'],
                ['Created', formatDateTime(w.createdAt)],
                ['Started', w.startedAt ? formatDateTime(w.startedAt) : '—'],
                ['Finished', w.finishedAt ? formatDateTime(w.finishedAt) : '—'],
                ['Planner latency', w.planner?.latencyMs ? `${w.planner.latencyMs} ms` : '—'],
                ['UI directives', String(w.directives.length)],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3">
                  <span className="text-fg-subtle">{label}</span>
                  <span className="max-w-[60%] truncate text-right font-mono text-fg-muted">{value}</span>
                </div>
              ))}
              <Separator className="my-1" />
              {w.summary ? <p className="leading-relaxed text-fg-muted">{w.summary}</p> : null}
            </CardContent>
          </Card>

          {w.clarifications.length > 0 ? (
            <Card>
              <CardHeader><CardTitle>Clarifications asked</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-[11px] text-fg-muted">
                {w.clarifications.map((c, i) => (
                  <pre key={i} className="overflow-x-auto rounded-md border border-border bg-bg-subtle px-2.5 py-2">
                    {JSON.stringify(c, null, 2)}
                  </pre>
                ))}
              </CardContent>
            </Card>
          ) : null}

          <Button variant="outline" asChild className="w-full">
            <Link href="/workflows">Back to workflows</Link>
          </Button>
        </div>
      </div>
    </>
  );
}
