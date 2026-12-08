import { requirePrincipal } from '@/auth';
import { connectDB } from '@/lib/db/connect';
import { Workflow } from '@/models';
import { drainReplay, subscribe } from '@/lib/executor/bus';
import { isObjectId } from '@/lib/db/ids';
import type { WorkflowEvent } from '@/types/sse';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const HEARTBEAT_MS = 15_000;
const MAX_STREAM_MS = 10 * 60 * 1000;

/**
 * Server-Sent Events stream for one workflow.
 *
 * Chosen over websockets deliberately: execution updates only ever flow
 * server -> client, SSE needs no extra infrastructure, it reconnects on its
 * own, and it works on a plain Node runtime without a custom server.
 *
 * On connect the stream first replays everything already emitted for this
 * workflow, then (if the workflow is already finished) replays its persisted
 * directive log. A browser that refreshes mid-execution therefore catches up
 * instead of losing the run.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ workflowId: string }> },
): Promise<Response> {
  const { workflowId } = await context.params;

  let principal;
  try {
    principal = await requirePrincipal();
  } catch {
    return new Response('Unauthorized', { status: 401 });
  }

  if (!isObjectId(workflowId)) return new Response('Bad request', { status: 400 });

  await connectDB();
  const workflow = await Workflow.findById(workflowId).select('userId state summary steps directives').lean();
  if (!workflow) return new Response('Not found', { status: 404 });
  if (String(workflow.userId) !== principal.userId) {
    return new Response('Forbidden', { status: 403 });
  }

  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let lifetime: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (event: WorkflowEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        unsubscribe?.();
        if (heartbeat) clearInterval(heartbeat);
        if (lifetime) clearTimeout(lifetime);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      // 1. Live subscription first, so nothing emitted during replay is lost.
      unsubscribe = subscribe(workflowId, (event) => {
        send(event);
        if (event.type === 'workflow.done') setTimeout(close, 250);
      });

      // 2. Replay in-memory events from this run.
      for (const event of drainReplay(workflowId)) send(event);

      // 3. If the workflow already finished before this client connected,
      //    replay its persisted directives so the UI still catches up.
      const terminal = ['COMPLETED', 'FAILED', 'CANCELLED', 'COMPENSATED'];
      if (terminal.includes(workflow.state) && drainReplay(workflowId).length === 0) {
        for (const entry of (workflow.directives ?? []) as {
          stepId: string;
          directive: WorkflowEvent extends { directive: infer D } ? D : never;
        }[]) {
          send({
            type: 'ui.directive',
            workflowId,
            stepId: entry.stepId,
            directive: entry.directive,
            at: new Date().toISOString(),
          } as WorkflowEvent);
        }
        send({
          type: 'workflow.done',
          workflowId,
          state: workflow.state as never,
          summary: workflow.summary || 'Replayed from history.',
          at: new Date().toISOString(),
        });
        setTimeout(close, 250);
        return;
      }

      heartbeat = setInterval(() => send({ type: 'heartbeat', at: new Date().toISOString() }), HEARTBEAT_MS);
      lifetime = setTimeout(close, MAX_STREAM_MS);
      request.signal.addEventListener('abort', close);
    },
    cancel() {
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
      if (lifetime) clearTimeout(lifetime);
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // Disables proxy buffering, which otherwise stalls SSE behind nginx.
      'x-accel-buffering': 'no',
    },
  });
}
