# IntentOS — running it and deploying it

This covers three questions in order: what the thing is, how to run it on your
machine, and how to get it onto a public URL. If you only need the deploy
steps, jump to [Deploy](#deploy-render--mongodb-atlas).

---

## 1. What IntentOS is

**One sentence:** you type a sentence like *"Why did order #4471 fail?"*, and
the application figures out which operations to run, asks permission, runs
them, verifies what it did, and drives its own UI while you watch.

It is the "WebIntentOS / intent-based web navigation" idea built as a real
operations console rather than a chatbot bolted onto a website. A user states
an intent; the application plans, executes and narrates. Nobody hunts through
menus.

### The thing that makes it not a chatbot

The language model never touches anything. It emits **one JSON object** — a
plan — and that is the entire extent of its power:

```
your sentence
   ↓
grounding        pull real order numbers / SKUs / dates out of the text and
                 check them against the database first
   ↓
planner          LLM (or the deterministic planner) proposes a DAG of steps.
                 Each step names a registered action id and its arguments.
                 It cannot name anything else.
   ↓
compiler         every action id must exist; every argument must satisfy that
                 action's Zod schema; the step graph must be acyclic
   ↓
permissions      RBAC + per-user attribute rules decide allow / deny / escalate
                 — deterministic code, never the model
   ↓
executor         runs steps in topological order, re-checks permission with the
                 real resolved arguments immediately before each call,
                 verifies postconditions by re-reading the database,
                 and recovers (retry / repair / replan / ask / compensate)
   ↓
UI directives    typed instructions streamed to the browser over SSE:
                 navigate here, highlight this row, open that drawer
```

What the model **cannot** do, by construction: run a database query, execute
JavaScript, call an arbitrary URL, invent an action, pick its own arguments
past schema validation, or influence a permission decision. Take the model
away entirely and the application still works — see
[the AI provider](#4-the-ai-provider-and-ollama).

### The three demo scenarios

| Scenario | What it shows |
|---|---|
| "Compare these three headphones" | multi-step plan: search → compare, with the second step's input bound to the first step's output |
| "Why did order #4471 fail?" | diagnosis across order → payment → gateway event trail, UI navigates and highlights the evidence |
| SupportAgent refunds ₹12,400 | permission engine refuses (₹5,000 ceiling), escalates to a Manager, Manager approves, execution resumes, refund verified against the database, audit chain stays intact |

### Where the code lives

| Path | What it is |
|---|---|
| `src/lib/registry/` | the action registry — the only operations that can ever run |
| `src/lib/grounding/` | pulling real entities and dates out of the sentence |
| `src/lib/ai/` | provider interface, deterministic planner, Ollama planner |
| `src/lib/compiler/` | plan validation, binding resolution, topological sort |
| `src/lib/permissions/` | role matrix + attribute rules; `allow \| deny \| escalate` |
| `src/lib/executor/` | step runner, recovery ladder, compensation, event bus |
| `src/lib/audit/` | hash-chained audit log |
| `src/app/(app)/` | the ten console pages |
| `src/components/command-bar/` | the intent console (Ctrl+K) |
| `scripts/seed.ts` | deterministic demo data, including order #4471 |

---

## 2. "How do I run the backend and the frontend?"

**There is no separate backend to start.** This is a single Next.js
application: one process, one port, one command. The split people expect is a
split *inside* the same process:

| What you'd call… | Is actually |
|---|---|
| the frontend | React components under `src/app/` and `src/components/` that run in the browser |
| the backend | Server Components, the route handlers under `src/app/api/`, and everything in `src/lib/` — these only ever execute on the server |
| the API | `src/app/api/**/route.ts` (intent, execute, approvals, SSE stream, audit verify) |
| the database layer | Mongoose models in `src/models/`, connected in `src/lib/db/connect.ts` |

So: **`npm run dev` starts both.** The "backend" is the same process answering
`/api/*` and rendering pages on the server.

The code enforces that boundary rather than trusting it — `src/lib/` modules
are server-only, permissions are re-checked server-side on every action, and
the browser is never told anything it is not allowed to see.

### Run it locally

**You need:** Node 20+, and MongoDB running locally (or an Atlas connection
string — the app does not care which).

```powershell
npm install
```

```powershell
Copy-Item .env.example .env.local
```

Generate the auth secret and put it in `.env.local` as `AUTH_SECRET`:

```powershell
npx auth secret
```

Load the demo data (this also builds the database indexes):

```powershell
npm run seed
```

Start it:

```powershell
npm run dev
```

Open <http://localhost:3000>, sign in, press **Ctrl+K**, and type one of the
three demo sentences.

**Demo logins** — password `demo1234` (or whatever you set as
`SEED_DEFAULT_PASSWORD`):

| Role | Email | Refund ceiling |
|---|---|---|
| Admin | `admin@intentos.dev` | unlimited |
| Manager | `manager@intentos.dev` | ₹2,00,000 |
| SupportAgent | `support@intentos.dev` | ₹5,000 |
| Analyst | `analyst@intentos.dev` | ₹0 (read-only) |

Sign in as **SupportAgent** to see the refund get refused and escalated, then
as **Manager** to approve it. That is the scenario worth demoing.

### Other commands

| Command | What it does |
|---|---|
| `npm run dev` | dev server, frontend + backend |
| `npm run build` | production build |
| `npm run start:prod` | serve the production build on all interfaces |
| `npm run seed` | wipe + load demo data + build indexes |
| `npm run db:indexes` | build indexes only (run this against production) |
| `npm test` | 62 tests: compiler, permissions, recovery, audit chain, full pipeline |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint, including the React Compiler rules |
| `npm run ai:check` | drive the **live Ollama model** through the real planner and compiler |

### If MongoDB will not start

Two failures worth knowing, because both have hit this project:

- **Windows service stopped, error 1067.** Usually a full system drive —
  MongoDB cannot write its log or journal. Check free space first. Start the
  service from an **Administrator** PowerShell: `net start MongoDB`.
- **`No space left on device` in the mongod log.** Same cause. You can point
  mongod at a drive with room instead of reinstalling:

```powershell
& "C:\Program Files\MongoDB\Server\8.0\bin\mongod.exe" --dbpath "F:\mongo-data" --port 27017
```

Or skip local MongoDB entirely and put an Atlas SRV string in `MONGODB_URI` —
the application behaves identically against either.

---

## 3. Deploy (Render + MongoDB Atlas)

Both free. Budget about 25 minutes, most of it waiting on the first build.

### Why Render and not Vercel

This matters, so it is worth being direct about it.

The executor publishes each execution event to an **in-process** pub/sub bus
(`src/lib/executor/bus.ts`), and the SSE route subscribes to that bus. On a
serverless platform the `POST /api/workflows/[id]/execute` that runs the
workflow and the `GET /api/events/[id]` holding the stream open are **separate
invocations, potentially on separate instances**. The stream would subscribe to
a bus that nothing ever publishes to, and the console would sit frozen until
you refreshed the page — the live step-by-step execution, which is the whole
demo, would not be visible.

One long-lived Node process removes the problem entirely. Render's free web
service is exactly that.

Durability never depended on the bus: every event is also written to the
workflow document, and `GET /api/workflows/[id]` replays it. That is how a
mid-execution browser refresh recovers. But a *live* stream needs the two
halves in one process.

### Step 1 — database

1. Create a free **M0** cluster at <https://cloud.mongodb.com>.
2. **Database Access** → add a user, note the password.
3. **Network Access** → allow `0.0.0.0/0`. A free Render service has no static
   outbound IP, so there is nothing narrower to allowlist. (On a paid plan,
   allowlist Render's static IPs instead.)
4. Copy the connection string:
   `mongodb+srv://USER:PASS@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`

### Step 2 — load the demo data into Atlas

Run this **from your machine**, pointed at Atlas. Do it before the first
deploy so the app has data and indexes the moment it boots.

Put the Atlas string in `.env.local` as `MONGODB_URI`, then:

```powershell
npm run seed
```

It should finish with `✓ All 5 correctness-critical indexes present.` Do not
skip that line. One of those indexes, `uniq_refund_idempotency`, is the
database-level guard that stops a refund being paid twice when two retries
race — and Mongoose does **not** build indexes automatically when
`NODE_ENV=production`, which is why this is an explicit step rather than
something the server does on boot.

### Step 3 — push to GitHub

```powershell
git add -A
```

```powershell
git commit -m "IntentOS: AI-native operations console"
```

```powershell
git branch -M main
```

```powershell
git remote add origin https://github.com/<you>/<repo>.git
```

```powershell
git push -u origin main
```

### Step 4 — deploy

1. <https://dashboard.render.com> → **New** → **Blueprint**.
2. Pick the repository. Render reads `render.yaml`.
3. It will prompt for the values marked `sync: false`:
   - `MONGODB_URI` — the Atlas string, with `/intentos` before the `?`
   - `AUTH_SECRET` — generate with `npx auth secret`
   - `SEED_DEFAULT_PASSWORD` — `demo1234`, or your own
4. **Apply**. First build takes roughly 5–10 minutes.

### Step 5 — check it

Open the Render URL and verify, in this order:

1. `/login` renders and the demo credentials work.
2. `/settings` shows the provider as `mock`, available, with the action count.
3. Ctrl+K → *"Why did order #4471 fail?"* → steps should appear **one by one**.
   If the console freezes after you confirm, the SSE stream is not reaching
   you — check that you are on a single-instance plan and not behind a proxy
   that buffers `text/event-stream`.
4. Sign in as `support@intentos.dev` and try the ₹12,400 refund. It must be
   **refused and escalated**, not executed.
5. `/audit` → **Verify chain** → should report the chain intact.

### Known limits of the free tier

- **Spins down after ~15 minutes idle.** The next request takes 30–60 seconds
  to wake. Before a judged demo, load the page once to warm it.
- **512 MB RAM**, and that is also the build memory. If the build is killed,
  add `NODE_OPTIONS=--max-old-space-size=460` as an environment variable, or
  move to the paid Starter plan for the demo window.
- **Free Atlas M0** is shared and occasionally slow on the first query.

---

## 4. The AI provider, and Ollama

### Will Ollama work after deployment?

**No — and it does not need to.**

Ollama is a program that runs a model on your own machine. It is not a hosted
API with a key. There is nothing to configure on the deployed host: no Ollama
process exists there, and a free 512 MB instance could not hold a 4B model
even if it did.

This was planned for rather than discovered. `AIProvider`
(`src/lib/ai/provider.ts`) is a four-method interface, and the deterministic
planner that ships with it is a **real provider, not a stub** — it does intent
classification, entity binding and multi-step plan construction in ordinary
TypeScript. The deployed application is complete. Nothing is disabled, no
feature is missing, and no demo scenario depends on a model being present.

Three ways to run it, all supported:

| `AI_PROVIDER` | Where it works | What you get |
|---|---|---|
| `mock` (default) | everywhere, including the deployed app | deterministic planner, instant, no model |
| `ollama` | your machine, with `ollama serve` running | a local LLM writes the plan |
| `ollama` + tunnel | deployed app → your machine | the LLM path on the public URL, while your laptop is on |

### Running the LLM path locally

```powershell
ollama pull qwen3:4b
```

Then in `.env.local`:

```
AI_PROVIDER="ollama"
OLLAMA_MODEL="qwen3:4b"
OLLAMA_TIMEOUT_MS="300000"
AI_FALLBACK_TO_MOCK="true"
```

Verify it end to end — this calls the live model with the real action
catalogue and puts its JSON through the real plan compiler, so a pass is the
model's own work and not the fallback's:

```powershell
npm run ai:check
```

**Measured on this machine (qwen3:4b, CPU only), 2 of the 3 demo prompts
produced a compiler-valid plan:**

| Prompt | Result | Latency |
|---|---|---|
| "Why did order #4471 fail?" | valid plan | **59 s** |
| Refund ₹12,400 as SupportAgent | valid plan, with a clarifying question | **165 s** |
| "Compare these three headphones" | rejected — model wrote a 600-character rationale where 400 is the cap | — |

Two honest conclusions from that table:

1. **It works.** A 4B model, given the action catalogue, produces plans the
   compiler accepts. The architecture is doing what it claims.
2. **It is far too slow to demo on this hardware.** A minute to three minutes
   per plan with no GPU. `AI_PROVIDER=mock` is the right choice for a live
   demo, and that is why it is the default.

The third row is the designed behaviour working: the compiler rejected a plan
the model got slightly wrong, and with `AI_FALLBACK_TO_MOCK=true` the request
still succeeds via the deterministic planner instead of failing. The provider
now also trims over-long rationales before validating, since that text is
explanation shown beside a step — never executed, never part of a permission
decision — so truncating it keeps an otherwise valid plan usable while
everything that matters stays strictly validated.

### Demoing the LLM path on the deployed app

If you want a judge to see the deployed URL using a real model, tunnel to the
Ollama on your laptop:

```powershell
ollama serve
```

```powershell
cloudflared tunnel --url http://127.0.0.1:11434
```

Then on Render set `AI_PROVIDER=ollama`, `OLLAMA_BASE_URL=<the tunnel URL>`,
`OLLAMA_MODEL=qwen3:4b`, `OLLAMA_TIMEOUT_MS=300000`, and keep
`AI_FALLBACK_TO_MOCK=true` so a slow or malformed response degrades to the
deterministic planner instead of erroring.

Worth saying plainly: it only works while your laptop is awake and the tunnel
is up, and each plan still takes a minute or more. Good for showing the
provider interface is genuinely swappable; a poor choice for a timed demo.

---

## 5. Environment variables

| Variable | Required | Notes |
|---|---|---|
| `MONGODB_URI` | yes | local mongod or an Atlas SRV string |
| `MONGODB_DB_NAME` | no | defaults to `intentos` |
| `AUTH_SECRET` | yes | `npx auth secret` |
| `AUTH_TRUST_HOST` | in deployment | `true` — TLS terminates in front of the app |
| `AI_PROVIDER` | no | `mock` (default) or `ollama` |
| `AI_FALLBACK_TO_MOCK` | no | `true` (default): a failed LLM degrades instead of erroring |
| `OLLAMA_BASE_URL` | with ollama | `http://127.0.0.1:11434` |
| `OLLAMA_MODEL` | with ollama | e.g. `qwen3:4b` |
| `OLLAMA_TIMEOUT_MS` | with ollama | raise to `300000` on CPU-only hardware |
| `SEED_DEFAULT_PASSWORD` | no | `demo1234` |

No secret is ever exposed to the browser: nothing here is prefixed
`NEXT_PUBLIC_`.
