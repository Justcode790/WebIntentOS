import { route } from '@/lib/api/handler';
import { Workflow } from '@/models';
import { setWorkflowState } from '@/lib/executor/engine';
import { recordAuditEvent } from '@/lib/audit/engine';
import { isObjectId } from '@/lib/db/ids';
import { IntentOSError } from '@/types/errors';

export const POST = route(async ({ principal, params }) => {
  if (!isObjectId(params.id)) {
    throw new IntentOSError({ kind: 'VALIDATION', message: 'Invalid workflow id' });
  }
  const workflow = await Workflow.findById(params.id).lean();
  if (!workflow) throw new IntentOSError({ kind: 'NOT_FOUND', message: 'Workflow not found' });
  if (String(workflow.userId) !== principal.userId) {
    throw new IntentOSError({
      kind: 'PERMISSION_DENIED',
      message: 'Not your workflow',
      userMessage: 'You can only cancel workflows you created.',
    });
  }
  if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(workflow.state)) {
    throw new IntentOSError({
      kind: 'CONFLICT',
      message: 'Already finished',
      userMessage: 'This workflow has already finished.',
    });
  }

  await setWorkflowState(params.id, 'CANCELLED', 'Cancelled by the user');
  await recordAuditEvent({
    type: 'workflow.cancelled',
    summary: `User cancelled: ${workflow.goal}`,
    userId: principal.userId, userRole: principal.role, workflowId: params.id,
  });
  return { state: 'CANCELLED' };
});
