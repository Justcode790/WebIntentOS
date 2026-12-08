'use client';
import { AlertOctagon, ArrowRight, CheckCircle2, Clock, Wrench, X, UserCog } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn, formatINR } from '@/lib/utils';
import { Highlightable } from '@/components/layout/driver-surfaces';

interface TimelineEvent {
  eventId: string; type: string; occurredAt: string; code: string;
  message: string; latencyMs: number; isFailurePoint: boolean;
  payload: Record<string, unknown>;
}

interface DiagnosisPayload {
  orderNumber: string; diagnosed: boolean; failedPaymentRef: string | null;
  failureCode: string | null; headline: string; explanation: string;
  category: string; categoryLabel: string; responsibleParty: string;
  remediation: string; retriable: boolean; amount: number; method: string;
  instrumentLabel: string; recovered: boolean; recoveredPaymentRef: string | null;
  recoveryNote: string; timeline: TimelineEvent[]; failureEventId: string | null;
}

/**
 * The surface a `SHOW_DIAGNOSIS` directive opens. Everything shown here comes
 * from the action's verified output and the failure catalogue - the
 * explanation is looked up, never generated, so it cannot be hallucinated.
 */
export function DiagnosisSurface({ title, payload, onClose }: { title: string; payload: unknown; onClose: () => void }) {
  const d = payload as DiagnosisPayload;
  if (!d?.orderNumber) return null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[7vh] w-[min(56rem,calc(100vw-2rem))] p-0">
        <DialogTitle className="border-b border-border px-5 py-4 text-sm font-semibold">{title}</DialogTitle>

        <div className="max-h-[74vh] overflow-y-auto">
          {/* Verdict */}
          <div className={cn('border-b px-5 py-4', d.diagnosed ? 'border-danger/25 bg-danger-dim/15' : 'border-ok/25 bg-ok-dim/15')}>
            <div className="flex items-start gap-3">
              {d.diagnosed ? <AlertOctagon className="mt-0.5 size-5 shrink-0 text-danger" /> : <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" />}
              <div className="min-w-0 flex-1">
                <p className={cn('text-sm font-semibold', d.diagnosed ? 'text-danger' : 'text-ok')}>{d.headline}</p>
                <p className="mt-1.5 text-[13px] leading-relaxed text-fg-muted">{d.explanation}</p>
                {d.diagnosed ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    <Badge tone="danger"><code className="font-mono">{d.failureCode}</code></Badge>
                    <Badge tone="neutral">{d.categoryLabel}</Badge>
                    <Badge tone="neutral">{formatINR(d.amount)} via {d.method}</Badge>
                    {d.instrumentLabel ? <Badge tone="neutral">{d.instrumentLabel}</Badge> : null}
                    {d.recovered ? <Badge tone="ok"><CheckCircle2 /> recovered by retry</Badge> : <Badge tone="warn">not recovered</Badge>}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {d.diagnosed ? (
            <div className="grid gap-0 lg:grid-cols-[1fr_1.15fr]">
              {/* What to do */}
              <div className="space-y-4 border-b border-border p-5 lg:border-r lg:border-b-0">
                <section>
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-fg-subtle uppercase">
                    <UserCog className="size-3" /> Who owns the fix
                  </p>
                  <p className="text-sm text-fg">{d.responsibleParty}</p>
                </section>

                <section>
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-fg-subtle uppercase">
                    <Wrench className="size-3" /> Recommended action
                  </p>
                  <p className="text-[13px] leading-relaxed text-fg-muted">{d.remediation}</p>
                </section>

                <section>
                  <p className="mb-1.5 text-[11px] font-medium tracking-wide text-fg-subtle uppercase">Retry safe?</p>
                  <Badge tone={d.retriable ? 'ok' : 'warn'}>
                    {d.retriable ? 'Yes — the same instrument may succeed' : 'No — a retry will fail the same way'}
                  </Badge>
                </section>

                {d.recovered ? (
                  <section className="rounded-md border border-ok/30 bg-ok-dim/15 px-3 py-2.5">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-ok">
                      <CheckCircle2 className="size-3.5" /> Order was ultimately paid
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-fg-muted">{d.recoveryNote}</p>
                  </section>
                ) : null}
              </div>

              {/* Gateway trail */}
              <div className="p-5">
                <p className="mb-3 flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-fg-subtle uppercase">
                  <Clock className="size-3" /> Gateway event trail · {d.failedPaymentRef}
                </p>
                <ol className="relative space-y-0 border-l border-border pl-5">
                  {d.timeline.map((e) => (
                    <li key={e.eventId} className="relative pb-4 last:pb-0">
                      <span
                        className={cn(
                          'absolute -left-[26px] top-1 grid size-3 place-items-center rounded-full border-2 border-bg',
                          e.isFailurePoint ? 'bg-danger' : e.type.includes('captured') || e.type.includes('authorized') ? 'bg-ok' : 'bg-border-hi',
                        )}
                      />
                      <Highlightable id={`gateway-event-${e.eventId}`}>
                        <div className={cn('rounded-md px-2.5 py-2', e.isFailurePoint && 'bg-danger-dim/25')}>
                          <div className="flex flex-wrap items-baseline gap-2">
                            <code className={cn('font-mono text-[11px] font-medium', e.isFailurePoint ? 'text-danger' : 'text-fg')}>{e.type}</code>
                            {e.code ? <span className="rounded bg-surface-hi px-1 font-mono text-[10px] text-fg-subtle">{e.code}</span> : null}
                            <span className="ml-auto font-mono text-[10px] text-fg-subtle">
                              {new Date(e.occurredAt).toLocaleTimeString('en-IN', { hour12: false })} · {e.latencyMs}ms
                            </span>
                          </div>
                          <p className={cn('mt-0.5 text-[11px] leading-relaxed', e.isFailurePoint ? 'text-danger' : 'text-fg-subtle')}>
                            {e.message}
                          </p>
                          {e.isFailurePoint && e.payload?.networkMessage ? (
                            <p className="mt-1 font-mono text-[10px] text-fg-subtle">
                              <ArrowRight className="mr-1 inline size-2.5" />
                              {String(e.payload.networkMessage)}
                            </p>
                          ) : null}
                        </div>
                      </Highlightable>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex justify-end border-t border-border px-5 py-3">
          <Button size="sm" variant="ghost" onClick={onClose}><X /> Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
