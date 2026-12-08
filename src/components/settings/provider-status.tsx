'use client';

import * as React from 'react';
import { Cpu, Loader2, RefreshCw, WifiOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface Status {
  provider: string;
  model: string;
  available: boolean;
  registeredActions: number;
  fallbackEnabled: boolean;
  ollamaUrl: string | null;
}

/**
 * Shows which planner is actually answering. The mock planner is always
 * available, so the product works with no API key and no model downloaded.
 */
export function ProviderStatus() {
  const [nonce, setNonce] = React.useState(0);
  // `settled` carries the nonce it answered, so "loading" is derived from a
  // comparison rather than set synchronously when the effect starts.
  const [settled, setSettled] = React.useState<{ nonce: number; status: Status | null } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      let next: Status | null = null;
      try {
        const res = await fetch('/api/ai/status');
        if (res.ok) next = (await res.json()) as Status;
      } catch {
        next = null;
      }
      if (!cancelled) setSettled({ nonce, status: next });
    })();
    return () => { cancelled = true; };
  }, [nonce]);

  const loading = settled?.nonce !== nonce;
  const status = settled?.status ?? null;
  const load = () => setNonce((n) => n + 1);

  if (loading && !status) {
    return <p className="flex items-center gap-2 text-xs text-fg-subtle"><Loader2 className="size-3.5 animate-spin" /> Checking the planner…</p>;
  }
  if (!status) {
    return <p className="flex items-center gap-2 text-xs text-danger"><WifiOff className="size-3.5" /> Could not read the provider status.</p>;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Cpu className="size-4 text-brand-hi" />
        <span className="text-sm font-medium text-fg">{status.provider}</span>
        <Badge tone={status.available ? 'ok' : 'warn'}>{status.available ? 'reachable' : 'unreachable'}</Badge>
        {status.model ? <Badge tone="neutral">{status.model}</Badge> : null}
        <Button variant="ghost" size="sm" onClick={load} disabled={loading}>
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Recheck
        </Button>
      </div>

      <dl className="grid gap-x-6 gap-y-1.5 text-[11px] sm:grid-cols-2">
        {[
          ['Registered actions', String(status.registeredActions)],
          ['Fallback to mock planner', status.fallbackEnabled ? 'enabled' : 'disabled'],
          ['Ollama base URL', status.ollamaUrl ?? 'not in use'],
        ].map(([label, value]) => (
          <div key={label} className="flex items-start justify-between gap-3">
            <dt className="text-fg-subtle">{label}</dt>
            <dd className="font-mono text-fg-muted">{value}</dd>
          </div>
        ))}
      </dl>

      {!status.available && status.provider === 'ollama' ? (
        <p className="rounded-md border border-warn/40 bg-warn-dim/25 px-3 py-2 text-[11px] leading-relaxed text-fg-muted">
          Ollama is not answering on {status.ollamaUrl}. Run <code className="font-mono">ollama serve</code> and{' '}
          <code className="font-mono">ollama pull {status.model}</code>, or leave{' '}
          <code className="font-mono">AI_PROVIDER=mock</code> in <code className="font-mono">.env.local</code> —
          {status.fallbackEnabled
            ? ' planning currently falls back to the deterministic planner, so the app keeps working.'
            : ' fallback is disabled, so planning will fail until Ollama is reachable.'}
        </p>
      ) : null}
    </div>
  );
}
