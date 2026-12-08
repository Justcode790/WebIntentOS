import type { WorkflowEvent } from '@/types/sse';

type Listener = (event: WorkflowEvent) => void;

/**
 * In-process pub/sub between the executor and open SSE connections.
 *
 * Deliberately simple: a single Node process serves this app, so a Map is
 * enough and avoids adding Redis to a stack that is meant to stay free.
 * Durability does NOT depend on it - every event is also persisted to the
 * workflow document, so a browser that reconnects replays from the database
 * rather than from this buffer.
 */
declare global {
  var __intentosBus:
    | { listeners: Map<string, Set<Listener>>; replay: Map<string, WorkflowEvent[]> }
    | undefined;
}

const bus = globalThis.__intentosBus ?? { listeners: new Map(), replay: new Map() };
globalThis.__intentosBus = bus;

const MAX_REPLAY = 200;

export function subscribe(workflowId: string, listener: Listener): () => void {
  let set = bus.listeners.get(workflowId);
  if (!set) {
    set = new Set();
    bus.listeners.set(workflowId, set);
  }
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0) bus.listeners.delete(workflowId);
  };
}

export function publish(workflowId: string, event: WorkflowEvent): void {
  const buffer = bus.replay.get(workflowId) ?? [];
  buffer.push(event);
  if (buffer.length > MAX_REPLAY) buffer.shift();
  bus.replay.set(workflowId, buffer);

  for (const listener of bus.listeners.get(workflowId) ?? []) {
    try {
      listener(event);
    } catch (err) {
      console.error('[bus] listener threw', err);
    }
  }
}

/** Events emitted before the client's SSE connection opened. */
export function drainReplay(workflowId: string): WorkflowEvent[] {
  return bus.replay.get(workflowId) ?? [];
}

export function clearReplay(workflowId: string): void {
  bus.replay.delete(workflowId);
}

export function hasSubscribers(workflowId: string): boolean {
  return (bus.listeners.get(workflowId)?.size ?? 0) > 0;
}
