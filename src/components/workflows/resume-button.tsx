'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Resumes a workflow that paused for an approval, once an approver has
 * decided. Only the workflow's owner can do this — `runWorkflow` rejects
 * anyone else — and the refund action re-checks the approval itself before
 * it moves money, so this button grants nothing on its own.
 */
export function ResumeWorkflowButton({ workflowId }: { workflowId: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function resume(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/workflows/${workflowId}/execute`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dryRun: false }),
      });
      const json = (await res.json()) as { summary?: string; error?: { userMessage?: string } };
      if (!res.ok || json.error) {
        setError(json.error?.userMessage ?? 'The workflow could not be resumed.');
        return;
      }
      router.refresh();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      {error ? <span className="text-[11px] text-danger">{error}</span> : null}
      <Button size="sm" variant="primary" onClick={resume} disabled={busy}>
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
        Resume
      </Button>
    </span>
  );
}
