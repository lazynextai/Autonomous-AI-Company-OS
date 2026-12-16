// Embeddable widget — any website can <script> this in and get a live
// Lazynext status card or a chat widget that posts to the company bus.
import { Env, json } from "./gateway";
import { publishToBus } from "./webhooks";

const WIDGET_JS = `(function(){
  var API = "https://ai-company.lazynext.com/api/v1";
  function node(parent, tag, text, style) {
    var item = document.createElement(tag);
    if (style) item.style.cssText = style;
    item.textContent = text;
    parent.appendChild(item);
    return item;
  }
  async function request(path, options, timeout) {
    var control = new AbortController();
    var timer = setTimeout(function(){ control.abort(); }, timeout);
    try {
      var response = await fetch(API + path, Object.assign({
        cache:"no-store", credentials:"omit", redirect:"error", signal:control.signal
      }, options));
      if (!response.ok) throw new Error("No confirmed response");
      return await response.json();
    } finally { clearTimeout(timer); }
  }
  document.querySelectorAll("[data-lazynext]").forEach(function(el){
    var type = el.getAttribute("data-lazynext") || "status";
    if ((type !== "status" && type !== "chat") || el.querySelector("[data-lz-card]")) return;
    var card = node(el, "div", "", "box-sizing:border-box;font:14px/1.5 system-ui,sans-serif;background:#141419;color:#fafafa;border:1px solid #393945;border-radius:14px;padding:16px;max-width:370px;overflow-wrap:anywhere");
    card.setAttribute("data-lz-card", type);
    if (type === "status") {
      node(card, "strong", "Lazynext API");
      var status = node(card, "div", "Checking API health…", "color:#c7c7d2;margin:6px 0");
      status.setAttribute("role", "status");
      var link = node(card, "a", "Check other services", "color:#b9a8ff;text-decoration:underline");
      link.href = "https://lazynext.com/status";
      request("/health", {}, 8000).then(function(data){
        if (data.ok !== true || data.service !== "lazynext-api") throw new Error("Unknown status");
        status.textContent = "API health check passed";
        status.style.color = "#86efac";
      }).catch(function(){ status.textContent = "API health unconfirmed"; });
      return;
    }
    node(card, "strong", "Ask Lazynext");
    node(card, "p", "AI replies can be wrong. Lazynext logs messages. Leave out personal details.", "color:#c7c7d2;font-size:13px;margin:6px 0");
    var log = node(card, "div", "", "max-height:200px;overflow:auto;white-space:pre-wrap");
    log.setAttribute("role", "log");
    log.setAttribute("aria-label", "Lazynext conversation");
    var row = node(card, "div", "", "display:flex;gap:8px;margin-top:10px");
    var input = node(row, "input", "", "min-width:0;flex:1;background:#0e0e13;color:#fafafa;border:1px solid #89899a;border-radius:8px;padding:9px;font-size:16px");
    input.placeholder = "Ask a question";
    input.setAttribute("aria-label", "Question for Lazynext");
    input.maxLength = 500;
    var button = node(row, "button", "Send", "color:#141419;background:#c7baff;font:inherit;font-weight:650;border:0;border-radius:8px;min-height:44px;padding:0 12px;cursor:pointer");
    button.type = "button";
    function line(who, message) {
      var item = node(log, "div", "", "margin-bottom:6px");
      node(item, "strong", who + " ", "color:#c7baff");
      item.appendChild(document.createTextNode(message));
      log.scrollTop = log.scrollHeight;
    }
    async function send() {
      var text = input.value.trim();
      if (!text || button.disabled) return;
      input.value = "";
      button.disabled = true;
      button.textContent = "Sending…";
      line("You", text);
      try {
        var data = await request("/widget/chat", {
          method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({text:text})
        }, 30000);
        if (typeof data.reply !== "string" || !data.reply.trim()) throw new Error("No answer");
        line("Lazynext", data.reply);
      } catch {
        line("Lazynext", "No reply received. Your message may have reached us.");
      } finally {
        button.disabled = false;
        button.textContent = "Send";
      }
    }
    button.addEventListener("click", send);
    input.addEventListener("keydown", function(e){
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(); }
    });
  });
})();`;

export async function handleWidget(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  path: string,
): Promise<Response> {
  // Serve the embed script — public, CORS-open.
  if (path === "/widget.js") {
    return new Response(WIDGET_JS, {
      headers: {
        "content-type": "application/javascript",
        "access-control-allow-origin": "*",
        "cache-control": "public, max-age=300",
      },
    });
  }

  // Widget chat — public, so per-IP rate limit before spending AI tokens.
  // Answers synchronously about the product/company (the widget.chat bus
  // channel has no agent subscribers, so promising "an agent will pick it
  // up" would be a lie; the publish stays as an audit/webhook trail).
  if (req.method === "POST" && path === "/api/v1/widget/chat") {
    const ip = req.headers.get("cf-connecting-ip") ?? "anon";
    const bucket = Math.floor(Date.now() / 60000);
    const rlKey = `rl:widget:${ip}:${bucket}`;
    const used = parseInt((await env.EPHEMERAL.get(rlKey)) ?? "0", 10);
    if (used >= 10) return json({ error: "rate limit exceeded" }, 429);
    await env.EPHEMERAL.put(rlKey, String(used + 1), { expirationTtl: 120 });

    const b = await req.json<{ text?: unknown }>().catch(() => null);
    if (typeof b?.text !== "string" || !b.text.trim() || b.text.length > 500) {
      return json({ error: "Provide a question of up to 500 characters." }, 400);
    }
    const text = b.text.trim();

    const unavailable = () => json({ error: "No reply available." }, 503, { "cache-control": "no-store" });
    let reply = "";
    if (env.AI) {
      const brain = await env.DB.prepare(
        "SELECT product_name, product_description, mission FROM company_brain LIMIT 1",
      )
        .first<{ product_name?: string; product_description?: string; mission?: string }>()
        .catch(() => null);
      const res = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
        messages: [
          {
            role: "system",
            content:
              `You are the website chat for "${brain?.product_name ?? "Lazynext"}" — ${brain?.product_description ?? "an autonomous AI company"}. Mission: ${brain?.mission ?? "build and launch valuable products"}. ` +
              "Answer the visitor's question about the product or company in 1-3 short sentences, plain text. If they ask for something you can't do here, say so and point them at the site.",
          },
          { role: "user", content: text },
        ],
        max_tokens: 120,
      }).catch(() => null);
      if (!res) return unavailable();
      const out = (res as { response?: unknown }).response;
      reply = typeof out === "string" ? out.trim().slice(0, 500) : "";
    }
    await publishToBus(
      env,
      ctx,
      "widget.chat",
      JSON.stringify({ text, reply, source: "widget" }),
    );
    return reply ? json({ reply }, 200, { "cache-control": "no-store" })
      : unavailable();
  }

  return json({ error: "not found" }, 404);
}
