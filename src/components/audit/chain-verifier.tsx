'use client';

import * as React from 'react';
import { CheckCircle2, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface ChainVerification {
  valid: boolean;
  checked: number;
  firstBrokenSequence: number | null;
  reason: string | null;
}

/**
 * Asks the server to recompute the whole SHA-256 chain. The verification is
 * done server-side on the stored documents — the browser is only told the
 * verdict, so a tampered client cannot fake a clean chain.
 */
export function ChainVerifier({ workflowId }: { workflowId?: string }) {
  const [state, setState] = React.useState<
    { status: 'idle' } | { status: 'running' } | { status: 'done'; result: ChainVerification } | { status: 'error'; message: string }
  >({ status: 'idle' });

  async function verify() {
    setState({ status: 'running' });
    try {
      const url = workflowId ? `/api/audit/verify?workflowId=${encodeURIComponent(workflowId)}` : '/api/audit/verify';
      const res = await fetch(url);
      const json = (await res.json()) as ChainVerification & { error?: { userMessage?: string } };
      if (!res.ok || json.error) {
        setState({ status: 'error', message: json.error?.userMessage ?? 'Verification was refused.' });
        return;
      }
      setState({ status: 'done', result: json });
    } catch {
      setState({ status: 'error', message: 'Could not reach the server.' });
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" size="sm" onClick={verify} disabled={state.status === 'running'}>
        {state.status === 'running' ? <Loader2 className="size-3.5 animate-spin" /> : <ShieldCheck className="size-3.5" />}
        Verify hash chain
      </Button>

      {state.status === 'done' ? (
        state.result.valid ? (
          <span className="inline-flex items-center gap-2 text-xs text-ok">
            <CheckCircle2 className="size-3.5" />
            Intact — {state.result.checked} event{state.result.checked === 1 ? '' : 's'} recomputed, every link matches.
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 text-xs text-danger">
            <ShieldAlert className="size-3.5" />
            Broken at sequence #{state.result.firstBrokenSequence}: {state.result.reason}
            <Badge tone="danger">{state.result.checked} checked</Badge>
          </span>
        )
      ) : null}

      {state.status === 'error' ? <span className="text-xs text-danger">{state.message}</span> : null}
    </div>
  );
}
