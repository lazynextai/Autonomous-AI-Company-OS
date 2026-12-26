// A studio project contains invented copy and settings. It never contains a
// credential, executable source, approval, job id or remote action.
export const palettes = {
  ocean: { ink: "#112645", accent: "#0057c7", mist: "#e3f2ff", light: "#85d7ff", label: "Ocean" },
  meadow: { ink: "#12382e", accent: "#096448", mist: "#d9f5df", light: "#92edb7", label: "Meadow" },
  clay: { ink: "#3c203d", accent: "#a42e19", mist: "#ffead9", light: "#ffb47e", label: "Sunset" },
};
export type Palette = keyof typeof palettes;
export const goals = {
  offer: { label: "Service", action: "See the offer", prompt: "What would the team deliver?" },
  event: { label: "Event", action: "Preview the session", prompt: "What will we do together?" },
  launch: { label: "Product", action: "See how it works", prompt: "How would it work?" },
};
export type Kind = keyof typeof goals;
export type Draft = {
  brand: string;
  brief: string;
  audience: string;
  headline: string;
  detail: string;
  next: string;
  kind: Kind;
  palette: Palette;
  daily: number;
  days: number;
};
export const example: Draft = {
  brand: "Field Notes",
  kind: "event",
  palette: "ocean",
  audience: "first-time gardeners",
  brief: "Prepare a planting workshop with a short invitation and a page for beginners.",
  headline: "Grow a kitchen garden in one small pot.",
  detail: "Learn how to choose a container, plant basil and make a watering plan that fits your week.",
  next: "Bring a clean pot to the workshop. We’ll start by checking its drainage.",
  daily: 1800,
  days: 5,
};
export const samples: Record<Kind, Draft> = {
  event: example,
  offer: {
    ...example,
    brand: "Paper & Pine",
    kind: "offer",
    audience: "independent bookshops",
    palette: "meadow",
    brief: "Show how a small bookshop could check its newsletter signup after a repair.",
    headline: "Where did the signup go?",
    detail:
      "Follow a test signup from the page to the list. Compare the address before you hand over a repair.",
    next: "Choose a private practice page and agree on what a correct record looks like.",
  },
  launch: {
    ...example,
    brand: "Orbit",
    kind: "launch",
    palette: "clay",
    audience: "small design teams",
    brief: "Introduce a small desk organizer to a design studio and draft a launch note.",
    headline: "Keep the desk clear for your next idea.",
    detail: "Move your pens and cables into one low tray. Change the dividers as the work changes.",
    next: "Measure the space beside your keyboard. Sketch a layout that would work for you.",
  },
};

export const money = (cents: number) => "$" + (cents / 100).toFixed(2);
export const integer = (n: unknown, max: number, min = 0): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
export function cents(s: string) {
  const m = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(s.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0")) : -1;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export const clean = (v: unknown, min: number, max: number): v is string =>
  typeof v === "string" &&
  v.trim().length >= min &&
  v.length <= max &&
  !/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]|https?:\/\/|www\.|@|(?:password|api[_ -]?key|secret|token)\s*[:=]|bearer\s+\S+|-----BEGIN|\b(?:\d[ -]?){13,19}\b/i.test(
    v,
  );

export function validDraft(d: unknown): d is Draft {
  if (!isRecord(d) || Object.keys(d).sort().join() !== Object.keys(example).sort().join()) return false;
  return (
    clean(d.brand, 2, 32) &&
    clean(d.brief, 12, 420) &&
    clean(d.audience, 3, 70) &&
    clean(d.headline, 5, 86) &&
    clean(d.detail, 12, 280) &&
    clean(d.next, 10, 200) &&
    ![d.brand, d.headline, d.audience].some((x) => x.includes("\n")) &&
    typeof d.kind === "string" &&
    Object.hasOwn(goals, d.kind) &&
    typeof d.palette === "string" &&
    Object.hasOwn(palettes, d.palette) &&
    integer(d.daily, 10000000, 0) &&
    integer(d.days, 90, 1)
  );
}
// Reopening a file cannot schedule work, start recording or retain a review.
export type CopyKey = "Email" | "Social" | "Support";
export const contactStates = ["New", "Already answered", "Opted out", "Bounced", "Reported spam"] as const;
export const channels = ["Email", "Direct message", "Comment"] as const;
export type Enquiry = {
  channel: (typeof channels)[number];
  status: (typeof contactStates)[number];
  received: number;
  prompt: string;
  reply: string;
};
export type Inbox = { keyword: string; greeting: string; messages: Enquiry[] };
export type Edition = { draft: Draft; edits: Partial<Record<CopyKey, string>>; rows: Spend[]; inbox?: Inbox };

export function validInbox(v: unknown): v is Inbox {
  return (
    isRecord(v) &&
    Object.keys(v).sort().join() === "greeting,keyword,messages" &&
    typeof v.keyword === "string" &&
    /^[a-zA-Z0-9]{2,20}$/.test(v.keyword) &&
    clean(v.greeting, 2, 90) &&
    Array.isArray(v.messages) &&
    v.messages.length <= 16 &&
    v.messages.every(
      (m) =>
        isRecord(m) &&
        Object.keys(m).sort().join() === "channel,prompt,received,reply,status" &&
        channels.some((c) => c === m.channel) &&
        contactStates.some((x) => x === m.status) &&
        integer(m.received, 8640000000000000) &&
        clean(m.prompt, 2, 240) &&
        (m.reply === "" || clean(m.reply, 3, 1200)),
    )
  );
}
export function empty(draft: Draft): Edition {
  return { draft, edits: {}, rows: [] };
}
export function validEdition(input: unknown): input is Edition {
  if (
    !isRecord(input) ||
    !(
      Object.keys(input).sort().join() === "draft,edits,rows" ||
      (Object.keys(input).sort().join() === "draft,edits,inbox,rows" && validInbox(input.inbox))
    ) ||
    !validDraft(input.draft) ||
    !isRecord(input.edits) ||
    !Array.isArray(input.rows) ||
    input.rows.length > 180 ||
    input.rows.some(
      (x) => !isRecord(x) || Object.keys(x).sort().join() !== "amount,channel,day,orders,visits",
    )
  )
    return false;
  if (
    Object.entries(input.edits).some(
      ([key, v]) => !["Email", "Social", "Support"].includes(key) || !clean(v, 5, 3500),
    )
  )
    return false;
  try {
    campaign(input.draft, input.rows);
  } catch {
    return false;
  }
  return true;
}
export function projectFile(revisions: Edition[]) {
  if (!revisions.length || revisions.length > 30 || !revisions.every(validEdition))
    throw Error("Check the saved drafts.");
  const text = JSON.stringify({ format: "ln-studio/1", revisions });
  if (new TextEncoder().encode(text).length > 5400000)
    throw Error("Your project is too large for a single file.");
  return text;
}
export function readProject(text: string): Edition[] {
  if (text.length > 5400000) throw Error();
  const file: unknown = JSON.parse(text);
  if (
    !isRecord(file) ||
    Object.keys(file).sort().join() !== "format,revisions" ||
    file.format !== "ln-studio/1" ||
    !Array.isArray(file.revisions)
  )
    throw Error();
  projectFile(file.revisions);
  return file.revisions;
}

export const deliverables = ["Page", "Email", "Social", "Support", "Budget", "Review"] as const;
export type Work = (typeof deliverables)[number];
export function prepare(d: Draft, work: Work): string {
  if (!validDraft(d))
    throw Error("Review all fields and use invented text without links, long numbers or contact details.");
  switch (work) {
    case "Page":
      return [d.brand, d.headline, d.detail, goals[d.kind].action, d.next].join("\n\n");
    case "Email":
      return [d.headline, "Hello,", "A note for " + d.audience + ".", d.detail, d.next, d.brand].join("\n\n");
    case "Social":
      return [d.headline, d.detail, d.next].join(" ");
    case "Support":
      return [
        "Thanks for asking about " + d.brand + ".",
        d.detail,
        d.next,
        "What would you like to check before you decide?",
      ].join("\n\n");
    case "Budget":
      return [
        money(d.daily) + " daily for " + d.days + " days.",
        money(d.daily * d.days) + " total limit.",
        "Stop on a missing cost or if either limit would be exceeded. No advertising is active.",
      ].join("\n");
    case "Review":
      return [
        "Maker — compare the page and the invitation with the brief.",
        "Separate reviewer — try the action with a keyboard and compare the destination.",
        "Owner — review the total cost and permissions before making a decision.",
        "No account, delivery or approval is created by this exercise.",
      ].join("\n");
  }
}
export function workspaceBrief(d: Draft) {
  const request = [d.brief, "Draft for " + d.audience + ".", prepare(d, "Page")].join("\n\n");
  return JSON.stringify(
    {
      format: "ln-studio-request/1",
      brief: { kind: "change", title: "Practice · " + d.brand, request, success: prepare(d, "Review") },
    },
    null,
    2,
  );
}

export function handover(d: Draft, version: number, outputs: Partial<Record<Work, string>>) {
  return [
    "INTERNAL DRAFT · " + d.brand + " · Version " + version,
    d.brief,
    "No customer, sale, message, publication or approval is represented.",
    ...deliverables.map((k) => k.toUpperCase() + "\n" + (outputs[k] || "Unfinished")),
    "What did you check? What needs to change? Keep the original and reply with this version number.",
  ].join("\n\n");
}

const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export function pageFile(d: Draft) {
  if (!validDraft(d)) throw Error("Review the page fields.");
  const { ink, accent, mist, light } = palettes[d.palette];
  // Export only a fixed, offline layout. No form action, analytics, remote
  // resource, script, imported markup or arbitrary CSS.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(d.brand)} · Private draft</title>
<style>
*{box-sizing:border-box}body{margin:0;background:${mist};color:${ink};font:1rem/1.55 system-ui;overflow-wrap:anywhere}
main{max-width:68rem;margin:auto;padding:clamp(1.4rem,5vw,4.4rem)}header,footer{display:flex;flex-wrap:wrap;justify-content:space-between;gap:1em}
header{font-weight:700;border-bottom:1px solid;padding-bottom:1.2rem}section{position:relative;isolation:isolate;padding-block:clamp(3rem,9vw,8rem)}
section:before{content:"";position:absolute;right:4%;top:20%;width:26%;aspect-ratio:1;border-radius:100% 15% 100% 15%;transform:rotate(18deg);box-shadow:1em -1em 0 -3px ${light};background:${light};opacity:.62;z-index:-1}
h1{font-size:clamp(2.45rem,7vw,5rem);line-height:1.06;letter-spacing:-.045em;max-width:17ch;margin:.3em 0}
p{font-size:clamp(1.1rem,2vw,1.35rem);max-width:46ch;white-space:pre-line}
details{margin-top:2rem}summary{font-weight:700;cursor:pointer;width:fit-content;max-width:100%;padding:.9rem 1.45rem;border-radius:3rem;background:${accent};color:white}summary:focus-visible{outline:3px solid ${ink};outline-offset:5px}
footer{font-size:.9rem}</style></head>
<body><main><header><span>${escape(d.brand)}</span><span>Private draft</span></header>
<section><strong>For ${escape(d.audience)}</strong><h1>${escape(d.headline)}</h1>
<p>${escape(d.detail)}</p>
<details><summary>${goals[d.kind].action}</summary><h2>${goals[d.kind].prompt}</h2><p>${escape(d.next)}</p></details>
</section><footer>No information is collected. This example cannot place an order.</footer></main></body></html>`;
}

export type Spend = {
  day: number;
  amount: number;
  visits: number;
  orders: number;
  channel: "Search" | "Social";
};
export function campaign(d: Draft, rows: Spend[]) {
  if (!validDraft(d) || rows.length > 180) throw Error("Check the plan. It can hold up to 180 entries.");
  const perDay = new Map<number, number>();
  let total = 0,
    visits = 0,
    orders = 0;
  for (const row of rows) {
    if (
      !integer(row.day, d.days, 1) ||
      !integer(row.amount, 10000000) ||
      !integer(row.visits, 10000000) ||
      !integer(row.orders, row.visits) ||
      !["Social", "Search"].includes(row.channel)
    )
      throw Error("Check day, costs, visits and orders. Use whole counts and enter every cost.");
    const next = (perDay.get(row.day) || 0) + row.amount;
    if (next > d.daily)
      throw Error(
        "That would exceed the shared daily limit by " + money(next - d.daily) + ". The row was not added.",
      );
    perDay.set(row.day, next);
    total += row.amount;
    visits += row.visits;
    orders += row.orders;
  }
  return {
    total,
    remaining: d.days * d.daily - total,
    visits,
    orders,
    conversion: visits ? ((orders / visits) * 100).toFixed(1) + "%" : "Unknown",
    cost: orders ? money(Math.round(total / orders)) : "Unknown",
  };
}

type Totals = { jobs: number; minutes: number; cents: number };
export type CompanyFigures = Totals & { stages: Record<string, number>; totals: Record<string, Totals> };
const blankTotals = (): Totals => ({ jobs: 0, cents: 0, minutes: 0 });
export const stepNames = [
  "inbox",
  "planning",
  "clarify",
  "work",
  "review",
  "approved",
  "shared",
  "accepted",
  "cancelled",
];
export async function companyFigures(text: string): Promise<CompanyFigures> {
  if (text.length > 10000000) throw Error();
  const input: unknown = JSON.parse(text);
  if (
    !isRecord(input) ||
    !isRecord(input.archive) ||
    input.archive.format !== "lazynext-company/1" ||
    !Array.isArray(input.archive.records) ||
    input.archive.records.length > 50 ||
    !isRecord(input.archive.space)
  )
    throw Error();
  const sum = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input.archive)));
  if (Array.from(new Uint8Array(sum), (x) => x.toString(16).padStart(2, "0")).join("") !== input.checksum)
    throw Error();
  const result: CompanyFigures = { ...blankTotals(), stages: {}, totals: {} };
  const seen = new Set();
  for (const job of input.archive.records) {
    if (
      !isRecord(job) ||
      typeof job.id !== "string" ||
      !/^LN-[0-9a-f]{32}$/.test(job.id) ||
      seen.has(job.id) ||
      typeof job.stage !== "string" ||
      !stepNames.includes(job.stage) ||
      !integer(job.minutes, 1000000000) ||
      !integer(job.cents, 1000000000)
    )
      throw Error();
    seen.add(job.id);
    const g = (result.totals[job.stage] ??= blankTotals());
    for (const item of [result, g]) {
      item.jobs++;
      item.minutes += job.minutes;
      item.cents += job.cents;
    }
    result.stages[job.stage] = (result.stages[job.stage] || 0) + 1;
  }
  return result;
}

// Resolve a plain-language question against fixed, checked aggregates. Never
// compose a SQL statement or pass imported company records to the model.
export function answerCompany(stats: CompanyFigures, question: string) {
  const q = question.trim().toLowerCase();
  const unknown =
    "Try a job count, minutes or cost. You can name one stage, such as review. This file has no sales or payment information.";
  if (
    !q ||
    q.length > 140 ||
    /\b(revenue|sales|user|users|profit|income|payment|payments|refund|yesterday|today|month|week|last|when|before|after|why|who|which|share of|except|exclude|excluding|not|without|percent|rate)\b|[$%<>]|\d/.test(
      q,
    )
  )
    return unknown;
  const stages = stepNames.filter((x) => q.split(/[^a-z]+/).includes(x));
  if (/\b(finished|complete|completed)\b/.test(q) && !stages.includes("accepted")) stages.push("accepted");
  if (/\b(acceptance)\b/.test(q) && !stages.includes("shared")) stages.push("shared");
  const open = /\b(active|open|outstanding)\b/.test(q);
  if (stages.length + Number(open) > 1) return "Choose one stage at a time or ask about all open jobs.";
  if (
    !/\b(jobs?|tasks?|requests?|cases?|many|number|count|minutes?|hours?|time|long|average|costs?|expenses|spent|spend|total)\b/.test(
      q,
    )
  )
    return unknown;
  if (
    /\b(tasks?|customers?|signups?|invoices?|fees?|daily|median|maximum|minimum|top|most|least|highest|lowest|overdue)\b/.test(
      q,
    )
  )
    return unknown;
  const show = open
    ? stepNames.filter((s) => s !== "accepted" && s !== "cancelled")
    : stages.length
      ? stages
      : stepNames;
  const result = blankTotals();
  for (const key of show) {
    const row = stats.totals[key];
    if (row) {
      result.jobs += row.jobs;
      result.minutes += row.minutes;
      result.cents += row.cents;
    }
  }
  const scope = open
    ? "Open jobs (excludes accepted and cancelled)"
    : stages[0]
      ? "Stage · " + stages[0]
      : "All jobs (includes cancelled)";
  const summary = [
    scope,
    result.jobs + (result.jobs === 1 ? " job" : " jobs"),
    result.minutes + " minutes",
    money(result.cents) + " recorded cost",
  ];
  if (result.jobs)
    summary.push(
      "Per job on average · " +
        (result.minutes / result.jobs).toFixed(1) +
        " minutes and " +
        money(Math.round(result.cents / result.jobs)),
    );
  return summary.join(" / ") + ".";
}
export function figuresFile(s: CompanyFigures) {
  return (
    [
      "Stage,Jobs,Minutes,Cost in USD",
      ...stepNames.map((key) => {
        const row = s.totals[key] || blankTotals();
        return [key, row.jobs, row.minutes, (row.cents / 100).toFixed(2)].join(",");
      }),
    ].join("\r\n") + "\r\n"
  );
}

export function briefing(edition: Edition) {
  const { draft: d, rows } = edition;
  const report = campaign(d, rows);
  const channel = (name: Spend["channel"]) => {
    const list = rows.filter((x) => x.channel === name);
    const x = campaign(d, list);
    return [
      name + " · " + list.length + " entries",
      money(x.total) + " used",
      x.visits + " visits",
      x.orders + " orders",
      "Conversion " + x.conversion,
      "Per order " + x.cost,
    ].join("  /  ");
  };
  return [
    prepare(d, "Budget"),
    channel("Search"),
    channel("Social"),
    "Combined exercise · " + money(report.total) + " used · " + money(report.remaining) + " available.",
    report.orders
      ? "Check the order records before comparing these costs."
      : "No orders recorded. Cost per order remains unknown.",
  ].join("\n\n");
}

export function buildAll(e: Edition): Record<Work, string> {
  if (!validEdition(e)) throw Error("Check the example and its budget first.");
  const make = (w: CopyKey) => e.edits[w] || prepare(e.draft, w);
  return {
    Page: prepare(e.draft, "Page"),
    Email: make("Email"),
    Social: make("Social"),
    Support: make("Support"),
    Budget: briefing(e),
    Review: prepare(e.draft, "Review"),
  };
}

export function changes(old: Edition, next: Edition) {
  return [
    ...Object.keys(example).filter((k) => old.draft[k as keyof Draft] !== next.draft[k as keyof Draft]),
    ...(["Email", "Social", "Support"] as const).filter((k) => old.edits[k] !== next.edits[k]),
    ...(JSON.stringify(old.rows) !== JSON.stringify(next.rows) ? ["campaign log"] : []),
    ...(JSON.stringify(old.inbox) !== JSON.stringify(next.inbox) ? ["reply drafts"] : []),
  ];
}

export type Reference = { title: string; url: string; snippet: string };
export function references(obj: unknown) {
  const list: Reference[] = [];
  if (!isRecord(obj) || !Array.isArray(obj.results)) return list;
  for (const hit of obj.results.slice(0, 8)) {
    if (
      !isRecord(hit) ||
      typeof hit.title !== "string" ||
      typeof hit.snippet !== "string" ||
      typeof hit.url !== "string" ||
      hit.url.length > 1800
    )
      continue;
    try {
      const u = new URL(hit.url);
      if (
        u.protocol !== "https:" ||
        u.port ||
        u.username ||
        u.password ||
        !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) ||
        /\.(?:internal|localhost|local)$/.test(u.hostname) ||
        list.some((x) => x.url === u.href)
      )
        continue;
      list.push({ title: hit.title.slice(0, 160), url: u.href, snippet: hit.snippet.slice(0, 450) });
    } catch {
      /* Drop invalid links from the provider. */
    }
  }
  return list;
}
