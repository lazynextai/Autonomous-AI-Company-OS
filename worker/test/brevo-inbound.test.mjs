// Brevo inbound-parse → tickets regressions. The decision logic is what keeps
// the ack loop bounded: a subject carrying [#id] threads onto that ticket and
// earns NO ack, so a reply-to-ack can never spawn an ack-of-ack. Auto-generated
// mail is skipped before it can open tickets. Functions are lifted out of
// src/services.ts and transpiled, so the test cannot drift from the impl.
//
// Since 2026-11-30 the sender is authenticated too (see the block comment above
// InboundAuth in src/services.ts): unauthenticated mail is still TICKETED — it
// is annotated `[unauthenticated-sender] …`, floored to low priority, and gets
// NO ack, because auto-replying to a `From:` we could not verify is how a
// forged address turns the mailbox into a backscatter amplifier.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import ts from "typescript";
import { loadModule, fakeCtx, fakeDb, fakeKv, readJson } from "./helpers/lift.mjs";
import { capabilityOf } from "./helpers/caps.mjs";
import { copygate } from "./helpers/copygate.mjs";
import { brief } from "./helpers/brief.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(HERE, "..", "src", "services.ts"), "utf8");

const lift = (name) => {
  const m = src.match(new RegExp(`export function ${name}[\\s\\S]*?\\n}`));
  assert.ok(m, `${name} not found in src/services.ts`);
  return m[0];
};
// authVerdict is a module-private helper — lift it without the export prefix.
const liftAny = (name) => {
  const m = src.match(new RegExp(`(?:export )?function ${name}[\\s\\S]*?\\n}`));
  assert.ok(m, `${name} not found in src/services.ts`);
  return m[0].replace(/^export /, "");
};
// parseInboundItem now calls inboundSenderAuth, which calls authVerdict, so the
// bundle must carry all of them; ts.transpileModule erases the type annotations.
const js = ts.transpileModule(
  liftAny("authVerdict") + "\n"
    + liftAny("inboundSenderAuth") + "\n"
    + liftAny("inboundAuthMarker") + "\n"
    + liftAny("normalizeInboundHeaders") + "\n"
    + liftAny("parseInboundItem") + "\n"
    + liftAny("classifyInbound"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const {
  authVerdict, inboundSenderAuth, inboundAuthMarker, normalizeInboundHeaders,
  parseInboundItem, classifyInbound,
} = new Function(`${js}; return { authVerdict, inboundSenderAuth, inboundAuthMarker, normalizeInboundHeaders, parseInboundItem, classifyInbound };`)();

// A realistic authenticated header block. Brevo's documented payload hands us
// the message's complete header set, so a genuine customer mail from a domain
// that publishes DMARC arrives exactly like this.
const AUTHENTICATED = {
  "Authentication-Results": "mx.sendinblue.com; dkim=pass header.d=example.com; spf=pass smtp.mailfrom=example.com; dmarc=pass header.from=example.com",
};

const item = (over = {}) => ({
  MessageId: "<abc@brevo>",
  From: { Address: "User@Example.com", Name: "User" },
  Subject: "Login is broken",
  ExtractedMarkdownMessage: "the button 404s",
  SpamScore: 0,
  Headers: AUTHENTICATED,
  ...over,
});

test("new mail classifies as a fresh ticket at normal priority", () => {
  const p = parseInboundItem(item());
  assert.equal(p.from, "user@example.com");
  assert.equal(p.subject, "Login is broken");
  assert.equal(p.body, "the button 404s");
  assert.equal(p.auth.authenticated, true);
  assert.deepEqual(classifyInbound(p), { action: "ticket", priority: "normal" });
});

test("subject carrying [#id] threads — never a new ticket, never an ack", () => {
  const p = parseInboundItem(item({ Subject: "Re: Login is broken [#42]" }));
  assert.equal(p.ticketRef, 42);
  assert.equal(classifyInbound(p).action, "thread");
});

test("auto-submitted / mailer-daemon mail is skipped before ticketing", () => {
  const daemon = parseInboundItem(item({ From: { Address: "mailer-daemon@x.com" } }));
  assert.equal(classifyInbound(daemon).action, "skip");
  const auto = parseInboundItem(item({ Headers: { "Auto-Submitted": "auto-replied" } }));
  assert.equal(classifyInbound(auto).action, "skip");
  const legit = parseInboundItem(item({ Headers: { "Auto-Submitted": "no" } }));
  assert.equal(classifyInbound(legit).action, "ticket");
});

test("high spam score still tickets but at low priority", () => {
  const p = parseInboundItem(item({ SpamScore: 6.5 }));
  assert.deepEqual(classifyInbound(p), { action: "ticket", priority: "low" });
});

test("html-only body falls back to stripped markup; no sender skips", () => {
  const p = parseInboundItem(item({ ExtractedMarkdownMessage: "", RawHtmlBody: "<p>hi <b>there</b></p>" }));
  assert.equal(p.body, "hi there");
  assert.equal(classifyInbound(parseInboundItem(item({ From: {} }))).action, "skip");
});

// --- sender authentication -------------------------------------------------

test("dmarc=pass authenticates; a marker-free body and no priority change", () => {
  const a = inboundSenderAuth({ "authentication-results": [AUTHENTICATED["Authentication-Results"]] });
  assert.deepEqual(a, { spf: "pass", dkim: "pass", dmarc: "pass", present: true, authenticated: true });
  assert.equal(inboundAuthMarker(a), "");
});

test("spf+dkim without a DMARC record still authenticates (lenient on purpose)", () => {
  const a = inboundSenderAuth({
    "authentication-results": ["mx.brevo.com; dkim=pass header.d=customer.test; spf=pass smtp.mailfrom=customer.test"],
  });
  assert.equal(a.dmarc, "none");
  assert.equal(a.authenticated, true);
  assert.equal(inboundAuthMarker(a), "");
});

test("spf alone is NOT authentication — it never covers the From: header", () => {
  const a = inboundSenderAuth({ "authentication-results": ["mx; spf=pass smtp.mailfrom=evil.test"] });
  assert.equal(a.authenticated, false);
  assert.equal(inboundAuthMarker(a), "[unauthenticated-sender] spf=pass dkim=none dmarc=none");
});

test("failing verdicts are annotated verbatim, not dropped", () => {
  const a = inboundSenderAuth({
    "authentication-results": ["mx.sendinblue.com; dkim=fail; spf=fail smtp.mailfrom=spoofed.test; dmarc=fail header.from=example.com"],
  });
  assert.equal(a.authenticated, false);
  assert.equal(inboundAuthMarker(a), "[unauthenticated-sender] spf=fail dkim=fail dmarc=fail");
  const p = parseInboundItem(item({ Headers: { "Authentication-Results": "mx; dkim=fail; spf=fail; dmarc=fail" } }));
  assert.deepEqual(classifyInbound(p), { action: "ticket", priority: "low" });
});

test("a conflicting header set is never read as a pass", () => {
  // A forger can slip their own `dmarc=pass` next to the receiving MTA's real
  // verdict. Two different values for one mechanism = refuse to trust it — and
  // a pass smuggled in beside a real `fail` must not rescue authentication.
  const a = inboundSenderAuth({
    "authentication-results": ["mx; dkim=pass; spf=pass; dmarc=fail header.from=example.com"],
    "arc-authentication-results": ["i=1; mx; dmarc=pass header.from=example.com"],
  });
  assert.equal(a.dmarc, "conflicting");
  assert.equal(a.authenticated, false,
    "dmarc=fail beside dmarc=pass is unresolved, and unresolved is never a pass");
  assert.equal(inboundAuthMarker(a), "[unauthenticated-sender] spf=pass dkim=pass dmarc=conflicting");
});

test("a failing DMARC is not rescued by passing SPF+DKIM", () => {
  // This is the aligned-spoof signature: the attacker's mail passes SPF and
  // DKIM for THEIR domain while From: claims ours. DMARC reported, so the
  // no-DMARC fallback must not apply.
  const a = inboundSenderAuth({
    "authentication-results": ["mx; dkim=pass header.d=attacker.test; spf=pass smtp.mailfrom=attacker.test; dmarc=fail header.from=lazynext.com"],
  });
  assert.equal(a.authenticated, false);
  assert.equal(inboundAuthMarker(a), "[unauthenticated-sender] spf=pass dkim=pass dmarc=fail");
});

test("Received-SPF is the fallback when no Authentication-Results survived", () => {
  const a = inboundSenderAuth({ "received-spf": ["pass (spool5: domain of x designates 1.2.3.4 as permitted sender)"] });
  assert.equal(a.spf, "pass");
  assert.equal(a.present, true);
  // spf alone still does not authenticate — needs dkim or dmarc beside it.
  assert.equal(a.authenticated, false);
});

test("no auth headers at all says so, instead of printing three nones", () => {
  const a = inboundSenderAuth({ "auto-submitted": ["no"] });
  assert.deepEqual(a, { spf: "none", dkim: "none", dmarc: "none", present: false, authenticated: false });
  assert.equal(inboundAuthMarker(a), "[unauthenticated-sender] no-auth-headers-present");
});

test("Brevo's repeated-header form (string[]) keeps every value", () => {
  // Documented: `Headers` values are a string when the header appears once and
  // a string[] when it repeats. Flattening with String() would give "a, b".
  const p = parseInboundItem(item({
    Headers: {
      "Authentication-Results": [
        "mx.sendinblue.com; spf=pass smtp.mailfrom=example.com",
        "mx.sendinblue.com; dkim=pass header.d=example.com",
      ],
    },
  }));
  assert.equal(p.auth.spf, "pass");
  assert.equal(p.auth.dkim, "pass");
  assert.equal(p.auth.authenticated, true);
});

// --- Brevo's REAL shape: Headers as an ARRAY of full header lines -----------
// The doc's "string or []string" describes the array ELEMENTS. On the wire the
// container is an array of `"Name: value"` lines, and reading it with
// Object.entries() keyed them "0","1","2" — so `inboundSenderAuth` found no
// auth header and every inbound mail logged `no-auth-headers-present` while
// `dmarc=pass` sat unparsed in headers["0"]
// (docs/ops/inbound-ack-gap-2026-12-14.md).
const AUTH_LINES = [
  "Return-Path: <user@example.com>",
  "Received: from mx.example.com (mx.example.com [192.0.2.10]) by inbound1.sendinblue.com; Mon, 14 Dec 2026 09:00:00 +0000",
  "DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=example.com; s=sel; b=abc: def",
  "Authentication-Results: mx.sendinblue.com; dkim=pass header.d=example.com; spf=pass smtp.mailfrom=example.com; dmarc=pass header.from=example.com",
  "Received-SPF: pass (mx: domain of user@example.com designates 192.0.2.10 as permitted sender)",
];
const withLines = (lines) => item({ Headers: lines });

test("array-of-lines Headers: dmarc=pass authenticates (the regression this fixes)", () => {
  const p = parseInboundItem(withLines(AUTH_LINES));
  assert.equal(p.auth.dmarc, "pass");
  assert.equal(p.auth.authenticated, true);
  assert.equal(inboundAuthMarker(p.auth), "",
    "an array-of-lines payload carrying dmarc=pass must NEVER read no-auth-headers-present");
  assert.deepEqual(classifyInbound(p), { action: "ticket", priority: "normal" });
});

test("array-of-lines: spf+dkim with no DMARC verdict anywhere still authenticates", () => {
  const p = parseInboundItem(withLines([
    "Return-Path: <user@customer.test>",
    "Authentication-Results: mx.sendinblue.com; dkim=pass header.d=customer.test; spf=pass smtp.mailfrom=customer.test",
  ]));
  assert.equal(p.auth.dmarc, "none");
  assert.equal(p.auth.authenticated, true);
  assert.equal(inboundAuthMarker(p.auth), "");
});

test("array-of-lines: dmarc=fail beside passing spf+dkim is NOT authentication", () => {
  const p = parseInboundItem(withLines([
    "Authentication-Results: mx.sendinblue.com; dkim=pass header.d=attacker.test; spf=pass smtp.mailfrom=attacker.test; dmarc=fail header.from=lazynext.com",
  ]));
  assert.equal(p.auth.authenticated, false);
  assert.equal(inboundAuthMarker(p.auth),
    "[unauthenticated-sender] spf=pass dkim=pass dmarc=fail");
  assert.deepEqual(classifyInbound(p), { action: "ticket", priority: "low" });
});

test("array-of-lines with no auth headers at all says no-auth-headers-present", () => {
  const p = parseInboundItem(withLines([
    "Return-Path: <user@example.com>",
    "Received: from mx.example.com by inbound1.sendinblue.com; Mon, 14 Dec 2026 09:00:00 +0000",
    "Delivered-To: support@reply.lazynext.com",
  ]));
  assert.equal(p.auth.present, false);
  assert.equal(p.auth.authenticated, false);
  assert.equal(inboundAuthMarker(p.auth), "[unauthenticated-sender] no-auth-headers-present");
});

test("an embedded \": \" inside a value is not a separator — the line is kept whole", () => {
  // DKIM `b=` payloads and ARC chains carry ": " inside the VALUE. Splitting on
  // the last (or on every) separator would truncate the signature and, worse,
  // could drop the `dmarc=` token that decides the verdict.
  const dkim = "DKIM-Signature: v=1; a=rsa-sha256; d=example.com; s=sel; b=abc: def: ghi; bh=xyz: qrs";
  const map = normalizeInboundHeaders([dkim]);
  assert.deepEqual(map["dkim-signature"], [dkim.slice("DKIM-Signature: ".length)],
    "the value keeps every embedded \": \"");
  const p = parseInboundItem(withLines([
    dkim,
    "Authentication-Results: mx.sendinblue.com; dmarc=pass header.from=example.com; spf=pass; dkim=pass",
  ]));
  assert.equal(p.auth.authenticated, true, "the verdict resolves from the other header in the set");
  assert.equal(inboundAuthMarker(p.auth), "");
});

test("array-of-lines: a repeated header keeps every value, in arrival order", () => {
  const map = normalizeInboundHeaders([
    "Received: from a by b",
    "Received: from c by d",
    "Authentication-Results: mx; dmarc=pass header.from=example.com",
  ]);
  assert.deepEqual(map.received, ["from a by b", "from c by d"]);
  assert.deepEqual(map["authentication-results"], ["mx; dmarc=pass header.from=example.com"]);
});

test("normalizeInboundHeaders never throws on a shape it cannot read", () => {
  assert.deepEqual(normalizeInboundHeaders(undefined), {});
  assert.deepEqual(normalizeInboundHeaders(null), {});
  assert.deepEqual(normalizeInboundHeaders(7), {});
  assert.deepEqual(normalizeInboundHeaders("not-a-header-block"), {});
  assert.deepEqual(normalizeInboundHeaders([null, 3, "no separator here"]), {},
    "a line with no name separator names no header");
  assert.deepEqual(parseInboundItem(item({ Headers: undefined })).auth.authenticated, false);
});

test("the documented object shapes still authenticate (string and string[] values)", () => {
  const single = parseInboundItem(item({
    Headers: { "Authentication-Results": "mx; spf=pass; dkim=pass; dmarc=pass header.from=example.com" },
  }));
  assert.equal(single.auth.authenticated, true);
  const repeated = parseInboundItem(item({
    Headers: {
      "Authentication-Results": [
        "mx.sendinblue.com; spf=pass smtp.mailfrom=example.com",
        "mx.sendinblue.com; dkim=pass header.d=example.com",
      ],
    },
  }));
  assert.equal(repeated.auth.spf, "pass");
  assert.equal(repeated.auth.dkim, "pass");
  assert.equal(repeated.auth.authenticated, true);
});

// --- handler behaviour -----------------------------------------------------
// The no-ack contract is the one that protects real people, so assert it
// against the SHIPPED handler, not against the classifier.
const jsonFn = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

const services = (over = {}) => loadModule("services.ts", {
  json: jsonFn,
  authorize: async () => ({ key: { id: 1, scopes: "read,write" } }),
  touchKey: () => {},
  listAll: async () => [],
  publishToBus: async () => 1,
  recordLeadEvidence: async () => jsonFn({}),
  listLeadEvidence: async () => jsonFn({}),
  evidenceSummary: async () => jsonFn({}),
  evidenceCorroborations: async () => jsonFn({}),
  outboundDecision: async () => ({ allow: true, stats: {} }),
  noteBreakerTrip: async () => {},
  recordDispatchAudit: async () => {},
  decisionGate: async () => ({ blocked: false }),
  openDispatchDecision: async () => ({ id: 1, authority: "approval" }),
  closeDispatchDecision: async () => {},
  recordDispatchLedger: async () => {},
  estimateCostCents: () => 0,
  capabilityOf,
  capabilityReport: () => ({}),
  breakerAdmin: async () => jsonFn({}),
  puppeteer: {},
  lintCopy: copygate.lintCopy,
  blockingFindings: copygate.blockingFindings,
  describeCopyFindings: copygate.describeCopyFindings,
  normalizeBrief: brief.normalizeBrief,
  canonicalBrief: brief.canonicalBrief,
  hashBrief: brief.hashBrief,
  parseStoredBrief: brief.parseStoredBrief,
  ...over,
}, ["handleBrevoInbound"]);

const SECRET = "s3cret";

// A stateful stand-in for the `support_tickets` table, so the no-ref threading
// fallback is exercised against a real set of rows instead of a fixed answer.
// Its sender lookup mirrors the shipped SQL (newest open/pending ticket from
// that exact address, inside the bound the handler binds), and the tests ALSO
// assert the SQL text — a fake that quietly disagreed with the query would
// otherwise let a broken window pass here.
//
// `permissive` (on only for an EMPTY store, i.e. the pre-fallback tests that
// never seeded rows and whose ids — 42, 123, 26153 — were never real) answers
// "that ticket exists" for any id, exactly like the old stub did. A store with
// rows is strict, so a test can prove that a deleted ticket mints a new one.
function ticketStore(rows = [], opts = {}) {
  let nextId = rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  const now = () => new Date().toISOString();
  return {
    rows,
    permissive: opts.permissive ?? rows.length === 0,
    // An empty store answers a new-ticket insert with 77, the id the
    // pre-fallback fixtures were written against; a seeded store numbers its
    // own rows. The row is stored either way.
    insertId: opts.insertId ?? (rows.length === 0 ? 77 : undefined),
    inserted: [],
    appended: [],
    insert({ subject, email, body, priority }) {
      const row = {
        id: nextId++, subject, email, body, priority, status: "open", updated_at: now(),
      };
      this.rows.push(row);
      this.inserted.push(row);
      // A test that pins the id the insert reports (the pre-fallback fixtures
      // expect 77) can say so; the row above still lands in the store.
      return this.insertId ?? row.id;
    },
    append(id, body, priority) {
      const r = this.rows.find((x) => x.id === id);
      if (!r) return this.permissive;
      r.body = `${r.body}\n\n--- reply ... ---\n${body}`;
      r.status = "open";
      if (priority === "low") r.priority = "low";
      r.updated_at = now();
      this.appended.push(id);
      return true;
    },
    byId(id) {
      const r = this.rows.find((x) => x.id === id)
        // An insert whose reported id is pinned (77) — treat it as existing.
        ?? (id === this.insertId && this.inserted.length ? { id } : null);
      return r ?? (this.permissive ? { id } : null);
    },
    // params[0] = the address, params[1] = "-<N> days".
    findRecent(address, modifier) {
      const days = Math.abs(Number(String(modifier).replace(/[^\d.]/g, ""))) || 0;
      const cutoff = Date.now() - days * 86400000;
      const want = String(address ?? "").trim().toLowerCase();
      return this.rows
        .filter((r) => String(r.email ?? "").trim().toLowerCase() === want)
        .filter((r) => r.status === "open" || r.status === "pending")
        .filter((r) => Date.parse(r.updated_at) >= cutoff)
        .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || b.id - a.id)[0] ?? null;
    },
  };
}

// Runs one payload through the real handler with a recording transport, so we
// can prove exactly which writes and which sends happened. `publishToBus` is
// recorded too: a skip must be observable on `support.inbound.skipped`.
async function runInbound(payload, opts = {}) {
  const calls = [];
  const store = opts.tickets ?? ticketStore();
  const db = fakeDb([
    {
      // The no-ref fallback's lookup — registered first because its statement
      // also starts with `SELECT id FROM support_tickets`.
      match: /support_tickets\s+WHERE\s+lower\(trim\(email\)\)/,
      handle: (sql, params) => store.findRecent(params[0], params[1]),
    },
    {
      match: "INSERT INTO support_tickets",
      handle: (sql, params) => {
        const id = store.insert({
          subject: params[0], email: params[1], body: params[2], priority: params[3],
        });
        return { success: true, meta: { changes: 1, last_row_id: id }, params };
      },
    },
    {
      match: /support_tickets\s+WHERE\s+id\s*=\s*\?/,
      handle: (sql, params) => store.byId(params[0]),
    },
    {
      match: /^UPDATE support_tickets SET body/,
      handle: (sql, params) => ({ success: store.append(params[2], params[0], params[1]) }),
    },
  ]);
  const kv = fakeKv({
    "brevo:webhook_secret": SECRET, "conn:brevo": "support@lazynext.com:fake-key",
    ...(opts.kv ?? {}),
  });
  const sends = [];
  const bus = [];
  const logs = [];
  const realFetch = globalThis.fetch;
  const realLog = console.log;
  globalThis.fetch = async (url, init) => {
    sends.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ messageId: "<sent@brevo>" }), {
      status: 201, headers: { "content-type": "application/json" },
    });
  };
  console.log = (...a) => { logs.push(a.map(String).join(" ")); };
  try {
    const { handleBrevoInbound } = services({ publishToBus: async (_env, _ctx, channel, body) => { bus.push({ channel, body: JSON.parse(body) }); return 1; } });
    const req = new Request(`https://ai-company.lazynext.com/api/v1/brevo/inbound/${SECRET}`, {
      method: "POST", body: JSON.stringify(payload),
    });
    const res = await handleBrevoInbound(req, { DB: db, EPHEMERAL: kv }, fakeCtx(), `/api/v1/brevo/inbound/${SECRET}`);
    return { status: res.status, body: await readJson(res), db, sends, bus, logs, kv, store };
  } finally {
    globalThis.fetch = realFetch;
    console.log = realLog;
  }
}

test("authenticated mail still creates a normal ticket AND acks (unchanged)", async () => {
  const { status, body, db, sends } = await runInbound({ items: [item()] });
  assert.equal(status, 200);
  assert.equal(body.processed, 1);
  assert.equal(body.results[0].authenticated, true);
  const ins = db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.ok(ins, "ticket must be inserted");
  assert.deepEqual(ins.params, ["Login is broken", "user@example.com", "the button 404s", "normal"]);
  assert.equal(sends.length, 1, "authenticated mail is acked exactly once");
  assert.equal(sends[0].body.to[0].email, "user@example.com");
  assert.match(sends[0].body.subject, /\[#77\]$/);
});

test("unauthenticated mail is ticketed, marked and low priority — and NEVER acked", async () => {
  const { status, body, db, sends } = await runInbound({
    items: [item({ Headers: { "Authentication-Results": "mx; dkim=fail; spf=fail; dmarc=fail header.from=example.com" } })],
  });
  assert.equal(status, 200, "a forged sender must not turn into a webhook failure");
  assert.equal(body.processed, 1);
  assert.equal(body.results[0].authenticated, false);
  const ins = db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.equal(ins.params[3], "low", "unauthenticated mail is deprioritised");
  assert.equal(ins.params[2],
    "[unauthenticated-sender] spf=fail dkim=fail dmarc=fail\nthe button 404s",
    "the stored body carries the machine-readable marker");
  assert.equal(sends.length, 0, "never auto-reply to an unauthenticated sender");
});

test("a payload with no auth headers at all behaves the same, with its own marker", async () => {
  const { body, db, sends } = await runInbound({
    items: [item({ Headers: { "Auto-Submitted": "no" } })],
  });
  assert.equal(body.results[0].authenticated, false);
  const ins = db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.equal(ins.params[3], "low");
  assert.equal(ins.params[2], "[unauthenticated-sender] no-auth-headers-present\nthe button 404s");
  assert.equal(sends.length, 0);
});

test("an unauthenticated REPLY still threads onto its ticket, still no ack", async () => {
  const { body, db, sends } = await runInbound({
    items: [item({ Subject: "Re: Login is broken [#42]", Headers: {} })],
  });
  assert.equal(body.processed, 1);
  assert.equal(body.results[0].threaded, true);
  assert.equal(body.results[0].ticket, 42);
  const upd = db.calls.find((c) => c.sql.includes("UPDATE support_tickets"));
  assert.ok(upd, "the reply is appended in place");
  assert.equal(upd.params[0], "[unauthenticated-sender] no-auth-headers-present\nthe button 404s");
  assert.equal(upd.params[1], "low");
  assert.equal(upd.params[2], 42);
  assert.equal(sends.length, 0);
  assert.ok(!db.calls.some((c) => c.sql.includes("INSERT INTO support_tickets")),
    "an unauthenticated reply must never mint a second ticket");
});

// --- the ref regex: every bracket form real mail arrives with ----------------
// `[#123]` is what WE mint, but a reply routed through a helpdesk carries the
// provider's form — Zoho Desk stamps `[## 26153 ##]`. Missing it minted a
// duplicate ticket for a reply that should have threaded, and the customer got
// a second ack (docs/ops/support-ticket-gap-2026-12-14.md).
for (const [label, subject, id] of [
  ["[#123]", "Re: Login is broken [#123]", 123],
  ["[## 123 ##] (Zoho Desk)", "Re: Login is broken [## 123 ##]", 123],
  ["[##123##]", "Re: Login is broken [##123##]", 123],
  ["[# 123 #]", "Re: Login is broken [# 123 #]", 123],
  ["[#123 #]", "Re: Login is broken [#123 #]", 123],
]) {
  test(`ref form ${label} threads onto ${id} — no new ticket, no ack`, () => {
    const p = parseInboundItem(item({ Subject: subject }));
    assert.equal(p.ticketRef, id, `${label} must parse as a ticket ref`);
    assert.equal(classifyInbound(p).action, "thread");
  });
}

test("Zoho's [## 26153 ##] appends to 26153 in the shipped handler and never acks", async () => {
  const { body, db, sends, bus } = await runInbound({
    items: [item({ Subject: "Re: Your request [## 26153 ##]", MessageId: "<zoho-26153@brevo>" })],
  });
  assert.equal(body.processed, 1);
  assert.equal(body.results[0].threaded, true);
  assert.equal(body.results[0].ticket, 26153);
  assert.equal(body.results[0].acked, false);
  const upd = db.calls.find((c) => c.sql.includes("UPDATE support_tickets"));
  assert.ok(upd, "the reply is appended in place");
  assert.equal(upd.params[2], 26153);
  assert.ok(!db.calls.some((c) => c.sql.includes("INSERT INTO support_tickets")),
    "a Zoho-tagged reply must never mint a duplicate ticket");
  assert.equal(sends.length, 0, "a threaded reply is never acked");
  assert.deepEqual(bus.map((b) => b.channel), ["support.inbound"]);
});

test("[##26153##] without spaces threads the same way", async () => {
  const { body, db, sends } = await runInbound({
    items: [item({ Subject: "Re: Your request [##26153##]", MessageId: "<zoho-26153b@brevo>" })],
  });
  assert.equal(body.results[0].threaded, true);
  assert.equal(body.results[0].ticket, 26153);
  assert.ok(!db.calls.some((c) => c.sql.includes("INSERT INTO support_tickets")));
  assert.equal(sends.length, 0);
});

test("[# 123 #] with spaces inside a single hash pair threads too", async () => {
  const { body, db, sends } = await runInbound({
    items: [item({ Subject: "Re: Your request [# 123 #]", MessageId: "<spaced-123@brevo>" })],
  });
  assert.equal(body.results[0].threaded, true);
  assert.equal(body.results[0].ticket, 123);
  assert.ok(!db.calls.some((c) => c.sql.includes("INSERT INTO support_tickets")));
  assert.equal(sends.length, 0);
});

test("a 12-digit id is NOT a ticket ref — the id bound holds, so it mints a new ticket", () => {
  const p = parseInboundItem(item({ Subject: "Re: Login is broken [## 123456789012 ##]" }));
  assert.equal(p.ticketRef, null, "an unbounded id would append a stranger's mail to a real ticket");
  assert.equal(classifyInbound(p).action, "ticket");
});

test("a 12-digit id in the shipped handler mints its own ticket and acks it", async () => {
  const { body, db, sends } = await runInbound({
    items: [item({ Subject: "Re: Login is broken [## 123456789012 ##]", MessageId: "<big-id@brevo>" })],
  });
  assert.equal(body.results[0].threaded, false);
  const ins = db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.ok(ins, "no thread target — this is a new ticket");
  assert.ok(!db.calls.some((c) => c.sql.includes("UPDATE support_tickets")));
  assert.equal(sends.length, 1, "authenticated new mail is acked once");
});

test("the first ref in the subject wins when a reply quotes an older ticket", () => {
  const p = parseInboundItem(item({ Subject: "Re: Your request [## 26153 ##] (was [#42])" }));
  assert.equal(p.ticketRef, 26153);
});

// --- skips are observable --------------------------------------------------
// A silently-dropped customer message is how the Startup Zone gap went unseen
// for weeks: the handler returned early with no bus row and no log line.

test("a skip publishes exactly one support.inbound.skipped row and sends nothing", async () => {
  const { status, body, db, sends, bus } = await runInbound({
    items: [item({ From: { Address: "mailer-daemon@x.com" }, Subject: "Delivery Status Notification" })],
  });
  assert.equal(status, 200);
  assert.equal(body.processed, 0);
  assert.equal(body.results[0].skipped, true);
  assert.equal(body.results[0].reason, "auto-sender");
  const skipped = bus.filter((b) => b.channel === "support.inbound.skipped");
  assert.equal(skipped.length, 1, "exactly one bus row per skip");
  assert.equal(skipped[0].body.reason, "auto-sender");
  assert.equal(skipped[0].body.from, "mailer-daemon@x.com");
  assert.equal(skipped[0].body.subject, "Delivery Status Notification");
  assert.match(skipped[0].body.at, /^\d{4}-\d{2}-\d{2}T/, "the row is timestamped");
  assert.equal(sends.length, 0, "a skip never sends an email");
  assert.ok(!db.calls.some((c) => c.sql.includes("support_tickets")),
    "a skip writes no ticket and no reply");
});

test("each skip rule names itself on the bus", async () => {
  const cases = [
    [{ From: { Address: "noreply@shop.test" } }, "auto-sender"],
    [{ Headers: { "Auto-Submitted": "auto-generated" } }, "auto-submitted"],
    [{ Headers: { "Precedence": "bulk" } }, "precedence"],
    [{ From: {} }, "malformed-from"],
  ];
  for (const [over, reason] of cases) {
    const { bus } = await runInbound({ items: [item(over)] });
    assert.deepEqual(bus.map((b) => [b.channel, b.body.reason]),
      [["support.inbound.skipped", reason]], `skip reason for ${reason}`);
  }
});

test("a failing bus publish cannot fail the webhook", async () => {
  // The skip path must stay best-effort: the mail is already dropped, and a
  // bus outage must not turn a 200 into a Brevo retry loop.
  const { handleBrevoInbound } = services({ publishToBus: async () => { throw new Error("bus down"); } });
  const db = fakeDb([]);
  const kv = fakeKv({ "brevo:webhook_secret": SECRET });
  const req = new Request(`https://ai-company.lazynext.com/api/v1/brevo/inbound/${SECRET}`, {
    method: "POST", body: JSON.stringify({ items: [item({ From: { Address: "mailer-daemon@x.com" } })] }),
  });
  const res = await handleBrevoInbound(req, { DB: db, EPHEMERAL: kv }, fakeCtx(), `/api/v1/brevo/inbound/${SECRET}`);
  assert.equal(res.status, 200);
  assert.deepEqual(await readJson(res), { ok: true, processed: 0, results: [{ from: "mailer-daemon@x.com", skipped: true, reason: "auto-sender" }] });
});

test("accepted mail still publishes only support.inbound — no skipped row", async () => {
  const { bus } = await runInbound({ items: [item({ MessageId: "<accepted@brevo>" })] });
  assert.deepEqual(bus.map((b) => b.channel), ["support.inbound"]);
  assert.equal(bus[0].body.ticket_id, 77);
});

// --- handler behaviour with Brevo's REAL Headers shape (array of lines) -----
// These are the shipped-handler counterparts of the unit tests above: the
// ticket, the ack count and the stored body are what a customer actually sees.

test("array-of-lines dmarc=pass: ticket minted and acked EXACTLY like the map shape", async () => {
  const lines = await runInbound({ items: [item({ Headers: AUTH_LINES, MessageId: "<lines-auth@brevo>" })] });
  const map = await runInbound({ items: [item({ MessageId: "<map-auth@brevo>" })] });
  assert.equal(lines.status, 200);
  assert.equal(lines.body.processed, 1);
  assert.equal(lines.body.results[0].authenticated, true);
  assert.equal(lines.body.results[0].acked, true);
  const ins = lines.db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.ok(ins, "ticket must be inserted");
  assert.deepEqual(ins.params, ["Login is broken", "user@example.com", "the button 404s", "normal"],
    "byte-identical to the authenticated path — no marker, no priority change");
  assert.equal(lines.sends.length, 1, "authenticated mail is acked exactly once");
  assert.equal(lines.sends[0].body.to[0].email, "user@example.com");
  assert.match(lines.sends[0].body.subject, /\[#77\]$/);
  // Parity with the documented map shape, field for field on what we store.
  const mapIns = map.db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.deepEqual(ins.params, mapIns.params);
  assert.equal(lines.sends.length, map.sends.length);
  assert.equal(lines.bus[0].body.authenticated, true);
});

test("array-of-lines spf+dkim with no dmarc verdict: authenticated, acked once", async () => {
  const { body, db, sends } = await runInbound({
    items: [item({
      Headers: [
        "Authentication-Results: mx.sendinblue.com; dkim=pass header.d=customer.test; spf=pass smtp.mailfrom=customer.test",
      ],
      MessageId: "<lines-nodmarc@brevo>",
    })],
  });
  assert.equal(body.results[0].authenticated, true);
  const ins = db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.equal(ins.params[2], "the button 404s");
  assert.equal(ins.params[3], "normal");
  assert.equal(sends.length, 1);
});

test("array-of-lines dmarc=fail: marked, low, zero sends", async () => {
  const { status, body, db, sends } = await runInbound({
    items: [item({
      Headers: [
        "Authentication-Results: mx.sendinblue.com; dkim=pass header.d=attacker.test; spf=pass smtp.mailfrom=attacker.test; dmarc=fail header.from=lazynext.com",
      ],
      MessageId: "<lines-fail@brevo>",
    })],
  });
  assert.equal(status, 200);
  assert.equal(body.results[0].authenticated, false);
  assert.equal(body.results[0].acked, false);
  const ins = db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.equal(ins.params[3], "low");
  assert.equal(ins.params[2], "[unauthenticated-sender] spf=pass dkim=pass dmarc=fail\nthe button 404s");
  assert.equal(sends.length, 0, "never auto-reply to an unauthenticated sender");
});

test("array-of-lines with no auth headers: no-auth-headers-present, zero sends", async () => {
  const { body, db, sends } = await runInbound({
    items: [item({
      Headers: ["Return-Path: <user@example.com>", "Delivered-To: support@reply.lazynext.com"],
      MessageId: "<lines-none@brevo>",
    })],
  });
  assert.equal(body.results[0].authenticated, false);
  const ins = db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.equal(ins.params[2], "[unauthenticated-sender] no-auth-headers-present\nthe button 404s");
  assert.equal(sends.length, 0);
});

test("one log line names the header keys and never a value", async () => {
  const { logs } = await runInbound({ items: [item({ Headers: AUTH_LINES, MessageId: "<lines-log@brevo>" })] });
  const line = logs.filter((l) => l.startsWith("inbound header keys="));
  assert.equal(line.length, 1, "exactly one line per mail");
  assert.match(line[0], /authentication-results/);
  assert.match(line[0], /dkim-signature/);
  assert.ok(!line[0].includes("abc: def"), "the DKIM b= payload is a signature — never logged");
  assert.ok(!line[0].includes("192.0.2.10"), "values (IPs, addresses) are never logged");
});

// --- no-ref threading fallback (ack gap doc, option (c)) --------------------
// The subject tag is the only ref we can match exactly, and a customer who
// replies without quoting it used to mint a second ticket and a second ack.
// A tagless mail now folds onto the sender's newest open ticket when that
// ticket moved inside INBOUND_THREAD_FALLBACK_DAYS, and a threaded mail is
// never acked — the same asymmetry the [#id] path has always had.
// Headers are ALWAYS the array-of-lines wire shape here: the map shape is what
// hid the previous defect, so no new fixture uses it.
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
const seed = (over = {}) => ({
  id: 40, subject: "Login is broken", email: "user@example.com",
  body: "the button 404s", status: "open", priority: "normal", updated_at: daysAgo(1),
  ...over,
});
// A real reply: same thread, no tag anywhere in the subject.
const replyItem = (over = {}) => item({
  Subject: "Re: Login is broken",
  ExtractedMarkdownMessage: "still broken on Firefox",
  Headers: AUTH_LINES,
  ...over,
});

test("fallback SQL keeps the 30-day bound, the open-only filter and the address match", async () => {
  const store = ticketStore([seed()]);
  const { db } = await runInbound({ items: [replyItem({ MessageId: "<sql-1@brevo>" })] }, { tickets: store });
  const look = db.calls.find((c) => /lower\(trim\(email\)\)/.test(c.sql));
  assert.ok(look, "a tagless mail must consult the sender's tickets before inserting");
  assert.match(look.sql, /status IN \('open','pending'\)/, "a closed ticket must never absorb new mail");
  assert.match(look.sql, /ORDER BY datetime\(updated_at\) DESC/, "newest first");
  assert.match(look.sql, /LIMIT 1/);
  assert.deepEqual(look.params, ["user@example.com", "-30 days"],
    "same sender (lowercased), bounded to 30 days");
});

test("1. no-ref reply from a sender with an open ticket threads — no new ticket, zero sends", async () => {
  const store = ticketStore([seed()]);
  const { body, db, sends, bus, store: s } = await runInbound(
    { items: [replyItem({ MessageId: "<fallback-open@brevo>" })] }, { tickets: store },
  );
  assert.equal(body.processed, 1);
  assert.equal(body.results[0].ticket, 40, "it lands on the sender's open ticket");
  assert.equal(body.results[0].threaded, true);
  assert.equal(body.results[0].thread_source, "sender_recent");
  assert.equal(body.results[0].acked, false, "a threaded reply is never acked");
  assert.equal(s.inserted.length, 0, "no second ticket");
  assert.deepEqual(s.appended, [40]);
  assert.ok(!db.calls.some((c) => c.sql.includes("INSERT INTO support_tickets")));
  assert.match(s.byId(40).body, /still broken on Firefox$/);
  assert.equal(sends.length, 0, "ZERO sends — the loop stays bounded");
  assert.deepEqual(bus.map((b) => b.channel), ["support.inbound"]);
  assert.equal(bus[0].body.threaded, true);
  assert.equal(bus[0].body.thread_source, "sender_recent",
    "the bus must say the fallback fired, not merely that a thread happened");
  assert.equal(bus[0].body.ticket_id, 40);
});

test("2. sender whose only ticket is CLOSED gets a new ticket, and one ack", async () => {
  for (const status of ["closed", "resolved"]) {
    const store = ticketStore([seed({ status })]);
    const { body, sends, store: s } = await runInbound(
      { items: [replyItem({ MessageId: `<fallback-${status}@brevo>` })] }, { tickets: store },
    );
    assert.equal(body.results[0].threaded, false, `${status} must not absorb a reply`);
    assert.equal(body.results[0].threaded === true, false);
    assert.equal(s.inserted.length, 1, `${status}: a finished conversation starts over`);
    assert.notEqual(body.results[0].ticket, 40);
    assert.equal(sends.length, 1, "authenticated new mail is acked once");
    assert.equal(body.results[0].acked, true);
    assert.ok(!("thread_source" in body.results[0]), "nothing threaded, no source to report");
  }
});

test("3. the newest ticket older than the window mints a new ticket", async () => {
  const store = ticketStore([seed({ updated_at: daysAgo(31) })]);
  const { body, sends, store: s } = await runInbound(
    { items: [replyItem({ MessageId: "<fallback-old@brevo>" })] }, { tickets: store },
  );
  assert.equal(body.results[0].threaded, false);
  assert.equal(s.inserted.length, 1);
  assert.equal(sends.length, 1);
});

test("3b. a ticket 29 days old still absorbs the reply — the bound is the only difference", async () => {
  const store = ticketStore([seed({ updated_at: daysAgo(29) })]);
  const { body, sends } = await runInbound(
    { items: [replyItem({ MessageId: "<fallback-29@brevo>" })] }, { tickets: store },
  );
  assert.equal(body.results[0].ticket, 40);
  assert.equal(body.results[0].thread_source, "sender_recent");
  assert.equal(sends.length, 0);
});

test("4. a sender with no prior ticket is unchanged — new ticket, acked once", async () => {
  const { body, db, sends, bus } = await runInbound(
    { items: [replyItem({ MessageId: "<fallback-none@brevo>" })] },
  );
  assert.equal(body.results[0].threaded, false);
  assert.equal(body.results[0].acked, true);
  const ins = db.calls.find((c) => c.sql.includes("INSERT INTO support_tickets"));
  assert.ok(ins);
  assert.equal(sends.length, 1);
  assert.ok(!("thread_source" in bus[0].body));
});

test("5. a [#id] reply still threads by subject and is labelled subject_ref", async () => {
  // Regression guard for the existing path: it must not be relabelled as the
  // fallback, even though the sender DOES have a recent open ticket.
  const store = ticketStore([seed({ id: 42, updated_at: daysAgo(1) })]);
  const { body, sends, bus, db } = await runInbound({
    items: [item({ Subject: "Re: Login is broken [#42]", MessageId: "<subject-ref@brevo>" })],
  }, { tickets: store });
  assert.equal(body.results[0].threaded, true);
  assert.equal(body.results[0].ticket, 42);
  assert.equal(body.results[0].thread_source, "subject_ref");
  assert.equal(bus[0].body.thread_source, "subject_ref");
  assert.equal(sends.length, 0);
  assert.ok(!db.calls.some((c) => /lower\(trim\(email\)\)/.test(c.sql)),
    "a tagged reply never needs the sender lookup");
});

test("5b. a [#id] naming a ticket that no longer exists mints one, unlabelled", async () => {
  const store = ticketStore([seed()]);
  const { body, sends } = await runInbound({
    items: [item({ Subject: "Re: Login is broken [#999]", MessageId: "<gone-ref@brevo>" })],
  }, { tickets: store });
  assert.equal(body.results[0].ticket, 41, "minted, not 999 and not the fallback target");
  assert.equal(body.results[0].threaded, false);
  assert.equal(sends.length, 1);
});

test("6. kill switch: config:inbound_thread_fallback=off mints a new ticket", async () => {
  for (const off of ["off", "OFF", "  Off  "]) {
    const store = ticketStore([seed()]);
    const { body, sends, store: s } = await runInbound(
      { items: [replyItem({ MessageId: `<kill-${off.trim()}@brevo>` })] },
      { tickets: store, kv: { "config:inbound_thread_fallback": off } },
    );
    assert.equal(body.results[0].threaded, false, `"${off}" disables the fallback`);
    assert.equal(s.inserted.length, 1);
    assert.equal(sends.length, 1);
  }
});

test("6b. any other value — including a missing key — leaves the fallback on", async () => {
  for (const val of [undefined, "", "on", "1", "yes", "true"]) {
    const store = ticketStore([seed()]);
    const kv = val === undefined ? {} : { "config:inbound_thread_fallback": val };
    const { body } = await runInbound(
      { items: [replyItem({ MessageId: `<on-${String(val)}@brevo>` })] },
      { tickets: store, kv },
    );
    assert.equal(body.results[0].thread_source, "sender_recent", `"${val}" leaves it enabled`);
  }
});

test("6c. a KV read failure falls back to ENABLED (fail-open, by design)", async () => {
  const store = ticketStore([seed()]);
  const db = fakeDb([
    { match: /lower\(trim\(email\)\)/, handle: () => store.findRecent("user@example.com", "-30 days") },
    { match: "INSERT INTO support_tickets", handle: (sql, params) => ({ success: true, meta: { changes: 1, last_row_id: store.insert({ subject: params[0], email: params[1], body: params[2], priority: params[3] }) } }) },
    { match: /support_tickets\s+WHERE\s+id\s*=\s*\?/, handle: (sql, params) => store.byId(params[0]) },
    { match: /^UPDATE support_tickets SET body/, handle: (sql, params) => ({ success: store.append(params[2], params[0], params[1]) }) },
  ]);
  const sends = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sends.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ messageId: "<x@brevo>" }), { status: 201, headers: { "content-type": "application/json" } });
  };
  const kv = fakeKv({ "brevo:webhook_secret": SECRET });
  const get = kv.get.bind(kv);
  kv.get = async (k) => {
    if (k === "config:inbound_thread_fallback") throw new Error("KV unavailable");
    return get(k);
  };
  try {
    const { handleBrevoInbound } = services({ publishToBus: async () => 1 });
    const req = new Request(`https://ai-company.lazynext.com/api/v1/brevo/inbound/${SECRET}`, {
      method: "POST", body: JSON.stringify({ items: [replyItem({ MessageId: "<kvfail@brevo>" })] }),
    });
    const res = await handleBrevoInbound(req, { DB: db, EPHEMERAL: kv }, fakeCtx(), `/api/v1/brevo/inbound/${SECRET}`);
    const out = await readJson(res);
    assert.equal(res.status, 200, "a config outage must not fail the webhook");
    assert.equal(out.results[0].threaded, true, "unreadable config = de-dup stays on");
    assert.equal(out.results[0].thread_source, "sender_recent");
    assert.equal(sends.length, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("7. unauthenticated no-ref reply threads with its marker, stays low, zero sends", async () => {
  const store = ticketStore([seed()]);
  const { body, sends, bus, store: s } = await runInbound({
    items: [replyItem({
      MessageId: "<fallback-unauth@brevo>",
      Headers: ["Authentication-Results: mx.sendinblue.com; dkim=fail; spf=fail; dmarc=fail header.from=example.com"],
    })],
  }, { tickets: store });
  assert.equal(body.results[0].authenticated, false);
  assert.equal(body.results[0].threaded, true);
  assert.equal(body.results[0].thread_source, "sender_recent");
  assert.equal(body.results[0].acked, false);
  const row = s.byId(40);
  assert.match(row.body, /\[unauthenticated-sender\] spf=fail dkim=fail dmarc=fail\nstill broken on Firefox$/,
    "the marker survives threading");
  assert.equal(row.priority, "low", "priority flooring still applies to a threaded reply");
  assert.equal(s.inserted.length, 0);
  assert.equal(sends.length, 0, "an unauthenticated sender is never acked, threaded or not");
  assert.equal(bus[0].body.auth_mark, "[unauthenticated-sender] spf=fail dkim=fail dmarc=fail");
  assert.equal(bus[0].body.thread_source, "sender_recent");
});

test("8. two senders never cross-thread", async () => {
  // B has an open ticket of their own, and A's is newer — B must land on B's.
  const store = ticketStore([
    seed({ id: 40, email: "user@example.com", updated_at: daysAgo(0.5) }),
    seed({ id: 44, email: "other@customer.test", updated_at: daysAgo(2) }),
  ]);
  const { body, store: s } = await runInbound({
    items: [replyItem({ MessageId: "<cross-b@brevo>", From: { Address: "Other@Customer.test" } })],
  }, { tickets: store });
  assert.equal(body.results[0].ticket, 44, "B threads onto B's ticket, never A's newer one");
  assert.equal(body.results[0].thread_source, "sender_recent");
  assert.equal(s.byId(40).body, "the button 404s", "A's ticket is untouched");
  assert.deepEqual(s.appended, [44]);
});

test("8b. a sender with NO ticket never lands on another sender's ticket", async () => {
  const store = ticketStore([seed({ id: 40, email: "user@example.com" })]);
  const { body, store: s } = await runInbound({
    items: [replyItem({ MessageId: "<cross-stranger@brevo>", From: { Address: "stranger@elsewhere.test" } })],
  }, { tickets: store });
  assert.equal(body.results[0].threaded, false);
  assert.notEqual(body.results[0].ticket, 40);
  assert.equal(s.inserted.length, 1, "the stranger gets their own ticket");
  assert.equal(s.byId(40).body, "the button 404s");
});

test("8c. the newest of several open tickets from one sender wins", async () => {
  const store = ticketStore([
    seed({ id: 40, updated_at: daysAgo(9) }),
    seed({ id: 43, updated_at: daysAgo(2) }),
    seed({ id: 45, updated_at: daysAgo(20) }),
  ]);
  const { body } = await runInbound(
    { items: [replyItem({ MessageId: "<newest@brevo>" })] }, { tickets: store },
  );
  assert.equal(body.results[0].ticket, 43);
});

test("a second genuine topic from the same address inside 30 days is folded in — accepted trade", async () => {
  // Deliberate, and recorded in the PR: we do not guess topic novelty with an
  // LLM. One-mail-one-thread becomes one-address-one-thread inside the window.
  const store = ticketStore([seed()]);
  const { body, store: s } = await runInbound({
    items: [replyItem({ MessageId: "<new-topic@brevo>", Subject: "Invoice for October", ExtractedMarkdownMessage: "where is my invoice?" })],
  }, { tickets: store });
  assert.equal(body.results[0].ticket, 40, "a different topic without a tag joins the open thread");
  assert.equal(s.inserted.length, 0);
});

