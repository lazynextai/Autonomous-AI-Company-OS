/**
 * Native services replacing third-party SaaS — all on D1.
 * CRM (HubSpot/Salesforce), support tickets (Intercom/Zendesk),
 * scheduling (Calendly), and a storefront (Shopify; checkout via Dodo).
 */
import { Env, json, authorize, touchKey, listAll, isRead } from "./gateway";
import { publishToBus } from "./webhooks";
import { CHAT_PAUSED, pausedChatTarget, pausedChatUrl, pausedChat, pausedBatch, isHookRoute, eligibleForPosting } from "./chat_pause";
import { recordLeadEvidence, listLeadEvidence, evidenceSummary, evidenceCorroborations } from "./evidence";
import { outboundDecision, noteBreakerTrip, recordDispatchAudit, breakerAdmin } from "./breakers";
import { openDispatchDecision, closeDispatchDecision, decisionGate } from "./decisions";
import { recordDispatchLedger, estimateCostCents } from "./ledger";
import { CONNECTOR_CAPABILITIES, capabilityOf, capabilityReport } from "./capabilities";
import { lintCopy, blockingFindings, describeCopyFindings } from "./copygate";
import { canonicalBrief, hashBrief, normalizeBrief, parseStoredBrief } from "./brief";
import puppeteer from "@cloudflare/puppeteer";

// Media library — the Postiz piece the native scheduler lacked. Bytes live
// in R2 (media/{id}) when the MEDIA binding is bound — video-capable up to
// 64MB — else KV at media:{id} (25MiB value max; capped 5MB). Metadata stays
// at media:{id}:meta either way so the list route is store-agnostic. The
// public /media/:id route in index.ts serves them so external platforms can
// fetch media payloads server-side when publishing (Instagram/Pinterest
// require an image_url; TikTok/YouTube require video — KV was too small).
const MEDIA_TYPES_IMG = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const MEDIA_TYPES_VIDEO = new Set(["video/mp4", "video/quicktime", "video/webm"]);
const MEDIA_MAX_KV = 5 * 1024 * 1024;
const MEDIA_MAX_R2 = 64 * 1024 * 1024; // b64 request body still fits the 100MB worker limit
const MEDIA_BASE = "https://ai-company.lazynext.com";

// Media rights provenance. Nothing recorded where an asset came from, and the
// library feeds public posts (Instagram/Pinterest require an image_url), so a
// derivative we have no rights to post is a real brand risk. One optional field
// turns an untracked store into an auditable one — provenance only, no dispatch
// behaviour change. `unknown` is the honest default and is NEVER guessed from
// the file: an asset we cannot vouch for says so, including every row written
// before this field existed.
const MEDIA_RIGHTS = new Set(["own", "generated", "licensed", "unknown"]);
function mediaRights(value: unknown): string {
  const raw = String(value ?? "").trim().toLowerCase();
  return MEDIA_RIGHTS.has(raw) ? raw : "unknown";
}

async function list(env: Env, table: string, extra = ""): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM ${table} ${extra} ORDER BY id DESC LIMIT 200`,
  ).all();
  return json({ rows: results ?? [] });
}

async function insert(env: Env, table: string, cols: string[], vals: unknown[]): Promise<Response> {
  const ph = cols.map(() => "?").join(",");
  const res = await env.DB.prepare(
    `INSERT INTO ${table} (${cols.join(",")}) VALUES (${ph})`,
  ).bind(...vals).run();
  return json({ ok: true, id: res.meta.last_row_id }, 201);
}

async function update(env: Env, table: string, id: number, fields: Record<string, unknown>): Promise<Response> {
  const keys = Object.keys(fields);
  if (!keys.length) return json({ error: "no fields" }, 400);
  const set = keys.map((k) => `${k} = ?`).join(", ");
  await env.DB.prepare(
    `UPDATE ${table} SET ${set}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
  ).bind(...keys.map((k) => fields[k]), id).run();
  return json({ ok: true, id });
}

const str = (v: unknown) => (v == null ? null : String(v));

// Campaign audience routing. 'subscribed' broadcasts to opted-in
// email_contacts (the default, and the only pre-existing behavior);
// 'engaged' targets crm_leads the Brevo click→engaged promotion pipeline
// flagged, so a warm follow-up can go to clickers only instead of the
// whole cold list. Unsub suppression still applies on top of either.
export function campaignSegment(segment: unknown): { seg: string; sql?: string; error?: string } {
  const seg = (typeof segment === "string" && segment.trim()) || "subscribed";
  if (seg === "subscribed")
    return { seg, sql: "SELECT email FROM email_contacts WHERE subscribed = 1" };
  if (seg === "engaged")
    return { seg, sql: "SELECT email FROM crm_leads WHERE status = 'engaged'" };
  return { seg, error: `unknown segment '${seg}' (subscribed|engaged)` };
}

// --- Per-connector daily caps ---------------------------------------------
// A CAPACITY guard, not a governance control. The number is the provider's own
// published ceiling (`capabilities.ts`), so hitting it means "the provider will
// not accept more today", not "the company may not speak". That distinction
// drives the failure mode below.
//
// Both connector runtimes share the UTC day counter. Always set a two-day
// expiry so it survives the full accounting window. The generic KV helper
// floors a missing ttl at 60s, and a 60-second counter would silently reset
// every minute and enforce nothing.
//
// FAIL-OPEN, deliberately. A KV read/write failure means we cannot *measure*
// the ceiling, not that the ceiling was reached; blocking sends during a
// control-plane outage would convert an accounting gap into an outage of its
// own. The breaker (a governance control) fails closed for the same reason in
// reverse — it stops actions that must not happen. The fleet's mirror
// (`core/tools/connector_rate_limits.py`) makes the same choice, so neither
// runtime can be the one that starts refusing mail over a KV blip.
const CONNECTOR_CAP_TTL_SECONDS = 172_800; // 2 × the one-day window

/** UTC day index shared with the Python dispatcher. */
function utcDayIndex(now = Date.now()): number {
  return Math.floor(now / 86_400_000);
}

/** `rl:conn:<id>:<utcDay>` — one counter per connector per UTC day. */
export function connectorCapKey(id: string, day = utcDayIndex()): string {
  return `rl:conn:${id}:${day}`;
}

/** ISO timestamp of the next UTC midnight — when the current counter expires. */
export function capResetsAt(now = Date.now()): string {
  return new Date((utcDayIndex(now) + 1) * 86_400_000).toISOString();
}

export interface ConnectorCapState {
  /** True when the capability table declares a ceiling for this connector. */
  limited: boolean;
  per_day: number | null;
  /** Dispatches already counted today; null when unlimited or unreadable. */
  used: number | null;
  remaining: number | null;
  day: number;
  /** Set when the counter could not be read/written — enforcement is off for
   *  this call, and the caller is told rather than left guessing. */
  degraded?: boolean;
}

export interface ConnectorCapVerdict extends ConnectorCapState {
  allow: boolean;
  error?: string;
}

function counterValue(raw: string | null): number {
  const n = parseInt(raw ?? "0", 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Read the counter without consuming a slot — what a dry run reports.
 * A preview has no external effect, so it must never spend capacity.
 */
export async function peekConnectorDailyCap(env: Env, id: string): Promise<ConnectorCapState> {
  const per_day = capabilityOf(id)?.rate_limit.per_day ?? null;
  const day = utcDayIndex();
  if (per_day === null) return { limited: false, per_day: null, used: null, remaining: null, day };
  try {
    const used = counterValue(await env.EPHEMERAL.get(connectorCapKey(id, day)));
    return { limited: true, per_day, used, remaining: Math.max(per_day - used, 0), day };
  } catch (err) {
    console.warn("connector_cap_read_failed", id, err instanceof Error ? err.message : String(err));
    return { limited: true, per_day, used: null, remaining: null, day, degraded: true };
  }
}

/**
 * Consume one slot if the connector has a ceiling and the day is not full.
 *
 * KV has no atomic increment, so two dispatches racing the same counter can
 * both read `n` and write `n+1` — the counter then under-counts by the number
 * of in-flight calls. For a capacity ceiling that is the right direction to be
 * wrong in (it can over-admit by a handful; it never refuses a send that the
 * counter says is allowed), and the provider's own API is the real backstop.
 */
export async function consumeConnectorDailyCap(env: Env, id: string): Promise<ConnectorCapVerdict> {
  const state = await peekConnectorDailyCap(env, id);
  if (!state.limited || state.per_day === null || state.degraded)
    return { ...state, allow: true };
  const used = state.used ?? 0;
  if (used >= state.per_day)
    return {
      ...state,
      allow: false,
      remaining: 0,
      error: `'${id}' daily cap reached (${state.per_day}/day)`,
    };
  try {
    await env.EPHEMERAL.put(connectorCapKey(id, state.day), String(used + 1), {
      expirationTtl: CONNECTOR_CAP_TTL_SECONDS,
    });
  } catch (err) {
    console.warn("connector_cap_write_failed", id, err instanceof Error ? err.message : String(err));
    return { ...state, allow: true, used: null, remaining: null, degraded: true };
  }
  return { ...state, allow: true, used: used + 1, remaining: state.per_day - used - 1 };
}

export async function handleServices(
  req: Request, env: Env, ctx: ExecutionContext, path: string,
): Promise<Response> {
  // HEAD shares GET on read-only routes (uptime probes); mutations stay exact-match.
  const read = isRead(req);
  const { key, res } = await authorize(req, env, read ? "read" : "write");
  if (res) return res;
  touchKey(env, ctx, key!.id);
  const b = read ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
  // id is the last numeric segment — for ".../{id}/send" or ".../{id}/sign" the
  // id is second-to-last, not last.
  const segs = path.split("/").filter(Boolean);
  const idSeg = /^\d+$/.test(segs[segs.length - 1] ?? "") ? segs[segs.length - 1]
    : /^\d+$/.test(segs[segs.length - 2] ?? "") ? segs[segs.length - 2] : "";
  const id = parseInt(idSeg, 10);

  // --- CRM ----------------------------------------------------------------
  if (path === "/api/v1/crm/leads" && read)
    return list(env, "crm_leads");
  if (path === "/api/v1/crm/leads" && req.method === "POST") {
    if (!b.name) return json({ error: "name required" }, 400);
    return insert(env, "crm_leads",
      ["name", "email", "company", "status", "source", "notes", "value_cents"],
      [b.name, str(b.email), str(b.company), str(b.status) ?? "lead", str(b.source), str(b.notes), Number(b.value_cents ?? 0)]);
  }
  if (path.startsWith("/api/v1/crm/leads/") && (req.method === "PATCH" || req.method === "PUT") && id) {
    const f: Record<string, unknown> = {};
    if (b.status) f.status = b.status;
    if (b.notes) f.notes = b.notes;
    if (b.value_cents != null) f.value_cents = Number(b.value_cents);
    return update(env, "crm_leads", id, f);
  }
  // Claim-level provenance — additive only. Lead qualification (status/notes)
  // is untouched; evidence never rewrites a claim, it records what was seen.
  const evidenceMatch = path.match(/^\/api\/v1\/crm\/leads\/(\d+)\/evidence$/);
  if (evidenceMatch) {
    const leadId = Number(evidenceMatch[1]);
    if (read) return listLeadEvidence(env, leadId);
    if (req.method === "POST") return recordLeadEvidence(env, leadId, b);
  }
  if (path === "/api/v1/crm/evidence/summary" && read)
    return evidenceSummary(env);
  // Claim-level corroboration across independent sources — read-only, the
  // same computed view the summary now carries under `corroboration`.
  if (path === "/api/v1/crm/evidence/corroborations" && read)
    return evidenceCorroborations(env);

  // --- Support tickets ------------------------------------------------------
  if (path === "/api/v1/support/tickets" && read)
    return list(env, "support_tickets");
  if (path === "/api/v1/support/tickets" && req.method === "POST") {
    if (!b.subject) return json({ error: "subject required" }, 400);
    return insert(env, "support_tickets",
      ["subject", "email", "body", "status", "priority"],
      [b.subject, str(b.email), str(b.body), str(b.status) ?? "open", str(b.priority) ?? "normal"]);
  }
  if (path.startsWith("/api/v1/support/tickets/") && (req.method === "PATCH" || req.method === "PUT") && id) {
    const f: Record<string, unknown> = {};
    if (b.status) f.status = b.status;
    if (b.priority) f.priority = b.priority;
    return update(env, "support_tickets", id, f);
  }
  // Agent reply → real email to the ticket's sender. The subject re-carries
  // the [#id] tag so the customer's reply threads back via inbound parse
  // (same contract the auto-ack uses). This sends company-branded mail, so
  // it is admin-scoped like connector dispatch — a plain 'write' key minted
  // for CRM work must not be able to email our customers.
  if (/^\/api\/v1\/support\/tickets\/\d+\/reply$/.test(path) && req.method === "POST" && id) {
    if (!(key!.scopes ?? "").split(",").map((s) => s.trim()).includes("admin"))
      return json({ error: "scope 'admin' required — ticket replies send company-branded email" }, 403);
    const body = str(b.body);
    if (!body) return json({ error: "body required" }, 400);
    const t = await env.DB.prepare(
      "SELECT email, subject FROM support_tickets WHERE id = ?",
    ).bind(id).first<{ email: string; subject: string }>();
    if (!t) return json({ error: "ticket not found" }, 404);
    const subject = `Re: ${t.subject.replace(/\s*\[#\d+\]/g, "").trim().slice(0, 100)} [#${id}]`;
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const sent = await brevoSend(
      env, t.email, subject,
      `<p>${esc(body).replace(/\n/g, "<br>")}</p><p style="color:#888;font-size:12px">Ticket #${id} — reply to this email to continue the thread.</p>`,
      undefined, undefined, `ticket:${id}`);
    if (!sent.ok) return json({ error: sent.error ?? "send failed" }, 502);
    await env.DB.prepare(
      "UPDATE support_tickets SET body = substr(body || '\n\n--- agent reply ' || datetime('now') || ' ---\n' || ?, 1, 20000), status = 'pending', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
    ).bind(body, id).run();
    return json({ ok: true, ticket: id, messageId: sent.messageId });
  }

  // --- Scheduling (bookings) ------------------------------------------------
  if (path === "/api/v1/booking" && read)
    return list(env, "bookings");
  if (path === "/api/v1/booking" && req.method === "POST") {
    if (!b.title || !b.starts_at || !b.ends_at)
      return json({ error: "title + starts_at + ends_at required" }, 400);
    return insert(env, "bookings",
      ["title", "guest_name", "guest_email", "starts_at", "ends_at", "notes"],
      [b.title, str(b.guest_name), str(b.guest_email), b.starts_at, b.ends_at, str(b.notes)]);
  }
  if (path.startsWith("/api/v1/booking/") && (req.method === "PATCH" || req.method === "DELETE") && id)
    return update(env, "bookings", id, { status: "cancelled" });

  // --- Storefront -----------------------------------------------------------
  if (path === "/api/v1/store/products" && read)
    return list(env, "store_products", "WHERE active = 1");
  if (path === "/api/v1/store/products" && req.method === "POST") {
    if (!b.name) return json({ error: "name required" }, 400);
    return insert(env, "store_products",
      ["name", "description", "price_cents", "currency", "dodo_product_id"],
      [b.name, str(b.description), Number(b.price_cents ?? 0), str(b.currency) ?? "usd", str(b.dodo_product_id)]);
  }
  if (path === "/api/v1/store/orders" && read)
    return list(env, "store_orders");
  if (path === "/api/v1/store/orders" && req.method === "POST") {
    if (!b.product_id) return json({ error: "product_id required" }, 400);
    return insert(env, "store_orders",
      ["product_id", "customer_email", "amount_cents", "currency", "dodo_session_id"],
      [Number(b.product_id), str(b.customer_email), Number(b.amount_cents ?? 0), str(b.currency) ?? "usd", str(b.dodo_session_id)]);
  }

  // --- Email marketing (replaces Mailchimp/SendGrid; sends via Brevo) ------
  if (path === "/api/v1/marketing/contacts" && read)
    return list(env, "email_contacts");
  if (path === "/api/v1/marketing/contacts" && req.method === "POST") {
    if (!b.email) return json({ error: "email required" }, 400);
    return insert(env, "email_contacts",
      ["email", "name", "subscribed", "source"],
      [str(b.email), str(b.name), b.subscribed === false ? 0 : 1, str(b.source)]);
  }
  if (path.startsWith("/api/v1/marketing/contacts/") && (req.method === "PATCH" || req.method === "PUT") && id) {
    const f: Record<string, unknown> = {};
    if (b.subscribed != null) f.subscribed = b.subscribed ? 1 : 0;
    if (b.name) f.name = b.name;
    return update(env, "email_contacts", id, f);
  }
  if (path === "/api/v1/marketing/campaigns" && read)
    return list(env, "email_campaigns");
  if (path === "/api/v1/marketing/campaigns" && req.method === "POST") {
    if (!b.name || !b.subject || !b.html) return json({ error: "name + subject + html required" }, 400);
    const s = campaignSegment(b.segment);
    if (s.error) return json({ error: s.error }, 400);
    // Acquisition basis is part of the campaign record, not the copy — a
    // cold list must carry 'prospect' from creation. Unknown values are
    // rejected rather than silently downgraded to a consent claim.
    const cb = b.consent_basis == null
      ? "opt_in"
      : String(b.consent_basis).trim().toLowerCase();
    if (cb !== "opt_in" && cb !== "prospect")
      return json({ error: "consent_basis must be 'opt_in' or 'prospect'" }, 400);
    // Creative brief is optional and additive: absent ⇒ the campaign is byte-
    // for-byte what it was before. Malformed ⇒ 400 rather than a silent drop,
    // because an operator who thinks a brief was stored must be told it wasn't.
    const brief = normalizeBrief(b.brief);
    if (!brief.ok) return json({ error: "invalid brief", errors: brief.errors }, 400);
    await ensureCampaignConsentColumn(env);
    await ensureCampaignBriefColumn(env);
    return insert(env, "email_campaigns",
      ["name", "subject", "html", "segment", "consent_basis", "brief"],
      [b.name, b.subject, b.html, s.seg, cb, brief.brief ? canonicalBrief(brief.brief) : null]);
  }
  if (path.match(/^\/api\/v1\/marketing\/campaigns\/\d+\/send$/) && req.method === "POST" && id) {
    if (!(await brevoCred(env))) return json({ error: "brevo not connected — set it in Settings → Connector library" }, 503);
    // The consent disclosure must match how this audience was acquired —
    // cold prospect lists must not receive the opt-in sentence.
    await ensureCampaignConsentColumn(env);
    const camp = await env.DB.prepare(
      "SELECT * FROM email_campaigns WHERE id = ?").bind(id).first<Record<string, unknown>>();
    if (!camp) return json({ error: "campaign not found" }, 404);
    const alreadyStarted = () => json({
      error: "This campaign has already started or is no longer a draft. Check the delivery history before taking any further action.",
    }, 409);
    // A completed, interrupted or ambiguous run must never be retried as a draft.
    if (camp.status !== "draft" || camp.sent_at != null || camp.sent_count !== 0) return alreadyStarted();
    // Stamped per campaign at creation; every row that predates migration
    // 013 defaults 'opt_in', so existing campaigns send exactly as before.
    const consentBasis = campaignConsentBasis(camp);
    // Send-time body segment overrides the stored one; the stored default
    // is 'subscribed'. A draft created for a warm audience can't drift into
    // a cold blast unless the operator says so explicitly.
    const s = campaignSegment(b.segment ?? camp.segment);
    if (s.error) return json({ error: s.error }, 400);
    // Draft approval is scoped to a target (`campaign:<id>`), so the brief the
    // send actually uses is hashed and carried into the gate's audit record —
    // an approval is then tied to the exact brief, not just the campaign id.
    // No brief ⇒ no hash ⇒ the gate call is byte-identical to before.
    const brief = parseStoredBrief(camp.brief);
    const briefHash = brief ? await hashBrief(brief) : null;
    // Decision gate — same scope-aware opt-in as connector dispatch and
    // scheduled social posts (config:decision_enforce). A campaign send is the
    // largest external side effect the platform performs: one call blasts every
    // address in the segment. It therefore needs an approved, unexpired package
    // for `campaign:<id>` before a single message leaves — and the check runs
    // before the audience query, before the row is flipped to 'sending' and
    // before any brevoSend, so a block changes nothing. The gate is reached on
    // both branches: the body `segment` override is resolved above, never
    // around it, so widening the audience cannot dodge the approval.
    const gate = await decisionGate(env, {
      type: "campaign.send",
      target: `campaign:${id}`,
      ...(briefHash ? { brief_sha256: briefHash } : {}),
    });
    if (!gate.allow) {
      return json({
        error: "blocked by decision gate — missing approval",
        reason: gate.reason,
        scope: gate.scope,
        ...(briefHash ? { brief_sha256: briefHash } : {}),
      }, 503);
    }
    // Copy quality gate — deterministic, no LLM (worker/src/copygate.ts). The
    // one blocking class is an unsupported conformance/certification claim: we
    // sell an accessibility checker, so implying a *site* is compliant is a
    // regulatory claim we cannot make. Same seam discipline as the decision
    // gate — before the audience query, before the row is flipped to 'sending'
    // and before any brevoSend, so a blocked campaign puts nothing on the wire
    // and mutates nothing. Warn-class style tells are returned in the response
    // and logged, and must never stop a send: a style tell is not a legal risk.
    const copyFindings = lintCopy(`${String(camp.subject ?? "")}\n${String(camp.html ?? "")}`);
    const copyBlocks = blockingFindings(copyFindings);
    if (copyBlocks.length) {
      return json({
        error: "blocked by copy quality gate",
        rule_ids: [...new Set(copyBlocks.map((f) => f.rule_id))],
        findings: copyBlocks,
        detail: describeCopyFindings(copyBlocks),
      }, 422);
    }
    const copyWarnings = copyFindings.filter((f) => f.severity === "warn");
    if (copyWarnings.length) {
      // A warn finding is advisory, so it is logged rather than written to the
      // bus: publishing would fan out to chat webhooks for copy that already
      // passed. The response carries the same detail for the operator.
      console.warn(JSON.stringify({
        event: "copy_quality_warn",
        surface: "campaign.send",
        campaign_id: id,
        rule_ids: [...new Set(copyWarnings.map((f) => f.rule_id))],
      }));
    }
    const { results: contacts } = await env.DB.prepare(s.sql!).all();
    if (!contacts?.length) return json({ error: `no recipients in segment '${s.seg}'` }, 400);
    // Two callers can both read a draft. Only the winner of this conditional
    // update can reach the provider, even across different Worker instances.
    // Leave interrupted runs in "sending" so a lost response cannot duplicate mail.
    const claim = await env.DB.prepare(
      "UPDATE email_campaigns SET status='sending', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND status='draft' AND sent_count=0 AND sent_at IS NULL",
    ).bind(id).run();
    if (!claim.success || claim.meta?.changes !== 1) return alreadyStarted();
    let sent = 0;
    // Stamp product links with the campaign marker before send — a click that
    // comes back carrying utm_campaign:<id> is provably attributable, which
    // is what lets scanner prefetches be told apart from real interest.
    const body = addCampaignUtm(String(camp.html), id);
    for (const c of contacts as { email: string }[]) {
      if (await env.EPHEMERAL.get(`unsub:${c.email.toLowerCase()}`)) continue;
      try {
        const r = await brevoSend(
          env, c.email, String(camp.subject),
          body + await marketingFooter(env, c.email, consentBasis),
          undefined, await unsubHeaders(env, c.email), `campaign:${id}`);
        if (r.ok) sent++;
      } catch {}
    }
    await env.DB.prepare(
      "UPDATE email_campaigns SET status='sent', sent_count=?, sent_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND status='sending'",
    ).bind(sent, id).run();
    return json({
      ok: true, id, sent, total: contacts.length, segment: s.seg, consent_basis: consentBasis,
      ...(copyWarnings.length ? { copy_warnings: copyWarnings } : {}),
      ...(brief ? { brief, brief_sha256: briefHash } : {}),
    });
  }
  // Engagement roll-up over email_events — every Brevo transactional webhook
  // callback lands there, tagged by the send path (campaign:<id>, seq:<stage>,
  // ticket:<id>, trial:reminder, monitor:alert, manual). Unique recipients
  // dedup repeated opens by the same address. Clicks are classified before
  // they are recorded (see classifyClick): only human product clicks land as
  // 'click', so the added human_clicks/bot_clicks fields are honest where the
  // raw totals mix in mail-scanner prefetches.
  if (path === "/api/v1/marketing/stats" && read) {
    const { results: totals } = await env.DB.prepare(
      "SELECT event, COUNT(*) c, COUNT(DISTINCT email) uniq FROM email_events GROUP BY event",
    ).all();
    const { results: byTag } = await env.DB.prepare(
      "SELECT COALESCE(tag,'(untagged)') tag, event, COUNT(*) c, COUNT(DISTINCT email) uniq FROM email_events GROUP BY tag, event ORDER BY tag, event",
    ).all();
    const { results: recent } = await env.DB.prepare(
      "SELECT event, email, tag, ts_epoch, link, created_at FROM email_events ORDER BY id DESC LIMIT 20",
    ).all();
    return json(marketingStatsBody(totals, byTag, recent));
  }

  // --- Connector invocation -------------------------------------------------
  // Worker-side dispatch for the Connector library — Settings → Connector
  // library writes conn:<id> to KV; core/tools/connectors.py mirrors this for
  // the local fleet. Nothing runs until a credential is connected.
  if (path === "/api/v1/connectors" && read) {
    const status: Record<string, boolean> = {};
    // brevo reports actual send capability (conn:brevo OR BREVO_API_KEY
    // secret), not just whether the connector-library key exists.
    for (const id of CONNECTOR_IDS)
      status[id] = id === "brevo" ? Boolean(await brevoCred(env)) : Boolean(await connCred(env, id));
    // Capability metadata is additive: `connectors` keeps its original
    // boolean-map shape for existing callers, `capabilities` carries the
    // declarative record (auth kind, dry-run support, declared rate limit)
    // with `configured` derived from the status map above — never hardcoded.
    return json({ connectors: status, capabilities: capabilityReport((id) => Boolean(status[id])) });
  }
  const connMatch = path.match(/^\/api\/v1\/connectors\/([a-z]+)$/);
  if (connMatch && req.method === "POST") {
    const id = connMatch[1];
    if (!CONNECTOR_IDS.includes(id)) return json({ error: `unknown connector '${id}'` }, 404);
    // Dispatch acts AS the company on external networks (post to our X,
    // send Brevo mail via our verified sender to any address). An ordinary
    // 'write' key minted for CRM/store work must not get that — admin only.
    if (!(key!.scopes ?? "").split(",").map((s) => s.trim()).includes("admin"))
      return json({ error: "scope 'admin' required — connector dispatch acts as the company" }, 403);
    if (b.dry_run !== undefined && typeof b.dry_run !== "boolean")
      return json({ error: "dry_run must be a boolean" }, 400);
    if (b.dry_run !== true && (pausedChatTarget(id) || (id === "ayrshare" && pausedBatch(b.platforms))))
      return json({ ok: false, paused: true, error: CHAT_PAUSED }, 423);
    // brevoSend resolves conn:brevo then the BREVO_API_KEY secret — the
    // connector is "connected" whenever either exists.
    const cred = await connCred(env, id);
    if (!cred && !(id === "brevo" && (await brevoCred(env))))
      return json({ error: `'${id}' not connected — set it in Settings → Connector library` }, 503);
    // --- Dry run -----------------------------------------------------------
    // A preview has no external effect, so it runs BEFORE the breaker and the
    // decision gate. Gating it would defeat the purpose: the case a preview is
    // most useful for is reviewing an action that is currently blocked. It is
    // also not free to "just check" the gate here — the gate's block path
    // writes a real `decision_gate` row, which would then claim a blocked
    // dispatch that never happened. So the gate is skipped and the skip is
    // recorded, in the response and in the audit row.
    // Nothing below this return runs for a dry run: no decision package, no
    // breaker trip, no social_posts row, no provider call.
    if (b.dry_run !== true && isHookRoute(id) && pausedChatTarget(id, cred))
      return json({ ok: false, paused: true, error: CHAT_PAUSED }, 423);
    if (b.dry_run === true) {
      // Route controls are not provider payload — the preview must render
      // exactly what the real send builds (which strips them too).
      const probe: Record<string, unknown> = { ...b };
      delete probe.dry_run;
      delete probe.task_id;
      const report = await dryRunConnector(env, id, cred ?? "", probe);
      // Read the cap counter, never consume it: a preview has no external
      // effect, so it must not spend a slot of the provider's ceiling. Reading
      // is what makes the number in the response real instead of declared.
      const capState = await peekConnectorDailyCap(env, id);
      ctx.waitUntil(recordDispatchAudit(env, id, report.preview_ok, report.supported ? 200 : 501, "direct", {
        mode: "dry_run", gate: "skipped_dry_run", calls: report.calls.length,
      }));
      return json({
        ...report,
        gate: "skipped_dry_run",
        // Declared ceiling + live counter, one object: `per_day`/`enforced`
        // come from the capability table, `used`/`remaining`/`day` from KV.
        rate_limit: {
          ...(capabilityOf(id)?.rate_limit ?? { per_day: null, enforced: false }),
          used: capState.used,
          remaining: capState.remaining,
          day: capState.day,
          ...(capState.degraded ? { degraded: true } : {}),
        },
      }, report.supported ? 200 : 501);
    }
    // Daily cap — the provider's own ceiling, checked BEFORE the breaker, the
    // decision gate and the decision package. A send we are not allowed to
    // make today must not mint a governance record that claims an action was
    // considered; one audit row is the whole trace. Fail-open (see the helper).
    const cap = await consumeConnectorDailyCap(env, id);
    if (!cap.allow) {
      ctx.waitUntil(recordDispatchAudit(env, id, false, 429, "direct", {
        error: cap.error, rate_limited: true, per_day: cap.per_day, used: cap.used, day: cap.day,
      }));
      return json({
        ok: false,
        error: cap.error,
        rate_limited: true,
        per_day: cap.per_day,
        used: cap.used,
        resets_at: capResetsAt(),
      }, 429, { "retry-after": String(Math.max(1, Math.ceil((Date.parse(capResetsAt()) - Date.now()) / 1000))) });
    }
    // Policy-level circuit breakers run before any external side effect —
    // a tripped breaker blocks the send and records why.
    const decision = await outboundDecision(env, id);
    if (!decision.allow) {
      ctx.waitUntil(noteBreakerTrip(env, id, decision.reason ?? "blocked"));
      return json({ error: "blocked by outbound breaker", reason: decision.reason, stats: decision.stats }, 503);
    }
    // Decision gate — opt-in governance, scope-aware via config:decision_enforce.
    // When the configured scope covers this action's authority class, an
    // approved package for the target must exist before any external side
    // effect runs. Off by default; a blocked dispatch names the missing
    // approval instead of failing like a generic dispatch error.
    const gate = await decisionGate(env, { type: "connector.dispatch", connector: id, target: id });
    if (!gate.allow) {
      return json({
        error: "blocked by decision gate — missing approval",
        reason: gate.reason,
        scope: gate.scope,
      }, 503);
    }
    // Governance record — fail closed. An external side effect must carry one
    // auditable decision package (objective, action, authority, evidence,
    // cost, target, rollback). A record that cannot be written means the
    // action does not run; this is the breaker pattern one layer up.
    let decisionId = 0;
    try {
      const pkg = await openDispatchDecision(env, {
        connector: id,
        action: "connector.dispatch",
        target: id,
        cost_cents: estimateCostCents(id),
        source: "direct",
      });
      decisionId = pkg.id;
    } catch (err) {
      return json({
        error: "decision record unavailable — dispatch blocked",
        reason: (err instanceof Error ? err.message : String(err)).slice(0, 300),
      }, 503);
    }
    const startedAt = Date.now();
    // Task lineage — a caller that is executing a task passes `task_id`, so the
    // package can be stamped with it at close (decisions.ts). Caller-supplied
    // only, never derived: an ad-hoc API dispatch has no task and leaves the
    // column NULL. Stripped from the payload so it never reaches the provider.
    const taskRef = typeof b.task_id === "string" ? b.task_id.trim() : "";
    const payload: Record<string, unknown> = taskRef || b.dry_run !== undefined ? { ...b } : b;
    if (taskRef) delete payload.task_id;
    // Route controls are not provider payload — a `dry_run: false` must not
    // reach a provider that validates unknown fields.
    if (payload.dry_run !== undefined) delete payload.dry_run;
    const out = await callConnector(env, id, cred ?? "", payload);
    const duration = Date.now() - startedAt;
    ctx.waitUntil(recordDispatchAudit(env, id, out.ok, out.status, "direct"));
    ctx.waitUntil(closeDispatchDecision(env, decisionId, out.ok, out.error, taskRef || null));
    ctx.waitUntil(recordDispatchLedger(env, id, { ok: out.ok, duration_ms: duration, source: "direct" }));
    return json({ ...out, decision_id: decisionId }, out.ok ? 200 : out.status ?? 502);
  }

  // --- Outbound breaker admin surface ---------------------------------------
  // Read is available to any API key; every mutation is admin-scoped because
  // breaker policy governs what the company may say externally.
  if (path === "/api/v1/ops/breakers" || path === "/api/v1/ops/breakers/reset") {
    const isAdmin = (key!.scopes ?? "").split(",").map((s) => s.trim()).includes("admin");
    if (read) return breakerAdmin(env, path, "GET", {});
    if (!isAdmin) return json({ error: "scope 'admin' required — breaker policy governs outbound" }, 403);
    return breakerAdmin(env, path, req.method, b);
  }

  // --- Social scheduler (Postiz replacement) --------------------------------
  // Postiz's core job — queue a post, publish it at time T — runs natively
  // here: D1 `social_posts` + cron dispatch through callConnector, no 20Gi
  // self-host. Postiz's other value (OAuth UX, media library, analytics UI)
  // is already covered by the conn:* credential library + agent pipeline.
  // Scheduling IS acting-as-the-company → same admin rule as direct dispatch.
  if (path === "/api/v1/social/posts" && req.method === "POST") {
    if (!(key!.scopes ?? "").split(",").map((s) => s.trim()).includes("admin"))
      return json({ error: "scope 'admin' required — scheduled posts publish as the company" }, 403);
    const id = String(b.connector ?? "").toLowerCase();
    if (!CONNECTOR_IDS.includes(id)) return json({ error: `unknown connector '${id}'` }, 400);
    if (pausedChatTarget(id, isHookRoute(id) ? await connCred(env, id) : null) ||
        (id === "ayrshare" && pausedBatch(b.platforms)))
      return json({ ok: false, paused: true, error: CHAT_PAUSED }, 423);
    const payload: Record<string, unknown> = { text: String(b.text ?? "").slice(0, 10000) };
    if (id === "ayrshare") payload.platforms = b.platforms;
    for (const k of ["image_url", "to", "subject", "title", "body", "visibility", "share_now"])
      if (b[k] !== undefined) payload[k] = b[k];
    if (!payload.text && !b.to) return json({ error: "text (or a to/subject pair) required" }, 400);
    const runAt = b.at ? Date.parse(String(b.at)) : Date.now();
    if (!Number.isFinite(runAt)) return json({ error: "at must be an ISO-8601 timestamp" }, 400);
    const r = await env.DB.prepare(
      "INSERT INTO social_posts (connector, payload, run_at, status, attempts, created_at) VALUES (?, ?, ?, 'queued', 0, ?)",
    ).bind(id, JSON.stringify(payload), runAt, Date.now()).run();
    // Queue hot path — second-precision delivery for run_at ≤ 12h; the cron
    // sweep enqueues anything this misses (far-future or failed send).
    ctx.waitUntil(queueSocialPost(env, Number(r.meta.last_row_id), runAt));
    return json({ id: r.meta.last_row_id, connector: id, run_at: runAt, status: "queued" }, 201);
  }
  if (path === "/api/v1/social/posts" && read) {
    const { results } = await env.DB.prepare(
      "SELECT id, connector, payload, run_at, status, attempts, last_error, created_at, posted_at FROM social_posts ORDER BY id DESC LIMIT 100",
    ).all();
    return json({ posts: results });
  }
  const postDel = path.match(/^\/api\/v1\/social\/posts\/(\d+)$/);
  if (postDel && req.method === "DELETE") {
    if (!(key!.scopes ?? "").split(",").map((s) => s.trim()).includes("admin"))
      return json({ error: "scope 'admin' required" }, 403);
    const r = await env.DB.prepare(
      "UPDATE social_posts SET status = 'cancelled' WHERE id = ? AND status = 'queued'",
    ).bind(Number(postDel[1])).run();
    return r.meta.changes
      ? json({ cancelled: true, id: Number(postDel[1]) })
      : json({ error: "post not queued or already dispatched" }, 404);
  }

  // --- Media library --------------------------------------------------------
  // Upload needs 'write' (it only stores bytes — publishing still requires
  // the admin scope on /social/posts); list reads; delete writes.
  if (path === "/api/v1/media" && req.method === "POST") {
    const type = String(b.type ?? "").toLowerCase();
    const isVideo = MEDIA_TYPES_VIDEO.has(type);
    if (!MEDIA_TYPES_IMG.has(type) && !isVideo)
      return json({ error: `unsupported type '${type}' — png, jpeg, webp, gif, avif${env.MEDIA ? ", mp4, mov or webm" : ""}` }, 400);
    if (isVideo && !env.MEDIA)
      return json({ error: "video uploads need R2 media storage — not bound on this deploy" }, 400);
    const dataB64 = String(b.data_b64 ?? "");
    if (!dataB64) return json({ error: "data_b64 required" }, 400);
    const maxBytes = env.MEDIA ? MEDIA_MAX_R2 : MEDIA_MAX_KV;
    if (dataB64.length > Math.ceil((maxBytes * 4) / 3) + 64)
      return json({ error: `file too large (${Math.round(maxBytes / 1048576)}MB max)` }, 413);
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(dataB64), (c) => c.charCodeAt(0));
    } catch {
      return json({ error: "data_b64 is not valid base64" }, 400);
    }
    if (!bytes.length || bytes.length > maxBytes)
      return json({ error: bytes.length ? `file too large (${Math.round(maxBytes / 1048576)}MB max)` : "empty file" }, bytes.length ? 413 : 400);
    const id = crypto.randomUUID();
    const name = String(b.name ?? "").slice(0, 200) || id;
    // Rights provenance is opt-in metadata: absent/empty ⇒ 'unknown', an
    // unrecognised value is a 400 (never a silent guess, never a stored lie).
    if (b.rights_basis != null && String(b.rights_basis).trim() !== "") {
      const raw = String(b.rights_basis).trim().toLowerCase();
      if (!MEDIA_RIGHTS.has(raw))
        return json({ error: `rights_basis must be one of ${[...MEDIA_RIGHTS].join(", ")}` }, 400);
    }
    const rights = mediaRights(b.rights_basis);
    if (env.MEDIA) {
      await env.MEDIA.put(`media/${id}`, bytes, { httpMetadata: { contentType: type } });
    } else {
      await env.EPHEMERAL.put(`media:${id}`, bytes);
    }
    await env.EPHEMERAL.put(`media:${id}:meta`, JSON.stringify({ name, type, size: bytes.length, created: Date.now(), store: env.MEDIA ? "r2" : "kv", rights_basis: rights }));
    return json({ id, name, type, size: bytes.length, rights_basis: rights, url: `${MEDIA_BASE}/media/${id}` }, 201);
  }
  if (path === "/api/v1/media" && read) {
    const keys = await listAll(env.EPHEMERAL, "media:");
    const items: Record<string, unknown>[] = [];
    for (const k of keys) {
      if (!k.name.endsWith(":meta")) continue;
      const raw = await env.EPHEMERAL.get(k.name);
      if (!raw) continue;
      try {
        const id = k.name.slice(6, -5);
        const meta = JSON.parse(raw) as Record<string, unknown>;
        // Derived, not stored: a pre-feature row renders as 'unknown' rather
        // than blank, and the original KV record is never rewritten.
        items.push({ id, url: `${MEDIA_BASE}/media/${id}`, ...meta, rights_basis: mediaRights(meta.rights_basis) });
      } catch {}
    }
    return json({ media: items.sort((a, z) => Number((z as { created?: number }).created ?? 0) - Number((a as { created?: number }).created ?? 0)) });
  }
  const mediaDel = path.match(/^\/api\/v1\/media\/([0-9a-f-]{36})$/);
  if (mediaDel && req.method === "DELETE") {
    await env.MEDIA?.delete(`media/${mediaDel[1]}`);
    await env.EPHEMERAL.delete(`media:${mediaDel[1]}`);
    await env.EPHEMERAL.delete(`media:${mediaDel[1]}:meta`);
    return json({ deleted: true, id: mediaDel[1] });
  }

  // --- SignWell e-sign ------------------------------------------------------
  // The only signing path — credential lives in KV as conn:signwell (bare API
  // key from signwell.com/app → API; prefix "test:" for unlimited free
  // test-mode sends). SignWell's free plan includes a legal production API.
  if (path === "/api/v1/signwell/documents" && read) {
    ctx.waitUntil(ensureSignwellSecret(env));
    return signwell(env, "GET", "/documents/");
  }
  if (path === "/api/v1/signwell/send" && req.method === "POST") {
    if (!b.template_id || !b.signer_email)
      return json({ error: "template_id and signer_email required" }, 400);
    if (b.dry_run !== undefined && typeof b.dry_run !== "boolean")
      return json({ error: "dry_run must be a boolean" }, 400);
    if (b.dry_run === true) {
      const cred = await connCred(env, "signwell");
      if (!cred) return json({ error: "signwell not connected" }, 503);
      return json(await dryRunConnector(env, "signwell", cred, b));
    }
    const r = await signwellSendFromTemplate(env, signwellOptions(b));
    if (!r.connected) return json({ connected: false, ...r.data }, 503);
    return json({ connected: true, ok: r.ok, status: r.status, ...r.data }, r.ok ? 200 : r.status);
  }
  if (path === "/api/v1/signwell/events" && read) {
    const sec = await env.EPHEMERAL.get("signwell:whsec");
    return json({
      events: JSON.parse((await env.EPHEMERAL.get("signwell:events")) ?? "[]"),
      webhook_url: sec ? `${new URL(req.url).origin}/api/v1/signwell/webhook/${sec}` : null,
    });
  }

  return json({ error: "not found" }, 404);
}

// Public receiver for SignWell webhook events (document_completed etc.).
// The secret path segment is generated once; paste the webhook URL (shown by
// GET /signwell/events) into SignWell → API → your application's webhook.
export async function handleSignwellWebhook(
  req: Request, env: Env, path: string,
): Promise<Response> {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const sec = path.split("/").pop() ?? "";
  const expected = await env.EPHEMERAL.get("signwell:whsec");
  if (!expected || sec !== expected) return json({ error: "forbidden" }, 403);
  const event = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const list = JSON.parse((await env.EPHEMERAL.get("signwell:events")) ?? "[]") as unknown[];
  list.unshift({ ...event, received_at: new Date().toISOString() });
  await env.EPHEMERAL.put("signwell:events", JSON.stringify(list.slice(0, 50)));
  return json({ ok: true });
}

// Generates the webhook secret once so the receiver URL is stable — SignWell
// webhooks are configured in their app, not via API, so we just expose the URL.
async function ensureSignwellSecret(env: Env): Promise<void> {
  const cred = await env.EPHEMERAL.get("conn:signwell");
  if (!cred || (await env.EPHEMERAL.get("signwell:whsec"))) return;
  await env.EPHEMERAL.put("signwell:whsec", crypto.randomUUID());
}

// --- Transactional + campaign email (Brevo — the only email path) ----------
// Credential lives in KV as conn:brevo in "sender@domain.com:api_key" form
// (bare key → support@lazynext.com sender), falling back to the
// BREVO_API_KEY worker secret. Free tier: 300 emails/day.
export async function brevoCred(env: Env): Promise<{ from: string; key: string } | null> {
  const cred = (await env.EPHEMERAL.get("conn:brevo")) ?? env.BREVO_API_KEY;
  if (!cred) return null;
  const i = cred.lastIndexOf(":");
  const maybeFrom = i > 0 ? cred.slice(0, i) : "";
  return maybeFrom.includes("@")
    ? { from: maybeFrom, key: cred.slice(i + 1) }
    : { from: env.COMPANY_SENDER ?? "support@lazynext.com", key: cred };
}

export async function brevoSend(
  env: Env, to: string, subject: string, html: string, name?: string,
  headers?: Record<string, string>, tag?: string,
  /**
   * Transport override. Only a dry run passes one (its recording `fetch`), so
   * a preview of `brevo` renders the real request instead of being refused.
   * Real callers omit it and get the global fetch they always got.
   */
  send: typeof globalThis.fetch = globalThis.fetch,
): Promise<{ ok: boolean; status: number; messageId?: string; error?: string }> {
  const cred = await brevoCred(env);
  if (!cred)
    return { ok: false, status: 503, error: "brevo not connected — set it in Settings → Connector library" };
  // config:inbound_addr (e.g. support@reply.lazynext.com) routes every reply
  // through Brevo inbound parse → tickets. Left unset until the receiving
  // subdomain's MX records exist — setting it early would blackhole replies.
  const inboundAddr = (await env.EPHEMERAL.get("config:inbound_addr")) ?? undefined;
  const r = await send("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": cred.key, "content-type": "application/json" },
    body: JSON.stringify({
      sender: { email: cred.from, name: env.COMPANY_NAME ?? "Lazynext" },
      to: [{ email: to, ...(name ? { name } : {}) }],
      subject,
      htmlContent: html,
      ...(headers ? { headers } : {}),
      // tags echo back on every transactional webhook event — the only way a
      // delivered/opened/click event can be attributed to the campaign,
      // sequence stage, or ticket that minted the send.
      ...(tag ? { tags: [tag] } : {}),
      ...(inboundAddr ? { replyTo: { email: inboundAddr, name: (env.COMPANY_NAME ?? "Lazynext") + " Support" } } : {}),
    }),
  });
  const d = (await r.json().catch(() => ({}))) as { messageId?: string; message?: string };
  return { ok: r.ok, status: r.status, messageId: d.messageId, error: d.message };
}

// Hard-blacklist a recipient in Brevo itself (PUT /v3/contacts/{email}) so a
// suppressed address can't be mailed even if our own KV/D1 flags are missed.
// Brevo rejects SMTP sends to blacklisted contacts before they hit the wire.
export async function brevoBlacklist(
  env: Env, email: string,
): Promise<{ ok: boolean; status: number; error?: string }> {
  const cred = await brevoCred(env);
  if (!cred) return { ok: false, status: 503, error: "brevo not connected" };
  const r = await fetch(
    `https://api.brevo.com/v3/contacts/${encodeURIComponent(email)}`,
    {
      method: "PUT",
      headers: { "api-key": cred.key, "content-type": "application/json" },
      body: JSON.stringify({ emailBlacklisted: true }),
    },
  );
  const d = (await r.json().catch(() => ({}))) as { message?: string };
  return { ok: r.ok || r.status === 204, status: r.status, error: d.message };
}

// Add/update a Brevo contact — lead capture for product outbound.
export async function brevoAddContact(
  env: Env, email: string, attrs?: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; error?: string }> {
  const cred = await brevoCred(env);
  if (!cred)
    return { ok: false, status: 503, error: "brevo not connected" };
  const r = await fetch("https://api.brevo.com/v3/contacts", {
    method: "POST",
    headers: { "api-key": cred.key, "content-type": "application/json" },
    body: JSON.stringify({ email, updateEnabled: true, attributes: attrs ?? {} }),
  });
  const d = (await r.json().catch(() => ({}))) as { message?: string };
  return { ok: r.ok || r.status === 204, status: r.status, error: d.message };
}

// --- Marketing-email unsubscribe (CAN-SPAM / GDPR / RFC 8058) ----------------
// Every marketing campaign send carries an HMAC-signed
// per-recipient unsubscribe link. Signing key is API_TOKEN — the product
// worker's PLATFORM_TOKEN holds the same secret, so checker.lazynext.com's
// public /unsubscribe route can verify links this worker minted. A wrong or
// missing sig means the link can't silence anyone but its real recipient.
export async function unsubSig(env: Env, email: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(env.API_TOKEN ?? ""),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const buf = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(email.toLowerCase()));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

export async function unsubUrl(env: Env, email: string): Promise<string> {
  const host = env.COMPANY_PRODUCT_ORIGIN ?? "https://checker.lazynext.com";
  if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new Error("Invalid product origin");
  return `${host}/unsubscribe?email=${
    encodeURIComponent(email.toLowerCase())}&sig=${await unsubSig(env, email)}`;
}

// Operators must establish the appropriate permission basis before a send.
// Waitlist entries are isolated from the campaign audience.
export type ConsentBasis = "opt_in" | "prospect";

export function campaignConsentBasis(
  row: Record<string, unknown> | null | undefined,
): ConsentBasis {
  const raw = String(row?.consent_basis ?? "").trim().toLowerCase();
  return raw === "prospect" ? "prospect" : "opt_in";
}

// The disclosure stays independent of product, discounts and checkout.
const CONSENT_LINE: Record<ConsentBasis, string> = {
  opt_in: `You requested product updates. <a href="{url}">Unsubscribe</a> at any time.`,
  prospect: `This is a business inquiry. You're receiving it ` +
    `because your business email is published on your company's website and ` +
    `this looked relevant to your work. <a href="{url}">Unsubscribe</a> and ` +
    `we won't contact you again.`,
};

// Footer appended to marketing html — opt-out mechanism + why-they-got-it
// disclosure + sender identity/physical postal address (CAN-SPAM). The
// address comes from the COMPANY_ADDRESS worker secret or KV
// config:company_address — ops sets the real value, we never invent one.
// Transactional mail (confirm/verify/reset/report/alerts/trial notices) is
// exempt and deliberately does NOT get this.
export async function marketingFooter(
  env: Env, email: string, basis: ConsentBasis = "opt_in",
): Promise<string> {
  const url = await unsubUrl(env, email);
  const addr = env.COMPANY_ADDRESS ??
    await env.EPHEMERAL.get("config:company_address");
  const safe = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const line = CONSENT_LINE[basis] ?? CONSENT_LINE.opt_in;
  return `<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 12px">` +
    `<p style="font-size:12px;color:#64748b;line-height:1.5">${line.replace("{url}", url)}` +
    `<br>${safe(env.COMPANY_NAME ?? "Lazynext")}${addr ? ` · ${safe(addr)}` : ""}</p>`;
}

// Self-heal guard — migration 013 owns the column; this is only for deploys
// that land before the migration runs. SQLite has no ADD COLUMN IF NOT
// EXISTS, so the guard is a PRAGMA read. One DDL check per isolate; errors
// are swallowed (a racing isolate may have added it, and the read path
// defaults to 'opt_in' when the column is absent) so a schema gap can never
// block a send.
let campaignConsentReady = false;

export async function ensureCampaignConsentColumn(env: Env): Promise<void> {
  if (campaignConsentReady) return;
  try {
    const { results } = await env.DB.prepare(
      "PRAGMA table_info(email_campaigns)").all<{ name?: string }>();
    if (!(results ?? []).some((c) => c?.name === "consent_basis")) {
      await env.DB.prepare(
        "ALTER TABLE email_campaigns ADD COLUMN consent_basis TEXT NOT NULL DEFAULT 'opt_in'",
      ).run();
    }
    campaignConsentReady = true;
  } catch {
    // Never fatal: the send path reads consent_basis with an opt_in default.
  }
}

// Same self-heal shape for the campaign brief (migration 014). One PRAGMA read
// per isolate; a racing isolate may already have added the column, so the
// error is swallowed exactly like the consent guard above.
let campaignBriefReady = false;

export async function ensureCampaignBriefColumn(env: Env): Promise<void> {
  if (campaignBriefReady) return;
  try {
    const { results } = await env.DB.prepare(
      "PRAGMA table_info(email_campaigns)").all<{ name?: string }>();
    if (!(results ?? []).some((c) => c?.name === "brief")) {
      await env.DB.prepare("ALTER TABLE email_campaigns ADD COLUMN brief TEXT").run();
    }
    campaignBriefReady = true;
  } catch {
    // Never fatal here: `parseStoredBrief(undefined)` is null, so the send
    // echoes no brief. A genuinely broken schema still surfaces at insert.
  }
}

// List-Unsubscribe headers give mail clients a native unsubscribe affordance;
// the Post header is RFC 8058 one-click (Gmail/Yahoo bulk-sender requirement).
// Precedence: bulk classifies the mail so providers treat it as bulk (auto-
// responders suppress replies, filters bucket it correctly).
export async function unsubHeaders(
  env: Env, email: string,
): Promise<Record<string, string>> {
  return {
    "List-Unsubscribe": `<${await unsubUrl(env, email)}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    "Precedence": "bulk",
  };
}

// Single mutation path for every unsubscribe surface: KV suppression flag
// (campaigns check it), D1 opt-out (campaign recipient query),
// and the Brevo-side blacklist (last-resort wire block). Idempotent.
export async function unsubscribeEmail(env: Env, email: string): Promise<void> {
  email = email.toLowerCase();
  await env.EPHEMERAL.put(`unsub:${email}`, "1", { expirationTtl: 31_536_000 });
  await env.DB.prepare(
    "UPDATE email_contacts SET subscribed = 0 WHERE email = ?").bind(email).run();
  await brevoBlacklist(env, email).catch(() => {});
}

// --- Educational drafts -------------------------------
// Drafts for manual editorial review only. A waitlist entry is never
// permission to send an email, import a contact or start a campaign.
export const EDUCATION_DRAFTS = [
  {
    subject: "How to read a form check",
    html: "<p>A page can show a confirmation even when the test record is missing. Compare each test submission with the intended inbox before closing the issue.</p>",
  },
  {
    subject: "Try the form with a keyboard",
    html: "<p>Start with Tab. Can you reach the email field, see its label and submit with Enter? Check the page at both a narrow and a wide screen size.</p>",
  },
  {
    subject: "What to include in a release review",
    html: "<p>Record the version, the test destination and what the reviewer still needs to check. Keep the ticket open when the destination cannot be observed.</p>",
  },
];

// --- Brevo inbound event webhook ------------------------------------------
// Closes the deliverability loop: when a recipient hits "Report spam", an
// address hard-bounces, or Brevo marks it blocked/invalid, Brevo POSTs the
// event here and we run the SAME suppression as our own unsubscribe — KV
// flag + D1 opt-out + Brevo blacklist. Path secret (brevo:webhook_secret in
// KV) is the auth: Brevo sends no credentials, so the URL itself is the
// credential. Soft bounces/deferrals are transient and deliberately ignored.
// NOTE on event names: the *registration* enum uses camelCase ("hardBounce",
// "invalid") but the actual POST payloads carry snake_case values
// ("hard_bounce", "invalid_email") — so we normalize before matching.
const BREVO_SUPPRESS_EVENTS = new Set([
  "spam", "complaint", "hardbounce", "invalidemail", "invalid",
  "blocked", "unsubscribed",
]);

// Server-side link fetchers that arrive looking like clicks: mailbox image
// proxies and security scanners prefetch every URL in a message before (or
// without) a human ever seeing it. Deliberately a small explicit list, not
// heuristics or ML — extend it when ops observes a new signature. Matching is
// case-insensitive substring against the User-Agent the webhook saw.
const BOT_UA_PATTERNS = [
  "googleimageproxy", "ggpht", // Gmail image proxy / link fetch
  "yahoomailproxy", "yandex", // Yahoo / Yandex mail proxies
  "outlook", "exchange", // Outlook / Exchange Safe Links style fetches
  "proofpoint", "barracuda", "mimecast", // mail gateways that detonate URLs
  "mailchimp", "bot", "crawler", "spider", "urlscan", // link checkers
  "python-requests", "httpx/", "curl/", "wget", // scripting clients
  "headlesschrome", "phantomjs", "prefetch", // headless / prefetch clients
];

// Classify one Brevo event. `click` is the only high-intent signal we act on;
// this decides whether a click is real product interest, an unsubscribe
// footer fetch (opt-out housekeeping — never engagement), or a bot/prefetch.
// Proven live 2026-11-05: campaign 9's only "click" was a mail scanner
// fetching /unsubscribe 4m17s after send — the recipient stayed subscribed,
// so the handler was never reached. Counting that as engagement is a lie.
export function classifyClick(
  ev: { event?: string; link?: string | null; ts_epoch?: number },
  meta: { method?: string; userAgent?: string | null; sentAtEpoch?: number } = {},
  date?: string,
): { kind: "not_click" } | { kind: "human"; stamp: string }
  | { kind: "unsubscribe" } | { kind: "bot"; reason: string } {
  const name = (ev.event ?? "").toLowerCase().replace(/[_-]/g, "");
  if (name !== "click") return { kind: "not_click" };
  // A HEAD probe is a prefetch by definition — no human "clicks" via HEAD.
  if ((meta.method ?? "").toUpperCase() === "HEAD")
    return { kind: "bot", reason: "head-request" };
  const ua = (meta.userAgent ?? "").toLowerCase();
  const uaHit = BOT_UA_PATTERNS.find((p) => ua.includes(p));
  if (uaHit) return { kind: "bot", reason: `scanner-user-agent:${uaHit}` };
  const link = ev.link ?? "";
  const unsubTarget = /\/unsubscribe\b|%2funsubscribe/i.test(link);
  if (unsubTarget) {
    // An unsubscribe hit within ~10s of the send is an automated
    // "safe unsubscribe" fetch — nobody opens, reads, and opts out that fast.
    // Later unsubscribe clicks stay classified 'unsubscribe' (possibly a real
    // human opting out, still not product engagement) so the two are
    // distinguishable in the event log.
    if (typeof ev.ts_epoch === "number" &&
        typeof meta.sentAtEpoch === "number" &&
        ev.ts_epoch - meta.sentAtEpoch >= 0 &&
        ev.ts_epoch - meta.sentAtEpoch < 10)
      return { kind: "bot", reason: "unsubscribe-within-10s-of-send" };
    return { kind: "unsubscribe" };
  }
  const day = (date ?? new Date().toISOString()).slice(0, 10);
  return {
    kind: "human",
    stamp: /trial|checkout/i.test(link) ? `clicked-trial:${day}` : `clicked:${day}`,
  };
}

// Lead promotion from raw Brevo events. Returns the crm_leads notes stamp or
// null; only a click classified 'human' promotes. The stamp mirrors the format
// ops used when this ran manually ("clicked-trial:<date>"), so old and new
// rows read the same; non-trial links get plain "clicked:<date>".
export function leadEngagement(
  ev: { event?: string; link?: string | null; ts_epoch?: number },
  date?: string,
  meta: { method?: string; userAgent?: string | null; sentAtEpoch?: number } = {},
): string | null {
  const verdict = classifyClick(ev, meta, date);
  return verdict.kind === "human" ? verdict.stamp : null;
}

// Honest engagement roll-up for GET /api/v1/marketing/stats. After the
// classifier above, email_events records a filtered-out click as its own
// event value: 'click_bot' (UA/HEAD/timing) or 'click_unsubscribe' (the
// opt-out footer link). Rows still recorded as 'click' passed the filter —
// historical rows predate it, so the field is as honest as the record.
export function engagementSummary(
  totals: { event?: string | null; c?: number | null }[] | null | undefined,
): { human_clicks: number; bot_clicks: number; unsubscribe_clicks: number } {
  let human = 0, bot = 0, unsub = 0;
  for (const row of totals ?? []) {
    const n = Number(row.c ?? 0);
    if (row.event === "click") human += n;
    else if (row.event === "click_bot") bot += n;
    else if (row.event === "click_unsubscribe") unsub += n;
  }
  return { human_clicks: human, bot_clicks: bot, unsubscribe_clicks: unsub };
}

// The stats response body, kept pure so the route and its tests share one
// shape. Additive only: totals/by_tag/recent are byte-for-byte the raw rows.
export function marketingStatsBody(
  totals: unknown, byTag: unknown, recent: unknown,
): Record<string, unknown> {
  return {
    totals, by_tag: byTag, recent,
    ...engagementSummary(totals as { event?: string; c?: number }[]),
    // Gmail (and friends) proxy images server-side, so unique_opened fires
    // when the proxy fetches a pixel — whether or not a human ever looked at
    // the message. Open counts are inflated by construction; treat them as a
    // delivery signal, not attention.
    opens_are_proxy_inflated: true,
  };
}

// Campaign bodies advertise product links; stamp them so a real click is
// unambiguous and attributable to the campaign it came from. Only the product
// host is rewritten, and the unsubscribe footer link is deliberately excluded
// — it stays a clean, first-party, HMAC-signed URL (rewriting it would make
// an opt-out look like tracked engagement). Idempotent: re-running the same
// send path cannot double-stamp.
const UTM_PRODUCT_HOST = "checker.lazynext.com";

export function addCampaignUtm(html: string, campaignId: number | string): string {
  return String(html ?? "").replace(
    /href=("|')([^"']+)\1/gi,
    (whole: string, quote: string, rawHref: string) => {
      // HTML attributes escape '&' as '&amp;'; decode for parsing, re-escape
      // on output so the markup stays valid.
      const href = rawHref.replace(/&amp;|&#38;/g, "&");
      let u: URL;
      try { u = new URL(href); } catch { return whole; }
      if (u.hostname.toLowerCase() !== UTM_PRODUCT_HOST) return whole;
      if (u.pathname.replace(/\/+$/, "") === "/unsubscribe") return whole;
      u.searchParams.set("utm_source", "email");
      u.searchParams.set("utm_medium", "campaign");
      u.searchParams.set("utm_campaign", String(campaignId));
      return `href=${quote}${u.toString().replace(/&/g, "&amp;")}${quote}`;
    },
  );
}

export async function handleBrevoWebhook(
  req: Request, env: Env, path: string,
): Promise<Response> {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const sec = path.split("/").pop() ?? "";
  const expected = await env.EPHEMERAL.get("brevo:webhook_secret");
  if (!expected || sec !== expected) return json({ error: "forbidden" }, 403);
  const body = await req.json().catch(() => ({})) as
    { event?: string; email?: string; tag?: string; tags?: string[] | string;
      ts_epoch?: number; link?: string;
      events?: { event?: string; email?: string; tag?: string; tags?: string[] | string;
        ts_epoch?: number; link?: string }[] }
    | { event?: string; email?: string; tag?: string; tags?: string[] | string;
        ts_epoch?: number; link?: string }[];
  // Brevo sends one object per event; a `batched` webhook (not enabled today)
  // would deliver an array or {events:[...]} — handle all shapes.
  const events: { event?: string; email?: string; tag?: string;
    tags?: string[] | string; ts_epoch?: number; link?: string }[] =
    Array.isArray(body)
      ? body
      : Array.isArray(body?.events) ? body.events : [body];
  const list = JSON.parse(
    (await env.EPHEMERAL.get("brevo:events")) ?? "[]") as unknown[];
  let suppressedAny = false;
  // What the click classifier needs beyond the payload: the request shape
  // (webhook only accepts POST, but the check is cheap and explicit) and the
  // caller's UA — Brevo forwards the recipient's fetch UA when available.
  const method = req.method;
  const userAgent = req.headers.get("user-agent");
  // Send time per campaign tag, fetched lazily at most once per batch. Used
  // only by the "unsubscribe within 10s of send" prefetch heuristic; a tag
  // that isn't campaign:<id> or a missing row simply skips that check.
  const sentAtByTag = new Map<string, number | undefined>();
  const sentAtFor = async (tag: string | null): Promise<number | undefined> => {
    if (!tag) return undefined;
    if (sentAtByTag.has(tag)) return sentAtByTag.get(tag);
    let epoch: number | undefined;
    const m = tag.match(/^campaign:(\d+)$/);
    if (m) {
      const row = await env.DB.prepare(
        "SELECT sent_at FROM email_campaigns WHERE id = ?")
        .bind(Number(m[1])).first<{ sent_at?: string | null }>()
        .catch(() => null);
      const ms = row?.sent_at ? Date.parse(row.sent_at) : NaN;
      if (Number.isFinite(ms)) epoch = ms / 1000;
    }
    sentAtByTag.set(tag, epoch);
    return epoch;
  };
  for (const ev of events) {
    const email = (ev.email ?? "").trim().toLowerCase();
    const name = (ev.event ?? "").toLowerCase().replace(/[_-]/g, "");
    const suppress = BREVO_SUPPRESS_EVENTS.has(name) && email.includes("@");
    if (suppress) { await unsubscribeEmail(env, email); suppressedAny = true; }
    // Engagement log — suppress events land here too, so email_events is the
    // single queryable record of every Brevo callback (deliverability AND
    // engagement). tag comes from brevoSend's tags[] — campaign:<id>,
    // seq:<stage>, ticket:<id>, trial:reminder, monitor:alert, manual.
    const tag = ev.tag
      ?? (Array.isArray(ev.tags) ? ev.tags[0] : ev.tags) ?? null;
    // A raw 'click' is not automatically a human. Classify first, then record
    // the verdict as a distinct event value so the event log never claims
    // engagement a mail scanner produced: 'click' (human, passed the filter),
    // 'click_bot' (UA/HEAD/timing prefetch) or 'click_unsubscribe' (the
    // opt-out footer link — housekeeping, never product engagement).
    const isClick = name === "click";
    const verdict = classifyClick(ev, {
      method,
      userAgent,
      sentAtEpoch: isClick ? await sentAtFor(tag) : undefined,
    });
    const eventValue = verdict.kind === "bot" ? "click_bot"
      : verdict.kind === "unsubscribe" ? "click_unsubscribe"
      : (ev.event ?? "unknown");
    await env.DB.prepare(
      "INSERT INTO email_events (event, email, tag, ts_epoch, link) VALUES (?, ?, ?, ?, ?)",
    ).bind(eventValue, email || null, tag,
      typeof ev.ts_epoch === "number" ? ev.ts_epoch : null,
      ev.link ?? null).run().catch(() => {});
    // Clickers are hot leads — promote them in crm_leads so the funnel +
    // briefings see engagement without a manual stamp. Guarded so a late
    // click can't demote a converted/customer/unsubscribed row and a second
    // click on the same lead doesn't double-stamp the notes. ONLY a human
    // product click promotes: a prefetch or an unsubscribe fetch must never
    // turn a lead 'engaged' (that is how campaign 9's numbers lied).
    const stamp = email && verdict.kind === "human" ? verdict.stamp : null;
    if (stamp) {
      const promoted = await env.DB.prepare(
        "UPDATE crm_leads SET status='engaged', "
        + "notes = COALESCE(notes,'') || ? WHERE email = ? "
        + "AND status NOT IN ('engaged','customer','converted',"
        + "'disqualified','unsubscribed')",
      ).bind(` | ${stamp}`, email).run().catch(() => null);
      if (promoted?.meta?.changes) {
        await env.DB.prepare(
          "INSERT INTO bus_messages (channel, payload, created_at) VALUES ('leads.events', ?, datetime('now'))",
        ).bind(JSON.stringify({
          type: "lead_engaged", email, stamp, tag,
          link: ev.link ?? null,
        })).run().catch(() => {});
      }
    }
    list.unshift({ event: ev.event, classified: eventValue, email, tag,
      suppressed: suppress, received_at: new Date().toISOString() });
  }
  await env.EPHEMERAL.put("brevo:events", JSON.stringify(list.slice(0, 50)));
  return json({ ok: true, suppressed: suppressedAny });
}

// --- Brevo inbound parse → support tickets -----------------------------------
// A dedicated receiving subdomain (e.g. reply.lazynext.com, MX →
// inbound1/2.sendinblue.com) delivers every parsed message to this webhook as
// {items:[...]}. New mail → new ticket + ONE ack carrying [#id]; a reply whose
// subject carries [#id] appends to that ticket and gets NO ack — that asymmetry
// is what keeps the ack loop bounded. Path secret is the same
// brevo:webhook_secret as /brevo/events/.
//
// The subject ref is not always ours: `[#123]` is what we mint, but real mail
// arrives via a provider that stamps its own form — Zoho Desk writes
// `[## 26153 ##]` — so the parser accepts every bracket form (see the ref regex
// in parseInboundItem). Missing those minted a duplicate ticket for a reply
// that should have threaded (docs/ops/support-ticket-gap-2026-12-14.md).
//
// A subject tag is also not the ONLY way in. The tag is the only ref we can
// match exactly — `InReplyTo`/`References` do reach us in `Headers`, but
// `support_tickets` has no `message_id` column to join them against — so any
// reply that drops our tag used to mint a fresh ticket AND a fresh ack. Since
// the ack gap doc's option (c), a no-ref mail is instead folded onto the
// sender's NEWEST still-open ticket when that ticket moved inside
// INBOUND_THREAD_FALLBACK_DAYS (see findRecentOpenTicket below). The accepted
// trade, taken deliberately: a genuinely different second topic from the same
// address inside that window lands in the open thread instead of starting its
// own. One-mail-one-thread becomes one-address-one-thread inside the window —
// the right model for a support inbox, and it needs no LLM guess at novelty.
//
// Accepted mail publishes `support.inbound`. Skipped mail (malformed From:,
// mailer-daemon/no-reply, Auto-Submitted, Precedence: bulk) publishes
// `support.inbound.skipped` with the reason — skips used to be silent, which is
// how a dropped customer message went unseen for weeks.
//
// Sender authentication (2026-11-30): Brevo's inbound-parse payload carries the
// message's COMPLETE raw header set in `Headers`. The doc's "string or []string"
// wording describes the array ELEMENTS, not the container: in the sample payload
// `Headers` is a name → value(s) object, and a value is a string when the header
// appears once and a string[] when it repeats (e.g. `Received`). We also accept
// an array of full `"Name: value"` lines, because reading the container as the
// wrong shape is exactly how `dmarc=pass` went unseen on every real mail
// (docs/ops/inbound-ack-gap-2026-12-14.md) — `normalizeInboundHeaders` below is
// the one place that knows the shapes. `Authentication-Results`,
// `ARC-Authentication-Results`, `Received-SPF` and `DKIM-Signature` therefore
// all reach us intact; `Spam.Score` is rspamd-computed and is explicitly NOT a
// sender-auth verdict ("it's not extracted from the headers"). Before this the
// handler had no sender authentication whatsoever.
//
// We never DROP unauthenticated mail — a false positive here silently loses a
// real customer. Instead an unauthenticated sender is annotated in the stored
// body (`[unauthenticated-sender] spf=… dkim=… dmarc=…`) and deprioritised, and
// gets NO auto-ack: replying to a party we could not authenticate is how a
// forged `From:` turns us into a backscatter amplifier.
//
// Threat-model honesty: this is defence in depth, not the gate — the path
// secret is the gate, and whoever holds it controls the entire payload,
// including any header. What this stops is a third party who can only send
// MAIL to support@reply.lazynext.com with a forged `From:`. Their one free move
// there — slipping their own `Authentication-Results: … dmarc=pass` next to the
// receiving MTA's real one — is closed by the conflict rule in authVerdict()
// below: a header set that disagrees with itself is never treated as a pass.
type InboundAuth = {
  spf: string;
  dkim: string;
  dmarc: string;
  present: boolean;
  authenticated: boolean;
};

// One mechanism's verdict across every value we were handed. More than one
// distinct value means the header set contradicts itself, so we refuse to read
// it as a pass rather than picking the friendliest answer.
function authVerdict(values: string[], mech: string): string | null {
  const seen = new Set<string>();
  const re = new RegExp(`(?:^|[\\s;])${mech}\\s*=\\s*([a-z]+)`, "gi");
  for (const v of values) for (const m of v.matchAll(re)) seen.add(m[1].toLowerCase());
  if (!seen.size) return null;
  return seen.size === 1 ? [...seen][0] : "conflicting";
}

// ONE place that knows the shapes `Headers` arrives in, so no consumer ever
// reads the raw container. Produces name → values (lowercased names, arrival
// order, repeats kept as separate values):
//   1. array of full header lines — `["Authentication-Results: mx; dmarc=pass …",
//      "DKIM-Signature: v=1; …"]`. The REAL Brevo shape on the wire, and the one
//      the old `Object.entries()` read as keys "0","1","2" — so every inbound
//      mail logged `no-auth-headers-present` while the pass sat in `headers["0"]`.
//   2. object with string values — name → "value" (documented single header).
//   3. object with array values — name → ["v1","v2"] (documented repeat).
//   4. anything else (missing/null/number) — empty map, never a throw: an
//      unreadable header block must degrade to "unauthenticated", not a 500
//      that turns into a Brevo retry loop.
// Line splitting takes the FIRST ": " only — DKIM `b=` payloads and ARC chains
// carry ": " inside the value, and truncating there would silently drop the
// `dmarc=` token that decides the verdict. A line with no ": " separator has no
// header name to key on and is skipped.
export function normalizeInboundHeaders(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const add = (rawName: unknown, rawValue: unknown) => {
    const n = String(rawName ?? "").trim().toLowerCase();
    if (!n) return;
    const vals = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const v of vals) {
      if (v == null) continue;
      const s = String(v).trim();
      if (s) (out[n] ??= []).push(s);
    }
  };
  if (Array.isArray(raw)) {
    for (const line of raw) {
      if (typeof line !== "string") continue;
      const at = line.indexOf(": ");
      // A line ending in ":" with nothing after it (rare, but real header
      // blocks have empty headers) still names the header; keep it as "".
      const sep = at >= 0 ? at : (line.endsWith(":") ? line.length - 1 : -1);
      if (sep < 0) continue;
      add(line.slice(0, sep), line.slice(sep + (at >= 0 ? 2 : 1)));
    }
  } else if (raw && typeof raw === "object") {
    // An entry that is itself a {Name, Value} object (some relay rewrites) is
    // honoured too; anything else is a name → value(s) map.
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const o = v as Record<string, unknown> | null;
      if (o && typeof o === "object" && !Array.isArray(o) && ("Name" in o || "Value" in o))
        add(o.Name ?? o.name, o.Value ?? o.value);
      else add(k, v);
    }
  }
  return out;
}

export function inboundSenderAuth(headers: Record<string, string[]>): InboundAuth {
  const ar = [
    ...(headers["authentication-results"] ?? []),
    ...(headers["arc-authentication-results"] ?? []),
  ];
  // Received-SPF is the fallback evidence when no Authentication-Results
  // header survived: its leading token IS the verdict.
  const receivedSpf = (headers["received-spf"] ?? [])
    .map((v) => (/^\s*([a-z]+)/i.exec(v)?.[1] ?? "").toLowerCase())
    .filter(Boolean);
  const spf = authVerdict(ar, "spf")
    ?? (receivedSpf.length ? (new Set(receivedSpf).size === 1 ? receivedSpf[0] : "conflicting") : null);
  const dkim = authVerdict(ar, "dkim");
  const dmarc = authVerdict(ar, "dmarc");
  // Authenticated means the From: header itself is vouched for. A DMARC pass
  // is that by definition (it enforces From alignment). ONLY WHEN NO DMARC
  // VERDICT EXISTS AT ALL do SPF+DKIM together stand in — the practical
  // equivalent mail clients accept for domains that publish no DMARC record.
  // Two things are deliberately not authentication: SPF alone (it covers the
  // envelope sender, not the From: header) and SPF+DKIM when DMARC *did* report
  // — a failing DMARC with passing SPF+DKIM is precisely the aligned-spoof
  // signature, so it must not be rescued by the fallback. Deliberately lenient
  // in the one direction that matters: a customer domain with no DMARC record
  // still gets their ack.
  const present = !!(ar.length || receivedSpf.length);
  const spfV = spf ?? "none";
  const dkimV = dkim ?? "none";
  const dmarcV = dmarc ?? "none";
  const authenticated = dmarcV === "pass"
    || (dmarcV === "none" && spfV === "pass" && dkimV === "pass");
  return {
    spf: spfV,
    dkim: dkimV,
    dmarc: dmarcV,
    present,
    authenticated,
  };
}

// Stored-body marker, "" when the sender authenticated. When the payload
// carried no authentication evidence at all the verdict fields would be
// meaningless, so name that condition instead of printing three `none`s.
export function inboundAuthMarker(a: InboundAuth): string {
  if (a.authenticated) return "";
  return a.present
    ? `[unauthenticated-sender] spf=${a.spf} dkim=${a.dkim} dmarc=${a.dmarc}`
    : "[unauthenticated-sender] no-auth-headers-present";
}

type InboundParsed = {
  id: string | null;
  from: string;
  subject: string;
  body: string;
  // Why this mail is not a ticket, null when it is one. Named instead of the
  // old boolean so a skip can say WHY it was dropped: a discarded message used
  // to leave no trace at all (docs/ops/support-ticket-gap-2026-12-14.md).
  skipReason: "malformed-from" | "auto-sender" | "auto-submitted" | "precedence" | null;
  spamScore: number;
  ticketRef: number | null;
  auth: InboundAuth;
};

export function parseInboundItem(item: Record<string, unknown>): InboundParsed {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const pick = (o: unknown, ...ks: string[]) => {
    const r = (o ?? {}) as Record<string, unknown>;
    for (const k of ks) {
      const v = str(r[k]).trim();
      if (v) return v;
    }
    return "";
  };
  const from = pick(item.From, "Address", "address", "Email", "email")
    || pick(item, "From", "from", "Sender", "sender");
  const subject = pick(item, "Subject", "subject");
  const html = pick(item, "RawHtmlBody", "HtmlBody", "rawHtmlBody");
  const body = (
    pick(item, "ExtractedMarkdownMessage", "extractedMarkdownMessage")
    || pick(item, "RawTextBody", "TextBody", "rawTextBody")
    || html.replace(/<[^>]+>/g, " ")
  ).replace(/\s+/g, " ").trim().slice(0, 8000);
  // `Headers` arrives in several shapes (see normalizeInboundHeaders) — the
  // array-of-lines form is what Brevo actually sends, and reading it as a map
  // is the defect this fixes. Every value is collected: the auth headers must
  // not be flattened to the string "a,b" or the last duplicate silently wins.
  const headers = normalizeInboundHeaders(item.Headers ?? item.headers);
  // Observability the diagnosis asked for: the NAMES only — values carry DKIM
  // signatures and recipient addresses — so a wrong-shape regression can never
  // again hide behind a `no-auth-headers-present` marker with no trace of what
  // actually arrived. One line per mail.
  console.log(`inbound header keys=${Object.keys(headers).join(",") || "(none)"}`);
  const h1 = (n: string) => headers[n]?.[0] ?? "";
  // Why this mail is not a ticket, null when it is one. The SET of skipped mail
  // is exactly what the old single `auto` boolean covered — only the label is
  // new, so a skip can say which rule fired on the bus (support.inbound.skipped).
  // Ordered most- to least-specific: a mail can trip several rules at once.
  const skipReason: InboundParsed["skipReason"] =
    !from.includes("@") ? "malformed-from"
      : /mailer[-_.]?daemon|postmaster|no[-_.]?reply|donotreply|bounce/i.test(from) ? "auto-sender"
        : (!!h1("auto-submitted") && h1("auto-submitted") !== "no") ? "auto-submitted"
          : /^(bulk|list|junk)$/i.test(h1("precedence")) ? "precedence"
            : null;
  // The thread tag in a reply subject. One regex covers every ref form we can
  // plausibly receive — `[#123]` (ours, no closing hash), Zoho Desk's
  // `[## 26153 ##]` and `[##26153##]`, and the spaced single-hash `[# 123 #]` /
  // `[#123 #]`:
  //   \[ #{1,2} \s* (\d{1,9}) \s* #{0,2} \]
  // The trailing hash pair is OPTIONAL because our own ack tag ends at the
  // bracket while the provider forms close with hashes. The id stays bounded to
  // 9 digits — a 12-digit number is not one of our tickets, and accepting it
  // would append a stranger's mail to a real ticket. exec() takes the FIRST
  // match in the subject, so a subject quoting an older ticket still threads
  // onto the one it leads with.
  const ref = /\[#{1,2}\s*(\d{1,9})\s*#{0,2}\]/.exec(subject);
  const rawSpam = item.SpamScore ?? item.spamScore;
  return {
    id: pick(item, "MessageId", "messageId", "Uuid", "uuid") || null,
    from: from.toLowerCase(),
    subject: subject.slice(0, 200),
    body,
    skipReason,
    spamScore: typeof rawSpam === "number" && isFinite(rawSpam) ? rawSpam : Number(rawSpam) || 0,
    ticketRef: ref ? Number(ref[1]) : null,
    auth: inboundSenderAuth(headers),
  };
}

// Unauthenticated mail is never skipped — it is stored, marked, and floored to
// low priority so a human sees it without it outranking authenticated mail.
export function classifyInbound(p: InboundParsed): { action: "skip" | "thread" | "ticket"; priority: string } {
  if (p.skipReason) return { action: "skip", priority: "normal" };
  const low = p.spamScore >= 5 || !p.auth.authenticated;
  if (p.ticketRef != null) return { action: "thread", priority: low ? "low" : "normal" };
  return { action: "ticket", priority: low ? "low" : "normal" };
}

// --- no-ref threading fallback (the ack gap doc's option (c)) ----------------
// How long a sender's still-open ticket keeps absorbing their tagless replies.
// Beyond it the conversation is over and a new mail is a new ticket — a reply
// six months later must not resurrect a stale thread.
export const INBOUND_THREAD_FALLBACK_DAYS = 30;

/**
 * Kill switch for the no-ref fallback: `config:inbound_thread_fallback`.
 * `"off"` (trimmed, case-insensitive) disables it; anything else — including a
 * missing key — leaves it ON. A KV read FAILURE also resolves to on, on
 * purpose: this is duplicate-ticket de-duplication, not a security control, so
 * failing closed would only resurrect the defect the fallback exists to
 * remove. Read the same way `observerModeEnabled` reads `config:observer_mode`.
 */
export async function inboundThreadFallbackEnabled(env: Env): Promise<boolean> {
  let flag: string | null | undefined;
  try {
    flag = await env.EPHEMERAL.get("config:inbound_thread_fallback");
  } catch (err) {
    console.error(`[inbound] config read failed; thread fallback stays on: ${err instanceof Error ? err.message : String(err)}`);
    return true;
  }
  return String(flag ?? "").trim().toLowerCase() !== "off";
}

/**
 * The ticket a tagless reply from `from` belongs to: the NEWEST ticket from that
 * exact address that is still open or pending and moved inside
 * INBOUND_THREAD_FALLBACK_DAYS. Closed/resolved tickets are finished
 * conversations and never absorb new mail. The address match is
 * `lower(email)` against a trimmed lowercase argument, so case never crosses a
 * thread and one sender can never land on another's ticket. A read failure
 * returns null, which makes the caller mint a ticket — today's behaviour.
 */
export async function findRecentOpenTicket(env: Env, from: string): Promise<number | null> {
  const addr = String(from ?? "").trim().toLowerCase();
  if (!addr.includes("@")) return null;
  try {
    const row = await env.DB.prepare(
      `SELECT id FROM support_tickets
        WHERE lower(trim(email)) = ? AND status IN ('open','pending')
          AND datetime(updated_at) >= datetime('now', ?)
        ORDER BY datetime(updated_at) DESC, id DESC LIMIT 1`,
    ).bind(addr, `-${INBOUND_THREAD_FALLBACK_DAYS} days`).first<{ id: number }>();
    return row?.id ?? null;
  } catch (err) {
    console.error(`[inbound] thread lookup failed; minting a ticket: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

export async function handleBrevoInbound(
  req: Request, env: Env, ctx: ExecutionContext, path: string,
): Promise<Response> {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const sec = path.split("/").pop() ?? "";
  const expected = await env.EPHEMERAL.get("brevo:webhook_secret");
  if (!expected || sec !== expected) return json({ error: "forbidden" }, 403);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const items = Array.isArray(body?.items)
    ? (body.items as Record<string, unknown>[])
    : body && typeof body === "object" && (body.Subject || body.From) ? [body] : [];
  let processed = 0;
  const results: Record<string, unknown>[] = [];
  for (const raw of items.slice(0, 50)) {
    const p = parseInboundItem(raw);
    const d = classifyInbound(p);
    if (d.action === "skip") {
      // A skip used to be SILENT — no bus row, no log line — so a dropped
      // customer message left zero trace; that is how the Startup Zone gap went
      // unseen for weeks (docs/ops/support-ticket-gap-2026-12-14.md). Every skip
      // is now observable: one bus row on `support.inbound.skipped` plus one
      // structured log line. Both are best-effort — a publish failure must never
      // fail the webhook, so it is caught exactly like the support.inbound write
      // below, and the log line is the durable record if the bus is down.
      const reason = p.skipReason ?? "unknown";
      const at = new Date().toISOString();
      results.push({ from: p.from, skipped: true, reason });
      console.warn(JSON.stringify({
        event: "support_inbound_skipped", reason, from: p.from, subject: p.subject, at,
      }));
      await publishToBus(
        env, ctx, "support.inbound.skipped",
        JSON.stringify({ reason, from: p.from, subject: p.subject, at }),
      ).catch(() => {});
      continue;
    }
    // Provenance marker + the skip-ack condition. Recorded for every mail we
    // store; "" for an authenticated sender, so their ticket is unchanged.
    const authMark = inboundAuthMarker(p.auth);
    const storedBody = authMark ? `${authMark}\n${p.body}`.slice(0, 20000) : p.body;
    // Dedup before the write: Brevo retries a non-2xx webhook, so an
    // at-least-once delivery must not mint duplicate tickets.
    if (p.id) {
      const seen = `brevo:inseen:${p.id}`;
      if (await env.EPHEMERAL.get(seen)) { results.push({ from: p.from, duplicate: true }); continue; }
      await env.EPHEMERAL.put(seen, "1", { expirationTtl: 172800 });
    }
    let ticketId: number | null = p.ticketRef;
    // Where the thread came from: the subject tag we (or a helpdesk) put there,
    // or the sender's own recent open ticket. Recorded on the bus so an audit
    // can see whether the fallback is firing, and how often — a fallback that
    // silently took over would hide the fact that customers are not quoting the
    // tag at all.
    let threadSource: "subject_ref" | "sender_recent" | null = null;
    if (d.action === "thread" && ticketId != null) threadSource = "subject_ref";
    // No tag: fold onto the sender's newest open ticket, if one is recent
    // enough. Runs BEFORE the insert so a reply never mints a duplicate, and a
    // fallback thread never acks — the thread branch has no send at all.
    //
    // Gated on `p.ticketRef == null` rather than on a null `ticketId`: a
    // subject naming a ticket that no longer exists keeps today's behaviour
    // (mint a new one) instead of silently landing somewhere the sender never
    // asked for.
    if (p.ticketRef == null && await inboundThreadFallbackEnabled(env)) {
      const recent = await findRecentOpenTicket(env, p.from);
      if (recent != null) {
        ticketId = recent;
        threadSource = "sender_recent";
      }
    }
    if (ticketId != null) {
      // One existence check for both sources: a tag naming a ticket that is
      // gone (or a fallback target deleted between lookup and write) mints a
      // ticket instead of appending to nothing.
      const hit = await env.DB.prepare("SELECT id FROM support_tickets WHERE id = ?")
        .bind(ticketId).first<{ id: number }>().catch(() => null);
      if (hit) {
        await env.DB.prepare(
          "UPDATE support_tickets SET body = substr(body || '\n\n--- reply ' || datetime('now') || ' ---\n' || ?, 1, 20000), status = 'open', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), priority = CASE WHEN ? = 'low' THEN 'low' ELSE priority END WHERE id = ?",
        ).bind(storedBody, d.priority, ticketId).run();
      } else {
        ticketId = null;
        threadSource = null;
      }
    }
    if (ticketId == null) {
      const res = await env.DB.prepare(
        "INSERT INTO support_tickets (subject, email, body, status, priority) VALUES (?, ?, ?, 'open', ?)",
      ).bind(p.subject || "(no subject)", p.from, storedBody, d.priority).run();
      ticketId = Number(res.meta.last_row_id);
      // One ack, carrying the thread tag — a reply to it lands in the
      // thread branch and gets no ack of its own. Reply-To routing into the
      // inbound domain only happens once config:inbound_addr is set.
      //
      // Only an AUTHENTICATED sender is acked: auto-replying to a party whose
      // From: we could not verify is how a forged address turns this mailbox
      // into a backscatter amplifier. The ticket is still created above.
      if (p.auth.authenticated) {
        await brevoSend(
          env, p.from,
          `Re: ${p.subject.slice(0, 120) || "your message"} [#${ticketId}]`,
          `<p>Thanks for writing in — this is ticket <b>#${ticketId}</b>. An agent is on it; replying to this email adds to the thread.</p>`,
          undefined, undefined, `ticket:${ticketId}`,
        );
      }
    }
    processed++;
    const threaded = threadSource != null;
    results.push({
      from: p.from, ticket: ticketId, threaded,
      ...(threaded ? { thread_source: threadSource } : {}),
      authenticated: p.auth.authenticated, acked: p.auth.authenticated && !threaded,
      ...(authMark ? { auth_mark: authMark } : {}),
    });
    await publishToBus(
      env, ctx, "support.inbound",
      JSON.stringify({
        from: p.from, subject: p.subject, ticket_id: ticketId, threaded,
        // Added, not renamed: `threaded` keeps its meaning, the source says
        // which path produced it so a future audit can count fallback hits.
        ...(threaded ? { thread_source: threadSource } : {}),
        authenticated: p.auth.authenticated, ...(authMark ? { auth_mark: authMark } : {}),
      }),
    ).catch(() => {});
  }
  return json({ ok: true, processed, results });
}
function signwellOptions(b: Record<string, unknown>) {
  return {
    template_id: String(b.template_id),
    signer_email: String(b.signer_email),
    signer_name: b.signer_name ? String(b.signer_name) : undefined,
    subject: b.subject ? String(b.subject) : undefined,
    recipient_id: b.recipient_id ? String(b.recipient_id) : undefined,
    placeholder_name: b.placeholder_name ? String(b.placeholder_name) : undefined,
  };
}

// SignWell takes the template, recipient and mode through a shared transport.
// Returns {connected:false} when no credential is set.
async function signwellFetch(
  env: Env, method: string, endpoint: string, body?: Record<string, unknown>,
  transport: typeof fetch = fetch,
): Promise<{ connected: boolean; ok: boolean; status: number; data: Record<string, unknown> }> {
  const cred = await env.EPHEMERAL.get("conn:signwell");
  if (!cred) return { connected: false, ok: false, status: 503, data: { error: "signwell not connected — set it in Settings → Connector library" } };
  const test = cred.startsWith("test:");
  const key = test ? cred.slice(5) : cred;
  if (test && body) body = { ...body, test_mode: true };
  const r = await transport(`https://www.signwell.com/api/v1${endpoint}`, {
    method,
    headers: { "X-Api-Key": key, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return { connected: true, ok: r.ok, status: r.status, data };
}

async function signwell(
  env: Env, method: string, endpoint: string, body?: Record<string, unknown>,
): Promise<Response> {
  const r = await signwellFetch(env, method, endpoint, body);
  if (!r.connected) return json({ connected: false, ...r.data }, 503);
  return json({ connected: true, ok: r.ok, status: r.status, ...r.data }, r.ok ? 200 : r.status);
}

// Send a template document for signature — shared by /api/v1/signwell/send and
// the billing activation hook (config:signwell_template). SignWell requires
// each recipient's placeholder_name to match a named placeholder on the
// template, so the template is fetched and the signer maps to the first
// placeholder unless an explicit placeholder_name is given.
export async function signwellSendFromTemplate(
  env: Env,
  opts: {
    template_id: string; signer_email: string; signer_name?: string;
    subject?: string; recipient_id?: string; placeholder_name?: string;
  },
  transport: typeof fetch = fetch,
): Promise<{ connected: boolean; ok: boolean; status: number; data: Record<string, unknown> }> {
  const t = await signwellFetch(env, "GET", `/document_templates/${opts.template_id}/`, undefined, transport);
  if (!t.connected || !t.ok) return t;
  const phs = ((t.data.placeholders ?? []) as { name?: string }[]);
  return signwellFetch(env, "POST", "/document_templates/documents/", {
    template_id: String(opts.template_id),
    subject: opts.subject,
    recipients: [{
      id: String(opts.recipient_id ?? "1"),
      placeholder_name: String(opts.placeholder_name ?? phs[0]?.name ?? "signer"),
      email: String(opts.signer_email),
      name: String(opts.signer_name ?? opts.signer_email),
    }],
  }, transport);
}

// --- Connector dispatch -------------------------------------------------------
// The ids the dashboard Connector library offers. brevo/signwell have their own
// dedicated routes but still report status here; POST dispatch covers the
// connectors that have no other invocation path.
export const CONNECTOR_IDS = [
  "x", "linkedin", "meta", "facebook", "instagram", "threads",
  "bluesky", "mastodon", "reddit", "pinterest", "vk",
  "youtube", "tiktok", "gmb", "snapchat",
  "discord", "slack", "telegram", "matrix",
  "teams", "mattermost", "zulip", "viber", "line",
  "devto", "hashnode", "medium", "wordpress", "github", "gitlab",
  "tumblr", "ghost", "beehiiv", "lemmy", "listmonk", "nostr",
  "webhook", "ayrshare", "postiz", "buffer", "letmepost",
  "twilio", "whatsapp",
  "brevo", "signwell",
];

// KV conn:<id> first — the dashboard write path is the runtime source of
// truth — then a CONN_<ID> worker secret as static fallback. The local fleet
// (core/tools/connectors.py) deliberately resolves the other way (env → KV)
// so a local override wins on the dev host; each order suits its runtime.
export async function connCred(env: Env, id: string): Promise<string | null> {
  return (await env.EPHEMERAL.get(`conn:${id}`))
    ?? ((env as unknown as Record<string, unknown>)[`CONN_${id.toUpperCase()}`] as string | undefined)
    ?? null;
}

// Renamed from `connPost` so `callConnector` can shadow the name with its
// dry-run capture (see `callConnector`'s transport switch) — same code path
// builds every request, only the send is swapped out.
async function connPostSend(
  url: string, init: RequestInit,
): Promise<{ ok: boolean; status: number; body?: unknown; error?: string }> {
  const r = await fetch(url, init);
  const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  // VK reports rejected API calls inside HTTP 200 responses.
  if (new URL(url).hostname === "api.vk.com" && data.error) {
    const failure = data.error as Record<string, unknown>;
    return { ok: false, status: r.status, body: data,
      error: `VK API error ${failure.error_code ?? "unknown"}: ${failure.error_msg ?? "request rejected"}` };
  }
  if (new URL(url).hostname === "gql-beta.hashnode.com" && Array.isArray(data.errors) && data.errors.length) {
    const messages = data.errors.map((e: { message?: string }) => e?.message ?? "request rejected");
    return { ok: false, status: r.status, body: data, error: `Hashnode API: ${messages.join("; ")}` };
  }
  // Viber returns its API verdict in the body, including on HTTP 200 failures.
  if (r.ok && new URL(url).hostname === "chatapi.viber.com" && data?.status !== 0) {
    return { ok: false, status: r.status, body: data,
      error: `Viber API error ${data?.status ?? "unknown"}: ${data?.status_message || "request rejected"}` };
  }
  return { ok: r.ok, status: r.status, body: data,
    error: r.ok ? undefined : String(data.message ?? data.error ?? r.status) };
}

// Fan-out through the linked Ayrshare profile — used when a conn's own cred
// is the literal string "ayrshare" (meaning: post via the approved Ayrshare
// app instead of a native credential). Lets networks whose direct app review
// is blocked (reddit karma-gate, pinterest trial read-only, gmb quota=0)
// dispatch through one connector key.
async function ayrsharePost(
  env: Env, platform: string, text: string, b: Record<string, unknown>,
  // Injected so a dry run routes the captured request instead of sending it.
  post: typeof connPostSend = connPostSend,
): Promise<{ ok: boolean; status: number; body?: unknown; error?: string }> {
  const key = await connCred(env, "ayrshare");
  if (!key) return { ok: false, status: 500, error: "conn:ayrshare not set — required for ayrshare-routed connectors" };
  const body: Record<string, unknown> = { post: text, platforms: [platform] };
  if (platform === "reddit") {
    body.title = String(b.title ?? text.split("\n")[0].slice(0, 120));
    body.subreddit = String(b.subreddit ?? b.to ?? "u_lazynext");
  }
  if (platform === "pinterest") {
    const media = String(b.media_url ?? b.image_url ?? "");
    if (!media) return { ok: false, status: 400, error: "pinterest requires media_url/image_url (raster image — og.png works, svg does not)" };
    body.mediaUrls = [media];
  }
  return post("https://api.ayrshare.com/api/post", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Google OAuth creds can be "<access_token>" (expires ~1h) or the durable
// "<refresh_token>:<client_id>:<client_secret>" — refresh per call so the
// stored cred never dies. Returns the token or null when the refresh fails.
async function googleAccessToken(
  cred: string, post: typeof connPostSend = connPostSend,
): Promise<string | null> {
  const parts = cred.split(":");
  if (parts.length < 3 || !parts[0].startsWith("1//")) return parts[0] ?? null;
  const r = await post("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token", refresh_token: parts[0],
      client_id: parts[1], client_secret: parts[2],
    }).toString(),
  });
  return ((r.body ?? {}) as { access_token?: string }).access_token ?? null;
}

// Nostr NIP-01 publish over relay websockets — Workers DO support outbound
// WebSocket (new WebSocket + fetch-Upgrade), so the relay path is real, not
// a stub. cred: "<64-hex privkey>" or "<privkey>|<wss://relay1,wss://relay2>".
async function nostrPublish(
  cred: string, text: string, capture?: CapturedRequest[],
): Promise<{ ok: boolean; status?: number; body?: unknown; error?: string }> {
  const [key = "", relayList = "wss://relay.damus.io,wss://nos.lol"] = cred.split("|");
  const relays = relayList.split(",").map((r) => r.trim()).filter((r) => r.startsWith("wss://"));
  if (!/^[0-9a-f]{64}$/i.test(key))
    return { ok: false, status: 500, error: "conn:nostr must be '<64-char hex privkey>[|wss://relay1,wss://relay2]'" };
  if (!relays.length) return { ok: false, status: 400, error: "No secure Nostr relay configured" };
  const event = { created_at: Math.floor(Date.now() / 1000), kind: 1, tags: [], content: text };
  const frame = (ev: Record<string, unknown>) => JSON.stringify(["EVENT", ev]);
  if (capture) {
    // Never use the private key, sign a replayable note or open a socket
    // during a preview. Custom relay URLs can contain secrets.
    const body = frame({ pubkey: "«redacted»", ...event, id: "«unsigned»", sig: "«unsigned»" });
    for (const relay of relays) {
      capture.push({ step: capture.length + 1, method: "EVENT", headers: {},
        url: cred.includes("|") ? "wss://«redacted»" : relay, body });
    }
    return { ok: true, status: 200 };
  }
  const { signNote } = await import("./nostr-event");
  const ev = signNote(key, event);
  const { id } = ev;
  const errs: string[] = [];
  for (const url of relays) {
    try {
      const accepted = await new Promise<boolean>((resolve) => {
        const ws = new WebSocket(url);
        const timer = setTimeout(() => { try { ws.close(); } catch { /* noop */ } resolve(false); }, 8000);
        ws.addEventListener("open", () => ws.send(frame(ev)));
        ws.addEventListener("message", (m) => {
          try {
            const msg = JSON.parse(String(m.data)) as unknown[];
            if (msg[0] === "OK" && msg[1] === id) { clearTimeout(timer); ws.close(); resolve(msg[2] === true); }
            else if (msg[0] === "NOTICE") errs.push(`${url}: ${String(msg[1]).slice(0, 100)}`);
          } catch { /* malformed frame */ }
        });
        ws.addEventListener("error", () => { clearTimeout(timer); resolve(false); });
      });
      if (accepted) return { ok: true, status: 200, body: { id, relay: url } };
      errs.push(`${url}: no OK`);
    } catch (e) { errs.push(`${url}: ${String(e).slice(0, 80)}`); }
  }
  return { ok: false, status: 502, error: `nostr relays rejected: ${errs.join("; ")}` };
}

// Worker-side mirror of connectors.py's _DISPATCH. Social connectors take
// {text}; messaging connectors take {to, text}; brevo takes {to, subject, html}.
// --- Dry-run request capture ----------------------------------------------
// A preview must render EXACTLY what a real dispatch sends, so a dry run is
// not a second renderer that could drift — it is the same code path with the
// transport swapped. `callConnector` shadows both `fetch` and `connPost` with
// recorders, so every branch (including the raw `fetch` calls in medium,
// youtube and reddit) is captured instead of sent, and nothing leaves the
// worker.
export interface CapturedRequest {
  step: number;
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

type PostFn = typeof connPostSend;

/**
 * Stub every response body with the same permissive object. Sequential
 * branches (instagram container→publish, bluesky session→record, lemmy
 * login→post, google token refresh) read ids out of the previous response, so
 * the stub has to carry the field names those branches look for — otherwise
 * the preview would stop after step one and report a shape the real send
 * would never produce.
 */
const DRY_STUB_BODY: Record<string, unknown> = {
  id: "dry-run",
  uri: "dry-run",
  cid: "dry-run",
  post_id: 1,
  access_token: "dry-run",
  accessJwt: "dry-run",
  refreshJwt: "dry-run",
  jwt: "dry-run",
  did: "did:plc:dryrun",
  handle: "dryrun.invalid",
  status: 0,
  response: { post_id: 1 },
  data: { id: "dry-run" },
};

function dryResponse(url: string): Response {
  const headers: Record<string, string> = { "content-type": "application/json" };
  // youtube reads `location` to continue its resumable upload.
  headers.location = "https://dry-run.invalid/upload/session";
  let host = "";
  try { host = new URL(url).hostname; } catch { /* relative URL in the medium path */ }
  // reddit's session-cred branch mints token_v2 from a Set-Cookie on any
  // authed page load; without it the preview stops at "session expired".
  if (host.endsWith("reddit.com")) headers["set-cookie"] = "token_v2=dry-run";
  return new Response(JSON.stringify(DRY_STUB_BODY), { status: 200, headers });
}

function serializeRequestBody(body: BodyInit | null | undefined): string | null {
  if (body == null) return null;
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const names: string[] = [];
    body.forEach((_v, k) => names.push(k));
    return `«multipart/form-data: ${names.join(", ")}»`;
  }
  if (typeof Blob !== "undefined" && body instanceof Blob)
    return `«binary: ${body.type || "application/octet-stream"}, ${body.size} bytes»`;
  if (body instanceof ArrayBuffer) return `«binary: ${body.byteLength} bytes»`;
  if (ArrayBuffer.isView(body)) return `«binary: ${body.byteLength} bytes»`;
  return "«unserializable body»";
}

function headersToObject(h: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  if (typeof Headers !== "undefined" && h instanceof Headers) {
    h.forEach((v, k) => { out[k.toLowerCase()] = v; });
    return out;
  }
  if (Array.isArray(h)) {
    for (const [k, v] of h) out[String(k).toLowerCase()] = String(v);
    return out;
  }
  for (const [k, v] of Object.entries(h as Record<string, string>)) out[k.toLowerCase()] = String(v);
  return out;
}

/** Recorders installed in place of the real transport during a dry run. */
function makeDryTransport(sink: CapturedRequest[]): { fetch: typeof globalThis.fetch; post: PostFn } {
  const record = (url: string, init?: RequestInit): CapturedRequest => {
    const call: CapturedRequest = {
      step: sink.length + 1,
      method: (init?.method ?? "GET").toUpperCase(),
      url: String(url),
      headers: headersToObject(init?.headers),
      body: serializeRequestBody(init?.body),
    };
    sink.push(call);
    return call;
  };
  // `connPost` is what almost every branch uses; the raw `fetch` covers the
  // handful that do their own transport (medium, youtube, reddit session).
  const post: PostFn = async (url, init) => {
    record(url, init);
    // A wildcard Postiz dispatch normally discovers channels first. Keep
    // that GET in the trace and render the following POST against a fixture.
    const body = init.method === "GET" && url.endsWith("/public/v1/integrations")
      ? [{ id: "dry-run-integration", identifier: "dry-run" }]
      : DRY_STUB_BODY;
    return { ok: true, status: 200, body };
  };
  const dryFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string"
      ? input
      : input instanceof URL ? input.toString() : input.url;
    record(url, init);
    return dryResponse(url);
  };
  return { fetch: dryFetch as typeof globalThis.fetch, post };
}

// `api-key` is Brevo's header name (its documented casing, no `x-` prefix) —
// without it a brevo preview would only be redacted by the literal pass, which
// depends on the credential value being ≥8 chars. Named redaction does not.
const SECRET_HEADERS = new Set(["authorization", "cookie", "proxy-authorization", "x-api-key", "x-auth-key", "api-key"]);
const SECRET_KEYS = /^(access_?token|refresh_?token|password|pass|passwd|secret|client_?secret|api_?key|app_?password|privkey|token|key|auth|jwt|accessjwt|refreshjwt|reddit_session)$/i;

/**
 * Redact credentials from a captured request.
 *
 * Two passes, because credential material reaches a request by two routes:
 * a named header/key (wholesale redaction, keeping only the auth scheme) and
 * a literal value embedded in a URL or form body (the webhook connectors use
 * the whole URL as the credential). The literal pass covers every component
 * of the caller's credential plus the Ayrshare fan-out key, since both are
 * resolved inside the dispatch.
 */
function scrubCalls(calls: CapturedRequest[], secrets: string[]): CapturedRequest[] {
  const literals = new Set<string>();
  for (const s of secrets) {
    if (!s) continue;
    if (s.length >= 8) literals.add(s);
    for (const part of s.split(/[:|,\s]+/)) if (part.length >= 8) literals.add(part);
  }
  const scrubText = (input: string): string => {
    let out = input;
    for (const lit of literals) out = out.split(lit).join("«redacted»");
    return out.replace(/([?&](?:access_token|token|key|api_key|secret|password)=)[^&#]*/gi, "$1«redacted»");
  };
  const scrubJson = (raw: string): string => {
    try {
      const walk = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(walk);
        if (v && typeof v === "object") {
          const o: Record<string, unknown> = {};
          for (const [k, val] of Object.entries(v as Record<string, unknown>))
            o[k] = SECRET_KEYS.test(k) ? "«redacted»" : walk(val);
          return o;
        }
        return v;
      };
      return JSON.stringify(walk(JSON.parse(raw)));
    } catch {
      return raw;
    }
  };
  return calls.map((c) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(c.headers)) {
      if (!SECRET_HEADERS.has(k)) { headers[k] = scrubText(v); continue; }
      // Keep the scheme ("Bearer", "Basic", "OAuth") — it is not a secret and
      // it tells a reviewer which auth path the preview used.
      const scheme = k === "authorization" ? /^(Bearer|Basic|OAuth|Ghost) /i.exec(v)?.[1] : undefined;
      headers[k] = scheme ? `${scheme} «redacted»` : "«redacted»";
    }
    let body = c.body === null ? null : scrubText(c.body);
    if (body !== null && /^[{[]/.test(body.trimStart())) body = scrubJson(body);
    return { ...c, url: scrubText(c.url), headers, body };
  });
}

export interface DryRunReport {
  dry_run: true;
  connector: string;
  supported: boolean;
  /**
   * Always "skipped_dry_run" — a preview has no external effect, so neither the
   * breaker nor the decision gate runs. Mirrored by the Python helper so both
   * runtimes report the same thing.
   */
  gate: "skipped_dry_run";
  calls: CapturedRequest[];
  /**
   * True when the dispatch path built at least one request without a local
   * validation error. This is NOT provider acceptance — nothing was sent, so
   * no provider verdict exists.
   */
  preview_ok: boolean;
  error?: string;
  warnings: string[];
}

/**
 * Render what `POST /api/v1/connectors/{id}` would send, without sending it.
 *
 * Zero provider calls, zero D1 writes, zero queue activity. The caller is
 * responsible for the (single) audit row — this function is pure preview so a
 * test can call it freely without touching the database.
 */
export async function dryRunConnector(
  env: Env, id: string, cred: string, b: Record<string, unknown>,
): Promise<DryRunReport> {
  const cap = capabilityOf(id);
  const base = { dry_run: true as const, connector: id, gate: "skipped_dry_run" as const };
  if (!cap) return { ...base, supported: false, calls: [], preview_ok: false, error: `unknown connector '${id}'`, warnings: [] };
  if (!cap.supports_dry_run)
    return {
      ...base, supported: false, calls: [], preview_ok: false,
      error: cap.dry_run_note ?? `'${id}' has no dry-run preview`, warnings: [],
    };
  const calls: CapturedRequest[] = [];
  const out = await callConnector(env, id, cred, b, { dryRun: true, capture: calls });
  const warnings: string[] = [];
  if (id === "nostr") warnings.push("Unsigned event preview. Key use, relay connections and acknowledgments are excluded.");
  if (id === "signwell") warnings.push("Template preview only. Supply placeholder_name to override the sample signer. Use the dedicated SignWell endpoint to send.");
  if (id === "postiz") warnings.push("Offline preview only. Channel discovery uses a sample integration. Actual targets and account access are unverified.");
  if (calls.length === 0)
    warnings.push("no HTTP request was rendered — treat this preview as incomplete");
  return {
    ...base,
    supported: true,
    calls: scrubCalls(calls, [cred, await connCred(env, "ayrshare") ?? ""]),
    preview_ok: out.ok,
    ...(out.error ? { error: out.error } : {}),
    warnings,
  };
}

async function callConnector(
  env: Env, id: string, cred: string, b: Record<string, unknown>,
  opts: { dryRun?: boolean; capture?: CapturedRequest[] } = {},
): Promise<{ ok: boolean; status?: number; body?: unknown; error?: string }> {
  // Recheck at the last common dispatch point, including delayed work.
  if (opts.dryRun !== true && (pausedChatTarget(id, cred) ||
      (id === "ayrshare" && pausedBatch(b.platforms))))
    return { ok: false, status: 423, error: CHAT_PAUSED };
  // The capability table permits only adapters with a capture path.
  // Non-HTTP dispatches must return before signing or opening sockets.
  if (opts.dryRun) {
    const cap = capabilityOf(id);
    if (!cap?.supports_dry_run)
      return { ok: false, status: 501, error: cap?.dry_run_note ?? `'${id}' has no dry-run preview` };
  }
  // Transport switch — declared before the switch so every branch, and every
  // inline fetch, resolves to the recorder during a dry run.
  const dry = opts.dryRun ? makeDryTransport(opts.capture ?? []) : null;
  const fetch: typeof globalThis.fetch = dry ? dry.fetch : globalThis.fetch;
  const connPost: PostFn = dry ? dry.post : async (url, init) => {
    if (pausedChatUrl(url)) return { ok: false, status: 423, error: CHAT_PAUSED };
    // Replaying a callback on an unreviewed redirect could send it to chat.
    return connPostSend(url, isHookRoute(id) ? { ...init, redirect: "manual" } : init);
  };
  const text = String(b.text ?? "").slice(0, 10000);
  switch (id) {
    case "x": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: OAuth2 user bearer — or durable OAuth1 quad "ck|cs|at|ats"
      // (consumer key|secret + access token|secret; never expires).
      if (cred.includes("|")) {
        const [ck, cs, at, ats] = cred.split("|");
        const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
        const p: Record<string, string> = {
          oauth_consumer_key: ck, oauth_nonce: crypto.randomUUID().replace(/-/g, ""),
          oauth_signature_method: "HMAC-SHA1", oauth_timestamp: String(Math.floor(Date.now() / 1000)),
          oauth_token: at, oauth_version: "1.0",
        };
        const api = "https://api.x.com/2/tweets";
        const base = "POST&" + enc(api) + "&" + enc(
          Object.keys(p).sort().map((k) => `${enc(k)}=${enc(p[k])}`).join("&"),
        );
        const key = await crypto.subtle.importKey(
          "raw", new TextEncoder().encode(`${enc(cs)}&${enc(ats)}`),
          { name: "HMAC", hash: "SHA-1" }, false, ["sign"],
        );
        const sig = btoa(String.fromCharCode(...new Uint8Array(
          await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(base)),
        )));
        p.oauth_signature = sig;
        return connPost(api, {
          method: "POST",
          headers: {
            authorization: "OAuth " + Object.keys(p).sort().map((k) => `${enc(k)}="${enc(p[k])}"`).join(", "),
            "content-type": "application/json",
          },
          body: JSON.stringify({ text }),
        });
      }
      return connPost("https://api.x.com/2/tweets", {
        method: "POST",
        headers: { authorization: `Bearer ${cred}`, "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
    }
    case "linkedin": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<access_token>" or "<access_token>:<author>" where author is a
      // full urn ("urn:li:person:x" from the OAuth flow, "urn:li:organization:x")
      // or a bare numeric org id. Urns contain colons, so split on the FIRST.
      const i = cred.indexOf(":");
      const token = i === -1 ? cred : cred.slice(0, i);
      const suffix = i === -1 ? "" : cred.slice(i + 1);
      const author = suffix.startsWith("urn:") ? suffix : `urn:li:organization:${suffix || "lazynext"}`;
      // Posts API (the ugcPosts replacement) — versioned, requires the
      // Linkedin-Version pin + Rest.li protocol header.
      return connPost("https://api.linkedin.com/rest/posts", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`, "content-type": "application/json",
          "x-restli-protocol-version": "2.0.0", "linkedin-version": "202609",
        },
        body: JSON.stringify({
          author,
          commentary: text,
          visibility: "PUBLIC",
          lifecycleState: "PUBLISHED",
          isReshareDisabledByAuthor: false,
          distribution: {
            feedDistribution: "MAIN_FEED",
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
        }),
      });
    }
    case "meta": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<access_token>:<ad_account_id>"
      const [token, acct = ""] = cred.split(":", 2);
      if (!acct) return { ok: false, status: 500, error: "conn:meta must be '<access_token>:<ad_account_id>'" };
      const ad: Record<string, unknown> = { name: text.slice(0, 120), access_token: token };
      if (b.adset_id) ad.adset_id = String(b.adset_id);
      if (b.creative_id) ad.creative = { creative_id: String(b.creative_id) };
      ad.status = "PAUSED";
      return connPost(`https://graph.facebook.com/v25.0/act_${acct}/ads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ad),
      });
    }
    case "twilio": {
      // cred: "<account_sid>:<auth_token>:<from_number>"
      const [sid = "", token = "", from = ""] = cred.split(":", 3);
      const to = String(b.to ?? "");
      if (!to || !text) return { ok: false, status: 400, error: "to + text required" };
      if (!sid || !token || !from)
        return { ok: false, status: 500, error: "conn:twilio must be '<account_sid>:<auth_token>:<from_number>'" };
      return connPost(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: "POST",
        headers: {
          authorization: `Basic ${btoa(`${sid}:${token}`)}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ To: to, From: from, Body: text }).toString(),
      });
    }
    case "whatsapp": {
      // cred: "<access_token>:<phone_number_id>"
      const [token, pid = ""] = cred.split(":", 2);
      const to = String(b.to ?? "");
      if (!to || !text) return { ok: false, status: 400, error: "to + text required" };
      if (!pid) return { ok: false, status: 500, error: "conn:whatsapp must be '<access_token>:<phone_number_id>'" };
      return connPost(`https://graph.facebook.com/v25.0/${pid}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp", to, type: "text", text: { body: text },
        }),
      });
    }
    case "facebook": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<page_access_token>:<page_id>" — organic Page post (unpaid reach,
      // unlike conn:meta which is the paid Ads API).
      const [token, page = ""] = cred.split(":", 2);
      if (!page) return { ok: false, status: 500, error: "conn:facebook must be '<page_access_token>:<page_id>'" };
      return connPost(`https://graph.facebook.com/v25.0/${page}/feed`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: text, access_token: token }),
      });
    }
    case "instagram": {
      // cred: "<access_token>:<ig_user_id>" — IG can only publish media:
      // payload needs {text: caption, image_url: <public https image>}.
      const [token, uid = ""] = cred.split(":", 2);
      const image = String(b.image_url ?? "");
      if (!uid || !image)
        return { ok: false, status: 400, error: "instagram requires image_url in payload — IG has no text-only posts" };
      const c = await connPost(`https://graph.facebook.com/v25.0/${uid}/media`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ image_url: image, caption: text, access_token: token }),
      });
      if (!c.ok) return c;
      const cid = (c.body as { id?: string }).id;
      return connPost(`https://graph.facebook.com/v25.0/${uid}/media_publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ creation_id: cid, access_token: token }),
      });
    }
    case "threads": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<access_token>:<threads_user_id>" — create container, then publish.
      const [token, uid = ""] = cred.split(":", 2);
      if (!uid) return { ok: false, status: 500, error: "conn:threads must be '<access_token>:<threads_user_id>'" };
      const c = await connPost(`https://graph.threads.net/v1.0/${uid}/threads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ media_type: "TEXT", text, access_token: token }),
      });
      if (!c.ok) return c;
      const cid = (c.body as { id?: string }).id;
      return connPost(`https://graph.threads.net/v1.0/${uid}/threads_publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ creation_id: cid, access_token: token }),
      });
    }
    case "bluesky": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<handle.bsky.social>:<app_password>" — session token then post.
      const [handle, appPw = ""] = cred.split(":", 2);
      const sess = await connPost("https://bsky.social/xrpc/com.atproto.server.createSession", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: handle, password: appPw }),
      });
      if (!sess.ok) return sess;
      const s = (sess.body ?? {}) as { accessJwt?: string; did?: string };
      return connPost("https://bsky.social/xrpc/com.atproto.repo.createRecord", {
        method: "POST",
        headers: { authorization: `Bearer ${s.accessJwt}`, "content-type": "application/json" },
        body: JSON.stringify({
          repo: s.did, collection: "app.bsky.feed.post",
          record: { $type: "app.bsky.feed.post", text, createdAt: new Date().toISOString() },
        }),
      });
    }
    case "mastodon": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<instance_host>:<access_token>" — host without scheme.
      const [host, token = ""] = cred.split(":", 2);
      if (!host || !token)
        return { ok: false, status: 500, error: "conn:mastodon must be '<instance_host>:<access_token>'" };
      return connPost(`https://${host}/api/v1/statuses`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ status: text, visibility: "public" }),
      });
    }
    case "reddit": {
      if (cred === "ayrshare") {
        if (!text) return { ok: false, status: 400, error: "text required" };
        return ayrsharePost(env, "reddit", text, b, connPost);
      }
      // Two credential shapes:
      //   a) "<client_id>:<client_secret>:<username>:<password>:<subreddit>" —
      //      script-app OAuth, then self-post.
      //   b) "<reddit_session>:<loid>:<subreddit>" — web session cookies.
      //      Script-app creation is silently dropped on low-karma accounts,
      //      but the first-party web session mints a fresh 24h token_v2 via
      //      Set-Cookie on any authed page load, and oauth.reddit.com accepts
      //      it for /api/submit (no captcha on that path). Self-heals as long
      //      as reddit_session is valid (~6 months).
      // Payload 'to' overrides the subreddit, 'body' overrides the post body
      // (text is the title).
      const parts = cred.split(":");
      if (parts.length === 3) {
        const [sess, loid, sr] = parts;
        if (!text) return { ok: false, status: 400, error: "text required" };
        const page = await fetch("https://www.reddit.com/", {
          headers: {
            cookie: `reddit_session=${sess}; loid=${loid}`,
            "user-agent": "lazynext/1.0",
          },
        });
        const tv = page.headers.getSetCookie()
          .find((h) => h.startsWith("token_v2="));
        const at = tv?.split("token_v2=", 2)[1]?.split(";")[0];
        if (!at)
          return { ok: false, status: page.status, error: "reddit session did not mint token_v2 — reddit_session may be expired or IP-bound" };
        return connPost("https://oauth.reddit.com/api/submit", {
          method: "POST",
          headers: {
            authorization: `Bearer ${at}`,
            "content-type": "application/x-www-form-urlencoded",
            "user-agent": "lazynext/1.0",
          },
          body: new URLSearchParams({
            sr: String(b.to ?? sr), title: text.slice(0, 300),
            text: String(b.body ?? text), kind: "self", api_type: "json",
          }).toString(),
        });
      }
      if (parts.length < 5)
        return { ok: false, status: 500, error: "conn:reddit must be '<client_id>:<client_secret>:<username>:<password>:<subreddit>' or '<reddit_session>:<loid>:<subreddit>'" };
      const [cid, secret, user, pass, sr] = parts;
      if (!text) return { ok: false, status: 400, error: "text required" };
      const tok = await connPost("https://www.reddit.com/api/v1/access_token", {
        method: "POST",
        headers: {
          authorization: `Basic ${btoa(`${cid}:${secret}`)}`,
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": "lazynext/1.0",
        },
        body: new URLSearchParams({ grant_type: "password", username: user, password: pass }).toString(),
      });
      if (!tok.ok) return tok;
      const at = ((tok.body ?? {}) as { access_token?: string }).access_token;
      return connPost("https://oauth.reddit.com/api/submit", {
        method: "POST",
        headers: {
          authorization: `Bearer ${at}`,
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": "lazynext/1.0",
        },
        body: new URLSearchParams({
          sr: String(b.to ?? sr), title: text.slice(0, 300),
          text: String(b.body ?? text), kind: "self", api_type: "json",
        }).toString(),
      });
    }
    case "pinterest": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      if (cred === "ayrshare") return ayrsharePost(env, "pinterest", text, b, connPost);
      // cred: "<access_token>:<board_id>" — every pin requires media, so
      // image_url is mandatory (a bare link pin 400s at Pinterest).
      const [token, board = ""] = cred.split(":", 2);
      const image = String(b.image_url ?? "");
      if (!board) return { ok: false, status: 500, error: "conn:pinterest must be '<access_token>:<board_id>'" };
      if (!image) return { ok: false, status: 400, error: "pinterest requires image_url — every pin needs media_source" };
      const link = String(b.link ?? "https://checker.lazynext.com");
      return connPost("https://api.pinterest.com/v5/pins", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          board_id: board, title: text.slice(0, 100), description: text, link,
          media_source: { source_type: "image_url", url: image },
        }),
      });
    }
    case "vk": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<access_token>:<owner_id>" — vk.com/dev standalone app token;
      // owner_id negative for communities ('-123456' posts to the group
      // wall), positive for a user wall.
      const [token, owner = ""] = cred.split(":", 2);
      if (!owner) return { ok: false, status: 500, error: "conn:vk must be '<access_token>:<owner_id>'" };
      return connPost("https://api.vk.com/method/wall.post", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          access_token: token, owner_id: owner, message: text,
          from_group: owner.startsWith("-") ? "1" : "0", v: "5.199",
        }).toString(),
      });
    }
    case "discord": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: full channel webhook URL — no app review needed.
      return connPost(cred, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: text }),
      });
    }
    case "slack": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: full incoming-webhook URL — or a bot token pair
      // "xoxb-<token>:<channel_id>" (chat.postMessage; bot must be invited to
      // the channel). Webhook posting vs bot posting reach the same channel.
      if (cred.startsWith("xoxb-")) {
        const si = cred.lastIndexOf(":");
        const bot = si === -1 ? cred : cred.slice(0, si);
        const channel = si === -1 ? "" : cred.slice(si + 1);
        if (!channel) return { ok: false, status: 500, error: "conn:slack bot cred must be 'xoxb-<token>:<channel_id>'" };
        return connPost("https://slack.com/api/chat.postMessage", {
          method: "POST",
          headers: { authorization: `Bearer ${bot}`, "content-type": "application/json" },
          body: JSON.stringify({ channel, text }),
        });
      }
      return connPost(cred, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
    }
    case "telegram": {
      // cred: "<bot_token>:<chat_id>" — bot must be admin/member of the chat.
      // Bot tokens contain a colon (id:secret) — split on the LAST colon.
      const ti = cred.lastIndexOf(":");
      const token = ti === -1 ? cred : cred.slice(0, ti);
      const chat = ti === -1 ? "" : cred.slice(ti + 1);
      if (!text) return { ok: false, status: 400, error: "text required" };
      if (!chat) return { ok: false, status: 500, error: "conn:telegram must be '<bot_token>:<chat_id>'" };
      return connPost(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text }),
      });
    }
    case "matrix": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<homeserver_base>|<room_id>|<access_token>" — room_id looks like
      // !abc:matrix.org, so '|' separates (the parts carry their own ':').
      const [hs, room = "", tok = ""] = cred.split("|");
      if (!hs || !room || !tok)
        return { ok: false, status: 500, error: "conn:matrix must be '<homeserver_base>|<room_id>|<access_token>'" };
      return connPost(
        `${hs.replace(/\/+$/, "")}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.room.message/${Date.now()}`,
        {
          method: "PUT",
          headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
          body: JSON.stringify({ msgtype: "m.text", body: text }),
        },
      );
    }
    case "teams": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: Power Automate Workflows webhook URL — Teams channel → ⋯ →
      // Workflows → "Post to a channel when a webhook request is received".
      // Office 365 connector webhooks (*.webhook.office.com) were retired
      // May-2026; the workflow trigger accepts the Adaptive Card envelope.
      if (!cred.startsWith("https://"))
        return { ok: false, status: 500, error: "conn:teams must be a Power Automate webhook URL (*.api.powerplatform.com)" };
      return connPost(cred, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "message",
          attachments: [{
            contentType: "application/vnd.microsoft.card.adaptive",
            contentUrl: null,
            content: {
              $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
              type: "AdaptiveCard", version: "1.2",
              body: [{ type: "TextBlock", text, wrap: true }],
            },
          }],
        }),
      });
    }
    case "mattermost": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: full incoming-webhook URL — Mattermost → Integrations →
      // Incoming Webhooks (…/hooks/<id>). Payload 'username'/'icon_url'
      // override sender.
      if (!cred.startsWith("https://"))
        return { ok: false, status: 500, error: "conn:mattermost must be an https:// incoming-webhook URL" };
      return connPost(cred, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text,
          ...(b.username ? { username: String(b.username) } : {}),
          ...(b.icon_url ? { icon_url: String(b.icon_url) } : {}),
        }),
      });
    }
    case "zulip": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<base_url>|<bot_email>|<api_key>" — Zulip → Settings → Bots →
      // zuliprc (bot email + key). Payload 'to' = stream name, 'topic' =
      // thread.
      const [base, email = "", key = ""] = cred.split("|");
      if (!base || !email || !key)
        return { ok: false, status: 500, error: "conn:zulip must be '<base_url>|<bot_email>|<api_key>'" };
      const stream = String(b.to ?? "");
      if (!stream) return { ok: false, status: 400, error: "zulip needs payload.to — the stream name" };
      return connPost(`${base.replace(/\/+$/, "")}/api/v1/messages`, {
        method: "POST",
        headers: {
          authorization: `Basic ${btoa(`${email}:${key}`)}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          type: "stream", to: stream,
          topic: String(b.topic ?? "Lazynext"), content: text,
        }).toString(),
      });
    }
    case "viber": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<auth_token>" — partners.viber.com bot account token. Payload
      // 'broadcast_list' (≤300 subscribed user ids) → broadcast to all
      // (needs Viber approval); payload 'to' → send_message to one
      // subscriber.
      const sender = { name: String(b.sender ?? "Lazynext") };
      const bl = b.broadcast_list as string[] | undefined;
      const body = Array.isArray(bl) && bl.length
        ? { broadcast_list: bl, min_api_version: 7, sender, type: "text", text }
        : { receiver: String(b.to ?? ""), min_api_version: 7, sender, type: "text", text, tracking_data: "lazynext" };
      return connPost(`https://chatapi.viber.com/pa/${Array.isArray(bl) && bl.length ? "broadcast_message" : "send_message"}`, {
        method: "POST",
        headers: { "x-viber-auth-token": cred, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    }
    case "line": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<channel_access_token>" — LINE Developers console → Messaging
      // API channel → long-lived token. Broadcasts to every friend of the
      // Official Account.
      return connPost("https://api.line.me/v2/bot/message/broadcast", {
        method: "POST",
        headers: { authorization: `Bearer ${cred}`, "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ type: "text", text }] }),
      });
    }
    case "devto": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<api_key>" — dev.to → Settings → Extensions → DEV API Keys.
      // Payload 'title' overrides the default (first line); 'draft: true'
      // publishes silently for review instead of going live.
      return connPost("https://dev.to/api/articles", {
        method: "POST",
        headers: { "api-key": cred, "content-type": "application/json" },
        body: JSON.stringify({
          article: {
            title: String(b.title ?? text.split("\n")[0].slice(0, 100)),
            body_markdown: text,
            published: b.draft !== true,
            tags: (b.tags as string[]) ?? ["webdev"],
          },
        }),
      });
    }
    case "hashnode": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<cred>:<publication_id>" — <cred> is either the HttpOnly
      // `hashnode-session` cookie value (works free-tier — drives the
      // internal REST API the web editor uses) or a Developer PAT (needs
      // a Pro publication on the current official GraphQL API).
      // The session path is tried first; PATs fall through to GraphQL.
      const [token, pub = ""] = cred.split(":", 2);
      if (!pub) return { ok: false, status: 500, error: "conn:hashnode must be '<token>:<publication_id>'" };
      const title = String(b.title ?? text.split("\n")[0].slice(0, 100));
      const hn = (u: string, init: RequestInit) =>
        connPost(`https://hashnode.com${u}`, {
          ...init,
          headers: {
            cookie: `hashnode-session=${token}`,
            "content-type": "application/json",
            "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
            ...(init.headers ?? {}),
          },
        });
      const created = await hn("/api/drafts", {
        method: "POST",
        body: JSON.stringify({ publicationId: pub }),
      });
      const draftId = ((created.body ?? {}) as { draftId?: string; draft?: { _id?: string } }).draftId
        ?? ((created.body ?? {}) as { draft?: { _id?: string } }).draft?._id;
      if (draftId) {
        const saved = await hn(`/api/drafts/${draftId}`, {
          method: "PUT",
          body: JSON.stringify({ title, contentMarkdown: text }),
        });
        if (!saved.ok) return saved;
        const published = await hn(`/api/drafts/${draftId}/publish`, {
          method: "POST",
          body: "{}",
        });
        if (published.ok) {
          const post = ((published.body ?? {}) as { post?: { url?: string; id?: string } }).post;
          return { ...published, body: { post: { id: post?.id, url: post?.url } } };
        }
        return published;
      }
      // Session path failed — treat <token> as a PAT on the (Pro-gated) gql API.
      return connPost("https://gql-beta.hashnode.com/", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-hashnode-client": "lazynext-os" },
        body: JSON.stringify({
          query: "mutation($input: PublishPostInput!) { publishPost(input: $input) { post { id url } } }",
          variables: {
            input: { title, contentMarkdown: text, publicationId: pub },
          },
        }),
      });
    }
    case "medium": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<uid>|<sid>|<xsrf>|<cf_clearance>" — medium.com session
      // cookies harvested from a logged-in browser ('|' because sid embeds
      // a ':' and cf_clearance is required on POSTs). Medium's public API
      // died years ago; this drives the private web API end-to-end:
      //   1) POST /new-story?logLockId → creates a draft, returns payload.value.id
      //   2) POST /p/{id}/deltas       → delta ops write title+body text
      //   3) POST /_/graphql           → SubmitPublishPostMutation publishes
      // Verified live against @lazynext — published post 613809f93442.
      // NOTE: cf_clearance is IP/UA-bound — if edge egress re-challenges,
      // re-harvest and re-store the credential.
      const [mUid = "", mSid = "", mXsrf = "", mCfc = ""] = cred.split("|");
      if (!mUid || !mSid || !mXsrf)
        return { ok: false, status: 500, error: "conn:medium must be '<uid>|<sid>|<xsrf>[|<cf_clearance>]' (session cookies)" };
      const cookie = `uid=${mUid}; sid=${mSid}; xsrf=${mXsrf}${mCfc ? `; cf_clearance=${mCfc}` : ""}`;
      const mHdr = {
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36",
        "content-type": "application/json",
        cookie, origin: "https://medium.com", referer: "https://medium.com/new-story",
        "x-xsrf-token": mXsrf, accept: "application/json",
      };
      // Medium prefixes every JSON response with "])}while(1);</x>" — strip it.
      const medPost = async (u: string, payload: unknown) => {
        const r = await fetch(u, { method: "POST", headers: mHdr, body: JSON.stringify(payload) });
        const raw = await r.text();
        const clean = raw.replace(/^\]\)\}while\(1\);<\/x>/, "");
        let parsed: unknown = {};
        try { parsed = JSON.parse(clean); } catch { /* html/error page */ }
        return { ok: r.ok, status: r.status, body: parsed as Record<string, unknown>, raw: clean };
      };
      const title = String(b.title ?? text.split("\n")[0].slice(0, 100));
      const bodyLines = String(b.content ?? text).split("\n").filter((l) => l.trim());
      const rn = () => Math.random().toString(36).slice(2, 6);
      const paras: { name: string; ptype: number; text: string }[] = [
        { name: rn(), ptype: 3, text: title },
        ...bodyLines.map((line) => ({ name: rn(), ptype: 1, text: line })),
      ];
      const mkOps = () => {
        const ops: unknown[] = [{ type: 8, index: 0, section: { name: rn(), startIndex: 0 } }];
        paras.forEach((p, i) =>
          ops.push({ type: 1, index: i, paragraph: { name: p.name, type: p.ptype, text: "", markups: [] } }));
        paras.forEach((p, i) =>
          ops.push({ type: 3, index: i, paragraph: { name: p.name, type: p.ptype, text: p.text, markups: [] }, verifySameName: true }));
        return ops;
      };
      const GQL_PUB = "mutation SubmitPublishPostMutation($input: SetPostPublishedInput!) { setPostPublished(input: $input) { __typename } }";
      // The 3-step flow as a page-evaluated script — used verbatim in the
      // Browser Rendering fallback below (runs inside medium.com's origin so
      // the browser's own cf_clearance + cookies apply).
      const flowSrc = `async (postJson, ops, gqlPub, xsrf) => {
        const ll = Math.floor(Math.random()*9000)+1000;
        const hdrs = {"content-type":"application/json","x-xsrf-token":xsrf,"accept":"application/json"};
        const strip = t => { try { return JSON.parse(t.replace(/^\\]\\)\\}while\\(1\\);<\\/x>/, "")); } catch(e) { return {__raw: t.slice(0,200)}; } };
        const s = await fetch("/new-story?logLockId="+ll, {method:"POST",headers:hdrs,body:postJson});
        const sj = strip(await s.text());
        const pid = sj?.payload?.value?.id ?? sj?.id;
        if (!pid) return {ok:false, step:"draft", status:s.status, body:JSON.stringify(sj).slice(0,200)};
        const d = await fetch("/p/"+pid+"/deltas?logLockId="+ll, {method:"POST",headers:hdrs,body:JSON.stringify({id:pid,deltas:ops,baseRev:-1})});
        if (d.status >= 400) return {ok:false, step:"deltas", status:d.status, body:(await d.text()).slice(0,160)};
        const p = await fetch("/_/graphql", {method:"POST",headers:hdrs,body:JSON.stringify([{operationName:"SubmitPublishPostMutation",variables:{input:{postId:pid}},query:gqlPub}])});
        if (p.status >= 400) return {ok:false, step:"publish", status:p.status, body:(await p.text()).slice(0,160)};
        return {ok:true, postId:pid, url:"https://medium.com/p/"+pid};
      }`;
      const logLockId = Math.floor(Math.random() * 9000) + 1000;
      const story = await medPost(`https://medium.com/new-story?logLockId=${logLockId}`,
        { deltas: [], baseRev: -1, coverless: true, visibility: 0 });
      let postId = String(
        (((story.body ?? {}) as { payload?: { value?: { id?: string } } }).payload?.value?.id)
        ?? ((story.body ?? {}) as { id?: string }).id ?? "");
      if (!postId) {
        // cf_clearance is IP-bound to the harvesting browser, so datacenter
        // egress gets Cloudflare-challenged. Fall back to the worker's own
        // Browser Rendering session: a real Chromium on our side solves the
        // challenge itself, and uid/sid/xsrf alone authenticate.
        if (!env.BROWSER)
          return { ok: false, status: story.status, error: `medium draft create failed (${story.status}) and no BROWSER binding: ${story.raw.slice(0, 160)}` };
        let br: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
        try {
          br = await puppeteer.launch(env.BROWSER);
          const page = await br.newPage();
          const mk = (name: string, value: string) => ({
            name, value, domain: ".medium.com", path: "/", secure: true,
          });
          await page.setCookie(mk("uid", mUid), mk("sid", mSid), mk("xsrf", mXsrf));
          const nav = await page.goto("https://medium.com/new-story", { waitUntil: "domcontentloaded", timeout: 60_000 }).catch((e) => null);
          const landedUrl = page.url();
          if (!nav || !landedUrl.includes("medium.com"))
            return { ok: false, status: 502, error: `medium BR nav failed: ${landedUrl} (${nav?.status() ?? "no-response"})` };
          await page.waitForNetworkIdle({ idleTime: 1500, timeout: 15_000 }).catch(() => {});
          const out = await page.evaluate(
            `(${flowSrc})(${JSON.stringify(JSON.stringify({ deltas: [], baseRev: -1, coverless: true, visibility: 0 }))}, ${JSON.stringify(mkOps())}, ${JSON.stringify(GQL_PUB)}, ${JSON.stringify(mXsrf)})`);
          if ((out as { ok?: boolean })?.ok)
            return { ok: true, status: 200, body: out };
          return { ok: false, status: 502, error: `medium BR flow failed: ${JSON.stringify(out).slice(0, 240)}` };
        } finally {
          if (br) await br.disconnect().catch(() => br!.close().catch(() => {}));
        }
      }
      const dl = await medPost(`https://medium.com/p/${postId}/deltas?logLockId=${logLockId}`,
        { id: postId, deltas: mkOps(), baseRev: -1 });
      if (!dl.ok) return { ok: false, status: dl.status, error: `medium deltas write failed: ${dl.status} ${dl.raw.slice(0, 160)}` };
      const pub = await medPost("https://medium.com/_/graphql", [{
        operationName: "SubmitPublishPostMutation",
        variables: { input: { postId } },
        query: GQL_PUB,
      }]);
      if (!pub.ok) return { ok: false, status: pub.status, error: `medium publish failed: ${pub.status} ${pub.raw.slice(0, 160)}` };
      return { ok: true, status: 200, body: { postId, url: `https://medium.com/p/${postId}` } };
    }
    case "wordpress": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<site_base>|<username>|<app_password>" — '|' because site_base
      // carries its own ':' (https://…). App passwords: WP Admin → Users →
      // Profile → Application Passwords (needs WP ≥5.6).
      const [site, user = "", app = ""] = cred.split("|");
      if (!site || !user || !app)
        return { ok: false, status: 500, error: "conn:wordpress must be '<site_base>|<username>|<app_password>'" };
      return connPost(`${site.replace(/\/+$/, "")}/wp-json/wp/v2/posts`, {
        method: "POST",
        headers: {
          authorization: `Basic ${btoa(`${user}:${app}`)}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          title: String(b.title ?? text.split("\n")[0].slice(0, 100)),
          content: text, status: "publish",
        }),
      });
    }
    case "github": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<pat>" — posts a public gist; the same PAT powers repo ops.
      return connPost("https://api.github.com/gists", {
        method: "POST",
        headers: {
          authorization: `Bearer ${cred}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          public: true,
          description: String(b.title ?? "Lazynext"),
          files: { "post.md": { content: text } },
        }),
      });
    }
    case "gitlab": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<pat>" (gitlab.com) or "<host>:<pat>" — PAT needs 'api' scope.
      const [first, maybeTok] = cred.split(":", 2);
      const host = maybeTok ? first : "gitlab.com";
      const tok = maybeTok || first;
      return connPost(`https://${host}/api/v4/snippets`, {
        method: "POST",
        headers: { "private-token": tok, "content-type": "application/json" },
        body: JSON.stringify({
          title: String(b.title ?? "Lazynext post"), visibility: "public",
          files: [{ file_path: "post.md", content: text }],
        }),
      });
    }
    case "tumblr": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<access_token>:<blog_name>" — tumblr.com/oauth app → OAuth2
      // token; blog_name is the tumblog subdomain ('lazynext' →
      // lazynext.tumblr.com). Posts in NPF: a single text content block.
      const [token, blog = ""] = cred.split(":", 2);
      if (!blog) return { ok: false, status: 500, error: "conn:tumblr must be '<access_token>:<blog_name>'" };
      return connPost(`https://api.tumblr.com/v2/blog/${blog}/posts`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ content: [{ type: "text", text }] }),
      });
    }
    case "ghost": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<site_base>|<key_id>:<secret_hex>" — Ghost Admin → Settings →
      // Integrations → custom integration (key shown as '<id>:<secret>').
      // We mint a 5-min HS256 JWT (kid = key id, aud '/admin/'); '?source=html'
      // converts the html field into the post body.
      const [site, key = ""] = cred.split("|");
      const [kid, secret = ""] = key.split(":");
      if (!site || !kid || !secret)
        return { ok: false, status: 500, error: "conn:ghost must be '<site_base>|<key_id>:<secret_hex>'" };
      const b64 = (input: string | ArrayBuffer): string => {
        const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
        let s = "";
        for (const c of bytes) s += String.fromCharCode(c);
        return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      };
      const now = Math.floor(Date.now() / 1000);
      const signingInput = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT", kid }))}.${b64(JSON.stringify({ iat: now, exp: now + 300, aud: "/admin/" }))}`;
      const secretBytes = new Uint8Array((secret.match(/../g) ?? []).map((h) => parseInt(h, 16)));
      const ck = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const sig = await crypto.subtle.sign("HMAC", ck, new TextEncoder().encode(signingInput));
      return connPost(`${site.replace(/\/+$/, "")}/ghost/api/admin/posts/?source=html`, {
        method: "POST",
        headers: { authorization: `Ghost ${signingInput}.${b64(sig)}`, "content-type": "application/json" },
        body: JSON.stringify({
          posts: [{
            title: String(b.title ?? text.split("\n")[0].slice(0, 100)),
            html: text, status: "published",
          }],
        }),
      });
    }
    case "beehiiv": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<api_key>:<publication_id>" — beehiiv → Settings → API
      // ('pub_…' id). Create-post is a Max/Enterprise endpoint; since
      // Aug-2026 it must carry status:'confirmed' to publish immediately.
      const [key, pub = ""] = cred.split(":", 2);
      if (!pub) return { ok: false, status: 500, error: "conn:beehiiv must be '<api_key>:<publication_id>'" };
      return connPost(`https://api.beehiiv.com/v2/publications/${pub}/posts`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          title: String(b.title ?? text.split("\n")[0].slice(0, 100)),
          status: "confirmed", content: { free_web: text },
        }),
      });
    }
    case "webhook": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<url>" or "<url>|<bearer>" — generic outbound bridge to
      // Zapier/Make/n8n/IFTTT/Pabbly, which fan out to every other network.
      const [url, bearer = ""] = cred.split("|");
      if (!url.startsWith("https://"))
        return { ok: false, status: 500, error: "conn:webhook must be an https:// url (|bearer optional)" };
      // Discord/Slack incoming webhooks reject the generic {text} envelope —
      // send their native field instead.
      const discord = url.includes("discord.com/api/webhooks") || url.includes("discordapp.com/api/webhooks");
      return connPost(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify(discord
          ? { content: text }
          : {
            text, source: "lazynext", ts: Date.now(),
            ...(typeof b.payload === "object" && b.payload !== null ? { payload: b.payload } : {}),
          }),
      });
    }
    case "ayrshare": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<api_key>" — ayrshare.com dashboard → API Key. One call fans
      // out to every linked network — incl. TikTok, YouTube, Snapchat and
      // GMB, which have no sane direct posting API. Omit 'platforms' to post
      // to all linked networks ("all" is not a documented platform value).
      const media = b.media_url ?? b.image_url;
      return connPost("https://api.ayrshare.com/api/post", {
        method: "POST",
        headers: { authorization: `Bearer ${cred}`, "content-type": "application/json" },
        body: JSON.stringify({
          post: text,
          ...(b.platforms ? { platforms: b.platforms as string[] } : {}),
          ...(media ? { mediaUrls: [String(media)] } : {}),
          ...(b.title ? { title: String(b.title) } : {}),
          ...(b.subreddit ?? b.to ? { subreddit: String(b.subreddit ?? b.to) } : {}),
        }),
      });
    }
    case "postiz": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<api_key>|<integration_id>[|<base_url>]" — Postiz → Settings →
      // Public API key; integration (= channel) ids from GET …/public/v1/
      // integrations. base_url defaults to cloud; self-hosted is
      // '<domain>/api'. The auth header takes the raw key — no Bearer prefix.
      const [key, integ = "", baseRaw = ""] = cred.split("|");
      if (!integ)
        return { ok: false, status: 500, error: "conn:postiz must be '<api_key>|<integration_id>[|<base_url>]'" };
      const base = (baseRaw || "https://api.postiz.com").replace(/\/+$/, "");
      // Every platform validates a settings.__type — resolve each
      // integration's provider so a bare text post passes schema checks
      // where possible. integ may be one id, a comma list, or '*' — the
      // Postiz social backend then fans one dispatch out to every connected
      // (non-disabled) channel in a single /posts call.
      const byId = new Map<string, string>();
      const siteById = new Map<string, string>();
      const il = await connPost(`${base}/public/v1/integrations`, {
        method: "GET", headers: { authorization: key },
      });
      const all: string[] = [];
      if (il.ok) {
        const list = Array.isArray(il.body)
          ? (il.body as { id?: unknown; identifier?: string; provider?: string; disabled?: boolean; internalId?: string }[])
          : (((il.body as { integrations?: unknown[] })?.integrations ?? []) as { id?: unknown; identifier?: string; provider?: string; disabled?: boolean; internalId?: string }[]);
        for (const i of list) {
          byId.set(String(i.id), i.identifier ?? i.provider ?? "");
          if (i.internalId) siteById.set(String(i.id), i.internalId);
          if (!i.disabled) all.push(String(i.id));
        }
      }
      // Upstream Postiz bug FIXED in-image (ops/postiz/Dockerfile + live
      // POSTIZ_CMD boot patch): KickDto was an EMPTY class and validatePosts()
      // 400s on zero-metadata classes under forbidUnknownValues. The image now
      // appends `IsOptional()(KickDto.prototype, "_lzfix")` to the compiled
      // kick.dto.js at boot — verified PUBLISHED 2026-10-04. Providers that
      // re-break on an unpatched image go back in this set.
      const BROKEN_DTO = new Set<string>();
      // Video-only providers can't carry a text post — YouTube's DTO needs
      // settings.title+type AND the provider needs a video upload, so a bare
      // text fan-out 400s the whole batch on it (verified 2026-10-05:
      // posts.16 youtube rejected the 18-channel '*' dispatch). Excluded
      // from '*' only — an explicit integration id still targets it.
      const NO_TEXT_FANOUT = new Set<string>(["youtube"]);
      const targets = (integ === "*"
        ? all.filter((id) => !NO_TEXT_FANOUT.has(byId.get(id) ?? ""))
        : integ.split(",").map((s) => s.trim()).filter(Boolean)
      ).filter((id) => !BROKEN_DTO.has(byId.get(id) ?? ""));
      if (!targets.length)
        return { ok: false, status: 503, error: "conn:postiz resolved zero target integrations" };
      // Check the entire audience before warm-up or any delivery. Never
      // trim a selection and publish a partial result behind the user's back.
      if (!dry && (pausedBatch(targets.map(id => byId.get(id))) ||
          pausedChat(String((b.settings as Record<string, unknown> | undefined)?.__type ?? ""))))
        return { ok: false, status: 423, error: CHAT_PAUSED };
      // Self-hosted wordpress channel targets a CF Container that sleeps after
      // 30m idle — Postiz's publish fetch times out against a cold start
      // (~45s) and the post lands in ERROR. Pre-warm the site before dispatch.
      const wpId = targets.find((id) => byId.get(id) === "wordpress");
      if (wpId) {
        const site = siteById.get(wpId);
        const origin = (site?.startsWith("http") ? site : "https://blog.lazynext.com").replace(/\/+$/, "");
        try {
          await fetch(origin, { signal: AbortSignal.timeout(75000) });
        } catch { /* wake attempt is best-effort */ }
      }
      // Same cold-start failure for the self-hosted Listmonk container —
      // pre-warm it too when listmonk is in the target set.
      if (targets.some((id) => byId.get(id) === "listmonk")) {
        try {
          await fetch("https://listmonk.lazynext.com/", { signal: AbortSignal.timeout(75000) });
        } catch { /* wake attempt is best-effort */ }
      }
      // Blogging providers schema-check settings.title — derive one from the
      // first line/sentence so a bare {text} dispatch passes validation.
      const title = (text.split(/\r?\n|\.\s+/)[0] || text).slice(0, 120) || text.slice(0, 80);
      const titleful = new Set(["wordpress", "devto", "hashnode", "medium", "ghost", "blogger", "dribbble", "skool"]);
      // This is a public site asset. Its stable UUID identifies the canonical
      // asset URL independently of a particular storage provider.
      const mediaful = new Set(["dribbble", "instagram", "pinterest"]);
      const brandMedia = [{
        id: "c3a2118d-db76-5e5e-bb24-5042a7123c48",
        path: "https://lazynext.com/lazynext-card.png",
        alt: "Lazynext logo and website address, lazynext.com",
      }];
      return connPost(`${base}/public/v1/posts`, {
        method: "POST",
        headers: { authorization: key, "content-type": "application/json" },
        body: JSON.stringify({
          type: "now", date: new Date().toISOString(), shortLink: false, tags: [],
          posts: targets.map((id) => {
            const provider = byId.get(id) ?? "";
            return {
              integration: { id },
              value: [{ content: text, image: mediaful.has(provider) ? brandMedia : [] }],
              settings: (b.settings as object) ?? {
                ...(provider ? { __type: provider } : {}),
                ...(titleful.has(provider) ? { title } : {}),
                // wordpress settings.type IS the REST route slug — "posts",
                // not "post" (singular → /wp-json/wp/v2/post → rest_no_route).
                ...(provider === "wordpress" ? { type: "posts" } : {}),
                // Whop rejects posts without company+experience — the Lazynext
                // community's public forum (ops/postiz/CHANNELS.md).
                ...(provider === "whop" ? { company: "biz_8CFM24RGaG1WsO", experience: "exp_rQ6uPLpXZJICPE" } : {}),
                // SlackDto requires settings.channel (IsDefined) — default to
                // the Lazynext workspace's #social channel (T0C64BGAT26).
                ...(provider === "slack" ? { channel: "C0C64BGCVT4" } : {}),
                // DiscordDto requires settings.channel — default to the
                // Lazynext guild's #general (1556364628571984014).
                ...(provider === "discord" ? { channel: "1556364628571984014" } : {}),
                // SkoolDto requires settings.group + settings.label — default
                // to the joined Creator Empire community's General discussion
                // (ops/postiz/CHANNELS.md).
                ...(provider === "skool" ? { group: "387e45b29ebe4c54a80b5154bb82779e", label: "3ae008241ddb49acbf6c15276aa9876e" } : {}),
                // HashnodeSettingsDto requires publication (id) + ≥1 tag
                // ({value:id,label}) — the Lazynext publication + the
                // "Artificial Intelligence" tag id from the provider's
                // publications/tags tools.
                ...(provider === "hashnode" ? { publication: "6ac1180493383ddaacaa87b6", tags: [{ value: "56744721958ef13879b94927", label: "Artificial Intelligence" }] } : {}),
                // PinterestSettingsDto requires the NUMERIC board id — the
                // "Lazynext" board created on the connected account.
                ...(provider === "pinterest" ? { board: "1152288323350959323" } : {}),
                // ListmonkDto requires subject/preview/list — default to the
                // Default list (id 1); subject doubles as campaign title.
                ...(provider === "listmonk" ? { subject: title, preview: title, list: "3" } : {}),
                // LemmyDto reuses the reddit shape — subreddit[].value needs
                // id (community id string) + subreddit (name) + title.
                // Default: !lazynext@lemmy.cafe (community id 1163261).
                ...(provider === "lemmy" ? { subreddit: [{ value: { id: "1163261", subreddit: "lazynext", title }, label: "lazynext" }] } : {}),
              },
            };
          }),
        }),
      });
    }
    case "buffer": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<api_key>:<channel_id>" — buffer.com → Settings → API key;
      // the channel id is in the channel's dashboard URL. GraphQL createPost
      // lands in the channel queue; payload 'share_now': true publishes
      // immediately.
      const [key, chan = ""] = cred.split(":", 2);
      if (!chan) return { ok: false, status: 500, error: "conn:buffer must be '<api_key>:<channel_id>'" };
      return connPost("https://api.buffer.com", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          query: "mutation($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id } } ... on MutationError { message } } }",
          variables: {
            input: {
              text, channelId: chan, schedulingType: "automatic",
              mode: b.share_now === true ? "shareNow" : "addToQueue",
            },
          },
        }),
      });
    }
    case "letmepost": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<api_key>|<account_ids_csv>[|<base_url>]" — letmepost.dev API
      // key; account ids from GET /v1/accounts. Base defaults to the hosted
      // API; self-hosted image takes '<domain>'. The key value: their
      // reviewed app-of-record posts to X/Bluesky/Pinterest/Facebook/
      // Instagram/Threads/LinkedIn/TikTok — no per-platform developer
      // approval needed on our side.
      const [key, accts = "", baseRaw = ""] = cred.split("|");
      if (!accts)
        return { ok: false, status: 500, error: "conn:letmepost must be '<api_key>|<account_ids>[|<base_url>]'" };
      const base = (baseRaw || "https://api.letmepost.dev").replace(/\/+$/, "");
      return connPost(`${base}/v1/posts`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          text,
          targets: accts.split(",").map((s) => s.trim()).filter(Boolean).map((accountId) => ({ accountId })),
          ...(b.media_url ? { media: [{ kind: String(b.media_kind ?? "image"), url: String(b.media_url) }] } : {}),
        }),
      });
    }
    case "youtube": {
      // cred: "<access_token>" or durable "<refresh_token>:<client_id>:<client_secret>"
      // — video upload only; YouTube has no text-post API. Resumable upload:
      // init returns the upload URL in `location`.
      const media = String(b.media_url ?? "");
      if (!media) return { ok: false, status: 400, error: "youtube requires media_url — no text/community posts via API" };
      const yt = await googleAccessToken(cred, connPost);
      if (!yt) return { ok: false, status: 401, error: "google token refresh failed" };
      const init = await fetch("https://upload.youtube.com/upload/youtube/v3/videos?part=snippet,status&uploadType=resumable", {
        method: "POST",
        headers: { authorization: `Bearer ${yt}`, "content-type": "application/json" },
        body: JSON.stringify({
          snippet: { title: (text || "Lazynext").slice(0, 100), description: String(b.body ?? text) },
          status: { privacyStatus: String(b.privacy ?? "public") },
        }),
      });
      const loc = init.headers.get("location");
      if (!init.ok || !loc) {
        const errBody = await init.text().catch(() => "");
        return { ok: false, status: init.status, error: `upload init failed: ${errBody.slice(0, 200)}` };
      }
      const vid = await fetch(media);
      if (!vid.ok || !vid.body) return { ok: false, status: 400, error: `media_url not fetchable (${vid.status})` };
      const up = await fetch(loc, {
        method: "PUT",
        headers: { "content-type": vid.headers.get("content-type") ?? "video/mp4" },
        body: vid.body,
      });
      const ud = (await up.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: up.ok, status: up.status, body: ud,
        error: up.ok ? undefined : String(((ud as { error?: { message?: string } }).error?.message) ?? up.status) };
    }
    case "tiktok": {
      // cred: "<access_token>" — PULL_FROM_URL lets TikTok fetch the video
      // itself; the video_url domain/prefix must be verified in the dev app
      // (else url_ownership_unverified). privacy_level is required for
      // direct post — unaudited apps may only post SELF_ONLY.
      const media = String(b.media_url ?? "");
      if (!media) return { ok: false, status: 400, error: "tiktok requires media_url (video) — no text posts via API" };
      return connPost("https://open.tiktokapis.com/v2/post/publish/video/init/", {
        method: "POST",
        headers: { authorization: `Bearer ${cred.split(":")[0]}`, "content-type": "application/json" },
        body: JSON.stringify({
          post_info: {
            title: (text || "Lazynext").slice(0, 150),
            privacy_level: String(b.privacy ?? "SELF_ONLY"),
          },
          source_info: { source: "PULL_FROM_URL", video_url: media },
        }),
      });
    }
    case "gmb": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      if (cred === "ayrshare") return ayrsharePost(env, "gmb", text, b, connPost);
      // cred: "<access_token>:<accounts/{a}/locations/{l}>" or durable
      // "<refresh_token>:<client_id>:<client_secret>:<accounts/{a}/locations/{l}>"
      // — Google Business Profile local post ("update" card on the listing).
      const parts = cred.split(":");
      const refreshable = parts[0]?.startsWith("1//") && parts.length === 4;
      const loc = refreshable ? parts[3] : parts[1] ?? "";
      if (!loc) return { ok: false, status: 500, error: "conn:gmb must be '<token>:<accounts/{a}/locations/{l}>'" };
      const token = refreshable
        ? await googleAccessToken(parts.slice(0, 3).join(":"), connPost)
        : parts[0];
      if (!token) return { ok: false, status: 401, error: "google token refresh failed" };
      return connPost(`https://mybusiness.googleapis.com/v4/${loc}/localPosts`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          languageCode: "en", summary: text, topicType: "STANDARD",
          callToAction: { actionType: "LEARN_MORE", url: String(b.link ?? "https://lazynext.com") },
        }),
      });
    }
    case "lemmy": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<instance_base>|<username>|<password>" — password login per
      // call keeps the flat-cred contract (jwt rotates per login anyway).
      // Payload 'to' = community_id, 'body' = post body.
      const [inst = "", user = "", pass = ""] = cred.split("|");
      if (!inst || !user || !pass)
        return { ok: false, status: 500, error: "conn:lemmy must be '<instance_base>|<username>|<password>'" };
      const base = inst.replace(/\/+$/, "");
      const login = await connPost(`${base}/api/v3/user/login`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ username_or_email: user, password: pass }),
      });
      const jwt = (login.body as { jwt?: string } | undefined)?.jwt;
      if (!login.ok || !jwt) return { ok: false, status: login.status ?? 401, error: "lemmy login failed" };
      return connPost(`${base}/api/v3/post`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${jwt}` },
        body: JSON.stringify({
          name: text.slice(0, 200), body: String(b.body ?? text),
          community_id: Number(b.to ?? 0) || undefined, auth: jwt,
        }),
      });
    }
    case "listmonk": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<base_url>|<user>|<pass>|<list_id>" — creates a draft campaign
      // (send:false) for review before broadcast.
      const [bs = "", user = "", pass = "", list = ""] = cred.split("|");
      if (!bs || !list)
        return { ok: false, status: 500, error: "conn:listmonk must be '<base_url>|<user>|<pass>|<list_id>'" };
      return connPost(`${bs.replace(/\/+$/, "")}/api/campaigns`, {
        method: "POST",
        headers: { authorization: `Basic ${btoa(`${user}:${pass}`)}`, "content-type": "application/json" },
        body: JSON.stringify({
          name: text.slice(0, 80), subject: String(b.subject ?? text.slice(0, 80)),
          lists: [Number(list)], type: "regular", content_type: "html",
          body: String(b.body ?? text), send_later: false,
        }),
      });
    }
    case "snapchat": {
      // A Story requires an approved Public Profile and a media object the
      // operator has already uploaded. Never infer either from a text post.
      const [token, profile, other] = cred.split(":");
      const media = String(b.media_id ?? "");
      const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
      if (!token || other !== undefined || !uuid.test(profile ?? "") || !uuid.test(media))
        return { ok: false, status: 400, error: "Snapchat requires a Public Profile grant, profile ID and uploaded media_id" };
      const result = await connPost(`https://businessapi.snapchat.com/v1/public_profiles/${profile}/stories`, {
        method: "POST", redirect: "manual",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ media_id: media }),
      });
      if (!opts.dryRun && (!result.ok || (result.body as { request_status?: string })?.request_status !== "SUCCESS"))
        return { ok: false, status: result.status, error: "Snapchat did not accept the Story" };
      return result;
    }
    case "nostr": {
      if (!text) return { ok: false, status: 400, error: "text required" };
      // cred: "<64-hex privkey>[|wss://relay1,wss://relay2]" — NIP-01 signed
      // note to real relay websockets (Workers support outbound WebSocket).
      return nostrPublish(cred, text, dry ? opts.capture ?? [] : undefined);
    }
    case "brevo": {
      const to = String(b.to ?? "");
      if (!to) return { ok: false, status: 400, error: "to required" };
      // `fetch` here is the transport binding declared above: the recorder on a
      // dry run, the global fetch on a real send. brevoSend owns its own
      // transport (that is why this connector used to refuse a preview), so the
      // binding is threaded in rather than assumed.
      return brevoSend(env, to, String(b.subject ?? "Lazynext"), String(b.html ?? text),
        undefined, undefined, "connector:brevo", fetch);
    }
    case "signwell": {
      if (!dry) return { ok: false, status: 400, error: "use /api/v1/signwell/send for signing" };
      if (!b.template_id || !b.signer_email)
        return { ok: false, status: 400, error: "template_id and signer_email required" };
      const result = await signwellSendFromTemplate(env, signwellOptions(b), dry.fetch);
      return { ok: result.ok, status: result.status };
    }
    default:
      return { ok: false, error: `unknown connector '${id}'` };
  }
}

// --- Scheduled-post dispatch ------------------------------------------------
// Queue-backed publisher for /api/v1/social/posts. D1 `social_posts` is the
// source of truth; Cloudflare Queue `social-posts` is the delivery layer:
//   - each insert sends {post_id} with delaySeconds (second-precision vs the
//     old ±10min cron latency) when run_at is inside Queues' 12h window
//   - the queue consumer claims + dispatches each message (index.ts `queue()`)
//   - the cron sweep enqueues any due 'queued' row — the cold path for
//     run_at > 12h and the safety net for a lost producer send
//   - transient failures requeue via run_at backoff; the sweep re-enqueues
// Claim-then-send: the UPDATE … WHERE status='queued' claim is atomic in D1,
// so at-least-once queue delivery + duplicate cron enqueues can never
// double-post (the second claimant's `changes` is 0).
const SOCIAL_MAX_ATTEMPTS = 6;
// 'posting' rows carry their claim deadline in run_at — a consumer invocation
// is wall-clock-capped by the runtime (~15min), so a row past a 20min deadline
// is by definition an orphan (its consumer is dead), never a live dispatch.
const SOCIAL_STUCK_MS = 20 * 60_000;
const QUEUE_DELAY_MAX = 43_200; // Queues delaySeconds cap (12h)

export type SocialPostOutcome = "posted" | "failed" | "requeued" | "skipped";

// Hold only the affected destinations. Skip credentials entirely for
// named chats. No attempt or queue state changes are made for held rows.
async function allowedPostRows(env: Env, postId?: number): Promise<string> {
  const hooks = "SELECT DISTINCT lower(trim(connector)) AS route FROM social_posts " +
    "WHERE lower(trim(connector)) IN ('webhook','teams','mattermost','matrix') AND ";
  const match = postId === undefined
    ? env.DB.prepare(hooks + "status IN ('queued', 'posting') AND run_at <= ?").bind(Date.now())
    : env.DB.prepare(hooks + "id = ? AND status = 'queued'").bind(postId);
  const rows = await match.all<{ route: string }>();
  const held = new Set<string>();
  for (const { route } of rows.results ?? []) {
    if (!isHookRoute(route)) continue;
    try {
      if (pausedChatTarget(route, await connCred(env, route))) held.add(route);
    } catch {
      // A settings failure on one hook must not stall unrelated routes.
      held.add(route);
    }
  }
  return eligibleForPosting(held);
}

// One message = one row. 'skipped' covers cancelled rows and duplicate
// deliveries that arrive after the row already left 'queued'.
export async function dispatchSocialPost(env: Env, postId: number): Promise<SocialPostOutcome> {
  const allowed = await allowedPostRows(env, postId);
  const claim = await env.DB.prepare(
    "UPDATE social_posts SET status = 'posting', attempts = attempts + 1, run_at = ? WHERE id = ? AND status = 'queued' AND " + allowed,
  ).bind(Date.now() + SOCIAL_STUCK_MS, postId).run();
  if (!claim.meta.changes) return "skipped";
  const row = await env.DB.prepare(
    "SELECT connector, payload, attempts FROM social_posts WHERE id = ?",
  ).bind(postId).first<{ connector: string; payload: string; attempts: number }>();
  if (!row) return "skipped";

  // Daily cap — the same counter the direct route uses, so a scheduled post
  // and an ad-hoc dispatch cannot jointly exceed one provider ceiling. Parked
  // terminal like a breaker trip instead of requeued: the counter resets at UTC
  // midnight, and "post it a day late" is a human decision, not something the
  // retry machine should silently choose (it would also burn the attempt
  // budget that exists for transient failures).
  const cap = await consumeConnectorDailyCap(env, row.connector);
  if (!cap.allow) {
    const reason = `daily cap: ${cap.error} — resets ${capResetsAt()}`;
    await env.DB.prepare(
      "UPDATE social_posts SET status = 'failed', last_error = ? WHERE id = ?",
    ).bind(reason.slice(0, 400), postId).run();
    await recordDispatchAudit(env, row.connector, false, 429, "scheduled", {
      error: cap.error, rate_limited: true, per_day: cap.per_day, used: cap.used, day: cap.day,
    });
    return "failed";
  }

  // Copy quality gate — before any provider call and before the governance
  // record, so a blocked post mutates nothing. The row is already claimed
  // ('posting'), so a block must park it TERMINAL: the text is fixed at
  // creation, and requeueing would retry the same copy forever. Mirrors how a
  // breaker trip parks the row. Only a conformance/certification claim blocks —
  // a style tell is not a legal risk, so warnings never stop a scheduled post.
  let scheduledCopy = "";
  try {
    const p = JSON.parse(row.payload || "{}") as Record<string, unknown>;
    scheduledCopy = [p.text, p.title, p.subject, p.body]
      .filter((v): v is string => typeof v === "string")
      .join("\n");
  } catch {
    scheduledCopy = ""; // malformed payload: the provider call will surface it
  }
  const postCopy = scheduledCopy ? lintCopy(scheduledCopy) : [];
  const postBlocks = blockingFindings(postCopy);
  if (postBlocks.length) {
    const ruleIds = [...new Set(postBlocks.map((f) => f.rule_id))];
    const reason = `copy gate: ${ruleIds.join(", ")} — ${describeCopyFindings(postBlocks)}`;
    await env.DB.prepare(
      "UPDATE social_posts SET status = 'failed', last_error = ? WHERE id = ?",
    ).bind(reason.slice(0, 400), postId).run();
    await recordDispatchAudit(env, row.connector, false, 422, "scheduled", {
      error: "copy gate", rule_ids: ruleIds,
    });
    return "failed";
  }

  // Circuit breaker gate — fail closed before the provider call. The row was
  // just claimed, so a blocked send is parked terminal ('failed') with the
  // reason attached; the claim/requeue machine is untouched (no retry loop
  // hammering a provider we already decided to stop calling).
  const decision = await outboundDecision(env, row.connector);
  if (!decision.allow) {
    const reason = `breaker: ${decision.reason ?? "blocked"}`;
    await env.DB.prepare(
      "UPDATE social_posts SET status = 'failed', last_error = ? WHERE id = ?",
    ).bind(reason.slice(0, 400), postId).run();
    await noteBreakerTrip(env, row.connector, decision.reason ?? "blocked");
    return "failed";
  }

  // Decision gate — same scope-aware opt-in as direct dispatch. A blocked row
  // is parked terminal with the missing approval named in last_error; it is
  // never requeued against a provider we are not allowed to call.
  const gate = await decisionGate(env, { type: "social.post", connector: row.connector, target: row.connector });
  if (!gate.allow) {
    const reason = `decision gate: ${gate.reason ?? "blocked"}`;
    await env.DB.prepare(
      "UPDATE social_posts SET status = 'failed', last_error = ? WHERE id = ?",
    ).bind(reason.slice(0, 400), postId).run();
    return "failed";
  }

  // Governance record — same fail-closed rule as direct dispatch. A scheduled
  // post is an external side effect, so it must carry a decision package.
  let decisionId = 0;
  try {
    const pkg = await openDispatchDecision(env, {
      connector: row.connector,
      action: "social.post",
      target: row.connector,
      cost_cents: estimateCostCents(row.connector),
      source: "scheduled",
    });
    decisionId = pkg.id;
  } catch (err) {
    const reason = `decision: ${err instanceof Error ? err.message : String(err)}`.slice(0, 400);
    await env.DB.prepare(
      "UPDATE social_posts SET status = 'failed', last_error = ? WHERE id = ?",
    ).bind(reason, postId).run();
    return "failed";
  }

  // attempts is post-claim — the same count the old pre-claim `attempts+1`
  // comparisons used. Requeue keeps 'queued'+future run_at so the cron sweep
  // re-enqueues it; linear backoff gives a downed platform breathing room
  // (5/10/15/20/25min) instead of the old flat next-tick hammer.
  const failOrRequeue = async (errText: string): Promise<SocialPostOutcome> => {
    if (row.attempts >= SOCIAL_MAX_ATTEMPTS) {
      await env.DB.prepare(
        "UPDATE social_posts SET status = 'failed', last_error = ? WHERE id = ?",
      ).bind(errText, postId).run();
      return "failed";
    }
    await env.DB.prepare(
      "UPDATE social_posts SET status = 'queued', run_at = ?, last_error = ? WHERE id = ?",
    ).bind(Date.now() + row.attempts * 300_000, errText, postId).run();
    return "requeued";
  };

  try {
    // callConnector's brevo case ignores `cred` (brevoSend re-resolves
    // conn:brevo→BREVO_API_KEY itself) — gate on brevoCred presence instead.
    const cred = row.connector === "brevo"
      ? ((await brevoCred(env)) ? "brevo" : null)
      : await connCred(env, row.connector);
    if (!cred) {
      // Not connected isn't a dispatch error — park the row visibly instead
      // of burning retries on a credential nobody can mint from here.
      await env.DB.prepare(
        "UPDATE social_posts SET status = 'failed', last_error = ? WHERE id = ?",
      ).bind(`'${row.connector}' not connected — set it in Settings → Connector library`, postId).run();
      await closeDispatchDecision(env, decisionId, false, "connector not connected");
      return "failed";
    }
    const out = await callConnector(env, row.connector, cred, JSON.parse(row.payload) as Record<string, unknown>);
    if (out.ok) {
      await env.DB.prepare(
        "UPDATE social_posts SET status = 'posted', last_error = NULL, posted_at = ? WHERE id = ?",
      ).bind(Date.now(), postId).run();
      await recordDispatchAudit(env, row.connector, true, out.status, "scheduled");
      // No task id to stamp: `social_posts` carries no task lineage column, and
      // the row is claimed by the queue/cron sweep — not by the task that
      // scheduled it. Passing an id here would be invention, so the package
      // stays unlinked and `missionReport` shows it without a task.
      await closeDispatchDecision(env, decisionId, true);
      await recordDispatchLedger(env, row.connector, {
        ok: true, retries: Math.max(row.attempts - 1, 0), source: "scheduled",
      });
      return "posted";
    }
    await recordDispatchAudit(env, row.connector, false, out.status, "scheduled");
    await closeDispatchDecision(env, decisionId, false, String(out.error ?? out.status ?? "dispatch failed"));
    await recordDispatchLedger(env, row.connector, {
      ok: false, retries: Math.max(row.attempts - 1, 0), source: "scheduled",
    });
    if (out.status === 423 && out.error === CHAT_PAUSED) {
      // The final recipient list is only known after resolving the relay.
      // Retain the content and a visible reason for explicit review.
      await env.DB.prepare(
        "UPDATE social_posts SET status = 'failed', last_error = ? WHERE id = ? AND status = 'posting'",
      ).bind(CHAT_PAUSED, postId).run();
      return "failed";
    }
    return await failOrRequeue(String(out.error ?? out.status ?? "dispatch failed"));
  } catch (e) {
    await recordDispatchAudit(env, row.connector, false, undefined, "scheduled");
    await closeDispatchDecision(env, decisionId, false, e instanceof Error ? e.message : String(e));
    await recordDispatchLedger(env, row.connector, {
      ok: false, retries: Math.max(row.attempts - 1, 0), source: "scheduled",
    });
    return await failOrRequeue(e instanceof Error ? e.message : String(e));
  }
}

// Producer hot path — inserts send their own queue message when run_at is
// inside the 12h delaySeconds window. Beyond that (or on a send failure) the
// cron sweep enqueues at due time, so a missed send is latency, not loss.
export async function queueSocialPost(env: Env, postId: number, runAt: number): Promise<void> {
  if (!env.SOCIAL_QUEUE) return;
  const delay = Math.floor((runAt - Date.now()) / 1000);
  if (delay > QUEUE_DELAY_MAX) return;
  await env.SOCIAL_QUEUE.send(
    { post_id: postId },
    { delaySeconds: Math.max(0, delay) },
  ).catch(() => undefined);
}

export async function dispatchScheduledPosts(env: Env): Promise<{ posted: number; failed: number }> {
  // Self-heal the table — a fresh D1 or a dropped schema gets one cheap DDL
  // per sweep, which no-ops once the table exists.
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS social_posts (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       connector TEXT NOT NULL,
       payload TEXT NOT NULL,
       run_at INTEGER NOT NULL,
       status TEXT NOT NULL DEFAULT 'queued',
       attempts INTEGER NOT NULL DEFAULT 0,
       last_error TEXT,
       created_at INTEGER NOT NULL,
       posted_at INTEGER
     )`,
  ).run();
  const now = Date.now();
  const allowed = await allowedPostRows(env);
  // Rescue claims orphaned by a dead consumer — 'posting' + claim deadline
  // (run_at) in the past means nobody owns the row. Rescue runs BEFORE the
  // due-select so a rescued row is enqueued in the same tick.
  await env.DB.prepare(
    "UPDATE social_posts SET status = 'queued', run_at = ? WHERE status = 'posting' AND run_at <= ? AND " + allowed,
  ).bind(now, now).run();
  const { results: due } = await env.DB.prepare(
    "SELECT id FROM social_posts WHERE status = 'queued' AND run_at <= ? AND " + allowed + " ORDER BY run_at LIMIT 20",
  ).bind(now).all<{ id: number }>();

  let posted = 0, failed = 0;
  for (const row of due ?? []) {
    if (env.SOCIAL_QUEUE) {
      // Queue path — the consumer claims + dispatches. Every due 'queued' row
      // gets one message per tick until claimed; the atomic claim dedupes.
      await env.SOCIAL_QUEUE.send({ post_id: row.id }).catch(() => undefined);
      continue;
    }
    // No queue bound (pre-migration deploys) — dispatch inline, same cadence
    // as the pre-Queues implementation.
    const outcome = await dispatchSocialPost(env, row.id);
    if (outcome === "posted") posted++;
    else if (outcome === "failed") failed++;
  }
  return { posted, failed };
}

// Public media serve — unguessable UUID keys, read-only, cache-immutable.
// External platforms (Instagram, Pinterest, …) fetch these URLs server-side
// when publishing an image_url post, so the route sits in front of the
// bearer gate in index.ts like /oauth and /widget.js.
export async function handleMediaServe(req: Request, env: Env, path: string): Promise<Response> {
  const m = path.match(/^\/media\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/);
  if (!m || (req.method !== "GET" && req.method !== "HEAD"))
    return json({ error: "not found" }, 404);
  const metaRaw = await env.EPHEMERAL.get(`media:${m[1]}:meta`);
  if (!metaRaw) return json({ error: "not found" }, 404);
  let meta: { name?: string; type?: string; size?: number; store?: string };
  try {
    meta = JSON.parse(metaRaw);
  } catch {
    return json({ error: "not found" }, 404);
  }
  // The upload metadata determines eligibility and backend. Never promote
  // an orphaned blob or silently serve a different copy from another store.
  if (!meta?.type || (!MEDIA_TYPES_IMG.has(meta.type) && !MEDIA_TYPES_VIDEO.has(meta.type))
      || (meta.store !== undefined && meta.store !== "kv" && meta.store !== "r2"))
    return json({ error: "not found" }, 404);
  const obj = meta.store === "kv" ? null : await env.MEDIA?.get(`media/${m[1]}`);
  const bytes = obj ? await obj.arrayBuffer()
    : meta.store === "r2" ? null : await env.EPHEMERAL.get(`media:${m[1]}`, "arrayBuffer");
  if (!bytes?.byteLength || (meta.size !== undefined && meta.size !== bytes.byteLength))
    return json({ error: "not found" }, 404);
  const safeName = String(meta.name ?? "media").replace(/[^\w. -]/g, "_").slice(0, 120);
  return new Response(req.method === "HEAD" ? null : bytes, {
    headers: {
      "content-type": meta.type,
      "x-content-type-options": "nosniff",
      "content-length": String(bytes.byteLength),
      "content-disposition": `inline; filename="${safeName}"`,
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}
