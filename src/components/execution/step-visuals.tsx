'use client';
import {
  CheckCircle2, CircleDashed, Loader2, XCircle, ShieldAlert, SkipForward,
  Undo2, Eye, Pencil, Flame, ScanSearch,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { StepState, WorkflowState } from '@/types/domain';

export function StepStateIcon({ state }: { state: StepState }) {
  switch (state) {
    case 'SUCCEEDED': return <CheckCircle2 className="size-4 text-ok" />;
    case 'RUNNING': return <Loader2 className="size-4 animate-spin text-brand-hi" />;
    case 'VERIFYING': return <ScanSearch className="size-4 animate-pulse text-info" />;
    case 'FAILED': return <XCircle className="size-4 text-danger" />;
    case 'SKIPPED': return <SkipForward className="size-4 text-fg-subtle" />;
    case 'COMPENSATED': return <Undo2 className="size-4 text-warn" />;
    case 'BLOCKED': return <ShieldAlert className="size-4 text-warn" />;
    default: return <CircleDashed className="size-4 text-fg-subtle" />;
  }
}

export function SideEffectBadge({ effect }: { effect: 'read' | 'write' | 'destructive' }) {
  if (effect === 'read') return <Badge tone="info"><Eye /> read-only</Badge>;
  if (effect === 'write') return <Badge tone="warn"><Pencil /> writes data</Badge>;
  return <Badge tone="danger"><Flame /> destructive</Badge>;
}

export function DecisionBadge({ decision }: { decision: 'allow' | 'deny' | 'escalate' }) {
  if (decision === 'allow') return <Badge tone="ok">permitted</Badge>;
  if (decision === 'escalate') return <Badge tone="warn">needs approval</Badge>;
  return <Badge tone="danger">denied</Badge>;
}

const WORKFLOW_TONE: Record<WorkflowState, 'neutral' | 'brand' | 'ok' | 'warn' | 'danger' | 'info'> = {
  CREATED: 'neutral', VALIDATING: 'info', AWAITING_CONFIRMATION: 'warn',
  WAITING_FOR_APPROVAL: 'warn', APPROVED: 'info', EXECUTING: 'brand',
  VERIFYING: 'info', COMPLETED: 'ok', FAILED: 'danger',
  COMPENSATING: 'warn', COMPENSATED: 'warn', CANCELLED: 'neutral',
};

export function WorkflowStateBadge({ state }: { state: WorkflowState }) {
  return <Badge tone={WORKFLOW_TONE[state]}>{state.replace(/_/g, ' ').toLowerCase()}</Badge>;
}

export function formatDuration(ms?: number): string {
  if (ms === undefined) return '';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}
