# IntentOS

**An AI-native operations console for e-commerce.** You state an objective in plain
language; the system turns it into a validated plan of registered operations, checks
that plan against your permissions, executes it, verifies the result against the
database, and writes every decision to a tamper-evident log — while driving the
interface in front of you.

It is not a chatbot bolted onto a dashboard. The model never touches the database,
never writes queries, never runs code and never decides what you are allowed to do.

```
"Why did order #4471 fail?"
   → grounded (order 4471 exists, resolved to pay_000001)
   → planned  (order.get_details → payment.diagnose_failure)
   → compiled (schemas valid, DAG acyclic, bindings resolvable)
   → authorised (read-only, both actions permitted for SupportAgent)
   → executed, verified against live state
   → the UI navigates to Payments, opens the payment, highlights the exact
     gateway event that declined, and explains the decline code
```

---

## Table of contents

- [Running it](#running-it)
- [Deployment](#deployment)
- [Demo accounts](#demo-accounts)
- [The three demo use cases](#the-three-demo-use-cases)
- [Architecture](#architecture)
- [The Action Registry](#the-action-registry)
- [The execution pipeline](#the-execution-pipeline)
- [Security model](#security-model)
- [The AI provider](#the-ai-provider)
- [Supported actions](#supported-actions)
- [Data model](#data-model)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Tests](#tests)
- [Project layout](#project-layout)
- [What is deliberately not built](#what-is-deliberately-not-built)

---

## Running it

Everything in this stack is free and open source. **No paid API, no hosted LLM and
no cloud database is required.** The default planner is deterministic and runs in
process, so the application is fully usable with no model at all.

### Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node.js | 20.9+ | 22 LTS recommended |
| MongoDB | 6+ | A local `mongod` is enough — see the note on transactions below |
| Ollama | optional | Only if you want an actual LLM doing the planning |

### Setup

```bash
npm install
cp .env.example .env.local      # Windows: copy .env.example .env.local
npx auth secret                 # writes AUTH_SECRET into .env.local
npm run seed                    # creates the demo database
npm run dev                     # http://localhost:3000
```

Then sign in with one of the [demo accounts](#demo-accounts) and press
<kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>K</kbd>.

### MongoDB

The default `MONGODB_URI` points at a local standalone `mongod`:

```
mongodb://127.0.0.1:27017/intentos
```

A MongoDB Atlas free tier (M0) connection string works equally well — just replace
the URI.

> **Why there are no transactions.** A standalone `mongod` is not a replica set, so
> multi-document transactions are unavailable. Rather than require a replica set,
> every sensitive write is a *single-document atomic conditional update* (a `$expr`
> filter plus an aggregation-pipeline update), and anything that spans documents is
> undone by an explicit **compensating action** rather than a rollback. This is the
> more honest design for distributed effects anyway — a refund at a real payment
> gateway cannot be rolled back either, only reversed.

### Ollama (optional)

```bash
ollama serve
ollama pull qwen3:4b
```

then set `AI_PROVIDER="ollama"` and `OLLAMA_MODEL="qwen3:4b"` in `.env.local` and
restart. Settings → AI planner shows which provider is answering and whether it is
reachable. If Ollama is down or returns an unusable plan, the system falls back to
the deterministic planner (`AI_FALLBACK_TO_MOCK="true"`) rather than failing your
request.

To check the LLM path for real — live model, real action catalogue, real plan
compiler, no fallback — run:

```bash
npm run ai:check
```

Measured with `qwen3:4b` on CPU, **2 of the 3 demo prompts produced a
compiler-valid plan**, taking **59 s** and **165 s**. The architecture works with a
small local model; it is simply too slow to demo at that speed, which is why
`AI_PROVIDER="mock"` is the default. The third prompt was rejected by the compiler
(the model overshot the 400-character rationale cap) and the request still
succeeded via the fallback — the designed behaviour.

---

## Deployment

**[DEPLOYMENT.md](DEPLOYMENT.md)** has the full walkthrough — what to run, where it
goes, and what each setting is for. The short version:

| | |
|---|---|
| Host | **Render** free web service (`render.yaml` is a ready blueprint) |
| Database | **MongoDB Atlas** M0 free tier |
| Planner | `AI_PROVIDER=mock` — Ollama is a local runtime and does not exist on a host |
| Before first boot | `npm run seed` against Atlas, or at minimum `npm run db:indexes` |

Two things are worth knowing before you pick a host:

- **It needs one long-lived Node process, not serverless.** The executor publishes
  execution events to an in-process bus that the SSE route subscribes to. On
  Vercel the `execute` POST and the SSE `GET` are separate invocations on
  separate instances, so the live step-by-step console would stay frozen until
  a refresh. Durability is unaffected — every event is persisted and replayable
  — but the live stream needs both halves in the same process.
- **Indexes must be built explicitly.** `connectDB` sets Mongoose
  `autoIndex: false` when `NODE_ENV=production`, so a deployed server never
  creates them. `Payment.uniq_refund_idempotency` is not a performance index —
  it is the storage-layer guard that rejects a duplicate refund when two retries
  race. `npm run db:indexes` builds every index and then verifies the five that
  carry correctness guarantees, failing loudly if any is missing.

---

## Demo accounts

Password for all four: `demo1234` (set by `SEED_DEFAULT_PASSWORD`).

| Role | Email | Refund limit | Can do |
|---|---|---:|---|
| **Admin** | `admin@intentos.dev` | unlimited | Everything, including customer-level exports |
| **Manager** | `manager@intentos.dev` | ₹2,00,000 | Refunds, stock, reports, **approves escalations** |
| **SupportAgent** | `support@intentos.dev` | ₹5,000 | Orders, payments, small refunds — larger ones escalate |
| **Analyst** | `analyst@intentos.dev` | ₹0 | Read-only: analytics and reports, no writes |

Roles are not cosmetic. Each one genuinely changes what can be planned, what is
offered to the planner, what the permission engine allows, and what the executor
will carry out.

---

## The three demo use cases

### A. Compare products

> *"Compare the top 3 wireless headphones under 25000 by price, rating and stock"*

Two steps: `product.search` finds concrete SKUs, then `product.compare` runs on
`{{s1.output.skus}}` — the SKUs the search actually read out of the database. The
planner never invents an identifier. The UI filters the Products page to the search
and opens a comparison with per-attribute winners and a normalised radar chart.

### B. Diagnose a failure

> *"Why did order #4471 fail?"*

`order.get_details` → `payment.diagnose_failure`. The explanation is **looked up in
a failure catalogue**, never generated: a `do_not_honour` decline always produces
the same verdict, the same owner ("the customer's bank"), the same remediation and
the same retry-safety advice. The UI navigates to Payments, opens the payment and
highlights the exact gateway event where it failed.

Order #4471 is seeded with two attempts — a card declined with `do_not_honour` after
a *successful* 3DS step, then a UPI attempt that captured — so the diagnosis has
something real to reason over, and use case C has a captured payment to refund.

### C. A refund that must be refused

> *As **SupportAgent**: "Refund 12400 for order #4471"*

₹12,400 exceeds the SupportAgent limit of ₹5,000. What happens:

1. **Plan time** — the `refund_within_personal_limit` guard returns `escalate`, with
   an alternative ("issue ₹5,000 now, which is within your limit"). The console
   shows the refund step as *destructive · needs approval* before anything runs.
2. **Execution** — step 1 runs; the refund step is re-authorised with its *resolved*
   arguments, blocked again, and the recovery engine raises an approval request.
   The workflow pauses in `WAITING_FOR_APPROVAL`. **No money moves.**
3. **Separation of duties** — the SupportAgent sees the request on the Workflows
   page with no buttons: *"You cannot approve a request you raised."* An Analyst
   cannot approve it either. Both are refused server-side, not just hidden.
4. **Approval** — a Manager approves with a note. The request transitions atomically,
   so two approvers racing cannot both win.
5. **Resume** — the owner resumes the workflow. The refund action re-checks the
   approval itself, moves the money under an idempotency key, then **re-reads the
   database** to prove `refundedAmount === 12400` and that the order totals are
   consistent. The refund row records which approval authorised it.

Replaying the finished workflow is refused with a conflict, and the idempotency key
makes a duplicate refund impossible even if it were not.

---

## Architecture

```
  Browser                           Server
 ┌──────────────────────┐          ┌───────────────────────────────────────────┐
 │ Intent console (⌘K)  │ ──POST─► │ Grounding → Planner → Compiler            │
 │                      │          │     ↓                                     │
 │ Plan preview         │ ◄──────── │ Permission engine (deterministic code)   │
 │  ▸ per-step side     │          │     ↓                                     │
 │    effect + decision │ ──POST─► │ Execution engine                          │
 │                      │          │   per step: resolve bindings → re-validate│
 │ Timeline (SSE)       │ ◄──SSE── │   → RE-AUTHORISE → execute → verify       │
 │                      │          │   → recover → emit UI directive → audit   │
 │ Directive runner     │          │                                           │
 │  ▸ drives the pages  │          │ MongoDB (Mongoose)                        │
 └──────────────────────┘          └───────────────────────────────────────────┘
```

The browser sends text and receives a plan plus a stream of typed events. It never
receives a database handle, a query, or an instruction to execute anything other
than a closed set of validated UI directives.

### Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router), React 19, TypeScript (strict) |
| UI | Tailwind CSS v4, shadcn-style components on Radix, Lucide icons |
| Theming | Light / dark / follow-system, no dependency, no flash |
| State | Zustand (two small stores: intent timeline, UI driver) |
| Charts | Recharts |
| Validation | Zod 4 — at every boundary, including the plan itself |
| Database | MongoDB + Mongoose 9 |
| Auth | Auth.js v5 (credentials), bcrypt password hashes, JWT sessions |
| Streaming | Server-Sent Events (one-way is all this needs) |
| Tooling | ESLint, Prettier, Vitest |

### Theming

Light, dark and follow-the-system, switched from the icon in the top bar (and on
the sign-in page, which has no top bar). The choice persists in `localStorage`.

Every colour in the app is a semantic token — `--color-danger`, `--color-ok-dim`,
`--color-fg-subtle` — declared once in Tailwind v4's `@theme` and overridden under
`:root[data-theme='light']`. Because components name the *role* of a colour rather
than the colour itself, switching theme required no component changes. Three places
needed real thought rather than a value swap:

- **The `-dim` tokens invert their job.** In dark mode they are deep saturated
  backings behind bright text; in light mode they are pale tints behind dark text.
- **`brand-hi` is lighter than `brand` in dark and darker in light**, because in
  both cases it has to stay legible against the page behind it.
- **Chart axes take a text token, not a border token.** `--color-border-hi` is
  nearly invisible on a light page; axis labels are text and are coloured as such.

A small inline script in `<head>` sets `data-theme` before the first paint, so a
light-mode user never gets a dark flash. The `<html>` attribute is the single source
of truth and React reads it through `useSyncExternalStore` rather than keeping a
second copy — which is also why there is no hydration mismatch.

---

## The Action Registry

Everything the system can do is one typed entry in a central registry. The registry
is the single source of truth for the planner's vocabulary, the permission engine,
the executor and the documentation.

```ts
export const paymentRefund = defineAction({
  id: 'payment.refund',
  version: 1,
  title: 'Refund a payment',
  description: '...',                  // written FOR the planner
  sideEffect: 'destructive',           // read | write | destructive
  input: refundInput,                  // Zod — also becomes the planner's JSON Schema
  output: refundOutput,                // Zod
  permissions: ['payment:refund'],     // RBAC
  guards: [refundWithinLimitGuard],    // ABAC — may allow, deny or ESCALATE
  preconditions: [...],                // checked before execute()
  postconditions: [...],               // re-read the DB after execute()
  idempotent: false,
  maxRetries: 0,                       // never blindly retried
  async execute(input, context) { ... },
  async compensate(input, output, ctx) { ... },   // the inverse, for recovery
  ui: { route: '/orders', directive: (i, o) => ({ ... }) },
  audit: { summarize: (i, o) => '...', redactInputKeys: ['reason'] },
});
```

Consequences that fall straight out of this shape:

- **The planner can only name registry ids.** An unknown id fails compilation.
- **Permissions cannot drift from behaviour** — they are declared on the operation.
- **Every write has a declared inverse.** A test asserts it: a `write` or
  `destructive` action with no `compensate` fails the suite.
- **The UI binding lives with the action**, so "what this does to the screen" is
  reviewed alongside "what this does to the data".

---

## The execution pipeline

| # | Stage | What it does |
|---|---|---|
| 1 | **Grounding** | Extracts order numbers, payment refs, SKUs, amounts and date ranges; resolves "this order"/"these products" from UI context; **verifies every identifier exists in the database** and asks a clarifying question if not. Dates resolve deterministically in IST. |
| 2 | **Intent understanding** | Classifies the objective and the entities it needs. |
| 3 | **Workflow planning** | Produces a DAG of registry action ids. This is the only step a model participates in. |
| 4 | **Plan compilation** | Zod-validates the plan, looks up every action, validates every argument against that action's input schema, rejects duplicate ids and unknown dependencies, topologically sorts (Kahn) and reports cycles, and checks that every `{{step.output.path}}` binding refers to a declared dependency. |
| 5 | **Permission check** | RBAC matrix, then ABAC guards. Produces `allow` / `deny` / `escalate` per step. |
| 6 | **Plan preview** | The user sees every step, its side effect, its arguments, its bindings and its permission decision — before anything runs. Anything above read-only requires explicit confirmation. |
| 7 | **Execution** | Topological order. Per step: check dependencies → resolve bindings → re-validate arguments → **re-authorise with the resolved arguments** → check preconditions → execute → verify → emit directives → audit. |
| 8 | **State verification** | Postconditions **re-read the database**. An action's own return value is never accepted as proof that it worked. |
| 9 | **UI directives** | Typed, Zod-validated, closed navigation set. Streamed over SSE and applied by a paced runner, so the user can watch the system work. |
| 10 | **Recovery** | `retry` · `repair_args` · `replan` · `ask_user` · `compensate` · `request_approval` · `abort`. |
| 11 | **Audit** | Hash-chained, append-only, with a global monotonic sequence. |

### Recovery rules that matter

- **A non-idempotent action is never automatically retried.** This is unconditional:
  the refund action has `maxRetries: 0` and the recovery engine refuses to retry it
  even for an error marked retryable.
- `repair_args` performs deterministic coercion only (trimming, numeric parsing). It
  never asks a model to rewrite arguments.
- On failure, completed steps are compensated newest-first.
- Compensation **reverses**, it does not delete: a reversed refund is marked
  `reversed` and gets a reversal gateway event, so the history stays intact.

---

## Security model

> These are properties of the code, not aspirations. Where a claim below is
> enforced, there is a test for it in `tests/permissions.test.ts` or
> `tests/pipeline.test.ts`.

**The model cannot reach data or code.**
The LLM receives a catalogue of action descriptors (id, description, JSON Schema)
and returns JSON. It cannot issue a database query, run JavaScript, make a network
request, or name an operation that is not registered. Intermediate step outputs are
resolved *inside the executor* via `{{stepId.output.path}}` bindings and are never
fed back into a prompt.

**The model cannot make permission decisions.**
The permission engine is ordinary TypeScript: a role→permission matrix plus guard
functions. The model's plan is an input to that engine, never a participant in it.

**Permissions are checked twice, and the second time is the real one.**
Once at plan time (so the preview can be honest) and again inside the executor with
the *resolved* arguments immediately before `execute()` — because bindings mean an
argument's final value is not known at plan time. A plan that bypasses the
planner-side catalogue filter is still refused by the executor; there is a test that
constructs exactly that plan and asserts the refusal.

**Guards fail closed.** A guard that throws is treated as a denial, not an allow.

**The front end is not a security boundary.** The role in the sidebar, the filtered
action catalogue and the hidden nav items are ergonomics. Every API route resolves
the principal server-side from the session and re-checks; `/audit` and `/analytics`
refuse by URL for roles that lack the permission, not merely by hiding the link.

**You cannot approve your own escalation.** Enforced in `decideApproval`, which also
requires the approver's role to be in the request's `approverRoles`, and transitions
the request atomically so concurrent approvers cannot both succeed.

**Money moves at most once.** Every sensitive write carries a deterministic
idempotency key derived from (workflow, step, action). The refund is a single atomic
conditional update whose filter includes `'refunds.idempotencyKey': { $ne: key }`
and an `$expr` guaranteeing the running total cannot exceed the captured amount.

**The audit log detects tampering.** Each record stores a SHA-256 over its own
canonical JSON plus the previous record's hash, with a globally monotonic `sequence`
from an atomic counter. Editing a record breaks its hash; deleting one breaks the
link or leaves a gap; reordering breaks the chain. Settings → Audit log → *Verify
hash chain* recomputes the whole thing server-side and reports the first break.

**Secrets and personal data.** No secret is ever sent to the browser. Customer emails
are masked in API responses and audit payloads. Audit payloads are redacted per the
action's `redactInputKeys` before being hashed and stored. All seeded data is
synthetic; no real payment data exists anywhere in the project, and no credential is
hard-coded — `AUTH_SECRET` and the seed password come from the environment.

---

## The AI provider

`AIProvider` is a two-method interface (`isAvailable`, `generatePlan`). Two
implementations ship:

**`mock` — the deterministic planner (default).** Not a stub: a real rule-based
intent classifier that produces valid executable plans across the whole action
catalogue, respects the permission-filtered catalogue, and asks a clarifying
question when nothing matches. It exists so that (a) the app works with no model,
(b) tests can assert on planning without a model in the loop, and (c) there is
somewhere to degrade to.

**`ollama` — a local LLM.** Chats with `/api/chat` at `temperature 0.1` with
`format: "json"`. The system prompt contains only the permitted catalogue and the
planning rules; the model's output is parsed, Zod-validated and compiled like any
other plan. If it is unreachable or returns something unusable, the request falls
back to the deterministic planner.

Both go through **exactly the same** compiler, permission engine, executor,
verification and audit. Nothing downstream knows which produced a plan.

---

## Supported actions

| Action | Effect | Permissions | Notes |
|---|---|---|---|
| `product.search` | read | `product:read` | Multi-term matching; returns `skus` for binding |
| `product.compare` | read | `product:read` | 2–4 SKUs, per-attribute winners |
| `order.get_details` | read | `order:read` | Items, payments, refundable balance |
| `order.list` | read | `order:read` | Filter by status and date range |
| `payment.list_failed` | read | `payment:read` | With a breakdown by failure cause |
| `payment.diagnose_failure` | read | `payment:read` | Verdict from the failure catalogue |
| `payment.refund` | **destructive** | `payment:refund` | Guarded, non-idempotent, compensable |
| `inventory.check_stock` | read | `inventory:read` | Flags anything below reorder level |
| `inventory.update_stock` | write | `inventory:write` | Magnitude guard, compensable |
| `analytics.get_revenue` | read | `analytics:read` | Grouped by day/category/channel |
| `report.generate` | write | `report:generate` | Four report kinds, persisted |
| `report.export` | write | `report:export` | Customer-level exports are Admin-only |

Settings → Action registry renders this table live from the registry itself,
including which actions your current role may use.

---

## Data model

Eleven collections, all defined in `src/models`:

`users` · `products` · `orders` · `payments` (with embedded refunds) ·
`gatewayEvents` · `reports` · `intents` · `workflows` (with embedded steps,
permission decisions and a replayable directive log) · `actionRuns` ·
`auditEvents` · `approvalRequests` — plus `counters`, which backs the audit
sequence.

The seed is deterministic (`mulberry32`, fixed seed), so everyone sees the same
24 products, 38 orders, 49 payment attempts and 244 gateway events — and the same
order #4471.

---

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/intentos` | Connection string |
| `MONGODB_DB_NAME` | `intentos` | Database name |
| `AUTH_SECRET` | — | **Required.** `npx auth secret` |
| `AUTH_TRUST_HOST` | `true` | Needed for local Auth.js |
| `NEXTAUTH_URL` | `http://localhost:3000` | Callback base URL |
| `AI_PROVIDER` | `mock` | `mock` or `ollama` |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Only used when `AI_PROVIDER=ollama` |
| `OLLAMA_MODEL` | `qwen2.5:7b-instruct` | Any instruct model that honours JSON mode |
| `OLLAMA_TIMEOUT_MS` | `60000` | Planning timeout |
| `AI_FALLBACK_TO_MOCK` | `true` | Degrade to the deterministic planner on failure |
| `SEED_DEFAULT_PASSWORD` | `demo1234` | Password for the seeded demo accounts |

`.env.local` is git-ignored. `.env.example` holds no real values.

---

## Scripts

```bash
npm run dev          # development server (frontend + backend, one process)
npm run build        # production build
npm run start        # serve the production build
npm run start:prod   # serve it bound to 0.0.0.0, for a container or Render
npm run seed         # (re)create the demo database — destructive, by design
npm run db:indexes   # build + verify indexes only; required after a production deploy
npm run ai:check     # drive the live Ollama model through the real plan compiler
npm run test         # Vitest, against a separate `intentos_test` database
npm run test:watch
npm run typecheck    # tsc --noEmit
npm run lint         # eslint
npm run format       # prettier
```

---

## Tests

62 tests across 6 files, run against an isolated `intentos_test` database that is
seeded afresh by the global setup — your demo data is never touched.

| File | Covers |
|---|---|
| `registry.test.ts` | Registry invariants: unique ids, every action has postconditions, **every write/destructive action has a compensation**, descriptions are planner-usable |
| `compiler.test.ts` | Unknown actions, bad arguments, duplicate ids, missing dependencies, cycles, binding rules, topological order |
| `permissions.test.ts` | Hard denial, planner-bypass refusal, boundary values (₹5,000 allows / ₹5,001 escalates), export scoping, guards failing closed |
| `actions.test.ts` | Each action against seeded data, including postcondition verification |
| `pipeline.test.ts` | All three use cases end to end, the full approval dance, and duplicate-refund prevention |
| `audit.test.ts` | Chain verification, and detection of mutation, deletion and gaps |

---

## Project layout

```
src/
  app/
    (app)/              dashboard, products, orders, payments, inventory,
                        analytics, reports, workflows, audit, settings
    api/                intent, workflows/[id]{,/execute,/cancel},
                        approvals/[id]/decide, events/[workflowId] (SSE),
                        entities, audit/verify, ai/status
  lib/
    registry/           ActionDef, defineAction, the 12 actions
    compiler/           plan compilation, binding resolution
    permissions/        RBAC matrix, ABAC guards, the engine
    executor/           execution engine, event bus
    recovery/           the recovery ladder
    audit/              canonical JSON, hashing, chain verification
    ai/                 provider interface, mock planner, Ollama provider
    grounding/          entity extraction, date resolution
    planner/            orchestration, approval decisions
    data/               server-side read models for the pages
  models/               12 Mongoose schemas
  stores/               Zustand: intent timeline, UI driver
  types/                registry types, errors, UI directives, domain enums
scripts/seed.ts         deterministic demo data
tests/                  Vitest suite
```

---

## What is deliberately not built

Honesty about the edges, as a feature:

- **No multi-document transactions.** Explained above — single-document atomic
  updates plus compensation instead. A replica-set deployment could layer sessions
  on top without changing the action contracts.
- **Rate limiting is in-memory.** Fine for one process; a multi-instance deployment
  needs a shared store.
- **The event bus is in-memory.** Durability lives in the workflow document, which
  is why a refreshed browser can rejoin by snapshot + directive replay rather than
  by trusting the bus. Multi-instance deployments need a real pub/sub.
- **`replan` is decided but not acted on.** The recovery engine returns it, and it
  is recorded on the step and shown in the timeline, but the executor does not
  re-enter the planner: the step stops with that reason. The rung exists and is
  honest about not being wired up.
- **Reports export to CSV/JSON only** — no PDF.
- **The seeded catalogue is small** (24 SKUs) so comparisons stay legible.
