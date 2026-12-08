/**
 * Builds the SNH'26 submission deck for IntentOS.
 *
 * Structure follows https://snh.hiringspectov.com/submission/format/ :
 *   01 Basic Information, 02 Problem & Context, 03 Solution Overview,
 *   04 Track-specific guidance, 05 Impact & Demo Summary, + track checklist.
 *
 * Every screenshot is from the live deployment at intentos-8zdk.onrender.com,
 * captured on 8 Dec 2026.
 */

const pptxgen = require('pptxgenjs');
const path = require('path');

// ---------------------------------------------------------------- theme ----

const THEME = {
  name: 'IntentOS Submission',
  headFontFace: 'Cambria',
  bodyFontFace: 'Calibri',
  colors: {
    dk1: '0B1437', // body text on light
    lt1: 'FFFFFF',
    dk2: '1E2761', // navy, dark slide backgrounds
    lt2: 'EEF2FB', // ice, card fills
    accent1: '2563EB', // primary blue - the product's own accent
    accent2: '0E7490', // teal, secondary
    accent3: 'DC2626', // denied
    accent4: 'D97706', // escalated
    accent5: '059669', // allowed / verified
    accent6: '64748B', // muted slate
    hlink: '2563EB',
    folHlink: '0E7490',
  },
};

const SHOTS = path.join(
  'C:/Users/Ankit/.claude/projects/F--Web-Development-WebIntent',
  '5e8bb742-a880-4ed1-be2c-6291d7b5c5b4/tool-results',
);
const shot = (id) => path.join(SHOTS, `mcp-Claude_Browser-blob-${id}.jpg`);

const IMG = {
  login: shot('1796753038254-17tl4p'),
  dashboard: shot('1796753058923-8tlj5a'),
  denied: shot('1796753072958-co01g3'),
  escalate: shot('1796753097788-jyk0ma'),
  paused: shot('1796753134737-r14h13'),
  wfAgent: shot('1796753152232-ywpgez'),
  wfManager: shot('1796753207388-uztau9'),
  audit: shot('1796753244551-bajhn2'),
  settings: shot('1796753255645-rtjzl0'),
};

const pres = new pptxgen();
pres.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.author = 'Ankit';
pres.title = 'IntentOS - Intent-Based Web Navigation';
pres.subject = 'SpectoV National Hackathon 2026 submission';

const C = pres.SchemeColor;

const W = 13.33;
const H = 7.5;
const M = 0.6; // page margin
const CONTENT_W = W - M * 2;

// --------------------------------------------------------------- layouts ----

pres.defineSlideMaster({
  title: 'TITLE_DARK',
  background: { color: THEME.colors.dk2 },
  objects: [
    {
      placeholder: {
        options: {
          name: 'title', type: 'title', align: 'left', x: M, y: 2.1, w: CONTENT_W, h: 1.5,
          fontSize: 48, bold: true, color: C.background1, valign: 'bottom',
        },
        text: '',
      },
    },
    {
      placeholder: {
        options: {
          name: 'body', type: 'body', x: M, y: 3.75, w: 8.4, h: 1.5,
          fontSize: 18, color: THEME.colors.lt2, valign: 'top',
        },
        text: '',
      },
    },
  ],
});

pres.defineSlideMaster({
  title: 'CONTENT',
  background: { color: C.background1 },
  objects: [
    {
      placeholder: {
        options: {
          name: 'title', type: 'title', align: 'left', x: M, y: 0.42, w: CONTENT_W, h: 0.72,
          fontSize: 32, bold: true, color: C.text2, valign: 'middle',
        },
        text: '',
      },
    },
  ],
  slideNumber: { x: 12.1, y: 7.0, fontSize: 10, color: THEME.colors.accent6 },
});

pres.defineSlideMaster({
  title: 'CONTENT_DARK',
  background: { color: THEME.colors.dk2 },
  objects: [
    {
      placeholder: {
        options: {
          name: 'title', type: 'title', align: 'left', x: M, y: 0.42, w: CONTENT_W, h: 0.72,
          fontSize: 32, bold: true, color: C.background1, valign: 'middle',
        },
        text: '',
      },
    },
  ],
  slideNumber: { x: 12.1, y: 7.0, fontSize: 10, color: THEME.colors.lt2 },
});

// ----------------------------------------------------------- helpers -------

/** Numbered circle + heading + body: the repeated motif across the deck. */
function numberedCard(slide, { n, x, y, w, h, heading, lines, fill, accent, dark }) {
  slide.addShape(pres.ShapeType.roundRect, {
    x, y, w, h,
    rectRadius: 0.08,
    fill: { color: fill },
    line: { color: dark ? THEME.colors.accent6 : THEME.colors.lt2, width: 0.75 },
    objectName: `card-${n}-${heading}`,
  });
  slide.addShape(pres.ShapeType.ellipse, {
    x: x + 0.18, y: y + 0.18, w: 0.4, h: 0.4,
    fill: { color: accent },
    line: { color: accent, width: 0 },
    objectName: `badge-${n}`,
  });
  slide.addText(String(n), {
    x: x + 0.18, y: y + 0.18, w: 0.4, h: 0.4,
    fontSize: 13, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle',
    margin: 0, isTextBox: true,
  });
  slide.addText(heading, {
    x: x + 0.68, y: y + 0.17, w: w - 0.85, h: 0.42,
    fontSize: 14, bold: true, color: dark ? 'FFFFFF' : THEME.colors.dk2,
    valign: 'middle', margin: 0, isTextBox: true,
  });
  slide.addText(
    lines.join(' '),
    {
      x: x + 0.22, y: y + 0.68, w: w - 0.44, h: h - 0.85,
      fontSize: 11.5, color: dark ? THEME.colors.lt2 : THEME.colors.dk1,
      valign: 'top', margin: 0, lineSpacingMultiple: 1.12, isTextBox: true,
    },
  );
}

/** Big number + label, for stat rows. */
function stat(slide, { x, y, w, value, label, color }) {
  slide.addText(value, {
    x, y, w, h: 0.78,
    fontSize: 40, bold: true, color, align: 'left', valign: 'bottom',
    margin: 0, isTextBox: true, objectName: `stat-${label}`,
  });
  slide.addText(label, {
    x, y: y + 0.8, w, h: 0.82,
    fontSize: 11.5, color: THEME.colors.accent6, align: 'left', valign: 'top',
    margin: 0, isTextBox: true,
  });
}

/** Screenshot with a thin frame so it reads as a captured screen. */
function screenshot(slide, { file, x, y, w }) {
  const h = (w * 499) / 800;
  slide.addShape(pres.ShapeType.rect, {
    x: x - 0.035, y: y - 0.035, w: w + 0.07, h: h + 0.07,
    fill: { color: THEME.colors.lt2 },
    line: { color: THEME.colors.accent6, width: 0.75 },
    objectName: 'shot-frame',
  });
  slide.addImage({ path: file, x, y, w, h });
  return h;
}

function caption(slide, { x, y, w, text, color }) {
  slide.addText(text, {
    x, y, w, h: 0.32,
    fontSize: 10.5, italic: true, color: color || THEME.colors.accent6,
    margin: 0, isTextBox: true,
  });
}

function bullets(slide, items, opts) {
  slide.addText(
    items.map((t, i) => ({
      text: t,
      options: { bullet: true, breakLine: i < items.length - 1 },
    })),
    Object.assign(
      {
        fontSize: 14, color: THEME.colors.dk1, paraSpaceAfter: 7,
        valign: 'top', isTextBox: true,
      },
      opts,
    ),
  );
}

// =========================================================== 01 BASIC =======

pres.addSection({ title: '01 Basic Information' });

{
  const s = pres.addSlide({ masterName: 'TITLE_DARK', sectionTitle: '01 Basic Information' });
  s.addText('SpectoV National Hackathon 2026', {
    x: M, y: 1.5, w: CONTENT_W, h: 0.4,
    fontSize: 14, bold: true, color: THEME.colors.accent1, charSpacing: 2,
    margin: 0, isTextBox: true,
  });
  s.addText('IntentOS', { placeholder: 'title' });
  s.addText(
    'Intent-Based Web Navigation — an operations console you instruct instead of navigate',
    { placeholder: 'body' },
  );

  const rows = [
    ['Full name', 'Ankit'],
    ['Track name', 'Web Development   (AI track block included on slide 9)'],
    ['Project ID', '— fill in from your registration —'],
    ['Project title', 'IntentOS — Intent-Based Web Navigation (WebIntentOS)'],
  ];
  rows.forEach(([k, v], i) => {
    const y = 5.15 + i * 0.42;
    s.addText(k.toUpperCase(), {
      x: M, y, w: 1.9, h: 0.36,
      fontSize: 10.5, bold: true, color: THEME.colors.accent1, charSpacing: 1,
      valign: 'middle', margin: 0, isTextBox: true,
    });
    s.addText(v, {
      x: M + 2.0, y, w: 10.1, h: 0.36,
      fontSize: 13, color: 'FFFFFF', valign: 'middle', margin: 0, isTextBox: true,
    });
  });

  s.addText(
    [
      { text: 'Live:  intentos-8zdk.onrender.com', options: { breakLine: true } },
      { text: 'Code:  github.com/Justcode790/WebIntentOS' },
    ],
    {
      x: 8.9, y: 3.75, w: 3.9, h: 0.9,
      fontSize: 12, color: THEME.colors.lt2, align: 'right',
      margin: 0, isTextBox: true,
    },
  );
  s.addNotes(
    'IntentOS is a working, deployed operations console. The user states an objective in ' +
      'plain English; the system plans it, checks permissions, executes, verifies and audits it.',
  );
}

// ========================================================= 02 PROBLEM =======

pres.addSection({ title: '02 Problem & Context' });

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: '02 Problem & Context' });
  s.addText('The problem', { placeholder: 'title' });

  s.addText(
    'Business software makes people learn its information architecture before they can do their job.',
    {
      x: M, y: 1.25, w: CONTENT_W, h: 0.5,
      fontSize: 17, italic: true, color: THEME.colors.dk2, margin: 0, isTextBox: true,
    },
  );

  const cards = [
    {
      n: 1, heading: 'Problem statement',
      lines: [
        'A support agent answering "why did this order fail?" opens five screens and',
        'joins the answer by hand. A refund means knowing which page, which button,',
        'and which approval rule applies. The knowledge lives in the operator, not',
        'the system.',
      ],
    },
    {
      n: 2, heading: 'Target users and stakeholders',
      lines: [
        'Support agents and operations staff who act on orders, payments and stock.',
        'Managers who approve exceptions. Finance and compliance, who must later',
        'prove what was done, by whom, and under which authority.',
      ],
    },
    {
      n: 3, heading: 'Why it matters',
      lines: [
        'Slow resolution, inconsistent decisions, and refunds issued outside policy.',
        'Bolting a chatbot onto the console makes it worse: an assistant with real',
        'database access can take an action nobody authorised and nobody can trace.',
      ],
    },
    {
      n: 4, heading: 'Mapped hackathon challenge',
      lines: [
        'Intent-based web navigation: understand intent, validate permissions,',
        'execute through the application, verify resulting state, handle failure,',
        'and keep an action history.',
      ],
    },
  ];

  cards.forEach((c, i) => {
    numberedCard(s, {
      n: c.n,
      x: M + (i % 2) * 6.17,
      y: 1.95 + Math.floor(i / 2) * 2.45,
      w: 5.97, h: 2.25,
      heading: c.heading,
      lines: c.lines,
      fill: THEME.colors.lt2,
      accent: i < 2 ? THEME.colors.accent1 : THEME.colors.accent2,
    });
  });

  s.addNotes(
    'The five sub-points of the challenge map one-to-one onto the five guarantees ' +
      'the system makes. That mapping is the spine of the whole deck.',
  );
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: '02 Problem & Context' });
  s.addText('What changes', { placeholder: 'title' });

  const col = [
    {
      x: M, title: 'Today', accent: THEME.colors.accent3,
      items: [
        'Open Orders, find #4471',
        'Open Payments, find its attempts',
        'Read the gateway event trail',
        'Decide whether a refund is allowed',
        'Remember the approval threshold',
        'Issue it, then hope it worked',
        'No record of why it was allowed',
      ],
    },
    {
      x: 6.95, title: 'With IntentOS', accent: THEME.colors.accent5,
      items: [
        'Type: "Why did order #4471 fail?"',
        'The plan is shown before anything runs',
        'Permission is decided by the system',
        'Each step is verified against the database',
        'Over-limit actions escalate, not execute',
        'The console drives itself to the evidence',
        'Every decision is hash-chained',
      ],
    },
  ];

  col.forEach((c) => {
    s.addShape(pres.ShapeType.roundRect, {
      x: c.x, y: 1.4, w: 5.78, h: 4.65,
      rectRadius: 0.08,
      fill: { color: c.title === 'Today' ? 'FBEFEF' : 'EAF7F1' },
      line: { color: c.accent, width: 1 },
      objectName: `col-${c.title}`,
    });
    s.addText(c.title, {
      x: c.x + 0.3, y: 1.62, w: 5.2, h: 0.45,
      fontSize: 18, bold: true, color: c.accent, margin: 0, isTextBox: true,
    });
    bullets(s, c.items, {
      x: c.x + 0.3, y: 2.15, w: 5.2, h: 3.7, fontSize: 13.5,
      color: THEME.colors.dk1,
    });
  });

  s.addText(
    'Same database, same permissions, same audit requirements. What changes is who has to know the route.',
    {
      x: M, y: 6.25, w: CONTENT_W, h: 0.45,
      fontSize: 14, italic: true, color: THEME.colors.dk2, align: 'center',
      margin: 0, isTextBox: true,
    },
  );
  s.addNotes('The point is not a chat box. It is that the route stops being the operator\u2019s problem.');
}

// ======================================================== 03 SOLUTION =======

pres.addSection({ title: '03 Solution Overview' });

{
  const s = pres.addSlide({ masterName: 'CONTENT_DARK', sectionTitle: '03 Solution Overview' });
  s.addText('From one sentence to a verified outcome', { placeholder: 'title' });

  const steps = [
    ['Grounding', 'Order numbers, SKUs, amounts and dates are extracted and checked against the database first.'],
    ['Planning', 'The model emits ONE JSON object: a DAG naming action IDs from a fixed registry. Nothing else.'],
    ['Compilation', 'Every action ID must exist, every argument must satisfy its Zod schema, the graph must be acyclic.'],
    ['Permission', 'Role matrix plus attribute guards return allow / deny / escalate. Application code, never the model.'],
    ['Preview', 'The user sees each step, its side effect, its arguments and its verdict before anything runs.'],
    ['Execution', 'Topological order. Permission is re-checked with the resolved arguments immediately before each call.'],
    ['Verification', 'Postconditions re-read the database. An action\u2019s own return value is never taken as proof.'],
    ['Audit + UI', 'Every event is hash-chained, and typed UI directives stream back over SSE to drive the screens.'],
  ];

  steps.forEach((st, i) => {
    numberedCard(s, {
      n: i + 1,
      x: M + (i % 4) * 3.08,
      y: 1.35 + Math.floor(i / 4) * 2.45,
      w: 2.88, h: 2.25,
      heading: st[0],
      lines: [st[1]],
      fill: '16205A',
      accent: i < 4 ? THEME.colors.accent1 : THEME.colors.accent2,
      dark: true,
    });
  });

  s.addText(
    'The language model participates in step 2 only. It never reaches the database, never executes code, and never decides a permission.',
    {
      x: M, y: 6.3, w: CONTENT_W, h: 0.62,
      fontSize: 13.5, bold: true, color: THEME.colors.lt2, align: 'center',
      margin: 0, isTextBox: true,
    },
  );
  s.addNotes(
    'Walk the eight stages left to right. The sentence at the bottom is the single most ' +
      'important claim in the deck and it is enforced structurally, not by prompt instructions.',
  );
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: '03 Solution Overview' });
  s.addText('What was built during the hackathon', { placeholder: 'title' });

  const stats = [
    { value: '12', label: 'Registered actions,\neach with schemas and guards', color: THEME.colors.accent1 },
    { value: '17', label: 'Permissions across\n4 roles', color: THEME.colors.accent2 },
    { value: '10', label: 'Console pages, all\nserver-permission gated', color: THEME.colors.accent1 },
    { value: '62', label: 'Automated tests,\nall passing', color: THEME.colors.accent5 },
    { value: '2', label: 'Interchangeable\nplanner providers', color: THEME.colors.accent2 },
  ];
  stats.forEach((st, i) => {
    stat(s, { x: M + i * 2.46, y: 1.3, w: 2.3, value: st.value, label: st.label, color: st.color });
  });

  s.addShape(pres.ShapeType.line, {
    x: M, y: 2.95, w: CONTENT_W, h: 0,
    line: { color: THEME.colors.lt2, width: 1.5 },
    objectName: 'rule',
  });

  const built = [
    ['Action registry', 'The only operations that can run. Each declares input and output schemas, required permissions, side-effect class, idempotency, retry policy, preconditions, postconditions and a compensating action.'],
    ['Plan compiler and executor', 'Validation, binding resolution between steps, topological ordering, per-step re-authorisation, postcondition verification, and a recovery ladder: retry, repair, re-plan, ask, request approval, compensate, abort.'],
    ['Permission engine', 'RBAC matrix plus attribute guards (refund ceilings, export scope). Returns allow, deny or escalate; guards fail closed; a user cannot approve a request they raised.'],
    ['Hash-chained audit and live UI', 'SHA-256 over each record plus the previous hash, with a global sequence, verifiable in one click. Typed UI directives stream over SSE so the console navigates and highlights as the plan runs.'],
  ];
  built.forEach((b, i) => {
    const y = 3.15 + i * 0.88;
    s.addText(b[0], {
      x: M, y, w: 3.0, h: 0.8,
      fontSize: 13.5, bold: true, color: THEME.colors.dk2, valign: 'top',
      margin: 0, isTextBox: true,
    });
    s.addText(b[1], {
      x: M + 3.1, y, w: 9.0, h: 0.8,
      fontSize: 11.5, color: THEME.colors.dk1, valign: 'top',
      margin: 0, lineSpacingMultiple: 1.08, isTextBox: true,
    });
  });

  s.addNotes('All of it built during the hackathon window, deployed, and verified end to end.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: '03 Solution Overview' });
  s.addText('Key technologies and frameworks', { placeholder: 'title' });

  const groups = [
    { title: 'Frontend', accent: THEME.colors.accent1, items: ['Next.js 16 App Router', 'React 19', 'TypeScript 5.9 (strict)', 'Tailwind CSS v4', 'Radix UI primitives', 'Recharts', 'Zustand', 'Light / dark / system theme'] },
    { title: 'Backend', accent: THEME.colors.accent2, items: ['Next.js route handlers', 'Server Components', 'Zod 4 at every boundary', 'Server-Sent Events', 'In-process executor', 'Node.js 20+ runtime'] },
    { title: 'Data and auth', accent: THEME.colors.accent5, items: ['MongoDB Atlas M0', 'Mongoose 9', 'Auth.js v5 (credentials)', 'bcrypt password hashes', 'JWT sessions', 'Unique index on refund keys'] },
    { title: 'AI and tooling', accent: THEME.colors.accent4, items: ['Deterministic planner (default)', 'Ollama / qwen3:4b (optional)', 'Swappable provider interface', 'Vitest 5 — 62 tests', 'ESLint, Prettier', 'Render (deploy blueprint)'] },
  ];

  groups.forEach((g, i) => {
    const x = M + i * 3.08;
    s.addShape(pres.ShapeType.roundRect, {
      x, y: 1.35, w: 2.88, h: 4.95,
      rectRadius: 0.08,
      fill: { color: C.background1 },
      line: { color: THEME.colors.lt2, width: 1.25 },
      objectName: `tech-${g.title}`,
    });
    s.addShape(pres.ShapeType.ellipse, {
      x: x + 0.25, y: 1.6, w: 0.34, h: 0.34,
      fill: { color: g.accent }, line: { color: g.accent, width: 0 },
      objectName: `tech-dot-${g.title}`,
    });
    s.addText(g.title, {
      x: x + 0.7, y: 1.58, w: 2.0, h: 0.38,
      fontSize: 15, bold: true, color: g.accent, valign: 'middle',
      margin: 0, isTextBox: true,
    });
    bullets(s, g.items, {
      x: x + 0.26, y: 2.1, w: 2.4, h: 4.05, fontSize: 11.5, paraSpaceAfter: 5,
    });
  });

  s.addText(
    'Everything is free and open source. No paid API, no hosted model and no managed service beyond a free database tier.',
    {
      x: M, y: 6.45, w: CONTENT_W, h: 0.4,
      fontSize: 12.5, italic: true, color: THEME.colors.accent6, align: 'center',
      margin: 0, isTextBox: true,
    },
  );
  s.addNotes('The stack was chosen so the whole thing can be reproduced at zero cost.');
}

// =========================================================== 04 TRACK =======

pres.addSection({ title: '04 Track-specific guidance' });

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: '04 Track-specific guidance' });
  s.addText('Web application architecture', { placeholder: 'title' });

  const flow = [
    ['Browser', 'React 19 client components. Intent console (Ctrl+K), ten console pages, a Zustand store that applies UI directives as they arrive.', THEME.colors.accent1],
    ['Next.js server', 'Server Components render every page. Route handlers expose the API. The executor, registry, compiler and permission engine are server-only modules.', THEME.colors.accent2],
    ['MongoDB Atlas', 'Mongoose models for orders, payments, gateway events, workflows, approvals and the audit chain. Indexes are built by an explicit deploy step.', THEME.colors.accent5],
  ];
  flow.forEach((f, i) => {
    const x = M + i * 4.17;
    s.addShape(pres.ShapeType.roundRect, {
      x, y: 1.35, w: 3.75, h: 2.0,
      rectRadius: 0.08,
      fill: { color: THEME.colors.lt2 }, line: { color: f[2], width: 1.25 },
      objectName: `tier-${f[0]}`,
    });
    s.addText(f[0], {
      x: x + 0.25, y: 1.52, w: 3.25, h: 0.4,
      fontSize: 16, bold: true, color: f[2], margin: 0, isTextBox: true,
    });
    s.addText(f[1], {
      x: x + 0.25, y: 1.95, w: 3.25, h: 1.25,
      fontSize: 11.5, color: THEME.colors.dk1, valign: 'top',
      margin: 0, lineSpacingMultiple: 1.08, isTextBox: true,
    });
    if (i < 2) {
      s.addText('\u2192', {
        x: x + 3.78, y: 2.1, w: 0.38, h: 0.5,
        fontSize: 22, bold: true, color: THEME.colors.accent6, align: 'center',
        margin: 0, isTextBox: true,
      });
    }
  });

  s.addText('Request path for one intent', {
    x: M, y: 3.6, w: CONTENT_W, h: 0.4,
    fontSize: 15, bold: true, color: THEME.colors.dk2, margin: 0, isTextBox: true,
  });

  const api = [
    ['POST /api/intent', 'Ground the sentence, plan it, compile it, evaluate permissions, persist the workflow, return the preview.'],
    ['GET /api/events/[id]', 'Server-Sent Events stream: step state, verification results, recovery attempts and UI directives.'],
    ['POST /api/workflows/[id]/execute', 'Run or resume the compiled plan. Re-authorises every step with its resolved arguments.'],
    ['POST /api/approvals/[id]/decide', 'Manager or Admin approves or rejects. The requester is refused by the engine, not the UI.'],
    ['GET /api/audit/verify', 'Recompute the whole hash chain and report whether every link still matches.'],
  ];
  api.forEach((a, i) => {
    const y = 4.05 + i * 0.5;
    s.addText(a[0], {
      x: M, y, w: 3.5, h: 0.45,
      fontSize: 11.5, bold: true, color: THEME.colors.accent1, fontFace: 'Courier New',
      valign: 'middle', margin: 0, isTextBox: true,
    });
    s.addText(a[1], {
      x: M + 3.6, y, w: 8.5, h: 0.45,
      fontSize: 11.5, color: THEME.colors.dk1, valign: 'middle',
      margin: 0, isTextBox: true,
    });
  });

  s.addText(
    'Frontend and backend are one deployed Next.js process: the same server renders the pages and answers /api.',
    {
      x: M, y: 6.65, w: CONTENT_W, h: 0.4,
      fontSize: 12, italic: true, color: THEME.colors.accent6,
      margin: 0, isTextBox: true,
    },
  );
  s.addNotes('Jury question to expect: "where is the backend?" Answer: same process, server-only modules.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: '04 Track-specific guidance' });
  s.addText('Web Development track checklist', { placeholder: 'title' });

  const rows = [
    ['Frontend', 'Next.js 16 (App Router), React 19, TypeScript strict, Tailwind CSS v4, Radix UI, Recharts, Zustand, Lucide'],
    ['Backend', 'Next.js route handlers and Server Components on Node 20+; registry, compiler, permission engine and executor as server-only modules'],
    ['Database', 'MongoDB Atlas M0 with Mongoose 9. Single-document atomic conditional updates instead of transactions; compensation for cross-document effects'],
    ['APIs and integrations', 'Internal REST handlers plus a Server-Sent Events stream. Optional Ollama HTTP provider for local LLM planning. No paid third-party service'],
    ['Authentication', 'Auth.js v5 credentials provider, bcrypt hashes, JWT sessions, middleware-protected routes'],
    ['Authorisation', 'RBAC matrix plus attribute guards, evaluated server-side at plan time and again with resolved arguments before execution; approvals cannot be self-granted'],
    ['Hosting and deployment', 'Render web service from a committed render.yaml blueprint; MongoDB Atlas free tier; indexes built by an explicit npm run db:indexes step'],
    ['Performance', 'Server Components keep payloads small; SSE instead of polling; compound indexes on hot queries; deterministic planner answers in about 1 ms'],
    ['Quality', '62 Vitest tests over compiler, permissions, recovery, audit chain and the full pipeline; ESLint with React Compiler rules; strict TypeScript build'],
  ];

  rows.forEach((r, i) => {
    const y = 1.3 + i * 0.6;
    s.addShape(pres.ShapeType.rect, {
      x: M, y, w: CONTENT_W, h: 0.56,
      fill: { color: i % 2 === 0 ? THEME.colors.lt2 : 'FFFFFF' },
      line: { color: 'FFFFFF', width: 0 },
      objectName: `row-${i}`,
    });
    s.addText(r[0], {
      x: M + 0.18, y, w: 2.5, h: 0.56,
      fontSize: 12, bold: true, color: THEME.colors.dk2, valign: 'middle',
      margin: 0, isTextBox: true,
    });
    s.addText(r[1], {
      x: M + 2.78, y, w: 9.2, h: 0.56,
      fontSize: 11, color: THEME.colors.dk1, valign: 'middle',
      margin: 0, isTextBox: true,
    });
  });

  s.addNotes('This slide answers the Web Development checklist item by item.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: '04 Track-specific guidance' });
  s.addText('AI approach and measurements', { placeholder: 'title' });

  s.addText('Include this slide if you registered under the AI track; otherwise it is supporting evidence.', {
    x: M, y: 1.18, w: CONTENT_W, h: 0.34,
    fontSize: 11, italic: true, color: THEME.colors.accent4, margin: 0, isTextBox: true,
  });

  const left = [
    ['AI approach', 'Constrained agentic planning. The model performs intent classification and workflow construction only, and emits a schema-validated plan rather than prose or code.'],
    ['AI-powered components', 'Intent understanding, entity binding to grounded identifiers, multi-step plan construction with output-to-input bindings between steps.'],
    ['Model and provider', 'Ollama running qwen3:4b locally (4B parameters, Q4_K_M). Provider is an interface: the deterministic planner is the default and ships as a first-class implementation.'],
    ['Dataset and fine-tuning', 'None. No training, no fine-tuning, no embeddings and no vector database — the action registry is passed in the prompt as the only vocabulary the model may use.'],
  ];
  left.forEach((l, i) => {
    const y = 1.62 + i * 1.22;
    s.addText(l[0], {
      x: M, y, w: 6.0, h: 0.32,
      fontSize: 13, bold: true, color: THEME.colors.accent1, margin: 0, isTextBox: true,
    });
    s.addText(l[1], {
      x: M, y: y + 0.32, w: 6.0, h: 0.85,
      fontSize: 11.5, color: THEME.colors.dk1, valign: 'top',
      margin: 0, lineSpacingMultiple: 1.08, isTextBox: true,
    });
  });

  s.addShape(pres.ShapeType.roundRect, {
    x: 7.0, y: 1.6, w: 5.73, h: 4.5,
    rectRadius: 0.08,
    fill: { color: THEME.colors.lt2 }, line: { color: THEME.colors.accent6, width: 1 },
    objectName: 'measured',
  });
  s.addText('Measured, not estimated', {
    x: 7.28, y: 1.78, w: 5.2, h: 0.36,
    fontSize: 14, bold: true, color: THEME.colors.dk2, margin: 0, isTextBox: true,
  });
  s.addText('npm run ai:check drives the live model through the real action catalogue and the real plan compiler, with the fallback disabled.', {
    x: 7.28, y: 2.14, w: 5.2, h: 0.6,
    fontSize: 10.5, italic: true, color: THEME.colors.accent6, valign: 'top',
    margin: 0, isTextBox: true,
  });

  const measurements = [
    ['Diagnose order #4471', 'valid plan', '59 s', THEME.colors.accent5],
    ['Refund above agent limit', 'valid plan', '165 s', THEME.colors.accent5],
    ['Compare three products', 'rejected by compiler', '\u2014', THEME.colors.accent3],
    ['Deterministic planner', 'valid plan', '~1 ms', THEME.colors.accent1],
  ];
  measurements.forEach((m, i) => {
    const y = 2.85 + i * 0.6;
    s.addText(m[0], {
      x: 7.28, y, w: 2.75, h: 0.55,
      fontSize: 11, color: THEME.colors.dk1, valign: 'middle', margin: 0, isTextBox: true,
    });
    s.addText(m[1], {
      x: 10.03, y, w: 1.65, h: 0.55,
      fontSize: 10, bold: true, color: m[3], valign: 'middle', margin: 0, isTextBox: true,
    });
    s.addText(m[2], {
      x: 11.68, y, w: 0.85, h: 0.55,
      fontSize: 11, bold: true, color: THEME.colors.dk2, align: 'right',
      valign: 'middle', margin: 0, isTextBox: true,
    });
  });

  s.addText('Hardware: CPU only, no GPU, no VRAM. Prompt carries 12 action schemas; output is capped at 1,200 tokens.', {
    x: 7.28, y: 5.3, w: 5.2, h: 0.65,
    fontSize: 10.5, color: THEME.colors.dk1, valign: 'top',
    margin: 0, lineSpacingMultiple: 1.08, isTextBox: true,
  });

  s.addText(
    'The rejected prompt is the design working: the compiler refused a malformed plan and the deterministic planner answered instead, so the request still succeeded.',
    {
      x: M, y: 6.42, w: CONTENT_W, h: 0.62,
      fontSize: 12, italic: true, color: THEME.colors.dk2, margin: 0, isTextBox: true,
    },
  );
  s.addNotes(
    'Be honest about latency: a 4B model on CPU takes 59 to 165 seconds, which is why the ' +
      'deterministic planner is the default for a live demo. The architecture is model-optional by design.',
  );
}

// ============================================================== DEMO ========

pres.addSection({ title: 'Live demo' });

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Live demo' });
  s.addText('Deployed and running', { placeholder: 'title' });
  const h = screenshot(s, { file: IMG.login, x: M, y: 1.35, w: 8.0 });
  caption(s, { x: M, y: 1.42 + h, w: 8.0, text: 'intentos-8zdk.onrender.com — sign-in, with the four demo roles' });

  s.addText('Four roles, genuinely different', {
    x: 9.0, y: 1.35, w: 3.75, h: 0.4,
    fontSize: 15, bold: true, color: THEME.colors.dk2, margin: 0, isTextBox: true,
  });
  const roles = [
    ['Admin', 'Everything, including customer-level exports', THEME.colors.accent2],
    ['Manager', 'Refunds to \u20B92,00,000. Approves escalations', THEME.colors.accent1],
    ['SupportAgent', 'Refunds to \u20B95,000 only. Must escalate above that', THEME.colors.accent4],
    ['Analyst', 'Read-only. Analytics and reports, no writes', THEME.colors.accent6],
  ];
  roles.forEach((r, i) => {
    const y = 1.85 + i * 1.02;
    s.addText(r[0], {
      x: 9.0, y, w: 3.75, h: 0.32,
      fontSize: 13, bold: true, color: r[2], margin: 0, isTextBox: true,
    });
    s.addText(r[1], {
      x: 9.0, y: y + 0.3, w: 3.75, h: 0.6,
      fontSize: 11, color: THEME.colors.dk1, valign: 'top', margin: 0, isTextBox: true,
    });
  });
  s.addText('The role is resolved server-side from the session. The browser never supplies it.', {
    x: 9.0, y: 5.95, w: 3.75, h: 0.75,
    fontSize: 11, italic: true, color: THEME.colors.accent6, valign: 'top',
    margin: 0, isTextBox: true,
  });
  s.addNotes('Demo logins are on the page itself; password demo1234.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Live demo' });
  s.addText('A plan you can inspect before it runs', { placeholder: 'title' });

  const h = screenshot(s, { file: IMG.denied, x: M, y: 1.4, w: 5.95 });
  screenshot(s, { file: IMG.escalate, x: 6.78, y: 1.4, w: 5.95 });
  caption(s, { x: M, y: 1.5 + h, w: 5.95, text: 'Step 2 is DENIED — the plan cannot run at all', color: THEME.colors.accent3 });
  caption(s, { x: 6.78, y: 1.5 + h, w: 5.95, text: 'With an amount: NEEDS APPROVAL, with the reason stated', color: THEME.colors.accent4 });

  bullets(s, [
    'Each step shows its action ID, its side-effect class (read-only or destructive) and its permission verdict.',
    '"waits for: s1" and "amount \u2190 s1.refundableAmount" are real bindings — the executor resolves them, never the model.',
    'The ceiling is explained in words: "\u20B912,400.00 exceeds your refund limit of \u20B95,000.00 as a SupportAgent."',
  ], { x: M, y: 5.35, w: CONTENT_W, h: 1.5, fontSize: 13 });

  s.addNotes('Nothing destructive has happened yet. This is the preview, before confirmation.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Live demo' });
  s.addText('Execution, verification and escalation', { placeholder: 'title' });

  const h = screenshot(s, { file: IMG.paused, x: M, y: 1.35, w: 7.6 });
  caption(s, { x: M, y: 1.42 + h, w: 7.6, text: 'The run paused itself rather than exceeding the operator\u2019s authority' });

  const points = [
    ['Verified, not assumed', 'Step 1 reports two postcondition checks passing: the output matched its schema, and the returned order really is #4471.', THEME.colors.accent5],
    ['Recovery ladder', 'Step 2 did not fail. It chose request_approval and raised approval request 6b1846d\u2026 for Manager or Admin.', THEME.colors.accent4],
    ['Paused, not executed', '"A Manager or Admin must approve this before it can continue." The refund has not been paid.', THEME.colors.accent3],
  ];
  points.forEach((p, i) => {
    const y = 1.5 + i * 1.6;
    s.addText(p[0], {
      x: 8.45, y, w: 4.3, h: 0.34,
      fontSize: 13.5, bold: true, color: p[2], margin: 0, isTextBox: true,
    });
    s.addText(p[1], {
      x: 8.45, y: y + 0.34, w: 4.3, h: 1.1,
      fontSize: 11.5, color: THEME.colors.dk1, valign: 'top',
      margin: 0, lineSpacingMultiple: 1.1, isTextBox: true,
    });
  });
  s.addNotes('This is the slide to linger on. It shows all five challenge requirements at once.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Live demo' });
  s.addText('The same screen, two roles', { placeholder: 'title' });

  const h = screenshot(s, { file: IMG.wfAgent, x: M, y: 1.4, w: 5.95 });
  screenshot(s, { file: IMG.wfManager, x: 6.78, y: 1.4, w: 5.95 });
  caption(s, { x: M, y: 1.5 + h, w: 5.95, text: 'SupportAgent: "You cannot approve a request you raised."', color: THEME.colors.accent3 });
  caption(s, { x: 6.78, y: 1.5 + h, w: 5.95, text: 'Manager: Approve and Reject appear, plus an Audit log entry in the sidebar', color: THEME.colors.accent5 });

  bullets(s, [
    'Separation of duties is enforced by the permission engine, not by hiding a button — the API refuses the same request.',
    'The navigation itself differs by role: Analytics and Audit log are absent for the agent because the server will not serve them.',
    'The request carries its reason, its requester, the amount, and a 24-hour expiry.',
  ], { x: M, y: 5.35, w: CONTENT_W, h: 1.5, fontSize: 13 });

  s.addNotes('If a jury member asks "is the button just hidden?" — no, the route itself is permission-gated server-side.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Live demo' });
  s.addText('Action history that can be checked, not just read', { placeholder: 'title' });

  const h = screenshot(s, { file: IMG.audit, x: M, y: 1.35, w: 7.6 });
  caption(s, { x: M, y: 1.42 + h, w: 7.6, text: '"Intact — 21 events recomputed, every link matches." on the live deployment' });

  s.addText('What gets recorded', {
    x: 8.45, y: 1.4, w: 4.3, h: 0.36,
    fontSize: 15, bold: true, color: THEME.colors.dk2, margin: 0, isTextBox: true,
  });
  bullets(s, [
    'workflow.started',
    'permission.evaluated — "allow: all required permissions held and all guards passed"',
    'action.started / action.succeeded',
    'verification.passed — "2 checks passed"',
    'recovery.attempted — "request approval"',
  ], { x: 8.45, y: 1.85, w: 4.3, h: 2.6, fontSize: 11.5, paraSpaceAfter: 6 });

  s.addShape(pres.ShapeType.roundRect, {
    x: 8.45, y: 4.65, w: 4.3, h: 1.85,
    rectRadius: 0.08,
    fill: { color: THEME.colors.lt2 }, line: { color: THEME.colors.accent5, width: 1 },
    objectName: 'chain-note',
  });
  s.addText('Every record carries a SHA-256 over its own canonical JSON plus the previous record\u2019s hash, with a global sequence number — so editing, reordering or deleting a record breaks the chain and the check reports it.', {
    x: 8.68, y: 4.85, w: 3.85, h: 1.5,
    fontSize: 11, color: THEME.colors.dk1, valign: 'top',
    margin: 0, lineSpacingMultiple: 1.1, isTextBox: true,
  });
  s.addNotes('13 distinct event types across the demo run. Deletions show up because the sequence is global.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Live demo' });
  s.addText('The permission model is visible, not buried', { placeholder: 'title' });

  const h = screenshot(s, { file: IMG.settings, x: M, y: 1.35, w: 7.6 });
  caption(s, { x: M, y: 1.42 + h, w: 7.6, text: 'Settings: the planner in use, the signed-in user\u2019s resolved access, and the full role matrix' });

  const notes = [
    ['Planner is interchangeable', 'Live deployment reports: mock, reachable, rule-based v1, 12 registered actions, fallback enabled, Ollama not in use.'],
    ['Access is resolved server-side', '"The browser never supplies its own role." Refund limit \u20B92,00,000, 17 of 17 permissions held for Manager.'],
    ['The matrix is the real table', 'Rendered from the same structure the permission engine reads, with attribute guards layered on top of it.'],
  ];
  notes.forEach((n, i) => {
    const y = 1.5 + i * 1.65;
    s.addText(n[0], {
      x: 8.45, y, w: 4.3, h: 0.34,
      fontSize: 13.5, bold: true, color: THEME.colors.accent1, margin: 0, isTextBox: true,
    });
    s.addText(n[1], {
      x: 8.45, y: y + 0.34, w: 4.3, h: 1.15,
      fontSize: 11.5, color: THEME.colors.dk1, valign: 'top',
      margin: 0, lineSpacingMultiple: 1.1, isTextBox: true,
    });
  });
  s.addNotes('Swapping the planner is a one-line environment change; nothing else in the system knows.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT_DARK', sectionTitle: 'Live demo' });
  s.addText('What the model can never do', { placeholder: 'title' });

  const never = [
    'Run a database query',
    'Execute code or a shell command',
    'Call an arbitrary URL',
    'Invent an action that is not registered',
    'Pass an argument that fails its schema',
    'Decide whether you are permitted',
    'Approve its own escalation',
    'Write to the audit log',
  ];
  never.forEach((t, i) => {
    const x = M + (i % 2) * 6.2;
    const y = 1.45 + Math.floor(i / 2) * 0.72;
    s.addShape(pres.ShapeType.ellipse, {
      x, y: y + 0.07, w: 0.34, h: 0.34,
      fill: { color: THEME.colors.accent3 },
      line: { color: THEME.colors.accent3, width: 0 },
      objectName: `never-${i}`,
    });
    s.addText('\u2715', {
      x, y: y + 0.07, w: 0.34, h: 0.34,
      fontSize: 13, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle',
      margin: 0, isTextBox: true,
    });
    s.addText(t, {
      x: x + 0.48, y, w: 5.4, h: 0.48,
      fontSize: 14, color: 'FFFFFF', valign: 'middle', margin: 0, isTextBox: true,
    });
  });

  s.addShape(pres.ShapeType.roundRect, {
    x: M, y: 4.5, w: CONTENT_W, h: 1.9,
    rectRadius: 0.08,
    fill: { color: '16205A' }, line: { color: THEME.colors.accent1, width: 1.25 },
    objectName: 'proof',
  });
  s.addText('The proof is that you can remove it', {
    x: M + 0.35, y: 4.7, w: 11.5, h: 0.4,
    fontSize: 17, bold: true, color: THEME.colors.accent1, margin: 0, isTextBox: true,
  });
  s.addText(
    'Set AI_PROVIDER=mock and the deterministic planner takes over: intent classification, entity binding and multi-step plan construction in ordinary TypeScript. Every demo scenario still works, which is exactly why the deployed application runs without a model at all. The model is an input to one stage, not a dependency of the system.',
    {
      x: M + 0.35, y: 5.12, w: 11.5, h: 1.1,
      fontSize: 12.5, color: THEME.colors.lt2, valign: 'top',
      margin: 0, lineSpacingMultiple: 1.12, isTextBox: true,
    },
  );
  s.addNotes('This is the differentiator against "chatbot with database access" projects.');
}

// =========================================================== 05 IMPACT ======

pres.addSection({ title: '05 Impact & Demo Summary' });

{
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: '05 Impact & Demo Summary' });
  s.addText('Impact and differentiators', { placeholder: 'title' });

  const impact = [
    ['Efficiency', 'A five-screen investigation becomes one sentence, and the console navigates to the evidence itself.', THEME.colors.accent1],
    ['Policy held automatically', 'Refund ceilings and approval routing are enforced by the engine, so an operator cannot act outside policy even by accident.', THEME.colors.accent4],
    ['Provable history', 'Compliance gets a hash-chained record of every decision, execution and verification, checkable in one click.', THEME.colors.accent5],
    ['Scales by registration', 'A new capability is one action definition: schemas, permissions, verification and compensation declared in one place.', THEME.colors.accent2],
  ];
  impact.forEach((im, i) => {
    numberedCard(s, {
      n: i + 1,
      x: M + (i % 2) * 6.17,
      y: 1.3 + Math.floor(i / 2) * 1.75,
      w: 5.97, h: 1.58,
      heading: im[0],
      lines: [im[1]],
      fill: THEME.colors.lt2,
      accent: im[2],
    });
  });

  s.addText('Key differentiators', {
    x: M, y: 4.95, w: CONTENT_W, h: 0.38,
    fontSize: 16, bold: true, color: THEME.colors.dk2, margin: 0, isTextBox: true,
  });
  bullets(s, [
    'The model proposes; it never acts. Plan-as-data means the blast radius of a bad generation is a rejected plan.',
    'Permission is checked twice — at planning time, and again with the fully resolved arguments immediately before execution.',
    'The system verifies its own work by re-reading the database instead of trusting what an action returned.',
    'Failure has a ladder, not an exception: retry, repair, re-plan, ask, escalate, compensate, abort — and financial writes are never blindly retried.',
  ], { x: M, y: 5.38, w: CONTENT_W, h: 1.6, fontSize: 12.5, paraSpaceAfter: 5 });

  s.addNotes('Lead with the second and third bullets if the jury is technical.');
}

{
  const s = pres.addSlide({ masterName: 'CONTENT_DARK', sectionTitle: '05 Impact & Demo Summary' });
  s.addText('Demo flow: what the jury should watch for', { placeholder: 'title' });

  const flow = [
    ['Sign in as SupportAgent', 'Refund ceiling \u20B95,000. Note that Analytics and Audit log are missing from the sidebar.'],
    ['Ctrl+K: "Refund 12400 rupees on order #4471"', 'The plan appears before anything runs: two steps, side effects labelled, step 2 marked NEEDS APPROVAL with the ceiling quoted.'],
    ['Run and request approval', 'Step 1 executes and reports two postconditions passing. Step 2 pauses and raises an approval request. No money moves.'],
    ['Open Workflows as the same agent', '"Waiting on Manager or Admin. You cannot approve a request you raised."'],
    ['Sign in as Manager and approve', 'Approve and Reject now appear. Execution resumes from where it paused and the refund is verified against the database.'],
    ['Open Audit log and verify the chain', '"Intact — every link matches." Every step above is in the record, including the permission decision.'],
  ];
  flow.forEach((f, i) => {
    const y = 1.3 + i * 0.86;
    s.addShape(pres.ShapeType.ellipse, {
      x: M, y: y + 0.06, w: 0.42, h: 0.42,
      fill: { color: THEME.colors.accent1 },
      line: { color: THEME.colors.accent1, width: 0 },
      objectName: `flow-${i}`,
    });
    s.addText(String(i + 1), {
      x: M, y: y + 0.06, w: 0.42, h: 0.42,
      fontSize: 13, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle',
      margin: 0, isTextBox: true,
    });
    s.addText(f[0], {
      x: M + 0.6, y, w: 4.6, h: 0.54,
      fontSize: 13, bold: true, color: 'FFFFFF', valign: 'middle', margin: 0, isTextBox: true,
    });
    s.addText(f[1], {
      x: M + 5.3, y, w: 6.8, h: 0.68,
      fontSize: 11.5, color: THEME.colors.lt2, valign: 'middle',
      margin: 0, lineSpacingMultiple: 1.06, isTextBox: true,
    });
  });

  s.addText('Live: intentos-8zdk.onrender.com    \u2022    Code: github.com/Justcode790/WebIntentOS    \u2022    Demo password: demo1234', {
    x: M, y: 6.6, w: CONTENT_W, h: 0.42,
    fontSize: 12, bold: true, color: THEME.colors.accent1, align: 'center',
    margin: 0, isTextBox: true,
  });
  s.addNotes(
    'The free Render tier sleeps after 15 minutes idle, so load the page once a minute before presenting. ' +
      'The whole flow takes about three minutes.',
  );
}

// ------------------------------------------------------------- write -------

pres
  .writeFile({ fileName: 'IntentOS-SNH26.pptx' })
  .then((f) => console.log('wrote', f))
  .catch((e) => {
    console.error('FAILED', e);
    process.exit(1);
  });
