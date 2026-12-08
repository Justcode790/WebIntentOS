'use client';
import { useEffect, useRef } from 'react';
import { workflowEventSchema, type WorkflowEvent } from '@/types/sse';

/**
 * Subscribes to a workflow's SSE stream.
 *
 * Every frame is Zod-validated before it reaches application state, and the
 * stream closes itself on `workflow.done`. The server replays events a client
 * missed, so a browser refresh mid-execution rejoins rather than losing the run.
 */
export function useWorkflowStream(
  workflowId: string | null,
  onEvent: (event: WorkflowEvent) => void,
): void {
  // Kept in a ref so a new callback identity does not tear down the stream.
  // Assigned in an effect (not during render) so the ref is never written
  // while React is rendering.
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!workflowId) return;

    const source = new EventSource(`/api/events/${workflowId}`);

    source.onmessage = (message) => {
      let raw: unknown;
      try {
        raw = JSON.parse(message.data as string);
      } catch {
        return;
      }
      const parsed = workflowEventSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn('[sse] dropped an unrecognised event frame');
        return;
      }
      if (parsed.data.type === 'heartbeat') return;
      handler.current(parsed.data);
      if (parsed.data.type === 'workflow.done') source.close();
    };

    source.onerror = () => {
      // EventSource reconnects on its own; a closed stream is the terminal case.
      if (source.readyState === EventSource.CLOSED) source.close();
    };

    return () => source.close();
  }, [workflowId]);
}
