'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { toast } from 'sonner';
import {
  Sparkles, CornerDownLeft, Loader2, ShieldAlert, AlertTriangle,
  Play, X, FlaskConical, HelpCircle, Workflow as WorkflowIcon, Ban,
} from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/misc';
import { useIntentStore, type WorkflowSnapshot } from '@/stores/intent';
import { useUIDriver } from '@/stores/ui-driver';
import { useWorkflowStream } from '@/hooks/use-workflow-stream';
import { useDirectiveRunner } from '@/hooks/use-directive-runner';
import { SideEffectBadge, DecisionBadge, StepStateIcon } from '@/components/execution/step-visuals';
import { uiDirectiveSchema } from '@/types/ui-directive';
import { cn } from '@/lib/utils';

const SUGGESTIONS = [
  'Why did order #4471 fail?',
  'Compare these three products based on price, rating and stock availability',
  'Refund ₹12,400 for order #4471',
  "Prepare a sales report using last month's data",
  'What is low on stock?',
  "Show today's failed transactions",
];


/** sessionStorage key holding the workflow this tab is watching. */
const ACTIVE_RUN_KEY = 'intentos:active-run';

function clearActiveRun(): void {
  try { sessionStorage.removeItem(ACTIVE_RUN_KEY); } catch { /* private mode */ }
}

export function IntentConsole({ selectedSkus }: { selectedSkus?: string[] }) {
  const pathname = usePathname();
  const runDirective = useDirectiveRunner();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [dryRun, setDryRun] = useState(false);

  const s = useIntentStore();

  // Ctrl/Cmd + K opens the console from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const store = useIntentStore.getState();
        if (store.open) {
          store.setOpen(false);
          return;
        }
        // Reopening after a finished run starts clean rather than reviving the
        // previous objective and its timeline.
        if (store.phase === 'done' || store.phase === 'rejected') store.reset();
        store.setOpen(true);
      }
      if (e.key === 'Escape' && useIntentStore.getState().phase === 'idle') {
        useIntentStore.getState().setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /**
   * Rejoin after a browser refresh.
   *
   * The workflow kept running on the server, so the console fetches a snapshot,
   * rebuilds the timeline from it, replays the directives that already fired
   * (restoring the screen the workflow drove you to) and resubscribes to the
   * stream for whatever is still to come.
   */
  useEffect(() => {
    let cancelled = false;
    let active: string | null = null;
    try { active = sessionStorage.getItem(ACTIVE_RUN_KEY); } catch { active = null; }
    if (!active) return;

    void (async () => {
      try {
        const res = await fetch(`/api/workflows/${active}`);
        if (!res.ok) { clearActiveRun(); return; }
        const snapshot = (await res.json()) as WorkflowSnapshot & { directives?: unknown[] };
        if (cancelled) return;
        useIntentStore.getState().rehydrate(snapshot);
        for (const entry of snapshot.directives ?? []) {
          const parsed = uiDirectiveSchema.safeParse((entry as { directive?: unknown })?.directive ?? entry);
          if (parsed.success) runDirective(parsed.data);
        }
        const terminal = ['COMPLETED', 'FAILED', 'CANCELLED', 'COMPENSATED', 'WAITING_FOR_APPROVAL'];
        if (terminal.includes(snapshot.state)) clearActiveRun();
      } catch {
        clearActiveRun();
      }
    })();

    return () => { cancelled = true; };
  }, [runDirective]);

  useWorkflowStream(
    s.phase === 'executing' || s.phase === 'awaiting_approval' ? s.workflowId : null,
    useCallback(
      (event) => {
        useIntentStore.getState().applyEvent(event);
        if (event.type === 'ui.directive') runDirective(event.directive);
        if (event.type === 'workflow.done') clearActiveRun();
      },
      [runDirective],
    ),
  );

  async function submit() {
    const text = s.input.trim();
    if (!text) return;
    s.startPlanning();
    try {
      const res = await fetch('/api/intent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text,
          context: {
            route: pathname,
            selectedSkus,
            focusedEntity: useUIDriver.getState().drawer
              ? {
                  type: useUIDriver.getState().drawer!.entity === 'gatewayEvent'
                    ? 'payment'
                    : useUIDriver.getState().drawer!.entity,
                  id: useUIDriver.getState().drawer!.entityId,
                }
              : undefined,
          },
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        s.setError(body?.error?.message ?? 'The request could not be planned.');
        return;
      }
      s.applyOutcome(body);
    } catch {
      s.setError('Could not reach the planner.');
    }
  }

  async function execute() {
    if (!s.workflowId) return;
    // Remembered so a refresh mid-run can rejoin. Execution itself happens
    // server-side and does not depend on this tab staying open.
    try { sessionStorage.setItem(ACTIVE_RUN_KEY, s.workflowId); } catch { /* private mode */ }
    s.startExecuting();
    try {
      const res = await fetch(`/api/workflows/${s.workflowId}/execute`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dryRun }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body?.error?.message ?? 'Execution failed.');
        s.setError(body?.error?.message ?? 'Execution failed.');
      }
    } catch {
      toast.error('Could not reach the executor.');
    }
  }

  async function cancel() {
    if (s.workflowId) {
      await fetch(`/api/workflows/${s.workflowId}/cancel`, { method: 'POST' }).catch(() => {});
    }
    clearActiveRun();
    s.reset();
  }

  const deniedSteps = s.steps.filter((x) => x.decision === 'deny');
  const escalatedSteps = s.steps.filter((x) => x.decision === 'escalate');
  const canExecute = deniedSteps.length === 0 && s.steps.length > 0;

  return (
    <Dialog open={s.open} onOpenChange={(open) => (open ? s.setOpen(true) : s.phase === 'executing' ? s.setOpen(false) : cancel())}>
      <DialogContent showClose={false} className="overflow-hidden p-0">
        <DialogTitle className="sr-only">State an objective</DialogTitle>
        <DialogDescription className="sr-only">
          Describe what you want to achieve. IntentOS builds a plan, checks your permissions and executes it.
        </DialogDescription>

        {/* ---------- Input ---------- */}
        <div className="flex items-start gap-3 px-4 py-3.5">
          <Sparkles className="mt-2 size-4 shrink-0 text-brand-hi" />
          <textarea
            ref={inputRef}
            autoFocus
            rows={1}
            value={s.input}
            onChange={(e) => {
              s.setInput(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (s.phase === 'idle' || s.phase === 'clarifying' || s.phase === 'rejected') submit();
              }
            }}
            placeholder="What do you want to achieve?  e.g. “Why did order #4471 fail?”"
            className="max-h-[120px] flex-1 resize-none bg-transparent pt-1.5 text-[15px] leading-relaxed text-fg outline-none placeholder:text-fg-subtle"
          />
          {s.phase === 'planning' ? (
            <Loader2 className="mt-2 size-4 shrink-0 animate-spin text-brand-hi" />
          ) : (
            <kbd className="mt-1.5 hidden shrink-0 items-center gap-1 rounded border border-border bg-bg-subtle px-1.5 py-1 font-mono text-[10px] text-fg-subtle sm:flex">
              <CornerDownLeft className="size-3" /> plan
            </kbd>
          )}
        </div>

        <Separator />

        {/* ---------- Body ---------- */}
        <div className="max-h-[58vh] overflow-y-auto">
          {s.phase === 'idle' ? <Suggestions onPick={(t) => { s.setInput(t); inputRef.current?.focus(); }} /> : null}

          {s.phase === 'planning' ? (
            <div className="space-y-2 px-4 py-6">
              {['Resolving what you referred to…', 'Selecting permitted operations…', 'Compiling and authorising the plan…'].map((t, i) => (
                <p key={t} className="flex items-center gap-2 text-xs text-fg-subtle" style={{ animationDelay: `${i * 90}ms` }}>
                  <span className="size-1.5 animate-pulse rounded-full bg-brand" />
                  {t}
                </p>
              ))}
            </div>
          ) : null}

          {s.phase === 'clarifying' ? (
            <div className="space-y-3 px-4 py-4">
              <p className="flex items-center gap-2 text-xs font-medium text-warn">
                <HelpCircle className="size-3.5" /> I need one thing cleared up before planning.
              </p>
              {s.clarifications.map((c, i) => (
                <div key={i} className="rounded-lg border border-warn/35 bg-warn-dim/20 px-3.5 py-3">
                  <p className="text-sm text-fg">{c.question}</p>
                  {c.options.length ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {c.options.map((o) => (
                        <Button key={o} size="sm" variant="outline" onClick={() => { s.setInput(`${s.input} ${o}`.trim()); submit(); }}>
                          {o}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
              <GroundingNotes notes={s.groundingNotes} />
            </div>
          ) : null}

          {s.phase === 'rejected' ? (
            <div className="space-y-3 px-4 py-4">
              <p className="flex items-center gap-2 text-xs font-medium text-danger">
                <Ban className="size-3.5" /> Nothing was run.
              </p>
              <p className="text-sm text-fg-muted">{s.error}</p>
              {s.summary ? (
                <pre className="overflow-x-auto rounded-md border border-border bg-bg-subtle px-3 py-2 font-mono text-[11px] leading-relaxed text-fg-subtle">
                  {s.summary}
                </pre>
              ) : null}
            </div>
          ) : null}

          {s.steps.length > 0 && s.phase !== 'planning' ? (
            <div className="px-4 py-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <WorkflowIcon className="size-3.5 text-fg-subtle" />
                <span className="text-sm font-medium text-fg">{s.goal}</span>
                <Badge tone={s.confidence >= 0.75 ? 'ok' : s.confidence >= 0.5 ? 'warn' : 'danger'}>
                  {(s.confidence * 100).toFixed(0)}% confidence
                </Badge>
                {s.planner ? (
                  <Badge tone="neutral">
                    {s.planner.fellBackToMock ? 'fallback planner' : s.planner.provider} · {s.planner.latencyMs}ms
                  </Badge>
                ) : null}
              </div>

              <ol className="space-y-2">
                {s.steps.map((step, i) => (
                  <li
                    key={step.id}
                    className={cn(
                      'io-fade-up rounded-lg border px-3.5 py-3 transition-colors',
                      step.state === 'RUNNING' || step.state === 'VERIFYING'
                        ? 'border-brand/50 bg-brand-dim/15'
                        : step.state === 'FAILED'
                          ? 'border-danger/45 bg-danger-dim/15'
                          : step.state === 'SUCCEEDED'
                            ? 'border-ok/30 bg-ok-dim/10'
                            : 'border-border bg-bg-subtle',
                    )}
                    style={{ animationDelay: `${i * 50}ms` }}
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5"><StepStateIcon state={step.state} /></div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-fg">{step.title}</span>
                          <code className="rounded bg-surface-hi px-1.5 py-0.5 font-mono text-[10px] text-fg-subtle">{step.actionId}</code>
                          <SideEffectBadge effect={step.sideEffect} />
                          <DecisionBadge decision={step.decision} />
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-fg-subtle">{step.rationale}</p>

                        {step.dependsOn.length ? (
                          <p className="mt-1 font-mono text-[10px] text-fg-subtle">waits for: {step.dependsOn.join(', ')}</p>
                        ) : null}

                        {step.bindings.length ? (
                          <p className="mt-1 font-mono text-[10px] text-info">
                            {step.bindings.map((b) => `${b.argPath} ← ${b.sourceStepId}.${b.outputPath}`).join('  ·  ')}
                          </p>
                        ) : null}

                        {step.decision !== 'allow' ? (
                          <p className={cn('mt-2 rounded-md px-2.5 py-1.5 text-xs leading-relaxed',
                            step.decision === 'deny' ? 'bg-danger-dim/30 text-danger' : 'bg-warn-dim/30 text-warn')}>
                            <ShieldAlert className="mr-1 inline size-3" />
                            {step.decisionReason}
                          </p>
                        ) : null}

                        {step.recoveries.map((r, ri) => (
                          <p key={ri} className="mt-1.5 rounded-md bg-info-dim/25 px-2.5 py-1.5 text-[11px] text-info">
                            recovery · <span className="font-mono">{r.strategy}</span> — {r.detail}
                          </p>
                        ))}

                        {step.verification ? (
                          <div className="mt-2 space-y-1">
                            {step.verification.checks.map((c) => (
                              <p key={c.name} className={cn('flex gap-1.5 text-[11px]', c.passed ? 'text-ok' : 'text-danger')}>
                                <span>{c.passed ? '✓' : '✕'}</span>
                                <span className="font-mono">{c.name}</span>
                                {c.detail ? <span className="text-fg-subtle">— {c.detail}</span> : null}
                              </p>
                            ))}
                          </div>
                        ) : null}

                        {step.summary && step.state === 'SUCCEEDED' ? (
                          <p className="mt-1.5 text-[11px] text-fg-muted">{step.summary}</p>
                        ) : null}
                        {step.error ? (
                          <p className="mt-1.5 rounded-md bg-danger-dim/30 px-2.5 py-1.5 text-[11px] text-danger">{step.error.message}</p>
                        ) : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>

              <GroundingNotes notes={s.groundingNotes} />

              {s.summary && s.phase === 'done' ? (
                <p className="mt-3 rounded-md border border-ok/30 bg-ok-dim/15 px-3 py-2 text-xs text-ok">{s.summary}</p>
              ) : null}

              {s.phase === 'awaiting_approval' ? (
                <p className="mt-3 rounded-md border border-warn/40 bg-warn-dim/20 px-3 py-2 text-xs text-warn">
                  <AlertTriangle className="mr-1 inline size-3" />
                  Paused. A Manager or Admin must approve this before it can continue — see the Workflows page.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* ---------- Footer ---------- */}
        {s.phase === 'preview' || s.phase === 'executing' || s.phase === 'done' ? (
          <>
            <Separator />
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex items-center gap-3 text-[11px] text-fg-subtle">
                {s.maxSideEffect === 'read' ? (
                  <span>Read-only — nothing will change.</span>
                ) : (
                  <span className={s.maxSideEffect === 'destructive' ? 'text-danger' : 'text-warn'}>
                    {deniedSteps.length
                      ? `${deniedSteps.length} step(s) denied — this plan cannot run.`
                      : escalatedSteps.length
                        ? `${escalatedSteps.length} step(s) need approval.`
                        : 'This plan changes data.'}
                  </span>
                )}
                {s.maxSideEffect !== 'read' && s.phase === 'preview' ? (
                  <label className="flex cursor-pointer items-center gap-1.5 text-fg-muted">
                    <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} className="size-3 accent-[var(--color-brand)]" />
                    <FlaskConical className="size-3" /> simulate
                  </label>
                ) : null}
              </div>

              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={cancel}>
                  <X /> {s.phase === 'done' ? 'Close' : 'Cancel'}
                </Button>
                {s.phase === 'preview' ? (
                  <Button size="sm" variant={s.maxSideEffect === 'destructive' ? 'danger' : 'primary'} onClick={execute} disabled={!canExecute}>
                    <Play /> {dryRun ? 'Simulate' : escalatedSteps.length ? 'Run & request approval' : 'Execute'}
                  </Button>
                ) : null}
                {s.phase === 'executing' ? (
                  <Button size="sm" variant="primary" disabled><Loader2 className="animate-spin" /> Running…</Button>
                ) : null}
              </div>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Suggestions({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="px-4 py-3">
      <p className="mb-2 text-[11px] font-medium tracking-wide text-fg-subtle uppercase">Try one of these</p>
      <div className="space-y-1">
        {SUGGESTIONS.map((t) => (
          <button
            key={t}
            onClick={() => onPick(t)}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] text-fg-muted transition-colors hover:bg-surface-hi hover:text-fg"
          >
            <Sparkles className="size-3 shrink-0 text-fg-subtle" />
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}

function GroundingNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="mt-3 rounded-md border border-border bg-bg-subtle px-3 py-2">
      <p className="mb-1 text-[10px] font-medium tracking-wide text-fg-subtle uppercase">What I resolved</p>
      {notes.map((n, i) => (
        <p key={i} className="text-[11px] leading-relaxed text-fg-muted">• {n}</p>
      ))}
    </div>
  );
}
