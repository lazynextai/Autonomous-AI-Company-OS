import { createHash, createHmac, randomBytes } from "node:crypto";
import { Buffer } from "node:buffer";

// Hosted receiver for synthetic messages, grants, signatures and invoices.
// A missing fixture fails the run. Nothing falls through to the network.
export async function providers({
  db,
  store,
  env,
  fresh,
  internal,
  key,
  origin,
  request,
  docs,
  state,
  checker,
  withReceiver,
}) {
  const fixture = "example@example.invalid";
  const paymentKey = fresh(),
    mailKey = fresh(),
    signingKey = fresh(),
    callback = fresh();
  const invoiceSecret = randomBytes(32);
  let sessionChallenge;
  const counters = { suppression: 0, billing: 0, signing: 0, mail: 0 };
  const sender = "desk@example.invalid";
  const issued = [],
    validSubscriptions = [];
  const fail = (what) => {
    state.blocked++;
    return new Response(null, { status: 500 });
  };
  async function mock(request) {
    const loc = new URL(request.url),
      method = request.method,
      target = method + " " + loc.pathname;
    if (loc.hostname === "api.x.com" && target === "POST /2/oauth2/token") {
      const form = new URLSearchParams(await request.text());
      const challenge = createHash("sha256")
        .update(form.get("code_verifier") || "")
        .digest("base64url");
      if (
        form.get("code") === "fixture-callback" &&
        challenge === sessionChallenge &&
        form.get("client_id") === "mock-client"
      )
        return new Response(JSON.stringify({ access_token: "x-" + signingKey, expires_in: 600 }), {
          headers: { "content-type": "application/json" },
        });
      return fail("unexpected offline authorization code flow");
    }
    const payload = method === "GET" || method === "DELETE" ? {} : await request.json().catch(() => null);
    const json = (value) =>
      new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
    if (
      loc.hostname === "api.brevo.com" &&
      target === "PUT /v3/contacts/" + encodeURIComponent(fixture) &&
      payload.emailBlacklisted &&
      request.headers.get("api-key") === mailKey
    ) {
      counters.suppression++;
      return new Response(null, { status: 204 });
    }
    if (
      loc.hostname === "test.dodopayments.com" &&
      target === "GET /customers" &&
      loc.searchParams.get("email") === fixture &&
      request.headers.get("authorization") === "Bearer " + paymentKey
    )
      return json({ items: [{ customer_id: "test-customer" }] });
    if (
      loc.hostname === "google.serper.dev" &&
      target === "POST /search" &&
      request.headers.get("x-api-key") === paymentKey &&
      payload?.q
    ) {
      return json({
        organic: [
          { title: "Synthetic", link: "https://example.invalid/practice", snippet: "Local response" },
        ],
      });
    }
    if (loc.protocol !== "https:") return fail("unexpected protocol");
    if (
      loc.hostname === "test.dodopayments.com" &&
      request.headers.get("authorization") === "Bearer " + paymentKey
    ) {
      counters.billing++;
      const item = { product_id: "pdt_fixture", name: "Training", price: 700 };
      const discount = { discount_id: "dsc_fixture", code: "LOCAL", amount: 20 };
      if (
        target === "POST /products" &&
        payload.name === item.name &&
        payload.price.price === item.price &&
        payload.price.type === "recurring_price"
      )
        return json(item);
      if (target === "GET /products") return json({ items: [item] });
      if (target === "GET /products/pdt_fixture") return json(item);
      if (target === "PATCH /products/pdt_fixture" && payload.name === "Test product")
        return new Response(null, { status: 204 });
      if (target === "POST /discounts" && payload.code === "LOCAL") return json(discount);
      if (target === "GET /discounts") return json({ items: [discount] });
      if (target === "PATCH /discounts/dsc_fixture" && payload.name === "Changed")
        return json({ ...discount, name: "Changed" });
      if (
        target === "POST /checkouts" &&
        payload.product_cart[0].product_id === item.product_id &&
        payload.metadata.plan === "Team" &&
        payload.return_url.endsWith("/?billing_demo=1")
      )
        return json({ checkout_url: "https://sandbox.example.invalid/local", session_id: "local_checkout" });
      if (
        target === "POST /checkouts" &&
        /^pdt_[A-Za-z0-9]+$/.test(payload.product_cart[0].product_id) &&
        payload.product_cart[0].quantity === 1 &&
        payload.metadata.plan === "agency" &&
        payload.subscription_data.trial_period_days === 14 &&
        payload.return_url.endsWith("/?billing_demo=1")
      )
        return json({
          checkout_url: "https://test.checkout.dodopayments.com/isolated-fixture",
          session_id: "local_checker",
        });
      if (
        target === "POST /webhooks" &&
        payload.url === "https://company.example.invalid/api/v1/billing/webhook" &&
        payload.events.includes("subscription.cancelled")
      )
        return json({ id: "wh_fixture", secret: "whsec_" + invoiceSecret.toString("base64") });
      if (target === "GET /webhooks") return json({ items: [{ id: "wh_fixture" }] });
      if (target === "DELETE /webhooks/wh_fixture") return new Response(null, { status: 204 });
      if (target === "GET /subscriptions" && loc.searchParams.get("status") === "active")
        return json({ items: validSubscriptions });
      if (target === "PATCH /subscriptions/sub_fixture" && payload.status === "cancelled")
        return json({ ...validSubscriptions.pop(), status: "cancelled" });
      return fail("unexpected sandbox billing payload");
    }
    if (
      loc.hostname === "api.brevo.com" &&
      target === "POST /v3/smtp/email" &&
      request.headers.get("api-key") === mailKey
    ) {
      if (
        !payload.to?.length ||
        payload.to.some((row) => row.email !== fixture) ||
        payload.sender.email !== sender ||
        !payload.subject ||
        !payload.htmlContent
      )
        return fail("mail fixture format");
      counters.mail++;
      issued.push({ subject: payload.subject, body: payload.htmlContent });
      return json({ messageId: "test-mail-" + counters.mail });
    }
    if (loc.hostname === "www.signwell.com" && request.headers.get("x-api-key") === signingKey) {
      counters.signing++;
      if (target === "GET /api/v1/document_templates/tpl_fixture/")
        return json({ placeholders: [{ name: "Recipient" }] });
      if (target === "GET /api/v1/documents/") return json([{ id: "doc-fixture" }]);
      if (
        target === "POST /api/v1/document_templates/documents/" &&
        payload.test_mode === true &&
        JSON.stringify(payload).includes(fixture)
      )
        return json({ id: "doc-fixture", status: "draft" });
      return fail("signature test mode");
    }
    return fail("unrecognized destination");
  }

  const examples = new Map();
  const vectors = {
    async upsert(entries) {
      for (const entry of entries) examples.set(entry.id, entry);
      return { count: entries.length };
    },
    async query(vec, options) {
      if (options.returnMetadata !== "all" || options.topK !== 1 || vec.length !== 384)
        throw Error("unexpected query");
      return {
        matches: [...examples.values()]
          .filter((row) => row.values.length === 384 && row.values[0] === vec[0])
          .map(({ id, metadata }) => ({ id, metadata, score: 1 }))
          .slice(0, 1),
      };
    },
    async deleteByIds(ids) {
      for (const id of ids) examples.delete(id);
      return { count: ids.length };
    },
  };
  const model = {
    async run(name, input) {
      if (!name.startsWith("@cf/") || input.messages.length !== 2) throw Error("unexpected model input");
      const prompt = input.messages[1].content;
      if (prompt === "Show the sample report") return { response: "  Open the sample report.  " };
      if (prompt === "Generate a test answer") return { response: "  A test answer  " };
      if (prompt.startsWith("Market research:") && input.messages[0].content.includes("CEO"))
        return {
          response: JSON.stringify({
            name: "Sample form",
            description: "A fictional local workflow",
            tech: "Test",
          }),
        };
      throw Error("unknown prompt");
    },
  };

  Object.assign(env, {
    AI: model,
    VECTORS: vectors,
    SERPER_API_KEY: paymentKey,
    DODO_API_KEY: paymentKey,
    BREVO_API_KEY: mailKey,
    SIGN_LINK_SECRET: randomBytes(32).toString("hex"),
    COMPANY_SENDER: sender,
    COMPANY_API_ORIGIN: "https://company.example.invalid",
  });
  return withReceiver(mock, async () => {
    await store.put("conn:signwell", "test:" + signingKey);
    await store.put("signwell:whsec", callback);
    await store.put("brevo:webhook_secret", callback);
    const owner = { authorization: "Bearer " + internal },
      scoped = { "x-api-key": key };
    const tests = [],
      checked = state.http;
    function verify(pass) {
      if (!pass) throw Error("Unexpected fixture outcome");
    }
    async function test(name, fn) {
      state.stage = name;
      await fn();
      tests.push({ name, ok: true });
      state.checks[name] = true;
    }
    async function req(method, template, data = {}, extra = {}) {
      const route = method + " " + template;
      verify(docs[template][method.toLowerCase()]);
      const headers =
        extra.headers ??
        (template.startsWith("/api/v1/") && !template.includes("/billing/") ? scoped : owner);
      const local = extra.route ?? template;
      verify(local.startsWith("/") && !local.startsWith("//"));
      const r = await request(origin + local, {
        method,
        redirect: "manual",
        headers: { ...headers, "content-type": "application/json" },
        ...(["GET", "DELETE"].includes(method) ? {} : { body: JSON.stringify(data) }),
      });
      if (r.status !== (extra.code ?? 200)) {
        state.failure = { route, status: r.status };
        throw Error("status");
      }
      if (r.ok || r.status === 302) checked[route] = r.status;
      if (r.status === 302) return new URL(r.headers.get("location"));
      if (r.status === 204) return;
      return (r.headers.get("content-type") || "").includes("json") ? await r.json() : await r.text();
    }
    const b = (method, path, data, opts = {}) => req(method, "/api/v1/billing/" + path, data, opts);
    await test("Widget accepts a question, trims the simulated reply and records the local exchange", async () => {
      const x = await req("POST", "/api/v1/widget/chat", { text: "Show the sample report" }, { headers: {} });
      verify(x.reply === "Open the sample report.");
      const event = await db.prepare("SELECT payload FROM bus_messages WHERE channel='widget.chat'").first();
      verify(JSON.parse(event.payload).reply === x.reply);
    });
    await test("Generation formats one answer from the simulated Workers AI binding", async () => {
      const x = await req("POST", "/agent/generate", {
        system: "Local QA only",
        prompt: "Generate a test answer",
        max_tokens: 32,
      });
      verify(x.text === "A test answer");
    });
    await test("An isolated 384-dimensional example can be written, queried and deleted", async () => {
      const vec = Array(384).fill(0);
      vec[0] = 1;
      const insert = await req("POST", "/vectorize/upsert", {
        vectors: [{ id: "local", values: vec, metadata: { phase: "practice" } }],
      });
      verify(insert.count === 1);
      const check = () => req("POST", "/vectorize/query", { vector: vec, topK: 1 });
      const hits = await check();
      verify(hits.matches[0].id === "local" && hits.matches[0].metadata.phase === "practice");
      verify((await req("POST", "/vectorize/delete", { ids: ["local"] })).count === 1);
      verify((await check()).matches.length === 0);
    });
    await test("Web search preserves the provider, result count and link from a simulated response", async () => {
      const hits = await req("POST", "/websearch", { q: "Sample form", limit: 1 });
      verify(
        hits.provider === "serper" &&
          hits.count === 1 &&
          hits.results[0].url === "https://example.invalid/practice",
      );
    });
    await test("One local agent cycle chooses a fictional product and records its milestone", async () => {
      await db.prepare("UPDATE company_brain SET product_name=NULL").run();
      await req("POST", "/agent/tick");
      verify(
        (await db.prepare("SELECT product_name FROM company_brain").first()).product_name === "Sample form",
      );
      verify(
        (
          await db
            .prepare("SELECT count(*) n FROM milestone_log WHERE milestone_type='product_selected'")
            .first()
        ).n === 1,
      );
      verify((await db.prepare("SELECT count(*) n FROM task_log").first()).n === 0);
    });

    await test("Sandbox catalog create, list, inspect and empty update response", async () => {
      verify(
        (await b("POST", "products", { name: "Training", price_cents: 700 })).product_id === "pdt_fixture",
      );
      verify((await b("GET", "products")).items[0].price === 700);
      const route = "/api/v1/billing/products/pdt_fixture";
      verify((await b("GET", "products/{id}", {}, { route })).name === "Training");
      await b("PATCH", "products/{id}", { name: "Test product" }, { route, code: 204 });
    });
    await test("Sandbox discount creation, edit and collection response", async () => {
      verify(
        (await b("POST", "discounts", { amount: 20, code: "LOCAL" })).discount.discount_id === "dsc_fixture",
      );
      verify(
        (await b("PATCH", "discounts", { discount_id: "dsc_fixture", name: "Changed" })).discount.name ===
          "Changed",
      );
      verify((await b("GET", "discounts")).items[0].code === "LOCAL");
    });
    await test("Test checkout builds one cart item and includes the demo return marker", async () => {
      const result = await b("POST", "checkout", { product_id: "pdt_fixture", plan: "Team" });
      verify(result.mode === "test" && result.checkout_url === "https://sandbox.example.invalid/local");
    });
    await test("Sandbox registration stores the test verification key and lists the endpoint", async () => {
      verify((await b("POST", "webhooks")).ok);
      verify((await b("GET", "webhooks")).items[0].id === "wh_fixture");
    });
    await test("Synthetic signed event activates a test subscription and the duplicate is ignored", async () => {
      const invoice = {
        subscription_id: "sub_fixture",
        customer: { email: fixture },
        metadata: { plan: "Team" },
      };
      validSubscriptions.push(invoice);
      const body = { type: "subscription.active", data: invoice },
        id = "local_event_id",
        timestamp = String(Math.floor(Date.now() / 1000));
      const signature = createHmac("sha256", invoiceSecret)
        .update([id, timestamp, JSON.stringify(body)].join("."))
        .digest("base64");
      const headers = {
        "webhook-id": id,
        "webhook-signature": "v1," + signature,
        "webhook-timestamp": timestamp,
      };
      verify((await b("POST", "webhook", body, { headers })).ok);
      verify((await b("POST", "webhook", body, { headers })).deduped);
      verify((await b("GET", "plan")).plan.name === "Team");
      verify((await b("GET", "subscriptions")).subscriptions.length === 1);
    });
    await test("Synthetic cancellation clears active subscription and removes the test endpoint", async () => {
      verify((await b("POST", "cancel", { subscription_id: "sub_fixture" })).status === "cancelled");
      verify((await b("GET", "plan")).plan.name === "Founder");
      verify((await b("GET", "subscriptions")).subscriptions.length === 0);
      verify(
        (await b("DELETE", "webhooks/{id}", {}, { route: "/api/v1/billing/webhooks/wh_fixture" })).deleted ===
          "wh_fixture",
      );
    });
    await test("Support response is threaded to a disposable ticket and escapes markup", async () => {
      await req(
        "POST",
        "/api/v1/support/tickets",
        { subject: "Example case", body: "Support fixture only", email: fixture },
        { code: 201 },
      );
      const reply = await req(
        "POST",
        "/api/v1/support/tickets/{id}/reply",
        { body: "One < two" },
        { route: "/api/v1/support/tickets/1/reply" },
      );
      verify(reply.ok && issued.at(-1).body.includes("&lt;") && issued.at(-1).subject.includes("[#1]"));
    });
    await test("Internal test mail is formatted and routed into a memory buffer", async () => {
      const r = await req("POST", "/email/send", {
        to: fixture,
        subject: "Example message",
        html: "<p>Fixture</p>",
      });
      verify(r.ok && r.id.startsWith("test-mail-") && issued.at(-1).subject === "Example message");
    });
    const testDoc = {
      title: "Example document only",
      signer_email: fixture,
      doc_text: "Synthetic QA example. No legal effect.",
    };
    await test("Fleet signing request goes only to the synthetic mailbox", async () => {
      const created = await req("POST", "/sign/request", testDoc, { code: 201 });
      verify(created.emailed && created.status === "pending");
      const route = "/api/v1/sign/requests/" + created.public_id;
      const cancelled = await req("DELETE", "/api/v1/sign/requests/{id}", {}, { route });
      verify(
        cancelled.voided &&
          (await req("GET", "/api/v1/sign/requests/{id}", {}, { route })).request.status === "voided",
      );
    });
    await test("Document preview, reminder, synthetic completion and certificate retrieval", async () => {
      const r = await req("POST", "/api/v1/sign/requests", testDoc, { code: 201 });
      verify(r.emailed && r.status === "pending");
      const id = r.public_id;
      const t = new URL(r.url).searchParams.get("t");
      verify(t?.startsWith("v2."));
      const page = "/sign/" + id;
      const { token: stored } = await db.prepare("SELECT token FROM sign_requests WHERE public_id = ?").bind(id).first();
      verify(stored.startsWith("v2:") && stored !== t);
      const invalid = await req("GET", "/sign/{id}", {}, { route: page + "?t=" + stored, headers: {}, code: 403 });
      verify(!invalid.includes(testDoc.title));
      await req("POST", "/sign/{id}", { t: stored, name: "Synthetic Fixture", consent: true }, { route: page, headers: {}, code: 403 });
      verify((await db.prepare("SELECT status FROM sign_requests WHERE public_id = ?").bind(id).first()).status === "pending");
      const html = await req("GET", "/sign/{id}", {}, { route: page + "?t=" + t, headers: {} });
      verify(html.includes("Example document only"));
      verify(
        (
          await req(
            "POST",
            "/api/v1/sign/requests/{id}/remind",
            {},
            { route: "/api/v1/sign/requests/" + id + "/remind" },
          )
        ).reminded,
      );
      const a = await req(
        "POST",
        "/sign/{id}",
        { t, name: "Synthetic Test Fixture", consent: true },
        { route: page, headers: {} },
      );
      verify(a.status === "completed");
      const cert = await req(
        "GET",
        "/sign/{id}/certificate",
        {},
        { route: page + "/certificate?t=" + t, headers: {} },
      );
      verify(cert.includes("Synthetic Test Fixture") && cert.includes(testDoc.title));
      await req(
        "POST",
        "/sign/{id}",
        { t, name: "Synthetic Test Fixture", consent: true },
        { route: page, headers: {}, code: 409 },
      );
      const detail = await req(
        "GET",
        "/api/v1/sign/requests/{id}",
        {},
        { route: "/api/v1/sign/requests/" + id },
      );
      verify(
        !detail.request.token &&
          detail.request.status === "completed" &&
          detail.request.doc_hash.length === 64,
      );
      await req(
        "DELETE",
        "/api/v1/sign/requests/{id}",
        {},
        { route: "/api/v1/sign/requests/" + id, code: 400 },
      );
    });
    await test("Internal test document can be declined without issuing a certificate", async () => {
      const r = await req("POST", "/sign/request", testDoc, { code: 201 });
      const t = new URL(r.url).searchParams.get("t"),
        route = "/sign/" + r.public_id;
      verify(
        (await req("POST", "/sign/{id}", { t, decline: true, reason: "Practice" }, { route, headers: {} }))
          .status === "declined",
      );
      await req(
        "GET",
        "/sign/{id}/certificate",
        {},
        { route: route + "/certificate?t=" + t, headers: {}, code: 404 },
      );
    });
    await test("Retired invitations stay blocked and private replacements never reach the mailbox", async () => {
      const { public_id: id } = await req("POST", "/sign/request", testDoc, { code: 201 });
      const raw = fresh(), page = "/sign/" + id, before = counters.mail;
      // Only the disposable verification database receives a simulated old row.
      const set = await db.prepare("UPDATE sign_requests SET token=? WHERE public_id=?").bind(raw, id).run();
      verify(set.meta.changes === 1);
      await req("GET", "/sign/{id}", {}, { route: page + "?t=" + raw, headers: {}, code: 403 });
      await req("POST", "/sign/{id}", { t: raw, consent: true, name: "Example" }, { route: page, headers: {}, code: 403 });
      await req("POST", "/api/v1/sign/requests/{id}/remind", {}, {
        route: "/api/v1/sign/requests/" + id + "/remind", code: 409,
      });
      const secret = randomBytes(32);
      const index = createHash("sha256").update(id).digest("hex");
      env.SIGN_REPLACEMENT_GRANTS = JSON.stringify({ [index]: { key: secret.toString("hex"), scope: "request" } });
      try {
        const expires = String(Math.floor(Date.now() / 1000) + 895);
        const proof = createHmac("sha256", secret)
          .update(JSON.stringify(["lazynext.owner.v1", id, "request", expires])).digest("hex");
        const t = "r1." + expires + "." + proof;
        await req("GET", "/sign/{id}", {}, { route: page + "?t=" + t, headers: {} });
        const signed = await req("POST", "/sign/{id}", { t, consent: true, name: "Example" }, { route: page, headers: {} });
        verify(signed.status === "completed" && !signed.certificate && counters.mail === before);
        await req("GET", "/sign/{id}/certificate", {}, { route: page + "/certificate?t=" + raw, headers: {}, code: 403 });
        await req("GET", "/sign/{id}/certificate", {}, { route: page + "/certificate?t=" + t, headers: {} });
      } finally {
        delete env.SIGN_REPLACEMENT_GRANTS;
      }
    });
    await test("Signature-provider template request includes test mode and records a synthetic callback", async () => {
      verify((await req("GET", "/api/v1/signwell/documents")).connected);
      const reads = counters.signing;
      const draft = await req("POST", "/api/v1/signwell/send", {
        template_id: "tpl_fixture",
        signer_email: fixture,
        dry_run: true,
      });
      verify(
        draft.preview_ok &&
          draft.calls.length === 2 &&
          !JSON.stringify(draft).includes(signingKey) &&
          counters.signing === reads,
      );
      const r = await req("POST", "/api/v1/signwell/send", {
        template_id: "tpl_fixture",
        signer_email: fixture,
      });
      verify(r.connected && r.ok && r.id === "doc-fixture");
      verify(
        (
          await req(
            "POST",
            "/api/v1/signwell/webhook/{secret}",
            { event: "fixture.completed" },
            { route: "/api/v1/signwell/webhook/" + callback, headers: {} },
          )
        ).ok,
      );
      verify((await req("GET", "/api/v1/signwell/events")).events[0].event === "fixture.completed");
    });
    await test("Incoming mail and delivery events update disposable records", async () => {
      await req(
        "POST",
        "/api/v1/brevo/events/{secret}",
        { event: "delivered", email: fixture, tag: "fixture" },
        { route: "/api/v1/brevo/events/" + callback, headers: {} },
      );
      verify(
        (
          await db
            .prepare("SELECT COUNT(*) n FROM email_events WHERE tag='fixture' AND event='delivered'")
            .first()
        ).n === 1,
      );
      const r = await req(
        "POST",
        "/api/v1/brevo/inbound/{secret}",
        {
          Subject: "A test workflow question",
          From: { Address: fixture, Name: "Fixture" },
          RawTextBody: "Please help with this local example.",
          MessageId: "local-id",
        },
        { route: "/api/v1/brevo/inbound/" + callback, headers: {} },
      );
      verify(r.processed === 1);
      verify(
        r.results[0].threaded &&
          r.results[0].ticket === 1 &&
          r.results[0].thread_source === "sender_recent" &&
          !r.results[0].acked,
      );
      const tickets = await db.prepare("SELECT id,body FROM support_tickets").all();
      verify(
        tickets.results.length === 1 &&
          tickets.results[0].body.includes("Please help with this local example."),
      );
      const duplicate = await req(
        "POST",
        "/api/v1/brevo/inbound/{secret}",
        {
          Subject: "A test workflow question",
          From: { Address: fixture },
          RawTextBody: "Please help with this local example.",
          MessageId: "local-id",
        },
        { route: "/api/v1/brevo/inbound/" + callback, headers: {} },
      );
      verify(duplicate.processed === 0 && duplicate.results[0].duplicate === true);
      const newMail = await req(
        "POST",
        "/api/v1/brevo/inbound/{secret}",
        {
          Subject: "A separate test",
          From: { Address: "another@example.invalid" },
          RawTextBody: "Second test only",
          MessageId: "local-different",
        },
        { route: "/api/v1/brevo/inbound/" + callback, headers: {} },
      );
      verify(newMail.processed === 1 && newMail.results[0].ticket === 2 && !newMail.results[0].threaded);
      verify((await db.prepare("SELECT COUNT(*) n FROM support_tickets").first()).n === 2);
    });
    await test("One opted-in address gets a simulated campaign with an unsubscribe link", async () => {
      await req(
        "POST",
        "/api/v1/marketing/contacts",
        { name: "Local fixture", email: fixture, subscribed: true },
        { code: 201 },
      );
      await req(
        "POST",
        "/api/v1/marketing/contacts",
        { name: "Opted out", email: "skip@example.invalid", subscribed: false },
        { code: 201 },
      );
      await req(
        "POST",
        "/api/v1/marketing/campaigns",
        {
          name: "Local sandbox",
          subject: "The fixture results",
          html: "<p>Both test forms displayed the same confirmation.</p>",
        },
        { code: 201 },
      );
      const n = issued.length;
      const test = await req(
        "POST",
        "/api/v1/marketing/campaigns/{id}/send",
        {},
        { route: "/api/v1/marketing/campaigns/1/send" },
      );
      verify(
        test.ok &&
          test.sent === 1 &&
          test.total === 1 &&
          issued.length === n + 1 &&
          issued.at(-1).body.includes("unsubscribe"),
      );
    });
    await test("A retry after a simulated campaign cannot send a second message", async () => {
      const before = issued.length;
      const replay = await req(
        "POST",
        "/api/v1/marketing/campaigns/{id}/send",
        {},
        { route: "/api/v1/marketing/campaigns/1/send", code: 409 },
      );
      verify(replay.error.includes("already started") && issued.length === before);
      const row = await db.prepare("SELECT status, sent_count FROM email_campaigns WHERE id=1").first();
      verify(row.status === "sent" && row.sent_count === 1);
    });
    await test("Connector authorization and callback use matching test state with no provider connection", async () => {
      await store.put("conn:x:app", "mock-client");
      const start = new URL(
        (
          await req(
            "GET",
            "/api/v1/connect/{id}/start",
            {},
            { headers: owner, route: "/api/v1/connect/x/start" },
          )
        ).authorize_url,
      );
      const state = start.searchParams.get("state");
      sessionChallenge = start.searchParams.get("code_challenge");
      verify(
        start.hostname === "x.com" &&
          state &&
          sessionChallenge &&
          start.searchParams.get("code_challenge_method") === "S256",
      );
      const route = "/api/v1/connect/x/callback?code=fixture-callback&state=" + encodeURIComponent(state);
      const end = await req("GET", "/api/v1/connect/{id}/callback", {}, { route, headers: {}, code: 302 });
      verify(end.searchParams.get("connected") === "x" && (await store.get("conn:x")) === "x-" + signingKey);
      await req("GET", "/api/v1/connect/{id}/callback", {}, { route, headers: {}, code: 400 });
      const preview = await req(
        "POST",
        "/api/v1/connectors/{id}",
        { dry_run: true, text: "The local draft" },
        { route: "/api/v1/connectors/x" },
      );
      verify(preview.gate === "skipped_dry_run" && !JSON.stringify(preview).includes(signingKey));
    });
    verify(!state.blocked && counters.signing === 3 && counters.billing > 10 && counters.mail >= 6);
    const envPair = {
      PLATFORM_TOKEN: internal,
      PLATFORM: {
        fetch: async (r) => {
          const u = new URL(r.url);
          verify(
            u.origin === "https://platform.internal" &&
              r.headers.get("authorization") === "Bearer " + internal &&
              r.method === "POST",
          );
          return request(origin + u.pathname, { method: r.method, headers: r.headers, body: await r.text() });
        },
      },
    };
    const checkerOps = {};
    const url = "https://example.invalid/monitor";
    const address = { license: fixture, url, viewport: "desktop" };
    const status = async (method, path, data) => {
      const body = data ? JSON.stringify(data) : undefined;
      const r = await checker.fetch(
        new Request("https://checker.example.invalid" + path, {
          method,
          body,
          headers: { "content-type": "application/json" },
        }),
        envPair,
      );
      const k = method + " " + path.split("?")[0];
      if (r.status !== 200) {
        state.failure = { route: k, status: r.status };
        throw Error("checker response");
      }
      checkerOps[k] = r.status;
      return (r.headers.get("content-type") || "").includes("json") ? r.json() : r.text();
    };
    const list = async () =>
      (await status("GET", "/monitor?license=" + encodeURIComponent(fixture))).monitors;
    const confirmation = () => issued.at(-1).body.match(/(\/confirm\?token=[0-9a-f-]+)/)[1];
    await test("Checker interest records one waitlist entry without subscribing or sending", async () => {
      const email = "pilot@example.invalid",
        before = counters.mail;
      verify((await status("POST", "/lead", { email })).ok);
      verify((await status("POST", "/lead", { email })).ok);
      const records = await db.prepare("SELECT source FROM waitlist WHERE email=?").bind(email).all();
      const subscribed = await db
        .prepare("SELECT COUNT(*) AS n FROM email_contacts WHERE email=?")
        .bind(email)
        .first();
      verify(
        records.results.length === 1 &&
          records.results[0].source === "accessibility-checker" &&
          subscribed.n === 0 &&
          counters.mail === before,
      );
    });
    await test("Only an explicit checker sandbox demo produces a test checkout redirect", async () => {
      const before = counters.billing;
      verify((await status("GET", "/checkout?demo=1")).available === false && counters.billing === before);
      const res = await checker.fetch(
        new Request("https://checker.example.invalid/checkout?demo=1&plan=agency&term=annual"),
        { ...envPair, CHECKOUT_DEMO: "sandbox" },
      );
      verify(
        res.status === 302 &&
          res.headers.get("location") === "https://test.checkout.dodopayments.com/isolated-fixture" &&
          counters.billing === before + 1,
      );
    });
    await store.put("license:" + fixture, "pro");
    await test("Signed campaign opt-out opens without changing consent, then suppresses the local address on submit", async () => {
      const message = issued.find((x) => x.subject === "The fixture results");
      const target = message.body.match(/(\/unsubscribe\?email=[^"<> ]+)/)[1].replaceAll("&amp;", "&");
      const read = () =>
        db.prepare("SELECT subscribed FROM email_contacts WHERE email=?").bind(fixture).first();
      verify((await status("GET", target)).includes("Yes, unsubscribe") && (await read()).subscribed === 1);
      verify((await status("POST", target)).ok);
      verify(
        (await read()).subscribed === 0 &&
          (await store.get("unsub:" + fixture)) === "1" &&
          counters.suppression === 1,
      );
    });
    await test("Adding a local monitor requires mailbox confirmation, pins desktop and consumes the link", async () => {
      verify((await list()).length === 0);
      verify((await status("POST", "/monitor", address)).confirm === "email");
      const target = confirmation();
      verify((await list()).length === 0);
      verify((await status("GET", target)).includes("Monitoring on"));
      const saved = await list();
      verify(
        saved.length === 1 && saved[0].viewport === "desktop" && saved[0].url === url && saved[0].scans === 0,
      );
      verify((await status("GET", target)).includes("Link expired"));
    });
    await test("Removing a monitor leaves it in place until a separate confirmation", async () => {
      verify((await status("DELETE", "/monitor", address)).confirm === "email");
      const target = confirmation();
      verify((await list()).length === 1);
      verify((await status("GET", target)).includes("Monitoring stopped"));
      verify(!(await list()).length && (await status("GET", target)).includes("Link expired"));
    });
    await test("Test license cancellation waits for a mailbox link and downgrades only the synthetic subscription", async () => {
      validSubscriptions.push({
        customer: { email: fixture },
        subscription_id: "sub_fixture",
        metadata: { plan: "pro" },
      });
      await store.put("subs:active", JSON.stringify({ sub_fixture: { p: "pro", e: fixture } }));
      verify((await status("POST", "/cancel", { license: fixture })).confirm === "email");
      const target = confirmation();
      verify(validSubscriptions.length === 1 && (await store.get("license:" + fixture)) === "pro");
      verify((await status("GET", target)).includes("Subscription cancelled"));
      verify(!validSubscriptions.length && (await store.get("license:" + fixture)) === "free");
      verify((await status("GET", target)).includes("Link expired"));
    });
    verify(!state.blocked && Object.keys(checkerOps).length === 9);

    state.checker = checkerOps;
    state.receipts = counters;
  });
}
