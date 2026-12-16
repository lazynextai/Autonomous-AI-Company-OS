import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/;
const OPERATOR = new Set(["propose", "authorize", "repair", "reconcile", "revoke", "cost"]);
const headers = { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" };
const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status, headers });

function owner(req: NextRequest) {
  const key = process.env.DASHBOARD_SESSION_TOKEN;
  return !!key && req.cookies.get("lazynext_session")?.value === key;
}

function sameOrigin(req: NextRequest) {
  try {
    const origin = new URL(req.headers.get("origin") ?? "");
    const scheme = origin.protocol === "https:" ||
      (origin.protocol === "http:" && ["127.0.0.1", "localhost"].includes(origin.hostname));
    return scheme && origin.host === req.headers.get("host") && (!req.headers.has("sec-fetch-site")
      || req.headers.get("sec-fetch-site") === "same-origin");
  } catch {
    return false;
  }
}

interface Env {
  DELIVERY_API?: { fetch: typeof fetch };
  DELIVERY_API_URL?: string;
  DELIVERY_MODE?: string;
  DELIVERY_OPERATOR_TOKEN?: string;
}

async function settings(): Promise<Env> {
  if (process.env.DELIVERY_MODE === "fixture") return process.env as Env;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    return (await getCloudflareContext({ async: true })).env as Env;
  } catch {
    return process.env as Env;
  }
}

async function send(path: string, body?: object, file?: string) {
  const env = await settings();
  const key = env.DELIVERY_OPERATOR_TOKEN;
  const url = env.DELIVERY_API_URL || "";
  const fixture = env.DELIVERY_MODE === "fixture" && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(url);
  const hosted = env.DELIVERY_MODE === "pilot" || env.DELIVERY_MODE === "rehearsal";
  const service = hosted && env.DELIVERY_API?.fetch ? env.DELIVERY_API : null;
  if (!key || !/^[a-zA-Z0-9_-]{40,128}$/.test(key) || (!fixture && !service)) {
    return error("No isolated delivery workspace is connected.", 503);
  }
  const init: RequestInit = {
    method: body ? "POST" : "GET", redirect: "manual", ...(service ? {} : { cache: "no-store" as const }),
    headers: {
      "content-type": "application/json", authorization: "Bearer " + key,
      "x-lazynext-expected-mode": env.DELIVERY_MODE === "pilot" ? "pilot" : "fixture",
    },
    body: body ? JSON.stringify(body) : undefined,
  };
  try {
    // No company database, generic API token, redirects or write retries.
    const response = service ? await service.fetch("https://delivery.internal" + path, init)
      : await fetch(url + path, init);
    if (response.status >= 300 && response.status < 400) return error("Unexpected service redirect.", 502);
    if (!response.headers.get("content-type")?.startsWith("application/json")) return error("Unexpected response.", 502);
    const value = await response.json();
    if (file && response.ok) {
      return NextResponse.json(value, { headers: { ...headers, "Content-Disposition": 'attachment; filename="journey-' + file + '.json"' } });
    }
    return NextResponse.json(value, { status: response.status, headers });
  } catch {
    return error("Could not confirm this operation. Refresh the evidence before continuing.", 502);
  }
}

export async function GET(req: NextRequest) {
  if (!owner(req)) return error("Owner access required.", 401);
  const q = req.nextUrl.searchParams;
  const view = q.get("view");
  const id = q.get("id");
  if (view === "board" && (q.size === 1 || (q.size === 2 && ID.test(q.get("after") ?? "")))) {
    return send("/delivery/board" + (q.has("after") ? "?after=" + q.get("after") : ""));
  }
  if (q.size === 2 && id && ID.test(id)) {
    if (view === "ticket") return send("/delivery/tickets/" + id);
    if (view === "export") return send("/delivery/export/" + id, undefined, id);
  }
  return error("Invalid delivery view.");
}

export async function POST(req: NextRequest) {
  if (!owner(req)) return error("Owner access required.", 401);
  if (!sameOrigin(req)) return error("Only same-origin dashboard requests are permitted.", 403);
  if (req.nextUrl.search || req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return error("Expected a JSON command.");
  const length = Number(req.headers.get("content-length"));
  if (length > 16384) return error("Command too large.", 413);
  const reader = req.body?.getReader();
  if (!reader) return error("Empty command.");
  const value = new Uint8Array(16384);
  let used = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (part.value.length + used > value.length) {
        await reader.cancel();
        return error("Command too large.", 413);
      }
      value.set(part.value, used);
      used += part.value.length;
    }
    const b = JSON.parse(new TextDecoder().decode(value.subarray(0, used)));
    if (typeof b?.id !== "string" || !ID.test(b.id) || !Number.isSafeInteger(b.revision)) return error("Invalid issue.");
    if (b.action === "erase" && b.confirm === b.id && Object.keys(b).length === 4) {
      return send("/delivery/erase/" + b.id, { revision: b.revision, confirm: b.confirm });
    }
    if (Object.keys(b).length !== 5 || !OPERATOR.has(b.action) || typeof b.operation !== "string"
        || !ID.test(b.operation) || b.operation.length < 16 || !b.data || typeof b.data !== "object" || Array.isArray(b.data)) {
      return error("Only explicit operator commands are available.", 403);
    }
    return send("/delivery/tickets/" + b.id, {
      revision: b.revision, action: b.action, data: b.data, operation: b.operation,
    });
  } catch {
    return error("Invalid JSON command.");
  }
}
