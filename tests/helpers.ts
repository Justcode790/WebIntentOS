import { connectDB } from '@/lib/db/connect';
import { buildPrincipal } from '@/lib/auth/principal';
import type { Principal, ExecutionContext } from '@/types/registry';
import type { UIDirective } from '@/types/ui-directive';
import type { Role } from '@/types/domain';
import { Types } from 'mongoose';

export function principalFor(role: Role, overrides: Partial<{ refundLimit: number }> = {}): Principal {
  return buildPrincipal({
    userId: new Types.ObjectId().toString(),
    email: `${role.toLowerCase()}@intentos.test`,
    name: `Test ${role}`,
    role,
    ...overrides,
  });
}

export interface TestContext extends ExecutionContext {
  directives: UIDirective[];
  logs: string[];
}

export function testContext(
  principal: Principal,
  overrides: Partial<ExecutionContext> = {},
): TestContext {
  const directives: UIDirective[] = [];
  const logs: string[] = [];
  const workflowId = new Types.ObjectId().toString();
  return {
    principal,
    workflowId,
    stepId: 's1',
    idempotencyKey: `${workflowId}:s1:test`,
    attempt: 1,
    dryRun: false,
    now: new Date(),
    emit: (d) => directives.push(d),
    log: (m) => logs.push(m),
    directives,
    logs,
    ...overrides,
  } as TestContext;
}

export async function withDB<T>(fn: () => Promise<T>): Promise<T> {
  await connectDB();
  return fn();
}

/**
 * Test-only loose view of an action output. The real shape is enforced at
 * runtime by the action's own Zod output schema (and asserted by its
 * postconditions); tests index into the parsed result freely.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LooseOutput = Record<string, any>;
