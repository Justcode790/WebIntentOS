'use client';
import { create } from 'zustand';
import type { WorkflowEvent } from '@/types/sse';
import type { PlanOutcome, PlanPreviewStep } from '@/lib/planner/orchestrator';
import type { StepState, WorkflowState } from '@/types/domain';

export interface TimelineStep {
  id: string;
  actionId: string;
  title: string;
  rationale: string;
  sideEffect: 'read' | 'write' | 'destructive';
  decision: 'allow' | 'deny' | 'escalate';
  decisionReason: string;
  requiredPermissions: string[];
  dependsOn: string[];
  args: Record<string, unknown>;
  bindings: { argPath: string; sourceStepId: string; outputPath: string }[];
  state: StepState;
  attempt: number;
  durationMs?: number;
  summary?: string;
  error?: { kind: string; message: string };
  verification?: { passed: boolean; checks: { name: string; passed: boolean; detail?: string }[] };
  recoveries: { strategy: string; detail: string; attempt: number }[];
}

/** The shape `GET /api/workflows/[id]` returns. */
export interface WorkflowSnapshot {
  workflowId: string;
  goal: string;
  state: WorkflowState;
  summary: string;
  maxSideEffect: 'read' | 'write' | 'destructive';
  requiresConfirmation: boolean;
  confidence: number;
  planner: { provider?: string; model?: string; latencyMs?: number; fellBackToMock?: boolean };
  needsApproval: boolean;
  approvalRequestId: string | null;
  steps: TimelineStep[];
}

export type Phase =
  | 'idle'
  | 'planning'
  | 'preview'
  | 'executing'
  | 'awaiting_approval'
  | 'clarifying'
  | 'done'
  | 'rejected';

interface IntentState {
  open: boolean;
  phase: Phase;
  input: string;
  error: string | null;

  workflowId: string | null;
  goal: string;
  steps: TimelineStep[];
  workflowState: WorkflowState | null;
  summary: string;
  maxSideEffect: 'read' | 'write' | 'destructive';
  requiresConfirmation: boolean;
  needsApproval: boolean;
  approvalRequestId: string | null;
  confidence: number;
  groundingNotes: string[];
  planner: { provider: string; model: string; latencyMs: number; fellBackToMock: boolean } | null;
  clarifications: { question: string; options: string[] }[];
  /** Running log shown in the timeline panel. */
  events: WorkflowEvent[];

  setOpen: (open: boolean) => void;
  setInput: (input: string) => void;
  startPlanning: () => void;
  applyOutcome: (outcome: PlanOutcome) => void;
  startExecuting: () => void;
  applyEvent: (event: WorkflowEvent) => void;
  /** Restores a run from a server snapshot after a browser refresh. */
  rehydrate: (snapshot: WorkflowSnapshot) => void;
  setError: (message: string | null) => void;
  reset: () => void;
}

const initial = {
  open: false, phase: 'idle' as Phase, input: '', error: null,
  workflowId: null, goal: '', steps: [] as TimelineStep[], workflowState: null,
  summary: '', maxSideEffect: 'read' as const, requiresConfirmation: false,
  needsApproval: false, approvalRequestId: null, confidence: 0,
  groundingNotes: [] as string[], planner: null, clarifications: [], events: [] as WorkflowEvent[],
};

export const useIntentStore = create<IntentState>((set) => ({
  ...initial,

  setOpen: (open) => set({ open }),
  setInput: (input) => set({ input }),
  startPlanning: () => set({ phase: 'planning', error: null, events: [], steps: [], summary: '' }),

  applyOutcome: (outcome) => {
    if (outcome.status === 'needs_clarification') {
      set({
        phase: 'clarifying', clarifications: outcome.questions,
        groundingNotes: outcome.groundingNotes, goal: outcome.goal, workflowId: null,
      });
      return;
    }
    if (outcome.status === 'rejected') {
      set({
        phase: 'rejected', error: outcome.reason, clarifications: [],
        groundingNotes: outcome.groundingNotes,
        summary: outcome.issues.join(' • '), workflowId: null,
      });
      return;
    }
    set({
      phase: 'preview',
      workflowId: outcome.workflowId,
      goal: outcome.goal,
      steps: outcome.steps.map((s: PlanPreviewStep) => ({
        ...s, state: 'PENDING' as StepState, attempt: 0, recoveries: [],
      })),
      maxSideEffect: outcome.maxSideEffect,
      requiresConfirmation: outcome.requiresConfirmation,
      needsApproval: outcome.needsApproval,
      confidence: outcome.confidence,
      groundingNotes: outcome.groundingNotes,
      planner: outcome.planner,
      clarifications: [],
      workflowState: 'AWAITING_CONFIRMATION',
    });
  },

  startExecuting: () => set({ phase: 'executing', events: [] }),

  applyEvent: (event) =>
    set((s) => {
      const events = [...s.events, event].slice(-300);

      switch (event.type) {
        case 'workflow.state':
          return { events, workflowState: event.state };

        case 'step.state': {
          const steps = s.steps.map((step) =>
            step.id === event.stepId
              ? {
                  ...step,
                  state: event.state,
                  attempt: event.attempt,
                  durationMs: event.durationMs ?? step.durationMs,
                  summary: event.summary ?? step.summary,
                  error: event.error ? { kind: event.error.kind, message: event.error.message } : step.error,
                  verification: event.verification ?? step.verification,
                }
              : step,
          );
          return { events, steps };
        }

        case 'recovery.attempt': {
          const steps = s.steps.map((step) =>
            step.id === event.stepId
              ? {
                  ...step,
                  recoveries: [...step.recoveries, { strategy: event.strategy, detail: event.detail, attempt: event.attempt }],
                }
              : step,
          );
          return { events, steps };
        }

        case 'approval.required':
          return { events, phase: 'awaiting_approval' as Phase, approvalRequestId: event.approvalRequestId };

        case 'clarification.required':
          return { events, clarifications: event.questions };

        case 'workflow.done':
          return {
            events,
            workflowState: event.state,
            summary: event.summary,
            phase: (event.state === 'WAITING_FOR_APPROVAL' ? 'awaiting_approval' : 'done') as Phase,
          };

        default:
          return { events };
      }
    }),

  rehydrate: (snapshot) => {
    const terminal: WorkflowState[] = ['COMPLETED', 'FAILED', 'CANCELLED', 'COMPENSATED'];
    set({
      open: true,
      phase: snapshot.state === 'WAITING_FOR_APPROVAL'
        ? 'awaiting_approval'
        : terminal.includes(snapshot.state)
          ? 'done'
          : 'executing',
      workflowId: snapshot.workflowId,
      workflowState: snapshot.state,
      goal: snapshot.goal,
      summary: snapshot.summary,
      steps: snapshot.steps,
      maxSideEffect: snapshot.maxSideEffect,
      requiresConfirmation: snapshot.requiresConfirmation,
      needsApproval: snapshot.needsApproval,
      approvalRequestId: snapshot.approvalRequestId,
      confidence: snapshot.confidence,
      planner: {
        provider: snapshot.planner.provider ?? 'unknown',
        model: snapshot.planner.model ?? '',
        latencyMs: snapshot.planner.latencyMs ?? 0,
        fellBackToMock: Boolean(snapshot.planner.fellBackToMock),
      },
      clarifications: [],
      events: [],
      error: null,
      input: '',
    });
  },

  setError: (error) => set({ error, phase: error ? 'rejected' : 'idle' }),
  reset: () => set({ ...initial, open: false }),
}));
