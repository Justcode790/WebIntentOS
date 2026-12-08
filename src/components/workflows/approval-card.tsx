'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, ShieldAlert, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatINR, relativeTime } from '@/lib/utils';

export interface ApprovalRow {
  _id: string;
  workflowId: string;
  stepId: string;
  actionId: string;
  requestedByUserId: string;
  requestedByRole: string;
  approverRoles: string[];
  reason: string;
  summary: string;
  argsRedacted: Record<string, unknown>;
  expiresAt: string;
  createdAt: string;
}

/**
 * The decision itself happens server-side in `decideApproval`, which re-checks
 * the approver role, refuses self-approval and transitions the request
 * atomically. This component only collects the click.
 */
export function ApprovalCard({ approval, canDecide }: { approval: ApprovalRow; canDecide: boolean }) {
  const router = useRouter();
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState<'approved' | 'rejected' | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function decide(decision: 'approved' | 'rejected') {
    setBusy(decision);
    setError(null);
    try {
      const res = await fetch(`/api/approvals/${approval._id}/decide`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision, note: note || undefined }),
      });
      const json = (await res.json()) as { error?: { userMessage?: string; message?: string } };
      if (!res.ok || json.error) {
        setError(json.error?.userMessage ?? json.error?.message ?? 'The decision was refused.');
        return;
      }
      router.refresh();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(null);
    }
  }

  const amount = typeof approval.argsRedacted.amount === 'number' ? approval.argsRedacted.amount : null;

  return (
    <div className="rounded-lg border border-warn/40 bg-warn-dim/20 p-4">
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-fg">{approval.summary}</p>
            {amount !== null ? <Badge tone="danger">{formatINR(amount)}</Badge> : null}
            <Badge tone="neutral">{approval.actionId}</Badge>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-fg-muted">{approval.reason}</p>
          <p className="mt-1.5 text-[11px] text-fg-subtle">
            Raised by {approval.requestedByRole} {relativeTime(approval.createdAt)} · needs{' '}
            {approval.approverRoles.join(' or ')} · expires {relativeTime(approval.expiresAt)}
          </p>

          {Object.keys(approval.argsRedacted).length > 0 ? (
            <dl className="mt-2.5 grid gap-x-4 gap-y-1 text-[11px] sm:grid-cols-2">
              {Object.entries(approval.argsRedacted).map(([key, value]) => (
                <div key={key} className="flex gap-2">
                  <dt className="text-fg-subtle">{key}</dt>
                  <dd className="truncate font-mono text-fg-muted">
                    {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}

          {canDecide ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Decision note (optional)"
                className="h-8 w-64 text-xs"
              />
              <Button size="sm" variant="primary" onClick={() => decide('approved')} disabled={busy !== null}>
                {busy === 'approved' ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                Approve
              </Button>
              <Button size="sm" variant="danger" onClick={() => decide('rejected')} disabled={busy !== null}>
                {busy === 'rejected' ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
                Reject
              </Button>
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-warn">
              Waiting on {approval.approverRoles.join(' or ')}. You cannot approve a request you raised.
            </p>
          )}

          {error ? <p className="mt-2 text-[11px] text-danger">{error}</p> : null}
        </div>
      </div>
    </div>
  );
}
