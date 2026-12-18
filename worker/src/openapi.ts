const deliveryId = [{ in: "path", name: "id", required: true, schema: { type: "string", pattern: "^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$" } }];
function deliveryRead(summary: string, roles: string[] = ["deliveryOperator"]) {
  return { summary, "x-internal": true, security: roles.map(role => ({ [role]: [] })),
    responses: { "200": { description: "Authorized projection" }, "403": { description: "Wrong role" },
      "409": { description: "State changed" }, "410": { description: "Expired" }, "503": { description: "Unavailable" } } };
}

/** OpenAPI 3.1 spec for the public Lazynext API + MCP endpoint. */
export const OPENAPI_SPEC = {
  openapi: "3.1.0",
  info: {
    title: "Lazynext API",
    version: "1.0.0",
    description:
      "Public API for Lazynext - The Autonomous AI Company OS. " +
      "Authenticate with an `lzk_` API key: `Authorization: Bearer lzk_...` " +
      "(or `X-API-Key` header). Keys are scoped `read`/`write`/`admin` and rate-limited per minute. " +
      "GET routes need `read`; mutations need `write`; routes that act as the company " +
      "(connector dispatch, scheduled posts, ticket replies) need `admin`. " +
      "Internal paths require the operator bearer token. The optional /delivery/ service uses separate role credentials.",
  },
  servers: [{ url: "https://ai-company.lazynext.com" }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", description: "lzk_ API key" },
      apiKey: { type: "apiKey", in: "header", name: "X-API-Key" },
      internalAuth: { type: "http", scheme: "bearer", description: "Operator token (env.API_TOKEN) — not an lzk_ key" },
      backupReceipt: { type: "apiKey", in: "header", name: "Authorization", description: "Short-lived signature from the enrolled backup checker" },
      deliveryOperator: { type: "http", scheme: "bearer", description: "Scoped pilot operator" },
      deliveryReviewer: { type: "http", scheme: "bearer", description: "Designated reviewer only" },
      deliveryBrowser: { type: "http", scheme: "bearer", description: "Isolated browser runner" },
      deliveryReceiver: { type: "http", scheme: "bearer", description: "Read-only destination observer" },
    },
  },
  security: [{ bearerAuth: [] }, { apiKey: [] }],
  paths: {
    "/delivery/board": {
      get: { ...deliveryRead("Pilot configuration and up to 50 ticket summaries"),
        parameters: [{ in: "query", name: "after", schema: { type: "string" } }] },
    },
    "/delivery/tickets/{id}": {
      parameters: deliveryId,
      get: deliveryRead("Ticket evidence and activity"),
      post: {
        ...deliveryRead("Append one revision under the action-specific role",
          ["deliveryOperator", "deliveryReviewer", "deliveryBrowser", "deliveryReceiver"]),
        requestBody: { required: true, content: { "application/json": { schema: {
          type: "object", additionalProperties: false, required: ["operation", "action", "revision", "data"],
          properties: { operation: { type: "string", minLength: 16, maxLength: 63 },
            revision: { type: "integer", minimum: 0, maximum: 500 },
            action: { type: "string", enum: ["propose","authorize","claim","arm","browser","receipts",
              "accept","reject","reopen","cost","repair","reconcile","revoke"] }, data: { type: "object" } },
        } } } },
      },
    },
    "/delivery/jobs/{id}": { parameters: deliveryId, get: deliveryRead("One approved job for this observer", ["deliveryBrowser","deliveryReceiver"]) },
    "/delivery/review/{id}": { parameters: deliveryId, get: deliveryRead("Scoped handover for the named reviewer", ["deliveryReviewer"]) },
    "/delivery/export/{id}": { parameters: deliveryId, get: deliveryRead("Complete private chain with revision hashes") },
    "/delivery/erase/{id}": {
      parameters: deliveryId,
      post: { ...deliveryRead("Erase a revoked issue after confirming its ID and revision"),
        requestBody: { required: true, content: { "application/json": { schema: {
          type: "object", required: ["revision", "confirm"], properties: { revision: { type: "integer" }, confirm: { type: "string" } },
        } } } } },
    },
    "/api/v1/health": {
      get: { summary: "Service health (public)", security: [], responses: { "200": { description: "ok" } } },
    },
    "/api/v1/waitlist": {
      post: {
        summary: "Record waitlist interest only. No marketing enrollment or email.",
        security: [],
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["email"], properties: { email: { type: "string", format: "email" } } } } } },
        responses: { "200": { description: "Joined" }, "400": { description: "Invalid email" }, "429": { description: "Rate limit exceeded (5/day per IP)" } },
      },
    },
    "/api/v1/status": {
      get: { summary: "Company snapshot counters", responses: { "200": { description: "Counts" } } },
    },
    "/api/v1/briefings": {
      get: {
        summary: "List briefings",
        parameters: [{ name: "limit", in: "query", schema: { type: "integer", default: 20 } }],
        responses: { "200": { description: "Briefing list" } },
      },
    },
    "/api/v1/briefings/{id}": {
      get: {
        summary: "Get a full briefing",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Briefing" }, "404": { description: "Not found" } },
      },
    },
    "/api/v1/tasks": {
      get: {
        summary: "List task log entries",
        parameters: [{ name: "limit", in: "query", schema: { type: "integer", default: 50 } }],
        responses: { "200": { description: "Task list" } },
      },
      post: {
        summary: "Queue a task for agents (write scope)",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["description"],
                properties: {
                  description: { type: "string" },
                  channel: { type: "string", default: "cto.tasks" },
                  priority: { type: "integer" },
                  acceptance_criteria: { type: "array", items: { type: "string" } },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Task queued" } },
      },
    },
    "/api/v1/agents": {
      get: { summary: "Agent activity summary", responses: { "200": { description: "Agents" } } },
    },
    "/api/v1/knowledge/search": {
      post: {
        summary: "Search the knowledge base (text or vector)",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  query: { type: "string" },
                  vector: { type: "array", items: { type: "number" } },
                  topK: { type: "integer" },
                  category: { type: "string" },
                },
              },
            },
          },
        },
        responses: { "200": { description: "Matching chunks" } },
      },
    },
    "/api/v1/webhooks": {
      post: {
        summary: "Register an outbound webhook (write scope)",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["url"],
                properties: {
                  url: { type: "string", description: "https URL" },
                  channels: { type: "string", default: "*", description: "csv channels or *" },
                  secret: { type: "string", description: "HMAC-SHA256 signing secret" },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Registered" } },
      },
      get: { summary: "List webhooks", responses: { "200": { description: "Webhooks" } } },
    },
    "/api/v1/webhooks/deliveries": {
      get: { summary: "Recent webhook deliveries", responses: { "200": { description: "Deliveries" } } },
    },
    "/api/v1/webhooks/{id}": {
      delete: {
        summary: "Deactivate a webhook",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Deactivated" } },
      },
    },
    "/api/v1/crm/leads": {
      get: { summary: "List CRM leads", responses: { "200": { description: "Leads" } } },
      post: {
        summary: "Create a CRM lead (write scope)",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type: "string" }, email: { type: "string", format: "email" }, company: { type: "string" }, status: { type: "string" }, source: { type: "string" }, notes: { type: "string" }, value_cents: { type: "integer" } } } } } },
        responses: { "201": { description: "Created" }, "400": { description: "name required" } },
      },
    },
    "/api/v1/crm/leads/{id}": {
      patch: {
        summary: "Update a CRM lead (write scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { status: { type: "string" }, notes: { type: "string" }, value_cents: { type: "integer" } } } } } },
        responses: { "200": { description: "Updated" } },
      },
      put: {
        summary: "Update a CRM lead (write scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { status: { type: "string" }, notes: { type: "string" }, value_cents: { type: "integer" } } } } } },
        responses: { "200": { description: "Updated" } },
      },
    },
    "/api/v1/crm/leads/{id}/evidence": {
      get: {
        summary: "List claim-level provenance for a lead (read scope)",
        description: "Returns every recorded enrichment claim with source URL, fetch time, evidence excerpt/hash, verification method, confidence, provider, and a verified/inferred/unknown disposition plus per-lead counts.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Evidence rows + summary" }, "404": { description: "lead not found" } },
      },
      post: {
        summary: "Record an evidence-backed claim for a lead (write scope) — additive, never rewrites qualification",
        description: "A claim needs a source_url, an evidence_excerpt, or an evidence_hash. exact/normalized methods require an excerpt or hash; fuzzy is recorded as 'inferred', no evidence as 'unknown'. Clients cannot force a disposition.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["claim"],
                properties: {
                  claim: { type: "string", description: "the asserted fact being recorded" },
                  source_url: { type: "string" },
                  fetched_at: { type: "string", format: "date-time" },
                  evidence_excerpt: { type: "string", description: "verbatim supporting text; hashed server-side when no hash is supplied" },
                  evidence_hash: { type: "string", description: "SHA-256 hex of the evidence" },
                  verification_method: { type: "string", enum: ["exact", "normalized", "fuzzy", "none"] },
                  confidence: { type: "number", minimum: 0, maximum: 1 },
                  provider: { type: "string" },
                },
              },
            },
          },
        },
        responses: { "201": { description: "{id, lead_id, claim, disposition, verification_method, confidence}" }, "400": { description: "invalid claim/evidence" }, "404": { description: "lead not found" } },
      },
    },
    "/api/v1/crm/evidence/summary": {
      get: {
        summary: "Evidence disposition counts + per-claim corroboration (read scope)",
        description: "Disposition counts across all leads plus a `corroboration` block: for every recorded claim, whether it was observed from at least two independent sources. Independence is the source URL's hostname (two pages on one site never corroborate), falling back to the provider name; an anonymous row never pairs. A claim with one observation always reports corroborated:false and corroboration_count:1.",
        responses: { "200": { description: "{summary: [{disposition, count}], corroboration: {total_claims, corroborated_claims, claims: [{claim, normalized_claim, corroborated, corroboration_count, distinct_sources, evidence_row_ids}]}}" } },
      },
    },
    "/api/v1/crm/evidence/corroborations": {
      get: {
        summary: "Per-claim corroboration across independent sources (read scope)",
        description: "Read-only view over crm_lead_evidence: every claim grouped by its normalized form, with corroborated (≥2 distinct sources), corroboration_count, the distinct source identities (domain:… or provider:…), and the matching evidence row ids. Computed, never stored — a single-source claim reports corroborated:false, corroboration_count:1.",
        responses: { "200": { description: "{corroboration: {total_claims, corroborated_claims, claims: [...]}}" } },
      },
    },
    "/api/v1/support/tickets": {
      get: { summary: "List support tickets", responses: { "200": { description: "Tickets" } } },
      post: {
        summary: "Open a support ticket (write scope)",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["subject"], properties: { subject: { type: "string" }, email: { type: "string", format: "email" }, body: { type: "string" }, status: { type: "string" }, priority: { type: "string" } } } } } },
        responses: { "201": { description: "Opened" }, "400": { description: "subject required" } },
      },
    },
    "/api/v1/support/tickets/{id}": {
      patch: {
        summary: "Update ticket status (write scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { status: { type: "string", enum: ["open", "pending", "resolved", "closed"] } } } } } },
        responses: { "200": { description: "Updated" } },
      },
      put: {
        summary: "Update ticket status (write scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { status: { type: "string", enum: ["open", "pending", "resolved", "closed"] } } } } } },
        responses: { "200": { description: "Updated" } },
      },
    },
    "/api/v1/support/tickets/{id}/reply": {
      post: {
        summary: "Reply to a ticket — emails the requester as the company (admin scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["body"], properties: { body: { type: "string" } } } } } },
        responses: { "200": { description: "Reply sent" }, "403": { description: "scope 'admin' required" } },
      },
    },
    "/api/v1/booking": {
      get: { summary: "List bookings", responses: { "200": { description: "Bookings" } } },
      post: {
        summary: "Create a booking (write scope)",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["title", "starts_at", "ends_at"], properties: { title: { type: "string" }, guest_name: { type: "string" }, guest_email: { type: "string", format: "email" }, starts_at: { type: "string", format: "date-time" }, ends_at: { type: "string", format: "date-time" }, notes: { type: "string" } } } } } },
        responses: { "201": { description: "Booked" }, "400": { description: "title + starts_at + ends_at required" } },
      },
    },
    "/api/v1/booking/{id}": {
      patch: {
        summary: "Cancel a booking (write scope) — sets status=cancelled",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Cancelled" } },
      },
      delete: {
        summary: "Cancel a booking (write scope) — sets status=cancelled",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Cancelled" } },
      },
    },
    "/api/v1/store/products": {
      get: { summary: "List store products", responses: { "200": { description: "Products" } } },
      post: {
        summary: "Create a store product (write scope)",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type: "string" }, description: { type: "string" }, price_cents: { type: "integer" }, currency: { type: "string" }, dodo_product_id: { type: "string" } } } } } },
        responses: { "201": { description: "Created" } },
      },
    },
    "/api/v1/store/orders": {
      get: { summary: "List store orders", responses: { "200": { description: "Orders" } } },
      post: {
        summary: "Create a store order (write scope)",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["product_id"], properties: { product_id: { type: "integer" }, customer_email: { type: "string" }, amount_cents: { type: "integer" }, currency: { type: "string" }, dodo_session_id: { type: "string" } } } } } },
        responses: { "201": { description: "Created" } },
      },
    },
    "/api/v1/marketing/contacts": {
      get: { summary: "List marketing contacts (Brevo-backed)", responses: { "200": { description: "Contacts" } } },
      post: {
        summary: "Add a marketing contact (write scope) — unsubscribed addresses are not re-added",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["email"], properties: { email: { type: "string", format: "email" }, name: { type: "string" }, subscribed: { type: "boolean" }, source: { type: "string" } } } } } },
        responses: { "201": { description: "Created" } },
      },
    },
    "/api/v1/marketing/contacts/{id}": {
      patch: {
        summary: "Update a marketing contact (write scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Updated" } },
      },
      put: {
        summary: "Update a marketing contact (write scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Updated" } },
      },
    },
    "/api/v1/marketing/campaigns": {
      get: { summary: "List email campaigns", responses: { "200": { description: "Campaigns" } } },
      post: {
        summary: "Create an email campaign (write scope)",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["name", "subject", "html"], properties: { name: { type: "string" }, subject: { type: "string" }, html: { type: "string" }, segment: { type: "string" }, brief: { type: "object", description: "Optional creative brief (each field <=400 chars). Never blocks; its canonical SHA-256 is recorded in the decision audit row at send time.", properties: { angle: { type: "string", maxLength: 400 }, hook: { type: "string", maxLength: 400 }, audience: { type: "string", maxLength: 400 }, proof: { type: "string", maxLength: 400 }, compliance_note: { type: "string", maxLength: 400 } }, additionalProperties: false } } } } } },
        responses: { "201": { description: "Created" }, "400": { description: "name + subject + html required, or an invalid brief" } },
      },
    },
    "/api/v1/marketing/campaigns/{id}/send": {
      post: {
        summary: "Send a campaign — decision-gated, copy-quality-gated, suppression-checked, List-Unsubscribe headers attached (write scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: {
          "200": { description: "Sent; echoes `brief` + `brief_sha256` when the campaign has a brief, and `copy_warnings` when warn-class findings exist" },
          "409": { description: "Only an unsent draft can start. If a send is in progress, finished, or interrupted, inspect the delivery history before taking further action." },
          "422": { description: "blocked by copy quality gate — an unsupported conformance/certification claim (rule_ids + findings in the body)" },
          "503": { description: "blocked by decision gate — no approved, unexpired package for campaign:<id>" },
        },
      },
    },
    "/api/v1/marketing/stats": {
      get: {
        summary: "Marketing funnel counters + email events (raw totals plus honest click/opens fields)",
        description: "Raw event totals/by_tag/recent are unchanged. Additive honesty fields: human_clicks (clicks that passed the bot/prefetch filter), bot_clicks (scanner prefetches incl. unsubscribe fetches), unsubscribe_clicks, and opens_are_proxy_inflated (true — image proxies fire open events server-side).",
        responses: { "200": { description: "Stats" } },
      },
    },
    "/api/v1/connectors": {
      get: {
        summary: "List connector ids with configured-credential status, plus declared capability metadata",
        description: "`connectors` is the original {id: boolean} map (does a credential exist — conn:{id} in KV, or the CONN_<ID> secret). `capabilities` is the additive declarative record per connector: auth_kind, supports_dry_run, rate_limit {per_day, enforced} and credential_hint (a SHAPE, never a value), with `configured` derived from the same credential resolution and never hardcoded. `rate_limit.enforced` indicates whether a daily counter applies. See docs/connectors/dry-run.md.",
        responses: { "200": { description: "Connector status map + capability table" } },
      },
    },
    "/api/v1/connectors/{id}": {
      post: {
        summary: "Dispatch through a connector — acts as the company (admin scope)",
        description: "Provide the connector payload and set dry_run to true to capture requests offline. The gate is skipped only for previews. Calls use redacted credentials and synthetic responses for multi-step flows. Postiz wildcard previews use a sample destination. Nostr emits unsigned EVENT frames. SignWell previews require template_id and signer_email. To request a signature, use the dedicated SignWell endpoint. A preview creates one audit row, consumes no dispatch slot, and creates no decision package. A real dispatch may include task_id to link an existing approval. This field is stripped before the provider call.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", description: "connector id from GET /api/v1/connectors" } }],
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { text: { type: "string" }, to: { type: "string" }, subject: { type: "string" }, html: { type: "string" }, title: { type: "string" }, media_id: { type: "string" }, media_url: { type: "string" }, image_url: { type: "string" }, template_id: { type: "string" }, signer_email: { type: "string" }, dry_run: { type: "boolean", description: "Render the request without sending it (no provider call, no decision package)" }, task_id: { type: "string", description: "Optional executing task id (lineage stamp on the decision package)" } } } } } },
        responses: { "200": { description: "Dispatched, or the dry-run preview" }, "403": { description: "scope 'admin' required" }, "404": { description: "unknown connector" }, "501": { description: "connector has no capturable transport — dry run refused" }, "503": { description: "connector not connected" } },
      },
    },
    "/api/v1/social/posts": {
      get: { summary: "List scheduled/published posts (D1 social_posts queue)", responses: { "200": { description: "Posts" } } },
      post: {
        summary: "Schedule a post — cron-dispatched at run_at through the connector (admin scope)",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["connector"], properties: { connector: { type: "string" }, text: { type: "string" }, at: { type: "string", format: "date-time", description: "ISO-8601; omit = publish now" }, image_url: { type: "string" }, to: { type: "string" }, subject: { type: "string" } } } } } },
        responses: { "201": { description: "Queued" }, "403": { description: "scope 'admin' required" } },
      },
    },
    "/api/v1/social/posts/{id}": {
      delete: {
        summary: "Cancel a queued post (admin scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Cancelled" }, "403": { description: "scope 'admin' required" } },
      },
    },
    "/api/v1/ops/breakers": {
      get: {
        summary: "Outbound circuit-breaker state (read scope)",
        description: "Current policy, per-connector dispatch counts in-window, and the last trips. Breakers gate connector dispatch and the social scheduler; a tripped breaker fails closed and records why.",
        responses: { "200": { description: "{policy, stats, trips}" } },
      },
      post: {
        summary: "Update breaker policy (admin scope)",
        description: "Partial update — volume, repeated-failure, error-rate, and deliverability thresholds. Every blocked send is recorded in social_posts.last_error and episodic_events scope 'breaker'.",
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { enabled: { type: "boolean" }, volume_limit: { type: "integer" }, volume_window_ms: { type: "integer" }, failure_limit: { type: "integer" }, failure_window_ms: { type: "integer" }, error_rate_limit: { type: "number" }, deliverability_limit: { type: "number" } } } } } },
        responses: { "200": { description: "Updated policy" }, "400": { description: "invalid threshold" }, "403": { description: "scope 'admin' required" } },
      },
    },
    "/api/v1/ops/breakers/reset": {
      post: {
        summary: "Clear the recorded breaker trip (admin scope)",
        description: "Clears the tripped marker only. Thresholds stay; dispatch resumes when the rolling counts fall back under policy.",
        responses: { "200": { description: "Reset" }, "403": { description: "scope 'admin' required" } },
      },
    },
    "/api/v1/media": {
      get: { summary: "List media library items", responses: { "200": { description: "Items (id, url, meta)" } } },
      post: {
        summary: "Upload media — base64 body stored in KV, public URL minted (write scope, 5MB cap)",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["type", "data_b64"], properties: { name: { type: "string" }, type: { type: "string", enum: ["png", "jpeg", "webp", "gif", "avif"] }, data_b64: { type: "string", description: "base64 payload" }, rights_basis: { type: "string", enum: ["own", "generated", "licensed", "unknown"], description: "Provenance for the asset. Defaults to 'unknown'; provenance only — never blocks dispatch." } } } } } },
        responses: { "201": { description: "{id, url: /media/{uuid}, rights_basis}" }, "400": { description: "invalid payload or rights_basis" }, "413": { description: "file too large (5MB max)" } },
      },
    },
    "/api/v1/media/{id}": {
      delete: {
        summary: "Delete a media item (write scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Deleted" } },
      },
    },
    "/media/{id}": {
      get: {
        summary: "Public media serve — social platforms fetch these URLs server-side (no key)",
        security: [],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Media bytes with stored content-type" }, "404": { description: "Not found" } },
      },
    },
    "/api/v1/signwell/documents": {
      get: { summary: "List SignWell documents (proxied)", responses: { "200": { description: "SignWell documents" } } },
    },
    "/api/v1/signwell/send": {
      post: {
        summary: "Preview or request a SignWell signature from a template (write scope)",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object",
          required: ["template_id", "signer_email"], properties: {
            template_id: { type: "string" }, signer_email: { type: "string", format: "email" },
            recipient_id: { type: "string" }, signer_name: { type: "string" }, placeholder_name: { type: "string" },
            subject: { type: "string" }, dry_run: { type: "boolean", description: "Capture the request offline using a sample placeholder." },
          },
        } } } },
        responses: { "200": { description: "SignWell response or offline preview" }, "400": { description: "Invalid request" }, "503": { description: "conn:signwell credential missing" } },
      },
    },
    "/api/v1/signwell/events": {
      get: { summary: "Recent SignWell webhook events (audit trail)", responses: { "200": { description: "Events" } } },
    },
    "/api/v1/signwell/webhook/{secret}": {
      post: {
        summary: "SignWell webhook ingress — URL path IS the shared secret (public)",
        security: [],
        parameters: [{ name: "secret", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Recorded" }, "403": { description: "bad secret" } },
      },
    },
    "/api/v1/sign/requests": {
      get: { summary: "List native e-sign requests", responses: { "200": { description: "Requests" } } },
      post: {
        summary: "Create a native e-sign request (write scope) — doc snapshotted into KV at creation, signer emailed a token link",
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["title", "signer_email"], properties: { title: { type: "string" }, signer_email: { type: "string", format: "email" }, signer_name: { type: "string" }, doc_html: { type: "string" }, doc_text: { type: "string" }, doc_url: { type: "string", description: "fetched at creation; must serve text/html or text/plain" } } } } } },
        responses: { "201": { description: "One private signing URL with public_id and initial delivery status" }, "400": { description: "title/signer_email/doc_* required" }, "503": { description: "Signing is unavailable" } },
      },
    },
    "/api/v1/sign/requests/{id}": {
      get: {
        summary: "Sign request detail + audit trail",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Request" }, "404": { description: "Not found" } },
      },
      delete: {
        summary: "Void a pending request (write scope) — a completed signature cannot be voided",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Voided" }, "400": { description: "signed request stands" } },
      },
    },
    "/api/v1/sign/requests/{id}/remind": {
      post: {
        summary: "Resend the signature email (write scope)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Reminder sent" }, "409": { description: "An owner replacement is required" } },
      },
    },
    "/sign/{id}": {
      get: {
        summary: "Token-gated signing page (public; ?t=token from the signer's email)",
        security: [],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "t", in: "query", required: true, schema: { type: "string" } },
        ],
        responses: { "200": { description: "HTML signing page" }, "403": { description: "Invalid link" }, "409": { description: "The request changed or its document could not be verified" } },
      },
      post: {
        summary: "Submit a signature or decline (public; token in body)",
        security: [],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["t"], properties: { t: { type: "string" }, name: { type: "string" }, consent: { type: "boolean" }, decline: { type: "boolean" }, reason: { type: "string" } } } } } },
        responses: { "200": { description: "Signed/declined" }, "403": { description: "Invalid link" }, "409": { description: "Request closed or document unavailable" } },
      },
    },
    "/sign/{id}/certificate": {
      get: {
        summary: "Completion certificate — exists only after signing (public, token-gated)",
        security: [],
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { name: "t", in: "query", required: true, schema: { type: "string" } },
        ],
        responses: { "200": { description: "HTML certificate" }, "403": { description: "Invalid link" }, "404": { description: "Certificate unavailable" } },
      },
    },
    "/api/v1/connect/{id}/start": {
      get: {
        summary: "Begin OAuth connection for a connector with administrator authorization",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Provider URL returned to an authorized header client" },
          "302": { description: "Redirect to provider" },
          "401": { description: "Administrator authorization required" },
          "404": { description: "Connector has no OAuth flow" },
          "409": { description: "Application credentials unavailable" },
        },
      },
    },
    "/api/v1/connect/{id}/callback": {
      get: {
        summary: "OAuth callback — exchanges code, stores credential as conn:{id} (public, state-verified)",
        security: [],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Connected" }, "400": { description: "bad state/code" } },
      },
    },
    "/api/v1/brevo/events/{secret}": {
      post: {
        summary: "Brevo event webhook — bounces/spam suppress the address like an unsubscribe (public, path secret)",
        security: [],
        parameters: [{ name: "secret", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Processed" }, "403": { description: "bad secret" } },
      },
    },
    "/api/v1/brevo/inbound/{secret}": {
      post: {
        summary: "Brevo inbound-parse webhook — replies thread onto support tickets (public, path secret)",
        security: [],
        description: "Sender authentication is defence in depth, not the gate (the path secret is the gate). A sender counts as authenticated when the Brevo `Headers` set carries `dmarc=pass`, or `spf=pass` + `dkim=pass` with no DMARC verdict at all (a domain that publishes no DMARC record). A header set that contradicts itself is never a pass. Unauthenticated mail is never dropped and never skipped: the ticket is still minted (or the reply still threaded) with a `[unauthenticated-sender] spf=… dkim=… dmarc=…` marker (or `no-auth-headers-present`), priority floored to `low`, and NO auto-ack — auto-replying to a `From:` we could not verify would make this an open backscatter amplifier.",
        parameters: [{ name: "secret", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Processed" }, "403": { description: "bad secret" } },
      },
    },
    "/api/v1/billing/webhook": {
      post: {
        summary: "Test billing event ingress — Standard Webhooks HMAC (public)",
        security: [],
        description: "Requires a Standard Webhooks signature for a delivery timestamp within five minutes. Processes sandbox events only.",
        responses: {
          "200": { description: "Processed or already handled" },
          "400": { description: "Invalid event" },
          "401": { description: "Signature required or invalid" },
          "503": { description: "Webhook verification unavailable" },
        },
      },
    },
    "/api/v1/billing/checkout": {
      post: {
        summary: "Create a Dodo sandbox checkout session",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["product_id"], properties: { product_id: { type: "string" }, plan: { type: "string" }, trial_days: { type: "integer" } } } } } },
        responses: { "200": { description: "{mode: test, checkout_url, session_id}" }, "401": { description: "unauthorized" } },
      },
    },
    "/api/v1/billing/products": {
      get: {
        summary: "List sandbox products", "x-internal": true, security: [{ internalAuth: [] }],
        responses: { "200": { description: "Products" }, "401": { description: "Unauthorized" }, "503": { description: "Sandbox unavailable" } },
      },
      post: {
        summary: "Create a Dodo sandbox product",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "200": { description: "{product_id}" }, "401": { description: "unauthorized" } },
      },
    },
    "/api/v1/billing/products/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", pattern: "^pdt_[A-Za-z0-9_]+$" } }],
      get: {
        summary: "Read a sandbox product", "x-internal": true, security: [{ internalAuth: [] }],
        responses: { "200": { description: "Product" }, "401": { description: "Unauthorized" }, "503": { description: "Sandbox unavailable" } },
      },
      patch: {
        summary: "Update a sandbox product", "x-internal": true, security: [{ internalAuth: [] }],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
        responses: {
          "200": { description: "Updated" }, "204": { description: "Updated without content" },
          "401": { description: "Unauthorized" }, "503": { description: "Sandbox unavailable" },
        },
      },
    },
    "/api/v1/billing/cancel": {
      post: {
        summary: "Cancel a test subscription",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "200": { description: "Cancelled" }, "401": { description: "unauthorized" } },
      },
    },
    "/api/v1/billing/subscriptions": {
      get: { summary: "List test subscriptions", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Subscriptions" }, "503": { description: "Test billing service unavailable" } } },
    },
    "/api/v1/billing/plan": {
      get: { summary: "Current sandbox plan and test entitlement", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Plan" } } },
    },
    "/api/v1/billing/funnel": {
      get: { summary: "Activity counts with different denominators. Test subscriptions do not represent revenue.", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Funnel" } } },
    },
    "/api/v1/billing/discounts": {
      get: { summary: "List Dodo discounts", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Discounts" }, "503": { description: "Test billing service unavailable" } } },
      post: { summary: "Create a Dodo discount", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Created" } } },
      patch: { summary: "Update a Dodo discount", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Updated" } } },
    },
    "/api/v1/billing/webhooks": {
      get: { summary: "List registered Dodo webhooks", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Webhooks" }, "503": { description: "Test billing service unavailable" } } },
      post: {
        summary: "Register the Dodo webhook endpoint — stores signing secret in KV",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "201": { description: "Registered" } },
      },
    },
    "/api/v1/billing/webhooks/{id}": {
      delete: {
        summary: "Delete a Dodo webhook",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Deleted" } },
      },
    },
    "/api/v1/keys": {
      get: { summary: "List API keys (prefix, scopes, usage)", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Keys" } } },
      post: {
        summary: "Mint an lzk_ API key — shown once",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type: "string" }, scopes: { type: "string", description: "csv: read,write,admin" }, rate_limit_rpm: { type: "integer" } } } } } },
        responses: { "201": { description: "{api_key}" } },
      },
    },
    "/api/v1/keys/{id}": {
      delete: {
        summary: "Revoke an API key",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Revoked" } },
      },
    },
    "/mcp": {
      post: {
        summary: "MCP server endpoint (spec 2026-07-28, streamable HTTP)",
        description:
          "JSON-RPC 2.0. Methods: initialize, ping, tools/list, tools/call, " +
          "resources/list, resources/read, notifications/*. Tools: company_status, " +
          "list_briefings, get_briefing, list_tasks, list_agents, search_knowledge, " +
          "create_task (write), publish_message (write).",
        responses: { "200": { description: "JSON-RPC response" }, "202": { description: "Notification accepted" } },
      },
    },
    "/a2a": {
      post: {
        summary: "A2A endpoint — delegate a task to the company",
        description:
          "JSON-RPC 2.0 agent-to-agent protocol. tasks/send requires an " +
          "lzk_ key with write scope (params.message.parts[0].text → queues " +
          "the task and returns {id, status.state}); tasks/get requires read " +
          "scope (params.id → real task state + result artifact).",
        responses: {
          "200": { description: "JSON-RPC response" },
          "401": { description: "missing/invalid API key" },
          "403": { description: "insufficient scope" },
        },
      },
    },
    "/.well-known/agent.json": {
      get: {
        summary: "A2A agent card (public)",
        security: [],
        responses: { "200": { description: "Agent card (name, skills, endpoints)" } },
      },
    },
    "/api/v1/widget/chat": {
      post: {
        summary: "Widget chat — ask the company a question (public)",
        security: [],
        description: "Used by /widget.js embeds. Replies synchronously via Workers AI, grounded in the product/company profile. Messages and replies are logged on the company bus. Rate-limited per IP.",
        requestBody: {
          content: {
            "application/json": {
              schema: { type: "object", required: ["text"], properties: { text: { type: "string", maxLength: 500 } } },
            },
          },
        },
        responses: {
          "200": { description: "Plain text reply in the reply property" },
          "400": { description: "Provide a question of up to 500 characters" },
          "429": { description: "Rate limit exceeded" },
          "503": { description: "No reply available. The message may have been recorded." },
        },
      },
    },
    "/api/v1/openapi.json": {
      get: { summary: "This OpenAPI document (public)", security: [], responses: { "200": { description: "OpenAPI 3.1 JSON" } } },
    },
    "/api/v1/docs": {
      get: { summary: "Swagger UI for this API (public)", security: [], responses: { "200": { description: "HTML docs page" } } },
    },
    "/oauth/authorize": {
      post: {
        summary: "Issue a short-lived authorization code for an approved client",
        "x-internal": true, security: [{ internalAuth: [] }],
        parameters: [{ name: "redirect_uri", in: "query", schema: { type: "string" } }],
        requestBody: { required: true, content: { "application/json": {
          schema: { type: "object", properties: { scopes: { type: "string", default: "read" } } },
        } } },
        responses: {
          "200": { description: "One-use authorization code and optional redirect URI" },
          "400": { description: "Invalid request body" }, "401": { description: "Operator required" },
        },
      },
    },
    "/oauth/token": {
      post: {
        summary: "OAuth token endpoint (public)",
        security: [],
        responses: { "200": { description: "Token response" }, "400": { description: "Invalid grant" } },
      },
    },
    "/widget.js": {
      get: { summary: "Embeddable API health and chat widgets (public)", security: [], responses: { "200": { description: "JavaScript bundle" } } },
    },
    "/query": {
      post: { summary: "Run a read/write SQL statement against D1", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Rows" } } },
    },
    "/batch": {
      post: { summary: "Run multiple D1 statements in one batch", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Batch results" } } },
    },
    "/bus/publish": {
      post: { summary: "Publish a message to the agent bus", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "{id}" } } },
    },
    "/bus/poll": {
      post: { summary: "Poll the agent bus for undelivered messages", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Messages" } } },
    },
    "/bus/ack": {
      post: { summary: "Acknowledge bus message ids", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "ok" } } },
    },
    "/bus/pending": {
      post: { summary: "List pending bus deliveries for a consumer", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Pending" } } },
    },
    "/bus/ensure": {
      post: { summary: "Ensure a bus consumer/subscription exists", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "ok" } } },
    },
    "/agent/tick": {
      post: { summary: "Manually run one agent-loop tick", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Tick result" } } },
    },
    "/agent/generate": {
      post: { summary: "Workers AI text generation pass-through", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "{text}" }, "503": { description: "AI binding not configured" } } },
    },
    "/email/send": {
      post: { summary: "Transactional email via Brevo (verify/reset/alerts)", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "{id}" } } },
    },
    "/leads": {
      post: { summary: "Record a product interest request without sending mail or enrolling in campaigns", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Interest recorded" } } },
    },
    "/unsubscribe": {
      post: { summary: "Unsubscribe mutation — KV flag + D1 opt-out + Brevo blacklist (called by product worker after signed-link verify)", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "ok" } } },
    },
    "/social/schedule": {
      post: { summary: "Fleet-facing social enqueue — same D1 queue as /api/v1/social/posts for internal-bearer callers", "x-internal": true, security: [{ internalAuth: [] }], responses: { "201": { description: "Queued" } } },
    },
    "/sign/request": {
      post: { summary: "Fleet-facing e-sign door — same request path as /api/v1/sign/requests for internal-bearer callers", "x-internal": true, security: [{ internalAuth: [] }], responses: { "201": { description: "Request created" } } },
    },
    "/evidence/record": {
      post: {
        summary: "Fleet-facing evidence capture — same validation/table as POST /api/v1/crm/leads/{id}/evidence",
        description: "Body carries lead_id plus the claim fields. Additive provenance only: it never rewrites crm_leads.status or notes, and it refuses a disposition the evidence does not support.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "201": { description: "Recorded" }, "400": { description: "invalid claim/evidence" }, "404": { description: "lead not found" } },
      },
    },
    "/evidence/list": {
      post: {
        summary: "Fleet-facing evidence read — {lead_id} for one lead's claims, empty body for disposition counts",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "200": { description: "Evidence rows or summary" } },
      },
    },
    "/evidence/corroborations": {
      get: {
        summary: "Fleet-facing claim corroboration — same computed view as GET /api/v1/crm/evidence/corroborations",
        description: "Read-only, internal-bearer only. Per-claim corroboration across independent source hosts (or provider when a row has no URL). A single-source claim reports corroborated:false and corroboration_count:1; nothing is inferred.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "200": { description: "{corroboration: {total_claims, corroborated_claims, claims: [...]}}" } },
      },
    },
    // --- Governance decision packages + outcome ledger (roadmap P1/P2) ---
    "/decision/packages": {
      get: {
        summary: "List decision packages (filter by ?outcome=&limit=)",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [{ name: "outcome", in: "query", schema: { type: "string" } }, { name: "limit", in: "query", schema: { type: "integer", default: 50 } }],
        responses: { "200": { description: "Packages" } },
      },
      post: {
        summary: "Create a governance decision package",
        description: "One auditable record per high-impact action: objective, proposed action, authority class (auto|approval|human_only), evidence, cost projection, target, expiry, rollback. Every write is audited to episodic_events scope 'decision'.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["title", "proposed_action"], properties: { title: { type: "string" }, objective: { type: "string" }, proposed_action: { type: "string" }, authority: { type: "string", enum: ["auto", "approval", "human_only"] }, target: { type: "string" }, cost_projection_cents: { type: "integer" }, expiry_at: { type: "string" }, rollback: { type: "string" }, evidence: { type: "array", items: { type: "object" } } } } } } },
        responses: { "201": { description: "Package created (draft)" }, "400": { description: "invalid package" } },
      },
    },
    "/decision/blocks": {
      get: {
        summary: "Recent decision-gate blocks (read-only, bounded)",
        description: "Bounded window (limit <= 50, default 20) over episodic_events scope 'decision_gate' — one row per blocked dispatch carrying target, authority, scope and reason. Read-only: a block row is written by the gate, never by this route.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [{ name: "limit", in: "query", schema: { type: "integer", default: 20, maximum: 50 } }],
        responses: { "200": { description: "{blocks:[{id,payload,created_at}]}" } },
      },
    },
    "/decision/packages/{id}/decide": {
      post: {
        summary: "Advance a decision package (approve/reject/execute/void/expire)",
        description: "Transition table: draft -> approved|rejected|voided; approved -> executed|failed|voided|expired; executed/failed -> voided. Illegal transitions 409.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["outcome"], properties: { outcome: { type: "string", enum: ["approved", "rejected", "executed", "failed", "voided", "expired"] }, decided_by: { type: "string" }, reason: { type: "string" }, executed_task_id: { type: "string", description: "Only honored on the executed transition; stamped once (first execution wins)" } } } } } },
        responses: { "200": { description: "Decided" }, "404": { description: "not found" }, "409": { description: "illegal transition" } },
      },
    },
    "/decision/packages/{id}/void": {
      post: {
        summary: "Void a decision package (rollback/void path)",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { "200": { description: "Voided" } },
      },
    },
    "/ledger/append": {
      post: {
        summary: "Append an outcome ledger row",
        description: "Join key over the existing audit surfaces: task | connector | campaign | scan with duration, retries, provider/model, estimated spend (derived from the provider, never asserted), acceptance, downstream note. dedupe_key makes rows idempotent.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        requestBody: { content: { "application/json": { schema: { type: "object", required: ["ref_type", "ref_id"], properties: { ref_type: { type: "string", enum: ["task", "connector", "campaign", "scan"] }, ref_id: { type: "string" }, provider: { type: "string" }, model: { type: "string" }, duration_ms: { type: "integer" }, retries: { type: "integer" }, acceptance: { type: "string", enum: ["passed", "failed", "n/a"] }, downstream_note: { type: "string" }, dedupe_key: { type: "string" } } } } } },
        responses: { "201": { description: "Inserted" }, "200": { description: "Duplicate (dedupe_key)" }, "400": { description: "invalid row" } },
      },
    },
    // --- Independent observer pass (roadmap P4) ---
    "/observer/review": {
      post: {
        summary: "Bounded observer review of a plan or side effect",
        description: "Deterministic, additive review that returns safe | evidence_gap | policy_concern with gaps and flags. Never executes the plan, never calls a connector. Every review is audited to episodic_events scope 'observer'.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { plan: { type: "string" }, evidence: { type: "array", items: { type: "object", properties: { claim: { type: "string" }, disposition: { type: "string", enum: ["verified", "inferred", "unknown"] } } } } } } } } },
        responses: { "200": { description: "Recommendation" } },
      },
    },
    // --- Capability / readiness matrix (roadmap P3) ---
    "/manifests/validate": {
      post: {
        summary: "Validate + store a template manifest (no activation)",
        description: "Declarative goals, roles, connector permissions, review thresholds, schedules. Invalid manifests are stored for the diff trail but cannot be activated.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "200": { description: "Validated" }, "400": { description: "Validation errors" } },
      },
    },
    "/manifests/activate": {
      post: {
        summary: "Activate a validated manifest version",
        description: "Selects one validated template across all names in this company database. Sales reads its customer profile. KV is a compatibility mirror. Does not rewrite company_brain.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "200": { description: "Activated" }, "400": { description: "invalid or unvalidated" }, "404": { description: "not found" } },
      },
    },
    "/capability/check": {
      post: {
        summary: "Check one connector without sending a message",
        description: "Operator only. Verifies an installed credential or a public surface where supported. Results may be reused for five minutes. No caller-provided URLs or payloads.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        requestBody: { required: true, content: { "application/json": { schema: {
          type: "object", additionalProperties: false, required: ["capability"], properties: { capability: { type: "string" } },
        } } } },
        responses: { "200": { description: "Read result or configuration requirements, with the scope of evidence" }, "400": { description: "Invalid connector" }, "401": { description: "Operator access required" } },
      },
    },
    "/capability/matrix": {
      get: {
        summary: "Capability / readiness matrix",
        description: "Configured vs live-probed vs stale vs documented-only, per connector, plus the existing health-check breadcrumbs (cron, maintenance, monitor sweep, ledger build, probe sweep). Read-only.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [],
        responses: { "200": { description: "{generated_at, summary, connectors, services}" } },
      },
    },
    "/manifests": {
      get: {
        summary: "List stored manifest versions",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "200": { description: "Manifests" } },
      },
    },
    "/manifests/latest": {
      get: {
        summary: "Current active manifest",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        responses: { "200": { description: "{active}" } },
      },
    },
    "/ledger/summary": {
      get: {
        summary: "Outcome ledger roll-up",
        description: "Grouped by ref_type/provider with total, estimated cost, and acceptance pass-rate. Joins existing audit surfaces only.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [{ name: "days", in: "query", schema: { type: "integer", default: 7 } }],
        responses: { "200": { description: "{days, totals, groups}" } },
      },
    },
    "/report/mission/{taskId}": {
      get: {
        summary: "Mission → plan → outcome → cost report for one task (read-only)",
        description:
          "Roll-up over the existing ledger for a single task: the task_log row (description, agent, status, timestamps, attempts), " +
          "its decision packages (authority, outcome, decided_by, expiry), every outcome_ledger row tied to it, and a totals block. " +
          "`task_log` has no lineage column, so membership is derived — the `grouping` block states the rules actually used and " +
          "`grouping.lineage.available` is false. A missing piece is null / an empty array, never a fabricated zero. " +
          "`totals.cost_kind` is \"estimated\": `est_cost_cents` comes from the per-provider estimateCostCents table, not a bill.",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [{ name: "taskId", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "{task_id, generated_at, task, grouping, decision_packages, ledger_rows, totals}" },
          "400": { description: "task id required" },
          "404": { description: "task not found" },
        },
      },
    },
    "/observer/reviews": {
      get: {
        summary: "Recent observer reviews",
        "x-internal": true,
        security: [{ internalAuth: [] }],
        parameters: [{ name: "limit", in: "query", schema: { type: "integer", default: 20 } }],
        responses: { "200": { description: "Reviews" } },
      },
    },
    "/internal/backup-receipt": {
      post: { summary: "Record a signed offline verification result", "x-internal": true, security: [{ backupReceipt: [] }],
        responses: { "204": { description: "Accepted" }, "404": { description: "Unavailable" },
          "409": { description: "Superseded" }, "503": { description: "Try again on the next check" } } },
    },
    "/health": {
      get: {
        summary: "Check the operator API and database", "x-internal": true, security: [{ internalAuth: [] }],
        responses: { "200": { description: "Database responded" }, "401": { description: "Operator required" } },
      },
    },
    "/templates": {
      get: {
        summary: "Inspect the bundled company templates", "x-internal": true, security: [{ internalAuth: [] }],
        parameters: [{ name: "include_body", in: "query", schema: { type: "string", enum: ["1"] } }],
        responses: { "200": { description: "Template packs" }, "401": { description: "Operator required" } },
      },
    },
    "/kv/get": {
      get: {
        summary: "Read an operator KV entry", "x-internal": true, security: [{ internalAuth: [] }],
        parameters: [{ name: "key", in: "query", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Entry value" }, "401": { description: "Operator required" } },
      },
      post: { summary: "KV read", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "{value}" } } },
    },
    "/kv/list": {
      post: { summary: "KV key list by prefix", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "{keys}" } } },
    },
    "/kv/put": {
      post: { summary: "KV write — ttl:0 = durable; omitted gets a >=60s floor", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "ok" } } },
    },
    "/kv/delete": {
      post: { summary: "KV delete", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "ok" } } },
    },
    "/vectorize/upsert": {
      post: { summary: "Upsert vectors into the company-knowledge index", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "{count}" } } },
    },
    "/vectorize/query": {
      post: { summary: "Query the company-knowledge vector index", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Matches" } } },
    },
    "/vectorize/delete": {
      post: { summary: "Delete vectors from the index", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Result" } } },
    },
    "/websearch": {
      post: { summary: "Search the web, enforce site filters and identify results from the Lazynext or W3C directory", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Results with source and scope" }, "400": { description: "Invalid query or limit" }, "502": { description: "No usable provider results" } } },
    },
    "/scrape": {
      post: { summary: "Fetch + extract readable page content", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Content" } } },
    },
    "/render": {
      post: { summary: "Headless-browser render via Browser Rendering — full DOM, shadow roots, focus census", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Rendered page" } } },
    },
    "/pdf": {
      post: { summary: "Render a URL to PDF via Browser Rendering", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "application/pdf" } } },
    },
    "/browse": {
      post: { summary: "Drive a browser with actions. Set fresh=true for an isolated one-shot browser closed after use. Omit sessionId, page and keep in fresh mode.", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Action results" } } },
    },
    "/exec": {
      post: { summary: "Run code in the exec container (CODE_EXEC binding)", "x-internal": true, security: [{ internalAuth: [] }], responses: { "200": { description: "Execution result" }, "503": { description: "container not configured" } } },
    },
  },
};

export const DOCS_HTML = `<!doctype html>
<html><head>
  <title>Lazynext API Docs</title>
  <meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"/>
  <style>body{background:#0a0a0b}</style>
</head><body>
  <div id="ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({
      url: "/api/v1/openapi.json",
      dom_id: "#ui",
      theme: "dark",
      presets: [SwaggerUIBundle.presets.apis],
    });
  </script>
</body></html>`;
