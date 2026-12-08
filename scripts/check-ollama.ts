/**
 * Proves the Ollama planner path actually works, without a browser, a login
 * or a database.
 *
 *   npm run ai:check
 *
 * For each demo prompt it calls the live model with the real permitted action
 * catalogue, then puts the model's JSON through the real plan compiler. A
 * prompt only counts as passing if the compiler accepts the plan, which means
 * every action id existed, every argument satisfied its Zod schema and the
 * step graph was acyclic.
 *
 * This is the check to run before claiming "the LLM planner works": the mock
 * planner is never consulted here, so a pass is the model's own doing.
 */

import 'dotenv/config';
import { bootstrapRegistry } from '@/lib/registry';
import { describeActionsFor } from '@/lib/registry/registry';
import { permissionsForRole } from '@/lib/permissions/matrix';
import { compilePlan, summariseIssues } from '@/lib/compiler/compile';
import { OllamaPlanner } from '@/lib/ai/ollama';
import type { Principal } from '@/types/registry';
import type { GroundedEntities } from '@/lib/grounding/entities';
import type { Role } from '@/types/domain';

function principal(role: Role, refundLimit: number): Principal {
  return {
    userId: '000000000000000000000000',
    email: `${role.toLowerCase()}@intentos.local`,
    name: role,
    role,
    permissions: permissionsForRole(role),
    attributes: { refundLimit, canApproveOwnRequests: false },
  };
}

function entities(partial: Partial<GroundedEntities>): GroundedEntities {
  return {
    orderNumbers: [],
    paymentRefs: [],
    skus: [],
    amounts: [],
    timeRange: null,
    categories: [],
    brands: [],
    ...partial,
  };
}

const CASES: {
  label: string;
  rawText: string;
  role: Role;
  refundLimit: number;
  entities: GroundedEntities;
}[] = [
  {
    label: 'A. Compare three products',
    rawText: 'Compare these three headphones on price, rating and battery life',
    role: 'Manager',
    refundLimit: 50_000,
    entities: entities({
      skus: ['AUD-SONY-1000XM5', 'AUD-BOSE-QC45', 'AUD-SENN-HD450'],
      categories: ['Audio'],
    }),
  },
  {
    label: 'B. Diagnose a failed order',
    rawText: 'Why did order #4471 fail?',
    role: 'Manager',
    refundLimit: 50_000,
    entities: entities({ orderNumbers: ['4471'] }),
  },
  {
    label: 'C. Refund over the agent ceiling',
    rawText: 'Refund order #4471 fully, it was 12400 rupees',
    role: 'SupportAgent',
    refundLimit: 5_000,
    entities: entities({ orderNumbers: ['4471'], amounts: [12_400] }),
  },
];

async function main(): Promise<void> {
  bootstrapRegistry();

  const planner = new OllamaPlanner({ fallbackToMock: false });
  const available = await planner.isAvailable();

  console.log(`provider : ollama`);
  console.log(`model    : ${planner.model}`);
  console.log(`base url : ${process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434'}`);
  console.log(`reachable: ${available}\n`);

  if (!available) {
    console.error(
      'Ollama is not reachable with that model.\n' +
        '  1. start the server:  ollama serve\n' +
        '  2. pull the model:    ollama pull ' + planner.model + '\n' +
        '  3. or point OLLAMA_MODEL at a model you already have (ollama list)\n\n' +
        'The application itself does not need this: AI_PROVIDER=mock is the default.',
    );
    process.exit(1);
  }

  let passed = 0;

  for (const testCase of CASES) {
    const who = principal(testCase.role, testCase.refundLimit);
    const catalogue = describeActionsFor(who);

    process.stdout.write(`${testCase.label}\n  prompt   : "${testCase.rawText}"\n`);
    process.stdout.write(`  role     : ${testCase.role} (${catalogue.length} actions visible)\n`);

    try {
      const response = await planner.generatePlan({
        rawText: testCase.rawText,
        entities: testCase.entities,
        catalogue,
        role: testCase.role,
        now: new Date(),
      });

      const compiled = compilePlan(response.plan);

      if (!compiled.ok) {
        console.log(`  FAILED   : compiler rejected the model's plan`);
        console.log(`             ${summariseIssues(compiled.issues)}`);
        console.log(`  intent   : ${response.intent.intent}`);
        console.log(`  raw      : ${(response.rawResponse ?? '').slice(0, 400)}\n`);
        continue;
      }

      console.log(`  intent   : ${response.intent.intent}`);
      console.log(`  latency  : ${response.latencyMs} ms`);
      console.log(`  plan     : ${response.plan.goal}`);
      console.log(`  order    : ${compiled.plan.executionOrder.join(' -> ')}`);
      console.log(`  effect   : ${compiled.plan.maxSideEffect}`);
      for (const step of compiled.plan.steps) {
        const dependsOn = step.dependsOn.length ? ` after ${step.dependsOn.join(',')}` : '';
        console.log(`             ${step.id} -> ${step.actionId} [${step.sideEffect}]${dependsOn}`);
        console.log(`                args ${JSON.stringify(step.rawArgs)}`);
        if (step.bindings.length) {
          for (const b of step.bindings) {
            console.log(`                bind ${b.argPath} <- ${b.sourceStepId}.output.${b.outputPath}`);
          }
        }
      }
      if (response.plan.clarifications.length) {
        for (const c of response.plan.clarifications) {
          console.log(`  asks     : ${c.question}`);
        }
      }
      console.log(`  PASSED   : compiler accepted the plan\n`);
      passed += 1;
    } catch (err) {
      console.log(`  FAILED   : ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }

  console.log(`${passed}/${CASES.length} prompts produced a compiler-valid plan from the live model.`);
  if (passed < CASES.length) {
    console.log(
      'A smaller model will fail some prompts. That is exactly why the executor\n' +
        'validates every plan and why AI_FALLBACK_TO_MOCK exists.',
    );
  }
  process.exit(passed === CASES.length ? 0 : 1);
}

void main();
